'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');
const cp=require('node:child_process');
const resolver=require('../port_resolver');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const core=()=>{
  const b=Buffer.alloc(1024);
  b.write('MZ'); b.writeUInt32LE(128,60); b.write('PE\0\0',128);
  b.writeUInt16LE(0x8664,132); b.writeUInt16LE(1,134);
  b.writeUInt16LE(240,148); b.writeUInt16LE(0x202,150); b.writeUInt16LE(0x20b,152);
  b.write('.rdata',392); b.write('LARP_MODS_DIR\0LARP_NO_MODS\0',512);
  return b;
};
function cases(t, pair, real=false) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-issue30-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const runner=path.join(root,'runner'), scripts=path.join(root,'scripts');
  fs.mkdirSync(runner); fs.mkdirSync(scripts);
  const spec={host:'vodka-continued.exe',version:'test',proxySha256:sha(pair[0]),coreSha256:sha(pair[1])};
  if(real) assert.ok(resolver.rules.hostedVisePairs.some(p=>p.host===spec.host && p.proxySha256===spec.proxySha256 && p.coreSha256===spec.coreSha256));
  else {const pairs=resolver.rules.hostedVisePairs; resolver.rules.hostedVisePairs=[...pairs,spec];t.after(()=>resolver.rules.hostedVisePairs=pairs);}
  fs.copyFileSync(path.resolve(__dirname,'../../scripts/port-resolver.ps1'),path.join(scripts,'port-resolver.ps1'));
  fs.writeFileSync(path.join(scripts,'ports.json'),JSON.stringify(resolver.rules));
  const names=['xinput1_4.dll','vise_core.dll'];
  function put(n,b) {const f=path.join(runner,n);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,b);}
  const ps=()=>cp.spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    "$ErrorActionPreference='Stop'; . $env:LGT_TEST_RESOLVER; try { Resolve-TrackerPort $env:LGT_TEST_ROOT '' | Out-Null; 'OK' } catch { $_.Exception.Message; exit 1 }"],
    {encoding:'utf8',env:{...process.env,PSModulePath:path.join(process.env.SystemRoot,"System32/WindowsPowerShell/v1.0/Modules"),LGT_TEST_RESOLVER:path.join(scripts,'port-resolver.ps1'),LGT_TEST_ROOT:runner}});
  function check(allowed, msg) {
    const before=fs.readdirSync(runner,{recursive:true}).sort();
    const res=resolver.resolvePort('vodka',runner);
    assert.equal(res.canInstall,allowed,res.reason);
    if(msg)assert.match(res.reason,msg);
    if(process.platform==='win32'){const r=ps();assert.equal(r.status,allowed?0:1,r.stdout+r.stderr);if(msg)assert.match(r.stdout+r.stderr,msg);}
    assert.deepEqual(fs.readdirSync(runner,{recursive:true}).sort(),before);
  }
  put(spec.host,core()); put('launcher-config.json','{"launch":{"renderer":"normal"}}');
  check(true);
  put(names[0],pair[0]); check(false,/proxy/);
  put(names[1],pair[1]); check(true);
  put(names[1],Buffer.from('foreign')); check(false,/proxy/);
  put(names[1],pair[1]); check(true);
  put('shvi/ScriptHookVI.dll','duplicate'); check(false,/proxy/);
  fs.unlinkSync(path.join(runner,'shvi/ScriptHookVI.dll'));check(true);
  put('plugins/LootGoblinScriptHookVI.asi','duplicate');check(false,/proxy/);
  fs.unlinkSync(path.join(runner,'plugins/LootGoblinScriptHookVI.asi'));
  put('launcher-config.json','{"launch":{"renderer":"native"}}');check(false,/Native/);
  put('launcher-config.json','{"launch":{"renderer":"normal"}}');
  put('native/vodka-native.exe',core());check(true);
  put('launcher-config.json','{"launch":{}}');check(false,/Legacy and Native/);
  put('launcher-config.json','{"launch":{"renderer":"legacy"}}');check(false,/Native/);
  put('launcher-config.json','{"launch":{"renderer":"normal"}}');check(true);
  const oldAppData=process.env.APPDATA;
  const appData=path.join(root,'isolated-appdata');
  process.env.APPDATA=appData;
  t.after(()=>{if(oldAppData===undefined)delete process.env.APPDATA;else process.env.APPDATA=oldAppData;});
  const external=path.join(appData,'app.skuza.vodka','launcher-config.json');
  fs.mkdirSync(path.dirname(external),{recursive:true});
  fs.unlinkSync(path.join(runner,'launcher-config.json'));
  const config=exe=>JSON.stringify({launch:{renderer:'normal'},paths:{larpExe:exe}});
  fs.writeFileSync(external,config(path.join(runner,spec.host)));check(true);
  fs.writeFileSync(external,config(path.join(root,'other',spec.host)));check(false,/Legacy and Native/);
  fs.writeFileSync(external,config(path.join(runner,spec.host)));
  put('vodka-portable.txt','');check(false,/Legacy and Native/);fs.unlinkSync(path.join(runner,'vodka-portable.txt'));
  put('launcher-config.json','{"launch":{"renderer":"normal"}}');
  fs.unlinkSync(path.join(runner,'native/vodka-native.exe'));
  fs.renameSync(path.join(runner,spec.host),path.join(runner,'tequila.exe'));check(false,/proxy/);
  fs.renameSync(path.join(runner,'tequila.exe'),path.join(runner,spec.host));check(true);
  assert.deepEqual(fs.readFileSync(path.join(runner,names[0])),pair[0]);
  assert.deepEqual(fs.readFileSync(path.join(runner,names[1])),pair[1]);
}
test('Issue #30, synthetic hash-pinned VISE pair, Full and Lite resolvers',t=>cases(t,[Buffer.from('test proxy'),Buffer.from('test core')]));
test('Issue #30, exact official VISE pair, Full and Lite resolvers',{skip:!process.env.LGT_VISE_FIXTURE_ROOT},t=>{
  const dir=process.env.LGT_VISE_FIXTURE_ROOT;
  cases(t,['xinput1_4.dll','vise_core.dll'].map(n=>fs.readFileSync(path.join(dir,n))),true);
});


test('Issue #34, exact official VISE 1.2.2 in Continued Legacy only, Full and Lite resolvers',{skip:!process.env.LGT_VISE122_FIXTURE_ROOT},t=>{
  const dir=process.env.LGT_VISE122_FIXTURE_ROOT;
  cases(t,['xinput1_4.dll','vise_core.dll'].map(n=>fs.readFileSync(path.join(dir,n))),true);
});
