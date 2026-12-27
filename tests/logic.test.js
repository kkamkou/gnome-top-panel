import System from 'system';

import {
    addSample, addTraffic, busiest, fitNames, forecast, formatBytes, formatDuration, formatRate, isNamedAfter,
    parseClaude, parseCpu, parseGpu, parseMemory, parseParent, parseProcesses, parseSong, parseStreams, parseTraffic,
    runsOut, shortTitle,
} from '../src/logic.js';

let failed = 0;
function check(what, actual, expected) {
    if (JSON.stringify(actual) === JSON.stringify(expected))
        return;
    failed++;
    printerr(`FAIL ${what}\n  got      ${JSON.stringify(actual)}\n  expected ${JSON.stringify(expected)}`);
}

check('names fit', fitNames([100, 50], 0, 1000, 24), [100, 50]);
check('names are capped', fitNames([500], -1, 1000, 24), [216]);
check('unfocused names shorten first', fitNames([200, 200, 60], 0, 432, 24), [200, 100, 60]);
check('then unfocused windows lose their name', fitNames([200, 200, 200], 1, 300, 24), [null, 200, null]);
check('the focused name shortens last', fitNames([200, 200, 200], 1, 124, 24), [null, 100, null]);
check('a short focused name stays', fitNames([200, 27], 1, 60, 24), [null, 27]);
check('no room at all', fitNames([200, 200], 0, 20, 24), [null, null]);
check('no windows', fitNames([], -1, 500, 24), []);

check('app name suffix', shortTitle('Extensions - Google Chrome', 'Google Chrome'), 'Extensions');
check('em dash suffix', shortTitle('main.rs — Zed', 'Zed'), 'main.rs');
check('only the app name', shortTitle('Spotify', 'Spotify'), 'Spotify');
check('no title', shortTitle(null, 'Files'), 'Files');
check('directory title', shortTitle('~/Projects/my-app', 'Ghostty'), 'my-app');
check('home and root', [shortTitle('~', 'Ghostty'), shortTitle('/', 'Ghostty')], ['~', '/']);
check('not a path', shortTitle('/ is full', 'Ghostty'), '/ is full');

const usage = (session, week, reset, timeLeft) => ({usage: {session, week, reset, timeLeft}});
check('usage', parseClaude('5h: 24% (2h 15m) | 7d: 25% (+15%)\n'), usage('24%', '25%', '2h15m', 0.45));
check('usage, minutes', parseClaude('5h: 24% (45m) | 7d: 25%'), usage('24%', '25%', '45m', 0.15));
check('usage, now', parseClaude('5h: 24% (now) | 7d: 25%'), usage('24%', '25%', 'now', 0));
check('usage, no reset', parseClaude('5h: 0% | 7d: 25%'), usage('0%', '25%', null, 0));
check('tokens', parseClaude('128k tok | $3.47'), {parts: ['128k tok', '$3.47']});
check('error', parseClaude('Claude: token expired'), {parts: ['token expired']});
check('jq missing', parseClaude('statusline: jq not installed'), {parts: ['jq not installed']});
check('long error', parseClaude('Claude: could not refresh the OAuth token'), {parts: ['could not refresh the O…']});
check('empty', [parseClaude(''), parseClaude(null)], [{parts: ['no data']}, {parts: ['no data']}]);

check('pace, full before the reset', forecast(72, 135), {atReset: 72 / 165 * 300, fullIn: 28 / 72 * 165});
check('pace, lasts', forecast(24, 135), {atReset: 24 / 165 * 300, fullIn: null});
check('pace, nothing used', forecast(0, 100), {atReset: 0, fullIn: null});
check('pace, all used', forecast(100, 60).fullIn, 0);
check('pace, too early', forecast(5, 290), null);

const sample = (time, used) => ({time, used});
check('samples', addSample([sample(10, 1), sample(20, 1)], sample(30, 4), 5), [sample(10, 1), sample(20, 1), sample(30, 4)]);
check('samples, new 5 hours', addSample([sample(10, 50), sample(20, 60)], sample(30, 0), 25), [sample(30, 0)]);
check('samples, just before the reset', addSample([sample(26, 60)], sample(30, 1), 25), [sample(30, 1)]);

check('song', parseSong({'xesam:title': ' Paper Boats ', 'mpris:length': 228000000}), {title: 'Paper Boats', length: 228000000});
check('song without a length', parseSong({'xesam:title': 'Paper Boats'}), {title: 'Paper Boats', length: 0});
check('no song', [parseSong(undefined), parseSong({}), parseSong({'xesam:title': ''})], [null, null, null]);

check('durations', [0, 11, 59.6, 71, 120].map(formatDuration), ['0m', '11m', '59m', '1h 11m', '2h 0m']);

const stat = 'cpu  100 10 50 800 40 5 5 0 30 0\ncpu0 1 1 1 1 1 1 1 1 1 1\nintr 5 0\n';
check('cpu', parseCpu(stat), {busy: 170, total: 1010, cores: [{busy: 6, total: 8}]});

const processes = (total, ...lines) => parseProcesses([`cpu  ${total} 0 0 0 0 0 0 0 0 0`, 'intr 5',
    ...lines.map(([pid, name, user, system]) =>
        `${pid} (${name}) S 1 1 1 0 -1 4194560 9 9 9 9 ${user} ${system} 0 0 20 0 1 0 5 0 0`)].join('\n'));
