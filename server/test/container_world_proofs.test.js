'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const dgram=require('node:dgram'),{once}=require('node:events');
const {configs,validateDescriptor,bindContainerWorldRows}=require('../container_world_proofs');
const {createLiveActionMatcher,loadOverlayPinsCatalog,mapExtras,loadLiveActionPins}=require('../live_action_matcher');
const {coordinates,updateCoordinates}=require('../coordinate_feed');
const {pendingLocations}=require('../location_report');
const rawExtras=require('../../vendor/gta6-weapons-data/extra_pois.json');
const descriptors=Object.values(configs).map(c=>c.descriptor);

test('all 1248 authored container GUID placements preserve existing IDs, model, XYZ and strict floor checks',()=>{
  const matcher=createLiveActionMatcher(),pins=matcher.getPins(),byId=new Map(pins.map(p=>[p.id,p]));
  const overlay=loadOverlayPinsCatalog(),byOverlay=new Map(overlay.map(p=>[p.id,p]));
  const pending=new Set(pendingLocations(overlay).map(p=>p.id));
  const bound=bindContainerWorldRows({pins,rawExtras,coordinateSource:coordinates});
  assert.equal(bound.size,1248);
  assert.equal(pins.filter(p=>p.subcat==='yellow-loot-boxes').length,1645);
  assert.equal(pins.filter(p=>p.subcat==='scoops').length,443);
  assert.equal(pins.filter(p=>p.subcat==='yellow-loot-boxes'&&p.wzVerified).length,1172);
  assert.equal(pins.filter(p=>p.subcat==='scoops'&&p.wzVerified).length,160);
  for(const d of descriptors){
    assert.equal(validateDescriptor(d),d);
    for(const row of d.rows){
      const p=byId.get(row.id),o=byOverlay.get(row.id),[x,y,z]=row.xyz;
      assert.ok(p&&o&&p.wzVerified&&!p.requiresSiteId,row.id);
      assert.equal(p.model,d.model32,row.id);
      assert.deepEqual([p.wx,p.wy,p.wz],row.xyz,row.id);
      assert.deepEqual([o.wx,o.wy,o.wz,o.gpsZ],[x,y,z,z],row.id);
      assert.ok(!pending.has(row.id),row.id);
      const event={subcats:[d.category],model:d.model32,x,y,z,radius:4};
      for(const action of ['object_already_looted','object_looted','saved_container']){
        const positive={...event,action,...(action==='saved_container'?{model:0,fromSaveParser:true}:{})};
        assert.equal(matcher.matchLiveActionPickup(positive)?.id,row.id,row.id+' '+action);
        assert.equal(matcher.matchLiveActionPickup({...positive,z:z+4}),null,row.id+' wrong floor '+action);
      }
      assert.equal(matcher.matchLiveActionPickup({...event,action:'category_counter'}),null,row.id);
      assert.equal(matcher.matchLiveActionPickup({...event,action:'visit'}),null,row.id);
      assert.equal(matcher.matchLiveActionPickup({...event,action:'object_already_looted',model:0}),null,row.id);
      assert.equal(matcher.matchLiveActionPickup({...event,action:'object_already_looted',z:undefined}),null,row.id);
      assert.equal(matcher.matchLiveActionPickup({...event,action:'object_already_looted',not_looted:[[x,y,z]]}),null,row.id);
    }
  }
});

