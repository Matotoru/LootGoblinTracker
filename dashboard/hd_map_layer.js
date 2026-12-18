/* HiDPI GTA VI Vector Map Engine for Leaflet (powered by Save Garage minimap.bin + world.bin + land.webp) */
import { gunzip, parseMinimap, parseWorld, loadImage } from '/api/map3d/data.js';
import { paint, prepareRoads, MM_PAL, MM_PAL_NIGHT } from '/api/map3d/paint.js';

const WORLD_PER_CRS = 64; // 1 Leaflet CRS unit = 64 world metres
const LAND_FALLBACK = { xMin: -11344, xMax: 4072, yMin: -9680, yMax: 11216 };
const MAX_TILE_CACHE = 180;

const tileCache = new Map();
const cacheStats = { hits: 0, misses: 0, lastDpr: 1 };

function clearTileCache() {
  for (const c of tileCache.values()) {
    c.width = 0;
    c.height = 0;
  }
  tileCache.clear();
}

const engine = {
  WORLD_PER_CRS,
  meta: null,
  P: { mm: null, land: null, roads: null, game: null },
  style: 'map', // 'map' | 'night'
  layer: null,
  readyPromise: null,

  getStats() {
    return {
      cacheSize: tileCache.size,
      cacheHits: cacheStats.hits,
      cacheMisses: cacheStats.misses,
      dpr: cacheStats.lastDpr,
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

  loadAssets() {
    if (this.readyPromise) return this.readyPromise;
    const fetchBinary = async (primaryUrl, gzFallbackUrl) => {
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
    };

    const loadLandImage = async (url) => {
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
    };

    this.readyPromise = (async () => {
      const [metaRes, mmBuf, worldBuf, landImg] = await Promise.all([
        fetch('/api/map/leonida.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetchBinary('/api/map/minimap-data', '/api/map/minimap.bin.gz'),
        fetchBinary('/api/map/world-data', '/api/map/world.bin.gz'),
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
      if (landImg) {
        const L = (metaRes && metaRes.land) || LAND_FALLBACK;
        this.P.land = { img: landImg, xMin: L.xMin, xMax: L.xMax, yMin: L.yMin, yMax: L.yMax };
      }
      clearTileCache();
      if (this.layer) {
        this.layer.redraw();
      }
      return true;
    })();
    return this.readyPromise;
  },

  async drawPreview(canvas,x,y) {
    await this.loadAssets();
    if (!canvas.isConnected || !(this.P.mm || this.P.land)) return;
    const ctx = canvas.getContext('2d');
    const {width,height} = canvas;
    const scale = 360 / width;
    paint(ctx,this.P,x - width*scale/2,y + height*scale/2,scale,width,height,1,this.getLook('map'));
    ctx.beginPath();
    ctx.arc(width/2,height/2,9,0,Math.PI*2);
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
      createTile(coords) {
        const tile = document.createElement('canvas');
        const size = this.getTileSize();
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        cacheStats.lastDpr = dpr;
        tile.width = Math.round(size.x * dpr);
        tile.height = Math.round(size.y * dpr);
        tile.style.width = `${size.x}px`;
        tile.style.height = `${size.y}px`;

        const ctx = tile.getContext('2d');
        const hasData = Boolean(self.P.mm || self.P.land);
        const baseLook = self.getLook();
        const look = (!self.P.mm && self.P.land) ? { ...baseLook, style: 'terrain' } : baseLook;
        const cacheKey = `${look.style}:${self.style}:${dpr}:${coords.z}:${coords.x}:${coords.y}`;

        if (hasData && tileCache.has(cacheKey)) {
          const cached = tileCache.get(cacheKey);
          tileCache.delete(cacheKey);
          tileCache.set(cacheKey, cached);
          cacheStats.hits += 1;
          ctx.drawImage(cached, 0, 0);
          return tile;
        }

        const scale = Math.pow(2, coords.z);
        const worldSpan = (size.x / scale) * WORLD_PER_CRS;
        const x0 = coords.x * worldSpan;
        const y1 = -coords.y * worldSpan;
        const mpp = worldSpan / tile.width;

        if (hasData) {
          cacheStats.misses += 1;
          paint(ctx, self.P, x0, y1, mpp, tile.width, tile.height, dpr, look);
          const off = document.createElement('canvas');
          off.width = tile.width;
          off.height = tile.height;
          const offCtx = off.getContext('2d');
          if (offCtx) {
            offCtx.drawImage(tile, 0, 0);
            tileCache.set(cacheKey, off);
            if (tileCache.size > MAX_TILE_CACHE) {
              const oldestKey = tileCache.keys().next().value;
              const oldestCanvas = tileCache.get(oldestKey);
              tileCache.delete(oldestKey);
              if (oldestCanvas) {
                oldestCanvas.width = 0;
                oldestCanvas.height = 0;
              }
            }
          }
        } else {
          ctx.fillStyle = self.getOceanColor();
          ctx.fillRect(0, 0, tile.width, tile.height);
        }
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
      keepBuffer: 5,
    });
    this.layer.on('add', () => {
      if (self.P.mm || self.P.land) {
        self.layer.redraw();
      }
    });
    this.layer.on('tileunload', (e) => {
      if (e.tile) {
        e.tile.width = 0;
        e.tile.height = 0;
      }
    });
    this.loadAssets();
    return this.layer;
  },

  setStyle(nextStyle, mapContainer) {
    const normalized = nextStyle === 'night' ? 'night' : 'map';
    if (this.style !== normalized) {
      clearTileCache();
    }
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
