#!/usr/bin/env python3
"""Read-only observations from two explicitly supplied copied game-save fixtures."""
import argparse
import json
import os
from pathlib import Path
import re
import stat
import struct
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'server'))
sys.path.insert(0, str(ROOT / 'vendor' / 'save-garage' / 'engine'))
import strict_save_stats as schema
from encounter_group_evidence import _tag_id, _node_id
import xboxsave
import collectibles2 as collectible_schema

MAX_BYTES = 64 * 1024 * 1024
MAX_ROWS = 100000
MAX_EVIDENCE_SECTION = 8 * 1024 * 1024
MAX_CHANGES = 5000
MAX_CANDIDATES = 128
HASH_ID = re.compile(r"[0-9a-f]{8}")
CONTENT_ID = re.compile(r"[0-9a-f]{16}")
COLL, STATS = 0xe4fcc5fa, 0x0635cbd9
COOLDOWNS, TAGS, FLOW = 0x749dffa7, 0x8496351d, 0xd9851844
CONTENT_POOLS_SECTION = 0xba7a26ca
FAMILIES = {'collectibles': COLL, 'stats': STATS, 'cooldowns': COOLDOWNS,
            'contentTags': TAGS, 'scriptFlow': FLOW, 'contentPools': CONTENT_POOLS_SECTION}


def require(ok):
    if not ok:
        raise ValueError('Invalid or ambiguous evidence shape')


def hex32(value):
    require(schema._raw_hash(value))
    return f'{value & 0xffffffff:08x}'


def read_copy(path):
    path = Path(path)
    before = path.lstat()
    require(stat.S_ISREG(before.st_mode) and not path.is_symlink() and
            not getattr(before, 'st_file_attributes', 0) & 0x400)
    with path.open('rb') as stream:
        initial = os.fstat(stream.fileno())
        require(os.path.samestat(before, initial) and 0 < initial.st_size <= MAX_BYTES)
        blob = stream.read(MAX_BYTES + 1)
        final = os.fstat(stream.fileno())
        require(len(blob) == initial.st_size == final.st_size and
                initial.st_mtime_ns == final.st_mtime_ns)
    if blob[:4] == b'JSAV':
        return blob, None, initial
    require(blob[:4] == b'ASAV')
    header = xboxsave.parse_header(blob)
    require(not header.flags & xboxsave.ENCRYPTED and header.checksum_ok and
            header.kind == xboxsave.STORY_KIND and header.mode == xboxsave.STORY_MODE and
            header.version in xboxsave.PLATFORMS and bool(xboxsave.SLOT_RE.fullmatch(header.slot)))
    clear, decoded = header.clear - xboxsave.HDR, header.decoded - xboxsave.HDR
    require(0 < clear <= len(blob) - xboxsave.HDR and 0 < decoded <= MAX_BYTES)
    data = xboxsave.lz4_decompress(blob[xboxsave.HDR:xboxsave.HDR+clear], limit=decoded)
    require(len(data) == decoded and data[:4] == b'JSAV')
    # Header identity is used internally only; no title, slot, platform or date output.
    return data, (header.version, header.kind, header.mode, header.slot), initial


def sections(blob, selected):
    require(isinstance(blob, bytes) and 16 <= len(blob) <= MAX_BYTES and blob[:4] == b'JSAV')
    count = sum(struct.unpack_from('<II', blob, 8))
    end = 16 + 20 * count
    require(0 < count <= 8192 and end <= len(blob))
    out = {}
    for i in range(count):
        key, _, _, start, size = struct.unpack_from('<IIIII', blob, 16+20*i)
        require(end <= start and start + size <= len(blob))
        end = start+size
        if key in selected:
            # A duplicate relevant section must not be reduced to the first copy.
            out[key] = None if key in out or not 0 < size <= MAX_EVIDENCE_SECTION else blob[start:end]
    return out


def document(raw):
    return json.loads(raw.decode('utf-8'), object_pairs_hook=schema._unique_pairs,
                      parse_constant=schema._reject_constant, parse_float=schema._finite_float)


def path_get(doc, *keys):
    for key in keys:
        require(isinstance(doc, dict))
        doc = doc[key]
    return doc


def vector(obj, key):
    require(key in obj)
    result = schema._vector(obj[key])
    require(len(result) <= MAX_ROWS)
    return result


