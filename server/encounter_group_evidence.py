"""Read-only, conservative outcome proof for a reviewed logical encounter.

No gameplay proximity, family counters or cooldown inference. One event can
have several alternative starts; the group proof says nothing about which
location spawned. See reviewed_encounter_groups.json and Save Garage #525.
"""
import json
import re
import struct

CONTENT_TAGS = 0x8496351D
SCRIPT_FLOW = 0xD9851844
RESCUED_TAG = 0x0308B043
OVER_NODE = 0x7393EF18
RESCUED_NODE = 0xD263D73E
FAILED_NODES = {0xED699CDE, 0x5B2A230B}
GROUP_ID = "no-paws-clause"
MAX_FILE = 64 * 1024 * 1024
MAX_SECTIONS = 8192
MAX_ROWS = 100000


def _unique_pairs(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise ValueError("Duplicate JSON key")
        out[key] = value
    return out


def _invalid_constant(_):
    raise ValueError("Non-finite JSON value")


def _indexed_sections(blob):
    # Mirror the indexed JSAV bounds/order check in Lite. No plaintext fallback:
    # evidence must come from the same complete, structurally sound slot blob.
    if not isinstance(blob, bytes) or len(blob) < 16 or len(blob) > MAX_FILE or blob[:4] != b"JSAV":
        raise ValueError("Not an indexed JSAV")
    n = sum(struct.unpack_from("<II", blob, 8))
    if not 0 < n <= MAX_SECTIONS or 16 + 20 * n > len(blob):
        raise ValueError("Bad section table")
    last = 16 + 20 * n
    sections = {}
    for i in range(n):
        sec, _, _, start, size = struct.unpack_from("<IIIII", blob, 16 + i * 20)
        if start < last or start + size > len(blob):
            raise ValueError("Bad section extent")
        last = start + size
        if sec not in (CONTENT_TAGS, SCRIPT_FLOW):
            continue
        if sec in sections or not size:
            raise ValueError("Duplicate or empty evidence section")
        sections[sec] = blob[start:last].rstrip(b"\0")
    # Both sections, each once, are required even for a failed terminal.
    if set(sections) != {CONTENT_TAGS, SCRIPT_FLOW}:
        raise ValueError("Missing evidence section")
    return sections


def _path(obj, names):
    for name in names:
        if not isinstance(obj, dict):
            raise ValueError("Invalid wrapper")
        obj = obj[name]
    return obj


def _tag_id(value):
    # Save Garage documents the exact hash object, or an integral 32-bit ID.
    if type(value) is int and -(1 << 31) <= value <= 0xFFFFFFFF:
        return value & 0xFFFFFFFF
    if isinstance(value, dict) and set(value) == {"$data"}:
        h = value["$data"]
        if isinstance(h, str) and re.fullmatch(r"0x[0-9a-fA-F]{8}", h):
            return int(h[2:], 16)
    raise ValueError("Invalid tag ID")


def _node_id(value):
    # ScriptFlow rows are a signed int32, not a string, bool, or unsigned
    # number that would wrap to a coincidentally matching ID.
    if type(value) is not int or not -(1 << 31) <= value <= (1 << 31) - 1:
        raise ValueError("Invalid flow ID")
    return value & 0xFFFFFFFF


def _ids(rows, row_key, decode):
    if not isinstance(rows, list) or len(rows) > MAX_ROWS:
        raise ValueError("Invalid evidence rows")
    seen = set()
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("Invalid evidence row")
        key = decode(row[row_key])
        if key in seen:
            raise ValueError("Duplicate evidence identity")
        seen.add(key)
    return seen


def read_reviewed_encounter_groups(jsav_bytes):
    """Return positive known group states (1 encountered, 2 successful) or {}.

    Failure needs exact consumed+failure nodes, and cannot be called successful.
    Absence of proof is UNKNOWN, not explicit 0. No result can reset existing
    states or cross slot boundaries; the caller must scope validated evidence to
    this blob's slot. Genuine tag-only Xbox/VODKA outcomes can remain unknown.
    """
    try:
        sections = _indexed_sections(jsav_bytes)
        tags_doc, flow_doc = [
            json.loads(sections[sec].decode("utf-8"), object_pairs_hook=_unique_pairs,
                       parse_constant=_invalid_constant)
            for sec in (CONTENT_TAGS, SCRIPT_FLOW)
        ]
        tags = _ids(_path(tags_doc, ("$0x7a47cb05", "$0x8496351d", "$0x87fcfc4b")),
                    "$0x964561c1", _tag_id)
        nodes = _ids(_path(flow_doc, ("$0x24d043f2", "$0xd9851844", "$0x45a134ec",
                                      "$0xb1c573d9", "$0xe528edb8")),
                     "$0xe30a73b2", _node_id)
        # 289f15b1 can exist before the encounter (armed, not success).
        # a3cc9723 waiting node can remain after a genuine rescue (see #525).
        # News, post, inventory, and generic encounter counters are not evidence.
        if OVER_NODE not in nodes:
            return {}
        failed = nodes & FAILED_NODES
        if RESCUED_TAG in tags and RESCUED_NODE in nodes and not failed:
            return {GROUP_ID: 2}
        if RESCUED_TAG not in tags and RESCUED_NODE not in nodes and len(failed) == 1:
            return {GROUP_ID: 1}
        return {}
    except (ValueError, KeyError, TypeError, UnicodeError, struct.error,
            RecursionError, OverflowError):
        return {}
