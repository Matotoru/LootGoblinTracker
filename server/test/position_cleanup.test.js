'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ports = require('../port_resolver');
const manager = require('../vodka_manager');

const repoRoot = path.resolve(__dirname, '../..');
const fixtureRoot = process.env.LGT_VISE_FIXTURE_ROOT || path.join(repoRoot, 'dist/qa7-review-r/1.2.1');
const fixtureOptions = { skip: !fs.existsSync(path.join(fixtureRoot, 'vise_core.dll')) };

function image(service) {
  const bytes = Buffer.alloc(1024);
  bytes.write('MZ');
  bytes.writeUInt32LE(128, 60);
  bytes.write('PE\0\0', 128);
  bytes.writeUInt16LE(0x8664, 132);
  bytes.writeUInt16LE(1, 134);
  bytes.writeUInt16LE(240, 148);
  bytes.writeUInt16LE(service ? 0x2202 : 0x202, 150);
  bytes.writeUInt16LE(0x20b, 152);
  bytes.write('.rdata', 392);
  return bytes;
}

async function install(t) {
  const images = [];
  t.mock.method(ports, 'runningImages', () => images);
  const dir = fs.mkdtempSync(path.join(__dirname, 'position-cleanup-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const vodkaDir = path.join(dir, 'native');
  const options = {repoRoot, vodkaDir, configPath:path.join(dir, 'config.json'), runtimeMode:'position'};
  fs.mkdirSync(path.join(vodkaDir, 'plugins'), {recursive:true});
  fs.mkdirSync(path.join(vodkaDir, 'profiles'));
  for (const name of ['xinput1_4.dll', 'vise_core.dll', 'vise.ini', 'profiles/1.0.2.1.json', 'profiles/natives.1.0.2.1.json']) {
    fs.copyFileSync(path.join(fixtureRoot, name), path.join(vodkaDir, name));
  }
  fs.writeFileSync(path.join(dir, 'tequila.exe'), image(false));
  fs.writeFileSync(path.join(vodkaDir, 'tequila.exe'), image(false));
  fs.writeFileSync(path.join(vodkaDir, 'tequila_native.dll'), image(true));
  manager.saveConfig({runtimeMode:'position', vodkaDir}, options.configPath);
  const deployed = await manager.runDeploy(options);
  assert.equal(deployed.ok, true, deployed.output);
  return {
    options, images, plugin:path.join(vodkaDir, 'plugins', ports.rules.position.file),
    removeCore:() => fs.unlinkSync(path.join(vodkaDir, 'vise_core.dll')),
    receipts:() => manager.loadConfig(options.configPath).ownedRuntimeFiles,
    uninstall:(overrides) => manager.runUninstall({...options, ...overrides}),
  };
}

for (const paused of [false, true]) {
  test(`Position cleanup after VISE removal (paused=${paused})`, fixtureOptions, async t => {
    const f = await install(t);
    if (paused) manager.setPluginPaused(f.options.configPath, true, repoRoot);
    f.removeCore();
    const foreign = path.join(path.dirname(f.plugin), 'foreign.asi');
    fs.writeFileSync(foreign, 'keep');
    const target = paused ? f.plugin + '.disabled' : f.plugin;
    const result = await f.uninstall();
    assert.equal(result.ok, true, result.output);
    assert.deepEqual(result.removed, [target]);
    assert.deepEqual(result.retained, []);
    assert.deepEqual(f.receipts(), {});
    assert.equal(fs.existsSync(target), false);
    assert.equal(fs.readFileSync(foreign, 'utf8'), 'keep');
    assert.equal(result.env.detected.port.canInstall, false);
  });
}

test('Degraded position cleanup retains edits and byte-identical replacements; ownership can be retried', fixtureOptions, async t => {
  const f = await install(t);
  f.removeCore();
  const stamp = f.receipts();
  const original = fs.readFileSync(f.plugin);
  fs.writeFileSync(f.plugin, 'edited');
  const retained = async () => {
    const result = await f.uninstall();
    assert.equal(result.ok, false);
    assert.deepEqual(result.retained, [f.plugin]);
    assert.deepEqual(result.removed, []);
    assert.deepEqual(f.receipts(), stamp);
  };
  await retained();
  assert.equal(fs.readFileSync(f.plugin, 'utf8'), 'edited');
  fs.renameSync(f.plugin, f.plugin + '.original');
  fs.writeFileSync(f.plugin, original);
  await retained();
  assert.deepEqual(fs.readFileSync(f.plugin), original);
  fs.unlinkSync(f.plugin);
  fs.renameSync(f.plugin + '.original', f.plugin);
  fs.writeFileSync(f.plugin, original);
  assert.equal((await f.uninstall()).ok, true);
});

test('Degraded cleanup observes the common lock, closed runners, configured root and mode', fixtureOptions, async t => {
  const f = await install(t);
  f.removeCore();
  const before = f.receipts();
  const lock = path.join(f.options.vodkaDir, '.lgt-install.lock');
  fs.writeFileSync(lock, 'other installer');
  assert.match((await f.uninstall()).output, /installation is locked/i);
  assert.equal(fs.readFileSync(lock, 'utf8'), 'other installer');
  fs.unlinkSync(lock);
  f.images.push('tequila.exe');
  assert.match((await f.uninstall()).output, /close the game/i);
  f.images.pop();
  assert.equal((await f.uninstall({runtimeMode:'auto'})).ok, false);
  manager.saveConfig({vodkaDir:path.dirname(f.options.vodkaDir)}, f.options.configPath);
  assert.equal((await f.uninstall()).ok, false);
  assert.deepEqual(f.receipts(), before);
  assert.equal(fs.existsSync(f.plugin), true);
});

test('Degraded cleanup refuses another portable config, linked files and ambiguous plugin names', fixtureOptions, async t => {
  const f = await install(t);
  f.removeCore();
  const stamp = f.receipts();
  const alternate = path.join(path.dirname(f.options.configPath), 'other-config.json');
  manager.saveConfig({runtimeMode:'position', vodkaDir:f.options.vodkaDir}, alternate);
  const foreign = await f.uninstall({configPath:alternate});
  assert.equal(foreign.ok, false);
  assert.deepEqual(foreign.retained, [f.plugin]);
  const otherName = f.plugin + '.other';
  fs.linkSync(f.plugin, otherName);
  const linked = await f.uninstall();
  assert.equal(linked.ok, false);
  assert.deepEqual(linked.retained, [f.plugin]);
  assert.equal(fs.statSync(otherName).nlink, 2);
  fs.unlinkSync(otherName);
  fs.writeFileSync(f.plugin + '.disabled', 'foreign');
  const ambiguous = await f.uninstall();
  assert.equal(ambiguous.ok, false);
  assert.deepEqual(ambiguous.retained, [f.plugin, f.plugin + '.disabled']);
  assert.equal(fs.readFileSync(f.plugin + '.disabled', 'utf8'), 'foreign');
  assert.deepEqual(f.receipts(), stamp);
});

test('Degraded cleanup keeps a locked plugin and its receipt until retry', fixtureOptions, async t => {
  const f = await install(t);
  f.removeCore();
  const stamp = f.receipts();
  const unlink = fs.unlinkSync;
  const fault = t.mock.method(fs, 'unlinkSync', file => {
    if (file !== f.plugin) return unlink(file);
    assert.ok(fs.existsSync(path.join(f.options.vodkaDir, '.lgt-install.lock')));
    throw Error('Plugin in use');
  });
  const result = await f.uninstall();
  assert.equal(result.ok, false);
  assert.match(result.output, /plugin in use/i);
  assert.deepEqual(result.locked, [f.plugin]);
  assert.deepEqual(result.retained, [f.plugin]);
  assert.deepEqual(result.removed, []);
  assert.deepEqual(f.receipts(), stamp);
  fault.mock.restore();
  assert.equal((await f.uninstall()).ok, true);
});

test('Degraded cleanup reports a failed receipt write and retries it', fixtureOptions, async t => {
  const f = await install(t);
  f.removeCore();
  const rename = fs.renameSync;
  const fault = t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === f.options.configPath) throw Error('Receipt write denied');
    return rename(from, to);
  });
  const before = f.receipts();
  const result = await f.uninstall();
  assert.equal(result.ok, false);
  assert.match(result.output, /receipt write denied/i);
  assert.deepEqual(f.receipts(), before);
  fault.mock.restore();
  assert.equal((await f.uninstall()).ok, true);
  assert.deepEqual(f.receipts(), {});
  assert.equal(fs.existsSync(f.plugin), false);
});
