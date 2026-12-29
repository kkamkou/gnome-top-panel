// SPDX-License-Identifier: GPL-2.0-or-later
// Everything here is plain JavaScript without Shell imports, so `make test` can run it.

export const NAME_MAX = 216; // about 30 characters
export const NAME_MIN = 45; // about 6 characters

export const SESSION_MINUTES = 5 * 60;
const MESSAGE_MAX = 24; // characters, so that an error leaves room for the windows
const FORECAST_MINUTES = 15; // before that, one long answer decides the pace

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
    return full.map((w, i) => i === focused && room >= Math.min(w, NAME_MIN) ? Math.min(w, room) : null);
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

    const parts = line.replace(/^(Claude|statusline): /, '').split(' | ').slice(0, 2)
        .map(text => text.length > MESSAGE_MAX ? `${text.slice(0, MESSAGE_MAX - 1).trimEnd()}…` : text);
    return {parts: parts[0] ? parts : ['no data']};
}

/**
 * What happens to the 5 hours if the use goes on at the average pace so far.
 *
 * @param {number} used - per cent
 * @param {number} minutesLeft - until the reset
 * @returns {{atReset: number, fullIn: number|null}|null} per cent used at the
 *     reset, and minutes until nothing is left; null when it is too early to say
 */
export function forecast(used, minutesLeft) {
    const elapsed = SESSION_MINUTES - minutesLeft;
    if (elapsed < FORECAST_MINUTES)
        return null;
    const atReset = used / elapsed * SESSION_MINUTES;
    return {atReset, fullIn: atReset > 100 ? Math.max(0, (100 - used) / used * elapsed) : null};
}

/**
 * @param {{time: number, used: number}[]} samples - oldest first
 * @param {{time: number, used: number}} sample - the new one
 * @param {number} start - when the current 5 hours began
 * @returns {{time: number, used: number}[]} the samples of the current 5 hours
 */
export function addSample(samples, sample, start) {
    // the use only drops at a reset, whose time is only known to the minute
    return [...samples.filter(({time, used}) => time >= start && used <= sample.used), sample];
}

/**
 * @param {number} minutes
 * @returns {string} such as 1h 11m
 */
export function formatDuration(minutes) {
    const whole = Math.floor(minutes); // like the usage script
    return whole < 60 ? `${whole}m` : `${Math.floor(whole / 60)}h ${whole % 60}m`;
}

/**
 * @param {string} stat - content of /proc/stat
 * @returns {{busy: number, total: number, cores: {busy: number, total: number}[]}}
 *     time since boot, of all cores together and of each one
 */
export function parseCpu(stat) {
    const [all, ...cores] = stat.split('\n').filter(line => line.startsWith('cpu')).map(line => {
        // user nice system idle iowait irq softirq steal; guest time is already part of user
        const times = line.trim().split(/\s+/).slice(1, 9).map(Number);
        const total = times.reduce((sum, time) => sum + time, 0);
        return {busy: total - times[3] - times[4], total};
    });
    return {...all, cores};
}

/**
 * @param {string} output - /proc/stat, followed by the stat files of all processes
 * @returns {{total: number, processes: Map<string, {name: string, time: number}>}}
 *     time since boot of all cores, and CPU time of each process by its id
 */
export function parseProcesses(output) {
    const processes = new Map();
    // a name may contain spaces and brackets; user and system time are fields 14 and 15
    for (const [, pid, name, fields] of output.matchAll(/^(\d+) \((.*)\) \S ([-\d ]+)$/gm)) {
        const numbers = fields.split(' ');
        processes.set(pid, {name, time: Number(numbers[10]) + Number(numbers[11])});
    }
    return {total: parseCpu(output).total, processes};
}

/**
 * @param {object} before - from parseProcesses()
 * @param {object} after - the same, later
 * @param {number} count
 * @returns {{name: string, share: number}[]} the busiest programs with their
 *     share of all cores, 0 to 1. Processes with the same name count as one.
 */
export function busiest(before, after, count) {
    const times = new Map();
    for (const [pid, {name, time}] of after.processes) {
        const spent = time - (before.processes.get(pid)?.time ?? 0);
        times.set(name, (times.get(name) ?? 0) + Math.max(0, spent));
    }
    const total = Math.max(1, after.total - before.total);
    return [...times]
        .map(([name, time]) => ({name, share: time / total}))
        .filter(({share}) => share >= 0.0005) // the others would show as 0.0%
        .sort((a, b) => b.share - a.share)
        .slice(0, count);
}

/**
 * @param {string} dev - content of /proc/net/dev
 * @param {(name: string) => boolean} counts - whether to count this device
 * @returns {{received: number, sent: number}} bytes
 */
export function parseTraffic(dev, counts) {
    const sum = {received: 0, sent: 0};
    for (const line of dev.trim().split('\n').slice(2)) {
        const [name, fields] = line.split(/:(?=[^:]*$)/);
        if (!counts(name.trim()))
            continue;
        const numbers = fields.trim().split(/\s+/).map(Number);
        sum.received += numbers[0];
        sum.sent += numbers[8];
    }
    return sum;
}

/**
 * @param {number} rate - bytes per second
 * @returns {string} at most 4 characters, such as 84K or 1.2M
 */
