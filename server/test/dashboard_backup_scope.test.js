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
