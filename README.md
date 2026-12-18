# LootGoblin Tracker

**English** · [Русский](README.ru.md)

LootGoblin Tracker is a companion & native-overlay map and completion checklist for **Leonida story mode on Windows**. It works with **VODKA**, **LARPCity**, and **VIctory / Victory Suspect**. Follow your character across Leonida, see what you missed in a neighborhood and send the next stop to the in-game GPS. You can start halfway through a playthrough by connecting your existing save.

[**Download Stable v1.5.1**](https://github.com/Matotoru/LootGoblinTracker/releases/download/v1.5.1/LootGoblinTracker-Portable.zip) · [**Download Beta v1.6.0-beta.6**](https://github.com/Matotoru/LootGoblinTracker/releases/download/v1.6.0-beta.6/LootGoblinTracker-Portable.zip) · [Release notes](https://github.com/Matotoru/LootGoblinTracker/releases) · [Report a problem](https://github.com/Matotoru/LootGoblinTracker/issues)

> **Release channels:** `v1.5.1` is the current **Stable** release (`main`). `v1.6.0-beta.6` is the **Beta** preview (`beta` branch) introducing a **true 3D-synced Direct2D / DirectComposition Native Map Overlay** matching all 111 main-map icons & clustering, Pause Map click-through fix, dedicated **Settings** button, First-Run Quick Guide, Native Live Discovery Notifications, automatic What's New & Reinstall Warnings, VIctory / Suspect support, expanded collectible auto-tracking and full EN/RU localization. Enable **Beta Update Notifications** in **Settings** (or **Setup → Tools**) to test beta builds in-app.

![Day map with player position, filters and chapter checklist](media/map.jpg)

## Beta v1.6.0-beta.6 Preview Features

- **Pause Map click-through fix, Settings button, First-Run Guide & web map fixes** *(Beta v1.6.0-beta.6)* — Fixes mouse click, wheel, and Windows cursor interception over the Pause Map (`WS_EX_LAYERED` + `SetLayeredWindowAttributes` on the DirectComposition window + focus handback when closing `[N]`), adds a dedicated topbar **Settings** button for updates/beta/notifications/URLs and a bilingual illustrated 5-step **First-Run Quick Guide** (`More → Quick Guide`), fixes invisible cached tiles on Day/Night switches (`queueMicrotask` completion + priority Web Worker queue), offloads album map previews to the worker, localizes cluster tooltips with category summaries, fixes hash-based live delta matching and `Sync Filters` dirty-redraw, anchors toasts to the game monitor on multi-monitor setups, and fixes GDI+ fallback HUD clip height.

- **Clean HUD / Pause Map Overlay, Off-Thread Web Map & Performance Overhaul** *(Beta v1.6.0-beta.5)* — Disables legacy RAGE minimap blips by default to eliminate pink HUD perimeter dots and duplicate map blips, locks the drawer strictly to the Pause Map, adds dirty-frame skipping, zero-alloc world clustering, HUD-safe clip bounds, cluster hover tooltips, active GPS reticle, `100% Only` preset and `30 FPS Eco` mode, moves HD vector map tiles into an `OffscreenCanvas` Web Worker with a 512m spatial grid and persistent Day/Night cache, and keeps save polling disk-free while idle via a persistent Python parser daemon.

- **Automatic What's New summary & Reinstall warnings** *(Beta v1.6.0-beta.4)* — Automatically opens a bilingual changelog summary (`More → What's New`) after every update with new feature highlights and release history, and warns clearly before updating and in the top bar whenever a release requires a clean ZIP reinstall or an `auto_tracker.asi` plugin update.
- **Native 3D Overlay stability, smooth `All` clustering & saved settings** *(Beta v1.6.0-beta.4)* — Fixes `LootGoblinTracker.exe` freeze ("Not Responding") and mouse click interception on the Pause Map (Win32 message pumping on the Direct2D render thread, lock-free pin cache, and compact collapsed gear tab), replaces screen-grid bucketing with pan-invariant world-space clustering (`WorldClusterGrid` with zoom hysteresis so `All` stays rock-steady without flickering), and persists overlay mode, language, filter sync, and notification preferences across restarts.

- **Companion / Native mode switcher & true 3D-synced Native Map Overlay** *(Beta v1.6.0-beta.3)* — Toggle between **Companion** (side-by-side map & checklist) and **Native** in the top bar while keeping the Collection Album (`/collection`) on a second monitor. In **Native** mode, `auto_tracker.asi` reads the game's live 3D Pause Map projection matrix (`MapManager` / `grcViewport`, build `1.0.2.1`) over shared memory and `LootGoblinTracker.exe` renders a transparent **Direct2D + DirectComposition** layer (with GDI+ fallback and Per-Monitor DPI v2 scaling) locked to zoom, pan and tilt:
  - **Exact Main-Map Icons & Clustering:** All **111** custom main-map SVG sprites (normal + found with green checkmarks) and **68px** screen-space clusters with live counts (`visibleCount > 140` or zoomed out).
  - **Mouse & Controller Hover Cards + In-Game Hotkeys:** Point with mouse or controller cursor to preview title, category, completion status and distance; press **`F7`** to set a removable in-game GPS waypoint, **`F8`** to toggle manual found status (synced both ways with the dashboard), **`N`** to open the left filter drawer (`Sync Main Map Filters`, category presets, Hide Found, Checkmarks, Clusters, Icon Size, `[` / `]` Sync Delay), and optionally mirror nearest uncollected pins to the minimap (`up to 120 blips`, without touching your GPS waypoint).
- **Live discovery notifications** *(Beta v1.6.0-beta.3)* — Pop-up banners above the game window (enabled by default, no extra browser windows required) showing the collection category, discovery photo/title, progress bar and 100% completion celebration, with corner, size, duration and sound settings in **Setup → Tools** and an OBS source (`/notifications`). Initial save loads and duplicates never spam alerts.
- **Found checkmarks on the map** *(Beta v1.6.0-beta.3)* — Auto-tracked and manually marked pins stay on the map with green checkmarks so you can verify completed spots at a glance (or hide them anytime with **Hide found**).
- **VIctory / Victory Suspect, 9 extra live collectibles, full EN/RU & reliability fixes** *(Beta v1.6.0-beta.3)* — Adds **VIctory / Suspect** (`mods\` + `bin\` + `%LOCALAPPDATA%\victory\data\7952987A` saves), auto-tracking for 9 more live collectible categories (yellow loot boxes, scoop containers, hidden packages, etc.), fixed 112 Ahol street art locations, 114/114 unique weapon photos + EN/RU hints, 276/280 Standout pins, uncompressed `/api/map/*-data` + `land.webp` fallback, WebSocket auto-port `8765–8774`, and full EN/RU translation across modals, overlays and tray menu.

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

1. Close the game. Download **LootGoblinTracker-Portable.zip** and extract the entire folder. Node.js and Python are bundled. The source archive omits required runtime files.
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
- Filters and manual marks are stored per profile in your browser. If default port `8080` or WebSocket port `8765` is busy, the server automatically selects the next available port (`8080–8089` / `8765–8774`) and logs startup diagnostics to `server\startup.log`. Before switching browsers or ports, or updating the tracker, use **More → Export JSON** and restore with **Import JSON**.
- Open **More → Phone** to view the map on another device on your network. Generating the QR code sends the local tracker URL to QRServer. Keep GPS, setup and calibration on the gaming PC. For OBS, copy the overlay URL from **Setup → Tools**.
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

Based on Save Garage by NotHGM (https://github.com/NotHGM/save-garage)

LootGoblin Tracker includes an unofficial, independently modified version of Save Garage for map rendering and save reading. Its license and notices are included in the portable archive.

- **Map and game data** — [Open Leonida Map](https://github.com/fbritoferreira/gta6), [Leonida Hash Database](https://github.com/NotHGM/gta6-hash-database), [duanhesen](https://github.com/duanhesen).
- **3D Native Map Overlay architecture (MIT License)** — **LeonidaInteractiveMap Contributors** (MIT), **Dimouch-Mod — [Leonida-Map-Tracker](https://github.com/dimouch-design/Leonida-Map-Tracker)** (MIT — `MapManager` / `grcViewport` 3D Pause Map camera projection & latency-synced `CameraSyncBuffer`), and **Logard0 — Leonida-Map-Tracker-3D** (MIT — frame-time `AutoSyncDelay` formula).
- **Runtime and plugin tools** — [VODKA](https://github.com/skuza-oss/vodka), [ScriptHook VI](https://github.com/modpapi/scripthook-vi), [VISE](https://github.com/letilav0/VISE), [ViceHook](https://github.com/0x000NULL/vicehook), [openrage](https://github.com/NotHGM/gta6-hash-database), [OnlyMoisties](https://github.com/OnlyMoisties), [liam-mcelhaney122](https://github.com/liam-mcelhaney122).
- **Browser interface and local server** — [Leaflet](https://leafletjs.com/), [Node.js](https://nodejs.org/), [ws](https://github.com/websockets/ws). The browser launch workflow was inspired by [phatnguyen-v1](https://github.com/phatnguyen-v1/totk-progress).

- portwatch-verify-rmkzjvgzdlyi
