// SPDX-License-Identifier: GPL-2.0-or-later
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import {AppMenu} from 'resource:///org/gnome/shell/ui/appMenu.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {followPopupFont} from './font.js';
import {isNamedAfter, NAME_MAX, shortTitle} from './logic.js';
import {Player} from './player.js';
import {Sound} from './sound.js';

const ICON_CANVAS = 24; // bundled icons are drawn at their final size inside 24 x 24
const ICON_SIZE = 16;
const MARK_WIDTH = 26; // the sound mark with the space after it

function createIcon(app, iconsDir) {
    const bundled = iconsDir.get_child(`${app.get_id().replace(/\.desktop$/, '')}-symbolic.svg`);
    if (bundled.query_exists(null))
        return new St.Icon({gicon: new Gio.FileIcon({file: bundled}), icon_size: ICON_CANVAS});

    const gicon = app.get_icon();
    const theme = new St.IconTheme();
    const symbolic = gicon instanceof Gio.ThemedIcon &&
        gicon.get_names().map(n => n.endsWith('-symbolic') ? n : `${n}-symbolic`).find(n => theme.has_icon(n));
    if (symbolic)
        return new St.Icon({icon_name: symbolic, icon_size: ICON_SIZE});

    const icon = new St.Icon({gicon, fallback_icon_name: 'application-x-executable-symbolic', icon_size: ICON_SIZE});
    icon.add_effect(new Clutter.DesaturateEffect());
    return icon;
}

