// SPDX-License-Identifier: GPL-2.0-or-later
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GnomeDesktop from 'gi://GnomeDesktop';
import GObject from 'gi://GObject';
import Mtk from 'gi://Mtk';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {formatTime} from 'resource:///org/gnome/shell/misc/dateUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {ClaudeStats} from './claude.js';
import {followFont} from './font.js';
import * as Ghostty from './ghostty.js';
import {fitNames, formatRate} from './logic.js';
import {ClaudeMenu, CpuPopup, FULL_LOAD, FULL_TRAFFIC, TrafficPopup} from './popups.js';
import * as Shapes from './shapes.js';
import {Color, HEIGHT, SLANT} from './shapes.js';
import {SAMPLES, SystemStats} from './stats.js';
import {Taskbar} from './taskbar.js';
import {Tray} from './tray.js';

const EDGE_LEFT = 12;
const EDGE_RIGHT = 18;
const ICON_HALF = 34;
const PADDING = 12;
const GAP = 4;
const GAP_FOCUSED = 12;
const CONTROL = 26;
const APPS = 34;
const WORKSPACE = 30;
const CLOSED = 32;
const CLOSED_GAP = 2;
const PLUS = 32;
const PLUS_GAP = 14;
const SECTION = 16;
const TRAY_PADDING = 4; // each indicator has 8 px of its own
const LOGO = 20;
const LOGO_GAP = 6;
const GRAPH = SAMPLES * Shapes.BAR;
const ARROW = 23; // an arrow with the space around it
const VALUE_GAP = 9;

const MEMORY_WARNING = 0.85;

const HOVER = {alpha: 0.08};

/**
 * The whole bar. Children only hold text and icons; the plates behind them are
 * drawn on one canvas, because slanted neighbours overlap each other's boxes.
 */
