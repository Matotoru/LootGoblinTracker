param(
    [string]$OutputZip = "",
    [bool]$IncludeNode = $true,
    [string]$BinaryRoot = "",
    [string]$LauncherSha256 = "",
    [string]$AsiSha256 = "",
    [string]$DirectViseAsiSha256 = ""
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
# Explicitly select a tested launcher and ASI; the checkout root may hold
# older deployed binaries and is never an implicit release payload.
if (!$BinaryRoot -or $LauncherSha256 -notmatch '^[0-9a-fA-F]{64}$' -or $AsiSha256 -notmatch '^[0-9a-fA-F]{64}$' -or $DirectViseAsiSha256 -notmatch '^[0-9a-fA-F]{64}$') {
    throw 'Explicit tested BinaryRoot, LauncherSha256, AsiSha256 and DirectViseAsiSha256 are required'
}
$BinaryRoot = [IO.Path]::GetFullPath($BinaryRoot)
$binaryHashes = @{
    'LootGoblinTracker.exe' = $LauncherSha256.ToUpperInvariant()
    'plugin\build\auto_tracker.asi' = $AsiSha256.ToUpperInvariant()
    'plugin\build\LootGoblinNativeLmbDirect.asi' = $DirectViseAsiSha256.ToUpperInvariant()
}
if (-not $OutputZip) {
    $OutputZip = Join-Path $root "dist\LootGoblinTracker-Portable.zip"
} elseif (-not [System.IO.Path]::IsPathRooted($OutputZip)) {
    $OutputZip = Join-Path $root $OutputZip
}

# Keep any existing release intact until a fresh candidate is fully validated.
$OutputZip = [IO.Path]::GetFullPath($OutputZip)
if ([IO.Path]::GetExtension($OutputZip) -ine '.zip') { throw 'Output must be a ZIP file' }
$distDir = Split-Path -Parent $OutputZip
New-Item -ItemType Directory -Path $distDir -Force | Out-Null
$distItem = Get-Item -LiteralPath $distDir -Force
if (!$distItem.PSIsContainer -or ($distItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'Invalid release output directory'
}
function Get-ExistingOutputHash {
    if (!(Test-Path -LiteralPath $OutputZip)) { return $null }
    $item = Get-Item -LiteralPath $OutputZip -Force
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Invalid existing ZIP target'
    }
    return (Get-FileHash -LiteralPath $OutputZip -Algorithm SHA256).Hash
}
function Commit-ValidatedCandidate {
    # Never overwrite an archive that appeared or changed during staging.
    if ((Get-ExistingOutputHash) -ne $oldOutputHash) { throw 'Release output changed during staging; refusing replacement' }
    if ($null -eq $oldOutputHash) {
        [IO.File]::Move($candidateZip, $OutputZip)
    } else {
        # Same-volume verified candidate. Preserve a recovery copy on a failed
        # replacement, including Windows errors that move the old file first.
        $backupZip = Join-Path $workDir 'previous.zip'
        [IO.File]::Replace($candidateZip, $OutputZip, $backupZip)
    }
}
$oldOutputHash = Get-ExistingOutputHash
$committed = $false
$workDir = Join-Path $distDir ('release-build-' + [Guid]::NewGuid().ToString('N'))
$stageDir = Join-Path $workDir "LootGoblinTracker-Portable"
$candidateZip = Join-Path $workDir 'candidate.zip'
if (Test-Path -LiteralPath $workDir) { throw 'Unexpected release workspace collision' }

function Copy-ItemExact {
    param([string]$RelPath)
    $src = Join-Path $root $RelPath
    if ($binaryHashes.ContainsKey($RelPath)) {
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
    if ($binaryHashes.ContainsKey($RelPath) -and (Get-FileHash -LiteralPath $dst -Algorithm SHA256).Hash -ne $binaryHashes[$RelPath]) {
        throw "Tested binary SHA-256 mismatch: $RelPath"
    }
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

function Copy-ExperimentalNativeInstaller {
    $relative = 'scripts\lmb-vise-experimental.ps1'
    $source = Join-Path $root $relative
    $text=[IO.File]::ReadAllText($source)
    $readonly = [regex]::Matches($text, '(?m)^\$ReadonlyAsi=''([0-9a-fA-F]{64})''\s*$')
    $direct = [regex]::Matches($text, '(?m)^\$DirectAsi=''([0-9a-fA-F]{64})''\s*$')
    if ($readonly.Count -ne 1 -or $direct.Count -ne 1 -or
        $readonly[0].Groups[1].Value.ToUpperInvariant() -ne $binaryHashes['plugin\build\auto_tracker.asi'] -or
        $direct[0].Groups[1].Value.ToUpperInvariant() -ne $binaryHashes['plugin\build\LootGoblinNativeLmbDirect.asi']) {
        throw 'Experimental Native installer pin does not match the reviewed ASI; re-test before packaging'
    }
    # Explicit optional backend, never invoked by normal deploy or Lite.
    Copy-ItemExact 'plugin\build\LootGoblinNativeLmbDirect.asi'
    Copy-ItemExact $relative
    Copy-ItemExact 'plugin\cpp\vise_sdk\LICENSE'
}

function Copy-ServerRuntime {
    # Explicit portable manifest: recursive copying of the working server
    # directory can leak config.json.bak, alternate progress snapshots or
    # any unknown personal runtime artifact. New runtime sources must be
    # listed deliberately.
    $files = @(
        'build_extra_pois.js', 'calibration.js', 'catalog.js', 'changelog.js',
        'checklist_evidence.py', 'collection_details.json', 'completion_links.js',
        'container_world_proofs.js', 'content_pool_observations.py',
        'coordinate_feed.js', 'data_updater.js', 'diagnostics.js',
        'encounter_group_evidence.py', 'encounter_groups.js', 'hoop_supplement.js',
        'index.js', 'live_action_matcher.js', 'location_calibration.js',
        'location_report.js', 'manual_progress.js', 'map_coordinates.json',
        'mock_player.js', 'notifications.js', 'package-lock.json', 'package.json',
        'phone_world_positions.js', 'place_positions.js', 'place_precision.json', 'port_resolver.js',
        'race_last_result_evidence.py', 'race_pool_evidence.py', 'range_flags.py',
        'reviewed_bottle_links.json', 'reviewed_card_links.json',
        'reviewed_completion_links.json', 'reviewed_drone_route_supplement.json',
        'reviewed_encounter_groups.json', 'reviewed_flamingo_meteorite_links.json',
        'reviewed_hoop_supplement.json', 'reviewed_kenton_links.json',
        'reviewed_manual_positions.json', 'reviewed_phone_positions.json',
        'reviewed_race_last_result_links.json', 'reviewed_race_pool_links.json',
        'reviewed_race_stat_links.json', 'reviewed_scoop_world_links.json',
        'reviewed_shooting_range_links.json', 'reviewed_stunt_links.json',
        'reviewed_watch_supplement.json', 'reviewed_yellow_world_links.json',
        'runtime_capabilities.js', 'save_parser_bridge.py', 'save_watcher.js', 'self_updater.js',
        'standout_details.json', 'standout_keys.json', 'standout_wire_keys.json',
        'story_missions.json', 'strict_save_stats.py', 'unnamed_collectibles.json',
        'verified_containers.json', 'vodka_manager.js', 'world_placements.json'
    )
    foreach ($file in $files) { Copy-ItemExact "server\$file" }
    Copy-DirRecursive 'server\node_modules\ws'
}

Write-Host "Staging clean portable release in $stageDir ..."
New-Item -ItemType Directory -Path $workDir | Out-Null
try {
New-Item -ItemType Directory -Path $stageDir | Out-Null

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
LootGoblin Tracker v$releaseVersion — Инструкция по запуску
============================================================================================

Node.js и Python входят в архив.
Based on Save Garage by NotHGM (https://github.com/NotHGM/save-garage)
Это независимая версия с изменениями LootGoblin Tracker. Лицензия и условия находятся в vendor\save-garage.

1. Распакуйте ВСЮ папку из архива куда угодно (например, на рабочий стол или D:\Games\LootGoblinTracker).
   Не запускайте .exe прямо изнутри ZIP!
2. Запустите LootGoblinTracker.exe.
   Карта откроется в отдельном окне или вкладке. Значок трекера появится в трее Windows.
   Переключатель EN / RU / IT / ZH меняет язык браузерного Full. Итальянский и китайский переводы игрового содержимого частичные. Внутриигровой Overlay и трей поддерживают русский и английский.
3. Откройте Настройку (Setup). Выберите тип запуска и папку с основным EXE:
   vodka.exe, vodka-continued.exe (Legacy / Normal), tequila.exe (Classic), larp.exe или victory.exe/suspect.exe.
   Native: отдельный VISE 1.2.1 / 1.2.2 / 1.2.5 предоставляет только экспериментальные координаты. Tequila Native 1.0.0: экспериментальный SHVI без VISE, проверка образа 1.0.2.1 и конфига с совпадающим путём; подробно в README. Игровая проверка GPS, оверлея и автоподбора на Native не проводилась.
   Отдельно укажите папку сюжетных сохранений 7952987A из настроек вашего лаунчера.
   Нажмите «Сохранить и далее». Устанавливайте плагин при закрытой игре.
   Для восстановления ранее открытых жёлтых ящиков и Scoop включите синхронизацию с игрой. Подробнее в шаге 6 гайда.
   Если уже используете VISE с LARPCity, режим установки через VISE экспериментальный.
4. Переключатель «Компаньон / Оверлей» в шапке включает синхронизированный 3D-оверлей прямо поверх игровой карты
   (Direct2D/DirectComposition: те же 111 значков, кластеры с цифрами, карточка при наведении, клавиши [F7] GPS,
   [F8] отметить найденным, [N] выдвижная панель фильтров слева, опциональные блипы на миникарте) и живые уведомления.
   Клавиши можно изменить в настройках Overlay. Чтобы сохранить пресет фильтров, выберите категории и нажмите «+».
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
Copy-ItemExact "scripts\ports.json"
Copy-ItemExact "scripts\port-resolver.ps1"

# 3. Allowlisted public server sources and the single runtime dependency.
Copy-ServerRuntime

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
$position = (Get-Content -Raw -LiteralPath (Join-Path $root 'scripts\ports.json') | ConvertFrom-Json).position
$positionStage = Join-Path $stageDir 'plugin\build\LootGoblinPosition.asi'
Copy-Item -LiteralPath (Join-Path $root 'dist\position-build\LootGoblinPosition.asi') -Destination $positionStage
if ((Get-FileHash -LiteralPath $positionStage).Hash -ne $position.sha256) { throw 'Position plugin hash mismatch' }
Copy-ExperimentalNativeInstaller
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
if (!$catalog.ok -or $catalog.story.Count -ne 94 -or !$catalog.animals.Count -or !$catalog.sideMissions.Count -or $catalog.trophies.Count -ne 55 -or $catalog.standouts.Count -ne 280 -or $catalog.collectionDetails.flamingos.places.PSObject.Properties.Name.Count -ne 125 -or $catalog.extraCollectibles.Count -ne 201 -or $catalog.unnamedCollectibles.Count -ne 47 -or
    $catalog.collectionDetails.style.items.PSObject.Properties.Name.Count -ne 47 -or
    $catalog.collectionDetails.scans.items.PSObject.Properties.Name.Count -ne 146 -or
    $catalog.collectionDetails.flamingos.items.PSObject.Properties.Name.Count -ne 125 -or
    $catalog.collectionDetails.magazines.items.PSObject.Properties.Name.Count -ne 27 -or
    $catalog.collectionDetails.playlists.items.PSObject.Properties.Name.Count -ne 7 -or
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
[System.IO.Compression.ZipFile]::CreateFromDirectory($stageDir, $candidateZip, [System.IO.Compression.CompressionLevel]::Optimal, $true)
# Both installation modes use the same validated core. Check the actual ZIP bytes
# before replacing the local artifact.
$archive = [System.IO.Compression.ZipFile]::OpenRead($candidateZip)
try {
    $core = @($archive.Entries | Where-Object { $_.Name -eq 'ScriptHookVI.dll' })
    if ($core.Count -ne 1) { throw 'Expected one shared ScriptHookVI.dll' }
    $stream = $core[0].Open()
    try { $hash = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash }
    finally { $stream.Dispose() }
    if ($hash -ne 'BA7A8070BD389BA451C4D98758597FD486D1186ADDF69ACECB8BDC246C0E785D') {
        throw 'Unexpected ScriptHookVI.dll in ZIP. Validate the new build before updating its hash.'
    }
    $asi = @($archive.Entries | Where-Object { $_.Name -ieq 'auto_tracker.asi' })
    if ($asi.Count -ne 1) { throw 'Expected one native tracker ASI' }
    $stream = $asi[0].Open()
    try { $asiHash = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash }
    finally { $stream.Dispose() }
    if ($asiHash -ne $binaryHashes['plugin\build\auto_tracker.asi']) {
        throw 'Packaged ASI does not match tested tracker'
    }
    $directAsi = @($archive.Entries | Where-Object { $_.Name -ieq 'LootGoblinNativeLmbDirect.asi' })
    if ($directAsi.Count -ne 1) { throw 'Expected one separate experimental Direct VISE ASI' }
    $stream = $directAsi[0].Open()
    try { $directHash = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash }
    finally { $stream.Dispose() }
    if ($directHash -ne $binaryHashes['plugin\build\LootGoblinNativeLmbDirect.asi']) {
        throw 'Packaged Direct VISE ASI does not match tested artifact'
    }
    $directPosition = @($archive.Entries | Where-Object { $_.Name -ieq 'LootGoblinPosition.asi' })
    if ($directPosition.Count -ne 1) {throw 'Expected one position plugin'}
    $stream = $directPosition[0].Open()
    try { $positionHash = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash }
    finally { $stream.Dispose() }
    if ($positionHash -ne $position.sha256) {throw 'Packaged position plugin mismatch'}
    $launcher = @($archive.Entries | Where-Object { $_.Name -ieq 'LootGoblinTracker.exe' })
    if ($launcher.Count -ne 1) { throw 'Expected one tracker launcher' }
    $stream = $launcher[0].Open()
    try { $launcherHash = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash }
    finally { $stream.Dispose() }
    if ($launcherHash -ne $binaryHashes['LootGoblinTracker.exe']) {
        throw 'Packaged launcher does not match tested launcher'
    }
} finally { $archive.Dispose() }

Commit-ValidatedCandidate
$committed = $true
$zipBytes = (Get-Item -LiteralPath $OutputZip).Length
Write-Host ("Built Release ZIP: {0} ({1:N1} MB zipped, {2:N1} MB unpacked)" -f $OutputZip, ($zipBytes / 1MB), ($uncompressedBytes / 1MB))
} finally {
    # Only remove the unique workspace created by this invocation, never an
    # existing staging directory or the destination ZIP.
    $work = Get-Item -LiteralPath $workDir -Force -ErrorAction SilentlyContinue
    $hasRecovery = !$committed -and (Test-Path -LiteralPath (Join-Path $workDir 'previous.zip'))
    if ($hasRecovery) { Write-Warning "Release replacement failed; recovery archive retained: $workDir\previous.zip" }
    if (!$hasRecovery -and $work -and $work.PSIsContainer -and
        $work.FullName.StartsWith($distItem.FullName.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase) -and
        (Split-Path -Parent $work.FullName) -ieq $distItem.FullName -and
        $work.Name -match '^release-build-[0-9a-f]{32}$' -and
        !($work.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $work.FullName -Recurse -Force
    }
}
