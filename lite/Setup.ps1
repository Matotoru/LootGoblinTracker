# Copy missing files; on Continued only, migrate an exact published LGT ASI with backup. Never replace a loader.
param([ValidateSet("LARP","VODKA","vodka-continued","tequila","Manual")] [string]$Mode,
      [string]$GameDir,[switch]$CheckOnly,[switch]$PrintTargets)
$ErrorActionPreference="Stop"
$adapter=Join-Path $PSScriptRoot 'port-resolver.ps1'
if (!(Test-Path -LiteralPath $adapter)) {$adapter=Join-Path $PSScriptRoot '..\scripts\port-resolver.ps1'}
. $adapter
if(!$GameDir){
    Add-Type -AssemblyName System.Windows.Forms
    $dialog=New-Object Windows.Forms.OpenFileDialog
    $dialog.Filter='Hosted runner (Normal / Classic)|larp.exe;vodka.exe;vodka-continued.exe;tequila.exe'
    if($dialog.ShowDialog() -ne 'OK'){return}
    $Mode=[IO.Path]::GetFileNameWithoutExtension($dialog.FileName).ToUpperInvariant()
    $GameDir=Split-Path -LiteralPath $dialog.FileName
    if(!$CheckOnly -and [Windows.Forms.MessageBox]::Show("Hosted modes only: Continued Normal / Tequila Classic. Native is unsupported. Install for $Mode in $GameDir ?",'LootGoblin Lite','YesNo') -ne 'Yes'){return}
}
$root=(Resolve-Path -LiteralPath $GameDir).Path
# Bounded read of the official .nvi* PE section marker; never load the EXE.
function Test-LmbNativePE([string]$File) {
    if (!(Test-Path -LiteralPath $File -PathType Leaf)) { return $false }
    $stream=$null
    try {
        $stream=[IO.File]::Open($File,[IO.FileMode]::Open,[IO.FileAccess]::Read,([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
        $reader=[IO.BinaryReader]::new($stream)
        $h=$reader.ReadBytes(65536)
        if ($h.Length -lt 64 -or $h[0] -ne 0x4d -or $h[1] -ne 0x5a) { return $false }
        $pe=[BitConverter]::ToUInt32($h,0x3c)
        if ($pe -lt 64 -or $pe -gt ($h.Length-24) -or [BitConverter]::ToUInt32($h,$pe) -ne 0x4550) { return $false }
        $count=[BitConverter]::ToUInt16($h,$pe+6)
        $sections=$pe+24+[BitConverter]::ToUInt16($h,$pe+20)
        if (!$count -or $sections+$count*40 -gt $h.Length) { return $false }
        for ($i=0; $i -lt $count; $i++) {
            if ([Text.Encoding]::ASCII.GetString($h,$sections+$i*40,4) -ceq '.nvi') { return $true }
        }
        return $false
    } catch { return $false } finally { if ($null -ne $stream) { $stream.Dispose() } }
}

# LMB Native Setup uses a converted larp.exe, not the hosted LARPCity ABI.
# The same install may still contain an obsolete bin\larp.exe. Never silently target it.
$probeDirs=@($root)
if ((Split-Path -Leaf $root) -eq 'bin') { $probeDirs += Split-Path -Parent $root }
foreach ($probe in $probeDirs) {
    $hasManifest=(Test-Path -LiteralPath (Join-Path $probe 'larp-manifest.json') -PathType Leaf) -or
                 (Test-Path -LiteralPath (Join-Path $probe 'native-vi-manifest.json') -PathType Leaf)
    $exe=Join-Path $probe 'larp.exe'
    $legacy=Test-Path -LiteralPath (Join-Path $probe 'Native-VI.exe') -PathType Leaf
    $hasRuntime=(Test-Path -LiteralPath (Join-Path $probe 'larp_runtime.dll') -PathType Leaf) -or
                (Test-Path -LiteralPath (Join-Path $probe 'larp_runtime_znver5.dll') -PathType Leaf)
    $hasNative=(Test-Path -LiteralPath $exe -PathType Leaf) -and $hasRuntime -and
               (Test-Path -LiteralPath (Join-Path $probe 'larp_hal.dll') -PathType Leaf)
    if ($hasManifest -or $legacy -or $hasNative -or (Test-LmbNativePE $exe)) {
        throw 'LMB Native Setup detected. Live tracking with the bundled ScriptHook VI is unverified for the converted game. No files changed. The map and manual tracking remain available.'
    }
}
$port=Resolve-TrackerPort $root $Mode
if ($port.Layout -eq 'larp-bin') {
    & $PSCommandPath -Mode LARP -GameDir "$root\bin" -CheckOnly:$CheckOnly -PrintTargets:$PrintTargets
    return
}
if (!$CheckOnly) {Assert-RunnerClosed $port.Exe}
$source=Join-Path $PSScriptRoot 'plugin'
function Assert-SafePath([string]$Base,[string]$Name){
    $current=$Base
    foreach($part in @('')+$Name.Split('\')){
        if($part){$current=Join-Path $current $part}
        if(Test-Path -LiteralPath $current){
            $entry=Get-Item -LiteralPath $current -Force
            if($entry.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Linked path: $current"}
        }
    }
}
$expected=@('xinput1_4.dll','shvi\ScriptHookVI.dll','shvi\shvi_crash.exe','shvi\natives\1794606036.json',
 'shvi\plugins\auto_tracker.asi','shvi\plugins\pickup_natives.ini','shvi\plugins\pickup_natives.json',
 'shvi\overlay.off','shvi\input.off','shvi\minimal_hooks.on','shvi\crash_report.off','shvi\map_pick.on')
$hashes=@{
    # BUILD_HASHES
}
foreach($rel in $expected){
    Assert-SafePath $source $rel
    if(!(Test-Path -LiteralPath (Join-Path $source $rel) -PathType Leaf)){throw "Missing file: $rel"}
    if((Get-FileHash -LiteralPath (Join-Path $source $rel) -Algorithm SHA256).Hash -ne $hashes[$rel]){throw "Plugin integrity check failed: $rel"}
}
$shvi=if($port.Layout -eq 'mods'){'mods\shvi'}else{'shvi'}
Assert-SafePath $root "$shvi\plugins"
$plugins=Join-Path $root "$shvi\plugins"
if((Test-Path -LiteralPath "$plugins\auto_tracker.asi.disabled") -or
   (Test-Path -LiteralPath (Join-Path $root "$shvi\map_pick.off")) -or
   ((Test-Path -LiteralPath $plugins) -and (Get-ChildItem -LiteralPath $plugins -File -Force -Filter *.asi | Where-Object Name -ne 'auto_tracker.asi'))){
    throw 'Existing ScriptHook configuration. Use the existing compatible plugin or a clean game folder.'
}
$copiedAsi=Join-Path $plugins 'auto_tracker.asi'
Assert-SafePath $root "$shvi\plugins\auto_tracker.asi"
$copiedHash=if ($port.Exe -eq 'vodka-continued.exe' -and (Test-Path -LiteralPath $copiedAsi -PathType Leaf)) {
    (Get-FileHash -LiteralPath $copiedAsi -Algorithm SHA256).Hash
}
$knownCopied=$copiedHash -and ($copiedHash -in $portRules.publishedTrackerAsi -or $copiedHash -eq $hashes['shvi\plugins\auto_tracker.asi'])
$plan=foreach ($name in $expected){
    $f=Get-Item -LiteralPath (Join-Path $source $name)
    $rel=$name
    if ($port.Layout -eq 'mods'){
        if($rel -eq "xinput1_4.dll"){continue}
        if($rel -eq "shvi\ScriptHookVI.dll"){$rel="ScriptHookVI.dll"}
        $rel="mods\$rel"
    }
    Assert-SafePath $root $rel
    $target=Join-Path $root $rel
    if ($Mode -eq 'Manual' -and $name -notlike 'shvi\plugins\*') {
        if ($name -in 'shvi\ScriptHookVI.dll','shvi\natives\1794606036.json' -and
            (!(Test-Path -LiteralPath $target -PathType Leaf) -or (Get-FileHash -LiteralPath $target).Hash -ne $hashes[$name])) {
            throw 'Manual: matching bundled ScriptHook VI and native table required.'
        }
        continue
    }
    if(Test-Path -LiteralPath $target){
        $oldHash=(Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash
        if($oldHash -ne $hashes[$name]){
            if ($knownCopied -and $name -in @('shvi\plugins\pickup_natives.ini','shvi\plugins\pickup_natives.json')) {continue}
            if ($knownCopied -and $target -eq $copiedAsi -and $oldHash -eq $copiedHash) {
                [pscustomobject]@{Source=$f.FullName;Target=$target;Relative=$rel;Hash=$hashes[$name];OldHash=$oldHash;OldCreation=[IO.File]::GetCreationTimeUtc($target)}
            } else {throw "Existing file differs. Nothing installed. $target"}
        }
    }else{[pscustomobject]@{Source=$f.FullName;Target=$target;Relative=$rel;Hash=$hashes[$name]}}
}
if ($CheckOnly){
    if ($PrintTargets) {foreach($step in $plan){Write-Output $step.Target}} else {$plan}
    return
}
$created=@()
$replaced=$null
try {
    foreach ($step in $plan | Where-Object { !$_.OldHash }){
        Assert-SafePath $root $step.Relative
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($step.Target))
        [IO.File]::Copy($step.Source,$step.Target,$false)
        $created+=@{Step=$step;Created=[IO.File]::GetCreationTimeUtc($step.Target)}
        if ((Get-FileHash -LiteralPath $step.Target).Hash -ne $step.Hash) {throw "Copy changed: $($step.Target)"}
        Write-Output $step.Target
    }
    # Keep replacements last, after all new-file copies succeeded.
    foreach ($step in $plan | Where-Object { $_.OldHash }) {
        Assert-SafePath $root $step.Relative
        Assert-RunnerClosed $port.Exe
        $id=[Guid]::NewGuid().ToString('N')
        $temp=$step.Target+".lootgoblin.$id.tmp"
        $backup=$step.Target+".lootgoblin.$id.bak"
        try {
            [IO.File]::Copy($step.Source,$temp,$false)
            if ((Get-FileHash -LiteralPath $temp).Hash -ne $step.Hash -or
                (Get-FileHash -LiteralPath $step.Target).Hash -ne $step.OldHash -or
                [IO.File]::GetCreationTimeUtc($step.Target) -ne $step.OldCreation -or
                (Test-Path -LiteralPath $backup)) {throw 'Copied tracker changed before replacement'}
            [IO.File]::Replace($temp,$step.Target,$backup)
            $replaced=@{Step=$step;Backup=$backup;Creation=[IO.File]::GetCreationTimeUtc($step.Target)}
            if ((Get-FileHash -LiteralPath $backup).Hash -ne $step.OldHash -or
                (Get-FileHash -LiteralPath $step.Target).Hash -ne $step.Hash) {throw 'Copied tracker verification failed'}
            Write-Output $step.Target
            Write-Output "Backup: $backup"
        } finally {
            if ((Test-Path -LiteralPath $temp -PathType Leaf) -and (Get-FileHash -LiteralPath $temp).Hash -eq $step.Hash) {[IO.File]::Delete($temp)}
        }
    }
} catch {
    if ($replaced) {
        try {
            $step=$replaced.Step
            Assert-SafePath $root $step.Relative
            if ((Get-FileHash -LiteralPath $step.Target).Hash -ne $step.Hash -or
                (Get-FileHash -LiteralPath $replaced.Backup).Hash -ne $step.OldHash -or
                [IO.File]::GetCreationTimeUtc($step.Target) -ne $replaced.Creation) {throw 'Changed during rollback'}
            [IO.File]::Replace($replaced.Backup,$step.Target,$null)
        } catch {Write-Warning "Rollback preserved $($step.Target): $_"}
    }
    foreach ($entry in $created) {
        $step=$entry.Step
        try {
            Assert-SafePath $root $step.Relative
            if ([IO.File]::GetCreationTimeUtc($step.Target) -ne $entry.Created -or
                (Get-FileHash -LiteralPath $step.Target).Hash -ne $step.Hash) {throw 'Changed during rollback'}
            [IO.File]::Delete($step.Target)
        } catch {Write-Warning "Rollback preserved $($step.Target): $_"}
    }
    throw
}
Write-Output 'Done. Start LootGoblinLite.exe and the game.'
