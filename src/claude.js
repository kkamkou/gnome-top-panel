// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {addSample, parseClaude, runsOut, SESSION_MINUTES} from './logic.js';

const TIMEOUT = 60; // seconds, well below the shortest interval

// The usage API is rate limited. These outlive the bar, because locking the
// screen disables the extension and unlocking must not cause an extra run.
let lastRun = -Infinity; // seconds, monotonic
let lastOutput = null;
let lastSession = null;
let running = null; // promise of the current run

const now = () => GLib.get_monotonic_time() / 1e6;

const label = (text, styleClass) => new St.Label({text, style_class: styleClass});

/** Keeps what the popup of the plate shows, so that it needs no extra runs. */
function remember(output) {
    const {usage} = parseClaude(output);
    if (!usage?.reset)
        return;
    const time = Date.now() / 1000;
    // the script cuts off the seconds, and resets are on the full minute
    const end = Math.ceil(time / 60 + usage.timeLeft * SESSION_MINUTES) * 60;
    const start = end - SESSION_MINUTES * 60;
    const used = parseInt(usage.session);
    const samples = addSample(lastSession?.samples ?? [], {time, used}, start);
    lastSession = {start, end, time, used, samples};
}

/** Runs the script and keeps what it printed. Never rejects. */
async function runScript(path) {
    lastRun = now();
    const cancellable = new Gio.Cancellable();
    let timer = 0;
    try {
        const process = Gio.Subprocess.new([path.replace(/^~(?=\/)/, GLib.get_home_dir())],
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, TIMEOUT, () => {
            timer = 0;
            process.force_exit();
            cancellable.cancel(); // its children may still hold the pipe
            return GLib.SOURCE_REMOVE;
        });
        lastOutput = await new Promise((resolve, reject) => {
            process.communicate_utf8_async(null, cancellable, (_process, result) => {
                try {
                    resolve(process.communicate_utf8_finish(result)[1]);
                } catch (e) {
                    reject(e);
                }
            });
        });
        remember(lastOutput);
    } catch (e) {
        console.warn(`Twoka Desktop Panel: Claude script failed: ${e.message}`);
        lastOutput = cancellable.is_cancelled() ? 'script timed out' : 'script failed';
    } finally {
        if (timer)
            GLib.source_remove(timer);
    }
}

/** The texts of the Claude plate. Runs the usage script in the background. */
export const ClaudeStats = GObject.registerClass({
    Signals: {'changed': {}},
},
class ClaudeStats extends St.BoxLayout {
    constructor(settings) {
        super({style_class: 'twoka-claude'});

        this._settings = settings;
        settings.connectObject(
            'changed::claude-script', () => this._schedule(),
            'changed::claude-interval', () => this._schedule(),
            this);
        this.connect('destroy', () => {
            this._destroyed = true;
            this._cancelTimer();
        });

        this._show();
        this._schedule();
        if (running) // since before the screen was locked
            this._run().catch(logError);
    }

    /** Width of the 5 hour part, or null when there is only a message. */
    get sessionWidth() {
        return this._session?.width ?? null;
    }

    /** Share of the 5 hours that is left, or null when unknown. */
    get timeLeft() {
        return this._timeLeft;
    }

    /**
     * The current 5 hours: start, end, and the time and per cent used of the
     * last run and of all `samples`. Null when the script printed something else.
     */
    get session() {
        return this._timeLeft === null ? null : lastSession;
    }

    /** Whether the 5 hours will be used up before the reset. */
    get warning() {
        const {session} = this;
        return session !== null && runsOut(session.used, (session.end - session.time) / 60);
    }

    _cancelTimer() {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
    }

    _schedule() {
        this._cancelTimer();
        this.visible = this._settings.get_string('claude-script') !== '';
        if (!this.visible)
            return;

        const wait = lastRun + this._settings.get_uint('claude-interval') - now();
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, Math.max(0, Math.ceil(wait)), () => {
            this._timer = 0;
            this._run().catch(logError);
            this._schedule();
            return GLib.SOURCE_REMOVE;
        });
    }

    async _run() {
        running ??= runScript(this._settings.get_string('claude-script')).finally(() => {
            running = null;
        });
        await running;
        if (!this._destroyed) {
            this._show();
            this.emit('changed');
        }
    }

    _show() {
        this.destroy_all_children();
        this._session = null;
        this._timeLeft = null;

        const {usage, parts} = lastOutput === null ? {parts: ['…']} : parseClaude(lastOutput);
        if (!usage) {
            parts.forEach((text, i) => this.add_child(label(text, i ? 'twoka-strong twoka-group' : 'twoka-dim')));
            return;
        }

        // the time to the reset names the 5 hours
        this._session = new St.BoxLayout();
        this._session.add_child(label(usage.reset ?? '5h', 'twoka-dim'));
        this._session.add_child(label(usage.session, 'twoka-strong twoka-value'));
        if (usage.reset)
            this._timeLeft = usage.timeLeft;
        if (this.warning)
            this._session.add_style_class_name('twoka-warning');
        this.add_child(this._session);
        this.add_child(label('7d', 'twoka-dim twoka-week'));
        this.add_child(label(usage.week, 'twoka-strong twoka-value'));
    }
});
