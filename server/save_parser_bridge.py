#!/usr/bin/env python3
"""
Read-only bridge between the Node.js tracker server and vendor/save-garage.
Accepts a path to a temporary copy of a GTA VI save blob (ASAV container or
plaintext JSAV JSON) and outputs structured progress JSON on stdout.

Never modifies any input files.
"""

import argparse
import csv
import json
import math
import os
import sys
import re
import struct
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
SAVE_GARAGE_ENGINE = REPO_ROOT / "vendor" / "save-garage" / "engine"
# Embedded Python ships with a ._pth file and does not add the script directory.
if str(Path(__file__).resolve().parent) not in sys.path:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
if str(SAVE_GARAGE_ENGINE) not in sys.path:
    sys.path.insert(0, str(SAVE_GARAGE_ENGINE))

import xboxsave  # noqa: E402

# Reviewed Kenton and playlist-specific keys belong to UniqueCollectibles.
# Generic Infinite/count-only evidence is not proof of these exact items.
KENTON_SAVE_KEYS = frozenset(r["hashes"][0] for r in json.loads(
    Path(__file__).with_name("reviewed_kenton_links.json").read_text(encoding="utf-8"))["rows"])
PLAYLIST_GROUPS = {
    "sniper": frozenset(("6b0a8203", "7d35264c", "6b7782d1", "e04d6c7b")),
    "vault": frozenset(("03b2ce68", "0e91e426", "9d1f8143")),
}
PLAYLIST_SAVE_KEYS = frozenset().union(*PLAYLIST_GROUPS.values())
FLAMINGO_METEORITE_SAVE_ROWS = json.loads(Path(__file__).with_name(
    "reviewed_flamingo_meteorite_links.json").read_text(encoding="utf-8"))["rows"]
FLAMINGO_SAVE_KEYS = frozenset(r["hashes"][0] for r in FLAMINGO_METEORITE_SAVE_ROWS if r["category"] == "flamingos")
METEORITE_SAVE_KEYS = frozenset(r["hashes"][0] for r in FLAMINGO_METEORITE_SAVE_ROWS if r["category"] == "meteorites")


WATCH_SUPPLEMENT_SAVE_KEYS = frozenset(r["hashes"][0] for r in json.loads(
    Path(__file__).with_name("reviewed_watch_supplement.json").read_text(encoding="utf-8"))["rows"])


CARD_SAVE_KEYS = frozenset(r["hashes"][0] for r in json.loads(
    Path(__file__).with_name("reviewed_card_links.json").read_text(encoding="utf-8"))["rows"])


def reviewed_collectible_state(key, table, state, found_count, turned_count=None):
    """None: generic family; bool: strictly typed family-specific collectible proof."""
    if key in CARD_SAVE_KEYS:
        return (table == "I" and type(state) is int and
                type(found_count) is int and type(turned_count) is int and
                0 < found_count <= 0xffffffff and 0 <= turned_count <= found_count and
                ((state == 5 and turned_count == 0) or (state == 7 and turned_count > 0)))
    if key in KENTON_SAVE_KEYS:
        return table == "U" and type(state) is int and state in (5, 7)
    if key in PLAYLIST_SAVE_KEYS or key in FLAMINGO_SAVE_KEYS or key in WATCH_SUPPLEMENT_SAVE_KEYS:
        return table == "U" and type(state) is int and state == 5
    if key in METEORITE_SAVE_KEYS:
        return (table == "I" and type(state) is int and state == 5 and
                type(found_count) is int and found_count > 0)
    return None

def playlist_groups_from_unique(states):
    # Issue #780: only the 4 Sniper poster flags together, or the 3 Vault
    # records (one scan), are one playlist each. Require all exact rows from
    # the SAME indexed save; zero represents an explicit incomplete group.
    return {group: int(all(states[key] == 5 for key in keys)) for group,keys in PLAYLIST_GROUPS.items()
            if all(key in states and type(states[key]) is int and states[key] in (0, 5) for key in keys)}


# Verified unique wardrobe pickup hashes from itemcatalog / garmentnames.
# Excludes shop-buyable items (e.g. Mud Club stall glasses) to prevent false positives.
CLOTHING_PICKUP_GARMENTS = {
    "clothing-pickups-9077": ("4acc38ee", "e9b982d4"),  # Donnie's Aviators
    "clothing-pickups-9079": ("830d28e0", "86ccfc2a"),  # Bucket Hat (Taupe Snakeskin)
    "clothing-pickups-003": ("2cdfa0d6", "aac15cf0"),   # Donnie's Cap (Pig Pen)
    "clothing-pickups-004": ("59296f7a", "915e4334"),   # Raul's Sunglasses
    "clothing-pickups-006": ("78b5145f", "8c5f3bb3"),   # Half Respirator
    "clothing-pickups-009": ("4746ac23", "a5897208"),   # Surgical Mask
    "clothing-pickups-013": ("126abf6c",),              # Dino Golf Cap
    "clothing-pickups-018": ("247b4d11", "c3a45326"),   # Final Chapter Biker Helmet
    "clothing-pickups-029": ("aee56e48",),              # Big Bucks Cap
    "clothing-pickups-035": ("0ce0dd79", "3cc001cb"),   # Hollow Earth Cap
    "clothing-pickups-041": ("8a5fff5a",),              # Cone Castle Cap
    "clothing-pickups-042": ("a1d686e0",),              # Tuff Baseball Cap
    "clothing-pickups-043": ("58cce181",),              # Luchador Mask
    "clothing-pickups-044": ("7c847a2b",),              # US Flag Aviators
    "clothing-pickups-045": ("70e89f9d",),              # Verdant Shades
    "clothing-pickups-048": ("2520b057", "45347fa0"),   # Circles of Hell Top
    "clothing-pickups-054": ("0f7232ca", "8f74e088"),   # Cone Castle T-Shirt
    "clothing-pickups-055": ("cc433bbf", "e9924207"),   # Lézard Bucket Hat
    "clothing-pickups-070": ("11802d37", "e1efadac"),   # Cherry Popper T-Shirt
}


def norm_hash(val):
    if isinstance(val, int):
        return f"{val & 0xFFFFFFFF:08x}"
    if isinstance(val, str):
        s = val.strip().lower()
        if s.startswith("0x"):
            s = s[2:]
        if s and len(s) <= 8:
            try:
                int(s, 16)
                return s.zfill(8)
            except ValueError:
                return None
    return None


def standout_presets():
    """Join compendium and garage preset IDs. A base model never proves a variant."""
    import standout

    presets = {}
    aliases = {}
    table = REPO_ROOT / "vendor/gta6-native-db/names/vehicle_presets.tsv"
    rows = []
    if table.is_file():
        with table.open(encoding="utf-8-sig") as src:
            rows = list(csv.DictReader(src, delimiter="\t"))
    plain = {r["name"]: norm_hash(r["joaat"]) for r in rows}
    for row in rows:
        key = plain.get(row["name"].removeprefix("vehiclepreset_"))
        if key and row["display"]:
            presets[key] = row["display"].replace(chr(0xfffd), "'")
            aliases[norm_hash(row["joaat"])] = key
    for (_, preset), recipe in {**standout.RECIPES, **standout.GAME, **standout.CALLED}.items():
        key = norm_hash(preset)
        presets.setdefault(key, recipe["name"].replace(chr(0xfffd), "'"))
        aliases[key] = key

    # The native database spells this same garage preset "reset1" instead of "preset1".
    if presets.get("d46930c2") == presets.get("f7f4b8ee") == "Independence Boomazoom":
        del presets["d46930c2"]
        aliases["d46930c2"] = aliases["044a4c13"] = "f7f4b8ee"
    # ScriptHook VI, build 1794606036, names/vehicle_presets.tsv. The extra
    # pairs map joaat(vehiclepreset_<name>) to joaat(<name>). Keep garage
    # recipes only when there is also a named compendium key.
    extra = json.loads(Path(__file__).with_name("standout_keys.json").read_text(encoding="utf-8"))
    aliases.update(extra)
    # The two PROJECTCARS keys have no text labels in the native DB.
    presets.update({"312a6ab5": "Born Free Deviant", "59445280": "Revival Kit Car"})
    enrolled = {key for alias, key in aliases.items() if alias != key}
    presets = {key: name for key, name in presets.items() if key in enrolled}
    aliases = {alias: key for alias, key in aliases.items() if key in presets}
    aliases.update({key: key for key in presets})
    return presets, aliases


def collection_pictures():
    """Only use local Save Garage art. A base render is not a preset photo."""
    import featurelib
    import standout

    art = REPO_ROOT / "vendor/save-garage/ui/art"
    manifest = art / "pictures.js"
    if not manifest.is_file():
        return {}, {}
    data = json.loads(manifest.read_text(encoding="utf-8").split("window.SG_ART = ", 1)[1].strip().rstrip(";"))
    weapons = {norm_hash(featurelib.joaat(k)): "weapons/" + v[1] for k, v in data["weapons"].items()}
    cars = data["vehicles"]
    by_model = {featurelib.joaat(k): v[1] for k, v in cars.items()}
    photos = {}
    for model, preset in {**standout.RECIPES, **standout.GAME, **standout.CALLED}:
        # Both left- and right-facing captures depict the exact preset.
        photo = f"{model:08x}-{preset:08x}.webp"
        if (art / "standouts" / photo).is_file():
            photos[norm_hash(preset)] = "standouts/" + photo
        elif model in by_model:
            photos[norm_hash(preset)] = "vehicles/" + by_model[model]
    table = REPO_ROOT / "vendor/gta6-native-db/names/vehicle_presets.tsv"
    if table.is_file():
        with table.open(encoding="utf-8-sig") as src:
            for row in csv.DictReader(src, delimiter="\t"):
                model = row["name"].split("_")[0]
                if model in cars:
                    photos.setdefault(norm_hash(row["joaat"]), "vehicles/" + cars[model][1])
    return photos, weapons


