'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { WebSocket } = require('ws');

const { createServer } = require('../index');
const {
  ALLOWED_LIVE_ACTION_SUBCATS,
  createLiveActionMatcher,
} = require('../live_action_matcher');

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

test('createLiveActionMatcher loads real pin datasets for all 9 categories', () => {
  const matcher = createLiveActionMatcher();
  const pins = matcher.getPins();
  const counts = {};
  for (const p of pins) {
    counts[p.subcat] = (counts[p.subcat] || 0) + 1;
  }
  for (const subcat of ALLOWED_LIVE_ACTION_SUBCATS) {
    assert.ok((counts[subcat] || 0) > 0, `Expected real pins for ${subcat}, got ${counts[subcat]}`);
  }
  const ids = new Set(pins.map(p => p.id));
  const rawBoxes = require('../../vendor/gta6-weapons-data/extra_pois.json').filter(p=>p.subcat==='yellow-loot-boxes');
  const refreshed = rawBoxes.some(p=>p.id==='yellow-loot-box-1002');
  if (refreshed) {
    for (let n = 985; n <= 1002; ++n) assert.ok(ids.has('yellow-loot-box-' + n));
    for (const n of [140, 146]) assert.ok(!ids.has('yellow-loot-box-' + n));
    for (const n of [442, 443]) assert.ok(ids.has('hidden-package-' + n));
  }
  assert.equal(rawBoxes.length,1078);
  assert.equal(counts['yellow-loot-boxes'],1601);
  assert.equal(new Set(rawBoxes.map(p=>p.id)).size,1078);
  const {canonical} = require('../../dashboard/pin_aliases');
  const resolved = require('../live_action_matcher').mapExtras(require('../../vendor/gta6-weapons-data/extra_pois.json'));
  const automatic = new Map();
  for (const p of rawBoxes) {
    if (ids.has(canonical(p.id))) continue;
    const matches = resolved.filter(q=>q.subcat===p.subcat && q.name===p.name && q.desc===p.desc &&
      q.screenshotUrl===p.screenshotUrl && Math.hypot(q.wx-p.wx,q.wy-p.wy)<4);
    assert.equal(matches.length,1,p.id);
    assert.ok(ids.has(matches[0].id),p.id);
    automatic.set(p.id,matches[0].id);
  }
  assert.equal(automatic.size,42);
  assert.equal(new Set(automatic.values()).size,42);
  assert.equal(automatic.get('yellow-loot-box-1082'),'yellow_box_cde4016d');
  assert.ok(rawBoxes.filter(p=>p.id!==canonical(p.id)).every(p=>!ids.has(p.id)));
  const seed = require('../map_coordinates.json');
  const allBoxes = new Set([...Object.keys(seed.boxes),...Object.keys(seed.additional),...rawBoxes.map(p=>automatic.get(p.id) || canonical(p.id))]);
  assert.equal(counts['yellow-loot-boxes'],allBoxes.size);
  assert.ok(ids.has('yellow_box_48d7f431'));
  const oldScoops = require('../../vendor/save-garage/ui/map/places.json').pts.scoops.id;
  assert.equal(oldScoops.length, 309);
  assert.ok(oldScoops.every(id=>ids.has(id)));
  assert.equal(new Set(pins.filter(p=>p.subcat==='scoops').map(p=>p.id)).size,413);
  assert.equal(counts['scoops'], 413);
  assert.ok(ids.has('hidden-package-451'));
  assert.equal(counts['hidden-packages'], 374);
  assert.equal(counts['clothing-pickups'], 87);
  assert.equal(counts['bottles'], 6);
  assert.equal(counts['playlists'], 7);
  assert.equal(counts['murals'], 5);
  assert.equal(counts['effigies'], 9);
  assert.ok(counts['treasures'] >= 1, 'Expected treasures pins');
});

