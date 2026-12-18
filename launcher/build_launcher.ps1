$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
if (-not (Test-Path $vswhere)) { throw "vswhere.exe not found" }
$vsPath = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $vsPath) { throw "Visual Studio C++ tools not found" }
$vcvars = Join-Path $vsPath "VC\Auxiliary\Build\vcvars64.bat"

$src = Join-Path $PSScriptRoot "launcher.cpp"
$rc = Join-Path $PSScriptRoot "launcher.rc"
$outExe = Join-Path $root "LootGoblinTracker.exe"
$objDir = Join-Path $PSScriptRoot "build"
New-Item -ItemType Directory -Force -Path $objDir | Out-Null
$res = Join-Path $objDir "launcher.res"

$cmd = "`"$vcvars`" >nul && rc.exe /nologo /fo`"$res`" `"$rc`" && cl.exe /nologo /utf-8 /std:c++17 /W4 /O2 /EHsc /DUNICODE /D_UNICODE `"$src`" `"$res`" /Fo`"$objDir\\`" /Fe`"$outExe`" /link /SUBSYSTEM:WINDOWS ws2_32.lib shell32.lib user32.lib gdi32.lib gdiplus.lib winhttp.lib winmm.lib d2d1.lib d3d11.lib dxgi.lib dcomp.lib dwrite.lib windowscodecs.lib ole32.lib"
cmd.exe /c $cmd
if ($LASTEXITCODE -ne 0) { throw "Build failed with exit code $LASTEXITCODE" }
Write-Host "Built: $outExe"
