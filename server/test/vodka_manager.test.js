'use strict';

const test = require('node:test');
// These tests deploy only to disposable fixtures. User processes must not influence the scenario.
test.beforeEach(t => t.mock.method(require('../port_resolver'), 'runningImages', () => []));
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
    fs.writeFileSync(path.join(binDir, 'larp.exe'), require('./runner_fixture')());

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
    fs.writeFileSync(path.join(larpBin, 'larp.exe'), require('./runner_fixture')());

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

test('autoSyncInstalledPlugin refreshes outdated owned artifacts and skips when up to date', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-auto-sync-'));
  try {
    const vodkaDir = path.join(tmp, 'VodkaGame');
    const shviPlugins = path.join(vodkaDir, 'mods', 'shvi', 'plugins');
    const shviNatives = path.join(vodkaDir, 'mods', 'shvi', 'natives');
    const cfgPath = path.join(tmp, 'config.json');

    fs.mkdirSync(shviPlugins, { recursive: true });
    fs.mkdirSync(shviNatives, { recursive: true });
    fs.writeFileSync(path.join(vodkaDir,'vodka.exe'),require('./runner_fixture')());
    fs.copyFileSync(path.resolve(__dirname,'../../runtime/scripthook-vi/mods-folder/mods/ScriptHookVI.dll'),
      path.join(vodkaDir, 'mods', 'ScriptHookVI.dll'));
    saveConfig({ runtimeMode: 'vodka', vodkaDir }, cfgPath);
    const oldRoot=path.join(tmp,'older bundle');
    for (const name of ['runtime/scripthook-vi/mods-folder/mods/ScriptHookVI.dll',
      'runtime/scripthook-vi/mods-folder/mods/shvi/shvi_crash.exe','plugin/cpp/pickup_natives.ini','plugin/cpp/pickup_natives.json']) {
      fs.mkdirSync(path.dirname(path.join(oldRoot,name)),{recursive:true});
      fs.copyFileSync(path.resolve(__dirname,'../..',name),path.join(oldRoot,name));
    }
    fs.mkdirSync(path.join(oldRoot,'plugin/build'));
    fs.mkdirSync(path.join(oldRoot,'runtime/scripthook-vi/mods-folder/extras'));
    fs.writeFileSync(path.join(oldRoot,'plugin/build/auto_tracker.asi'),'stale-asi-binary');
    fs.writeFileSync(path.join(oldRoot,'runtime/scripthook-vi/mods-folder/extras/native_table_full.json'),'{}');
    assert.ok((await runDeploy({vodkaDir,configPath:cfgPath,repoRoot:oldRoot,mode:'asi'})).ok);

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

test('runUninstall removes LootGoblin plugin files and preserves external loaders and backups', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-uninstall-'));
  try {
    const larpRoot = path.join(tmp, 'Larp');
    const larpBin = path.join(larpRoot, 'bin');
    const cfgPath = path.join(tmp, 'config.json');
    fs.mkdirSync(larpBin, { recursive: true });
    fs.writeFileSync(path.join(larpBin, 'larp.exe'), require('./runner_fixture')());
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

    // Neither an external loader nor its backup belongs to this installation.
    const bakPath = proxyPath + '.lootgoblin.bak';
    fs.writeFileSync(proxyPath, 'new-third-party-loader');
    fs.writeFileSync(bakPath, 'original-before-upgrade');
    const keep = await runUninstall({vodkaDir:larpRoot,runtimeMode:'larpcity',configPath:cfgPath});
    assert.equal(keep.ok,true);
    assert.equal(fs.readFileSync(proxyPath,'utf8'),'new-third-party-loader');
    assert.equal(fs.readFileSync(bakPath,'utf8'),'original-before-upgrade');
    fs.copyFileSync(path.resolve(__dirname,'../../runtime/scripthook-vi/runner/runner/xinput1_4.dll'),proxyPath);
    fs.writeFileSync(bakPath, 'restored-original-proxy');
    const res2 = await runUninstall({
      vodkaDir: larpRoot,
      runtimeMode: 'larpcity',
      configPath: cfgPath,
    });
    assert.equal(res2.ok, true);
    // No new deploy after teardown: preserve externally restored files and their old backups.
    assert.equal(fs.readFileSync(bakPath,'utf8'), 'restored-original-proxy');
    assert.deepEqual(fs.readFileSync(proxyPath),fs.readFileSync(path.resolve(__dirname,'../../runtime/scripthook-vi/runner/runner/xinput1_4.dll')));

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
    // 1. Runner layout with bin\victory.exe and an unverified proxy backup
    const runnerRoot = path.join(tmp, 'VictoryRunner');
    const runnerBin = path.join(runnerRoot, 'bin');
    const runnerSaves = path.join(runnerRoot, 'data', '7952987A');
    fs.mkdirSync(runnerBin, { recursive: true });
    fs.mkdirSync(runnerSaves, { recursive: true });
    fs.writeFileSync(path.join(runnerBin, 'victory.exe'), require('./runner_fixture')());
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

    // A filename alone cannot authorize installing a DLL.
    fs.writeFileSync(`${proxyPath}.lootgoblin.bak`, 'restored-victory-proxy');
    const unRunner = await runUninstall({ vodkaDir: runnerRoot, runtimeMode: 'victory', configPath: cfgRunner });
    assert.equal(unRunner.ok, true, unRunner.output);
    assert.equal(fs.existsSync(path.join(runnerBin, 'shvi', 'plugins', 'auto_tracker.asi')), false);
    assert.equal(fs.existsSync(proxyPath),false);
    assert.equal(fs.readFileSync(`${proxyPath}.lootgoblin.bak`, 'utf8'), 'restored-victory-proxy');
    assert.deepEqual(unRunner.restored,[]);

    // 2. Mods-folder layout (suspect.exe + mods\)
    const modsRoot = path.join(tmp, 'VictoryMods');
    fs.mkdirSync(path.join(modsRoot, 'mods'), { recursive: true });
    fs.writeFileSync(path.join(modsRoot, 'suspect.exe'), require('./runner_fixture')());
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

test('GrandTheftMenu (GTM) detection deploys overlay.off + input.off compatibility flags and uninstall preserves user flags', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-gtm-compat-'));
  try {
    // 1. Clean install creates tracker-managed flags and uninstall removes them.
    const soloRoot = path.join(tmp, 'LarpSolo');
    const soloBin = path.join(soloRoot, 'bin');
    const soloCfg = path.join(tmp, 'config-solo.json');
    fs.mkdirSync(soloBin, { recursive: true });
    fs.writeFileSync(path.join(soloBin, 'larp.exe'), require('./runner_fixture')());
    saveConfig({ runtimeMode: 'larpcity', vodkaDir: soloRoot }, soloCfg);

    const depSolo = await runDeploy({ vodkaDir: soloRoot, runtimeMode: 'larpcity', configPath: soloCfg });
    assert.equal(depSolo.ok, true, depSolo.output);
    assert.equal(detectVodkaEnvironment(soloCfg).detected.gtm, false);
    for (const f of ['overlay.off', 'input.off', 'minimal_hooks.on', 'crash_report.off', 'map_pick.on']) {
      assert.equal(fs.existsSync(path.join(soloBin, 'shvi', f)), true, `expected ${f}`);
    }
    const unSolo = await runUninstall({ vodkaDir: soloRoot, runtimeMode: 'larpcity', configPath: soloCfg });
    assert.equal(unSolo.ok, true, unSolo.output);
    for (const f of ['overlay.off', 'input.off', 'minimal_hooks.on', 'crash_report.off', 'map_pick.on']) {
      assert.equal(fs.existsSync(path.join(soloBin, 'shvi', f)), false, `expected ${f} removed`);
    }

    // 2. LARPCity install WITH a third-party SHVI plugin (no GTM/Menyoo/MFG) does NOT disable SHVI hooks
    const cleanRoot = path.join(tmp, 'LarpClean');
    const cleanBin = path.join(cleanRoot, 'bin');
    const cleanCfg = path.join(tmp, 'config-clean.json');
    fs.mkdirSync(path.join(cleanBin, 'shvi', 'plugins'), { recursive: true });
    fs.writeFileSync(path.join(cleanBin, 'larp.exe'), require('./runner_fixture')());
    fs.writeFileSync(path.join(cleanBin, 'shvi', 'plugins', 'trainer.asi'), 'third-party-asi');
    saveConfig({ runtimeMode: 'larpcity', vodkaDir: cleanRoot }, cleanCfg);

    const depClean = await runDeploy({ vodkaDir: cleanRoot, runtimeMode: 'larpcity', configPath: cleanCfg });
    assert.equal(depClean.ok, true, depClean.output);
    assert.equal(detectVodkaEnvironment(cleanCfg).detected.gtm, false);
    assert.equal(fs.existsSync(path.join(cleanBin, 'shvi', 'overlay.off')), false);
    assert.equal(fs.existsSync(path.join(cleanBin, 'shvi', 'input.off')), false);
    assert.equal(fs.existsSync(path.join(cleanBin, 'shvi', 'minimal_hooks.on')), false);

    // 3. Adding GTM_Host.dll alongside third-party plugin triggers autoSyncInstalledPlugin to create flags
    fs.writeFileSync(path.join(cleanBin, 'GTM_Host.dll'), 'gtm-stub');
    assert.equal(detectVodkaEnvironment(cleanCfg).detected.gtm, true);
    const syncRes = autoSyncInstalledPlugin({ configPath: cleanCfg });
    assert.equal(syncRes.ok, true);
    assert.ok(syncRes.updatedFiles.includes('overlay.off'));
    assert.ok(syncRes.updatedFiles.includes('input.off'));
    assert.equal(fs.existsSync(path.join(cleanBin, 'shvi', 'overlay.off')), true);
    assert.equal(fs.existsSync(path.join(cleanBin, 'shvi', 'input.off')), true);

    const diagRes = await runDiagnose({ vodkaDir: cleanRoot, runtimeMode: 'larpcity', configPath: cleanCfg });
    assert.equal(diagRes.ok, true);
    assert.match(diagRes.output, /GrandTheftMenu \(GTM\) detected/);

    // 4. Uninstall removes LootGoblin-created compatibility flags cleanly
    const unClean = await runUninstall({ vodkaDir: cleanRoot, runtimeMode: 'larpcity', configPath: cleanCfg });
    assert.equal(unClean.ok, true, unClean.output);
    assert.equal(fs.existsSync(path.join(cleanBin, 'shvi', 'overlay.off')), false);
    assert.equal(fs.existsSync(path.join(cleanBin, 'shvi', 'input.off')), false);

    // 5. Deploy with GTM_PC.asi in plugins/ creates flags; user-owned overlay.off is preserved on uninstall
    const gtmRoot = path.join(tmp, 'LarpGtm');
    const gtmBin = path.join(gtmRoot, 'bin');
    const gtmShvi = path.join(gtmBin, 'shvi');
    const gtmCfg = path.join(tmp, 'config-gtm.json');
    fs.mkdirSync(path.join(gtmBin, 'plugins'), { recursive: true });
    fs.mkdirSync(gtmShvi, { recursive: true });
    fs.writeFileSync(path.join(gtmBin, 'larp.exe'), require('./runner_fixture')());
    fs.writeFileSync(path.join(gtmBin, 'plugins', 'GTM_PC.asi'), 'gtm-asi');
    fs.writeFileSync(path.join(gtmShvi, 'overlay.off'), 'user-created\n');
    saveConfig({ runtimeMode: 'larpcity', vodkaDir: gtmRoot }, gtmCfg);

    const depGtm = await runDeploy({ vodkaDir: gtmRoot, runtimeMode: 'larpcity', configPath: gtmCfg });
    assert.equal(depGtm.ok, true, depGtm.output);
    assert.equal(detectVodkaEnvironment(gtmCfg).detected.gtm, true);
    assert.equal(fs.readFileSync(path.join(gtmShvi, 'overlay.off'), 'utf8'), 'user-created\n');
    assert.equal(fs.existsSync(path.join(gtmShvi, 'input.off')), true);

    const unGtm = await runUninstall({ vodkaDir: gtmRoot, runtimeMode: 'larpcity', configPath: gtmCfg });
    assert.equal(unGtm.ok, true, unGtm.output);
    assert.equal(fs.existsSync(path.join(gtmShvi, 'overlay.off')), true);
    assert.equal(fs.readFileSync(path.join(gtmShvi, 'overlay.off'), 'utf8'), 'user-created\n');
    assert.equal(fs.existsSync(path.join(gtmShvi, 'input.off')), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('RTX40MFG / MFGUnlocker detection deploys overlay.off + input.off and overlay pins include real world wz', async () => {
  const { loadOverlayPinsCatalog } = require('../live_action_matcher');
  const pins = loadOverlayPinsCatalog();
  assert.ok(pins.length > 5000, `expected >5000 overlay pins, got ${pins.length}`);
  const finiteZ = pins.filter((p) => Number.isFinite(p.wz));
  assert.equal(finiteZ.length, pins.length, 'every overlay pin must carry a finite wz');
  assert.ok(pins.some((p) => p.wz < 0), 'expected negative elevation pin (e.g. underwater/tunnel)');
  assert.ok(pins.some((p) => p.wz > 20), 'expected elevated pin (>20m)');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-mfg-compat-'));
  try {
    const larpRoot = path.join(tmp, 'LarpMfg');
    const larpBin = path.join(larpRoot, 'bin');
    const cfgPath = path.join(tmp, 'config-mfg.json');
    fs.mkdirSync(path.join(larpBin, 'mfg'), { recursive: true });
    fs.writeFileSync(path.join(larpBin, 'larp.exe'), require('./runner_fixture')());
    fs.writeFileSync(path.join(larpBin, 'RTX40MFG-UI.ini'), '[ui]\n');
    saveConfig({ runtimeMode: 'larpcity', vodkaDir: larpRoot }, cfgPath);

    const dep = await runDeploy({ vodkaDir: larpRoot, runtimeMode: 'larpcity', configPath: cfgPath });
    assert.equal(dep.ok, true, dep.output);
    assert.equal(detectVodkaEnvironment(cfgPath).detected.mfg, true);
    assert.equal(fs.existsSync(path.join(larpBin, 'shvi', 'overlay.off')), true);
    assert.equal(fs.existsSync(path.join(larpBin, 'shvi', 'input.off')), true);

    const diag = await runDiagnose({ vodkaDir: larpRoot, runtimeMode: 'larpcity', configPath: cfgPath });
    assert.equal(diag.ok, true);
    assert.match(diag.output, /RTX40MFG \/ MFGUnlocker detected/);

    // Remove flags and verify autoSyncInstalledPlugin re-creates them
    fs.unlinkSync(path.join(larpBin, 'shvi', 'overlay.off'));
    fs.unlinkSync(path.join(larpBin, 'shvi', 'input.off'));
    const syncRes = autoSyncInstalledPlugin({ configPath: cfgPath });
    assert.equal(syncRes.ok, true);
    assert.ok(syncRes.updatedFiles.includes('overlay.off'));
    assert.ok(syncRes.updatedFiles.includes('input.off'));

    const un = await runUninstall({ vodkaDir: larpRoot, runtimeMode: 'larpcity', configPath: cfgPath });
    assert.equal(un.ok, true, un.output);
    assert.equal(fs.existsSync(path.join(larpBin, 'shvi', 'overlay.off')), false);
    assert.equal(fs.existsSync(path.join(larpBin, 'shvi', 'input.off')), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('runUninstall preserves unreceipted ASI, identical hook and third-party proxy backups in place', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-uninstall-selfbak-'));
  try {
    const larpRoot = path.join(tmp, 'Larp');
    const larpBin = path.join(larpRoot, 'bin');
    const shviDir = path.join(larpBin, 'shvi');
    const pluginsDir = path.join(shviDir, 'plugins');
    const cfgPath = path.join(tmp, 'config.json');
    fs.mkdirSync(pluginsDir, { recursive: true });
    fs.writeFileSync(path.join(larpBin, 'larp.exe'), require('./runner_fixture')());
    saveConfig({ runtimeMode: 'larpcity', vodkaDir: larpRoot }, cfgPath);

    const dep = await runDeploy({ vodkaDir: larpRoot, runtimeMode: 'larpcity', configPath: cfgPath });
    assert.equal(dep.ok, true, dep.output);

    const asiPath = path.join(pluginsDir, 'auto_tracker.asi');
    fs.writeFileSync(`${asiPath}.lootgoblin.bak`, 'old-asi-0');
    fs.writeFileSync(`${asiPath}.lootgoblin.1.bak`, 'old-asi-1');

    // Even identical bundled bytes cannot establish who created this backup.
    const shviPath = path.join(shviDir, 'ScriptHookVI.dll');
    fs.copyFileSync(shviPath, `${shviPath}.lootgoblin.bak`);

    // Simulate a genuine third-party xinput1_4.dll backup
    const proxyPath = path.join(larpBin, 'xinput1_4.dll');
    fs.writeFileSync(`${proxyPath}.lootgoblin.bak`, 'third-party-proxy');

    const res = await runUninstall({ vodkaDir: larpRoot, runtimeMode: 'larpcity', configPath: cfgPath });
    assert.equal(res.ok, true, res.output);
    assert.equal(fs.existsSync(asiPath), false);
    assert.equal(fs.readFileSync(`${asiPath}.lootgoblin.bak`,'utf8'), 'old-asi-0');
    assert.equal(fs.readFileSync(`${asiPath}.lootgoblin.1.bak`,'utf8'), 'old-asi-1');
    assert.equal(fs.existsSync(shviPath), false);
    assert.deepEqual(fs.readFileSync(`${shviPath}.lootgoblin.bak`),
      fs.readFileSync(path.resolve(__dirname,'../../runtime/scripthook-vi/mods-folder/mods/ScriptHookVI.dll')));
    assert.equal(fs.existsSync(proxyPath), false);
    assert.equal(fs.readFileSync(`${proxyPath}.lootgoblin.bak`, 'utf8'), 'third-party-proxy');
    assert.deepEqual(res.restored,[]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Adding and removing a second ASI reconciles only tracker-owned compatibility flags',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-flags-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const bin=path.join(dir,'bin'), shvi=path.join(bin,'shvi');
  const configPath=path.join(dir,'config.json');
  fs.mkdirSync(shvi,{recursive:true});
  fs.writeFileSync(path.join(bin,'larp.exe'),require('./runner_fixture')());
  const setup={runtimeMode:'larpcity',vodkaDir:dir};
  saveConfig(setup,configPath);
  const own=path.join(shvi,'input.off');
  fs.writeFileSync(own,'manual');
  assert.ok((await runDeploy({...setup,configPath})).ok);
  const extra=path.join(shvi,'plugins','other.asi');
  const minimal=path.join(shvi,'minimal_hooks.on');
  const pick=path.join(shvi,'map_pick.on');
  assert.ok(fs.existsSync(pick));
  fs.writeFileSync(path.join(shvi,'map_pick.off'),'manual');
  assert.equal(autoSyncInstalledPlugin({configPath}).status,'updated');
  assert.equal(fs.existsSync(pick),false);
  fs.unlinkSync(path.join(shvi,'map_pick.off'));
  assert.equal(autoSyncInstalledPlugin({configPath}).status,'updated');
  assert.ok(fs.existsSync(pick));
  assert.ok(fs.existsSync(minimal));
  fs.writeFileSync(extra,'stub');
  assert.ok((await runDeploy({...setup,configPath,dryRun:true})).ok);
  assert.ok(fs.existsSync(minimal));
  assert.equal(autoSyncInstalledPlugin({configPath}).status,'updated');
  assert.equal(fs.existsSync(minimal),false);
  assert.equal(fs.existsSync(path.join(shvi,'overlay.off')),false);
  assert.equal(fs.readFileSync(own,'utf8'),'manual');
  assert.equal(autoSyncInstalledPlugin({configPath}).status,'up_to_date');
  fs.unlinkSync(extra);
  assert.equal(autoSyncInstalledPlugin({configPath}).status,'updated');
  assert.ok(fs.existsSync(minimal));
  assert.equal(fs.readFileSync(own,'utf8'),'manual');
});

test('uninstall preserves shared dependencies, other plugins, edited pickup config and unverified backups', async t => {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-shared-uninstall-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  for (const suffix of ['.asi','.asi.disabled']) {
    const bin=path.join(temp,suffix), cfg=path.join(bin,'config.json');
    fs.mkdirSync(bin); fs.writeFileSync(path.join(bin,'larp.exe'),require('./runner_fixture')());
    const req={runtimeMode:'larpcity',vodkaDir:bin,configPath:cfg};
    assert.equal((await runDeploy(req)).ok,true);
    const shvi=path.join(bin,'shvi'), plugins=path.join(shvi,'plugins');
    const ini=path.join(plugins,'pickup_natives.ini'), json=path.join(plugins,'pickup_natives.json');
    fs.writeFileSync(ini+'.lootgoblin.bak','previous user settings');
    fs.writeFileSync(json,'locally edited settings');
    fs.writeFileSync(json+'.lootgoblin.bak','previous JSON');
    const other=path.join(plugins,'AnotherPlugin'+suffix); fs.writeFileSync(other,'other plugin');
    const protectedFiles=[other,path.join(bin,'xinput1_4.dll'),path.join(shvi,'ScriptHookVI.dll'),
      path.join(shvi,'shvi_crash.exe'),path.join(shvi,'natives','1794606036.json')];
    const before=protectedFiles.map(f=>fs.readFileSync(f));
    const result=await runUninstall(req);
    assert.equal(result.ok,true); assert.match(result.output,/Shared ScriptHook/);
    protectedFiles.forEach((f,i)=>assert.deepEqual(fs.readFileSync(f),before[i]));
    assert.equal(fs.existsSync(ini),false);
    assert.equal(fs.readFileSync(ini+'.lootgoblin.bak','utf8'),'previous user settings');
    assert.deepEqual(result.restored,[]);
    assert.equal(fs.readFileSync(json,'utf8'),'locally edited settings');
    assert.equal(fs.readFileSync(json+'.lootgoblin.bak','utf8'),'previous JSON');
    assert.equal(fs.existsSync(path.join(plugins,'auto_tracker.asi')),false);
  }
});

test('uninstall does not claim an identical pre-existing loader; a clean tracked install removes its own core', async t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-runtime-owner-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const bin=path.join(temp,'bin'),cfg=path.join(temp,'config.json');
  fs.mkdirSync(bin); fs.writeFileSync(path.join(bin,'larp.exe'),require('./runner_fixture')());
  const src=path.resolve(__dirname,'../../runtime/scripthook-vi/runner/runner/xinput1_4.dll');
  const proxy=path.join(bin,'xinput1_4.dll'); fs.copyFileSync(src,proxy);
  const req={runtimeMode:'larpcity',vodkaDir:bin,configPath:cfg};
  for(let i=0;i<2;i++) assert.equal((await runDeploy(req)).ok,true);
  const res=await runUninstall(req);
  assert.equal(res.ok,true); assert.match(res.output,/No matching tracker install receipt/);
  assert.deepEqual(fs.readFileSync(proxy),fs.readFileSync(src));
  assert.equal(fs.existsSync(path.join(bin,'shvi','ScriptHookVI.dll')),false);
  assert.equal(fs.existsSync(path.join(bin,'shvi','plugins','auto_tracker.asi')),false);
});
