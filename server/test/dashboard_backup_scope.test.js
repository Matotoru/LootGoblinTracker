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
