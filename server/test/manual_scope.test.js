'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createServer}=require('../index');

const id='yellow-loot-box-221';
test('ordinary pin marks reject stale slot/profile generations after ABA and reset', async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-manual-scope-'));
  const configPath=path.join(dir,'config.json');
  const manualFile=path.join(dir,'manual-progress.json');
  const srv=createServer({host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,
    enableSaveWatcher:false,enableAutoPluginSync:false,configPath});
  t.after(async()=>{await srv.stop();fs.rmSync(dir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+(await srv.start()).httpPort;
  const pins=async()=>await (await fetch(base+'/api/overlay/pins?full=1')).json();
  const scope=async()=>{const {profile,slot,gameSync,scopeVersion}=await pins();return {profile,slot,gameSync,scopeVersion};};
  const flag=async()=> (await pins()).pins.find(p=>p.id===id).f;
  const post=async(path,data,expected,headers={})=>{
    const res=await fetch(base+'/api/overlay/'+path,{method:'POST',
      headers:{'Content-Type':'application/json',Origin:base,...headers},body:JSON.stringify(data)});
    const result=await res.json();
    assert.equal(res.status,expected,JSON.stringify(result));
    return result;
  };
  const ordinary=(s,found,expected)=>post('pin-toggle',{...s,id,found},expected);

  srv.saveWatcher.resetSlot('slot-a');
  const original=await scope();
  assert.ok(original.scopeVersion);
  await ordinary(original,true,200);
  assert.equal(await flag(),1);
  srv.saveWatcher.resetSlot('slot-b');
  await ordinary(original,false,409);
  assert.equal(await flag(),0);
  srv.saveWatcher.resetSlot('slot-a');
  assert.equal(await flag(),1);
  const bytes=fs.readFileSync(manualFile);
  await ordinary(original,false,409);
  assert.equal(await flag(),1);
  assert.deepEqual(fs.readFileSync(manualFile),bytes);

  const prof=await scope();
  await post('manual',{profile:'second',slot:'slot-a',gameSync:true},200);
  await post('manual',{profile:'default',slot:'slot-a',gameSync:true},200);
  await ordinary(prof,false,409);
  assert.equal(await flag(),1);

  const beforeReset=await scope();
  await post('manual',{...beforeReset,reset:true},200);
  const resetBytes=fs.readFileSync(manualFile);
  await ordinary(beforeReset,true,409);
  assert.equal(await flag(),0);
  assert.deepEqual(fs.readFileSync(manualFile),resetBytes);
  const now=await scope();
  await ordinary(now,true,200);
  srv.saveWatcher.resetSlot('slot-b');
  await ordinary(await scope(),true,200);
  srv.saveWatcher.resetSlot('slot-a');
  const newerBytes=fs.readFileSync(manualFile);
  await post('manual',{...beforeReset,reset:true},409);
  assert.deepEqual(fs.readFileSync(manualFile),newerBytes);
  assert.equal(await flag(),1);
  await post('manual',{profile:'default',slot:'slot-a',gameSync:true,reset:true},400);
  assert.deepEqual(fs.readFileSync(manualFile),newerBytes);
  await post('manual',{...await scope(),reset:true},200);
  assert.equal(await flag(),0);
  srv.saveWatcher.resetSlot('slot-b');
  assert.equal(await flag(),0);
  srv.saveWatcher.resetSlot('slot-a');
  const nowAfterReset=await scope();
  for(const scopeVersion of ['',null,1,'x'.repeat(257)]) await ordinary({...nowAfterReset,scopeVersion},true,400);
  const {slot,...incomplete}=nowAfterReset;
  await ordinary(incomplete,true,400);
  assert.equal(await flag(),0);
  const native={'User-Agent':'LootGoblinOverlay/1.0'};
  await post('pin-toggle',{id,found:true},400,native);
  assert.equal(await flag(),0,'An old Native binary cannot write into the current context');
  await post('pin-toggle',{...nowAfterReset,id,found:true},200,native);
  assert.equal(await flag(),1);

  // Historic non-Native callers that never send a generation retain their protocol.
  await ordinary({},false,200);
  assert.equal(await flag(),0);
});