test('matchLiveActionPickup enforces strict spatial, ambiguity, dedup, and anti-encounter guards', () => {
  const matcher = createLiveActionMatcher({
    pins: [
      { id: 'box-1', subcat: 'yellow-loot-boxes', name: 'Box 1', wx: 100, wy: 200 },
      { id: 'stacked-a', subcat: 'yellow-loot-boxes', name: 'Stacked A', wx: 500, wy: 500 },
      { id: 'stacked-b', subcat: 'yellow-loot-boxes', name: 'Stacked B', wx: 502, wy: 500 },
      { id: 'bottle-1', subcat: 'bottles', name: 'Bottle 1', wx: -300, wy: 450 },
    ],
  });

  // 1. Exact match within radius
  const hit = matcher.matchLiveActionPickup({ x: 101.5, y: 201, subcats: ['yellow-loot-boxes'], radius: 9 });
  assert.ok(hit);
  assert.equal(hit.id, 'box-1');
  assert.equal(hit.subcat, 'yellow-loot-boxes');

  // 2. Skip already collected pin
  const already = new Set(['box-1']);
  assert.equal(
    matcher.matchLiveActionPickup({ x: 101.5, y: 201, subcats: ['yellow-loot-boxes'], radius: 9 }, already),
    null
  );

  // 3. Out of radius rejected
  assert.equal(
    matcher.matchLiveActionPickup({ x: 120, y: 200, subcats: ['yellow-loot-boxes'], radius: 9 }),
    null
  );

  // 4. Ambiguous pair (> 4m away and d0 * 1.5 > d1) rejected
  assert.equal(
    matcher.matchLiveActionPickup({ x: 495, y: 500, subcats: ['yellow-loot-boxes'], radius: 12 }),
    null
  );

  // 5. Close unambiguous stacked target (<= 4m and nearer) picks nearest, then second on repeat
  const stackHit1 = matcher.matchLiveActionPickup({ x: 500.2, y: 500, subcats: ['yellow-loot-boxes'], radius: 9 });
  assert.equal(stackHit1?.id, 'stacked-a');
  const stackHit2 = matcher.matchLiveActionPickup(
    { x: 501.8, y: 500, subcats: ['yellow-loot-boxes'], radius: 9 },
    new Set(['stacked-a'])
  );
  assert.equal(stackHit2?.id, 'stacked-b');

  // 6. Forbidden categories (encounters / random_event) always rejected
  assert.equal(
    matcher.matchLiveActionPickup({ x: -300, y: 450, subcats: ['encounters'], radius: 18 }),
    null
  );
  assert.equal(
    matcher.matchLiveActionPickup({ x: -300, y: 450, subcats: ['bottles', 'random_event'], radius: 18 }),
    null
  );
});

