'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const ports = require('./port_resolver');

const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_CONFIG_PATH = path.join(__dirname, 'config.json');

// Keep the persisted "vodka" key for the hosted mods-folder family.
const VALID_RUNTIMES = new Set(['vodka', 'larpcity', 'victory', 'manual', 'position']);

const DEFAULT_CONFIG = {
  runtimeMode: 'vodka',
  vodkaDir: '',
  gameDir: '',
  saveDir: '',
  autoOpenBrowser: true,
  lanAccess: true,
  betaChannel: false,
  onboardingSeen: false,
  guideVersion: '',
};

function loadConfig(configPath = DEFAULT_CONFIG_PATH) {
  try {
    if (fs.existsSync(configPath)) {
      const raw = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/,''));
      return { ...DEFAULT_CONFIG, ...raw };
    }
  } catch {
    // fallback to defaults
  }
  return { ...DEFAULT_CONFIG };
}

// Install receipts are private to the manager, never supplied by a dashboard JSON request.
const receiptPatch = Symbol('owned runtime files');
const NATIVE_TABLE_NAME = ports.rules.table;
const sharedFileNames = new Set(['scripthookvi.dll','lootgoblinscripthookvi.asi','xinput1_4.dll','shvi_crash.exe']);
function receiptKey(file) {
  const full = path.resolve(file);
  return crypto.createHash('sha256').update(process.platform === 'win32' ? full.toLowerCase() : full).digest('hex');
}
function fileIdentity(file,links=1n) {
  const st = fs.lstatSync(file, {bigint:true,throwIfNoEntry:false});
  if (!st?.isFile() || st.nlink !== links || !st.ino || !st.birthtimeNs) return '';
  return [st.dev,st.ino,st.birthtimeNs].join(':');
}
function ownedRuntimeFiles(configPath) {
  const receipts = loadConfigForWrite(configPath).ownedRuntimeFiles;
  return receipts && typeof receipts === 'object' && !Array.isArray(receipts) ? {...receipts} : {};
}

// The dashboard, CLI and auto-sync can use the same receipt file from
// distinct Node processes. Hold one exclusive directory lock for the entire
// synchronous mutating operation, not just for the final config rename.
// Never auto-remove an unknown/stale lock: a slow installer may still own it.
// Defaults are safe for read-only rendering. They are NOT a license to
// overwrite a malformed existing ownership/configuration file.
function loadConfigForWrite(configPath) {
  ports.assertPlainPaths([configPath]);
  const st=fs.lstatSync(configPath,{throwIfNoEntry:false});
  if (!st) return {...DEFAULT_CONFIG};
  try {
    if (!st.isFile() || st.nlink!==1) throw Error('Not a plain configuration file.');
    const raw=JSON.parse(fs.readFileSync(configPath,'utf8').replace(/^\uFEFF/,''));
    if (!raw || typeof raw!=='object' || Array.isArray(raw)) throw Error('Invalid configuration object.');
    if (Object.hasOwn(raw,'ownedRuntimeFiles') && (!raw.ownedRuntimeFiles ||
        typeof raw.ownedRuntimeFiles!=='object' || Array.isArray(raw.ownedRuntimeFiles)))
      throw Error('Invalid ownership data.');
    return {...DEFAULT_CONFIG,...raw};
  } catch {
    throw Error('Tracker configuration is invalid or unreadable. Original file preserved; no files changed. Check config.json.');
  }
}
const activeConfigLocks = new Map();
const lockWait = new Int32Array(new SharedArrayBuffer(4));
function configLockPath(configPath) {
  ports.assertPlainPaths([configPath]);
  const absolute = path.resolve(configPath);
  const parent = fs.realpathSync.native(path.dirname(absolute));
  return path.join(parent, path.basename(absolute) + '.lgt-write.lock');
}
const lockKey=lock=>process.platform==='win32'?lock.toLowerCase():lock;
function withConfigLock(configPath, action) {
  const lock=configLockPath(configPath);
  const key=lockKey(lock);
  if (activeConfigLocks.has(key)) {
    throw Error('Tracker configuration is already being updated. Retry after the operation finishes.');
  }
  const deadline = process.hrtime.bigint() + 5000000000n;
  for (;;) {
    try { fs.mkdirSync(lock); break; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (process.hrtime.bigint() >= deadline)
        throw Error('Tracker configuration is locked. Close other tracker instances and retry; do not remove an active lock.');
      Atomics.wait(lockWait, 0, 0, 25);
    }
  }
  const identity = st => st?.isDirectory() && !st.isSymbolicLink() && st.ino && st.birthtimeNs
    ? [st.dev,st.ino,st.birthtimeNs].join(':') : '';
  const own = identity(fs.lstatSync(lock,{bigint:true,throwIfNoEntry:false}));
  if (!own) throw Error('Cannot identify the tracker configuration lock. No files changed.');
  let result, cleanupWarning='';
  try {
    // Refuse malformed/linked existing configuration before any game-file write.
    loadConfigForWrite(configPath);
    const configId=fileIdentity(configPath);
    const original=configId?fs.readFileSync(configPath):null;
    activeConfigLocks.set(key,()=>{
      if (identity(fs.lstatSync(lock,{bigint:true,throwIfNoEntry:false}))!==own)
        throw Error('Tracker configuration lock changed. Retry setup.');
      if (original ? fileIdentity(configPath)!==configId || !fs.readFileSync(configPath).equals(original)
                   : fs.lstatSync(configPath,{throwIfNoEntry:false}))
        throw Error('Tracker configuration changed during setup. Retry after other changes finish.');
    });
    result=action();
  } finally {
    activeConfigLocks.delete(key);
    // rmdir is deliberately nonrecursive. Never touch an unexpected directory.
    // Cleanup failure after an already committed action is a warning, not a
    // transaction failure. Leave the unknown/residual lock intact.
    try {
      if (identity(fs.lstatSync(lock,{bigint:true,throwIfNoEntry:false})) !== own)
        throw Error('Lock identity changed.');
      fs.rmdirSync(lock);
    } catch (e) {
      cleanupWarning='Tracker configuration lock cleanup failed. Close other tracker instances and check the lock directory before retrying. '+e.message;
      console.warn('[WARN] '+cleanupWarning);
    }
  }
  if (cleanupWarning && result && typeof result==='object' && typeof result.ok==='boolean')
    return {...result,lockWarning:cleanupWarning,output:[result.output,'[WARN] '+cleanupWarning].filter(Boolean).join('\n')};
  return result;
}

// The config lock serializes receipts. This second lock serializes the physical
// installation, including Lite and other portable copies with different configs.
// Both writers use exclusive file creation. A leftover lock is never reclaimed.
function withTargetLock(options,action) {
  const {configPath=DEFAULT_CONFIG_PATH,repoRoot=REPO_ROOT}=options;
  const saved=loadConfigForWrite(configPath);
  const dir=options.vodkaDir || saved.vodkaDir || saved.larpDir;
  const mode=options.runtimeMode || saved.runtimeMode || 'vodka';
  const inspect=()=>pluginLayout(mode,dir,repoRoot,'',configPath,options.removing);
  const initial=inspect();
  // Preserve the usual no-install/diagnostic responses. A mutation requires
  // a matching locked target below even if discovery changes during a retry.
  if (!initial.port?.canInstall) return action(null);
  const root=fs.realpathSync.native(initial.base);
  // Explicit Native service routes share the physical plugin-root lock with
  // Lite (the executable may be in a different directory). Legacy parent/bin
  // selections still share the runner directory.
  const lockDir=port=>fs.realpathSync.native(port.lockRoot || path.dirname(port.exePath));
  const runnerDir=lockDir(initial.port);
  return withInstallationLock(runnerDir,checkLock=>{
    const check=(port,refresh=true)=>{
      // Resolve again at transaction boundaries. The caller's snapshot cannot
      // detect a renderer switch or an external loader update during staging.
      const current=refresh ? inspect() : initial;
      const verified=current.port;
      if (!port?.canInstall || !verified?.canInstall || current.conflict!==initial.conflict ||
          current.bridgeConflict!==initial.bridgeConflict || current.customPlugins!==initial.customPlugins ||
          ['exe','layout','profile','loader','exePath','servicePath','pluginRoot'].some(key=>
            verified[key]!==initial.port[key] || port[key]!==initial.port[key]) ||
          verified.capabilities?.liveTracking!==initial.port.capabilities?.liveTracking ||
          path.relative(root,fs.realpathSync.native(verified.base)) ||
          path.relative(runnerDir,lockDir(verified)) ||
          path.relative(root,fs.realpathSync.native(port.base)) ||
          path.relative(runnerDir,lockDir(port)))
        throw Error('Runner layout or installation lock changed. Retry setup.');
      checkLock();
    };
    check(initial.port);
    return action(check);
  });
}

function withInstallationLock(runnerDir,action) {
  const lock=path.join(runnerDir,'.lgt-install.lock');
  const deadline=process.hrtime.bigint()+1000000000n;
  let fd;
  for (;;) {
    try { fd=fs.openSync(lock,'wx'); break; }
    catch (e) {
      if (!['EEXIST','EBUSY','EACCES','EPERM'].includes(e.code)) throw e;
      if (process.hrtime.bigint()>=deadline)
        throw Error('Game installation is locked. Close other installers and retry. Check '+lock);
      Atomics.wait(lockWait,0,0,25);
    }
  }
  let own,result,warning;
  try {
    const st=fs.fstatSync(fd,{bigint:true});
    own=[st.dev,st.ino,st.birthtimeNs].join(':');
    if (!st.ino || !st.birthtimeNs || fileIdentity(lock)!==own) throw Error('Cannot identify installation lock.');
    const checkLock=()=>{
      if (fileIdentity(lock)!==own) throw Error('Installation lock changed. Retry setup.');
    };
    result=action(checkLock);
  } finally {
    try {
      if (!own || fileIdentity(lock)!==own) throw Error('Lock identity changed.');
      fs.unlinkSync(lock);
    } catch (e) {
      warning='Installation lock cleanup failed: '+lock+' '+e.message;
      console.warn('[WARN] '+warning);
    } finally { fs.closeSync(fd); }
  }
  if (warning && result) return {...result,lockWarning:warning,output:[result.output,'[WARN] '+warning].filter(Boolean).join('\n')};
  return result;
}

function checkMutation(check,port,refresh=true) {
  if (!check) throw Error('Game installation changed. Retry setup.');
  check(port,refresh);
}

