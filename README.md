<p align="center">
  <img src="dashboard/goblin-icon.png" alt="LootGoblin Tracker" width="96" height="96" />
</p>

<h1 align="center">LootGoblin Tracker — GTA VI (VODKA) 100% Auto-Tracker &amp; Leonida Map</h1>

Локальный автотрекер прогресса на **100%** и интерактивная HiDPI-карта Леониды для сборки **GTA VI (VODKA)** без командной строки.

> **Portable release includes bundled Node.js** — simply unpack `LootGoblinTracker-Portable.zip` from [GitHub Releases](https://github.com/Matotoru/LootGoblinTracker/releases/latest) and run `LootGoblinTracker.exe`.

---

## Быстрый старт (для пользователей)

1. Скачайте `LootGoblinTracker-Portable.zip` со страницы **[Releases](https://github.com/Matotoru/LootGoblinTracker/releases/latest)** и распакуйте архив в любую папку (не запускайте `.exe` прямо из ZIP).
2. Запустите `LootGoblinTracker.exe`:
   - Автоматически откроется карта в браузере (`http://127.0.0.1:8080/`).
   - Значок фиолетового гоблина появится в системном трее и на панели задач Windows.
3. Нажмите **`⚙ VODKA Setup`** в правом верхнем углу карты:
   - Через **`Browse…`** укажите папку с **VODKA** (где находится `vodka.exe`) и папку сейвов (`data\7952987A`).
   - Нажмите **`Save Paths`** → **`Install Plugin to VODKA`**.
4. Запустите GTA VI через VODKA — после входа в мир позиция игрока и найденные предметы начнут отмечаться автоматически.

---

## Основные возможности

- **HiDPI векторная карта Леониды:** режимы `Day` и `Night`, точная точка позиции игрока (`14×14 px`), плавное автоцентрирование при открытии карточек у края карты и фильтр `Hide Found` (скрывает одноразовые предметы, оставляя магазины, гаражи и активности).
- **Полный автотрекинг (`auto_tracker.asi` + read-only парсер сейвов):**
  - **1 360** коллекционных предметов (включая **18** наборов коллекционных карточек с прогрессом по каждому сету, метеориты, сокровища Кентона, машины Уаймана и др.).
  - **Уникальное оружие** (`kitcollected` + разблокировки + инвентарь) и **231** точка подбора оружия с разными маркерами.
  - **Illegal Operations (40/40)** с гибридным HUD-блоком **`KEY VALUABLES`** прямо в карточке логова: предпросмотр всех ключевых ценностей (сейфы, люксовые часы, уникальные авто и оружие), живая синхронизация со слотами сейва, быстрая отметка и переход к самой ценности.
  - **Ограбления, стендаут-автомобили, рандомные ивенты** (детектор транзиентных скриптов), а также раздельные категории `Kitty Litter Labs` и `Skunk Ape Effigies (Kirk's)`.
- **Обновление базы карты в 1 клик:** кнопка **`↻ Update Map Data`** в окне настройки.
- **Опциональное расширение для Chrome (`extension-mv3/`):** можно загрузить поверх `gta6map.io`.

---

## Сборка из исходников (для разработчиков)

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
