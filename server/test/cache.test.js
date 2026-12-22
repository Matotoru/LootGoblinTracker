'use strict';

const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { createServer } = require('../index');

let server;
let baseUrl;

before(async () => {
  server = createServer({
    host: '127.0.0.1',
    httpPort: 0,
    wsPort: 0,
    udpPort: 0,
    commandUdpPort: 0,
    enableAutoPluginSync: false,
    enableSaveWatcher: false,
  });
  const { httpPort } = await server.start();
  baseUrl = `http://127.0.0.1:${httpPort}`;
});

after(async () => {
  if (server) await server.stop();
});

test('Map, overlay and silent scanner agree on verified crate coordinates', async () => {
  const points = await (await fetch(baseUrl + '/api/map/extra_pois.json')).json();
  const {loadOverlayPinsCatalog,loadLiveActionPins} = require('../live_action_matcher');
  const overlay = loadOverlayPinsCatalog();
  const pins = loadLiveActionPins();
  for (const [id, pos] of Object.entries(require('../verified_containers.json'))) {
    for (const list of [points, overlay, pins]) {
      const {wx,wy,wz} = list.find(p=>p.id===id);
      assert.deepEqual({wx,wy,wz}, pos);
    }
  }
});

test('Companion and Native agree on the measured cash, linked pins and unrounded card', async () => {
  const get=async path=>(await (await fetch(baseUrl+path)).json());
  const points=await get('/api/map/extra_pois.json');
  const {pins}=await get('/api/overlay/pins?full=1');
  const byId=new Map(pins.map(p=>[p.id,p]));
  const {links}=require('../place_precision.json');
  const checked=points.filter(p=>p.id==='hidden-package-451' || Object.hasOwn(links,p.id));
  assert.ok(checked.length>500);
  for(const p of checked){
    const pin=byId.get(p.id);
    assert.ok(pin,p.id);
    assert.deepEqual([pin.wx,pin.wy,pin.wz],[p.wx,p.wy,p.wz],p.id);
  }
  const cards=(await get('/api/map/places.json')).pts.cards;
  const id='1s7wnee';
  const i=cards.id.indexOf(id);
  const pin=byId.get(id);
  assert.deepEqual([pin.wx,pin.wy,pin.wz],cards.p.slice(i*3,i*3+3));
});

for (const path of [
  '/api/map/extra_pois.json',
  '/api/map/weapons.json',
  '/api/map/places.json',
  '/api/map/places-vehicles.json',
  '/api/map/leonida.json',
  '/api/map/meta',
  '/api/data/catalog',
  '/api/progress',
]) {
  test(`dynamic JSON cannot be stored by the browser: ${path}`, async () => {
    const response = await fetch(baseUrl + path);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^application\/json\b/);
    await response.json();
    assert.equal(response.headers.get('cache-control'), 'no-store');
  });
}

for (const path of ['/api/map/land.webp', '/api/map/minimap.bin.gz', '/api/map3d/paint.js']) {
  test(`static map asset keeps its one-day cache: ${path}`, async () => {
    const response = await fetch(baseUrl + path);
    await response.arrayBuffer();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'public, max-age=86400');
  });
}

test('places reuse photo matching but refresh updated Scoop coordinates without a restart', async () => {
  const {coordinates}=require('../coordinate_feed');
  const id='scoop-port-west';
  const original=coordinates.observedScoops[id];
  const get=async()=>{
    const r=await fetch(baseUrl+'/api/map/places.json');
    assert.equal(r.headers.get('cache-control'),'no-store');
    const {id:ids,p}= (await r.json()).pts.scoops;
    return p[3*ids.indexOf(id)];
  };
  try {
    assert.equal(await get(),original[0]);
    coordinates.observedScoops[id]=[original[0]+1,...original.slice(1)];
    assert.equal(await get(),original[0]);
    server.refreshMapCatalogs();
    assert.equal(await get(),original[0]+1);
  } finally {
    coordinates.observedScoops[id]=original;
    server.refreshMapCatalogs();
  }
});
