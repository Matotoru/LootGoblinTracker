'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {precisePlaces,preciseExtra} = require('../place_positions');
const precision = require('../place_precision.json');
const {mapExtras,loadOverlayPinsCatalog,createLiveActionMatcher} = require('../live_action_matcher');

test('Little Cuba cash and bedroom box remain separate across refreshes and save recovery',()=>{
  const crate = {id:'yellow-loot-box-859',subcat:'yellow-loot-boxes',wx:-1262,wy:20};
  const cash = {id:'hidden-package-451',subcat:'hidden-packages',wx:-1260,wy:30,screenshotUrl:'photo',desc:'bathroom'};
  const expected = [[crate.id,-1255.5,14.2,2.3],[cash.id,-1262.2042,16.8273,2.5292]];
  const rows = mapExtras([cash,crate]);
  const matcher = createLiveActionMatcher();
  for (const list of [rows,mapExtras(rows),mapExtras([crate]),loadOverlayPinsCatalog(),matcher.getPins()]) {
    for (const [id,x,y,z] of expected) {
      const matches=list.filter(p=>p.id===id);
      assert.equal(matches.length,1);
      const [pin]=matches;
      assert.deepEqual([pin.wx,pin.wy,pin.wz],[x,y,z]);
    }
  }
  assert.equal(rows.find(p=>p.id===cash.id).screenshotUrl,'photo');
  assert.equal(rows.find(p=>p.id===cash.id).desc,'bathroom');
  for(const action of ['object_looted','object_already_looted','saved_container']) {
    assert.equal(matcher.matchLiveActionPickup({action,x:-1255.5,y:14.2,z:2.3,
      ...(action==='saved_container'?{}:{model:0x5b973470}),subcats:[crate.subcat,cash.subcat]})?.id,crate.id);
  }
  assert.equal(matcher.getPins().find(p=>p.id===cash.id).wzVerified,false);
  for(const original of [cash,crate]) {
    const moved={...original,wx:100};
    assert.deepEqual(mapExtras([moved]).find(p=>p.id===moved.id),moved);
  }
});

test('place IDs retain attribution and precision without modifying source arrays',()=>{
  const raw=require('../../vendor/save-garage/ui/map/places.json');
  const before=JSON.stringify(raw);
  const updated=precisePlaces(raw);
  assert.equal(JSON.stringify(raw),before);
  assert.deepEqual(precisePlaces(updated),updated);
  for(const [cat,items] of Object.entries(precision.places)){
    const bucket=updated.pts[cat];
    for(const [id,xyz] of Object.entries(items)){
      const i=bucket.id.indexOf(id);
      assert.ok(i>=0 && xyz.length===3 && xyz.every(Number.isFinite));
      assert.deepEqual(bucket.p.slice(3*i,3*i+3),xyz);
    }
  }
  const drift={pts:{cards:{id:['1s7wnee'],p:[0,0,0]}}};
  assert.deepEqual(precisePlaces(drift),drift);
});

test('each cross-source link is unique, scoped to its category and original position',()=>{
  const seen=new Set();
  for(const [id,[subcat,target,wx,wy,name]] of Object.entries(precision.links)){
    assert.ok(!seen.has(target));
    seen.add(target);
    const pin={id,subcat,wx,wy,name,replacesPlaces:true,desc:'details',screenshotUrl:'picture'};
    const nativeSite=precision.nativeEncounters?.[target];
    if (nativeSite) {
      assert.equal(subcat,'encounters');
      assert.match(target,/^encounter_[0-9a-f]{8}$/);
      assert.equal(precision.places.encounters[target],undefined);
      assert.equal(nativeSite.length,3);
      assert.ok(nativeSite.every(Number.isFinite));
    }
    const [x,y,z]=nativeSite || precision.places[subcat][target];
    assert.ok(Math.hypot(x-wx,y-wy)<16.01);
    const fixed=preciseExtra(pin);
    assert.deepEqual(fixed,{...pin,wx:x,wy:y,wz:z});
    assert.deepEqual(preciseExtra(fixed),fixed);
    for(const changed of [{subcat:'other'},{wx:wx+1},{replacesPlaces:false}]){
      const other={...pin,...changed};
      assert.equal(preciseExtra(other),other);
    }
  }
});