def standout_catalog(photos=None):
    import featurelib
    import standout
    import vehicles_compendium as vc

    presets, aliases = standout_presets()
    models = {featurelib.joaat(model): page[0] for model, page in vc.PAGE_OF.items()}
    models.update({featurelib.joaat("polmav"): "Aircraft", featurelib.joaat("sandking"): "Off-Road Vehicles"})
    classes = {norm_hash(key): models[model] for model, key in
               {**standout.RECIPES, **standout.GAME, **standout.CALLED} if model in models}
    table = REPO_ROOT / "vendor/gta6-native-db/names/vehicle_presets.tsv"
    if table.is_file():
        with table.open(encoding="utf-8-sig") as src:
            for row in csv.DictReader(src, delimiter="\t"):
                model = row["name"].split("_")[0]
                if model in vc.PAGE_OF:
                    classes.setdefault(norm_hash(row["joaat"]), vc.PAGE_OF[model][0])

    def title(name):
        return " ".join(name.casefold().replace(chr(8217), "'").split())

    labels = {}
    for key, name in presets.items():
        labels.setdefault(title(name), []).append(key)
    # Explicit map titles only. A model or nearby location alone is ambiguous.
    map_titles = {
        "pfister growler (vanessa's)": "vanessa's growler",
        "invetero coquette classic (raul's)": "raul's coquette classic",
        "peacock sovereign (motorcycle)": "peacock sovereign",
        "tormentor street blazer (atv)": "tormentor street blazer",
        "karin cheshire rebel (barn find)": "cheshire rebel",
        "nagasaki hung carbos rs": "hung carbon rs",
        "benefactor nightlight schafer": "nightlight schafter",
        "squalo street art": "street art squalo",
        "imponte ruiner turbo": "turbo ruiner",
        "mer-can outlaw love buggy": "love buggy outlaw",
        "driveshaft legends: marshall": "driveshaft marshall",
        # Sound4Sound Double-T and the police pursuit Bison in the map descriptions.
        "dinka crushed velvet double-t": "double t",
        "bravado bison 1800": "alpha bison",
        "annis elegy (drift)": "drifter elegy",
        "vapid wyman's '67 dominator buggy": "vapid dominator buggy",
        # Matched by both vehicle and named GTAVIMap v-unique spawn.
        "pegassi tempesta (gold)": "gold rush tempesta",
        "pink gallivanter baller ii": "pink sunset baller",
        "maibatsu manchez (pink/blue)": "pacific manchez",
        "bf '77 bandito (stars and stripes)": "beer buggy bandito",
        "declasse '86 rancher (stars and stripes)": "mud crasher rancher",
    }
    # Reviewed mission-stage placements are distinct from permanent spawns.
    details = json.loads(Path(__file__).with_name("standout_details.json").read_text(encoding="utf-8"))
    mission_only = {key for key, spec in details.items() if spec.get("missionPin")}
    locations = {key: [] for key in presets}
    pois = REPO_ROOT / "vendor/gta6-weapons-data/extra_pois.json"
    for point in json.loads(pois.read_text(encoding="utf-8-sig")):
        if point.get("subcat") != "standouts":
            continue
        name = title(point["name"]).replace('"', '')
        name = map_titles.get(name, name)
        matches = [k for label, keys in labels.items() if name == label or name.endswith(" " + label) for k in keys]
        if len(matches) == 1 and matches[0] not in mission_only:
            locations[matches[0]].append(point["id"])
    # Prefer the named variant over a generic map caption on the first pin.
    locations.get("6a3806d9", []).sort(key=lambda loc: loc == "standout-vehicle-089")
    # Two distinct named spawns not covered by the map dataset. Use stable
    # place IDs, never the order of the coordinates in the file.
    supplemental = {}
    extra_standout_spawns = {
        "vehicle-spawn-268": ("149b25ef", "Buckingham Lacewing Maverick", "Aircraft"),
        "vehicle-spawn-167": ("fd3e679d", "Dinka Donk Verus", "Bikes"),
    }
    for point in json.loads(pois.read_text(encoding="utf-8-sig")):
        if point.get("subcat") != "vehicle-spawns":
            continue
        spec_entry = extra_standout_spawns.get(point.get("id"))
        if not spec_entry:
            continue
        key, label, vcls = spec_entry
        pid = "unique-" + point["id"]
        if key in presets and pid not in locations[key]:
            locations[key].append(pid)
            supplemental[key] = {
                "id": pid,
                "name": label,
                "wx": point["wx"],
                "wy": point["wy"],
                "vehicleClass": vcls,
                "section": "VEHICLES",
                "subcat": "standouts",
            }
    source = REPO_ROOT / "vendor/save-garage/ui/map/places-vehicles.json"
    if source.is_file():
        group = json.loads(source.read_text(encoding="utf-8"))["pts"]["v-unique"]
        extra_classes = {"psegp9": "Bikes", "1x4l6aw": "SUVs"}
        for i, place in enumerate(group["id"]):
            if place not in extra_classes:
                continue
            label = group["s"].get(str(i), "")
            matches = labels.get(title(label), [])
            if len(matches) != 1:
                continue
            key = matches[0]
            x, y, z = group["p"][3*i:3*i+3]
            pid = "unique-" + place
            locations[key].append(pid)
            supplemental[key] = {"id": pid, "name": label, "wx": x, "wy": y, "wz": z,
                                 "vehicleClass": extra_classes[place], "section": "VEHICLES", "subcat": "standouts"}
    # Public vehicle specs and additional map positions from gta6map.io/vehicle.
    # Join only to existing compendium IDs. A website entry is not an unlock.
    images = dict(photos or {})
    for key, spec in details.items():
        if key not in presets:
            continue
        image = "studio/" + spec["slug"] + ".webp"
        if (REPO_ROOT / "runtime/gallery" / image).is_file():
            images[key] = image
        spawn = spec.pop("spawn", None)
        mission = spec.get("missionPin")
        if mission:
            # The VehicleStore transform is a mission-stage coordinate, not
            # a perpetual free-roam spawn or evidence of preset ownership.
            assert not spawn and not locations[key]
            assert mission["id"] == "standout-mission-" + key
            assert all(math.isfinite(mission[k]) for k in ("wx", "wy", "wz"))
            locations[key].append(mission["id"])
            supplemental[key] = {"id": mission["id"], "wx": mission["wx"], "wy": mission["wy"], "wz": mission["wz"],
                                 "name": "Mission only: " + spec["name"], "region": mission["region"],
                                 "desc": mission["hint"][1], "missionOnly": True, "mission": mission["mission"],
                                 "vehicleClass": classes[key], "section": "VEHICLES", "subcat": "standouts"}
        elif spawn:
            locations[key].append(spawn["id"])
            supplemental[key] = {**spawn, "name": spec["name"], "vehicleClass": classes[key],
                                 "section": "VEHICLES", "subcat": "standouts"}
    return [{"id": key, "label": name, "locations": locations[key], "extraPin": supplemental.get(key),
             "vehicleClass": classes.get(key),
             "aliases": [alias for alias, target in aliases.items() if target == key and alias != key],
             "image": images.get(key), "details": details.get(key)} for key, name in presets.items()]


def additional_collectibles():
    import collectibles2 as coll

    rows = []
    for group, keys in [("Scan targets", coll.SCAN146), ("Ocio doubloons", coll.DOUBLOONS_OCIO),
                        ("Unidentified reading material", coll.MAGAZINE_UNNAMED.values())]:
        for index, key in enumerate(keys, 1):
            label = "Underwater discovery" if key in coll.UNDERWATER_KNOWN else group
            rows.append({"id": norm_hash(key), "group": group, "label": f"{label} #{index}"})
    return rows


def format_collection(lists, presets, aliases):
    """Report discoveries separately from ownership and completion thresholds."""
    import compendium as comp
    groups = {comp.T_PEOPLE: "people", **{v: k for k, v in comp.GROUPS.items()}, comp.T_EQUIPMENT: "equipment"}
    result = {}
    for kind, group in groups.items():
        labels = {c["hash"]: c["label"] or c["name"] for c in comp.CANDIDATES.get(kind, [])}
        found = {}
        for key, flag in lists.get(kind, []):
            if not flag & 1:
                continue
            item_id = norm_hash(key)
            variant = presets.get(aliases.get(item_id)) if group == "vehicles" else None
            label = variant or labels.get(key) or comp._labels(key)
            found[item_id] = {"id": item_id, "label": label or f"0x{item_id}"}
        result[group] = list(found.values())
    return result


def owned_variant_ids(save):
    import weaponunlocks
    kits = set(weaponunlocks.owned(save)) & weaponunlocks.VARIANT_KITS
    # This additional stat qualifier is absent from the bundled variant list.
    if 0x6267136C not in weaponunlocks.VARIANT_KITS:
        try:
            guns = weaponunlocks.guns
            _, inventories = guns._inventories(save.text(weaponunlocks.money.SEC_INV))
            for who, _, index in guns.CHARACTERS:
                rows = guns._view(inventories[index], who)["rows"]
                if any(row["item"] == 0x6267136C for row in rows):
                    kits.add(0x6267136C)
                    break
        except (weaponunlocks.fl.FeatureError, weaponunlocks.money.SaveError, ValueError, KeyError, TypeError, IndexError):
            pass
    return {norm_hash(key) for key in kits}


def story_catalog():
    # Chapter order from the local story flow. IDs are completion records, not flow nodes.
    return json.loads(Path(__file__).with_name("story_missions.json").read_text(encoding="utf-8"))


def read_story(raw):
    import tasks
    return story_progress(tasks.records(tasks.fl.Save(raw)))


