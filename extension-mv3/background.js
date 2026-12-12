/* GTA VI (VODKA) 100% Auto-Tracker — MV3 Service Worker
 * Owns WebSocket ws://127.0.0.1:8765 and proxies HTTP http://127.0.0.1:8080
 * to bypass gta6map.io CSP & mixed-content restrictions.
 */

const WS_URL = 'ws://127.0.0.1:8765';
const API_BASE = 'http://127.0.0.1:8080';
const KEEPALIVE_INTERVAL_MS = 20000;
const KEEPALIVE_ALARM = 'vodka-ws-keepalive';
const MAX_BACKOFF_MS = 30000;

let ws = null;
let connectionStatus = 'offline'; // 'connected' | 'reconnecting' | 'offline'
let reconnectAttempt = 0;
let reconnectTimer = null;
let keepaliveTimer = null;
let lastTelemetry = null;
let cachedCalibration = null;
const contentPorts = new Set();

function broadcastToTabs(payload) {
  for (const port of contentPorts) {
    try {
      port.postMessage(payload);
    } catch (_err) {
      contentPorts.delete(port);
    }
  }

  // Fallback delivery via chrome.tabs.sendMessage for tabs without active port
  if (contentPorts.size === 0 && chrome.tabs && chrome.tabs.query) {
    chrome.tabs.query({ url: ['*://gta6map.io/*', '*://*.gta6map.io/*'] }, (tabs) => {
      if (chrome.runtime.lastError || !Array.isArray(tabs)) return;
      for (const tab of tabs) {
        if (tab.id != null) {
          chrome.tabs.sendMessage(tab.id, payload, () => {
            // Ignore receiving-end-does-not-exist errors
            void chrome.runtime.lastError;
          });
        }
      }
    });
  }
}

function setStatus(status) {
  if (connectionStatus === status) return;
  connectionStatus = status;
  broadcastToTabs({ type: 'connection_status', status });
}

function stopKeepalive() {
  if (keepaliveTimer) {
    clearInterval(keepaliveTimer);
    keepaliveTimer = null;
  }
}

function startKeepalive() {
  stopKeepalive();
  keepaliveTimer = setInterval(() => {
    sendPing();
  }, KEEPALIVE_INTERVAL_MS);
}

function sendPing() {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
    } catch (_err) {
      // Socket will close and trigger reconnect
    }
  }
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectAttempt += 1;
  const baseDelay = Math.min(1000 * Math.pow(2, reconnectAttempt - 1), MAX_BACKOFF_MS);
  const jitter = Math.floor(Math.random() * 400);
  const delay = baseDelay + jitter;
  setStatus('reconnecting');
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectWebSocket();
  }, delay);
}

async function persistCollectedItem(msg) {
  try {
    const key = 'vodka_collected_items';
    const stored = await chrome.storage.local.get([key]);
    const map = stored[key] && typeof stored[key] === 'object' ? stored[key] : {};
    const id = `${msg.category || 'collectibles'}:${msg.item_hash || msg.item_name || Date.now()}`;
    map[id] = {
      category: msg.category || 'collectibles',
      item_hash: msg.item_hash || '',
      item_name: msg.item_name || '',
      pos: msg.pos || null,
      collected: msg.collected !== false,
      source: msg.source || 'runtime_hook',
      ts: Date.now()
    };
    await chrome.storage.local.set({ [key]: map });
  } catch (_err) {
    // Non-fatal storage error
  }
}

