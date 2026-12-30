'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const { StringDecoder } = require('string_decoder');
const encounterGroupIds = new Set(require('./reviewed_encounter_groups.json').groups.filter(g=>g.repeatable===false).map(g=>g.id));

const TITLE_ID = '7952987A';
const BRIDGE_SCRIPT = path.join(__dirname, 'save_parser_bridge.py');
const embeddedPython = path.resolve(__dirname, '../runtime/python/python.exe');
const defaultPython = process.env.PYTHON_EXE || (fs.existsSync(embeddedPython) ? embeddedPython : 'python');
const VERSION_DIR_RE = /^v([1-9][0-9]*)$/;
// Metadata identity, not only data size + write time. Covers atomic
// replacement and manifest-only publication without hashing every blob.
const fileRevision = st => [st.size,st.mtimeMs,st.ctimeMs,st.ino].join(':');
const validHoopVector = v => Array.isArray(v) && v.length <= 100 &&
  v.every(n => Number.isInteger(n) && n >= 0 && n < 100) && new Set(v).size === v.length;

/**
 * Parse VODKA XGameSave binary manifest:
 * Sequence of (u32 LE length, UTF-8 bytes): [containerName, displayName, ...blobNames]
 */
function parseVodkaManifest(buf) {
  const strings = [];
  let offset = 0;
  while (offset < buf.length) {
    if (offset + 4 > buf.length) return null;
    const len = buf.readUInt32LE(offset);
    offset += 4;
    if (offset + len > buf.length) return null;
    strings.push(buf.subarray(offset, offset + len).toString('utf8'));
    offset += len;
  }
  if (strings.length < 2) return null;
  return {
    containerName: strings[0],
    displayName: strings[1],
    blobs: strings.slice(2),
  };
}

/**
 * Discover default VODKA save directories per:
 *   - vendor/vodka/crates/larp-core/src/config.rs
 *   - vendor/vodka/launcher/src-tauri/src/config.rs
 */
function discoverVodkaSaveDirs(extraDirs = []) {
  const candidates = [];

  for (const dir of extraDirs) {
    if (dir && typeof dir === 'string') candidates.push(dir);
  }
  if (process.env.VODKA_SAVE_DIR) {
    candidates.push(process.env.VODKA_SAVE_DIR);
  }
  if (process.env.LARP_DATA_DIR) {
    candidates.push(path.join(process.env.LARP_DATA_DIR, TITLE_ID));
  }
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, 'larp', 'data', TITLE_ID));
    candidates.push(path.join(process.env.LOCALAPPDATA, 'victory', 'data', TITLE_ID));
  }
  if (process.env.VICTORY_DIR) {
    candidates.push(path.join(process.env.VICTORY_DIR, 'data', TITLE_ID));
  }
  if (process.env.VODKA_DIR) {
    candidates.push(path.join(process.env.VODKA_DIR, 'data', TITLE_ID));
  }
  if (process.env.LARP_GAME_DIR) {
    candidates.push(path.join(process.env.LARP_GAME_DIR, 'data', TITLE_ID));
  }
  // Repo-local vendor/vodka fallback if user runs from workspace
  candidates.push(path.resolve(__dirname, '..', 'vendor', 'vodka', 'data', TITLE_ID));

  const seen = new Set();
  const unique = [];
  for (const dir of candidates) {
    const resolved = path.resolve(dir);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(resolved);
    }
  }
  return unique;
}

/**
 * Copy a file safely into a temporary directory before reading/parsing.
 * Never opens original files for writing and never modifies source folders.
 */
function copyToTemp(srcFile, tempDir, targetName) {
  const dest = path.join(tempDir, targetName);
  fs.copyFileSync(srcFile, dest);
  return dest;
}

function runParserBridge(tempFilePath, options = {}) {
  return new Promise((resolve) => {
    const pythonExe = options.pythonExe || defaultPython;
    const args = [BRIDGE_SCRIPT, tempFilePath];
    if (options.keysPath) {
      args.push('--keys', options.keysPath);
    }
    execFile(
      pythonExe,
      args,
      { timeout: options.timeoutMs || 15000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          resolve({
            ok: false,
            error: `save_parser_bridge failed: ${err.message}${stderr ? ` (${stderr.trim()})` : ''}`,
            items: [],
          });
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim());
          resolve(parsed);
        } catch (parseErr) {
          resolve({
            ok: false,
            error: `Invalid JSON from save_parser_bridge: ${parseErr.message}`,
            items: [],
          });
        }
      }
    );
  });
}