def story_progress(records):
    # A title may have several parts or mutually exclusive variants. Keep the
    # actual records and let the game supply the percentage independently.
    import tasks
    completed = {norm_hash(h) for h, kind in records if kind in (1, 3)}
    completed.discard(None)
    rows = []
    for mission in story_catalog():
        matches = [h for h in mission["ids"] if h in completed]
        if matches:
            rows.append({**mission, "ids": matches})
            completed.difference_update(matches)
    if completed:
        titles = tasks._titles()
        for h in sorted(completed):
            rows.append({"title": titles.get(int(h, 16)) or "0x" + h, "ids": [h], "chapter": 0})
    return rows


def add_mural_progress(extended_progress, jsav_bytes):
    murals_done = False
    murals_clue_ids = {0x162FD921, 0xE44A767B, 0x60116E03, 0x3CFDA7DC, 0x87CFBD83}
    matched_mural_clues = set()
    try:
        import socialposts

        sp_res = socialposts.read(jsav_bytes)
        for ev in (sp_res.get("events") or []) if isinstance(sp_res, dict) else []:
            if isinstance(ev, dict) and ev.get("key") == "collab1010" and ev.get("state") == "done":
                murals_done = True
                break
        try:
            import featurelib as fl
            sp_save = fl.Save(jsav_bytes)
            sp_text = sp_save.text(socialposts.SEC)
            _, sp_els = socialposts._posts(sp_text)
            for span in sp_els:
                pid = socialposts._post_id(sp_text, span)
                if pid in murals_clue_ids:
                    matched_mural_clues.add(pid)
        except Exception:
            pass
    except Exception:
        pass
    extended_progress["muralsFoundCount"] = len(matched_mural_clues)
    extended_progress["murals1010Completed"] = bool(murals_done)


def saved_containers(document):
    """Read persisted object records, never infer a pickup from the player's position."""
    models = {"0x1beed6bac0323ac3": "yellow-loot-boxes", "0x30c4edff75b22870": "scoops"}
    # These models can occur in multiple categories. Require a reviewed site
    # and its world height before passing an object to the spatial matcher.
    stash_models = set()
    sites = {}
    placements = json.loads(Path(__file__).with_name("world_placements.json").read_text(encoding="utf-8"))
    for pin_id, record in placements.items():
        category = record[0]
        for px, py, pz, key, name in [record[3:8], *record[8:]]:
            if name.startswith(("prop_am_rob_lockbox_", "prop_am_com_drugs_", "prop_am_com_cash_envelope_", "prop_am_wallet_")):
                if category == "hidden-packages" and name.startswith("prop_am_com_drugs_"):
                    stash_models.add(int(key, 16))
                sites.setdefault(int(key, 16), []).append((pin_id, category, px, py, pz))
    sites.setdefault(0xdd67b85d5b973470, []).append(
        ("yellow-loot-box-859", "yellow-loot-boxes", -1255.487427, 14.226587, 2.301996))
    rows = document
    for key in ("$0x7a47cb05", "$0x5399d3f4", "$0x1abb83d2"):
        if not isinstance(rows, dict):
            return None
        rows = rows.get(key)
    if not isinstance(rows, list):
        return None
    result = []
    seen = set()
    for row in rows[:4096]:
        if not isinstance(row, dict):
            continue
        model, pos = row.get("$0x00e97e62"), row.get("$0x0c928991")
        if not isinstance(model, dict) or not isinstance(pos, dict):
            continue
        kind = models.get(str(model.get("$data")).lower())
        x, y = pos.get("$x"), pos.get("$y")
        site_id = None
        if not kind:
            value = str(model.get("$data"))
            if not re.fullmatch(r"0[xX][0-9a-fA-F]{1,16}", value):
                continue
            candidates = sites.get(int(value, 16))
            z = pos.get("$z")
            if not candidates or not all(type(v) in (float, int) and -32768 < v < 32768 for v in (x, y, z)):
                continue
            matches = {(pid, cat) for pid, cat, px, py, pz in candidates
                       if math.dist((px, py, pz), (x, y, z)) <= 1}
            if not matches and int(value, 16) in stash_models:
                # A known location on the wrong floor is not a new guide site.
                if any(math.hypot(px - x, py - y) <= 1 for _, _, px, py, _ in candidates):
                    continue
                identity = (int(value, 16), x, y, z)
                if identity not in seen:
                    seen.add(identity)
                    result.append({"subcat": "hidden-packages", "x": x, "y": y, "z": z,
                                   "observationOnly": True, "model": identity[0] & 0xFFFFFFFF})
                continue
            if len(matches) != 1:
                continue
            site_id, kind = matches.pop()
        if kind and all(type(n) in (int, float) and -32768 < n < 32768 and math.isfinite(n) for n in (x, y)):
            z = pos.get("$z")
            if type(z) not in (int, float) or not -32768 < z < 32768 or not math.isfinite(z):
                z = None
            if (kind, x, y, z) not in seen:
                seen.add((kind, x, y, z))
                result.append({"subcat": kind, "x": x, "y": y, "z": z})
                if site_id:
                    result[-1]["siteId"] = site_id
    return result


# Exact per-bottle typed stats from discoverables constructors and terminal events.
BOTTLE_KEYS = frozenset((0x04845f87, 0xa506a081, 0xb6c94406, 0x61e99a44, 0x74533f17, 0x8370dd52))
BOTTLE_HASHES = frozenset(f"{k:08x}" for k in BOTTLE_KEYS)


def activity_flags(stats, base_hash, qualifiers, family, successes=(1, 3)):
    """Read story-owned, per-instance records without last-row-wins ambiguity."""
    import featurelib as fl
    bases, owners, quals = (stats.tables[k] for k in ("base", "owner", "qual"))
    story = fl.joaat("story000")
    seen, decisions = set(), {}
    for group in stats.groups.values():
        for b, o, q, val in zip(*(group[k] for k in ("base", "owner", "qual", "value")), strict=True):
            if not (0 <= b < len(bases) and bases[b] == base_hash and
                    0 <= o < len(owners) and owners[o] == story and 0 <= q < len(quals)):
                continue
            h = quals[q]
            if h not in qualifiers:
                continue
            if h in seen:
                decisions.pop(h, None)
                continue
            seen.add(h)
            if family in ("meditations", "bottles"):
                if group["type"] == "bool" and type(val) is bool:
                    decisions[h] = val
            elif family == "raceTrials":
                if group["type"] == "u8" and type(val) is int and 0 <= val <= 4:
                    decisions[h] = val in (2, 3, 4)
            elif group["type"] in ("int32", "u8") and type(val) is int and val in (0, *successes):
                decisions[h] = val in successes
    return decisions


def verified_card_set_count(stats):
    """Game-owned historical complete-set aggregate, not a count of physical pins."""
    import featurelib as fl
    base, owner, qual = (stats.tables[k] for k in ("base", "owner", "qual"))
    target = (fl.joaat("numcollected"), fl.joaat("story000"), 0x3207163f)
    matches = []
    for group in stats.groups.values():
        for b, o, q, val in zip(*(group[k] for k in ("base", "owner", "qual", "value")), strict=True):
            if (0 <= b < len(base) and 0 <= o < len(owner) and 0 <= q < len(qual) and
                    (base[b], owner[o], qual[q]) == target):
                matches.append((group["type"], val))
    if len(matches) == 1:
        kind, val = matches[0]
        if kind in ("int32", "u8", "int16", "u32", "int64") and type(val) is int and 0 <= val <= 18:
            return val
    return None


def drone_flags(stats, links=None):
    # The qualifier alone is shared by every route A/B/C. Pair owner + route,
    # and keep the result keyed by a stable reviewed pin ID, never by qualifier.
    import featurelib as fl
    if links is None:
        links = json.loads((REPO_ROOT / 'server' / 'reviewed_completion_links.json').read_text(encoding='utf-8'))['rows']
    pairs, duplicates = {}, set()
    for row in links:
        if row.get('kind') != 'drone' or row.get('status') != 'verified' or row.get('category') != 'drone-races':
            continue
        try:
            h, = row['hashes']
            pair = int(row['ownerHash'], 16), int(h, 16)
            if not re.fullmatch(r'drone-race-\d{3}', row['id']):
                continue
        except (ValueError, KeyError, TypeError):
            continue
        if pair in pairs:
            duplicates.add(pair)
        pairs[pair] = row['id']
    for pair in duplicates:
        pairs.pop(pair, None)
    results, seen = {}, set()
    bases, owners, quals = (stats.tables[k] for k in ('base', 'owner', 'qual'))
    base_hash = fl.joaat('completionstate')
    for group in stats.groups.values():
        for b, o, q, val in zip(*(group[k] for k in ('base','owner','qual','value')), strict=True):
            if not (type(b) is int and type(o) is int and type(q) is int and 0 <= b < len(bases) and bases[b] == base_hash and 0 <= o < len(owners) and 0 <= q < len(quals)):
                continue
            pin = pairs.get((owners[o], quals[q]))
            if not pin:
                continue
            if pin in seen:
                results.pop(pin, None)
                continue
            seen.add(pin)
            if group['type'] in ('int32','u8') and type(val) is int and val in (0,1,3):
                results[pin] = val in (1,3)
    return results


