# Rebuild/test optional direct VISE and ordinary ASI in an isolated snapshot.
# Never installs, updates installer pins, packages or starts GTA.
[CmdletBinding()]
param([string]$VcVars)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$dist=Join-Path $root 'dist'
$stage=Join-Path $dist ('qa-native-vise-repro-'+[Guid]::NewGuid().ToString('N'))
$prefix=$root.TrimEnd('\')+'\'
function Check-Path([string]$path,[bool]$file) {
    $i=Get-Item -LiteralPath $path -Force
    if(($file -and $i.PSIsContainer) -or (!$file -and !$i.PSIsContainer) -or !$i.FullName.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)){throw "Invalid input: $path"}
    $cursor=$i
    while($cursor.FullName -ne $root){
        if($cursor.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Reparse path refused: $($cursor.FullName)"}
        $cursor=Get-Item -LiteralPath (Split-Path -Parent $cursor.FullName) -Force
    }
    return $i
}
if((Get-Item -LiteralPath $root -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Reparse project root refused'}
$null=Check-Path $dist $false
if(!$VcVars){
    $vswhere=Join-Path ([Environment]::GetEnvironmentVariable('ProgramFiles(x86)')) 'Microsoft Visual Studio\Installer\vswhere.exe'
    if(!(Test-Path -LiteralPath $vswhere -PathType Leaf)){throw 'Existing MSVC vcvars64.bat or vswhere.exe is required; nothing installed'}
    $vs=@(& $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath)
    if($LASTEXITCODE -ne 0 -or $vs.Count -ne 1){throw 'No single installed x64 MSVC toolchain found'}
    $VcVars=Join-Path $vs[0] 'VC\Auxiliary\Build\vcvars64.bat'
}
$VcVars=(Get-Item -LiteralPath $VcVars -Force).FullName
if($VcVars -notmatch '^[A-Za-z]:[\\/]([^%!"\r\n]+[\\/])?VC[\\/]Auxiliary[\\/]Build[\\/]vcvars64\.bat$' -or !(Test-Path -LiteralPath $VcVars -PathType Leaf)){throw 'Provide installed MSVC x64 vcvars64.bat'}
$sdkExpected=[ordered]@{
 'plugin\cpp\vise_sdk\vise.h'='2E55BA883D8EA95CC8CCB2DE00BCEEA0DB4DBB37F5F3DE62C0422AF3AF6D4CB7'
 'plugin\cpp\vise_sdk\LICENSE'='7D03172FE49E3F60466BADAC47B3DDF015C3B3C5BCA7AFBDF55921F21C030C3D'
}
foreach($rel in $sdkExpected.Keys){
    $src=Check-Path (Join-Path $root $rel) $true
    if((Get-FileHash -LiteralPath $src.FullName).Hash -cne $sdkExpected[$rel]){throw "Pinned official VISE v1.1.0 SDK input changed: $rel"}
}
if(Test-Path -LiteralPath $stage){throw 'QA stage unexpectedly exists'}
$null=New-Item -ItemType Directory -Path $stage
$srcRoot=Join-Path $stage 'src'
$manifest=[ordered]@{}
function Copy-Input([string]$rel){
    if([IO.Path]::IsPathRooted($rel) -or $rel -match '(^|[\\/])\.\.([\\/]|$)' -or $manifest.Contains($rel)){throw "Invalid or duplicate input $rel"}
    $src=Check-Path (Join-Path $root $rel) $true
    $dst=[IO.Path]::GetFullPath((Join-Path $srcRoot $rel))
    if(!$dst.StartsWith($srcRoot+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Escaping snapshot path'}
    $hash=(Get-FileHash -LiteralPath $src.FullName).Hash
    $null=New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dst)
    [IO.File]::Copy($src.FullName,$dst,$false)
    if((Get-FileHash -LiteralPath $dst).Hash -cne $hash){throw "Source changed while copying: $rel"}
    $manifest[$rel]=$hash
}
function Copy-Headers([string]$rel,[switch]$Recurse) {
    $folder=Check-Path (Join-Path $root $rel) $false
    foreach($f in (Get-ChildItem -LiteralPath $folder.FullName -File -Recurse:$Recurse | Sort-Object FullName)){
        if($f.Extension -in @('.h','.hpp','.inc')){Copy-Input $f.FullName.Substring($prefix.Length)}
    }
}
Copy-Headers 'plugin\cpp'
Copy-Input 'launcher\sony_pad.h'
foreach($rel in @('plugin\cpp\telemetry_core.cpp','plugin\cpp\native_hooks.cpp','plugin\cpp\auto_tracker.cpp','plugin\cpp\native_vise.cpp',
    'plugin\cpp\vise_sdk\vise.h','plugin\cpp\vise_sdk\LICENSE',
    'plugin\tests\test_plugin.cpp','plugin\tests\test_player_tick_adapter.cpp','plugin\tests\test_loot_coords_adapter.cpp',
    'plugin\tests\test_native_command_lifecycle.cpp','plugin\tests\test_activity_flags_adapter.cpp','plugin\tests\test_native_lmb_readonly.cpp',
    'plugin\tests\test_native_vise_direct.cpp','plugin\tests\test_native_lmb_map_commands.cpp',
    'plugin\tests\test_native_vise_progress.cpp','plugin\tests\test_native_vise_candidate_gate.cpp','plugin\tests\test_story_checklist_adapter.cpp',
    'vendor\gta6-modding-sdk\runtime\src\mock_backend.c')){Copy-Input $rel}
Copy-Headers 'vendor\scripthook-vi\sdk\include' -Recurse
Copy-Headers 'vendor\gta6-modding-sdk\include' -Recurse
Copy-Headers 'vendor\gta6-modding-sdk\runtime\src'
foreach($rel in $sdkExpected.Keys){if($manifest[$rel] -cne $sdkExpected[$rel]){throw "SDK changed before snapshot: $rel"}}
$manifest | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath (Join-Path $stage 'input-sha256.json') -Encoding UTF8

$run=Join-Path $stage 'run.cmd'
$cmd=@'
@echo off
call "@VCVARS@" >nul
if errorlevel 1 exit /b 1
set "CPP=src\plugin\cpp"
set "TESTS=src\plugin\tests"
set "SHVI=src\vendor\scripthook-vi\sdk\include"
set "G6SDK=src\vendor\gta6-modding-sdk\include"
set "G6RUN=src\vendor\gta6-modding-sdk\runtime\src"
set "CFLAGS=/nologo /std:c++20 /EHsc /utf-8 /W4 /O2 /MT"
cl %CFLAGS% /I"%CPP%" /c "%CPP%\telemetry_core.cpp" /Fo:telemetry_core.obj
if errorlevel 1 exit /b 1
cl %CFLAGS% /I"%CPP%" /c "%CPP%\native_hooks.cpp" /Fo:native_hooks.obj
if errorlevel 1 exit /b 1
cl %CFLAGS% /LD /I"%CPP%" /I"%SHVI%" "%CPP%\auto_tracker.cpp" telemetry_core.obj native_hooks.obj /Fe:auto_tracker.asi /link ws2_32.lib user32.lib ole32.lib
if errorlevel 1 exit /b 1
cl /nologo /std:c11 /W3 /O2 /MT /DG6_BUILDING_RUNTIME=1 /I"%G6SDK%" /I"%G6RUN%" /c "%G6RUN%\mock_backend.c" /Fo:mock_backend.obj
if errorlevel 1 exit /b 1
cl %CFLAGS% /DG6_BUILDING_RUNTIME=1 /I"%CPP%" /I"%SHVI%" /I"%G6SDK%" /I"%G6RUN%" "%TESTS%\test_plugin.cpp" telemetry_core.obj native_hooks.obj mock_backend.obj /Fe:plugin_tests.exe /link ws2_32.lib gdi32.lib user32.lib ole32.lib
if errorlevel 1 exit /b 1
for %%T in (test_player_tick_adapter test_loot_coords_adapter test_native_command_lifecycle test_activity_flags_adapter test_story_checklist_adapter test_native_lmb_readonly) do (
    cl %CFLAGS% /I"%CPP%" /I"%SHVI%" "%TESTS%\%%T.cpp" telemetry_core.obj native_hooks.obj /Fe:%%T.exe /link ws2_32.lib user32.lib ole32.lib
    if errorlevel 1 exit /b 1
)
for %%T in (plugin_tests test_player_tick_adapter test_loot_coords_adapter test_native_command_lifecycle test_activity_flags_adapter test_story_checklist_adapter) do (
    %%T.exe
    if errorlevel 1 exit /b 1
)
copy /y auto_tracker.asi LootGoblinNativeLmbReadonly.asi >nul
if errorlevel 1 exit /b 1
test_native_lmb_readonly.exe LootGoblinNativeLmbReadonly.asi
if errorlevel 1 exit /b 1
cl %CFLAGS% /WX /LD /I"%CPP%" "%CPP%\native_vise.cpp" telemetry_core.obj /Fe:LootGoblinNativeLmbDirect.asi /link ws2_32.lib ole32.lib
if errorlevel 1 exit /b 1
cl %CFLAGS% /WX /I"%CPP%" "%TESTS%\test_native_vise_direct.cpp" telemetry_core.obj /Fe:test_native_vise_direct.exe /link ws2_32.lib ole32.lib
if errorlevel 1 exit /b 1
cl %CFLAGS% /WX /DLGT_SYNTHETIC_NATIVE /I"%CPP%" "%TESTS%\test_native_vise_direct.cpp" telemetry_core.obj /Fe:test_native_vise_direct_pe.exe /link ws2_32.lib ole32.lib
if errorlevel 1 exit /b 1
test_native_vise_direct.exe LootGoblinNativeLmbDirect.asi
if errorlevel 1 exit /b 1
test_native_vise_direct_pe.exe LootGoblinNativeLmbDirect.asi
if errorlevel 1 exit /b 1
for %%T in (test_native_lmb_map_commands test_native_vise_progress test_native_vise_candidate_gate) do (
    cl %CFLAGS% /WX /I"%CPP%" "%TESTS%\%%T.cpp" /Fe:%%T.exe
    if errorlevel 1 exit /b 1
    %%T.exe
    if errorlevel 1 exit /b 1
)
echo All isolated native VISE tests passed.
'@
[IO.File]::WriteAllText($run,$cmd.Replace('@VCVARS@',$VcVars),[Text.Encoding]::ASCII)
Write-Output "Isolated snapshot: $stage ($($manifest.Count) inputs)"
Push-Location -LiteralPath $stage
try{
    # Test fixture binds loopback 8766 exclusively. If a service owns it,
    # fixture fails before native callback/send and never touches it.
    & cmd.exe /d /c run.cmd | Tee-Object -FilePath (Join-Path $stage 'build.log')
    if($LASTEXITCODE -ne 0){throw "Native isolated build/test failed: $stage"}
} finally {Pop-Location}
foreach($rel in $manifest.Keys){
    $source=Check-Path (Join-Path $root $rel) $true
    if((Get-FileHash -LiteralPath (Join-Path $srcRoot $rel)).Hash -cne $manifest[$rel] -or
       (Get-FileHash -LiteralPath $source.FullName).Hash -cne $manifest[$rel]){throw "Input drift: $rel"}
}
$outputs=[ordered]@{}
foreach($name in @('auto_tracker.asi','LootGoblinNativeLmbReadonly.asi','LootGoblinNativeLmbDirect.asi')){
    $outputs[$name]=(Get-FileHash -LiteralPath (Join-Path $stage $name)).Hash
}
if($outputs['auto_tracker.asi'] -cne $outputs['LootGoblinNativeLmbReadonly.asi']){throw 'Read-only alias bytes differ'}
$outputs | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $stage 'artifact-sha256.json') -Encoding UTF8
Write-Output "PASS: $($manifest.Count) inputs unchanged; new isolated artifacts only; installer pins untouched."
$outputs | ConvertTo-Json