class PersistentParserBridge {
  constructor(options = {}) {
    this.pythonExe = options.pythonExe || defaultPython;
    this.proc = null;
    this.buf = '';
    this.nextId = 1;
    this.pending = new Map();
    this.stopped = false;
    this._onProcExit = () => this.stopProcOnly();
  }

  _setIdleRef(active) {
    const child = this.proc;
    if (!child) return;
    if (active) {
      child.ref?.();
      child.stdin?.ref?.();
      child.stdout?.ref?.();
      child.stderr?.ref?.();
    } else {
      child.unref?.();
      child.stdin?.unref?.();
      child.stdout?.unref?.();
      child.stderr?.unref?.();
    }
  }

  _ensureProcess() {
    if (this.stopped) return null;
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) {
      return this.proc;
    }
    try {
      const child = spawn(this.pythonExe, [BRIDGE_SCRIPT, '--daemon'], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.proc = child;
      this.buf = '';
      process.off('exit', this._onProcExit);
      process.once('exit', this._onProcExit);
      if (child.stdout) {
        const decoder = new StringDecoder('utf8');
        child.stdout.on('data', (chunk) => {
          if (this.proc !== child) return; // obsolete output cannot corrupt another generation
          this.buf += decoder.write(chunk);
          let nl;
          while ((nl = this.buf.indexOf('\n')) !== -1) {
            const line = this.buf.slice(0, nl).trim();
            this.buf = this.buf.slice(nl + 1);
            if (!line) continue;
            try {
              const msg = JSON.parse(line);
              const entry = this.pending.get(msg.id);
              if (entry) {
                clearTimeout(entry.timer);
                this.pending.delete(msg.id);
                if (this.pending.size === 0) this._setIdleRef(false);
                entry.resolve(msg.result || { ok: false, error: 'Empty daemon response', items: [] });
              }
            } catch {
              // ignore non-JSON line
            }
          }
        });
      }
      if (child.stderr) {
        child.stderr.on('data', () => {});
      }
      const failPending = () => {
        if (this.proc === child) this.proc = null;
        for (const [id, entry] of this.pending) {
          if (entry.child !== child) continue;
          clearTimeout(entry.timer);
          this.pending.delete(id);
          entry.resolve(null);
        }
      };
      child.on('error', failPending);
      child.on('exit', failPending);
      // The process may exit just as stdin.write is queued. Stream errors
      // (notably EPIPE) are independent EventEmitter errors; handle them on
      // their own generation rather than allowing a process-wide exception.
      for (const pipe of [child.stdin,child.stdout,child.stderr]) {
        pipe?.on('error', () => this.stopProcOnly(child));
      }
      return child;
    } catch {
      this.proc = null;
      return null;
    }
  }

  async parse(tempFilePath, keysPath, timeoutMs = 15000) {
    if (this.stopped) return null;
    const child = this._ensureProcess();
    if (!child || !child.stdin || child.stdin.destroyed) return null;
    const id = this.nextId++;
    const payload = JSON.stringify({ id, save_file: tempFilePath, keys: keysPath || null }) + '\n';
    this._setIdleRef(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.stopProcOnly(child);
        resolve(null);
      }, timeoutMs);
      this.pending.set(id, { resolve, timer, child });
      try {
        child.stdin.write(payload, 'utf8');
      } catch {
        clearTimeout(timer);
        this.pending.delete(id);
        this.stopProcOnly(child);
        resolve(null);
      }
    });
  }

  stopProcOnly(child = this.proc) {
    if (!child) return;
    if (this.proc === child) {
      process.off('exit', this._onProcExit);
      this.proc = null;
    }
    // Settle only this generation. A delayed exit/error from it cannot cancel
    // a request that has already started in a replacement process.
    for (const [id, entry] of this.pending) {
      if (entry.child !== child) continue;
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.resolve(null);
    }
    try { child.stdin?.end(); } catch {}
    try { child.kill(); } catch {}
  }

  stop() {
    this.stopped = true;
    this.stopProcOnly();
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.resolve(null);
    }
    this.pending.clear();
  }
}

