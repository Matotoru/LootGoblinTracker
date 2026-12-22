# LootGoblin Lite 1.7.0 · Windows x64

[Русский](README.md)

Lite draws pins on the pause map and minimap. It runs from the Windows tray without Full, a browser, Node.js or Python.

1. Extract the entire archive to a writable folder. Close Full and the game. Both editions use the same local port.
2. Run Install.cmd and select larp.exe or vodka.exe. Skip installation if you already have the current Full plugin. If the installer reports a conflict, keep the existing files and check which mods use them before making changes.
3. Start LootGoblinLite.exe and the game. A static minimap is recommended. Open the pause map and press N or hold Y to show the panel.
4. Search by name, expand a category for locations and hints, or save up to three filter presets. F6 or RT + Y sets a waypoint. F8 or a short Y press toggles a pin. Use the tray menu to rebind the three keys. View controls the minimap, icons and language.

## Progress

Supported actions mark pins automatically. Passing nearby does not count. Totals count locations, so one vehicle may mark several spawn points.

Select a story save folder (data/7952987A or a single SARC folder) from the tray, review the slot and confirm the merge. Optional sync checks for completed saves every three seconds. The most recently written story manifest wins. You can also import an individual file. JSAV and JSON work directly. Encrypted ASAV requires a compatible local Save Garage reader profile. Lite detects supported local profiles or lets you select your own JSON from the tray. No keys are included or downloaded.

All slots merge into one lite.profile beside the EXE. Older saves do not undo progress. Unchecking a pin prevents automatic marking until you check it again. Close Lite and move lite.profile to keep playthroughs separate. Full profiles are independent. For manual catalog updates, place a trusted compatible pins.next.json beside the EXE and restart.

Known issue: the mouse pointer may remain visible after closing the pause map.

By Matotoru with Antigravity and community contributions. Based on work by LeonidaInteractiveMap, Dimouch-Mod, Logard0 and Save Garage. See licenses.
