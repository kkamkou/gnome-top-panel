// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';

import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {parseCpu, parseTraffic} from './logic.js';

const INTERVAL = 2; // seconds
export const SAMPLES = 20;

// /proc and /sys live in memory, so reading them does not block on a disk
const read = path => new TextDecoder().decode(GLib.file_get_contents(path)[1]);

// Bridges, tunnels and containers would count the same traffic again
const isHardware = name => GLib.file_test(`/sys/class/net/${name}/device`, GLib.FileTest.EXISTS);

/** CPU load and network traffic of the last SAMPLES intervals, oldest first. */
export class SystemStats extends EventEmitter {
    constructor() {
        super();
        this.cpu = new Array(SAMPLES).fill(0); // share of all cores, 0 to 1
        this.received = new Array(SAMPLES).fill(0); // bytes per second
        this.sent = new Array(SAMPLES).fill(0);

        this._last = this._read();
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, INTERVAL, () => {
            this._sample();
            return GLib.SOURCE_CONTINUE;
        });
    }

    destroy() {
        GLib.source_remove(this._timer);
    }

    _read() {
        return {
            time: GLib.get_monotonic_time() / 1e6,
            ...parseCpu(read('/proc/stat')),
            ...parseTraffic(read('/proc/net/dev'), isHardware),
        };
    }

    _sample() {
        const last = this._last;
        const now = this._last = this._read();
        // counters start again when a network device comes back
        const rate = (key, per) => Math.max(0, now[key] - last[key]) / Math.max(1, now[per] - last[per]);

        push(this.cpu, rate('busy', 'total'));
        push(this.received, rate('received', 'time'));
        push(this.sent, rate('sent', 'time'));
        this.emit('changed');
    }
}

function push(samples, value) {
    samples.shift();
    samples.push(value);
}
