<#
.SYNOPSIS
    Deploys LootGoblinMod C++ (.asi) and VISE Luau (.luau) components into a VODKA installation.
.DESCRIPTION
    Auto-detects the VODKA installation directory (via -VodkaDir, launcher-config.json,
    LARP_MODS_DIR, or common paths), respects VODKA's mods.rs loading rules (including
    ViceHook coexistence and LARP_NO_MODS), and installs:
      - Compiled C++ .asi plugin(s) into <VodkaDir>\mods\ (or $env:LARP_MODS_DIR)
      - VISE Luau script (plugin\vise\auto_tracker.luau) into <VodkaDir>\scripts\
.PARAMETER VodkaDir
    Path to the VODKA installation directory (folder containing vodka.exe).
.PARAMETER Mode
    Deployment mode: all, asi, vise, or vicehook. Default: all.
.PARAMETER PluginDir
    Path to the LootGoblinMod plugin source/build directory. Default: <RepoRoot>\plugin.
.PARAMETER DryRun
    Preview all actions without creating directories or copying files.
.PARAMETER Force
    Overwrite existing files even if timestamps/sizes match.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$VodkaDir,

    [Parameter(Mandatory = $false)]
    [ValidateSet('all', 'asi', 'vise', 'vicehook')]
    [string]$Mode = 'all',

    [Parameter(Mandatory = $false)]
    [string]$PluginDir,

    [Parameter(Mandatory = $false)]
    [switch]$DryRun,

    [Parameter(Mandatory = $false)]
    [switch]$Force
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Write-Status {
    param(
        [ValidateSet('INFO', 'OK', 'WARN', 'ERROR', 'DRY-RUN')]
        [string]$Level,
        [string]$Message
    )
    $color = switch ($Level) {
        'INFO'    { 'Cyan' }
        'OK'      { 'Green' }
        'WARN'    { 'Yellow' }
        'ERROR'   { 'Red' }
        'DRY-RUN' { 'Magenta' }
    }
    Write-Host ("[{0}] {1}" -f $Level, $Message) -ForegroundColor $color
}

function Get-VodkaLauncherConfigPaths {
    param([string]$HintDir)
    $candidates = New-Object System.Collections.Generic.List[string]
    if (-not [string]::IsNullOrWhiteSpace($HintDir)) {
        $candidates.Add((Join-Path $HintDir 'launcher-config.json'))
    }
    if (-not [string]::IsNullOrWhiteSpace($env:APPDATA)) {
        $candidates.Add((Join-Path $env:APPDATA 'app.skuza.vodka\launcher-config.json'))
    }
    $candidates.Add('F:\UserData\larp-launcher\launcher-config.json')
    return $candidates
}

