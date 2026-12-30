param([switch]$ReleaseStage)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$vswhere = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft Visual Studio\Installer\vswhere.exe'
$vs=& $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) {throw 'Visual Studio C++ tools required'}
$vc=Join-Path $vs 'VC\Auxiliary\Build\vcvars64.bat'
Push-Location $root
try {
    $out='dist\LootGoblinLite'
    $obj='dist\lite-build'
    if ($ReleaseStage) { $out='dist\release170\LootGoblinLite'; $obj='dist\release170\lite-build' }
    if (!(Test-Path 'dist/position-build/LootGoblinPosition.asi')) { & ./scripts/build-position.ps1 -Test }
    node lite/prepare.js $out
    if($LASTEXITCODE){throw 'Lite generation failed'}
    $flags="cl /nologo /utf-8 /std:c++20 /W4 /O2 /EHsc /MT /bigobj /DUNICODE /D_UNICODE /Ilauncher /Ilite /I$obj lite\lite.cpp $obj\app.res"
    $libs='/link /SUBSYSTEM:WINDOWS advapi32.lib bcrypt.lib windowsapp.lib comdlg32.lib ws2_32.lib shell32.lib user32.lib gdi32.lib gdiplus.lib winmm.lib d2d1.lib d3d11.lib dxgi.lib dcomp.lib dwrite.lib windowscodecs.lib ole32.lib shlwapi.lib'
    $cmd='"'+$vc+'"'+ " >nul && rc /nologo /I launcher /fo$obj\app.res lite\lite.rc && $flags /DLITE_TEST /Fo$obj\test.obj /Fe$obj\test.exe $libs && $flags /Fo$obj\lite.obj /Fe$out\LootGoblinLite.exe $libs"
    cmd.exe /c $cmd
    if($LASTEXITCODE){throw 'Compilation failed'}
    $test=Start-Process -FilePath "$root\$obj\test.exe" -WorkingDirectory "$root\$obj" -WindowStyle Hidden -Wait -PassThru
    if($test.ExitCode){throw "Native Lite test failed: $($test.ExitCode)"}
    Write-Output 'Native Lite tests passed'
    node lite/measure.js $out
    if($LASTEXITCODE){throw 'Measurement failed'}
}finally{Pop-Location}
