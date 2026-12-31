# LootGoblin Tracker · 1.7.8

> If you use LootGoblinPosition.asi, close the game and launcher. Update Full and run Setup again from the same folder, or run Install.cmd for Lite. Keep the existing Full configuration and receipt. If ownership cannot be verified, move only your old LootGoblinPosition.asi outside plugins before installing. Leave VISE and SHVI in place.

**Full backup hotfix (#38):** Full can import a 1.7.0 backup made after opening a newer dashboard database and keep imported automatic marks separate by save. On the map, yellow `!1` means one encounter was found or started but not completed. `!N` counts those encounters; zero hides the badge. Only completed encounters count toward the fraction. Lite does not use this browser database.

**English** · [Русский](README.ru.md) · [Releases](https://github.com/Matotoru/LootGoblinTracker/releases) · [Report an issue](https://github.com/Matotoru/LootGoblinTracker/issues/new)

LootGoblin Tracker maps collectibles and tracks story mode progress in Leonida. Filter the map, read a location hint and send a pin to the in-game GPS. Supported finds are marked from gameplay and saves. You can check off other locations manually.

## Choose a Windows x64 download

| | [Download Full](https://github.com/Matotoru/LootGoblinTracker/releases/download/v1.7.8/Full-LootGoblinTracker-Portable.zip) | [Download Lite](https://github.com/Matotoru/LootGoblinTracker/releases/download/v1.7.8/Lite-LootGoblinTracker.zip) |
| --- | --- | --- |
| Best for | Reviewing your collection, tracking completion or using a second screen | Finding things during gameplay without a separate map window |
| Map | Pause map, minimap, desktop window, browser and phone | Pause map and minimap |
| Both editions | Shared base catalog, search, filters, presets, GPS, manual and automatic marks | The same tools on the in-game map |
| Progress | Separate profiles, album, checklist, story and 100% goals | One local profile with location counts |
| Saves | Guided import setup | Built-in JSAV and JSON import. Encrypted ASAV requires a local Save Garage reader profile |
| Installer | VODKA, LARPCity, VIctory / Suspect, Suspect Classic¹, Continued Normal, Tequila Classic | VODKA, LARPCity, VIctory / Suspect², Suspect Classic¹, Continued Normal, Tequila Classic |

### Additional runner layouts

Close the game, launcher and runner before installation. In Full choose **Setup → Detect from folder**, select the directory containing **one core**, then **Save & next**. In Lite run `Install.cmd` and pick the core. A `*-launcher.exe` alone is insufficient. Leave old and new installations separate.

| Hosted mode | Core | Plugin path relative to the core |
|---|---|---|
| [Continued 1.1.3](https://git.gtahub.st/ClemEsBot1/vodka-continued/src/tag/vodka-continued-1.1.3) · Normal | `vodka-continued.exe` | `mods\shvi\plugins\auto_tracker.asi` |
| [Tequila 0.7.2](https://github.com/recompdev/tequila/blob/v0.7.2/docs/mods.md) · Classic | `tequila.exe` | `mods\shvi\plugins\auto_tracker.asi` |

These are installer checks. Live position, automatic tracking and saves on these ports have not been verified in game. Hosted setup is for Normal or Classic only. Check the renderer in the launcher before playing: Setup checks a local `launcher-config.json` or, for dual Tequila/Continued installations, the standard AppData config only when its absolute runner path matches. Other configs are not inferred. Use the default enabled `mods` folder. Choose the active story `7952987A` directory separately from the launcher's data path; leave it blank to disable import on the new ports.

**Experimental Tequila Native via ScriptHook VI.** Select the outer runner folder (not its Native service folder) after Tequila 1.0.0 has prepared the 1.0.2.1 Native image. The local or path-matched standard AppData launcher-config.json must explicitly select engine native. The installer checks the generated HUSTLER2 image metadata and service DLL; it uses the usual root mods folder with the bundled SHVI and rejects conflicting loaders, VISE, and custom compatibility overrides. Source inspection and community reports suggest live collection tracking is possible. Setup and safety checks passed on fixtures; game tracking, GPS and overlay are not verified in Native. Leave VISE disabled for this route. The separate position-only VISE route below is not full SHVI support.

**Continued Legacy:** the previous Normal renderer is called Legacy but `launcher-config.json` stores `renderer: normal`. The reviewed official VISE proxy/core pairs through 1.2.5 are accepted without overwriting VISE. If both engines are present, Setup requires the local or path-matched standard config to confirm the renderer. The separate Native coordinate-only mode is described below.

**Experimental Native coordinates.** Close the game and launcher. Install a matching official Windows VISE 1.2.1, 1.2.2 or 1.2.5 pair with the reviewed `profiles/1.0.2.1.json` and `profiles/natives.1.0.2.1.json`. The installer verifies DLL and profile hashes, accepts supported `vise.ini` settings and comments with default `plugins`, `profiles` and `scripts` directories, and adds only `plugins\LootGoblinPosition.asi`. Conflicting loaders, unsupported settings and non-default paths are refused. Keep your configuration. For two independent stock Classic and Native Tequila hosts, explicitly select the Native service directory.

- Tequila: select the service folder with `tequila.exe` and `tequila_native.dll`, normally `native`. The conversion tool is not the game. A Classic fallback cannot load this adapter from the Native folder.
- Darner: select `native` containing `darner.exe` and `darner_native.dll` below the outer `darner.exe`.
- Suspect: select the service folder containing `suspect_native.dll` or `darner_native.dll` and the matching existing VISE files, including supported nested `native/native` layouts below the outer `suspect-native.exe`. The installer resolves the same actual plugin directory from the outer or service folder. Do not use shared mods or assume the Classic save is active.
- Continued: for the exact official 1.1.5 or 1.1.6-beta.1 desktop bundle, select the outer runner folder with `vodka-continued.exe`, explicit renderer `native` and the matching official VISE installation. This route provides coordinates only.

The host must report profile 1.0.2.1 and support the required reads at runtime. Installation cannot verify gameplay. This adapter does not provide in-game GPS, overlay or automatic pickups. Save import is separate. In Full, select the folder in Setup with automatic detection and use Companion. If host checks fail, no coordinates are sent.

Full installs the bundled `mods\ScriptHookVI.dll` and table for 1.0.2.1. It checks file receipts on upgrade/removal. Keep `server/config.json` with this portable copy. Full serializes configuration writers. If an operation is interrupted by a process crash, do not remove `server/config.json.lgt-write.lock` while any tracker or installer is running. After verifying all tracker/installer processes have exited, an empty leftover lock directory may be removed; keep the configuration itself. Lite adds missing files and may back up and replace a published tracker plugin identified by SHA-256. Keep the installation list and preserve shared files. Stop on conflicts. Preview with `scripts\deploy.ps1 -RunnerDir 'D:\Runner' -DryRun` (Full) or `Install.cmd -CheckOnly "D:\Runner"` (Lite).

**Manual** (Lite: `.\Setup.ps1 -Mode Manual -GameDir 'D:\Runner' -CheckOnly`) requires one unknown hosted x64 core with both mod-loader switches and byte-identical preinstalled `mods\ScriptHookVI.dll` and `mods\shvi\natives\1794606036.json`. It only adds tracker files under `mods\shvi\plugins`. This does not certify the port, game build or live API. A `mods` folder, proxy DLL or similar name alone cannot qualify.

**Run one edition at a time.** They share a port and a compatible plugin. Full and Lite keep separate progress profiles. Both can import supported progress from the same save. Full tracks the latest written story slot separately; Lite merges positive finds from all slots into one `lite.profile` and does not undo marks when an older save is loaded. Some locations are approximate.

## First launch with Lite

1. Extract Lite to a separate writable folder. Close the game and Full. If the Full 1.7.2–1.7.4 plugin already works, skip installation. Otherwise run `Install.cmd` and select the game runner executable.
2. Start `LootGoblinLite.exe` and the game. Press **N** or hold **Y** on the pause map. Use **F6 / RT + Y** for GPS and **F8 / Y** to toggle a mark. In the development build DualSense uses Triangle (△) in place of Y and R2 in place of RT (physical controller testing pending). The cursor may remain visible after closing the map.
3. Choose a save folder from the tray, review the slot and confirm import. Enable sync if desired. Lite detects compatible local reader profiles. If none is found, select your own JSON from the Save Garage menu. No keys are included. [Lite instructions](https://github.com/Matotoru/LootGoblinTracker/blob/v1.7.8/lite/README.en.md).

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
| VIctory / Suspect | `victory.exe` or `suspect.exe` in the root or `bin` | `%LOCALAPPDATA%/victory/data/7952987A` |

¹ For Suspect Classic 3.x select the folder under `versions` containing `suspect-classic.exe`. A matching ScriptHook VI and table must already be installed there. The shared `mods` folder is excluded. ² For legacy VIctory / Suspect, Lite requires a hosted root layout. Use Full for the `bin` proxy layout.

**LMB Native Setup:** the converted native runtime is not the hosted LARPCity runtime, even if both use `larp.exe`. Bundled ScriptHook VI live tracking is unverified on LMB Native Setup. The installer refuses recognized native conversions without changing game files. Full browser map and manual marking remain available.

**Experimental 1.7.1 development option:** LMB 0.9.1 Native Setup with verified conversion-manifest sidecars and exact stock VISE 1.1.0 Windows files can be checked using scripts/lmb-vise-experimental.ps1 -Action Check -Backend DirectVise -NativeRoot <absolute-native-root> -AsiPath <absolute-tested-direct-ASI>. Check is read-only. DirectVise uses status-bearing official SDK calls (the preferred experiment); ReadonlyBridge is an alternate explicitly selected legacy ABI route. Only one backend can be installed. The optional Install action only adds its specifically named read-only ASI and ownership receipt after exact SHA-256/layout checks; it never replaces VISE or its proxy. The game must be closed. This route is for Full browser position telemetry only; saved progress and manual marks are independent. Live pickup tracking, GPS, the map overlay, Lite on this host and LMB 0.9.0 remain unverified/unsupported. No in-game testing has been performed; if Check fails, keep current files unchanged.

4. Install the plugin while the game is closed. Under **Sync**, enable **Game sync** for your profile. Encrypted saves may require **Connect save import** to download reader data once. The tracker reads saves locally and leaves them unchanged.
5. Start story mode and check the connection, plugin status and latest import. To explore the interface without the game, use **More → Demo**. For live tracking, keep the tracker running.

## Companion map

- **Layout and layers.** Switch between Split, Map and Checklist. Use day or night colors, zoom up to level 9, search for places, expand grouped pins and right-click to add a note. Tools can hide or clear your trail and open three-point calibration.
- **Follow Player.** See your position, heading and whether you are in a vehicle. Pan while standing still. The camera follows again when you move.
- **Filters.** Show all, hide all, collapse sections or select the 100%, weapon, robbery, stunt or collectible presets. Hide Found keeps repeatable services visible. Filter by one of 52 regions across the map, search and linked checklist entries. Some boundaries are approximate. Global totals stay the same.
- **My presets.** Select categories, press **+** and name the preset. Star it for quick access, reorder it or export and import JSON. Each profile has its own presets. Switch presets in the Overlay drawer.
- **Map accuracy.** Companion and Overlay share corrected positions. Some indoor stashes and boxes are still approximate. The tracker hides minimap icons when it detects a switch away from the gameplay camera. Detection depends on the game build.
- **Pins.** Gold diamonds identify Standouts, white circles identify regular vehicles and a question mark indicates an unverified location. R, M and W identify Randy, Moses and Wyman requests. A pink starred shield marks unique weapons.
- **Navigation.** Select **Waypoint** on a pin. Clear it manually or approach within 20 metres. The tracker includes vertical distance when both heights are known. Indoor pins and event locations can still be approximate. In **Route** mode, click pins or the map to add stops, review distance and choose **Start GPS**. Arrival sends the next stop. A replacement destination, manual cancellation or lost connection pauses navigation. Clear Route removes the itinerary.
- **Service visits.** Enable recording per profile to estimate visits after a short stop. Correct visits in the popup. They are separate from purchases, robberies and completion. Nearby floors or buildings can affect detection.

![A Standout location with the in-game GPS destination selected](media/gps.jpg)

## Overlay and controls

Switch to **Overlay** to see tracker pins, clusters and completion checks on the pause map. Hover over a pin for details. The overlay follows the game's map camera. **Sync Filters** copies the current dashboard selection once. You can also show pins on the minimap. Choose a static HUD because the game may hide a dynamic minimap without telling the tracker.

| Action | Keyboard | Xbox / XInput | DualSense (development build) |
| --- | --- | --- | --- |
| Open or close the filter drawer | N | Hold Y | Hold △ |
| Select a tracker pin for GPS | F7 | RT + Y | R2 + △ |
| Toggle Found on a tracker pin | F8 | Tap Y | Tap △ |
| Move through the drawer and confirm | Use the mouse | D-pad and Y | D-pad and △ |

If pins cover a game menu, select **Hide map pins** in the pause map drawer. Select **Show map pins** or close and reopen the map to bring them back. Filters, the minimap and the in-game route stay unchanged.

Direct DualSense and DualSense Edge input via USB and Bluetooth is implemented in the development build for the pause-map overlay. If Steam Input or DS4Windows exposes only a virtual Xbox controller, use the XInput column. Both Full and Lite compile and simulated controller reports pass the offline regression tests; hands-on testing with a physical controller is pending. Developers can rerun the tests from the repository root with `powershell -NoProfile -File .\launcher\test_gamepad.ps1`.

In **Settings → Overlay · Keyboard**, remap or disable any of these keys and the camera delay controls (`[` and `]`). If F7 switches the camera in game, choose a free GPS key and click **Save keys**. Gamepad controls stay the same.

The game's **A** for a route and **X** for a marker still work on empty ground. The bundled core corrects stale ground coordinates on supported story builds. This was verified on LARPCity with Streamline and MFG Unlocker. Other runtime configurations may behave differently.

## Collection album

![Collection covers](media/collection.jpg)

Scroll through 16 categories, including playlist posters, with the mouse wheel. Search by name, filter by class and compare color discoveries with grayscale missing items. Inspect photos, hints, vehicle or weapon statistics and available locations. Select a destination to open the map and set GPS. Some items have multiple locations, others have no confirmed pin.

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

**Yellow loot boxes and Scoop containers.** The tracker marks them as you loot them. To restore earlier finds, save your story save folder in Setup and enable Game sync. A saved object must match the right type and exactly one map location within one metre (3D distance when the map elevation is verified, horizontal distance otherwise). In the development build, live scans require the game to report the entity fully looted and a recognized positive model; reviewed sites must match within one metre in 3D. A closed box, passing nearby, an unknown model, or a different floor is not enough. For locations without reviewed elevation, live matching still uses an approximate map position. A saved record with missing or invalid elevation cannot credit a reviewed-elevation site. If the record is missing or ambiguous, mark the pin manually.
**Reviewed completion identities (development build).** The original review contained 2,076 rows (2,037 exact links and 39 manual-only candidates). The current exact hoop supplement brings scored basketball hoops to 100/100. Reviewed game states also identify 397/397 stunts (130 stunt jumps, 25 BASE jumps, 202 bridge flights, 40 knife flights), 9 meditation locations (all mapped variants required), 13 race trials (bronze or higher), 42/42 drone routes by venue, route and unique per-venue par-time evidence, 12/15 shooting-range pins (all 42 exact course-tier medal flags, bronze or higher required for each tier), and 1,469 collection links and six bottle flags, including 38 Kenton relics, 125 flamingos and 295 meteorites promoted from existing map metadata to strict reviewed identities. Kenton requires valid Unique state 5/7, flamingos Unique state 5, meteorites Infinite state 5 with a positive foundCount. The three Kenton and 17 meteorite candidates (including a documented ambiguous duplicate) are manual-only. Two earlier Draper route bindings were corrected; the six previously unmatched routes were added. The 42 gold medals for 100% are distinct from these completed range pins. Reading entries and the confirmed alternative copies of a watch title share the actual collected title, not a physical pickup at every location. 116 old book/street-art game-hash assignments were corrected while retaining the same map pin and its metadata. The runtime plugin now requires explicit owner-qualified positive hoop/medal/stunt/meditation results; drones, shooting ranges and multi-variant meditation require save evidence. Actual gameplay/runtime validation is pending. Other unmatched/ambiguous locations and pool tables remain manual. Sources: [GTAVIMap](https://jeanropke.github.io/GTAVIMap/) and [Save Garage](https://github.com/NotHGM/save-garage).

**Stunts and 100% objectives (development build).** All 397 stunt identities are now reviewed: 130 stunt jumps and 25 BASE jumps use story000 completionstate 1 or 3, while 202 under-bridge and 40 knife flights require exactly 1. The updated native sender reports the actual completion state, and an older untyped aerial update is not enough. Ground and aerial state2 is not success; unknown aerial state3 is not assumed to be success. Three more exact watch identities were promoted, without crediting the seven unverified Ashore aliases. The nine Skunk Ape effigy pins remain individually manual-only: completion of the shared quest or aggregate counter is not per-site proof. The 100% checklist uses game objective evidence separately from map-pin marks: story is a 0–100 percent, Kenton requires completed sets, and scored-hoop count uses a complete 100-record save vector. Unknown data is not zero; exact fresh saved values override stale live counts. Real gameplay verification is pending.

**Card and bottle evidence (development build).** 482 exact physical card links cover 480 distinct variants; two variants have confirmed alternate locations. One legacy duplicate stays manual-only. Indexed card records prove a past acquisition with Infinite state 5, foundCount > 0 and turnedInCount = 0, or sold state 7 with foundCount >= turnedInCount > 0. Sale and later repick do not erase a verified acquisition. The 100% card-set objective uses the game's exact set-completion statistic, not manually marked pins or guessed variant counts. All six message bottles have separate story000 FOUND BoolData qualifiers; only an exact true save flag marks one bottle. The aggregate bottle count, a visit, and an ambiguous location do not mark a bottle. Real-game validation is pending.

**Map data (development build).** 10,844 physical map pins in the current catalog. The 1,219 encounter pins include 166 reviewed positions (location only, not completion). Seventeen cumulative scene/object anchors were reviewed for manual use only; three verified source duplicates were suppressed (airport phone box, Big Pine tree keypad, Kalaga logbook). Three automatically granted story weapon rewards remain gallery-only, not physical pickups. Old retired/duplicate manual marks are preserved with a verified manual-only migration where justified. Seven formerly unnamed playlist records represent two logical playlists: all four Sniper posters and all three Vault records respectively from one valid indexed save. The playlist and meditation 100% objectives are not counts of marked map pins.

**Random encounters (development build).** Mark each event Not found, Found / started, or Completed; only Completed counts and is hidden by Hide Found. Confirmed non-repeatable encounters share one logical record across alternate start pins. No Paws Clause currently has 4 reviewed alternative start pins and one logical status: exact rescue tag plus successful terminal ScriptFlow nodes from an indexed save completes all four; an explicit terminal failure is only Found / started; missing or contradictory proof is unknown. The other 1,215 physical locations remain independent and manual. There are 1,219 physical encounter pins / 1,216 tracked logical entries under this reviewed grouping. Manual corrections take precedence. Full uses the active save slot and profile; remote Companion manual edits are local to the device and scoped by slot. Lite preserves its existing cumulative profile. No actual gameplay test has been performed.


**Basketball hoops.** All 100 current pins have individual reviewed scored-basket IDs. The 11 uncertain older pins were replaced, and their historical manual marks are not automatically transferred. Discovery or visiting the court does not count. Supported saves and exact owner-qualified scored receipts have synthetic full-vector and one-hot regression coverage; real-game scoring remains unverified.

**Map data.** Both maps share coordinates. The tracker checks for data updates at startup with a 12-hour cooldown. For a manual check, choose Setup → Update Map Data and reload the map. Some locations are still approximate. Merged pins remain searchable by their old names. Click the photo counter on a card to see the next image.

Coordinate data from [GTAVIMap by jeanropke](https://jeanropke.github.io/GTAVIMap/).

## Profiles, second screens and alerts

- Create separate playthrough profiles. Game sync is optional per profile. Manual marks are shared with Overlay by profile and save slot. **Reset Manual** clears the profile's manual marks across slots and keeps game progress. Use **More → Export JSON** before moving browsers, ports or installations. Restore with **Import JSON**.
- **More → Phone** generates a QR code locally. Scan it on a phone or tablet on the same trusted network. Keep setup, calibration and GPS controls on the gaming PC. Use the separate album link on another monitor.
- Adjust discovery and collection-complete notifications, screen corner, size, duration and sound. Preview alerts in Settings. Copy browser source URLs from Tools for the progress widget (`/overlay`), transparent map (`/map-overlay`), alerts (`/notifications`) or standalone album (`/collection`).
- Full offers English, Russian, Italian and Simplified Chinese, including the browser-based OBS and notification pages. Italian and Chinese game-content coverage is partial, and in-game overlays and Lite remain English/Russian. Untranslated content falls back to English.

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

Dashboard contributions by [matteorusso80](https://github.com/matteorusso80) (PRs #8–14). Region label coordinates from [MapGenie via LeonidaInteractiveMap](https://github.com/SuperReshui/LeonidaInteractiveMap/blob/main/assets/data/mapgenie.json). Simplified Chinese localization adapted from the authorized community contribution by [niiicrain](https://github.com/niiicrain) ([#22](https://github.com/Matotoru/LootGoblinTracker/issues/22)) and the [PR #26](https://github.com/Matotoru/LootGoblinTracker/pull/26) contribution by [h752603-source](https://github.com/h752603-source). The external third-party guide is not bundled.

Based on Save Garage by NotHGM (https://github.com/NotHGM/save-garage)

LootGoblin Tracker includes an unofficial, independently modified version of Save Garage for map rendering and save reading. Its license and notices are included in the portable archive.

- **Map and game data** — [Open Leonida Map](https://github.com/fbritoferreira/gta6) by fbritoferreira and contributors (data [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); adapted coordinates/categories and filtered entries; Rockstar artwork excluded), [Leonida Hash Database](https://github.com/NotHGM/gta6-hash-database), [duanhesen](https://github.com/duanhesen).
- **3D Native Map Overlay architecture (MIT License)** — **LeonidaInteractiveMap Contributors** (MIT), **Dimouch-Mod — [Leonida-Map-Tracker](https://github.com/dimouch-design/Leonida-Map-Tracker)** (MIT — `MapManager` / `grcViewport` 3D Pause Map camera projection & latency-synced `CameraSyncBuffer`), and **Logard0 — Leonida-Map-Tracker-3D** (MIT — frame-time `AutoSyncDelay` formula).
- **Runtime and plugin tools** — [VODKA](https://github.com/skuza-oss/vodka), [ScriptHook VI](https://github.com/modpapi/scripthook-vi), [VISE](https://github.com/letilav0/VISE), [ViceHook](https://github.com/0x000NULL/vicehook), [OpenRage](https://github.com/ragetools/openrage), [OnlyMoisties](https://github.com/OnlyMoisties), [liam-mcelhaney122](https://github.com/liam-mcelhaney122).
- **Browser interface and local server** — [Leaflet](https://leafletjs.com/), [Node.js](https://nodejs.org/), [ws](https://github.com/websockets/ws). The browser launch workflow was inspired by [phatnguyen-v1](https://github.com/phatnguyen-v1/totk-progress).

- portwatch-verify-rmkzjvgzdlyi
