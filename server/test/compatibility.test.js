'use strict';
const test = require('node:test');
// These tests deploy only to disposable fixtures. User processes must not influence the scenario.
test.beforeEach(t => t.mock.method(require('../port_resolver'), 'runningImages', () => []));
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {saveConfig,detectVodkaEnvironment,runDeploy,autoSyncInstalledPlugin,setPluginPaused} = require('../vodka_manager');

function fixture(t, runtimeMode='larpcity') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'loot-compat-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const configPath = path.join(root,'config.json');
  const file = name=>path.join(root,name);
  const write = (name,content)=>fs.writeFileSync(file(name),content);
  const read = name=>fs.readFileSync(file(name),'utf8');
  write(runtimeMode==='vodka'?'vodka.exe':'larp.exe',require('./runner_fixture')());
  saveConfig({runtimeMode,vodkaDir:root},configPath);
  const deploy = (options={})=>runDeploy({runtimeMode,vodkaDir:root,configPath,...options});
  return {file,read,write,deploy,configPath,detect:()=>detectVodkaEnvironment(configPath).detected};
}

test('Unknown proxy stays intact and blocks runner installation before any writes',async t=>{
  const f=fixture(t);
  f.write('xinput1_4.dll','foreign');
  f.write('vise_core.dll','stale');
  assert.equal(f.detect().proxyDllInstalled,false);
  assert.equal((await f.deploy()).ok,false);
  assert.equal(f.read('xinput1_4.dll'),'foreign');
  assert.equal(fs.existsSync(f.file('shvi')),false);
});

test('VISE takes over a previous runner install only by opt-in and syncs its own tree',async t=>{
  const f=fixture(t);
  assert.ok((await f.deploy()).ok);
  f.write('xinput1_4.dll','vise_core_bootstrap');
  f.write('vise_core.dll','core');
  f.write('vise.ini','plugins_dir = plugins');
  assert.equal((await f.deploy({useVise:true})).ok,false,'bootstrap string alone cannot authorize an unknown pair');
  assert.equal(fs.existsSync(f.file('plugins')),false);
  const rules=require('../port_resolver').rules;
  const original=rules.hostedVisePairs;
  const hash=s=>require('crypto').createHash('sha256').update(s).digest('hex');
  rules.hostedVisePairs=[...original,{version:'fixture',proxySha256:hash('vise_core_bootstrap'),coreSha256:hash('core')}];
  t.after(()=>rules.hostedVisePairs=original);
  f.write('shvi/plugins/auto_tracker.asi','old');
  assert.equal(f.detect().asiInstalled,false);
  assert.equal((await f.deploy()).ok,false);
  assert.ok((await f.deploy({useVise:true,dryRun:true})).ok);
  const backup='xinput1_4.dll.lootgoblin.bak';
  assert.equal(fs.existsSync(f.file(backup)),false);
  assert.equal(fs.existsSync(f.file('plugins')),false);
  assert.ok((await f.deploy({useVise:true})).ok);
  assert.equal(f.read(backup),'vise_core_bootstrap');
  assert.ok((await f.deploy({useVise:true})).ok);
  assert.equal(f.read('xinput1_4.dll'),'vise_core_bootstrap');
  assert.ok(fs.existsSync(f.file('plugins/LootGoblinScriptHookVI.asi')));
  assert.equal(f.detect().asiInstalled,true);
  assert.equal(autoSyncInstalledPlugin(f).status,'up_to_date');
  f.write('plugins/shvi/plugins/auto_tracker.asi','external replacement');
  assert.equal(autoSyncInstalledPlugin(f).status,'locked');
  assert.equal(f.read('shvi/plugins/auto_tracker.asi'),'old');
  assert.equal(f.read('plugins/shvi/plugins/auto_tracker.asi'),'external replacement');
  assert.equal(fs.existsSync(f.file('plugins/shvi/plugins/auto_tracker.asi.lootgoblin.bak')),false);
  assert.equal(f.read(backup),'vise_core_bootstrap');
  assert.equal(f.detect().pluginOutdated,true);
  f.write('plugins/LootGoblinScriptHookVI.asi','different');
  assert.equal(f.detect().bridgeConflict,true);
  assert.equal(f.detect().asiInstalled,false);
  assert.equal(autoSyncInstalledPlugin(f).status,'not_installed');
  assert.equal((await f.deploy({useVise:true})).ok,false);
  assert.equal(f.read('plugins/LootGoblinScriptHookVI.asi'),'different');
});

