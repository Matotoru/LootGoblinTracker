'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { WebSocket } = require('ws');
const { createServer } = require('../index');

test('GPS ignores delayed acknowledgements for another location or floor', {timeout:5000}, async t => {
  const f = await fixture(t);
  const ws = f.socket('observer');
  t.after(() => ws.terminate());
  await once(ws,'open');
  const target = { x:-2547.111, y:-2337.101, z:400.667 };
  const old = { x:10, y:20, z:30 };
  for (const point of [old,target]) assert.equal((await f.request('/api/game/waypoint',point)).status,200);
  const received = [];
  const done = new Promise(resolve => ws.on('message', raw => {
    const msg = JSON.parse(raw);
    if (msg.type !== 'waypoint_ack') return;
    received.push(msg.ok);
    if (msg.ok) resolve();
  }));
  function ack(coords, ok) {
    const msg = {type:'waypoint_ack', action:'set', ok, ...coords};
    f.server.udpSocket.emit('message', Buffer.from(JSON.stringify(msg)), {address:'127.0.0.1'});
  }
  ack(old,false);
  ack({...target,z:0},false);
  ack({x:-2547.11,y:-2337.10,z:400.67},true);
  await done;
  assert.deepEqual(received,[true]);
});

async function fixture(t, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lgt-rc-'));
  t.after(() => fs.rmSync(dir, {recursive:true,force:true}));
  let srv, info, base;
  t.after(async () => { if (srv) await srv.stop(); });
  async function restart() {
    if (srv) await srv.stop();
    srv = createServer({httpPort:0, wsPort:0, udpPort:0, commandUdpPort:0,
      enableSaveWatcher:false, enableAutoPluginSync:false, configPath:path.join(dir,'config.json'), ...extra});
    info = await srv.start();
    base = 'http://127.0.0.1:' + info.httpPort;
  }
  await restart();
  async function request(url, data) {
    return fetch(base+url,{method:data?'POST':'GET',headers:{Origin:base,'Content-Type':'application/json'},
      body:data?JSON.stringify(data):undefined});
  }
  const pins = async () => (await (await request('/api/overlay/pins?full=1')).json()).pins;
  const post = async (url,data) => {
    const res = await request('/api/overlay/'+url,data);
    assert.equal(res.status,200);
    return res.json();
  };
  return {dir,request,post,pins,restart,get server(){return srv;},get udpPort(){return info.udpPort;},get watcher(){return srv.saveWatcher;},
    socket:role=>new WebSocket('ws://127.0.0.1:'+info.wsPort+'/?role='+role,{origin:base})};
}

test('A stalled companion cannot queue hours of telemetry and can reconnect to the latest position', {timeout:15000}, async t=>{
  const f=await fixture(t);
  const mobile=f.socket('observer');
  await once(mobile,'open');
  t.after(()=>mobile.terminate());
  mobile.pause();
  const [peer]=f.server.wss.clients;
  const message=Buffer.from(JSON.stringify({type:'telemetry',x:42,y:100,z:3,zone_hash:'0x12345678'}));
  let peak=0;
  for(let i=0;i<72000;i++) {
    f.server.udpSocket.emit('message',message,{address:'127.0.0.1'});
    peak=Math.max(peak,peer.bufferedAmount);
    if(i%500===499) await new Promise(resolve=>setImmediate(resolve));
  }
  t.diagnostic('Peak WebSocket queue in bytes: '+peak);
  assert.ok(peak<65536);
  assert.equal(peer.readyState,WebSocket.OPEN);
  f.server.udpSocket.emit('message',Buffer.from('{"type":"telemetry","x":87,"y":12}'),{address:'127.0.0.1'});
  const latest=new Promise(resolve=>mobile.on('message',raw=>{
    if (JSON.parse(raw).x===87) resolve();
  }));
  mobile.resume();
  await latest;
  mobile.close();
  const next=f.socket('observer');
  await once(next,'open');
  t.after(()=>next.terminate());
  next.send('{"type":"get_state"}');
  const [snapshot]=await once(next,'message');
  assert.equal(JSON.parse(snapshot).telemetry.x,87);
});

test('Weapon locations preserve multi-spawn IDs, unmatched catalog pins and local fallbacks',()=>{
  const locations=require('../../dashboard/weapon_locations');
  const originals=[{id:'one',kitHash:'a',wx:1,wy:0,isUnique:true},
    {id:'two',kitHash:'a',wx:2,wy:0,isUnique:true},
    {id:'three',kitHash:'b',wx:3,wy:1,isUnique:true}];
  const rows=locations(originals,[{id:'a'},{id:'b'},{id:'c'}],
    {a:{pins:[['p',1.2,0],['q',2.2,0]]},c:{pins:[['r',200,100]]}},h=>h);
  assert.deepEqual(rows.flatMap(r=>r.locations.map(p=>[p.id,p.wx])),
    [['one',1.2],['two',2.2],['three',3],['unique-io-r',200]]);
  assert.equal(originals[0].wx,1);
});

test('All live pickup coordinates agree with Native by ID',()=>{
  const {loadLiveActionPins,loadOverlayPinsCatalog}=require('../live_action_matcher');
  const native=new Map(loadOverlayPinsCatalog().map(p=>[p.id,p]));
  for (const pin of loadLiveActionPins()) {
    const target=native.get(pin.id);
    assert.ok(target,pin.id);
    assert.deepEqual([pin.wx,pin.wy],[target.wx,target.wy],pin.id);
  }
});

test('Diagnostic failures survive HTTP 200 without exposing log text in the summary',async t=>{
  const f=await fixture(t,{saveDirs:[]});
  const bin=path.join(f.dir,'bin');
  fs.mkdirSync(path.join(bin,'shvi'),{recursive:true});
  fs.writeFileSync(path.join(bin,'larp.exe'),require('./runner_fixture')());
  fs.writeFileSync(path.join(bin,'shvi','shvi.log'),'x'.repeat(100000)+'\nprivate-log-line');
  const res=await f.request('/api/vodka/diagnose',{runtimeMode:'larpcity',vodkaDir:f.dir});
  assert.equal(res.status,200);
  const data=await res.json();
  assert.equal(data.ok,false);
  assert.equal(data.exitCode,1);
  assert.match(data.output,/private-log-line/);
  assert.doesNotMatch(data.output,/x{100}/);
  assert.deepEqual(data.summary,{installation:'failed',connection:'waiting',slot:'unconfigured',updater:'idle'});
});

