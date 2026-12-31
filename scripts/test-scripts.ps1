<#
.SYNOPSIS
    Automated self-test suite for scripts\deploy.ps1 and scripts\diagnose.ps1.
.DESCRIPTION
    Creates an isolated temporary mock VODKA installation, mock GTA VI 1.0.2.1 game dump
    (testing both exact 34411776-byte and wrong-size ttdb_graphics.ttpf), mock plugin build,
    and synthetic crashes.log / launcher.log / stalls.log containing all target crash codes.
    Verifies every check and crash decoder, then cleans up all temporary files.
#>
[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$deployScript   = Join-Path $PSScriptRoot 'deploy.ps1'
$diagnoseScript = Join-Path $PSScriptRoot 'diagnose.ps1'

$script:TestsPassed = 0
$script:TestsFailed = 0

function Assert-Condition {
    param(
        [bool]$Condition,
        [string]$TestName,
        [string]$FailureDetail = ''
    )
    if ($Condition) {
        $script:TestsPassed++
        Write-Host ("[PASS] {0}" -f $TestName) -ForegroundColor Green
    } else {
        $script:TestsFailed++
        Write-Host ("[FAIL] {0} {1}" -f $TestName, $FailureDetail) -ForegroundColor Red
    }
}

function Invoke-ScriptCapture {
    param(
        [string]$ScriptPath,
        [string[]]$Arguments
    )
    $psExe = Join-Path $PSHOME 'powershell.exe'
    $allArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $ScriptPath) + $Arguments
    $output = & $psExe @allArgs 2>&1
    $exitCode = $LASTEXITCODE
    $text = ($output | ForEach-Object { $_.ToString() }) -join "`n"
    return @{
        ExitCode = $exitCode
        Output   = $text
    }
}

