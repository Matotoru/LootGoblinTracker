<#
.SYNOPSIS
    Runner and ScriptHook VI preflight; legacy Game runner crash log parser.
.DESCRIPTION
    Performs a comprehensive preflight check of a Game runner installation and GTA VI 1.0.2.1 game dump,
    and parses Game runner logs (crashes.log, stalls.log, launcher.log, and legacy play.log) to decode
    known crash codes and offsets with Russian + English fix recommendations.
.PARAMETER VodkaDir
    Select one runner folder. Alias: RunnerDir.
.PARAMETER GameDir
    Path to the GTA VI 1.0.2.1 game directory (folder containing game_scarlett_master.exe).
.PARAMETER DataDir
    Path to Game runner data directory (default: LARP_DATA_DIR, launcher-config.json, or %LOCALAPPDATA%\larp\data).
.PARAMETER LogFile
    Optional explicit log file path to parse for crash codes and offsets.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [Alias('RunnerDir')][string]$VodkaDir,
    [ValidateSet('vodka','larpcity','victory','manual','position')][string]$RuntimeMode='vodka',

    [Parameter(Mandatory = $false)]
    [string]$GameDir,

    [Parameter(Mandatory = $false)]
    [string]$DataDir,

    [Parameter(Mandatory = $false)]
    [string]$LogFile
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:ExpectedTtdbSize = 34411776L
$script:TitleId = '7952987A'
$script:PassCount = 0
$script:WarnCount = 0
$script:FailCount = 0
$script:DetectedIssues = New-Object System.Collections.Generic.List[string]

function Write-Check {
    param(
        [ValidateSet('PASS', 'WARN', 'FAIL', 'INFO')]
        [string]$Status,
        [string]$Title,
        [string]$Detail
    )
    $color = switch ($Status) {
        'PASS' { $script:PassCount++; 'Green' }
        'WARN' { $script:WarnCount++; 'Yellow' }
        'FAIL' { $script:FailCount++; 'Red' }
        'INFO' { 'Cyan' }
    }
    Write-Host ("[{0}] {1}: {2}" -f $Status, $Title, $Detail) -ForegroundColor $color
}

function Find-LauncherConfig {
    param([string]$HintVodkaDir)
    $candidates = New-Object System.Collections.Generic.List[string]
    if (-not [string]::IsNullOrWhiteSpace($HintVodkaDir)) {
        $candidates.Add((Join-Path $HintVodkaDir 'launcher-config.json'))
    }

    foreach ($p in $candidates) {
        if (Test-Path -LiteralPath $p -PathType Leaf) {
            return $p
        }
    }
    return $null
}

function Resolve-AutoGameDir {
    param([string]$ExplicitGameDir, [string]$ResolvedVodkaDir, $ConfigObj)
    if (-not [string]::IsNullOrWhiteSpace($ExplicitGameDir)) {
        return @{ Path = $ExplicitGameDir; Source = '-GameDir parameter' }
    }
    if (-not [string]::IsNullOrWhiteSpace($env:LARP_GAME_DIR)) {
        return @{ Path = $env:LARP_GAME_DIR.Trim(); Source = 'LARP_GAME_DIR env' }
    }
    if ($ConfigObj -and $ConfigObj.PSObject.Properties['paths'] -and $ConfigObj.paths.PSObject.Properties['gameDir'] -and $ConfigObj.paths.gameDir) {
        return @{ Path = $ConfigObj.paths.gameDir; Source = 'launcher-config.json' }
    }
    if (-not [string]::IsNullOrWhiteSpace($ResolvedVodkaDir)) {
        $gameDirTxt = Join-Path $ResolvedVodkaDir 'game-dir.txt'
        if (Test-Path -LiteralPath $gameDirTxt -PathType Leaf) {
            $txt = (Get-Content -LiteralPath $gameDirTxt -Raw -Encoding UTF8).Trim()
            if (-not [string]::IsNullOrWhiteSpace($txt)) {
                return @{ Path = $txt; Source = 'game-dir.txt' }
            }
        }
    }
    return @{ Path = $null; Source = 'not found' }
}

