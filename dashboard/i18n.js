(function (global) {
  'use strict';

  const STORAGE_KEY = 'lootgoblin_lang';

  const DICT = {
    en: {
      brand_sub: 'VODKA Live Telemetry & The Long Road Checklist',
      ws_offline: 'Offline',
      ws_connected: 'Connected',
      ws_reconnecting: 'Reconnecting…',
      game_idle: 'Game: Idle',
      game_live: 'Game: Live',
      progress_100: '100% Progress',
      view_split: 'Split',
      view_map: 'Map',
      view_catalog: 'Checklist',
      btn_demo: '▶ Demo',
      btn_phone: '📱 Phone',
      btn_setup: '⚙ Setup',
      btn_export: 'Export JSON',
      btn_import: 'Import JSON',
      map_filters: 'Map Filters',
      regions: 'Regions',
      quick_presets: 'Quick Presets',
      preset_100: '100% Only',
      preset_all: 'All',
      preset_weapons: 'Weapons',
      preset_robberies: 'Robberies',
      preset_stunts: 'Stunts',
      preset_collectibles: 'Collectibles',
      thresholds_title: '100% Thresholds',
      search_map_ph: 'Search map pins…',
      follow_off: 'Follow Player: OFF',
      follow_on: 'Follow Player: ON',
      hide_found_off: 'Hide Found: OFF',
      hide_found_on: 'Hide Found: ON',
      trail_off: 'Trail: OFF',
      save_connect: 'Connect save import',
      save_consent: 'Download verified save format data from GitHub using the Save Garage source? Saves remain on this PC.',
      save_waiting: 'Waiting for a story save',
      save_loading: 'Reading save…',
      collection_nav: 'Collection',
      collection_title: 'Game collection · last save',
      collection_note: 'Discovered entries. Viewing an item in a shop does not confirm ownership.',
      collection_people: 'People',
      collection_equipment: 'Equipment',
      unknown_finds: 'Additional finds without catalog names',
      save_ready: 'Save imported',
      save_needs_keys: 'Encrypted save. Connect import on the tracker PC.',
      save_partial: 'Save partially read',
      save_header_only: 'Header only',
      save_decode_error: 'Cannot read the encrypted save',
      save_error: 'Import unavailable. Check setup on the tracker PC.',
      trail_on: 'Trail: ON',
      playlist_count: 'Set completed playlists from the game. Choose — to clear.',
      route_off: 'Route: OFF',
      route_on: 'Route: ON',
      route_clear: 'Clear Route',
      calibrate: '3-Point Calibration',
      clear_trail: 'Clear Trail',
      style_day: 'Day',
      style_night: 'Night',
      profile_label: 'Profile',
      profile_new: '+ New',
      profile_sync: 'Game sync',
      reset_manual: 'Reset Manual',
      tab_collectibles: 'Collectibles',
      tab_vehicles: 'Vehicles',
      tab_gangs: 'Gang Ops',
      tab_robberies: 'Robberies',
      tab_weapons: 'Weapons',
      tab_challenges: 'Challenges',
      tab_trophies: 'Trophies',
      tab_animals: 'Animals',
      tab_sidemissions: 'Side Missions',
      search_catalog_ph: 'Search collectibles, weapons, cars, gangs…',
      status_all: 'All',
      status_remaining: 'Remaining',
      status_collected: 'Collected',
      col_done: 'Done',
      col_item: 'Item',
      col_category: 'Category',
      col_map: 'Map',
      setup_beta_title: 'Beta Update Notifications',
      setup_beta_desc: 'Notify about beta pre-releases (v1.x.0-beta.N) in addition to stable releases.',
      btn_check_updates: '↻ Check Updates',
      setup_obs_label: 'OBS / Streamer Widget URL (Transparent Browser Source)',
      upd_title: '⬆ LootGoblin Tracker Update',
      upd_current_ver: 'Installed version',
      upd_latest_ver: 'Available release',
      upd_package_size: 'Package size',
      upd_sha_note: 'SHA-256 checksum verified locally. Your configs & progress are preserved.',
      upd_open_github: 'View on GitHub',
      upd_later: 'Later',
      upd_install_btn: 'Install & Restart',
      mob_map: 'Map',
      mob_filters: 'Filters',
      mob_checklist: 'Checklist',
      mob_search: 'Search',
    },
    ru: {
      brand_sub: 'VODKA Live-телеметрия и трекер прохождения 100%',
      ws_offline: 'Оффлайн',
      ws_connected: 'Подключено',
      ws_reconnecting: 'Переподключение…',
      game_idle: 'Игра: ждём',
      game_live: 'Игра: в сети',
      progress_100: 'Прогресс 100%',
      view_split: 'Экран 50/50',
      view_map: 'Карта',
      view_catalog: 'Чеклист',
      btn_demo: '▶ Демо',
      btn_phone: '📱 Телефон',
      btn_setup: '⚙ Настройка',
      btn_export: 'Экспорт JSON',
      btn_import: 'Импорт JSON',
      map_filters: 'Фильтры карты',
      regions: 'Регионы',
      quick_presets: 'Пресеты',
      preset_100: 'Для 100%',
      preset_all: 'Все',
      preset_weapons: 'Оружие',
      preset_robberies: 'Ограбления',
      preset_stunts: 'Трюки',
      preset_collectibles: 'Коллекция',
      thresholds_title: 'Цели для 100%',
      search_map_ph: 'Поиск точек на карте…',
      follow_off: 'Следовать: ВЫКЛ',
      follow_on: 'Следовать: ВКЛ',
      hide_found_off: 'Скрыть найд.: ВЫКЛ',
      hide_found_on: 'Скрыть найд.: ВКЛ',
      trail_off: 'След: ВЫКЛ',
      save_connect: 'Подключить сохранения',
      save_consent: 'Скачать с GitHub проверенные данные для чтения сохранений по ссылке Save Garage? Сохранения останутся на этом ПК.',
      save_waiting: 'Ожидание сюжетного сохранения',
      save_loading: 'Чтение сохранения…',
      collection_nav: 'Коллекция',
      collection_title: 'Коллекция в игре · последнее сохранение',
      collection_note: 'Открытые записи. Просмотр в магазине не подтверждает покупку.',
      collection_people: 'Персонажи',
      collection_equipment: 'Снаряжение',
      unknown_finds: 'Дополнительные находки без названия в каталоге',
      save_ready: 'Сохранение загружено',
      save_needs_keys: 'Сохранение зашифровано. Подключите импорт на ПК с трекером.',
      save_partial: 'Загружена часть данных',
      save_header_only: 'Прочитан только заголовок',
      save_decode_error: 'Не удалось прочитать зашифрованное сохранение',
      save_error: 'Импорт недоступен. Проверьте подключение и настройки на ПК с трекером.',
      trail_on: 'След: ВКЛ',
      playlist_count: 'Укажите число завершённых плейлистов из игры. Чтобы сбросить, выберите прочерк.',
      route_off: 'Маршрут: ВЫКЛ',
      route_on: 'Маршрут: ВКЛ',
      route_clear: 'Сброс маршрута',
      calibrate: 'Калибровка (3 точки)',
      clear_trail: 'Очистить след',
      style_day: 'День',
      style_night: 'Ночь',
      profile_label: 'Профиль',
      profile_sync: 'Синхронизация с игрой',
      profile_new: '+ Новый',
      reset_manual: 'Сброс ручных',
      tab_collectibles: 'Коллектблсы',
      tab_vehicles: 'Машины',
      tab_gangs: 'Банды',
      tab_robberies: 'Ограбления',
      tab_weapons: 'Оружие',
      tab_challenges: 'Испытания',
      tab_trophies: 'Трофеи',
      tab_animals: 'Животные',
      tab_sidemissions: 'Побочки',
      search_catalog_ph: 'Поиск предметов, оружия, авто, банд…',
      status_all: 'Все',
      status_remaining: 'Осталось',
      status_collected: 'Собрано',
      col_done: 'Готово',
      col_item: 'Название',
      col_category: 'Категория',
      col_map: 'Карта',
      setup_beta_title: 'Уведомления о бета-обновлениях',
      setup_beta_desc: 'Уведомлять о новых бета-сборках (v1.x.0-beta.N) в дополнение к стабильным релизам.',
      btn_check_updates: '↻ Проверить обновления',
      setup_obs_label: 'Ссылка виджета для OBS (прозрачный Browser Source)',
      upd_title: '⬆ Обновление LootGoblin Tracker',
      upd_current_ver: 'Установлена версия',
      upd_latest_ver: 'Доступен релиз',
      upd_package_size: 'Размер архива',
      upd_sha_note: 'Контрольная сумма SHA-256 проверяется локально. Настройки и прогресс сохранятся.',
      upd_open_github: 'Открыть на GitHub',
      upd_later: 'Позже',
      upd_install_btn: 'Установить и перезапустить',
      mob_map: 'Карта',
      mob_filters: 'Фильтры',
      mob_checklist: 'Список',
      mob_search: 'Поиск',
    },
  };

  function getLang() {
    try {
      const saved = global.localStorage.getItem(STORAGE_KEY);
      if (saved === 'ru' || saved === 'en') return saved;
    } catch {
      // ignore
    }
    return 'en';
  }

  function setLang(lang) {
    const next = lang === 'ru' ? 'ru' : 'en';
    try {
      global.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore
    }
    apply(next);
    return next;
  }

  function t(key, fallback) {
    const lang = getLang();
    return (DICT[lang] && DICT[lang][key]) || (DICT.en && DICT.en[key]) || fallback || key;
  }

  function apply(lang = getLang()) {
    const doc = global.document;
    if (!doc) return;
    doc.documentElement.setAttribute('data-lang', lang);
    doc.querySelectorAll('[data-i18n]').forEach((el) => {
      const k = el.getAttribute('data-i18n');
      const val = (DICT[lang] && DICT[lang][k]) || DICT.en[k];
      if (val) el.textContent = val;
    });
    doc.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const k = el.getAttribute('data-i18n-placeholder');
      const val = (DICT[lang] && DICT[lang][k]) || DICT.en[k];
      if (val) el.setAttribute('placeholder', val);
    });
    const langBtn = doc.getElementById('btn-lang-toggle');
    if (langBtn) {
      langBtn.textContent = lang === 'ru' ? 'RU' : 'EN';
    }
  }

  global.LootI18n = {
    getLang,
    setLang,
    t,
    apply,
  };
})(window);
