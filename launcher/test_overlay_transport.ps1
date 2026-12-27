<# Offline regression/benchmark of Full WinHTTP transport (loopback only). No GTA/launcher start. #>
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
$out = Join-Path $root ('dist\qa-overlay-transport-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $out | Out-Null
$src = Join-Path $PSScriptRoot 'overlay_transport_test.cpp'
$obj = Join-Path $out 'test.obj'
$exe = Join-Path $out 'test.exe'
$cmd = '"' + $vc + '" >nul && cl.exe /nologo /utf-8 /std:c++17 /EHsc /W4 /WX /O2 /UNDEBUG /DUNICODE /D_UNICODE "' + $src + '" /Fo"' + $obj + '" /Fe"' + $exe + '" /link ws2_32.lib shell32.lib user32.lib gdi32.lib gdiplus.lib winhttp.lib winmm.lib d2d1.lib d3d11.lib dxgi.lib dcomp.lib dwrite.lib windowscodecs.lib ole32.lib'
Push-Location $out
try {
    & cmd.exe /c $cmd
    if ($LASTEXITCODE) { throw "Overlay transport fixture compilation failed: $LASTEXITCODE" }
    & $exe
    if ($LASTEXITCODE) { throw "Overlay transport fixture failed: $LASTEXITCODE" }
} finally {
    Pop-Location
}
Write-Host "Overlay transport fixture: $exe"


