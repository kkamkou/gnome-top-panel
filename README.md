# Twoka Desktop Panel

A GNOME Shell extension: a 30 px bar at the top of the screen that is the panel
and the taskbar in one. Made for Fedora, GNOME Shell 51.

Left to right: workspaces, open windows, a plus for a new Ghostty tab, closed
pinned apps, CPU load, network traffic, Claude usage, tray, language, system
icons, clock.

## Install

    make install    # builds the zip and installs it
    make link       # or: run from this checkout

Log out and in, then enable it:

    gnome-extensions enable twoka-desktop-panel@desktop-distro

Don't enable it together with Dash to Panel. Both take over the panel.

## Use

| Where | Action | Result |
| --- | --- | --- |
| Workspace | click | switch to it, or open the overview if it is the current one |
| Window | click | focus it, or minimise it if it has the focus |
| Window | Shift + click | minimise |
| Window | middle click, Ctrl + click | new window |
| Window, pinned app | right click | app menu |
| Plus | click | new tab in the Ghostty window used last, or start Ghostty |
| Closed pinned app | click | new window here; apps that only have one window show that one |
| CPU | hover | load of each core and the busiest programs |
| CPU | double click | System Monitor |
| Claude | click | how the 5 hours were used, and whether they last |
| Tray, language | click | the indicator's own menu |
| System icons | click | Quick Settings |
| Volume | scroll, middle click | change the volume, mute |
| Clock | click | calendar and notifications; an orange dot means unread ones |
| Anywhere else | scroll | switch workspace |
| Empty part | drag down | take the maximised window off the bar |

When names no longer fit, they shorten first, then unfocused windows shrink to
their icon. A dark icon on bright orange means that the window wants attention.

A plate is lit while the pointer or the keyboard focus is on it, or its menu is
open.

Windows are in the order their apps were opened, so a new app appears on the
right. The plus is hidden when Ghostty is not installed. The power mode has no
icon on the bar; it is still in the Quick Settings.

## CPU and traffic

Both are read every 2 seconds, and the graphs show the last 40. CPU is the
average of all cores. Traffic is in bytes per second, in and then out, and only
counts real network devices, so nothing passes twice through bridges or VPNs.

A CPU graph is full at 50 % and a traffic graph at 100 kB/s, or at the highest
value it shows if that is more.

The CPU popup adds up processes with the same name. Its numbers are shares of all
cores, like the one on the bar, so on 32 cores one busy core is 3.1 %. Processes
are only read while the popup is open.

## Claude usage

The plate shows the time until the 5 hours reset and the share of them used, then
the share used of the 7 days. The numbers come from a script, by default
`~/.programs/scripts/claude-quota.sh`. It runs in the background every 2 minutes
and never more often, because the usage API is rate limited. The script and the
interval are in the settings. An empty script hides the plate. A script that takes
longer than a minute is stopped.

The popup compares the use with an even pace and says when the 5 hours run out if
you go on at the average pace so far. It uses the numbers the bar already has, so
it causes no extra runs. They are kept until you log out; what was used before the
login shows as a straight line. It only opens when the script prints a reset time.

The script prints one line in one of these forms:

    5h: 24% (2h 15m) | 7d: 25% (+15%)
    128k tok | $3.47
    Claude: any error text

## App icons

`src/icons/<desktop file id>-symbolic.svg`, one colour, drawn at its final size
inside 24 x 24. Other apps use their own symbolic icon, or a grey version of
their normal one.

Ghostty, Chrome, Spotify, IntelliJ, Zed and Claude come from Simple Icons;
Calculator and Files from GNOME; RustRover, SmartGit and Amplenote are derived
from the apps' own icons; System Monitor is redrawn. The logos are trademarks of
their owners. Check their terms before publishing this extension.

## Develop

    make test       # logic only, needs no shell
    make            # build/*.zip

A running shell only loads changed code after a new login.

The bar assumes a monitor scale that GNOME applies itself (the Wayland default);
it was tested at scale 1 with one monitor. It shows on the primary monitor only.

## Licence

GPL-2.0-or-later
