"""Verify Scoop locations from OpenRage world placement CSV and the original XML blocks."""
import argparse
import csv
import json
import math
from pathlib import Path
import runpy
import tempfile

MODEL = '30c4edff75b22870'
ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cli')
    parser.add_argument('archive')
    parser.add_argument('placements')
    parser.add_argument('report')
    args = parser.parse_args()
    xml_entities = runpy.run_path(str(ROOT / 'scripts/read-world-placements.py'))['xml_entities']
    data = json.loads((ROOT / 'server/map_coordinates.json').read_text(encoding='utf8'))
    pins = {key: pos[1:] for key, pos in data['scoops'].items()}
    pins.update(data['observedScoops'])
    with open(args.placements, encoding='utf-8-sig', newline='') as stream:
        blocks = sorted({row['offset'] for row in csv.DictReader(stream) if row['model'] == MODEL})
    if not blocks:
        raise ValueError('No Scoop blocks in placement list')
    objects = {}
    with tempfile.TemporaryDirectory() as tmp:
        for block in blocks:
            for model, _, *xyz in xml_entities(args.cli, args.archive, block, Path(tmp)/'scoop.xml'):
                if model == MODEL:
                    objects.setdefault(tuple(xyz), []).append(block)
    source = json.loads((ROOT / 'vendor/gta6-weapons-data/locations.json').read_text(encoding='utf8'))
    sites = {p['id']: ((p['x']-512)*32, (512-p['y'])*32) for p in source if p['kind']=='scoop'}
    matched = set()
    rows = []
    for xyz, blocks in objects.items():
        distances = sorted((math.dist(xyz, point), key) for key, point in pins.items())
        close = [key for dist,key in distances if dist < 0.1]
        if len(close)>1:
            raise ValueError(f'Multiple pins for one object: {close}')
        nearby = [key for key,point in sites.items() if math.dist(xyz[:2],point)<20]
        status = 'unconfirmed'
        if close:
            status = 'matched'
            matched.update(close)
        elif len(nearby)==1 and math.dist(sites[nearby[0]],xyz[:2])<=12:
            site = sites[nearby[0]]
            if (sum(math.dist(site,q[:2])<20 for q in objects)==1 and
                    all(math.dist(xyz[:2],q[:2])>=25 for q in pins.values())):
                status = 'candidate'
        rows.append([status, *xyz, ' '.join(blocks), ' '.join(nearby), distances[0][1], round(distances[0][0],3)])
    with open(args.report,'x',encoding='utf-8-sig',newline='') as stream:
        writer = csv.writer(stream,delimiter=';')
        writer.writerow(['status','x','y','z','blocks','open_map','nearest_pin','distance_3d'])
        writer.writerows(rows)
    print(len(objects),'distinct positions,',len(matched),'matched,',
          sum(row[0]=='candidate' for row in rows),'new candidates')
    required = {key for key in data['observedScoops'] if key.startswith('scoop-container-')}
    required.add('scoop-port-center')
    if required - matched:
        raise ValueError(f'Unconfirmed world positions: {sorted(required-matched)}')


if __name__ == '__main__':
    main()