/** An open window, or a closed pinned app when `window` is null. */
export const TaskButton = GObject.registerClass({
    Signals: {'menu-toggled': {}, 'mute-clicked': {}, 'synced': {}},
},
class TaskButton extends St.Button {
    constructor(app, window, iconsDir, settings) {
        super({
            style_class: window ? 'twoka-window' : 'twoka-closed',
            button_mask: St.ButtonMask.PRIMARY | St.ButtonMask.MIDDLE | St.ButtonMask.SECONDARY,
            can_focus: true,
            track_hover: true,
            clip_to_allocation: true,
            x_align: Clutter.ActorAlign.START,
            accessible_name: app.get_name(),
        });
        this.app = app;
        this.window = window;
        this._settings = settings;
        this.song = null;

        const box = new St.BoxLayout();
        box.add_child(new St.Bin({
            style_class: 'twoka-icon',
            child: createIcon(app, iconsDir),
        }));
        this.set_child(box);

        if (window) {
            this._name = new St.Label({style_class: 'twoka-name', y_align: Clutter.ActorAlign.CENTER});
            this._name.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            box.add_child(this._name);
            this._mark = new St.Button({
                style_class: 'twoka-sound',
                y_align: Clutter.ActorAlign.CENTER,
                visible: false,
                child: new St.Icon({icon_size: ICON_SIZE}),
            });
            this._mark.connect('clicked', () => this.emit('mute-clicked'));
            box.add_child(this._mark);
            this.setStreams([]);
            window.connectObject(
                'notify::title', () => this._sync(),
                'notify::minimized', () => this._sync(),
                'notify::appears-focused', () => this._sync(),
                'notify::demands-attention', () => this._sync(),
                'notify::urgent', () => this._sync(),
                this);
            this._sync();
        }

        this.connect('clicked', (_button, mouseButton) => this._onClicked(mouseButton));
        this.connect('destroy', () => this._menu?.destroy());
    }

    get focused() {
        return this.window?.appears_focused ?? false;
    }

    get attention() {
        return !!this.window && (this.window.demands_attention || this.window.urgent);
    }

    get menuOpen() {
        return this._menu?.isOpen ?? false;
    }

    /** Of the name, with the sound mark. */
    get nameWidth() {
        const name = Math.min(Math.ceil(this._name.clutter_text.get_preferred_width(-1)[1]), NAME_MAX);
        return name + (this._mark.visible ? MARK_WIDTH : 0);
    }

    /** What the app of this window is playing. */
    setStreams(streams) {
        this.streams = streams;
        this.muted = streams.length > 0 && streams.every(({muted}) => muted);
        this._mark.visible = streams.length > 0 && !this.song;
        this._mark.child.icon_name = this.muted ? 'audio-volume-muted-symbolic' : 'audio-volume-high-symbolic';
        this._mark.accessible_name = this.muted ? 'Unmute' : 'Mute';
        if (this.muted)
            this._mark.add_style_class_name('twoka-muted');
        else
            this._mark.remove_style_class_name('twoka-muted');
        this.queue_relayout();
    }

    /** The song takes the place of the window title, and controls that of the sound mark. */
    setSong(song, playing) {
        this.song = song;
        this._paused = !!song && !playing;
        this._mark.visible = this.streams.length > 0 && !song;
        this._sync();
    }

    _sync() {
        const {window} = this;
        this._name.text = this.song?.title ?? shortTitle(window.title, this.app.get_name());
        this.accessible_name = window.title ?? this.app.get_name();

        const states = {
            focused: this.focused,
            minimized: window.minimized,
            attention: this.attention,
            song: !!this.song,
            paused: this._paused,
        };
        for (const [name, on] of Object.entries(states)) {
            if (on)
                this.add_style_class_name(`twoka-${name}`);
            else
                this.remove_style_class_name(`twoka-${name}`);
        }
        this.queue_relayout();
        this.emit('synced');
    }

    _onClicked(mouseButton) {
        const modifiers = Clutter.get_current_event()?.get_state() ?? 0;

        if (mouseButton === Clutter.BUTTON_SECONDARY) {
            this._openMenu();
        } else if (this.window && mouseButton === Clutter.BUTTON_MIDDLE) {
            this._close();
        } else if (!this.window || modifiers & Clutter.ModifierType.CONTROL_MASK) {
            this._launch();
        } else if (modifiers & Clutter.ModifierType.SHIFT_MASK ||
            this.focused && !Main.overview.visible) {
            this.window.minimize();
        } else {
            Main.activateWindow(this.window);
        }
    }

    // TERM and KILL go to the process, so they take all its windows along
    _close() {
        const signal = this._settings.get_string('close-signal');
        const pid = this.window.get_pid();
        if (signal === 'close' || pid <= 0) // kill takes 0 and below for a group of processes
            this.window.delete(global.get_current_time());
        else
            Gio.Subprocess.new(['kill', '-s', signal, `${pid}`], Gio.SubprocessFlags.NONE);
    }

    // Opens a window here. Apps that only have one window show that one,
    // even if it is on another workspace.
    _launch() {
        if (this.app.state === Shell.AppState.RUNNING && this.app.can_open_new_window())
            this.app.open_new_window(-1);
        else
            this.app.activate();
        Main.overview.hide();
    }

    _openMenu() {
        if (!this._menu) {
            this._menu = new AppMenu(this, St.Side.TOP, {favoritesSection: true});
            this._menu.setApp(this.app);
            if (this.window)
                this._menu.addAction('Close Window', () => this.window.delete(global.get_current_time()));
            this._menu.box.add_style_class_name('twoka-popup twoka-menu');
            followPopupFont(this._menu.box, this._settings);
            this._menu.connect('open-state-changed', () => this.emit('menu-toggled'));
            this._menu.actor.hide();
            Main.uiGroup.add_child(this._menu.actor);
            Main.panel.menuManager.addMenu(this._menu);
        }
        this._menu.toggle();
    }
});

/** Keeps one button per window of the current workspace and per closed pinned app. */
export class Taskbar extends EventEmitter {
    constructor(iconsDir, settings) {
        super();
        this.windows = [];
        this.closed = [];
        this._iconsDir = iconsDir;
        this._settings = settings;
        this._tracker = Shell.WindowTracker.get_default();
        this._favorites = AppFavorites.getAppFavorites();
        this._sound = new Sound();
        this._sound.connect('changed', () => {
            this._syncSound();
            this.emit('changed');
        });
        this.player = new Player();
        this.player.connect('changed', () => this._syncSong());

        const queueSync = () => this._queueSync();
        this._favorites.connectObject('changed', queueSync, this);
        this._tracker.connectObject('tracked-windows-changed', queueSync, this);
        Shell.AppSystem.get_default().connectObject('installed-changed', () => {
            // apps may have new icons or names
            this._clear();
            this._queueSync();
        }, this);
        global.workspace_manager.connectObject('active-workspace-changed', () => this._watchWorkspace(), this);
        this._watchWorkspace();
    }