def insert(out, key, value):
    require(key not in out and len(out) < MAX_ROWS)
    out[key] = value


def collections(raw):
    schema.validate_collectibles_section(raw)
    root = path_get(document(raw), '$0x7a47cb05', '$0xe4fcc5fa')
    out, seen = {}, set()
    ambiguous_count = 0
    for family, aliases in zip(('U', 'I'), schema.COLLECTIBLE_TABLES):
        table = root[schema._one_alias(root, aliases)]
        fields = schema.COLLECTIBLE_FIELDS[:3 if family == 'U' else 5]
        cols = [vector(table, schema._one_alias(table, field[0])) for field in fields]
        require(all(len(col) == collectible_schema.N_ENTRIES[family] for col in cols))
        for row in zip(*cols):
            key = hex32(row[0])
            # #269 is a real duplicate in InfiniteCollectibles; leave both ambiguous rows out.
            if key == 'bb37d528':
                ambiguous_count += 1
                require(family == 'I' and ambiguous_count <= 2)
                continue
            require(key not in seen)
            seen.add(key)
            state = {'flags': row[2]}
            if family == 'I':
                state.update(foundCount=row[3], turnedInCount=row[4])
            insert(out, (family, key), state)
    return out


def stats(raw):
    schema.validate_stats_section(raw)
    root = path_get(document(raw), '$0x7a47cb05', '$0x0635cbd9')
    # No group = unavailable, not an authoritative empty statistic universe.
    require(any(key in root for key in schema.GROUP_TYPES))
    tables = [vector(root, key) for key in schema.TABLES]
    out, seen = {}, set()
    for group, family in schema.GROUP_TYPES.items():
        if group not in root:
            continue
        src = root[group]
        cols = [vector(src, key) for key in (*schema.INDEXES, schema.VALUES)]
        for a, q, o, val in zip(*cols):
            identity = tuple(hex32(tab[index]) for tab,index in zip(tables,(a,q,o)))
            require(identity not in seen)
            seen.add(identity)
            # Raw comparison in memory. Rendering redacts float, int64 and large values.
            insert(out, (*identity, family), val)
    return out


def cooldowns(raw):
    root = path_get(document(raw), '$0x7a47cb05', '$0x749dffa7')
    result = {}
    c = root['$0x4eaa5ba8']
    cols = [vector(c, k) for k in ('$0x126c38b0','$0x3fe7456c','$0x2db5fcdb','$0x3e37b632')]
    require(len({len(x) for x in cols}) == 1)
    for family, expires, variation, category in zip(*cols):
        require(schema._raw_hash(expires) and type(variation) is int and type(category) is int and
                -128 <= variation <= 255 and -128 <= category <= 255)
        expires &= 0xffffffff
        # No absolute expiry timestamp is emitted. Timed-to-timed only differences are omitted.
        insert(result, ('cooldown', hex32(family), variation, category),
               'never' if expires == 0xffffffff else 'free' if expires == 0 else 'timed')
    # FamilyEngagement is separate and optional; require exact row identities if present.
    if '$0x4355c489' in root:
        e = root['$0x4355c489']
        cols = [vector(e, k) for k in ('$0x126c38b0','$0x781a1d67','$0xda3b659a','$0x144f6d73')]
        require(len({len(x) for x in cols}) == 1)
        for family, a, n, x in zip(*cols):
            require(all(type(v) is int and 0 <= v <= 0xffffffff for v in (a,n,x)))
            insert(result, ('engagement', hex32(family)), {'attract':a,'engage':n,'exhaust':x})
    return result


def id_rows(raw, wrapper, field, decode):
    rows = path_get(document(raw), *wrapper)
    require(isinstance(rows, list) and len(rows) <= MAX_ROWS)
    result = {}
    for row in rows:
        key = f'{decode(row[field]):08x}'
        insert(result, (key,), 'present')
    return result


READERS = {
    'collectibles': collections, 'stats': stats, 'cooldowns': cooldowns,
    'contentTags': lambda raw: id_rows(raw, ('$0x7a47cb05','$0x8496351d','$0x87fcfc4b'), '$0x964561c1', _tag_id),
    'scriptFlow': lambda raw: id_rows(raw, ('$0x24d043f2','$0xd9851844','$0x45a134ec','$0xb1c573d9','$0xe528edb8'), '$0xe30a73b2', _node_id),
}


