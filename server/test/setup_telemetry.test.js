'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createServer} = require('../index');
const {createRuntimeCapabilityTracker} = require('../runtime_capabilities');
const {VodkaSaveWatcher} = require('../save_watcher');
const {saveConfig} = require('../vodka_manager');

const local = '127.0.0.1';
const A = 'a'.repeat(32), B = 'b'.repeat(32);
const position = {runtime_profile:'lmb_native', runtime_capabilities:1};
const sample = (sender_id, sender_seq, ts=Date.now()) =>
  ({type:'telemetry', x:10, y:20, z:30, sender_id, sender_seq, ts});

async function fixture(t, config={}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'setup-stream-'));
  const configPath = path.join(root,'config.json');
  t.mock.method(require('../port_resolver'),'runningImages',()=>[]);
  const [first, second, saves] = ['first','second','saves'].map(name=>path.join(root,name));
  for (const dir of [first,second,saves]) fs.mkdirSync(dir);
  const image = Buffer.alloc(1024);
  image.write('MZ'); image.writeUInt32LE(128,60); image.write('PE\0\0',128);
  image.writeUInt16LE(0x8664,132); image.writeUInt16LE(1,134);
  image.writeUInt16LE(240,148); image.writeUInt16LE(0x202,150); image.writeUInt16LE(0x20b,152);
  image.write('.rdata',392); image.write('LARP_MODS_DIR\0LARP_NO_MODS\0',512);
  for (const dir of [first,second]) fs.writeFileSync(path.join(dir,'larp.exe'),image);
  saveConfig({vodkaDir:first,runtimeMode:'larpcity',saveDir:'',...config},configPath);
  const srv = createServer({rootDir:root,configPath,bindHost:local,httpPort:0,wsPort:0,udpPort:0,
    commandUdpPort:0,enableAutoPluginSync:false,saveDirs:[]});
  t.after(async()=>{ await srv.stop(); fs.rmSync(root,{recursive:true,force:true}); });
  const origin = `http://${local}:${(await srv.start()).httpPort}`;
  const get = async name=>(await fetch(`${origin}/api/${name}`)).json();
  const post = async (name, body)=>fetch(`${origin}/api/${name}`,{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const emit = msg=>srv.udpSocket.emit('message',Buffer.from(JSON.stringify(msg)),{address:local});
  const change = (vodkaDir, saveDir='')=>post('vodka/config',{setupStep:'paths',runtimeMode:'auto',vodkaDir,saveDir});
  return {first,second,saves,srv,configPath,get,post,emit,change};
}

test('Native rejects stale and future first packets, then rejects a regressing clock',()=>{
  const caps = createRuntimeCapabilityTracker(), now=Date.now();
  for (const ts of [now-10000,now+60000]) {
    assert.deepEqual(caps.observe({...position,ts},A,100,local,now),{valid:false,changed:false});
    assert.equal(caps.snapshot(),null);
  }
  assert.equal(caps.observe({...position,ts:now},A,1,local,now).valid,true);
  assert.equal(caps.observe({...position,ts:now-1},A,2,local,now).valid,false);
});

test('Position setup waits for current coordinates and expires without enabling GPS or progress',async t=>{
  const {emit,get,post} = await fixture(t,{runtimeMode:'position'});
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  emit({...sample(A,9,now-60000),...position});
  emit({...sample(A,10,now+60000),...position});
  emit({...sample(A,11),...position,runtime_capabilities:31});
  emit(sample(B,1));
  assert.equal((await get('progress')).lastTelemetry,null);
  assert.equal((await get('vodka/config')).gameConnection,'waiting');
  emit({...sample(A,1),...position});
  emit({...sample(A,1),...position,x:120});
  emit({...sample(B,1),...position,x:200});
  assert.equal((await get('progress')).lastTelemetry.x,10);
  assert.equal((await get('health')).gameConnection,'live');
  now+=10000;
  assert.equal((await get('vodka/config')).gameConnection,'stale');
  assert.equal((await post('game/waypoint',{x:1,y:2})).status,409);
  assert.equal((await get('progress')).runtimeCapabilities.liveProgress,false);
});

test('Mock movement is visible but never confirms a game connection or waypoint delivery', async t=>{
  const {emit,get,post}=await fixture(t);
  emit({type:'telemetry',source:'mock_player',x:1,y:2});
  assert.equal((await get('progress')).lastTelemetry.x,1);
  assert.equal((await (await post('game/waypoint',{x:1,y:2})).json()).gameLive,false);
  assert.equal((await get('health')).gameConnection,'waiting');
});

test('Same-mode runner switch fences previous stream and map, even with no saves',async t=>{
  const {emit,get,post,change,first,second}=await fixture(t);
  emit({...sample(A,2),map_open:true});
  emit({...sample(A,1),x:777});
  await post('game/waypoint',{x:1000,y:1000});
  assert.equal((await change(first)).status,200);
  assert.equal((await get('progress')).lastTelemetry.x,10);
  assert.equal((await change(second)).status,200);
  emit({...sample(A,3),x:200});
  emit({...sample(B,1,Date.now()-60000),x:300});
  emit({type:'checklist_update',sender_id:A,sender_seq:4,ts:Date.now(),counts:{stunts:8}});
  const p=await get('progress');
  assert.equal(p.lastTelemetry,null);
  assert.equal(p.activeWaypoint,null);
  assert.equal(p.checklist.counts.stunts,undefined);
  assert.equal((await get('overlay/state')).mapOpen,false);
  assert.equal((await get('vodka/config')).gameConnection,'waiting');
  emit({...sample(B,2),x:400});
  assert.equal((await get('progress')).lastTelemetry.x,400);
});

test('Stale wizard actions cannot redirect the saved runner, even for preview or pause',async t=>{
  const {post,second,configPath}=await fixture(t);
  const before=fs.readFileSync(configPath);
  for (const [action,extra] of [['deploy',{dryRun:true}],['deploy',{}],['plugin-pause',{paused:true}],['uninstall',{}]]) {
    const r=await post('vodka/'+action,{vodkaDir:second,runtimeMode:'larpcity',...extra});
    assert.equal(r.status,409,action);
  }
  assert.deepEqual(fs.readFileSync(configPath),before);
  assert.deepEqual(fs.readdirSync(second),['larp.exe']);
});

test('A diagnostic preview for another runner cannot borrow live status or save data',async t=>{
  const {emit,post,second}=await fixture(t);
  emit(sample(A,1));
  const result=await (await post('vodka/diagnose',{vodkaDir:second,runtimeMode:'larpcity'})).json();
  assert.equal(result.summary.connection,'waiting');
  assert.equal(result.summary.slot,'unconfigured');
});

test('Failed save scan leaves config bytes, watcher and previous telemetry untouched',async t=>{
  const {emit,get,srv,change,configPath,first,second,saves}=await fixture(t);
  assert.equal((await change(first,saves)).status,200);
  emit(sample(A,1));
  const before=fs.readFileSync(configPath);
  const original=VodkaSaveWatcher.prototype.setDirectory;
  t.mock.method(VodkaSaveWatcher.prototype,'setDirectory',async function(dir){
    await original.call(this,dir);
    throw Error('fixture scan failure');
  });
  const result=await change(second);
  assert.equal(result.status,400);
  assert.match((await result.json()).error,/fixture scan failure/);
  assert.deepEqual(fs.readFileSync(configPath),before);
  assert.deepEqual(srv.saveWatcher.saveDirs,[saves]);
  assert.equal((await get('progress')).lastTelemetry.x,10);
});
