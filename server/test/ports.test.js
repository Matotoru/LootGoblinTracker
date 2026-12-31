'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const cp = require('node:child_process');
const {createServer} = require('../index');
const manager = require('../vodka_manager');

function core(markers=true) {
  const b=Buffer.alloc(1024);
  b.write('MZ'); b.writeUInt32LE(128,60); b.write('PE\0\0',128);
  b.writeUInt16LE(0x8664,132); b.writeUInt16LE(1,134);
  b.writeUInt16LE(240,148); b.writeUInt16LE(0x202,150); b.writeUInt16LE(0x20b,152);
  b.write('.rdata',392);
  if(markers) b.write('LARP_MODS_DIR\0LARP_NO_MODS\0',512);
  return b;
}

function fixture(t, nested=false) {
  // Disposable fixture runners: process state is supplied by the test, not the user's desktop.
  const running=t.mock.method(require('../port_resolver'),'runningImages',()=>[]);
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ports-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const repoRoot=path.join(root,'payload'), vodkaDir=path.join(root,'runner folder',nested?'versions/v3.1.0':'');
  const configPath=path.join(root,'config.json');
  const put=(f,b)=>{fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,b);};
  const file=n=>path.join(vodkaDir,n);
  const write=(n,b)=>put(file(n),b);
  const rt='runtime/scripthook-vi/mods-folder/';
  put(path.join(repoRoot,rt,'mods/ScriptHookVI.dll'),'hook');
  put(path.join(repoRoot,rt,'mods/shvi/shvi_crash.exe'),'crash');
  put(path.join(repoRoot,rt,'extras/native_table_full.json'),'table');
  put(path.join(repoRoot,'plugin/build/auto_tracker.asi'),'one');
  for(const ext of ['ini','json']) put(path.join(repoRoot,'plugin/cpp/pickup_natives.'+ext),ext);
  const setup={runtimeMode:'vodka',vodkaDir,saveDir:''};
  return {running,repoRoot,vodkaDir,configPath,file,write,setup,opts:{...setup,repoRoot,configPath,mode:'asi'}};
}

const asi='mods/shvi/plugins/auto_tracker.asi';
const hook='mods/ScriptHookVI.dll';
const table='mods/shvi/natives/1794606036.json';
const cores=['vodka.exe','vodka-continued.exe','tequila.exe'];
const launch={'tequila.exe':{engine:'classic'},'vodka-continued.exe':{renderer:'normal'}};
for(const exe of [...cores,'suspect-classic.exe']) test(`Setup HTTP: ${exe}, preview, install, diagnose, sync, uninstall`,async t=>{
  const existing=exe==='suspect-classic.exe';
  const f=fixture(t,existing);
  f.write(exe,core());
  if(existing){f.write(hook,'hook'); f.write(table,'table');}
  if(launch[exe])f.write('launcher-config.json',JSON.stringify({launch:launch[exe],paths:{dataDir:f.file('data')}}));
  const saves=existing?'../../data/7952987A':'data/7952987A';
  f.write(saves+'/empty','');
  const srv=createServer({...f.opts,bindHost:'127.0.0.1',rootDir:f.repoRoot,httpPort:0,wsPort:0,udpPort:0,
    commandUdpPort:0,enableAutoPluginSync:false,enableSaveWatcher:false,saveDirs:[]});
  const info=await srv.start();
  t.after(()=>srv.stop());
  const origin=`http://127.0.0.1:${info.httpPort}`;
  const post=async(name,body={})=>{
    const r=await fetch(`${origin}/api/vodka/${name}`,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const json=await r.json();
    assert.ok(r.ok && json.ok,json.error||json.output);
    return json;
  };
  const {detected,config}=await post('config',{runtimeMode:'auto',vodkaDir:f.vodkaDir,setupStep:'paths'});
  if(launch[exe])assert.equal(config.saveDiscoveryDisabled,true);
  assert.equal(detected.port.exe,exe);
  assert.equal(detected.port.saveRoot,f.file(saves));
  assert.equal(detected.saveDir,'');
  const before=fs.readFileSync(f.configPath);
  const preview=await post('deploy',{dryRun:true,mode:'asi'});
  assert.ok(preview.output.includes(f.file(asi)));
  assert.doesNotMatch(preview.output,/xinput/i);
  assert.deepEqual(fs.readFileSync(f.configPath),before);
  assert.equal(fs.existsSync(f.file('mods')),existing);
  const installed=await post('deploy',{mode:'asi'});
  assert.ok(installed.env.detected.asiInstalled);
  assert.equal(fs.readFileSync(f.file(asi),'utf8'),'one');
  assert.equal(fs.readFileSync(f.file(hook),'utf8'),'hook');
  assert.equal(fs.readFileSync(f.file(table),'utf8'),'table');
  if(existing) assert.ok(!fs.existsSync(f.file('mods/shvi/shvi_crash.exe')));
  else assert.equal(fs.readFileSync(f.file('mods/shvi/shvi_crash.exe'),'utf8'),'crash');
  assert.ok(!fs.existsSync(f.file('xinput1_4.dll')));
  assert.ok((await post('diagnose')).output.includes(exe));
  fs.writeFileSync(path.join(f.repoRoot,'plugin/build/auto_tracker.asi'),'two');
  await post('deploy',{dryRun:true,mode:'asi'});
  assert.equal(fs.readFileSync(f.file(asi),'utf8'),'one');
  assert.ok(!fs.existsSync(f.file(asi+'.lootgoblin.bak')));
  assert.equal(manager.autoSyncInstalledPlugin(f.opts).status,'updated');
  assert.equal(fs.readFileSync(f.file(asi),'utf8'),'two');
  await post('uninstall');
  for(const n of [asi,hook,table]) assert.equal(fs.existsSync(f.file(n)),existing && n!==asi,n);
});

for(const [name,files] of Object.entries({
  pairedUnknown:{'tequila.exe':core(),'native/tequila.exe':core()},
  ownedButAmbiguous:{'tequila.exe':core(),[asi]:'one',[asi+'.disabled']:'two'},
  secondHost:{'tequila.exe':core(),'plugins/auto_tracker.asi':'old'},
  pairedNative:{'tequila.exe':core(),'native/plugins/auto_tracker.asi.disabled':'old'},
  direct:{'vodka-continued.exe':core(),'plugins/LootGoblinNativeLmbDirect.asi':'old'},
  retired:{'tequila.exe':core(),'mods/LootGoblinMod.asi':'other'},
  siblingService:{'tequila.exe':core(),'bin/hustler_game.dll':'other'},
  arrayConfig:{'tequila.exe':core(),'native/tequila.exe':core(),'launcher-config.json':'{"launch":{"engine":["classic"]}}'},
  caseConfig:{'tequila.exe':core(),'native/tequila.exe':core(),'launcher-config.json':'{"Launch":{"Engine":"classic"}}'},
  secondBin:{'tequila.exe':core(),'bin/plugins/auto_tracker.asi':'other'},
  mixedDarner:{'tequila.exe':core(),'darner.exe':core()},
  nativeService:{'vodka.exe':core(),'hustler_game.dll':'x'},
  noSharedHost:{'suspect-classic.exe':core()},
  mixed:{'vodka.exe':core(),'tequila.exe':core()},
  nested:{'tequila.exe':core(),'bin/larp.exe':core()},
  proxy:{'vodka-continued.exe':core(),'xinput1_4.dll':'foreign'},
  nativeDll:{'tequila.exe':core(),'tequila_native.dll':'native'},
  redirected:{'tequila.exe':core(),'launcher-config.json':'{"paths":{"modsDir":"elsewhere"}}'},
  otherCore:{'vodka-continued.exe':core(),'launcher-config.json':'{"paths":{"larpExe":"other.exe"}}'},
  launcher:{'vodka-continued-launcher.exe':core()},
  unrelated:{'other.exe':core(false),'mods/empty':''},
  loaderless:{'tequila.exe':core(false)},
  disabled:{'tequila.exe':core(),'mods/all-off.txt':''},
  native:{'tequila.exe':core(),'launcher-config.json':'{"launch":{"engine":"native"}}'},
  renderer:{'vodka-continued.exe':core(),'launcher-config.json':'{"launch":{"renderer":"native"}}'},
  conflict:{'vodka-continued.exe':core(),[hook]:'other'},
  foreign:{'tequila.exe':core(),[asi]:'other'},
})) test('No mutation: '+name,async t=>{
  const f=fixture(t);
  for(const [key,val] of Object.entries(files)) f.write(key,val);
  const before=fs.readdirSync(f.vodkaDir,{recursive:true});
  manager.saveConfig(f.setup,f.configPath);
  assert.equal((await manager.runDeploy(f.opts)).ok,false);
  assert.ok(!manager.autoSyncInstalledPlugin(f.opts).updatedFiles.length);
  await manager.runUninstall(f.opts);
  assert.deepEqual(fs.readdirSync(f.vodkaDir,{recursive:true}),before);
  for(const [key,val] of Object.entries(files)) assert.deepEqual(fs.readFileSync(f.file(key)),Buffer.from(val));
});

test('HTTP auto runner switch clears omitted old save and resets the active watcher',async t=>{
  const f=fixture(t);
  f.write('bin/larp.exe',core());
  f.write('data/7952987A/empty','');
  f.write('../old/victory.exe',core());
  f.write('../old/data/7952987A/empty','');
  const old=f.file('../old'),saveDir=f.file('../old/data/7952987A');
  manager.saveConfig({runtimeMode:'victory',vodkaDir:old,saveDir},f.configPath);
  const srv=createServer({rootDir:f.repoRoot,configPath:f.configPath,bindHost:'127.0.0.1',
    httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,enableAutoPluginSync:false,saveDirs:[saveDir]});
  const info=await srv.start();
  t.after(()=>srv.stop());
  const origin='http://127.0.0.1:'+info.httpPort;
  const watched=async()=> (await (await fetch(origin+'/api/progress')).json()).saveWatcher.watchedDirs.map(d=>d.path);
  const change=async(vodkaDir,paths={})=>{
    const r=await fetch(origin+'/api/vodka/config',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
      body:JSON.stringify({setupStep:'paths',runtimeMode:'auto',vodkaDir,...paths})});
    const result=await r.json();
    assert.ok(r.ok && result.ok,result.error);
    return result;
  };
  assert.deepEqual(await watched(),[saveDir]);
  assert.equal((await change(old)).config.saveDir,saveDir);
  const switched=await change(f.vodkaDir);
  assert.equal(switched.config.runtimeMode,'larpcity');
  assert.equal(switched.config.saveDir,'');
  assert.equal(switched.config.saveDiscoveryDisabled,true);
  assert.deepEqual(await watched(),[]);
  const candidate=f.file('data/7952987A');
  assert.equal(switched.detected.port.saveRoot,candidate);
  assert.equal((await change(old,{saveDir})).config.saveDir,saveDir);
  assert.deepEqual(await watched(),[saveDir]);
  assert.equal((await change(f.vodkaDir,{saveDir:candidate})).config.saveDir,candidate);
  assert.deepEqual(await watched(),[candidate]);
});