test('Diagnostic codes distinguish stale data, missing saves and failed upgrades',()=>{
  const {diagnosticSummary}=require('../diagnostics');
  const base={checksOk:true,detected:{asiInstalled:true},now:12000,lastPacket:2001,
    save:{watchedDirs:[{exists:true,path:'private'}],importStatus:'ready'},update:{state:'idle'}};
  const get=patch=>diagnosticSummary({...base,...patch});
  assert.deepEqual(get(),{installation:'installed',connection:'live',slot:'ready',updater:'idle'});
  assert.equal(get({lastPacket:2000}).connection,'stale');
  assert.equal(get({pluginSync:'locked'}).installation,'locked');
  assert.equal(get({detected:{proxyConflict:true}}).installation,'conflict');
  assert.equal(get({detected:{pluginPaused:true}}).installation,'paused');
  assert.equal(get({detected:{pluginOutdated:true}}).installation,'outdated');
  assert.equal(get({save:{watchedDirs:[{exists:false}],importStatus:'ready'}}).slot,'missing');
  for(const s of ['decode_error','partial','needs_keys','header_only','waiting'])
    assert.equal(get({save:{...base.save,importStatus:s}}).slot,s);
  assert.equal(get({update:{state:'error',error:'private'}}).updater,'error');
  assert.equal(get({update:{state:'private'}}).updater,'unknown');
  assert.equal(get({save:{...base.save,importStatus:'private'}}).slot,'error');
});

test('Native keys allow swaps and disabling, reject collisions and survive restart', async t=>{
  const f=await fixture(t);
  const state=async()=> (await (await f.request('/api/overlay/state')).json());
  const {keyboard,config}=await state();
  assert.equal(config.gpsKey,118);
  for (const gpsKey of [119,999,null,'117',-2,78.5])
    assert.equal((await f.request('/api/overlay/config',{gpsKey})).status,400);
  assert.equal((await state()).config.gpsKey,118);
  const keys={gpsKey:119,markKey:118,menuKey:77,delayLessKey:0,delayMoreKey:0};
  await f.post('config',keys);
  await f.post('config',{hideFound:true});
  await f.restart();
  const saved=(await state()).config;
  for (const [name,value] of Object.entries(keys)) assert.equal(saved[name],value);
  assert.equal((await f.post('config',keyboard.defaults)).config.gpsKey,118);
});

test('Native manual corrections survive restart and respect profiles, slots, shared pins and reset', async t=>{
  const f=await fixture(t);
  const id='yellow-loot-box-221';
  const flag=async id=>(await f.pins()).find(p=>p.id===id).f;
  await f.post('pin-toggle',{id,found:true});
  await f.restart();
  assert.equal(await flag(id),1);
  await f.post('manual',{profile:'second',slot:null});
  assert.equal(await flag(id),0);
  await f.post('manual',{profile:'default',slot:null});
  assert.equal(await flag(id),1);
  await f.post('manual',{profile:'default',slot:null,gameSync:false});
  assert.equal(await flag(id),0);
  await f.post('manual',{profile:'default',slot:null,gameSync:true});
  assert.equal(await flag(id),1);
  f.watcher.resetSlot('slot2');
  assert.equal(await flag(id),0);
  assert.equal((await f.request('/api/overlay/pin-toggle',{id,found:true,slot:null,profile:'default'})).status,409);
  f.watcher.lastExtendedProgress={murals1010Completed:true};
  const mural=(await f.pins()).find(p=>p.c==='murals');
  await f.post('pin-toggle',{id:mural.id,found:false});
  assert.equal(await flag(mural.id),0);
  const {profile,slot,gameSync,scopeVersion}=await (await f.request('/api/overlay/pins?full=1')).json();
  await f.post('manual',{profile,slot,gameSync,scopeVersion,reset:true});
  assert.equal(await flag(mural.id),0,'quest-level completion alone is not per-mural evidence');
  f.server.udpSocket.emit('message',Buffer.from(JSON.stringify({type:'progress_update',source:'runtime_hook',category:'collectibles',item_hash:mural.gameHash,native_id:'0xB2C37E9607C2C225'})),{address:'127.0.0.1'});
  assert.equal(await flag(mural.id),1);
  f.watcher.resetSlot(null);
  await f.post('manual',{profile:'default',slot:null,seed:{[id]:true},seedTimes:{[id]:1}});
  await f.restart();
  assert.equal(await flag(id),0);
  await (await f.request('/api/data/extended')).json();
  const cars=(await f.pins()).filter(p=>p.c==='standouts' && p.gameHash);
  const a=cars.find(p=>cars.some(q=>q.id!==p.id && q.gameHash===p.gameHash));
  assert.ok(a);
  await f.post('pin-toggle',{id:a.id,found:true});
  const shared=cars.filter(p=>p.gameHash===a.gameHash);
  assert.ok(shared.length>1);
  for (const car of shared) assert.equal(await flag(car.id),1);
  assert.equal((await f.request('/api/overlay/pin-toggle',{id:'missing'})).status,404);
});

test('OBS cannot keep a closed dashboard alive or own its lifetime',async t=>{
  let exits=0;
  const f=await fixture(t,{exitOnWindowClose:true,exitOnCloseGraceMs:80,onWindowCloseExit:()=>exits++});
  const first=f.socket('observer'); await once(first,'open'); first.close(); await once(first,'close');
  await new Promise(r=>setTimeout(r,150));
  assert.equal(exits,0);
  const obs=f.socket('observer'); await once(obs,'open');
  const app=f.socket('dashboard'); await once(app,'open');
  const another=f.socket('dashboard'); await once(another,'open');
  app.close(); await once(app,'close');
  await new Promise(r=>setTimeout(r,150));
  assert.equal(exits,0);
  another.close(); await once(another,'close');
  const reload=f.socket('dashboard'); await once(reload,'open');
  await new Promise(r=>setTimeout(r,150));
  assert.equal(exits,0);
  reload.close(); await once(reload,'close');
  await new Promise(r=>setTimeout(r,200));
  assert.equal(exits,1);
  obs.close();
});

test('Object evidence distinguishes floors, rejects near ties and limits pre-looted radius', () => {
  const {createLiveActionMatcher} = require('../live_action_matcher');
  const pin = {subcat:'scoops',wx:1,wy:2,wz:20,wzVerified:true};
  const match = createLiveActionMatcher({pins:[
    {...pin,id:'upper'}, {...pin,id:'lower',wz:3}, {...pin,id:'nearby',wx:3}
  ]}).matchLiveActionPickup;
  const event = {subcats:['scoops'],model:0x75b22870,action:'object_already_looted',x:1,y:2,z:3,radius:12};
  assert.equal(match(event).id,'lower');
  assert.equal(match({...event,z:20}).id,'upper');
  assert.equal(match({...event,z:10}),null);
  assert.equal(match({...event,x:2.1,z:20}),null);
  assert.equal(match({...event,x:8,z:20}),null);
  assert.equal(match({...event,z:undefined}),null);
});

