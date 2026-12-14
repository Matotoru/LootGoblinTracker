'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const {standoutRows, groupsFor} = require('../../dashboard/collection');
const points = require('../../vendor/gta6-weapons-data/extra_pois.json').filter(p => p.subcat === 'standouts');

test('only preset identities count, every matching spawn stays accessible', () => {
  const presets = [{id:'00000001',label:'One',locations:['a']}, {id:'00000001',label:'One',locations:['b','b']},
    {id:'00000002',label:'One',locations:['a','c']}];
  const pins = ['a','b','c'].map(id=>({id,catId:id==='c'?'other':'standouts',name:'One',vehicleClass:'Sports'}));
  const rows = standoutRows(presets,pins);
  assert.deepEqual(rows.map(x=>x.hash), ['00000001','00000002']);
  assert.deepEqual(rows[0].locations.map(x=>x.id), ['a','b']);
  assert.deepEqual(rows[1].locations, []);
  assert.equal(pins.length,3);
  assert.equal(rows[1].wx,undefined);
});

test('real catalog retains all matched points and keeps unmapped names out of the total', () => {
  const meta = JSON.parse(execFileSync('python',[path.resolve(__dirname,'../save_parser_bridge.py'),'--catalog-meta'],{maxBuffer:8e6}));
  const pins = points.concat(meta.standouts.map(r=>r.extraPin).filter(Boolean)).map(p=>({...p,catId:p.subcat}));
  const rows = standoutRows(meta.standouts,pins);
  const ids = rows.flatMap(x=>x.locations.map(p=>p.id));
  assert.deepEqual(rows.map(x=>x.hash).sort(),[...new Set(meta.standouts.map(x=>x.id))].sort());
  assert.equal(rows.find(x=>x.hash==='6a3806d9').locations.length,3);
  assert.equal(rows.find(x=>x.hash==='ef1d450a').locations[0].id,'standout-vehicle-208');
  assert.equal(ids.length,new Set(ids).size);
  assert.deepEqual(ids.sort(),meta.standouts.flatMap(r=>r.locations).sort());
  assert.ok(!ids.includes('standout-vehicle-091'));
  assert.equal(points.length,316);
  assert.equal(points.filter(p=>!ids.includes(p.id)).length,38);
  assert.equal(rows.find(r=>r.hash==='757c3544').sub,'Standout • Supercars');
  assert.ok(rows.every(r=>r.aliases.length && !r.sub.includes('No confirmed location')));
  assert.ok(!rows.some(r=>r.hash==='9cf77514'));
  const allKeys = rows.flatMap(r=>[r.hash,...r.aliases]);
  assert.equal(new Set(allKeys).size,allKeys.length);
  assert.ok(rows.find(r=>r.hash==='757c3544').aliases.includes('35b11e27'));
  assert.equal(rows.length,280);
  assert.equal(ids.length,291);
  assert.equal(rows.filter(x=>x.locations.length).length,271);
  const bike = rows.find(r=>r.hash==='62d89a6a');
  assert.deepEqual([bike.wx,bike.wy],[-6152,3954]);
  const cheetah = rows.find(r=>r.hash==='757c3544');
  assert.deepEqual(cheetah.details.performance,[7.7,7.1,6.6,3.9,3]);
  assert.deepEqual(cheetah.details.ratings,[283,708]);
  assert.deepEqual([cheetah.wx,cheetah.wy],[-1410,-1277]);
  assert.equal(rows.flatMap(r=>Object.keys(r.details.areas || {})).length,261);
  for (const row of rows) {
    for (const id of Object.keys(row.details.areas || {})) assert.ok(row.locations.some(p=>p.id===id));
  }
  const slugs = new Set(rows.map(r=>r.details.slug));
  assert.equal(slugs.size,280);
  assert.ok(!slugs.has('typhoon-squalo'));
  assert.ok(points.some(p=>p.name==='Shitzu Typhoon Squalo'));
  assert.equal(rows.filter(r=>r.details.performance).length,240);
  for (const {details,image} of rows) {
    if (details.performance) {
      assert.equal(details.performance.length,5);
      assert.ok(details.performance.every(v=>Number.isFinite(v) && v>=0 && v<=10));
      assert.equal(details.ratings.length,2);
    }
    const asset = 'studio/'+details.slug+'.webp';
    if (require('node:fs').existsSync(path.resolve(__dirname,'../../runtime/gallery',asset))) assert.equal(image,asset);
    else assert.ok(!image?.startsWith('studio/'));
  }
  const fallback = JSON.parse(execFileSync('python',['-c',
    'import server.save_parser_bridge as b,json; print(json.dumps(b.collection_pictures()[0]))'],
    {cwd:path.resolve(__dirname,'../..')}));
  assert.equal(rows.filter(r=>fallback[r.hash]?.startsWith('standouts/')).length,49);
  assert.ok(meta.standouts.find(x=>x.id==='6a3806d9').aliases.includes('55d2367e'));
  const groups = groupsFor({vehicles:[...rows,{isBaseVehicle:true,hash:'base'}],weapons:[],
    collectibles:[{hash:'1',sub:'Card: Team',cardSet:'Team'},{hash:'2',sub:'Cocaine Flamingos'},{hash:'3',sub:'Other'}]});
  assert.equal(groups.find(g=>g.key==='cards').items[0].hash,'1');
  assert.equal(groups.find(g=>g.key==='flamingos').items[0].hash,'2');
  const collectibles = require('../catalog').loadDataCatalog().catalog.collectibles.map(
    x=>({hash:x.key_hash,sub:x.category,cardSet:x.cardSet})).concat(
    meta.extraCollectibles.map(x=>({hash:x.id,sub:x.group})),
    meta.unnamedCollectibles.map(hash=>({hash,sub:'Unidentified collectibles'})));
  const sets=groupsFor({vehicles:[],weapons:[],collectibles});
  assert.deepEqual(Object.fromEntries(sets.map(g=>[g.key,g.items.length])),{
    cards:480,flamingos:125,watches:34,street:112,coins:103,rocks:303,kenton:30,wyman:20,
    style:39,books:7,magazines:12,scans:146,unknown:97
  });
  const all=sets.flatMap(g=>g.items.map(x=>x.hash));
  assert.equal(new Set(all).size,1508);
  const excluded = require('../catalog').loadDataCatalog().ignoredHoops;
  assert.equal(excluded.size,100);
  assert.ok([...excluded].every(id=>!all.some(hash=>hash.replace(/^0x/,'')===id)));
  assert.equal(require('../collection_details.json').hoops,undefined);
  const nativeKeys = require('node:fs').readFileSync(path.resolve(__dirname,'../../plugin/cpp/collectible_hashes.h'),'utf8');
  assert.deepEqual([...nativeKeys.matchAll(/0x([A-F0-9]{8})u/g)].map(m=>m[1].toLowerCase()).sort(),[...all].map(id=>id.replace(/^0x/,'').toLowerCase()).sort());
  assert.deepEqual(all.sort(),collectibles.map(x=>x.hash).sort());
  assert.equal(groups.find(x=>x.key==='vehicles').items.length,rows.length);
  assert.deepEqual(groups.filter(x=>x.key!=='vehicles').flatMap(x=>x.items.map(i=>i.hash)).sort(),['1','2','3']);
});

