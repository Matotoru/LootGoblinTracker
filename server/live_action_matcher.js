'use strict';

const fs = require('fs');
const path = require('path');
const verifiedContainers = new Map(Object.entries(require('./verified_containers.json')));

function withVerifiedContainers(points) {
  if (!Array.isArray(points)) return [];
  return points.map(pin => {
    const position = pin?.subcat === 'yellow-loot-boxes' && verifiedContainers.get(pin.id);
    return position ? {...pin, ...position} : pin;
  });
}

const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_PLACES_PATH = path.join(REPO_ROOT, 'vendor', 'save-garage', 'ui', 'map', 'places.json');
const DEFAULT_EXTRAS_PATH = path.join(REPO_ROOT, 'vendor', 'gta6-weapons-data', 'extra_pois.json');
const DEFAULT_WEAPONS_PATH = path.join(REPO_ROOT, 'vendor', 'gta6-weapons-data', 'unique_weapons.json');
const DEFAULT_DETAILS_PATH = path.join(REPO_ROOT, 'server', 'collection_details.json');
const DEFAULT_CARD_MAP_PATH = path.join(REPO_ROOT, 'vendor', 'gta6-weapons-data', 'card_map.json');

const OVERLAY_COLLECTIBLE_SUBCATS = new Set([
  'flamingos', 'street-art', 'doubloons', 'meteorites', 'kenton',
  'watches', 'style-magazines', 'book-swaps', 'reading', 'underwater',
  'landmarks', 'curiosities', 'sculptures', 'no-flusher', 'billboards',
  'playlists', 'murals', 'wyman', 'effigies', 'treasures',
  'yellow-loot-boxes', 'scoops', 'hidden-packages', 'clothing-pickups',
  'bottles', 'new-discoveries', 'tattoo-magazines',
]);

const ALLOWED_LIVE_ACTION_SUBCATS = new Set([
  'yellow-loot-boxes',
  'scoops',
  'hidden-packages',
  'clothing-pickups',
  'bottles',
  'playlists',
  'murals',
  'effigies',
  'treasures',
]);

const FORBIDDEN_LIVE_ACTION_SUBCATS = new Set([
  'encounters',
  'random_event',
  'random-events',
  'random_events',
]);

