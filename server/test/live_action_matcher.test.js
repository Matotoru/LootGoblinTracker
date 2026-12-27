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

const reservedPhoneIds=new Set(require('../reviewed_phone_positions.json').rows.map(p=>p.id));
const ordinaryYellow=p=>p.subcat==='yellow-loot-boxes'&&!reservedPhoneIds.has(p.id);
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
  assert.equal(rawBoxes.length,1154);
  assert.equal(counts['yellow-loot-boxes'],1645);
  assert.equal(new Set(rawBoxes.map(p=>p.id)).size,1154);
  const {canonical} = require('../../dashboard/pin_aliases');
  const resolved = require('../live_action_matcher').mapExtras(require('../../vendor/gta6-weapons-data/extra_pois.json'));
  const automatic = new Map(), reviewedSource = new Map();
  const {reviewedSourceDuplicate}=require('../place_positions');
  const {coordinates}=require('../coordinate_feed');
  for (const p of rawBoxes) {
    if (ids.has(canonical(p.id))) continue;
    const duplicate=reviewedSourceDuplicate(p,coordinates);
    if(duplicate) {
      assert.equal(resolved.filter(q=>q.id===duplicate && q.name===p.name && q.desc===p.desc).length,1);
      assert.ok(ids.has(duplicate));
      reviewedSource.set(p.id,duplicate);
      continue;
    }
    const matches = resolved.filter(q=>q.subcat===p.subcat && q.name===p.name && q.desc===p.desc &&
      q.screenshotUrl===p.screenshotUrl && Math.hypot(q.wx-p.wx,q.wy-p.wy)<4);
    assert.equal(matches.length,1,p.id);
    assert.ok(ids.has(matches[0].id),p.id);
    automatic.set(p.id,matches[0].id);
  }
  assert.equal(automatic.size,73);
  assert.equal(new Set(automatic.values()).size,73);
  assert.deepEqual([...reviewedSource],[['yellow-loot-box-1144','yellow_phone_c2062f7b']]);
  assert.equal(automatic.get('yellow-loot-box-1082'),'yellow_box_cde4016d');
  assert.ok(rawBoxes.filter(p=>p.id!==canonical(p.id)).every(p=>!ids.has(p.id)));
  const seed = require('../map_coordinates.json');
  const allBoxes = new Set([...Object.keys(seed.boxes),...Object.keys(seed.additional),...rawBoxes.map(p=>reviewedSource.get(p.id) || automatic.get(p.id) || canonical(p.id))]);
  assert.equal(counts['yellow-loot-boxes'],allBoxes.size);
  assert.ok(ids.has('yellow_box_48d7f431'));
  const oldScoops = require('../../vendor/save-garage/ui/map/places.json').pts.scoops.id;
  assert.equal(oldScoops.length, 309);
  assert.ok(oldScoops.every(id=>ids.has(id)));
  assert.equal(new Set(pins.filter(p=>p.subcat==='scoops').map(p=>p.id)).size,443);
  assert.equal(counts['scoops'], 443);
  assert.ok(ids.has('hidden-package-451'));
  assert.equal(counts['hidden-packages'], 439);
  assert.equal(counts['clothing-pickups'], 122);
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
  const hit = matcher.matchLiveActionPickup({ action:"object_looted",model:0xc0323ac3, x: 101.5, y: 201, subcats: ['yellow-loot-boxes'], radius: 9 });
  assert.ok(hit);
  assert.equal(hit.id, 'box-1');
  assert.equal(hit.subcat, 'yellow-loot-boxes');

  // 2. Skip already collected pin
  const already = new Set(['box-1']);
  assert.equal(
    matcher.matchLiveActionPickup({ action:"object_looted",model:0xc0323ac3, x: 101.5, y: 201, subcats: ['yellow-loot-boxes'], radius: 9 }, already),
    null
  );

  // 3. Out of radius rejected
  assert.equal(
    matcher.matchLiveActionPickup({ action:"object_looted",model:0xc0323ac3, x: 120, y: 200, subcats: ['yellow-loot-boxes'], radius: 9 }),
    null
  );

  // 4. Ambiguous pair (> 4m away and d0 * 1.5 > d1) rejected
  assert.equal(
    matcher.matchLiveActionPickup({ action:"object_looted",model:0xc0323ac3, x: 495, y: 500, subcats: ['yellow-loot-boxes'], radius: 12 }),
    null
  );

  // 5. Close unambiguous stacked target (<= 4m and nearer) picks nearest, then second on repeat
  const stackHit1 = matcher.matchLiveActionPickup({ action:"object_looted",model:0xc0323ac3, x: 500.2, y: 500, subcats: ['yellow-loot-boxes'], radius: 9 });
  assert.equal(stackHit1?.id, 'stacked-a');
  const stackHit2 = matcher.matchLiveActionPickup(
    { action:"object_looted",model:0xc0323ac3, x: 501.8, y: 500, subcats: ['yellow-loot-boxes'], radius: 9 },
    new Set(['stacked-a'])
  );
  assert.equal(stackHit2?.id, 'stacked-b');

  // 6. Forbidden categories (encounters / random_event) always rejected
  assert.equal(
    matcher.matchLiveActionPickup({ action:"object_looted",model:0xc0323ac3, x: -300, y: 450, subcats: ['encounters'], radius: 18 }),
    null
  );
  assert.equal(
    matcher.matchLiveActionPickup({ action:"object_looted",model:0xc0323ac3, x: -300, y: 450, subcats: ['bottles', 'random_event'], radius: 18 }),
    null
  );
});