test('Relative dataDir never silently suggests a different story folder',t=>{
  const f=fixture(t);
  f.write('tequila.exe',core());
  for(const name of ['alternate','data']) f.write(name+'/7952987A/empty','');
  f.write('launcher-config.json',JSON.stringify({paths:{dataDir:'alternate'}}));
  assert.equal(manager.validateSetupPaths(f.setup,f.repoRoot,f.configPath).saveRoot,'');
});

test('Automatic setup resolves legacy profiles and keeps mixed or unverified engines read-only',t=>{
  for (const [file,mode] of [['bin/larp.exe','larpcity'],['victory.exe','victory'],['suspect.exe','victory']]){
    const f=fixture(t);
    f.write(file,core());
    const port=manager.validateSetupPaths({...f.setup,runtimeMode:'auto'},f.repoRoot,f.configPath);
    assert.equal(port.runtimeMode,mode);
  }
  const f=fixture(t);
  f.write('tequila.exe',core());
  f.write('native/tequila.exe',core(false));
  f.write('launcher-config.json',JSON.stringify({launch:{engine:'classic'}}));
  assert.equal(manager.validateSetupPaths({...f.setup,runtimeMode:'auto'},f.repoRoot,f.configPath).profile,'classic');
  f.write('native/plugins/auto_tracker.asi','foreign');
  assert.throws(()=>manager.validateSetupPaths({...f.setup,runtimeMode:'auto'},f.repoRoot,f.configPath),/Another tracker/);
  const split=fixture(t);
  split.write('bin/larp.exe',core());
  split.write(asi,'other');
  for(const vodkaDir of [split.vodkaDir,split.file('bin')])
    assert.throws(()=>manager.validateSetupPaths({...split.setup,vodkaDir,runtimeMode:'auto'},split.repoRoot,split.configPath),/Another tracker/);
  const shared=fixture(t,true);
  shared.write('suspect-classic.exe',core());
  shared.write(hook,'hook');
  shared.write(table,'table');
  shared.write('../../mods/ScriptHookVI.dll','second host');
  assert.throws(()=>manager.validateSetupPaths({...shared.setup,runtimeMode:'auto'},shared.repoRoot,shared.configPath),/Shared/);
  const blocked=fixture(t);
  blocked.write('vesper-demo.exe',core());
  assert.throws(()=>manager.validateSetupPaths({...blocked.setup,runtimeMode:'auto'},blocked.repoRoot,blocked.configPath),/Detected vesper-demo.exe/);
  blocked.write('darner.exe',core());
  assert.throws(()=>manager.validateSetupPaths({...blocked.setup,runtimeMode:'auto'},blocked.repoRoot,blocked.configPath),/No verified/);
});

test('Selecting bin or manual cannot bypass a conflicting sibling or discovery-only signature',async t=>{
  for (const [file,exe,mode] of [['../darner.exe','bin/larp.exe','larpcity'],['../hustler_game.dll','bin/larp.exe','larpcity'],[null,'darner-preview.exe','manual']]){
    const f=fixture(t);
    f.write(exe,core());
    const vodkaDir=path.dirname(f.file(exe));
    if(file) f.write('bin/'+file,core());
    else {f.write(hook,'hook'); f.write(table,'table');}
    const opts={...f.opts,vodkaDir,runtimeMode:mode};
    assert.throws(()=>manager.validateSetupPaths(opts,f.repoRoot,f.configPath),/Multiple|Native|No verified/);
    const before=fs.readdirSync(f.vodkaDir,{recursive:true});
    assert.equal((await manager.runDeploy(opts)).ok,false);
    assert.deepEqual(fs.readdirSync(f.vodkaDir,{recursive:true}),before);
  }
});

test('Unknown core requires explicit manual mode and exact preinstalled loader + table',async t=>{
  const f=fixture(t);
  f.write('fork.exe',core()); f.write(hook,'hook');
  const opts={...f.opts,runtimeMode:'manual'};
  assert.equal((await manager.runDeploy(opts)).ok,false);
  f.write(table,'wrong');
  assert.equal((await manager.runDeploy(opts)).ok,false);
  f.write(table,'table');
  f.write(hook,'wrong');
  assert.equal((await manager.runDeploy(opts)).ok,false);
  assert.ok(!fs.existsSync(f.file(asi)));
  f.write(hook,'hook');
  assert.equal((await manager.runDeploy(f.opts)).ok,false);
  assert.equal((await manager.runDeploy(opts)).ok,true);
  assert.ok(fs.existsSync(f.file(asi)));
  assert.ok(!fs.existsSync(f.file('mods/shvi/shvi_crash.exe')));
  await manager.runUninstall(opts);
  assert.ok(!fs.existsSync(f.file(asi)));
  assert.equal(fs.readFileSync(f.file(hook),'utf8'),'hook');
  assert.equal(fs.readFileSync(f.file(table),'utf8'),'table');
  manager.saveConfig(opts,f.configPath);
  for (const paused of [true,false]) {
    f.write(hook,'hook');
    assert.ok((await manager.runDeploy(opts)).ok);
    if (paused) manager.setPluginPaused(f.configPath,true,f.repoRoot);
    f.write(hook,'replacement');
    assert.equal((await manager.runDeploy(opts)).ok,false);
    assert.ok((await manager.runUninstall(opts)).ok);
    assert.ok(!fs.existsSync(f.file(asi+(paused?'.disabled':''))));
    assert.equal(fs.readFileSync(f.file(hook),'utf8'),'replacement');
  }
});

test('VIctory with an existing root mods tree never installs a second proxy in bin',async t=>{
  const f=fixture(t),opts={...f.opts,runtimeMode:'victory'};
  f.write('bin/victory.exe',core()); f.write('mods/keep','user');
  manager.saveConfig(opts,f.configPath);
  assert.ok((await manager.runDeploy(opts)).ok);
  assert.ok((await manager.runDiagnose(opts)).ok);
  assert.ok(fs.existsSync(f.file(asi)));
  assert.deepEqual(fs.readdirSync(f.file('bin')),['victory.exe']);
  f.write('bin/xinput1_4.dll','other');
  assert.match((await manager.runDeploy(opts)).output,/Ambiguous/);
  fs.unlinkSync(f.file('bin/xinput1_4.dll'));
  assert.ok((await manager.runUninstall(opts)).ok);
  assert.deepEqual(fs.readdirSync(f.file('bin')),['victory.exe']);
  assert.ok(!fs.existsSync(f.file(asi)));
});

for (const exe of cores) test(`${exe}: preserve foreign replacement, its backups and runtime`,async t=>{
  const f=fixture(t);
  f.write(exe,core());
  manager.saveConfig(f.setup,f.configPath);
  assert.ok((await manager.runDeploy(f.opts)).ok);
  f.write(asi,'other'); f.write(asi+'.lootgoblin.bak','previous');
  assert.equal((await manager.runDeploy(f.opts)).ok,false);
  assert.equal(manager.autoSyncInstalledPlugin(f.opts).updatedFiles.length,0);
  assert.ok((await manager.runUninstall(f.opts)).ok);
  for(const [name,value] of [[asi,'other'],[asi+'.lootgoblin.bak','previous'],[hook,'hook'],[table,'table']])
    assert.equal(fs.readFileSync(f.file(name),'utf8'),value);
});

test('Changing the sole core cannot switch an installed host to legacy management',async t=>{
  const f=fixture(t);
  f.write('tequila.exe',core());
  manager.saveConfig(f.setup,f.configPath);
  assert.ok((await manager.runDeploy(f.opts)).ok);
  fs.renameSync(f.file('tequila.exe'),f.file('vodka.exe'));
  assert.equal((await manager.runDeploy(f.opts)).ok,false);
  assert.equal((await manager.runUninstall(f.opts)).ok,false);
  assert.equal(manager.autoSyncInstalledPlugin(f.opts).updatedFiles.length,0);
  assert.equal(fs.readFileSync(f.file(asi),'utf8'),'one');
});

for(const exe of cores.slice(1)) test(`${exe} blocks deploy, sync, pause and uninstall`,async t=>{
  const f=fixture(t);
  f.write(exe,core());
  f.write(exe.replace('.exe','-launcher.exe'),core(false));
  const images=f.running;
  images.mock.mockImplementation(()=>['other.exe']);
  manager.saveConfig(f.setup,f.configPath);
  assert.ok((await manager.runDeploy(f.opts)).ok);
  fs.writeFileSync(path.join(f.repoRoot,'plugin/build/auto_tracker.asi'),'two');
  for (const active of [exe,exe.replace('.exe','-launcher.exe')]) {
    images.mock.mockImplementation(()=>[active.toUpperCase()]);
    const blocked=await manager.runDeploy(f.opts);
    assert.equal(blocked.ok,false);
    assert.match(blocked.output,/close/i);
    assert.equal(manager.autoSyncInstalledPlugin(f.opts).status,'locked');
    assert.throws(()=>manager.setPluginPaused(f.configPath,true,f.repoRoot),/close/i);
    assert.equal((await manager.runUninstall(f.opts)).ok,false);
    assert.equal(fs.readFileSync(f.file(asi),'utf8'),'one');
  }
  images.mock.mockImplementation(()=>[]);
  assert.equal(manager.autoSyncInstalledPlugin(f.opts).status,'updated');
  f.write(exe==='tequila.exe'?'vodka-continued.exe':'tequila.exe',core());
  const before=fs.readFileSync(f.configPath);
  assert.equal((await manager.runDeploy({...f.opts,dryRun:true})).ok,false);
  assert.equal((await manager.runUninstall(f.opts)).ok,false);
  assert.throws(()=>manager.setPluginPaused(f.configPath,true,f.repoRoot),/Multiple/);
  assert.deepEqual(fs.readFileSync(f.configPath),before);
  assert.equal(fs.readFileSync(f.file(asi),'utf8'),'two');
});

function brokenImages() {
  return [128,132,152,512,526].map(i=>{const b=core();b[i]=0;return b;});
}
for (const exe of cores.slice(1)) test(`${exe}: require PE signature, AMD64, PE32+ and both markers`,async t=>{
  const f=fixture(t);
  for (const b of brokenImages()) {
    f.write(exe,b);
    for (const dryRun of [false,true]) assert.match((await manager.runDeploy({...f.opts,dryRun})).output,/loader evidence/);
    assert.deepEqual(fs.readdirSync(f.vodkaDir),[exe]);
  }
});

test('Hosted rollback on receipt failure; edited files and identical preinstalled dependencies survive uninstall',async t=>{
  const f=fixture(t);
  f.write('tequila.exe',core()); f.write(hook,'hook'); f.write(table,'table');
  manager.saveConfig(f.setup,f.configPath);
  const bad={...f.opts,configPath:f.file('missing/config.json')};
  assert.equal((await manager.runDeploy(bad)).ok,false);
  assert.ok(!fs.existsSync(f.file(asi)));
  assert.ok((await manager.runDeploy(f.opts)).ok);
  f.write(asi,'externally changed');
  assert.equal(manager.autoSyncInstalledPlugin({...f.opts}).updatedFiles.length,0);
  assert.ok((await manager.runUninstall(f.opts)).ok);
  for (const [file,value] of [[asi,'externally changed'],[hook,'hook'],[table,'table']])
    assert.equal(fs.readFileSync(f.file(file),'utf8'),value);
});