async function fetchCalibrationFromServer() {
  try {
    const res = await fetch(`${API_BASE}/api/calibration`, {
      method: 'GET',
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    cachedCalibration = data;
    await chrome.storage.local.set({ vodka_calibration: data });
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : 'Network error' };
  }
}

async function postCalibrationToServer(body) {
  try {
    const res = await fetch(`${API_BASE}/api/calibration`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(body)
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch (_e) {
      data = { raw: text };
    }
    if (!res.ok) {
      return { ok: false, error: (data && data.error) || `HTTP ${res.status}`, data };
    }
    cachedCalibration = data;
    await chrome.storage.local.set({ vodka_calibration: data });
    broadcastToTabs({ type: 'calibration_updated', ...(data || {}) });
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : 'Network error' };
  }
}

function connectWebSocket() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  try {
    ws = new WebSocket(WS_URL);
  } catch (_err) {
    scheduleReconnect();
    return;
  }

  ws.onopen = () => {
    reconnectAttempt = 0;
    setStatus('connected');
    startKeepalive();
    sendPing();
    // Refresh calibration when connection comes up
    fetchCalibrationFromServer().then((res) => {
      if (res.ok && res.data) {
        broadcastToTabs({ type: 'calibration_updated', ...res.data });
      }
    });
  };

  ws.onmessage = (event) => {
    let msg = null;
    try {
      msg = JSON.parse(event.data);
    } catch (_err) {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'pong') {
      return;
    }

    if (msg.type === 'telemetry') {
      lastTelemetry = msg;
      broadcastToTabs(msg);
      return;
    }

    if (msg.type === 'progress_update') {
      persistCollectedItem(msg);
      broadcastToTabs(msg);
      return;
    }

    if (msg.type === 'calibration_updated') {
      cachedCalibration = msg;
      chrome.storage.local.set({ vodka_calibration: msg }).catch(() => {});
      broadcastToTabs(msg);
      return;
    }

    broadcastToTabs(msg);
  };

  ws.onerror = () => {
    // onclose handles reconnect
  };

  ws.onclose = () => {
    stopKeepalive();
    ws = null;
    scheduleReconnect();
  };
}

function ensureKeepaliveAlarm() {
  if (chrome.alarms && chrome.alarms.create) {
    chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
  }
}

if (chrome.alarms && chrome.alarms.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm && alarm.name === KEEPALIVE_ALARM) {
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        connectWebSocket();
      } else if (ws.readyState === WebSocket.OPEN) {
        sendPing();
      }
    }
  });
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'gta6map-hud') return;
  contentPorts.add(port);

  // Immediately sync state to newly connected tab
  try {
    port.postMessage({ type: 'connection_status', status: connectionStatus });
    if (cachedCalibration) {
      port.postMessage({ type: 'calibration_updated', ...cachedCalibration });
    }
    if (lastTelemetry) {
      port.postMessage(lastTelemetry);
    }
  } catch (_err) {
    contentPorts.delete(port);
  }

  port.onMessage.addListener((msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'reconnect') {
      reconnectAttempt = 0;
      if (ws) {
        try { ws.close(); } catch (_e) {}
      } else {
        connectWebSocket();
      }
    }
  });

  port.onDisconnect.addListener(() => {
    contentPorts.delete(port);
  });
});

chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (!request || typeof request !== 'object') return false;

  if (request.type === 'GET_CALIBRATION') {
    fetchCalibrationFromServer().then((result) => sendResponse(result));
    return true;
  }

  if (request.type === 'POST_CALIBRATION') {
    postCalibrationToServer(request.payload || {}).then((result) => sendResponse(result));
    return true;
  }

  if (request.type === 'GET_STATUS') {
    sendResponse({
      ok: true,
      status: connectionStatus,
      lastTelemetry,
      calibration: cachedCalibration
    });
    return false;
  }

  return false;
});

chrome.runtime.onInstalled.addListener(() => {
  ensureKeepaliveAlarm();
  connectWebSocket();
});

chrome.runtime.onStartup.addListener(() => {
  ensureKeepaliveAlarm();
  connectWebSocket();
});

// Initialize immediately on service worker boot
chrome.storage.local.get(['vodka_calibration']).then((res) => {
  if (res && res.vodka_calibration) {
    cachedCalibration = res.vodka_calibration;
  }
}).catch(() => {});

ensureKeepaliveAlarm();
connectWebSocket();
