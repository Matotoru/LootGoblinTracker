import csv
import re
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[2]
save_dir = root / "vendor" / "gta6-hash-database" / "data" / "save"
engine_dir = root / "vendor" / "save-garage" / "engine"
if str(engine_dir) not in sys.path:
    sys.path.insert(0, str(engine_dir))

import activities  # noqa: E402
import challenges  # noqa: E402
import compendium  # noqa: E402
import completiondata  # noqa: E402
import fog  # noqa: E402
import fogdata  # noqa: E402

out_path = root / "plugin" / "cpp" / "progress_hashes.h"


def joaat(text: str) -> int:
    h = 0
    for b in text.lower().encode("ascii", errors="ignore"):
        h = (h + b) & 0xFFFFFFFF
        h = (h + ((h << 10) & 0xFFFFFFFF)) & 0xFFFFFFFF
        h ^= h >> 6
    h = (h + ((h << 3) & 0xFFFFFFFF)) & 0xFFFFFFFF
    h ^= h >> 11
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
vehicles = load_hashes("vehicle_compendium.tsv", "compendium_key", ["model", "game_name"])
# Prefer the confirmed gameName keys for models whose compendium key differs.
known_models = {name for _, _, name in vehicles}
known_keys = {key for key, _, _ in vehicles}
for entry in compendium.CANDIDATES[compendium.T_VEHICLES]:
    model = entry.get("name")
    if model and model not in known_models and entry["hash"] not in known_keys:
        vehicles.append((entry["hash"], joaat(f"{model}_base_spec"), model))
        known_models.add(model)
        known_keys.add(entry["hash"])

stunts = list(completiondata.STUNT_JUMPS) + list(completiondata.BASE_JUMPS) + list(completiondata.BRIDGES_AND_KNIFE_FLIGHTS)
hoops = [joaat(f"basketballhoop{i}") for i in range(100)]
meditations = list(activities.SPOTS)
regions = []
for n in fogdata.NAMED:
    slug = n[len("region_") :] if n.startswith("region_") else n
    label = fog.PLACE.get(slug, slug).replace("\\", "\\\\").replace('"', '\\"')
    regions.append((joaat(n), slug, label))

ST = joaat("story000")
checklist_specs = [
    ("optionaltasks", joaat("sidetaskscompleted"), 0, ST),
    ("gangs", joaat("ganglocationscleared"), joaat("allgangs"), ST),
    ("bankjobs", 0x85209C63, joaat("bankrobbery"), ST),
    ("paydayloans", 0x85209C63, joaat("paydayloanrobbery"), ST),
    ("smashngrabs", 0x85209C63, joaat("smashngrabsrobbery"), ST),
    ("stickups", 0x85209C63, joaat("holdupsrobbery"), ST),
    ("narcotics", joaat("lifetimemoneyearned"), joaat("solddrugs"), ST),
    ("jewelry", joaat("lifetimemoneyearned"), joaat("soldjewelry"), ST),
    ("markedbills", joaat("lifetimemoneyearned"), joaat("soldcash"), ST),
    ("vaults", joaat("robbedvaultsunique"), 0, ST),
    ("vehiclesfenced", joaat("lifetimemoneyearned"), joaat("soldvehicles"), ST),
    ("kenton", joaat("numcollected"), joaat("collectiblesetscompleted"), ST),
    ("cardsets", joaat("numcollected"), joaat("sportcardsetscompleted"), ST),
    ("meditation", joaat("uniquemeditations"), 0, ST),
    ("races", joaat("uniqueraceswon"), 0, ST),
    ("racechallenges", joaat("numgoldmedals"), joaat("racechallenges"), ST),
    ("shootingranges", joaat("shootingrangegoldmedals"), 0, ST),
    ("videogames", 0x40AF8ECA, 0, joaat("arcadegameany")),
    ("pool", joaat("opponentsdefeated"), joaat("pool"), ST),
    ("minigolf", joaat("golfcoursescompleted"), 0, ST),
    ("hoops", joaat("hoopscored"), joaat("basketballhoopalllocations"), ST),
    ("drones", joaat("droneracesroutescompleted"), 0, ST),
    ("stunts", joaat("uniquestuntscompleted"), joaat("totalstunts"), ST),
    ("challenges", joaat("challengescompleted"), 0, ST),
    ("bret", 0xA49F352B, 0, ST),
    ("vehicles", joaat("studied"), 0x2B12592F, ST),
    ("weapons", joaat("studied"), 0x8DC8C123, ST),
    ("animals", joaat("studied"), joaat("animals"), ST),
]

