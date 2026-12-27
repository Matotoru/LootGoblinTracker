'use strict';

const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..');
const MAP_DATA_DIR = path.join(REPO_ROOT, 'vendor', 'gta6-leonida-map-data', 'data');
const HASH_DB_SAVE_DIR = path.join(REPO_ROOT, 'vendor', 'gta6-hash-database', 'data', 'save');

function normalizeHash(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return (value >>> 0).toString(16).padStart(8, '0');
  }
  if (typeof value !== 'string') return null;
  let cleaned = value.trim().toLowerCase();
  if (cleaned.startsWith('0x')) cleaned = cleaned.slice(2);
  if (!/^[0-9a-f]{1,16}$/.test(cleaned)) return null;
  if (cleaned.length > 8 && /^0+$/.test(cleaned.slice(0, cleaned.length - 8))) {
    cleaned = cleaned.slice(-8);
  }
  return cleaned.length <= 8 ? cleaned.padStart(8, '0') : cleaned;
}

function parseTsv(filePath) {
  if (!fs.existsSync(filePath)) {
    return [];
  }
  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split(/\r?\n/);
  if (lines.length === 0) return [];

  const headerLine = lines[0].replace(/^\uFEFF/, '');
  const headers = headerLine.split('\t').map((h) => h.trim());
  const rows = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !line.trim()) continue;
    const cols = line.split('\t');
    const row = {};
    for (let j = 0; j < headers.length; j++) {
      const key = headers[j];
      if (!key) continue;
      let val = cols[j] !== undefined ? cols[j].trim() : '';
      if (val.length >= 2 && val.startsWith('"') && val.endsWith('"')) {
        val = val.slice(1, -1).replace(/""/g, '"');
      }
      row[key] = val;
    }
    rows.push(row);
  }
  return rows;
}

