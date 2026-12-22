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
  // The local map updater can install the expanded spawn catalog independently.
  const expanded = points.some(p=>p.id==='standout-vehicle-322');
  const refreshed = points.some(p=>p.id==='standout-vehicle-323');
  if (refreshed) {
    assert.ok(expanded && ids.includes('standout-vehicle-323'));
    for (const n of [103,142,254]) assert.ok(!points.some(p=>p.id==='standout-vehicle-'+n));
  }
  assert.equal(points.length,refreshed ? 319 : expanded ? 321 : 316);
  if (expanded) for (let n=317;n<=322;n++) assert.ok(ids.includes('standout-vehicle-'+n));
  assert.equal(points.filter(p=>!ids.includes(p.id)).length,refreshed ? 37 : 38);
  assert.equal(rows.find(r=>r.hash==='757c3544').sub,'Standout • Supercars');
  assert.ok(rows.every(r=>r.aliases.length && !r.sub.includes('No confirmed location')));
  assert.ok(!rows.some(r=>r.hash==='9cf77514'));
  const allKeys = rows.flatMap(r=>[r.hash,...r.aliases]);
  assert.equal(new Set(allKeys).size,allKeys.length);
  assert.ok(rows.find(r=>r.hash==='757c3544').aliases.includes('35b11e27'));
  assert.equal(rows.length,280);
  assert.equal(ids.length,refreshed ? 297 : expanded ? 298 : 293);
  assert.equal(rows.filter(x=>x.locations.length).length,expanded ? 276 : 273);
  assert.equal(rows.find(r=>r.hash==='149b25ef').locations.length,1);
  assert.equal(rows.find(r=>r.hash==='fd3e679d').locations.length,1);
  const cdWeapons = Object.values(require('../collection_details.json').weapons.items);
  assert.equal(cdWeapons.length,114);
  assert.ok(cdWeapons.every(w=>w.image && Array.isArray(w.hint) && w.hint.length===2 && w.hint[0] && w.hint[1]));
  const bike = rows.find(r=>r.hash==='62d89a6a');
  assert.deepEqual(bike.locations.map(p=>[p.wx,p.wy]),expanded
    ? [[-6196,3961],[-6152,3954]] : [[-6152,3954]]);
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
    cards:480,flamingos:125,watches:34,street:112,coins:103,rocks:312,kenton:41,wyman:20,
    style:47,books:7,magazines:27,scans:146,unknown:54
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
  const data = {vehicles:[], weapons:[], collectibles, collectionDetails};
  const deck = groupsFor(data, '');
  const ids = list => list.map(group => [group.key, group.items.map(row => row.hash)]);
  assert.deepEqual(ids(deck), ids(groups));
  for (const group of groups) {
    const selected = groupsFor(data, group.key).find(g=>g.key===group.key);
    assert.deepEqual(selected, group);
  }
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
  const dock = flamingos.places.filter(r=>['f6f00eb4','04baaa49'].includes(r.hash));
  assert.equal(dock.length,2);
  assert.deepEqual(dock.map(r=>[r.locations[0].wx,r.locations[0].wy]).sort(),[[-8749.67,488.48],[-8756.92,498.68]]);
  assert.ok(flamingos.places.every(r=>!r.guideOnly && r.locations.length===1 && r.locations[0].gameHash===r.hash));
  assert.equal(new Set(flamingos.places.map(r=>r.locations[0].id)).size,125);
  const {pickupPlace} = require('../../dashboard/collection');
  assert.equal(pickupPlace(flamingos.items[0],{source:'collectible_pickup',pos:{x:-8751,y:495}},collectionDetails),undefined);
  const fake = {hash:'test',name:'A',sub:'Style Magazines',markerRef:{wx:1,wy:2}};
  const [style] = groupsFor({vehicles:[],weapons:[],collectibles:[fake],collectionDetails});
  assert.deepEqual(style.items[0].locations,[]);
  assert.equal(fake.locations,undefined);
  assert.equal(collectionDetails.scans && Object.keys(collectionDetails.scans.places).length,141);
  for (const group of Object.values(collectionDetails)) {
    for (const entry of [...Object.values(group.items || {}),...Object.values(group.places || {})]) {
      if (entry.image) assert.match(entry.image,/^(items|weapons)\/[a-zA-Z0-9._-]+\.webp$/);
      for (const [id,x,y] of entry.pins) assert.ok(id && Number.isFinite(x) && Number.isFinite(y));
      if (entry.scores) assert.ok(entry.scores.length===4 && entry.scores.every(v=>v>=0 && v<=10));
    }
  }
});