test('Nearby containers straddling a radius cannot resolve a tie or expand the radius',()=>{
  const {createLiveActionMatcher}=require('../live_action_matcher');
  const pin={id:'a',subcat:'scoops',wx:3.9,wy:0};
  const other={...pin,id:'b',wx:4.1};
  const event={action:'object_already_looted',model:0x75b22870,subcats:['scoops'],x:0,y:0};
  const hit=(pins,patch={})=>createLiveActionMatcher({pins}).matchLiveActionPickup({...event,...patch});
  assert.equal(hit([pin,other]),null);
  assert.equal(hit([other,pin]),null);
  assert.equal(hit([other]),null);
  assert.equal(hit([pin,{...other,wx:4.6}])?.id,'a');
  assert.equal(hit([pin],{x:null}),null);
  assert.equal(hit([pin],{y:''}),null);
  assert.equal(hit([pin,other],{action:'object_looted',radius:8,x:-4}),null);
  assert.equal(hit([pin,other],{action:'saved_container',x:3})?.id,'a');
});

test('Invalid manual data cannot be silently replaced', async t=>{
  const f=await fixture(t);
  const file=path.join(f.dir,'manual-progress.json');
  fs.writeFileSync(file,'{broken');
  await f.restart();
  assert.equal((await f.request('/api/overlay/pin-toggle',{id:'yellow-loot-box-221',found:true})).status,500);
  assert.equal(fs.readFileSync(file,'utf8'),'{broken');
});

test('Native cached pins reflect both directions of live status changes', async t=>{
  const f=await fixture(t);
  const {id,gameHash}= (await f.pins()).find(pin=>pin.c==='unique-weapons'&&/^[0-9a-f]{8}$/.test(pin.gameHash));
  const flag=async()=> (await f.pins()).find(pin=>pin.id===id).f;
  assert.equal(await flag(),0);
  const socket=require('node:dgram').createSocket('udp4');
  t.after(()=>socket.close());
  for (const collected of [true,false,true]) {
    const packet=JSON.stringify({type:'progress_update',category:'weapons',source:'weapon_owned',item_hash:gameHash,collected});
    await new Promise((resolve,reject)=>socket.send(packet,f.udpPort,'127.0.0.1',err=>err?reject(err):resolve()));
    for(let i=0;i<20 && await flag()!==Number(collected);i++) await new Promise(resolve=>setTimeout(resolve,25));
    assert.equal(await flag(),Number(collected));
  }
});

async function sendBox(f) {
  const socket=require('node:dgram').createSocket('udp4');
  const msg={type:'live_action_pickup',action:'object_already_looted',subcats:['yellow-loot-boxes'],
    x:-4069.7,y:7404.1,z:27.9,radius:4,model:0xc0323ac3};
  try {
    await new Promise((resolve,reject)=>socket.send(JSON.stringify(msg), f.udpPort, '127.0.0.1',
      err=>err?reject(err):resolve()));
  } finally {socket.close();}
  for(let i=0;i<20;i++) {
    await new Promise(r=>setTimeout(r,25));
    if((await f.pins()).some(p=>p.id==='yellow-loot-box-221' && p.f)) return;
  }
  assert.fail('Expected live pin update');
}

test('Damaged storage or failed atomic write preserves the original and the in-memory pickup', async t=>{
  const f=await fixture(t);
  const file=path.join(f.dir,'live-action-progress.json');
  fs.writeFileSync(file,'{damaged');
  await f.restart();
  await sendBox(f);
  assert.equal(fs.readFileSync(file,'utf8'),'{damaged');
  fs.writeFileSync(file,'{}');
  fs.mkdirSync(file+'.tmp');
  await f.restart();
  await sendBox(f);
  assert.equal(fs.readFileSync(file,'utf8'),'{}');
});

test('Pending pickups move to the first detected slot without importing default history',async t=>{
  const f=await fixture(t,{enableSaveWatcher:true,saveDirs:[path.join(os.tmpdir(),'unused-'+process.pid)],savePollIntervalMs:60000});
  const file=path.join(f.dir,'live-action-progress.json');
  fs.writeFileSync(file,JSON.stringify({default:{'yellow-loot-box-790':{pinId:'yellow-loot-box-790'}}}));
  await f.restart();
  await sendBox(f);
  assert.ok(!(await f.pins()).find(p=>p.id==='yellow-loot-box-790').f);
  f.watcher.resetSlot('first');
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file,'utf8')).first),['yellow-loot-box-221']);
  f.watcher.resetSlot('second');
  assert.ok(!(await f.pins()).find(p=>p.id==='yellow-loot-box-221').f);
});