test('UDP live_action_pickup records progress, broadcasts WS/notification, updates overlay pins, and persists across restart', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lgm-live-action-'));
  const configPath = path.join(tmpDir, 'config.json');
  const calibrationPath = path.join(tmpDir, 'calibration.json');
  const liveActionProgressPath = path.join(tmpDir, 'live-action-progress.json');
  const matcher = createLiveActionMatcher();
  const realBox = matcher.getPins().find(p=>ordinaryYellow(p)&&!p.wzVerified);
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
        action: 'object_looted', model: 0xc0323ac3,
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

test('Multi-round UDP live_action_pickup tracks 3 yellow loot boxes & 3 scoop containers via confirmed object transitions', async () => {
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
    .filter((p) => ordinaryYellow(p) && !p.wzVerified && isIsolated(p, lootSubcats))
    .slice(0, 3);
  const scoops = allPins
    .filter((p) => p.subcat === 'scoops' && !p.wzVerified && isIsolated(p, lootSubcats))
    .slice(0, 3);
  assert.equal(boxes.length, 3, 'Expected 3 isolated real yellow-loot-boxes');
  assert.equal(scoops.length, 3, 'Expected 3 isolated real scoop containers');

  const cases = [...boxes,...scoops].map(pin=>({
    pin, action:'object_looted', subcats:[pin.subcat], radius:12,
    model:pin.subcat==='scoops'?0x75b22870:0xc0323ac3
  }));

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
          action: c.action, model:c.model,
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
          action: c.action, model:c.model,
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
    x:-4097.1, y:7168.5, z:73.9, model:0xc0323ac3, subcats:[box.subcat]})?.id, box.id);
});