const before = processes(1000, [1, 'init', 5, 5], [20, 'tab (1) x', 10, 0], [21, 'tab (1) x', 10, 0]);
const after = processes(2000, [1, 'init', 5, 5], [20, 'tab (1) x', 60, 10], [21, 'tab (1) x', 40, 0], [30, 'new', 20, 0]);
check('processes', [...before.processes], [
    ['1', {name: 'init', time: 10}], ['20', {name: 'tab (1) x', time: 10}], ['21', {name: 'tab (1) x', time: 10}]]);
check('busiest', busiest(before, after, 4), [{name: 'tab (1) x', share: 0.09}, {name: 'new', share: 0.02}]);
check('busiest, only one', busiest(before, after, 1).length, 1);

const dev = `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo:     500       1    0    0    0     0          0         0      500       1    0    0    0     0       0          0
enp6s0:    1000       1    0    0    0     0          0         0      200       1    0    0    0     0       0          0
wlp7s0:30 1 0 0 0 0 0 0 4 1 0 0 0 0 0 0
`;
check('traffic', parseTraffic(dev, name => name !== 'lo'), {received: 1030, sent: 204});
check('traffic, no device', parseTraffic(dev, () => false), {received: 0, sent: 0});

check('rates', [0, 499, 84e3, 999.4e3, 999.6e3, 1.24e6, 9.96e6, 120e6, 1.25e9].map(formatRate),
    ['0K', '0K', '84K', '999K', '1.0M', '1.2M', '10M', '120M', '1.3G']);

check('runs out', [runsOut(72, 135), runsOut(100, 60), runsOut(24, 135), runsOut(5, 290), runsOut(0, 100)],
    [true, true, false, false, false]);

check('memory', parseMemory('MemTotal:       1000 kB\nMemFree:   100 kB\nMemAvailable:    600 kB\n'),
    {used: 400 * 1024, total: 1000 * 1024});

const mebibytes = (used, total) => ({used: used * 1024 ** 2, total: total * 1024 ** 2});
check('gpu', parseGpu('NVIDIA GeForce RTX 5090, 27, 1603, 32607, 42.40, 45.31'),
    {name: 'RTX 5090', load: 0.27, memory: mebibytes(1603, 32607), temperature: 42.4, power: 45.31});
check('gpu, no power', parseGpu('Quadro P400, 0, 10, 2000, 40, [N/A]'),
    {name: 'Quadro P400', load: 0, memory: mebibytes(10, 2000), temperature: 40, power: null});
check('gpu, no numbers', [parseGpu('No devices were found'), parseGpu(''), parseGpu('Card, [N/A], 1, 2, 3, 4')],
    [null, null, null]);

const day = (name, boot, received, sent, lastReceived, lastSent) =>
    ({day: name, boot, received, sent, lastReceived, lastSent});
const counters = (name, boot, bootDay, received, sent) => ({day: name, boot, bootDay, received, sent});
check('traffic, goes on', addTraffic(day('tue', 'a', 50, 5, 500, 40), counters('tue', 'a', 'mon', 530, 41)),
    day('tue', 'a', 80, 6, 530, 41));
check('traffic, after a reboot', addTraffic(day('tue', 'a', 50, 5, 500, 40), counters('tue', 'b', 'tue', 20, 2)),
    day('tue', 'b', 70, 7, 20, 2));
check('traffic, a device is gone', addTraffic(day('tue', 'a', 50, 5, 500, 40), counters('tue', 'a', 'mon', 100, 10)),
    day('tue', 'a', 50, 5, 100, 10));
check('traffic, midnight', addTraffic(day('tue', 'a', 50, 5, 500, 40), counters('wed', 'a', 'mon', 530, 41)),
    day('wed', 'a', 0, 0, 530, 41));
check('traffic, first run after booting today', addTraffic(day('', '', 0, 0, 0, 0), counters('wed', 'a', 'wed', 30, 4)),
    day('wed', 'a', 30, 4, 30, 4));

check('bytes', [0, 84e3, 999.6e3, 620e6, 4.84e9, 12e9, 3e12].map(formatBytes),
    ['0 kB', '84 kB', '1.0 MB', '620 MB', '4.8 GB', '12 GB', '3.0 TB']);

const stream = (index, corked, mute, properties) => ({index, corked, mute, properties});
check('streams', parseStreams(JSON.stringify([
    stream(1, false, false, {'application.name': 'Google Chrome', 'application.process.id': '42'}),
    stream(2, true, false, {'application.name': 'Paused'}),
    stream(3, false, false, {'application.name': 'Shell', 'media.role': 'event'}),
    stream(4, false, true, {'application.process.binary': 'spotify'}),
])), [{index: 1, muted: false, pid: 42, names: ['google chrome']}, {index: 4, muted: true, pid: 0, names: ['spotify']}]);
check('parent', parseParent('42 (a) b (c) S 7 42 42 0 -1'), 7);
check('named after', [
    isNamedAfter(['spotify'], 'Spotify', 'com.spotify.Client.desktop'),
    isNamedAfter(['spotify'], 'Musik', 'com.spotify.Client.desktop'),
    isNamedAfter(['firefox'], 'Firefox Web Browser', 'org.mozilla.firefox.desktop'),
    isNamedAfter(['google chrome'], 'Amplenote', 'chrome-pfph-Default.desktop'),
], [true, true, true, false]);

if (failed)
    System.exit(1);
print('logic: all checks passed');
