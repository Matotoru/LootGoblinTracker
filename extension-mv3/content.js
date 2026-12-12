/* GTA VI (VODKA) 100% Auto-Tracker — Content Script for gta6map.io */
(() => {
  'use strict';

  if (window.__VODKA_TRACKER_INJECTED__) return;
  window.__VODKA_TRACKER_INJECTED__ = true;

  const state = {
    status: 'offline',
    followCamera: false,
    calibrating: false,
    calibPoints: [],
    calibration: null,
    lastTelemetry: null,
    lastMapPos: null,
    log: [],
    port: null,
    mapContainer: null,
    overlayLayer: null,
    playerArrow: null
  };

  // --- Coordinate / Affine Helpers ---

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
      const tx = Number(matrix.tx ?? matrix.e ?? matrix.c ?? matrix.m02 ?? 0);
      const c = Number(matrix.c_y ?? matrix.c ?? matrix.m10 ?? 0);
      const d = Number(matrix.d ?? matrix.m11 ?? 0);
      const ty = Number(matrix.ty ?? matrix.f ?? matrix.m12 ?? 0);
      // Handle { a, b, c, d, e, f } standard 2D affine convention (u = a*x + b*y + e, v = c*x + d*y + f)
      if ('e' in matrix && 'f' in matrix) {
        return { u: a * x + b * y + Number(matrix.e), v: Number(matrix.c) * x + d * y + Number(matrix.f) };
      }
      if ('tx' in matrix && 'ty' in matrix) {
        return { u: a * x + b * y + tx, v: c * x + d * y + ty };
      }
    }
    return null;
  }

  function resolveMapPos(telemetry) {
    if (!telemetry) return null;
    if (telemetry.map_pos && Number.isFinite(telemetry.map_pos.u) && Number.isFinite(telemetry.map_pos.v)) {
      return { u: telemetry.map_pos.u, v: telemetry.map_pos.v };
    }
    if (telemetry.pos && state.calibration && state.calibration.matrix) {
      return applyAffineMatrix(state.calibration.matrix, telemetry.pos.x, telemetry.pos.y);
    }
    return null;
  }

  // --- Map Container Auto-Detection ---

  function detectMapContainer() {
    const selectors = [
      '.leaflet-container',
      '.maplibregl-map',
      '.mapboxgl-map',
      '[class*="map-container"]',
      '[id*="map"]'
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.getBoundingClientRect().width > 200 && el.getBoundingClientRect().height > 200) {
        return el;
      }
    }
    const canvases = Array.from(document.querySelectorAll('canvas'));
    let bestCanvas = null;
    let bestArea = 0;
    for (const c of canvases) {
      const r = c.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > bestArea && r.width > 200 && r.height > 200) {
        bestArea = area;
        bestCanvas = c.parentElement || c;
      }
    }
    return bestCanvas || document.body;
  }

  function ensureOverlayLayer() {
    const container = detectMapContainer();
    if (state.mapContainer === container && state.overlayLayer && state.overlayLayer.isConnected) {
      return state.overlayLayer;
    }

    state.mapContainer = container;
    if (container !== document.body) {
      const style = window.getComputedStyle(container);
      if (style.position === 'static') {
        container.style.position = 'relative';
      }
    }

    let layer = document.getElementById('vodka-overlay-layer');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'vodka-overlay-layer';
      layer.innerHTML = `
        <div id="vodka-player-arrow" aria-label="Player Position" style="width:14px;height:14px;border-radius:50%;background:#ff2e93;border:2.5px solid #ffffff;box-shadow:0 0 0 3px rgba(0,240,255,0.45),0 2px 8px rgba(0,0,0,0.75);margin:-7px 0 0 -7px;"></div>
      `;
    }
    container.appendChild(layer);
    state.overlayLayer = layer;
    state.playerArrow = layer.querySelector('#vodka-player-arrow');
    return layer;
  }

  // --- HUD Construction ---

  function buildHud() {
    if (document.getElementById('vodka-hud')) return;

    const hud = document.createElement('aside');
    hud.id = 'vodka-hud';
    hud.innerHTML = `
      <div class="vodka-header" id="vodka-hud-drag">
        <div class="vodka-title-wrap">
          <span class="vodka-status-dot" id="vodka-status-dot"></span>
          <div>
            <div class="vodka-title">VODKA Auto-Tracker</div>
            <div class="vodka-status-text" id="vodka-status-text">Offline</div>
          </div>
        </div>
        <button class="vodka-collapse-btn" id="vodka-collapse-btn" title="Свернуть/развернуть">—</button>
      </div>
      <div class="vodka-body">
        <div class="vodka-telemetry-grid">
          <div class="vodka-coord-box">
            <span class="vodka-coord-label">X</span>
            <span class="vodka-coord-val" id="vodka-x">0.0</span>
          </div>
          <div class="vodka-coord-box">
            <span class="vodka-coord-label">Y</span>
            <span class="vodka-coord-val" id="vodka-y">0.0</span>
          </div>
          <div class="vodka-coord-box">
            <span class="vodka-coord-label">Z</span>
            <span class="vodka-coord-val" id="vodka-z">0.0</span>
          </div>
        </div>

        <div class="vodka-meta-row">
          <span id="vodka-hdg">HDG: 0°</span>
          <span id="vodka-mode">ON FOOT</span>
        </div>

        <div class="vodka-controls">
          <button class="vodka-btn" id="vodka-follow-btn">Следовать за камерой: ВЫКЛ</button>
          <button class="vodka-btn vodka-btn-accent" id="vodka-calib-btn">Калибровка по 3 точкам</button>
        </div>

        <div class="vodka-calib-box hidden" id="vodka-calib-box">
          <div id="vodka-calib-hint">Кликните по 3 точкам на карте, находясь в соответствующих местах в игре (0/3).</div>
          <div class="vodka-calib-actions">
            <button class="vodka-btn" id="vodka-calib-cancel">Отмена</button>
          </div>
        </div>

        <div class="vodka-rmse" id="vodka-rmse">Калибровка: не задана</div>

        <div>
          <div class="vodka-log-title">Авто-отметки находок</div>
          <div class="vodka-log-list" id="vodka-log-list">
            <div class="vodka-log-empty">Ожидание событий progress_update…</div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(hud);

    const toastStack = document.createElement('div');
    toastStack.id = 'vodka-toast-stack';
    document.body.appendChild(toastStack);

    // Dragging support
    const header = hud.querySelector('#vodka-hud-drag');
    let dragOffset = null;
    header.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      const rect = hud.getBoundingClientRect();
      dragOffset = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      hud.style.right = 'auto';
      hud.style.left = `${rect.left}px`;
      hud.style.top = `${rect.top}px`;
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragOffset) return;
      hud.style.left = `${Math.max(0, e.clientX - dragOffset.x)}px`;
      hud.style.top = `${Math.max(0, e.clientY - dragOffset.y)}px`;
    });
    window.addEventListener('mouseup', () => {
      dragOffset = null;
    });

    // Collapse toggle
    hud.querySelector('#vodka-collapse-btn').addEventListener('click', () => {
      hud.classList.toggle('vodka-collapsed');
    });

    // Follow camera toggle
    const followBtn = hud.querySelector('#vodka-follow-btn');
    followBtn.addEventListener('click', () => {
      state.followCamera = !state.followCamera;
      followBtn.classList.toggle('active', state.followCamera);
      followBtn.textContent = `Следовать за камерой: ${state.followCamera ? 'ВКЛ' : 'ВЫКЛ'}`;
      if (state.followCamera && state.lastMapPos) {
        followMapToNormalized(state.lastMapPos);
      }
    });

    // 3-point calibration workflow
    hud.querySelector('#vodka-calib-btn').addEventListener('click', () => {
      if (state.calibrating) {
        stopCalibration();
      } else {
        startCalibration();
      }
    });

    hud.querySelector('#vodka-calib-cancel').addEventListener('click', () => {
      stopCalibration();
    });
  }

  function showToast(text) {
    const stack = document.getElementById('vodka-toast-stack');
    if (!stack) return;
    const toast = document.createElement('div');
    toast.className = 'vodka-toast';
    toast.textContent = text;
    stack.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 4500);
  }

  function updateStatusUI(status) {
    state.status = status;
    const dot = document.getElementById('vodka-status-dot');
    const txt = document.getElementById('vodka-status-text');
    if (!dot || !txt) return;
    dot.classList.remove('connected', 'reconnecting');
    if (status === 'connected') {
      dot.classList.add('connected');
      txt.textContent = 'Connected';
    } else if (status === 'reconnecting') {
      dot.classList.add('reconnecting');
      txt.textContent = 'Reconnecting…';
    } else {
      txt.textContent = 'Offline';
    }
  }

  function updateCalibrationUI(cal) {
    state.calibration = cal;
    const el = document.getElementById('vodka-rmse');
    if (!el) return;
    if (cal && (cal.matrix || typeof cal.rmse === 'number')) {
      const rmse = typeof cal.rmse === 'number' ? cal.rmse.toFixed(4) : 'OK';
      el.textContent = `Калибровка активна • RMSE: ${rmse}`;
    } else {
      el.textContent = 'Калибровка: не задана';
    }
  }

  // --- Player Arrow & Follow Camera ---

  function followMapToNormalized(mapPos) {
    const container = state.mapContainer;
    if (!container || !mapPos) return;

    // If the map container is scrollable, center scroll on the player arrow
    if (container.scrollWidth > container.clientWidth || container.scrollHeight > container.clientHeight) {
      const targetX = mapPos.u * container.scrollWidth - container.clientWidth / 2;
      const targetY = mapPos.v * container.scrollHeight - container.clientHeight / 2;
      container.scrollTo({ left: targetX, top: targetY, behavior: 'smooth' });
    }
  }

  function updateTelemetryUI(msg) {
    state.lastTelemetry = msg;
    const pos = msg.pos || { x: 0, y: 0, z: 0 };
    const xEl = document.getElementById('vodka-x');
    const yEl = document.getElementById('vodka-y');
    const zEl = document.getElementById('vodka-z');
    const hdgEl = document.getElementById('vodka-hdg');
    const modeEl = document.getElementById('vodka-mode');

    if (xEl) xEl.textContent = Number(pos.x || 0).toFixed(1);
    if (yEl) yEl.textContent = Number(pos.y || 0).toFixed(1);
    if (zEl) zEl.textContent = Number(pos.z || 0).toFixed(1);

    const headingRad = Number(msg.heading_rad || 0);
    // RAGE GET_ENTITY_HEADING is counter-clockwise from North (+Y); CSS rotate() is clockwise
    const deg = ((-headingRad * 180) / Math.PI + 360) % 360;
    if (hdgEl) hdgEl.textContent = `HDG: ${Math.round(deg)}°`;
    if (modeEl) modeEl.textContent = msg.in_vehicle ? 'VEHICLE' : 'ON FOOT';

    const mapPos = resolveMapPos(msg);
    if (!mapPos) return;
    state.lastMapPos = mapPos;

    ensureOverlayLayer();
    if (state.playerArrow) {
      const uClamped = Math.max(0, Math.min(1, mapPos.u));
      const vClamped = Math.max(0, Math.min(1, mapPos.v));
      state.playerArrow.style.display = 'block';
      state.playerArrow.style.left = `${(uClamped * 100).toFixed(4)}%`;
      state.playerArrow.style.top = `${(vClamped * 100).toFixed(4)}%`;
    }

    if (state.followCamera) {
      followMapToNormalized(mapPos);
    }
  }

  // --- 3-Point Calibration Workflow ---

  function clearCalibrationPins() {
    document.querySelectorAll('.vodka-calib-pin').forEach((n) => n.remove());
  }

  function startCalibration() {
    state.calibrating = true;
    state.calibPoints = [];
    clearCalibrationPins();
    const box = document.getElementById('vodka-calib-box');
    const hint = document.getElementById('vodka-calib-hint');
    const btn = document.getElementById('vodka-calib-btn');
    if (box) box.classList.remove('hidden');
    if (btn) btn.classList.add('active');
    if (hint) {
      hint.textContent = 'Шаг 1/3: Встаньте в игре на ориентир и кликните по нему на карте.';
    }
    document.addEventListener('click', onCalibrationMapClick, true);
  }

  function stopCalibration() {
    state.calibrating = false;
    state.calibPoints = [];
    clearCalibrationPins();
    const box = document.getElementById('vodka-calib-box');
    const btn = document.getElementById('vodka-calib-btn');
    if (box) box.classList.add('hidden');
    if (btn) btn.classList.remove('active');
    document.removeEventListener('click', onCalibrationMapClick, true);
  }

  function onCalibrationMapClick(e) {
    if (!state.calibrating) return;
    if (e.target.closest('#vodka-hud')) return;

    e.preventDefault();
    e.stopPropagation();

    ensureOverlayLayer();
    const rect = state.mapContainer.getBoundingClientRect();
    const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const v = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));

    const gamePos = (state.lastTelemetry && state.lastTelemetry.pos)
      ? { x: Number(state.lastTelemetry.pos.x || 0), y: Number(state.lastTelemetry.pos.y || 0) }
      : { x: 0, y: 0 };

    state.calibPoints.push({ game: gamePos, map: { u, v } });

    const pin = document.createElement('div');
    pin.className = 'vodka-calib-pin';
    pin.textContent = String(state.calibPoints.length);
    pin.style.left = `${(u * 100).toFixed(3)}%`;
    pin.style.top = `${(v * 100).toFixed(3)}%`;
    state.overlayLayer.appendChild(pin);

    const hint = document.getElementById('vodka-calib-hint');
    if (state.calibPoints.length < 3) {
      if (hint) {
        hint.textContent = `Точка ${state.calibPoints.length}/3 сохранена (${gamePos.x.toFixed(1)}, ${gamePos.y.toFixed(1)}). Кликните точку ${state.calibPoints.length + 1}/3.`;
      }
      return;
    }

    if (hint) hint.textContent = 'Отправка калибровки на сервер…';
    const pointsPayload = state.calibPoints.slice();

    chrome.runtime.sendMessage(
      { type: 'POST_CALIBRATION', payload: { points: pointsPayload } },
      (res) => {
        if (chrome.runtime.lastError || !res || !res.ok) {
          const errMsg = (res && res.error) || (chrome.runtime.lastError && chrome.runtime.lastError.message) || 'Ошибка сервера';
          showToast(`Ошибка калибровки: ${errMsg}`);
          stopCalibration();
          return;
        }
        updateCalibrationUI(res.data);
        const rmseStr = typeof res.data?.rmse === 'number' ? res.data.rmse.toFixed(4) : 'OK';
        showToast(`Калибровка сохранена! RMSE: ${rmseStr}`);
        stopCalibration();
      }
    );
  }

  // --- Auto-Marking Collectibles on gta6map.io ---

  function normalizeText(str) {
    return String(str || '').toLowerCase().replace(/[^a-z0-9а-яё]+/gi, ' ').trim();
  }

  function tryMarkDomMarker(msg) {
    const candidates = Array.from(
      document.querySelectorAll(
        '.leaflet-marker-icon, [data-marker-id], [data-pin-id], [class*="marker"], [aria-label]'
      )
    );
    const targetName = normalizeText(msg.item_name);
    const targetHash = normalizeText(msg.item_hash);

    let matched = null;

    // 1. Match by title / aria-label / alt / data attribute
    if (targetName || targetHash) {
      for (const el of candidates) {
        const hay = normalizeText(
          `${el.getAttribute('title') || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('alt') || ''} ${el.getAttribute('data-marker-id') || ''} ${el.textContent || ''}`
        );
        if (!hay) continue;
        if ((targetName && hay.includes(targetName)) || (targetHash && hay.includes(targetHash))) {
          matched = el;
          break;
        }
      }
    }

    if (matched) {
      matched.classList.add('vodka-auto-marked');
      matched.setAttribute('data-vodka-collected', 'true');
      return true;
    }
    return false;
  }

  function appendProgressLog(msg, domMatched) {
    const label = msg.item_name || msg.item_hash || 'Unknown Collectible';
    const cat = msg.category || 'collectibles';
    state.log.unshift({ label, cat, domMatched, ts: new Date().toLocaleTimeString() });
    if (state.log.length > 25) state.log.pop();

    const list = document.getElementById('vodka-log-list');
    if (list) {
      list.innerHTML = '';
      for (const item of state.log) {
        const row = document.createElement('div');
        row.className = 'vodka-log-item';
        row.textContent = `[${item.ts}] ${item.label} (${item.cat})${item.domMatched ? ' ✓' : ''}`;
        list.appendChild(row);
      }
    }

    showToast(`Найдено: ${label} [${cat}]`);
  }

  function handleIncomingMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'connection_status') {
      updateStatusUI(msg.status || 'offline');
    } else if (msg.type === 'telemetry') {
      updateTelemetryUI(msg);
    } else if (msg.type === 'calibration_updated') {
      updateCalibrationUI(msg);
    } else if (msg.type === 'progress_update') {
      const domMatched = tryMarkDomMarker(msg);
      appendProgressLog(msg, domMatched);
    }
  }

  // --- Port Connection to Service Worker ---

  function connectPort() {
    try {
      const port = chrome.runtime.connect({ name: 'gta6map-hud' });
      state.port = port;
      port.onMessage.addListener(handleIncomingMessage);
      port.onDisconnect.addListener(() => {
        state.port = null;
        setTimeout(connectPort, 2000);
      });
    } catch (_err) {
      setTimeout(connectPort, 3000);
    }
  }

  chrome.runtime.onMessage.addListener((msg) => {
    handleIncomingMessage(msg);
  });

  // Boot
  buildHud();
  ensureOverlayLayer();
  connectPort();

  // Pull initial calibration via Service Worker proxy
  chrome.runtime.sendMessage({ type: 'GET_CALIBRATION' }, (res) => {
    if (!chrome.runtime.lastError && res && res.ok && res.data) {
      updateCalibrationUI(res.data);
    }
  });
})();
