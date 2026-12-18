'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  loadConfig,
  saveConfig,
  resolveLarpBinDir,
  validateSetupPaths,
  detectVodkaEnvironment,
  autoSyncInstalledPlugin,
  runDeploy,
  runUninstall,
  runDiagnose,
} = require('../vodka_manager');

test('resolveLarpBinDir detects both root Larp\\ and direct Larp\\bin\\', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-larp-resolve-'));
  try {
    const rootWithBin = path.join(tmp, 'LarpRoot');
    const binDir = path.join(rootWithBin, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    fs.writeFileSync(path.join(binDir, 'larp.exe'), 'stub');

    assert.equal(resolveLarpBinDir(rootWithBin), binDir);
    assert.equal(resolveLarpBinDir(binDir), binDir);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('runDeploy installs runner proxy + shvi plugins cleanly for LARPCity and runDiagnose inspects it', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-larp-deploy-'));
  try {
    const larpRoot = path.join(tmp, 'Larp');
    const larpBin = path.join(larpRoot, 'bin');
    const saveDir = path.join(tmp, 'saves', '7952987A');
    const cfgPath = path.join(tmp, 'config.json');
    fs.mkdirSync(larpBin, { recursive: true });
    fs.mkdirSync(saveDir, { recursive: true });
    fs.writeFileSync(path.join(larpBin, 'larp.exe'), 'stub');

    saveConfig({ runtimeMode: 'larpcity', vodkaDir: larpRoot, saveDir }, cfgPath);
    assert.equal(loadConfig(cfgPath).runtimeMode, 'larpcity');

    const res = await runDeploy({
      vodkaDir: larpRoot,
      runtimeMode: 'larpcity',
      configPath: cfgPath,
    });
    assert.equal(res.ok, true, res.output);

    assert.equal(fs.existsSync(path.join(larpBin, 'xinput1_4.dll')), true);
    assert.equal(fs.existsSync(path.join(larpBin, 'shvi', 'ScriptHookVI.dll')), true);
    assert.equal(fs.existsSync(path.join(larpBin, 'shvi', 'natives', '1794606036.json')), true);
    assert.equal(fs.existsSync(path.join(larpBin, 'shvi', 'plugins', 'auto_tracker.asi')), true);

    const env = detectVodkaEnvironment(cfgPath);
    assert.equal(env.detected.runtimeMode, 'larpcity');
    assert.equal(env.detected.larpExeExists, true);
    assert.equal(env.detected.proxyDllInstalled, true);
    assert.equal(env.detected.shviDllInstalled, true);
    assert.equal(env.detected.asiInstalled, true);

    const diag = await runDiagnose({
      vodkaDir: larpRoot,
      runtimeMode: 'larpcity',
      saveDir,
      configPath: cfgPath,
    });
    assert.equal(diag.ok, true);
    assert.match(diag.output, /\[OK\] larp\.exe/);
    assert.match(diag.output, /\[OK\] xinput1_4\.dll \(proxy\)/);
    assert.match(diag.output, /\[OK\] auto_tracker\.asi/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('autoSyncInstalledPlugin refreshes outdated plugin artifacts and skips when up to date', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-auto-sync-'));
  try {
    const vodkaDir = path.join(tmp, 'VodkaGame');
    const shviPlugins = path.join(vodkaDir, 'mods', 'shvi', 'plugins');
    const shviNatives = path.join(vodkaDir, 'mods', 'shvi', 'natives');
    const cfgPath = path.join(tmp, 'config.json');

    fs.mkdirSync(shviPlugins, { recursive: true });
    fs.mkdirSync(shviNatives, { recursive: true });
    fs.writeFileSync(path.join(vodkaDir, 'mods', 'ScriptHookVI.dll'), 'shvi');
    fs.writeFileSync(path.join(shviPlugins, 'auto_tracker.asi'), 'stale-asi-binary');
    fs.writeFileSync(path.join(shviNatives, '1794606036.json'), '{}');
    saveConfig({ runtimeMode: 'vodka', vodkaDir }, cfgPath);

    const beforeEnv = detectVodkaEnvironment(cfgPath);
    assert.equal(beforeEnv.detected.asiInstalled, true);
    assert.equal(beforeEnv.detected.pluginOutdated, true);

    const first = autoSyncInstalledPlugin({ configPath: cfgPath });
    assert.equal(first.ok, true);
    assert.equal(first.status, 'updated');
    assert.ok(first.updatedFiles.includes('auto_tracker.asi'));
    assert.ok(first.updatedFiles.includes('1794606036.json'));

    const repoRoot = path.resolve(__dirname, '..', '..');
    const expectedBytes = fs.readFileSync(path.join(repoRoot, 'plugin', 'build', 'auto_tracker.asi'));
    const actualBytes = fs.readFileSync(path.join(shviPlugins, 'auto_tracker.asi'));
    assert.equal(Buffer.compare(expectedBytes, actualBytes), 0);

    const afterEnv = detectVodkaEnvironment(cfgPath);
    assert.equal(afterEnv.detected.pluginOutdated, false);

    const second = autoSyncInstalledPlugin({ configPath: cfgPath });
    assert.equal(second.ok, true);
    assert.equal(second.status, 'up_to_date');
    assert.equal(second.updatedFiles.length, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('runUninstall removes LootGoblin plugin files and restores .lootgoblin.bak backups cleanly', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-uninstall-'));
  try {
    const larpRoot = path.join(tmp, 'Larp');
    const larpBin = path.join(larpRoot, 'bin');
    const cfgPath = path.join(tmp, 'config.json');
    fs.mkdirSync(larpBin, { recursive: true });
    fs.writeFileSync(path.join(larpBin, 'larp.exe'), 'stub');
    const proxyPath = path.join(larpBin, 'xinput1_4.dll');

    const dep = await runDeploy({
      vodkaDir: larpRoot,
      runtimeMode: 'larpcity',
      configPath: cfgPath,
    });
    assert.equal(dep.ok, true);
    assert.equal(fs.existsSync(path.join(larpBin, 'shvi', 'plugins', 'auto_tracker.asi')), true);
    assert.equal(fs.existsSync(proxyPath), true);

    const res = await runUninstall({
      vodkaDir: larpRoot,
      runtimeMode: 'larpcity',
      configPath: cfgPath,
    });
    assert.equal(res.ok, true);
    assert.equal(fs.existsSync(path.join(larpBin, 'shvi', 'plugins', 'auto_tracker.asi')), false);
    assert.equal(fs.existsSync(path.join(larpBin, 'shvi', 'plugins', 'pickup_natives.ini')), false);
    assert.equal(fs.existsSync(path.join(larpBin, 'shvi', 'ScriptHookVI.dll')), false);
    assert.equal(fs.existsSync(proxyPath), false);

    // Verify backup restoration when .lootgoblin.bak exists
    const bakPath = proxyPath + '.lootgoblin.bak';
    fs.writeFileSync(proxyPath, 'replaced-loader');
    fs.writeFileSync(bakPath, 'restored-original-proxy');
    const res2 = await runUninstall({
      vodkaDir: larpRoot,
      runtimeMode: 'larpcity',
      configPath: cfgPath,
    });
    assert.equal(res2.ok, true);
    assert.equal(fs.existsSync(bakPath), false);
    assert.equal(fs.readFileSync(proxyPath, 'utf8'), 'restored-original-proxy');

    // Verify runUninstall resolves saved config dir automatically when vodkaDir is omitted
    await runDeploy({ vodkaDir: larpRoot, runtimeMode: 'larpcity', configPath: cfgPath });
    saveConfig({ runtimeMode: 'larpcity', vodkaDir: larpRoot }, cfgPath);
    const resAuto = await runUninstall({ runtimeMode: 'larpcity', configPath: cfgPath });
    assert.equal(resAuto.ok, true);
    assert.equal(fs.existsSync(path.join(larpBin, 'shvi', 'plugins', 'auto_tracker.asi')), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Victory / Suspect runtime supports both mods\\ layout and bin\\ runner layout deploy, diagnose, and uninstall', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-victory-test-'));
  try {
    // 1. Runner layout with bin\victory.exe and existing xinput1_4.dll backup restore
    const runnerRoot = path.join(tmp, 'VictoryRunner');
    const runnerBin = path.join(runnerRoot, 'bin');
    const runnerSaves = path.join(runnerRoot, 'data', '7952987A');
    fs.mkdirSync(runnerBin, { recursive: true });
    fs.mkdirSync(runnerSaves, { recursive: true });
    fs.writeFileSync(path.join(runnerBin, 'victory.exe'), 'victory');
    const proxyPath = path.join(runnerBin, 'xinput1_4.dll');
    fs.writeFileSync(proxyPath, 'original-victory-proxy');

    const cfgRunner = path.join(tmp, 'config-runner.json');
    assert.doesNotThrow(() =>
      validateSetupPaths({
        runtimeMode: 'victory',
        vodkaDir: runnerRoot,
        saveDir: runnerSaves,
      })
    );
    saveConfig({ runtimeMode: 'victory', vodkaDir: runnerRoot, saveDir: runnerSaves }, cfgRunner);

    // Unknown third-party xinput1_4.dll must safely block overwrite rather than clobbering it
    const depBlocked = await runDeploy({ vodkaDir: runnerRoot, runtimeMode: 'victory', configPath: cfgRunner });
    assert.equal(depBlocked.ok, false);
    assert.match(depBlocked.output, /xinput1_4\.dll conflict/);
    assert.equal(fs.readFileSync(proxyPath, 'utf8'), 'original-victory-proxy');
    fs.unlinkSync(proxyPath);

    const depRunner = await runDeploy({ vodkaDir: runnerRoot, runtimeMode: 'victory', configPath: cfgRunner });
    assert.equal(depRunner.ok, true, depRunner.output);
    assert.equal(fs.existsSync(proxyPath), true);
    assert.equal(fs.existsSync(path.join(runnerBin, 'shvi', 'plugins', 'auto_tracker.asi')), true);
    assert.equal(fs.existsSync(path.join(runnerBin, 'shvi', 'ScriptHookVI.dll')), true);

    const envRunner = detectVodkaEnvironment(cfgRunner);
    assert.equal(envRunner.detected.runtimeMode, 'victory');
    assert.equal(envRunner.detected.victoryExeExists, true);
    assert.equal(envRunner.detected.runnerLayout, true);
    assert.equal(envRunner.detected.asiInstalled, true);

    const diagRunner = await runDiagnose({ vodkaDir: runnerRoot, runtimeMode: 'victory', saveDir: runnerSaves, configPath: cfgRunner });
    assert.equal(diagRunner.ok, true);
    assert.match(diagRunner.output, /VIctory \/ Suspect Diagnostics/);

    // Verify uninstall restores an existing .lootgoblin.bak proxy backup cleanly
    fs.writeFileSync(`${proxyPath}.lootgoblin.bak`, 'restored-victory-proxy');
    const unRunner = await runUninstall({ vodkaDir: runnerRoot, runtimeMode: 'victory', configPath: cfgRunner });
    assert.equal(unRunner.ok, true, unRunner.output);
    assert.equal(fs.existsSync(path.join(runnerBin, 'shvi', 'plugins', 'auto_tracker.asi')), false);
    assert.equal(fs.readFileSync(proxyPath, 'utf8'), 'restored-victory-proxy');

    // 2. Mods-folder layout (suspect.exe + mods\)
    const modsRoot = path.join(tmp, 'VictoryMods');
    fs.mkdirSync(path.join(modsRoot, 'mods'), { recursive: true });
    fs.writeFileSync(path.join(modsRoot, 'suspect.exe'), 'suspect');
    const cfgMods = path.join(tmp, 'config-mods.json');
    saveConfig({ runtimeMode: 'victory', vodkaDir: modsRoot }, cfgMods);

    const depMods = await runDeploy({ vodkaDir: modsRoot, runtimeMode: 'victory', configPath: cfgMods });
    assert.equal(depMods.ok, true, depMods.output);
    assert.equal(fs.existsSync(path.join(modsRoot, 'mods', 'ScriptHookVI.dll')), true);
    assert.equal(fs.existsSync(path.join(modsRoot, 'mods', 'shvi', 'plugins', 'auto_tracker.asi')), true);
    assert.equal(fs.existsSync(path.join(modsRoot, 'xinput1_4.dll')), false);

    const envMods = detectVodkaEnvironment(cfgMods);
    assert.equal(envMods.detected.runnerLayout, false);
    assert.equal(envMods.detected.asiInstalled, true);

    const unMods = await runUninstall({ vodkaDir: modsRoot, runtimeMode: 'victory', configPath: cfgMods });
    assert.equal(unMods.ok, true, unMods.output);
    assert.equal(fs.existsSync(path.join(modsRoot, 'mods', 'shvi', 'plugins', 'auto_tracker.asi')), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