function Resolve-AutoDataDir {
    param([string]$ExplicitDataDir, [string]$ResolvedVodkaDir, $ConfigObj)
    if (-not [string]::IsNullOrWhiteSpace($ExplicitDataDir)) {
        return @{ Path = $ExplicitDataDir; Source = '-DataDir parameter' }
    }
    if (-not [string]::IsNullOrWhiteSpace($env:LARP_DATA_DIR)) {
        return @{ Path = $env:LARP_DATA_DIR.Trim(); Source = 'LARP_DATA_DIR env' }
    }
    if ($ConfigObj -and $ConfigObj.PSObject.Properties['paths'] -and $ConfigObj.paths.PSObject.Properties['dataDir'] -and $ConfigObj.paths.dataDir) {
        return @{ Path = $ConfigObj.paths.dataDir; Source = 'launcher-config.json' }
    }
    if (-not [string]::IsNullOrWhiteSpace($ResolvedVodkaDir)) {
        $localData = Join-Path $ResolvedVodkaDir 'data'
        if (Test-Path -LiteralPath $localData -PathType Container) {
            return @{ Path = $localData; Source = '<RunnerDir>\data' }
        }
    }
    if (-not [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
        return @{ Path = (Join-Path $env:LOCALAPPDATA 'larp\data'); Source = '%LOCALAPPDATA%\larp\data' }
    }
    return @{ Path = $null; Source = 'not found' }
}

function Invoke-LogAnalysis {
    param([string]$Path)

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        return
    }

    Write-Host ''
    Write-Host ("--- Analyzing Log: {0} ---" -f $Path) -ForegroundColor White

    $content = Get-Content -LiteralPath $Path -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
    if ([string]::IsNullOrWhiteSpace($content)) {
        Write-Check 'INFO' 'Log' 'File is empty (no crash entries).'
        return
    }

    $matchedAny = $false

    # 1. DXGI_ERROR_DEVICE_REMOVED (-2005270523 / 0x887A0005 / 0x887A0006)
    if ($content -match '(?i)(-2005270523|0x887a0005|0x887a0006|DXGI_ERROR_DEVICE_REMOVED|DXGI_ERROR_DEVICE_HUNG)') {
        $matchedAny = $true
        $script:DetectedIssues.Add('DXGI_ERROR_DEVICE_REMOVED (0x887A0005 / -2005270523)')
        Write-Check 'FAIL' 'Crash 0x887A0005 (-2005270523) [DXGI_ERROR_DEVICE_REMOVED]' (
            "EN: GPU driver reset / device removed. Run 'Apply NVIDIA Profile' to raise the shader heap above 512 MB, use Series S preset on 8 GB GPUs, and close browsers/overlays (RTSS, MSI Afterburner).`n" +
            "       RU: Сброс видеодрайвера (DXGI_ERROR_DEVICE_REMOVED). Примените NVIDIA Profile в раннере для увеличения кэша шейдеров, на картах 8 ГБ выберите пресет Series S и закройте браузеры/оверлеи (RTSS, MSI Afterburner)."
        )
    }

    # 2. Game Assertion / Breakpoint (-2147483645 / 0x80000003)
    if ($content -match '(?i)(-2147483645|0x80000003)') {
        $matchedAny = $true
        $script:DetectedIssues.Add('Game Assertion / Breakpoint (0x80000003 / -2147483645)')

        $subDetailEn = 'Check data\7952987A\crashes.log for the +0x offset and verify appdata0.rpf and data\ttdb\graphics\ttdb_graphics.ttpf (exact size 34411776 bytes).'
        $subDetailRu = 'Проверьте смещение +0x в data\7952987A\crashes.log и целостность appdata0.rpf и data\ttdb\graphics\ttdb_graphics.ttpf (ровно 34411776 байт).'

        if ($content -match '(?i)\+0x3e42541') {
            $subDetailEn = 'Offset +0x3e42541: Missing or corrupted data\ttdb\graphics\ttdb_graphics.ttpf (must be exactly 34411776 bytes). Re-copy your game dump.'
            $subDetailRu = 'Смещение +0x3e42541: Отсутствует или повреждён data\ttdb\graphics\ttdb_graphics.ttpf (должен быть ровно 34411776 байт). Перекопируйте дамп игры.'
        } elseif ($content -match '(?i)(\+0x2237178|\+0x2237320)') {
            $subDetailEn = 'Offset +0x2237178/+0x2237320: Missing or corrupted appdata0.rpf beside game_scarlett_master.exe.'
            $subDetailRu = 'Смещение +0x2237178/+0x2237320: Отсутствует или повреждён appdata0.rpf рядом с game_scarlett_master.exe.'
        } elseif ($content -match '(?i)\+0x2219650') {
            $subDetailEn = 'Offset +0x2219650: Series S does not support Native/DLAA upscaler mode. Set Upscaler Mode to Quality or Performance.'
            $subDetailRu = 'Смещение +0x2219650: Пресет Series S не поддерживает режим Native/DLAA. Выберите Quality или Performance.'
        } elseif ($content -match '(?i)(\+0x1ce6e13|\+0x29defb1)') {
            $subDetailEn = 'Offset +0x1ce6e13/+0x29defb1: Corrupted or truncated .rpf archive in your game folder. Re-copy your game files.'
            $subDetailRu = 'Смещение +0x1ce6e13/+0x29defb1: Повреждён или обрезан .rpf архив. Перекопируйте файлы игры.'
        } elseif ($content -match '(?i)(\+0x2215c35|\+0x23cf683)') {
            $subDetailEn = 'Offset +0x2215c35/+0x23cf683: 30-second hang watchdog during first-time shader/pipeline compile. Simply launch Play again (compiled shaders are kept).'
            $subDetailRu = 'Смещение +0x2215c35/+0x23cf683: Таймаут зависания 30 сек при компиляции шейдеров. Просто нажмите Play ещё раз (скомпилированные шейдеры сохранены).'
        }

        Write-Check 'FAIL' 'Crash 0x80000003 (-2147483645) [Game Assertion / Breakpoint]' ("EN: {0}`n       RU: {1}" -f $subDetailEn, $subDetailRu)
    }

    # 3. Stack Buffer Overrun / Out of VRAM / Wrong iGPU (-1073740791 / 0xC0000409)
    if ($content -match '(?i)(-1073740791|0xc0000409)') {
        $matchedAny = $true
        $script:DetectedIssues.Add('Stack Buffer Overrun / iGPU / VRAM (0xC0000409 / -1073740791)')
        if ($content -match '(?i)panicked at ') {
            Write-Check 'FAIL' 'Crash 0xC0000409 (-1073740791) [Internal Game runner Rust Panic]' (
                "EN: Internal Game runner Rust panic (not a VRAM/pagefile error). Update Game runner to the latest release and report logs if it persists.`n" +
                "       RU: Внутренняя паника Rust в раннере (не ошибка VRAM/файла подкачки). Обновите раннер до последней версии."
            )
        } else {
            Write-Check 'FAIL' 'Crash 0xC0000409 (-1073740791) [Stack Buffer Overrun / Wrong iGPU / Pagefile]' (
                "EN: Wrong integrated GPU selected, VRAM exhausted, or small pagefile. Set the game runner to 'High Performance' GPU in Windows Graphics Settings, use Series S preset, and set Windows pagefile to System Managed.`n" +
                "       RU: Выбрана встроенная видеокарта (iGPU), нехватка VRAM или малый файл подкачки. Назначьте программе запуска высокопроизводительный GPU в настройках графики Windows, выберите Series S и включите файл подкачки «По выбору системы»."
            )
        }
    }

    # 4. Access Violation (-1073741819 / 0xC0000005)
    if ($content -match '(?i)(-1073741819|0xc0000005)') {
        $matchedAny = $true
        $script:DetectedIssues.Add('Access Violation (0xC0000005 / -1073741819)')

        $reasonsEn = New-Object System.Collections.Generic.List[string]
        $reasonsRu = New-Object System.Collections.Generic.List[string]

        if ($content -match '(?i)(\+0x2215c35|\+0x23cf683)') {
            $reasonsEn.Add('30-Second Hang Watchdog (+0x2215c35/+0x23cf683): frame or shader/pipeline compile stalled >30s — click Play again (compiled shaders are already saved).')
            $reasonsRu.Add('Таймаут зависания 30 сек (+0x2215c35/+0x23cf683): компиляция шейдеров/кадра заняла >30с — просто запустите Play ещё раз.')
        }
        if ($content -match '(?i)(mfgunlocker|sl\.interposer|nvwgf2umx\.dll)') {
            $reasonsEn.Add('NVIDIA / Frame Generation / MFG-Unlocker fault: disable Built-in MFG-Unlocker in Settings -> Upscaling or turn off Frame Generation, and update your NVIDIA driver.')
            $reasonsRu.Add('Сбой NVIDIA / Frame Gen / MFG-Unlocker: отключите Built-in MFG-Unlocker в настройках Upscaling или Frame Generation и обновите драйвер NVIDIA.')
        }
        if ($content -match '(?i)amdxc64\.dll') {
            $reasonsEn.Add('AMD shader compiler crash (amdxc64.dll): This runner requires NVIDIA; use an AMD-compatible build on Radeon GPUs.')
            $reasonsRu.Add('Сбой компилятора шейдеров AMD (amdxc64.dll): Этот раннер поддерживает только NVIDIA; для AMD используйте совместимую сборку.')
        }
        if ($reasonsEn.Count -eq 0) {
            $reasonsEn.Add('General access violation: try disabling Built-in MFG-Unlocker in Settings -> Upscaling, ensure Windows pagefile is System Managed, and check for 30s hang watchdog or corrupt .rpf files.')
            $reasonsRu.Add('Нарушение доступа (0xC0000005): попробуйте отключить Built-in MFG-Unlocker в настройках Upscaling, включите файл подкачки «По выбору системы» и проверьте crashes.log.')
        }

        Write-Check 'FAIL' 'Crash 0xC0000005 (-1073741819) [Access Violation]' (
            "EN: $($reasonsEn -join ' ')`n" +
            "       RU: $($reasonsRu -join ' ')"
        )
    }

    # 5. Known GTA VI 1.0.2.1 offset +0x2279daa
    if ($content -match '(?i)\+0x2279daa') {
        $matchedAny = $true
        $script:DetectedIssues.Add('Known GTA VI 1.0.2.1 Offset (+0x2279daa)')
        Write-Check 'FAIL' 'Known Offset +0x2279daa [GTA VI 1.0.2.1]' (
            "EN: Known GTA VI 1.0.2.1 crash offset (+0x2279daa). Verify your 1.0.2.1 game dump integrity (appdata0.rpf & ttdb_graphics.ttpf = 34411776 bytes), test with LARP_NO_MODS=1 to rule out conflicting mods/overlays, and ensure shader cache is clean.`n" +
            "       RU: Известное смещение краша GTA VI 1.0.2.1 (+0x2279daa). Проверьте целостность дампа 1.0.2.1 (appdata0.rpf и ttdb_graphics.ttpf = 34411776 байт), проверьте запуск с LARP_NO_MODS=1 для исключения конфликта модов/оверлеев и очистите кэш шейдеров при повторении."
        )
    }

    # 6. Windows Pagefile Exhausted (os error 1455)
    if ($content -match '(?i)(os error 1455|paging file is too small|llvm error:\s*out of memory)') {
        $matchedAny = $true
        $script:DetectedIssues.Add('Windows Pagefile Exhausted (os error 1455)')
        Write-Check 'FAIL' 'Error os error 1455 [Pagefile / Commit Limit Exhausted]' (
            "EN: Windows virtual memory / pagefile ran out. Set Windows pagefile to 'System Managed' in Game runner PC Setup (with 20+ GB free on your system drive), close heavy background apps, and restart Windows.`n" +
            "       RU: Исчерпан файл подкачки / виртуальная память Windows (os error 1455). Установите файл подкачки «По выбору системы» в раннере PC Setup (нужно 20+ ГБ свободно на системном диске), закройте тяжёлые программы и перезагрузите ПК."
        )
    }

    # 7. Unhandled C++ Exception (0xE06D7363 / D3D12 XDXR Error)
    if ($content -match '(?i)(0xe06d7363|d3d12 xdxr error|0x887e0003)') {
        $matchedAny = $true
        $script:DetectedIssues.Add('Unhandled C++ / D3D12 Exception (0xE06D7363)')
        Write-Check 'FAIL' 'Crash 0xE06D7363 [Unhandled C++ / D3D12 Exception]' (
            "EN: Unhandled C++ or D3D12 Agility SDK exception. Verify Direct3D 12 Agility SDK in the runner settings, set the game runner to High Performance NVIDIA GPU, and disable overlays/MFG-Unlocker.`n" +
            "       RU: Необработанное исключение C++ / D3D12 (0xE06D7363). Проверьте Direct3D 12 Agility SDK в настройках программы запуска, выберите дискретный GPU NVIDIA для программы запуска и отключите оверлеи/MFG-Unlocker."
        )
    }

    # 8. Stall report (stalls.log from crates/larp-gpu/src/stall.rs)
    if ($content -match '(?i)stall:\s*no frame begun for\s+(\d+)\s*s') {
        $matchedAny = $true
        $stallSec = $Matches[1]
        $script:DetectedIssues.Add("GPU/Frame Stall (${stallSec}s)")
        Write-Check 'WARN' "Frame Stall Detected (${stallSec}s)" (
            "EN: Game runner stall watchdog recorded no new frame for ${stallSec}s (stalls.log). This may indicate slow shader/pipeline compilation or a lock deadlock before the 30s watchdog.`n" +
            "       RU: Обнаружен фриз/зависание кадра на ${stallSec}с (stalls.log). Обычно вызвано долгой компиляцией пайплайнов или ожиданием блокировки перед 30-секундным watchdog."
        )
    }

    if (-not $matchedAny) {
        Write-Check 'PASS' 'Log Scan' 'No known fatal crash signatures found in this log.'
    }
}

