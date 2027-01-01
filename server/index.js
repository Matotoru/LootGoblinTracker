'use strict';

const dgram = require('dgram');
const {diagnosticSummary} = require('./diagnostics');
const {CAP,FRESH_MS,freshStamp,createRuntimeCapabilityTracker} = require('./runtime_capabilities');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');
const zlib = require('zlib');
const { execFile } = require('child_process');
const { WebSocketServer, WebSocket } = require('ws');

const {
  DEFAULT_CALIBRATION_PATH,
  CalibrationError,
  solveAffineCalibration,
  gameToMap,
  loadCalibration,
  saveCalibration,
} = require('./calibration');
const { loadDataCatalog } = require('./catalog');
const {canonical} = require('../dashboard/pin_aliases');
const { pickupPoint, verifiedEntry } = require('../dashboard/collection');
const { VodkaSaveWatcher, defaultPython, validHoopVector } = require('./save_watcher');
const { startMockPlayer } = require('./mock_player');
const {
  loadConfig,
  saveConfig,
  validateSetupPaths,
  detectVodkaEnvironment,
  autoSyncInstalledPlugin,
  getLanUrls,
  runDeploy,
  runUninstall,
  setPluginPaused,
  runDiagnose,
  listDirectories,
  browseFolderDialog,
  parseViceTraceContent,
  openBrowser,
} = require('./vodka_manager');
const { loadUpdateState, checkAndUpdateMapData } = require('./data_updater');
const { createSelfUpdater } = require('./self_updater');
const { parseReleaseMetadataFromNotes, getChangelogPayload } = require('./changelog');
const { createNotificationEngine } = require('./notifications');
const {
  createLiveActionMatcher,
  withScoopCoordinates,
  mapExtras,
  loadOverlayPinsCatalog,
  OVERLAY_COLLECTIBLE_SUBCATS, ALLOWED_LIVE_ACTION_SUBCATS,
} = require('./live_action_matcher');
const {bindReviewed,acceptsProgress,hoopScoreIndex,isReviewedHash,isReviewedRangeKey,isReviewedOrdinaryRaceKey} = require('./completion_links');
const {readEncounterGroups,bindEncounterGroups}=require('./encounter_groups');

const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_HTTP_PORT = 8080;
const DEFAULT_WS_PORT = 8765;
const DEFAULT_UDP_PORT = 8766;
const DEFAULT_CMD_UDP_PORT = 8767;
const DEFAULT_DASHBOARD_DIR = path.resolve(__dirname, '..', 'dashboard');
const APP_VERSION = '1.7.8';
const GITHUB_RELEASE_LATEST_URL = 'https://api.github.com/repos/Matotoru/LootGoblinTracker/releases/latest';
const GITHUB_RELEASES_LIST_URL = 'https://api.github.com/repos/Matotoru/LootGoblinTracker/releases?per_page=10';

// Item slot label hashes from game text (Save Garage gangs.py ITEM_LABELS)
const GANG_ITEM_LABELS = {
  '6a3946ae': 'Crowex Watch',
  '0368ccbe': 'Crowex Watch',
  'b0f0574a': 'Crowex Watch',
  '9654ebf3': 'Crowex Watch',
  'f68c21a0': 'Crowex Watch',
  'cf04c5b9': 'Blanc & Giroux Watch',
  '415c4713': 'Blanc & Giroux Watch',
  'ee789964': 'Blanc & Giroux Watch',
  'b92fdddb': 'Novak Watch',
  '7966aa6a': 'Novak Watch',
  '15c91700': 'Custom weapon',
  '06986915': 'Custom vehicle',
  'f9b9ccb4': 'Custom vehicle',
  '214f74f7': 'Unique Truck',
  'e5b9646b': 'Unique Variant',
  '883fe265': 'Unique Variant',
  'c8134591': 'Office Safe',
  '39929752': 'Office Safe',
  '691bceb2': 'Office Safe',
  '81ea3213': 'Office Safe',
  'f01ba75c': 'Office Safe',
  '14992ded': 'Office Safe',
  '6cec4ead': 'Office Safe',
  '3825210a': 'Safe',
  '15475845': 'Safe',
  '4397cd0d': 'Safe',
  '83e256d7': 'Locked Safe',
  '4f219949': 'Locked Safe',
  '216552c8': 'Locked Safe',
  '5a21ff87': 'Closet Safe',
  '128d726e': 'Upstairs Safe',
  'af92fd7c': 'Dock Warehouse Safe',
  'a39646d3': 'Lieutenant Room Safe',
  '03e1b604': 'Warehouse Safe',
  'b394172f': 'Garage Safe',
};

function compareSemver(remoteTag, localTag) {
  const parse = (v) => {
    const cleaned = String(v || '').trim().replace(/^v/i, '');
    const dashIdx = cleaned.indexOf('-');
    const core = dashIdx >= 0 ? cleaned.slice(0, dashIdx) : cleaned;
    const preRaw = dashIdx >= 0 ? cleaned.slice(dashIdx + 1) : '';
    const parts = core.split('.').map((n) => parseInt(n, 10) || 0);
    const preParts = preRaw
      ? preRaw.split('.').map((tok) => (/^\d+$/.test(tok) ? Number(tok) : tok.toLowerCase()))
      : [];
    return { major: parts[0] || 0, minor: parts[1] || 0, patch: parts[2] || 0, pre: Boolean(preRaw), preParts };
  };
  const r = parse(remoteTag);
  const l = parse(localTag);
  if (r.major !== l.major) return r.major > l.major ? 1 : -1;
  if (r.minor !== l.minor) return r.minor > l.minor ? 1 : -1;
  if (r.patch !== l.patch) return r.patch > l.patch ? 1 : -1;
  if (r.pre !== l.pre) return r.pre ? -1 : 1; // stable release > pre-release on same core version
  const maxLen = Math.max(r.preParts.length, l.preParts.length);
  for (let i = 0; i < maxLen; i += 1) {
    if (i >= r.preParts.length) return -1;
    if (i >= l.preParts.length) return 1;
    const rp = r.preParts[i];
    const lp = l.preParts[i];
    if (rp === lp) continue;
    if (typeof rp === 'number' && typeof lp === 'number') return rp > lp ? 1 : -1;
    if (typeof rp === 'number') return -1;
    if (typeof lp === 'number') return 1;
    return rp > lp ? 1 : -1;
  }
  return 0;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

function isLoopback(address) {
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address);
}

// Compare against the actual listening interface, never a caller-provided base URL.
function trustedDashboard(req, dashboardPort, websocket = false) {
  const local = req.socket.localAddress?.replace(/^::ffff:/, '');
  const hosts = isLoopback(local) ? ['127.0.0.1', 'localhost'] : [local];
  const { host, origin } = req.headers;
  if (!dashboardPort || !local || req.headers['sec-fetch-site'] === 'cross-site') return false;
  return hosts.some(name => {
    const authority = (port) => port === 80 ? name : name + ':' + port;
    if (host !== authority(req.socket.localPort)) return false;
    if (origin === undefined) return !websocket && ['GET', 'HEAD'].includes(req.method);
    return origin === 'http://' + authority(dashboardPort);
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error(`Invalid JSON body: ${err.message}`));
      }
    });
    req.on('error', reject);
  });
}