function saveConfig(patch, configPath = DEFAULT_CONFIG_PATH) {
  return withConfigLock(configPath,()=>saveConfigLocked(patch,configPath));
}
function saveConfigLocked(patch, configPath, beforeCommit) {
  const current = loadConfigForWrite(configPath);
  const next = {
    ...current,
    ...(patch[receiptPatch] ? {ownedRuntimeFiles:patch[receiptPatch]} : {}),
    ...(VALID_RUNTIMES.has(patch.runtimeMode) ? { runtimeMode: patch.runtimeMode } : {}),
    ...(typeof patch.vodkaDir === 'string' ? { vodkaDir: patch.vodkaDir.trim() } : {}),
    ...(typeof patch.gameDir === 'string' ? { gameDir: patch.gameDir.trim() } : {}),
    ...(typeof patch.saveDir === 'string' ? { saveDir: patch.saveDir.trim(), saveDiscoveryDisabled: !patch.saveDir.trim() } : {}),
    ...(typeof patch.autoOpenBrowser === 'boolean' ? { autoOpenBrowser: patch.autoOpenBrowser } : {}),
    ...(typeof patch.lanAccess === 'boolean' ? { lanAccess: patch.lanAccess } : {}),
    ...(Number.isInteger(patch.dashboardPort) && patch.dashboardPort >= 8080 && patch.dashboardPort <= 8089
      ? { dashboardPort: patch.dashboardPort } : {}),
    ...(typeof patch.betaChannel === 'boolean' ? { betaChannel: patch.betaChannel } : {}),
    ...(typeof patch.guideVersion === 'string' ? { guideVersion: patch.guideVersion.trim() } : {}),
    ...(typeof patch.onboardingSeen === 'boolean' ? { onboardingSeen: patch.onboardingSeen } : {}),
    ...(typeof patch.lastSeenVersion === 'string' ? { lastSeenVersion: patch.lastSeenVersion.trim() } : {}),
    ...(patch.overlayMode === 'native' || patch.overlayMode === 'companion' ? { overlayMode: patch.overlayMode } : {}),
    ...(patch.overlayConfig && typeof patch.overlayConfig === 'object' && !Array.isArray(patch.overlayConfig)
      ? { overlayConfig: patch.overlayConfig } : {}),
    ...(patch.notifications && typeof patch.notifications === 'object' && !Array.isArray(patch.notifications)
      ? { notifications: patch.notifications } : {}),
    ...(typeof patch.pluginPaused === 'boolean' ? { pluginPaused: patch.pluginPaused } : {}),
  };
  const tmpPath = `${configPath}.${crypto.randomUUID()}.tmp`;
  const bytes=Buffer.from(JSON.stringify(next,null,2));
  const fd=fs.openSync(tmpPath,'wx');
  let identity;
  try {
    try {
      identity=fileIdentity(tmpPath);
      if (!identity) throw Error('Cannot identify temporary config.');
      fs.writeFileSync(fd,bytes);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    beforeCommit?.();
    ports.assertPlainPaths([tmpPath,configPath]);
    const check=activeConfigLocks.get(lockKey(configLockPath(configPath)));
    if (!check) throw Error('Missing configuration lock.');
    check();
    if (fileIdentity(tmpPath)!==identity || !fs.readFileSync(tmpPath).equals(bytes))
      throw Error('Incomplete staged configuration.');
    fs.renameSync(tmpPath,configPath);
  } catch (error) {
    if (identity) removeTemporary(tmpPath,identity);
    throw error;
  }
  return next;
}

function readJsonSafe(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch {
    // ignore
  }
  return null;
}

function resolveLarpBinDir(baseDir) {
  if (!baseDir) return '';
  if (fs.existsSync(path.join(baseDir, 'larp.exe'))) {
    return baseDir;
  }
  const subBin = path.join(baseDir, 'bin');
  if (fs.existsSync(path.join(subBin, 'larp.exe')) || fs.existsSync(subBin)) {
    return subBin;
  }
  return baseDir;
}

function isFile(file) {
  return fs.statSync(file, {throwIfNoEntry:false})?.isFile();
}

function isDir(dir) {
  return fs.statSync(dir, {throwIfNoEntry:false})?.isDirectory();
}

function resolveVictoryBinDir(baseDir) {
  if (!baseDir) return '';
  if (['victory.exe', 'suspect.exe'].some((exe) => isFile(path.join(baseDir, exe)))) {
    return baseDir;
  }
  const subBin = path.join(baseDir, 'bin');
  if (['victory.exe', 'suspect.exe'].some((exe) => isFile(path.join(subBin, exe))) || isDir(subBin)) {
    return subBin;
  }
  return baseDir;
}

// Native LMB and the older hosted LARPCity runner can both be named larp.exe.
const LMB_NATIVE_NOTICE = 'Converted Native runtime detected. Live tracking with the bundled ScriptHook VI is unverified for this mode. No files changed. The map and manual tracking remain available.';
// LMB Native Setup's immutable identification also uses a .nvi* PE section.
// Inspect only the bounded header, never load or invoke the executable.
function hasNativeLmbPeSection(exe) {
  let fd;
  try {
    if (!isFile(exe)) return false;
    fd = fs.openSync(exe,'r');
    const page = Buffer.alloc(64 * 1024);
    const bytes = fs.readSync(fd,page,0,page.length,0);
    if (bytes < 64 || page[0] !== 0x4d || page[1] !== 0x5a) return false;
    const pe = page.readUInt32LE(0x3c);
    if (pe < 64 || pe+24 > bytes || page.readUInt32LE(pe) !== 0x4550) return false;
    const count = page.readUInt16LE(pe+6);
    const sections = pe+24+page.readUInt16LE(pe+20);
    if (!count || sections+count*40 > bytes) return false;
    for (let i=0;i<count;i++) if (page.toString('ascii',sections+i*40,sections+i*40+4) === '.nvi') return true;
    return false;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function nativeLmbRoot(selected) {
  if (!selected) return '';
  const dirs = [selected];
  if (path.basename(selected).toLowerCase() === 'bin') dirs.push(path.dirname(selected));
  for (const dir of dirs) {
    const exe = path.join(dir,'larp.exe');
    if (isFile(path.join(dir,'larp-manifest.json')) || isFile(path.join(dir,'native-vi-manifest.json')) ||
        isFile(path.join(dir,'Native-VI.exe')) || hasNativeLmbPeSection(exe) ||
        (isFile(exe) && isFile(path.join(dir,'larp_hal.dll')) &&
         ['larp_runtime.dll','larp_runtime_znver5.dll'].some(name=>isFile(path.join(dir,name))))) return dir;
  }
  return '';
}

function validateSetupPaths({runtimeMode, vodkaDir, gameDir, saveDir},repoRoot=REPO_ROOT,configPath=DEFAULT_CONFIG_PATH) {
  const root = String(vodkaDir || '').trim();
  const layout=pluginLayout(runtimeMode,root,repoRoot,'',configPath);
  if (layout.nativeLmb) throw Error(LMB_NATIVE_NOTICE);
  if (!layout.port?.canInstall) throw Error(layout.port?.reason || 'Choose a runner folder.');
  for (const [name, dir] of Object.entries({gameDir, saveDir})) {
    if (dir && dir.trim() && !fs.statSync(dir.trim(), {throwIfNoEntry:false})?.isDirectory()) throw new Error(name);
  }
  const saved=loadConfig(configPath);
  const sameFolder=saved.vodkaDir && !path.relative(saved.vodkaDir,root);
  const installationChanged=Boolean((saved.vodkaDir || saved.saveDir) &&
    (!sameFolder || saved.runtimeMode!==layout.port.runtimeMode));
  return {...layout.port,installationChanged};
}

// Read identifying strings as data. Never load a third-party module to inspect it.
const moduleCache = new Map();
function containsMarker(file, marker) {
  const stat = fs.statSync(file,{throwIfNoEntry:false});
  if (!stat?.isFile()) return false;
  const key = [file,marker,stat.size,stat.mtimeMs,stat.ctimeMs].join('|');
  if (!moduleCache.has(key)) {
    if (moduleCache.size >= 16) moduleCache.clear();
    moduleCache.set(key,scanModule(file,marker));
  }
  return moduleCache.get(key);
}

function scanModule(file, marker) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(256 * 1024);
    let tail = '';
    for (let left = 32 * 1024 * 1024; left > 0; left -= buf.length) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (!n) break;
      const chunk = tail + buf.toString('latin1', 0, n).replace(/\0/g, '').toLowerCase();
      if (chunk.includes(marker)) return true;
      tail = chunk.slice(-marker.length);
    }
    return false;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function pluginLayout(runtime, dir, repoRoot, saveDir='', configPath=DEFAULT_CONFIG_PATH, removing=false) {
  if (!dir) return {};
  const nativeRoot = nativeLmbRoot(dir);
  if (nativeRoot) return {base:nativeRoot, nativeLmb:true};
  const port=ports.resolvePort(runtime,dir,saveDir);
  if (!port.canInstall) return {port};
  if (port.profile==='position') {
    const {base}=port;
    const plugin=path.join(base,'plugins',ports.rules.position.file);
    try {
      const current=ownedRuntimeFiles(configPath)[receiptKey(plugin)];
      if (current?.exe && current.exe!==port.exe) throw Error('Runner changed since installation.');
      return {port,base,plugin,paused:fs.existsSync(plugin+'.disabled'),position:true};
    } catch(e) {return {port:{...port,reason:e.message,canInstall:false}};}
  }
  const runner=port.layout==='runner';
  const victoryMods=runtime==='victory' && !runner;
  const base=port.base;
  if (nativeLmbRoot(base)) return {base,nativeLmb:true};
  const proxy = path.join(base, 'xinput1_4.dll');
  const bundled = path.join(repoRoot, 'runtime/scripthook-vi/runner/runner/xinput1_4.dll');
  const present = fs.existsSync(proxy);
  const own = runner && present && !filesDiffer(bundled, proxy);
  const viseCore = isFile(path.join(base, 'vise_core.dll'));
  const vise = viseCore && present && ports.knownLegacyVisePair(base);
  const viaVise = runner && vise;
  const root = viaVise ? path.join(base,'plugins') : runner ? base : path.join(base,'mods');
  const shvi = path.join(root,'shvi');
  const core = viaVise ? path.join(root,'LootGoblinScriptHookVI.asi') :
    path.join(runner ? shvi : root, 'ScriptHookVI.dll');
  const bridgeConflict = viaVise && fs.existsSync(core) && filesDiffer(bundledScriptHook(repoRoot),core) && !KNOWN_BUNDLED_SHVI_HASHES.has(fileSha256(core));
  const plugin = path.join(shvi,'plugins','auto_tracker.asi');
  const table=path.join(shvi,'natives',NATIVE_TABLE_NAME);
  try {
    ports.assertPlainPaths([proxy,core,plugin,plugin+'.disabled',table,path.join(base,'scripts','auto_tracker.luau'),
      path.join(shvi,'shvi_crash.exe'),path.join(shvi,'shvi.log'),...SHVI_FLAGS.map(n=>path.join(shvi,n)),
      ...['ini','json'].map(ext=>path.join(shvi,'plugins','pickup_natives.'+ext))]);
    if (!removing) {
      ports.checkTrackerRoots(base,plugin,port.exe,viaVise);
      if (runner && fs.lstatSync(path.join(base,'plugins','LootGoblinScriptHookVI.asi.disabled'),{throwIfNoEntry:false}))
        throw Error('Another tracker location: '+path.join(base,'plugins','LootGoblinScriptHookVI.asi.disabled'));
    }
    const receipts=ownedRuntimeFiles(configPath);
    const tracker=receipts[receiptKey(plugin)];
    if (tracker?.exe && tracker.exe!==port.exe) throw Error('Runner changed since installation.');
    if (!removing && !port.capabilities.installLoader && (filesDiffer(bundledScriptHook(repoRoot),core) ||
        filesDiffer(path.join(repoRoot,'runtime/scripthook-vi/mods-folder/extras/native_table_full.json'),table)))
      throw Error('Manual: matching bundled ScriptHook VI and native table required.');
    if (!(removing && port.profile!=='legacy') && !viaVise && fs.existsSync(core) && filesDiffer(bundledScriptHook(repoRoot),core) &&
        !KNOWN_BUNDLED_SHVI_HASHES.has(fileSha256(core)) && !managedMatch(receipts[receiptKey(core)],core))
      throw Error('Unknown ScriptHook VI ABI. No files changed.');
    if (!runner && fs.existsSync(path.join(root,'auto_tracker.asi'))) throw Error('Move the legacy root auto_tracker.asi out of mods first.');
  } catch(e) {return {port:{...port,reason:e.message,canInstall:false}};}
  const ini = path.join(base,'vise.ini');
  let customPlugins=false;
  if (viaVise && fs.lstatSync(ini,{throwIfNoEntry:false})) {
    try { ports.checkViseIni(ini); } catch {customPlugins=true;}
  }
  const dxgi = path.join(base,'dxgi.dll');
  const menyoo = isFile(dxgi) && (['Menyoo.log','Menyoo.ini','MenyooDX12.log','MenyooDX12.ini']
    .some(name => isFile(path.join(base,name))) || containsMarker(dxgi,'menyoo'));
  const gtmDirs = [base, path.join(base, 'mods'), path.join(base, 'plugins'), path.join(shvi, 'plugins')];
  const gtm = gtmDirs.some((d) => isFile(path.join(d, 'GTM_Host.dll')) || isFile(path.join(d, 'GTM_PC.asi')));
  const mfg = fs.existsSync(path.join(base, 'mfg')) ||
    ['RTX40MFG-UI.ini', 'MFGUnlocker.dll', 'MFGUnlocker64.dll'].some((f) => isFile(path.join(base, f)));
  if (viaVise) port.loader='vise-bridge';
  return {port,base,proxy,own,viaVise,runner,victoryMods,shvi,core,plugin,menyoo,gtm,mfg,vise,bridgeConflict,
    conflict: runner && !viaVise && (viseCore || (present && !own)),
    customPlugins,paused:fs.existsSync(plugin+'.disabled')};
}

// SHA-256 hashes of older LootGoblin-bundled ScriptHookVI.dll builds that can be safely
// upgraded in place (with .lootgoblin.bak backup). Unknown/third-party DLLs are never replaced.
const KNOWN_BUNDLED_SHVI_HASHES = new Set([
  '153c677417d9210d1b38e03bed277d60c2750f010f36aceff12e250acfa7c715', // v1.6.1 test core
  '59c634337382e637739303c7ed781b7a0df47a928edc8b5b70d7f797355cb7d2', // v1.6.0
  '1f499174ad901a148379cdd61d9f4a9753b5286b0f912f0f0d2ed21f067a6f38',
  '294f8003cced13eba1e6934678561fd26f70f790afadd5d15b6be7154c319ac6',
  'afd14f7b6ce3b6ca299ea62b1fd0f54dfc7523384be0b7a36e9f3a3e9a6bf2cd',
  '996a1d6ff9952c4737170868b1f5fe26efbdb1ba636b0436e54f36f881501232',
  '7ce80984ac7ab2986a4a3e6b87d9e9caa3ad7b849e2bc4928b41b03d857d1d8c',
  '2d1672da4e2a7a6e5c2a07e86e8c07f4a54e9f4ab67695a639d7f6de8644fb59',
]);

function fileSha256(filePath) {
  try {
    if (!isFile(filePath)) return '';
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').toLowerCase();
  } catch {
    return '';
  }
}

const SHVI_COMPAT_FLAG_MARKER = '# LootGoblin compatibility flag (safe to delete)\n';

function isLootGoblinCompatFlag(filePath) {
  try {
    if (!isFile(filePath)) return false;
    return fs.readFileSync(filePath, 'utf8') === SHVI_COMPAT_FLAG_MARKER;
  } catch {
    return false;
  }
}

function hasThirdPartyShviPlugins(layout, {protectInactive=false} = {}) {
  if (!layout || !layout.shvi) return false;
  const pluginsDir = path.join(layout.shvi, 'plugins');
  try {
    const folders = protectInactive ? ['', 'disabled', '.disabled'] : [''];
    return folders.some(folder => {
      const dir = path.join(pluginsDir,folder);
      ports.assertPlainPaths([dir]);
      if (!fs.lstatSync(dir,{throwIfNoEntry:false})) return false;
      return fs.readdirSync(dir).some(name => {
        const lower = name.toLowerCase();
        if (!folder && (lower === 'auto_tracker.asi' || lower === 'auto_tracker.asi.disabled')) return false;
        return lower.endsWith('.asi') || (protectInactive && lower.endsWith('.asi.disabled'));
      });
    });
  } catch {
    return protectInactive; // An unreadable plugin directory is not evidence that the loader is unused.
  }
}

const SHVI_FLAGS = ['overlay.off', 'input.off', 'minimal_hooks.on', 'crash_report.off', 'map_pick.on'];

function ownedFlag(file,receipts) {
  const receipt=receipts[receiptKey(file)];
  return receipt?.kind==='flag' && receipt.identity===fileIdentity(file) &&
    receipt.hash===fileSha256(file) && isLootGoblinCompatFlag(file);
}

function planCompatFlags(layout,receipts,pending,dryRun,logs) {
  if (!layout || !layout.shvi) return [];
  const thirdPartyShvi = hasThirdPartyShviPlugins(layout);
  const flagSet = new Set();
  // The bundled core checks the title build and story mode before activating.
  if (!isFile(path.join(layout.shvi, 'map_pick.off'))) flagSet.add('map_pick.on');
  if (layout.gtm || layout.menyoo || layout.mfg || !thirdPartyShvi) flagSet.add('overlay.off');
  if (layout.gtm || layout.mfg || !thirdPartyShvi) {
    flagSet.add('input.off');
    flagSet.add('minimal_hooks.on');
    flagSet.add('crash_report.off');
  }
  const removed = [];
  for (const name of SHVI_FLAGS) {
    const file = path.join(layout.shvi,name);
    if (flagSet.has(name) || !ownedFlag(file,receipts)) continue;
    if (!dryRun) pending.push({dst:file,key:receiptKey(file),remove:true,previous:{
      kind:'tracker',identity:fileIdentity(file),hash:fileSha256(file)}});
    logs.push((dryRun ? '[DRY-RUN]' : '[OK]') + ' Remove obsolete compatibility flag ' + name);
    removed.push(name);
  }
  const flagNames = [...flagSet];
  const created = [];
  for (const name of flagNames) {
    const target = path.join(layout.shvi, name);
    if (fs.existsSync(target)) continue;
    if (dryRun) {
      logs.push(`[DRY-RUN] Create ${target}`);
      created.push(name);
      continue;
    }
    pending.push({dst:target,key:receiptKey(target),bytes:Buffer.from(SHVI_COMPAT_FLAG_MARKER),kind:'flag'});
    created.push(name);
  }
  if (created.length > 0) {
    const reasons = [];
    if (layout.gtm) reasons.push('GrandTheftMenu');
    if (layout.mfg) reasons.push('RTX40MFG / MFGUnlocker');
    if (layout.menyoo) reasons.push('Menyoo DX12');
    if (reasons.length === 0) reasons.push('LootGoblin-only SHVI (no DXGI/extra hooks needed)');
    logs.push(`[OK] Enabled SHVI compatibility flags (${created.join(', ')}) for ${reasons.join(' + ')}`);
  }
  return [...created,...removed];
}

function setPluginPaused(configPath = DEFAULT_CONFIG_PATH, paused, repoRoot=REPO_ROOT) {
  return withConfigLock(configPath,()=>withTargetLock({configPath,repoRoot},check=>setPluginPausedLocked(configPath,paused,repoRoot,check)));
}
function setPluginPausedLocked(configPath, paused, repoRoot, check) {
  const {detected:d} = detectVodkaEnvironment(configPath,repoRoot);
  if (d.nativeLmb) throw new Error(LMB_NATIVE_NOTICE);
  if (!d.port?.canInstall || d.proxyConflict || d.bridgeConflict || d.customPlugins) throw Error(d.port?.reason || 'Unsupported loader');
  checkMutation(check,d.port);
  ports.assertClosed(d.port);
  const active = d.installedAsiPath;
  const off = active+'.disabled';
  const [src,dst] = paused ? [active,off] : [off,active];
  if (!isFile(src) || fs.lstatSync(src).isSymbolicLink() || fs.existsSync(dst)) {
    throw new Error('Unexpected plugin files. Check auto_tracker.asi and .disabled before retrying.');
  }
  const receipt=ownedRuntimeFiles(configPath)[receiptKey(active)];
  if (!managedMatch(receipt,src))
    throw Error('Missing matching plugin receipt.');
  ports.assertClosed(d.port);
  checkMutation(check,d.port);
  moveExclusive(src,dst,receipt);
  return detectVodkaEnvironment(configPath,repoRoot);
}

function linkExclusive(src,dst) {
  try { fs.linkSync(src,dst); }
  catch (err) {
    if (['ENOTSUP','EOPNOTSUPP','ENOSYS','EXDEV','EINVAL','EPERM'].includes(err.code))
      throw Error('Safe installation requires hard link support and permission in this folder: '+err.message);
    throw err;
  }
}

function assertPrivatePair(src,dst,stamp) {
  ports.assertPlainPaths([path.dirname(src),path.dirname(dst)]);
  if (fileIdentity(src,2n)!==stamp.identity || fileIdentity(dst,2n)!==stamp.identity ||
      fileSha256(src)!==stamp.hash) throw Error('Changed during operation: '+src);
}

// Exclusively claim the new name and retain the original file ID. A plain
// rename would silently replace a concurrent file at the destination.
function moveExclusive(src,dst,stamp) {
  ports.assertPlainPaths([src,dst]);
  if (!matchesStamp(stamp,src)) throw Error('Changed; preserved '+src);
  linkExclusive(src,dst);
  try {
    assertPrivatePair(src,dst,stamp);
    fs.unlinkSync(src);
  } catch (e) {
    removeTemporary(dst,stamp.identity,stamp.hash);
    throw e;
  }
}

function preserveFile(file,logs,undo,cleanup,proxy=false) {
  ports.assertPlainPaths([file]);
  const stat = fs.lstatSync(file,{throwIfNoEntry:false});
  if (!stat) throw Error('Missing backup source: '+file);
  if (!stat.isFile() || stat.nlink !== 1) throw new Error('Refusing to replace linked or special file: '+file);
  for (let i=0; i<100; i++) {
    const backup = file+'.lootgoblin'+(i ? '.'+i : '')+'.bak';
    const existing = fs.lstatSync(backup,{throwIfNoEntry:false});
    if (existing) {
      if (proxy && existing.isFile() && existing.nlink === 1 && !filesDiffer(file,backup)) return;
      continue;
    }
    const {tmp,stamp}=stageBytes(file,fs.readFileSync(file),cleanup);
    if (!matchesStamp(stamp,tmp) || fileSha256(file)!==stamp.hash) throw Error('Changed backup source: '+file);
    moveExclusive(tmp,backup,stamp);
    undo.push(()=>{if (fileSha256(file)===stamp.hash) removeTemporary(backup,stamp.identity,stamp.hash);});
    if (!matchesStamp(stamp,backup)) throw Error('Cannot verify backup: '+backup);
    logs.push('[BACKUP] '+backup);
    return {backup,identity:stamp.identity};
  }
  throw new Error('Backup limit reached for '+file);
}

function detectVodkaEnvironment(configPath = DEFAULT_CONFIG_PATH, repoRoot = REPO_ROOT, selection = null) {
  // Explicit user-chosen paths only (no brittle auto-detection across random drives)
  const saved = selection || loadConfig(configPath);
  const runtimeMode = saved.runtimeMode || 'vodka';
  const vodkaDir = saved.vodkaDir || '';
  const gameDir = saved.gameDir || '';
  const saveDir = saved.saveDir || '';

  const layout = pluginLayout(runtimeMode,vodkaDir,repoRoot,saveDir,configPath);
  const port=layout.port;
  const vodkaExeExists=port?.exe==='vodka.exe';
  const modsDir=port?.mods || '';
  const larpBinDir=layout.runner?layout.base:'';
  const larpExeExists=port?.exe==='larp.exe';
  const victoryExeExists=runtimeMode==='victory' && !!port?.exe;
  const proxyDllInstalled = !!layout.own;
  const shviDllInstalled = !!layout.core && !layout.bridgeConflict && isFile(layout.core);
  let hostedComplete=true;
  if (layout.plugin && port.profile!=='legacy') {
    try {
      const preview=[];
      updateHosted(layout,{repoRoot,configPath,dryRun:true,logs:preview});
      hostedComplete=layout.position || isFile(path.join(layout.shvi,'natives',NATIVE_TABLE_NAME));
      port.updateNeeded=preview.some(line=>line.startsWith('[DRY-RUN]'));
    } catch (e) {
      port.canInstall=false;
      port.reason=e.message;
      hostedComplete=false;
    }
  }
  const asiInstalled = !!(hostedComplete && (layout.position || shviDllInstalled) && !layout.conflict && !layout.customPlugins &&
    (!layout.runner || layout.own || layout.viaVise) && !layout.paused && isFile(layout.plugin));
  const viseInstalled = Boolean(vodkaDir && fs.existsSync(path.join(vodkaDir, 'scripts', 'auto_tracker.luau')));
  const builtAsiPath = layout.position ? positionBinary(repoRoot) : path.join(repoRoot, 'plugin', 'build', 'auto_tracker.asi');
  const builtAsiExists = fs.existsSync(builtAsiPath);
  const installedAsiPath = layout.plugin || '';
  let pluginOutdated = false;
  if (asiInstalled && builtAsiExists && installedAsiPath && fs.existsSync(installedAsiPath)) {
    const bundledCore = bundledScriptHook(repoRoot);
    pluginOutdated = Boolean(port.updateNeeded) || filesDiffer(builtAsiPath, installedAsiPath) ||
      (!layout.position && isFile(bundledCore) && filesDiffer(bundledCore, layout.core) &&
       KNOWN_BUNDLED_SHVI_HASHES.has(fileSha256(layout.core)));
  }
  const runtimeBundled = fs.existsSync(
    path.join(repoRoot, 'runtime', 'scripthook-vi', 'mods-folder', 'mods', 'ScriptHookVI.dll')
  );
  const runnerRuntimeBundled =
    runtimeBundled &&
    fs.existsSync(path.join(repoRoot, 'runtime', 'scripthook-vi', 'runner', 'runner', 'xinput1_4.dll'));
  const shviLogPath = layout.shvi ? path.join(layout.shvi,'shvi.log') : '';

  return {
    config: saved,
    detected: {
      runtimeMode,
      port,
      vodkaDir,
      larpBinDir,
      gameDir,
      saveDir,
      vodkaExeExists,
      larpExeExists,
      victoryExeExists,
      nativeLmb: Boolean(layout.nativeLmb),
      runnerLayout: Boolean(layout.runner),
      proxyDllInstalled,
      viaVise: !!layout.viaVise,
      viseRuntime: !!layout.vise,
      proxyConflict: !!layout.conflict,
      bridgeConflict: !!layout.bridgeConflict,
      customPlugins: !!layout.customPlugins,
      menyoo: !!layout.menyoo,
      gtm: !!layout.gtm,
      mfg: !!layout.mfg,
      pluginPaused: !!layout.paused,
      modsDir,
      shviDllInstalled,
      asiInstalled,
      pluginOutdated,
      installedAsiPath,
      viseInstalled,
      builtAsiExists,
      runtimeBundled,
      runnerRuntimeBundled,
      shviLogPath,
      larpNoMods: process.env.LARP_NO_MODS === '1',
    },
  };
}

function getLanUrls(httpPort, wsPort) {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const [name, list] of Object.entries(ifaces)) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (entry.family === 'IPv4' && !entry.internal) {
        ips.push({ iface: name, ip: entry.address, url: `http://${entry.address}:${httpPort}` });
      }
    }
  }
  return {
    localUrl: `http://127.0.0.1:${httpPort}`,
    wsPort,
    lan: ips,
    primaryLanUrl: ips.length > 0 ? ips[0].url : `http://127.0.0.1:${httpPort}`,
  };
}

