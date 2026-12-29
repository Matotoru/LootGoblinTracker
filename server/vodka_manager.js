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
const VALID_RUNTIMES = new Set(['vodka', 'larpcity', 'victory', 'manual']);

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
      const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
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
function fileIdentity(file) {
  const st = fs.lstatSync(file, {bigint:true,throwIfNoEntry:false});
  if (!st?.isFile() || st.nlink !== 1n || !st.ino || !st.birthtimeNs) return '';
  return [st.dev,st.ino,st.birthtimeNs].join(':');
}
function ownedRuntimeFiles(configPath) {
  const receipts = loadConfig(configPath).ownedRuntimeFiles;
  return receipts && typeof receipts === 'object' && !Array.isArray(receipts) ? {...receipts} : {};
}

function saveConfig(patch, configPath = DEFAULT_CONFIG_PATH) {
  const current = loadConfig(configPath);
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
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), {flag:'wx'});
  try { fs.renameSync(tmpPath, configPath); }
  catch (error) {
    fs.rmSync(tmpPath,{force:true});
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
const LMB_NATIVE_NOTICE = 'LMB Native Setup detected. Live tracking with the bundled ScriptHook VI is unverified for the converted game. No files changed. The map and manual tracking remain available.';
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
  return layout.port;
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
  const runner=port.layout==='runner';
  const victoryMods=runtime==='victory' && !runner;
  const base=port.base;
  if (nativeLmbRoot(base)) return {base,nativeLmb:true};
  const proxy = path.join(base, 'xinput1_4.dll');
  const bundled = path.join(repoRoot, 'runtime/scripthook-vi/runner/runner/xinput1_4.dll');
  const present = fs.existsSync(proxy);
  const own = runner && present && !filesDiffer(bundled, proxy);
  const viseCore = isFile(path.join(base, 'vise_core.dll'));
  const vise = viseCore && present && containsMarker(proxy, 'vise_core_bootstrap');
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
    const receipts=ownedRuntimeFiles(configPath);
    const tracker=receipts[receiptKey(plugin)];
    if (tracker?.exe && tracker.exe!==port.exe) throw Error('Runner changed since installation.');
    if (!removing && runtime==='manual' && (filesDiffer(bundledScriptHook(repoRoot),core) ||
        filesDiffer(path.join(repoRoot,'runtime/scripthook-vi/mods-folder/extras/native_table_full.json'),table)))
      throw Error('Manual: matching bundled ScriptHook VI and native table required.');
    if (!(removing && port.profile!=='legacy') && !viaVise && fs.existsSync(core) && filesDiffer(bundledScriptHook(repoRoot),core) &&
        !KNOWN_BUNDLED_SHVI_HASHES.has(fileSha256(core)) && !managedMatch(receipts[receiptKey(core)],core))
      throw Error('Unknown ScriptHook VI ABI. No files changed.');
    if (!runner && fs.existsSync(path.join(root,'auto_tracker.asi'))) throw Error('Move the legacy root auto_tracker.asi out of mods first.');
  } catch(e) {return {port:{...port,reason:e.message,canInstall:false}};}
  const ini = path.join(base,'vise.ini');
  const customPlugins = viaVise && isFile(ini) && fs.readFileSync(ini,'utf8').split(/\r?\n/)
    .some(line => /^\s*plugins_dir\s*=/i.test(line) && !/^\s*plugins_dir\s*=\s*"?plugins"?\s*([;#].*)?$/i.test(line));
  const dxgi = path.join(base,'dxgi.dll');
  const menyoo = isFile(dxgi) && (['Menyoo.log','Menyoo.ini','MenyooDX12.log','MenyooDX12.ini']
    .some(name => isFile(path.join(base,name))) || containsMarker(dxgi,'menyoo'));
  const gtmDirs = [base, path.join(base, 'mods'), path.join(base, 'plugins'), path.join(shvi, 'plugins')];
  const gtm = gtmDirs.some((d) => isFile(path.join(d, 'GTM_Host.dll')) || isFile(path.join(d, 'GTM_PC.asi')));
  const mfg = fs.existsSync(path.join(base, 'mfg')) ||
    ['RTX40MFG-UI.ini', 'MFGUnlocker.dll', 'MFGUnlocker64.dll'].some((f) => isFile(path.join(base, f)));
  if (viaVise) port.loader='vise-bridge';
  return {port,base,proxy,own,viaVise,runner,victoryMods,shvi,core,plugin,menyoo,gtm,mfg,vise,bridgeConflict,
    conflict: runner && !viaVise && !own && (present || viseCore),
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
    if (!fs.existsSync(pluginsDir)) return false;
    return fs.readdirSync(pluginsDir).some((name) => {
      const lower = name.toLowerCase();
      if (lower === 'auto_tracker.asi' || lower === 'auto_tracker.asi.disabled') return false;
      return lower.endsWith('.asi') || (protectInactive && lower.endsWith('.asi.disabled'));
    });
  } catch {
    return protectInactive; // An unreadable plugin directory is not evidence that the loader is unused.
  }
}

const SHVI_FLAGS = ['overlay.off', 'input.off', 'minimal_hooks.on', 'crash_report.off', 'map_pick.on'];

function ensureShviCompatFlags(layout, { dryRun = false, logs = [] } = {}) {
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
    if (flagSet.has(name) || !isLootGoblinCompatFlag(file)) continue;
    if (!dryRun) fs.unlinkSync(file);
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
    fs.mkdirSync(layout.shvi, { recursive: true });
    fs.writeFileSync(target, SHVI_COMPAT_FLAG_MARKER, 'utf8');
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

function setPluginPaused(configPath, paused, repoRoot=REPO_ROOT) {
  const {detected:d} = detectVodkaEnvironment(configPath,repoRoot);
  if (d.nativeLmb) throw new Error(LMB_NATIVE_NOTICE);
  if (!d.port?.canInstall || d.proxyConflict || d.bridgeConflict || d.customPlugins) throw Error(d.port?.reason || 'Unsupported loader');
  ports.assertClosed(d.port);
  const active = d.installedAsiPath;
  const off = active+'.disabled';
  const [src,dst] = paused ? [active,off] : [off,active];
  if (!isFile(src) || fs.lstatSync(src).isSymbolicLink() || fs.existsSync(dst)) {
    throw new Error('Unexpected plugin files. Check auto_tracker.asi and .disabled before retrying.');
  }
  if (!managedMatch(ownedRuntimeFiles(configPath)[receiptKey(active)],src))
    throw Error('Missing matching plugin receipt.');
  fs.renameSync(src,dst);
  return detectVodkaEnvironment(configPath,repoRoot);
}

function preserveFile(file, dryRun = false, logs = []) {
  const stat = fs.lstatSync(file,{throwIfNoEntry:false});
  if (!stat) return;
  if (!stat.isFile() || stat.nlink !== 1) throw new Error('Refusing to replace linked or special file: '+file);
  for (let i=0; i<100; i++) {
    const backup = file+'.lootgoblin'+(i ? '.'+i : '')+'.bak';
    const existing = fs.lstatSync(backup,{throwIfNoEntry:false});
    if (existing) {
      if (existing.isFile() && existing.nlink === 1 && !filesDiffer(file,backup)) return backup;
      continue;
    }
    if (!dryRun) fs.copyFileSync(file,backup,fs.constants.COPYFILE_EXCL);
    logs.push('[BACKUP] '+backup);
    return backup;
  }
  throw new Error('Backup limit reached for '+file);
}

function nativeTableReceiptMatches(receipt, file) {
  return receipt?.kind === 'native-table' && Boolean(receipt.identity && receipt.hash &&
    receipt.identity === fileIdentity(file) && receipt.hash === fileSha256(file));
}

// Copy adjacent to the destination and atomically replace it only while our
// observed original still matches. Never remove the original first.
function replaceNativeTable(src, dst, expectedIdentity, expectedHash, sourceHash) {
  const tmp = dst + '.lootgoblin.' + crypto.randomUUID() + '.tmp';
  let staged = false;
  try {
    fs.copyFileSync(src,tmp,fs.constants.COPYFILE_EXCL);
    staged = true;
    if (fileSha256(tmp) !== sourceHash || fileIdentity(dst) !== expectedIdentity ||
        fileSha256(dst) !== expectedHash) {
      throw new Error('Native table changed while preparing replacement: '+dst);
    }
    fs.renameSync(tmp,dst);
  } finally {
    if (staged) {
      try { fs.unlinkSync(tmp); } catch { /* renamed or no longer accessible */ }
    }
  }
}

function deployNativeTable(src, dst, {configPath, layout, dryRun = false, logs = []}) {
  if (!src || !fileSha256(src)) throw new Error('Missing native table source: '+src);
  if (!filesDiffer(src,dst)) return false;
  const exists = Boolean(fs.lstatSync(dst,{throwIfNoEntry:false}));
  if (exists && hasThirdPartyShviPlugins(layout,{protectInactive:true})) {
    logs.push('[KEEP] Existing native table used by other ScriptHook plugins: '+dst);
    return false;
  }
  const key = receiptKey(dst);
  const receipts = ownedRuntimeFiles(configPath);
  const previous = receipts[key];
  let original = {backup:'',backupHash:''};
  if (exists) {
    const identity = fileIdentity(dst);
    const hash = fileSha256(dst);
    const backup = preserveFile(dst,dryRun,logs);
    if (!identity || !hash || !backup) throw new Error('Cannot safely back up native table: '+dst);
    if (dryRun) {
      logs.push('[DRY-RUN] Replace native table: '+dst);
      return false;
    }
    if (!fileIdentity(backup) || fileSha256(backup) !== hash) {
      throw new Error('Could not verify native table backup: '+backup);
    }
    original = nativeTableReceiptMatches(previous,dst)
      ? {backup:previous.backup,backupHash:previous.backupHash}
      : {backup:path.basename(backup),backupHash:hash};
    replaceNativeTable(src,dst,identity,hash,fileSha256(src));
  } else {
    if (dryRun) {
      logs.push('[DRY-RUN] Install native table: '+dst);
      return false;
    }
    fs.mkdirSync(path.dirname(dst),{recursive:true});
    fs.copyFileSync(src,dst,fs.constants.COPYFILE_EXCL);
  }
  try {
    const identity = fileIdentity(dst);
    const hash = fileSha256(dst);
    if (!identity || !hash) throw new Error('Missing native table identity');
    receipts[key] = {kind:'native-table',identity,hash,...original};
    saveConfig({[receiptPatch]:receipts},configPath);
  } catch {
    logs.push('[WARN] Could not record native table ownership; uninstall will preserve '+dst);
  }
  logs.push('[OK] Installed '+dst);
  return true;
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
      hostedComplete=isFile(path.join(layout.shvi,'natives',NATIVE_TABLE_NAME));
      port.updateNeeded=preview.some(line=>line.startsWith('[DRY-RUN]'));
    } catch (e) {
      port.canInstall=false;
      port.reason=e.message;
      hostedComplete=false;
    }
  }
  const asiInstalled = !!(hostedComplete && shviDllInstalled && !layout.conflict && !layout.customPlugins &&
    (!layout.runner || layout.own || layout.viaVise) && !layout.paused && isFile(layout.plugin));
  const viseInstalled = Boolean(vodkaDir && fs.existsSync(path.join(vodkaDir, 'scripts', 'auto_tracker.luau')));
  const builtAsiPath = path.join(repoRoot, 'plugin', 'build', 'auto_tracker.asi');
  const builtAsiExists = fs.existsSync(builtAsiPath);
  const installedAsiPath = layout.plugin || '';
  let pluginOutdated = false;
  if (asiInstalled && builtAsiExists && installedAsiPath && fs.existsSync(installedAsiPath)) {
    const bundledCore = bundledScriptHook(repoRoot);
    pluginOutdated = Boolean(port.updateNeeded) || filesDiffer(builtAsiPath, installedAsiPath) ||
      (isFile(bundledCore) && filesDiffer(bundledCore, layout.core) &&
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
function recordTracker(file,configPath,exe) {
  const receipts=ownedRuntimeFiles(configPath);
  receipts[receiptKey(file)]={kind:'tracker',exe,identity:fileIdentity(file),hash:fileSha256(file)};
  saveConfig({[receiptPatch]:receipts},configPath);
}

function managedMatch(receipt,file) {
  return ['hosted','tracker'].includes(receipt?.kind) && receipt.identity && receipt.identity===fileIdentity(file) &&
    receipt.hash && receipt.hash===fileSha256(file);
}

function foreignTracker(layout,receipts) {
  const receipt=receipts[receiptKey(layout.plugin)];
  return [layout.plugin,layout.plugin+'.disabled'].some(p=>fs.existsSync(p) && !managedMatch(receipt,p));
}

function hostedPlan(layout,repoRoot) {
  const {plugin,shvi,core,port}=layout;
  const plugins=path.dirname(plugin);
  const rt=path.join(repoRoot,'runtime/scripthook-vi/mods-folder');
  const plan=[
    [plugin,path.join(repoRoot,'plugin/build/auto_tracker.asi')],
    ...['pickup_natives.ini','pickup_natives.json'].map(n=>[path.join(plugins,n),path.join(repoRoot,'plugin/cpp',n)]),
  ];
  if (port.profile!=='manual') {
    plan.push([core,bundledScriptHook(repoRoot),true],
      [path.join(shvi,'shvi_crash.exe'),firstExisting([path.join(rt,'mods/shvi/shvi_crash.exe'),
        path.join(repoRoot,'runtime/scripthook-vi/runner/runner/shvi/shvi_crash.exe')]),true],
      [path.join(shvi,'natives',NATIVE_TABLE_NAME),path.join(rt,'extras/native_table_full.json'),true]);
    for (const n of SHVI_FLAGS) plan.push([path.join(shvi,n),null,true]);
  }
  return plan;
}

function updateHosted(layout,{repoRoot,configPath,dryRun=false,logs=[]}) {
  const receipts=ownedRuntimeFiles(configPath);
  const shared=hasThirdPartyShviPlugins(layout,{protectInactive:true}) || foreignTracker(layout,receipts);
  const pending=[];
  // A copied, byte-identical published LGT plugin can be upgraded without a
  // receipt from the original directory. Never adopt its shared runtime files.
  const copiedReceipt=receipts[receiptKey(layout.plugin)];
  const copiedHash=layout.port.exe==='vodka-continued.exe' && !copiedReceipt
    ? fileSha256(layout.plugin) : '';
  const copiedIdentity=legacyAsiHashes.has(copiedHash) ? fileIdentity(layout.plugin) : '';
  const migrated=copiedIdentity ? {kind:'tracker',exe:layout.port.exe,identity:copiedIdentity,hash:copiedHash} : null;
  const knownTracker=layout.port.exe==='vodka-continued.exe' && (migrated || managedMatch(copiedReceipt,layout.plugin));
  for (const [dst,src,runtime] of hostedPlan(layout,repoRoot)) {
    ports.assertPlainPaths([dst]);
    const key=receiptKey(dst), previous=receipts[key] || (dst===layout.plugin ? migrated : null);
    const exists=fs.existsSync(dst);
    if (!src && (exists || shared || (path.basename(dst)==='map_pick.on' && isFile(path.join(layout.shvi,'map_pick.off'))))) continue;
    if (src && !isFile(src)) throw Error('Missing source: '+src);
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
  if (dryRun || !pending.length) return [];
  const undo=[];
  try {
    for (const {dst,key,bytes,previous} of pending) {
      ports.assertPlainPaths([dst]);
      fs.mkdirSync(path.dirname(dst),{recursive:true});
      const hash=crypto.createHash('sha256').update(bytes).digest('hex');
      let bak,backupIdentity;
      if (previous) {
        bak=preserveFile(dst,false,logs);
        backupIdentity=fileIdentity(bak);
        if (!backupIdentity || !managedMatch(previous,dst) || fileSha256(bak)!==previous.hash) throw Error('Changed during upgrade: '+dst);
        fs.writeFileSync(dst,bytes);
      } else {
        fs.writeFileSync(dst,bytes,{flag:'wx'});
      }
      const stamp={kind:'hosted',exe:layout.port.exe,identity:previous?.identity || fileIdentity(dst),hash};
      receipts[key]=stamp;
      undo.push(()=>{
        ports.assertPlainPaths([dst,bak]);
        if (!managedMatch(stamp,dst) || (bak && (fileIdentity(bak)!==backupIdentity || fileSha256(bak)!==previous.hash)))
          throw Error('Changed; preserved '+dst);
        if (bak) fs.writeFileSync(dst,fs.readFileSync(bak));
        else fs.unlinkSync(dst);
      });
      if (!managedMatch(stamp,dst)) throw Error('Cannot verify installed file: '+dst);
      logs.push('[OK] Installed '+dst);
    }
    saveConfig({[receiptPatch]:receipts},configPath);
    return pending.map(p=>path.basename(p.dst));
  } catch(e) {
    for (const rollback of undo.reverse()) {
      try { rollback(); } catch(err) { logs.push('[WARN] Rollback: '+err.message); }
    }
    throw e;
  }
}

function uninstallHosted(layout,configPath,repoRoot) {
  const receipts=ownedRuntimeFiles(configPath),removed=[],locked=[],logs=[];
  const shared=hasThirdPartyShviPlugins(layout,{protectInactive:true}) || foreignTracker(layout,receipts);
  for (const [target,,runtime] of hostedPlan(layout,repoRoot)) {
    const key=receiptKey(target);
    const dst=layout.paused && target===layout.plugin ? target+'.disabled':target;
    try {
      ports.assertPlainPaths([dst]);
      if (!fs.existsSync(dst)) continue;
      if ((runtime && (shared || locked.length)) || receipts[key]?.exe!==layout.port.exe || !managedMatch(receipts[key],dst)) {
        logs.push('[KEEP] Shared or unowned: '+dst);
        continue;
      }
      fs.unlinkSync(dst);
      delete receipts[key];
      removed.push(dst);
      logs.push('[REMOVED] '+dst);
    } catch (e) { locked.push(dst); logs.push('[LOCKED] '+e.message); }
  }
  if (removed.length) saveConfig({[receiptPatch]:receipts},configPath);
  return {ok:!locked.length,removed,restored:[],locked,output:logs.join('\n'),env:detectVodkaEnvironment(configPath,repoRoot)};
}

async function runDeploy({
  vodkaDir,
  runtimeMode,
  mode = 'all',
  dryRun = false,
  useVise = false,
  configPath = DEFAULT_CONFIG_PATH,
  repoRoot = REPO_ROOT,
}) {
  const effectiveRuntime = runtimeMode || loadConfig(configPath).runtimeMode || 'vodka';

  if (!vodkaDir || !fs.existsSync(vodkaDir)) {
    return {
      ok: false,
      exitCode: 1,
      output:
        effectiveRuntime === 'larpcity'
          ? 'Укажите существующую папку LARPCity (Larp или Larp\\bin с larp.exe) через кнопку Browse…'
          : effectiveRuntime === 'victory'
            ? 'Укажите существующую папку VIctory / Victory Suspect (папка игры или bin\\) через кнопку Browse…'
            : 'Choose the folder containing the runner core.',
      env: detectVodkaEnvironment(configPath,repoRoot),
    };
  }

  const logs = [];
  let selectedExe;
  const copyFileStep = (src, dst) => {
    if (!src || !fs.existsSync(src)) {
      throw new Error('Missing source: '+src);
    }
    const existed = Boolean(fs.lstatSync(dst,{throwIfNoEntry:false}));
    if (existed) {
      if (!filesDiffer(src,dst)) return true;
      preserveFile(dst,dryRun,logs);
      const isUpgradableBundledShvi =
        path.basename(dst).toLowerCase() === 'scripthookvi.dll' &&
        KNOWN_BUNDLED_SHVI_HASHES.has(fileSha256(dst));
      if (/\.(dll|exe)$/i.test(dst) && !isUpgradableBundledShvi) {
        logs.push('[KEEP] Existing runtime: '+dst);
        return true;
      }
      if (isUpgradableBundledShvi && !dryRun) {
        fs.copyFileSync(src, dst);
        logs.push('[OK] Upgraded bundled ScriptHookVI.dll -> '+dst);
        return true;
      }
      if (isUpgradableBundledShvi && dryRun) {
        logs.push(`[DRY-RUN] Upgrade bundled ${path.basename(src)} -> ${dst}`);
        return true;
      }
    }
    if (dryRun) {
      logs.push(`[DRY-RUN] Copy ${path.basename(src)} -> ${dst}`);
      return true;
    }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    const sharedTarget = sharedFileNames.has(path.basename(dst).toLowerCase());
    fs.copyFileSync(src, dst, !existed || /\.(dll|exe)$/i.test(dst) ? fs.constants.COPYFILE_EXCL : 0);
    if (!sharedTarget) recordTracker(dst,configPath,selectedExe);
    // Identical pre-existing files take the early return above and are never claimed.
    if (!existed && sharedTarget) {
      const stamp = fileIdentity(dst);
      if (stamp) {
        try {
          const receipts = ownedRuntimeFiles(configPath);
          receipts[receiptKey(dst)] = stamp;
          saveConfig({[receiptPatch]:receipts}, configPath);
        } catch { logs.push('[WARN] Could not record ownership; uninstall will preserve ' + dst); }
      }
    }
    logs.push(`[OK] Installed ${dst}`);
    return true;
  };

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
    if (!dryRun) ports.assertClosed(layout.port);
    if (layout.paused) throw new Error('Resume the paused plugin before reinstalling.');
    if (layout.conflict) throw new Error('xinput1_4.dll conflict. Restore the original loader first.');
    if (layout.customPlugins) throw new Error('VISE requires the default plugins directory.');
    if (layout.port.profile!=='legacy') {
      if (useVise || !['asi','all'].includes(mode)) throw Error('Only ScriptHook VI is supported on this host.');
      logs.push(`${layout.port.name}: ${layout.port.exe} (${layout.port.loader})`);
      updateHosted(layout,{repoRoot,configPath,dryRun,logs});
      return {ok:true,exitCode:0,output:logs.join('\n'),env:detectVodkaEnvironment(configPath,repoRoot)};
    }
    selectedExe=layout.port.exe;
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
        preserveFile(layout.proxy,dryRun,logs);
      } else {
        if (useVise) throw new Error('VISE proxy not detected.');
        if (fs.existsSync(path.join(layout.base,'plugins','LootGoblinScriptHookVI.asi'))) {
          throw new Error('Restore the VISE proxy or remove the previous VISE bridge first.');
        }
        copyFileStep(xinputSrc, layout.proxy);
      }
      copyFileStep(shviDllSrc, layout.core);
      copyFileStep(crashExeSrc, path.join(shviRoot, 'shvi_crash.exe'));
      deployNativeTable(nativesSrc,path.join(nativesDir,NATIVE_TABLE_NAME),{configPath,layout,dryRun,logs});
      copyFileStep(path.join(repoRoot, 'plugin', 'build', 'auto_tracker.asi'), path.join(pluginsDir, 'auto_tracker.asi'));
      copyFileStep(path.join(repoRoot, 'plugin', 'cpp', 'pickup_natives.ini'), path.join(pluginsDir, 'pickup_natives.ini'));
      copyFileStep(path.join(repoRoot, 'plugin', 'cpp', 'pickup_natives.json'), path.join(pluginsDir, 'pickup_natives.json'));
      ensureShviCompatFlags(layout, { dryRun, logs });

      logs.push('');
      logs.push(layout.viaVise ? 'Experimental VISE mode. Check '+path.join(shviRoot,'shvi.log')+' for (mods-folder start).' :
        effectiveRuntime === 'victory'
          ? `Готово! Запустите игру через VIctory / Victory Suspect. Лог появится в ${path.join(shviRoot, 'shvi.log')} (строка "(runner start)").`
          : `Готово! Запустите игру через series-x.cmd / series-s.cmd (LARPCity). Лог появится в ${path.join(shviRoot, 'shvi.log')} (строка "(runner start)").`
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
      deployNativeTable(nativesSrc,path.join(nativesDir,NATIVE_TABLE_NAME),{configPath,layout,dryRun,logs});

      // 3. Install auto_tracker.asi + pickup native configs into mods\shvi\plugins\
      copyFileStep(path.join(repoRoot, 'plugin', 'build', 'auto_tracker.asi'), path.join(pluginsDir, 'auto_tracker.asi'));
      copyFileStep(path.join(repoRoot, 'plugin', 'cpp', 'pickup_natives.ini'), path.join(pluginsDir, 'pickup_natives.ini'));
      copyFileStep(path.join(repoRoot, 'plugin', 'cpp', 'pickup_natives.json'), path.join(pluginsDir, 'pickup_natives.json'));
      ensureShviCompatFlags(layout, { dryRun, logs });
    }

    // 4. Install VISE Luau script
    if (mode === 'all' || mode === 'vise') {
      copyFileStep(path.join(repoRoot, 'plugin', 'vise', 'auto_tracker.luau'), path.join(scriptsDir, 'auto_tracker.luau'));
    }

    if (process.env.LARP_NO_MODS === '1') {
      logs.push('[WARN] LARP_NO_MODS=1 is set! Mods will not load until you unset it.');
    }

    logs.push('');
    logs.push(`${layout.port.name}: mods\\shvi\\shvi.log`);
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

async function runUninstall({
  vodkaDir,
  runtimeMode,
  configPath = DEFAULT_CONFIG_PATH,
  repoRoot = REPO_ROOT,
} = {}) {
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
      output:
        effectiveRuntime === 'larpcity'
          ? 'Укажите существующую папку LARPCity (Larp или Larp\\bin) или убедитесь, что пути сохранены.'
          : effectiveRuntime === 'victory'
            ? 'Укажите существующую папку VIctory / Victory Suspect или убедитесь, что пути сохранены.'
            : 'Choose the folder containing the runner core.',
      env: detectVodkaEnvironment(configPath, repoRoot),
    };
  }

  const layout = pluginLayout(effectiveRuntime, targetDir, repoRoot,'',configPath,true);
  try {
    if (layout.nativeLmb) throw Error(LMB_NATIVE_NOTICE);
    if (!layout.port.canInstall) throw Error(layout.port.reason);
    ports.assertClosed(layout.port);
    if (layout.port.profile!=='legacy') return uninstallHosted(layout,configPath,repoRoot);
  } catch(e) {
    return {ok:false, removed:[], restored:[], locked:[], output:e.message,
      env:detectVodkaEnvironment(configPath, repoRoot)};
  }
  const rtRunner = path.join(repoRoot, 'runtime', 'scripthook-vi', 'runner');
  const rtMods = path.join(repoRoot, 'runtime', 'scripthook-vi', 'mods-folder');
  const shviDllSrc = bundledScriptHook(repoRoot);
  const crashExeSrc = firstExisting([
    path.join(rtRunner, 'runner', 'shvi', 'shvi_crash.exe'),
    path.join(rtMods, 'mods', 'shvi', 'shvi_crash.exe'),
  ]);
  const xinputSrc = path.join(rtRunner, 'runner', 'xinput1_4.dll');
  const nativesSrc = firstExisting([
    path.join(rtMods, 'extras', 'native_table_full.json'),
    path.join(rtRunner, 'extras', 'native_table_full.json'),
  ]);

  const removed = [];
  const restored = [];
  const locked = [];
  const logs = [];

  const listBackups = (targetFile) => {
    const out = [];
    for (let i = 99; i >= 0; --i) {
      const bak = `${targetFile}.lootgoblin${i ? `.${i}` : ''}.bak`;
      if (isFile(bak)) out.push(bak);
    }
    return out;
  };

  const removeOwnedFile = (targetFile, bundledRef = null, { alwaysOwned = false, knownHashes = null } = {}) => {
    if (!targetFile) return;
    const allBackups = listBackups(targetFile);
    const exists = fs.existsSync(targetFile);
    if (!exists && allBackups.length === 0) return;

    if (alwaysOwned) {
      try {
        if (exists) {
          fs.unlinkSync(targetFile);
          removed.push(targetFile);
          logs.push(`[REMOVED] ${targetFile}`);
        }
      } catch (err) {
        locked.push(targetFile);
        logs.push(`[LOCKED] ${targetFile} (${err.code || err.message} — close the game first)`);
      }
      return;
    }

    const bundledHash = bundledRef ? fileSha256(bundledRef) : '';
    const isOwnHash = (h) => Boolean(h && ((bundledHash && h === bundledHash) || (knownHashes && knownHashes.has(h))));

    const selfBackups = [];
    let restoreBak = null;
    for (const bak of allBackups) {
      if (isOwnHash(fileSha256(bak))) {
        selfBackups.push(bak);
      } else if (!restoreBak) {
        restoreBak = bak;
      }
    }

    // A backup is not proof that the currently installed file is still ours.
    if (exists && bundledRef && !isOwnHash(fileSha256(targetFile))) {
      logs.push(`[KEEP] ${targetFile} (modified or owned by another mod)`);
      return;
    }

    try {
      if (exists) {
        fs.unlinkSync(targetFile);
        removed.push(targetFile);
        logs.push(`[REMOVED] ${targetFile}`);
      }
      for (const bak of selfBackups) {
        fs.unlinkSync(bak);
        removed.push(bak);
        logs.push(`[REMOVED] ${bak}`);
      }
      if (restoreBak) {
        fs.copyFileSync(restoreBak, targetFile);
        fs.unlinkSync(restoreBak);
        restored.push(targetFile);
        logs.push(`[RESTORED] ${targetFile} from ${path.basename(restoreBak)}`);
      }
    } catch (err) {
      locked.push(targetFile);
      logs.push(`[LOCKED] ${targetFile} (${err.code || err.message} — close the game first)`);
    }
  };

  const shviRoot = layout.shvi;
  const pluginsDir = shviRoot ? path.join(shviRoot, 'plugins') : '';
  const nativesDir = shviRoot ? path.join(shviRoot, 'natives') : '';

  // The byte-identical shared hook is not proof of exclusive use.
  const receipts = ownedRuntimeFiles(configPath);
  const shared = hasThirdPartyShviPlugins(layout, {protectInactive:true}) || foreignTracker(layout,receipts);
  const relatedReceipts = new Set();
  function removeSharedFile(file, ref, options) {
    if (!file) return;
    const key = receiptKey(file);
    relatedReceipts.add(key);
    const receipt = receipts[key];
    if (receipt?.kind === 'native-table') {
      // Keep restoration evidence while other mods need this table or the
      // current file/backup is uncertain; a later explicit uninstall may retry.
      relatedReceipts.delete(key);
      if (shared || !nativeTableReceiptMatches(receipt,file)) {
        logs.push('[KEEP] Shared or modified tracked native table: '+file);
        return;
      }
      if (!receipt.backup) {
        // It was created by this tracker, so there is no prior file to restore.
        // A backup made during a sync may contain an older tracker payload.
        try {
          fs.unlinkSync(file);
          removed.push(file);
          relatedReceipts.add(key);
          logs.push('[REMOVED] '+file);
        } catch (err) {
          locked.push(file);
          logs.push('[LOCKED] '+file+' ('+(err.code || err.message)+')');
        }
        return;
      }
      if (typeof receipt.backup !== 'string') return;
      const suffix = receipt.backup.slice(path.basename(file).length);
      const backup = path.join(path.dirname(file),receipt.backup);
      if (!receipt.backup.startsWith(path.basename(file)) ||
          !/^\.lootgoblin(?:\.[1-9][0-9]?)?\.bak$/.test(suffix) ||
          !receipt.backupHash || !fileIdentity(backup) || fileSha256(backup)!==receipt.backupHash) {
        logs.push('[KEEP] Native table backup missing or different: '+file);
        return;
      }
      try {
        replaceNativeTable(backup,file,receipt.identity,receipt.hash,receipt.backupHash);
        restored.push(file);
        relatedReceipts.add(key);
        logs.push('[RESTORED] '+file+' from '+receipt.backup+' (backup retained)');
      } catch (err) {
        locked.push(file);
        logs.push('[LOCKED] '+file+' ('+(err.code || err.message)+')');
      }
      return;
    }
    if (shared) return;
    if (!receipt || receipt !== fileIdentity(file)) {
      if (fs.existsSync(file)) logs.push('[KEEP] No matching tracker install receipt: ' + file);
      return;
    }
    removeOwnedFile(file, ref, options);
  }
  // 1. Remove our tracker only; preserve edited pickup configs and recover their backups.
  const ownFiles = [
    layout.plugin,
    layout.plugin ? `${layout.plugin}.disabled` : '',
    pluginsDir ? path.join(pluginsDir, 'pickup_natives.ini') : '',
    pluginsDir ? path.join(pluginsDir, 'pickup_natives.json') : '',
    nativesDir ? path.join(nativesDir, '1794606036.json') : '',
  ];
  if (effectiveRuntime === 'vodka' || layout.victoryMods) {
    ownFiles.push(
      path.join(targetDir, 'scripts', 'auto_tracker.luau')
    );
  }
  for (const f of ownFiles) {
    if (!f) continue;
    const name = path.basename(f);
    if (name === '1794606036.json') {removeSharedFile(f,nativesSrc); continue;}
    if (!fs.existsSync(f)) continue;
    const key=receiptKey(f===layout.plugin+'.disabled'?layout.plugin:f);
    if (receipts[key]?.kind!=='tracker' || !managedMatch(receipts[key],f)) {
      logs.push('[KEEP] Unverified or modified tracker file: '+f);
      continue;
    }
    relatedReceipts.add(key);
    const ref = ['pickup_natives.ini','pickup_natives.json'].includes(name) ? path.join(repoRoot, 'plugin', 'cpp', name) : null;
    removeOwnedFile(f, ref, {alwaysOwned:!ref});
  }
  if (shviRoot) {
    for (const flagName of SHVI_FLAGS) {
      const flagPath = path.join(shviRoot, flagName);
      if (isLootGoblinCompatFlag(flagPath)) {
        removeOwnedFile(flagPath, null, { alwaysOwned: true });
      }
    }
  }

  // 2. Runtime binaries: remove if owned by LootGoblin (current or previously bundled hash),
  // and restore only genuine third-party backups.
  if (shared) {
    logs.push('[KEEP] Shared ScriptHook runtime, native table and loader: other active or disabled plugins were found, or the plugin directory could not be inspected.');
  }
  if (layout.runner) removeSharedFile(layout.proxy, xinputSrc);
  removeSharedFile(layout.core, shviDllSrc, { knownHashes: KNOWN_BUNDLED_SHVI_HASHES });
  removeSharedFile(shviRoot ? path.join(shviRoot, 'shvi_crash.exe') : '', crashExeSrc);

  try {
    if (locked.length === 0) for (const key of relatedReceipts) delete receipts[key];
    saveConfig({ pluginPaused: false, [receiptPatch]:receipts }, configPath);
  } catch {
    // ignore config save failures in read-only tests
  }

  if (removed.length === 0 && restored.length === 0 && locked.length === 0) {
    logs.push('[INFO] No LootGoblin plugin files found in the selected game runtime folder.');
  } else if (locked.length === 0) {
    logs.push('');
    logs.push('LootGoblin plugin cleanly removed from game runtime. You can delete this portable folder anytime.');
  }

  return {
    ok: locked.length === 0,
    removed,
    restored,
    locked,
    output: logs.join('\n'),
    env: detectVodkaEnvironment(configPath, repoRoot),
  };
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
    for (const host of ports.rules.hosts) if (isFile(path.join(dirPath,host.exe))) badges.push(host.name);
    if (fs.existsSync(path.join(dirPath, 'larp.exe')) || fs.existsSync(path.join(dirPath, 'Larp', 'bin', 'larp.exe'))) badges.push('LARPCity');
    if (['victory.exe', 'suspect.exe'].some((f) => fs.existsSync(path.join(dirPath, f)) || fs.existsSync(path.join(dirPath, 'bin', f)))) badges.push('VIctory');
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
    process.env.LOCALAPPDATA ? { label: 'LocalAppData\\larp', path: path.join(process.env.LOCALAPPDATA, 'larp', 'data') } : null,
    process.env.LOCALAPPDATA ? { label: 'LocalAppData\\victory', path: path.join(process.env.LOCALAPPDATA, 'victory', 'data') } : null,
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

function autoSyncInstalledPlugin({ configPath = DEFAULT_CONFIG_PATH, repoRoot = REPO_ROOT } = {}) {
  const { detected } = detectVodkaEnvironment(configPath, repoRoot);
  if (detected.nativeLmb) return {ok:true, status:'unsupported_runtime', reason:LMB_NATIVE_NOTICE,
    updatedFiles:[], lockedFiles:[], runtimeMode:detected.runtimeMode, ts:Date.now()};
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
    ports.assertClosed(detected.port);
    if (detected.port.profile!=='legacy') {
      const layout=pluginLayout(detected.runtimeMode,detected.vodkaDir,repoRoot,'',configPath);
      if (!layout.port?.canInstall || layout.paused) throw Error('Runner layout changed.');
      const updatedFiles=updateHosted(layout,{repoRoot,configPath});
      return {ok:true,status:updatedFiles.length?'updated':'up_to_date',updatedFiles,lockedFiles:[],
        runtimeMode:detected.runtimeMode,ts:Date.now()};
    }
  } catch(e) {
    return {ok:false,status:'locked',updatedFiles:[],lockedFiles:[{file:'runner',message:e.message}],
      runtimeMode:detected.runtimeMode,ts:Date.now()};
  }

  const rtRunner = path.join(repoRoot, 'runtime', 'scripthook-vi', 'runner');
  const rtMods = path.join(repoRoot, 'runtime', 'scripthook-vi', 'mods-folder');
  const nativesSrc = firstExisting([
    path.join(rtMods, 'extras', 'native_table_full.json'),
    path.join(rtRunner, 'extras', 'native_table_full.json'),
  ]);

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
  try {
    if (!compatLayout.port?.canInstall || compatLayout.port.profile!=='legacy' || compatLayout.plugin!==detected.installedAsiPath)
      throw Error('Runner layout changed.');
    for (const [src,dst] of pairs) if (path.basename(dst)!==NATIVE_TABLE_NAME) assertTrackerTarget(dst,src,configPath);
  } catch (e) {
    return {ok:false,status:'locked',updatedFiles:[],lockedFiles:[{file:'tracker',message:e.message}],
      runtimeMode:detected.runtimeMode,ts:Date.now()};
  }
  try {
    const changedFlags = ensureShviCompatFlags(compatLayout);
    updatedFiles.push(...changedFlags);
  } catch (err) {
    lockedFiles.push({
      file: 'compat-flags',
      code: (err && err.code) || 'ERR',
      message: err && err.message ? err.message : String(err),
    });
  }
  const shviDllSrc = bundledScriptHook(repoRoot);
  if (compatLayout.core && isFile(compatLayout.core) && isFile(shviDllSrc) &&
      filesDiffer(shviDllSrc, compatLayout.core) &&
      KNOWN_BUNDLED_SHVI_HASHES.has(fileSha256(compatLayout.core))) {
    pairs.push([shviDllSrc, compatLayout.core]);
  }
  for (const [src, dst] of pairs) {
    if (!src || !fs.existsSync(src)) continue;
    if (!filesDiffer(src, dst)) continue;
    try {
      if (path.basename(dst).toLowerCase() === NATIVE_TABLE_NAME) {
        if (deployNativeTable(src,dst,{configPath,layout:compatLayout})) updatedFiles.push(NATIVE_TABLE_NAME);
        continue;
      }
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      const backup=preserveFile(dst);
      fs.copyFileSync(src, dst,backup?0:fs.constants.COPYFILE_EXCL);
      if (dst!==compatLayout.core) recordTracker(dst,configPath,compatLayout.port.exe);
      updatedFiles.push(path.basename(dst));
    } catch (err) {
      lockedFiles.push({
        file: path.basename(dst),
        code: (err && err.code) || 'ERR',
        message: err && err.message ? err.message : String(err),
      });
    }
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
