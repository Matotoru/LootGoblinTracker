param(
    [string]$OutputZip = "",
    [bool]$IncludeNode = $true
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $OutputZip) {
    $OutputZip = Join-Path $root "dist\LootGoblinTracker-Portable.zip"
} elseif (-not [System.IO.Path]::IsPathRooted($OutputZip)) {
    $OutputZip = Join-Path $root $OutputZip
}

$distDir = Split-Path -Parent $OutputZip
$stageDir = Join-Path $distDir "LootGoblinTracker-Portable"

function Copy-ItemExact {
    param([string]$RelPath)
    $src = Join-Path $root $RelPath
    if (-not (Test-Path -LiteralPath $src)) {
        throw "Missing required file: $src"
    }
    $dst = Join-Path $stageDir $RelPath
    $dstParent = Split-Path -Parent $dst
    if (-not (Test-Path -LiteralPath $dstParent)) {
        New-Item -ItemType Directory -Force -Path $dstParent | Out-Null
    }
    Copy-Item -LiteralPath $src -Destination $dst -Force
}

function Copy-DirRecursive {
    param(
        [string]$RelPath,
        [string[]]$ExcludeNames = @('.git', '.github', 'test', 'tests', '__pycache__')
    )
    $srcBase = Join-Path $root $RelPath
    if (-not (Test-Path -LiteralPath $srcBase)) {
        throw "Missing required directory: $srcBase"
    }
    Get-ChildItem -LiteralPath $srcBase -Recurse -File | ForEach-Object {
        $relFromBase = $_.FullName.Substring($srcBase.Length).TrimStart('\', '/')
        $parts = $relFromBase -split '[\\/]'
        $skip = $false
        foreach ($p in $parts) {
            if ($ExcludeNames -contains $p) { $skip = $true; break }
        }
        if ($skip) { return }
        $dst = Join-Path (Join-Path $stageDir $RelPath) $relFromBase
        $dstParent = Split-Path -Parent $dst
        if (-not (Test-Path -LiteralPath $dstParent)) {
            New-Item -ItemType Directory -Force -Path $dstParent | Out-Null
        }
        Copy-Item -LiteralPath $_.FullName -Destination $dst -Force
    }
}

Write-Host "Staging clean portable release in $stageDir ..."
if (Test-Path -LiteralPath $stageDir) {
    Remove-Item -LiteralPath $stageDir -Recurse -Force
}
if (Test-Path -LiteralPath $OutputZip) {
    Remove-Item -LiteralPath $OutputZip -Force
}
New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

# 1. Root launcher + bat + optional bundled node.exe
Copy-ItemExact "LootGoblinTracker.exe"
Copy-ItemExact "Start-Tracker.bat"

if ($IncludeNode) {
    $nodeCmd = Get-Command node -ErrorAction Stop
    $nodeSrc = $nodeCmd.Source
    if (-not (Test-Path -LiteralPath $nodeSrc)) {
        throw "Could not locate node.exe at $nodeSrc"
    }
    Copy-Item -LiteralPath $nodeSrc -Destination (Join-Path $stageDir "node.exe") -Force
    Write-Host ("Bundled node.exe: {0:N1} MB" -f ((Get-Item -LiteralPath $nodeSrc).Length / 1MB))
}

# Generate clean Russian user guide
$readmeText = @"
LootGoblin Tracker (VODKA & LARPCity) — Инструкция по запуску
=============================================================

Node.js устанавливать НЕ нужно (он уже встроен в архив).

1. Распакуйте ВСЮ папку из архива куда угодно (например, на рабочий стол или D:\Games\LootGoblinTracker).
   Не запускайте .exe прямо изнутри ZIP!
2. Запустите LootGoblinTracker.exe.
   - Автоматически откроется карта в браузере (http://127.0.0.1:8080/), а иконка фиолетового гоблина появится в трее и на панели задач.
3. В окне карты нажмите кнопку "⚙ Setup" (справа сверху):
   - Выберите ваш рантайм: VODKA (mods\) или LARPCity (Larp\bin\).
   - Через "Browse…" укажите папку с VODKA (где лежит vodka.exe) или папку Larp / Larp\bin (где лежит larp.exe).
   - Напротив Saves укажите папку сейвов (data\7952987A или %LOCALAPPDATA%\larp\data\7952987A).
   - Нажмите "Save Paths" -> "Install Plugin to VODKA / LARPCity".
4. Запустите игру через VODKA или LARPCity (series-x.cmd / series-s.cmd).
   - После входа в мир позиция игрока, найденные коллектиблсы, карточки, уникальное оружие,
     логова с KEY VALUABLES, машины и рандомные ивенты начнут синхронизироваться автоматически.

По желанию:
- В "⚙ Setup" кнопка "↻ Update Map Data" обновляет точки карты напрямую с GitHub.
- Если что-то не работает, там же нажмите "Run Diagnostics" и скиньте текст отчёта.
- В браузере Chrome расширение из папки extension-mv3\ можно загрузить как оверлей поверх карты.
"@
[System.IO.File]::WriteAllText((Join-Path $stageDir "README-Инструкция.txt"), $readmeText, [System.Text.UTF8Encoding]::new($true))

# 2. Frontend, MV3 extension, scripts
Copy-DirRecursive "dashboard"
Copy-DirRecursive "extension-mv3"
Copy-ItemExact "scripts\diagnose.ps1"
Copy-ItemExact "scripts\deploy.ps1"

# 3. Server (excluding personal configs and test directory)
Copy-DirRecursive "server" -ExcludeNames @('test', 'config.json', 'calibration.json', 'update_state.json', '.git')
foreach ($personal in @('server\config.json', 'server\calibration.json', 'server\update_state.json')) {
    $p = Join-Path $stageDir $personal
    if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force }
}

# 4. Plugin runtime artifacts
Copy-ItemExact "plugin\build\auto_tracker.asi"
Copy-ItemExact "plugin\cpp\pickup_natives.ini"
Copy-ItemExact "plugin\cpp\pickup_natives.json"
Copy-ItemExact "plugin\vise\auto_tracker.luau"
Copy-ItemExact "plugin\tools\parse_vicetrace.py"

# 5. Bundled ScriptHook VI v0.4.0 runtime (VODKA mods-folder + LARPCity runner proxy) + full native table
Copy-ItemExact "runtime\scripthook-vi\mods-folder\mods\ScriptHookVI.dll"
Copy-ItemExact "runtime\scripthook-vi\mods-folder\mods\shvi\shvi_crash.exe"
Copy-ItemExact "runtime\scripthook-vi\mods-folder\extras\native_table_full.json"
Copy-ItemExact "runtime\scripthook-vi\runner\runner\xinput1_4.dll"

# 6. Minimal vendor runtime datasets (zero .git or source repos)
$vendorFiles = @(
    "vendor\save-garage\ui\map\minimap.bin.gz",
    "vendor\save-garage\ui\map\world.bin.gz",
    "vendor\save-garage\ui\map\land.webp",
    "vendor\save-garage\ui\map\leonida.json",
    "vendor\save-garage\ui\map\places.json",
    "vendor\save-garage\ui\map\places-vehicles.json",
    "vendor\save-garage\ui\map3d\paint.js",
    "vendor\save-garage\ui\map3d\data.js",
    "vendor\gta6-weapons-data\locations.json",
    "vendor\gta6-weapons-data\unique_weapons.json",
    "vendor\gta6-weapons-data\extra_pois.json",
    "vendor\gta6-weapons-data\weaponkit_map.json",
    "vendor\gta6-weapons-data\card_map.json",
    "vendor\gta6-weapons-data\extra_collectibles.json",
    "vendor\gta6-weapons-data\source_choices.json",
    "vendor\gta6-leonida-map-data\data\gta-6-markers.json",
    "vendor\gta6-leonida-map-data\data\completion-100-thresholds.json",
    "vendor\gta6-hash-database\data\save\collectibles.tsv",
    "vendor\gta6-hash-database\data\save\vehicle_compendium.tsv",
    "vendor\gta6-hash-database\data\save\gang_operations.tsv",
    "vendor\gta6-hash-database\data\save\robbery_locations.tsv",
    "vendor\gta6-hash-database\data\save\missions_and_tasks.tsv",
    "vendor\gta6-hash-database\data\save\items.tsv",
    "vendor\gta6-hash-database\data\game\vehicles.tsv",
    "vendor\gta6-native-db\names\vehicles.tsv"
)
foreach ($vf in $vendorFiles) {
    Copy-ItemExact $vf
}

$uncompressedBytes = (Get-ChildItem -LiteralPath $stageDir -Recurse -File | Measure-Object Length -Sum).Sum
Write-Host ("Compressing {0:N1} MB -> {1} ..." -f ($uncompressedBytes / 1MB), $OutputZip)
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($stageDir, $OutputZip, [System.IO.Compression.CompressionLevel]::Optimal, $true)
$zipBytes = (Get-Item -LiteralPath $OutputZip).Length
Write-Host ("Built Release ZIP: {0} ({1:N1} MB zipped, {2:N1} MB unpacked)" -f $OutputZip, ($zipBytes / 1MB), ($uncompressedBytes / 1MB))