function runPowerShellFile(scriptPath, args = [], timeoutMs = 45000) {
  return new Promise((resolve) => {
    const psArgs = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, ...args];
    execFile(
      'powershell.exe',
      psArgs,
      { cwd: REPO_ROOT, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        const output = [stdout, stderr].filter(Boolean).join('\n').trim();
        resolve({
          ok: !err,
          exitCode: err && typeof err.code === 'number' ? err.code : err ? 1 : 0,
          output,
        });
      }
    );
  });
}

function bundledScriptHook(repoRoot) {
  // Portable updates ship one shared DLL. A stale runner copy may survive an upgrade.
  return firstExisting([
    path.join(repoRoot,'runtime/scripthook-vi/mods-folder/mods/ScriptHookVI.dll'),
    path.join(repoRoot,'runtime/scripthook-vi/runner/runner/shvi/ScriptHookVI.dll')
  ]);
}

function firstExisting(candidates) {
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return candidates[0] || '';
}

// Claim only files written here. An unreceipted historical ASI can be
// upgraded only when it matches a verified published Full release byte-for-byte.
const legacyAsiHashes=new Set(ports.rules.publishedTrackerAsi);
function assertTrackerTarget(file,src,configPath) {
  if (!fs.existsSync(file) || !filesDiffer(src,file)) return;
  const stamp=ownedRuntimeFiles(configPath)[receiptKey(file)];
  if (stamp?.kind==='tracker' && managedMatch(stamp,file)) return;
  if (!stamp && path.basename(file)==='auto_tracker.asi' && legacyAsiHashes.has(fileSha256(file))) return;
  throw Error('Unverified or modified tracker file: '+file);
}
function managedMatch(receipt,file) {
  return ['hosted','tracker'].includes(receipt?.kind) && matchesStamp(receipt,file);
}
function matchesStamp(receipt,file) {
  return Boolean(receipt?.identity && receipt.hash && receipt.identity===fileIdentity(file) &&
    receipt.hash===fileSha256(file));
}

