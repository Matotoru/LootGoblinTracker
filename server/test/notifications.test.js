'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { WebSocket } = require('ws');
const net = require('node:net');

const { createServer } = require('../index');
const { loadDataCatalog } = require('../catalog');
const { createNotificationEngine, normalizeNotificationConfig } = require('../notifications');

function nextMessage(ws, predicate, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Timed out waiting for WS message'));
    }, timeoutMs);
    function onMsg(buf) {
      let msg;
      try {
        msg = JSON.parse(buf.toString('utf8'));
      } catch {
        return;
      }
      if (predicate(msg)) {
        cleanup();
        resolve(msg);
      }
    }
    function cleanup() {
      clearTimeout(timer);
      ws.off('message', onMsg);
    }
    ws.on('message', onMsg);
  });
}

test('NotificationEngine suppresses duplicates on initial save, bulk snapshot, and re-pickups', () => {
  const catalog = loadDataCatalog();
  const progress = new Map();
  let savedCfg = {};
  const engine = createNotificationEngine({
    catalog,
    getExtendedCatalog: () => ({}),
    getProgressMap: () => progress,
    loadSettings: () => savedCfg,
    saveSettings: (c) => { savedCfg = c; },
  });

  // 1. Initial save load must emit 0 notifications
  progress.set('d45befc0', { hash: 'd45befc0', category: 'collectibles', source: 'save_parser', collected: true });
  const initEvents = engine.evaluateNewItems(
    [{ hash: 'd45befc0', category: 'collectibles', name: 'Flamingo 1' }],
    { source: 'save_parser', isInitialSave: true }
  );
  assert.equal(initEvents.length, 0);

  // 2. Bulk runtime_hook (>5 items) must emit 0 notifications
  const bulk = Array.from({ length: 8 }, (_, i) => ({ hash: `aaaa000${i}`, category: 'collectibles' }));
  assert.equal(engine.evaluateNewItems(bulk, { source: 'runtime_hook' }).length, 0);

  // 3. Re-pickup of already seeded hash emits 0 notifications
  assert.equal(
    engine.evaluateNewItems([{ hash: 'd45befc0', category: 'collectibles' }], { source: 'collectible_pickup' }).length,
    0
  );

  // 4. Genuine new live pickup emits 1 notification with photo & flamingo progress
  const flamHashes = Object.keys(require('../collection_details.json').flamingos.items);
  const targetHash = flamHashes.find((h) => h !== 'd45befc0');
  progress.set(targetHash, { hash: targetHash, category: 'collectibles', source: 'collectible_pickup', collected: true });
  const liveEvents = engine.evaluateNewItems(
    [{ hash: targetHash, category: 'collectibles', name: 'Flamingo 2' }],
    { source: 'collectible_pickup' }
  );
  assert.equal(liveEvents.length, 1);
  assert.equal(liveEvents[0].type, 'live_notification');
  assert.equal(liveEvents[0].kind, 'item');
  assert.equal(liveEvents[0].collectionKey, 'flamingos');
  assert.equal(liveEvents[0].done, 2);
  assert.equal(liveEvents[0].total, 125);
  assert.match(liveEvents[0].image, /^\/api\/gallery\//);

  // 5. Completing remaining items triggers collection_complete once
  const remaining = flamHashes.filter((h) => h !== 'd45befc0' && h !== targetHash);
  const lastHash = remaining[remaining.length - 1];
  for (const h of remaining.slice(0, -1)) {
    progress.set(h, { hash: h, category: 'collectibles', source: 'save_parser', collected: true });
    engine.seedBaseline([{ hash: h }]);
  }
  progress.set(lastHash, { hash: lastHash, category: 'collectibles', source: 'collectible_pickup', collected: true });
  const completeEvents = engine.evaluateNewItems(
    [{ hash: lastHash, category: 'collectibles' }],
    { source: 'collectible_pickup' }
  );
  assert.equal(completeEvents.length, 2);
  assert.equal(completeEvents[1].kind, 'collection_complete');
  assert.equal(completeEvents[1].done, 125);
  assert.equal(completeEvents[1].total, 125);

  // 6. Disabled notifications emit nothing, even for fresh hashes
  engine.updateConfig({ enabled: false, durationMs: 999999, position: 'invalid' });
  assert.deepEqual(normalizeNotificationConfig(engine.getConfig()), {
    enabled: false,
    position: 'top-right',
    size: 'medium',
    durationMs: 15000,
    sound: true,
    collectionComplete: true,
  });
  assert.equal(
    engine.evaluateNewItems([{ hash: 'bbbb1111', category: 'collectibles' }], { source: 'collectible_pickup' }).length,
    0
  );

  // 7. Slot change resets baseline and keeps next initial save silent
  engine.updateConfig({ enabled: true });
  engine.resetForSlot();
  assert.equal(
    engine.evaluateNewItems([{ hash: 'd45befc0', category: 'collectibles' }], { source: 'save_parser' }).length,
    0
  );
});

test('Live notifications HTTP + WebSocket routes and UDP pickup broadcast work end-to-end', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lgm-notif-'));
  const srv = createServer({
    host: '127.0.0.1',
    httpPort: 0,
    wsPort: 0,
    udpPort: 0,
    commandUdpPort: 0,
    configPath: path.join(tmpDir, 'config.json'),
    calibrationPath: path.join(tmpDir, 'calibration.json'),
    enableSaveWatcher: false,
    enableAutoPluginSync: false,
  });

  const info = await srv.start();
  const baseUrl = `http://127.0.0.1:${info.httpPort}`;
  const ws = new WebSocket(`ws://127.0.0.1:${info.wsPort}`, { origin: baseUrl });

  try {
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });

    // Page routes return HTML for notifications, map-overlay, and standalone collection
    const pageRes = await fetch(`${baseUrl}/notifications`);
    assert.equal(pageRes.status, 200);
    const html = await pageRes.text();
    assert.match(html, /LootGoblin Live Notifications/);

    const mapOvRes = await fetch(`${baseUrl}/map-overlay`);
    assert.equal(mapOvRes.status, 200);
    const mapOvHtml = await mapOvRes.text();
    assert.match(mapOvHtml, /LootGoblin Map Overlay/);

    const colPageRes = await fetch(`${baseUrl}/collection`);
    assert.equal(colPageRes.status, 200);
    const colHtml = await colPageRes.text();
    assert.match(colHtml, /id="screen-gallery"/);

    // Config GET & POST persist + clamp + broadcast
    const cfgGet = await (await fetch(`${baseUrl}/api/notifications/config`)).json();
    assert.equal(cfgGet.ok, true);
    assert.equal(cfgGet.config.position, 'top-right');

    const cfgWsPromise = nextMessage(ws, (m) => m.type === 'notification_config');
    const cfgPost = await (
      await fetch(`${baseUrl}/api/notifications/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: baseUrl },
        body: JSON.stringify({ position: 'bottom-left', size: 'large', durationMs: 7000, sound: false }),
      })
    ).json();
    assert.equal(cfgPost.ok, true);
    assert.equal(cfgPost.config.position, 'bottom-left');
    assert.equal(cfgPost.config.size, 'large');
    assert.equal(cfgPost.config.durationMs, 7000);
    assert.equal(cfgPost.config.sound, false);
    const cfgWs = await cfgWsPromise;
    assert.equal(cfgWs.config.position, 'bottom-left');

    // Test endpoint broadcasts item and 100% completion events
    const testItemWsPromise = nextMessage(ws, (m) => m.type === 'live_notification' && m.kind === 'item');
    const testItemRes = await (
      await fetch(`${baseUrl}/api/notifications/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: baseUrl },
        body: JSON.stringify({ complete: false }),
      })
    ).json();
    assert.equal(testItemRes.ok, true);
    const testItemWs = await testItemWsPromise;
    assert.equal(testItemWs.isTest, true);
    assert.match(testItemWs.image, /^\/api\/gallery\//);

    const test100WsPromise = nextMessage(ws, (m) => m.type === 'live_notification' && m.kind === 'collection_complete');
    await fetch(`${baseUrl}/api/notifications/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ complete: true }),
    });
    const test100Ws = await test100WsPromise;
    assert.equal(test100Ws.done, 125);
    assert.equal(test100Ws.total, 125);

    // Real UDP collectible_pickup triggers live_notification on WS
    const udpSock = dgram.createSocket('udp4');
    const pickupWsPromise = nextMessage(
      ws,
      (m) => m.type === 'live_notification' && !m.isTest && m.hash === 'f5c1978a'
    );
    const packet = Buffer.from(
      JSON.stringify({
        type: 'progress_update',
        source: 'collectible_pickup',
        category: 'collectibles',
        native_id: '0xB2C37E9607C2C225', // exact reviewed per-item native, not an untyped observation
        item_hash: '0xf5c1978a',
        item_name: 'Cocaine Flamingo #2',
        pos: { x: 100, y: 200, z: 10 },
      }),
      'utf8'
    );
    await new Promise((resolve, reject) => {
      udpSock.send(packet, info.udpPort, '127.0.0.1', (err) => {
        udpSock.close();
        if (err) reject(err);
        else resolve();
      });
    });
    const pickupWs = await pickupWsPromise;
    assert.equal(pickupWs.collectionKey, 'flamingos');
    assert.equal(pickupWs.done, 1);
    assert.equal(pickupWs.total, 125);
  } finally {
    ws.terminate();
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Auto-port skips loopback-occupied ports when binding 0.0.0.0 (e.g. Steam CEF on 127.0.0.1:8080)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lgm-port-'));
  // Ensure 127.0.0.1:8080 is held if not already occupied on this host
  let blocker = null;
  let blockerPort = null;
  try {
    await new Promise((resolve) => {
      const s = net.createServer();
      s.once('error', () => resolve());
      s.once('listening', () => {
        blocker = s;
        blockerPort = 8080;
        resolve();
      });
      s.listen({ port: 8080, host: '127.0.0.1', exclusive: true });
    });

    const srv = createServer({
      bindHost: '0.0.0.0',
      wsPort: 0,
      udpPort: 0,
      commandUdpPort: 0,
      configPath: path.join(tmpDir, 'config.json'),
      calibrationPath: path.join(tmpDir, 'calibration.json'),
      enableSaveWatcher: false,
      enableAutoPluginSync: false,
    });
    try {
      const info = await srv.start();
      assert.notEqual(info.httpPort, 8080, 'Server must skip 8080 when 127.0.0.1:8080 is occupied');
      const healthRes = await fetch(`http://127.0.0.1:${info.httpPort}/api/health`);
      assert.equal(healthRes.status, 200);
      const h = await healthRes.json();
      assert.equal(h.status, 'ok');
    } finally {
      await srv.stop();
    }
  } finally {
    if (blocker) {
      await new Promise((r) => blocker.close(r));
    }
    if (blockerPort) {
      // cleaned up
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Overlay state, mode switch, config, pins, SSE stream, and map_open telemetry work end-to-end', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lgm-ov-'));
  const srv = createServer({
    host: '127.0.0.1',
    httpPort: 0,
    wsPort: 0,
    udpPort: 0,
    commandUdpPort: 0,
    configPath: path.join(tmpDir, 'config.json'),
    calibrationPath: path.join(tmpDir, 'calibration.json'),
    enableSaveWatcher: false,
    enableAutoPluginSync: false,
  });

  const info = await srv.start();
  const baseUrl = `http://127.0.0.1:${info.httpPort}`;
  const ws = new WebSocket(`ws://127.0.0.1:${info.wsPort}`, { origin: baseUrl });

  try {
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });

    const st0 = await (await fetch(`${baseUrl}/api/overlay/state`)).json();
    assert.equal(st0.ok, true);
    assert.equal(st0.mode, 'companion');
    assert.equal(st0.mapOpen, false);
    assert.equal(st0.notifications.enabled, true);

    const modeWsPromise = nextMessage(ws, (m) => m.type === 'overlay_mode');
    const modeRes = await (
      await fetch(`${baseUrl}/api/overlay/mode`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: baseUrl },
        body: JSON.stringify({ mode: 'native' }),
      })
    ).json();
    assert.equal(modeRes.ok, true);
    assert.equal(modeRes.mode, 'native');
    assert.equal((await modeWsPromise).mode, 'native');

    const bareOriginRes = await fetch(`${baseUrl}/api/overlay/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1' },
      body: JSON.stringify({ preset: 'standouts' }),
    });
    assert.equal(bareOriginRes.status, 403);

    const cfgRes = await (
      await fetch(`${baseUrl}/api/overlay/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: baseUrl },
        body: JSON.stringify({ preset: 'standouts', hideFound: true, offsetX: 40, scale: 1.15 }),
      })
    ).json();
    assert.equal(cfgRes.ok, true);
    assert.equal(cfgRes.config.preset, 'standouts');
    assert.equal(cfgRes.config.hideFound, true);
    assert.equal(cfgRes.config.offsetX, 40);
    assert.equal(cfgRes.config.scale, 1.15);

    const standoutPinsRes = await (await fetch(`${baseUrl}/api/overlay/pins`)).json();
    assert.equal(standoutPinsRes.ok, true);
    assert.ok(standoutPinsRes.pins.length > 200, `Expected > 200 standout pins, got ${standoutPinsRes.pins.length}`);
    assert.ok(standoutPinsRes.pins.every((p) => p.c === 'standouts'));

    await fetch(`${baseUrl}/api/overlay/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ preset: 'weapons' }),
    });
    const weaponPinsRes = await (await fetch(`${baseUrl}/api/overlay/pins`)).json();
    assert.ok(weaponPinsRes.pins.length > 100, `Expected > 100 unique weapon pins, got ${weaponPinsRes.pins.length}`);
    assert.ok(weaponPinsRes.pins.every((p) => p.c === 'unique-weapons'));

    const fullPinsRes = await (await fetch(`${baseUrl}/api/overlay/pins?full=1`)).json();
    assert.equal(fullPinsRes.ok, true);
    assert.ok(fullPinsRes.pins.length > 2000, `Expected full overlay catalog > 2000, got ${fullPinsRes.pins.length}`);
    assert.ok(fullPinsRes.pins.some((p) => p.c === 'flamingos' && p.id && Number.isFinite(p.wx)));
    assert.ok(fullPinsRes.pins.some((p) => p.c === 'street-art'));
    assert.ok(fullPinsRes.pins.some((p) => String(p.c).startsWith('cardset:')));
    assert.ok(fullPinsRes.pins.some((p) => p.c === 'yellow-loot-boxes'));

    // Verify SSE stream sends init event
    const ac = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/overlay/stream`, { signal: ac.signal });
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body.getReader();
    const firstChunk = new TextDecoder().decode((await reader.read()).value);
    assert.match(firstChunk, /event: init/);
    assert.match(firstChunk, /"mode":"native"/);
    ac.abort();

    // Verify UDP telemetry map_open triggers WS map_open event
    const mapWsPromise = nextMessage(ws, (m) => m.type === 'map_open');
    const udpSock = dgram.createSocket('udp4');
    const pkt = Buffer.from(
      JSON.stringify({
        type: 'telemetry',
        pos: { x: 10, y: 20, z: 5 },
        heading_rad: 0,
        in_vehicle: false,
        map_open: true,
        zone_hash: '0x00000000',
      }),
      'utf8'
    );
    await new Promise((resolve, reject) => {
      udpSock.send(pkt, info.udpPort, '127.0.0.1', (err) => {
        udpSock.close();
        if (err) reject(err);
        else resolve();
      });
    });
    assert.equal((await mapWsPromise).mapOpen, true);
  } finally {
    ws.terminate();
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('server serves uncompressed map endpoints and auto-probes WebSocket port when 8765 is occupied', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-map-ws-test-'));
  const cfgPath = path.join(tmpDir, 'config.json');
  const statePath = path.join(tmpDir, 'state.json');

  // Occupy 8765 on 127.0.0.1 if not already held externally so autoWsPort must fall back to >= 8766
  let blocker = null;
  await new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve());
    s.once('listening', () => {
      blocker = s;
      resolve();
    });
    s.listen({ port: 8765, host: '127.0.0.1', exclusive: true });
  });

  const srv = createServer({
    httpPort: 0,
    udpPort: 0,
    configPath: cfgPath,
    calibrationPath: path.join(tmpDir, 'calibration.json'),
    statePath,
    // These are protocol/UI tests, not save or deployment tests. Never let
    // automatic discovery import a real slot between an HTTP mark and read.
    saveDirs: [],
    enableSaveWatcher: false,
    enableAutoPluginSync: false,
  });

  try {
    const info = await srv.start();
    assert.ok(info.wsPort >= 8766 && info.wsPort <= 8774, `Expected fallback wsPort in 8766..8774, got ${info.wsPort}`);

    const baseUrl = `http://127.0.0.1:${info.httpPort}`;
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');
    assert.equal(health.ports.ws, info.wsPort);

    const mmRes = await fetch(`${baseUrl}/api/map/minimap-data`);
    assert.equal(mmRes.status, 200);
    assert.equal(mmRes.headers.get('content-type'), 'application/vnd.lootgoblin.map');
    const mmBuf = Buffer.from(await mmRes.arrayBuffer());
    assert.equal(mmBuf.subarray(0, 4).toString('ascii'), 'SGMM');

    const wdRes = await fetch(`${baseUrl}/api/map/world-data`);
    assert.equal(wdRes.status, 200);
    assert.equal(wdRes.headers.get('content-type'), 'application/vnd.lootgoblin.map');
    const wdBuf = Buffer.from(await wdRes.arrayBuffer());
    assert.equal(wdBuf.subarray(0, 4).toString('ascii'), 'SGWD');
  } finally {
    await srv.stop();
    if (blocker) await new Promise((resolve) => blocker.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Native mode dispatches real in-game blip UDP commands (<= 48) and clears on off / companion', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-native-blips-'));
  const cfgPath = path.join(tmpDir, 'config.json');
  const statePath = path.join(tmpDir, 'state.json');

  const cmdSock = dgram.createSocket('udp4');
  const received = [];
  cmdSock.on('message', (buf) => {
    try {
      received.push(JSON.parse(buf.toString('utf8')));
    } catch {}
  });
  await new Promise((resolve) => cmdSock.bind(0, '127.0.0.1', resolve));
  const cmdPort = cmdSock.address().port;

  const srv = createServer({
    httpPort: 0,
    wsPort: 0,
    udpPort: 0,
    commandUdpPort: cmdPort,
    configPath: cfgPath,
    calibrationPath: path.join(tmpDir, 'calibration.json'),
    statePath,
    // These are protocol/UI tests, not save or deployment tests. Never let
    // automatic discovery import a real slot between an HTTP mark and read.
    saveDirs: [],
    enableSaveWatcher: false,
    enableAutoPluginSync: false,
  });

  const nextCmd = (pred, timeoutMs = 3000) => new Promise((resolve, reject) => {
    const existing = received.find(pred);
    if (existing) {
      received.splice(received.indexOf(existing), 1);
      resolve(existing);
      return;
    }
    const t = setTimeout(() => {
      cmdSock.off('message', onMsg);
      reject(new Error('Timeout waiting for UDP blip command'));
    }, timeoutMs);
    const onMsg = () => {
      const hit = received.find(pred);
      if (hit) {
        clearTimeout(t);
        cmdSock.off('message', onMsg);
        received.splice(received.indexOf(hit), 1);
        resolve(hit);
      }
    };
    cmdSock.on('message', onMsg);
  });

  try {
    const info = await srv.start();
    const baseUrl = `http://127.0.0.1:${info.httpPort}`;

    // Switch to Native mode with default minimapBlips: false -> clears stale engine blips instead of spamming HUD
    const defaultClearPromise = nextCmd((c) => c.cmd === 'clear_overlay_blips');
    const modeRes = await fetch(`${baseUrl}/api/overlay/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ mode: 'native' }),
    });
    assert.equal(modeRes.status, 200);
    await defaultClearPromise;

    // Opt in to minimapBlips: true -> expects set_overlay_blips capped at <= 40
    const setPromise = nextCmd((c) => c.cmd === 'set_overlay_blips');
    const optInRes = await fetch(`${baseUrl}/api/overlay/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ minimapBlips: true }),
    });
    assert.equal(optInRes.status, 200);
    const setCmd = await setPromise;
    assert.ok(Array.isArray(setCmd.blips) && setCmd.blips.length > 0 && setCmd.blips.length <= 40);

    // Switch preset to weapons (kind=2) + maxBlips=25 -> expects weapon blips capped at 25
    const weapPromise = nextCmd((c) => c.cmd === 'set_overlay_blips' && c.blips.some((b) => b[2] === 2));
    await fetch(`${baseUrl}/api/overlay/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ preset: 'weapons', maxBlips: 25, pinSize: 1.25 }),
    });
    const weapCmd = await weapPromise;
    assert.ok(weapCmd.blips.length > 0 && weapCmd.blips.length <= 25);
    assert.equal(weapCmd.scale, 1.25);

    // Plugin sends overlay_blips_ack over UDP -> /api/overlay/state exposes nativeBlipsActive
    const ackSock = dgram.createSocket('udp4');
    await new Promise((resolve, reject) => {
      ackSock.send(
        Buffer.from(JSON.stringify({ type: 'overlay_blips_ack', active: weapCmd.blips.length, bound: true })),
        info.udpPort,
        '127.0.0.1',
        (err) => {
          ackSock.close();
          if (err) reject(err);
          else resolve();
        }
      );
    });
    await new Promise((r) => setTimeout(r, 80));
    const stJson = await (await fetch(`${baseUrl}/api/overlay/state`)).json();
    assert.equal(stJson.nativeBlipsActive, weapCmd.blips.length);

    // Turning preset to 'off' -> sends clear_overlay_blips
    const clearPromise = nextCmd((c) => c.cmd === 'clear_overlay_blips');
    await fetch(`${baseUrl}/api/overlay/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ preset: 'off' }),
    });
    await clearPromise;

    // 3D Native Overlay API: /api/overlay/pins?full=1 includes icon keys (`ic`)
    const fullPinsRes = await fetch(`${baseUrl}/api/overlay/pins?full=1`);
    assert.equal(fullPinsRes.status, 200);
    const fullPinsJson = await fullPinsRes.json();
    assert.ok(fullPinsJson.count > 1000 && Array.isArray(fullPinsJson.pins));
    const flamPin = fullPinsJson.pins.find((p) => p.c === 'flamingos');
    assert.ok(flamPin && flamPin.ic === 'flamingo', `Expected flamingo iconKey, got ${flamPin?.ic}`);
    const weapPin = fullPinsJson.pins.find((p) => p.c === 'unique-weapons');
    assert.ok(weapPin && weapPin.ic === 'unique_weapon', `Expected unique_weapon iconKey, got ${weapPin?.ic}`);

    // syncFilters + activeCategories + clusterEnabled + syncDelayMs + minimapBlips persist
    const cfgSaveRes = await fetch(`${baseUrl}/api/overlay/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({
        preset: 'collectibles',
        syncFilters: true,
        activeCategories: ['flamingos', 'watches'],
        clusterEnabled: true,
        syncDelayMs: 35,
        minimapBlips: true,
      }),
    });
    const cfgSaveJson = await cfgSaveRes.json();
    assert.equal(cfgSaveJson.ok, true);
    assert.equal(cfgSaveJson.config.syncFilters, true);
    assert.deepEqual(cfgSaveJson.config.activeCategories, ['flamingos', 'watches']);
    assert.equal(cfgSaveJson.config.clusterEnabled, true);
    assert.equal(cfgSaveJson.config.syncDelayMs, 35);

    // Turning minimapBlips: false dispatches clear_overlay_blips even when preset !== 'off'
    const clearMiniPromise = nextCmd((c) => c.cmd === 'clear_overlay_blips');
    await fetch(`${baseUrl}/api/overlay/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ minimapBlips: false }),
    });
    await clearMiniPromise;

    // POST /api/overlay/pin-toggle updates pin found flag and broadcasts overlay_manual_toggle via WS
    const wsClient = new WebSocket(`ws://127.0.0.1:${info.wsPort}`, { origin: baseUrl });
    await new Promise((resolve, reject) => {
      wsClient.once('open', resolve);
      wsClient.once('error', reject);
    });
    const toggleBroadcast = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Timeout waiting for overlay_manual_toggle WS event')), 3000);
      wsClient.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString('utf8'));
          if (msg.type === 'overlay_manual_toggle' && msg.id === flamPin.id) {
            clearTimeout(t);
            resolve(msg);
          }
        } catch {}
      });
    });

    const toggleRes = await fetch(`${baseUrl}/api/overlay/pin-toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ id: flamPin.id, found: true }),
    });
    assert.equal(toggleRes.status, 200);
    const toggleJson = await toggleRes.json();
    assert.equal(toggleJson.ok, true);
    assert.equal(toggleJson.found, true);

    const wsEvt = await toggleBroadcast;
    assert.equal(wsEvt.found, true);

    const afterTogglePins = await (await fetch(`${baseUrl}/api/overlay/pins?full=1`)).json();
    const updatedFlam = afterTogglePins.pins.find((p) => p.id === flamPin.id);
    assert.equal(updatedFlam?.f, 1);

    await fetch(`${baseUrl}/api/overlay/pin-toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ id: flamPin.id, found: false }),
    });
    wsClient.close();
  } finally {
    await srv.stop();
    await new Promise((resolve) => cmdSock.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
