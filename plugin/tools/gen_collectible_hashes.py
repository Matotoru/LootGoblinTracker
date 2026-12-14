import csv
import json
import re
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / "vendor" / "save-garage" / "engine"))

import carddata  # noqa: E402
import collectibles2  # noqa: E402

tsv_path = root / "vendor" / "gta6-hash-database" / "data" / "save" / "collectibles.tsv"
places_path = root / "vendor" / "save-garage" / "ui" / "map" / "places.json"
out_header = root / "plugin" / "cpp" / "collectible_hashes.h"
out_extras = root / "vendor" / "gta6-weapons-data" / "extra_collectibles.json"
out_cards = root / "vendor" / "gta6-weapons-data" / "card_map.json"

TEAM_TO_PLACES = {
    "amhero": "Right Wing: America's Hero",
    "bywrestling": "Backyard Wrestling",
    "clubfutbol": "Vice City Club de Fútbol",
    "corkers": "Los Santos Corkers",
    "delights": "Delights",
    "eduni": "ED Comics Universe",
    "flamingos": "Vice City Flamingos",
    "hooker": "America's Next Top Hooker",
    "joh": "Jack of Hearts",
    "manatees": "Vice City Manatees",
    "n1n": "Nine1Nine",
    "narcos": "Vice City Narcos",
    "panic": "Los Santos Panic",
    "penetrators": "Liberty City Penetrators",
    "pounders": "Los Santos Pounders",
    "ratface": "The Legends of Ratface",
    "swingers": "Liberty City Swingers",
    "wrath": "Liberty City Wrath",
}


def get_at(col, idx):
    if isinstance(col, list):
        return col[idx] if idx < len(col) else ""
    if isinstance(col, dict):
        return col.get(str(idx), "")
    return ""


def norm_base(s: str) -> str:
    s = str(s or "").lower().replace("“", '"').replace("”", '"').replace("’", "'")
    s = re.sub(r"\s*-\s*standard\b", "", s)
    return re.sub(r"[^a-z0-9]+", "", s)


def norm_color_alias(s: str) -> str:
    s = str(s or "").lower().replace("“", '"').replace("”", '"').replace("’", "'")
    s = re.sub(r'"[^"]*"', " ", s)
    s = re.sub(r"\s*-\s*standard\b", "", s)
    s = re.sub(r"\b(deep red|crimson|ruby)\b", "red", s)
    s = re.sub(r"\b(light blue|navy blue|teal|aqua)\b", "blue", s)
    s = re.sub(r"\b(hot pink|magenta)\b", "pink", s)
    s = re.sub(r"\b(emerald|lime green|dark green)\b", "green", s)
    s = re.sub(r"\b(violet)\b", "purple", s)
    return re.sub(r"[^a-z0-9]+", "", s)


def extract_color_token(s: str) -> str:
    m = re.search(
        r"\b(gold|silver|bronze|red|blue|green|purple|pink|orange|yellow|white|black|maroon|teal|standard)\b",
        str(s or "").lower(),
    )
    return m.group(1) if m else ""


def norm_name_only(s: str) -> str:
    s = str(s or "").lower().replace("“", '"').replace("”", '"').replace("’", "'")
    s = re.sub(r'"[^"]*"', " ", s)
    s = re.sub(
        r"\([^)]*\)|-\s*(gold|silver|bronze|red|deep red|blue|light blue|navy blue|green|purple|pink|orange|yellow|white|black|maroon|teal|standard)\b",
        "",
        s,
    )
    return re.sub(r"[^a-z0-9]+", "", s)


# 1. Load places.json cards
places = json.loads(places_path.read_text(encoding="utf-8"))
cards_bucket = places["pts"]["cards"]
coords = cards_bucket.get("p") or []
n_places = len(coords) // 3

places_by_set = {}
for i in range(n_places):
    s_name = get_at(cards_bucket.get("s"), i)
    t_name = get_at(cards_bucket.get("t"), i)
    pid = get_at(cards_bucket.get("id"), i) or f"cards_{i}"
    wx = coords[i * 3]
    wy = coords[i * 3 + 1]
    places_by_set.setdefault(s_name, []).append(
        {
            "idx": i,
            "id": pid,
            "title": t_name,
            "wx": wx,
            "wy": wy,
            "nb": norm_base(t_name),
            "na": norm_color_alias(t_name),
            "nname": norm_name_only(t_name),
            "color": extract_color_token(t_name),
        }
    )

used_place_ids = set()
card_map = {}
matched_cards = 0