test('A failed staging unlink cannot leave an active unreceipted plugin',async t=>{
  const f=fixture(t);
  f.write('tequila.exe',core());
  // Rollback must preserve pre-existing directories and remove its own.
  fs.mkdirSync(path.dirname(f.file(asi)),{recursive:true});
  const unlink=fs.unlinkSync;
  let injected=false;
  t.mock.method(fs,'unlinkSync',file=>{
    if(!injected && file.startsWith(f.file(asi)+'.lootgoblin.') && file.endsWith('.tmp')){
      injected=true;
      throw Error('Simulated staging unlink failure');
    }
    return unlink(file);
  });
  const result=await manager.runDeploy(f.opts);
  assert.ok(injected,result.output);
  assert.equal(result.ok,false);
  assert.ok(!fs.existsSync(f.file(asi)));
  assert.deepEqual(fs.readdirSync(path.dirname(f.file(asi))),[]);
});

for(const fault of ['short write','disk full','concurrent edit','failed receipt']) test('Hosted staged replacement: '+fault,async t=>{
  const f=fixture(t),dst=f.file(asi);
  f.write('tequila.exe',core());
  manager.saveConfig(f.setup,f.configPath);
  assert.ok((await manager.runDeploy(f.opts)).ok);
  const old=fs.readFileSync(f.configPath);
  const original=fs.statSync(dst,{bigint:true}).ino;
  fs.writeFileSync(path.join(f.repoRoot,'plugin/build/auto_tracker.asi'),'new plugin');
  const write=fs.writeFileSync,rename=fs.renameSync;
  let injected=false;
  t.mock.method(fs,'writeFileSync',(file,bytes,...args)=>{
    if (fault==='failed receipt' || String(bytes)!=='new plugin') return write(file,bytes,...args);
    injected=true;
    if(fault==='concurrent edit'){
      write(file,bytes,...args);
      write(dst,'foreign');
      return;
    }
    write(file,'n',...args);
    if(fault==='disk full') throw Error('disk full');
  });
  t.mock.method(fs,'renameSync',(from,to)=>{
    if(to===f.configPath && fault==='failed receipt'){injected=true;throw Error('receipt failed');}
    return rename(from,to);
  });
  const result=await manager.runDeploy(f.opts);
  assert.ok(injected,result.output);
  assert.equal(result.ok,false);
  assert.equal(fs.readFileSync(dst,'utf8'),fault==='concurrent edit'?'foreign':'one');
  assert.equal(fs.statSync(dst,{bigint:true}).ino,original);
  assert.deepEqual(fs.readFileSync(f.configPath),old);
  assert.ok(!fs.readdirSync(path.dirname(dst)).some(n=>/\.(tmp|undo)$/.test(n)));
  t.mock.restoreAll();
  t.mock.method(require('../port_resolver'),'runningImages',()=>[]);
  assert.equal((await manager.runDeploy(f.opts)).ok,fault!=='concurrent edit');
});

test('Failed upgrade restores matching writes, preserves concurrent replacements and original receipts',async t=>{
  const f=fixture(t);
  f.write('vodka-continued.exe',core());
  manager.saveConfig(f.setup,f.configPath);
  assert.ok((await manager.runDeploy(f.opts)).ok);
  const old=fs.readFileSync(f.configPath);
  fs.writeFileSync(path.join(f.repoRoot,'plugin/build/auto_tracker.asi'),'two');
  fs.writeFileSync(path.join(f.repoRoot,'plugin/cpp/pickup_natives.ini'),'new settings');
  const ini=f.file('mods/shvi/plugins/pickup_natives.ini');
  const rename=fs.renameSync;
  t.mock.method(fs,'renameSync',(from,to)=>{
    if(to!==f.configPath)return rename(from,to);
    fs.writeFileSync(ini,'foreign edit');
    throw Error('Simulated receipt save failure');
  });
  const result=await manager.runDeploy(f.opts);
  assert.equal(result.ok,false);
  assert.match(result.output,/Rollback: Changed/);
  assert.equal(fs.readFileSync(ini,'utf8'),'foreign edit');
  assert.equal(fs.readFileSync(f.file(asi),'utf8'),'one');
  assert.deepEqual(fs.readFileSync(f.configPath),old);
});

test('Hosted upgrade recognizes its own older hook and refuses an edited native table',async t=>{
  const f=fixture(t);
  f.write('tequila.exe',core());
  manager.saveConfig(f.setup,f.configPath);
  assert.ok((await manager.runDeploy(f.opts)).ok);
  fs.writeFileSync(path.join(f.repoRoot,'runtime/scripthook-vi/mods-folder/mods/ScriptHookVI.dll'),'new hook');
  assert.equal(manager.autoSyncInstalledPlugin(f.opts).status,'updated');
  assert.equal(fs.readFileSync(f.file(hook),'utf8'),'new hook');
  f.write(table,'third party');
  const {detected}=manager.detectVodkaEnvironment(f.configPath,f.repoRoot);
  assert.equal(detected.asiInstalled,false);
  assert.equal(detected.port.canInstall,false);
  assert.equal((await manager.runDiagnose(f.opts)).ok,false);
  assert.equal((await manager.runDeploy(f.opts)).ok,false);
  assert.equal(fs.readFileSync(f.file(table),'utf8'),'third party');
});

