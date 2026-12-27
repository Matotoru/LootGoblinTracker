'use strict';

const fs = require('fs');
const {createHash, randomUUID} = require('crypto');
const path = require('path');
const { updateCoordinates } = require('./coordinate_feed');
const {discoveryCategory} = require('./place_positions');
const {withVerifiedContainers} = require('./live_action_matcher');

const REPO_ROOT = path.resolve(__dirname, '..');
const WEAPONS_DIR = path.join(REPO_ROOT, 'vendor', 'gta6-weapons-data');
const LOCS_PATH = path.join(WEAPONS_DIR, 'locations.json');
const WEAPONS_OUT = path.join(WEAPONS_DIR, 'unique_weapons.json');
const EXTRAS_OUT = path.join(WEAPONS_DIR, 'extra_pois.json');
const PLACES_PATH = path.join(REPO_ROOT, 'vendor', 'save-garage', 'ui', 'map', 'places.json');
const STATE_PATH = path.join(__dirname, 'update_state.json');

const SHOT_BASE = 'https://raw.githubusercontent.com/fbritoferreira/gta6/main/public/';
const CHECK_COOLDOWN_MS = 12 * 60 * 60 * 1000; // 12 hours
const FAILED_CHECK_COOLDOWN_MS = 15 * 60 * 1000;

const SOURCES = [
  {
    id: 'fbritoferreira_locations',
    repo: 'fbritoferreira/gta6',
    repoPath: 'public/data/locations.json',
    rawUrl: 'https://raw.githubusercontent.com/fbritoferreira/gta6/main/public/data/locations.json',
    destPath: LOCS_PATH,
    rebuildDerived: true,
  },
  {
    id: 'save_garage_places',
    repo: 'NotHGM/save-garage',
    repoPath: 'ui/map/places.json',
    rawUrl: 'https://raw.githubusercontent.com/NotHGM/save-garage/main/ui/map/places.json',
    destPath: PLACES_PATH,
    rebuildDerived: true,
  },
  {
    id: 'hashdb_collectibles',
    repo: 'NotHGM/gta6-hash-database',
    repoPath: 'data/save/collectibles.tsv',
    rawUrl: 'https://raw.githubusercontent.com/NotHGM/gta6-hash-database/main/data/save/collectibles.tsv',
    destPath: path.join(REPO_ROOT, 'vendor', 'gta6-hash-database', 'data', 'save', 'collectibles.tsv'),
    rebuildDerived: false,
  },
  {
    id: 'hashdb_items',
    repo: 'NotHGM/gta6-hash-database',
    repoPath: 'data/save/items.tsv',
    rawUrl: 'https://raw.githubusercontent.com/NotHGM/gta6-hash-database/main/data/save/items.tsv',
    destPath: path.join(REPO_ROOT, 'vendor', 'gta6-hash-database', 'data', 'save', 'items.tsv'),
    rebuildDerived: false,
  },
];

function loadUpdateState() {
  const state = { lastCheckedAt: 0, lastUpdatedAt: 0, lastCheckFailed: false, shas: {}, digests: {}, counts: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return state;
    for (const key of ['lastCheckedAt', 'lastUpdatedAt']) {
      if (Number.isFinite(parsed[key]) && parsed[key] >= 0) state[key] = parsed[key];
    }
    state.lastCheckFailed = parsed.lastCheckFailed === true;
    if (parsed.counts && typeof parsed.counts === 'object' && !Array.isArray(parsed.counts)) state.counts = parsed.counts;
    for (const {id} of SOURCES) {
      if (typeof parsed.shas?.[id] === 'string') state.shas[id] = parsed.shas[id];
      if (typeof parsed.digests?.[id] === 'string' && /^[a-f0-9]{64}$/.test(parsed.digests[id])) {
        state.digests[id] = parsed.digests[id];
      }
    }
  } catch {
    // Missing/truncated state is a cache miss, not a fatal update error.
  }
  return state;
}

let inFlightUpdate = null;

function saveUpdateState(state) {
  atomicWrite(STATE_PATH, JSON.stringify(state, null, 2));
}

function atomicWrite(destPath, content) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const tmp = `${destPath}.${randomUUID()}.tmp`;
  let owned = false;
  try {
    const fd = fs.openSync(tmp,'wx');
    owned = true;
    try { fs.writeFileSync(fd,content,'utf8'); }
    finally { fs.closeSync(fd); }
    fs.renameSync(tmp, destPath);
  } catch (err) {
    if (owned) {
      try { fs.unlinkSync(tmp); }
      catch { /* ignore cleanup error */ }
    }
    throw err;
  }
}

// A syntactically valid error document, empty snapshot or truncated feed must
// not replace the last known-good source. Validate both update and local reads.
function parseJsonSource(destPath, text) {
  const value = JSON.parse(text);
  if (destPath === LOCS_PATH) {
    if (!Array.isArray(value) || !value.length || !value.every(l => l &&
      typeof l.id === 'string' && l.id.trim() && typeof l.kind === 'string' && l.kind.trim() &&
      typeof l.type === 'string' && l.type.trim() &&
      Number.isFinite(l.x) && Number.isFinite(l.y)) ||
      new Set(value.map(l=>l.id.trim().toLowerCase())).size !== value.length) throw Error('Invalid or empty locations feed (including duplicate IDs)');
    return { value, count: value.length };
  }
  if (destPath === PLACES_PATH) {
    const buckets = Object.values(value?.pts || {});
    if (value?.format !== 'sg-places/1' || !Array.isArray(value.cats) || !value.cats.length ||
      !Array.isArray(value.groups) || !value.groups.length || !buckets.length ||
      !buckets.every(b => Array.isArray(b?.p) && b.p.length && b.p.length % 3 === 0 && b.p.every(Number.isFinite))) {
      throw Error('Invalid or empty places feed');
    }
    return { value, count: buckets.reduce((n, b) => n + b.p.length / 3, 0) };
  }
  return { value, count: 0 };
}