# ==============================================================================
# Main Execution
# ==============================================================================

if (!$VodkaDir) {
    if (!$LogFile -or !(Test-Path -LiteralPath $LogFile -PathType Leaf)) {throw 'Specify -RunnerDir or -LogFile.'}
    Invoke-LogAnalysis $LogFile
    exit 0
}
$resolvedVodkaDir=(Resolve-Path -LiteralPath $VodkaDir).ProviderPath
if ($RuntimeMode -ne 'vodka' -or !(Test-Path -LiteralPath "$resolvedVodkaDir\vodka.exe" -PathType Leaf)) {
    $repo=Split-Path -Parent $PSScriptRoot
    $node=Join-Path $repo 'node.exe'
    if (!(Test-Path -LiteralPath $node)) {$node=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source}
    if ($LogFile) {throw 'Use -LogFile separately for legacy crash logs.'}
    $gameArg=if ($GameDir) {$GameDir} else {'""'}
    & $node "$repo\server\port_resolver.js" diagnose $RuntimeMode $resolvedVodkaDir $gameArg $DataDir
    exit $LASTEXITCODE
}
& {
    . "$PSScriptRoot\port-resolver.ps1"
    [void](Resolve-TrackerPort $resolvedVodkaDir 'vodka')
}
Write-Host '=== GTA VI (1.0.2.1) Preflight Diagnostics & Crash Decoder ===' -ForegroundColor White

