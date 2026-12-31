'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const rules = require('../scripts/ports.json');

const file = p => fs.lstatSync(p,{throwIfNoEntry:false})?.isFile();
const dir = p => fs.lstatSync(p,{throwIfNoEntry:false})?.isDirectory();
const names = [...rules.hosts.map(h=>h.exe), ...rules.otherCores, ...rules.discoveryOnly];
const markers = new Map();

// Inspect data only. The loader switches are compiled into the hosted Rust
// runners. The launcher and the generated Tequila native image are not hosts.
function hostedImage(p,kind='hosted') {
  const stat = fs.lstatSync(p);
  const key = [kind,p,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join('|');
  if (markers.has(key)) return markers.get(key);
  const fd = fs.openSync(p,'r');
  try {
    const b = Buffer.alloc(512*1024);
    let tail = '', missing = rules.markers;
    for (let offset=0;offset<128*1024*1024;offset+=b.length) {
      const n = fs.readSync(fd,b,0,b.length,offset);
      if (!n) break;
      if (!offset) {
        const pe = b.readUInt32LE(60);
        if (n<64 || b.readUInt16LE(0)!==0x5a4d || pe<64 || pe+26>n ||
            b.readUInt32LE(pe)!==0x4550 || b.readUInt16LE(pe+4)!==0x8664 ||
            b.readUInt16LE(pe+24)!==0x20b || (b.readUInt16LE(pe+22)&0x2002)!==(kind==='service'?0x2002:2)) return false;
        const sections = pe+24+b.readUInt16LE(pe+20), count=b.readUInt16LE(pe+6);
        if (!count || count>96 || sections<pe+24+64 || sections+count*40>n) return false;
        // Only a structural x64 check. Native calls still require the live VISE profile.
        if (kind!=='hosted') return true;
        for (let i=0;i<count;i++) if (b.toString('latin1',sections+i*40,sections+i*40+4)==='.nvi') return false;
      }
      const text = tail+b.toString('latin1',0,n);
      missing = missing.filter(marker=>!text.includes(marker));
      if (!missing.length) break;
      tail = text.slice(-32);
    }
    if (markers.size>=16) markers.clear();
    markers.set(key,!missing.length);
    return !missing.length;
  } finally { fs.closeSync(fd); }
}

// Tequila v1.0.0 native program maker, Kept struct in .pcdata.
// This is bounded file-format evidence, never runtime/ABI validation.
function tequilaNativeImage(p) {
  let fd;
  try {
    assertPlainPaths([p]);
    const st=fs.lstatSync(p); if(!st.isFile())return false;
    fd=fs.openSync(p,'r');const h=Buffer.alloc(65536), n=fs.readSync(fd,h,0,h.length,0);
    if(n<64||h.readUInt16LE(0)!==0x5a4d)return false;
    const pe=h.readUInt32LE(60);
    if(pe<64||pe+24+64>n||h.readUInt32LE(pe)!==0x4550||h.readUInt16LE(pe+4)!==0x8664||
       h.readUInt32LE(pe+8)!==1794606036||(h.readUInt16LE(pe+22)&0x2002)!==2||
       h.readUInt16LE(pe+24)!==0x20b||h.readUInt16LE(pe+20)<64)return false;
    const count=h.readUInt16LE(pe+6),table=pe+24+h.readUInt16LE(pe+20);
    const original=0x0b06d000, image=h.readUInt32LE(pe+24+56);
    if(!count||count>96||table+count*40>n||image<=original)return false;
    const sections=[];
    for(let i=0;i<count;i++){
      const a=table+i*40,name=h.toString('ascii',a,a+8).replace(/\0+$/,'');
      if(['.pcdata','.pctext'].includes(name))sections.push({name,rva:h.readUInt32LE(a+12),size:h.readUInt32LE(a+16),raw:h.readUInt32LE(a+20)});
    }
    const data=sections.find(s=>s.name==='.pcdata'), code=sections.find(s=>s.name==='.pctext');
    if(sections.length!==2||!data||!code||data.rva<original||code.rva<=data.rva||code.rva>=image||
       data.size<72||data.raw<table+count*40||data.raw+data.size>st.size||
       !code.size||code.raw<data.raw+data.size||code.raw+code.size>st.size)return false;
    const kept=Buffer.alloc(72);
    return fs.readSync(fd,kept,0,kept.length,data.raw)===kept.length&&
      kept.toString('ascii',0,8)==='HUSTLER2'&&kept.subarray(8,16).toString('hex')==='b99f876b74d4a77f'&&
      kept.readUInt32LE(48)===original;
  }catch{return false;}finally{if(fd!==undefined)fs.closeSync(fd);}
}
function checkExperimentalTequila(root,launch) {
  const at=n=>path.join(root,n);
  const image=at('native/tequila.exe'),service=at('native/tequila_native.dll');
  assertPlainPaths([image,service]);
  if(!file(image)||!file(service)||!tequilaNativeImage(image)||!hostedImage(service,'service'))
    throw Error('Native: experimental Tequila SHVI requires the generated 1.0.2.1 HUSTLER2 image and its service DLL.');
  const conflicts=['xinput1_4.dll','vise_core.dll','dinput8.dll','winmm.dll','version.dll','mods/ViceHook.dll','mods/vise_core.dll',
    'mods/disabled/ViceHook.dll','mods/disabled/vise_core.dll','shvi/ScriptHookVI.dll',
    'plugins/LootGoblinScriptHookVI.asi','plugins/LootGoblinScriptHookVI.asi.disabled'];
  for(const name of [...conflicts,...conflicts.map(n=>'native/'+n),'native/mods/ScriptHookVI.dll','native/mods/disabled/ScriptHookVI.dll','native/mods/all-off.txt']){
    const p=at(name);assertPlainPaths([p]);
    if(fs.lstatSync(p,{throwIfNoEntry:false}))throw Error('Native: experimental SHVI cannot share another loader: '+name);
  }
  for(const key of ['LARP_MOD_COMPAT','LARP_MOD_COMPAT_PATH','LARP_MOD_PE_COMPAT','LARP_MODS_TITLE_WATCH','LARP_HOST_NAME']){
    const value=process.env[key]?.trim();
    if(value && (key==='LARP_HOST_NAME'||!['1','true','on','auto'].includes(value.toLowerCase())))
      throw Error('Native: incompatible custom mod settings: '+key);
  }
  if(launch.customEnv&&JSON.stringify(launch.customEnv).match(/LARP_(?:MOD_COMPAT|MOD_PE_COMPAT|MODS_TITLE_WATCH|HOST_NAME|MODS_DIR|NO_MODS)/i))
    throw Error('Native: remove custom mod compatibility overrides in the launcher before trying SHVI.');
  checkTrackerRoots(root,at('mods/shvi/plugins/auto_tracker.asi'),'tequila.exe',false);
}

function assertPlainPaths(paths) {
  const seen = new Set();
  for (let p of paths.filter(Boolean)) {
    for (p=path.resolve(p);!seen.has(p);p=path.dirname(p)) {
      seen.add(p);
      const st=fs.lstatSync(p,{throwIfNoEntry:false});
      if (st?.isSymbolicLink()) throw Error('Linked installation path: '+p);
    }
  }
}

// Known VISE proxy/core pair coexisted with hosted SHVI in Continued Normal
// (same title image and session in recorded logs). Leave all VISE files alone.
// No exception for a root SHVI bridge, partial, unknown or mixed loader.
function hostedProxyConflict(root,host) {
  const at=n=>path.join(root,n);
  const detected=['xinput1_4.dll','vise_core.dll','xinput1_4.dll.off','xinput1_4.dll.disabled','vise_core.dll.disabled','shvi/ScriptHookVI.dll',
    'plugins/LootGoblinScriptHookVI.asi','plugins/LootGoblinScriptHookVI.asi.disabled']
    .filter(n=>fs.lstatSync(at(n),{throwIfNoEntry:false}));
  if (!detected.length) return '';
  const pair=['xinput1_4.dll','vise_core.dll'];
  if (detected.length===2 && pair.every(n=>detected.includes(n))) {
    assertPlainPaths(pair.map(at));
    const hash=n=>{
      const st=fs.lstatSync(at(n));
      if (!st.isFile() || st.nlink!==1 || st.size>32*1024*1024) return '';
      return crypto.createHash('sha256').update(fs.readFileSync(at(n))).digest('hex');
    };
    const proxySha256=hash(pair[0]),coreSha256=hash(pair[1]);
    if (rules.hostedVisePairs.some(p=>p.host===host.exe &&
        p.proxySha256===proxySha256 && p.coreSha256===coreSha256)) {
      if (fs.lstatSync(at('vise.ini'),{throwIfNoEntry:false})) checkViseIni(at('vise.ini'));
      return '';
    }
  }
  return 'Conflicting runner proxy or loader: '+detected.join(', ')+
    '. Unknown, incomplete or duplicate loader; no files changed.';
}

// A launcher may keep Classic and Native side by side. A second tracker in
// either chain can publish progress twice, even if a different engine was selected.
function checkTrackerRoots(root, target, exe, viaVise) {
  const roots=[root];
  // Check both sides of a split runner layout, even when bin was selected directly.
  if (path.basename(root).toLowerCase()==='bin') roots.push(path.dirname(root));
  else if (dir(path.join(root,'bin'))) roots.push(path.join(root,'bin'));
  if (['tequila.exe','vodka-continued.exe'].includes(exe)) roots.push(path.join(root,'native'));
  if (exe==='suspect-classic.exe') {
    if (path.basename(path.dirname(root)).toLowerCase()!=='versions')
      throw Error('Select the version-specific Classic engine folder under versions with matching ScriptHook VI.');
    const home=path.resolve(root,'../..');
    const shared=path.join(home,'mods');
    assertPlainPaths([shared]);
    if (fs.lstatSync(path.join(shared,'ScriptHookVI.dll'),{throwIfNoEntry:false})) throw Error('Shared ScriptHook VI loader detected: '+shared);
    roots.push(home);
  }
  for (const base of roots) for (const rel of ['',...rules.trackerDirs,...rules.position.extraTrackerDirs]) {
    // When VISE owns XInput, the old proxy tree is dormant. Its bytes
    // are preserved for explicit rollback (the opt-in bridge is separate).
    if (viaVise && base===root && rel==='shvi/plugins') continue;
    const folder=path.join(base,rel);
    assertPlainPaths([folder]);
    if (!dir(folder)) continue;
    for (const name of rules.trackerFiles) {
      const file=path.join(folder,name);
      if (file.toLowerCase()===target.toLowerCase()) {
        if (fs.existsSync(file) && fs.existsSync(file+'.disabled'))
          throw Error('Both active and disabled tracker files exist: '+file);
        continue;
      }
      for (const candidate of [file,file+'.disabled']) {
        if (fs.lstatSync(candidate,{throwIfNoEntry:false})) throw Error('Another tracker location: '+candidate);
      }
    }
  }
}

// VISE Manager v1.2.1 discovery vocabulary. Hints never select a loader.
function discoveryHint(root) {
  const match=fs.readdirSync(root,{withFileTypes:true}).find(entry=>{
    if (!entry.isFile() || /launcher/i.test(entry.name)) return false;
    const name=entry.name.toLowerCase();
    return rules.discoveryPatterns.some(pattern=>pattern.endsWith('*.exe')
      ? name.startsWith(pattern.slice(0,-5)) && name.endsWith('.exe') : name===pattern);
  });
  return match?.name;
}

function requirePositionHash(p,expected,previous,kind='file') {
  assertPlainPaths([p]);
  const st=fs.lstatSync(p,{throwIfNoEntry:false});
  if (!st?.isFile() || st.nlink!==1 || st.size>32*1024*1024 ||
      ![expected,previous].includes(crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'))) {
    throw Error('Native: missing, linked or unrecognized '+kind+': '+p);
  }
}

function readPlain(p,limit) {
  assertPlainPaths([p]);
  const st=fs.lstatSync(p,{throwIfNoEntry:false});
  if(!st?.isFile() || st.nlink!==1 || st.size>limit) throw Error('Missing, linked or oversized file: '+p);
  return fs.readFileSync(p);
}
const digest=p=>crypto.createHash('sha256').update(readPlain(p,128*1024*1024)).digest('hex');

// JSON.parse and ConvertFrom-Json silently select the last duplicate. Rust
// launcher settings may reject the entire document instead.
function readSettings(p,limit=2*1024*1024) {
  const text=new TextDecoder('utf-8',{fatal:true}).decode(readPlain(p,limit));
  const obj=JSON.parse(text), stack=[];
  for(const [token] of text.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}]/g)) {
    if(token==='{')stack.push(new Set());
    else if(token==='}')stack.pop();
    else if(token.endsWith(':')){
      const key=JSON.parse(token.slice(0,-1)).toLowerCase();
      if(stack.at(-1).has(key))throw Error('Duplicate key in '+p);
      stack.at(-1).add(key);
    }
  }
  return obj;
}