test('album keeps place guides separate from save IDs and never reuses approximate pins', () => {
  const collectionDetails = require('../collection_details.json');
  const mapCards = require('../catalog').loadDataCatalog().catalog.collectibles.filter(r=>r.cardSet);
  assert.equal(new Set(mapCards.map(c=>c.placeId).filter(Boolean)).size,480);
  assert.equal(mapCards.find(c=>c.name==='John Morgan (Pink)').placeId,'g55wr6');
  const collectibles = require('../catalog').loadDataCatalog().catalog.collectibles.map(
    x=>({hash:x.key_hash,sub:x.category,cardSet:x.cardSet,name:x.name}));
  const groups = groupsFor({vehicles:[], weapons:[], collectibles, collectionDetails});
  const cards = groups.find(g=>g.key==='cards');
  assert.equal(cards.items.length,480);
  assert.equal(new Set(cards.items.map(r=>r.image)).size,480);
  assert.equal(new Set(cards.items.map(r=>r.locations[0].id)).size,480);
  for (const row of cards.items) {
    assert.equal(row.locations[0].gameHash,row.hash);
    assert.ok(row.entry.variant);
  }
  const flamingos = groups.find(g=>g.key==='flamingos');
  assert.equal(flamingos.items.length,125);
  assert.equal(flamingos.places.length,125);
  const dock = flamingos.places.filter(r=>r.entry.shared);
  assert.equal(dock.length,2);
  assert.notEqual(dock[0].name,dock[1].name);
  assert.ok(dock.every(r=>r.locations[0].wx===-8751 && r.locations[0].wy===495));
  const {pickupPlace} = require('../../dashboard/collection');
  assert.equal(pickupPlace(flamingos.items[0],{source:'collectible_pickup',pos:{x:-8751,y:495}},collectionDetails),undefined);
  assert.ok(flamingos.places.every(r=>r.guideOnly && r.locations.every(p=>!p.gameHash)));
  const fake = {hash:'test',name:'A',sub:'Style Magazines',markerRef:{wx:1,wy:2}};
  const [style] = groupsFor({vehicles:[],weapons:[],collectibles:[fake],collectionDetails});
  assert.deepEqual(style.items[0].locations,[]);
  assert.equal(fake.locations,undefined);
  assert.equal(collectionDetails.scans && Object.keys(collectionDetails.scans.places).length,141);
  for (const group of Object.values(collectionDetails)) {
    for (const entry of [...Object.values(group.items || {}),...Object.values(group.places || {})]) {
      if (entry.image) assert.match(entry.image,/^items\/[a-zA-Z0-9._-]+\.webp$/);
      for (const [id,x,y] of entry.pins) assert.ok(id && Number.isFinite(x) && Number.isFinite(y));
      if (entry.scores) assert.ok(entry.scores.length===4 && entry.scores.every(v=>v>=0 && v<=10));
    }
  }
});