/**
 * Read-only VODKA save watcher.
 * Polls configured/discovered save folders, copies committed save blobs to a
 * temporary directory before parsing, and emits newly discovered progress items.
 */
class VodkaSaveWatcher {
  constructor(options = {}) {
    this.saveDirs = Array.isArray(options.saveDirs) ? [...options.saveDirs] : discoverVodkaSaveDirs();
    this.onSlotChanged = options.onSlotChanged || (() => {});
    this.slotId = null;
    this.lastSelectedMtime = -Infinity;
    this.lastSelectedVersion = null;
    this.hasCompleteSnapshot = false;
    this.pollIntervalMs = options.pollIntervalMs || 5000;
    this.keysPath = options.keysPath || process.env.GTA6_SAVE_KEYS || null;
    this.pythonExe = options.pythonExe || defaultPython;
    this.persistentParser = Boolean(options.persistentParser);
    this.catalog = options.catalog || null;
    this.onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};
    this.onSaveParsed = typeof options.onSaveParsed === 'function' ? options.onSaveParsed : () => {};

    this.fileFingerprints = new Map();
    this.manifestCache = new Map();
    this.knownHashes = new Set();
    this.tableSnapshot = null;
    this._parserDaemon = new PersistentParserBridge({ pythonExe: this.pythonExe });
    this.lastScanAt = null;
    this.importStatus = 'waiting';
    this.lastSaveHeader = null;
    this.lastChecklist = null;
    this.lastGangDetails = {};
    this.lastExploredRegions = null;
    this.lastExtendedProgress = null;
    this._timer = null;
    this.activeScan = null;
    this.stopped = false;
    this.lifecycle = 0;
  }

  start() {
    if (this._timer) return;
    if (this.stopped) {
      this.stopped = false;
      this._parserDaemon = new PersistentParserBridge({pythonExe:this.pythonExe});
    }
    const generation = this.lifecycle;
    const initial = () => {
      if (this.stopped || this.lifecycle !== generation) return;
      this.scanNow().catch((err) => console.warn(`[save_watcher] Initial scan error: ${err.message}`));
    };
    if (this.activeScan) this.activeScan.then(initial,initial);
    else initial();
    this._timer = setInterval(() => {
      this.scanNow().catch((err) => {
        console.warn(`[save_watcher] Periodic scan error: ${err.message}`);
      });
    }, this.pollIntervalMs);
    if (typeof this._timer.unref === 'function') {
      this._timer.unref();
    }
  }

  stop() {
    this.stopped = true;
    ++this.lifecycle;
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
    if (this._parserDaemon) {
      this._parserDaemon.stop();
    }
  }

  getStatus() {
    return {
      watchedDirs: this.saveDirs.map((dir) => ({
        path: dir,
        exists: fs.existsSync(dir),
      })),
      lastScanAt: this.lastScanAt,
      importStatus: this.importStatus,
      knownHashCount: this.knownHashes.size,
      lastSaveHeader: this.lastSaveHeader,
      lastChecklist: this.lastChecklist,
    };
  }

  /**
   * Recursively discover committed VODKA container blobs and standalone save files.
   * Strictly skips any `.new` or `.gone` directories/files and never mutates anything.
   */
  _discoverSaveTargets(rootDir, depth = 0, results = []) {
    if (depth > 6 || !fs.existsSync(rootDir)) return results;

    let entries;
    try {
      entries = fs.readdirSync(rootDir, { withFileTypes: true });
    } catch {
      return results;
    }

    // Do not let a higher, half-written vN hide the last committed version.
    const versions = entries.filter(e => e.isDirectory() && VERSION_DIR_RE.test(e.name))
      .map(e => ({ name: e.name, n: Number(e.name.slice(1)) }))
      .filter(e => Number.isSafeInteger(e.n)).sort((a, b) => b.n - a.n);
    const isStory = /^SARC[0-9]+(?:~|$)/i.test(path.basename(rootDir));
    if (isStory) {
      let incomplete = !versions.length;
      for (const { name, n } of versions) {
        const versionDir = path.join(rootDir, name);
        const target = { kind: 'vodka_container', containerDir: rootDir,
          versionDir, version: n, manifestPath: path.join(versionDir, 'manifest') };
        if (this._containerBlob(target)) {
          if (incomplete) results.push({ kind: 'incomplete_story', containerDir: rootDir });
          results.push(target);
          return results;
        }
        incomplete = true;
      }
      results.push({ kind: 'incomplete_story', containerDir: rootDir });
      if (versions.length) return results;
    }

    for (const entry of entries) {
      if (entry.name.endsWith('.new') || entry.name.endsWith('.gone')) {
        continue;
      }
      const fullPath = path.join(rootDir, entry.name);
      if (entry.isDirectory()) {
        // Version internals of non-story containers are not standalone saves.
        if (VERSION_DIR_RE.test(entry.name) && fs.existsSync(path.join(fullPath, 'manifest'))) continue;
        this._discoverSaveTargets(fullPath, depth + 1, results);
      } else if (entry.isFile()) {
        const lower = entry.name.toLowerCase();
        if (
          lower === 'save game data' ||
          lower.endsWith('.jsav') ||
          lower.endsWith('.asav') ||
          lower.endsWith('.sav') ||
          lower.endsWith('.jsav.json')
        ) {
          results.push({
            kind: 'direct_file',
            filePath: fullPath,
          });
        }
      }
    }

    return results;
  }

  _containerBlob(target) {
    // Metadata only is cached. Recheck the named data file: a manifest can
    // become visible one poll before the writer publishes the numbered blob.
    const cacheKey = target.containerDir + '|v' + target.version;
    let temp;
    try {
      const mst = fs.lstatSync(target.manifestPath, { throwIfNoEntry: false });
      if (!mst?.isFile() || !mst.size || mst.size > 1024 * 1024) return null;
      const manifestFp = fileRevision(mst);
      let hit = this.manifestCache.get(cacheKey);
      if (!hit || hit.manifestFp !== manifestFp) {
        temp = fs.mkdtempSync(path.join(os.tmpdir(), 'loot-goblin-manifest-'));
        const copied = copyToTemp(target.manifestPath, temp, 'manifest');
        const manifest = parseVodkaManifest(fs.readFileSync(copied));
        const again = fs.lstatSync(target.manifestPath, { throwIfNoEntry: false });
        if (!again?.isFile() || fileRevision(again)!==manifestFp) return null;
        if (!manifest || !manifest.blobs.length) return null;
        const namedEntries = manifest.blobs.map((b,i)=>b.toLowerCase()==='save game data'?i:-1).filter(i=>i>=0);
        // Story containers require a unique data blob. A header or two data
        // names cannot prove which snapshot is complete.
        if (namedEntries.length > 1 || (/^SARC[0-9]+(?:~|$)/i.test(path.basename(target.containerDir)) && namedEntries.length !== 1)) return null;
        const named = namedEntries[0] ?? -1;
        hit = { manifestFp, named, count: manifest.blobs.length,
          label: manifest.containerName + ' (v' + target.version + ')' };
        this.manifestCache.set(cacheKey, hit);
      }
      const blob = i => fs.lstatSync(path.join(target.versionDir, String(i)), { throwIfNoEntry: false });
      let idx = hit.named;
      if (idx >= 0) {
        const st = blob(idx);
        if (!st?.isFile() || !st.size) return null;
      } else {
        let max = 0;
        for (let i = 0; i < hit.count; i++) {
          const st = blob(i);
          if (st?.isFile() && st.size > max) { idx = i; max = st.size; }
        }
        if (idx < 0) return null;
      }
      return { blobSrcPath: path.join(target.versionDir, String(idx)),
        fingerprintKey: cacheKey + '|' + idx, label: hit.label, manifestFp };
    } catch { return null; }
    finally { if (temp) { try { fs.rmSync(temp, { recursive: true, force: true }); } catch {} } }
  }

  async _processTarget(target, beforeApply = () => {}, generation = this.lifecycle) {
    const active = () => !this.stopped && this.lifecycle === generation;
    if (!active()) return null;
    const source = target.kind === 'vodka_container' ? this._containerBlob(target) : {
      blobSrcPath: target.filePath, fingerprintKey: target.filePath, label: path.basename(target.filePath)
    };
    if (!source) return null;
    const { blobSrcPath, fingerprintKey, label, manifestFp } = source;
    const revision = st => fileRevision(st) + '|' + (manifestFp || '');

    // Fast pre-check BEFORE touching %TEMP% so idle polling creates zero disk churn
    if (blobSrcPath && fingerprintKey) {
      const preStat = fs.statSync(blobSrcPath, { throwIfNoEntry: false });
      if (preStat && preStat.isFile()) {
        const preFp = revision(preStat);
        if (this.fileFingerprints.get(fingerprintKey) === preFp) {
          return null;
        }
      }
    }

    const tempDir = fs.mkdtempSync(
      path.join(os.tmpdir(), `loot-goblin-save-${crypto.randomBytes(4).toString('hex')}-`)
    );

    try {
      let stat;
      try {
        stat = fs.statSync(blobSrcPath);
      } catch {
        return null;
      }

      const fp = revision(stat);
      if (this.fileFingerprints.get(fingerprintKey) === fp) {
        return null;
      }

      // Match Save Garage's MAX_FILE before allocating a temporary copy.
      if (stat.size > 32 * 1024 * 1024) {
        this.fileFingerprints.set(fingerprintKey, fp);
        this.importStatus = 'error';
        return null;
      }

      // Copy save blob to isolated temp directory BEFORE invoking parser
      const readStarted = {wall:Date.now(), tick:performance.now()};
      const copiedBlob = copyToTemp(blobSrcPath, tempDir, 'save_blob.bin');
      const useDaemon = Boolean(this._timer || this.persistentParser);
      let parsed = (useDaemon && this._parserDaemon)
        ? await this._parserDaemon.parse(copiedBlob, this.keysPath)
        : null;
      if (!active()) return null;
      if (!parsed) {
        parsed = await runParserBridge(copiedBlob, {
          pythonExe: this.pythonExe,
          keysPath: this.keysPath,
        });
      }

      if (!active()) return null;
      if (!parsed || !parsed.ok) {
        this.importStatus = 'error';
        return { label, parsed };
      }

      // Files can move or be replaced while the parser is working. Do not
      // publish preliminary data under a new slot (or clear the previous one).
      const again = fs.statSync(blobSrcPath, { throwIfNoEntry: false });
      if (!again?.isFile() || revision(again) !== fp) return null;
      if (target.kind === 'vodka_container') {
        const current = this._containerBlob(target);
        if (current?.blobSrcPath !== blobSrcPath || current.manifestFp !== manifestFp) return null;
      }
      const apply = beforeApply(parsed) !== false;
      this.fileFingerprints.set(fingerprintKey, fp);
      if (!apply) {
        // Report an unreadable new save without assigning its header to the
        // previous slot or clearing the last complete progress snapshot.
        this.importStatus = parsed.importStatus || 'header_only';
        return null;
      }
      // A header describes the save, not its progress. Keep the last complete
      // state for this slot; resetSlot already removed all previous-slot data.
      // Do not run full-snapshot reconciliation or first-import notifications.
      if (parsed.headerOnly) {
        this.importStatus = parsed.importStatus || 'header_only';
        this.lastSaveHeader = parsed.header || null;
        return { label, parsed, newItems: [] };
      }
      this.hasCompleteSnapshot = true;
      this.importStatus = (parsed.extendedProgress?.compendiumUnavailable || parsed.extendedProgress?.inventoryUnavailable) ? 'partial' : 'ready';
      this.lastSaveHeader = parsed.header || null;
      const { savedContainers, encounterFamilies, _authority, ...publicProgress } = parsed.extendedProgress || {};
      const continuing = _authority?.format === 'indexed' && this.tableSnapshot?.format === 'indexed';
      // Reusing the last complete vector must not roll back a later live score.
      const formatChanged = this.tableSnapshot && this.tableSnapshot.format !== _authority?.format;
      const freshHoops = validHoopVector(publicProgress.scoredHoops);
      const hoopRevision = fingerprintKey + '|' + fp;
      const repeatedHoops = continuing && this.tableSnapshot.hoopRevision === hoopRevision;
      const hoopBoundary = formatChanged || (freshHoops && !repeatedHoops) ? readStarted : null;
      this.lastChecklist = continuing ? this._updateChecklist(parsed.checklist) : parsed.checklist || null;
      if (!continuing || Object.hasOwn(_authority.tables, 'gang_operation')) {
        this.lastGangDetails = parsed.gangDetails || {};
      }
      let items = parsed.items || [];
      const freshActivities = [];
      if (_authority) {
        items = this._applyTables(_authority, items, publicProgress);
        if (freshHoops) this.tableSnapshot.hoopRevision = hoopRevision;
        if (_authority.format === 'indexed') {
          // Only individually validated activity rows can revoke live proof.
          // Re-reading the same committed blob is not a newer observation.
          this.tableSnapshot.activityRevisions ??= new Map();
          for (const [table, hashes] of Object.entries(_authority.tables)) {
            const key = /^(stunts|raceTrials|meditations)\/([0-9a-f]{8})$/.exec(table);
            if (!key || !Array.isArray(hashes) || (hashes.length !== 0 &&
                (hashes.length !== 1 || hashes[0] !== key[2]))) continue;
            if (this.tableSnapshot.activityRevisions.get(table) === hoopRevision) continue;
            this.tableSnapshot.activityRevisions.set(table, hoopRevision);
            freshActivities.push({category:key[1], hash:key[2], complete:hashes.length===1});
          }
        }
      } else {
        this.tableSnapshot = null;
        delete publicProgress.encounterGroupStates;
        delete publicProgress.playlistCompletion;
        delete publicProgress.cardSetsCompleted;
        delete publicProgress.flamingosCompleted;
      }
      if (_authority?.format === 'indexed' && _authority.readers.includes('regions')) {
        this._updateRegions(parsed.exploredRegions, _authority.visits);
      } else if (!continuing) {
        this.lastExploredRegions = parsed.exploredRegions || null;
      }
      this.lastExtendedProgress = parsed.extendedProgress ? publicProgress : null;
      this.knownHashes.clear();

      const newItems = [];
      for (const rawItem of items) {
        const h = rawItem.hash;
        if (!h || this.knownHashes.has(h)) continue;
        this.knownHashes.add(h);

        const resolved = this.catalog ? this.catalog.lookupHash(h) : null;
        newItems.push({
          hash: h,
          name: (resolved && resolved.name) || rawItem.name || h,
          category: ({ vehicle: 'vehicles', vehicles: 'vehicles', collectible: 'collectibles',
            gang_operation: 'gang_operations', robbery: 'robberies', robbery_location: 'robberies', weapons: 'weapons' })[rawItem.category]
            || rawItem.category || 'unknown',
          itemType: (resolved && resolved.type) || rawItem.category || 'unknown',
          source: 'save_parser',
          saveLabel: label,
          detectedAt: Date.now(),
        });
      }

      if (newItems.length > 0) {
        this.onProgress(newItems, {
          source: 'save_parser',
          saveLabel: label,
          header: parsed.header || null,
          checklist: this.lastChecklist,
        });
      }

      this.onSaveParsed({
        label,
        format: parsed.format,
        headerOnly: Boolean(parsed.headerOnly),
        header: parsed.header || null,
        checklist: this.lastChecklist,
        // Fresh validated raw summary (not the merged same-slot history).
        freshChecklist: parsed.checklist || null,
        hoopBoundary,
        freshActivities,
        activityBoundary: readStarted,
        gangDetails: this.lastGangDetails,
        exploredRegions: this.lastExploredRegions,
        extendedProgress: this.lastExtendedProgress,
        // Complete parser snapshots already reconciled optional evidence with
        // the current slot and source format. Do not retain it a second time.
        encounterGroupStatesAuthoritative: true,
        savedContainers,
        encounterFamilies,
        newItemCount: newItems.length,
        totalParsedItems: (parsed.items || []).length,
      });

      return { label, parsed, newItems };
    } finally {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // Best-effort temp cleanup
      }
    }
  }

  _updateRegions(next, flags) {
    // A region may be revealed without being visited. Only remember actual
    // visits across missing STATS rows, never carry forward revealed-only pins.
    const visits = this.tableSnapshot.visits;
    const visible = new Map(next.visited.map(row => [row.slug, row]));
    for (const [slug, value] of Object.entries(flags)) {
      if (value) visits.set(slug, visible.get(slug));
      else visits.delete(slug);
    }
    for (const [slug, row] of visits) if (!visible.has(slug)) visible.set(slug, row);
    this.lastExploredRegions = {...next, visited:[...visible.values()], visitedSlugs:[...visits.keys()], visitedCount:visits.size};
  }

  _updateChecklist(next) {
    if (!next) return this.lastChecklist;
    if (!this.lastChecklist) return next;
    const previous = new Map(this.lastChecklist.lines.map(line => [line.key, line]));
    return {
      ...next,
      overall: next.overall?.stored == null ? this.lastChecklist.overall : next.overall,
      lines: next.lines.map(line => line.value == null ? previous.get(line.key) ?? line : line),
    };
  }

  _applyTables({format, tables, groups, sources, readers}, items, progress) {
    // Keep only the most recent report from each independently published table.
    // Empty lists replace earlier positives. Never revive data across slot changes.
    const previous = this.tableSnapshot?.format === format ? this.lastExtendedProgress : null;
    if (!previous) this.tableSnapshot = {format, rows:new Map(), sources:{}, visits:new Map()};
    const snapshot = this.tableSnapshot;
    const byHash = new Map(items.map(item => [item.hash, item]));
    for (const [table, hashes] of Object.entries(tables)) {
      snapshot.rows.set(table, hashes.map(hash => byHash.get(hash)).filter(Boolean));
    }
    if (previous?.collection) {
      progress.collection ??= {};
      for (const [group, rows] of Object.entries(previous.collection)) {
        if (groups.includes(group)) continue;
        progress.collection[group] = rows;
        if (group === 'animals') progress.animals = previous.animals;
      }
      if (!groups.includes('vehicles')) progress.standouts = previous.standouts;
    }
    if (format === 'indexed') {
      // A missing/malformed optional group reader does not erase the last
      // exact observation in this active slot. Never carry it across a slot
      // or source format change, and never treat absence as not-found.
      const groupStates = Object.create(null);
      for (const observed of [previous?.encounterGroupStates,progress.encounterGroupStates]) {
        if (!observed || typeof observed!=='object' || Array.isArray(observed)) continue;
        for (const [id,status] of Object.entries(observed)) if (encounterGroupIds.has(id) && (status===1||status===2)) groupStates[id]=status;
      }
      if (Object.keys(groupStates).length) progress.encounterGroupStates=groupStates;
      else delete progress.encounterGroupStates;
      // Each playlist verdict was evaluated from all required keys in one
      // indexed snapshot; never union loose flags, other formats or slots.
      const playlists=Object.create(null);
      for(const report of [previous?.playlistCompletion,progress.playlistCompletion]) {
        if(!report||typeof report!=='object'||Array.isArray(report))continue;
        for(const key of ['sniper','vault']) if(report[key]===0||report[key]===1)playlists[key]=report[key];
      }
      if(Object.keys(playlists).length)progress.playlistCompletion=playlists;
      else delete progress.playlistCompletion;
      const cardSets = [progress.cardSetsCompleted, previous?.cardSetsCompleted].find(
        n=>Number.isInteger(n)&&n>=0&&n<=18);
      if(cardSets===undefined)delete progress.cardSetsCompleted;
      else progress.cardSetsCompleted=cardSets;
      const flamingos=[progress.flamingosCompleted,previous?.flamingosCompleted].find(
        n=>Number.isInteger(n)&&n>=0&&n<=125);
      if(flamingos===undefined)delete progress.flamingosCompleted;
      else progress.flamingosCompleted=flamingos;
      const hoopVector=[progress.scoredHoops,previous?.scoredHoops].find(validHoopVector);
      if(hoopVector===undefined)delete progress.scoredHoops;
      else progress.scoredHoops=hoopVector;
      // These totals have independent sources. Replace each source
      // before deduplication so an explicit clear can actually remove an item.
      Object.assign(snapshot.sources, sources);
      const {garage=[], presets=[], inventory_jason=[], inventory_lucia=[], weapons=[]} = snapshot.sources;
      progress.standouts = [...new Set([...garage, ...presets])].sort();
      progress.weapons = [...new Set([...weapons, ...inventory_jason, ...inventory_lucia])];
      if (previous && !Object.hasOwn(tables, 'vehicles')) progress.vehicles = previous.vehicles;
      if (previous && !Object.hasOwn(tables, 'collectible')) progress.unnamedCollectibles = previous.unnamedCollectibles;
      if (previous?.story && progress.storyUnavailable) progress.story = previous.story;
      if (previous && !readers.includes('sideMissions')) {
        progress.sideMissions = previous.sideMissions;
        progress.skunkApeCompleted = previous.skunkApeCompleted;
      }
    } else {delete progress.encounterGroupStates;delete progress.playlistCompletion;delete progress.cardSetsCompleted;delete progress.flamingosCompleted;}
    return [...snapshot.rows.values()].flat();
  }

  resetSlot(slotId) {
    const previousSlot = this.slotId;
    this.slotId = slotId;
    this.lastSelectedMtime = -Infinity;
    this.lastSelectedVersion = null;
    this.hasCompleteSnapshot = false;
    this.fileFingerprints.clear();
    this.tableSnapshot = null;
    if (this.manifestCache) this.manifestCache.clear();
    this.knownHashes.clear();
    this.lastSaveHeader = this.lastChecklist = this.lastExploredRegions = this.lastExtendedProgress = null;
    this.lastGangDetails = {};
    this.importStatus = 'waiting';
    this.onSlotChanged(previousSlot);
  }

  async setDirectory(dir) {
    while (this.activeScan) await this.activeScan;
    this.saveDirs = dir ? [dir] : [];
    this.resetSlot(null);
    if (dir) await this.scanNow();
  }

  async refreshSave() {
    while (this.activeScan) await this.activeScan;
    this.fileFingerprints.clear();
    if (this.manifestCache) this.manifestCache.clear();
    return this.scanNow();
  }

  async scanNow() {
    if (this.stopped) return [];
    if (this.activeScan) return this.activeScan;
    this.activeScan = this._scanTargets(this.lifecycle);
    try {
      return await this.activeScan;
    } finally {
      this.activeScan = null;
    }
  }

  async _scanTargets(generation = this.lifecycle) {
    const processed = [];
    const targets = [];
    for (const dir of this.saveDirs) {
      if (fs.existsSync(dir)) {
        this._discoverSaveTargets(dir, 0, targets);
      }
    }
    // Slot numbers are not chronological. Never merge a completed run into a new game.
    const story = targets.filter(t => t.kind === 'vodka_container' &&
      /^SARC[0-9]+(?:~|$)/i.test(path.basename(t.containerDir)));
    const candidates = story.length ? story : targets.filter(t => t.kind !== 'incomplete_story' && t.kind !== 'vodka_container');
    const slotKey = file => file && crypto.createHash('sha256').update(path.resolve(file)).digest('hex');
    let latest = null;
    let nextSlot = null;
    let newest = -Infinity;
    let tied = false;
    for (const target of candidates) {
      const file = target.manifestPath || target.filePath;
      const time = file ? fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs : 0;
      if (time === undefined) continue;
      const slot = slotKey(target.containerDir || target.filePath);
      if (this.slotId) {
        // A commit can temporarily remove the data, version, or entire slot.
        // Older files and ties cannot prove another playthrough was written.
        if (slot !== this.slotId && time <= this.lastSelectedMtime) continue;
        if (slot === this.slotId && this.lastSelectedVersion !== null &&
            target.version < this.lastSelectedVersion) continue;
      }
      if (time > newest) {
        latest = target;
        nextSlot = slot;
        newest = time;
        tied = false;
      } else if (time === newest && slot !== nextSlot) {
        // Keep the already active playthrough on a tie; with no uniquely
        // newest slot, do not choose a different one by filesystem order.
        if (this.slotId && slot === this.slotId) {
          latest = target;
          nextSlot = slot;
          tied = false;
        } else if (nextSlot !== this.slotId) {
          tied = true;
        }
      }
    }
    if (latest && !tied) {
      // Commit slot changes only when the new snapshot is actually usable.
      const result = await this._processTarget(latest, (parsed) => {
        if (parsed?.headerOnly && this.hasCompleteSnapshot && this.slotId !== nextSlot) return false;
        if (this.slotId !== nextSlot) this.resetSlot(nextSlot);
        this.lastSelectedMtime = Math.max(this.lastSelectedMtime, newest);
        this.lastSelectedVersion = latest.version ?? null;
      },generation);
      if (result) processed.push(result);
    }
    // No eligible candidate is a publication gap, not an explicit reset.
    // setDirectory/resetSlot clear the selection when requested.
    this.lastScanAt = new Date().toISOString();
    return processed;
  }
}

module.exports = {
  TITLE_ID,
  validHoopVector,
  defaultPython,
  parseVodkaManifest,
  discoverVodkaSaveDirs,
  runParserBridge,
  VodkaSaveWatcher,
};
