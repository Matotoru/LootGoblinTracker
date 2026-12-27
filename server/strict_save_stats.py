"""Validate raw indexed STATS before vendor hash masking/JSON normalization.

The exact game column and group names are Save Garage savedit.py GROUP_TYPES,
STAT_PATH, T_BASE/T_QUAL/T_OWNER, K_BASE/K_QUAL/K_OWNER/K_VAL. Unknown extra
fields and groups are not interpreted. Existing per-stat duplicate row and
success-state rules remain in the tracker; this checks the raw schema only.
"""
import json
import math
import re


TABLES = ("$0x50983a95", "$0x592f1d24", "$0xe93457ea")  # base, qualifier, owner hashes
INDEXES = ("$0x92f37a48", "$0x4d20ff5b", "$0x46be9d78")
VALUES = "$0x450ce2f0"
GROUP_TYPES = {
    "$0x085ee24c": "int32", "$0x0d49085d": "float", "$0x77096582": "bool",
    "$0x21b27639": "bool", "$0x456ae73c": "u8", "$0xa17a2c2b": "int16",
    "$0x40ee3695": "u32", "$0x97232209": "int64", "$0x35e4daa8": "int64",
}


def _unique_pairs(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError("Duplicate JSON object key in indexed evidence")
        obj[key] = value
    return obj


def _reject_constant(_):
    raise ValueError("Non-finite indexed evidence value")


def _finite_float(token):
    value = float(token)
    if not math.isfinite(value):
        raise ValueError("Non-finite indexed evidence value")
    return value


def _vector(value):
    # The game stores both direct arrays and typed array wrappers; empty
    # typed-array descriptors can omit $data, as in the actual vendor reader.
    if value is None:
        return []
    if isinstance(value, dict):
        if "$data" not in value and "$content" in value:
            return []
        value = value.get("$data")
    if not isinstance(value, list):
        raise ValueError("Invalid indexed STATS vector")
    return value


def _raw_hash(value):
    return type(value) is int and -(1 << 31) <= value <= (1 << 32) - 1


def _valid_value(value, family):
    if family == "bool":
        return type(value) is bool
    if family == "float":
        if type(value) not in (int, float):
            return False
        try:
            return math.isfinite(value)
        except OverflowError:
            return False
    # The game writes integral token values in all other typed groups. Do not
    # impose an undocumented tighter value range on unrelated statistics; the
    # actual completion rule still validates its own terminal state below.
    return type(value) is int


def validate_stats_section(raw_bytes):
    """Return None on structurally valid raw STATS; raise ValueError otherwise.

    Call only at the validated indexed save section-table boundary; this is
    not a replacement for the independent terminal state/owner/route proof.
    """
    try:
        doc = json.loads(raw_bytes.decode("utf-8"), object_pairs_hook=_unique_pairs,
                         parse_constant=_reject_constant, parse_float=_finite_float)
        root = doc["$0x7a47cb05"]["$0x0635cbd9"]
    except (UnicodeError, KeyError, TypeError, RecursionError, AttributeError) as exc:
        raise ValueError("Invalid indexed STATS wrapper") from exc
    if not isinstance(root, dict):
        raise ValueError("Invalid indexed STATS wrapper")
    tables = [_vector(root.get(key)) for key in TABLES]
    if not all(_raw_hash(value) for table in tables for value in table):
        raise ValueError("Invalid indexed STATS hash")
    for key, family in GROUP_TYPES.items():
        if key not in root:
            continue
        group = root[key]
        if not isinstance(group, dict):
            raise ValueError("Invalid indexed STATS group")
        indexes = [_vector(group.get(name)) for name in INDEXES]
        values = _vector(group.get(VALUES))
        if any(len(column) != len(values) for column in indexes):
            raise ValueError("Incomplete indexed STATS columns")
        if not all(type(value) is int and 0 <= value < len(table)
                   for column, table in zip(indexes, tables) for value in column):
            raise ValueError("Invalid indexed STATS index")
        if not all(_valid_value(value, family) for value in values):
            raise ValueError("Invalid indexed STATS typed value")


# Exact vendor collectibles2.COLs plus legacy field aliases understood by Lite.
# Unsupported optional columns/tables remain opaque, and missing supported
# vectors do not invent an authoritative empty table.
COLLECTIBLE_TABLES = (
    ("$0xbc515b02", "bc515b02", "0xbc515b02", "UniqueCollectibles"),
    ("$0xa474d047", "a474d047", "0xa474d047", "InfiniteCollectibles"),
)
COLLECTIBLE_FIELDS = (
    (("$0x2c99b768", "2c99b768", "0x2c99b768", "keys"), "hash"),
    (("$0xa7cc5745", "a7cc5745", "0xa7cc5745", "timestampsSec"), "timestamp"),
    (("$0xcab27d5f", "cab27d5f", "0xcab27d5f", "stateFlags"), "flags"),
    (("$0x69e24cfe", "69e24cfe", "0x69e24cfe", "foundCounts"), "count"),
    (("$0x9607f9af", "9607f9af", "0x9607f9af", "turnedInCounts"), "count"),
)


def _one_alias(obj, names):
    present = [key for key in names if key in obj]
    if len(present) > 1:
        raise ValueError("Duplicate indexed collectible alias")
    return present[0] if present else None


def _valid_collectible_value(value, family):
    if family == "hash":
        return _raw_hash(value)
    maximum = {"timestamp": (1 << 64) - 1, "flags": 255, "count": (1 << 32) - 1}[family]
    return type(value) is int and 0 <= value <= maximum


def validate_collectibles_section(raw_bytes):
    """Reject raw indexed collectible aliases/types before vendor int() & M32.

    This checks supplied vectors only; the vendor reader still independently
    requires a complete native table schema/row count for acquisition proof.
    A legitimate duplicated meteorite row remains handled by the separate
    exact identity check, not by this raw schema validator.
    """
    try:
        doc = json.loads(raw_bytes.decode("utf-8"), object_pairs_hook=_unique_pairs,
                         parse_constant=_reject_constant, parse_float=_finite_float)
        root = doc["$0x7a47cb05"]["$0xe4fcc5fa"]
    except (UnicodeError, KeyError, TypeError, RecursionError, AttributeError) as exc:
        raise ValueError("Invalid indexed collectible wrapper") from exc
    validate_collectible_block(root, indexed=True)


def validate_collectible_block(root, indexed):
    """Same raw width/alias/parallel-column guard for native and legacy exports.
    Plain exports additionally allow explicitly formatted hex hash strings.
    """
    if not isinstance(root, dict):
        raise ValueError("Invalid collectible wrapper")
    for table_aliases in COLLECTIBLE_TABLES:
        name = _one_alias(root, table_aliases)
        if name is None:
            continue
        table = root[name]
        if not isinstance(table, dict):
            raise ValueError("Invalid indexed collectible table")
        lengths = set()
        for aliases, family in COLLECTIBLE_FIELDS:
            field = _one_alias(table, aliases)
            if field is None:
                continue
            if not indexed and table[field] is None:
                raise ValueError("Malformed plaintext collectible column")
            column = _vector(table[field])
            lengths.add(len(column))
            if not all(_valid_collectible_value(value, family) or
                       (not indexed and family == "hash" and isinstance(value, str) and
                        re.fullmatch(r"(?:\$?0[xX])?[0-9a-fA-F]{1,8}", value.strip()))
                       for value in column):
                raise ValueError("Invalid collectible value")
        if len(lengths) > 1:
            raise ValueError("Incomplete indexed collectible columns")
# DiscoverableMemoryData: actual compendium.py K_LIST/K_TYPE/K_NAMES/K_FLAGS.
# Each kind has one parallel name/flag vector, no duplicate identity.
_DISC_KEYS = ("$0x1b02caf4", "$0x53786a88", "$0x872289a1", "$0x4b621302")


def decode_strict_progress_json(raw_bytes):
    """Preserve raw JSON type and refuse conflicting repeated object fields."""
    return json.loads(raw_bytes.decode("utf-8"), object_pairs_hook=_unique_pairs,
                      parse_constant=_reject_constant, parse_float=_finite_float)


def _discovery_vector(value, indexed):
    if isinstance(value, dict):
        if "$data" not in value and "$content" in value:
            return []
        value = value.get("$data")
    elif indexed:
        # Native _lists expects a typed vector wrapper, not plain aliases.
        raise ValueError("Invalid indexed discovery vector")
    if not isinstance(value, list):
        raise ValueError("Invalid discovery vector")
    return value


def _discovery_hash(value, indexed):
    if _raw_hash(value):
        return value & 0xFFFFFFFF
    if not indexed and isinstance(value, str):
        import re
        if re.fullmatch(r"(?:0[xX])?[0-9a-fA-F]{1,8}", value.strip()):
            return int(value, 16)
    raise ValueError("Invalid discovery identity")


def _validate_discovery_groups(groups, indexed):
    if not isinstance(groups, list):
        raise ValueError("Invalid discoverable group list")
    _, kind_key, hash_key, flag_key = _DISC_KEYS if indexed else (None, "DiscoverableType", "NameHashes", "Flags")
    seen_kinds = set()
    for group in groups:
        if not isinstance(group, dict):
            raise ValueError("Invalid discoverable group")
        kind = group.get(kind_key)
        if type(kind) is not int or not 0 <= kind <= 6 or kind in seen_kinds:
            raise ValueError("Invalid or duplicate discoverable group type")
        seen_kinds.add(kind)
        hashes = _discovery_vector(group.get(hash_key), indexed)
        flags = _discovery_vector(group.get(flag_key), indexed)
        if len(hashes) != len(flags):
            raise ValueError("Incomplete discoverable state")
        seen = set()
        for value, flag in zip(hashes, flags):
            h = _discovery_hash(value, indexed)
            if h in seen:
                raise ValueError("Duplicate discoverable identity")
            seen.add(h)
            if type(flag) is not int or not 0 <= flag <= 0xFFFFFFFF:
                raise ValueError("Invalid discoverable flag")


def validate_discovery_section(raw_bytes):
    """Reject duplicate/aliased or malformed indexed compendium proof."""
    try:
        root = decode_strict_progress_json(raw_bytes)["$0x7a47cb05"]["$0xdbf71c51"]
    except (UnicodeError, KeyError, TypeError, RecursionError, AttributeError) as exc:
        raise ValueError("Invalid indexed discoverable wrapper") from exc
    if not isinstance(root, dict):
        raise ValueError("Invalid indexed discoverable wrapper")
    # Optional section placeholders are not authoritative empty groups.
    if _DISC_KEYS[0] in root:
        _validate_discovery_groups(root[_DISC_KEYS[0]], True)


def validate_plain_discovery_block(data):
    """Accept legacy vector/hash encodings without accepting aliases/duplicates."""
    if not isinstance(data, dict):
        raise ValueError("Invalid plaintext discoverable block")
    key = _one_alias(data, ("DiscoverableMemoryData", "Discoverables", "Data"))
    if key is not None:
        _validate_discovery_groups(_discovery_vector(data[key], False), False)
