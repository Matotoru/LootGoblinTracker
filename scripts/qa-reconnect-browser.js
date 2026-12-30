'use strict';
// A restart can leave HTTP available on its previous port while WS moves.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { createServer } = require('../server');
const { CdpClient, waitForCdpTarget, findBrowserBinary, sendUdpJson } = require('./qa-live-browser');

async function inspectMap(page, info) {
  await page.call('Page.bringToFront');
  const base = 'http://127.0.0.1:' + info.httpPort;
  const catalog = await (await fetch(base + '/api/overlay/pins?full=1')).json();
  const pin = catalog.pins.find(p => p.gpsZ === 20 && Math.abs(p.wz - 20) > 2 &&
    !p.f && !p.missionOnly && p.name.length < 100 && Math.abs(p.wx) < 4000 && Math.abs(p.wy) < 4000 &&
    catalog.pins.every(q => q === p || Math.hypot(p.wx - q.wx, p.wy - q.wy) > 40));
  assert.ok(pin);
  console.log('GPS fixture:', pin.id, pin.name, pin.wz, pin.gpsZ);
  await sendUdpJson(info.udpPort, '127.0.0.1', {type:'telemetry', x:pin.wx, y:pin.wy, z:80});
  await page.waitFor("return !!document.querySelector('.leaflet-overlay-pane path')", 'Player marker');
  const pressCenter = async () => {
    await page.eval("document.querySelector('.leaflet-popup-close-button')?.click()");
    await delay(350);
    await sendUdpJson(info.udpPort, '127.0.0.1', {type:'telemetry', x:pin.wx, y:pin.wy, z:80});
    await delay(250);
    return page.eval(`const map = document.getElementById('map');
      map.dispatchEvent(new MouseEvent('click', { bubbles:true, clientX:innerWidth/2, clientY:innerHeight/2 }));
      return document.querySelector('.ov-popup strong')?.textContent;`);
  };
  assert.equal(await pressCenter(), pin.name);
  await page.eval("document.querySelector('.ov-popup button').click()");
  await page.waitFor("return (await (await fetch('/api/progress')).json()).activeWaypoint", 'GPS command');
  const wp = (await (await fetch(base + '/api/progress')).json()).activeWaypoint;
  console.log('GPS result:', wp.name, wp.z, wp.hasElevation);
  const mark = async found => {
    const refreshes = "performance.getEntriesByName(location.origin+'/api/overlay/pins?full=1').length";
    const before = await page.eval('return ' + refreshes);
    const {profile,slot,gameSync,scopeVersion} = catalog;
    const r = await fetch(base + '/api/overlay/pin-toggle', {method:'POST',
      headers:{Origin:base,'Content-Type':'application/json'},
      body:JSON.stringify({profile,slot,gameSync,scopeVersion,id:pin.id,found})});
    assert.equal(r.status, 200);
    await page.waitFor('return ' + refreshes + ' > ' + before, 'Updated map snapshot');
  };
  await page.eval("document.querySelector('.leaflet-popup-close-button').click();document.querySelector('#ov-hide-found').click()");
  await mark(true);
  const hidden = (await pressCenter()) !== pin.name;
  console.log('Hide Found after manual mark:', hidden);
  await mark(false);
  assert.equal(await pressCenter(), pin.name);
  assert.deepEqual([wp.x,wp.y,wp.z,wp.name,wp.hasElevation], [pin.wx,pin.wy,pin.gpsZ,pin.name,false]);
  assert.ok(hidden);
  await sendUdpJson(info.udpPort, '127.0.0.1', {type:'telemetry', ts:Date.now(),
    pos:{x:pin.wx,y:pin.wy,z:80}, sender_id:'f'.repeat(32), sender_seq:1,
    runtime_profile:'lmb_native', runtime_capabilities:1});
  await page.waitFor("return document.querySelector('.ov-popup button')?.disabled", 'Position-only GPS guard');
  console.log('Position-only GPS blocked');
  assert.deepEqual(page.exceptions, []);
}

