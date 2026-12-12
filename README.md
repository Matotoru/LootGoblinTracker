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