function foreignTracker(layout,receipts) {
  const receipt=receipts[receiptKey(layout.plugin)];
  return [layout.plugin,layout.plugin+'.disabled'].some(p=>fs.lstatSync(p,{throwIfNoEntry:false}) && !managedMatch(receipt,p));
}

function positionBinary(root) {
  const name=ports.rules.position.file;
  const packaged=path.join(root,'plugin/build',name);
  return isFile(packaged)?packaged:path.join(root,'dist/position-build',name);
}

function hostedPlan(layout,repoRoot) {
  if (layout.position) return [[layout.plugin,positionBinary(repoRoot)]];
  const {plugin,shvi,core,port}=layout;
  const plugins=path.dirname(plugin);
  const rt=path.join(repoRoot,'runtime/scripthook-vi/mods-folder');
  const plan=[
    [plugin,path.join(repoRoot,'plugin/build/auto_tracker.asi')],
    ...['pickup_natives.ini','pickup_natives.json'].map(n=>[path.join(plugins,n),path.join(repoRoot,'plugin/cpp',n)]),
  ];
  if (port.capabilities.installLoader) {
    plan.push([core,bundledScriptHook(repoRoot),true],
      [path.join(shvi,'shvi_crash.exe'),firstExisting([path.join(rt,'mods/shvi/shvi_crash.exe'),
        path.join(repoRoot,'runtime/scripthook-vi/runner/runner/shvi/shvi_crash.exe')]),true],
      [path.join(shvi,'natives',NATIVE_TABLE_NAME),path.join(rt,'extras/native_table_full.json'),true]);
    for (const n of SHVI_FLAGS) plan.push([path.join(shvi,n),null,true]);
  }
  return plan;
}

function requireSource(src) {
  if (!src || !isFile(src)) throw Error('Missing source: '+src);
  ports.assertPlainPaths([src]);
  const st=fs.lstatSync(src);
  if (!st.isFile() || !st.size || st.nlink!==1) throw Error('Invalid or linked source: '+src);
  fs.accessSync(src,fs.constants.R_OK);
}

function updateHosted(layout,{repoRoot,configPath,dryRun=false,logs=[],check}) {
  const receipts=ownedRuntimeFiles(configPath);
  const shared=hasThirdPartyShviPlugins(layout,{protectInactive:true}) || foreignTracker(layout,receipts);
  const pending=[];
  // A copied, byte-identical published LGT plugin can be upgraded without a
  // receipt from the original directory. Never adopt its shared runtime files.
  const copiedReceipt=receipts[receiptKey(layout.plugin)];
  const copiedHash=['normal','classic','existing'].includes(layout.port.profile) && !copiedReceipt
    ? fileSha256(layout.plugin) : '';
  const copiedIdentity=legacyAsiHashes.has(copiedHash) ? fileIdentity(layout.plugin) : '';
  const migrated=copiedIdentity ? {kind:'tracker',exe:layout.port.exe,identity:copiedIdentity,hash:copiedHash} : null;
  const knownTracker=['normal','classic','existing'].includes(layout.port.profile) && (migrated || managedMatch(copiedReceipt,layout.plugin));
  for (const [dst,src,runtime] of hostedPlan(layout,repoRoot)) {
    ports.assertPlainPaths([dst]);
    const key=receiptKey(dst), previous=receipts[key] || (dst===layout.plugin ? migrated : null);
    const exists=Boolean(fs.lstatSync(dst,{throwIfNoEntry:false}));
    if (exists && !fileIdentity(dst)) throw Error('Unexpected existing file: '+dst);
    if (!src && (exists || shared || (path.basename(dst)==='map_pick.on' && isFile(path.join(layout.shvi,'map_pick.off'))))) continue;
    if (src) requireSource(src);
    if (layout.position && fileSha256(src)!==ports.rules.position.sha256) throw Error('Position plugin integrity check failed.');
    if (exists && !filesDiffer(src,dst)) continue;
    if (previous?.exe && previous.exe!==layout.port.exe) throw Error('Runner changed since installation.');
    if (exists && knownTracker && !previous && ['pickup_natives.ini','pickup_natives.json'].includes(path.basename(dst))) {
      logs.push('[KEEP] Existing copied tracker configuration: '+dst);
      continue;
    }
    if (exists && (!managedMatch(previous,dst) || (runtime && shared))) throw Error('Existing file differs or shared: '+dst);
    if (dryRun) {
      logs.push('[DRY-RUN] Install '+dst);
      continue;
    }
    const bytes=src?fs.readFileSync(src):Buffer.from(SHVI_COMPAT_FLAG_MARKER);
    pending.push({dst,key,bytes,previous:exists?previous:null});
  }
  return dryRun ? [] : commitPlan(layout,configPath,receipts,pending,logs,{check});
}

// Preserve the legacy receipt formats. Only new shared files are ours, and
// replacing a table keeps the first user's backup through subsequent upgrades.
function legacyPlan(layout,pairs,{configPath,dryRun=false,logs=[],flags=true,backupProxy=false,check}) {
  const receipts=ownedRuntimeFiles(configPath);
  const pending=[];
  for (const [src,dst] of pairs) {
    requireSource(src);
    ports.assertPlainPaths([dst]);
    const exists=Boolean(fs.lstatSync(dst,{throwIfNoEntry:false}));
    if (exists && !fileIdentity(dst)) throw Error('Unexpected existing file: '+dst);
    if (exists && !filesDiffer(src,dst)) continue;
    const name=path.basename(dst).toLowerCase();
    const key=receiptKey(dst);
    const previous=exists ? {kind:'tracker',identity:fileIdentity(dst),hash:fileSha256(dst)} : null;
    if (exists && (!previous.identity || !previous.hash)) throw Error('Unexpected existing file: '+dst);
    let kind='tracker';
    if (name===NATIVE_TABLE_NAME) {
      if (exists && hasThirdPartyShviPlugins(layout,{protectInactive:true})) {
        logs.push('[KEEP] Existing native table used by other ScriptHook plugins: '+dst);
        continue;
      }
      kind='native-table';
    } else if (sharedFileNames.has(name)) {
      if (exists && !(dst===layout.core && KNOWN_BUNDLED_SHVI_HASHES.has(previous.hash))) {
        if (dst===layout.proxy || dst===layout.core) throw Error('Existing loader differs: '+dst);
        logs.push('[KEEP] Existing runtime: '+dst);
        continue;
      }
      kind='shared';
    } else if (exists && !(receipts[key]?.kind==='tracker' && managedMatch(receipts[key],dst) &&
               receipts[key].identity===previous.identity && receipts[key].hash===previous.hash) &&
               !(!receipts[key] && dst===layout.plugin && legacyAsiHashes.has(previous.hash))) {
      throw Error('Unverified or modified tracker file: '+dst);
    }
    if (dryRun) logs.push('[DRY-RUN] Install '+dst);
    else pending.push({dst,key,bytes:fs.readFileSync(src),previous,kind});
  }
  if (flags) planCompatFlags(layout,receipts,pending,dryRun,logs);
  if (dryRun) return [];
  return commitPlan(layout,configPath,receipts,pending,logs,{backupProxy,check});
}

