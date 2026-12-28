// SPDX-License-Identifier: GPL-2.0-or-later
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const SIGNALS = [
    ['close', 'Close'],
    ['TERM', 'SIGTERM'],
    ['KILL', 'SIGKILL'],
];

export default class TwokaPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window._settings = settings;

        const signal = new Adw.ComboRow({
            title: 'Middle click sends',
            subtitle: 'Close lets the app ask to save. SIGTERM and SIGKILL end the app with all its windows.',
            model: Gtk.StringList.new(SIGNALS.map(([, label]) => label)),
        });
        signal.selected = SIGNALS.findIndex(([value]) => value === settings.get_string('close-signal'));
        signal.connect('notify::selected', () => settings.set_string('close-signal', SIGNALS[signal.selected][0]));

        const script = new Adw.EntryRow({title: 'Usage script (empty hides the plate)', show_apply_button: true});
        script.text = settings.get_string('claude-script');
        script.connect('apply', () => settings.set_string('claude-script', script.text.trim()));

        const interval = Adw.SpinRow.new_with_range(120, 3600, 30);
        interval.title = 'Refresh interval';
        interval.subtitle = 'Seconds. The usage API is rate limited, so 120 is the minimum.';
        settings.bind('claude-interval', interval, 'value', Gio.SettingsBindFlags.DEFAULT);

        const windows = new Adw.PreferencesGroup({title: 'Windows'});
        windows.add(signal);
        const claude = new Adw.PreferencesGroup({title: 'Claude'});
        claude.add(script);
        claude.add(interval);
        const page = new Adw.PreferencesPage();
        page.add(windows);
        page.add(claude);
        window.add(page);
    }
}
