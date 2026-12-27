// SPDX-License-Identifier: GPL-2.0-or-later
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {forecast, formatDuration, SESSION_MINUTES} from './logic.js';
import * as Shapes from './shapes.js';
import {PROCESSES, ProcessStats} from './stats.js';

const DELAY = 300; // ms, so that nothing flashes while the pointer crosses the bar
const DISTANCE = 6; // from the bar
const WIDTH = 256;
const CORES_HEIGHT = 32;
const METER_WIDTH = 64;
const METER_HEIGHT = 6;
const CHART_HEIGHT = 78;
const LABEL_MINUTES = 90; // after that, the curve reaches the text in the chart

const label = (text, styleClass, params) => new St.Label({text, style_class: styleClass, ...params});

function drawing(params, draw) {
    const area = new St.DrawingArea(params);
    area.connect('repaint', () => {
        const cr = area.get_context();
        draw(cr);
        cr.$dispose();
    });
    return area;
}

/** Load of each core and the busiest programs, while the pointer rests on `source`. */
export const CpuPopup = GObject.registerClass(
class CpuPopup extends St.BoxLayout {
    constructor(source, stats) {
        super({style_class: 'twoka-popup', orientation: Clutter.Orientation.VERTICAL, visible: false});
        this._source = source;
        this._processes = new ProcessStats();

        const count = stats.cores.length;
        const step = Math.min(16, Math.max(3, Math.floor(WIDTH / count)));
        const cores = drawing({
            style_class: 'twoka-chart',
            width: Math.max(WIDTH, count * step),
            height: CORES_HEIGHT,
        }, cr => Shapes.cores(cr, CORES_HEIGHT, step, stats.cores));
        this.add_child(label(`${count} cores`, 'twoka-dim'));
        this.add_child(cores);

        this._rows = Array.from({length: PROCESSES}, () => this._createRow());
        this._fullShare = 1 / count; // one core

        source.connectObject('notify::hover', () => this._onHover(), this);
        stats.connectObject('changed', () => cores.queue_repaint(), this);
        this._processes.connect('changed', (_processes, busiest) => this._show(busiest));
        this.connect('destroy', () => {
            source.disconnectObject(this);
            stats.disconnectObject(this);
            this.dismiss();
        });
        Main.uiGroup.add_child(this);
    }

    dismiss() {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
        this._processes.stop();
        this.hide();
    }

    _createRow() {
        const row = {name: label('', 'twoka-process-name'), value: label('', 'twoka-process-share'), share: 0};
        row.meter = drawing({width: METER_WIDTH, height: METER_HEIGHT, y_align: Clutter.ActorAlign.CENTER},
            cr => row.value.text && Shapes.meter(cr, METER_WIDTH, METER_HEIGHT, row.share));
        const box = new St.BoxLayout({style_class: 'twoka-process'});
        [row.name, row.meter, row.value].forEach(actor => box.add_child(actor));
        this.add_child(box);
        return row;
    }

    _onHover() {
        this.dismiss();
        if (!this._source.hover)
            return;
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DELAY, () => {
            this._timer = 0;
            this._open();
            return GLib.SOURCE_REMOVE;
        });
    }

    _open() {
        this._show([]);
        this._rows[0].name.text = '…'; // the first numbers take a second
        this._processes.start();

        const {x, y, width} = Main.layoutManager.primaryMonitor;
        const [sourceX] = this._source.get_transformed_position();
        const own = this.get_preferred_width(-1)[1];
        const wanted = sourceX + (this._source.width - own) / 2;
        this.set_position(
            Math.round(Math.max(x + DISTANCE, Math.min(wanted, x + width - own - DISTANCE))),
            y + Shapes.HEIGHT + DISTANCE);
        this.get_parent().set_child_above_sibling(this, null);
        this.show();
    }

    // A meter is full at one whole core, or at the busiest program if that uses more
    _show(busiest) {
        const full = Math.max(this._fullShare, busiest[0]?.share ?? 0);
        this._rows.forEach((row, i) => {
            const {name, share} = busiest[i] ?? {name: '', share: 0};
            row.name.text = name;
            row.value.text = name && `${(share * 100).toFixed(1)}%`;
            row.share = share / full;
            row.meter.queue_repaint();
        });
    }
});

/** How the 5 hours were used, and whether they last at this pace. */
export class ClaudeMenu extends PopupMenu.PopupMenu {
    constructor(source, claude, formatTime) {
        super(source, 0.5, St.Side.TOP);
        this._claude = claude;
        this._formatTime = formatTime;
        this.box.add_style_class_name('twoka-popup');

        const header = new St.BoxLayout();
        this._reset = label('', 'twoka-dim', {x_expand: true, x_align: Clutter.ActorAlign.END});
        header.add_child(label('5 hours', 'twoka-strong'));
        header.add_child(this._reset);

        const chart = new St.Widget({style_class: 'twoka-chart', layout_manager: new Clutter.BinLayout()});
        this._canvas = drawing({width: WIDTH, height: CHART_HEIGHT}, cr => this._draw(cr));
        chart.add_child(this._canvas);
        this._evenPace = label('even pace', 'twoka-even', {
            x_expand: true, y_expand: true, x_align: Clutter.ActorAlign.END, y_align: Clutter.ActorAlign.END,
        });
        chart.add_child(this._evenPace);

        this._result = label('', 'twoka-accent');
        this._detail = label('', 'twoka-dim');
        [header, chart, this._result, this._detail].forEach(actor => this.box.add_child(actor));

        this.actor.hide();
        Main.uiGroup.add_child(this.actor);
        Main.panel.menuManager.addMenu(this);
        claude.connectObject('changed', () => this._update(), source);
        source.connect('destroy', () => this.destroy());
        this._update();
    }

    _update() {
        const {session} = this._claude;
        this.sourceActor.reactive = session !== null;
        if (!session) {
            this.close();
            return;
        }

        const {end, time, used} = session;
        const minutesLeft = Math.max(0, (end - time) / 60);
        const result = forecast(used, minutesLeft);
        this._full = null;
        this._evenPace.visible = minutesLeft > LABEL_MINUTES;
        this._reset.text = `resets ${this._formatTime(end)}`;
        if (used >= 100) {
            this._result.text = 'Used up';
            this._detail.text = `${formatDuration(minutesLeft)} until the reset`;
        } else if (!result) {
            this._result.text = 'Too early to tell';
            this._detail.text = 'The 5 hours have just begun';
        } else if (result.fullIn === null) {
            this._result.text = 'Lasts until the reset';
            this._detail.text = `About ${Math.round(result.atReset)}% used by then`;
        } else {
            this._full = time + result.fullIn * 60;
            this._result.text = `Full at ${this._formatTime(this._full)}`;
            this._detail.text = `${formatDuration(minutesLeft - result.fullIn)} before the reset`;
        }
        this._canvas.queue_repaint();
    }

    _draw(cr) {
        const {session} = this._claude;
        if (!session)
            return;
        const x = time => (time - session.start) / (SESSION_MINUTES * 60);
        // nothing was used at the start, even if the first sample came later
        const points = [[0, 0], ...session.samples.map(({time, used}) => [x(time), Math.min(1, used / 100)])];
        Shapes.pace(cr, WIDTH, CHART_HEIGHT, points, this._full && x(this._full));
    }
}
