'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const manager = require('../vodka_manager');
const ports = require('../port_resolver');

const hook='runtime/scripthook-vi/mods-folder/mods/ScriptHookVI.dll';
const crash='runtime/scripthook-vi/mods-folder/mods/shvi/shvi_crash.exe';
const proxy='runtime/scripthook-vi/runner/runner/xinput1_4.dll';
const table='runtime/scripthook-vi/mods-folder/extras/native_table_full.json';
const plugin='plugin/build/auto_tracker.asi';
const ini='plugin/cpp/pickup_natives.ini';
const json='plugin/cpp/pickup_natives.json';

function fixture(t,hosted=false) {
  const root=fs.mkdtempSync(path.join(__dirname,'ownership-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const configPath=path.join(root,'config.json'),repoRoot=path.join(root,'package'),vodkaDir=path.join(root,'runner');
  const opts={configPath,repoRoot,vodkaDir,runtimeMode:hosted?'vodka':'larpcity',mode:'asi'};
  const put=(p,bytes)=>{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,bytes);};
  const src=n=>path.join(repoRoot,n), dst=n=>path.join(vodkaDir,n);
  const shvi=n=>dst((hosted?'mods/':'')+'shvi/'+n);
  const exe=hosted?'tequila.exe':'larp.exe';
  const image=Buffer.alloc(1024);
  image.write('MZ');image.writeUInt32LE(128,60);image.write('PE\0\0',128);
  image.writeUInt16LE(0x8664,132);image.writeUInt16LE(1,134);image.writeUInt16LE(240,148);
  image.writeUInt16LE(0x202,150);image.writeUInt16LE(0x20b,152);
  image.write('.rdata',392);image.write('LARP_MODS_DIR\0LARP_NO_MODS\0',512);
  put(dst(exe),image);
  const running=t.mock.method(ports,'runningImages',()=>[]);
  for (const n of [hook,crash,proxy,table,plugin,ini,json]) put(src(n),'fixture '+n);
  manager.saveConfig(opts,configPath);
  const snapshot=()=>Object.fromEntries([configPath,...fs.readdirSync(vodkaDir,{recursive:true}).map(dst)].sort().map(p=>{
    const st=fs.lstatSync(p,{bigint:true});
    return [path.relative(root,p),[st.ino,st.birthtimeNs,st.nlink,st.isFile()?crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'):'dir']];
  }));
  const install=async()=>{const r=await manager.runDeploy(opts);assert.ok(r.ok,r.output);};
  return {opts,src,dst,shvi,put,exe,running,install,snapshot,asi:shvi('plugins/auto_tracker.asi'),
    native:shvi('natives/1794606036.json'),receipts:()=>manager.loadConfig(configPath).ownedRuntimeFiles};
}

for(const hosted of [false,true]) {
  const name=hosted?'Hosted':'Legacy';
  for(const fault of ['receipt','unlink','link']) test(`${name} uninstall rolls back ${fault} failure including file IDs and receipts`,async t=>{
    const f=fixture(t,hosted);
    if(!hosted) f.put(f.native,'original');
    await f.install();
    const before=f.snapshot();
    const method={receipt:'renameSync',unlink:'unlinkSync',link:'linkSync'}[fault];
    const real=fs[method];
    let hit=false;
    const mock=t.mock.method(fs,method,(a,b,...rest)=>{
      if(!hit && (fault==='receipt'?b===f.opts.configPath:a===f.shvi('shvi_crash.exe'))){
        hit=true;
        throw Error('injected '+fault);
      }
      return real(a,b,...rest);
    });
    const r=await manager.runUninstall(f.opts);
    mock.mock.restore();
    assert.ok(hit,r.output);
    assert.equal(r.ok,false);
    assert.deepEqual(r.removed,[]);
    assert.deepEqual(r.restored,[]);
    assert.match(r.output,/injected/);
    assert.deepEqual(f.snapshot(),before);
    assert.ok((await manager.runUninstall(f.opts)).ok);
    if(!hosted) assert.equal(fs.readFileSync(f.native,'utf8'),'original');
  });

  for (const relative of ['other.asi.disabled','disabled/other.asi','.disabled/other.asi']) {
    test(`${name} shared runtime keeps ownership for ${relative} through a later explicit uninstall`,async t=>{
      const f=fixture(t,hosted);
      await f.install();
      const other=f.shvi('plugins/'+relative);
      f.put(other,'other');
      const files=[f.native,f.shvi('shvi_crash.exe'),...(hosted?[f.dst('mods/ScriptHookVI.dll')]:[f.dst('xinput1_4.dll'),f.shvi('ScriptHookVI.dll')])];
      const before=f.receipts();
      assert.ok((await manager.runUninstall(f.opts)).ok);
      assert.equal(fs.existsSync(f.asi),false);
      for (const p of files) {
        const key=crypto.createHash('sha256').update(process.platform==='win32'?p.toLowerCase():p).digest('hex');
        assert.ok(before[key] && fs.existsSync(p),p);
        assert.deepEqual(f.receipts()[key],before[key],p);
      }
      fs.unlinkSync(other);
      assert.ok((await manager.runUninstall(f.opts)).ok);
      for(const p of files) assert.equal(fs.existsSync(p),false,p);
      assert.deepEqual(f.receipts(),{});
    });
  }

  for (const action of ['deploy','sync','uninstall']) test(`${name} game starts during ${action}: rollback before receipt commit`,async t=>{
    const f=fixture(t,hosted);
    if(action!=='deploy') await f.install();
    if(action==='sync') f.put(f.src(plugin),'updated');
    const before=f.snapshot();
    f.running.mock.mockImplementation(()=>fs.existsSync(f.asi)===(action!=='uninstall') &&
      (action!=='sync'||fs.readFileSync(f.asi,'utf8')==='updated')?[f.exe]:[]);
    const result=action==='deploy'?await manager.runDeploy(f.opts):action==='sync'?
      manager.autoSyncInstalledPlugin(f.opts):await manager.runUninstall(f.opts);
    assert.equal(result.ok,false);
    assert.match(result.output || result.lockedFiles[0].message,/close the game/i);
    assert.deepEqual(f.snapshot(),before);
  });

  for(const n of [plugin,ini,json,table,hook,crash,...(hosted?[]:[proxy])]) {
    test(`${name} sync fails before writes if missing ${n}`,async t=>{
      const f=fixture(t,hosted);
      await f.install();
      f.put(f.src(n===plugin?ini:plugin),'updated');
      fs.unlinkSync(f.src(n));
      const before=f.snapshot();
      const r=manager.autoSyncInstalledPlugin(f.opts);
      assert.equal(r.ok,false,r.status);
      assert.equal(r.status,'error');
      assert.match(r.error,/missing source/i);
      assert.deepEqual(r.updatedFiles,[]);
      assert.deepEqual(f.snapshot(),before);
    });
  }
}

test('Uninstall never activates or consumes unreceipted backups, even an identical runtime backup',async t=>{
  const f=fixture(t);
  await f.install();
  for(const dst of [f.dst('xinput1_4.dll'),f.shvi('ScriptHookVI.dll'),f.shvi('plugins/pickup_natives.ini')]){
    f.put(dst+'.lootgoblin.bak',fs.readFileSync(dst));
    f.put(dst+'.lootgoblin.99.bak','foreign');
  }
  const before=f.snapshot();
  const result=await manager.runUninstall(f.opts);
  assert.ok(result.ok,result.output);
  assert.deepEqual(result.restored,[]);
  const after=f.snapshot();
  for(const p of Object.keys(before).filter(n=>n.endsWith('.bak'))) assert.deepEqual(after[p],before[p],p);
  assert.equal(fs.existsSync(f.dst('xinput1_4.dll')),false);
});

test('A byte-identical replacement backup does not authorize restoring the native table',async t=>{
  const f=fixture(t);
  f.put(f.native,'original');
  await f.install();
  const backup=f.native+'.lootgoblin.bak';
  fs.renameSync(backup,backup+'.original');
  f.put(backup,'original');
  const result=await manager.runUninstall(f.opts);
  assert.ok(result.ok,result.output);
  assert.deepEqual(result.restored,[]);
  assert.equal(fs.readFileSync(f.native,'utf8'),'fixture '+table);
  fs.unlinkSync(backup);
  fs.renameSync(backup+'.original',backup);
  assert.deepEqual((await manager.runUninstall(f.opts)).restored,[f.native]);
});

test('Unsupported hard links fail safely with a useful diagnostic and no leaked directories',async t=>{
  const f=fixture(t);
  const before=f.snapshot();
  t.mock.method(fs,'linkSync',()=>{throw Object.assign(Error('unsupported'),{code:'ENOTSUP'});});
  const result=await manager.runDeploy(f.opts);
  assert.equal(result.ok,false);
  assert.match(result.output,/hard link/i);
  assert.deepEqual(f.snapshot(),before);
});

for(const action of ['install','upgrade','restore']) test(`Every partial write during ${action} preserves the original tree and receipts`,async t=>{
  const f=fixture(t);
  f.put(f.native,'custom native table');
  if(action!=='install') await f.install();
  if(action==='upgrade') for(const n of [plugin,table,ini,json]) f.put(f.src(n),'updated '+n);
  const before=f.snapshot();
  const write=fs.writeFileSync;
  // Fail each payload, backup, and the final receipt. Stop at the first
  // successful run so new staged files automatically extend this matrix.
  for(let at=1;at<32;at++){
    let writes=0,hit=false;
    const mock=t.mock.method(fs,'writeFileSync',(fd,data,...rest)=>{
      if(typeof fd==='number' && ++writes===at){
        hit=true;
        write(fd,data.subarray(0,1));
        throw Error('partial write '+at);
      }
      return write(fd,data,...rest);
    });
    const r=action==='restore'?await manager.runUninstall(f.opts):await manager.runDeploy(f.opts);
    mock.mock.restore();
    if(!hit){
      assert.ok(r.ok,r.output);
      assert.ok(writes>=(action==='install'?14:action==='upgrade'?9:2),writes);
      return;
    }
    assert.equal(r.ok,false);
    assert.match(r.output,/partial write/);
    assert.deepEqual(f.snapshot(),before,`write ${at}`);
  }
  assert.fail('Write matrix did not reach a successful commit');
});

test('Old identity-only loader receipts still require a matching payload and survive a shared uninstall',async t=>{
  const f=fixture(t);
  await f.install();
  const cfg=manager.loadConfig(f.opts.configPath);
  for (const [k,v] of Object.entries(cfg.ownedRuntimeFiles)) if(v.kind==='shared') cfg.ownedRuntimeFiles[k]=v.identity;
  f.put(f.opts.configPath,JSON.stringify(cfg));
  const other=f.shvi('plugins/other.asi');
  f.put(other,'other');
  assert.ok((await manager.runUninstall(f.opts)).ok);
  fs.unlinkSync(other);
  const changed=f.shvi('shvi_crash.exe');
  f.put(changed,'foreign');
  assert.ok((await manager.runUninstall(f.opts)).ok);
  assert.equal(fs.readFileSync(changed,'utf8'),'foreign');
  assert.equal(fs.existsSync(f.dst('xinput1_4.dll')),false);
  assert.equal(fs.existsSync(f.shvi('ScriptHookVI.dll')),false);
  assert.equal(Object.keys(f.receipts()).length,1);
});

test('Old native-table receipts without backup identity keep the table, backup and proof for manual recovery',async t=>{
  const f=fixture(t);
  f.put(f.native,'original');
  await f.install();
  const cfg=manager.loadConfig(f.opts.configPath);
  const stamp=Object.values(cfg.ownedRuntimeFiles).find(r=>r.kind==='native-table');
  delete stamp.backupIdentity;
  f.put(f.opts.configPath,JSON.stringify(cfg));
  const r=await manager.runUninstall(f.opts);
  assert.ok(r.ok,r.output);
  assert.deepEqual(r.restored,[]);
  assert.deepEqual(Object.values(f.receipts()),[stamp]);
  assert.equal(fs.readFileSync(f.native,'utf8'),'fixture '+table);
  assert.equal(fs.readFileSync(f.native+'.lootgoblin.bak','utf8'),'original');
});

test('A concurrent plugin-directory change cannot commit a shared loader removal',async t=>{
  const f=fixture(t);
  await f.install();
  const before=f.snapshot();
  const other=f.shvi('plugins/other.asi.disabled');
  const unlink=fs.unlinkSync;
  t.mock.method(fs,'unlinkSync',file=>{
    unlink(file);
    if(file===f.asi) f.put(other,'new plugin');
  });
  const r=await manager.runUninstall(f.opts);
  assert.equal(r.ok,false);
  assert.equal(fs.readFileSync(other,'utf8'),'new plugin');
  fs.unlinkSync(other);
  assert.deepEqual(f.snapshot(),before);
});

test('Uninstall rollback never overwrites a concurrent replacement',async t=>{
  const f=fixture(t);
  await f.install();
  const original=fs.statSync(f.asi,{bigint:true}).ino;
  const before=f.receipts();
  const rename=fs.renameSync;
  t.mock.method(fs,'renameSync',(from,to)=>{
    if(to===f.opts.configPath) {
      f.put(f.asi,'external replacement');
      throw Error('receipt denied');
    }
    rename(from,to);
  });
  const r=await manager.runUninstall(f.opts);
  assert.equal(r.ok,false);
  assert.match(r.output,/Rollback/);
  assert.equal(fs.readFileSync(f.asi,'utf8'),'external replacement');
  assert.deepEqual(f.receipts(),before);
  const held=fs.readdirSync(path.dirname(f.asi)).find(n=>n.endsWith('.undo'));
  assert.equal(fs.statSync(f.shvi('plugins/'+held),{bigint:true}).ino,original);
});

test('Pause rechecks the game after reading the receipt and never replaces an existing destination',async t=>{
  const f=fixture(t);
  await f.install();
  const before=f.snapshot();
  let probes=0;
  f.running.mock.mockImplementation(()=>++probes===1?[]:[f.exe]);
  assert.throws(()=>manager.setPluginPaused(f.opts.configPath,true,f.opts.repoRoot),/close the game/i);
  assert.deepEqual(f.snapshot(),before);
  f.running.mock.mockImplementation(()=>[]);
  const link=fs.linkSync;
  t.mock.method(fs,'linkSync',(src,dst)=>{
    if(src===f.asi) f.put(dst,'concurrent');
    link(src,dst);
  });
  assert.throws(()=>manager.setPluginPaused(f.opts.configPath,true,f.opts.repoRoot),/EEXIST/);
  assert.equal(fs.readFileSync(f.asi+'.disabled','utf8'),'concurrent');
  fs.unlinkSync(f.asi+'.disabled');
  assert.deepEqual(f.snapshot(),before);
});

test('A config edit after staging cannot be overwritten by a stale receipt commit',async t=>{
  const f=fixture(t);
  await f.install();
  const before=f.snapshot();
  const old=fs.readFileSync(f.opts.configPath);
  const edited=JSON.stringify({...JSON.parse(old),guideVersion:'external edit'});
  const write=fs.writeFileSync;
  t.mock.method(fs,'writeFileSync',(fd,data,...rest)=>{
    write(fd,data,...rest);
    if(typeof fd==='number' && data.includes('ownedRuntimeFiles')) write(f.opts.configPath,edited);
  });
  const result=await manager.runUninstall(f.opts);
  assert.equal(result.ok,false,result.output);
  assert.equal(fs.readFileSync(f.opts.configPath,'utf8'),edited);
  write(f.opts.configPath,old);
  assert.deepEqual(f.snapshot(),before);
});

test('Uninstaller returns the actual PowerShell status through pause', {skip:process.platform!=='win32'},t=>{
  const root=fs.mkdtempSync(path.join(__dirname,'ownership-bat-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,'scripts'));
  fs.copyFileSync(path.resolve(__dirname,'../../Uninstall-Tracker.bat'),path.join(root,'Uninstall-Tracker.bat'));
  for (const status of [0,37]) {
    fs.writeFileSync(path.join(root,'scripts/uninstall.ps1'),`exit ${status}`);
    const r=require('node:child_process').spawnSync('cmd.exe',['/d','/c','Uninstall-Tracker.bat'],
      {cwd:root,input:'\n',encoding:'utf8',timeout:15000});
    assert.equal(r.status,status,r.stderr);
  }
});

// A real Windows share-mode denial, rather than a monkey-patched fs call.
// The helper owns only a disposable test fixture; it is released before cleanup.
async function holdWindowsFile(file) {
  const {spawn}=require('node:child_process');
  const ps="$ErrorActionPreference='Stop'; $s=[IO.File]::Open($env:LGT_TEST_LOCK_FILE,'Open','Read','Read'); try {[Console]::WriteLine('LOCKED'); [Console]::In.ReadLine() | Out-Null} finally {$s.Dispose()}";
  const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',ps],{
    windowsHide:true,env:{...process.env,LGT_TEST_LOCK_FILE:file},stdio:['pipe','pipe','pipe']});
  let error='';
  child.stderr.on('data',b=>error+=String(b));
  const finished=new Promise(resolve=>child.once('close',resolve));
  try {
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Lock helper timed out: '+error)),10000);
      child.on('error',e=>{clearTimeout(timer);reject(e);});
      child.once('close',code=>{clearTimeout(timer);reject(Error('Lock helper exited '+code+': '+error));});
      let output='';
      child.stdout.on('data',b=>{output+=String(b);if(output.includes('LOCKED')){clearTimeout(timer);resolve();}});
    });
    return async()=>{child.stdin.end('\n');assert.equal(await finished,0,error);};
  } catch(e) {child.kill();await finished;throw e;}
}
if(process.platform==='win32') for(const hosted of [false,true]) for(const action of ['upgrade','remove']) {
  test((hosted?'Hosted':'Legacy')+' real Windows file lock: '+action+' leaves installation intact',async t=>{
    const f=fixture(t,hosted);
    await f.install();
    if(action==='upgrade') f.put(f.src(plugin),'new version');
    const before=f.snapshot();
    const release=await holdWindowsFile(action==='upgrade'?f.asi:f.shvi('shvi_crash.exe'));
    try {
      const result=action==='upgrade'?await manager.runDeploy(f.opts):await manager.runUninstall(f.opts);
      assert.equal(result.ok,false,result.output);
      assert.deepEqual(f.snapshot(),before);
    } finally {await release();}
    const retry=action==='upgrade'?await manager.runDeploy(f.opts):await manager.runUninstall(f.opts);
    assert.ok(retry.ok,retry.output);
    if(action==='upgrade') assert.equal(fs.readFileSync(f.asi,'utf8'),'new version');
    else assert.equal(fs.existsSync(f.asi),false);
  });
}
