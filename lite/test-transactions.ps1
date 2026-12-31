# Unpacked installer, inert payloads, Windows PowerShell 5.1. No game or build dependencies.
$ErrorActionPreference='Stop'
$env:PSModulePath="$PSHOME\Modules"
$sandbox=[IO.Directory]::CreateDirectory((Join-Path $PSScriptRoot ('..\dist\txn-'+[guid]::NewGuid().ToString('N').Substring(0,8)))).FullName
$bundle=[IO.Directory]::CreateDirectory("$sandbox\Lite").FullName
$game=[IO.Directory]::CreateDirectory("$sandbox\Game [one]").FullName
$setup="$bundle\Setup.ps1"
$asi="$game\mods\shvi\plugins\auto_tracker.asi"
$hook="$game\mods\ScriptHookVI.dll"
$env:APPDATA=$sandbox
function Write-Fixture($Path,$Value) {
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($Path))
    [IO.File]::WriteAllText($Path,$Value)
}
function Snapshot {
    @(Get-ChildItem -LiteralPath $sandbox -Force -Recurse | Sort-Object FullName | ForEach-Object {
        if ($_.PSIsContainer) {$_.FullName}
        else {$_.FullName+':'+(Get-FileHash -LiteralPath $_.FullName).Hash}
    }) -join "`n"
}
function Assert-Failure($Pattern,[scriptblock]$Action) {
    $before=Snapshot
    try { & $Action | Out-Null } catch {
        if ($_.Exception.Message -notmatch $Pattern) { throw }
        if ((Snapshot) -cne $before) {throw "Failure leaked changes: $Pattern"}
        return
    }
    throw "Expected error: $Pattern"
}
function Receipt {
    $files=@(Get-ChildItem -LiteralPath $bundle -Filter 'Lite-receipt-*.json')
    if ($files.Count -ne 1) {throw "Expected one receipt, found $($files.Count)"}
    $files[0].FullName
}
function Get-Process {
    param($ErrorAction)
    if ($interrupt -and [IO.File]::Exists($hook)) {
        [pscustomobject]@{ProcessName='tequila';Path="$game\tequila.exe"}
    }
}
try {
    Copy-Item -LiteralPath "$PSScriptRoot\..\scripts\port-resolver.ps1","$PSScriptRoot\..\scripts\ports.json","$PSScriptRoot\Install.cmd" -Destination $bundle
    $src=[IO.File]::ReadAllText("$PSScriptRoot\Setup.ps1")
    $names=[regex]::Matches(($src.Split([string[]]@('$expected=@('),0)[1].Split(')')[0]),"'([^']+)'")
    if ($names.Count -ne 12) {throw 'Expected 12 payloads'}
    $hashes=foreach($m in $names) {
        $name=$m.Groups[1].Value
        $file="$bundle\plugin\$name"
        Write-Fixture $file $name
        "'$name'='$((Get-FileHash -LiteralPath $file).Hash)'"
    }
    $src=$src.Replace('# BUILD_HASHES',($hashes -join "`n")).Replace('# BUILD_PORTS_HASH',(Get-FileHash -LiteralPath "$bundle\ports.json").Hash)
    Write-Fixture $setup $src
    $image=[byte[]]::new(1024)
    [Text.Encoding]::ASCII.GetBytes('MZ').CopyTo($image,0)
    $image[60]=128
    [Text.Encoding]::ASCII.GetBytes('PE').CopyTo($image,128)
    $image[132]=0x64;$image[133]=0x86;$image[134]=1;$image[148]=240;$image[150]=2
    $image[152]=11;$image[153]=2
    [Text.Encoding]::ASCII.GetBytes('.rdata').CopyTo($image,392)
    [Text.Encoding]::ASCII.GetBytes("LARP_MODS_DIR`0LARP_NO_MODS").CopyTo($image,512)
    [IO.File]::WriteAllBytes("$game\tequila.exe",$image)
    $interrupt=$true
    Assert-Failure 'Close the game' { & $setup -GameDir $game }
    $interrupt=$false
    Write-Output 'Runner started during commit: rollback OK'
    $ports=[IO.File]::ReadAllBytes("$bundle\ports.json")
    Write-Fixture "$bundle\ports.json" '{}'
    Assert-Failure 'rules integrity' { & $setup -GameDir $game -CheckOnly }
    [IO.File]::WriteAllBytes("$bundle\ports.json",$ports)
    $payload="$bundle\plugin\shvi\plugins\auto_tracker.asi"
    $original=[IO.File]::ReadAllText($payload)
    Write-Fixture $payload 'corrupt'
    Assert-Failure 'integrity' { & $setup -GameDir $game }
    Write-Fixture $payload $original
    $link="$sandbox\linked.asi"
    [void](New-Item -ItemType HardLink -Path $link -Target $payload)
    Assert-Failure 'link' { & $setup -GameDir $game }
    [IO.File]::Delete($link)
    [void][IO.Directory]::CreateDirectory("$sandbox\elsewhere")
    [void](New-Item -ItemType Junction -Path "$game\mods" -Target "$sandbox\elsewhere")
    try { Assert-Failure 'link|reparse' { & $setup -GameDir $game } }
    finally { [IO.Directory]::Delete("$game\mods") }
    # Inject errors into the disposable installer only, including after a partial write.
    foreach($fault in 'copy','publish','receipt','after-receipt') {
        $patch=switch($fault) {
            'copy' { $src.Replace('$inputStream.CopyTo($outputStream)','if ($Step.Name -eq $failAt) {$outputStream.WriteByte(42); throw "fault-copy"}; $inputStream.CopyTo($outputStream)') }
            'publish' { $src.Replace('[IO.File]::Move($step.Temp,$step.Target)','if ($step.Name -eq $failAt) {throw "fault-publish"}; [IO.File]::Move($step.Temp,$step.Target)') }
            'receipt' { $src.Replace('$outputStream.Write($Bytes,0,$Bytes.Length)','$outputStream.WriteByte(42); throw "fault-receipt"') }
            'after-receipt' { $src.Replace('$committed=$true','throw "fault-after-receipt"') }
        }
        Write-Fixture $setup $patch
        if ($fault -in 'copy','publish') {
            foreach ($m in $names) {
                $failAt=$m.Groups[1].Value
                if ($failAt -ne 'xinput1_4.dll') {Assert-Failure "fault-$fault" { & $setup -GameDir $game }}
            }
        } else { Assert-Failure "fault-$fault" { & $setup -GameDir $game } }
    }
    Write-Fixture $setup $src
    Write-Output 'Source integrity, partial write, publish and receipt rollback OK'
    Write-Fixture $hook 'shvi\ScriptHookVI.dll'
    & $setup -GameDir $game | Out-Null
    $proof=Receipt
    $text=[IO.File]::ReadAllText($proof)
    if ($text -match 'ScriptHookVI.dll') {throw 'Adopted a pre-existing runtime'}
    $before=Snapshot
    if (@(& $setup -GameDir $game -CheckOnly).Count) {throw 'Repeat installation would write files'}
    $remove=@(& $setup -GameDir $game -Remove -CheckOnly)
    if ($remove.Count -ne 10 -or $remove.Target -notcontains $asi -or (Snapshot) -cne $before) {throw 'Removal preview mismatch'}
    $cmd=@(& "$bundle\Install.cmd" -CheckOnly $game -Remove)
    if ($LASTEXITCODE -or $cmd.Count -ne 10 -or $cmd -notcontains $asi -or (Snapshot) -cne $before) {throw 'CMD removal preview mismatch'}
    Write-Fixture $proof '{'
    Assert-Failure 'receipt' { & $setup -GameDir $game -Remove }
    Write-Fixture $proof $text
    [IO.File]::Move($asi,"$sandbox\orig")
    Write-Fixture $asi $original
    Assert-Failure 'changed|ownership' { & $setup -GameDir $game -Remove }
    [IO.File]::Delete($asi)
    [IO.File]::Move("$sandbox\orig",$asi)
    [void](New-Item -ItemType HardLink -Path $link -Target ($asi.Replace('[','`[').Replace(']','`]')))
    try {Assert-Failure 'link' { & $setup -GameDir $game -Remove }} finally { [IO.File]::Delete($link) }
    $hold=[IO.File]::Open($proof,'Open','Read','Read')
    try { Assert-Failure 'used|access|process|Move|Replace' { & $setup -GameDir $game -Remove } } finally { $hold.Dispose() }
    & $setup -GameDir $game -Remove | Out-Null
    if ([IO.File]::Exists($proof) -or [IO.File]::Exists($asi) -or ![IO.File]::Exists($hook)) {throw 'Removal ownership mismatch'}
    Assert-Failure 'receipt' { & $setup -GameDir $game -Remove }
    Write-Output 'Receipt validation and removal rollback OK'
    [IO.File]::Delete($hook)
    & $setup -GameDir $game | Out-Null
    $other="$game\mods\shvi\plugins\other.asi.disabled"
    Write-Fixture $other 'other'
    & $setup -GameDir $game -Remove | Out-Null
    if (![IO.File]::Exists($hook) -or [IO.File]::Exists($asi) -or ![IO.File]::Exists($other) -or ![IO.File]::Exists($proof)) {throw 'Shared runtime or receipt lost'}
    [IO.File]::Delete($other)
    & $setup -GameDir $game -Remove | Out-Null
    if ([IO.File]::Exists($hook) -or [IO.File]::Exists($proof)) {throw 'Deferred removal failed'}
    Write-Output 'Shared runtime retained and removed on retry OK'
    # Only the disposable setup trusts this inert substitute for a published plugin.
    Write-Fixture $asi 'published'
    $prior=(Get-FileHash -LiteralPath $asi).Hash
    Write-Fixture $setup ($src.Replace('. $adapter',". `$adapter`n`$portRules.publishedTrackerAsi=@('$prior')"))
    $foreign="$asi.lootgoblin.bak"
    Write-Fixture $foreign 'unrelated'
    $migrate=[IO.File]::ReadAllText($setup)
    Write-Fixture $setup ($migrate.Replace('$committed=$true','throw "fault-migration"'))
    Assert-Failure 'fault-migration' { & $setup -GameDir $game }
    Write-Fixture $setup $migrate
    & $setup -GameDir $game | Out-Null
    $backup=@(Get-ChildItem -LiteralPath (Split-Path -LiteralPath $asi) -Filter '*.lootgoblin.*.bak')[0].FullName
    Write-Fixture $backup 'tampered'
    Assert-Failure 'backup' { & $setup -GameDir $game -Remove }
    Write-Fixture $backup 'published'
    [IO.File]::Move($backup,"$sandbox\backup-original")
    Write-Fixture $backup 'published'
    Assert-Failure 'backup' { & $setup -GameDir $game -Remove }
    [IO.File]::Delete($backup)
    [IO.File]::Move("$sandbox\backup-original",$backup)
    # A subsequent receipt-owned update keeps the first user's backup.
    $firstHash=(Get-FileHash -LiteralPath $payload).Hash
    Write-Fixture $payload 'v2'
    Write-Fixture $setup ($migrate.Replace($firstHash,(Get-FileHash -LiteralPath $payload).Hash))
    & $setup -GameDir $game | Out-Null
    if ([IO.File]::ReadAllText($asi) -ne 'v2') {throw 'Owned update failed'}
    $hold=[IO.File]::Open($proof,'Open','Read','Read')
    try { Assert-Failure 'used|access|process|Move|Replace' { & $setup -GameDir $game -Remove } } finally { $hold.Dispose() }
    & $setup -GameDir $game -Remove | Out-Null
    if ([IO.File]::ReadAllText($asi) -ne 'published' -or [IO.File]::ReadAllText($foreign) -ne 'unrelated' -or [IO.File]::Exists($backup)) {throw 'Wrong backup restored'}
    Write-Output 'Validated migration and exact backup restoration OK'
    # Exercise the adapter contract independently of VISE binary fixtures.
    $outer=[IO.Directory]::CreateDirectory("$sandbox\Suspect\native").FullName
    $inner=[IO.Directory]::CreateDirectory("$outer\native").FullName
    $pos="$inner\plugins\LootGoblinPosition.asi"
    Write-Fixture "$outer\suspect-native.exe" 'runner'
    Write-Fixture "$inner\suspect_native.dll" 'service'
    Write-Fixture "$bundle\plugin\LootGoblinPosition.asi" 'position'
    $adapterContract=@'
. $adapter
$portRules.position.sha256=(Get-FileHash -LiteralPath "$PSScriptRoot\plugin\LootGoblinPosition.asi").Hash
function Resolve-TrackerPort($Path,$Mode) {
    if ($Path -notin $outer,$inner) {throw 'Invalid selection'}
    return @{Base=$inner;LockRoot=$inner;PluginRoot="$inner\plugins";Profile='position';Layout='position';
        Exe='suspect-native.exe';RunnerPath="$outer\suspect-native.exe";ServicePath="$inner\suspect_native.dll"}
}
'@
    Write-Fixture $setup ($src.Replace('. $adapter',$adapterContract))
    Write-Fixture "$inner\.lgt-install.lock" 'other'
    Assert-Failure 'locked' { & $setup -GameDir $outer }
    [IO.File]::Delete("$inner\.lgt-install.lock")
    foreach ($dir in $inner,$outer) {
        $check=@(& $setup -Mode suspect-native -GameDir $dir -CheckOnly -PrintTargets)
        if ($check.Count -ne 1 -or $check[0] -ne $pos) {throw "Wrong service folder: $dir"}
    }
    & $setup -GameDir $outer | Out-Null
    if (![IO.File]::Exists($pos) -or @(& $setup -GameDir $inner -CheckOnly).Count) {throw 'Normalized install mismatch'}
    & $setup -GameDir $inner -Remove | Out-Null
    if ([IO.File]::Exists($pos) -or [IO.Directory]::Exists("$outer\plugins")) {throw 'Normalized removal mismatch'}
    Write-Output 'Normalized outer/inner position route and service lock OK'
    Write-Output 'Lite transaction checks passed'
} finally {
    [IO.Directory]::Delete($sandbox,$true)
}