test('Native preset categories match server filtering on the complete catalog',async t=>{
  const f=await fixture(t);
  await f.post('manual',{profile:'default',slot:null});
  const all=await f.pins();
  const header=fs.readFileSync(path.join(__dirname,'../../launcher/overlay_state.h'),'utf8');
  for(const [preset,variable] of [['collectibles','kCollectibles'],['100only','kCore100']]) {
    const source=header.split(variable+' = {')[1].split('};')[0];
    const categories=new Set([...source.matchAll(/"([^"]+)"/g)].map(m=>m[1]));
    assert.ok(categories.size>15);
    await f.post('config',{preset,syncFilters:false,hideFound:false});
    const result=await (await f.request('/api/overlay/pins')).json();
    const expected=all.filter(p=>p.c.startsWith('cardset:') || categories.has(p.c));
    assert.deepEqual(result.pins.map(p=>p.c),expected.map(p=>p.c));
  }
});

test('Exact catalog coordinates resolve each ordinary container to its own ID, not reserved phoneboxes, across pickup modes',()=>{
  const {createLiveActionMatcher}=require('../live_action_matcher');
  const matcher=createLiveActionMatcher();
  const reserved=new Set(require('../reviewed_phone_positions.json').rows.map(p=>p.id));
  const checked=new Map();
  assert.equal(reserved.size,149);
  for (const subcat of ['yellow-loot-boxes','scoops']) {
    const boxes=matcher.getPins().filter(pin=>pin.subcat===subcat);
    assert.ok(boxes.length,subcat);
    for (const pin of boxes) {
      for (const action of ['object_looted','object_already_looted','saved_container']) {
        const model=pin.model || (subcat==='scoops'?0x75b22870:0xc0323ac3);
        const hit=matcher.matchLiveActionPickup({action,model,subcats:[subcat],x:pin.wx,y:pin.wy,z:pin.wz});
        if(subcat==='yellow-loot-boxes'&&reserved.has(pin.id)){
          assert.equal(hit,null,`${action} at reserved phonebox ${pin.id}`);
          if(!checked.has(pin.id))checked.set(pin.id,new Set());
          checked.get(pin.id).add(action);
        } else assert.equal(hit?.id,pin.id,`${action} at ${pin.id}`);
      }
    }
  }
  assert.deepEqual(new Set(checked.keys()),reserved);
  for(const modes of checked.values())assert.deepEqual(modes,new Set(['object_looted','object_already_looted','saved_container']));
});

test('Unverified catalog elevations cannot reject a pickup or break a horizontal tie',()=>{
  const {createLiveActionMatcher,loadLiveActionPins}=require('../live_action_matcher');
  const pin={id:'a',subcat:'scoops',wx:1,wy:2,wz:100};
  const event={subcats:['scoops'],model:0x75b22870,x:1,y:2,z:5,radius:4};
  for(const action of ['object_looted','object_already_looted']){
    const hit=createLiveActionMatcher({pins:[pin]}).matchLiveActionPickup({...event,action});
    assert.equal(hit?.id,'a');
    assert.equal(hit.distance,0);
    const pair=createLiveActionMatcher({pins:[pin,{...pin,id:'b',wz:5}]});
    assert.equal(pair.matchLiveActionPickup({...event,action}),null);
  }
  const catalog=loadLiveActionPins();
  const scoop=catalog.find(p=>p.subcat==='scoops' && Number.isFinite(p.wz) && !p.wzVerified);
  assert.ok(scoop && !scoop.wzVerified);
  const box=catalog.find(p=>p.id==='yellow-loot-box-790');
  assert.equal(box.wzVerified,true);
  const match=createLiveActionMatcher().matchLiveActionPickup;
  assert.equal(match({action:'object_already_looted',subcats:[box.subcat],x:box.wx,y:box.wy,z:box.wz+10}),null);
});

test('The beta follows beta.7 and remains upgradeable to stable',()=>{
  const {compareSemver,getChangelogPayload}=require('../changelog');
  const currentVersion='1.6.0-beta.8',lastSeenVersion='1.6.0-beta.7';
  assert.ok(compareSemver(currentVersion,lastSeenVersion)>0);
  assert.ok(compareSemver('1.6.0',currentVersion)>0);
  const info=getChangelogPayload({currentVersion,lastSeenVersion});
  assert.equal(info.shouldAutoOpen,true);
  assert.equal(info.currentRelease.version,currentVersion);
  assert.ok(info.currentRelease.highlightsRu.length && info.currentRelease.highlightsEn.length);
});

test('Native cycles profile presets in both directions, including empty filters and Off',async t=>{
  const f=await fixture(t);
  const items=[
    {name:'Только Scoop',activeCategories:['scoops'],hideFound:true},
    {name:'Empty',activeCategories:[],hideFound:false}
  ];
  await f.post('config',{preset:'off'});
  await f.post('config',{filterLibrary:items,profile:'default'});
  const step=async n=>(await f.post('config',{presetStep:n})).config;
  const first=await step(1);
  assert.equal(first.filterName,'Только Scoop');
  assert.equal(first.syncFilters,true);
  assert.equal(first.hideFound,true);
  assert.notEqual(first.preset,'off');
  const get=async()=> (await (await f.request('/api/overlay/pins')).json()).pins;
  const shown=await get();
  assert.ok(shown.length && shown.every(p=>p.c==='scoops'));
  assert.equal((await step(-1)).filterName,'Empty');
  assert.deepEqual(await get(),[]);
  assert.equal((await step(1)).filterName,'Только Scoop');
  await f.post('manual',{profile:'second',slot:null});
  assert.equal((await f.request('/api/overlay/config',{presetStep:1})).status,409);
  assert.equal((await f.request('/api/overlay/config',{filterLibrary:items,profile:'default'})).status,409);
});

test('Sync Filters keeps the named selection and cycle position across order changes', async t=>{
  const f=await fixture(t);
  const items=[
    {name:'A',activeCategories:['scoops'],hideFound:false},
    {name:'B',activeCategories:['watches','cards'],hideFound:true},
    {name:'C',activeCategories:['cards','watches'],hideFound:true}
  ];
  await f.post('config',{profile:'default',filterLibrary:items});
  const sync={profile:'default',syncFilters:true,activeCategories:['watches','cards'],hideFound:true,filterName:'C'};
  assert.equal((await f.post('config',sync)).config.filterName,'C');
  assert.equal((await f.post('config',{presetStep:1})).config.filterName,'A');
  assert.equal((await f.post('config',{...sync,filterName:'B'})).config.filterName,'B');
  assert.equal((await f.post('config',{hideFound:false})).config.filterName,'');
  assert.equal((await f.post('config',{hideFound:true})).config.filterName,'B');
  assert.equal((await f.post('config',{preset:'off'})).config.filterName,'');
});

test('Late dashboard filter sync cannot overwrite the next profile', async t=>{
  const f=await fixture(t);
  await f.post('manual',{profile:'second',slot:null});
  const read=async()=> (await (await f.request('/api/overlay/state')).json()).config;
  const before=await read();
  const response=await f.request('/api/overlay/config',{profile:'default',syncFilters:true,activeCategories:['cards']});
  assert.equal(response.status,409);
  assert.deepEqual(await read(),before);
});

test('Invalid Native libraries do not replace saved presets',async t=>{
  const f=await fixture(t);
  const item={name:'Test',activeCategories:['watches'],hideFound:false};
  await f.post('config',{profile:'default',filterLibrary:[item]});
  for(const filterLibrary of [[{...item,name:''}],[{...item,activeCategories:'bad'}],[item,item],null]){
    assert.equal((await f.request('/api/overlay/config',{filterLibrary,profile:'default'})).status,400);
  }
  assert.equal((await f.post('config',{presetStep:1})).config.filterName,'Test');
});

test('Sync filters can select an individual Standout class even after hiding all',async t=>{
  const f=await fixture(t);
  await f.post('manual',{profile:'default',slot:null});
  const all=await f.pins();
  const cars=all.filter(p=>p.c==='standouts');
  const selected=cars.find(p=>p.filterKey?.startsWith('standout:'))?.filterKey;
  assert.ok(selected);
  const expected=cars.filter(p=>p.filterKey===selected);
  assert.ok(expected.length && expected.length<cars.length);
  await f.post('config',{preset:'off',syncFilters:false});
  await f.post('config',{activeCategories:[selected],syncFilters:true,hideFound:false});
  const result=await (await f.request('/api/overlay/pins')).json();
  assert.deepEqual(result.pins.map(p=>[p.x,p.y]),expected.map(p=>[Math.round(p.wx),Math.round(p.wy)]));
});

test('GPS forwards exact XY and source elevation for events, Easter eggs and bottles', {timeout:10000}, async t=>{
  const receiver=require('node:dgram').createSocket('udp4');
  receiver.bind(0,'127.0.0.1');
  await once(receiver,'listening');
  t.after(()=>receiver.close());
  const f=await fixture(t,{commandUdpPort:receiver.address().port});
  const pins=await f.pins();
  const extra=await (await f.request('/api/map/extra_pois.json')).json();
  const byId=new Map(pins.map(p=>[p.id,p]));
  for(const category of ['encounters','easter-eggs','bottles']){
    const rows=extra.filter(p=>p.subcat===category);
    assert.ok(rows.length);
    for(const p of rows){
      const pin=byId.get(p.id);
      assert.deepEqual([pin.wx,pin.wy,pin.gpsZ],[p.wx,p.wy,p.wz??20],p.id);
    }
    const p=rows.find(p=>Number.isFinite(p.wz) && p.wz!==20);
    assert.ok(p,category);
    const packet=once(receiver,'message');
    const res=await f.request('/api/game/waypoint',{x:p.wx,y:p.wy,z:p.wz,name:p.name});
    assert.equal(res.status,200);
    const [data]=await packet;
    assert.deepEqual(JSON.parse(data),{cmd:'set_waypoint',x:p.wx,y:p.wy,z:p.wz});
  }
  assert.equal((await f.request('/api/game/waypoint',{x:null,y:2})).status,400);
});

test('saved containers follow map fixes without waiting for a new save and survive an unavailable section only in this slot',async t=>{
  let available=false;
  const matcher=require('../live_action_matcher').createLiveActionMatcher();
  const f=await fixture(t,{liveActionMatcher:{matchLiveActionPickup:input=>
    available ? matcher.matchLiveActionPickup(input) : null}});
  f.watcher.resetSlot('story-a');
  const apply=rows=>f.watcher.onSaveParsed({extendedProgress:{},savedContainers:rows});
  const get=async()=> (await (await f.request('/api/progress')).json()).items
    .filter(p=>p.itemType==='saved_container').map(p=>p.pinId).sort();
  const rows=[{subcat:'yellow-loot-boxes',x:-4097.077,y:7168.524,z:73.891},
    {subcat:'scoops',x:-4164.173,y:6889.649,z:92.333}];
  const expected=['1u9fca9','yellow-loot-box-790'];
  apply(rows);
  assert.deepEqual(await get(),[]);
  available=true;
  f.server.refreshMapCatalogs();
  assert.deepEqual(await get(),expected);
  apply(undefined);
  assert.deepEqual(await get(),expected);
  apply([]);
  f.server.refreshMapCatalogs();
  assert.deepEqual(await get(),[]);
  apply(rows);
  f.watcher.resetSlot('story-b');
  f.server.refreshMapCatalogs();
  assert.deepEqual(await get(),[]);
});

test('saved positions reject another floor only for measured containers',()=>{
  const matcher=require('../live_action_matcher').createLiveActionMatcher();
  for(const id of ['yellow-loot-box-790','1u9fca9','scoop-port-west','yellow_box_48d7f431']){
    const pin=matcher.getPins().find(p=>p.id===id);
    const match=z=>matcher.matchLiveActionPickup({action:'saved_container',subcats:[pin.subcat],x:pin.wx,y:pin.wy,z});
    assert.equal(match(pin.wz)?.id,id);
    assert.equal(match(null),null,id);
    assert.equal(match(pin.wz+10),null,id);
  }
});

test('an unrelated looted prop cannot claim a reviewed interior stash', async t => {
  const f=await fixture(t);
  const id='hidden-package-077';
  const [category,,,x,y,z,model]=require('../world_placements.json')[id];
  const send=value=>f.server.udpSocket.emit('message',Buffer.from(JSON.stringify({
    type:'live_action_pickup',action:'object_already_looted',subcats:[category],x,y,z,model:value
  })),{address:'127.0.0.1'});
  const flag=async()=> (await f.pins()).find(pin=>pin.id===id).f;
  assert.equal(await flag(),0);
  send(0x5b973470);
  assert.equal(await flag(),0);
  send(parseInt(model.slice(-8),16));
  assert.equal(await flag(),1);
});

test('Two saved objects in one room restore one stash even on repeat import',async t=>{
  const f=await fixture(t);
  f.watcher.resetSlot('room');
  const savedContainers=[
    {x:-1453.548218,y:-1293.058105,z:3.558221},
    {x:-1451.966309,y:-1293.462036,z:3.581292}
  ].map(p=>({...p,siteId:'hidden-package-463',subcat:'hidden-packages'}));
  for (let i=0;i<2;i++) {
    f.watcher.onSaveParsed({extendedProgress:{},savedContainers});
    const {items}=await (await f.request('/api/progress')).json();
    assert.deepEqual(items.filter(p=>p.itemType==='saved_container').map(p=>p.pinId),['hidden-package-463']);
  }
});

test('Port Scoop records restore independently and the upper model cannot claim the lower site',async t=>{
  const rows=[
    {subcat:'scoops',x:562.391174,y:-795.026062,z:6.929913},
    {subcat:'scoops',x:547.686401,y:-796.642029,z:6.928005},
    {subcat:'scoops',x:574.827087,y:-801.808289,z:15.378937},
    {subcat:'scoops',x:-3901.247803,y:-2060.172852,z:24.599131}
  ];
  const upper={subcat:'scoops',x:562.396545,y:-795.051147,z:9.749577};
  const matcher=require('../live_action_matcher').createLiveActionMatcher();
  for(const action of ['object_looted','object_already_looted','saved_container']){
    const hit=row=>matcher.matchLiveActionPickup({...(action==='saved_container'?{}:{model:0x75b22870}),...row,action,subcats:['scoops']});
    assert.equal(hit(rows[0])?.id,'scoop-port-center');
    assert.equal(hit(upper),null);
    assert.equal(hit({...rows[0],z:null}),null);
    assert.equal(hit({...rows[0],model:0xc0323ac3}),null);
  }
  const f=await fixture(t);
  f.watcher.resetSlot('port');
  const get=async()=> (await (await f.request('/api/progress')).json()).items
    .filter(p=>p.itemType==='saved_container').map(p=>p.pinId).sort();
  f.watcher.onSaveParsed({extendedProgress:{},savedContainers:[...rows,rows[0]]});
  assert.deepEqual(await get(),['1gk91ky','scoop-port-center','scoop-port-east','scoop-port-west']);
  f.watcher.resetSlot('other');
  f.watcher.onSaveParsed({extendedProgress:{},savedContainers:[upper]});
  assert.deepEqual(await get(),[]);
});

test('Local box calibration needs matching live and save observations and rolls back conflicting evidence',async t=>{
  const f=await fixture(t);
  const marker='yellow-loot-box-007';
  const get=async()=> (await (await f.request('/api/map/extra_pois.json')).json()).find(p=>p.id===marker);
  const original=await get();
  const row={x:original.wx+6,y:original.wy+1,z:7,subcat:'yellow-loot-boxes'};
  const message={...row,action:'object_already_looted',type:'live_action_pickup',
    model:0xc0323ac3,subcats:[row.subcat]};
  function emit(msg,address='127.0.0.1'){
    f.server.udpSocket.emit('message',Buffer.from(JSON.stringify(msg)),{address});
  }
  f.watcher.resetSlot('box');
  const save=rows=>f.watcher.onSaveParsed({extendedProgress:{},savedContainers:rows});
  emit(message,'192.168.1.2');
  emit({...message,model:0});
  emit({...message,action:'visit'});
  save([row]);
  assert.equal((await get()).wx,original.wx);
  save([]);
  emit(message);
  emit(message);
  assert.equal((await get()).wx,original.wx);
  save([row]);
  assert.equal((await get()).wx,row.x);
  const target=(await f.pins()).find(p=>p.id===marker);
  assert.deepEqual([target.wx,target.wy,target.gpsZ,target.f],[row.x,row.y,row.z,1]);
  await f.restart();
  assert.equal((await get()).wx,row.x);
  assert.equal((await f.pins()).find(p=>p.id===marker).f,0);
  emit({...message,z:row.z+5});
  assert.equal((await get()).wx,original.wx);
  await f.restart();
  assert.equal((await get()).wx,original.wx);
});

test('Unattended map review matches pending sites and never includes player details',async t=>{
  const f=await fixture(t);
  const file=path.join(f.dir,'map-review.json');
  f.server.udpSocket.emit('message',Buffer.from(JSON.stringify({type:'telemetry',x:200,y:300,z:4})),{address:'127.0.0.1'});
  for(let n=0;n<60 && !fs.existsSync(file);n++) await new Promise(resolve=>setTimeout(resolve,100));
  const result=JSON.parse(fs.readFileSync(file,'utf8'));
  const {pendingLocations}=require('../location_report');
  const pins=require('../live_action_matcher').loadOverlayPinsCatalog();
  const expected=pendingLocations(pins);
  assert.equal(result.count,result.pending.length);
  assert.deepEqual(result.pending,expected);
  assert.ok(expected.some(p=>p.id==='yellow-loot-box-007'));
  assert.ok(!expected.some(p=>p.id==='hidden-package-369'));
  assert.ok(result.pending.every(row=>Object.keys(row).sort().join() === 'category,id,reason,x,y'));
  const pin=pins.find(p=>p.id==='yellow-loot-box-007');
  assert.equal(pendingLocations([pin],new Map([[pin.id,'awaiting_save']]))[0].reason,'awaiting_save');
  assert.deepEqual(pendingLocations([{...pin,calibrationBase:[pin.wx,pin.wy,null]}]),[]);
});

test('Calibration refuses ambiguous boxes, wrong model, moving sources and excessive distances',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-observation-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'sample.json');
  const {calibration}=require('../location_calibration');
  const box={id:'a',subcat:'yellow-loot-boxes',wx:32,wy:80};
  const scan={action:'object_looted',subcats:[box.subcat],model:0xc0323ac3,x:31,y:79,z:4};
  assert.equal(calibration(file,[box,{...box,id:'b',wx:45}]).observe(scan),false);
  assert.equal(calibration(file,[{...box,wzVerified:true}]).observe(scan),false);
  const current=calibration(file,[box]);
  for(const sample of [{model:1},{x:60},{z:null},{action:'visit'},{x:Infinity}])
    assert.equal(current.observe({...scan,...sample}),false);
  assert.ok(current.observe(scan));
  assert.ok(current.confirm([{...scan,subcat:box.subcat}]));
  assert.equal(current.updates().length,1);
  assert.equal(calibration(file,[{...box,wx:33}]).updates().length,0);
  assert.equal(calibration(file,[box,{...box,id:'b',wx:45}]).updates().length,0);
});

