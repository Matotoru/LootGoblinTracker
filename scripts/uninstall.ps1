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

# Never terminate another portable copy.
Get-Process -Name "LootGoblinTracker" -ErrorAction SilentlyContinue | ForEach-Object {
    if ($_.Path -eq (Join-Path $root 'LootGoblinTracker.exe')) {throw 'Close LootGoblin Tracker first.'}
}

$bundledNode = Join-Path $root "node.exe"
$nodeExe = if (Test-Path -LiteralPath $bundledNode) { $bundledNode } else { (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source }

$script = @"
const { runUninstall, loadConfig } = require('./server/vodka_manager');
const cfg = loadConfig();
const mode = process.env.LGM_UNINSTALL_MODE || cfg.runtimeMode || 'vodka';
const dir = process.env.LGM_UNINSTALL_DIR || cfg.vodkaDir || (mode === 'larpcity' ? cfg.larpDir : '') || '';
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
