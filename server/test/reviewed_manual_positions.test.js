'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {preciseExtra,reviewedSourceDuplicate}=require('../place_positions');
const {coordinates}=require('../coordinate_feed');
const {mapExtras,loadOverlayPinsCatalog,loadLiveActionPins,createLiveActionMatcher}=require('../live_action_matcher');
const {pendingLocations}=require('../location_report');
const {positions,sourceDuplicates}=require('../reviewed_manual_positions.json');
const extra=require('../../vendor/gta6-weapons-data/extra_pois.json');
const {canonical}=require('../../dashboard/pin_aliases');
const {audit}=require('../../scripts/audit-collectibles');
const full=loadOverlayPinsCatalog();
const live=loadLiveActionPins();
const emptyPlaces={pts:{},cats:[]};
const coords=r=>[r.wx,r.wy,r.wz];

test('reviewed scene and object anchors preserve stable pin identities; fail closed on changed descriptor',()=>{
 const mapped=mapExtras(extra);const pending=new Set(pendingLocations(full).map(r=>r.id));
 assert.equal(Object.keys(positions).length,21);
 for(const [id,row] of Object.entries(positions)){
  const source=extra.find(p=>p.id===id);assert(source,id);
  const result=preciseExtra(source);assert.equal(result.id,id);assert.deepEqual(coords(result),row.xyz);assert.equal(result.manualLocationOnly,true);
  assert.equal(mapped.filter(p=>p.id===id).length,1);assert.deepEqual(coords(mapped.find(p=>p.id===id)),row.xyz);
  assert.equal(full.filter(p=>p.id===id).length,1);assert.deepEqual(coords(full.find(p=>p.id===id)),row.xyz);assert.equal(full.find(p=>p.id===id).gh,'');
  assert.equal(pending.has(id),false);
  for(const changed of [{name:'Another title'},{desc:'Other description'},{subcat:'encounters'},{wx:source.wx+1},{wy:source.wy+1}]){
   const wrong={...source,...changed}; assert.deepEqual(preciseExtra(wrong),wrong,id);
  }
 }
 const rows=audit('.');for(const r of rows)for(const id of Object.keys(positions))assert(!r.missing.includes(id),id);
 assert.equal(rows.find(r=>r.category==='yellow-loot-boxes').total,1645);
 assert.equal(rows.find(r=>r.category==='easter-eggs').total,355);
});

test('manual location proof can never create an automatic item claim, even with exact coordinates and model',()=>{
 const production=createLiveActionMatcher({pins:live});
 for(const [id,row] of Object.entries(positions)){
  const raw=extra.find(p=>p.id===id),derived=preciseExtra(raw);assert(!live.some(p=>p.id===id));
  for(const pin of [raw,derived,{...raw,name:'changed descriptor'}, {...derived,manualLocationOnly:false}]){
   assert.equal(loadLiveActionPins({extraPoisData:[pin],placesData:emptyPlaces,detailsData:{}}).length,0,id);
   const matcher=createLiveActionMatcher({pins:[{...pin,wzVerified:true,model:parseInt(row.model64.slice(-8),16)}]});
   for(const action of ['saved_container','object_looted','object_already_looted']){
    const input={action,x:pin.wx,y:pin.wy,z:pin.wz??row.xyz[2],subcats:[pin.subcat],model:parseInt(row.model64.slice(-8),16),siteId:id,fromSaveParser:true};
    assert.equal(matcher.matchLiveActionPickup(input),null,id+':'+action);
    assert.notEqual(production.matchLiveActionPickup(input)?.id,id,id+':'+action);
   }
  }
 }
});