test('reviewed container descriptors reject duplicate or corrupt GUID, key, model, coordinate and source identity',()=>{
  for(const d of descriptors){
    for(const mutate of [
      x=>x.rows[1].id=x.rows[0].id,
      x=>x.rows[1].guid=x.rows[0].guid,
      x=>x.rows[1].sourceKey=x.rows[0].sourceKey,
      x=>x.rows[0].guid='0000000000000000',
      x=>x.rows[0].sourceKey=x.rows[0].sourceKey.replace(/.$/,'z'),
      x=>x.rows[0].guid='0123456789abcdef',
      x=>x.rows[0].xyz[2]+=0.5,
      x=>x.model32=1,
      x=>x.model64='0000000000000000',
      x=>x.rows[0].anchor[0]+=0.001,
      x=>x.rows.pop(),
    ]){
      const copy=structuredClone(d);mutate(copy);
      assert.throws(()=>validateDescriptor(copy));
      assert.equal(bindContainerWorldRows({pins:[],rawExtras,coordinateSource:coordinates,descriptors:[copy]}).size,0);
    }
  }
  const pins=createLiveActionMatcher().getPins(), d=configs['yellow-loot-boxes'].descriptor;
  const legacy=d.rows.find(r=>r.origin==='current-legacy-key'), direct=d.rows.find(r=>r.origin==='native-key');
  const scoop=configs.scoops.descriptor.rows[0];
  const check=(id,{source=coordinates,raw=rawExtras,live=pins}={})=>
    bindContainerWorldRows({pins:live,rawExtras:raw,coordinateSource:source}).has(id);
  const old=structuredClone(coordinates);
  old.boxes[legacy.id][0]='yellow_box_deadbeef';
  assert.equal(check(legacy.id,{source:old}),false);
  assert.equal(check(direct.id,{source:old}),true);
  const source=structuredClone(coordinates);
  source.additional[direct.id][2]+=3;
  assert.equal(check(direct.id,{source}),false);
  assert.equal(check(legacy.id,{source}),true);
  const mutatedRaw=rawExtras.map(p=>p.id===legacy.id?{...p,wz:undefined}:p);
  assert.equal(check(legacy.id,{raw:mutatedRaw}),false);
  assert.equal(check(direct.id,{raw:mutatedRaw}),true);
  assert.equal(check(legacy.id,{raw:[...rawExtras,rawExtras.find(p=>p.id===legacy.id)]}),false);
  assert.equal(check(direct.id,{live:[...pins,pins.find(p=>p.id===direct.id)]}),false);
  const titleDrift=pins.map(p=>p.id===scoop.id?{...p,name:'different source'}:p);
  assert.equal(check(scoop.id,{live:titleDrift}),false);
  const duplicateSource=structuredClone(coordinates);
  duplicateSource.boxes['test-alias']=[direct.sourceKey,...direct.anchor];
  const linked=[...pins,{...pins.find(p=>p.id===direct.id),id:'test-alias'}];
  assert.equal(check(direct.id,{source:duplicateSource,live:linked}),false);
  const changedScoop=structuredClone(coordinates);
  changedScoop.scoops[scoop.id][3]+=3;
  assert.equal(check(scoop.id,{source:changedScoop}),false);
  assert.equal(check(legacy.id,{source:changedScoop}),true);
});

test('a validated normalized row retains exact geometry through catalog and matcher refresh, without trusting arbitrary copies',()=>{
  const legacy=configs['yellow-loot-boxes'].descriptor.rows.find(r=>r.id==='yellow-loot-box-149');
  const once=mapExtras(rawExtras), twice=mapExtras(once);
  const a=once.find(p=>p.id===legacy.id),b=twice.find(p=>p.id===legacy.id);
  assert.deepEqual(a,b);
  assert.deepEqual([b.wx,b.wy,b.wz],legacy.xyz);
  const pins=loadLiveActionPins({extraPoisData:twice});
  assert.equal(pins.find(p=>p.id===legacy.id).wzVerified,true);
  const check=(raw,source=coordinates)=>bindContainerWorldRows({pins,rawExtras:raw,coordinateSource:source}).has(legacy.id);
  assert.equal(check(twice),true);
  // A raw upstream row that impersonates the normalized title and XYZ must
  // not acquire proof from the normalized-only branch.
  assert.equal(check(twice.map(p=>p===b?{...p}:p)),false);
  const shifted=structuredClone(coordinates);
  shifted.boxes[legacy.id][3]+=0.01;
  assert.equal(check(twice,shifted),false);
  const previous=b.wz;
  b.wz+=0.01;
  assert.equal(check(twice),false);
  b.wz=previous;
  const previousTitle=b.name;
  b.name='reused upstream identity';
  assert.equal(check(twice),false);
  b.name=previousTitle;
  assert.equal(check(twice),true);
});
test('a later feed refresh with changed coordinates disables proof for those rows without changing IDs',async()=>{
  const stored=structuredClone(coordinates);
  // Build deterministic feed-shaped data from the pinned coordinates, not
  // the optional local network cache (which a clean release never includes).
  const markers=(rows)=>[{markers:rows.map(([key,x,y,z])=>({key,x,y,z}))}];
  const groups={
    'yellow-loot-boxes':markers([...Object.values(stored.boxes),...Object.entries(stored.additional).map(([k,v])=>[k,...v])]),
    'scoop-containers':markers(Object.values(stored.scoops)),
    'easter-eggs':markers([...Object.values(stored.eggs),...Object.entries(stored.extraEggs).map(([k,v])=>[k,...v])]),
  };
  const d=configs['yellow-loot-boxes'].descriptor;
  const changed=[d.rows.find(r=>r.origin==='native-key'),d.rows.find(r=>r.origin==='current-legacy-key'),configs.scoops.descriptor.rows[0]];
  for(const row of changed){
    const type=row.origin==='scoop-fnv-key'?'scoop-containers':'yellow-loot-boxes';
    const marker=groups[type].flatMap(g=>g.markers).find(m=>m.key===row.sourceKey);
    assert.ok(marker);marker.z+=0.25;
  }
  let writes=0;
  try {
    assert.equal(await updateCoordinates(()=>writes++,async url=>{
      const key=url.split('native-').pop().split('.')[0];
      return new Response(JSON.stringify(groups[key]));
    }),true);
    assert.equal(writes,1);
    const pins=new Map(createLiveActionMatcher().getPins().map(p=>[p.id,p]));
    for(const row of changed){
      const p=pins.get(row.id);
      assert.ok(p,row.id);
      assert.equal(p.wzVerified,false,row.id);
    }
    const unaffected=d.rows.find(r=>!changed.some(x=>x.id===r.id));
    assert.equal(pins.get(unaffected.id).wzVerified,true);
  } finally { Object.assign(coordinates,stored); }
});