# 1. Launcher config detection
$launcherConfigPath = Find-LauncherConfig -HintVodkaDir $VodkaDir
$launcherConfig = $null
if ($null -ne $launcherConfigPath) {
    try {
        $launcherConfig = Get-Content -LiteralPath $launcherConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
        Write-Check 'PASS' 'launcher-config.json' "Found and parsed: $launcherConfigPath"
    } catch {
        Write-Check 'FAIL' 'launcher-config.json' "Found at '$launcherConfigPath' but failed to parse JSON: $($_.Exception.Message)"
    }
} else {
    Write-Check 'WARN' 'launcher-config.json' 'Not found in the selected runner folder.'
}

# 2. VODKA directory & vodka.exe
if (-not [string]::IsNullOrWhiteSpace($resolvedVodkaDir) -and (Test-Path -LiteralPath $resolvedVodkaDir -PathType Container)) {
    $vodkaExePath = Join-Path $resolvedVodkaDir 'vodka.exe'
    if (Test-Path -LiteralPath $vodkaExePath -PathType Leaf) {
        Write-Check 'PASS' 'vodka.exe' "Found: $vodkaExePath"
    } else {
        Write-Check 'FAIL' 'vodka.exe' "Missing in '$resolvedVodkaDir'. Extract the complete runner archive."
    }
} else {
    Write-Check 'WARN' 'Game runner Directory' 'Could not locate Game runner directory. Pass -RunnerDir "C:\Path\To\Game runner".'
}

