'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),dgram=require('node:dgram');
const {CAP,createRuntimeCapabilityTracker}=require('../runtime_capabilities');
const {createServer}=require('../index');
const A='a'.repeat(32), B='b'.repeat(32), C='c'.repeat(32), local='127.0.0.1';
const t0=1760000000000;
const msg=(mask,ts=t0)=>({runtime_profile:'lmb_native',runtime_capabilities:mask,ts});
test('Native capability mask rejects invalid identity, stale updates, mock and duplicate sources',()=>{
  const r=createRuntimeCapabilityTracker();
  assert.equal(r.snapshot(),null);
  assert.equal(r.allowsCommand('set_waypoint'),true);
  for(const [m,id,seq,addr] of [
    [msg(0),A,1,local],[msg(33),A,1,local],[msg(17),A,1,local],[msg(1),null,1,local],
    [msg(1),A,0,local],[msg(1),A,1,'10.0.0.5'],[{...msg(1),source:'mock_player'},A,1,local],
    [{...msg(1),runtime_profile:'unknown'},A,1,local]
  ])assert.equal(r.observe(m,id,seq,addr,t0).valid,false);
  assert.deepEqual(r.observe(msg(1),A,1,local,t0),{valid:true,changed:true});
  assert.equal(r.snapshot().mask,1);
  assert.equal(r.allowsProgress(A,local),false);
  assert.equal(r.allowsCommand('set_waypoint'),false);
  assert.equal(r.observe(msg(31),A,1,local,t0+1).valid,false);
  assert.equal(r.observe({ts:t0+1},B,1,local,t0+1).valid,false);
  assert.equal(r.observe({ts:t0+2,source:'mock_player'},B,2,local,t0+2).valid,true);
  assert.equal(r.snapshot().mask,1);
  assert.equal(r.observe(msg(31,t0+3),A,2,local,t0+3).valid,true);
  assert.equal(r.allowsProgress(A,local),true);
  assert.equal(r.allowsProgress(B,local),false);
  assert.equal(r.allowsCommand('set_overlay_blips'),true);
  assert.deepEqual(r.observe(msg(1,t0+4),B,2,local,t0+4),{valid:false,changed:true});
  assert.equal(r.snapshot().mask,1);
  assert.equal(r.observe(msg(31,t0+5),A,3,local,t0+5).valid,true);
  assert.equal(r.snapshot().mask,1);
  assert.equal(r.observe(msg(31,t0+16000),A,4,local,t0+16000).valid,true);
  assert.equal(r.snapshot().mask,31);
  assert.equal(r.observe({ts:t0+32000},C,1,local,t0+32000).changed,true);
  assert.equal(r.snapshot(),null);
  assert.equal(r.allowsCommand('set_waypoint'),true);
});
test('Native readonly telemetry rejects real HTTP GPS, map and blip actions and live progress; save/manual remains separate',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-runtime-caps-'));
  const commands=dgram.createSocket('udp4');
  const received=[];
  commands.on('message',buf=>received.push(JSON.parse(buf.toString())));
  await new Promise(resolve=>commands.bind(0,local,resolve));
  const srv=createServer({host:local,httpPort:0,wsPort:0,udpPort:0,commandUdpPort:commands.address().port,
    saveDirs:[],enableSaveWatcher:false,enableAutoPluginSync:false,configPath:path.join(dir,'config.json'),calibrationPath:path.join(dir,'calibration.json')});
  const send=dgram.createSocket('udp4');
  try{
    const info=await srv.start(), base='http://'+local+':'+info.httpPort;
    const get=async u=>(await fetch(base+u)).json();
    const post=async(u,body,method='POST')=>fetch(base+u,{method,headers:{Origin:base,'Content-Type':'application/json'},...(body===null?{}:{body:JSON.stringify(body)})});
    const udp=async packet=>new Promise((resolve,reject)=>send.send(Buffer.from(JSON.stringify(packet)),info.udpPort,local,e=>e?reject(e):resolve()));
    const wait=async pred=>{for(let i=0;i<100;i++){if(await pred())return;await new Promise(r=>setTimeout(r,20));}throw Error('Timed out waiting for fixture');};
    await post('/api/overlay/mode',{mode:'native'});
    await wait(()=>received.some(c=>c.cmd==='clear_overlay_blips'));
    const n=received.length;
    const telemetry=(mask,seq,id=A)=>({type:'telemetry',x:10,y:20,z:4,ts:Date.now(),sender_id:id,sender_seq:seq,runtime_profile:'lmb_native',runtime_capabilities:mask});
    await udp({...telemetry(1,1),map_open:true});
    await wait(async()=> (await get('/api/overlay/state')).runtimeCapabilities?.mask===1);
    const status=await get('/api/overlay/state');
    assert.equal(status.mode,'companion'); assert.equal(status.runtimeCapabilities.gps,false);
    assert.equal(status.mapOpen,false);
    await udp({type:'overlay_blips_ack',active:42,bound:true});
    await new Promise(r=>setTimeout(r,30));
    assert.equal((await get('/api/overlay/state')).nativeBlipsActive,0);
    assert.equal((await get('/api/health')).gameCommandsEnabled,false);
    for(const [url,body,method] of [
      ['/api/game/waypoint',{x:1,y:2,z:3},'POST'],['/api/game/waypoint',null,'DELETE'],
      ['/api/overlay/mode',{mode:'native'},'POST'],['/api/overlay/config',{minimapBlips:true},'POST']
    ])assert.equal((await post(url,body,method)).status,409);
    assert.equal((await get('/api/progress')).activeWaypoint,null);
    assert.equal(received.length,n);
    const initial=(await get('/api/progress')).totalTracked;
    await udp({type:'progress_update',source:'collectible_pickup',category:'collectible',item_hash:'0x9d1f8143',ts:Date.now(),sender_id:A,sender_seq:2});
    await udp({type:'progress_update',source:'collectible_pickup',category:'collectible',item_hash:'0x9d1f8143',ts:Date.now()});
    await new Promise(r=>setTimeout(r,50));
    assert.equal((await get('/api/progress')).totalTracked,initial);
    // A strict synthetic GPS-only capability exercises routing; no real game command.
    await udp(telemetry(5,3));
    await wait(async()=> (await get('/api/overlay/state')).runtimeCapabilities?.mask===5);
    assert.equal((await post('/api/game/waypoint',{x:1,y:2,z:3})).status,200);
    await wait(()=>received.some(c=>c.cmd==='set_waypoint'));
    assert.equal((await post('/api/overlay/mode',{mode:'native'})).status,409);
    await udp(telemetry(1,4));
    await wait(async()=>(await get('/api/progress')).runtimeCapabilities?.mask===1);
    assert.equal((await get('/api/progress')).activeWaypoint,null);
  }finally{send.close(); await srv.stop(); await new Promise(resolve=>commands.close(resolve)); fs.rmSync(dir,{recursive:true,force:true});}
});