function stageBytes(dst,bytes,cleanup) {
  const tmp=dst+'.lootgoblin.'+crypto.randomUUID()+'.tmp';
  ports.assertPlainPaths([dst,tmp]);
  const stamp={hash:crypto.createHash('sha256').update(bytes).digest('hex')};
  const fd=fs.openSync(tmp,'wx');
  try {
    const st=fs.fstatSync(fd,{bigint:true});
    if (!st.ino || !st.birthtimeNs) throw Error('Cannot identify temporary file: '+tmp);
    stamp.identity=[st.dev,st.ino,st.birthtimeNs].join(':');
    cleanup.push(()=>removeTemporary(tmp,stamp.identity));
    fs.writeFileSync(fd,bytes);
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  ports.assertPlainPaths([dst,tmp]);
  if (!matchesStamp(stamp,tmp)) throw Error('Incomplete staged file: '+dst);
  return {tmp,stamp};
}

function prepareDirectory(dir,created) {
  ports.assertPlainPaths([dir]);
  if (fs.lstatSync(dir,{throwIfNoEntry:false})) return;
  prepareDirectory(path.dirname(dir),created);
  fs.mkdirSync(dir);
  const st=fs.lstatSync(dir,{bigint:true});
  created.unshift(()=>{
    ports.assertPlainPaths([dir]);
    const now=fs.lstatSync(dir,{bigint:true});
    if (!st.ino || st.dev!==now.dev || st.ino!==now.ino || st.birthtimeNs!==now.birthtimeNs)
      throw Error('Changed; preserved '+dir);
    fs.rmdirSync(dir);
  });
}

// Keep a private link to the original until the config rename succeeds.
// If rollback cannot reclaim the path, preserve the original for recovery.
function replaceWithUndo({dst,tmp,stamp,previous},undo,cleanup) {
  const original=tmp+'.undo';
  let published=false,restored=false;
  linkExclusive(dst,original);
  cleanup.push(committed=>{
    if (!published || committed) removeTemporary(original,previous.identity,previous.hash);
    else if (!restored) throw Error('Original preserved at '+original);
  });
  assertPrivatePair(dst,original,previous);
  if (!matchesStamp(stamp,tmp)) throw Error('Changed during upgrade: '+dst);
  fs.renameSync(tmp,dst);
  published=true;
  undo.push(()=>{
    ports.assertPlainPaths([dst,original]);
    if (!matchesStamp(previous,original) || !matchesStamp(stamp,dst)) throw Error('Changed; preserved '+dst);
    fs.renameSync(original,dst);
    restored=true;
    if (!matchesStamp(previous,dst)) throw Error('Check restored file: '+dst);
  });
}

function commitPlan(layout,configPath,receipts,pending,logs,{check,backupProxy=false,uninstall=false,validate}={}) {
  if (!pending.length && !backupProxy && !validate) return [];
  const undo=[],cleanup=[],created=[];
  let committed=false;
  const guard=(final=false)=>{
    ports.assertClosed(layout.port);
    checkMutation(check,layout.port);
    validate?.(final);
  };
  try {
    for (const item of pending) {
      if (item.remove) continue;
      prepareDirectory(path.dirname(item.dst),created);
      Object.assign(item,stageBytes(item.dst,item.bytes,cleanup));
    }
    guard();
    if (backupProxy) preserveFile(layout.proxy,logs,undo,cleanup,true);
    for (const item of pending) {
      const {dst,key,previous,tmp,stamp,kind='hosted'}=item;
      checkMutation(check,layout.port,false);
      ports.assertPlainPaths([dst]);
      if (item.remove) {
        const held=dst+'.lootgoblin.'+crypto.randomUUID()+'.undo';
        moveExclusive(dst,held,previous);
        undo.push(()=>moveExclusive(held,dst,previous));
        cleanup.push(done=>{if (done) removeTemporary(held,previous.identity,previous.hash);});
        item.held=held;
        delete receipts[key];
        continue;
      }
      ports.assertPlainPaths([dst,tmp]);
      const hash=stamp.hash;
      if (!matchesStamp(stamp,tmp)) throw Error('Incomplete staged file: '+dst);
      if (previous) {
        if (!matchesStamp(previous,dst)) throw Error('Changed during upgrade: '+dst);
        if (uninstall) {
          if (hash!==previous.backupHash || !verifiedTableBackup(previous,dst))
            throw Error('Changed during restoration: '+dst);
        } else {
          const {backup:bak,identity}=preserveFile(dst,logs,undo,cleanup);
          item.backup=path.basename(bak);
          item.backupIdentity=identity;
          if (!matchesStamp({identity,hash:previous.hash},bak) || !matchesStamp(previous,dst))
            throw Error('Changed during backup: '+dst);
        }
        replaceWithUndo(item,undo,cleanup);
      } else {
        moveExclusive(tmp,dst,stamp);
        undo.push(()=>removeTemporary(dst,stamp.identity,stamp.hash));
      }
      if (!matchesStamp(stamp,dst)) throw Error('Cannot verify installed file: '+dst);
      if (uninstall) {
        delete receipts[key];
        continue;
      }
      const prior=receipts[key];
      const next={...stamp,kind,exe:layout.port.exe};
      if (kind==='shared') {
        if (!previous || prior===previous.identity ||
            (prior?.kind==='shared' && prior.identity===previous.identity && prior.hash===previous.hash))
          receipts[key]=next;
      } else if (kind==='native-table') {
        const tracked=prior?.kind==='native-table' && (!previous || (prior.identity===previous.identity && prior.hash===previous.hash));
        receipts[key]={...next,backup:tracked?prior.backup:item.backup||'',
          backupIdentity:tracked?prior.backupIdentity:item.backupIdentity||'',
          backupHash:tracked?prior.backupHash:previous?.hash||''};
      } else receipts[key]=next;
    }
    // Both locks are still held. Recheck after the last staged write and
    // immediately before publishing the installation receipts.
    if (pending.length || validate) saveConfigLocked({[receiptPatch]:receipts,...(uninstall?{pluginPaused:false}:{})},configPath,()=>{
      guard(true);
      for (const {dst,stamp,held,previous,backup,backupIdentity} of pending) {
        ports.assertPlainPaths([dst,held]);
        if (held ? fs.lstatSync(dst,{throwIfNoEntry:false}) || !matchesStamp(previous,held) : !matchesStamp(stamp,dst))
          throw Error('Changed before saving receipt: '+dst);
        if (backup && !matchesStamp({identity:backupIdentity,hash:previous.hash},path.join(path.dirname(dst),backup)))
          throw Error('Changed backup: '+dst);
        if (uninstall && !held && !verifiedTableBackup(previous,dst)) throw Error('Changed backup: '+dst);
      }
    });
    committed=true;
    if (!uninstall) for (const item of pending) if (!item.remove) logs.push('[OK] Installed '+item.dst);
    return pending.map(p=>path.basename(p.dst));
  } catch(e) {
    for (const rollback of undo.reverse()) {
      try { rollback(); } catch(err) { logs.push('[WARN] Rollback: '+err.message); }
    }
    throw e;
  } finally {
    for (const clear of committed?cleanup:[...cleanup,...created]) {
      try { clear(committed); } catch(err) { logs.push('[WARN] Temporary file: '+err.message); }
    }
  }
}

function removeTemporary(file,identity,expectedHash) {
  ports.assertPlainPaths([path.dirname(file)]);
  const st=fs.lstatSync(file,{bigint:true,throwIfNoEntry:false});
  if (!st) return;
  if (fileIdentity(file,st.nlink)!==identity || (expectedHash && fileSha256(file)!==expectedHash))
    throw Error('Changed; preserved '+file);
  fs.unlinkSync(file);
}

// Only the native table may replace pre-existing user data. No loader,
// executable or plugin is ever promoted from a discovered .bak filename.
function verifiedTableBackup(receipt,file) {
  const name=path.basename(file);
  if (name!==NATIVE_TABLE_NAME || receipt.kind!=='native-table' || !receipt.backupIdentity ||
      typeof receipt.backup!=='string' || !receipt.backup.startsWith(name) ||
      !/^\.lootgoblin(?:\.[1-9][0-9]?)?\.bak$/.test(receipt.backup.slice(name.length))) return '';
  const backup=path.join(path.dirname(file),receipt.backup);
  ports.assertPlainPaths([backup]);
  return matchesStamp({identity:receipt.backupIdentity,hash:receipt.backupHash},backup)?backup:'';
}

function uninstallTargets(layout,repoRoot) {
  if (layout.port.profile!=='legacy')
    return hostedPlan(layout,repoRoot).map(([file,,shared])=>[file,'hosted',shared]);
  const {plugin,shvi,base,runner,proxy,core}=layout;
  const rt=path.join(repoRoot,'runtime/scripthook-vi');
  const crash=firstExisting([path.join(rt,'runner/runner/shvi/shvi_crash.exe'),
    path.join(rt,'mods-folder/mods/shvi/shvi_crash.exe')]);
  return [
    [plugin,'tracker'],
    ...['pickup_natives.ini','pickup_natives.json'].map(n=>[path.join(shvi,'plugins',n),'tracker']),
    ...(!runner?[[path.join(base,'scripts/auto_tracker.luau'),'tracker']]:[]),
    ...SHVI_FLAGS.map(n=>[path.join(shvi,n),'flag']),
    [path.join(shvi,'natives',NATIVE_TABLE_NAME),'native-table',true],
    ...(runner && !layout.viaVise?[[proxy,'shared',true,path.join(rt,'runner/runner/xinput1_4.dll')]]:[]),
    [core,'shared',true,bundledScriptHook(repoRoot)],
    [path.join(shvi,'shvi_crash.exe'),'shared',true,crash],
  ];
}

function uninstallOwned(layout,configPath,repoRoot,check) {
  const receipts=ownedRuntimeFiles(configPath),pending=[],logs=[];
  const result={ok:false,removed:[],restored:[],locked:[]};
  const shared=hasThirdPartyShviPlugins(layout,{protectInactive:true}) || foreignTracker(layout,receipts);
  if (shared) logs.push('[KEEP] Shared ScriptHook runtime, native table and loader: other plugins or uncertain ownership.');
  try {
    for (const [target,kind,runtime,reference] of uninstallTargets(layout,repoRoot)) {
      if (runtime && shared) continue;
      const key=receiptKey(target);
      const dst=layout.paused && target===layout.plugin ? target+'.disabled':target;
      ports.assertPlainPaths([dst]);
      if (!fs.lstatSync(dst,{throwIfNoEntry:false})) continue;
      let previous=receipts[key];
      // Older shared receipts stored only the file ID. Require independent
      // confirmation from the matching bundled binary or a known old core.
      if (kind==='shared' && typeof previous==='string') {
        const hash=fileSha256(dst);
        if (hash && (hash===fileSha256(reference) || (dst===layout.core && KNOWN_BUNDLED_SHVI_HASHES.has(hash))))
          previous={kind,identity:previous,hash};
      }
      if (previous?.kind!==kind || ((previous.exe || kind==='hosted') && previous.exe!==layout.port.exe) ||
          !matchesStamp(previous,dst) || (kind==='flag' && !isLootGoblinCompatFlag(dst))) {
        logs.push('[KEEP] No matching tracker install receipt: '+dst);
        continue;
      }
      if (kind==='native-table' && (previous.backup!=='' || previous.backupHash!=='' || previous.backupIdentity)) {
        const backup=verifiedTableBackup(previous,dst);
        if (!backup) {
          logs.push('[KEEP] Native table backup missing, unverified or different: '+dst);
          continue;
        }
        pending.push({dst,key,previous,bytes:fs.readFileSync(backup),runtime});
      } else pending.push({dst,key,previous,remove:true,runtime});
    }
    if (pending.length) commitPlan(layout,configPath,receipts,pending,logs,{check,uninstall:true,validate:()=>{
      if (pending.some(p=>p.runtime) && (hasThirdPartyShviPlugins(layout,{protectInactive:true}) || foreignTracker(layout,receipts)))
        throw Error('Shared plugin directory changed during uninstall.');
    }});
    for (const {dst,remove} of pending) {
      result[remove?'removed':'restored'].push(dst);
      logs.push((remove?'[REMOVED] ':'[RESTORED] ')+dst);
    }
    result.ok=true;
  } catch (e) {
    result.locked.push(e.path || configPath);
    logs.push('[ERROR] '+e.message);
  }
  result.retained=[layout.plugin,layout.plugin+'.disabled'].filter(f=>fs.existsSync(f));
  if (result.retained.length) logs.push('[KEEP] Tracker files retained: '+result.retained.join(', '));
  if (!logs.length) logs.push('[INFO] No LootGoblin plugin files found in the selected game runtime folder.');
  return {...result,output:logs.join('\n'),env:detectVodkaEnvironment(configPath,repoRoot)};
}

async function runDeploy(options = {}) {
  const {configPath=DEFAULT_CONFIG_PATH,repoRoot=REPO_ROOT} = options;
  try { return withConfigLock(configPath,()=>options.dryRun ? runDeployLocked(options) : withTargetLock(options,check=>runDeployLocked(options,check))); }
  catch(e) { return {ok:false,exitCode:1,output:'[ERROR] '+e.message,
    env:detectVodkaEnvironment(configPath,repoRoot)}; }
}
function runDeployLocked({
  vodkaDir,
  runtimeMode,
  mode = 'all',
  dryRun = false,
  useVise = false,
  configPath = DEFAULT_CONFIG_PATH,
  repoRoot = REPO_ROOT,
},check) {
  const effectiveRuntime = runtimeMode || loadConfig(configPath).runtimeMode || 'vodka';

  if (!vodkaDir || !fs.existsSync(vodkaDir)) {
    return {
      ok: false,
      exitCode: 1,
      output: 'Choose the folder containing the runner core.',
      env: detectVodkaEnvironment(configPath,repoRoot),
    };
  }

  const logs = [];
  const pairs=[];
  const copyFileStep=(src,dst)=>pairs.push([src,dst]);
  try {
    const rtRunner = path.join(repoRoot, 'runtime', 'scripthook-vi', 'runner');
    const rtMods = path.join(repoRoot, 'runtime', 'scripthook-vi', 'mods-folder');
    const shviDllSrc = bundledScriptHook(repoRoot);
    const crashExeSrc = firstExisting([
      path.join(rtRunner, 'runner', 'shvi', 'shvi_crash.exe'),
      path.join(rtMods, 'mods', 'shvi', 'shvi_crash.exe'),
    ]);
    const nativesSrc = firstExisting([
      path.join(rtMods, 'extras', 'native_table_full.json'),
      path.join(rtRunner, 'extras', 'native_table_full.json'),
    ]);

    const layout = pluginLayout(effectiveRuntime,vodkaDir,repoRoot,'',configPath);
    if (layout.nativeLmb) throw new Error(LMB_NATIVE_NOTICE);
    if (!layout.port.canInstall) throw Error(layout.port.reason);
    if (!dryRun) {checkMutation(check,layout.port);ports.assertClosed(layout.port);}
    if (layout.paused) throw new Error('Resume the paused plugin before reinstalling.');
    if (layout.conflict) throw new Error('xinput1_4.dll conflict. Restore the original loader first.');
    if (layout.customPlugins) throw new Error('VISE requires the default plugins directory.');
    if (layout.port.profile!=='legacy') {
      if (useVise || !['asi','all'].includes(mode)) throw Error('Only ScriptHook VI is supported on this host.');
      logs.push(layout.position?layout.port.loader+' / Companion / position only': 'ScriptHook VI: '+layout.port.loader);
      updateHosted(layout,{repoRoot,configPath,dryRun,logs,check});
      return {ok:true,exitCode:0,output:logs.join('\n'),env:detectVodkaEnvironment(configPath,repoRoot)};
    }
    const commit=()=>legacyPlan(layout,pairs,{configPath,dryRun,logs,check,flags:layout.runner || mode!=='vise',backupProxy:layout.viaVise});
    if (layout.runner || mode!=='vise') {
      assertTrackerTarget(layout.plugin,path.join(repoRoot,'plugin/build/auto_tracker.asi'),configPath);
      for (const n of ['pickup_natives.ini','pickup_natives.json'])
        assertTrackerTarget(path.join(layout.shvi,'plugins',n),path.join(repoRoot,'plugin/cpp',n),configPath);
    }
    if (!layout.runner && mode!=='asi')
      assertTrackerTarget(path.join(vodkaDir,'scripts/auto_tracker.luau'),path.join(repoRoot,'plugin/vise/auto_tracker.luau'),configPath);
    if (layout.menyoo) logs.push('[WARN] Menyoo DX12: crashes reported with auto_tracker.asi.');
    if (layout.gtm) logs.push('[INFO] GrandTheftMenu (GTM) detected — disabling SHVI DXGI/input hooks via compatibility flags.');
    if (layout.mfg) logs.push('[INFO] RTX40MFG / MFGUnlocker detected — disabling SHVI DXGI/input hooks via compatibility flags.');
    if (layout.runner) {
      const shviRoot = layout.shvi;
      const nativesDir = path.join(shviRoot, 'natives');
      const pluginsDir = path.join(shviRoot, 'plugins');
      const xinputSrc = path.join(rtRunner, 'runner', 'xinput1_4.dll');
      if (layout.viaVise) {
        if (!useVise) throw new Error('Confirm experimental VISE mode before installing.');
        if (layout.bridgeConflict) {
          throw new Error('Existing VISE bridge differs. No files replaced.');
        }
      } else {
        if (useVise) throw new Error('VISE proxy not detected.');
        if (fs.existsSync(path.join(layout.base,'plugins','LootGoblinScriptHookVI.asi'))) {
          throw new Error('Restore the VISE proxy or remove the previous VISE bridge first.');
        }
        copyFileStep(xinputSrc, layout.proxy);
      }
      copyFileStep(shviDllSrc, layout.core);
      copyFileStep(crashExeSrc, path.join(shviRoot, 'shvi_crash.exe'));
      copyFileStep(nativesSrc,path.join(nativesDir,NATIVE_TABLE_NAME));
      copyFileStep(path.join(repoRoot, 'plugin', 'build', 'auto_tracker.asi'), path.join(pluginsDir, 'auto_tracker.asi'));
      copyFileStep(path.join(repoRoot, 'plugin', 'cpp', 'pickup_natives.ini'), path.join(pluginsDir, 'pickup_natives.ini'));
      copyFileStep(path.join(repoRoot, 'plugin', 'cpp', 'pickup_natives.json'), path.join(pluginsDir, 'pickup_natives.json'));

      logs.push('');
      commit();
      logs.push(layout.viaVise ? 'Experimental VISE mode. Check '+path.join(shviRoot,'shvi.log')+' for (mods-folder start).' :
        `Готово! Запустите игру обычным способом. Лог появится в ${path.join(shviRoot, 'shvi.log')} (строка "(runner start)").`
      );
      return {
        ok: true,
        exitCode: 0,
        output: logs.join('\n'),
        env: detectVodkaEnvironment(configPath,repoRoot),
      };
    }

    const modsRoot = path.join(vodkaDir, 'mods');
    const shviRoot = path.join(modsRoot, 'shvi');
    const nativesDir = path.join(shviRoot, 'natives');
    const pluginsDir = path.join(shviRoot, 'plugins');
    const scriptsDir = path.join(vodkaDir, 'scripts');

    // 2. Install bundled ScriptHook VI v0.4.0 runtime + full 1.0.2.1 native table
    if (mode === 'all' || mode === 'asi') {
      copyFileStep(shviDllSrc, path.join(modsRoot, 'ScriptHookVI.dll'));
      copyFileStep(crashExeSrc, path.join(shviRoot, 'shvi_crash.exe'));
      copyFileStep(nativesSrc,path.join(nativesDir,NATIVE_TABLE_NAME));

      // 3. Install auto_tracker.asi + pickup native configs into mods\shvi\plugins\
      copyFileStep(path.join(repoRoot, 'plugin', 'build', 'auto_tracker.asi'), path.join(pluginsDir, 'auto_tracker.asi'));
      copyFileStep(path.join(repoRoot, 'plugin', 'cpp', 'pickup_natives.ini'), path.join(pluginsDir, 'pickup_natives.ini'));
      copyFileStep(path.join(repoRoot, 'plugin', 'cpp', 'pickup_natives.json'), path.join(pluginsDir, 'pickup_natives.json'));

    }

    // 4. Install VISE Luau script
    if (mode === 'all' || mode === 'vise') {
      copyFileStep(path.join(repoRoot, 'plugin', 'vise', 'auto_tracker.luau'), path.join(scriptsDir, 'auto_tracker.luau'));
    }

    commit();
    if (process.env.LARP_NO_MODS === '1') {
      logs.push('[WARN] LARP_NO_MODS=1 is set! Mods will not load until you unset it.');
    }

    logs.push('');
    logs.push(`ScriptHook VI: mods\\shvi\\shvi.log`);
    return {
      ok: true,
      exitCode: 0,
      output: logs.join('\n'),
      env: detectVodkaEnvironment(configPath,repoRoot),
    };
  } catch (err) {
    return {
      ok: false,
      exitCode: 1,
      output: `${logs.join('\n')}\n[ERROR] ${err.message}`,
      env: detectVodkaEnvironment(configPath,repoRoot),
    };
  }
}

// A position install receipt survives missing or invalid VISE host files. It authorizes
// cleanup of one fixed plugin path, never a new installation or a loader change.
function cleanupPositionAfterHostLoss(options,configPath) {
  const saved=loadConfigForWrite(configPath);
  const selected=options.vodkaDir || saved.vodkaDir;
  if (saved.runtimeMode!=='position' || (options.runtimeMode || saved.runtimeMode)!=='position' ||
      !path.isAbsolute(saved.vodkaDir || '') || !path.isAbsolute(selected || '')) return null;
  ports.assertPlainPaths([saved.vodkaDir,selected]);
  if (!isDir(saved.vodkaDir) || !isDir(selected)) return null;
  const selectedRoot=fs.realpathSync.native(saved.vodkaDir);
  if (path.relative(selectedRoot,fs.realpathSync.native(selected))) return null;
  if (ports.resolvePort('position',selectedRoot,saved.saveDir || '').canInstall) return null;

  const receipts=saved.ownedRuntimeFiles || {};
  // Suspect's outer selection can refer to its immediate native service
  // child. On host loss, recover the exact owned plugin root from the receipt,
  // not from an unverified runner or a guessed arbitrary directory.
  const candidateRoots=[selectedRoot,path.join(selectedRoot,'native')];
  const known=candidateRoots.filter(base=>{
    const r=receipts[receiptKey(path.join(base,'plugins',ports.rules.position.file))];
    return r?.kind==='hosted' && r.identity && [ports.rules.position.sha256,ports.rules.position.previousSha256].includes(r.hash)
      && (base===selectedRoot || r.exe==='suspect-native.exe');
  });
  const root=known.length===1?known[0]:selectedRoot;
  const plugin=path.join(root,'plugins',ports.rules.position.file);
  const key=receiptKey(plugin);
  const receipt=receipts[key];
  const present=()=>{
    ports.assertPlainPaths([path.dirname(plugin)]);
    return [plugin,plugin+'.disabled'].filter(p=>fs.lstatSync(p,{throwIfNoEntry:false}));
  };
  const result={ok:false,removed:[],restored:[],retained:[],locked:[],output:''};
  const logs=[];
  try {
    result.retained=present();
    if (known.length!==1 || receipt?.kind!=='hosted' || !receipt.identity || ![ports.rules.position.sha256,ports.rules.position.previousSha256].includes(receipt.hash) ||
        !(receipt.exe==='vodka-continued.exe' || ports.rules.position.routes.some(route=>(route.exe || route.outer)===receipt.exe)))
      throw Error('No matching position plugin installation receipt.');
    ports.assertPlainPaths([root,plugin]);
    if (path.relative(root,fs.realpathSync.native(root))) throw Error('Installation root changed. Retry uninstall.');
    return withInstallationLock(root,checkLock=>{
      ports.assertClosed({exe:receipt.exe});
      const checkRoot=()=>{
        ports.assertPlainPaths([root,path.dirname(plugin)]);
        if (path.relative(root,fs.realpathSync.native(root))) throw Error('Installation root changed. Retry uninstall.');
        checkLock();
      };
      checkRoot();
      result.retained=present();
      if (result.retained.length>1) throw Error('Both active and disabled position plugins exist.');
      const [target]=result.retained;
      if (target && !managedMatch(receipt,target)) throw Error('Position plugin identity or contents differ from the receipt.');
      const pending=target?[{dst:target,key,previous:receipt,remove:true}]:[];
      if (!target) delete receipts[key];
      try {
        commitPlan({port:{exe:receipt.exe}},configPath,receipts,pending,logs,{
          check:checkRoot,uninstall:true,validate:final=>{
            if (present().some(p=>final || p!==target)) throw Error('Position plugin changed during cleanup.');
          },
        });
      } catch (e) { result.locked.push(e.path || target || configPath); throw e; }
      if (target) result.removed.push(target);
      result.retained=[];
      result.ok=true;
      result.output=[...logs,target?'[REMOVED] '+target:'[OK] Removed receipt for the absent position plugin.'].join('\n');
      return result;
    });
  } catch (e) {
    try { result.retained=present(); } catch { /* Do not follow a replaced plugins directory. */ }
    result.output=[...logs,...result.removed.map(p=>'[REMOVED] '+p),'[ERROR] '+e.message,
      ...result.retained.map(p=>'[KEEP] '+p)].join('\n');
    return result;
  }
}

async function runUninstall(options = {}) {
  const {configPath=DEFAULT_CONFIG_PATH,repoRoot=REPO_ROOT} = options;
  try {
    return withConfigLock(configPath,()=>{
      const cleanup=cleanupPositionAfterHostLoss(options,configPath);
      if (cleanup) return {...cleanup,env:detectVodkaEnvironment(configPath,repoRoot)};
      return withTargetLock({...options,removing:true},check=>runUninstallLocked(options,check));
    });
  }
  catch(e) { return {ok:false,removed:[],restored:[],locked:[],output:e.message,
    env:detectVodkaEnvironment(configPath,repoRoot)}; }
}
function runUninstallLocked({
  vodkaDir,
  runtimeMode,
  configPath = DEFAULT_CONFIG_PATH,
  repoRoot = REPO_ROOT,
} = {},check) {
  const saved = loadConfig(configPath);
  const effectiveRuntime = runtimeMode || saved.runtimeMode || 'vodka';
  let targetDir = vodkaDir || saved.vodkaDir || saved.larpDir || '';
  if (!targetDir) {
    const autoEnv = detectVodkaEnvironment(configPath, repoRoot);
    if (autoEnv && autoEnv.detected && autoEnv.detected.vodkaDir) {
      targetDir = autoEnv.detected.vodkaDir;
    }
  }

  if (!targetDir || !fs.existsSync(targetDir)) {
    return {
      ok: false,
      removed: [],
      restored: [],
      locked: [],
      output: 'Choose the folder containing the runner core.',
      env: detectVodkaEnvironment(configPath, repoRoot),
    };
  }

  const layout = pluginLayout(effectiveRuntime, targetDir, repoRoot,'',configPath,true);
  try {
    if (layout.nativeLmb) throw Error(LMB_NATIVE_NOTICE);
    if (!layout.port.canInstall) throw Error(layout.port.reason);
    checkMutation(check,layout.port);
    ports.assertClosed(layout.port);
    return uninstallOwned(layout,configPath,repoRoot,check);
  } catch(e) {
    return {ok:false, removed:[], restored:[], locked:[], output:e.message,
      env:detectVodkaEnvironment(configPath, repoRoot)};
  }
}

// Avoid blocking telemetry or allocating the entire game log for a short preview.
async function readDiagnosticTail(file) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const {size} = await handle.stat();
    const length = Math.min(size, 64 * 1024);
    if (!length) return [];
    const buffer = Buffer.alloc(length);
    const {bytesRead} = await handle.read(buffer, 0, length, size - length);
    const lines = buffer.toString('utf8', 0, bytesRead).trimEnd().split(/\r?\n/);
    if (size > length) lines.shift();
    return lines.slice(-25);
  } finally {
    await handle.close();
  }
}

