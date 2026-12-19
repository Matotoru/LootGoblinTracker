'use strict';

const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..');
const LOCS_PATH = path.join(REPO_ROOT, 'vendor', 'gta6-weapons-data', 'locations.json');
const OUT_PATH = path.join(REPO_ROOT, 'vendor', 'gta6-weapons-data', 'extra_pois.json');
const SHOT_BASE = 'https://raw.githubusercontent.com/fbritoferreira/gta6/main/public/';

// Confirmed container positions from LARP object_already_looted reports.
const verifiedContainers = new Map(Object.entries(require('./verified_containers.json')));

function toWorld(x, y) {
  return {
    wx: Number(((x - 512) * 32).toFixed(2)),
    wy: Number(((512 - y) * 32).toFixed(2)),
  };
}

function classifyExtra(l) {
  const kind = String(l.kind || '').toLowerCase();
  const type = String(l.type || '');
  const name = String(l.name || '');

  if (kind === 'safehouse' && type === 'Safehouse') return { subcat: 'safehouses', section: 'IMPORTANT', catName: 'Safehouses' };
  if (kind === 'hunting') return { subcat: 'hunting', section: 'ACTIVITIES', catName: 'Hunting' };
  if (kind === 'gang' && type === 'Gang compound') return { subcat: 'gang-compounds', section: 'ACTIVITIES', catName: 'Gang compounds' };
  if (kind === 'transport' && type === 'Helipad') return { subcat: 'helipads', section: 'VEHICLES', catName: 'Helipads' };
  if (kind === 'transport' && type === 'Airport') return { subcat: 'airports', section: 'VEHICLES', catName: 'Airports & airfields' };
  if (kind === 'vehicle' && type === 'Vehicle request') {
    if (/randy/i.test(name + ' ' + (l.description || ''))) {
      return { subcat: 'randy-wishlist', section: 'VEHICLES', catName: "Randy's Wish List" };
    }
    if (/moses/i.test(name + ' ' + (l.description || ''))) {
      return { subcat: 'moses-vehicles', section: 'VEHICLES', catName: 'Vehicles for Moses' };
    }
    return { subcat: 'randy-wishlist', section: 'VEHICLES', catName: "Randy's Wish List" };
  }
  if (kind === 'vehicle' && type === 'Standout vehicle') {
    if (!String(l.id || '').startsWith('standout-vehicle')) return null;
    return { subcat: 'standouts', section: 'VEHICLES', catName: 'Standout vehicles' };
  }
  if (kind === 'shop' && type === 'Shoe shop') return { subcat: 'footwear', section: 'STYLE', catName: 'Footwear' };
  if (kind === 'smash') return { subcat: 'jewelry', section: 'ROBBERIES', catName: "Smash 'n' Grabs" };
  if (kind === 'loot' && type === 'Yellow Loot Box') return { subcat: 'yellow-loot-boxes', section: 'COLLECTIBLES', catName: 'Yellow loot boxes' };
  if (kind === 'package') return { subcat: 'hidden-packages', section: 'COLLECTIBLES', catName: 'Hidden packages' };
  if (kind === 'clothing') return { subcat: 'clothing-pickups', section: 'COLLECTIBLES', catName: 'Clothing pickups' };
  if (kind === 'treasure') return { subcat: 'treasures', section: 'COLLECTIBLES', catName: 'Treasures & Stashes' };
  if (kind === 'bottle') return { subcat: 'bottles', section: 'COLLECTIBLES', catName: 'Message in a bottle' };

  // LOCAL PLACES (all 7 categories from gta6map.io screenshot)
  if (kind === 'transport' && type === 'Marina') return { subcat: 'marinas', section: 'LOCAL PLACES', catName: 'Marinas' };
  if (kind === 'leisure' && type === 'Cinema') return { subcat: 'cinemas', section: 'LOCAL PLACES', catName: 'Cinemas' };
  if (kind === 'building' && type === 'City / Town') return { subcat: 'cities-towns', section: 'LOCAL PLACES', catName: 'Cities & towns' };
  if (kind === 'civic' && type === 'Fire station') return { subcat: 'fire-stations', section: 'LOCAL PLACES', catName: 'Fire stations' };
  if (kind === 'civic' && type === 'Hospital') return { subcat: 'hospitals', section: 'LOCAL PLACES', catName: 'Hospitals' };
  if (kind === 'building' && type === 'Landmark') return { subcat: 'local-landmarks', section: 'LOCAL PLACES', catName: 'Landmarks' };
  if (kind === 'civic' && type === 'Police station') return { subcat: 'police-stations', section: 'LOCAL PLACES', catName: 'Police stations' };

  return null;
}

const locs = JSON.parse(fs.readFileSync(LOCS_PATH, 'utf8'));
const extras = [];
const counts = {};

for (const l of locs) {
  if (!Number.isFinite(l.x) || !Number.isFinite(l.y)) continue;
  const cls = classifyExtra(l);
  if (!cls) continue;
  const position = verifiedContainers.get(l.id) || toWorld(l.x, l.y);
  counts[cls.subcat] = (counts[cls.subcat] || 0) + 1;
  extras.push({
    id: l.id || `${cls.subcat}_${extras.length}`,
    name: l.name || cls.catName,
    subcat: cls.subcat,
    section: cls.section,
    catName: cls.catName,
    desc: l.description || '',
    region: l.area || l.region || '',
    screenshotUrl: l.screenshot ? SHOT_BASE + String(l.screenshot).replace(/^\/+/, '') : '',
    ...position,
  });
}

if (fs.existsSync(OUT_PATH)) {
  const prior = JSON.parse(fs.readFileSync(OUT_PATH, 'utf8'));
  const ids = new Set(extras.map(item => item.id));
  const missing = prior.filter(item => !ids.has(item.id));
  if (missing.length || extras.length < prior.length) {
    throw new Error('Incomplete POI input. Refusing to replace catalog. Missing IDs: ' + missing.length);
  }
}
fs.writeFileSync(OUT_PATH + '.tmp', JSON.stringify(extras), 'utf8');
fs.renameSync(OUT_PATH + '.tmp', OUT_PATH);
console.log('Generated extra_pois.json:', extras.length, 'items');
console.log(counts);