test('only an unambiguous in-game pickup supplies location evidence', () => {
  const {pickupPlace} = require('../../dashboard/collection');
  // Keep the learning path covered with a guide that has no built-in IDs.
  const source = require('../collection_details.json');
  const db = {...source,flamingos:{places:source.flamingos.places}};
  const row = {hash:'d45befc0',name:'Cocaine Flamingo #1A',sub:'Cocaine Flamingos'};
  const event = {source:'collectible_pickup',pos:{x:db.flamingos.places.wyz2btby.pins[0][1],y:db.flamingos.places.wyz2btby.pins[0][2]}};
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
  assert.equal(group.items[0].locations[0].wx,event.pos.x);
});

test('each unique collection entry has an inventory key, with standard entries excluded', () => {
  const meta = JSON.parse(execFileSync('python',[path.resolve(__dirname,'../save_parser_bridge.py'),'--catalog-meta'],{maxBuffer:8e6}));
  const kits = meta.weapons.unique.map(w=>w.id.slice(2)).sort();
  const header = require('node:fs').readFileSync(path.resolve(__dirname,'../../plugin/cpp/weapon_hashes.h'),'utf8');
  assert.deepEqual(kits,[...header.matchAll(/0x([A-F0-9]{8})u/g)].map(m=>m[1].toLowerCase()).sort());
  assert.equal(new Set(kits).size,130);
  const db = meta.collectionDetails.weapons.items;
  assert.equal(Object.values(db).filter(v=>v.scores).length,105);
  assert.equal(Object.values(db).filter(v=>v.hint?.length===2).length,114);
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
  assert.equal(known.locations[0].wx,-5356.71);
  assert.ok(!known.observed);
});

test('scenario positions are finite, unique by marker and grouped by progress ID', () => {
  const db = require('../collection_details.json');
  const seen = new Set();
  for (const [group,n] of Object.entries({flamingos:125,rocks:311,kenton:41,scans:5,watches:22,coins:4,style:2})) {
    const rows = Object.values(db[group].items).filter(e=>e.worldGroup);
    assert.equal(rows.length,n);
    for (const e of rows) for (const [,x,y,,id,z] of e.pins) {
      assert.ok([x,y,z].every(Number.isFinite));
      assert.ok(id && !seen.has(id));
      seen.add(id);
    }
  }
  assert.equal(seen.size,518);
  assert.equal(db.rocks.items.d6e3c981.pins.length,2);
  assert.equal(db.watches.items['567a773d'].pins.length,8);
});

test('story shape links are unique, complete by site and independent of cached pickup guesses', () => {
  const db = require('../collection_details.json');
  const used = new Set();
  for (const [group,total] of [['scans',141],['style',45],['wyman',15]]) {
    const {items,places} = db[group];
    const linked = Object.entries(items).filter(([,v])=>v.markerId);
    assert.equal(linked.length,total);
    const siteIds = linked.map(([,v])=>v.pins[0][0]);
    if (group==='style') siteIds.push('clothing-pickups-006','clothing-pickups-043');
    assert.deepEqual(siteIds.sort(),Object.keys(places).sort());
    for (const [hash,v] of linked) {
      assert.match(hash,/^[a-f0-9]{8}$/);
      assert.ok(!used.has(v.markerId));
      used.add(v.markerId);
      const [id,x,y] = v.pins[0];
      assert.equal(v.title,places[id].title);
      assert.ok(Math.hypot(x-v.gameCenter[0],y-v.gameCenter[1]) < {style:2,scans:75,wyman:21}[group]);
    }
  }
  assert.equal(db.scans.items.e1551980.title,'Nuestra Señora del Ocio');
  assert.equal(db.style.items['5e1fabd5'].title,'Hipster Mustache');
  assert.equal(db.wyman.items['50c8c888'].title,'Reynolds Kit Car part 4/5');
  const scan = {hash:'e1551980',sub:'Scan targets',name:'Underwater discovery #46'};
  const [g] = groupsFor({vehicles:[],weapons:[],collectibles:[scan],
    collectionDetails:db,pickupPlaces:{e1551980:'mc223x8a'}});
  assert.equal(g.items[0].locations[0].id,'album-qp0jwx62');
  assert.equal(g.places.filter(p=>!p.guideOnly).length,1);
});

