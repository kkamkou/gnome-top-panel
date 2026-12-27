// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {parseSong} from './logic.js';

const PLAYER = 'org.mpris.MediaPlayer2.Player';

/** What Spotify plays, over MPRIS. Follows it when it starts and quits. */
export class Player extends EventEmitter {
    constructor() {
        super();
        this.song = null; // see parseSong()
        this.playing = false;
        this._position = 0;
        this._cancellable = new Gio.Cancellable();
        Gio.DBusProxy.new_for_bus(
            Gio.BusType.SESSION, Gio.DBusProxyFlags.DO_NOT_AUTO_START, null,
            'org.mpris.MediaPlayer2.spotify', '/org/mpris/MediaPlayer2', PLAYER,
            this._cancellable, (_source, result) => {
                try {
                    this._proxy = Gio.DBusProxy.new_for_bus_finish(result);
                } catch (e) {
                    if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        logError(e);
                    return;
                }
                this._proxy.connectObject(
                    'g-properties-changed', () => this._sync(),
                    'g-signal::Seeked', () => this._readPosition(),
                    this);
                this._sync();
            });
    }

    destroy() {
        this._cancellable.cancel();
        this._proxy?.disconnectObject(this);
    }

    /** Share of the song that is over. */
    get share() {
        return this.song?.length > 0 ? Math.min(this._position / this.song.length, 1) : 0;
    }

    /** Spotify does not say when the position moves on. The next repaint shows it. */
    tick() {
        if (this.playing)
            this._readPosition(false);
    }

    previous() {
        this._control('Previous');
    }

    toggle() {
        this._control('PlayPause');
    }

    next() {
        this._control('Next');
    }

    _sync() {
        this.song = parseSong(this._proxy.get_cached_property('Metadata')?.recursiveUnpack());
        this.playing = this._proxy.get_cached_property('PlaybackStatus')?.unpack() === 'Playing';
        this.emit('changed');
        if (this.song)
            this._readPosition();
    }

    _readPosition(announce = true) {
        this._call('org.freedesktop.DBus.Properties.Get', new GLib.Variant('(ss)', [PLAYER, 'Position']), reply => {
            [this._position] = reply.recursiveUnpack();
            if (announce)
                this.emit('changed');
        });
    }

    _control(method) {
        this._call(method, null, () => {});
    }

    _call(method, parameters, onReply) {
        this._proxy.call(method, parameters, Gio.DBusCallFlags.NO_AUTO_START, -1, this._cancellable, (proxy, result) => {
            let reply;
            try {
                reply = proxy.call_finish(result);
            } catch (e) {
                // it may quit at any time
                if (!this._cancellable.is_cancelled() && proxy.g_name_owner)
                    logError(e);
                return;
            }
            onReply(reply);
        });
    }
}
