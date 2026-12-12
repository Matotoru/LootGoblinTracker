'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const { once } = require('node:events');
const { createServer } = require('../index');

async function setup(t) {
  const socket = dgram.createSocket('udp4');
  socket.bind(0, '127.0.0.1');
  await once(socket, 'listening');
  t.after(() => socket.close());
  const commands = [];
  socket.on('message', data => commands.push(JSON.parse(data)));
  const srv = createServer({
    host: '127.0.0.1', httpPort: 0, udpPort: 0, wsPort: 0,
    commandUdpPort: socket.address().port, enableAutoPluginSync: false, enableSaveWatcher: false,
  });
  const info = await srv.start();
  t.after(() => srv.stop());
  const base = 'http://127.0.0.1:' + info.httpPort;
  const progress = () => fetch(base + '/api/progress').then(r => r.json());
  const send = msg => socket.send(Buffer.from(JSON.stringify(msg)), info.udpPort, '127.0.0.1');
  async function until(predicate) {
    for (let i = 0; i < 80; i++) {
      const state = await progress();
      if (predicate(state)) return state;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail('Timed out waiting for ' + predicate);
  }
  async function waypoint(x, y) {
    const r = await fetch(base + '/api/game/waypoint', {
      method: 'POST', body: JSON.stringify({ x, y }), headers: { 'Content-Type': 'application/json' }
    });
    assert.equal(r.status, 200);
  }
  return { send, until, waypoint, commands };
}

test('arrival clears one tracked GPS only on valid nearby XY telemetry', async t => {
  const { waypoint, send, until, commands } = await setup(t);
  await waypoint(10, 10);
  send({ type: 'telemetry', x: 10 });
  send({ type: 'telemetry', x: 10, y: 10, source: 'mock_player' });
  send({ type: 'telemetry', x: 25, y: 25 });
  const far = await until(p => p.lastTelemetry?.x === 25 && commands.length > 0);
  assert.equal(far.activeWaypoint.x, 10);
  send({ type: 'telemetry', pos: { x: 22, y: 26, z: 99 } });
  await until(p => !p.activeWaypoint && commands.length >= 2);
  send({ type: 'telemetry', x: 10, y: 10 });
  await until(p => p.lastTelemetry?.x === 10);
  assert.deepEqual(commands.map(c => c.cmd), ['set_waypoint', 'clear_waypoint']);
  assert.deepEqual(commands[1], { cmd: 'clear_waypoint', x: 10, y: 10 });
});

test('in-game GPS removal is scoped to its coordinates and sends no clear command', async t => {
  const { waypoint, send, until, commands } = await setup(t);
  await waypoint(123, 456);
  send({ type: 'waypoint_removed', x: 1, y: 2 });
  send({ type: 'telemetry', x: 1111, y: 999 });
  const state = await until(p => p.lastTelemetry && commands.length > 0);
  assert.equal(state.activeWaypoint.y, 456);
  send({ type: 'waypoint_removed', x: 123, y: 456 });
  await until(p => !p.activeWaypoint);
  assert.equal(commands.length, 1);
});

test('old unlock-only events cannot credit inventory or completed playlists', async t => {
  const { send, until } = await setup(t);
  const item = { type: 'progress_update', category: 'weapons', item_hash: '0x0094be96' };
  send({ ...item, source: 'runtime_hook' });
  send({ type: 'checklist_update', counts: { cat_playlists: 7, playlists: 4 } });
  const state = await until(p => p.checklist.counts.playlists === 4);
  assert.equal(state.items.length, 0);
  send({ ...item, source: 'weapon_owned' });
  const owned = await until(p => p.items.length === 1);
  assert.equal(owned.items[0].source, 'weapon_owned');
});

test('save parser reads vehicle flags and requires ownership for variants', () => {
  const script = `
import json, sys
sys.path.insert(0, sys.argv[1])
import save_parser_bridge as bridge
import compendium, weaponunlocks
from unittest.mock import patch
sample = json.dumps({"CodeSaveBlocks": [{"Name": "dbf71c51", "Data": {"DiscoverableMemoryData": [{
    "DiscoverableType": 3, "NameHashes": {"$data": [0xc1e908d2, 0x1044926f]}, "Flags": {"$data": [3,0]}
}]}}]}).encode()
rows = [{'id':'0094be96', 'name':'weaponkit_test', 'discovered':True},
        {'id':'026f10c5', 'name':'weaponkit_owned', 'discovered':True},
        {'id':'11223344', 'name':'weaponspec_test', 'discovered':True}]
cars = {'group':'vehicles', 'entries':[], 'otherListed':[{'id':'e54c8bcf','flag':1},{'id':'deadbeef','flag':1}]}
with patch.object(compendium, 'read', return_value={'types':[cars,{'group':'weapons','entries':rows}]}), \
     patch.object(weaponunlocks.fl, 'Save'), patch.object(weaponunlocks, 'owned', return_value={0x026f10c5: ('player',)}):
    items, _, _, _, extended = bridge.extract_from_jsav_bytes(sample)
    with patch.object(weaponunlocks, 'owned', side_effect=ValueError):
        fallback, _, _, _, partial = bridge.extract_from_jsav_bytes(sample)
    print(json.dumps([items, extended['weapons'], fallback, partial]))
`;
  const result = require('node:child_process').execFileSync('python',
    ['-c', script, require('node:path').resolve(__dirname, '..')], { encoding: 'utf8' });
  const [vehicles, weapons, fallback, partial] = JSON.parse(result);
  assert.deepEqual(vehicles, [{ hash: 'c1e908d2', category: 'vehicles', flags: 3 }, { hash: 'e54c8bcf', category: 'vehicles' }]);
  assert.deepEqual(weapons.sort(), ['026f10c5', '11223344']);
  assert.deepEqual(fallback, vehicles);
  assert.equal(partial.inventoryUnavailable, true);
  assert.deepEqual(partial.weapons, ['11223344']);
});
