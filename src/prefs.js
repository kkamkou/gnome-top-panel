// SPDX-License-Identifier: GPL-2.0-or-later
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class TwokaPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window._settings = settings;

        const script = new Adw.EntryRow({title: 'Usage script (empty hides the plate)', show_apply_button: true});
        script.text = settings.get_string('claude-script');
        script.connect('apply', () => settings.set_string('claude-script', script.text.trim()));

        const interval = Adw.SpinRow.new_with_range(120, 3600, 30);
        interval.title = 'Refresh interval';
        interval.subtitle = 'Seconds. The usage API is rate limited, so 120 is the minimum.';
        settings.bind('claude-interval', interval, 'value', Gio.SettingsBindFlags.DEFAULT);

        const group = new Adw.PreferencesGroup({title: 'Claude'});
        group.add(script);
        group.add(interval);
        const page = new Adw.PreferencesPage();
        page.add(group);
        window.add(page);
    }
}