test('actual Full UDP/HTTP visit never grants new exact container; manual override wins genuine positive',async()=>{
  const {createServer}=require('../index');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-reviewed-container-'));
  const srv=createServer({host:'127.0.0.1',rootDir:dir,saveDirs:[],httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,
    enableSaveWatcher:false,enableAutoPluginSync:false,configPath:path.join(dir,'config.json'),calibrationPath:path.join(dir,'calibration.json')});
  const sock=dgram.createSocket('udp4');
  try {
    const info=await srv.start(),base='http://127.0.0.1:'+info.httpPort;
    const get=async p=>{const r=await fetch(base+p);assert.ok(r.ok);return r.json();};
    const post=async data=>{const r=await fetch(base+'/api/overlay/pin-toggle',{method:'POST',
      headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(data)});assert.equal(r.status,200);};
    const send=async body=>{
      const received=once(srv.udpSocket,'message');
      sock.send(JSON.stringify(body),info.udpPort,'127.0.0.1');
      await received;
    };
    await get('/api/data/extended');
    for(const d of descriptors){
      const row=d.rows[0],[x,y,z]=row.xyz;
      const pin=async()=>(await get('/api/overlay/pins?full=1')).pins.find(p=>p.id===row.id);
      assert.equal((await pin()).f,0);
      await send({type:'telemetry',x,y,z,ts:Date.now(),map_open:false});
      assert.equal((await pin()).f,0);
      const visit={type:'live_action_pickup',action:'visit',x,y,z,subcats:[d.category],model:d.model32};
      await send(visit);
      assert.equal((await pin()).f,0);
      await post({id:row.id,found:true});
      assert.equal((await pin()).f,1);
      await post({id:row.id,found:false});
      const event={type:'live_action_pickup',action:'object_already_looted',x,y,z,subcats:[d.category],model:d.model32};
      await send({...event,z:z+4});
      assert.ok(!(await get('/api/progress')).items.some(p=>p.pinId===row.id));
      await send(event);
      assert.ok((await get('/api/progress')).items.some(p=>p.pinId===row.id&&p.collected));
      assert.equal((await pin()).f,0,'explicit manual false remains a veto');
    }
  } finally {
    try{sock.close();}catch{}
    await srv.stop();
    assert.equal(path.dirname(dir),os.tmpdir());assert.match(path.basename(dir),/^lgt-reviewed-container-[a-zA-Z0-9]+$/);
    fs.rmSync(dir,{recursive:true,force:true});
  }
});


test('Bundled coordinate seed preserves three reviewed rounding-boundary identities without a feed cache',()=>{
  const seed=require('../map_coordinates.json');
  for(const [table,descriptor,ids] of [
    ['scoops',require('../reviewed_scoop_world_links.json'),['935xre','bocq6u']],
    ['boxes',require('../reviewed_yellow_world_links.json'),['yellow-loot-box-523']],
  ])for(const id of ids){
    const row=descriptor.rows.find(r=>r.id===id);
    assert.deepEqual(seed[table][id],[row.sourceKey,...row.anchor]);
  }
});