const ps=(file,args)=>cp.spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',file,...args],{
  env:{...process.env,PSModulePath:path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/Modules')},encoding:'utf8'});
test('Windows: Full portable scripts exercise the same resolver and receipts',t=>{
  if (process.platform!=='win32') return;
  const f=fixture(t);
  for (const name of ['server/port_resolver.js','server/vodka_manager.js','scripts/deploy.ps1','scripts/diagnose.ps1',
    'scripts/uninstall.ps1','scripts/port-resolver.ps1','scripts/ports.json']) {
    const dst=path.join(f.repoRoot,name);
    fs.mkdirSync(path.dirname(dst),{recursive:true});
    fs.copyFileSync(path.resolve(__dirname,'../..',name),dst);
    if(name==='server/port_resolver.js') {
      // Only the copied fixture module: simulate a closed runner, without touching live processes.
      const marker='module.exports.checkTrackerRoots=checkTrackerRoots;';
      const source=fs.readFileSync(dst,'utf8');
      assert.ok(source.includes(marker));
      fs.writeFileSync(dst,source.replace(marker,marker+'\nmodule.exports.runningImages=()=>[];'));
    }
  }
  const run=(script,...args)=>{
    const r=ps(path.join(f.repoRoot,'scripts',script+'.ps1'),args);
    assert.equal(r.status,0,r.stdout+r.stderr);
    return r.stdout;
  };
  for (const exe of cores.slice(1)) {
    f.write(exe,core());
    assert.match(run('deploy','-RunnerDir',f.vodkaDir,'-DryRun'),/DRY-RUN/);
    assert.ok(!fs.existsSync(f.file(asi)));
    run('deploy','-RunnerDir',f.vodkaDir);
    assert.ok(run('diagnose','-RunnerDir',f.vodkaDir).includes(exe));
    run('uninstall','-RuntimeDir',f.vodkaDir,'-Silent');
    assert.ok(!fs.existsSync(f.file(asi)));
    fs.rmSync(f.vodkaDir,{recursive:true});
  }
});

test('Windows: packaged Lite Install.cmd and Setup.ps1 use the same targets',t=>{
  if(process.platform!=='win32')return;
  const f=fixture(t,true), lite=packagedFixture(f);
  const check=()=>cp.spawnSync('cmd.exe',['/d','/s','/c',`""${lite}\\Install.cmd" -CheckOnly "${f.vodkaDir}""`],
    {windowsVerbatimArguments:true,encoding:'utf8'});
  const install=(...args)=>ps(path.join(lite,'Setup.ps1'),['-GameDir',f.vodkaDir,...args]);
  for(const exe of [...cores,'larp.exe','victory.exe','suspect.exe','suspect-classic.exe']){
    if(exe==='suspect-classic.exe'){
      f.write(hook,'shvi\\ScriptHookVI.dll');
      f.write(table,'shvi\\natives\\1794606036.json');
    }
    f.write(exe,core());
    if(launch[exe])f.write('launcher-config.json',JSON.stringify({launch:launch[exe]}));
    const before=fs.readdirSync(f.vodkaDir);
    const result=check();
    assert.equal(result.status,0,result.stderr);
    assert.ok(result.stdout.includes(f.file(exe==='larp.exe'?asi.slice(5):asi)));
    assert.deepEqual(fs.readdirSync(f.vodkaDir),before);
    if(launch[exe]){
      for(const active of [exe,exe.replace('.exe','-launcher.exe')]){
        const blocked=cp.spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-Command',
          `& $env:QA_SETUP -GameDir $env:QA_DIR`],
          {env:{...process.env,QA_SETUP:path.join(lite,'Setup.ps1'),QA_DIR:f.vodkaDir,QA_ACTIVE_RUNNER:active.slice(0,-4)},encoding:'utf8'});
        assert.equal(blocked.status,1);
        assert.match(blocked.stderr,/Close the game/);
        assert.deepEqual(fs.readdirSync(f.vodkaDir),before);
      }
    }
    const reports=()=>fs.readdirSync(lite).filter(n=>/^Lite-install-.+\.txt$/.test(n));
    const prior=reports();
    const installed=install();
    assert.equal(installed.status,0,installed.stderr);
    const added=reports().filter(n=>!prior.includes(n));
    assert.equal(added.length,1);
    assert.ok(fs.readFileSync(path.join(lite,added[0]),'utf8').includes('auto_tracker.asi'));
    assert.ok(fs.existsSync(f.file(exe==='larp.exe'?asi.slice(5):asi)));
    if(exe!=='larp.exe') {
      for (const [dst,src] of [[hook,'shvi\\ScriptHookVI.dll'],[table,'shvi\\natives\\1794606036.json'],
        ['mods/shvi/shvi_crash.exe','shvi\\shvi_crash.exe'],[asi,'shvi\\plugins\\auto_tracker.asi']])
        if(exe==='suspect-classic.exe' && dst.endsWith('shvi_crash.exe'))assert.ok(!fs.existsSync(f.file(dst)));
        else assert.equal(fs.readFileSync(f.file(dst),'utf8'),src);
      assert.equal(fs.existsSync(f.file('xinput1_4.dll')),false);
      assert.equal(fs.existsSync(f.file('mods/auto_tracker.asi')),false);
    }
    const again=check();
    assert.equal(again.status,0,again.stderr);
    assert.equal(again.stdout.trim(),'');
    assert.equal(reports().length,prior.length+1);
    fs.rmSync(f.vodkaDir,{recursive:true});
  }
  for(const [files,why] of [
    [{'tequila-launcher.exe':core()},/runner core/],
    [{'tequila.exe':core(),'native/tequila.exe':core()},/Native/],
    [{'tequila.exe':core(),'native/plugins/auto_tracker.asi':'old'},/tracker/i],
    [{'tequila.exe':core(),'plugins/auto_tracker.asi.disabled':'old'},/tracker/i],
    [{'larp.exe':core(),'vise_core.dll':'foreign'},/VISE/],
    [{'larp.exe':core(),[hook]:'foreign'},/loader/],
    [{'larp.exe':core(),'plugins/shvi/ScriptHookVI.dll':'foreign'},/loader/],
    [{'vodka.exe':core(),'plugins/LootGoblinScriptHookVI.asi':'foreign'},/loader/],
    [{'vodka.exe':core(),'shvi/ScriptHookVI.dll':'foreign'},/loader/],
    [{'vodka.exe':core(),'plugins/LootGoblinScriptHookVI.asi.disabled':'foreign'},/loader/],
    [{'victory.exe':core(),'plugins/LootGoblinScriptHookVI.asi':'foreign'},/loader/],
    [{'tequila.exe':core(),'plugins/shvi/ScriptHookVI.dll':'foreign'},/loader/],
    [{'tequila.exe':core(),'mods/LootGoblinMod.asi':'old'},/tracker/i],
    [{'tequila.exe':core(),'bin/hustler_game.dll':'x'},/Native/],
    [{'tequila.exe':core(),'native/tequila.exe':core(),'launcher-config.json':'{"launch":{"engine":["classic"]}}'},/config|Native/],
    [{'tequila.exe':core(),'native/tequila.exe':core(),'launcher-config.json':'{"Launch":{"Engine":"classic"}}'},/config|Native/],
    [{'tequila.exe':core(),'bin/plugins/auto_tracker.asi':'other'},/tracker/i],
    [{'tequila.exe':core(),'darner.exe':core()},/Multiple/],
    [{'suspect-classic.exe':core()},/matching/],
    [{'suspect-native.exe':core()},/Native/],
    [{'vesper-demo.exe':core()},/Detected vesper-demo/],
    [{'larp.exe':core(),'hustler_game.dll':'x'},/Native/],
    [{'tequila.exe':core(),'vodka.exe':core()},/Multiple/],
    [{'tequila.exe':core(),'bin/larp.exe':core()},/Multiple/],
    [{'vodka-continued.exe':core(),'xinput1_4.dll':'other'},/proxy/],
    [{'tequila.exe':core(),'tequila_native.dll':'other'},/Native/],
    [{'vodka-continued.exe':core(),'launcher-config.json':'{"paths":{"larpExe":"other.exe"}}'},/different runner/],
    [{'tequila.exe':core(),'launcher-config.json':'{"launch":{"engine":"native"}}'},/Native/],
    [{'vodka-continued.exe':core(),'launcher-config.json':'{"launch":{"renderer":"native"}}'},/Native/],
    [{'tequila.exe':core(),'mods/all-off.txt':''},/Mods disabled/],
    [{'tequila.exe':core(),[hook]:'other'},/Existing file differs/],
    ...['larp.exe','vodka.exe'].map(exe=>[{[exe]:Buffer.alloc(0)},/Invalid x64 runner/]),
    ...cores.slice(1).flatMap(exe=>brokenImages().map(b=>[{[exe]:b},/loader evidence/]))
  ]) {
    for(const [name,value] of Object.entries(files))f.write(name,value);
    const before=fs.readdirSync(f.vodkaDir,{recursive:true});
    for(const r of [check(),install()]){
      assert.equal(r.status,1,r.stderr);
      assert.match(r.stderr+r.stdout,why);
      assert.deepEqual(fs.readdirSync(f.vodkaDir,{recursive:true}),before);
      for (const [n,v] of Object.entries(files)) assert.deepEqual(fs.readFileSync(f.file(n)),Buffer.from(v));
    }
    fs.rmSync(f.vodkaDir,{recursive:true});
  }
  if(process.env.LGT_MIGRATED_ASI && process.env.LGT_VISE_FIXTURE_ROOT){
    const old=fs.readFileSync(process.env.LGT_MIGRATED_ASI);
    f.write('vodka-continued.exe',core());
    f.write('xinput1_4.dll',fs.readFileSync(path.join(process.env.LGT_VISE_FIXTURE_ROOT,'xinput1_4.dll')));
    f.write('vise_core.dll',fs.readFileSync(path.join(process.env.LGT_VISE_FIXTURE_ROOT,'vise_core.dll')));
    const proxy=fs.readFileSync(f.file('xinput1_4.dll')),vise=fs.readFileSync(f.file('vise_core.dll'));
    f.write(asi,old); f.write('mods/shvi/plugins/pickup_natives.ini','custom ini');
    f.write('mods/shvi/plugins/pickup_natives.json','{"custom":true}');
    f.write(hook,'shvi\\ScriptHookVI.dll'); f.write(table,'shvi\\natives\\1794606036.json');
    f.write('scripts/auto_tracker.luau','copied Luau');
    const before=fs.readdirSync(f.vodkaDir,{recursive:true}).sort();
    const planned=check(); assert.equal(planned.status,0,planned.stderr+planned.stdout);
    assert.deepEqual(fs.readdirSync(f.vodkaDir,{recursive:true}).sort(),before);
    const migrated=install(); assert.equal(migrated.status,0,migrated.stderr+migrated.stdout);
    assert.equal(fs.readFileSync(f.file(asi),'utf8'),'shvi\\plugins\\auto_tracker.asi');
    const bak=fs.readdirSync(path.dirname(f.file(asi))).find(n=>/^auto_tracker\.asi\.lootgoblin\..+\.bak$/.test(n));
    assert.ok(bak); assert.deepEqual(fs.readFileSync(path.join(path.dirname(f.file(asi)),bak)),old);
    assert.equal(fs.readFileSync(f.file('mods/shvi/plugins/pickup_natives.ini'),'utf8'),'custom ini');
    assert.equal(fs.readFileSync(f.file('mods/shvi/plugins/pickup_natives.json'),'utf8'),'{"custom":true}');
    assert.deepEqual(fs.readFileSync(f.file('xinput1_4.dll')),proxy);
    assert.deepEqual(fs.readFileSync(f.file('vise_core.dll')),vise);
    assert.equal(fs.readFileSync(f.file('scripts/auto_tracker.luau'),'utf8'),'copied Luau');
    assert.equal(check().status,0);
    f.write(asi,'foreign replacement'); assert.equal(install().status,1);
    assert.equal(fs.readFileSync(f.file(asi),'utf8'),'foreign replacement');
    fs.rmSync(f.vodkaDir,{recursive:true});
  }
  f.write('darner.exe',core()); f.write('bin/larp.exe',core());
  for(const args of [[],['-CheckOnly']]){
    const result=ps(path.join(lite,'Setup.ps1'),['-GameDir',f.file('bin'),...args]);
    assert.equal(result.status,1);
    assert.match(result.stderr,/Multiple/);
    assert.deepEqual(fs.readdirSync(f.file('bin')),['larp.exe']);
  }
  fs.rmSync(f.vodkaDir,{recursive:true});
  f.write('darner-preview.exe',core()); f.write(hook,'shvi\\ScriptHookVI.dll'); f.write(table,'shvi\\natives\\1794606036.json');
  const blocked=install('-Mode','Manual');
  assert.equal(blocked.status,1);
  assert.match(blocked.stderr,/No verified/);
  assert.ok(!fs.existsSync(f.file(asi)));
  fs.rmSync(f.vodkaDir,{recursive:true});
  f.write('fork.exe',core()); f.write(hook,'shvi\\ScriptHookVI.dll'); f.write(table,'shvi\\natives\\1794606036.json');
  assert.equal(check().status,1);
  assert.equal(install('-Mode','Manual').status,0);
  assert.ok(fs.existsSync(f.file(asi)));
  assert.ok(!fs.existsSync(f.file('mods/shvi/shvi_crash.exe')));
});

