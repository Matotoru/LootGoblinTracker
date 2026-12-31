# Stage and verify all changes under the physical installation lock. Never replace a loader.
param([ValidateSet("LARP","VODKA","vodka-continued","tequila","victory","suspect","suspect-classic","suspect-native","darner","Manual")] [string]$Mode,
      [string]$GameDir,[switch]$CheckOnly,[switch]$PrintTargets,[Alias('Uninstall')][switch]$Remove)
$ErrorActionPreference="Stop"
$previousModules=$env:PSModulePath
try {
$env:PSModulePath="$PSHOME\Modules"
$manifestHash='# BUILD_PORTS_HASH'
if ($manifestHash -notlike '# *' -and
    (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot 'ports.json') -Algorithm SHA256).Hash -ne $manifestHash) {
    throw 'Port rules integrity check failed. Extract the complete Lite package again.'
}
$adapter=Join-Path $PSScriptRoot 'port-resolver.ps1'
if (!(Test-Path -LiteralPath $adapter)) {$adapter=Join-Path $PSScriptRoot '..\scripts\port-resolver.ps1'}
. $adapter
$selected=$null
if(!$GameDir){
    if ($PSBoundParameters.ContainsKey('GameDir') -or $PrintTargets) {throw 'Specify a game directory.'}
    Add-Type -AssemblyName System.Windows.Forms
    $dialog=New-Object Windows.Forms.OpenFileDialog
    $dialog.Filter='Game runner (*.exe)|*.exe'
    if ($Remove) {$dialog.Title='Remove LootGoblin Lite plugins - select the game runner'}
    try {
        if ($dialog.ShowDialog() -ne 'OK') {return}
        $selected=$dialog.FileName
    } finally { $dialog.Dispose() }
    $fileName=[IO.Path]::GetFileName($selected)
    if ($fileName -in (@($portRules.hosts.exe)+$portRules.otherCores+@('darner.exe','suspect-native.exe'))) {
        $Mode=[IO.Path]::GetFileNameWithoutExtension($fileName)
    } else {
        if (!$Remove -and [Windows.Forms.MessageBox]::Show("Use the existing ScriptHook VI and native table for this hosted build? Only matching versions are accepted.",'LootGoblin Lite','YesNo') -ne 'Yes'){return}
        $Mode='Manual'
    }
    $GameDir=Split-Path -LiteralPath $selected
}
$directory=Get-Item -Force -LiteralPath $GameDir
if ($directory -isnot [IO.DirectoryInfo] -or !$directory.Parent) {throw 'Select a runner directory.'}
$selection=$directory.FullName.TrimEnd('\')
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
function Assert-HostedRoot([string]$root) {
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
        throw 'Converted Native runtime detected. Live tracking with the bundled ScriptHook VI is unverified for this mode. No files changed. The map and manual tracking remain available.'
    }
}
}
function Resolve-Selection {
    Assert-PlainDirectory $selection
    Assert-HostedRoot $selection
    $route=Resolve-TrackerPort $selection $Mode
    if ($route.Layout -eq 'larp-bin') {return $route}
    if (!$route.Base) {$route.Base=$selection}
    if (!$route.LockRoot) {$route.LockRoot=$route.Base}
    if (!$route.RunnerPath) {
        $runnerDir=if ($route.Exe -eq 'suspect-native.exe') {Split-Path -Parent $route.Base} else {$route.Base}
        $route.RunnerPath=Join-Path $runnerDir $route.Exe
    }
    Assert-PlainDirectory $route.Base
    Assert-PlainDirectory $route.LockRoot
    if ($route.Base -ne $selection) {Assert-HostedRoot $route.Base}
    # Continued selects the desktop executable but binds the receipt to the native service.
    $selectionPath=if ($route['SelectionPath']) {$route['SelectionPath']} else {$route.RunnerPath}
    if ($selected -and $selected -ne $selectionPath) {throw 'Select the actual game runner executable.'}
    return $route
}
function Assert-SameSelection {
    $current=Resolve-Selection
    foreach ($key in 'Base','LockRoot','PluginRoot','SelectionPath','RunnerPath','ServicePath','Layout','Profile','Exe','Loader','ExperimentalNative') {
        if ($current.$key -ne $port.$key) {throw 'Runner layout changed. Retry setup.'}
    }
}
$port=Resolve-Selection
if ($port.Layout -eq 'larp-bin') {
    if ($selected) {throw 'Select the actual game runner executable in bin.'}
    & $PSCommandPath -Mode LARP -GameDir "$selection\bin" -CheckOnly:$CheckOnly -PrintTargets:$PrintTargets -Remove:$Remove
    return
}
$root=$port.Base
# Match Full's physical target lock. CreateNew never claims a stale file.
# DeleteOnClose is tied to this handle and cannot remove a replacement by name.
$targetLock=$null
try {
if (!$CheckOnly) {
    if ($selected) {
        $question=if($Remove){"Remove files recorded by this Lite installation and restore verified original plugins in $root ?"}elseif($port.Layout -eq 'position'){"Experimental VISE position only (tray coordinates). No overlay, GPS or live progress. Install in $root ?"}elseif($port.ExperimentalNative){"Experimental Native ScriptHook VI without VISE; gameplay unverified. Install in $root ?"}else{"Install in $root ?"}
        if ([Windows.Forms.MessageBox]::Show($question,'LootGoblin Lite','YesNo') -ne 'Yes'){return}
    }
    $lockPath=Join-Path $port.LockRoot '.lgt-install.lock'
    $timer=[Diagnostics.Stopwatch]::StartNew()
    while (!$targetLock) {
        try {
            $targetLock=[IO.FileStream]::new($lockPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,
                [IO.FileShare]::None,4096,[IO.FileOptions]::DeleteOnClose)
        } catch [IO.IOException] {
            if ($timer.ElapsedMilliseconds -ge 1000) {throw "Game installation is locked. Close other installers and retry. Check $lockPath"}
            Start-Sleep -Milliseconds 25
        }
    }
    Assert-SameSelection
    Assert-RunnerClosed $port.Exe
}
$source=Join-Path $PSScriptRoot 'plugin'
$expected=@('xinput1_4.dll','shvi\ScriptHookVI.dll','shvi\shvi_crash.exe','shvi\natives\1794606036.json',
 'shvi\plugins\auto_tracker.asi','shvi\plugins\pickup_natives.ini','shvi\plugins\pickup_natives.json',
 'shvi\overlay.off','shvi\input.off','shvi\minimal_hooks.on','shvi\crash_report.off','shvi\map_pick.on')
$hashes=@{
    # BUILD_HASHES
}
# Creation times alone cannot identify replacement files (NTFS tunneling).
# Read the file ID and link count from the same handle used to hash the bytes.
if (!('LiteFileInfo' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.ComponentModel;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class LiteFileInfo {
    [StructLayout(LayoutKind.Sequential)]
    struct Info {
        public uint Attributes, CreatedLow, CreatedHigh, AccessLow, AccessHigh, WriteLow, WriteHigh;
        public uint Volume, SizeHigh, SizeLow, Links, IndexHigh, IndexLow;
    }
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool GetFileInformationByHandle(SafeFileHandle handle, out Info info);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern bool CreateDirectory(string path, IntPtr security);
    public static void Mkdir(string path) {
        if (!CreateDirectory(path, IntPtr.Zero)) throw new Win32Exception();
    }
    public static string Identity(FileStream file) {
        Info info;
        if (!GetFileInformationByHandle(file.SafeFileHandle, out info)) throw new Win32Exception();
        if (info.Links != 1 || (info.IndexHigh | info.IndexLow) == 0 || (info.Attributes & 0x410) != 0)
            throw new IOException("Linked or unidentified file: " + file.Name);
        return String.Format("{0:X8}:{1:X8}{2:X8}",info.Volume,info.IndexHigh,info.IndexLow);
    }
}
'@
}
function Get-Attributes([string]$Path) {
    try { $attr=[IO.File]::GetAttributes($Path) }
    catch [IO.DirectoryNotFoundException] {return}
    catch [IO.FileNotFoundException] {return}
    if ($attr -band [IO.FileAttributes]::ReparsePoint) {throw "Linked path: $Path"}
    return $attr
}
function Assert-DirectoryChain([string]$Path,[switch]$Create) {
    $dirs=[Collections.Generic.Stack[string]]::new()
    for ($dir=[IO.DirectoryInfo]::new($Path); $dir; $dir=$dir.Parent) { $dirs.Push($dir.FullName) }
    foreach ($pathPart in $dirs) {
        $attr=Get-Attributes $pathPart
        if ($null -eq $attr) {
            if (!$Create) {return}
            [LiteFileInfo]::Mkdir($pathPart)
            $createdDirs.Push($pathPart)
        } elseif (!($attr -band [IO.FileAttributes]::Directory)) {throw "Expected a directory: $pathPart"}
    }
}
function Get-FileState([string]$Path,[long]$Limit=128MB) {
    Assert-DirectoryChain ([IO.Path]::GetDirectoryName($Path))
    $attr=Get-Attributes $Path
    if ($null -eq $attr) {return}
    if ($attr -band [IO.FileAttributes]::Directory) {throw "Expected a file: $Path"}
    $stream=[IO.File]::OpenRead($Path)
    try {
        if ($stream.Length -gt $Limit) {throw "File too large: $Path"}
        $id=[LiteFileInfo]::Identity($stream)
        $hash=[BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','')
        return [pscustomobject]@{Id=$id;Hash=$hash}
    } finally { $stream.Dispose() }
}
function Test-Match($Left,$Right) {
    return ($null -eq $Left -and $null -eq $Right) -or
        ($Left -and $Right -and $Left.Id -eq $Right.Id -and $Left.Hash -eq $Right.Hash)
}
function Assert-State([string]$Path,$State) {
    if (!(Test-Match (Get-FileState $Path) $State)) {throw "File changed during setup: $Path"}
}
function Assert-Proof($State) {
    if ($State.Id -isnot [string] -or $State.Id -notmatch '\A[0-9a-f]{8}:[0-9a-f]{16}\z' -or
        $State.Hash -isnot [string] -or $State.Hash -notmatch '\A[0-9a-f]{64}\z') {throw 'Invalid receipt file identity.'}
}

$sha=[Security.Cryptography.SHA256]::Create()
try {
$position=$port.Layout -eq 'position'
$plugins=Join-Path $root $(if ($position) {'plugins'} elseif ($port.Layout -eq 'mods') {'mods\shvi\plugins'} else {'shvi\plugins'})
if ($position -and $port.PluginRoot -and $plugins -ne $port.PluginRoot) {throw 'Unexpected VISE plugin directory.'}
$tracker=if ($position) {'LootGoblinPosition.asi'} else {'shvi\plugins\auto_tracker.asi'}
$published=@()
if ($position) {
    if ($portRules.position.file -cne $tracker) {throw 'Unexpected position plugin name.'}
    $expected=@($tracker)
    $hashes[$tracker]=$portRules.position.sha256
    $published=@($portRules.position.previousSha256)
} else {
    if ($port.Profile -in 'normal','classic','existing') {$published=@($portRules.publishedTrackerAsi)}
    Assert-SingleTracker $root (Join-Path $plugins 'auto_tracker.asi') $port.Exe
}
# Derive every destination from the built-in layout, never from receipt paths.
$targets=[ordered]@{}
$states=@{}
$dependencies=@{}
foreach ($name in $expected) {
    if (!$Remove) {
        $payload=Get-FileState (Join-Path $source $name)
        if (!$payload) {throw "Missing file: $name"}
        if ($hashes[$name] -notmatch '^[a-f0-9]{64}$' -or $payload.Hash -ne $hashes[$name]) {throw "Plugin integrity check failed: $name"}
    }
    $rel=$name
    if ($position) {$rel="plugins\$name"}
    elseif ($port.Layout -eq 'mods') {
        if ($name -eq 'xinput1_4.dll') {continue}
        $rel=if ($name -eq 'shvi\ScriptHookVI.dll') {'mods\ScriptHookVI.dll'} else {"mods\$name"}
    }
    $path=Join-Path $root $rel
    if ($port.Profile -in 'manual','existing' -and $name -notlike 'shvi\plugins\*') {
        if (!$Remove -and $name -in 'shvi\ScriptHookVI.dll','shvi\natives\1794606036.json') {
            $dependencies[$path]=Get-FileState $path
            if ($dependencies[$path].Hash -ne $hashes[$name]) {throw 'Manual: matching bundled ScriptHook VI and native table required.'}
        }
        continue
    }
    $targets[$name]=$rel
    $states[$name]=Get-FileState $path
}

# Keep proofs beside Lite, separately for each runner/service pair.
# A historical text log or a matching file alone cannot authorize removal.
$binding=@($root,$port.RunnerPath,$port.ServicePath,$port.Layout,$port.Profile) -join "`n"
$key=[BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($binding.ToUpperInvariant()))).Replace('-','').Substring(0,32)
$receipt=Join-Path $PSScriptRoot "Lite-receipt-$key.json"
$prior=Get-FileState $receipt 64KB
$owned=@{}
if ($prior) {
    try {
        $record=[IO.File]::ReadAllText($receipt) | ConvertFrom-Json
        Assert-State $receipt $prior
        if ($record -isnot [pscustomobject] -or ($record.Version -isnot [int] -and $record.Version -isnot [long]) -or
            $record.Version -ne 1 -or $record.Files -isnot [array] -or
            !$record.Files.Count -or $record.Files.Count -gt $targets.Count) {throw 'Invalid format.'}
        foreach ($field in 'Base','RunnerPath','ServicePath','Layout','Profile') {
            if ($record.$field -isnot [string] -or $record.$field -ne [string]$port.$field) {throw "Different $field."}
        }
        foreach ($entry in $record.Files) {
            $name=$entry.Name
            if ($name -isnot [string] -or !$targets.Contains($name) -or $owned.ContainsKey($name)) {throw 'Unexpected file.'}
            Assert-Proof $entry
            if ($null -ne $entry.Backup) {
                $backup=$entry.Backup
                Assert-Proof $backup
                if ($name -ne $tracker -or $backup.Token -isnot [string] -or $backup.Token -notmatch '\A[a-f0-9]{32}\z' -or
                    $backup.Hash -notin $published) {throw 'Unexpected backup.'}
                $saved=(Join-Path $root $targets[$tracker])+".lootgoblin.$($backup.Token).bak"
                if (!(Test-Match (Get-FileState $saved) $backup)) {throw "Backup changed or missing: $saved"}
            }
            $owned[$name]=$entry
        }
    } catch {throw "Cannot verify Lite receipt $receipt : $_"}
} elseif ($Remove) {throw "No Lite receipt for this directory. Keep existing files. Check the original Lite folder: $receipt"}

function Test-OtherPlugins {
    foreach ($dir in $plugins,"$plugins\.disabled","$plugins\disabled") {
        Assert-DirectoryChain $dir
        if ($null -eq (Get-Attributes $dir)) {continue}
        foreach ($file in [IO.Directory]::EnumerateFileSystemEntries($dir)) {
            $leaf=[IO.Path]::GetFileName($file)
            if ($file -ne "$plugins\auto_tracker.asi" -and $leaf -match '\.asi(?:\.disabled)?$') {return $true}
        }
    }
    return $false
}
$shared=$false
if (!$position) {
    $otherPlugins=Test-OtherPlugins
    $shared=$otherPlugins -or $owned[$tracker].Backup -or ($states[$tracker] -and !$owned[$tracker])
    if (!$Remove -and ($otherPlugins -or
        ($null -ne (Get-Attributes (Join-Path (Split-Path -Parent $plugins) 'map_pick.off'))))) {
        throw 'Existing ScriptHook configuration. Use the existing compatible plugin or a clean game folder.'
    }
}
$knownCopied=$states[$tracker] -and ($states[$tracker].Hash -in $published -or $states[$tracker].Hash -eq $hashes[$tracker])
$plan=@(foreach ($name in $targets.Keys) {
    $rel=$targets[$name]
    $target=Join-Path $root $rel
    $old=$states[$name]
    $proof=$owned[$name]
    $matched=$proof -and (Test-Match $old $proof)
    $step=[pscustomobject]@{Name=$name;Relative=$rel;Target=$target;Source=$null;Old=$old;Hash=$hashes[$name];
        Temp=$null;New=$null;Saved=$null;Keep=$false;Token=$null}
    if ($Remove) {
        if (!$proof) {continue}
        if (!$matched) {
            if ($name -eq $tracker) {throw "Tracker ownership changed. Files preserved: $target"}
            Write-Warning "Changed file preserved: $target"
            continue
        }
        if ($shared -and $name -notlike 'shvi\plugins\*') {
            Write-Warning "Shared runtime preserved: $target"
            continue
        }
        if ($proof.Backup) {
            $step.Temp="$target.lootgoblin.$($proof.Backup.Token).bak"
            $step.New=$proof.Backup
        }
    } else {
        if ($old -and $old.Hash -eq $hashes[$name]) {continue}
        if ($old) {
            if ($knownCopied -and $name -in 'shvi\plugins\pickup_natives.ini','shvi\plugins\pickup_natives.json') {continue}
            if ($name -ne $tracker -or (!$matched -and $old.Hash -notin $published)) {throw "Existing file differs. Nothing installed. $target"}
            if (!$matched -and $proof.Backup) {throw 'Tracker changed since migration. Existing backup preserved.'}
            $step.Keep=!$matched
        } elseif ($proof.Backup) {throw 'Migrated plugin missing. Existing backup preserved.'}
        $step.Source=Join-Path $source $name
    }
    $step
})
if ($CheckOnly) {
    if ($PrintTargets) {foreach($step in $plan){Write-Output $step.Target}} else {$plan}
    return
}

function New-StagedFile($Step,[byte[]]$Bytes) {
    $parent=[IO.Path]::GetDirectoryName($Step.Target)
    Assert-DirectoryChain $parent -Create
    $Step.Temp=Join-Path $parent ('.lgt-'+[Guid]::NewGuid().ToString('N')+'.tmp')
    $outputStream=[IO.File]::Open($Step.Temp,'CreateNew','Write','None')
    try {
        # Register before copying a single byte. An exception can leave partial data.
        $staged[$Step.Temp]=[LiteFileInfo]::Identity($outputStream)
        if ($Step.Source) {
            Assert-DirectoryChain ([IO.Path]::GetDirectoryName($Step.Source))
            if ($null -eq (Get-Attributes $Step.Source)) {throw "Missing file: $($Step.Source)"}
            $inputStream=[IO.File]::OpenRead($Step.Source)
            try {
                [void][LiteFileInfo]::Identity($inputStream)
                if ($inputStream.Length -gt 128MB) {throw "File too large: $($Step.Source)"}
                $inputStream.CopyTo($outputStream)
            } finally { $inputStream.Dispose() }
        } else { $outputStream.Write($Bytes,0,$Bytes.Length) }
        $outputStream.Flush($true)
    } finally { $outputStream.Dispose() }
    $Step.New=Get-FileState $Step.Temp
    if ($Step.New.Hash -ne $Step.Hash -or $Step.New.Id -ne $staged[$Step.Temp]) {throw "Staged file changed: $($Step.Temp)"}
}
function Publish-Step($Step) {
    Assert-RunnerClosed $port.Exe
    if ($step.Old) {
        $step.Token=[Guid]::NewGuid().ToString('N')
        $step.Saved=if ($step.Keep) {"$($step.Target).lootgoblin.$($step.Token).bak"} else {
            Join-Path ([IO.Path]::GetDirectoryName($step.Target)) ('.lgt-'+$step.Token+'.tmp')
        }
        Assert-State $step.Saved $null
    }
    if ($step.New) {Assert-State $step.Temp $step.New}
    Assert-State $step.Target $step.Old
    if (!$step.Old) { [IO.File]::Move($step.Temp,$step.Target) }
    elseif (!$step.New) { [IO.File]::Move($step.Target,$step.Saved) }
    else { [IO.File]::Replace($step.Temp,$step.Target,$step.Saved) }
    $applied.Push($step)
    Assert-State $step.Target $step.New
    if ($step.Old) {Assert-State $step.Saved $step.Old}
}
function Undo-Step($Step) {
    Assert-State $step.Target $step.New
    if ($step.Old) {Assert-State $step.Saved $step.Old}
    if ($step.New) {Assert-State $step.Temp $null}
    if (!$step.Old) { [IO.File]::Move($step.Target,$step.Temp) }
    elseif (!$step.New) { [IO.File]::Move($step.Saved,$step.Target) }
    else { [IO.File]::Replace($step.Saved,$step.Target,$step.Temp) }
    Assert-State $step.Target $step.Old
}
function Publish-Receipt {
    $step=[pscustomobject]@{Target=$receipt;Old=$prior;New=$null;Temp=$null;Saved=$null;Token=$null;Keep=$false;Hash=$null;Source=$null}
    if ($owned.Count) {
        $record=[ordered]@{Version=1;Base=$root;RunnerPath=$port.RunnerPath;ServicePath=[string]$port.ServicePath;
            Layout=$port.Layout;Profile=$port.Profile;Files=@($owned.Values)}
        $bytes=[Text.Encoding]::UTF8.GetBytes(($record | ConvertTo-Json -Depth 5))
        $step.Hash=[BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-','')
        New-StagedFile $step $bytes
    }
    Publish-Step $step
}
function Invoke-Changes {
    $createdDirs=[Collections.Generic.Stack[string]]::new()
    $staged=@{}
    $applied=[Collections.Generic.Stack[object]]::new()
    $committed=$false
    try {
        if (!$Remove) {foreach ($step in $plan) {New-StagedFile $step}}
        Assert-SameSelection
        foreach ($path in $dependencies.Keys) {Assert-State $path $dependencies[$path]}
        foreach ($name in $targets.Keys) {Assert-State (Join-Path $root $targets[$name]) $states[$name]}
        if (!$position -and !$otherPlugins -and (Test-OtherPlugins)) {throw 'ScriptHook plugins changed. Retry setup.'}
        # Activate last on install, deactivate first on removal.
        $orderedSteps=$plan | Sort-Object -Property @{Expression={$_.Name -eq $tracker};Descending=[bool]$Remove}
        foreach ($step in $orderedSteps) {
            Publish-Step $step
            $states[$step.Name]=$step.New
            if ($Remove) {
                $owned.Remove($step.Name)
            } else {
                $backup=$owned[$step.Name].Backup
                if ($step.Keep) {$backup=@{Token=$step.Token;Id=$step.Old.Id;Hash=$step.Old.Hash}}
                $owned[$step.Name]=@{Name=$step.Name;Id=$step.New.Id;Hash=$step.New.Hash;Backup=$backup}
            }
        }
        Assert-SameSelection
        Publish-Receipt
        Assert-SameSelection
        if (!$position -and !$otherPlugins -and (Test-OtherPlugins)) {throw 'ScriptHook plugins changed. Retry setup.'}
        foreach ($path in $dependencies.Keys) {Assert-State $path $dependencies[$path]}
        foreach ($name in $targets.Keys) {Assert-State (Join-Path $root $targets[$name]) $states[$name]}
        Assert-RunnerClosed $port.Exe
        $committed=$true
    } finally {
        foreach ($step in $applied) {
            try {
                if (!$committed) {Undo-Step $step}
                elseif ($step.Old -and !$step.Keep) {
                    Assert-State $step.Saved $step.Old
                    [IO.File]::Delete($step.Saved)
                }
            } catch {Write-Warning "Manual recovery required for $($step.Target); saved file $($step.Saved): $_"}
        }
        foreach ($file in $staged.Keys) {
            try {
                $state=Get-FileState $file
                if ($state -and $state.Id -eq $staged[$file]) {[IO.File]::Delete($file)}
            } catch {Write-Warning "Temporary file preserved: $file : $_"}
        }
        if (!$committed) {
            foreach ($dir in $createdDirs) {
                try {Assert-DirectoryChain $dir; [IO.Directory]::Delete($dir,$false)}
                catch {Write-Warning "Directory preserved: $dir : $_"}
            }
        }
    }
}
if ($plan.Count) {
    Invoke-Changes
    foreach ($step in $plan) {
        Write-Output $step.Target
        if ($step.Keep) {Write-Output "Backup: $($step.Saved)"}
    }
}
if ($owned.Count) {Write-Output "Lite receipt: $receipt"}
} finally { $sha.Dispose() }

# The human-readable install log is informational only.
if (!$Remove -and $plan.Count) {
    $log=Join-Path $PSScriptRoot ('Lite-install-'+[Guid]::NewGuid().ToString('N')+'.txt')
    try {
        $lines=foreach ($step in $plan) {
            if ($step.Old) {"Updated: $($step.Target)"} else {"Added: $($step.Target)"}
            if ($step.Keep) {"Backup: $($step.Saved)"}
        }
        $stream=[IO.File]::Open($log,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write)
        try {
            $bytes=[Text.Encoding]::UTF8.GetBytes(($lines -join [Environment]::NewLine))
            $stream.Write($bytes,0,$bytes.Length)
        } finally { $stream.Dispose() }
        Write-Output "Installation list: $log"
    } catch {Write-Warning 'Could not save the installation list. Copy the paths above before closing.'}
}
if ($Remove -and $owned.Count) {Write-Output 'Some files were preserved. Keep the Lite receipt to retry removal.'}
elseif ($Remove) {Write-Output 'Removal complete. Only verified Lite files were changed.'}
elseif ($position) {Write-Output 'VISE position only. Start LootGoblinLite.exe and the game. Open the tray menu for coordinates. No overlay, GPS or live progress.'}
else {Write-Output 'Done. Start LootGoblinLite.exe and the game.'}

} finally {
    if ($targetLock) {$targetLock.Dispose()}
}
} finally { $env:PSModulePath=$previousModules }
