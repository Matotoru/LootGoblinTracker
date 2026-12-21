'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_CONFIG_PATH = path.join(__dirname, 'config.json');

const VALID_RUNTIMES = new Set(['vodka', 'larpcity', 'victory']);

const DEFAULT_CONFIG = {
  runtimeMode: 'vodka', // 'vodka' | 'larpcity' | 'victory'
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

function saveConfig(patch, configPath = DEFAULT_CONFIG_PATH) {
  const current = loadConfig(configPath);
  const next = {
    ...current,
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
  const tmpPath = `${configPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmpPath, configPath);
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

function isVictoryModsLayout(baseDir) {
  if (!baseDir) return false;
  if (isDir(path.join(baseDir, 'mods'))) return true;
  const bin = resolveVictoryBinDir(baseDir);
  if (bin !== baseDir && ['victory.exe', 'suspect.exe'].some((exe) => isFile(path.join(bin, exe)))) {
    return false;
  }
  return !isFile(path.join(baseDir, 'xinput1_4.dll')) && !isFile(path.join(baseDir, 'vise_core.dll'));
}

function hasLarpRuntime(root) {
  if (!root) return false;
  const bin = resolveLarpBinDir(root);
  if (!fs.statSync(bin, {throwIfNoEntry:false})?.isDirectory()) return false;
  if (isFile(path.join(bin, 'larp.exe'))) return true;
  const dirs = path.basename(bin).toLowerCase() === 'bin' ? [root, path.dirname(bin)] : [root];
  return dirs.some(dir => ['series-x.cmd','series-s.cmd'].some(file => isFile(path.join(dir,file))));
}

function hasVictoryRuntime(root) {
  if (!root || !isDir(root)) return false;
  const bin = resolveVictoryBinDir(root);
  const dirs = [root, bin].filter(Boolean);
  if (dirs.some((d) => ['victory.exe', 'suspect.exe', 'xinput1_4.dll', 'vise_core.dll'].some((f) => isFile(path.join(d, f))))) {
    return true;
  }
  return isDir(path.join(root, 'mods'));
}

function validateSetupPaths({runtimeMode, vodkaDir, gameDir, saveDir}) {
  const root = String(vodkaDir || '').trim();
  if (runtimeMode === 'larpcity') {
    if (!hasLarpRuntime(root)) throw new Error('larp.exe');
  } else if (runtimeMode === 'victory') {
    if (!hasVictoryRuntime(root)) throw new Error('victory.exe / suspect.exe');
  } else if (runtimeMode !== 'vodka' || !root || !isFile(path.join(root, 'vodka.exe'))) {
    throw new Error('vodka.exe');
  }
  for (const [name, dir] of Object.entries({gameDir, saveDir})) {
    if (dir && dir.trim() && !fs.statSync(dir.trim(), {throwIfNoEntry:false})?.isDirectory()) throw new Error(name);
  }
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

function pluginLayout(runtime, dir, repoRoot) {
  if (!dir) return {};
  const victoryMods = runtime === 'victory' && isVictoryModsLayout(dir);
  const runner = runtime === 'larpcity' || (runtime === 'victory' && !victoryMods);
  const base = runtime === 'larpcity'
    ? resolveLarpBinDir(dir)
    : runtime === 'victory' && runner
      ? resolveVictoryBinDir(dir)
      : dir;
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
  return {base,proxy,own,viaVise,runner,victoryMods,shvi,core,plugin,menyoo,gtm,mfg,vise,bridgeConflict,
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

function hasThirdPartyShviPlugins(layout) {
  if (!layout || !layout.shvi) return false;
  const pluginsDir = path.join(layout.shvi, 'plugins');
  try {
    if (!fs.existsSync(pluginsDir)) return false;
    return fs.readdirSync(pluginsDir).some((name) => {
      const lower = name.toLowerCase();
      return lower.endsWith('.asi') && lower !== 'auto_tracker.asi';
    });
  } catch {
    return false;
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

function setPluginPaused(configPath, paused) {
  const {detected:d} = detectVodkaEnvironment(configPath);
  validateSetupPaths({runtimeMode:d.runtimeMode,vodkaDir:d.vodkaDir});
  const active = d.installedAsiPath;
  const off = active+'.disabled';
  const [src,dst] = paused ? [active,off] : [off,active];
  if (!isFile(src) || fs.lstatSync(src).isSymbolicLink() || fs.existsSync(dst)) {
    throw new Error('Unexpected plugin files. Check auto_tracker.asi and .disabled before retrying.');
  }
  fs.renameSync(src,dst);
  return detectVodkaEnvironment(configPath);
}

function preserveFile(file, dryRun = false, logs = []) {
  const stat = fs.lstatSync(file,{throwIfNoEntry:false});
  if (!stat) return;
  if (!stat.isFile() || stat.nlink !== 1) throw new Error('Refusing to replace linked or special file: '+file);
  for (let i=0; i<100; i++) {
    const backup = file+'.lootgoblin'+(i ? '.'+i : '')+'.bak';
    const existing = fs.lstatSync(backup,{throwIfNoEntry:false});
    if (existing) {
      if (existing.isFile() && !filesDiffer(file,backup)) return;
      continue;
    }
    if (!dryRun) fs.copyFileSync(file,backup,fs.constants.COPYFILE_EXCL);
    logs.push('[BACKUP] '+backup);
    return;
  }
  throw new Error('Backup limit reached for '+file);
}

function detectVodkaEnvironment(configPath = DEFAULT_CONFIG_PATH, repoRoot = REPO_ROOT, selection = null) {
  // Explicit user-chosen paths only (no brittle auto-detection across random drives)
  const saved = selection || loadConfig(configPath);
  const runtimeMode = VALID_RUNTIMES.has(saved.runtimeMode) ? saved.runtimeMode : 'vodka';
  const vodkaDir = saved.vodkaDir || '';
  const gameDir = saved.gameDir || '';
  const saveDir = saved.saveDir || '';

  const vodkaExeExists = Boolean(vodkaDir && fs.existsSync(path.join(vodkaDir, 'vodka.exe')));
  const modsDir = vodkaDir ? path.join(vodkaDir, 'mods') : '';
  const larpBinDir = runtimeMode === 'larpcity'
    ? resolveLarpBinDir(vodkaDir)
    : runtimeMode === 'victory'
      ? resolveVictoryBinDir(vodkaDir)
      : '';
  const larpExeExists = runtimeMode === 'larpcity' && hasLarpRuntime(vodkaDir);
  const victoryExeExists = runtimeMode === 'victory' && hasVictoryRuntime(vodkaDir);
  const layout = pluginLayout(runtimeMode,vodkaDir,repoRoot);
  const proxyDllInstalled = !!layout.own;
  const shviDllInstalled = !!layout.core && !layout.bridgeConflict && isFile(layout.core);
  const asiInstalled = !!(shviDllInstalled && !layout.conflict && !layout.customPlugins &&
    (!layout.runner || layout.own || layout.viaVise) && !layout.paused && isFile(layout.plugin));
  const viseInstalled = Boolean(vodkaDir && fs.existsSync(path.join(vodkaDir, 'scripts', 'auto_tracker.luau')));
  const builtAsiPath = path.join(repoRoot, 'plugin', 'build', 'auto_tracker.asi');
  const builtAsiExists = fs.existsSync(builtAsiPath);
  const installedAsiPath = layout.plugin || '';
  let pluginOutdated = false;
  if (asiInstalled && builtAsiExists && installedAsiPath && fs.existsSync(installedAsiPath)) {
    const bundledCore = bundledScriptHook(repoRoot);
    pluginOutdated = filesDiffer(builtAsiPath, installedAsiPath) ||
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
      vodkaDir,
      larpBinDir,
      gameDir,
      saveDir,
      vodkaExeExists,
      larpExeExists,
      victoryExeExists,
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

async function runDeploy({
  vodkaDir,
  runtimeMode,
  mode = 'all',
  dryRun = false,
  useVise = false,
  configPath = DEFAULT_CONFIG_PATH,
  repoRoot = REPO_ROOT,
}) {
  const effectiveRuntime = VALID_RUNTIMES.has(runtimeMode)
    ? runtimeMode
    : loadConfig(configPath).runtimeMode || 'vodka';

  if (!vodkaDir || !fs.existsSync(vodkaDir)) {
    return {
      ok: false,
      exitCode: 1,
      output:
        effectiveRuntime === 'larpcity'
          ? 'Укажите существующую папку LARPCity (Larp или Larp\\bin с larp.exe) через кнопку Browse…'
          : effectiveRuntime === 'victory'
            ? 'Укажите существующую папку VIctory / Victory Suspect (папка игры или bin\\) через кнопку Browse…'
            : 'Укажите существующую папку VODKA (с vodka.exe) через кнопку Browse…',
      env: detectVodkaEnvironment(configPath),
    };
  }

  const logs = [];
  const copyFileStep = (src, dst) => {
    if (!src || !fs.existsSync(src)) {
      throw new Error('Missing source: '+src);
    }
    if (fs.lstatSync(dst,{throwIfNoEntry:false})) {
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
    fs.copyFileSync(src, dst, /\.(dll|exe)$/i.test(dst) ? fs.constants.COPYFILE_EXCL : 0);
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

    const layout = pluginLayout(effectiveRuntime,vodkaDir,repoRoot);
    if (layout.paused) throw new Error('Resume the paused plugin before reinstalling.');
    if (layout.conflict) throw new Error('xinput1_4.dll conflict. Restore the original loader first.');
    if (layout.customPlugins) throw new Error('VISE requires the default plugins directory.');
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
      copyFileStep(nativesSrc, path.join(nativesDir, '1794606036.json'));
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
        env: detectVodkaEnvironment(configPath),
      };
    }

    const modsRoot = path.join(vodkaDir, 'mods');
    const shviRoot = path.join(modsRoot, 'shvi');
    const nativesDir = path.join(shviRoot, 'natives');
    const pluginsDir = path.join(shviRoot, 'plugins');
    const scriptsDir = path.join(vodkaDir, 'scripts');

    // 1. Clean legacy root mods\auto_tracker.asi so VODKA doesn't double-load it
    const legacyRootAsi = path.join(modsRoot, 'auto_tracker.asi');
    if (fs.existsSync(legacyRootAsi) && !dryRun) {
      try {
        preserveFile(legacyRootAsi,false,logs);
        fs.unlinkSync(legacyRootAsi);
        logs.push(`[OK] Removed legacy root ${legacyRootAsi}`);
      } catch {
        throw new Error(`Could not remove ${legacyRootAsi} (close game / VODKA first)`);
      }
    }

    // 2. Install bundled ScriptHook VI v0.4.0 runtime + full 1.0.2.1 native table
    if (mode === 'all' || mode === 'asi') {
      copyFileStep(shviDllSrc, path.join(modsRoot, 'ScriptHookVI.dll'));
      copyFileStep(crashExeSrc, path.join(shviRoot, 'shvi_crash.exe'));
      copyFileStep(nativesSrc, path.join(nativesDir, '1794606036.json'));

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
    logs.push('Готово! Перезапустите игру через VODKA. Лог загрузки появится в mods\\shvi\\shvi.log.');
    return {
      ok: true,
      exitCode: 0,
      output: logs.join('\n'),
      env: detectVodkaEnvironment(configPath),
    };
  } catch (err) {
    return {
      ok: false,
      exitCode: 1,
      output: `${logs.join('\n')}\n[ERROR] ${err.message}`,
      env: detectVodkaEnvironment(configPath),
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
  const effectiveRuntime = VALID_RUNTIMES.has(runtimeMode)
    ? runtimeMode
    : saved.runtimeMode || 'vodka';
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
            : 'Укажите существующую папку VODKA (с vodka.exe) или убедитесь, что пути сохранены.',
      env: detectVodkaEnvironment(configPath, repoRoot),
    };
  }

  const layout = pluginLayout(effectiveRuntime, targetDir, repoRoot);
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
        for (const bak of allBackups) {
          fs.unlinkSync(bak);
          removed.push(bak);
          logs.push(`[REMOVED] ${bak}`);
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

  // 1. Plugin & config files always owned by LootGoblin Tracker
  const ownFiles = [
    layout.plugin,
    layout.plugin ? `${layout.plugin}.disabled` : '',
    pluginsDir ? path.join(pluginsDir, 'pickup_natives.ini') : '',
    pluginsDir ? path.join(pluginsDir, 'pickup_natives.json') : '',
    nativesDir ? path.join(nativesDir, '1794606036.json') : '',
  ];
  if (effectiveRuntime === 'vodka' || layout.victoryMods) {
    ownFiles.push(
      path.join(targetDir, 'mods', 'auto_tracker.asi'),
      path.join(targetDir, 'scripts', 'auto_tracker.luau')
    );
  }
  for (const f of ownFiles) {
    const isNatives = Boolean(f && f.endsWith('1794606036.json'));
    removeOwnedFile(f, isNatives ? nativesSrc : null, { alwaysOwned: !isNatives });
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
  if (layout.runner) {
    removeOwnedFile(layout.proxy, xinputSrc);
    removeOwnedFile(layout.core, shviDllSrc, { knownHashes: KNOWN_BUNDLED_SHVI_HASHES });
    removeOwnedFile(shviRoot ? path.join(shviRoot, 'shvi_crash.exe') : '', crashExeSrc);
  } else {
    removeOwnedFile(layout.core, shviDllSrc, { knownHashes: KNOWN_BUNDLED_SHVI_HASHES });
    removeOwnedFile(shviRoot ? path.join(shviRoot, 'shvi_crash.exe') : '', crashExeSrc);
  }

  try {
    saveConfig({ pluginPaused: false }, configPath);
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
}) {
  const saved = loadConfig(configPath);
  const effectiveRuntime = VALID_RUNTIMES.has(runtimeMode)
    ? runtimeMode
    : saved.runtimeMode || 'vodka';

  if (effectiveRuntime === 'larpcity' || effectiveRuntime === 'victory') {
    const baseDir = vodkaDir || saved.vodkaDir || '';
    const effectiveSaveDir = saveDir || saved.saveDir || '';
    const layout = pluginLayout(effectiveRuntime, baseDir, REPO_ROOT);
    const binDir = layout.base || (effectiveRuntime === 'larpcity' ? resolveLarpBinDir(baseDir) : resolveVictoryBinDir(baseDir));
    const isRunner = Boolean(layout.runner);
    const title = effectiveRuntime === 'victory' ? 'VIctory / Suspect' : 'LARPCity';
    const lines = [`=== ${title} Diagnostics ===`];
    let failed = false;
    const mark = (ok, label, detail, required=true) => {
      if (!ok && required) failed=true;
      lines.push(`[${ok ? 'OK' : required ? 'MISSING' : 'OPTIONAL'}] ${label}: ${detail}`);
    };

    mark(isDir(binDir), `${title} folder`, binDir || '(not set)');
    if (binDir && layout.shvi) {
      if (effectiveRuntime === 'larpcity') {
        const larpExe = path.join(binDir, 'larp.exe');
        mark(isFile(larpExe), 'larp.exe', larpExe);
      } else {
        const vExe = ['victory.exe', 'suspect.exe'].map((n) => path.join(binDir, n)).find(isFile);
        mark(Boolean(vExe || layout.victoryMods), 'victory.exe / suspect.exe', vExe || (layout.victoryMods ? `${binDir} (mods layout)` : path.join(binDir, 'victory.exe')));
      }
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
      mark(isFile(natives), 'Natives 1794606036.json', natives);
      if (layout.customPlugins) mark(false,'VISE plugins_dir','Unsupported custom directory');
      if (!layout.paused) mark(isFile(plugin), 'auto_tracker.asi', plugin);
      mark(isDir(effectiveSaveDir), 'Save folder (7952987A)', effectiveSaveDir || '(not set)',false);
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
  if (vodkaDir) args.push('-VodkaDir', vodkaDir);
  if (gameDir) args.push('-GameDir', gameDir);
  return runPowerShellFile(scriptPath, args);
}

let activeBrowseChild = null;

function inspectDirBadges(dirPath) {
  const badges = [];
  try {
    if (fs.existsSync(path.join(dirPath, 'vodka.exe'))) badges.push('VODKA');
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

function browseFolderDialog(title = 'Select VODKA folder', initialPath = '') {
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
  const compatLayout = pluginLayout(detected.runtimeMode, detected.vodkaDir, repoRoot);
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
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      preserveFile(dst);
      fs.copyFileSync(src, dst);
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
