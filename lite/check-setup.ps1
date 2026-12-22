param([switch]$ReleaseStage)
$base=Join-Path $PSScriptRoot '..\dist'
if ($ReleaseStage) { $base=Join-Path $base 'release170' }
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $base 'lite-build')).Path
$dir=Join-Path $root ('test-'+[guid]::NewGuid())
$source=Join-Path $base 'LootGoblinLite'
New-Item -ItemType Directory -Path $dir | Out-Null
$setup=Join-Path $source 'Setup.ps1'
foreach ($mode in 'LARP','VODKA'){
    $test=Join-Path $dir $mode
    New-Item -ItemType Directory -Path $test | Out-Null
    New-Item -ItemType File -Path (Join-Path $test "$mode.exe")|Out-Null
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
    New-Item -ItemType File -Path (Join-Path $copy "$mode.exe") | Out-Null
    $steps=@(& $setup -Mode $mode -GameDir $copy -CheckOnly)
    & $setup -Mode $mode -GameDir $copy | Out-Null
    foreach($step in $steps){
        if((Get-FileHash -LiteralPath $step.Target).Hash -ne (Get-FileHash -LiteralPath $step.Source).Hash){throw 'Copy mismatch'}
    }
    if(@(& $setup -Mode $mode -GameDir $copy -CheckOnly).Count){throw 'Repeat installation has pending changes'}
    Write-Output "$mode OK"
}