def scored_hoops_from_stats(stats):
    # Only story000 BoolData hoopscored.basketballhoopN is a made basket.
    # Require the full authoritative vector: absence/partial parse is not a reset.
    import featurelib as fl
    base_name, owner_name = fl.joaat("hoopscored"), fl.joaat("story000")
    ids = {fl.joaat("basketballhoop" + str(n)): n for n in range(100)}
    observed = {}
    bases, owners, quals = (stats.tables[k] for k in ("base", "owner", "qual"))
    # Stats.row keeps the last row for duplicate identities. Inspect the
    # documented columns so conflicting/corrupt copies never win by file order.
    def get(table, key):
        return table[key] if type(key) is int and 0 <= key < len(table) else None
    for group in stats.groups.values():
        for base, owner, qual, value in zip(group["base"], group["owner"], group["qual"], group["value"]):
            if get(bases, base) != base_name or get(owners, owner) != owner_name:
                continue
            n = ids.get(get(quals, qual))
            if n is None:
                continue  # County and global counters aren't per-hoop flags.
            if n in observed or group["type"] != "bool" or type(value) is not bool:
                return None
            observed[n] = value
    return sorted(n for n, value in observed.items() if value) if len(observed) == 100 else None



DISCOVERY_GROUPS = {0: "people", 1: "animals", 3: "vehicles", 5: "weapons", 6: "equipment"}


def read_plain_tables(blocks, add_item):
    """Return membership per supplied table. An absent table is not a reset."""
    sections, lists = {}, {}
    seen_plain_collectibles = {}
    seen_plain_discovery = False
    seen_plain_collection = False

    def begin(name):
        if name in sections:
            raise ValueError("Duplicate plaintext progress table")
        sections[name] = []
        return sections[name]

    def vector(table, *names, optional=False):
        for key in names:
            if key in table:
                value = table[key]
                if isinstance(value, dict):
                    value = value.get("$data")
                if not isinstance(value, list):
                    raise ValueError("Malformed plaintext column")
                return value
        if not optional:
            raise ValueError("Missing plaintext column")

    def checked_hash(value):
        if type(value) is int and -(1 << 31) <= value < (1 << 32):
            return norm_hash(value)
        if isinstance(value, str) and re.fullmatch(r"(?:\$?0[xX])?[0-9a-fA-F]{1,8}", value.strip()):
            return norm_hash(value.strip().lstrip("$"))
        raise ValueError("Invalid plaintext progress hash")

    for block in blocks:
        if not isinstance(block, dict):
            raise ValueError("Malformed plaintext block")
        name = checked_hash(block.get("Name", block.get("name")))
        data = block.get("Data", block.get("data"))
        if not isinstance(data, dict):
            if name in ("e4fcc5fa", "940e954d", "dee848ca", "dbf71c51"):
                raise ValueError("Malformed plaintext progress block")
            continue
        if name == "e4fcc5fa":
            if seen_plain_collection:
                raise ValueError("Duplicate plaintext collectible section")
            seen_plain_collection = True
            from strict_save_stats import validate_collectible_block
            validate_collectible_block(data, indexed=False)
        for key, aliases in (("unique", ("$0xbc515b02", "bc515b02", "0xbc515b02", "UniqueCollectibles")),
                             ("infinite", ("$0xa474d047", "a474d047", "0xa474d047", "InfiniteCollectibles"))):
            for alias in aliases:
                if name != "e4fcc5fa" or alias not in data:
                    continue
                table = data[alias]
                if not isinstance(table, dict):
                    raise ValueError("Malformed plaintext collectibles")
                keys = vector(table, "$0x2c99b768", "2c99b768", "0x2c99b768", "keys")
                flags = vector(table, "$0xcab27d5f", "cab27d5f", "0xcab27d5f", "stateFlags", optional=True)
                counts = vector(table, "$0x69e24cfe", "69e24cfe", "0x69e24cfe", "foundCounts", optional=True)
                turned = vector(table, "$0x9607f9af", "9607f9af", "0x9607f9af", "turnedInCounts", optional=True)
                if flags is None and counts is None:
                    raise ValueError("Missing collectible state")
                if any(len(col) != len(keys) for col in (flags, counts, turned) if col is not None):
                    raise ValueError("Incomplete collectible state")
                members = begin(key)
                for i, raw in enumerate(keys):
                    h = checked_hash(raw)
                    prior = seen_plain_collectibles.get(h)
                    if prior is not None and not (h == "bb37d528" and key == "infinite" and prior == ("infinite", 1)):
                        raise ValueError("Duplicate plaintext collectible identity")
                    seen_plain_collectibles[h] = (key, (prior[1]+1) if prior else 1)
                    st, cnt = flags[i] if flags is not None else 0, counts[i] if counts is not None else 0
                    turn = turned[i] if turned is not None else None
                    if h in CARD_SAVE_KEYS and any(sum(alias in table for alias in aliases) > 1 for aliases in (
                        ("2c99b768", "0x2c99b768", "keys"), ("cab27d5f", "0xcab27d5f", "stateFlags"),
                        ("69e24cfe", "0x69e24cfe", "foundCounts"), ("9607f9af", "0x9607f9af", "turnedInCounts"))):
                        raise ValueError("Ambiguous plaintext card columns")
                    if type(st) is not int or type(cnt) is not int or st < 0 or cnt < 0 or (turn is not None and (type(turn) is not int or turn < 0)):
                        raise ValueError("Malformed collectible state")
                    # Never award from the documented ambiguous duplicate row.
                    if h == "bb37d528":
                        continue
                    # Legacy exports had a count alone or Boolean 1 + count;
                    # exact reviewed Unique-only families reject those aliases.
                    strict = reviewed_collectible_state(h, "U" if key == "unique" else "I", st, cnt if counts is not None else None, turn)
                    if strict is True or (strict is None and (st in (5, 7) or (cnt > 0 and (flags is None or st == 1)))):
                        members.append(h)
                        add_item(h, "collectible", extra={"stateFlags": st, "foundCount": cnt})

        if name == "940e954d" and "FlagState" in data:
            members = begin("discovery")
            for row in vector(data, "FlagState"):
                if not isinstance(row, dict) or type(row.get("StateFlags")) is not int:
                    raise ValueError("Malformed discovery record")
                h = checked_hash(row.get("Name"))
                if row["StateFlags"] & 0x80:
                    members.append(h)
                    add_item(h, "discovery", extra={"stateFlags": row["StateFlags"]})
        if name == "dee848ca" and "Data" in data:
            members = begin("gang_operation")
            for row in vector(data, "Data"):
                if not isinstance(row, dict) or type(row.get("Status")) is not int:
                    raise ValueError("Malformed enterprise record")
                h = checked_hash(row.get("Id"))
                if row["Status"] & 0x800:
                    members.append(h)
                    add_item(h, "gang_operation", extra={"status": row["Status"]})
        if name == "dbf71c51":
            if seen_plain_discovery:
                raise ValueError("Duplicate plaintext discoverable section")
            seen_plain_discovery = True
            from strict_save_stats import validate_plain_discovery_block
            validate_plain_discovery_block(data)
            for group in vector(data, "DiscoverableMemoryData", "Discoverables", "Data", optional=True) or []:
                if not isinstance(group, dict) or type(group.get("DiscoverableType")) is not int:
                    raise ValueError("Malformed discoverable group")
                kind = group["DiscoverableType"]
                if kind not in DISCOVERY_GROUPS:
                    continue
                hashes, flags = vector(group, "NameHashes"), vector(group, "Flags")
                if len(flags) != len(hashes) or not all(type(flag) is int for flag in flags):
                    raise ValueError("Incomplete discoverable state")
                members = begin(DISCOVERY_GROUPS[kind])
                lists[kind] = []
                for raw, flag in zip(hashes, flags):
                    h = checked_hash(raw)
                    if flag & 1:
                        lists[kind].append((int(h, 16), flag))
                        if kind == 3:
                            members.append(h)
                            add_item(h, "vehicles", extra={"flags": flag})
    return sections, lists


# Save Garage's source documents the repeated InfiniteCollectibles key
# bb37d528 (meteorite #269), including an empty second row in game-written
# 100% saves. Accept that exact layout without inferring completion from its
# ambiguous two entries. Other indexed duplicate identities are malformed.
AMBIGUOUS_INFINITE_COLLECTIBLE = 0xbb37d528


class InvalidIndexedCollectibles(Exception):
    pass


def validate_indexed_collectible_keys(tables):
    seen = set()
    for name, table in tables.items():
        if name not in ("U", "I"):
            raise InvalidIndexedCollectibles("Unexpected indexed collectible table")
        for key, positions in table["pos"].items():
            if key in seen or (len(positions) != 1 and not (
                    name == "I" and key == AMBIGUOUS_INFINITE_COLLECTIBLE and len(positions) == 2)):
                raise InvalidIndexedCollectibles("Duplicate indexed collectible identity")
            seen.add(key)