function createServer(options = {}) {
  const host = options.host || DEFAULT_HOST;
  const httpPort = options.httpPort !== undefined ? options.httpPort : Number(process.env.HTTP_PORT || DEFAULT_HTTP_PORT);
  const autoPort = options.httpPort === undefined && !process.env.HTTP_PORT;
  const wsPort = options.wsPort !== undefined ? options.wsPort : Number(process.env.WS_PORT || DEFAULT_WS_PORT);
  const autoWsPort = options.wsPort === undefined && !process.env.WS_PORT;
  const udpPort = options.udpPort !== undefined ? options.udpPort : Number(process.env.UDP_PORT || DEFAULT_UDP_PORT);
  const commandUdpPort = options.commandUdpPort !== undefined ? options.commandUdpPort : Number(process.env.CMD_UDP_PORT || DEFAULT_CMD_UDP_PORT);
  const calibrationPath = options.calibrationPath || DEFAULT_CALIBRATION_PATH;
  const dashboardDir = path.resolve(options.dashboardDir || DEFAULT_DASHBOARD_DIR);
  const enableSaveWatcher = options.enableSaveWatcher !== false;
  const enableAutoPluginSync =
    options.enableAutoPluginSync !== undefined
      ? options.enableAutoPluginSync !== false
      : process.env.AUTO_PLUGIN_SYNC !== '0';

  let dataCatalog = options.dataCatalog || loadDataCatalog();
  let calibration = loadCalibration(calibrationPath);

  const startedAt = Date.now();
  const runtimeCaps = createRuntimeCapabilityTracker();
  let lastTelemetry = null;
  let lastTelemetryAt = 0;
  let lastGamePacket = 0;
  function gameConnection() {
    if (!lastGamePacket) return 'waiting';
    const age=Date.now()-lastGamePacket;
    return age>=0 && age<FRESH_MS ? 'live' : 'stale';
  }
  let telemetryCount = 0;
  let mockRunner = null;
  let mockRunning = false;
  let pluginSyncState = { status: 'idle', updatedFiles: [], lockedFiles: [], ts: 0 };
  let pluginSyncRetryTimer = null;
  const updateCheckCache = {};
  const selfUpdater = createSelfUpdater({
    rootDir: options.rootDir || ROOT_DIR,
    currentVersion: APP_VERSION,
    configPath: options.configPath,
    onBeforeExit: async () => {
      try {
        await stop();
      } catch {
        // ignore close errors during restart
      }
      process.exit(42);
    },
  });
  let extendedCatalogCache = null;
  const decompressedMapCache = {};
  let activeWaypoint = null;
  const arrivalRadiusMeters = 20;
  let hasParsedFirstSave = false;

  const DEFAULT_OVERLAY_CONFIG = {
    preset: 'collectibles',
    hideFound: false,
    showCheckmarks: true,
    pinSize: 1.0,
    maxBlips: 40,
    opacity: 0.92,
    offsetX: 0,
    offsetY: 0,
    scale: 1.0,
    autoOnGameMap: true,
    forceShow: false,
    clusterEnabled: true,
    syncDelayMs: -1,
    minimapBlips: false,
    showMinimapIcons: true,
    syncFilters: false,
    activeCategories: [],
    lowGpuMode: false,
    lang: 'en',
  };
  const VALID_OVERLAY_PRESETS = new Set([
    'flamingos',
    'weapons',
    'standouts',
    'street-art',
    'watches',
    'doubloons',
    'meteorites',
    'yellow-loot-boxes',
    'collectibles',
    '100only',
    'all',
    'off',
  ]);
  const defaultKeys = {"gpsKey":118,"markKey":119,"menuKey":78,"delayLessKey":219,"delayMoreKey":221};
  const keyOptions = [0, ...Array.from({length:12}, (_,i)=>112+i),
    ...Array.from({length:26}, (_,i)=>65+i), ...Array.from({length:10}, (_,i)=>48+i), 219, 221];
  function nativeKeys(src) {
    const keys = {};
    const used = new Set();
    for (const [name, fallback] of Object.entries(defaultKeys)) {
      const code = Object.hasOwn(src,name) ? src[name] : fallback;
      if (!keyOptions.includes(code) || (code && used.has(code))) return null;
      used.add(code);
      keys[name] = code;
    }
    return keys;
  }
  function normalizeOverlayConfig(raw = {}) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const clamp = (v, min, max, def) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : def;
    };
    const rawMax = Number(src.maxBlips);
    const maxBlips = Number.isFinite(rawMax) ? Math.max(10, Math.min(120, Math.round(rawMax))) : DEFAULT_OVERLAY_CONFIG.maxBlips;
    const rawDelay = Number(src.syncDelayMs);
    const syncDelayMs = !Number.isFinite(rawDelay) || rawDelay < 0 ? -1 : Math.max(0, Math.min(150, Math.round(rawDelay)));
    const activeCategories = Array.isArray(src.activeCategories)
      ? Array.from(new Set(src.activeCategories.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean))).slice(0, 512)
      : DEFAULT_OVERLAY_CONFIG.activeCategories;
    return {
      ...(nativeKeys(src) || defaultKeys),
      preset: VALID_OVERLAY_PRESETS.has(src.preset) ? src.preset : DEFAULT_OVERLAY_CONFIG.preset,
      hideFound: typeof src.hideFound === 'boolean' ? src.hideFound : DEFAULT_OVERLAY_CONFIG.hideFound,
      showCheckmarks: typeof src.showCheckmarks === 'boolean' ? src.showCheckmarks : DEFAULT_OVERLAY_CONFIG.showCheckmarks,
      pinSize: clamp(src.pinSize, 0.6, 1.8, DEFAULT_OVERLAY_CONFIG.pinSize),
      maxBlips,
      opacity: clamp(src.opacity, 0.15, 1.0, DEFAULT_OVERLAY_CONFIG.opacity),
      offsetX: clamp(src.offsetX, -600, 600, DEFAULT_OVERLAY_CONFIG.offsetX),
      offsetY: clamp(src.offsetY, -600, 600, DEFAULT_OVERLAY_CONFIG.offsetY),
      scale: clamp(src.scale, 0.5, 2.0, DEFAULT_OVERLAY_CONFIG.scale),
      autoOnGameMap: typeof src.autoOnGameMap === 'boolean' ? src.autoOnGameMap : DEFAULT_OVERLAY_CONFIG.autoOnGameMap,
      forceShow: typeof src.forceShow === 'boolean' ? src.forceShow : DEFAULT_OVERLAY_CONFIG.forceShow,
      clusterEnabled: typeof src.clusterEnabled === 'boolean' ? src.clusterEnabled : DEFAULT_OVERLAY_CONFIG.clusterEnabled,
      syncDelayMs,
      minimapBlips: typeof src.minimapBlips === 'boolean' ? src.minimapBlips : DEFAULT_OVERLAY_CONFIG.minimapBlips,
      showMinimapIcons: typeof src.showMinimapIcons === 'boolean' ? src.showMinimapIcons : DEFAULT_OVERLAY_CONFIG.showMinimapIcons,
      syncFilters: typeof src.syncFilters === 'boolean' ? src.syncFilters : DEFAULT_OVERLAY_CONFIG.syncFilters,
      activeCategories,
      lowGpuMode: typeof src.lowGpuMode === 'boolean' ? src.lowGpuMode : DEFAULT_OVERLAY_CONFIG.lowGpuMode,
      lang: ['ru','en','zh','pt'].includes(src.lang) ? src.lang : DEFAULT_OVERLAY_CONFIG.lang,
    };
  }
  const bootCfg = loadConfig(options.configPath);
  runtimeCaps.selectPosition(bootCfg.runtimeMode==='position');
  let overlayMode = runtimeCaps.allows(CAP.MAP) && bootCfg.overlayMode === 'native' ? 'native' : 'companion';
  let overlayConfig = normalizeOverlayConfig({
    ...(bootCfg.overlayConfig || {}),
    minimapBlips: false,
  });
  // Only the active desktop profile supplies the drawer. Do not copy the
  // whole library into game settings or broadcast it to other clients.
  let filterLibrary = [];
  let filterIndex = -1;
  function drawerConfig() {
    return {...overlayConfig,filterCount:filterLibrary.length,filterName:filterLibrary[filterIndex]?.name || ''};
  }
  function matchingPreset(rows, config, preferredName) {
    if (!config.syncFilters || config.preset === 'off') return -1;
    const active = new Set(config.activeCategories);
    const matches = row => row.hideFound === config.hideFound &&
      row.activeCategories.length === active.size && row.activeCategories.every(key => active.has(key));
    const preferred = rows.findIndex(row => row.name === preferredName && matches(row));
    return preferred >= 0 ? preferred : rows.findIndex(matches);
  }
  function updateFilterLibrary(rows) {
    if (!Array.isArray(rows) || rows.length>64) throw Error('Invalid preset list');
    const names = new Set();
    const next = rows.map(row=>{
      if (typeof row?.name!=='string' || !row.name.trim() || row.name.length>40 ||
          /[\x00-\x1f]/.test(row.name) || names.has(row.name.toLowerCase()) ||
          typeof row.hideFound!=='boolean' || !Array.isArray(row.activeCategories) ||
          row.activeCategories.length>512 || row.activeCategories.some(k=>typeof k!=='string' || !k || k.length>160)) {
        throw Error('Invalid filter preset');
      }
      names.add(row.name.toLowerCase());
      return {name:row.name,hideFound:row.hideFound,activeCategories:normalizeOverlayConfig(row).activeCategories};
    });
    filterIndex = matchingPreset(next, overlayConfig, filterLibrary[filterIndex]?.name);
    filterLibrary=next;
    broadcast({type:'overlay_config',config:drawerConfig(),ts:Date.now()});
  }
  let gameMapOpen = false;
  let nativeBlipsActive = 0;
  let lastNativeBlipSyncKey = '';
  let lastNativeBlipSyncPos = null;
  let lastNativeTelemetryRecoverAt = 0;
  let cachedFullOverlayPinsPayload = null;
  function invalidateOverlayPinsCache() {
    cachedFullOverlayPinsPayload = null;
  }
  const sseClients = new Set();
  const exitOnWindowClose = options.exitOnWindowClose !== undefined
    ? Boolean(options.exitOnWindowClose)
    : (process.argv.includes('--exit-on-close') || process.env.LOOTGOBLIN_EXIT_ON_CLOSE === '1');
  const exitOnCloseGraceMs = Number.isFinite(options.exitOnCloseGraceMs)
    ? Math.max(50, options.exitOnCloseGraceMs)
    : 4000;
  const localSockets = new WeakSet();
  const localDashboardSockets = new Set();
  let hadLocalDashboardClient = false;
  let windowCloseExitTimer = null;

  function cancelExitOnWindowClose() {
    if (windowCloseExitTimer) {
      clearTimeout(windowCloseExitTimer);
      windowCloseExitTimer = null;
    }
  }

  function scheduleExitOnWindowClose(delayMs = exitOnCloseGraceMs) {
    if (!exitOnWindowClose) return;
    cancelExitOnWindowClose();
    windowCloseExitTimer = setTimeout(() => {
      windowCloseExitTimer = null;
      const st = selfUpdater.getStatus();
      if (st && st.state !== 'idle' && st.state !== 'error') return;
      if (localDashboardSockets.size > 0) return;
      if (typeof options.onWindowCloseExit === 'function') {
        options.onWindowCloseExit();
      } else {
        stop().finally(() => process.exit(0));
      }
    }, delayMs);
    windowCloseExitTimer.unref?.();
  }

  let overlayAtlasCatMap = {};
  try {
    const atlasMetaPath = path.join(dashboardDir, 'overlay-atlas.json');
    if (fs.existsSync(atlasMetaPath)) {
      const atlasMeta = JSON.parse(fs.readFileSync(atlasMetaPath, 'utf8'));
      if (atlasMeta && atlasMeta.catMap && typeof atlasMeta.catMap === 'object') {
        overlayAtlasCatMap = atlasMeta.catMap;
      }
    }
  } catch {
    // fallback below
  }
  function classifyOverlayIconKey(cat) {
    const c = String(cat || '').toLowerCase();
    if (c.startsWith('cardset:')) return 'card';
    if (c.startsWith('standout:')) return 'standout_car';
    if (c.startsWith('v-')) return 'v_spawn';
    return overlayAtlasCatMap[c] || 'landmark';
  }
  let lastSseTelemetryAt = 0;

  function forgetWaypoint(reason = 'removed') {
    activeWaypoint = null;
    broadcast({ type: 'waypoint_updated', waypoint: null, reason, ts: Date.now() });
  }
  const liveGangDetails = {};
  const liveChecklistCounts = {};
  // Keys emitted by the exact (base, qualifier, owner) native stat specs.
  // Raw category counts and old playlist/cardset aggregates are not objective proof.
  const checklistNativeKeys = new Set(['optionaltasks','gangs','bankjobs','paydayloans','smashngrabs','stickups',
    'narcotics','jewelry','markedbills','vaults','vehiclesfenced','kenton','meditation','races','racechallenges',
    'shootingranges','videogames','pool','minigolf','drones','stunts','bret','vehicles','weapons','animals']);
  // The old native key layout could read the same aggregate for all eight
  // challenge categories. Do not accept either old or UI aliases, or total,
  // until the individual live row type/identity is proven. Save evidence stays authoritative.
  const blockedLiveChallengeKeys = new Set(['challenges', ...['combat','criminal','exploration','fitness','shopping','sports','survival','vehicle'].flatMap(k=>['challenge_'+k,'ch_'+k])]);
  const checklistFixedMax = Object.freeze({meditation:18,racechallenges:13,shootingranges:42,videogames:4,pool:7,minigolf:2,drones:42,challenges:80,bret:15});
  const validChecklistCount = (key,n) => Number.isSafeInteger(n) && n >= 0 &&
    (!Object.hasOwn(checklistFixedMax,key) || n <= checklistFixedMax[key]);
  const checklistSavedBoundary = Object.create(null);
  const checklistNativeTime = Object.create(null);

  const liveExploredRegionsMap = new Map();

  function normHex8(h) {
    if (!h) return '';
    let s = String(h).trim().toLowerCase().replace(/^0x/, '');
    if (/^[0-9a-f]{1,8}$/.test(s)) return s.padStart(8, '0');
    return s;
  }

  function getMergedGangDetails() {
    const out = {};
    const sw = saveWatcher.lastGangDetails || {};
    for (const [k, v] of Object.entries(sw)) {
      out[k] = { ...v, items: Array.isArray(v.items) ? v.items.map((x) => ({ ...x })) : [] };
    }
    for (const [k, v] of Object.entries(liveGangDetails)) {
      if (!out[k]) {
        out[k] = { ...v, items: [...v.items] };
      } else {
        const mergedItems = [...out[k].items];
        for (const liveSl of v.items || []) {
          const existing = mergedItems.find((m) => normHex8(m.slot) === normHex8(liveSl.slot));
          if (existing) {
            if (liveSl.taken) existing.taken = true;
            if (!existing.item && liveSl.item) existing.item = liveSl.item;
          } else {
            mergedItems.push({ ...liveSl });
          }
        }
        out[k] = { ...out[k], items: mergedItems };
      }
    }
    return out;
  }

  function getMergedChecklist() {
    const counts = { ...liveChecklistCounts }, countSources = {};
    for (const key of Object.keys(counts)) countSources[key] = checklistNativeKeys.has(key)?'native':'unverified';
    const swCl = saveWatcher.lastChecklist;
    if (swCl && Array.isArray(swCl.lines)) {
      for (const ln of swCl.lines) {
        if (ln && typeof ln.key==='string' && validChecklistCount(ln.key,ln.count) &&
            (ln.source==='counter'||ln.source==='percent') && !Object.hasOwn(counts,ln.key)) {
          counts[ln.key] = ln.count;
          countSources[ln.key] = ln.source==='counter'?'save_counter':'save_percent';
        }
      }
    }
    delete counts.hoops; delete countSources.hoops;
    const checklist = Array.isArray(swCl?.lines)
      ? {...swCl, lines:swCl.lines.filter(line=>line?.key!=='hoops')} : swCl;
    return { counts, countSources, checklist: checklist || null };
  }

  function getMergedExploredRegions() {
    const map = new Map();
    const swReg = saveWatcher.lastExploredRegions;
    const visited = new Set(Array.isArray(swReg?.visitedSlugs) ? swReg.visitedSlugs : []);
    if (swReg && Array.isArray(swReg.visited)) {
      for (const r of swReg.visited) {
        if (r && r.slug) map.set(r.slug, r);
      }
    }
    for (const [slug, r] of liveExploredRegionsMap.entries()) {
      map.set(slug, r);
      visited.add(slug);
    }
    return {
      visited: Array.from(map.values()),
      visitedSlugs: Array.from(visited),
      visitedCount: Math.max(swReg?.visitedCount || 0, visited.size),
      totalNamed: swReg?.totalNamed || 52,
      revealedCells: swReg?.revealedCells || 0,
      totalCells: swReg?.totalCells || 889,
    };
  }

  // Progress store keyed by normalized hash (or fallback item id)
  const progressByHash = new Map();
  // Exact indexed activity flags and native receipts, scoped to this save.
  // Collections, manual marks and other runtime sources are not changed here.
  const activityBoundaries = new Map(), activityLive = new Map();
  const activityCategories = new Set(['stunts','raceTrials','meditations']);
  function activityAfter(ts, boundary) {
    // At equal wall-clock milliseconds a delayed pre-copy packet is ambiguous.
    // Wait for a later native sample instead of reviving a saved negative.
    return Number.isSafeInteger(ts) && ts >= 1e12 && ts !== boundary.wall &&
      ts <= Date.now()+5000 && afterBoundary(ts,boundary);
  }

  const notificationEngine = createNotificationEngine({
    catalog: dataCatalog,
    getExtendedCatalog: () => extendedCatalogCache,
    getProgressMap: () => progressByHash,
    loadSettings: () => loadConfig(options.configPath).notifications,
    saveSettings: (notifCfg) => {
      try {
        saveConfig({ notifications: notifCfg }, options.configPath);
      } catch {
        // ignore read-only config write errors in constrained test environments
      }
    },
  });

  let liveActionMatcher = options.liveActionMatcher || createLiveActionMatcher();
  const calibrationFile = path.join(options.configPath ? path.dirname(options.configPath) : __dirname,'map-observations.json');
  let originalPins, boxCalibration, mapChanges;
  let reportTimer;
  let encounterFamilies=[];
  function scheduleLocationReport() {
    if (reportTimer || options.liveActionMatcher) return;
    reportTimer = setTimeout(()=>{
      reportTimer = null;
      try {
        require('./location_report').writeReport(path.join(path.dirname(calibrationFile),'map-review.json'),
          getOverlayPinsCatalog(),boxCalibration.status(),encounterFamilies);
      } catch (error) {
        console.warn('[map] Location report unavailable:',error.message);
      }
    },1500);
    reportTimer.unref();
  }
  function resetCalibration() {
    originalPins = liveActionMatcher.getPins?.() || [];
    boxCalibration = require('./location_calibration').calibration(calibrationFile,originalPins);
    mapChanges = [];
    applyCalibration();
  }
  function applyCalibration() {
    const next = boxCalibration.updates();
    if (JSON.stringify(next)===JSON.stringify(mapChanges)) return false;
    mapChanges = next;
    if (!options.liveActionMatcher) liveActionMatcher = createLiveActionMatcher({pins:boxCalibration.apply(originalPins)});
    overlayCatalogCache = null;
    extraPoiCache = null;
    lastNativeBlipSyncKey = '';
    invalidateOverlayPinsCache();
    return true;
  }
  let overlayCatalogCache = null;
  let extraPoiCache = null;
  let placesCache = null;
  // The watcher skips unchanged files. Keep only the active slot's object
  // evidence so a catalog update can resolve previous misses immediately.
  let savedContainers = [];
  let scoredHoops = new Set();
  let hoopBoundary = null;
  const liveHoops = new Map();
  let reviewed;
  const generateScopeVersion = require('node:crypto').randomUUID;
  let scopeVersion = generateScopeVersion();
  // Only vetted one-off group identities and indexed-save parser summaries.
  let encounterGroups, encounterAutoStates = Object.create(null);
  function restoreScoredHoops() {
    for (const [hash, entry] of progressByHash)
      if(entry.source==='save_parser'&&entry.itemType==='scored_hoop')progressByHash.delete(hash);
    if (!scoredHoops.size) return;
    getOverlayPinsCatalog();
    const entries = reviewed.hoops.filter(p=>scoredHoops.has(p.n))
      .map(p=>({id:p.id,pinId:p.id,category:'hoops',subcat:'hoops',itemType:'scored_hoop',name:p.name,source:'save_parser'}));
    if(entries.length) recordProgressItems(entries,'save_parser',{verifiedScoredHoop:true});
  }
  resetCalibration();
  function restoreSavedContainers() {
    for (const [hash, entry] of progressByHash) {
      if (entry.source === 'save_parser' && entry.itemType === 'saved_container') progressByHash.delete(hash);
    }
    const restored = new Map();
    for (const raw of savedContainers) {
      const row = raw?.observationOnly ? {...raw,siteId:boxCalibration.savedSite(raw)} : raw;
      if (!['scoops','yellow-loot-boxes'].includes(row?.subcat) &&
          !(row?.subcat === 'hidden-packages' && row.siteId)) continue;
      const hit = liveActionMatcher.matchLiveActionPickup({
        action:'saved_container',fromSaveParser:true,siteId:row.siteId,model:row.model,subcats:[row.subcat],x:row.x,y:row.y,z:row.z,
      });
      if (!hit || (row.siteId && row.siteId !== hit.id) || progressByHash.has(normHex8(hit.id))) continue;
      restored.set(hit.id,{id:hit.id,pinId:hit.id,category:'collectibles',subcat:hit.subcat,
        itemType:'saved_container',name:hit.name,source:'save_parser'});
    }
    if (restored.size) recordProgressItems([...restored.values()], 'save_parser');
  }
  function refreshMapCatalogs() {
    if (!options.liveActionMatcher) liveActionMatcher = createLiveActionMatcher();
    resetCalibration();
    scheduleLocationReport();
    overlayCatalogCache = null;
    extraPoiCache = null;
    placesCache = null;
    invalidateOverlayPinsCache();
    if (savedContainers.length || scoredHoops.size) {
      restoreScoredHoops();
      restoreSavedContainers();
      broadcast({type:'state_snapshot', progress:clientProgress()});
      broadcastSse('overlay_pins_refresh', {ts:Date.now()});
      if (overlayMode === 'native') void syncNativeInGameBlips(true);
    }
  }
  let overlayCatalogWithExt = false;
  let wirePinDomains = new Map(), wirePhysicalHashes = new Set();
  // Exact generated canonical/alias identity set protects even before the
  // optional extended catalog has been loaded. The current catalog augments it.
  const bundledStandoutWireKeys = new Set(require('./standout_wire_keys.json').keys);
  let wireStandoutHashes = new Set(bundledStandoutWireKeys);
  function pinProgressDomain(pin) {
    const cat = String(pin.c || '').toLowerCase();
    if (cat==='unique-weapons') return 'weapons';
    if (cat==='standouts') return 'standouts';
    if (cat==='hunting') return 'animals';
    if (['stunt-jumps','under-bridges','knife-flights','base-jumps'].includes(cat)) return 'stunts';
    if (cat==='meditations') return 'meditations';
    if (cat==='operations') return 'gang_operations';
    if (cat.startsWith('cardset:') || OVERLAY_COLLECTIBLE_SUBCATS.has(cat)) return 'collectibles';
    return null;
  }
  function getOverlayPinsCatalog() {
    if (!overlayCatalogCache || (!overlayCatalogWithExt && extendedCatalogCache)) {
      const extFile = path.join(__dirname, 'extended_catalog.json');
      let extData = extendedCatalogCache;
      if (!extData && fs.existsSync(extFile)) {
        try {
          extData = JSON.parse(fs.readFileSync(extFile, 'utf8'));
        } catch {
          extData = null;
        }
      }
      const rawMarkers = Array.isArray(dataCatalog.markers)
        ? dataCatalog.markers
        : (dataCatalog.markers && Array.isArray(dataCatalog.markers.markers) ? dataCatalog.markers.markers : []);
      overlayCatalogCache = boxCalibration.apply(loadOverlayPinsCatalog(extData, rawMarkers, undefined, observations));
      reviewed = bindReviewed(overlayCatalogCache);
      const nextGroups=bindEncounterGroups(readEncounterGroups(),overlayCatalogCache);
      if(encounterGroups&&encounterGroups.signature!==nextGroups.signature)scopeVersion=generateScopeVersion();
      encounterGroups=nextGroups;
      encounterAutoStates=encounterGroups.mergeAuto(encounterAutoStates,null);
      for (const p of overlayCatalogCache) if(Object.hasOwn(reviewed.bindings,p.id))p.gh=reviewed.bindings[p.id];
      wirePinDomains = new Map();
      wirePhysicalHashes = new Set();
      wireStandoutHashes = new Set(bundledStandoutWireKeys);
      for(const preset of extData?.standouts||[])for(const value of [preset.id,...(preset.aliases||[])]){
        const h=dataCatalog.normalizeHash(value);
        if(h)wireStandoutHashes.add(h);
      }
      for (const p of overlayCatalogCache) {
        const h = dataCatalog.normalizeHash(p.gh);
        const domain = pinProgressDomain(p);
        if(h && domain) {
          if(!wirePinDomains.has(h)) wirePinDomains.set(h,new Set());
          wirePinDomains.get(h).add(domain);
        }
        // Some base-36 map identities consist entirely of hex digits. They
        // are still physical IDs, not game hashes and must never suppress a
        // real matched action. Keep that namespace out of generic UDP reports.
        if (ALLOWED_LIVE_ACTION_SUBCATS.has(p.c)) {
          const physicalHash=dataCatalog.normalizeHash(p.id);
          if(physicalHash && physicalHash!==h)wirePhysicalHashes.add(physicalHash);
        }
      }
      overlayCatalogWithExt = Boolean(extData);
    }
    return overlayCatalogCache;
  }
  const manual = require('./manual_progress').createManualProgress(
    options.configPath ? path.dirname(options.configPath) : __dirname);
  // A new token for every scope transition/reset, including A -> B -> A and
  // a fresh server process. A delayed typed command cannot target a new scope
  // merely because its profile/slot/sync labels happen to match again.
  const pinKey = pin => normHex8(pin.c === 'encounters' || (reviewed && Object.hasOwn(reviewed.bindings,pin.id)) ? pin.id : pin.gh || pin.id);
  const oldReviewedPinKey = pin => reviewed && Object.hasOwn(reviewed.legacyBindings,pin.id) ? normHex8(reviewed.legacyBindings[pin.id]) : '';
  const liveActionPath = options.liveActionProgressPath ||
    path.join(options.configPath ? path.dirname(options.configPath) : __dirname, 'live-action-progress.json');
  function loadLiveActionStore() {
    try {
      if (!fs.existsSync(liveActionPath)) return {};
      const parsed = JSON.parse(fs.readFileSync(liveActionPath, 'utf8'));
      const record = value => value && typeof value === 'object' && !Array.isArray(value);
      if (!record(parsed) || Object.values(parsed).some(slot =>
          !record(slot) || Object.values(slot).some(item => !record(item)))) {
        throw new Error('Invalid live progress format');
      }
      return parsed;
    } catch (error) {
      console.error('[live] Cannot read progress. Original file preserved.', error.message);
      return null;
    }
  }
  function saveLiveActionStore(store) {
    try {
      const dir = path.dirname(liveActionPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(`${liveActionPath}.tmp`, JSON.stringify(store));
      fs.renameSync(`${liveActionPath}.tmp`, liveActionPath);
    } catch (error) {
      console.error('[live] Progress is only available in memory.', error.message);
    }
  }
  function persistLiveActionEntry(slotKey, entry) {
    const key = String(slotKey || 'default');
    const pinKey = String(entry?.pinId || entry?.hash || '').trim().toLowerCase();
    if (!pinKey) return;
    const store = loadLiveActionStore();
    if (!store) return;
    if (!Object.hasOwn(store,key) || typeof store[key] !== 'object') store[key] = {};
    store[key][pinKey] = {
      id: entry.pinId || entry.hash,
      pinId: entry.pinId || entry.hash,
      subcat: entry.subcat || '',
      name: entry.name || entry.pinId || pinKey,
      pos: entry.pos || null,
      ts: entry.ts || Date.now(),
    };
    saveLiveActionStore(store);
  }
  function restoreLiveActionSlot(slotKey) {
    const key = String(slotKey || 'default');
    const store = loadLiveActionStore();
    const saved = store?.[key];
    if (!saved || typeof saved !== 'object') return;
    let dirty = false;
    for (const [storedKey, rec] of Object.entries(saved)) {
      const pinKey = canonical(storedKey);
      if (!rec || typeof rec !== 'object' || progressByHash.has(pinKey)) continue;
      dirty = true;
      progressByHash.set(pinKey, {
        hash: pinKey,
        item_hash: pinKey,
        pinId: canonical(rec.pinId || rec.id || pinKey),
        subcat: rec.subcat || '',
        name: rec.name || rec.pinId || pinKey,
        item_name: rec.name || rec.pinId || pinKey,
        category: 'collectibles',
        itemType: 'live_action',
        source: 'live_action_pickup',
        collected: true,
        ts: rec.ts || Date.now(),
        ...(rec.pos ? { pos: rec.pos } : {}),
      });
    }
    if (dirty) invalidateOverlayPinsCache();
  }

  // Coordinates describe a site, never completion. Retain them across restarts
  // even when the dashboard was closed at pickup time.
  const observationPath = path.join(options.configPath ? path.dirname(options.configPath) : __dirname, 'pickup-locations.json');
  const observations = new Map();
  function observePickup(entry) {
    if (entry.category !== 'collectibles' || !/^[0-9a-f]{8}$/.test(entry.hash) ||
        (dataCatalog.ignoredHoops?.has(entry.hash) || isReviewedHash(entry.hash))) return;
    const point = pickupPoint(entry,entry);
    if (!point || (!observations.has(entry.hash) && observations.size >= 1508)) return;
    const reading = require('./collection_details.json').magazines;
    if (reading.items[entry.hash]?.inferred) {
      // An ambiguous first location must not block a later confirmed pickup.
      if (verifiedEntry(reading,entry.hash,point).inferred ||
          !verifiedEntry(reading,entry.hash,observations.get(entry.hash)).inferred) return;
      overlayCatalogCache = null;
    } else if (observations.has(entry.hash)) return;
    observations.set(entry.hash,point);
    return true;
  }
  if (fs.existsSync(observationPath)) {
    try {
      const saved = JSON.parse(fs.readFileSync(observationPath,'utf8'));
      for (const [hash,point] of Object.entries(saved)) {
        if (!Array.isArray(point)) continue;
        observePickup({hash,category:'collectibles',source:'collectible_pickup',pos:{x:point[0],y:point[1]}});
      }
    } catch (error) {
      console.warn('[collection] Cannot read pickup locations:', error.message);
    }
  }

  // WebSocket server (binds on options.bindHost || host so LAN companion devices can connect)
  const bindHost = options.bindHost || host;
  let wss = null;
  // A suspended phone may stop reading for minutes. Keep only the latest
  // position while the outstanding write drains. Progress is sent separately.
  const stalledTelemetry = new WeakSet();
  const maxClientQueue = 2 * 1024 * 1024;
  function sendPosition(client, packet, encoded) {
    if (stalledTelemetry.has(client)) return;
    if (!client.bufferedAmount) return client.send(encoded);
    stalledTelemetry.add(client);
    client.send(encoded, error => {
      stalledTelemetry.delete(client);
      if (error || client.readyState !== WebSocket.OPEN || !lastTelemetry || packet === lastTelemetry) return;
      sendPosition(client, lastTelemetry, JSON.stringify(lastTelemetry));
    });
  }

  function attachWssHandlers(wsServer) {
    wsServer.on('connection', (ws, req) => {
      const remoteIp = String(req?.socket?.remoteAddress || '').replace(/^::ffff:/, '');
      const isLocalWs = isLoopback(remoteIp);
      if (isLocalWs) localSockets.add(ws);
      if (isLocalWs && new URLSearchParams((req.url || '').split('?')[1]).get('role') === 'dashboard') {
        localDashboardSockets.add(ws);
        hadLocalDashboardClient = true;
        cancelExitOnWindowClose();
      }
      ws.on('close', () => {
        if (localDashboardSockets.delete(ws) && exitOnWindowClose && hadLocalDashboardClient && localDashboardSockets.size === 0) {
          scheduleExitOnWindowClose();
        }
      });
      ws.on('error', () => ws.terminate());
      ws.on('message', (data) => {
        let msg;
        try {
          msg = JSON.parse(data.toString('utf8'));
        } catch {
          return;
        }
        if (!msg || typeof msg !== 'object') return;

        if (ws.bufferedAmount >= maxClientQueue) return ws.terminate();
        if (msg.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
        } else if (msg.type === 'get_state') {
          ws.send(
            JSON.stringify({
              type: 'state_snapshot',
              calibration,
              telemetry: lastTelemetry,
              progress: clientProgress(),
              notificationConfig: notificationEngine.getConfig(),
              ts: Date.now(),
            })
          );
        }
      });
    });
  }
  function createWsServer(port) {
    const wsServer = new WebSocketServer({
      host: bindHost, port, maxPayload: 8192,
      verifyClient: ({req}) => trustedDashboard(req, httpServer.address()?.port, true),
    });
    attachWssHandlers(wsServer);
    return wsServer;
  }
  if (!autoWsPort) {
    wss = createWsServer(wsPort);
  }

  function broadcastSse(eventName, payload) {
    if (sseClients.size === 0) return;
    const chunk = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of sseClients) {
      try {
        if (client.writableLength >= maxClientQueue) {
          client.destroy();
          sseClients.delete(client);
          continue;
        }
        if (eventName==='overlay_config' && !isLoopback(client.socket?.remoteAddress)) {
          client.write('event: overlay_config\ndata: '+JSON.stringify({...payload,config:overlayConfig})+'\n\n');
        } else client.write(chunk);
      } catch {
        sseClients.delete(client);
      }
    }
  }

  function broadcast(payload) {
    // Native-only mode or a suspended companion may have no WS recipient.
    // Serialize only after finding a client that can consume this packet.
    let encoded;
    if (wss) {
      for (const client of wss.clients) {
        if (['overlay_manual_toggle','overlay_manual_context'].includes(payload.type) && !localSockets.has(client)) continue;
        if (client.readyState === WebSocket.OPEN) {
          try {
            if (client.bufferedAmount >= maxClientQueue) {
              client.terminate();
              continue;
            }
            if (payload.type === 'telemetry') {
              if (stalledTelemetry.has(client)) continue;
              sendPosition(client, payload, encoded ??= JSON.stringify(payload));
              continue;
            }
            client.send(payload.type==='overlay_config' && !localSockets.has(client)
              ? JSON.stringify({...payload,config:overlayConfig}) : (encoded ??= JSON.stringify(payload)));
          } catch {
            // ignore closing client
          }
        }
      }
    }
    if (payload && typeof payload.type === 'string') {
      if (
        payload.type === 'live_notification' ||
        payload.type === 'notification_config' ||
        payload.type === 'overlay_mode' ||
        payload.type === 'overlay_config' ||
        payload.type === 'overlay_blips_ack' ||
        payload.type === 'overlay_pins_delta' ||
        payload.type === 'waypoint_updated' ||
        payload.type === 'runtime_capabilities' ||
        payload.type === 'map_open'
      ) {
        broadcastSse(payload.type, payload);
      } else if (payload.type === 'progress_update') {
        if (!manual.gameSync) return;
        if (Object.keys(manual.current(saveWatcher.slotId)).length) {
          broadcastSse('overlay_pins_refresh', { ts: payload.ts || Date.now() });
        } else if (Array.isArray(payload.items) && payload.items.length > 0 && payload.items.length <= 10) {
          broadcastSse('overlay_pins_delta', {
            items: payload.items
              .map((it) => ({ id: it.pinId || it.hash || it.item_hash || '', found: it.collected !== false }))
              .filter((it) => it.id),
            ts: payload.ts || Date.now(),
          });
        } else {
          broadcastSse('overlay_pins_refresh', { ts: payload.ts || Date.now() });
        }
      } else if (payload.type === 'telemetry') {
        const now = Date.now();
        if (now - lastSseTelemetryAt >= 200) {
          lastSseTelemetryAt = now;
          broadcastSse('telemetry', {
            x: payload.x,
            y: payload.y,
            mapOpen: Boolean(payload.map_open),
            inVehicle: Boolean(payload.in_vehicle),
          });
        }
      }
    }
  }

  function recordProgressItems(rawItems, defaultSource = 'runtime_hook', meta = {}) {
    const itemsArray = Array.isArray(rawItems) ? rawItems : [rawItems];
    const addedOrUpdated = [];

    for (const raw of itemsArray) {
      if (!raw || typeof raw !== 'object' || raw.category === 'encounters' || raw.source === 'random_event') continue;
      const normalizedHash =
        (meta.parserEvidence===true && raw.category==='ordinaryRaces' && typeof raw.hash==='string' && isReviewedOrdinaryRaceKey(raw.hash)?raw.hash:null) ||
        (meta.parserEvidence===true && raw.category==='shootingRanges' && typeof raw.hash==='string' && isReviewedRangeKey(raw.hash)?raw.hash:null) ||
        (meta.parserEvidence===true&&raw.category==='droneTrials'&&typeof raw.hash==='string'&&/^drone-race-\d{3}$/.test(raw.hash)?raw.hash:null) ||
        dataCatalog.normalizeHash(raw.item_hash || raw.hash || raw.key_hash || raw.id) ||
        (typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().toLowerCase() : null);
      if (!normalizedHash || dataCatalog.ignoredHoops?.has(normalizedHash)) continue;
      if (isReviewedHash(normalizedHash) && meta.parserEvidence!==true && meta.localPlugin!==true) continue;
      if (!acceptsProgress(normalizedHash,raw,raw.source || defaultSource,meta.parserEvidence===true)) continue;
      if ((raw.category==='hoops' || raw.subcat==='hoops' || raw.itemType==='scored_hoop' ||
          [normalizedHash,raw.id,raw.pinId].some(v=>typeof v==='string'&&/^basketball-\d+$/i.test(v))) && !meta.verifiedScoredHoop) continue;

      const exactLiveActivity = meta.localPlugin===true && activityCategories.has(raw.category) &&
        isReviewedHash(normalizedHash) && (raw.source || defaultSource)==='runtime_hook';
      if (exactLiveActivity) {
        const boundary = activityBoundaries.get(normalizedHash);
        if (boundary && !activityAfter(raw.ts,boundary)) continue;
      }

      const resolved = dataCatalog.lookupHash(normalizedHash);
      // Pre-ownership plugin builds reported shop visibility as a pickup.
      if ((raw.category === 'weapons' || resolved?.type === 'weapon') &&
          (raw.source || defaultSource) === 'runtime_hook') continue;
      const existing = progressByHash.get(normalizedHash);
      if (existing?.source === 'collectible_pickup' && ['runtime_hook','save_parser'].includes(raw.source || defaultSource) &&
          raw.collected !== false) continue;

      const entry = {
        hash: normalizedHash,
        item_hash: /^[0-9a-f]{1,16}$/.test(normalizedHash) ? `0x${normalizedHash}` : normalizedHash,
        ...(raw.pinId ? { pinId: raw.pinId } : {}),
        ...(raw.subcat ? { subcat: raw.subcat } : {}),
        name: raw.item_name || raw.name || (resolved && resolved.name) || (existing && existing.name) || normalizedHash,
        item_name: raw.item_name || raw.name || (resolved && resolved.name) || (existing && existing.name) || normalizedHash,
        category: raw.category || (resolved && resolved.category) || (existing && existing.category) || 'collectibles',
        itemType: raw.itemType || raw.item_type || (resolved && resolved.type) || (existing && existing.itemType) || 'unknown',
        source: raw.source || defaultSource,
        collected: raw.collected !== false,
        ts: raw.ts || Date.now(),
        ...(raw.pos ? { pos: raw.pos } : {}),
        ...(raw.map_pos ? { map_pos: raw.map_pos } : {}),
        ...(raw.saveLabel ? { saveLabel: raw.saveLabel } : {}),
      };

      const isNew = !existing;
      if (exactLiveActivity) activityLive.set(normalizedHash,{entry,wall:raw.ts,tick:performance.now()});
      progressByHash.set(normalizedHash, entry);
      if (isNew || existing.collected !== entry.collected || existing.category !== entry.category || raw.forceBroadcast || entry.source === 'collectible_pickup') {
        addedOrUpdated.push(entry);
      }
    }

    if (addedOrUpdated.length > 0) invalidateOverlayPinsCache();
    if (addedOrUpdated.length > 0 && defaultSource !== 'save_parser') {
      if (meta.localPlugin) {
        let changed = false;
        for (const entry of addedOrUpdated) if (entry.collected && observePickup(entry)) changed = true;
        if (changed) {
          try {
            fs.writeFileSync(observationPath+'.tmp',JSON.stringify(Object.fromEntries(observations)));
            fs.renameSync(observationPath+'.tmp',observationPath);
          } catch (error) {
            console.warn('[collection] Cannot persist pickup locations:',error.message);
          }
        }
      }
      getOverlayPinsCatalog();
      const event = {
        type: 'progress_update',
        reviewedChanges: reviewed.updates(progressByHash,addedOrUpdated),
        source: defaultSource,
        items: addedOrUpdated,
        // Convenience top-level fields matching unified Master Spec + legacy listeners
        ...(addedOrUpdated.length === 1
          ? {
              hash: addedOrUpdated[0].hash,
              item_hash: addedOrUpdated[0].item_hash,
              ...(addedOrUpdated[0].pinId ? { pinId: addedOrUpdated[0].pinId } : {}),
              ...(addedOrUpdated[0].subcat ? { subcat: addedOrUpdated[0].subcat } : {}),
              name: addedOrUpdated[0].name,
              item_name: addedOrUpdated[0].item_name,
              category: addedOrUpdated[0].category,
              itemType: addedOrUpdated[0].itemType,
              collected: addedOrUpdated[0].collected,
              ...(addedOrUpdated[0].pos ? { pos: addedOrUpdated[0].pos } : {}),
            }
          : {}),
        totalTracked: progressByHash.size,
        ...(meta.saveLabel ? { saveLabel: meta.saveLabel } : {}),
        ...(meta.header ? { header: meta.header } : {}),
        ts: Date.now(),
      };
      broadcast(event);
      if (!meta.silentNotification) {
        const notifEvents = notificationEngine.evaluateNewItems(addedOrUpdated.filter(entry=>entry.collected), { source: defaultSource });
        for (const nev of notifEvents) broadcast(nev);
      }
      if (overlayMode === 'native' && overlayConfig.minimapBlips === true) {
        void syncNativeInGameBlips(true);
      }
      return event;
    }
    return null;
  }

  function sendCommandToPlugin(payload) {
    if (!runtimeCaps.allowsCommand(payload?.cmd)) return Promise.resolve(false);
    return new Promise((resolve) => {
      if (!commandUdpPort || commandUdpPort <= 0) {
        resolve(false);
        return;
      }
      const sock = dgram.createSocket('udp4');
      const buf = Buffer.from(JSON.stringify(payload), 'utf8');
      sock.send(buf, commandUdpPort, '127.0.0.1', (err) => {
        sock.close();
        resolve(!err);
      });
    });
  }

  function classifyOverlayKind(cat) {
    if (cat === 'standouts') return 1;
    if (cat === 'unique-weapons') return 2;
    if (cat.startsWith('cardset:') || OVERLAY_COLLECTIBLE_SUBCATS.has(cat)) return 0;
    return 3;
  }

  function matchesOverlayPreset(cat, preset) {
    if (preset === 'off') return false;
    if (preset === 'all') return true;
    if (preset === 'standouts') return cat === 'standouts';
    if (preset === 'weapons') return cat === 'unique-weapons';
    if (
      preset === 'flamingos' ||
      preset === 'street-art' ||
      preset === 'watches' ||
      preset === 'doubloons' ||
      preset === 'meteorites' ||
      preset === 'yellow-loot-boxes'
    ) {
      return cat === preset;
    }
    if (preset === 'collectibles') {
      return cat.startsWith('cardset:') || OVERLAY_COLLECTIBLE_SUBCATS.has(cat);
    }
    if (preset === '100only') {
      return (
        cat.startsWith('cardset:') ||
        cat === 'standouts' ||
        cat === 'unique-weapons' ||
        cat === 'flamingos' ||
        cat === 'watches' ||
        cat === 'kenton' ||
        cat === 'treasures' ||
        cat === 'underwater' ||
        cat === 'landmarks' ||
        cat === 'sculptures' ||
        cat === 'curiosities' ||
        cat === 'billboards' ||
        cat === 'no-flusher' ||
        cat === 'book-swaps' ||
        cat === 'reading' ||
        cat === 'playlists' ||
        cat === 'style-magazines' ||
        cat === 'wyman' ||
        cat === 'stunt-jumps' ||
        cat === 'under-bridges' ||
        cat === 'knife-flights' ||
        cat === 'operations' ||
        cat === 'side-missions'
      );
    }
    return true;
  }

  function matchesOverlayFilters(cat, preset, activeSet) {
    if (preset === 'off') return false;
    if (activeSet) {
      if (activeSet.has(cat)) return true;
      if (cat.startsWith('cardset:') && activeSet.has('cards')) return true;
      if (cat === 'treasures' && activeSet.has('kenton')) return true;
      if (cat === 'unique-weapons' && activeSet.has('weapons')) return true;
      if (cat === 'tattoo-magazines' && activeSet.has('style-magazines')) return true;
      if (cat === 'gang-operations' && activeSet.has('gangs')) return true;
      return false;
    }
    return matchesOverlayPreset(cat, preset);
  }

  function buildOverlayPinsList({
    isFull = false,
    preset = overlayConfig.preset,
    hideFound = overlayConfig.hideFound,
    syncFilters = overlayConfig.syncFilters,
    activeCategories = overlayConfig.activeCategories,
  } = {}) {
    const extProg = saveWatcher.lastExtendedProgress || null;
    const extCollectedByDomain = new Map();
    const extCollectedIds = new Set();
    if (extProg && typeof extProg === 'object') {
      for (const domain of ['weapons','standouts','animals']) {
        const arr = extProg[domain];
        if (!Array.isArray(arr)) continue;
        extCollectedByDomain.set(domain,new Set(arr.map(id=>dataCatalog.normalizeHash(id)).filter(Boolean)));
      }
      if (Array.isArray(extProg.matchedClothingPins)) {
        for (const pid of extProg.matchedClothingPins) extCollectedIds.add(String(pid).toLowerCase());
      }
    }
    const muralsDone = Boolean(extProg?.murals1010Completed);

    const corrections = manual.current(saveWatcher.slotId);
    const eventStatuses = manual.currentEncounters(saveWatcher.slotId);
    const pinsList = getOverlayPinsCatalog();
    const reviewedFound = new Set(reviewed.snapshot(progressByHash,scoredHoops).found);
    const out = [];
    const activeSet = !isFull && syncFilters && Array.isArray(activeCategories) ? new Set(activeCategories) : null;
    for (const m of pinsList) {
      const cat = String(m.c || '').toLowerCase();
      if (!isFull && !matchesOverlayFilters(activeSet && m.filterKey ? m.filterKey : cat, preset, activeSet)) continue;
      const gh = normHex8(m.gh || '');
      const mh = normHex8(m.id || '');
      const rawIdLower = m.id ? String(m.id).trim().toLowerCase() : '';
      // A family count, cooldown, proximity, generic item hash or attempted event
      // does not prove a specific encounter was discovered or completed.
      const encounterGroup = cat === 'encounters' ? encounterGroups.byPin.get(m.id) : null;
      const encounterStatus = cat === 'encounters'
        ? encounterGroups.effectiveStatus(m.id,corrections,eventStatuses,encounterAutoStates,manual.gameSync) : null;
      const domain=pinProgressDomain(m);
      const logical=gh && progressByHash.get(gh);
      // Exact physical actions have an internal provenance and matched pin
      // identity; arbitrary game hashes cannot resolve a map ID namespace.
      const physical = [rawIdLower,mh].some(id=>{
        const rec=progressByHash.get(id);
        return ALLOWED_LIVE_ACTION_SUBCATS.has(cat) && rec?.collected &&
          rec.pinId===m.id && rec.category==='collectibles' &&
          (!rec.subcat || rec.subcat===cat) &&
          ((rec.source==='live_action_pickup'&&rec.itemType==='live_action') ||
           (rec.source==='save_parser'&&rec.itemType==='saved_container'));
      });
      const typedLogical = domain && domain!=='standouts' && logical?.collected &&
        !logical.pinId && logical.category===domain &&
        (domain!=='weapons' || ['weapon_owned','save_parser'].includes(logical.source));
      const found = encounterStatus !== null ? encounterStatus === 2 : corrections[pinKey(m)] ?? corrections[mh] ?? corrections[oldReviewedPinKey(m)] ?? (manual.gameSync &&
        (Object.hasOwn(reviewed.bindings,m.id) ? reviewedFound.has(m.id) : Boolean(
        (gh && domain && (typedLogical || extCollectedByDomain.get(domain)?.has(gh))) ||
        physical ||
        (cat==='clothing-pickups' && extCollectedIds.has(rawIdLower)) ||
        (muralsDone && cat === 'murals')
      )));
      if (!isFull && hideFound && found) continue;
      if (isFull) {
        out.push({
          id: m.id,
          name: m.name || m.id,
          wx: m.wx,
          wy: m.wy,
          wz: Number.isFinite(m.wz) ? m.wz : 12,
          gpsZ: m.gpsZ,
          c: cat,
          ...(m.filterKey ? {filterKey:m.filterKey} : {}),
          ...(m.missionOnly === true ? {missionOnly:true,mission:m.mission} : {}),
          ic: classifyOverlayIconKey(cat),
          catId: cat,
          gameHash: m.gh || '',
          f: found ? 1 : 0,
          ...(encounterStatus !== null ? {encounterStatus} : {}),
          ...(encounterGroup ? {encounterGroupId:encounterGroup.id,encounterGroupName:encounterGroup.name,
            encounterGroupSize:encounterGroup.pins.length} : {}),
        });
      } else {
        out.push({
          x: Math.round(m.wx),
          y: Math.round(m.wy),
          c: cat,
          f: found ? 1 : 0,
        });
      }
    }
    return out;
  }

  async function syncNativeInGameBlips(force = false) {
    if (!runtimeCaps.allows(CAP.BLIPS)) return;
    if (overlayMode !== 'native' || overlayConfig.preset === 'off' || overlayConfig.minimapBlips !== true) {
      if (force || lastNativeBlipSyncKey !== '' || nativeBlipsActive > 0) {
        lastNativeBlipSyncKey = '';
        lastNativeBlipSyncPos = null;
        nativeBlipsActive = 0;
        await sendCommandToPlugin({ cmd: 'clear_overlay_blips' });
      }
      return;
    }

    const px = lastTelemetry && Number.isFinite(lastTelemetry.x) ? lastTelemetry.x : -300;
    const py = lastTelemetry && Number.isFinite(lastTelemetry.y) ? lastTelemetry.y : -200;
    const limit = Math.max(10, Math.min(120, Number(overlayConfig.maxBlips) || 40));
    const scale = Math.max(0.65, Math.min(1.5, Number(overlayConfig.pinSize) || 1.0));

    // Only uncollected pins go onto the minimap; deduplicate rounded XY before capping
    const rawCandidates = buildOverlayPinsList({
      isFull: false,
      preset: overlayConfig.preset,
      hideFound: true,
      syncFilters: overlayConfig.syncFilters,
      activeCategories: overlayConfig.activeCategories,
    });
    const dedupMap = new Map();
    const isBulkCrate = (c) => c === 'yellow-loot-boxes' || c === 'scoops' || c === 'hidden-packages';
    const prioritizeCore = overlayConfig.preset === 'collectibles' && !overlayConfig.syncFilters;
    for (const p of rawCandidates) {
      const xyKey = `${p.x},${p.y}`;
      const existing = dedupMap.get(xyKey);
      if (!existing || (isBulkCrate(existing.c) && !isBulkCrate(p.c))) {
        dedupMap.set(xyKey, p);
      }
    }
    const candidates = Array.from(dedupMap.values());
    for (const p of candidates) {
      p.distance = Math.hypot(p.x - px, p.y - py) + (prioritizeCore && isBulkCrate(p.c) ? 8000 : 0);
    }
    candidates.sort((a,b) => a.distance - b.distance);

    const blips = candidates.slice(0, limit).map((p) => [p.x, p.y, classifyOverlayKind(p.c)]);
    const key = `${scale.toFixed(2)}:${blips.map((b) => `${b[0]},${b[1]},${b[2]}`).join(';')}`;
    // The movement threshold measures distance since the last calculation,
    // even when the nearest pins have not changed and no packet is needed.
    lastNativeBlipSyncPos = { x: px, y: py };
    if (!force && key === lastNativeBlipSyncKey) return;
    lastNativeBlipSyncKey = key;
    await sendCommandToPlugin({
      cmd: 'set_overlay_blips',
      scale: Number(scale.toFixed(2)),
      blips,
    });
  }

  function loadExtendedCatalog() {
    if (extendedCatalogCache) return Promise.resolve(extendedCatalogCache);
    const bridgeScript = path.resolve(__dirname, 'save_parser_bridge.py');
    const catalogFile = path.join(__dirname, 'extended_catalog.json');
    if (fs.existsSync(catalogFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));
        if (parsed.ok && ['animals', 'sideMissions', 'story', 'trophies', 'standouts', 'extraCollectibles'].every(k => parsed[k]?.length)) {
          extendedCatalogCache = parsed;
          invalidateOverlayPinsCache();
          return Promise.resolve(parsed);
        }
      } catch {
        console.warn('[catalog] Cannot read bundled catalog, rebuilding from Save Garage.');
      }
    }
    const pythonExe = options.pythonExe || defaultPython;
    return new Promise((resolve) => {
      execFile(pythonExe, [bridgeScript, '--catalog-meta'], { timeout: 15000, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
        if (err) {
          resolve({ ok: false, error: err.message, regions: [], challenges: { categories: [], known: [], of: 80 }, trophies: [], animals: [], sideMissions: [] });
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim());
          if (parsed && parsed.ok) {
            extendedCatalogCache = parsed;
            invalidateOverlayPinsCache();
          }
          resolve(parsed);
        } catch (parseErr) {
          resolve({ ok: false, error: parseErr.message, regions: [], challenges: { categories: [], known: [], of: 80 }, trophies: [], animals: [], sideMissions: [] });
        }
      });
    });
  }

  function getProgressSnapshot() {
    getOverlayPinsCatalog();
    const items = Array.from(progressByHash.values());
    const byCategory = {};
    const bySource = {};
    for (const item of items) {
      byCategory[item.category] = (byCategory[item.category] || 0) + 1;
      bySource[item.source] = (bySource[item.source] || 0) + 1;
    }
    return {
      appVersion: APP_VERSION,
      reviewedCompletion: reviewed.snapshot(progressByHash,scoredHoops),
      encounterGroups:encounterGroups.publicGroups,
      encounterGroupStates:encounterAutoStates,
      slotId: saveWatcher.slotId,
      mapChanges,
      totalTracked: items.length,
      byCategory,
      bySource,
      items,
      lastTelemetry,
      lastTelemetryAt,
      lastGamePacket,
      gameConnection:gameConnection(),
      runtimeCapabilities: runtimeCaps.snapshot(),
      activeWaypoint,
      gangDetails: getMergedGangDetails(),
      checklist: getMergedChecklist(),
      exploredRegions: getMergedExploredRegions(),
      extendedProgress: saveWatcher.lastExtendedProgress || null,
      saveWatcher: saveWatcher.getStatus(),
      pluginSync: pluginSyncState,
      notificationConfig: notificationEngine.getConfig(),
    };
  }

  function runAutoPluginSync(notify = true) {
    if (!enableAutoPluginSync) return pluginSyncState;
    let res;
    try {
      res = autoSyncInstalledPlugin({
        configPath: options.configPath,
        repoRoot: options.rootDir || ROOT_DIR,
      });
    } catch (err) {
      res = { status: 'error', updatedFiles: [], lockedFiles: [], error: err?.message || String(err), ts: Date.now() };
    }
    const prevKey = `${pluginSyncState.status}:${(pluginSyncState.updatedFiles || []).join(',')}`;
    const nextKey = `${res.status}:${(res.updatedFiles || []).join(',')}`;
    pluginSyncState = res;

    if (res.status === 'locked' && !pluginSyncRetryTimer) {
      pluginSyncRetryTimer = setInterval(() => runAutoPluginSync(true), 15000);
      if (typeof pluginSyncRetryTimer.unref === 'function') pluginSyncRetryTimer.unref();
    } else if (res.status !== 'locked' && pluginSyncRetryTimer) {
      clearInterval(pluginSyncRetryTimer);
      pluginSyncRetryTimer = null;
    }

    if (notify && nextKey !== prevKey && (res.status === 'updated' || res.status === 'locked')) {
      broadcast({ type: 'plugin_sync', ...res,
        lockedFiles: res.lockedFiles.map(({file, code}) => ({file, code})) });
    }
    return res;
  }

  function clientProgress() {
    const {saveWatcher: watcher, pluginSync, ...progress} = getProgressSnapshot();
    return progress;
  }

  // UDP Receiver for telemetry & progress_update datagrams from game plugin (1 MB SO_RCVBUF)
  const udpSocket = dgram.createSocket({ type: 'udp4', recvBufferSize: 1024 * 1024 });

  // The plugin stamps progress with now_epoch_ms(), not the scan cadence clock.
  // Fence delayed packets only after a handover. Initial pending pickups belong
  // to the first detected slot. Legacy packets without a timestamp remain usable.
  let progressBoundary = null;
  const progressTypes = new Set(['progress_update','live_action_pickup','gang_slot_update','region_update','checklist_update','hoop_score_update']);
  // The ASI serializes telemetry and progress on one locked UDP sender.
  // Freeze its high-water mark only on handover. Later packets within the
  // same slot may arrive out of order and still describe different pickups.
  const senderStreams = new Map();
  const retiredSenders = new Set();
  let installationBoundary = null;
  function resetInstallation(runtimeMode) {
    // A sender ID belongs to one plugin lifetime. A packet from the previous
    // runner can arrive after the wizard has already switched to a new one.
    for (const id of senderStreams.keys()) retiredSenders.add(id);
    while (retiredSenders.size>64) retiredSenders.delete(retiredSenders.keys().next().value);
    senderStreams.clear();
    installationBoundary={wall:Date.now(),tick:performance.now()};
    runtimeCaps.selectPosition(runtimeMode==='position',true);
    lastTelemetry=null;
    lastTelemetryAt=lastGamePacket=telemetryCount=0;
    if (activeWaypoint) forgetWaypoint('installation_changed');
    gameMapOpen=false;
    nativeBlipsActive=lastNativeTelemetryRecoverAt=0;
    lastNativeBlipSyncKey='';
    lastNativeBlipSyncPos=null;
    if (!runtimeCaps.allows(CAP.MAP) && overlayMode==='native') {
      overlayMode='companion';
      broadcast({type:'overlay_mode',mode:overlayMode,ts:Date.now()});
    }
    broadcast({type:'map_open',mapOpen:false,ts:Date.now()});
    broadcast({type:'runtime_capabilities',capabilities:runtimeCaps.snapshot(),resetTelemetry:true,ts:Date.now()});
  }
  function currentSenderPacket(msg, address) {
    const utc=Number.isFinite(msg.ts) && msg.ts>=1e12;
    if (msg.type==='telemetry' && utc && !freshStamp(msg.ts,Date.now())) return false;
    if (installationBoundary && utc && !afterBoundary(msg.ts,installationBoundary)) return false;
    if (!Object.hasOwn(msg,'sender_id') && !Object.hasOwn(msg,'sender_seq')) return true;
    const {sender_id:id, sender_seq:seq} = msg;
    if (address !== '127.0.0.1' || typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id) ||
        retiredSenders.has(id) || !Number.isSafeInteger(seq) || seq < 1 || !freshStamp(msg.ts,Date.now())) return false;
    const stream = senderStreams.get(id) || {highest:0, cutoff:0};
    if (seq <= stream.cutoff) return false;
    if (msg.type==='telemetry') return seq>(stream.positionSeq || 0) && msg.ts>=(stream.positionTs || 0);
    rememberSender(id,seq);
    return true;
  }
  function rememberSender(id,seq,positionTs) {
    if (!id) return;
    const stream = senderStreams.get(id) || {highest:0, cutoff:0};
    if (positionTs) {
      stream.positionSeq=seq;
      stream.positionTs=positionTs;
    }
    stream.highest = Math.max(stream.highest,seq);
    senderStreams.delete(id);
    senderStreams.set(id,stream);
    if (senderStreams.size > 16) senderStreams.delete(senderStreams.keys().next().value);
  }
  function currentProgressEvent(event) {
    if ('slotId' in event && event.slotId !== saveWatcher.slotId) return false;
    if (!progressBoundary || !('ts' in event)) return true;
    if (!Number.isFinite(event.ts) || event.ts < 0) return false;
    // VISE reports uptime_ms (or os.clock), which cannot be ordered against UTC.
    if (event.ts < 1e12) return true;
    return afterBoundary(event.ts, progressBoundary);
  }
  function afterBoundary(ts, boundary) {
    const now = Date.now();
    if (now >= boundary.wall) return ts >= boundary.wall;
    // The local system clock moved backwards. Bound packet age by the time
    // actually elapsed in this slot, without accepting the old clock's future.
    const elapsed = Math.ceil(performance.now() - boundary.tick);
    return ts <= now && now - ts <= elapsed;
  }

  // At the plugin wire boundary, an omitted progress flag is a legacy positive
  // report; an explicitly malformed flag is not evidence of acquisition.
  const optionalWireText = (v) => v == null || typeof v === 'string';
  const safeWireKey = (v) => optionalWireText(v) &&
    (v == null || !Object.prototype.hasOwnProperty.call(Object.prototype, v));
  const optionalWireHash = (v) => v == null || typeof v === 'string' ||
    (Number.isSafeInteger(v) && v >= -2147483648 && v <= 4294967295);
  const wireProgressSources = new Set(['runtime_hook','collectible_pickup','weapon_owned']);
  // The shipped scanner reports inventory count or HAS_PED_GOT_WEAPON.
  // Older ownership reports omitted the native or sent an empty string.
  function validWeaponNative(value) {
    return value === undefined || value === '' ||
      (typeof value === 'string' && /^(?:0x)?(?:0368842118780fa2|770bd74372134fd0)$/i.test(value));
  }
  function validWireProgressItem(item, defaultSource, batchNative) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    if ('collected' in item && typeof item.collected !== 'boolean') return null;
    if (!safeWireKey(item.category) || !safeWireKey(item.source) || 'pinId' in item) return null;
    if (!['item_name','name','subcat','itemType','item_type','saveLabel']
      .every(k => optionalWireText(item[k]))) return null;
    const source=item.source || defaultSource;
    if (!wireProgressSources.has(source)) return null;
    if (source === 'weapon_owned' && !validWeaponNative(
      Object.hasOwn(item, 'native_id') ? item.native_id : batchNative)) return null;
    const keys=['item_hash','hash','key_hash','id'].filter(k=>Object.hasOwn(item,k));
    if(!keys.length || keys.some(k=>item[k]==null || !optionalWireHash(item[k]))) return null;
    const hashes=keys.map(k=>dataCatalog.normalizeHash(item[k]));
    const hash=hashes[0];
    if(!hash || /^0+$/.test(hash) || hashes.some(h=>h!==hash))return null;
    const category=({collectible:'collectibles',vehicle:'vehicles',gang_operation:'gang_operations',robbery_location:'robberies'})[item.category]
      || item.category || (source==='weapon_owned'?'weapons':'collectibles');
    if ((source==='weapon_owned'&&category!=='weapons') ||
        (source==='collectible_pickup'&&category!=='collectibles') ||
        category==='standouts' || category==='encounters' ||
        ['saved_container','scored_hoop','live_action'].includes(item.itemType || item.item_type))return null;
    getOverlayPinsCatalog();
    const domains=wirePinDomains.get(hash);
    if(wirePhysicalHashes.has(hash) || wireStandoutHashes.has(hash) || (domains && !domains.has(category)))return null;
    // Use the canonical value, not truthy alias selection, downstream.
    return {...item,item_hash:hash,category,source};
  }

  udpSocket.on('message', (buf, sender) => {
    let msg;
    try {
      msg = JSON.parse(buf.toString('utf8'));
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    if (progressTypes.has(msg.type) && !currentProgressEvent(msg)) return;
    if ((msg.type === 'telemetry' || progressTypes.has(msg.type)) &&
        !currentSenderPacket(msg,sender.address)) return;
    const senderId=msg.sender_id, senderSeq=msg.sender_seq;
    if (progressTypes.has(msg.type) && !runtimeCaps.allowsProgress(senderId,sender.address)) return;
    // Keep transport metadata local to the receiving socket.
    delete msg.sender_id;
    delete msg.sender_seq;

    if (msg.type === 'telemetry') {
      // Keep the last confirmed sample during loading/native query failure.
      // Choose a complete finite coordinate pair, never mix different samples.
      const hasXY = Number.isFinite(msg.x) && Number.isFinite(msg.y);
      const hasNestedXY = Number.isFinite(msg.pos?.x) && Number.isFinite(msg.pos?.y);
      if (!hasXY && !hasNestedXY) return;
      const decision = runtimeCaps.observe(msg,senderId,senderSeq,sender.address);
      if (decision.changed) {
        const capabilities=runtimeCaps.snapshot();
        if (!runtimeCaps.allows(CAP.GPS) && activeWaypoint) forgetWaypoint('runtime_unsupported');
        if (!runtimeCaps.allows(CAP.BLIPS)) {
          nativeBlipsActive=0;
          lastNativeBlipSyncKey='';
          lastNativeBlipSyncPos=null;
        }
        if (!runtimeCaps.allows(CAP.MAP) && overlayMode==='native') {
          // Effective session mode only; do not overwrite the user's saved preference.
          overlayMode='companion';
          broadcast({type:'overlay_mode',mode:overlayMode,ts:Date.now()});
        }
        broadcast({type:'runtime_capabilities',capabilities,ts:Date.now()});
      }
      if (!decision.valid) return;
      // Rejected or malformed coordinates must never advance a stream.
      rememberSender(senderId,senderSeq,msg.ts);
      const x = hasXY ? msg.x : msg.pos.x;
      const y = hasXY ? msg.y : msg.pos.y;
      // Accept nested Z for the same top-level sample (legacy encoding), but
      // never combine altitude from conflicting coordinates.
      const nestedAgrees = (!Number.isFinite(msg.pos?.x) || msg.pos.x === x) &&
        (!Number.isFinite(msg.pos?.y) || msg.pos.y === y);
      const measuredZ = hasXY
        ? (Number.isFinite(msg.z) ? msg.z : nestedAgrees ? msg.pos?.z : undefined)
        : msg.pos.z;
      const hasElevation = Number.isFinite(measuredZ);
      const z = hasElevation ? measuredZ : 0;

      const headingRad =
        Number.isFinite(msg.heading_rad)
          ? msg.heading_rad
          : Number.isFinite(msg.heading)
            ? msg.heading * (Math.PI / 180)
            : 0;

      const nextMapOpen = runtimeCaps.allows(CAP.MAP) && (typeof msg.map_open === 'boolean' ? msg.map_open : ('map_open' in msg ? gameMapOpen : false));
      const mapOpenChanged = nextMapOpen !== gameMapOpen;
      gameMapOpen = nextMapOpen;

      const enriched = {
        ...msg,
        type: 'telemetry',
        x,
        y,
        z,
        hasElevation,
        pos: { x: x !== null ? x : 0, y: y !== null ? y : 0, z },
        heading_rad: headingRad,
        in_vehicle: msg.in_vehicle === true,
        map_open: nextMapOpen,
        zone_hash: msg.zone_hash || '0x00000000',
        ts: Number.isFinite(msg.ts) && msg.ts > 0 ? msg.ts : Date.now(),
      };

      if (x !== null && y !== null && calibration && calibration.calibrated) {
        const mapPos = gameToMap(calibration, x, y);
        if (mapPos) {
          enriched.map_pos = mapPos;
        }
      }

      lastTelemetryAt = Date.now();
      if (msg.source !== 'mock_player') {
        lastGamePacket = Number.isFinite(msg.ts) && msg.ts>=1e12 ? Math.min(lastTelemetryAt,msg.ts) : lastTelemetryAt;
      }
      enriched.lastGamePacket=lastGamePacket;
      lastTelemetry = enriched;
      telemetryCount += 1;
      broadcast(enriched);
      if (mapOpenChanged) {
        broadcast({ type: 'map_open', mapOpen: gameMapOpen, ts: Date.now() });
      }
      if (overlayMode === 'native' && overlayConfig.minimapBlips !== false && overlayConfig.preset !== 'off' && Number.isFinite(x) && Number.isFinite(y)) {
        const nowMs = Date.now();
        const needsRecover = nativeBlipsActive === 0 && (nowMs - lastNativeTelemetryRecoverAt) >= 3000;
        if (!lastNativeBlipSyncPos || needsRecover || Math.hypot(x - lastNativeBlipSyncPos.x, y - lastNativeBlipSyncPos.y) >= 150) {
          if (needsRecover) lastNativeTelemetryRecoverAt = nowMs;
          void syncNativeInGameBlips(needsRecover);
        }
      }
      if (activeWaypoint && msg.source !== 'mock_player' && Number.isFinite(x) && Number.isFinite(y) &&
          Math.hypot(activeWaypoint.x - x, activeWaypoint.y - y,
            activeWaypoint.hasElevation && hasElevation ? activeWaypoint.z - z : 0) <= arrivalRadiusMeters) {
        const target = activeWaypoint;
        forgetWaypoint('arrival');
        void sendCommandToPlugin({ cmd: 'clear_waypoint', x: target.x, y: target.y });
      }
    } else if (msg.type === 'waypoint_removed') {
      if (!runtimeCaps.allows(CAP.GPS)) return;
      if (activeWaypoint && Number.isFinite(msg.x) && Number.isFinite(msg.y) &&
          Math.hypot(activeWaypoint.x - msg.x, activeWaypoint.y - msg.y) <= 1) {
        forgetWaypoint();
      }
    } else if (msg.type === 'progress_update') {
      if (!safeWireKey(msg.source) || !safeWireKey(msg.category) ||
          ('items' in msg && !Array.isArray(msg.items))) return;
      const source = msg.source || 'runtime_hook';
      if (!wireProgressSources.has(source) || msg.category === 'encounters') {
        // Proximity-based encounter auto-marking disabled per user request
        return;
      }
      const items = (Array.isArray(msg.items) ? msg.items : [msg])
        .map(item => validWireProgressItem(item, source, msg.native_id))
        .filter(item => item && currentProgressEvent(item));
      if (!items.length) return;
      recordProgressItems(items, source, {
        localPlugin: sender.address === '127.0.0.1'
      });
    } else if (msg.type === 'hoop_score_update') {
      // Owner-qualified STAT_ID_GET_BOOL only. Never accept a raw collected or visit packet.
      if (sender.address !== '127.0.0.1' || !Number.isSafeInteger(msg.ts) || msg.ts < 1e12 || !currentProgressEvent(msg)) return;
      const n = hoopScoreIndex(msg);
      if (n === undefined || msg.ts > Date.now()+5000 || (hoopBoundary && !afterBoundary(msg.ts, hoopBoundary))) return;
      const previous = liveHoops.get(n);
      if (previous && !afterBoundary(msg.ts, previous)) return;
      // Remember even a repeated state: a delayed opposite value is older.
      liveHoops.set(n,{wall:msg.ts,tick:performance.now(),scored:msg.scored});
      if (scoredHoops.has(n) === msg.scored) return;
      if (msg.scored) scoredHoops.add(n); else scoredHoops.delete(n);
      restoreScoredHoops();
      invalidateOverlayPinsCache();
      broadcastSse('progress_update',{ts:Date.now()});
      broadcast({type:'state_snapshot',progress:clientProgress()});
      if (overlayMode === 'native') void syncNativeInGameBlips(false);
    } else if (msg.type === 'gang_slot_update') {
      if (typeof msg.taken !== 'boolean' ||
          !['owner_hash','owner','slot','item_hash'].every(k => optionalWireHash(msg[k]))) return;
      const ownerHash = normHex8(msg.owner_hash || msg.owner);
      const slotHash = normHex8(msg.slot);
      const itemHash = normHex8(msg.item_hash);
      if (!ownerHash || !slotHash) return;
      const itemLabel = (itemHash && GANG_ITEM_LABELS[itemHash]) || (itemHash && itemHash !== '00000000' ? `0x${itemHash}` : 'Valuable');
      if (!liveGangDetails[ownerHash]) {
        liveGangDetails[ownerHash] = { id: ownerHash, discovered: true, cleared: false, items: [] };
      }
      const list = liveGangDetails[ownerHash].items;
      const idx = list.findIndex((x) => normHex8(x.slot) === slotHash);
      const nextSlot = { slot: slotHash, item: itemLabel, taken: Boolean(msg.taken) };
      if (idx >= 0) list[idx] = nextSlot;
      else list.push(nextSlot);
      broadcast({ type: 'gang_details', gangDetails: getMergedGangDetails(), ts: Date.now() });
    } else if (msg.type === 'checklist_update' && msg.counts && typeof msg.counts === 'object' && !Array.isArray(msg.counts)) {
      if (sender.address !== '127.0.0.1') return;
      let changed = false;
      const timed = Number.isSafeInteger(msg.ts) && msg.ts >= 1e12;
      if (Object.hasOwn(msg,'ts') && (!Number.isSafeInteger(msg.ts)||msg.ts<0||(timed&&msg.ts>Date.now()+5000))) return;
      for (const [k, num] of Object.entries(msg.counts)) {
        if (k === 'hoops' || blockedLiveChallengeKeys.has(k) || !safeWireKey(k) || !validChecklistCount(k,num)) continue;
        if (checklistNativeKeys.has(k)) {
          const saveAt=checklistSavedBoundary[k], nativeAt=checklistNativeTime[k];
          // Legacy untimed packets remain usable before a fresh exact save.
          // Afterwards they cannot prove that the value is newer than that save.
          if (saveAt!==undefined && (!timed || msg.ts<saveAt)) continue;
          if (nativeAt!==undefined && (!timed || msg.ts<nativeAt)) continue;
          if (timed) checklistNativeTime[k]=msg.ts;
          if (liveChecklistCounts[k]!==num) {liveChecklistCounts[k]=num;changed=true;}
        } else if ((liveChecklistCounts[k] ?? -1) < num) {
          liveChecklistCounts[k] = num;
          changed = true;
        }
      }
      if (changed) {
        broadcast({ type: 'checklist_update', checklist: getMergedChecklist(), ts: Date.now() });
      }
    } else if (msg.type === 'region_update' && typeof msg.slug === 'string' && optionalWireText(msg.name)) {
      const slug = msg.slug.trim().toLowerCase();
      if (slug && !liveExploredRegionsMap.has(slug)) {
        liveExploredRegionsMap.set(slug, { slug, name: msg.name || slug });
        broadcast({ type: 'regions_update', exploredRegions: getMergedExploredRegions(), ts: Date.now() });
      }
    } else if (msg.type === 'waypoint_ack') {
      if (!runtimeCaps.allows(CAP.GPS)) return;
      if (!['set','clear'].includes(msg.action) || typeof msg.ok !== 'boolean' ||
          ('waypoint_active' in msg && typeof msg.waypoint_active !== 'boolean')) return;
      if (msg.action === 'set') {
        // ASI echoes requested coordinates rounded to two decimals. Legacy replies omit them.
        if (!activeWaypoint) return;
        if (['x','y','z'].some(axis => axis in msg &&
            (!Number.isFinite(msg[axis]) || Math.abs(msg[axis] - activeWaypoint[axis]) > 0.02))) return;
      }
      broadcast({ type: 'waypoint_ack', ...msg, ts: Date.now() });
    } else if (msg.type === 'overlay_blips_ack') {
      if (!runtimeCaps.allows(CAP.BLIPS)) return;
      if (!Number.isSafeInteger(msg.active) || msg.active < 0 || ('bound' in msg && typeof msg.bound !== 'boolean')) return;
      nativeBlipsActive = msg.active;
      broadcast({
        type: 'overlay_blips_ack',
        active: nativeBlipsActive,
        bound: Boolean(msg.bound),
        ts: Date.now(),
      });
    } else if (msg.type === 'live_action_pickup') {
      if (!Number.isFinite(msg.x) || !Number.isFinite(msg.y) || !Array.isArray(msg.subcats) ||
          !msg.subcats.every(v => typeof v === 'string') || !optionalWireHash(msg.model) ||
          (msg.radius != null && (!Number.isFinite(msg.radius) || msg.radius < 0))) return;
      // saved_container is an internal save-reader path, never a live packet.
      if (!['object_looted','object_already_looted'].includes(msg.action) || sender.address !== '127.0.0.1') return;
      // A sweep containing competing objects must not move the site before
      // the matcher can veto the observation against the original placement.
      if (manual.gameSync && msg.not_looted === undefined && boxCalibration.observe(msg)) {
        scheduleLocationReport();
        boxCalibration.confirm(savedContainers);
        if (applyCalibration()) {
          restoreSavedContainers();
          broadcast({type:'state_snapshot',progress:clientProgress()});
          broadcastSse('overlay_pins_refresh',{ts:Date.now()});
          if (overlayMode === 'native') void syncNativeInGameBlips(true);
        }
      }
      const alreadyCollected = new Set();
      for (const [k, rec] of progressByHash.entries()) {
        if (!rec || rec.collected === false) continue;
        alreadyCollected.add(String(k).toLowerCase());
        if (rec.pinId) alreadyCollected.add(String(rec.pinId).toLowerCase());
      }
      const hit = liveActionMatcher.matchLiveActionPickup(
        { x: msg.x, y: msg.y, z: msg.z, action: msg.action, subcats: msg.subcats, radius: msg.radius,
          model: msg.model, not_looted: msg.not_looted },
        alreadyCollected
      );
      if (hit && !boxCalibration.blocksScan(hit,msg)) {
        const entry = {
          id: hit.id,
          pinId: hit.id,
          name: hit.name,
          category: 'collectibles',
          subcat: hit.subcat,
          itemType: 'live_action',
          source: 'live_action_pickup',
          collected: true,
          ts: Date.now(),
          pos: { x: hit.wx, y: hit.wy, z: Number.isFinite(msg.z) ? msg.z : 0 },
          forceBroadcast: true,
        };
        recordProgressItems([entry], 'live_action_pickup', {
          localPlugin: sender.address === '127.0.0.1',
          silentNotification: msg.action === 'object_already_looted' ||
            (msg.action === 'object_looted' && msg.retry === true),
        });
        if (waitingForSlot()) pendingLive.set(hit.id, entry);
        else persistLiveActionEntry(saveWatcher.slotId || 'default', entry);
      }
    }
  });

  // Read-only VODKA Save Watcher (automatically includes saveDir saved in server/config.json)
  const initialCfg = loadConfig(options.configPath);
  const pendingLive = new Map();
  function waitingForSlot() {
    return enableSaveWatcher && saveWatcher.saveDirs.length > 0 && !saveWatcher.slotId;
  }
  const explicitSavesOnly=initialCfg.runtimeMode==='position' || initialCfg.runtimeMode==='manual' || (initialCfg.runtimeMode==='vodka' &&
    initialCfg.vodkaDir && !fs.existsSync(path.join(initialCfg.vodkaDir,'vodka.exe')));
  const initialSaveDirs = options.saveDirs ?? (initialCfg.saveDir ? [initialCfg.saveDir] :
    initialCfg.saveDiscoveryDisabled || explicitSavesOnly ? [] : undefined);
  const watcherOptions = {
    saveDirs: initialSaveDirs,
    pollIntervalMs: options.savePollIntervalMs || 5000,
    keysPath: options.keysPath,
    catalog: dataCatalog,
    onSlotChanged: (previousSlot, directoryChanged=false) => {
      scopeVersion = generateScopeVersion();
      if (directoryChanged || previousSlot || !saveWatcher.slotId) {
        progressBoundary = {wall:Date.now(),tick:performance.now()};
        for (const stream of senderStreams.values()) stream.cutoff = stream.highest;
      }
      scoredHoops.clear();
      liveHoops.clear();
      activityBoundaries.clear();
      activityLive.clear();
      hoopBoundary = null;
      savedContainers = [];
      encounterFamilies=[];
      encounterAutoStates=Object.create(null);
      scheduleLocationReport();
      progressByHash.clear();
      liveExploredRegionsMap.clear();
      for (const obj of [liveGangDetails, liveChecklistCounts, checklistSavedBoundary, checklistNativeTime]) {
        for (const key of Object.keys(obj)) delete obj[key];
      }
      hasParsedFirstSave = false;
      invalidateOverlayPinsCache();
      notificationEngine.resetForSlot();
      if (saveWatcher.slotId) {
        for (const entry of pendingLive.values()) persistLiveActionEntry(saveWatcher.slotId, entry);
      }
      pendingLive.clear();
      if (!waitingForSlot()) restoreLiveActionSlot(saveWatcher.slotId || 'default');
      broadcastSse('progress_update', { ts: Date.now() });
      broadcast({type: 'state_snapshot', progress: clientProgress()});
      broadcast({type:'overlay_manual_context',profile:manual.profile,slot:saveWatcher.slotId,gameSync:manual.gameSync,scopeVersion});
      if (overlayMode === 'native') void syncNativeInGameBlips(false);
    },
    onProgress: (newItems, meta) => {
      recordProgressItems(newItems, 'save_parser', {...meta,parserEvidence:true});
      const notifEvents = notificationEngine.evaluateNewItems(newItems, {
        source: 'save_parser',
        isInitialSave: !hasParsedFirstSave,
      });
      for (const nev of notifEvents) broadcast(nev);
    },
    onSaveParsed: (summary) => {
      // A fresh exact lower (including zero) saved value supersedes stale
      // native estimates. Missing rows must not clear current native evidence.
      if (Array.isArray(summary?.freshChecklist?.lines)) {
        for (const line of summary.freshChecklist.lines) {
          const key=line?.key;
          if (!checklistNativeKeys.has(key) || line.source!=='counter' || !validChecklistCount(key,line.count)) continue;
          checklistSavedBoundary[key]=Date.now();
          delete liveChecklistCounts[key]; delete checklistNativeTime[key];
        }
      }
      for (const [hash, entry] of progressByHash) {
        if (entry.source === 'save_parser' && !saveWatcher.knownHashes.has(hash)) progressByHash.delete(hash);
      }
      if (summary?.activityBoundary && Array.isArray(summary.freshActivities)) {
        const boundary=summary.activityBoundary;
        for (const {hash,category,complete} of summary.freshActivities) {
          if (!isReviewedHash(hash) || !activityCategories.has(category) || typeof complete!=='boolean') continue;
          activityBoundaries.set(hash,boundary);
          const live=activityLive.get(hash);
          if (live && (live.tick < boundary.tick || !activityAfter(live.wall,boundary))) activityLive.delete(hash);
          const entry=progressByHash.get(hash);
          if (!complete && entry?.category===category && entry.source==='runtime_hook') progressByHash.delete(hash);
        }
      }
      // Save parsing may have overwritten an observation received while the
      // blob was being parsed, or coalesced a stale prior row from a partial
      // section. Restore only receipts not superseded by exact fresh proof.
      for (const [hash,live] of activityLive) progressByHash.set(hash,live.entry);
      // An unavailable section is not proof of an empty save.
      if (Array.isArray(summary?.encounterFamilies)) {
        encounterFamilies=summary.encounterFamilies;
        scheduleLocationReport();
      }
      if (Array.isArray(summary?.savedContainers)) savedContainers = summary.savedContainers;
      if (boxCalibration.confirm(savedContainers)) {
        scheduleLocationReport();
        if (applyCalibration()) broadcastSse('overlay_pins_refresh',{ts:Date.now()});
      }
      restoreSavedContainers();
      const extProg = summary && summary.extendedProgress;
      getOverlayPinsCatalog();
      // This callback is the validated save-parser path, not UDP telemetry.
      // The watcher already retains exact optional proof within a same-slot,
      // same-format snapshot. Never revive its discarded evidence after a
      // source-format switch. Bare callback fixtures may supply partial deltas.
      encounterAutoStates=encounterGroups.mergeAuto(
        summary?.encounterGroupStatesAuthoritative===true ? null : encounterAutoStates,extProg?.encounterGroupStates);
      const scores = extProg?.scoredHoops;
      // A null boundary means the watcher only reused historical evidence.
      // Direct parser callbacks without a boundary still supply complete vectors.
      if (summary?.hoopBoundary) {
        hoopBoundary = summary.hoopBoundary;
        scoredHoops = new Set(validHoopVector(scores) ? scores : []);
        for (const [n,live] of liveHoops) {
          // A pre-copy receipt is older even when both wall timestamps are equal.
          if (live.tick < hoopBoundary.tick || !afterBoundary(live.wall,hoopBoundary)) liveHoops.delete(n);
          else if (live.scored) scoredHoops.add(n);
          else scoredHoops.delete(n);
        }
      } else if (summary?.hoopBoundary === undefined && validHoopVector(scores)) {
        scoredHoops = new Set(scores);
        liveHoops.clear();
      }
      restoreScoredHoops();
      if (extProg) {
        const extEntries = [
          ...(extProg.weapons || []).map((id) => ({ id, category: 'weapons' })),
          ...(extProg.animals || []).map((id) => ({ id, category: 'animals' })),
          ...(extProg.standouts || []).map((id) => ({ id, category: 'vehicles' })),
        ];
        if (extEntries.length) {
          const nevList = notificationEngine.evaluateNewItems(extEntries, {
            source: 'save_parser',
            isInitialSave: !hasParsedFirstSave,
          });
          for (const nev of nevList) broadcast(nev);
        }
      }
      hasParsedFirstSave = true;
      invalidateOverlayPinsCache();
      broadcastSse('progress_update', { ts: Date.now() });
      broadcast({type: 'state_snapshot', progress: clientProgress()});
      if (overlayMode === 'native') void syncNativeInGameBlips(false);
    },
  };
  let saveWatcher = new VodkaSaveWatcher(watcherOptions);

  if (!waitingForSlot()) restoreLiveActionSlot(saveWatcher.slotId || 'default');

  // An initial scan may fail after setDirectory has already cleared a slot.
  // Keep the live watcher and all its callbacks intact until both the scan
  // and the atomic configuration write have succeeded.
  async function stageWatcher(dir) {
    const events=[];
    const staged=new VodkaSaveWatcher({...watcherOptions,saveDirs:[],onSlotChanged:()=>{},
      onProgress:(...args)=>events.push(()=>watcherOptions.onProgress(...args)),
      onSaveParsed:(...args)=>events.push(()=>watcherOptions.onSaveParsed(...args))});
    try {
      await staged.setDirectory(dir);
    } catch (error) {
      staged.stop();
      throw error;
    }
    return {discard:()=>staged.stop(),commit() {
      const previousSlot=saveWatcher.slotId;
      saveWatcher.stop();
      saveWatcher=staged;
      for (const key of ['onProgress','onSaveParsed','onSlotChanged']) staged[key]=watcherOptions[key];
      pendingLive.clear();
      staged.onSlotChanged(previousSlot,true);
      for (const apply of events) apply();
      staged.start();
    }};
  }

  const samePath=(a,b)=>a===b || Boolean(a && b && typeof a==='string' && typeof b==='string' &&
    path.isAbsolute(a) && path.isAbsolute(b) && !path.relative(a,b));
  const sameInstallation=(a,b)=>samePath(a.vodkaDir,b.vodkaDir) && a.runtimeMode===b.runtimeMode;
  const sameSelection=(a,b)=>sameInstallation(a,b) && samePath(a.gameDir,b.gameDir) && samePath(a.saveDir,b.saveDir);
  const selectionChanged='Setup paths changed. Reopen Setup and verify the folders.';
  let savingPaths=false;
  function selectedInstallation(body,res) {
    const saved=loadConfig(options.configPath);
    if (savingPaths || !sameSelection({...saved,...body},saved)) {
      sendJson(res,409,{ok:false,error:selectionChanged});
      return null;
    }
    return saved;
  }

  // Static file server helper for ../dashboard/
  function serveDashboardStatic(req, res, pathname) {
    const relPath =
      pathname === '/' || pathname === '/collection' ? 'index.html' :
      pathname === '/overlay' ? 'overlay.html' :
      pathname === '/notifications' ? 'notifications.html' :
      pathname === '/map-overlay' ? 'map-overlay.html' :
      pathname.replace(/^\/+/, '');
    const resolvedPath = path.resolve(dashboardDir, relPath);
    const relativeToRoot = path.relative(dashboardDir, resolvedPath);

    // Prevent directory traversal outside dashboard/
    if (relativeToRoot.startsWith('..') || path.isAbsolute(relativeToRoot)) {
      sendJson(res, 403, { error: 'Forbidden' });
      return;
    }

    let targetPath = resolvedPath;
    if (fs.existsSync(targetPath) && fs.statSync(targetPath).isDirectory()) {
      targetPath = path.join(targetPath, 'index.html');
    }

    if (!fs.existsSync(targetPath) || !fs.statSync(targetPath).isFile()) {
      sendJson(res, 404, { error: 'Not found', path: pathname });
      return;
    }

    const ext = path.extname(targetPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache' });
    fs.createReadStream(targetPath).pipe(res);
  }

  // HTTP Server
  const httpServer = http.createServer(async (req, res) => {
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    if (!trustedDashboard(req, req.socket.localPort)) {
      sendJson(res, 403, {error:'Use the tracker dashboard.'});
      return;
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(req.url, `http://${host}`);
    } catch {
      sendJson(res, 400, { error: 'Malformed URL' });
      return;
    }

    const pathname = parsedUrl.pathname;
    const remote = !isLoopback(req.socket.remoteAddress);
    if (remote && (pathname.startsWith('/api/vodka/') || pathname.startsWith('/api/app/') ||
        !['GET', 'HEAD'].includes(req.method))) {
      sendJson(res, 403, {error:'Open Setup on the tracker PC.'});
      return;
    }

    if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html' || pathname === '/collection')) {
      cancelExitOnWindowClose();
    }

    if (req.method === 'POST' && pathname === '/api/app/window-closed') {
      if (exitOnWindowClose) {
        hadLocalDashboardClient = true;
        scheduleExitOnWindowClose(Math.min(exitOnCloseGraceMs, 2500));
      }
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'GET' && pathname === '/api/health') {
      const httpAddr = httpServer.address();
      const wsAddr = wss ? wss.address() : null;
      const udpAddr = udpSocket.address();
      sendJson(res, 200, {
        status: 'ok',
        version: APP_VERSION,
        uptimeSec: Math.round((Date.now() - startedAt) / 1000),
        ports: {
          http: httpAddr ? httpAddr.port : httpPort,
          ws: wsAddr ? wsAddr.port : wsPort,
          udp: udpAddr ? udpAddr.port : udpPort,
        },
        wsClients: wss ? wss.clients.size : 0,
        gameCommandsEnabled: commandUdpPort > 0 && (runtimeCaps.allows(CAP.GPS) || runtimeCaps.allows(CAP.BLIPS)),
        runtimeCapabilities: runtimeCaps.snapshot(),
        gameConnection:gameConnection(),
        calibrated: Boolean(calibration && calibration.calibrated),
        telemetryCount,
        trackedCount: progressByHash.size,
        ...(remote ? {} : {
          saveWatcher: saveWatcher.getStatus(),
          pluginSync: pluginSyncState,
          pluginOutdated: Boolean(detectVodkaEnvironment(options.configPath, options.rootDir || ROOT_DIR).detected.pluginOutdated),
        }),
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/calibration') {
      sendJson(res, 200, calibration);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/calibration') {
      try {
        const body = await readJsonBody(req);
        const solved = solveAffineCalibration(body.points);
        saveCalibration(solved, calibrationPath);
        calibration = solved;

        broadcast({
          type: 'calibration_updated',
          calibration,
          ts: Date.now(),
        });

        sendJson(res, 200, calibration);
      } catch (err) {
        const status = err instanceof CalibrationError ? 400 : 400;
        sendJson(res, status, {
          error: err.message,
          code: err.code || 'BAD_REQUEST',
        });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/data/markers') {
      if (!dataCatalog.markers) {
        sendJson(res, 404, { error: 'Markers dataset not found' });
        return;
      }
      sendJson(res, 200, dataCatalog.markers);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/data/thresholds') {
      if (!dataCatalog.thresholds) {
        sendJson(res, 404, { error: 'Thresholds dataset not found' });
        return;
      }
      sendJson(res, 200, dataCatalog.thresholds);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/data/update-status') {
      sendJson(res, 200, loadUpdateState());
      return;
    }

    if (req.method === 'POST' && pathname === '/api/data/update') {
      try {
        const result = await checkAndUpdateMapData({ force: true });
        if (result.updated) {
          refreshMapCatalogs();
          if (!options.dataCatalog) {
            dataCatalog = loadDataCatalog();
          }
          broadcast({
            type: 'data_updated',
            counts: result.state.counts || {},
            ts: Date.now(),
          });
        }
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/data/catalog') {
      sendJson(res, 200, dataCatalog.catalog);
      return;
    }

    if (req.method === 'GET' && pathname.startsWith('/api/gallery/')) {
      const file = pathname.slice('/api/gallery/'.length);
      const root = path.resolve(__dirname, '../vendor/save-garage/ui');
      let asset;
      if (/^(standouts|vehicles|weapons)\/[a-z0-9_-]+\.webp$/i.test(file) ||
          file === 'texture-sunset-palms-1600.webp') asset = path.join(root, 'art', file);
      if (file === 'archivo-display.woff2') asset = path.join(root, 'fonts', file);
      if (/^items\/[a-zA-Z0-9_.-]+\.webp$/.test(file) || /^studio\/[a-z0-9-]+\.webp$/.test(file) || ['covers.png', '757c3544.png'].includes(file)) asset = path.resolve(__dirname, '../runtime/gallery', file);
      if (!asset || !fs.existsSync(asset)) return sendJson(res, 404, {error:'Unknown gallery asset'});
      res.writeHead(200, {'Content-Type': MIME_TYPES[path.extname(asset)], 'Cache-Control':'private, max-age=86400'});
      fs.createReadStream(asset).on('error', () => res.destroy()).pipe(res);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/map/weapons.json') {
      const weapFile = path.resolve(__dirname, '..', 'vendor', 'gta6-weapons-data', 'unique_weapons.json');
      if (!fs.existsSync(weapFile)) {
        sendJson(res, 200, []);
        return;
      }
      const raw = fs.readFileSync(weapFile, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(raw),
        'Cache-Control': 'no-store',
      });
      res.end(raw);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/map/extra_pois.json') {
      const extraFile = path.resolve(__dirname, '..', 'vendor', 'gta6-weapons-data', 'extra_pois.json');
      if (!fs.existsSync(extraFile)) {
        sendJson(res, 200, []);
        return;
      }
      try {
        const {mtimeMs, size} = fs.statSync(extraFile);
        if (!extraPoiCache || extraPoiCache.mtimeMs !== mtimeMs || extraPoiCache.size !== size) {
          const points = boxCalibration.apply(mapExtras(JSON.parse(fs.readFileSync(extraFile, 'utf8'))));
          extraPoiCache = {mtimeMs, size, body: Buffer.from(JSON.stringify(points))};
        }
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': extraPoiCache.body.length,
          'Cache-Control': 'no-store',
        });
        res.end(extraPoiCache.body);
      } catch {
        sendJson(res, 500, {error:'Cannot read map locations'});
      }
      return;
    }

    // --- Local HD Leonida Vector Map Assets (vendor/save-garage/ui/map & map3d) ---
    if (req.method === 'GET' && (pathname === '/api/map/minimap-data' || pathname === '/api/map/world-data')) {
      const gzName = pathname === '/api/map/minimap-data' ? 'minimap.bin.gz' : 'world.bin.gz';
      const mapFile = path.resolve(__dirname, '..', 'vendor', 'save-garage', 'ui', 'map', gzName);
      if (!fs.existsSync(mapFile)) {
        sendJson(res, 404, { error: `Map asset not found: ${gzName}` });
        return;
      }
      try {
        if (!decompressedMapCache[gzName]) {
          decompressedMapCache[gzName] = zlib.gunzipSync(fs.readFileSync(mapFile));
        }
        const buf = decompressedMapCache[gzName];
        res.writeHead(200, {
          'Content-Type': 'application/vnd.lootgoblin.map',
          'Content-Length': buf.length,
          'Cache-Control': 'public, max-age=86400',
        });
        res.end(buf);
      } catch (err) {
        sendJson(res, 500, { error: `Failed to decode map asset: ${err.message}` });
      }
      return;
    }

    if (req.method === 'GET' && pathname.startsWith('/api/map/')) {
      const fileName = pathname.slice('/api/map/'.length);
      const allowedMapFiles = {
        'land.webp': 'image/webp',
        'leonida.json': 'application/json; charset=utf-8',
        'meta': 'application/json; charset=utf-8',
        'places.json': 'application/json; charset=utf-8',
        'places-vehicles.json': 'application/json; charset=utf-8',
        'minimap.bin.gz': 'application/octet-stream',
        'world.bin.gz': 'application/octet-stream',
        'gamemap.bin.gz': 'application/octet-stream',
      };
      if (Object.prototype.hasOwnProperty.call(allowedMapFiles, fileName)) {
        const diskName = fileName === 'meta' ? 'leonida.json' : fileName;
        const mapFile = path.resolve(__dirname, '..', 'vendor', 'save-garage', 'ui', 'map', diskName);
        if (!fs.existsSync(mapFile)) {
          sendJson(res, 404, { error: `Map asset not found: ${diskName}` });
          return;
        }
        if (diskName === 'places.json') {
          try {
            // Photo matching depends on the Open map as well as places.json.
            const photos = path.resolve(__dirname,'..','vendor','gta6-weapons-data','locations.json');
            const stamp = [mapFile,photos].map(file => {
              const st = fs.statSync(file,{throwIfNoEntry:false});
              return st ? [st.size,st.mtimeMs,st.ctimeMs,st.ino].join(':') : 'missing';
            }).join('|');
            if (placesCache?.stamp !== stamp) {
              const data = withScoopCoordinates(JSON.parse(fs.readFileSync(mapFile,'utf8')),true);
              placesCache = {stamp,body:Buffer.from(JSON.stringify(data))};
            }
            res.writeHead(200, {
              'Content-Type': allowedMapFiles[fileName],
              'Content-Length': placesCache.body.length,
              'Cache-Control':'no-store',
            });
            res.end(placesCache.body);
          } catch {
            sendJson(res, 500, {error:'Cannot read map places'});
          }
          return;
        }
        const stat = fs.statSync(mapFile);
        res.writeHead(200, {
          'Content-Type': allowedMapFiles[fileName],
          'Content-Length': stat.size,
          'Cache-Control': diskName.endsWith('.json') ? 'no-store' : 'public, max-age=86400',
        });
        fs.createReadStream(mapFile).pipe(res);
        return;
      }
    }

    if (req.method === 'GET' && pathname.startsWith('/api/map3d/')) {
      const fileName = pathname.slice('/api/map3d/'.length);
      if (fileName === 'paint.js' || fileName === 'data.js') {
        const jsFile = path.resolve(__dirname, '..', 'vendor', 'save-garage', 'ui', 'map3d', fileName);
        if (!fs.existsSync(jsFile)) {
          sendJson(res, 404, { error: `Map module not found: ${fileName}` });
          return;
        }
        const stat = fs.statSync(jsFile);
        res.writeHead(200, {
          'Content-Type': 'application/javascript; charset=utf-8',
          'Content-Length': stat.size,
          'Cache-Control': 'public, max-age=86400',
        });
        fs.createReadStream(jsFile).pipe(res);
        return;
      }
    }

    if (req.method === 'GET' && pathname === '/api/progress') {
      sendJson(res, 200, remote ? clientProgress() : {
        ...getProgressSnapshot(), pickupLocations:Object.fromEntries(observations)
      });
      return;
    }

    // --- VODKA Zero-CLI Setup, Deploy, Diagnostics, ViceTrace & Companion APIs ---
    if (req.method === 'POST' && pathname === '/api/saves/connect') {
      if (req.headers['x-save-import'] !== 'connect' || !enableSaveWatcher) {
        sendJson(res, 403, { ok: false, error: 'Open Setup on the tracker PC.' });
        return;
      }
      const bridge = path.join(__dirname, 'save_parser_bridge.py');
      execFile(options.pythonExe || defaultPython, [bridge, '--connect-saves'],
        { timeout: 35000, windowsHide: true }, async (error, stdout) => {
          try {
            if (error || !JSON.parse(stdout).ok) throw new Error('connect');
            await saveWatcher.refreshSave();
            sendJson(res, 200, { ok: true, importStatus: saveWatcher.importStatus });
          } catch {
            sendJson(res, 502, { ok: false, error: 'Save import unavailable. Check the connection and local setup.' });
          }
        });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/vodka/config') {
      const httpAddr = httpServer.address();
      const wsAddr = wss ? wss.address() : null;
      sendJson(res, 200, {
        ...detectVodkaEnvironment(options.configPath, options.rootDir || ROOT_DIR),
        mockRunning,
        gameConnection:gameConnection(),
        importStatus: saveWatcher.importStatus,
        pluginSync: pluginSyncState,
        network: getLanUrls(httpAddr ? httpAddr.port : httpPort, wsAddr ? wsAddr.port : wsPort),
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/vodka/config') {
      let staged, ownsPaths=false;
      try {
        const body = await readJsonBody(req);
        const previous=loadConfig(options.configPath);
        const setup=body.setupStep==='paths' || 'vodkaDir' in body || 'runtimeMode' in body;
        if (setup || 'saveDir' in body || 'gameDir' in body) {
          if (savingPaths) return sendJson(res,409,{ok:false,error:selectionChanged});
          savingPaths=ownsPaths=true;
        }
        if (setup) {
          if (typeof body.vodkaDir!=='string' || !body.vodkaDir.trim()) throw Error('Choose a runner folder.');
          body.vodkaDir=body.vodkaDir.trim();
          body.runtimeMode ||= 'auto';
          const port=validateSetupPaths(body,options.rootDir || ROOT_DIR,options.configPath);
          // Persist the resolved legacy key, never the transient wizard choice.
          body.runtimeMode=port.runtimeMode;
          // A legacy auto-search may watch an unrelated installation.
          if (body.saveDir!=null && typeof body.saveDir!=='string') throw Error('saveDir');
          if ((port.installationChanged || port.profile!=='legacy') && !body.saveDir) body.saveDir='';
        }
        const switched=setup && !sameInstallation(body,previous);
        if (enableSaveWatcher && typeof body.saveDir==='string') {
          const dir=body.saveDir.trim();
          if (switched || saveWatcher.saveDirs.length!==(dir?1:0) || saveWatcher.saveDirs[0]!== (dir || undefined)) {
            staged=await stageWatcher(dir);
            if (!sameSelection(previous,loadConfig(options.configPath))) throw Error(selectionChanged);
            if (setup) validateSetupPaths(body,options.rootDir || ROOT_DIR,options.configPath);
          }
        }
        const persisted=saveConfig(body, options.configPath);
        if (switched) {
          resetInstallation(persisted.runtimeMode);
          clearInterval(pluginSyncRetryTimer);
          pluginSyncRetryTimer=null;
          pluginSyncState={status:'idle',updatedFiles:[],lockedFiles:[],ts:0};
        }
        if (staged) {
          const {commit}=staged;
          staged=null;
          commit();
        }
        delete updateCheckCache.stable;
        delete updateCheckCache.beta;
        const syncRes = enableAutoPluginSync && !setup ? runAutoPluginSync(true) : pluginSyncState;
        const env = detectVodkaEnvironment(options.configPath, options.rootDir || ROOT_DIR);
        sendJson(res, 200, { ok: true, ...env, gameConnection:gameConnection(), pluginSync: syncRes, importStatus: saveWatcher.importStatus });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      } finally {
        staged?.discard();
        if (ownsPaths) savingPaths=false;
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/vodka/list-dirs') {
      try {
        const dirParam = parsedUrl.searchParams.get('dir') || '';
        const result = listDirectories(dirParam);
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/vodka/browse') {
      try {
        const body = await readJsonBody(req);
        const result = await browseFolderDialog(body.title || 'Select folder', body.initialPath || '');
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/vodka/plugin-pause') {
      try {
        const body = await readJsonBody(req);
        if (!selectedInstallation(body,res)) return;
        const {paused}=body;
        if (typeof paused !== 'boolean') return sendJson(res,400,{error:'Expected paused flag'});
        const env = setPluginPaused(options.configPath, paused, options.rootDir || ROOT_DIR);
        if (paused) resetInstallation(env.detected.runtimeMode);
        sendJson(res,200,{ok:true,env});
      } catch (err) {
        sendJson(res,409,{error:err.message});
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/vodka/deploy') {
      try {
        const body = await readJsonBody(req);
        const saved=selectedInstallation(body,res);
        if (!saved) return;
        const {vodkaDir,runtimeMode}=saved;
        if (!vodkaDir) {
          sendJson(res, 400, { ok: false, error: 'Select the runner folder first.' });
          return;
        }
        const result = await runDeploy({
          configPath: options.configPath,
          repoRoot: options.rootDir || ROOT_DIR,
          vodkaDir,
          runtimeMode,
          mode: body.mode || 'all',
          useVise: body.useVise === true,
          dryRun: Boolean(body.dryRun),
        });
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/vodka/uninstall') {
      try {
        const body = await readJsonBody(req);
        const saved=selectedInstallation(body,res);
        if (!saved) return;
        const result = await runUninstall({
          vodkaDir:saved.vodkaDir,
          runtimeMode:saved.runtimeMode,
          configPath: options.configPath,
          repoRoot: options.rootDir || ROOT_DIR,
        });
        if (result.ok) resetInstallation(saved.runtimeMode);
        sendJson(res, result.ok ? 200 : 400, result);
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/vodka/diagnose') {
      try {
        const body = await readJsonBody(req);
        const saved = body.savedSelection ? selectedInstallation(body,res) : loadConfig(options.configPath);
        if (!saved) return;
        const sameRoot=samePath(body.vodkaDir ?? saved.vodkaDir,saved.vodkaDir);
        const selection = {
          vodkaDir: body.vodkaDir ?? saved.vodkaDir,
          gameDir: body.gameDir ?? (sameRoot ? saved.gameDir : ''),
          runtimeMode: body.runtimeMode || (sameRoot ? saved.runtimeMode : 'auto'),
          saveDir: body.saveDir ?? (sameRoot ? saved.saveDir : ''),
        };
        if (!selection.vodkaDir && saved.vodkaDir) throw Error(selectionChanged);
        const {detected} = detectVodkaEnvironment(options.configPath, options.rootDir || ROOT_DIR, selection);
        const result = await runDiagnose({...selection,configPath:options.configPath,repoRoot:options.rootDir || ROOT_DIR});
        const current=sameInstallation(selection,saved);
        const summary = diagnosticSummary({
          checksOk: result.ok, detected, pluginSync: current ? pluginSyncState.status : 'idle',
          lastPacket: current ? lastGamePacket : 0,
          save: sameSelection(selection,saved) ? saveWatcher.getStatus() : {}, update: selfUpdater.getStatus(),
        });
        sendJson(res, 200, {...result,summary});
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/vodka/vicetrace') {
      try {
        const body = await readJsonBody(req, 8 * 1024 * 1024);
        if (!body.content || typeof body.content !== 'string') {
          sendJson(res, 400, { ok: false, error: 'Missing ViceTrace.log content' });
          return;
        }
        const result = await parseViceTraceContent(body.content);
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/data/extended') {
      const extData = await loadExtendedCatalog();
      sendJson(res, 200, extData);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/game/waypoint') {
      try {
        const body = await readJsonBody(req);
        const wx = body.x;
        const wy = body.y;
        const wz = Number.isFinite(body.z) ? body.z : 20;
        if (!Number.isFinite(wx) || !Number.isFinite(wy)) {
          sendJson(res, 400, { ok: false, error: 'Numeric x and y coordinates are required' });
          return;
        }
        if (!runtimeCaps.allows(CAP.GPS)) return sendJson(res,409,{ok:false,error:'GPS is not supported by this experimental Native runtime.'});
        const waypoint = {
          x: wx,
          y: wy,
          z: wz,
          // Older clients and Native use 20 for an unknown height.
          hasElevation: Number.isFinite(body.z) && (body.hasElevation === true || wz !== 20),
          name: body.name ? String(body.name).slice(0, 120) : 'Custom Waypoint',
          ts: Date.now(),
        };
        activeWaypoint = waypoint;
        broadcast({ type: 'waypoint_updated', waypoint, ts: Date.now() });
        await sendCommandToPlugin({ cmd: 'set_waypoint', x: wx, y: wy, z: wz });
        const gameLive = gameConnection()==='live';
        const pluginOutdated = Boolean(detectVodkaEnvironment(options.configPath,options.rootDir || ROOT_DIR).detected.pluginOutdated);
        sendJson(res, 200, { ok: true, waypoint, gameLive, pluginOutdated });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'DELETE' && pathname === '/api/game/waypoint') {
      if (!runtimeCaps.allows(CAP.GPS)) return sendJson(res,409,{ok:false,error:'GPS is not supported by this experimental Native runtime.'});
      forgetWaypoint();
      await sendCommandToPlugin({ cmd: 'clear_waypoint' });
      sendJson(res, 200, { ok: true, waypoint: null });
      return;
    }

    async function fetchUpdateMetadata({ betaChannel, force = false }) {
      const cacheKey = betaChannel ? 'beta' : 'stable';
      const now = Date.now();
      if (!force && updateCheckCache[cacheKey] && now - updateCheckCache[cacheKey].ts < 5 * 60 * 1000) {
        return updateCheckCache[cacheKey].data;
      }
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 10000);
      try {
        const targetUrl = betaChannel ? GITHUB_RELEASES_LIST_URL : GITHUB_RELEASE_LATEST_URL;
        const ghRes = await fetch(targetUrl, {
          headers: { 'User-Agent': 'LootGoblinTracker/' + APP_VERSION, Accept: 'application/vnd.github+json' },
          signal: ac.signal,
        });
        if (!ghRes.ok) throw new Error(`HTTP ${ghRes.status}`);
        const rawJson = await ghRes.json();

        const pickReleaseInfo = (rel) => {
          if (!rel) return null;
          const tag = String(rel.tag_name || '').replace(/^v/i, '');
          const assets = Array.isArray(rel.assets) ? rel.assets : [];
          const zipAsset = assets.find((a) => /LootGoblinTracker-Portable\.zip$/i.test(String(a?.name || '')))
            || assets.find((a) => /\.zip$/i.test(String(a?.name || '')) && !/lite/i.test(a.name));
          const sumAsset = assets.find((a) => /^SHA256SUMS\.txt$/i.test(String(a?.name || '')));
          return {
            tag,
            url: rel.html_url,
            prerelease: Boolean(rel.prerelease),
            body: String(rel.body || ''),
            downloadUrl: zipAsset ? zipAsset.browser_download_url : null,
            downloadSize: zipAsset ? Number(zipAsset.size) || 0 : 0,
            checksumUrl: sumAsset ? sumAsset.browser_download_url : null,
          };
        };

        let bestRel = null;
        if (Array.isArray(rawJson)) {
          for (const rel of rawJson) {
            if (!rel || rel.draft) continue;
            const info = pickReleaseInfo(rel);
            if (!info || !info.tag) continue;
            if (!bestRel || compareSemver(info.tag, bestRel.tag) > 0) {
              bestRel = info;
            }
          }
        } else if (rawJson && typeof rawJson === 'object') {
          bestRel = pickReleaseInfo(rawJson);
        }

        const latestVersion = (bestRel && bestRel.tag) || APP_VERSION;
        const updateAvailable = Boolean(latestVersion && compareSemver(latestVersion, APP_VERSION) > 0);
        const downloadUrl = (bestRel && bestRel.downloadUrl) || null;
        const relMeta = parseReleaseMetadataFromNotes(latestVersion, bestRel?.body || '');
        const payload = {
          currentVersion: APP_VERSION,
          latestVersion,
          updateAvailable,
          isPrerelease: Boolean(bestRel && bestRel.prerelease),
          betaChannel,
          checkedAt: now,
          error: null,
          releaseUrl: (bestRel && bestRel.url) || 'https://github.com/Matotoru/LootGoblinTracker/releases/latest',
          downloadUrl,
          downloadSize: (bestRel && bestRel.downloadSize) || 0,
          checksumUrl: (bestRel && bestRel.checksumUrl) || null,
          canSelfUpdate: Boolean(downloadUrl && bestRel?.checksumUrl),
          requiresCleanReinstall: relMeta.requiresCleanReinstall,
          requiresPluginReinstall: relMeta.requiresPluginReinstall,
          reinstallNoteEn: relMeta.reinstallNoteEn,
          reinstallNoteRu: relMeta.reinstallNoteRu,
          highlightsEn: relMeta.highlightsEn,
          highlightsRu: relMeta.highlightsRu,
        };
        updateCheckCache[cacheKey] = { ts: now, data: payload };
        return payload;
      } finally {
        clearTimeout(timer);
      }
    }

    if (req.method === 'GET' && pathname === '/api/app/update-check') {
      const cfg = loadConfig(options.configPath);
      const chParam = parsedUrl.searchParams.get('channel');
      const force = parsedUrl.searchParams.get('force') === '1';
      const betaChannel = Boolean(chParam === 'beta' || (chParam !== 'stable' && cfg.betaChannel));
      try {
        const payload = await fetchUpdateMetadata({ betaChannel, force });
        sendJson(res, 200, payload);
      } catch (err) {
        const relMeta = parseReleaseMetadataFromNotes(APP_VERSION, '');
        sendJson(res, 200, {
          currentVersion: APP_VERSION,
          latestVersion: APP_VERSION,
          updateAvailable: false,
          isPrerelease: APP_VERSION.includes('-beta'),
          betaChannel,
          checkedAt: Date.now(),
          error: err && err.message ? err.message : 'GitHub unreachable',
          releaseUrl: 'https://github.com/Matotoru/LootGoblinTracker/releases/latest',
          downloadUrl: null,
          downloadSize: 0,
          checksumUrl: null,
          canSelfUpdate: false,
          requiresCleanReinstall: false,
          requiresPluginReinstall: false,
          reinstallNoteEn: '',
          reinstallNoteRu: '',
          highlightsEn: relMeta.highlightsEn,
          highlightsRu: relMeta.highlightsRu,
        });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/app/whats-new') {
      const cfg = loadConfig(options.configPath);
      const env = detectVodkaEnvironment(options.configPath, options.rootDir || ROOT_DIR).detected;
      const payload = getChangelogPayload({
        currentVersion: APP_VERSION,
        lastSeenVersion: cfg.lastSeenVersion || '',
        livePluginEnv: {
          pluginOutdated: Boolean(env.pluginOutdated),
          asiInstalled: Boolean(env.asiInstalled),
          pluginSyncStatus: pluginSyncState.status,
          lockedFiles: pluginSyncState.lockedFiles || [],
        },
      });
      sendJson(res, 200, payload);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/app/whats-new/ack') {
      try {
        const body = await readJsonBody(req);
        const ver = String((body && body.version) || APP_VERSION).trim().replace(/^v/i, '') || APP_VERSION;
        try {
          saveConfig({ lastSeenVersion: ver }, options.configPath);
        } catch {
          // ignore read-only test config dirs
        }
        sendJson(res, 200, { ok: true, lastSeenVersion: ver });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err && err.message ? err.message : 'Failed to acknowledge version' });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/app/self-update/status') {
      sendJson(res, 200, selfUpdater.getStatus());
      return;
    }

    if (req.method === 'POST' && pathname === '/api/app/self-update') {
      try {
        const body = await readJsonBody(req);
        let downloadUrl = body.downloadUrl || '';
        let checksumUrl = body.checksumUrl || '';
        let targetVersion = body.targetVersion || '';
        const dryRun = Boolean(body.dryRun);

        if (!dryRun || !downloadUrl) {
          // Recheck the currently selected channel before any actual apply. A modal
          // opened before switching channels must never silently install its old beta.
          const cfg = loadConfig(options.configPath);
          const betaChannel = Boolean(cfg.betaChannel);
          const meta = await fetchUpdateMetadata({ betaChannel, force: true });
          if (!dryRun && (!meta.updateAvailable || !meta.canSelfUpdate ||
              (!betaChannel && meta.isPrerelease) ||
              (downloadUrl && downloadUrl !== meta.downloadUrl) ||
              (checksumUrl && checksumUrl !== meta.checksumUrl) ||
              (targetVersion && targetVersion.replace(/^v/i, '') !== meta.latestVersion))) {
            sendJson(res, 409, { ok: false, error: 'Update no longer matches the selected channel or has no checksum. Check for updates again.' });
            return;
          }
          downloadUrl = meta.downloadUrl || '';
          checksumUrl = checksumUrl || meta.checksumUrl || '';
          targetVersion = targetVersion || meta.latestVersion || '';
        }

        if (!downloadUrl) {
          sendJson(res, 400, { ok: false, error: 'No portable ZIP download URL found for release.' });
          return;
        }

        const cur = selfUpdater.getStatus();
        if (cur.state !== 'idle' && cur.state !== 'error') {
          sendJson(res, 409, { ok: false, error: 'Update is already in progress.', status: cur });
          return;
        }

        selfUpdater.startUpdate({ downloadUrl, checksumUrl, targetVersion, dryRun }).catch((err) => {
          console.error('[self-updater] Update failed:', err && err.message ? err.message : err);
        });

        sendJson(res, 202, { ok: true, status: selfUpdater.getStatus() });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err && err.message ? err.message : 'Failed to start self-update' });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/network') {
      const httpAddr = httpServer.address();
      const wsAddr = wss.address();
      sendJson(res, 200, getLanUrls(httpAddr ? httpAddr.port : httpPort, wsAddr ? wsAddr.port : wsPort));
      return;
    }

    if (req.method === 'GET' && pathname === '/api/mock/status') {
      sendJson(res, 200, { running: mockRunning });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/notifications/config') {
      sendJson(res, 200, { ok: true, config: notificationEngine.getConfig() });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/notifications/config') {
      try {
        const body = await readJsonBody(req);
        const config = notificationEngine.updateConfig(body);
        broadcast({ type: 'notification_config', config, ts: Date.now() });
        sendJson(res, 200, { ok: true, config });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err && err.message ? err.message : 'Invalid notification config' });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/notifications/test') {
      try {
        const body = await readJsonBody(req);
        const ev = notificationEngine.createTestEvent({ complete: Boolean(body && body.complete) });
        broadcast(ev);
        sendJson(res, 200, { ok: true, event: ev });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err && err.message ? err.message : 'Failed to emit test notification' });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/overlay/state') {
      sendJson(res, 200, {
        ok: true,
        mode: overlayMode,
        mapOpen: gameMapOpen,
        nativeBlipsActive,
        runtimeCapabilities: runtimeCaps.snapshot(),
        config: remote ? overlayConfig : drawerConfig(),
        keyboard: {defaults:defaultKeys, options:keyOptions},
        notifications: notificationEngine.getConfig(),
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/overlay/mode') {
      try {
        const body = await readJsonBody(req);
        const nextMode = body && body.mode === 'native' ? 'native' : 'companion';
        if (nextMode==='native' && !runtimeCaps.allows(CAP.MAP)) return sendJson(res,409,{ok:false,error:'Native overlay is not supported by this experimental runtime.'});
        overlayMode = nextMode;
        try {
          saveConfig({ overlayMode }, options.configPath);
        } catch {
          // ignore in read-only test dirs
        }
        broadcast({ type: 'overlay_mode', mode: overlayMode, ts: Date.now() });
        void syncNativeInGameBlips(true);
        sendJson(res, 200, { ok: true, mode: overlayMode });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err && err.message ? err.message : 'Invalid overlay mode' });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/overlay/config') {
      try {
        const body = await readJsonBody(req);
        if (Object.hasOwn(body,'profile') && body.profile !== manual.profile) {
          return sendJson(res,409,{ok:false,error:'Profile changed'});
        }
        if (Object.hasOwn(body,'filterLibrary')) {
          if (body.profile!==manual.profile) return sendJson(res,409,{ok:false,error:'Profile changed'});
          updateFilterLibrary(body.filterLibrary);
          return sendJson(res,200,{ok:true,config:drawerConfig()});
        }
        if (body.minimapBlips===true && !runtimeCaps.allows(CAP.BLIPS)) return sendJson(res,409,{ok:false,error:'Native blips are not supported by this experimental runtime.'});
        let nextIndex=filterIndex;
        let patch=body;
        if (Object.hasOwn(body,'presetStep')) {
          if (![1,-1].includes(body.presetStep)) return sendJson(res,400,{ok:false,error:'Invalid direction'});
          const count=filterLibrary.length;
          if (!count) return sendJson(res,409,{ok:false,error:'No presets'});
          nextIndex=filterIndex<0 ? (body.presetStep===1 ? 0 : count-1) :
            (filterIndex+body.presetStep+count)%count;
          patch={...filterLibrary[nextIndex],preset:'all',syncFilters:true};
        }
        const merged = { ...overlayConfig, ...patch };
        if (!nativeKeys(merged)) return sendJson(res,400,{ok:false,error:'Invalid or duplicate key'});
        const nextConfig = normalizeOverlayConfig(merged);
        if (nextConfig.syncFilters && body.activeCategories && nextConfig.preset==='off') nextConfig.preset='all';
        if (!Object.hasOwn(body,'presetStep')) {
          nextIndex = matchingPreset(filterLibrary, nextConfig, body.filterName || filterLibrary[filterIndex]?.name);
        }
        try {
          saveConfig({ overlayConfig:nextConfig }, options.configPath);
        } catch {
          return sendJson(res,500,{ok:false,error:'Could not save overlay settings'});
        }
        filterIndex=nextIndex;
        overlayConfig = nextConfig;
        broadcast({ type: 'overlay_config', config: drawerConfig(), ts: Date.now() });
        void syncNativeInGameBlips(false);
        sendJson(res, 200, { ok: true, config: drawerConfig() });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err && err.message ? err.message : 'Invalid overlay config' });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/overlay/pins') {
      const isFull = parsedUrl.searchParams.get('full') === '1';
      if (isFull) {
        if (!cachedFullOverlayPinsPayload) {
          const out = buildOverlayPinsList({ isFull: true });
          cachedFullOverlayPinsPayload = JSON.stringify({ ok: true, count: out.length, profile:manual.profile, slot:saveWatcher.slotId, gameSync:manual.gameSync, scopeVersion, pins: out });
        }
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(cachedFullOverlayPinsPayload);
        return;
      }
      const out = buildOverlayPinsList({ isFull: false });
      sendJson(res, 200, { ok: true, count: out.length, pins: out });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/overlay/manual-backup') {
      try {
        const body=await readJsonBody(req);
        if(!body || body.profile!==manual.profile || body.slot!==saveWatcher.slotId ||
           body.gameSync!==manual.gameSync || body.scopeVersion!==scopeVersion)
          return sendJson(res,409,{error:'Manual scope changed'});
        return sendJson(res,200,{ok:true,profile:manual.profile,scopeVersion,...manual.backup(manual.profile)});
      }catch(error){return sendJson(res,500,{ok:false,error:'Could not export manual progress'});}
    }
    if (req.method === 'POST' && ['/api/overlay/manual', '/api/overlay/pin-toggle'].includes(pathname)) {
      try {
        const body = await readJsonBody(req);
        const context = pathname.endsWith('/manual');
        if (!body || typeof body !== 'object') return sendJson(res,400,{error:'Invalid request'});
        await loadExtendedCatalog();
        const previousProfile=manual.profile, previousSync=manual.gameSync;
        const profile = body.profile ?? manual.profile;
        const slot = saveWatcher.slotId;
        if (!manual.validProfile(profile)) return sendJson(res, 400, {error:'Invalid profile'});
        if (('slot' in body && body.slot !== slot) || (!context && (profile !== manual.profile || ('gameSync' in body && body.gameSync !== manual.gameSync)))) {
          return sendJson(res, 409, {error:'Profile or save changed'});
        }
        const sync = context && typeof body.gameSync === 'boolean' ? body.gameSync : manual.gameSync;
        // A reset destroys every manual scope in a profile. Never let a delayed
        // or unversioned request clear corrections made after a scope change.
        if (context && body.reset === true) {
          if (!manual.validProfile(body.profile) || !Object.hasOwn(body,'slot') ||
              typeof body.gameSync !== 'boolean' || typeof body.scopeVersion !== 'string' ||
              !body.scopeVersion || body.scopeVersion.length > 256)
            return sendJson(res,400,{error:'Manual reset requires active profile and save scope'});
          if (profile !== manual.profile || sync !== manual.gameSync || body.scopeVersion !== scopeVersion)
            return sendJson(res,409,{error:'Manual scope changed'});
        }
        const catalog = getOverlayPinsCatalog();
        let result, encounterContextChanged=false;
        if(!context && (body.legacyHoopReview===true || body.legacyHoopClear===true)){
          const {legacyHoopRows,legacyHoopIds,hoopSupplementById}=require('./hoop_supplement');
          if(body.profile!==manual.profile||body.slot!==slot||body.gameSync!==sync||body.scopeVersion!==scopeVersion)
            return sendJson(res,409,{error:'Profile or save changed'});
          if(![...hoopSupplementById.keys()].every(id=>catalog.some(p=>p.id===id)))
            return sendJson(res,409,{error:'Exact hoop supplement not active'});
          const legacyMarks=Object.assign(Object.create(null),manual.read(profile,slot,sync));
          if(body.legacyHoopClear===true){
            if(!legacyHoopIds.has(body.id))return sendJson(res,400,{error:'Not a legacy hoop'});
            delete legacyMarks[body.id];
            manual.save(profile,slot,sync,legacyMarks,false,manual.readEncounters(profile,slot,sync));
          }
          return sendJson(res,200,{profile,slot,gameSync:sync,scopeVersion,rows:legacyHoopRows.map(r=>({
            id:r.id,name:r.name,wx:r.wx,wy:r.wy,found:legacyMarks[r.id]??null
          }))});
        }
        const marks = Object.assign(Object.create(null), manual.read(profile, slot, sync));
        const statuses = Object.assign(Object.create(null), manual.readEncounters(profile,slot,sync));
        if (context) {
          if (body.reset === true) {
            manual.save(profile, slot, sync, {}, true);
          } else {
            // A browser import may add records after this scope was first opened.
            let imported = false;
            if (body.seed && typeof body.seed === 'object') {
              for (const pin of catalog) {
                const seedId = Object.hasOwn(body.seed,pinKey(pin)) ? pinKey(pin) : normHex8(pin.id);
                const value = body.seed[seedId];
                const resetAt = manual.resetAt(profile);
                if (resetAt && !(body.seedTimes?.[seedId] > resetAt)) continue;
                if (pin.c === 'encounters' && !Object.hasOwn(marks,pinKey(pin)) && !Object.hasOwn(statuses,pinKey(pin))) {
                  const status = body.seedEncounterStatuses?.[seedId];
                  if (manual.validStatus(status) && typeof value === 'boolean' && value === (status === 2)) {
                    statuses[pinKey(pin)] = status;
                    marks[pinKey(pin)] = value;
                    imported = encounterContextChanged = true;
                  } else if (status === undefined && typeof value === 'boolean') {
                    // Legacy boolean browser record: only an explicit manual checkmark.
                    marks[pinKey(pin)] = value;
                    imported = encounterContextChanged = true;
                  }
                } else if (pin.c !== 'encounters' && typeof value === 'boolean' && !Object.hasOwn(marks,pinKey(pin))) {
                  marks[pinKey(pin)] = value;
                  imported = true;
                }
              }
            }
            if (encounterGroups.reconcile(marks,statuses)) imported=encounterContextChanged=true;
            if (imported || manual.profile !== profile || sync !== manual.gameSync || !manual.has(profile,slot,sync)) {
              manual.save(profile, slot, sync, marks, false, statuses);
            }
          }
        } else {
          const id = canonical(normHex8(body.id));
          if (!id || (body.found !== undefined && typeof body.found !== 'boolean')) {
            return sendJson(res,400,{error:'Invalid pin or state'});
          }
          const pin = catalog.find(p => normHex8(p.id) === id) || catalog.find(p => pinKey(p) === id);
          if (!pin) return sendJson(res,404,{error:'Unknown pin'});
          const key = pinKey(pin);
          const isEncounter = pin.c === 'encounters';
          const typed = Object.hasOwn(body,'encounterStatus');
          if (typed && (!isEncounter || !manual.validStatus(body.encounterStatus) ||
              (body.found !== undefined && body.found !== (body.encounterStatus === 2)))) {
            return sendJson(res,400,{error:'Invalid encounter status'});
          }
          // Present-day Native and Dashboard writes carry the exact snapshot
          // generation; matching profile+slot alone does not survive reset/ABA.
          // Original Native identifies itself on the wire. If an old Full
          // executable is paired with this server, refuse its unscoped edit
          // rather than leaking it into the current slot/profile. Unversioned
          // boolean HTTP remains for legacy non-Native callers.
          const nativeWriter=/^LootGoblinOverlay(?:\/|$)/i.test(req.headers['user-agent'] || '');
          const scoped=typed || nativeWriter || Object.hasOwn(body,'scopeVersion');
          if (scoped && (!manual.validProfile(body.profile) || !Object.hasOwn(body,'slot') ||
              typeof body.gameSync !== 'boolean' || typeof body.scopeVersion !== 'string' ||
              !body.scopeVersion || body.scopeVersion.length>256)) {
            return sendJson(res,400,{error:'Manual mark requires active profile and save scope'});
          }
          if (scoped && body.scopeVersion !== scopeVersion) {
            return sendJson(res,409,{error:'Manual scope changed'});
          }
          const encounterGroup = isEncounter ? encounterGroups.byPin.get(pin.id) : null;
          const affectedIds = isEncounter ? encounterGroups.affected(pin.id) : null;
          const existing = isEncounter ? encounterGroups.effectiveStatus(pin.id,marks,statuses,encounterAutoStates,sync) : null;
          const encounterStatus = isEncounter ? (typed ? body.encounterStatus :
            typeof body.found === 'boolean' ? (body.found ? 2 : 0) : (existing === 2 ? 0 : 2)) : null;
          const found = isEncounter ? encounterStatus === 2 :
            body.found ?? !buildOverlayPinsList({isFull:true}).find(p=>p.id === pin.id)?.f;
          if (isEncounter) encounterGroups.setStatus(pin.id,encounterStatus,marks,statuses);
          else marks[key]=found;
          const eventFields=isEncounter?{encounterStatus,affectedIds,
            ...(encounterGroup?{encounterGroupId:encounterGroup.id}: {})}: {};
          result = {ok:true,id:pin.id,found,scopeVersion,...eventFields};
          manual.save(profile, slot, sync, marks, false, statuses);
          broadcast({type:'overlay_manual_toggle', profile, slot, gameSync:sync, id:pin.id, key, found,
            scopeVersion, ...eventFields, ts:Date.now()});
        }
        if (context && (body.reset === true || encounterContextChanged || previousProfile !== profile || previousSync !== sync)) {
          scopeVersion = generateScopeVersion();
          broadcast({type:'overlay_manual_context', profile, slot, gameSync:sync, scopeVersion});
        }
        invalidateOverlayPinsCache();
        broadcastSse('overlay_pins_refresh', {ts:Date.now()});
        if (overlayMode === 'native') void syncNativeInGameBlips(false);
        if (context) {
          if (previousProfile!==profile) {
            if (filterIndex>=0) {
              const resetConfig=normalizeOverlayConfig({...overlayConfig,preset:'collectibles',
                syncFilters:false,activeCategories:[],hideFound:false});
              saveConfig({overlayConfig:resetConfig},options.configPath);
              overlayConfig=resetConfig;
              void syncNativeInGameBlips(false);
            }
            updateFilterLibrary([]);
          }
          sendJson(res,200,{ok:true,profile,slot,gameSync:sync,scopeVersion,resetAt:manual.resetAt(profile),marks:manual.current(slot),encounterStatuses:manual.currentEncounters(slot),
            encounterGroups:encounterGroups.publicGroups,encounterGroupStates:encounterAutoStates});
        } else {
          sendJson(res,200,result);
        }
      } catch (err) {
        console.error('[manual] Could not update overlay marks:', err.message);
        sendJson(res,500,{ok:false,error:'Could not save manual progress'});
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/overlay/stream') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.write(
        `event: init\ndata: ${JSON.stringify({
          mode: overlayMode,
          mapOpen: gameMapOpen,
          nativeBlipsActive,
          runtimeCapabilities: runtimeCaps.snapshot(),
          config: remote ? overlayConfig : drawerConfig(),
          notifications: notificationEngine.getConfig(),
          waypoint: activeWaypoint || null,
          telemetry: lastTelemetry ? { x: lastTelemetry.x, y: lastTelemetry.y, mapOpen: gameMapOpen } : null,
        })}\n\n`
      );
      sseClients.add(res);
      const pingTimer = setInterval(() => {
        try {
          if (!res.writableNeedDrain) res.write(': ping\n\n');
        } catch {
          clearInterval(pingTimer);
          sseClients.delete(res);
        }
      }, 20000);
      if (typeof pingTimer.unref === 'function') pingTimer.unref();
      req.on('close', () => {
        clearInterval(pingTimer);
        sseClients.delete(res);
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/mock/toggle') {
      try {
        const body = await readJsonBody(req);
        const desired = typeof body.running === 'boolean' ? body.running : !mockRunning;
        if (desired && !mockRunning) {
          const activeUdp = udpSocket.address() ? udpSocket.address().port : udpPort;
          mockRunner = startMockPlayer({ host: '127.0.0.1', udpPort: activeUdp, intervalMs: 150 });
          mockRunning = true;
        } else if (!desired && mockRunning) {
          if (mockRunner) mockRunner.stop();
          mockRunner = null;
          mockRunning = false;
        }
        sendJson(res, 200, { ok: true, running: mockRunning });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'GET' && !pathname.startsWith('/api/')) {
      serveDashboardStatic(req, res, pathname);
      return;
    }

    sendJson(res, 404, { error: 'Endpoint not found', path: pathname });
  });

  function start() {
    return new Promise((resolve, reject) => {
      let pending = 3;
      let settled = false;

      const onError = (err) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      };

      const onReady = () => {
        pending -= 1;
        if (pending === 0 && !settled) {
          settled = true;
          const actualPort = httpServer.address().port;
          // Browser profiles and filters belong to an origin. Reuse a fallback on restart.
          if (autoPort && actualPort !== (initialCfg.dashboardPort || DEFAULT_HTTP_PORT)) {
            try { saveConfig({dashboardPort:actualPort},options.configPath); }
            catch (err) { console.warn('[server] Could not remember dashboard port:',err.message); }
          }
          scheduleLocationReport();
          if (enableSaveWatcher) {
            saveWatcher.start();
          }
          if (enableAutoPluginSync) {
            const syncRes = runAutoPluginSync(false);
            if (syncRes.status === 'updated' && syncRes.updatedFiles.length > 0) {
              console.log(`[plugin-sync] Auto-updated (${syncRes.runtimeMode}): ${syncRes.updatedFiles.join(', ')}`);
            } else if (syncRes.status === 'locked' && syncRes.lockedFiles.length > 0) {
              console.log(`[plugin-sync] Pending game close to update: ${syncRes.lockedFiles.map((f) => f.file).join(', ')}`);
            }
          }
          loadExtendedCatalog()
            .then(() => {
              overlayCatalogCache = null;
              broadcastSse('overlay_pins_refresh', { ts: Date.now() });
              if (overlayMode === 'native') void syncNativeInGameBlips(false);
            })
            .catch(() => {});
          resolve({
            host,
            httpPort: httpServer.address().port,
            wsPort: wss.address().port,
            udpPort: udpSocket.address().port,
          });
        }
      };

      const ports = autoPort ? Array.from({length:10},(_,i)=>DEFAULT_HTTP_PORT+i) : [httpPort];
      if (autoPort && ports.includes(initialCfg.dashboardPort)) {
        ports.splice(ports.indexOf(initialCfg.dashboardPort),1);
        ports.unshift(initialCfg.dashboardPort);
      }

      const isLoopbackPortFree = (port) => new Promise((resolveProbe) => {
        const probe = net.createServer();
        probe.once('error', () => resolveProbe(false));
        probe.once('listening', () => probe.close(() => resolveProbe(true)));
        probe.listen({ port, host: '127.0.0.1', exclusive: true });
      });

      const listenNextPort = async () => {
        while (ports.length > 0) {
          const candidate = ports.shift();
          if (autoPort && bindHost === '0.0.0.0' && candidate > 0) {
            const free = await isLoopbackPortFree(candidate);
            if (!free && ports.length > 0) continue;
          }
          if (!settled) {
            httpServer.listen(candidate, bindHost);
          }
          return;
        }
      };

      const onHttpError = err => {
        if (!settled && ports.length && ['EADDRINUSE','EACCES'].includes(err.code)) {
          void listenNextPort();
        } else onError(err);
      };
      httpServer.on('error',onHttpError);
      httpServer.once('listening',()=>{
        httpServer.off('error',onHttpError);
        onReady();
      });
      udpSocket.once('error', onError);

      void listenNextPort();
      if (autoWsPort) {
        const wsPorts = Array.from({ length: 10 }, (_, i) => DEFAULT_WS_PORT + i);
        const startNextWs = async () => {
          while (wsPorts.length > 0 && !settled) {
            const candidate = wsPorts.shift();
            if (bindHost === '0.0.0.0') {
              const free = await isLoopbackPortFree(candidate);
              if (!free && wsPorts.length > 0) continue;
            }
            const nextWss = createWsServer(candidate);
            const onWsErr = (err) => {
              try { nextWss.close(); } catch {}
              if (!settled && wsPorts.length > 0 && ['EADDRINUSE', 'EACCES'].includes(err.code)) {
                void startNextWs();
              } else {
                onError(err);
              }
            };
            nextWss.once('error', onWsErr);
            nextWss.once('listening', () => {
              nextWss.off('error', onWsErr);
              wss = nextWss;
              onReady();
            });
            if (nextWss.address()) {
              nextWss.off('error', onWsErr);
              wss = nextWss;
              onReady();
            }
            return;
          }
          if (!settled) onError(new Error('No free WebSocket port in 8765-8774'));
        };
        void startNextWs();
      } else {
        wss.once('error', onError);
        if (wss.address()) {
          onReady();
        } else {
          wss.once('listening', onReady);
        }
      }
      udpSocket.bind(udpPort, host, onReady);
    });
  }

  async function stop() {
    clearTimeout(reportTimer);
    reportTimer = null;
    cancelExitOnWindowClose();
    if (lastNativeBlipSyncKey || nativeBlipsActive > 0) {
      lastNativeBlipSyncKey = '';
      nativeBlipsActive = 0;
      await Promise.race([
        sendCommandToPlugin({ cmd: 'clear_overlay_blips' }),
        new Promise((r) => setTimeout(r, 250)),
      ]);
    }
    if (pluginSyncRetryTimer) {
      clearInterval(pluginSyncRetryTimer);
      pluginSyncRetryTimer = null;
    }
    if (mockRunner) {
      mockRunner.stop();
      mockRunner = null;
      mockRunning = false;
    }
    saveWatcher.stop();
    for (const sse of sseClients) {
      try {
        sse.end();
      } catch {
        // ignore
      }
    }
    sseClients.clear();
    const closers = [
      new Promise((resolve) => {
        if (!wss) {
          resolve();
          return;
        }
        for (const client of wss.clients) {
          try {
            client.terminate();
          } catch {
            // ignore
          }
        }
        wss.close(() => resolve());
      }),
      new Promise((resolve) => {
        httpServer.close(() => resolve());
      }),
      new Promise((resolve) => {
        try {
          udpSocket.close(() => resolve());
        } catch {
          resolve();
        }
      }),
    ];
    return Promise.all(closers);
  }

  return {
    start,
    stop,
    refreshMapCatalogs,
    httpServer,
    get wss() { return wss; },
    udpSocket,
    get saveWatcher() { return saveWatcher; },
    dataCatalog,
    getCalibration: () => calibration,
    getProgressSnapshot,
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const noBrowser = args.includes('--no-browser') || process.env.NO_BROWSER === '1';
  const cfg = loadConfig();
  const bindHost = cfg.lanAccess !== false ? '0.0.0.0' : DEFAULT_HOST;
  const srv = createServer({ bindHost });
  srv
    .start()
    .then((info) => {
      const localUrl = `http://127.0.0.1:${info.httpPort}`;
      const lanInfo = getLanUrls(info.httpPort, info.wsPort);
      console.log(`[server] HTTP API + Dashboard: ${localUrl}`);
      if (lanInfo.lan.length > 0) {
        console.log(`[server] Phone/Tablet LAN URL: ${lanInfo.primaryLanUrl}`);
      }
      console.log(`[server] WebSocket broadcast : ws://127.0.0.1:${info.wsPort}`);
      console.log(`[server] UDP telemetry ingest: udp://${info.host}:${info.udpPort}`);

      if (!noBrowser && cfg.autoOpenBrowser !== false) {
        console.log(`[server] Opening browser at ${localUrl} ...`);
        openBrowser(localUrl);
      }

      // Silent background map-data update check (max once per 12 hours, safe offline)
      setTimeout(() => {
        checkAndUpdateMapData({ force: false })
          .then((res) => {
            if (res && res.updated) {
              srv.refreshMapCatalogs();
              console.log('[updater] Fresh map data downloaded:\n' + res.output);
            }
          })
          .catch(() => {});
      }, 5000).unref();
    })
    .catch((err) => {
      console.error(`[server] Failed to start: ${err.message}`);
      process.exit(1);
    });

  const shutdown = () => {
    srv.stop().finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = {
  createServer,
  DEFAULT_HOST,
  DEFAULT_HTTP_PORT,
  DEFAULT_WS_PORT,
  DEFAULT_UDP_PORT,
};
