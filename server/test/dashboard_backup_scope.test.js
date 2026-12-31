'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fixture() {
  const values = new Map();
  const window = {
    localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key,value) => values.set(key,value)
    }
  };
  const ctx=vm.createContext({window});
  for (const file of ['pin_aliases.js','db.js'])
    vm.runInContext(fs.readFileSync(path.resolve(__dirname,'../../dashboard',file),'utf8'),ctx);
  const db=window.VodkaDB;
  const profile=db.createProfile('Test profile').id;
  return {db,profile,values};
}
const payload={progress:[{itemKey:'collectibles:fixture',collected:true,source:'manual'}]};

test('localStorage fallback refuses an import after profile ABA and leaves recovery unchanged', async()=>{
  const {db,profile,values}=fixture();
  const before=JSON.stringify([...values]);
  const pending=db.importAllData(payload);
  db.setActiveProfile('default');
  db.setActiveProfile(profile);
  await assert.rejects(pending,/Active profile or save changed/);
  assert.equal((await db.getAllProgress()).length,0);
  assert.equal(await db.getRecovery('import'),null);
  assert.equal(JSON.stringify([...values]),before);
  await db.importAllData(payload);
  assert.equal((await db.getAllProgress())[0].itemKey,'collectibles:fixture');
  assert.equal((await db.getRecovery('import')).profileId,profile);
});

test('export and import reject scope generation changes even if the final slot matches',async()=>{
  const {db}=fixture();
  let generation=1;
  db.currentSlot=()=> 'slot-a';
  db.progressScope=()=>String(generation);
  const exporting=db.exportAllData();
  const importing=db.importAllData(payload);
  generation+=2;
  await assert.rejects(exporting,/Active profile or save changed/);
  await assert.rejects(importing,/Active profile or save changed/);
  assert.equal((await db.getAllProgress()).length,0);
  assert.equal(await db.getRecovery('import'),null);
});

test('scope is checked after database acquisition and before fallback write', async()=>{
  const {db,values}=fixture();
  const before=JSON.stringify([...values]);
  let valid=true;
  const pending=db.bulkSetProgress(payload.progress,[],db.getActiveProfileId(),()=>{
    if(!valid)throw Error('stale scope');
  });
  valid=false;
  await assert.rejects(pending,/stale scope/);
  assert.equal(JSON.stringify([...values]),before);
  assert.equal((await db.getAllProgress()).length,0);
});


test('cleared playlist does not poison an otherwise valid migration backup',async()=>{
  const {db}=fixture();
  const cleared={itemKey:'checklist:playlists',category:'checklist',item_hash:'playlists',count:null,source:'manual'};
  db.snapshotProgress=()=>[...payload.progress,cleared];
  const exported=await db.exportAllData();
  assert.equal(exported.progress.some(r=>r.itemKey===cleared.itemKey),false);
  await db.importAllData({progress:[...payload.progress,cleared]});
  assert.equal((await db.getAllProgress()).some(r=>r.itemKey==='collectibles:fixture'&&r.collected),true);
  assert.equal((await db.getAllProgress()).some(r=>r.itemKey===cleared.itemKey),false);
  await assert.rejects(db.importAllData({progress:[{...cleared,itemKey:'checklist:fake'}]}),/Invalid progress record/);
});


test('ordinary manual corrections with identical item keys remain distinct by slot and profile', async()=>{
  const {db}=fixture();const profile=db.getActiveProfileId();
  const make=(slotId,collected)=>({itemKey:'vehicles:236b45dd',category:'vehicles',item_hash:'236b45dd',source:'manual',slotId,collected});
  await db.setProgressItem(make('A',true));await db.setProgressItem(make('B',false));
  await db.setProgressItem(make('offline',true));
  const simplify=rows=>JSON.stringify(rows.map(r=>[r.slotId,r.collected]).sort());
  const expected=JSON.stringify([['A',true],['B',false],['offline',true]]);
  assert.equal(simplify(await db.getAllProgress()),expected);
  const exported=await db.exportAllData();assert.equal(simplify(exported.progress),expected);
  db.setActiveProfile('default');assert.equal((await db.getAllProgress()).length,0);
  await db.importAllData(exported);assert.equal(simplify(await db.getAllProgress()),expected);
  await db.clearManualProgress();assert.equal((await db.getAllProgress()).length,0);
  db.setActiveProfile(profile);assert.equal(simplify(await db.getAllProgress()),expected);
  await assert.rejects(db.importAllData({progress:[{...make('A',true),slotId:{}}]}),/Invalid progress record/);
});


test('legacy backup without a manual slot imports into the currently selected playthrough',async()=>{
  const {db}=fixture();db.currentSlot=()=> 'A';db.currentManualSlot=()=> 'A';
  await db.importAllData({progress:[...payload.progress,{...payload.progress[0],slotId:'B',collected:false}]});
  const got=(await db.getAllProgress()).map(r=>[r.slotId,r.collected]).sort();
  assert.equal(JSON.stringify(got),JSON.stringify([['A',true],['B',false]]));
});

// 1.7.0 reads the same IndexedDB. Its exporter exposes scoped storage keys
// and its importer drops logicalItemKey before the next export.
function downgrade(slotId='a'.repeat(64),collected=true) {
  const logicalItemKey='collectibles:yellow-loot-box-222';
  return {itemKey:'manual-scope:'+encodeURIComponent(JSON.stringify([logicalItemKey,slotId])),
    logicalItemKey,category:'collectibles',item_hash:'yellow-loot-box-222',slotId,
    source:'manual',collected,updatedAt:1700000000000};
}

