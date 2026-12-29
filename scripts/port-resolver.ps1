# Standalone Windows PowerShell adapter for Lite (no Node dependency).
$portRules=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'ports.json') -Raw | ConvertFrom-Json

function Assert-PlainDirectory([string]$Path) {
    for ($d=[IO.DirectoryInfo]::new($Path); $null -ne $d; $d=$d.Parent) {
        if ($d.Exists -and ($d.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Linked installation directory: $d"
        }
    }
}

function Test-HostedImage([string]$Path) {
    $stream=[IO.File]::OpenRead($Path)
    try {
        $b=[byte[]]::new(524288)
        $missing=@($portRules.markers)
        $tail=''
        while ($stream.Position -lt 128MB) {
            $first=$stream.Position -eq 0
            $n=$stream.Read($b,0,$b.Length)
            if (!$n) {break}
            if ($first) {
                $pe=[BitConverter]::ToUInt32($b,60)
                if ($n -lt 64 -or [BitConverter]::ToUInt16($b,0) -ne 0x5a4d -or
                    $pe -lt 64 -or $pe+26 -gt $n -or [BitConverter]::ToUInt32($b,$pe) -ne 0x4550 -or
                    [BitConverter]::ToUInt16($b,$pe+4) -ne 0x8664 -or
                    [BitConverter]::ToUInt16($b,$pe+24) -ne 0x20b -or
                    ([BitConverter]::ToUInt16($b,$pe+22) -band 0x2002) -ne 2) {return $false}
                $sections=$pe+24+[BitConverter]::ToUInt16($b,$pe+20)
                $count=[BitConverter]::ToUInt16($b,$pe+6)
                if (!$count -or $sections+$count*40 -gt $n) {return $false}
                for ($i=0;$i -lt $count;$i++) {
                    if ([Text.Encoding]::ASCII.GetString($b,$sections+$i*40,4) -ceq '.nvi') {return $false}
                }
            }
            $text=$tail+[Text.Encoding]::ASCII.GetString($b,0,$n)
            $missing=@($missing | Where-Object { !$text.Contains($_) })
            if (!$missing.Count) {return $true}
            $tail=$text.Substring([Math]::Max(0,$text.Length-32))
        }
        return $false
    } finally { $stream.Dispose() }
}

function Resolve-TrackerPort([string]$Root,[string]$Mode) {
    Assert-PlainDirectory $Root
    foreach($name in $portRules.nativeFiles) {
        if (Test-Path -LiteralPath (Join-Path $Root $name)) {throw 'Native runtime unsupported.'}
    }
    $found=@(@($portRules.hosts.exe)+$portRules.otherCores | Where-Object {
        Test-Path -LiteralPath (Join-Path $Root $_) -PathType Leaf
    })
    $nested=@()
    if (Test-Path -LiteralPath "$Root\bin" -PathType Container) {
        Assert-PlainDirectory "$Root\bin"
        $nested=@(@($portRules.hosts.exe)+$portRules.otherCores | Where-Object {
            Test-Path -LiteralPath "$Root\bin\$_" -PathType Leaf
        })
    }
    if ($found.Count+$nested.Count -gt 1) {throw 'Multiple runner cores. Select a separate installation.'}
    if ($nested.Count) {
        if (!$Mode -and $nested[0] -eq 'larp.exe') {return @{Layout='larp-bin'}}
        throw 'Select the runner core directory.'
    }
    if ($Mode -eq 'Manual') {
        $unknown=@(Get-ChildItem -LiteralPath $Root -File -Filter '*.exe' | Where-Object {
            $_.Name -match '^[a-z0-9_.-]+\.exe$' -and $_.Name -notmatch 'launcher|native|game_scarlett_master' -and
            !($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -and (Test-HostedImage $_.FullName)
        })
        if ($found.Count -or $unknown.Count -ne 1) {throw 'Manual: expected one unknown hosted x64 runner.'}
        $exe=$unknown[0].Name
    } else {
        if (!$found.Count) {throw 'Select the runner core, not a launcher.'}
        $exe=$found[0]
        if ($Mode -and $Mode -ne [IO.Path]::GetFileNameWithoutExtension($exe)) {throw 'Runner selection mismatch.'}
    }
    if ((Get-Item -Force -LiteralPath (Join-Path $Root $exe)).Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Linked runner.'}
    if ($exe -eq 'larp.exe') {return @{Exe=$exe;Layout='runner';Profile='legacy'}}
    $profile='manual'
    if ($Mode -ne 'Manual') {
        $spec=$portRules.hosts | Where-Object exe -eq $exe
        if (!$spec) {throw 'Unsupported runner. Use Full for VIctory / Suspect.'}
        $profile=$spec.profile
        if ($profile -ne 'legacy' -and !(Test-HostedImage (Join-Path $Root $exe))) {throw 'Missing hosted x64 mod loader evidence.'}
    }
    $mods=Join-Path $Root 'mods'
    if ($profile -ne 'legacy') {
        # Exact known VISE pair only; preserve it. Any second SHVI loader blocks installation.
        $proxyNames=@('xinput1_4.dll','vise_core.dll','shvi\ScriptHookVI.dll',
            'plugins\LootGoblinScriptHookVI.asi','plugins\LootGoblinScriptHookVI.asi.disabled')
        $detected=@($proxyNames | Where-Object { Get-Item -LiteralPath (Join-Path $Root $_) -Force -ErrorAction SilentlyContinue })
        if ($detected.Count) {
            $known=$false
            if ($detected.Count -eq 2 -and 'xinput1_4.dll' -in $detected -and 'vise_core.dll' -in $detected) {
                $proxy=Get-Item -LiteralPath (Join-Path $Root 'xinput1_4.dll') -Force
                $core=Get-Item -LiteralPath (Join-Path $Root 'vise_core.dll') -Force
                if (!$proxy.PSIsContainer -and !$core.PSIsContainer -and
                    !(($proxy.Attributes -bor $core.Attributes) -band [IO.FileAttributes]::ReparsePoint) -and
                    $proxy.Length -le 32MB -and $core.Length -le 32MB) {
                    $ph=(Get-FileHash -LiteralPath $proxy.FullName -Algorithm SHA256).Hash
                    $ch=(Get-FileHash -LiteralPath $core.FullName -Algorithm SHA256).Hash
                    $known=@($portRules.hostedVisePairs | Where-Object {
                        $_.host -eq $exe -and $_.proxySha256 -eq $ph -and $_.coreSha256 -eq $ch
                    }).Count -eq 1
                }
            }
            if (!$known) {throw ('Conflicting runner proxy or loader: '+($detected -join ', ')+'. Unknown, incomplete or duplicate loader; no files changed.')}
        }
    }
    Assert-PlainDirectory $mods
    $config=Join-Path $Root 'launcher-config.json'
    $data=Join-Path $Root 'data'
    if (Test-Path -LiteralPath $config) {
        $info=Get-Item -LiteralPath $config -Force
        if ($info.Length -gt 2MB -or ($info.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Invalid launcher-config.json'}
        try { $cfg=Get-Content -LiteralPath $config -Raw -Encoding UTF8 | ConvertFrom-Json }
        catch {throw 'Invalid launcher-config.json'}
        if ($cfg -isnot [pscustomobject]) {throw 'Invalid launcher-config.json'}
        if ($cfg.PSObject.Properties['launch']) {
            $launch=$cfg.launch
            if ($launch -isnot [pscustomobject] -or
                ($launch.PSObject.Properties['engine'] -and $launch.engine -cne 'classic') -or
                ($launch.PSObject.Properties['renderer'] -and $launch.renderer -cne 'normal')) {throw 'Native or unknown renderer unsupported.'}
        }
        if ($cfg.PSObject.Properties['paths']) {
            $paths=$cfg.paths
            if ($paths -isnot [pscustomobject]) {throw 'Invalid launcher-config.json'}
            if ($paths.PSObject.Properties['larpExe'] -and $paths.larpExe -and
                [IO.Path]::GetFullPath([IO.Path]::Combine($Root,$paths.larpExe)) -ne (Join-Path $Root $exe)) {throw 'Launcher points to a different runner.'}
            if ($paths.PSObject.Properties['modsDir'] -and $paths.modsDir -and
                [IO.Path]::GetFullPath([IO.Path]::Combine($Root,$paths.modsDir)).TrimEnd('\') -ne $mods) {throw 'Custom mods directory unsupported.'}
            if ($paths.PSObject.Properties['dataDir'] -and $paths.dataDir) {$data=$paths.dataDir}
        }
    }
    if ("$env:LARP_NO_MODS".Trim() -eq '1' -or (Test-Path -LiteralPath "$mods\all-off.txt") -or
        (Test-Path -LiteralPath "$mods\disabled\ScriptHookVI.dll")) {throw 'Mods disabled. Check LARP_NO_MODS and the mods profile.'}
    if ("$env:LARP_MODS_DIR_ONLY".Trim() -eq '1' -or ($env:LARP_MODS_DIR -and
        (![IO.Path]::IsPathRooted($env:LARP_MODS_DIR) -or [IO.Path]::GetFullPath($env:LARP_MODS_DIR).TrimEnd('\') -ne $mods))) {
        throw 'Custom LARP_MODS_DIR unsupported.'
    }
    if (Test-Path -LiteralPath "$mods\auto_tracker.asi") {throw 'Move the legacy root auto_tracker.asi out of mods first.'}
    return @{Exe=$exe;Layout='mods';Profile=$profile;SaveRoot=(Join-Path $data '7952987A')}
}

function Assert-RunnerClosed([string]$Exe) {
    $names=@($portRules.hosts.exe)+$portRules.otherCores+$portRules.gameImages+@($Exe)
    $running=Get-Process -ErrorAction Stop | Where-Object { ($_.ProcessName+'.exe') -in $names }
    if ($running) {throw 'Close the game, launcher and runner before changing plugin files.'}
}
