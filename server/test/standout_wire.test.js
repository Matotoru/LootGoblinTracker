'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const registry=require('../standout_wire_keys.json');
const {loadOverlayPinsCatalog}=require('../live_action_matcher');
test('Exact Standout canonical and alias registry equals current catalog, including conditional mission-only variants',()=>{
  const meta=JSON.parse(execFileSync('python',['-B',path.resolve(__dirname,'../save_parser_bridge.py'),'--catalog-meta'],{encoding:'utf8',maxBuffer:8*1024*1024}));
  assert.equal(meta.ok,true);
  const keys=new Set(meta.standouts.flatMap(r=>[r.id,...(r.aliases||[])]));
  assert.equal(meta.standouts.length,280);assert.equal(keys.size,561);
  assert.deepEqual(registry.keys,[...keys].sort());
  assert.ok(keys.has('55d2367e')&&keys.has('6a3806d9'));assert.ok(!keys.has('c1e908d2'));
  const missionRows=meta.standouts.filter(r=>r.extraPin?.missionOnly);
  assert.deepEqual(missionRows.map(r=>r.id).sort(),['002eb6cd','0f7cea84','99a7c190','e4071965']);
  assert.ok(meta.standouts.every(r=>r.locations.length));
  for(const row of missionRows){
    assert.ok(!require('../standout_details.json')[row.id].spawn);
    assert.deepEqual(row.locations,['standout-mission-'+row.id]);
    assert.match(row.extraPin.name,/^Mission only:/);
  }
  assert.deepEqual(loadOverlayPinsCatalog(meta).filter(p=>p.c!=='standouts'&&keys.has(p.gh)),[]);
});
test('Generic runtime cannot write exact Standout aliases before or after extended catalog initialization',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-standout-wire-'));
  const server=require('../index').createServer({rootDir:dir,configPath:path.join(dir,'config.json'),enableSaveWatcher:false,enableAutoPluginSync:false,host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0});
  t.after(async()=>{await server.stop();fs.rmSync(dir,{recursive:true,force:true});});
  const address=await server.start(),base='http://127.0.0.1:'+address.httpPort;
  const emit=(hash,category='vehicles')=>server.udpSocket.emit('message',Buffer.from(JSON.stringify({type:'progress_update',category,item_hash:hash,source:'runtime_hook',native_id:'0x37FD10C1898043D5',collected:true})),{address:'127.0.0.1'});
  const progress=async()=>await (await fetch(base+'/api/progress')).json();
  for(const h of registry.keys){emit(h);emit(h,'collectibles');}
  emit('c1e908d2');
  let p=await progress();assert.equal(p.items.some(r=>r.hash==='c1e908d2'&&r.category==='vehicles'),true);
  assert.equal(p.items.some(r=>registry.keys.includes(r.hash)),false);
  const ext=await (await fetch(base+'/api/data/extended')).json();assert.ok(ext.ok);
  for(const h of registry.keys)emit(h);
  p=await progress();assert.equal(p.items.some(r=>registry.keys.includes(r.hash)),false);
  assert.equal(p.items.some(r=>r.hash==='c1e908d2'&&r.category==='vehicles'),true);
});
