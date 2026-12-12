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
  detectVodkaEnvironment,
  autoSyncInstalledPlugin,
  runDeploy,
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
