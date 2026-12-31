'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { detectVodkaEnvironment, runDeploy, runUninstall, runDiagnose,
  saveConfig, setPluginPaused, autoSyncInstalledPlugin } = require('../vodka_manager');

test('LMB Native Setup: detect current and partial installations; never write into the native root or stale hosted bin', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lgt-lmb-native-'));
  try {
    const root = path.join(temp, 'native'), bin = path.join(root, 'bin'), cfg = path.join(temp, 'config.json');
    fs.mkdirSync(bin, { recursive:true });
    fs.writeFileSync(path.join(root, 'larp.exe'), 'converted fixture');
    fs.writeFileSync(path.join(bin, 'larp.exe'), 'old hosted fixture');
    const keep = path.join(root, 'xinput1_4.dll');
    fs.writeFileSync(keep, 'existing file');
    for (const markers of [['larp-manifest.json'], ['native-vi-manifest.json'], ['larp_hal.dll', 'larp_runtime.dll']]) {
      markers.forEach(m => fs.writeFileSync(path.join(root, m), 'marker'));
      for (const selected of [root, bin]) {
        const request = {runtimeMode:'larpcity', vodkaDir:selected, configPath:cfg};
        saveConfig(request, cfg);
        const before = fs.readFileSync(cfg, 'utf8');
        assert.equal(detectVodkaEnvironment(cfg).detected.nativeLmb, true);
        assert.equal(detectVodkaEnvironment(cfg).detected.asiInstalled, false);
        for (const result of [await runDeploy(request), await runDeploy({...request,dryRun:true}),
          await runUninstall(request), await runDiagnose(request)]) {
          assert.equal(result.ok, false);
          assert.match(result.output, /Converted Native runtime detected/);
        }
        assert.throws(() => setPluginPaused(cfg, true), /Converted Native runtime detected/);
        assert.equal(autoSyncInstalledPlugin({configPath:cfg}).status, 'unsupported_runtime');
        assert.equal(fs.readFileSync(cfg, 'utf8'), before);
        assert.equal(fs.readFileSync(keep, 'utf8'), 'existing file');
        assert.deepEqual(fs.readdirSync(bin), ['larp.exe']);
        assert.deepEqual(fs.readdirSync(root).sort(), ['bin','larp.exe','xinput1_4.dll',...markers].sort());
      }
      markers.forEach(m => fs.unlinkSync(path.join(root, m)));
    }
  } finally { fs.rmSync(temp, {recursive:true, force:true}); }
});

