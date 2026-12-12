'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { WebSocket } = require('ws');

const { createServer } = require('../index');

function waitForWsMessage(ws, predicate, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error(`Timed out after ${timeoutMs}ms waiting for WebSocket message`));
    }, timeoutMs);

    function onMsg(raw) {
      let msg;
      try {
        msg = JSON.parse(raw.toString('utf8'));
      } catch {
        return;
      }
      if (predicate(msg)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(msg);
      }
    }

    ws.on('message', onMsg);
  });
}

function sendUdpJson(port, host, payload) {
  return new Promise((resolve, reject) => {
    const sock = dgram.createSocket('udp4');
    const buf = Buffer.from(JSON.stringify(payload), 'utf8');
    sock.send(buf, port, host, (err) => {
      sock.close();
      if (err) reject(err);
      else resolve();
    });
  });
}

test('Beta features: update-check API and UDP gang_slot / checklist / region updates -> WS & /api/progress', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-features-'));
  const calibrationPath = path.join(tmpDir, 'calibration.json');

  const server = createServer({
    host: '127.0.0.1',
    httpPort: 18181,
    wsPort: 18182,
    udpPort: 18183,
    calibrationPath,
    enableSaveWatcher: false,
  });

  let ws = null;
  try {
    const info = await server.start();
    const baseUrl = `http://127.0.0.1:${info.httpPort}`;

    // 1. GET /api/app/update-check returns valid JSON with beta version
    const updRes = await fetch(`${baseUrl}/api/app/update-check`);
    assert.equal(updRes.status, 200);
    const upd = await updRes.json();
    assert.equal(upd.currentVersion, '1.2.0-beta.1');
    assert.equal(typeof upd.updateAvailable, 'boolean');
    assert.ok(typeof upd.releaseUrl === 'string' && upd.releaseUrl.length > 0);

    // Connect WebSocket
    ws = new WebSocket(`ws://127.0.0.1:${info.wsPort}`);
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });

    // 2. UDP gang_slot_update -> broadcasts gang_details & resolves 'Office Safe' (0xc8134591)
    const gangPromise = waitForWsMessage(ws, (m) => m.type === 'gang_details');
    await sendUdpJson(info.udpPort, '127.0.0.1', {
      type: 'gang_slot_update',
      owner_hash: '0x1234abcd',
      slot: '0x0e3a164e',
      item_hash: '0xc8134591',
      taken: true,
    });
    const gangMsg = await gangPromise;
    assert.ok(gangMsg.gangDetails && gangMsg.gangDetails['1234abcd']);
    assert.equal(gangMsg.gangDetails['1234abcd'].items[0].item, 'Office Safe');
    assert.equal(gangMsg.gangDetails['1234abcd'].items[0].taken, true);

    // 3. UDP checklist_update -> broadcasts checklist_update & updates /api/progress
    const clPromise = waitForWsMessage(ws, (m) => m.type === 'checklist_update');
    await sendUdpJson(info.udpPort, '127.0.0.1', {
      type: 'checklist_update',
      counts: { stunts: 5, hoops: 3 },
    });
    const clMsg = await clPromise;
    assert.equal(clMsg.checklist.counts.stunts, 5);
    assert.equal(clMsg.checklist.counts.hoops, 3);

    // 4. UDP region_update -> broadcasts regions_update & updates /api/progress
    const regPromise = waitForWsMessage(ws, (m) => m.type === 'regions_update');
    await sendUdpJson(info.udpPort, '127.0.0.1', {
      type: 'region_update',
      slug: 'vicecity',
      name: 'Vice City',
    });
    const regMsg = await regPromise;
    assert.ok(regMsg.exploredRegions.visitedCount >= 1);
    assert.ok(regMsg.exploredRegions.visited.some((r) => r.slug === 'vicecity'));

    // 5. Random event / encounter proximity packets must be ignored completely
    let receivedRandomEvent = false;
    const onRandomMsg = (raw) => {
      try {
        const m = JSON.parse(raw.toString('utf8'));
        if (m.source === 'random_event' || m.category === 'encounters') receivedRandomEvent = true;
      } catch {}
    };
    ws.on('message', onRandomMsg);
    await sendUdpJson(info.udpPort, '127.0.0.1', {
      type: 'progress_update',
      source: 'random_event',
      category: 'encounters',
      item_hash: '0xdeadbeef',
      pos: { x: 100, y: 200, z: 10 },
    });
    await new Promise((r) => setTimeout(r, 150));
    ws.off('message', onRandomMsg);
    assert.equal(receivedRandomEvent, false, 'Must NOT broadcast random_event proximity progress');

    // 6. GET /api/progress exposes merged live state (without random_event)
    const progRes = await fetch(`${baseUrl}/api/progress`);
    assert.equal(progRes.status, 200);
    const prog = await progRes.json();
    assert.equal(prog.totalTracked, 0);
    assert.equal(prog.gangDetails['1234abcd'].items[0].item, 'Office Safe');
    assert.equal(prog.checklist.counts.stunts, 5);
    assert.equal(prog.checklist.counts.hoops, 3);
    assert.ok(prog.exploredRegions.visitedCount >= 1);
  } finally {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.close();
    }
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Beta features: Python save_parser_bridge returns exploredRegions, gangDetails, and checklist on JSAV', () => {
  const bridgePath = path.resolve(__dirname, '..', 'save_parser_bridge.py');
  const pyCode = [
    'import json, sys',
    'from pathlib import Path',
    'sys.path.insert(0, str(Path(sys.argv[1]).parent))',
    'import save_parser_bridge as spb',
    'sample = json.dumps({"CodeSaveBlocks": [{"Name": "e4fcc5fa", "Data": {"bc515b02": {"keys": ["0x00f01fa2"], "stateFlags": [1], "foundCounts": [1]}}}]}).encode("utf-8")',
    'items, cl, gd, reg = spb.extract_from_jsav_bytes(sample)',
    'print(json.dumps({"items": len(items), "hasChecklist": cl is None or isinstance(cl, dict), "hasGangDetails": isinstance(gd, dict), "exploredRegions": reg}))',
  ].join('\n');

  const out = execFileSync('python', ['-c', pyCode, bridgePath], { encoding: 'utf8' });
  const parsed = JSON.parse(out.trim());
  assert.ok(parsed.items >= 1);
  assert.equal(parsed.hasChecklist, true);
  assert.equal(parsed.hasGangDetails, true);
  assert.equal(typeof parsed.exploredRegions.visitedCount, 'number');
  assert.equal(parsed.exploredRegions.totalNamed, 52);
});