test('UDP live_action_pickup records progress, broadcasts WS/notification, updates overlay pins, and persists across restart', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lgm-live-action-'));
  const configPath = path.join(tmpDir, 'config.json');
  const calibrationPath = path.join(tmpDir, 'calibration.json');
  const liveActionProgressPath = path.join(tmpDir, 'live-action-progress.json');
  const matcher = createLiveActionMatcher();
  const realBox = matcher.getPins().find((p) => p.subcat === 'yellow-loot-boxes');
  const realBottle = matcher.getPins().find((p) => p.subcat === 'bottles');
  assert.ok(realBox && realBottle);

  const srv1 = createServer({
    host: '127.0.0.1',
    httpPort: 0,
    wsPort: 0,
    udpPort: 0,
    commandUdpPort: 0,
    configPath,
    calibrationPath,
    liveActionProgressPath,
    enableSaveWatcher: false,
    enableAutoPluginSync: false,
  });

  let ws;
  const udp = dgram.createSocket('udp4');
  try {
    const info1 = await srv1.start();
    const baseUrl = `http://127.0.0.1:${info1.httpPort}`;
    ws = new WebSocket(`ws://127.0.0.1:${info1.wsPort}`, { origin: baseUrl });
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });

    const pProg = nextMessage(ws, (m) => m.type === 'progress_update' && m.pinId === realBox.id);
    const pNotif = nextMessage(ws, (m) => m.type === 'live_notification' && m.kind === 'item' && m.title === realBox.name);

    const pkt = Buffer.from(
      JSON.stringify({
        type: 'live_action_pickup',
        action: 'loot_entity',
        subcats: ['yellow-loot-boxes', 'hidden-packages', 'treasures'],
        x: realBox.wx + 1.1,
        y: realBox.wy - 0.8,
        z: 10.0,
        radius: 9.0,
      }),
      'utf8'
    );
    await new Promise((resolve, reject) => udp.send(pkt, info1.udpPort, '127.0.0.1', (e) => (e ? reject(e) : resolve())));

    const [progMsg, notifMsg] = await Promise.all([pProg, pNotif]);
    assert.equal(progMsg.source, 'live_action_pickup');
    assert.equal(progMsg.subcat, 'yellow-loot-boxes');
    assert.equal(notifMsg.title, realBox.name);

    // Overlay pins endpoint reflects newly ticked yellow loot box (f: 1)
    const ovRes = await fetch(`${baseUrl}/api/overlay/pins`);
    assert.equal(ovRes.status, 200);
    const ovData = await ovRes.json();
    const matchingOverlayPin = ovData.pins.find(
      (p) => p.c === 'yellow-loot-boxes' && p.x === Math.round(realBox.wx) && p.y === Math.round(realBox.wy)
    );
    assert.ok(matchingOverlayPin, 'Expected yellow loot box in /api/overlay/pins');
    assert.equal(matchingOverlayPin.f, 1);

    // Verify persistence across server restart
    ws.close();
    await srv1.stop();

    const srv2 = createServer({
      host: '127.0.0.1',
      httpPort: 0,
      wsPort: 0,
      udpPort: 0,
      commandUdpPort: 0,
      configPath,
      calibrationPath,
      liveActionProgressPath,
      enableSaveWatcher: false,
      enableAutoPluginSync: false,
    });
    try {
      const info2 = await srv2.start();
      const progRes = await fetch(`http://127.0.0.1:${info2.httpPort}/api/progress`);
      assert.equal(progRes.status, 200);
      const snap = await progRes.json();
      assert.ok(
        snap.items.some((it) => it.pinId === realBox.id && it.collected === true),
        'Persisted live_action_pickup pin must be restored on restart'
      );
      const ovRes2 = await fetch(`http://127.0.0.1:${info2.httpPort}/api/overlay/pins`);
      const ovData2 = await ovRes2.json();
      const persistedOvPin = ovData2.pins.find(
        (p) => p.c === 'yellow-loot-boxes' && p.x === Math.round(realBox.wx) && p.y === Math.round(realBox.wy)
      );
      assert.equal(persistedOvPin?.f, 1);
    } finally {
      await srv2.stop();
    }
  } finally {
    if (ws && ws.readyState === WebSocket.OPEN) ws.close();
    udp.close();
    try {
      await srv1.stop();
    } catch {
      // already stopped
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Multi-round UDP live_action_pickup tracks 3 yellow loot boxes & 3 scoop containers via object_looted, loot_entity, and category_counter', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lgm-live-multi-'));
  const configPath = path.join(tmpDir, 'config.json');
  const calibrationPath = path.join(tmpDir, 'calibration.json');
  const liveActionProgressPath = path.join(tmpDir, 'live-action-progress.json');
  const matcher = createLiveActionMatcher();
  const allPins = matcher.getPins();
  const lootSubcats = ['yellow-loot-boxes', 'scoops', 'hidden-packages', 'treasures', 'clothing-pickups'];
  const isIsolated = (pin, subcatFilter) =>
    allPins.every(
      (other) =>
        other.id === pin.id ||
        !subcatFilter.includes(other.subcat) ||
        Math.hypot(other.wx - pin.wx, other.wy - pin.wy) > 30
    );

  const boxes = allPins
    .filter((p) => p.subcat === 'yellow-loot-boxes' && isIsolated(p, lootSubcats))
    .slice(0, 3);
  const scoops = allPins
    .filter((p) => p.subcat === 'scoops' && isIsolated(p, lootSubcats))
    .slice(0, 3);
  assert.equal(boxes.length, 3, 'Expected 3 isolated real yellow-loot-boxes');
  assert.equal(scoops.length, 3, 'Expected 3 isolated real scoop containers');

  const cases = [
    { pin: boxes[0], action: 'object_looted', subcats: lootSubcats, radius: 12.0 },
    { pin: boxes[1], action: 'loot_entity', subcats: lootSubcats, radius: 16.0 },
    { pin: boxes[2], action: 'object_looted', subcats: lootSubcats, radius: 12.0 },
    { pin: scoops[0], action: 'object_looted', subcats: lootSubcats, radius: 12.0 },
    { pin: scoops[1], action: 'category_counter', subcats: ['scoops'], radius: 16.0 },
    { pin: scoops[2], action: 'category_counter', subcats: ['scoops'], radius: 16.0 },
  ];

  const srv1 = createServer({
    host: '127.0.0.1',
    httpPort: 0,
    wsPort: 0,
    udpPort: 0,
    commandUdpPort: 0,
    configPath,
    calibrationPath,
    liveActionProgressPath,
    enableSaveWatcher: false,
    enableAutoPluginSync: false,
  });

  let ws;
  const udp = dgram.createSocket('udp4');
  const sendUdp = (payload, port) =>
    new Promise((resolve, reject) =>
      udp.send(Buffer.from(JSON.stringify(payload), 'utf8'), port, '127.0.0.1', (e) => (e ? reject(e) : resolve()))
    );

  try {
    const info1 = await srv1.start();
    const baseUrl = `http://127.0.0.1:${info1.httpPort}`;
    ws = new WebSocket(`ws://127.0.0.1:${info1.wsPort}`, { origin: baseUrl });
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });

    const notifCount = new Map();
    const progCount = new Map();
    ws.on('message', (buf) => {
      try {
        const m = JSON.parse(buf.toString('utf8'));
        if (m.type === 'progress_update' && m.pinId) {
          progCount.set(m.pinId, (progCount.get(m.pinId) || 0) + 1);
        } else if (m.type === 'live_notification' && m.kind === 'item' && m.title) {
          notifCount.set(m.title, (notifCount.get(m.title) || 0) + 1);
        }
      } catch {
        // ignore non-JSON
      }
    });

    for (const c of cases) {
      const pProg = nextMessage(ws, (m) => m.type === 'progress_update' && m.pinId === c.pin.id);
      const pNotif = nextMessage(ws, (m) => m.type === 'live_notification' && m.kind === 'item' && m.title === c.pin.name);
      await sendUdp(
        {
          type: 'live_action_pickup',
          action: c.action,
          subcats: c.subcats,
          x: c.pin.wx + 1.2,
          y: c.pin.wy - 0.9,
          z: c.pin.wz ?? 10.0,
          radius: c.radius,
        },
        info1.udpPort
      );
      const [progMsg, notifMsg] = await Promise.all([pProg, pNotif]);
      assert.equal(progMsg.subcat, c.pin.subcat);
      assert.equal(notifMsg.title, c.pin.name);

      // Duplicate re-fire of the exact same isolated pin MUST be ignored (no second progress_update / notification)
      await sendUdp(
        {
          type: 'live_action_pickup',
          action: c.action,
          subcats: c.subcats,
          x: c.pin.wx + 0.5,
          y: c.pin.wy - 0.4,
          z: c.pin.wz ?? 10.0,
          radius: c.radius,
        },
        info1.udpPort
      );
    }

    await new Promise((r) => setTimeout(r, 150));
    for (const c of cases) {
      assert.equal(progCount.get(c.pin.id), 1, `Duplicate progress_update fired for ${c.pin.id}`);
    }

    const fullOv = await (await fetch(`${baseUrl}/api/overlay/pins?full=1`)).json();
    for (const c of cases) {
      const ovPin = fullOv.pins.find((p) => p.id === c.pin.id);
      assert.ok(ovPin, `Missing pin ${c.pin.id} in /api/overlay/pins?full=1`);
      assert.equal(ovPin.f, 1, `Expected f=1 for ${c.pin.id}`);
    }

    ws.close();
    await srv1.stop();

    const srv2 = createServer({
      host: '127.0.0.1',
      httpPort: 0,
      wsPort: 0,
      udpPort: 0,
      commandUdpPort: 0,
      configPath,
      calibrationPath,
      liveActionProgressPath,
      enableSaveWatcher: false,
      enableAutoPluginSync: false,
    });
    try {
      const info2 = await srv2.start();
      const snap = await (await fetch(`http://127.0.0.1:${info2.httpPort}/api/progress`)).json();
      for (const c of cases) {
        assert.ok(
          snap.items.some((it) => it.pinId === c.pin.id && it.collected === true),
          `Persisted pin ${c.pin.id} missing after restart`
        );
      }
    } finally {
      await srv2.stop();
    }
  } finally {
    if (ws && ws.readyState === WebSocket.OPEN) ws.close();
    udp.close();
    try {
      await srv1.stop();
    } catch {
      // already stopped
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('A refreshed POI list cannot displace verified crates or change other categories', () => {
  const {withVerifiedContainers} = require('../live_action_matcher');
  const box = {id:'yellow-loot-box-790', subcat:'yellow-loot-boxes', wx:-4088, wy:7174};
  const other = {...box, subcat:'scoops'};
  const data = withVerifiedContainers([box, other]);
  assert.deepEqual(data[0], {...box, wx:-4097.1, wy:7168.5, wz:73.9});
  assert.deepEqual(data[1], other);
  const matcher = createLiveActionMatcher({extraPoisData:[box]});
  assert.equal(matcher.matchLiveActionPickup({action:'object_already_looted',
    x:-4097.1, y:7168.5, z:73.9, subcats:[box.subcat]})?.id, box.id);
});

test('LARP bank and mill loot reports resolve to the correct box even on repeat visits', () => {
  const matcher = createLiveActionMatcher();
  const subcats = ['yellow-loot-boxes', 'scoops', 'hidden-packages'];
  for (const [id, x, y] of [
    ['yellow-loot-box-790', -4097.1, 7168.5],
    ['yellow-loot-box-221', -4069.7, 7404.1],
  ]) {
    for (const radius of [4, 12]) {
      const event = { x, y, radius, subcats };
      assert.equal(matcher.matchLiveActionPickup(event)?.id, id);
      assert.equal(matcher.matchLiveActionPickup(event, new Set([id])), null);
    }
  }
});

test('UDP object_already_looted silently auto-ticks pins within 4m, rejects 6m, suppresses live_notification, and persists', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lgm-live-preloot-'));
  const configPath = path.join(tmpDir, 'config.json');
  const calibrationPath = path.join(tmpDir, 'calibration.json');
  const liveActionProgressPath = path.join(tmpDir, 'live-action-progress.json');
  const matcher = createLiveActionMatcher();
  const allPins = matcher.getPins();
  const subcats = [
    'yellow-loot-boxes',
    'scoops',
    'hidden-packages',
    'treasures',
    'clothing-pickups',
    'bottles',
    'playlists',
    'effigies',
  ];
  const isIsolated = (pin) =>
    allPins.every(
      (other) =>
        other.id === pin.id ||
        !subcats.includes(other.subcat) ||
        Math.hypot(other.wx - pin.wx, other.wy - pin.wy) > 30
    );

  const hitPins = [
    allPins.find((p) => p.subcat === 'yellow-loot-boxes' && isIsolated(p)),
    allPins.find((p) => p.subcat === 'scoops' && isIsolated(p)),
    allPins.find((p) => p.subcat === 'bottles' && isIsolated(p)),
    allPins.find((p) => p.subcat === 'clothing-pickups' && isIsolated(p)),
  ];
  const farBox = allPins.filter((p) => p.subcat === 'yellow-loot-boxes' && isIsolated(p))[1];
  assert.ok(hitPins.every(Boolean) && farBox, 'Expected isolated real pins for pre-looted test');

  const srv1 = createServer({
    host: '127.0.0.1',
    httpPort: 0,
    wsPort: 0,
    udpPort: 0,
    commandUdpPort: 0,
    configPath,
    calibrationPath,
    liveActionProgressPath,
    enableSaveWatcher: false,
    enableAutoPluginSync: false,
  });

  let ws;
  const udp = dgram.createSocket('udp4');
  const sendUdp = (payload, port) =>
    new Promise((resolve, reject) =>
      udp.send(Buffer.from(JSON.stringify(payload), 'utf8'), port, '127.0.0.1', (e) => (e ? reject(e) : resolve()))
    );

  try {
    const info1 = await srv1.start();
    const baseUrl = `http://127.0.0.1:${info1.httpPort}`;
    ws = new WebSocket(`ws://127.0.0.1:${info1.wsPort}`, { origin: baseUrl });
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });

    const notifications = [];
    ws.on('message', (buf) => {
      try {
        const m = JSON.parse(buf.toString('utf8'));
        if (m.type === 'live_notification') notifications.push(m);
      } catch {
        // ignore non-JSON
      }
    });

    for (const pin of hitPins) {
      const pProg = nextMessage(ws, (m) => m.type === 'progress_update' && m.pinId === pin.id);
      await sendUdp(
        {
          type: 'live_action_pickup',
          action: 'object_already_looted',
          subcats,
          x: pin.wx + 1.5,
          y: pin.wy - 1.2,
          z: pin.wz ?? 10.0,
          radius: 4.0,
        },
        info1.udpPort
      );
      const progMsg = await pProg;
      assert.equal(progMsg.subcat, pin.subcat);
    }

    // A retry preserves the transition radius and is silent even if the first UDP packet was lost.
    const retryBox = allPins.filter(p=>p.subcat==='yellow-loot-boxes' && isIsolated(p))[2];
    let updates = 0;
    ws.on('message', data => {
      const m = JSON.parse(data.toString('utf8'));
      if (m.type === 'progress_update' && m.pinId === retryBox.id) updates++;
    });
    const retry = {type:'live_action_pickup',action:'object_looted',retry:true,subcats,
      x:retryBox.wx+5, y:retryBox.wy, z:retryBox.wz ?? 0, radius:12};
    const received = nextMessage(ws, m=>m.type==='progress_update' && m.pinId===retryBox.id);
    await sendUdp(retry, info1.udpPort);
    await received;
    await sendUdp(retry, info1.udpPort);
    hitPins.push(retryBox);

    // Check both rendered map sources, independently of the UDP matching result.
    const extra = await (await fetch(baseUrl+'/api/map/extra_pois.json')).json();
    const native = (await (await fetch(baseUrl+'/api/overlay/pins?full=1')).json()).pins;
    for (const [id,x,y] of [['yellow-loot-box-790',-4097.1,7168.5],
      ['yellow-loot-box-221',-4069.7,7404.1],['hidden-package-018',-3971.2,-4083.2],
      ['easter-egg-010',-652.347,662.789],['yellow-loot-box-685',-4022.755,6875.36]]) {
      for (const rows of [extra,native]) {
        const pin = rows.find(p => p.id===id);
        assert.deepEqual([pin?.wx,pin?.wy],[x,y],id);
      }
    }
    const scoop = (await (await fetch(baseUrl+'/api/map/places.json')).json()).pts.scoops;
    const i = scoop.id.indexOf('1u9fca9');
    assert.deepEqual(scoop.p.slice(i*3,i*3+3),[-4164.173,6889.649,92.333]);
    for (const list of [native,allPins]) {
      const pin = list.find(p=>p.id==='1u9fca9');
      assert.deepEqual([pin.wx,pin.wy],[-4164.173,6889.649]);
    }
    // Recorded object positions are independent of the map catalog.
    for (const [id, x, y, z] of [
      ['yellow-loot-box-790', -4097.1, 7168.5, 73.9],
      ['yellow-loot-box-221', -4069.7, 7404.1, 27.9],
    ]) {
      const progress = nextMessage(ws, (m) => m.type === 'progress_update' && m.pinId === id);
      await sendUdp({ type: 'live_action_pickup', action: 'object_already_looted', subcats, x, y, z, radius: 4 }, info1.udpPort);
      await progress;
      hitPins.push({ id });
    }
    // Object 6m away MUST NOT match strict 4m radius
    await sendUdp(
      {
        type: 'live_action_pickup',
        action: 'object_already_looted',
        subcats,
        x: farBox.wx + 6.0,
        y: farBox.wy,
        z: farBox.wz ?? 10.0,
        radius: 4.0,
      },
      info1.udpPort
    );

    await new Promise((r) => setTimeout(r, 150));
    assert.equal(notifications.length, 0, 'Pre-looted auto-sync must NOT fire live_notification');
    assert.equal(updates, 1, 'A duplicate retry must not broadcast progress again');

    const ov1 = await (await fetch(`${baseUrl}/api/overlay/pins?full=1`)).json();
    for (const pin of hitPins) {
      assert.equal(ov1.pins.find((p) => p.id === pin.id)?.f, 1, `Expected f=1 for ${pin.id}`);
    }
    assert.equal(ov1.pins.find((p) => p.id === farBox.id)?.f, 0, '6m-away object must stay uncollected');

    ws.close();
    await srv1.stop();

    const srv2 = createServer({
      host: '127.0.0.1',
      httpPort: 0,
      wsPort: 0,
      udpPort: 0,
      commandUdpPort: 0,
      configPath,
      calibrationPath,
      liveActionProgressPath,
      enableSaveWatcher: false,
      enableAutoPluginSync: false,
    });
    try {
      const info2 = await srv2.start();
      const snap = await (await fetch(`http://127.0.0.1:${info2.httpPort}/api/progress`)).json();
      for (const pin of hitPins) {
        assert.ok(snap.items.some((it) => it.pinId === pin.id && it.collected === true));
      }
      assert.ok(!snap.items.some((it) => it.pinId === farBox.id));
    } finally {
      await srv2.stop();
    }
  } finally {
    if (ws && ws.readyState === WebSocket.OPEN) ws.close();
    udp.close();
    try {
      await srv1.stop();
    } catch {
      // already stopped
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('saved containers require a recognized model and precise position, and respect slot changes', async t => {
  const script = `
import json,sys
sys.path.insert(0,sys.argv[1])
from save_parser_bridge import saved_containers
def row(model,x,y):
    return {"$0x00e97e62":{"$data":model},"$0x0c928991":{"$x":x,"$y":y,"$z":52.6},"$0x4b621302":0}
sample = [row('0x1beed6bac0323ac3',-1837.24,7636.26),row('0x30c4edff75b22870',-4164.17,6889.65),
          row('0xffeeddccc0323ac3',100,200),row('0x30c4edff75b22870',None,30),None,{}]
from unittest.mock import patch
import featurelib, save_parser_bridge
doc = {"$0x7a47cb05":{"$0x5399d3f4":{"$0x1abb83d2":sample*2}}}
with patch.object(featurelib,"Save") as save:
    save.return_value.text.side_effect = lambda key: json.dumps(doc).encode() if key==0x5399d3f4 else b"{}"
    print(json.dumps(save_parser_bridge.extract_from_jsav_bytes(b"JSAV")[-1]["savedContainers"]))
    save.return_value.text.side_effect = lambda key: (_ for _ in ()).throw(featurelib.money.SaveError("missing")) if key==0x5399d3f4 else b"{}"
    assert "savedContainers" not in save_parser_bridge.extract_from_jsav_bytes(b"JSAV")[-1]`;
  const containers = JSON.parse(require('node:child_process').execFileSync('python',
    ['-c',script,path.resolve(__dirname,'..')],{encoding:'utf8'}));
  assert.equal(containers.length,2);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'lgt-saved-containers-'));
  const srv = createServer({host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,
    configPath:path.join(dir,'config.json'),
    saveDirs:[],enableSaveWatcher:false,enableAutoPluginSync:false});
  const info = await srv.start();
  t.after(async()=>{ await srv.stop(); fs.rmSync(dir,{recursive:true,force:true}); });
  const watcher=srv.saveWatcher;
  watcher.resetSlot('test-161');
  const apply = rows => watcher.onSaveParsed({extendedProgress:{},savedContainers:rows});
  const get = async () => (await (await fetch('http://127.0.0.1:'+info.httpPort+'/api/progress')).json())
    .items.filter(i=>i.source==='save_parser' && i.pinId).map(i=>i.pinId).sort();
  apply([{...containers[0],x:-1833},{...containers[1],subcat:'yellow-loot-boxes'}]);
  assert.deepEqual(await get(),[]);
  apply([...containers,...containers]);
  assert.deepEqual(await get(),['1u9fca9','yellow_box_48d7f431']);
  const overlay = await (await fetch('http://127.0.0.1:'+info.httpPort+'/api/overlay/pins?full=1')).json();
  for(const id of await get()) assert.equal(overlay.pins.find(p=>p.id===id).f,1);
  // Exercise an actual watcher refresh using a stubbed parser transport.
  const blob=path.join(dir,'sample.jsav');
  watcher.persistentParser=true;
  const parse = watcher._parserDaemon.parse;
  try {
    let rows = [containers[0]];
    watcher._parserDaemon.parse = async()=>({ok:true,items:[],extendedProgress:{savedContainers:rows}});
    fs.writeFileSync(blob,'first');
    await watcher._processTarget({kind:'file',filePath:blob});
    assert.deepEqual(await get(),['yellow_box_48d7f431']);
    assert.ok(!('savedContainers' in watcher.lastExtendedProgress));
    rows = containers;
    fs.writeFileSync(blob,'second');
    await watcher._processTarget({kind:'file',filePath:blob});
    assert.deepEqual(await get(),['1u9fca9','yellow_box_48d7f431']);
  } finally { watcher._parserDaemon.parse = parse; }
  watcher.resetSlot('test-161-other');
  apply([]);
  assert.deepEqual(await get(),[]);
});

test('future map updates preserve the East Lummox pin ID and coordinates', () => {
  const {mapExtras} = require('../live_action_matcher');
  const pin = {id:'new-box',name:'New label',subcat:'yellow-loot-boxes',wx:-1835,wy:7636.26};
  const rows = mapExtras([pin]);
  assert.deepEqual(rows.filter(p=>p.name===pin.name),[{...pin,id:'yellow_box_48d7f431',
    wx:-1837.241,wy:7636.257,wz:52.598}]);
  assert.equal(rows.filter(p=>p.id==='yellow_box_48d7f431').length,1);
});

test('saved objects require a single matching pin within one metre', () => {
  const box = {id:'box',subcat:'yellow-loot-boxes',wx:5,wy:7};
  const match = (x,pins=[box])=>createLiveActionMatcher({pins}).matchLiveActionPickup({
    x,y:7,action:'saved_container',subcats:[box.subcat]});
  assert.equal(match(6)?.id,'box');
  assert.equal(match(6.01),null);
  assert.equal(match(5,[box,{...box,id:'upper',wx:5.9}]),null);
});
