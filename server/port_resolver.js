'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const rules = require('../scripts/ports.json');

const file = p => fs.lstatSync(p,{throwIfNoEntry:false})?.isFile();
const dir = p => fs.lstatSync(p,{throwIfNoEntry:false})?.isDirectory();
const names = [...rules.hosts.map(h=>h.exe), ...rules.otherCores];
const markers = new Map();

// Inspect data only. The loader switches are compiled into the hosted Rust
// runners. The launcher and the generated Tequila native image are not hosts.
function hostedImage(p) {
  const stat = fs.lstatSync(p);
  const key = [p,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join('|');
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
            b.readUInt16LE(pe+24)!==0x20b || (b.readUInt16LE(pe+22)&0x2002)!==2) return false;
        const sections = pe+24+b.readUInt16LE(pe+20), count=b.readUInt16LE(pe+6);
        if (!count || sections+count*40>n) return false;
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
  const detected=['xinput1_4.dll','vise_core.dll','shvi/ScriptHookVI.dll',
    'plugins/LootGoblinScriptHookVI.asi','plugins/LootGoblinScriptHookVI.asi.disabled']
    .filter(n=>fs.lstatSync(at(n),{throwIfNoEntry:false}));
  if (!detected.length) return '';
  const pair=['xinput1_4.dll','vise_core.dll'];
  if (detected.length===2 && pair.every(n=>detected.includes(n))) {
    assertPlainPaths(pair.map(at));
    const hash=n=>{
      const st=fs.lstatSync(at(n));
      if (!st.isFile() || st.size>32*1024*1024) return '';
      return crypto.createHash('sha256').update(fs.readFileSync(at(n))).digest('hex');
    };
    const proxySha256=hash(pair[0]),coreSha256=hash(pair[1]);
    if (rules.hostedVisePairs.some(p=>p.host===host.exe &&
        p.proxySha256===proxySha256 && p.coreSha256===coreSha256)) return '';
  }
  return 'Conflicting runner proxy or loader: '+detected.join(', ')+
    '. Unknown, incomplete or duplicate loader; no files changed.';
}

function resolvePort(mode, root, saveDir='') {
  const result={exe:'',name:'',layout:'',loader:'',saveRoot:saveDir,reason:'',canInstall:false};
  try {
    if (!root || !path.isAbsolute(root) || !dir(root)) throw Error('Choose a runner folder.');
    assertPlainPaths([root]);
    const at = n=>path.join(root,n);
    const present = names.filter(n=>file(at(n)));
    if (rules.nativeFiles.some(n=>file(at(n)))) throw Error('Native runtime unsupported.');
    const family = ['larpcity','victory'].includes(mode);
    const nested=dir(at('bin')) ? names.filter(n=>file(at('bin/'+n))) : [];
    if (present.length+nested.length>1) throw Error('Multiple runner cores. Select a separate installation.');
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
      const modsLayout=!larp && dir(at('mods'));
      if (modsLayout && proxyFiles) throw Error('Ambiguous VIctory mods and proxy layouts.');
      const proxy=larp || (!modsLayout && (bin!==root || path.basename(bin).toLowerCase()==='bin' || proxyFiles));
      host={exe:found[0],name:larp?'LARPCity':'VIctory / Suspect',profile:'legacy',proxy};
    } else if (mode!=='vodka' || !host) throw Error('vodka.exe / vodka-continued.exe / tequila.exe');
    const base=host.proxy?bin:root;
    const mods=path.join(base,'mods');
    Object.assign(result,host,{base,exePath:path.join(bin,host.exe),layout:host.proxy?'runner':'mods',mods,
      loader:host.proxy?'runner-proxy':mode==='manual'?'existing-shvi':'hosted-mods'});
    const cfg=path.join(base,'launcher-config.json');
    assertPlainPaths([bin,mods,cfg]);
    if (rules.nativeFiles.some(n=>file(path.join(bin,n)))) throw Error('Native runtime unsupported.');
    if (host.profile!=='legacy' && !hostedImage(at(host.exe))) throw Error('Missing hosted x64 mod loader evidence.');
    if (host.profile!=='legacy') {
      const conflict=hostedProxyConflict(root,host);
      if (conflict) throw Error(conflict);
    }
    let data='';
    if (!host.proxy && fs.existsSync(cfg)) {
      if (!file(cfg) || fs.statSync(cfg).size>2*1024*1024) throw Error('Invalid launcher-config.json');
      let config;
      try { config=JSON.parse(fs.readFileSync(cfg,'utf8').replace(/^\uFEFF/,'')); }
      catch { throw Error('Invalid launcher-config.json'); }
      const {launch={},paths={}}=config || {};
      if (![config,launch,paths].every(v=>v && typeof v==='object' && !Array.isArray(v)))
        throw Error('Invalid launcher-config.json');
      if ((launch.engine!==undefined && launch.engine!=='classic') ||
          (launch.renderer!==undefined && launch.renderer!=='normal')) throw Error('Native or unknown renderer unsupported.');
      if (paths.larpExe && path.resolve(base,paths.larpExe).toLowerCase()!==result.exePath.toLowerCase())
        throw Error('Launcher points to a different runner.');
      if (paths.modsDir && path.resolve(base,paths.modsDir).toLowerCase()!==mods.toLowerCase())
        throw Error('Custom mods directory unsupported.');
      data=paths.dataDir;
    }
    const local=path.join(bin,'data','7952987A');
    if (!saveDir) result.saveRoot=data && path.isAbsolute(data)?path.join(data,'7952987A'):dir(local)?local:'';
    if (!host.proxy) {
      if (process.env.LARP_NO_MODS?.trim()==='1' || fs.existsSync(path.join(mods,'all-off.txt')) ||
          fs.existsSync(path.join(mods,'disabled','ScriptHookVI.dll'))) throw Error('Mods disabled. Check LARP_NO_MODS and the mods profile.');
      if (process.env.LARP_MODS_DIR_ONLY?.trim()==='1' || (process.env.LARP_MODS_DIR &&
          (!path.isAbsolute(process.env.LARP_MODS_DIR) || path.resolve(process.env.LARP_MODS_DIR).toLowerCase()!==mods.toLowerCase())))
        throw Error('Custom LARP_MODS_DIR unsupported.');
    }
    result.canInstall=true;
    result.capabilities={
      installLoader:mode!=='manual', hostedMods:!host.proxy, saveCandidate:Boolean(result.saveRoot),
      liveTracking:'unverified'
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

module.exports={resolvePort,assertClosed,assertPlainPaths,runningImages,rules};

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
