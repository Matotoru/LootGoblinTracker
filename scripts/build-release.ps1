param(
    [string]$OutputZip = "",
    [bool]$IncludeNode = $true,
    [string]$BinaryRoot = ""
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
    if ($BinaryRoot -and $RelPath -in @('LootGoblinTracker.exe','plugin\build\auto_tracker.asi')) {
        $src = Join-Path $BinaryRoot $RelPath
    }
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
            if ($ExcludeNames -contains $p -or $p -match '\.before-update(\.tmp)?$' -or $p -match '^(manual|live-action)-progress\.json') { $skip = $true; break }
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
Copy-ItemExact "Uninstall-Tracker.bat"
Copy-ItemExact "scripts\uninstall.ps1"

if ($IncludeNode) {
    $nodeCmd = Get-Command node -ErrorAction Stop
    $nodeSrc = $nodeCmd.Source
    if (-not (Test-Path -LiteralPath $nodeSrc)) {
        throw "Could not locate node.exe at $nodeSrc"
    }
    Copy-Item -LiteralPath $nodeSrc -Destination (Join-Path $stageDir "node.exe") -Force
    Write-Host ("Bundled node.exe: {0:N1} MB" -f ((Get-Item -LiteralPath $nodeSrc).Length / 1MB))
}

# Keep the offline guide and download links in sync with the running server.
$versionMatch = [regex]::Match((Get-Content (Join-Path $root 'server\index.js') -Raw), "const APP_VERSION = '([^']+)'")
if (!$versionMatch.Success) { throw 'Cannot determine server version' }
$releaseVersion = $versionMatch.Groups[1].Value
foreach ($guide in @('README.md','README.ru.md')) {
    $content = Get-Content (Join-Path $root $guide) -Raw
    foreach ($asset in @('Full-LootGoblinTracker-Portable.zip','Lite-LootGoblinTracker.zip')) {
        if (!$content.Contains("/download/v$releaseVersion/$asset")) {
            throw "Missing $releaseVersion download link for $asset in $guide"
        }
    }
}

# Generate clean Russian user guide
$readmeText = @"
LootGoblin Tracker v$releaseVersion (VODKA, LARPCity & VIctory / Suspect) — Инструкция по запуску
============================================================================================

Node.js и Python входят в архив.
Based on Save Garage by NotHGM (https://github.com/NotHGM/save-garage)
Это независимая версия с изменениями LootGoblin Tracker. Лицензия и условия находятся в vendor\save-garage.

1. Распакуйте ВСЮ папку из архива куда угодно (например, на рабочий стол или D:\Games\LootGoblinTracker).
   Не запускайте .exe прямо изнутри ZIP!
2. Запустите LootGoblinTracker.exe.
   Карта откроется в отдельном окне или вкладке. Значок трекера появится в трее Windows.
   Переключатель EN / RU / IT меняет язык приложения. Итальянский перевод частичный. Оверлей и трей поддерживают русский и английский.
3. Откройте Настройка (Setup). Выберите VODKA, LARPCity или VIctory / Suspect.
   На шаге «Папки» укажите папку игры (с vodka.exe, Larp\bin или victory.exe/mods\) и папку сюжетных сохранений:
   data\7952987A (VODKA), %LOCALAPPDATA%\larp\data\7952987A (LARPCity) или %LOCALAPPDATA%\victory\data\7952987A (VIctory / Suspect).
   Нажмите «Сохранить и далее». Устанавливайте плагин при закрытой игре.
   Для восстановления ранее открытых жёлтых ящиков и Scoop включите синхронизацию с игрой. Подробнее в шаге 6 гайда.
   Если уже используете VISE с LARPCity, режим установки через VISE экспериментальный.
4. Переключатель «Компаньон / Нативный» в шапке включает синхронизированный 3D-оверлей прямо поверх игровой карты
   (Direct2D/DirectComposition: те же 111 значков, кластеры с цифрами, карточка при наведении, клавиши [F7] GPS,
   [F8] отметить найденным, [N] выдвижная панель фильтров слева, опциональные блипы на миникарте) и живые уведомления.
   Клавиши можно изменить в настройках Native. Чтобы сохранить пресет фильтров, выберите категории и нажмите «+».
   Часть координат, особенно в зданиях, остаётся приблизительной.
5. На шаге «Прогресс» включите синхронизацию с игрой. Запустите игру и загрузите сюжет.
   Если сохранение зашифровано, нажмите «Подключить сохранения» в настройках трекера на игровом ПК.
6. Для полного удаления закройте игру и нажмите «Удалить плагин» (Setup → Плагин) или запустите Uninstall-Tracker.bat —
   скрипт удалит файлы плагина и восстановит резервные копии сторонних компонентов.

В разделе «Сервис» доступны обновление карты, настройки живых уведомлений и диагностика (лог запуска: server\startup.log).
Перед отправкой отчёта удалите личные пути. Не публикуйте сохранения или ключи.
"@
[System.IO.File]::WriteAllText((Join-Path $stageDir "README-Инструкция.txt"), $readmeText, [System.Text.UTF8Encoding]::new($true))

# 2. Frontend, scripts
Copy-DirRecursive "dashboard"
Copy-ItemExact "README.md"
Copy-ItemExact "README.ru.md"
foreach ($preview in @('map','collection','vehicles','gps')) { Copy-ItemExact "media\$preview.jpg" }
Copy-ItemExact "runtime\gallery\covers.png"
Copy-ItemExact "vendor\save-garage\ui\art\texture-sunset-palms-1600.webp"
Copy-ItemExact "vendor\save-garage\ui\art\pictures.js"
Copy-ItemExact "vendor\save-garage\ui\art\CREDITS.md"
Copy-DirRecursive "vendor\save-garage\ui\art\weapons"
Copy-ItemExact "vendor\save-garage\ui\fonts\archivo-display.woff2"
Copy-ItemExact "vendor\save-garage\ui\fonts\Archivo-OFL.txt"
# Package only the gallery files explicitly referenced by this release.
$gallery = & (Join-Path $root 'runtime\python\python.exe') -B -c "import json,pathlib,sys; p=pathlib.Path(sys.argv[1]); db=json.loads((p/'collection_details.json').read_text('utf8')); cars=json.loads((p/'standout_details.json').read_text('utf8')); print('\n'.join(sorted({e['image'] for g in db.values() for k in ('items','places') for e in g.get(k,{}).values() if e.get('image')} | {'studio/'+c['slug']+'.webp' for c in cars.values()})))" (Join-Path $root 'server')
if ($LASTEXITCODE -or $gallery.Count -lt 1889) { throw 'Incomplete gallery manifest' }
foreach ($asset in $gallery) {
    if ($asset -like 'weapons/*') { continue }
    if ($asset -notmatch '^(items|studio)/[a-zA-Z0-9._-]+\.webp$') { throw "Invalid gallery path: $asset" }
    Copy-ItemExact "runtime\gallery\$asset"
}
Copy-ItemExact "scripts\diagnose.ps1"
Copy-ItemExact "scripts\deploy.ps1"

# 3. Server (excluding personal configs, runtime logs, and test directory)
Copy-DirRecursive "server" -ExcludeNames @('__pycache__', 'secrets', '.env', '.env.local', 'keys.json', 'credentials.json', 'test', 'config.json', 'calibration.json', 'update_state.json', 'map_coordinates_cache.json', 'pickup-locations.json', 'pickup-locations.json.tmp', 'map-observations.json', 'map-observations.json.tmp', 'map-review.json', 'map-review.json.tmp', 'live-action-progress.json', 'live-action-progress.json.tmp', 'manual-progress.json', 'manual-progress.json.tmp', 'startup.log', 'state.json', '.git')
foreach ($personal in @('server\config.json', 'server\calibration.json', 'server\update_state.json', 'server\live-action-progress.json', 'server\manual-progress.json', 'server\startup.log', 'server\state.json')) {
    $p = Join-Path $stageDir $personal
    if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force }
}

# Include a read-only save reader and a precomputed catalog for machines without Python.
Copy-DirRecursive "runtime\python"
Copy-DirRecursive "vendor\save-garage\engine"
foreach ($notice in @('LICENSE', 'NOTICE', 'CREDITS.md')) {
    Copy-ItemExact "vendor\save-garage\$notice"
}
$reader = Join-Path $stageDir "runtime\python\python.exe"
& $reader -B -c "from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes"
if ($LASTEXITCODE) { throw 'Embedded Python is incomplete' }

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
    "vendor\gta6-native-db\names\vehicle_presets.tsv",
    "vendor\gta6-native-db\names\vehicles.tsv"
)
foreach ($vf in $vendorFiles) {
    Copy-ItemExact $vf
}