// Safe subset of VISE core_config.cpp. The adapter defaults to [vise].
// All paths stay at the standard, independently checked installation roots.
function checkViseIni(p) {
  const spec=rules.viseIni, seen=new Set();
  const fail=line=>{throw Error(`Unsupported vise.ini at line ${line}. Use default plugins, profiles and scripts directories; remove duplicate or unsupported settings.`);};
  const text=new TextDecoder('utf-8',{fatal:true}).decode(readPlain(p,256*1024));
  if(!text.trim() || /[\0-\x08\x0b\x0c\x0e-\x1f]|\r(?!\n)/.test(text)) fail(1);
  for(const [index,raw] of text.split(/\r?\n/).entries()){
    const line=raw.split(/[;#]/,1)[0].replace(/^[ \t]+|[ \t]+$/g,'');
    if(!line)continue;
    if(/[^\x20-\x7e\t]/.test(line))fail(index+1);
    if(/^\[[ \t]*vise[ \t]*\]$/i.test(line)&&!seen.has('[vise]')){seen.add('[vise]');continue;}
    const match=/^([a-z_]+)[ \t]*=[ \t]*([a-z0-9_-]+)$/.exec(line.toLowerCase());
    if(!match)fail(index+1);
    const [,name,value]=match;
    const key=Object.hasOwn(spec.aliases,name)?spec.aliases[name]:name;
    const pattern=spec.boolean.includes(key)?'true|false|1|0':Object.hasOwn(spec.patterns,key)&&spec.patterns[key];
    if(!pattern || seen.has(key) || !new RegExp(`^(?:${pattern})$`).test(value))fail(index+1);
    seen.add(key);
  }
}

function checkPositionHost(base) {
  const proxy=digest(path.join(base,'xinput1_4.dll')),core=digest(path.join(base,'vise_core.dll'));
  const pair=rules.hostedVisePairs.find(p=>rules.position.viseVersions.includes(p.version) &&
    p.proxySha256===proxy && p.coreSha256===core);
  if(!pair)throw Error('Native: use a matching official VISE proxy and core: '+rules.position.viseVersions.join(', '));
  for(const key of ['VISE_XINPUT_NO_BOOTSTRAP','VISE_DISABLE_BOOTSTRAP'])
    if(process.env[key] && !/^(0|false)$/i.test(process.env[key]))throw Error('VISE disabled by '+key);
  checkViseIni(path.join(base,'vise.ini'));
  for (const [rel,hash] of Object.entries(rules.positionHostFiles)) requirePositionHash(path.join(base,rel),hash,undefined,'VISE profile');
  // VISE enumerates the profile directory. Another profile for the same
  // executable can change which definitions it selects.
  const profiles=path.join(base,'profiles');
  for (const entry of fs.readdirSync(profiles)) {
    if (entry.toLowerCase().endsWith('.json') && !Object.hasOwn(rules.positionHostFiles,'profiles/'+entry.toLowerCase()))
      throw Error('Native: custom profile directory unsupported: '+path.join(profiles,entry));
  }
  const plugins=path.join(base,'plugins');
  assertPlainPaths([plugins]);
  if (!dir(plugins)) throw Error('Native: expected the default plugins directory: '+plugins);
  return pair;
}

function checkPositionCopies(scope,plugin) {
  const names=[...rules.trackerFiles,'LootGoblinScriptHookVI.asi','ScriptHookVI.dll','auto_tracker.luau'];
  const blocked=new Set(names.map(name=>name.toLowerCase()));
  for (const folder of ['',...rules.trackerDirs,...rules.position.extraTrackerDirs]) {
    const p=path.join(scope,folder);
    assertPlainPaths([p]);
    if (!dir(p)) continue;
    for (const entry of fs.readdirSync(p)) {
      if (!blocked.has(entry.toLowerCase().replace(/\.disabled$/,''))) continue;
      const candidate=path.join(p,entry);
      if (candidate.toLowerCase()===plugin.toLowerCase() || candidate.toLowerCase()===plugin.toLowerCase()+'.disabled') continue;
      throw Error('Another loader location: '+candidate);
    }
  }
}

function companion(base,exe,runnerPath,servicePath,pair,saveRoot,name='Native Companion') {
  const pluginRoot=path.join(base,'plugins'), plugin=path.join(pluginRoot,rules.position.file);
  assertPlainPaths([plugin,plugin+'.disabled']);
  const existing=[plugin,plugin+'.disabled'].filter(p=>fs.existsSync(p));
  if (existing.length>1) throw Error('Both active and disabled tracker files exist: '+plugin);
  if (existing.length) requirePositionHash(existing[0],rules.position.sha256,rules.position.previousSha256);
  return {canInstall:true,profile:'position',runtimeMode:'position',layout:'position',loader:'VISE '+pair.version,
    exe,exePath:runnerPath,runnerPath,servicePath,base,pluginRoot,lockRoot:base,name,saveRoot,
    capabilities:{installLoader:false,hostedMods:false,liveTracking:'position-only'}};
}

// Both Suspect inputs resolve the same service, lock and plugin destination.
function positionPort(root,mode,saveRoot) {
  const spec=rules.position;
  const has=(base,n)=>{const p=path.join(base,n); assertPlainPaths([p]);return file(p);};
  if(has(root,'suspect-native.exe')){
    if(spec.routes.some(r=>has(root,r.service)))throw Error('Native: multiple service locations.');
    root=path.join(root,'native');
    if(!dir(root))throw Error('Native: missing Suspect service directory.');
  }
  if (!spec.routes.some(r=>has(root,r.service))) return null;
  const nested=path.basename(root).toLowerCase()==='native';
  const outer=nested?path.dirname(root):root;
  const routes=spec.routes.filter(r=>has(root,r.service) && has(outer,r.outer) &&
    (!r.exe || has(root,r.exe)) && (nested || r.service==='tequila_native.dll'));
  const fail=()=>{throw Error('Native: select one service folder with its own official VISE host and matching x64 runner.');};
  if (!['auto','position'].includes(mode) || routes.length!==1) fail();
  const r=routes[0], plugin=path.join(root,'plugins',spec.file);
  if (!nested) {
    const child=path.join(root,'native');
    assertPlainPaths([child]);
    for (const name of [r.exe,r.service,'xinput1_4.dll','vise_core.dll']) {
      if (fs.lstatSync(path.join(child,name),{throwIfNoEntry:false}))
        throw Error('Multiple Tequila locations. Select the native service directory explicitly.');
    }
  }
  const images=new Map([[path.join(root,r.service),'service'],[path.join(outer,r.outer),'runner']]);
  if (r.exe) images.set(path.join(root,r.exe),'runner');
  for (const [p,kind] of images) {
    if (fs.lstatSync(p).nlink!==1 || !hostedImage(p,kind)) fail();
  }
  const pair=checkPositionHost(root);
  const scopes=[...new Set([root,outer,path.join(root,'bin'),path.join(outer,'bin')])];
  for (const scope of scopes) {
    assertPlainPaths([scope]);
    for (const name of [...names,...rules.nativeFiles]) {
      const p=path.join(scope,name);
      assertPlainPaths([p]);
      const st=fs.lstatSync(p,{throwIfNoEntry:false});
      if (!st) continue;
      if (!st.isFile() || st.nlink!==1) fail();
      if (scope===root && (name===r.exe || name===r.service ||
          (name==='tequila-native.exe' && r.exe==='tequila.exe'))) continue;
      if (scope===outer && name===r.outer) continue;
      fail();
    }
    const conflicts=[...spec.conflicts];
    if (scope!==root) {
      // Only nested Tequila has evidence for a second, stock host beside
      // the outer executable. Both hosts must pass the complete check.
      const outerTequila=scope===outer && nested && r.service==='tequila_native.dll';
      const hostFiles=['xinput1_4.dll','vise_core.dll'];
      const stockPeer=outerTequila && hostFiles.some(rel=>fs.lstatSync(path.join(scope,rel),{throwIfNoEntry:false}));
      if (stockPeer) {
        if (!hostedImage(path.join(scope,r.outer)))
          throw Error('Native: dual VISE requires an independent hosted Tequila Classic outer runner.');
        checkPositionHost(scope);
      } else conflicts.push(...hostFiles);
    }
    checkPositionCopies(scope,plugin);
    for (const rel of conflicts) {
      const p=path.join(scope,rel);
      assertPlainPaths([p]);
      if(fs.lstatSync(p,{throwIfNoEntry:false})) throw Error('Another loader location: '+p);
    }
  }
  return companion(root,r.exe||r.outer,r.exe?path.join(root,r.exe):path.join(outer,r.outer),path.join(root,r.service),pair,saveRoot);
}

function continuedPosition(root,saveRoot) {
  const at=n=>path.join(root,n);
  for(const key of ['VODKA_NATIVE_INSTALL_DIR','VODKA_NATIVE_VISE_DIR','VODKA_NATIVE_VISE','LARP_MODS_DIR_ONLY','LARP_MODS_DIR'])
    if(process.env[key]?.trim())throw Error('Native: remove the custom override '+key);
  let builds=rules.continuedNative;
  for(const name of Object.keys(builds[0].files)){
    const p=at(name);
    if(!file(p))throw Error('Continued Native: complete the desktop installation first. Missing '+name);
    const hash=digest(p);
    builds=builds.filter(b=>b.files[name]===hash);
    if(!builds.length) throw Error('Continued Native: unknown or mixed desktop build. Select Legacy in the launcher or use a verified Native build.');
  }
  const pair=checkPositionHost(root);
  for(const [name,schema] of Object.entries(rules.viseManifests)){
    if(!fs.lstatSync(at(name),{throwIfNoEntry:false}))continue;
    const manifest=readSettings(at(name),4*1024*1024);
    const matches=manifest?.installed_files?.filter?.(s=>typeof s==='string' && s.toLowerCase()==='xinput1_4.dll');
    const files=manifest?.files?.filter?.(f=>typeof f?.path==='string' && f.path.toLowerCase()==='xinput1_4.dll');
    if(manifest?.schema!==schema || !(name==='.vise-install-manifest.json'?matches?.length===1:
      files?.length===1 && files[0].sha256?.toLowerCase()===pair.proxySha256))
      throw Error('Continued Native: VISE manifest mismatch: '+name);
  }
  const target=at('plugins/'+rules.position.file);
  for(const scope of [root,at('native'),at('bin'),at('native/bin')]){
    checkPositionCopies(scope,target);
    for(const n of [...rules.position.conflicts,...(scope===root?[]:['xinput1_4.dll','vise_core.dll'])]){
      const p=path.join(scope,n);assertPlainPaths([p]);
      if(fs.lstatSync(p,{throwIfNoEntry:false}))throw Error('Another loader location: '+p);
    }
  }
  return companion(root,'vodka-continued.exe',at('native/vodka-native.exe'),at('native/hustler_game.dll'),pair,
    saveRoot,'Continued Native '+builds[0].version+' / Companion');
}

function resolvePort(mode, root, saveDir='') {
  const result={exe:'',name:'',layout:'',loader:'',saveRoot:saveDir,reason:'',canInstall:false};
  try {
    if (!root || !path.isAbsolute(root) || !dir(root)) throw Error('Choose a runner folder.');
    assertPlainPaths([root]);
    const at = n=>path.join(root,n);
    const direct=positionPort(path.resolve(root),mode,saveDir);
    if (direct) return direct;
    const requirePosition=mode==='position', auto=mode==='auto';
    if (requirePosition) {
      if(!file(at('vodka-continued.exe')))throw Error('Native service unavailable.');
      mode='vodka';
    }
    const child=at('bin');
    const parent=path.basename(root).toLowerCase()==='bin' ? path.dirname(root) : null;
    assertPlainPaths([child]);
    const scopes=[root,...(dir(child)?[child]:[]),...(parent?[parent]:[])];
    for (const scope of scopes) {
      assertPlainPaths([...names,...rules.nativeFiles].map(n=>path.join(scope,n)));
      if (rules.nativeFiles.some(n=>file(path.join(scope,n)))) throw Error('Native runtime unsupported.');
    }
    const present=names.filter(n=>file(at(n)));
    const nested=dir(child) ? names.filter(n=>file(path.join(child,n))) : [];
    // Preserve the explicit legacy bin selection for a same-name outer wrapper.
    const otherParent=parent && (present.length || nested.length || mode==='manual') && names.some(n=>file(path.join(parent,n)) &&
      !(n==='larp.exe' && present.includes(n)));
    if (present.length+nested.length>1 || otherParent)
      throw Error('Multiple runner cores. Select a separate installation.');
    const selected=present[0] || nested[0];
    if (rules.discoveryOnly.includes(selected))
      throw Error('Detected '+selected+'. No verified plugin loader for this engine. Use the manual map.');
    if (mode==='manual' || (mode==='auto' && !selected)) {
      const hint=scopes.map(discoveryHint).find(Boolean);
      if (hint) throw Error('Detected '+hint+'. No verified plugin loader for this engine. Use the manual map.');
    }
    if (mode==='auto') {
      if (!selected) {
        throw Error('Choose a folder with a supported game runner. For a compatible fork select existing SHVI.');
      }
      mode=selected==='larp.exe' ? 'larpcity' : rules.otherCores.includes(selected) ? 'victory' : 'vodka';
    }
    const family = ['larpcity','victory'].includes(mode);
    const bin = family && nested.length ? at('bin') : root;
    const found = bin===root ? present : nested;
    let host = rules.hosts.find(h=>h.exe===found[0]);
    if (mode==='manual') {
      const candidates = fs.readdirSync(root).filter(n=>/^[\w.-]+\.exe$/i.test(n) &&
        !/launcher|native|game_scarlett_master/i.test(n) && file(at(n)) && hostedImage(at(n)));
      if (present.length || nested.length || candidates.length!==1) throw Error('Manual: expected one unknown hosted x64 runner.');
      host={exe:candidates[0],name:'Manual ScriptHook VI',profile:'manual'};
    } else if (family) {
      const larp=mode==='larpcity';
      if (!(larp ? found[0]==='larp.exe' : ['victory.exe','suspect.exe'].includes(found[0])))
        throw Error(larp?'larp.exe':'victory.exe / suspect.exe');
      const proxyFiles=['xinput1_4.dll','vise_core.dll','shvi/ScriptHookVI.dll','shvi/plugins/auto_tracker.asi']
        .some(n=>file(path.join(bin,n)));
      // Selecting the child must never create a new proxy beside an existing
      // parent-hosted mods tree. Require the outer folder for that layout.
      if (!larp && parent) {
        const parentMods=path.join(parent,'mods');
        assertPlainPaths([parentMods]);
        if (dir(parentMods)) throw Error('Select the parent runner folder with the existing mods folder.');
      }
      const modsLayout=!larp && dir(at('mods'));
      if (modsLayout && proxyFiles) throw Error('Ambiguous VIctory mods and proxy layouts.');
      const proxy=larp || (!modsLayout && (bin!==root || path.basename(bin).toLowerCase()==='bin' || proxyFiles));
      host={exe:found[0],name:larp?'LARPCity':'VIctory / Suspect',profile:'legacy',proxy};
    } else if (mode!=='vodka' || !host) throw Error('vodka.exe / vodka-continued.exe / tequila.exe');
    const base=host.proxy?bin:root;
    const mods=path.join(base,'mods');
    // An alternate loader in the other side of a split parent/bin layout
    // is not safe to activate alongside our chosen one. Do not remove it.
    const siblingLoaderNames=['xinput1_4.dll','vise_core.dll','shvi/ScriptHookVI.dll',
      'mods/ScriptHookVI.dll','mods/disabled/ScriptHookVI.dll','plugins/LootGoblinScriptHookVI.asi',
      'plugins/LootGoblinScriptHookVI.asi.disabled','plugins/shvi/ScriptHookVI.dll'];
    for (const scope of scopes) {
      if (!path.relative(base,scope)) continue;
      for (const name of siblingLoaderNames) {
        const candidate=path.join(scope,name);
        assertPlainPaths([candidate]);
        if (fs.lstatSync(candidate,{throwIfNoEntry:false})) throw Error('Another loader location: '+candidate);
      }
    }
    // Only the selected loader may own its path. A proxy runner can use
    // the existing VISE bridge, which is validated against its proxy in Full.
    const alternate=host.proxy
      ? ['mods/ScriptHookVI.dll','mods/disabled/ScriptHookVI.dll','plugins/shvi/ScriptHookVI.dll']
      : ['plugins/shvi/ScriptHookVI.dll'];
    if (!host.proxy && host.profile==='legacy') {
      alternate.push('shvi/ScriptHookVI.dll','plugins/LootGoblinScriptHookVI.asi','plugins/LootGoblinScriptHookVI.asi.disabled');
    }
    for (const name of alternate) {
      const candidate=path.join(base,name);
      assertPlainPaths([candidate]);
      if (fs.lstatSync(candidate,{throwIfNoEntry:false})) throw Error('Another loader location: '+candidate);
    }
    Object.assign(result,host,{runtimeMode:mode,base,exePath:path.join(bin,host.exe),layout:host.proxy?'runner':'mods',mods,
      loader:host.proxy?'runner-proxy':['manual','existing'].includes(host.profile)?'existing-shvi':'hosted-mods'});
    let cfg=path.join(base,'launcher-config.json'), externalConfig=false;
    assertPlainPaths([bin,mods,cfg]);
    // The pinned launchers default to Tauri roaming AppData unless portable.
    // Read a nonportable config only when its explicit absolute core path
    // names this exact selected installation (never borrow another runner).
    const appId=host.exe==='tequila.exe'?'app.tequila.launcher':host.exe==='vodka-continued.exe'?'app.skuza.vodka':'';
    const nativeCore=host.exe==='tequila.exe'?'native/tequila.exe':'native/vodka-native.exe';
    if(appId)assertPlainPaths([at(nativeCore)]);
    if(appId && !fs.existsSync(cfg) &&
       !['tequila-portable.txt','vodka-portable.txt'].some(n=>fs.existsSync(at(n))) &&
       process.env.APPDATA && path.isAbsolute(process.env.APPDATA)){
      const candidate=path.join(process.env.APPDATA,appId,'launcher-config.json');
      try{
        assertPlainPaths([candidate]);
        const st=fs.lstatSync(candidate,{throwIfNoEntry:false});
        if(st?.isFile()&&st.size<=2*1024*1024){
          const probe=JSON.parse(fs.readFileSync(candidate,'utf8').replace(/^\uFEFF/,''));
          const chosen=probe?.paths?.larpExe;
          if(typeof chosen==='string'&&path.isAbsolute(chosen)&&path.resolve(chosen).toLowerCase()===result.exePath.toLowerCase()){
            cfg=candidate;externalConfig=true;
          }
        }
      }catch{/* no verified config for this installation */}
    }
    if (rules.nativeFiles.some(n=>file(path.join(bin,n)))) throw Error('Native runtime unsupported.');
    if (['tequila.exe','suspect-classic.exe'].includes(host.exe) && path.basename(root).toLowerCase()==='native')
      throw Error('Native runtime unsupported.');
    if (fs.lstatSync(result.exePath).nlink!==1)throw Error('Linked runner.');
    const needsHostedMarkers=host.profile!=='legacy' || (mode==='victory'&&!host.proxy);
    if (!hostedImage(result.exePath,needsHostedMarkers?'hosted':'runner'))
      throw Error(needsHostedMarkers?'Missing hosted x64 mod loader evidence.':'Invalid x64 runner.');
    if (host.profile!=='legacy') {
      const conflict=hostedProxyConflict(root,host);
      if (conflict) throw Error(conflict);
    }
    let data='';
    let explicitClassic=false, explicitLegacy=false, experimentalNative=false, continuedNative=false;
    if (!host.proxy && fs.existsSync(cfg)) {
      if (!file(cfg) || fs.statSync(cfg).size>2*1024*1024) throw Error('Invalid launcher-config.json');
      let config;
      try { config=readSettings(cfg); }
      catch { throw Error('Invalid launcher-config.json'); }
      const {launch={},paths={}}=config || {};
      if (![config,launch,paths].every(v=>v && typeof v==='object' && !Array.isArray(v)))
        throw Error('Invalid launcher-config.json');
      // PowerShell member access ignores case. Reject noncanonical keys on both sides.
      for (const [obj,fields] of [[config,['launch','paths']],[launch,['engine','renderer','customEnv','disableNativeMods']],[paths,['larpExe','modsDir','dataDir']]]) {
        if (Object.keys(obj).some(k=>fields.some(f=>k!==f && k.toLowerCase()===f.toLowerCase())))
          throw Error('Invalid launcher-config.json');
      }
      experimentalNative=host.exe==='tequila.exe'&&launch.engine==='native';
      continuedNative=host.exe==='vodka-continued.exe'&&launch.renderer==='native';
      if ((launch.engine!==undefined && (continuedNative || (launch.engine!=='classic' && !experimentalNative))) ||
          (launch.renderer!==undefined && launch.renderer!=='normal'&&!continuedNative)) throw Error('Native or unknown renderer unsupported.');
      if(launch.customEnv && /LARP_(MOD|NO_MODS)|VISE_|VODKA_NATIVE_/i.test(JSON.stringify(launch.customEnv)))
        throw Error('Native: remove custom loader compatibility overrides from the launcher.');
      if(!continuedNative && launch.disableNativeMods)throw Error('Mods disabled in launcher settings.');
      for(const field of ['larpExe','modsDir','dataDir'])
        if(paths[field]!=null && typeof paths[field]!=='string')throw Error('Invalid launcher-config.json');
      if (externalConfig && (typeof paths.larpExe!=='string'||!path.isAbsolute(paths.larpExe))) throw Error('Launcher points to a different runner.');
      if (paths.larpExe && path.resolve(base,paths.larpExe).toLowerCase()!==result.exePath.toLowerCase())
        throw Error('Launcher points to a different runner.');
      if (paths.modsDir && path.resolve(base,paths.modsDir).toLowerCase()!==mods.toLowerCase())
        throw Error('Custom mods directory unsupported.');
      data=paths.dataDir;
      explicitClassic=launch.engine==='classic';
      explicitLegacy=launch.renderer==='normal';
      if(experimentalNative)checkExperimentalTequila(root,launch);
    }
    if (host.exe==='tequila.exe' && !explicitClassic && !experimentalNative && file(at('native/tequila.exe')))
      throw Error('Classic and Native engines detected. Confirm Classic in launcher-config.json.');
    if(continuedNative) {
      if(!requirePosition && !auto)throw Error('Continued Native: reselect Auto for Companion coordinates only.');
      return continuedPosition(root,saveDir || (typeof data==='string' && path.isAbsolute(data)?path.join(data,'7952987A'):''));
    }
    if(requirePosition)throw Error('Native renderer changed. Run setup again.');
    // Continued 1.1.4 labels the old renderer Legacy but still stores "normal".
    // Its Native executable sits in native/ and may be the default on RTX.
    if(host.exe==='vodka-continued.exe' && !explicitLegacy && file(at('native/vodka-native.exe')))
      throw Error('Legacy and Native engines detected. Confirm Legacy (renderer normal) in launcher-config.json.');
    const home=host.exe==='suspect-classic.exe' ? path.resolve(bin,'../..')
      : host.exe==='larp.exe' && path.basename(bin).toLowerCase()==='bin' ? path.dirname(bin) : bin;
    const local=path.join(home,'data','7952987A');
    // A launcher-relative path may resolve against a different working directory.
    if (!saveDir && data) result.saveRoot=typeof data==='string' && path.isAbsolute(data) ? path.join(data,'7952987A') : '';
    else if (!saveDir && dir(local)) result.saveRoot=local;
    if (!host.proxy) {
      if (process.env.LARP_NO_MODS?.trim()==='1' || fs.existsSync(path.join(mods,'all-off.txt')) ||
          fs.existsSync(path.join(mods,'disabled','ScriptHookVI.dll'))) throw Error('Mods disabled. Check LARP_NO_MODS and the mods profile.');
      if (process.env.LARP_MODS_DIR_ONLY?.trim()==='1' || (process.env.LARP_MODS_DIR &&
          (!path.isAbsolute(process.env.LARP_MODS_DIR) || path.resolve(process.env.LARP_MODS_DIR).toLowerCase()!==mods.toLowerCase())))
        throw Error('Custom LARP_MODS_DIR unsupported.');
    }
    result.canInstall=true;
    if(experimentalNative)result.name='Tequila Native (experimental SHVI)';
    result.capabilities={
      installLoader:!['existing','manual'].includes(host.profile), hostedMods:!host.proxy, saveCandidate:Boolean(result.saveRoot),
      liveTracking:experimentalNative?'experimental-shvi':'unverified'
    };
  } catch (e) { result.reason=e.message; }
  return result;
}

function runningImages() {
  if (process.platform!=='win32') return [];
  // Query process names directly. tasklist also queries session metadata and
  // can stall for tens of seconds under parallel startup load.
  const shell=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
  const lines=require('node:child_process').execFileSync(shell,['-NoProfile','-NonInteractive','-Command',
    "$ErrorActionPreference='Stop'; [System.Diagnostics.Process]::GetProcesses().ProcessName"],
    {encoding:'utf8',windowsHide:true,timeout:10000,maxBuffer:8*1024*1024});
  const images=lines.split(/\r?\n/).filter(Boolean).map(n=>n+'.exe');
  if (!images.some(n=>n.toLowerCase()==='powershell.exe')) throw Error('Could not verify running processes.');
  return images;
}

function assertClosed(port) {
  const protectedNames = [...names,...rules.gameImages,port.exe].map(n=>n.toLowerCase());
  if (module.exports.runningImages().some(n=>protectedNames.includes(n.toLowerCase())))
    throw Error('Close the game, launcher and runner before changing plugin files.');
}

// The proxy/core identity is independent of the legacy runner's filename. The
// hosted route still additionally requires its runner-specific allowlist entry.
function knownLegacyVisePair(base) {
  try {
    const hash=n=>crypto.createHash('sha256').update(readPlain(path.join(base,n),32*1024*1024)).digest('hex');
    const proxySha256=hash('xinput1_4.dll'),coreSha256=hash('vise_core.dll');
    return rules.hostedVisePairs.some(p=>p.proxySha256===proxySha256 && p.coreSha256===coreSha256);
  } catch { return false; }
}
module.exports={resolvePort,assertClosed,assertPlainPaths,runningImages,rules,knownLegacyVisePair,checkViseIni};
module.exports.checkTrackerRoots=checkTrackerRoots;

if (require.main===module) {
  const [action,runtimeMode,vodkaDir,mode,preview]=process.argv.slice(2);
  const manager=require('./vodka_manager');
  const task=action==='deploy'
    ? manager.runDeploy({runtimeMode,vodkaDir,mode,dryRun:preview==='True'})
    : manager.runDiagnose({runtimeMode,vodkaDir,gameDir:mode,saveDir:preview ? path.join(preview,'7952987A') : undefined});
  task.then(result=>{
    console.log(result.output);
    process.exitCode=result.ok?0:1;
  }).catch(e=>{console.error(e.message);process.exitCode=1;});
}