test('Issue #30: Full HTTP migration of exact copied published ASI and official VISE',{skip:!process.env.LGT_MIGRATED_ASI||!process.env.LGT_VISE_FIXTURE_ROOT},async t=>{
  const f=fixture(t);
  const old=fs.readFileSync(process.env.LGT_MIGRATED_ASI);
  const proxy=fs.readFileSync(path.join(process.env.LGT_VISE_FIXTURE_ROOT,'xinput1_4.dll'));
  const vise=fs.readFileSync(path.join(process.env.LGT_VISE_FIXTURE_ROOT,'vise_core.dll'));
  f.write('vodka-continued.exe',core()); f.write('xinput1_4.dll',proxy); f.write('vise_core.dll',vise);
  f.write(asi,old); f.write(hook,'hook'); f.write(table,'table');
  f.write('mods/shvi/plugins/pickup_natives.ini','custom ini');
  f.write('mods/shvi/plugins/pickup_natives.json','{"custom":true}');
  f.write('scripts/auto_tracker.luau','copied Luau');
  const srv=createServer({...f.opts,bindHost:'127.0.0.1',rootDir:f.repoRoot,httpPort:0,wsPort:0,udpPort:0,
    commandUdpPort:0,enableAutoPluginSync:false,enableSaveWatcher:false,saveDirs:[]});
  const info=await srv.start();t.after(()=>srv.stop());
  const origin=`http://127.0.0.1:${info.httpPort}`;
  const post=async(name,body={})=>{
    const r=await fetch(`${origin}/api/vodka/${name}`,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const json=await r.json();assert.ok(r.ok && json.ok,json.error||json.output);return json;
  };
  const {detected}=await post('config',{runtimeMode:'vodka',vodkaDir:f.vodkaDir,setupStep:'paths'});
  assert.equal(detected.port.canInstall,true,detected.port.reason);
  const planned=await post('deploy',{dryRun:true,mode:'asi'});assert.match(planned.output,/DRY-RUN/);
  assert.deepEqual(fs.readFileSync(f.file(asi)),old);assert.ok(!fs.existsSync(f.file(asi+'.lootgoblin.bak')));
  const result=await post('deploy',{mode:'asi'});assert.ok(result.env.detected.asiInstalled);
  assert.equal(fs.readFileSync(f.file(asi),'utf8'),'one');
  assert.deepEqual(fs.readFileSync(f.file(asi+'.lootgoblin.bak')),old);
  await post('uninstall');
  for(const [name,value] of [[hook,'hook'],[table,'table'],['scripts/auto_tracker.luau','copied Luau'],
    ['mods/shvi/plugins/pickup_natives.ini','custom ini'],['mods/shvi/plugins/pickup_natives.json','{"custom":true}']]) assert.equal(fs.readFileSync(f.file(name),'utf8'),value);
  assert.deepEqual(fs.readFileSync(f.file('xinput1_4.dll')),proxy);
  assert.deepEqual(fs.readFileSync(f.file('vise_core.dll')),vise);
  assert.deepEqual(fs.readFileSync(f.file(asi+'.lootgoblin.bak')),old);
});

test('Concurrent Full installs preserve both receipts and independent settings', {timeout:30000}, async t=>{
  const f=fixture(t);
  const childProgram = [
    "const m=require(process.argv[1]);",
    "require(process.argv[2]).runningImages=()=>[];",
    "process.once('message',async ({action,opts})=>{",
    "try { const r=action==='config'?m.saveConfig({guideVersion:'parallel',autoOpenBrowser:false},opts.configPath):await m.runDeploy(opts);",
    "process.send({ok:action==='config'?true:r.ok,output:r.output},()=>process.disconnect());",
    "} catch(e){process.send({ok:false,output:e.message},()=>process.disconnect());}",
    "}); process.send('ready');"
  ].join('\n');
  const managerPath=require.resolve('../vodka_manager'), portsPath=require.resolve('../port_resolver');
  async function race(ops) {
    const children=ops.map(op=>{
      const child=cp.spawn(process.execPath,['-e',childProgram,managerPath,portsPath],
        {stdio:['ignore','ignore','pipe','ipc'],windowsHide:true});
      const ready=new Promise((resolve,reject)=>{
        child.once('error',reject); child.once('exit',code=>reject(Error('worker exited '+code)));
        child.once('message',value=>value==='ready'?resolve():reject(Error('unexpected readiness')));
      });
      return {child,ready,op};
    });
    try {
      await Promise.all(children.map(x=>x.ready));
      return await Promise.all(children.map(({child,op})=>new Promise((resolve,reject)=>{
        child.once('message',resolve); child.once('exit',code=>reject(Error('worker exited '+code)));
        child.send(op);
      })));
    } finally {for(const {child} of children) if(child.connected) child.disconnect();}
  }
  for(const reversed of [false,true]) {
    const paths=['a','b'].map(n=>f.file(n+Number(reversed)));
    const opts=paths.map(vodkaDir=>{
      fs.mkdirSync(vodkaDir,{recursive:true});
      fs.writeFileSync(path.join(vodkaDir,'tequila.exe'),core());
      return {...f.opts,vodkaDir};
    });
    const results=await race([...opts.map(o=>({action:'deploy',opts:o})),{action:'config',opts:opts[0]}]);
    assert.ok(results.every(r=>r.ok),JSON.stringify(results));
    assert.equal(manager.loadConfig(f.configPath).guideVersion,'parallel');
    assert.equal(manager.loadConfig(f.configPath).autoOpenBrowser,false);
    for(const o of (reversed?[...opts].reverse():opts)) {
      const result=await manager.runUninstall(o);
      assert.ok(result.ok,result.output);
      assert.equal(result.removed.length,11,result.output);
      assert.ok(!fs.existsSync(path.join(o.vodkaDir,asi)));
    }
    assert.deepEqual(manager.loadConfig(f.configPath).ownedRuntimeFiles,{});
    assert.ok(!fs.existsSync(f.configPath+'.lgt-write.lock'));
  }
  f.write('tequila.exe',core());
  const same=await race([{action:'deploy',opts:f.opts},{action:'deploy',opts:f.opts}]);
  assert.ok(same.every(r=>r.ok),JSON.stringify(same));
  assert.equal((await manager.runUninstall(f.opts)).removed.length,11);
});

test('A foreign configuration lock is never removed or bypassed',{timeout:15000},async t=>{
  const f=fixture(t); f.write('tequila.exe',core());
  const lock=f.configPath+'.lgt-write.lock';
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock,'owner.txt'),'unknown owner');
  const result=await manager.runDeploy(f.opts);
  assert.equal(result.ok,false);
  assert.match(result.output,/configuration is locked/);
  assert.equal(fs.readFileSync(path.join(lock,'owner.txt'),'utf8'),'unknown owner');
  assert.ok(!fs.existsSync(f.configPath));
  assert.ok(!fs.existsSync(f.file(asi)));
});

test('VIctory child selection refuses parent-hosted mods without writing a proxy',async t=>{
  const f=fixture(t);f.write('bin/victory.exe',core());f.write(hook,'hook');
  const opts={...f.opts,runtimeMode:'victory',vodkaDir:f.file('bin')};
  const r=await manager.runDeploy(opts);
  assert.equal(r.ok,false);
  assert.match(r.output,/parent runner folder/);
  assert.deepEqual(fs.readdirSync(f.file('bin')),['victory.exe']);
  assert.ok(!fs.existsSync(f.file(asi)));
});

test('Legacy runner refuses partial VISE even with the bundled proxy',async t=>{
  const f=fixture(t); f.write('larp.exe',core()); f.write('xinput1_4.dll','own proxy');
  f.write('vise_core.dll','foreign VISE core');
  const bundled=path.join(f.repoRoot,'runtime/scripthook-vi/runner/runner/xinput1_4.dll');
  fs.mkdirSync(path.dirname(bundled),{recursive:true});fs.writeFileSync(bundled,'own proxy');
  const r=await manager.runDeploy({...f.opts,runtimeMode:'larpcity'});
  assert.equal(r.ok,false);
  assert.match(r.output,/conflict/);
  assert.equal(fs.readFileSync(f.file('xinput1_4.dll'),'utf8'),'own proxy');
  assert.equal(fs.readFileSync(f.file('vise_core.dll'),'utf8'),'foreign VISE core');
  assert.ok(!fs.existsSync(f.file('shvi/plugins/auto_tracker.asi')));
});

test('Disabled legacy VISE bridge is preserved; no second loader added',async t=>{
  const f=fixture(t);f.write('larp.exe',core());
  f.write('plugins/LootGoblinScriptHookVI.asi.disabled','foreign bridge');
  const r=await manager.runDeploy({...f.opts,runtimeMode:'larpcity'});
  assert.equal(r.ok,false);
  assert.match(r.output,/Another tracker location/);
  assert.equal(fs.readFileSync(f.file('plugins/LootGoblinScriptHookVI.asi.disabled'),'utf8'),'foreign bridge');
  assert.ok(!fs.existsSync(f.file('xinput1_4.dll')));
});

for (const raw of ['{"ownedRuntimeFiles":','[]','null','"settings"','{"ownedRuntimeFiles":[]}','{"ownedRuntimeFiles":null}']) {
  test('Malformed Full config is preserved: '+raw,async t=>{
    const f=fixture(t);f.write('tequila.exe',core());fs.writeFileSync(f.configPath,raw);
    const install=await manager.runDeploy(f.opts);
    assert.equal(install.ok,false);assert.match(install.output,/configuration is invalid or unreadable/);
    assert.equal(fs.readFileSync(f.configPath,'utf8'),raw);
    assert.ok(!fs.existsSync(f.file(asi)));
    assert.throws(()=>manager.saveConfig({guideVersion:'x'},f.configPath),/configuration is invalid or unreadable/);
    assert.equal(fs.readFileSync(f.configPath,'utf8'),raw);
    assert.ok(!fs.existsSync(f.configPath+'.lgt-write.lock'));
  });
}
test('Malformed Full config stops uninstall, auto-sync and pause without mutating files',async t=>{
  const f=fixture(t);f.write('tequila.exe',core());
  manager.saveConfig(f.setup,f.configPath);
  assert.ok((await manager.runDeploy(f.opts)).ok);
  const old=fs.readFileSync(f.file(asi));
  fs.writeFileSync(f.configPath,'{"ownedRuntimeFiles":');
  fs.writeFileSync(path.join(f.repoRoot,'plugin/build/auto_tracker.asi'),'new payload');
  assert.equal((await manager.runUninstall(f.opts)).ok,false);
  assert.equal(manager.autoSyncInstalledPlugin(f.opts).ok,false);
  assert.throws(()=>manager.setPluginPaused(f.configPath,true,f.repoRoot),/configuration is invalid/);
  assert.equal(fs.readFileSync(f.configPath,'utf8'),'{"ownedRuntimeFiles":');
  assert.deepEqual(fs.readFileSync(f.file(asi)),old);
  assert.ok(!fs.existsSync(f.file(asi+'.disabled')));
});
for (const [label,exe,selection,markers] of [
  ['hosted child proxy','tequila.exe','',['bin/xinput1_4.dll','bin/shvi/ScriptHookVI.dll']],
  ['hosted child mods','tequila.exe','',['bin/mods/ScriptHookVI.dll']],
  ['VIctory child hosted','bin/victory.exe','',['mods/keep','bin/mods/ScriptHookVI.dll']],
  ['legacy parent hosted','bin/larp.exe','bin',['mods/ScriptHookVI.dll']],
  ['legacy disabled parent bridge','bin/larp.exe','bin',['plugins/LootGoblinScriptHookVI.asi.disabled']]
]) {
  test('Reject an alternate loader: '+label,async t=>{
    const f=fixture(t); f.write(exe,core());
    for(const n of markers)f.write(n,'foreign');
    const opts={...f.opts,runtimeMode:'auto',vodkaDir:selection?f.file(selection):f.vodkaDir};
    const port=require('../port_resolver').resolvePort('auto',opts.vodkaDir);
    assert.equal(port.canInstall,false);assert.match(port.reason,/Another loader location/);
    for(const n of markers)assert.equal(fs.readFileSync(f.file(n),'utf8'),'foreign');
    assert.ok(!fs.existsSync(f.file(asi)));
    assert.ok(!fs.existsSync(f.file('bin/shvi/plugins/auto_tracker.asi')));
    assert.ok(!fs.existsSync(f.configPath));
  });
}
test('After successful installation, a failed lock cleanup reports success with warning',async t=>{
  const f=fixture(t);f.write('tequila.exe',core());
  const lock=f.configPath+'.lgt-write.lock', original=fs.rmdirSync;
  const mock=t.mock.method(fs,'rmdirSync',(file,...args)=>{
    if(file===lock)throw Object.assign(Error('simulated lock sharing violation'),{code:'EPERM'});
    return original(file,...args);
  });
  const result=await manager.runDeploy(f.opts);
  mock.mock.restore();
  assert.ok(result.ok,result.output);assert.match(result.lockWarning,/lock cleanup failed/);
  assert.ok(fs.existsSync(f.file(asi)));assert.ok(fs.existsSync(lock));
  assert.equal(Object.keys(manager.loadConfig(f.configPath).ownedRuntimeFiles).length,11);
  // This is the exact empty lock of the fixture, once its simulated denial is removed.
  original(lock);
  const uninstalled=await manager.runUninstall(f.opts);
  assert.ok(uninstalled.ok,uninstalled.output);assert.equal(uninstalled.removed.length,11);
});

test('A valid UTF-8 BOM tracker configuration keeps existing user fields and installs normally',async t=>{
  const f=fixture(t);f.write('tequila.exe',core());
  fs.writeFileSync(f.configPath,'\uFEFF'+JSON.stringify({guideVersion:'existing',anotherSetting:'preserve'}),'utf8');
  assert.equal(manager.loadConfig(f.configPath).guideVersion,'existing');
  assert.ok((await manager.runDeploy(f.opts)).ok);
  const c=manager.loadConfig(f.configPath);
  assert.equal(c.guideVersion,'existing');assert.equal(c.anotherSetting,'preserve');
  assert.equal(Object.keys(c.ownedRuntimeFiles).length,11);
});

