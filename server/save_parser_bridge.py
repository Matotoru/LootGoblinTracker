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
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
SAVE_GARAGE_ENGINE = REPO_ROOT / "vendor" / "save-garage" / "engine"
if str(SAVE_GARAGE_ENGINE) not in sys.path:
    sys.path.insert(0, str(SAVE_GARAGE_ENGINE))

import xboxsave  # noqa: E402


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
    locations = {key: [] for key in presets}
    pois = REPO_ROOT / "vendor/gta6-weapons-data/extra_pois.json"
    for point in json.loads(pois.read_text(encoding="utf-8-sig")):
        if point.get("subcat") != "standouts":
            continue
        name = title(point["name"]).replace('"', '')
        name = map_titles.get(name, name)
        matches = [k for label, keys in labels.items() if name == label or name.endswith(" " + label) for k in keys]
        if len(matches) == 1:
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
    details = json.loads(Path(__file__).with_name("standout_details.json").read_text(encoding="utf-8"))
    images = dict(photos or {})
    for key, spec in details.items():
        if key not in presets:
            continue
        image = "studio/" + spec["slug"] + ".webp"
        if (REPO_ROOT / "runtime/gallery" / image).is_file():
            images[key] = image
        spawn = spec.pop("spawn", None)
        if spawn:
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
            return []
        rows = rows.get(key)
    result = []
    seen = set()
    for row in rows[:4096] if isinstance(rows, list) else []:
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