test('Unbound save evidence needs exact live corroboration and conflicting XYZ revokes restoration',async t=>{
  const f=await fixture(t);
  const id='hidden-package-056';
  const row={x:-3609,y:2075,z:4,model:0x9e9fb710,subcat:'hidden-packages',observationOnly:true};
  const get=async()=> (await (await f.request('/api/progress')).json()).items.filter(p=>p.pinId===id).map(p=>p.itemType);
  const save=rows=>f.watcher.onSaveParsed({extendedProgress:{},savedContainers:rows});
  f.watcher.resetSlot('stash');
  save([row]);
  assert.deepEqual(await get(),[]);
  const emit=(z,model=row.model)=>f.server.udpSocket.emit('message',Buffer.from(JSON.stringify({
    type:'live_action_pickup',action:'object_already_looted',model,
    x:row.x,y:row.y,z,subcats:['yellow-loot-boxes','scoops','hidden-packages','treasures']
  })),{address:'127.0.0.1'});
  emit(row.z,0xf93ee2cd);
  assert.deepEqual(await get(),[]);
  emit(row.z);
  assert.deepEqual(await get(),['saved_container']);
  assert.equal((await f.pins()).find(p=>p.id===id).wx,row.x);
  f.watcher.resetSlot('unrelated');
  save([]);
  emit(row.z);
  assert.deepEqual(await get(),[]);
  save([row]);
  assert.deepEqual(await get(),['saved_container']);
  emit(10);
  emit(10);
  assert.deepEqual(await get(),[]);
  await f.restart();
  f.watcher.resetSlot('stash');
  save([row]);
  assert.deepEqual(await get(),[]);
});

