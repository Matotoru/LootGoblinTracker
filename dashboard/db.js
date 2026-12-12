/* GTA VI (VODKA) 100% Auto-Tracker — IndexedDB Persistence Layer */
(function (global) {
  'use strict';

  const DB_NAME = 'VodkaTrackerDB';
  const DB_VERSION = 1;
  const STORE_PROGRESS = 'progress';
  const STORE_META = 'meta';
  const FALLBACK_STORAGE_KEY = 'vodka_tracker_fallback_v1';

  let dbInstance = null;
  let dbPromise = null;
  let useLocalStorageFallback = false;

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
    try {
      global.localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(state));
    } catch (_err) {
      // ignore
    }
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

  async function getAllProgress() {
    const db = await openDb();
    if (!db) {
      return Object.values(loadFallbackState().progress);
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PROGRESS, 'readonly');
      const req = tx.objectStore(STORE_PROGRESS).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async function setProgressItem(record) {
    const item = {
      itemKey: record.itemKey,
      category: record.category || 'collectibles',
      item_hash: record.item_hash || '',
      item_name: record.item_name || '',
      collected: Boolean(record.collected),
      source: record.source || 'manual',
      pos: record.pos || null,
      updatedAt: record.updatedAt || Date.now()
    };

    const db = await openDb();
    if (!db) {
      const state = loadFallbackState();
      state.progress[item.itemKey] = item;
      saveFallbackState(state);
      return item;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PROGRESS, 'readwrite');
      tx.objectStore(STORE_PROGRESS).put(item);
      tx.oncomplete = () => resolve(item);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function bulkSetProgress(records) {
    if (!Array.isArray(records) || records.length === 0) return;
    const db = await openDb();
    if (!db) {
      const state = loadFallbackState();
      for (const r of records) {
        if (!r || !r.itemKey) continue;
        state.progress[r.itemKey] = {
          itemKey: r.itemKey,
          category: r.category || 'collectibles',
          item_hash: r.item_hash || '',
          item_name: r.item_name || '',
          collected: Boolean(r.collected),
          source: r.source || 'import',
          pos: r.pos || null,
          updatedAt: r.updatedAt || Date.now()
        };
      }
      saveFallbackState(state);
      return;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PROGRESS, 'readwrite');
      const store = tx.objectStore(STORE_PROGRESS);
      for (const r of records) {
        if (!r || !r.itemKey) continue;
        store.put({
          itemKey: r.itemKey,
          category: r.category || 'collectibles',
          item_hash: r.item_hash || '',
          item_name: r.item_name || '',
          collected: Boolean(r.collected),
          source: r.source || 'import',
          pos: r.pos || null,
          updatedAt: r.updatedAt || Date.now()
        });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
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

  async function exportAllData() {
    const progress = await getAllProgress();
    const calibration = await getMeta('calibration');
    const settings = await getMeta('settings');
    return {
      schema: 'vodka-gta6-tracker-v1',
      exportedAt: new Date().toISOString(),
      progress,
      calibration,
      settings
    };
  }

  async function importAllData(payload) {
    if (!payload || typeof payload !== 'object') {
      throw new Error('Invalid JSON payload');
    }
    if (Array.isArray(payload.progress)) {
      await bulkSetProgress(payload.progress);
    }
    if (payload.calibration) {
      await setMeta('calibration', payload.calibration);
    }
    if (payload.settings) {
      await setMeta('settings', payload.settings);
    }
    return getAllProgress();
  }

  global.VodkaDB = {
    openDb,
    getAllProgress,
    setProgressItem,
    bulkSetProgress,
    getMeta,
    setMeta,
    exportAllData,
    importAllData
  };
})(window);
