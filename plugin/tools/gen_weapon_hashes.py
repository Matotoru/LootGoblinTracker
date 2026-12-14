import csv
import json
import re
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / "vendor" / "save-garage" / "engine"))

import itemcatalog  # noqa: E402

tsv_path = root / "vendor" / "gta6-hash-database" / "data" / "save" / "items.tsv"
out_header = root / "plugin" / "cpp" / "weapon_hashes.h"
out_map = root / "vendor" / "gta6-weapons-data" / "weaponkit_map.json"
weapons_json = root / "vendor" / "gta6-weapons-data" / "unique_weapons.json"

# Save Garage weaponunlocks.py warns 0xfa12e791 can sit at state 14/15 while unowned
GAME_UNHELD = {0xFA12E791}


def norm_name(s: str) -> str:
    s = re.sub(r"\([^)]*\)", "", str(s or ""))
    s = re.sub(r"\b(pistol|pistols|rifle|shotgun|smg|revolver|sniper|president)\b", "", s, flags=re.I)
    s = re.sub(r"[^a-z0-9]+", "", s.lower())
    return s


entries = {}
# 1. Exact non-base VARIANT_KITS from Save Garage itemcatalog (129 unique variants, never base _001 kits)
for e in itemcatalog.ITEMS:
    if e.get("k") != "weapon_kit" or e.get("b"):
        continue
    h = str(e.get("id", "")).strip().lower().zfill(8)
    if not re.fullmatch(r"[0-9a-f]{8}", h):
        continue
    hv = int(h, 16)
    if hv in GAME_UNHELD:
        continue
    raw_name = str(e.get("n") or "").strip()
    label = str(e.get("t") or "").strip()
    entries[hv] = {"hash": h, "rawName": raw_name, "label": label or raw_name}

# 2. Supplement with any extra non-base weaponkit_* from items.tsv
if tsv_path.exists():
    with tsv_path.open("r", encoding="utf-8") as f:
        for row in csv.DictReader(f, delimiter="\t"):
            name = (row.get("name") or "").strip()
            if not name.lower().startswith("weaponkit_"):
                continue
            # Exclude default base kits (_001, _002, _default) whose unlock state is 14 even when unowned
            if re.search(r"(_00[1-9]|_default)$", name, flags=re.I):
                continue
            h = (row.get("hash") or "").strip().lower().zfill(8)
            if not re.fullmatch(r"[0-9a-f]{8}", h):
                continue
            hv = int(h, 16)
            if hv in GAME_UNHELD:
                continue
            label = (row.get("game_label") or "").strip()
            if hv not in entries:
                entries[hv] = {"hash": h, "rawName": name, "label": label or name}
            elif label and entries[hv]["label"] == entries[hv]["rawName"]:
                entries[hv]["label"] = label

# The Candy reward kit is confirmed in save/stat_qualifiers.tsv, not items.tsv.
entries[0x6267136C] = {"hash": "6267136c", "rawName": "weaponkit_melee_bat_reward_candysuxx_01",
                       "label": "Candy Suxxx Bat"}
rows = sorted(entries.items(), key=lambda kv: kv[0])

lines = [
    "#pragma once",
    "#include <cstdint>",
    "#include <cstddef>",
    "",
    "namespace lootgoblin {",
    "struct WeaponHashEntry { uint32_t hash; const char* name; };",
    f"static constexpr WeaponHashEntry kWeaponKitHashes[{len(rows)}] = {{",
]
for hv, info in rows:
    disp = (info["label"] or info["rawName"]).replace("\\", "\\\\").replace('"', '\\"')
    lines.append(f'    {{0x{hv:08X}u, "{disp}"}},')
lines += [
    "};",
    f"static constexpr size_t kWeaponKitHashCount = {len(rows)};",
    "} // namespace lootgoblin",
    "",
]
out_header.write_text("\n".join(lines), encoding="utf-8")

# Build lookup JSON for server/catalog.js & data_updater.js
kit_list = [info for _, info in rows]
by_norm = {}
for info in kit_list:
    nk = norm_name(info["label"])
    if nk:
        by_norm[nk] = info["hash"]

# Explicit alias for President Russo's Pistol -> Russo's 1922 (0xe60b1c1f)
by_norm[norm_name("President Russo's Pistol")] = "e60b1c1f"
by_norm[norm_name("Russo's Pistol")] = "e60b1c1f"

out_map.parent.mkdir(parents=True, exist_ok=True)
out_map.write_text(
    json.dumps({"kits": kit_list, "byNorm": by_norm}, indent=2, ensure_ascii=False),
    encoding="utf-8",
)

# Also enrich unique_weapons.json on disk with kitHash right away
matched = 0
total_u = 0
if weapons_json.exists():
    wdata = json.loads(weapons_json.read_text(encoding="utf-8"))
    for w in wdata:
        if not w.get("isUnique"):
            continue
        total_u += 1
        nu = norm_name(w.get("name", ""))
        kh = by_norm.get(nu)
        if not kh:
            for k, v in by_norm.items():
                if k and nu and (k in nu or nu in k) and min(len(k), len(nu)) >= 5:
                    kh = v
                    break
        if kh:
            w["kitHash"] = kh
            matched += 1
    weapons_json.write_text(json.dumps(wdata, indent=2, ensure_ascii=False), encoding="utf-8")

print(f"Generated {out_header} ({len(rows)} variant kits) + {out_map}; matched {matched}/{total_u} unique_weapons.json")
