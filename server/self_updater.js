'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');

const ALLOWED_DOWNLOAD_PREFIX = 'https://github.com/Matotoru/LootGoblinTracker/releases/download/';
const PRESERVED_REL_PATHS = [
  'server\\config.json',
  'server\\calibration.json',
  'server\\update_state.json',
  'server\\pickup-locations.json',
  'server\\live-action-progress.json',
  'server\\manual-progress.json',
  'server\\map-observations.json',
  'server\\map-review.json',
  'server\\map_coordinates_cache.json',
  'server\\state.json',
  'server\\startup.log',
];

function isAllowedReleaseUrl(urlStr) {
  if (typeof urlStr !== 'string' || !urlStr.trim()) return false;
  try {
    const u = new URL(urlStr.trim());
    if (u.protocol !== 'https:') return false;
    if (u.hostname.toLowerCase() !== 'github.com') return false;
    return u.href.startsWith(ALLOWED_DOWNLOAD_PREFIX);
  } catch {
    return false;
  }
}

function parseSha256Sums(text, targetFilename = 'LootGoblinTracker-Portable.zip') {
  if (!text || typeof text !== 'string') return null;
  const targetBase = path.win32.basename(targetFilename).toLowerCase();
  const hashes = new Set();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const leading = line.match(/^(?:SHA256\s+)?([0-9a-fA-F]{64})\s+[*]?(.+)$/i);
    const trailing = line.match(/^(.+):\s*([0-9a-fA-F]{64})$/);
    const hash = leading?.[1] || trailing?.[2];
    const file = (leading?.[2] || trailing?.[1] || '').trim().replace(/^["']|["']$/g, '');
    if (hash && path.win32.basename(file).toLowerCase() === targetBase) hashes.add(hash.toLowerCase());
  }
  return hashes.size === 1 ? hashes.values().next().value : null;
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
  });
}

