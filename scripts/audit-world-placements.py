"""Compare unresolved guide pins against typed placements. A candidate is not a pickup."""
import csv
import math
import re
import sys
from collections import defaultdict
from pathlib import Path

RULES = {
    'yellow-loot-boxes': r'rob_lockbox',
    'treasures': r'treasure|bracelet|kenton|shipwreck',
    'cards': r'collectible_card|tradingcard|collect_card',
    'hidden-packages': r'lockbox|stash|drug|cocain|coke_bag|money|cash|weed|loot|jewel|safe_|gold_bar|contraband',
    'clothing-pickups': r'scuba|_mask_|_helmet_|_hat_|_sunglass|_clothing|_cap_|_goggle',
}


def rule(category, title):
    text = title.lower()
    if 'mailbox' in text:
        return r'^prop_am_mailbox_'
    if category == 'clothing-pickups' and 'scuba' in text:
        return r'^prop_am_(tank_scuba|mask_diving)_'
    if category == 'hidden-packages':
        for keywords, model in [
            ('cocaine|coke', 'coke'), ('weed|marijuana', 'weed'),
            ('ecstasy', 'ecstacy'), ('shrooms|mushrooms', 'mushrooms'),
            ('purple drank', 'lean'), ('pills', 'pharma')
        ]:
            if re.search(keywords, text):
                return '^prop_am_com_drugs_' + model + '_bagged_'
        if 'box' in text:
            return '^prop_am_rob_lockbox_'
        return None
    return RULES.get(category)

def main():
    placements, report, out = sys.argv[1:]
    names = {}
    pattern = re.compile('|'.join(RULES.values()) + '|mailbox')
    for file in Path('vendor/gta6-hash-database/data/community').glob('hashes_*.tsv'):
        with file.open(encoding='utf-8') as stream:
            for line in stream:
                row = line.split('\t')
                if len(row) > 1 and pattern.search(row[1]) and not re.search(r'[.#|]|lod',row[1]):
                    names[row[0]] = row[1]
    grid = defaultdict(list)
    with open(placements, encoding='utf-8') as stream:
        for row in csv.DictReader(stream):
            name = names.get(row['archetype'])
            if not name:
                continue
            x,y,z = [float(row[k]) for k in 'xyz']
            grid[math.floor(x/20),math.floor(y/20)].append((x,y,z,name,row['model'],row['offset']))
    with open(report,encoding='utf-8-sig') as source, open(out,'x',encoding='utf-8-sig',newline='') as target:
        reader = csv.reader(source,delimiter=';')
        writer = csv.writer(target,delimiter=';')
        writer.writerow(next(reader)[:5]+['model','model64','offset','worldX','worldY','worldZ','distance','candidates'])
        for row in reader:
            category, _, title, sx, sy = row[:5]
            regex = rule(category,title)
            x,y = float(sx),float(sy)
            matches = []
            if regex:
                for i in range(math.floor(x/20)-1,math.floor(x/20)+2):
                    for j in range(math.floor(y/20)-1,math.floor(y/20)+2):
                        for px,py,pz,name,model,offset in grid[i,j]:
                            d = math.hypot(x-px,y-py)
                            if d <= 20 and re.search(regex,name):
                                matches.append((d,name,model,offset,px,py,pz))
            if matches:
                distance,*item = min(matches)
                writer.writerow(row[:5]+item+[round(distance,3),len(matches)])
            else:
                writer.writerow(row[:5]+['']*7+[0])


if __name__ == '__main__':
    main()
