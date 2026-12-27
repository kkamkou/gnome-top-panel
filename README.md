# Twoka Desktop Panel

A GNOME Shell extension: a 30 px bar at the top of the screen that is the panel
and the taskbar in one. Made for Fedora, GNOME Shell 51.

Left to right: workspaces, open windows, closed pinned apps, Claude usage,
system tray, clock.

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
| Closed pinned app | click | new window here; apps that only have one window show that one |
| Tray | click | Quick Settings, or the indicator's own menu |
| Volume | scroll, middle click | change the volume, mute |
| Clock | click | calendar and notifications; an orange dot means unread ones |
| Anywhere else | scroll | switch workspace |
| Empty part | drag down | take the maximised window off the bar |

When names no longer fit, they shorten first, then unfocused windows shrink to
their icon.

## Claude usage

The plate shows the output of a script, by default
`~/.programs/scripts/claude-quota.sh`. It runs in the background every 2 minutes
and never more often, because the usage API is rate limited. The script and the
interval are in the settings. An empty script hides the plate.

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
