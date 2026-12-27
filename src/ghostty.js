// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const lookup = () => Shell.AppSystem.get_default().lookup_app('com.mitchellh.ghostty.desktop');

export const isInstalled = () => lookup() !== null;

/** Opens a tab in the Ghostty window used last and shows it, or starts Ghostty. */
export function openTab() {
    const app = lookup();
    if (!app)
        return;
    const [window] = app.get_windows(); // this workspace first, then the last used one
    const path = window?.get_gtk_window_object_path();
    if (!path) {
        app.activate();
        Main.overview.hide();
        return;
    }

    Gio.DBusActionGroup.get(Gio.DBus.session, window.get_gtk_unique_bus_name(), path)
        .activate_action('new-tab', null);
    Main.activateWindow(window);
}
