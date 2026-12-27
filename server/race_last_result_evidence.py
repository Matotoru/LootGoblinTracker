"""Strict exact authored ordinary race last-result flags, positive only."""
import json
import re
import struct
from pathlib import Path
import strict_save_stats as schema
from race_pool_evidence import _section, exact_positive_race_stat, positive_race_stat_qualifiers

REVIEWED = {
    'race-042': ('b4c441aa', 'da4f7892', "Hit 'N' Run VC - Rialto Run", (1427.2, 1324.8)),
    'race-046': ('6fcc02f7', '000f1bce', "Hit 'N' Run VC - The Tunnel", (681.6, -1836.8)),
    'race-044': ('19875667', '2c20f3e9', "Hit 'N' Run VC - Freeway Run", (-1318.4, -422.4)),
    'race-043': ('a798728b', 'd98ecec6', "Hit 'N' Run VC - Airport Run", (-1315.2, -422.4)),
    'race-039': ('7a5097fc', '84e42572', "Hit 'N' Run VC - Little Cuba Run", (-633.6, 1945.6)),
    'race-030': ('998aaf1c', '6cd1fe6e', 'Gellhorn Raceway - Basic Loop', (-6732.8, 2342.4)),
    'race-029': ('857486f0', 'e0e6e696', 'Gellhorn Raceway - Short Loop', (-6729.6, 2345.6)),
    'race-027': ('6a5650b4', '3b901beb', 'Gellhorn Raceway - Long Loop', (-6726.4, 2348.8)),
    'race-034': ('cfc91b9c', 'd77653bd', 'Gellhorn Raceway - Short Loop CCW', (-6822.4, 2236.8)),
    'race-032': ('eb50d2ab', '7a0c18ea', 'Gellhorn Raceway - Full Loop CCW', (-6816, 2246.4)),
    'race-037': ('b3206247', 'd228c91a', 'Gellhorn Raceway - Intermediate Loop', (-6848, 2211.2)),
    'race-035': ('a2d1c1aa', '8497adf9', 'Gellhorn Raceway - Full Loop', (-6844.8, 2214.4)),
    'race-021': ('e19ad6f9', 'f9a64e09', 'Thrillbilly Mud Club - Dirt Slam', (-4038.4, 4694.4)),
    'race-020': ('fd7c8ebc', '2933ad1b', 'Thrillbilly Mud Club - Muck Scramble', (-4038.4, 4697.6)),
    'race-019': ('2cc46d4b', '16608775', 'Thrillbilly Mud Club - Hog Hustle', (-4038.4, 4700.8)),
    'race-018': ('c5ef1fa2', 'ed3bb534', 'Thrillbilly Mud Club - Big Mud', (-4035.2, 4704)),
    'race-011': ('0e56e76a', '63411b5d', 'Thrillbilly Mud Club - Skid Loop', (-3926.4, 4995.2)),
    'race-004': ('76ead056', '40269e2d', 'Animal Crackers - Red Canyon Run', (-5766.4, 6601.6)),
    'race-005': ('553e0d01', 'f1d3963f', 'Animal Crackers - Farm Tour', (-5763.2, 6601.6)),
    'race-003': ('e8c6312b', '43f75d30', 'Animal Crackers - Strip Mine', (-3132.8, 6995.2)),
    'race-002': ('a9118e7d', '87f8c287', 'Animal Crackers - Mountainside', (-3126.4, 7001.6)),
    'race-007': ('e20aa69c', '5425fbec', 'Animal Crackers - Golf Tour', (-1443.2, 6528)),
    'race-006': ('8eb4ffea', '5f0711b2', 'Animal Crackers - Log Jam', (-1436.8, 6528)),
    'race-048': ('b560d7e6', '4d136c41', 'Animal Crackers - Wetlands Circuit', (-4700.8, -2460.8)),
    'race-049': ('aff8c279', '29ffa7a0', 'Animal Crackers - Landfill', (-4694.4, -2464)),
    'race-016': ('af734146', '042f3891', 'Ambrosia Raceway - Oval', (-2896, 4828.8)),
    'race-017': ('d72fc000', '90bb8f51', 'Ambrosia Raceway - Figure 8', (-2889.6, 4825.6)),
    'race-045': ('4e240f35', '1773e809', "Hit 'N' Run VC - Shoreline", (-1321.6, -425.6)),
    'race-023': ('f3b0fb25', '0853eb64', 'Thrillbilly Mud Club - Trash Dash', (-4041.6, 4691.2)),
}
FALLBACK = {'race-042': 'd88ca927', 'race-046': '45ed32eb', 'race-044': 'ba1e9b50', 'race-043': '3cb1207f', 'race-039': '62fc6d09', 'race-030': 'cd8a21a6', 'race-029': 'bf54853b', 'race-027': 'e2b74c00', 'race-034': '39ef7a77', 'race-032': '1759b54c', 'race-037': '40500734', 'race-035': 'b9dffa52', 'race-021': '1545ad16', 'race-020': '7a88f79b', 'race-019': '4849131c', 'race-018': '3bc1fa0e', 'race-011': 'e9bf7da0', 'race-004': '3a97b294', 'race-005': '520f3da1', 'race-003': 'f2f6f630', 'race-002': '959544ac', 'race-007': '063f3aef', 'race-006': 'a9710164', 'race-048': '2df90ee6', 'race-049': 'dc4de70d', 'race-016': 'ecd5c9f9', 'race-017': 'fc237a04', 'race-045': 'c85c8052', 'race-023': 'ff7f818a'}
RESULT_ENUMS = frozenset(("6d65fff1","7437b693","afe8c284","5bf7f75e","d56f86b2"))
SIGNED_RESULTS = frozenset(int(x,16)-(1<<32) if int(x,16)>=(1<<31) else int(x,16) for x in RESULT_ENUMS)
FIRST = 0x6d65fff1
HEX = re.compile(r"0[xX]([0-9a-fA-F]{8})", re.ASCII)
HEADER = dict(version=1, requiredFirstPlace="6d65fff1", section="c5c89169",
              wrapper="45a134ec", list="0924889d", typedKey="6098a50e", typedValue="f4e53011")

