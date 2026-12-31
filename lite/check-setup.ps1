param([switch]$ReleaseStage)
$base=Join-Path $PSScriptRoot '..\dist'
if ($ReleaseStage) { $base=Join-Path $base 'release170' }
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $base 'lite-build')).Path
$dir=Join-Path $root ('test-'+[guid]::NewGuid())
$source=Join-Path $base 'LootGoblinLite'
New-Item -ItemType Directory -Path $dir | Out-Null
# Preserve the actual packaged script. Test a disposable copy with a deterministic
# process list; real user launcher state is checked separately by the negative fixture suite.
$fixtureSource=Join-Path $dir 'payload'
Copy-Item -LiteralPath $source -Destination $fixtureSource -Recurse
$source=$fixtureSource
$fixtureResolver=Join-Path $source 'port-resolver.ps1'
$originalResolver=Get-Content -LiteralPath $fixtureResolver -Raw
Set-Content -LiteralPath $fixtureResolver -Value ("function Get-Process { param(`$ErrorAction) @() }`r`n"+$originalResolver) -Encoding UTF8
$setup=Join-Path $source 'Setup.ps1'
function New-FixtureCore($folder,$mode) {
    $image=[byte[]]::new(1024)
    [Text.Encoding]::ASCII.GetBytes('MZ').CopyTo($image,0)
    $image[60]=128
    [Text.Encoding]::ASCII.GetBytes('PE').CopyTo($image,128)
    $image[132]=0x64
    $image[133]=0x86
    $image[134]=1
    $image[148]=240
    $image[150]=2
    $image[152]=11
    $image[153]=2
    [Text.Encoding]::ASCII.GetBytes('.rdata').CopyTo($image,392)
    [Text.Encoding]::ASCII.GetBytes("LARP_MODS_DIR`0LARP_NO_MODS").CopyTo($image,512)
    [IO.File]::WriteAllBytes((Join-Path $folder "$mode.exe"),$image)
}
foreach ($mode in 'LARP','VODKA','vodka-continued','tequila','victory','suspect'){
    $test=Join-Path $dir $mode
    New-Item -ItemType Directory -Path $test | Out-Null
    New-FixtureCore $test $mode
    $viaCmd=@(& (Join-Path $source 'Install.cmd') -CheckOnly $test)
    if($LASTEXITCODE -or ($viaCmd -join ' ') -notmatch 'auto_tracker\.asi'){throw "Installer entry point failed ($mode)"}
    $plan=@(& $setup -GameDir $test -CheckOnly)
    $n=if($mode -eq 'LARP'){12}else{11}
    if($plan.Count -ne $n){throw "Wrong layout size ($mode) $($plan.Count)"}
    $dest=if($mode -eq 'LARP'){'shvi\plugins\auto_tracker.asi'}else{'mods\shvi\plugins\auto_tracker.asi'}
    if($plan.Target -notcontains (Join-Path $test $dest)){throw 'Missing plugin'}
    if((Get-ChildItem $test).Count -ne 1){throw 'Dry run modified fixture'}
    $conflict=$plan[-1].Target
    [void][IO.Directory]::CreateDirectory((Split-Path $conflict))
    [IO.File]::WriteAllText($conflict,'Existing')
    $stopped=$false
    try { & $setup -Mode $mode -GameDir $test -CheckOnly |Out-Null }catch{if($_.Exception.Message -like 'Existing file differs*'){$stopped=$true}else{throw}}
    if(!$stopped -or [IO.File]::ReadAllText($conflict) -ne 'Existing'){throw 'Conflict handling failed'}
    $copy=Join-Path $dir ($mode+'-copy')
    New-Item -ItemType Directory -Path $copy | Out-Null
    New-FixtureCore $copy $mode
    $steps=@(& $setup -Mode $mode -GameDir $copy -CheckOnly)
    & $setup -Mode $mode -GameDir $copy | Out-Null
    foreach($step in $steps){
        if((Get-FileHash -LiteralPath $step.Target).Hash -ne (Get-FileHash -LiteralPath $step.Source).Hash){throw 'Copy mismatch'}
    }
    if(@(& $setup -Mode $mode -GameDir $copy -CheckOnly).Count){throw 'Repeat installation has pending changes'}
    $removal=@(& (Join-Path $source 'Install.cmd') -CheckOnly $copy -Remove)
    if ($LASTEXITCODE -or $removal.Count -ne $steps.Count -or (Compare-Object $removal $steps.Target)) {
        throw "Removal preview differs from installed targets ($mode)"
    }
    & $setup -Mode $mode -GameDir $copy -Remove | Out-Null
    foreach ($step in $steps) {
        if (Test-Path -LiteralPath $step.Target) {throw "Removal failed: $($step.Target)"}
    }
    if (!(Test-Path -LiteralPath "$copy\$mode.exe") -or (Get-ChildItem -LiteralPath $source -Filter 'Lite-receipt-*.json')) {
        throw "Unexpected runner or receipt state after removal ($mode)"
    }
    Write-Output "$mode OK"
}
