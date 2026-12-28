[CmdletBinding(SupportsShouldProcess=$true)]
param([ValidateSet('Check','Install','Uninstall')][string]$Action='Check',
 [Parameter(Mandatory=$true)][string]$NativeRoot,[string]$AsiPath,
 [ValidateSet('ReadonlyBridge','DirectVise')][string]$Backend='ReadonlyBridge')
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
# Explicit experimental path only; not invoked by Full/Lite normal deploy.
# Official VISE 1.1.0 Windows bound package SHA256:
# 332FA77015BF4265C0BED805743C5CC403760AB1F9B37D01B5D8A366FB8755DF
$LegacyReadonlyAsi='48B083D729A826C827171B30A127C928DDEAB4648A43F5C7E06ED669F4380F99'
$PreviousReadonlyAsi='89CA657211A8DDCFDB6087FFCEE2EE2C47FC1003137E8600E8813C1648FFB70A' # v1.7.1-beta.1, uninstall only
$PreviousDirectAsi='E1364A78792DB2C843A4592ECDFB3F626B7A6367C80100D8690580D584A0B206' # v1.7.1-beta.1, uninstall only
$ReadonlyAsi='E1CF173F8E63C39355CF60B812526E0F0B65CB3E0DB92AC716ADE243CF420BED'
$DirectAsi='5AE006F01FFA2A9AA94091A851AAEFAE7D124D9114D05402385287A20D88D926'
$ExpectedAsi=if ($Backend -eq 'DirectVise') {$DirectAsi} else {$ReadonlyAsi}
$Official=@{
'vise_core.dll'='F4A7CEF12FE1A80E9CB891EA060601C2D2C4E4107C10557B3222B7DC42FCF3BC'
'xinput1_4.dll'='1468947B34A42FD3CC6FAFFA6BB70BBD2C3ADE378710E23CC8C4CFED31864873'
'vise-bundle.json'='84FEF195E22129F23A283AD576C0342585B5BDC65FF6A463DCF5C668D058AE69'
'profiles\1.0.2.1.json'='4F13109F83F8010214A173D26952297BA84E72FDE2EA01D2E1ECB859873F2BE4'
'profiles\natives.1.0.2.1.json'='2AE5631F14F1C71BA3309EC6371226841128AF288C10C6068C3819B2E24E15FD'
'ViceHook.dll'='20E3D4A7DEC9E66D290CBB03AF425465450254021FC3425B027C4B70FDF9ABA2'
}
function SafePath([string]$Path) {
 if ($Path -notmatch '^[A-Za-z]:[\\/]' -or $Path.Substring(2).Contains(':')) { throw "Use an absolute local path: $Path" }
 $p=[IO.Path]::GetFullPath($Path)
 $drive=[IO.Path]::GetPathRoot($p);$cur=$drive
 foreach($part in ($p.Substring($drive.Length) -split '[\\/]')) {
  if (!$part) { continue };$cur=Join-Path $cur $part
  $item=Get-Item -LiteralPath $cur -Force -ErrorAction SilentlyContinue
  if ($null -ne $item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "Reparse point/junction is not supported: $cur" }
 }
 return $p
}
function RequireFile([string]$Path) {
 $p=SafePath $Path
 if (!(Test-Path -LiteralPath $p -PathType Leaf)) { throw "Missing required file: $p" }
 return $p
}
function HasFile([string]$Path) { return (Test-Path -LiteralPath (SafePath $Path)) }
function HashFile([string]$Path) { return (Get-FileHash -LiteralPath (RequireFile $Path) -Algorithm SHA256).Hash }
function SmallText([string]$Path,[int]$Max=1048576) {
 $p=RequireFile $Path
 if ((Get-Item -LiteralPath $p).Length -gt $Max) { throw "Unexpectedly large file: $p" }
 return [IO.File]::ReadAllText($p)
}
function IsNativePE([string]$Path) {
 $s=[IO.File]::OpenRead((RequireFile $Path))
 try {
  $reader=[IO.BinaryReader]::new($s);$b=$reader.ReadBytes([int][Math]::Min(65536,$s.Length))
  if ($b.Length -lt 64 -or $b[0] -ne 77 -or $b[1] -ne 90) { return $false }
  $pe=[BitConverter]::ToUInt32($b,60)
  if ($pe -lt 64 -or $pe -gt ($b.Length-26)) { return $false }
  if ([BitConverter]::ToUInt32($b,$pe) -ne 0x4550 -or [BitConverter]::ToUInt16($b,$pe+4) -ne 0x8664) { return $false }
  $count=[BitConverter]::ToUInt16($b,$pe+6);$opt=[BitConverter]::ToUInt16($b,$pe+20)
  if (!$count -or $opt -lt 2 -or [BitConverter]::ToUInt16($b,$pe+24) -ne 0x20b -or $opt -gt ($b.Length-$pe-24)) { return $false }
  $sections=$pe+24+$opt
  if ($count -gt [Math]::Floor(($b.Length-$sections)/40)) { return $false }
  for($i=0;$i -lt $count;$i++) { if ([Text.Encoding]::ASCII.GetString($b,$sections+$i*40,4) -ceq '.nvi') { return $true } }
  return $false
 } finally { $s.Dispose() }
}
$root=(SafePath $NativeRoot).TrimEnd('\')
if ($root -notmatch '^[A-Za-z]:\\.+') { throw 'Refusing a drive root.' }
if (!(Test-Path -LiteralPath $root -PathType Container)) { throw "Native root missing: $root" }
$plugins=SafePath (Join-Path $root 'plugins')
if (!(Test-Path -LiteralPath $plugins -PathType Container)) { throw 'Existing root VISE plugins directory required.' }
$mode=if ($Backend -eq 'DirectVise') {'direct-vise-position-telemetry'} else {'readonly-browser-telemetry'}
$relative=if ($Backend -eq 'DirectVise') {'plugins\LootGoblinNativeLmbDirect.asi'} else {'plugins\LootGoblinNativeLmbReadonly.asi'}
$receiptName=if ($Backend -eq 'DirectVise') {'.lgt-native-vise-direct.json'} else {'.lgt-native-vise-experimental.json'}
$otherReceiptName=if ($Backend -eq 'DirectVise') {'.lgt-native-vise-experimental.json'} else {'.lgt-native-vise-direct.json'}
$target=SafePath (Join-Path $root $relative)
$receipt=SafePath (Join-Path $plugins $receiptName)
function ExistingReceipt {
 if (!(HasFile $receipt)) { return $null }
 $r=SmallText $receipt 16384 | ConvertFrom-Json
 if ($r.schema -cne 'lgt.native-vise-experimental.v1' -or $r.mode -cne $mode -or
  $r.root -ne $root -or $r.relative -cne $relative -or ($r.sha256 -cne $ExpectedAsi -and !($Action -eq 'Uninstall' -and (($Backend -eq 'ReadonlyBridge' -and @($LegacyReadonlyAsi,$PreviousReadonlyAsi) -ccontains $r.sha256) -or ($Backend -eq 'DirectVise' -and $r.sha256 -ceq $PreviousDirectAsi))))) { throw 'Receipt is not recognized. No files changed.' }
 return $r
}
function ConfirmStopped {
 if (@(Get-Process -Name 'larp','Native-VI' -ErrorAction SilentlyContinue).Count) { throw 'Close the native game before changing files.' }
}
if ($Action -eq 'Uninstall') {
 $r=ExistingReceipt
 if ($null -eq $r) { Write-Output 'No owned experimental deployment. Nothing removed.'; return }
 ConfirmStopped
 if ((HasFile $target) -and (HashFile $target) -cne $r.sha256) { throw 'Owned ASI has changed. Preserving it and receipt.' }
 if (!$PSCmdlet.ShouldProcess($target,'Remove unchanged owned experimental ASI and receipt')) { return }
 ConfirmStopped
 $r=ExistingReceipt
 if ($null -eq $r) { throw 'Receipt disappeared. Nothing removed.' }
 if (HasFile $target) {
  if ((HashFile $target) -cne $r.sha256) { throw 'Owned ASI has changed. Preserving it and receipt.' }
  [IO.File]::Delete((RequireFile $target))
 }
 [IO.File]::Delete((RequireFile $receipt))
 Write-Output 'Only unchanged owned experimental files removed; VISE, loader and other mods untouched.'
 return
}
function ConfirmNativeManifest {
 # LMB v0.9.1 NativeManifest::load_as/check_ready require the checksum sidecar,
 # direct boot schema 1 and the canonical published executable/HAL/runtime.
 # The converter installs the selected optimized runtime as larp_runtime.dll.
 # The sidecar is an integrity check, not an upstream signature or game proof.
 $manifestPath=Join-Path $root 'larp-manifest.json'
 $sidecarPath=Join-Path $root 'larp-manifest.sha256'
 $recorded=(SmallText $sidecarPath 1024).Trim()
 if ($recorded -notmatch '^[0-9a-fA-F]{64}$') { throw 'Invalid Native LMB manifest checksum sidecar.' }
 $manifestFile=RequireFile $manifestPath
 if ((Get-Item -LiteralPath $manifestFile).Length -gt 4194304) { throw 'Native LMB manifest exceeds review bound.' }
 # Hash the same bytes we parse; do not hash one revision and parse another.
 $bytes=[IO.File]::ReadAllBytes($manifestFile)
 $digest=[Security.Cryptography.SHA256]::Create()
 try { $actual=[BitConverter]::ToString($digest.ComputeHash($bytes)).Replace('-','') } finally { $digest.Dispose() }
 if ($actual -ne $recorded) { throw 'Native LMB manifest checksum mismatch.' }
 $m=[Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json
 if ($null -eq $m -or ($m.schema_version -isnot [int] -and $m.schema_version -isnot [long]) -or $m.schema_version -ne 1 -or $m.flags.direct_boot -isnot [bool] -or !$m.flags.direct_boot -or $m.output_sha256 -isnot [pscustomobject]) { throw 'Native LMB manifest requires schema 1 and direct boot.' }
 # Reject path traversal and case aliases recognized by the JSON parser / map. Only the three
 # official launch-critical records are read here, matching LMB check_ready.
 $seen=@{}
 foreach($property in $m.output_sha256.PSObject.Properties) {
  $name=$property.Name
  if ($name -notmatch '^[^\\:/]+(?:/[^\\:/]+)*$' -or ($name -split '/') -contains '.' -or ($name -split '/') -contains '..' -or $seen.ContainsKey($name) -or $property.Value -isnot [string] -or $property.Value -notmatch '^[0-9a-fA-F]{64}$') { throw 'Invalid Native LMB manifest file list.' }
  $seen[$name]=$true
 }
 foreach($name in @('larp.exe','larp_hal.dll','larp_runtime.dll')) {
  $entry=@($m.output_sha256.PSObject.Properties | Where-Object { $_.Name -ceq $name })
  if ($entry.Count -ne 1) { throw "Native LMB manifest missing canonical output: $name" }
  if ((HashFile (Join-Path $root $name)) -ne $entry[0].Value) { throw "Native LMB converted output changed: $name" }
 }
}
function ConfirmHost {
 $manifest=SmallText (Join-Path $root 'release-manifest.json') | ConvertFrom-Json
 if ($manifest.version -ne '0.9.1') { throw 'Only LMB 0.9.1 Native Setup was reviewed.' }
 if (!(IsNativePE (Join-Path $root 'larp.exe'))) { throw 'Converted root larp.exe (.nvi* x64 PE) required. Hosted/legacy setup is not supported here.' }
 ConfirmNativeManifest
 foreach($rel in $Official.Keys) {
  if ((HashFile (Join-Path $root $rel)) -cne $Official[$rel]) { throw "Unknown VISE v1.1.0 package file: $rel. Install is blocked (nothing replaced)." }
 }
 $profileDir=SafePath (Join-Path $root 'profiles')
 $profileNames=@(Get-ChildItem -LiteralPath $profileDir -File -Force -Filter '*.json' | ForEach-Object { $_.Name })
 if ($profileNames.Count -ne 2 -or '1.0.2.1.json' -notin $profileNames -or 'natives.1.0.2.1.json' -notin $profileNames) { throw 'Additional/changed VISE profiles not reviewed.' }
 $ini=Join-Path $root 'vise.ini'
 if (HasFile $ini) {
  foreach($line in ((SmallText $ini) -split '\r?\n')) {
   if ($line -match '^\s*plugins_dir\s*=\s*(.*?)\s*$' -and $Matches[1] -notmatch '^(plugins|[.][\\/]plugins)[\\/]?$') { throw 'Non-default VISE plugins_dir is not supported.' }
  }
 }
 if (HasFile (Join-Path $plugins $otherReceiptName)) { throw 'Conflicting experimental receipt. Explicitly uninstall the other backend first.' }
 foreach($dir in @('.','plugins','plugins\.disabled','mods','shvi\plugins','mods\shvi\plugins','plugins\shvi\plugins','bin\plugins','bin\mods')) {
  foreach($name in @('auto_tracker.asi','auto_tracker.asi.disabled','LootGoblinScriptHookVI.asi','LootGoblinNativeLmbReadonly.asi','LootGoblinNativeLmbReadonly.asi.disabled','LootGoblinNativeLmbDirect.asi','LootGoblinNativeLmbDirect.asi.disabled','LootGoblinScriptHookVI.asi.disabled')) {
   $path=SafePath (Join-Path $root (Join-Path $dir $name))
   if ($path -ne $target -and (HasFile $path)) { throw "Conflicting/disabled tracker at $path. No files changed." }
  }
 }
}
ConfirmHost
if (!$AsiPath) { throw 'Explicit -AsiPath to the reviewed experimental ASI is required.' }
$source=RequireFile $AsiPath
if ($source -eq $target) { throw 'Source and target must differ.' }
if ((HashFile $source) -cne $ExpectedAsi) { throw 'ASI SHA256 does not match the reviewed experimental build.' }
$r=ExistingReceipt
if (HasFile $target) {
 if ((HashFile $target) -cne $ExpectedAsi) { throw 'A different experimental ASI exists. Preserving the existing file.' }
 if ($null -eq $r) { throw 'Identical but unowned ASI exists. No adoption or removal performed.' }
 Write-Output 'Verified existing owned deployment; no writes needed.'; return
}
if ($null -ne $r) { throw 'Receipt exists but ASI missing. Uninstall the receipt explicitly before re-deployment.' }
if ($Action -eq 'Check') {
 Write-Output "Eligible: exact reviewed native layout + VISE package + $Backend ASI; no files changed."
 Write-Output 'Experimental Full browser position telemetry only. No live pickups, GPS, native overlay or Lite support; real game test pending.'
 return
}
ConfirmStopped
if (!$PSCmdlet.ShouldProcess($target,'Install selected experimental ASI and its ownership receipt')) { return }
# Serialize both opt-in backends during publication. A stale/foreign lock is never
# adopted or deleted. Check remains read-only and uninstall cannot introduce a plugin.
$lock=SafePath (Join-Path $plugins '.lgt-native-vise-deploy.lock')
try { $lockStream=[IO.FileStream]::new($lock,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None,4096,[IO.FileOptions]::DeleteOnClose) } catch { throw 'Experimental deployment lock unavailable; another deployment or foreign/stale lock may exist.' }
try {
ConfirmHost;ConfirmStopped
if ((HasFile $target) -or (HasFile $receipt)) { throw 'Destination changed during check; retry.' }
$token=[Guid]::NewGuid().ToString('N')
$tempAsi=SafePath (Join-Path $plugins ('.lgt-stage-'+$token+'.tmp'))
$tempReceipt=SafePath (Join-Path $plugins ('.lgt-receipt-'+$token+'.tmp'))
$targetCreated=$false
try {
 [IO.File]::Copy($source,$tempAsi,$false)
 if ((HashFile $tempAsi) -cne $ExpectedAsi) { throw 'Staged copy hash mismatch.' }
 $record=[ordered]@{schema='lgt.native-vise-experimental.v1';mode=$mode;root=$root;relative=$relative;sha256=$ExpectedAsi}
 $json=$record | ConvertTo-Json -Compress
 $stream=[IO.File]::Open($tempReceipt,[IO.FileMode]::CreateNew)
 try { $bytes=[Text.Encoding]::UTF8.GetBytes($json);$stream.Write($bytes,0,$bytes.Length) } finally { $stream.Dispose() }
 ConfirmHost;ConfirmStopped
 [IO.File]::Move((RequireFile $tempAsi),(SafePath $target))
 $targetCreated=$true
 [IO.File]::Move((RequireFile $tempReceipt),(SafePath $receipt))
} catch {
 if ($targetCreated -and (HasFile $target) -and (HashFile $target) -ceq $ExpectedAsi) { [IO.File]::Delete((RequireFile $target)) }
 throw
} finally {
 if (HasFile $tempAsi) { [IO.File]::Delete((RequireFile $tempAsi)) }
 if (HasFile $tempReceipt) { [IO.File]::Delete((RequireFile $tempReceipt)) }
}
} finally {
 $lockStream.Dispose()
}
Write-Output 'Installed selected experimental ASI + receipt only; no other files changed.'
Write-Output 'Full browser position telemetry only. Save/manual progress independent. No live pickups, GPS, native overlay or Lite support; real game test pending.'

