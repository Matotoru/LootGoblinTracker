"""Reviewed named ordinary races: strict same-save ContentPools winner records.

Missing/uncertain rows are UNKNOWN, never negative. No live or proximity credit.
"""
import json
from pathlib import Path
import struct
import strict_save_stats as schema
from content_pool_observations import (
    CONTENT_POOLS_SECTION, MAX_SECTION_BYTES, read_content_pool_observations,
)

REVIEWED = {
    "race-055": ("bfaffcf7", "f7949ba031801858", "Gellhorn Raceway - Rallycross Loop"),
    "race-033": ("1f34d7c2", "b4c5250b56b188b5", "Gellhorn Raceway - Long Loop CCW"),
    "race-040": ("84f50707", "073db72cc4be67cf", "Hit 'N' Run VC - Mural Tour"),
    "race-041": ("84f50707", "51ea731d0b863717", "Hit 'N' Run VC - Beach Blast"),
    "race-047": ("84f50707", "217d11ce3ac927da", "Hit 'N' Run VC - Port Cruise"),
    'race-028': ('bfaffcf7', 'fbd7277e06c18012', 'Gellhorn Raceway - Intermediate Loop CCW'),
    'race-012': ('9ec1083f', 'f43f3021e0dbc8bf', 'Thrillbilly Mud Club - Figure 8 Blitz'),
    'race-022': ('9ec1083f', '42c6ae00df2569c1', 'Thrillbilly Mud Club - Sludge Rush'),
    'race-052': ('1db1d389', 'd2181c3f37b3643d', 'Boone Speedway - Oval'),
    'race-053': ('1db1d389', 'f6e91b256883cd3b', 'Boone Speedway - Figure 8'),
}
ANCHORS = {
    'race-055': (-6703.9, 2337.6),
    'race-033': (-6819.2, 2240),
    'race-040': (-627.2, 1942.4),
    'race-041': (1430.4, 1324.8),
    'race-047': (681.6, -1840),
    'race-028': (-6729.6, 2348.8),
    'race-012': (-3923.2, 4995.2),
    'race-022': (-4041.6, 4694.4),
    'race-052': (-3193.6, -3481.6),
    'race-053': (-3187.2, -3484.8),
}
RESULTS = frozenset(("5bf7f75e", "afe8c284", "7437b693", "6d65fff1"))
MAX_FILE = 64 * 1024 * 1024
MAX_SECTIONS = 8192


def _section(blob, wanted=CONTENT_POOLS_SECTION):
    if type(blob) is not bytes or not 16 <= len(blob) <= MAX_FILE or blob[:4] != b"JSAV":
        raise ValueError("Invalid indexed JSAV")
    n = sum(struct.unpack_from("<II", blob, 8))
    end = 16 + 20 * n
    if not 0 < n <= MAX_SECTIONS or end > len(blob):
        raise ValueError("Invalid section table")
    found = None
    for i in range(n):
        sec, _, _, start, size = struct.unpack_from("<IIIII", blob, 16 + i * 20)
        if start < end or start + size > len(blob):
            raise ValueError("Invalid section extent")
        end = start + size
        if sec == wanted:
            if found is not None or not 0 < size <= MAX_SECTION_BYTES:
                raise ValueError("Duplicate or invalid ContentPools section")
            found = blob[start:end]
    if found is None:
        raise ValueError("Missing ContentPools")
    return found


LONG_STAT = dict(base="2984a514", qualifier="aad55c3d", owner="5b5eeffe", type="u32")


def positive_race_stat_qualifiers(blob):
    """Read all exact story000 raceswon typed positives in one scan."""
    try:
        raw = _section(blob, 0x0635cbd9)
        schema.validate_stats_section(raw)
        root = json.loads(raw.decode("utf-8"), object_pairs_hook=schema._unique_pairs,
                          parse_constant=schema._reject_constant, parse_float=schema._finite_float)["$0x7a47cb05"]["$0x0635cbd9"]
        tables = [[int(v) & 0xffffffff for v in schema._vector(root[k])] for k in schema.TABLES]
        base,owner=int(LONG_STAT["base"],16),int(LONG_STAT["owner"],16)
        hits = {}
        for field, family in schema.GROUP_TYPES.items():
            if field not in root:
                continue
            cols = [schema._vector(root[field][k]) for k in (*schema.INDEXES,schema.VALUES)]
            for a,b,c,val in zip(*cols,strict=True):
                if tables[0][a]==base and tables[2][c]==owner:
                    key=f"{tables[1][b]:08x}"
                    hits.setdefault(key,[]).append((family,val))
        return {key for key,rows in hits.items() if len(rows)==1 and rows[0][0]=="u32" and type(rows[0][1]) is int and 0<rows[0][1]<=0xffffffff}
    except (ValueError, KeyError, TypeError, UnicodeError, IndexError, struct.error,
            RecursionError, OverflowError, AttributeError):
        return set()


def exact_positive_race_stat(blob, required=LONG_STAT, stat_reader=None):
    if (required.get("base"),required.get("owner"),required.get("type")) != ("2984a514","5b5eeffe","u32"):
        return False
    return required.get("qualifier") in (stat_reader() if stat_reader else positive_race_stat_qualifiers(blob))


def reviewed_race_pool_flags(blob, descriptor=None, stat_reader=None):
    """Positive-only proof for reviewed named race identities (no raw keys returned)."""
    try:
        if descriptor is None:
            descriptor = json.loads(Path(__file__).with_name("reviewed_race_pool_links.json").read_text(encoding="utf-8"))
        if descriptor.get("version") != 1 or set(descriptor["requiredUnlocks"]) != RESULTS:
            return {}
        if not isinstance(descriptor["rows"], list):
            return {}
        rows = {}
        for row in descriptor["rows"]:
            pin = row.get("id")
            if pin not in REVIEWED or pin in rows:
                return {}
            pool, content, title = REVIEWED[pin]
            if (row.get("pool") != pool or row.get("contentId") != content or row.get("title") != title or
                    row.get("rule") != "exact-race-content-first-and-cumulative-results" or
                    row.get("status") != "verified" or row.get("category") != "races" or
                    row.get("identityScope") != "race-title-series" or row.get("gpsVerified") is not False or
                    tuple(row.get("legacyXY",())) != ANCHORS[pin]):
                return {}
            if (pin == "race-033" and row.get("requiredStat") != LONG_STAT or
                    pin != "race-033" and "requiredStat" in row):
                return {}
            rows[pin] = (pool, content)
        if set(rows) != set(REVIEWED):
            return {}
        obs = read_content_pool_observations(_section(blob))
        return {pin: True for pin, (pool, content) in rows.items()
                if all((pool, content, result) in obs for result in RESULTS) and
                (pin != "race-033" or exact_positive_race_stat(blob,stat_reader=stat_reader))}
    except (ValueError, KeyError, TypeError, UnicodeError, struct.error,
            RecursionError, OverflowError, AttributeError, OSError):
        return {}
