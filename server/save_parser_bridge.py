#!/usr/bin/env python3
"""
Read-only bridge between the Node.js tracker server and vendor/save-garage.
Accepts a path to a temporary copy of a GTA VI save blob (ASAV container or
plaintext JSAV JSON) and outputs structured progress JSON on stdout.

Never modifies any input files.
"""

import argparse
import json
import os
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
SAVE_GARAGE_ENGINE = REPO_ROOT / "vendor" / "save-garage" / "engine"
if str(SAVE_GARAGE_ENGINE) not in sys.path:
    sys.path.insert(0, str(SAVE_GARAGE_ENGINE))

import xboxsave  # noqa: E402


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


def extract_from_jsav_bytes(jsav_bytes):
    items = []
    seen = set()
    gang_details = {}
    explored_regions = {"visited": [], "visitedCount": 0, "totalNamed": 52, "revealedCells": 0, "totalCells": 889}

    def add_item(raw_hash, category, name=None, extra=None):
        h = norm_hash(raw_hash)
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
                        "count": ln.get("count"),
                        "of": ln.get("of"),
                        "pct": ln.get("pct"),
                    }
                    for ln in cl.get("lines", [])
                    if isinstance(ln, dict)
                ],
            }
    except Exception:
        checklist_summary = None

    # 2. Direct JSON extraction for collectibles, robberies, gangs, and vehicles
    try:
        doc = json.loads(jsav_bytes.decode("utf-8", errors="replace"))
    except Exception:
        doc = None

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
                    lists = data.get("Discoverables") or data.get("Data") or []
                    if isinstance(lists, list):
                        for grp in lists:
                            if not isinstance(grp, dict):
                                continue
                            if grp.get("DiscoverableType") == 3:
                                hashes = grp.get("NameHashes") or []
                                flags = grp.get("Flags") or []
                                for idx, vh in enumerate(hashes):
                                    vf = flags[idx] if idx < len(flags) else 1
                                    if isinstance(vf, int) and vf > 0:
                                        add_item(vh, "vehicle", extra={"flags": vf})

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

    return items, checklist_summary, gang_details, explored_regions


def parse_save_file(file_path, keys_path=None):
    raw = Path(file_path).read_bytes()

    # Plaintext JSAV JSON
    stripped = raw.lstrip()
    if stripped.startswith(b"{"):
        items, checklist_summary, gang_details, explored_regions = extract_from_jsav_bytes(raw)
        return {
            "ok": True,
            "format": "jsav",
            "headerOnly": False,
            "header": None,
            "items": items,
            "checklist": checklist_summary,
            "gangDetails": gang_details,
            "exploredRegions": explored_regions,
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
                clear_len = hdr.clear_end - xboxsave.HDR
                decoded_len = hdr.decoded_end - xboxsave.HDR
                lz4_payload = raw[xboxsave.HDR : xboxsave.HDR + clear_len]
                jsav_bytes = xboxsave.lz4_decompress(lz4_payload, decoded_len)
                items, checklist_summary, gang_details, explored_regions = extract_from_jsav_bytes(jsav_bytes)
                return {
                    "ok": True,
                    "format": "asav_unencrypted",
                    "headerOnly": False,
                    "header": header_info,
                    "items": items,
                    "checklist": checklist_summary,
                    "gangDetails": gang_details,
                    "exploredRegions": explored_regions,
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
                    "note": f"ASAV header parsed; payload decode failed: {exc}",
                }

        # Encrypted ASAV: try keys if supplied
        effective_keys_path = keys_path or os.environ.get("GTA6_SAVE_KEYS")
        if effective_keys_path and Path(effective_keys_path).is_file():
            try:
                keys = xboxsave.parse_keys(Path(effective_keys_path).read_text(encoding="utf-8"))
                jsav_bytes, _ = xboxsave.decode(raw, keys)
                items, checklist_summary, gang_details, explored_regions = extract_from_jsav_bytes(jsav_bytes)
                return {
                    "ok": True,
                    "format": "asav_decrypted",
                    "headerOnly": False,
                    "header": header_info,
                    "items": items,
                    "checklist": checklist_summary,
                    "gangDetails": gang_details,
                    "exploredRegions": explored_regions,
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
                    "note": f"ASAV header parsed; decryption unavailable: {exc}",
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
            "note": "ASAV header parsed (set GTA6_SAVE_KEYS to decrypt full JSAV payload).",
        }

    return {
        "ok": False,
        "format": "unknown",
        "error": "Unrecognized save blob format (expected ASAV container or JSAV JSON).",
        "items": [],
        "gangDetails": {},
        "exploredRegions": None,
    }


def main():
    parser = argparse.ArgumentParser(description="Read-only GTA VI save parser bridge")
    parser.add_argument("save_file", help="Path to copied save file to parse")
    parser.add_argument("--keys", default=None, help="Optional path to save-garage keys file")
    args = parser.parse_args()

    try:
        result = parse_save_file(args.save_file, args.keys)
    except Exception as exc:
        result = {"ok": False, "error": str(exc), "items": []}

    sys.stdout.write(json.dumps(result) + "\n")


if __name__ == "__main__":
    main()
