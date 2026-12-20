'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

const ALLOWED_DOWNLOAD_PREFIX = 'https://github.com/Matotoru/LootGoblinTracker/releases/download/';
const PRESERVED_REL_PATHS = [
  'server\\config.json',
  'server\\calibration.json',
  'server\\update_state.json',
  'server\\pickup-locations.json',
  'server\\live-action-progress.json',
  'server\\manual-progress.json',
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
  const targetBase = path.basename(targetFilename).toLowerCase();
  const lines = text.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    // Standard sha256sum / CertUtil / Get-FileHash formats:
    // 1) "<64-hex>  LootGoblinTracker-Portable.zip" or "<64-hex> *dist/LootGoblinTracker-Portable.zip"
    const stdMatch = line.match(/^([0-9a-fA-F]{64})\s+[*]?(.+)$/);
    if (stdMatch) {
      const hash = stdMatch[1].toLowerCase();
      const filePart = stdMatch[2].trim().replace(/^["']|["']$/g, '');
      const base = path.basename(filePart).toLowerCase();
      if (base === targetBase || filePart.toLowerCase().includes(targetBase)) {
        return hash;
      }
      continue;
    }

    // 2) PowerShell Format-Table / custom "SHA256 <64-hex> <path>" or "<path>: <64-hex>"
    const hexMatch = line.match(/\b([0-9a-fA-F]{64})\b/);
    if (hexMatch && line.toLowerCase().includes(targetBase)) {
      return hexMatch[1].toLowerCase();
    }
  }
  return null;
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
  targetDir,
  launcherExePath,
  nodeExePath,
  shouldRelaunchLauncher = true,
  preservedRelPaths = PRESERVED_REL_PATHS,
  logPath,
}) {
  const safeStage = escapePsSingleQuoted(path.resolve(stageContentDir));
  const safeTarget = escapePsSingleQuoted(path.resolve(targetDir));
  const safeLauncher = escapePsSingleQuoted(path.resolve(launcherExePath || path.join(targetDir, 'LootGoblinTracker.exe')));
  const safeNode = escapePsSingleQuoted(path.resolve(nodeExePath || process.execPath));
  const safeLog = escapePsSingleQuoted(path.resolve(logPath || path.join(os.tmpdir(), 'LootGoblinUpdate', 'apply_update.log')));
  const preservedList = preservedRelPaths
    .map((p) => `'${escapePsSingleQuoted(p.replace(/\//g, '\\').toLowerCase())}'`)
    .join(', ');

  return `$ErrorActionPreference = 'Stop'
$serverPid = ${Number(serverPid) || 0}
$stageDir = '${safeStage}'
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

# Keep the latest server-side marks and learned pickup coordinates outside the package.
foreach ($rel in $preserved) {
  $source = Join-Path $targetDir $rel
  if (Test-Path -LiteralPath $source -PathType Leaf) {
    $backup = "$source.before-update"
    Copy-Item -LiteralPath $source -Destination "$backup.tmp" -Force -ErrorAction Stop
    Move-Item -LiteralPath "$backup.tmp" -Destination $backup -Force -ErrorAction Stop
  }
}

$files = @(Get-ChildItem -LiteralPath $stageDir -Recurse -File -ErrorAction Stop)
if (!$files.Count) { throw 'Empty update package' }
Write-Log "Applying $($files.Count) files from $stageDir"

foreach ($f in $files) {
  $rel = $f.FullName.Substring($stageDir.Length).TrimStart('\\', '/')
  $relNorm = $rel.Replace('/', '\\').ToLowerInvariant()
  if ($preserved -contains $relNorm) {
    $destCheck = Join-Path $targetDir $rel
    if (Test-Path -LiteralPath $destCheck) {
      continue
    }
  }

  $dest = Join-Path $targetDir $rel
  $destParent = Split-Path -Parent $dest
  if ($destParent -and -not (Test-Path -LiteralPath $destParent)) {
    New-Item -ItemType Directory -Force -Path $destParent | Out-Null
  }

  $copied = $false
  for ($attempt = 1; $attempt -le 12; $attempt++) {
    try {
      Copy-Item -LiteralPath $f.FullName -Destination $dest -Force -ErrorAction Stop
      $copied = $true
      break
    } catch {
      if ($attempt -eq 12) {
        Write-Log "ERROR copying $rel : $($_.Exception.Message). Update stopped. Staging retained at $stageDir"
        throw
      } else {
        Start-Sleep -Milliseconds 500
      }
    }
  }
}

try {
  $stageParent = Split-Path -Parent $stageDir
  if (Test-Path -LiteralPath $stageParent) {
    Remove-Item -LiteralPath $stageParent -Recurse -Force -ErrorAction SilentlyContinue
  }
} catch {}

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
        child.unref();
        resolve(true);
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
        const reader = res.body.getReader();
        const ws = fs.createWriteStream(destPath);
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.length) {
              downloadedBytes += value.length;
              if (!ws.write(value)) {
                await new Promise((resolve) => ws.once('drain', resolve));
              }
              if (onProgress) onProgress(downloadedBytes, totalBytes);
            }
          }
          await new Promise((resolve, reject) => {
            ws.end();
            ws.once('finish', resolve);
            ws.once('error', reject);
          });
        } catch (err) {
          ws.destroy();
          throw err;
        }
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
    if (checksumUrl && !isAllowedReleaseUrl(checksumUrl)) {
      const errMsg = 'Blocked untrusted checksum URL.';
      setStatus({ state: 'error', step: 'Validation failed', error: errMsg });
      throw new Error(errMsg);
    }

    activePromise = (async () => {
      const runId = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
      const updateBase = path.join(os.tmpdir(), 'LootGoblinUpdate');
      const runDir = path.join(updateBase, runId);
      const extractDir = path.join(runDir, 'extracted');
      const zipPath = path.join(runDir, 'LootGoblinTracker-Portable.zip');
      fs.mkdirSync(extractDir, { recursive: true });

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
            const expectedHash = parseSha256Sums(sumText, 'LootGoblinTracker-Portable.zip');
            if (!expectedHash) {
              throw new Error('Could not find SHA-256 hash for LootGoblinTracker-Portable.zip in SHA256SUMS.txt');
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
          fs.rmSync(runDir, { recursive: true, force: true });
          return { ok: true, verified: true, stageContentDir };
        }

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
