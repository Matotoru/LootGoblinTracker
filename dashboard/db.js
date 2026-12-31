/* LootGoblin Tracker — IndexedDB Persistence & Playthrough Profiles Layer */
(function (global) {
  'use strict';

  const DB_NAME = 'VodkaTrackerDB';
  const DB_VERSION = 1;
  const STORE_PROGRESS = 'progress';
  const STORE_META = 'meta';
  const FALLBACK_STORAGE_KEY = 'vodka_tracker_fallback_v1';
  const PROFILES_KEY = 'lg_profiles_v1';
  const ACTIVE_PROFILE_KEY = 'lg_active_profile_v1';

  let dbInstance = null;
  let dbPromise = null;
  let useLocalStorageFallback = false;

  function sanitizeProfileId(raw) {
    const clean = String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return clean || `run-${Date.now()}`;
  }

  function getProfiles() {
    let list = null;
    try {
      const raw = global.localStorage.getItem(PROFILES_KEY);
      if (raw) list = JSON.parse(raw);
    } catch (_err) {
      // ignore
    }
    if (!Array.isArray(list) || list.length === 0) {
      list = [{ id: 'default', name: 'Main Save' }];
    } else if (!list.some((p) => p && p.id === 'default')) {
      list.unshift({ id: 'default', name: 'Main Save' });
    }
    return list;
  }

  function saveProfiles(list) {
    try {
      global.localStorage.setItem(PROFILES_KEY, JSON.stringify(list));
    } catch (_err) {
      // ignore
    }
  }

  function storedProfileId() {
    try {
      const cur = global.localStorage.getItem(ACTIVE_PROFILE_KEY);
      if (cur && getProfiles().some((p) => p.id === cur)) {
        return cur;
      }
    } catch (_err) {
      // ignore
    }
    return 'default';
  }

  // Bind writes to the profile whose UI is loaded in this document. Another
  // tab's localStorage change is adopted only when the UI handles its event.
  let activeProfileId = null;
  let profileGeneration = 0;
  function getActiveProfileId() {
    return activeProfileId ??= storedProfileId();
  }

  function setActiveProfile(profileId) {
    const valid = getProfiles().some((p) => p.id === profileId) ? profileId : 'default';
    if (valid !== getActiveProfileId()) profileGeneration++;
    activeProfileId = valid;
    try {
      global.localStorage.setItem(ACTIVE_PROFILE_KEY, valid);
    } catch (_err) {
      // The current document still has a consistent local scope.
    }
    return valid;
  }

  function syncActiveProfileFromStorage() {
    const next = storedProfileId();
    if (next === getActiveProfileId()) return false;
    profileGeneration++;
    activeProfileId = next;
    return true;
  }

  function createProfile(name) {
    const list = getProfiles();
    const label = String(name || '').trim() || `Playthrough ${list.length + 1}`;
    let id = sanitizeProfileId(label);
    let n = 2;
    while (list.some((p) => p.id === id)) {
      id = `${sanitizeProfileId(label)}-${n++}`;
    }
    const next = { id, name: label, createdAt: Date.now() };
    list.push(next);
    saveProfiles(list);
    setActiveProfile(id);
    return next;
  }

  function activePrefix() {
    const pid = getActiveProfileId();
    return pid === 'default' ? '' : `p:${pid}::`;
  }

  function toStoredKey(plainItemKey, pid = getActiveProfileId()) {
    if (!plainItemKey) return '';
    if (pid === 'default') return plainItemKey;
    const prefix = `p:${pid}::`;
    return plainItemKey.startsWith(prefix) ? plainItemKey : `${prefix}${plainItemKey}`;
  }

  function belongsToProfile(storedKey, pid = getActiveProfileId()) {
    if (!storedKey) return false;
    if (pid === 'default') return !storedKey.startsWith('p:');
    return storedKey.startsWith(`p:${pid}::`);
  }

  function stripProfilePrefix(storedKey, pid = getActiveProfileId()) {
    if (pid === 'default') return storedKey;
    const prefix = `p:${pid}::`;
    return storedKey.startsWith(prefix) ? storedKey.slice(prefix.length) : storedKey;
  }

  function loadFallbackState() {
    try {
      const raw = global.localStorage.getItem(FALLBACK_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          progress: parsed.progress || {},
          meta: parsed.meta || {}
        };
      }
    } catch (_err) {
      // ignore
    }
    return { progress: {}, meta: {} };
  }

  function saveFallbackState(state) {
    global.localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(state));
  }

  function openDb() {
    if (dbInstance) return Promise.resolve(dbInstance);
    if (useLocalStorageFallback || !global.indexedDB) {
      useLocalStorageFallback = true;
      return Promise.resolve(null);
    }
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve) => {
      try {
        const req = global.indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (event) => {
          const db = event.target.result;
          if (!db.objectStoreNames.contains(STORE_PROGRESS)) {
            const store = db.createObjectStore(STORE_PROGRESS, { keyPath: 'itemKey' });
            store.createIndex('category', 'category', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORE_META)) {
            db.createObjectStore(STORE_META, { keyPath: 'key' });
          }
        };
        req.onsuccess = (event) => {
          dbInstance = event.target.result;
          resolve(dbInstance);
        };
        req.onerror = () => {
          useLocalStorageFallback = true;
          dbPromise = null;
          resolve(null);
        };
      } catch (_err) {
        useLocalStorageFallback = true;
        dbPromise = null;
        resolve(null);
      }
    });
    return dbPromise;
  }

  const scopedManual = row => row?.source==='manual' && row.category!=='encounters' && row.category!=='visits' &&
    typeof row.itemKey==='string' && !row.itemKey.startsWith('encounters:') && !row.itemKey.startsWith('missions:random-event-');
  const manualIdentity = row => JSON.stringify([row.itemKey, row.slotId || null]);
  function durableKey(row) {
    if (scopedManual(row)) return 'manual-scope:'+encodeURIComponent(manualIdentity(row));
    if (row.source==='backup') return 'backup-scope:'+encodeURIComponent(manualIdentity(row));
    return row.itemKey;
  }
  function mergeScopedRecords(rows) {
    const groups=new Map(),rest=[];
    for(const row of rows){
      if(!scopedManual(row) && row.source!=='backup' && row.preserveBackupSlot!==true){rest.push(row);continue;}
      const slot=JSON.stringify([row.source,row.slotId||null]);
      if(!groups.has(slot))groups.set(slot,[]);
      groups.get(slot).push(row);
    }
    const result=global.PinAliases.mergeRecords(rest);
    for(const group of groups.values()){
      const latest=new Map();
      for(const row of global.PinAliases.mergeRecords(group)){
        const old=latest.get(row.itemKey);
        if(!old||(row.updatedAt||0)>=(old.updatedAt||0))latest.set(row.itemKey,row);
      }
      result.push(...latest.values());
    }
    return result;
  }
  async function getAllProgress() {
    return mergeScopedRecords(await readStoredProgress());
  }
  // The 1.7.0 exporter can see newer IndexedDB keys after a downgrade.
  // Its own importer drops logicalItemKey. Rebuild the key from the typed
  // fields and compare the entire encoded identity, never trust a prefix.
  const manualCategories = new Set([
    'collectibles','cards','stunts','waink','activities','crime','shops','travel','mysteries','spawns',
    'properties','local places','vehicles','robberies','style','collectible cards','weapons','missions',
    'food & drink','landmarks','gang_operations','challenges','trophies','animals','side_missions','checklist'
  ]);
  function recoverScopedManual(row) {
    if (row?.source!=='manual' || !manualCategories.has(row.category) ||
        typeof row.item_hash!=='string' || !row.item_hash.trim() || row.item_hash.length>256 ||
        /[\x00-\x1f\x7f]/.test(row.item_hash) || typeof row.collected!=='boolean' ||
        (row.slotId!==null && (typeof row.slotId!=='string' || !row.slotId || row.slotId.length>256)) ||
        (row.category==='checklist' ? row.item_hash!=='playlists' : Object.hasOwn(row,'count'))) return null;
    const itemKey=row.category+':'+row.item_hash;
    if (Object.hasOwn(row,'logicalItemKey') && row.logicalItemKey!==itemKey) return null;
    const logical={...row,itemKey};
    if (!scopedManual(logical) || durableKey(logical)!==row.itemKey) return null;
    delete logical.logicalItemKey;
    return logical;
  }
  function logicalRecord(row,pid) {
    const stored=stripProfilePrefix(row.itemKey,pid);
    if((stored.startsWith('manual-scope:') || stored.startsWith('backup-scope:')) && typeof row.logicalItemKey==='string'){
      const logical={...row,itemKey:row.logicalItemKey};
      if(durableKey(logical)===stored){delete logical.logicalItemKey;return logical;}
    }
    const plain={...row,itemKey:stored};
    return stored.startsWith('manual-scope:') ? recoverScopedManual(plain) || plain : plain;
  }

  async function readStoredProgress() {
    const pid = getActiveProfileId();
    function profileRows(rows) {
      const owned=rows.filter(r=>r && belongsToProfile(r.itemKey,pid));
      const keys=new Set(owned.map(r=>r.itemKey));
      // Older versions stored one backup under the plain item key. Keep it
      // unless a scoped replacement exists for that exact slot and profile.
      return owned.filter(r=>{
        const key=stripProfilePrefix(r.itemKey,pid);
        return r.source!=='backup' || key.startsWith('backup-scope:') ||
          !keys.has(toStoredKey(durableKey({...r,itemKey:key}),pid));
      }).map(r=>logicalRecord(r,pid));
    }
    const db = await openDb();
    if (!db) {
      return profileRows(Object.values(loadFallbackState().progress));
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PROGRESS, 'readonly');
      const req = tx.objectStore(STORE_PROGRESS).getAll();
      req.onsuccess = () => {
        resolve(profileRows(req.result || []));
      };
      req.onerror = () => reject(req.error);
    });
  }

  const validEncounterStatus = value => Number.isInteger(value) && value >= 0 && value <= 2;
  const encounterManualKey = (id,slot,sync) => 'encounters:' + id + '@' +
    (sync ? 'slot:' + encodeURIComponent(slot ?? '') : 'offline');
  function encounterFields(record) {
    return record.source === 'manual' && record.category === 'encounters' &&
      validEncounterStatus(record.encounterStatus) && record.collected === (record.encounterStatus === 2)
      ? {encounterStatus:record.encounterStatus} : {};
  }
  async function setProgressItem(record) {
    const pid = getActiveProfileId();
    const storedKey = toStoredKey(durableKey(record), pid);
    const item = {
      itemKey: storedKey,
      ...(scopedManual(record)||record.source==='backup'?{logicalItemKey:record.itemKey}:{}),
      category: record.category || 'collectibles',
      item_hash: record.item_hash || '',
      item_name: record.item_name || '',
      collected: Boolean(record.collected),
      ...(Number.isInteger(record.count) && record.count >= 0 && record.count <= 7 ? { count: record.count } : {}),
      source: record.source || 'manual',
      ...encounterFields(record),
      slotId: record.slotId || null,
      pos: record.pos || null,
      updatedAt: record.updatedAt || Date.now()
    };

    const db = await openDb();
    if (!db) {
      const state = loadFallbackState();
      state.progress[storedKey] = item;
      saveFallbackState(state);
      return { ...item, itemKey: record.itemKey };
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PROGRESS, 'readwrite');
      tx.objectStore(STORE_PROGRESS).put(item);
      tx.oncomplete = () => resolve({ ...item, itemKey: record.itemKey });
      tx.onerror = () => reject(tx.error);
    });
  }

  async function bulkSetProgress(records, metadata = [], pid = getActiveProfileId(), guard = null) {
    if (!Array.isArray(records) || (!records.length && !metadata.length)) return;
    const items = records.filter(r=>r?.itemKey).map(r=>({
      itemKey: toStoredKey(durableKey(r), pid),
      ...(scopedManual(r)||r.source==='backup'?{logicalItemKey:r.itemKey}:{}),
      category: r.category || 'collectibles',
      item_hash: r.item_hash || '',
      item_name: r.item_name || '',
      collected: Boolean(r.collected),
      ...(Number.isInteger(r.count) && r.count >= 0 && r.count <= (r.category === 'challenges' ? 80 : 7) ? { count:r.count } : {}),
      source: r.source || 'import',
      ...encounterFields(r),
      slotId: r.slotId || null,
      pos: r.pos || null,
      updatedAt: r.updatedAt || Date.now()
    }));
    const db = await openDb();
    guard?.();
    if (!db) {
      const state = loadFallbackState();
      for (const item of items) state.progress[item.itemKey] = item;
      for (const [key,value] of metadata) state.meta[key] = value;
      saveFallbackState(state);
      return;
    }
    return new Promise((resolve, reject) => {
      const stores = metadata.length ? [STORE_PROGRESS, STORE_META] : [STORE_PROGRESS];
      const tx = db.transaction(stores, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error || new Error('Progress write aborted'));
      try {
        const store = tx.objectStore(STORE_PROGRESS);
        for (const item of items) store.put(item);
        for (const [key,value] of metadata) tx.objectStore(STORE_META).put({key,value,updatedAt:Date.now()});
      } catch (err) {
        tx.abort();
        reject(err);
      }
    });
  }

  async function clearProgressBySource(sourceName) {
    const pid = getActiveProfileId();
    const db = await openDb();
    if (!db) {
      const state = loadFallbackState();
      let count = 0;
      for (const [k, item] of Object.entries(state.progress)) {
        if (belongsToProfile(k, pid) && item?.source === sourceName) {
          delete state.progress[k];
          count++;
        }
      }
      if (count) saveFallbackState(state);
      return count;
    }

    // Match and delete in a single read-write transaction. A newer write to
    // the same key can no longer be deleted by a stale readonly result.
    return new Promise((resolve, reject) => {
      let count = 0;
      const tx = db.transaction(STORE_PROGRESS, 'readwrite');
      const req = tx.objectStore(STORE_PROGRESS).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        if (belongsToProfile(cursor.key, pid) && cursor.value?.source === sourceName) {
          cursor.delete();
          count++;
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve(count);
      tx.onabort = () => reject(tx.error || new Error('Progress reset aborted'));
    });
  }

  async function clearManualProgress() {
    return clearProgressBySource('manual');
  }

  async function getMeta(key) {
    const db = await openDb();
    if (!db) {
      return loadFallbackState().meta[key] ?? null;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readonly');
      const req = tx.objectStore(STORE_META).get(key);
      req.onsuccess = () => resolve(req.result ? req.result.value : null);
      req.onerror = () => reject(req.error);
    });
  }

  async function setMeta(key, value) {
    const db = await openDb();
    if (!db) {
      const state = loadFallbackState();
      state.meta[key] = value;
      saveFallbackState(state);
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readwrite');
      tx.objectStore(STORE_META).put({ key, value, updatedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  // The generation detects A -> B -> A, not just unequal final names.
  function captureProgressScope() {
    return {profile:getActiveProfileId(), generation:profileGeneration,
      slot:global.VodkaDB.currentSlot?.() || null,
      scope:global.VodkaDB.progressScope?.() ?? null};
  }
  function assertProgressScope(expected) {
    const current = captureProgressScope();
    if (Object.keys(current).some(key=>current[key]!==expected[key]))
      throw new Error('Active profile or save changed');
  }

  // A cleared playlist override means unknown, not a counted progress row.
  // Ignore only this exact historical representation; retain strict validation
  // for every other malformed backup record.
  function clearedPlaylist(row) {
    return row?.itemKey === 'checklist:playlists' && row.category === 'checklist' &&
      row.item_hash === 'playlists' && row.source === 'manual' &&
      row.count == null && (row.collected === undefined || row.collected === false);
  }

  async function exportAllData() {
    const scope = captureProgressScope(), pid = scope.profile;
    const stored=await getAllProgress();
    const snapshot=global.VodkaDB.snapshotProgress?.() ?? stored;
    const allManual=new Map();
    const authoritative=await global.VodkaDB.additionalManualBackup?.() ?? {progress:[],resetAt:0};
    for(const row of [...stored.filter(r=>r.source==='manual'),...snapshot.filter(r=>r.source==='manual')]){
      if(authoritative.resetAt&&(row.updatedAt||0)<=authoritative.resetAt)continue;
      allManual.set(scopedManual(row)?manualIdentity(row):row.itemKey,row);
    }
    for(const row of authoritative.progress)
      allManual.set(scopedManual(row)?manualIdentity(row):row.itemKey,row);
    const automatic=new Map();
    for (const row of stored.filter(r=>r.source==='backup')) automatic.set(manualIdentity(row),row);
    for (const row of snapshot.filter(r=>r.source!=='manual')) {
      const scoped=Object.hasOwn(row,'slotId')?row:{...row,slotId:scope.slot};
      const identity=manualIdentity(scoped);
      // A newer live snapshot may replace a previously imported value, but
      // its durable slot must survive a subsequent backup/import. Retain the
      // original source, so unsupported automatic outcomes remain filtered.
      automatic.set(identity,automatic.has(identity) ? {...scoped,preserveBackupSlot:true} : row);
    }
    const progress=mergeScopedRecords([...automatic.values(),...allManual.values()]).filter(r=>!clearedPlaylist(r));
    const calibration = await getMeta('calibration');
    const settings = await getMeta('settings');
    assertProgressScope(scope);
    return {
      schema: 'vodka-gta6-tracker-v1',
      scopedAutomaticBackups: true,
      profileId: pid,
      exportedAt: new Date().toISOString(),
      unnamedCollectibles: global.VodkaDB.unnamedKeys?.() || [],
      progress,
      calibration,
      settings
    };
  }

  const recoveryKey = (reason,pid) => 'recovery:' + reason + ':' + pid;
  async function saveBeforeUpdate() {
    const snapshot = await exportAllData();
    await setMeta(recoveryKey('update',snapshot.profileId), snapshot);
  }

  async function importAllData(payload) {
    if (!payload || !Array.isArray(payload.progress) ||
        (payload.schema && payload.schema !== 'vodka-gta6-tracker-v1')) {
      throw new Error('Invalid progress backup');
    }
    const scope = captureProgressScope(), pid = scope.profile, slot = scope.slot;
    const manual = new Set((await getAllProgress()).filter(r=>r.source==='manual').map(r=>scopedManual(r)?manualIdentity(r):r.itemKey));
    const records = [];
    const manualSlot=global.VodkaDB.currentManualSlot?.() ?? slot;
    const validRows = payload.progress.map(row=>{
      if (typeof row?.itemKey!=='string' || !row.itemKey.startsWith('manual-scope:')) return row;
      const logical=recoverScopedManual(row);
      if (!logical) throw new Error('Invalid progress record in backup');
      return logical;
    }).filter(r=>!clearedPlaylist(r)).map(r=>
      scopedManual(r)&&!Object.hasOwn(r,'slotId')?{...r,slotId:manualSlot}:r);
    // Historical backups which never recorded a slot are intentionally
    // imported into the selected playthrough; explicit scopes are preserved.
    for (const r of validRows) {
      if (typeof r?.itemKey !== 'string' || !r.itemKey.includes(':') || r.itemKey.startsWith('p:') ||
          r.itemKey.startsWith('manual-scope:') || r.itemKey.startsWith('backup-scope:') ||
          (r.slotId!=null && (typeof r.slotId!=='string' || r.slotId.length>256)) ||
          (Object.hasOwn(r,'preserveBackupSlot') && (payload.scopedAutomaticBackups!==true || r.preserveBackupSlot!==true || r.source==='manual' || !Object.hasOwn(r,'slotId'))) ||
          (Object.hasOwn(r,'count') && (!Number.isInteger(r.count) || r.count<0 ||
            r.count>(r.category==='challenges'?80:7))) ||
          (typeof r.collected !== 'boolean' && !(r.collected === undefined && Number.isInteger(r.count)))) {
        throw new Error('Invalid progress record in backup');
      }
    }
    // Keep old single-playthrough exports portable. Only a new export
    // explicitly identifies previously imported rows as durable slot data.
    const importRows=validRows.map(r=>r.source==='backup' ?
      {...r,slotId:payload.scopedAutomaticBackups===true && Object.hasOwn(r,'slotId') ? r.slotId : slot} : r);
    for (const r of mergeScopedRecords(importRows)) {
      if (r.source === 'random_event' || (r.source === 'runtime_hook' && r.itemKey.startsWith('weapons:'))) continue;
      if (r.category === 'encounters' || /^(missions|encounters):random-event-\d{3,}/.test(r.itemKey)) {
        // Old automatic encounters were family/proximity guesses: never import them.
        if (r.source !== 'manual' || !/^random-event-\d{3,}$/.test(r.item_hash) ||
            typeof r.collected !== 'boolean') continue;
        const key = encounterManualKey(r.item_hash,r.slotId,r.slotId !== 'offline');
        if (r.itemKey === key) {
          if (!validEncounterStatus(r.encounterStatus) || r.collected !== (r.encounterStatus === 2)) continue;
        } else if (r.itemKey !== 'encounters:'+r.item_hash && r.itemKey !== 'missions:'+r.item_hash) continue;
        if (Object.hasOwn(r,'encounterStatus') &&
            (!validEncounterStatus(r.encounterStatus) || r.collected !== (r.encounterStatus === 2))) continue;
      }
      if (r.source === 'manual') {
        // A synthesized retired-pin correction must not override an existing
        // explicit destination correction (including an unchecked marker).
        if (r.itemKey==='collectibles:treasure-009' && r.retiredManualFrom==='treasure-062' &&
            manual.has(scopedManual(r)?manualIdentity(r):r.itemKey)) continue;
        records.push(r);
        manual.add(scopedManual(r)?manualIdentity(r):r.itemKey);
      } else {
        const preserveSlot=payload.scopedAutomaticBackups===true && r.preserveBackupSlot===true && Object.hasOwn(r,'slotId');
        const imported={...r,source:'backup',slotId:r.source==='backup'||preserveSlot?r.slotId:slot};
        delete imported.preserveBackupSlot;
        if (!manual.has(r.itemKey) && !manual.has(manualIdentity(imported))) records.push(imported);
      }
    }
    assertProgressScope(scope);
    const metadata = [[recoveryKey('import',pid), await exportAllData()]];
    if (Array.isArray(payload.unnamedCollectibles)) {
      const keys = payload.unnamedCollectibles.filter(k => typeof k === 'string' && /^[a-f0-9]{8}$/.test(k));
      metadata.push(['unnamed:' + pid, [...new Set(keys)].slice(0, 2048)]);
    }
    if (payload.calibration) metadata.push(['calibration',payload.calibration]);
    if (payload.settings) metadata.push(['settings',payload.settings]);
    assertProgressScope(scope);
    await bulkSetProgress(records,metadata,pid,()=>assertProgressScope(scope));
    assertProgressScope(scope);
    const result = await getAllProgress();
    assertProgressScope(scope);
    return result;
  }

  global.VodkaDB = {
    openDb,
    getProfiles,
    getActiveProfileId,
    setActiveProfile,
    syncActiveProfileFromStorage,
    createProfile,
    activePrefix,
    getAllProgress,
    setProgressItem,
    bulkSetProgress,
    encounterManualKey, validEncounterStatus,
    clearProgressBySource,
    clearManualProgress,
    getMeta,
    setMeta,
    saveBeforeUpdate,
    getRecovery: reason => getMeta(recoveryKey(reason,getActiveProfileId())),
    captureProgressScope, assertProgressScope,
    exportAllData,
    importAllData
  };
})(window);
