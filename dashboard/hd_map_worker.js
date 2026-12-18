/* Off-thread Web Worker for LootGoblin Tracker HD Vector Map tiles */
import { gunzip, parseMinimap, parseWorld, loadImage } from '/api/map3d/data.js';
import { paint, prepareRoads } from '/api/map3d/paint.js';

const LAND_FALLBACK = { xMin: -11344, xMax: 4072, yMin: -9680, yMax: 11216 };
const P = { mm: null, land: null, roads: null, game: null };
const cancelled = new Set();

let initPromise = null;
let offCanvas = null;
let offCtx = null;
let previewCanvas = null;
let previewCtx = null;
let metaCache = null;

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

async function initAssets() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const [metaRes, mmBuf, landImg] = await Promise.all([
      fetch('/api/map/leonida.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetchBinary('/api/map/minimap-data', '/api/map/minimap.bin.gz'),
      loadImage('/api/map/land.webp').catch(() => null),
    ]);

    metaCache = metaRes;
    if (mmBuf) {
      try {
        P.mm = parseMinimap(mmBuf);
      } catch {
        P.mm = null;
      }
    }

    // Lazy world.bin loading: only parse road graph if minimap vector data is unavailable
    if (!P.mm) {
      const worldBuf = await fetchBinary('/api/map/world-data', '/api/map/world.bin.gz');
      if (worldBuf) {
        try {
          const w = parseWorld(worldBuf);
          const gridX0 = (metaRes && metaRes.ground && metaRes.ground.xMin) ?? -9840;
          const gridY1 = (metaRes && metaRes.ground && metaRes.ground.yMax) ?? 9712;
          P.roads = prepareRoads(w, gridX0, gridY1);
        } catch {
          P.roads = null;
        }
      }
    }

    if (landImg) {
      const L = (metaRes && metaRes.land) || LAND_FALLBACK;
      P.land = { img: landImg, xMin: L.xMin, xMax: L.xMax, yMin: L.yMin, yMax: L.yMax };
    }

    return {
      meta: metaCache,
      hasMm: Boolean(P.mm),
      hasLand: Boolean(P.land),
    };
  })();
  return initPromise;
}

self.addEventListener('message', async (ev) => {
  const msg = ev.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'init') {
    const info = await initAssets();
    self.postMessage({ type: 'ready', ...info });
    return;
  }

  if (msg.type === 'cancel') {
    if (msg.id != null) cancelled.add(msg.id);
    return;
  }

  if (msg.type === 'tile') {
    const { id, x0, y1, mpp, width, height, dpr, look } = msg;
    if (cancelled.delete(id)) {
      self.postMessage({ type: 'tile_cancelled', id });
      return;
    }

    const info = await initAssets();
    if (cancelled.delete(id)) {
      self.postMessage({ type: 'tile_cancelled', id });
      return;
    }

    if (!info.hasMm && !info.hasLand) {
      self.postMessage({ type: 'tile_empty', id });
      return;
    }

    if (!offCanvas || offCanvas.width !== width || offCanvas.height !== height) {
      offCanvas = new OffscreenCanvas(width, height);
      offCtx = offCanvas.getContext('2d');
    } else {
      offCtx.setTransform(1, 0, 0, 1, 0, 0);
      offCtx.clearRect(0, 0, width, height);
    }

    paint(offCtx, P, x0, y1, mpp, width, height, dpr, look);
    const bitmap = offCanvas.transferToImageBitmap();
    if (cancelled.delete(id)) {
      bitmap.close();
      self.postMessage({ type: 'tile_cancelled', id });
      return;
    }
    self.postMessage({ type: 'tile', id, bitmap }, [bitmap]);
    return;
  }

  if (msg.type === 'preview') {
    const { id, x0, y1, mpp, width, height, look } = msg;
    const info = await initAssets();
    if (!info.hasMm && !info.hasLand) {
      self.postMessage({ type: 'preview_empty', id });
      return;
    }

    if (!previewCanvas || previewCanvas.width !== width || previewCanvas.height !== height) {
      previewCanvas = new OffscreenCanvas(width, height);
      previewCtx = previewCanvas.getContext('2d');
    } else {
      previewCtx.setTransform(1, 0, 0, 1, 0, 0);
      previewCtx.clearRect(0, 0, width, height);
    }

    paint(previewCtx, P, x0, y1, mpp, width, height, 1, look);
    const bitmap = previewCanvas.transferToImageBitmap();
    self.postMessage({ type: 'preview', id, bitmap }, [bitmap]);
  }
});
