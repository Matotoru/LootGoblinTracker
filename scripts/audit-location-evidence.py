"""Join the unresolved guide with world entities, interior sets, save observations and encounter sites.
All matches are evidence for review, never completion flags or automatic map edits.
"""
import csv
import json
import math
import re
import sys
from pathlib import Path
from collections import Counter, defaultdict

root = Path(sys.argv[1])
def read(name):
    return json.loads((root/name).read_text(encoding='utf-8-sig'))

def blocks(name):
    with (root/name).open(encoding='utf8') as stream:
        for line in stream:
            address, rows, error = json.loads(line)
            if error:
                raise ValueError(f'Incomplete XML block {address}')
            yield address, rows

def project(instance, local):
    _, x,y,z,u,v,r,w,xy,h,_ = instance
    if abs(u*u+v*v+r*r+w*w-1)>.001:
        raise ValueError('Invalid rotation')
    a,b,c = local[0]*xy,local[1]*xy,local[2]*h
    i,j,k = 2*(v*c-r*b),2*(r*a-u*c),2*(u*b-v*a)
    return (x+a+w*i+v*k-r*j,y+b+w*j+r*i-u*k,z+c+w*k+u*j-v*i)

def cell(x,y):
    return math.floor(x/24),math.floor(y/24)

def near(grid,x,y,radius):
    a,b = cell(x,y)
    for i in range(a-1,a+2):
        for j in range(b-1,b+2):
            for point in grid.get((i,j),()):
                gap = math.hypot(point[0]-x,point[1]-y)
                if gap<=radius:
                    yield gap,point

def useful(cat,title,name):
    if cat=='yellow-loot-boxes':
        return 'rob_lockbox' in name
    if cat=='hidden-packages':
        variants = [('weed|marijuana','weed'),('drank','lean'),('cocaine|coke','coke'),
                    ('meth|crystal','meth'),('shrooms','mushrooms'),('ecstasy','ecstacy'),
                    ('pills','pharma'),('jewel|gems','gems'),('mailbox','mailbox'),
                    ('cash|money','cash'),('lockbox','lockbox'),('wallet','wallet')]
        return any(key in name and re.search(pattern,title,re.I) for pattern,key in variants)
    if cat=='clothing-pickups':
        return any(k in name and k in title.lower() for k in ('scuba','mask','hat','sunglass','helmet','cap'))
    if cat=='cards':
        return 'collectible_card' in name or 'tradingcard' in name
    if cat=='treasures':
        return 'kenton' in name or 'treasure' in name
    return False

models=read('modelnames.json')
objects, saved, events = defaultdict(list), defaultdict(set), defaultdict(list)
stats=Counter()
candidates={}
selector=re.compile('lockbox|_drugs_|_cash_|_gems_|scuba|mailbox|wallet|_mask_|_hat_|sunglass|_helmet_|_cap_|collectible_card|tradingcard|treasure|kenton')
def add(model,x,y,z,where):
    name=models.get(model,'')
    if selector.search(name):
        objects[cell(x,y)].append((x,y,z,model,name,where))

with (root/'placed.csv').open() as stream:
    for row in csv.DictReader(stream):
        stats['world']+=1
        add(row['model'],*[float(row[a]) for a in 'xyz'],row['offset'])
layouts=defaultdict(list)
for addr,rows in blocks('xml-layouts.ndjson'):
    for layout,groups in rows:
        layouts[layout].append((addr,groups))
        stats['layouts']+=1
for addr,rows in blocks('xml-instances.ndjson'):
    for inst in rows:
        stats['instances']+=1
        if len(layouts[inst[0]])!=1:
            stats['unresolved layouts']+=1
            continue
        src,groups=layouts[inst[0]][0]
        for group,props in groups:
            if group!='base' and group not in inst[-1]:
                stats['conditional']+=len(props)
                continue
            stats['active']+=len(props)
            for _,model,*xyz in props:
                if selector.search(models.get(model,'')):
                    add(model,*project(inst,xyz),f'{src}/{addr}/{group}')
for file in root.glob('evidence-*.json'):
    for model,x,y,z in read(file.name)[0]:
        saved[cell(x,y)].add((x,y,z,model,models.get(model,'')))
for g in json.loads(Path(sys.argv[2]).read_text(encoding='utf-8-sig')):
    for m in g['markers']:
        events[cell(m['x'],m['y'])].append((m['x'],m['y'],g['key'],m['key']))
with (root/'review.csv').open(encoding='utf-8-sig') as source, (root/'location-evidence.csv').open('w',encoding='utf-8-sig',newline='') as target:
    reader=csv.reader(source,delimiter=';')
    writer=csv.writer(target,delimiter=';')
    writer.writerow(next(reader)[:5]+['models','object','model64','distance','x','y','z','source','saved_xyz','event_sites','event_type','event_id','event_distance'])
    for row in reader:
        cat,pid,title,sx,sy=row[:5]
        x,y=float(sx),float(sy)
        stats['reviewed']+=1
        options=sorted((d,p) for d,p in near(objects,x,y,20) if useful(cat,title,p[4]))
        if options:
            candidates[pid]=options
        sites=sorted(near(events,x,y,24)) if cat=='encounters' else []
        if sites:stats['near event']+=1
        site=[*sites[0][1][2:],round(sites[0][0],3)] if sites else ['']*3
        obj=['']*8
        if options:
            stats['model candidate']+=1
            d,p=options[0]
            match=any(s[3]==p[3] and math.dist(s[:3],p[:3])<.1 for _,s in near(saved,*p[:2],1))
            if match:stats['save and world']+=1
            obj=[p[4],p[3],round(d,3),*[round(v,5) for v in p[:3]],p[5],int(match)]
        writer.writerow(row[:5]+[len(options),*obj,len(sites),*site])
(root/'model-candidates.json').write_text(json.dumps(candidates),encoding='utf8')
print(stats)