export const Bar = GObject.registerClass(
class Bar extends St.Widget {
    constructor(extension) {
        super({name: 'twokaBar'});

        this._windowPlates = [];
        this._closedPlates = [];
        this._canvas = new St.DrawingArea();
        this._canvas.connect('repaint', () => this._draw());
        this.add_child(this._canvas);

        const iconsDir = extension.dir.get_child('icons');
        const settings = extension.getSettings();
        followFont(this, settings);
        this._buildApps();
        this._buildWorkspaces();
        this._buildTaskbar(iconsDir, settings);
        this._buildControls();
        this._buildPlus();
        this._buildStats(settings);
        this._buildClock();
        this._buildClaude(settings, iconsDir);
        this._tray = new Tray(this);

        Main.layoutManager.connectObject('monitors-changed', () => this.queue_relayout(), this);
        Shell.AppSystem.get_default().connectObject('installed-changed', () => {
            this._plus.visible = Ghostty.isInstalled();
        }, this);
        Main.panel.connectObject('scroll-event',
            (_panel, event) => Main.wm.handleWorkspaceScroll(event), this);
        this.connect('destroy', () => {
            this._clock = null; // menus and buttons that go now must not draw any more
            this._taskbar.destroy();
            this._cpuPopup.destroy();
            this._trafficPopup.destroy();
            this._stats.destroy();
        });
    }

    /** Must run before destroy(), which would take the indicators along. */
    restoreStockItems() {
        const {dateMenu} = Main.panel.statusArea;
        if (dateMenu) {
            dateMenu.disconnectObject(this);
            dateMenu.menu.disconnectObject(this);
            dateMenu._indicator.disconnectObject(this);
            dateMenu.get_first_child().opacity = 255;
        }
        this._tray.release();
    }

    /** The stock clock button stays, invisible, behind our own clock texts. */
    setDateMenu(dateMenu) {
        this._dateMenu = dateMenu;
        dateMenu.get_first_child().opacity = 0;
        dateMenu.disconnectObject(this);
        dateMenu.menu.disconnectObject(this);
        dateMenu._indicator.disconnectObject(this);
        dateMenu.connectObject(
            'notify::hover', () => this._repaint(),
            'key-focus-in', () => this._repaint(),
            'key-focus-out', () => this._repaint(),
            this);
        dateMenu.menu.connectObject('open-state-changed', () => this._repaint(), this);
        dateMenu._indicator.connectObject('notify::visible', () => this._repaint(), this);
        this.insert_child_above(dateMenu.container, this._canvas);
    }

    // Draws at once, so everything on the plates must still exist
    _repaint() {
        if (this._clock)
            this._canvas.queue_repaint();
    }

    /** Repaints when the plate of `actor` lights up or goes dark again. */
    _watch(actor) {
        for (const signal of ['notify::hover', 'key-focus-in', 'key-focus-out'])
            actor.connect(signal, () => this._repaint());
    }

    _buildApps() {
        this._apps = new St.Button({
            button_mask: St.ButtonMask.PRIMARY | St.ButtonMask.SECONDARY,
            can_focus: true,
            track_hover: true,
            accessible_name: 'Show Apps',
        });
        const {overview} = Main;
        const {showAppsButton} = overview.dash; // it is checked while the app grid shows
        this._apps.connect('clicked', (_button, mouseButton) => {
            const wanted = mouseButton !== Clutter.BUTTON_SECONDARY;
            if (!overview.visible)
                wanted ? overview.showApps() : overview.show();
            else if (showAppsButton.checked === wanted)
                overview.hide();
            else
                showAppsButton.checked = wanted;
        });
        showAppsButton.connectObject('notify::checked', () => this._repaint(), this);
        overview.connectObject('showing', () => this._repaint(), 'hidden', () => this._repaint(), this);
        this._watch(this._apps);
        this.add_child(this._apps);
    }

    _buildWorkspaces() {
        this._workspaces = [];
        const manager = global.workspace_manager;
        const sync = () => {
            while (this._workspaces.length > manager.n_workspaces)
                this._workspaces.pop().destroy();
            while (this._workspaces.length < manager.n_workspaces)
                this._workspaces.push(this._createWorkspace(this._workspaces.length));

            const active = manager.get_active_workspace_index();
            this._workspaces.forEach((button, i) => {
                button.checked = i === active;
            });
            this.queue_relayout();
        };
        manager.connectObject(
            'notify::n-workspaces', sync,
            'active-workspace-changed', sync,
            'workspaces-reordered', sync,
            this);
        sync();
    }

    _createWorkspace(index) {
        const button = new St.Button({
            style_class: 'twoka-workspace',
            label: `${index + 1}`,
            can_focus: true,
            track_hover: true,
            accessible_name: `Workspace ${index + 1}`,
        });
        button.connect('clicked', () => {
            const workspace = global.workspace_manager.get_workspace_by_index(index);
            if (workspace.active)
                Main.overview.toggle();
            else
                workspace.activate(global.get_current_time());
        });
        this._watch(button);
        this.add_child(button);
        return button;
    }

    _buildTaskbar(iconsDir, settings) {
        this._taskbar = new Taskbar(iconsDir, settings);
        this._taskbar.connect('button-added', (_taskbar, button) => {
            this._watch(button);
            button.connect('menu-toggled', () => this._repaint());
            button.connect('destroy', () => {
                const others = plate => plate.button !== button;
                this._windowPlates = this._windowPlates.filter(others);
                this._closedPlates = this._closedPlates.filter(others);
            });
            this.add_child(button);
        });
        this._taskbar.connect('changed', () => {
            this._syncControls();
            this.queue_relayout();
        });
    }

    /** Previous, pause and next, on the plate of Spotify. */
    _buildControls() {
        const {player} = this._taskbar;
        const create = (icon, name, onClick) => {
            const button = new St.Button({
                style_class: 'twoka-control',
                button_mask: St.ButtonMask.PRIMARY | St.ButtonMask.MIDDLE,
                can_focus: true,
                track_hover: true,
                visible: false,
                accessible_name: name,
                child: new St.Icon({icon_name: icon, icon_size: 16}),
            });
            button.connect('clicked', (_button, mouseButton) => onClick(mouseButton));
            this._watch(button);
            this.add_child(button);
            return button;
        };
        this._controls = [
            create('media-skip-backward-symbolic', 'Previous song', () => player.previous()),
            create('media-playback-start-symbolic', 'Play', mouseButton => {
                const button = this._taskbar.songButton;
                if (button.muted || mouseButton === Clutter.BUTTON_MIDDLE)
                    this._taskbar.toggleMute(button);
                else
                    player.toggle();
            }),
            create('media-skip-forward-symbolic', 'Next song', () => player.next()),
        ];
    }

    _syncControls() {
        const button = this._taskbar.songButton;
        this._controls.forEach(control => {
            control.visible = !!button;
        });

        const toggle = this._controls[1];
        const [icon, name] = button?.muted ? ['audio-volume-muted-symbolic', 'Unmute']
            : this._taskbar.player.playing ? ['media-playback-pause-symbolic', 'Pause']
                : ['media-playback-start-symbolic', 'Play'];
        toggle.child.icon_name = icon;
        toggle.accessible_name = name;
    }

    _buildPlus() {
        this._plus = new St.Button({
            can_focus: true,
            track_hover: true,
            visible: Ghostty.isInstalled(),
            accessible_name: 'New Ghostty tab',
        });
        this._plus.connect('clicked', () => Ghostty.openTab());
        this._watch(this._plus);
        this.add_child(this._plus);
    }

    _buildStats(settings) {
        this._cpu = new St.Label({style_class: 'twoka-strong'});
        this._gpu = new St.Label({style_class: 'twoka-strong', visible: false});
        this._received = new St.Label({style_class: 'twoka-strong'});
        this._sent = new St.Label();
        [this._cpu, this._gpu, this._received, this._sent].forEach(label => this.add_child(label));

        // Never seen, only measured: the space of a value, so that nothing moves
        // when it changes, and the usual width of a load
        [this._widest, this._usual] = ['100%\n888K', '27%'].map(text =>
            new St.Label({text, style_class: 'twoka-strong', opacity: 0}));
        [this._widest, this._usual].forEach(label => this.add_child(label));

        this._cpuButton = new St.Widget({reactive: true, track_hover: true, accessible_name: 'CPU'});
        this._watch(this._cpuButton);
        const doubleClick = new Clutter.ClickGesture({
            n_clicks_required: 2,
            required_button: Clutter.BUTTON_PRIMARY,
        });
        doubleClick.connect('recognize', () => {
            this._cpuPopup.dismiss();
            Shell.AppSystem.get_default().lookup_app('org.gnome.SystemMonitor.desktop')?.activate();
            Main.overview.hide();
        });
        this._cpuButton.add_action(doubleClick);
        this.add_child(this._cpuButton);

        this._trafficButton = new St.Widget({reactive: true, track_hover: true, accessible_name: 'Traffic'});
        this._watch(this._trafficButton);
        this.add_child(this._trafficButton);

        this._stats = new SystemStats(settings);
        const update = () => {
            const {cpu, gpu} = this._stats;
            this._cpu.text = percent(cpu.at(-1));
            this._gpu.visible = gpu !== null;
            this._gpu.text = gpu ? percent(gpu.load) : '';
            // the colour of its half of the graph
            this._cpu.style_class = gpu ? 'twoka-strong twoka-accent' : 'twoka-strong';
            this._cpuButton.accessible_name = gpu ? 'CPU and GPU' : 'CPU';
            this._received.text = formatRate(this._stats.received.at(-1));
            this._sent.text = formatRate(this._stats.sent.at(-1));
            this._taskbar.player.tick();
            this._repaint();
        };
        this._stats.connect('changed', update);
        update();
        this._cpuPopup = new CpuPopup(this._cpuButton, this._stats, settings);
        this._trafficPopup = new TrafficPopup(this._trafficButton, this._stats, settings);
    }

    _buildClaude(settings, iconsDir) {
        this._claudeIcon = new St.Icon({
            style_class: 'twoka-claude-icon',
            gicon: new Gio.FileIcon({file: iconsDir.get_child('claude-symbolic.svg')}),
            icon_size: LOGO,
        });
        this._claude = new ClaudeStats(settings);
        this._claudeButton = new St.Button({can_focus: true, track_hover: true, accessible_name: 'Claude usage'});
        this._watch(this._claudeButton);
        for (const actor of [this._claudeIcon, this._claudeButton]) {
            this._claude.bind_property('visible', actor, 'visible', GObject.BindingFlags.SYNC_CREATE);
            this.add_child(actor);
        }
        this.add_child(this._claude);

        this._claudeMenu = new ClaudeMenu(this._claudeButton, this._claude, settings,
            time => clockTime(GLib.DateTime.new_from_unix_local(time)));
        this._claudeMenu.connect('open-state-changed', () => this._repaint());
        this._claudeButton.connect('clicked', () => this._claudeMenu.toggle());

        const sync = () => {
            if (this._claude.warning)
                this._claudeIcon.add_style_class_name('twoka-warning');
            else
                this._claudeIcon.remove_style_class_name('twoka-warning');
        };
        this._claude.connect('changed', sync);
        sync();
    }

    _buildClock() {
        this._weekday = new St.Label({style_class: 'twoka-dim'});
        this._date = new St.Label();
        this._time = new St.Label({style_class: 'twoka-time'});
        [this._weekday, this._date, this._time].forEach(label => this.add_child(label));

        this._wallClock = new GnomeDesktop.WallClock();
        this._wallClock.connectObject('notify::clock', () => this._updateClock(), this);
        this._updateClock();
    }

    _updateClock() {
        const now = GLib.DateTime.new_now_local();
        // the weekday follows the language of the desktop, not the date format
        this._weekday.text = new Date().toLocaleDateString(undefined, {weekday: 'short'});
        this._date.text = now.format('%d.%m.%Y');
        this._time.text = clockTime(now);
    }

    vfunc_get_preferred_width() {
        return [0, Main.layoutManager.primaryMonitor?.width ?? 0];
    }

    vfunc_get_preferred_height() {
        return [HEIGHT, HEIGHT];
    }

    vfunc_allocate(box) {
        this.set_allocation(box);
        const width = box.get_width();
        place(this._canvas, 0, width);

        const end = this._layoutRight(width);
        this._layoutLeft(end);
        this._repaint();
    }

    _layoutRight(width) {
        const right = width - EDGE_RIGHT;
        const timeWidth = natural(this._time);
        const time = right - timeWidth - 2 * PADDING;
        const weekdayWidth = natural(this._weekday);
        const dateWidth = natural(this._date);
        const date = time - weekdayWidth - 9 - dateWidth - 2 * PADDING;
        this._clock = {date, time, right};
        placeText(this._time, time + SLANT + PADDING, timeWidth);
        placeText(this._weekday, date + SLANT + PADDING, weekdayWidth);
        placeText(this._date, date + SLANT + PADDING + weekdayWidth + 9, dateWidth);
        if (this._dateMenu)
            place(this._dateMenu.container, date + SLANT, right - date);

        const tray = this._layoutTray(date - GAP);
        const claude = this._claude.visible ? this._layoutClaude(tray - SECTION) : tray;
        return this._layoutStats(claude - SECTION) - SECTION;
    }

    // These three place their plates to the left of `right` and return where they start

    _layoutTray(right) {
        const {indicators, language, system} = this._tray;
        this._trayPlates = [];
        let start = right;
        for (const group of [system, language, indicators]) {
            const width = natural(group);
            if (width === 0) { // such as the language when there is only one
                place(group, 0, 0);
                continue;
            }
            start = right - width - 2 * TRAY_PADDING;
            place(group, start + SLANT + TRAY_PADDING, width);
            this._trayPlates.push({left: start, right});
            right = start - GAP;
        }
        return start;
    }

    _layoutClaude(right) {
        const textWidth = natural(this._claude);
        const left = right - LOGO - LOGO_GAP - 2 * PADDING - textWidth;
        const text = left + SLANT + PADDING + LOGO + LOGO_GAP;
        this._claudePlate = {left, right, text};
        place(this._claudeIcon, left + PADDING, LOGO, 14 - LOGO / 2, LOGO);
        placeText(this._claude, text, textWidth);
        place(this._claudeButton, left + SLANT, right - left);
        return left;
    }

    _layoutStats(right) {
        const value = natural(this._widest);
        const percentWidth = natural(this._usual);
        [this._widest, this._usual].forEach(label => place(label, 0, 0));

        const trafficLeft = right - 2 * PADDING - GRAPH - 2 * (ARROW + value);
        const received = trafficLeft + SLANT + PADDING + GRAPH + ARROW;
        const sent = received + value + ARROW;
        placeValue(this._received, received + value);
        placeValue(this._sent, sent + value);
        place(this._trafficButton, trafficLeft + SLANT, right - trafficLeft);
        this._trafficPlate = {left: trafficLeft, right, received, sent};

        const cpuRight = trafficLeft - GAP;
        const values = this._gpu.visible ? [this._cpu, this._gpu] : [this._cpu];
        const cpuLeft = cpuRight - 2 * PADDING - GRAPH - values.length * (VALUE_GAP + value);
        // where the values end
        const ends = values.map((_label, i) => cpuLeft + SLANT + PADDING + GRAPH + (i + 1) * (VALUE_GAP + value));
        values.forEach((label, i) => placeValue(label, ends[i]));
        place(this._cpuButton, cpuLeft + SLANT, cpuRight - cpuLeft);
        this._cpuPlate = {left: cpuLeft, right: cpuRight, ends, percentWidth};
        return cpuLeft;
    }

    _layoutLeft(end) {
        const {windows, closed} = this._taskbar;
        const controlsWidth = this._controls.length * CONTROL;
        const fits = (x, width) => x + width <= end;
        let x = EDGE_LEFT;

        place(this._apps, x + SLANT, APPS);
        x += APPS + GAP;

        this._workspaces.forEach((button, i) => place(button, x + SLANT + i * WORKSPACE, WORKSPACE));
        x += this._workspaces.length * WORKSPACE + 18;

        const focused = windows.findIndex(button => button.focused);
        const fixed = windows.length * (ICON_HALF + GAP) + GAP_FOCUSED - GAP +
            GAP + PLUS + PLUS_GAP + closed.length * (CLOSED + CLOSED_GAP) +
            (this._taskbar.songButton ? controlsWidth : 0);
        const names = fitNames(windows.map(button => button.nameWidth), focused, end - x - fixed, 2 * PADDING);

        const monitor = Main.layoutManager.primaryMonitor;
        this._windowPlates = [];
        this._controls.forEach(control => place(control, 0, 0));
        windows.forEach((button, i) => {
            const named = names[i] !== null;
            const controls = button.song && named ? controlsWidth : 0;
            const width = ICON_HALF + (named ? names[i] + 2 * PADDING : 0) + controls;
            if (!fits(x, width)) {
                place(button, 0, 0);
                return;
            }
            const nameEnd = x + width - controls;
            place(button, x + SLANT, nameEnd - x);
            if (controls)
                this._controls.forEach((control, j) => place(control, nameEnd + SLANT + j * CONTROL, CONTROL));
            button.window.set_icon_geometry(new Mtk.Rectangle({
                x: Math.round(monitor.x + x + SLANT), y: monitor.y, width: Math.round(width), height: HEIGHT,
            }));
            this._windowPlates.push({button, left: x, right: x + width, nameEnd, named});
            x += width + (button.focused && !controls ? GAP_FOCUSED : GAP); // room for the foot of the tab
        });

        x += GAP;
        this._plusPlate = null;
        if (this._plus.visible && fits(x, PLUS)) {
            place(this._plus, x + SLANT, PLUS);
            this._plusPlate = {left: x, right: x + PLUS};
            x += PLUS + PLUS_GAP;
        } else {
            place(this._plus, 0, 0);
            x += PLUS_GAP - GAP;
        }

        this._closedPlates = [];
        closed.forEach(button => {
            if (!fits(x, CLOSED)) {
                place(button, 0, 0);
                return;
            }
            place(button, x + SLANT, CLOSED);
            this._closedPlates.push({button, left: x, right: x + CLOSED});
            x += CLOSED + CLOSED_GAP;
        });
    }

    _draw() {
        const cr = this._canvas.get_context();
        if (this._clock) { // null until the first layout
            this._drawApps(cr);
            this._drawWorkspaces(cr);
            this._windowPlates.forEach(plate => this._drawWindow(cr, plate));
            if (this._plusPlate)
                this._drawPlus(cr);
            this._closedPlates.forEach(({button, left, right}) => {
                const round = {roundLeft: true, roundRight: true};
                Shapes.plate(cr, left, right, Color.PLATE_CLOSED, round);
                if (isLit(button, button.menuOpen))
                    Shapes.plate(cr, left, right, Color.WHITE, {...round, ...HOVER});
            });
            this._drawStats(cr);
            if (this._claude.visible)
                this._drawClaude(cr);
            this._trayPlates.forEach(({left, right}) =>
                Shapes.plate(cr, left, right, Color.PLATE, {roundLeft: true, roundRight: true}));
            this._drawClock(cr);
            Shapes.line(cr, this._canvas.width);
        }
        cr.$dispose();
    }

    _drawApps(cr) {
        const round = {roundLeft: true, roundRight: true};
        const right = EDGE_LEFT + APPS;
        Shapes.plate(cr, EDGE_LEFT, right, Color.PLATE, round);
        if (isLit(this._apps, Main.overview.visible && Main.overview.dash.showAppsButton.checked))
            Shapes.plate(cr, EDGE_LEFT, right, Color.WHITE, {...round, ...HOVER});
        Shapes.dots(cr, (EDGE_LEFT + right) / 2 + SLANT);
    }

    _drawWorkspaces(cr) {
        this._workspaces.forEach((button, i) => {
            const left = EDGE_LEFT + APPS + GAP + i * WORKSPACE;
            const round = {roundLeft: i === 0, roundRight: i === this._workspaces.length - 1};
            Shapes.plate(cr, left, left + WORKSPACE, button.checked ? Color.ACCENT : Color.PLATE, round);
            if (isLit(button))
                Shapes.plate(cr, left, left + WORKSPACE, Color.WHITE, {...round, ...HOVER});
            if (i > 0 && !button.checked && !this._workspaces[i - 1].checked)
                Shapes.seam(cr, left);
        });
    }

    _drawWindow(cr, {button, left, right, nameEnd, named}) {
        const middle = left + ICON_HALF;
        const controls = nameEnd < right;
        if (button.focused) {
            const footRight = !controls;
            Shapes.tab(cr, left, nameEnd, Color.ICON_FOCUSED, {footLeft: true, footRight});
            if (named) {
                Shapes.tab(cr, middle, nameEnd, Color.ACCENT, {footRight});
                Shapes.tabShadow(cr, middle);
            }
            if (isLit(button, button.menuOpen))
                Shapes.tab(cr, left, nameEnd, Color.WHITE, {footLeft: true, footRight, ...HOVER});
            if (controls) {
                this._drawControls(cr, middle, nameEnd, right, Color.DARK, Color.ACCENT_TRACK);
                Shapes.tabShadow(cr, nameEnd, {onControls: true});
            }
            return;
        }

        let icon = button.window.minimized ? Color.ICON_MINIMIZED : Color.ICON;
        if (button.attention)
            icon = Color.ACCENT;
        Shapes.plate(cr, left, middle, icon, {roundLeft: true, roundRight: !named});
        if (named)
            Shapes.plate(cr, middle, right, Color.PLATE, {roundRight: true});
        if (isLit(button, button.menuOpen))
            Shapes.plate(cr, left, right, Color.WHITE, {roundLeft: true, roundRight: true, ...HOVER});
        if (controls)
            this._drawControls(cr, middle, nameEnd, right, this._taskbar.player.playing ? Color.ACCENT : Color.DIM);
    }

    // The gauge below the song, and the part of the plate from `left` on, which
    // looks the same with and without the focus
    _drawControls(cr, middle, left, right, ...gaugeColors) {
        Shapes.gauge(cr, middle + SLANT + PADDING, left - middle - 2 * PADDING,
            this._taskbar.player.share, ...gaugeColors);
        Shapes.plate(cr, left, right, Color.PLATE_LIGHT, {roundRight: true});
        this._controls.forEach((control, i) => {
            const start = left + i * CONTROL;
            if (isLit(control))
                Shapes.plate(cr, start, start + CONTROL, Color.WHITE, {roundRight: start + CONTROL === right, ...HOVER});
            if (i > 0)
                Shapes.seam(cr, start);
        });
    }

    _drawClaude(cr) {
        const {left, right, text} = this._claudePlate;
        const {sessionWidth, timeLeft, warning} = this._claude;
        if (sessionWidth === null) {
            Shapes.plate(cr, left, right, Color.PLATE, {roundLeft: true, roundRight: true});
            return;
        }

        const middle = text + sessionWidth + PADDING - SLANT;
        Shapes.plate(cr, left, middle, warning ? Color.ACCENT : Color.PLATE, {roundLeft: true});
        Shapes.plate(cr, middle, right, Color.PLATE_LIGHT, {roundRight: true});
        if (isLit(this._claudeButton, this._claudeMenu.isOpen))
            Shapes.plate(cr, left, right, Color.WHITE, {roundLeft: true, roundRight: true, ...HOVER});
        if (timeLeft !== null && warning)
            Shapes.gauge(cr, text, sessionWidth, timeLeft, Color.DARK, Color.ACCENT_TRACK);
        else if (timeLeft !== null)
            Shapes.gauge(cr, text, sessionWidth, timeLeft);
    }

    _drawPlus(cr) {
        const {left, right} = this._plusPlate;
        const round = {roundLeft: true, roundRight: true};
        Shapes.plate(cr, left, right, Color.PLATE, round);
        if (isLit(this._plus))
            Shapes.plate(cr, left, right, Color.WHITE, {...round, ...HOVER});
        Shapes.plus(cr, (left + right) / 2 + SLANT);
    }

    _drawStats(cr) {
        const round = {roundLeft: true, roundRight: true};
        const cpu = this._cpuPlate;
        Shapes.plate(cr, cpu.left, cpu.right, Color.PLATE, round);
        if (this._cpuButton.hover)
            Shapes.plate(cr, cpu.left, cpu.right, Color.WHITE, {...round, ...HOVER});
        const {gpu, memory} = this._stats;
        const graph = cpu.left + SLANT + PADDING;
        const memoryGauge = (x, width, {used, total}) => Shapes.gauge(cr, x, width, used / total,
            used / total > MEMORY_WARNING ? Color.ACCENT : Color.DIM);
        if (gpu && cpu.ends.length > 1) { // it draws once before the layout follows a card that comes or goes
            Shapes.graph(cr, graph, 14, 10, this._stats.cpu, FULL_LOAD, Color.ACCENT);
            Shapes.graph(cr, graph, 15, -10, this._stats.gpuLoad.slice(-SAMPLES), FULL_LOAD, Color.DIM);
            [memory, gpu.memory].forEach((each, i) =>
                memoryGauge(cpu.ends[i] - cpu.percentWidth, cpu.percentWidth, each));
        } else {
            Shapes.graph(cr, graph, 20, 15, this._stats.cpu, FULL_LOAD, Color.ACCENT, Color.WHITE);
            memoryGauge(graph, cpu.ends[0] - graph, memory);
        }

        const {left, right, received, sent} = this._trafficPlate;
        Shapes.plate(cr, left, right, Color.PLATE, round);
        if (isLit(this._trafficButton))
            Shapes.plate(cr, left, right, Color.WHITE, {...round, ...HOVER});
        Shapes.graph(cr, left + SLANT + PADDING, 16, 12, this._stats.received.slice(-SAMPLES),
            FULL_TRAFFIC, Color.ACCENT);
        Shapes.graph(cr, left + SLANT + PADDING, 17, -7, this._stats.sent.slice(-SAMPLES),
            FULL_TRAFFIC, Color.DIM);
        Shapes.arrow(cr, received - 10, true, Color.ACCENT);
        Shapes.arrow(cr, sent - 10, false, Color.DIM);
    }

    _drawClock(cr) {
        const {date, time, right} = this._clock;
        Shapes.plate(cr, date, time, Color.PLATE, {roundLeft: true});
        Shapes.plate(cr, time, right, Color.ICON, {roundRight: true});
        if (this._dateMenu && isLit(this._dateMenu, this._dateMenu.menu.isOpen))
            Shapes.plate(cr, date, right, Color.WHITE, {roundLeft: true, roundRight: true, ...HOVER});
        if (this._dateMenu?._indicator.visible)
            Shapes.dot(cr, date + 8);
    }
});

const isLit = (actor, menuOpen = false) => actor.hover || actor.has_key_focus() || menuOpen;

// The shell pads one-digit hours with a space
const clockTime = dateTime => formatTime(dateTime, {timeOnly: true}).trim();

const percent = share => `${Math.round(share * 100)}%`;

const natural = actor => Math.ceil(actor.get_preferred_width(-1)[1]);

function place(actor, x, width, y = 0, height = HEIGHT) {
    const box = new Clutter.ActorBox();
    box.set_origin(Math.round(x), y);
    box.set_size(width, height);
    actor.allocate(box);
}

function placeValue(label, end) {
    const width = natural(label);
    placeText(label, end - width, width);
}

// Texts are centred on the plates, which end above the line
function placeText(actor, x, width) {
    const height = actor.get_preferred_height(-1)[1];
    place(actor, x, width, Math.round(14 - height / 2), height);
}