def reviewed_race_last_result_flags(blob, descriptor=None, stat_reader=None):
    """Return exact positive flags. First-place or exact cumulative typed stat with recognized same-save result."""
    try:
        if descriptor is None:
            descriptor = json.loads(Path(__file__).with_name("reviewed_race_last_result_links.json").read_text(encoding="utf-8"))
        if any(descriptor.get(k) != v for k,v in HEADER.items()) or type(descriptor.get("rows")) is not list or set(descriptor.get("fallbackResultEnums",()))!=RESULT_ENUMS:
            return {}
        rows = {}
        for r in descriptor["rows"]:
            pin = r.get("id")
            if pin not in REVIEWED or pin in rows:
                return {}
            if (r.get("resultKey"),r.get("authoredCourseId"),r.get("title"),tuple(r.get("legacyXY",()))) != REVIEWED[pin]:
                return {}
            if (r.get("category") != "races" or r.get("status") != "verified" or r.get("gpsVerified") is not False
                or r.get("identityScope") != "race-title-series" or r.get("rule") != "exact-race-last-result-first"):
                return {}
            required=dict(base="2984a514",qualifier=FALLBACK[pin],owner="5b5eeffe",type="u32")
            if r.get("fallbackStat") != required:
                return {}
            rows[pin] = r["resultKey"]
        if set(rows) != set(REVIEWED):
            return {}
        results=read_last_results(blob)
        positive={pin:True for pin,key in rows.items() if results.get(key)==FIRST}
        candidates=[pin for pin,key in rows.items() if pin not in positive and results.get(key) in SIGNED_RESULTS]
        if candidates:
            qualifiers=stat_reader() if stat_reader else positive_race_stat_qualifiers(blob)
            positive.update({pin:True for pin in candidates if FALLBACK[pin] in qualifiers})
        return positive
    except (ValueError, KeyError, TypeError, UnicodeError, RecursionError, OverflowError, AttributeError, OSError, struct.error):
        return {}


def read_last_results(blob):
    raw = _section(blob,0xc5c89169)
    root = json.loads(raw.decode("utf-8"), object_pairs_hook=schema._unique_pairs,
                      parse_constant=schema._reject_constant, parse_float=schema._finite_float)
    for key in ("$0x24d043f2","$0xc5c89169","$0x45a134ec","$0x0924889d"):
        if type(root) is not dict:
            raise ValueError("Malformed persistent result family")
        root = root[key]
    if type(root) is not list or len(root)>100000:
        raise ValueError("Malformed persistent result family")
    results = {}
    for r in root:
        if type(r) is not dict or set(r) != {"$0x6098a50e","$0xf4e53011"}:
            raise ValueError("Malformed persistent result family")
        k=r["$0x6098a50e"]
        if type(k) is not dict or set(k)!={"$data"} or type(k["$data"]) is not str:
            raise ValueError("Malformed persistent result family")
        match=HEX.fullmatch(k["$data"])
        if not match:
            raise ValueError("Malformed persistent result family")
        key=match[1].lower()
        val=r["$0xf4e53011"]
        if key in results or type(val) is not int or not -(1<<31)<=val<(1<<31):
            raise ValueError("Malformed persistent result family")
        results[key]=val
    return results

STAT_HEADER = {k:v for k,v in HEADER.items() if k != "requiredFirstPlace"}
BASIC_STAT = dict(base="2984a514", qualifier="968b33a9", owner="5b5eeffe", type="u32")

def reviewed_race_stat_flags(blob, descriptor=None, stat_reader=None):
    """Basic Loop CCW: unique positive u32 wins AND exact positive i32 time."""
    try:
        if descriptor is None:
            descriptor = json.loads(Path(__file__).with_name("reviewed_race_stat_links.json").read_text(encoding="utf-8"))
        if any(descriptor.get(k) != v for k,v in STAT_HEADER.items()) or type(descriptor.get("rows")) is not list or len(descriptor["rows"])!=1:
            return {}
        row=descriptor["rows"][0]
        if (row.get("id"),row.get("title"),row.get("category"),tuple(row.get("legacyXY",())),row.get("authoredCourseId"),row.get("resultKey"),row.get("status"),row.get("identityScope"),row.get("rule")) != ("race-038","Gellhorn Raceway - Basic Loop CCW","races",(-6851.2,2204.8),"b4b70e3f","e1ecbfe3","verified","race-title-series","exact-race-positive-stat-and-time"):
            return {}
        if row.get("gpsVerified") is not False or row.get("requiredStat")!=BASIC_STAT:
            return {}
        results=read_last_results(blob)
        return {"race-038":True} if results.get("e1ecbfe3",0)>0 and exact_positive_race_stat(blob,BASIC_STAT,stat_reader=stat_reader) else {}
    except (ValueError, KeyError, TypeError, UnicodeError, RecursionError, OverflowError, AttributeError, OSError, struct.error):
        return {}
