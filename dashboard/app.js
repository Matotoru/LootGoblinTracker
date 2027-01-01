/* GTA VI 100% Auto-Tracker — Local Dashboard Application */
(() => {
  'use strict';

  const WS_HOST = window.location.hostname || '127.0.0.1';
  const localDashboard = ['localhost', '127.0.0.1'].includes(WS_HOST);
  const WORLD_PER_CRS = 64; // Matches hd_map_layer.js (1 Leaflet CRS unit = 64 game metres)
  const LAND_WORLD = { xMin: -11344, xMax: 4072, yMin: -9680, yMax: 11216 };
  const MAX_TRAIL_POINTS = 250;
  const CLUSTER_THRESHOLD = 450;
  const CLUSTER_CELL_PX = 68;
  // Permanent infrastructure & repeatable POIs that NEVER hide under "Hide Found"
  const PERMANENT_SUBCATS = new Set([
    'safehouses', 'garages', 'mod-shops', 'pay-n-spray', 'gas-stations', 'fuel-pumps',
    'car-washes', 'chargers', 'bus-stops', 'trains', 'ferries', 'airports', 'helipads',
    'rentals', 'car-dealerships', 'vehicle-spawns', 'gun-stores', 'armor-spawns',
    'clothes', 'footwear', 'hair', 'tattoos', 'electronics',
    'convenience', 'fast-food', 'cafes', 'liquor', 'bars', 'street-food',
    'fishing', 'golf', 'pool', 'races', 'shooting-ranges', 'arcade',
    'drone-races', 'gyms', 'clubs', 'meditations', 'car-meets', 'atms', 'banks',
    'big-banks', 'payday-loans', 'pawn-shops', 'safes',
    'marinas', 'parking-garages', 'cinemas', 'cities-towns', 'fire-stations', 'hospitals',
    'local-landmarks', 'police-stations'
  ]);

  const CATEGORY_COLORS = {
    landmarks: '#00f0ff',
    businesses: '#ff2e93',
    activities: '#ffb703'
  };

  const state = {
    ws: null,
    wsReconnectAttempt: 0,
    wsPingTimer: null,
    wsReconnectTimer: null,

    markers: [],
    thresholds: [],
    catalog: {
      collectibles: [],
      vehicles: [],
      gang_operations: [],
      robberies: [],
      weapons: []
    },
    gangDetails: {},
    liveChecklist: { counts: {}, checklist: null },
    exploredRegions: { visited: [], visitedCount: 0, totalNamed: 52 },
    extendedData: { regions: [], challenges: { categories: [], known: [], of: 80 }, trophies: [], animals: [], sideMissions: [] },
    extendedProgress: { challenges: null, animals: [], sideMissions: [] },
    lastTelemetryAt: 0,
    lastGamePacket: 0,
    soundEnabled: localStorage.getItem('lootgoblin_sound') !== '0',
    audioCtx: null,
    trailEnabled: true,
    routeMode: false,
    routePoints: [],
    routeLayer: null,
    activeWaypoint: null,
    waypointLayer: null,
    customPins: [],
    allSubcatKeys: new Set(),
    lastServerProgress: null,
    progressMap: new Map(), // itemKey -> record
    reviewedCompletion: {bindings:Object.create(null),legacyBindings:Object.create(null),found:new Set(),hashes:new Set()},
    syncingSlot: false,
    slotSyncDirty: false,
    slotManualDirty: false,

    activeCategories: new Set(['landmarks', 'businesses', 'activities']),
    subcatToCatIds: new Map(),
    activeTab: 'collectibles',
    searchQuery: '',
    statusFilter: 'all',
    subcatFilter: 'all',
    renderedRowsLimit: 300,

    followPlayer: false,
    followAnchor: null,
    tilesEnabled: true,
    calibration: null,
    calibrating: false,
    calibPoints: [],
    lastTelemetry: null,
    trail: [], // array of { u, v }

    // Map engine references (Leaflet or Canvas fallback)
    useLeaflet: false,
    map: null,
    tileLayer: null,
    canvasMarkerLayer: null,
    playerMarker: null,
    trailPolyline: null,
    calibLayer: null,

    // Canvas fallback state
    canvas: null,
    ctx: null,
    cam: { x: 0.5, y: 0.5, scale: 1 }
  };

  // --- Utilities ---

  function normalizeHash(h) {
    if (!h) return '';
    let s = String(h).trim().toLowerCase().replace(/^0x/, '');
    if (/^[0-9a-f]{9,16}$/.test(s) && /^0+$/.test(s.slice(0, s.length - 8))) {
      s = s.slice(-8);
    }
    if (/^[0-9a-f]{1,8}$/.test(s)) {
      return s.padStart(8, '0');
    }
    return s;
  }

  const vehicleAliases = new Map();
  const standoutVariantIds = new Set();
  function isStandoutWireIdentity(id) {
    const h=normalizeHash(id);
    return standoutVariantIds.has(h)||vehicleAliases.has(h);
  }
  function progressId(category, id) {
    const hash = normalizeHash(id);
    return category === 'vehicles' ? vehicleAliases.get(hash) || hash : hash;
  }

  function makeItemKey(category, hashOrId) {
    return `${category}:${normalizeHash(hashOrId)}`;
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

  const notices = [];
  function showToast(message) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const visible = [...container.children].find(el => el.dataset.message === message);
    const queued = notices.find(item => item.message === message);
    if (visible) {
      visible.dataset.count = String(Number(visible.dataset.count) + 1);
      visible.textContent = message + ' ×' + visible.dataset.count;
      return;
    }
    if (queued) { queued.count++; return; }
    if (notices.length >= 6) notices.shift();
    notices.push({message, count:1});
    function drain() {
      const limit = window.innerWidth <= 640 ? 1 : 3;
      while (container.childElementCount < limit && notices.length) {
        const el = document.createElement('div');
        el.className = 'toast';
        const item = notices.shift();
        el.dataset.message = item.message;
        el.dataset.count = String(item.count);
        el.textContent = item.message + (item.count > 1 ? ' ×' + item.count : '');
        container.appendChild(el);
        setTimeout(() => { el.remove(); drain(); }, 3200);
      }
    }
    drain();
  }

  async function fetchJsonSafe(url) {
    try {
      // Older releases cached map JSON for a day, including vehicles without class data.
      const res = await fetch(url, { cache: 'no-store', headers: { Accept: 'application/json' } });
      if (!res.ok) return null;
      return await res.json();
    } catch (_err) {
      return null;
    }
  }

  function applyAffineMatrix(matrix, x, y) {
    if (!matrix) return null;
    if (Array.isArray(matrix)) {
      if (matrix.length === 2 && Array.isArray(matrix[0]) && Array.isArray(matrix[1])) {
        const [a, b, tx] = matrix[0];
        const [c, d, ty] = matrix[1];
        return { u: a * x + b * y + tx, v: c * x + d * y + ty };
      }
      if (matrix.length >= 6) {
        const [a, b, tx, c, d, ty] = matrix;
        return { u: a * x + b * y + tx, v: c * x + d * y + ty };
      }
    } else if (typeof matrix === 'object') {
      const a = Number(matrix.a ?? matrix.m00 ?? 0);
      const b = Number(matrix.b ?? matrix.m01 ?? 0);
      const d = Number(matrix.d ?? matrix.m11 ?? 0);
      if ('e' in matrix && 'f' in matrix) {
        return {
          u: a * x + b * y + Number(matrix.e),
          v: Number(matrix.c ?? 0) * x + d * y + Number(matrix.f)
        };
      }
      if ('tx' in matrix && 'ty' in matrix) {
        return {
          u: a * x + b * y + Number(matrix.tx),
          v: Number(matrix.c ?? matrix.m10 ?? 0) * x + d * y + Number(matrix.ty)
        };
      }
    }
    return null;
  }

  function resolveMapPos(telemetry) {
    if (!telemetry) return null;
    if (telemetry.map_pos && Number.isFinite(telemetry.map_pos.u) && Number.isFinite(telemetry.map_pos.v)) {
      return { u: telemetry.map_pos.u, v: telemetry.map_pos.v };
    }
    const pos = telemetry.pos || (Number.isFinite(telemetry.x) && Number.isFinite(telemetry.y) ? { x: telemetry.x, y: telemetry.y } : null);
    if (pos && state.calibration && state.calibration.matrix) {
      return applyAffineMatrix(state.calibration.matrix, pos.x, pos.y);
    }
    if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
      return {
        u: Math.max(0, Math.min(1, (pos.x - LAND_WORLD.xMin) / (LAND_WORLD.xMax - LAND_WORLD.xMin))),
        v: Math.max(0, Math.min(1, (LAND_WORLD.yMax - pos.y) / (LAND_WORLD.yMax - LAND_WORLD.yMin))),
        wx: pos.x,
        wy: pos.y
      };
    }
    return null;
  }

  function worldToLatLng(wx, wy) {
    return [wy / WORLD_PER_CRS, wx / WORLD_PER_CRS];
  }

  function uvToLatLng(u, v) {
    const wx = LAND_WORLD.xMin + u * (LAND_WORLD.xMax - LAND_WORLD.xMin);
    const wy = LAND_WORLD.yMax - v * (LAND_WORLD.yMax - LAND_WORLD.yMin);
    return worldToLatLng(wx, wy);
  }

  function markerDestination(m, latlng) {
    // Match the exact pair used to draw the pin, including normalized edges at zero.
    const world = Number.isFinite(m.wx) && Number.isFinite(m.wy);
    return {
      wx: world ? m.wx : latlng[1] * WORLD_PER_CRS,
      wy: world ? m.wy : latlng[0] * WORLD_PER_CRS,
      wz: !m.isCustomPin && Number.isFinite(m.wz) ? m.wz : null
    };
  }

  function latLngToUv(latlng) {
    const wx = latlng.lng * WORLD_PER_CRS;
    const wy = latlng.lat * WORLD_PER_CRS;
    return {
      u: Math.max(0, Math.min(1, (wx - LAND_WORLD.xMin) / (LAND_WORLD.xMax - LAND_WORLD.xMin))),
      v: Math.max(0, Math.min(1, (LAND_WORLD.yMax - wy) / (LAND_WORLD.yMax - LAND_WORLD.yMin)))
    };
  }

  // --- Map Initialization (Leaflet + Neon Grid + gtadb.org Tiles, or Canvas Fallback) ---

  function initMap() {
    const container = document.getElementById('map');
    if (!container) return;

    if (typeof window.L !== 'undefined') {
      initLeafletMap(container);
    } else {
      initCanvasFallbackMap(container);
    }
  }

  function initLeafletMap(container) {
    state.useLeaflet = true;
    const L = window.L;

    const bounds = [
      worldToLatLng(LAND_WORLD.xMin, LAND_WORLD.yMin),
      worldToLatLng(LAND_WORLD.xMax, LAND_WORLD.yMax)
    ];
    const map = L.map(container, {
      crs: L.CRS.Simple,
      minZoom: -0.5,
      maxZoom: 9,
      zoomSnap: 0.25,
      zoomAnimation: false,
      wheelDebounceTime: 20,
      // Local canvas tiles are painted synchronously. Do not fade the background through them.
      fadeAnimation: false,
      attributionControl: false,
      maxBounds: [
        worldToLatLng(LAND_WORLD.xMin - 4000, LAND_WORLD.yMin - 4000),
        worldToLatLng(LAND_WORLD.xMax + 4000, LAND_WORLD.yMax + 4000)
      ]
    });

    const attachHdLayer = () => {
      if (!window.LeonidaHDMap || state.hdLayerAttached) return;
      state.hdLayerAttached = true;
      state.tileLayer = window.LeonidaHDMap.createLeafletLayer(L, 'map');
      state.tileLayer.addTo(map);
      container.style.background = window.LeonidaHDMap.getOceanColor('map');
    };

    if (window.LeonidaHDMap) {
      attachHdLayer();
    } else {
      window.addEventListener('leonida-hd-map-ready', attachHdLayer, { once: true });
    }

    map.fitBounds(bounds);

    state.routeLayer = L.layerGroup().addTo(map);
    state.waypointLayer = L.layerGroup().addTo(map);
    state.canvasMarkerLayer = createCanvasMarkerLayer(L).addTo(map);
    // Keep tracking visits, routes and the trail when the map is not visible.
    const resumeMap = () => {
      if (mapPaused()) return;
      if (state.pendingMarkers) {
        state.pendingMarkers = false;
        renderMarkers();
      }
      if (state.pendingPlayer && state.lastTelemetry) {
        state.pendingPlayer = false;
        updatePlayerOnMap(state.lastTelemetry);
      }
    };
    document.addEventListener('visibilitychange', resumeMap);
    if (window.ResizeObserver) {
      const observer = new ResizeObserver(entries => {
        const rect = entries[0].contentRect;
        state.mapCollapsed = !rect.width || !rect.height;
        resumeMap();
      });
      observer.observe(map.getContainer());
    }
    state.calibLayer = L.layerGroup().addTo(map);
    state.latestUpdateInfo = null;
    state.lastNotifiedPluginSync = '';
    state.trailPolyline = L.polyline([], {
      className: 'player-trail',
      color: '#00f0ff',
      weight: 2.5,
      opacity: 0.85,
      dashArray: '4 4'
    }).addTo(map);

    map.on('click', (e) => {
      if (state.calibrating) {
        const uv = latLngToUv(e.latlng);
        captureCalibrationPoint(uv.u, uv.v);
        return;
      }
      if (state.canvasMarkerLayer) {
        const hit = state.canvasMarkerLayer.hitTestContainerPoint(e.containerPoint);
        if (hit) {
          state.canvasMarkerLayer.hideTooltip();
          if (hit.type === 'cluster') {
            const nextZoom = Math.min(map.getMaxZoom(), map.getZoom() + 1.5);
            map.setView(hit.latlng, nextZoom, { animate: true });
            return;
          }
          if (hit.type === 'pin') {
            if (state.routeMode) {
              appendRoutePoint({ ...markerDestination(hit.m, hit.latlng), latlng: L.latLng(hit.latlng[0], hit.latlng[1]), label: hit.m.name || 'Stop' });
              return;
            }
            const svgHtml = window.GTA6Icons
              ? window.GTA6Icons.getMarkerSvg(hit.m)
              : `<span style="display:block;width:10px;height:10px;border-radius:50%;background:${CATEGORY_COLORS[hit.m.category] || '#00f0ff'}"></span>`;
            openMarkerPopup(hit.m, hit.latlng, svgHtml);
            return;
          }
        }
      }
      if (state.routeMode) {
        const wx = e.latlng.lng * WORLD_PER_CRS;
        const wy = e.latlng.lat * WORLD_PER_CRS;
        appendRoutePoint({ wx, wy, latlng: e.latlng, label: 'Map Point' });
      }
    });

    map.on('contextmenu', (e) => {
      if (state.calibrating || state.switchingProfile) return;
      L.DomEvent.preventDefault(e);
      const wx = e.latlng.lng * WORLD_PER_CRS;
      const wy = e.latlng.lat * WORLD_PER_CRS;
      const title = window.prompt(window.LootI18n.ui("Custom note pin title:"), window.LootI18n.ui("My Note"));
      if (!title || !title.trim()) return;
      const desc = window.prompt(window.LootI18n.ui("Optional note description:"), '') || '';
      addCustomPin(title.trim(), desc.trim(), wx, wy);
    });

    state.map = map;
  }

  function initCanvasFallbackMap(container) {
    state.useLeaflet = false;
    const canvas = document.createElement('canvas');
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    container.innerHTML = '';
    container.appendChild(canvas);

    state.canvas = canvas;
    state.ctx = canvas.getContext('2d');

    const resize = () => {
      const rect = container.getBoundingClientRect();
      canvas.width = Math.max(1, Math.floor(rect.width));
      canvas.height = Math.max(1, Math.floor(rect.height));
      renderCanvasMap();
    };
    window.addEventListener('resize', resize);
    resize();

    let dragging = false;
    let dragStart = null;
    let moved = false;

    canvas.addEventListener('mousedown', (e) => {
      dragging = true;
      moved = false;
      dragStart = { x: e.clientX, y: e.clientY, camX: state.cam.x, camY: state.cam.y };
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging || !dragStart) return;
      const dx = e.clientX - dragStart.x;
      const dy = e.clientY - dragStart.y;
      if (Math.hypot(dx, dy) > 4) moved = true;
      const minDim = Math.min(canvas.width, canvas.height) * state.cam.scale;
      state.cam.x = dragStart.camX - dx / Math.max(1, minDim);
      state.cam.y = dragStart.camY - dy / Math.max(1, minDim);
      renderCanvasMap();
    });
    window.addEventListener('mouseup', () => {
      dragging = false;
      dragStart = null;
    });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 0.87;
      state.cam.scale = Math.max(0.5, Math.min(12, state.cam.scale * factor));
      renderCanvasMap();
    }, { passive: false });

    canvas.addEventListener('click', (e) => {
      if (moved || !state.calibrating) return;
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const minDim = Math.min(canvas.width, canvas.height) * state.cam.scale;
      const u = (px - canvas.width / 2) / minDim + state.cam.x;
      const v = (py - canvas.height / 2) / minDim + state.cam.y;
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
        captureCalibrationPoint(u, v);
      }
    });
  }

  function renderCanvasMap() {
    if (state.useLeaflet || !state.canvas || !state.ctx) return;
    const ctx = state.ctx;
    const w = state.canvas.width;
    const h = state.canvas.height;
    const minDim = Math.min(w, h) * state.cam.scale;

    const toScreen = (u, v) => ({
      x: (u - state.cam.x) * minDim + w / 2,
      y: (v - state.cam.y) * minDim + h / 2
    });

    ctx.fillStyle = '#070911';
    ctx.fillRect(0, 0, w, h);

    // Tactical grid
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.1)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const p1 = toScreen(t, 0);
      const p2 = toScreen(t, 1);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();

      const q1 = toScreen(0, t);
      const q2 = toScreen(1, t);
      ctx.beginPath();
      ctx.moveTo(q1.x, q1.y);
      ctx.lineTo(q2.x, q2.y);
      ctx.stroke();
    }

    // Filtered markers
    for (const m of getFilteredMarkers()) {
      const p = toScreen(m.x, m.y);
      ctx.fillStyle = CATEGORY_COLORS[m.category] || '#00f0ff';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Breadcrumb trail
    if (state.trail.length > 1) {
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      state.trail.forEach((pt, idx) => {
        const p = toScreen(pt.u, pt.v);
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
    }

    // Calibration points
    state.calibPoints.forEach((pt, i) => {
      const p = toScreen(pt.map.u, pt.map.v);
      ctx.fillStyle = '#ff2e93';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), p.x, p.y);
    });

    // Player arrow
    const mapPos = resolveMapPos(state.lastTelemetry);
    if (mapPos) {
      const p = toScreen(mapPos.u, mapPos.v);
      const rad = Number(state.lastTelemetry?.heading_rad || 0);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(rad);
      ctx.fillStyle = '#ff2e93';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, -11);
      ctx.lineTo(8, 9);
      ctx.lineTo(0, 4);
      ctx.lineTo(-8, 9);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  // --- Markers Rendering ---

  function getPinCatalogCategory(m) {
    if (m.catId === 'cards') return 'collectibles';
    if (m.catId === 'hunting' && m.gameHash) return 'animals';
    if (m.subcatKey === 'operations') return 'gang_operations';
    if (['stunt-jumps', 'under-bridges', 'knife-flights', 'base-jumps'].includes(m.subcatKey)) return 'stunts';
    if (m.subcatKey === 'meditations') return 'meditations';
    if (['doubloons', 'watches', 'wyman', 'street-art', 'book-swaps', 'style-magazines', 'reading'].includes(m.subcatKey)) {
      return 'collectibles';
    }
    return m.category || 'landmarks';
  }

  function jumpToMapMarker(m, zoomFloor = 3.25) {
    if (!m) return;
    const ws = document.getElementById('workspace');
    if (ws && ws.getAttribute('data-view') === 'catalog') {
      ws.setAttribute('data-view', 'split');
      document.querySelectorAll('.view-switcher button[data-view]').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-view') === 'split');
      });
      if (state.map) state.map.invalidateSize(false);
    }
    const sk = m.subcatKey || m.catId;
    if (!m.albumPin && sk && state.activeSubcats && !state.activeSubcats.has(sk)) {
      state.activeSubcats.add(sk);
      saveFilters(true);
      if (typeof state.refreshSidebarCounts === 'function') state.refreshSidebarCounts();
    }
    if (state.map) {
      const targetLatLng = Number.isFinite(m.wx) && Number.isFinite(m.wy)
        ? worldToLatLng(m.wx, m.wy)
        : uvToLatLng(m.x, m.y);
      const nextZoom = Math.max(state.map.getZoom(), zoomFloor);
      state.map.setView(targetLatLng, nextZoom, { animate: false });
      renderMarkers();
      const svgHtml = window.GTA6Icons ? window.GTA6Icons.getMarkerSvg(m) : '';
      openMarkerPopup(m, targetLatLng, svgHtml);
    } else {
      renderMarkers();
    }
  }

  function isReviewedPin(m) {
    return typeof m?.id === 'string' && Object.hasOwn(state.reviewedCompletion.bindings,m.id);
  }
  function applyReviewedCompletion(snapshot) {
    const raw = snapshot?.bindings;
    if (!raw || typeof raw!=='object' || Array.isArray(raw)) {
      state.reviewedCompletion.found.clear();
      return;
    }
    const bindings=Object.create(null), legacyBindings=Object.create(null), hashes=new Set();
    for (const [id,hash] of Object.entries(raw)) {
      if (typeof hash!=='string' || (hash!=='' && !/^[0-9a-f]{8}$/.test(hash))) continue;
      bindings[id]=hash;
      if(hash)hashes.add(hash);
      if(typeof snapshot.legacyBindings?.[id]==='string')legacyBindings[id]=snapshot.legacyBindings[id];
    }
    const found=new Set((Array.isArray(snapshot.found)?snapshot.found:[]).filter(id=>Object.hasOwn(bindings,id)));
    state.reviewedCompletion={bindings,legacyBindings,hashes,found};
    for(const m of state.markers)if(isReviewedPin(m))m.gameHash=bindings[m.id];
  }
  function applyReviewedChanges(changes) {
    if (!changes || typeof changes!=='object' || Array.isArray(changes)) return false;
    let changed=false;
    for(const [id,value] of Object.entries(changes)) {
      if(!Object.hasOwn(state.reviewedCompletion.bindings,id)||typeof value!=='boolean')continue;
      const found=state.reviewedCompletion.found;
      if(found.has(id)===value)continue;
      if(value)found.add(id);else found.delete(id);
      changed=true;
    }
    return changed;
  }
  function isEncounter(m) { return m.catId === 'encounters' || m.subcatKey === 'encounters' || m.category === 'encounters'; }
  const encounterStatusKeys = ['encounter_not_found','encounter_started','encounter_completed'];
  const validEncounterStatus = value => Number.isInteger(value) && value >= 0 && value <= 2;
  function directEncounterRecord(pin, slot=state.slotId || null, sync=state.gameSync) {
    if (!isEncounter(pin)) return null;
    const id = normalizeHash(pin.id), key = window.VodkaDB.encounterManualKey(id,slot,sync);
    const record = state.progressMap.get(key) ??
      state.progressMap.get(makeItemKey(pin.category || 'missions',id)) ??
      state.progressMap.get(makeItemKey('encounters',id));
    // Legacy manual checkmarks mean completed; an old auto proximity record or
    // family-wide counter cannot even establish the middle state.
    if (record?.source !== 'manual' || (record.slotId || null) !== (sync ? slot : 'offline')) return null;
    if (Object.hasOwn(record,'encounterStatus') &&
        (!validEncounterStatus(record.encounterStatus) || record.collected !== (record.encounterStatus === 2))) return null;
    return record;
  }
  function encounterGroup(pin) { return encounterGroupsByPin.get(normalizeHash(pin.id)); }
  function encounterMembers(pin) { return encounterGroup(pin)?.pins || [pin]; }
  function recordEncounterStatus(record) { return record.encounterStatus ?? (record.collected === true ? 2 : 0); }
  function encounterRecord(pin,slot=state.slotId || null,sync=state.gameSync) {
    // Migrate old individual alternatives conservatively without conflating
    // a missing mark with an explicit negative correction.
    let best=null;
    for(const member of encounterMembers(pin)){
      const row=directEncounterRecord(member,slot,sync);
      if(row&&(!best||recordEncounterStatus(row)>recordEncounterStatus(best)))best=row;
    }
    return best;
  }
  function encounterStatus(pin) {
    const record = encounterRecord(pin);
    if(record)return recordEncounterStatus(record);
    const group=encounterGroup(pin), auto=group&&encounterAutoStates[group.id];
    return state.gameSync&&group?.auto&&(auto===1||auto===2)?auto:0;
  }
  function isMarkerFound(m) {
    if (isEncounter(m)) return encounterStatus(m) === 2;
    const mCat = m.category || 'landmarks';
    const mk = makeItemKey(mCat, normalizeHash(m.id || m.name));
    if (isReviewedPin(m)) {
      const manual=record=>record?.source==='manual'||record?.source==='import';
      const card=String(m.subcatKey||'').startsWith('cardset:');
      const record=state.progressMap.get(mk);
      if(manual(record))return !!record.collected;
      // Native places use category 'cards'; gallery/extra pins and old
      // imports also use 'collectibles'. Both are explicit manual namespaces,
      // never automatic aliases. A stable physical correction precedes either
      // legacy title record, and a candidate has no verified variant binding.
      if(card&&mCat!=='collectibles') {
        const physical=state.progressMap.get(makeItemKey('collectibles',m.id));
        if(manual(physical))return !!physical.collected;
      }
      const hash=state.reviewedCompletion.bindings[m.id];
      const watch=String(m.subcatKey||'')==='watches'&&state.reviewedCompletion.legacyBindings[m.id]===hash;
      if(hash&&(card||watch)) {
        const legacy=[...new Set(card?[mCat,'collectibles','cards']:[mCat,'collectibles'])]
          .map(cat=>state.progressMap.get(makeItemKey(cat,hash))).filter(manual)
          .sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0))[0];
        if(legacy)return !!legacy.collected;
      }
      return !!state.gameSync && state.reviewedCompletion.found.has(m.id);
    }
    if (m.catId === 'standouts' && m.gameHash) return isStandoutAcquired(m.gameHash);
    if (mCat === 'collectibles' && m.gameHash) {
      const byId = state.progressMap.get(makeItemKey(mCat,normalizeHash(m.gameHash)));
      if (byId) return !!byId.collected;
    }
    if (state.progressMap.get(mk)?.source === 'manual') return state.progressMap.get(mk).collected;
    if (state.progressMap.get(mk)?.collected) return true;
    if (m.gameHash) {
      const gh = normalizeHash(m.gameHash);
      if (gh) {
        if (state.progressMap.get(makeItemKey(mCat, gh))?.collected) return true;
        const catCat = getPinCatalogCategory(m);
        if (catCat !== mCat && state.progressMap.get(makeItemKey(catCat, gh))?.collected) return true;
      }
    }
    return false;
  }

  // MapGenie label positions from SuperReshui/LeonidaInteractiveMap, not boundaries.
  const zoneCenters = new Map([
    ["Abismo Key", [-4428.18, -7262.69]],
    ["Ambrosia", [-2765.86, 3923.27]],
    ["Bel Point", [-8488.52, -129.28]],
    ["Belville", [-847.82, 2870.21]],
    ["Bobcat Key", [-6205.63, -2111.89]],
    ["Bonanza", [-4131.45, 8393.93]],
    ["Buckskin Swamp", [-3844.42, 1256.67]],
    ["Capri", [-6848.28, 393.41]],
    ["Corsair Key", [-930.76, -4093.4]],
    ["Crude Islands", [-8417.3, 2281.31]],
    ["Draper Island", [-7441.76, 4984.44]],
    ["East Lummox County", [-1538.61, 7665.98]],
    ["Emerald Springs", [-4266.92, 2589.15]],
    ["Featherstone Islands", [-5518.36, 8079.0]],
    ["Frampton Islands", [-1529.34, 8257.75]],
    ["Frogswater", [-4508.68, 4210.48]],
    ["Gellhorn", [-5879.66, 2147.41]],
    ["Grassrivers", [-4323.32, -2560.37]],
    ["Grayson", [-5493.66, 6844.26]],
    ["Hamlet", [-2752.17, -3247.74]],
    ["Hyde Island", [-2442.31, 8923.46]],
    ["Kalaga", [-3704.89, 6445.57]],
    ["Key Lento", [-2505.84, -6085.85]],
    ["Little Hardin Island", [558.42, 6120.29]],
    ["Manifest Canyon", [-5357.93, 5172.48]],
    ["Maroon Key", [-4374.08, -6735.62]],
    ["Mile Zero Air Station", [-6906.32, -6685.86]],
    ["Millport", [-1208.92, 6470.21]],
    ["Moreau", [-3395.92, 7898.17]],
    ["North Kelly County", [-3688.43, 5447.65]],
    ["North Leonard County", [-2092.0, 5711.17]],
    ["North Mariana County", [-4664.35, -850.24]],
    ["Permit Keys", [-5721.25, -6180.18]],
    ["Port Gellhorn", [-6620.98, 3915.34]],
    ["Richard Barebone National Park", [-243.03, 5629.25]],
    ["Riquezas Keys", [-7963.66, -5865.27]],
    ["Saint Attaway Islands", [-3190.1, 8566.92]],
    ["Sandbars", [-9036.99, 2947.01]],
    ["Shoeless Keys", [-2109.29, -4618.08]],
    ["South Kelly County", [-5580.38, 829.08]],
    ["South Leonard County", [-2011.79, 2193.81]],
    ["South Vice-Dale County", [-2121.58, -2706.86]],
    ["Southwest Lummox County", [-5481.54, 6199.3]],
    ["Southwind", [-6237.01, -6390.08]],
    ["VCIA", [-2599.64, -680.86]],
    ["Vice Beach", [1279.08, 1167.67]],
    ["Vice City", [-980.56, 566.46]],
    ["Waning Sands", [-140.83, 4523.87]],
    ["Watson Bay", [-4672.28, -3272.81]],
    ["West Vice-Dale County", [-4222.06, 140.61]],
    ["Wild Hog Point", [-7500.05, 3215.47]],
    ["Zephyr Islands", [-7204.16, 5815.31]]
  ]);
  const zoneCache = new WeakMap();
  function zoneOf(pin) {
    if (!pin) return '';
    if (zoneCache.has(pin)) return zoneCache.get(pin);
    let zone = zoneCenters.has(pin.region) ? pin.region : '';
    if (!zone && Number.isFinite(pin.wx) && Number.isFinite(pin.wy)) {
      let best = Infinity;
      for (const [name,[x,y]] of zoneCenters) {
        const distance = (pin.wx-x)**2 + (pin.wy-y)**2;
        if (distance < best) { zone = name; best = distance; }
      }
    }
    zoneCache.set(pin,zone);
    return zone;
  }
  function inZone(pin) { return !state.zone || zoneOf(pin) === state.zone; }
  function localCatalog(tab) {
    const rows = getExtendedTabItems(tab) || state.catalog[tab] || [];
    if (!state.zone || ['story','challenges','trophies'].includes(tab)) return rows;
    return rows.flatMap(row => {
      const pins = row.locations?.length ? row.locations : [row.markerRef || row];
      const pin = pins.find(inZone);
      if (!pin) return [];
      return pin === row || pin === row.markerRef ? [row] :
        [{...row,markerRef:pin,wx:pin.wx,wy:pin.wy,wz:pin.wz}];
    });
  }
  function setupZoneFilter() {
    const select = document.getElementById('zone-filter');
    select.replaceChildren();
    const lang = window.LootI18n.getLang();
    const [label,all,hint] = ({
      zh:['区域','全部区域','区域边界为估算值。按区域筛选时仅显示有坐标的条目。'],
      it:['Regione','Tutte le regioni','Confini approssimativi. Solo elementi con coordinate nel catalogo.'],
      ru:['Регион','Все регионы','Границы приблизительные. В каталоге только объекты с координатами.']
    })[lang] || ['Region','All regions','Estimated boundaries for unlabelled pins. Only located entries in filtered categories.'].map(window.LootI18n.ui);
    for (const [part,title] of [['in','Zoom in'],['out','Zoom out']]) {
      const zoom = document.querySelector('.leaflet-control-zoom-'+part);
      if (zoom) { zoom.title = window.LootI18n.ui(title); zoom.setAttribute('aria-label',zoom.title); }
    }
    select.labels[0].textContent = label;
    select.add(new Option(all,''));
    for (const name of zoneCenters.keys()) select.add(new Option(name,name));
    document.getElementById('zone-note').textContent = hint;
    select.value = state.zone || '';
    select.onchange = () => {
      state.zone = select.value;
      document.getElementById('zone-note').hidden = !state.zone;
      document.getElementById('map-global-search').value = '';
      document.getElementById('map-global-search').dispatchEvent(new Event('input'));
      state.map?.closePopup();
      if (state.zone && state.map) {
        state.followPlayer = false;
        syncMapButtons();
        state.map.setView(worldToLatLng(...zoneCenters.get(state.zone)),3.25,{animate:false});
      }
      state.refreshSidebarCounts?.();
      renderMarkers();
      updateCatalogSubcatDropdown();
      updateTabCounts();
      renderCatalogTable(true);
      saveFilters();
    };
  }

  function getFilteredMarkers() {
    if (state.activeSubcats?.size === 0) return [];
    const base = state.markers.filter((m) => {
      if (!inZone(m)) return false;
      const subKey = m.subcatKey || m.catId;
      if (state.activeSubcats) {
        if (!state.activeSubcats.has(subKey)) return false;
      } else if (!state.activeCategories.has(m.category)) {
        return false;
      }
      return !shouldHideFoundMarker(m);
    });
    return state.customPins.length ? [...base, ...state.customPins.filter(inZone)] : base;
  }

  function classifyLiveSlotKind(label) {
    const s = String(label || '').toLowerCase();
    if (s.includes('safe')) return 'safe';
    if (s.includes('watch')) return 'watch';
    if (s.includes('weapon') || s.includes('variant')) return 'weapon';
    if (s.includes('vehicle') || s.includes('truck')) return 'vehicle';
    return 'other';
  }

  function iconKeyForValuableKind(kind) {
    if (kind === 'weapon') return 'unique_weapon';
    if (kind === 'watch') return 'watch';
    if (kind === 'vehicle') return 'standout_car';
    if (kind === 'safe') return 'safe';
    return 'loot_box';
  }

  function computeOperationKeyValuables(opMarker) {
    if (!opMarker || !Number.isFinite(opMarker.wx) || !Number.isFinite(opMarker.wy)) return [];
    const results = [];
    const safesCoords = [];
    for (const p of state.markers) {
      if (!p || p === opMarker || !Number.isFinite(p.wx) || !Number.isFinite(p.wy)) continue;
      const dx = p.wx - opMarker.wx;
      const dy = p.wy - opMarker.wy;
      if (Math.abs(dx) > 60 || Math.abs(dy) > 60) continue;
      const d = Math.hypot(dx, dy);
      if (d > 60) continue;
      const sub = p.subcatKey || p.catId;
      let kind = null;
      let typeLabel = '';
      if (sub === 'unique-weapons') {
        kind = 'weapon';
        typeLabel = 'Custom weapon';
      } else if (sub === 'watches') {
        kind = 'watch';
        typeLabel = 'Luxury Watch';
      } else if (sub === 'standouts') {
        kind = 'vehicle';
        typeLabel = 'Custom vehicle';
      } else if (sub === 'safes') {
        if (safesCoords.some((s) => Math.hypot(s.wx - p.wx, s.wy - p.wy) < 5)) continue;
        safesCoords.push({ wx: p.wx, wy: p.wy });
        kind = 'safe';
        typeLabel = 'Safe';
      }
      if (!kind) continue;
      results.push({
        kind,
        iconKey: iconKeyForValuableKind(kind),
        typeLabel,
        pin: p,
        dist: d
      });
    }
    const rank = { weapon: 0, watch: 1, vehicle: 2, safe: 3 };
    results.sort((a, b) => (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9) || a.dist - b.dist);
    return results;
  }

  function getHybridOperationValuables(opMarker) {
    const mapVals = computeOperationKeyValuables(opMarker);
    const opHash = opMarker && opMarker.gameHash ? normalizeHash(opMarker.gameHash) : '';
    const liveOp = opHash && state.gangDetails ? state.gangDetails[opHash] || null : null;
    const liveSlots = liveOp && Array.isArray(liveOp.items)
      ? liveOp.items.map((sl) => ({ ...sl, kind: classifyLiveSlotKind(sl.item), matched: false }))
      : [];

    const entries = mapVals.map((mv) => {
      const slot = liveSlots.find((s) => !s.matched && s.kind === mv.kind) || null;
      if (slot) slot.matched = true;
      const rawName = mv.pin.name || mv.typeLabel;
      const name = /^safes?$/i.test(rawName.trim()) && slot && slot.item ? slot.item : rawName;
      const taken = isMarkerFound(mv.pin) || Boolean(slot && slot.taken) || Boolean(liveOp && liveOp.cleared);
      return {
        kind: mv.kind,
        iconKey: mv.iconKey,
        typeLabel: mv.typeLabel,
        name,
        pin: mv.pin,
        taken,
        liveMatched: Boolean(slot)
      };
    });

    for (const s of liveSlots) {
      if (s.matched) continue;
      entries.push({
        kind: s.kind,
        iconKey: iconKeyForValuableKind(s.kind),
        typeLabel: s.item || 'Key Valuable',
        name: s.item || 'Key Valuable',
        pin: null,
        taken: Boolean(s.taken) || Boolean(liveOp && liveOp.cleared),
        liveMatched: true
      });
    }

    const doneCount = entries.filter((e) => e.taken).length;
    return { entries, liveOp, doneCount, totalCount: entries.length };
  }

  function openMarkerPopup(m, latlng, svgHtml) {
    if (!state.map || !window.L) return;
    const L = window.L;
    const isFound = isMarkerFound(m);
    const localizeCardText = value => !m.isCustomPin && window.LootI18n?.getLang() === 'pt' ? window.LootI18n.ui(String(value ?? '')) : String(value ?? '');
    const popupEl = document.createElement('div');
    popupEl.className = 'gta6-popup-card gta6-rich-card';
    const subText = m.subtitle ? `<div class="gta6-popup-subtitle">${escapeHtml(localizeCardText(m.subtitle))}</div>` : '';
    const descText = m.desc ? `<p class="gta6-popup-desc">${escapeHtml(localizeCardText(m.desc))}</p>` : '';
    const coordsStr = Number.isFinite(m.wx) ? `${Math.round(m.wx)}, ${Math.round(m.wy)}` : `${m.x.toFixed(3)}, ${m.y.toFixed(3)}`;
    const zStr = Number.isFinite(m.wz) ? `${Math.round(m.wz)}m` : '—';
    const hashRow = m.gameHash ? `<div class="gta6-meta-row"><span>Hash</span><strong>${escapeHtml(m.gameHash)}</strong></div>` : '';

    const bannerContent = m.screenshotUrl
      ? `<img class="gta6-card-shot" src="${escapeHtml(m.screenshotUrl)}" alt="${escapeHtml(m.name)}" loading="lazy" onerror="this.style.display='none'" /><div class="gta6-card-banner-icon">${svgHtml}</div>`
      : `<div class="gta6-card-banner-icon">${svgHtml}</div>`;

    popupEl.innerHTML =
      `<div class="gta6-card-banner${m.screenshotUrl ? ' has-shot' : ''}">` +
      `  ${bannerContent}` +
      `  <span class="gta6-card-banner-tag">${escapeHtml(localizeCardText(m.sectionTitle || m.category))}</span>` +
      `</div>` +
      `<div class="gta6-card-body">` +
      `  <div class="gta6-popup-title">${escapeHtml(m.isCustomPin ? m.name : window.LootI18n.pinLabel(m.name))}</div>` +
      `  <div class="gta6-popup-catrow"><span class="gta6-mini-icon">${svgHtml}</span><span>${escapeHtml(localizeCardText(m.catName || m.category))}</span></div>` +
      `  ${subText}${descText}` +
      `  <div class="gta6-meta-table">` +
      `    <div class="gta6-meta-row"><span>${escapeHtml(window.LootI18n.ui('Coords'))}</span><strong>${escapeHtml(coordsStr)}</strong></div>` +
      `    <div class="gta6-meta-row"><span>${escapeHtml(window.LootI18n.ui('Elevation'))}</span><strong>${escapeHtml(zStr)}</strong></div>` +
      `    ${hashRow}` +
      `  </div>` +
      `  <div class="gta6-kv-host"></div>` +
      (isEncounter(m) ? `<label class="gta6-encounter-status" data-status="${encounterStatus(m)}">
        <span data-i18n="encounter_status">${escapeHtml(window.LootI18n.t('encounter_status'))}</span>
        <select class="gta6-encounter-status-select" aria-label="${escapeHtml(window.LootI18n.t('encounter_status'))}">
        ${encounterStatusKeys.map((key,i)=>`<option value="${i}" data-i18n="${key}"${i===encounterStatus(m)?' selected':''}>${escapeHtml(window.LootI18n.t(key))}</option>`).join('')}
        </select>
        ${encounterGroup(m) ? `<strong class="gta6-encounter-group">${escapeHtml(encounterGroup(m).name)} · ${encounterGroup(m).pins.length} ${escapeHtml(window.LootI18n.t('encounter_alternatives'))}</strong><small data-i18n="encounter_group_hint">${escapeHtml(window.LootI18n.t('encounter_group_hint'))}</small>` : `<small data-i18n="encounter_manual_hint">${escapeHtml(window.LootI18n.t('encounter_manual_hint'))}</small>`}

      </label>` : '') +
      `  <div class="gta6-card-actions">` +
      `    <button type="button" class="gta6-found-btn${isFound ? ' is-found' : ''}">${isFound ? window.LootI18n.ui("☑ Found") : window.LootI18n.ui("☐ Found")}</button>` +
      `    <button type="button" class="gta6-wp-btn" title="${window.LootI18n.ui("Set in-game GPS Waypoint")}">${window.LootI18n.ui("📍 Waypoint")}</button>` +
      `    ${m.isCustomPin ? window.LootI18n.ui("<button type=\"button\" class=\"gta6-del-note-btn\" title=\"Delete custom note pin\">🗑</button>") : ''}` +
      `    <button type="button" class="gta6-copy-btn" title="${window.LootI18n.ui("Copy coordinates")}">⌖</button>` +
      `  </div>` +
      `</div>`;

    const shot = popupEl.querySelector('.gta6-card-shot');
    if (shot && Array.isArray(m.screenshotUrls) && m.screenshotUrls.length > 1) {
      let current = 0;
      const next = document.createElement('button');
      next.type = 'button';
      next.className = 'gta6-card-next-photo';
      next.setAttribute('aria-label', window.LootI18n?.getLang() === 'ru' ? 'Следующее фото' :
        window.LootI18n?.getLang() === 'it' ? 'Foto successiva' : window.LootI18n.ui('Next photo'));
      const update = () => { next.textContent = (current + 1) + ' / ' + m.screenshotUrls.length + '  ›'; };
      next.onclick = event => {
        event.stopPropagation();
        current = (current + 1) % m.screenshotUrls.length;
        shot.style.display = '';
        shot.src = m.screenshotUrls[current];
        update();
      };
      update();
      shot.parentElement.append(next);
    }
    const kvHost = popupEl.querySelector('.gta6-kv-host');
    const renderKvHost = () => {
      if (!kvHost) return;
      if (m.subcatKey !== 'operations') {
        kvHost.innerHTML = '';
        return;
      }
      const { entries, liveOp, doneCount, totalCount } = getHybridOperationValuables(m);
      if (totalCount === 0 && !liveOp) {
        kvHost.innerHTML = '';
        return;
      }

      const statusText = liveOp && liveOp.cleared
        ? 'CLEARED'
        : (totalCount > 0 ? `${doneCount}/${totalCount}` : (liveOp.state || 'ACTIVE'));
      const iconChipsHtml = entries.map((e) => {
        const iconSvg = window.GTA6Icons ? window.GTA6Icons.getIconSvg(e.iconKey) : '';
        return `<span class="gta6-kv-icon-chip${e.taken ? ' is-taken' : ''}" title="${escapeHtml(e.name)}">${iconSvg}</span>`;
      }).join('');

      kvHost.innerHTML =
        `<div class="gta6-kv-block">` +
        `  <div class="gta6-kv-header">` +
        `    <div class="gta6-kv-title-wrap">` +
        `      <span class="gta6-kv-title">KEY VALUABLES</span>` +
        `      <span class="gta6-kv-status${(liveOp && liveOp.cleared) || (totalCount > 0 && doneCount === totalCount) ? ' is-done' : ''}">${escapeHtml(statusText)}</span>` +
        `    </div>` +
        `    <div class="gta6-kv-icons">${iconChipsHtml}</div>` +
        `  </div>` +
        `  <div class="gta6-kv-list"></div>` +
        `</div>`;

      const listEl = kvHost.querySelector('.gta6-kv-list');
      if (!listEl) return;
      for (const item of entries) {
        const row = document.createElement('div');
        row.className = `gta6-kv-row${item.taken ? ' is-taken' : ''}`;

        const checkBtn = document.createElement('button');
        checkBtn.type = 'button';
        checkBtn.className = `gta6-kv-check${item.taken ? ' is-taken' : ''}`;
        checkBtn.textContent = item.taken ? '☑' : '☐';
        checkBtn.disabled = !item.pin;
        checkBtn.title = item.pin ? window.LootI18n.ui("Toggle collected") : window.LootI18n.ui("Synced from save file");
        if (item.pin) {
          checkBtn.addEventListener('click', async (ev) => {
            ev.stopPropagation();
            if (progressEditsBlocked()) return;
            const pin = item.pin;
            const nowFound = !isMarkerFound(pin);
            const cat = pin.category || 'collectibles';
            checkBtn.disabled = true;
            const pending = [toggleItemProgress({ category: cat, hash: normalizeHash(pin.id || pin.name), name: pin.name }, nowFound, 'manual', null)];
            if (pin.gameHash && !isReviewedPin(pin)) {
              const gh = normalizeHash(pin.gameHash);
              if (gh) pending.push(toggleItemProgress({ category: cat, hash: gh, name: pin.name }, nowFound, 'manual', null));
            }
            const applied = (await Promise.all(pending)).some(Boolean);
            checkBtn.disabled = false;
            if (!applied || !checkBtn.isConnected) return;
            if (typeof state.refreshSidebarCounts === 'function') state.refreshSidebarCounts();
            renderMarkers();
            renderKvHost();
          });
        }

        const iconSpan = document.createElement('span');
        iconSpan.className = 'gta6-kv-row-icon';
        iconSpan.innerHTML = window.GTA6Icons ? window.GTA6Icons.getIconSvg(item.iconKey) : '';

        const linkBtn = document.createElement('button');
        linkBtn.type = 'button';
        linkBtn.className = 'gta6-kv-link';
        linkBtn.textContent = item.name;
        if (item.pin) {
          linkBtn.title = window.LootI18n.ui("Show item on map");
          linkBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            jumpToMapMarker(item.pin, 3.5);
          });
        } else {
          linkBtn.disabled = true;
        }

        row.append(checkBtn, iconSpan, linkBtn);
        listEl.appendChild(row);
      }
    };
    renderKvHost();

    if (visitRadii.has(m.subcatKey)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'preset-btn gta6-visit-btn';
      button.title = window.LootI18n.t('visit_hint');
      button.dataset.visitKey = visitKey(m);
      refreshVisitButton(m, button);
      button.addEventListener('click', () => {
        if (progressEditsBlocked() || button.dataset.visitKey !== visitKey(m)) return;
        void saveVisit(m, !isVisited(m), 'manual');
      });
      popupEl.querySelector('.gta6-meta-table').appendChild(button);
    }

    const foundBtn = popupEl.querySelector('.gta6-found-btn');
    if (m.guideOnly || isEncounter(m)) foundBtn?.remove();
    else if (foundBtn) {
      foundBtn.addEventListener('click', async () => {
        if (progressEditsBlocked()) return;
        const nowFound = !isMarkerFound(m);
        const cat = m.category || 'landmarks';
        const pending = [];
        foundBtn.disabled = true;
        if (!m.albumPin && (m.catId !== 'standouts' || !m.gameHash)) {
          pending.push(toggleItemProgress({ category: cat, hash: normalizeHash(m.id || m.name), name: m.name }, nowFound, 'manual', null));
        }
        if (m.gameHash && !isReviewedPin(m)) {
          const gh = normalizeHash(m.gameHash);
          if (gh) pending.push(toggleItemProgress({ category: cat, hash: gh, name: m.name }, nowFound, 'manual', null));
        }
        const applied = (await Promise.all(pending)).some(Boolean);
        foundBtn.disabled = false;
        if (!applied || !foundBtn.isConnected) return;
        foundBtn.classList.toggle('is-found', nowFound);
        foundBtn.textContent = nowFound ? window.LootI18n.ui("☑ Found") : window.LootI18n.ui("☐ Found");
        if (typeof state.refreshSidebarCounts === 'function') state.refreshSidebarCounts();
        if (nowFound && shouldHideFoundMarker(m)) {
          state.map.closePopup();
        }
        renderMarkers();
      });
    }
    const eventSelect = popupEl.querySelector('.gta6-encounter-status-select');
    if (eventSelect) eventSelect.addEventListener('change', async () => {
      const next = Number(eventSelect.value);
      eventSelect.disabled = true;
      try { await changeEncounterStatus(m,next); }
      finally {
        eventSelect.disabled = false;
        eventSelect.value = String(encounterStatus(m));
        eventSelect.closest('.gta6-encounter-status').dataset.status = eventSelect.value;
      }
    });
    const wpBtn = popupEl.querySelector('.gta6-wp-btn');
    if (wpBtn && !localDashboard) wpBtn.remove();
    if (wpBtn && localDashboard) {
      updatePopupGps(wpBtn);
      wpBtn.addEventListener('click', () => {
        const { wx, wy, wz } = markerDestination(m, latlng);
        if (navigation.mode === 'sending') return;
        if (['active', 'waiting'].includes(navigation.mode)) pauseRoute();
        setGameWaypoint(wx, wy, wz, m.name || 'Waypoint');
      });
    }
    const delNoteBtn = popupEl.querySelector('.gta6-del-note-btn');
    if (delNoteBtn && m.isCustomPin) {
      delNoteBtn.addEventListener('click', () => {
        removeCustomPin(m.id);
        state.map?.closePopup();
      });
    }
    const copyBtn = popupEl.querySelector('.gta6-copy-btn');
    if (copyBtn) {
      copyBtn.addEventListener('click', () => {
        navigator.clipboard?.writeText(coordsStr).catch(() => {});
        showToast(`${window.LootI18n.ui("Copied coords: ")}${coordsStr}`);
      });
    }

    const popup = L.popup({
      className: 'gta6-dark-popup',
      maxWidth: 310,
      minWidth: 270,
      autoPan: false,
      offset: [0, -12]
    })
      .setLatLng(latlng)
      .setContent(popupEl);
    popup.openOn(state.map);
    state.pinPopup = {pin:m,popup};
    popup.once('remove',()=>{ if (state.pinPopup?.popup===popup) state.pinPopup=null; });

    // Auto-center map smoothly on the marker + popup card so edge pins never clip or reopen/close
    const zoom = state.map.getZoom();
    const pt = state.map.project(latlng, zoom);
    const offsetY = Math.min(160, Math.round(state.map.getSize().y * 0.2));
    const targetLatLng = state.map.unproject(L.point(pt.x, pt.y - offsetY), zoom);
    state.map.panTo(targetLatLng, { animate: true, duration: 0.3 });
  }

  function createSpriteAtlas(onReadyCallback) {
    const cache = new Map(); // kind -> { normal, found, ready }
    const ICON_SIZE = 24;
    const CANVAS_PX = 56; // 2x Retina (24*2 + padding for baked drop-shadow)
    const DRAW_OFFSET = 4;
    const DRAW_SIZE = 48;
    let rafPending = false;

    const scheduleReady = () => {
      if (rafPending || typeof onReadyCallback !== 'function') return;
      rafPending = true;
      requestAnimationFrame(() => {
        rafPending = false;
        onReadyCallback();
      });
    };

    const loadKind = (kind) => {
      if (cache.has(kind)) return cache.get(kind);
      const entry = { normal: null, found: null, ready: false };
      cache.set(kind, entry);
      const svg = window.GTA6Icons ? window.GTA6Icons.getIconSvg(kind) : '';
      if (!svg) return entry;

      const img = new Image();
      img.onload = () => {
        const norm = document.createElement('canvas');
        norm.width = CANVAS_PX;
        norm.height = CANVAS_PX;
        const nctx = norm.getContext('2d');
        if (nctx) {
          nctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
          nctx.shadowBlur = 4;
          nctx.shadowOffsetX = 0;
          nctx.shadowOffsetY = 2;
          nctx.drawImage(img, DRAW_OFFSET, DRAW_OFFSET, DRAW_SIZE, DRAW_SIZE);
        }

        const fnd = document.createElement('canvas');
        fnd.width = CANVAS_PX;
        fnd.height = CANVAS_PX;
        const fctx = fnd.getContext('2d');
        if (fctx) {
          fctx.globalAlpha = 0.78;
          fctx.filter = 'saturate(0.75)';
          fctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
          fctx.shadowBlur = 3;
          fctx.shadowOffsetY = 1;
          fctx.drawImage(img, DRAW_OFFSET, DRAW_OFFSET, DRAW_SIZE, DRAW_SIZE);

          // Crisp green checkmark badge in bottom-right corner
          fctx.globalAlpha = 1;
          fctx.filter = 'none';
          fctx.shadowColor = 'rgba(0, 0, 0, 0.7)';
          fctx.shadowBlur = 2;
          fctx.shadowOffsetY = 1;
          fctx.beginPath();
          fctx.arc(43, 43, 10.5, 0, Math.PI * 2);
          fctx.fillStyle = '#10b981';
          fctx.fill();
          fctx.lineWidth = 2.4;
          fctx.strokeStyle = '#0b1220';
          fctx.stroke();

          fctx.shadowBlur = 0;
          fctx.beginPath();
          fctx.moveTo(38.2, 43.2);
          fctx.lineTo(41.5, 46.5);
          fctx.lineTo(48.0, 39.8);
          fctx.strokeStyle = '#ffffff';
          fctx.lineWidth = 2.8;
          fctx.lineCap = 'round';
          fctx.lineJoin = 'round';
          fctx.stroke();
        }

        entry.normal = norm;
        entry.found = fnd;
        entry.ready = true;
        scheduleReady();
      };
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      return entry;
    };

    if (window.GTA6Icons && window.GTA6Icons.ICON_SVGS) {
      for (const k of Object.keys(window.GTA6Icons.ICON_SVGS)) {
        loadKind(k);
      }
    }

    return {
      get(kind) {
        return loadKind(kind || 'landmark');
      },
      size() {
        return cache.size;
      },
      drawSizeCss: ICON_SIZE + 4,
    };
  }

  function createCanvasMarkerLayer(L) {
    const HIT_CELL_PX = 28;
    const CANVAS_PAD = 0.35;

    const LayerClass = L.Layer.extend({
      initialize() {
        this._markers = [];
        this._spatialGrid = new Map();
        this._fallbackNoWorld = [];
        this._gridCellMeters = 512;
        this._clusterActive = false;
        this._clusterCellMeters = 0;
        this._canvas = null;
        this._ctx = null;
        this._tooltip = null;
        this._hitGrid = new Map();
        this._firstVisiblePin = null;
        this._stats = { drawnPins: 0, drawnClusters: 0, spriteCount: 0 };
        this._topLeftLatLng = null;
        this._drawZoom = 0;
        this._rafDraw = false;
        this._rafHover = false;
        this._lastMouseEvt = null;
        this._atlas = createSpriteAtlas(() => {
          if (this._map) this._scheduleDraw();
        });
      },

      onAdd(map) {
        this._map = map;
        const canvas = document.createElement('canvas');
        canvas.className = 'gta6-marker-canvas leaflet-zoom-animated';
        this._canvas = canvas;
        this._ctx = canvas.getContext('2d');
        map.getPanes().overlayPane.appendChild(canvas);

        if (!this._tooltip) {
          const tip = document.createElement('div');
          tip.className = 'gta6-canvas-tooltip hidden';
          document.body.appendChild(tip);
          this._tooltip = tip;
        }

        this._boundRedraw = () => this._scheduleDraw();
        // Refresh pins before the drag exceeds the canvas margin.
        this._duringPan = () => {
          if (!this._lastOrigin || this._drawZoom !== map.getZoom()) return;
          const p = map.containerPointToLayerPoint([0,0]);
          const size = map.getSize();
          if (Math.abs(p.x-this._lastOrigin.x) > size.x*0.26 ||
              Math.abs(p.y-this._lastOrigin.y) > size.y*0.26) this._scheduleDraw();
        };
        // Leaflet translates the entire pane on short pans. The padded canvas
        // still covers the viewport, unless clustering depends on its bounds.
        this._panEnd = () => {
          if (this._drawZoom < 2.35 || this._drawZoom !== map.getZoom() ||
              !this._drawPixelOrigin?.equals(map.getPixelOrigin()) ||
              !this._drawSize?.equals(map.getSize()) ||
              this._drawDpr !== Math.min(window.devicePixelRatio || 1, 1.5)) {
            this._scheduleDraw();
          } else this._duringPan();
        };
        map.on('move', this._duringPan);
        map.on('moveend', this._panEnd);
        this._boundZoomAnim = (e) => this._onZoomAnim(e);
        this._boundMouseMove = (e) => this._onMouseMove(e);
        this._boundHideTip = () => this.hideTooltip();

        map.on('viewreset resize', this._boundRedraw);
        if (map._zoomAnimated) {
          map.on('zoomanim', this._boundZoomAnim);
        }
        map.on('mousemove', this._boundMouseMove);
        map.on('mouseout movestart zoomstart', this._boundHideTip);

        this.redrawNow();
      },

      onRemove(map) {
        this.hideTooltip();
        if (this._canvas && this._canvas.parentNode) {
          this._canvas.parentNode.removeChild(this._canvas);
        }
        if (this._tooltip && this._tooltip.parentNode) {
          this._tooltip.parentNode.removeChild(this._tooltip);
        }
        map.off('move', this._duringPan);
        map.off('moveend', this._panEnd);
        map.off('viewreset resize', this._boundRedraw);
        map.off('zoomanim', this._boundZoomAnim);
        map.off('mousemove', this._boundMouseMove);
        map.off('mouseout movestart zoomstart', this._boundHideTip);
        this._canvas = null;
        this._ctx = null;
        this._tooltip = null;
        this._map = null;
      },

      setMarkers(markers) {
        this._markers = Array.isArray(markers) ? markers : [];
        this._spatialGrid.clear();
        this._fallbackNoWorld = [];
        const cellM = this._gridCellMeters;
        for (const m of this._markers) {
          const hasWorld = Number.isFinite(m.wx) && Number.isFinite(m.wy);
          if (!m._latlng) {
            m._latlng = hasWorld ? worldToLatLng(m.wx, m.wy) : uvToLatLng(m.x, m.y);
          }
          if (!Number.isFinite(m._wx) || !Number.isFinite(m._wy)) {
            if (hasWorld) {
              m._wx = m.wx;
              m._wy = m.wy;
            } else if (m._latlng) {
              m._wx = m._latlng[1] * WORLD_PER_CRS;
              m._wy = m._latlng[0] * WORLD_PER_CRS;
            }
          }
          if (!m._iconKind && window.GTA6Icons) {
            m._iconKind = window.GTA6Icons.classifyMarker(m);
          }
          if (Number.isFinite(m._wx) && Number.isFinite(m._wy)) {
            const gx = Math.floor(m._wx / cellM);
            const gy = Math.floor(m._wy / cellM);
            const key = `${gx},${gy}`;
            let bucket = this._spatialGrid.get(key);
            if (!bucket) {
              bucket = [];
              this._spatialGrid.set(key, bucket);
            }
            bucket.push(m);
          } else {
            this._fallbackNoWorld.push(m);
          }
        }
        this.redrawNow();
      },

      redrawNow() {
        if (!this._map || !this._canvas) return;
        if (this._rafDraw) cancelAnimationFrame(this._rafDraw);
        this._rafDraw = false;
        this._draw();
      },

      _scheduleDraw() {
        if (this._rafDraw || !this._map) return;
        this._rafDraw = requestAnimationFrame(() => {
          this._rafDraw = false;
          if (this._map) this._draw();
        });
      },

      _onZoomAnim(e) {
        if (!this._map || !this._canvas || !this._topLeftLatLng) return;
        const scale = this._map.getZoomScale(e.zoom, this._drawZoom);
        const offset = this._map._latLngToNewLayerPoint(this._topLeftLatLng, e.zoom, e.center);
        L.DomUtil.setTransform(this._canvas, offset, scale);
      },

      _draw() {
        const map = this._map;
        const canvas = this._canvas;
        const ctx = this._ctx;
        if (!map || !canvas || !ctx) return;

        const size = map.getSize();
        if (!size || size.x <= 0 || size.y <= 0) return;

        const padW = Math.round(size.x * CANVAS_PAD);
        const padH = Math.round(size.y * CANVAS_PAD);
        const cssW = size.x + padW * 2;
        const cssH = size.y + padH * 2;
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

        const targetW = Math.max(1, Math.round(cssW * dpr));
        const targetH = Math.max(1, Math.round(cssH * dpr));
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;

        const originContainer = L.point(-padW, -padH);
        const topLeftLayerPt = map.containerPointToLayerPoint(originContainer);
        this._topLeftLatLng = map.layerPointToLatLng(topLeftLayerPt);
        this._drawZoom = map.getZoom();
        this._drawPixelOrigin = map.getPixelOrigin().clone();
        this._drawSize = size;
        this._drawDpr = dpr;
        this._lastOrigin = map.containerPointToLayerPoint([0,0]);
        L.DomUtil.setTransform(canvas, topLeftLayerPt, 1);

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cssW, cssH);

        this._hitGrid.clear();
        this._firstVisiblePin = null;
        let drawnPins = 0;
        let drawnClusters = 0;

        const viewBounds = map.getBounds();
        const drawBounds = viewBounds.pad(CANVAS_PAD + 0.05);
        const candidates = [];
        let inViewCount = 0;

        const sw = drawBounds.getSouthWest();
        const ne = drawBounds.getNorthEast();
        const cellM = this._gridCellMeters;
        const minGx = Math.floor((sw.lng * WORLD_PER_CRS) / cellM);
        const maxGx = Math.floor((ne.lng * WORLD_PER_CRS) / cellM);
        const minGy = Math.floor((sw.lat * WORLD_PER_CRS) / cellM);
        const maxGy = Math.floor((ne.lat * WORLD_PER_CRS) / cellM);

        // setMarkers stores [lat, lng]. Avoid allocating Leaflet objects for
        // every bounds test and a wrapper object for every visible marker.
        const viewSW = viewBounds.getSouthWest(), viewNE = viewBounds.getNorthEast();
        const consider = m => {
          const lat = m._latlng[0], lng = m._latlng[1];
          if (!(lat >= sw.lat && lat <= ne.lat && lng >= sw.lng && lng <= ne.lng)) return;
          if (lat >= viewSW.lat && lat <= viewNE.lat && lng >= viewSW.lng && lng <= viewNE.lng) inViewCount++;
          candidates.push(m);
        };

        if ((maxGx - minGx + 1) * (maxGy - minGy + 1) <= this._spatialGrid.size * 1.5 + 16) {
          for (let gx = minGx; gx <= maxGx; gx += 1) {
            for (let gy = minGy; gy <= maxGy; gy += 1) {
              const bucket = this._spatialGrid.get(`${gx},${gy}`);
              if (!bucket) continue;
              for (const m of bucket) consider(m);
            }
          }
          for (const m of this._fallbackNoWorld) consider(m);
        } else {
          for (const m of this._markers) consider(m);
        }

        const addHit = (entry) => {
          // Index only cells intersecting the clickable bounding box.
          const xMax = Math.floor((entry.cx + entry.r) / HIT_CELL_PX);
          const yMax = Math.floor((entry.cy + entry.r) / HIT_CELL_PX);
          for (let x = Math.floor((entry.cx - entry.r) / HIT_CELL_PX); x <= xMax; x++) {
            for (let y = Math.floor((entry.cy - entry.r) / HIT_CELL_PX); y <= yMax; y++) {
              const key = x + ',' + y;
              let bucket = this._hitGrid.get(key);
              if (!bucket) {
                bucket = [];
                this._hitGrid.set(key, bucket);
              }
              bucket.push(entry);
            }
          }
        };

        const drawPin = (m, latlng) => {
          const cp = map.latLngToContainerPoint(latlng);
          const drawX = cp.x - originContainer.x;
          const drawY = cp.y - originContainer.y;
          const isFound = (isEncounter(m) || state.progressMap.size > 0) && isMarkerFound(m);
          const kind = m._iconKind || (window.GTA6Icons ? window.GTA6Icons.classifyMarker(m) : 'landmark');
          const sprite = this._atlas.get(kind);
          const imgCanvas = sprite && sprite.ready ? (isFound ? sprite.found : sprite.normal) : null;

          if (imgCanvas) {
            const s = this._atlas.drawSizeCss;
            ctx.drawImage(imgCanvas, drawX - s * 0.5, drawY - s * 0.5, s, s);
          } else {
            ctx.save();
            ctx.globalAlpha = isFound ? 0.36 : 1;
            ctx.fillStyle = CATEGORY_COLORS[m.category] || '#00f0ff';
            ctx.strokeStyle = '#080a0f';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(drawX, drawY, 6, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }

          if (isEncounter(m) && encounterStatus(m) === 1) {
            // Amber badge with a visible symbol, distinct from the green
            // completed checkmark and cyan visit dot.
            ctx.save();
            ctx.beginPath();
            ctx.arc(drawX + 9, drawY + 9, 6, 0, Math.PI * 2);
            ctx.fillStyle = '#fbbf24'; ctx.fill();
            ctx.lineWidth = 1.5; ctx.strokeStyle = '#151128'; ctx.stroke();
            ctx.fillStyle = '#151128'; ctx.font = 'bold 9px sans-serif';
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText('!',drawX+9,drawY+9.5);
            ctx.restore();
          } else if (!isFound && isVisited(m)) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(drawX + 9, drawY + 9, 4, 0, Math.PI * 2);
            ctx.fillStyle = '#42e3e3';
            ctx.fill();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = '#151128';
            ctx.stroke();
            ctx.restore();
          }
          drawnPins += 1;
          addHit({ type: 'pin', cx: cp.x, cy: cp.y, r: 14, m, latlng });
          if (!this._firstVisiblePin && cp.x >= 20 && cp.x <= size.x - 20 && cp.y >= 20 && cp.y <= size.y - 20) {
            this._firstVisiblePin = { m, latlng };
          }
        };

        const drawCluster = (center, count, summary = '') => {
          const cp = map.latLngToContainerPoint(center);
          const drawX = cp.x - originContainer.x;
          const drawY = cp.y - originContainer.y;

          ctx.save();
          ctx.fillStyle = 'rgba(49, 30, 59, 0.92)';
          ctx.strokeStyle = '#ffe5f2';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(drawX, drawY, 14, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#ffffff';
          ctx.font = '700 11px Inter, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(count), drawX, drawY + 0.5);
          ctx.restore();

          drawnClusters += 1;
          addHit({ type: 'cluster', cx: cp.x, cy: cp.y, r: 16, latlng: center, count, summary });
        };

        const zoom = map.getZoom();
        if (!this._clusterActive) {
          if (inViewCount > CLUSTER_THRESHOLD && zoom < 2.25) this._clusterActive = true;
        } else if (inViewCount < 320 || zoom >= 2.35) {
          this._clusterActive = false;
          this._clusterCellMeters = 0;
        }

        if (this._clusterActive) {
          const centerLatLng = map.getCenter();
          const cPt = map.latLngToContainerPoint(centerLatLng);
          const stepLatLng = map.containerPointToLatLng([cPt.x + 100, cPt.y]);
          const metersPerPx = Math.max(0.05, Math.abs(stepLatLng.lng - centerLatLng.lng) * WORLD_PER_CRS / 100);
          const desiredMeters = metersPerPx * CLUSTER_CELL_PX;
          if (!this._clusterCellMeters) {
            const tiers = [32, 64, 128, 256, 512, 1024, 2048, 4096];
            let chosen = 4096;
            for (const tier of tiers) {
              if (tier >= desiredMeters * 0.85) {
                chosen = tier;
                break;
              }
            }
            this._clusterCellMeters = chosen;
          } else {
            while (desiredMeters > this._clusterCellMeters * 1.38 && this._clusterCellMeters < 4096) {
              this._clusterCellMeters *= 2;
            }
            while (desiredMeters < this._clusterCellMeters * 0.64 && this._clusterCellMeters > 32) {
              this._clusterCellMeters *= 0.5;
            }
          }
          const clusterCellM = this._clusterCellMeters;
          const cells = new Map();
          for (const item of candidates) {
            const wx = item._wx;
            const wy = item._wy;
            const cellKey = `${Math.floor(wx / clusterCellM)},${Math.floor(wy / clusterCellM)}`;
            let bucket = cells.get(cellKey);
            if (!bucket) {
              bucket = [];
              cells.set(cellKey, bucket);
            }
            bucket.push(item);
          }
          for (const bucket of cells.values()) {
            if (bucket.length === 1) {
              drawPin(bucket[0], bucket[0]._latlng);
            } else {
              let sumLat = 0;
              let sumLng = 0;
              const catCounts = new Map();
              for (const it of bucket) {
                sumLat += it._latlng[0];
                sumLng += it._latlng[1];
                const label = String(it.catName || it.category || '').trim();
                if (label) catCounts.set(label, (catCounts.get(label) || 0) + 1);
              }
              let summary = '';
              if (catCounts.size > 0) {
                const sorted = Array.from(catCounts.entries()).sort((a, b) => b[1] - a[1]);
                const top = sorted.slice(0, 2).map(([label, cnt]) => `${label} (${cnt})`).join(', ');
                summary = sorted.length > 2 ? `${top} +${sorted.length - 2}` : top;
              }
              drawCluster([sumLat / bucket.length, sumLng / bucket.length], bucket.length, summary);
            }
          }
        } else {
          for (const item of candidates) {
            drawPin(item, item._latlng);
          }
        }

        this._stats = {
          drawnPins,
          drawnClusters,
          spriteCount: this._atlas.size(),
        };
      },

      hitTestContainerPoint(cp) {
        if (!cp) return null;
        // The hit grid is in the container coordinates of the last draw.
        const origin = this._map?.containerPointToLayerPoint([0,0]);
        const point = origin && this._lastOrigin ? cp.add(origin).subtract(this._lastOrigin) : cp;
        const key = `${Math.floor(point.x / HIT_CELL_PX)},${Math.floor(point.y / HIT_CELL_PX)}`;
        const bucket = this._hitGrid.get(key);
        if (!bucket || !bucket.length) return null;
        // Iterate reverse so topmost drawn marker wins
        let best = null;
        let bestDist = Infinity;
        for (let i = bucket.length - 1; i >= 0; i -= 1) {
          const entry = bucket[i];
          const curCp = this._map ? this._map.latLngToContainerPoint(entry.latlng) : { x: entry.cx, y: entry.cy };
          const dist = Math.hypot(cp.x - curCp.x, cp.y - curCp.y);
          if (dist <= entry.r && dist < bestDist) {
            best = entry;
            bestDist = dist;
          }
        }
        return best;
      },

      _onMouseMove(e) {
        this._lastMouseEvt = e;
        if (this._rafHover) return;
        this._rafHover = true;
        requestAnimationFrame(() => {
          this._rafHover = false;
          const ev = this._lastMouseEvt;
          if (!ev || !this._map) return;
          const hit = this.hitTestContainerPoint(ev.containerPoint);
          const container = this._map.getContainer();
          if (!hit) {
            if (container) container.style.cursor = '';
            this.hideTooltip();
            return;
          }
          if (container) container.style.cursor = 'pointer';
          if (this._tooltip) {
            const isRu = window.LootI18n?.getLang() === 'ru';
            const isPt = window.LootI18n?.getLang() === 'pt';
            if (hit.type === 'cluster') {
              const sumPart = hit.summary ? ` — ${hit.summary}` : '';
              this._tooltip.textContent = isRu
                ? `${hit.count} меток${sumPart} (клик — приблизить)`
                : `${window.LootI18n.ui('{n} markers').replace('{n}', hit.count)}${sumPart} ${window.LootI18n.ui('(click to zoom)')}`;
            } else {
              const markerName = hit.m?.name || '';
              this._tooltip.textContent = markerName ? (hit.m?.isCustomPin ? markerName : (isPt ? window.LootI18n.pinLabel(markerName) : markerName)) : (isRu ? 'Метка' : window.LootI18n.ui('Marker'));
            }
            const oe = ev.originalEvent;
            if (oe && Number.isFinite(oe.clientX) && Number.isFinite(oe.clientY)) {
              this._tooltip.style.left = `${oe.clientX}px`;
              this._tooltip.style.top = `${oe.clientY}px`;
            }
            this._tooltip.classList.remove('hidden');
          }
        });
      },

      hideTooltip() {
        if (this._tooltip) {
          this._tooltip.classList.add('hidden');
        }
      },

      getStats() {
        let firstPinClientPos = null;
        if (this._map && this._firstVisiblePin) {
          let first = this._firstVisiblePin;
          const rect = this._map.getContainer().getBoundingClientRect();
          let cp = this._map.latLngToContainerPoint(first.latlng);
          const inside = p => p.x >= 20 && p.y >= 20 && p.x <= rect.width - 20 && p.y <= rect.height - 20;
          if (!inside(cp)) {
            for (const bucket of this._hitGrid.values()) {
              first = bucket.find(hit => hit.type === 'pin' && inside(this._map.latLngToContainerPoint(hit.latlng)));
              if (first) break;
            }
            if (!first) return { ...this._stats, firstPinClientPos };
            cp = this._map.latLngToContainerPoint(first.latlng);
          }
          firstPinClientPos = {
            x: Math.round(rect.left + cp.x),
            y: Math.round(rect.top + cp.y),
            name: first.m?.name || '',
            id: first.m?.id || '',
          };
        }
        return {
          ...this._stats,
          firstPinClientPos,
        };
      },
    });

    return new LayerClass();
  }

  window.__markerLayerStats = () => (state.canvasMarkerLayer ? state.canvasMarkerLayer.getStats() : null);

  function mapPaused() {
    return state.useLeaflet && (document.hidden || state.mapCollapsed);
  }

  function renderMarkers() {
    const filtered = getFilteredMarkers();
    const countEl = document.getElementById('marker-count');
    if (countEl) countEl.textContent = String(filtered.length);

    if (!state.useLeaflet) {
      renderCanvasMap();
      return;
    }

    // Populate sidebar legend SVG icons once
    if (window.GTA6Icons) {
      document.querySelectorAll('.legend-svg[data-icon-kind]').forEach((el) => {
        if (!el.innerHTML) {
          el.innerHTML = window.GTA6Icons.getIconSvg(el.getAttribute('data-icon-kind'));
        }
      });
    }

    if (state.canvasMarkerLayer) {
      state.pendingMarkers = mapPaused();
      if (!state.pendingMarkers) state.canvasMarkerLayer.setMarkers(filtered);
    }
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // --- Player Marker & Breadcrumb Trail ---

  function updatePlayerOnMap(telemetry) {
    const mapPos = resolveMapPos(telemetry);
    if (!mapPos) return;

    const paused = mapPaused();

    // Accumulate small steps from the last follow position. Heading and GPS jitter
    // must not pull the view back while the player is inspecting another area.
    const anchor = state.followAnchor;
    const follow = !paused && state.followPlayer && !state.map?._animatingZoom && (!anchor ||
      Math.hypot((mapPos.u-anchor.u)*(LAND_WORLD.xMax-LAND_WORLD.xMin),
                 (mapPos.v-anchor.v)*(LAND_WORLD.yMax-LAND_WORLD.yMin)) >= 0.75);
    if (follow) state.followAnchor = mapPos;

    // Append to breadcrumb trail if moved meaningfully
    let trailTrimmed = false;
    const prev = state.trail[state.trail.length - 1];
    const trailChanged = state.trailEnabled && (!prev || Math.hypot(prev.u - mapPos.u, prev.v - mapPos.v) > 0.001);
    if (trailChanged) {
      state.trail.push({ u: mapPos.u, v: mapPos.v });
      if (state.trail.length > MAX_TRAIL_POINTS) {
        state.trail.shift();
        trailTrimmed = true;
      }
    }

    if (paused) {
      state.pendingPlayer = true;
      if (trailChanged) state.pendingTrail = true;
      return;
    }
    if (!state.useLeaflet) {
      if (follow) {
        state.cam.x = mapPos.u;
        state.cam.y = mapPos.v;
      }
      renderCanvasMap();
      return;
    }

    const L = window.L;
    const latlng = uvToLatLng(mapPos.u, mapPos.v);

    if (!state.playerMarker) {
      const icon = L.divIcon({
        className: 'player-dot-icon',
        iconSize: [16, 16],
        iconAnchor: [8, 8],
        html: '<div class="player-dot-marker"></div>'
      });
      state.playerMarker = L.marker(latlng, { icon, zIndexOffset: 1000 }).addTo(state.map);
    } else if (!state.playerMarker.getLatLng().equals(latlng)) {
      const marker = state.playerMarker;
      const previous = marker.getLatLng();
      marker.setLatLng(latlng);
      // Animate just the dot. GPS and the camera always use the live position.
      const dot = marker.getElement()?.firstElementChild;
      state.dotMotion?.cancel();
      if (!state.followPlayer && !state.map._animatingZoom && dot?.animate &&
          !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const delta = state.map.latLngToLayerPoint(previous).subtract(state.map.latLngToLayerPoint(latlng));
        const distance = Math.hypot(delta.x,delta.y);
        if (distance > 1 && distance < 48) {
          state.dotMotion = dot.animate([
            {transform:'translate('+delta.x+'px,'+delta.y+'px)'}, {transform:'translate(0,0)'}
          ], {duration:60});
        }
      }
    }

    if ((trailChanged || state.pendingTrail) && state.trailPolyline) {
      if (!state.pendingTrail && !trailTrimmed && state.trailPolyline.getLatLngs().length === state.trail.length - 1) {
        state.trailPolyline.addLatLng(latlng);
      } else {
        state.trailPolyline.setLatLngs(state.trail.map((p) => uvToLatLng(p.u, p.v)));
        state.pendingTrail = false;
      }
    }

    const map = state.map;
    if (follow && map) {
      // Leaflet emits moveend even for a zero-distance pan. Ignore pixel rounding
      // at fractional zooms and avoid restarting a pan animation on every tick.
      // At low zoom the viewport may be wider than maxBounds. Compare the
      // reachable center Leaflet uses in setView, not the raw player location.
      const target = map._limitCenter(L.latLng(latlng), map.getZoom(), map.options.maxBounds);
      const offset = map.latLngToContainerPoint(target).subtract(map.getSize().divideBy(2));
      if (Math.abs(offset.x) > 1 || Math.abs(offset.y) > 1) {
        map.panTo(latlng, { animate: false });
      }
    }
  }

  function shouldHideFoundMarker(m) {
    const subKey = m.subcatKey || m.catId;
    return state.hideFound && !PERMANENT_SUBCATS.has(subKey) && isMarkerFound(m);
  }

  function isLegacyWeaponMark(record) {
    return record.category === 'weapons' && record.source === 'runtime_hook';
  }

  function markMapPinCollected(m, source = 'runtime_hook') {
    if (isReviewedPin(m) || (m.catId === 'standouts' && m.gameHash)) return false;
    const pk = makeItemKey(m.category || 'landmarks', normalizeHash(m.id || m.name));
    if (state.progressMap.get(pk)?.collected || state.progressMap.get(pk)?.source === 'manual') return false;
    const rec = {
      itemKey: pk,
      category: m.category || 'landmarks',
      item_hash: normalizeHash(m.id || m.name),
      item_name: m.name,
      collected: true,
      source,
      slotId: state.slotId,
      pos: Number.isFinite(m.wx) ? { x: m.wx, y: m.wy, z: m.wz || 0 } : null,
      updatedAt: Date.now()
    };
    state.progressMap.set(pk, rec);
    window.VodkaDB.setProgressItem(rec).catch(() => {});
    if (typeof state.refreshSidebarCounts === 'function') state.refreshSidebarCounts();
    renderMarkers();
    return true;
  }

  // --- 3-Point Calibration Tool ---

  function setCalibrationMode(active) {
    state.calibrating = active;
    const banner = document.getElementById('calib-banner');
    const btn = document.getElementById('btn-calibrate');
    if (banner) banner.classList.toggle('hidden', !active);
    if (btn) btn.classList.toggle('active', active);
    updateCalibrationStepHint();
  }

  function updateCalibrationStepHint() {
    const stepText = document.getElementById('calib-step-text');
    if (!stepText) return;
    const n = state.calibPoints.length;
    const isRu = window.LootI18n?.getLang() === 'ru';
    const isPt = window.LootI18n?.getLang() === 'pt';
    if (n < 3) {
      stepText.textContent = isRu
        ? `Нажмите точку ${n + 1}/3 на карте в текущей позиции персонажа.`
        : isPt ? window.LootI18n.ui('Click point {n}/3 on the map matching your current in-game position.').replace('{n}', String(n + 1))
        : `Click point ${n + 1}/3 on the map matching your current in-game position.`;
    } else {
      stepText.textContent = window.LootI18n
        ? window.LootI18n.t('calib_step_done')
        : '3 points captured! Open Details to review and save calibration.';
    }
  }

  function renderCalibrationPins() {
    if (state.useLeaflet && state.calibLayer) {
      const L = window.L;
      state.calibLayer.clearLayers();
      state.calibPoints.forEach((pt, idx) => {
        const icon = L.divIcon({
          className: 'player-arrow-icon',
          iconSize: [22, 22],
          iconAnchor: [11, 11],
          html: `<div style="width:22px;height:22px;border-radius:50%;background:#ff2e93;border:2px solid #fff;color:#fff;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;box-shadow:0 0 10px #ff2e93;">${idx + 1}</div>`
        });
        L.marker(uvToLatLng(pt.map.u, pt.map.v), { icon }).addTo(state.calibLayer);
      });
    } else {
      renderCanvasMap();
    }
  }

  function renderCalibrationModal() {
    const list = document.getElementById('calib-points-list');
    const submitBtn = document.getElementById('btn-calib-submit');
    if (!list) return;

    list.innerHTML = '';
    for (let i = 0; i < 3; i++) {
      const pt = state.calibPoints[i];
      const row = document.createElement('div');
      row.className = 'calib-point-row';
      row.innerHTML = `
        <span class="calib-point-idx">${i + 1}</span>
        <span>Game: ${pt ? `(${pt.game.x.toFixed(1)}, ${pt.game.y.toFixed(1)})` : '—'}</span>
        <span>Map: ${pt ? `(${pt.map.u.toFixed(4)}, ${pt.map.v.toFixed(4)})` : 'Click map…'}</span>
      `;
      list.appendChild(row);
    }

    if (submitBtn) {
      submitBtn.disabled = state.calibPoints.length < 3;
    }
  }

  function captureCalibrationPoint(u, v) {
    if (state.calibPoints.length >= 3) return;
    const game = state.lastTelemetry?.pos
      ? { x: Number(state.lastTelemetry.pos.x || 0), y: Number(state.lastTelemetry.pos.y || 0) }
      : { x: 0, y: 0 };

    state.calibPoints.push({ game, map: { u, v } });
    renderCalibrationPins();
    renderCalibrationModal();
    updateCalibrationStepHint();

    if (state.calibPoints.length === 3) {
      document.getElementById('calib-modal')?.classList.remove('hidden');
    }
  }

  async function submitCalibration() {
    if (state.calibPoints.length < 3) return;
    const resultEl = document.getElementById('calib-result');
    if (resultEl) resultEl.textContent = window.LootI18n.ui("Submitting to /api/calibration…");

    try {
      const res = await fetch('/api/calibration', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ points: state.calibPoints })
      });
      const data = await res.json();
      if (!res.ok) {
        if (resultEl) resultEl.textContent = `${window.LootI18n.ui('Error: ')}${data?.error || res.status}`;
        return;
      }
      applyCalibrationState(data);
      const rmse = typeof data?.rmse === 'number' ? data.rmse.toFixed(5) : 'OK';
      if (resultEl) resultEl.textContent = `${window.LootI18n.ui("Calibration saved")}! RMSE: ${rmse}`;
      showToast(`${window.LootI18n.ui("Calibration saved")} (RMSE: ${rmse})`);
      setCalibrationMode(false);
    } catch (err) {
      if (resultEl) resultEl.textContent = `${window.LootI18n.ui("Network error: ")}${err.message}`;
    }
  }

  function applyCalibrationState(cal) {
    if (!cal) return;
    state.calibration = cal;
    window.VodkaDB.setMeta('calibration', cal).catch(() => {});
    const statusEl = document.getElementById('calib-status');
    if (statusEl) {
      if (cal.matrix || typeof cal.rmse === 'number') {
        const rmse = typeof cal.rmse === 'number' ? cal.rmse.toFixed(4) : 'OK';
        delete statusEl.dataset.i18n;
        statusEl.textContent = `${window.LootI18n.ui("Calibrated •")} RMSE: ${rmse}`;
        statusEl.classList.add('calibrated');
      } else {
        statusEl.dataset.i18n = 'map_uncalibrated';
        statusEl.textContent = window.LootI18n.t('map_uncalibrated');
        statusEl.classList.remove('calibrated');
      }
    }
    if (state.lastTelemetry) {
      updatePlayerOnMap(state.lastTelemetry);
    }
  }

  // --- Catalog & Thresholds Rendering ---

  function formatSubcategoryLabel(category, rawSub) {
    const s = String(rawSub || '').trim();
    const lo = s.toLowerCase();
    if (category === 'collectibles') {
      const map = {
        'ahol street art': 'Ahol Street Art',
        'basketball hoops': 'Basketball Hoops',
        'cocaine flamingos': 'Cocaine Flamingos',
        'collectible cards': 'Collectible Cards',
        'gold doubloons': 'Gold Doubloons',
        'library book swaps': 'Book Swaps',
        'luxury watches': 'Luxury Watches',
        'magazine styles': 'Style Magazines',
        magazines: 'Magazines',
        "wyman's cars": "Wyman's Cars"
      };
      return map[lo] || s.replace(/\b\w/g, (c) => c.toUpperCase());
    }
    if (category === 'robberies') {
      const [typeRaw, flagRaw] = lo.split('•').map((x) => x.trim());
      const typeMap = {
        shorefront: 'ShoreFront Bank',
        fleeca: 'Fleeca Bank',
        lombank: 'Lombank',
        druthers: 'Druthers Bank',
        payday: 'Payday Loan',
        jewelry: "Smash 'n' Grab",
        convenience: 'Convenience Store',
        liquor: 'Liquor Store',
        fastfood: 'Fast Food',
        deli: 'Deli & Cafe',
        pawn: 'Pawn Shop'
      };
      const base = typeMap[typeRaw] || s.replace(/\b\w/g, (c) => c.toUpperCase());
      return flagRaw ? `${base} (${flagRaw.replace(/\b\w/g, (c) => c.toUpperCase())})` : base;
    }
    if (category === 'gang_operations') {
      return s
        .split('•')
        .map((part) => part.trim().replace(/\b\w/g, (c) => c.toUpperCase()))
        .filter(Boolean)
        .join(' • ');
    }
    return s;
  }

  function humanizeItemName(rawName, category, sub, fallbackIdx = 1) {
    const raw = String(rawName || '').trim();
    const cleanSub = formatSubcategoryLabel(category, sub);
    if (!raw) return `${cleanSub} #${fallbackIdx}`;

    // Already clean human-readable name (has spaces and no underscores)
    if (/\s/.test(raw) && !/_/.test(raw)) return raw;

    // Pure hex hashes (like collectible cards "00f01fa2") -> friendly numbered label until linked to card marker
    if (/^(0x)?[0-9a-f]{7,16}$/i.test(raw)) {
      const singular = cleanSub.replace(/s$/, '');
      return `${singular} #${fallbackIdx}`;
    }

    if (category === 'collectibles') {
      const lo = raw.toLowerCase();

      // Luxury watches: watchcrowex006 -> Crowex Watch #6, watchblancgiroux001 -> Blanc & Giroux Watch #1
      const watchMatch = lo.match(/^watch([a-z]+?)(\d+)([a-z]?)$/);
      if (watchMatch) {
        const brandMap = {
          crowex: 'Crowex',
          blancgiroux: 'Blanc & Giroux',
          vangelico: 'Vangelico',
          pendulus: 'Pendulus',
          covgari: 'Covgari',
          kronos: 'Kronos',
          endurance: 'Endurance'
        };
        const brand = brandMap[watchMatch[1]] || watchMatch[1].replace(/\b\w/g, (c) => c.toUpperCase());
        const num = parseInt(watchMatch[2], 10);
        const suf = watchMatch[3] ? watchMatch[3].toUpperCase() : '';
        return `${brand} Watch #${num}${suf}`;
      }

      // Style magazines: uniquelookhairstylefemale001 -> Female Hairstyle #1
      const styleMatch = lo.match(/^uniquelook([a-z]+?)(female|male)(\d+)$/);
      if (styleMatch) {
        const gender = styleMatch[2] === 'female' ? 'Female' : 'Male';
        const kind = styleMatch[1].replace(/hairstyle/, 'Hairstyle').replace(/beard/, 'Beard').replace(/makeup/, 'Makeup').replace(/outfit/, 'Outfit').replace(/tattoo/, 'Tattoo');
        return `${gender} ${kind.replace(/\b\w/g, (c) => c.toUpperCase())} #${parseInt(styleMatch[3], 10)}`;
      }

      // Magazines: collectiblemagazinecars -> Cars Magazine
      const magMatch = lo.match(/^collectiblemagazine([a-z0-9]+)$/);
      if (magMatch) {
        return `${magMatch[1].replace(/\b\w/g, (c) => c.toUpperCase())} Magazine`;
      }

      // Wyman's cars: wymandeviantvehicle -> Wyman's Deviant
      const wymanMatch = lo.match(/^wyman([a-z0-9]+?)vehicle$/);
      if (wymanMatch) {
        const car = wymanMatch[1].replace(/kitcar/, 'Kit Car').replace(/\b\w/g, (c) => c.toUpperCase());
        return `Wyman's ${car}`;
      }

      // Numbered collectibles including trailing letter suffix (e.g. pinkflamingoslocation001a -> Cocaine Flamingo #1A)
      const numMatch = raw.match(/(\d+)([a-z]?)\s*$/i);
      if (numMatch) {
        const num = parseInt(numMatch[1], 10);
        const suffix = numMatch[2] ? numMatch[2].toUpperCase() : '';
        const singularMap = {
          'Ahol Street Art': 'Ahol Street Art',
          'Basketball Hoops': 'Basketball Hoop',
          'Cocaine Flamingos': 'Cocaine Flamingo',
          'Gold Doubloons': 'Gold Doubloon',
          'Book Swaps': 'Book Swap',
          'Luxury Watches': 'Luxury Watch',
          'Style Magazines': 'Style Magazine',
          'Collectible Cards': 'Collectible Card'
        };
        const base = singularMap[cleanSub] || cleanSub.replace(/s$/, '');
        return `${base} #${num}${suffix}`;
      }
    }

    if (category === 'vehicles') {
      return raw
        .replace(/[_-]+/g, ' ')
        .replace(/([a-z])(\d)/gi, '$1 $2')
        .replace(/(\d)([a-z])/gi, '$1 $2')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/\b\w/g, (c) => c.toUpperCase());
    }

    return raw
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function getCatalogIconKind(item) {
    const sub = String(item.sub || '').toLowerCase();
    if (item.markerRef?.catId && window.GTA6Icons) {
      const kind = window.GTA6Icons.classifyMarker(item.markerRef);
      if (kind !== 'landmark') return kind;
    }
    if (item.category === 'weapons') return 'unique_weapon';
    if (item.category === 'vehicles') return 'standout_car';
    if (item.category === 'gang_operations') return 'gang_operation';
    if (item.category === 'challenges') return 'stunt_jump';
    if (item.category === 'trophies') return 'kenton';
    if (item.category === 'animals') return 'hunting';
    if (item.category === 'story') return 'story';
    if (item.category === 'side_missions') return 'side_mission';
    if (item.category === 'robberies') return sub.includes('bank') ? 'bank' : 'robbery';
    if (sub.includes('flamingo')) return 'flamingo';
    if (sub.includes('street art')) return 'street_art';
    if (sub.includes('meteor')) return 'meteorite';
    if (sub.includes('watch')) return 'watch';
    if (sub.includes('card')) return 'card';
    if (sub.includes('book')) return 'book_swap';
    if (sub.includes('mag')) return 'magazine';
    if (sub.includes('mural')) return 'mural';
    if (sub.includes('scoop')) return 'scoop';
    if (sub.includes('kenton')) return 'kenton';
    if (sub.includes('underwater')) return 'underwater';
    return 'loot_box';
  }

  function normalizeCatalogResponse(raw) {
    if (!raw || typeof raw !== 'object') return;

    const subCounters = new Map();
    const nextIdx = (k) => {
      const v = (subCounters.get(k) || 0) + 1;
      subCounters.set(k, v);
      return v;
    };

    const mapCollectible = (r) => {
      const sub = r.cardSet ? `Card: ${r.cardSet}` : formatSubcategoryLabel('collectibles', r.category || 'Collectible');
      const rawName = r.name || r.label || r.key_hash || '';
      const hasCardSet = Boolean(r.cardSet);
      return {
        category: 'collectibles',
        hash: normalizeHash(r.key_hash || r.hash || r.id || r.name),
        rawName,
        name: hasCardSet ? rawName : humanizeItemName(rawName, 'collectibles', sub, nextIdx(sub)),
        sub,
        cardSet: r.cardSet || '',
        placeId: r.placeId || '',
        markerSubcat: hasCardSet ? `cardset:${r.cardSet}` : '',
        ...(Number.isFinite(r.wx) && Number.isFinite(r.wy) ? { wx: r.wx, wy: r.wy, wz: r.wz } : {}),
        countsFor100: true
      };
    };

    const mapVehicle = (r) => {
      const cls = r.page || 'Other';
      const sub = `Base • ${cls}`;
      const rawName = r.display_name || r.game_name || r.model || r.name || '';
      return {
        category: 'vehicles',
        hash: normalizeHash(r.compendium_key || r.hash || r.model),
        rawName: r.model || rawName,
        name: humanizeItemName(rawName, 'vehicles', cls, nextIdx(sub)),
        sub,
        isBaseVehicle: true,
        countsFor100: true
      };
    };

    const mapGangOp = (r) => {
      const rawSub = [r.gang, r.kind].filter(Boolean).join(' • ') || 'Gang Operation';
      const sub = formatSubcategoryLabel('gang_operations', rawSub);
      const rawName = r.map_name || r.owner || '';
      return {
        category: 'gang_operations',
        hash: normalizeHash(r.owner_hash || r.hash || r.owner),
        rawName,
        name: humanizeItemName(rawName, 'gang_operations', sub, nextIdx(sub)),
        sub,
        countsFor100: String(r.counts_for_100 ?? 'yes').toLowerCase() !== 'no'
      };
    };

    const mapRobbery = (r) => {
      const rawSub = [r.type, r.flags].filter(Boolean).join(' • ') || 'Robbery';
      const sub = formatSubcategoryLabel('robberies', rawSub);
      const rawName = r.label || r.name || r.id || '';
      return {
        category: 'robberies',
        hash: normalizeHash(r.id || r.hash || r.name),
        rawName,
        name: humanizeItemName(rawName, 'robberies', sub, nextIdx(sub)),
        sub,
        countsFor100: true
      };
    };

    const coll = raw.collectibles || [];
    const veh = raw.vehicles || raw.vehicle_compendium || [];
    const gang = raw.gang_operations || raw.gangOperations || [];
    const rob = raw.robberies || raw.robbery_locations || [];

    state.catalog.collectibles = Array.isArray(coll) ? coll.map(mapCollectible) : [];
    state.baseVehicles = Array.isArray(veh) ? veh.map(mapVehicle) : [];
    state.catalog.gang_operations = Array.isArray(gang) ? gang.map(mapGangOp) : [];
    state.catalog.robberies = Array.isArray(rob) ? rob.map(mapRobbery) : [];
  }

  function isStandoutAcquired(hash) {
    const h=normalizeHash(hash);
    const rec=state.progressMap.get(makeItemKey('vehicles',h));
    if(rec?.source==='manual'||rec?.source==='import')return !!rec.collected;
    const saved=state.extendedProgress?.standouts;
    // A current authoritative save always wins. A migrated exact preset
    // remains visible without a save, but never credits a different slot or
    // a base-model/alias record as a unique variant.
    if (state.gameSync && Array.isArray(saved)) return saved.includes(h);
    return rec?.source==='backup' && rec.collected===true &&
      standoutVariantIds.has(h) && normalizeHash(rec.item_hash)===h &&
      (!state.gameSync || (rec.slotId || null)===(state.slotId || null));
  }

  function isItemCollected(category, hash) {
    if(category==='vehicles'&&standoutVariantIds.has(normalizeHash(hash)))return isStandoutAcquired(hash);
    const rec = state.progressMap.get(makeItemKey(category, hash));
    return Boolean(rec && rec.collected);
  }

  function itemDone(item) {
    if(item.category==='vehicles'&&(item.isStandoutVehicle||standoutVariantIds.has(normalizeHash(item.hash))))return isStandoutAcquired(item.hash);
    const record = state.progressMap.get(makeItemKey(item.category, item.hash));
    if (record?.source === 'manual') return record.collected;
    return Boolean(item.autoDone || record?.collected);
  }

  function isTrophyAutoUnlocked(trophy) {
    const b = trophy && trophy.back;
    if (!Array.isArray(b) || !b.length) return false;
    const lc = (state.liveChecklist && state.liveChecklist.counts) || {};
    const lines =
      state.liveChecklist && state.liveChecklist.checklist && Array.isArray(state.liveChecklist.checklist.lines)
        ? state.liveChecklist.checklist.lines
        : [];
    const lineMap = new Map();
    for (const ln of lines) {
      if (ln && ln.key) lineMap.set(ln.key, ln);
    }
    if (b[0] === 'visited_regions') {
      const visited = (state.exploredRegions && Number(state.exploredRegions.visitedCount)) || 0;
      const total = (state.exploredRegions && Number(state.exploredRegions.totalNamed)) || 52;
      return visited >= total;
    }
    if (b[0] === 'line' && b[1]) {
      const k = String(b[1]);
      const ln = lineMap.get(k);
      const target = Number(b[2] ?? ln?.of ?? Infinity);
      const field = b[3] === 'dollars' ? 'value' : (b[3] || 'count');
      if (ln && Number(ln[field] || 0) >= target) return true;
      if (field === 'count' && Number(lc[k] || 0) >= target) return true;
      return false;
    }
    const key = String(b[0]);
    const target = Number(b[1] || 1);
    if (Number(lc[key] || 0) >= target) return true;
    const ln = lineMap.get(key);
    if (ln && Number(ln.count || 0) >= target) return true;
    const th = state.thresholds.find((t) => String(t.category || '').toLowerCase().includes(key.toLowerCase()));
    if (th && computeThresholdCurrent(th) >= target) return true;
    return false;
  }

  function getExtendedTabItems(tabKey) {
    const ed = state.extendedData || {};
    const ep = state.extendedProgress || {};
    const lc = (state.liveChecklist && state.liveChecklist.counts) || {};

    if (tabKey === 'collectibles') {
      const known = state.catalog.collectibles || [];
      const keys = new Set(known.map(row => row.hash));
      const extra = new Set([...(ed.unnamedCollectibles || []),
        ...(ep.unnamedCollectibles || state.backupKeys || [])]);
      for (const row of state.progressMap.values()) {
        if (row.category === 'collectibles' && ['backup', 'manual'].includes(row.source) &&
            /^[0-9a-f]{8}$/.test(row.item_hash)) extra.add(row.item_hash);
      }
      return known.concat([...extra].filter(hash => !keys.has(hash)).map(hash => ({
        category:'collectibles', hash, name:'Collectible 0x' + hash,
        sub:'Unidentified collectibles', countsFor100:false
      })));
    }

    if (tabKey === 'challenges') {
      const chData = ed.challenges || {};
      const cats = Array.isArray(chData.categories) ? chData.categories : [];
      const known = Array.isArray(chData.known) ? chData.known : [];
      const epCats = ep.challenges && Array.isArray(ep.challenges.categories) ? ep.challenges.categories : [];
      const saveCatByKey = new Map();
      const doneKnownSet = new Set();
      for (const sc of epCats) {
        if (!sc) continue;
        saveCatByKey.set(sc.key, sc);
        for (const ch of sc.challenges || []) {
          if (ch && (ch.completed || ch.done) && ch.id) {
            doneKnownSet.add(normalizeHash(ch.id));
          }
        }
      }
      const rows = [];
      for (const c of cats) {
        const sc = saveCatByKey.get(c.key);
        const liveVal = Number(lc[`ch_${c.key}`] || 0);
        const saveVal = sc ? Number(sc.done || 0) : 0;
        const savedCount = state.progressMap.get(makeItemKey('challenges', c.id || c.key))?.count || 0;
        const done = Math.max(liveVal, saveVal, savedCount);
        const of = Number(c.of || 10);
        rows.push({
          category: 'challenges',
          hash: normalizeHash(c.id || c.key),
          name: c.label,
          sub: 'Challenge Categories',
          isChallengeCategory: true,
          done,
          of,
          autoDone: done >= of,
          desc: `Progress: ${done} / ${of} challenges completed`
        });
      }
      for (const kc of known) {
        const h = normalizeHash(kc.id);
        rows.push({
          category: 'challenges',
          hash: h,
          name: kc.title,
          sub: 'Known Objectives',
          desc: kc.description || '',
          autoDone: doneKnownSet.has(h)
        });
      }
      return rows;
    }

    if (tabKey === 'trophies') {
      const trophies = Array.isArray(ed.trophies) ? ed.trophies : [];
      const baseUnlocked = new Map();
      let unlockedNonPlat = 0;
      for (const t of trophies) {
        const h = normalizeHash(t.id);
        const isPlat = String(t.grade || '').toLowerCase() === 'platinum';
        const auto = !isPlat && isTrophyAutoUnlocked(t);
        baseUnlocked.set(h, auto);
        if (!isPlat && itemDone({category:'trophies', hash:h, autoDone:auto})) unlockedNonPlat += 1;
      }
      const nonPlatTotal = Math.max(1, trophies.length - 1);
      return trophies.map((t) => {
        const h = normalizeHash(t.id);
        const grade = String(t.grade || 'bronze').toLowerCase();
        const autoDone = grade === 'platinum' ? unlockedNonPlat >= nonPlatTotal : Boolean(baseUnlocked.get(h));
        return {
          category: 'trophies',
          hash: h,
          name: t.name,
          sub: grade.toUpperCase(),
          grade,
          desc: t.reason || t.req || '',
          autoDone
        };
      });
    }

    if (tabKey === 'animals') {
      const animals = Array.isArray(ed.animals) ? ed.animals : [];
      const discoveredSet = new Set((Array.isArray(ep.animals) ? ep.animals : []).map((id) => normalizeHash(id)));
      const huntingPins = state.markers.filter((m) => (m.subcatKey || m.catId) === 'hunting' && Number.isFinite(m.wx) && Number.isFinite(m.wy));
      return animals.map((a) => {
        const h = normalizeHash(a.id);
        const sub =
          a.grade === 'unique'
            ? 'Unique Animals'
            : a.grade === 'rare'
              ? 'Rare Animals'
              : 'Named Wildlife';
        const nmLower = String(a.label || a.name || '').toLowerCase();
        const pin = huntingPins.find(p => p.gameHash === h) ||
          (nmLower && huntingPins.find(p => String(p.name || '').trim().toLowerCase() === nmLower));
        return {
          category: 'animals',
          hash: h,
          name: a.label || a.name || h,
          sub,
          autoDone: discoveredSet.has(h),
          markerRef: pin || undefined,
          markerSubcat: 'hunting',
          wx: pin ? pin.wx : undefined,
          wy: pin ? pin.wy : undefined,
          wz: pin && Number.isFinite(pin.wz) ? pin.wz : undefined
        };
      });
    }

    if (tabKey === 'story') {
      const t = window.LootI18n.t;
      const ru = window.LootI18n.getLang() === 'ru';
      const hide = document.getElementById('story-spoilers').checked;
      const records = ep.story || [];
      const completed = new Set(records.flatMap(row => row.ids));
      const catalog = ed.story || [];
      const known = new Set(catalog.flatMap(row => row.ids));
      return [...catalog, ...records.filter(row => !row.ids.some(id => known.has(id)))].map((row, i) => {
        const autoDone = row.ids.some(id => completed.has(id));
        const hidden = hide && !autoDone;
        return {category:'story', hash:row.ids[0], autoDone,
          name:hidden ? t('story_hidden') : (ru && row.ru || row.title),
          rawName:hidden ? '' : row.title,
          sub:row.chapter ? t('story_chapter') + ' ' + row.chapter : t('story_other'),
          order:(row.chapter || 99) * 1000 + i};
      });
    }

    if (tabKey === 'side_missions') {
      const missions = Array.isArray(ed.sideMissions) ? ed.sideMissions : [];
      const doneSet = new Set(
        (Array.isArray(ep.sideMissions) ? ep.sideMissions : [])
          .filter((sm) => sm && sm.state === 'done')
          .map((sm) => normalizeHash(sm.id))
      );
      const smPins = state.markers.filter((m) => (m.subcatKey || m.catId) === 'side-missions' && Number.isFinite(m.wx) && Number.isFinite(m.wy));
      return missions.map((sm) => {
        const h = normalizeHash(sm.id);
        const tl = String(sm.title || '').toLowerCase();
        const pin = smPins.find((p) => {
          const pn = String(p.name || '').toLowerCase();
          return pn === tl || pn.includes(tl) || tl.includes(pn);
        });
        return {
          category: 'side_missions',
          hash: h,
          name: sm.title,
          sub: sm.chapter != null ? `Chapter ${sm.chapter}` : sm.kind === 'objective' ? 'Objective' : 'Side Mission',
          autoDone: doneSet.has(h),
          markerRef: pin || undefined,
          markerSubcat: 'side-missions',
          wx: pin ? pin.wx : undefined,
          wy: pin ? pin.wy : undefined,
          wz: pin && Number.isFinite(pin.wz) ? pin.wz : undefined
        };
      });
    }

    return null;
  }

  function countCollectedInTab(tabKey) {
    if (tabKey === 'challenges') {
      const extItems = getExtendedTabItems('challenges') || [];
      const catDone = extItems.filter((it) => it.isChallengeCategory).reduce((acc, it) => acc + (it.done || 0), 0);
      const epTotal = Math.max(state.extendedProgress?.challenges?.done || 0,
        state.progressMap.get('challenges:total')?.count || 0);
      const liveCh = (state.liveChecklist?.counts && Number(state.liveChecklist.counts.challenges)) || 0;
      const manualKnown = extItems.filter((it) => !it.isChallengeCategory && itemDone(it)).length;
      const total = Number(state.extendedData?.challenges?.of || 80);
      return { done: Math.min(total, Math.max(catDone, epTotal, liveCh, manualKnown)), total };
    }
    if (tabKey === 'trophies' || tabKey === 'animals' || tabKey === 'side_missions') {
      const extItems = getExtendedTabItems(tabKey) || [];
      let done = 0;
      for (const it of extItems) {
        if (itemDone(it)) done += 1;
      }
      return { done, total: extItems.length };
    }
    const items = getExtendedTabItems(tabKey) || state.catalog[tabKey] || [];
    let done = 0;
    for (const it of items) {
      if (isItemCollected(tabKey, it.hash)) done += 1;
    }
    return { done, total: items.length };
  }

  function cardSetCompletionCount() {
    // Collected variants, their alternate map locations, and manual map marks
    // are not evidence that the game awarded a complete card set.
    const manual=state.progressMap.get('checklist:cardsets');
    const valid=n=>Number.isInteger(n)&&n>=0&&n<=18;
    if((manual?.source==='manual'||manual?.source==='import')&&valid(manual.count))return manual.count;
    const actual=state.extendedProgress?.cardSetsCompleted;
    return state.gameSync&&valid(actual)?actual:null;
  }

  function playlistCompletionCount() {
    const manual = state.progressMap.get('checklist:playlists');
    const validCount = n => Number.isInteger(n) && n >= 0 && n <= 2;
    if ((manual?.source==='manual'||manual?.source==='import')&&validCount(manual.count)) return manual.count;
    if (!state.gameSync) return null;
    const evidence = state.extendedProgress?.playlistCompletion;
    if (!evidence || typeof evidence !== 'object') return null;
    const proofs = [evidence.sniper, evidence.vault].filter(n => n === 0 || n === 1);
    return proofs.length ? proofs.filter(n=>n===1).length : null;
  }

  // The actual 100% objectives are the game menu's named stats, not map pin
  // visibility, manual marks, category counters or catalog inventory rows.
  const CHECKLIST_COUNTERS = new Set(['optionaltasks','gangs','bankjobs','paydayloans','smashngrabs','stickups',
    'narcotics','jewelry','markedbills','vaults','vehiclesfenced','kenton','meditation','races','racechallenges',
    'shootingranges','videogames','pool','minigolf','drones','stunts','challenges','bret','vehicles','weapons','animals']);
  const CHECKLIST_PERCENT_COUNTS = new Set(['waink','underwater','magazines','styles']);
  const CHECKLIST_FIXED_MAX = {meditation:18,racechallenges:13,shootingranges:42,videogames:4,pool:7,minigolf:2,drones:42,challenges:80,bret:15};
  function checklistLine(key) {
    const lines=state.liveChecklist?.checklist?.lines;
    if (!state.gameSync || !Array.isArray(lines)) return null;
    const matches=lines.filter(line=>line?.key===key);
    return matches.length===1 ? matches[0] : null;
  }
  function exactChecklistCount(key) {
    if (!state.gameSync) return null;
    const count=state.liveChecklist?.counts?.[key],source=state.liveChecklist?.countSources?.[key];
    if (source!=='native'&&source!=='save_counter') return null;
    return Number.isSafeInteger(count)&&count>=0 && (!Object.hasOwn(CHECKLIST_FIXED_MAX,key)||count<=CHECKLIST_FIXED_MAX[key])?count:null;
  }
  function savedPercentCount(key) {
    const line=checklistLine(key);
    return line?.source==='percent'&&Number.isInteger(line.count)&&line.count>=0&&Number.isInteger(line.of)&&line.count<=line.of?line.count:null;
  }
  function scoredHoopCount() {
    const scores=state.extendedProgress?.scoredHoops;
    return state.gameSync&&Array.isArray(scores)&&scores.length<=100&&scores.every(n=>Number.isInteger(n)&&n>=0&&n<100)&&new Set(scores).size===scores.length?scores.length:null;
  }
  function flamingoCompletionCount() {
    if(!state.gameSync)return null;
    const saved=state.extendedProgress?.flamingosCompleted;
    if(Number.isInteger(saved)&&saved>=0&&saved<=125)return saved;
    const hashes=new Set();
    for(const marker of state.markers)if(marker.subcatKey==='flamingos'&&state.reviewedCompletion.found.has(marker.id)) {
      const hash=state.reviewedCompletion.bindings[marker.id];
      if(/^[0-9a-f]{8}$/.test(hash||''))hashes.add(hash);
    }
    // Without a complete save proof, no observed positive is not a proven zero.
    return hashes.size||null;
  }
  function computeThresholdCurrent(threshold) {
    const key=String(threshold.key||'').toLowerCase();
    if(key==='story') {
      const line=checklistLine('story');
      return line?.source==='percent'&&Number.isFinite(line.pct)&&line.pct>=0&&line.pct<=100?line.pct:null;
    }
    if(key==='cardsets')return cardSetCompletionCount()??0;
    if(key==='playlists')return playlistCompletionCount()??0;
    if(key==='hoops')return scoredHoopCount();
    if(key==='flamingos')return flamingoCompletionCount();
    if(CHECKLIST_COUNTERS.has(key))return exactChecklistCount(key);
    if(CHECKLIST_PERCENT_COUNTS.has(key))return savedPercentCount(key);
    return null;
  }

  function formatThresholdValue(val, unit) {
    if (val==null) return '—';
    const n = Math.round(Number(val || 0));
    if (unit === 'dollars') {
      return n >= 1000 ? `$${Math.round(n / 1000)}k` : `$${n}`;
    }
    if (unit === 'percent') {
      return Number(Number(val).toFixed(2))+'%';
    }
    return String(n);
  }

  function renderThresholdsAndOverall() {
    const list = document.getElementById('thresholds-list');
    if (!list) return;

    if (!state.thresholds.length) {
      list.innerHTML = window.LootI18n.ui("<div class=\"empty-hint\">No thresholds loaded.</div>");
      return;
    }

    list.innerHTML = '';
    let weightedSum = 0;
    let weightTotal = 0, unknownCount=0;

    for (const t of state.thresholds) {
      const req = Math.max(1, Number(t.required_for_100 || 1));
      const cur = computeThresholdCurrent(t);
      const unknown=cur==null||(t.key==='cardsets'&&cardSetCompletionCount()==null)||(t.key==='playlists'&&playlistCompletionCount()==null);
      const partialFlamingos=t.key==='flamingos'&&!unknown&&!Number.isInteger(state.extendedProgress?.flamingosCompleted);
      if(unknown||partialFlamingos)unknownCount++;
      const ratio = unknown?0:Math.min(1, cur / req);
      const w = Number(t.weight) > 0 ? Number(t.weight) : 1;
      weightedSum += ratio * w;
      weightTotal += w;

      const curTxt = (partialFlamingos?'≥ ':'')+formatThresholdValue(unknown?null:cur, t.unit);
      const reqTxt = formatThresholdValue(req, t.unit);

      const item = document.createElement('div');
      item.className = 'threshold-item';
      item.innerHTML = `
        <div class="threshold-top">
          <span class="threshold-name" title="${escapeHtml(window.LootI18n.ui(t.category))}">${escapeHtml(window.LootI18n.ui(t.category))}</span>
          <span class="threshold-nums ${ratio >= 1 ? 'done' : ''}">${curTxt}/${reqTxt}</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width: ${(ratio * 100).toFixed(1)}%"></div>
        </div>
      `;
      if (t.key === 'playlists') {
        const counter = document.createElement('select');
        counter.id = 'playlist-count';
        counter.setAttribute('aria-label', t.category);
        counter.title = window.LootI18n?.t('playlist_count') || t.category;
        counter.add(new Option('—', ''));
        for (let n = 0; n <= Math.min(req,2); n++) counter.add(new Option(String(n), String(n)));
        const hasCount = playlistCompletionCount() != null;
        counter.value = hasCount ? String(cur) : '';
        const counterProfile = window.VodkaDB.getActiveProfileId();
        counter.addEventListener('change', () => {
          if (progressEditsBlocked() || counterProfile !== window.VodkaDB.getActiveProfileId()) {
            counter.value = hasCount ? String(cur) : '';
            return;
          }
          const record = {
            itemKey: 'checklist:playlists', category: 'checklist', item_hash: 'playlists',
            count: counter.value === '' ? null : Number(counter.value), source: 'manual',
            slotId:state.gameSync ? state.slotId : 'offline', updatedAt:Date.now()
          };
          rememberManualRow(record);
          state.progressMap.set(record.itemKey, record);
          window.VodkaDB.setProgressItem(record).catch(() => showToast(window.LootI18n.ui("Could not save playlist count")));
          renderThresholdsAndOverall();
        });
        item.querySelector('.threshold-nums').replaceChildren(counter, '/' + reqTxt);
      }
      list.appendChild(item);
    }

    const storedPct = state.gameSync?state.liveChecklist?.checklist?.overall?.stored:null;
    const storedValid=Number.isFinite(storedPct)&&storedPct>=0&&storedPct<=100;
    const overallPct = storedValid ? storedPct : (weightTotal > 0 ? (weightedSum / weightTotal) * 100 : 0);
    const pctEl = document.getElementById('overall-pct');
    const barEl = document.getElementById('overall-bar');
    if (pctEl) {
      const lowerBound=!storedValid&&unknownCount>0;
      pctEl.textContent = `${lowerBound?'≥ ':''}${overallPct.toFixed(1)}%`;
      const lang=window.LootI18n?.getLang?.();
      pctEl.title=lowerBound?(lang==='ru'?'Подтверждённый минимум; прочерк означает отсутствие данных.':lang==='it'?'Minimo confermato; un trattino indica dati mancanti.':window.LootI18n.ui('Confirmed lower bound; a dash means evidence unavailable.')):'';
    }
    if (barEl) barEl.style.width = `${overallPct.toFixed(1)}%`;
  }

  let renderedGroups, renderedLanguage;
  function renderSavedCollection() {
    const panel = document.getElementById('saved-collection');
    const groups = state.gameSync && state.extendedProgress?.collection;
    const { t, getLang } = window.LootI18n;
    if (renderedGroups === groups && renderedLanguage === getLang()) return;
    renderedGroups = groups;
    renderedLanguage = getLang();
    const body = panel.querySelector('div');
    const expanded = new Set([...body.querySelectorAll('details[open]')].map(el => el.dataset.group));
    body.replaceChildren();
    panel.hidden = !groups;
    if (!groups) {
      panel.open = false;
      panel.querySelector('summary').textContent = '';
      return;
    }
    body.textContent = t('collection_note');
    let total = 0;
    for (const group of ['people', 'animals', 'vehicles', 'weapons', 'equipment']) {
      const entries = group === 'vehicles'
        ? [...new Map((groups.vehicles || []).filter(e => state.catalog.vehicles.some(v => v.hash === progressId(group,e.id)))
            .map(e => [progressId(group,e.id),e])).values()]
        : group === 'weapons' ? (groups.weapons || []).filter(e=>state.catalog.weapons.some(w=>w.hash===normalizeHash(e.id)) && itemDone({category:'weapons',hash:normalizeHash(e.id)}))
        : groups[group] || [];
      total += entries.length;
      const section = document.createElement('details');
      section.dataset.group = group;
      section.open = expanded.has(group);
      const heading = document.createElement('summary');
      const key = ['people', 'equipment'].includes(group) ? 'collection_' + group : 'tab_' + group;
      heading.textContent = t(key) + ' (' + entries.length + ')';
      section.append(heading);
      for (const entry of entries) {
        const row = document.createElement('div');
        row.textContent = entry.label;
        row.title = '0x' + entry.id;
        section.append(row);
      }
      body.append(section);
    }
    panel.querySelector('summary').textContent = t('collection_title') + ' (' + total + ')';
  }

  let gallery;
  const pickupKey = 'lootgoblin.pickupPlaces.v1';
  const pointKey = 'lootgoblin.pickupPoints.v1';
  let pickupPoints = {};
  try {
    const points = JSON.parse(localStorage.getItem(pointKey));
    if (points && typeof points==='object' && !Array.isArray(points)) pickupPoints = points;
  } catch { /* Ignore malformed local observations. */ }
  let pickupPlaces = {};
  try {
    const saved = JSON.parse(localStorage.getItem(pickupKey));
    if (saved && typeof saved==='object' && !Array.isArray(saved)) {
      // Older versions assumed only one figure at the Belpoint dock.
      pickupPlaces = Object.fromEntries(Object.entries(saved).filter(([,id])=>id!=='cy67h64j'));
    }
  } catch { /* Optional local mapping cache. */ }

  let bindCollectible;
  function rememberPickup(item,event) {
    if (!state.gameSync || item?.category!=='collectibles' || state.reviewedCompletion.hashes.has(item.hash)) return;
    const point = window.CollectionUI.pickupPoint(item,event);
    const groupKey = window.CollectionUI.collectibleGroup(item);
    const details = state.extendedData?.collectionDetails;
    const group = details?.[groupKey];

    // Never let proximity replace a scenario ID, a card ID or a story shape.
    const known = details?.[groupKey]?.items?.[item.hash];
    if (known?.worldGroup || known?.markerId || item.placeId || (groupKey==='coins' && known)) return;

    // Live position correction (e.g. Ahol Street Art where game ID order differs from map order)
    if (point && !known?.inferred &&
        (groupKey === 'street' || !pickupPlaces[item.hash])) {
      const subcatMap = {
        flamingos:'flamingos', street:'street-art', rocks:'meteorites', coins:'doubloons',
        kenton:'kenton', watches:'watches', books:'book-swaps', style:'style-magazines',
        magazines:'reading', wyman:'wyman'
      };
      // An unknown pickup ID confirms the item, not an unrelated map pin.
      const targetSubcat = subcatMap[groupKey];
      if (targetSubcat) {
        const nearPins = state.markers
          .filter((m) => !isReviewedPin(m) && m.subcatKey === targetSubcat && Number.isFinite(m.wx) && Number.isFinite(m.wy))
          .map((m) => ({ m, d: Math.hypot(event.pos.x - m.wx, event.pos.y - m.wy) }))
          .filter((x) => x.d <= 25)
          .sort((a, b) => a.d - b.d);
        if (nearPins.length === 1 || (nearPins.length > 1 && nearPins[0].d * 2 <= nearPins[1].d)) {
          const realPin = nearPins[0].m;
          if (realPin && pickupPlaces[item.hash] !== realPin.id) {
            for (const other of state.markers) {
              if (!isReviewedPin(other) && other !== realPin && other.subcatKey === targetSubcat && other.gameHash === item.hash) {
                other.gameHash = '';
                const wrongPk = makeItemKey(other.category || 'collectibles', normalizeHash(other.id || other.name));
                if (state.progressMap.get(wrongPk)?.source === 'server') {
                  state.progressMap.delete(wrongPk);
                }
              }
            }
            pickupPlaces[item.hash] = realPin.id;
            realPin.gameHash = item.hash;
            realPin.category = 'collectibles';
            bindCollectible?.(item);
            try { localStorage.setItem(pickupKey, JSON.stringify(pickupPlaces)); }
            catch { /* In-memory matching is still available. */ }
            gallery?.rebuild();
            return;
          }
        }
      }
    }

    if ((!known?.inferred && pickupPlaces[item.hash]) || !point) return;
    const id = window.CollectionUI.pickupPlace(item,event,details);
    const linked = id && !Object.values(pickupPlaces).includes(id);
    if (linked) {
      pickupPlaces[item.hash] = id;
      bindCollectible?.(item);
    } else {
      if (group?.items?.[item.hash]?.inferred) {
        if (pickupPoints[item.hash] && !window.CollectionUI.verifiedEntry(group,item.hash,pickupPoints[item.hash]).inferred) return;
        if (window.CollectionUI.verifiedEntry(group,item.hash,point).inferred) return;
        pickupPoints[item.hash] = point;
        bindCollectible?.(item);
      } else {
        if (pickupPoints[item.hash] || Object.values(details || {}).some(g=>g.items?.[item.hash])) return;
        pickupPoints[item.hash] = point;
      }
    }
    try { localStorage.setItem(linked ? pickupKey : pointKey,JSON.stringify(linked ? pickupPlaces : pickupPoints)); }
    catch { /* In-memory matching is still available. */ }
    gallery?.rebuild();
  }
  function renderStoryStatus() {
    const t = window.LootI18n.t;
    const story = state.extendedProgress?.story;
    const pct = state.liveChecklist?.checklist?.lines?.find(line => line.key === 'story')?.pct;
    const count = story?.reduce((sum, item) => sum + item.ids.length, 0);
    document.getElementById('tab-cnt-story').textContent = Number.isFinite(pct)
      ? Number(pct.toFixed(2)) + '%' : count ?? '—';
    document.getElementById('story-options').hidden = state.activeTab !== 'story';
    document.getElementById('story-note').textContent = story ? t('story_records') + ' · ' + count : t('story_missing');
  }

  function updateTabCounts() {
    renderStoryStatus();
    gallery?.refresh();
    renderSavedCollection();
    for (const tabKey of [
      'collectibles',
      'vehicles',
      'gang_operations',
      'robberies',
      'weapons',
      'challenges',
      'trophies',
      'animals',
      'side_missions'
    ]) {
      const local = state.zone && !['challenges','trophies'].includes(tabKey) ? localCatalog(tabKey) : null;
      const { done, total } = local ? {done:local.filter(it=>itemDone(it)).length,total:local.length} : countCollectedInTab(tabKey);
      const el = document.getElementById(`tab-cnt-${tabKey}`);
      if (el) el.textContent = `${done}/${total}`;
    }
  }

  function updateCatalogSubcatDropdown() {
    const sel = document.getElementById('catalog-subcat-filter');
    if (!sel) return;
    const items = localCatalog(state.activeTab);
    const counts = new Map();
    for (const it of items) {
      const key = String(it.sub || 'Other').trim();
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const sorted = Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    sel.innerHTML =
      `<option value="all">${escapeHtml(window.LootI18n.t("map_all"))} (${items.length})</option>` +
      sorted
        .map(([k, n]) => `<option value="${escapeHtml(k)}">${escapeHtml(window.LootI18n.ui(k))} (${n})</option>`)
        .join('');
    if (state.subcatFilter !== 'all' && !counts.has(state.subcatFilter)) {
      state.subcatFilter = 'all';
    }
    sel.value = state.subcatFilter;
  }

  function catalogDestination(item, markers) {
    if (item.markerRef) return item.markerRef;
    if (item.placeId) {
      const exact = markers.find(m => m.id === item.placeId);
      if (exact) return exact;
    }
    // A shared unlock hash does not identify a spawn. Keep the row's coordinates
    // when several pins occupy the same spot or the requested floor is missing.
    const hash = item.hash && normalizeHash(item.hash);
    const candidates = markers.filter(m =>
      Number.isFinite(m.wx) && Number.isFinite(m.wy) &&
      Math.abs(m.wx - item.wx) < 0.05 && Math.abs(m.wy - item.wy) < 0.05 &&
      (!Number.isFinite(item.wz) || (Number.isFinite(m.wz) && Math.abs(m.wz - item.wz) < 0.05)) &&
      (!item.markerSubcat || (m.subcatKey || m.catId) === item.markerSubcat));
    if (candidates.length === 1) return candidates[0];
    const matching = hash && candidates.filter(m => m.gameHash && normalizeHash(m.gameHash) === hash);
    return matching?.length === 1 ? matching[0] : null;
  }

  function renderCatalogTable(resetLimit = false) {
    const tbody = document.getElementById('catalog-tbody');
    if (!tbody) return;
    renderStoryStatus();
    const details = document.getElementById('unknown-finds');
    if (details) {
      const known = new Set(getExtendedTabItems('collectibles').map(item => item.hash));
      const extra = state.activeTab === 'collectibles' ? [...state.progressMap.values()]
        .filter(p => ['save_parser', 'backup'].includes(p.source) && p.category === 'collectibles' && p.collected &&
          /^[0-9a-f]{8}$/i.test(p.item_hash) && !known.has(p.item_hash))
        .map(p => '0x' + p.item_hash) : [];
      details.hidden = !extra.length;
      details.querySelector('summary').textContent = window.LootI18n.t('unknown_finds') + ' (' + extra.length + ')';
      details.querySelector('code').textContent = extra.join(' ');
    }
    if (resetLimit) {
      state.renderedRowsLimit = 300;
      const wrap = document.querySelector('.catalog-table-wrap');
      if (wrap) wrap.scrollTop = 0;
    }

    const items = localCatalog(state.activeTab);
    const q = state.searchQuery.trim().toLowerCase();

    const filtered = items.filter((item) => {
      const collected = itemDone(item);
      if (state.statusFilter === 'collected' && !collected) return false;
      if (state.statusFilter === 'remaining' && collected) return false;
      if (state.subcatFilter && state.subcatFilter !== 'all') {
        if (String(item.sub || 'Other').trim() !== state.subcatFilter) return false;
      }
      if (q) {
        const hay = `${item.name} ${window.LootI18n.pinLabel(item.name)} ${item.rawName || ''} ${item.sub} ${item.desc || ''} ${item.hash}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      tbody.innerHTML = window.LootI18n.ui("<tr><td colspan=\"4\" class=\"empty-hint\">No matching items.</td></tr>");
      return;
    }

    // Group cleanly by subcategory so Collectibles/Vehicles/etc. are never jumbled together
    const sorted = [...filtered].sort((a, b) => {
      if (a.category === 'story') return a.order - b.order;
      if (a.isChallengeCategory && !b.isChallengeCategory) return -1;
      if (!a.isChallengeCategory && b.isChallengeCategory) return 1;
      if (a.isChallengeCategory && b.isChallengeCategory) return 0;
      const sc = String(a.sub || '').localeCompare(String(b.sub || ''));
      if (sc !== 0) return sc;
      return String(a.name || '').localeCompare(String(b.name || ''), undefined, { numeric: true });
    });

    const limit = Math.max(300, state.renderedRowsLimit || 300);
    const slice = sorted.slice(0, limit);
    const frag = document.createDocumentFragment();
    let lastGroup = null;

    for (const item of slice) {
      const groupName = String(item.sub || 'Other').trim();
      if (groupName !== lastGroup) {
        lastGroup = groupName;
        const gtr = document.createElement('tr');
        gtr.className = 'catalog-group-row';
        const gtd = document.createElement('td');
        gtd.colSpan = 4;
        gtd.textContent = window.LootI18n.ui(groupName);
        gtr.appendChild(gtd);
        frag.appendChild(gtr);
      }

      const collected = itemDone(item);
      const tr = document.createElement('tr');
      if (collected) tr.classList.add('is-collected');

      const tdCheck = document.createElement('td');
      tdCheck.className = 'col-check';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = collected;
      cb.setAttribute('aria-label', `${window.LootI18n.ui('Mark ')}${window.LootI18n.pinLabel(item.name)}`);
      if (item.isChallengeCategory || item.category === 'story') {
        cb.disabled = true;
        cb.title = window.LootI18n.ui("Live in-game & save progress");
      } else {
        cb.addEventListener('change', async () => {
          if (progressEditsBlocked()) { cb.checked = itemDone(item); return; }
          const next = cb.checked;
          cb.checked = collected;
          cb.disabled = true;
          await toggleItemProgress(item, next, 'manual');
          cb.checked = itemDone(item);
          cb.disabled = false;
        });
      }
      tdCheck.appendChild(cb);

      const tdName = document.createElement('td');
      tdName.className = 'item-name';
      const iconKind = getCatalogIconKind(item);
      const iconSvg = window.GTA6Icons ? window.GTA6Icons.getIconSvg(iconKind) : '';
      let extraHtml = '';
      if (item.isChallengeCategory) {
        const pct = item.of > 0 ? Math.min(100, Math.round((item.done / item.of) * 100)) : 0;
        extraHtml = `<div class="ext-prog-bar"><div class="ext-prog-fill" style="width:${pct}%"></div></div>`;
      } else if (item.desc) {
        extraHtml = `<div class="muted" style="font-size:11px;margin-top:2px;">${escapeHtml(window.LootI18n.getLang() === 'pt' ? window.LootI18n.ui(item.desc) : item.desc)}</div>`;
      }
      tdName.innerHTML = `<span class="cat-row-title"><span class="cat-row-icon">${iconSvg}</span><span>${escapeHtml(window.LootI18n.pinLabel(item.name))}</span></span>${extraHtml}`;

      const tdSub = document.createElement('td');
      const badge = document.createElement('span');
      if (item.grade) {
        badge.className = `trophy-badge trophy-${item.grade}`;
        badge.textContent = window.LootI18n.ui(item.grade.toUpperCase());
      } else if (item.isChallengeCategory) {
        badge.className = 'cat-badge';
        badge.textContent = `${item.done}/${item.of}`;
      } else {
        badge.className = 'cat-badge';
        badge.textContent = window.LootI18n.getLang() === 'pt' ? window.LootI18n.ui(item.sub) : item.sub;
      }
      tdSub.appendChild(badge);

      const tdMap = document.createElement('td');
      tdMap.className = 'col-map';
      if (Number.isFinite(item.wx) && Number.isFinite(item.wy)) {
        const jumpBtn = document.createElement('button');
        jumpBtn.type = 'button';
        jumpBtn.className = 'btn-jump-map';
        jumpBtn.title = window.LootI18n.ui("Show on map");
        jumpBtn.textContent = '⌖';
        jumpBtn.addEventListener('click', () => {
          let targetMarker = catalogDestination(item, state.markers);
          if (!targetMarker) {
            targetMarker = {
              id: item.placeId || item.hash || `${state.activeTab}_${item.name}`,
              name: item.name || item.rawName || 'Location',
              subtitle: item.sub || '',
              desc: '',
              gameHash: item.hash || '',
              category: state.activeTab || 'collectibles',
              sectionTitle: String(state.activeTab || 'collectibles').toUpperCase(),
              catId: item.markerSubcat || '',
              subcatKey: item.markerSubcat || '',
              catName: item.sub || state.activeTab || 'Item',
              wx: item.wx,
              wy: item.wy,
              wz: Number.isFinite(item.wz) ? item.wz : null,
              x: (item.wx - LAND_WORLD.xMin) / (LAND_WORLD.xMax - LAND_WORLD.xMin),
              y: (LAND_WORLD.yMax - item.wy) / (LAND_WORLD.yMax - LAND_WORLD.yMin)
            };
          }
          jumpToMapMarker(targetMarker, 3.5);
        });
        tdMap.appendChild(jumpBtn);
      } else {
        tdMap.innerHTML = '<span class="muted">—</span>';
      }

      tr.append(tdCheck, tdName, tdSub, tdMap);
      frag.appendChild(tr);
    }

    if (sorted.length > slice.length) {
      const moreTr = document.createElement('tr');
      moreTr.className = 'catalog-more-row';
      const moreTd = document.createElement('td');
      moreTd.colSpan = 4;
      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'btn btn-sm';
      moreBtn.textContent = `${window.LootI18n.ui("Show more (")}${slice.length} / ${sorted.length})`;
      moreBtn.addEventListener('click', () => {
        state.renderedRowsLimit = (state.renderedRowsLimit || 300) + 400;
        renderCatalogTable(false);
      });
      moreTd.appendChild(moreBtn);
      moreTr.appendChild(moreTd);
      frag.appendChild(moreTr);
    }

    tbody.innerHTML = '';
    tbody.appendChild(frag);
  }

  const manualPins = new Map();
  // Only the active playthrough's ordinary manual rows are projected into
  // the existing map/catalog keys. Inactive rows remain available for backups.
  const scopedManualRows = new Map();
  // Automatic imports are cached per loaded profile. A temporary switch to
  // another save must not permanently evict the imported rows from the map.
  const importedRows = new Map();
  function isOrdinaryManual(row) {
    return row?.source==='manual' && row.category!=='encounters' && row.category!=='visits' &&
      typeof row.itemKey==='string' && !row.itemKey.startsWith('encounters:') && !row.itemKey.startsWith('missions:random-event-');
  }
  const manualIdentity = row=>JSON.stringify([row.itemKey,row.slotId||null]);
  function rememberManualRow(row) {
    if(isOrdinaryManual(row))scopedManualRows.set(manualIdentity(row),row);
  }
  function loadProgressRow(row) {
    if(isOrdinaryManual(row))rememberManualRow(row);
    else if(row.source==='backup')importedRows.set(manualIdentity(row),row);
    else state.progressMap.set(row.itemKey,row);
  }
  function activateImportedRows(slot,sync) {
    const wanted=sync?(slot||null):null;
    for(const [key,row] of state.progressMap)
      if(row.source==='backup' && (row.slotId||null)!==wanted)state.progressMap.delete(key);
    for(const row of importedRows.values())
      if((row.slotId||null)===wanted && !state.progressMap.has(row.itemKey))state.progressMap.set(row.itemKey,row);
  }
  function activateManualRows(slot=state.slotId,sync=state.gameSync) {
    for(const [key,row] of state.progressMap)if(isOrdinaryManual(row))state.progressMap.delete(key);
    const wanted=sync?(slot||null):'offline';
    activateImportedRows(slot,sync);
    for(const row of scopedManualRows.values())if((row.slotId||null)===wanted)state.progressMap.set(row.itemKey,row);
  }
  const encounterPins = new Map(), encounterRevisions = new Map();
  let encounterGroupsByPin=new Map(), encounterAutoStates=Object.create(null), encounterGroupsSignature='';
  let encounterUiGeneration = 0;
  let backupScopeGeneration = 0;
  function applyEncounterGroups(raw,states) {
    const groups=Array.isArray(raw)?raw:[], groupCounts=new Map(), memberCounts=new Map(), next=new Map(), auto=Object.create(null);
    const validObject=x=>x&&typeof x==='object'&&!Array.isArray(x);
    for(const group of groups){
      if(!validObject(group))continue;
      groupCounts.set(group.id,(groupCounts.get(group.id)||0)+1);
      for(const pin of Array.isArray(group.pins)?group.pins:[]){
        if(validObject(pin))memberCounts.set(pin.id,(memberCounts.get(pin.id)||0)+1);
      }
    }
    const identity=[];
    for(const group of groups){
      if(!validObject(group)||typeof group.id!=='string'||!/^[a-z0-9][a-z0-9._:-]{0,127}$/.test(group.id)||
          groupCounts.get(group.id)!==1||typeof group.name!=='string'||!group.name.trim()||
          typeof group.auto!=='boolean'||!Array.isArray(group.pins)||group.pins.length<2||group.pins.length>100)continue;
      const pins=[];
      for(const row of group.pins){
        const pin=validObject(row)&&encounterPins.get(row.id);
        if(!pin||memberCounts.get(row.id)!==1||row.name!==pin.name||typeof row.desc!=='string'||row.desc!==pin.desc||
            !Array.isArray(row.xyz)||row.xyz.length!==3||!row.xyz.every(Number.isFinite)||
            ![pin.wx,pin.wy].every((v,i)=>Number.isFinite(v)&&Math.abs(v-row.xyz[i])<=0.01)||
            // These raw map rows omit real Z. The server independently checks
            // the derived display elevation; do not invent a physical height.
            (pin.wz!=null&&(!Number.isFinite(pin.wz)||Math.abs(pin.wz-row.xyz[2])>0.01)))break;
        pins.push(pin);
      }
      if(pins.length!==group.pins.length)continue;
      const bound={id:group.id,name:group.name,pins,auto:group.auto};
      for(const pin of pins)next.set(pin.id,bound);
      identity.push({id:group.id,name:group.name,pins:pins.map(p=>p.id),auto:group.auto});
      if(group.auto&&validObject(states)&&Object.hasOwn(states,group.id)&&(states[group.id]===1||states[group.id]===2))auto[group.id]=states[group.id];
    }
    const signature=JSON.stringify(identity);
    if(signature!==encounterGroupsSignature){
      encounterUiGeneration++;
      if(state.pinPopup&&isEncounter(state.pinPopup.pin))state.map?.closePopup?.();
    }
    encounterGroupsSignature=signature;
    encounterGroupsByPin=next;
    encounterAutoStates=auto;
  }
  function validEncounterAffected(pin,data){
    const group=encounterGroup(pin), expected=encounterMembers(pin).map(p=>p.id);
    return data.encounterGroupId===(group?.id) && Array.isArray(data.affectedIds) &&
      data.affectedIds.length===expected.length && new Set(data.affectedIds).size===expected.length &&
      expected.every(id=>data.affectedIds.includes(id));
  }
  function putAllEncounterStatuses(pin,status,ctx=manualContext()) {
    for(const member of encounterMembers(pin))putEncounterStatus(member,status,ctx);
  }
  function makeEncounterRecord(pin,status,ctx) {
    const id = normalizeHash(pin.id);
    return {
      itemKey:window.VodkaDB.encounterManualKey(id,ctx.slot,ctx.gameSync),
      category:'encounters', item_hash:id, item_name:pin.name,
      encounterStatus:status, collected:status===2, source:'manual',
      slotId:ctx.gameSync ? ctx.slot : 'offline', updatedAt:Date.now()
    };
  }
  function putEncounterStatus(pin,status,ctx=manualContext()) {
    const record = makeEncounterRecord(pin,status,ctx);
    state.progressMap.set(record.itemKey,{...record, encounterAuthority:'server'});
    return record;
  }
  function refreshEncounterUi(pin) {
    const open=state.pinPopup?.pin;
    if (open && encounterMembers(pin).includes(open)) {
      const select = state.pinPopup.popup.getElement()?.querySelector('.gta6-encounter-status-select');
      if (select) {
        select.value = String(encounterStatus(open));
        select.closest('.gta6-encounter-status').dataset.status = select.value;
      }
      if (shouldHideFoundMarker(open)) state.map?.closePopup?.(state.pinPopup.popup);
    }
    state.refreshSidebarCounts?.();
    renderMarkers();
  }
  async function changeEncounterStatus(pin,status) {
    if (progressEditsBlocked() || !validEncounterStatus(status) || encounterPins.get(normalizeHash(pin.id)) !== pin) return;
    if (status === encounterStatus(pin)) return;
    const ctx = manualContext(), id = normalizeHash(pin.id), generation = encounterUiGeneration;
    const sameScope = () => ctx.profile === window.VodkaDB.getActiveProfileId() &&
      ctx.gameSync === state.gameSync && ctx.slot === (state.slotId || null) &&
      generation === encounterUiGeneration && (!localDashboard || ctx.scopeVersion === state.encounterScopeVersion) &&
      !progressEditsBlocked();
    const revisions = new Map(encounterMembers(pin).map(p=>[p.id,encounterRevisions.get(p.id)||0]));
    try {
      if (localDashboard) {
        // The server owns local/native manual progress. Do not write an
        // optimistic state into another profile or stale slot.
        const data = await manualRequest('pin-toggle',{...ctx,id,encounterStatus:status,found:status===2});
        if (!sameScope() || data.scopeVersion !== ctx.scopeVersion || data.id !== pin.id || data.encounterStatus !== status || data.found !== (status===2)) return;
        if(!validEncounterAffected(pin,data))throw Error('Encounter identity changed');
        // A newer WS echo/correction on any alternative must not be overwritten.
        if ([...revisions].every(([member,revision])=>(encounterRevisions.get(member)||0)===revision))putAllEncounterStatuses(pin,status,ctx);
      } else {
        // Remote Companion retains device-local manual marks, scoped by save
        // and profile as before. Distinct slots never overwrite each other.
        const records=encounterMembers(pin).map(member=>makeEncounterRecord(member,status,ctx));
        await window.VodkaDB.bulkSetProgress(records,[],ctx.profile);
        if (!sameScope()) return;
        for(const record of records)state.progressMap.set(record.itemKey,record);
      }
      refreshEncounterUi(pin);
    } catch {
      if (!localDashboard) manualWarning();
      else if (sameScope()) {
        // A stale generation (such as a reset in another window) is a
        // rejected write. Recover authoritative status instead of replaying.
        refreshManualOnSnapshot = true;
        if (state.ws?.readyState === WebSocket.OPEN) state.ws.send(JSON.stringify({type:'get_state'}));
      }
    }
  }
  let manualQueue = Promise.resolve();
  let snapshotRevision = 0;
  let refreshManualOnSnapshot = false;
  function progressEditsBlocked() { return state.switchingProfile || state.syncingSlot; }
  function manualContext() {
    return { profile: window.VodkaDB.getActiveProfileId(), slot: state.slotId || null, gameSync: state.gameSync, scopeVersion:state.encounterScopeVersion };
  }
  function manualWarning() {
    showToast(window.LootI18n?.getLang() === 'ru' ? 'Не удалось синхронизировать отметки' : window.LootI18n.ui('Could not sync map marks'));
  }
  function manualRequest(endpoint, payload) {
    const run = manualQueue.then(async () => {
      const res = await fetch('/api/overlay/' + endpoint, {
        method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(payload)
      });
      if (!res.ok) throw new Error('Manual progress HTTP ' + res.status);
      return res.json();
    });
    manualQueue = run.catch(manualWarning);
    return run;
  }
  function indexManualPins() {
    manualPins.clear();
    encounterPins.clear();
    for (const pin of state.markers) {
      if (!pin.id || pin.custom) continue;
      if (isEncounter(pin)) { encounterPins.set(normalizeHash(pin.id),pin); continue; }
      if (pin.previousCategory === 'collectibles') manualPins.set(makeItemKey('collectibles', pin.id), pin);
      for (const hash of (isReviewedPin(pin)?[pin.id]:[pin.id,pin.gameHash])) {
        if (!hash) continue;
        for (const cat of [pin.category || 'landmarks', getPinCatalogCategory(pin)]) {
          manualPins.set(makeItemKey(cat, hash), pin);
        }
      }
    }
  }
  function applyManualMarks(marks) {
    for (const [itemKey, pin] of manualPins) {
      const id = normalizeHash(pin.id), gh = normalizeHash(pin.gameHash);
      const value = isReviewedPin(pin) ? marks[id] ?? marks[normalizeHash(state.reviewedCompletion.legacyBindings[pin.id])] : marks[gh] ?? marks[id];
      if (typeof value !== 'boolean') continue;
      const split = itemKey.indexOf(':');
      state.progressMap.set(itemKey, {
        itemKey, category:itemKey.slice(0,split), item_hash:itemKey.slice(split+1),
        item_name:pin.name, collected:value, source:'manual', slotId:state.gameSync ? state.slotId : 'offline', updatedAt:Date.now()
      });
    }
  }
  function applyEncounterMarks(marks,statuses,ctx=manualContext(),replace=false) {
    for (const [id,pin] of encounterPins) {
      const key = window.VodkaDB.encounterManualKey(id,ctx.slot,ctx.gameSync);
      if (replace) {
        state.progressMap.delete(key);
        for (const legacy of [makeItemKey(pin.category || 'missions',id),makeItemKey('encounters',id)]) {
          if ((state.progressMap.get(legacy)?.slotId || null) === (ctx.gameSync ? ctx.slot : 'offline')) state.progressMap.delete(legacy);
        }
      }
      const status = statuses?.[id];
      if (validEncounterStatus(status)) putEncounterStatus(pin,status,ctx);
      else if (typeof marks?.[id] === 'boolean') putEncounterStatus(pin,marks[id]?2:0,ctx);
    }
  }
  async function syncManualScope(slot, reset = false, revision = null) {
    const context = {...manualContext(), slot:slot || null};
    activateManualRows(context.slot,context.gameSync);
    if (!localDashboard) return true;
    const seed = Object.create(null), seedTimes = Object.create(null), seedEncounterStatuses = Object.create(null);
    const entries = [...state.progressMap.values()].filter(r=>r.source === 'manual' && manualPins.has(r.itemKey))
      .sort((a,b)=>a.updatedAt-b.updatedAt);
    for (const row of entries) {
      if ((row.slotId || null) === (context.gameSync ? context.slot : 'offline')) {
        const pin = manualPins.get(row.itemKey);
        seed[normalizeHash(pin.id)] = row.collected;
        seedTimes[normalizeHash(pin.id)] = row.updatedAt;
      }
    }
    for (const [id,pin] of encounterPins) {
      const record = directEncounterRecord(pin,context.slot,context.gameSync);
      if (!record || record.encounterAuthority === 'server') continue;
      const status = record.encounterStatus ?? (record.collected === true ? 2 : 0);
      seed[id] = status === 2;
      seedTimes[id] = record.updatedAt;
      seedEncounterStatuses[id] = status;
    }
    try {
      const data = await manualRequest('manual', {...context,seed,seedTimes,seedEncounterStatuses,reset});
      if (revision !== null && revision !== snapshotRevision) return false;
      if (data.profile !== window.VodkaDB.getActiveProfileId() || context.gameSync !== state.gameSync ||
          data.gameSync !== context.gameSync || typeof data.scopeVersion !== 'string' || !data.scopeVersion) return false;
      state.encounterScopeVersion = data.scopeVersion;
      if(data.resetAt){
        for(const [key,row] of scopedManualRows)if((row.updatedAt||0)<=data.resetAt)scopedManualRows.delete(key);
        for(const [key,row] of state.progressMap)if(row.source==='manual'&&(row.updatedAt||0)<=data.resetAt)state.progressMap.delete(key);
      }
      if ((state.slotId || null) !== data.slot) {
        encounterUiGeneration++;
        visitCandidate = null;
        state.map?.closePopup?.();
        if (state.routePoints.length) clearRoute();
        navigation.lastPosition = null;
      }
      state.slotId = data.slot;
      for (const row of entries) {
        if (state.progressMap.get(row.itemKey) === row) state.progressMap.delete(row.itemKey);
      }
      applyManualMarks(data.marks);
      applyEncounterGroups(data.encounterGroups,data.encounterGroupStates);
      applyEncounterMarks(data.marks,data.encounterStatuses,context,true);
      presetManager?.publish();
      return true;
    } catch { return false; }
  }

  async function toggleItemProgress(item, collected, source = 'manual', pos = null) {
    if (progressEditsBlocked()) return;
    const itemKey = makeItemKey(item.category, item.hash);
    const record = {
      itemKey,
      category: item.category,
      item_hash: item.hash,
      item_name: item.name,
      collected: Boolean(collected),
      source,
      slotId: source === 'manual' && !state.gameSync ? 'offline' : state.slotId,
      pos,
      updatedAt: Date.now()
    };
    const scopedManual = source === 'manual' && localDashboard;
    const markIds = new Set();
    if (scopedManual && manualPins.has(itemKey)) markIds.add(manualPins.get(itemKey).id);
    const toPersist = [record];
    let touchedPin = false;
    // Standout locations share one logical record, including manual corrections.
    if (item.category === 'vehicles' && state.catalog.vehicles.some(v=>v.hash === item.hash)) {
      touchedPin = true;
    }
    // Keep map pin keys (m.id) and gameHash keys (card hash, weaponkit_*, gang/robbery hash) bidirectionally in sync
    if (item.hash && !touchedPin) {
      const hNorm = normalizeHash(item.hash);
      for (const m of state.markers) {
        const mCat = m.category || 'landmarks';
        const pinCatCat = getPinCatalogCategory(m);
        if (mCat !== item.category && pinCatCat !== item.category) continue;
        const mId = normalizeHash(m.id || m.name);
        const mGh = m.gameHash ? normalizeHash(m.gameHash) : '';
        // A map pin can explicitly be manually marked; never create a new logical acquisition from it.
        if (isReviewedPin(m) && (source!=='manual' || mId===hNorm)) continue;
        if (mGh && mGh === hNorm && mId && mId !== hNorm) {
          const pinKey = makeItemKey(mCat, mId);
          if (source !== 'manual' && state.progressMap.get(pinKey)?.source === 'manual') continue;
          const pinRec = { ...record, category: mCat, itemKey: pinKey, item_hash: mId, item_name: m.name };
          toPersist.push(pinRec);
          if (isReviewedPin(m) && scopedManual) markIds.add(m.id);
          touchedPin = true;
        } else if (mId && mId === hNorm && mGh && mGh !== hNorm) {
          const kitKey = makeItemKey(pinCatCat, mGh);
          if (source !== 'manual' && state.progressMap.get(kitKey)?.source === 'manual') continue;
          const kitRec = { ...record, category: pinCatCat, itemKey: kitKey, item_hash: mGh, item_name: m.name };
          toPersist.push(kitRec);
          touchedPin = true;
        }
      }
    }
    if (markIds.size) {
      const ctx = manualContext();
      const scopeCurrent = () => {
        const current = manualContext();
        return !progressEditsBlocked() && Object.keys(ctx).every(key => current[key] === ctx[key]);
      };
      if (!ctx.scopeVersion) { manualWarning(); return false; }
      try {
        for (const id of markIds) {
          if (!scopeCurrent()) return false;
          const result = await manualRequest('pin-toggle',{...ctx,id,found:record.collected});
          if (!scopeCurrent() || result.scopeVersion !== ctx.scopeVersion || result.id !== id ||
              result.found !== record.collected) return false;
        }
      } catch {
        // A rejected edit must never become an IndexedDB seed for the new
        // scope. Ask for the authoritative state instead of resending it.
        refreshManualOnSnapshot = true;
        if (state.ws?.readyState === WebSocket.OPEN) state.ws.send(JSON.stringify({type:'get_state'}));
        return false;
      }
    }
    for (const row of toPersist) {rememberManualRow(row);state.progressMap.set(row.itemKey, row);}
    try {
      await window.VodkaDB.bulkSetProgress(toPersist);
    } catch (_err) {
      showToast(window.LootI18n.ui("Could not save synchronized progress"));
    }
    updateTabCounts();
    renderThresholdsAndOverall();
    renderCatalogTable();
    if (typeof state.refreshSidebarCounts === 'function') state.refreshSidebarCounts();
    if (touchedPin || item.category === 'weapons') renderMarkers();
    return true;
  }

  // --- WebSocket Client ---

  function setWsStatusUI(status) {
    const dot = document.getElementById('ws-dot');
    const txt = document.getElementById('ws-status');
    if (!dot || !txt) return;
    dot.classList.remove('connected', 'reconnecting');
    const i18nKey = status === 'connected' ? 'ws_connected' : status === 'reconnecting' ? 'ws_reconnecting' : 'ws_offline';
    const fallback = status === 'connected' ? 'Connected' : status === 'reconnecting' ? 'Reconnecting…' : 'Offline';
    txt.setAttribute('data-i18n', i18nKey);
    if (status === 'connected') {
      dot.classList.add('connected');
    } else if (status === 'reconnecting') {
      dot.classList.add('reconnecting');
    }
    txt.textContent = window.LootI18n ? window.LootI18n.t(i18nKey, fallback) : fallback;
  }

  // Visits are independent of purchases, robberies and collectible progress.
  const visitRadii = new Map();
  for (const key of ['safehouses', 'garages', 'mod-shops', 'pay-n-spray', 'gas-stations',
    'car-washes', 'car-dealerships', 'parking-garages', 'marinas', 'hospitals',
    'fire-stations', 'police-stations', 'airports', 'trains', 'ferries', 'helipads']) {
    visitRadii.set(key, 18);
  }
  for (const key of ['clothes', 'footwear', 'hair', 'tattoos', 'electronics', 'gun-stores',
    'convenience', 'fast-food', 'cafes', 'liquor', 'bars', 'street-food', 'gyms', 'clubs',
    'cinemas', 'bus-stops', 'local-landmarks', 'rentals']) {
    visitRadii.set(key, 10);
  }
  for (const key of ['chargers', 'fuel-pumps']) visitRadii.set(key, 5);

  let visitMarkers = [];
  let visitCandidate = null;
  let lastVisitSample = 0;

  function visitKey(marker) {
    return ['visits', state.slotId || 'local', marker.subcatKey, marker.id].join(':');
  }

  function isVisited(marker) {
    return visitRadii.has(marker.subcatKey) && !!state.progressMap.get(visitKey(marker))?.collected;
  }

  function refreshVisitButton(marker, button) {
    const checked = isVisited(marker);
    button.classList.toggle('active', checked);
    button.setAttribute('aria-pressed', String(checked));
    button.textContent = (checked ? '☑ ' : '☐ ') + window.LootI18n.t('visited');
  }

  async function saveVisit(marker, collected, source) {
    const itemKey = visitKey(marker);
    const previous = state.progressMap.get(itemKey);
    const record = {
      itemKey, category: 'visits', item_hash: marker.id, item_name: marker.name,
      slotId: state.slotId || null, collected, source, updatedAt: Date.now()
    };
    state.progressMap.set(itemKey, record);
    try {
      await window.VodkaDB.setProgressItem(record);
    } catch {
      if (state.progressMap.get(itemKey) !== record) return;
      if (previous) state.progressMap.set(itemKey, previous);
      else state.progressMap.delete(itemKey);
      showToast(window.LootI18n.t('visit_error'));
    }
    if (visitKey(marker) !== itemKey) return;
    const button = document.querySelector('.gta6-visit-btn');
    if (button?.dataset.visitKey === itemKey) refreshVisitButton(marker, button);
    state.refreshSidebarCounts?.();
    renderMarkers();
  }

  function trackVisit(msg) {
    if (!state.trackVisits || !localDashboard || !state.gameSync || progressEditsBlocked() || msg.source === 'mock_player' ||
        !Number.isFinite(msg.x) || !Number.isFinite(msg.y) || !visitMarkers.length) {
      visitCandidate = null;
      return;
    }
    const now = performance.now();
    if (now - lastVisitSample < 200) return;
    if (now - lastVisitSample > 1500) visitCandidate = null;
    lastVisitSample = now;
    let nearest = null;
    let bestDistance = Infinity;
    for (const marker of visitMarkers) {
      const dx = marker.wx - msg.x;
      const dy = marker.wy - msg.y;
      const distance = dx * dx + dy * dy;
      if (distance > visitRadii.get(marker.subcatKey) ** 2 || distance >= bestDistance) continue;
      if (Number.isFinite(marker.wz) && Number.isFinite(msg.z) && Math.abs(marker.wz - msg.z) > 10) continue;
      nearest = marker;
      bestDistance = distance;
    }
    if (!nearest || state.progressMap.has(visitKey(nearest))) {
      visitCandidate = null;
      return;
    }
    const pin = state.progressMap.get(makeItemKey(nearest.category, nearest.id));
    if (pin?.source === 'manual' && !pin.collected) {
      visitCandidate = null;
      return;
    }
    const driving = Boolean(msg.in_vehicle);
    const drift = driving ? 3 : 7;
    if (visitCandidate?.marker !== nearest || visitCandidate.driving !== driving ||
        Math.hypot(msg.x - visitCandidate.x, msg.y - visitCandidate.y) > drift) {
      visitCandidate = { marker: nearest, driving, x: msg.x, y: msg.y, since: now };
      return;
    }
    if (now - visitCandidate.since >= (driving ? 6000 : 4000)) {
      visitCandidate = null;
      void saveVisit(nearest, true, 'visit');
    }
  }

  function handleTelemetry(msg) {
    trackVisit(msg);
    state.lastTelemetry = msg;
    state.lastTelemetryAt = Date.now();
    state.lastGamePacket = msg.lastGamePacket ?? (msg.source === 'mock_player' ? state.lastGamePacket : Date.now());
    if (msg.source !== 'mock_player' && Number.isFinite(msg.x) && Number.isFinite(msg.y)) {
      navigation.lastPosition = { x: msg.x, y: msg.y, time: Date.now() };
      if (navigation.mode === 'waiting') void sendRouteStop();
    }
    displayTelemetry(msg);
  }

  function resetGameTelemetry() {
    waypointRequest++;
    state.lastTelemetry = navigation.lastPosition = visitCandidate = null;
    state.followAnchor = null;
    if (state.lastServerProgress) {
      Object.assign(state.lastServerProgress,{lastTelemetry:null,lastTelemetryAt:0,lastGamePacket:0,activeWaypoint:null});
    }
    state.lastTelemetryAt = state.lastGamePacket = lastVisitSample = 0;
    state.dotMotion?.cancel();
    state.playerMarker?.remove();
    state.playerMarker = null;
    state.nativeBlipsActive = 0;
    clearTrail();
    for (const id of ['tel-x','tel-y','tel-z','tel-hdg','tel-mode']) {
      const el = document.getElementById(id);
      if (el) el.textContent = '—';
    }
    if (['active','sending','waiting'].includes(navigation.mode)) pauseRoute();
    refreshGameStatusPill();
  }

  function displayTelemetry(msg) {
    refreshGameStatusPill();
    updateWaypointDistance();
    const pos = msg.pos || { x: 0, y: 0, z: 0 };
    const setTxt = (id, val) => {
      const el = document.getElementById(id);
      if (el && el.textContent !== val) el.textContent = val;
    };
    setTxt('tel-x', Number(pos.x || 0).toFixed(1));
    setTxt('tel-y', Number(pos.y || 0).toFixed(1));
    setTxt('tel-z', Number(pos.z || 0).toFixed(1));
    const deg = ((-Number(msg.heading_rad || 0) * 180) / Math.PI + 360) % 360;
    setTxt('tel-hdg', `${Math.round(deg)}°`);
    setTxt('tel-mode', msg.in_vehicle ? window.LootI18n.ui("VEHICLE") : window.LootI18n.ui("ON FOOT"));

    updatePlayerOnMap(msg);
  }

  function handleProgressUpdate(msg, silent = false) {
    const reviewedChanged=applyReviewedChanges(msg.reviewedChanges);
    if(reviewedChanged){state.refreshSidebarCounts?.();renderMarkers();renderThresholdsAndOverall();}
    // Import the snapshot in one transaction and redraw only once.
    if (msg.source === 'save_parser' && msg.items?.length && state.applySaveItems) {
      state.applySaveItems(msg.items);
      updateTabCounts();
      renderThresholdsAndOverall();
      renderCatalogTable();
      state.refreshSidebarCounts?.();
      renderMarkers();
      return;
    }
    // Handle multi-item runtime updates
    if (Array.isArray(msg.items) && msg.items.length > 1) {
      for (const sub of msg.items) {
        handleProgressUpdate({ ...sub, source: sub.source || msg.source || 'server' }, true);
      }
      if (typeof state.refreshSidebarCounts === 'function') state.refreshSidebarCounts();
      renderMarkers();
      if (!silent) showToast(window.LootI18n.ui('Synced {n} progress items').replace('{n}', msg.items.length));
      return;
    }

    if (msg.category === 'encounters' || msg.category === 'ordinaryRaces' || msg.source === 'random_event' || isLegacyWeaponMark(msg)) {
      return;
    }
    const rawHash = msg.item_hash || msg.hash || msg.item_name || msg.name;
    // Generic packets are model/compendium observations, never a saved
    // preset. Exact Standouts arrive via extendedProgress.standouts only.
    if(isStandoutWireIdentity(rawHash)&&!['manual','import'].includes(msg.source))return;
    const rawName = msg.item_name || msg.name || '';
    const normHash = progressId(msg.category,rawHash);
    const preferredCat = msg.category || 'collectibles';
    const nameOnly = !msg.item_hash && !msg.hash;

    let matched = null;
    const searchOrder = msg.category ? [preferredCat] : [preferredCat, 'weapons', 'vehicles', 'gang_operations', 'robberies'];
    for (const cat of searchOrder) {
      const list = state.catalog[cat];
      if (!Array.isArray(list)) continue;
      matched = list.find(
        (it) =>
          (normHash && normalizeHash(it.hash) === normHash) ||
          (nameOnly && cat !== 'collectibles' && cat !== 'weapons' && cat !== 'vehicles' && rawName && it.name && it.name.toLowerCase() === rawName.toLowerCase()) ||
          (nameOnly && cat !== 'collectibles' && cat !== 'weapons' && cat !== 'vehicles' && rawName && it.rawName && it.rawName.toLowerCase() === rawName.toLowerCase())
      );
      if (matched) break;
    }

    if (!matched && preferredCat==='collectibles' && msg.source==='collectible_pickup') {
      matched = getExtendedTabItems('collectibles').find(row=>row.hash===normHash);
    }
    const item = matched || {
      category: preferredCat,
      hash: normHash || `evt_${Date.now()}`,
      name: rawName || rawHash || 'Auto-Tracked Item'
    };

    if (msg.collected !== false && matched && normHash === matched.hash) rememberPickup(item,msg);
    if (state.progressMap.get(makeItemKey(item.category, item.hash))?.source === 'manual') return;
    toggleItemProgress(item, msg.collected !== false, msg.source || 'runtime_hook', msg.pos || null);

    if (msg.collected === false) {
      renderMarkers();
      return;
    }
    // Also sync matching map pin(s) by exact pinId or hash/name
    let pinMatched = false;
    const targetPinId = msg.pinId || (msg.source === 'live_action_pickup' ? (msg.id || msg.item_hash || msg.hash) : '');
    const normPinId = targetPinId ? normalizeHash(targetPinId) : '';
    const rawNameLower = rawName ? rawName.toLowerCase() : '';
    for (const m of state.markers) {
      if(isReviewedPin(m) || (msg.category && getPinCatalogCategory(m)!==preferredCat))continue;
      const mHash = normalizeHash(m.gameHash || m.id || '');
      const mIdNorm = m.id ? normalizeHash(m.id) : '';
      const mNameLower = m.name ? m.name.toLowerCase() : '';
      const pinIdMatch = Boolean(targetPinId && (m.id === targetPinId || (normPinId && mIdNorm && mIdNorm === normPinId)));
      const nameMatch =
        nameOnly && preferredCat !== 'collectibles' && preferredCat !== 'vehicles' && m.category !== 'weapons' && rawNameLower &&
        mNameLower &&
        mNameLower === rawNameLower;
      if (pinIdMatch || (normHash && mHash && mHash === normHash) || nameMatch) {
        if (markMapPinCollected(m, msg.source || 'runtime_hook')) {
          pinMatched = true;
        }
      }
    }

    if (typeof state.refreshSidebarCounts === 'function') state.refreshSidebarCounts();
    if (pinMatched) {
      renderMarkers();
      renderThresholdsAndOverall();
    }
    if (!silent) {
      showToast(`${window.LootI18n.ui('Auto-marked: ')}${window.LootI18n.pinLabel(item.name)} (${window.LootI18n.ui(item.category)})`);
      playDiscoveryChime();
    }
  }

  async function connectWebSocket() {
    if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    try {
      const wsTarget = await window.trackerSocketUrl(state.wsReconnectAttempt ? null : state.wsPort);
      state.ws = new WebSocket(wsTarget + '/?role=dashboard');
    } catch (_err) {
      scheduleWsReconnect();
      return;
    }

    state.ws.onopen = () => {
      if (state.wsReconnectAttempt && !state.switchingProfile) presetManager?.publish();
      state.wsReconnectAttempt = 0;
      setWsStatusUI('connected');
      state.ws.send(JSON.stringify({type: 'get_state'}));
      if (state.wsPingTimer) clearInterval(state.wsPingTimer);
      state.wsPingTimer = setInterval(() => {
        if (state.ws && state.ws.readyState === WebSocket.OPEN) {
          state.ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
        }
      }, 20000);
    };

    state.ws.onmessage = (event) => {
      let msg = null;
      try {
        msg = JSON.parse(event.data);
      } catch (_err) {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'pong') return;
      if (msg.type === 'runtime_capabilities' && msg.resetTelemetry) {
        resetGameTelemetry();
        applyRuntimeCapabilities(msg.capabilities,true);
        return;
      }
      if (state.switchingProfile && msg.type !== 'telemetry') return;
      if (msg.type === 'state_snapshot' && msg.progress) {
        if (msg.progress.lastTelemetry === null && state.lastTelemetry) resetGameTelemetry();
        if (Object.hasOwn(msg.progress,'runtimeCapabilities')) applyRuntimeCapabilities(msg.progress.runtimeCapabilities,true);
        state.restoreSnapshot(msg.progress);
        return;
      }
      // The server can already be on the next story slot while its manual
      // scope is still loading here. Never apply or persist deltas under
      // the previous slot; request the authoritative snapshot once settled.
      if (state.syncingSlot && ['progress_update','gang_details','checklist_update','regions_update',
          'extended_progress_update','overlay_manual_toggle','overlay_manual_context'].includes(msg.type)) {
        state.slotSyncDirty = true;
        if (msg.type === 'overlay_manual_toggle' || msg.type === 'overlay_manual_context') state.slotManualDirty = true;
        return;
      }
      if (!state.gameSync && ['progress_update', 'gang_details', 'checklist_update', 'regions_update',
          'extended_progress_update'].includes(msg.type)) return;
      if (msg.type === 'telemetry') handleTelemetry(msg);
      else if (msg.type === 'progress_update') handleProgressUpdate(msg);
      else if (msg.type === 'gang_details' && msg.gangDetails) state.gangDetails = msg.gangDetails;
      else if (msg.type === 'checklist_update' && msg.checklist) {
        state.liveChecklist = msg.checklist;
        renderThresholdsAndOverall();
        updateTabCounts();
        if (state.activeTab === 'challenges' || state.activeTab === 'trophies') renderCatalogTable(false);
      } else if (msg.type === 'regions_update' && msg.exploredRegions) {
        state.exploredRegions = msg.exploredRegions;
        if (state.activeTab === 'trophies') renderCatalogTable(false);
      } else if (msg.type === 'extended_progress_update' && msg.extendedProgress) {
        state.extendedProgress = msg.extendedProgress;
        if (typeof state.syncExtendedCompendiumProgress === 'function') {
          state.syncExtendedCompendiumProgress(msg.extendedProgress);
        }
        if (typeof state.refreshSidebarCounts === 'function') state.refreshSidebarCounts();
        renderMarkers();
        updateTabCounts();
        renderThresholdsAndOverall();
        if (['weapons', 'vehicles', 'challenges', 'trophies', 'animals', 'side_missions', 'story'].includes(state.activeTab)) {
          renderCatalogTable(false);
        }
      } else if (msg.type === 'waypoint_updated') {
        waypointRevision++;
        applyActiveWaypoint(msg.waypoint || null);
        onRouteWaypoint(msg.waypoint, msg.reason);
      } else if (msg.type === 'runtime_capabilities') {
        applyRuntimeCapabilities(msg.capabilities,true);
      } else if (msg.type === 'overlay_mode' && typeof state.syncOverlayModeUI === 'function') {
        state.syncOverlayModeUI(msg.mode);
      } else if (msg.type === 'overlay_blips_ack') {
        state.nativeBlipsActive = Number(msg.active) || 0;
        refreshOverlayModeTitle();
      } else if (msg.type === 'overlay_manual_context') {
        if (localDashboard && msg.profile === window.VodkaDB.getActiveProfileId() &&
            msg.gameSync === state.gameSync && (msg.slot || null) === (state.slotId || null) &&
            msg.scopeVersion !== state.encounterScopeVersion) {
          refreshManualOnSnapshot = true;
          if (state.ws?.readyState === WebSocket.OPEN) state.ws.send(JSON.stringify({type:'get_state'}));
        }
      } else if (msg.type === 'overlay_manual_toggle' && msg.id) {
        if (!localDashboard || msg.profile !== window.VodkaDB.getActiveProfileId() ||
            (msg.slot || null) !== (state.slotId || null) ||
            (typeof msg.gameSync === 'boolean' && msg.gameSync !== state.gameSync)) return;
        const encounter = encounterPins.get(normalizeHash(msg.id));
        if (encounter) {
          if (!validEncounterStatus(msg.encounterStatus) || msg.found !== (msg.encounterStatus === 2)) return;
          if (msg.scopeVersion !== state.encounterScopeVersion || !validEncounterAffected(encounter,msg)) {
            refreshManualOnSnapshot = true;
            if (state.ws?.readyState === WebSocket.OPEN) state.ws.send(JSON.stringify({type:'get_state'}));
            return;
          }
          for(const member of encounterMembers(encounter))encounterRevisions.set(member.id,(encounterRevisions.get(member.id)||0)+1);
          putAllEncounterStatuses(encounter,msg.encounterStatus);
          refreshEncounterUi(encounter);
          return;
        }
        if (msg.scopeVersion !== state.encounterScopeVersion) {
          refreshManualOnSnapshot = true;
          if (state.ws?.readyState === WebSocket.OPEN) state.ws.send(JSON.stringify({type:'get_state'}));
          return;
        }
        applyManualMarks({[normalizeHash(msg.id)]:msg.found, [normalizeHash(msg.key)]:msg.found});
        renderMarkers();
        updateTabCounts();
        renderThresholdsAndOverall();
        renderCatalogTable(false);
        state.refreshSidebarCounts?.();
      } else if (msg.type === 'waypoint_ack') {
        if (msg.action === 'set') {
          if ((!msg.ok || msg.waypoint_active === false) && ['active', 'sending'].includes(navigation.mode)) {
            pauseRoute();
          }
          showToast(msg.ok && msg.waypoint_active
            ? window.LootI18n.ui("📍 In-game GPS Waypoint set!")
            : window.LootI18n.ui("⚠ In-game GPS waypoint not confirmed"));
        } else if (msg.action === 'clear') {
          showToast(msg.ok && msg.waypoint_active === false
            ? window.LootI18n.ui("In-game GPS Waypoint cleared")
            : window.LootI18n.ui("⚠ In-game GPS waypoint clear not confirmed"));
        }
      } else if (msg.type === 'plugin_sync') {
        handlePluginSyncStatus(msg);
      } else if (msg.type === 'calibration_updated') applyCalibrationState(msg);
    };

    state.ws.onerror = () => {
      // handled in onclose
    };

    state.ws.onclose = () => {
      snapshotRevision++;
      refreshManualOnSnapshot = true;
      visitCandidate = null;
      if (state.wsPingTimer) {
        clearInterval(state.wsPingTimer);
        state.wsPingTimer = null;
      }
      state.ws = null;
      refreshGameStatusPill();
      navigation.lastPosition = null;
      if (['active', 'sending', 'waiting'].includes(navigation.mode)) pauseRoute();
      scheduleWsReconnect();
    };
  }

  const HIDEOUT_WATCH_BY_KEYWORD = [
    ['kingpin bowling', 'crowex013'],
    ['palmer fishing warehouse', 'crowex009'],
    ['leonida carrier warehouse', 'crowex011'],
    ['saber shipping facility', 'blancgiroux011'],
    ['casa guardia', 'crowex005'],
    ['kamar devon', 'novak006'],
    ['southside trap house', 'blancgiroux010'],
    ['watson bay safehouse', 'blancgiroux012']
  ];

  function initGlobalMapSearch() {
    const input = document.getElementById('map-global-search');
    const resultsEl = document.getElementById('map-search-results');
    if (!input || !resultsEl) return;

    let currentMatches = [];

    const closeResults = () => {
      resultsEl.classList.add('hidden');
      resultsEl.hidden = true;
      resultsEl.innerHTML = '';
    };

    const showResults = () => {
      resultsEl.classList.remove('hidden');
      resultsEl.hidden = false;
    };

    const renderMatches = (query) => {
      const q = String(query || '').trim().toLowerCase();
      if (q.length < 2) {
        closeResults();
        currentMatches = [];
        return;
      }
      const prefixHits = [];
      const subHits = [];
      const localizedSearch = ['zh','pt'].includes(window.LootI18n.getLang());
      for (const m of state.markers) {
        if (!inZone(m)) continue;
        const name = String(m.name || '').toLowerCase();
        const localizedName = localizedSearch && !m.isCustomPin ? String(window.LootI18n.pinLabel(m.name || '', window.LootI18n.getLang())).toLowerCase() : name;
        const sub = String(m.subtitle || '').toLowerCase();
        const cat = String(m.catName || '').toLowerCase();
        if (shouldHideFoundMarker(m)) continue;
        const reg = String(m.region || '').toLowerCase();
        const gh = String(m.gameHash || '').toLowerCase();
        if (name.startsWith(q) || localizedName.startsWith(q)) prefixHits.push(m);
        else if (name.includes(q) || localizedName.includes(q) || sub.includes(q) || cat.includes(q) || reg.includes(q) || gh.includes(q) ||
                 m.searchNames?.some(label=>label.toLowerCase().includes(q))) {
          subHits.push(m);
        }
        if (prefixHits.length >= 18 && subHits.length >= 18) break;
      }
      currentMatches = [...prefixHits, ...subHits].slice(0, 18);
      resultsEl.innerHTML = '';
      if (!currentMatches.length) {
        resultsEl.innerHTML = window.LootI18n.ui("<div class=\"map-search-empty\">No matching markers</div>");
        showResults();
        return;
      }
      for (const m of currentMatches) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'map-search-item';
        const svgHtml = window.GTA6Icons ? window.GTA6Icons.getMarkerSvg(m) : '';
        const foundBadge = isMarkerFound(m) ? '<span class="map-search-found">✓</span>' :
          isEncounter(m) && encounterStatus(m) === 1 ? '<span class="map-search-found is-started">!</span>' :
          isVisited(m) ? '<span class="map-search-found">●</span>' : '';
        btn.innerHTML = `
          <span class="map-search-item-icon">${svgHtml}</span>
          <span class="map-search-item-text">
            <span class="map-search-item-title">${escapeHtml(m.isCustomPin ? (m.name || m.id) : window.LootI18n.pinLabel(m.name || m.id))}${foundBadge}</span>
            <span class="map-search-item-sub">${escapeHtml([m.catName, m.subtitle].filter(Boolean).join(' • '))}</span>
          </span>
        `;
        btn.addEventListener('click', () => {
          jumpToMapMarker(m, 3.25);
          closeResults();
        });
        resultsEl.appendChild(btn);
      }
      showResults();
    };

    input.addEventListener('input', () => renderMatches(input.value));
    input.addEventListener('focus', () => {
      if (input.value.trim().length >= 2) renderMatches(input.value);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeResults();
        input.blur();
      } else if (e.key === 'Enter' && currentMatches.length > 0) {
        e.preventDefault();
        jumpToMapMarker(currentMatches[0], 3.25);
        closeResults();
      }
    });
    document.addEventListener('click', (e) => {
      if (!resultsEl.contains(e.target) && e.target !== input) closeResults();
    });
  }

  function clearTrail() {
    state.trail = [];
    state.trailPolyline?.setLatLngs([]);
    renderCanvasMap();
  }

  function syncMapButtons() {
    for (const [id, enabled] of [
      ['btn-follow', state.followPlayer],
      ['btn-route-mode', state.routeMode],
      ['btn-trail', state.trailEnabled],
      ['btn-hide-found', Boolean(state.hideFound)]
    ]) {
      const button = document.getElementById(id);
      if (!button) continue;
      button.classList.toggle('active', enabled);
      button.setAttribute('aria-pressed', String(enabled));
      if (id === 'btn-trail') button.dataset.i18n = enabled ? 'trail_on' : 'trail_off';
      if (window.LootI18n) button.textContent = window.LootI18n.t(button.dataset.i18n);
    }
    document.getElementById('btn-clear-trail').disabled = !state.trailEnabled;
  }

  function filterStorageKey() {
    return 'lootgoblin_filters_v1:' + window.VodkaDB.getActiveProfileId();
  }

  let presetManager;
  function getExpandedOverlayCategories(keys = state.activeSubcats) {
    const out = new Set();
    if (!state.activeSubcats) return [];
    for (const raw of keys) {
      const k = String(raw || '').trim().toLowerCase();
      if (!k) continue;
      out.add(k);
      const extra = state.subcatToCatIds instanceof Map ? state.subcatToCatIds.get(k) : null;
      if (Array.isArray(extra)) {
        for (const cid of extra) {
          const c = String(cid || '').trim().toLowerCase();
          if (c) out.add(c);
        }
      }
      if (k === 'weapons') out.add('unique-weapons');
      if (k === 'style-magazines') out.add('tattoo-magazines');
      if (k === 'kenton') out.add('treasures');
      if (k === 'gangs') out.add('gang-operations');
    }
    return [...out].sort();
  }

  async function pushOverlayFiltersToServer() {
    const res = await fetch('/api/overlay/config', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({profile:window.VodkaDB.getActiveProfileId(),filterName:presetManager?.selection(),
        syncFilters:true, activeCategories:getExpandedOverlayCategories(),
        hideFound:Boolean(state.hideFound)})
    });
    if (!res.ok || !(await res.json()).ok) throw new Error('Filter sync failed');
  }

  function saveFilters(custom = false) {
    if (!state.activeSubcats || !state.defaultSubcats) return;
    if (custom) document.querySelector('#filter-presets .active')?.classList.remove('active');
    const filters = {
      vehiclePinFilter: true, zone: state.zone, trackVisits: Boolean(state.trackVisits),
      subcats: [...state.activeSubcats],
      preset: document.querySelector('#filter-presets .active')?.dataset.preset,
      named: presetManager?.selection(),
      hideFound: Boolean(state.hideFound),
      trailEnabled: state.trailEnabled,
      tab: state.activeTab,
      status: state.statusFilter,
      subcategory: state.subcatFilter,
      search: state.searchQuery
    };
    try {
      localStorage.setItem(filterStorageKey(), JSON.stringify(filters));
    } catch {
      showToast(window.LootI18n.ui("Could not save filter preferences"));
    }
  }

  function restoreFilters() {
    const search = document.getElementById('filter-search');
    if (search) search.value = '';
    if (!state.defaultSubcats) return;
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(filterStorageKey())) || {};
    } catch {
      // Ignore malformed preferences without touching profile progress.
    }
    state.activeSubcats = new Set(Array.isArray(saved.subcats)
      ? saved.subcats.filter(key => state.allSubcatKeys.has(key))
      : state.defaultSubcats);
    if (!saved.vehiclePinFilter && [...state.activeSubcats].some(k=>k.startsWith('standout:'))) {
      state.activeSubcats.add('unassigned-vehicle-pins');
    }
    function selectButton(selector, key, value, fallback) {
      const buttons = [...document.querySelectorAll(selector)];
      const selection = buttons.some(b => b.dataset[key] === value) ? value : fallback;
      for (const b of buttons) b.classList.toggle('active', b.dataset[key] === selection);
      return selection;
    }
    selectButton('#filter-presets .preset-btn', 'preset', saved.preset, null);
    state.activeTab = selectButton('#catalog-tabs .tab', 'tab', saved.tab, 'collectibles');
    state.trackVisits = localDashboard && saved.trackVisits === true;
    const visits = document.getElementById('track-visits');
    document.getElementById('visits-control').hidden = !localDashboard;
    visits.checked = state.trackVisits;
    visits.onchange = () => {
      visitCandidate = null;
      state.trackVisits = visits.checked;
      saveFilters();
    };
    state.zone = zoneCenters.has(saved.zone) ? saved.zone : '';
    document.getElementById('zone-filter').value = state.zone;
    document.getElementById('zone-note').hidden = !state.zone;
    state.hideFound = saved.hideFound === true;
    state.trailEnabled = saved.trailEnabled !== false;
    state.searchQuery = typeof saved.search === 'string' ? saved.search : '';
    state.statusFilter = ['collected', 'remaining'].includes(saved.status) ? saved.status : 'all';
    state.subcatFilter = typeof saved.subcategory === 'string' ? saved.subcategory : 'all';
    document.getElementById('catalog-status-filter').value = state.statusFilter;
    document.getElementById('catalog-search').value = state.searchQuery;
    updateCatalogSubcatDropdown();
    clearTrail();
    syncMapButtons();
    presetManager?.restore(saved.named);
  }

  function setProfileSync(enabled) {
    const id = window.VodkaDB.getActiveProfileId();
    const key = 'lootgoblin:sync:' + id;
    try {
      if (enabled !== undefined) localStorage.setItem(key, String(enabled));
      state.gameSync = localStorage.getItem(key) !== 'false';
    } catch {
      state.gameSync = enabled ?? (id === 'default');
      showToast(window.LootI18n.ui("Could not save profile sync settings"));
    }
    document.getElementById('profile-sync').checked = state.gameSync;
  }

  function initProfileControls(applyServerProgressFn) {
    const select = document.getElementById('profile-select');
    const newBtn = document.getElementById('btn-profile-new');
    const resetBtn = document.getElementById('btn-reset-manual');
    if (!select) return;

    const refreshDropdown = () => {
      const profiles = window.VodkaDB.getProfiles();
      const activeId = window.VodkaDB.getActiveProfileId();
      select.innerHTML = '';
      for (const p of profiles) {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = p.id === 'default' ? window.LootI18n.ui(p.name) : p.name;
        if (p.id === activeId) opt.selected = true;
        select.appendChild(opt);
      }
    };

    let revision = 0;
    const reloadActiveProfile = async () => {
      const current = ++revision;
      snapshotRevision++;
      encounterUiGeneration++;
      backupScopeGeneration++;
      setProfileSync();
      state.switchingProfile = true;
      state.syncingSlot = false;
      state.slotSyncDirty = state.slotManualDirty = false;
      if (state.routePoints.length) clearRoute();
      visitCandidate = null;
      select.setAttribute('aria-busy','true');
      state.map?.closePopup?.();
      try {
        // Notes are scoped by the active profile; reload them before awaiting any progress or server data.
        loadCustomPinsForProfile();
        restoreFilters();
        const [records, keys] = await Promise.all([window.VodkaDB.getAllProgress(),
          window.VodkaDB.getMeta('unnamed:' + window.VodkaDB.getActiveProfileId())]);
        if (current !== revision) return;
        state.backupKeys = keys;
        state.progressMap.clear();
        scopedManualRows.clear();
        importedRows.clear();
        let hadLegacyRandomEvents = false;
        for (const r of records) {
          if (!r || !r.itemKey || isLegacyWeaponMark(r)) continue;
          if (r.source === 'random_event') {
            hadLegacyRandomEvents = true;
            continue;
          }
          loadProgressRow(r);
        }
        if (hadLegacyRandomEvents && typeof window.VodkaDB.clearProgressBySource === 'function') {
          window.VodkaDB.clearProgressBySource('random_event').catch(() => {});
        }
        const latestServer = (await fetchJsonSafe('/api/progress')) || state.lastServerProgress;
        if (current !== revision) return;
        await syncManualScope(latestServer?.slotId);
        if (current !== revision) return;
        if (typeof applyServerProgressFn === 'function' && latestServer) {
          applyServerProgressFn(latestServer, { persist: false });
        }
        if (typeof state.refreshSidebarCounts === 'function') state.refreshSidebarCounts();
        renderMarkers();
        updateTabCounts();
        renderThresholdsAndOverall();
        updateCatalogSubcatDropdown();
        renderCatalogTable(true);
      } catch {
        showToast(window.LootI18n.ui("Could not load profile progress"));
      } finally {
        if (current === revision) {
          state.switchingProfile = false;
          if (state.ws?.readyState === WebSocket.OPEN) state.ws.send(JSON.stringify({type:'get_state'}));
          select.removeAttribute('aria-busy');
        }
      }
    };

    refreshDropdown();

    window.addEventListener('storage', event => {
      if (event.storageArea !== localStorage) return;
      if (event.key === null || event.key === 'lg_profiles_v1' || event.key === 'lg_active_profile_v1') {
        const changed = window.VodkaDB.syncActiveProfileFromStorage();
        refreshDropdown();
        if (changed) void reloadActiveProfile();
      } else if (event.key === 'lootgoblin:sync:' + window.VodkaDB.getActiveProfileId()) {
        void reloadActiveProfile();
      }
    });

    document.getElementById('profile-sync').addEventListener('change', async event => {
      setProfileSync(event.target.checked);
      await reloadActiveProfile();
    });

    select.addEventListener('change', async () => {
      window.VodkaDB.setActiveProfile(select.value);
      await reloadActiveProfile();
      const chosen = select.options[select.selectedIndex];
      showToast(`${window.LootI18n.ui("Profile switched: ")}${chosen ? chosen.textContent : select.value}`);
    });

    if (newBtn) {
      newBtn.addEventListener('click', async () => {
        const name = window.prompt(window.LootI18n.ui("New playthrough profile name:"), `${window.LootI18n.ui("Playthrough")} ${window.VodkaDB.getProfiles().length + 1}`);
        if (!name || !name.trim()) return;
        const created = window.VodkaDB.createProfile(name.trim());
        window.VodkaDB.setActiveProfile(created.id);
        setProfileSync(false);
        refreshDropdown();
        await reloadActiveProfile();
        showToast(`${window.LootI18n.ui("Created profile: ")}${created.name}`);
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener('click', async () => {
        if (progressEditsBlocked()) return;
        const resetContext = manualContext();
        const resetRevision = revision;
        if (!window.confirm(window.LootI18n.ui("Reset all manual checkmarks for the active profile? Auto-detected game and save progress will be kept."))) {
          return;
        }
        if (!await syncManualScope(resetContext.slot,true)) return;
        if (resetRevision !== revision || resetContext.profile !== window.VodkaDB.getActiveProfileId() ||
            resetContext.gameSync !== state.gameSync || resetContext.slot !== (state.slotId || null)) return;
        await window.VodkaDB.clearManualProgress();
        scopedManualRows.clear();
        await reloadActiveProfile();
        showToast(window.LootI18n.ui("Manual marks cleared (auto-detected progress preserved)"));
      });
    }
  }

  function playDiscoveryChime() {
    if (!state.soundEnabled) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!state.audioCtx) state.audioCtx = new Ctx();
      if (state.audioCtx.state === 'suspended') state.audioCtx.resume().catch(() => {});
      const now = state.audioCtx.currentTime;
      const playTone = (freq, start, dur) => {
        const osc = state.audioCtx.createOscillator();
        const gain = state.audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(0.08, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
        osc.connect(gain);
        gain.connect(state.audioCtx.destination);
        osc.start(start);
        osc.stop(start + dur);
      };
      playTone(587.33, now, 0.14);
      playTone(880.0, now + 0.09, 0.22);
    } catch (_err) {
      // ignore Web Audio restriction
    }
  }

  function lmbCapabilityMessage(feature) {
    const lang=window.LootI18n?.getLang() || 'en';
    const messages={
      gps:{en:'GPS is not supported by this experimental Native runtime.',ru:'GPS недоступен в этом экспериментальном режиме Native.',zh:'此实验性 Native 模式不支持 GPS。',it:'GPS non supportato in questa modalità sperimentale Native.'},
      map:{en:'The map overlay is not supported by this experimental runtime.',ru:'Оверлей карты недоступен в этом экспериментальном режиме.',zh:'此实验性模式不支持地图叠加层。',it:'Overlay della mappa non supportato in questa modalità sperimentale.'},
      status:{en:'Native runtime (experimental; check supported features)',ru:'Рантайм Native (экспериментальный; проверьте доступные функции)',zh:'Native 运行时（实验性；请查看支持的功能）',it:'Runtime Native (sperimentale; verificare le funzioni supportate)'}
    };
    return messages[feature]?.[lang] || window.LootI18n.ui(messages[feature]?.en || '');
  }
  function refreshOverlayModeTitle() {
    const button=document.querySelector('#overlay-mode-switcher [data-overlay-mode="native"]');
    if (!button || !window.LootI18n) return;
    button.title=state.runtimeCapabilities?.nativeMap===false ? lmbCapabilityMessage('map') :
      state.nativeBlipsActive===undefined ? window.LootI18n.t('mode_native') :
      window.LootI18n.t('overlay_blips').replace('{n}', String(state.nativeBlipsActive));
  }

  function updatePopupGps(button) {
    button.disabled=state.runtimeCapabilities?.gps===false;
    button.title=button.disabled ? lmbCapabilityMessage('gps') : window.LootI18n.ui('Set in-game GPS Waypoint');
  }
  function applyRuntimeCapabilities(capabilities, authoritative=false) {
    if (authoritative) state.runtimeCapsReceived=true;
    else if (state.runtimeCapsReceived) return;
    state.runtimeCapabilities=capabilities?.profile==='lmb_native' ? capabilities : null;
    const native=document.querySelector('#overlay-mode-switcher [data-overlay-mode="native"]');
    if(native){
      native.disabled=state.runtimeCapabilities?.nativeMap===false;
    }
    refreshOverlayModeTitle();
    const clear=document.getElementById('btn-waypoint-clear');
    if (clear) clear.disabled=state.runtimeCapabilities?.gps===false;
    document.querySelectorAll('.gta6-wp-btn').forEach(updatePopupGps);
    if (state.runtimeCapabilities?.gps===false && ['waiting','sending','active'].includes(navigation.mode)) pauseRoute();
    else if (document.getElementById('btn-route-gps')) updateRouteControl();
    refreshGameStatusPill();
  }

  function refreshGameStatusPill() {
    const pill = document.getElementById('game-pill');
    const txt = document.getElementById('game-status');
    if (!pill || !txt) return;
    const now = Date.now();
    const demo = state.lastTelemetry?.source === 'mock_player' && now-state.lastTelemetryAt < 10000;
    const isLive = !demo && state.ws?.readyState === WebSocket.OPEN &&
      state.lastGamePacket > 0 && now >= state.lastGamePacket && now-state.lastGamePacket < 10000;
    const connection = demo ? 'demo' : isLive ? 'live' : state.lastGamePacket ? 'stale' : 'waiting';
    pill.classList.toggle('is-live', isLive);
    if (!window.LootI18n) return;
    const key = `${connection}:${state.runtimeCapabilities?.mask}:${window.LootI18n.getLang()}`;
    if (pill.dataset.statusKey===key) return;
    pill.dataset.statusKey=key;
    const t=window.LootI18n.t;
    document.getElementById('ws-pill').title=t('tracker_connection');
    const detail=t('coords_'+connection) + (state.runtimeCapabilities?.mask===1 ? ' '+t('coords_only') : '');
    pill.title=detail;
    txt.textContent=t(connection==='waiting' ? 'game_idle' : 'game_'+connection) + (state.runtimeCapabilities ? ' · Native' : '');
    for (const status of document.querySelectorAll('[data-game-connection]')) status.textContent=detail;
  }

  function customPinsStorageKey() {
    const pid = window.VodkaDB && typeof window.VodkaDB.getActiveProfileId === 'function' ? window.VodkaDB.getActiveProfileId() : 'default';
    return `lootgoblin_custom_pins_${pid}`;
  }

  function loadCustomPinsForProfile() {
    try {
      const raw = localStorage.getItem(customPinsStorageKey());
      const arr = raw ? JSON.parse(raw) : [];
      state.customPins = Array.isArray(arr) ? arr.filter((p) => p && Number.isFinite(p.wx) && Number.isFinite(p.wy)) : [];
    } catch (_err) {
      state.customPins = [];
    }
    renderMarkers();
  }

  function saveCustomPinsForProfile() {
    try {
      localStorage.setItem(customPinsStorageKey(), JSON.stringify(state.customPins));
    } catch (_err) {
      // ignore
    }
  }

  function addCustomPin(name, desc, wx, wy) {
    if (state.switchingProfile) return;
    const pin = {
      id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      isCustomPin: true,
      category: 'notes',
      sectionTitle: 'CUSTOM NOTES',
      catId: 'custom-note',
      subcatKey: 'custom-note',
      catName: 'Custom Note',
      name: String(name || 'Custom Note'),
      subtitle: 'Personal Note',
      desc: String(desc || ''),
      wx: Number(wx),
      wy: Number(wy),
      wz: 20,
      x: (wx - LAND_WORLD.xMin) / (LAND_WORLD.xMax - LAND_WORLD.xMin),
      y: (LAND_WORLD.yMax - wy) / (LAND_WORLD.yMax - LAND_WORLD.yMin)
    };
    state.customPins.push(pin);
    saveCustomPinsForProfile();
    renderMarkers();
    showToast(`${window.LootI18n.ui("Added custom pin: ")}${pin.name}`);
  }

  function removeCustomPin(id) {
    if (state.switchingProfile || !state.customPins.some(pin => pin.id === id)) return;
    state.customPins = state.customPins.filter((p) => p.id !== id);
    saveCustomPinsForProfile();
    renderMarkers();
    showToast(window.LootI18n.ui("Custom note pin removed"));
  }

  function updateWaypointDistance() {
    const textEl = document.getElementById('waypoint-pill-text');
    if (!textEl || !state.activeWaypoint) return;
    const wp = state.activeWaypoint;
    let distStr = '';
    const pos = state.lastTelemetry && state.lastTelemetry.pos;
    if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
      const dz = wp.hasElevation && state.lastTelemetry.hasElevation ? wp.z - pos.z : 0;
      const d = Math.hypot(wp.x - pos.x, wp.y - pos.y, dz);
      distStr = d >= 1000 ? ` (${(d / 1000).toFixed(1)}km)` : ` (${Math.round(d)}m)`;
    }
    textEl.textContent = `📍 ${wp.name ? window.LootI18n.pinLabel(wp.name) : window.LootI18n.ui('Waypoint')}${distStr}`;
  }

  function applyActiveWaypoint(wp) {
    state.activeWaypoint = wp && Number.isFinite(wp.x) && Number.isFinite(wp.y) ? wp : null;
    const pill = document.getElementById('waypoint-pill');
    if (pill) {
      if (state.activeWaypoint) {
        pill.classList.remove('hidden');
        pill.hidden = false;
        updateWaypointDistance();
      } else {
        pill.classList.add('hidden');
        pill.hidden = true;
      }
    }
    if (state.waypointLayer && window.L) {
      state.waypointLayer.clearLayers();
      if (state.activeWaypoint) {
        const ll = worldToLatLng(state.activeWaypoint.x, state.activeWaypoint.y);
        const icon = window.L.divIcon({
          className: 'gta6-wp-pin',
          html: '<span style="display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:50%;background:rgba(168,85,247,0.92);border:2px solid #fff;box-shadow:0 0 12px rgba(192,132,252,0.95);font-size:13px;">📍</span>',
          iconSize: [24, 24],
          iconAnchor: [12, 12]
        });
        window.L.marker(ll, { icon, interactive: false }).addTo(state.waypointLayer);
      }
    }
  }

  function handlePluginSyncStatus(ps) {
    if (!ps || !ps.status) return;
    const warnPill = document.getElementById('btn-plugin-reinstall');
    if (warnPill) {
      const needsAction = ps.status === 'locked' || Boolean(ps.pluginOutdated);
      warnPill.classList.toggle('hidden', !needsAction);
      warnPill.hidden = !needsAction;
    }
    const key = `${ps.status}:${Array.isArray(ps.updatedFiles) ? ps.updatedFiles.join(',') : ''}`;
    if (key === state.lastNotifiedPluginSync) return;
    if (ps.status === 'updated' && Array.isArray(ps.updatedFiles) && ps.updatedFiles.length > 0) {
      state.lastNotifiedPluginSync = key;
      showToast(`${window.LootI18n.ui('✓ In-game plugin auto-updated')} (${ps.updatedFiles.join(', ')})`);
    } else if (ps.status === 'locked') {
      state.lastNotifiedPluginSync = key;
      showToast(window.LootI18n.ui("⏳ Close the game to finish auto-updating auto_tracker.asi"));
    }
  }

  let waypointRequest = 0;
  let waypointRevision = 0;

  async function setGameWaypoint(wx, wy, wz, name) {
    if (state.runtimeCapabilities?.gps===false) { showToast(lmbCapabilityMessage('gps')); return false; }
    const request = ++waypointRequest;
    const revision = waypointRevision;
    try {
      const res = await fetch('/api/game/waypoint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ x: wx, y: wy, z: wz, hasElevation: Number.isFinite(wz), name })
      });
      const json = await res.json();
      if (request !== waypointRequest) return false;
      if (json && json.ok && json.waypoint) {
        if (revision === waypointRevision) applyActiveWaypoint(json.waypoint);
        if (!json.gameLive) showToast(window.LootI18n.ui('Waypoint saved on the dashboard. No live game telemetry.'));
        if (json.pluginOutdated) {
          showToast(window.LootI18n.ui('⚠ Installed auto_tracker.asi is outdated! Open ⚙ Setup → Install Plugin & restart game.'));
        }
        return true;
      } else {
        showToast(window.LootI18n.ui(json?.error || 'Waypoint request failed'));
      }
    } catch (err) {
      showToast(`${window.LootI18n.ui('Waypoint error: ')}${err.message}`);
    }
  }

  async function clearGameWaypoint() {
    if (state.runtimeCapabilities?.gps===false) { showToast(lmbCapabilityMessage('gps')); return; }
    const request = ++waypointRequest;
    const revision = waypointRevision;
    try {
      const res = await fetch('/api/game/waypoint', { method: 'DELETE' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (request === waypointRequest && revision === waypointRevision) applyActiveWaypoint(null);
    } catch (err) {
      showToast(`${window.LootI18n.ui('Waypoint error: ')}${err.message}`);
    }
  }

  // The game accepts one destination at a time. Wait for the server to
  // clear the previous destination before sending the next one.
  const navigation = { index: 0, mode: 'idle', lastPosition: null };

  function updateRouteControl() {
    const button = document.getElementById('btn-route-gps');
    const count = state.routePoints.length;
    button.classList.toggle('hidden', !localDashboard || !count);
    const ui = (en, ru) => window.LootI18n.getLang() === 'ru' ? ru : window.LootI18n.ui(en);
    const labels = {
      idle: ui('Start GPS', 'Запустить GPS'),
      waiting: ui('Waiting for game · Stop', 'Ожидание игры · Стоп'),
      sending: ui('Sending…', 'Отправка…'),
      active: ui('Stop GPS', 'Остановить GPS'),
      paused: ui('Resume GPS', 'Продолжить GPS'),
      done: ui('Restart GPS', 'Перезапустить GPS')
    };
    button.textContent = labels[navigation.mode];
    if (count && navigation.mode !== 'done') {
      button.textContent += ` · ${navigation.index + 1}/${count}`;
    }
    const busy = navigation.mode === 'sending';
    button.disabled = busy || state.runtimeCapabilities?.gps===false;
    button.title=state.runtimeCapabilities?.gps===false ? lmbCapabilityMessage('gps') : '';
    document.getElementById('btn-route-clear').disabled = busy;
  }

  function routeOwnsWaypoint(wp) {
    const point = state.routePoints[navigation.index];
    return !!point && !!wp && point.wx === wp.x && point.wy === wp.y && (point.wz ?? 20) === wp.z;
  }

  function pauseRoute() {
    if (navigation.mode === 'sending') waypointRequest++;
    navigation.mode = 'paused';
    updateRouteControl();
  }

  async function sendRouteStop() {
    const point = state.routePoints[navigation.index];
    if (!point || !localDashboard) return;
    if (!navigation.lastPosition || Date.now() - navigation.lastPosition.time > 5000) {
      navigation.mode = 'waiting';
      updateRouteControl();
      return;
    }
    navigation.mode = 'sending';
    updateRouteControl();
    const label = (window.LootI18n.getLang() === 'ru' ? 'Точка' : window.LootI18n.ui('Stop')) + ' ' + (navigation.index + 1);
    const ok = await setGameWaypoint(point.wx, point.wy, point.wz, label);
    if (navigation.mode !== 'sending' || point !== state.routePoints[navigation.index]) return;
    navigation.mode = ok ? 'active' : 'paused';
    updateRouteControl();
  }

  function onRouteWaypoint(wp, reason) {
    if (navigation.mode === 'waiting' && wp) pauseRoute();
    if (navigation.mode !== 'active' && navigation.mode !== 'sending') return;
    if (wp) {
      if (!routeOwnsWaypoint(wp)) pauseRoute();
      return;
    }
    const point = state.routePoints[navigation.index];
    if (reason !== 'arrival') { pauseRoute(); return; }
    const pos = navigation.lastPosition;
    if (!pos || Date.now() - pos.time > 5000 || Math.hypot(point.wx - pos.x, point.wy - pos.y) > 20) {
      pauseRoute();
      return;
    }
    waypointRequest++;
    navigation.index++;
    if (navigation.index < state.routePoints.length) {
      void sendRouteStop();
    } else {
      navigation.mode = 'done';
      updateRouteControl();
      showToast(window.LootI18n.getLang() === 'ru' ? 'Маршрут завершён' : window.LootI18n.ui('Route completed'));
    }
  }

  function stopRoute() {
    const clear = navigation.mode === 'active' && routeOwnsWaypoint(state.activeWaypoint);
    pauseRoute();
    if (clear) void clearGameWaypoint();
  }

  function toggleRouteNavigation() {
    if (navigation.mode === 'active' || navigation.mode === 'waiting') {
      stopRoute();
      return;
    }
    if (navigation.mode === 'done') navigation.index = 0;
    void sendRouteStop();
  }

  function renderRouteOverlay() {
    updateRouteControl();
    if (state.routeLayer && window.L) {
      state.routeLayer.clearLayers();
      if (state.routePoints.length >= 2) {
        window.L.polyline(
          state.routePoints.map((p) => p.latlng),
          { color: '#ff2e93', weight: 3, opacity: 0.9, dashArray: '6 5' }
        ).addTo(state.routeLayer);
      }
      state.routePoints.forEach((p, idx) => {
        const icon = window.L.divIcon({
          className: 'gta6-route-pin',
          html: `<span style="display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:50%;background:#ff2e93;color:#fff;font-size:11px;font-weight:800;border:2px solid #fff;">${idx + 1}</span>`,
          iconSize: [20, 20],
          iconAnchor: [10, 10]
        });
        window.L.marker(p.latlng, { icon }).bindTooltip(`${idx + 1}. ${p.label || 'Stop'}`).addTo(state.routeLayer);
      });
    }
    const clearBtn = document.getElementById('btn-route-clear');
    if (clearBtn) {
      let totalDist = 0;
      for (let i = 1; i < state.routePoints.length; i += 1) {
        totalDist += Math.hypot(
          state.routePoints[i].wx - state.routePoints[i - 1].wx,
          state.routePoints[i].wy - state.routePoints[i - 1].wy
        );
      }
      const hasStops = state.routePoints.length > 0;
      clearBtn.classList.toggle('hidden', !hasStops);
      clearBtn.hidden = !hasStops;
      if (hasStops) {
        const dStr = totalDist >= 1000 ? `${(totalDist / 1000).toFixed(2)}km` : `${Math.round(totalDist)}m`;
        clearBtn.textContent = `${window.LootI18n.ui("Clear Route (")}${state.routePoints.length} • ${dStr})`;
      }
    }
  }

  function appendRoutePoint(pt) {
    if (navigation.mode === 'done') navigation.mode = 'paused';
    state.routePoints.push(pt);
    renderRouteOverlay();
  }

  function clearRoute() {
    stopRoute();
    navigation.index = 0;
    navigation.mode = 'idle';
    state.routePoints = [];
    renderRouteOverlay();
  }

  function initV13Controls(applyPresetFn) {
    const soundBtn = document.getElementById('btn-sound-toggle');
    if (soundBtn) {
      const syncSoundUi = () => {
        soundBtn.setAttribute('aria-pressed', String(state.soundEnabled));
        soundBtn.querySelector('[aria-hidden]').textContent = state.soundEnabled ? '🔊' : '🔇';
        soundBtn.classList.toggle('active', state.soundEnabled);
      };
      syncSoundUi();
      soundBtn.addEventListener('click', () => {
        state.soundEnabled = !state.soundEnabled;
        localStorage.setItem('lootgoblin_sound', state.soundEnabled ? '1' : '0');
        syncSoundUi();
        if (state.soundEnabled) playDiscoveryChime();
      });
    }

    const languageSelect = document.getElementById('language-select');
    const syncDynamicI18n = (syncRemote = false) => {
      if (window.LootI18n) {
        const curLang = window.LootI18n.getLang();
        window.LootI18n.apply();
        // Unlike static labels, the encounter hint includes a live count.
        // Refresh its tooltip and accessible description immediately on a
        // language switch, without rebuilding the sidebar or losing focus.
        const encounterPill = document.querySelector('button[data-subcat="encounters"]');
        if (encounterPill) {
          const badge = encounterPill.querySelector('.g6-encounter-started');
          const count = badge ? badge.textContent.slice(1) : '0';
          const label = window.LootI18n.t('encounter_unfinished_count').replace('{n}',count);
          encounterPill.title = window.LootI18n.t('encounter_category_hint') + ' ' + label;
          encounterPill.setAttribute('aria-description',label);
          if (badge) badge.title = label;
        }
        renderSavedCollection();
        syncMapButtons();
        updateCalibrationStepHint();
        if (state.activeTab === 'story') {
          state.subcatFilter = 'all';
          renderCatalogTable();
        }
        if (state.catalog) {
          updateCatalogSubcatDropdown();
          if (state.activeTab !== 'story') renderCatalogTable();
        }
        window.dispatchEvent(new CustomEvent('lootgoblin:lang-changed', { detail: { lang: curLang } }));
        if (syncRemote && ['localhost', '127.0.0.1'].includes(window.location.hostname)) {
          fetch('/api/overlay/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ lang: ['ru','zh','pt'].includes(curLang) ? curLang : 'en' }),
          }).catch(() => {});
        }
      }
      refreshGameStatusPill();
      refreshOverlayModeTitle();
    };
    if (languageSelect) {
      languageSelect.addEventListener('change', () => {
        if (!window.LootI18n) return;
        window.LootI18n.setLang(languageSelect.value);
        syncDynamicI18n(true);
        updateRouteControl();
        gallery?.rebuild();
        setupZoneFilter();
      });
    }
    syncDynamicI18n(false);

    document.getElementById('btn-trail')?.addEventListener('click', () => {
      state.trailEnabled = !state.trailEnabled;
      clearTrail();
      syncMapButtons();
      saveFilters();
    });

    const routeBtn = document.getElementById('btn-route-mode');
    if (routeBtn) {
      routeBtn.addEventListener('click', () => {
        state.routeMode = !state.routeMode;
        syncMapButtons();
        showToast(window.LootI18n.t(state.routeMode ? 'route_on' : 'route_off'));
      });
    }

    document.getElementById('btn-route-clear')?.addEventListener('click', clearRoute);
    document.getElementById('btn-route-gps').addEventListener('click', toggleRouteNavigation);
    document.getElementById('btn-waypoint-clear')?.addEventListener('click', () => {
      if (navigation.mode === 'sending') return;
      if (['active', 'waiting'].includes(navigation.mode)) pauseRoute();
      void clearGameWaypoint();
    });

    document.querySelectorAll('#filter-presets .preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#filter-presets .preset-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        if (typeof applyPresetFn === 'function') applyPresetFn(btn.getAttribute('data-preset'));
        presetManager?.clear();
        saveFilters();
      });
    });

    const wsEl = document.getElementById('workspace');
    document.querySelectorAll('#mobile-nav .mob-nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pane = btn.getAttribute('data-mob-pane') || 'map';
        document.querySelectorAll('#mobile-nav .mob-nav-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        if (wsEl) wsEl.setAttribute('data-mobile-pane', pane === 'search' ? 'map' : pane);
        if (pane === 'search') {
          setTimeout(() => document.getElementById('map-global-search')?.focus(), 50);
        }
        if (state.useLeaflet && state.map) {
          setTimeout(() => state.map.invalidateSize(), 60);
        }
      });
    });

    window.addEventListener('lootgoblin:recheck-updates', (e) => {
      const detail = e && e.detail && typeof e.detail === 'object' ? e.detail : null;
      checkAppUpdates(true, detail, !detail);
    });
    initAppUpdaterModal();
    setInterval(refreshGameStatusPill, 2000);
    setInterval(() => checkAppUpdates(false), 10 * 60 * 1000);
  }

  function formatBytesMb(bytes) {
    const n = Number(bytes) || 0;
    if (!n) return '—';
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  function populateAppUpdateModal(info) {
    const curEl = document.getElementById('upd-current-version');
    const latEl = document.getElementById('upd-latest-version');
    const sizeEl = document.getElementById('upd-package-size');
    const ghEl = document.getElementById('upd-github-link');
    const installBtn = document.getElementById('btn-upd-install');
    const errEl = document.getElementById('upd-error-box');
    const progWrap = document.getElementById('upd-progress-wrap');
    const progBar = document.getElementById('upd-progress-bar');
    const statusTxt = document.getElementById('upd-status-text');
    const warnEl = document.getElementById('upd-reinstall-warn');
    const hlEl = document.getElementById('upd-highlights-box');

    if (curEl) curEl.textContent = info?.currentVersion ? `v${info.currentVersion}` : '—';
    if (latEl) latEl.textContent = info?.latestVersion ? `v${info.latestVersion}` : '—';
    if (sizeEl) sizeEl.textContent = formatBytesMb(info?.downloadSize);
    if (ghEl && info?.releaseUrl) ghEl.href = info.releaseUrl;

    const lang = window.LootI18n ? window.LootI18n.getLang() : 'en';
    const tr = (k, fb) => (window.LootI18n ? window.LootI18n.t(k, fb) : fb);

    if (warnEl) {
      warnEl.replaceChildren();
      if (info?.requiresCleanReinstall || info?.requiresPluginReinstall) {
        const title = document.createElement('strong');
        title.textContent = info.requiresCleanReinstall
          ? tr('upd_clean_reinstall_title', '⚠ Clean Reinstall Required')
          : tr('upd_plugin_reinstall_title', '⚠ Plugin Update Required (auto_tracker.asi)');
        const body = document.createElement('div');
        const serverNote = lang === 'ru' ? info.reinstallNoteRu : lang === 'pt' ? window.LootI18n.ui(info.reinstallNoteEn || '') : info.reinstallNoteEn;
        body.textContent = serverNote || (info.requiresCleanReinstall
          ? tr('upd_clean_reinstall_body', 'Fresh ZIP extract required.')
          : tr('upd_plugin_reinstall_body', 'Reinstall auto_tracker.asi via Setup -> Install Plugin with game closed.'));
        warnEl.appendChild(title);
        warnEl.appendChild(body);
        warnEl.classList.remove('hidden');
      } else {
        warnEl.classList.add('hidden');
      }
    }

    if (hlEl) {
      hlEl.replaceChildren();
      const rawList = (lang === 'ru' && Array.isArray(info?.highlightsRu) && info.highlightsRu.length)
        ? info.highlightsRu
        : (Array.isArray(info?.highlightsEn) ? info.highlightsEn : []);
      if (rawList.length > 0) {
        const hTitle = document.createElement('div');
        hTitle.className = 'upd-hl-title';
        hTitle.textContent = tr('upd_whats_new_heading', "What's new in this update:");
        const ul = document.createElement('ul');
        for (const item of rawList) {
          const li = document.createElement('li');
          li.textContent = lang === 'pt' ? window.LootI18n.ui(String(item)) : String(item);
          ul.appendChild(li);
        }
        hlEl.appendChild(hTitle);
        hlEl.appendChild(ul);
        hlEl.classList.remove('hidden');
      } else {
        hlEl.classList.add('hidden');
      }
    }

    if (errEl) {
      errEl.textContent = '';
      errEl.classList.add('hidden');
    }
    if (progWrap) progWrap.classList.add('hidden');
    if (progBar) progBar.style.width = '0%';
    if (statusTxt) statusTxt.textContent = window.LootI18n.ui("Preparing…");
    if (installBtn) {
      installBtn.disabled = !info?.canSelfUpdate;
    }
  }

  function openAppUpdateModal(customInfo = null) {
    const modal = document.getElementById('app-update-modal');
    if (!modal) return;
    const info = customInfo || state.latestUpdateInfo || {};
    if (customInfo) state.latestUpdateInfo = customInfo;
    populateAppUpdateModal(info);
    modal.classList.remove('hidden');
  }
  window.openAppUpdateModal = openAppUpdateModal;

  function initAppUpdaterModal() {
    const pill = document.getElementById('btn-app-update');
    const modal = document.getElementById('app-update-modal');
    const closeBtn = document.getElementById('btn-upd-close');
    const cancelBtn = document.getElementById('btn-upd-cancel');
    const installBtn = document.getElementById('btn-upd-install');
    const progWrap = document.getElementById('upd-progress-wrap');
    const progBar = document.getElementById('upd-progress-bar');
    const statusTxt = document.getElementById('upd-status-text');
    const errEl = document.getElementById('upd-error-box');

    let statusTimer = null;
    let healthTimer = null;
    let isSelfUpdating = false;

    window.addEventListener('pagehide', () => {
      if (localDashboard && !isSelfUpdating && navigator.sendBeacon) {
        navigator.sendBeacon('/api/app/window-closed', '{}');
      }
    });

    const closeModal = () => {
      if (modal) modal.classList.add('hidden');
    };

    if (pill) {
      pill.addEventListener('click', () => openAppUpdateModal(state.latestUpdateInfo));
    }
    const warnPill = document.getElementById('btn-plugin-reinstall');
    if (warnPill) {
      warnPill.addEventListener('click', () => document.getElementById('btn-vodka-setup')?.click());
    }
    closeBtn?.addEventListener('click', closeModal);
    cancelBtn?.addEventListener('click', closeModal);
    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeModal();
      });
    }

    const waitForServerRestart = () => {
      if (statusTimer) {
        clearInterval(statusTimer);
        statusTimer = null;
      }
      if (healthTimer) return;
      if (progBar) progBar.style.width = '100%';
      if (statusTxt) statusTxt.textContent = window.LootI18n.ui("Restarting LootGoblin Tracker… waiting for backend…");

      const started = Date.now();
      let sawDown = false;
      healthTimer = setInterval(async () => {
        if (Date.now() - started > 90000) {
          clearInterval(healthTimer);
          healthTimer = null;
          if (errEl) {
            errEl.textContent = window.LootI18n.ui("Server took too long to restart. Launch LootGoblinTracker.exe if needed and refresh this tab.");
            errEl.classList.remove('hidden');
          }
          return;
        }
        try {
          const res = await fetch('/api/health', { cache: 'no-store' });
          if (res.ok) {
            const h = await res.json().catch(() => null);
            const curTarget = state.latestUpdateInfo?.latestVersion;
            if (sawDown || (h && curTarget && h.version === curTarget) || Date.now() - started > 4000) {
              clearInterval(healthTimer);
              healthTimer = null;
              if (statusTxt) {
                statusTxt.textContent = (window.LootI18n?.getLang() === 'ru')
                  ? 'Обновлено! Закрываем старое окно…'
                  : window.LootI18n?.ui('Updated! Closing old window…') || 'Updated! Closing old window…';
              }
              window.close();
              setTimeout(() => {
                if (!window.closed) window.location.reload();
              }, 500);
            }
          } else {
            sawDown = true;
          }
        } catch {
          sawDown = true;
        }
      }, 800);
    };

    installBtn?.addEventListener('click', async () => {
      const info = state.latestUpdateInfo || {};
      if (errEl) {
        errEl.textContent = '';
        errEl.classList.add('hidden');
      }
      if (progWrap) progWrap.classList.remove('hidden');
      if (progBar) progBar.style.width = '5%';
      if (statusTxt) statusTxt.textContent = window.LootI18n.ui("Starting local self-update…");
      installBtn.disabled = true;

      try {
        if (state.switchingProfile) throw new Error('Active profile changed');
        await window.VodkaDB.saveBeforeUpdate();
        const res = await fetch('/api/app/self-update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetVersion: info.latestVersion || '',
            downloadUrl: info.downloadUrl || '',
            checksumUrl: info.checksumUrl || '',
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        isSelfUpdating = true;
      } catch (err) {
        isSelfUpdating = false;
        installBtn.disabled = false;
        if (errEl) {
          errEl.textContent = err && err.message ? err.message : window.LootI18n.ui("Failed to start update.");
          errEl.classList.remove('hidden');
        }
        return;
      }

      if (statusTimer) clearInterval(statusTimer);
      statusTimer = setInterval(async () => {
        try {
          const stRes = await fetch('/api/app/self-update/status', { cache: 'no-store' });
          if (!stRes.ok) {
            waitForServerRestart();
            return;
          }
          const st = await stRes.json();
          if (progBar && typeof st.percent === 'number') {
            progBar.style.width = `${Math.max(4, Math.min(100, st.percent))}%`;
          }
          if (statusTxt) {
            const mbNote = st.totalBytes > 0
              ? ` (${formatBytesMb(st.downloadedBytes)} / ${formatBytesMb(st.totalBytes)})`
              : '';
            statusTxt.textContent = `${window.LootI18n.ui(st.step || st.state)}${st.state === 'downloading' ? mbNote : ''}`;
          }
          if (st.state === 'restarting') {
            waitForServerRestart();
          } else if (st.state === 'error') {
            isSelfUpdating = false;
            clearInterval(statusTimer);
            statusTimer = null;
            installBtn.disabled = false;
            if (errEl) {
              errEl.textContent = (st.error && window.LootI18n.ui(st.error)) || window.LootI18n.ui("Self-update failed.");
              errEl.classList.remove('hidden');
            }
          }
        } catch {
          waitForServerRestart();
        }
      }, 350);
    });
  }

  function renderWhatsNewModal(payload) {
    const data = payload || state.whatsNewData;
    if (!data || !Array.isArray(data.releases)) return;
    const lang = window.LootI18n ? window.LootI18n.getLang() : 'en';
    const tr = (k, fb) => (window.LootI18n ? window.LootI18n.t(k, fb) : fb);

    const badgeEl = document.getElementById('wn-version-badge');
    const bannerEl = document.getElementById('wn-reinstall-banner');
    const bannerTxtEl = document.getElementById('wn-reinstall-text');
    const latestEl = document.getElementById('wn-latest-section');
    const histEl = document.getElementById('wn-history-list');

    if (badgeEl) {
      const fromSuffix = data.updatedFrom
        ? ` · ${tr('wn_updated_from', 'Updated from v{from}').replace('{from}', data.updatedFrom)}`
        : '';
      badgeEl.textContent = `v${data.currentVersion || ''}${fromSuffix}`;
    }

    if (bannerEl && bannerTxtEl) {
      const r = data.reinstall || {};
      const showWarn = Boolean(r.requiresCleanReinstall || r.pluginNeedsAction);
      bannerTxtEl.replaceChildren();
      if (showWarn) {
        const strong = document.createElement('strong');
        strong.textContent = r.requiresCleanReinstall
          ? tr('upd_clean_reinstall_title', '⚠ Clean Reinstall Required')
          : tr('upd_plugin_reinstall_title', '⚠ Plugin Update Required (auto_tracker.asi)');
        const p = document.createElement('div');
        const note = lang === 'ru' ? r.noteRu : lang === 'pt' ? window.LootI18n.ui(r.noteEn || '') : r.noteEn;
        p.textContent = note || (r.pluginLocked
          ? tr('upd_plugin_locked_body', 'Close the game and reinstall auto_tracker.asi via Setup.')
          : tr('upd_plugin_reinstall_body', 'Open Setup -> Install Plugin with game closed.'));
        bannerTxtEl.appendChild(strong);
        bannerTxtEl.appendChild(p);
        bannerEl.classList.remove('hidden');
      } else {
        bannerEl.classList.add('hidden');
      }
    }

    const buildReleaseCard = (rel, isCurrent) => {
      const card = document.createElement('div');
      card.className = `wn-release-card${isCurrent ? ' is-current' : ''}`;

      const head = document.createElement('div');
      head.className = 'wn-rel-head';
      const left = document.createElement('div');
      left.className = 'wn-rel-left';

      const verSpan = document.createElement('span');
      verSpan.className = 'wn-rel-ver';
      verSpan.textContent = `v${rel.version}`;
      left.appendChild(verSpan);

      const chSpan = document.createElement('span');
      chSpan.className = `wn-channel-badge ${rel.channel === 'beta' ? 'is-beta' : 'is-stable'}`;
      chSpan.textContent = window.LootI18n.ui(rel.channel === 'beta' ? 'BETA' : 'STABLE');
      left.appendChild(chSpan);

      if (rel.requiresCleanReinstall || rel.requiresPluginReinstall) {
        const tag = document.createElement('span');
        tag.className = 'wn-reinstall-tag';
        tag.textContent = rel.requiresCleanReinstall
          ? tr('wn_reinstall_badge', 'Clean Reinstall')
          : tr('wn_plugin_badge', 'Plugin Update');
        left.appendChild(tag);
      }

      const titleSpan = document.createElement('span');
      titleSpan.className = 'wn-rel-title';
      titleSpan.textContent = (lang === 'ru' && rel.titleRu) ? rel.titleRu : window.LootI18n.ui(rel.titleEn || '');
      left.appendChild(titleSpan);

      const dateSpan = document.createElement('span');
      dateSpan.className = 'wn-rel-date';
      dateSpan.textContent = rel.date || '';

      head.appendChild(left);
      head.appendChild(dateSpan);
      card.appendChild(head);

      const bullets = (lang === 'ru' && Array.isArray(rel.highlightsRu) && rel.highlightsRu.length)
        ? rel.highlightsRu
        : (Array.isArray(rel.highlightsEn) ? rel.highlightsEn : []);
      if (bullets.length > 0) {
        const ul = document.createElement('ul');
        ul.className = 'wn-rel-list';
        for (const item of bullets) {
          const li = document.createElement('li');
          li.textContent = window.LootI18n.getLang() === 'pt' ? window.LootI18n.ui(String(item)) : String(item);
          ul.appendChild(li);
        }
        card.appendChild(ul);
      }
      return card;
    };

    const curRel = data.currentRelease || data.releases[0];
    if (latestEl) {
      latestEl.replaceChildren();
      if (curRel) latestEl.appendChild(buildReleaseCard(curRel, true));
    }
    if (histEl) {
      histEl.replaceChildren();
      for (const rel of data.releases) {
        if (curRel && rel.version === curRel.version) continue;
        histEl.appendChild(buildReleaseCard(rel, false));
      }
    }
  }

  async function openWhatsNewModal(prefetched = null) {
    const modal = document.getElementById('whats-new-modal');
    if (!modal) return;
    let payload = prefetched || state.whatsNewData;
    if (!payload) {
      payload = await fetchJsonSafe('/api/app/whats-new');
      if (payload) state.whatsNewData = payload;
    }
    if (payload) renderWhatsNewModal(payload);
    modal.classList.remove('hidden');
  }
  window.openWhatsNewModal = openWhatsNewModal;

  let guideAfterNews = false;
  function initWhatsNewModal() {
    const modal = document.getElementById('whats-new-modal');
    const openBtn = document.getElementById('btn-whats-new');
    const closeBtn = document.getElementById('btn-wn-close');
    const ackBtn = document.getElementById('btn-wn-ack');
    const setupBtn = document.getElementById('btn-wn-open-setup');

    const closeAndAck = async () => {
      if (modal) modal.classList.add('hidden');
      if (guideAfterNews) {
        guideAfterNews = false;
        void checkOnboardingFirstRun(false, 6);
      }
      const curVer = state.whatsNewData?.currentVersion;
      if (curVer) {
        try {
          localStorage.setItem('lootgoblin_last_seen_version', curVer);
        } catch {}
        if (localDashboard) {
          try {
            await fetch('/api/app/whats-new/ack', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ version: curVer }),
            });
          } catch {}
        }
      }
    };

    openBtn?.addEventListener('click', () => {
      const sheet = document.getElementById('app-tools');
      if (sheet) sheet.open = false;
      void openWhatsNewModal();
    });
    closeBtn?.addEventListener('click', () => void closeAndAck());
    ackBtn?.addEventListener('click', () => void closeAndAck());
    modal?.addEventListener('click', (e) => {
      if (e.target === modal) void closeAndAck();
    });
    setupBtn?.addEventListener('click', () => {
      guideAfterNews = false;
      void closeAndAck();
      document.getElementById('btn-vodka-setup')?.click();
    });
    window.addEventListener('lootgoblin:lang-changed', () => {
      renderThresholdsAndOverall();
      if (modal && !modal.classList.contains('hidden')) renderWhatsNewModal();
      const updModal = document.getElementById('app-update-modal');
      if (updModal && !updModal.classList.contains('hidden') && state.latestUpdateInfo) {
        populateAppUpdateModal(state.latestUpdateInfo);
      }
    });
  }

  async function checkWhatsNew() {
    if (!localDashboard) return false;
    const data = await fetchJsonSafe('/api/app/whats-new');
    if (!data || !data.currentVersion) return false;
    state.whatsNewData = data;

    const warnPill = document.getElementById('btn-plugin-reinstall');
    if (warnPill && data.reinstall?.pluginNeedsAction) {
      warnPill.classList.remove('hidden');
      warnPill.hidden = false;
    }

    let prevLocal = '';
    try {
      prevLocal = localStorage.getItem('lootgoblin_last_seen_version') || '';
    } catch {}
    const upgradedLocally = Boolean(prevLocal && prevLocal !== data.currentVersion);
    const shouldOpen = Boolean(data.shouldAutoOpen || upgradedLocally);

    if (!prevLocal && !data.shouldAutoOpen) {
      try {
        localStorage.setItem('lootgoblin_last_seen_version', data.currentVersion);
      } catch {}
      return false;
    }
    if (shouldOpen) {
      await openWhatsNewModal(data);
      return true;
    }
    return false;
  }

  const GUIDE_VERSION = '1.7.8';
  const ONBOARDING_SLIDES = [
    {
      img: 'guide/guide-setup.svg',
      kickerEn: 'Step 1 · Setup',
      kickerRu: 'Шаг 1 · Подключение',
      titleEn: 'Connect Your Game & Saves in a Minute',
      titleRu: 'Подключение игры и сохранений за минуту',
      descEn: 'Close the game. In Setup, use Detect from folder and select the game runner folder. Save the path and install the plugin.',
      descRu: 'Закройте игру. В настройке выберите «Определить по папке» и укажите папку запуска игры. Сохраните путь и установите плагин.',
      bulletsEn: [
        'Use Manual only with an existing matching ScriptHook VI and native table.',
        'Save the story folder path to import existing progress.',
        'Use “⚙ Setup” in the top bar anytime to check plugin health.',
      ],
      bulletsRu: [
        'Ручная установка подходит только для уже установленных ScriptHook VI и таблицы нативов, совпадающих с комплектом.',
        'Сохраните путь к сюжетным сохранениям для импорта прогресса.',
        'Кнопка «⚙ Настройка» сверху всегда откроет мастер установки.',
      ],
    },
    {
      img: 'guide/guide-map.svg',
      kickerEn: 'Step 2 · HD Interactive Map',
      kickerRu: 'Шаг 2 · HD-карта Леониды',
      titleEn: 'Day / Night Vector Map, Filters & GPS Waypoints',
      titleRu: 'Векторная карта День / Ночь, фильтры и GPS-метки',
      descEn: 'Explore Leonida with crisp vector tiles, smooth marker clustering, global search, and one-click GPS waypoints that drop a clean removable route in game.',
      descRu: 'Исследуйте Леониду на чёткой векторной карте с кластеризацией, глобальным поиском и установкой съёмных GPS-маршрутов прямо в игре.',
      bulletsEn: [
        'Select categories and press + to save a preset. Star it to pin it to the sidebar.',
        'Follow player live position with an optional movement trail.',
        'Click “Show on map” from any checklist item to jump & open its card.',
      ],
      bulletsRu: [
        'Выберите категории и нажмите «+», чтобы сохранить пресет. Звезда закрепляет его на панели.',
        'Следование за игроком в реальном времени и необязательный след пути.',
        'Кнопка «Показать на карте» открывает точку и её карточку сразу.',
      ],
    },
    {
      img: 'guide/guide-native.svg',
      kickerEn: 'Step 3 · 3D Overlay',
      kickerRu: 'Шаг 3 · Оверлей в игре',
      titleEn: 'Pins Directly Over the Pause Map & Live Toasts',
      titleRu: 'Метки прямо поверх игровой карты и живые уведомления',
      descEn: 'Switch to Overlay mode to project tracked icons directly onto the in-game Pause Map, with green checkmarks on completed finds and sleek corner discovery popups.',
      descRu: 'В режиме «Оверлей» значки и зелёные галочки отображаются прямо поверх игровой карты паузы, а находки сопровождаются аккуратными уведомлениями.',
      bulletsEn: [
        'Use a static HUD for the minimap. By default, press N or hold Y for filters.',
        'Default controls on pins — F7 or RT + Y for GPS, F8 or Y for Found. Change keys in Settings.',
        'Customize toast position, size, sound, and duration in Settings.',
      ],
      bulletsRu: [
        'Для миникарты включите статичный HUD. По умолчанию фильтры открывает N или удержание Y.',
        'По умолчанию F7 или RT + Y ставит GPS, F8 или Y меняет отметку. Клавиши можно сменить в настройках.',
        'Позиция, размер, звук и длительность уведомлений настраиваются в «Настройках».',
      ],
    },
    {
      img: 'guide/guide-collection.svg',
      kickerEn: 'Step 4 · Collection & 2nd Screen',
      kickerRu: 'Шаг 4 · Коллекция и второй экран',
      titleEn: 'Visual Collection Album, Checklist & Phone Companion',
      titleRu: 'Альбом коллекций, чеклист и второй экран на телефоне',
      descEn: 'Browse cards, vehicles, weapons and animals in the album, or open the live synced map on your phone or tablet over Wi-Fi.',
      descRu: 'Смотрите карточки, транспорт, оружие и животных в альбоме или откройте синхронную карту на телефоне/планшете по Wi-Fi.',
      bulletsEn: [
        'Separate profiles let you track multiple playthroughs independently.',
        'Standalone Collection URL fits nicely on a second monitor.',
        'Open More → Phone for an instant QR code on your local network.',
      ],
      bulletsRu: [
        'Раздельные профили для нескольких независимых прохождений.',
        'Отдельная ссылка на альбом удобна для второго монитора.',
        'Меню «Ещё → Телефон» сразу показывает QR-код для локальной сети.',
      ],
    },
    {
      img: 'guide/guide-route.svg',
      kickerEn: 'Step 5 · Route GPS',
      kickerRu: 'Шаг 5 · Маршрут',
      titleEn: 'Send one stop at a time',
      titleRu: 'Навигация по точкам маршрута',
      descEn: 'In Route mode, add map pins in the order you want to visit them. Choose Start GPS on your gaming PC.',
      descRu: 'В режиме маршрута добавьте точки в нужном порядке. Запустите GPS на игровом ПК.',
      bulletsEn: [
        'Within 20 m the next stop is sent. Height counts when both elevations are known.',
        'Clearing or replacing the destination pauses navigation.',
        'Optional service visits are separate from completion.',
      ],
      bulletsRu: [
        'В радиусе 20 м включится следующая точка. Если известны обе высоты, учитывается перепад.',
        'Удаление или замена цели приостанавливает навигацию.',
        'Посещения заведений учитываются отдельно от прохождения.',
      ],
    },
    {
      img: 'guide/guide-containers.svg',
      kickerEn: 'Step 6 · Containers',
      kickerRu: 'Шаг 6 · Контейнеры',
      titleEn: 'Restore earlier finds',
      titleRu: 'Как вернуть старые находки',
      descEn: 'Yellow boxes and Scoop containers count as you loot them. Import your story save to recover earlier finds.',
      descRu: 'Жёлтые ящики и Scoop засчитываются при обыске. Для старых находок подключите сюжетное сохранение.',
      bulletsEn: [
        'Save the folder path in Setup and enable Game sync.',
        'Only unique matches count. Mark missing boxes manually.',
        'Click the photo counter to switch views on a pin.',
      ],
      bulletsRu: [
        'Сохраните путь в настройках и включите синхронизацию.',
        'Если нет точного совпадения, отметьте ящик вручную.',
        'Нажмите на счётчик фото, чтобы сменить снимок.',
      ],
    },
    {
      img: 'guide/guide-lite.svg',
      kickerEn: 'Step 7 · Editions',
      kickerRu: 'Шаг 7 · Версии',
      titleEn: 'Full or Lite?',
      titleRu: 'Full или Lite?',
      descEn: 'You are using Full. Keep it for the album, second screen and separate profiles. Lite is a separate download for the in-game map only.',
      descRu: 'Сейчас открыта Full. В ней есть альбом, второй экран и отдельные профили. Если нужна только игровая карта, можно скачать Lite.',
      bulletsEn: [
        'With the full plugin, Lite offers search, presets, GPS and automatic marks. The position-only adapter shows coordinates in the tray.',
        'With the full plugin, press N or hold Y on the pause map.',
        'Run one edition at a time. Progress profiles are separate.',
      ],
      bulletsRu: [
        'С полноценным плагином в Lite есть поиск, пресеты, GPS и автоотметки. Адаптер только для позиции показывает координаты в трее.',
        'С полноценным плагином на карте паузы нажмите N или удерживайте Y.',
        'Запускайте одну версию за раз. Профили хранятся отдельно.',
      ],
    },
    {
      img: 'guide/guide-settings.svg',
      kickerEn: 'Step 8 · Settings & Auto-Update',
      kickerRu: 'Шаг 8 · Настройки и автообновление',
      titleEn: 'Updates, Beta Channel & Diagnostics in One Click',
      titleRu: 'Обновления, бета-канал и диагностика в один клик',
      descEn: 'The dedicated “🎛 Settings” button in the top bar opens local auto-update checks, beta notifications, map data refresh, notification controls, and OBS URLs.',
      descRu: 'Отдельная кнопка «🎛 Настройки» в верхней панели сразу открывает проверку обновлений, бета-канал, обновление данных карты, уведомления и ссылки для OBS.',
      bulletsEn: [
        'In-app updater verifies SHA-256 locally and preserves your configs.',
        'Turn on Beta Update Notifications to receive v1.x.0-beta.N releases.',
        'Reopen this tour anytime via the topbar “📖 Guide” button.',
      ],
      bulletsRu: [
        'Локальное автообновление проверяет SHA-256 и сохраняет ваши настройки.',
        'Включите «Бета-обновления», чтобы получать сборки v1.x.0-beta.N.',
        'Вернуться к этому гайду можно кнопкой «📖 Гайд» в верхней панели.',
      ],
    },
  ];

  let onboardingIndex = 0;

  function renderOnboardingSlide(idx) {
    const safeIdx = Math.max(0, Math.min(ONBOARDING_SLIDES.length - 1, idx));
    onboardingIndex = safeIdx;
    const slide = ONBOARDING_SLIDES[safeIdx];
    const isRu = window.LootI18n && window.LootI18n.getLang() === 'ru';
    const isPt = window.LootI18n && window.LootI18n.getLang() === 'pt';

    const imgEl = document.getElementById('ob-slide-img');
    const kickerEl = document.getElementById('ob-slide-kicker');
    const titleEl = document.getElementById('ob-slide-title');
    const descEl = document.getElementById('ob-slide-desc');
    const bulletsEl = document.getElementById('ob-slide-bullets');
    const counterEl = document.getElementById('ob-step-counter');
    const dotsEl = document.getElementById('ob-dots');
    const prevBtn = document.getElementById('btn-ob-prev');
    const nextBtn = document.getElementById('btn-ob-next');
    const finishBtn = document.getElementById('btn-ob-finish');
    const setupCta = document.getElementById('btn-ob-setup');

    if (imgEl) {
      imgEl.src = isPt && slide.img === 'guide/guide-map.svg' ? 'guide/guide-map-pt.svg' :
        isPt && slide.img === 'guide/guide-settings.svg' ? 'guide/guide-settings-pt.svg' : slide.img;
      imgEl.alt = isRu ? slide.titleRu : window.LootI18n.ui(slide.titleEn);
    }
    if (kickerEl) kickerEl.textContent = isRu ? slide.kickerRu : window.LootI18n.ui(slide.kickerEn);
    if (titleEl) titleEl.textContent = isRu ? slide.titleRu : window.LootI18n.ui(slide.titleEn);
    if (descEl) descEl.textContent = isRu ? slide.descRu : window.LootI18n.ui(slide.descEn);
    if (counterEl) counterEl.textContent = `${safeIdx + 1} / ${ONBOARDING_SLIDES.length}`;

    if (bulletsEl) {
      bulletsEl.replaceChildren();
      const items = isRu ? slide.bulletsRu : slide.bulletsEn.map(window.LootI18n.ui);
      for (const line of items) {
        const li = document.createElement('li');
        li.textContent = line;
        bulletsEl.appendChild(li);
      }
    }

    if (dotsEl) {
      dotsEl.replaceChildren();
      ONBOARDING_SLIDES.forEach((_, i) => {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = `ob-dot${i === safeIdx ? ' active' : ''}`;
        dot.setAttribute('role', 'tab');
        dot.setAttribute('aria-selected', i === safeIdx ? 'true' : 'false');
        dot.setAttribute('aria-label', `${i + 1} / ${ONBOARDING_SLIDES.length}`);
        dot.addEventListener('click', () => renderOnboardingSlide(i));
        dotsEl.appendChild(dot);
      });
    }

    const isFirst = safeIdx === 0;
    const isLast = safeIdx === ONBOARDING_SLIDES.length - 1;
    if (prevBtn) prevBtn.disabled = isFirst;
    if (nextBtn) nextBtn.classList.toggle('hidden', isLast);
    if (finishBtn) finishBtn.classList.toggle('hidden', !isLast);
    if (setupCta) setupCta.classList.toggle('hidden', !isLast);
  }

  function openOnboardingModal(startIdx = 0) {
    const modal = document.getElementById('onboarding-modal');
    if (!modal) return;
    renderOnboardingSlide(startIdx);
    modal.classList.remove('hidden');
  }
  window.openOnboardingModal = openOnboardingModal;

  async function closeOnboardingModal(markSeen = true) {
    const modal = document.getElementById('onboarding-modal');
    if (modal) modal.classList.add('hidden');
    if (!markSeen) return;
    try {
      localStorage.setItem('lootgoblin_onboarding_seen', GUIDE_VERSION);
    } catch {}
    if (localDashboard) {
      try {
        await fetch('/api/vodka/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ onboardingSeen: true, guideVersion: GUIDE_VERSION }),
        });
      } catch {}
    }
  }

  function initOnboardingModal() {
    const modal = document.getElementById('onboarding-modal');
    if (!modal) return;
    const openBtn = document.getElementById('btn-open-guide');
    const closeBtn = document.getElementById('btn-ob-close');
    const skipBtn = document.getElementById('btn-ob-skip');
    const prevBtn = document.getElementById('btn-ob-prev');
    const nextBtn = document.getElementById('btn-ob-next');
    const finishBtn = document.getElementById('btn-ob-finish');
    const setupCta = document.getElementById('btn-ob-setup');

    openBtn?.addEventListener('click', () => {
      const sheet = document.getElementById('app-tools');
      if (sheet) sheet.open = false;
      openOnboardingModal(0);
    });
    closeBtn?.addEventListener('click', () => void closeOnboardingModal(true));
    skipBtn?.addEventListener('click', () => void closeOnboardingModal(true));
    finishBtn?.addEventListener('click', () => void closeOnboardingModal(true));
    setupCta?.addEventListener('click', () => {
      void closeOnboardingModal(true);
      document.getElementById('btn-vodka-setup')?.click();
    });
    prevBtn?.addEventListener('click', () => renderOnboardingSlide(onboardingIndex - 1));
    nextBtn?.addEventListener('click', () => renderOnboardingSlide(onboardingIndex + 1));
    modal.addEventListener('click', (e) => {
      if (e.target === modal) void closeOnboardingModal(true);
    });
    document.addEventListener('keydown', (e) => {
      if (modal.classList.contains('hidden')) return;
      if (e.key === 'Escape') {
        void closeOnboardingModal(true);
      } else if (e.key === 'ArrowRight' && onboardingIndex < ONBOARDING_SLIDES.length - 1) {
        renderOnboardingSlide(onboardingIndex + 1);
      } else if (e.key === 'ArrowLeft' && onboardingIndex > 0) {
        renderOnboardingSlide(onboardingIndex - 1);
      }
    });
    window.addEventListener('lootgoblin:lang-changed', () => {
      if (!modal.classList.contains('hidden')) renderOnboardingSlide(onboardingIndex);
    });
  }

  async function checkOnboardingFirstRun(isStandalone = false, startSlide = 0) {
    if (!localDashboard || isStandalone) return false;
    let seenLocal = false;
    try {
      seenLocal = localStorage.getItem('lootgoblin_onboarding_seen') === GUIDE_VERSION;
    } catch {}
    if (seenLocal) return false;

    const cfgPayload = await fetchJsonSafe('/api/vodka/config');
    if (cfgPayload?.config?.guideVersion === GUIDE_VERSION) {
      try {
        localStorage.setItem('lootgoblin_onboarding_seen', GUIDE_VERSION);
      } catch {}
      return false;
    }

    openOnboardingModal(startSlide);
    return true;
  }

  async function checkAppUpdates(forceHide = false, prefetched = null, forceFresh = false) {
    if (!localDashboard) return;
    const pill = document.getElementById('btn-app-update');
    if (!pill) return;
    const res = prefetched || (await fetchJsonSafe(`/api/app/update-check${forceFresh ? '?force=1' : ''}`));
    if (res) {
      state.latestUpdateInfo = res;
    }
    if (res && res.updateAvailable && res.releaseUrl) {
      pill.textContent = `${window.LootI18n.ui("⬆ Update v")}${res.latestVersion}`;
      pill.title = `v${res.currentVersion} → v${res.latestVersion} (${res.canSelfUpdate ? 'Local In-App Update' : 'GitHub Release'})`;
      pill.classList.remove('hidden');
      pill.hidden = false;
    } else if (forceHide) {
      pill.classList.add('hidden');
      pill.hidden = true;
    }
  }

  function scheduleWsReconnect() {
    if (state.wsReconnectTimer) return;
    state.wsReconnectAttempt += 1;
    const delay = Math.min(1000 * Math.pow(2, state.wsReconnectAttempt - 1), 30000);
    setWsStatusUI('reconnecting');
    state.wsReconnectTimer = setTimeout(() => {
      state.wsReconnectTimer = null;
      connectWebSocket();
    }, delay);
  }

  // --- Event Bindings ---

  function bindUiEvents() {
    const menus = document.querySelectorAll('.tool-menu');
    const fitMenus = () => {
      for (const menu of menus) {
        if (!menu.open) continue;
        const bottom = document.getElementById('mobile-nav').offsetHeight;
        const available = innerHeight - bottom - menu.getBoundingClientRect().bottom - 14;
        menu.style.setProperty('--sheet-height', Math.max(0, available) + 'px');
      }
    };
    for (const menu of menus) menu.addEventListener('toggle', fitMenus);
    window.addEventListener('resize', fitMenus);
    document.addEventListener('click', event => {
      for (const menu of menus) {
        if (!menu.open) continue;
        if (!menu.contains(event.target)) {
          menu.open = false;
        } else if (event.target.closest('button:not([aria-pressed]):not([data-map-style]), label')) {
          menu.open = false;
          if (menu.contains(document.activeElement)) menu.querySelector('summary').focus();
        }
      }
    });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      for (const menu of menus) {
        if (!menu.open) continue;
        menu.open = false;
        menu.querySelector('summary').focus();
      }
    });

    // View switcher
    document.querySelectorAll('.view-switcher button[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const view = btn.getAttribute('data-view');
        document.querySelectorAll('.view-switcher button[data-view]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const ws = document.getElementById('workspace');
        if (ws) ws.setAttribute('data-view', view);
        if (state.useLeaflet && state.map) {
          setTimeout(() => state.map.invalidateSize(), 60);
        } else {
          renderCanvasMap();
        }
      });
    });

    // Category checkboxes
    document.querySelectorAll('.cat-toggle').forEach((cb) => {
      cb.addEventListener('change', () => {
        if (cb.checked) state.activeCategories.add(cb.value);
        else state.activeCategories.delete(cb.value);
        renderMarkers();
      });
    });

    // Follow player
    const followBtn = document.getElementById('btn-follow');
    if (followBtn) {
      followBtn.addEventListener('click', () => {
        state.followPlayer = !state.followPlayer;
        state.followAnchor = null;
        if (state.followPlayer && state.lastTelemetry) updatePlayerOnMap(state.lastTelemetry);
        syncMapButtons();
      });
    }

    document.getElementById('btn-clear-trail')?.addEventListener('click', clearTrail);

    // Toggle gtadb.org tiles
    document.getElementById('chk-tiles')?.addEventListener('change', (e) => {
      state.tilesEnabled = Boolean(e.target.checked);
      if (state.useLeaflet && state.map && state.tileLayer) {
        if (state.tilesEnabled) state.tileLayer.addTo(state.map);
        else state.map.removeLayer(state.tileLayer);
      }
    });

    // Calibration controls
    document.getElementById('btn-calibrate')?.addEventListener('click', () => {
      renderCalibrationModal();
      document.getElementById('calib-modal')?.classList.remove('hidden');
    });
    document.getElementById('btn-calib-close')?.addEventListener('click', () => {
      document.getElementById('calib-modal')?.classList.add('hidden');
    });
    document.getElementById('btn-calib-modal')?.addEventListener('click', () => {
      renderCalibrationModal();
      document.getElementById('calib-modal')?.classList.remove('hidden');
    });
    document.getElementById('btn-calib-pick-mode')?.addEventListener('click', () => {
      document.getElementById('calib-modal')?.classList.add('hidden');
      setCalibrationMode(true);
    });
    document.getElementById('btn-calib-cancel')?.addEventListener('click', () => {
      setCalibrationMode(false);
    });
    document.getElementById('btn-calib-clear')?.addEventListener('click', () => {
      state.calibPoints = [];
      renderCalibrationPins();
      renderCalibrationModal();
      updateCalibrationStepHint();
    });
    document.getElementById('btn-calib-submit')?.addEventListener('click', submitCalibration);

    document.getElementById('story-spoilers').addEventListener('change', () => renderCatalogTable(true));
    // Catalog tabs, subcategory filter, search & smooth infinite scroll
    document.querySelectorAll('#catalog-tabs .tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('#catalog-tabs .tab').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        state.activeTab = tab.getAttribute('data-tab') || 'collectibles';
        state.subcatFilter = 'all';
        saveFilters();
        updateCatalogSubcatDropdown();
        renderCatalogTable(true);
      });
    });

    document.getElementById('catalog-subcat-filter')?.addEventListener('change', (e) => {
      state.subcatFilter = e.target.value || 'all';
      saveFilters();
      renderCatalogTable(true);
    });

    document.getElementById('catalog-search')?.addEventListener('input', (e) => {
      state.searchQuery = e.target.value || '';
      saveFilters();
      renderCatalogTable(true);
    });

    document.getElementById('catalog-status-filter')?.addEventListener('change', (e) => {
      state.statusFilter = e.target.value || 'all';
      saveFilters();
      renderCatalogTable(true);
    });

    const tableWrap = document.querySelector('.catalog-table-wrap');
    if (tableWrap) {
      tableWrap.addEventListener('scroll', () => {
        if (tableWrap.scrollTop + tableWrap.clientHeight >= tableWrap.scrollHeight - 180) {
          const total = (state.catalog[state.activeTab] || []).length;
          if ((state.renderedRowsLimit || 300) < total) {
            state.renderedRowsLimit = (state.renderedRowsLimit || 300) + 400;
            renderCatalogTable(false);
          }
        }
      });
    }

    // Export / Import JSON
    async function downloadProgress(reason) {
      const data = reason ? await window.VodkaDB.getRecovery(reason) : await window.VodkaDB.exportAllData();
      if (!data) return showToast(window.LootI18n.t('backup_missing'));
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `gta6-progress-${reason ? "before-"+reason+"-" : ""}${data.exportedAt.slice(0,10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(window.LootI18n.ui("Progress exported to JSON"));
    }
    const legacyHoopButton=document.getElementById('btn-legacy-hoops');
    if(legacyHoopButton){
      legacyHoopButton.hidden=!localDashboard;
      legacyHoopButton.addEventListener('click',async ()=>{
        if(progressEditsBlocked())return;
        const ctx=manualContext(), same=()=>!progressEditsBlocked()&&JSON.stringify(ctx)===JSON.stringify(manualContext());
        try {
          const review=await manualRequest('pin-toggle',{...ctx,legacyHoopReview:true});
          if(!same())return;
          document.getElementById('legacy-hoop-review')?.remove();
          const dialog=document.createElement('dialog');dialog.id='legacy-hoop-review';
          dialog.style.cssText='max-width:min(38rem,92vw);max-height:85vh;overflow:auto;color:inherit;background:var(--bg-card,#18212c);padding:1rem;border:1px solid #8894a8;';
          const ru=window.LootI18n?.getLang()==='ru';
          const title=document.createElement('h3');title.textContent=ru?'Старые отметки баскетбола':window.LootI18n.ui('Legacy hoop marks');dialog.append(title);
          const desc=document.createElement('p');desc.textContent=ru?'11 неточных старых точек исключены из 100 проверенных колец. Отметки не переносятся автоматически. При необходимости отметь правильное новое кольцо отдельно.':window.LootI18n.ui('11 uncertain old pins are excluded from the 100 exact hoops. Marks never transfer automatically. Mark the correct new hoop separately if needed.');dialog.append(desc);
          for(const row of review.rows){
            const records=()=>[...state.progressMap.values()].filter(r=>normalizeHash(r.item_hash)===row.id&&(r.slotId||null)===(ctx.gameSync?ctx.slot:'offline'));
            const line=document.createElement('p');
            const label=document.createElement('span');
            const current=records();
            const status=()=>window.LootI18n.ui(current.some(r=>r.collected===true)||row.found===true?'FOUND':current.length||row.found!==null?'CLEARED':'not recorded');
            label.textContent=row.name+' ['+row.id+'] '+row.wx+' / '+row.wy+' — '+status()+' ';line.append(label);
            const clear=document.createElement('button');clear.type='button';clear.className='btn btn-sm';clear.textContent=ru?'Очистить':window.LootI18n.ui('Clear');
            clear.disabled=!current.length&&row.found===null;
            clear.addEventListener('click',async ()=>{
              if(!same())return;
              clear.disabled=true;
              try{
                await manualRequest('pin-toggle',{...ctx,legacyHoopClear:true,id:row.id});
                const changed=records().map(r=>({...r,collected:false,source:'manual',updatedAt:Date.now()}));
                if(same()){
                  await window.VodkaDB.bulkSetProgress(changed,[],ctx.profile);
                  if(same())for(const r of changed){rememberManualRow(r);state.progressMap.set(r.itemKey,r);}
                }
                label.textContent=row.name+' ['+row.id+'] '+row.wx+' / '+row.wy+' — '+window.LootI18n.ui('CLEARED')+' ';
              }catch(e){clear.disabled=false;showToast(e.message);}
            });
            line.append(clear);dialog.append(line);
          }
          const close=document.createElement('button');close.type='button';close.className='btn btn-sm';close.textContent=ru?'Закрыть':window.LootI18n.ui('Close');close.addEventListener('click',()=>dialog.close());dialog.append(close);
          dialog.addEventListener('close',()=>dialog.remove(),{once:true});document.body.append(dialog);dialog.showModal();
        }catch(e){showToast(e.message);}
      });
    }
    for (const [id,reason] of [['btn-export',''],['backup-import','import'],['backup-update','update']]) {
      document.getElementById(id)?.addEventListener('click', () => {
        downloadProgress(reason).catch(err=>showToast(err.message));
      });
    }

    document.getElementById('file-import')?.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const scope = window.VodkaDB.captureProgressScope(), pid = scope.profile;
        if (progressEditsBlocked()) throw new Error('Active profile or save changed');
        const json = JSON.parse(await file.text());
        window.VodkaDB.assertProgressScope(scope);
        if (progressEditsBlocked()) throw new Error('Active profile or save changed');
        const records = await window.VodkaDB.importAllData(json);
        const keys = await window.VodkaDB.getMeta('unnamed:' + pid);
        window.VodkaDB.assertProgressScope(scope);
        if (progressEditsBlocked()) return;
        state.backupKeys = keys;
        state.progressMap.clear();
        scopedManualRows.clear();
        importedRows.clear();
        for (const r of records) {
          if (!isLegacyWeaponMark(r)) loadProgressRow(r);
        }
        activateManualRows();
        if (state.lastServerProgress) {refreshManualOnSnapshot=true;state.restoreSnapshot(state.lastServerProgress);}
        if (json.calibration) applyCalibrationState(json.calibration);
        updateTabCounts();
        renderThresholdsAndOverall();
        renderCatalogTable();
        showToast(window.LootI18n.ui('Imported {n} progress records').replace('{n}', records.length));
      } catch (err) {
        showToast(`${window.LootI18n.ui("Import failed: ")}${err.message}`);
      } finally {
        e.target.value = '';
      }
    });
  }

  // --- Bootstrap ---

  async function boot() {
    if (!localDashboard) {
      for (const id of ['btn-calibrate','btn-waypoint-clear','btn-mock-toggle','btn-vodka-setup','btn-phone-qr']) {
        document.getElementById(id)?.classList.add('hidden');
      }
    }
    bindUiEvents();
    initMap();

    // 1. Load persisted IndexedDB state
    try {
      const savedRecords = await window.VodkaDB.getAllProgress();
      state.backupKeys = await window.VodkaDB.getMeta('unnamed:' + window.VodkaDB.getActiveProfileId());
      let hadLegacyRandomEvents = false;
      for (const r of savedRecords) {
        if (!r || !r.itemKey || isLegacyWeaponMark(r)) continue;
        if (r.source === 'random_event') {
          hadLegacyRandomEvents = true;
          continue;
        }
        loadProgressRow(r);
      }
      if (hadLegacyRandomEvents && typeof window.VodkaDB.clearProgressBySource === 'function') {
        window.VodkaDB.clearProgressBySource('random_event').catch(() => {});
      }
      const savedCal = await window.VodkaDB.getMeta('calibration');
      if (savedCal) applyCalibrationState(savedCal);
    } catch (_err) {
      // non-fatal
    }

    // 2. Fetch backend datasets in parallel (places.json + unique_weapons.json + extra_pois.json + extended meta)
    const [placesData, weaponsData, extraPoisData, markersData, thresholdsData, catalogData, calData, serverProgress, extendedData, healthData] = await Promise.all([
      fetchJsonSafe('/api/map/places.json'),
      fetchJsonSafe('/api/map/weapons.json'),
      fetchJsonSafe('/api/map/extra_pois.json'),
      fetchJsonSafe('/api/data/markers'),
      fetchJsonSafe('/api/data/thresholds'),
      fetchJsonSafe('/api/data/catalog'),
      fetchJsonSafe('/api/calibration'),
      fetchJsonSafe('/api/progress'),
      fetchJsonSafe('/api/data/extended'),
      fetchJsonSafe('/api/health')
    ]);
    if (healthData && healthData.ports && Number.isFinite(healthData.ports.ws)) {
      state.wsPort = healthData.ports.ws;
    }
    if (healthData && (healthData.pluginSync || typeof healthData.pluginOutdated === 'boolean')) {
      handlePluginSyncStatus({
        ...(healthData.pluginSync || { status: 'idle' }),
        pluginOutdated: Boolean(healthData.pluginOutdated),
      });
    }
    const presets = extendedData?.standouts || [];
    const presetByLocation = new Map();
    for (const preset of presets) {
      standoutVariantIds.add(normalizeHash(preset.id));
      if (preset.extraPin && Array.isArray(extraPoisData)) extraPoisData.push(preset.extraPin);
      for (const alias of preset.aliases || []) vehicleAliases.set(alias, preset.id);
      for (const id of preset.locations) presetByLocation.set(id, preset.id);
    }
    if (extendedData && extendedData.ok) {
      state.extendedData = extendedData;
    }

    // Map Style Switcher (Day / Night)
    document.querySelectorAll('#map-style-switcher [data-map-style]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const style = btn.getAttribute('data-map-style');
        document.querySelectorAll('#map-style-switcher [data-map-style]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        if (window.LeonidaHDMap) {
          window.LeonidaHDMap.setStyle(style, document.getElementById('map'));
        }
      });
    });

    // Markers: exact gta6map.io 11-section layout with eye toggles & pixel-exact places.json world coords
    const toggleHost = document.getElementById('category-toggles');
    if (placesData && placesData.pts && Array.isArray(placesData.groups)) {
      const catMetaById = new Map();
      for (const c of placesData.cats || []) {
        catMetaById.set(c.id, c);
      }

      const GTA6MAP_SECTIONS = [
        {
          id: 'important',
          title: 'PROPERTIES',
          items: [
            { key: 'safehouses', label: 'Safehouses', catIds: ['safehouses'], icon: 'safehouse', defaultOn: true },
            { key: 'garages', label: 'Garages', catIds: ['garages', 'garages-for-sale'], icon: 'garage', defaultOn: true }
          ]
        },
        {
          id: 'missions',
          title: 'MISSIONS',
          items: [
            { key: 'side-missions', label: 'Side missions', catIds: ['side-missions'], icon: 'side_mission', defaultOn: true },
            { key: 'encounters', label: 'Random events', catIds: ['encounters'], icon: 'random_event', defaultOn: true },
            { key: 'contacts', label: 'Contacts', catIds: ['contacts'], icon: 'contact' },
            { key: 'easter-eggs', label: 'Easter eggs', catIds: ['easter-eggs'], icon: 'easter_egg' },
            { key: 'vice-city-portals', label: 'Vice City Portals', catIds: ['vice-city-portals'], icon: 'portal' }
          ]
        },
        {
          id: 'robberies',
          title: 'ROBBERIES',
          items: [
            { key: 'jewelry', label: "Smash 'n' Grabs", catIds: ['jewelry'], icon: 'smash_grab', defaultOn: true },
            { key: 'atms', label: 'ATMs', catIds: ['atms', 'atm-towables'], icon: 'atm' },
            { key: 'payday-loans', label: 'Payday loans', catIds: ['payday-loans'], icon: 'payday' },
            { key: 'banks', label: 'Banks', catIds: ['banks'], icon: 'bank', defaultOn: true },
            { key: 'big-banks', label: 'Big banks', catIds: ['big-banks'], icon: 'big_bank', defaultOn: true },
            { key: 'operations', label: 'Illegal operations', catIds: ['operations'], icon: 'gang_operation', defaultOn: true },
            { key: 'labs', label: 'Kitty Litter Labs', catIds: ['labs'], icon: 'kitty_lab' },
            { key: 'pawn-shops', label: 'Fences', catIds: ['pawn-shops'], icon: 'fence' },
            { key: 'safes', label: 'Safes', catIds: ['safes', 'keypad-doors'], icon: 'safe' }
          ]
        },
        {
          id: 'activities',
          title: 'ACTIVITIES',
          items: [
            { key: 'fishing', label: 'Fishing spots', catIds: ['fishing'], icon: 'fishing', defaultOn: true },
            { key: 'hunting', label: 'Hunting', catIds: ['hunting'], icon: 'hunting', defaultOn: true },
            { key: 'golf', label: 'Golf', catIds: ['golf', 'minigolf'], icon: 'golf', defaultOn: true },
            { key: 'hoops', label: 'Basketball hoops', catIds: ['hoops'], icon: 'hoops' },
            { key: 'pool', label: 'Pool tables', catIds: ['pool'], icon: 'pool' },
            { key: 'races', label: 'Races', catIds: ['races'], icon: 'race', defaultOn: true },
            { key: 'shooting-ranges', label: 'Shooting ranges', catIds: ['shooting-ranges'], icon: 'shooting' },
            { key: 'arcade', label: 'Arcade machines', catIds: ['arcade'], icon: 'arcade' },
            { key: 'drone-races', label: 'Drone races', catIds: ['drone-races'], icon: 'drone' },
            { key: 'gang-compounds', label: 'Gang compounds', catIds: ['gang-compounds'], icon: 'gang_compound', defaultOn: true },
            { key: 'gyms', label: 'Gyms', catIds: ['gyms'], icon: 'gym' },
            { key: 'clubs', label: 'Nightclubs', catIds: ['clubs'], icon: 'nightclub', defaultOn: true },
            { key: 'car-meets', label: 'Car meets', catIds: ['car-meets'], icon: 'car_meet' },
            { key: 'meditations', label: 'Meditation spots', catIds: ['meditations'], icon: 'meditation' }
          ]
        },
        {
          id: 'stunts',
          title: 'STUNTS',
          items: [
            { key: 'stunt-jumps', label: 'Stunt jumps', catIds: ['stunt-jumps'], icon: 'stunt_jump', defaultOn: true },
            { key: 'under-bridges', label: 'Under the bridges', catIds: ['under-bridges'], icon: 'under_bridge' },
            { key: 'knife-flights', label: 'Knife flights', catIds: ['knife-flights'], icon: 'knife_flight' },
            { key: 'base-jumps', label: 'BASE jumps', catIds: ['base-jumps'], icon: 'base_jump' },
            { key: 'parachuting', label: 'Parachuting', catIds: ['parachuting'], icon: 'parachuting' }
          ]
        },
        {
          id: 'collectibles',
          title: 'COLLECTIBLES',
          items: [
            { key: 'landmarks', label: 'WAiNK landmarks', catIds: ['landmarks'], icon: 'waink_landmark', defaultOn: true },
            { key: 'sculptures', label: 'WAiNK sculptures', catIds: ['sculptures'], icon: 'waink_sculpture' },
            { key: 'curiosities', label: 'WAiNK curiosities', catIds: ['curiosities'], icon: 'waink_curiosity' },
            { key: 'billboards', label: 'Peewees billboards', catIds: ['billboards'], icon: 'billboard' },
            { key: 'no-flusher', label: 'No Flusher tags', catIds: ['no-flusher'], icon: 'tag' },
            { key: 'book-swaps', label: 'Book swaps', catIds: ['book-swaps'], icon: 'book_swap' },
            { key: 'reading', label: 'Magazines', catIds: ['reading'], icon: 'magazine' },
            { key: 'playlists', label: 'Unique playlists', catIds: ['playlists'], icon: 'playlist' },
            { key: 'murals', label: 'Murals', catIds: ['murals'], icon: 'mural' },
            { key: 'meteorites', label: 'Meteorites', catIds: ['meteorites'], icon: 'meteorite' },
            { key: 'flamingos', label: 'Cocaine Flamingos', catIds: ['flamingos'], icon: 'flamingo', defaultOn: true },
            { key: 'street-art', label: 'Ahol street art', catIds: ['street-art'], icon: 'street_art' },
            { key: 'effigies', label: "Skunk Ape Effigies (Kirk's)", catIds: ['effigies'], icon: 'effigy' },
            { key: 'kenton', label: "Kenton's treasures", catIds: ['kenton'], icon: 'kenton' },
            { key: 'treasures', label: 'Treasures & Stashes', catIds: ['treasures'], icon: 'treasure' },
            { key: 'underwater', label: 'Underwater discoveries', catIds: ['underwater'], icon: 'underwater' },
            { key: 'watches', label: 'Luxury watches', catIds: ['watches'], icon: 'watch' },
            { key: 'doubloons', label: 'Doubloons', catIds: ['doubloons'], icon: 'doubloon' },
            { key: 'yellow-loot-boxes', label: 'Yellow loot boxes', catIds: ['yellow-loot-boxes'], icon: 'loot_box' },
            { key: 'scoops', label: 'Scoop containers', catIds: ['scoops'], icon: 'scoop' },
            { key: 'hidden-packages', label: 'Hidden packages', catIds: ['hidden-packages'], icon: 'hidden_pkg' },
            { key: 'clothing-pickups', label: 'Clothing pickups', catIds: ['clothing-pickups'], icon: 'clothing_pickup' },
            { key: 'bottles', label: 'Message in a bottle', catIds: ['bottles'], icon: 'bottle' },
            { key: 'style-magazines', label: 'Style magazines', catIds: ['style-magazines', 'tattoo-magazines'], icon: 'style_mag' },
            { key: 'new-discoveries', label: 'New upstream discoveries', catIds: ['new-discoveries'], icon: 'discovery' }
          ]
        },
        {
          id: 'cards',
          title: 'COLLECTIBLE CARDS',
          dynamicCardSets: true,
          items: []
        },
        {
          id: 'standout-vehicles',
          title: 'STANDOUT VEHICLES',
          dynamicStandoutClasses: true,
          items: []
        },
        {
          id: 'vehicles',
          title: 'VEHICLES',
          items: [
            { key: 'randy-wishlist', label: "Randy's Wish List", catIds: ['randy-wishlist'], icon: 'randy_car', defaultOn: true },
            { key: 'moses-vehicles', label: 'Vehicles for Moses', catIds: ['moses-vehicles'], icon: 'moses_car', defaultOn: true },
            { key: 'wyman', label: 'Find cars for Wyman', catIds: ['wyman'], icon: 'wyman_car', defaultOn: true },
            { key: 'mod-shops', label: 'Vehicle mod shops', catIds: ['mod-shops'], icon: 'mod_shop' },
            { key: 'pay-n-spray', label: "Pay 'n' Sprays", catIds: ['pay-n-spray'], icon: 'pay_n_spray' },
            { key: 'gas-stations', label: 'Gas stations', catIds: ['gas-stations'], icon: 'gas_station' },
            { key: 'fuel-pumps', label: 'Fuel pumps', catIds: ['fuel-pumps'], icon: 'fuel_pump' },
            { key: 'car-washes', label: 'Car washes', catIds: ['car-washes'], icon: 'car_wash' },
            { key: 'chargers', label: 'Electric chargers', catIds: ['chargers'], icon: 'ev_charger' },
            { key: 'bus-stops', label: 'Bus stops', catIds: ['bus-stops'], icon: 'bus_stop' },
            { key: 'trains', label: 'Train stations', catIds: ['trains'], icon: 'train' },
            { key: 'ferries', label: 'Ferry terminals', catIds: ['ferries'], icon: 'ferry' },
            { key: 'airports', label: 'Airports & airfields', catIds: ['airports'], icon: 'airport' },
            { key: 'helipads', label: 'Helipads', catIds: ['helipads'], icon: 'helipad' },
            { key: 'car-dealerships', label: 'Car dealerships', catIds: ['car-dealerships'], icon: 'dealership' },
            { key: 'rentals', label: 'Rental vehicles', catIds: ['rentals'], icon: 'rental' },
            { key: 'vehicle-spawns', label: 'Vehicle spawns', catIds: ['vehicle-spawns'], icon: 'v_spawn' }
          ]
        },
        {
          id: 'weapons',
          title: 'WEAPONS',
          items: [
            { key: 'unique-weapons', label: 'Unique weapons', catIds: ['unique-weapons'], icon: 'unique_weapon', defaultOn: true },
            { key: 'armor-spawns', label: 'Body armor', catIds: ['armor-spawns'], icon: 'armor' },
            { key: 'gun-stores', label: 'Ammu-Nation / Gun stores', catIds: ['gun-stores'], icon: 'weapon', defaultOn: true }
          ]
        },
        {
          id: 'style',
          title: 'STYLE',
          items: [
            { key: 'clothes', label: 'Clothing', catIds: ['clothes'], icon: 'clothes' },
            { key: 'footwear', label: 'Footwear', catIds: ['footwear'], icon: 'footwear' },
            { key: 'hair', label: 'Hair & beauty', catIds: ['hair'], icon: 'hair' },
            { key: 'tattoos', label: 'Tattoo parlors', catIds: ['tattoos'], icon: 'tattoo' },
            { key: 'electronics', label: 'Electronics', catIds: ['electronics'], icon: 'electronics' }
          ]
        },
        {
          id: 'food',
          title: 'FOOD & DRINK',
          items: [
            { key: 'convenience', label: 'Convenience stores', catIds: ['convenience'], icon: 'convenience' },
            { key: 'fast-food', label: 'Fast food', catIds: ['fast-food'], icon: 'fast_food' },
            { key: 'cafes', label: 'Cafes & takeout', catIds: ['cafes'], icon: 'cafe' },
            { key: 'liquor', label: 'Liquor stores', catIds: ['liquor'], icon: 'liquor' },
            { key: 'bars', label: 'Bars', catIds: ['bars'], icon: 'bar' },
            { key: 'street-food', label: 'Street food', catIds: ['street-food'], icon: 'street_food' }
          ]
        },
        {
          id: 'local-places',
          title: 'LOCAL PLACES',
          items: [
            { key: 'marinas', label: 'Marinas', catIds: ['marinas'], icon: 'marina' },
            { key: 'parking-garages', label: 'Parking garages', catIds: ['parking-garages'], icon: 'parking' },
            { key: 'cinemas', label: 'Cinemas', catIds: ['cinemas'], icon: 'cinema' },
            { key: 'cities-towns', label: 'Cities & towns', catIds: ['cities-towns'], icon: 'city_town' },
            { key: 'fire-stations', label: 'Fire stations', catIds: ['fire-stations'], icon: 'fire_station' },
            { key: 'hospitals', label: 'Hospitals', catIds: ['hospitals'], icon: 'hospital' },
            { key: 'local-landmarks', label: 'Landmarks', catIds: ['local-landmarks'], icon: 'local_landmark' },
            { key: 'police-stations', label: 'Police stations', catIds: ['police-stations'], icon: 'police_station' }
          ]
        }
      ];

      const catIdToItemSpec = new Map();
      state.subcatToCatIds = new Map();
      for (const sec of GTA6MAP_SECTIONS) {
        for (const item of sec.items) {
          if (item.key && Array.isArray(item.catIds)) {
            state.subcatToCatIds.set(String(item.key).toLowerCase(), item.catIds.map((c) => String(c).toLowerCase()));
          }
          for (const cid of item.catIds) {
            catIdToItemSpec.set(cid, { sec, item });
          }
        }
      }

      const vehicleSection = GTA6MAP_SECTIONS.find(s => s.id === 'vehicles');
      vehicleSection.items.push({key:'unassigned-vehicle-pins', icon:'unverified_car',
        label:'Unverified locations'});
      const parsedMarkers = [];
      const subcatTotals = new Map();
      const cardSetsSeen = new Map();
      const standoutClassesSeen = new Map();
      const activeSubcats = new Set();

      for (const sec of GTA6MAP_SECTIONS) {
        for (const item of sec.items) {
          if (item.defaultOn) activeSubcats.add(item.key);
        }
      }

      const getAt = (col, idx) => (col && col[idx] !== undefined && col[idx] !== null ? String(col[idx]) : '');

      // Any category the updater took from fbritoferreira/gta6 (more complete) replaces the places.json bucket
      const replacedByExtras = new Set(Array.isArray(extraPoisData) && extraPoisData.length ? ['standouts', 'jewelry'] : []);
      if (Array.isArray(extraPoisData)) {
        for (const ep of extraPoisData) if (ep && ep.replacesPlaces && ep.subcat) replacedByExtras.add(ep.subcat);
      }

      for (const [catId, bucket] of Object.entries(placesData.pts)) {
        if (replacedByExtras.has(catId)) continue;
        if (!bucket || !Array.isArray(bucket.p)) continue;
        const meta = catMetaById.get(catId) || { name: catId, group: 'waink', desc: '' };
        const coords = bucket.p;
        const ids = bucket.id || null;
        const titles = bucket.t || null;
        const subs = bucket.s || null;
        const hashes = bucket.h || null;
        const keys = bucket.k || null;
        const count = Math.floor(coords.length / 3);

        for (let i = 0; i < count; i += 1) {
          const wx = coords[i * 3];
          const wy = coords[i * 3 + 1];
          const wz = coords[i * 3 + 2];

          const rawId = getAt(ids, i);
          const rawTitle = getAt(titles, i);
          const rawSub = getAt(subs, i);
          const rawHash = getAt(hashes, i);
          const rawKey = getAt(keys, i);

          let subcatKey = catId;
          let sectionTitle = (meta.group || 'COLLECTIBLES').toUpperCase();
          let catLabel = meta.name;

          if (catId === 'cards') {
            const setName = rawSub || 'Collectible cards';
            subcatKey = `cardset:${setName}`;
            sectionTitle = 'COLLECTIBLE CARDS';
            catLabel = `${setName} cards`;
            if (!cardSetsSeen.has(subcatKey)) {
              cardSetsSeen.set(subcatKey, { key: subcatKey, label: catLabel, icon: 'card' });
            }
          } else if (catIdToItemSpec.has(catId)) {
            const mapped = catIdToItemSpec.get(catId);
            subcatKey = mapped.item.key;
            sectionTitle = mapped.sec.title;
            catLabel = mapped.item.label;
          }

          subcatTotals.set(subcatKey, (subcatTotals.get(subcatKey) || 0) + 1);
          const title = rawTitle || rawSub || `${catLabel} #${i + 1}`;
          const subtitle = rawTitle && rawSub ? rawSub : '';

          let gameHash = catId === 'cards' ? window.CollectionUI.alternateCard(rawId,subcatKey,title) : '';
          if ((catId === 'stunt-jumps' || catId === 'under-bridges' || catId === 'knife-flights') && rawKey !== '') {
            gameHash = normalizeHash(rawKey);
          } else if (catId === 'doubloons' && rawKey !== '') {
            gameHash = joaat32Hex(`golddoubloonlocation${rawKey.padStart(3, '0')}`);
          } else if (catId === 'watches' && title) {
            const lowerTitle = title.toLowerCase();
            const match = HIDEOUT_WATCH_BY_KEYWORD.find(([kw]) => lowerTitle.includes(kw));
            if (match) gameHash = joaat32Hex(`watch${match[1]}`);
          }

          parsedMarkers.push({
            id: rawId || `${catId}_${i}`,
            name: title,
            subtitle,
            desc: (catId === 'scoops' && getAt(bucket.descriptions, i)) || rawHash || meta.desc || '',
            screenshotUrl: catId === 'scoops' ? getAt(bucket.pictures, i) : '',
            gameHash,
            category: meta.group || 'collectibles',
            sectionTitle,
            catId,
            subcatKey,
            catName: catLabel,
            region: '',
            wx,
            wy,
            wz,
            x: (wx - LAND_WORLD.xMin) / (LAND_WORLD.xMax - LAND_WORLD.xMin),
            y: (LAND_WORLD.yMax - wy) / (LAND_WORLD.yMax - LAND_WORLD.yMin)
          });
        }
      }

      const extUniqueWeaps = (state.extendedData && state.extendedData.weapons && Array.isArray(state.extendedData.weapons.unique))
        ? state.extendedData.weapons.unique
        : [];
      const verified = state.extendedData?.collectionDetails?.weapons?.items || {};
      const subKey = 'unique-weapons';
      state.catalog.weapons = [];
      for (const {hash,variant,locations} of window.weaponLocations(weaponsData,extUniqueWeaps,verified,normalizeHash)) {
        const name = variant.label || variant.name;
        const markers = locations.map(w=>({
          id:w.id, name, subtitle:w.region || '', region:w.region || '',
          desc:verified[hash]?.hint?.[window.LootI18n.getLang()==='ru' ? 0 : 1] || '',
          screenshotUrl:'', gameHash:hash, category:'weapons', sectionTitle:'WEAPONS',
          catId:subKey, subcatKey:subKey, catName:'Unique weapons', wx:w.wx, wy:w.wy, wz:w.wz ?? null,
          x:(w.wx-LAND_WORLD.xMin)/(LAND_WORLD.xMax-LAND_WORLD.xMin),
          y:(LAND_WORLD.yMax-w.wy)/(LAND_WORLD.yMax-LAND_WORLD.yMin)
        }));
        parsedMarkers.push(...markers);
        subcatTotals.set(subKey,(subcatTotals.get(subKey) || 0)+markers.length);
        state.catalog.weapons.push({
          category:'weapons', hash, rawName:variant.name, name,
          sub:'Unique • ' + (variant.weaponClass || 'Unique Variants'), countsFor100:false,
          wx:markers[0]?.wx, wy:markers[0]?.wy, markerRef:markers[0], markerSubcat:subKey, locations:markers
        });
      }

      if (Array.isArray(extraPoisData)) {
        const mappedPresets = new Set();
        for (const ep of extraPoisData) {
          if (!Number.isFinite(ep.wx) || !Number.isFinite(ep.wy)) continue;
          let subKey = ep.subcat;
          let catLabel = ep.catName || subKey;
          const preset = ep.subcat === 'standouts' ? presetByLocation.get(ep.id) : null;
          if (ep.subcat === 'standouts' && !preset) {
            subKey = 'unassigned-vehicle-pins';
            catLabel = 'Unverified vehicle location';
            activeSubcats.add(subKey);
          } else if (ep.subcat === 'standouts') {
            const vCls = ep.vehicleClass || 'Other Standouts';
            subKey = `standout:${vCls}`;
            catLabel = `Standout • ${vCls}`;
            if (!standoutClassesSeen.has(subKey)) {
              standoutClassesSeen.set(subKey, { key: subKey, label: vCls, icon: 'standout_car' });
              activeSubcats.add(subKey);
            }
          }
          const alternate = !!preset && mappedPresets.has(preset);
          if (!alternate) subcatTotals.set(subKey, (subcatTotals.get(subKey) || 0) + 1);
          if (preset) mappedPresets.add(preset);
          parsedMarkers.push({
            alternate,
            id: ep.id || `${subKey}_${parsedMarkers.length}`,
            name: ep.name || catLabel,
            subtitle: ep.region || '',
            desc: ep.desc || '',
            missionOnly: ep.missionOnly === true,
            mission: ep.mission || '',
            screenshotUrl: ep.screenshotUrl || '',
            screenshotUrls: ep.screenshotUrls,
            searchNames: ep.searchNames,
            gameHash: preset || window.CollectionUI.alternateCard(ep.id,ep.subcat,ep.name),
            category: ep.subcat && ep.subcat.startsWith('cardset:') ? 'collectibles' : ep.section.toLowerCase(),
            calibrationBase: ep.calibrationBase,
            previousCategory: ep.previousCategory,
            sectionTitle: ep.section,
            catId: ep.subcat || subKey,
            subcatKey: subKey,
            catName: catLabel,
            vehicleClass: ep.vehicleClass || '',
            region: ep.region || '',
            wx: ep.wx,
            wy: ep.wy,
            wz: ep.wz ?? null,
            x: (ep.wx - LAND_WORLD.xMin) / (LAND_WORLD.xMax - LAND_WORLD.xMin),
            y: (LAND_WORLD.yMax - ep.wy) / (LAND_WORLD.yMax - LAND_WORLD.yMin)
          });
        }
      }

      const details = state.extendedData?.collectionDetails;
      if (details) {
        const original = new Map(parsedMarkers.map(m=>[m.id,m]));
        const replaced = new Set();
        const exact = [];
        for (const [group,subcat] of Object.entries({
          flamingos:'flamingos',rocks:'meteorites',scans:'new-discoveries',
          kenton:'kenton',coins:'doubloons',watches:'watches',style:'clothing-pickups'
        })) {
          const label = catIdToItemSpec.get(subcat).item.label;
          for (const [hash,entry] of Object.entries(details[group]?.items || {})) {
            if (entry.worldGroup!==subcat) continue;
            // Each scenario point carries its own game ID and position. Several
            // points can reference one ID, so only the first counts towards totals.
            entry.pins.forEach(([,wx,wy,region,id,wz],index)=>{
              const prior = original.get(id);
              // Five wreck medallions were filed under ordinary doubloons in the map feed.
              if (prior?.subcatKey===subcat || (subcat==='kenton' && prior?.subcatKey==='doubloons')) {
                replaced.add(id);
              }
              exact.push({
                id,wx,wy,wz,region,gameHash:hash,alternate:index>0,category:'collectibles',
                name:entry.titleRu && window.LootI18n.getLang()==='ru' ? entry.titleRu :
                  entry.title || prior?.name || label+' · '+hash,
                subtitle:region,desc:prior?.desc || '',screenshotUrl:prior?.screenshotUrl || '',sectionTitle:'COLLECTIBLES',catName:label,
                catId:subcat,subcatKey:subcat,
                x:(wx-LAND_WORLD.xMin)/(LAND_WORLD.xMax-LAND_WORLD.xMin),
                y:(LAND_WORLD.yMax-wy)/(LAND_WORLD.yMax-LAND_WORLD.yMin)
              });
            });
          }
        }
        // The entire flamingo set is known, including both figures at Belpoint.
        const allFigures = exact.filter(m=>m.subcatKey==='flamingos').length===125;
        const allOcio = exact.filter(m=>m.subcatKey==='doubloons').length===4;
        const allTreasures = exact.filter(m=>m.subcatKey==='kenton').length===41;
        for (let i=parsedMarkers.length-1;i>=0;i--) {
          const m=parsedMarkers[i];
          if (replaced.has(m.id) || (allFigures && m.subcatKey==='flamingos') ||
              (allOcio && /^treasure-05[1-4]$/.test(m.id) && m.subcatKey==='doubloons')) {
            parsedMarkers.splice(i,1);
            subcatTotals.set(m.subcatKey,subcatTotals.get(m.subcatKey)-1);
          } else if (allTreasures && m.subcatKey==='kenton') {
            // Keep old dive guides available without counting them as extra finds.
            m.catId = m.subcatKey = 'treasures';
            m.catName = catIdToItemSpec.get('treasures').item.label;
            m.guideOnly = true;
            subcatTotals.set('kenton',subcatTotals.get('kenton')-1);
            subcatTotals.set('treasures',(subcatTotals.get('treasures') || 0)+1);
          }
        }
        for (const pin of exact) {
          parsedMarkers.push(pin);
          if (!pin.alternate) subcatTotals.set(pin.subcatKey,(subcatTotals.get(pin.subcatKey)||0)+1);
        }
      }

      const cardsSection = GTA6MAP_SECTIONS.find((s) => s.dynamicCardSets);
      if (cardsSection) {
        cardsSection.items = Array.from(cardSetsSeen.values()).sort((a, b) => a.label.localeCompare(b.label));
      }
      const standoutSection = GTA6MAP_SECTIONS.find((s) => s.dynamicStandoutClasses);
      if (standoutSection) {
        standoutSection.items = Array.from(standoutClassesSeen.values()).sort((a, b) => a.label.localeCompare(b.label));
      }

      const animalHash = window.CollectionUI.animalIndex(state.extendedData?.animals);
      for (const pin of parsedMarkers) {
        if (pin.catId === 'hunting' && !pin.gameHash) pin.gameHash = animalHash(pin.name);
      }
      state.markers = parsedMarkers;
      applyReviewedCompletion(serverProgress?.reviewedCompletion);
      state.defaultSubcats = new Set(activeSubcats);
      state.activeSubcats = activeSubcats;
      state.allSubcatKeys = new Set(subcatTotals.keys());

      const mapCatalogSubToSubcatKey = (cat, sub) => {
        const s = String(sub || '').toLowerCase();
        if (/^card:\s*/i.test(String(sub || ''))) {
          return `cardset:${String(sub).replace(/^card:\s*/i, '').trim()}`;
        }
        if (cat === 'vehicles') {
          const m = String(sub || '').match(/^Standout\s*•\s*(.+)/i);
          return m ? `standout:${m[1].trim()}` : '';
        }
        if (cat === 'weapons') return /^Unique\s*•/i.test(String(sub || '')) ? 'unique-weapons' : '';
        if (cat === 'gang_operations') return 'operations';
        if (cat === 'robberies') {
          if (s.includes('jewelry') || s.includes('smash')) return 'jewelry';
          if (s.includes('payday')) return 'payday-loans';
          if (s.includes('bank') || s.includes('fleeca') || s.includes('shorefront')) return 'banks';
          return 'convenience';
        }
        if (s.includes('wyman')) return 'wyman';
        if (s.includes('flamingo')) return 'flamingos';
        if (s.includes('street art') || s.includes('ahol')) return 'street-art';
        if (s.includes('watch') || s.includes('crowex')) return 'watches';
        if (s.includes('meteor')) return 'meteorites';
        if (s.includes('doubloon') || s.includes('loot')) return 'doubloons';
        if (s.includes('scoop')) return 'scoops';
        if (s.includes('book swap')) return 'book-swaps';
        if (s.includes('style')) return 'style-magazines';
        if (s.includes('mag') || s.includes('book') || s.includes('comic')) return 'reading';
        if (s.includes('mural')) return 'murals';
        if (s.includes('kenton')) return 'kenton';
        if (s.includes('underwater')) return 'underwater';
        if (s.includes('playlist')) return 'playlists';
        if (s.includes('landmark')) return 'landmarks';
        if (s.includes('sculpture')) return 'sculptures';
        if (s.includes('curiosit')) return 'curiosities';
        return '';
      };

      const toggleSections = document.getElementById('toggle-sections');
      const search = document.getElementById('filter-search');
      const filterSections = () => {
        const query = search.value.trim().toLowerCase();
        search.setAttribute('aria-label', window.LootI18n.t('filter_search'));
        let matched = false;
        for (const section of toggleHost.querySelectorAll('.g6-section')) {
          const header = section.querySelector('[data-sec-collapse]');
          const whole = !query || header.textContent.toLowerCase().includes(query);
          let visible = false;
          for (const pill of section.querySelectorAll('[data-subcat]')) {
            const label = pill.querySelector('.g6-subcat-label');
            pill.hidden = !whole && ![label.textContent,label.dataset.defaultLabel,pill.dataset.subcat]
              .some(text => text?.toLowerCase().includes(query));
            if (!pill.hidden) visible = true;
          }
          section.hidden = !visible;
          section.classList.toggle('is-searching', !!query);
          header.disabled = !!query;
          header.setAttribute('aria-expanded',String(!!query || !section.classList.contains('is-collapsed')));
          matched ||= visible;
        }
        document.getElementById('filter-no-results').hidden = !query || matched;
        state.refreshFilterSelection();
        updateSectionControl();
      };
      search.addEventListener('input', filterSections);
      window.addEventListener('lootgoblin:lang-changed',filterSections);
      function updateSectionControl() {
        const expanded = toggleHost.querySelector('.g6-section:not(.is-collapsed)');
        toggleSections.hidden = !!search.value.trim() || !toggleHost.querySelector('.g6-section');
        toggleSections.dataset.i18n = expanded ? 'collapse_all' : 'expand_all';
        toggleSections.textContent = window.LootI18n.t(toggleSections.dataset.i18n);
      }

      function setCollapsed(section, collapsed) {
        section.classList.toggle('is-collapsed', collapsed);
        section.querySelector('[data-sec-collapse]').setAttribute('aria-expanded', String(!collapsed));
      }

      toggleSections.addEventListener('click', () => {
        const collapse = Boolean(toggleHost.querySelector('.g6-section:not(.is-collapsed)'));
        toggleHost.querySelectorAll('.g6-section').forEach(section => setCollapsed(section, collapse));
        updateSectionControl();
      });

      // A filter toggle changes visibility, not progress. Keep the existing
      // controls, scroll position and keyboard focus until counts change.
      state.refreshFilterSelection = (root = toggleHost) => {
        if (!root) return;
        for (const pill of root.querySelectorAll('[data-subcat]')) {
          const selected = state.activeSubcats.has(pill.dataset.subcat);
          if (pill.classList.contains('is-active') !== selected) {
            pill.classList.toggle('is-active', selected);
            pill.setAttribute('aria-pressed', String(selected));
          }
        }
        for (const eye of root.querySelectorAll('[data-sec-eye]')) {
          const selected = !!eye.closest('.g6-section').querySelector('[data-subcat].is-active:not([hidden])');
          eye.classList.toggle('is-on', selected);
          eye.setAttribute('aria-pressed', String(selected));
        }
      };
      const renderGta6Sidebar = () => {
        if (!toggleHost) return;
        const totals = state.zone ? new Map() : new Map(subcatTotals);
        const foundBySubcat = new Map();
        const encountersSeen=new Set();
        let encountersStarted = 0;
        const seen = new Set();
        for (const m of state.markers) {
          if (!inZone(m)) continue;
          if(isEncounter(m)){
            const group=encounterGroup(m), logicalId=group?'group:'+group.id:'pin:'+m.id;
            if(encountersSeen.has(logicalId))continue;
            encountersSeen.add(logicalId);
            const status=encounterStatus(m);
            if(status===1)encountersStarted++;
            if(status===2)foundBySubcat.set('encounters',(foundBySubcat.get('encounters')||0)+1);
            continue;
          }
          if (state.zone) {
            const key = m.subcatKey + ':' + (m.gameHash || m.id);
            if (seen.has(key)) continue;
            seen.add(key);
            totals.set(m.subcatKey,(totals.get(m.subcatKey)||0)+1);
          }
          if ((state.zone || !m.alternate) && isMarkerFound(m)) {
            foundBySubcat.set(m.subcatKey, (foundBySubcat.get(m.subcatKey) || 0) + 1);
          } else if (!m.alternate && !isEncounter(m) && !isReviewedPin(m) && isVisited(m)) {
            // A visit counts in the sidebar without marking the activity completed.
            foundBySubcat.set(m.subcatKey, (foundBySubcat.get(m.subcatKey) || 0) + 1);
          }
        }
        totals.set('encounters',encountersSeen.size);
        // Also merge live synced catalog counts (collectibles, vehicles, weapons, gang_operations, robberies)
        const catalogFoundBySubcat = new Map();
        for (const tabKey of ['collectibles', 'vehicles', 'weapons', 'gang_operations', 'robberies']) {
          for (const it of state.zone ? [] : state.catalog[tabKey] || []) {
            if (it.isStandoutVehicle && !it.markerRef) continue;
            // Only part markers count on the map. Project completion is independent.
            if (tabKey==='collectibles' && /wyman/i.test(it.sub)) continue;
            if (!isItemCollected(it.category, it.hash)) continue;
            const sk = mapCatalogSubToSubcatKey(it.category, it.sub);
            if (sk) {
              catalogFoundBySubcat.set(sk, (catalogFoundBySubcat.get(sk) || 0) + 1);
            }
          }
        }
        for (const [sk, cnt] of catalogFoundBySubcat.entries()) {
          if (cnt > (foundBySubcat.get(sk) || 0)) {
            foundBySubcat.set(sk, cnt);
          }
        }
        // Save totals are global. A region can only count located finds.
        const epCounts = state.gameSync && !state.zone && state.extendedProgress;
        if (epCounts) {
          const muralsCnt = Number(epCounts.muralsFoundCount);
          if (Number.isFinite(muralsCnt) && muralsCnt > (foundBySubcat.get('murals') || 0)) {
            foundBySubcat.set('murals', muralsCnt);
          }
          // Bottle counts are individual reviewed/manual pins, never the global counter.
        }

        const eyeSvg = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>`;

        const collapsedIds = new Set(Array.from(
          toggleHost.querySelectorAll('.g6-section.is-collapsed'), section => section.dataset.sec
        ));
        toggleHost.innerHTML = GTA6MAP_SECTIONS.map((sec) => {
          const visibleItems = sec.items.filter((it) => (totals.get(it.key) || 0) > 0);
          if (!visibleItems.length) return '';
          const anyOn = visibleItems.some((it) => state.activeSubcats.has(it.key));
          const rowsHtml = visibleItems
            .map((it) => {
              const total = totals.get(it.key) || 0;
              const found = foundBySubcat.get(it.key) || 0;
              const isOn = state.activeSubcats.has(it.key);
              const iconSvg = window.GTA6Icons ? window.GTA6Icons.getIconSvg(it.icon) : '';
              const isRu = window.LootI18n.getLang() === 'ru';
              const tierTips = {
                hoops: isRu ? '100 колец: точная отметка после попадания; старые неточные точки исключены.' : '100 hoops: exact scored flag; old uncertain pins are excluded.',
                'base-jumps': isRu ? '25 прыжков: точный флаг завершения, не посещение.' : '25 jumps: exact completion flag, not a visit.',
                meditations: isRu ? '9 из 11 мест: все связанные флаги медитации; остальные вручную.' : '9 of 11 sites: all associated meditation flags; others manual.',
                reading: isRu ? '92 места соответствуют 27 изданиям; считается найденное издание, а не физическая копия.' : '92 locations represent 27 titles; completion tracks titles, not individual copies.',
                races: isRu ? '13 испытаний: проверенная медаль бронза или выше; прочие этапы вручную.' : '13 trials: verified bronze or higher; other stages manual.',
                'shooting-ranges': isRu ? '12 из 15 тиров: все ступени не ниже бронзы; зачёт 100% отдельно по золоту.' : '12 of 15 ranges: all tiers bronze or higher; 100% checklist counts gold separately.',
                pool: isRu ? 'Ручные отметки: посещение не означает завершение.' : 'Manual marks: a visit does not prove completion.',
                'drone-races': isRu ? '42 из 42 маршрутов по точному ID площадки и маршрута из сохранения. Проверка в игре ещё нужна.' : '42 of 42 routes by exact venue and route save IDs; in-game verification pending.',
                'clothing-pickups': isRu
                  ? 'Уникальная одежда (19) засчитывается автоматически из гардероба сохранения; гидрокостюмы и прочие точки — вживую при луте'
                  : 'Unique garments (19) auto-track from save wardrobe; Scuba & other pickups track live when looted',
                scoops: isRu
                  ? 'Отмечается при открытии или по точному совпадению в сюжетном сохранении.'
                  : 'Tracked on opening or by an exact match in a story save.',
                bottles: isRu
                  ? 'Все 6 бутылок по точным флагам FOUND из сохранения; общий счётчик не отмечает точки. Проверка в игре ещё нужна.'
                  : 'All 6 by exact individual FOUND save flags; aggregate count does not mark pins. In-game verification pending.',
                'yellow-loot-boxes': isRu
                  ? 'Отмечается при полном обыске или по точному совпадению в сюжетном сохранении.'
                  : 'Tracked when fully looted or by an exact match in a story save.',
                'hidden-packages': isRu
                  ? 'Автотрекинг вживую при луте (без proximity); из старых сохранений отмечайте вручную'
                  : 'Live auto-tracking on completed loot (not proximity); mark earlier save finds manually',
                treasures: isRu
                  ? 'Автотрекинг вживую при луте/подборе; из старых сохранений отмечайте вручную'
                  : 'Live auto-tracking on loot/pickup; mark earlier save finds manually',
                playlists: isRu
                  ? '7 постеров: точный игровой ID, без автоотметки по координатам'
                  : '7 posters: exact game ID, no coordinate auto-marking',
                murals: isRu
                  ? '5 работ: точный игровой ID каждой найденной работы'
                  : '5 works: exact game ID for each acquired work',
                effigies: isRu
                  ? 'Девять точек: отметка вручную. Завершение квеста Кирка не подтверждает каждую точку.'
                  : "Nine locations: manual tracking. Kirk's quest completion does not prove individual finds.",
              };
              if (!isRu && window.LootI18n.getLang() === 'pt') for (const key of Object.keys(tierTips)) tierTips[key] = window.LootI18n.ui(tierTips[key]);
              const tipText = it.key==='encounters' ? window.LootI18n.t('encounter_category_hint') : tierTips[it.key] || '';
              const startedLabel = it.key==='encounters'
                ? escapeHtml(window.LootI18n.t('encounter_unfinished_count').replace('{n}',encountersStarted)) : '';
              const tipAttr = startedLabel
                ? ` title="${escapeHtml(tipText)} ${startedLabel}" aria-description="${startedLabel}"`
                : tipText ? ` title="${escapeHtml(tipText)}"` : '';
              return (
                `<button type="button" class="g6-subcat-pill${isOn ? ' is-active' : ''}" data-subcat="${escapeHtml(it.key)}" aria-pressed="${isOn}"${tipAttr}>` +
                `  <span class="g6-subcat-icon">${iconSvg}</span>` +
                `  <span class="g6-subcat-label" data-i18n="filter_${escapeHtml(it.key)}" data-default-label="${escapeHtml(it.label)}">${escapeHtml(window.LootI18n.t("filter_" + it.key, it.label))}</span>` +
                `  <span class="g6-subcat-count">${found}/${total}</span>` +
                (startedLabel && encountersStarted ? `<span class="g6-encounter-started" title="${startedLabel}" aria-hidden="true">!${encountersStarted}</span>`:'') +
                `</button>`
              );
            })
            .join('');

          return (
            `<div class="g6-section" data-sec="${escapeHtml(sec.id)}">` +
            `  <div class="g6-sec-header">` +
            `    <button type="button" class="g6-sec-toggle" data-sec-collapse="${escapeHtml(sec.id)}"><span class="g6-chevron">▾</span> <span data-i18n="map_${escapeHtml(sec.id)}">${escapeHtml(window.LootI18n.t("map_" + sec.id, sec.title))}</span></button>` +
            `    <button type="button" class="g6-eye-btn${anyOn ? ' is-on' : ''}" data-sec-eye="${escapeHtml(sec.id)}" aria-pressed="${anyOn}" title="${escapeHtml(window.LootI18n.ui('Show/Hide all '))}${escapeHtml(window.LootI18n.ui(sec.title))}">${eyeSvg}</button>` +
            `  </div>` +
            `  <div class="g6-sec-items">${rowsHtml}</div>` +
            `</div>`
          );
        }).join('');

        toggleHost.querySelectorAll('[data-subcat]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const key = btn.getAttribute('data-subcat');
            if (state.activeSubcats.has(key)) state.activeSubcats.delete(key);
            else state.activeSubcats.add(key);
            saveFilters(true);
            state.refreshFilterSelection(btn.closest('.g6-section'));
            renderMarkers();
          });
        });

        toggleHost.querySelectorAll('[data-sec-eye]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const keys = Array.from(btn.closest('.g6-section').querySelectorAll('[data-subcat]:not([hidden])'), pill=>pill.dataset.subcat);
            const anyOn = keys.some((k) => state.activeSubcats.has(k));
            for (const k of keys) {
              if (anyOn) state.activeSubcats.delete(k);
              else state.activeSubcats.add(k);
            }
            saveFilters(true);
            state.refreshFilterSelection(btn.closest('.g6-section'));
            renderMarkers();
          });
        });

        toggleHost.querySelectorAll('[data-sec-collapse]').forEach((btn) => {
          const section = btn.closest('.g6-section');
          setCollapsed(section, collapsedIds.has(section.dataset.sec));
          btn.addEventListener('click', () => {
            setCollapsed(section, !section.classList.contains('is-collapsed'));
            updateSectionControl();
          });
        });
        if (search.value.trim()) filterSections();
        else {
          search.setAttribute('aria-label', window.LootI18n.t('filter_search'));
          updateSectionControl();
        }
      };

      state.refreshSidebarCounts = renderGta6Sidebar;
      renderGta6Sidebar();
    } else {
      const rawMarkers = Array.isArray(markersData) ? markersData : markersData?.markers || [];
      state.markers = rawMarkers;
    }
    renderMarkers();

    visitMarkers = state.markers.filter(marker => visitRadii.has(marker.subcatKey) &&
      Number.isFinite(marker.wx) && Number.isFinite(marker.wy) && marker.id);

    // Thresholds
    state.thresholds = Array.isArray(thresholdsData) ? thresholdsData : thresholdsData?.thresholds || [];

    // Catalog
    if (catalogData) {
      normalizeCatalogResponse(catalogData);
    }

    const syncExtendedCompendiumProgress = (ep) => {
      if (!ep || typeof ep !== 'object') return;
      for (const [arrKey, catName] of [
        ['animals', 'animals'],
        ['weapons', 'weapons'],
        ['vehicles', 'vehicles'],
        ['standouts', 'vehicles']
      ]) {
        const list = Array.isArray(ep[arrKey]) ? ep[arrKey] : [];
        for (const rawId of list) {
          const h = progressId(catName,rawId);
          if (!h || (arrKey==='vehicles'&&isStandoutWireIdentity(rawId))) continue;
          const ik = makeItemKey(catName, h);
          if (!state.progressMap.has(ik)) {
            state.progressMap.set(ik, {
              itemKey: ik,
              category: catName,
              item_hash: h,
              item_name: rawId,
              collected: true,
              source: 'save_parser',
              updatedAt: Date.now()
            });
          }
        }
      }
      const clothingPinSet = new Set(Array.isArray(ep.matchedClothingPins) ? ep.matchedClothingPins : []);
      const muralsDone = ep.murals1010Completed === true;
      if (clothingPinSet.size > 0 || muralsDone) {
        const nowTs = Date.now();
        for (const m of state.markers) {
          const hit =
            (m.id && clothingPinSet.has(m.id)) ||
            (muralsDone && m.subcatKey === 'murals');
          if (!hit) continue;
          const mCat = m.category || 'collectibles';
          const mh = normalizeHash(m.id || m.name);
          if (!mh) continue;
          const pk = makeItemKey(mCat, mh);
          if (state.progressMap.get(pk)?.source === 'manual') continue;
          if (!state.progressMap.has(pk)) {
            state.progressMap.set(pk, {
              itemKey: pk,
              category: mCat,
              item_hash: mh,
              item_name: m.name || m.id,
              collected: true,
              source: 'save_parser',
              slotId: state.slotId,
              pos: Number.isFinite(m.wx) ? { x: m.wx, y: m.wy, z: m.wz || 0 } : null,
              updatedAt: nowTs,
            });
          }
        }
      }
    };
    state.syncExtendedCompendiumProgress = syncExtendedCompendiumProgress;

    const boxPins = new Map(state.markers.filter(m=>['yellow-loot-boxes','hidden-packages'].includes(m.subcatKey)).map(m=>[m.id,m]));
    const movedBoxes = new Set([...boxPins.values()].filter(m=>m.calibrationBase).map(m=>m.id));
    function syncBoxPositions(changes) {
      if (!Array.isArray(changes) || (!changes.length && !movedBoxes.size)) return;
      const active = new Map(changes.map(row=>[row.id,row]));
      for (const id of new Set([...movedBoxes,...active.keys()])) {
        const pin = boxPins.get(id);
        if (!pin) continue;
        const row = active.get(id);
        const base = pin.calibrationBase || [pin.wx,pin.wy,pin.wz];
        const apply = row && row.x===base[0] && row.y===base[1];
        const [wx,wy,wz] = apply ? [row.wx,row.wy,row.wz] : base;
        if (apply) movedBoxes.add(id);
        else movedBoxes.delete(id);
        if (pin.wx===wx && pin.wy===wy && pin.wz===wz) continue;
        Object.assign(pin,{calibrationBase:base,wx,wy,wz,
          x:(wx-LAND_WORLD.xMin)/(LAND_WORLD.xMax-LAND_WORLD.xMin),
          y:(LAND_WORLD.yMax-wy)/(LAND_WORLD.yMax-LAND_WORLD.yMin)});
        if (state.pinPopup?.pin === pin) state.map.closePopup(state.pinPopup.popup);
      }
    }
    const applyServerProgress = (sp, opts = { persist: true }) => {
      if (!sp) return;
      if (sp.appVersion) document.getElementById('project-version').textContent = 'v' + sp.appVersion;
      state.lastServerProgress = sp;
      syncBoxPositions(sp.mapChanges);
      applyReviewedCompletion(sp.reviewedCompletion);
      applyEncounterGroups(sp.encounterGroups,sp.encounterGroupStates);

      if (state.slotId !== (sp.slotId || null)) {
        encounterUiGeneration++;
        backupScopeGeneration++;
        visitCandidate = null;
        state.map?.closePopup?.();
      }
      state.slotId = sp.slotId || null;
      for (const [key, item] of state.progressMap) {
        if (item.category === 'visits' || item.source === 'manual' || item.source === 'import') continue;
        if (item.source === 'backup' && (!state.gameSync || item.slotId === state.slotId)) continue;
        if (!state.gameSync || item.source === 'save_parser' || item.source === 'server' ||
            (item.slotId || null) !== state.slotId) state.progressMap.delete(key);
      }
      activateImportedRows(state.slotId,state.gameSync);
      for (const preset of state.extendedData?.standouts || []) {
        const key = makeItemKey('vehicles', preset.id);
        const manual = [...preset.locations,...(preset.aliases || [])].map(id => state.progressMap.get(makeItemKey('vehicles',id)))
          .filter(row => row?.source === 'manual').sort((a,b) => b.updatedAt - a.updatedAt)[0];
        if (manual && (state.progressMap.get(key)?.updatedAt || 0) <= manual.updatedAt) {
          state.progressMap.set(key, {...manual, itemKey:key, item_hash:preset.id});
        }
      }
      state.extendedProgress = null;
      state.liveChecklist = null;
      state.gangDetails = {};
      state.exploredRegions = null;
      // Recover movement missed while disconnected without generating visits
      // or sending route commands from a historical position.
      if (sp.lastTelemetry && Number.isFinite(sp.lastTelemetryAt) && sp.lastTelemetryAt > state.lastTelemetryAt) {
        state.lastTelemetryAt = sp.lastTelemetryAt;
        state.lastGamePacket = sp.lastGamePacket ?? (sp.lastTelemetry.source === 'mock_player' ? 0 : sp.lastTelemetryAt);
        state.lastTelemetry = sp.lastTelemetry;
        displayTelemetry(sp.lastTelemetry);
      }
      if (!state.gameSync) {
        applyActiveWaypoint(sp.activeWaypoint || null);
        return;
      }
      if (sp.pickupLocations) {
        const byId = new Map(getExtendedTabItems('collectibles').map(row=>[row.hash,row]));
        for (const [hash,point] of Object.entries(sp.pickupLocations)) {
          if (!Array.isArray(point) || !byId.has(hash)) continue;
          rememberPickup(byId.get(hash),{source:'collectible_pickup',hash,pos:{x:point[0],y:point[1]}});
        }
      }
      if (sp.gangDetails && typeof sp.gangDetails === 'object') {
        state.gangDetails = sp.gangDetails;
      }
      if (sp.checklist && typeof sp.checklist === 'object') {
        state.liveChecklist = sp.checklist;
      }
      if (sp.exploredRegions && typeof sp.exploredRegions === 'object') {
        state.exploredRegions = sp.exploredRegions;
      }
      if (sp.extendedProgress && typeof sp.extendedProgress === 'object') {
        state.extendedProgress = sp.extendedProgress;
        syncExtendedCompendiumProgress(sp.extendedProgress);
      }
      if ('activeWaypoint' in sp) {
        applyActiveWaypoint(sp.activeWaypoint || null);
      }
      if (sp.pluginSync) {
        handlePluginSyncStatus(sp.pluginSync);
      }
      const entries = Array.isArray(sp)
        ? sp
        : Array.isArray(sp.items)
          ? sp.items
          : Object.values(sp);
      mergeItems(entries, opts);
    };

    const mergeItems = (entries, opts = {}) => {
      const toSave = [];
      for (const p of entries) {
        if (!p || typeof p !== 'object' || p.category === 'encounters' || p.category === 'ordinaryRaces' || p.source === 'random_event' || isLegacyWeaponMark(p)) continue;
        const cat = p.category || 'collectibles';
        const raw=p.item_hash || p.hash || p.id || p.item_name;
        if(isStandoutWireIdentity(raw)&&!['manual','import'].includes(p.source))continue;
        const hash = progressId(cat,raw);
        if (!hash) continue;
        if (p.collected !== false && p.source==='collectible_pickup' && cat==='collectibles') {
          const item = getExtendedTabItems('collectibles').find(row=>row.hash===hash);
          if (item) rememberPickup(item,p);
        }
        const itemKey = makeItemKey(cat, hash);
        if (!state.progressMap.has(itemKey) || state.progressMap.get(itemKey).source==='backup') {
          const rec = {
            itemKey,
            category: cat,
            item_hash: hash,
            item_name: p.item_name || p.name || '',
            collected: p.collected !== false,
            source: p.source || 'server',
            slotId: state.slotId,
            pos: p.pos || null,
            updatedAt: p.updatedAt || Date.now()
          };
          state.progressMap.set(itemKey, rec);
          if (rec.source !== 'save_parser') toSave.push(rec);
        }
      }
      if (toSave.length && opts.persist !== false) {
        window.VodkaDB.bulkSetProgress(toSave).catch(() => showToast(window.LootI18n.ui("Could not save synchronized progress")));
      }

      // Pickup corrections above can move hashes between markers. Index only
      // requested matches for this snapshot, preserving entry and pin order.
      const hashes = new Map(), names = new Map(), requests = [];
      for (const p of entries) {
        if (!p || typeof p !== 'object' || p.collected === false || p.category === 'encounters' || p.source === 'random_event' || isLegacyWeaponMark(p)) continue;
        const hash = normalizeHash(p.pinId || p.item_hash || p.hash || p.id || '');
        if(isStandoutWireIdentity(hash)&&!['manual','import'].includes(p.source))continue;
        const name = !hash && p.category && p.category !== 'collectibles' && p.category !== 'vehicles'
          ? String(p.item_name || p.name || '').toLowerCase() : '';
        if (!hash && !name) continue;
        requests.push({ p, hash, name });
        if (hash) hashes.set(hash, []);
        if (name) names.set(name, []);
      }
      if (!requests.length) return;
      const markers = state.markers;
      for (let i = 0; i < markers.length; i++) {
        const m = markers[i];
        if (isReviewedPin(m) || (m.catId === 'standouts' && m.gameHash)) continue;
        hashes.get(normalizeHash(m.gameHash || m.id || ''))?.push(i);
        if (names.size && m.category !== 'weapons') {
          names.get(String(m.name || '').toLowerCase())?.push(i);
        }
      }
      for (const { p, hash, name } of requests) {
        // An earlier entry can create a manual pin during this same batch.
        if (state.progressMap.get(makeItemKey(p.category, hash))?.source === 'manual') continue;
        const indexByKey = hash ? hashes : names;
        const matches = indexByKey.get(hash || name) || [];
        for (const index of matches) {
          const m = markers[index];
          if (p.category && getPinCatalogCategory(m)!==p.category) continue;
          const pk = makeItemKey(m.category || 'landmarks', normalizeHash(m.id || m.name));
          if (!state.progressMap.has(pk)) {
            state.progressMap.set(pk, {
              itemKey: pk,
              category: m.category || 'landmarks',
              item_hash: normalizeHash(m.id || m.name),
              item_name: m.name,
              collected: true,
              source: p.source || 'server',
              slotId: state.slotId,
              updatedAt: Date.now()
            });
          }
        }
      }
    };

    state.applySaveItems = items => {
      if (Array.isArray(state.lastServerProgress?.items)) state.lastServerProgress.items.push(...items);
      mergeItems(items);
    };

    state.restoreSnapshot = async sp => {
      const current = ++snapshotRevision;
      const changedSlot = (sp.slotId || null) !== (state.slotId || null);
      if (changedSlot || refreshManualOnSnapshot) {
        state.syncingSlot = true;
        if (changedSlot) {
          backupScopeGeneration++;
          visitCandidate = null;
          state.map?.closePopup?.();
        }
        const synced = await syncManualScope(sp.slotId, false, current);
        if (current !== snapshotRevision || state.switchingProfile) return;
        if (!synced && changedSlot) {
          // Keep writes blocked under the stale slot. Retry the current server
          // state, not the failed snapshot, with a bounded delay.
          refreshManualOnSnapshot = true;
          setTimeout(() => {
            if (current === snapshotRevision && !state.switchingProfile &&
                state.ws?.readyState === WebSocket.OPEN) state.ws.send(JSON.stringify({type:'get_state'}));
          }, 1500);
          return;
        }
        refreshManualOnSnapshot = !synced;
        if (changedSlot) {
          clearTrail();
          state.followAnchor = null;
        }
      }
      applyServerProgress(sp);
      const refreshAfterSync = state.syncingSlot && state.slotSyncDirty;
      if (state.slotManualDirty) refreshManualOnSnapshot = true;
      state.syncingSlot = false;
      state.slotSyncDirty = state.slotManualDirty = false;
      if (refreshAfterSync && state.ws?.readyState === WebSocket.OPEN) {
        state.ws.send(JSON.stringify({type:'get_state'}));
      }
      updateCatalogSubcatDropdown();
      updateTabCounts();
      renderThresholdsAndOverall();
      renderCatalogTable();
      if(state.pinPopup&&isEncounter(state.pinPopup.pin))refreshEncounterUi(state.pinPopup.pin);
      else {state.refreshSidebarCounts?.();renderMarkers();}
    };

    window.VodkaDB.currentSlot = () => state.gameSync ? state.slotId : null;
    window.VodkaDB.currentManualSlot = () => state.gameSync ? state.slotId : 'offline';
    window.VodkaDB.progressScope = () => JSON.stringify([backupScopeGeneration,state.gameSync,state.encounterScopeVersion,progressEditsBlocked()]);
    window.VodkaDB.unnamedKeys = () => state.extendedProgress?.unnamedCollectibles || state.backupKeys || [];
    window.VodkaDB.additionalManualBackup = async () => {
      if(!localDashboard)return {progress:[],resetAt:0};
      const ctx=manualContext();
      const data=await manualRequest('manual-backup',ctx);
      if(data.profile!==ctx.profile||data.scopeVersion!==ctx.scopeVersion||!Array.isArray(data.scopes))
        throw new Error('Active profile or save changed');
      const progress=[],updatedAt=Date.now();
      for(const scope of data.scopes){
        const marks=scope.marks||{}, statuses=scope.encounterStatuses||{}, slotId=scope.slotId||null;
        for(const [itemKey,pin] of manualPins){
          const id=normalizeHash(pin.id),gh=normalizeHash(pin.gameHash);
          const found=isReviewedPin(pin)?marks[id]??marks[normalizeHash(state.reviewedCompletion.legacyBindings[pin.id])]:marks[gh]??marks[id];
          if(typeof found!=='boolean')continue;
          const split=itemKey.indexOf(':');
          progress.push({itemKey,category:itemKey.slice(0,split),item_hash:itemKey.slice(split+1),
            item_name:pin.name,collected:found,source:'manual',slotId,updatedAt});
        }
        for(const [id,pin] of encounterPins){
          const status=validEncounterStatus(statuses[id])?statuses[id]:typeof marks[id]==='boolean'?(marks[id]?2:0):null;
          if(!validEncounterStatus(status))continue;
          progress.push({itemKey:window.VodkaDB.encounterManualKey(id,slotId,slotId!=='offline'),
            category:'encounters',item_hash:id,item_name:pin.name,collected:status===2,encounterStatus:status,source:'manual',slotId,updatedAt});
        }
      }
      return {progress,resetAt:data.resetAt||0};
    };
    window.VodkaDB.snapshotProgress = () => {
      const records = new Map(state.progressMap);
      for (const id of presetByLocation.keys()) records.delete(makeItemKey('vehicles',id));
      for (const [alias,id] of vehicleAliases) {
        if (records.has(makeItemKey('vehicles',id))) records.delete(makeItemKey('vehicles',alias));
      }
      const total = countCollectedInTab('challenges').done;
      if (total) records.set('challenges:total', {itemKey:'challenges:total', category:'challenges',
        item_hash:'total', count:total, source:'save_parser'});
      for (const category of ['animals', 'side_missions', 'trophies', 'challenges']) {
        for (const item of getExtendedTabItems(category) || []) {
          const key = makeItemKey(category, item.hash);
          if (item.isChallengeCategory && item.done) {
            records.set(key, {itemKey:key, category, item_hash:item.hash, item_name:item.name,
              collected:item.autoDone, count:item.done, source:'save_parser'});
          } else if (item.autoDone && !records.has(key)) {
            records.set(key, {itemKey:key, category, item_hash:item.hash, item_name:item.name,
              collected:true, source:'save_parser'});
          }
        }
      }
      return [...records.values()];
    };
    state.catalog.vehicles = window.CollectionUI.standoutRows(presets, state.markers);
    setProfileSync();


    // Hide Found toggle button
    const hideFoundBtn = document.getElementById('btn-hide-found');
    if (hideFoundBtn) {
      hideFoundBtn.addEventListener('click', () => {
        state.hideFound = !state.hideFound;
        document.getElementById('map-global-search').dispatchEvent(new Event('input'));
        syncMapButtons();
        saveFilters();
        renderMarkers();
      });
    }

    if (calData && (calData.matrix || calData.points)) {
      applyCalibrationState(calData);
    }

    // Base models and exact presets have independent progress keys.
    state.baseVehicles ||= [];
    const existingVehHashes = new Set(state.baseVehicles.map((v) => normalizeHash(v.hash)).filter(Boolean));
    const baseModels = new Set(state.baseVehicles.map(v => v.rawName.toLowerCase()));
    const extVehicles = (state.extendedData && Array.isArray(state.extendedData.vehicles)) ? state.extendedData.vehicles : [];
    for (const ev of extVehicles) {
      const hNorm = normalizeHash(ev.id);
      if (!hNorm || existingVehHashes.has(hNorm) || baseModels.has(String(ev.name).toLowerCase())) continue;
      existingVehHashes.add(hNorm);
      state.baseVehicles.push({
        category: 'vehicles',
        hash: hNorm,
        rawName: ev.name || ev.label,
        name: ev.label || ev.name || hNorm,
        sub: `Base • ${ev.vehicleClass || 'Other'}`,
        isBaseVehicle: true,
        countsFor100: true
      });
    }

    // Link right-hand catalog items to real map coordinates & pin gameHash for bidirectional sync
    const markersBySubcat = new Map();
    const markersByName = new Map();
    const markersById = new Map();
    const markersByGameHash = new Map();
    for (const m of state.markers) {
      if (m.id) markersById.set(m.id, m);
      if (m.gameHash) {
        const gh = normalizeHash(m.gameHash);
        if (gh && !markersByGameHash.has(gh)) markersByGameHash.set(gh, m);
      }
      if (!Number.isFinite(m.wx) || !Number.isFinite(m.wy)) continue;
      const sk = m.subcatKey || m.catId;
      if (!markersBySubcat.has(sk)) markersBySubcat.set(sk, []);
      markersBySubcat.get(sk).push(m);
      const nm = String(m.name || '').trim().toLowerCase();
      if (nm && !markersByName.has(nm)) markersByName.set(nm, m);
    }

    const locationGroups = {
      flamingos:'flamingos', street:'street-art', rocks:'meteorites', coins:'doubloons',
      kenton:'kenton', watches:'watches', books:'book-swaps', style:'style-magazines',
      magazines:'reading', wyman:'wyman'
    };
    const sitesByGroup = new Map();
    const readingHash = window.CollectionUI.readingIndex(state.extendedData?.collectionDetails?.magazines);
    // Only attach a new game ID to an existing marker when both datasets
    // identify a single site in this category. Never infer identity from order.
    bindCollectible = item => {
      if(state.reviewedCompletion.hashes.has(item.hash)) {
        const sites=state.markers.filter(m=>isReviewedPin(m)&&state.reviewedCompletion.bindings[m.id]===item.hash);
        if(sites.length){const first=sites[0];Object.assign(item,{albumLocations:sites,markerRef:first,markerSubcat:first.subcatKey,wx:first.wx,wy:first.wy,approximate:false});}
        return;
      }
      const key = window.CollectionUI.collectibleGroup(item);
      const group = state.extendedData?.collectionDetails?.[key];
      const known = group?.items?.[item.hash];
      const fixed = known?.worldGroup || known?.markerId || item.placeId || (key==='coins' && known);
      const learnedPin = !fixed && !known?.inferred && pickupPlaces[item.hash] ? markersById.get(pickupPlaces[item.hash]) : null;
      if (learnedPin && !isReviewedPin(learnedPin) && (learnedPin.category === 'collectibles' || learnedPin.subcatKey === 'effigies')) {
        for (const m of state.markers) {
          if (!isReviewedPin(m) && m !== learnedPin && m.subcatKey === learnedPin.subcatKey && m.gameHash === item.hash) {
            m.gameHash = '';
          }
        }
        learnedPin.gameHash = item.hash;
        if (group?.items?.[item.hash]?.pins?.length===1) item.albumLocations=[learnedPin];
        Object.assign(item, { markerRef: learnedPin, markerSubcat: learnedPin.subcatKey, wx: learnedPin.wx, wy: learnedPin.wy, approximate: false });
        return;
      }
      const learned = group?.places?.[pickupPlaces[item.hash]];
      const entry = window.CollectionUI.verifiedEntry(group,item.hash,pickupPoints[item.hash]) || (learned && !window.CollectionUI.claimedPlace(group,pickupPlaces[item.hash]) ? learned : undefined);
      // Tentative publication titles can be browsed without marking map pins as collected.
      if (entry?.inferred) return;
      if (key==='magazines' && entry && !entry.inferred) {
        const sites = (markersBySubcat.get('reading') || []).filter(m =>
          !isReviewedPin(m) && readingHash(m.name)===item.hash && (!m.gameHash || m.gameHash===item.hash));
        if (sites.length) {
          for (const site of sites) site.gameHash = item.hash;
          const first = sites[0];
          Object.assign(item,{albumLocations:sites,markerRef:first,markerSubcat:first.subcatKey,
            wx:first.wx,wy:first.wy,approximate:false});
          return;
        }
      }
      if (entry?.worldGroup) {
        const locations = entry.pins.map(pin=>markersById.get(pin[4])).filter(m=>m?.gameHash===item.hash);
        const first = locations[0];
        if (first) Object.assign(item,{locations,markerRef:first,markerSubcat:first.subcatKey,
          wx:first.wx,wy:first.wy,approximate:false});
        return;
      }
      // GameShape links resolve an exact map marker, including WAiNK sites
      // and project parts whose sidebar section differs from their save table.
      if (entry?.markerId) {
        const pin = markersById.get(entry.markerId);
        if (pin && !isReviewedPin(pin) && (!pin.gameHash || pin.gameHash===item.hash) &&
            Math.hypot(pin.wx-entry.gameCenter[0],pin.wy-entry.gameCenter[1])<110) {
          pin.gameHash = item.hash;
          pin.category = 'collectibles';
          Object.assign(item,{markerRef:pin,markerSubcat:pin.subcatKey,wx:pin.wx,wy:pin.wy,approximate:false});
          return;
        }
      }
      // Keep GPS and the album on the same map marker as the checklist.
      // Prefer explicit card IDs and the game's doubloon key over rounded guide coordinates.
      const linked = item.markerRef;
      if (linked?.gameHash===item.hash && !item.approximate &&
          ((key==='cards' && linked.id===item.placeId) ||
           (key==='coins' && linked.subcatKey==='doubloons'))) {
        item.albumLocations=[linked];
        return;
      }
      const subcat = locationGroups[key];
      const pool = markersBySubcat.get(subcat) || [];
      if (entry?.pins?.length) {
        if (!entry.markerId && pool.length && !(key==='wyman' && !/shell/i.test(item.name))) {
          if (!sitesByGroup.has(key)) {
            const sites = [...Object.values(group.items || {}),...Object.values(group.places || {})];
            sitesByGroup.set(key,new Map(sites.flatMap(site=>site.pins.map(pin=>[pin[0],pin]))));
          }
          const linkedLocations = [];
          for (const [,x,y] of entry.pins) {
            const candidates = pool.filter(m=>Math.hypot(m.wx-x,m.wy-y)<=20);
            const marker = candidates[0];
            if (candidates.length!==1 || isReviewedPin(marker) || marker.gameHash || marker.category!=='collectibles') continue;
            const nearby = [...sitesByGroup.get(key).values()].filter(([,px,py])=>
              Math.hypot(marker.wx-px,marker.wy-py)<=20);
            if (nearby.length===1) {
              marker.gameHash = item.hash;
              linkedLocations.push(marker);
            }
          }
          if (linkedLocations.length===entry.pins.length && !entry.inferred &&
              ['street','books','watches','magazines'].includes(key)) {
            const first = linkedLocations[0];
            Object.assign(item,{albumLocations:linkedLocations,markerRef:first,markerSubcat:first.subcatKey,
              wx:first.wx,wy:first.wy,approximate:false});
            return;
          }
        }
        const [id,wx,wy,region] = entry.pins[0];
        item.markerRef = {id:'album-'+id,wx,wy,region,name:item.name,gameHash:item.hash,
          category:'collectibles',catId:subcat || item.markerSubcat,catName:item.sub,albumPin:true};
        item.wx = wx;
        item.wy = wy;
      }
    };

    for (const tabKey of ['collectibles', 'vehicles', 'gang_operations', 'robberies']) {
      for (const it of state.catalog[tabKey] || []) {
        if (it.isStandoutVehicle) continue;
        const itHash = it.hash ? normalizeHash(it.hash) : '';
        let hit = (it.placeId ? markersById.get(it.placeId) : null) || (itHash ? markersByGameHash.get(itHash) : null) || null;
        let exactMatch = Boolean(hit);
        if (!hit && Number.isFinite(it.wx) && Number.isFinite(it.wy)) {
          if (!it.markerSubcat && it.cardSet) it.markerSubcat = `cardset:${it.cardSet}`;
          continue;
        }
        const n1 = String(it.name || '').trim().toLowerCase();
        const n2 = String(it.rawName || '').trim().toLowerCase();
        if (!hit && tabKey !== 'collectibles') {
          hit = markersByName.get(n1) || markersByName.get(n2) || null;
          if (hit && tabKey !== 'vehicles') exactMatch = true;
        }

        if (!hit && tabKey === 'gang_operations') {
          const ops = [...(markersBySubcat.get('operations') || []), ...(markersBySubcat.get('labs') || [])];
          hit = ops.find((m) => m.name.toLowerCase().includes(n1) || n1.includes(m.name.toLowerCase()));
        }
        if (!hit && tabKey === 'robberies') {
          const robs = [
            ...(markersBySubcat.get('banks') || []),
            ...(markersBySubcat.get('big-banks') || []),
            ...(markersBySubcat.get('jewelry') || []),
            ...(markersBySubcat.get('payday-loans') || []),
            ...(markersBySubcat.get('convenience') || []),
            ...(markersBySubcat.get('liquor') || []),
            ...(markersBySubcat.get('fast-food') || [])
          ];
          const baseName = n1.split(' - ')[0].trim();
          hit = robs.find((m) => m.name.toLowerCase().includes(n1) || (baseName.length > 4 && m.name.toLowerCase().includes(baseName)));
        }
        if (!hit && tabKey === 'vehicles') {
          const cars = [
            ...(markersBySubcat.get('standouts') || []),
            ...(markersBySubcat.get('randy-wishlist') || []),
            ...(markersBySubcat.get('moses-vehicles') || []),
            ...(markersBySubcat.get('wyman') || [])
          ];
          const token = n1.replace(/[^a-z0-9 ]/g, '').trim();
          if (token.length >= 4) {
            hit = cars.find((m) => m.name.toLowerCase().includes(token));
          }
        }
        if (hit) {
          it.wx = hit.wx;
          it.wy = hit.wy;
          it.markerSubcat = hit.subcatKey || hit.catId;
          it.markerRef = hit;
          it.approximate = !exactMatch && !it.placeId;
          // Bind exact catalog identities and mission markers.
          if (exactMatch || it.placeId || tabKey === 'gang_operations' || tabKey === 'robberies') {
            if (!hit.gameHash && !isReviewedPin(hit)) hit.gameHash = it.hash;
          }
          // Upgrade generic "Collectible Card #N" to real card name + set
          if (tabKey === 'collectibles' && it.sub === 'Collectible Cards' && hit.name && !/^Collectible cards #/i.test(hit.name)) {
            it.name = hit.subtitle ? `${hit.name} (${hit.subtitle})` : hit.name;
          }
        }
      }
    }

    const existingCollectibles = new Set(state.catalog.collectibles.map(row => row.hash));
    for (const row of state.extendedData?.extraCollectibles || []) {
      if (existingCollectibles.has(row.id)) continue;
      state.catalog.collectibles.push({category:'collectibles', hash:row.id, name:row.label,
        sub:row.group, countsFor100:false});
    }

    indexManualPins();
    await syncManualScope(serverProgress?.slotId);
    applyServerProgress(serverProgress, { persist: true });
    for (const item of state.catalog.collectibles) bindCollectible(item);

    // Propagate gameHash matches from initial serverProgress onto linked map pins
    for (const m of state.markers) {
      if (isReviewedPin(m) || !m.gameHash || m.catId === 'standouts') continue;
      if (isMarkerFound(m)) {
        const pk = makeItemKey(m.category || 'landmarks', normalizeHash(m.id || m.name));
        if (!state.progressMap.has(pk)) {
          state.progressMap.set(pk, {
            itemKey: pk,
            category: m.category || 'landmarks',
            item_hash: normalizeHash(m.id || m.name),
            item_name: m.name,
            collected: true,
            source: 'server',
            updatedAt: Date.now()
          });
        }
      }
    }

    const applyFilterPreset = (presetKey) => {
      if (!state.activeSubcats || !state.allSubcatKeys) return;
      state.activeSubcats.clear();
      const allKeys = Array.from(state.allSubcatKeys);
      const addAll = (arr) => {
        for (const k of arr) {
          if (state.allSubcatKeys.has(k)) state.activeSubcats.add(k);
        }
      };
      if (presetKey === 'none') {
        state.map?.closePopup?.();
      } else if (presetKey === 'all') {
        addAll(allKeys);
      } else if (presetKey === 'weapons') {
        addAll(['unique-weapons', 'armor-spawns', 'gun-stores']);
      } else if (presetKey === 'robberies') {
        addAll(['jewelry', 'atms', 'payday-loans', 'banks', 'big-banks', 'operations', 'labs', 'pawn-shops', 'safes']);
      } else if (presetKey === 'stunts') {
        addAll(['stunt-jumps', 'under-bridges', 'knife-flights', 'base-jumps', 'parachuting']);
      } else if (presetKey === 'collectibles') {
        addAll(
          allKeys.filter(
            (k) =>
              k.startsWith('cardset:') ||
              [
                'landmarks', 'sculptures', 'curiosities', 'billboards', 'no-flusher',
                'book-swaps', 'reading', 'playlists', 'murals', 'meteorites', 'flamingos',
                'street-art', 'effigies', 'kenton', 'treasures', 'underwater', 'watches',
                'doubloons', 'yellow-loot-boxes', 'scoops', 'hidden-packages',
                'clothing-pickups', 'bottles', 'style-magazines', 'new-discoveries'
              ].includes(k)
          )
        );
      } else if (presetKey === '100') {
        addAll([
          'safehouses', 'garages', 'side-missions', 'jewelry', 'payday-loans',
          'banks', 'big-banks', 'operations', 'convenience', 'liquor', 'fast-food',
          'pawn-shops', 'fishing', 'hunting', 'golf', 'hoops', 'pool', 'races',
          'shooting-ranges', 'arcade', 'drone-races', 'meditations',
          'stunt-jumps', 'under-bridges', 'knife-flights', 'base-jumps',
          'landmarks', 'sculptures', 'curiosities', 'billboards', 'no-flusher',
          'book-swaps', 'reading', 'playlists', 'flamingos', 'kenton',
          'underwater', 'style-magazines', 'unique-weapons',
          'randy-wishlist', 'moses-vehicles', 'wyman',
          ...allKeys.filter((k) => k.startsWith('cardset:') || k.startsWith('standout:'))
        ]);
      }
      state.refreshFilterSelection?.();
      renderMarkers();
    };

    setupZoneFilter();
    presetManager = window.FilterPresets.mount({
      profile: () => window.VodkaDB.getActiveProfileId(),
      available: () => state.allSubcatKeys,
      snapshot: () => ({subcats:[...state.activeSubcats],hideFound:Boolean(state.hideFound)}),
      apply: row => {
        state.activeSubcats = new Set(row.subcats.filter(k=>state.allSubcatKeys.has(k)));
        state.hideFound = row.hideFound;
        state.map?.closePopup?.();
        syncMapButtons();
        state.refreshFilterSelection?.();
        renderMarkers();
        document.getElementById('map-global-search').dispatchEvent(new Event('input'));
        saveFilters(true);
      },
      save: () => saveFilters(true),
      expand: getExpandedOverlayCategories,
      desktop: localDashboard && location.pathname !== '/collection' && new URLSearchParams(location.search).get('screen')!=='collection',
      notify: showToast
    });
    restoreFilters();
    presetManager.publish();
    if (typeof state.refreshSidebarCounts === 'function') state.refreshSidebarCounts();
    loadCustomPinsForProfile();
    renderMarkers();
    updateTabCounts();
    renderThresholdsAndOverall();
    updateCatalogSubcatDropdown();
    renderCatalogTable(true);
    initGlobalMapSearch();
    initProfileControls(applyServerProgress);
    initV13Controls(applyFilterPreset);
    const standaloneCollection =
      window.location.pathname === '/collection' ||
      new URLSearchParams(window.location.search).get('screen') === 'collection';
    if (standaloneCollection) {
      document.body.classList.add('collection-standalone');
      document.title = window.LootI18n.ui('LootGoblin Tracker — Collection');
    }

    gallery = window.CollectionUI.mount({
      standalone: standaloneCollection,
      catalog: () => ({...state.catalog, pickupPlaces, pickupPoints, collectibles:getExtendedTabItems('collectibles'),
        animals:getExtendedTabItems('animals'), collectionDetails:state.extendedData?.collectionDetails,
        weaponImages:state.extendedData?.weaponImages}),
      done: itemDone,
      progress: () => state.extendedProgress,
      local: localDashboard,
      resume: () => state.map?.invalidateSize?.(false),
      navigate: (marker, name) => {
        if (standaloneCollection) {
          if (localDashboard) {
            void setGameWaypoint(marker.wx, marker.wy, marker.wz, name);
          } else {
            showToast(name || 'Waypoint');
          }
          return;
        }
        document.querySelector('#mobile-nav [data-mob-pane="map"]')?.click();
        jumpToMapMarker({...marker, screenshotUrl:''});
        if (localDashboard && navigation.mode !== 'sending') {
          if (['active', 'waiting'].includes(navigation.mode)) pauseRoute();
          setGameWaypoint(marker.wx, marker.wy, marker.wz, name);
        }
      }
    });
    if (standaloneCollection) {
      document.getElementById('screen-gallery')?.click();
    }

    const modeBtns = Array.from(document.querySelectorAll('#overlay-mode-switcher .mode-btn'));
    const syncFiltersBtn = document.getElementById('btn-overlay-sync-filters');
    if (!localDashboard) document.getElementById('overlay-mode-switcher').hidden = true;
    const syncOverlayModeUI = (mode) => {
      const m = mode === 'native' ? 'native' : 'companion';
      state.overlayMode = m;
      for (const b of modeBtns) {
        b.classList.toggle('active', b.dataset.overlayMode === m);
        b.setAttribute('aria-pressed', String(b.dataset.overlayMode === m));
      }
      if (syncFiltersBtn) {
        syncFiltersBtn.hidden = !localDashboard || m !== 'native';
      }
    };
    state.syncOverlayModeUI = syncOverlayModeUI;
    if (syncFiltersBtn) {
      let syncFeedbackTimer = null;
      syncFiltersBtn.addEventListener('click', async () => {
        syncFiltersBtn.disabled = true;
        let ok = false;
        try { await pushOverlayFiltersToServer(); ok = true; }
        catch { /* The button reports failure and remains retryable. */ }
        finally { syncFiltersBtn.disabled = false; }
        const isRu = window.LootI18n && window.LootI18n.getLang() === 'ru';
        syncFiltersBtn.textContent = ok ? (isRu ? '✓ Синхронизировано' : window.LootI18n.ui('✓ Synced'))
          : (isRu ? 'Ошибка · повторить' : window.LootI18n.ui('Failed · retry'));
        if (syncFeedbackTimer) clearTimeout(syncFeedbackTimer);
        syncFeedbackTimer = setTimeout(() => {
          syncFeedbackTimer = null;
          const label = window.LootI18n ? window.LootI18n.t('sync_native_filters') : 'Sync Filters';
          syncFiltersBtn.textContent = label || (isRu ? 'Фильтры в игру' : 'Sync Filters');
        }, 1200);
      });
    }
    if (modeBtns.length) {
      fetch('/api/overlay/state', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d && d.mode) syncOverlayModeUI(d.mode);
          if (d && Object.hasOwn(d,'runtimeCapabilities')) applyRuntimeCapabilities(d.runtimeCapabilities);
          if (d && d.config) {
            let storedLang = '';
            try {
              storedLang = localStorage.getItem('lootgoblin_lang') || '';
            } catch {
              storedLang = '';
            }
            const curLang = window.LootI18n ? window.LootI18n.getLang() : '';
            if (['ru','en','zh','pt'].includes(storedLang) && curLang === storedLang && d.config.lang !== storedLang &&
                ['localhost', '127.0.0.1'].includes(window.location.hostname)) {
              fetch('/api/overlay/config', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ lang: storedLang }),
              }).catch(() => {});
            }
          }
        })
        .catch(() => {});
      const nativeTipModal = document.getElementById('native-minimap-tip-modal');
      const nativeTipDontShow = document.getElementById('native-tip-dont-show');
      const closeNativeTipModal = () => {
        if (!nativeTipModal) return;
        if (nativeTipDontShow && nativeTipDontShow.checked) {
          try {
            localStorage.setItem('lootgoblin_native_minimap_tip_dismissed', '1');
          } catch {
            // ignore storage errors
          }
        }
        nativeTipModal.classList.add('hidden');
      };
      if (nativeTipModal) {
        document.getElementById('btn-native-tip-close')?.addEventListener('click', closeNativeTipModal);
        document.getElementById('btn-native-tip-ok')?.addEventListener('click', closeNativeTipModal);
        nativeTipModal.addEventListener('click', (e) => {
          if (e.target === nativeTipModal) closeNativeTipModal();
        });
        document.addEventListener('keydown', (e) => {
          if (e.key === 'Escape' && !nativeTipModal.classList.contains('hidden')) {
            closeNativeTipModal();
          }
        });
      }
      for (const btn of modeBtns) {
        btn.addEventListener('click', async () => {
          const prevMode = state.overlayMode;
          const next = btn.dataset.overlayMode === 'native' ? 'native' : 'companion';
          if (next==='native' && state.runtimeCapabilities?.nativeMap===false) { showToast(lmbCapabilityMessage('map')); return; }
          syncOverlayModeUI(next);
          if (next === 'native' && prevMode !== 'native' && nativeTipModal) {
            let dismissed = false;
            try {
              dismissed = localStorage.getItem('lootgoblin_native_minimap_tip_dismissed') === '1';
            } catch {
              dismissed = false;
            }
            if (!dismissed) {
              if (nativeTipDontShow) nativeTipDontShow.checked = false;
              nativeTipModal.classList.remove('hidden');
            }
          }
          try {
            const res=await fetch('/api/overlay/mode', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ mode: next }),
            });
            if(!res.ok) {
              syncOverlayModeUI(state.runtimeCapabilities?.nativeMap===false ? 'companion' : prevMode);
              if(nativeTipModal) nativeTipModal.classList.add('hidden');
              showToast((await res.json().catch(()=>null))?.error || 'Overlay mode request failed');
            }
          } catch {
            // Offline mode preference is local only; server confirms on reconnect.
          }
        });
      }
    }
    checkAppUpdates();
    initWhatsNewModal();
    initOnboardingModal();
    void (async () => {
      guideAfterNews = !standaloneCollection;
      const openedWhatsNew = await checkWhatsNew();
      if (!openedWhatsNew) {
        guideAfterNews = false;
        await checkOnboardingFirstRun(standaloneCollection);
      }
    })();

    // 3. Connect live telemetry WebSocket
    connectWebSocket();
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