def content_pool_reader(raw):
    # Research-only parser is loaded exclusively when --content-pools is selected.
    from content_pool_observations import CONTENT_POOLS_SECTION as section, read_content_pool_observations
    require(section == CONTENT_POOLS_SECTION)
    return read_content_pool_observations(raw)


CONTENT_POOL_FAMILIES = ('contentPools',)
ALL_READERS = {**READERS, 'contentPools': content_pool_reader}


def extract(blob, families=READERS):
    secs = sections(blob, {FAMILIES[name] for name in families})
    out = {}
    for name in families:
        section = FAMILIES[name]
        if section not in secs:
            out[name] = ('missing', None)
            continue
        try:
            require(secs[section] is not None)
            out[name] = ('valid', ALL_READERS[name](secs[section]))
        except (ValueError, KeyError, TypeError, UnicodeError, IndexError, AttributeError,
                RecursionError, OverflowError):
            out[name] = ('invalid_or_ambiguous', None)
    return out


def public_state(family, key, value):
    if family != 'stats' or value is None:
        return value
    # Limit scalar output to Boolean and small integer state/counter values; unknown
    # large values, dates, positions and floats remain redacted.
    if key[-1] == 'bool' and type(value) is bool:
        return value
    if key[-1] in ('u8','int16','int32','u32') and type(value) is int and -255 <= value <= 255:
        return value
    return {'redacted': True}


def compare(before, after, candidates=(), limit=1000, *, content_pools=False, content_ids=()):
    require(type(limit) is int and 1 <= limit <= MAX_CHANGES)
    candidates, content_ids = set(candidates), set(content_ids)
    require(len(candidates) <= MAX_CANDIDATES and all(HASH_ID.fullmatch(c) for c in candidates))
    require((content_pools or not content_ids) and len(content_ids) <= MAX_CANDIDATES and
            all(CONTENT_ID.fullmatch(c) and c != '0000000000000000' for c in content_ids))
    families = CONTENT_POOL_FAMILIES if content_pools else READERS
    a, b = extract(before, families), extract(after, families)
    result = {'schema':1, 'observationsOnly':True, 'automaticCompletion':False,
              'families':{}, 'changes':[], 'totalChanges':0}
    if content_pools:
        result['mode'] = 'content-pools'
    for name in families:
        a_status, x = a[name]; b_status, y = b[name]
        summary = {'before':a_status,'after':b_status,'comparable':a_status==b_status=='valid'}
        result['families'][name] = summary
        if not summary['comparable']:
            continue
        count = 0
        for key in sorted(x.keys() | y.keys()):
            if candidates and not candidates.intersection(key):
                continue
            if content_ids and key[1] not in content_ids:
                continue
            # Absence is an unknown row, never inferred as a zero acquisition state.
            old, new = x.get(key), y.get(key)
            if old == new:
                continue
            count += 1
            result['totalChanges'] += 1
            if len(result['changes']) < limit:
                result['changes'].append({'family':name,'identity':list(key),
                  'change':'row_appeared' if key not in x else 'row_disappeared' if key not in y else 'value_changed',
                  'before':public_state(name,key,old),'after':public_state(name,key,new)})
        summary['changes'] = count
    result['omittedChanges'] = result['totalChanges']-len(result['changes'])
    return result


def catalog_ids(rows):
    require(isinstance(rows, list) and all(isinstance(h, str) and HASH_ID.fullmatch(h) for h in rows))
    ids = set(rows)
    require(len(rows) == len(ids))
    return ids


def read_catalog_source(name, limit):
    with (ROOT / 'server' / name).open('rb') as raw:
        source = raw.read(limit + 1)
    require(len(source) <= limit)
    return document(source)


def load_unidentified_ids():
    # Refuse malformed source files rather than interpreting a missing group
    # or a truthy non-Boolean resolved flag as a classification change.
    history = catalog_ids(read_catalog_source('unnamed_collectibles.json', 65536))
    require(len(history) <= MAX_CANDIDATES)
    details = read_catalog_source('collection_details.json', MAX_EVIDENCE_SECTION)
    for group in ('style', 'rocks', 'kenton', 'magazines', 'playlists'):
        items = path_get(details, group, 'items')
        require(isinstance(items, dict) and all(isinstance(row, dict) and
                ('resolved' not in row or type(row['resolved']) is bool) for row in items.values()))
    # Use the same current classification as the local tracker, never the
    # historical registry by itself. Import only in this explicitly selected mode.
    from save_parser_bridge import build_catalog_meta
    meta = build_catalog_meta()
    require(isinstance(meta, dict) and meta.get('ok') is True and meta.get('collectionDetails') == details)
    unnamed = catalog_ids(meta['unnamedCollectibles'])
    extras = meta['extraCollectibles']
    require(isinstance(extras, list))
    named = catalog_ids([entry['id'] for entry in extras])
    require(not unnamed & named and unnamed == history - named)
    return unnamed