function Resolve-VodkaDirectory {
    param([string]$ExplicitDir)

    if (-not [string]::IsNullOrWhiteSpace($ExplicitDir)) {
        if (-not (Test-Path -LiteralPath $ExplicitDir -PathType Container)) {
            throw "Specified -VodkaDir does not exist: $ExplicitDir"
        }
        return (Resolve-Path -LiteralPath $ExplicitDir).Path
    }

    # 1. Check launcher-config.json (paths.larpExe -> parent dir)
    foreach ($cfgPath in (Get-VodkaLauncherConfigPaths)) {
        if (Test-Path -LiteralPath $cfgPath -PathType Leaf) {
            try {
                $cfg = Get-Content -LiteralPath $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
                if ($null -ne $cfg.paths -and -not [string]::IsNullOrWhiteSpace($cfg.paths.larpExe)) {
                    $exeParent = Split-Path -Path $cfg.paths.larpExe -Parent
                    if (-not [string]::IsNullOrWhiteSpace($exeParent) -and (Test-Path -LiteralPath $exeParent -PathType Container)) {
                        Write-Status 'INFO' "Detected VODKA directory from launcher-config.json ($cfgPath): $exeParent"
                        return (Resolve-Path -LiteralPath $exeParent).Path
                    }
                }
            } catch {
                Write-Status 'WARN' "Could not parse ${cfgPath}: $($_.Exception.Message)"
            }
        }
    }

    # 2. Check LARP_MODS_DIR parent directory
    if (-not [string]::IsNullOrWhiteSpace($env:LARP_MODS_DIR)) {
        $modsParent = Split-Path -Path $env:LARP_MODS_DIR -Parent
        if (-not [string]::IsNullOrWhiteSpace($modsParent) -and (Test-Path -LiteralPath (Join-Path $modsParent 'vodka.exe') -PathType Leaf)) {
            Write-Status 'INFO' "Detected VODKA directory from LARP_MODS_DIR parent: $modsParent"
            return (Resolve-Path -LiteralPath $modsParent).Path
        }
    }

    # 3. Search common installation paths
    $commonPaths = @(
        'C:\VODKA', 'D:\VODKA', 'E:\VODKA', 'F:\VODKA', 'G:\VODKA', 'H:\VODKA',
        'C:\Games\VODKA', 'D:\Games\VODKA', 'E:\Games\VODKA', 'F:\Games\VODKA',
        'C:\Games\GTA6\VODKA', 'D:\Games\GTA6\VODKA', 'F:\Games\GTA6\VODKA'
    )
    if (-not [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
        $commonPaths += (Join-Path $env:LOCALAPPDATA 'VODKA')
    }
    if (-not [string]::IsNullOrWhiteSpace($env:USERPROFILE)) {
        $commonPaths += (Join-Path $env:USERPROFILE 'Desktop\VODKA')
        $commonPaths += (Join-Path $env:USERPROFILE 'Downloads\VODKA')
    }

    foreach ($dir in $commonPaths) {
        if ((Test-Path -LiteralPath (Join-Path $dir 'vodka.exe') -PathType Leaf) -or
            (Test-Path -LiteralPath (Join-Path $dir 'vodka-launcher.exe') -PathType Leaf)) {
            Write-Status 'INFO' "Auto-detected VODKA directory: $dir"
            return (Resolve-Path -LiteralPath $dir).Path
        }
    }

    return $null
}

function Find-CompiledAsiFiles {
    param([string]$BasePluginDir)
    $results = New-Object System.Collections.Generic.List[string]
    if (-not (Test-Path -LiteralPath $BasePluginDir -PathType Container)) {
        return $results
    }

    $searchDirs = @(
        (Join-Path $BasePluginDir 'build\Release'),
        (Join-Path $BasePluginDir 'build\RelWithDebInfo'),
        (Join-Path $BasePluginDir 'build'),
        (Join-Path $BasePluginDir 'out'),
        (Join-Path $BasePluginDir 'bin'),
        $BasePluginDir
    )

    $seen = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
    foreach ($dir in $searchDirs) {
        if (Test-Path -LiteralPath $dir -PathType Container) {
            $files = @(Get-ChildItem -LiteralPath $dir -Filter '*.asi' -File -ErrorAction SilentlyContinue)
            foreach ($f in $files) {
                if ($seen.Add($f.Name)) {
                    $results.Add($f.FullName)
                }
            }
        }
    }
    return $results
}

function Copy-ModArtifact {
    param(
        [string]$SourcePath,
        [string]$DestinationDir,
        [switch]$IsDryRun,
        [switch]$ForceCopy
    )
    $fileName = Split-Path -Path $SourcePath -Leaf
    $destPath = Join-Path $DestinationDir $fileName

    if ($IsDryRun) {
        if (-not (Test-Path -LiteralPath $DestinationDir -PathType Container)) {
            Write-Status 'DRY-RUN' "Would create directory: $DestinationDir"
        }
        Write-Status 'DRY-RUN' "Would copy: $SourcePath -> $destPath"
        return $true
    }

    if (-not (Test-Path -LiteralPath $DestinationDir -PathType Container)) {
        New-Item -Path $DestinationDir -ItemType Directory -Force | Out-Null
        Write-Status 'INFO' "Created directory: $DestinationDir"
    }

    if ((Test-Path -LiteralPath $destPath -PathType Leaf) -and -not $ForceCopy) {
        $srcItem = Get-Item -LiteralPath $SourcePath
        $dstItem = Get-Item -LiteralPath $destPath
        if ($srcItem.Length -eq $dstItem.Length -and $srcItem.LastWriteTimeUtc -eq $dstItem.LastWriteTimeUtc) {
            Write-Status 'OK' "Already up-to-date: $destPath"
            return $true
        }
    }

    Copy-Item -LiteralPath $SourcePath -Destination $destPath -Force
    Write-Status 'OK' "Deployed: $SourcePath -> $destPath"
    return $true
}

# ==============================================================================
# Main Execution
# ==============================================================================

Write-Host '=== LootGoblinMod VODKA Deployer ===' -ForegroundColor White
if ($DryRun) {
    Write-Status 'DRY-RUN' 'Dry-run mode enabled: no files or directories will be modified.'
}

# Resolve plugin directory
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
if ([string]::IsNullOrWhiteSpace($PluginDir)) {
    $PluginDir = Join-Path $repoRoot 'plugin'
}

# Check LARP_NO_MODS environment variable (from vendor/vodka/apps/larp/src/mods.rs)
if (-not [string]::IsNullOrWhiteSpace($env:LARP_NO_MODS) -and $env:LARP_NO_MODS.Trim() -eq '1') {
    Write-Status 'WARN' 'LARP_NO_MODS=1 is set in the environment! VODKA will skip loading all .dll and .asi mods.'
    Write-Status 'WARN' 'ВНИМАНИЕ: Переменная среды LARP_NO_MODS=1 активна! VODKA не будет загружать .dll/.asi моды. Удалите её (Remove-Item Env:LARP_NO_MODS).'
}

# Resolve VODKA installation directory
$resolvedVodkaDir = Resolve-VodkaDirectory -ExplicitDir $VodkaDir
if ([string]::IsNullOrWhiteSpace($resolvedVodkaDir)) {
    Write-Status 'ERROR' 'Could not auto-detect VODKA installation directory.'
    Write-Status 'ERROR' 'Specify it explicitly with: .\scripts\deploy.ps1 -VodkaDir "C:\Path\To\VODKA"'
    exit 1
}

Write-Status 'INFO' "VODKA Directory : $resolvedVodkaDir"
Write-Status 'INFO' "Deploy Mode     : $Mode"
Write-Status 'INFO' "Plugin Source   : $PluginDir"

# Verify vodka.exe presence
$vodkaExe = Join-Path $resolvedVodkaDir 'vodka.exe'
if (-not (Test-Path -LiteralPath $vodkaExe -PathType Leaf)) {
    Write-Status 'WARN' "vodka.exe was not found in '$resolvedVodkaDir'. Ensure you pointed to the folder beside vodka.exe."
}

$deployAsi  = ($Mode -eq 'all' -or $Mode -eq 'asi' -or $Mode -eq 'vicehook')
$deployVise = ($Mode -eq 'all' -or $Mode -eq 'vise')
$deployedCount = 0
$warningCount  = 0

# --- 1. C++ .asi Deployment (VODKA mods\ or LARP_MODS_DIR) ---
if ($deployAsi) {
    $targetModsDir = Join-Path $resolvedVodkaDir 'mods'
    $usingEnvModsDir = $false

    if (-not [string]::IsNullOrWhiteSpace($env:LARP_MODS_DIR)) {
        $targetModsDir = $env:LARP_MODS_DIR.Trim()
        $usingEnvModsDir = $true
        Write-Status 'INFO' "Using LARP_MODS_DIR from environment (searched before <VodkaDir>\mods\ by VODKA): $targetModsDir"
    } else {
        Write-Status 'INFO' "Target ASI mods folder: $targetModsDir"
    }

    # Check ViceHook coexistence (vendor/vodka/apps/larp/src/mods.rs: ASI_HOSTS = ["vicehook.dll"])
    $viceHookPath = Join-Path $targetModsDir 'vicehook.dll'
    $hasViceHook = Test-Path -LiteralPath $viceHookPath -PathType Leaf
    if ($hasViceHook) {
        Write-Status 'INFO' 'Detected vicehook.dll in target mods folder: VODKA will load vicehook.dll and leave .asi files beside it to ViceHook (LeftToHost) to prevent double-loading.'
    } elseif ($Mode -eq 'vicehook') {
        Write-Status 'WARN' "Mode 'vicehook' selected, but vicehook.dll was not found in '$targetModsDir'. Place vicehook.dll in the same folder; otherwise VODKA will load .asi directly."
        $warningCount++
    }

    $asiFiles = @(Find-CompiledAsiFiles -BasePluginDir $PluginDir)
    if ($asiFiles.Count -eq 0) {
        Write-Status 'WARN' "No compiled .asi plugin found under '$PluginDir'. Build the C++ plugin first before deploying ASI."
        $warningCount++
    } else {
        foreach ($asi in $asiFiles) {
            $ok = Copy-ModArtifact -SourcePath $asi -DestinationDir $targetModsDir -IsDryRun:$DryRun -ForceCopy:$Force
            if ($ok) { $deployedCount++ }
        }
    }

    if ($usingEnvModsDir) {
        $localModsDir = Join-Path $resolvedVodkaDir 'mods'
        foreach ($asi in $asiFiles) {
            $dupName = Split-Path -Path $asi -Leaf
            if (Test-Path -LiteralPath (Join-Path $localModsDir $dupName) -PathType Leaf) {
                Write-Status 'WARN' "Duplicate '$dupName' exists in '$localModsDir'. VODKA skips duplicate filenames already seen in LARP_MODS_DIR."
                $warningCount++
            }
        }
    }
}

# --- 2. VISE Luau Script Deployment (<VodkaDir>\scripts\auto_tracker.luau) ---
if ($deployVise) {
    $luauSource = Join-Path $PluginDir 'vise\auto_tracker.luau'
    $viseScriptsDir = Join-Path $resolvedVodkaDir 'scripts'

    $hasViseCore = (Test-Path -LiteralPath (Join-Path $resolvedVodkaDir 'vise_core.dll') -PathType Leaf) -or
                   (Test-Path -LiteralPath (Join-Path $resolvedVodkaDir 'xinput1_4.dll') -PathType Leaf) -or
                   (Test-Path -LiteralPath (Join-Path $resolvedVodkaDir 'vise.ini') -PathType Leaf)
    if (-not $hasViseCore) {
        Write-Status 'WARN' "VISE runtime (vise_core.dll / xinput1_4.dll / vise.ini) not detected in '$resolvedVodkaDir'. Install VISE next to vodka.exe for auto_tracker.luau to hot-reload."
        $warningCount++
    } else {
        Write-Status 'INFO' "Detected VISE installation beside vodka.exe. Target Luau scripts folder: $viseScriptsDir"
    }

    if (-not (Test-Path -LiteralPath $luauSource -PathType Leaf)) {
        Write-Status 'WARN' "VISE Luau script not found at '$luauSource'."
        $warningCount++
    } else {
        $ok = Copy-ModArtifact -SourcePath $luauSource -DestinationDir $viseScriptsDir -IsDryRun:$DryRun -ForceCopy:$Force
        if ($ok) { $deployedCount++ }
    }
}

Write-Host ''
if ($DryRun) {
    Write-Status 'DRY-RUN' ("Completed dry-run. Planned artifact actions: {0}, Warnings: {1}" -f $deployedCount, $warningCount)
} else {
    Write-Status 'OK' ("Deployment complete. Artifacts processed: {0}, Warnings: {1}" -f $deployedCount, $warningCount)
}

exit 0