def extract_from_jsav_bytes(jsav_bytes):
    items = []
    unnamed = []
    presets, preset_ids = standout_presets()
    found_presets = set()
    seen = set()
    gang_details = {}
    explored_regions = {"visited": [], "visitedCount": 0, "totalNamed": 52, "revealedCells": 0, "totalCells": 889}

    import collectibles2 as coll
    hoop_ids = {norm_hash(key) for key in coll.HOOPS}

    def add_item(raw_hash, category, name=None, extra=None):
        h = norm_hash(raw_hash)
        if category == "collectible" and h in hoop_ids:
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

    # 1. Run save-garage checklist reader for overall completion summary
    checklist_summary = None
    try:
        import checklist

        cl = checklist.read(jsav_bytes)
        if isinstance(cl, dict):
            checklist_summary = {
                "overall": cl.get("overall"),
                "lines": [
                    {
                        "key": ln.get("key"),
                        "label": ln.get("label"),
                        "count": ln.get("value") if ln.get("of") else None,
                        "value": ln.get("value"),
                        "of": ln.get("of"),
                        "pct": ln.get("percent"),
                    }
                    for ln in cl.get("lines", [])
                    if isinstance(ln, dict)
                ],
            }
    except Exception:
        checklist_summary = None

    # Indexed JSAVs use hashed column names and typed arrays.
    if jsav_bytes.startswith(b"JSAV"):
        import featurelib as fl

        try:
            tables = coll._tables(fl.Save(jsav_bytes).text(coll.SEC))
            unnamed = sorted(norm_hash(k) for k in coll._unnamed_unique(tables))
            for name, table in tables.items():
                for key, positions in table["pos"].items():
                    if any(coll._entry(tables, name, i)[1] in (coll.DONE, coll.RETURNED) for i in positions):
                        add_item(key, "collectible")
        except (fl.FeatureError, KeyError, ValueError, IndexError):
            print("Collectible table unavailable", file=sys.stderr)

        try:
            import garage
            vehicles = garage._view(fl.Save(jsav_bytes).text(garage.SEC_INV))["vehicles"]
            for row in vehicles:
                preset = norm_hash(row["cols"][garage.V_PRESET])
                if preset in preset_ids:
                    found_presets.add(preset_ids[preset])
        except (fl.FeatureError, KeyError, ValueError, IndexError, TypeError):
            print("Garage inventory unavailable", file=sys.stderr)

    # 2. Direct JSON extraction for collectibles, robberies, gangs, and vehicles
    try:
        doc = json.loads(jsav_bytes.decode("utf-8", errors="replace"))
    except Exception:
        doc = None

    plain_lists = {}
    if isinstance(doc, dict):
        blocks = doc.get("CodeSaveBlocks", [])
        if isinstance(blocks, list):
            for blk in blocks:
                if not isinstance(blk, dict):
                    continue
                sec_name = norm_hash(blk.get("Name") or blk.get("name"))
                data = blk.get("Data") or blk.get("data")
                if not isinstance(data, dict):
                    continue

                # Section e4fcc5fa: UniqueCollectibles (bc515b02) & InfiniteCollectibles (a474d047)
                if sec_name == "e4fcc5fa" or "bc515b02" in data or "a474d047" in data:
                    for tbl_key in ("bc515b02", "0xbc515b02", "UniqueCollectibles", "a474d047", "0xa474d047", "InfiniteCollectibles"):
                        tbl = data.get(tbl_key)
                        if not isinstance(tbl, dict):
                            continue
                        keys = tbl.get("2c99b768") or tbl.get("0x2c99b768") or tbl.get("keys") or []
                        flags = tbl.get("cab27d5f") or tbl.get("0xcab27d5f") or tbl.get("stateFlags") or []
                        counts = tbl.get("69e24cfe") or tbl.get("0x69e24cfe") or tbl.get("foundCounts") or []
                        for idx, key_val in enumerate(keys):
                            st = flags[idx] if idx < len(flags) else 0
                            cnt = counts[idx] if idx < len(counts) else 0
                            if (isinstance(st, (int, float)) and st > 0) or (isinstance(cnt, (int, float)) and cnt > 0):
                                add_item(key_val, "collectible", extra={"stateFlags": st, "foundCount": cnt})

                # Section 940e954d: Discovery FlagState (robbery locations & gang operations)
                if sec_name == "940e954d" or "FlagState" in data:
                    flag_states = data.get("FlagState") or []
                    if isinstance(flag_states, list):
                        for rec in flag_states:
                            if not isinstance(rec, dict):
                                continue
                            sf = rec.get("StateFlags", 0)
                            if isinstance(sf, int) and (sf & 0x80):
                                add_item(rec.get("Name"), "discovery", extra={"stateFlags": sf})

                # Section dee848ca: Enterprises (gang operations cleared: Status & 0x800)
                if sec_name == "dee848ca":
                    ent_list = data.get("Data") or []
                    if isinstance(ent_list, list):
                        for rec in ent_list:
                            if not isinstance(rec, dict):
                                continue
                            st = rec.get("Status", 0)
                            if isinstance(st, int) and (st & 0x800):
                                add_item(rec.get("Id"), "gang_operation", extra={"status": st})

                # Section dbf71c51: DiscoverableMemoryData (DiscoverableType 3 = vehicles)
                if sec_name == "dbf71c51":
                    lists = data.get("DiscoverableMemoryData") or data.get("Discoverables") or data.get("Data") or []
                    if isinstance(lists, list):
                        for grp in lists:
                            if not isinstance(grp, dict):
                                continue
                            kind = grp.get("DiscoverableType")
                            if kind in (0, 1, 3, 5, 6):
                                hashes = grp.get("NameHashes") or []
                                flags = grp.get("Flags") or []
                                if isinstance(hashes, dict):
                                    hashes = hashes.get("$data") or []
                                if isinstance(flags, dict):
                                    flags = flags.get("$data") or []
                                if isinstance(hashes, list) and isinstance(flags, list):
                                    for vh, vf in zip(hashes, flags):
                                        key = norm_hash(vh)
                                        if key and isinstance(vf, int) and vf & 1:
                                            plain_lists.setdefault(kind, []).append((int(key, 16), vf))
                                            if kind == 3:
                                                add_item(vh, "vehicles", extra={"flags": vf})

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
    except Exception:
        pass

    try:
        import robberies

        r_res = robberies.read(jsav_bytes)
        if isinstance(r_res, dict):
            for loc in r_res.get("locations", []):
                if isinstance(loc, dict) and loc.get("fullyHit"):
                    add_item(loc.get("id"), "robbery_location", name=loc.get("label"))
    except Exception:
        pass

    try:
        import fog

        f_res = fog.read(jsav_bytes)
        if isinstance(f_res, dict):
            visited_list = [
                {"slug": nr.get("key"), "name": nr.get("name")}
                for nr in (f_res.get("namedRegions") or [])
                if isinstance(nr, dict) and (nr.get("visited") or nr.get("revealed"))
            ]
            explored_regions = {
                "visited": visited_list,
                "visitedCount": int(f_res.get("visited") or sum(1 for nr in (f_res.get("namedRegions") or []) if isinstance(nr, dict) and nr.get("visited"))),
                "totalNamed": int(f_res.get("knownNamed") or 52),
                "revealedCells": int(f_res.get("regions") or 0),
                "totalCells": int(f_res.get("mapTotal") or 889),
            }
    except Exception:
        pass

    try:
        import featurelib as fl
        import savedit

        st_res = savedit.stunts(fl.Save(jsav_bytes).text(fl.STATS))
        if isinstance(st_res, dict):
            for grp in st_res.get("groups", []):
                for key_hex in (grp.get("doneKeys") or []):
                    add_item(key_hex, "stunts")
    except Exception:
        pass

    try:
        import activities

        a_res = activities.read(jsav_bytes)
        med = a_res.get("meditation") if isinstance(a_res, dict) else None
        if isinstance(med, dict):
            for sp in (med.get("spots") or []):
                if isinstance(sp, dict) and sp.get("done"):
                    add_item(sp.get("id"), "meditations", name=sp.get("label"))
    except Exception:
        pass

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

    try:
        import weaponunlocks

        owned_kits = owned_variant_ids(weaponunlocks.fl.Save(jsav_bytes))
    except Exception:
        owned_kits = set()
        extended_progress["inventoryUnavailable"] = True

    if jsav_bytes.startswith(b"JSAV"):
        try:
            import compendium
            lists = compendium._lists(fl.Save(jsav_bytes).text(compendium.SEC))
            extended_progress["collection"] = format_collection(lists, presets, preset_ids)
            # Indexed discoveries remain authoritative even if the optional stats reader fails.
            for row in extended_progress["collection"]["vehicles"]:
                if row["id"] in preset_ids:
                    found_presets.add(preset_ids[row["id"]])
        except (fl.FeatureError, KeyError, ValueError, TypeError, IndexError):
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
                    for entry in grp.get("entries") or []:
                        if not isinstance(entry, dict) or not entry.get("id"):
                            continue
                        is_kit = str(entry.get("name") or "").lower().startswith("weaponkit_")
                        if (norm_hash(entry["id"]) in owned_kits if is_kit else entry.get("discovered") and (entry.get("flag", 1) & 1)):
                            extended_progress[gname].append(entry["id"])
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
    except Exception:
        if jsav_bytes.startswith(b"JSAV"):
            extended_progress["compendiumUnavailable"] = True

    try:
        import sidemissions

        sm_res = sidemissions.read(jsav_bytes)
        if isinstance(sm_res, dict):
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
        val = st.value(0x61F97681)
        if isinstance(val, (int, float)):
            bottles_cnt = int(val)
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
            extended_progress["savedContainers"] = saved_containers(json.loads(section))
        except (fl.FeatureError, fl.money.SaveError, KeyError, ValueError, IndexError, TypeError):
            print("Saved container records unavailable", file=sys.stderr)
    extended_progress["standouts"] = sorted(found_presets)
    extended_progress["unnamedCollectibles"] = unnamed
    return items, checklist_summary, gang_details, explored_regions, extended_progress


def parse_save_file(file_path, keys_path=None):
    with Path(file_path).open("rb") as stream:
        raw = stream.read(xboxsave.MAX_FILE + 1)
    if len(raw) > xboxsave.MAX_FILE:
        raise ValueError("Save exceeds the supported size")

    # Plaintext JSAV JSON
    stripped = raw.lstrip()
    if stripped.startswith(b"{") or raw.startswith(b"JSAV"):
        items, checklist_summary, gang_details, explored_regions, extended_progress = extract_from_jsav_bytes(raw)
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
                items, checklist_summary, gang_details, explored_regions, extended_progress = extract_from_jsav_bytes(jsav_bytes)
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
                items, checklist_summary, gang_details, explored_regions, extended_progress = extract_from_jsav_bytes(jsav_bytes)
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
                         ("magazines", "Reading material")):
        for key, site in details[group]["items"].items():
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
