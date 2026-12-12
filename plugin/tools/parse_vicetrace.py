#!/usr/bin/env python3
"""Parse ViceHook v0.6.0 ViceTrace.log to extract candidate 64-bit pickup/collectible
native IDs and update pickup_natives.ini and/or pickup_natives.json.

Supported ViceTrace.log formats (from vendor/vicehook/src/trace.cpp):
  [HH:MM:SS.mmm] thread 12  COLLECTABLE::_COLLECTABLE_GET_PICKUP_ITEM(...) -> ...
  [HH:MM:SS.mmm] find arg0  thread 12  _0x102D596C28D54642(...) -> ...
  [HH:MM:SS.mmm]        42        4.2/s  _0x102D596C28D54642
  [HH:MM:SS.mmm] trace off: _0x102D596C28D54642 called 3 times, 2 distinct calls logged
"""

from __future__ import annotations

import argparse
import dataclasses
import json
import pathlib
import re
import sys
from typing import Dict, List, Optional, Tuple

KEYWORDS = (
    "PICKUP",
    "COLLECT",
    "DISCOVER",
    "STASH",
    "TREASURE",
    "REWARD",
    "AWARD",
    "UNLOCK",
    "PACKAGE",
    "TURNED_IN",
)

# Matches _0x<16 hex digits> or 0x<16 hex digits>
HEX64_RE = re.compile(r"(?:_)?(0[xX][0-9A-Fa-f]{16})\b")

# Matches ViceHook thread call lines:
# [12:34:56.789] thread 5  NAME_OR_HEX(args) -> ret
# [12:34:56.789] find arg0  thread 5  NAME_OR_HEX(args) -> ret
CALL_LINE_RE = re.compile(
    r"^\[\d{2}:\d{2}:\d{2}\.\d{3}\]\s+(?P<find>find\s+[^t]+?\s+)?thread\s+\-?\d+\s+"
    r"(?P<symbol>[A-Za-z0-9_:]+)\s*\((?P<args>[^)]*)\)"
)

# Matches count report lines:
# [12:34:56.789]           12       1.2/s  SYMBOL
COUNT_LINE_RE = re.compile(
    r"^\[\d{2}:\d{2}:\d{2}\.\d{3}\]\s+(?P<calls>\d+)\s+[\d.]+/s\s+(?P<symbol>[A-Za-z0-9_:]+)\s*$"
)


@dataclasses.dataclass
class CandidateNative:
    native_id: str
    name: str
    category: str = "collectible"
    item_arg_index: int = 0
    hits: int = 0
    from_find: bool = False


def load_native_name_map(catalog_path: Optional[pathlib.Path]) -> Dict[str, str]:
    """Build UPPERCASE_NAME -> 0x16HEX lookup from VISE's natives.1.0.2.1.json if available."""
    mapping: Dict[str, str] = {}
    if not catalog_path or not catalog_path.is_file():
        return mapping
    try:
        data = json.loads(catalog_path.read_text(encoding="utf-8"))
        entries = data.get("natives", data) if isinstance(data, dict) else data
        if isinstance(entries, list):
            for entry in entries:
                if not isinstance(entry, dict):
                    continue
                name = str(entry.get("name", "")).strip()
                h = str(entry.get("hash", "")).strip()
                if name and h.lower().startswith("0x"):
                    norm_h = "0x" + h[2:].upper().zfill(16)
                    mapping[name.upper()] = norm_h
                    if "::" in name:
                        short = name.split("::", 1)[1].upper()
                        mapping.setdefault(short, norm_h)
    except Exception:
        pass
    return mapping


def is_pickup_keyword(name: str) -> bool:
    upper = name.upper()
    return any(kw in upper for kw in KEYWORDS)


def parse_vicetrace_text(
    text: str,
    name_to_hash: Optional[Dict[str, str]] = None,
    include_unknown_hex: bool = True,
) -> List[CandidateNative]:
    """Parse ViceTrace.log content and return ranked candidate 64-bit native IDs."""
    name_to_hash = name_to_hash or {}
    candidates: Dict[str, CandidateNative] = {}

    def record(native_id: str, name: str, count: int, from_find: bool) -> None:
        norm_id = "0x" + native_id[2:].upper().zfill(16)
        existing = candidates.get(norm_id)
        if existing is None:
            cat = "pickup" if "PICKUP" in name.upper() else "collectible"
            candidates[norm_id] = CandidateNative(
                native_id=norm_id,
                name=name,
                category=cat,
                item_arg_index=-1 if "GET_PICKUP" in name.upper() else 0,
                hits=count,
                from_find=from_find,
            )
        else:
            existing.hits += count
            if from_find:
                existing.from_find = True
            if existing.name.startswith("_0x") and not name.startswith("_0x"):
                existing.name = name

    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue

        m_call = CALL_LINE_RE.match(line)
        if m_call:
            sym = m_call.group("symbol")
            from_find = bool(m_call.group("find"))
            m_hex = HEX64_RE.fullmatch(sym)
            if m_hex:
                if from_find or include_unknown_hex:
                    record(m_hex.group(1), sym, 1, from_find)
            elif from_find or is_pickup_keyword(sym):
                resolved = name_to_hash.get(sym.upper())
                if resolved:
                    record(resolved, sym, 1, from_find)
            continue

        m_cnt = COUNT_LINE_RE.match(line)
        if m_cnt:
            sym = m_cnt.group("symbol")
            calls = int(m_cnt.group("calls"))
            m_hex = HEX64_RE.fullmatch(sym)
            if m_hex and include_unknown_hex and calls <= 20:
                # Low-frequency unnamed natives during a pickup capture are strong candidates.
                record(m_hex.group(1), sym, calls, False)
            elif is_pickup_keyword(sym):
                resolved = name_to_hash.get(sym.upper())
                if resolved:
                    record(resolved, sym, calls, False)

    ranked = list(candidates.values())
    ranked.sort(key=lambda c: (not c.from_find, not is_pickup_keyword(c.name), -c.hits, c.native_id))
    return ranked


