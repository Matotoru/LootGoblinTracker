'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {mapExtras,loadOverlayPinsCatalog} = require('../live_action_matcher');
const {createManualProgress} = require('../manual_progress');
const raw = require('../../vendor/gta6-weapons-data/extra_pois.json');
const old = 'yellow-loot-box-301', other = 'yellow-loot-box-939', id = 'yellow_box_fa623263';

test('escalator and performer share a placement without losing descriptions or photos',()=>{
  const pair = raw.filter(p=>[old,other].includes(p.id));
  assert.equal(pair.length,2);
  for (const data of [pair,pair.slice().reverse(),mapExtras(pair)]) {
    const matches = mapExtras(data).filter(p=>[id,old,other].includes(p.id));
    assert.equal(matches.length,1);
    const [pin] = matches;
    assert.equal(pin.id,id);
    const proof=require('../reviewed_yellow_world_links.json').rows.find(row=>row.id===id);
    assert.equal(proof.anchor[0],-206.715);
    assert.deepEqual([pin.wx,pin.wy,pin.wz],proof.xyz);
    for(const row of pair){
      assert.ok(pin.searchNames.includes(row.name));
      assert.ok(pin.desc.includes(row.desc));
      assert.ok(pin.screenshotUrls.includes(row.screenshotUrl));
    }
    assert.equal(pin.screenshotUrls.length,2);
  }
});

test('all reviewed cards retain original metadata across two catalog refreshes',()=>{
  const {canonical}=require('../../dashboard/pin_aliases');
  const sources=raw.filter(p=>canonical(p.id)!==p.id);
  const keys=new Set(sources.map(p=>canonical(p.id)));
  assert.equal(sources.length,44);
  assert.equal(keys.size,43);
  const once=mapExtras(raw);
  const twice=mapExtras(once);
  for(const key of keys){
    const cards=twice.filter(p=>p.id===key);
    assert.equal(cards.length,1,key);
    const [pin]=cards;
    assert.deepEqual(pin,once.find(p=>p.id===key));
    for(const original of raw.filter(p=>canonical(p.id)===key)){
      assert.ok(pin.searchNames.includes(original.name),original.id);
      if(original.desc) assert.ok(pin.desc.includes(original.desc),original.id);
      if(original.screenshotUrl) assert.ok(pin.screenshotUrls.includes(original.screenshotUrl),original.id);
    }
  }
});

test('native catalog keeps distinct floors and crab encounter, merges only reviewed aliases',()=>{
  const pins = loadOverlayPinsCatalog();
  const garage=pins.find(p=>p.id==='yellow_box_b81bed3c');
  const roof=pins.find(p=>p.id==='yellow-loot-box-927');
  assert.ok(garage.wz<roof.wz-5);
  assert.ok(!pins.some(p=>p.id==='yellow-loot-box-928'));
  for(const key of ['yellow-loot-box-927','yellow_box_b81bed3c','hidden-package-128','hidden-package-018','easter-egg-054',id])
    assert.equal(pins.filter(p=>p.id===key).length,1,key);
  for(const key of ['easter-egg-081','easter-egg-036','hidden-package-091',old,other])
    assert.ok(!pins.some(p=>p.id===key),key);
});

test('old manual marks merge once per scope and a later uncheck survives restart',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'merged-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fs.writeFileSync(path.join(dir,'manual-progress.json'),JSON.stringify({
    profile:'a',gameSync:true,scopes:{'["a","one"]':{[old]:true,[id]:false},'["a","two"]':{[other]:false}}
  }));
  const db=createManualProgress(dir);
  assert.deepEqual(db.current('one'),{[id]:true});
  assert.deepEqual(db.current('two'),{[id]:false});
  assert.deepEqual(db.read('b','one',true),{});
  db.save('a','one',true,{[id]:false});
  assert.deepEqual(createManualProgress(dir).current('one'),{[id]:false});
});

test('browser progress respects a newer manual correction and leaves unrelated items alone',()=>{
  const {mergeRecords}=require('../../dashboard/pin_aliases');
  const row={itemKey:'collectibles:'+old,item_hash:old,source:'manual',collected:true,updatedAt:10};
  const corrected={...row,itemKey:'collectibles:'+id,item_hash:id,collected:false,updatedAt:11};
  const untouched={itemKey:'vehicles:1234'};
  assert.deepEqual(mergeRecords([row]),[{...row,itemKey:corrected.itemKey,item_hash:id}]);
  assert.deepEqual(mergeRecords([corrected,row,untouched]),[corrected,untouched]);
  assert.deepEqual(mergeRecords([row,corrected]),[corrected]);
});
test('two legacy pickups restore a single found pin in both API views',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'merged-live-'));
  const entry = pinId=>({pinId,subcat:'yellow-loot-boxes'});
  fs.writeFileSync(path.join(dir,'live-action-progress.json'),JSON.stringify({
    default:{[old]:entry(old),[other]:entry(other)}
  }));
  const srv=require('../index').createServer({host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,
    configPath:path.join(dir,'config.json'),saveDirs:[],enableSaveWatcher:false,enableAutoPluginSync:false});
  const info=await srv.start();
  t.after(async()=>{await srv.stop();fs.rmSync(dir,{recursive:true,force:true});});
  const api=async route=>(await fetch('http://127.0.0.1:'+info.httpPort+'/api/'+route)).json();
  assert.deepEqual((await api('progress')).items.filter(p=>p.pinId).map(p=>p.pinId),[id]);
  assert.equal((await api('overlay/pins?full=1')).pins.find(p=>p.id===id)?.f,1);
});

test('reactor and beached whale retain the original card at the precise location',()=>{
  const pins=mapExtras(raw);
  for(const [from,to] of [['easter-egg-085','native_vice_city_portal_reactor'],['hidden-package-091','easter_egg_beached_whale']]){
    const source=raw.find(p=>p.id===from);
    const pin=pins.find(p=>p.id===to);
    assert.ok(!pins.some(p=>p.id===from));
    assert.equal(pin.screenshotUrl,source.screenshotUrl);
    assert.equal(pin.desc,source.desc);
    assert.deepEqual([pin.wx,pin.wy,pin.wz],require('../map_coordinates.json').extraEggs[to]);
  }
});

test('Reviewed Open additions keep the GTAVIMap position, photo and original progress',()=>{
  const {canonical,mergeMarks}=require('../../dashboard/pin_aliases');
  const {additional}=require('../map_coordinates.json');
  const rows=[];
  for(let n=1003;n<=1078;n++) {
    const id='yellow-loot-box-'+n;
    const target=canonical(id);
    if(target===id) continue;
    const [wx,wy]=additional[target];
    rows.push({id,wx:wx+8,wy,subcat:'yellow-loot-boxes',name:'Roof',desc:id,screenshotUrl:'photo-'+id});
  }
  assert.equal(rows.length,27);
  const once=mapExtras(rows);
  const twice=mapExtras(once);
  for(const p of rows) {
    const target=canonical(p.id);
    assert.deepEqual(mergeMarks({[p.id]:true,[target]:false}),{[target]:true});
    for(const list of [once,twice]){
      const matches=list.filter(q=>q.id===target || q.id===p.id);
      assert.equal(matches.length,1);
      const [pin]=matches;
      assert.deepEqual([pin.wx,pin.wy,pin.wz],additional[target]);
      assert.equal(pin.screenshotUrl,p.screenshotUrl);
      assert.equal(pin.desc,p.desc);
    }
  }
});
