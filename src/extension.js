// SPDX-License-Identifier: GPL-2.0-or-later
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Bar} from './bar.js';

export default class TwokaDesktopPanel extends Extension {
    enable() {
        // The bar goes into the stock panel instead of replacing it, so menus,
        // shortcuts, struts and other extensions' indicators keep working.
        // As wide as the monitor, it leaves the stock side boxes no room.
        Main.panel.add_style_class_name('twoka');
        this._bar = new Bar(this);
        Main.panel._centerBox.add_child(this._bar);
    }

    disable() {
        this._bar.restoreStockItems();
        this._bar.destroy();
        this._bar = null;
        Main.panel.remove_style_class_name('twoka');
    }
}