function readSource(destPath, text) {
  if (destPath.endsWith('.json')) return parseJsonSource(destPath, text);
  const isCollectibles = path.basename(destPath) === 'collectibles.tsv';
  const lines = text.split(/\r?\n/);
  const headers = lines.shift().replace(/^\uFEFF/, '').split('\t').map(s=>s.trim());
  const required = isCollectibles ? ['key_hash','name','category'] : ['hash','name','confidence'];
  const hashCol = headers.indexOf(required[0]);
  const categoryCol = isCollectibles ? headers.indexOf('category') : -1;
  const rows = lines.filter(line=>line.trim()).map(line=>line.split('\t'));
  if (!required.every(h=>headers.includes(h)) || new Set(headers).size !== headers.length || !rows.length ||
      rows.some(row=>row.length !== headers.length || !/^(?:0x)?(?:[0-9a-f]{8}|[0-9a-f]{16})$/i.test(row[hashCol]?.trim()) ||
        (categoryCol >= 0 && !row[categoryCol].trim()))) throw Error('Invalid or empty hash feed');
  // Empty names/confidence can be legitimate unresolved entries.
  return {count:rows.length};
}

function validateSourceUpdate(destPath, text) {
  const next = readSource(destPath, text);
  let previous;
  try { previous = readSource(destPath, fs.readFileSync(destPath, 'utf8')); } catch {}
  // Large unexplained reductions are treated as an incomplete upstream snapshot.
  if (previous && next.count < previous.count * 0.5) throw Error('Incomplete map feed (less than half of previous entries)');
}

function digest(text) {
  return createHash('sha256').update(text).digest('hex');
}

function readExisting(file) {
  try { return fs.readFileSync(file); }
  catch (err) { if (err.code === 'ENOENT') return null; throw err; }
}

function sameBytes(a,b) { return a === null || b === null ? a === b : a.equals(b); }

// A coupled location/places refresh and its derivatives have one in-process
// commit boundary. This protects ordinary caught write failures, not power loss.
function commitFileGroup(entries) {
  const planned = entries.map(([file, text])=>({file, previous:readExisting(file), next:Buffer.from(text)}))
    .filter(x=>!sameBytes(x.previous,x.next));
  const applied = [];
  try {
    for (const x of planned) {
      if (!sameBytes(readExisting(x.file),x.previous)) throw Error('Map cache changed concurrently: '+path.basename(x.file));
      atomicWrite(x.file,x.next);
      applied.push(x);
    }
  } catch (err) {
    const failures = [];
    for (const x of applied.reverse()) {
      try {
        if (!sameBytes(readExisting(x.file),x.next)) throw Error('File changed after update');
        if (x.previous === null) fs.unlinkSync(x.file);
        else atomicWrite(x.file,x.previous);
      } catch (rollbackErr) {
        let recovery = '';
        if (x.previous !== null) {
          const backup = x.file+'.recovery-'+randomUUID()+'.bak';
          try { fs.writeFileSync(backup,x.previous,{flag:'wx'}); recovery='; original saved as '+backup; } catch {}
        }
        failures.push(path.basename(x.file)+': '+rollbackErr.message+recovery);
      }
    }
    if (failures.length) {
      const failure=Error('Map refresh rollback incomplete: '+err.message+'; '+failures.join('; '));
      failure.rollbackIncomplete=true;
      throw failure;
    }
    throw err;
  }
  return planned.length > 0;
}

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

  if (kind === 'safehouse' && type === 'Safehouse') return { subcat: 'safehouses', section: 'PROPERTIES', catName: 'Safehouses' };
  if (kind === 'other' && type === 'Side Mission') return { subcat: 'side-missions', section: 'MISSIONS', catName: 'Side missions' };
  if (kind === 'other' && type === 'Vice City Portal') return { subcat: 'vice-city-portals', section: 'MISSIONS', catName: 'Vice City Portals' };
  if (kind === 'hunting') return { subcat: 'hunting', section: 'ACTIVITIES', catName: 'Hunting' };
  if (kind === 'gang' && type === 'Gang compound') return { subcat: 'gang-compounds', section: 'ACTIVITIES', catName: 'Gang compounds' };
  if (kind === 'other' && type === 'Car Meet') return { subcat: 'car-meets', section: 'ACTIVITIES', catName: 'Car meets' };
  if (kind === 'basejump' && type === 'Parachuting') return { subcat: 'parachuting', section: 'STUNTS', catName: 'Parachuting' };
  if (kind === 'transport' && type === 'Helipad') return { subcat: 'helipads', section: 'VEHICLES', catName: 'Helipads' };
  if (kind === 'transport' && type === 'Airport') return { subcat: 'airports', section: 'VEHICLES', catName: 'Airports & airfields' };
  if (kind === 'other' && type === 'Car Dealership') return { subcat: 'car-dealerships', section: 'VEHICLES', catName: 'Car dealerships' };
  if (kind === 'vehicle' && type === 'Vehicle request') {
    if (/moses/i.test(name + ' ' + (l.description || ''))) {
      return { subcat: 'moses-vehicles', section: 'VEHICLES', catName: 'Vehicles for Moses' };
    }
    return { subcat: 'randy-wishlist', section: 'VEHICLES', catName: "Randy's Wish List" };
  }
  if (kind === 'vehicle' && String(l.id || '').startsWith('vehicle-spawn')) {
    return { subcat: 'vehicle-spawns', section: 'VEHICLES', catName: 'Vehicle spawns' };
  }
  if (kind === 'vehicle' && type === 'Standout vehicle') {
    if (!String(l.id || '').startsWith('standout-vehicle')) return null;
    return {
      subcat: 'standouts',
      section: 'VEHICLES',
      catName: 'Standout vehicles',
      vehicleClass: classifyStandoutVehicle(name, l.description || ''),
    };
  }
  if (kind === 'other' && type === 'Armor Spawn') return { subcat: 'armor-spawns', section: 'WEAPONS', catName: 'Body armor' };
  if (kind === 'shop' && type === 'Shoe shop') return { subcat: 'footwear', section: 'STYLE', catName: 'Footwear' };
  if (kind === 'smash') return { subcat: 'jewelry', section: 'ROBBERIES', catName: "Smash 'n' Grabs" };
  if (kind === 'loot' && type === 'Yellow Loot Box') return { subcat: 'yellow-loot-boxes', section: 'COLLECTIBLES', catName: 'Yellow loot boxes' };
  if (kind === 'package') return { subcat: 'hidden-packages', section: 'COLLECTIBLES', catName: 'Hidden packages' };
  if (kind === 'clothing') return { subcat: 'clothing-pickups', section: 'COLLECTIBLES', catName: 'Clothing pickups' };
  if (kind === 'treasure') return { subcat: 'treasures', section: 'COLLECTIBLES', catName: 'Treasures & Stashes' };
  if (kind === 'bottle') return { subcat: 'bottles', section: 'COLLECTIBLES', catName: 'Message in a bottle' };

  if (kind === 'transport' && type === 'Marina') return { subcat: 'marinas', section: 'LOCAL PLACES', catName: 'Marinas' };
  if (kind === 'transport' && type === 'Parking Garage') return { subcat: 'parking-garages', section: 'LOCAL PLACES', catName: 'Parking garages' };
  if (kind === 'leisure' && type === 'Cinema') return { subcat: 'cinemas', section: 'LOCAL PLACES', catName: 'Cinemas' };
  if (kind === 'building' && type === 'City / Town') return { subcat: 'cities-towns', section: 'LOCAL PLACES', catName: 'Cities & towns' };
  if (kind === 'civic' && type === 'Fire station') return { subcat: 'fire-stations', section: 'LOCAL PLACES', catName: 'Fire stations' };
  if (kind === 'civic' && type === 'Hospital') return { subcat: 'hospitals', section: 'LOCAL PLACES', catName: 'Hospitals' };
  if (kind === 'building' && type === 'Landmark') return { subcat: 'local-landmarks', section: 'LOCAL PLACES', catName: 'Landmarks' };
  if (kind === 'civic' && type === 'Police station') return { subcat: 'police-stations', section: 'LOCAL PLACES', catName: 'Police stations' };
  return null;
}

