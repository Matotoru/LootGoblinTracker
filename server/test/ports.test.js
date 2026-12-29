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

function fixture(t) {
  // Disposable fixture runners: process state is supplied by the test, not the user's desktop.
  const running=t.mock.method(require('../port_resolver'),'runningImages',()=>[]);
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ports-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const repoRoot=path.join(root,'payload'), vodkaDir=path.join(root,'runner folder');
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
for(const exe of cores) test(`Setup HTTP: ${exe}, preview, install, diagnose, sync, uninstall`,async t=>{
  const f=fixture(t);
  f.write(exe,core());
  if(launch[exe])f.write('launcher-config.json',JSON.stringify({launch:launch[exe],paths:{dataDir:f.file('data')}}));
  f.write('data/7952987A/empty','');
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
  const {detected,config}=await post('config',{runtimeMode:'vodka',vodkaDir:f.vodkaDir,setupStep:'paths'});
  if(launch[exe])assert.equal(config.saveDiscoveryDisabled,true);
  assert.equal(detected.port.exe,exe);
  assert.equal(detected.port.saveRoot,f.file('data/7952987A'));
  assert.equal(detected.saveDir,'');
  const before=fs.readFileSync(f.configPath);
  const preview=await post('deploy',{dryRun:true,mode:'asi'});
  assert.ok(preview.output.includes(f.file(asi)));
  assert.doesNotMatch(preview.output,/xinput/i);
  assert.deepEqual(fs.readFileSync(f.configPath),before);
  assert.ok(!fs.existsSync(f.file('mods')));
  const installed=await post('deploy',{mode:'asi'});
  assert.ok(installed.env.detected.asiInstalled);
  assert.equal(fs.readFileSync(f.file(asi),'utf8'),'one');
  assert.equal(fs.readFileSync(f.file(hook),'utf8'),'hook');
  assert.equal(fs.readFileSync(f.file(table),'utf8'),'table');
  assert.equal(fs.readFileSync(f.file('mods/shvi/shvi_crash.exe'),'utf8'),'crash');
  assert.ok(!fs.existsSync(f.file('xinput1_4.dll')));
  assert.ok((await post('diagnose')).output.includes(exe));
  fs.writeFileSync(path.join(f.repoRoot,'plugin/build/auto_tracker.asi'),'two');
  await post('deploy',{dryRun:true,mode:'asi'});
  assert.equal(fs.readFileSync(f.file(asi),'utf8'),'one');
  assert.ok(!fs.existsSync(f.file(asi+'.lootgoblin.bak')));
  assert.equal(manager.autoSyncInstalledPlugin(f.opts).status,'updated');
  assert.equal(fs.readFileSync(f.file(asi),'utf8'),'two');
  await post('uninstall');
  for(const n of [asi,hook,table]) assert.ok(!fs.existsSync(f.file(n)),n);
});

for(const [name,files] of Object.entries({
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
      const marker='module.exports={resolvePort,assertClosed,assertPlainPaths,runningImages,rules};';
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
  const f=fixture(t), lite=path.join(f.repoRoot,'lite');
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
  const check=()=>cp.spawnSync('cmd.exe',['/d','/s','/c',`""${lite}\\Install.cmd" -CheckOnly "${f.vodkaDir}""`],
    {windowsVerbatimArguments:true,encoding:'utf8'});
  const install=(...args)=>ps(path.join(lite,'Setup.ps1'),['-GameDir',f.vodkaDir,...args]);
  for(const exe of [...cores,'larp.exe']){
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
    const installed=install();
    assert.equal(installed.status,0,installed.stderr);
    assert.ok(fs.existsSync(f.file(exe==='larp.exe'?asi.slice(5):asi)));
    if(exe!=='larp.exe') {
      for (const [dst,src] of [[hook,'shvi\\ScriptHookVI.dll'],[table,'shvi\\natives\\1794606036.json'],
        ['mods/shvi/shvi_crash.exe','shvi\\shvi_crash.exe'],[asi,'shvi\\plugins\\auto_tracker.asi']])
        assert.equal(fs.readFileSync(f.file(dst),'utf8'),src);
      assert.equal(fs.existsSync(f.file('xinput1_4.dll')),false);
      assert.equal(fs.existsSync(f.file('mods/auto_tracker.asi')),false);
    }
    const again=check();
    assert.equal(again.status,0,again.stderr);
    assert.equal(again.stdout.trim(),'');
    fs.rmSync(f.vodkaDir,{recursive:true});
  }
  for(const [files,why] of [
    [{'tequila-launcher.exe':core()},/runner core/],
    [{'tequila.exe':core(),'vodka.exe':core()},/Multiple/],
    [{'tequila.exe':core(),'bin/larp.exe':core()},/Multiple/],
    [{'vodka-continued.exe':core(),'xinput1_4.dll':'other'},/proxy/],
    [{'tequila.exe':core(),'tequila_native.dll':'other'},/Native/],
    [{'vodka-continued.exe':core(),'launcher-config.json':'{"paths":{"larpExe":"other.exe"}}'},/different runner/],
    [{'tequila.exe':core(),'launcher-config.json':'{"launch":{"engine":"native"}}'},/Native/],
    [{'vodka-continued.exe':core(),'launcher-config.json':'{"launch":{"renderer":"native"}}'},/Native/],
    [{'tequila.exe':core(),'mods/all-off.txt':''},/Mods disabled/],
    [{'tequila.exe':core(),[hook]:'other'},/Existing file differs/],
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