test('only an unambiguous in-game pickup supplies location evidence', () => {
  const {pickupPlace} = require('../../dashboard/collection');
  const db = require('../collection_details.json');
  const row = {hash:'d45befc0',name:'Cocaine Flamingo #1A',sub:'Cocaine Flamingos'};
  const event = {source:'collectible_pickup',pos:{x:-5919,y:-6176}};
  const id = pickupPlace(row,event,db);
  assert.equal(id,'wyz2btby');
  for (const source of ['runtime_hook','save_parser','manual']) {
    assert.equal(pickupPlace(row,{...event,source},db),undefined);
  }
  assert.equal(pickupPlace(row,{...event,collected:false},db),undefined);
  assert.equal(pickupPlace(row,{...event,pos:{x:0,y:0}},db),undefined);
  const close = {hash:'62d8e946',sub:'Ocio doubloons'};
  assert.equal(pickupPlace(close,{...event,pos:{x:-470,y:-5269}},db),undefined);
  const [group] = groupsFor({vehicles:[],weapons:[],collectibles:[row],collectionDetails:db,pickupPlaces:{[row.hash]:id}});
  assert.equal(group.places.find(p=>p.hash===row.hash),group.items[0]);
  assert.equal(group.items[0].locations[0].wx,-5919);
});

test('each unique collection entry has an inventory key, with standard entries excluded', () => {
  const meta = JSON.parse(execFileSync('python',[path.resolve(__dirname,'../save_parser_bridge.py'),'--catalog-meta'],{maxBuffer:8e6}));
  const kits = meta.weapons.unique.map(w=>w.id.slice(2)).sort();
  const header = require('node:fs').readFileSync(path.resolve(__dirname,'../../plugin/cpp/weapon_hashes.h'),'utf8');
  assert.deepEqual(kits,[...header.matchAll(/0x([A-F0-9]{8})u/g)].map(m=>m[1].toLowerCase()).sort());
  assert.equal(new Set(kits).size,130);
  const db = meta.collectionDetails.weapons.items;
  assert.equal(Object.values(db).filter(v=>v.scores).length,95);
  assert.equal(Object.values(db).filter(v=>v.hint?.length===2).length,102);
  assert.ok(Object.keys(db).every(k=>kits.includes(k)));
  const [weapons] = groupsFor({vehicles:[],collectibles:[],weapons:[
    {hash:'1',isStandardWeapon:true},{hash:'2',sub:'Standard • Test'},{hash:'3',sub:'Unique • Test'}]});
  assert.deepEqual(weapons.items.map(w=>w.hash),['3']);
});