test('Actual HTTP setup refuses malformed configuration and leaves original bytes untouched',async t=>{
  const f=fixture(t);f.write('tequila.exe',core());
  const srv=createServer({...f.opts,bindHost:'127.0.0.1',rootDir:f.repoRoot,httpPort:0,wsPort:0,udpPort:0,
    commandUdpPort:0,enableAutoPluginSync:false,enableSaveWatcher:false,saveDirs:[]});
  const info=await srv.start();t.after(()=>srv.stop());
  const origin='http://127.0.0.1:'+info.httpPort, raw='{"ownedRuntimeFiles":';
  fs.writeFileSync(f.configPath,raw);
  const response=await fetch(origin+'/api/vodka/config',{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({runtimeMode:'auto',vodkaDir:f.vodkaDir,setupStep:'paths'})});
  assert.equal(response.status,400);
  const data=await response.json();assert.equal(data.ok,false);
  assert.match(data.error,/Original file preserved/);
  assert.equal(fs.readFileSync(f.configPath,'utf8'),raw);
  assert.ok(!fs.existsSync(f.file(asi)));
});

function packagedFixture(f){
  const lite=path.join(f.repoRoot,'lite');
  const src=path.resolve(__dirname,'../../lite');
  fs.mkdirSync(lite);
  const script=fs.readFileSync(path.join(src,'Setup.ps1'),'utf8');
  const checks=[...script.split('$expected=@(')[1].split(')')[0].matchAll(/'([^']+)'/g)].map(([,name])=>{
    const file=path.join(lite,'plugin',name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,name);
    return `'${name}'='${crypto.createHash('sha256').update(name).digest('hex')}'`;
  });
  fs.writeFileSync(path.join(lite,'Setup.ps1'),script.replace('# BUILD_HASHES',checks.join('\n')));
  fs.copyFileSync(path.join(src,'Install.cmd'),path.join(lite,'Install.cmd'));
  for(const name of ['ports.json','port-resolver.ps1']) fs.copyFileSync(path.join(src,'../scripts',name),path.join(lite,name));
  // Only the copied Lite resolver: provide deterministic process state for disposable files.
  const fixtureResolver=path.join(lite,'port-resolver.ps1');
  fs.writeFileSync(fixtureResolver,"function Get-Process { param($ErrorAction) if ($env:QA_ACTIVE_RUNNER) { [pscustomobject]@{ProcessName=$env:QA_ACTIVE_RUNNER} } }\n"+fs.readFileSync(fixtureResolver,'utf8'));
  return lite;
}

function targetFixture(t,legacy) {
  const f=fixture(t);
  f.write(legacy?'larp.exe':'tequila.exe',core());
  if(legacy){
    f.opts.runtimeMode='larpcity';
    const proxy=path.join(f.repoRoot,'runtime/scripthook-vi/runner/runner/xinput1_4.dll');
    fs.mkdirSync(path.dirname(proxy),{recursive:true});
    fs.writeFileSync(proxy,'proxy');
  }
  manager.saveConfig(f.opts,f.configPath);
  f.target=f.file(legacy?asi.slice(5):asi);
  return f;
}

for(const variant of ['Full','Lite'])test('Physical install lock: Full HTTP publishes ASI before competing '+variant,async t=>{
  if(variant==='Lite' && process.platform!=='win32')return;
  const f=targetFixture(t,false);
  const lite=variant==='Lite' && packagedFixture(f);
  fs.writeFileSync(path.join(f.repoRoot,'plugin/build/auto_tracker.asi'),'shvi\\plugins\\auto_tracker.asi');
  const srv=createServer({...f.opts,bindHost:'127.0.0.1',rootDir:f.repoRoot,httpPort:0,wsPort:0,udpPort:0,
    commandUdpPort:0,enableAutoPluginSync:false,enableSaveWatcher:false,saveDirs:[]});
  const info=await srv.start();t.after(()=>srv.stop());
  const origin='http://127.0.0.1:'+info.httpPort;
  const post=async(name,body)=>(await fetch(origin+'/api/vodka/'+name,{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)})).json();
  assert.ok((await post('config',{setupStep:'paths',runtimeMode:'auto',vodkaDir:f.vodkaDir,saveDir:''})).ok);
  const b={...f.opts,configPath:f.configPath+'.other'};
  manager.saveConfig(b,b.configPath);
  const unlink=fs.unlinkSync;
  let second;
  const mock=t.mock.method(fs,'unlinkSync',file=>{
    const result=unlink(file);
    if(!second && file.startsWith(f.target+'.lootgoblin.') && file.endsWith('.tmp')){
      if(lite){
        const r=ps(path.join(lite,'Setup.ps1'),['-GameDir',f.vodkaDir]);
        second={ok:r.status===0,output:r.stderr+r.stdout};
      } else {
        const code="require('./port_resolver').runningImages=()=>[];require('./vodka_manager').runDeploy(JSON.parse(process.argv[1])).then(r=>console.log(JSON.stringify(r)))";
        second=JSON.parse(cp.execFileSync(process.execPath,['-e',code,JSON.stringify(b)],
          {cwd:path.resolve(__dirname,'..'),encoding:'utf8',timeout:15000}));
      }
    }
    return result;
  });
  const result=await post('deploy',{mode:'asi'});
  mock.mock.restore();
  assert.equal(second?.ok,false,second?.output);
  assert.match(second.output,/locked/i);
  assert.ok(result.ok,result.output);
  assert.ok(fs.existsSync(f.target));
  assert.deepEqual(manager.loadConfig(b.configPath).ownedRuntimeFiles||{},{});
  assert.ok((await post('uninstall',{})).ok);
  assert.ok(!fs.existsSync(f.target));
});

for(const legacy of [true,false])for(const upgrade of [false,true])for(const fault of ['stage','receipt']){
  test('Physical install rollback '+(legacy?'legacy':'hosted')+' '+(upgrade?'upgrade':'fresh')+' '+fault,async t=>{
    const f=targetFixture(t,legacy);
    if(upgrade){
      assert.ok((await manager.runDeploy(f.opts)).ok);
      fs.writeFileSync(path.join(f.repoRoot,'plugin/build/auto_tracker.asi'),'two');
      fs.writeFileSync(path.join(f.repoRoot,'runtime/scripthook-vi/mods-folder/extras/native_table_full.json'),'new-table');
    }
    const before=fs.readFileSync(f.configPath);
    const files=()=>Object.fromEntries(fs.readdirSync(f.vodkaDir,{recursive:true}).map(n=>f.file(n))
      .filter(n=>fs.statSync(n).isFile() && !n.endsWith('.bak'))
      .map(n=>[n,[fs.statSync(n,{bigint:true}).ino,fs.readFileSync(n,'hex')]]));
    const previous=files();
    const rename=fs.renameSync,write=fs.writeFileSync;
    let hit=false;
    const mock=fault==='receipt'?t.mock.method(fs,'renameSync',(from,to)=>{
      if(to===f.configPath && fs.existsSync(f.target)){hit=true;throw Error('receipt disk failure');}
      return rename(from,to);
    }):t.mock.method(fs,'writeFileSync',(fd,data,...rest)=>{
      if(typeof fd==='number' && Buffer.isBuffer(data) && ['one','two'].includes(data.toString())){
        hit=true;write(fd,data.subarray(0,1));throw Error('staging disk failure');
      }
      return write(fd,data,...rest);
    });
    const res=await manager.runDeploy(f.opts);
    mock.mock.restore();
    assert.ok(hit,'fault must hit the real writer');
    assert.equal(res.ok,false);
    assert.deepEqual(files(),previous);
    assert.deepEqual(fs.readFileSync(f.configPath),before);
    assert.ok((await manager.runDeploy(f.opts)).ok);
    assert.ok((await manager.runUninstall(f.opts)).ok);
    assert.ok(!fs.existsSync(f.target));
  });
}

test('Physical install lock: bin and parent, stale file, pause, auto-sync and uninstall',async t=>{
  const f=targetFixture(t,true);
  fs.mkdirSync(f.file('bin'));
  fs.renameSync(f.file('larp.exe'),f.file('bin/larp.exe'));
  assert.ok((await manager.runDeploy(f.opts)).ok);
  const lock=f.file('bin/.lgt-install.lock');
  f.write('bin/.lgt-install.lock','someone else');
  for(const vodkaDir of [f.vodkaDir,f.file('bin')]){
    const res=await manager.runDeploy({...f.opts,vodkaDir});
    assert.equal(res.ok,false);assert.match(res.output,/locked/);
  }
  assert.throws(()=>manager.setPluginPaused(f.configPath,true,f.repoRoot),/locked/);
  assert.equal(manager.autoSyncInstalledPlugin(f.opts).status,'locked');
  assert.equal((await manager.runUninstall(f.opts)).ok,false);
  assert.equal(fs.readFileSync(lock,'utf8'),'someone else');
  fs.unlinkSync(lock);
  manager.setPluginPaused(f.configPath,true,f.repoRoot);
  f.write('bin/.lgt-install.lock','again');
  assert.throws(()=>manager.setPluginPaused(f.configPath,false,f.repoRoot),/locked/);
  fs.unlinkSync(lock);
  manager.setPluginPaused(f.configPath,false,f.repoRoot);
  assert.ok((await manager.runUninstall(f.opts)).ok);
});

test('Selected root: alternative loaders cannot coexist with a new route',async t=>{
  const f=fixture(t);
  for(const [exe,other,mode] of [
    ['larp.exe',hook,'larpcity'],['larp.exe','plugins/shvi/ScriptHookVI.dll','larpcity'],
    ['vodka.exe','plugins/LootGoblinScriptHookVI.asi','vodka'],
    ['vodka.exe','shvi/ScriptHookVI.dll','vodka'],
    ['vodka.exe','plugins/LootGoblinScriptHookVI.asi.disabled','vodka'],
    ['victory.exe','plugins/LootGoblinScriptHookVI.asi','victory'],
    ['tequila.exe','plugins/shvi/ScriptHookVI.dll','vodka']
  ]){
    f.write(exe,core());f.write(other,'foreign');
    const before=fs.readdirSync(f.vodkaDir,{recursive:true});
    const result=await manager.runDeploy({...f.opts,runtimeMode:mode});
    assert.equal(result.ok,false,exe+' / '+other);
    assert.deepEqual(fs.readdirSync(f.vodkaDir,{recursive:true}),before);
    fs.rmSync(f.vodkaDir,{recursive:true});
  }
});

test('Physical install ownership: second legacy config cannot delete the first install or its flags',async t=>{
  const f=targetFixture(t,true);
  assert.ok((await manager.runDeploy(f.opts)).ok);
  const b={...f.opts,configPath:f.configPath+'.other'};
  manager.saveConfig(b,b.configPath);
  const snapshot=()=>fs.readdirSync(f.vodkaDir,{recursive:true}).map(n=>f.file(n))
    .filter(n=>fs.statSync(n).isFile()).map(n=>[n,fs.readFileSync(n,'hex')]);
  const before=snapshot();
  assert.ok((await manager.runDeploy(b)).ok);
  const removed=await manager.runUninstall(b);
  assert.deepEqual(snapshot(),before);
  assert.match(removed.output,/retained/i);
  assert.doesNotMatch(removed.output,/cleanly removed|no LootGoblin plugin files/i);
  assert.ok((await manager.runUninstall(f.opts)).ok);
  assert.ok(!fs.existsSync(f.target));
});