test('1.7.0 shared database exports round-trip scoped checkmarks and explicit negatives',async()=>{
  const {db}=fixture();
  const a=downgrade(),b=downgrade('b'.repeat(64),false);
  delete b.logicalItemKey;
  const rows=await db.importAllData({progress:[a,b,...payload.progress]});
  assert.equal(rows.length,3);
  assert.equal(rows.find(r=>r.slotId===a.slotId).itemKey,a.logicalItemKey);
  assert.equal(rows.find(r=>r.slotId===b.slotId).collected,false);
  const restored=await db.exportAllData();
  assert.ok(restored.progress.every(r=>!r.itemKey.startsWith('manual-scope:')&&!Object.hasOwn(r,'logicalItemKey')));
  assert.equal(restored.progress.filter(r=>r.itemKey===a.logicalItemKey).length,2);
  assert.equal((await db.getRecovery('import')).progress.length,0);
  db.setActiveProfile('default');
  assert.equal((await db.getAllProgress()).length,0);
});

test('reject inconsistent scoped envelopes and out-of-range counts before any recovery or progress change',async()=>{
  const {db,values}=fixture();
  await db.importAllData(payload);
  const original=JSON.stringify([...values]),good=downgrade();
  const scope=(name,slot)=>'manual-scope:'+encodeURIComponent(JSON.stringify([name,slot]));
  const playlist={category:'checklist',item_hash:'playlists',source:'manual',itemKey:'checklist:playlists'};
  for(const bad of [
    {...good,itemKey:good.itemKey+'0'},{...good,logicalItemKey:'p:x::a:b'},{...good,slotId:null},
    {...good,item_hash:'other'},{...good,category:'weapons'},{...good,source:'backup'},
    {...good,collected:1},{...good,count:1},downgrade({}),downgrade('z'.repeat(257)),
    ...['p','manual-scope','visits','encounters','__proto__'].map(category=>{
      const key=category+':'+good.item_hash;
      return {...good,category,itemKey:scope(key,good.slotId),logicalItemKey:key};
    }),
    ...[-1,8,2.25,'4'].map(count=>({...playlist,count,collected:false})),
    {category:'challenges',itemKey:'challenges:total',count:81}
  ]){
    await assert.rejects(db.importAllData({progress:[...payload.progress,bad],settings:{changed:true}}),/Invalid progress record/);
    assert.equal(JSON.stringify([...values]),original);
  }
});

test('importing the same automatic key in a second slot preserves both after reopening and export',async()=>{
  const {db,values}=fixture();
  const make=collected=>({category:'collectibles',itemKey:'collectibles:yellow-loot-box-223',item_hash:'yellow-loot-box-223',source:'save_parser',collected});
  db.currentSlot=()=> 'A';
  await db.importAllData({progress:[make(true)]});
  db.currentSlot=()=> 'B';
  await db.importAllData({progress:[make(false)]});
  const fresh=fixture();fresh.values.clear();
  for(const [k,v] of values)fresh.values.set(k,v);
  const check=rows=>assert.equal(JSON.stringify(rows.map(r=>[r.slotId,r.collected]).sort()),JSON.stringify([['A',true],['B',false]]));
  check(await fresh.db.getAllProgress());
  fresh.db.snapshotProgress=()=>[];
  const saved=await fresh.db.exportAllData();
  check(saved.progress);
  fresh.db.setActiveProfile('default');
  assert.equal((await fresh.db.getAllProgress()).length,0);
  await fresh.db.importAllData(saved);
  check(await fresh.db.getAllProgress());
});

// A fresh server snapshot may supersede an imported mark without losing
// its previously durable save scope when exporting and importing again.
test('current live snapshot retains an existing durable backup slot across another import',async()=>{
  const {db}=fixture();
  const make=(key,slotId,collected)=>({category:'collectibles',itemKey:'collectibles:'+key,item_hash:key,source:'save_parser',slotId,collected});
  const key='yellow-loot-box-223';
  db.currentSlot=()=> 'A'; await db.importAllData({progress:[make(key,'A',false)]});
  db.currentSlot=()=> 'B'; await db.importAllData({progress:[make(key,'B',false)]});
  db.currentSlot=()=> 'A'; db.snapshotProgress=()=>[make(key,'A',true),make('yellow-loot-box-224','A',true)];
  const saved=JSON.parse(JSON.stringify(await db.exportAllData()));
  const fresh=fixture();fresh.db.currentSlot=()=> 'C';
  const got=await fresh.db.importAllData(saved);
  assert.deepEqual(JSON.parse(JSON.stringify(got.filter(r=>r.item_hash===key).map(r=>[r.slotId,r.collected]).sort())),[['A',true],['B',false]]);
  assert.equal(got.find(r=>r.item_hash==='yellow-loot-box-224').slotId,'C','unscoped live rows still import into selected slot');
});
 test('invalid explicit automatic scope cannot mutate progress or recovery',async()=>{
  const {db,values}=fixture(); await db.importAllData(payload);
  const before=JSON.stringify([...values]);
  const row={itemKey:'collectibles:fixture2',category:'collectibles',source:'save_parser',collected:true,preserveBackupSlot:true};
  for(const envelope of [{progress:[{...row,slotId:'A'}]}, {scopedAutomaticBackups:true,progress:[row]}, {scopedAutomaticBackups:true,progress:[{...row,slotId:'A',source:'manual'}]}]){
    await assert.rejects(db.importAllData(envelope),/Invalid progress record/);
    assert.equal(JSON.stringify([...values]),before);
  }
 });