// Categories that exist in BOTH fbritoferreira/locations.json and Save Garage places.json.
// For each one the updater automatically picks the more complete / more accurate source, so new
// points published upstream appear on the map without code changes.
// official = in-game total shown by gta6map.io (null = unknown -> the larger source wins).
const SHARED_CATEGORIES = {
  'easter-eggs': { match: [['easteregg', 'Easter Egg']], section: 'MISSIONS', catName: 'Easter eggs', official: null, preferLocations: true },
  encounters: { match: [['event', 'Random event']], section: 'MISSIONS', catName: 'Random events', official: null, preferLocations: true },
  'payday-loans': { match: [['payday', 'Payday loan']], section: 'ROBBERIES', catName: 'Payday loans', official: 7 },
  operations: { match: [['gang', 'Gang operation']], section: 'ROBBERIES', catName: 'Illegal operations', official: 40 },
  'pawn-shops': { match: [['fence', 'Fence']], section: 'ROBBERIES', catName: 'Fences', official: 14 },
  safes: { match: [['safe', 'Safe']], section: 'ROBBERIES', catName: 'Safes', official: 138 },
  fishing: { match: [['fishing', 'Fishing spot']], section: 'ACTIVITIES', catName: 'Fishing spots', official: 35 },
  hoops: { match: [['hoop', 'Basketball hoop']], section: 'ACTIVITIES', catName: 'Basketball hoops', official: 100 },
  pool: { match: [['arcade', 'Pool']], section: 'ACTIVITIES', catName: 'Pool tables', official: 17 },
  races: { match: [['race', 'Race']], section: 'ACTIVITIES', catName: 'Races', official: 53 },
  'shooting-ranges': { match: [['range', 'Shooting range']], section: 'ACTIVITIES', catName: 'Shooting ranges', official: 15 },
  arcade: { match: [['arcade', 'Arcade']], section: 'ACTIVITIES', catName: 'Arcade machines', official: 31 },
  'drone-races': { match: [['drone', 'Drone race']], section: 'ACTIVITIES', catName: 'Drone races', official: 42 },
  gyms: { match: [['leisure', 'Gym']], section: 'ACTIVITIES', catName: 'Gyms', official: 10 },
  clubs: { match: [['food', 'Nightclub']], section: 'ACTIVITIES', catName: 'Nightclubs', official: 6 },
  meditations: { match: [['meditation', 'Meditation spot']], section: 'ACTIVITIES', catName: 'Meditation spots', official: 11 },
  'stunt-jumps': { match: [['stunt', 'Stunt jump']], section: 'STUNTS', catName: 'Stunt jumps', official: 130 },
  'under-bridges': { match: [['bridge', 'Under the bridge']], section: 'STUNTS', catName: 'Under the bridges', official: 202 },
  'knife-flights': { match: [['knife', 'Knife flight']], section: 'STUNTS', catName: 'Knife flights', official: 40 },
  'base-jumps': { match: [['basejump', 'BASE jump']], section: 'STUNTS', catName: 'BASE jumps', official: 25 },
  landmarks: { match: [['waink', 'WAiNK landmark']], section: 'COLLECTIBLES', catName: 'WAiNK landmarks', official: 31 },
  sculptures: { match: [['waink', 'WAiNK sculpture']], section: 'COLLECTIBLES', catName: 'WAiNK sculptures', official: 23 },
  curiosities: { match: [['waink', 'WAiNK curiosity']], section: 'COLLECTIBLES', catName: 'WAiNK curiosities', official: 35 },
  'no-flusher': { match: [['other', 'Waink Noflusher']], section: 'COLLECTIBLES', catName: 'No Flusher tags', official: 15 },
  'book-swaps': { match: [['bookswap', 'Book swap']], section: 'COLLECTIBLES', catName: 'Book swaps', official: 7 },
  playlists: { match: [['playlist', 'Unique playlist']], section: 'COLLECTIBLES', catName: 'Unique playlists', official: 7 },
  murals: { match: [['mural', '1010 mural']], section: 'COLLECTIBLES', catName: 'Murals', official: 5 },
  meteorites: { match: [['meteorite', 'Meteorite']], section: 'COLLECTIBLES', catName: 'Meteorites', official: 300 },
  flamingos: { match: [['flamingo', 'Cocaine Flamingo']], section: 'COLLECTIBLES', catName: 'Cocaine Flamingos', official: 124 },
  'street-art': { match: [['streetart', 'Ahol Street Art']], section: 'COLLECTIBLES', catName: 'Ahol street art', official: 112 },
  kenton: { match: [['other', 'Shipwreck']], section: 'COLLECTIBLES', catName: "Kenton's treasures", official: 7, preferLocations: false },
  underwater: { match: [['underwater', 'Underwater discovery']], section: 'COLLECTIBLES', catName: 'Underwater discoveries', official: 33 },
  watches: { match: [['watch', 'Luxury Watch']], section: 'COLLECTIBLES', catName: 'Luxury watches', official: 38 },
  scoops: { match: [['scoop', 'Scoop Container']], section: 'COLLECTIBLES', catName: 'Scoop containers', official: 189 },
  'style-magazines': { match: [['magazine', "Lucia's Magazine Style"], ['magazine', "Jason's Magazine Style"]], section: 'COLLECTIBLES', catName: 'Style magazines', official: 45 },
  wyman: { match: [['other', 'Wyman Car']], section: 'VEHICLES', catName: 'Find cars for Wyman', official: 15 },
  'mod-shops': { match: [['shop', 'Mod shop']], section: 'VEHICLES', catName: 'Vehicle mod shops', official: 14 },
  'pay-n-spray': { match: [['fence', "Pay 'n' Spray"]], section: 'VEHICLES', catName: "Pay 'n' Sprays", official: 19 },
  'gas-stations': { match: [['shop', 'Gas station']], section: 'VEHICLES', catName: 'Gas stations', official: 57 },
  'car-washes': { match: [['shop', 'Car wash']], section: 'VEHICLES', catName: 'Car washes', official: 6 },
  chargers: { match: [['shop', 'EV charger']], section: 'VEHICLES', catName: 'Electric chargers', official: 126 },
  'bus-stops': { match: [['transport', 'Bus stop']], section: 'VEHICLES', catName: 'Bus stops', official: 287 },
  trains: { match: [['transport', 'Station']], section: 'VEHICLES', catName: 'Train stations', official: null },
  rentals: { match: [['shop', 'Vehicle rental']], section: 'VEHICLES', catName: 'Rental vehicles', official: null, preferLocations: true },
  'gun-stores': { match: [['shop', 'Ammu-Nation']], section: 'WEAPONS', catName: 'Ammu-Nation', official: 24 },
  clothes: { match: [['shop', 'Clothes shop'], ['other', 'Clothing Souvenir'], ['other', 'Clothing Sportswear']], section: 'STYLE', catName: 'Clothing', official: 67 },
  hair: { match: [['shop', 'Hair salon']], section: 'STYLE', catName: 'Hair & beauty', official: 18 },
  tattoos: { match: [['shop', 'Tattoo parlour']], section: 'STYLE', catName: 'Tattoo parlors', official: 11 },
  electronics: { match: [['shop', 'Electronics'], ['shop', 'Phone Store']], section: 'STYLE', catName: 'Electronics', official: 18 },
  convenience: { match: [['store', 'Convenience store']], section: 'FOOD & DRINK', catName: 'Convenience stores', official: 72 },
  'fast-food': { match: [['food', 'Food and drink']], section: 'FOOD & DRINK', catName: 'Fast food', official: 34 },
  cafes: { match: [['food', 'Café and takeout']], section: 'FOOD & DRINK', catName: 'Cafes & takeout', official: 108 },
  liquor: { match: [['store', 'Liquor store']], section: 'FOOD & DRINK', catName: 'Liquor stores', official: 14 },
  bars: { match: [['food', 'Bar']], section: 'FOOD & DRINK', catName: 'Bars', official: 158 },
  'street-food': { match: [['food', 'Street food']], section: 'FOOD & DRINK', catName: 'Street food', official: 162 },
};

