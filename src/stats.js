// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {Gpu} from './gpu.js';
import {addTraffic, busiest, parseCpu, parseMemory, parseProcesses, parseTraffic} from './logic.js';

const INTERVAL = 2; // seconds
export const SAMPLES = 20; // on the bar
export const POPUP_SAMPLES = 84;
const SAVE_INTERVAL = 300; // seconds
export const PROCESSES = 4;

// /proc and /sys live in memory, so reading them does not block on a disk
const read = path => new TextDecoder().decode(GLib.file_get_contents(path)[1]);

// Bridges, tunnels and containers would count the same traffic again
const isHardware = name => GLib.file_test(`/sys/class/net/${name}/device`, GLib.FileTest.EXISTS);

// AMD, and Intel; the first value of each is the one for the whole package
const CPU_SENSORS = ['k10temp', 'zenpower', 'coretemp'];

/** The file with the temperature of the CPU, or null. */
function findCpuSensor() {
    const root = '/sys/class/hwmon';
    try {
        const dir = GLib.Dir.open(root, 0);
        for (let name; (name = dir.read_name()) !== null;) {
            if (CPU_SENSORS.includes(read(`${root}/${name}/name`).trim()))
                return `${root}/${name}/temp1_input`;
        }
    } catch {
        // no sensors at all, such as in a virtual machine
    }
    return null;
}

const today = () => GLib.DateTime.new_now_local().format('%F');

/** CPU load, GPU load and network traffic of the last intervals, oldest first, and the memory. */
export class SystemStats extends EventEmitter {
    constructor(settings) {
        super();
        this.cpu = new Array(SAMPLES).fill(0); // share of all cores, 0 to 1
        this.gpuLoad = new Array(POPUP_SAMPLES).fill(0); // 0 to 1
        this.received = new Array(POPUP_SAMPLES).fill(0); // bytes per second
        this.sent = new Array(POPUP_SAMPLES).fill(0);
        this.gpu = null; // the last sample, see parseGpu(); null without a card
        this._gpu = new Gpu(INTERVAL);
        this._cpuSensor = findCpuSensor();

        this._settings = settings;
        this._boot = read('/proc/sys/kernel/random/boot_id').trim();
        const bootTime = Number(read('/proc/stat').match(/^btime (\d+)$/m)[1]);
        this._bootDay = GLib.DateTime.new_from_unix_local(bootTime).format('%F');
        const [day, boot, received, sent, lastReceived, lastSent] = settings.get_value('traffic-today').deepUnpack();
        this.today = {day, boot, received, sent, lastReceived, lastSent}; // see addTraffic()

        this._last = this._read();
        this._save();
        this.cores = this._last.cores.map(() => 0); // only the last interval, 0 to 1
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, INTERVAL, () => {
            this._sample();
            return GLib.SOURCE_CONTINUE;
        });
    }

    destroy() {
        GLib.source_remove(this._timer);
        this._gpu.destroy();
        this._save();
    }

    // After a crash, the counters of the kernel still know what was missed
    _save() {
        const {day, boot, received, sent, lastReceived, lastSent} = this.today;
        this._settings.set_value('traffic-today',
            new GLib.Variant('(sstttt)', [day, boot, received, sent, lastReceived, lastSent]));
        this._savedAt = this._last.time;
    }

    _read() {
        const traffic = parseTraffic(read('/proc/net/dev'), isHardware);
        this.memory = parseMemory(read('/proc/meminfo')); // bytes, used and total
        this.temperature = this._readTemperature();
        this.today = addTraffic(this.today, {day: today(), boot: this._boot, bootDay: this._bootDay, ...traffic});
        return {
            time: GLib.get_monotonic_time() / 1e6,
            ...parseCpu(read('/proc/stat')),
            ...traffic,
        };
    }

    /** Of the CPU, in degrees, or null when unknown. */
    _readTemperature() {
        try {
            return this._cpuSensor && Number(read(this._cpuSensor)) / 1000;
        } catch {
            return null; // the driver was unloaded
        }
    }

    _sample() {
        const last = this._last;
        const now = this._last = this._read();
        // counters start again when a network device comes back
        const rate = (key, per, from = last, to = now) =>
            Math.max(0, to[key] - from[key]) / Math.max(1, to[per] - from[per]);

        push(this.cpu, rate('busy', 'total'));
        this.gpu = this._gpu.latest;
        push(this.gpuLoad, this.gpu?.load ?? 0);
        push(this.received, rate('received', 'time'));
        push(this.sent, rate('sent', 'time'));
        if (now.time - this._savedAt >= SAVE_INTERVAL)
            this._save();
        this.cores = now.cores.map((core, i) => rate('busy', 'total', last.cores[i] ?? core, core));
        this.emit('changed');
    }
}

/**
 * The busiest programs. Reads nothing until start(), because there are hundreds
 * of processes. Another program reads them, so that the shell never waits.
 */
export class ProcessStats extends EventEmitter {
    start() {
        this.stop();
        this._last = null;
        this._cancellable = new Gio.Cancellable();
        this._sample(this._cancellable).catch(logError);
    }

    stop() {
        this._cancellable?.cancel();
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
    }

    async _sample(cancellable) {
        const process = Gio.Subprocess.new(['sh', '-c', 'cat /proc/stat /proc/[0-9]*/stat'],
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        // not the utf8 variant, which fails when the kernel cut a name inside a character
        const output = await new Promise((resolve, reject) => {
            process.communicate_async(null, null, (_process, result) => {
                try {
                    resolve(process.communicate_finish(result)[1]);
                } catch (e) {
                    reject(e);
                }
            });
        });
        if (cancellable.is_cancelled())
            return;

        const now = parseProcesses(new TextDecoder().decode(output.get_data()));
        if (this._last)
            this.emit('changed', busiest(this._last, now, PROCESSES));

        // the first numbers need two samples, so don't wait long for the second
        const wait = this._last ? INTERVAL : 1;
        this._last = now;
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, wait, () => {
            this._timer = 0;
            this._sample(cancellable).catch(logError);
            return GLib.SOURCE_REMOVE;
        });
    }
}

function push(samples, value) {
    samples.shift();
    samples.push(value);
}
