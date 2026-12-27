'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {once}=require('node:events'),dgram=require('node:dgram');
const {rows}=require('../reviewed_phone_positions.json');
const {bindPhonePositions}=require('../phone_world_positions');
const {createLiveActionMatcher,loadOverlayPinsCatalog,mapExtras}=require('../live_action_matcher');
const {pendingLocations}=require('../location_report'),{coordinates}=require('../coordinate_feed');
const raw=require('../../vendor/gta6-weapons-data/extra_pois.json');
const subcats=['yellow-loot-boxes'],cat=subcats[0],crate=0xc0323ac3,phone=0x0c0407bd;
const by=arr=>new Map(arr.map(p=>[p.id,p]));
test('148 phonebox GUID+XYZ exact GPS positions, 149 non-completing source IDs, 1 unproven placement; counts and neighbours preserved',()=>{
 const matcher=createLiveActionMatcher(),pins=by(matcher.getPins()),all=loadOverlayPinsCatalog(),overlay=by(all);
 const pending=new Set(pendingLocations(all).map(p=>p.id)),once=mapExtras(raw),twice=by(mapExtras(once));
 const normalized=by(createLiveActionMatcher({extraPoisData:once}).getPins()),bound=bindPhonePositions(once,raw,coordinates);
 assert.equal(rows.length,149);assert.equal(bound.size,148);assert.equal(all.filter(p=>p.c===cat).length,1645);
 for(const r of rows){
  const [x,y,z]=r.xyz||r.anchor,p=pins.get(r.id),o=overlay.get(r.id),n=normalized.get(r.id),t=twice.get(r.id);
  assert.deepEqual([o.wx,o.wy,o.wz,o.gpsZ],[x,y,z,z],r.id);assert.equal(o.c,cat);
  assert.deepEqual([t.wx,t.wy,t.wz],[x,y,z],r.id);assert.deepEqual([n.wx,n.wy,n.wz],[x,y,z],r.id);
  assert.equal(p.wzVerified,false);assert.equal(p.model,0);assert.equal(p.requiresSiteId,true);
  assert.equal(bound.has(r.id),!!r.xyz);assert.ok(!pending.has(r.id));
  for(const action of ['object_looted','object_already_looted','saved_container','visit','category_counter'])
   for(const model of [0,crate,phone])for(const eventZ of [z,z+4,undefined]){
    assert.equal(matcher.matchLiveActionPickup({subcats,model,action,x,y,z:eventZ,fromSaveParser:true,siteId:r.id}),null,r.id);
   }
 }
 const r=pins.get('yellow-loot-box-877'),f=bound.get('yellow_phone_b93a7550');
 const distance=Math.hypot(...f.xyz.map((n,i)=>n-[r.wx,r.wy,r.wz][i]));assert.ok(distance>11&&distance<12);
 assert.equal(matcher.matchLiveActionPickup({subcats,action:'object_looted',model:crate,x:r.wx,y:r.wy,z:r.wz})?.id,r.id);
});
test('source drift, same-key duplicate, forged title/XYZ, and changing family cannot promote phonebox proof',()=>{
 const clean=mapExtras(raw),r=rows.find(r=>r.rawTitle&&r.guid);
 const ok=(pins=clean,extras=raw,c=coordinates)=>bindPhonePositions(pins,extras,c).has(r.id);
 assert.equal(ok(),true);const c=structuredClone(coordinates);c.boxes[r.id][3]+=1;assert.equal(ok(clean,raw,c),false);
 const dup=structuredClone(coordinates);dup.boxes.test=dup.boxes[r.id];assert.equal(ok(clean,raw,dup),false);
 assert.equal(ok(clean.map(x=>x.id===r.id?{...x,name:'other'}:x)),false);
 assert.equal(ok(clean.map(x=>x.id===r.id?{...x,subcat:'cards'}:x)),false);
 assert.equal(ok(clean,raw.map(x=>x.id===r.id?{...x,wz:x.wz+0.001}:x)),false);
 assert.equal(ok(clean,clean),true);assert.equal(ok(clean,clean.map(x=>x.id===r.id?{...x}:x)),false);
 const p={id:r.id,name:r.title,subcat:cat,wx:12,wy:15,wz:19,wzVerified:true,model:crate};
 assert.equal(createLiveActionMatcher({pins:[p]}).matchLiveActionPickup({subcats,model:crate,action:'object_looted',x:12,y:15,z:19}),null);
});
test('Full HTTP/UDP: crate at a phone cannot award phone or card; manual marks and true neighbouring crate work',async()=>{
 const {createServer}=require('../index'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-phone-')),sock=dgram.createSocket('udp4');
 const srv=createServer({host:'127.0.0.1',rootDir:dir,saveDirs:[],httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,
  enableSaveWatcher:false,enableAutoPluginSync:false,configPath:path.join(dir,'config.json'),calibrationPath:path.join(dir,'calibration.json')});
 try{
  const info=await srv.start(),base='http://127.0.0.1:'+info.httpPort;
  const get=async p=>{let res=await fetch(base+p);assert.ok(res.ok);return res.json();};
  const toggle=async(id,found)=>{const r=await fetch(base+'/api/overlay/pin-toggle',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({id,found})});assert.equal(r.status,200);};
  const send=async(a,x,y,z,model)=>{const rx=once(srv.udpSocket,'message');sock.send(JSON.stringify({type:'live_action_pickup',action:a,x,y,z,model,subcats}),info.udpPort,'127.0.0.1');await rx;};
  await get('/api/data/extended');
  const ids=['yellow_phone_b93a7550','card-los-santos-pounders-012'];
  const actual=async()=>by((await get('/api/overlay/pins?full=1')).pins);
  for(const id of ids){const r=rows.find(r=>r.id===id);assert.deepEqual(r.xyz.length,3);
   assert.equal((await actual()).get(id).f,0);await send('object_already_looted',...r.xyz,crate);await send('object_looted',...r.xyz,phone);
   assert.equal((await actual()).get(id).f,0);assert.ok(!(await get('/api/progress')).items.some(p=>p.pinId===id));
   await toggle(id,true);assert.equal((await actual()).get(id).f,1);await toggle(id,false);assert.equal((await actual()).get(id).f,0);
  }
  const real=by(createLiveActionMatcher().getPins()).get('yellow-loot-box-877');
  await send('object_looted',real.wx,real.wy,real.wz,crate);assert.ok((await get('/api/progress')).items.some(p=>p.pinId===real.id&&p.collected));
 }finally{try{sock.close();}catch{}await srv.stop();assert.equal(path.dirname(dir),os.tmpdir());assert.match(path.basename(dir),/^lgt-phone-[a-zA-Z0-9]+$/);fs.rmSync(dir,{recursive:true,force:true});}
});