const SHARED_BY_KIND = new Map();
for (const [subcat, spec] of Object.entries(SHARED_CATEGORIES)) {
  for (const [k, t] of spec.match) SHARED_BY_KIND.set(`${k}|${t}`, subcat);
}

// Categories intentionally sourced from Save Garage places.json (exact game-file splits/counts)
const PLACES_ONLY_KINDS = new Set([
  'bank|Bank',
  'arcade|Mini golf',
  'leisure|Golf',
  'magazine|Magazine',
  'magazine|Magazine Tattoo',
  'magazine|Comics',
  'doubloon|Doubloon',
  'safehouse|Garage',
  'shop|ATM',
  'towatm|Towable ATM',
  'kittylab|Kitty Litter Lab',
  'transport|Ferry',
]);

function loadPlacesDataSafe() {
  // A missing source also cannot authorize erasing places-derived categories.
  return parseJsonSource(PLACES_PATH, fs.readFileSync(PLACES_PATH, 'utf8')).value;
}

function loadPlacesPoints(p) {
  const out = {};
  for (const [cid, b] of Object.entries((p && p.pts) || {})) {
    const coords = (b && b.p) || [];
    const pts = [];
    for (let i = 0; i + 1 < coords.length; i += 3) {
      pts.push([coords[i], coords[i + 1]]);
    }
    out[cid] = pts;
  }
  return out;
}

function hasNearby(pts, wx, wy, radiusMeters) {
  if (!Array.isArray(pts) || !pts.length) return false;
  const r2 = radiusMeters * radiusMeters;
  for (let i = 0; i < pts.length; i += 1) {
    const dx = wx - pts[i][0];
    const dy = wy - pts[i][1];
    if (dx * dx + dy * dy < r2) return true;
  }
  return false;
}

function loadStandoutModelClassMap() {
  const map = {};
  try {
    const py = fs.readFileSync(path.join(REPO_ROOT, 'vendor', 'save-garage', 'engine', 'vehicles_compendium.py'), 'utf8');
    const blocks = [];
    const m1 = py.match(/PAGES\s*=\s*\(([\s\S]*?)\n\)/);
    if (m1) blocks.push(m1[1]);
    const m2 = py.match(/EXTRA_PAGES\s*=\s*\(([\s\S]*?)\n\)/);
    if (m2) blocks.push(m2[1]);
    for (const blk of blocks) {
      const catRx = /\(\s*'([^']+)'\s*,\s*0x[0-9a-f]+\s*,(?:\s*\d+\s*,)?\s*\(([\s\S]*?)\)\s*\)/gi;
      let match;
      while ((match = catRx.exec(blk)) !== null) {
        const cls = match[1];
        const modelRx = /'([a-z0-9_]+)'/gi;
        let mm;
        while ((mm = modelRx.exec(match[2])) !== null) {
          const model = mm[1].toLowerCase();
          map[model] = cls;
          const stripped = model.replace(/(classic|retro|buggy|hotrod|4x4|1500|1800|3800|900|3600lx|700gt|500|2350|107|1000|210|_4dr|\d+)$/, '');
          if (stripped.length >= 4 && !map[stripped]) map[stripped] = cls;
        }
      }
    }
  } catch {
    // ignore
  }
  return map;
}

const STANDOUT_MODEL_TO_CLASS = loadStandoutModelClassMap();

