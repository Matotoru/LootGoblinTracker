# LootGoblin Tracker · 1.7.0

**English** · [Русский](README.ru.md) · [Releases](https://github.com/Matotoru/LootGoblinTracker/releases) · [Report an issue](https://github.com/Matotoru/LootGoblinTracker/issues/new)

LootGoblin Tracker maps collectibles and tracks story mode progress in Leonida. Filter the map, read a location hint and send a pin to the in-game GPS. Supported finds are marked from gameplay and saves. You can check off other locations manually.

## Choose a Windows x64 download

| | [Download Full](https://github.com/Matotoru/LootGoblinTracker/releases/download/v1.7.0/Full-LootGoblinTracker-Portable.zip) | [Download Lite](https://github.com/Matotoru/LootGoblinTracker/releases/download/v1.7.0/Lite-LootGoblinTracker.zip) |
| --- | --- | --- |
| Best for | Reviewing your collection, tracking completion or using a second screen | Finding things during gameplay without a separate map window |
| Map | Pause map, minimap, desktop window, browser and phone | Pause map and minimap |
| Both editions | Shared base catalog, search, filters, presets, GPS, manual and automatic marks | The same tools on the in-game map |
| Progress | Separate profiles, album, checklist, story and 100% goals | One local profile with location counts |
| Saves | Guided import setup | Built-in JSAV and JSON import. Encrypted ASAV requires a local Save Garage reader profile |
| Installer | VODKA, LARPCity, VIctory / Suspect | VODKA and LARPCity |

**Run one edition at a time.** They share a port and a compatible plugin. Full and Lite keep separate progress profiles. Both can import supported progress from the same save. Some locations are approximate.

## First launch with Lite

1. Extract Lite to a separate writable folder. Close the game and Full. If you have the Full 1.7.0 plugin, skip installation. Otherwise run `Install.cmd` and select `larp.exe` or `vodka.exe`.
2. Start `LootGoblinLite.exe` and the game. Press **N** or hold **Y** on the pause map. Use **F6 / RT + Y** for GPS and **F8 / Y** to toggle a mark. The cursor may remain visible after closing the map.
3. Choose a save folder from the tray, review the slot and confirm import. Enable sync if desired. Lite detects compatible local reader profiles. If none is found, select your own JSON from the Save Garage menu. No keys are included. [Lite instructions](https://github.com/Matotoru/LootGoblinTracker/blob/v1.7.0/lite/README.en.md).

The sections below cover **Full**.

![Night map with filters and the completion checklist](media/map.jpg)

## First launch with Full

1. Close the game. Download **Full-LootGoblinTracker-Portable.zip** and extract the entire folder to a writable location. The portable package includes Node.js, Python, the save reader, ScriptHookVI, the ASI and installation scripts. The source archives omit runtime files.
2. Run **LootGoblinTracker.exe**. The map opens in an app window on supported browsers. Use the purple goblin in the Windows tray to reopen it or open a browser tab. **Guide** replays the introduction. **What's New** shows release notes and installation guidance.
3. In **Setup**, select the runtime and browse to the game and story save folders. Click **Save & next**. Selecting a folder alone does not save it.

| Runtime | Game location | Where to look for saves |
| --- | --- | --- |
| VODKA | Folder containing `vodka.exe` | `data/7952987A` under the game folder |
| LARPCity | `Larp` or `Larp/bin` | `Larp/data/7952987A` or `%LOCALAPPDATA%/larp/data/7952987A` |
| VIctory / Suspect | Root containing `mods` or `bin` | `%LOCALAPPDATA%/victory/data/7952987A` |

4. Install the plugin while the game is closed. Under **Sync**, enable **Game sync** for your profile. Encrypted saves may require **Connect save import** to download reader data once. The tracker reads saves locally and leaves them unchanged.
5. Start story mode and check the connection, plugin status and latest import. To explore the interface without the game, use **More → Demo**. For live tracking, keep the tracker running.

## Companion map

- **Layout and layers.** Switch between Split, Map and Checklist. Use day or night colors, zoom up to level 9, search for places, expand grouped pins and right-click to add a note. Tools can hide or clear your trail and open three-point calibration.
- **Follow Player.** See your position, heading and whether you are in a vehicle. Pan while standing still. The camera follows again when you move.
- **Filters.** Show all, hide all, collapse sections or select the 100%, weapon, robbery, stunt or collectible presets. Hide Found keeps repeatable services visible. Filter by one of 52 regions across the map, search and linked checklist entries. Some boundaries are approximate. Global totals stay the same.
- **My presets.** Select categories, press **+** and name the preset. Star it for quick access, reorder it or export and import JSON. Each profile has its own presets. Switch presets in the Native drawer.
- **Map accuracy.** Companion and Native share corrected positions. Some indoor stashes and boxes are still approximate. The tracker hides minimap icons when it detects a switch away from the gameplay camera. Detection depends on the game build.
- **Pins.** Gold diamonds identify Standouts, white circles identify regular vehicles and a question mark indicates an unverified location. R, M and W identify Randy, Moses and Wyman requests. A pink starred shield marks unique weapons.
- **Navigation.** Select **Waypoint** on a pin. Clear it manually or approach within 20 metres. The tracker includes vertical distance when both heights are known. Indoor pins and event locations can still be approximate. In **Route** mode, click pins or the map to add stops, review distance and choose **Start GPS**. Arrival sends the next stop. A replacement destination, manual cancellation or lost connection pauses navigation. Clear Route removes the itinerary.
- **Service visits.** Enable recording per profile to estimate visits after a short stop. Correct visits in the popup. They are separate from purchases, robberies and completion. Nearby floors or buildings can affect detection.

![A Standout location with the in-game GPS destination selected](media/gps.jpg)

## Native overlay and controls

Switch to **Native** to see tracker pins, clusters and completion checks on the pause map. Hover over a pin for details. The overlay follows the game's map camera. **Sync Filters** copies the current dashboard selection once. You can also show pins on the minimap. Choose a static HUD because the game may hide a dynamic minimap without telling the tracker.

| Action | Keyboard | Controller |
| --- | --- | --- |
| Open or close the filter drawer | N | Hold Y |
| Select a tracker pin for GPS | F7 | RT + Y |
| Toggle Found on a tracker pin | F8 | Tap Y |
| Move through the drawer and confirm | Use the mouse | D-pad and Y |

In **Settings → Native · Keyboard**, remap or disable any of these keys and the camera delay controls (`[` and `]`). If F7 switches the camera in VODKA, choose a free GPS key and click **Save keys**. Gamepad controls stay the same.

The game's **A** for a route and **X** for a marker still work on empty ground. The bundled core corrects stale ground coordinates on supported story builds. This was verified on LARPCity with Streamline and MFG Unlocker. Other runtime configurations may behave differently.

## Collection album

![Collection covers](media/collection.jpg)

Scroll through 15 categories with the mouse wheel. Search by name, filter by class and compare color discoveries with grayscale missing items. Inspect photos, hints, vehicle or weapon statistics and available locations. Select a destination to open the map and set GPS. Some items have multiple locations, others have no confirmed pin.

- **280 Standout vehicles** count once per variant across all spawn points. Driving a regular model does not unlock a special variant. The tracker also reads supported collection and garage records.
- Browse **unique weapons**, **480 cards**, **125 flamingos**, animals, watches, street art, doubloons and meteorites. A shop preview alone does not establish weapon ownership.
- Explore Kenton's treasures, Wyman's cars, style items, book swaps, magazines and books, and scan targets. Where available, **Progress** lists game records and **Locations** lists guide points.

![Standout vehicle gallery with performance figures](media/vehicles.jpg)

## What counts and when

| Source | Coverage |
| --- | --- |
| Live plugin | Player movement, supported pickups, vehicle variants, weapons, stunts and other recognized actions. Walking past a collectible does not count. |
| Story saves | The most recently written story slot is checked at startup and every five seconds. Supported existing progress includes missions, collection entries and activities. If something is missing, save in game and wait for the next check. |
| Manual | Correct individual entries, record random events and set the number of completed playlists. Some entries still lack a confirmed automatic match, image or location. |

**Story** groups missions by chapter, hides future titles by default and uses the game's own story percentage. The other tabs cover collectibles, vehicles, gang operations, robberies, weapons, challenges, trophies, animals and side missions. Track 100% requirements separately from full collection totals. Open a gang location to inspect individual **Key Valuables** and jump to related finds.

**Yellow loot boxes and Scoop containers.** The tracker marks them as you loot them. To restore earlier finds, save your story save folder in Setup and enable Game sync. A saved object must match the right type and exactly one map location within one metre. If the record is missing or ambiguous, mark the pin manually.

**Map data.** Both maps share coordinates. The tracker checks for data updates at startup with a 12-hour cooldown. For a manual check, choose Setup → Update Map Data and reload the map. Some locations are still approximate. Merged pins remain searchable by their old names. Click the photo counter on a card to see the next image.

Coordinate data from [GTAVIMap by jeanropke](https://jeanropke.github.io/GTAVIMap/).

## Profiles, second screens and alerts

- Create separate playthrough profiles. Game sync is optional per profile. Manual marks are shared with Native by profile and save slot. **Reset Manual** clears the profile's manual marks across slots and keeps game progress. Use **More → Export JSON** before moving browsers, ports or installations. Restore with **Import JSON**.
- **More → Phone** generates a QR code locally. Scan it on a phone or tablet on the same trusted network. Keep setup, calibration and GPS controls on the gaming PC. Use the separate album link on another monitor.
- Adjust discovery and collection-complete notifications, screen corner, size, duration and sound. Preview alerts in Settings. Copy browser source URLs from Tools for the progress widget (`/overlay`), transparent map (`/map-overlay`), alerts (`/notifications`) or standalone album (`/collection`).
- Select English, Russian or Italian from the language menu. Italian coverage is partial. Some game content and overlay controls remain in English or Russian.

## Updates and troubleshooting

- **Settings** checks for app updates, optional betas and map data refreshes. The updater verifies SHA-256. For a manual upgrade, back up progress, close the game and tracker, extract the complete ZIP and check **Setup → Plugin** before launching again. The installer can update an older bundled ScriptHookVI alongside the ASI.
- **Diagnostics** shows installation and connection status. If the normal ports are busy, the tracker tries HTTP 8080–8089 and WebSocket 8765–8774. Use the current links from Tools. See `server/startup.log` for startup details.
- **Pause Plugin** temporarily disables live tracking and GPS. Save import remains available. Close the game before changing plugins. Experimental VISE integration needs a working original loader and the default `plugins` folder. Unknown proxies are left in place. Check `vise.log` and `plugins/shvi/shvi.log` if needed.
- **Uninstall** through Setup → Plugin or `Uninstall-Tracker.bat` with the game closed. The installer removes its own files and restores recognized third-party backups. Keep exported progress before deleting the portable folder.
- For support, include the tracker version, runtime, steps to reproduce and relevant diagnostic lines. Remove private paths and keep keys and saves private.

## Development

The portable ZIP is the complete player distribution. A source checkout omits third-party data, SDKs and runtime binaries. For a local development setup, review the inputs in the [packaging script](scripts/build-release.ps1) and the [plugin build](plugin/cpp/build.ps1). Install server dependencies with `npm ci --prefix server`. With the data and tools in place, run `node --test server/test/*.test.js` and `node scripts/qa-isolated.js` from the repository root.

The Windows build uses Visual Studio for the [launcher](launcher/build_launcher.ps1) and plugin. [Prepare embedded Python](scripts/prepare-python.ps1) before packaging. The archive also requires the ScriptHook VI runtime files listed in the packaging script.

## Credits and sources

[Matotoru](https://github.com/Matotoru) created and maintains LootGoblin Tracker. Antigravity and Codex assisted with development and testing.

Dashboard contributions by [matteorusso80](https://github.com/matteorusso80) (PRs #8–14). Region label coordinates from [MapGenie via LeonidaInteractiveMap](https://github.com/SuperReshui/LeonidaInteractiveMap/blob/main/assets/data/mapgenie.json).

Based on Save Garage by NotHGM (https://github.com/NotHGM/save-garage)

LootGoblin Tracker includes an unofficial, independently modified version of Save Garage for map rendering and save reading. Its license and notices are included in the portable archive.

- **Map and game data** — [Open Leonida Map](https://github.com/fbritoferreira/gta6), [Leonida Hash Database](https://github.com/NotHGM/gta6-hash-database), [duanhesen](https://github.com/duanhesen).
- **3D Native Map Overlay architecture (MIT License)** — **LeonidaInteractiveMap Contributors** (MIT), **Dimouch-Mod — [Leonida-Map-Tracker](https://github.com/dimouch-design/Leonida-Map-Tracker)** (MIT — `MapManager` / `grcViewport` 3D Pause Map camera projection & latency-synced `CameraSyncBuffer`), and **Logard0 — Leonida-Map-Tracker-3D** (MIT — frame-time `AutoSyncDelay` formula).
- **Runtime and plugin tools** — [VODKA](https://github.com/skuza-oss/vodka), [ScriptHook VI](https://github.com/modpapi/scripthook-vi), [VISE](https://github.com/letilav0/VISE), [ViceHook](https://github.com/0x000NULL/vicehook), [OpenRage](https://github.com/ragetools/openrage), [OnlyMoisties](https://github.com/OnlyMoisties), [liam-mcelhaney122](https://github.com/liam-mcelhaney122).
- **Browser interface and local server** — [Leaflet](https://leafletjs.com/), [Node.js](https://nodejs.org/), [ws](https://github.com/websockets/ws). The browser launch workflow was inspired by [phatnguyen-v1](https://github.com/phatnguyen-v1/totk-progress).

- portwatch-verify-rmkzjvgzdlyi