test('Wyman game IDs override old pickup guesses independently from completed cars', () => {
  const db = require('../collection_details.json');
  const {pickupPlace} = require('../../dashboard/collection');
  const part = {category:'collectibles',sub:"Wyman's Cars",name:"Wyman's Car Shell #6",hash:'459290fb'};
  const event = {source:'collectible_pickup',pos:{x:-6510,y:3761}};
  assert.equal(pickupPlace(part,event,db),undefined);
  assert.equal(db.wyman.items[part.hash].pins[0][0],'wtzxfj6v');
  assert.equal(pickupPlace({...part,hash:'d2637ee8'},event,db),undefined);
  const car = {...part,hash:'252dbd4a',name:"Wyman's Transgressor"};
  assert.equal(pickupPlace(car,event,db),undefined);
  const [group] = groupsFor({vehicles:[],weapons:[],collectibles:[part,car],
    collectionDetails:db,pickupPlaces:{[part.hash]:'js72sye9'}});
  assert.equal(group.places.length,15);
  assert.equal(group.places.filter(row=>!row.guideOnly).length,1);
  assert.equal(group.places.find(row=>!row.guideOnly).hash,part.hash);
  assert.equal(group.places.find(row=>!row.guideOnly).locations[0].id,'album-wtzxfj6v');
  assert.equal(group.items.find(row=>row.hash===car.hash).locations.length,3);
});

test('each locally extracted animal image has a distinct texture and a checked source digest', () => {
  const db = require('../collection_details.json');
  const entries = Object.entries(db.animals.items).filter(([,e])=>e.texture!==undefined);
  assert.equal(new Set(entries.map(([,e])=>e.texture)).size,54);
  for (const [hash,e] of entries) {
    assert.equal(e.image,'items/game-'+hash+'.webp');
    assert.match(e.textureSha256,/^[a-f0-9]{64}$/);
  }
  const [group]=groupsFor({vehicles:[],weapons:[],collectibles:[],animals:[
    {category:'animals',hash:'a21653a7',name:'Leonida Bobcat'}
  ],collectionDetails:db});
  assert.equal(group.items[0].locations[0].id,'album-hunting-041');
});

test('Wreck finds and reading guides use unique inventory records and retain every location', () => {
  const db = require('../collection_details.json');
  for (const [group, count] of [['kenton',41], ['magazines',27]]) {
    const {items, places} = db[group];
    const rows = Object.values(items);
    assert.equal(rows.length,count);
    assert.equal(new Set(rows.map(e=>e.title)).size,count);
    assert.deepEqual(rows.flatMap(e=>e.pins.map(p=>p[0])).sort(),
      Object.values(places).flatMap(e=>e.pins.map(p=>p[0])).sort());
    assert.ok(rows.every(e=>e.image && !e.image.includes('map-thumb-')));
  }
  assert.equal(db.magazines.items['71722012'].pins.length,5);
  assert.equal(db.magazines.items.f117fc1a.title,'Passion B.C.');
  assert.equal(db.magazines.items['6e69f5f0'].pins.length,4);
  assert.equal(db.kenton.items['52b83662'].pins[0][4],'treasure-050');
  assert.equal(db.watches.items['39df059d'].pins[0][4],'1f91lrr');
  assert.equal(db.rocks.items.f141533c.pins[0][4],'1aq938v');
});

test('Provisional publications require a matching pickup at an unambiguous site', () => {
  const {verifiedEntry} = require('../../dashboard/collection');
  const a = {title:'Book A',pins:[['a',100,200],['b',500,600]]};
  const b = {title:'Book B',pins:[['c',101,201]]};
  const group = {items:{abc:{...a,inferred:true}},places:{a,b}};
  assert.equal(verifiedEntry(group,'abc').inferred,true);
  assert.equal(verifiedEntry(group,'abc',[100,200]).inferred,true);
  assert.equal(verifiedEntry(group,'abc',[500,603]).inferred,false);
  assert.equal(verifiedEntry(group,'abc',[900,600]).inferred,true);
  assert.equal(group.items.abc.inferred,true);
});

test('all 112 Ahol Street Art entries uniquely match places.json within 20m', () => {
  const db = require('../collection_details.json');
  const places = require('../../vendor/save-garage/ui/map/places.json').pts['street-art'];
  const coords = places.p;
  const placePts = [];
  for (let i = 0; i < coords.length; i += 3) {
    placePts.push([coords[i], coords[i + 1]]);
  }
  const items = Object.entries(db.street.items);
  assert.equal(items.length, 112);
  let matched = 0;
  for (const [, entry] of items) {
    const [, px, py] = entry.pins[0];
    const near = placePts.filter(([wx, wy]) => Math.hypot(wx - px, wy - py) <= 20);
    if (near.length === 1) matched += 1;
  }
  assert.equal(matched, 112);
});