function escapePsSingleQuoted(str) {
  return String(str || '').replace(/'/g, "''");
}

function buildUpdaterScript({
  serverPid,
  stageContentDir,
  runDir,
  targetDir,
  launcherExePath,
  nodeExePath,
  shouldRelaunchLauncher = true,
  preservedRelPaths = PRESERVED_REL_PATHS,
  logPath,
}) {
  const safeStage = escapePsSingleQuoted(path.resolve(stageContentDir));
  const safeTarget = escapePsSingleQuoted(path.resolve(targetDir));
  const safeRun = escapePsSingleQuoted(path.resolve(runDir || path.dirname(stageContentDir)));
  const safeLauncher = escapePsSingleQuoted(path.resolve(launcherExePath || path.join(targetDir, 'LootGoblinTracker.exe')));
  const safeNode = escapePsSingleQuoted(path.resolve(nodeExePath || process.execPath));
  const safeLog = escapePsSingleQuoted(path.resolve(logPath || path.join(os.tmpdir(), 'LootGoblinUpdate', 'apply_update.log')));
  const preservedList = preservedRelPaths
    .map((p) => `'${escapePsSingleQuoted(p.replace(/\//g, '\\').toLowerCase())}'`)
    .join(', ');

  return `$ErrorActionPreference = 'Stop'
$serverPid = ${Number(serverPid) || 0}
$stageDir = '${safeStage}'
$runDir = '${safeRun}'
$targetDir = '${safeTarget}'
$launcherExe = '${safeLauncher}'
$nodeExe = '${safeNode}'
$shouldRelaunchLauncher = $${shouldRelaunchLauncher ? 'true' : 'false'}
$logPath = '${safeLog}'
$preserved = @(${preservedList})

function Write-Log([string]$msg) {
  $ts = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
  Add-Content -LiteralPath $logPath -Value "[$ts] $msg" -Encoding UTF8 -ErrorAction SilentlyContinue
}

Write-Log "Updater started (serverPid=$serverPid, target=$targetDir)"

# Wait up to 10s for Node server process to exit cleanly
if ($serverPid -gt 0) {
  for ($i = 0; $i -lt 40; $i++) {
    $proc = Get-Process -Id $serverPid -ErrorAction SilentlyContinue
    if (-not $proc) { break }
    Start-Sleep -Milliseconds 250
  }
  if (Get-Process -Id $serverPid -ErrorAction SilentlyContinue) { throw 'Server did not exit; update not applied' }
}

# Stop any LootGoblinTracker.exe running from this exact folder so locks release
Get-Process -Name 'LootGoblinTracker' -ErrorAction SilentlyContinue | ForEach-Object {
  try {
    if ($_.Path -and ($_.Path.ToLowerInvariant() -eq $launcherExe.ToLowerInvariant())) {
      Write-Log "Stopping running launcher PID $($_.Id)"
      Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
    }
  } catch {}
}
Start-Sleep -Milliseconds 450

# Restrict every path below the chosen root. The root itself may be a junction;
# reject junctions/symlinks in descendants rather than following them.
function Assert-Within([string]$root, [string]$candidate, [bool]$allowMissing = $true) {
  $root = [IO.Path]::GetFullPath($root).TrimEnd('\\', '/')
  $full = [IO.Path]::GetFullPath($candidate)
  if (!$full.StartsWith($root + '\\', [StringComparison]::OrdinalIgnoreCase)) { throw "Path outside update root: $full" }
  $itemPath = $full
  while ($itemPath -ne $root) {
    $item = Get-Item -LiteralPath $itemPath -Force -ErrorAction SilentlyContinue
    if ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "Reparse point below update root: $itemPath" }
    $itemPath = Split-Path -Parent $itemPath
  }
  if (!$allowMissing -and !(Test-Path -LiteralPath $full -PathType Leaf)) { throw "Missing update file: $full" }
}
function Hash-File([string]$file) {
  $algorithm = [Security.Cryptography.SHA256]::Create()
  $stream = [IO.File]::OpenRead($file)
  try { return [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-','') }
  finally { $stream.Dispose(); $algorithm.Dispose() }
}
function Get-CurrentHash([string]$file) {
  Assert-Within $targetDir $file
  if (Test-Path -LiteralPath $file -PathType Container) { throw "File path is a directory: $file" }
  if (Test-Path -LiteralPath $file -PathType Leaf) { return Hash-File $file }
  return $null
}

# Stage and rollback storage must be distinct from the chosen application root.
Assert-Within $runDir $stageDir
if ($targetDir.Equals($runDir,[StringComparison]::OrdinalIgnoreCase) -or
    $targetDir.StartsWith($runDir + '\\',[StringComparison]::OrdinalIgnoreCase) -or
    $runDir.StartsWith($targetDir.TrimEnd('\\','/') + '\\',[StringComparison]::OrdinalIgnoreCase)) {
  throw 'Update staging and application roots overlap'
}
$rollbackDir = Join-Path $runDir ('rollback-' + [Guid]::NewGuid().ToString('N'))
Assert-Within $runDir $rollbackDir
New-Item -ItemType Directory -Path $rollbackDir -ErrorAction Stop | Out-Null

# Personal files are never package destinations. Preserve any pre-existing
# .before-update file; snapshot a new one only when there was none.
foreach ($rel in $preserved) {
  $source = Join-Path $targetDir $rel
  Assert-Within $targetDir $source
  if (Test-Path -LiteralPath $source -PathType Leaf) {
    $backup = "$source.before-update"
    Assert-Within $targetDir $backup
    if (!(Test-Path -LiteralPath $backup)) { [IO.File]::Copy($source,$backup,$false) }
  }
}

$files = @(Get-ChildItem -LiteralPath $stageDir -Recurse -File -ErrorAction Stop | Sort-Object FullName)
if (!$files.Count) { throw 'Empty update package' }
$plan = @()
# Back up every replaced file before the first write to the application.
foreach ($f in $files) {
  Assert-Within $stageDir $f.FullName $false
  $rel = $f.FullName.Substring($stageDir.Length).TrimStart('\\', '/')
  $relNorm = $rel.Replace('/', '\\').ToLowerInvariant()
  if ($preserved -contains $relNorm -or $relNorm -match '\\.before-update(?:\\.tmp)?$' -or
      $relNorm -match '^server\\\\(?:manual|live-action)-progress\\.json(?:\\.|$)') { continue }
  $dest = Join-Path $targetDir $rel
  $oldHash = Get-CurrentHash $dest
  $newHash = Hash-File $f.FullName
  if ($oldHash -eq $newHash) { continue }
  $backup = Join-Path $rollbackDir ($plan.Count.ToString() + '.bak')
  if ($oldHash) {
    [IO.File]::Copy($dest,$backup,$false)
    if ((Hash-File $backup) -ne $oldHash) { throw "Backup verification failed: $rel" }
  }
  $plan += [pscustomobject]@{ Rel=$rel; Source=$f.FullName; Dest=$dest; Backup=$backup; OldHash=$oldHash; NewHash=$newHash }
}
# Keep a manual recovery journal if unexpectedly interrupted. This does not
# guarantee automatic rollback on power loss or process termination.
$journal = Join-Path $rollbackDir 'journal.json'
ConvertTo-Json -InputObject @($plan) -Depth 3 | Set-Content -LiteralPath $journal -Encoding UTF8
Write-Log "Applying $($plan.Count) changed files from $stageDir; recovery: $rollbackDir"

$applied = [Collections.Generic.List[object]]::new()
$createdDirs = [Collections.Generic.List[string]]::new()
function Ensure-Parent([string]$dest) {
  $dir = Split-Path -Parent $dest
  if ($dir -eq $targetDir) { return }
  Assert-Within $targetDir $dir
  if (!(Test-Path -LiteralPath $dir)) {
    Ensure-Parent $dir
    New-Item -ItemType Directory -Path $dir -ErrorAction Stop | Out-Null
    $createdDirs.Add($dir)
  }
}
# Copy to a unique sibling first; atomic replace/move avoids a partially
# overwritten destination when an ordinary copy fails (locked file, disk full).
function Replace-Verified([string]$src,[string]$dest,[string]$expectedCurrent,[string]$expectedNew) {
  $tmp = "$dest.lgt-update-" + [Guid]::NewGuid().ToString('N') + '.tmp'
  Assert-Within $targetDir $tmp
  $copiedTemp = $false
  try {
    [IO.File]::Copy($src,$tmp,$false)
    $copiedTemp = $true
    if ((Hash-File $tmp) -ne $expectedNew) { throw "Staged bytes differ: $dest" }
    if ([string](Get-CurrentHash $dest) -ne $expectedCurrent) {
      throw "Destination changed during update: $dest"
    }
    if ($expectedCurrent) { [IO.File]::Replace($tmp,$dest,[NullString]::Value) }
    else { [IO.File]::Move($tmp,$dest) }
  } finally {
    # Delete only the generated unique sibling when it still contains our bytes.
    try {
      if ($copiedTemp -and (Test-Path -LiteralPath $tmp -PathType Leaf)) {
        Assert-Within $targetDir $tmp
        if ((Hash-File $tmp) -eq $expectedNew) { [IO.File]::Delete($tmp) }
        else { Write-Log "Changed staging file retained at $tmp" }
      }
    } catch { Write-Log "Staging cleanup failed: $tmp ($($_.Exception.Message))" }
  }
}
try {
  foreach ($entry in $plan) {
    Ensure-Parent $entry.Dest
    for ($attempt = 1; $attempt -le 12; $attempt++) {
      try {
        Replace-Verified $entry.Source $entry.Dest $entry.OldHash $entry.NewHash
        $applied.Add($entry)
        Write-Log "Applied $($entry.Rel)"
        break
      } catch {
        if ($attempt -eq 12) { throw }
        Start-Sleep -Milliseconds 500
      }
    }
  }
} catch {
  $failure = $_
  Write-Log "ERROR applying update: $($failure.Exception.Message). Rolling back $($applied.Count) files. Recovery retained at $rollbackDir"
  $rollbackErrors = 0
  for ($i = $applied.Count - 1; $i -ge 0; $i--) {
    $entry = $applied[$i]
    try {
      # Never erase or replace a file changed by another writer since our apply.
      if ((Get-CurrentHash $entry.Dest) -ne $entry.NewHash) { throw 'Destination changed after apply; manual recovery required' }
      if ($entry.OldHash) {
        if ((Hash-File $entry.Backup) -ne $entry.OldHash) { throw 'Recovery backup changed' }
        Replace-Verified $entry.Backup $entry.Dest $entry.NewHash $entry.OldHash
      } else {
        # Move the new file atomically to a unique sibling first. If another
        # writer won the race after the hash check, recover those bytes rather
        # than deleting them. Never overwrite a concurrently recreated path.
        $quarantine = $entry.Dest + '.lgt-rollback-' + [Guid]::NewGuid().ToString('N') + '.tmp'
        Assert-Within $targetDir $quarantine
        [IO.File]::Move($entry.Dest,$quarantine)
        if ((Hash-File $quarantine) -ne $entry.NewHash) {
          try { [IO.File]::Move($quarantine,$entry.Dest) } catch { Write-Log "Concurrent file preserved at $quarantine" }
          throw 'Destination changed during rollback; manual recovery required'
        }
        [IO.File]::Delete($quarantine)
      }
      Write-Log "Rolled back $($entry.Rel)"
    } catch { $rollbackErrors++; Write-Log "ROLLBACK ERROR $($entry.Rel): $($_.Exception.Message)" }
  }
  # Only remove empty directories created by this transaction; never recurse.
  for ($i = $createdDirs.Count - 1; $i -ge 0; $i--) {
    try { Assert-Within $targetDir $createdDirs[$i]; [IO.Directory]::Delete($createdDirs[$i],$false) } catch {}
  }
  if ($rollbackErrors) { throw "Update failed; $rollbackErrors recovery conflict(s). See $logPath and $rollbackDir" }
  Write-Log 'Update rolled back successfully. Original app may be launched manually.'
  throw $failure
}

# Only after every destination was committed is the app eligible to restart.
# Retain transaction backup/staging until launch succeeds; no recursive removal
# of an inferred parent directory. Production uses an exact unique runDir.

if ($shouldRelaunchLauncher -and (Test-Path -LiteralPath $launcherExe)) {
  Write-Log "Relaunching $launcherExe"
  Start-Process -FilePath $launcherExe -WorkingDirectory $targetDir
} else {
  $serverScript = Join-Path $targetDir 'server\\index.js'
  $exeToRun = if (Test-Path -LiteralPath (Join-Path $targetDir 'node.exe')) { Join-Path $targetDir 'node.exe' } else { $nodeExe }
  Write-Log "Relaunching $exeToRun $serverScript --no-browser"
  Start-Process -FilePath $exeToRun -ArgumentList @(('"{0}"' -f $serverScript), '--no-browser') -WorkingDirectory $targetDir -WindowStyle Hidden
}
Write-Log "Update complete."
# Clean up only the exact production run directory underneath the fixed temp
# update root, not an arbitrary computed stage parent supplied by a caller.
$cleanupRoot = Join-Path ([IO.Path]::GetTempPath()) 'LootGoblinUpdate'
if ((Split-Path -Parent $runDir) -eq $cleanupRoot -and (Split-Path -Leaf $runDir) -match '^\\d+-[a-f0-9]+$') {
  Assert-Within $cleanupRoot $runDir
  Remove-Item -LiteralPath $runDir -Recurse -Force -ErrorAction SilentlyContinue
}
`;
}

function isLauncherRunningInDir(rootDir) {
  return new Promise((resolve) => {
    const exePath = path.resolve(rootDir, 'LootGoblinTracker.exe').toLowerCase();
    const ps = `$target = '${escapePsSingleQuoted(exePath)}'; $hit = Get-Process -Name 'LootGoblinTracker' -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.ToLowerInvariant() -eq $target }; if ($hit) { '1' } else { '0' }`;
    execFile('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true, timeout: 4000 }, (err, stdout) => {
      if (err) return resolve(false);
      resolve(String(stdout || '').trim() === '1');
    });
  });
}

