'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {parseFeed, scoopId, updateCoordinates, coordinates} = require('../coordinate_feed');
const {mapExtras, createLiveActionMatcher} = require('../live_action_matcher');
const seed = require('../map_coordinates.json');

test('every bundled placement matches one pin and stays on its own category', () => {
  const matcher = createLiveActionMatcher();
  for (const [type,table] of [['yellow-loot-boxes',seed.boxes],['scoops',seed.scoops]]) {
    for (const [id,[key,x,y]] of Object.entries(table)) {
      if (type==='scoops') assert.equal(scoopId(key), id);
      assert.equal(matcher.matchLiveActionPickup({x,y,action:'saved_container',subcats:[type]})?.id,id);
    }
  }
  for(const [id,[x,y]] of Object.entries(seed.additional)) {
    assert.equal(matcher.matchLiveActionPickup({x,y,action:'saved_container',subcats:['yellow-loot-boxes']})?.id,id);
  }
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
