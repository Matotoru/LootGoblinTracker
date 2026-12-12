/* HiDPI GTA VI Vector Map Engine for Leaflet (powered by Save Garage minimap.bin + world.bin + land.webp) */
import { gunzip, parseMinimap, parseWorld, loadImage } from '/api/map3d/data.js';
import { paint, prepareRoads, MM_PAL, MM_PAL_NIGHT } from '/api/map3d/paint.js';

const WORLD_PER_CRS = 64; // 1 Leaflet CRS unit = 64 world metres
const LAND_FALLBACK = { xMin: -11344, xMax: 4072, yMin: -9680, yMax: 11216 };

const engine = {
  WORLD_PER_CRS,
  meta: null,
  P: { mm: null, land: null, roads: null, game: null },
  style: 'map', // 'map' | 'night'
  layer: null,
  readyPromise: null,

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
    this.readyPromise = (async () => {
      const [metaRes, mmBuf, worldBuf, landImg] = await Promise.all([
        fetch('/api/map/leonida.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('/api/map/minimap.bin.gz')
          .then((r) => (r.ok ? r.arrayBuffer() : null))
          .then((b) => (b ? gunzip(b) : null))
          .catch(() => null),
        fetch('/api/map/world.bin.gz')
          .then((r) => (r.ok ? r.arrayBuffer() : null))
          .then((b) => (b ? gunzip(b) : null))
          .catch(() => null),
        loadImage('/api/map/land.webp').catch(() => null),
      ]);

      this.meta = metaRes;
      if (mmBuf) {
        this.P.mm = parseMinimap(mmBuf);
      }
      if (worldBuf) {
        const w = parseWorld(worldBuf);
        const gridX0 = (metaRes && metaRes.ground && metaRes.ground.xMin) ?? -9840;
        const gridY1 = (metaRes && metaRes.ground && metaRes.ground.yMax) ?? 9712;
        this.P.roads = prepareRoads(w, gridX0, gridY1);
      }
      if (landImg) {
        const L = (metaRes && metaRes.land) || LAND_FALLBACK;
        this.P.land = { img: landImg, xMin: L.xMin, xMax: L.xMax, yMin: L.yMin, yMax: L.yMax };
      }
      if (this.layer) {
        this.layer.redraw();
      }
      return true;
    })();
    return this.readyPromise;
  },

  createLeafletLayer(L, initialStyle = 'map') {
    this.style = initialStyle;
    const self = this;

    const VectorTileLayer = L.GridLayer.extend({
      createTile(coords) {
        const tile = document.createElement('canvas');
        const size = this.getTileSize();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        tile.width = Math.round(size.x * dpr);
        tile.height = Math.round(size.y * dpr);
        tile.style.width = `${size.x}px`;
        tile.style.height = `${size.y}px`;

        const ctx = tile.getContext('2d');
        const look = self.getLook();
        const scale = Math.pow(2, coords.z);
        const worldSpan = (size.x / scale) * WORLD_PER_CRS;
        const x0 = coords.x * worldSpan;
        const y1 = -coords.y * worldSpan;
        const mpp = worldSpan / tile.width;

        if (self.P.mm || self.P.land) {
          paint(ctx, self.P, x0, y1, mpp, tile.width, tile.height, dpr, look);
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
      updateWhenIdle: false,
      keepBuffer: 2,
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