test('mission and edition hints are scoped to the right collection and localized', () => {
  const {unlockHint} = require('../../dashboard/collection');
  for (const [group, items] of Object.entries({
    vehicles:{'002eb6cd':'Peach!', '0f7cea84':'Yago', '99a7c190':'AudaCity Stunts', e4071965:'Quit Your Job'},
    weapons:{'65761b58':'Cooties','599a84fe':'Ultimate Edition','818f19bc':'Ultimate Edition',
      '71500633':'Photo/Shoot','9b775a81':'Photo/Shoot'}
  })) for (const [hash, name] of Object.entries(items)) {
    assert.ok(unlockHint(group,hash,'en').includes(name));
    assert.equal(new Set(['ru','it','en'].map(lang=>unlockHint(group,hash,lang))).size,3);
    assert.equal(unlockHint('animals',hash,'en'),'');
  }
});

test('Discovery filters preserve site IDs and only animal sightings match species', () => {
  const {animalIndex} = require('../../dashboard/collection');
  const {preciseExtra} = require('../place_positions');
  const catalog = JSON.parse(execFileSync('python',[path.resolve(__dirname,'../save_parser_bridge.py'),'--catalog-meta'],{maxBuffer:8e6}));
  const pins = require('../live_action_matcher').loadOverlayPinsCatalog(catalog);
  const old = require('../../vendor/gta6-weapons-data/extra_pois.json')
    .filter(p=>p.subcat==='new-discoveries' && ['Animal Spawn','Target deck','Cafe Takeout'].includes(p.catName));
  const species = {'hunting-062':'c038cabb','hunting-063':'fdc10b19','hunting-091':'71d3bbd3','animal-spawn-001':'4ad63e19'};
  assert.equal(old.length,24);
  for (const p of old) {
    const updated = preciseExtra(p);
    assert.equal(updated.previousCategory,'collectibles');
    assert.deepEqual(preciseExtra(updated),updated);
    const matches = pins.filter(pin=>pin.id===p.id);
    assert.equal(matches.length,1);
    const [pin] = matches;
    assert.equal(pin.c,p.catName==='Cafe Takeout'?'cafes':'hunting');
    assert.equal(pin.gh || '',species[p.id] || '');
    assert.deepEqual([pin.wx,pin.wy],[updated.wx,updated.wy]);
  }
  assert.equal(animalIndex([{id:'12345678',label:'Fox'},{id:'abcdef12',label:'FOX'}])('Fox'),'');
});

test('Nearby books need a matching title and a clear separation, even for an exact pickup', () => {
  const {verifiedEntry} = require('../../dashboard/collection');
  const a = {title:'A',pins:[['a',100,200]]};
  const b = {title:'B',pins:[['b',107,200]]};
  const group = {items:{abc:{...a,inferred:true}},places:{a,b}};
  const provisional = x=>verifiedEntry(group,'abc',[x,200]).inferred;
  assert.equal(provisional(101),false);
  assert.equal(provisional(102),true);
  assert.equal(provisional(107),true);
  b.pins[0][1]=100;
  assert.equal(provisional(100),true);
});

test('Reading sites become linked only after distinct pickup evidence for each provisional issue', () => {
  const {loadOverlayPinsCatalog} = require('../live_action_matcher');
  const group = require('../collection_details.json').magazines;
  const readings = observations => loadOverlayPinsCatalog(null,[],undefined,observations).filter(p=>p.c==='reading');
  assert.equal(readings().filter(p=>!p.gh).length,48);
  const observations = new Map(Object.entries(group.items).filter(([,e])=>e.inferred)
    .map(([hash,e])=>[hash,e.pins[0].slice(1,3)]));
  assert.deepEqual(readings(observations).filter(p=>!p.gh).map(p=>p.id),['j0ymej']);
  // The La Perle shelf is shared. Only the second location identifies this issue.
  observations.set('4354f2a1',[-2207,-3184]);
  const pins = readings(observations);
  assert.equal(pins.filter(p=>p.gh).length,92);
  assert.equal(pins.find(p=>p.id==='j0ymej').gh,'4354f2a1');
  assert.equal(readings().filter(p=>!p.gh).length,48);
});