const STANDOUT_CLASS_KEYWORDS = [
  ['Supercars', ['zentorno', 'adder', 'entity', 'osiris', 't20', 'turismo', 'banshee 900r', 'xa-21', 'vagner', 'krieger', 'deveste', 'nero', 'itali', 'tezeract', 'tyrus', 'reaper', 'pfister 811', 'vacca', 'voltic', 'bullet', 'supercar', 'hypercar']],
  ['Sports', ['comet', 'jester', 'elegy', 'feltzer', 'massacro', 'sultan', 'kuruma', 'penumbra', 'futo', 'schwartzer', 'alpha', 'surano', 'verlierer', 'seven-70', 'specter', 'lynx', 'pariah', 'flash gt', 'gb200', 'hotring', 'issisport', 'locust', 'neo', 'imorgon', 'komoda', 'v-str', 'calico', 'euros', 'remus', 'rt3000', 'zr350', 'vectre', 'growler', 'cypher', 'corsita', 'panthere', 'omaggio', 'niobe', 'envisage', 'coquette d1', 'stinger', 'cheetah', 'infernus', 'torero', 'monroe', 'z-type', 'btype', 'casco', 'mamba', 'gt500', 'savestra', 'viseris', 'swinger', 'nebula', 'zion classic', 'peyote', 'tornado', 'manana', 'racing car', 'kit car', 'apoc']],
  ['Muscle Cars', ['dominator', 'gauntlet', 'sabre', 'vigero', 'ruiner', 'phoenix', 'dukes', 'stallion', 'blade', 'chino', 'buccaneer', 'voodoo', 'faction', 'virgo', 'tampa', 'nightshade', 'ellie', 'hustler', 'hermes', 'yosemite', 'vamos', 'tulip', 'deviant', 'impaler', 'clique', 'peyote gasser', 'beater', 'greenwood', 'tahoma', 'eudora', 'broadway', 'brigham', 'hotknife', 'rat-loader', 'rat-truck', 'slamvan', 'picador', 'moonbeam', 'lurcher', 'lowrider', 'muscle', 'golfer']],
  ['Coupes', ['sentinel', 'zion', 'felon', 'jackal', 'oracle', 'f620', 'exemplar', 'cogcabrio', 'windsor', 'previon', 'kanjosj', 'postlude', 'fr36', 'coupe', 'blista', 'boomazoom', 'hatchback']],
  ['Sedans', ['tailgater', 'schafter', 'premier', 'stanier', 'washington', 'primo', 'intruder', 'emperor', 'ingot', 'regina', 'stratum', 'surge', 'fugitive', 'asterope', 'asea', 'super diamond', 'cognoscenti', 'glendale', 'warrener', 'stafford', 'deity', 'cinquemila', 'rhinehart', 'chavos', 'dorado', 'impaler lx', 'impaler sz', 'sedan', 'limo', 'taxi', 'stretch']],
  ['SUVs', ['baller', 'cavalcade', 'granger', 'dubsta', 'gresley', 'huntley', 'landstalker', 'mesa', 'patriot', 'radi', 'rocoto', 'seminole', 'serrano', 'xls', 'contender', 'toros', 'novak', 'rebla', 'squaddie', 'jubilee', 'astron', 'iwagen', 'aleutian', 'vivant', 'castigator', 'hellion', 'crawler', 'montagne', 'allander', 'suv']],
  ['Pickups', ['bison', 'bobcat', 'sadler', 'sandking', 'rebel', 'caracara', 'kamacho', 'riata', 'walton', 'l35', 'everon', 'bodhi', 'rancher', 'pickup']],
  ['Off-Road Vehicles', ['bifta', 'blazer', 'brawler', 'dune', 'injection', 'kalahari', 'marshall', 'monster', 'vagrant', 'outlaw', 'verus', 'winky', 'draugur', 'boor', 'monstrociti', 'ratel', 'terminus', 'buggy', 'atv', 'quad', 'swamp', 'off-road', 'offroad', 'desert raid', 'trophy truck']],
  ['Bikes', ['bati', 'akuma', 'double-t', 'hakuchou', 'pcj', 'ruffian', 'sanchez', 'vader', 'nemesis', 'faggio', 'hexer', 'daemon', 'bagger', 'sovereign', 'innovation', 'lectro', 'vindicator', 'enduro', 'thrust', 'carbon rs', 'bf400', 'cliffhanger', 'gargoyle', 'avarus', 'chimera', 'defiler', 'esskey', 'fcr', 'manchez', 'nightblade', 'rat bike', 'sanctus', 'shotaro', 'vortex', 'wolfsbane', 'zombie', 'diabolus', 'stryder', 'reever', 'shinobi', 'powersurge', 'bmx', 'cruiser', 'scorcher', 'tribike', 'whippet', 'endurex', 'erode', 'alvino', 'lombike', 'ragno', 'dirtbike', 'motorcycle', 'chopper', 'bicycle', 'bike', 'scooter']],
  ['Vans', ['burrito', 'camper', 'gburrito', 'journey', 'minivan', 'paradise', 'pony', 'rumpo', 'speedo', 'surfer', 'taco', 'youga', 'boxville', 'benson', 'mule', 'vivanite', 'van', 'rv']],
  ['Watercraft', ['dinghy', 'jetmax', 'marquis', 'seashark', 'speeder', 'squalo', 'suntrap', 'toro', 'tropic', 'tug', 'longfin', 'kurtz', 'patrol boat', 'submersible', 'kraken', 'avisa', 'airboat', 'airgator', 'kayak', 'pontoon', 'yacht', 'boat', 'skiff', 'catamaran', 'watercraft', 'jetski', 'l20s', 'cb69']],
  ['Aircraft', ['maverick', 'frogger', 'buzzard', 'annihilator', 'cargobob', 'swift', 'valkyrie', 'savage', 'supervolito', 'volatus', 'havok', 'akula', 'hunter', 'seasparrow', 'sparrow', 'conada', 'dodo', 'duster', 'mallard', 'mammatus', 'shamal', 'luxor', 'velum', 'vestra', 'besra', 'miljet', 'hydra', 'lazer', 'titan', 'cuban', 'nimbus', 'alphaz1', 'howard', 'mogul', 'molotok', 'nokota', 'pyro', 'rogue', 'seabreeze', 'starling', 'tula', 'ultralight', 'bombushka', 'volatol', 'strikeforce', 'alkonost', 'raiju', 'streamer', 'helicopter', 'plane', 'jet', 'biplane', 'seaplane']],
  ['Emergency', ['police', 'sheriff', 'fbi', 'fib', 'ambulance', 'fire', 'riot', 'pranger', 'lifeguard', 'coastguard', 'paramedic', 'cruiser', 'interceptor', 'pursuit']],
  ['Military', ['rhino', 'barracks', 'crusader', 'insurgent', 'apc', 'half-track', 'barrage', 'chernobog', 'khanjali', 'scarab', 'vetir', 'patriot mil', 'military', 'tank']],
  ['Trucks', ['hauler', 'packer', 'phantom', 'biff', 'flatbed', 'mixer', 'rubble', 'tiptruck', 'pounder', 'terbyte', 'moc', 'brickade', 'guardian', 'wastelander', 'stockade', 'trashmaster', 'bus', 'coach', 'shuttle', 'tourbus', 'truck', 'semi']],
  ['Industrial', ['bulldozer', 'cutter', 'dockhandler', 'dump', 'forklift', 'crane', 'digger', 'excavator', 'telehandler', 'skidsteer']],
  ['Utility', ['airtug', 'caddy', 'docktug', 'fieldmaster', 'mower', 'ripley', 'scrap', 'towtruck', 'tractor', 'utility', 'golf cart']],
];