# 3. Game directory, game_scarlett_master.exe, appdata0.rpf, ttdb_graphics.ttpf
$gameDirInfo = Resolve-AutoGameDir -ExplicitGameDir $GameDir -ResolvedVodkaDir $resolvedVodkaDir -ConfigObj $launcherConfig
$resolvedGameDir = $gameDirInfo.Path
if (-not [string]::IsNullOrWhiteSpace($resolvedGameDir) -and (Test-Path -LiteralPath $resolvedGameDir -PathType Container)) {
    Write-Check 'PASS' 'Game Directory' "Resolved via $($gameDirInfo.Source): $resolvedGameDir"

    $gameExe = Join-Path $resolvedGameDir 'game_scarlett_master.exe'
    if (Test-Path -LiteralPath $gameExe -PathType Leaf) {
        Write-Check 'PASS' 'game_scarlett_master.exe' "Found: $gameExe"
    } else {
        Write-Check 'FAIL' 'game_scarlett_master.exe' "Missing in '$resolvedGameDir'."
    }

    $appdataRpf = Join-Path $resolvedGameDir 'appdata0.rpf'
    if (Test-Path -LiteralPath $appdataRpf -PathType Leaf) {
        $sizeMb = [Math]::Round(((Get-Item -LiteralPath $appdataRpf).Length / 1MB), 2)
        Write-Check 'PASS' 'appdata0.rpf' "Found ($sizeMb MB)."
    } else {
        Write-Check 'FAIL' 'appdata0.rpf' "Missing next to game_scarlett_master.exe! Causes 0x80000003 (+0x2237178/+0x2237320) crash."
    }

    $ttdbPath = Join-Path $resolvedGameDir 'data\ttdb\graphics\ttdb_graphics.ttpf'
    if (Test-Path -LiteralPath $ttdbPath -PathType Leaf) {
        $actualSize = (Get-Item -LiteralPath $ttdbPath).Length
        if ($actualSize -eq $script:ExpectedTtdbSize) {
            Write-Check 'PASS' 'ttdb_graphics.ttpf' "Exact byte size verified ($actualSize bytes == $script:ExpectedTtdbSize bytes)."
        } else {
            Write-Check 'FAIL' 'ttdb_graphics.ttpf' (
                "SIZE MISMATCH! Actual: $actualSize bytes, Expected: $script:ExpectedTtdbSize bytes. " +
                "EN: Corrupted/wrong-version ttdb_graphics.ttpf causes 0x80000003 (+0x3e42541) assertion crash. Re-copy from a valid 1.0.2.1 dump. " +
                "RU: Неверный размер ttdb_graphics.ttpf ($actualSize вместо $script:ExpectedTtdbSize байт) вызывает краш 0x80000003 (+0x3e42541)."
            )
        }
    } else {
        Write-Check 'FAIL' 'ttdb_graphics.ttpf' "Missing '$ttdbPath' (expected exact size $script:ExpectedTtdbSize bytes). Causes 0x80000003 (+0x3e42541) crash."
    }
} else {
    Write-Check 'WARN' 'Game Directory' 'Could not locate GTA VI game directory (checked -GameDir, LARP_GAME_DIR, launcher-config.json, game-dir.txt).'
}

