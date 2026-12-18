'use strict';

const fs = require('fs');
const path = require('path');

const VALID_POSITIONS = new Set(['top-right', 'top-left', 'bottom-right', 'bottom-left']);
const VALID_SIZES = new Set(['small', 'medium', 'large']);

const DEFAULT_NOTIFICATION_CONFIG = Object.freeze({
  enabled: true,
  position: 'top-right',
  size: 'medium',
  durationMs: 5000,
  sound: true,
  collectionComplete: true,
});

const COLLECTION_GROUPS = [
  { key: 'vehicles', en: 'Standout Vehicles', ru: 'Машины Standout' },
  { key: 'weapons', en: 'Unique Weapons', ru: 'Уникальное оружие' },
  { key: 'cards', en: 'Collectible Cards', ru: 'Коллекционные карточки', re: /^card:/i },
  { key: 'flamingos', en: 'Flamingos', ru: 'Фламинго', re: /flamingo/i },
  { key: 'animals', en: 'Animals', ru: 'Животные' },
  { key: 'watches', en: 'Watches', ru: 'Часы', re: /watches/i },
  { key: 'street', en: 'Street Art', ru: 'Уличное искусство', re: /street art/i },
  { key: 'coins', en: 'Doubloons', ru: 'Дублоны', re: /doubloon/i },
  { key: 'rocks', en: 'Meteorites', ru: 'Метеориты', re: /meteorite/i },
  { key: 'kenton', en: "Kenton's Treasures", ru: 'Сокровища Кентона', re: /kenton/i },
  { key: 'wyman', en: "Wyman's Cars", ru: 'Машины Уаймана', re: /wyman/i },
  { key: 'style', en: 'Style Magazines', ru: 'Стиль', re: /style/i },
  { key: 'books', en: 'Book Swaps', ru: 'Книгообмен', re: /book swap/i },
  { key: 'magazines', en: 'Magazines', ru: 'Журналы', re: /magazine|reading/i },
  { key: 'scans', en: 'Scan Targets', ru: 'Объекты сканирования', re: /scan targets/i },
];

function normHash(raw) {
  if (!raw) return '';
  let s = String(raw).trim().toLowerCase().replace(/^0x/, '');
  if (/^[0-9a-f]{1,8}$/.test(s)) return s.padStart(8, '0');
  return s;
}

function normalizeNotificationConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const enabled = typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_NOTIFICATION_CONFIG.enabled;
  const position = VALID_POSITIONS.has(src.position) ? src.position : DEFAULT_NOTIFICATION_CONFIG.position;
  const size = VALID_SIZES.has(src.size) ? src.size : DEFAULT_NOTIFICATION_CONFIG.size;
  const parsedDuration = Number(src.durationMs);
  const durationMs = Number.isFinite(parsedDuration)
    ? Math.max(2000, Math.min(15000, Math.round(parsedDuration)))
    : DEFAULT_NOTIFICATION_CONFIG.durationMs;
  const sound = typeof src.sound === 'boolean' ? src.sound : DEFAULT_NOTIFICATION_CONFIG.sound;
  const collectionComplete =
    typeof src.collectionComplete === 'boolean'
      ? src.collectionComplete
      : DEFAULT_NOTIFICATION_CONFIG.collectionComplete;
  return { enabled, position, size, durationMs, sound, collectionComplete };
}

