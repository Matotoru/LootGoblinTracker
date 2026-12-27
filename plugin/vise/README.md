# GTA VI (1.0.2.1 / VODKA) 100% Auto-Tracker Plugins

This directory contains the two in-game telemetry and collectible-tracking plugins for GTA VI (Xbox Series build `1.0.2.1` under VODKA):

1. **VISE v0.4.0 Luau Plugin (`plugin/vise/auto_tracker.luau`)**
   - Drop `auto_tracker.luau` into `<runner>/scripts/`.
   - Hot-reloads automatically while in-game.
   - Polls player position, heading (radians), and vehicle state every 150 ms; the optional zone native is disabled for compatibility. The collectible sweep independently queries at most 32 known item IDs per 150 ms, with a maximum of 8 positive reports per batch. Only a fresh positive integer from `COLLECTABLE::_COLLECTABLE_GET_NUM_FOUND` (VISE 1.0.2.1: `0xB2C37E9607C2C225`, `u32->i32`) reports the actual 32-bit item key. No category-counter or proximity-derived item identities.
   - Because VISE's Luau sandbox is `KERNEL32.dll`-only (no raw sockets), it atomically writes the exact telemetry JSON to `<runner>/scripts/.data/auto_tracker.json` (`vise.storage`) and broadcasts `auto_tracker:telemetry` / `auto_tracker:progress_update` on `vise.events`.
   - Telemetry diagnostics are available in the VISE menu. Press `F10` to force telemetry; collectibles remain a bounded round-robin sweep. Exact positive items are refreshed at most every 30 seconds, after new native reads. Unknown/negative or failed native results never credit progress. The legacy pickup hook only queues a known ID for re-query during a tick; caller payload is not proof. This adapter emits event/storage messages, not direct UDP; end-to-end live bridge/native support still requires gameplay testing.
   - `last_progress_json` is the latest diagnostic report, not a replay queue or a save-slot ID. Startup and offline clear it; removal/shutdown attempts to clear that key again (logs a failed storage write). Reload cleanup leaves the replacement script's storage untouched because VISE transfers ownership before the old unload callback. Other preferences and telemetry storage are preserved. External consumers still need their own freshness checks; abrupt process exit or storage failure cannot guarantee invalidation.
   - Offline validation: `runtime/python/python.exe -B vendor/vise/scripts/validate-luau-scripts.py plugin/vise/auto_tracker.luau --strict --check`, then `runtime/python/python.exe -B plugin/vise/test_exact_poll.py` (LuaJIT needed, mock API only). The regression verifies the embedded registry matches `plugin/cpp/collectible_hashes.h`; regenerate with `python plugin/vise/generate_collectible_registry.py --write` after intentional registry changes. No game or save changes are involved.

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
