/* HiDPI GTA VI Vector Map Engine for Leaflet (OffscreenCanvas Web Worker + main-thread fallback) */
import { gunzip, parseMinimap, parseWorld, loadImage } from '/api/map3d/data.js';
import { paint, prepareRoads, MM_PAL, MM_PAL_NIGHT } from '/api/map3d/paint.js';

const WORLD_PER_CRS = 64; // 1 Leaflet CRS unit = 64 world metres
const LAND_FALLBACK = { xMin: -11344, xMax: 4072, yMin: -9680, yMax: 11216 };
const MAX_TILE_CACHE = 240;

const tileCache = new Map();
const cacheStats = { hits: 0, misses: 0, lastDpr: 1, workerActive: false };

function disposeCachedTile(entry) {
  if (!entry) return;
  if (typeof entry.close === 'function') {
    try {
      entry.close();
    } catch {
      // ignore already-closed ImageBitmap
    }
  } else if ('width' in entry && 'height' in entry) {
    entry.width = 0;
    entry.height = 0;
  }
}

function clearTileCache() {
  for (const c of tileCache.values()) {
    disposeCachedTile(c);
  }
  tileCache.clear();
}

function putTileCache(key, value) {
  if (tileCache.has(key)) {
    const prev = tileCache.get(key);
    if (prev !== value) disposeCachedTile(prev);
    tileCache.delete(key);
  }
  tileCache.set(key, value);
  if (tileCache.size > MAX_TILE_CACHE) {
    const oldestKey = tileCache.keys().next().value;
    const oldestVal = tileCache.get(oldestKey);
    tileCache.delete(oldestKey);
    disposeCachedTile(oldestVal);
  }
}

function finishTileAsync(done, tile) {
  queueMicrotask(() => done(null, tile));
}

async function fetchBinary(primaryUrl, gzFallbackUrl) {
  try {
    const res = await fetch(primaryUrl, { credentials: 'same-origin' });
    if (res.ok) {
      const buf = await res.arrayBuffer();
      if (buf && buf.byteLength >= 4) return buf;
    }
  } catch {
    // fallback to .bin.gz
  }
  try {
    const res2 = await fetch(gzFallbackUrl, { credentials: 'same-origin' });
    if (!res2.ok) return null;
    const gz = await res2.arrayBuffer();
    return gz && gz.byteLength >= 2 ? await gunzip(gz) : null;
  } catch {
    return null;
  }
}

async function loadLandImage(url) {
  try {
    return await loadImage(url);
  } catch {
    return await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
  }
}