async function runDiagnose({
  vodkaDir,
  gameDir,
  runtimeMode,
  saveDir,
  configPath = DEFAULT_CONFIG_PATH,
  repoRoot = REPO_ROOT,
}) {
  const saved = loadConfig(configPath);
  const effectiveRuntime = runtimeMode || saved.runtimeMode || 'vodka';

  const nativeRoot = nativeLmbRoot(vodkaDir || saved.vodkaDir || '');
  if (nativeRoot) return {ok:false, exitCode:1, output:LMB_NATIVE_NOTICE + '\n' + nativeRoot};
  const baseDir = vodkaDir || saved.vodkaDir || '';
  const layout = pluginLayout(effectiveRuntime,baseDir,repoRoot,saveDir,configPath);
  if (!layout.port?.canInstall) return {ok:false,exitCode:1,output:layout.nativeLmb?LMB_NATIVE_NOTICE:
    layout.port?.reason || 'Select a runner directory.'};
  if (layout.position) {
    const installed=isFile(layout.plugin)&&fileSha256(layout.plugin)===ports.rules.position.sha256;
    return {ok:installed,exitCode:installed?0:1,output:[layout.port.exe,layout.port.loader+' / Companion / position only',
      (installed?'[OK] ':layout.paused?'[PAUSED] ':'[MISSING] ')+layout.plugin].join('\n')};
  }
  if (layout.port.exe!=='vodka.exe') {
    const effectiveSaveDir = saveDir ?? (baseDir===saved.vodkaDir ? saved.saveDir : '');
    const binDir = layout.base;
    const isRunner = Boolean(layout.runner);
    const title = layout.port.name;
    const lines = [`=== ${title} Diagnostics ===`, `Loader: ${layout.port.loader}; ${layout.port.layout}`];
    let failed = false;
    const mark = (ok, label, detail, required=true) => {
      if (!ok && required) failed=true;
      lines.push(`[${ok ? 'OK' : required ? 'MISSING' : 'OPTIONAL'}] ${label}: ${detail}`);
    };

    mark(isDir(binDir), `${title} folder`, binDir || '(not set)');
    if (binDir && layout.shvi) {
      const exe=layout.port.exePath;
      mark(isFile(exe),layout.port.exe,exe);
      const natives = path.join(layout.shvi, 'natives', '1794606036.json');
      const plugin = layout.plugin;
      const logFile = path.join(layout.shvi, 'shvi.log');
      if (isRunner) {
        mark(layout.own || layout.viaVise, layout.viaVise ? 'VISE proxy' : 'xinput1_4.dll (proxy)', layout.proxy);
        if (layout.conflict) lines.push('[WARN] Unknown or incomplete proxy installation.');
      }
      if (layout.paused) lines.push('[INFO] Tracker ASI paused.');
      if (layout.gtm) lines.push('[INFO] GrandTheftMenu (GTM) detected — SHVI DXGI/input hooks disabled via shvi\\overlay.off + shvi\\input.off');
      if (layout.mfg) lines.push('[INFO] RTX40MFG / MFGUnlocker detected — SHVI DXGI/input hooks disabled via shvi\\overlay.off + shvi\\input.off');
      mark(!layout.bridgeConflict && isFile(layout.core), 'ScriptHookVI.dll', layout.core);
      const hosted=layout.port.profile!=='legacy';
      mark(isFile(natives) && (!hosted || !filesDiffer(path.join(repoRoot,'runtime/scripthook-vi/mods-folder/extras/native_table_full.json'),natives)), 'Natives 1794606036.json', natives);
      if (layout.customPlugins) mark(false,'VISE plugins_dir','Unsupported custom directory');
      if (!layout.paused) mark(isFile(plugin) && (!hosted || !filesDiffer(path.join(repoRoot,'plugin/build/auto_tracker.asi'),plugin)), 'auto_tracker.asi', plugin);
      if (hosted) lines.push('[INFO] Hosted setup only. Live position and tracking unverified.');
      mark(isDir(effectiveSaveDir), 'Save folder (7952987A)', effectiveSaveDir || '(not set)',false);
      if (!effectiveSaveDir && layout.port.saveRoot) lines.push('Save candidate (unselected): '+layout.port.saveRoot);
      if (fs.existsSync(logFile)) {
        try {
          const logLines = await readDiagnosticTail(logFile);
          lines.push('', `--- Last ${logLines.length} lines of shvi.log ---`, ...logLines);
        } catch {
          lines.push('[WARN] Unable to read shvi.log.');
        }
      } else {
        lines.push('', `shvi.log not found yet (${logFile}). Launch the game once via ${title}.`);
      }
    }
    if (gameDir) {
      lines.push(`Game folder: ${gameDir} (${fs.existsSync(gameDir) ? 'exists' : 'missing'})`);
    }
    return { ok: !failed, exitCode: failed ? 1 : 0, output: lines.join('\n') };
  }

  const scriptPath = path.join(REPO_ROOT, 'scripts', 'diagnose.ps1');
  const args = [];
  args.push('-VodkaDir', baseDir);
  if (gameDir) args.push('-GameDir', gameDir);
  return runPowerShellFile(scriptPath, args);
}

