# Standalone Windows PowerShell adapter for Lite (no Node dependency).
$portRules=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'ports.json') -Raw | ConvertFrom-Json

function Assert-PlainDirectory([string]$Path) {
    for ($d=[IO.DirectoryInfo]::new($Path); $null -ne $d; $d=$d.Parent) {
        if ($d.Exists -and ($d.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Linked installation directory: $d"
        }
    }
}

function Test-HostedImage([string]$Path,[string]$Kind='hosted') {
    $expected=if($Kind -eq 'service'){0x2002}else{2}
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
                    ([BitConverter]::ToUInt16($b,$pe+22) -band 0x2002) -ne $expected) {return $false}
                $sections=$pe+24+[BitConverter]::ToUInt16($b,$pe+20)
                $count=[BitConverter]::ToUInt16($b,$pe+6)
                if (!$count -or $sections+$count*40 -gt $n) {return $false}
                if ($Kind -ne 'hosted') {return $true}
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

function Assert-ConfigNames($Object,[string[]]$Names) {
    foreach ($key in $Object.PSObject.Properties.Name) {
        if ($key -in $Names -and $key -cnotin $Names) {throw 'Invalid launcher-config.json'}
    }
}

function Assert-PositionHost([string]$Root) {
    foreach ($name in 'profiles','plugins') {
        $dir=Join-Path $Root $name
        Assert-PlainDirectory $dir
        if (!(Test-Path -LiteralPath $dir -PathType Container)) {throw "VISE 1.2.1 requires its default directory: $dir"}
    }
    $profileFiles=@(Get-ChildItem -LiteralPath (Join-Path $Root 'profiles') -Filter '*.json' -Force -ErrorAction Stop)
    if ($profileFiles.Count -ne 2) {throw "Expected only the official VISE profile and native table in $Root\profiles."}

    $pair=$portRules.hostedVisePairs | Where-Object version -eq $portRules.position.vise
    foreach ($name in 'xinput1_4.dll','vise_core.dll','vise.ini','profiles/1.0.2.1.json','profiles/natives.1.0.2.1.json') {
        $path=Join-Path $Root $name
        $entry=Get-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
        $expected=switch ($name) {
            'xinput1_4.dll' {$pair.proxySha256}
            'vise_core.dll' {$pair.coreSha256}
            default {$portRules.positionHostFiles.$name}
        }
        if (!$entry -or $entry.PSIsContainer -or $entry.LinkType -or
            ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $entry.Length -gt 32MB -or
            $expected -notmatch '^[a-f0-9]{64}$' -or
            (Get-FileHash -LiteralPath $path -Algorithm SHA256 -ErrorAction Stop).Hash -ne $expected) {
            if ($name -eq 'vise.ini') {throw "Official VISE 1.2.1 vise.ini required; custom configuration is unsupported: $path"}
            throw "Expected an unlinked official VISE 1.2.1 file: $path"
        }
    }
}

function Resolve-PositionPort([string]$Root,[string]$Mode) {
    $spec=$portRules.position
    if (!($spec.routes | Where-Object {Test-Path -LiteralPath (Join-Path $Root $_.service) -PathType Leaf})) {return}
    $failure='Native: select the service folder with the official VISE 1.2.1 host and default plugins.'
    $nested=(Split-Path -Leaf $Root) -eq 'native'
    $outer=if ($nested) {Split-Path -Parent $Root} else {$Root}
    $matchesRoute=@($spec.routes | Where-Object {
        ($nested -or $_.service -eq 'tequila_native.dll') -and
        (Test-Path -LiteralPath (Join-Path $Root $_.service) -PathType Leaf) -and
        (Test-Path -LiteralPath (Join-Path $outer $_.outer) -PathType Leaf) -and
        (!$_.exe -or (Test-Path -LiteralPath (Join-Path $Root $_.exe) -PathType Leaf))
    })
    if ($matchesRoute.Count -ne 1 -or $Mode -eq 'Manual') {throw $failure}
    $r=$matchesRoute[0]
    $exe=if($r.exe){$r.exe}else{$r.outer}
    if ($Mode -and $Mode -ne [IO.Path]::GetFileNameWithoutExtension($exe)) {throw $failure}
    if (!$nested) {
        Assert-PlainDirectory "$Root\native"
        foreach ($name in 'tequila.exe','tequila_native.dll','xinput1_4.dll','vise_core.dll') {
            if (Get-Item -LiteralPath (Join-Path "$Root\native" $name) -Force -ErrorAction SilentlyContinue) {
                throw 'Multiple Tequila locations. Select the native service directory explicitly.'
            }
        }
    }
    # Only Tequila can have a separate, complete VISE host beside each runner.
    $dualTequila=$nested -and $r.service -eq 'tequila_native.dll' -and (
        (Get-Item -LiteralPath "$outer\xinput1_4.dll" -Force -ErrorAction SilentlyContinue) -or
        (Get-Item -LiteralPath "$outer\vise_core.dll" -Force -ErrorAction SilentlyContinue))
    $plugin=Join-Path $Root ('plugins\'+$spec.file)
    $scopes=@($Root,$outer,"$Root\bin","$outer\bin")|Select-Object -Unique
    foreach($scope in $scopes) {
        Assert-PlainDirectory $scope
        foreach($name in @($portRules.hosts.exe)+$portRules.otherCores+$portRules.discoveryOnly+$portRules.nativeFiles){
            $entry=Get-Item -LiteralPath (Join-Path $scope $name) -Force -ErrorAction SilentlyContinue
            if(!$entry){continue}
            if($entry.PSIsContainer -or $entry.LinkType -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw $failure}
            if($scope -eq $Root -and ($name -eq $r.exe -or $name -eq $r.service -or
                ($name -eq 'tequila-native.exe' -and $r.exe -eq 'tequila.exe'))){continue}
            if($scope -eq $outer -and $name -eq $r.outer){continue}
            throw $failure
        }
        $conflicts=@($spec.conflicts)
        if ($scope -ne $Root -and !($dualTequila -and $scope -eq $outer)) {
            $conflicts+=@('xinput1_4.dll','vise_core.dll')
        }
        foreach($rel in $conflicts) {
            $p=Join-Path $scope $rel
            Assert-PlainDirectory (Split-Path -Parent $p)
            if(Get-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue){throw "Another loader location: $p"}
        }
        foreach($rel in @('','plugins\.disabled','mods\disabled')+$portRules.trackerDirs) {
            $folder=if($rel){Join-Path $scope $rel}else{$scope}
            Assert-PlainDirectory $folder
            if(!(Test-Path -LiteralPath $folder -PathType Container)){continue}
            foreach($name in @($portRules.trackerFiles)+'LootGoblinScriptHookVI.asi') {
                $p=Join-Path $folder $name
                foreach($candidate in @($p,"$p.disabled")) {
                    $existing=Get-Item -LiteralPath $candidate -Force -ErrorAction SilentlyContinue
                    if (!$existing){continue}
                    if ($candidate -eq $plugin -and !$existing.PSIsContainer -and !$existing.LinkType -and
                        !($existing.Attributes -band [IO.FileAttributes]::ReparsePoint)){continue}
                    throw "Another loader location: $candidate"
                }
            }
        }
    }
    $outerKind=if ($dualTequila) {'hosted'} else {'runner'}
    if (!(Test-HostedImage (Join-Path $Root $r.service) 'service') -or
        !(Test-HostedImage (Join-Path $outer $r.outer) $outerKind) -or
        ($r.exe -and !(Test-HostedImage (Join-Path $Root $r.exe) 'runner'))){throw $failure}
    Assert-PositionHost $Root
    if ($dualTequila) {Assert-PositionHost $outer}
    return @{Exe=$exe;Layout='position';Profile='position';SaveRoot=''}
}

function Resolve-TrackerPort([string]$Root,[string]$Mode) {
    Assert-PlainDirectory $Root
    $direct=Resolve-PositionPort $Root $Mode
    if($direct){return $direct}
    $cores=@($portRules.hosts.exe)+$portRules.otherCores+$portRules.discoveryOnly
    $scopes=@($Root)
    if (Test-Path -LiteralPath "$Root\bin" -PathType Container) {
        Assert-PlainDirectory "$Root\bin"
        $scopes+="$Root\bin"
    }
    $parent=$null
    if ((Split-Path -Leaf $Root) -eq 'bin') {
        $parent=Split-Path -Parent $Root
        $scopes+=$parent
    }
    $found=@($cores | Where-Object {Test-Path -LiteralPath (Join-Path $Root $_) -PathType Leaf})
    $nested=@($cores | Where-Object {Test-Path -LiteralPath "$Root\bin\$_" -PathType Leaf})
    $hasChild=$Mode -eq 'Manual' -or $found.Count -or $nested.Count
    foreach ($scope in $scopes) {
        foreach ($name in $portRules.nativeFiles) {
            if (Test-Path -LiteralPath (Join-Path $scope $name)) {throw 'Native runtime unsupported.'}
        }
        foreach ($name in $cores) {
            $entry=Get-Item -LiteralPath (Join-Path $scope $name) -Force -ErrorAction SilentlyContinue
            if ($entry -and ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Linked runner.'}
            if ($entry -and $hasChild -and $scope -eq $parent -and
                !($name -eq 'larp.exe' -and (Test-Path -LiteralPath "$Root\larp.exe" -PathType Leaf))) {
                throw 'Multiple runner cores. Select a separate installation.'
            }
        }
    }
    if ($found.Count+$nested.Count -gt 1) {throw 'Multiple runner cores. Select a separate installation.'}
    if ($found.Count -and $found[0] -in $portRules.discoveryOnly) {
        throw "Detected $($found[0]). No verified plugin loader for this engine."
    }
    if ($nested.Count) {
        if (!$Mode -and $nested[0] -eq 'larp.exe') {return @{Layout='larp-bin'}}
        throw 'Select the runner core directory.'
    }
    if ($Mode -eq 'Manual' -or !$found.Count) {
        foreach ($path in $scopes) {
            if (!(Test-Path -LiteralPath $path -PathType Container)) {continue}
            foreach ($entry in Get-ChildItem -LiteralPath $path -Force -File -Filter '*.exe') {
                if ($entry.Name -match 'launcher') {continue}
                foreach ($pattern in $portRules.discoveryPatterns) {
                    if ($entry.Name -like $pattern) {throw "Detected $($entry.Name). No verified plugin loader for this engine."}
                }
            }
        }
    }
    if ($Mode -eq 'Manual') {
        $unknown=@(Get-ChildItem -LiteralPath $Root -File -Filter '*.exe' | Where-Object {
            $_.Name -match '^[a-z0-9_.-]+\.exe$' -and $_.Name -notmatch 'launcher|native|game_scarlett_master' -and
            !($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -and (Test-HostedImage $_.FullName)
        })
        if ($found.Count -or $unknown.Count -ne 1) {throw 'Manual: expected one unknown hosted x64 runner.'}
        $exe=$unknown[0].Name
    } else {
        if (!$found.Count) {
            throw 'Select the runner core, not a launcher.'
        }
        $exe=$found[0]
        if ($Mode -and $Mode -ne [IO.Path]::GetFileNameWithoutExtension($exe)) {throw 'Runner selection mismatch.'}
    }
    if ((Get-Item -Force -LiteralPath (Join-Path $Root $exe)).Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Linked runner.'}
    # A parent/bin loader elsewhere is ambiguous, including a disabled bridge.
    # Preserve it untouched; never activate our own second loader.
    $siblingLoaderNames=@('xinput1_4.dll','vise_core.dll','shvi\ScriptHookVI.dll',
        'mods\ScriptHookVI.dll','mods\disabled\ScriptHookVI.dll','plugins\LootGoblinScriptHookVI.asi',
        'plugins\LootGoblinScriptHookVI.asi.disabled','plugins\shvi\ScriptHookVI.dll')
    foreach ($scope in $scopes) {
        if ([IO.Path]::GetFullPath($scope).TrimEnd('\') -eq [IO.Path]::GetFullPath($Root).TrimEnd('\')) {continue}
        foreach ($name in $siblingLoaderNames) {
            $candidate=Join-Path $scope $name
            Assert-PlainDirectory (Split-Path -Parent $candidate)
            if (Get-Item -LiteralPath $candidate -Force -ErrorAction SilentlyContinue) {
                throw "Another loader location: $candidate"
            }
        }
    }
    $alternate=if ($exe -eq 'larp.exe') {
        @('mods\ScriptHookVI.dll','mods\disabled\ScriptHookVI.dll','plugins\shvi\ScriptHookVI.dll')
    } else {
        'plugins\shvi\ScriptHookVI.dll'
        if ($exe -eq 'vodka.exe') {
            'shvi\ScriptHookVI.dll','plugins\LootGoblinScriptHookVI.asi','plugins\LootGoblinScriptHookVI.asi.disabled'
        }
    }
    foreach ($name in $alternate) {
        $candidate=Join-Path $Root $name
        Assert-PlainDirectory (Split-Path -Parent $candidate)
        if (Get-Item -LiteralPath $candidate -Force -ErrorAction SilentlyContinue) {throw "Another loader location: $candidate"}
    }
    if ($exe -eq 'larp.exe') {
        if ((Test-Path -LiteralPath "$Root\vise_core.dll") -or
            (Test-Path -LiteralPath "$Root\plugins\LootGoblinScriptHookVI.asi") -or
            (Test-Path -LiteralPath "$Root\plugins\LootGoblinScriptHookVI.asi.disabled")) {
            throw 'VISE files detected. Lite cannot add a second loader. Check the existing installation.'
        }
        $homeDir=if ($parent) {$parent} else {$Root}
        return @{Exe=$exe;Layout='runner';Profile='legacy';SaveRoot=(Join-Path $homeDir 'data\7952987A')}
    }
    $profile='manual'
    if ($Mode -ne 'Manual') {
        $spec=$portRules.hosts | Where-Object exe -eq $exe
        if ($exe -in 'victory.exe','suspect.exe') {
            if ((Split-Path -Leaf $Root) -eq 'bin') {
                if ($parent -and (Test-Path -LiteralPath (Join-Path $parent 'mods') -PathType Container)) {
                    throw 'Select the parent runner folder with the existing mods folder in Full.'
                }
                throw 'Use Full for the legacy bin proxy layout.'
            }
            $profile='hosted'
        } elseif ($spec) {
            $profile=$spec.profile
        } else {throw 'Unsupported game runner.'}
        if ($exe -in 'tequila.exe','suspect-classic.exe' -and (Split-Path -Leaf $Root) -eq 'native') {throw 'Native runtime unsupported.'}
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
    $explicitClassic=$false
    $data=Join-Path $Root 'data'
    if ($exe -eq 'suspect-classic.exe' -and (Split-Path -Leaf (Split-Path -Parent $Root)) -eq 'versions') {
        $data=Join-Path (Split-Path -Parent (Split-Path -Parent $Root)) 'data'
    }
    if (Test-Path -LiteralPath $config) {
        $info=Get-Item -LiteralPath $config -Force
        if ($info.Length -gt 2MB -or ($info.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Invalid launcher-config.json'}
        try { $cfg=Get-Content -LiteralPath $config -Raw -Encoding UTF8 | ConvertFrom-Json }
        catch {throw 'Invalid launcher-config.json'}
        if ($cfg -isnot [pscustomobject]) {throw 'Invalid launcher-config.json'}
        Assert-ConfigNames $cfg @('launch','paths')
        if ($cfg.PSObject.Properties['launch']) {
            $launch=$cfg.launch
            Assert-ConfigNames $launch @('engine','renderer')
            $explicitClassic=$launch -and $launch.PSObject.Properties['engine'] -and $launch.engine -ceq 'classic'
            if ($launch -isnot [pscustomobject] -or
                ($launch.PSObject.Properties['engine'] -and ($launch.engine -isnot [string] -or $launch.engine -cne 'classic')) -or
                ($launch.PSObject.Properties['renderer'] -and ($launch.renderer -isnot [string] -or $launch.renderer -cne 'normal'))) {throw 'Native or unknown renderer unsupported.'}
        }
        if ($cfg.PSObject.Properties['paths']) {
            $paths=$cfg.paths
            Assert-ConfigNames $paths @('larpExe','modsDir','dataDir')
            if ($paths -isnot [pscustomobject]) {throw 'Invalid launcher-config.json'}
            if ($paths.PSObject.Properties['larpExe'] -and $paths.larpExe -and
                [IO.Path]::GetFullPath([IO.Path]::Combine($Root,$paths.larpExe)) -ne (Join-Path $Root $exe)) {throw 'Launcher points to a different runner.'}
            if ($paths.PSObject.Properties['modsDir'] -and $paths.modsDir -and
                [IO.Path]::GetFullPath([IO.Path]::Combine($Root,$paths.modsDir)).TrimEnd('\') -ne $mods) {throw 'Custom mods directory unsupported.'}
            if ($paths.PSObject.Properties['dataDir'] -and $paths.dataDir) {$data=$paths.dataDir}
        }
    }
    if ($exe -eq 'tequila.exe' -and !$explicitClassic -and (Test-Path -LiteralPath "$Root\native\tequila.exe")) {
        throw 'Classic and Native engines detected. Confirm Classic in launcher-config.json.'
    }
    if ("$env:LARP_NO_MODS".Trim() -eq '1' -or (Test-Path -LiteralPath "$mods\all-off.txt") -or
        (Test-Path -LiteralPath "$mods\disabled\ScriptHookVI.dll")) {throw 'Mods disabled. Enable mods in the game runner and check the active profile.'}
    if ("$env:LARP_MODS_DIR_ONLY".Trim() -eq '1' -or ($env:LARP_MODS_DIR -and
        (![IO.Path]::IsPathRooted($env:LARP_MODS_DIR) -or [IO.Path]::GetFullPath($env:LARP_MODS_DIR).TrimEnd('\') -ne $mods))) {
        throw 'Select the default mods folder in the game runner.'
    }
    if (Test-Path -LiteralPath "$mods\auto_tracker.asi") {throw 'Move the legacy root auto_tracker.asi out of mods first.'}
    $saveRoot=if ($data -is [string] -and [IO.Path]::IsPathRooted($data)) {Join-Path $data '7952987A'} else {''}
    return @{Exe=$exe;Layout='mods';Profile=$profile;SaveRoot=$saveRoot}
}

function Assert-SingleTracker([string]$Root,[string]$Target,[string]$Exe) {
    $roots=@($Root)
    if ($Exe -eq 'tequila.exe') {$roots+=Join-Path $Root 'native'}
    $parent=Split-Path -Parent $Root
    if ((Split-Path -Leaf $Root) -eq 'bin') {$roots+=$parent}
    elseif (Test-Path -LiteralPath "$Root\bin" -PathType Container) {$roots+=Join-Path $Root 'bin'}
    if ($Exe -eq 'suspect-classic.exe') {
        if (!$parent -or (Split-Path -Leaf $parent) -ne 'versions') {
            throw 'Select the version-specific Classic engine folder under versions with matching ScriptHook VI.'
        }
        $homeDir=Split-Path -Parent $parent
        Assert-PlainDirectory "$homeDir\mods"
        if (Test-Path -LiteralPath "$homeDir\mods\ScriptHookVI.dll") {throw 'Shared ScriptHook VI loader detected.'}
        $roots+=$homeDir
    }
    foreach ($baseDir in $roots) {
        foreach ($rel in $portRules.trackerDirs) {
            $dir=Join-Path $baseDir $rel
            Assert-PlainDirectory $dir
            if (!(Test-Path -LiteralPath $dir -PathType Container)) {continue}
            foreach ($name in $portRules.trackerFiles) {
                $file=Join-Path $dir $name
                if ($file -eq $Target) {continue}
                foreach ($candidate in $file,"$file.disabled") {
                    if (Get-Item -LiteralPath $candidate -Force -ErrorAction SilentlyContinue) {
                        throw "Another tracker location: $candidate"
                    }
                }
            }
        }
    }
}

function Assert-RunnerClosed([string]$Exe) {
    $names=@($portRules.hosts.exe)+$portRules.otherCores+$portRules.discoveryOnly+$portRules.gameImages+@($Exe)
    $running=Get-Process -ErrorAction Stop | Where-Object { ($_.ProcessName+'.exe') -in $names }
    if ($running) {throw 'Close the game, launcher and runner before changing plugin files.'}
}