test('Physical install ownership: an uninstall receipt error cannot report success',async t=>{
  const f=targetFixture(t,true);
  assert.ok((await manager.runDeploy(f.opts)).ok);
  const rename=fs.renameSync;
  const mock=t.mock.method(fs,'renameSync',(from,to)=>{
    if(to===f.configPath)throw Error('receipt denied');
    return rename(from,to);
  });
  const result=await manager.runUninstall(f.opts);
  mock.mock.restore();
  assert.equal(result.ok,false);
  assert.match(result.output,/receipt denied/);
  assert.doesNotMatch(result.output,/cleanly removed/i);
});

for (const legacy of [true,false])test('Physical install migration restores published ASI on receipt error '+legacy,
  {skip:!process.env.LGT_MIGRATED_ASI},async t=>{
  const f=targetFixture(t,legacy);
  const bytes=fs.readFileSync(process.env.LGT_MIGRATED_ASI);
  fs.mkdirSync(path.dirname(f.target),{recursive:true});
  fs.writeFileSync(f.target,bytes);
  const ino=fs.statSync(f.target,{bigint:true}).ino;
  const rename=fs.renameSync;
  const mock=t.mock.method(fs,'renameSync',(from,to)=>{
    if(to===f.configPath)throw Error('migration denied');
    return rename(from,to);
  });
  const result=await manager.runDeploy(f.opts);
  mock.mock.restore();
  assert.equal(result.ok,false);
  assert.match(result.output,/migration denied/);
  assert.deepEqual(fs.readFileSync(f.target),bytes);
  assert.equal(fs.statSync(f.target,{bigint:true}).ino,ino);
  assert.deepEqual(manager.loadConfig(f.configPath).ownedRuntimeFiles||{},{});
  assert.ok((await manager.runDeploy(f.opts)).ok);
  assert.deepEqual(fs.readFileSync(f.target+'.lootgoblin.bak'),bytes);
  assert.ok((await manager.runUninstall(f.opts)).ok);
  assert.ok(!fs.existsSync(f.target));
});

test('Physical install rollback: legacy auto-sync including obsolete flags and table, with a concurrent edit',async t=>{
  const f=targetFixture(t,true);
  assert.ok((await manager.runDeploy(f.opts)).ok);
  const flag=f.file('shvi/map_pick.on'),ini=f.file('shvi/plugins/pickup_natives.ini');
  const before=fs.readFileSync(f.configPath);
  fs.writeFileSync(path.join(f.repoRoot,'plugin/build/auto_tracker.asi'),'two');
  fs.writeFileSync(path.join(f.repoRoot,'plugin/cpp/pickup_natives.ini'),'two');
  fs.writeFileSync(path.join(f.repoRoot,'runtime/scripthook-vi/mods-folder/extras/native_table_full.json'),'two');
  f.write('shvi/map_pick.off','manual');
  const rename=fs.renameSync;
  let hit=false;
  const mock=t.mock.method(fs,'renameSync',(from,to)=>{
    if(to===f.configPath){
      hit=true;assert.ok(!fs.existsSync(flag));
      assert.equal(fs.readFileSync(f.file(table.slice(5)),'utf8'),'two');
      fs.writeFileSync(ini,'foreign edit');
      throw Error('sync denied');
    }
    return rename(from,to);
  });
  const result=manager.autoSyncInstalledPlugin(f.opts);
  mock.mock.restore();
  assert.ok(hit);assert.equal(result.status,'locked');
  assert.equal(fs.readFileSync(ini,'utf8'),'foreign edit');
  assert.equal(fs.readFileSync(f.target,'utf8'),'one');
  assert.ok(fs.existsSync(flag));
  assert.equal(fs.readFileSync(f.file(table.slice(5)),'utf8'),'table');
  assert.deepEqual(fs.readFileSync(f.configPath),before);
});

test('Physical install lock: replaced lock is not deleted or reused',async t=>{
  const f=targetFixture(t,false);
  const lock=f.file('.lgt-install.lock'),open=fs.openSync;
  let hit=false;
  const mock=t.mock.method(fs,'openSync',(file,...args)=>{
    const fd=open(file,...args);
    if(file===lock && !hit) {
      hit=true;fs.renameSync(lock,lock+'.held');fs.writeFileSync(lock,'replacement');
    }
    return fd;
  });
  const r=await manager.runDeploy(f.opts);
  mock.mock.restore();
  assert.ok(hit);assert.equal(r.ok,false);
  assert.equal(fs.readFileSync(lock,'utf8'),'replacement');
  assert.ok(!fs.existsSync(f.target));
});

// #31 / #32. Only a genuine external pair plus an explicit service layout
// may receive the separate position adapter. Never load a runner in tests.
const spec7=require('../../scripts/ports.json').position;
const pair7=process.env.LGT_VISE_FIXTURE_ROOT;
const bundle7=path.resolve(__dirname,'../../dist/LootGoblinLite');
function directFixture(t,route) {
  const f=fixture(t);
  f.write(route.outer,core(false));
  if(route.exe) f.write('native/'+route.exe,core(false));
  const service=core(false);
  service.writeUInt16LE(0x2202,150);
  f.write('native/'+route.service,service);
  f.write('native/plugins/foreign.asi','keep');
  copyPositionHost(f,'native');
  const target=f.file('native/plugins/'+spec7.file);
  const source=path.resolve(__dirname,'../../dist/position-build',spec7.file);
  fs.copyFileSync(source,path.join(f.repoRoot,'plugin/build',spec7.file));
  const setup={runtimeMode:'auto',vodkaDir:f.file('native'),setupStep:'paths'};
  const snapshot=()=>fs.readdirSync(f.vodkaDir,{recursive:true}).sort().map(p=>{
    const file=f.file(p);
    return [p,fs.statSync(file).isFile()?crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'):'dir'];
  });
  return {...f,target,source,setup,snapshot};
}
function copyPositionHost(f, relative) {
  for (const name of ['xinput1_4.dll','vise_core.dll','vise.ini','profiles/1.0.2.1.json','profiles/natives.1.0.2.1.json']) {
    f.write(path.join(relative,name),fs.readFileSync(path.join(pair7,name)));
  }
  fs.mkdirSync(f.file(path.join(relative,'plugins')),{recursive:true});
}
test('Explicit Tequila service selection installs once with independent stock Classic and Native hosts',
  {skip:!pair7 || process.platform!=='win32' || !fs.existsSync(bundle7)},async t=>{
  const f=directFixture(t,spec7.routes[0]);
  copyPositionHost(f,'');
  f.write('tequila.exe',core(true));
  const before=f.snapshot();
  const liteCheck=dir=>cp.spawnSync('cmd.exe',['/d','/c','Install.cmd','-CheckOnly',dir],{cwd:bundle7,encoding:'utf8'});
  const options={...f.opts,...f.setup,runtimeMode:'position'};
  assert.notEqual(liteCheck(f.vodkaDir).status,0);
  assert.equal((await manager.runDeploy({...options,vodkaDir:f.vodkaDir})).ok,false);
  const check=liteCheck(f.setup.vodkaDir);
  assert.equal(check.status,0,check.stderr);
  assert.equal(check.stdout.trim(),f.target);
  assert.deepEqual(f.snapshot(),before);
  const result=await manager.runDeploy(options);
  assert.ok(result.ok,result.output);
  assert.deepEqual(f.snapshot().filter(([p])=>f.file(p)!==f.target),before);
  assert.equal((await manager.runUninstall(options)).ok,true);
  assert.deepEqual(f.snapshot(),before);
  for(const name of ['plugins/'+spec7.file+'.disabled','bin/xinput1_4.dll','mods/shvi/plugins/auto_tracker.asi']){
    f.write(name,'other');
    const changed=f.snapshot();
    assert.equal((await manager.runDeploy(options)).ok,false,name);
    assert.equal(liteCheck(f.setup.vodkaDir).status,1,name);
    assert.deepEqual(f.snapshot(),changed);
    fs.unlinkSync(f.file(name));
  }
});
for(const route of spec7.routes)test('Native Companion HTTP + packaged Lite '+route.outer+' '+route.service,
  {skip:!pair7 || process.platform!=='win32' || !fs.existsSync(bundle7)},async t=>{
  const f=directFixture(t,route),before=f.snapshot();
  const srv=createServer({...f.opts,bindHost:'127.0.0.1',rootDir:f.repoRoot,httpPort:0,wsPort:0,udpPort:0,
    commandUdpPort:0,enableAutoPluginSync:false,enableSaveWatcher:false,saveDirs:[]});
  const info=await srv.start();
  t.after(()=>srv.stop());
  const origin='http://127.0.0.1:'+info.httpPort;
  const call=(name,body={})=>fetch(origin+'/api/'+name,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const post=async(name,body={})=>{
    const r=await call('vodka/'+name,body),json=await r.json();
    assert.ok(r.ok && json.ok,JSON.stringify(json));
    return json;
  };
  const env=await post('config',f.setup);
  assert.equal(env.config.runtimeMode,'position');
  assert.equal(env.detected.port.capabilities.liveTracking,'position-only');
  assert.equal(env.detected.port.canInstall,true,env.detected.port.reason);
  assert.equal((await call('game/waypoint',{x:3,y:4,z:5})).status,409);
  await post('deploy',{mode:'all',dryRun:true});
  assert.deepEqual(f.snapshot(),before);
  await post('deploy',{mode:'all'});
  assert.deepEqual(fs.readFileSync(f.target),fs.readFileSync(f.source));
  const previous=process.env.LGT_PREVIOUS_POSITION_ASI;
  if(previous){
    // Reproduce an owned 1.7.5 install without replacing its NTFS identity.
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(previous)).digest('hex'),spec7.previousSha256);
    const config=JSON.parse(fs.readFileSync(f.configPath));
    const receipt=Object.values(config.ownedRuntimeFiles).find(r=>r.hash===spec7.sha256);
    assert.ok(receipt);
    fs.writeFileSync(f.target,fs.readFileSync(previous));
    receipt.hash=spec7.previousSha256;
    fs.writeFileSync(f.configPath,JSON.stringify(config));
    await post('deploy',{mode:'all',dryRun:true});
    assert.deepEqual(fs.readFileSync(f.target),fs.readFileSync(previous));
    await post('deploy',{mode:'all'});
    assert.deepEqual(fs.readFileSync(f.target),fs.readFileSync(f.source));
  }
  for (const paused of [true,false]){
    await post('plugin-pause',{paused});
    assert.ok(fs.existsSync(f.target+(paused?'.disabled':'')));
  }
  assert.match((await post('diagnose')).output,/position only/i);
  await post('uninstall');
  if(previous){
    // Full retains the original payload for recovery. Start Lite from a clean fixture.
    const backup=f.target+'.lootgoblin.bak';
    assert.deepEqual(fs.readFileSync(backup),fs.readFileSync(previous));
    fs.unlinkSync(backup);
  }
  assert.deepEqual(f.snapshot(),before);
  const lite=path.join(f.repoRoot,'lite7');
  fs.cpSync(bundle7,lite,{recursive:true});
  const resolver=path.join(lite,'port-resolver.ps1');
  fs.writeFileSync(resolver,'function Get-Process { param($ErrorAction) }\n'+fs.readFileSync(resolver,'utf8'));
  const check=cp.spawnSync('cmd.exe',['/d','/c','Install.cmd','-CheckOnly',f.setup.vodkaDir],{cwd:lite,encoding:'utf8'});
  assert.equal(check.status,0,check.stderr);
  assert.equal(check.stdout.trim(),f.target);
  const args=['-Mode',route.outer.slice(0,-4),'-GameDir',f.setup.vodkaDir];
  const result=ps(path.join(lite,'Setup.ps1'),args);
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(fs.readFileSync(f.target),fs.readFileSync(f.source));
  assert.deepEqual(f.snapshot().filter(([p])=>f.file(p)!==f.target),before);
  if(previous){
    fs.writeFileSync(f.target,fs.readFileSync(previous));
    const upgrade=ps(path.join(lite,'Setup.ps1'),args);
    assert.equal(upgrade.status,0,upgrade.stderr);
    assert.deepEqual(fs.readFileSync(f.target),fs.readFileSync(f.source));
    const bak=fs.readdirSync(path.dirname(f.target)).filter(name=>name.endsWith('.bak'));
    assert.equal(bak.length,1);
    assert.deepEqual(fs.readFileSync(path.join(path.dirname(f.target),bak[0])),fs.readFileSync(previous));
  }
  // A second Full installation cannot claim a byte-identical Lite copy.
  await post('deploy',{mode:'asi'});
  await post('uninstall');
  assert.ok(fs.existsSync(f.target));
});
test('Native Companion rejects unsupported installs in both resolvers without side effects',
  {skip:!pair7 || process.platform!=='win32' || !fs.existsSync(bundle7)},async t=>{
  const f=directFixture(t,spec7.routes[0]),lite=packagedFixture(f);
  fs.copyFileSync(f.source,path.join(lite,'plugin',spec7.file));
  for(const [name,value] of [['native/vise_core.dll','foreign'],['native/xinput1_4.dll',null],
    ['native/tequila_native.dll',core(false)],['native/tequila.exe','invalid'],['vise_core.dll','second host'],
    ['native/vise.ini','plugins_dir=custom'],['native/vise.ini','[vise]\nprofiles_dir=missing'],
    ['native/profiles/1.0.2.1.json','{}'],['native/profiles/natives.1.0.2.1.json',null],
    ['native/plugins/auto_tracker.asi.disabled','foreign'],
    ['mods/shvi/plugins/auto_tracker.asi','duplicate'],['native/mods/ScriptHookVI.dll','collision'],
    ['native/bin/hustler_game.dll','mixed'],['native/plugins/'+spec7.file,'unknown'],['native/.lgt-install.lock','other']]){
    const p=f.file(name),old=fs.existsSync(p)?fs.readFileSync(p):null;
    if(value===null)fs.unlinkSync(p);else f.write(name,value);
    const before=f.snapshot();
    const res=await manager.runDeploy({...f.opts,...f.setup,runtimeMode:'position'});
    assert.equal(res.ok,false,name+' '+JSON.stringify(res));
    const r=ps(path.join(lite,'Setup.ps1'),['-GameDir',f.setup.vodkaDir]);
    assert.notEqual(r.status,0,name);
    assert.deepEqual(f.snapshot(),before);
    if(old)f.write(name,old);else fs.unlinkSync(p);
  }
});


