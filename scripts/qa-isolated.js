'use strict';

// Run the interactive suite without sending simulated progress or commands to a live game.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createServer } = require('../server/index');

const urls = [
  '/api/map/extra_pois.json', '/api/map/weapons.json', '/api/map/places.json',
  '/api/map/leonida.json', '/api/data/catalog', '/api/progress', '/api/vodka/config',
];

async function run() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lootgoblin-qa-'));
  // This process owns only the synthetic installations under dir.
  require('../server/port_resolver').runningImages=()=>[];
  fs.writeFileSync(path.join(dir,'vodka.exe'),require('../server/test/runner_fixture')());
  fs.writeFileSync(path.join(dir,'dxgi.dll'),'Menyoo DX12');
  const larp = path.join(dir,'Larp');
  fs.mkdirSync(larp);
  fs.writeFileSync(path.join(larp,'larp.exe'),require('../server/test/runner_fixture')());
  fs.writeFileSync(path.join(larp,'xinput1_4.dll'),'vise_core_bootstrap');
  fs.writeFileSync(path.join(larp,'vise_core.dll'),'stub');
  // Only this isolated browser-test process trusts the inert fixture pair.
  const rules=require('../server/port_resolver').rules;
  const hash=s=>require('node:crypto').createHash('sha256').update(s).digest('hex');
  rules.hostedVisePairs=[...rules.hostedVisePairs,{version:'fixture',proxySha256:hash('vise_core_bootstrap'),coreSha256:hash('stub')}];
  const server = createServer({
    host: '127.0.0.1', httpPort: 0, wsPort: 0, udpPort: 0, commandUdpPort: 0,
    enableSaveWatcher: false, enableAutoPluginSync: false,
    configPath: path.join(dir, 'config.json'), calibrationPath: path.join(dir, 'calibration.json'),
  });
  try {
    const info = await server.start();
    const requests = new Map(urls.map(url => [url, 0]));
    const [serve] = server.httpServer.listeners('request');
    let cached;
    server.httpServer.removeListener('request', serve);
    server.httpServer.on('request', (req, res) => {
      const url = req.url;
      if (url === '/qa-story' && req.method === 'POST') {
        for (const ws of server.wss.clients) {
          ws.send(JSON.stringify({type:'extended_progress_update',extendedProgress:{
            story:[{title:'Prologue',chapter:1,ids:['98c85f2a','62131f35']}]
          }}));
          ws.send(JSON.stringify({type:'checklist_update',checklist:{checklist:{lines:[{key:'story',pct:12.34,value:12.34,source:'percent'}]}}}));
        }
        res.end('ok');
        return;
      }
      if ((url === '/qa-slot-a' || url === '/qa-slot-b') && req.method === 'POST') {
        server.saveWatcher.resetSlot(url.slice(1));
        res.end('ok');
        return;
      }
      if(url==='/qa-effigy-complete'&&req.method==='POST'){
        const ext={...server.saveWatcher.lastExtendedProgress,skunkApeCompleted:true};
        server.saveWatcher.lastExtendedProgress=ext;
        server.saveWatcher.onSaveParsed({extendedProgress:ext});
        res.end('ok');return;
      }
      if(url==='/qa-standout-exact'&&req.method==='POST'){
        const ext={...server.saveWatcher.lastExtendedProgress,standouts:['6a3806d9']};
        server.saveWatcher.lastExtendedProgress=ext;
        server.saveWatcher.onSaveParsed({extendedProgress:ext});
        res.end('ok');return;
      }
      if (['/qa-card-count-3','/qa-card-count-clear'].includes(url) && req.method === 'POST') {
        const ext={...server.saveWatcher.lastExtendedProgress};
        if(url.endsWith('-3'))ext.cardSetsCompleted=3;
        else delete ext.cardSetsCompleted;
        server.saveWatcher.lastExtendedProgress=ext;
        server.saveWatcher.onSaveParsed({extendedProgress:ext});
        res.end('ok');return;
      }
      if (['/qa-bottles-aggregate','/qa-bottles-one','/qa-bottles-clear'].includes(url) && req.method === 'POST') {
        const rows=require('../server/reviewed_bottle_links.json').rows;
        for(const row of rows)server.saveWatcher.knownHashes.delete(row.hashes[0]);
        if(url.endsWith('-one')){
          const item={hash:rows[0].hashes[0],category:'bottles',source:'save_parser'};
          server.saveWatcher.knownHashes.add(item.hash);
          server.saveWatcher.onProgress([item],{});
        }
        const ext={...server.saveWatcher.lastExtendedProgress,bottlesFoundCount:6};
        if(url.endsWith('-clear')) delete ext.bottlesFoundCount;
        server.saveWatcher.lastExtendedProgress=ext;
        server.saveWatcher.onSaveParsed({extendedProgress:ext});
        res.end('ok');return;
      }
      if (['/qa-ordinary-race-one','/qa-ordinary-race-last','/qa-ordinary-race-basic'].includes(url) && req.method==='POST') {
        // Simulate already parsed, exact save-only victories. Real indexed
        // ContentPools/last-result parser coverage is tested separately.
        const id=url.endsWith('-last')?'race-042':url.endsWith('-basic')?'race-038':'race-047';
        const item={hash:'race:'+id,category:'ordinaryRaces',source:'save_parser'};
        server.saveWatcher.knownHashes.add(item.hash);
        server.saveWatcher.onProgress([item],{});
        server.saveWatcher.onSaveParsed({extendedProgress:{}});
        res.end('ok');return;
      }
      if (['/qa-med-one','/qa-med-two','/qa-med-clear'].includes(url) && req.method === 'POST') {
        const row=require('../server/reviewed_completion_links.json').rows.find(r=>r.kind==='meditation'&&r.hashes.length===2);
        const count=url.endsWith('one')?1:url.endsWith('two')?2:0;
        for(const h of row.hashes)server.saveWatcher.knownHashes.delete(h);
        const items=row.hashes.slice(0,count).map(hash=>({hash,category:'meditations',source:'save_parser'}));
        for(const item of items)server.saveWatcher.knownHashes.add(item.hash);
        if(items.length)server.saveWatcher.onProgress(items,{});
        server.saveWatcher.onSaveParsed({extendedProgress:{}});
        res.end('ok');return;
      }
      if (['/qa-encounter-auto-1','/qa-encounter-auto-2'].includes(url) && req.method === 'POST') {
        server.saveWatcher.onSaveParsed({extendedProgress:{encounterGroupStates:{'no-paws-clause':Number(url.at(-1))}}});
        res.end('ok');return;
      }
      if (url === '/qa-containers' && req.method === 'POST') {
        server.saveWatcher.onSaveParsed({extendedProgress:{},savedContainers:[
          {subcat:'hidden-packages',model:0x9e9fb710,x:-3609,y:2075,z:4,observationOnly:true},
          {subcat:'yellow-loot-boxes',x:-4097.077,y:7168.524,z:73.891},
          {subcat:'scoops',x:-4164.173,y:6889.649,z:92.333},
        ]});
        res.end('ok');
        return;
      }
      if (url === '/qa-disconnect' && req.method === 'POST') {
        for (const ws of server.wss.clients) ws.terminate();
        res.end('ok');
        return;
      }
      if (url === '/seed') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(`<!doctype html><script>(async () => {
          for (let i = 0; i < 2; i++) {
            await Promise.all(${JSON.stringify(urls)}.map(async u => (await fetch(u)).arrayBuffer()));
          }
          location.replace('/');
        })();</script>`);
        return;
      }
      if (url === '/' && cached === undefined) cached = urls.every(u => requests.get(u) === 1);
      if (req.method === 'GET' && requests.has(url)) {
        requests.set(url, requests.get(url) + 1);
        if (requests.get(url) === 1) {
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' });
          res.end(JSON.stringify({ legacy: true }));
          return;
        }
      }
      // Redirect the two fixed browser WebSocket URLs to the isolated listener.
      if (url === '/app.js' || url === '/overlay') {
        const file = url === '/app.js' ? 'app.js' : 'overlay.html';
        const body = fs.readFileSync(path.resolve(__dirname, '../dashboard', file), 'utf8');
        res.writeHead(200, { 'Content-Type': file === 'app.js' ? 'application/javascript' : 'text/html; charset=utf-8' });
        const isolated = body.replace(':8765', ':' + info.wsPort);
        res.end(file==='app.js' ? isolated.replace('gallery = window.CollectionUI.mount({',
          'gallery = window.CollectionUI.mount(window.qaAlbum = {')
          .replace('let waypointRevision = 0;', 'let waypointRevision = 0; window.qaGps = {isMarkerFound, computeThresholdCurrent, markerDestination, catalogDestination, uvToLatLng, setGameWaypoint, jumpToMapMarker, state};') : isolated);
        return;
      }
      serve(req, res);
    });
    const test = spawn(process.execPath, [path.join(__dirname, 'qa-live-browser.js'), ...process.argv.slice(2)], {
      stdio: 'inherit',
      env: {
        ...process.env, QA_ISOLATED: '1', QA_SETUP_DIR: dir, QA_URL: 'http://127.0.0.1:' + info.httpPort + '/seed',
        QA_UDP_PORT: String(info.udpPort),
      },
    });
    const [code] = await once(test, 'exit');
    assert.equal(code, 0);
    assert.equal(cached, true, 'Second normal fetch must hit the preloaded browser cache');
    assert.deepEqual(urls.filter(u => requests.get(u) < 2), [], 'Dashboard used stale data');
    console.log('[PASS] Dashboard bypassed cached JSON for all seven endpoints');
  } finally {
    await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
