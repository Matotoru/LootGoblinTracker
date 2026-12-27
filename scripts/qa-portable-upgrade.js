'use strict';

// Pass a verified v1.7.0 portable root and a fresh isolated payload root.
// Install the old version with its own manager, then upgrade using the current checkout.
// Every simulated installation and config is created under a unique temporary directory.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {saveConfig,runDeploy,autoSyncInstalledPlugin,detectVodkaEnvironment}=require('../server/vodka_manager');
const [oldRoot,newRoot]=process.argv.slice(2).map(p=>path.resolve(p));
const read=(dir,file)=>fs.readFileSync(path.join(dir,file));
const oldManager=require(path.join(oldRoot,'server','vodka_manager.js'));
const asi='plugin/build/auto_tracker.asi';
const dll='runtime/scripthook-vi/mods-folder/mods/ScriptHookVI.dll';
assert.ok(!read(oldRoot,asi).equals(read(newRoot,asi)), 'Expected a changed ASI');
assert.ok(read(oldRoot,dll).equals(read(newRoot,dll)), 'Expected the same core in both builds');

async function check(runtimeMode,layout,shared) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-upgrade-'));
  try {
    const mods=layout==='mods', useVise=layout==='vise';
    const bin=mods?root:path.join(root,'bin');
    const base=mods?path.join(root,'mods'):useVise?path.join(bin,'plugins'):bin;
    const shvi=path.join(base,'shvi');
    const plugins=path.join(shvi,'plugins');
    fs.mkdirSync(plugins,{recursive:true});
    const exe=runtimeMode==='larpcity'?'larp':mods&&runtimeMode==='victory'?'suspect':runtimeMode;
    fs.writeFileSync(path.join(bin,exe+'.exe'),'stub');
    if(useVise){
      fs.writeFileSync(path.join(bin,'xinput1_4.dll'),'vise_core_bootstrap');
      fs.writeFileSync(path.join(bin,'vise_core.dll'),'stub');
    }
    const other=path.join(plugins,'other.asi');
    if(shared) fs.writeFileSync(other,'other');
    const configPath=path.join(root,'config.json');
    const setup={vodkaDir:root,runtimeMode};
    saveConfig(setup,configPath);
    const deploy=repoRoot=>runDeploy({...setup,configPath,useVise,repoRoot});
    const first=await oldManager.runDeploy({...setup,configPath,useVise,repoRoot:oldRoot});
    assert.ok(first.ok,first.output);
    assert.equal(Object.keys(oldManager.loadConfig(configPath).ownedRuntimeFiles||{}).length,0,'Expected a previous unreceipted install');
    const core=useVise?path.join(base,'LootGoblinScriptHookVI.asi'):path.join(mods?base:shvi,'ScriptHookVI.dll');
    const plugin=path.join(plugins,'auto_tracker.asi');
    const table=path.join(shvi,'natives','1794606036.json');
    assert.ok(fs.readFileSync(plugin).equals(read(oldRoot,asi)));
    assert.ok(fs.readFileSync(core).equals(read(oldRoot,dll)));
    assert.equal(detectVodkaEnvironment(configPath,newRoot).detected.pluginOutdated,true);
    const userTable=Buffer.from('custom pre-upgrade native table');
    fs.writeFileSync(table,userTable);
    const userSettings=path.join(root,'user-settings.fixture');
    const userProgress=path.join(root,'progress.fixture');
    fs.writeFileSync(userSettings,'user settings');
    fs.writeFileSync(userProgress,'user progress');
    const sync=()=>autoSyncInstalledPlugin({configPath,repoRoot:newRoot});
    const result=sync();
    assert.equal(result.status,'updated',JSON.stringify(result));
    assert.equal(sync().status,'up_to_date');
    assert.equal(detectVodkaEnvironment(configPath,newRoot).detected.pluginOutdated,false);
    for(const mode of ['sync','deploy']){
      if(mode==='deploy'){
        fs.copyFileSync(path.join(oldRoot,asi),plugin);
        const manual=await deploy(newRoot);
        assert.ok(manual.ok,manual.output);
      }
      assert.ok(fs.readFileSync(plugin).equals(read(newRoot,asi)));
      assert.ok(fs.readFileSync(core).equals(read(newRoot,dll)));
      assert.ok(fs.readFileSync(table).equals(shared?userTable:read(newRoot,'runtime/scripthook-vi/mods-folder/extras/native_table_full.json')));
      if(shared) assert.equal(fs.existsSync(table+'.lootgoblin.bak'),false,'Shared custom table must not be overwritten');
      else assert.ok(fs.readFileSync(table+'.lootgoblin.bak').equals(userTable),'Prior standalone native table must be backed up');
      assert.ok(fs.readFileSync(plugin+'.lootgoblin.bak').equals(read(oldRoot,asi)),'Previous ASI backup must survive upgrade');
      assert.equal(fs.readFileSync(userSettings,'utf8'),'user settings');
      assert.equal(fs.readFileSync(userProgress,'utf8'),'user progress');
      if(shared) assert.equal(fs.readFileSync(other,'utf8'),'other');
      if(useVise) assert.equal(read(bin,'xinput1_4.dll').toString(),'vise_core_bootstrap');
    }
    console.log('PASS',runtimeMode,layout,shared?'shared':'standalone');
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
}
(async()=>{
  for(const shared of [false,true]){
    await check('vodka','mods',shared);
    await check('victory','mods',shared);
    for(const mode of ['larpcity','victory']){
      await check(mode,'runner',shared);
      await check(mode,'vise',shared);
    }
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