let activeBrowseChild = null;

function inspectDirBadges(dirPath) {
  const badges = [];
  try {
    for (const host of ports.rules.hosts) if (isFile(path.join(dirPath,host.exe))) badges.push('Game runner');
    if (fs.existsSync(path.join(dirPath, 'larp.exe')) || fs.existsSync(path.join(dirPath, 'bin', 'larp.exe'))) badges.push('Game runner');
    if (['victory.exe', 'suspect.exe'].some((f) => fs.existsSync(path.join(dirPath, f)) || fs.existsSync(path.join(dirPath, 'bin', f)))) badges.push('Game runner');
    if (fs.existsSync(path.join(dirPath, 'game_scarlett_master.exe'))) badges.push('Game');
    if (fs.existsSync(path.join(dirPath, '7952987A')) || /[\\/]7952987A$/i.test(dirPath)) badges.push('Saves');
  } catch {
    // ignore permission errors
  }
  return badges;
}

function listDirectories(rawDir = '') {
  const drives = [];
  if (process.platform === 'win32') {
    for (let code = 67; code <= 90; code += 1) {
      const root = `${String.fromCharCode(code)}:\\`;
      try {
        if (fs.existsSync(root)) drives.push(root);
      } catch {
        // ignore inaccessible drive
      }
    }
  } else {
    drives.push('/');
  }

  const shortcutCandidates = [
    { label: 'User Home', path: os.homedir() },
    process.env.LOCALAPPDATA ? { label: 'Local game data', path: path.join(process.env.LOCALAPPDATA, 'larp', 'data') } : null,
    process.env.LOCALAPPDATA ? { label: 'Alternate game data', path: path.join(process.env.LOCALAPPDATA, 'victory', 'data') } : null,
    { label: 'C:\\Games', path: 'C:\\Games' },
    { label: 'D:\\Games', path: 'D:\\Games' },
    { label: 'F:\\Games', path: 'F:\\Games' },
  ].filter(Boolean);

  const shortcuts = [];
  for (const sc of shortcutCandidates) {
    try {
      if (sc.path && fs.existsSync(sc.path) && fs.statSync(sc.path).isDirectory()) {
        shortcuts.push(sc);
      }
    } catch {
      // ignore
    }
  }

  let currentDir = String(rawDir || '').trim().replace(/^"(.*)"$/, '$1');
  if (currentDir && !fs.existsSync(currentDir)) {
    let probe = path.dirname(currentDir);
    while (probe && probe !== path.dirname(probe) && !fs.existsSync(probe)) {
      probe = path.dirname(probe);
    }
    currentDir = probe && fs.existsSync(probe) ? probe : '';
  }
  if (currentDir) {
    try {
      const st = fs.statSync(currentDir);
      if (!st.isDirectory()) currentDir = path.dirname(currentDir);
    } catch {
      currentDir = '';
    }
  }

  if (!currentDir) {
    currentDir = drives[0] || os.homedir() || REPO_ROOT;
  }
  currentDir = path.resolve(currentDir);
  const parsedRoot = path.parse(currentDir).root;
  const parentDir = currentDir === parsedRoot ? '' : path.dirname(currentDir);

  const dirs = [];
  let readError = '';
  try {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      if (ent.name === '$Recycle.Bin' || ent.name === 'System Volume Information') continue;
      const fullPath = path.join(currentDir, ent.name);
      dirs.push({
        name: ent.name,
        path: fullPath,
        badges: inspectDirBadges(fullPath),
      });
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  } catch (err) {
    readError = err.message;
  }

  return {
    ok: true,
    currentDir,
    parentDir,
    drives,
    shortcuts,
    currentBadges: inspectDirBadges(currentDir),
    dirs,
    error: readError || undefined,
  };
}

