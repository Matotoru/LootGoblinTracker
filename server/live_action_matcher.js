'use strict';

const fs = require('fs');
const path = require('path');
const {verifiedEntry, alternateCard, readingIndex, animalIndex} = require('../dashboard/collection');
const {canonical} = require('../dashboard/pin_aliases');
const worldPlacements = require('./world_placements.json');
const verifiedContainers = new Map(Object.entries(require('./verified_containers.json')));

// Independent object positions from story records. Only trust the elevation
// while all three catalog coordinates still agree with the measurement.
const measuredPositions = new Map([
  ...Object.entries(require('./map_coordinates.json').observedScoops),
  ['1u9fca9',[-4164.173,6889.649,92.333]],
  ['6d086w',[-3484.202,7552.329,73.144]],
  ['yellow-loot-box-625',[-6485.773,3096.867,4.054]],
  ['yellow-loot-box-895',[-2485.178,693.685,17.065]],
  ['yellow-loot-box-561',[-3476.479,7424.349,45.713]],
  ['yellow_box_48d7f431',[-1837.241,7636.257,52.598]],
]);

// Map data: GTAVIMap by jeanropke (https://jeanropke.github.io/GTAVIMap/).
// Keep existing IDs for progress. Scoop IDs use the Save Garage FNV-1a key.
// Box pairs are mutual nearest neighbours within 20 m with a separation
// margin of max(3 m, 50%); egg pairs were reviewed by name and location.
const {coordinates} = require('./coordinate_feed');
const {applyContainerWorldRows,configs:containerWorldConfigs} = require('./container_world_proofs');
const {applyPhonePositions,isReservedPhone}=require('./phone_world_positions');
const {applyHoopSupplement}=require('./hoop_supplement');
const weaponLocations = require('../dashboard/weapon_locations');
const {precisePlaces, preciseExtra, includeSurveyedCards,isManualLocationId,isReviewedSourceDuplicateId,reviewedSourceDuplicate} = require('./place_positions');
function withScoopCoordinates(places, includePhotos = false) {
  places = precisePlaces(places);
  const bucket = places?.pts?.scoops;
  if (!Array.isArray(bucket?.id) || !Array.isArray(bucket.p)) return places;
  const id = [...bucket.id], p = [...bucket.p];
  const indices = new Map(id.map((key,i)=>[key,i]));
  // Keep the story IDs even if a later feed adds the same placement.
  const positions = Object.entries(coordinates.scoops).map(([id,[,x,y,z]])=>[id,[x,y,z]]);
  for (const [key, [x,y,z]] of [...positions,...Object.entries(coordinates.observedScoops)]) {
    const index = indices.get(key) ?? id.length;
    indices.set(key,index);
    id[index] = key;
    p[index*3] = x;
    p[index*3+1] = y;
    p[index*3+2] = z;
  }
  // Bind the exact authored Scoop locations before any optional display-photo/title joins.
  const scoopTitle=places.cats?.find(c=>c.id==='scoops')?.name || 'scoops';
  const scoopRows=id.map((key,i)=>({id:key,subcat:'scoops',
    name:String(bucket.t?.[i]||bucket.s?.[i]||`${scoopTitle} #${i+1}`),
    wx:p[i*3],wy:p[i*3+1],wz:p[i*3+2]}));
  const exactRows=applyContainerWorldRows(scoopRows,[],coordinates,{descriptors:[containerWorldConfigs.scoops.descriptor]});
  exactRows.forEach((row,i)=>{p[i*3]=row.wx;p[i*3+1]=row.wy;p[i*3+2]=row.wz;});
  const pictures = {}, descriptions = {}, titles = {...bucket.t};
  if (includePhotos) {
    const source = readJsonSafe(path.join(REPO_ROOT,'vendor','gta6-weapons-data','locations.json'));
    const matches = new Map();
    for (const point of Array.isArray(source) ? source : []) {
      if (point?.kind !== 'scoop' || !Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
      const verified = indices.get(point.id);
      if (verified !== undefined && Object.hasOwn(coordinates.observedScoops,point.id) &&
          Math.hypot((point.x-512)*32-p[3*verified],(512-point.y)*32-p[3*verified+1])<=12) {
        if (point.name) titles[verified] = point.name;
        if (point.description) descriptions[verified] = point.description;
        if (point.screenshot === 'screenshots/gta6-'+point.id+'.webp') matches.set(verified, point.screenshot);
        continue;
      }
      if (!/^screenshots\/[a-zA-Z0-9_-]+\.(webp|jpg|png)$/.test(point.screenshot)) continue;
      const x = (point.x-512)*32, y = (512-point.y)*32;
      const near = [];
      for (let i=0;i<id.length;i++) {
        if ((p[3*i]-x)**2+(p[3*i+1]-y)**2 <= 16) near.push(i);
      }
      if (near.length===1) matches.set(near[0], matches.has(near[0]) ? null : point.screenshot);
    }
    for (const [index,file] of matches) {
      if (file) pictures[index]='https://raw.githubusercontent.com/fbritoferreira/gta6/main/public/'+file;
    }
  }
  const cats = places.cats?.map(c => c.id==='scoops' ? {...c,n:id.length} : c);
  return {...places,cats,pts:{...places.pts,scoops:{...bucket,id,p,pictures,t:titles,descriptions}}};
}

function mapExtras(points) {
  // Keep the source snapshot intact for subsequent updates and rollbacks.
  // Reserve the exact placement before proximity matching any new pins.
  const cards = new Map();
  const result = includeSurveyedCards(withVerifiedContainers(points)).map(preciseExtra).filter(pin => {
    const id = reviewedSourceDuplicate(pin,coordinates) || canonical(pin?.id);
    if (id === pin?.id) return true;
    if (!cards.has(id)) cards.set(id,[]);
    cards.get(id).push(pin);
    return false;
  });
  // The GTAVIMap catalog may be newer than the bundled Open map. Preserve
  // existing IDs even if a future Open snapshot also supplies the same object.
  const ids = new Set(result.map(p=>p?.id));
  for (const [subcat,table,additional,label,section] of [
    ['yellow-loot-boxes',coordinates.boxes,coordinates.additional,'Yellow Loot Box','COLLECTIBLES'],
    ['easter-eggs',coordinates.eggs,coordinates.extraEggs,'Easter Egg','MISSIONS']
  ]) {
    const candidates = result.filter(p=>p?.subcat===subcat && !isReviewedSourceDuplicateId(p.id) && !Object.hasOwn(table,p.id) && !Object.hasOwn(additional,p.id));
    const pending = new Map(Object.entries(additional));
    for (const [id,[,x,y,z]] of Object.entries(table)) {
      if (!ids.has(id)) pending.set(id,[x,y,z]);
    }
    const matches = new Map();
    const exactly = new Map();
    for (const pin of candidates) {
      const near = [];
      for (const [id,[x,y]] of pending) {
        if (cards.has(id)) continue;
        const d = Math.hypot(x-pin.wx,y-pin.wy);
        if (d<4) near.push({id,d});
      }
      near.sort((a,b)=>a.d-b.d);
      if (!near.length || (near.length>1 && near[0].d+0.5>=near[1].d)) continue;
      const {id,d} = near[0];
      if (d<0.1) exactly.set(id,pin);
      matches.set(id,matches.has(id) ? null : pin);
    }
    for (const [id,[wx,wy,wz]] of pending) {
      if (ids.has(id)) continue;
      const pin = exactly.get(id) || matches.get(id);
      if (pin) {
        result[result.indexOf(pin)] = {...pin,id,wx,wy,wz};
      } else {
        const name = subcat==='easter-eggs' ? id.replace(/^(native_|easter_egg_)/,'').replaceAll('_',' ') : label;
        result.push({id,wx,wy,wz,name,section,catName:label,subcat});
      }
    }
  }
  for (const [id,sources] of cards) {
    sources.sort((a,b)=>a.id.localeCompare(b.id));
    const index = result.findIndex(pin=>pin?.id===id);
    const target = result[index];
    const rows = [...(target ? [target] : []),...sources];
    const photos = [...new Set(rows.flatMap(p=>[p.screenshotUrl,...(p.screenshotUrls || [])]).filter(Boolean))];
    const searchNames = [...new Set(rows.flatMap(p=>[p.name,...(p.searchNames || [])]).filter(Boolean))];
    const desc = [...new Set(rows.map(p=>p.desc).filter(Boolean))].join('\n\n');
    const card = sources.find(p=>p.name && p.name !== 'Yellow Loot Box') || sources[0];
    const merged = {...card,...target,id,desc,name:card.name || target?.name,
      searchNames,screenshotUrls:photos,screenshotUrl:photos[0] || ''};
    if (index >= 0) result[index] = merged;
    else result.push(merged);
  }
  return applyContainerWorldRows(applyPhonePositions(applyHoopSupplement(result),points,coordinates),points,coordinates,
    {descriptors:[containerWorldConfigs['yellow-loot-boxes'].descriptor]});
}

function withVerifiedContainers(points) {
  if (!Array.isArray(points)) return [];
  return points.map(pin => {
    const position = pin?.subcat === 'yellow-loot-boxes' && verifiedContainers.get(pin.id);
    if (position && Math.hypot(pin.wx-position.wx,pin.wy-position.wy)<=27) return {...pin, ...position};
    const table = pin?.subcat === 'yellow-loot-boxes' ? coordinates.boxes :
      pin?.subcat === 'easter-eggs' ? coordinates.eggs : null;
    if (!table || !Object.hasOwn(table,pin.id)) return pin;
    const [,wx,wy,wz] = table[pin.id];
    // Do not move a reused upstream ID to a different area.
    if (!(Math.hypot(pin.wx-wx,pin.wy-wy) <= 27)) return pin;
    return {...pin, wx, wy, wz};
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
      .filter((p) => p && p.id && !p.manualLocationOnly && !isManualLocationId(p.id) && !isReviewedSourceDuplicateId(p.id) && ALLOWED_LIVE_ACTION_SUBCATS.has(String(p.subcat)) &&
                     Number.isFinite(Number(p.wx)) && Number.isFinite(Number(p.wy)))
      .map((p) => ({
        id: String(p.id),
        subcat: String(p.subcat),
        name: String(p.name || p.id),
        wx: Number(p.wx),
        wy: Number(p.wy),
        wz: p.wz,
        wzVerified: p.wzVerified === true,
        model: p.model,
        secondary: p.secondary,
        requiresSiteId: p.requiresSiteId === true,
      }));
  }

  const placesData = options.placesData || withScoopCoordinates(readJsonSafe(options.placesPath || DEFAULT_PLACES_PATH));
  const extraPoisSource = options.extraPoisData || readJsonSafe(options.extrasPath || DEFAULT_EXTRAS_PATH);
  const extraPoisData = options.extraPoisData ? applyPhonePositions(withVerifiedContainers(options.extraPoisData).map(preciseExtra),extraPoisSource,coordinates) : mapExtras(extraPoisSource);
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

  // Companion and Native replace legacy clothing coordinates by exact game ID.
  const exactClothing = new Map();
  for (const entry of Object.values(detailsData?.style?.items || {})) {
    if (entry.worldGroup !== 'clothing-pickups') continue;
    for (const [,wx,wy,,id,wz] of entry.pins || []) {
      if (id && Number.isFinite(wx) && Number.isFinite(wy)) {
        exactClothing.set(String(id), {wx,wy,wz});
      }
    }
  }

  const pins = [];
  const seenIds = new Set();
  const addPin = (pin) => {
    if (!pin || !pin.id || !ALLOWED_LIVE_ACTION_SUBCATS.has(pin.subcat)) return;
    const key = pin.id.toLowerCase();
    if (seenIds.has(key)) return;
    seenIds.add(key);
    if (pin.subcat === 'clothing-pickups' && exactClothing.has(pin.id)) {
      Object.assign(pin, exactClothing.get(pin.id));
    }
    // A numeric catalog elevation alone is not proof of the object's floor.
    const verified = verifiedContainers.get(key);
    const placement = worldPlacements[key];
    const measured = placement?.[0] === pin.subcat ? placement.slice(3,6) : measuredPositions.get(key);
    if (placement?.[0] === pin.subcat && pin.wx === placement[3] && pin.wy === placement[4]) {
      pin.model = parseInt(placement[6].slice(-8),16);
      if (placement[8]) {
        pin.secondary = placement.slice(8).map(([wx,wy,wz,hash]) =>
          ({wx,wy,wz,model:parseInt(hash.slice(-8),16)}));
      }
      pin.requiresSiteId = pin.model !== 0xc0323ac3;
    }
    if (key === 'yellow-loot-box-859') {
      pin.requiresSiteId = true;
      pin.model = 0x5b973470;
    }
    pin.wzVerified = Boolean((verified && verified.wx === pin.wx &&
      verified.wy === pin.wy && verified.wz === pin.wz) ||
      (measured && Number.isFinite(pin.wz) &&
        Math.hypot(pin.wx-measured[0],pin.wy-measured[1],pin.wz-measured[2]) < 0.01));
    // These exact source IDs are phoneboxes, not the standard crate model.
    // The existing rules-file encoding needsId+unverified+no model denotes a
    // reserved location with no reviewed completion path, in both Full/Lite.
    if(isReservedPhone(pin))Object.assign(pin,{requiresSiteId:true,wzVerified:false,model:0,secondary:undefined});
    if (pin.subcat === 'scoops' && pin.wzVerified) pin.model = 0x75b22870;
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
      if (!ep || ep.manualLocationOnly || isManualLocationId(ep.id) || isReviewedSourceDuplicateId(ep.id) || !Number.isFinite(ep.wx) || !Number.isFinite(ep.wy)) continue;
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

  // Existing measured positions keep their rules; new exact GUID-backed
  // container sites receive standard model and strict <=1m true XYZ checks.
  // The checked descriptor still does not provide opened/looted state.
  return applyContainerWorldRows(pins,Array.isArray(extraPoisSource)?extraPoisSource:[],coordinates,{measured:true});
}

/**
 * Spatial pin matcher gated strictly on non-proximity in-game action triggers
 * (native category delta, stat delta, or completed loot target entity).
 */
function createLiveActionMatcher(options = {}) {
  const pins = loadLiveActionPins(options);

  function matchLiveActionPickup(input, alreadyCollectedSet = null) {
    if (!input || typeof input !== 'object') return null;
    const {x,y} = input;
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
    if (!objectScan && input.action !== 'saved_container') return null;
    // Live object proof requires a positive model, not an anonymous looted prop.
    // A verified saved record follows its separately authenticated site path.
    if (objectScan && (!Number.isInteger(input.model) || input.model <= 0 || input.model > 0xffffffff)) return null;
    const rawRadius = input.action === 'object_already_looted' ? 4 : Number(input.radius);
    const radius = input.action === 'saved_container' ? 1 : Number.isFinite(rawRadius) ? Math.min(25, Math.max(4, rawRadius)) : 12;

    const collected = alreadyCollectedSet instanceof Set ? alreadyCollectedSet : new Set();
    // A close competitor just outside the acceptance radius can veto a tie,
    // but must never become a pickup. Save matching retains its strict 1 m rule.
    const tieMargin = objectScan ? 0.5 : 0;
    const searchRadius = radius + tieMargin;
    let best, second;
    for (const primary of pins) {
      if (!allowedSubcats.has(primary.subcat)) continue;
      const alt = primary.wzVerified && Number.isFinite(input.z) && primary.secondary?.find(site =>
        ((objectScan && input.model===site.model) ||
          (input.action==='saved_container' && input.siteId===primary.id)) &&
        Math.hypot(site.wx-x,site.wy-y,site.wz-input.z)<=1);
      const pin = alt ? {...primary,...alt} : primary;
      const dx=pin.wx-x, dy=pin.wy-y;
      if (Math.abs(dx)>searchRadius || Math.abs(dy)>searchRadius) continue;
      // Object scans and persisted object records both carry object coordinates.
      const dz = (objectScan || input.action === 'saved_container') && pin.wzVerified && Number.isFinite(input.z) && Number.isFinite(pin.wz) ? pin.wz - input.z : 0;
      if (Math.abs(dz) > 4) continue;
      const d = Math.hypot(dx,dy,dz);
      if (!(d<=searchRadius)) continue;
      if (!best || d<best.d) {
        second=best;
        best={pin,d};
      } else if (!second || d<second.d) second={pin,d};
    }

    if (!best || best.d>radius) return null;
    // Keep the reservation in spatial selection: rejecting it here cannot
    // redirect another object's generic evidence to a neighbouring pin.
    if (isReservedPhone(best.pin)) return null;
    // A reviewed XYZ is an exact placement: a different floor or object
    // several metres away cannot claim this pin even with the same model.
    // Reject the chosen candidate rather than redirecting to its neighbour.
    if (best.pin.wzVerified && (!Number.isFinite(input.z) || best.d > 1)) return null;
    if (objectScan && input.not_looted !== undefined) {
      // Same-model negatives from this sweep can only veto the selected site.
      // An unmeasured floor cannot break a tie between stacked objects.
      if (!Array.isArray(input.not_looted) || input.not_looted.length > 8) return null;
      const {wx,wy,wz,wzVerified} = best.pin;
      for (const pos of input.not_looted) {
        if (!Array.isArray(pos) || pos.length !== 3 || !pos.every(Number.isFinite)) return null;
        if (Math.hypot(wx-pos[0],wy-pos[1],wzVerified ? wz-pos[2] : 0) <= best.d+tieMargin) return null;
      }
    }
    // Reviewed wrong-floor candidates may have been excluded by the 3D scan.
    // An unmeasured same-family pin cannot disambiguate their overlapping XY.
    const overlap = objectScan ? best.d + tieMargin : radius;
    if (!best.pin.wzVerified && pins.some(p =>
      p.wzVerified && p.subcat === best.pin.subcat &&
      Math.hypot(p.wx-x,p.wy-y) <= overlap)) return null;
    if (objectScan) {
      // A generic looted prop near a map pin is not evidence that the game
      // credited that pin. The standard crate models identify their family;
      // every other scan needs a reviewed placement, not a guess from XY.
      const pin = best.pin, model = input.model;
      const familyMatch = (model === 0xc0323ac3 && pin.subcat === 'yellow-loot-boxes') ||
        (model === 0x75b22870 && pin.subcat === 'scoops');
      if (!familyMatch && !(pin.wzVerified && Number.isFinite(pin.wz) &&
          Number.isFinite(input.z) && best.d <= 1 &&
          pin.model === model)) return null;
    }
    // Never use a generic loot animation, counter delta or XY alone for a stash.
    // Reject the candidate here so a nearby unrelated pin cannot take its place.
    if (best.pin.subcat==='hidden-packages' && input.action!=='saved_container' &&
        (!objectScan || !best.pin.wzVerified || !best.pin.model || best.pin.model!==input.model ||
         !Number.isFinite(input.z) || !Number.isFinite(best.pin.wz) || best.d>1)) return null;
    // A second Scoop model sits 2.82 m above the lower port container.
    // Object records without a floor cannot disambiguate this stack.
    if (best.pin.id === 'scoop-port-center' && best.pin.wzVerified &&
        (objectScan || input.action === 'saved_container') &&
        (!Number.isFinite(input.z) || Math.abs(input.z-best.pin.wz)>1)) return null;
    // Reject a mismatched object rather than awarding the next closest pin.
    // Saved records may omit a 32-bit model after full save-model validation.
    if ((objectScan || input.action === 'saved_container') && best.pin.model &&
        input.model && input.model !== best.pin.model) return null;
    if (input.action === 'saved_container' && ((input.fromSaveParser && best.pin.requiresSiteId) || input.siteId) &&
        best.pin.id !== input.siteId) return null;
    // A repeat observation of the nearest box must not unlock an unrelated nearby stash.
    if (collected.has(best.pin.id.toLowerCase())) return null;
    if (second) {
      if (input.action === 'saved_container' || second.d - best.d < tieMargin ||
          (second.d<=radius && best.d > 4 && best.d * 1.5 > second.d)) {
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

function joaat32Hex(str) {
  let h = 0;
  const s = String(str || '').toLowerCase();
  for (let i = 0; i < s.length; i += 1) {
    const b = s.charCodeAt(i) & 0xff;
    h = (h + b) >>> 0;
    h = (h + (h << 10)) >>> 0;
    h = (h ^ (h >>> 6)) >>> 0;
  }
  h = (h + (h << 3)) >>> 0;
  h = (h ^ (h >>> 11)) >>> 0;
  h = (h + (h << 15)) >>> 0;
  return (h >>> 0).toString(16).padStart(8, '0');
}

// The Open-map label/ordinal is NOT the game's basketballhoopN. Reuse
// only reviewed place-ID links and Save Garage's explicitly keyed hoop rows.
// Coordinates verify that the reviewed card still exists; never choose a nearby pin.
function scoredHoopLinks(pins, bucket = require('../vendor/save-garage/ui/map/places.json').pts.hoops,
    precision = require('./place_precision.json')) {
  const count = rows => { const m=new Map(); for (const x of rows) m.set(x,1+(m.get(x)||0)); return m; };
  if (!Array.isArray(bucket?.id)||!bucket.k) return [];
  const indexed=bucket.id.map((id,i)=>({id,n:bucket.k[i]}))
    .filter(x=>Number.isInteger(x.n)&&x.n>=0&&x.n<100);
  const numberCounts=count(indexed.map(x=>x.n)), placeCounts=count(bucket.id);
  const byPlace=new Map(indexed.filter(x=>numberCounts.get(x.n)===1&&placeCounts.get(x.id)===1).map(x=>[x.id,x.n]));
  const links=Object.entries(precision.links).filter(([,v])=>Array.isArray(v)&&v[0]==='hoops');
  const linkCounts=count(links.map(([,v])=>v[1])), pinCounts=count(pins.map(p=>p.id));
  const pinById=new Map(pins.filter(p=>p.c==='hoops').map(p=>[p.id,p]));
  const out=[];
  for(const [id,[,placeId]] of links) {
    const n=byPlace.get(placeId), pin=pinById.get(id), xyz=precision.places.hoops?.[placeId];
    if(n===undefined||!pin||pinCounts.get(id)!==1||linkCounts.get(placeId)!==1||!Array.isArray(xyz)) continue;
    if(![pin.wx,pin.wy,pin.wz].every((v,i)=>Number.isFinite(v)&&Number.isFinite(xyz[i])&&Math.abs(v-xyz[i])<0.01)) continue;
    out.push({id,n,name:pin.name,qualifier:joaat32Hex('basketballhoop'+n)});
  }
  return out;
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
function loadOverlayPinsCatalog(extendedCatalog = null, fallbackMarkers = [], extrasPath = DEFAULT_EXTRAS_PATH, observations = null) {
  const placesData = withScoopCoordinates(readJsonSafe(DEFAULT_PLACES_PATH));
  const extraPoisRaw = readJsonSafe(extrasPath);
  const extraPoisData = mapExtras(extraPoisRaw);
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
    if (Number.isFinite(explicitZ)) return explicitZ;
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
          gpsZ: explicitZ,
          wz: resolvePinWz(pid, Number(wx), Number(wy), explicitZ),
          c: subcat,
          gh: normHexSimple(hash),
        });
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
    if (!pin.gh && pin.c.startsWith('cardset:')) pin.gh = alternateCard(pin.id,pin.c,pin.name);
    // Terrain estimates are for drawing only. Never route to a neighboring floor.
    if (!Number.isFinite(pin.gpsZ)) pin.gpsZ = 20;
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
        let gh = cardHashByPinId.get(id) || '';
        if (catId === 'doubloons' && /^\d+$/.test(rawKey)) {
          const hash = joaat32Hex('golddoubloonlocation' + rawKey.padStart(3, '0'));
          if (detailsData.coins?.items?.[hash]) gh = hash;
        }
        if (!gh && (catId === 'stunt-jumps' || catId === 'under-bridges' || catId === 'knife-flights') && rawKey) {
          gh = normHexSimple(rawKey);
        }
        const rawZ = bucket.p[i * 3 + 2];
        const explicitZ = rawZ !== null && rawZ !== undefined ? Number(rawZ) : NaN;
        const wz = resolvePinWz(id, wx, wy, explicitZ);
        const name = getAt(bucket.t, i) || getAt(bucket.s, i) || `${meta.name || catId} #${i + 1}`;
        pushPin({ id, name, wx, wy, wz, gpsZ:explicitZ, c: subcat, gh });
      }
    }
  }

  const variants = extendedCatalog?.weapons?.unique || [];
  const verifiedWeapons = detailsData.weapons?.items || {};
  for (const {hash,variant,locations} of weaponLocations(weaponsData,variants,verifiedWeapons,normHexSimple)) {
    for (const w of locations) {
      pushPin({
        id: w.id,
        name: variant.label || variant.name || 'Unique weapon',
        wx: w.wx, wy: w.wy,
        gpsZ: w.wz,
        wz: resolvePinWz(w.id,w.wx,w.wy,w.wz),
        c: 'unique-weapons',
        gh: hash,
      });
    }
  }

  for (let i = 0; i < extraPoisData.length; i += 1) {
    const ep = extraPoisData[i];
    if (!ep || !Number.isFinite(ep.wx) || !Number.isFinite(ep.wy)) continue;
    const id = String(ep.id || `${ep.subcat}_${i}`);
    if (replacedIds.has(id)) continue;
    let subcat = String(ep.subcat || '');
    if (hasAllKenton && subcat === 'kenton') subcat = 'treasures';
    const gh = subcat === 'standouts' ? (presetByLocation.get(id) || '') : '';
    const eExplicitZ = ep.wz !== null && ep.wz !== undefined ? Number(ep.wz) : NaN;
    pushPin({
      id,
      name: String(ep.name || ep.catName || subcat),
      wx: Number(ep.wx),
      wy: Number(ep.wy),
      gpsZ: eExplicitZ,
      wz: resolvePinWz(id, Number(ep.wx), Number(ep.wy), eExplicitZ),
      c: subcat,
      ...(ep.previousCategory==='collectibles' ? {reviewDiscovery:true} : {}),
      ...(subcat==='standouts' ? {filterKey:gh ? 'standout:'+String(ep.vehicleClass || 'Other Standouts').toLowerCase() : 'unassigned-vehicle-pins'} : {}),
      ...(subcat==='standouts' && ep.missionOnly===true ? {missionOnly:true,mission:String(ep.mission||'')} : {}),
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
        gpsZ: mExplicitZ,
        wz: resolvePinWz(mid, wx, wy, mExplicitZ),
        c: String(m.catId || m.subcat || m.category || '').toLowerCase(),
        gh: normHexSimple(m.gameHash || ''),
      });
    }
  }

  const animalHash = animalIndex(extendedCatalog?.animals);
  for (const pin of result) {
    if (pin.c === 'hunting' && !pin.gh) pin.gh = animalHash(pin.name);
  }
  bindCollectionPins(result, detailsData, observations);
  return result;
}

// Album IDs and map IDs are separate namespaces. Resolve explicit GameShape
// references first, then only reciprocal, unambiguous guide locations.
function bindCollectionPins(pins, details, observations) {
  const byId = new Map(pins.map(pin => [pin.id, pin]));
  const claims = new Map();
  function claim(pin, hash) {
    if (!pin || pin.gh || !/^[0-9a-f]{8}$/.test(hash)) return;
    if (!claims.has(pin)) claims.set(pin, new Set());
    claims.get(pin).add(hash);
  }
  for (const [group, categories] of Object.entries({
    scans:['landmarks','sculptures','curiosities','billboards','no-flusher','underwater'],
    style:['style-magazines','tattoo-magazines'], wyman:['wyman']
  })) {
    for (const [hash, entry] of Object.entries(details[group]?.items || {})) {
      const pin = byId.get(entry.markerId);
      const center = entry.gameCenter;
      if (pin && categories.includes(pin.c) && Array.isArray(center) &&
          Math.hypot(pin.wx-center[0], pin.wy-center[1]) < 110) claim(pin, hash);
    }
  }
  for (const [group, category] of Object.entries({
    street:'street-art', books:'book-swaps', magazines:'reading', watches:'watches'
  })) {
    const data = details[group];
    if (!data) continue;
    const pool = pins.filter(pin => pin.c === category);
    if (group === 'magazines') {
      const resolve = readingIndex(data);
      for (const pin of pool) {
        const hash = resolve(pin.name);
        if (hash && !verifiedEntry(data,hash,observations?.get(hash)).inferred) claim(pin,hash);
      }
      continue;
    }
    const sites = new Map();
    for (const entry of [...Object.values(data.items || {}), ...Object.values(data.places || {})]) {
      for (const site of entry.pins || []) sites.set(site[0], site);
    }
    const near = (pin, [,x,y]) => Number.isFinite(x) && Number.isFinite(y) && Math.hypot(pin.wx-x,pin.wy-y) <= 20;
    for (const [hash, entry] of Object.entries(data.items || {})) {
      if (entry.worldGroup || entry.markerId) continue;
      if (entry.inferred) continue;
      for (const site of entry.pins || []) {
        const candidates = pool.filter(pin => near(pin,site));
        if (candidates.length === 1 && [...sites.values()].filter(s => near(candidates[0],s)).length === 1)
          claim(candidates[0], hash);
      }
    }
  }
  for (const [pin, hashes] of claims) if (hashes.size === 1) pin.gh = [...hashes][0];
}

module.exports = {
  scoredHoopLinks,
  joaat32Hex,
  bindCollectionPins,
  mapExtras,
  withScoopCoordinates,
  withVerifiedContainers,
  ALLOWED_LIVE_ACTION_SUBCATS,
  FORBIDDEN_LIVE_ACTION_SUBCATS,
  OVERLAY_COLLECTIBLE_SUBCATS,
  loadLiveActionPins,
  createLiveActionMatcher,
  loadOverlayPinsCatalog,
};