test('Menyoo evidence is required for a warning, dxgi alone is insufficient',t=>{
  const f=fixture(t,'vodka');
  f.write('dxgi.dll','ReShade');
  assert.equal(f.detect().menyoo,false);
  f.write('dxgi.dll',Buffer.from('Menyoo DX12','utf16le'));
  assert.equal(f.detect().menyoo,true);
});

test('Paused ASI survives startup sync and cannot overwrite a conflicting file',async t=>{
  const f=fixture(t,'vodka');
  assert.ok((await f.deploy()).ok);
  const active=f.detect().installedAsiPath;
  const bytes=fs.readFileSync(active);
  saveConfig({saveDir:f.file('moved')},f.configPath);
  setPluginPaused(f.configPath,true);
  assert.equal(f.detect().pluginPaused,true);
  for(let i=0;i<2;i++)assert.equal(autoSyncInstalledPlugin(f).status,'not_installed');
  assert.equal((await f.deploy()).ok,false);
  assert.equal(fs.existsSync(active),false);
  fs.writeFileSync(active,'other');
  assert.throws(()=>setPluginPaused(f.configPath,false));
  assert.equal(fs.readFileSync(active,'utf8'),'other');
  fs.unlinkSync(active);
  setPluginPaused(f.configPath,false);
  assert.deepEqual(fs.readFileSync(active),bytes);
});

test('Unknown ScriptHook ABI blocks deployment before any write, even a backup',async t=>{
  const f=fixture(t,'vodka');
  fs.mkdirSync(f.file('mods'));
  f.write('mods/ScriptHookVI.dll','existing');
  assert.equal((await f.deploy()).ok,false);
  assert.ok(f.read('mods/ScriptHookVI.dll')==='existing');
  assert.deepEqual(fs.readdirSync(f.file('mods')),['ScriptHookVI.dll']);
  f.write('mods/ScriptHookVI.dll','other');
  assert.match((await f.deploy()).output,/Unknown ScriptHook VI ABI/);
  assert.equal(f.read('mods/ScriptHookVI.dll'),'other');
  assert.deepEqual(fs.readdirSync(f.file('mods')),['ScriptHookVI.dll']);
});

test('Missing runner proxy prevents sync to a stale tree',async t=>{
  const f=fixture(t);
  assert.ok((await f.deploy()).ok);
  fs.unlinkSync(f.file('xinput1_4.dll'));
  f.write('shvi/plugins/auto_tracker.asi','old');
  assert.equal(f.detect().asiInstalled,false);
  assert.equal(autoSyncInstalledPlugin(f).status,'not_installed');
  assert.equal(f.read('shvi/plugins/auto_tracker.asi'),'old');
});

test('Sync preserves native tables and refuses replacement through a linked file',async t=>{
  const f=fixture(t,'vodka');
  assert.ok((await f.deploy()).ok);
  const table='mods/shvi/natives/1794606036.json';
  f.write(table,'custom');
  assert.equal(autoSyncInstalledPlugin(f).status,'updated');
  assert.equal(f.read(table+'.lootgoblin.bak'),'custom');
  f.write(table,'linked');
  fs.linkSync(f.file(table),f.file('other.json'));
  assert.equal(autoSyncInstalledPlugin(f).status,'locked');
  assert.equal(f.read('other.json'),'linked');
});