challenge_specs = [
    (f"challenge_{key}", challenges.B_COUNTER, sid, ST)
    for sid, key, _lbl in challenges.CATEGORIES
]

lines = [
    "#pragma once",
    "#include <cstdint>",
    "#include <cstddef>",
    "",
    "namespace lootgoblin {",
    "struct ProgressHashEntry { uint32_t hash; const char* name; };",
    "struct VehicleProgressEntry { uint32_t hash; uint32_t spec_hash; const char* name; };",
    "struct RegionHashEntry { uint32_t hash; const char* slug; const char* name; };",
    "struct ChecklistStatSpec { const char* key; uint32_t base; uint32_t qual; uint32_t owner; };",
    "",
    f"inline constexpr uint32_t kStatBaseCompletionState = 0x{joaat('completionstate'):08X}u;",
    f"inline constexpr uint32_t kStatBaseHoopScored = 0x{joaat('hoopscored'):08X}u;",
    "inline constexpr uint32_t kStatBaseMeditation = 0xA74BEE3Du;",
    "inline constexpr uint32_t kStatBaseRegionVisited = 0x0F4A0603u;",
    "inline constexpr uint32_t kStatBaseGangSlotTaken = 0x0E3A164Eu;",
    "inline constexpr uint32_t kStatBaseGangSlotItem = 0x6112A557u;",
    "inline constexpr uint32_t kGangSlotQuals[4] = {0x1A4B1E08u, 0x28C1BAF5u, 0x76FB5767u, 0x8544F3FAu};",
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
    "",
    f"static constexpr uint32_t kStuntHashes[{len(stunts)}] = {{",
]
for i in range(0, len(stunts), 8):
    chunk = ", ".join(f"0x{h:08X}u" for h in stunts[i : i + 8])
    lines.append(f"    {chunk},")
lines += [
    "};",
    f"static constexpr size_t kStuntHashCount = {len(stunts)};",
    "",
    f"static constexpr uint32_t kHoopHashes[{len(hoops)}] = {{",
]
for i in range(0, len(hoops), 8):
    chunk = ", ".join(f"0x{h:08X}u" for h in hoops[i : i + 8])
    lines.append(f"    {chunk},")
lines += [
    "};",
    f"static constexpr size_t kHoopHashCount = {len(hoops)};",
    "",
    f"static constexpr uint32_t kMeditationHashes[{len(meditations)}] = {{",
]
for i in range(0, len(meditations), 6):
    chunk = ", ".join(f"0x{h:08X}u" for h in meditations[i : i + 6])
    lines.append(f"    {chunk},")
lines += [
    "};",
    f"static constexpr size_t kMeditationHashCount = {len(meditations)};",
    "",
    f"static constexpr RegionHashEntry kRegionHashes[{len(regions)}] = {{",
]
for hv, slug, nm in regions:
    lines.append(f'    {{0x{hv:08X}u, "{slug}", "{nm}"}},')
lines += [
    "};",
    f"static constexpr size_t kRegionHashCount = {len(regions)};",
    "",
    f"static constexpr ChecklistStatSpec kChecklistStatSpecs[{len(checklist_specs)}] = {{",
]
for key, base, qual, owner in checklist_specs:
    lines.append(f'    {{"{key}", 0x{base:08X}u, 0x{qual:08X}u, 0x{owner:08X}u}},')
lines += [
    "};",
    f"static constexpr size_t kChecklistStatSpecCount = {len(checklist_specs)};",
    "",
    f"static constexpr ChecklistStatSpec kChallengeCategorySpecs[{len(challenge_specs)}] = {{",
]
for key, base, qual, owner in challenge_specs:
    lines.append(f'    {{"{key}", 0x{base:08X}u, 0x{qual:08X}u, 0x{owner:08X}u}},')
lines += [
    "};",
    f"static constexpr size_t kChallengeCategorySpecCount = {len(challenge_specs)};",
    "} // namespace lootgoblin",
    "",
]

out_path.write_text("\n".join(lines), encoding="utf-8")
print(
    f"Generated {out_path}: gangs={len(gangs)}, robberies={len(robberies)}, "
    f"vehicles={len(vehicles)}, stunts={len(stunts)}, hoops={len(hoops)}, "
    f"meditations={len(meditations)}, regions={len(regions)}, checklist={len(checklist_specs)}, challenges={len(challenge_specs)}"
)
