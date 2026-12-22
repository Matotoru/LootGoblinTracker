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