function loadJsonFile(filePath) {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function loadDataCatalog(options = {}) {
  const mapDataDir = options.mapDataDir || MAP_DATA_DIR;
  const hashDbSaveDir = options.hashDbSaveDir || HASH_DB_SAVE_DIR;

  const markers = loadJsonFile(path.join(mapDataDir, 'gta-6-markers.json'));
  const thresholds = loadJsonFile(path.join(mapDataDir, 'completion-100-thresholds.json'));
  // Seven poster records represent two actual playlist completions (save-garage issue #780).
  // Story's game-owned line is percentage (not mission count), 50% weight.
  const storyThreshold = thresholds?.thresholds?.find(row => row.key === 'story');
  if(storyThreshold) Object.assign(storyThreshold,{category:'Main Story Completion',required_for_100:100,total_in_game:100,unit:'percent'});
  const playlistThreshold = thresholds?.thresholds?.find(row => row.key === 'playlists');
  if (playlistThreshold) Object.assign(playlistThreshold, {required_for_100:2,total_in_game:2});
  const meditationThreshold = thresholds?.thresholds?.find(row => row.key === 'meditation');
  if (meditationThreshold) Object.assign(meditationThreshold, {required_for_100:15,total_in_game:18});

  const sourceRows = parseTsv(path.join(hashDbSaveDir, 'collectibles.tsv'));
  const ignoredHoops = new Set(sourceRows.filter(r=>r.category==='basketball hoops').map(r=>normalizeHash(r.key_hash)));
  const collectibles = sourceRows.filter(r=>!ignoredHoops.has(normalizeHash(r.key_hash)));
  const vehicles = parseTsv(path.join(hashDbSaveDir, 'vehicle_compendium.tsv'));
  const NON_GANG_OWNERS = new Set(['bankdruthers', 'bankfleecavcia', 'e6902700', 'compoundkingfishersstilthouse']);
  const gang_operations = parseTsv(path.join(hashDbSaveDir, 'gang_operations.tsv')).filter(
    (item) => item.kind !== 'bank' && !NON_GANG_OWNERS.has(String(item.owner || '').trim().toLowerCase())
  );
  const robbery_locations = parseTsv(path.join(hashDbSaveDir, 'robbery_locations.tsv'));
  const missions = parseTsv(path.join(hashDbSaveDir, 'missions_and_tasks.tsv'));

  const cardDetails = require('./collection_details.json').cards.items;
  const cardMapFile = path.join(REPO_ROOT, 'vendor', 'gta6-weapons-data', 'card_map.json');
  const cardMapData = loadJsonFile(cardMapFile);
  const cardByHash = (cardMapData && cardMapData.cards) || {};

  const hashIndex = new Map();
  const seenCollectibles = new Set();

  for (const item of collectibles) {
    const h = normalizeHash(item.key_hash);
    if (!h) continue;
    seenCollectibles.add(h);
    const card = cardByHash[h];
    if (card) {
      item.name = card.label || item.name || h;
      item.category = `Card: ${card.setName}`;
      item.cardSet = card.setName;
      // Correct shared color variants and missing aliases using verified map IDs.
      const pin = cardDetails[h]?.mapPin;
      item.placeId = pin?.id || card.placeId || '';
      const point = pin || card;
      if (Number.isFinite(point.wx) && Number.isFinite(point.wy)) {
        item.wx = point.wx;
        item.wy = point.wy;
      }
    }
    hashIndex.set(h, {
      hash: h,
      type: 'collectible',
      name: item.name || h,
      category: item.category || 'Collectible',
    });
  }

  const extraCollFile = path.join(REPO_ROOT, 'vendor', 'gta6-weapons-data', 'extra_collectibles.json');
  const extraColl = loadJsonFile(extraCollFile);
  if (Array.isArray(extraColl)) {
    for (const ec of extraColl) {
      const h = normalizeHash(ec.key_hash);
      if (!h || seenCollectibles.has(h)) continue;
      seenCollectibles.add(h);
      const row = { key_hash: `0x${h}`, name: ec.name || h, category: ec.category || 'Collectible' };
      collectibles.push(row);
      hashIndex.set(h, {
        hash: h,
        type: 'collectible',
        name: row.name,
        category: row.category,
      });
    }
  }

  // Load real in-game vehicle display names from gta6-native-db & gta6-hash-database
  const vehicleDisplayByModel = new Map();
  const hashDbVehFile = path.join(REPO_ROOT, 'vendor', 'gta6-hash-database', 'data', 'game', 'vehicles.tsv');
  for (const row of parseTsv(hashDbVehFile)) {
    const m = (row.model || '').trim().toLowerCase();
    const dn = (row.display_name || '').trim();
    const make = (row.make || '').trim();
    if (m && dn) {
      vehicleDisplayByModel.set(m, make && !dn.toLowerCase().includes(make.toLowerCase()) ? `${make} ${dn}` : dn);
    }
  }
  const nativeDbVehFile = path.join(REPO_ROOT, 'vendor', 'gta6-native-db', 'names', 'vehicles.tsv');
  for (const row of parseTsv(nativeDbVehFile)) {
    const m = (row.model || '').trim().toLowerCase();
    const dn = (row.display || '').trim();
    if (m && dn && !vehicleDisplayByModel.has(m)) {
      vehicleDisplayByModel.set(m, dn);
    }
  }

  for (const item of vehicles) {
    const mKey = (item.model || '').trim().toLowerCase();
    const realDisplay = vehicleDisplayByModel.get(mKey);
    if (realDisplay) {
      item.display_name = realDisplay;
    }
    const h = normalizeHash(item.compendium_key);
    if (h) {
      hashIndex.set(h, {
        hash: h,
        type: 'vehicle',
        name: realDisplay || item.game_name || item.model || h,
        category: item.page || 'Vehicle',
        model: item.model,
      });
    }
  }

  for (const item of gang_operations) {
    const h = normalizeHash(item.owner_hash);
    if (h) {
      hashIndex.set(h, {
        hash: h,
        type: 'gang_operation',
        name: item.map_name || item.owner || h,
        category: item.gang || item.kind || 'Gang Operation',
        countsFor100: item.counts_for_100 === 'yes',
      });
    }
  }

  for (const item of robbery_locations) {
    const h = normalizeHash(item.id);
    if (h) {
      hashIndex.set(h, {
        hash: h,
        type: 'robbery_location',
        name: item.label || item.name || h,
        category: item.type || 'Robbery',
      });
    }
  }

  for (const item of missions) {
    const h = normalizeHash(item.content_id);
    if (h) {
      hashIndex.set(h, {
        hash: h,
        type: 'mission',
        name: item.title || item.mission_id || h,
        category: item.kind || 'Mission',
      });
    }
  }

  // Load clean weapon variant display names generated from Save Garage itemcatalog (129 variants)
  const weaponKitMapFile = path.join(REPO_ROOT, 'vendor', 'gta6-weapons-data', 'weaponkit_map.json');
  const weaponKitMap = loadJsonFile(weaponKitMapFile);
  if (weaponKitMap && Array.isArray(weaponKitMap.kits)) {
    for (const kit of weaponKitMap.kits) {
      const h = normalizeHash(kit.hash);
      if (h) {
        hashIndex.set(h, {
          hash: h,
          type: 'weapon',
          name: kit.label || kit.rawName || h,
          category: 'weapons',
        });
      }
    }
  }

  const items_all = parseTsv(path.join(hashDbSaveDir, 'items.tsv'));
  for (const item of items_all) {
    if (!/^weaponkit_/i.test(item.name || '')) continue;
    const h = normalizeHash(item.hash);
    if (h && !hashIndex.has(h)) {
      hashIndex.set(h, {
        hash: h,
        type: 'weapon',
        name: item.game_label || item.name || h,
        category: 'weapons',
      });
    }
  }

  const catalog = {
    counts: {
      collectibles: collectibles.length,
      vehicles: vehicles.length,
      gang_operations: gang_operations.length,
      robbery_locations: robbery_locations.length,
      missions: missions.length,
    },
    collectibles,
    vehicles,
    gang_operations,
    robbery_locations,
    missions,
  };

  function lookupHash(rawHash) {
    const h = normalizeHash(rawHash);
    if (!h) return null;
    return hashIndex.get(h) || null;
  }

  return {
    markers,
    thresholds,
    catalog,
    hashIndex,
    ignoredHoops,
    lookupHash,
    normalizeHash,
  };
}

module.exports = {
  REPO_ROOT,
  MAP_DATA_DIR,
  HASH_DB_SAVE_DIR,
  normalizeHash,
  parseTsv,
  loadDataCatalog,
};