# 4. VODKA Save/Data Directory (7952987A) & settings.ini
$dataDirInfo = Resolve-AutoDataDir -ExplicitDataDir $DataDir -ResolvedVodkaDir $resolvedVodkaDir -ConfigObj $launcherConfig
$resolvedDataDir = $dataDirInfo.Path
if (-not [string]::IsNullOrWhiteSpace($resolvedDataDir)) {
    $titleDataDir = Join-Path $resolvedDataDir $script:TitleId
    if (Test-Path -LiteralPath $titleDataDir -PathType Container) {
        Write-Check 'PASS' 'Game runner Save/Title Dir' "Found ($($dataDirInfo.Source)): $titleDataDir"
    } else {
        Write-Check 'WARN' 'Game runner Save/Title Dir' "Directory '$titleDataDir' does not exist yet (created on first Game runner launch)."
    }

    $settingsIni = Join-Path $titleDataDir 'settings.ini'
    if (Test-Path -LiteralPath $settingsIni -PathType Leaf) {
        Write-Check 'PASS' 'settings.ini' "Found: $settingsIni"
    } else {
        Write-Check 'WARN' 'settings.ini' "Not found at '$settingsIni'."
    }
} else {
    Write-Check 'WARN' 'Game runner Data Dir' 'Could not resolve Game runner data directory.'
}

