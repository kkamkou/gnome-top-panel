import System from 'system';

import {fitNames, formatRate, parseClaude, parseCpu, parseTraffic, shortTitle} from '../src/logic.js';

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
check('empty', [parseClaude(''), parseClaude(null)], [{parts: ['no data']}, {parts: ['no data']}]);

check('cpu', parseCpu('cpu  100 10 50 800 40 5 5 0 30 0\ncpu0 1 1 1 1 1 1 1 1 1 1\n'), {busy: 170, total: 1010});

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

if (failed)
    System.exit(1);
print('logic: all checks passed');
