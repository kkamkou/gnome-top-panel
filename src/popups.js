// SPDX-License-Identifier: GPL-2.0-or-later
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {followPopupFont} from './font.js';
import {forecast, formatBytes, formatDuration, SESSION_MINUTES} from './logic.js';
import * as Shapes from './shapes.js';
import {Color} from './shapes.js';
import {PROCESSES, ProcessStats} from './stats.js';

const DELAY = 300; // ms, so that nothing flashes while the pointer crosses the bar
const DISTANCE = 6; // from the bar
const WIDTH = 256;
const CORES_HEIGHT = 32;
const METER_WIDTH = 64;
const METER_HEIGHT = 6;
const GPU_HEIGHT = 28;
const TRAFFIC_HEIGHT = 60;
const TRAFFIC_BASE = 40; // received goes up from here, sent goes down
const CHART_HEIGHT = 78;
// load and traffic that fill their graphs, so that an idle machine shows low bars
export const FULL_LOAD = 0.5;
export const FULL_TRAFFIC = 100e3;

const LABEL_MINUTES = 90; // after that, the curve reaches the text in the chart

const label = (text, styleClass, params) => new St.Label({text, style_class: styleClass, ...params});

/** One text on the left and one on the right. */
function row(left, right) {
    const box = new St.BoxLayout();
    left.x_expand = true;
    box.add_child(left);
    box.add_child(right);
    return box;
}

const degrees = value => `${Math.round(value)}°`;

function memoryText({used, total}) {
    const gigabytes = bytes => (bytes / 1024 ** 3).toFixed(bytes < 9.95 * 1024 ** 3 ? 1 : 0);
    return `${gigabytes(used)} of ${gigabytes(total)} GB`;
}

/** What the shell knows about the connection in use, without asking again. */
function connection() {
    const client = Main.panel.statusArea.quickSettings?._network?._client;
    if (!client)
        return {name: 'Network', address: ''};
    const active = client.primary_connection;
    const config = active?.ip4_config ?? active?.ip6_config;
    return {name: active?.id ?? 'Not connected', address: config?.get_addresses()[0]?.get_address() ?? ''};
}

function drawing(params, draw) {
    const area = new St.DrawingArea(params);
    area.connect('repaint', () => {
        const cr = area.get_context();
        draw(cr);
        cr.$dispose();
    });
    return area;
}