function browseFolderDialog(title = 'Select runner folder', initialPath = '') {
  return new Promise((resolve) => {
    if (activeBrowseChild) {
      try {
        activeBrowseChild.kill();
      } catch {
        // ignore
      }
      activeBrowseChild = null;
    }

    const psCode = `
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = $env:LG_DLG_TITLE
$dlg.ValidateNames = $false
$dlg.CheckFileExists = $false
$dlg.CheckPathExists = $true
$dlg.FileName = 'Select Folder'
$dlg.Filter = 'Folders|*.this_extension_does_not_exist'
if ($env:LG_DLG_INIT -and (Test-Path -LiteralPath $env:LG_DLG_INIT)) { $dlg.InitialDirectory = $env:LG_DLG_INIT }
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $true
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$owner.Width = 1
$owner.Height = 1
$owner.Opacity = 0
$owner.Show()
$owner.Activate()
$res = $dlg.ShowDialog($owner)
$owner.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.FileName) {
  Write-Output (Split-Path -Parent $dlg.FileName)
}
`;
    const child = execFile(
      'powershell.exe',
      ['-NoProfile', '-STA', '-Command', psCode],
      {
        timeout: 60000,
        windowsHide: true,
        env: {
          ...process.env,
          LG_DLG_TITLE: String(title || 'Select folder'),
          LG_DLG_INIT: String(initialPath || ''),
        },
      },
      (err, stdout) => {
        if (activeBrowseChild === child) activeBrowseChild = null;
        const picked = (stdout || '').trim();
        resolve({
          ok: !err && Boolean(picked),
          cancelled: !picked,
          path: picked,
        });
      }
    );
    activeBrowseChild = child;
  });
}

function parseViceTraceContent(logText) {
  return new Promise((resolve) => {
    const tmpFile = path.join(os.tmpdir(), `vicetrace_${Date.now()}.log`);
    try {
      fs.writeFileSync(tmpFile, String(logText || ''), 'utf8');
    } catch (err) {
      resolve({ ok: false, exitCode: 1, output: `Failed to write temp log: ${err.message}` });
      return;
    }

    const scriptPath = path.join(REPO_ROOT, 'plugin', 'tools', 'parse_vicetrace.py');
    const iniPath = path.join(REPO_ROOT, 'plugin', 'cpp', 'pickup_natives.ini');
    const jsonPath = path.join(REPO_ROOT, 'plugin', 'cpp', 'pickup_natives.json');

    execFile(
      'python',
      [scriptPath, tmpFile, '--update-ini', iniPath, '--update-json', jsonPath],
      { cwd: REPO_ROOT, timeout: 30000, windowsHide: true },
      (err, stdout, stderr) => {
        try {
          fs.unlinkSync(tmpFile);
        } catch {
          // ignore
        }
        const output = [stdout, stderr].filter(Boolean).join('\n').trim();
        resolve({
          ok: !err,
          exitCode: err && typeof err.code === 'number' ? err.code : err ? 1 : 0,
          output,
        });
      }
    );
  });
}

function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      const child = spawn('cmd.exe', ['/c', 'start', '', url], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.unref();
      return true;
    }
    const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
    const child = spawn(opener, [url], { detached: true, stdio: 'ignore' });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

function filesDiffer(srcPath, dstPath) {
  if (!dstPath || !fs.existsSync(dstPath)) return true;
  try {
    const s1 = fs.statSync(srcPath);
    const s2 = fs.statSync(dstPath);
    if (s1.size !== s2.size) return true;
    const h1 = crypto.createHash('sha256').update(fs.readFileSync(srcPath)).digest('hex');
    const h2 = crypto.createHash('sha256').update(fs.readFileSync(dstPath)).digest('hex');
    return h1 !== h2;
  } catch {
    return true;
  }
}

function autoSyncInstalledPlugin(options = {}) {
  const {configPath=DEFAULT_CONFIG_PATH,repoRoot=REPO_ROOT} = options;
  try { return withConfigLock(configPath,()=>withTargetLock({configPath,repoRoot},check=>autoSyncInstalledPluginLocked({configPath,repoRoot},check))); }
  catch(e) { return {ok:false,status:'locked',updatedFiles:[],lockedFiles:[{file:'config',message:e.message}],
    runtimeMode:loadConfig(configPath).runtimeMode,ts:Date.now()}; }
}
function autoSyncInstalledPluginLocked({ configPath, repoRoot },check) {
  const { detected } = detectVodkaEnvironment(configPath, repoRoot);
  if (detected.nativeLmb) return {ok:true, status:'unsupported_runtime', reason:LMB_NATIVE_NOTICE,
    updatedFiles:[], lockedFiles:[], runtimeMode:detected.runtimeMode, ts:Date.now()};
  const failure=error=>({ok:false,status:'error',error,updatedFiles:[],lockedFiles:[],
    runtimeMode:detected.runtimeMode,ts:Date.now()});
  const rtRunner = path.join(repoRoot, 'runtime', 'scripthook-vi', 'runner');
  const rtMods = path.join(repoRoot, 'runtime', 'scripthook-vi', 'mods-folder');
  const shviDllSrc = bundledScriptHook(repoRoot);
  const nativesSrc = firstExisting([
    path.join(rtMods, 'extras', 'native_table_full.json'),
    path.join(rtRunner, 'extras', 'native_table_full.json'),
  ]);
  if (detected.vodkaDir && !detected.pluginPaused) {
    try {
      // Missing bundled loader bytes can themselves cause detection to reject
      // the ABI or proxy. Check the package before reporting an absent install.
      if (detected.port?.profile==='legacy' && detected.port.base) {
        const runner=detected.port.layout==='runner';
        const root=path.join(detected.port.base,runner?(detected.viaVise?'plugins':''):'mods','shvi');
        const target=path.join(root,'plugins','auto_tracker.asi');
        ports.assertPlainPaths([target]);
        if (isFile(target)) {
          requireSource(shviDllSrc);
          requireSource(firstExisting([path.join(rtRunner,'runner/shvi/shvi_crash.exe'),path.join(rtMods,'mods/shvi/shvi_crash.exe')]));
          if (runner && !detected.viaVise) requireSource(path.join(rtRunner,'runner/xinput1_4.dll'));
        }
      }
      if (!detected.port?.canInstall) return failure(detected.port?.reason || 'Runner layout changed.');
    } catch (e) { return failure(e.message); }
  }
  if (!detected.vodkaDir || !detected.asiInstalled) {
    return {
      ok: true,
      status: 'not_installed',
      updatedFiles: [],
      lockedFiles: [],
      runtimeMode: detected.runtimeMode,
      ts: Date.now(),
    };
  }

  const shviRoot = path.dirname(detected.shviLogPath);
  try {
    checkMutation(check,detected.port);
    ports.assertClosed(detected.port);
    if (detected.port.profile!=='legacy') {
      const layout=pluginLayout(detected.runtimeMode,detected.vodkaDir,repoRoot,'',configPath);
      if (!layout.port?.canInstall || layout.paused) throw Error('Runner layout changed.');
      const updatedFiles=updateHosted(layout,{repoRoot,configPath,check});
      return {ok:true,status:updatedFiles.length?'updated':'up_to_date',updatedFiles,lockedFiles:[],
        runtimeMode:detected.runtimeMode,ts:Date.now()};
    }
  } catch(e) {
    return {ok:false,status:'locked',updatedFiles:[],lockedFiles:[{file:'runner',message:e.message}],
      runtimeMode:detected.runtimeMode,ts:Date.now()};
  }

  const pairs = [
    [path.join(repoRoot, 'plugin', 'build', 'auto_tracker.asi'), path.join(shviRoot, 'plugins', 'auto_tracker.asi')],
    [path.join(repoRoot, 'plugin', 'cpp', 'pickup_natives.ini'), path.join(shviRoot, 'plugins', 'pickup_natives.ini')],
    [path.join(repoRoot, 'plugin', 'cpp', 'pickup_natives.json'), path.join(shviRoot, 'plugins', 'pickup_natives.json')],
    [nativesSrc, path.join(shviRoot, 'natives', '1794606036.json')],
  ];

  if (detected.runtimeMode === 'vodka' || (detected.modsDir && !detected.runnerLayout && fs.existsSync(path.join(detected.vodkaDir, 'scripts')))) {
    const installedLuau = path.join(detected.vodkaDir, 'scripts', 'auto_tracker.luau');
    if (fs.existsSync(installedLuau)) {
      pairs.push([path.join(repoRoot, 'plugin', 'vise', 'auto_tracker.luau'), installedLuau]);
    }
  }

  const updatedFiles = [];
  const lockedFiles = [];
  const compatLayout = pluginLayout(detected.runtimeMode, detected.vodkaDir, repoRoot,'',configPath);
  try { for (const [src] of pairs) requireSource(src); }
  catch (e) { return failure(e.message); }
  try {
    if (!compatLayout.port?.canInstall || compatLayout.port.profile!=='legacy' || compatLayout.plugin!==detected.installedAsiPath)
      throw Error('Runner layout changed.');
    for (const [src,dst] of pairs) if (path.basename(dst)!==NATIVE_TABLE_NAME) assertTrackerTarget(dst,src,configPath);
  } catch (e) {
    return {ok:false,status:'locked',updatedFiles:[],lockedFiles:[{file:'tracker',message:e.message}],
      runtimeMode:detected.runtimeMode,ts:Date.now()};
  }
  if (compatLayout.core && isFile(compatLayout.core) && isFile(shviDllSrc) &&
      filesDiffer(shviDllSrc, compatLayout.core) &&
      KNOWN_BUNDLED_SHVI_HASHES.has(fileSha256(compatLayout.core))) {
    pairs.push([shviDllSrc, compatLayout.core]);
  }
  try {
    updatedFiles.push(...legacyPlan(compatLayout,pairs,{configPath,check}));
  } catch (err) {
    lockedFiles.push({file:'tracker',code:err.code || 'ERR',message:err.message});
  }

  let status = 'up_to_date';
  if (lockedFiles.length > 0) status = 'locked';
  else if (updatedFiles.length > 0) status = 'updated';

  return {
    ok: lockedFiles.length === 0,
    status,
    updatedFiles,
    lockedFiles,
    runtimeMode: detected.runtimeMode,
    ts: Date.now(),
  };
}

module.exports = {
  DEFAULT_CONFIG_PATH,
  loadConfig,
  saveConfig,
  resolveLarpBinDir,
  resolveVictoryBinDir,
  validateSetupPaths,
  detectVodkaEnvironment,
  autoSyncInstalledPlugin,
  getLanUrls,
  runDeploy,
  runUninstall,
  setPluginPaused,
  runDiagnose,
  listDirectories,
  browseFolderDialog,
  parseViceTraceContent,
  openBrowser,
};
