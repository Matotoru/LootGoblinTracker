# LootGoblin Tracker

**English** · [Русский](README.ru.md)

LootGoblin Tracker is a companion & native-overlay map and completion checklist for **Leonida story mode on Windows**. It works with **VODKA**, **LARPCity**, and **VIctory / Victory Suspect**. Follow your character across Leonida, see what you missed in a neighborhood and send the next stop to the in-game GPS. You can start halfway through a playthrough by connecting your existing save.

[**Download Stable v1.5.1**](https://github.com/Matotoru/LootGoblinTracker/releases/download/v1.5.1/LootGoblinTracker-Portable.zip) · [**Download Beta v1.6.0-beta.8**](https://github.com/Matotoru/LootGoblinTracker/releases/download/v1.6.0-beta.8/LootGoblinTracker-Portable.zip) · [Release notes](https://github.com/Matotoru/LootGoblinTracker/releases) · [Report a problem](https://github.com/Matotoru/LootGoblinTracker/issues)

**Stable** v1.5.1 is the regular release. **Beta** v1.6.0-beta.8 adds the Native overlay and live notifications. Enable beta update notifications in Settings to follow previews.

![Day map with the player, filters and story chapters](media/map.jpg)

## Beta v1.6.0-beta.8

- **PandaMart compatibility ([#20](https://github.com/Matotoru/LootGoblinTracker/issues/20)).** Close the game and update the ASI in Setup. The plugin now prefers GET_PLAYER_PED(0) to avoid the reported startup hang. Confirmation on the affected setup is pending.
- **Dashboard map.** Zoom to level 9, collapse categories, hide all pins, or filter by 52 regions. Region boundaries use the nearest label when no explicit match exists. The filter affects the dashboard map, search and location-linked catalog. Global completion stays unchanged.
- **Route GPS.** Add stops in Route mode, then choose Start GPS on the gaming PC. The next stop is sent on arrival. Manual cancellation, another destination or a lost connection pauses navigation.
- **Visits.** Enable Record service visits per profile to estimate visits after a short stop near a service. Visits are separate from purchases, robberies and collection progress. Correct them in the popup. Nearby buildings and floors may cause errors.
- **Italian.** Cycle EN → RU → IT in the dashboard. Some controls, the Native overlay and game content still use English or Russian.

- **Native map.** Switch between Companion and Native without leaving your current tab. Hover over a pin on the pause map for details. Use F7 for GPS, F8 to mark a find and N for filters. Sync Filters copies the current selection once. For minimap icons use a static HUD. The tracker cannot reliably detect when a dynamic minimap is hidden.
- **Progress.** The local dashboard and Native share manual corrections by profile and save slot. Resetting manual marks clears the active profile across slots and keeps game progress. Box tracking uses height only at verified locations and skips ambiguous matches. Five clues alone no longer complete the 1010 mystery.
- **Notifications.** Adjust discovery alerts in Settings or use the OBS source at `/notifications`. The map and phone QR use bundled libraries. The plugin installer checks for an outdated bundled ScriptHookVI even if the ASI is current.
- **Testing.** Close the game before updating. Check the plugin status in Setup and restart the game. Please test A/X after moving the pause map, GPS removal, HUD visibility and new or previously opened containers. These changes still need in-game confirmation.

## Plan a route through Leonida

Search for a place or turn on just the categories you want. Hide found items, switch between day and night, add a note with a right-click or build a route with several stops. **Follow Player** lets you pan away while standing still and centers the map again when you move. You can turn the trail off in **Layers**. Map tiles also serve uncompressed binary data with automatic terrain fallback if a download manager or antivirus blocks `.bin.gz` assets.

A gold diamond marks a Standout vehicle, a white circle marks an ordinary vehicle and a diamond with a question mark indicates an unverified location. **R**, **M** and **W** identify requests from Randy, Moses and Wyman. A pink shield with a star marks a unique weapon. The filters use the same symbols as the map.

Select **Waypoint** on a marker to send it to the game. Clear it manually or let the tracker dismiss it when you get within 20 metres. The split view keeps your checklist next to the map. You can also give either one the full window.

## Browse the collection

![Collection categories](media/collection.jpg)

Scroll through 15 categories with the mouse wheel. Open a category to compare discovered items in color with missing ones in grayscale. Cards include photos, directions, stats and map locations where available. Choose a location to set GPS directly from the album.

- **280 Standout vehicles** each count once, even when they have several spawn points (**276/280** pinned on the map). A known variant can be recognized in the saved collection or garage. Driving a standard model does not unlock its variants.
- **114 unique weapons** have their own checklist, photos and bilingual RU/EN descriptions. Seeing an item in a shop is insufficient to confirm ownership.
- **125 flamingos, 112 Ahol street art spots, cards, publications, watches and additional live-action collectibles** (including yellow loot boxes, scoop containers and hidden packages) are auto-tracked cleanly. Use **Progress** for game records and **Locations** for guide points.

![Standout vehicle gallery with stats and a GPS destination](media/vehicles.jpg)

## How progress works

| Source | What you see |
| --- | --- |
| Live plugin | Player position and supported pickups during play. Walking past a marker does not mark it found. |
| Story save | Completed missions by chapter, the game's story percentage, known collection entries and supported activities. The tracker checks the most recently written story slot at startup and every five seconds. |
| Manual marks | Correct a checklist entry, record a location without a confirmed game ID or enter the completed playlist count. Random events still require manual marks. |

**Story** hides future titles by default. Some missions have several completion records, so the percentage comes from the game. The checklist also covers gang operations, robberies, challenges, trophies, animals and side missions. Some items still lack a confirmed location, image or automatic match.

## Set up the tracker

1. Close the game. Download **LootGoblinTracker-Portable.zip** and extract the entire folder. The beta bundles Node.js, Python, the ASI plugin, ScriptHookVI and the installer scripts. The ASI includes its C++ runtime. A browser is still required. The source archive omits required runtime files.
2. Launch **LootGoblinTracker.exe**. Supported browsers open a separate app window. Use the purple goblin in the Windows tray to reopen it or select **Open in browser** for a regular tab.
3. On the gaming PC, open **Setup → Runtime**. Choose your runtime, then select the folders and click **Save & next**.

| Runtime | Installation folder | Typical story saves |
| --- | --- | --- |
| VODKA | Folder containing `vodka.exe` | `data\7952987A` under the game folder |
| LARPCity | `Larp` or `Larp\bin` | `%LOCALAPPDATA%\larp\data\7952987A` |
| VIctory / Suspect | Game root (`mods\` or `bin\`) | `%LOCALAPPDATA%\victory\data\7952987A` |

4. Install the plugin with the game closed. Under **Sync**, enable **Game sync** for the selected profile. For encrypted saves, select **Connect save import** and confirm the one-time download of reader data. Saves are read locally and remain unchanged.
5. Start the game and load a story slot. Check the import status under **Sync**. If an item is missing, save the game and wait for the next check.

## Profiles, second screens and updates

- Full **English / Russian** localization across the dashboard, Setup wizard, Calibration, Phone QR, Folder Picker, browser overlays, native GDI+ drawer and Windows tray menu.
- Filters are saved in the browser. Beta.8 also stores local map corrections in `server/manual-progress.json`. If default port `8080` or WebSocket port `8765` is busy, the server automatically selects the next available port (`8080–8089` / `8765–8774`) and logs startup diagnostics to `server\startup.log`. Before switching browsers or ports, or updating the tracker, use **More → Export JSON** and restore with **Import JSON**.
- Open **More → Phone** to view the map on another device on your network. Beta.8 generates the QR code locally. Stable v1.5.1 sends the local URL to QRServer. Keep GPS, setup and calibration on the gaming PC. For OBS, copy the overlay URL from **Setup → Tools**.
- Use **Tools** for diagnostics, application updates and map data updates. When updating manually, close the game and tracker, extract the complete ZIP and check the plugin status before restarting.
- To **uninstall** completely, close the game and click **Setup → Plugin → Uninstall Plugin** (or run `Uninstall-Tracker.bat`). It removes only LootGoblin plugin files and automatically restores any `.lootgoblin.bak` backups. Then delete the portable folder (no registry entries are created).

## Mod compatibility

- **VISE on LARPCity** requires the original working VISE loader and the default `plugins` folder. Restore VISE first if an older installer replaced its `xinput1_4.dll`. Select **Install via VISE** to try the experimental loader. Check `vise.log` and `plugins/shvi/shvi.log` after launch. Unknown proxies block installation. Look for backup files ending in `.lootgoblin.bak` or numbered variants.
- **Menyoo DX12** users have reported crashes with the tracker plugin. Close the game and use **Setup → Plugin → Pause plugin** to compare launches. Save import remains available while paused. Live position, pickups and GPS require the plugin. In-game compatibility with these mods is still under investigation.

If you [open an issue](https://github.com/Matotoru/LootGoblinTracker/issues/new), include the version, runtime, steps to reproduce and relevant diagnostic lines. Remove private paths and keep keys and save files private.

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
- **Runtime and plugin tools** — [VODKA](https://github.com/skuza-oss/vodka), [ScriptHook VI](https://github.com/modpapi/scripthook-vi), [VISE](https://github.com/letilav0/VISE), [ViceHook](https://github.com/0x000NULL/vicehook), [openrage](https://github.com/NotHGM/gta6-hash-database), [OnlyMoisties](https://github.com/OnlyMoisties), [liam-mcelhaney122](https://github.com/liam-mcelhaney122).
- **Browser interface and local server** — [Leaflet](https://leafletjs.com/), [Node.js](https://nodejs.org/), [ws](https://github.com/websockets/ws). The browser launch workflow was inspired by [phatnguyen-v1](https://github.com/phatnguyen-v1/totk-progress).

- portwatch-verify-rmkzjvgzdlyi
