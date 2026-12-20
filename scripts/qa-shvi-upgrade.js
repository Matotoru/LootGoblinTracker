'use strict';

// Pass an older portable installation directory. Never run its binaries.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {saveConfig, runDeploy, detectVodkaEnvironment, autoSyncInstalledPlugin} = require('../server/vodka_manager');

const corePath = 'runtime/scripthook-vi/mods-folder/mods/ScriptHookVI.dll';
const previous = fs.readFileSync(path.resolve(process.argv[2], corePath));
const current = fs.readFileSync(path.resolve(__dirname, '..', corePath));
assert.ok(!previous.equals(current), 'Expected a different previous build');

async function check(runtimeMode, layout, shared) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lgt-core-'));
  try {
    const configPath = path.join(root, 'config.json');
    const mods = layout === 'mods';
    const useVise = layout === 'vise';
    const bin = mods ? root : path.join(root, 'bin');
    const base = mods ? path.join(root, 'mods') : useVise ? path.join(bin, 'plugins') : bin;
    const shvi = path.join(base, 'shvi');
    const plugins = path.join(shvi, 'plugins');
    fs.mkdirSync(plugins, {recursive:true});
    const exe = runtimeMode === 'larpcity' ? 'larp' : runtimeMode === 'victory' && mods ? 'suspect' : runtimeMode;
    fs.writeFileSync(path.join(bin, exe + '.exe'), 'stub');
    if (useVise) {
      fs.writeFileSync(path.join(bin, 'xinput1_4.dll'), 'vise_core_bootstrap');
      fs.writeFileSync(path.join(bin, 'vise_core.dll'), 'stub');
    }
    if (shared) fs.writeFileSync(path.join(plugins, 'extra.asi'), 'other');
    const setup = {runtimeMode, vodkaDir:root};
    saveConfig(setup, configPath);
    const deploy = () => runDeploy({...setup, configPath, useVise});
    const result = await deploy();
    assert.ok(result.ok, result.output);
    const core = useVise ? path.join(base, 'LootGoblinScriptHookVI.asi') :
      path.join(mods ? base : shvi, 'ScriptHookVI.dll');
    assert.ok(fs.readFileSync(core).equals(current));
    assert.ok(fs.existsSync(path.join(plugins, 'auto_tracker.asi')));
    assert.equal(fs.existsSync(path.join(shvi, 'minimal_hooks.on')), !shared);
    assert.ok(fs.existsSync(path.join(shvi, 'map_pick.on')));
    fs.writeFileSync(core, previous);
    assert.equal(detectVodkaEnvironment(configPath).detected.pluginOutdated, true);
    assert.equal(autoSyncInstalledPlugin({configPath}).status, 'updated');
    assert.ok(fs.readFileSync(core).equals(current));
    assert.ok(fs.readFileSync(core + '.lootgoblin.bak').equals(previous));
    assert.equal(autoSyncInstalledPlugin({configPath}).status, 'up_to_date');
    fs.writeFileSync(core, previous);
    assert.ok((await deploy()).ok);
    assert.ok(fs.readFileSync(core).equals(current));
    fs.writeFileSync(core, 'third-party');
    assert.equal(autoSyncInstalledPlugin({configPath}).status, useVise ? 'not_installed' : 'up_to_date');
    assert.equal(fs.readFileSync(core, 'utf8'), 'third-party');
    assert.equal((await deploy()).ok, !useVise);
    assert.equal(fs.readFileSync(core, 'utf8'), 'third-party');
    if (shared) assert.equal(fs.readFileSync(path.join(plugins, 'extra.asi'), 'utf8'), 'other');
    console.log('PASS', runtimeMode, layout, shared ? 'shared' : 'standalone');
  } finally {
    fs.rmSync(root, {recursive:true, force:true});
  }
}

(async () => {
  for (const shared of [false, true]) {
    await check('vodka', 'mods', shared);
    await check('victory', 'mods', shared);
    for (const runtime of ['larpcity', 'victory']) {
      await check(runtime, 'runner', shared);
      await check(runtime, 'vise', shared);
    }
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