function readJsonSafe(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Load all pins belonging to the 9 live-action trackable collectible subcategories
 * using the exact same ID, subcat, and world-coordinate conventions as dashboard/app.js.
 */
function loadLiveActionPins(options = {}) {
  if (Array.isArray(options.pins)) {
    return options.pins
      .filter((p) => p && p.id && ALLOWED_LIVE_ACTION_SUBCATS.has(String(p.subcat)) &&
                     Number.isFinite(Number(p.wx)) && Number.isFinite(Number(p.wy)))
      .map((p) => ({
        id: String(p.id),
        subcat: String(p.subcat),
        name: String(p.name || p.id),
        wx: Number(p.wx),
        wy: Number(p.wy),
        wz: p.wz,
        wzVerified: p.wzVerified === true,
      }));
  }

  const placesData = options.placesData || readJsonSafe(options.placesPath || DEFAULT_PLACES_PATH);
  const extraPoisData = withVerifiedContainers(options.extraPoisData || readJsonSafe(options.extrasPath || DEFAULT_EXTRAS_PATH));
  const detailsData = options.detailsData || readJsonSafe(options.detailsPath || DEFAULT_DETAILS_PATH);

  const replacedByExtras = new Set(['standouts', 'jewelry']);
  if (Array.isArray(extraPoisData)) {
    for (const ep of extraPoisData) {
      if (ep && ep.replacesPlaces && ep.subcat) {
        replacedByExtras.add(String(ep.subcat));
      }
    }
  }

  const exactKentonIds = new Set();
  const kentonItems = detailsData?.kenton?.items || {};
  for (const entry of Object.values(kentonItems)) {
    for (const pin of entry?.pins || []) {
      if (Array.isArray(pin) && pin[4]) exactKentonIds.add(String(pin[4]));
    }
  }
  const hasFullKenton = exactKentonIds.size >= 41;

  const catMetaById = new Map();
  if (Array.isArray(placesData?.cats)) {
    for (const c of placesData.cats) {
      if (c && c.id) catMetaById.set(String(c.id), c);
    }
  }

  const pins = [];
  const seenIds = new Set();
  const addPin = (pin) => {
    if (!pin || !pin.id || !ALLOWED_LIVE_ACTION_SUBCATS.has(pin.subcat)) return;
    const key = pin.id.toLowerCase();
    if (seenIds.has(key)) return;
    seenIds.add(key);
    // A numeric catalog elevation alone is not proof of the object's floor.
    const verified = verifiedContainers.get(key);
    pin.wzVerified = Boolean(verified && verified.wx === pin.wx &&
      verified.wy === pin.wy && verified.wz === pin.wz);
    pins.push(pin);
  };

  if (placesData && placesData.pts && typeof placesData.pts === 'object') {
    const getAt = (col, idx) => (col && col[idx] !== undefined && col[idx] !== null ? String(col[idx]) : '');
    for (const [catId, bucket] of Object.entries(placesData.pts)) {
      if (replacedByExtras.has(catId)) continue;
      if (!bucket || !Array.isArray(bucket.p)) continue;

      let targetSubcat = catId;
      if (catId === 'kenton' && hasFullKenton) {
        targetSubcat = 'treasures';
      }
      if (!ALLOWED_LIVE_ACTION_SUBCATS.has(targetSubcat)) continue;

      const meta = catMetaById.get(catId) || { name: catId };
      const coords = bucket.p;
      const ids = bucket.id || null;
      const titles = bucket.t || null;
      const subs = bucket.s || null;
      const count = Math.floor(coords.length / 3);

      for (let i = 0; i < count; i += 1) {
        const wx = Number(coords[i * 3]);
        const wy = Number(coords[i * 3 + 1]);
        if (!Number.isFinite(wx) || !Number.isFinite(wy)) continue;
        const id = getAt(ids, i) || `${catId}_${i}`;
        if (catId === 'kenton' && exactKentonIds.has(id)) continue;
        const title = getAt(titles, i) || getAt(subs, i) || `${meta.name || catId} #${i + 1}`;
        addPin({ id, subcat: targetSubcat, name: title, wx, wy, wz: coords[i * 3 + 2] });
      }
    }
  }

  if (Array.isArray(extraPoisData)) {
    for (let i = 0; i < extraPoisData.length; i += 1) {
      const ep = extraPoisData[i];
      if (!ep || !Number.isFinite(ep.wx) || !Number.isFinite(ep.wy)) continue;
      let subcat = String(ep.subcat || '');
      if (subcat === 'kenton' && hasFullKenton && !exactKentonIds.has(String(ep.id || ''))) {
        subcat = 'treasures';
      }
      if (!ALLOWED_LIVE_ACTION_SUBCATS.has(subcat)) continue;
      const id = ep.id ? String(ep.id) : `${subcat}_${i}`;
      addPin({
        id,
        subcat,
        name: String(ep.name || ep.catName || subcat),
        wx: Number(ep.wx),
        wy: Number(ep.wy),
        wz: ep.wz,
      });
    }
  }

  return pins;
}

/**
 * Spatial pin matcher gated strictly on non-proximity in-game action triggers
 * (native category delta, stat delta, or completed loot target entity).
 */
function createLiveActionMatcher(options = {}) {
  const pins = loadLiveActionPins(options);

  function matchLiveActionPickup(input, alreadyCollectedSet = null) {
    if (!input || typeof input !== 'object') return null;
    const x = Number(input.x);
    const y = Number(input.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

    const rawSubcats = Array.isArray(input.subcats) ? input.subcats : [];
    const allowedSubcats = new Set();
    for (const s of rawSubcats) {
      const key = String(s || '').trim().toLowerCase();
      if (!key || FORBIDDEN_LIVE_ACTION_SUBCATS.has(key)) return null;
      if (ALLOWED_LIVE_ACTION_SUBCATS.has(key)) allowedSubcats.add(key);
    }
    if (allowedSubcats.size === 0) return null;

    const objectScan = input.action === 'object_already_looted' || input.action === 'object_looted';
    const rawRadius = input.action === 'object_already_looted' ? 4 : Number(input.radius);
    const radius = Number.isFinite(rawRadius) ? Math.min(25, Math.max(4, rawRadius)) : 12;

    const collected = alreadyCollectedSet instanceof Set ? alreadyCollectedSet : new Set();
    const candidates = [];
    for (const pin of pins) {
      if (!allowedSubcats.has(pin.subcat)) continue;
      // Only object scans report the object's elevation. Never use inferred map heights.
      const dz = objectScan && pin.wzVerified && Number.isFinite(input.z) && Number.isFinite(pin.wz) ? pin.wz - input.z : 0;
      if (Math.abs(dz) > 4) continue;
      const d = Math.hypot(pin.wx - x, pin.wy - y, dz);
      if (d <= radius) {
        candidates.push({ pin, d });
      }
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.d - b.d);

    const best = candidates[0];
    // A repeat observation of the nearest box must not unlock an unrelated nearby stash.
    if (collected.has(best.pin.id.toLowerCase())) return null;
    if (candidates.length > 1) {
      const second = candidates[1];
      if ((objectScan && second.d - best.d < 0.5) || (best.d > 4 && best.d * 1.5 > second.d)) {
        return null;
      }
    }

    return {
      id: best.pin.id,
      subcat: best.pin.subcat,
      name: best.pin.name,
      wx: best.pin.wx,
      wy: best.pin.wy,
      distance: Number(best.d.toFixed(2)),
    };
  }

  return {
    getPins: () => pins,
    matchLiveActionPickup,
  };
}

function normHexSimple(v) {
  if (!v) return '';
  let s = String(v).trim().toLowerCase().replace(/^0x/, '');
  if (/^[0-9a-f]{9,16}$/.test(s) && /^0+$/.test(s.slice(0, s.length - 8))) s = s.slice(-8);
  if (/^[0-9a-f]{1,8}$/.test(s)) return s.padStart(8, '0');
  return s;
}

/**
 * Build complete overlay pin list matching dashboard/app.js categories:
 * places.json + extra_pois.json + unique_weapons.json + collection_details.json + extended standouts.
 */
function loadOverlayPinsCatalog(extendedCatalog = null, fallbackMarkers = []) {
  const placesData = readJsonSafe(DEFAULT_PLACES_PATH);
  const extraPoisRaw = readJsonSafe(DEFAULT_EXTRAS_PATH);
  const extraPoisData = withVerifiedContainers(extraPoisRaw);
  const weaponsData = readJsonSafe(DEFAULT_WEAPONS_PATH);
  const detailsData = extendedCatalog?.collectionDetails || readJsonSafe(DEFAULT_DETAILS_PATH) || {};
  const cardMapData = readJsonSafe(DEFAULT_CARD_MAP_PATH);

  // Build world Z lookup from places.json (5,797 verified terrain/item heights) so 3D Pause Map
  // projects every pin at its true world elevation rather than the dynamic cursor zPlane.
  const placeZById = new Map();
  const placeZGrid = new Map();
  const Z_CELL = 250;
  if (placesData && placesData.pts) {
    for (const [catId, bucket] of Object.entries(placesData.pts)) {
      if (!bucket || !Array.isArray(bucket.p)) continue;
      const count = Math.floor(bucket.p.length / 3);
      for (let i = 0; i < count; i += 1) {
        const wx = Number(bucket.p[i * 3]);
        const wy = Number(bucket.p[i * 3 + 1]);
        const wz = Number(bucket.p[i * 3 + 2]);
        if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) continue;
        const pid = bucket.id && bucket.id[i] !== undefined && bucket.id[i] !== null
          ? String(bucket.id[i])
          : `${catId}_${i}`;
        placeZById.set(pid, wz);
        const cx = Math.floor(wx / Z_CELL);
        const cy = Math.floor(wy / Z_CELL);
        const ck = `${cx},${cy}`;
        let cell = placeZGrid.get(ck);
        if (!cell) {
          cell = [];
          placeZGrid.set(ck, cell);
        }
        cell.push({ wx, wy, wz });
      }
    }
  }
  const resolvePinWz = (id, wx, wy, explicitZ) => {
    if (Number.isFinite(explicitZ)) return Math.round(explicitZ * 10) / 10;
    if (id && placeZById.has(String(id))) return Math.round(placeZById.get(String(id)) * 10) / 10;
    if (Number.isFinite(wx) && Number.isFinite(wy) && placeZGrid.size > 0) {
      const cx = Math.floor(wx / Z_CELL);
      const cy = Math.floor(wy / Z_CELL);
      let bestDistSq = 300 * 300;
      let bestZ = NaN;
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          const cell = placeZGrid.get(`${cx + dx},${cy + dy}`);
          if (!cell) continue;
          for (const pt of cell) {
            const ddx = pt.wx - wx;
            const ddy = pt.wy - wy;
            const dsq = ddx * ddx + ddy * ddy;
            if (dsq < bestDistSq) {
              bestDistSq = dsq;
              bestZ = pt.wz;
            }
          }
        }
      }
      if (Number.isFinite(bestZ)) return Math.round(bestZ * 10) / 10;
    }
    return 12;
  };

  const presetByLocation = new Map();
  const standouts = Array.isArray(extendedCatalog?.standouts) ? extendedCatalog.standouts : [];
  for (const preset of standouts) {
    if (preset.extraPin) extraPoisData.push(preset.extraPin);
    for (const locId of preset.locations || []) {
      presetByLocation.set(String(locId), normHexSimple(preset.id));
    }
  }

  const cardHashByPinId = new Map();
  for (const [h, card] of Object.entries((cardMapData && cardMapData.cards) || {})) {
    const pid = detailsData?.cards?.items?.[normHexSimple(h)]?.mapPin?.id || card?.placeId;
    if (pid) cardHashByPinId.set(String(pid), normHexSimple(h));
  }

  const exactPins = [];
  const replacedIds = new Set();
  const exactSubcatMap = {
    flamingos: 'flamingos',
    rocks: 'meteorites',
    scans: 'new-discoveries',
    kenton: 'kenton',
    coins: 'doubloons',
    watches: 'watches',
    style: 'clothing-pickups',
  };
  for (const [group, subcat] of Object.entries(exactSubcatMap)) {
    for (const [hash, entry] of Object.entries(detailsData?.[group]?.items || {})) {
      if (entry.worldGroup !== subcat) continue;
      for (const pin of entry.pins || []) {
        const [, wx, wy, , pid] = pin;
        if (!Number.isFinite(wx) || !Number.isFinite(wy) || !pid) continue;
        replacedIds.add(String(pid));
        const explicitZ = pin.length >= 6 && pin[5] !== null && pin[5] !== undefined ? Number(pin[5]) : NaN;
        exactPins.push({
          id: String(pid),
          name: String(entry.title || pid),
          wx: Number(wx),
          wy: Number(wy),
          wz: resolvePinWz(pid, Number(wx), Number(wy), explicitZ),
          c: subcat,
          gh: normHexSimple(hash),
        });
      }
    }
  }

  // Exact street-art / book-swaps / reading / style-magazines / wyman gameHash bindings from collectionDetails
  const pinHashLookup = new Map();
  for (const grp of ['street', 'books', 'magazines', 'style', 'wyman']) {
    for (const [hash, entry] of Object.entries(detailsData?.[grp]?.items || {})) {
      const pins = entry?.pins || [];
      if (pins.length === 1 && pins[0][0]) {
        pinHashLookup.set(String(pins[0][0]), normHexSimple(hash));
      }
    }
  }

  const replacedByExtras = new Set(['standouts', 'jewelry']);
  for (const ep of extraPoisData) {
    if (ep && ep.replacesPlaces && ep.subcat) replacedByExtras.add(String(ep.subcat));
  }
  const hasAllFlamingos = exactPins.filter((p) => p.c === 'flamingos').length === 125;
  const hasAllOcio = exactPins.filter((p) => p.c === 'doubloons').length === 4;
  const hasAllKenton = exactPins.filter((p) => p.c === 'kenton').length === 41;

  const result = [];
  const seenIds = new Set();
  const pushPin = (pin) => {
    if (!pin || !pin.id || !Number.isFinite(pin.wx) || !Number.isFinite(pin.wy)) return;
    const key = String(pin.id).toLowerCase();
    if (seenIds.has(key)) return;
    seenIds.add(key);
    result.push(pin);
  };

  // Prefer exact collection_details pins where mapped
  for (const p of exactPins) pushPin(p);

  if (placesData && placesData.pts) {
    const getAt = (col, idx) => (col && col[idx] !== undefined && col[idx] !== null ? String(col[idx]) : '');
    const catMeta = new Map((placesData.cats || []).filter((c) => c && c.id).map((c) => [String(c.id), c]));
    for (const [catId, bucket] of Object.entries(placesData.pts)) {
      if (replacedByExtras.has(catId) || !bucket || !Array.isArray(bucket.p)) continue;
      if (hasAllFlamingos && catId === 'flamingos') continue;
      const meta = catMeta.get(catId) || { name: catId };
      const count = Math.floor(bucket.p.length / 3);
      for (let i = 0; i < count; i += 1) {
        const wx = Number(bucket.p[i * 3]);
        const wy = Number(bucket.p[i * 3 + 1]);
        if (!Number.isFinite(wx) || !Number.isFinite(wy)) continue;
        const id = getAt(bucket.id, i) || `${catId}_${i}`;
        if (replacedIds.has(id)) continue;
        if (hasAllOcio && /^treasure-05[1-4]$/.test(id) && catId === 'doubloons') continue;
        let subcat = catId;
        if (catId === 'cards') {
          subcat = `cardset:${getAt(bucket.s, i) || 'Collectible cards'}`;
        } else if (hasAllKenton && catId === 'kenton') {
          subcat = 'treasures';
        }
        const rawKey = getAt(bucket.k, i);
        let gh = pinHashLookup.get(id) || cardHashByPinId.get(id) || '';
        if (!gh && (catId === 'stunt-jumps' || catId === 'under-bridges' || catId === 'knife-flights') && rawKey) {
          gh = normHexSimple(rawKey);
        }
        const rawZ = bucket.p[i * 3 + 2];
        const explicitZ = rawZ !== null && rawZ !== undefined ? Number(rawZ) : NaN;
        const wz = resolvePinWz(id, wx, wy, explicitZ);
        const name = getAt(bucket.t, i) || getAt(bucket.s, i) || `${meta.name || catId} #${i + 1}`;
        pushPin({ id, name, wx, wy, wz, c: subcat, gh });
      }
    }
  }

  for (const w of Array.isArray(weaponsData) ? weaponsData : []) {
    if (!w || !w.isUnique || !Number.isFinite(w.wx) || !Number.isFinite(w.wy)) continue;
    const wid = String(w.id || `weap_${result.length}`);
    const wExplicitZ = w.wz !== null && w.wz !== undefined ? Number(w.wz) : NaN;
    pushPin({
      id: wid,
      name: String(w.name || 'Unique weapon'),
      wx: Number(w.wx),
      wy: Number(w.wy),
      wz: resolvePinWz(wid, Number(w.wx), Number(w.wy), wExplicitZ),
      c: 'unique-weapons',
      gh: normHexSimple(w.kitHash || ''),
    });
  }

  for (let i = 0; i < extraPoisData.length; i += 1) {
    const ep = extraPoisData[i];
    if (!ep || !Number.isFinite(ep.wx) || !Number.isFinite(ep.wy)) continue;
    const id = String(ep.id || `${ep.subcat}_${i}`);
    if (replacedIds.has(id)) continue;
    let subcat = String(ep.subcat || '');
    if (hasAllKenton && subcat === 'kenton') subcat = 'treasures';
    const gh = subcat === 'standouts' ? (presetByLocation.get(id) || '') : (pinHashLookup.get(id) || '');
    const eExplicitZ = ep.wz !== null && ep.wz !== undefined ? Number(ep.wz) : NaN;
    pushPin({
      id,
      name: String(ep.name || ep.catName || subcat),
      wx: Number(ep.wx),
      wy: Number(ep.wy),
      wz: resolvePinWz(id, Number(ep.wx), Number(ep.wy), eExplicitZ),
      c: subcat,
      gh,
    });
  }

  if (result.length === 0 && Array.isArray(fallbackMarkers)) {
    for (const m of fallbackMarkers) {
      const wx = Number(m.wx ?? m.x);
      const wy = Number(m.wy ?? m.y);
      if (!Number.isFinite(wx) || !Number.isFinite(wy)) continue;
      const mid = String(m.id || `m_${result.length}`);
      const mExplicitZ = (m.wz ?? m.z) !== null && (m.wz ?? m.z) !== undefined ? Number(m.wz ?? m.z) : NaN;
      pushPin({
        id: mid,
        name: String(m.name || m.id || ''),
        wx,
        wy,
        wz: resolvePinWz(mid, wx, wy, mExplicitZ),
        c: String(m.catId || m.subcat || m.category || '').toLowerCase(),
        gh: normHexSimple(m.gameHash || ''),
      });
    }
  }

  return result;
}

module.exports = {
  withVerifiedContainers,
  ALLOWED_LIVE_ACTION_SUBCATS,
  FORBIDDEN_LIVE_ACTION_SUBCATS,
  OVERLAY_COLLECTIBLE_SUBCATS,
  loadLiveActionPins,
  createLiveActionMatcher,
  loadOverlayPinsCatalog,
};
