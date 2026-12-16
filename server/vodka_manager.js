'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_CONFIG_PATH = path.join(__dirname, 'config.json');

const DEFAULT_CONFIG = {
  runtimeMode: 'vodka', // 'vodka' | 'larpcity'
  vodkaDir: '',
  gameDir: '',
  saveDir: '',
  autoOpenBrowser: true,
  lanAccess: true,
  betaChannel: false,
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
    ...(patch.runtimeMode === 'larpcity' || patch.runtimeMode === 'vodka' ? { runtimeMode: patch.runtimeMode } : {}),
    ...(typeof patch.vodkaDir === 'string' ? { vodkaDir: patch.vodkaDir.trim() } : {}),
    ...(typeof patch.gameDir === 'string' ? { gameDir: patch.gameDir.trim() } : {}),
    ...(typeof patch.saveDir === 'string' ? { saveDir: patch.saveDir.trim(), saveDiscoveryDisabled: !patch.saveDir.trim() } : {}),
    ...(typeof patch.autoOpenBrowser === 'boolean' ? { autoOpenBrowser: patch.autoOpenBrowser } : {}),
    ...(typeof patch.lanAccess === 'boolean' ? { lanAccess: patch.lanAccess } : {}),
    ...(Number.isInteger(patch.dashboardPort) && patch.dashboardPort >= 8080 && patch.dashboardPort <= 8089
      ? { dashboardPort: patch.dashboardPort } : {}),
    ...(typeof patch.betaChannel === 'boolean' ? { betaChannel: patch.betaChannel } : {}),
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

function hasLarpRuntime(root) {
  if (!root) return false;
  const bin = resolveLarpBinDir(root);
  if (!fs.statSync(bin, {throwIfNoEntry:false})?.isDirectory()) return false;
  if (isFile(path.join(bin, 'larp.exe'))) return true;
  const dirs = path.basename(bin).toLowerCase() === 'bin' ? [root, path.dirname(bin)] : [root];
  return dirs.some(dir => ['series-x.cmd','series-s.cmd'].some(file => isFile(path.join(dir,file))));
}

function validateSetupPaths({runtimeMode, vodkaDir, gameDir, saveDir}) {
  const root = String(vodkaDir || '').trim();
  if (runtimeMode === 'larpcity') {
    if (!hasLarpRuntime(root)) throw new Error('larp.exe');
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
  const runner = runtime === 'larpcity';
  const base = runner ? resolveLarpBinDir(dir) : dir;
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
  const bridgeConflict = viaVise && fs.existsSync(core) && filesDiffer(firstExisting([
    path.join(repoRoot,'runtime/scripthook-vi/runner/runner/shvi/ScriptHookVI.dll'),
    path.join(repoRoot,'runtime/scripthook-vi/mods-folder/mods/ScriptHookVI.dll')
  ]),core);
  const plugin = path.join(shvi,'plugins','auto_tracker.asi');
  const ini = path.join(base,'vise.ini');
  const customPlugins = viaVise && isFile(ini) && fs.readFileSync(ini,'utf8').split(/\r?\n/)
    .some(line => /^\s*plugins_dir\s*=/i.test(line) && !/^\s*plugins_dir\s*=\s*"?plugins"?\s*([;#].*)?$/i.test(line));
  const dxgi = path.join(base,'dxgi.dll');
  const menyoo = isFile(dxgi) && (['Menyoo.log','Menyoo.ini','MenyooDX12.log','MenyooDX12.ini']
    .some(name => isFile(path.join(base,name))) || containsMarker(dxgi,'menyoo'));
  return {base,proxy,own,viaVise,shvi,core,plugin,menyoo,vise,bridgeConflict,
    conflict: runner && !viaVise && !own && (present || viseCore),
    customPlugins,paused:fs.existsSync(plugin+'.disabled')};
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

function detectVodkaEnvironment(configPath = DEFAULT_CONFIG_PATH, repoRoot = REPO_ROOT) {
  // Explicit user-chosen paths only (no brittle auto-detection across random drives)
  const saved = loadConfig(configPath);
  const runtimeMode = saved.runtimeMode === 'larpcity' ? 'larpcity' : 'vodka';
  const vodkaDir = saved.vodkaDir || '';
  const gameDir = saved.gameDir || '';
  const saveDir = saved.saveDir || '';

  const vodkaExeExists = Boolean(vodkaDir && fs.existsSync(path.join(vodkaDir, 'vodka.exe')));
  const modsDir = vodkaDir ? path.join(vodkaDir, 'mods') : '';
  const larpBinDir = runtimeMode === 'larpcity' ? resolveLarpBinDir(vodkaDir) : '';
  const larpExeExists = runtimeMode === 'larpcity' && hasLarpRuntime(vodkaDir);
  const layout = pluginLayout(runtimeMode,vodkaDir,repoRoot);
  const proxyDllInstalled = !!layout.own;
  const shviDllInstalled = !!layout.core && !layout.bridgeConflict && isFile(layout.core);
  const asiInstalled = !!(shviDllInstalled && !layout.conflict && !layout.customPlugins &&
    (runtimeMode !== 'larpcity' || layout.own || layout.viaVise) && !layout.paused && isFile(layout.plugin));
  const viseInstalled = Boolean(vodkaDir && fs.existsSync(path.join(vodkaDir, 'scripts', 'auto_tracker.luau')));
  const builtAsiPath = path.join(repoRoot, 'plugin', 'build', 'auto_tracker.asi');
  const builtAsiExists = fs.existsSync(builtAsiPath);
  const installedAsiPath = layout.plugin || '';
  let pluginOutdated = false;
  if (asiInstalled && builtAsiExists && installedAsiPath && fs.existsSync(installedAsiPath)) {
    pluginOutdated = filesDiffer(builtAsiPath, installedAsiPath);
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
      proxyDllInstalled,
      viaVise: !!layout.viaVise,
      viseRuntime: !!layout.vise,
      proxyConflict: !!layout.conflict,
      bridgeConflict: !!layout.bridgeConflict,
      customPlugins: !!layout.customPlugins,
      menyoo: !!layout.menyoo,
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
  const effectiveRuntime =
    runtimeMode === 'larpcity' || runtimeMode === 'vodka'
      ? runtimeMode
      : loadConfig(configPath).runtimeMode || 'vodka';

  if (!vodkaDir || !fs.existsSync(vodkaDir)) {
    return {
      ok: false,
      exitCode: 1,
      output:
        effectiveRuntime === 'larpcity'
          ? 'Укажите существующую папку LARPCity (Larp или Larp\\bin с larp.exe) через кнопку Browse…'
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
      if (/\.(dll|exe)$/i.test(dst)) {
        logs.push('[KEEP] Existing runtime: '+dst);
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
    const shviDllSrc = firstExisting([
      path.join(rtRunner, 'runner', 'shvi', 'ScriptHookVI.dll'),
      path.join(rtMods, 'mods', 'ScriptHookVI.dll'),
    ]);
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
    if (effectiveRuntime === 'larpcity') {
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

      logs.push('');
      logs.push(layout.viaVise ? 'Experimental VISE mode. Check '+path.join(shviRoot,'shvi.log')+' for (mods-folder start).' :
        `Готово! Запустите игру через series-x.cmd / series-s.cmd (LARPCity). Лог появится в ${path.join(shviRoot, 'shvi.log')} (строка "(runner start)").`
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

async function runDiagnose({
  vodkaDir,
  gameDir,
  runtimeMode,
  saveDir,
  configPath = DEFAULT_CONFIG_PATH,
}) {
  const saved = loadConfig(configPath);
  const effectiveRuntime =
    runtimeMode === 'larpcity' || runtimeMode === 'vodka'
      ? runtimeMode
      : saved.runtimeMode || 'vodka';

  if (effectiveRuntime === 'larpcity') {
    const baseDir = vodkaDir || saved.vodkaDir || '';
    const effectiveSaveDir = saveDir || saved.saveDir || '';
    const binDir = resolveLarpBinDir(baseDir);
    const lines = ['=== LARPCity Diagnostics ==='];
    const mark = (ok, label, detail) => lines.push(`[${ok ? 'OK' : 'MISSING'}] ${label}: ${detail}`);

    mark(Boolean(binDir && fs.existsSync(binDir)), 'LARPCity bin folder', binDir || '(not set)');
    if (binDir) {
      const larpExe = path.join(binDir, 'larp.exe');
      const layout = pluginLayout(effectiveRuntime,baseDir,REPO_ROOT);
      const natives = path.join(layout.shvi, 'natives', '1794606036.json');
      const plugin = layout.plugin;
      const logFile = path.join(layout.shvi, 'shvi.log');
      mark(fs.existsSync(larpExe), 'larp.exe', larpExe);
      mark(layout.own || layout.viaVise, layout.viaVise ? 'VISE proxy' : 'xinput1_4.dll (proxy)', layout.proxy);
      if (layout.conflict) lines.push('[WARN] Unknown or incomplete proxy installation.');
      if (layout.paused) lines.push('[INFO] Tracker ASI paused.');
      mark(!layout.bridgeConflict && isFile(layout.core), 'ScriptHookVI.dll', layout.core);
      mark(fs.existsSync(natives), 'Natives 1794606036.json', natives);
      mark(fs.existsSync(plugin), 'auto_tracker.asi', plugin);
      mark(Boolean(effectiveSaveDir && fs.existsSync(effectiveSaveDir)), 'Save folder (7952987A)', effectiveSaveDir || '(not set)');
      if (fs.existsSync(logFile)) {
        const logLines = fs.readFileSync(logFile, 'utf8').trim().split(/\r?\n/);
        lines.push('', `--- Last ${Math.min(25, logLines.length)} lines of shvi.log ---`, ...logLines.slice(-25));
      } else {
        lines.push('', `shvi.log not found yet (${logFile}). Launch the game once via series-x.cmd / series-s.cmd.`);
      }
    }
    if (gameDir) {
      lines.push(`Game folder: ${gameDir} (${fs.existsSync(gameDir) ? 'exists' : 'missing'})`);
    }
    return { ok: true, exitCode: 0, output: lines.join('\n') };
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

  if (detected.runtimeMode === 'vodka') {
    const installedLuau = path.join(detected.vodkaDir, 'scripts', 'auto_tracker.luau');
    if (fs.existsSync(installedLuau)) {
      pairs.push([path.join(repoRoot, 'plugin', 'vise', 'auto_tracker.luau'), installedLuau]);
    }
  }

  const updatedFiles = [];
  const lockedFiles = [];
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
  validateSetupPaths,
  detectVodkaEnvironment,
  autoSyncInstalledPlugin,
  getLanUrls,
  runDeploy,
  setPluginPaused,
  runDiagnose,
  listDirectories,
  browseFolderDialog,
  parseViceTraceContent,
  openBrowser,
};
