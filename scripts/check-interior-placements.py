"""Verify reviewed interior coordinates with OpenRage's XML export, without modifying the archive."""
import argparse
import json
import math
from pathlib import Path
import subprocess
import tempfile
import xml.etree.ElementTree as ET


def vector(item, tag, axes='xyz'):
    return tuple(float(item.find(tag).attrib[k]) for k in axes)


def candidates(interior, world, model, group):
    for layout in interior.findall("archetypes/Item[@type='CMloArchetypeDef']"):
        layout_id = layout.find('name64').get('value')
        if not layout_id:
            continue
        sets = [layout] if group == 'base' else [
            s for s in layout.findall('entitySets/Item') if s.findtext('name') == group]
        for instance in world.findall("entities/Item[@type='CMloInstanceDef']"):
            if instance.find('hash_C8A7B90A').get('value') != layout_id:
                continue
            active = {i.text for i in instance.findall('defaultEntitySets/Item')}
            if group != 'base' and group not in active:
                continue
            xy, h = (float(instance.find(axis).get('value')) for axis in ('scaleXY','scaleZ'))
            if not all(math.isfinite(s) and s > 0 for s in (xy,h)):
                continue
            x, y, z = vector(instance, 'position')
            u, v, r, w = vector(instance, 'rotation', 'xyzw')
            if abs(u*u + v*v + r*r + w*w - 1) > .001:
                continue
            # Verify all three axes, including pitched and banked interiors.
            rotation = (
                (1-2*(v*v+r*r), 2*(u*v-r*w), 2*(u*r+v*w)),
                (2*(u*v+r*w), 1-2*(u*u+r*r), 2*(v*r-u*w)),
                (2*(u*r-v*w), 2*(v*r+u*w), 1-2*(u*u+v*v)),
            )
            for layer in sets:
                for prop in layer.findall("entities/Item[@type='CEntityDef']"):
                    if prop.find('hash_C8A7B90A').get('value') != str(int(model,16)):
                        continue
                    local = tuple(a*s for a,s in zip(vector(prop, 'position'), (xy,xy,h)))
                    yield tuple(o + sum(i*j for i,j in zip(axis,local))
                                for o,axis in zip((x,y,z),rotation))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cli')
    parser.add_argument('archive')
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    reviewed = json.loads((root/'server/world_placements.json').read_text(encoding='utf8'))
    sources = json.loads((root/'scripts/interior-sources.json').read_text(encoding='utf8'))
    with tempfile.TemporaryDirectory() as temp:
        def read(offset):
            xml = Path(temp) / 'block.xml'
            subprocess.run([args.cli,'rpf','scan-body',args.archive,offset,str(xml),'--xml'],
                           check=True, stdout=subprocess.DEVNULL)
            return ET.parse(xml)
        for pin, (layout, world, *layers) in sources.items():
            row = reviewed[pin]
            interior, instance = read(layout), read(world)
            for site, layer in zip([row[3:8], *row[8:]], layers, strict=True):
                positions = candidates(interior, instance, site[3], layer)
                if sum(math.dist(xyz,site[:3]) < .01 for xyz in positions) != 1:
                    raise ValueError(f'No unique active placement for {pin}')
    print(f'Verified {sum(len(s)-2 for s in sources.values())} objects at {len(sources)} interior sites')


if __name__ == '__main__':
    main()
