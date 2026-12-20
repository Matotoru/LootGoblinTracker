# GTA VI (1.0.2.1 / VODKA) 100% Auto-Tracker Plugins

This directory contains the two in-game telemetry and collectible-tracking plugins for GTA VI (Xbox Series build `1.0.2.1` under VODKA):

1. **VISE v0.4.0 Luau Plugin (`plugin/vise/auto_tracker.luau`)**
   - Drop `auto_tracker.luau` into `<runner>/scripts/`.
   - Hot-reloads automatically while in-game.
   - Polls player position, heading (radians), vehicle state, zone hash (`MAP::_GET_ALL_ZONES_OF_TYPE_AT_COORD`), and collectible category deltas every 150 ms.
   - Because VISE's Luau sandbox is `KERNEL32.dll`-only (no raw sockets), it atomically writes the exact telemetry JSON to `<runner>/scripts/.data/auto_tracker.json` (`vise.storage`) and broadcasts `auto_tracker:telemetry` / `auto_tracker:progress_update` on `vise.events`.
   - Telemetry diagnostics are available in the VISE menu. Press `F10` to emit a snapshot immediately.

2. **ScriptHook VI / VODKA C++ `.asi` Plugin (`plugin/cpp/auto_tracker.cpp`)**
   - Build with `powershell -ExecutionPolicy Bypass -File plugin/cpp/build.ps1`.
   - Drop `plugin/build/auto_tracker.asi` + `plugin/cpp/pickup_natives.json` (or `pickup_natives.ini`) into `<game>/shvi/plugins/` or `<runner>/mods/`.
   - Streams UDP JSON datagrams directly to `127.0.0.1:8766` every 150 ms:
     ```json
     {"type":"telemetry","ts":1733948018123,"pos":{"x":123.4500,"y":-456.7800,"z":12.3400},"heading_rad":1.570796,"in_vehicle":false,"zone_hash":"0x9099ABE4"}
     ```
   - Supports runtime collectible pickup hooks (`progress_update` JSON with `"source":"runtime_hook"`) loaded from `pickup_natives.json` / `pickup_natives.ini`.

3. **ViceTrace.log Pickup Native Extractor (`plugin/tools/parse_vicetrace.py`)**
   - Parse a ViceHook `ViceTrace.log` to discover candidate 64-bit pickup/collectible native IDs and append them to `pickup_natives.ini` and `pickup_natives.json`:
     ```bash
     python plugin/tools/parse_vicetrace.py path/to/ViceTrace.log --ini plugin/cpp/pickup_natives.ini --json plugin/cpp/pickup_natives.json
     ```
