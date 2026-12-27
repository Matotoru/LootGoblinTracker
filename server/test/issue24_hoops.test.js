'use strict';
// Issue #24 exhaustive Full actual JSAV -> watcher -> HTTP/overlay synthetic regression.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createServer}=require('../index');
const {bindReviewed}=require('../completion_links');
const {loadOverlayPinsCatalog}=require('../live_action_matcher');

test('Issue #24: all 100 exact hoop score flags, legacy IDs, visit-only and manual priority',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-issue24-hoops-'));
  const source=path.join(root,'saves');fs.mkdirSync(source);
  const srv=createServer({rootDir:root,saveDirs:[source],enableSaveWatcher:true,savePollIntervalMs:60000,
    enableAutoPluginSync:false,configPath:path.join(root,'config.json'),calibrationPath:path.join(root,'calibration.json'),
    host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0});
  t.after(async()=>{await srv.stop();fs.rmSync(root,{recursive:true,force:true});});
  const addr=await srv.start(),base='http://127.0.0.1:'+addr.httpPort;
  const rows=bindReviewed(loadOverlayPinsCatalog(null,[],path.resolve(__dirname,'../../vendor/gta6-weapons-data/extra_pois.json'))).hoops;
  assert.equal(rows.length,100);
  assert.equal(new Set(rows.map(r=>r.id)).size,100);
  assert.deepEqual(rows.map(r=>r.n).sort((a,b)=>a-b),Array.from({length:100},(_,i)=>i));
  const map=new Map(rows.map(r=>[r.n,r.id])),active=new Set(map.values());
  const legacy=require('../reviewed_hoop_supplement.json').legacyRows.map(r=>r.id);
  for(const id of legacy)assert.ok(!active.has(id),'replaced historical aliases are not score bindings');
  const code=[
    'import sys,json,base64','sys.path[:0]=[sys.argv[1],sys.argv[2]]','import synth,featurelib as fl',
    'def pack(rows): return base64.b64encode(synth.container([(fl.STATS,synth.stats_section([("float","totalprogressmade","story","story000",1.0)]+rows))])).decode()',
    'def scores(made=(),n=100): return [("bool","hoopscored","basketballhoop"+str(i),"story000",i in made) for i in range(n)]',
    'def visited(): return [("bool","hoopfound","basketballhoop"+str(i),"story000",True) for i in range(100)]',
    'samples=[pack(scores([i])) for i in range(100)]',
    'samples += [pack(scores(range(100))),pack(scores()+visited()),pack(visited()),pack(scores([],99)),pack(scores()+[("bool","hoopscored","basketballhoop0","story000",True)]),pack(scores()+[("u8","hoopscored","basketballhoop0","story000",1)]),pack(scores()+[("bool","hoopscored","basketballhoop0","charlucia",True)]),pack(scores()+[("u8","hoopscored","basketballhoopalllocations","story000",100)])]',
    'print(json.dumps(samples))'
  ].join('\n');
  const files=JSON.parse(execFileSync('python',['-B','-c',code,path.resolve(__dirname,'..'),path.resolve(__dirname,'../../vendor/save-garage/tests')],{encoding:'utf8',maxBuffer:32*1024*1024})).map(x=>Buffer.from(x,'base64'));
  let time=100;
  const get=async endpoint=>(await(await fetch(base+endpoint)).json());
  async function write(slot,file){const dest=path.join(source,slot+'.sav');fs.writeFileSync(dest,file);fs.utimesSync(dest,++time,time);await srv.saveWatcher.scanNow();}
  async function check(expected,visible=expected){
    const p=await get('/api/progress'),overlay=await get('/api/overlay/pins?full=1');
    assert.deepEqual(p.reviewedCompletion.found.filter(id=>active.has(id)).sort(),[...expected].sort());
    assert.deepEqual(p.items.filter(i=>i.itemType==='scored_hoop').map(i=>i.pinId).sort(),[...expected].sort());
    assert.deepEqual(overlay.pins.filter(x=>x.c==='hoops'&&x.f).map(x=>x.id).sort(),[...visible].sort());
    assert.equal(overlay.pins.filter(x=>x.c==='hoops').length,100);
  }
  for(let i=0;i<100;i++){await write('one',files[i]);await check([map.get(i)]);}
  await write('one',files[100]);await check([...active]);
  // Partial/malformed score vector must not revoke last authoritative same-slot snapshot.
  for(const i of [102,103,104,105]){await write('one',files[i]);await check([...active]);}
  await write('other',files[102]);await check([]);
  for(const i of [103,104,105,106,107]){await write('other'+i,files[i]);await check([]);}
  await write('visit',files[101]);await check([]);
  // Exercise an actual new FNV ID and prove manual false overrides score, and manual true
  // stays visible with explicit zero score while reviewedCompletion stays save-only.
  const newId=rows.find(r=>!r.id.startsWith('basketball-'));
  assert.ok(newId);
  await write('manual',files[newId.n]);await check([newId.id]);
  const toggle=async(found)=>{
    const {profile,slot,gameSync,scopeVersion}=await get('/api/overlay/pins?full=1');
    const req=await fetch(base+'/api/overlay/pin-toggle',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({profile,slot,gameSync,scopeVersion,id:newId.id,found})});
    assert.equal(req.status,200);
  };
  await toggle(false);await check([newId.id],[]);
  await write('manual',files[newId.n]);await check([newId.id],[]);
  await toggle(true);await write('manual',files[101]);await check([],[newId.id]);
});
