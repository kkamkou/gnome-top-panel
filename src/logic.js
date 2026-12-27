// SPDX-License-Identifier: GPL-2.0-or-later
// Everything here is plain JavaScript without Shell imports, so `make test` can run it.

export const NAME_MAX = 216; // 24 characters
export const NAME_MIN = 45; // 5 characters

const SESSION_MINUTES = 5 * 60;

/**
 * Decide how wide each window name may be.
 *
 * Names shorten first, then unfocused windows lose theirs, and the focused
 * name gives way last.
 *
 * @param {number[]} names - natural width of each name
 * @param {number} focused - index of the focused window, or -1
 * @param {number} available - width all names may take together
 * @param {number} padding - extra width a window needs as soon as it has a name
 * @returns {(number|null)[]} width per name, null for icon only
 */
export function fitNames(names, focused, available, padding) {
    const full = names.map(n => Math.min(n, NAME_MAX));
    const total = widths => widths.reduce((sum, w) => sum + (w === null ? 0 : w + padding), 0);

    for (let cap = NAME_MAX; cap >= NAME_MIN; cap--) {
        const widths = full.map((w, i) => i === focused ? w : Math.min(w, cap));
        if (total(widths) <= available)
            return widths;
    }

    const room = available - padding;
    return full.map((w, i) => i === focused && room >= NAME_MIN ? Math.min(w, room) : null);
}

/**
 * @param {string} title - window title
 * @param {string} appName
 * @returns {string} the title without the app name, which the icon already shows
 */
export function shortTitle(title, appName) {
    title = (title ?? '').trim();
    for (const dash of [' - ', ' – ', ' — ']) {
        if (title.endsWith(dash + appName))
            title = title.slice(0, -(dash + appName).length).trim();
    }
    // terminals often use the working directory as title
    if (/^[~/]\S*[^/\s]$/.test(title))
        title = title.split('/').at(-1);
    return title || appName;
}

/**
 * @param {string} output - what the Claude usage script printed
 * @returns {{usage: object}|{parts: string[]}} the usage, or up to two short texts
 */
export function parseClaude(output) {
    const line = (output ?? '').trim().split('\n')[0];

    const usage = line.match(/^5h: (\d+%)(?: \(([^)]+)\))? \| 7d: (\d+%)/);
    if (usage) {
        const [, session, reset, week] = usage;
        const time = reset?.match(/^(?:(\d+)h ?)?(?:(\d+)m)?$/);
        const minutes = time ? Number(time[1] ?? 0) * 60 + Number(time[2] ?? 0) : 0;
        return {
            usage: {
                session,
                week,
                reset: reset?.replace(' ', '') ?? null,
                timeLeft: Math.min(minutes / SESSION_MINUTES, 1),
            },
        };
    }

    const parts = line.replace(/^(Claude|statusline): /, '').split(' | ').slice(0, 2);
    return {parts: parts[0] ? parts : ['no data']};
}
