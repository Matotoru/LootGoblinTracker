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
                if (!$count -or $count -gt 96 -or $sections -lt $pe+88 -or $sections+$count*40 -gt $n) {return $false}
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

# Tequila v1.0.0 program maker: read only the PE header and Kept metadata.
function Test-TequilaNativeImage([string]$Path) {
    $stream=$null
    try {
        $item=Get-Item -LiteralPath $Path -Force
        if($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){return $false}
        $stream=[IO.File]::OpenRead($Path);$reader=[IO.BinaryReader]::new($stream);$h=$reader.ReadBytes(65536)
        if($h.Length -lt 64 -or [BitConverter]::ToUInt16($h,0) -ne 0x5a4d){return $false}
        $pe=[BitConverter]::ToUInt32($h,60)
        if($pe -lt 64 -or $pe+88 -gt $h.Length -or [BitConverter]::ToUInt32($h,$pe) -ne 0x4550 -or
           [BitConverter]::ToUInt16($h,$pe+4) -ne 0x8664 -or [BitConverter]::ToUInt32($h,$pe+8) -ne 1794606036 -or
           ([BitConverter]::ToUInt16($h,$pe+22) -band 0x2002) -ne 2 -or [BitConverter]::ToUInt16($h,$pe+24) -ne 0x20b -or
           [BitConverter]::ToUInt16($h,$pe+20) -lt 64){return $false}
        $count=[BitConverter]::ToUInt16($h,$pe+6);$table=$pe+24+[BitConverter]::ToUInt16($h,$pe+20)
        $original=0x0b06d000;$image=[BitConverter]::ToUInt32($h,$pe+80)
        if(!$count -or $count -gt 96 -or $table+$count*40 -gt $h.Length -or $image -le $original){return $false}
        $sections=@()
        for($i=0;$i -lt $count;$i++){
            $a=$table+$i*40;$name=[Text.Encoding]::ASCII.GetString($h,$a,8).TrimEnd([char]0)
            if($name -cin @('.pcdata','.pctext')){
                $sections+=@{Name=$name;Rva=[BitConverter]::ToUInt32($h,$a+12);Size=[BitConverter]::ToUInt32($h,$a+16);Raw=[BitConverter]::ToUInt32($h,$a+20)}
            }
        }
        $data=$sections|Where-Object Name -ceq '.pcdata';$code=$sections|Where-Object Name -ceq '.pctext'
        if($sections.Count -ne 2 -or !$data -or !$code -or $data.Rva -lt $original -or $code.Rva -le $data.Rva -or $code.Rva -ge $image -or
           $data.Size -lt 72 -or $data.Raw -lt ($table+$count*40) -or [uint64]$data.Raw+$data.Size -gt $item.Length -or
           !$code.Size -or $code.Raw -lt ([uint64]$data.Raw+$data.Size) -or [uint64]$code.Raw+$code.Size -gt $item.Length){return $false}
        $stream.Position=$data.Raw;$kept=$reader.ReadBytes(72)
        return $kept.Length -eq 72 -and [Text.Encoding]::ASCII.GetString($kept,0,8) -ceq 'HUSTLER2' -and
          ([BitConverter]::ToString($kept,8,8).Replace('-','').ToLowerInvariant()) -ceq 'b99f876b74d4a77f' -and
          [BitConverter]::ToUInt32($kept,48) -eq $original
    }catch{return $false}finally{if($stream){$stream.Dispose()}}
}
function Assert-ExperimentalTequila([string]$Root,$Launch) {
    $native=Join-Path $Root 'native';Assert-PlainDirectory $native
    $image=Join-Path $native 'tequila.exe';$service=Join-Path $native 'tequila_native.dll'
    $svc=Get-Item -LiteralPath $service -Force -ErrorAction SilentlyContinue
    if(!$svc -or $svc.PSIsContainer -or ($svc.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
       !(Test-TequilaNativeImage $image) -or !(Test-HostedImage $service 'service')){
        throw 'Native: experimental Tequila SHVI requires the generated 1.0.2.1 HUSTLER2 image and its service DLL.'
    }
    $conflicts=@('xinput1_4.dll','vise_core.dll','dinput8.dll','winmm.dll','version.dll','mods\ViceHook.dll','mods\vise_core.dll',
      'mods\disabled\ViceHook.dll','mods\disabled\vise_core.dll','shvi\ScriptHookVI.dll','plugins\LootGoblinScriptHookVI.asi','plugins\LootGoblinScriptHookVI.asi.disabled')
    $names=@($conflicts)+@($conflicts|ForEach-Object {'native\'+$_})+@('native\mods\ScriptHookVI.dll','native\mods\disabled\ScriptHookVI.dll','native\mods\all-off.txt')
    foreach($name in $names){
        $p=Join-Path $Root $name;Assert-PlainDirectory (Split-Path -Parent $p)
        if(Get-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue){throw "Native: experimental SHVI cannot share another loader: $name"}
    }
    foreach($key in 'LARP_MOD_COMPAT','LARP_MOD_COMPAT_PATH','LARP_MOD_PE_COMPAT','LARP_MODS_TITLE_WATCH','LARP_HOST_NAME'){
        $value=[Environment]::GetEnvironmentVariable($key)
        if($value -and $value.Trim() -and ($key -eq 'LARP_HOST_NAME' -or $value.Trim().ToLowerInvariant() -notin @('1','true','on','auto'))){
            throw "Native: incompatible custom mod settings: $key"
        }
    }
    if($Launch.PSObject.Properties['customEnv'] -and $Launch.customEnv -and ($Launch.customEnv|ConvertTo-Json -Depth 10) -match 'LARP_(?:MOD_COMPAT|MOD_PE_COMPAT|MODS_TITLE_WATCH|HOST_NAME|MODS_DIR|NO_MODS)'){
        throw 'Native: remove custom mod compatibility overrides in the launcher before trying SHVI.'
    }
    Assert-SingleTracker $Root (Join-Path $Root 'mods\shvi\plugins\auto_tracker.asi') 'tequila.exe'
}

function Assert-ConfigNames($Object,[string[]]$Names) {
    foreach ($key in $Object.PSObject.Properties.Name) {
        if ($key -in $Names -and $key -cnotin $Names) {throw 'Invalid launcher-config.json'}
    }
}

function Get-PlainFile([string]$Path,[long]$Limit=128MB) {
    Assert-PlainDirectory (Split-Path -Parent $Path)
    $item=Get-Item -LiteralPath $Path -Force -ErrorAction Stop
    if ($item.PSIsContainer -or $item.LinkType -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.Length -gt $Limit) {
        throw "Linked, invalid or oversized file: $Path"
    }
    return $item
}

function Read-TrackerSettings([string]$Path,[long]$Limit=2MB) {
    $null=Get-PlainFile $Path $Limit
    $text=[Text.UTF8Encoding]::new($false,$true).GetString([IO.File]::ReadAllBytes($Path)).TrimStart([char]0xfeff)
    $result=ConvertFrom-Json -InputObject $text -ErrorAction Stop
    # Detect duplicate object members before relying on last-key-wins parsing.
    $stack=[Collections.Stack]::new()
    foreach($token in [regex]::Matches($text,'"(?:\\.|[^"\\])*"\s*:?|[{}]')) {
        if($token.Value -eq '{'){$stack.Push(@{})}
        elseif($token.Value -eq '}'){$null=$stack.Pop()}
        elseif($token.Value.EndsWith(':')){
            $key=$token.Value.TrimEnd(':').TrimEnd().Trim('"')
            if($key.Contains('\') -or $stack.Peek().ContainsKey($key)){throw "Invalid or duplicate key in $Path"}
            $stack.Peek()[$key]=$true
        }
    }
    return $result
}

function Assert-ViseIni([string]$Path) {
    $null=Get-PlainFile $Path 256KB
    $text=[Text.UTF8Encoding]::new($false,$true).GetString([IO.File]::ReadAllBytes($Path)).TrimStart([char]0xfeff)
    $spec=$portRules.viseIni
    $seen=@{}
    $fail='Unsupported vise.ini. Use default plugins, profiles and scripts directories; remove duplicate or unsupported settings.'
    if(!$text.Trim() -or $text -match '[\x00-\x08\x0b\x0c\x0e-\x1f]|\r(?!\n)'){throw $fail}
    $number=0
    foreach($raw in $text -split '\r?\n'){
        $number++
        $line=($raw -split '[;#]',2)[0].Trim(" `t".ToCharArray())
        if(!$line){continue}
        if($line -match '[^\x20-\x7e\t]'){throw "$fail Line $number"}
        if($line -match '^\[[ \t]*vise[ \t]*\]$' -and !$seen['[vise]']){$seen['[vise]']=$true;continue}
        if($line.ToLowerInvariant() -cnotmatch '^([a-z_]+)[ \t]*=[ \t]*([a-z0-9_-]+)$'){throw "$fail Line $number"}
        $key=$Matches[1];$value=$Matches[2]
        if($spec.aliases.PSObject.Properties[$key]){$key=$spec.aliases.$key}
        $pattern=if($key -in $spec.boolean){'true|false|1|0'}elseif($spec.patterns.PSObject.Properties[$key]){$spec.patterns.$key}
        if(!$pattern -or $seen[$key] -or $value -cnotmatch "^(?:$pattern)$"){throw "$fail Line $number"}
        $seen[$key]=$true
    }
}

function Assert-PositionHost([string]$Root) {
    foreach ($name in 'profiles','plugins') {
        $dir=Join-Path $Root $name
        Assert-PlainDirectory $dir
        if (!(Test-Path -LiteralPath $dir -PathType Container)) {throw "VISE requires its default directory: $dir"}
    }
    $profileFiles=@(Get-ChildItem -LiteralPath (Join-Path $Root 'profiles') -Filter '*.json' -Force -ErrorAction Stop)
    if ($profileFiles.Count -ne 2) {throw "Expected only the official VISE profile and native table in $Root\profiles."}

    foreach ($key in 'VISE_XINPUT_NO_BOOTSTRAP','VISE_DISABLE_BOOTSTRAP'){
        $value=[Environment]::GetEnvironmentVariable($key)
        if($value -and $value -notin '0','false'){throw "VISE disabled by $key"}
    }
    $proxy=Get-PlainFile "$Root\xinput1_4.dll" 32MB
    $core=Get-PlainFile "$Root\vise_core.dll" 32MB
    $ph=(Get-FileHash -LiteralPath $proxy.FullName -Algorithm SHA256 -ErrorAction Stop).Hash
    $ch=(Get-FileHash -LiteralPath $core.FullName -Algorithm SHA256 -ErrorAction Stop).Hash
    $pair=$portRules.hostedVisePairs | Where-Object {
        $_.version -in $portRules.position.viseVersions -and $_.proxySha256 -eq $ph -and $_.coreSha256 -eq $ch
    }
    if(!$pair){throw 'Native: use a matching official VISE proxy and core.'}
    Assert-ViseIni "$Root\vise.ini"
    foreach ($name in 'profiles/1.0.2.1.json','profiles/natives.1.0.2.1.json') {
        $path=Join-Path $Root $name
        $null=Get-PlainFile $path 32MB
        $expected=$portRules.positionHostFiles.$name
        if ($expected -notmatch '^[a-f0-9]{64}$' -or
            (Get-FileHash -LiteralPath $path -Algorithm SHA256 -ErrorAction Stop).Hash -ne $expected) {
            throw "Expected an official VISE profile: $path"
        }
    }
    return $pair
}

function Assert-PositionCopies([string]$Scope,[string]$Plugin,[string[]]$Conflicts) {
    foreach($rel in $Conflicts) {
        $p=Join-Path $Scope $rel
        Assert-PlainDirectory (Split-Path -Parent $p)
        if(Test-Path -LiteralPath $p -ErrorAction Stop){throw "Another loader location: $p"}
    }
    $blocked=@($portRules.trackerFiles)+'LootGoblinScriptHookVI.asi'+'ScriptHookVI.dll'+'auto_tracker.luau'
    foreach($rel in @('')+$portRules.trackerDirs+$portRules.position.extraTrackerDirs) {
        $folder=if($rel){Join-Path $Scope $rel}else{$Scope}
        Assert-PlainDirectory $folder
        if(!(Test-Path -LiteralPath $folder -PathType Container -ErrorAction Stop)){continue}
        foreach($existing in Get-ChildItem -LiteralPath $folder -Force -ErrorAction Stop){
            if(($existing.Name -replace '\.disabled$','') -notin $blocked){continue}
            if($existing.FullName -eq $Plugin){
                $null=Get-PlainFile $Plugin 32MB
                $hash=(Get-FileHash -LiteralPath $Plugin -Algorithm SHA256 -ErrorAction Stop).Hash
                if($hash -in $portRules.position.sha256,$portRules.position.previousSha256){continue}
            }
            throw "Another loader location: $($existing.FullName)"
        }
    }
}

function Resolve-ContinuedPosition([string]$Root,[string]$SaveRoot) {
    foreach($key in 'VODKA_NATIVE_INSTALL_DIR','VODKA_NATIVE_VISE_DIR','VODKA_NATIVE_VISE','LARP_MODS_DIR_ONLY','LARP_MODS_DIR'){
        if([Environment]::GetEnvironmentVariable($key)){throw "Native: remove the custom override $key"}
    }
    $builds=@($portRules.continuedNative)
    foreach($name in $builds[0].files.PSObject.Properties.Name) {
        $file=Get-PlainFile (Join-Path $Root $name)
        $hash=(Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256 -ErrorAction Stop).Hash
        $builds=@($builds | Where-Object {$_.files.$name -eq $hash})
        if(!$builds.Count){throw 'Continued Native: unknown or mixed desktop build. Select Legacy in the launcher or use a verified Native build.'}
    }
    $pair=Assert-PositionHost $Root
    foreach($name in $portRules.viseManifests.PSObject.Properties.Name) {
        $file=Join-Path $Root $name
        if(!(Test-Path -LiteralPath $file -ErrorAction Stop)){continue}
        $manifest=Read-TrackerSettings $file 4MB
        $valid=if($name -eq '.vise-install-manifest.json'){
            $manifest.installed_files -is [array] -and @($manifest.installed_files|Where-Object {$_ -eq 'xinput1_4.dll'}).Count -eq 1
        }else{
            $files=@($manifest.files | Where-Object {$_.path -eq 'xinput1_4.dll'})
            $manifest.files -is [array] -and $files.Count -eq 1 -and $files[0].sha256 -eq $pair.proxySha256
        }
        if(!$valid -or $manifest.schema -cne $portRules.viseManifests.$name){throw "Continued Native: VISE manifest mismatch: $name"}
    }
    foreach($scope in $Root,"$Root\native","$Root\bin","$Root\native\bin"){
        $conflicts=@($portRules.position.conflicts)
        if($scope -ne $Root){$conflicts+=@('xinput1_4.dll','vise_core.dll')}
        Assert-PositionCopies $scope "$Root\plugins\$($portRules.position.file)" $conflicts
    }
    return @{Exe='vodka-continued.exe';Layout='position';Profile='position';SaveRoot=$SaveRoot;Loader="VISE $($pair.version)";
        Base=$Root;LockRoot=$Root;PluginRoot="$Root\plugins";SelectionPath="$Root\vodka-continued.exe";
        RunnerPath="$Root\native\vodka-native.exe";ServicePath="$Root\native\hustler_game.dll"}
}

function Resolve-PositionPort([string]$Root,[string]$Mode) {
    $spec=$portRules.position
    if(Test-Path -LiteralPath "$Root\suspect-native.exe" -PathType Leaf){
        if($spec.routes | Where-Object {Test-Path -LiteralPath (Join-Path $Root $_.service)}){throw 'Native: multiple service locations.'}
        $Root=Join-Path $Root 'native'
        Assert-PlainDirectory $Root
    }
    if (!($spec.routes | Where-Object {Test-Path -LiteralPath (Join-Path $Root $_.service) -PathType Leaf})) {return}
    $failure='Native: select one service folder with its own official VISE host and matching x64 runner.'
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
        Assert-PositionCopies $scope $plugin $conflicts
    }
    $outerKind=if ($dualTequila) {'hosted'} else {'runner'}
    if (!(Test-HostedImage (Join-Path $Root $r.service) 'service') -or
        !(Test-HostedImage (Join-Path $outer $r.outer) $outerKind) -or
        ($r.exe -and !(Test-HostedImage (Join-Path $Root $r.exe) 'runner'))){throw $failure}
    $pair=Assert-PositionHost $Root
    if ($dualTequila) {$null=Assert-PositionHost $outer}
    $runner=if($r.exe){Join-Path $Root $r.exe}else{Join-Path $outer $r.outer}
    return @{Exe=$exe;Layout='position';Profile='position';SaveRoot='';Loader="VISE $($pair.version)";
        Base=$Root;LockRoot=$Root;PluginRoot="$Root\plugins";RunnerPath=$runner;ServicePath=(Join-Path $Root $r.service)}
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
    $runnerInfo=Get-Item -Force -LiteralPath (Join-Path $Root $exe) -ErrorAction Stop
    if ($runnerInfo.LinkType -or ($runnerInfo.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Linked runner.'}
    if ($exe -in 'larp.exe','vodka.exe' -and !(Test-HostedImage $runnerInfo.FullName 'runner')) {throw 'Invalid x64 runner.'}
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
        $proxyNames=@('xinput1_4.dll','vise_core.dll','xinput1_4.dll.off','xinput1_4.dll.disabled','vise_core.dll.disabled','shvi\ScriptHookVI.dll',
            'plugins\LootGoblinScriptHookVI.asi','plugins\LootGoblinScriptHookVI.asi.disabled')
        $detected=@($proxyNames | Where-Object { Get-Item -LiteralPath (Join-Path $Root $_) -Force -ErrorAction SilentlyContinue })
        if ($detected.Count) {
            $known=$false
            if ($detected.Count -eq 2 -and 'xinput1_4.dll' -in $detected -and 'vise_core.dll' -in $detected) {
                $proxy=Get-Item -LiteralPath (Join-Path $Root 'xinput1_4.dll') -Force
                $core=Get-Item -LiteralPath (Join-Path $Root 'vise_core.dll') -Force
                if (!$proxy.PSIsContainer -and !$core.PSIsContainer -and !$proxy.LinkType -and !$core.LinkType -and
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
            if(Test-Path -LiteralPath "$Root\vise.ini"){Assert-ViseIni "$Root\vise.ini"}
        }
    }
    Assert-PlainDirectory $mods
    $config=Join-Path $Root 'launcher-config.json'
    $externalConfig=$false
    $appId=if($exe -eq 'tequila.exe'){'app.tequila.launcher'}elseif($exe -eq 'vodka-continued.exe'){'app.skuza.vodka'}else{''}
    $nativeCore=if($exe -eq 'tequila.exe'){'native\tequila.exe'}else{'native\vodka-native.exe'}
    if($appId){Assert-PlainDirectory "$Root\native"}
    if($appId -and !(Test-Path -LiteralPath $config) -and
       !(Test-Path -LiteralPath (Join-Path $Root 'tequila-portable.txt')) -and !(Test-Path -LiteralPath (Join-Path $Root 'vodka-portable.txt')) -and
       $env:APPDATA -and [IO.Path]::IsPathRooted($env:APPDATA)){
        try {
            $candidate=Join-Path (Join-Path $env:APPDATA $appId) 'launcher-config.json'
            Assert-PlainDirectory (Split-Path -Parent $candidate)
            $info=Get-Item -LiteralPath $candidate -Force -ErrorAction SilentlyContinue
            if($info -and !$info.PSIsContainer -and $info.Length -le 2MB -and !($info.Attributes -band [IO.FileAttributes]::ReparsePoint)){
                $probe=Get-Content -LiteralPath $candidate -Raw -Encoding UTF8|ConvertFrom-Json
                $chosen=$probe.paths.larpExe
                if($chosen -is [string] -and [IO.Path]::IsPathRooted($chosen) -and [IO.Path]::GetFullPath($chosen) -eq (Join-Path $Root $exe)){
                    $config=$candidate;$externalConfig=$true
                }
            }
        }catch{ # No verified config for this installation.
        }
    }
    $explicitClassic=$false
    $explicitLegacy=$false
    $experimentalNative=$false
    $continuedNative=$false
    $data=Join-Path $Root 'data'
    if ($exe -eq 'suspect-classic.exe' -and (Split-Path -Leaf (Split-Path -Parent $Root)) -eq 'versions') {
        $data=Join-Path (Split-Path -Parent (Split-Path -Parent $Root)) 'data'
    }
    if (Test-Path -LiteralPath $config) {
        $info=Get-Item -LiteralPath $config -Force
        if ($info.Length -gt 2MB -or ($info.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Invalid launcher-config.json'}
        try { $cfg=Read-TrackerSettings $config }
        catch {throw 'Invalid launcher-config.json'}
        if ($cfg -isnot [pscustomobject]) {throw 'Invalid launcher-config.json'}
        Assert-ConfigNames $cfg @('launch','paths')
        if ($cfg.PSObject.Properties['launch']) {
            $launch=$cfg.launch
            if ($launch -isnot [pscustomobject]) {throw 'Invalid launcher-config.json'}
            Assert-ConfigNames $launch @('engine','renderer','customEnv','disableNativeMods')
            $explicitClassic=$launch -and $launch.PSObject.Properties['engine'] -and $launch.engine -ceq 'classic'
            $explicitLegacy=$launch -and $launch.PSObject.Properties['renderer'] -and $launch.renderer -ceq 'normal'
            $experimentalNative=$exe -eq 'tequila.exe' -and $launch.PSObject.Properties['engine'] -and $launch.engine -ceq 'native' -and $launch.engine -is [string]
            $continuedNative=$exe -eq 'vodka-continued.exe' -and $launch.PSObject.Properties['renderer'] -and $launch.renderer -is [string] -and $launch.renderer -ceq 'native'
            if ($launch -isnot [pscustomobject] -or
                ($launch.PSObject.Properties['engine'] -and ($continuedNative -or $launch.engine -isnot [string] -or ($launch.engine -cne 'classic' -and !$experimentalNative))) -or
                ($launch.PSObject.Properties['renderer'] -and ($launch.renderer -isnot [string] -or ($launch.renderer -cne 'normal' -and !$continuedNative)))) {throw 'Native or unknown renderer unsupported.'}
            if($launch.PSObject.Properties['customEnv'] -and $launch.customEnv -and ($launch.customEnv|ConvertTo-Json -Depth 20) -match 'LARP_(MOD|NO_MODS)|VISE_|VODKA_NATIVE_'){throw 'Native: remove custom loader compatibility overrides from the launcher.'}
            if(!$continuedNative -and $launch.PSObject.Properties['disableNativeMods'] -and $launch.disableNativeMods){throw 'Mods disabled in launcher settings.'}
        }
        if($experimentalNative){Assert-ExperimentalTequila $Root $launch}
        if($externalConfig -and (!$cfg.PSObject.Properties['paths'] -or !$cfg.paths -or !$cfg.paths.PSObject.Properties['larpExe'] -or $cfg.paths.larpExe -isnot [string] -or ![IO.Path]::IsPathRooted($cfg.paths.larpExe))) {throw 'Launcher points to a different runner.'}
        if ($cfg.PSObject.Properties['paths']) {
            $paths=$cfg.paths
            if ($paths -isnot [pscustomobject]) {throw 'Invalid launcher-config.json'}
            Assert-ConfigNames $paths @('larpExe','modsDir','dataDir')
            foreach($key in 'larpExe','modsDir','dataDir'){
                if($paths.PSObject.Properties[$key] -and $null -ne $paths.$key -and $paths.$key -isnot [string]){throw 'Invalid launcher-config.json'}
            }
            if ($paths.PSObject.Properties['larpExe'] -and $paths.larpExe -and
                [IO.Path]::GetFullPath([IO.Path]::Combine($Root,$paths.larpExe)) -ne (Join-Path $Root $exe)) {throw 'Launcher points to a different runner.'}
            if ($paths.PSObject.Properties['modsDir'] -and $paths.modsDir -and
                [IO.Path]::GetFullPath([IO.Path]::Combine($Root,$paths.modsDir)).TrimEnd('\') -ne $mods) {throw 'Custom mods directory unsupported.'}
            if ($paths.PSObject.Properties['dataDir'] -and $paths.dataDir) {$data=$paths.dataDir}
        }
    }
    if ($exe -eq 'tequila.exe' -and !$explicitClassic -and !$experimentalNative -and (Test-Path -LiteralPath "$Root\native\tequila.exe")) {
        throw 'Classic and Native engines detected. Confirm Classic in launcher-config.json.'
    }
    if($continuedNative){
        $saveRoot=if ($data -is [string] -and [IO.Path]::IsPathRooted($data)) {Join-Path $data '7952987A'} else {''}
        return Resolve-ContinuedPosition $Root $saveRoot
    }
    if ($exe -eq 'vodka-continued.exe' -and !$explicitLegacy -and (Test-Path -LiteralPath "$Root\native\vodka-native.exe")) {
        throw 'Legacy and Native engines detected. Confirm Legacy (renderer normal) in launcher-config.json.'
    }
    if ("$env:LARP_NO_MODS".Trim() -eq '1' -or (Test-Path -LiteralPath "$mods\all-off.txt") -or
        (Test-Path -LiteralPath "$mods\disabled\ScriptHookVI.dll")) {throw 'Mods disabled. Enable mods in the game runner and check the active profile.'}
    if ("$env:LARP_MODS_DIR_ONLY".Trim() -eq '1' -or ($env:LARP_MODS_DIR -and
        (![IO.Path]::IsPathRooted($env:LARP_MODS_DIR) -or [IO.Path]::GetFullPath($env:LARP_MODS_DIR).TrimEnd('\') -ne $mods))) {
        throw 'Select the default mods folder in the game runner.'
    }
    if (Test-Path -LiteralPath "$mods\auto_tracker.asi") {throw 'Move the legacy root auto_tracker.asi out of mods first.'}
    $saveRoot=if ($data -is [string] -and [IO.Path]::IsPathRooted($data)) {Join-Path $data '7952987A'} else {''}
    return @{Exe=$exe;Layout='mods';Profile=$profile;SaveRoot=$saveRoot;ExperimentalNative=$experimentalNative}
}

function Assert-SingleTracker([string]$Root,[string]$Target,[string]$Exe) {
    $roots=@($Root)
    if ($Exe -in 'tequila.exe','vodka-continued.exe') {$roots+=Join-Path $Root 'native'}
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
        foreach ($rel in @('')+$portRules.trackerDirs+$portRules.position.extraTrackerDirs) {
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
