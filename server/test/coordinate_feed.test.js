'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {parseFeed, scoopId, updateCoordinates, coordinates} = require('../coordinate_feed');
const {mapExtras, createLiveActionMatcher} = require('../live_action_matcher');
const seed = require('../map_coordinates.json');

test('every bundled placement stays on its own category; only ordinary containers accept the generic saved model', () => {
  const matcher = createLiveActionMatcher();
  const pins=new Map(matcher.getPins().map(p=>[p.id,p]));
  const reserved=new Map(require('../reviewed_phone_positions.json').rows.map(p=>[p.id,p]));
  const checked=new Set();
  assert.equal(reserved.size,149);
  const check=(id,key,x,y,z,type)=>{
    const hit=matcher.matchLiveActionPickup({x,y,z,action:'saved_container',subcats:[type]});
    if(type==='yellow-loot-boxes'&&reserved.has(id)){
      const row=reserved.get(id),pin=pins.get(id);
      assert.equal(key,row.key,id);
      assert.deepEqual([x,y,z],row.anchor,id);
      assert.equal(pin?.subcat,type,id);
      assert.deepEqual([pin.wx,pin.wy,pin.wz],row.xyz||row.anchor,id);
      assert.equal(hit,null,id);
      assert.ok(!checked.has(id),id);checked.add(id);
    }else assert.equal(hit?.id,id,id);
  };
  for (const [type,table] of [['yellow-loot-boxes',seed.boxes],['scoops',seed.scoops]]) {
    for (const [id,[key,x,y,z]] of Object.entries(table)) {
      if (type==='scoops') assert.equal(scoopId(key), id);
      check(id,key,x,y,z,type);
    }
  }
  for(const [id,[x,y,z]] of Object.entries(seed.additional)) {
    check(id,id,x,y,z,'yellow-loot-boxes');
  }
  assert.deepEqual(checked,new Set(reserved.keys()));
});

test('nearby boxes keep the correct screenshot and stable ID', () => {
  const id='yellow_box_bd465995';
  const [wx,wy] = seed.additional[id];
  const pin = {id:'upstream',name:'New label',subcat:'yellow-loot-boxes',wx,wy,screenshotUrl:'photo'};
  const other = {...pin,id:'another',wx:wx+30,wy:wy+20,screenshotUrl:'second'};
  for (const rows of [[pin,other],[other,pin]]) {
    const matches=mapExtras(rows).filter(p=>p.screenshotUrl==='photo');
    assert.deepEqual(matches.map(p=>p.id),[id]);
  }
});

test('feed rejects duplicate keys, corrupt coordinates and partial downloads before writing',async()=>{
  const marker={key:'scoop_01234567',x:1,y:2,z:3};
  for (const markers of [[marker,marker],[{...marker,x:null}],[{...marker,key:'__proto__'}]]) {
    assert.throws(()=>parseFeed('scoop-containers',[{markers}]));
  }
  const before=JSON.stringify(coordinates);
  let writes=0;
  await assert.rejects(updateCoordinates(()=>writes++,async()=>new Response('[]')),/incomplete/);
  assert.equal(writes,0);
  assert.equal(JSON.stringify(coordinates),before);
});

test('new GTAVIMap IDs generate a marker, stale drops cannot overwrite the bundle', async () => {
  const groups = {};
  for (const [name, table, extras] of [['yellow-loot-boxes',seed.boxes,seed.additional],
    ['scoop-containers',seed.scoops,{}],['easter-eggs',seed.eggs,seed.extraEggs]]) {
    const all = [...Object.values(table), ...Object.entries(extras).map(([id,pos])=>[id,...pos])];
    groups[name]=[{markers:all.map(([key,x,y,z])=>({key,x,y,z}))}];
  }
  groups['yellow-loot-boxes'][0].markers.push({key:'yellow_box_feef1010',x:12121,y:133,z:4});
  const old=structuredClone(coordinates);
  let writes=0;
  try {
    assert.equal(await updateCoordinates(()=>writes++,async url=>{
      const key=url.split('native-').pop().split('.')[0];
      return new Response(JSON.stringify(groups[key]));
    }),true);
    assert.equal(writes,1);
    const pin=mapExtras([]).find(p=>p.id==='yellow_box_feef1010');
    assert.equal(pin.wx,12121);
    assert.equal(pin.subcat,'yellow-loot-boxes');
  } finally { Object.assign(coordinates,old); }
});

test('A later feed can identify an observed Scoop without duplicating its map entry',()=>{
  const {buildCoordinates}=require('../coordinate_feed');
  const groups={};
  for(const [name,table,extra] of [['yellow-loot-boxes',seed.boxes,seed.additional],
    ['scoop-containers',seed.scoops,{}],['easter-eggs',seed.eggs,seed.extraEggs]]) {
    groups[name]=[{markers:[...Object.values(table),...Object.entries(extra).map(([id,pos])=>[id,...pos])]
      .map(([key,x,y,z])=>({key,x,y,z}))}];
  }
  const [x,y,z]=seed.observedScoops['scoop-port-center'];
  groups['scoop-containers'][0].markers.push({key:'scoop_abcdef01',x,y,z},{key:'scoop_abcdef02',x,y,z:z+3});
  const result=buildCoordinates(groups);
  assert.equal(result.scoops[scoopId('scoop_abcdef01')],undefined);
  assert.ok(result.scoops[scoopId('scoop_abcdef02')]);
  assert.deepEqual(result.observedScoops,seed.observedScoops);
});

test('World Scoop placements agree in Companion, Native and the live matcher',()=>{
  const {withScoopCoordinates,loadOverlayPinsCatalog}=require('../live_action_matcher');
  const places=require('../../vendor/save-garage/ui/map/places.json');
  const once=withScoopCoordinates(places,true);
  const scope=once.pts.scoops;
  assert.deepEqual(withScoopCoordinates(once,true).pts.scoops,scope);
  const native=loadOverlayPinsCatalog().filter(p=>p.c==='scoops');
  const live=createLiveActionMatcher().getPins().filter(p=>p.subcat==='scoops');
  for(const [id,xyz] of Object.entries(seed.observedScoops)){
    const index=scope.id.indexOf(id);
    assert.ok(index>=0);
    assert.deepEqual(scope.p.slice(index*3,index*3+3),xyz);
    for(const pins of [native,live]){
      const matches=pins.filter(p=>p.id===id);
      assert.equal(matches.length,1,id);
      const [{wx,wy,wz}]=matches;
      assert.deepEqual([wx,wy,wz],xyz,id);
    }
    assert.ok(live.find(p=>p.id===id).wzVerified);
  }
  const index=scope.id.indexOf('scoop-container-347');
  assert.match(scope.descriptions[index],/6th floor/);
  assert.match(scope.pictures[index],/scoop-container-347\.webp$/);
});
