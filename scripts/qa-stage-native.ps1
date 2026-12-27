# Reproducible isolated native QA build. Never publishes or launches GTA.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$AsiPath,
    [Parameter(Mandatory=$true)][ValidatePattern('^[0-9A-Fa-f]{64}$')][string]$AsiSha256,
    [string]$DirectViseAsiPath,
    [string]$DirectViseAsiSha256,
    [switch]$StageOnly
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$dist=Join-Path $root 'dist'
$stage=Join-Path $dist ('qa-staged-native-'+[Guid]::NewGuid().ToString('N'))
$rootPrefix=$root.TrimEnd('\')+'\'
$expected=$AsiSha256.ToUpperInvariant()
function Check-Source([string]$file) {
    $i=Get-Item -LiteralPath $file -Force
    if($i.PSIsContainer -or !$i.FullName.StartsWith($rootPrefix,[StringComparison]::OrdinalIgnoreCase)) {
        throw 'Source is not a regular file in the project'
    }
    $item=$i
    while($item.FullName -ne $root) {
        if($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Reparse source refused'}
        $item=Get-Item -LiteralPath (Split-Path -Parent $item.FullName) -Force
    }
    return $i
}
$asi=Check-Source ([IO.Path]::GetFullPath($AsiPath))
if($asi.Name -ne 'auto_tracker.asi' -or !$asi.FullName.StartsWith($dist+'\qa-',[StringComparison]::OrdinalIgnoreCase)) {
    throw 'Select an explicitly tested ASI from an isolated dist/qa-* build, not the live or default plugin'
}
if((Get-FileHash -LiteralPath $asi.FullName -Algorithm SHA256).Hash -ne $expected) {throw 'Tested ASI SHA-256 mismatch'}
$direct=$null
if($DirectViseAsiPath -or $DirectViseAsiSha256){
    if(!$DirectViseAsiPath -or $DirectViseAsiSha256 -notmatch '^[0-9a-fA-F]{64}$'){throw 'Direct VISE artifact path and SHA-256 must both be explicit'}
    $direct=Check-Source ([IO.Path]::GetFullPath($DirectViseAsiPath))
    if($direct.Name -ne 'LootGoblinNativeLmbDirect.asi' -or !$direct.FullName.StartsWith($dist+'\qa-',[StringComparison]::OrdinalIgnoreCase)){throw 'Only isolated tested Direct VISE ASI is accepted'}
    if((Get-FileHash -LiteralPath $direct.FullName -Algorithm SHA256).Hash -ne $DirectViseAsiSha256){throw 'Direct VISE ASI SHA-256 mismatch'}
}
if(Test-Path -LiteralPath $stage) {throw 'QA stage unexpectedly exists'}
if((Get-Item -LiteralPath $dist -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Reparse dist refused'}
New-Item -ItemType Directory -Path $stage | Out-Null
$manifest=[ordered]@{}
$sources=[ordered]@{}
function Copy-Input([string]$relative,[string]$sourceRelative=$relative) {
    if([IO.Path]::IsPathRooted($relative) -or $relative -match '(^|[\\/])\.\.([\\/]|$)') {throw 'Nonlocal output path'}
    $dest=[IO.Path]::GetFullPath((Join-Path $stage $relative))
    if(!$dest.StartsWith($stage+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Nonlocal stage path'}
    $src=Check-Source (Join-Path $root $sourceRelative)
    if($manifest.Contains($relative)) {throw 'Duplicate stage file'}
    $hash=(Get-FileHash -LiteralPath $src.FullName -Algorithm SHA256).Hash
    New-Item -ItemType Directory -Path (Split-Path -Parent $dest) -Force | Out-Null
    Copy-Item -LiteralPath $src.FullName -Destination $dest
    if((Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash -ne $hash){throw 'Source changed during copy'}
    $manifest[$relative]=$hash
    $sources[$relative]=$src.FullName
}
function Depth-Files([string]$dir,[string[]]$extensions,[switch]$Recursive) {
    $path=Join-Path $root $dir
    $folder=Get-Item -LiteralPath $path -Force
    if(!$folder.PSIsContainer -or ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Invalid input folder'}
    foreach($f in Get-ChildItem -LiteralPath $path -File -Recurse:$Recursive) {
        if($extensions -contains $f.Extension.ToLowerInvariant()) {Copy-Input $f.FullName.Substring($rootPrefix.Length)}
    }
}
# Explicit project/source whitelist. No server config, progress, save data,
# personal settings, local keys, installed EXEs, or game folders are copied.
Depth-Files 'launcher' @('.cpp','.h','.inl','.rc','.ico','.ps1')
Depth-Files 'lite' @('.cpp','.h','.inl','.inc','.rc','.js','.py','.ps1','.md','.cmd')
Depth-Files 'plugin\cpp' @('.h','.cpp')
Copy-Input 'plugin\cpp\vise_sdk\vise.h'
Copy-Input 'plugin\cpp\vise_sdk\LICENSE'
foreach($f in @('pickup_natives.ini','pickup_natives.json')){Copy-Input ('plugin\cpp\'+$f)}
Copy-Input 'plugin\build\auto_tracker.asi' $asi.FullName.Substring($rootPrefix.Length)
if($direct){Copy-Input 'plugin\build\LootGoblinNativeLmbDirect.asi' $direct.FullName.Substring($rootPrefix.Length)}
Depth-Files 'server' @('.js','.py')
foreach($f in @('collection_details.json','map_coordinates.json','place_precision.json','standout_details.json','standout_keys.json','standout_wire_keys.json','story_missions.json','unnamed_collectibles.json','verified_containers.json','world_placements.json')) {Copy-Input ('server\'+$f)}
if(Test-Path -LiteralPath (Join-Path $root 'server\map_coordinates_cache.json')){Copy-Input 'server\map_coordinates_cache.json'}
foreach($f in Get-ChildItem -LiteralPath (Join-Path $root 'server') -File -Filter 'reviewed_*.json'){Copy-Input ('server\'+$f.Name)}
foreach($f in @('app.js','collection.js','index.html','overlay-atlas.json','overlay-atlas.png','pin_aliases.js','weapon_locations.js','weapon_positions.js')){Copy-Input ('dashboard\'+$f)}
Depth-Files 'vendor\gta6-hash-database\data\save' @('.tsv')
Depth-Files 'vendor\gta6-native-db\names' @('.tsv','.json')
Depth-Files 'vendor\gta6-weapons-data' @('.json')
Depth-Files 'vendor\save-garage\engine' @('.py') -Recursive
foreach($f in @('vendor\save-garage\LICENSE','vendor\save-garage\NOTICE','vendor\save-garage\ui\map\places.json','vendor\save-garage\ui\map\places-vehicles.json','vendor\scripthook-vi\LICENSE')){Copy-Input $f}
# Repository bundled interpreter/dependencies, not a local Python user environment.
Depth-Files 'runtime\python' @('.dll','.exe','.pyd','.py','.pyi','.txt','.zip','.cat','.pth','._pth','.pem') -Recursive
foreach($f in @('runtime\scripthook-vi\runner\runner\xinput1_4.dll','runtime\scripthook-vi\runner\runner\shvi\ScriptHookVI.dll','runtime\scripthook-vi\runner\runner\shvi\shvi_crash.exe','runtime\scripthook-vi\mods-folder\extras\native_table_full.json')) {Copy-Input $f}
foreach($relative in $manifest.Keys){
    if((Get-FileHash -LiteralPath $sources[$relative] -Algorithm SHA256).Hash -ne $manifest[$relative]){throw 'Checkout changed while constructing isolation snapshot; retry after edits stop'}
}
$manifest | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath (Join-Path $stage 'qa-input-sha256.json') -Encoding utf8
Write-Output "QA stage: $stage"
Write-Output "Input files: $($manifest.Count)"
if($StageOnly){return}
$stable=[ordered]@{}
foreach($relative in @('LootGoblinTracker.exe','dist\LootGoblinLite\LootGoblinLite.exe','dist\release170\Full-LootGoblinTracker-Portable.zip','dist\release170\Lite-LootGoblinTracker.zip')){
    $file=Join-Path $root $relative
    if(Test-Path -LiteralPath $file){$stable[$file]=(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash}
}
# LITE_TEST must never enter its user-fixture comparison route by inheritance.
$hadCompare=Test-Path Env:LITE_COMPARE_FILE
$oldCompare=$env:LITE_COMPARE_FILE
Push-Location $stage
try{
    $env:LITE_COMPARE_FILE=$null
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $stage 'launcher\build_launcher.ps1')
    if($LASTEXITCODE){throw 'Isolated Full build failed'}
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $stage 'lite\build.ps1')
    if($LASTEXITCODE){throw 'Isolated Lite build or LITE_TEST failed'}
    $embedded=Join-Path $stage 'dist\LootGoblinLite\plugin\shvi\plugins\auto_tracker.asi'
    if((Get-FileHash -LiteralPath $embedded -Algorithm SHA256).Hash -ne $expected){throw 'Lite ASI differs from selected tested artifact'}
    $outputs=@('LootGoblinTracker.exe','dist\LootGoblinLite\LootGoblinLite.exe','dist\lite-build\test.exe','dist\LootGoblinLite\pins.json')
    if($direct){
        $directStaged='plugin\build\LootGoblinNativeLmbDirect.asi'
        if((Get-FileHash -LiteralPath (Join-Path $stage $directStaged) -Algorithm SHA256).Hash -ne $DirectViseAsiSha256){throw 'Staged Direct ASI differs from selected artifact'}
        $outputs+= $directStaged
    }
    $outHashes=[ordered]@{}
    foreach($name in $outputs){$outHashes[$name]=(Get-FileHash -LiteralPath (Join-Path $stage $name) -Algorithm SHA256).Hash}
    $outHashes | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $stage 'qa-output-sha256.json') -Encoding utf8
    Write-Output 'Isolated Full/Lite build and synthetic LITE_TEST PASS.'
    $outHashes
}finally{
    if($hadCompare){$env:LITE_COMPARE_FILE=$oldCompare}else{$env:LITE_COMPARE_FILE=$null}
    Pop-Location
    foreach($path in $stable.Keys){if((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $stable[$path]){throw 'Original stable file changed'}}
}
