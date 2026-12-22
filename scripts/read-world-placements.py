"""Read plain zlib CMapData blocks listed by OpenRage 0.2.0 rpf scan-world --list."""
import argparse
import csv
import math
import re
import struct
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path
import zlib
from collections import Counter


def instances(data):
    table = struct.unpack_from('<Q', data, 0x38)[0] - 0x50000000
    count = struct.unpack_from('<H', data, 0x4c)[0]
    if table < 0 or table + count * 16 > len(data):
        return 0
    total = 0
    for i in range(count):
        kind, size, _ = struct.unpack_from('<IIQ', data, table + i*16)
        if kind == 0x09cc28be and not size % 592:
            total += size // 592
    return total


def entities(data):
    if data[16:20] != b'0DRP':
        return
    table = struct.unpack_from('<Q', data, 0x38)[0] - 0x50000000
    count = struct.unpack_from('<H', data, 0x4c)[0]
    if table < 0 or table + count * 16 > len(data):
        return
    for i in range(count):
        kind, size, ptr = struct.unpack_from('<IIQ', data, table + i*16)
        start = ptr - 0x50000000
        if kind != 0xce501483 or size % 144 or start < 0 or start + size > len(data):
            continue
        for offset in range(start, start + size, 144):
            model = struct.unpack_from('<Q', data, offset + 32)[0]
            x, y, z, archetype = struct.unpack_from('<fffI', data, offset + 56)
            if all(math.isfinite(v) and abs(v) < 32768 for v in (x, y, z)):
                yield f'{model:016x}', f'{archetype:08x}', x, y, z


def read_block(archive, offset):
    archive.seek(offset)
    data = bytearray()
    for block in range(128):
        decoder = zlib.decompressobj()
        while not decoder.eof:
            chunk = archive.read(32768)
            if not chunk or len(data) >= 16777216:
                raise ValueError('incomplete or oversized map')
            data.extend(decoder.decompress(chunk, 16777216 - len(data)))
        block_map = struct.unpack_from('<Q', data, 8)[0] - 0x50000000
        if block_map < 0:
            raise ValueError('invalid block map')
        if block_map + 9 <= len(data) and data[block_map+8] == block+1:
            return data
        start = archive.tell() - len(decoder.unused_data)
        archive.seek((start + 15) & ~15)
    raise ValueError('too many blocks')


def xml_entities(cli, archive, address, xml):
    subprocess.run([cli, 'rpf', 'scan-body', archive, address, str(xml), '--xml'],
                   stdout=subprocess.DEVNULL, check=True)
    for row in ET.parse(xml).findall('entities/Item'):
        if row.get('type') != 'CEntityDef':
            continue
        model = int(row.find('hash_C8A7B90A').get('value'))
        archetype = row.findtext('archetypeName') or ''
        position = row.find('position')
        yield f'{model:016x}', archetype.removeprefix('hash_').lower(), *(
            float(position.get(key)) for key in 'xyz')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive')
    parser.add_argument('listing')
    parser.add_argument('output')
    parser.add_argument("--cli", help="OpenRage CLI for mixed layouts and row count mismatches")
    args = parser.parse_args()
    stats = Counter()
    with tempfile.TemporaryDirectory() as temp, open(args.archive, 'rb') as archive, open(args.listing, encoding='utf-8-sig') as listing, \
            open(args.output, 'x', newline='') as output:
        writer = csv.writer(output)
        writer.writerow(['offset','model','archetype','x','y','z'])
        for line in listing:
            match = re.match(r'\s*(0x[0-9A-Fa-f]+)\s+CMapData\s+([1-9]\d*) entities', line)
            if not match:
                continue
            address, expected = match.groups()
            stats['listed'] += int(expected)
            try:
                data = read_block(archive, int(address, 16))
                rows = list(entities(data))
                interiors = instances(data)
            except (zlib.error, ValueError, struct.error):
                rows, interiors = [], 0
            if len(rows) + interiors != int(expected):
                if args.cli:
                    rows = list(xml_entities(args.cli, args.archive, address, Path(temp) / 'map.xml'))
                    stats['xml_maps'] += 1
                else:
                    stats['incomplete_maps'] += 1
                    continue
            if len(rows) > int(expected):
                raise ValueError(f'Unexpected entity count at {address}')
            for model, archetype, x, y, z in rows:
                writer.writerow([address, model, archetype, round(x,5), round(y,5), round(z,5)])
            stats['decoded'] += len(rows)
    print(dict(stats))
    if not stats['decoded']:
        raise SystemExit('No supported placements found')


if __name__ == '__main__':
    main()