function classifyStandoutVehicle(name, desc = '') {
  const words = String(name || '').toLowerCase().match(/[a-z0-9]+/g) || [];
  for (let i = words.length - 1; i >= 0; i -= 1) {
    if (STANDOUT_MODEL_TO_CLASS[words[i]]) return STANDOUT_MODEL_TO_CLASS[words[i]];
  }
  if (words.length >= 2) {
    const joined = words[words.length - 2] + words[words.length - 1];
    if (STANDOUT_MODEL_TO_CLASS[joined]) return STANDOUT_MODEL_TO_CLASS[joined];
  }
  const hay = `${name || ''} ${desc || ''}`.toLowerCase();
  for (const [cls, kws] of STANDOUT_CLASS_KEYWORDS) {
    for (const kw of kws) {
      if (new RegExp(`\\b${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(hay)) {
        return cls;
      }
    }
  }
  return 'Other Standouts';
}

function placesHasCard(p, setName, cardNameLower) {
  const cb = (p && p.pts && p.pts.cards) || null;
  if (!cb || !Array.isArray(cb.p)) return false;
  const n = Math.floor(cb.p.length / 3);
  const subs = cb.s || {};
  const titles = cb.t || {};
  for (let i = 0; i < n; i += 1) {
    const s = String((Array.isArray(subs) ? subs[i] : subs[String(i)]) || '');
    const t = String((Array.isArray(titles) ? titles[i] : titles[String(i)]) || '').toLowerCase();
    if (s.toLowerCase() === setName.toLowerCase() && (t === cardNameLower || t.includes(cardNameLower))) {
      return true;
    }
  }
  return false;
}



// true -> use locations.json for this category (and hide the places.json bucket)
function pickLocations(spec, nLocs, nPlaces) {
  if (!nLocs) return false;
  if (!nPlaces) return true;
  if (spec.preferLocations) return nLocs >= nPlaces;
  if (Number.isFinite(spec.official)) {
    return Math.abs(nLocs - spec.official) < Math.abs(nPlaces - spec.official);
  }
  return nLocs > nPlaces;
}

function buildDerived(locs, placesData) {
  const placesPts = loadPlacesPoints(placesData);
  const bankPts = [...(placesPts.banks || []), ...(placesPts['big-banks'] || [])];
  const golfPts = [...(placesPts.golf || []), ...(placesPts.minigolf || [])];
  const hasDelightsJason = placesHasCard(placesData, 'Delights', 'jason');
  let addedDelightsJason = false;

  const weapons = [];
  const extras = [];
  const sharedBuckets = {};
  const choices = {};

  for (const l of locs) {
    if (!Number.isFinite(l.x) || !Number.isFinite(l.y)) continue;
    const { wx, wy } = toWorld(l.x, l.y);
    const shot = l.screenshot ? SHOT_BASE + String(l.screenshot).replace(/^\/+/, '') : '';

    const sharedKey = SHARED_BY_KIND.get(`${l.kind}|${l.type}`);
    if (sharedKey) {
      const spec = SHARED_CATEGORIES[sharedKey];
      (sharedBuckets[sharedKey] = sharedBuckets[sharedKey] || []).push({
        id: l.id || `${sharedKey}_${(sharedBuckets[sharedKey] || []).length}`,
        name: l.name || spec.catName,
        subcat: sharedKey,
        section: spec.section,
        catName: spec.catName,
        desc: l.description || '',
        region: l.area || l.region || '',
        screenshotUrl: shot,
        replacesPlaces: true,
        wx,
        wy,
      });
      continue;
    }

    if (l.kind === 'weapon') {
      weapons.push({
        id: l.id,
        name: l.name || 'Unique Weapon',
        type: l.type || 'Unique Weapon',
        isUnique: /unique|legendary/i.test(`${l.type || ''} ${l.id || ''} ${l.name || ''}`),
        description: l.description || '',
        region: l.area || l.region || '',
        screenshotUrl: shot,
        wx,
        wy,
      });
      continue;
    }

    if (l.kind === 'bank' && l.type === 'Bank') {
      if (!hasNearby(bankPts, wx, wy, 100)) {
        extras.push({
          id: l.id || `bank_sup_${extras.length}`,
          name: l.name || 'Bank',
          subcat: 'banks',
          section: 'ROBBERIES',
          catName: 'Banks',
          desc: l.description || '',
          region: l.area || l.region || '',
          screenshotUrl: shot,
          replacesPlaces: false,
          wx,
          wy,
        });
      }
      continue;
    }

    if ((l.kind === 'leisure' && l.type === 'Golf') || (l.kind === 'arcade' && l.type === 'Mini golf')) {
      if (!hasNearby(golfPts, wx, wy, 120)) {
        extras.push({
          id: l.id || `golf_sup_${extras.length}`,
          name: l.name || 'Golf',
          subcat: 'golf',
          section: 'ACTIVITIES',
          catName: 'Golf',
          desc: l.description || '',
          region: l.area || l.region || '',
          screenshotUrl: shot,
          replacesPlaces: false,
          wx,
          wy,
        });
      }
      continue;
    }

    if (l.kind === 'treasure') {
      const nm = String(l.name || '');
      const hay = `${nm} ${l.description || ''}`;
      if (/doubloon/i.test(nm)) {
        if (!hasNearby(placesPts.doubloons, wx, wy, 40)) {
          extras.push({
            id: l.id || `doubloon_sup_${extras.length}`,
            name: nm || 'Gold Doubloon',
            subcat: 'doubloons',
            section: 'COLLECTIBLES',
            catName: 'Doubloons',
            desc: l.description || '',
            region: l.area || l.region || '',
            screenshotUrl: shot,
            replacesPlaces: false,
            wx,
            wy,
          });
        }
        continue;
      }
      if (/kenton|nuestra|urca|shipwreck/i.test(hay)) {
        if (!hasNearby(placesPts.kenton, wx, wy, 5)) {
          extras.push({
            id: l.id || `kenton_sup_${extras.length}`,
            name: nm || "Kenton's treasure",
            subcat: 'kenton',
            section: 'COLLECTIBLES',
            catName: "Kenton's treasures",
            desc: l.description || '',
            region: l.area || l.region || '',
            screenshotUrl: shot,
            replacesPlaces: false,
            wx,
            wy,
          });
        }
        continue;
      }
    }

    if (l.kind === 'card' && !hasDelightsJason && !addedDelightsJason && l.id === 'collectible-card-023') {
      addedDelightsJason = true;
      extras.push({
        id: l.id,
        name: 'Delights: Jason (Standard)',
        subcat: 'cardset:Delights',
        section: 'COLLECTIBLE CARDS',
        catName: 'Delights cards',
        desc: l.description || '',
        region: l.area || l.region || '',
        screenshotUrl: shot,
        replacesPlaces: false,
        wx,
        wy,
      });
      continue;
    }

    const cls = classifyExtra(l);
    if (cls) {
      const extraObj = {
        id: l.id || `${cls.subcat}_${extras.length}`,
        name: l.name || cls.catName,
        subcat: cls.subcat,
        section: cls.section,
        catName: cls.catName,
        desc: l.description || '',
        region: l.area || l.region || '',
        screenshotUrl: shot,
        wx,
        wy,
      };
      if (cls.vehicleClass) extraObj.vehicleClass = cls.vehicleClass;
      extras.push(extraObj);
    } else if (l.kind !== 'card' && l.kind !== 'vehicle' && !PLACES_ONLY_KINDS.has(`${l.kind}|${l.type}`)) {
      // Auto-catchall: any brand-new upstream category added to fbritoferreira/gta6 appears automatically
      extras.push({
        id: l.id || `new_${extras.length}`,
        name: l.name || l.type || 'Discovery',
        subcat: 'new-discoveries',
        section: 'COLLECTIBLES',
        catName: l.type || 'New discoveries',
        desc: l.description || '',
        region: l.area || l.region || '',
        screenshotUrl: shot,
        wx,
        wy,
      });
    }
  }

  const SUPPLEMENT_RADIUS = {
    clubs: 100,
    bars: 60,
    kenton: 40,
  };
  const pc = Object.fromEntries(Object.entries(placesPts).map(([cid,pts])=>[cid,pts.length]));
  for (const [subcat, spec] of Object.entries(SHARED_CATEGORIES)) {
    const bucket = sharedBuckets[subcat] || [];
    const nPlaces = pc[subcat] || 0;
    // Scoop IDs come from GTAVIMap. Do not replace them when source counts change.
    const useLocs = subcat !== 'scoops' && pickLocations(spec, bucket.length, nPlaces);
    if (useLocs) {
      choices[subcat] = { source: 'fbritoferreira', locations: bucket.length, places: nPlaces, official: spec.official };
      extras.push(...bucket);
    } else if (Object.prototype.hasOwnProperty.call(SUPPLEMENT_RADIUS, subcat)) {
      const supRadius = SUPPLEMENT_RADIUS[subcat];
      const existing = placesPts[subcat] || [];
      const supItems = bucket
        .filter((item) => !hasNearby(existing, item.wx, item.wy, supRadius))
        .map((item) => ({ ...item, replacesPlaces: false }));
      choices[subcat] = {
        source: supItems.length ? 'save-garage+supplements' : 'save-garage',
        locations: bucket.length,
        places: nPlaces,
        added: supItems.length,
        official: spec.official,
      };
      extras.push(...supItems);
    } else {
      choices[subcat] = { source: 'save-garage', locations: bucket.length, places: nPlaces, official: spec.official };
    }
  }

  // Keep the unique-weapon -> weaponkit hash links (built by plugin/tools/gen_weapon_hashes.py)
  try {
    const mapFile = path.join(WEAPONS_DIR, 'weaponkit_map.json');
    if (fs.existsSync(mapFile)) {
      const byNorm = JSON.parse(fs.readFileSync(mapFile, 'utf8')).byNorm || {};
      const norm = (s) => String(s || '').replace(/\([^)]*\)/g, '')
        .replace(/\b(pistol|pistols|rifle|shotgun|smg|revolver|sniper|president)\b/gi, '')
        .toLowerCase().replace(/[^a-z0-9]+/g, '');
      const keys = Object.keys(byNorm);
      for (const w of weapons) {
        if (!w.isUnique) continue;
        const nu = norm(w.name);
        let kh = byNorm[nu];
        if (!kh) {
          const k = keys.find((x) => x && nu && (x.includes(nu) || nu.includes(x)) && Math.min(x.length, nu.length) >= 5);
          if (k) kh = byNorm[k];
        }
        if (kh) w.kitHash = kh;
      }
    }
  } catch {
    // optional
  }

  return {
    files:[
      [WEAPONS_OUT, JSON.stringify(weapons, null, 2)],
      [EXTRAS_OUT, JSON.stringify(withVerifiedContainers(extras).map(discoveryCategory))],
      [path.join(WEAPONS_DIR, 'source_choices.json'), JSON.stringify(choices, null, 2)],
    ],
    counts:{
      choices,
      totalLocations: locs.length,
      uniqueWeapons: weapons.filter((w) => w.isUnique).length,
      weaponPickups: weapons.filter((w) => !w.isUnique).length,
      standoutVehicles: extras.filter((e) => e.subcat === 'standouts').length,
      extraPois: extras.length,
    },
  };
}

function rebuildDerivedFromLocations(locationsPath = LOCS_PATH) {
  if (!fs.existsSync(locationsPath)) return null;
  const locs=parseJsonSource(LOCS_PATH,fs.readFileSync(locationsPath,'utf8')).value;
  const placesData=loadPlacesDataSafe();
  const result=buildDerived(locs,placesData);
  commitFileGroup(result.files);
  return result.counts;
}

async function fetchLatestCommitSha(repo, repoPath) {
  const url = `https://api.github.com/repos/${repo}/commits?path=${encodeURIComponent(repoPath)}&per_page=1`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'LootGoblinMod-Updater', Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) return null;
  const arr = await res.json();
  return Array.isArray(arr) && typeof arr[0]?.sha === 'string' && arr[0].sha ? arr[0].sha : null;
}

async function _runCheckAndUpdateMapData({ force = false } = {}) {
  const state = loadUpdateState();
  const now = Date.now();
  const age = now - state.lastCheckedAt;
  const cooldown = state.lastCheckFailed ? FAILED_CHECK_COOLDOWN_MS : CHECK_COOLDOWN_MS;
  if (!force && state.lastCheckedAt && age >= 0 && age < cooldown) {
    return { ok:true, skipped:true, updated:false, state, output:state.lastCheckFailed ?
      'Checked recently (15min retry cooldown).' : 'Checked recently (12h cooldown).' };
  }

  const logs = [];
  let updatedAny = false;
  let failed = false;
  const mapUpdates = new Map();
  function noteSource(src,latestSha,text,changed) {
    if (latestSha) state.shas[src.id]=latestSha;
    else delete state.shas[src.id];
    state.digests[src.id]=digest(text);
    logs.push((changed?'[UPDATED] ':'[OK] ')+src.repo+'/'+src.repoPath+(changed?' (updated cache)':' (unchanged cache)'));
  }

  for (const src of SOURCES) {
    try {
      const latestSha = await fetchLatestCommitSha(src.repo, src.repoPath);
      let current = null, currentValid = false;
      try {
        current = fs.readFileSync(src.destPath,'utf8');
        readSource(src.destPath,current);
        currentValid = true;
      } catch {}
      // Revision metadata alone cannot prove the bytes on disk still match.
      // Legacy state without a digest refetches once. Explicit refresh can repair
      // even a structurally valid but locally changed cache.
      if (!force && latestSha && latestSha === state.shas[src.id] &&
          currentValid && digest(current) === state.digests[src.id]) {
        logs.push('[OK] '+src.repo+'/'+src.repoPath+' is up to date ('+latestSha.slice(0,7)+')');
        continue;
      }

      const resp = await fetch(src.rawUrl, {
        headers:{'User-Agent':'LootGoblinMod-Updater'},
        signal:AbortSignal.timeout(25000),
      });
      if (!resp.ok) throw Error('HTTP '+resp.status);
      const text=await resp.text();
      validateSourceUpdate(src.destPath,text);
      const changed = text !== current;
      if (src.rebuildDerived) {
        mapUpdates.set(src.destPath,{src,latestSha,text,changed});
      } else {
        if (changed) atomicWrite(src.destPath,text);
        updatedAny ||= changed;
        noteSource(src,latestSha,text,changed);
      }
    } catch (err) {
      failed=true;
      logs.push('[WARN] '+src.repo+'/'+src.repoPath+': '+err.message);
    }
  }

  try {
    const changed = await updateCoordinates(atomicWrite);
    updatedAny ||= changed;
    logs.push(changed ? '[UPDATED] GTAVIMap coordinates' : '[OK] GTAVIMap coordinates unchanged');
  } catch (err) {
    failed=true;
    logs.push('[WARN] Keeping previous GTAVIMap coordinates: '+err.message);
  }

  if ([...mapUpdates.values()].some(x=>x.changed) || (force && fs.existsSync(LOCS_PATH))) {
    try {
      const sourceText = file=>mapUpdates.get(file)?.text ?? fs.readFileSync(file,'utf8');
      const locs=parseJsonSource(LOCS_PATH,sourceText(LOCS_PATH)).value;
      const placesData=parseJsonSource(PLACES_PATH,sourceText(PLACES_PATH)).value;
      const result=buildDerived(locs,placesData);
      const group = [...mapUpdates.values()].map(x=>[x.src.destPath,x.text]).concat(result.files);
      // Always commit even when an independent source has already changed.
      const changed=commitFileGroup(group);
      updatedAny ||= changed;
      state.counts=result.counts;
      for (const {src,latestSha,text,changed} of mapUpdates.values()) noteSource(src,latestSha,text,changed);
      logs.push('[REBUILT] uniqueWeapons='+result.counts.uniqueWeapons+', weaponPickups='+result.counts.weaponPickups+
        ', standoutVehicles='+result.counts.standoutVehicles+', extraPois='+result.counts.extraPois);
      const fromLocs = Object.entries(result.counts.choices || {}).filter(([,c])=>c.source==='fbritoferreira');
      logs.push('[SOURCES] '+fromLocs.length+' categories taken from fbritoferreira/gta6: '+
        fromLocs.map(([k,c])=>k+' '+c.locations+' (save-garage '+c.places+')').join(', '));
    } catch (err) {
      failed=true;
      if (err.rollbackIncomplete) throw err; // no successful result for a mixed cache
      logs.push('[WARN] Keeping previous location/places snapshot: '+err.message);
    }
  } else {
    // All fetched map sources were unchanged; persist their verified digest.
    for (const {src,latestSha,text} of mapUpdates.values()) noteSource(src,latestSha,text,false);
  }

  state.lastCheckedAt=now;
  state.lastCheckFailed=failed;
  if (updatedAny) state.lastUpdatedAt=now;
  try { saveUpdateState(state); }
  catch (err) {
    // Committed map/TSV bytes are still valid. Notify the caller to refresh its
    // in-memory catalog; stale metadata will cause a safe retry on next startup.
    state.lastCheckFailed=true;
    logs.push('[WARN] Could not store map update metadata: '+err.message);
  }

  return {ok:true, skipped:false, updated:updatedAny, state, output:logs.join('\n')};
}

function checkAndUpdateMapData(opts = {}) {
  if (inFlightUpdate) return inFlightUpdate;
  inFlightUpdate = _runCheckAndUpdateMapData(opts).finally(() => {
    inFlightUpdate = null;
  });
  return inFlightUpdate;
}

module.exports = {
  loadUpdateState,
  rebuildDerivedFromLocations,
  checkAndUpdateMapData,
};