    destroy() {
        if (this._later)
            global.compositor.get_laters().remove(this._later);
        this._sound.destroy();
        this.player.destroy();
        this._workspace.disconnectObject(this);
        global.workspace_manager.disconnectObject(this);
        Shell.AppSystem.get_default().disconnectObject(this);
        this._tracker.disconnectObject(this);
        this._favorites.disconnectObject(this);
        this._clear();
    }

    _clear() {
        [...this.windows, ...this.closed].forEach(button => this._drop(button));
        this.windows = [];
        this.closed = [];
    }

    _drop(button) {
        button.window?.disconnectObject(this);
        button.destroy();
    }

    _watchWorkspace() {
        this._workspace?.disconnectObject(this);
        this._workspace = global.workspace_manager.get_active_workspace();
        this._workspace.connectObject(
            'window-added', () => this._queueSync(),
            'window-removed', () => this._queueSync(),
            this);
        this._queueSync();
    }

    _queueSync() {
        this._later ||= global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._later = 0;
            this._sync();
            return false;
        });
    }

    _sync() {
        const pinned = this._favorites.getFavorites();
        const entries = this._workspace.list_windows()
            .map(window => ({window, app: this._tracker.get_window_app(window)}))
            .filter(({window, app}) => app && !window.skip_taskbar)
            .sort((a, b) => a.window.get_stable_sequence() - b.window.get_stable_sequence());

        // apps by their oldest window, so that a newly started one appears on the right
        const apps = [...new Set(entries.map(({app}) => app))];
        entries.sort((a, b) => apps.indexOf(a.app) - apps.indexOf(b.app));

        const open = new Set(entries.map(({app}) => app));
        const closed = pinned.filter(app => !open.has(app)).map(app => ({window: null, app}));

        this.windows = this._update(this.windows, entries);
        this.closed = this._update(this.closed, closed);
        this._syncSound();
        this._syncSong();
    }

    /** The window that shows the song, if there is one. */
    get songButton() {
        return this.windows.find(button => button.song);
    }

    toggleMute(button) {
        this._sound.setMuted(button.streams, !button.muted);
    }

    // Only one window gets it, because there is only one set of controls
    _syncSong() {
        const {song, playing} = this.player;
        const owner = this.windows.find(({app}) => isNamedAfter(['spotify'], app.get_name(), app.get_id()));
        for (const button of this.windows) {
            const own = button === owner ? song : null;
            if (own || button.song)
                button.setSong(own, playing);
        }
        this.emit('changed');
    }

    // Sound belongs to a process, so all windows of an app get the mark
    _syncSound() {
        const streams = new Map(this.windows.map(button => [button, []]));
        for (const stream of this._sound.streams) {
            let owners = this.windows.filter(({window}) => stream.pids.includes(window.get_pid()));
            if (owners.length === 0)
                owners = this.windows.filter(({app}) => isNamedAfter(stream.names, app.get_name(), app.get_id()));
            owners.forEach(button => streams.get(button).push(stream));
        }
        streams.forEach((own, button) => button.setStreams(own));
    }

    _update(buttons, entries) {
        const kept = entries.map(({app, window}) =>
            buttons.find(button => button.app === app && button.window === window) ??
            this._create(app, window));
        buttons.filter(button => !kept.includes(button)).forEach(button => this._drop(button));
        return kept;
    }

    _create(app, window) {
        window?.connectObject('notify::skip-taskbar', () => this._queueSync(), this);
        const button = new TaskButton(app, window, this._iconsDir, this._settings);
        button.connect('mute-clicked', () => this.toggleMute(button));
        button.connect('synced', () => this.emit('changed'));
        this.emit('button-added', button);
        return button;
    }
}