function extractZipArchive(zipPath, extractDir) {
  return new Promise((resolve, reject) => {
    const ps = `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${escapePsSingleQuoted(zipPath)}', '${escapePsSingleQuoted(extractDir)}')`;
    execFile('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true, timeout: 120000 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error((stderr || stdout || err.message || 'ZIP extraction failed').trim()));
      } else {
        resolve();
      }
    });
  });
}

function resolveStageContentDir(extractDir) {
  const directServer = path.join(extractDir, 'server', 'index.js');
  if (fs.existsSync(directServer)) return extractDir;

  const entries = fs.readdirSync(extractDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  for (const dir of entries) {
    const candidate = path.join(extractDir, dir.name);
    if (fs.existsSync(path.join(candidate, 'server', 'index.js'))) {
      return candidate;
    }
  }
  throw new Error('Extracted archive does not contain server\\index.js');
}

function launchDetachedScript(scriptPath) {
  return new Promise((resolve) => {
    const psExe = 'powershell.exe';
    const cmdLine = `powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${scriptPath}"`;
    // Invoke-CimMethod creates a child outside the launcher's Win32 Job Object when BREAKAWAY_OK or independent WMI host spawns it
    const wmiCmd = `$res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${escapePsSingleQuoted(cmdLine)}' }; if ($res.ReturnValue -ne 0) { exit 1 }`;
    execFile(psExe, ['-NoProfile', '-Command', wmiCmd], { windowsHide: true, timeout: 5000 }, (err) => {
      if (!err) {
        resolve(true);
        return;
      }
      try {
        const child = spawn(
          psExe,
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath],
          { detached: true, stdio: 'ignore', windowsHide: true }
        );
        // spawn() can return a ChildProcess whose launch subsequently fails
        // asynchronously. Do not shut down the running app until the OS has
        // emitted the successful spawn event, and handle its error event.
        child.on('error', () => resolve(false));
        child.once('spawn', () => {
          child.unref();
          resolve(true);
        });
      } catch {
        resolve(false);
      }
    });
  });
}

