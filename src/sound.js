// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';
import {getMixerControl} from 'resource:///org/gnome/shell/ui/status/volume.js';

import {parseParent, parseStreams} from './logic.js';

const DELAY = 150; // ms, because changes come in bursts

/** The process and those that started it. A browser plays sound in a child process. */
function lineage(pid) {
    const pids = [];
    while (pid > 1 && !pids.includes(pid)) {
        pids.push(pid);
        try {
            pid = parseParent(new TextDecoder().decode(GLib.file_get_contents(`/proc/${pid}/stat`)[1]));
        } catch {
            break; // it is gone, or the id is from a sandbox
        }
    }
    return pids;
}

/**
 * What is playing now. The mixer of the shell says when something changes, but
 * not what is paused or which process it is, so pactl tells the rest.
 */
export class Sound extends EventEmitter {
    constructor() {
        super();
        this.streams = []; // see parseStreams(), with all `pids`
        this._mixer = getMixerControl();
        if (!GLib.find_program_in_path('pactl'))
            return;

        const queueRead = () => this._queueRead();
        this._mixer.connectObject(
            'state-changed', queueRead,
            'stream-added', queueRead,
            'stream-removed', queueRead,
            'stream-changed', queueRead,
            this);
        this._queueRead();
    }

    destroy() {
        this._mixer.disconnectObject(this);
        this._cancellable?.cancel();
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
    }

    setMuted(streams, muted) {
        for (const {index} of streams)
            this._mixer.get_sink_inputs().find(input => input.index === index)?.change_is_muted(muted);
    }

    _queueRead() {
        this._timer ||= GLib.timeout_add(GLib.PRIORITY_DEFAULT, DELAY, () => {
            this._timer = 0;
            this._read().catch(logError);
            return GLib.SOURCE_REMOVE;
        });
    }

    async _read() {
        this._cancellable?.cancel(); // only the newest answer counts
        const cancellable = this._cancellable = new Gio.Cancellable();

        let streams = [];
        if (this._mixer.get_sink_inputs().length > 0) {
            const launcher = new Gio.SubprocessLauncher({
                flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE,
            });
            launcher.setenv('LC_ALL', 'C.UTF-8', true); // a decimal comma would break the JSON
            const process = launcher.spawnv(['pactl', '-f', 'json', 'list', 'sink-inputs']);
            const output = await new Promise((resolve, reject) => {
                process.communicate_utf8_async(null, null, (_process, result) => {
                    try {
                        resolve(process.communicate_utf8_finish(result)[1]);
                    } catch (e) {
                        reject(e);
                    }
                });
            });
            if (cancellable.is_cancelled())
                return;
            streams = parseStreams(output || '[]').map(stream => ({...stream, pids: lineage(stream.pid)}));
        }

        if (JSON.stringify(streams) === JSON.stringify(this.streams))
            return;
        this.streams = streams;
        this.emit('changed');
    }
}
