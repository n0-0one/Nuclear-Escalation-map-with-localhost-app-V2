# Nuclear Thunder Live

A live companion map for War Thunder's **Nuclear Escalation** event, for Windows.

It reads what the game itself reports while you play and turns it into a planning map: which air defences are still alive, where enemy columns are (even after they drop off your map), and where enough enemies are bunched together to be worth a nuclear strike.

![The app during a battle](docs/screenshot.webp)

## What it does

| | |
|---|---|
| **Knows your battle** | Works out the map, your team and the BR bracket by itself within seconds of spawning. You can override any of them from the top bar. |
| **Tracks what is destroyed** | Vehicles, ships and the depot buildings themselves. It reads the in-game kill feed (in every game language), watches the map, and notices what is *missing*: a unit whose surroundings are on the map while it is not must be gone. That is how it fills in many of the targets destroyed before you joined a running battle. Each call is labelled *confirmed*, *probable* or *marked by you*; when the feed names a unit type but not which one, the places it can still be get a "?". A destroyed depot shows when it will be repaired, and its air defence returns at that moment. A ship or SAM site whose weapons are all gone is shown as out of action. |
| **All four maps** | Archipelago, Volcano Valley, South Eastern City and Northern Islands (added in game version 2.62), every BR bracket, both side layouts. Coastal anti-ship missile batteries are listed with the launchers; close up, a battery waiting at its spawn point is drawn as a row of its launchers and its air-defence escort. Where the game has no picture of a vehicle, the app shows a photograph of the real one with its author. |
| **Follows ships** | Warships sail their patrol routes. Seen ships are drawn where they are; unseen ones where they should be by now (dashed ring), using the speed measured while they were visible. Sunk ships are crossed out. |
| **Notices captured sites** | When friendly or enemy AI takes a depot, strongpoint or airfield, the site changes colour; pointing at it says *captured*. You can also set the owner by hand. |
| **Follows enemy columns** | Supply and armoured columns are followed while visible. When they are no longer spotted, the app keeps estimating where they are along their road and shows how sure it is. |
| **Points out strike targets** | When a column drives next to a depot or strongpoint, that area lights up softly on the map and in the mini map, with a countdown before it happens. |
| **Warns of crowds** | When many enemy vehicles gather in one place (a column at a site, or columns meeting), the spot glows amber with the number of vehicles, and an amber chip at the top of the map takes you there with one click. No sound. |
| **Shows where you are hidden** | Terrain cover: the parts of the map where enemy air defence can actually see you at your current altitude, with hills and mountains blocking the rest. |
| **Lists the nearest SAM sites** | Numbered 1-10 with distance, bearing and grid square, nearest first, so you can drop the game's aiming points on them quickly. |
| **Stays current** | Map data is rebuilt automatically from the public War Thunder datamine after game updates and downloaded by the app. New app versions install from inside the app. |
| **Works without the game** | Study any map, side and BR bracket offline, or run the built-in demo battle. |

## Install

