"""Exact per-range medal evidence, read-only. No ownerless or aggregate guesses."""
from collections import Counter
import json
from pathlib import Path
import re


def shooting_range_flags(stats, links=None):
    import featurelib as fl
    import activities2
    if links is None:
        links = json.loads(Path(__file__).with_name('reviewed_completion_links.json').read_text(encoding='utf-8'))['rows']
    expected = {venue+name+'range': set(tiers) for venue,name,tiers in activities2.RANGES}
    candidates = []
    for row in links:
        if row.get('kind') != 'shootingRange' or row.get('status') != 'verified' or row.get('category') != 'shooting-ranges':
            continue
        owner, tiers, hashes, pin = (row.get(k) for k in ('owner', 'tiers', 'hashes', 'id'))
        if (not isinstance(owner, str) or owner not in expected or not isinstance(tiers, list) or
            not all(isinstance(t,str) for t in tiers) or len(tiers) != len(expected[owner]) or set(tiers) != expected[owner] or
            hashes != [f'{fl.joaat(t):08x}' for t in tiers] or row.get('ownerHash') != f'{fl.joaat(owner):08x}' or
            not isinstance(pin,str) or not re.fullmatch(r'[a-z0-9]{1,12}',pin) or
            row.get('rule') != 'owner-and-all-tiers-highestmedal-2-3-4-only'):
            continue
        candidates.append((pin,fl.joaat(owner),tuple(fl.joaat(t) for t in tiers)))
    owner_count=Counter(o for _,o,_ in candidates)
    pin_count=Counter(p for p,_,_ in candidates)
    validated={pin:tuple((o,q) for q in tiers) for pin,o,tiers in candidates if owner_count[o]==1 and pin_count[pin]==1}
    required={pair for pairs in validated.values() for pair in pairs}
    seen=set(); medals={}
    bases, owners, quals = (stats.tables[k] for k in ('base','owner','qual'))
    for group in stats.groups.values():
        for b,o,q,val in zip(*(group[k] for k in ('base','owner','qual','value')), strict=True):
            if not (type(b) is int and type(o) is int and type(q) is int and 0 <= b < len(bases) and
                    bases[b] == fl.joaat('highestmedal') and 0 <= o < len(owners) and 0 <= q < len(quals)):
                continue
            pair=(owners[o],quals[q])
            if pair not in required: continue
            if pair in seen:
                medals.pop(pair,None)
                continue
            seen.add(pair)
            if group['type']=='u8' and type(val) is int and 0 <= val <= 4:
                medals[pair]=val
    # The entire range is authoritative only when every required tier is
    # observed in the same decoded save; incomplete/duplicate/wrong type is unknown.
    return {pin: all(medals[pair] >= 2 for pair in pairs) for pin,pairs in validated.items() if all(pair in medals for pair in pairs)}