def extract_from_jsav_bytes(jsav_bytes, *, plain_blocks=None):
    items = []
    unnamed = []
    presets, preset_ids = standout_presets()
    found_presets = set()
    indexed_tables = set()
    indexed_groups = []
    readers = []
    visits = {}
    sources = {}
    activity_tables = {}
    playlist_completion = {}
    flamingo_count = None
    seen = set()
    gang_details = {}
    explored_regions = {"visited": [], "visitedCount": 0, "totalNamed": 52, "revealedCells": 0, "totalCells": 889}

    import collectibles2 as coll
    hoop_ids = {norm_hash(key) for key in coll.HOOPS}

    def add_item(raw_hash, category, name=None, extra=None):
        h = norm_hash(raw_hash)
        if category == "collectible" and h in hoop_ids:
            return
        if h in BOTTLE_HASHES and category != "bottles":
            return
        if category == "vehicles" and h in preset_ids:
            found_presets.add(preset_ids[h])
            return
        if not h or h in seen:
            return
        seen.add(h)
        entry = {
            "hash": h,
            "category": category,
        }
        if name:
            entry["name"] = name
        if extra:
            entry.update(extra)
        items.append(entry)

    # Read exact authoritative checklist rows without vendor last-row-wins
    # behaviour. Partial unavailable rows remain unknown to the slot watcher.
    checklist_summary = None
    if jsav_bytes.startswith(b"JSAV"):
        try:
            from checklist_evidence import read_checklist
            checklist_summary = read_checklist(jsav_bytes)
        except Exception:
            checklist_summary = None

    # Indexed JSAVs use hashed column names and typed arrays.
    if jsav_bytes.startswith(b"JSAV"):
        import featurelib as fl

        try:
            tables = coll._tables(fl.Save(jsav_bytes).text(coll.SEC))
            validate_indexed_collectible_keys(tables)
            unnamed = sorted(norm_hash(k) for k in coll._unnamed_unique(tables) if k != AMBIGUOUS_INFINITE_COLLECTIBLE)
            unique_playlist_states = {}
            unique_flamingo_states = {}
            for name, table in tables.items():
                for key, positions in table["pos"].items():
                    if key == AMBIGUOUS_INFINITE_COLLECTIBLE:
                        continue  # no guess which duplicate represents the pickup
                    h = norm_hash(key)
                    entries = [coll._entry(tables, name, i) for i in positions]
                    states = [entry[1] for entry in entries]
                    if name == "U" and h in PLAYLIST_SAVE_KEYS and len(states) == 1:
                        unique_playlist_states[h] = states[0]
                    if name == "U" and h in FLAMINGO_SAVE_KEYS and len(states) == 1:
                        unique_flamingo_states[h] = states[0]
                    count = entries[0][2] if name == "I" and len(entries) == 1 and len(entries[0]) > 2 else None
                    turned = entries[0][3] if name == "I" and len(entries) == 1 and len(entries[0]) > 3 else None
                    strict = reviewed_collectible_state(h, name, states[0] if len(states) == 1 else None, count, turned)
                    if strict is True or (strict is None and any(st in (coll.DONE, coll.RETURNED) for st in states)):
                        add_item(key, "collectible")
            playlist_completion = playlist_groups_from_unique(unique_playlist_states)
            if (len(FLAMINGO_SAVE_KEYS) == 125 and set(unique_flamingo_states) == FLAMINGO_SAVE_KEYS and
                    all(type(st) is int and st in (0, 5) for st in unique_flamingo_states.values())):
                flamingo_count = sum(st == 5 for st in unique_flamingo_states.values())
            indexed_tables.add("collectible")
        except (fl.FeatureError, fl.money.SaveError, KeyError, ValueError, IndexError):
            print("Collectible table unavailable", file=sys.stderr)

        try:
            import garage
            vehicles = garage._view(fl.Save(jsav_bytes).text(garage.SEC_INV))["vehicles"]
            for row in vehicles:
                preset = norm_hash(row["cols"][garage.V_PRESET])
                if preset in preset_ids:
                    found_presets.add(preset_ids[preset])
            sources["garage"] = sorted(found_presets)
        except (fl.FeatureError, fl.money.SaveError, KeyError, ValueError, IndexError, TypeError):
            print("Garage inventory unavailable", file=sys.stderr)

    # 2. Plaintext tables can be published independently.
    plain_lists = {}
    if not jsav_bytes.startswith(b"JSAV"):
        blocks = plain_blocks
        if blocks is None:
            doc = json.loads(jsav_bytes.decode("utf-8"))
            blocks = doc.get("CodeSaveBlocks", []) if isinstance(doc, dict) else []
        sections, plain_lists = read_plain_tables(blocks, add_item)
        if plain_blocks is not None and not sections:
            raise ValueError("No supported plaintext progress tables")

    # 3. Also run save-garage's dedicated readers when available
    try:
        import gangs

        g_res = gangs.read(jsav_bytes)
        if isinstance(g_res, dict):
            locs = g_res.get("locations") or g_res.get("operations") or []
            for op in locs:
                if not isinstance(op, dict):
                    continue
                loc_id = norm_hash(op.get("id") or op.get("owner"))
                if not loc_id:
                    continue
                op_name = op.get("label") or op.get("mapName") or op.get("operation") or op.get("name")
                if op.get("cleared"):
                    add_item(loc_id, "gang_operation", name=op_name)
                raw_slots = op.get("items") or []
                clean_slots = [
                    {
                        "slot": sl.get("slot"),
                        "item": sl.get("item") or "Valuable",
                        "taken": bool(sl.get("taken")),
                    }
                    for sl in raw_slots
                    if isinstance(sl, dict) and (sl.get("item") or sl.get("taken"))
                ]
                gang_details[loc_id] = {
                    "id": loc_id,
                    "name": op_name,
                    "gang": op.get("gang"),
                    "state": op.get("state"),
                    "discovered": bool(op.get("discovered")),
                    "cleared": bool(op.get("cleared")),
                    "itemsFound": int(op.get("itemsFound") or 0),
                    "items": clean_slots,
                }
            if isinstance(g_res.get("locations", g_res.get("operations")), list):
                indexed_tables.add("gang_operation")
    except Exception:
        pass

    try:
        import robberies

        r_res = robberies.read(jsav_bytes)
        if isinstance(r_res, dict):
            for loc in r_res.get("locations", []):
                if isinstance(loc, dict) and loc.get("fullyHit"):
                    add_item(loc.get("id"), "robbery_location", name=loc.get("label"))
            if isinstance(r_res.get("locations"), list):
                indexed_tables.add("robbery_location")
    except Exception:
        pass

    try:
        import fog

        f_res = fog.read(jsav_bytes)
        if isinstance(f_res, dict) and not f_res.get("problem"):
            visited_list = [
                {"slug": nr.get("key"), "name": nr.get("name")}
                for nr in (f_res.get("namedRegions") or [])
                if isinstance(nr, dict) and (nr.get("visited") or nr.get("revealed"))
            ]
            explored_regions = {
                "visited": visited_list,
                "visitedSlugs": [nr["key"] for nr in (f_res.get("namedRegions") or [])
                                 if isinstance(nr, dict) and nr.get("key") and nr.get("visited") is True],
                "visitedCount": int(f_res.get("visited") or sum(1 for nr in (f_res.get("namedRegions") or []) if isinstance(nr, dict) and nr.get("visited"))),
                "totalNamed": int(f_res.get("knownNamed") or 52),
                "revealedCells": int(f_res.get("regions") or 0),
                "totalCells": int(f_res.get("mapTotal") or 889),
            }
            if isinstance(f_res.get("namedRegions"), list):
                readers.append("regions")
                # The map supplies revealed cells. STATS independently supplies
                # a nullable visited flag for each named region.
                visits = {row["key"]: row["visited"] for row in f_res["namedRegions"]
                          if isinstance(row, dict) and row.get("key") and type(row.get("visited")) is bool}
    except Exception:
        pass

    try:
        import featurelib as fl
        import activities
        import activities2
        import completiondata as cd
        stats = fl.Stats(fl.Save(jsav_bytes).text(fl.STATS))
        ground = set(cd.STUNT_JUMPS + cd.BASE_JUMPS)
        flights = set(cd.BRIDGES_AND_KNIFE_FLIGHTS)
        races = {fl.joaat(q) if isinstance(q, str) else q for q, _ in activities2.RACE_CHALLENGES}
        for family, base, keys, successes in (("stunts", fl.joaat("completionstate"), ground, (1, 3)),
                                   ("stunts", fl.joaat("completionstate"), flights, (1,)),
                                   ("meditations", activities.SPOT_BASE, set(activities.SPOTS), (1,)),
                                   ("raceTrials", fl.joaat("highestmedal"), races, (2, 3, 4)),
                                   ("bottles", fl.joaat("found"), BOTTLE_KEYS, (1,))):
            # Only a valid row can revoke its own prior result in the current slot.
            for h, complete in activity_flags(stats, base, keys, family, successes).items():
                key = norm_hash(h)
                activity_tables[family + "/" + key] = [key] if complete else []
                if complete:
                    add_item(key, family)
    except Exception:
        pass

    try:
        import featurelib as fl
        stats = fl.Stats(fl.Save(jsav_bytes).text(fl.STATS))
        for pin, complete in drone_flags(stats).items():
            activity_tables['droneTrials/' + pin] = [pin] if complete else []
            if complete:
                items.append({'hash': pin, 'category': 'droneTrials'})
        from range_flags import shooting_range_flags
        for pin, complete in shooting_range_flags(stats).items():
            key = 'range:' + pin
            activity_tables['shootingRanges/' + pin] = [key] if complete else []
            if complete:
                items.append({'hash': key, 'category': 'shootingRanges'})
    except Exception:
        # Optional indexed stats unavailable (including plaintext exports).
        pass

    if jsav_bytes.startswith(b"JSAV"):
        from race_pool_evidence import reviewed_race_pool_flags, positive_race_stat_qualifiers
        from race_last_result_evidence import reviewed_race_last_result_flags, reviewed_race_stat_flags
        # Only parse the exact typed race-win stat family if needed, once per blob.
        from functools import lru_cache
        @lru_cache(maxsize=1)
        def race_stats():
            return positive_race_stat_qualifiers(jsav_bytes)
        proofs = {**reviewed_race_pool_flags(jsav_bytes, stat_reader=race_stats),
                  **reviewed_race_last_result_flags(jsav_bytes, stat_reader=race_stats),
                  **reviewed_race_stat_flags(jsav_bytes, stat_reader=race_stats)}
        for pin, won in proofs.items():
            if won is True:
                key = "race:" + pin
                activity_tables["ordinaryRaces/" + pin] = [key]
                items.append({"hash": key, "category": "ordinaryRaces"})

    extended_progress = {"challenges": None, "animals": [], "weapons": [], "vehicles": [], "sideMissions": []}
    try:
        import challenges

        ch_res = challenges.read(jsav_bytes)
        if isinstance(ch_res, dict):
            extended_progress["challenges"] = {
                "done": ch_res.get("done", 0),
                "of": ch_res.get("of", 80),
                "categories": [
                    {
                        "key": c.get("key"),
                        "label": c.get("label"),
                        "done": c.get("done", 0),
                        "of": c.get("of", 10),
                        "counter": c.get("counter"),
                        "challenges": c.get("challenges") or [],
                    }
                    for c in (ch_res.get("categories") or [])
                    if isinstance(c, dict)
                ],
            }
    except Exception:
        pass

    owned_kits = set()
    try:
        import weaponunlocks

        inventory_save = weaponunlocks.fl.Save(jsav_bytes)
        owned_kits = owned_variant_ids(inventory_save)
        if jsav_bytes.startswith(b"JSAV"):
            # owned() skips unreadable characters. Only replace the inventory
            # for a character whose rows were actually decoded.
            guns = weaponunlocks.guns
            _, inventories = guns._inventories(inventory_save.text(weaponunlocks.money.SEC_INV))
            for who, _, index in guns.CHARACTERS:
                try:
                    rows = guns._view(inventories[index], who)["rows"]
                    sources["inventory_" + who] = sorted({norm_hash(r["item"]) for r in rows} & owned_kits)
                except (fl.FeatureError, fl.money.SaveError, IndexError, KeyError, TypeError, ValueError):
                    extended_progress["inventoryUnavailable"] = True
    except Exception:
        extended_progress["inventoryUnavailable"] = True

    if jsav_bytes.startswith(b"JSAV"):
        try:
            import compendium
            lists = compendium._lists(fl.Save(jsav_bytes).text(compendium.SEC))
            extended_progress["collection"] = format_collection(lists, presets, preset_ids)
            indexed_groups = [group for kind, group in DISCOVERY_GROUPS.items() if kind in lists]
            # Indexed discoveries remain authoritative even if the optional stats reader fails.
            if "vehicles" in indexed_groups:
                sources["presets"] = sorted({preset_ids[row["id"]] for row in
                                             extended_progress["collection"]["vehicles"] if row["id"] in preset_ids})
                found_presets.update(sources["presets"])
        except (fl.FeatureError, fl.money.SaveError, KeyError, ValueError, TypeError, IndexError):
            print("Collection table unavailable", file=sys.stderr)
    elif plain_lists:
        extended_progress["collection"] = format_collection(plain_lists, presets, preset_ids)

    try:
        import compendium

        comp_res = compendium.read(jsav_bytes)
        if isinstance(comp_res, dict):
            for grp in comp_res.get("types") or []:
                if not isinstance(grp, dict):
                    continue
                gname = grp.get("group")
                if gname == "weapons":
                    discovered = []
                    for entry in grp.get("entries") or []:
                        if not isinstance(entry, dict) or not entry.get("id"):
                            continue
                        is_kit = str(entry.get("name") or "").lower().startswith("weaponkit_")
                        if (norm_hash(entry["id"]) in owned_kits if is_kit else entry.get("discovered") and (entry.get("flag", 1) & 1)):
                            extended_progress[gname].append(entry["id"])
                            if not is_kit:
                                discovered.append(entry["id"])
                    if "weapons" in indexed_groups:
                        sources["weapons"] = discovered
                elif gname in ("animals", "vehicles"):
                    extended_progress[gname] = [
                        e.get("id") for e in (grp.get("entries") or []) if isinstance(e, dict) and e.get("discovered") and e.get("id") and (e.get("flag", 1) & 1)
                    ]
                    if gname == "vehicles":
                        # Some display-name keys appear only in otherListed.
                        table = REPO_ROOT / "vendor/gta6-hash-database/data/save/vehicle_compendium.tsv"
                        with table.open(encoding="utf-8-sig") as src:
                            keys = {norm_hash(r["compendium_key"]) for r in csv.DictReader(src, delimiter="\t")}
                        for entry in grp.get("otherListed") or []:
                            key = norm_hash(entry.get("id"))
                            if key in preset_ids and (entry.get("flag") or 0) & 1:
                                found_presets.add(preset_ids[key])
                            elif key and key in keys and (entry.get("flag") or 0) & 1:
                                extended_progress[gname].append(key)
                        for key in extended_progress[gname]:
                            add_item(key, "vehicles")
                        if "vehicles" in indexed_groups:
                            indexed_tables.add("vehicles")
    except Exception:
        if jsav_bytes.startswith(b"JSAV"):
            extended_progress["compendiumUnavailable"] = True

    try:
        import sidemissions

        sm_res = sidemissions.read(jsav_bytes)
        if isinstance(sm_res, dict) and isinstance(sm_res.get("tasks"), list):
            extended_progress["sideMissions"] = [
                {
                    "id": t.get("id"),
                    "title": t.get("title"),
                    "kind": t.get("kind"),
                    "chapter": t.get("chapter"),
                    "state": t.get("state"),
                }
                for t in (sm_res.get("tasks") or [])
                if isinstance(t, dict) and t.get("state") in ("done", "offered", "refused", "withdrawn")
            ]
            readers.append("sideMissions")
    except Exception:
        pass

    try:
        extended_progress["story"] = read_story(jsav_bytes)
    except Exception as exc:
        # Keep other categories available on older saves with no story block.
        extended_progress["storyError"] = type(exc).__name__
        extended_progress["storyUnavailable"] = True

    # Wardrobe garment matching for unique world clothing pickups
    matched_clothing_pins = []
    try:
        import items as sg_items

        inv_res = sg_items.read(jsav_bytes)
        owned_garments = set()
        for ch in (inv_res.get("characters") or []) if isinstance(inv_res, dict) else []:
            if not isinstance(ch, dict):
                continue
            for raw_id in ch.get("have") or []:
                nid = norm_hash(raw_id)
                if nid:
                    owned_garments.add(nid)
        if owned_garments:
            for pin_id, hashes in CLOTHING_PICKUP_GARMENTS.items():
                if any(h in owned_garments for h in hashes):
                    matched_clothing_pins.append(pin_id)
    except Exception:
        pass
    extended_progress["matchedClothingPins"] = sorted(matched_clothing_pins)

    # Quest completion & social post checks for effigies (Kirk) and 1010 murals
    extended_progress["skunkApeCompleted"] = any(
        norm_hash(t.get("id")) == "cb69e1a3" and t.get("state") == "done"
        for t in (extended_progress.get("sideMissions") or [])
        if isinstance(t, dict)
    )
    add_mural_progress(extended_progress, jsav_bytes)

    # Message in a bottle count + Vault Radio unlock from save stats/radio
    bottles_cnt = None
    try:
        import featurelib as fl

        st = fl.Stats(fl.Save(jsav_bytes).text(fl.STATS))
        count = verified_card_set_count(st)
        if count is not None:
            extended_progress["cardSetsCompleted"] = count
        scored = scored_hoops_from_stats(st)
        if scored is not None:
            extended_progress["scoredHoops"] = scored
        # Diagnostic only; it is not linked to any bottle or map total.
        bases, owners, quals = (st.tables[k] for k in ("base", "owner", "qual"))
        counters = []
        for group in st.groups.values():
            for b, o, q, val in zip(*(group[k] for k in ("base", "owner", "qual", "value")), strict=True):
                if (0 <= b < len(bases) and 0 <= o < len(owners) and 0 <= q < len(quals) and
                        (bases[b], owners[o], quals[q]) == (0x61F97681, fl.joaat("story000"), 0)):
                    counters.append((group["type"], val))
        if (len(counters) == 1 and counters[0][0] == "u8" and type(counters[0][1]) is int
                and 0 <= counters[0][1] <= 6):
            bottles_cnt = counters[0][1]
    except Exception:
        pass
    if bottles_cnt is not None:
        extended_progress["bottlesFoundCount"] = bottles_cnt

    try:
        import radio

        r_res = radio.read(jsav_bytes)
        if isinstance(r_res, dict) and isinstance(r_res.get("vault"), dict):
            extended_progress["vaultRadioUnlocked"] = bool(r_res["vault"].get("unlocked"))
    except Exception:
        pass

    # Inventory ownership does not depend on a second, optional compendium read.
    for group, keys in (
        ("weapons", sorted(owned_kits)),
        ("animals", (row["id"] for row in extended_progress.get("collection", {}).get("animals", []))),
    ):
        present = {norm_hash(h) for h in extended_progress[group]}
        extended_progress[group].extend(key for key in keys if key not in present)
    if jsav_bytes.startswith(b"JSAV"):
        # Only the reviewed logical one-off group may share a terminal result
        # between its alternate starts. No family, proximity or running-state guess.
        try:
            from encounter_group_evidence import read_reviewed_encounter_groups
            group_states = read_reviewed_encounter_groups(jsav_bytes)
            if group_states:
                extended_progress["encounterGroupStates"] = group_states
        except (ImportError, ValueError, TypeError, KeyError, IndexError, AttributeError):
            pass  # Unknown evidence is not a negative result.
        # Engagement is per family, not a completion signal for a map location.
        try:
            import encounters
            counters = encounters._table(fl.Save(jsav_bytes).text(encounters.SEC))[-1]
            extended_progress["encounterFamilies"] = [
                {"family": f"{key:08x}", "attracted": a, "engaged": e, "exhausted": x}
                for key, (a, e, x) in sorted(counters.items()) if min(a, e, x) >= 0
            ]
        except (ImportError, AttributeError, fl.FeatureError, fl.money.SaveError,
                KeyError, ValueError, IndexError, TypeError):
            print("Encounter records unavailable", file=sys.stderr)
        try:
            section = fl.Save(jsav_bytes).text(0x5399D3F4)
            containers = saved_containers(json.loads(section))
            if containers is not None:
                extended_progress["savedContainers"] = containers
        except (fl.FeatureError, fl.money.SaveError, KeyError, ValueError, IndexError, TypeError):
            print("Saved container records unavailable", file=sys.stderr)
    extended_progress["standouts"] = sorted(found_presets)
    extended_progress["unnamedCollectibles"] = unnamed
    if playlist_completion:
        extended_progress["playlistCompletion"] = playlist_completion
    if flamingo_count is not None:
        extended_progress["flamingosCompleted"] = flamingo_count
    if jsav_bytes.startswith(b"JSAV"):
        sections = {category: [row["hash"] for row in items if row["category"] == category]
                    for category in sorted(indexed_tables)}
        sections.update(activity_tables)
        extended_progress["_authority"] = {"format": "indexed", "tables": sections, "readers": readers,
                                           "groups": indexed_groups, "sources": sources, "visits": visits}
    elif plain_blocks is not None:
        extended_progress["_authority"] = {"format": "plain", "tables": sections,
                                           "groups": [DISCOVERY_GROUPS[k] for k in plain_lists]}
    return items, checklist_summary, gang_details, explored_regions, extended_progress


