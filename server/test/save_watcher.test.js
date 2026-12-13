'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { loadDataCatalog } = require('../catalog');
const { parseVodkaManifest, VodkaSaveWatcher } = require('../save_watcher');

function buildVodkaManifest(containerName, displayName, blobNames) {
  const parts = [];
  for (const str of [containerName, displayName, ...blobNames]) {
    const strBuf = Buffer.from(str, 'utf8');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32LE(strBuf.length, 0);
    parts.push(lenBuf, strBuf);
  }
  return Buffer.concat(parts);
}

test('only the latest committed story slot contributes progress, including on restart', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'story-slots-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [slot, time, hash] of [['SARC0001', 200, 'c1e908d2'], ['SARC0015', 100, 'aae49679']]) {
    const dir = path.join(root, slot + '~test', 'v1');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'manifest'), buildVodkaManifest(slot, 'Story', ['Save Game Data']));
    fs.writeFileSync(path.join(dir, '0'), JSON.stringify({ CodeSaveBlocks: [{ Name: 'dbf71c51',
      Data: { Discoverables: [{ DiscoverableType: 3, NameHashes: [hash], Flags: [1] }] } }] }));
    fs.utimesSync(path.join(dir, 'manifest'), time, time);
    fs.utimesSync(path.join(dir, '0'), time, time);
  }
  const watcher = new VodkaSaveWatcher();
  watcher.saveDirs = [root];
  await watcher.scanNow();
  assert.deepEqual([...watcher.knownHashes], ['c1e908d2']);
  assert.equal(watcher.lastExtendedProgress.inventoryUnavailable, true);
  assert.equal(watcher.getStatus().importStatus, 'partial', 'fixture lacks inventory data');
  const restarted = new VodkaSaveWatcher();
  restarted.saveDirs = [root];
  await restarted.scanNow();
  assert.deepEqual([...restarted.knownHashes], ['c1e908d2']);
  fs.utimesSync(path.join(root, 'SARC0015~test', 'v1', 'manifest'), 300, 300);
  await watcher.scanNow();
  assert.deepEqual([...watcher.knownHashes], ['aae49679']);
  fs.utimesSync(path.join(root, 'SARC0001~test', 'v1', 'manifest'), 400, 400);
  await watcher.scanNow();
  assert.deepEqual([...watcher.knownHashes], ['c1e908d2']);
  fs.utimesSync(path.join(root, 'SARC0015~test', 'v1', 'manifest'), 500, 500);
  const changed = new VodkaSaveWatcher();
  changed.saveDirs = [root];
  await changed.scanNow();
  assert.deepEqual([...changed.knownHashes], ['aae49679']);
});

test('parseVodkaManifest decodes VODKA length-prefixed container manifest', () => {
  const buf = buildVodkaManifest('SARC0015', '(Autosave) Day Release', [
    'Save Game Header',
    'Save Game Data',
  ]);
  const parsed = parseVodkaManifest(buf);
  assert.equal(parsed.containerName, 'SARC0015');
  assert.equal(parsed.displayName, '(Autosave) Day Release');
  assert.deepEqual(parsed.blobs, ['Save Game Header', 'Save Game Data']);
});

