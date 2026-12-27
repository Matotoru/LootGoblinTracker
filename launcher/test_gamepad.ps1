<# Offline native map controller regression tests (no game or launcher run). #>
[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$vswhere = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft Visual Studio\Installer\vswhere.exe'
if (!(Test-Path -LiteralPath $vswhere)) { throw 'vswhere.exe not found' }
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs -or $LASTEXITCODE) { throw 'Visual Studio C++ tools not found' }
$vc = Join-Path $vs 'VC\Auxiliary\Build\vcvars64.bat'
if (!(Test-Path -LiteralPath $vc)) { throw 'vcvars64.bat not found' }
$src = Join-Path $PSScriptRoot 'sony_pad_test.cpp'
$out = Join-Path $root 'dist\qa-gamepad'
New-Item -Path $out -ItemType Directory -Force | Out-Null
$obj = Join-Path $out 'sony_pad_test.obj'
$exe = Join-Path $out 'sony_pad_test.exe'
$cmd = '"' + $vc + '" >nul && cl.exe /nologo /utf-8 /std:c++17 /W4 /WX /O2 /EHsc "' + $src + '" /Fo"' + $obj + '" /Fe"' + $exe + '"'
Push-Location $out
try {
    & cmd.exe /c $cmd
    if ($LASTEXITCODE) { throw "Controller test compilation failed: $LASTEXITCODE" }
    & $exe
    if ($LASTEXITCODE) { throw "Controller regression tests failed: $LASTEXITCODE" }
} finally {
    Pop-Location
}
Write-Host "Controller fixture: $exe"