test('Airport phone source duplicate coalesces only the exact descriptor; canonical existing proof and identity unchanged',()=>{
 const id='yellow-loot-box-1144',source=extra.find(p=>p.id===id),{targetId,xyz}=sourceDuplicates[id];
 const proof=require('../reviewed_phone_positions.json').rows.find(r=>r.id===targetId);
 assert(proof&&proof.guid);assert.deepEqual(proof.anchor,xyz);
 assert.equal(canonical(id),id);assert.equal(canonical(targetId),targetId); // not a stored-progress alias
 assert.equal(reviewedSourceDuplicate(source,coordinates),targetId);
 for(const changed of [{name:'Different'}, {desc:'Different'}, {subcat:'hidden-packages'}, {wx:source.wx+1}, {wy:source.wy+1}]){
  assert.equal(reviewedSourceDuplicate({...source,...changed},coordinates),undefined);
 }
 assert.equal(reviewedSourceDuplicate(source,{...coordinates,additional:{...coordinates.additional,[targetId]:[xyz[0],xyz[1],xyz[2]+2]}}),undefined);
 const stale={...source,name:'Different'};assert(mapExtras([stale]).some(p=>p.id===id));
 const mapped=mapExtras(extra);assert.equal(mapped.filter(p=>p.id===targetId).length,1);assert(!mapped.some(p=>p.id===id));assert.deepEqual(coords(mapped.find(p=>p.id===targetId)),proof.xyz);
 const merged=mapped.find(p=>p.id===targetId);assert.equal(merged.name,source.name);assert.equal(merged.desc,source.desc);assert.equal(merged.screenshotUrl,source.screenshotUrl);
 assert.equal(full.filter(p=>p.id===targetId).length,1);assert(!full.some(p=>p.id===id));assert.deepEqual(coords(full.find(p=>p.id===targetId)),proof.xyz);
 assert.equal(mapExtras(mapped).filter(p=>p.id===targetId).length,1);
 const prior=loadLiveActionPins({extraPoisData:mapExtras(extra.filter(p=>p.id!==id))});
 const p=prior.find(p=>p.id===targetId),q=live.find(p=>p.id===targetId);assert(p&&q);assert.deepEqual(coords(p),proof.anchor);assert.deepEqual(coords(q),proof.xyz);assert.deepEqual({...p,name:q.name,wx:q.wx,wy:q.wy,wz:q.wz},q);
 assert(!live.some(p=>p.id===id));assert.equal(loadLiveActionPins({extraPoisData:[source],placesData:emptyPlaces,detailsData:{}}).length,0);
 const realOld=createLiveActionMatcher({pins:prior}),realNew=createLiveActionMatcher({pins:live});
 for(const action of ['saved_container','object_looted','object_already_looted']) for(const model of [0,0xc0323ac3,0x0c0407bd]){
  const input={action,x:xyz[0],y:xyz[1],z:xyz[2],subcats:['yellow-loot-boxes'],model,siteId:targetId,fromSaveParser:true};
  assert.equal(realOld.matchLiveActionPickup(input),null,action+':'+model);
  assert.equal(realNew.matchLiveActionPickup({...input,x:proof.xyz[0],y:proof.xyz[1],z:proof.xyz[2]}),null,action+':'+model);
 }
});