function createSelfUpdater({ rootDir, currentVersion, configPath, onBeforeExit }) {
  let status = {
    state: 'idle', // idle | downloading | verifying | extracting | applying | restarting | error
    step: '',
    percent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    targetVersion: null,
    currentVersion: String(currentVersion || ''),
    error: null,
    startedAt: null,
  };
  let activePromise = null;

  function setStatus(patch) {
    status = { ...status, ...patch };
  }

  function getStatus() {
    return { ...status };
  }

  async function downloadFileWithProgress(url, destPath, onProgress) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 5 * 60 * 1000);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': `LootGoblinTracker/${currentVersion}` },
        redirect: 'follow',
        signal: ac.signal,
      });
      if (!res.ok) {
        throw new Error(`Download failed: HTTP ${res.status}`);
      }
      const totalBytes = Number(res.headers.get('content-length')) || 0;
      let downloadedBytes = 0;

      if (res.body && typeof res.body.getReader === 'function') {
        // Attach stream failure and cancellation handling before writing the
        // first byte. Disk/open errors during backpressure must reject the
        // updater, not emit an unhandled process-level error or wait on drain.
        const source = Readable.fromWeb(res.body);
        const progress = new Transform({
          transform(chunk, encoding, callback) {
            try {
              downloadedBytes += chunk.length;
              if (onProgress) onProgress(downloadedBytes, totalBytes);
              callback(null, chunk);
            } catch (err) { callback(err); }
          },
        });
        await pipeline(source, progress, fs.createWriteStream(destPath), { signal: ac.signal });
      } else {
        const buf = Buffer.from(await res.arrayBuffer());
        fs.writeFileSync(destPath, buf);
        downloadedBytes = buf.length;
        if (onProgress) onProgress(downloadedBytes, totalBytes || downloadedBytes);
      }
      return { downloadedBytes, totalBytes: totalBytes || downloadedBytes };
    } finally {
      clearTimeout(timer);
    }
  }

  async function startUpdate({ downloadUrl, checksumUrl, targetVersion, dryRun = false } = {}) {
    if (activePromise && status.state !== 'error' && status.state !== 'idle') {
      return activePromise;
    }

    if (!isAllowedReleaseUrl(downloadUrl)) {
      const errMsg = 'Blocked untrusted download URL (must match official repository release assets).';
      setStatus({ state: 'error', step: 'Validation failed', error: errMsg });
      throw new Error(errMsg);
    }
    if (!isAllowedReleaseUrl(checksumUrl)) {
      const errMsg = 'A trusted official SHA256SUMS.txt URL is required.';
      setStatus({ state: 'error', step: 'Validation failed', error: errMsg });
      throw new Error(errMsg);
    }

    const downloadPath = new URL(downloadUrl).pathname;
    const checksumPath = new URL(checksumUrl).pathname;
    const assetName = decodeURIComponent(path.posix.basename(downloadPath));
    if (path.posix.dirname(downloadPath) !== path.posix.dirname(checksumPath) ||
        path.posix.basename(checksumPath).toLowerCase() !== 'sha256sums.txt' ||
        !/^(?:Full-)?LootGoblinTracker-Portable\.zip$/i.test(assetName)) {
      const errMsg = 'The official portable ZIP and SHA256SUMS.txt must belong to the same release.';
      setStatus({ state: 'error', step: 'Validation failed', error: errMsg });
      throw new Error(errMsg);
    }

    activePromise = (async () => {
      const runId = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
      const updateBase = path.join(os.tmpdir(), 'LootGoblinUpdate');
      const runDir = path.join(updateBase, runId);
      const extractDir = path.join(runDir, 'extracted');
      const zipPath = path.join(runDir, 'LootGoblinTracker-Portable.zip');
      let ownedRun = null;
      let applyStarted = false;
      function cleanupPreApply() {
        if (applyStarted || !ownedRun) return;
        try {
          const info = fs.lstatSync(runDir);
          const resolved = fs.realpathSync(runDir);
          if (!info.isDirectory() || info.isSymbolicLink() ||
              info.dev !== ownedRun.dev || info.ino !== ownedRun.ino ||
              resolved !== ownedRun.resolved || path.basename(resolved) !== runId ||
              path.dirname(resolved) !== fs.realpathSync(updateBase)) return;
          fs.rmSync(runDir, { recursive: true, force: true });
        } catch { /* Leave uncertain or locked staging alone. */ }
      }
      try {
        setStatus({
          state: 'downloading',
          step: 'Downloading release archive…',
          percent: 2,
          downloadedBytes: 0,
          totalBytes: 0,
          targetVersion: targetVersion || null,
          error: null,
          startedAt: Date.now(),
        });
        fs.mkdirSync(updateBase, { recursive: true });
        fs.mkdirSync(runDir); // exclusively created; never claim an existing run
        const info = fs.lstatSync(runDir);
        ownedRun = { dev: info.dev, ino: info.ino, resolved: fs.realpathSync(runDir) };
        fs.mkdirSync(extractDir);

        await downloadFileWithProgress(downloadUrl, zipPath, (dl, total) => {
          const frac = total > 0 ? Math.min(1, dl / total) : 0;
          const pct = total > 0 ? Math.max(3, Math.min(68, Math.round(3 + frac * 65))) : 25;
          setStatus({
            downloadedBytes: dl,
            totalBytes: total,
            percent: pct,
          });
        });

        // Verify SHA-256 checksum before extracting
        setStatus({
          state: 'verifying',
          step: 'Verifying SHA-256 checksum…',
          percent: 72,
        });

        if (checksumUrl) {
          const ac = new AbortController();
          const t = setTimeout(() => ac.abort(), 30000);
          try {
            const sumRes = await fetch(checksumUrl, {
              headers: { 'User-Agent': `LootGoblinTracker/${currentVersion}` },
              redirect: 'follow',
              signal: ac.signal,
            });
            if (!sumRes.ok) {
              throw new Error(`Checksum download failed: HTTP ${sumRes.status}`);
            }
            const sumText = await sumRes.text();
            const expectedHash = parseSha256Sums(sumText, assetName);
            if (!expectedHash) {
              throw new Error(`Could not find a unique SHA-256 hash for ${assetName} in SHA256SUMS.txt`);
            }
            const actualHash = await sha256File(zipPath);
            if (actualHash !== expectedHash) {
              throw new Error(`SHA-256 mismatch (expected ${expectedHash.slice(0, 12)}…, got ${actualHash.slice(0, 12)}…)`);
            }
          } finally {
            clearTimeout(t);
          }
        }

        // Extract archive
        setStatus({
          state: 'extracting',
          step: 'Extracting update files…',
          percent: 82,
        });
        await extractZipArchive(zipPath, extractDir);
        const stageContentDir = resolveStageContentDir(extractDir);

        if (dryRun) {
          setStatus({
            state: 'idle',
            step: 'Verified dry-run update package.',
            percent: 100,
          });
          cleanupPreApply();
          return { ok: true, verified: true, stageContentDir };
        }

        // An applying/recovery directory may be needed by a detached helper
        // even if launching or subsequent status reporting fails. Never clean it here.
        applyStarted = true;
        setStatus({
          state: 'applying',
          step: 'Preparing local updater & preserving configs…',
          percent: 92,
        });

        const launcherExePath = path.join(rootDir, 'LootGoblinTracker.exe');
        const launcherRunning = await isLauncherRunningInDir(rootDir);
        const shouldRelaunchLauncher = Boolean(launcherRunning || fs.existsSync(launcherExePath));
        const scriptPath = path.join(runDir, 'apply_update.ps1');
        const logPath = path.join(updateBase, 'apply_update.log');
        const psScript = buildUpdaterScript({
          serverPid: process.pid,
          stageContentDir,
          runDir,
          targetDir: rootDir,
          launcherExePath,
          nodeExePath: process.execPath,
          shouldRelaunchLauncher,
          preservedRelPaths: PRESERVED_REL_PATHS,
          logPath,
        });
        fs.writeFileSync(scriptPath, psScript, 'utf8');

        const spawned = await launchDetachedScript(scriptPath);
        if (!spawned) {
          throw new Error('Failed to launch background updater helper');
        }

        setStatus({
          state: 'restarting',
          step: 'Applying update & restarting LootGoblin Tracker…',
          percent: 100,
        });

        try {
          const cfgFile = configPath || path.join(rootDir, 'server', 'config.json');
          let curCfg = {};
          if (fs.existsSync(cfgFile)) {
            curCfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')) || {};
          }
          curCfg.lastSeenVersion = String(currentVersion || '');
          fs.mkdirSync(path.dirname(cfgFile), { recursive: true });
          fs.writeFileSync(`${cfgFile}.tmp`, JSON.stringify(curCfg, null, 2), 'utf8');
          fs.renameSync(`${cfgFile}.tmp`, cfgFile);
        } catch {
          // best effort
        }

        setTimeout(() => {
          if (typeof onBeforeExit === 'function') {
            Promise.resolve(onBeforeExit()).catch(() => process.exit(42));
          } else {
            process.exit(42);
          }
        }, 650).unref();

        return { ok: true, restarting: true };
      } catch (err) {
        cleanupPreApply();
        setStatus({
          state: 'error',
          step: 'Update failed',
          error: err && err.message ? err.message : String(err),
        });
        throw err;
      }
    })();

    try {
      return await activePromise;
    } finally {
      activePromise = null;
    }
  }

  return {
    getStatus,
    startUpdate,
  };
}

module.exports = {
  ALLOWED_DOWNLOAD_PREFIX,
  PRESERVED_REL_PATHS,
  isAllowedReleaseUrl,
  parseSha256Sums,
  sha256File,
  buildUpdaterScript,
  createSelfUpdater,
};