1. Open the [latest release](https://github.com/n0-0one/Nuclear-Escalation-map-with-localhost-app-V2/releases/latest).
2. Download **Nuclear-Thunder-Live-Setup.exe** and run it. (Or download the portable ZIP, unpack it anywhere and run `Nuclear-Thunder-Live.exe`.)
3. Start War Thunder. The app connects by itself.

Windows may show a "Windows protected your PC" notice because the installer is not signed with a paid certificate. Choose **More info → Run anyway**. The app needs the Microsoft Edge WebView2 runtime, which Windows 10 and 11 normally already have; the installer fetches it if it is missing.

## Use it

- **Top left** - the battle: connection state, map, your team and BR bracket. The app works these out by itself. Click it to change any of them, or to read how it decided. If it says *check side*, pick your team there.
- **Filter row** - click **SAM sites** (or any other group) to see only that. Click **All** to see everything again. Hold Ctrl while clicking to combine groups. **Enemy only** hides your own side.
- **Map** - drag to move, scroll to zoom. Zoomed out, sites that would overlap merge into one symbol with a count (point at it for the list, click to zoom in). The map stays quiet: names, losses, return timers and convoy roads appear when you **point at** a site or column. **Hover a site** to see its vehicles and buildings with pictures and how many are destroyed; click it for full details. **Hover a column** to see the vehicles it is made of. **Zoom in** and every vehicle and depot building (fuel tanks, ammo store, tank garage, with their hit points) is drawn on its own. Roads stay sharp at any zoom, and dirt roads that the game's own map leaves out are added as thin dashed tracks (*All roads* in the overlays menu). The map picture is the game's own, as in the game; the *Map picture* slider in the overlays menu can make it darker or lighter.
- **Map symbols** - the layers button (top right) switches between NATO, USSR and War Thunder symbols, all taken from the game, or the app's own simple ones.
- **Destroyed units** - a destroyed site gets a red cross, a damaged one a badge such as `2/3`. The *Air defence* tab lists everything that has been knocked out.
- **Your marks** - your point of interest is drawn as a large cyan crosshair with its distance, and your aiming points (up to 10) the same way in yellow, with their number and distance, when the game reports them.
- **Side panel** - *Strike* (alerts and best targets), *Air defence* (the ten nearest live SAM sites), *Convoys* and *Log*.
- **Top right** - *follow me* (keeps you in the middle of the map), map symbols and overlays (weapon reach, terrain cover, radar reach, names, grid), the side panel switch and Settings.
- **Warnings** - a red bar appears while you are inside the reach of an enemy SAM site, and destroyed air defence that will come back shows a countdown on the map.
- **Keys** - `F` follow me, `1`-`9` filters (`Shift` to combine), `0` show all, `E` enemy only, `P` side panel, `Esc` close.

### Updates

The app checks for new versions by itself: shortly after it starts, every 15 minutes while it is open, and when you switch back to it. When one is out, a blue **Update** button appears at the top right. One click is enough: the app downloads the new version, checks it against the checksum published with the release, installs it and starts again by itself. Your settings are kept. After an update the **changelog** opens once; it is always available in Settings.

- **Installed copy:** the new version is installed in the background without any window, and the app restarts into it; shortcuts and the taskbar pin stay as they are. (Versions up to 2.8.1 still show the installer once.)
- **Portable copy:** the new version is unpacked into the app's own folder and restarted. Your settings and recordings are kept.

### Everything in one folder

The **portable ZIP** keeps everything in the folder you unpack it to: the program, the map data, and a `user-data` folder with your settings, map updates, recordings and browser cache. Nothing goes to AppData. To move it, move the folder; to remove it, delete the folder. *Settings → Folders* shows and opens these folders.

Already using the installed version? [`tools/move-to-one-folder.ps1`](tools/move-to-one-folder.ps1) sets up the portable version in a folder you choose, copies your settings and recordings over and makes a desktop shortcut.

The **installed** version puts the program in `%LOCALAPPDATA%\Nuclear Thunder Live` and settings in `%APPDATA%\io.github.n0-0one.nuclear-thunder-live`.

For the mini map window to stay on top of the game, run War Thunder in **borderless** or **windowed** mode.

### If something looks wrong

Open **Settings → Copy diagnostics** during the battle and paste the text into an issue. It lists what the game reported (kinds of map icons, colours, the latest kill-feed lines) and how the app read it. For a deeper look, **Record this battle** saves everything the game reports to a file on your computer.

## Is it allowed? Is it safe?

The app only reads the small web page War Thunder itself serves on your own computer at `127.0.0.1:8111` (the same one behind the game's browser map). It does not read the game's memory, change its files, inject anything or press keys for you, and it sends nothing about you or your battles to the internet. The only thing it downloads is map data, from this repository.

Gaijin can change or restrict that local page at any time. If they do, the app says so instead of guessing.

## Good to know

- **Aiming points are placed by you.** The game only accepts aiming points from mouse clicks on its own tactical map; it offers no way for another program to set them, and faking your mouse would break the "one key, one action" rule. The app does the next best thing: it tells you exactly which sites to click, in order.
- **Enemy units are only on your map while a teammate or friendly radar detects them.** So "left the map" does not always mean "destroyed". The app only calls a unit destroyed when the kill feed names it, or when it vanishes while its neighbours stay visible.
- **Estimated columns and ships are estimates.** The amber band on the road shows how far off a column may be; a dashed ring marks a ship that is not on the map right now.
- **The game's map can be slightly off.** Icons on the game's map are not always exactly over the unit; the app learns that offset during the battle so kills are still put on the right unit.
- **Blast radius is your setting.** The game files give each bomb's yield but not its blast radius.
- This build has been tested against a simulated battle built from the real mission data, not yet against every situation in a real match. If something looks wrong, use *Settings → Record this battle to a file* and attach the file to an issue.

## Where the data comes from

- **Read directly from the public [War Thunder datamine](https://github.com/gszabi99/War-Thunder-Datamine) by this project:** every unit position for all maps, both side layouts and all BR brackets, convoy links, battle ratings, unit names and kill-feed wording.
- **From [Nuclear Thunder Interactive Map](https://github.com/majorlier/nuclear-thunder-interactive-map) by majorlier, which this project builds on:** weapon and radar ranges, mission rule constants, terrain, roads, map pictures and the pictures of depot buildings (these exist only in the installed game, not in the datamine). Building names and hit points are read from the datamine.
- **How aiming points work:** Gaijin's official news posts.

See [NOTICE.md](NOTICE.md) for full credits. This is a fan project and is not affiliated with Gaijin Entertainment.

## More

- [How it works](docs/how-it-works.md)
- [Map data and updates](docs/data-updates.md)
- [Building from source](docs/development.md)