test('LARP bank and mill loot reports resolve to the correct box even on repeat visits', () => {
  const matcher = createLiveActionMatcher();
  const subcats = ['yellow-loot-boxes', 'scoops', 'hidden-packages'];
  for (const [id, x, y, z] of [
    ['yellow-loot-box-790', -4097.1, 7168.5, 73.9],
    ['yellow-loot-box-221', -4069.7, 7404.1, 27.9],
  ]) {
    for (const radius of [4, 12]) {
      const event = { action:"object_looted",model:0xc0323ac3, x, y, z, radius, subcats };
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
    allPins.find((p) => ordinaryYellow(p) && !p.wzVerified && isIsolated(p)),
    allPins.find((p) => p.subcat === 'scoops' && !p.wzVerified && isIsolated(p)),
  ];
  const farBox = allPins.filter((p) => ordinaryYellow(p) && !p.wzVerified && isIsolated(p))[1];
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
          action: 'object_already_looted', model:pin.subcat==='scoops'?0x75b22870:0xc0323ac3,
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
    const retryBox = allPins.filter(p=>ordinaryYellow(p) && !p.wzVerified && isIsolated(p))[2];
    let updates = 0;
    ws.on('message', data => {
      const m = JSON.parse(data.toString('utf8'));
      if (m.type === 'progress_update' && m.pinId === retryBox.id) updates++;
    });
    const retry = {type:'live_action_pickup',action:'object_looted',model:0xc0323ac3,retry:true,subcats,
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
      await sendUdp({ type: 'live_action_pickup', action: 'object_already_looted', model:0xc0323ac3, subcats, x, y, z, radius: 4 }, info1.udpPort);
      await progress;
      hitPins.push({ id });
    }
    // Object 6m away MUST NOT match strict 4m radius
    await sendUdp(
      {
        type: 'live_action_pickup',
        action: 'object_already_looted',
        subcats,
        model:0xc0323ac3,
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
def row(model,x,y,z=52.6):
    return {"$0x00e97e62":{"$data":model},"$0x0c928991":{"$x":x,"$y":y,"$z":z},"$0x4b621302":0}
sample = [row('0x1beed6bac0323ac3',-1837.24,7636.26),row('0x30c4edff75b22870',-4164.17,6889.65,92.333),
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
  assert.deepEqual(containers.map(row=>row.z),[52.6,92.333]);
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
  const onSave = watcher.onSaveParsed;
  let received;
  watcher.onSaveParsed=summary=>{ received=summary.encounterFamilies; return onSave.call(watcher,summary); };
  try {
    let rows = [containers[0]];
    watcher._parserDaemon.parse = async()=>({ok:true,items:[],extendedProgress:{savedContainers:rows,encounterFamilies:[{family:'3a4319f1',engaged:1}]}});
    fs.writeFileSync(blob,'first');
    await watcher._processTarget({kind:'file',filePath:blob});
    assert.deepEqual(await get(),['yellow_box_48d7f431']);
    assert.ok(!('savedContainers' in watcher.lastExtendedProgress));
    assert.ok(!('encounterFamilies' in watcher.lastExtendedProgress));
    assert.deepEqual(received,[{family:'3a4319f1',engaged:1}]);
    rows = containers;
    fs.writeFileSync(blob,'second');
    await watcher._processTarget({kind:'file',filePath:blob});
    assert.deepEqual(await get(),['1u9fca9','yellow_box_48d7f431']);
  } finally { watcher._parserDaemon.parse = parse; watcher.onSaveParsed=onSave; }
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

test('Unmeasured guides cannot claim saved objects stacked over a measured floor', () => {
  const low={id:'low',wx:100,wy:100,wz:10,wzVerified:true,model:0xc0323ac3,subcat:'yellow-loot-boxes'};
  const guide={...low,id:'high',wz:20,wzVerified:false};
  const saved={x:100,y:100,z:20,model:low.model,subcats:[low.subcat],action:'saved_container'};
  const match=other=>createLiveActionMatcher({pins:[low,other]}).matchLiveActionPickup;
  assert.equal(match(guide)(saved),null);
  assert.equal(match(guide)({...saved,x:101}),null);
  const measured=match({...guide,wzVerified:true});
  assert.equal(measured(saved)?.id,'high');
  assert.equal(measured({...saved,z:10})?.id,'low');
  assert.equal(measured({...saved,z:15}),null);
});

test('Same-sweep negatives veto a disputed site only, respecting independently measured floors', () => {
  const match=createLiveActionMatcher().matchLiveActionPickup;
  const input={model:0xc0323ac3,subcats:['yellow-loot-boxes'],x:-5262,y:3573,z:5};
  for(const action of ['object_looted','object_already_looted']){
    const scan={...input,action,not_looted:[[-5262,3573,5]]};
    assert.equal(match({...scan,x:-5259}),null);
    assert.equal(match({...scan,z:8}),null);
    assert.equal(match({...scan,not_looted:[[-5259,3573,5]]})?.id,'yellow-loot-box-9115');
    for (const bad of [false,null,[[1,2]],[[1,2,NaN]],Array(9).fill([10,20,30])])
      assert.equal(match({...scan,not_looted:bad}),null);
    const floor={...scan,x:-4069.7,y:7404.1,z:27.9};
    assert.equal(match({...floor,not_looted:[[floor.x,floor.y,27.9]]}),null);
    assert.equal(match({...floor,not_looted:[[floor.x,floor.y,30.9]]})?.id,'yellow-loot-box-221');
  }
});

test('Native uses collection identities for GameShape, scenes, books and indexed coins', () => {
  const {loadOverlayPinsCatalog}=require('../live_action_matcher');
  const pins=loadOverlayPinsCatalog();
  for (const [cat,count] of Object.entries({
    landmarks:31, sculptures:23, curiosities:35, billboards:4, 'no-flusher':15,
    underwater:33, 'street-art':112, 'book-swaps':7, doubloons:103, 'style-magazines':28, wyman:15
  })) {
    const rows=pins.filter(p=>p.c===cat);
    assert.equal(rows.length,count,cat);
    assert.equal(new Set(rows.map(p=>p.gh).filter(Boolean)).size,count,cat);
  }
  for(const [hash,item] of Object.entries(require('../collection_details.json').scans.items)) {
    if(item.markerId) assert.equal(pins.find(p=>p.id===item.markerId)?.gh,hash,item.markerId);
  }
});

test('reject conflicting collection claims and confirm inferred titles only on independent pickup evidence', () => {
  const {bindCollectionPins}=require('../live_action_matcher');
  const book={title:'Book',pins:[['a',100,200]],inferred:true};
  const scan={markerId:'m',gameCenter:[100,200]};
  const data={magazines:{items:{'11111111':book},places:{a:book}},
    scans:{items:{'22222222':scan,'33333333':scan}}};
  const pins=[{id:'m',c:'landmarks',wx:100,wy:200},{id:'r',c:'reading',name:'Book',wx:101,wy:200}];
  bindCollectionPins(pins,data);
  assert.ok(pins.every(p=>!p.gh));
  bindCollectionPins(pins,data,new Map([['11111111',[100,201]]]));
  assert.equal(pins[1].gh,'11111111');
  assert.ok(!pins[0].gh);
});

test('world placements match saved crates and reject another floor', () => {
  const matcher=createLiveActionMatcher();
  for (const id of ['yellow-loot-box-504','yellow-loot-box-619','yellow-loot-box-974']) {
    const {wx:x,wy:y,wz:z}=require('../verified_containers.json')[id];
    const input={action:'saved_container',subcats:['yellow-loot-boxes'],x,y,z};
    assert.equal(matcher.matchLiveActionPickup(input)?.id,id);
    assert.equal(matcher.matchLiveActionPickup({...input,z:z+.9})?.id,id);
    for(const delta of [1.1,3.99,10]) assert.equal(matcher.matchLiveActionPickup({...input,z:z-delta}),null);
    assert.equal(matcher.matchLiveActionPickup({...input,x:x+.8,z:z+.8}),null);
  }
});

test('alternate card sites share identity without merging their destinations', () => {
  const {loadOverlayPinsCatalog}=require('../live_action_matcher');
  const cards=loadOverlayPinsCatalog().filter(p=>p.c.startsWith('cardset:'));
  assert.equal(cards.length,483);
  assert.ok(cards.every(p=>p.gh));
  assert.equal(new Set(cards.map(p=>p.gh)).size,480);
  for(const [a,b] of [['1vqccfl','6ey59a'],['18k5xkq','8m7yrn'],['collectible-card-023','1y5jiqk']]) {
    assert.equal(cards.find(p=>p.id===a).gh,cards.find(p=>p.id===b).gh);
  }
  assert.equal(require('../../dashboard/collection').alternateCard('1vqccfl','cardset:Delights','Other'),'');
});

test('reviewed game objects keep the same ID and position in Companion, Native and live tracking', () => {
  const {loadOverlayPinsCatalog,loadLiveActionPins,mapExtras}=require('../live_action_matcher');
  const {preciseExtra}=require('../place_positions');
  const companion=mapExtras(require('../../vendor/gta6-weapons-data/extra_pois.json'));
  const overlay=loadOverlayPinsCatalog();
  const live=loadLiveActionPins();
  const matcher=createLiveActionMatcher({pins:live});
  for(const [id,[subcat,oldX,oldY,x,y,z]] of Object.entries(require('../world_placements.json'))) {
    const landmark=['easter-eggs','cafes'].includes(subcat);
    for(const catalog of landmark?[companion,overlay]:[companion,overlay,live]) {
      const pin=catalog.find(p=>p.id===id);
      assert.deepEqual([pin.wx,pin.wy,pin.wz],[x,y,z],id);
    }
    const input={action:'object_already_looted',subcats:[subcat],x,y,z};
    if (landmark) {
      assert.equal(live.some(p=>p.id===id),false,id);
      assert.equal(matcher.matchLiveActionPickup(input),null,id);
      assert.deepEqual(preciseExtra({id,subcat,wx:oldX+1,wy:oldY}),{id,subcat,wx:oldX+1,wy:oldY});
      continue;
    }
    const noModel=undefined; // coordinates without known model do not identify a live object
    assert.equal(matcher.matchLiveActionPickup(input)?.id,noModel,id);
    const model=parseInt(require('../world_placements.json')[id][6].slice(-8),16);
    assert.notEqual(matcher.matchLiveActionPickup({...input,model,z:z+10})?.id,id);
    assert.equal(matcher.matchLiveActionPickup({...input,model})?.id,id);
    assert.equal(matcher.matchLiveActionPickup({...input,model:model+1}),null,id);
    assert.equal(matcher.matchLiveActionPickup({...input,model:0})?.id,noModel,id);
    const changed={id,subcat,wx:oldX+1,wy:oldY};
    assert.deepEqual(preciseExtra(changed),changed);
  }
});

test('alternate saved models require exact object identity and floor at a reviewed site', () => {
  const script = `
import json,sys
sys.path.insert(0,sys.argv[1])
from save_parser_bridge import saved_containers
def row(model,x,y,z):
    return {"$0x00e97e62":{"$data":model},"$0x0c928991":{"$x":x,"$y":y,"$z":z}}
box='0xdd67b85d5b973470'
rows=[row(box,-1255.487427,14.226587,2.301996),row(box,-2901.71,-6384.98,3.93),
      row(box,-2901.71,-6384.98,10),row(box,-2901.71,-6384.98,None),
      row('0x123456785b973470',-2901.71,-6384.98,3.93),row(box,1,2,3),
      row('0x6617d8869e9fb710',-1453.548218,-1293.058105,3.558221),
      row('0x984f3de9f93ee2cd',-1451.966309,-1293.462036,3.581292),
      row('0x6617d8869e9fb710',-1453.548218,-1293.058105,7.558221),
      row('0xfd9524db2f9e8205',-2945.21,-2653.62,9.42),
      row('0x984f3de9f93ee2cd',-2948.11,-2653.61,9.38)]
print(json.dumps(saved_containers({"$0x7a47cb05":{"$0x5399d3f4":{"$0x1abb83d2":rows*2}}})))`;
  const rows=JSON.parse(require('node:child_process').execFileSync('python',
    ['-c',script,path.resolve(__dirname,'..')],{encoding:'utf8'}));
  assert.deepEqual(rows.map(p=>p.siteId),['yellow-loot-box-859','hidden-package-426','hidden-package-463','hidden-package-463',
    'hidden-package-372','hidden-package-372']);
  const matcher=createLiveActionMatcher();
  for(const row of rows) {
    const input={...row,action:'saved_container',fromSaveParser:true,subcats:[row.subcat]};
    assert.equal(matcher.matchLiveActionPickup(input)?.id,row.siteId);
    assert.equal(matcher.matchLiveActionPickup({...input,siteId:undefined}),null);
    assert.equal(matcher.matchLiveActionPickup({...input,siteId:'unrelated'}),null);
  }
});

test('hidden cash needs a confirmed object at the correct site, not a nearby target',()=>{
  const matcher=createLiveActionMatcher();
  const subcats=['yellow-loot-boxes','hidden-packages','treasures','scoops','clothing-pickups'];
  const hit=event=>matcher.matchLiveActionPickup({subcats,radius:16,...event})?.id;
  const money={x:-6105.6,y:-6499.2,z:0};
  assert.equal(hit({...money,x:money.x+16,action:'loot_entity'}),undefined);
  assert.equal(hit({...money,action:'object_already_looted',model:123}),undefined);
  const known={x:-2633.531,y:-2133.908,z:4.2329,model:1536636016};
  for(const action of ['object_looted','object_already_looted']){
    assert.equal(hit({...known,action}),'hidden-package-088');
    for(const change of [{model:0},{model:123},{z:undefined},{z:6.23},{x:known.x+1.1}])
      assert.equal(hit({...known,action,...change}),undefined);
  }
  assert.equal(hit({...known,action:'loot_entity'}),undefined);
  assert.equal(hit({...known,action:'category_counter'}),undefined);
});

test('Player counters, animation cancellation and unrelated props cannot complete containers',()=>{
  const pins=[{id:'one',subcat:'yellow-loot-boxes',wx:70,wy:90},
    {id:'two',subcat:'scoops',wx:85,wy:90}];
  const hit=createLiveActionMatcher({pins}).matchLiveActionPickup;
  const subcats=pins.map(p=>p.subcat);
  for(const [x,model,id] of [[70,0xc0323ac3,'one'],[85,0x75b22870,'two']]){
    const event={x,y:90,z:5,model,subcats};
    for(const action of ['category_counter','loot_entity','visit','bottle_stat',undefined]){
      assert.equal(hit({...event,action}),null,action);
    }
    for(const action of ['object_looted','object_already_looted']){
      assert.equal(hit({...event,action})?.id,id);
      for(const unrelated of [0,undefined,123,x===70?0x75b22870:0xc0323ac3])
        assert.equal(hit({...event,action,model:unrelated}),null);
    }
  }
});

test("hoop identities don't follow display numbers, distances or a duplicated identity", () => {
  const {scoredHoopLinks,loadOverlayPinsCatalog}=require('../live_action_matcher');
  const pins=loadOverlayPinsCatalog(), mappings=scoredHoopLinks(pins);
  assert.equal(pins.filter(p=>p.c==='hoops').length,100);
  assert.equal(mappings.length,43);
  for (const key of ['n','id','qualifier']) assert.equal(new Set(mappings.map(r=>r[key])).size,43);
  const a=mappings.find(r=>r.n===65);assert.equal(a.id,'basketball-002');assert.match(a.name,/Hoop 99/);
  const p=pins.find(p=>p.id===a.id);
  for (const changes of [pins.concat(p),pins.map(q=>q===p?{...q,wx:q.wx+2}:q),pins.filter(q=>q!==p)])
    assert.equal(scoredHoopLinks(changes).some(q=>q.n===65),false);
  const bucket=require('../../vendor/save-garage/ui/map/places.json').pts.hoops;
  assert.equal(scoredHoopLinks(pins,{...bucket,id:[...bucket.id,'duplicate'],k:{...bucket.k,[bucket.id.length]:65}}).some(r=>r.n===65),false);
});

test('bridge decodes the complete named story bool vector, never found/count/wrong-owner data', () => {
  const script=`
import json,sys
sys.path.insert(0,sys.argv[1])
import save_parser_bridge as bridge,featurelib as fl,savedit as se
A,Q,O,V=se.K_BASE,se.K_QUAL,se.K_OWNER,se.K_VAL
ST=fl.joaat("story000")
ids=[fl.joaat("basketballhoop"+str(n)) for n in range(100)]
root={se.T_BASE:[fl.joaat("hoopscored"),fl.joaat("hoopfound")],se.T_QUAL:ids,se.T_OWNER:[ST,fl.joaat("other")]}
group={A:[0]*100+[1,0],Q:list(range(100))+[2,77],O:[0]*101+[1],V:[False]*100+[True,True]}
root["$0x77096582"]=group
def read():
    raw={se.STAT_PATH[0]:{se.STAT_PATH[1]:root}}
    return bridge.scored_hoops_from_stats(fl.Stats(json.dumps(raw).encode()))
assert read()==[]
group[V][65]=True
assert read()==[65]
group[V][65]=1
assert read() is None
group[V][65]=True
group[O][98]=1
assert read() is None
group[O][98]=0
for k,v in [(A,0),(Q,65),(O,0),(V,False)]:group[k].append(v)
assert read() is None
group[V][-1]=True
assert read() is None
`;
  require('node:child_process').execFileSync('python',['-B','-c',script,path.resolve(__dirname,'..')]);
});
test('reviewed crate floor cannot be credited by an incomplete Z observation',async t=>{
  const matcher=createLiveActionMatcher();
  const ids=['yellow-loot-box-504','yellow-loot-box-619','yellow-loot-box-974'];
  const pins=ids.map(id=>matcher.getPins().find(p=>p.id===id));
  for (const p of pins) {
    assert.ok(p.wzVerified);
    for(const action of ['object_looted','object_already_looted','saved_container']){
      const input={action,subcats:[p.subcat],model:0xc0323ac3,x:p.wx,y:p.wy,z:p.wz};
      assert.equal(matcher.matchLiveActionPickup(input)?.id,p.id);
      for(const z of [undefined,null,NaN,Infinity,String(p.wz),p.wz+3,p.wz-3]){
        assert.equal(matcher.matchLiveActionPickup({...input,z}),null,[p.id,action,z].join(' '));
      }
      if(action!=='saved_container'){
        for(const model of [0,undefined,null,123,-1,0x100000000])
          assert.equal(matcher.matchLiveActionPickup({...input,model}),null,[p.id,action,model].join(' '));
      }
    }
  }
  const near=createLiveActionMatcher({pins:[
    {id:"roof",subcat:"yellow-loot-boxes",wx:100,wy:100,wz:32,wzVerified:true},
    {id:"unmeasured",subcat:"yellow-loot-boxes",wx:100.8,wy:100}
  ]});
  const observation={action:"object_already_looted",subcats:["yellow-loot-boxes"],model:0xc0323ac3,x:100,y:100};
  assert.equal(near.matchLiveActionPickup(observation),null,"do not redirect to a neighbouring unmeasured pin");
  assert.equal(near.matchLiveActionPickup({...observation,z:32})?.id,"roof");
  for(const z of [35,37])
    assert.equal(near.matchLiveActionPickup({...observation,z}),null,"do not redirect a wrong-floor object to an unmeasured neighbor");
  // An actually unmeasured site still has its existing XY-only family rule.
  const unmeasured=matcher.getPins().find(p=>ordinaryYellow(p)&&!p.wzVerified);
  assert.equal(matcher.matchLiveActionPickup({action:'object_looted',subcats:[unmeasured.subcat],
    model:0xc0323ac3,x:unmeasured.wx,y:unmeasured.wy})?.id,unmeasured.id);
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-reviewed-floor-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const srv=createServer({rootDir:root,saveDirs:[],enableSaveWatcher:false,enableAutoPluginSync:false,
    configPath:path.join(root,'config.json'),calibrationPath:path.join(root,'calibration.json'),
    host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0});
  const addr=await srv.start(),udp=dgram.createSocket('udp4');
  try{
    const send=(pin,action,z,model=0xc0323ac3)=>new Promise((resolve,reject)=>udp.send(Buffer.from(JSON.stringify({
      type:'live_action_pickup',action,model,subcats:[pin.subcat],x:pin.wx,y:pin.wy,z
    })),addr.udpPort,'127.0.0.1',e=>e?reject(e):resolve()));
    const sendUdpForUnknownModel=()=>send(pins[1],'object_already_looted',pins[1].wz,0);
    await send(pins[0],'object_looted',undefined);
    await send(pins[0],'object_already_looted',pins[0].wz+3);
    await send(pins[1],'object_already_looted',null);
    await sendUdpForUnknownModel();
    await new Promise((resolve,reject)=>udp.send(Buffer.from(JSON.stringify({
      type:'live_action_pickup',action:'object_already_looted',model:0xc0323ac3,subcats:['yellow-loot-boxes'],
      x:-5259,y:3573,z:5,not_looted:[[-5262,3573,5]]
    })),addr.udpPort,'127.0.0.1',err=>err?reject(err):resolve()));
    await send(pins[2],'object_looted',pins[2].wz);
    const deadline=Date.now()+2500;
    let snapshot;
    do{
      const res=await fetch('http://127.0.0.1:'+addr.httpPort+'/api/progress');
      snapshot=await res.json();
      if(snapshot.items.some(i=>i.pinId===pins[2].id))break;
      await new Promise(resolve=>setTimeout(resolve,30));
    }while(Date.now()<deadline);
    assert.ok(snapshot.items.some(i=>i.pinId===pins[2].id),'valid 3D observation reaches Full API');
    assert.ok(!snapshot.items.some(i=>i.pinId==='yellow-loot-box-9115'),'negative evidence survives UDP dispatch');
    assert.ok(!snapshot.items.some(i=>i.pinId===pins[0].id||i.pinId===pins[1].id),'incomplete locations cannot mark progress');
  }finally{udp.close();await srv.stop()}
});
