# Copy only missing files to a clean game installation. Never replace a loader.
param([ValidateSet("LARP","VODKA")] [string]$Mode,
      [string]$GameDir,[switch]$CheckOnly)
$ErrorActionPreference="Stop"
if(!$GameDir){
    Add-Type -AssemblyName System.Windows.Forms
    $dialog=New-Object Windows.Forms.OpenFileDialog
    $dialog.Filter='LARP / VODKA|larp.exe;vodka.exe'
    if($dialog.ShowDialog() -ne 'OK'){return}
    $Mode=[IO.Path]::GetFileNameWithoutExtension($dialog.FileName).ToUpperInvariant()
    if($Mode -notin 'LARP','VODKA'){throw 'Unknown launcher'}
    $GameDir=Split-Path -LiteralPath $dialog.FileName
    if(!$CheckOnly -and [Windows.Forms.MessageBox]::Show("Install LootGoblin Lite for $Mode in $GameDir ?",'LootGoblin Lite','YesNo') -ne 'Yes'){return}
}
if(!$Mode){
    $detected=@('LARP','VODKA' | Where-Object {Test-Path -LiteralPath (Join-Path $GameDir "$_.exe") -PathType Leaf})
    if($detected.Count -ne 1){throw 'Select one launcher with -Mode LARP or -Mode VODKA'}
    $Mode=$detected[0]
}
$root=(Resolve-Path -LiteralPath $GameDir).Path
if (!(Test-Path -LiteralPath (Join-Path $root ($Mode+'.exe')) -PathType Leaf)) { throw "Select the folder with $Mode.exe" }
if (!$CheckOnly -and (Get-Process -Name $Mode -ErrorAction SilentlyContinue)) {throw "Close the game first."}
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
$shvi=if($Mode -eq 'VODKA'){'mods\shvi'}else{'shvi'}
Assert-SafePath $root "$shvi\plugins"
$plugins=Join-Path $root "$shvi\plugins"
if((Test-Path -LiteralPath (Join-Path $root "$shvi\map_pick.off")) -or
   ((Test-Path -LiteralPath $plugins) -and (Get-ChildItem -LiteralPath $plugins -File -Force -Filter *.asi | Where-Object Name -ne 'auto_tracker.asi'))){
    throw 'Existing ScriptHook configuration. Use the existing compatible plugin or a clean game folder.'
}
$plan=foreach ($name in $expected){
    $f=Get-Item -LiteralPath (Join-Path $source $name)
    $rel=$name
    if ($Mode -eq "VODKA"){
        if($rel -eq "xinput1_4.dll"){continue}
        if($rel -eq "shvi\ScriptHookVI.dll"){$rel="ScriptHookVI.dll"}
        $rel="mods\$rel"
    }
    Assert-SafePath $root $rel
    $target=Join-Path $root $rel
    if(Test-Path -LiteralPath $target){
        if((Get-FileHash -LiteralPath $target).Hash -ne (Get-FileHash -LiteralPath $f.FullName).Hash){throw "Existing file differs. Nothing installed. $target"}
    }else{[pscustomobject]@{Source=$f.FullName;Target=$target}}
}
if ($CheckOnly){$plan;return}
foreach ($step in $plan){
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($step.Target))
    [IO.File]::Copy($step.Source,$step.Target,$false)
    Write-Output $step.Target
}
Write-Output 'Done. Start LootGoblinLite.exe and the game.'
