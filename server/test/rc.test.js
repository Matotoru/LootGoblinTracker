'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { WebSocket } = require('ws');
const { createServer } = require('../index');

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
  return {dir,request,post,pins,restart,get udpPort(){return info.udpPort;},get watcher(){return srv.saveWatcher;},
    socket:role=>new WebSocket('ws://127.0.0.1:'+info.wsPort+'/?role='+role,{origin:base})};
}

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
  await f.post('manual',{profile:'default',slot:'slot2',reset:true});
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
  const event = {subcats:['scoops'],action:'object_already_looted',x:1,y:2,z:3,radius:12};
  assert.equal(match(event).id,'lower');
  assert.equal(match({...event,z:20}).id,'upper');
  assert.equal(match({...event,z:10}),null);
  assert.equal(match({...event,x:2.1,z:20}),null);
  assert.equal(match({...event,x:8,z:20}),null);
  assert.equal(match({...event,z:undefined}),null);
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
  const id='yellow-loot-box-221';
  const flag=async()=> (await f.pins()).find(pin=>pin.id===id).f;
  assert.equal(await flag(),0);
  const socket=require('node:dgram').createSocket('udp4');
  t.after(()=>socket.close());
  for (const collected of [true,false,true]) {
    const packet=JSON.stringify({type:'progress_update',category:'collectibles',id,collected});
    await new Promise((resolve,reject)=>socket.send(packet,f.udpPort,'127.0.0.1',err=>err?reject(err):resolve()));
    for(let i=0;i<20 && await flag()!==Number(collected);i++) await new Promise(resolve=>setTimeout(resolve,25));
    assert.equal(await flag(),Number(collected));
  }
});

async function sendBox(f) {
  const socket=require('node:dgram').createSocket('udp4');
  const msg={type:'live_action_pickup',action:'object_already_looted',subcats:['yellow-loot-boxes'],
    x:-4069.7,y:7404.1,z:27.9,radius:4};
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

test('Unverified catalog elevations cannot reject a pickup or break a horizontal tie',()=>{
  const {createLiveActionMatcher,loadLiveActionPins}=require('../live_action_matcher');
  const pin={id:'a',subcat:'scoops',wx:1,wy:2,wz:100};
  const event={subcats:['scoops'],x:1,y:2,z:5,radius:4};
  for(const action of ['object_looted','object_already_looted']){
    const hit=createLiveActionMatcher({pins:[pin]}).matchLiveActionPickup({...event,action});
    assert.equal(hit?.id,'a');
    assert.equal(hit.distance,0);
    const pair=createLiveActionMatcher({pins:[pin,{...pin,id:'b',wz:5}]});
    assert.equal(pair.matchLiveActionPickup({...event,action}),null);
  }
  const catalog=loadLiveActionPins();
  const scoop=catalog.find(p=>p.subcat==='scoops' && Number.isFinite(p.wz));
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
