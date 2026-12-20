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