def validate_indexed_section_table(jsav_bytes):
    """Reject ambiguous authoritative sections before any vendor reader picks a copy.

    Mirror Lite's indexed-table extent/order and duplicate-STATS/collection
    boundary. Do not discard unrelated optional readers merely because an
    unsupported section hash appears more than once. Encounter proof separately
    treats its own optional duplicated sections as unknown.
    """
    if len(jsav_bytes) < 16 or len(jsav_bytes) > 64 * 1024 * 1024 or jsav_bytes[:4] != b"JSAV":
        raise ValueError("Invalid indexed save header")
    n = sum(struct.unpack_from("<II", jsav_bytes, 8))
    last = 16 + 20 * n
    if not 0 < n <= 8192 or last > len(jsav_bytes):
        raise ValueError("Invalid indexed section table")
    seen_evidence = set()
    for i in range(n):
        sec, _, _, start, size = struct.unpack_from("<IIIII", jsav_bytes, 16 + 20 * i)
        if start < last or start + size > len(jsav_bytes):
            raise ValueError("Invalid indexed section extent")
        last = start + size
        if sec in (0x0635cbd9, 0xe4fcc5fa, 0xdbf71c51):
            if sec in seen_evidence:
                raise ValueError("Duplicate authoritative indexed section")
            seen_evidence.add(sec)
            if sec == 0x0635cbd9:
                from strict_save_stats import validate_stats_section
                validate_stats_section(jsav_bytes[start:last])
            elif sec == 0xe4fcc5fa:
                from strict_save_stats import validate_collectibles_section
                validate_collectibles_section(jsav_bytes[start:last])
            elif sec == 0xdbf71c51:
                from strict_save_stats import validate_discovery_section
                validate_discovery_section(jsav_bytes[start:last])


