// SPDX-License-Identifier: GPL-2.0-or-later
import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const FLAT_EFFECT = 'twoka-flat';

// Clutter shows hidden actors when they get a new parent. Other extensions may
// have hidden an indicator on purpose, so keep that.
function moveTo(container, parent) {
    const {visible} = container;
    container.get_parent()?.remove_child(container);
    parent.add_child(container);
    container.visible = visible;
}

// The stock label says "en"
function upperCase(label) {
    label.text = label.text.toUpperCase();
}

/**
 * Takes the indicators out of the stock panel boxes, including those other
 * extensions add later, and puts them back on release().
 */
export class Tray {
    constructor(bar) {
        this.indicators = new St.BoxLayout(); // of other extensions
        this.language = new St.BoxLayout({style_class: 'twoka-language'});
        this.system = new St.BoxLayout({reactive: true});
        this._groups = [this.indicators, this.language, this.system];
        this._groups.forEach(group => bar.add_child(group));

        this._bar = bar;
        this._origins = new Map();
        this._boxes = [Main.panel._leftBox, Main.panel._centerBox, Main.panel._rightBox];

        this._boxes.forEach(box => box.connectObject('child-added', () => this._queueAdopt(), this));
        this.system.connect('captured-event', (_system, event) => this._onCapturedEvent(event));

        const {keyboard, quickSettings} = Main.panel.statusArea;
        // the shell adds the icons of the quick settings later, and new labels with each layout
        quickSettings?._indicators.connectObject('child-added', () => this._queueAdopt(), this);
        keyboard?._container.connectObject('child-added', (_container, label) => upperCase(label), this);
        keyboard?._container.get_children().forEach(upperCase);
        this.adopt();
    }

    adopt() {
        const {statusArea} = Main.panel;
        const stock = Main.sessionMode.panel.right.map(role => statusArea[role]?.container).filter(c => c);

        for (const box of this._boxes) {
            for (const container of box.get_children()) {
                if (container === this._bar)
                    continue;

                if (!this._origins.has(container))
                    container.connectObject('destroy', () => this._origins.delete(container), this);
                this._origins.set(container, box);

                if (container === statusArea.activities?.container) {
                    box.remove_child(container); // the workspace numbers replace it
                    continue;
                }

                if (container === statusArea.dateMenu?.container) {
                    box.remove_child(container);
                    this._bar.setDateMenu(statusArea.dateMenu);
                    continue;
                }

                if (container === statusArea.keyboard?.container) {
                    moveTo(container, this.language);
                } else if (stock.includes(container)) {
                    moveTo(container, this.system);
                } else {
                    moveTo(container, this.indicators);
                    container.add_effect_with_name(FLAT_EFFECT, new Clutter.DesaturateEffect());
                }
            }
        }

        // the usual order, whatever order they came in
        stock.filter(container => container.get_parent() === this.system)
            .forEach(container => this.system.set_child_above_sibling(container, null));

        // the power mode stays in the quick settings, only its icon goes
        const powerProfiles = statusArea.quickSettings?._powerProfiles;
        powerProfiles?.get_parent()?.remove_child(powerProfiles);
    }

    /** Put everything back where it came from. */
    release() {
        this._cancelAdopt();
        this._boxes.forEach(box => box.disconnectObject(this));

        // the bar's order, then those that were not on the bar
        const containers = new Set([
            ...this._groups.flatMap(group => group.get_children()),
            ...this._origins.keys(),
        ]);
        for (const container of containers) {
            container.disconnectObject(this);
            container.remove_effect_by_name(FLAT_EFFECT);
            moveTo(container, this._origins.get(container));
        }
        this._origins.clear();

        const {keyboard, quickSettings} = Main.panel.statusArea;
        quickSettings?._indicators.disconnectObject(this);
        if (quickSettings?._powerProfiles) {
            moveTo(quickSettings._powerProfiles, quickSettings._indicators);
            quickSettings._indicators.set_child_below_sibling(quickSettings._powerProfiles, quickSettings._system);
        }
        keyboard?._container.disconnectObject(this);
        keyboard?._keymapChanged(); // writes its labels again
    }

    // An indicator can't change parent while it is still being added
    _queueAdopt() {
        this._adoptLater ||= global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._adoptLater = 0;
            this.adopt();
            return false;
        });
    }

    _cancelAdopt() {
        if (this._adoptLater)
            global.compositor.get_laters().remove(this._adoptLater);
        this._adoptLater = 0;
    }

    // Middle click on the volume icon mutes instead of opening the menu
    _onCapturedEvent(event) {
        const type = event.type();
        if (type !== Clutter.EventType.BUTTON_PRESS && type !== Clutter.EventType.BUTTON_RELEASE)
            return Clutter.EVENT_PROPAGATE;
        if (event.get_button() !== Clutter.BUTTON_MIDDLE)
            return Clutter.EVENT_PROPAGATE;

        const volume = Main.panel.statusArea.quickSettings?._volumeOutput;
        if (!volume?.mapped)
            return Clutter.EVENT_PROPAGATE;
        const [x] = event.get_coords();
        const [left] = volume.get_transformed_position();
        if (x < left || x >= left + volume.width)
            return Clutter.EVENT_PROPAGATE;

        const stream = volume._output?.stream;
        if (type === Clutter.EventType.BUTTON_PRESS)
            stream?.change_is_muted(!stream.is_muted);
        return Clutter.EVENT_STOP;
    }
}
