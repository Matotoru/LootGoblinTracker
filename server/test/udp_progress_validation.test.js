'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createServer}=require('../index');

test('malformed UDP progress records do not credit items or poison snapshots; valid batch siblings survive', async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-bad-progress-'));
  const server=createServer({host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,
    enableSaveWatcher:false,enableAutoPluginSync:false,saveDirs:[],configPath:path.join(dir,'config.json')});
  try{
    const info=await server.start(),base='http://127.0.0.1:'+info.httpPort;
    const packet=msg=>server.udpSocket.emit('message',Buffer.from(JSON.stringify(msg)),{address:'127.0.0.1'});
    function report(extra){packet({type:'progress_update',category:'collectibles',source:'collectible_pickup',...extra});}
    report({item_hash:'0xabc00001',collected:'false'});
    report({item_hash:'0xabc00002',collected:null});
    assert.equal(server.getProgressSnapshot().items.filter(x=>/^abc0000/.test(x.hash)).length,0,'malformed collected flag must not count');
    report({item_hash:'0xabc00003',category:{toString:null}});
    report({item_hash:'0xabc00004',source:['collectible_pickup']});
    report({item_hash:'0xabc00005',category:'__proto__'});
    report({item_hash:'0xabc00006',name:['wrong']});
    report({item_hash:'0xabc00007',items:{}});
    report({item_hash:1.75});
    report({items:[null,{item_hash:'0xabc00008',collected:0},
      {item_hash:'0xabc00009',category:'collectibles',collected:true},
      {item_hash:'0xabc0000a',category:'collectibles',collected:false}]});
    const snapshot=await fetch(base+'/api/progress',{signal:AbortSignal.timeout(2000)}).then(r=>r.json());
    const synthetic=snapshot.items.filter(x=>/^abc0000/.test(x.hash));
    assert.deepEqual(synthetic.map(x=>[x.hash,x.collected]),[['abc00009',true],['abc0000a',false]]);
    assert.ok(!Object.prototype.hasOwnProperty.call(snapshot.byCategory,'__proto__'));
    // Older sender omitted collected and used a numeric 32-bit item hash.
    report({item_hash:0xabc0000b,pos:{x:10,y:20,z:30},ts:123});
    const after=await fetch(base+'/api/progress',{signal:AbortSignal.timeout(2000)}).then(r=>r.json());
    assert.equal(after.items.find(x=>x.hash==='abc0000b')?.collected,true);
    report({id:0xabc0000c});
    report({item_hash:0xabc0000d | 0});
    // JS numeric hashes are a legacy uint32 representation. High bits must
    // not truncate to another item's 32-bit identity.
    report({item_hash:0x100000000 + 0xabc0000e});
    const legacy=server.getProgressSnapshot().items;
    assert.equal(legacy.find(x=>x.hash==='abc0000c')?.collected,true);
    assert.equal(legacy.find(x=>x.hash==='abc0000d')?.collected,true);
    assert.equal(legacy.some(x=>x.hash==='abc0000e'),false);
    report({item_hash:'0x1234567890abcdef'});
    assert.equal(server.getProgressSnapshot().items.find(x=>x.hash==='1234567890abcdef')?.collected,true);
  }finally{await server.stop();fs.rmSync(dir,{recursive:true,force:true});}
});
test('malformed gang/checklist/region reports are neither progress nor exceptions', async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-bad-stats-'));
  const server=createServer({host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,
    enableSaveWatcher:false,enableAutoPluginSync:false,saveDirs:[],configPath:path.join(dir,'config.json')});
  try{
    await server.start();
    const send=msg=>server.udpSocket.emit('message',Buffer.from(JSON.stringify(msg)),{address:'127.0.0.1'});
    const gang=(slot,taken)=>send({type:'gang_slot_update',owner_hash:'0x1234abcd',slot,item_hash:'0xc8134591',taken});
    gang('0x00000001','false');
    gang('0x00000002',null);
    assert.equal(server.getProgressSnapshot().gangDetails['1234abcd'],undefined);
    assert.doesNotThrow(()=>send({type:'gang_slot_update',owner_hash:{toString:null},slot:'0x01',taken:true}));
    gang('0x00000003',true);gang('0x00000004',false);
    assert.deepEqual(server.getProgressSnapshot().gangDetails['1234abcd'].items.map(s=>s.taken),[true,false]);
    assert.doesNotThrow(()=>send({type:'checklist_update',counts:{stunts:true,bridges:'12',meditation:{toString:null},knives:1.75,playlists:4}}));
    const {counts}=server.getProgressSnapshot().checklist;
    assert.equal(counts.playlists,4);
    for(const key of ['stunts','bridges','meditation','knives']) assert.equal(counts[key],undefined);
    assert.doesNotThrow(()=>send({type:'region_update',slug:{toString:null}}));
    send({type:'region_update',slug:'invalid-region',name:['wrong']});
    send({type:'region_update',slug:'vicecity',name:'Vice City'});
    const {visited}=server.getProgressSnapshot().exploredRegions;
    assert.ok(visited.some(r=>r.slug==='vicecity'));
    assert.ok(!visited.some(r=>r.slug==='invalid-region'));
  }finally{await server.stop();fs.rmSync(dir,{recursive:true,force:true});}
});
test('malformed telemetry flags, command acknowledgements and container payloads cannot alter state', async()=>{
  const {once}=require('node:events');
  const {WebSocket}=require('ws');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-bad-control-'));
  const server=createServer({host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,
    enableSaveWatcher:false,enableAutoPluginSync:false,saveDirs:[],configPath:path.join(dir,'config.json')});
  let ws;
  try{
    const info=await server.start(),base='http://127.0.0.1:'+info.httpPort;
    const get=async url=>(await fetch(base+url,{signal:AbortSignal.timeout(2000)})).json();
    const send=msg=>server.udpSocket.emit('message',Buffer.from(JSON.stringify(msg)),{address:'127.0.0.1'});
    send({type:'telemetry',x:10,y:20,map_open:false,in_vehicle:false});
    send({type:'telemetry',x:11,y:21,map_open:'false',in_vehicle:'false'});
    assert.equal((await get('/api/overlay/state')).mapOpen,false);
    assert.equal(server.getProgressSnapshot().lastTelemetry.in_vehicle,false);
    assert.equal(server.getProgressSnapshot().lastTelemetry.x,11);
    send({type:'overlay_blips_ack',active:3,bound:true});
    assert.doesNotThrow(()=>send({type:'overlay_blips_ack',active:{toString:null},bound:true}));
    send({type:'overlay_blips_ack',active:'9',bound:'false'});
    assert.equal((await get('/api/overlay/state')).nativeBlipsActive,3);
    const crate={type:'live_action_pickup',action:'object_looted',x:-4097.077,y:7168.524,z:73.891,subcats:['yellow-loot-boxes']};
    assert.doesNotThrow(()=>send({...crate,subcats:[{toString:null}]}));
    assert.doesNotThrow(()=>send({...crate,radius:{toString:null}}));
    send({...crate,radius:'12'});
    assert.ok(!server.getProgressSnapshot().items.some(x=>x.pinId==='yellow-loot-box-790'));
    send({...crate,radius:12});
    send({...crate,radius:12,model:0});
    assert.ok(!server.getProgressSnapshot().items.some(x=>x.pinId==='yellow-loot-box-790'),'an anonymous looted prop is not proof');
    send({...crate,radius:12,model:0xc0323ac3});
    assert.ok(server.getProgressSnapshot().items.some(x=>x.pinId==='yellow-loot-box-790'));
    ws=new WebSocket('ws://127.0.0.1:'+info.wsPort+'/?role=observer',{origin:base});
    await once(ws,'open');
    const seen=[];
    let resolveAck;
    const gotAck=new Promise(resolve=>{resolveAck=resolve;});
    ws.on('message',raw=>{const m=JSON.parse(raw);if(m.type==='waypoint_ack'){seen.push(m);if(m.ok===true)resolveAck();}});
    const response=await fetch(base+'/api/game/waypoint',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({x:10,y:20,z:30})});
    assert.equal(response.status,200);
    send({type:'waypoint_ack',action:'set',ok:'false',waypoint_active:'false',x:10,y:20,z:30});
    send({type:'waypoint_ack',action:'set',ok:true,waypoint_active:'false',x:10,y:20,z:30});
    send({type:'waypoint_ack',action:'set',ok:true,waypoint_active:true,x:10,y:20,z:30});
    await Promise.race([gotAck,new Promise((_,reject)=>setTimeout(()=>reject(Error('missing valid acknowledgement')),1500))]);
    assert.equal(seen.length,1);
  }finally{ws?.terminate();await server.stop();fs.rmSync(dir,{recursive:true,force:true});}
});test('forged stable IDs, pin overrides and wrong-domain progress never claim map pins', async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-bad-identities-'));
  const server=createServer({host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,
    enableSaveWatcher:false,enableAutoPluginSync:false,saveDirs:[],configPath:path.join(dir,'config.json')});
  t.after(async()=>{await server.stop();fs.rmSync(dir,{recursive:true,force:true});});
  const info=await server.start(),base='http://127.0.0.1:'+info.httpPort;
  const get=async url=>(await fetch(base+url,{signal:AbortSignal.timeout(6000)})).json();
  assert.ok((await get('/api/data/extended')).ok);
  const pins=async()=> (await get('/api/overlay/pins?full=1')).pins;
  const initial=await pins();
  const pick=c=>initial.find(p=>p.c===c&&/^[0-9a-f]{8}$/.test(p.gameHash));
  const box=initial.find(p=>p.id==='yellow-loot-box-221');
  const legitBox=initial.find(p=>p.id==='yellow-loot-box-790');
  const hexScoop=initial.find(p=>p.c==='scoops'&&/^[0-9a-f]{1,8}$/.test(p.id)&&!p.gameHash);
  const stuntRow=require('../reviewed_completion_links.json').rows.find(r=>r.kind==='stunt'&&r.category==='stunt-jumps'&&r.status==='verified');
  const stuntPin=initial.find(p=>p.id===stuntRow.id);
  assert.ok(stuntPin); const stunt={...stuntPin,gameHash:stuntRow.hashes[0]};
  const weapon=pick('unique-weapons'),standout=pick('standouts'),animal=pick('hunting');
  const watch=pick('watches');
  const targets=[box,legitBox,hexScoop,weapon,stunt,standout,animal,watch];
  assert.ok(targets.every(Boolean));
  const send=msg=>server.udpSocket.emit('message',Buffer.from(JSON.stringify(msg)),{address:'127.0.0.1'});
  const report=msg=>send({type:'progress_update',category:'collectibles',source:'collectible_pickup',...msg});
  // Previously each apparent positive slipped through the generic record path.
  report({id:box.id});
  report({item_hash:hexScoop.id});
  report({item_hash:'abc00099',pinId:legitBox.id});
  report({item_hash:'abc00098',pinId:weapon.id,source:'save_parser'});
  report({item_hash:'abc00097',source:'live_action_pickup'});
  report({item_hash:'abc00096',hash:'abc00095'});
  report({hash:'abc00094',id:box.id});
  report({item_hash:weapon.gameHash,source:'weapon_owned'});
  report({item_hash:stunt.gameHash});
  report({item_hash:standout.gameHash});
  report({item_hash:standout.gameHash,category:'vehicles',source:'runtime_hook'});
  report({item_hash:animal.gameHash});
  report({item_hash:watch.gameHash,category:'stunts',source:'runtime_hook'});
  let current=await pins();
  assert.equal((await get('/api/progress')).items.length,0,'wire must not publish poisoned records');
  for(const p of targets) assert.equal(current.find(q=>q.id===p.id).f,0,p.id);
  // Wrong-domain values in a validated callback do not become proof
  // merely because they occur in an extended-progress array.
  server.saveWatcher.lastExtendedProgress={vehicles:[standout.gameHash],animals:[weapon.gameHash],weapons:[animal.gameHash,stunt.gameHash]};
  server.saveWatcher.onSaveParsed({extendedProgress:server.saveWatcher.lastExtendedProgress});
  current=await pins();
  for(const p of targets)assert.equal(current.find(q=>q.id===p.id).f,0,p.id);
  server.saveWatcher.lastExtendedProgress={};
  server.saveWatcher.onSaveParsed({extendedProgress:{}});
  // Same-source canonical aliases remain compatible, including signed
  // numbers, padded hex and a valid batch sibling with unknown hash.
  report({items:[{item_hash:'abc00095',pinId:box.id},
    {item_hash:'abc00099',hash:'0x00000000ABC00099',id:0xabc00099,category:'collectibles',collected:true}]});
  let records=(await get('/api/progress')).items;
  assert.deepEqual(records.map(x=>[x.hash,x.collected]),[['abc00099',true]]);
  // Authentic typed progress and a fully-looted exact model still mark pins.
  report({item_hash:weapon.gameHash,category:'weapons',source:'weapon_owned'});
  report({item_hash:stunt.gameHash,category:'stunts',source:'runtime_hook',native_id:'0x37FD10C1898043D5',completion_state:1});
  report({item_hash:animal.gameHash,category:'animals',source:'runtime_hook'});
  report({item_hash:watch.gameHash});
  send({type:'live_action_pickup',action:'object_already_looted',model:0xc0323ac3,
    x:legitBox.wx,y:legitBox.wy,z:legitBox.gpsZ,subcats:['yellow-loot-boxes']});
  current=await pins();
  for(const p of [weapon,stunt,animal,watch,legitBox])assert.equal(current.find(q=>q.id===p.id).f,1,p.id);
  for(const p of [box,hexScoop,standout])assert.equal(current.find(q=>q.id===p.id).f,0,p.id);
  // An ordinary compendium entry / wrong extended domain cannot mark the
  // rare preset; only the exact typed saved standout evidence does so.
  server.saveWatcher.lastExtendedProgress={vehicles:[standout.gameHash],animals:[weapon.gameHash]};
  server.saveWatcher.onSaveParsed({extendedProgress:server.saveWatcher.lastExtendedProgress});
  assert.equal((await pins()).find(q=>q.id===standout.id).f,0);
  server.saveWatcher.lastExtendedProgress={standouts:[standout.gameHash]};
  server.saveWatcher.onSaveParsed({extendedProgress:server.saveWatcher.lastExtendedProgress});
  assert.equal((await pins()).find(q=>q.id===standout.id).f,1);
});


test('revealed map cells do not count as named-region visits; actual live visits are deduplicated',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-regions-'));
  const server=createServer({host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,
    enableSaveWatcher:false,enableAutoPluginSync:false,saveDirs:[],configPath:path.join(dir,'config.json')});
  try{
    await server.start();
    const visible=['keylento','shoelesskeys','vicecity','portgellhorn'].map(slug=>({slug,name:slug}));
    server.saveWatcher.lastExploredRegions={visited:visible,visitedCount:2,visitedSlugs:['keylento','shoelesskeys'],totalNamed:52,revealedCells:42,totalCells:889};
    const read=()=>server.getProgressSnapshot().exploredRegions;
    assert.equal(read().visitedCount,2);
    assert.equal(read().visited.length,4,'revealed pins remain visible');
    const visit=slug=>server.udpSocket.emit('message',Buffer.from(JSON.stringify({type:'region_update',slug,name:slug})),{address:'127.0.0.1'});
    visit('vicecity');assert.equal(read().visitedCount,3);
    visit('vicecity');visit('keylento');assert.equal(read().visitedCount,3);
    assert.equal(read().revealedCells,42);
  }finally{await server.stop();fs.rmSync(dir,{recursive:true,force:true});}
});
