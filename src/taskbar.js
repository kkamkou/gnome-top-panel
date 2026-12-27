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

import {NAME_MAX, shortTitle} from './logic.js';

const ICON_CANVAS = 24; // bundled icons are drawn at their final size inside 24 x 24
const ICON_SIZE = 16;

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
    Signals: {'menu-toggled': {}},
},
class TaskButton extends St.Button {
    constructor(app, window, iconsDir) {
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

    get nameWidth() {
        return Math.min(Math.ceil(this._name.clutter_text.get_preferred_width(-1)[1]), NAME_MAX);
    }

    _sync() {
        const {window} = this;
        this._name.text = shortTitle(window.title, this.app.get_name());
        this.accessible_name = window.title ?? this.app.get_name();

        const states = {
            focused: this.focused,
            minimized: window.minimized,
            attention: this.attention,
        };
        for (const [name, on] of Object.entries(states)) {
            if (on)
                this.add_style_class_name(`twoka-${name}`);
            else
                this.remove_style_class_name(`twoka-${name}`);
        }
        this.queue_relayout();
    }

    _onClicked(mouseButton) {
        const modifiers = Clutter.get_current_event()?.get_state() ?? 0;

        if (mouseButton === Clutter.BUTTON_SECONDARY) {
            this._openMenu();
        } else if (!this.window || mouseButton === Clutter.BUTTON_MIDDLE ||
            modifiers & Clutter.ModifierType.CONTROL_MASK) {
            this._launch();
        } else if (modifiers & Clutter.ModifierType.SHIFT_MASK ||
            this.focused && !Main.overview.visible) {
            this.window.minimize();
        } else {
            Main.activateWindow(this.window);
        }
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
    constructor(iconsDir) {
        super();
        this.windows = [];
        this.closed = [];
        this._iconsDir = iconsDir;
        this._tracker = Shell.WindowTracker.get_default();
        this._favorites = AppFavorites.getAppFavorites();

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
        this.emit('changed');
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
        const button = new TaskButton(app, window, this._iconsDir);
        this.emit('button-added', button);
        return button;
    }
}