function New-ExactSizeFile {
    param(
        [string]$Path,
        [long]$SizeBytes
    )
    $parent = Split-Path -Path $Path -Parent
    if (-not (Test-Path -LiteralPath $parent -PathType Container)) {
        New-Item -Path $parent -ItemType Directory -Force | Out-Null
    }
    $fs = [System.IO.File]::Open($Path, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
    try {
        $fs.SetLength($SizeBytes)
    } finally {
        $fs.Close()
    }
}

# Save environment variables to restore after tests
$savedLarpNoMods  = $env:LARP_NO_MODS
$savedLarpModsDir = $env:LARP_MODS_DIR
$savedLarpGameDir = $env:LARP_GAME_DIR
$savedLarpDataDir = $env:LARP_DATA_DIR

$tempRoot = Join-Path $env:TEMP ("LootGoblinMod_VodkaTest_" + [Guid]::NewGuid().ToString('N'))

try {
    Write-Host "=== Running VODKA Scripts Self-Test Suite ===" -ForegroundColor White
    Write-Host "Temp workspace: $tempRoot" -ForegroundColor DarkGray

    # Clear env vars for clean baseline
    Remove-Item Env:LARP_NO_MODS  -ErrorAction SilentlyContinue
    Remove-Item Env:LARP_MODS_DIR -ErrorAction SilentlyContinue
    Remove-Item Env:LARP_GAME_DIR -ErrorAction SilentlyContinue
    Remove-Item Env:LARP_DATA_DIR -ErrorAction SilentlyContinue

    # Build mock directory layout
    $mockVodka  = Join-Path $tempRoot 'vodka'
    $mockGame   = Join-Path $tempRoot 'game'
    $mockData   = Join-Path $tempRoot 'data'
    $mockPlugin = Join-Path $tempRoot 'plugin'

    New-Item -Path (Join-Path $mockVodka 'mods') -ItemType Directory -Force | Out-Null
    New-Item -Path (Join-Path $mockVodka 'logs') -ItemType Directory -Force | Out-Null
    New-Item -Path $mockGame -ItemType Directory -Force | Out-Null
    New-Item -Path (Join-Path $mockData '7952987A') -ItemType Directory -Force | Out-Null
    New-Item -Path (Join-Path $mockPlugin 'build\Release') -ItemType Directory -Force | Out-Null
    New-Item -Path (Join-Path $mockPlugin 'vise') -ItemType Directory -Force | Out-Null

    # Run the legacy deploy entry point in a disposable copy with a deterministic
    # process list. Do not query or close the user's real launcher in a fixture test.
    $fixtureScripts = Join-Path $tempRoot 'fixture-scripts'
    New-Item -Path $fixtureScripts -ItemType Directory -Force | Out-Null
    foreach ($name in @('deploy.ps1','port-resolver.ps1','ports.json')) {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination (Join-Path $fixtureScripts $name)
    }
    $fixtureResolver = Join-Path $fixtureScripts 'port-resolver.ps1'
    $originalResolver = Get-Content -LiteralPath $fixtureResolver -Raw
    Set-Content -LiteralPath $fixtureResolver -Value ("function Get-Process { param(`$ErrorAction) @() }`r`n" + $originalResolver) -Encoding UTF8
    $deployScript = Join-Path $fixtureScripts 'deploy.ps1'

    # Mock VODKA binaries & VISE files
    & node -e "require('fs').writeFileSync(process.argv[2],require(process.argv[1])())" (Join-Path $PSScriptRoot '..\server\test\runner_fixture.js') (Join-Path $mockVodka 'vodka.exe')
    if ($LASTEXITCODE) {throw 'Failed to prepare x64 test fixture'}
    Set-Content -Path (Join-Path $mockVodka 'mods\vicehook.dll') -Value 'MZ' -Encoding Ascii
    Set-Content -Path (Join-Path $mockVodka 'vise_core.dll') -Value 'MZ' -Encoding Ascii

    # Mock launcher-config.json
    $launcherCfg = @{
        paths = @{
            gameDir = $mockGame
            larpExe = (Join-Path $mockVodka 'vodka.exe')
            dataDir = $mockData
        }
        launch = @{
            console = 'series-s'
            useMfgUnlocker = $true
        }
    } | ConvertTo-Json -Depth 4
    Set-Content -Path (Join-Path $mockVodka 'launcher-config.json') -Value $launcherCfg -Encoding UTF8

    # Mock Game files (exact 34411776-byte ttdb_graphics.ttpf)
    Set-Content -Path (Join-Path $mockGame 'game_scarlett_master.exe') -Value 'MZ' -Encoding Ascii
    Set-Content -Path (Join-Path $mockGame 'appdata0.rpf') -Value 'RPF9' -Encoding Ascii
    $ttdbFile = Join-Path $mockGame 'data\ttdb\graphics\ttdb_graphics.ttpf'
    New-ExactSizeFile -Path $ttdbFile -SizeBytes 34411776L

    # Mock settings.ini
    Set-Content -Path (Join-Path $mockData '7952987A\settings.ini') -Value "upscaler = dlss`nupscaler_mode = quality" -Encoding UTF8

    # Mock compiled plugin & Luau script
    Set-Content -Path (Join-Path $mockPlugin 'build\Release\LootGoblinMod.asi') -Value 'MOCK_ASI_BINARY' -Encoding Ascii
    Set-Content -Path (Join-Path $mockPlugin 'vise\auto_tracker.luau') -Value '-- mock auto_tracker.luau' -Encoding UTF8

    # --------------------------------------------------------------------------
    # Test 1: deploy.ps1 -DryRun (-Mode all)
    # --------------------------------------------------------------------------
    $res1 = Invoke-ScriptCapture -ScriptPath $deployScript -Arguments @('-VodkaDir', $mockVodka, '-PluginDir', $mockPlugin, '-Mode', 'all', '-DryRun')
    Assert-Condition ($res1.ExitCode -eq 0) 'deploy.ps1 -DryRun exits 0' "(ExitCode=$($res1.ExitCode))"
    Assert-Condition ($res1.Output -match 'DRY-RUN.*LootGoblinMod\.asi') 'deploy.ps1 -DryRun plans .asi copy'
    Assert-Condition ($res1.Output -match 'DRY-RUN.*auto_tracker\.luau') 'deploy.ps1 -DryRun plans auto_tracker.luau copy'
    Assert-Condition ($res1.Output -match 'vicehook\.dll') 'deploy.ps1 -DryRun detects ViceHook coexistence'
    Assert-Condition (-not (Test-Path -LiteralPath (Join-Path $mockVodka 'mods\LootGoblinMod.asi'))) 'deploy.ps1 -DryRun does not write .asi'
    Assert-Condition (-not (Test-Path -LiteralPath (Join-Path $mockVodka 'scripts\auto_tracker.luau'))) 'deploy.ps1 -DryRun does not write .luau'

    # --------------------------------------------------------------------------
    # Test 2: deploy.ps1 warns when LARP_NO_MODS=1
    # --------------------------------------------------------------------------
    $env:LARP_NO_MODS = '1'
    $res2 = Invoke-ScriptCapture -ScriptPath $deployScript -Arguments @('-VodkaDir', $mockVodka, '-PluginDir', $mockPlugin, '-Mode', 'asi', '-DryRun')
    Remove-Item Env:LARP_NO_MODS -ErrorAction SilentlyContinue
    Assert-Condition ($res2.ExitCode -eq 0) 'deploy.ps1 with LARP_NO_MODS=1 exits 0'
    Assert-Condition ($res2.Output -match 'LARP_NO_MODS=1') 'deploy.ps1 warns when LARP_NO_MODS=1 is set'

    # --------------------------------------------------------------------------
    # Test 3: deploy.ps1 real copy (-Mode all)
    # --------------------------------------------------------------------------
    $res3 = Invoke-ScriptCapture -ScriptPath $deployScript -Arguments @('-VodkaDir', $mockVodka, '-PluginDir', $mockPlugin, '-Mode', 'all')
    Assert-Condition ($res3.ExitCode -eq 0) 'deploy.ps1 real deploy exits 0' "(ExitCode=$($res3.ExitCode))"
    Assert-Condition (Test-Path -LiteralPath (Join-Path $mockVodka 'mods\LootGoblinMod.asi')) 'deploy.ps1 copied LootGoblinMod.asi to mods\'
    Assert-Condition (Test-Path -LiteralPath (Join-Path $mockVodka 'scripts\auto_tracker.luau')) 'deploy.ps1 copied auto_tracker.luau to scripts\'

    # --------------------------------------------------------------------------
    # Test 4: deploy.ps1 mode isolation (-Mode vise / -Mode vicehook)
    # --------------------------------------------------------------------------
    $res4a = Invoke-ScriptCapture -ScriptPath $deployScript -Arguments @('-VodkaDir', $mockVodka, '-PluginDir', $mockPlugin, '-Mode', 'vise', '-DryRun')
    Assert-Condition (($res4a.ExitCode -eq 0) -and ($res4a.Output -match 'auto_tracker\.luau') -and ($res4a.Output -notmatch 'LootGoblinMod\.asi')) 'deploy.ps1 -Mode vise deploys only Luau script'

    $res4b = Invoke-ScriptCapture -ScriptPath $deployScript -Arguments @('-VodkaDir', $mockVodka, '-PluginDir', $mockPlugin, '-Mode', 'vicehook', '-DryRun')
    Assert-Condition (($res4b.ExitCode -eq 0) -and ($res4b.Output -match 'LootGoblinMod\.asi') -and ($res4b.Output -notmatch 'auto_tracker\.luau')) 'deploy.ps1 -Mode vicehook deploys only ASI plugin'

    # --------------------------------------------------------------------------
    # Test 5: diagnose.ps1 clean preflight (exact ttdb_graphics.ttpf = 34411776)
    # --------------------------------------------------------------------------
    $res5 = Invoke-ScriptCapture -ScriptPath $diagnoseScript -Arguments @('-VodkaDir', $mockVodka, '-GameDir', $mockGame, '-DataDir', $mockData)
    Assert-Condition ($res5.ExitCode -eq 0) 'diagnose.ps1 clean preflight exits 0' "(ExitCode=$($res5.ExitCode))"
    Assert-Condition ($res5.Output -match '\[PASS\] vodka\.exe') 'diagnose.ps1 verifies vodka.exe'
    Assert-Condition ($res5.Output -match '\[PASS\] launcher-config\.json') 'diagnose.ps1 verifies launcher-config.json'
    Assert-Condition ($res5.Output -match '\[PASS\] game_scarlett_master\.exe') 'diagnose.ps1 verifies game_scarlett_master.exe'
    Assert-Condition ($res5.Output -match '\[PASS\] appdata0\.rpf') 'diagnose.ps1 verifies appdata0.rpf'
    Assert-Condition ($res5.Output -match '\[PASS\] ttdb_graphics\.ttpf.*34411776') 'diagnose.ps1 verifies exact 34411776-byte ttdb_graphics.ttpf'
    Assert-Condition ($res5.Output -match '\[PASS\] Game runner Save/Title Dir') 'diagnose.ps1 verifies 7952987A save dir'
    Assert-Condition ($res5.Output -match '\[PASS\] settings\.ini') 'diagnose.ps1 verifies settings.ini'
    Assert-Condition ($res5.Output -match '\[PASS\] Game runner mods\\ folder') 'diagnose.ps1 verifies mods\ folder'

    # --------------------------------------------------------------------------
    # Test 6: diagnose.ps1 detects wrong-size ttdb_graphics.ttpf
    # --------------------------------------------------------------------------
    New-ExactSizeFile -Path $ttdbFile -SizeBytes 12345L
    $res6 = Invoke-ScriptCapture -ScriptPath $diagnoseScript -Arguments @('-VodkaDir', $mockVodka, '-GameDir', $mockGame, '-DataDir', $mockData)
    Assert-Condition ($res6.ExitCode -ne 0) 'diagnose.ps1 fails on wrong-size ttdb_graphics.ttpf'
    Assert-Condition ($res6.Output -match '\[FAIL\] ttdb_graphics\.ttpf.*12345.*34411776') 'diagnose.ps1 reports actual (12345) vs expected (34411776) size'
    # Restore exact size for remaining tests
    New-ExactSizeFile -Path $ttdbFile -SizeBytes 34411776L

    # --------------------------------------------------------------------------
    # Test 7: diagnose.ps1 decodes all synthetic crash codes & stalls.log
    # --------------------------------------------------------------------------
    $syntheticCrashes = @"
larp: unhandled exception 0x80000003 (-2147483645) at larp-image-0+0x3e42541
larp: unhandled exception 0xc0000005 (-1073741819) at larp-image-0+0x2215c35 (MFGUnlocker.dll)
larp: unhandled exception 0xc0000005 at larp-image-0+0x2279daa
"@
    Set-Content -Path (Join-Path $mockData '7952987A\crashes.log') -Value $syntheticCrashes -Encoding UTF8

    $syntheticLauncher = @"
[stderr] DXGI_ERROR_DEVICE_REMOVED (-2005270523 / 0x887A0005)
[stderr] Process exited with code -1073740791 (0xC0000409)
[stderr] Error: The paging file is too small for this operation to complete. (os error 1455)
"@
    Set-Content -Path (Join-Path $mockVodka 'logs\launcher.log') -Value $syntheticLauncher -Encoding UTF8

    $syntheticStalls = "stall: no frame begun for 22 s (frame 1042); 3 threads of ours noted a wait"
    Set-Content -Path (Join-Path $mockData 'stalls.log') -Value $syntheticStalls -Encoding UTF8

    $res7 = Invoke-ScriptCapture -ScriptPath $diagnoseScript -Arguments @('-VodkaDir', $mockVodka, '-GameDir', $mockGame, '-DataDir', $mockData)
    Assert-Condition ($res7.Output -match '0x887A0005.*-2005270523') 'diagnose.ps1 decodes -2005270523 / 0x887A0005 (DXGI_ERROR_DEVICE_REMOVED)'
    Assert-Condition ($res7.Output -match '0x80000003.*-2147483645' -and $res7.Output -match '\+0x3e42541') 'diagnose.ps1 decodes -2147483645 / 0x80000003 (+0x3e42541)'
    Assert-Condition ($res7.Output -match '0xC0000409.*-1073740791') 'diagnose.ps1 decodes -1073740791 / 0xC0000409 (iGPU / VRAM)'
    Assert-Condition ($res7.Output -match '0xC0000005.*-1073741819' -and $res7.Output -match 'MFG-Unlocker') 'diagnose.ps1 decodes -1073741819 / 0xC0000005 (30s watchdog & MFG-Unlocker)'
    Assert-Condition ($res7.Output -match '\+0x2279daa') 'diagnose.ps1 decodes known 1.0.2.1 offset +0x2279daa'
    Assert-Condition ($res7.Output -match 'os error 1455') 'diagnose.ps1 decodes os error 1455 (pagefile)'
    Assert-Condition ($res7.Output -match 'Frame Stall Detected \(22s\)') 'diagnose.ps1 parses stalls.log'
    Assert-Condition ($res7.Output -match 'RU:') 'diagnose.ps1 includes Russian fix recommendations'
    Assert-Condition ($res7.Output -match 'EN:') 'diagnose.ps1 includes English fix recommendations'

    # --------------------------------------------------------------------------
    # Test 8: diagnose.ps1 -LogFile standalone test
    # --------------------------------------------------------------------------
    $customLog = Join-Path $tempRoot 'custom_play.log'
    Set-Content -Path $customLog -Value 'fatal: exit -2005270523 and +0x2279daa' -Encoding UTF8
    $res8 = Invoke-ScriptCapture -ScriptPath $diagnoseScript -Arguments @('-LogFile', $customLog)
    Assert-Condition (($res8.Output -match '0x887A0005') -and ($res8.Output -match '\+0x2279daa')) 'diagnose.ps1 -LogFile parses explicit log file'
}
finally {
    # Restore environment variables
    if ($null -eq $savedLarpNoMods)  { Remove-Item Env:LARP_NO_MODS  -ErrorAction SilentlyContinue } else { $env:LARP_NO_MODS  = $savedLarpNoMods }
    if ($null -eq $savedLarpModsDir) { Remove-Item Env:LARP_MODS_DIR -ErrorAction SilentlyContinue } else { $env:LARP_MODS_DIR = $savedLarpModsDir }
    if ($null -eq $savedLarpGameDir) { Remove-Item Env:LARP_GAME_DIR -ErrorAction SilentlyContinue } else { $env:LARP_GAME_DIR = $savedLarpGameDir }
    if ($null -eq $savedLarpDataDir) { Remove-Item Env:LARP_DATA_DIR -ErrorAction SilentlyContinue } else { $env:LARP_DATA_DIR = $savedLarpDataDir }

    # Clean up temp workspace
    if (Test-Path -LiteralPath $tempRoot) {
        Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Write-Host ''
Write-Host ("=== Self-Test Results: {0} Passed, {1} Failed ===" -f $script:TestsPassed, $script:TestsFailed) -ForegroundColor Cyan

if ($script:TestsFailed -gt 0) {
    exit 1
}
exit 0