test('Windows Lite Install.cmd recognizes LMB Native Setup before looking for its legacy payload', () => {
  if (process.platform !== 'win32') return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lgt-lmb-lite-'));
  try {
    const bin = path.join(dir,'bin');
    fs.mkdirSync(bin);
    for (const f of ['larp.exe','larp-manifest.json',path.join('bin','larp.exe')]) fs.writeFileSync(path.join(dir,f), 'fixture');
    const cmd = path.resolve(__dirname, '../../lite/Install.cmd');
    for (const loc of [dir,bin]) {
      const r = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d','/s','/c', '""' + cmd + '" -CheckOnly "' + loc + '""'], {
        windowsVerbatimArguments:true, timeout:15000, encoding:'utf8'
      });
      assert.equal(r.error,undefined);
      assert.notEqual(r.status, 0);
      assert.match(r.stdout + r.stderr, /Converted Native runtime detected/);
    }
    assert.deepEqual(fs.readdirSync(dir).sort(), ['bin','larp-manifest.json','larp.exe']);
    assert.deepEqual(fs.readdirSync(bin), ['larp.exe']);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

function peFixture(section) {
  const magic=Buffer.alloc(512);
  magic.write('MZ',0,'ascii');
  magic.writeUInt32LE(64,0x3c);
  magic.write('PE\0\0',64,'latin1');
  magic.writeUInt16LE(0x8664,68);
  magic.writeUInt16LE(1,70);
  magic.writeUInt16LE(240,84);
  magic.writeUInt16LE(0x202,86);
  magic.writeUInt16LE(0x20b,88);
  magic.write(section,64+24+240,'ascii');
  return magic;
}

test('Full and actual Lite CMD detect manifest-less current/legacy Native without blocking hosted PE',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-native-pe-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  // Synthetic packaged Lite source: each integrity-checked file is an inert text fixture.
  const source=path.resolve(__dirname,'../../lite');
  const lite=path.join(dir,'lite');
  const setup=fs.readFileSync(path.join(source,'Setup.ps1'),'utf8');
  const files=[...setup.split('$expected=@(')[1].split(')')[0].matchAll(/'([^']+)'/g)].map(m=>m[1]);
  assert.equal(files.length,12);
  for(const name of files){
    const target=path.join(lite,'plugin',...name.split('\\'));
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(target,'inert '+name);
  }
  const crypto=require('node:crypto');
  const digest=name=>crypto.createHash('sha256').update('inert '+name).digest('hex');
  fs.writeFileSync(path.join(lite,'Setup.ps1'),setup.replace('# BUILD_HASHES',
    files.map(n=>"'"+n+"'='"+digest(n)+"'").join('\r\n')));
  fs.copyFileSync(path.join(source,'Install.cmd'),path.join(lite,'Install.cmd'));
  for (const name of ['ports.json','port-resolver.ps1']) fs.copyFileSync(path.join(source,'../scripts',name),path.join(lite,name));
  for(const [name,native,exe] of [
    ['current-with-nvid',true,'larp.exe'],
    ['legacy-native',true,'Native-VI.exe'],
    ['hosted-text',false,'larp.exe'],
    ['truncated-header',false,'larp.exe'],
  ]){
    const root=path.join(dir,name),bin=path.join(root,'bin');
    fs.mkdirSync(bin,{recursive:true});
    let sample=peFixture(name==='hosted-text'?'.text':'.nvid');
    if(name==='truncated-header') sample=sample.subarray(0,337); // ends mid section table
    fs.writeFileSync(path.join(root,exe),sample);
    const configPath=path.join(dir,name+'.json');
    // Test a clean hosted root, then an ambiguous root and an explicit bin.
    for(const [selected,nested] of [[root,false],[root,true],[bin,true]]){
      if(nested)fs.writeFileSync(path.join(bin,'larp.exe'),peFixture('.text'));
      const ambiguous=!native && nested && selected===root;
      const corrupt=name==='truncated-header' && selected===root && !nested;
      const request={runtimeMode:'larpcity',vodkaDir:selected,configPath,dryRun:true};
      saveConfig(request,configPath);
      assert.equal(detectVodkaEnvironment(configPath).detected.nativeLmb,native,name);
      const full=await runDeploy(request);
      assert.equal(full.ok,!native && !ambiguous && !corrupt,full.output);
      if(corrupt)assert.match(full.output,/Invalid x64 runner/);
      if(ambiguous)assert.match(full.output,/Multiple runner cores/);
      if(native)assert.match(full.output,/Converted Native runtime detected/);
      if(process.platform==='win32'){
        const cmd=path.join(lite,'Install.cmd');
        const result=spawnSync(process.env.ComSpec||'cmd.exe',['/d','/s','/c',
          '""'+cmd+'" -CheckOnly "'+selected+'""'],{windowsVerbatimArguments:true,timeout:15000,encoding:'utf8'});
        assert.equal(result.error,undefined);
        if(native){
          assert.notEqual(result.status,0);
          assert.match(result.stdout+result.stderr,/Converted Native runtime detected/);
        }else if(ambiguous){
          assert.equal(result.status,1);
          assert.match(result.stdout+result.stderr,/Multiple runner cores/);
        }else if(corrupt){
          assert.equal(result.status,1);
          assert.match(result.stdout+result.stderr,/Invalid x64 runner/);
        }else assert.equal(result.status,0,result.stdout+result.stderr);
      }
    }
    assert.deepEqual(fs.readdirSync(root).sort(),[exe,'bin'].sort());
    assert.deepEqual(fs.readdirSync(bin),['larp.exe']);
  }
});