const engine = {
  WORLD_PER_CRS,
  meta: null,
  P: { mm: null, land: null, roads: null, game: null },
  hasMm: false,
  hasLand: false,
  style: 'map', // 'map' | 'night'
  layer: null,
  readyPromise: null,
  _mainAssetsPromise: null,
  _worker: null,
  _workerReady: false,
  _workerJobSeq: 1,
  _inflightWorkerJobs: 0,
  _pendingTiles: new Map(),
  _pendingPreviews: new Map(),
  _tileQueue: [],
  _previewQueue: [],

  _pumpWorkerQueue() {
    while (this._worker && this._workerReady && this._inflightWorkerJobs < 2) {
      if (this._tileQueue.length > 0) {
        const job = this._tileQueue.shift();
        if (job.tile._unloaded) {
          finishTileAsync(job.done, job.tile);
          continue;
        }
        if (tileCache.has(job.cacheKey)) {
          const cached = tileCache.get(job.cacheKey);
          tileCache.delete(job.cacheKey);
          tileCache.set(job.cacheKey, cached);
          cacheStats.hits += 1;
          job.ctx.drawImage(cached, 0, 0);
          finishTileAsync(job.done, job.tile);
          continue;
        }
        const jobId = this._workerJobSeq++;
        job.tile._workerJobId = jobId;
        this._pendingTiles.set(jobId, { tile: job.tile, ctx: job.ctx, cacheKey: job.cacheKey, done: job.done });
        this._inflightWorkerJobs += 1;
        this._worker.postMessage({ ...job.payload, id: jobId });
        continue;
      }

      if (this._previewQueue.length > 0) {
        const pjob = this._previewQueue.shift();
        if (!pjob.canvas.isConnected) {
          pjob.resolve(null);
          continue;
        }
        const jobId = this._workerJobSeq++;
        this._pendingPreviews.set(jobId, pjob.resolve);
        this._inflightWorkerJobs += 1;
        this._worker.postMessage({ ...pjob.payload, id: jobId });
        continue;
      }

      break;
    }
  },

  getStats() {
    return {
      cacheSize: tileCache.size,
      cacheHits: cacheStats.hits,
      cacheMisses: cacheStats.misses,
      dpr: cacheStats.lastDpr,
      workerActive: cacheStats.workerActive,
    };
  },

  worldToLatLng(x, y) {
    return [y / WORLD_PER_CRS, x / WORLD_PER_CRS];
  },

  latLngToWorld(latlng) {
    return {
      x: latlng.lng * WORLD_PER_CRS,
      y: latlng.lat * WORLD_PER_CRS,
    };
  },

  getWorldBounds() {
    const L = (this.meta && this.meta.land) || LAND_FALLBACK;
    return [
      [L.yMin / WORLD_PER_CRS, L.xMin / WORLD_PER_CRS],
      [L.yMax / WORLD_PER_CRS, L.xMax / WORLD_PER_CRS],
    ];
  },

  getOceanColor(style = this.style) {
    if (style === 'night') return MM_PAL_NIGHT.sea;
    return MM_PAL.sea;
  },

  getLook(style = this.style) {
    if (style === 'night') return { style: 'map', night: true, blocks: true };
    return { style: 'map', night: false, blocks: true };
  },

  _loadMainThreadAssets() {
    if (this._mainAssetsPromise) return this._mainAssetsPromise;
    this._mainAssetsPromise = (async () => {
      const [metaRes, mmBuf, landImg] = await Promise.all([
        fetch('/api/map/leonida.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetchBinary('/api/map/minimap-data', '/api/map/minimap.bin.gz'),
        loadLandImage('/api/map/land.webp'),
      ]);

      this.meta = metaRes;
      if (mmBuf) {
        try {
          this.P.mm = parseMinimap(mmBuf);
        } catch (err) {
          console.warn('[LeonidaHDMap] parseMinimap failed:', err?.message || err);
        }
      }
      // Lazy fallback: load world road data ONLY if minimap vectors failed
      if (!this.P.mm) {
        const worldBuf = await fetchBinary('/api/map/world-data', '/api/map/world.bin.gz');
        if (worldBuf) {
          try {
            const w = parseWorld(worldBuf);
            const gridX0 = (metaRes && metaRes.ground && metaRes.ground.xMin) ?? -9840;
            const gridY1 = (metaRes && metaRes.ground && metaRes.ground.yMax) ?? 9712;
            this.P.roads = prepareRoads(w, gridX0, gridY1);
          } catch (err) {
            console.warn('[LeonidaHDMap] parseWorld failed:', err?.message || err);
          }
        }
      }
      if (landImg) {
        const L = (metaRes && metaRes.land) || LAND_FALLBACK;
        this.P.land = { img: landImg, xMin: L.xMin, xMax: L.xMax, yMin: L.yMin, yMax: L.yMax };
      }
      this.hasMm = Boolean(this.P.mm);
      this.hasLand = Boolean(this.P.land);
      clearTileCache();
      if (this.layer) {
        this.layer.redraw();
      }
      return true;
    })();
    return this._mainAssetsPromise;
  },

  loadAssets() {
    if (this.readyPromise) return this.readyPromise;
    const canUseWorker =
      typeof Worker !== 'undefined' &&
      typeof OffscreenCanvas !== 'undefined' &&
      typeof createImageBitmap === 'function';

    if (!canUseWorker) {
      this.readyPromise = this._loadMainThreadAssets();
      return this.readyPromise;
    }

    this.readyPromise = new Promise((resolve) => {
      let settled = false;
      const finish = (ok) => {
        if (!settled) {
          settled = true;
          resolve(ok);
        }
      };

      try {
        const worker = new Worker('/hd_map_worker.js', { type: 'module' });
        this._worker = worker;
        cacheStats.workerActive = true;

        const fallbackToMain = () => {
          cacheStats.workerActive = false;
          this._workerReady = false;
          if (this._worker === worker) {
            try {
              worker.terminate();
            } catch {
              // ignore
            }
            this._worker = null;
          }
          this._inflightWorkerJobs = 0;
          for (const job of this._tileQueue.splice(0)) {
            job.done(null, job.tile);
          }
          for (const pjob of this._previewQueue.splice(0)) {
            pjob.resolve(null);
          }
          for (const [id, pending] of this._pendingTiles) {
            this._pendingTiles.delete(id);
            pending.done(null, pending.tile);
          }
          for (const [id, resolvePreview] of this._pendingPreviews) {
            this._pendingPreviews.delete(id);
            resolvePreview(null);
          }
          this._loadMainThreadAssets().then(finish);
        };

        worker.addEventListener('message', (ev) => {
          const msg = ev.data;
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'ready') {
            this.meta = msg.meta || null;
            this.hasMm = Boolean(msg.hasMm);
            this.hasLand = Boolean(msg.hasLand);
            this._workerReady = true;
            clearTileCache();
            if (this.layer) {
              this.layer.redraw();
            }
            this._pumpWorkerQueue();
            finish(true);
            return;
          }

          if (msg.type === 'tile') {
            this._inflightWorkerJobs = Math.max(0, this._inflightWorkerJobs - 1);
            const job = this._pendingTiles.get(msg.id);
            if (!job) {
              msg.bitmap?.close?.();
              this._pumpWorkerQueue();
              return;
            }
            this._pendingTiles.delete(msg.id);
            if (job.tile._unloaded) {
              msg.bitmap?.close?.();
              job.done(null, job.tile);
              this._pumpWorkerQueue();
              return;
            }
            if (msg.bitmap) {
              putTileCache(job.cacheKey, msg.bitmap);
              job.ctx.drawImage(msg.bitmap, 0, 0);
            }
            job.done(null, job.tile);
            this._pumpWorkerQueue();
            return;
          }

          if (msg.type === 'tile_empty' || msg.type === 'tile_cancelled') {
            this._inflightWorkerJobs = Math.max(0, this._inflightWorkerJobs - 1);
            const job = this._pendingTiles.get(msg.id);
            if (job) {
              this._pendingTiles.delete(msg.id);
              job.done(null, job.tile);
            }
            this._pumpWorkerQueue();
            return;
          }

          if (msg.type === 'preview') {
            this._inflightWorkerJobs = Math.max(0, this._inflightWorkerJobs - 1);
            const resolvePreview = this._pendingPreviews.get(msg.id);
            if (!resolvePreview) {
              msg.bitmap?.close?.();
              this._pumpWorkerQueue();
              return;
            }
            this._pendingPreviews.delete(msg.id);
            resolvePreview(msg.bitmap || null);
            this._pumpWorkerQueue();
            return;
          }

          if (msg.type === 'preview_empty') {
            this._inflightWorkerJobs = Math.max(0, this._inflightWorkerJobs - 1);
            const resolvePreview = this._pendingPreviews.get(msg.id);
            if (resolvePreview) {
              this._pendingPreviews.delete(msg.id);
              resolvePreview(null);
            }
            this._pumpWorkerQueue();
          }
        });

        worker.addEventListener('error', () => {
          if (!this._workerReady) {
            fallbackToMain();
          } else {
            // Drain any pending jobs smoothly
            this._inflightWorkerJobs = 0;
            for (const job of this._tileQueue.splice(0)) {
              job.done(null, job.tile);
            }
            for (const pjob of this._previewQueue.splice(0)) {
              pjob.resolve(null);
            }
            for (const [id, pending] of this._pendingTiles) {
              this._pendingTiles.delete(id);
              pending.done(null, pending.tile);
            }
            for (const [id, resolvePreview] of this._pendingPreviews) {
              this._pendingPreviews.delete(id);
              resolvePreview(null);
            }
          }
        });

        worker.postMessage({ type: 'init' });
      } catch {
        this._worker = null;
        cacheStats.workerActive = false;
        this._loadMainThreadAssets().then(finish);
      }
    });

    return this.readyPromise;
  },

  async drawPreview(canvas, x, y) {
    const drawPinDot = (ctx, width, height) => {
      ctx.beginPath();
      ctx.arc(width / 2, height / 2, 9, 0, Math.PI * 2);
      ctx.fillStyle = '#ff3178';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    };

    await this.loadAssets();
    if (!canvas.isConnected) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { width, height } = canvas;
    const scale = 360 / width;
    const x0 = x - width * scale / 2;
    const y1 = y + height * scale / 2;
    const baseLook = this.getLook('map');
    const look = (!this.hasMm && this.hasLand) ? { ...baseLook, style: 'terrain' } : baseLook;

    if (this._worker && this._workerReady) {
      const bitmap = await new Promise((resolve) => {
        this._previewQueue.push({
          canvas,
          payload: { type: 'preview', x0, y1, mpp: scale, width, height, look },
          resolve,
        });
        this._pumpWorkerQueue();
      });
      if (bitmap) {
        try {
          if (canvas.isConnected) {
            ctx.clearRect(0, 0, width, height);
            ctx.drawImage(bitmap, 0, 0);
            drawPinDot(ctx, width, height);
          }
        } finally {
          bitmap.close?.();
        }
        return;
      }
      if (!canvas.isConnected) return;
    }

    await this._loadMainThreadAssets();
    if (!canvas.isConnected || !(this.P.mm || this.P.land)) return;
    const fallbackLook = (!this.P.mm && this.P.land) ? { ...baseLook, style: 'terrain' } : baseLook;
    paint(ctx, this.P, x0, y1, scale, width, height, 1, fallbackLook);
    drawPinDot(ctx, width, height);
  },

  createLeafletLayer(L, initialStyle = 'map') {
    this.style = initialStyle;
    const self = this;

    const VectorTileLayer = L.GridLayer.extend({
      createTile(coords, done) {
        const tile = document.createElement('canvas');
        const size = this.getTileSize();
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        cacheStats.lastDpr = dpr;
        tile.width = Math.round(size.x * dpr);
        tile.height = Math.round(size.y * dpr);
        tile.style.width = `${size.x}px`;
        tile.style.height = `${size.y}px`;

        const ctx = tile.getContext('2d');
        const hasData = Boolean(self.hasMm || self.hasLand || self.P.mm || self.P.land);
        const baseLook = self.getLook();
        const look = (!(self.hasMm || self.P.mm) && (self.hasLand || self.P.land))
          ? { ...baseLook, style: 'terrain' }
          : baseLook;
        const cacheKey = `${look.style}:${self.style}:${dpr}:${coords.z}:${coords.x}:${coords.y}`;

        if (hasData && tileCache.has(cacheKey)) {
          const cached = tileCache.get(cacheKey);
          tileCache.delete(cacheKey);
          tileCache.set(cacheKey, cached);
          cacheStats.hits += 1;
          ctx.drawImage(cached, 0, 0);
          finishTileAsync(done, tile);
          return tile;
        }

        const scale = Math.pow(2, coords.z);
        const worldSpan = (size.x / scale) * WORLD_PER_CRS;
        const x0 = coords.x * worldSpan;
        const y1 = -coords.y * worldSpan;
        const mpp = worldSpan / tile.width;

        if (!hasData) {
          ctx.fillStyle = self.getOceanColor();
          ctx.fillRect(0, 0, tile.width, tile.height);
          finishTileAsync(done, tile);
          return tile;
        }

        cacheStats.misses += 1;
        if (self._worker && self._workerReady) {
          self._tileQueue.push({
            tile,
            ctx,
            cacheKey,
            done,
            payload: {
              type: 'tile',
              x0,
              y1,
              mpp,
              width: tile.width,
              height: tile.height,
              dpr,
              look,
            },
          });
          self._pumpWorkerQueue();
          return tile;
        }

        if (self.P.mm || self.P.land) {
          paint(ctx, self.P, x0, y1, mpp, tile.width, tile.height, dpr, look);
          const off = document.createElement('canvas');
          off.width = tile.width;
          off.height = tile.height;
          const offCtx = off.getContext('2d');
          if (offCtx) {
            offCtx.drawImage(tile, 0, 0);
            putTileCache(cacheKey, off);
          }
        }
        finishTileAsync(done, tile);
        return tile;
      },
    });

    this.layer = new VectorTileLayer({
      tileSize: 256,
      minZoom: -1,
      maxZoom: 9,
      noWrap: true,
      updateWhenIdle: false,
      updateInterval: 65,
      updateWhenZooming: false,
      keepBuffer: 4,
    });
    this.layer.on('add', () => {
      if (self.hasMm || self.hasLand || self.P.mm || self.P.land) {
        self.layer.redraw();
      }
    });
    this.layer.on('tileunload', (e) => {
      if (e.tile) {
        e.tile._unloaded = true;
        if (e.tile._workerJobId && self._worker) {
          self._worker.postMessage({ type: 'cancel', id: e.tile._workerJobId });
        }
        e.tile.width = 0;
        e.tile.height = 0;
      }
    });
    this.loadAssets();
    return this.layer;
  },

  setStyle(nextStyle, mapContainer) {
    const normalized = nextStyle === 'night' ? 'night' : 'map';
    this.style = normalized;
    if (mapContainer) {
      mapContainer.style.background = this.getOceanColor(normalized);
    }
    if (this.layer) {
      this.layer.redraw();
    }
  },
};

window.LeonidaHDMap = engine;
window.dispatchEvent(new CustomEvent('leonida-hd-map-ready'));