export function formatRate(rate) {
    const units = ['K', 'M', 'G'];
    let value = rate / 1000;
    while (Math.round(value) >= 1000 && units.length > 1) {
        value /= 1000;
        units.shift();
    }
    return `${units[0] !== 'K' && value < 9.95 ? value.toFixed(1) : Math.round(value)}${units[0]}`;
}

/**
 * @param {number} used - per cent
 * @param {number} minutesLeft - until the reset
 * @returns {boolean} whether the 5 hours are used up before the reset at this pace
 */
export function runsOut(used, minutesLeft) {
    return used >= 100 || (forecast(used, minutesLeft)?.fullIn ?? null) !== null;
}

/**
 * @param {string} meminfo - content of /proc/meminfo
 * @returns {{used: number, total: number}} bytes; caches count as free
 */
export function parseMemory(meminfo) {
    const bytes = name => Number(meminfo.match(new RegExp(`^${name}: +(\\d+) kB$`, 'm'))?.[1] ?? 0) * 1024;
    const total = bytes('MemTotal');
    return {used: total - bytes('MemAvailable'), total};
}

/**
 * @param {string} line - name, load, memory used and total, temperature and
 *     power, from nvidia-smi without units
 * @returns {?{name: string, load: number, memory: {used: number, total: number},
 *     temperature: ?number, power: ?number}} load from 0 to 1, bytes, degrees and
 *     watts; null when the line has no load or memory
 */
export function parseGpu(line) {
    const [name, ...fields] = line.split(', ');
    // a value that the card does not know is [N/A]
    const [load, used, total, temperature, power] =
        Array.from({length: 5}, (_, i) => fields[i] ? Number(fields[i]) : NaN);
    if (![load, used, total].every(Number.isFinite))
        return null;
    const known = value => Number.isFinite(value) ? value : null;
    return {
        name: name.replace(/^NVIDIA /, '').replace(/^GeForce /, ''),
        load: load / 100,
        memory: {used: used * 1024 ** 2, total: total * 1024 ** 2},
        temperature: known(temperature),
        power: known(power),
    };
}

/**
 * Traffic of one day, from counters that start again at each boot.
 *
 * @param {object} saved - the last result: day, boot, received and sent of that
 *     day, and the counters lastReceived and lastSent at that time
 * @param {object} now - day, boot, bootDay, and the counters received and sent
 * @returns {object} the same as `saved`, for now
 */
export function addTraffic(saved, now) {
    const {day, boot, bootDay, received, sent} = now;
    const total = (key, lastKey) => {
        if (saved.day !== day)
            return bootDay === day ? now[key] : 0; // what came before midnight is unknown
        return saved[key] + Math.max(0, now[key] - (saved.boot === boot ? saved[lastKey] : 0));
    };
    return {
        day, boot,
        received: total('received', 'lastReceived'), sent: total('sent', 'lastSent'),
        lastReceived: received, lastSent: sent,
    };
}

/**
 * @param {number} bytes
 * @returns {string} such as 620 MB or 4.8 GB
 */
export function formatBytes(bytes) {
    const units = ['kB', 'MB', 'GB', 'TB'];
    let value = bytes / 1000;
    while (Math.round(value) >= 1000 && units.length > 1) {
        value /= 1000;
        units.shift();
    }
    return `${units[0] !== 'kB' && value < 9.95 ? value.toFixed(1) : Math.round(value)} ${units[0]}`;
}

/**
 * @param {string} json - from `pactl -f json list sink-inputs`
 * @returns {{index: number, muted: boolean, pid: number, names: string[]}[]}
 *     what is playing now, without paused streams and the sounds of the desktop
 */
export function parseStreams(json) {
    return JSON.parse(json)
        .filter(({corked, properties}) => !corked && properties['media.role'] !== 'event')
        .map(({index, mute, properties}) => ({
            index,
            muted: mute,
            pid: Number(properties['application.process.id'] ?? 0),
            names: ['application.name', 'application.process.binary', 'application.id']
                .map(key => properties[key]?.toLowerCase()).filter(name => name),
        }));
}

/**
 * @param {?object} metadata - of an MPRIS player
 * @returns {?{title: string, length: number}} length in microseconds, 0 when unknown
 */
export function parseSong(metadata) {
    const title = metadata?.['xesam:title']?.trim();
    return title ? {title, length: metadata['mpris:length'] ?? 0} : null;
}

/**
 * @param {string} stat - content of /proc/<pid>/stat
 * @returns {number} the process that started it
 */
export function parseParent(stat) {
    // the name before it may contain spaces and brackets
    return Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
}

/**
 * For apps in a sandbox, whose process ids mean nothing outside of it.
 *
 * @param {string[]} names - of a stream, lower case
 * @param {string} appName
 * @param {string} appId - desktop file id
 * @returns {boolean} whether the stream belongs to the app
 */
export function isNamedAfter(names, appName, appId) {
    const id = appId.toLowerCase().replace(/\.desktop$/, '');
    const own = [appName.toLowerCase(), id, id.split('.').at(-1)];
    // com.spotify.Client calls itself spotify
    if (id.endsWith('.client'))
        own.push(id.split('.').at(-2));
    return names.some(name => own.includes(name));
}