def extract_validated_save(jsav_bytes):
    # Plaintext exports are a distinct format. A truncated JSON document or
    # unrelated JSON must not look like a successful empty story snapshot.
    if not jsav_bytes.startswith(b"JSAV"):
        from strict_save_stats import decode_strict_progress_json
        doc = decode_strict_progress_json(jsav_bytes)
        blocks = doc.get("CodeSaveBlocks") if isinstance(doc, dict) else None
        if not isinstance(blocks, list):
            raise ValueError("Invalid plaintext save: missing CodeSaveBlocks records")
        return extract_from_jsav_bytes(jsav_bytes, plain_blocks=blocks)
    validate_indexed_section_table(jsav_bytes)
    parsed = extract_from_jsav_bytes(jsav_bytes)
    progress = parsed[-1]
    evidence = progress["_authority"]
    if not (evidence["tables"] or evidence["groups"] or evidence["sources"] or evidence["readers"] or parsed[1] or
            any(k in progress for k in ("savedContainers", "scoredHoops", "encounterFamilies", "encounterGroupStates", "story"))):
        raise ValueError("No readable indexed progress tables")
    return parsed


def parse_save_file(file_path, keys_path=None):
    with Path(file_path).open("rb") as stream:
        raw = stream.read(xboxsave.MAX_FILE + 1)
    if len(raw) > xboxsave.MAX_FILE:
        raise ValueError("Save exceeds the supported size")

    # Plaintext JSAV JSON
    stripped = raw.lstrip()
    if stripped.startswith(b"{") or raw.startswith(b"JSAV"):
        items, checklist_summary, gang_details, explored_regions, extended_progress = extract_validated_save(raw)
        return {
            "ok": True,
            "format": "jsav",
            "headerOnly": False,
            "header": None,
            "items": items,
            "checklist": checklist_summary,
            "gangDetails": gang_details,
            "exploredRegions": explored_regions,
            "extendedProgress": extended_progress,
        }

    # ASAV container
    if len(raw) >= 4 and raw[:4] == b"ASAV":
        hdr = xboxsave.parse_header(raw)
        header_info = {
            "platform": xboxsave.PLATFORMS.get(hdr.version, str(hdr.version)),
            "kind": hdr.kind,
            "slot": hdr.slot,
            "title": hdr.title,
            "percent": hdr.percent,
            "savedAt": hdr.time,
            "encrypted": bool(hdr.flags & xboxsave.ENCRYPTED),
        }

        if not header_info["encrypted"]:
            try:
                clear_len = hdr.clear - xboxsave.HDR
                decoded_len = hdr.decoded - xboxsave.HDR
                if not (0 < decoded_len <= xboxsave.MAX_JSAV and 0 < clear_len <= len(raw) - xboxsave.HDR):
                    raise ValueError("Invalid ASAV payload length")
                lz4_payload = raw[xboxsave.HDR : xboxsave.HDR + clear_len]
                jsav_bytes = xboxsave.lz4_decompress(lz4_payload, limit=decoded_len)
                items, checklist_summary, gang_details, explored_regions, extended_progress = extract_validated_save(jsav_bytes)
                return {
                    "ok": True,
                    "format": "asav_unencrypted",
                    "headerOnly": False,
                    "header": header_info,
                    "items": items,
                    "checklist": checklist_summary,
                    "gangDetails": gang_details,
                    "exploredRegions": explored_regions,
                    "extendedProgress": extended_progress,
                }
            except Exception as exc:
                return {
                    "ok": True,
                    "format": "asav_unencrypted",
                    "headerOnly": True,
                    "header": header_info,
                    "items": [],
                    "checklist": None,
                    "gangDetails": {},
                    "exploredRegions": None,
                    "extendedProgress": None,
                    "note": f"ASAV header parsed; payload decode failed: {exc}",
                }

        # Encrypted ASAV: try keys if supplied
        effective_keys_path = keys_path or os.environ.get("GTA6_SAVE_KEYS")
        if not effective_keys_path and os.environ.get("LOCALAPPDATA"):
            for folder in ("LootGoblinTracker", "SaveGarage"):
                candidate = Path(os.environ["LOCALAPPDATA"]) / folder / "xbox" / "keys.json"
                if candidate.is_file():
                    effective_keys_path = candidate
                    break
        if effective_keys_path and Path(effective_keys_path).is_file():
            try:
                keys = xboxsave.parse_keys(Path(effective_keys_path).read_text(encoding="utf-8"))
                jsav_bytes, _ = xboxsave.decode(raw, keys)
                items, checklist_summary, gang_details, explored_regions, extended_progress = extract_validated_save(jsav_bytes)
                return {
                    "ok": True,
                    "format": "asav_decrypted",
                    "headerOnly": False,
                    "header": header_info,
                    "items": items,
                    "checklist": checklist_summary,
                    "gangDetails": gang_details,
                    "exploredRegions": explored_regions,
                    "extendedProgress": extended_progress,
                }
            except Exception as exc:
                return {
                    "ok": True,
                    "format": "asav_encrypted",
                    "headerOnly": True,
                    "header": header_info,
                    "items": [],
                    "checklist": None,
                    "gangDetails": {},
                    "exploredRegions": None,
                    "extendedProgress": None,
                    "importStatus": "decode_error",
                    "note": "Could not read the encrypted story save.",
                }

        return {
            "ok": True,
            "format": "asav_encrypted",
            "headerOnly": True,
            "header": header_info,
            "items": [],
            "checklist": None,
            "gangDetails": {},
            "exploredRegions": None,
            "extendedProgress": None,
            "importStatus": "needs_keys",
            "note": "ASAV header parsed (set GTA6_SAVE_KEYS to decrypt full JSAV payload).",
        }

    return {
        "ok": False,
        "format": "unknown",
        "error": "Unrecognized save blob format (expected ASAV container or JSAV JSON).",
        "items": [],
        "gangDetails": {},
        "exploredRegions": None,
        "extendedProgress": None,
    }