async function main() {
  const parent = path.resolve(__dirname, '../dist');
  fs.mkdirSync(parent, { recursive: true });
  const dir = fs.mkdtempSync(path.join(parent, 'reconnect-'));
  const configPath = path.join(dir, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({ saveDiscoveryDisabled: true, onboardingSeen: true }));
  const localFetch = global.fetch;
  global.fetch = (url, opts) => new URL(url).hostname === '127.0.0.1'
    ? localFetch(url, opts) : Promise.reject(Error('offline'));
  const start = httpPort => createServer({ rootDir: dir, configPath, httpPort,
    wsPort: 0, udpPort: 0, commandUdpPort: 0, enableSaveWatcher: false,
    enableAutoPluginSync: false, saveDirs: [] });
  let server = start(0);
  let browser, cdp;
  const tabs = new Map();
  async function checkConnections() {
    for (let i = 0; i < 80 && server.wss.clients.size !== 4; i++) await delay(200);
    console.log('Connected pages:', server.wss.clients.size);
    for (const [name, tab] of tabs) {
      console.log(name, await tab.eval("return [document.visibilityState, performance.getEntriesByName(location.origin+'/api/health').map(t => [t.responseStatus, Math.round(t.duration)])]"));
      assert.deepEqual(tab.exceptions, []);
    }
    assert.equal(server.wss.clients.size, 4);
  }
  try {
    const first = await server.start();
    const url = 'http://127.0.0.1:' + first.httpPort + '/';
    const profile = path.join(dir, 'chrome');
    browser = spawn(findBrowserBinary(), ['--headless=new', '--disable-gpu', '--no-first-run',
      '--disable-background-networking', '--no-default-browser-check', '--remote-debugging-port=0',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--user-data-dir=' + profile, url],
      { stdio: 'ignore' });
    cdp = new CdpClient(await waitForCdpTarget(profile, url));
    await cdp.connect();
    await cdp.waitFor("return document.querySelector('#ws-status')?.textContent.trim()==='Connected'", 'Dashboard');
    await cdp.waitFor("return !!window.LeonidaHDMap?.layer?._map", 'Map ready');
    await cdp.eval(`document.querySelector('#btn-route-mode').click();
      const map = LeonidaHDMap.layer._map;
      map.fire('click', { latlng:L.latLng(120/64,100/64), containerPoint:L.point(-100,-100) });
      document.querySelector('#btn-route-gps').click();`);
    const caption = "document.querySelector('#btn-route-gps').textContent";
    await cdp.waitFor("return " + caption + ".includes('Waiting for game')", 'Waiting for first telemetry');
    assert.equal(server.wss.clients.size, 1);
    for (const client of server.wss.clients) client.terminate();
    await cdp.waitFor("return document.querySelector('#ws-status').textContent.trim()==='Connected' && " +
      caption + ".includes('Resume GPS')", 'Waiting route paused on disconnect', 8000);
    console.log('After reconnect:', await cdp.eval('return ' + caption));
    await cdp.eval("document.querySelector('#btn-route-clear').click();document.querySelector('#btn-route-mode').click()");
    for (const route of ['overlay', 'notifications', 'map-overlay']) {
      await cdp.call('Target.createTarget', { url: url + route, background: true });
    }
    await checkConnections();
    for (const route of ['overlay', 'notifications', 'map-overlay']) {
      const tab = new CdpClient(await waitForCdpTarget(profile, url + route));
      await tab.connect();
      tabs.set(route, tab);
    }
    await cdp.eval("document.querySelector('#screen-gallery').click()");
    await cdp.waitFor("return !!document.querySelector('.album-cover[data-group=playlists]')", 'Album');
    const groups = await cdp.eval("return Array.from(document.querySelectorAll('.album-cover'), x => x.dataset.group)");
    console.log('Album:', groups.join(', '));
    assert.equal(new Set(groups).size, 16);
    await inspectMap(tabs.get('map-overlay'), first);
    await server.stop();
    server = start(first.httpPort);
    const next = await server.start();
    console.log('WS port change', first.wsPort, next.wsPort);
    assert.notEqual(first.wsPort, next.wsPort);
    await checkConnections();
    await cdp.waitFor("return document.querySelector('#ws-status')?.textContent.trim()==='Connected'", 'Dashboard reconnect');
    assert.deepEqual(cdp.exceptions, []);
  } finally {
    for (const tab of tabs.values()) tab.close();
    cdp?.close();
    if (browser && browser.exitCode === null) browser.kill();
    await server.stop();
    global.fetch = localFetch;
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
