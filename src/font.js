// SPDX-License-Identifier: GPL-2.0-or-later
const POPUP = 13 / 15; // size of the text in the popups, compared with the bar

/** Gives `actor`, and all texts in it, the font of the settings. */
export function followFont(actor, settings, scale = 1) {
    const sync = () => {
        const family = settings.get_string('font-family');
        const size = Math.round(settings.get_uint('font-size') * scale);
        actor.style = `font-family: "${family}", sans-serif; font-size: ${size}px;`;
    };
    settings.connectObject('changed::font-family', sync, 'changed::font-size', sync, actor);
    sync();
}

export const followPopupFont = (actor, settings) => followFont(actor, settings, POPUP);