test('Native position receipt cleanup survives loss of any required host file',
  {skip:!pair7 || process.platform!=='win32' || !fs.existsSync(bundle7)},async t=>{
  for(const name of ['vise_core.dll','xinput1_4.dll','vise.ini','profiles/1.0.2.1.json','profiles/natives.1.0.2.1.json']){
    const f=directFixture(t,spec7.routes[0]);
    const opts={...f.opts,...f.setup,runtimeMode:'position'};
    manager.saveConfig({...f.setup,runtimeMode:'position'},f.configPath);
    const deploy=await manager.runDeploy(opts);
    assert.ok(deploy.ok,deploy.output);
    fs.unlinkSync(f.file('native/'+name));
    const expected=f.snapshot().filter(([p])=>f.file(p)!==f.target);
    const remove=await manager.runUninstall(opts);
    assert.ok(remove.ok,name+' '+remove.output);
    assert.deepEqual(f.snapshot(),expected,name);
  }
  const f=directFixture(t,spec7.routes[0]);
  const opts={...f.opts,...f.setup,runtimeMode:'position'};
  manager.saveConfig({...f.setup,runtimeMode:'position'},f.configPath);
  assert.ok((await manager.runDeploy(opts)).ok);
  fs.unlinkSync(f.file('native/vise.ini'));
  fs.writeFileSync(f.target,'foreign changed');
  const changed=f.snapshot();
  const remove=await manager.runUninstall(opts);
  assert.equal(remove.ok,false);
  assert.deepEqual(f.snapshot(),changed);
});


test('Tequila Native experimental hosted SHVI: generated image evidence, no second loader, Full and Lite installer paths',async t=>{
  const f=fixture(t),resolver=require('../port_resolver');
  const native=()=>{
    const b=Buffer.alloc(2048), pe=128, table=392;
    b.write('MZ');b.writeUInt32LE(pe,60);b.write('PE\0\0',pe);
    b.writeUInt16LE(0x8664,132);b.writeUInt16LE(2,134);b.writeUInt32LE(1794606036,136);
    b.writeUInt16LE(240,148);b.writeUInt16LE(0x202,150);b.writeUInt16LE(0x20b,152);
    b.writeUInt32LE(0x0b073000,208);
    b.write('.pcdata',table);b.writeUInt32LE(0x0b06d000,table+12);b.writeUInt32LE(512,table+16);b.writeUInt32LE(1024,table+20);
    b.write('.pctext',table+40);b.writeUInt32LE(0x0b072000,table+52);b.writeUInt32LE(512,table+56);b.writeUInt32LE(1536,table+60);
    b.write('HUSTLER2',1024);Buffer.from('b99f876b74d4a77f','hex').copy(b,1032);b.writeUInt32LE(0x0b06d000,1072);return b;
  };
  const service=core(false);service.writeUInt16LE(0x2022,150);
  f.write('tequila.exe',core());f.write('native/tequila.exe',native());f.write('native/tequila_native.dll',service);
  f.write('launcher-config.json',JSON.stringify({launch:{engine:'native'}}));
  const resolve=()=>resolver.resolvePort('auto',f.vodkaDir);
  const lite=process.platform==='win32'?packagedFixture(f):null;
  const check=()=>lite?ps(path.join(lite,'Setup.ps1'),['-GameDir',f.vodkaDir,'-CheckOnly']):null;
  const assertRoute=(ok,pattern)=>{
    const port=resolve();assert.equal(port.canInstall,ok,port.reason);
    if(pattern)assert.match(port.reason,pattern);
    const result=check();if(result){assert.equal(result.status,ok?0:1,result.stdout+result.stderr);}
  };
  assertRoute(true);
  assert.equal(resolve().capabilities.liveTracking,'experimental-shvi');
  const original=fs.readFileSync(f.file('native/tequila.exe'));
  for(const [offset,value] of [[1024,0],[1032,0],[136,0],[1072,1],[432,0]]){
    const altered=Buffer.from(original);altered[offset]=value;
    f.write('native/tequila.exe',altered);assertRoute(false,/HUSTLER2/);
  }
  f.write('native/tequila.exe',original);
  for(const name of ['native/vise_core.dll','mods/ViceHook.dll','native/mods/ScriptHookVI.dll','native/plugins/auto_tracker.asi','native/mods/all-off.txt']){
    f.write(name,'other');assertRoute(false,/loader|tracker/i);fs.unlinkSync(f.file(name));
  }
  f.write('launcher-config.json','{"launch":{"engine":"native","customEnv":{"LARP_MOD_COMPAT":"0"}}}');assertRoute(false,/compatibility/);
  f.write('launcher-config.json','{"launch":{"engine":"native"}}');assertRoute(true);
  // A normal Tauri launcher keeps its configuration in roaming AppData.
  // Read only a path-matched config and never select an unrelated installation.
  const priorAppData=process.env.APPDATA;
  const appData=f.file('../isolated-appdata');
  process.env.APPDATA=appData;
  t.after(()=>{if(priorAppData===undefined)delete process.env.APPDATA;else process.env.APPDATA=priorAppData;});
  const config=path.join(appData,'app.tequila.launcher','launcher-config.json');
  fs.mkdirSync(path.dirname(config),{recursive:true});
  fs.unlinkSync(f.file('launcher-config.json'));
  fs.writeFileSync(config,JSON.stringify({launch:{engine:'native'},paths:{larpExe:f.file('tequila.exe')}}));
  assertRoute(true);
  fs.writeFileSync(config,JSON.stringify({launch:{engine:'native'},paths:{larpExe:f.file('../other/tequila.exe')}}));
  assertRoute(false,/Classic and Native/);
  fs.writeFileSync(config,JSON.stringify({launch:{engine:'native'},paths:{larpExe:f.file('tequila.exe')}}));
  f.write('tequila-portable.txt','');assertRoute(false,/Classic and Native/);fs.unlinkSync(f.file('tequila-portable.txt'));
  assertRoute(true);
  manager.saveConfig(f.setup,f.configPath);
  const installed=await manager.runDeploy(f.opts);assert.equal(installed.ok,true,installed.output);
  assert.equal(fs.readFileSync(f.file(asi),'utf8'),'one');
  assert.equal(fs.readFileSync(f.file(hook),'utf8'),'hook');
  assert.deepEqual(fs.readFileSync(f.file('native/tequila.exe')),original);
  assert.deepEqual(fs.readFileSync(f.file('native/tequila_native.dll')),service);
  assert.equal(fs.existsSync(f.file('native/mods/shvi/plugins/auto_tracker.asi')),false);
  assert.equal((await manager.runUninstall(f.opts)).ok,true);
  assert.equal(fs.existsSync(f.file(asi)),false);
  if(lite){
    const installedLite=ps(path.join(lite,'Setup.ps1'),['-GameDir',f.vodkaDir]);
    assert.equal(installedLite.status,0,installedLite.stdout+installedLite.stderr);
    assert.ok(fs.existsSync(f.file(asi)));
    assert.equal(fs.existsSync(f.file('native/mods/shvi/plugins/auto_tracker.asi')),false);
    assert.deepEqual(fs.readFileSync(f.file('native/tequila.exe')),original);
  }
});
