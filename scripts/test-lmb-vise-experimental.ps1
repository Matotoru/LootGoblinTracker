[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$OfficialArchive,[Parameter(Mandatory=$true)][string]$AsiPath,[Parameter(Mandatory=$true)][string]$DirectAsiPath,[Parameter(Mandatory=$true)][string]$LegacyAsiPath,[string]$PreviousReadonlyAsiPath,[string]$PreviousDirectAsiPath)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
if ((Get-FileHash -LiteralPath $OfficialArchive).Hash -cne '332FA77015BF4265C0BED805743C5CC403760AB1F9B37D01B5D8A366FB8755DF') { throw 'Official archive digest mismatch' }
$AsiPath=(Resolve-Path -LiteralPath $AsiPath).Path
$sha=(Get-FileHash -LiteralPath $AsiPath).Hash
$DirectAsiPath=(Resolve-Path -LiteralPath $DirectAsiPath).Path
$LegacyAsiPath=(Resolve-Path -LiteralPath $LegacyAsiPath).Path
$installer=Join-Path $PSScriptRoot 'lmb-vise-experimental.ps1'
$qa=Join-Path (Split-Path $PSScriptRoot -Parent) ('dist\qa-lmb-vise-test-'+[Guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $qa
$checks=0
function Check([bool]$Condition,[string]$What) { if (!$Condition) { throw "FAILED: $What" }; $script:checks++; Write-Host "PASS $What" }
function Run([string]$Action,[string]$Root,[string]$Source=$AsiPath) { & $installer -Action $Action -NativeRoot $Root -AsiPath $Source | Out-Null }
function Reject([string]$Action,[string]$Root,[string]$Expected,[string]$Source=$AsiPath) {
    $caught=$null
    try { Run $Action $Root $Source } catch { $caught=$_.Exception.Message }
    Check ($null -ne $caught -and $caught -like "*$Expected*") "reject $Expected (got: $caught)"
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive=[IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $OfficialArchive).Path)
$root=Join-Path $qa 'native'
$null=New-Item -ItemType Directory -Path $root,(Join-Path $root 'plugins'),(Join-Path $root 'profiles')
try {
    foreach($rel in @('vise_core.dll','ViceHook.dll','xinput1_4.dll','vise-bundle.json','profiles/1.0.2.1.json','profiles/natives.1.0.2.1.json','vise.ini')) {
        $entry=$archive.GetEntry("VISE-Runner-Bundle-1.1.0-windows-x64/$rel")
        if (!$entry) { throw "Missing $rel" }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,(Join-Path $root $rel),$false)
    }
} finally { $archive.Dispose() }
# Synthetic x64 PE header only, never executed.
$b=New-Object byte[] 512
$b[0]=77;$b[1]=90
function UInt16At([int]$At,[uint16]$N) { [Array]::Copy([BitConverter]::GetBytes($N),0,$b,$At,2) }
function UInt32At([int]$At,[uint32]$N) { [Array]::Copy([BitConverter]::GetBytes($N),0,$b,$At,4) }
UInt32At 60 64;UInt32At 64 0x4550;UInt16At 68 0x8664;UInt16At 70 1;UInt16At 84 0xf0;UInt16At 88 0x20b
[Array]::Copy([Text.Encoding]::ASCII.GetBytes('.nviimp'),0,$b,328,7)
$exe=Join-Path $root 'larp.exe'
[IO.File]::WriteAllBytes($exe,$b)
[IO.File]::WriteAllText((Join-Path $root 'release-manifest.json'),'{"version":"0.9.1"}')
[IO.File]::WriteAllText((Join-Path $root 'larp_hal.dll'),'synthetic HAL')
[IO.File]::WriteAllText((Join-Path $root 'larp_runtime.dll'),'synthetic Runtime')
$nativeManifest=Join-Path $root 'larp-manifest.json';$nativeSidecar=Join-Path $root 'larp-manifest.sha256'
function WriteNativeManifest([int]$Schema=1,[bool]$Direct=$true,[string]$Omit='',[string]$Extra='') {
    $hashes=[ordered]@{}
    foreach($name in @('larp.exe','larp_hal.dll','larp_runtime.dll')) { if ($name -ne $Omit) { $hashes[$name]=(Get-FileHash -LiteralPath (Join-Path $root $name)).Hash.ToLowerInvariant() } }
    if ($Extra) { $hashes[$Extra]='a'*64 }
    $manifest=@{schema_version=$Schema;flags=@{direct_boot=$Direct};output_sha256=$hashes}
    [IO.File]::WriteAllText($nativeManifest,($manifest | ConvertTo-Json -Compress -Depth 4))
    [IO.File]::WriteAllText($nativeSidecar,(Get-FileHash -LiteralPath $nativeManifest).Hash.ToLowerInvariant()+"`n")
}
WriteNativeManifest

[IO.File]::WriteAllText((Join-Path $root 'plugins\other-mod.asi'),'unrelated')
$t=Join-Path $root 'plugins\LootGoblinNativeLmbReadonly.asi'
$r=Join-Path $root 'plugins\.lgt-native-vise-experimental.json'
function Snapshot { return ((Get-ChildItem -LiteralPath $root -Recurse -File -Force | Sort-Object FullName | ForEach-Object { $_.FullName.Substring($root.Length)+':'+(Get-FileHash -LiteralPath $_.FullName).Hash }) -join '|') }
$base=Snapshot
Run Check $root;Check ((Snapshot) -ceq $base) 'Check does not write'
Run Install $root
Check ((Test-Path -LiteralPath $t) -and (Test-Path -LiteralPath $r)) 'desired ASI and receipt present'
Check ((Get-FileHash -LiteralPath $t).Hash -ceq $sha) 'exact ASI copied'
$after=Snapshot
Run Install $root;Check ((Snapshot) -ceq $after) 'idempotent owned reinstallation'
& $installer -Action Uninstall -NativeRoot $root -WhatIf | Out-Null; Check ((Snapshot) -ceq $after) 'WhatIf no writes'
Run Uninstall $root;Check ((Snapshot) -ceq $base) 'uninstall restores entire synthetic tree'
Run Uninstall $root;Check ((Snapshot) -ceq $base) 'unowned uninstall no writes'
[IO.File]::Copy($AsiPath,$t)
$before=Snapshot
Reject Install $root 'Identical but unowned';Run Uninstall $root;Check ((Snapshot) -ceq $before) 'same unowned ASI preserved'
[IO.File]::Delete($t)
[IO.File]::WriteAllText($t,'user owned')
$before=Snapshot;Reject Install $root 'different experimental ASI';Check ((Snapshot) -ceq $before) 'different pre-existing ASI preserved';[IO.File]::Delete($t)
Run Install $root;[IO.File]::WriteAllText($t,'modified after install')
$before=Snapshot;Reject Uninstall $root 'changed';Check ((Snapshot) -ceq $before) 'modified owned ASI/receipt preserved'
[IO.File]::Delete($t);Run Uninstall $root;Check ((Snapshot) -ceq $base) 'explicit uninstall can remove orphan receipt only'
$ordinary=Join-Path $root 'plugins\auto_tracker.asi'
[IO.File]::WriteAllText($ordinary,'legacy user mod');$before=Snapshot
Reject Install $root 'Conflicting/disabled tracker';Check ((Snapshot) -ceq $before) 'ordinary tracker coexistence refused';[IO.File]::Delete($ordinary)
$bridge=Join-Path $root 'plugins\LootGoblinScriptHookVI.asi'
[IO.File]::WriteAllText($bridge,'bridge');Reject Check $root 'Conflicting/disabled tracker';[IO.File]::Delete($bridge)
$ini=Join-Path $root 'vise.ini';$iniBytes=[IO.File]::ReadAllBytes($ini);[IO.File]::AppendAllText($ini,[Environment]::NewLine+'plugins_dir = other'+[Environment]::NewLine)
Reject Check $root 'Non-default';[IO.File]::WriteAllBytes($ini,$iniBytes)
$extra=Join-Path $root 'profiles\extra.json';[IO.File]::WriteAllText($extra,'{}');Reject Check $root 'Additional/changed';[IO.File]::Delete($extra)
$profile=Join-Path $root 'profiles\1.0.2.1.json';$profileBytes=[IO.File]::ReadAllBytes($profile);[IO.File]::AppendAllText($profile,' ');Reject Check $root 'Unknown VISE';[IO.File]::WriteAllBytes($profile,$profileBytes)
$wrong=Join-Path $qa 'wrong.asi';[IO.File]::WriteAllText($wrong,'wrong');Reject Check $root 'ASI SHA256' $wrong
$ordinaryPe=$b.Clone();[Array]::Copy([Text.Encoding]::ASCII.GetBytes('.text'),0,$ordinaryPe,328,5);[IO.File]::WriteAllBytes($exe,$ordinaryPe)
Reject Check $root 'Converted root';[IO.File]::WriteAllBytes($exe,$b)
[IO.File]::WriteAllText((Join-Path $root 'release-manifest.json'),'{"version":"0.9.0"}');Reject Check $root 'Only LMB';[IO.File]::WriteAllText((Join-Path $root 'release-manifest.json'),'{"version":"0.9.1"}')
$proxy=Join-Path $root 'xinput1_4.dll';$bin=Join-Path $root 'bin';$null=New-Item -ItemType Directory -Path $bin
[IO.File]::Move($proxy,(Join-Path $bin 'xinput1_4.dll'));Reject Check $root 'Missing required file';[IO.File]::Move((Join-Path $bin 'xinput1_4.dll'),$proxy)
$junction=Join-Path $qa 'junction';$null=New-Item -ItemType Junction -Path $junction -Target $root
Reject Check $junction 'Reparse point'
$manifestBytes=[IO.File]::ReadAllBytes($nativeManifest);$sidecarBytes=[IO.File]::ReadAllBytes($nativeSidecar)
[IO.File]::Delete($nativeSidecar);Reject Check $root 'Missing required file';[IO.File]::WriteAllBytes($nativeSidecar,$sidecarBytes)
[IO.File]::WriteAllText($nativeSidecar,('a'*64));Reject Check $root 'Native LMB manifest checksum mismatch';[IO.File]::WriteAllBytes($nativeSidecar,$sidecarBytes)
[IO.File]::Delete($nativeManifest);Reject Check $root 'Missing required file';[IO.File]::WriteAllBytes($nativeManifest,$manifestBytes)
WriteNativeManifest 2;Reject Check $root 'schema 1 and direct boot'
$bad=([Text.Encoding]::UTF8.GetString($manifestBytes)) -replace '"schema_version":1','"schema_version":"1"'
[IO.File]::WriteAllText($nativeManifest,$bad);[IO.File]::WriteAllText($nativeSidecar,(Get-FileHash -LiteralPath $nativeManifest).Hash.ToLowerInvariant());Reject Check $root 'schema 1 and direct boot'

WriteNativeManifest 1 $false;Reject Check $root 'schema 1 and direct boot'
WriteNativeManifest 1 $true 'larp_runtime.dll';Reject Check $root 'missing canonical output'
WriteNativeManifest 1 $true '' '../other';Reject Check $root 'Invalid Native LMB manifest file list'
[IO.File]::WriteAllBytes($nativeManifest,$manifestBytes);[IO.File]::WriteAllBytes($nativeSidecar,$sidecarBytes)
$runtime=Join-Path $root 'larp_runtime.dll';$runtimeBytes=[IO.File]::ReadAllBytes($runtime)
[IO.File]::AppendAllText($runtime,'changed');$before=Snapshot;Reject Install $root 'converted output changed: larp_runtime.dll';Check ((Snapshot) -ceq $before) 'invalid converted runtime does not write';[IO.File]::WriteAllBytes($runtime,$runtimeBytes)
[IO.File]::Move($runtime,(Join-Path $root 'larp_runtime_znver5.dll'));Reject Check $root 'Missing required file';[IO.File]::Move((Join-Path $root 'larp_runtime_znver5.dll'),$runtime)
# Make the converted runtime change while the private ASI is staged. Recheck
# must reject before target publication, leaving unrelated changed bytes alone.
$global:LgtFixtureNativeManifestRace=@{changed=$false;runtime=$runtime}
function Get-FileHash {
    param([string]$LiteralPath,[string]$Algorithm='SHA256')
    if (!$global:LgtFixtureNativeManifestRace.changed -and [IO.Path]::GetFileName($LiteralPath) -like '.lgt-stage-*.tmp') { [IO.File]::AppendAllText($global:LgtFixtureNativeManifestRace.runtime,'race edit');$global:LgtFixtureNativeManifestRace.changed=$true }
    Microsoft.PowerShell.Utility\Get-FileHash -LiteralPath $LiteralPath -Algorithm $Algorithm
}
try { Reject Install $root 'converted output changed: larp_runtime.dll';Check ($global:LgtFixtureNativeManifestRace.changed -and !(Test-Path -LiteralPath $t) -and !(Test-Path -LiteralPath $r)) 'native manifest revalidated after stage without publication' }
finally { Remove-Item -LiteralPath Function:\Get-FileHash -Force;Remove-Variable -Name LgtFixtureNativeManifestRace -Scope Global;[IO.File]::WriteAllBytes($runtime,$runtimeBytes) }
Check ((Snapshot) -ceq $base) 'all original synthetic files unchanged'
# Direct VISE has distinct target/receipt, and old readonly hash is uninstall-only.
$dt=Join-Path $root 'plugins\LootGoblinNativeLmbDirect.asi';$dr=Join-Path $root 'plugins\.lgt-native-vise-direct.json'
function Direct([string]$Action,[string]$Source=$DirectAsiPath) { & $installer -Action $Action -NativeRoot $root -AsiPath $Source -Backend DirectVise | Out-Null }
function RejectDirect([string]$Action,[string]$Expected,[string]$Source=$DirectAsiPath) { $caught=$null;try { Direct $Action $Source } catch {$caught=$_.Exception.Message};Check ($null -ne $caught -and $caught -like "*$Expected*") "Direct rejects $Expected ($caught)" }
Direct Check;Check ((Snapshot) -ceq $base) 'direct Check read-only'
RejectDirect Check 'ASI SHA256' $AsiPath
Reject Check $root 'ASI SHA256' $DirectAsiPath
Direct Install;Check ((Test-Path $dt) -and (Test-Path $dr) -and !(Test-Path $t) -and !(Test-Path $r)) 'direct distinct ASI and receipt only'
$ds=Snapshot;Direct Install;Check ((Snapshot) -ceq $ds) 'direct idempotent install'
Reject Install $root 'Conflicting experimental receipt';Check ((Snapshot) -ceq $ds) 'bridge refused with direct present'
Run Uninstall $root;Check ((Snapshot) -ceq $ds) 'bridge uninstall preserves direct'
Direct Uninstall;Check ((Snapshot) -ceq $base) 'direct uninstall restores synthetic tree'
Run Install $root;RejectDirect Install 'Conflicting experimental receipt';Run Uninstall $root
[IO.File]::Copy($DirectAsiPath,$dt);Reject Check $root 'Conflicting/disabled tracker';RejectDirect Install 'Identical but unowned';Direct Uninstall;Check (Test-Path $dt) 'unowned direct preserved';[IO.File]::Delete($dt)
[IO.File]::WriteAllText($dr,'{}');Reject Check $root 'Conflicting experimental receipt';[IO.File]::Delete($dr)
[IO.File]::WriteAllText((Join-Path $root 'auto_tracker.asi'),'ordinary root plugin');RejectDirect Check 'Conflicting/disabled tracker';[IO.File]::Delete((Join-Path $root 'auto_tracker.asi'))
[IO.File]::Copy($LegacyAsiPath,$t)
$legacyRecord=@{schema='lgt.native-vise-experimental.v1';mode='readonly-browser-telemetry';root=$root;relative='plugins\LootGoblinNativeLmbReadonly.asi';sha256=(Get-FileHash $LegacyAsiPath).Hash}
[IO.File]::WriteAllText($r,($legacyRecord|ConvertTo-Json -Compress))
Reject Check $root 'Receipt is not recognized';RejectDirect Install 'Conflicting experimental receipt';Run Uninstall $root;Check ((Snapshot) -ceq $base) 'prior exact owned bridge uninstall only'
Reject Check $root 'ASI SHA256' $LegacyAsiPath
if($PreviousReadonlyAsiPath -and $PreviousDirectAsiPath){
 [IO.File]::Copy((Resolve-Path -LiteralPath $PreviousReadonlyAsiPath).Path,$t)
 $prior=@{schema='lgt.native-vise-experimental.v1';mode='readonly-browser-telemetry';root=$root;relative='plugins\LootGoblinNativeLmbReadonly.asi';sha256=(Get-FileHash -LiteralPath $PreviousReadonlyAsiPath).Hash}
 [IO.File]::WriteAllText($r,($prior|ConvertTo-Json -Compress))
 Reject Check $root 'Receipt is not recognized'; Run Uninstall $root; Check ((Snapshot) -ceq $base) 'beta.1 readonly owned receipt uninstall only'
 [IO.File]::Copy((Resolve-Path -LiteralPath $PreviousDirectAsiPath).Path,$dt)
 $prior=@{schema='lgt.native-vise-experimental.v1';mode='direct-vise-position-telemetry';root=$root;relative='plugins\LootGoblinNativeLmbDirect.asi';sha256=(Get-FileHash -LiteralPath $PreviousDirectAsiPath).Hash}
 [IO.File]::WriteAllText($dr,($prior|ConvertTo-Json -Compress))
 RejectDirect Check 'Receipt is not recognized'; Direct Uninstall; Check ((Snapshot) -ceq $base) 'beta.1 direct owned receipt uninstall only'
}
$lock=Join-Path $root 'plugins\.lgt-native-vise-deploy.lock';[IO.File]::WriteAllText($lock,'foreign/stale');$before=Snapshot
RejectDirect Install 'deployment lock unavailable';Check ((Snapshot) -ceq $before) 'foreign/stale interbackend lock preserved';[IO.File]::Delete($lock)
Check ((Snapshot) -ceq $base) 'both backends leave unrelated files unchanged'
Write-Host "PASS experimental VISE fixture checks $checks; fixture: $qa"