function createNotificationEngine({
  catalog,
  getExtendedCatalog,
  getProgressMap,
  loadSettings,
  saveSettings,
  detailsPath = path.join(__dirname, 'collection_details.json'),
} = {}) {
  let localDetailsCache = null;
  function getLocalDetails() {
    if (localDetailsCache) return localDetailsCache;
    try {
      if (fs.existsSync(detailsPath)) {
        localDetailsCache = JSON.parse(fs.readFileSync(detailsPath, 'utf8'));
      }
    } catch {
      localDetailsCache = {};
    }
    return localDetailsCache || {};
  }

  let config = normalizeNotificationConfig(typeof loadSettings === 'function' ? loadSettings() : {});
  const notifiedHashes = new Set();
  const completedCollections = new Set();
  let initialSaveSeeded = false;
  let seq = 0;

  function getConfig() {
    return { ...config };
  }

  function updateConfig(patch) {
    config = normalizeNotificationConfig({ ...config, ...(patch || {}) });
    if (typeof saveSettings === 'function') {
      saveSettings(config);
    }
    return getConfig();
  }

  function buildIndex() {
    const ext = (typeof getExtendedCatalog === 'function' && getExtendedCatalog()) || {};
    const details = ext.collectionDetails || getLocalDetails() || {};
    const itemToGroup = new Map();
    const groupTotals = new Map();
    const groupMeta = new Map(COLLECTION_GROUPS.map((g) => [g.key, g]));
    const standoutAliases = new Map();
    const standoutById = new Map();

    // 1. Collectibles & catalog items
    const colList = (catalog && catalog.catalog && catalog.catalog.collectibles) || [];
    for (const c of colList) {
      const h = normHash(c.key_hash || c.id || c.hash);
      if (!h) continue;
      if (catalog && catalog.ignoredHoops && catalog.ignoredHoops.has(h)) continue;
      let gKey = c.cardSet ? 'cards' : null;
      if (!gKey) {
        const matched = COLLECTION_GROUPS.find((g) => g.re && g.re.test(String(c.category || '')));
        gKey = matched ? matched.key : null;
      }
      if (gKey) {
        itemToGroup.set(h, gKey);
        if (!groupTotals.has(gKey)) groupTotals.set(gKey, new Set());
        groupTotals.get(gKey).add(h);
      }
    }

    for (const ec of ext.extraCollectibles || []) {
      const h = normHash(ec.id || ec.hash);
      if (!h) continue;
      const matched = COLLECTION_GROUPS.find((g) => g.re && g.re.test(String(ec.group || '')));
      if (matched) {
        itemToGroup.set(h, matched.key);
        if (!groupTotals.has(matched.key)) groupTotals.set(matched.key, new Set());
        groupTotals.get(matched.key).add(h);
      }
    }

    // 2. Details fallback for collectibles/weapons/animals
    for (const g of COLLECTION_GROUPS) {
      const det = details[g.key];
      if (!det || !det.items) continue;
      if (!groupTotals.has(g.key)) groupTotals.set(g.key, new Set());
      for (const h of Object.keys(det.items)) {
        const nh = normHash(h);
        if (!itemToGroup.has(nh)) itemToGroup.set(nh, g.key);
        if (g.key !== 'animals' && g.key !== 'weapons' && g.key !== 'vehicles') {
          groupTotals.get(g.key).add(nh);
        }
      }
    }

    // 3. Weapons (130 unique kits)
    const uniqueWeapons = (ext.weapons && ext.weapons.unique) ||
      ((catalog && catalog.catalog && catalog.catalog.weapons) || []).filter((w) => !w.isStandardWeapon);
    if (uniqueWeapons.length) {
      groupTotals.set('weapons', new Set());
      for (const w of uniqueWeapons) {
        const h = normHash(w.id || w.key_hash || w.hash);
        if (!h) continue;
        itemToGroup.set(h, 'weapons');
        groupTotals.get('weapons').add(h);
      }
    }

    // 4. Standout vehicles (280 presets + aliases)
    const standouts = ext.standouts || [];
    if (standouts.length) {
      groupTotals.set('vehicles', new Set());
      for (const s of standouts) {
        const h = normHash(s.id);
        if (!h) continue;
        standoutById.set(h, s);
        standoutAliases.set(h, h);
        itemToGroup.set(h, 'vehicles');
        groupTotals.get('vehicles').add(h);
        for (const al of s.aliases || []) {
          const nah = normHash(al);
          if (nah) {
            standoutAliases.set(nah, h);
            itemToGroup.set(nah, 'vehicles');
          }
        }
      }
    }

    // 5. Animals (245 species)
    const animals = ext.animals || [];
    if (animals.length) {
      groupTotals.set('animals', new Set());
      for (const a of animals) {
        const h = normHash(a.id || a.hash);
        if (!h) continue;
        itemToGroup.set(h, 'animals');
        groupTotals.get('animals').add(h);
      }
    }

    return { ext, details, itemToGroup, groupTotals, groupMeta, standoutAliases, standoutById };
  }

  function resolveItemMetadata(entry, idx) {
    const rawHash = normHash(entry.hash || entry.item_hash || entry.id);
    const canonHash = idx.standoutAliases.get(rawHash) || rawHash;
    let groupKey = idx.itemToGroup.get(canonHash) || idx.itemToGroup.get(rawHash) || null;

    if (!groupKey) {
      if (entry.category === 'weapons') groupKey = 'weapons';
      else if (entry.category === 'vehicles') groupKey = 'vehicles';
      else if (entry.category === 'animals') groupKey = 'animals';
    }

    const meta = groupKey ? idx.groupMeta.get(groupKey) : null;
    let image = '';
    let title = entry.item_name || entry.name || rawHash;

    if (groupKey === 'vehicles' && idx.standoutById.has(canonHash)) {
      const st = idx.standoutById.get(canonHash);
      if (st.image) image = `/api/gallery/${st.image}`;
      if (st.details && st.details.name) title = st.details.name;
      else if (st.label) title = st.label;
    } else if (groupKey && idx.details[groupKey]?.items) {
      const detEntry = idx.details[groupKey].items[canonHash] || idx.details[groupKey].items[rawHash];
      if (detEntry) {
        if (detEntry.image) image = `/api/gallery/${detEntry.image}`;
        if (detEntry.title && (!title || title === rawHash || title.startsWith('Collectible '))) {
          title = detEntry.title;
        }
      }
    }
    if (!image && groupKey === 'weapons' && idx.ext.weaponImages?.[canonHash]) {
      image = `/api/gallery/${idx.ext.weaponImages[canonHash]}`;
    }

    const catInfo = meta || {
      key: entry.category || 'collectibles',
      en: entry.category === 'weapons' ? 'Weapons' : entry.category === 'vehicles' ? 'Vehicles' : 'Collectibles',
      ru: entry.category === 'weapons' ? 'Оружие' : entry.category === 'vehicles' ? 'Транспорт' : 'Коллекция',
    };

    let done = 0;
    let total = 0;
    if (groupKey && idx.groupTotals.has(groupKey)) {
      const targetSet = idx.groupTotals.get(groupKey);
      total = targetSet.size;
      const doneCanonical = new Set();
      const map = typeof getProgressMap === 'function' ? getProgressMap() : null;
      if (map) {
        for (const [k, rec] of map.entries()) {
          if (rec && rec.collected === false) continue;
          const ck = idx.standoutAliases.get(normHash(k)) || normHash(k);
          if (targetSet.has(ck)) doneCanonical.add(ck);
        }
      }
      if (entry.collected !== false && targetSet.has(canonHash)) {
        doneCanonical.add(canonHash);
      }
      done = doneCanonical.size;
    }

    return {
      canonHash,
      rawHash,
      title: title || rawHash,
      collectionKey: catInfo.key,
      collectionEn: catInfo.en,
      collectionRu: catInfo.ru,
      image,
      done,
      total,
    };
  }

  function resetForSlot() {
    notifiedHashes.clear();
    completedCollections.clear();
    initialSaveSeeded = false;
  }

  function seedBaseline(entries = []) {
    const idx = buildIndex();
    const touchedGroups = new Set();
    for (const raw of entries) {
      if (!raw || raw.collected === false) continue;
      const h = normHash(typeof raw === 'string' ? raw : raw.hash || raw.item_hash || raw.id);
      if (!h) continue;
      const canon = idx.standoutAliases.get(h) || h;
      notifiedHashes.add(h);
      notifiedHashes.add(canon);
      const gk = idx.itemToGroup.get(canon);
      if (gk) touchedGroups.add(gk);
    }
    const map = typeof getProgressMap === 'function' ? getProgressMap() : null;
    if (map) {
      for (const gk of touchedGroups) {
        const targetSet = idx.groupTotals.get(gk);
        if (!targetSet || !targetSet.size) continue;
        const matched = new Set();
        for (const [k, rec] of map.entries()) {
          if (rec && rec.collected === false) continue;
          const ck = idx.standoutAliases.get(normHash(k)) || normHash(k);
          if (targetSet.has(ck)) matched.add(ck);
        }
        if (matched.size >= targetSet.size) {
          completedCollections.add(gk);
        }
      }
    }
    initialSaveSeeded = true;
    return [];
  }

  function evaluateNewItems(entries, { source = 'runtime_hook', isInitialSave = false } = {}) {
    const list = Array.isArray(entries) ? entries : [entries];
    if (!list.length) return [];

    if (isInitialSave || (source === 'save_parser' && !initialSaveSeeded)) {
      return seedBaseline(list);
    }
    if (source === 'runtime_hook' && list.length > 5) {
      return seedBaseline(list);
    }

    const idx = buildIndex();
    const events = [];

    for (const entry of list) {
      if (!entry || entry.collected === false) continue;
      const rawHash = normHash(entry.hash || entry.item_hash || entry.id);
      if (!rawHash) continue;
      const canonHash = idx.standoutAliases.get(rawHash) || rawHash;

      if (notifiedHashes.has(rawHash) || notifiedHashes.has(canonHash)) continue;
      notifiedHashes.add(rawHash);
      notifiedHashes.add(canonHash);

      if (!config.enabled) continue;

      const info = resolveItemMetadata(entry, idx);
      const now = Date.now();
      seq += 1;

      events.push({
        type: 'live_notification',
        kind: 'item',
        id: `notif-${now}-${seq}`,
        hash: info.canonHash,
        title: info.title,
        category: entry.category || info.collectionKey,
        collectionKey: info.collectionKey,
        collectionEn: info.collectionEn,
        collectionRu: info.collectionRu,
        image: info.image,
        done: info.done,
        total: info.total,
        ts: now,
      });

      if (
        config.collectionComplete &&
        info.total > 0 &&
        info.done >= info.total &&
        !completedCollections.has(info.collectionKey)
      ) {
        completedCollections.add(info.collectionKey);
        seq += 1;
        events.push({
          type: 'live_notification',
          kind: 'collection_complete',
          id: `notif-${now}-${seq}`,
          collectionKey: info.collectionKey,
          collectionEn: info.collectionEn,
          collectionRu: info.collectionRu,
          image: info.image,
          done: info.total,
          total: info.total,
          ts: now,
        });
      }
    }

    return events;
  }

  function createTestEvent({ complete = false } = {}) {
    const idx = buildIndex();
    const now = Date.now();
    seq += 1;

    // Pick a real Flamingo entry with an existing image for realistic preview
    const flamItems = idx.details.flamingos?.items || {};
    const sampleHash = Object.keys(flamItems).find((h) => flamItems[h]?.image) || 'd45befc0';
    const sample = flamItems[sampleHash] || {};
    const image = sample.image ? `/api/gallery/${sample.image}` : '';
    const title = sample.title || 'Cocaine Flamingo #1A';

    if (complete) {
      return {
        type: 'live_notification',
        kind: 'collection_complete',
        id: `notif-test-${now}-${seq}`,
        collectionKey: 'flamingos',
        collectionEn: 'Flamingos',
        collectionRu: 'Фламинго',
        image,
        done: 125,
        total: 125,
        isTest: true,
        ts: now,
      };
    }

    return {
      type: 'live_notification',
      kind: 'item',
      id: `notif-test-${now}-${seq}`,
      hash: sampleHash,
      title,
      category: 'collectibles',
      collectionKey: 'flamingos',
      collectionEn: 'Flamingos',
      collectionRu: 'Фламинго',
      image,
      done: 42,
      total: 125,
      isTest: true,
      ts: now,
    };
  }

  return {
    getConfig,
    updateConfig,
    resetForSlot,
    seedBaseline,
    evaluateNewItems,
    createTestEvent,
    resolveItemMetadata: (entry) => resolveItemMetadata(entry, buildIndex()),
  };
}

module.exports = {
  DEFAULT_NOTIFICATION_CONFIG,
  COLLECTION_GROUPS,
  normalizeNotificationConfig,
  createNotificationEngine,
};
