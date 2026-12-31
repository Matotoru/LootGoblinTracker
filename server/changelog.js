'use strict';

const RELEASES = [
  {
    version: '1.7.8', date: '2026-12-31', channel: 'stable',
    requiresCleanReinstall: false, requiresPluginReinstall: false,
    titleEn: 'Full: backup import and encounter counts',
    titleRu: 'Full: импорт резервных копий и счётчик событий',
    highlightsEn: [
      'Restore valid 1.7.0 exports made after opening a newer progress database. Imported automatic marks for different saves remain separate.',
      'The yellow ! count shows encounters found or started but not completed.'
    ],
    highlightsRu: [
      'Поддержан импорт корректных файлов 1.7.0 после открытия более новой базы прогресса. Импортированные автоотметки разных сохранений хранятся отдельно.',
      'Жёлтый счётчик ! показывает события, которые найдены или начаты, но не завершены.'
    ]
  },
  {
    "version": "1.7.7",
    "date": "2026-12-31",
    "channel": "stable",
    "requiresCleanReinstall": false,
    "requiresPluginReinstall": false,
    "reinstallNoteEn": "Close the game, launcher and other tracker instances. Update in the same Full or Lite folder to keep your progress and installation receipts. Run Setup or Install.cmd again if installation was previously blocked. Do not remove existing VISE/SHVI files or overwrite your settings.",
    "reinstallNoteRu": "Закройте игру, лаунчер и другие экземпляры трекера. Обновите Full или Lite в той же папке, сохранив прогресс и записи установки. Если установка не проходила, повторите Setup или Install.cmd. Не удаляйте существующие VISE/SHVI и не заменяйте свои настройки.",
    "titleEn": "Installer compatibility and transactional safety",
    "titleRu": "Совместимость и безопасная установка",
    "highlightsEn": [
      "Fixed #36: matching official Continued 1.1.5 / 1.1.6-beta.1 Native installations can use the separate VISE Companion position adapter; Legacy accepts the reviewed VISE pairs.",
      "Fixed #37: standard-path VISE configuration may contain supported user settings and comments. Suspect's nested service folder is recognized consistently.",
      "Full and Lite verify installation ownership, prevent concurrent writes and roll back failed file and receipt changes.",
      "Companion connection status requires fresh position telemetry from the selected installation.",
      "Native VISE remains coordinates only. These are offline installer and contract checks; in-game behavior is not yet confirmed."
    ],
    "highlightsRu": [
      "Исправление #36: проверенные Continued 1.1.5 / 1.1.6-beta.1 Native допускают отдельный адаптер координат VISE Companion; Legacy распознаёт проверенные пары VISE.",
      "Исправление #37: VISE с поддерживаемыми пользовательскими настройками и комментариями больше не отклоняется из-за хеша INI. Вложенная папка службы Suspect определяется одинаково.",
      "Full и Lite проверяют принадлежность файлов, защищают от параллельной установки и откатывают изменения при сбое файлов или записи установки.",
      "Статус подключения Companion требует свежих координат от выбранной установки.",
      "Native VISE передаёт только координаты. Проверены офлайн-установка и контракт; работа в самой игре пока не подтверждена."
    ]
  },
  {
    "version": "1.7.6",
    "date": "2026-12-31",
    "channel": "stable",
    "requiresCleanReinstall": false,
    "requiresPluginReinstall": true,
    "reinstallNoteEn": "If you use LootGoblinPosition.asi, close the game and launcher. Update Full and run Setup again from the same folder, or run Install.cmd for Lite. Keep the existing Full configuration and receipt. If ownership cannot be verified, move only your old LootGoblinPosition.asi outside plugins before installing. Leave VISE and SHVI in place.",
    "reinstallNoteRu": "Если используете LootGoblinPosition.asi, закройте игру и лаунчер. Обновите Full в той же папке и повторите установку через Setup. В Lite запустите Install.cmd. Сохраните конфигурацию Full с записью об установке. Если принадлежность файла подтвердить не удалось, перед установкой перенесите только свой старый LootGoblinPosition.asi за пределы plugins. VISE и SHVI оставьте на месте.",
    "titleEn": "VISE position adapter startup fix",
    "titleRu": "Исправление запуска адаптера координат VISE",
    "highlightsEn": [
      "Fixed #35. The plugin now fills the empty metadata record supplied by VISE 1.2.1.",
      "Position only. Tested with a simulated host, pending in-game verification."
    ],
    "highlightsRu": [
      "Исправлена ошибка #35. Плагин заполняет пустую структуру данных, которую передаёт VISE 1.2.1.",
      "Доступны только координаты. Проверено на тестовом хосте, проверка в игре ещё нужна."
    ]
  },
  {
    "version": "1.7.5",
    "date": "2026-12-30",
    "channel": "stable",
    "requiresCleanReinstall": false,
    "requiresPluginReinstall": false,
    "reinstallNoteEn": "Back up your tracker progress, close the game and launcher, and update Full or Lite. Existing working SHVI plugins need no reinstall. Experimental Tequila Native SHVI must not be mixed with VISE.",
    "reinstallNoteRu": "Сохраните резервную копию прогресса, закройте игру и лаунчер, обновите Full или Lite. Рабочий SHVI переустанавливать не нужно. Экспериментальный SHVI для Tequila Native нельзя совмещать с VISE.",
    "titleEn": "Functional hotfix and experimental Tequila Native",
    "titleRu": "Хотфикс функций и экспериментальный Tequila Native",
    "highlightsEn": [
      "The map mode is called Overlay, distinct from Native engine ports.",
      "Fixed stale manual resets, per-slot manual marks and playlist counts, full-profile manual backups, and scoped migration.",
      "Fixed typed-category tracking, region visits, OBS progress and exact Standout backup restoration. Lite rejects incomplete indexed ownership tables.",
      "Safer save selection refuses header-only, duplicate-data and ambiguous tied story manifests.",
      "Recognizes official VISE 1.2.2 on Continued Legacy; experimental Tequila Native SHVI requires the generated 1.0.2.1 image and no conflicting loader.",
      "Offline regression and installer checks only. Native GPS/Overlay/pickups and physical DualSense remain unverified in-game."
    ],
    "highlightsRu": [
      "Режим карты переименован в Overlay, чтобы не путаться с портами Native.",
      "Исправлены устаревшие сбросы отметок, ручной прогресс и плейлисты по слотам, полный экспорт и перенос отметок.",
      "Исправлены трекинг категорий, посещения регионов, шкала OBS и восстановление точных Standout из копии. Lite отклоняет неполные данные инвентаря.",
      "Выбор сохранений не принимает неоднозначные манифесты, заголовок вместо данных и слоты с одинаковым временем.",
      "Распознаётся официальный VISE 1.2.2 в Continued Legacy; экспериментальный Tequila Native SHVI требует образ 1.0.2.1 без конфликтующих загрузчиков.",
      "Офлайн-проверки и тесты установщика. GPS, оверлей и автоподбор на Native, а также физический DualSense в игре ещё не проверены."
    ]
  },
  {
    "version": "1.7.4",
    "date": "2026-12-30",
    "channel": "stable",
    "requiresCleanReinstall": false,
    "requiresPluginReinstall": false,
    "reinstallNoteEn": "Working Classic/Normal installations do not need a clean reinstall. For experimental Native coordinates, close the game and launcher, select the supported service folder and install the separate position plugin. No in-game testing has been performed.",
    "reinstallNoteRu": "Для работающих установок Classic/Normal чистая переустановка не нужна. Для экспериментальных координат Native закройте игру и лаунчер, выберите поддерживаемую папку службы и установите отдельный плагин. Игровая проверка ещё не проводилась.",
    "titleEn": "Safer multi-port setup and experimental Native coordinates",
    "titleRu": "Безопасная установка и экспериментальные координаты Native",
    "highlightsEn": [
      "Full and Lite recognize additional supported Classic/Normal installer layouts, with neutral setup labels.",
      "Experimental position-only Native adapter uses an exact existing VISE 1.2.1 install. Full shows Companion coordinates; Lite shows tray coordinates.",
      "Separate verified Classic/Native hosts are handled without installing a duplicate tracker or loader.",
      "Missing or altered VISE profiles, unsupported configurations and unknown duplicate files are rejected; original files are preserved.",
      "Ownership receipts and common installation locks protect upgrades and allow removing the owned position plugin after host files disappear.",
      "Offline QA passed. Native GPS, in-game overlay, automatic pickups and real gameplay on new ports remain unverified or unavailable."
    ],
    "highlightsRu": [
      "Full и Lite распознают дополнительные схемы установки Classic/Normal; выбор папки и интерфейс нейтральные.",
      "Экспериментальные координаты Native используют существующий оригинальный VISE 1.2.1. Full показывает позицию в Companion, Lite — в трее.",
      "Раздельные проверенные установки Classic и Native обрабатываются без второго загрузчика или трекера.",
      "Отсутствующие или изменённые профили VISE, неподдерживаемые настройки и неизвестные дубли отклоняются; исходные файлы сохраняются.",
      "Контроль принадлежности файлов и общая блокировка защищают обновление и позволяют удалить свой плагин после утраты файлов хоста.",
      "Офлайн-проверки пройдены. GPS, игровой оверлей, автоподбор в Native и работа новых портов в реальной игре не подтверждены или недоступны."
    ]
  },
  {
    version: '1.7.3',
    date: '2026-12-29',
    channel: 'stable',
    requiresCleanReinstall: false,
    requiresPluginReinstall: false,
    reinstallNoteEn: 'If transferring to Continued, close the game and launcher, update LGT, select the Continued folder and rerun plugin setup. No reinstall is required for a working 1.7.2 installation.',
    reinstallNoteRu: 'При переносе на Continued закройте игру и лаунчер, обновите LGT, выберите папку Continued и повторите установку плагина. Для рабочей 1.7.2 переустановка не нужна.',
    titleEn: 'Continued migration and VISE installer fix',
    titleRu: 'Исправление переноса на Continued и проверки VISE',
    highlightsEn: [
      'Full and Lite recognize official VISE 1.1.0, 1.2.0 and 1.2.1 proxy/core pairs in Continued Normal.',
      'Unknown, incomplete, duplicate, or mixed loaders are still rejected, with specific filenames in the error.',
      'Known published tracker ASIs copied from older installs can be upgraded with a backup.',
      'Existing copied tracker configuration, VISE scripts and shared loader files are preserved.',
      'Offline installation and migration tests passed; the game runtime on newer VISE versions remains unverified.',
    ],
    highlightsRu: [
      'Full и Lite распознают официальные пары загрузчика VISE 1.1.0, 1.2.0 и 1.2.1 в Continued Normal.',
      'Неизвестные, неполные, дублирующие и смешанные загрузчики по-прежнему блокируются с указанием файлов.',
      'Перенесённый ASI известной опубликованной версии обновляется с резервной копией.',
      'Существующие настройки трекера, скрипты VISE и общие файлы загрузчиков сохраняются.',
      'Офлайн-проверки установки и переноса пройдены; работа игры с новыми версиями VISE не проверена.',
    ],
  },
  {
    version: '1.7.2',
    date: '2026-12-29',
    channel: 'stable',
    requiresCleanReinstall: false,
    requiresPluginReinstall: true,
    reinstallNoteEn: 'Back up tracker progress, close the game and launcher, and update the plugin. Run only one edition at a time.',
    reinstallNoteRu: 'Сделайте копию прогресса, закройте игру и лаунчер, обновите плагин. Запускайте только одну редакцию.',
    titleEn: 'Hosted runner setup and pause-map clarity',
    titleRu: 'Установка на hosted-портах и читаемость карты',
    highlightsEn: [
      'Full and Lite recognize Normal and Classic core executables; legacy runner layouts remain supported.',
      'Unknown hosted runners can use explicit Manual mode only with verified matching loader and native table.',
      'The installer blocks ambiguous or unsupported layouts and active known game/runner/launcher processes, preserving shared files.',
      'Hide map pins temporarily from the pause-map drawer without altering filters, minimap or route; reopen the map to restore pins.',
      'Real gameplay on new ports, arbitrary game-menu detection and physical DualSense are still unverified. Native ports remain restricted.',
    ],
    highlightsRu: [
      'Full и Lite распознают основные EXE Normal и Classic; прежние варианты раннеров сохраняются.',
      'Для неизвестного hosted-порта доступен только явный Manual с совпадающими загрузчиком и таблицей нативов.',
      'Установщик блокирует неоднозначные и неподдерживаемые варианты, открытые игровые процессы, раннеры и лаунчеры; общие файлы сохраняются.',
      'В панели карты паузы можно временно скрыть метки без изменения фильтров, миникарты и маршрута; повторное открытие карты возвращает их.',
      'Работа новых портов в игре, автоматическое распознавание произвольных игровых меню и физический DualSense ещё не проверены. Native ограничен.',
    ],
  },
  {
    version: '1.7.1-beta.1',
    date: '2026-12-27',
    channel: 'beta',
    requiresCleanReinstall: false,
    requiresPluginReinstall: true,
    reinstallNoteEn: 'Back up tracker progress, close the game and update the plugin. Run only one edition at a time.',
    reinstallNoteRu: 'Сделайте копию прогресса трекера, закройте игру и обновите плагин. Запускайте только одну редакцию.',
    titleEn: 'Tracking accuracy and reliability beta',
    titleRu: 'Бета точности и стабильности трекинга',
    highlightsEn: [
      'Stricter individual completion evidence and corrected story statistics; ambiguous records stay unmarked.',
      'Safer save switching, plugin updates, and progress handling. DualSense support awaits physical testing.',
      'Full Chinese interface (partial game-content translation). Native Lite and Native remain English/Russian.',
      'Experimental Full browser position telemetry for the converted Native profile with VISE 1.1.0; live pickups, GPS, native overlay and Lite are not supported there yet.',
      'Offline QA passed; real gameplay and controller testing still pending. Keep the stable 1.7.0 as a fallback.',
    ],
    highlightsRu: [
      'Более строгие доказательства выполнения и исправленный формат сюжетной статистики; неоднозначные записи не засчитываются.',
      'Безопаснее переключение сохранений, обновление плагина и работа с прогрессом. DualSense ожидает проверки на реальном контроллере.',
      'Китайский интерфейс Full (частичный перевод игрового контента). Native и Lite остаются EN/RU.',
      'Экспериментальная позиция игрока в браузере Full для преобразованного профиля Native с VISE 1.1.0; автотрекинг действий, GPS, Native-оверлей и Lite там пока не поддерживаются.',
      'Офлайн-проверки пройдены; реальная игра и контроллер ещё не проверены. Сохраните стабильную 1.7.0 для отката.',
    ],
  },
  {
    version: '1.7.0',
    date: '2026-12-22',
    channel: 'stable',
    requiresCleanReinstall: false,
    requiresPluginReinstall: true,
    reinstallNoteEn: 'Close the game and update the plugin in Setup → Plugin. Run only one edition at a time.',
    reinstallNoteRu: 'Закройте игру и обновите плагин в разделе «Настройка → Плагин». Запускайте только одну версию за раз.',
    titleEn: 'Full and Lite',
    titleRu: 'Полная и облегчённая версии',
    highlightsEn: [
      'Lite is a separate native download with search, presets, GPS and local save import. See Guide, step 7.',
      'Full checks more map locations against game objects and refines supported hidden stash positions locally.',
      'Some pins remain approximate. In Lite the cursor may stay visible after closing the map.',
    ],
    highlightsRu: [
      'Lite скачивается отдельно. На игровой карте доступны поиск, пресеты и GPS. Импорт сохранений работает локально. Подробнее в шаге 7 гайда.',
      'В Full больше точек сверено с игровыми объектами. Координаты поддерживаемых тайников уточняются локально.',
      'Часть координат остаётся приблизительной. В Lite после закрытия карты иногда остаётся курсор.',
    ],
  },
  {
    version: '1.6.3',
    date: '2026-12-21',
    channel: 'stable',
    requiresCleanReinstall: false,
    requiresPluginReinstall: true,
    reinstallNoteEn: 'Close the game and update the plugin in Setup → Plugin.',
    reinstallNoteRu: 'Закройте игру и обновите плагин в разделе «Настройка → Плагин».',
    titleEn: 'GPS and map accuracy',
    titleRu: 'Точность GPS и карты',
    highlightsEn: [
      'GPS uses known heights for arrival and ignores late replies for other destinations. See Guide, step 5.',
      'Improved destination selection in the checklist and album. Updated collectible and weapon positions in Companion and Native. Some pins remain approximate.',
      'Reduced minimap processing and limited network queues for slow clients.',
    ],
    highlightsRu: [
      'При прибытии GPS учитывает известные высоты. Запоздалые ответы для других целей больше не прерывают маршрут. Подробнее в шаге 5 гайда.',
      'Уточнён выбор цели из чек-листа и альбома. Обновлены позиции коллекционных предметов и оружия в Companion и Native. Часть меток остаётся приблизительной.',
      'Снижена нагрузка миникарты и ограничена очередь данных для медленных подключений.',
    ],
  },
  {
    version: '1.6.2',
    date: '2026-12-21',
    channel: 'stable',
    requiresCleanReinstall: false,
    requiresPluginReinstall: true,
    reinstallNoteEn: 'Close the game and update the plugin in Setup → Plugin.',
    reinstallNoteRu: 'Закройте игру и обновите плагин в разделе «Настройка → Плагин».',
    titleEn: 'Map fixes, filter presets and Native controls',
    titleRu: 'Исправления карты, пресеты фильтров и управление Native',
    highlightsEn: [
      'Corrected positions across Companion and Native, including a Little Cuba stash and loot box. Some indoor pins are still approximate.',
      'Save, pin and share filter presets for each profile. See Guide, step 2.',
      'Remap or disable Native keys in Settings. Change GPS if F7 is already in use.',
      'Minimap pins hide on detected camera transitions. Removed the VISE debug panel and reduced map and album work.',
    ],
    highlightsRu: [
      'Уточнены позиции в Companion и Native, включая тайник и ящик в Little Cuba. Часть меток в зданиях всё ещё приблизительная.',
      'Сохраняйте, закрепляйте и переносите пресеты фильтров для каждого профиля. Подробнее в шаге 2 гайда.',
      'В настройках можно изменить или отключить клавиши Native, в том числе F7 при конфликте клавиш.',
      'Значки миникарты скрываются при распознанной смене камеры. Убрана отладочная панель VISE, снижена нагрузка карты и альбома.',
    ],
  },
  {
    version: '1.6.1',
    date: '2026-12-20',
    channel: 'stable',
    requiresCleanReinstall: false,
    requiresPluginReinstall: true,
    reinstallNoteEn: 'Close the game and update the plugin in Setup before playing.',
    reinstallNoteRu: 'Закройте игру и обновите плагин в настройках перед запуском.',
    titleEn: 'Saved containers and more accurate map pins',
    titleRu: 'Открытые контейнеры и уточнённые координаты',
    highlightsEn: [
      'Restore earlier yellow boxes and Scoop containers from matching story save records. See Guide, step 6.',
      'Companion and Native share updated box, Scoop and Easter egg coordinates. Some positions are approximate.',
      'Merged pins keep progress, descriptions and photos. Search by an old name or click the photo counter to switch images.',
    ],
    highlightsRu: [
      'Уже открытые жёлтые ящики и Scoop восстанавливаются по точным записям в сохранении. Подробнее в шаге 6 гайда.',
      'В Companion и Native уточнены координаты ящиков, Scoop и пасхалок. Часть позиций остаётся приблизительной.',
      'Объединённые метки сохранили прогресс, описания и фото. Работает поиск по старым названиям. Счётчик фото переключает снимки.',
    ],
  },
  {
    version: '1.6.0',
    date: '2026-12-20',
    channel: 'stable',
    requiresCleanReinstall: false,
    requiresPluginReinstall: true,
    reinstallNoteEn: 'Close the game, update the tracker and check Setup → Plugin before starting again.',
    reinstallNoteRu: 'Закройте игру, обновите трекер и проверьте раздел «Настройка → Плагин» перед запуском.',
    titleEn: 'Native map, route GPS and live discoveries',
    titleRu: 'Карта в игре, навигация по маршруту и уведомления',
    highlightsEn: [
      'Native projects pins onto the pause map and optional minimap. Hold Y or press N for filters.',
      'A and X now use the selected ground position on supported builds. Tested with Streamline.',
      'Send route stops to GPS one at a time. Filter by region and record optional service visits.',
      'Customize alerts, use OBS sources and switch between English, Russian and partial Italian.',
      'Loot boxes and Scoop containers register during looting. Previously opened containers may be missing and some box pins are approximate.',
    ],
    highlightsRu: [
      'В режиме Native метки видны на карте паузы и по желанию на миникарте. Удерживайте Y или нажмите N для фильтров.',
      'Исправлено смещение меток A и X на пустом участке карты. Проверено со Streamline.',
      'GPS ведёт по точкам маршрута по очереди. Добавлены фильтры по регионам и отдельный учёт посещений.',
      'Настраивайте уведомления и источники OBS. В меню доступны русский, английский и частичный итальянский перевод.',
      'Лутбоксы и контейнеры Scoop отмечаются при обыске. Ранее открытые могут не засчитаться. Часть координат лутбоксов приблизительная.',
    ],
  },
  {
    version: '1.6.0-beta.8',
    date: '2026-12-19',
    channel: 'beta',
    requiresCleanReinstall: false,
    requiresPluginReinstall: false,
    reinstallNoteEn: '',
    reinstallNoteRu: '',
    titleEn: 'PandaMart compatibility, route GPS and dashboard controls',
    titleRu: 'Совместимость с PandaMart, GPS по маршруту и управление картой',
    highlightsEn: [
      'The plugin now uses GET_PLAYER_PED(0) first to avoid a reported PandaMart startup hang. Close the game and update the plugin before testing.',
      'Zoom to level 9, hide all pins, collapse categories or filter by one of 52 approximate regions.',
      'Start GPS sends one route stop at a time. Optional service visits stay separate from completion.',
      'Italian is available for the dashboard. Some controls and game content remain in English.',
    ],
    highlightsRu: [
      'Для устранения зависания с PandaMart плагин сначала вызывает GET_PLAYER_PED(0). Перед проверкой закройте игру и обновите плагин.',
      'Масштаб до 9, скрытие всех меток, сворачивание категорий и фильтр по 52 регионам с примерными границами.',
      'GPS передаёт остановки по очереди. Учёт посещений включается отдельно и не меняет прогресс прохождения.',
      'Добавлен итальянский язык панели. Часть элементов и игровых данных остаётся на английском.',
    ],
  },
  {
    version: '1.6.0-beta.7',
    date: '2026-12-19',
    channel: 'beta',
    requiresCleanReinstall: false,
    requiresPluginReinstall: false,
    reinstallNoteEn: '',
    reinstallNoteRu: '',
    titleEn: 'Native map, progress and compatibility improvements',
    titleRu: 'Карта Native, прогресс и совместимость',
    highlightsEn: [
      'Native and the local dashboard share manual corrections across restarts. Profiles and save slots keep separate progress.',
      'Sync Filters sends one snapshot. Switching to Native keeps your current tab open.',
      'Box tracking checks elevation only at verified locations. Five clues alone no longer complete the 1010 mystery.',
      'Map controls and phone QR generation work locally. The installer preserves custom compatibility flags and third-party loaders.',
      'Close the game before updating the plugin. Restart it to load the updated core and test map controls.',
    ],
    highlightsRu: [
      'Native и локальная карта сохраняют ручные отметки после перезапуска отдельно для каждого профиля и слота.',
      'Фильтры передаются в игру один раз по кнопке. При переходе в Native открытая вкладка сохраняется.',
      'Трекер учитывает высоту ящика только в проверенных местах. Пять подсказок больше не завершают загадку 1010.',
      'Управление картой и QR-код работают локально. Установщик сохраняет пользовательские настройки совместимости и сторонние загрузчики.',
      'Перед обновлением плагина закройте игру. После запуска проверьте управление на карте паузы.',
    ],
  },
  {
    version: '1.6.0-beta.6',
    date: '2026-12-18',
    channel: 'beta',
    requiresCleanReinstall: false,
    requiresPluginReinstall: false,
    reinstallNoteEn: '',
    reinstallNoteRu: '',
    titleEn: 'Pause Map Click-Through Fix, Settings Button, First-Run Guide & Web Map Fixes',
    titleRu: 'Фикс кликов на карте паузы, кнопка Настройки, гайд при запуске и фиксы карты',
    highlightsEn: [
      'Fixed Pause Map mouse click interception, wheel blocking, and Windows cursor appearing over the game by adding WS_EX_LAYERED + SetLayeredWindowAttributes to the DirectComposition overlay window and restoring game focus when collapsing the [N] drawer.',
      'Added a dedicated topbar “Settings” button for one-click access to Check Updates, Beta Update Notifications, Live Notifications, Map Data refresh, Diagnostics, and OBS / 2nd-screen URLs.',
      'Added a bilingual (EN/RU) illustrated 5-step First-Run Quick Guide (reopenable anytime via More → Quick Guide) persisted in config.json.',
      'Fixed cached web-map tiles turning invisible on Night/Day switches and pan-backs (async Leaflet tile completion via queueMicrotask) and added a bounded priority Web Worker queue so map tiles always preempt collection previews.',
      'Offloaded collection card map previews to the Web Worker (avoiding duplicate minimap-data downloads), localized web-map cluster hover tooltips with category summaries, fixed hash-based live delta matching and Sync Filters dirty-redraw in the Native overlay, anchored toasts to the game monitor on multi-monitor setups, and fixed GDI+ fallback HUD clip height.',
    ],
    highlightsRu: [
      'Исправлен перехват кликов, колеса и появление белого курсора Windows поверх карты паузы: в DirectComposition-окно оверлея добавлены WS_EX_LAYERED + SetLayeredWindowAttributes, а закрытие панели [N] возвращает фокус игре.',
      'Добавлена отдельная кнопка «Настройки» в верхней панели — прямой доступ в один клик к проверке обновлений, бета-каналу, уведомлениям, обновлению данных карты, диагностике и ссылкам OBS / второго экрана.',
      'Добавлен двуязычный (EN/RU) иллюстрированный гайд из 5 шагов при первом запуске (всегда доступен через «Ещё → Гайд», состояние сохраняется в config.json).',
      'Исправлены невидимые кэшированные тайлы веб-карты при переключении День/Ночь и возврате камеры (асинхронный finishTileAsync через queueMicrotask) и добавлена очередь Web Worker с приоритетом тайлов над превью.',
      'Превью карты в альбоме перенесены в Web Worker (без повторного скачивания minimap-data), тултипы кластеров локализованы с показом категорий, в нативном оверлее исправлены матчинг live-дельт по хэшу и перерисовка при смене фильтров Sync, привязка уведомлений к монитору игры и высота отсечения в GDI+ fallback.',
    ],
  },
  {
    version: '1.6.0-beta.5',
    date: '2026-12-18',
    channel: 'beta',
    requiresCleanReinstall: false,
    requiresPluginReinstall: false,
    reinstallNoteEn: '',
    reinstallNoteRu: '',
    titleEn: 'Clean HUD/Map Overlay, Off-Thread Web Map & Performance Overhaul',
    titleRu: 'Чистый оверлей без лишних блипов, Web Worker карты и ускорение',
    highlightsEn: [
      'Disabled legacy native RAGE minimap blips (minimapBlips) by default and sent automatic clear_overlay_blips, removing the pink HUD perimeter dots, minimap clutter, and duplicate white/weapon markers.',
      'Locked the Native overlay drawer visibility strictly to active Pause Map shared-memory state so it never lingers during 3D gameplay.',
      'Added Direct2D dirty-frame skipping, zero-alloc world clustering, HUD-safe clip mask, cluster hover previews, active GPS reticle, 100% Only preset, category progress counter, and 30 FPS Eco mode.',
      'Moved HD vector map tile painting to an OffscreenCanvas Web Worker (lazy world-data, preserved Day/Night cache) with a 512m spatial grid and world-space clustering on the web map.',
      'Added pre-TEMP save statSync skipping, persistent Python --daemon save parser, cached /api/overlay/pins?full=1, and SSE overlay_pins_delta updates.',
    ],
    highlightsRu: [
      'Нативные блипы RAGE (minimapBlips) отключены по умолчанию с принудительной очисткой clear_overlay_blips — исчезли розовый ободок по HUD, мусор на миникарте и дубли пустых/оружейных меток на карте паузы.',
      'Шторка [N] при активной общей памяти жёстко привязана только к карте паузы и никогда не остаётся поверх геймплея.',
      'Добавлены пропуск статичных кадров (dirty-render), zero-alloc кластеры, отсечение от HUD игры, тултипы на кластерах, активный GPS-прицел, фильтр Только 100%, счётчик прогресса и режим Эко 30 FPS.',
      'Отрисовка тайлов веб-карты вынесена в Web Worker (OffscreenCanvas, ленивый world-data, общий кэш День/Ночь), добавлена пространственная сетка 512м и мировая кластеризация.',
      'Нулевая запись в %TEMP% при простое save_watcher, постоянный Python-парсер (--daemon), кэш /api/overlay/pins?full=1 и инкрементальные SSE-дельты.',
    ],
  },
  {
    version: '1.6.0-beta.4',
    date: '2026-12-18',
    channel: 'beta',
    requiresCleanReinstall: false,
    requiresPluginReinstall: false,
    reinstallNoteEn: '',
    reinstallNoteRu: '',
    titleEn: 'Update Summary, Reinstall Warnings & 3D Overlay Stability',
    titleRu: 'Сводка обновлений, предупреждения и стабильность 3D-оверлея',
    highlightsEn: [
      'Automatic bilingual What\'s New summary dialog opens after every version update and stays accessible from More -> What\'s New.',
      'Smart Reinstall / Plugin Update warnings before updating (in the Update dialog) and after launch whenever auto_tracker.asi needs updating or unlocking.',
      'Fixed LootGoblinTracker.exe freeze ("Not Responding") and mouse click blocking on the Pause Map via Win32 message pumping, lock-free pin filtering, and compact gear tab.',
      'Pan-invariant world-space clustering (WorldClusterGrid with zoom hysteresis), sprite cache, and linear D2D scaling stop cluster/icon flickering on All.',
      'Persistent overlay mode, filter/language config, notification preferences, and live-action collectible progress across restarts and updates.',
    ],
    highlightsRu: [
      'Автоматическая сводка обновлений и фич на русском/английском появляется при каждом апдейте (также доступна в Ещё -> Обновления).',
      'Предупреждения о необходимости переустановки или обновления плагина auto_tracker.asi до и после апдейта с переходом в Настройку.',
      'Исправлены зависания LootGoblinTracker.exe («не отвечает») и перехват кликов мыши на карте игры (прокачка сообщений Win32, кэш пинов без блокировок, компактный ярлык шторки).',
      'Мировая кластеризация WorldClusterGrid с гистерезисом масштаба убирает «дискотеку» значков и просадку FPS на фильтре All.',
      'Настройки режима оверлея, языка, фильтров, уведомлений и прогресса live-коллекций теперь сохраняются между перезапусками и обновлениями.',
    ],
  },
  {
    version: '1.6.0-beta.3',
    date: '2026-12-18',
    channel: 'beta',
    requiresCleanReinstall: false,
    requiresPluginReinstall: true,
    reinstallNoteEn: 'Update auto_tracker.asi in Setup -> Plugin (game closed) to enable 3D Pause Map camera shared-memory streaming.',
    reinstallNoteRu: 'Обновите плагин auto_tracker.asi (Настройка -> Установить плагин при закрытой игре), чтобы заработала 3D-синхронизация оверлея.',
    titleEn: 'True 3D-Synced Native Map Overlay',
    titleRu: '3D-синхронизированный нативный оверлей карты',
    highlightsEn: [
      'Direct2D + DirectComposition transparent overlay locked 1-to-1 to the in-game 3D map pan, zoom, and tilt via auto_tracker.asi shared memory.',
      'All 111 custom main-map icon sprites with green found checkmarks, 68px screen-space clusters with live counts, and mouse/controller hover cards.',
      'In-game hotkeys: [F7] Set removable GPS route, [F8] Toggle Found (synced with dashboard), [N] Filter Drawer, [/] Camera Sync Delay, and Sync Main Map Filters.',
      'Fixes for startup Standout hash warming, save-reload resync, Pause Map detection, coordinate dedup, and DPI scaling.',
    ],
    highlightsRu: [
      'Прозрачный слой Direct2D + DirectComposition поверх 3D-карты игры, намертво привязанный к зуму, наклону и движению через auto_tracker.asi.',
      'Все 111 фирменных значков с галочками, кластеры со счётчиком и карточка объекта при наведении мышью или геймпадом.',
      'Горячие клавиши в игре: [F7] GPS-маршрут, [F8] Найдено (синхронно с веб-картой), [N] меню фильтров слева, [/] задержка кадра и зеркало фильтров карты.',
      'Исправлены хэши Standout на старте, ресинк при загрузке сохранения, детектор карты и DPI-масштабирование.',
    ],
  },
  {
    version: '1.6.0-beta.2',
    date: '2026-12-18',
    channel: 'beta',
    requiresCleanReinstall: false,
    requiresPluginReinstall: true,
    reinstallNoteEn: 'Reinstall auto_tracker.asi via Setup -> Plugin to receive native engine blip commands.',
    reinstallNoteRu: 'Обновите auto_tracker.asi через Настройка -> Плагин для поддержки нативных блипов движка.',
    titleEn: 'In-Game Blips Hotfix & Left Drawer',
    titleRu: 'Хотфикс нативных меток движка и панель слева',
    highlightsEn: [
      'Replaced static 2D dot cloud with real engine map blips tied cleanly to 3D map movement.',
      'Redesigned compact left-edge control drawer and WebSocket/HTTP stability improvements.',
    ],
    highlightsRu: [
      'Замена статичного 2D-облака точек на нативные метки движка и компактная шторка настроек слева.',
    ],
  },
  {
    version: '1.6.0-beta.1',
    date: '2026-12-18',
    channel: 'beta',
    requiresCleanReinstall: false,
    requiresPluginReinstall: true,
    reinstallNoteEn: 'Reinstall auto_tracker.asi via Setup -> Plugin for 9 new collectible hooks, VIctory/Suspect support, and map-open telemetry.',
    reinstallNoteRu: 'Переустановите плагин auto_tracker.asi для автотрекинга 9 новых категорий, поддержки VIctory/Suspect и телеметрии.',
    titleEn: 'Native Overlay, Live Notifications & VIctory / Suspect',
    titleRu: 'Нативный режим, Live-уведомления и VIctory / Suspect',
    highlightsEn: [
      'Companion / Native top switcher with separate Collection Album (/collection) for a second screen.',
      'Native Live Discovery Notifications (corner, size, duration, sound, 100% completion card) without duplicate save-load spam.',
      'VIctory / Victory Suspect runtime support, found checkmarks on map pins, 9 extra live collectibles, fixed 112 Ahol street art spots, and 114/114 weapon photos.',
    ],
    highlightsRu: [
      'Переключатель Компаньон / Нативный в шапке и отдельный экран Коллекции (/collection) для второго монитора.',
      'Живые всплывающие уведомления о находках поверх игры с настройкой угла, размера, длительности и звука.',
      'Поддержка VIctory / Suspect, зелёные галочки на карте, 9 новых категорий автотрекинга, 112 граффити Ahol и 114/114 фото оружия.',
    ],
  },
  {
    version: '1.5.1',
    date: '2026-12-12',
    channel: 'stable',
    requiresCleanReinstall: false,
    requiresPluginReinstall: true,
    reinstallNoteEn: 'Reinstall auto_tracker.asi when upgrading from v1.4.x or earlier for clean removable GPS waypoints.',
    reinstallNoteRu: 'При обновлении с v1.4.x и ниже обновите плагин auto_tracker.asi для корректного съёмного GPS-маршрута.',
    titleEn: 'Clean Removable GPS Waypoints & Full Collection Parity',
    titleRu: 'Чистый съёмный GPS и расширение каталога',
    highlightsEn: [
      'Single removable GPS waypoint locked strictly to in-game route behavior without permanent pink dots.',
      '280 Standout vehicles (276 pinned) with class breakdown, 114 unique weapons, encrypted JSAV save reader, and full EN/RU localization.',
    ],
    highlightsRu: [
      'Корректная постановка и снятие единичного GPS-маршрута в игре без неудаляемых точек.',
      '280 машин Standout по классам, 114 уникальных оружий, чтение зашифрованных сохранений и полный перевод EN/RU.',
    ],
  },
  {
    version: '1.4.0',
    date: '2026-12-10',
    channel: 'beta',
    requiresCleanReinstall: false,
    requiresPluginReinstall: true,
    reinstallNoteEn: 'Includes updated auto_tracker.asi pickup natives and story save sync.',
    reinstallNoteRu: 'Содержит обновлённый плагин auto_tracker.asi и синхронизацию сюжетных сохранений.',
    titleEn: 'Runner Support & Save Sync Overhaul',
    titleRu: 'Поддержка новой структуры папок и обновление импорта сохранений',
    highlightsEn: [
      'Added bin folder deployment, diagnostics, and automatic plugin sync on startup.',
      'Added Collection album view, multi-profile save isolation, and in-app self-updater with SHA-256 verification.',
    ],
    highlightsRu: [
      'Добавлена поддержка подпапки bin, диагностика окружения и авто-обновление плагина при запуске.',
      'Альбом коллекций, изоляция профилей и встроенное самообновление с проверкой SHA-256.',
    ],
  },
  {
    version: '1.3.2',
    date: '2026-12-08',
    channel: 'stable',
    requiresCleanReinstall: false,
    requiresPluginReinstall: true,
    reinstallNoteEn: 'Update auto_tracker.asi for real in-game GPS waypoint clearing.',
    reinstallNoteRu: 'Обновите плагин auto_tracker.asi для корректного снятия GPS-метки.',
    titleEn: 'GPS Stability, Auto-Centering & System Tray Launcher',
    titleRu: 'Стабильный GPS, автоцентрирование и трей-лаунчер',
    highlightsEn: [
      'Added Windows tray launcher (LootGoblinTracker.exe), auto-center + popup open on Search / Show on Map, and pure Day/Night map mode.',
      'Removed proximity-based encounter auto-marking per community feedback.',
    ],
    highlightsRu: [
      'Лаунчер в трее Windows, автоцентрирование с открытием карточки по «Показать на карте» и режимы карты День / Ночь.',
    ],
  },
];

