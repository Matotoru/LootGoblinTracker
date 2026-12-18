param(
    [string]$RuntimeMode = "",
    [string]$RuntimeDir = "",
    [switch]$Silent
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

if (-not $Silent) {
    Write-Host "LootGoblin Tracker — Uninstaller" -ForegroundColor Magenta
}

# Stop running LootGoblinTracker.exe or tracker node server if open
Get-Process -Name "LootGoblinTracker" -ErrorAction SilentlyContinue | ForEach-Object {
    try { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue } catch {}
}

$bundledNode = Join-Path $root "node.exe"
$nodeExe = if (Test-Path -LiteralPath $bundledNode) { $bundledNode } else { (Get-Command node -ErrorAction Stop).Source }

$script = @"
const { runUninstall, loadConfig } = require('./server/vodka_manager');
const cfg = loadConfig();
const mode = process.env.LGM_UNINSTALL_MODE || cfg.runtimeMode || 'vodka';
const dir = process.env.LGM_UNINSTALL_DIR || (mode === 'larpcity' ? (cfg.larpDir || cfg.vodkaDir) : (cfg.vodkaDir || cfg.larpDir)) || '';
runUninstall({ vodkaDir: dir, runtimeMode: mode }).then((res) => {
  console.log(res.output || (res.ok ? 'Uninstalled.' : 'Uninstall failed.'));
  process.exit(res.ok ? 0 : 1);
}).catch((err) => {
  console.error(err && err.message ? err.message : String(err));
  process.exit(1);
});
"@

Push-Location $root
try {
    $env:LGM_UNINSTALL_MODE = $RuntimeMode
    $env:LGM_UNINSTALL_DIR = $RuntimeDir
    & $nodeExe -e $script
    $code = $LASTEXITCODE
} finally {
    Remove-Item Env:LGM_UNINSTALL_MODE, Env:LGM_UNINSTALL_DIR -ErrorAction SilentlyContinue
    Pop-Location
}

if ($code -ne 0) {
    Write-Warning "Some files could not be removed (make sure the game is closed)."
    exit $code
}

Write-Host ""
Write-Host "Done! LootGoblin Tracker installs zero registry keys; you can delete this folder now." -ForegroundColor Green
exit 0
