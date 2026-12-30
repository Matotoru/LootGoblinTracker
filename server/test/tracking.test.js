'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const { once } = require('node:events');
const { createServer } = require('../index');

async function setup(t, configPath) {
  const socket = dgram.createSocket('udp4');
  socket.bind(0, '127.0.0.1');
  await once(socket, 'listening');
  t.after(() => socket.close());
  const commands = [];
  socket.on('message', data => commands.push(JSON.parse(data)));
  const srv = createServer({
    host: '127.0.0.1', httpPort: 0, udpPort: 0, wsPort: 0,
    configPath, commandUdpPort: socket.address().port, enableAutoPluginSync: false, enableSaveWatcher: false,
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
  async function waypoint(x, y, z) {
    const r = await fetch(base + '/api/game/waypoint', {
      method: 'POST', body: JSON.stringify({ x, y, z }), headers: { Origin: base, 'Content-Type': 'application/json' }
    });
    assert.equal(r.status, 200);
  }
  return { send, until, progress, waypoint, commands };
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

test('arrival respects known elevation but never treats fallback heights as measured', async t => {
  const { waypoint, send, until, commands } = await setup(t);
  await waypoint(-2547.111, -2337.101, 400.667);
  send({ type:'telemetry', pos:{ x:-2547, y:-2337, z:0 } });
  const below = await until(p => p.lastTelemetry?.x === -2547);
  assert.equal(below.activeWaypoint.z, 400.667);
  send({ type:'telemetry', x:-2547, y:-2337, z:399 });
  await until(p => !p.activeWaypoint && commands.length === 2);
  await waypoint(1, 2, 20);
  send({ type:'telemetry', x:1, y:2, z:155 });
  await until(p => !p.activeWaypoint && commands.length === 4);
  await waypoint(3, 4, 150);
  send({ type:'telemetry', x:3, y:4 });
  await until(p => !p.activeWaypoint && commands.length === 6);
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

test('a collectible query cannot prove weapon ownership over UDP', async t => {
  const { send, until } = await setup(t);
  const event = { type: 'progress_update', source: 'weapon_owned', category: 'weapons' };
  const hash = '0x2c65966e';
  const wrong = '0xB2C37E9607C2C225';
  send({ ...event, item_hash: hash, native_id: wrong });
  send({ ...event, native_id: wrong, items: [{ item_hash: hash }] });
  send({ ...event, items: [
    { item_hash: hash, native_id: ['0x0368842118780FA2'] },
    { item_hash: '0x0094be96', native_id: '0x770BD74372134FD0' }
  ] });
  const first = await until(p => p.items.some(row => row.hash === '0094be96'));
  assert.equal(first.items.some(row => row.hash === '2c65966e'), false);
  send({ ...event, item_hash: hash, native_id: '0x0368842118780FA2' });
  await until(p => p.items.some(row => row.hash === '2c65966e' && row.collected));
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
rows = [{'id':'2468abcd', 'name':'weaponspec_hidden', 'discovered':True,'flag':2},
        {'id':'0094be96', 'name':'weaponkit_test', 'discovered':True},
        {'id':'026f10c5', 'name':'weaponkit_owned', 'discovered':True},
        {'id':'11223344', 'name':'weaponspec_test', 'discovered':True}]
cars = {'group':'vehicles', 'entries':[], 'otherListed':[{'id':'e54c8bcf','flag':1},{'id':'deadbeef','flag':1}]}
with patch.object(compendium, '_lists', return_value={5:[(0x0094be96,1),(0x026f10c5,1)]}), patch.object(compendium, 'read', return_value={'types':[cars,{'group':'weapons','entries':rows}]}), \
     patch.object(weaponunlocks.fl, 'Save'), patch.object(weaponunlocks, 'owned', return_value={0x026f10c5: ('player',)}):
    items, _, _, _, extended = bridge.extract_from_jsav_bytes(sample)
    assert [r['id'] for r in extended['collection']['vehicles']] == ['c1e908d2']
    grouped = bridge.extract_from_jsav_bytes(b'JSAV')[-1]
    assert [r['id'] for r in grouped['collection']['weapons']] == ['0094be96','026f10c5']
    assert grouped['weapons']==['026f10c5','11223344']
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

test('preset identity, duplicate map locations and indexed collectible groups', () => {
  const script = `
import sys, json
sys.path.insert(0,sys.argv[1])
import save_parser_bridge as bridge
from unittest.mock import patch
import compendium, collectibles2 as coll
catalog = bridge.build_catalog_meta()
cars = {'group':'vehicles', 'entries':[], 'otherListed':[
    {'id':'55d2367e','flag':1},{'id':'094d3020','flag':0},{'id':'c1e908d2','flag':1}]}
with patch.object(compendium,'read',return_value={'types':[cars]}):
    ep = bridge.extract_from_jsav_bytes(b'{}')[-1]
rows = [x for x in catalog['standouts'] if x['id'] in ep['standouts']]
assert len(rows)==1 and rows[0]['label']=='Gold Rush Tempesta'
assert set(rows[0]['locations'])=={'standout-vehicle-090','standout-vehicle-240','standout-vehicle-089'}
assert not set(ep['standouts']).intersection(ep['vehicles'])
facial_hair = {'5e1fabd5', 'ddc7ab2b', 'f288d4ad', 'e219f40f', '4e590c48', 'adbf8b5b'}
resolved = {k for g in ('kenton','rocks') for k,e in catalog['collectionDetails'][g]['items'].items() if e.get('resolved')}
assert len(resolved)==20 and '3d3c36d9' in resolved
masks = {'b251a511', '0eab5dc3'}
publications = {k for k,e in catalog['collectionDetails']['magazines']['items'].items() if e.get('resolved')}
assert len(publications)==16 and 'bddb04f2' in publications
playlists = {k for k,e in catalog['collectionDetails']['playlists']['items'].items() if e.get('resolved')}
assert playlists == {'9d1f8143','03b2ce68','0e91e426','6b7782d1','7d35264c','e04d6c7b','6b0a8203'}
assert len(catalog['extraCollectibles'])==201
assert len(catalog['unnamedCollectibles'])==47
assert not playlists.intersection(catalog['unnamedCollectibles'])
assert not publications.intersection(catalog['unnamedCollectibles'])
assert not facial_hair.intersection(catalog['unnamedCollectibles'])
assert all(row['locations'] for row in catalog['standouts'] if row['label'] in
           ['Peacock Sovereign', 'Cheshire Rebel', 'Tormentor Street Blazer', "She's All That Blista"])
locations = [loc for row in catalog['standouts'] for loc in row['locations']]
assert len(locations)==len(set(locations)) and len(locations)>=256
assert {row['id'] for row in catalog['extraCollectibles']} == {
    bridge.norm_hash(k) for k in [*coll.SCAN146,*coll.DOUBLOONS_OCIO,*coll.MAGAZINE_UNNAMED.values()]} | facial_hair | masks | resolved | publications | playlists
assert len([r for r in catalog['standouts'] if r['label']=='Independence Boomazoom'])==1
assert bridge.standout_presets()[1]['044a4c13']=='f7f4b8ee'
import garage, featurelib
tabs = {'U': {'pos': {0x01832c64:[0], coll.SCAN146[0]:[1], coll.SCAN146[1]:[2]}}}
with patch.object(featurelib, 'Save'), patch.object(coll, '_tables', return_value=tabs), patch.object(coll, '_entry', side_effect=[(1,5),(2,7),(0,0)]), patch.object(garage, '_view', return_value={'vehicles':[{'cols':{garage.V_PRESET:0x52d5b685}}, {'cols':{garage.V_PRESET:0}}]}):
    found, _, _, _, binary = bridge.extract_from_jsav_bytes(b'JSAV')
assert binary['standouts']==['52d5b685']
assert binary['unnamedCollectibles']==['01832c64']
assert {r['hash'] for r in found if r['category']=='collectible'}=={'01832c64',bridge.norm_hash(coll.SCAN146[0])}
# A save snapshot must link every GameShape site without needing live telemetry.
site_keys = [int(h,16) for g in ('wyman','style','scans','kenton','coins','rocks','flamingos','watches','playlists')
             for h,e in catalog['collectionDetails'][g]['items'].items() if 'markerId' in e or 'worldGroup' in e]
assert len(set(site_keys)) == len(site_keys) == 718
# Meteorites require InfiniteCollectibles with a nonzero find count; all other indexed sites use Unique fixture rows.
meteorite_keys = {key for key in site_keys if bridge.norm_hash(key) in bridge.METEORITE_SAVE_KEYS or key == bridge.AMBIGUOUS_INFINITE_COLLECTIBLE}
tabs = {'U': {'pos': {key:[i] for i,key in enumerate(site_keys) if key not in meteorite_keys}},
        'I': {'pos': {key:[i] for i,key in enumerate(site_keys) if key in meteorite_keys}}}
with patch.object(featurelib,'Save'), patch.object(coll,'_tables',return_value=tabs), patch.object(coll,'_entry',side_effect=lambda _tabs, name, _i: (1,5,1) if name=='I' else (1,5)), patch.object(garage,'_view',return_value={'vehicles':[]}):
    found = bridge.extract_from_jsav_bytes(b'JSAV')[0]
assert {r['hash'] for r in found if r['category']=='collectible'} == {bridge.norm_hash(k) for k in site_keys if k != bridge.AMBIGUOUS_INFINITE_COLLECTIBLE}
assert not any(r['hash']=='bb37d528' for r in found)
print(json.dumps([len(catalog['standouts']), len(ep['standouts'])]))
`;
  const result = require('node:child_process').execFileSync('python',
    ['-c', script, require('node:path').resolve(__dirname, '..')], {encoding:'utf8'});
  const [total,found] = JSON.parse(result);
  assert.ok(total >= 200);
  assert.equal(found,1);
});

test('indexed Standout discoveries survive unavailable statistics and overlap with garage only once', () => {
  const script = `
import sys,json
sys.path.insert(0,sys.argv[1])
import save_parser_bridge as bridge, compendium, featurelib, garage
from unittest.mock import patch
lists = {3:[(0x35b11e27,1),(0x757c3544,3),(0x9ddd0a6e,1),(0xc36803f9,0),(0xc1e908d2,1)]}
cars = [{'cols':{garage.V_PRESET:key}} for key in [0x757c3544,0x9cf77514]]
with patch.object(featurelib,'Save'), patch.object(compendium,'_lists',return_value=lists), patch.object(compendium,'read',side_effect=ValueError), patch.object(garage,'_view',return_value={'vehicles':cars}):
    ep=bridge.extract_from_jsav_bytes(b'JSAV')[-1]
    print(json.dumps(ep['standouts']))
`;
  const found = JSON.parse(require('node:child_process').execFileSync('python',
    ['-c', script, require('node:path').resolve(__dirname, '..')], {encoding:'utf8'}));
  assert.deepEqual(found, ['757c3544',require('../standout_keys.json')['9ddd0a6e']].sort());
});

test('indexed collection includes all discovered groups without granting ownership', () => {
  const script = `
import sys,json
sys.path.insert(0,sys.argv[1])
import save_parser_bridge as bridge, compendium, featurelib
from unittest.mock import patch
lists = {0:[(11,1),(11,1)],1:[(12,3),(13,0),(17,2)],3:[(14,1)],5:[(15,1)],6:[(16,1)]}
with patch.object(featurelib,'Save'), patch.object(compendium,'_lists',return_value=lists), patch.object(compendium,'read',side_effect=ValueError):
    ep=bridge.extract_from_jsav_bytes(b'JSAV')[-1]
    assert ep['animals']==['0000000c']
    with patch.object(bridge,'owned_variant_ids',return_value={'6267136c'}):
        recovered=bridge.extract_from_jsav_bytes(b'JSAV')[-1]
        assert recovered['weapons']==['6267136c']
    print(json.dumps([ep['collection'],ep['weapons']]))
`;
  const [groups, owned] = JSON.parse(require('node:child_process').execFileSync('python',
    ['-c', script, require('node:path').resolve(__dirname, '..')], {encoding:'utf8'}));
  assert.deepEqual(Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,v.map(x=>x.id)])),
    {people:['0000000b'],animals:['0000000c'],vehicles:['0000000e'],weapons:['0000000f'],equipment:['00000010']});
  assert.deepEqual(owned, []);
});

test('offline pickup survives tracker restart without awarding another save', async t => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'loot-pickup-'));
  const config = path.join(dir,'config.json');
  try {
    await t.test('capture local plugin transitions', async child => {
      const first = await setup(child,config);
      const event = {type:'progress_update',source:'collectible_pickup',category:'collectibles',pos:{x:-5919,y:-6176}};
      first.send({...event,item_hash:'0x0000000094CD88A2'});
      first.send({...event,item_hash:'0x0000000001832C64',source:'runtime_hook',native_id:'0xB2C37E9607C2C225'});
      first.send({...event,item_hash:'0x0000000003B2CE68',pos:{x:0,y:0}});
      first.send({...event,item_hash:'0x00000000D45BEFC0'});
      first.send({...event,item_hash:'0x00000000071074bd'});
      const state = await first.until(s=>s.pickupLocations?.['071074bd']);
      assert.deepEqual(state.pickupLocations,{'071074bd':[-5919,-6176]});
      assert.ok(!state.pickupLocations.d45befc0,'Reviewed flamingo location cannot be overwritten by player position');
      assert.ok(!state.items.some(i=>i.hash==='94cd88a2'));
    });
    const restarted = await setup(t,config);
    const state = await restarted.progress();
    assert.deepEqual(state.pickupLocations,{'071074bd':[-5919,-6176]});
    assert.equal(state.totalTracked,0);
    assert.deepEqual(state.items,[]);
  } finally {
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