/** Opens while the pointer rests on `source`. */
const HoverPopup = GObject.registerClass(
class HoverPopup extends St.BoxLayout {
    constructor(source, settings) {
        super({style_class: 'twoka-popup', orientation: Clutter.Orientation.VERTICAL, visible: false});
        this._source = source;
        followPopupFont(this, settings);
        source.connectObject('notify::hover', () => this._onHover(), this);
        this.connect('destroy', () => {
            source.disconnectObject(this);
            this.dismiss();
        });
        Main.uiGroup.add_child(this);
    }

    dismiss() {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
        this.hide();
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
});

/** Load of each core, the memory, the busiest programs, and the graphics card if there is one. */
export const CpuPopup = GObject.registerClass(
class CpuPopup extends HoverPopup {
    constructor(source, stats, settings) {
        super(source, settings);
        this._stats = stats;
        this._processes = new ProcessStats();

        const count = stats.cores.length;
        const step = Math.min(16, Math.max(3, Math.floor(WIDTH / count)));
        this._cores = drawing({
            style_class: 'twoka-chart',
            width: Math.max(WIDTH, count * step),
            height: CORES_HEIGHT,
        }, cr => Shapes.cores(cr, CORES_HEIGHT, step, stats.cores));
        this._cpu = label('', 'twoka-dim');
        this._memory = label('', 'twoka-dim');
        this.add_child(row(this._cpu, this._memory));
        this.add_child(this._cores);

        this._rows = Array.from({length: PROCESSES}, () => this._createRow());
        this._fullShare = 1 / count; // one core
        this._buildGpu();

        stats.connectObject('changed', () => this._update(), this);
        this._processes.connect('changed', (_processes, busiest) => this._show(busiest));
        this.connect('destroy', () => stats.disconnectObject(this));
    }

    dismiss() {
        super.dismiss();
        this._processes?.stop();
    }

    _createRow() {
        const process = {name: label('', 'twoka-process-name'), value: label('', 'twoka-process-share'), share: 0};
        process.meter = drawing({width: METER_WIDTH, height: METER_HEIGHT, y_align: Clutter.ActorAlign.CENTER},
            cr => process.value.text && Shapes.meter(cr, METER_WIDTH, METER_HEIGHT, process.share));
        const box = new St.BoxLayout({style_class: 'twoka-process'});
        [process.name, process.meter, process.value].forEach(actor => box.add_child(actor));
        this.add_child(box);
        return process;
    }

    _buildGpu() {
        const stats = this._stats;
        this._gpuName = label('', 'twoka-strong twoka-gpu-name');
        this._gpuName.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._gpuState = label('', 'twoka-dim');
        this._gpuGraph = drawing({style_class: 'twoka-chart', width: WIDTH, height: GPU_HEIGHT}, cr => {
            Shapes.ground(cr, WIDTH, GPU_HEIGHT);
            Shapes.graph(cr, 3, GPU_HEIGHT - 2, GPU_HEIGHT - 6, stats.gpuLoad, FULL_LOAD, Color.ACCENT, Color.WHITE);
        });
        this._gpuMeter = drawing({width: METER_WIDTH, height: METER_HEIGHT, y_align: Clutter.ActorAlign.CENTER}, cr => {
            const {used, total} = stats.gpu?.memory ?? {used: 0, total: 1};
            Shapes.meter(cr, METER_WIDTH, METER_HEIGHT, used / total, Color.DIM);
        });
        this._gpuMemory = label('', 'twoka-dim', {x_expand: true, x_align: Clutter.ActorAlign.END});
        const memory = new St.BoxLayout({style_class: 'twoka-gpu-memory'});
        [label('memory', 'twoka-dim'), this._gpuMeter, this._gpuMemory].forEach(actor => memory.add_child(actor));

        this._gpu = new St.BoxLayout({style_class: 'twoka-gpu', orientation: Clutter.Orientation.VERTICAL});
        [row(this._gpuName, this._gpuState), this._gpuGraph, memory].forEach(actor => this._gpu.add_child(actor));
        this.add_child(this._gpu);
    }

    _open() {
        this._show([]);
        this._rows[0].name.text = '…'; // the first numbers take a second
        this._processes.start();
        this._update();
        super._open();
    }

    _update() {
        const {cores, temperature, memory, gpu} = this._stats;
        this._cpu.text = `${cores.length} cores${temperature === null ? '' : ` ${degrees(temperature)}`}`;
        this._memory.text = `memory ${memoryText(memory)}`;
        this._cores.queue_repaint();

        this._gpu.visible = gpu !== null;
        if (!gpu)
            return;
        this._gpuName.text = gpu.name;
        this._gpuState.text = [
            gpu.temperature !== null && degrees(gpu.temperature),
            gpu.power !== null && `${Math.round(gpu.power)} W`,
        ].filter(text => text).join('  ');
        this._gpuMemory.text = memoryText(gpu.memory);
        this._gpuGraph.queue_repaint();
        this._gpuMeter.queue_repaint();
    }

    // A meter is full at one whole core, or at the busiest program if that uses more
    _show(busiest) {
        const full = Math.max(this._fullShare, busiest[0]?.share ?? 0);
        this._rows.forEach((process, i) => {
            const {name, share} = busiest[i] ?? {name: '', share: 0};
            process.name.text = name;
            process.value.text = name && `${(share * 100).toFixed(1)}%`;
            process.share = share / full;
            process.meter.queue_repaint();
        });
    }
});

/** The connection, its traffic in the last minutes, and what today added up to. */
export const TrafficPopup = GObject.registerClass(
class TrafficPopup extends HoverPopup {
    constructor(source, stats, settings) {
        super(source, settings);
        this._stats = stats;

        this._name = label('', 'twoka-strong twoka-connection');
        this._name.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._address = label('', 'twoka-dim');
        this._graph = drawing({style_class: 'twoka-chart', width: WIDTH, height: TRAFFIC_HEIGHT}, cr => {
            Shapes.ground(cr, WIDTH, TRAFFIC_HEIGHT);
            Shapes.graph(cr, 3, TRAFFIC_BASE, TRAFFIC_BASE - 4, stats.received, FULL_TRAFFIC, Color.ACCENT);
            Shapes.graph(cr, 3, TRAFFIC_BASE + 1, TRAFFIC_BASE + 5 - TRAFFIC_HEIGHT, stats.sent, FULL_TRAFFIC, Color.DIM);
        });
        this._received = label('', 'twoka-accent');
        this._sent = label('', 'twoka-sent');
        const totals = new St.BoxLayout();
        totals.add_child(this._received);
        totals.add_child(this._sent);

        this.add_child(row(this._name, this._address));
        this.add_child(this._graph);
        this.add_child(row(label('Today', 'twoka-dim'), totals));

        stats.connectObject('changed', () => this._update(), this);
        this.connect('destroy', () => stats.disconnectObject(this));
    }

    _open() {
        this._update();
        super._open();
    }

    _update() {
        const {name, address} = connection();
        this._name.text = name;
        this._address.text = address;
        this._received.text = `↓ ${formatBytes(this._stats.today.received)}`;
        this._sent.text = `↑ ${formatBytes(this._stats.today.sent)}`;
        this._graph.queue_repaint();
    }
});

/** How the 5 hours were used, and whether they last at this pace. */
export class ClaudeMenu extends PopupMenu.PopupMenu {
    constructor(source, claude, settings, formatTime) {
        super(source, 0.5, St.Side.TOP);
        this._claude = claude;
        this._formatTime = formatTime;
        this.box.add_style_class_name('twoka-popup');
        followPopupFont(this.box, settings);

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