test('new Big Pine and Kalaga source duplicate cards keep native scene identities and no progress alias',()=>{
 const mapped=mapExtras(extra);
 for(const id of ['easter-egg-325','easter-egg-326']){
  const row=sourceDuplicates[id],source=extra.find(p=>p.id===id);assert(source);
  assert.equal(canonical(id),id);assert.equal(canonical(row.targetId),row.targetId);
  assert.equal(reviewedSourceDuplicate(source,coordinates),row.targetId);
  assert.equal(reviewedSourceDuplicate(source,{...coordinates,extraEggs:{...coordinates.extraEggs,[row.targetId]:[row.xyz[0],row.xyz[1],row.xyz[2]+2]}}),undefined);
  for(const change of [{name:'Different'},{desc:'Other'},{subcat:'yellow-loot-boxes'},{wx:source.wx+1},{wy:source.wy+1}])assert.equal(reviewedSourceDuplicate({...source,...change},coordinates),undefined);
  assert.equal(mapped.filter(p=>p.id===row.targetId).length,1);assert(!mapped.some(p=>p.id===id));
  const merged=mapped.find(p=>p.id===row.targetId);assert.deepEqual(coords(merged),row.xyz);assert.equal(merged.name,source.name);assert.equal(merged.desc,source.desc);assert.equal(merged.screenshotUrl,source.screenshotUrl);
  assert.equal(full.filter(p=>p.id===row.targetId).length,1);assert(!full.some(p=>p.id===id));assert.deepEqual(coords(full.find(p=>p.id===row.targetId)),row.xyz);
  assert(!live.some(p=>p.id===id||p.id===row.targetId));assert.equal(mapExtras(mapped).filter(p=>p.id===row.targetId).length,1);
  assert(mapExtras([{...source,name:'Different'}]).some(p=>p.id===id));
 }
});


test('four authored scene anchors are served as exact manual-only GPS with adjacent collectible identity intact',async()=>{
 const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
 const dgram=require('node:dgram'),{once}=require('node:events'),{createServer}=require('../index');
 const ids=['easter-egg-045','easter-egg-049','easter-egg-095','easter-egg-262'];
 const neighbours={'easter-egg-049':['1rzhkv6','92aeb6c1'],'easter-egg-095':['1ooslad','85b6e219'],'easter-egg-262':['clothing-pickups-043','b251a511']};
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-reviewed-scene-')),sock=dgram.createSocket('udp4');
 const srv=createServer({host:'127.0.0.1',rootDir:dir,saveDirs:[],httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,enableSaveWatcher:false,enableAutoPluginSync:false,configPath:path.join(dir,'config.json'),calibrationPath:path.join(dir,'calibration.json')});
 try{
  const info=await srv.start(),base='http://127.0.0.1:'+info.httpPort;
  const get=async p=>{const r=await fetch(base+p);assert.ok(r.ok);return r.json();};
  const post=async(p,data)=>{const r=await fetch(base+p,{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(data)});assert.equal(r.status,200);};
  await get('/api/data/extended');
  const actual=async()=>new Map((await get('/api/overlay/pins?full=1')).pins.map(p=>[p.id,p]));
  for(const id of ids){
   const row=positions[id],pin=(await actual()).get(id);
   assert.equal(pin.c,'easter-eggs');assert.deepEqual([pin.wx,pin.wy,pin.wz,pin.gpsZ],[...row.xyz,row.xyz[2]]);assert.equal(pin.gameHash,'');assert.equal(pin.f,0);
   const [x,y,z]=row.xyz;
   for(const action of ['visit','object_looted','object_already_looted']){
    const rx=once(srv.udpSocket,'message');
    sock.send(JSON.stringify({type:'live_action_pickup',action,x,y,z,model:parseInt(row.model64.slice(-8),16),subcats:['easter-eggs','hidden-packages','clothing-pickups']}),info.udpPort,'127.0.0.1');await rx;
   }
   assert.equal((await actual()).get(id).f,0);assert.ok(!(await get('/api/progress')).items.some(p=>p.pinId===id));
   await post('/api/overlay/pin-toggle',{id,found:true});assert.equal((await actual()).get(id).f,1);
   if(neighbours[id]){
    const [uid,hash]=neighbours[id],n=(await actual()).get(uid);assert.ok(n,uid);assert.equal(n.gameHash,hash);assert.equal(n.f,0);
   }
   await post('/api/overlay/pin-toggle',{id,found:false});assert.equal((await actual()).get(id).f,0);
  }
 }finally{try{sock.close();}catch{}await srv.stop();assert.equal(path.dirname(dir),os.tmpdir());assert.match(path.basename(dir),/^lgt-reviewed-scene-[a-zA-Z0-9]+$/);fs.rmSync(dir,{recursive:true,force:true});}
});
