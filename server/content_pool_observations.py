"""Read exact ContentPools observations from an already decoded indexed save section.

No file access, mutation, route mapping, or completion inference.
"""

import json
import math
import re

CONTENT_POOLS_SECTION = 0xba7a26ca
MAX_SECTION_BYTES = 8 * 1024 * 1024
MAX_POOLS = 8192
MAX_PAIRS = 100000
MAX_CONTENT_ID = (1 << 64) - 1
HEX32 = re.compile(r"0[xX]([0-9a-fA-F]{8})", re.ASCII)


def _require(condition):
    if not condition:
        raise ValueError("Invalid or ambiguous ContentPools evidence")


def _unique_object(items):
    result = {}
    for key, value in items:
        _require(key not in result)
        result[key] = value
    return result


def _finite_float(value):
    number = float(value)
    _require(math.isfinite(number))
    return number


def _invalid_constant(_):
    raise ValueError("Invalid ContentPools JSON constant")


def _hex32(value):
    match = HEX32.fullmatch(value) if type(value) is str else None
    _require(match is not None and match[1] != "00000000")
    return match[1].lower()


def read_content_pool_observations(raw):
    """Return {(pool8, content_id16, unlock8): 'present'} or reject the family.

    Pool unlocks and other metadata are deliberately not exposed. A missing
    row is not a negative result, even in a structurally valid section.
    """
    _require(type(raw) is bytes and 0 < len(raw) <= MAX_SECTION_BYTES)
    doc = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_object,
                     parse_constant=_invalid_constant, parse_float=_finite_float)
    for field in ("$0x24d043f2", "$0xba7a26ca", "$0x86ed7191"):
        _require(type(doc) is dict and field in doc)
        doc = doc[field]
    _require(type(doc) is list and len(doc) <= MAX_POOLS)
    pools, result = set(), {}
    for state in doc:
        _require(type(state) is dict and "$key" in state and "$0xee18971a" in state)
        pool = _hex32(state["$key"])
        _require(pool not in pools)
        pools.add(pool)
        pairs = state["$0xee18971a"]
        _require(type(pairs) is list and len(pairs) <= MAX_PAIRS - len(result))
        for pair in pairs:
            _require(type(pair) is dict and "$0x7ba4461c" in pair and "$0x98bab591" in pair)
            content = pair["$0x7ba4461c"]
            _require(type(content) is int and 0 < content <= MAX_CONTENT_ID)
            unlock = pair["$0x98bab591"]
            _require(type(unlock) is dict and set(unlock) == {"$data"})
            identity = (pool, f"{content:016x}", _hex32(unlock["$data"]))
            _require(identity not in result)
            result[identity] = "present"
    return result
