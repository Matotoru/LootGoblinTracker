# Project Agent Guidelines (LootGoblin Tracker)

> **Project Context & Feature Inventory:** Read [CODEX_HANDOFF.md](CODEX_HANDOFF.md) for the complete architecture, implemented features, explicit user exclusions (no proximity auto-marking, no nearest-target button, Day/Night only, clean removable GPS waypoint), and release workflow.

## Mandatory Pre-Release Live QA Rule

Before creating ANY release, pre-release, tag, portable ZIP, or declaring new features ready for testing, you MUST perform a full end-to-end live QA pass (never rely on unit tests or syntax checks alone):

1. **Static & Automated Checks:**
   - Run `python -m py_compile server\save_parser_bridge.py`
   - Run `node --check` on modified dashboard/server `.js` files
   - Run `node --test server\test\*.test.js` (0 failures, 0 skips)
   - Run `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\test-scripts.ps1`
   - If native C++ or Python hash tools changed, rebuild via `.\plugin\cpp\build.ps1` and verify `plugin_tests.exe` passes 100%.

2. **Live Server + Real Browser Functional QA:**
   - Start `node server\index.js` and run full interactive live QA against `http://127.0.0.1:8080/` using headless Chrome CDP (`node scripts\qa-live-browser.js --screenshot <path>`) and/or the `browser` subagent.
   - Confirm WebSocket status reaches `Connected` and browser console has 0 uncaught JS errors.
   - Explicitly test EVERY new or changed UI element visually and interactively: check computed visibility (`hidden` attribute vs `.hidden` CSS class), stacking (`z-index`), overlap/clipping, dropdown rendering, modal/popup auto-opening, profile isolation, and manual reset.
   - Inject realistic live UDP packets (port `8766`) covering modified message types (`progress_update`, `gang_slot_update`, `checklist_update`, `region_update`) while the dashboard is open and verify the DOM updates live without page reload.
   - Fix every discovered defect and re-verify in the live browser before stopping the test server.

3. **Build, Scan & Release Hygiene:**
   - Rebuild `dist\LootGoblinTracker-Portable.zip` via `.\scripts\build-release.ps1` and clean temporary staging folders.
   - Run Windows Defender CLI scan (`MpCmdRun.exe -Scan -ScanType 3 -DisableRemediation -File ...`) on the release ZIP, launcher EXE, and native `.asi` plugin (must report `found no threats.`).
   - Generate SHA-256 checksums (`SHA256SUMS.txt`).
   - For every stable release and beta, update both `README.md` (English) and `README.ru.md` (Russian). Verify version numbers, download links, setup instructions, features and limitations against the build. Keep stable and beta capabilities clearly separated and check that both guides agree. Include both languages in GitHub release notes.
   - Ensure GitHub README and Release Notes contain **zero** references to external franchise titles requested to be omitted, credit `Matotoru`, `Antigravity`, and community open-source dependencies, and honor any explicit feature exclusions specified by the user.
