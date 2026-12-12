import csv
import re
from pathlib import Path

root = Path(__file__).resolve().parents[2]
save_dir = root / "vendor" / "gta6-hash-database" / "data" / "save"
out_path = root / "plugin" / "cpp" / "progress_hashes.h"


def joaat(text: str) -> int:
    h = 0
    for b in text.lower().encode("ascii", errors="ignore"):
        h = (h + b) & 0xFFFFFFFF
        h = (h + ((h << 10) & 0xFFFFFFFF)) & 0xFFFFFFFF
        h ^= (h >> 6)
    h = (h + ((h << 3) & 0xFFFFFFFF)) & 0xFFFFFFFF
    h ^= (h >> 11)
    h = (h + ((h << 15) & 0xFFFFFFFF)) & 0xFFFFFFFF
    return h


def load_hashes(filename, hash_col, name_cols):
    rows = []
    seen = set()
    p = save_dir / filename
    if not p.exists():
        return rows
    with p.open("r", encoding="utf-8") as f:
        for row in csv.DictReader(f, delimiter="\t"):
            h = (row.get(hash_col) or "").strip().lower()
            if h.startswith("0x"):
                h = h[2:]
            if not re.fullmatch(r"[0-9a-f]{1,8}", h):
                continue
            hv = int(h, 16)
            if hv in seen:
                continue
            seen.add(hv)
            nm = ""
            for col in name_cols:
                val = (row.get(col) or "").strip()
                if val:
                    nm = val
                    break
            nm = (nm or h).replace("\\", "\\\\").replace('"', '\\"')
            model = (row.get("model") or "").strip().lower()
            spec_hash = joaat(f"{model}_base_spec") if model else hv
            rows.append((hv, spec_hash, nm))
    return rows


gangs = load_hashes("gang_operations.tsv", "owner_hash", ["map_name", "owner"])
robberies = load_hashes("robbery_locations.tsv", "id", ["label", "name"])
vehicles = load_hashes("vehicle_compendium.tsv", "compendium_key", ["game_name", "model"])

lines = [
    "#pragma once",
    "#include <cstdint>",
    "#include <cstddef>",
    "",
    "namespace lootgoblin {",
    "struct ProgressHashEntry { uint32_t hash; const char* name; };",
    "struct VehicleProgressEntry { uint32_t hash; uint32_t spec_hash; const char* name; };",
    "",
    f"static constexpr ProgressHashEntry kGangOpHashes[{len(gangs)}] = {{",
]
for hv, _, nm in gangs:
    lines.append(f'    {{0x{hv:08X}u, "{nm}"}},')
lines += [
    "};",
    f"static constexpr size_t kGangOpHashCount = {len(gangs)};",
    "",
    f"static constexpr ProgressHashEntry kRobberyHashes[{len(robberies)}] = {{",
]
for hv, _, nm in robberies:
    lines.append(f'    {{0x{hv:08X}u, "{nm}"}},')
lines += [
    "};",
    f"static constexpr size_t kRobberyHashCount = {len(robberies)};",
    "",
    f"static constexpr VehicleProgressEntry kVehicleHashes[{len(vehicles)}] = {{",
]
for hv, spec_hv, nm in vehicles:
    lines.append(f'    {{0x{hv:08X}u, 0x{spec_hv:08X}u, "{nm}"}},')
lines += [
    "};",
    f"static constexpr size_t kVehicleHashCount = {len(vehicles)};",
    "} // namespace lootgoblin",
    "",
]

out_path.write_text("\n".join(lines), encoding="utf-8")
print(f"Generated {out_path}: gangs={len(gangs)}, robberies={len(robberies)}, vehicles={len(vehicles)}")
