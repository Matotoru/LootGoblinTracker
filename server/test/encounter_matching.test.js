'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {match} = require('../../scripts/match-encounters');
const {preciseExtra} = require('../place_positions');

test('An encounter needs a matching type, unique geometry on both maps and a precise site', () => {
  const marker = {x:101,y:200,z:5,key:'encounter_test'};
  const pin = {id:'a',subcat:'encounters',name:'Bank Robbery',wx:100,wy:200,replacesPlaces:true};
  const data = {links:{},places:{encounters:{b:[101,200,5]}}};
  const run = (pins=[pin],markers=[marker]) => match([{key:'random_encounter_bank_getaway',markers}],pins,data);
  assert.deepEqual(run().a.link,['encounters','b',100,200]);
  assert.deepEqual(run([{...pin,name:'Bear Attack'}]),{});
  assert.deepEqual(run([{...pin,wx:80}]),{});
  assert.deepEqual(run([pin,{...pin,id:'c',wx:122}]),{});
  assert.deepEqual(run([pin],[marker,{...marker,x:120}]),{});
  assert.deepEqual(run([pin],[{...marker,z:10}]),{});
  data.links.c=['encounters','b',0,0];
  assert.deepEqual(run(),{});
});

test('A renamed event at a reused location does not inherit a previous correction', () => {
  const pin = {id:'random-event-158',subcat:'encounters',replacesPlaces:true,
    wx:0,wy:0,name:'Influencing Gone Fatal'};
  const link = require('../place_precision.json').links[pin.id];
  [pin.wx,pin.wy] = link.slice(2,4);
  assert.notEqual(preciseExtra(pin),pin);
  const missing = {...pin,name:undefined};
  assert.equal(preciseExtra(missing),missing);
  const changed = {...pin,name:'Different event'};
  assert.equal(preciseExtra(changed),changed);
});

test('Native-only sites require a reviewed name, category and original location',()=>{
  const data=require('../place_precision.json');
  const ids=new Set(Object.keys(data.nativeEncounters));
  assert.ok(ids.size>0);
  for(const [id,[category,target,x,y,name]] of Object.entries(data.links)){
    if (!ids.has(target)) continue;
    const pin={id,subcat:category,wx:x,wy:y,name,replacesPlaces:true};
    const out=preciseExtra(pin);
    assert.deepEqual([out.wx,out.wy,out.wz],data.nativeEncounters[target]);
    for (const change of [{name:'Different'},{wx:x+2},{subcat:'cafes'},{replacesPlaces:false}]) {
      const wrong={...pin,...change};
      assert.equal(preciseExtra(wrong),wrong);
    }
    ids.delete(target);
  }
  assert.equal(ids.size,0);
});


test('Taser Arrest links require police-car narrative and preserve manual-only progress',()=>{
  const data=require('../place_precision.json');
  const extras=require('../../vendor/gta6-weapons-data/extra_pois.json');
  const places=require('../../vendor/save-garage/ui/map/places.json').pts.encounters;
  const rows=[
    ['random-event-106','19ll20d',{key:'encounter_e47d26e3',x:-4369.88232421875,y:-7174.57470703125,z:2.721705913543701}],
    ['random-event-869','zgsokd',{key:'encounter_df5f0113',x:-6430.42431640625,y:-6337.216796875,z:2.245774030685425}],
  ];
  const fixture={...data,links:{...data.links}};
  for(const [id] of rows) delete fixture.links[id];
  const groups=[{key:'random_encounter_police_car_drunk',markers:rows.map(r=>r[2])}];
  const source=rows.map(([id])=>extras.find(p=>p.id===id));
  const matched=match(groups,source,fixture);
  assert.equal(Object.keys(matched).length,2);
  const {loadOverlayPinsCatalog,loadLiveActionPins}=require('../live_action_matcher');
  const map=loadOverlayPinsCatalog();
  const live=loadLiveActionPins();
  for(const [id,target] of rows){
    const pin=source.find(p=>p.id===id);
    const idx=places.id.indexOf(target);
    assert.equal(places.s[idx],'Drunk on a Police Car');
    assert.match(places.h[idx],/climb onto a police car/i);
    const link=data.links[id];
    assert.deepEqual(link,[...matched[id].link,pin.name]);
    const xyz=data.places.encounters[target];
    const entry=map.filter(p=>p.id===id);
    assert.equal(entry.length,1);
    assert.deepEqual([entry[0].wx,entry[0].wy,entry[0].wz],xyz);
    assert.equal(entry[0].gh,'');
    assert.equal(map.some(p=>p.id===target),false);
    assert.equal(live.some(p=>p.id===id||p.id===target),false);
    assert.equal(preciseExtra({...pin,name:'Other event'}).wx,pin.wx);
    assert.equal(preciseExtra({...pin,wx:pin.wx+2}).wx,pin.wx+2);
  }
  assert.deepEqual(match(groups,source.map(p=>({...p,desc:'A different event'})),fixture),{});
  assert.deepEqual(match([{...groups[0],key:'random_encounter_roadside_arrest'}],source,fixture),{});
});

test('M7 initiation, named Beefslap ride and Skunk Ape effigy preserve unique location-only identity',()=>{
  const data=require('../place_precision.json');
  const extras=require('../../vendor/gta6-weapons-data/extra_pois.json');
  const places=require('../../vendor/save-garage/ui/map/places.json').pts.encounters;
  const rows=[
    ['random-event-402','169jzrs','M7 Gang Initiation','m7_initiation',{key:'encounter_25085180',x:-2828.168701171875,y:-3524.870361328125,z:5.738684177398682}],
    ['random-event-715','ra1fak','Broken-Down Car','broken_down_car',{key:'encounter_55a3dedb',x:-1486.3331298828125,y:5373.02783203125,z:27.9334659576416}],
    ['random-event-1186','7wl4ew','Skunk Ape Traces','skunk_ape_traces',{key:'encounter_2b30fa7f',x:-4650.6142578125,y:-3567.891357421875,z:3.6806728839874268}],
  ];
  const fixture={...data,links:{...data.links}};
  for(const [id] of rows) delete fixture.links[id];
  const groups=rows.map(r=>({key:`random_encounter_${r[3]}`,markers:[r[4]]}));
  const source=rows.map(([id])=>extras.find(p=>p.id===id));
  const matched=match(groups,source,fixture);
  assert.equal(Object.keys(matched).length,3);
  const {loadOverlayPinsCatalog,loadLiveActionPins}=require('../live_action_matcher');
  const map=loadOverlayPinsCatalog(),live=loadLiveActionPins();
  for(const [id,target,title] of rows){
    const pin=source.find(p=>p.id===id),idx=places.id.indexOf(target);
    assert.equal(places.s[idx],title);
    assert.deepEqual(data.links[id],[...matched[id].link,pin.name]);
    const out=map.filter(p=>p.id===id);
    assert.equal(out.length,1);
    assert.deepEqual([out[0].wx,out[0].wy,out[0].wz],data.places.encounters[target]);
    assert.equal(out[0].gh,'');
    assert.equal(map.some(p=>p.id===target),false);
    assert.equal(live.some(p=>p.id===id||p.id===target),false);
    const changed={...pin,name:'Other event'};
    assert.equal(preciseExtra(changed),changed);
  }
  assert.deepEqual(match(groups,source.map(p=>({...p,desc:'A different event'})),fixture),{});
  assert.deepEqual(match(groups.map(g=>({...g,key:'random_encounter_banana_robbery'})),source,fixture),{});
});
