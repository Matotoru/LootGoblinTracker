'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
test('Kirk mission completion and shared effigy progress never establish any individual map location',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-effigy-')),source=path.join(root,'saves');fs.mkdirSync(source);
  const srv=require('../index').createServer({rootDir:root,saveDirs:[source],enableSaveWatcher:true,savePollIntervalMs:60000,enableAutoPluginSync:false,configPath:path.join(root,'config.json'),calibrationPath:path.join(root,'calibration.json'),host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0});
  t.after(async()=>{await srv.stop();fs.rmSync(root,{recursive:true,force:true});});
  const addr=await srv.start(),base='http://127.0.0.1:'+addr.httpPort,progress=async()=>await (await fetch(base+'/api/progress')).json();
  const pins=async()=> (await (await fetch(base+'/api/overlay/pins?full=1')).json()).pins.filter(p=>p.c==='effigies');
  const raw=execFileSync('python',['-B','-c',String.raw`import sys
sys.path.insert(0,sys.argv[1])
from test_sidemissions import build
sys.stdout.buffer.write(build(records=[(0xcb69e1a3,2)]))
`,path.resolve(__dirname,'../../vendor/save-garage/tests')]);
  const file=path.join(source,'one.sav');fs.writeFileSync(file,raw);await srv.saveWatcher.scanNow();
  let p=await progress();assert.ok(p.slotId&&!p.headerOnly);assert.notEqual(srv.saveWatcher.importStatus,'error');
  const exact=await pins();assert.equal(exact.length,9);assert.ok(exact.every(r=>!r.f));
  assert.ok(exact.every(r=>p.reviewedCompletion.bindings[r.id]===''));
  // Current vendor task catalogue does not contain this mission, so the real
  // raw game-shaped record above is not a verified diagnostic true in Full.
  // Inject the downstream diagnostic true at its existing validated callback:
  // even a future valid quest-completion reader may not award all nine sites.
  const ext={...srv.saveWatcher.lastExtendedProgress,skunkApeCompleted:true};
  srv.saveWatcher.lastExtendedProgress=ext;srv.saveWatcher.onSaveParsed({extendedProgress:ext});
  p=await progress();assert.equal(p.extendedProgress.skunkApeCompleted,true);
  assert.ok((await pins()).every(r=>!r.f));assert.ok(exact.every(r=>!p.reviewedCompletion.found.includes(r.id)));
  for(const entry of ['6274b7f9','3797e288','08e2051d','bfd1042e','62b349f0','6ee1624c','741180b3','b2bafe05','a19b5bc6']){
    srv.udpSocket.emit('message',Buffer.from(JSON.stringify({type:'progress_update',category:'collectibles',source:'runtime_hook',native_id:'0xB2C37E9607C2C225',item_hash:entry,collected:true})),{address:'127.0.0.1'});
  }
  assert.ok((await pins()).every(r=>!r.f),'Scene entry hashes do not prove physical pickups');
  const id=exact[0].id,post=async found=>await fetch(base+'/api/overlay/pin-toggle',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({id,found,slot:p.slotId})});
  assert.equal((await post(true)).status,200);assert.deepEqual((await pins()).filter(r=>r.f).map(r=>r.id),[id]);
  assert.equal((await post(false)).status,200);assert.ok((await pins()).every(r=>!r.f));
});
