// SPDX-License-Identifier: GPL-2.0-or-later
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GnomeDesktop from 'gi://GnomeDesktop';
import GObject from 'gi://GObject';
import Mtk from 'gi://Mtk';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {ClaudeStats} from './claude.js';
import {fitNames} from './logic.js';
import * as Shapes from './shapes.js';
import {Color, HEIGHT, SLANT} from './shapes.js';
import {Taskbar} from './taskbar.js';
import {Tray} from './tray.js';

const EDGE_LEFT = 12;
const EDGE_RIGHT = 18;
const ICON_HALF = 34;
const PADDING = 12;
const GAP = 4;
const GAP_FOCUSED = 12;
const WORKSPACE = 30;
const CLOSED = 32;
const CLOSED_GAP = 2;
const SECTION = 16;

const HOVER = {alpha: 0.08};

/**
 * The whole bar. Children only hold text and icons; the plates behind them are
 * drawn on one canvas, because slanted neighbours overlap each other's boxes.
 */
export const Bar = GObject.registerClass(
class Bar extends St.Widget {
    constructor(extension) {
        super({name: 'twokaBar'});

        this._canvas = new St.DrawingArea();
        this._canvas.connect('repaint', () => this._draw());
        this.add_child(this._canvas);

        const iconsDir = extension.dir.get_child('icons');
        this._buildWorkspaces();
        this._buildTaskbar(iconsDir);
        this._buildClaude(extension.getSettings(), iconsDir);
        this._buildClock();
        this._tray = new Tray(this);
        this.add_child(this._tray);

        Main.layoutManager.connectObject('monitors-changed', () => this.queue_relayout(), this);
        Main.panel.connectObject('scroll-event',
            (_panel, event) => Main.wm.handleWorkspaceScroll(event), this);
        this.connect('destroy', () => this._taskbar.destroy());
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
        dateMenu.connectObject('notify::hover', () => this._canvas.queue_repaint(), this);
        dateMenu.menu.connectObject('open-state-changed', () => this._canvas.queue_repaint(), this);
        dateMenu._indicator.connectObject('notify::visible', () => this._canvas.queue_repaint(), this);
        this.insert_child_above(dateMenu.container, this._canvas);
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
        button.connect('notify::hover', () => this._canvas.queue_repaint());
        this.add_child(button);
        return button;
    }

    _buildTaskbar(iconsDir) {
        this._taskbar = new Taskbar(iconsDir);
        this._taskbar.connect('button-added', (_taskbar, button) => {
            button.connect('notify::hover', () => this._canvas.queue_repaint());
            this.add_child(button);
        });
        this._taskbar.connect('changed', () => this.queue_relayout());
    }

    _buildClaude(settings, iconsDir) {
        this._claudeIcon = new St.Icon({
            style_class: 'twoka-claude-icon',
            gicon: new Gio.FileIcon({file: iconsDir.get_child('claude-symbolic.svg')}),
            icon_size: 24,
        });
        this._claude = new ClaudeStats(settings);
        this._claude.bind_property('visible', this._claudeIcon, 'visible', GObject.BindingFlags.SYNC_CREATE);
        this.add_child(this._claudeIcon);
        this.add_child(this._claude);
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
        const twelveHours = this._wallClock.clock.match(/[ap]\.?m/i);
        // the weekday follows the language of the desktop, not the date format
        this._weekday.text = new Date().toLocaleDateString(undefined, {weekday: 'short'});
        this._date.text = now.format('%d.%m.%Y');
        this._time.text = now.format(twelveHours ? '%-I:%M %p' : '%H:%M');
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
        this._canvas.queue_repaint();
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

        const trayWidth = natural(this._tray);
        const tray = date - GAP - trayWidth;
        this._trayPlate = {left: tray, right: tray + trayWidth};
        place(this._tray, tray + SLANT, trayWidth);

        if (!this._claude.visible)
            return tray - SECTION;

        const textWidth = natural(this._claude);
        const claudeRight = tray - SECTION;
        const claude = claudeRight - ICON_HALF - 2 * PADDING - textWidth;
        const text = claude + ICON_HALF + SLANT + PADDING;
        this._claudePlate = {left: claude, right: claudeRight, text};
        place(this._claudeIcon, claude + SLANT + ICON_HALF / 2 - 12, 24, 2, 24);
        placeText(this._claude, text, textWidth);
        return claude - SECTION;
    }

    _layoutLeft(end) {
        const {windows, closed} = this._taskbar;
        const fits = (x, width) => x + width <= end;
        let x = EDGE_LEFT;

        this._workspaces.forEach((button, i) => place(button, x + SLANT + i * WORKSPACE, WORKSPACE));
        x += this._workspaces.length * WORKSPACE + 18;

        const focused = windows.findIndex(button => button.focused);
        const fixed = windows.length * (ICON_HALF + GAP) + GAP_FOCUSED - GAP + 10 +
            closed.length * (CLOSED + CLOSED_GAP);
        const names = fitNames(windows.map(button => button.nameWidth), focused, end - x - fixed, 2 * PADDING);

        const monitor = Main.layoutManager.primaryMonitor;
        this._windowPlates = [];
        windows.forEach((button, i) => {
            const width = ICON_HALF + (names[i] === null ? 0 : names[i] + 2 * PADDING);
            if (!fits(x, width)) {
                place(button, 0, 0);
                return;
            }
            place(button, x + SLANT, width);
            button.window.set_icon_geometry(new Mtk.Rectangle({
                x: Math.round(monitor.x + x + SLANT), y: monitor.y, width: Math.round(width), height: HEIGHT,
            }));
            this._windowPlates.push({button, left: x, right: x + width, named: names[i] !== null});
            x += width + (button.focused ? GAP_FOCUSED : GAP);
        });
        x += 10;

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
        if (this._clock) {
            this._drawWorkspaces(cr);
            this._windowPlates.forEach(plate => this._drawWindow(cr, plate));
            this._closedPlates.forEach(({button, left, right}) => {
                const round = {roundLeft: true, roundRight: true};
                Shapes.plate(cr, left, right, Color.PLATE_CLOSED, round);
                if (button.hover)
                    Shapes.plate(cr, left, right, Color.WHITE, {...round, ...HOVER});
            });
            if (this._claude.visible)
                this._drawClaude(cr);
            Shapes.plate(cr, this._trayPlate.left, this._trayPlate.right, Color.PLATE,
                {roundLeft: true, roundRight: true});
            this._drawClock(cr);
            Shapes.line(cr, this._canvas.width);
        }
        cr.$dispose();
    }

    _drawWorkspaces(cr) {
        this._workspaces.forEach((button, i) => {
            const left = EDGE_LEFT + i * WORKSPACE;
            const round = {roundLeft: i === 0, roundRight: i === this._workspaces.length - 1};
            Shapes.plate(cr, left, left + WORKSPACE, button.checked ? Color.ACCENT : Color.PLATE, round);
            if (button.hover)
                Shapes.plate(cr, left, left + WORKSPACE, Color.WHITE, {...round, ...HOVER});
        });
    }

    _drawWindow(cr, {button, left, right, named}) {
        const middle = left + ICON_HALF;
        if (button.focused) {
            Shapes.tab(cr, left, right, Color.ICON_FOCUSED, {footLeft: true});
            if (named)
                Shapes.tab(cr, middle, right, Color.ACCENT);
            if (button.hover)
                Shapes.tab(cr, left, right, Color.WHITE, {footLeft: true, ...HOVER});
            return;
        }

        const icon = button.window.minimized ? Color.ICON_MINIMIZED : Color.ICON;
        Shapes.plate(cr, left, middle, icon, {roundLeft: true, roundRight: !named});
        if (named)
            Shapes.plate(cr, middle, right, Color.PLATE, {roundRight: true});
        if (button.hover)
            Shapes.plate(cr, left, right, Color.WHITE, {roundLeft: true, roundRight: true, ...HOVER});
    }

    _drawClaude(cr) {
        const {left, right, text} = this._claudePlate;
        Shapes.plate(cr, left, left + ICON_HALF, Color.ICON, {roundLeft: true});
        Shapes.plate(cr, left + ICON_HALF, right, Color.PLATE, {roundRight: true});
        if (this._claude.timeLeft !== null)
            Shapes.gauge(cr, text, this._claude.gaugeWidth, this._claude.timeLeft);
    }

    _drawClock(cr) {
        const {date, time, right} = this._clock;
        Shapes.plate(cr, date, time, Color.PLATE, {roundLeft: true});
        Shapes.plate(cr, time, right, Color.ICON, {roundRight: true});
        if (this._dateMenu?.hover || this._dateMenu?.menu.isOpen)
            Shapes.plate(cr, date, right, Color.WHITE, {roundLeft: true, roundRight: true, ...HOVER});
        if (this._dateMenu?._indicator.visible)
            Shapes.dot(cr, date + 8);
    }
});

const natural = actor => Math.ceil(actor.get_preferred_width(-1)[1]);

function place(actor, x, width, y = 0, height = HEIGHT) {
    const box = new Clutter.ActorBox();
    box.set_origin(Math.round(x), y);
    box.set_size(width, height);
    actor.allocate(box);
}

// Texts are centred on the plates, which end above the line
function placeText(actor, x, width) {
    const height = actor.get_preferred_height(-1)[1];
    place(actor, x, width, Math.round(14 - height / 2), height);
}