$meta = & $reader -B (Join-Path $stageDir 'server\save_parser_bridge.py') --catalog-meta
if ($LASTEXITCODE) { throw 'Could not load packaged save reader' }
$catalog = $meta | ConvertFrom-Json
if (!$catalog.ok -or $catalog.story.Count -ne 94 -or !$catalog.animals.Count -or !$catalog.sideMissions.Count -or $catalog.trophies.Count -ne 55 -or $catalog.standouts.Count -ne 280 -or $catalog.collectionDetails.flamingos.places.PSObject.Properties.Name.Count -ne 125 -or $catalog.extraCollectibles.Count -ne 194 -or $catalog.unnamedCollectibles.Count -ne 54 -or
    $catalog.collectionDetails.style.items.PSObject.Properties.Name.Count -ne 47 -or
    $catalog.collectionDetails.scans.items.PSObject.Properties.Name.Count -ne 146 -or
    $catalog.collectionDetails.flamingos.items.PSObject.Properties.Name.Count -ne 125 -or
    $catalog.collectionDetails.magazines.items.PSObject.Properties.Name.Count -ne 27 -or
    $catalog.collectionDetails.watches.items.PSObject.Properties.Name.Count -ne 30 -or
    $catalog.collectionDetails.rocks.items.PSObject.Properties.Name.Count -ne 311 -or
    $catalog.collectionDetails.kenton.items.PSObject.Properties.Name.Count -ne 41 -or
    $catalog.collectionDetails.wyman.items.PSObject.Properties.Name.Count -ne 19) {
    throw 'Incomplete extended catalog in release'
}
[System.IO.File]::WriteAllText((Join-Path $stageDir 'server\extended_catalog.json'), $meta, [System.Text.UTF8Encoding]::new($false))
foreach ($required in @(
    'dashboard\lib\leaflet-1.9.4\leaflet.js', 'dashboard\lib\leaflet-1.9.4\leaflet.css',
    'dashboard\lib\leaflet-1.9.4\LICENSE', 'dashboard\lib\qrcode-generator-1.4.4\qrcode.js',
    'dashboard\lib\qrcode-generator-1.4.4\LICENSE', 'dashboard\overlay-atlas.png', 'dashboard\pin_aliases.js', 'dashboard\weapon_positions.js', 'dashboard\weapon_locations.js', 'server\diagnostics.js',
    'server\node_modules\ws\index.js', 'server\manual_progress.js', 'server\location_calibration.js', 'server\location_report.js', 'server\verified_containers.json', 'server\map_coordinates.json',
    'server\place_positions.js', 'server\place_precision.json', 'server\world_placements.json',
    'runtime\python\vcruntime140.dll', 'runtime\python\vcruntime140_1.dll'
)) {
    if (!(Test-Path -LiteralPath (Join-Path $stageDir $required) -PathType Leaf)) {
        throw "Missing portable dependency: $required"
    }
}
$privateFiles = Get-ChildItem -LiteralPath $stageDir -Recurse -File -Force | Where-Object {
    $_.Name -match '\.before-update(\.tmp)?$' -or
    $_.Name -match '^(manual|live-action)-progress\.json' -or
    $_.Name -match '^(keys\.json|credentials\.json|\.env(\..*)?|.*\.(key|pem|sav|asav|jsav|pyc))$'
}
if ($privateFiles) { throw 'Unexpected private files or bytecode in release' }