test('Weapon corrections require both the kit ID and original location',()=>{
  const locations=require('../../dashboard/weapon_locations');
  const positions=require('../../dashboard/weapon_positions');
  const used=new Set();
  for (const [id,[key,hash,x,y,wx,wy,wz]] of Object.entries(positions)) {
    assert.ok(!used.has(key),key);
    used.add(key);
    assert.ok(Math.hypot(wx-x,wy-y)<=30 && Number.isFinite(wz),key);
    const resolve=(kitHash,px)=>locations([{id,kitHash,isUnique:true,wx:px,wy:y}],
      [{id:kitHash}],{},s=>s)[0].locations[0];
    const hit=resolve(hash,x);
    assert.deepEqual([hit.wx,hit.wy,hit.wz],[wx,wy,wz]);
    assert.equal(resolve('different',x).wx,x);
    assert.equal(resolve(hash,x+1).wx,x+1);
  }
  assert.equal(used.size,102);
});

test('Secondary weapon spawns share a single collection row without duplicating markers',()=>{
  const locations=require('../../dashboard/weapon_locations');
  const raw=require('../../vendor/gta6-weapons-data/unique_weapons.json');
  const details=require('../collection_details.json').weapons.items;
  const rows=locations(raw,[{id:'50b817d4'},{id:'a9d4522f'}],details,h=>h);
  assert.deepEqual(rows.map(row=>row.locations.length),[3,2]);
  const all=rows.flatMap(row=>row.locations);
  assert.equal(new Set(all.map(p=>p.id)).size,5);
  assert.equal(all.find(p=>p.id==='unique-io-qaercnm7').wx,-4682.212);
  assert.equal(all.find(p=>p.id==='unique-weapon-097').wy,797.032);
});

test('Bottles, Millport watch and Reynolds part use reviewed sources, never index order',()=>{
  const pins=new Map(loadOverlayPinsCatalog().map(p=>[p.id,p]));
  const live=new Map(createLiveActionMatcher().getPins().map(p=>[p.id,p]));
  for(const [id,x,y,z] of [
    ['message-bottle-001',-3739.716,-5873.161,1.201],
    ['message-bottle-002',-3141.052,-5948.25,0.418],
    ['message-bottle-003',-2869.355,-5641.655,2.234],
    ['message-bottle-004',-2839.948,-5462.921,0.263],
    ['message-bottle-005',-2547.746,-5092.007,0.623],
    ['message-bottle-006',-1976.985,-4652.972,1.929],
    ['har1no',-946.433,7149.676,16.504],
    ['wyman-car-013',-7754.923,3185.635,1.188]
  ]) {
    const p=pins.get(id);
    assert.deepEqual([p.wx,p.wy,p.gpsZ],[x,y,z]);
    if(id.startsWith('message-bottle-')) {
      assert.deepEqual([live.get(id).wx,live.get(id).wy],[x,y]);
      const changed={id,subcat:'bottles',wx:5,wy:10};
      assert.equal(preciseExtra(changed),changed);
    }
  }
  const drift={pts:{watches:{p:[-918,7116,10],id:['har1no']}}};
  assert.deepEqual(precisePlaces(drift),drift);
});

test('removed image URLs use archived screenshots only for the original location',()=>{
  for (const [id,wx,wy] of [['treasure-062',869,5475],['meteorite-311',845,5512]]) {
    const url='https://raw.githubusercontent.com/fbritoferreira/gta6/main/public/screenshots/gta6-'+id+'.webp';
    const pin={id,wx,wy,screenshotUrl:url};
    const updated=preciseExtra(pin);
    assert.match(updated.screenshotUrl,/gta6\/[a-f0-9]{40}\/public/);
    assert.deepEqual(preciseExtra(updated),updated);
    assert.equal(preciseExtra({...pin,wx:wx+5}).screenshotUrl,url);
    assert.equal(preciseExtra({...pin,screenshotUrl:'new'}).screenshotUrl,'new');
  }
});
