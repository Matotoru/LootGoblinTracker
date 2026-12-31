'use strict';
const test = require('node:test');
// These tests deploy only to disposable fixtures. User processes must not influence the scenario.
test.beforeEach(t => t.mock.method(require('../port_resolver'), 'runningImages', () => []));
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {saveConfig,runDeploy,runUninstall,autoSyncInstalledPlugin}=require('../vodka_manager');

function fixture(t) {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-native-rollback-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const repoRoot=path.join(temp,'payload'), vodkaDir=path.join(temp,'simulated-vodka');
  const configPath=path.join(temp,'config.json');
  const put=(f,data)=>{ fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,data); };
  const read=f=>fs.readFileSync(f,'utf8');
  const source=path.join(repoRoot,'runtime/scripthook-vi/mods-folder/extras/native_table_full.json');
  const table=path.join(vodkaDir,'mods/shvi/natives/1794606036.json');
  const other=path.join(vodkaDir,'mods/shvi/plugins/Other.asi.disabled');
  const backup=table+'.lootgoblin.bak';
  put(path.join(vodkaDir,'vodka.exe'),require('./runner_fixture')());
  put(path.join(repoRoot,'runtime/scripthook-vi/mods-folder/mods/ScriptHookVI.dll'),'fake hook');
  put(path.join(repoRoot,'runtime/scripthook-vi/mods-folder/mods/shvi/shvi_crash.exe'),'fake crash');
  put(path.join(repoRoot,'plugin/build/auto_tracker.asi'),'fake ASI');
  put(path.join(repoRoot,'plugin/cpp/pickup_natives.ini'),'fixture ini');
  put(path.join(repoRoot,'plugin/cpp/pickup_natives.json'),'fixture JSON');
  put(source,'first tracker table');
  const opts={vodkaDir,configPath,repoRoot,runtimeMode:'vodka',mode:'asi'};
  saveConfig(opts,configPath);
  const deploy=async(options={})=>{const result=await runDeploy({...opts,...options});assert.ok(result.ok,result.output); return result;};
  const uninstall=async()=>{const result=await runUninstall(opts);assert.ok(result.ok,result.output);return result;};
  return {source,table,other,backup,put,read,deploy,uninstall,sync:()=>autoSyncInstalledPlugin(opts)};
}

test('existing native table is restored after repeated install and a later auto-sync', async t=>{
  const f=fixture(t);
  f.put(f.table,'original custom table');
  await f.deploy({dryRun:true});
  assert.equal(f.read(f.table),'original custom table');
  assert.equal(fs.existsSync(f.backup),false);
  await f.deploy();
  await f.deploy();
  assert.equal(f.read(f.table),'first tracker table');
  assert.equal(f.read(f.backup),'original custom table');
  f.put(f.source,'second tracker table');
  assert.ok(f.sync().updatedFiles.includes('1794606036.json'));
  assert.equal(f.read(f.table),'second tracker table');
  const result=await f.uninstall();
  assert.ok(result.restored.includes(f.table));
  assert.equal(f.read(f.table),'original custom table');
  assert.equal(f.read(f.backup),'original custom table');
});

test('native table rollback leaves user changes and corrupt backups alone', async t=>{
  for (const what of ['current table','backup']) {
    await t.test(what,async t=>{
      const f=fixture(t);
      f.put(f.table,'original custom table');
      await f.deploy();
      if (what==='current table') f.put(f.table,'user edited the active table');
      else f.put(f.backup,'user changed the backup');
      const result=await f.uninstall();
      assert.equal(result.restored.includes(f.table),false);
      assert.equal(f.read(f.table),what==='current table'?'user edited the active table':'first tracker table');
      assert.equal(f.read(f.backup),what==='backup'?'user changed the backup':'original custom table');
    });
  }
});

test('disabled third-party plugin prevents replacing or restoring its shared native table',async t=>{
  const f=fixture(t);
  f.put(f.table,'original custom table');
  f.put(f.other,'shared plugin');
  await f.deploy();
  assert.equal(f.read(f.table),'original custom table');
  assert.equal(f.sync().updatedFiles.includes('1794606036.json'),false);
  assert.equal(fs.existsSync(f.backup),false);
  fs.unlinkSync(f.other);
  assert.ok(f.sync().updatedFiles.includes('1794606036.json'));
  f.put(f.other,'shared plugin restored');
  assert.equal((await f.uninstall()).restored.includes(f.table),false);
  assert.equal(f.read(f.table),'first tracker table');
  assert.equal(f.read(f.backup),'original custom table');
  fs.unlinkSync(f.other);
  assert.ok((await f.uninstall()).restored.includes(f.table));
  assert.equal(f.read(f.table),'original custom table');
});

test('clean tracked table is removed after auto-sync; existing byte-identical unreceipted table is kept',async t=>{
  for (const preexisting of [false,true]) {
    await t.test(String(preexisting),async t=>{
      const f=fixture(t);
      if (preexisting) {
        f.put(f.table,'first tracker table');
        f.put(f.backup,'unverified old backup');
      }
      await f.deploy();
      if (!preexisting) {
        f.put(f.source,'second tracker table');
        assert.ok(f.sync().updatedFiles.includes('1794606036.json'));
      }
      await f.uninstall();
      assert.equal(fs.existsSync(f.table),preexisting);
      if (preexisting) assert.equal(f.read(f.backup),'unverified old backup');
    });
  }
});