def build_catalog_meta():
    import challenges
    import compendium
    import fog
    import fogdata
    import sidemissionsdata
    import trophydata

    regions_out = []
    for full_slug in fogdata.NAMED:
        slug = full_slug[len("region_") :] if full_slug.startswith("region_") else full_slug
        label = fog.PLACE.get(slug, slug)
        regions_out.append({"slug": slug, "name": label})

    challenge_cats = [
        {
            "id": f"0x{sid:08x}",
            "key": key,
            "label": label,
            "of": 10,
        }
        for sid, key, label in challenges.CATEGORIES
    ]
    known_challenges = [
        {"id": f"0x{cid:08x}", "title": title, "description": desc}
        for cid, (title, desc) in sorted(challenges.KNOWN.items(), key=lambda x: x[1][0].lower())
    ]

    trophies_out = [
        {
            "id": t.id,
            "name": t.name,
            "grade": t.grade,
            "hidden": bool(t.hidden),
            "req": t.req,
            "back": ["visited_regions"] if t.back and t.back[0] == "fog" else list(t.back) if isinstance(t.back, tuple) else t.back,
            "reason": t.reason,
        }
        for t in trophydata.TROPHIES
    ]

    animals_out = [
        {
            "id": f"0x{c['hash']:08x}",
            "name": c.get("name") or "",
            "label": c.get("label") or c.get("name") or "",
            "grade": c.get("grade") or "named",
        }
        for c in (compendium.CANDIDATES.get(compendium.T_ANIMALS) or [])
    ]

    side_missions_out = [
        {
            "id": f"0x{tid:08x}",
            "title": info.get("title") or f"Optional Task 0x{tid:08x}",
            "kind": "objective" if info.get("objective") else "mission",
            "chapter": info.get("chapter"),
            "players": info.get("players"),
        }
        for tid, info in sidemissionsdata.TASKS.items()
    ]
    side_missions_out.sort(key=lambda x: (x["chapter"] if isinstance(x["chapter"], int) else 99, x["title"].lower()))

    import vehicles_compendium as vc

    def classify_weapon_class(raw_name):
        s = str(raw_name or "").lower()
        if "_pistol_" in s or "revolver" in s:
            return "Pistols"
        if "_smg_" in s or "_pdw_" in s:
            return "SMGs & PDWs"
        if "_shotgun_" in s or "_sbs_" in s:
            return "Shotguns"
        if "_autorifle_" in s or "_rifle_" in s or "_tacrifle_" in s:
            return "Rifles & Carbines"
        if "_sniper_" in s or "_marksman_" in s:
            return "Sniper & Marksman"
        if "_heavy_" in s or "_launched_" in s or "mg" in s:
            return "Heavy & Launchers"
        if "_melee_" in s:
            return "Melee"
        return "Throwables & Special"

    def humanize_internal_name(raw_name, fallback_prefix=""):
        s = str(raw_name or "")
        for pfx in ("weaponspec_", "weaponkit_", "weapon_"):
            if s.startswith(pfx):
                s = s[len(pfx) :]
                break
        parts = [p for p in s.replace("_default", "").replace("_01a", "").replace("_02a", "").replace("_01", "").split("_") if p]
        if len(parts) >= 2 and parts[0] in ("melee", "pistol", "smg", "shotgun", "autorifle", "tacrifle", "heavy", "launched", "special", "proximity", "thrown"):
            parts = parts[1:]
        txt = " ".join(p.capitalize() for p in parts).strip()
        return txt or (fallback_prefix + str(raw_name or ""))

    seen_veh_hashes = set()
    vehicles_out = []
    vc_cands = compendium.CANDIDATES.get(compendium.T_VEHICLES) or []
    vc_by_name = {str(c.get("name") or "").lower(): c for c in vc_cands if isinstance(c, dict)}
    for model_key, info in vc.PAGE_OF.items():
        v_cls = info[0] if isinstance(info, (list, tuple)) and info else "Utility"
        cand = vc_by_name.get(model_key.lower())
        if cand:
            hid = f"0x{cand['hash']:08x}"
            seen_veh_hashes.add(hid)
            lbl = cand.get("label") or humanize_internal_name(cand.get("name"))
            vehicles_out.append({"id": hid, "name": cand.get("name") or model_key, "label": lbl, "vehicleClass": v_cls, "isBase": True})
        else:
            hv = compendium.joaat(model_key) if hasattr(compendium, "joaat") else None
            if hv is not None:
                hid = f"0x{hv:08x}"
                seen_veh_hashes.add(hid)
                vehicles_out.append({"id": hid, "name": model_key, "label": model_key.upper(), "vehicleClass": v_cls, "isBase": True})
    for c in vc_cands:
        if not isinstance(c, dict):
            continue
        hid = f"0x{c['hash']:08x}"
        if hid in seen_veh_hashes:
            continue
        seen_veh_hashes.add(hid)
        nm = str(c.get("name") or "").lower()
        v_cls = vc.PAGE_OF[nm][0] if nm in vc.PAGE_OF else "Utility"
        vehicles_out.append({
            "id": hid,
            "name": c.get("name") or hid,
            "label": c.get("label") or humanize_internal_name(c.get("name")),
            "vehicleClass": v_cls,
            "isBase": True,
        })

    try:
        photos, weapon_images = collection_pictures()
    except (OSError, ValueError, IndexError, KeyError, TypeError, AttributeError):
        print("Local artwork unavailable", file=sys.stderr)
        photos, weapon_images = {}, {}
    if (REPO_ROOT / "runtime/gallery/757c3544.png").is_file():
        photos["757c3544"] = "757c3544.png"
    w_cands = compendium.CANDIDATES.get(compendium.T_WEAPONS) or []
    unique_weapons_out = []
    standard_weapons_out = []
    for c in w_cands:
        if not isinstance(c, dict):
            continue
        nm = str(c.get("name") or "")
        hid = f"0x{c['hash']:08x}"
        w_cls = classify_weapon_class(nm)
        lbl = c.get("label") or humanize_internal_name(nm)
        if "weaponkit" in nm.lower():
            unique_weapons_out.append({"id": hid, "name": nm, "label": lbl, "weaponClass": w_cls})
        elif "standard" in (c.get("counts") or ()):
            standard_weapons_out.append({"id": hid, "name": nm, "label": lbl, "weaponClass": w_cls})

    details = json.loads(Path(__file__).with_name("collection_details.json").read_text(encoding="utf-8"))
    unnamed = json.loads(Path(__file__).with_name("unnamed_collectibles.json").read_text())
    extras = additional_collectibles()
    # Resolve formerly anonymous keys only when their game records identify a group.
    resolved = set()
    for group, label in (("style", "Magazine Styles"), ("rocks", "Meteorites"), ("kenton", "Kenton's treasures"),
                         ("magazines", "Reading material"), ("playlists", "Unique playlist posters")):
        for key, site in details.get(group, {}).get("items", {}).items():
            if key in unnamed and (group == "style" or site.get("resolved")):
                resolved.add(key)
                extras.append({"id": key, "group": "Style masks" if site.get("style") == "masks" else label,
                               "label": site.get("title") or f"Meteorite · {key}"})

    return {
        "ok": True,
        "regions": regions_out,
        "challenges": {"categories": challenge_cats, "known": known_challenges, "of": 80},
        "trophies": trophies_out,
        "animals": animals_out,
        "vehicles": vehicles_out,
        "standouts": standout_catalog(photos),
        "weaponImages": weapon_images,
        "collectionDetails": details,
        "extraCollectibles": extras,
        "unnamedCollectibles": [key for key in unnamed if key not in resolved],
        "weapons": {"unique": unique_weapons_out, "standard": standard_weapons_out},
        "sideMissions": side_missions_out,
        "story": story_catalog(),
    }


def connect_save_reader():
    """Fetch the pinned Save Garage input as data, never import or execute it."""
    import hashlib
    import urllib.request

    folder = Path(os.environ["LOCALAPPDATA"]) / "LootGoblinTracker" / "xbox"
    target = folder / "keys.json"
    if target.exists():
        xboxsave.parse_keys(target.read_text(encoding="utf-8"))
        return
    with urllib.request.urlopen(xboxsave.KEYS_SOURCE_URL, timeout=25) as response:
        payload = response.read(xboxsave.MAX_KEY_FILE + 1)
    if hashlib.sha256(payload).hexdigest() != xboxsave.KEYS_SOURCE_SHA256:
        raise ValueError("Unexpected input")
    keys = xboxsave.parse_keys(payload.decode("utf-8"))
    folder.mkdir(parents=True, exist_ok=True)
    with target.open("x", encoding="utf-8") as output:
        output.write(xboxsave.keys_json(keys))


def run_daemon(default_keys=None):
    """Long-lived JSON-lines parser mode to avoid Python cold-start overhead on each save."""
    while True:
        line = sys.stdin.readline()
        if not line:
            break
        trimmed = line.strip()
        if not trimmed:
            continue
        req_id = None
        try:
            req = json.loads(trimmed)
            req_id = req.get("id")
            save_file = req.get("save_file")
            keys = req.get("keys") if req.get("keys") is not None else default_keys
            if not save_file:
                res = {"ok": False, "error": "Missing save_file argument", "items": []}
            else:
                res = parse_save_file(save_file, keys)
        except Exception as exc:
            res = {"ok": False, "error": str(exc), "items": []}
        sys.stdout.write(json.dumps({"id": req_id, "result": res}) + "\n")
        sys.stdout.flush()


def main():
    parser = argparse.ArgumentParser(description="Read-only GTA VI save parser bridge")
    parser.add_argument("save_file", nargs="?", default=None, help="Path to copied save file to parse")
    parser.add_argument("--keys", default=None, help="Optional path to save-garage keys file")
    parser.add_argument("--catalog-meta", action="store_true", help="Output extended trophies, challenges, animals, regions & side missions catalog JSON")
    parser.add_argument("--connect-saves", action="store_true")
    parser.add_argument("--daemon", action="store_true", help="Run persistent stdin/stdout JSON-lines parser loop")
    args = parser.parse_args()
    if args.connect_saves:
        try:
            connect_save_reader()
        except Exception as error:
            print(json.dumps({"ok": False, "reason": type(error).__name__}))
            return
        print(json.dumps({"ok": True}))
        return

    if args.daemon:
        run_daemon(args.keys)
        return

    if args.catalog_meta:
        try:
            result = build_catalog_meta()
        except Exception as exc:
            result = {"ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(result) + "\n")
        return

    if not args.save_file:
        sys.stdout.write(json.dumps({"ok": False, "error": "Missing save_file argument", "items": []}) + "\n")
        return

    try:
        result = parse_save_file(args.save_file, args.keys)
    except Exception as exc:
        result = {"ok": False, "error": str(exc), "items": []}

    sys.stdout.write(json.dumps(result) + "\n")


if __name__ == "__main__":
    main()