function compareSemver(remoteTag, localTag) {
  const parse = (v) => {
    const cleaned = String(v || '').trim().replace(/^v/i, '');
    const dashIdx = cleaned.indexOf('-');
    const core = dashIdx >= 0 ? cleaned.slice(0, dashIdx) : cleaned;
    const preRaw = dashIdx >= 0 ? cleaned.slice(dashIdx + 1) : '';
    const parts = core.split('.').map((n) => parseInt(n, 10) || 0);
    const preParts = preRaw
      ? preRaw.split('.').map((tok) => (/^\d+$/.test(tok) ? Number(tok) : tok.toLowerCase()))
      : [];
    return { major: parts[0] || 0, minor: parts[1] || 0, patch: parts[2] || 0, pre: Boolean(preRaw), preParts };
  };
  const r = parse(remoteTag);
  const l = parse(localTag);
  if (r.major !== l.major) return r.major > l.major ? 1 : -1;
  if (r.minor !== l.minor) return r.minor > l.minor ? 1 : -1;
  if (r.patch !== l.patch) return r.patch > l.patch ? 1 : -1;
  if (r.pre !== l.pre) return r.pre ? -1 : 1;
  const maxLen = Math.max(r.preParts.length, l.preParts.length);
  for (let i = 0; i < maxLen; i += 1) {
    if (i >= r.preParts.length) return -1;
    if (i >= l.preParts.length) return 1;
    const rp = r.preParts[i];
    const lp = l.preParts[i];
    if (rp === lp) continue;
    if (typeof rp === 'number' && typeof lp === 'number') return rp > lp ? 1 : -1;
    if (typeof rp === 'number') return -1;
    if (typeof lp === 'number') return 1;
    return rp > lp ? 1 : -1;
  }
  return 0;
}

