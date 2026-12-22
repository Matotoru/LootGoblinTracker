'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');

const TITLE_ID = '7952987A';
const BRIDGE_SCRIPT = path.join(__dirname, 'save_parser_bridge.py');
const embeddedPython = path.resolve(__dirname, '../runtime/python/python.exe');
const defaultPython = process.env.PYTHON_EXE || (fs.existsSync(embeddedPython) ? embeddedPython : 'python');
const VERSION_DIR_RE = /^v([1-9][0-9]*)$/;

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
        child.stdout.on('data', (chunk) => {
          this.buf += chunk.toString('utf8');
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
        for (const [, entry] of this.pending) {
          clearTimeout(entry.timer);
          entry.resolve(null);
        }
        this.pending.clear();
      };
      child.on('error', failPending);
      child.on('exit', failPending);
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
        this.stopProcOnly();
        resolve(null);
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      try {
        child.stdin.write(payload, 'utf8');
      } catch {
        clearTimeout(timer);
        this.pending.delete(id);
        this.stopProcOnly();
        resolve(null);
      }
    });
  }

  stopProcOnly() {
    process.off('exit', this._onProcExit);
    if (this.proc) {
      try {
        this.proc.stdin?.end();
      } catch {
        // ignore
      }
      try {
        this.proc.kill();
      } catch {
        // ignore
      }
      this.proc = null;
    }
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
  }

  start() {
    if (this._timer) return;
    this.scanNow().catch((err) => {
      console.warn(`[save_watcher] Initial scan error: ${err.message}`);
    });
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

    // Check if this directory is a VODKA container containing v<N> committed versions
    let highestVersion = 0;
    let highestDir = null;
    for (const entry of entries) {
      if (entry.name.endsWith('.new') || entry.name.endsWith('.gone')) {
        continue;
      }
      if (entry.isDirectory()) {
        const match = VERSION_DIR_RE.exec(entry.name);
        if (match) {
          const num = parseInt(match[1], 10);
          if (num > highestVersion) {
            highestVersion = num;
            highestDir = path.join(rootDir, entry.name);
          }
        }
      }
    }

    if (highestDir) {
      const manifestPath = path.join(highestDir, 'manifest');
      if (fs.existsSync(manifestPath)) {
        results.push({
          kind: 'vodka_container',
          containerDir: rootDir,
          versionDir: highestDir,
          version: highestVersion,
          manifestPath,
        });
      }
      return results;
    }

    for (const entry of entries) {
      if (entry.name.endsWith('.new') || entry.name.endsWith('.gone')) {
        continue;
      }
      const fullPath = path.join(rootDir, entry.name);
      if (entry.isDirectory()) {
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

  async _processTarget(target) {
    let blobSrcPath = null;
    let fingerprintKey = null;
    let label = null;
    let cachedManifest = null;
    let manifestCacheKey = null;
    let manifestFp = null;

    if (target.kind === 'vodka_container') {
      const mst = fs.statSync(target.manifestPath, { throwIfNoEntry: false });
      if (!mst || !mst.isFile()) return null;
      manifestFp = `${mst.size}:${mst.mtimeMs}`;
      manifestCacheKey = `${target.containerDir}|v${target.version}`;
      const hit = this.manifestCache.get(manifestCacheKey);
      if (hit && hit.manifestFp === manifestFp) {
        cachedManifest = hit;
        blobSrcPath = path.join(target.versionDir, String(hit.blobIdx));
        fingerprintKey = `${manifestCacheKey}|${hit.blobIdx}`;
        label = hit.label;
      }
    } else {
      blobSrcPath = target.filePath;
      fingerprintKey = target.filePath;
      label = path.basename(target.filePath);
    }

    // Fast pre-check BEFORE touching %TEMP% so idle polling creates zero disk churn
    if (blobSrcPath && fingerprintKey) {
      const preStat = fs.statSync(blobSrcPath, { throwIfNoEntry: false });
      if (preStat && preStat.isFile()) {
        const preFp = `${preStat.size}:${preStat.mtimeMs}`;
        if (this.fileFingerprints.get(fingerprintKey) === preFp) {
          return null;
        }
      }
    }

    const tempDir = fs.mkdtempSync(
      path.join(os.tmpdir(), `loot-goblin-save-${crypto.randomBytes(4).toString('hex')}-`)
    );

    try {
      if (target.kind === 'vodka_container' && !cachedManifest) {
        // Always copy manifest to temp before reading
        const copiedManifest = copyToTemp(target.manifestPath, tempDir, 'manifest');
        const manifestBuf = fs.readFileSync(copiedManifest);
        const manifest = parseVodkaManifest(manifestBuf);
        if (!manifest || manifest.blobs.length === 0) return null;

        // Prefer "Save Game Data", otherwise pick the largest blob
        let blobIdx = manifest.blobs.findIndex(
          (b) => b.toLowerCase() === 'save game data'
        );
        if (blobIdx === -1) {
          let maxSize = -1;
          for (let i = 0; i < manifest.blobs.length; i++) {
            const candidatePath = path.join(target.versionDir, String(i));
            try {
              const st = fs.statSync(candidatePath);
              if (st.isFile() && st.size > maxSize) {
                maxSize = st.size;
                blobIdx = i;
              }
            } catch {
              // Incomplete version; skip
            }
          }
        }
        if (blobIdx === -1) return null;

        blobSrcPath = path.join(target.versionDir, String(blobIdx));
        if (!fs.existsSync(blobSrcPath)) return null;
        fingerprintKey = `${manifestCacheKey}|${blobIdx}`;
        label = `${manifest.containerName} (v${target.version})`;
        this.manifestCache.set(manifestCacheKey, { manifestFp, blobIdx, label });
      }

      let stat;
      try {
        stat = fs.statSync(blobSrcPath);
      } catch {
        return null;
      }

      const fp = `${stat.size}:${stat.mtimeMs}`;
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
      const copiedBlob = copyToTemp(blobSrcPath, tempDir, 'save_blob.bin');
      const useDaemon = Boolean(this._timer || this.persistentParser);
      let parsed = (useDaemon && this._parserDaemon)
        ? await this._parserDaemon.parse(copiedBlob, this.keysPath)
        : null;
      if (!parsed) {
        parsed = await runParserBridge(copiedBlob, {
          pythonExe: this.pythonExe,
          keysPath: this.keysPath,
        });
      }

      if (!parsed || !parsed.ok) {
        this.importStatus = 'error';
        return { label, parsed };
      }

      this.fileFingerprints.set(fingerprintKey, fp);
      this.importStatus = parsed.headerOnly ? (parsed.importStatus || 'header_only')
        : (parsed.extendedProgress?.compendiumUnavailable || parsed.extendedProgress?.inventoryUnavailable) ? 'partial' : 'ready';
      this.lastSaveHeader = parsed.header || null;
      this.lastChecklist = parsed.checklist || null;
      this.lastGangDetails = parsed.gangDetails || {};
      this.lastExploredRegions = parsed.exploredRegions || null;
      const { savedContainers, encounterFamilies, ...publicProgress } = parsed.extendedProgress || {};
      this.lastExtendedProgress = parsed.extendedProgress ? publicProgress : null;
      this.knownHashes.clear();

      const newItems = [];
      for (const rawItem of parsed.items || []) {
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
          checklist: parsed.checklist || null,
        });
      }

      this.onSaveParsed({
        label,
        format: parsed.format,
        headerOnly: Boolean(parsed.headerOnly),
        header: parsed.header || null,
        checklist: parsed.checklist || null,
        gangDetails: parsed.gangDetails || null,
        exploredRegions: parsed.exploredRegions || null,
        extendedProgress: this.lastExtendedProgress,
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

  resetSlot(slotId) {
    this.slotId = slotId;
    this.fileFingerprints.clear();
    if (this.manifestCache) this.manifestCache.clear();
    this.knownHashes.clear();
    this.lastSaveHeader = this.lastChecklist = this.lastExploredRegions = this.lastExtendedProgress = null;
    this.lastGangDetails = {};
    this.importStatus = 'waiting';
    this.onSlotChanged();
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
    if (this.activeScan) return this.activeScan;
    this.activeScan = this._scanTargets();
    try {
      return await this.activeScan;
    } finally {
      this.activeScan = null;
    }
  }

  async _scanTargets() {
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
    const candidates = targets.some(t => t.kind === 'vodka_container') ? story : targets;
    let latest = null;
    let newest = -Infinity;
    for (const target of candidates) {
      const file = target.manifestPath || target.filePath;
      const time = file ? fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs : 0;
      if (time > newest) {
        latest = target;
        newest = time;
      }
    }
    if (latest) {
      const key = latest.containerDir || latest.filePath;
      const slot = key && crypto.createHash('sha256').update(path.resolve(key)).digest('hex');
      if (this.slotId !== slot) this.resetSlot(slot);
      const result = await this._processTarget(latest);
      if (result) processed.push(result);
    } else if (this.slotId) {
      this.resetSlot(null);
    }
    this.lastScanAt = new Date().toISOString();
    return processed;
  }
}

module.exports = {
  TITLE_ID,
  defaultPython,
  parseVodkaManifest,
  discoverVodkaSaveDirs,
  runParserBridge,
  VodkaSaveWatcher,
};
