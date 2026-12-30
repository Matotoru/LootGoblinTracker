# Build the independent, position-only SDK plugin. No game installation or launch.
param([switch]$Test)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$vswhere=Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft Visual Studio\Installer\vswhere.exe'
$vs=& $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) {throw 'MSVC x64 required'}
$vc=Join-Path $vs 'VC\Auxiliary\Build\vcvars64.bat'
$obj=Join-Path $root 'dist\position-build'
$cpp=Join-Path $root 'plugin\cpp'
$dest=Join-Path $obj 'LootGoblinPosition.asi'
[void][IO.Directory]::CreateDirectory($obj)
Push-Location $obj
try {
    $flags='/nologo /std:c++20 /EHsc /utf-8 /W4 /WX /O2 /MT /DLGT_POSITION_ONLY'
    $cmd='"'+$vc+'" >nul && cl '+$flags+' /LD "'+$cpp+'\native_vise.cpp" "'+$cpp+'\telemetry_core.cpp" /Fe:LootGoblinPosition.asi /link /Brepro ws2_32.lib ole32.lib'
    cmd.exe /d /c $cmd
    if($LASTEXITCODE){throw 'Position plugin build failed'}
    if ($Test) {
        $cmd='"'+$vc+'" >nul && cl '+$flags+' /DLGT_SYNTHETIC_NATIVE "'+$root+'\plugin\tests\test_native_vise_direct.cpp" telemetry_core.obj /Fe:position-test.exe /link ws2_32.lib ole32.lib'
        cmd.exe /d /c $cmd
        if($LASTEXITCODE){throw 'Mock host build failed'}
        & .\position-test.exe .\LootGoblinPosition.asi
        if($LASTEXITCODE){throw 'Mock host test failed'}
    }
    (Get-FileHash $dest).Hash
} finally {Pop-Location}