test('legacy challenge aggregate packets cannot manufacture eight category results or override exact saved progress',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-challenge-isolation-'));
  const server=createServer({host:local,httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,
    saveDirs:[],enableSaveWatcher:false,enableAutoPluginSync:false,configPath:path.join(dir,'config.json')});
  try {
    const info=await server.start(),base='http://'+local+':'+info.httpPort;
    const get=async()=>(await (await fetch(base+'/api/progress')).json()).checklist;
    const names=['combat','criminal','exploration','fitness','shopping','sports','survival','vehicle'];
    const bogus=Object.fromEntries(names.flatMap(k=>[['challenge_'+k,7],['ch_'+k,7]]));
    const emit=()=>server.udpSocket.emit('message',Buffer.from(JSON.stringify({type:'checklist_update',ts:Date.now(),counts:{...bogus,challenges:56,stunts:3}})),{address:local});
    emit();
    let result=await get();
    assert.equal(result.counts.stunts,3);
    assert.equal(result.counts.challenges,undefined);
    assert.ok(Object.keys(bogus).every(k=>!Object.hasOwn(result.counts,k)));
    server.saveWatcher.lastChecklist={lines:[{key:'challenges',count:7,source:'counter'},{key:'ch_combat',count:1,source:'counter'}]};
    emit();
    result=await get();
    assert.equal(result.counts.challenges,7);
    assert.equal(result.counts.ch_combat,1);
    assert.ok(Object.keys(bogus).filter(k=>k!=='ch_combat').every(k=>!Object.hasOwn(result.counts,k)));
  }finally{await server.stop();fs.rmSync(dir,{recursive:true,force:true});}
});
