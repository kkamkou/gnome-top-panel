// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {parseGpu} from './logic.js';

const COMMAND = ['nvidia-smi', '--id=0', '--format=csv,noheader,nounits',
    '--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw'];

const readLine = (stream, cancellable) => new Promise((resolve, reject) => {
    stream.read_line_async(GLib.PRIORITY_DEFAULT, cancellable, (_stream, result) => {
        try {
            resolve(stream.read_line_finish_utf8(result)[0]);
        } catch (e) {
            reject(e);
        }
    });
});

/** The first NVIDIA card. One nvidia-smi keeps running and prints a line per interval. */
export class Gpu {
    constructor(interval) {
        this.latest = null; // see parseGpu(); null without a card
        this._cancellable = new Gio.Cancellable();
        if (GLib.find_program_in_path(COMMAND[0]))
            this._run([...COMMAND, `--loop=${interval}`]).catch(logError);
    }

    destroy() {
        this._cancellable.cancel();
        this._process?.force_exit();
    }

    async _run(command) {
        this._process = Gio.Subprocess.new(command,
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        const stream = new Gio.DataInputStream({base_stream: this._process.get_stdout_pipe()});
        try {
            let line;
            while ((line = await readLine(stream, this._cancellable)) !== null)
                this.latest = parseGpu(line);
        } catch (e) {
            if (!this._cancellable.is_cancelled())
                throw e;
        } finally {
            this.latest = null; // it ended, such as without a working driver
        }
    }
}
