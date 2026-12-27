"""Read exact 100% checklist identities, without vendor last-row-wins ambiguity.

Uses Save Garage checklist.LINES (documented game menu rows/weights) and raw
Stats columns. Only uniquely identified typed observations are published.
"""
import math

# Widths independently stated in Save Garage activities.py, activities2.py,
# fencing.py, hoops.py. Other documented game counters are integral, but their
# exact width is not proven by this source, so accept only valid integer groups.
WIDTHS = {
    'narcotics':'int64', 'jewelry':'int64', 'markedbills':'int64', 'vehiclesfenced':'int64',
    'meditation':'u8', 'races':'u32', 'racechallenges':'int32', 'videogames':'u8',
    'pool':'int32', 'minigolf':'int32', 'drones':'int32', 'hoops':'u32',
}
INTEGRAL_MAX = {'u8':255,'int16':32767,'int32':2147483647,'u32':4294967295,'int64':9007199254740991}
PERCENT_COUNTS = {'waink','underwater','magazines','styles'}


def read_checklist(jsav_bytes):
    import checklist
    import featurelib as fl

    stats = fl.Stats(fl.Save(jsav_bytes).text(fl.STATS))
    tp, story = fl.h(checklist.TP), fl.h(checklist.ST)
    percent_id = lambda q: (tp,fl.h(q) if q else 0,story)
    counter_id = lambda spec: tuple(fl.h(x) if x else 0 for x in spec)
    targets = {percent_id(0)} | {percent_id(ln['qual']) for ln in checklist.LINES}
    targets.update(counter_id(ln['counter']) for ln in checklist.LINES if ln['counter'])
    raw = {}
    t = stats.tables
    for group in stats.groups.values():
        for a,q,o,v in zip(group['base'],group['qual'],group['owner'],group['value']):
            identity = (t['base'][a],t['qual'][q],t['owner'][o])
            if identity not in targets:
                continue
            # Both identical and conflicting duplicate rows destroy authority.
            if identity in raw:
                raw[identity] = None
            else:
                raw[identity] = (group['type'],v)

    def pct(identity):
        row = raw.get(identity)
        if row and row[0]=='float' and type(row[1]) in (int,float) and math.isfinite(row[1]) and 0 <= row[1] <= 100:
            return float(row[1])
        return None

    def count(identity, line):
        row = raw.get(identity)
        if not row:
            return None
        kind, value = row
        if (kind not in INTEGRAL_MAX or (line in WIDTHS and WIDTHS[line] != kind) or
                type(value) is not int or not 0 <= value <= INTEGRAL_MAX[kind]):
            return None
        return value

    lines = []
    pcts = {}
    for ln in checklist.LINES:
        key = ln['key']; target = ln['of']; p = pct(percent_id(ln['qual']))
        if p is not None:
            pcts[key] = p
        cnt = count(counter_id(ln['counter']),key) if ln['counter'] else None
        source = 'counter' if cnt is not None else None
        # Only the four documented no-counter lines have a known threshold and
        # unambiguous exact cached percentage. Nonrepresentable values cannot
        # be rounded into a fabricated count. 100 means at least required total.
        if cnt is None and key in PERCENT_COUNTS and p is not None and target:
            candidate = round(p*target/100)
            if abs(fl.pct32(candidate,target)-p) <= max(2e-6,abs(p)*2e-7):
                cnt, source = candidate, 'percent'
        # A current exact percent can be shown separately, but a missing or
        # invalid counter must not be interpreted as a complete count.
        value = p if key=='story' else cnt
        if key=='story' and p is not None:
            source = 'percent'
        lines.append({'key':key,'label':ln['label'],'count':cnt,'value':value,
                      'of':target,'pct':p,'source':source})

    stored = pct(percent_id(0))
    computed = checklist.overall_of(pcts) if len(pcts)==len(checklist.LINES) else None
    if stored is None and not any(line['value'] is not None for line in lines):
        return None
    return {'lines':lines,'overall':{'label':'100% COMPLETION','stored':stored,'computed':computed,
        'consistent':None if stored is None or computed is None else abs(stored-computed)<=2e-6}}