def update_ini_file(ini_path: pathlib.Path, candidates: List[CandidateNative]) -> int:
    """Append newly discovered candidate native IDs to pickup_natives.ini without duplicates."""
    existing_ids = set()
    content = ""
    if ini_path.is_file():
        content = ini_path.read_text(encoding="utf-8")
        for m in HEX64_RE.finditer(content):
            existing_ids.add("0x" + m.group(1)[2:].upper().zfill(16))
    else:
        content = "[pickup_natives]\n"

    added = 0
    lines_to_add: List[str] = []
    for c in candidates:
        if c.native_id in existing_ids:
            continue
        lines_to_add.append(f"{c.native_id} = {c.category},{c.item_arg_index},{c.name},0")
        existing_ids.add(c.native_id)
        added += 1

    if lines_to_add:
        if content and not content.endswith("\n"):
            content += "\n"
        content += "\n".join(lines_to_add) + "\n"
        ini_path.parent.mkdir(parents=True, exist_ok=True)
        ini_path.write_text(content, encoding="utf-8")
    return added


def update_json_file(json_path: pathlib.Path, candidates: List[CandidateNative]) -> int:
    """Merge newly discovered candidate native IDs into pickup_natives.json without duplicates."""
    if json_path.is_file():
        data = json.loads(json_path.read_text(encoding="utf-8"))
    else:
        data = {"schema_version": 1, "game_build": "1.0.2.1", "natives": []}

    natives_list = data.setdefault("natives", [])
    existing_ids = {
        "0x" + str(entry.get("native_id", ""))[2:].upper().zfill(16)
        for entry in natives_list
        if isinstance(entry, dict) and str(entry.get("native_id", "")).lower().startswith("0x")
    }

    added = 0
    for c in candidates:
        if c.native_id in existing_ids:
            continue
        natives_list.append(
            {
                "native_id": c.native_id,
                "name": c.name,
                "category": c.category,
                "item_arg_index": c.item_arg_index,
                "arg_is_string": False,
            }
        )
        existing_ids.add(c.native_id)
        added += 1

    if added > 0 or not json_path.is_file():
        json_path.parent.mkdir(parents=True, exist_ok=True)
        json_path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    return added


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Extract candidate 64-bit pickup native IDs from ViceHook ViceTrace.log."
    )
    parser.add_argument("trace_log", type=pathlib.Path, help="Path to ViceTrace.log")
    parser.add_argument("--ini", type=pathlib.Path, help="Optional pickup_natives.ini to update")
    parser.add_argument("--json", type=pathlib.Path, help="Optional pickup_natives.json to update")
    parser.add_argument(
        "--catalog",
        type=pathlib.Path,
        default=pathlib.Path(__file__).resolve().parents[2]
        / "vendor"
        / "vise"
        / "profiles"
        / "natives.1.0.2.1.json",
        help="Path to VISE natives.1.0.2.1.json for resolving symbolic names to 64-bit hashes",
    )
    parser.add_argument("--dry-run", action="store_true", help="Print candidates without modifying files")
    args = parser.parse_args(argv)

    if not args.trace_log.is_file():
        print(f"Error: trace log not found: {args.trace_log}", file=sys.stderr)
        return 1

    name_map = load_native_name_map(args.catalog)
    text = args.trace_log.read_text(encoding="utf-8", errors="replace")
    candidates = parse_vicetrace_text(text, name_to_hash=name_map)

    print(f"Found {len(candidates)} candidate pickup/collectible native(s):")
    for c in candidates:
        tag = " [trace find]" if c.from_find else ""
        print(f"  {c.native_id}  ({c.hits} hits)  {c.name}  [{c.category}]{tag}")

    if not args.dry_run:
        if args.ini:
            n_ini = update_ini_file(args.ini, candidates)
            print(f"Updated {args.ini}: +{n_ini} entries")
        if args.json:
            n_json = update_json_file(args.json, candidates)
            print(f"Updated {args.json}: +{n_json} entries")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
