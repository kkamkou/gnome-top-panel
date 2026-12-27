// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {parseClaude} from './logic.js';

// The usage API is rate limited. These outlive the bar, because locking the
// screen disables the extension and unlocking must not cause an extra run.
let lastRun = -Infinity; // seconds, monotonic
let lastOutput = null;
let running = false;

const now = () => GLib.get_monotonic_time() / 1e6;

const label = (text, styleClass) => new St.Label({text, style_class: styleClass});

/** The texts of the Claude plate. Runs the usage script in the background. */
export const ClaudeStats = GObject.registerClass(
class ClaudeStats extends St.BoxLayout {
    constructor(settings) {
        super({style_class: 'twoka-claude'});

        this._settings = settings;
        settings.connectObject('changed', () => this._schedule(), this);
        this.connect('destroy', () => {
            this._destroyed = true;
            this._cancelTimer();
        });

        this._show();
        this._schedule();
    }

    /** Share of the 5 hours that is left, or null when unknown. */
    get timeLeft() {
        return this._session ? this._timeLeft : null;
    }

    get gaugeWidth() {
        return this._session?.width ?? 0;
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
        lastRun = now();
        if (running)
            return;

        running = true;
        try {
            const script = this._settings.get_string('claude-script').replace(/^~(?=\/)/, GLib.get_home_dir());
            const process = Gio.Subprocess.new([script],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
            lastOutput = await new Promise((resolve, reject) => {
                process.communicate_utf8_async(null, null, (_process, result) => {
                    try {
                        resolve(process.communicate_utf8_finish(result)[1]);
                    } catch (e) {
                        reject(e);
                    }
                });
            });
        } catch (e) {
            console.warn(`Twoka Desktop Panel: Claude script failed: ${e.message}`);
            lastOutput = 'script failed';
        } finally {
            running = false;
        }

        if (!this._destroyed)
            this._show();
    }

    _show() {
        this.destroy_all_children();
        this._session = null;

        const {usage, parts} = lastOutput === null ? {parts: ['…']} : parseClaude(lastOutput);
        if (!usage) {
            parts.forEach((text, i) => this.add_child(label(text, i ? 'twoka-strong twoka-group' : 'twoka-dim')));
            return;
        }

        const session = new St.BoxLayout();
        session.add_child(label('5h', 'twoka-dim'));
        session.add_child(label(usage.session, 'twoka-strong twoka-value'));
        if (usage.reset) {
            session.add_child(label('reset', 'twoka-dim twoka-group'));
            session.add_child(label(usage.reset, 'twoka-strong twoka-value'));
            this._session = session;
            this._timeLeft = usage.timeLeft;
        }
        this.add_child(session);
        this.add_child(label('7d', 'twoka-dim twoka-week'));
        this.add_child(label(usage.week, 'twoka-value'));
    }
});
