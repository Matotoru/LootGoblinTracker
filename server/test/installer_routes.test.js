'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');
const crypto=require('node:crypto');
const cp=require('node:child_process');
const ports=require('../port_resolver');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function pe(dll=false) {
  const b=Buffer.alloc(1024);
  b.write('MZ'); b.writeUInt32LE(128,60); b.write('PE\0\0',128);
  b.writeUInt16LE(0x8664,132); b.writeUInt16LE(1,134);
  b.writeUInt16LE(240,148); b.writeUInt16LE(dll?0x2202:0x202,150); b.writeUInt16LE(0x20b,152);
  b.write('.rdata',392); b.write('LARP_MODS_DIR\0LARP_NO_MODS\0',512);
  return b;
}
const stock='\uFEFF; config\r\n[VISE]\r\nplugins_dir = plugins # local\r\nprofiles_dir=profiles\r\nlog_level=debug\r\nhide_cursor=1\r\n';
function matrix(t,version='1.2.5') {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-installer-'));
  const rules=ports.rules, saved=structuredClone(rules);
  t.after(()=>{Object.assign(rules,saved);fs.rmSync(dir,{recursive:true,force:true});});
  const host='vodka-continued.exe';
  const files={'xinput1_4.dll':'proxy','vise_core.dll':'core','profiles/1.0.2.1.json':'profile',
    'profiles/natives.1.0.2.1.json':'table','vise.ini':stock,'plugins/other.asi':'preserve'};
  rules.hostedVisePairs=[{host,version,proxySha256:sha('proxy'),coreSha256:sha('core')}];
  rules.positionHostFiles={'profiles/1.0.2.1.json':sha('profile'),'profiles/natives.1.0.2.1.json':sha('table')};
  const continued={[host]:pe(),'vodka-continued-launcher.exe':pe(),'native/vodka-native.exe':pe(),'native/hustler_game.dll':pe(true)};
  Object.values(continued).forEach((b,i)=>b.writeUInt32LE(i+1,136));
  rules.continuedNative=[{version:'fixture',files:Object.fromEntries(Object.entries(continued).map(([k,b])=>[k,sha(b)]))}];
  const rows=[];
  function add(name,kind,changes,expected) {
    const root=path.join(dir,name), suspect=kind==='suspect';
    const base=suspect?path.join(root,'native','native'):root;
    const tree=suspect?{'../suspect-native.exe':pe(),'suspect_native.dll':pe(true)}:
      {...continued,'launcher-config.json':JSON.stringify({launch:{renderer:kind}})};
    for (const [k,v] of Object.entries({...files,...tree,...changes})) {
      if(v===null)continue;
      const f=path.join(base,k);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,v);
    }
    for(const input of suspect?[base,path.dirname(base)]:[base])rows.push({input,base,expected});
    return base;
  }
  function verify() {
    const snapshot=()=>fs.readdirSync(dir,{recursive:true}).sort().map(rel=>{
      const p=path.join(dir,rel);return [rel,fs.statSync(p).isFile()?sha(fs.readFileSync(p)):'dir'];
    });
    const ps=path.join(dir,'port-resolver.ps1');
    fs.copyFileSync(path.resolve(__dirname,'../../scripts/port-resolver.ps1'),ps);
    fs.writeFileSync(path.join(dir,'ports.json'),JSON.stringify(rules));
    const before=snapshot();
    const lite=process.platform==='win32'?JSON.parse(cp.execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',`
      $ErrorActionPreference='Stop'; Set-StrictMode -Version Latest; . $env:LGT_PS
      $result=foreach($root in ($env:LGT_INPUT | ConvertFrom-Json)){
        try {$r=Resolve-TrackerPort $root ''; @{layout=$r['Layout'];base=$r['Base'];runner=$r['RunnerPath'];lock=$r['LockRoot'];service=$r['ServicePath'];plugin=$r['PluginRoot'];loader=$r['Loader']}}
        catch {@{layout='';reason=$_.Exception.Message}}
      }
      ConvertTo-Json -Compress -InputObject @($result)`],{encoding:'utf8',env:{...process.env,
        PSModulePath:path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/Modules'),LGT_PS:ps,
        LGT_INPUT:JSON.stringify(rows.map(r=>r.input))}})):null;
    for(const [i,{input,base,expected}] of rows.entries()){
      const r=ports.resolvePort('auto',input);
      assert.equal(r.canInstall?r.layout:'',expected,input+' '+r.reason);
      if(lite)assert.equal(lite[i].layout,expected,input+' '+lite[i].reason);
      if(/^ini\d+/.test(path.relative(dir,input)) && !expected) {
        assert.match(r.reason,/vise\.ini/i);
        if(lite)assert.match(lite[i].reason,/vise\.ini/i);
      }
      if(expected==='position'){
        const runner=base.endsWith('native')?path.join(base,'../suspect-native.exe'):path.join(base,'native/vodka-native.exe');
        assert.equal(r.base,base);assert.equal(r.lockRoot,base);assert.equal(r.runnerPath,runner);
        assert.equal(r.capabilities.liveTracking,'position-only');
        assert.equal(ports.resolvePort('position',input).base,base);
        const service=path.join(base,base.endsWith('native')?(base.includes('darner')?'darner_native.dll':'suspect_native.dll'):'native/hustler_game.dll');
        const plugin=path.join(base,'plugins'),loader='VISE '+version;
        assert.deepEqual([r.servicePath,r.pluginRoot,r.loader],[service,plugin,loader]);
        if(lite)assert.deepEqual(lite[i],{base,layout:expected,runner,lock:base,service,plugin,loader});
      }
    }
    assert.deepEqual(snapshot(),before);
  }
  return {add,verify,dir};
}
test('Suspect outer and inner resolve one plugin root; unsafe INI and duplicate loaders stay untouched',t=>{
  const {add,verify}=matrix(t);
  add('benign','suspect',{},'position');
  const incomplete=add('no-table','suspect',{'profiles/natives.1.0.2.1.json':null},'');
  assert.match(ports.resolvePort('auto',incomplete).reason,/VISE profile: .*natives\.1\.0\.2\.1\.json$/);
  add('darner','suspect',{'suspect_native.dll':null,'darner_native.dll':pe(true)},'position');
  for(const [n,v] of Object.entries({both:{'darner_native.dll':pe(true)},badPE:{'../suspect-native.exe':''},
    mixed:{'vise_core.dll':'other'},disabled:{'xinput1_4.dll.off':'other'},dup:{'scripts/disabled/auto_tracker.asi':'other'},
    profile:{'profiles/unreviewed.json':'{}'},missing:{'vise.ini':null}}))add(n,'suspect',v,'');
  for(const [i,ini] of ['plugins_dir=../plugins','profiles_dir=D:\\foo','plugins_dir=C:plugins','plugins_dir=plugins:ads',
    'plugins_dir=plugins\nPLUGINS_DIR=plugins','load_plugins=false','enable_plugins=0','[other]\nx=1',
    'scripts_dir=..\\scripts','[VISE]','plugins_dir=plugins\0','=1'].entries())
    add('ini'+i,'suspect',{'vise.ini':'[vise]\nlog_level=info\n'+ini},'');
  verify();
});
test('Continued Native requires a complete reviewed desktop bundle and active matching VISE',t=>{
  const {add,verify}=matrix(t);
  add('hosted','normal',{},'mods');
  add('desktop','native',{},'position');
  for(const [i,change] of [{'native/vodka-native.exe':null},{'native/hustler_game.dll':pe(true)},{'vodka-continued-launcher.exe':pe()},
    {'vodka-continued-launcher.exe':null},{'native/plugins/auto_tracker.asi':'dup'},
    {'mods/ScriptHookVI.dll':'other'},{'xinput1_4.dll.disabled':'off'},{'vise_core.dll':'mixed'},
    {'.vise-install-manifest.json':'{}'},{'launcher-config.json':'{"launch":{"renderer":"native","renderer":"normal"}}'},
    {'launcher-config.json':'{"launch":{"renderer":"native","customEnv":{"VODKA_NATIVE_VISE_DIR":"D:/other"}}}'}
  ].entries())add('reject'+i,'native',change,'');
  add('unknown','other',{},'');
  verify();
});

test('Full uses the same service lock as Lite for Suspect and Continued position routes',async t=>{
  const {add}=matrix(t), manager=require('../vodka_manager');
  t.mock.method(ports,'runningImages',()=>[]);
  for(const kind of ['suspect','native']){
    const base=add('actual-lock-'+kind,kind,{},'position');
    const configPath=path.join(base,'tracker-config.json');
    const input=kind==='suspect'?path.dirname(base):base;
    const opts={runtimeMode:'position',vodkaDir:input,configPath};
    manager.saveConfig(opts,configPath);
    const lock=path.join(base,'.lgt-install.lock'),target=path.join(base,'plugins',ports.rules.position.file);
    fs.writeFileSync(lock,'do not touch');
    try {
      for(const folder of kind==='suspect'?[input,base]:[input]){
        const r=await manager.runDeploy({...opts,vodkaDir:folder});
        assert.equal(r.ok,false,'Full ignored the service lock: '+r.output);
        assert.match(r.output,/locked/i);
        assert.equal(fs.readFileSync(lock,'utf8'),'do not touch');
        assert.equal(fs.existsSync(target),false);
      }
    } finally {fs.unlinkSync(lock);}
    assert.ok((await manager.runDeploy(opts)).ok);
    assert.ok(fs.existsSync(target));
    fs.writeFileSync(lock,'Lite holds lock');
    try {
      const r=await manager.runUninstall(opts);
      assert.equal(r.ok,false,r.output);
      assert.match(r.output,/locked/i);
      assert.ok(fs.existsSync(target));
    } finally {fs.unlinkSync(lock);}
    assert.ok((await manager.runUninstall(opts)).ok);
    assert.equal(fs.existsSync(target),false);
    // Host files can be removed or updated independently of the tracker.
    // The existing receipt must still allow safe cleanup at the same target.
    assert.ok((await manager.runDeploy(opts)).ok);
    fs.unlinkSync(path.join(base,'vise_core.dll'));
    fs.writeFileSync(lock,'Lite holds lock');
    try {
      const r=await manager.runUninstall(opts);
      assert.equal(r.ok,false,r.output);
      assert.match(r.output,/locked/i);
      assert.ok(fs.existsSync(target));
    } finally {fs.unlinkSync(lock);}
    const cleaned=await manager.runUninstall(opts);
    assert.ok(cleaned.ok,cleaned.output);
    assert.equal(fs.existsSync(target),false);
    assert.equal(fs.readFileSync(path.join(base,'plugins/other.asi'),'utf8'),'preserve');
  }
});

for (const version of ['1.2.1','1.2.2','1.2.5']) {
  test('Full and Lite accept official frame generation modes only for VISE '+version,t=>{
    const {add,verify}=matrix(t,version);
    for(const mode of ['auto','automatic','SAFE','off','on','true','false','1','0','other']) {
      const expected=['auto','automatic','SAFE','off'].includes(mode)?'position':'';
      add('fg-'+mode,'suspect',{'vise.ini':stock+'frame_gen_compat = '+mode},expected);
    }
    for(const mode of ['automatic','yes','no','unknown']) {
      add('input-'+mode,'suspect',{'vise.ini':stock+'game_input_fallback = '+mode},mode==='unknown'?'':'position');
    }
    for(const ms of [0,100000,119999,120000,120001]) {
      add('delay-'+ms,'suspect',{'vise.ini':stock+'overlay_init_delay_ms = '+ms},ms>120000?'':'position');
    }
    verify();
  });
}

test('Continued Native Lite file picker selects the desktop EXE, keeping the internal runner binding',t=>{
  if (process.platform!=='win32') return;
  const {add,dir}=matrix(t);
  const root=add('desktop','native',{},'position');
  const bundle=path.join(dir,'bundle');
  fs.mkdirSync(path.join(bundle,'plugin'),{recursive:true});
  fs.copyFileSync(path.resolve(__dirname,'../../lite/Setup.ps1'),path.join(bundle,'Setup.ps1'));
  fs.copyFileSync(path.resolve(__dirname,'../../scripts/port-resolver.ps1'),path.join(bundle,'port-resolver.ps1'));
  fs.writeFileSync(path.join(bundle,'plugin',ports.rules.position.file),'test payload');
  ports.rules.position.sha256=sha('test payload');
  fs.writeFileSync(path.join(bundle,'ports.json'),JSON.stringify(ports.rules));
  // Drive the no-GameDir branch, replacing only the Windows file picker.
  const script=path.join(dir,'select.ps1');
  fs.writeFileSync(script,`
    $ErrorActionPreference='Stop'
    function New-Object([string]$TypeName) {
      if ($TypeName -ne 'Windows.Forms.OpenFileDialog') {throw "Unexpected dialog: $TypeName"}
      $dialog=[pscustomobject]@{FileName=$env:LGT_PICK;Filter='';Title=''}
      Add-Member -InputObject $dialog -MemberType ScriptMethod -Name ShowDialog -Value { 'OK' }
      Add-Member -InputObject $dialog -MemberType ScriptMethod -Name Dispose -Value {}
      return $dialog
    }
    (& "$PSScriptRoot/bundle/Setup.ps1" -CheckOnly).Target
  `);
  const result=cp.spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script],
    {encoding:'utf8',env:{...process.env,LGT_PICK:path.join(root,'vodka-continued.exe')}});
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout.trim(),path.join(root,'plugins',ports.rules.position.file));
});

for (const change of ['missing core','different renderer','mixed host','upgrade before receipt']) {
  test('HTTP Full rechecks the verified installation on '+change,async t=>{
    const {add,dir}=matrix(t);
    const normal=change==='mixed host';
    const root=add('desktop',normal?'normal':'native',{},normal?'mods':'position');
    const configPath=path.join(dir,'config.json');
    const plugin=path.join(root,normal?'mods/shvi/plugins/auto_tracker.asi':'plugins/LootGoblinPosition.asi');
    const upgrade=change==='upgrade before receipt';
    const repoRoot=path.resolve(__dirname,'../..');
    t.mock.method(ports,'runningImages',()=>[]);
    const srv=require('../index').createServer({rootDir:repoRoot,configPath,bindHost:'127.0.0.1',
      httpPort:0,udpPort:0,wsPort:0,commandUdpPort:0,enableAutoPluginSync:false,enableSaveWatcher:false,saveDirs:[]});
    const info=await srv.start();
    t.after(()=>srv.stop());
    const origin='http://127.0.0.1:'+info.httpPort;
    async function post(name,body) {
      const response=await fetch(origin+'/api/vodka/'+name,{method:'POST',
        headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
      return response.json();
    }
    assert.ok((await post('config',{setupStep:'paths',runtimeMode:'auto',vodkaDir:root,saveDir:''})).ok);
    if(upgrade){
      assert.ok((await post('deploy',{mode:'all'})).ok);
      const saved=JSON.parse(fs.readFileSync(configPath));
      const receipt=Object.values(saved.ownedRuntimeFiles)[0];
      fs.writeFileSync(plugin,'old position');
      receipt.hash=ports.rules.position.previousSha256=sha('old position');
      fs.writeFileSync(configPath,JSON.stringify(saved));
    }
    const before=fs.readFileSync(configPath);
    const open=fs.openSync, link=fs.linkSync;
    let hit=false,published=false;
    t.mock.method(fs,'linkSync',(src,dst)=>{
      if(dst===plugin) published=true;
      return link(src,dst);
    });
    t.mock.method(fs,'openSync',(file,...args)=>{
      const fd=open(file,...args);
      const prefix=upgrade?configPath+'.':plugin+'.lootgoblin.';
      if(!hit && typeof file==='string' && file.startsWith(prefix) && file.endsWith('.tmp')){
        hit=true;
        if(change==='different renderer') fs.writeFileSync(path.join(root,'launcher-config.json'),'{"launch":{"renderer":"normal"}}');
        else if(normal) fs.writeFileSync(path.join(root,'vise_core.dll'),'mixed');
        else fs.unlinkSync(path.join(root,'vise_core.dll'));
      }
      return fd;
    });
    const result=await post('deploy',{mode:'all'});
    assert.ok(hit,result.output);
    assert.equal(result.ok,false,result.output);
    assert.deepEqual(fs.readFileSync(configPath),before);
    if(upgrade) assert.equal(fs.readFileSync(plugin,'utf8'),'old position');
    else {
      assert.equal(published,false);
      assert.equal(fs.existsSync(plugin),false);
    }
    assert.equal(fs.readFileSync(path.join(root,'plugins/other.asi'),'utf8'),'preserve');
  });
}