test('VodkaSaveWatcher copies save blobs read-only, ignores .new/.gone, and resolves hashes', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vodka-watcher-test-'));
  try {
    const containerDir = path.join(tmpRoot, 'saves', 'user0', 'SARC0015~deadbeef12345678');
    const v2Dir = path.join(containerDir, 'v2');
    const v3NewDir = path.join(containerDir, 'v3.new');
    const v1GoneDir = path.join(containerDir, 'v1.gone');

    fs.mkdirSync(v2Dir, { recursive: true });
    fs.mkdirSync(v3NewDir, { recursive: true });
    fs.mkdirSync(v1GoneDir, { recursive: true });

    const manifestBuf = buildVodkaManifest('SARC0015', 'Autosave', [
      'Save Game Header',
      'Save Game Data',
    ]);
    fs.writeFileSync(path.join(v2Dir, 'manifest'), manifestBuf);
    fs.writeFileSync(path.join(v2Dir, '0'), Buffer.from('header-stub'));

    // Minimal plaintext JSAV matching GTA VI CodeSaveBlocks structure
    const jsav = {
      CodeSaveBlocks: [
        {
          Name: '0xe4fcc5fa',
          Data: {
            bc515b02: {
              '2c99b768': ['0xfde58ff0', '0x2a396897'],
              cab27d5f: [5, 0],
            },
          },
        },
        {
          Name: '0xdee848ca',
          Data: {
            Data: [{ Id: '0x865ff13b', Status: 0x8be }],
          },
        },
        {
          Name: '0x940e954d',
          Data: {
            FlagState: [{ Name: '0x03aa7058', StateFlags: 0x80680 }],
          },
        },
        {
          Name: '0xdbf71c51',
          Data: {
            Discoverables: [
              {
                DiscoverableType: 3,
                NameHashes: ['0xaae49679'],
                Flags: [1],
              },
            ],
          },
        },
      ],
    };
    const jsavStr = JSON.stringify(jsav);
    fs.writeFileSync(path.join(v2Dir, '1'), jsavStr, 'utf8');

    // Staging / deleted dirs that watcher must NEVER touch or read
    fs.writeFileSync(path.join(v3NewDir, 'manifest'), Buffer.from('in-progress'));
    fs.writeFileSync(path.join(v1GoneDir, 'manifest'), Buffer.from('deleted'));

    const catalog = loadDataCatalog();
    const emitted = [];

    const watcher = new VodkaSaveWatcher({
      saveDirs: [tmpRoot],
      catalog,
      onProgress: (items, meta) => {
        emitted.push({ items, meta });
      },
    });

    watcher.saveDirs = [tmpRoot];
    await watcher.scanNow();

    assert.equal(emitted.length, 1);
    assert.equal(emitted[0].meta.source, 'save_parser');

    const byHash = new Map(emitted[0].items.map((i) => [i.hash, i]));
    assert.equal(byHash.get('fde58ff0')?.name, 'streetartaholtrashloc001');
    assert.equal(byHash.get('865ff13b')?.name, 'Ocean Beach Lab');
    assert.equal(byHash.get('03aa7058')?.name, 'ShoreFront - Ocean Beach');
    assert.equal(byHash.get('aae49679')?.name, 'Decker Crake');
    // Unfound collectible (stateFlags = 0) must not be emitted
    assert.equal(byHash.has('2a396897'), false);

    // Verify original VODKA files were never modified or deleted
    assert.equal(fs.existsSync(path.join(v3NewDir, 'manifest')), true);
    assert.equal(fs.existsSync(path.join(v1GoneDir, 'manifest')), true);
    assert.deepEqual(fs.readFileSync(path.join(v2Dir, 'manifest')), manifestBuf);
    assert.equal(fs.readFileSync(path.join(v2Dir, '1'), 'utf8'), jsavStr);

    // Second scan without file changes should emit nothing new
    await watcher.scanNow();
    assert.equal(emitted.length, 1);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('connect waits for an active scan and retries its cached result', async () => {
  const watcher = new VodkaSaveWatcher();
  watcher.saveDirs = [__dirname];
  watcher._discoverSaveTargets = (_, depth, targets) => targets.push({});
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let calls = 0;
  watcher._processTarget = async () => {
    if (watcher.fileFingerprints.has('slot')) return;
    if (++calls === 1) await gate;
    watcher.fileFingerprints.set('slot', calls);
  };
  const initial = watcher.scanNow();
  const refresh = watcher.refreshSave();
  release();
  await refresh;
  await initial;
  assert.equal(watcher.fileFingerprints.get('slot'), 2);
});