$uncompressedBytes = (Get-ChildItem -LiteralPath $stageDir -Recurse -File | Measure-Object Length -Sum).Sum
Write-Host ("Compressing {0:N1} MB -> {1} ..." -f ($uncompressedBytes / 1MB), $OutputZip)
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($stageDir, $OutputZip, [System.IO.Compression.CompressionLevel]::Optimal, $true)
# Both installation modes use the same validated core. Check the actual ZIP bytes.
$archive = [System.IO.Compression.ZipFile]::OpenRead($OutputZip)
try {
    $core = @($archive.Entries | Where-Object { $_.Name -eq 'ScriptHookVI.dll' })
    if ($core.Count -ne 1) { throw 'Expected one shared ScriptHookVI.dll' }
    $stream = $core[0].Open()
    try { $hash = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash }
    finally { $stream.Dispose() }
    if ($hash -ne 'BA7A8070BD389BA451C4D98758597FD486D1186ADDF69ACECB8BDC246C0E785D') {
        throw 'Unexpected ScriptHookVI.dll in ZIP. Validate the new build before updating its hash.'
    }
} finally { $archive.Dispose() }
$zipBytes = (Get-Item -LiteralPath $OutputZip).Length
Write-Host ("Built Release ZIP: {0} ({1:N1} MB zipped, {2:N1} MB unpacked)" -f $OutputZip, ($zipBytes / 1MB), ($uncompressedBytes / 1MB))