def compare_unidentified(before, after, ids, limit=1000):
    # Ignore all stats, content-tag and other namespaces. Preserve the same
    # conservative validation of the indexed collectibles section as the full diff.
    a_status, a = extract(before, ('collectibles',))['collectibles']
    b_status, b = extract(after, ('collectibles',))['collectibles']
    counts = dict(changed=0, unchanged=0, unknown=0)
    rows = []
    for key in sorted(ids):
        identity = ('U', key)
        old = a.get(identity) if a is not None else None
        new = b.get(identity) if b is not None else None
        if old is None or new is None:
            status = 'unknown'
        else:
            status = 'unchanged' if old == new else 'changed'
        counts[status] += 1
        if status != 'changed' or counts['changed'] <= limit:
            rows.append({'identity': list(identity), 'status': status, 'before': old, 'after': new})
    return {'schema': 1, 'observationsOnly': True, 'automaticCompletion': False,
            'mode': 'unidentified-only', 'catalogCount': len(ids), 'counts': counts,
            'families': {'collectibles': {'before': a_status, 'after': b_status,
                                          'comparable': a_status == b_status == 'valid'}},
            'rows': rows, 'totalChanges': counts['changed'],
            'omittedChanges': max(0, counts['changed'] - limit)}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--copied-fixtures', action='store_true', required=True,
                        help='Confirm the two supplied files are copies from a controlled before/after test of the same slot.')
    parser.add_argument('before', type=Path)
    parser.add_argument('after', type=Path)
    mode = parser.add_mutually_exclusive_group()
    parser.add_argument('--candidate', action='append', default=[],
                        help='Filter to an exact 8-digit hexadecimal identity; repeatable.')
    mode.add_argument('--unidentified-only', action='store_true',
                      help='Compare only current unresolved UniqueCollectibles rows from the local catalog.')
    mode.add_argument('--content-pools', action='store_true',
                      help='Compare only typed ContentPools records, without interpreting a result.')
    parser.add_argument('--content-id', action='append', default=[],
                        help='Filter --content-pools to an exact 16-digit hexadecimal ContentId; repeatable.')
    parser.add_argument('--max-changes', type=int, default=1000)
    args = parser.parse_args(argv)
    try:
        candidates = [s.lower().removeprefix('0x') for s in args.candidate]
        content_ids = [s.lower().removeprefix('0x') for s in args.content_id]
        require((args.content_pools or not content_ids) and (not args.unidentified_only or not candidates))
        require(len(content_ids) <= MAX_CANDIDATES and all(CONTENT_ID.fullmatch(s) and
                s != '0000000000000000' for s in content_ids))
        require(1 <= args.max_changes <= MAX_CHANGES and len(candidates) <= MAX_CANDIDATES and
                all(HASH_ID.fullmatch(s) for s in candidates))
        unknown_ids = load_unidentified_ids() if args.unidentified_only else None
        a, ak, af = read_copy(args.before)
        b, bk, bf = read_copy(args.after)
        require(not os.path.samestat(af, bf) and ak == bk)
        if unknown_ids is None:
            data = compare(a, b, candidates, args.max_changes,
                           content_pools=args.content_pools, content_ids=content_ids)
            require(any(f['comparable'] for f in data['families'].values()))
        else:
            data = compare_unidentified(a, b, unknown_ids, args.max_changes)
        print(json.dumps(data, ensure_ascii=True, indent=2, allow_nan=False))
        return 0
    except Exception:
        # Never echo supplied file paths, raw save strings, keys or header data in errors.
        if args.unidentified_only:
            print('Unidentified evidence comparison refused: invalid local catalog or copied fixture pair.', file=sys.stderr)
            return 2
        print('Evidence comparison refused: copied files must be distinct, bounded, structurally valid indexed JSAV or matching unencrypted ASAV with comparable evidence.',file=sys.stderr)
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