function cleanBulletLine(line) {
  return String(line || '')
    .replace(/^\s*[-*•]\s+/, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

function extractBulletsFromSection(body, headingRegex) {
  if (!body || typeof body !== 'string') return [];
  const lines = body.split(/\r?\n/);
  let inSection = false;
  let sectionLevel = 0;
  const out = [];
  for (const line of lines) {
    const trimmed = line.trim();
    const headingMatch = trimmed.match(/^(#{2,3})\s+/);
    if (headingMatch) {
      if (headingRegex.test(trimmed)) {
        inSection = true;
        sectionLevel = headingMatch[1].length;
        continue;
      }
      if (inSection && headingMatch[1].length <= sectionLevel) break;
    }
    if (!inSection) continue;
    if (/^[-*]\s+/.test(trimmed)) {
      const cleaned = cleanBulletLine(trimmed);
      if (cleaned && !/^(LootGoblinTracker|auto_tracker\.asi|plugin_tests|Node|VODKA\/deployment|Live headless|Windows Defender)/i.test(cleaned)) {
        out.push(cleaned);
        if (out.length >= 5) break;
      }
    }
  }
  return out;
}

function findRelease(version) {
  const v = String(version || '').trim().replace(/^v/i, '');
  if (!v) return null;
  return RELEASES.find((r) => r.version === v) || null;
}

function parseReleaseMetadataFromNotes(tag, releaseBody = '') {
  const normTag = String(tag || '').trim().replace(/^v/i, '');
  const bundled = findRelease(normTag);
  const body = String(releaseBody || '');

  const hasCleanTag = /<!--\s*REQUIRES_CLEAN_REINSTALL\s*-->/i.test(body);
  const hasPluginTag = /<!--\s*REQUIRES_PLUGIN_REINSTALL\s*-->/i.test(body);
  const mentionsClean = /\b(clean reinstall|reinstall completely|fresh folder|re-extract the entire folder)\b|чистая переустановка|установите заново/i.test(body);
  const mentionsPlugin = /\b(reinstall|update)\s+(?:the\s+)?plugin\b|\bauto_tracker\.asi\b|обновите\s+плагин|переустановите\s+плагин/i.test(body);

  const requiresCleanReinstall = Boolean(hasCleanTag || (bundled ? bundled.requiresCleanReinstall : mentionsClean));
  const requiresPluginReinstall = Boolean(hasPluginTag || (bundled ? bundled.requiresPluginReinstall : mentionsPlugin));

  let highlightsEn = bundled?.highlightsEn ? [...bundled.highlightsEn] : [];
  let highlightsRu = bundled?.highlightsRu ? [...bundled.highlightsRu] : [];
  if (highlightsEn.length === 0 && body) {
    highlightsEn = extractBulletsFromSection(body, /^#{2,3}\s+English(?:$|\s|[:—-])/i);
  }
  if (highlightsRu.length === 0 && body) {
    highlightsRu = extractBulletsFromSection(body, /^#{2,3}\s+(?:Русский|Russian)(?:$|\s|[:—-])/i);
  }

  let reinstallNoteEn = bundled?.reinstallNoteEn || '';
  let reinstallNoteRu = bundled?.reinstallNoteRu || '';
  if (!reinstallNoteEn && requiresCleanReinstall) {
    reinstallNoteEn = 'This update requires a clean reinstall: extract the full ZIP into a fresh folder and run Setup -> Install Plugin.';
  } else if (!reinstallNoteEn && requiresPluginReinstall) {
    reinstallNoteEn = 'Reinstall/update auto_tracker.asi via Setup -> Plugin (with the game closed) after updating.';
  }
  if (!reinstallNoteRu && requiresCleanReinstall) {
    reinstallNoteRu = 'Для этого обновления нужна чистая переустановка: распакуйте ZIP в новую папку и переустановите плагин через Настройку.';
  } else if (!reinstallNoteRu && requiresPluginReinstall) {
    reinstallNoteRu = 'После обновления обязательно переустановите плагин auto_tracker.asi через Настройка -> Плагин (при закрытой игре).';
  }

  return {
    requiresCleanReinstall,
    requiresPluginReinstall,
    reinstallNoteEn,
    reinstallNoteRu,
    highlightsEn,
    highlightsRu,
  };
}

function computeReinstallGuidance(fromVersion, toVersion, livePluginEnv = null) {
  const fromNorm = String(fromVersion || '').trim().replace(/^v/i, '');
  const toNorm = String(toVersion || '').trim().replace(/^v/i, '');

  const span = [];
  if (fromNorm && toNorm && compareSemver(toNorm, fromNorm) > 0) {
    for (const rel of RELEASES) {
      if (compareSemver(rel.version, fromNorm) > 0 && compareSemver(rel.version, toNorm) <= 0) {
        span.push(rel);
      }
    }
  } else {
    const cur = findRelease(toNorm);
    if (cur) span.push(cur);
  }

  const requiresCleanReinstall = span.some((r) => Boolean(r.requiresCleanReinstall));
  const requiresPluginReinstall = span.some((r) => Boolean(r.requiresPluginReinstall));
  const pluginOutdated = Boolean(livePluginEnv && livePluginEnv.pluginOutdated);
  const pluginLocked = Boolean(livePluginEnv && livePluginEnv.pluginSyncStatus === 'locked');
  const asiInstalled = Boolean(livePluginEnv && livePluginEnv.asiInstalled);
  const pluginNeedsAction = Boolean(pluginOutdated || pluginLocked || (requiresPluginReinstall && asiInstalled && pluginOutdated));

  const cleanRel = span.find((r) => r.requiresCleanReinstall);
  const pluginRel = span.find((r) => r.requiresPluginReinstall);
  let noteEn = cleanRel?.reinstallNoteEn || pluginRel?.reinstallNoteEn || '';
  let noteRu = cleanRel?.reinstallNoteRu || pluginRel?.reinstallNoteRu || '';

  if (pluginLocked) {
    noteEn = 'Game is running and locks auto_tracker.asi. Close the game and reinstall/update the plugin via Setup.';
    noteRu = 'Игра запущена и блокирует файл auto_tracker.asi. Закройте игру и обновите плагин через Настройку.';
  } else if (pluginOutdated && !noteEn) {
    noteEn = 'Installed auto_tracker.asi differs from this tracker version. Open Setup -> Install Plugin with the game closed.';
    noteRu = 'Установленный в игре auto_tracker.asi устарел. Откройте Настройка -> Установить плагин при закрытой игре.';
  }

  return {
    requiresCleanReinstall,
    requiresPluginReinstall,
    pluginNeedsAction,
    pluginOutdated,
    pluginLocked,
    reason: pluginLocked ? 'locked' : (pluginOutdated ? 'outdated' : (requiresCleanReinstall ? 'clean' : (requiresPluginReinstall ? 'plugin' : 'none'))),
    noteEn,
    noteRu,
    affectedVersions: span.map((r) => r.version),
  };
}

function getChangelogPayload({ currentVersion, lastSeenVersion = '', livePluginEnv = null } = {}) {
  const curNorm = String(currentVersion || '').trim().replace(/^v/i, '');
  const seenNorm = String(lastSeenVersion || '').trim().replace(/^v/i, '');
  const shouldAutoOpen = Boolean(seenNorm && curNorm && seenNorm !== curNorm);
  const currentRelease = findRelease(curNorm) || RELEASES[0] || null;
  const reinstall = computeReinstallGuidance(seenNorm, curNorm, livePluginEnv);

  return {
    ok: true,
    currentVersion: curNorm,
    lastSeenVersion: seenNorm,
    updatedFrom: shouldAutoOpen ? seenNorm : null,
    shouldAutoOpen,
    reinstall,
    currentRelease,
    releases: RELEASES,
  };
}

module.exports = {
  RELEASES,
  compareSemver,
  parseReleaseMetadataFromNotes,
  computeReinstallGuidance,
  getChangelogPayload,
};