test('Encounter engagement is a local report, never a completed pin, and resets per slot',async t=>{
  const f=await fixture(t);
  const file=path.join(f.dir,'map-review.json');
  f.watcher.resetSlot('one');
  f.watcher.onSaveParsed({extendedProgress:{},encounterFamilies:[{family:'3a4319f1',attracted:4,engaged:2,exhausted:1}]});
  const read=async expected=>{
    for(let n=0;n<50;n++){
      if(fs.existsSync(file)){
        const report=JSON.parse(fs.readFileSync(file,'utf8'));
        if(report.encounterFamilies?.length===expected)return report.encounterFamilies;
      }
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.fail('Encounter report not refreshed');
  };
  assert.deepEqual(await read(1),[{family:'3a4319f1',attracted:4,engaged:2,exhausted:1}]);
  assert.ok(!(await (await f.request('/api/progress')).json()).items.some(p=>p.category==='encounters'));
  f.watcher.resetSlot('two');
  assert.deepEqual(await read(0),[]);
});

test('scored-only hoop facts use reviewed IDs; no discovery, stale replay, or old save after rewind',async t=>{
  const f=await fixture(t);
  const api=async()=> (await (await f.request('/api/progress')).json()).items
    .filter(x=>x.itemType==='scored_hoop').map(x=>x.pinId).sort();
  const apply=extendedProgress=>f.watcher.onSaveParsed({extendedProgress});
  f.watcher.resetSlot('hoop-a');
  f.server.udpSocket.emit('message',Buffer.from(JSON.stringify({type:'progress_update',source:'save_parser',
    id:'basketball-002',pinId:'basketball-002',category:'hoops',itemType:'scored_hoop'})),{address:'127.0.0.1'});
  apply({foundHoops:[65],scoredHoops:[]});assert.deepEqual(await api(),[]);
  apply({scoredHoops:[65,2]}); assert.deepEqual(await api(),['basketball-002','basketball-005']);
  for(const payload of [{},{scoredHoops:[99,101]},{scoredHoops:[65,65]},{scoredHoops:['65']}]){
    apply(payload);assert.deepEqual(await api(),['basketball-002','basketball-005']);
  }
  apply({scoredHoops:[]});assert.deepEqual(await api(),[]);
  apply({scoredHoops:[65]});assert.deepEqual(await api(),['basketball-002']);
  f.watcher.resetSlot('hoop-b');apply({});assert.deepEqual(await api(),[]);
});


test('reviewed completion requires typed item, score or medal evidence and preserves physical manual legacy keys', async t=>{
  const f=await fixture(t);
  const rows=require('../reviewed_completion_links.json').rows;
  const selected=(kind,pred=()=>true)=>rows.find(r=>r.kind===kind&&r.status==='verified'&&pred(r));
  const snapshots=async()=> (await (await f.request('/api/progress')).json()).reviewedCompletion;
  const found=async id=>(await snapshots()).found.includes(id);
  const wire=(msg,address='127.0.0.1')=>f.server.udpSocket.emit('message',Buffer.from(JSON.stringify(msg)),{address});
  const item=(r,category,native_id,source='runtime_hook')=>wire({type:'progress_update',category,native_id,source,item_hash:r.hashes[0],collected:true});
  const playlist=selected('collection',r=>r.category==='playlists');
  const reading=selected('collection',r=>r.category==='reading');
  const base=selected('stunt'); const trial=selected('raceTrial'); const hoop=selected('hoop');
  const med=selected('meditation',r=>r.hashes.length===2); const drone=selected('drone');
  const id='0xB2C37E9607C2C225', int='0x37FD10C1898043D5', bool='0x518C0B70EE4A192D';
  item(playlist,'collectibles','0x1');item(playlist,'stunts',id);item(playlist,'collectibles',id,'save_parser');
  wire({type:'progress_update',category:'collectibles',native_id:id,source:'runtime_hook',item_hash:playlist.hashes[0]},'192.168.1.1');
  assert.equal(await found(playlist.id),false);
  item(playlist,'collectibles',id);assert.equal(await found(playlist.id),true);
  item(reading,'collectibles',id);const s=await snapshots();
  assert.deepEqual(rows.filter(r=>r.kind==='collection'&&r.scope==='title'&&r.category==='reading'&&r.hashes.includes(reading.hashes[0])).map(r=>r.id).filter(k=>!s.found.includes(k)),[]);
  item(base,'collectibles',id);assert.equal(await found(base.id),false);
  item(base,'stunts',int);assert.equal(await found(base.id),true);
  item(trial,'raceTrials',bool);assert.equal(await found(trial.id),false);
  item(trial,'raceTrials',int);assert.equal(await found(trial.id),true);
  wire({type:'progress_update',item_hash:hoop.hashes[0],category:'collectibles',source:'runtime_hook',native_id:id});assert.equal(await found(hoop.id),false);
  const score={type:'hoop_score_update',owner_hash:'0x5B5EEFFE',qualifier:hoop.hashes[0],native_id:bool,scored:true,ts:Date.now()};
  wire({...score,owner_hash:'00000000'});wire({...score,native_id:int});wire({...score,scored:'true'});wire(score,'192.168.1.1');
  assert.equal(await found(hoop.id),false);
  wire(score);assert.equal(await found(hoop.id),true);
  wire({...score,scored:false});assert.equal(await found(hoop.id),false);
  for(const hash of med.hashes)item({hashes:[hash]},'meditations',bool);
  assert.equal(await found(med.id),false,'multi-variant meditation cannot combine unslotted native evidence');
  const saveItem=(hash,category)=>({hash,category,source:'save_parser'});
  f.watcher.onProgress([saveItem(med.hashes[0],'meditations')],{});assert.equal(await found(med.id),false);
  f.watcher.onProgress([saveItem(med.hashes[1],'meditations')],{});assert.equal(await found(med.id),true);
  item(drone,'droneTrials',int);wire({type:'progress_update',id:drone.id,category:'droneTrials',source:'save_parser'});
  assert.equal(await found(drone.id),false);
  f.watcher.onProgress([saveItem(drone.id,'droneTrials')],{});assert.equal(await found(drone.id),true);
  const sameQualifier=rows.filter(r=>r.kind==='drone'&&r.hashes[0]===drone.hashes[0]&&r.id!==drone.id);
  assert.ok(sameQualifier.length);for(const r of sameQualifier)assert.equal(await found(r.id),false);

  const physical=rows.find(r=>r.status==='verified'&&r.previousHash&&r.previousHash!==r.hashes[0]);
  const other=rows.find(r=>r.id!==physical.id&&r.kind==='collection'&&r.hashes[0]===physical.previousHash);
  assert.ok(other);
  fs.writeFileSync(path.join(f.dir,'manual-progress.json'),JSON.stringify({profile:'default',gameSync:true,scopes:{[JSON.stringify(['default',null])]:{[physical.previousHash]:true}}}));
  await f.restart();
  const status=async id=>(await f.pins()).find(p=>p.id===id).f;
  assert.equal(await status(physical.id),1,'legacy hash remains a manual mark on its original physical pin');
  assert.equal(await status(other.id),0,'legacy hash never moves the manual mark to the newly corrected pin');
  await f.post('pin-toggle',{id:physical.id,found:false});
  assert.equal(await status(physical.id),0);assert.equal(await status(other.id),0);
  await f.restart();assert.equal(await status(physical.id),0);assert.equal(await status(other.id),0);
});

test('reviewed pin validation rejects duplicate non-title qualifiers and preserves explicit alternate titles',()=>{
  const {bindReviewed}=require('../completion_links');
  const a={id:'a',c:'base-jumps',wx:1,wy:2,wz:3},b={...a,id:'b'};
  const row={id:'a',kind:'stunt',category:'base-jumps',status:'verified',xyz:[1,2,3],hashes:['deadbeef']};
  assert.equal(bindReviewed([a,b],[row,{...row,id:'b'}]).links.length,0);
  const u={...a,c:'reading'},v={...b,c:'reading'},title={...row,kind:'collection',category:'reading',scope:'title'};
  assert.equal(bindReviewed([u,v],[title,{...title,id:'b'}]).links.length,2);
  assert.equal(bindReviewed([u,v],[title,{...title,id:'b',scope:undefined}]).links.length,0);
});
test('Candidate and ambiguous reviewed pins never inherit old hash-only manual marks',async t=>{
  const f=await fixture(t);
  const old={'bb37d528':true,'d6e3c981':true,'567a773d':true};
  const file=path.join(f.dir,'manual-progress.json');
  fs.writeFileSync(file,JSON.stringify({profile:'default',gameSync:true,scopes:{[JSON.stringify(['default',null])]:old}}));
  await f.restart();
  const candidates=['1wykzgr','4lky88','1r96uoc','story-567a773d-1','story-567a773d-2','story-567a773d-3','1r889xc','story-567a773d-5','story-567a773d-6','story-567a773d-7'];
  const verifiedTitle='1gyxzld';
  const flag=async id=>(await f.pins()).find(p=>p.id===id).f;
  for(const id of candidates)assert.equal(await flag(id),0,id);
  assert.equal(await flag(verifiedTitle),1,'exact reviewed title may retain its manual acquisition mark');
  await f.post('pin-toggle',{id:candidates[0],found:true});
  assert.equal(await flag(candidates[0]),1);
  for(const id of candidates.slice(1))assert.equal(await flag(id),0,id);
  await f.post('pin-toggle',{id:candidates[0],found:false});
  await f.restart();
  for(const id of candidates)assert.equal(await flag(id),0,id);
  assert.equal(await flag(verifiedTitle),1);
  await f.post('pin-toggle',{id:verifiedTitle,found:false});
  await f.restart();
  for(const id of candidates)assert.equal(await flag(id),0,id);
  assert.equal(await flag(verifiedTitle),0,'explicit physical false overrides old title hash');
  const marks=JSON.parse(fs.readFileSync(file,'utf8')).scopes[JSON.stringify(['default',null])];
  for(const key of Object.keys(old))assert.equal(marks[key],true,key);
  assert.equal(marks[candidates[0]],false);
  assert.equal(marks[verifiedTitle],false);
});

test('exact hoop supplement is all-or-nothing and legacy manual records are never migrated',async t=>{
  const proof=require('../reviewed_hoop_supplement.json');
  const {mapExtras,loadOverlayPinsCatalog,joaat32Hex}=require('../live_action_matcher');
  const {applyHoopSupplement}=require('../hoop_supplement');
  const {bindReviewed}=require('../completion_links');
  const {reviewedCatalog}=require('../../lite/completion_catalog');
  const raw=require('../../vendor/gta6-weapons-data/extra_pois.json');
  const pins=loadOverlayPinsCatalog(),hoops=pins.filter(p=>p.c==='hoops');
  assert.equal(hoops.length,100);
  assert.equal(new Set(hoops.map(p=>p.id)).size,100);
  const old=proof.legacyRows[0],exact=proof.rows[0];
  assert.ok(!hoops.some(p=>p.id===old.id));
  const map=mapExtras(raw);
  assert.ok(map.some(p=>p.id===exact.id)&&!map.some(p=>p.id===old.id));
  const full=bindReviewed(pins),lite=reviewedCatalog(structuredClone(pins));
  assert.equal(full.hoops.length,100);
  assert.equal(lite.links.filter(r=>r.kind==='hoop').length,100);
  for(const r of proof.rows){
    assert.equal(r.hashes[0],joaat32Hex('basketballhoop'+r.gameIndex));
    const pin=hoops.find(p=>p.id===r.id);
    assert.deepEqual(full.snapshot(new Map(),new Set([r.gameIndex])).found,[r.id]);
    assert.equal(full.legacyBindings[r.id],'');
    const bad=structuredClone(r);bad.ownerHash='00000000';
    assert.equal(bindReviewed([pin],[bad]).hoops.length,0);
    assert.equal(reviewedCatalog([structuredClone(pin)],[bad]).links.length,0);
  }
  const oldRows=[...map.filter(p=>p.subcat==='hoops'&&!proof.rows.some(r=>r.id===p.id)),...proof.legacyRows];
  assert.equal(applyHoopSupplement(oldRows).length,100);
  const badRows=structuredClone(oldRows);badRows.find(p=>p.id===old.id).wx+=.01;
  assert.equal(applyHoopSupplement(badRows),badRows);
  const f=await fixture(t);
  fs.writeFileSync(path.join(f.dir,'manual-progress.json'),JSON.stringify({profile:'default',gameSync:false,scopes:{[JSON.stringify(['default','offline'])]:{[old.id]:true,'basketball-002':true}},encounterScopes:{}}));
  await f.restart();
  const scope=await f.post('manual',{profile:'default',slot:null,gameSync:false});
  assert.equal(scope.marks[old.id],true);
  const ctx={profile:scope.profile,slot:scope.slot,gameSync:scope.gameSync,scopeVersion:scope.scopeVersion};
  const rev=await f.post('pin-toggle',{...ctx,legacyHoopReview:true});
  assert.equal(rev.rows.find(r=>r.id===old.id).found,true);
  assert.ok(!(await f.pins()).find(p=>p.id===exact.id).f);
  assert.equal((await f.request('/api/overlay/pin-toggle',{...ctx,scopeVersion:'stale',legacyHoopClear:true,id:old.id})).status,409);
  assert.equal((await f.request('/api/overlay/pin-toggle',{...ctx,legacyHoopClear:true,id:exact.id})).status,400);
  const cleared=await f.post('pin-toggle',{...ctx,legacyHoopClear:true,id:old.id});
  assert.equal(cleared.rows.find(r=>r.id===old.id).found,null);
  const after=await f.post('manual',{profile:'default',slot:null,gameSync:false});
  assert.ok(!Object.hasOwn(after.marks,old.id));assert.equal(after.marks['basketball-002'],true);
});
