<# Offline regression/benchmark of Native Native visibility and focus. No GTA/launcher start. #>
[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$vswhere = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft Visual Studio\Installer\vswhere.exe'
if (!(Test-Path -LiteralPath $vswhere)) { throw 'vswhere.exe not found' }
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs -or $LASTEXITCODE) { throw 'MSVC not found' }
$vc = Join-Path $vs 'VC\Auxiliary\Build\vcvars64.bat'
if (!(Test-Path -LiteralPath $vc)) { throw 'vcvars64.bat not found' }
$out = Join-Path $root ('dist\qa-native-visibility-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $out | Out-Null
$src = Join-Path $PSScriptRoot 'native_visibility_test.cpp'
$obj = Join-Path $out 'test.obj'
$exe = Join-Path $out 'test.exe'
$cmd = '"' + $vc + '" >nul && cl.exe /nologo /utf-8 /std:c++17 /EHsc /W4 /WX /O2 /UNDEBUG "' + $src + '" /Fo"' + $obj + '" /Fe"' + $exe + '"'
Push-Location $out
try {
    & cmd.exe /c $cmd
    if ($LASTEXITCODE) { throw "Native visibility fixture compilation failed: $LASTEXITCODE" }
    & $exe
    if ($LASTEXITCODE) { throw "Native visibility fixture failed: $LASTEXITCODE" }
} finally {
    Pop-Location
}
Write-Host "Native visibility fixture: $exe"