# 5. Mods folder & LARP_NO_MODS check
if (-not [string]::IsNullOrWhiteSpace($env:LARP_NO_MODS) -and $env:LARP_NO_MODS.Trim() -eq '1') {
    Write-Check 'WARN' 'LARP_NO_MODS' 'LARP_NO_MODS=1 is set! Game runner will NOT load any .dll or .asi mods (unset it to enable LootGoblinMod).'
} else {
    Write-Check 'PASS' 'LARP_NO_MODS' 'Not set (Game runner mod loading is enabled).'
}

if (-not [string]::IsNullOrWhiteSpace($resolvedVodkaDir)) {
    $modsDir = Join-Path $resolvedVodkaDir 'mods'
    if (Test-Path -LiteralPath $modsDir -PathType Container) {
        $modFiles = @(Get-ChildItem -LiteralPath $modsDir -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -in '.dll', '.asi' })
        $hasViceHook = $modFiles | Where-Object { $_.Name -ieq 'vicehook.dll' }
        $vhNote = if ($hasViceHook) { ' (vicehook.dll present: .asi files left to ViceHook)' } else { '' }
        Write-Check 'PASS' 'Game runner mods\ folder' ("Found {0} .dll/.asi file(s) in '{1}'{2}." -f $modFiles.Count, $modsDir, $vhNote)
    } else {
        Write-Check 'WARN' 'Game runner mods\ folder' "Folder '$modsDir' does not exist yet. Run scripts\deploy.ps1 to create and populate it."
    }
}

# 6. Collect and Parse Logs
$logCandidates = New-Object System.Collections.Generic.List[string]
$seenLogs = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)

$addLog = {
    param([string]$p)
    if (-not [string]::IsNullOrWhiteSpace($p) -and (Test-Path -LiteralPath $p -PathType Leaf)) {
        $full = (Resolve-Path -LiteralPath $p).Path
        if ($seenLogs.Add($full)) {
            $logCandidates.Add($full)
        }
    }
}

if (-not [string]::IsNullOrWhiteSpace($LogFile)) {
    if (Test-Path -LiteralPath $LogFile -PathType Leaf) {
        & $addLog $LogFile
    } else {
        Write-Check 'FAIL' 'LogFile' "Specified -LogFile not found: $LogFile"
    }
}

if (-not [string]::IsNullOrWhiteSpace($resolvedDataDir)) {
    & $addLog (Join-Path $resolvedDataDir "$script:TitleId\crashes.log")
    & $addLog (Join-Path $resolvedDataDir 'stalls.log')
    & $addLog (Join-Path $resolvedDataDir 'play.log')
}
if (-not [string]::IsNullOrWhiteSpace($resolvedVodkaDir)) {
    & $addLog (Join-Path $resolvedVodkaDir 'logs\launcher.log')
    & $addLog (Join-Path $resolvedVodkaDir 'play.log')
}
if ($null -ne $launcherConfigPath) {
    $cfgBase = Split-Path -Path $launcherConfigPath -Parent
    & $addLog (Join-Path $cfgBase 'logs\launcher.log')
}
if (-not [string]::IsNullOrWhiteSpace($resolvedGameDir)) {
    & $addLog (Join-Path $resolvedGameDir 'play.log')
}

if ($logCandidates.Count -eq 0) {
    Write-Host ''
    Write-Check 'INFO' 'Logs' 'No crashes.log, stalls.log, launcher.log, or play.log files found to analyze.'
} else {
    foreach ($logPath in $logCandidates) {
        Invoke-LogAnalysis -Path $logPath
    }
}

# Summary
Write-Host ''
Write-Host '=== Diagnostic Summary ===' -ForegroundColor White
Write-Host ("PASS: {0} | WARN: {1} | FAIL: {2}" -f $script:PassCount, $script:WarnCount, $script:FailCount) -ForegroundColor Cyan
if ($script:DetectedIssues.Count -gt 0) {
    Write-Host 'Detected Crash/Stall Signatures:' -ForegroundColor Yellow
    foreach ($issue in ($script:DetectedIssues | Select-Object -Unique)) {
        Write-Host ("  - {0}" -f $issue) -ForegroundColor Yellow
    }
}

if ($script:FailCount -gt 0) {
    exit 1
}
exit 0
