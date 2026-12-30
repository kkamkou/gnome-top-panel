# Twoka Desktop Panel

A GNOME Shell extension: a 30 px bar at the top of the screen that is the panel
and the taskbar in one. Made for Fedora, GNOME Shell 51.

![The left and the right half of the bar, with a song in Spotify and the traffic popup open](docs/bar.png)

Left to right: Show Apps, workspaces, open windows, a plus for a new Ghostty tab,
closed pinned apps, CPU and GPU load and memory, network traffic, Claude usage,
tray, language, system icons, clock.

## Install

    make install    # builds the zip and installs it
    make link       # or: run from this checkout

Log out and in, then enable it:

    gnome-extensions enable twoka-desktop-panel@desktop-distro

Don't enable it together with Dash to Panel. Both take over the panel.

## Use

| Where | Action | Result |
| --- | --- | --- |
| Show Apps | click | app grid |
| Show Apps | right click | overview |
| Workspace | click | switch to it, or open the overview if it is the current one |
| Window | click | focus it, or minimise it if it has the focus |
| Window | Shift + click | minimise |
| Window | middle click | close it |
| Window | Ctrl + click | new window |
| Window, pinned app | right click | app menu |
| Speaker on a window | click | mute the app, or unmute it |
| Spotify | click a button | previous song, pause or play, next song |
| Spotify | middle click on pause | mute; the button is a crossed speaker then, and a click unmutes |
| Plus | click | new tab in the Ghostty window used last, or start Ghostty |
| Closed pinned app | click | new window here; apps that only have one window show that one |
| CPU | hover | load of each core, temperature, memory, the busiest programs, and the GPU |
| CPU | double click | System Monitor |
| Traffic | hover | connection, address, the last 3 minutes, and the total of today |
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

A middle click asks the window to close, like its own close button, so the app can
still ask to save. The settings can make it send SIGTERM or SIGKILL to the app
instead. These end the app with all its windows, and SIGKILL loses unsaved work.

Windows are in the order their apps were opened, so a new app appears on the
right. The plus is hidden when Ghostty is not installed. The power mode has no
icon on the bar; it is still in the Quick Settings.

## Font

The font of the bar and its popups, and its size, are in the settings. A change
shows at once. The default is Cuprum at 17 px, which is not part of this extension:
get it from Google Fonts. Without it, the texts use the default sans-serif font.

Numbers have a fixed place, so they don't move when they change. In a font whose
digits differ in width, such as Cuprum, the clock and the Claude usage can still
move a little.

## Sound

A window has a speaker while its app plays something. Sound belongs to a process,
so all windows of an app get one, and in a terminal it is the terminal's. It goes
when the app lets go of the sound; Chrome takes about 10 seconds after a pause.
There is no speaker when only the icon of a window fits.

This needs `pactl`, from `pulseaudio-utils` on Fedora. Without it there are no
speakers.

## Spotify

While Spotify has a song, its window shows the song instead of the window title,
with three buttons, and a line for how far the song is. A paused song is dimmed.
The line moves every 2 seconds, together with the CPU and traffic graphs.

There is one set of buttons, so a second Spotify window looks like any other. When
only the icon fits, there are no buttons. The song comes over MPRIS, from Spotify
only; other players keep their window title.

## CPU, GPU, memory and traffic

CPU, GPU and traffic are read every 2 seconds, and the graphs show the last 40. CPU is the
average of all cores. Traffic is in bytes per second, in and then out, and only
counts real network devices, so nothing passes twice through bridges or VPNs.

A CPU or GPU graph is full at 50 % and a traffic graph at 100 kB/s, or at the highest
value it shows if that is more.

The line on the CPU plate is the memory in use, without caches. It turns orange
above 85 %.

With an NVIDIA card, the CPU plate also has the GPU: the CPU goes up in orange, the
GPU down in grey, and each of the two loads has the line for its own memory. The
popup adds the temperature and the power of the card, and its last 3 minutes. The
numbers come from one `nvidia-smi` that keeps running, which may stop the card of a
laptop from sleeping. Without `nvidia-smi` or a working driver, the plate only has the
CPU. Only the first card is shown.

The temperature of the CPU comes from the sensor of the processor, AMD or Intel. It is
left out when there is none.

The total of today is kept in the settings, so it survives a new login and a
restart. If the bar is off at midnight, it starts again when the bar is back.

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

The plate turns orange when the 5 hours will run out before the reset at the pace
so far. It says nothing in the first 15 minutes, when one long answer decides the
pace.

The popup compares the use with an even pace and says when the 5 hours run out if
you go on at the average pace so far. It uses the numbers the bar already has, so
it causes no extra runs. They are kept until you log out; what was used before the
login shows as a straight line. It only opens when the script prints a reset time.

The script prints one line in one of these forms:

    5h: 24% (2h 15m) | 7d: 25% (+15%)
    128k tok | $3.47
    Claude: any error text

## App icons

`src/icons/<desktop file id>-symbolic.svg`, drawn at its final size inside
24 x 24. The bar sets the colour. The second tone is the same colour at 45 %
opacity. Use only filled shapes, because the shell also fills strokes. Other apps
use their own symbolic icon, or a grey version of their normal one.

Ghostty and Claude come from Simple Icons and have one tone, like System Monitor.
The others are redrawn, most of them after the apps' own icons. The logos are
trademarks of their owners. Check their terms before publishing this extension.

## Develop

    make test       # logic only, needs no shell
    make            # build/*.zip

A running shell only loads changed code after a new login.

The bar assumes a monitor scale that GNOME applies itself (the Wayland default);
it was tested at scale 1 and 2 with one monitor. It shows on the primary monitor only.

## Licence

GPL-2.0-or-later
