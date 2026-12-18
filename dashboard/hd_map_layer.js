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
  _pendingTiles: new Map(),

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
          for (const [id, pending] of this._pendingTiles) {
            this._pendingTiles.delete(id);
            pending.done(null, pending.tile);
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
            finish(true);
            return;
          }

          if (msg.type === 'tile') {
            const job = this._pendingTiles.get(msg.id);
            if (!job) {
              msg.bitmap?.close?.();
              return;
            }
            this._pendingTiles.delete(msg.id);
            if (job.tile._unloaded) {
              msg.bitmap?.close?.();
              job.done(null, job.tile);
              return;
            }
            if (msg.bitmap) {
              putTileCache(job.cacheKey, msg.bitmap);
              job.ctx.drawImage(msg.bitmap, 0, 0);
            }
            job.done(null, job.tile);
            return;
          }

          if (msg.type === 'tile_empty' || msg.type === 'tile_cancelled') {
            const job = this._pendingTiles.get(msg.id);
            if (job) {
              this._pendingTiles.delete(msg.id);
              job.done(null, job.tile);
            }
          }
        });

        worker.addEventListener('error', () => {
          if (!this._workerReady) {
            fallbackToMain();
          } else {
            // Drain any pending jobs smoothly
            for (const [id, pending] of this._pendingTiles) {
              this._pendingTiles.delete(id);
              pending.done(null, pending.tile);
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
    await this._loadMainThreadAssets();
    if (!canvas.isConnected || !(this.P.mm || this.P.land)) return;
    const ctx = canvas.getContext('2d');
    const { width, height } = canvas;
    const scale = 360 / width;
    paint(ctx, this.P, x - width * scale / 2, y + height * scale / 2, scale, width, height, 1, this.getLook('map'));
    ctx.beginPath();
    ctx.arc(width / 2, height / 2, 9, 0, Math.PI * 2);
    ctx.fillStyle = '#ff3178';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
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
          done(null, tile);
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
          done(null, tile);
          return tile;
        }

        cacheStats.misses += 1;
        if (self._worker && self._workerReady) {
          const jobId = self._workerJobSeq++;
          tile._workerJobId = jobId;
          self._pendingTiles.set(jobId, { tile, ctx, cacheKey, done });
          self._worker.postMessage({
            type: 'tile',
            id: jobId,
            x0,
            y1,
            mpp,
            width: tile.width,
            height: tile.height,
            dpr,
            look,
          });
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
        done(null, tile);
        return tile;
      },
    });

    this.layer = new VectorTileLayer({
      tileSize: 256,
      minZoom: -1,
      maxZoom: 6,
      noWrap: true,
      updateWhenIdle: true,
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