for key_h, item_h, team, player, label in carddata.CARDS:
    h8 = f"{int(key_h) & 0xFFFFFFFF:08x}"
    set_name = TEAM_TO_PLACES.get(team, team)
    candidates = places_by_set.get(set_name, [])

    nb = norm_base(label)
    na = norm_color_alias(label)
    nname = norm_name_only(label)
    col = extract_color_token(label)
    player_tok = re.sub(r"[^a-z0-9]+", "", str(player).lower())

    def pick(pred):
        for c in candidates:
            if c["id"] not in used_place_ids and pred(c):
                return c
        for c in candidates:
            if pred(c):
                return c
        return None

    hit = (
        pick(lambda c: c["nb"] == nb)
        or pick(lambda c: c["na"] == na)
        or pick(lambda c: nname and c["nname"] == nname and col and (c["color"] == col or (col == "red" and "red" in c["title"].lower()) or (col == "blue" and c["color"] in ("blue", "teal"))))
        or pick(lambda c: nname and c["nname"] == nname)
        or pick(lambda c: player_tok and len(player_tok) >= 4 and player_tok in c["nb"] and col and col in c["title"].lower())
        or pick(lambda c: player_tok and len(player_tok) >= 4 and player_tok in c["nb"])
    )

    entry = {"hash": h8, "setName": set_name, "label": label, "placeId": "", "wx": None, "wy": None}
    if hit:
        used_place_ids.add(hit["id"])
        entry["placeId"] = hit["id"]
        entry["wx"] = hit["wx"]
        entry["wy"] = hit["wy"]
        matched_cards += 1
    card_map[h8] = entry

out_cards.parent.mkdir(parents=True, exist_ok=True)
out_cards.write_text(
    json.dumps({"cards": card_map}, indent=2, ensure_ascii=False),
    encoding="utf-8",
)

# 2. Load collectibles.tsv + append METEORITES, KENTON_TREASURES, WYMAN_SHELLS_ALL
rows = []
seen = set()
with tsv_path.open("r", encoding="utf-8") as f:
    reader = csv.DictReader(f, delimiter="\t")
    for row in reader:
        if row.get("category") == "basketball hoops":
            continue
        h = (row.get("key_hash") or "").strip().lower()
        if h.startswith("0x"):
            h = h[2:]
        if not re.fullmatch(r"[0-9a-f]{1,8}", h):
            continue
        hv = int(h, 16)
        if hv in seen:
            continue
        seen.add(hv)
        name = (row.get("name") or "").strip()
        h8 = f"{hv:08x}"
        if h8 in card_map and not name:
            name = card_map[h8]["label"]
        rows.append((hv, name))

extra_collectibles = []
for seq, cat, prefix in (
    (collectibles2.METEORITES, "meteorites", "Meteorite"),
    (collectibles2.KENTON_TREASURES, "kenton's treasures", "Kenton's Treasure"),
    (collectibles2.WYMAN_SHELLS_ALL, "wyman's cars", "Wyman's Car Shell"),
):
    for idx, raw_h in enumerate(seq, start=1):
        hv = int(raw_h) & 0xFFFFFFFF
        if hv in seen:
            continue
        seen.add(hv)
        label = f"{prefix} #{idx}"
        rows.append((hv, label))
        extra_collectibles.append({"key_hash": f"0x{hv:08x}", "name": label, "category": cat})

out_extras.write_text(json.dumps(extra_collectibles, indent=2, ensure_ascii=False), encoding="utf-8")

# The save reader supplies labels for these additional live IDs.
sys.path.insert(0, str(root / "server"))
import save_parser_bridge as bridge

for item in bridge.additional_collectibles():
    rows.append((int(item["id"], 16), item["label"]))
for key in json.loads((root / "server" / "unnamed_collectibles.json").read_text()):
    rows.append((int(key, 16), f"Collectible 0x{key}"))
if len({key for key, _ in rows}) != len(rows):
    raise ValueError("Duplicate live collectible ID")

lines = [
    "#pragma once",
    "#include <cstdint>",
    "#include <cstddef>",
    "",
    "namespace lootgoblin {",
    "struct CollectibleHashEntry { uint32_t hash; const char* name; };",
    f"static constexpr CollectibleHashEntry kCollectibleHashes[{len(rows)}] = {{",
]
for hv, nm in rows:
    safe_nm = str(nm or "").replace("\\", "\\\\").replace('"', '\\"')
    lines.append(f'    {{0x{hv:08X}u, "{safe_nm}"}},')
lines += [
    "};",
    f"static constexpr size_t kCollectibleHashCount = {len(rows)};",
    "} // namespace lootgoblin",
    "",
]

out_header.write_text("\n".join(lines), encoding="utf-8")
print(
    f"Generated {out_header} ({len(rows)} hashes), {out_extras} ({len(extra_collectibles)} extra), "
    f"and {out_cards} (matched {matched_cards}/{len(card_map)} cards)"
)