test('measured pickup positions require a matching live ID and never replace a verified destination', () => {
  const {pickupPoint} = require('../../dashboard/collection');
  const db = require('../collection_details.json');
  const row = {hash:'03b2ce68',category:'collectibles',sub:'Unidentified collectibles'};
  const event = {source:'collectible_pickup',item_hash:'0x0000000003b2ce68',pos:{x:-4817,y:3165}};
  assert.deepEqual(pickupPoint(row,event),[-4817,3165]);
  for (const change of [{source:'runtime_hook'},{source:'save_parser'},{source:'manual'},
    {collected:false},{item_hash:'0x01832c64'},{category:'vehicles'},{pos:{x:0,y:0}},
    {pos:{x:Infinity,y:0}},{pos:{x:0,y:13000}}]) {
    assert.equal(pickupPoint(row,{...event,...change}),undefined);
  }
  const flamingo = {...row,hash:'d45befc0',sub:'Cocaine Flamingos'};
  const sets = groupsFor({vehicles:[],weapons:[],collectibles:[row,flamingo],collectionDetails:db,
    pickupPlaces:{d45befc0:'wyz2btby'},pickupPoints:{'03b2ce68':[-4817,3165],d45befc0:[1,2]}});
  const unknown = sets.find(g=>g.key==='unknown').items[0];
  assert.ok(unknown.observed);
  assert.equal(unknown.locations[0].gameHash,row.hash);
  assert.equal(unknown.locations[0].wx,-4817);
  const known = sets.find(g=>g.key==='flamingos').items[0];
  assert.equal(known.locations[0].wx,-5919);
  assert.ok(!known.observed);
});

test('Wyman pickup learns a part independently from its completed car', () => {
  const db = require('../collection_details.json');
  const {pickupPlace} = require('../../dashboard/collection');
  const part = {category:'collectibles',sub:"Wyman's Cars",name:"Wyman's Car Shell #6",hash:'459290fb'};
  const event = {source:'collectible_pickup',pos:{x:-6510,y:3761}};
  assert.equal(pickupPlace(part,event,db),'js72sye9');
  assert.equal(pickupPlace({...part,hash:'d2637ee8'},event,db),undefined);
  const car = {...part,hash:'252dbd4a',name:"Wyman's Transgressor"};
  assert.equal(pickupPlace(car,event,db),undefined);
  const [group] = groupsFor({vehicles:[],weapons:[],collectibles:[part,car],
    collectionDetails:db,pickupPlaces:{[part.hash]:'js72sye9'}});
  assert.equal(group.places.length,15);
  assert.equal(group.places.filter(row=>!row.guideOnly).length,1);
  assert.equal(group.places.find(row=>!row.guideOnly).hash,part.hash);
  assert.equal(group.items.find(row=>row.hash===car.hash).locations.length,3);
});

test('each locally extracted animal image has a distinct texture and a checked source digest', () => {
  const db = require('../collection_details.json');
  const entries = Object.entries(db.animals.items).filter(([,e])=>e.texture!==undefined);
  assert.equal(new Set(entries.map(([,e])=>e.texture)).size,47);
  for (const [hash,e] of entries) {
    assert.equal(e.image,'items/game-'+hash+'.webp');
    assert.match(e.textureSha256,/^[a-f0-9]{64}$/);
  }
  const [group]=groupsFor({vehicles:[],weapons:[],collectibles:[],animals:[
    {category:'animals',hash:'a21653a7',name:'Leonida Bobcat'}
  ],collectionDetails:db});
  assert.equal(group.items[0].locations[0].id,'album-hunting-041');
});
