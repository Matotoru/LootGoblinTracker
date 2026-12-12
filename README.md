<p align="center">
  <img src="dashboard/goblin-icon.png" alt="LootGoblin Tracker" width="96" height="96" />
</p>

<h1 align="center">LootGoblin Tracker — GTA VI (VODKA) 100% Auto-Tracker &amp; Leonida Map</h1>

<p align="center">
  <a href="#english">English</a> • <a href="#русский">Русский</a> • <a href="https://github.com/Matotoru/LootGoblinTracker/releases/latest">Download Latest Release</a>
</p>

---

<a id="english"></a>

## English

Local **100% completion auto-tracker** and interactive **HiDPI Leonida map** for **GTA VI (VODKA)** — zero CLI required.

### Quick Start

1. Download **`LootGoblinTracker-Portable.zip`** from **[Releases](https://github.com/Matotoru/LootGoblinTracker/releases/latest)** and extract the folder anywhere (Node.js is already bundled; do not run `.exe` from inside the ZIP).
2. Launch **`LootGoblinTracker.exe`**:
   - The map opens automatically in your browser (`http://127.0.0.1:8080/`).
   - A purple goblin icon appears in both the Windows system tray and taskbar.
3. Click **`⚙ VODKA Setup`** in the top-right corner of the map:
   - Use **`Browse…`** to select your **VODKA** folder (where `vodka.exe` is located) and your **Save** folder (`data\7952987A`).
   - Click **`Save Paths`** → **`Install Plugin to VODKA`**.
4. Launch GTA VI through VODKA — once you load into the world, your player position and found items sync automatically.

### Key Features

- **HiDPI Vector Leonida Map:** `Day` and `Night` styles, smooth auto-centering when opening pins near screen edges, crisp `14×14 px` player dot, and `Hide Found` toggle (hides one-time items while keeping shops, garages, and repeatable activities visible).
- **Full Auto-Tracking (`auto_tracker.asi` + read-only save watcher):**
  - **1,360** collectible hashes (including **18** Collectible Card sets tracked individually, Meteorites, Kenton's Treasures, Wyman cars, and more).
  - **Unique Weapons** (`kitcollected` + unlocks + inventory) and **231** weapon pickups with distinct markers.
  - **Illegal Operations (`40/40`)** with a hybrid **`KEY VALUABLES`** HUD inside each hideout card: previews safes, luxury watches, standout vehicles, and unique/legendary weapons, syncs live with save slots, and lets you toggle or jump straight to each valuable.
  - **Robberies, Standout Vehicles, Random Events** (transient script thread detector), plus separate **`Kitty Litter Labs`** and **`Skunk Ape Effigies (Kirk's)`** filters.
- **One-Click Map Data Updater:** **`↻ Update Map Data`** button in Setup pulls upstream map updates directly from GitHub.
- **Optional Chrome MV3 Overlay (`extension-mv3/`):** can be loaded alongside `gta6map.io`.

### Building from Source

Requirements: Node.js 20+, Python 3.10+, and Visual Studio Build Tools (`cl.exe` / `rc.exe` for the launcher and C++ plugin).

```powershell
# Install server dependencies and run tests
cd server
npm install
node --test test/*.test.js

# Build Win32 launcher (LootGoblinTracker.exe)
..\launcher\build_launcher.ps1

# Build portable release archive (dist\LootGoblinTracker-Portable.zip)
..\scripts\build-release.ps1
```

### Credits & Resources Used

Huge thanks to the authors and contributors of the open-source projects, databases, and tools that made this tracker possible (each third-party component retains its original license):

#### Runtime & Modding Infrastructure
- **[skuza-oss/vodka](https://github.com/skuza-oss/vodka)** — GTA VI Xbox/PC launcher & runtime environment (`vodka.exe`, XGameSave container format).
- **[modpapi/scripthook-vi](https://github.com/modpapi/scripthook-vi)** — ScriptHook VI native plugin host (`shvi`, `.asi` loading, `native_call` runtime API).
- **[letilav0/VISE](https://github.com/letilav0/VISE)** — Vice Script Engine (Luau script engine & text label tooling).
- **[0x000NULL/vicehook](https://github.com/0x000NULL/vicehook)** — Reverse-engineering / hook research reference.
- **[OnlyMoisties/gta6-native-db](https://github.com/OnlyMoisties/gta6-native-db)** — GTA VI native definitions & hashes reference.
- **[liam-mcelhaney122/gta6-modding-sdk](https://github.com/liam-mcelhaney122/gta6-modding-sdk)** — GTA VI modding SDK headers & reference utilities.

#### Map, Save Parser & Community Data
- **[NotHGM/save-garage](https://github.com/NotHGM/save-garage)** *(GPL v3 + NOTICE)* — HiDPI Leonida vector map engine (`minimap.bin` / `world.bin` / `paint.js`), `places.json`, read-only ASAV/JSAV save parser, and research modules (`gangs.py`, `collectibles2.py`, `carddata.py`, `itemcatalog.py`).
- **[NotHGM/gta6-hash-database](https://github.com/NotHGM/gta6-hash-database)** — GTA VI save hashes, collectibles, items, gang operations, and stat screen tables.
- **[fbritoferreira/gta6](https://github.com/fbritoferreira/gta6)** — Enriched map locations, screenshots, descriptions, unique weapons, easter eggs, random events, and live GitHub data-updater feed.
- **[duanhesen/gta6-leonida-map-data](https://github.com/duanhesen/gta6-leonida-map-data)** — Leonida map coordinates and POI dataset reference.
- **[gta6map.io](https://gta6map.io)** — UI category structure, rich popup card design inspiration, and optional Chrome MV3 overlay target.
- **[phatnguyen-v1/totk-progress](https://github.com/phatnguyen-v1/totk-progress)** — Inspiration for the zero-CLI auto-launching browser tracker UX.

#### Libraries & Tooling
- **[Leaflet](https://leafletjs.com/)** (`v1.9.4`) — Interactive map rendering (`L.CRS.Simple` + canvas vector layer).
- **[Node.js](https://nodejs.org/)** & **[ws](https://github.com/websockets/ws)** — Local HTTP/WebSocket/UDP telemetry server.

### Contributing

Contributions, bug reports, missing hashes/coordinates, and PRs are welcome!
- **Bug reports:** Open an Issue and attach the output of **`Run Diagnostics`** from **`⚙ VODKA Setup`** (or `scripts\diagnose.ps1`) plus your VODKA/OS details.
- **Pull requests:** Fork the repository, create a feature branch, run `node --test server/test/*.test.js` before submitting, and keep changes focused.

---

<a id="русский"></a>

## Русский

Локальный автотрекер прогресса на **100%** и интерактивная **HiDPI-карта Леониды** для сборки **GTA VI (VODKA)** без командной строки.

### Быстрый старт

1. Скачайте **`LootGoblinTracker-Portable.zip`** со страницы **[Releases](https://github.com/Matotoru/LootGoblinTracker/releases/latest)** и распакуйте архив в любую папку (Node.js уже встроен; не запускайте `.exe` прямо из ZIP).
2. Запустите **`LootGoblinTracker.exe`**:
   - Карта автоматически откроется в браузере (`http://127.0.0.1:8080/`).
   - Значок фиолетового гоблина появится в системном трее и на панели задач Windows.
3. Нажмите **`⚙ VODKA Setup`** в правом верхнем углу карты:
   - Через **`Browse…`** укажите папку с **VODKA** (где находится `vodka.exe`) и папку сейвов (`data\7952987A`).
   - Нажмите **`Save Paths`** → **`Install Plugin to VODKA`**.
4. Запустите GTA VI через VODKA — после входа в мир позиция игрока и найденные предметы начнут отмечаться автоматически.

### Основные возможности

- **HiDPI векторная карта Леониды:** режимы `Day` и `Night`, плавное автоцентрирование при открытии карточек у края экрана, аккуратная точка игрока (`14×14 px`) и фильтр `Hide Found` (скрывает одноразовые предметы, оставляя магазины, гаражи и активности).
- **Полный автотрекинг (`auto_tracker.asi` + read-only парсер сейвов):**
  - **1 360** коллекционных хэшей (включая **18** наборов коллекционных карточек с прогрессом по каждому сету, метеориты, сокровища Кентона, машины Уаймана и др.).
  - **Уникальное оружие** (`kitcollected` + разблокировки + инвентарь) и **231** точка подбора оружия с разными маркерами.
  - **Illegal Operations (`40/40`)** с гибридным HUD-блоком **`KEY VALUABLES`** прямо в карточке логова: предпросмотр всех ключевых ценностей (сейфы, люксовые часы, уникальные авто и оружие), живая синхронизация со слотами сейва, быстрая отметка и переход к самой ценности.
  - **Ограбления, стендаут-автомобили, рандомные ивенты** (детектор транзиентных скриптов), а также раздельные категории **`Kitty Litter Labs`** и **`Skunk Ape Effigies (Kirk's)`**.
- **Обновление базы карты в 1 клик:** кнопка **`↻ Update Map Data`** в окне настройки.
- **Опциональное расширение для Chrome (`extension-mv3/`):** можно загрузить поверх `gta6map.io`.

### Сборка из исходников

Требования: Node.js 20+, Python 3.10+ и Visual Studio Build Tools (`cl.exe` / `rc.exe` для лаунчера и C++-плагина).

```powershell
# Установка зависимостей сервера и запуск тестов
cd server
npm install
node --test test/*.test.js

# Сборка Win32 лаунчера (LootGoblinTracker.exe)
..\launcher\build_launcher.ps1

# Сборка портативного релиза в dist\LootGoblinTracker-Portable.zip
..\scripts\build-release.ps1
```

### Использованные ресурсы и благодарности

Огромная благодарность авторам и контрибьюторам открытых проектов, баз данных и инструментов, без которых этот трекер был бы невозможен (все сторонние компоненты сохраняют свои оригинальные лицензии):

#### Среда запуска и моддинг-инфраструктура
- **[skuza-oss/vodka](https://github.com/skuza-oss/vodka)** — лаунчер и среда запуска GTA VI (`vodka.exe`, формат контейнеров сохранений XGameSave).
- **[modpapi/scripthook-vi](https://github.com/modpapi/scripthook-vi)** — хост нативных `.asi`-плагинов ScriptHook VI (`shvi`, `native_call`).
- **[letilav0/VISE](https://github.com/letilav0/VISE)** — Vice Script Engine (Luau-движок и утилиты текстовых меток).
- **[0x000NULL/vicehook](https://github.com/0x000NULL/vicehook)** — референс по хукам и реверс-инжинирингу.
- **[OnlyMoisties/gta6-native-db](https://github.com/OnlyMoisties/gta6-native-db)** — база нативов и их хэшей для GTA VI.
- **[liam-mcelhaney122/gta6-modding-sdk](https://github.com/liam-mcelhaney122/gta6-modding-sdk)** — SDK-заголовки и материалы для моддинга GTA VI.

#### Карта, парсер сейвов и данные сообщества
- **[NotHGM/save-garage](https://github.com/NotHGM/save-garage)** *(GPL v3 + NOTICE)* — HiDPI векторный движок карты Леониды (`minimap.bin` / `world.bin` / `paint.js`), `places.json`, read-only парсер сейвов ASAV/JSAV и исследовательские модули (`gangs.py`, `collectibles2.py`, `carddata.py`, `itemcatalog.py`).
- **[NotHGM/gta6-hash-database](https://github.com/NotHGM/gta6-hash-database)** — база хэшей GTA VI (коллектиблсы, предметы, операции банд, таблицы статистики).
- **[fbritoferreira/gta6](https://github.com/fbritoferreira/gta6)** — скриншоты, описания, уникальное оружие, пасхалки, рандомные ивенты и источник для кнопки автообновления данных карты.
- **[duanhesen/gta6-leonida-map-data](https://github.com/duanhesen/gta6-leonida-map-data)** — координаты и датасеты точек Леониды.
- **[gta6map.io](https://gta6map.io)** — референс структуры категорий, карточек объектов и цель для опционального Chrome MV3-оверлея.
- **[phatnguyen-v1/totk-progress](https://github.com/phatnguyen-v1/totk-progress)** — идея автозапуска локального сервера и автоматического открытия карты в браузере без консоли.

#### Библиотеки и стек
- **[Leaflet](https://leafletjs.com/)** (`v1.9.4`) — движок интерактивной карты (`L.CRS.Simple` + векторный canvas-слой).
- **[Node.js](https://nodejs.org/)** и **[ws](https://github.com/websockets/ws)** — локальный HTTP/WebSocket/UDP-сервер телеметрии.

### Участие в разработке (Contributing)

Будем рады багрепортам, недостающим хэшам/координатам и Pull Request'ам!
- **Багрепорты:** создавайте Issue и прикладывайте отчёт **`Run Diagnostics`** из **`⚙ VODKA Setup`** (или вывода `scripts\diagnose.ps1`).
- **Pull Request'ы:** делайте форк, создавайте отдельную ветку, прогоняйте `node --test server/test/*.test.js` перед отправкой и держите изменения аккуратными и сфокусированными.
