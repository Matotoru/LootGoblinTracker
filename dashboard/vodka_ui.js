/* Zero-CLI VODKA Setup, Diagnostics, ViceTrace, Mock Toggle & Companion Phone UI */
(() => {
  'use strict';

  let currentRuntimeMode = 'vodka';
  let savedDirectory = '';
  let resolvedMode = 'vodka';
  const ru = () => window.LootI18n.getLang() === 'ru';
  const text = (en, russian) => ru() ? russian : window.LootI18n.ui(en);
  const wizardText = {
    runtime:['1 · Runtime','1 · Запуск'], folders:['2 · Folders','2 · Папки'],
    plugin:['3 · Plugin','3 · Плагин'], sync:['4 · Sync','4 · Прогресс'], tools:['Tools','Сервис'],
    choose:['GTA VI installation','Установка GTA VI'],
    autoHost:['Detect from folder','Определить по папке'],
    runtimeHelp:['Choose the runner folder for Normal or Classic. For experimental Companion coordinates only, select the Native service folder with a supported VISE installation. Manual requires matching ScriptHook VI and native table.', 'Выберите папку запуска игры для Normal или Classic. Для передачи координат в Companion выберите папку службы Native с поддерживаемой версией VISE. Для ручной установки нужны совместимые ScriptHook VI и таблица нативов.'],
    manualHost:['Manual · existing SHVI','Вручную · установленный SHVI'],
    find:['Locate your files','Укажите папки'],
    pathsHelp:['Next checks and saves your folders. Select the folder containing your story slots to import earlier progress.', 'Кнопка «Сохранить и далее» проверит и запомнит пути. Для импорта пройденного выберите папку с файлами сюжетных сохранений.'],
    game:['Game folder (optional)', 'Папка игры (необязательно)'],
    saves:['Story saves · 7952987A', 'Сюжетные сохранения · 7952987A'],
    browse:['Browse…','Выбрать…'], back:['Back','Назад'],
    install:['Install the plugin','Установка плагина'],
    installHelp:['Close the game, launcher and runner before installing. After installation, launch the game and load a save to check for coordinates.', 'Перед установкой закройте игру, лаунчер и раннер. После установки запустите игру и загрузите сохранение для проверки координат.'],
    verify:['Check your progress','Проверьте прогресс'],
    syncHelp:['Load a story slot. Encrypted saves require a one-time connection. The tracker checks for changes every five seconds.', 'Загрузите сюжетное сохранение. Для зашифрованных сохранений один раз подключите импорт. Трекер проверяет изменения каждые пять секунд.'],
    enable:['Sync this profile with the game','Синхронизация этого профиля с игрой'],
  };

  async function apiJson(url, opts = {}) {
    const res = await fetch(url, {
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts,
    }).catch(() => null);
    if (!res) return {ok:false, data:{error:text('Tracker unavailable','Нет связи с трекером')}};
    const data = await res.json().catch(() => ({}));
    if (!res.ok && !data.error) {
      data.error = `HTTP ${res.status}`;
    }
    return { ok: res.ok, data };
  }

  function diagnosis({installation,connection,slot,updater}) {
    const lang=window.LootI18n.getLang();
    const tr=(en,ru,it)=>lang==='ru'?ru:lang==='it'?it:window.LootI18n.ui(en);
    const plugin={
      conflict:tr('Check loader compatibility','Проверьте совместимость загрузчиков','Verifica compatibilità dei loader'),
      paused:tr('Plugin paused','Плагин на паузе','Plugin in pausa'),
      locked:tr('Close the game and retry the plugin update','Закройте игру и повторите обновление плагина','Chiudi il gioco e riprova ad aggiornare il plugin'),
      failed:tr('Setup check failed','Проверка установки не пройдена','Verifica installazione non riuscita'),
      outdated:tr('Update the plugin in Setup','Обновите плагин в настройке','Aggiorna il plugin nella configurazione'),
      installed:tr('Plugin installed','Плагин установлен','Plugin installato'),
      missing:tr('Install the plugin in Setup','Установите плагин в настройке','Installa il plugin nella configurazione'),
    };
    const game={
      waiting:tr('Waiting for game data','Ожидание данных игры','In attesa dei dati di gioco'),
      live:tr('Receiving game data','Данные игры поступают','Dati di gioco ricevuti'),
      stale:tr('No game data for 10+ seconds','Нет данных игры более 10 секунд','Nessun dato di gioco da oltre 10 secondi'),
    };
    const save=slot==='unconfigured' ? tr('No save folder selected','Папка сохранений не выбрана','Cartella salvataggi non selezionata')
      : slot==='missing' ? tr('Save folder not found','Папка сохранений не найдена','Cartella salvataggi non trovata')
      : window.LootI18n.t('save_'+slot);
    const update=updater==='error' ? tr('Tracker update failed','Ошибка обновления трекера','Aggiornamento non riuscito')
      : updater==='idle' ? tr('Updater idle','Обновление не запущено','Aggiornamento inattivo')
      : updater==='unknown' ? tr('Update status unknown','Статус обновления неизвестен','Stato aggiornamento sconosciuto')
      : tr('Update in progress','Идёт обновление','Aggiornamento in corso');
    return [plugin[installation],game[connection],save,update].join(' · ');
  }

  function setOutput(text, isError = false) {
    const el = document.getElementById('vodka-output');
    if (!el) return;
    el.textContent = isError && typeof text==='string'
      ? text.split('\n').map(line=>line.startsWith('[ERROR] ') ? setupError(line.slice(8)) : line).join('\n')
      : text || '';
    el.classList.toggle('is-error', Boolean(isError));
    el.classList.remove('hidden');
  }

  // The wizard detects the host each time paths are saved. Deploy and
  // uninstall use the specific mode returned by the server.
  const setupMode = () => currentRuntimeMode === 'manual' ? 'manual' : 'auto';
  const runnerLabel = () => text('Game runner','Запуск игры');
  function applyRuntimeModeUI(mode) {
    currentRuntimeMode = ['larpcity','victory','manual','position'].includes(mode) ? mode : 'vodka';
    document.querySelectorAll('#runtime-mode-switcher [data-runtime-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-runtime-mode') === setupMode());
    });
    const labelEl = document.getElementById('label-runtime-dir');
    const vodkaInput = document.getElementById('input-vodka-dir');
    const saveInput = document.getElementById('input-save-dir');
    const deployBtn = document.getElementById('btn-vodka-deploy');

    labelEl.textContent = currentRuntimeMode==='manual'
      ? text('Runner with matching mods\\ScriptHookVI.dll','Папка запуска с совместимым mods\\ScriptHookVI.dll')
      : text('Game runner folder','Папка запуска игры');
    vodkaInput.placeholder = 'C:\\Games\\Runner';
    saveInput.placeholder = 'C:\\Games\\data\\7952987A';
    deployBtn.textContent = text('Install plugin','Установить плагин');
  }

  function setupError(message) {
    if (message==='Setup paths changed. Reopen Setup and verify the folders.') return window.LootI18n.t('setup_changed');
    if (message==='Converted Native runtime detected. Live tracking with the bundled ScriptHook VI is unverified for this mode. No files changed. The map and manual tracking remain available.')
      return text(message,'Обнаружен преобразованный режим Native. Работа встроенного ScriptHook VI здесь не подтверждена. Файлы не изменены. Карта и ручные отметки доступны.');
    if (['larp.exe','victory.exe / suspect.exe','vodka.exe / vodka-continued.exe / tequila.exe'].includes(message))
      return text('Choose the game runner folder or its bin folder.', 'Выберите папку запуска игры или её подпапку bin.');
    const proxyConflict = /^Conflicting runner proxy or loader: (.+)\. Unknown, incomplete or duplicate loader; no files changed\.$/.exec(message);
    if (proxyConflict) return text(
      'Unknown, incomplete or duplicate loader; no files changed. Check: ',
      'Неизвестный, неполный или дублирующий загрузчик; файлы не изменены. Проверьте: ') + proxyConflict[1];
    if (message==='Tracker configuration is locked. Close other tracker instances and retry; do not remove an active lock.')
      return text(message,'Настройки заблокированы. Закройте другие экземпляры трекера и повторите. Не удаляйте активную блокировку.');
    if (message==='Tracker configuration is already being updated. Retry after the operation finishes.')
      return text(message,'Настройки уже обновляются. Повторите после завершения операции.');
    if (message==='Select the parent runner folder with the existing mods folder.')
      return text(message,'Выберите родительскую папку запуска игры с существующей папкой mods.');
    if (message.startsWith('Shared ScriptHook VI loader detected: '))
      return text('Another ScriptHook VI loader is in the shared folder. Check ', 'В общей папке найден второй загрузчик ScriptHook VI. Проверьте ') + message.slice('Shared ScriptHook VI loader detected: '.length);
    if (message.startsWith('Detected ') && message.includes('No verified plugin loader'))
      return text('Game runner detected. No verified plugin loader. Use the manual map.', 'Программа запуска найдена. Совместимость загрузчика не подтверждена. Доступна карта с ручными отметками.');
    if (message==='Tracker configuration is invalid or unreadable. Original file preserved; no files changed. Check config.json.')
      return text(message,'Настройки повреждены или недоступны. Исходный файл сохранён; файлы не изменены. Проверьте config.json.');
    if (message.startsWith('Another loader location: '))
      return text('Another loader location detected at ', 'Обнаружен ещё один загрузчик: ') + message.slice('Another loader location: '.length);
    if (message.startsWith('Another tracker location: '))
      return text('Another tracker copy detected at ', 'Найдена другая копия трекера в ') + message.slice('Another tracker location: '.length);
    if (message==='Mods disabled. Check LARP_NO_MODS and the mods profile.')
      return text('Mods are disabled. Enable mods in the game runner and check the active profile.', 'Моды отключены. Включите их в настройках запуска игры и проверьте активный профиль.');
    if (message==='Custom LARP_MODS_DIR unsupported.')
      return text('Select the default mods folder in the game runner.', 'Выберите стандартную папку модов в настройках запуска игры.');
    const errors = {
      'Invalid launcher-config.json':'Проверьте формат и регистр имён параметров в launcher-config.json.',
      'Manual: expected one unknown hosted x64 runner.':'Для ручной установки выберите папку с одним совместимым 64-разрядным движком.',
      'Choose a folder with a supported game runner. For a compatible fork select existing SHVI.':'Укажите папку запуска игры. Для совместимого ответвления выберите установленный SHVI.',
      'Classic and Native engines detected. Confirm Classic in launcher-config.json.':'Найдены оба движка. Проверьте выбор Classic в launcher-config.json.',
      'Native: select the service folder with one installed VISE 1.2.1 host and default plugins.':'Выберите папку службы Native с установленным VISE 1.2.1 и стандартной папкой plugins.',
      'Native runtime unsupported.':'Для движка Native требуется отдельный адаптер.',
      'Native or unknown renderer unsupported.':'Укажите режим Classic или Normal в настройках запуска игры.',
      'Multiple runner cores. Select a separate installation.':'Найдено несколько движков. Укажите папку с одним движком.',
      'Manual: matching bundled ScriptHook VI and native table required.':'Требуются установленные ScriptHook VI и таблица нативов, совпадающие с комплектом трекера.',
      'Select the version-specific Classic engine folder under versions with matching ScriptHook VI.':'Укажите подпапку версии Classic в versions с совместимым ScriptHook VI.'
    };
    if (ru() && Object.hasOwn(errors,message)) return errors[message];
    const translated = window.LootI18n.ui(message);
    if (translated !== message) return translated;
    // Errors such as "Missing source: C:\file" carry a path after the fixed text.
    const cut = message.lastIndexOf(': ') + 2;
    return window.LootI18n.ui(message.slice(0,cut)) + message.slice(cut);
  }

  function renderBadges(detected, pluginSync = null) {
    const host = document.getElementById('vodka-status-pills');
    if (!host || !detected) return;
    const mode = detected.runtimeMode || currentRuntimeMode;
    const isLarp = mode === 'larpcity';
    const isVictory = mode === 'victory';
    const deploy = document.getElementById('btn-vodka-deploy');
    const pause = document.getElementById('btn-plugin-pause');
    const warning = document.getElementById('plugin-compatibility');
    const messages = [];
    if (detected.port?.reason) messages.push(setupError(detected.port.reason));
    if (mode==='position') {
      messages.push(text('Experimental VISE. Companion coordinates only.',
        'Экспериментальный VISE. Только координаты в Companion.'));
    } else if (detected.port?.capabilities?.liveTracking==='experimental-shvi') {
      messages.push(text('Experimental Native ScriptHook VI. Do not mix with VISE. Live gameplay has not been verified.',
        'Экспериментальный Native через ScriptHook VI. Не совмещайте с VISE. Работа в игре пока не подтверждена.'));
    } else if (detected.port?.profile && detected.port.profile!=='legacy') {
      messages.push(text('Hosted mode only. Live tracking has not been verified in game.',
        'Только обычный режим запуска. Трекинг в игре пока не проверен.'));
      if (!detected.saveDir && detected.port.saveRoot) messages.push(text('Check the save path: ','Проверьте путь к сохранениям: ')+detected.port.saveRoot);
    }
    if (detected.bridgeConflict) messages.push(text(
      'Another LootGoblinScriptHookVI.asi is already installed. No files replaced.',
      'Найден другой LootGoblinScriptHookVI.asi. Файлы не заменены.'));
    if (detected.proxyConflict) messages.push(text(
      'Installation blocked. Another loader owns xinput1_4.dll or VISE is incomplete. Restore the original VISE files before retrying.',
      'Установка остановлена. Найден чужой xinput1_4.dll или неполный VISE. Восстановите оригинальные файлы VISE.'));
    if (detected.customPlugins) messages.push(text(
      'This build supports only the default VISE plugins folder.',
      'Поддерживается только стандартная папка plugins в VISE.'));
    else if (detected.viaVise && mode!=='position') messages.push(text(
      'Experimental VISE mode keeps xinput1_4.dll and loads ScriptHook VI through VISE. Check plugins/shvi/shvi.log after restarting.',
      'Экспериментальный режим VISE сохраняет xinput1_4.dll и загружает ScriptHook VI через VISE. После перезапуска проверьте plugins/shvi/shvi.log.'));
    if (detected.menyoo) messages.push(text(
      'Possible Menyoo DX12 conflict. Crashes reported with the tracker plugin. Close the game and pause the plugin to test.',
      'Возможен конфликт с Menyoo DX12. Есть сообщения о вылетах. Закройте игру и приостановите плагин для проверки.'));
    if (detected.pluginPaused) messages.push(text(
      'Plugin paused. Save import remains available. Live position, pickups and GPS require the plugin.',
      'Плагин на паузе. Импорт сохранений доступен. Для позиции игрока, подбора в реальном времени и GPS включите плагин.'));
    warning.textContent = messages.join(' ');
    warning.hidden = !messages.length;
    deploy.dataset.vise = String(!!detected.viaVise && mode!=='position');
    deploy.disabled = !!(!detected.port?.canInstall || detected.bridgeConflict || detected.proxyConflict || detected.customPlugins || detected.pluginPaused);
    deploy.dataset.blocked = String(deploy.disabled);
    deploy.textContent = detected.viaVise ? text('Install via VISE','Установить через VISE') :
      text('Install plugin','Установить плагин');
    pause.hidden = !detected.asiInstalled && !detected.pluginPaused;
    pause.dataset.paused = String(detected.pluginPaused);
    pause.textContent = detected.pluginPaused ? text('Resume plugin','Включить плагин') :
      text('Pause plugin','Приостановить плагин');
    const lockedPending = Boolean(pluginSync && pluginSync.status === 'locked');
    const asiWarnText = detected.asiInstalled && detected.pluginOutdated
      ? (lockedPending
        ? text('Auto-update pending (close game)', 'Ожидает обновления (закройте игру)')
        : text('Outdated — click Install Plugin!', 'Устарел — нажмите «Установить плагин»'))
      : undefined;
    const pills = mode==='position'
      ? [
          { label: runnerLabel(), ok: detected.port?.canInstall },
          { label: detected.port?.loader || 'VISE', ok: detected.port?.canInstall },
          { label: 'LootGoblinPosition.asi', ok: detected.asiInstalled && !detected.pluginOutdated, warnText: asiWarnText },
        ]
      : isLarp
      ? [
          { label: runnerLabel(), ok: detected.larpExeExists },
          { label: detected.viaVise ? 'VISE' : 'xinput1_4.dll', ok: detected.proxyDllInstalled || detected.viaVise },
          { label: 'ScriptHookVI.dll', ok: detected.shviDllInstalled },
          { label: 'auto_tracker.asi', ok: detected.asiInstalled && !detected.pluginOutdated, warnText: asiWarnText },
        ]
      : isVictory
        ? [
            { label: runnerLabel(), ok: detected.victoryExeExists },
            ...(detected.runnerLayout
              ? [{ label: detected.viaVise ? 'VISE' : 'xinput1_4.dll', ok: detected.proxyDllInstalled || detected.viaVise }]
              : [{ label: text('mods\\ layout', 'папка mods\\'), ok: !detected.runnerLayout && detected.victoryExeExists }]),
            { label: 'ScriptHookVI.dll', ok: detected.shviDllInstalled },
            { label: 'auto_tracker.asi', ok: detected.asiInstalled && !detected.pluginOutdated, warnText: asiWarnText },
          ]
        : [
            { label: runnerLabel(), ok: detected.port?.canInstall },
            { label: 'ScriptHookVI.dll', ok: detected.shviDllInstalled },
            { label: 'auto_tracker.asi', ok: detected.asiInstalled && !detected.pluginOutdated, warnText: asiWarnText },
            ...(detected.vodkaExeExists ? [{ label: 'VISE .luau', ok: detected.viseInstalled }] : []),
            { label: text('Mod loading','Загрузка модов'), ok: !detected.larpNoMods, warnText: detected.larpNoMods ? window.LootI18n.ui('BLOCKED (=1)') : 'OK' },
          ];
    host.replaceChildren(...pills.map(p=>{
      const pill=document.createElement('span');
      pill.className='status-pill '+(p.ok?'pill-ok':'pill-warn');
      const state=document.createElement('strong');
      const runner=p.label===runnerLabel();
      state.textContent=p.warnText || (runner
        ? p.ok ? text('Detected','Обнаружен') : text('Check folder','Проверьте папку')
        : p.ok ? text('Installed','Установлено') : text('Not installed','Нет'));
      pill.append(p.label+': ',state);
      return pill;
    }));
  }

  function updateMockButton(running) {
    const btn = document.getElementById('btn-mock-toggle');
    if (!btn) return;
    btn.classList.toggle('btn-demo-active', Boolean(running));
    btn.dataset.i18n = running ? 'btn_demo_stop' : 'btn_demo';
    btn.textContent = window.LootI18n.t(btn.dataset.i18n);
    btn.title = running
      ? text('Stop simulated Leonida player telemetry', 'Остановить демо-телеметрию игрока по Леониде')
      : text('Start simulated Leonida player telemetry', 'Запустить демо-телеметрию игрока по Леониде');
  }

  function showSaveStatus(status) {
    const label = document.getElementById('save-import-status');
    if (label) label.textContent = window.LootI18n.t('save_' + (status || 'waiting'));
  }

  async function refreshVodkaConfig() {
    const { ok, data } = await apiJson('/api/vodka/config');
    if (!ok) return null;
    showSaveStatus(data.importStatus);
    updateMockButton(Boolean(data.mockRunning));
    const betaChk = document.getElementById('chk-beta-updates');
    if (betaChk && data.config) {
      betaChk.checked = Boolean(data.config.betaChannel);
    }
    const obsInput = document.getElementById('obs-overlay-url');
    if (obsInput) {
      obsInput.value = `${window.location.origin}/overlay`;
    }
    const notifUrlInput = document.getElementById('notif-overlay-url');
    if (notifUrlInput) {
      notifUrlInput.value = `${window.location.origin}/notifications`;
    }
    const mapOvInput = document.getElementById('map-overlay-url');
    if (mapOvInput) {
      mapOvInput.value = `${window.location.origin}/map-overlay`;
    }
    const colInput = document.getElementById('collection-url');
    if (colInput) {
      colInput.value = `${window.location.origin}/collection`;
    }
    const notifRes = await apiJson('/api/notifications/config');
    if (notifRes.ok && notifRes.data && notifRes.data.config) {
      const nc = notifRes.data.config;
      const en = document.getElementById('chk-notif-enabled');
      const snd = document.getElementById('chk-notif-sound');
      const cmp = document.getElementById('chk-notif-complete');
      const pos = document.getElementById('sel-notif-position');
      const sz = document.getElementById('sel-notif-size');
      const dur = document.getElementById('sel-notif-duration');
      if (en) en.checked = Boolean(nc.enabled);
      if (snd) snd.checked = Boolean(nc.sound);
      if (cmp) cmp.checked = Boolean(nc.collectionComplete);
      if (pos && nc.position) pos.value = nc.position;
      if (sz && nc.size) sz.value = nc.size;
      if (dur && nc.durationMs) dur.value = String(nc.durationMs);
    }
    return data;
  }

  async function openPhoneModal() {
    const modal = document.getElementById('qr-modal');
    if (!modal) return;
    modal.classList.remove('hidden');

    const { ok, data } = await apiJson('/api/network');
    const urlEl = document.getElementById('phone-lan-url');
    const listEl = document.getElementById('phone-lan-list');
    const qrImg = document.getElementById('phone-qr-img');
    if (!ok) return;

    const primary = data.primaryLanUrl || data.localUrl || window.location.href;
    if (urlEl) {
      urlEl.textContent = primary;
      urlEl.href = primary;
    }
    if (qrImg) {
      const qr = window.qrcode(0, 'M');
      qr.addData(primary);
      qr.make();
      qrImg.src = qr.createDataURL(6, 24);
    }
    if (listEl) {
      listEl.textContent = '';
      const appendItem = (urlText, labelText) => {
        const li = document.createElement('li');
        const code = document.createElement('code');
        code.textContent = urlText || '';
        const span = document.createElement('span');
        span.className = 'muted';
        span.textContent = ` (${labelText})`;
        li.append(code, span);
        listEl.appendChild(li);
      };
      if (Array.isArray(data.lan) && data.lan.length > 0) {
        for (const item of data.lan) {
          appendItem(item.url, item.iface || 'LAN');
        }
      } else {
        appendItem(data.localUrl, 'localhost only');
      }
    }
  }

  function initVodkaUI() {
    if (!['localhost', '127.0.0.1'].includes(window.location.hostname)) return;
    document.getElementById('btn-connect-saves')?.addEventListener('click', async event => {
      if (!window.confirm(window.LootI18n.t('save_consent'))) return;
      const button = event.currentTarget;
      button.disabled = true;
      showSaveStatus('loading');
      try {
        const { ok, data } = await apiJson('/api/saves/connect', {
          method: 'POST', headers: { 'X-Save-Import': 'connect' }
        });
        showSaveStatus(ok && data.ok ? data.importStatus : 'error');
      } catch {
        showSaveStatus('error');
      } finally {
        button.disabled = false;
      }
    });
    const setupBtn = document.getElementById('btn-vodka-setup');
    const setupModal = document.getElementById('vodka-modal');
    const setupClose = document.getElementById('btn-vodka-close');
    const phoneBtn = document.getElementById('btn-phone-qr');
    const phoneModal = document.getElementById('qr-modal');
    const phoneClose = document.getElementById('btn-qr-close');
    const mockBtn = document.getElementById('btn-mock-toggle');

    const next = document.getElementById('btn-vodka-save');
    const back = document.getElementById('wizard-back');
    const note = document.getElementById('wizard-status');
    const profile = document.getElementById('profile-sync');
    const sync = document.getElementById('wizard-sync');
    const output = document.getElementById('vodka-output');
    const fields = ['vodka','game','save'].map(name=>document.getElementById('input-'+name+'-dir'));
    const readPaths = () => ({runtimeMode:setupMode(), vodkaDir:fields[0].value.trim(),
      gameDir:fields[1].value.trim(), saveDir:fields[2].value.trim()});
    let step = 0, saved = '', autoSearch = false, busy = false, pluginReady = false, timer;
    const dirty = () => saved && saved !== JSON.stringify(readPaths());
    const selection = () => ({...JSON.parse(saved),runtimeMode:resolvedMode,savedSelection:true});
    const canAct = () => !busy && saved && !dirty();
    function rememberConfig(config) {
      const d=config?.detected;
      if (d) {
        resolvedMode=d.runtimeMode;
        applyRuntimeModeUI(resolvedMode);
        fields[0].value=d.vodkaDir;
        fields[1].value=d.gameDir;
        fields[2].value=savedDirectory=d.saveDir;
        renderBadges(d,config.pluginSync);
      }
      saved=d ? JSON.stringify(readPaths()) : '';
      autoSearch=!!d && !savedDirectory && !config.config?.saveDiscoveryDisabled;
      pluginReady=ready(d);
    }
    const ready = d => Boolean(
      d && d.port?.canInstall && d.asiInstalled && !d.pluginOutdated && (d.shviDllInstalled || d.port?.profile==='position') && (
        d.runtimeMode === 'larpcity'
          ? d.larpExeExists && (d.proxyDllInstalled || d.viaVise)
          : d.runtimeMode === 'victory'
            ? d.victoryExeExists && (!d.runnerLayout || d.proxyDllInstalled || d.viaVise)
            : d.port?.canInstall && !d.larpNoMods
      )
    );
    function refreshControls() {
      back.disabled = busy || step === 0;
      const deploy=document.getElementById('btn-vodka-deploy');
      deploy.disabled=!canAct() || deploy.dataset.blocked==='true';
      for (const id of ['btn-plugin-pause','btn-vodka-uninstall','btn-vodka-diagnose']) {
        document.getElementById(id).disabled=!canAct();
      }
      next.disabled = busy || (!saved && step < 3);
      next.textContent = step === 1 ? text('Save & next','Сохранить и далее') :
        step === 2 && !pluginReady ? text('Skip for now','Пропустить') :
        step >= 3 ? text('Done','Готово') : text('Next','Далее');
      note.textContent = busy ? text('Checking…','Проверка…') :
        dirty() ? text('Unsaved changes','Есть изменения') :
        !saved ? text('Settings unavailable','Настройки недоступны') :
        !fields[0].value ? text('Paths required','Укажите пути') :
        step===2 && !pluginReady ? text('Plugin not ready','Плагин не готов') :
        autoSearch ? text('Auto-detect saves','Автопоиск сохранений') :
        !savedDirectory ? text('No save folder','Нет папки сохранений') : text('Paths saved','Пути сохранены');
      for (const tab of setupModal.querySelectorAll('[data-step]')) {
        const n = Number(tab.dataset.step);
        tab.disabled = busy || ([2,3].includes(n) && (!fields[0].value || !saved || !!dirty()));
        tab.setAttribute('aria-current',n===step?'step':'false');
      }
    }
    const settingsBtn = document.getElementById('btn-open-settings');
    let setupOpener = setupBtn;
    const updateSetupTitle = (n) => {
      const titleEl = document.getElementById('vodka-modal-title');
      if (titleEl) titleEl.textContent = n === 4 ? text('Settings', 'Настройки') : text('Setup', 'Настройка');
    };
    async function loadNativeKeys() {
      const card = document.getElementById('native-keys');
      if (!['localhost','127.0.0.1'].includes(location.hostname)) {
        card.hidden = true;
        return;
      }
      const tr = (en,ru,it) => ({ru,it})[window.LootI18n.getLang()] || window.LootI18n.ui(en);
      const title = document.createElement('strong');
      title.textContent = window.LootI18n.t('overlay_keyboard');
      const status = document.createElement('span');
      status.setAttribute('role','status');
      card.replaceChildren(title,status);
      const {ok,data} = await apiJson('/api/overlay/state');
      if (!card.contains(title)) return;
      if (!ok || !data.keyboard) {
        status.textContent = tr('Unavailable','Недоступно','Non disponibile');
        return;
      }
      const {defaults,options} = data.keyboard;
      const fields = {
        gpsKey:'GPS', markKey:tr('Toggle Found','Отметка находки','Segna come trovato'),
        menuKey:tr('Filter menu','Меню фильтров','Menu filtri'),
        delayLessKey:tr('Delay −5 ms','Задержка −5 мс','Ritardo −5 ms'),
        delayMoreKey:tr('Delay +5 ms','Задержка +5 мс','Ritardo +5 ms'),
      };
      const grid = document.createElement('div');
      grid.className = 'notif-settings-grid';
      const selects = {};
      for (const [name, caption] of Object.entries(fields)) {
        const label = document.createElement('label');
        label.className = 'notif-field';
        label.textContent = caption;
        const select = selects[name] = document.createElement('select');
        select.className = 'select-input select-sm';
        select.id = 'native-' + name;
        for (const code of options) {
          const key = code === 0 ? tr('Off','Выкл.','Disattivato') : code === 219 ? '[' : code === 221 ? ']' :
            code >= 112 ? 'F' + (code-111) : String.fromCharCode(code);
          select.add(new Option(key,code));
        }
        select.value = data.config[name];
        label.append(select);
        grid.append(label);
      }
      const actions = document.createElement('div');
      actions.className = 'setup-actions-row';
      const save = document.createElement('button'), reset = document.createElement('button');
      save.type = reset.type = 'button';
      save.className = reset.className = 'btn btn-sm';
      save.id = 'native-keys-save';
      reset.id = 'native-keys-reset';
      save.textContent = tr('Save keys','Сохранить клавиши','Salva tasti');
      reset.textContent = tr('Defaults','По умолчанию','Predefiniti');
      const values = () => Object.fromEntries(Object.entries(selects).map(([k,s])=>[k,Number(s.value)]));
      function validate() {
        const enabled = Object.values(values()).filter(Boolean);
        save.disabled = new Set(enabled).size !== enabled.length;
        status.textContent = save.disabled ? tr('Key already in use','Клавиша уже занята','Tasto già in uso') : '';
      }
      grid.onchange = validate;
      reset.onclick = () => {
        for (const [name,select] of Object.entries(selects)) select.value = defaults[name];
        validate();
      };
      save.onclick = async () => {
        save.disabled = reset.disabled = grid.inert = true;
        const result = await apiJson('/api/overlay/config',{method:'POST',body:JSON.stringify(values())});
        save.disabled = reset.disabled = grid.inert = false;
        status.textContent = result.ok ? tr('Saved','Сохранено','Salvato') :
          tr('Could not save','Не удалось сохранить','Salvataggio non riuscito');
      };
      actions.append(save,reset,status);
      card.append(grid,actions);
    }
    function page(n) {
      if (n === 4) void loadNativeKeys();
      step=n;
      updateSetupTitle(n);
      output.classList.add('hidden');
      for (const pane of setupModal.querySelectorAll('[data-page]')) pane.hidden = Number(pane.dataset.page)!==n;
      setupModal.querySelector('.modal-body').scrollTop=0;
      sync.checked=profile.checked;
      refreshControls();
      clearInterval(timer);
      if (step === 3) {
        const refresh = async () => {
          if (document.getElementById('btn-connect-saves').disabled) return;
          const {ok,data} = await apiJson('/api/vodka/config');
          if (step===3) showSaveStatus(ok ? data.importStatus : 'error');
        };
        refresh();
        timer=setInterval(refresh,5000);
      }
    }
    function closeSetup() {
      if (busy || (dirty() && !window.confirm(text('Discard unsaved folder changes?', 'Отменить несохранённые изменения путей?')))) return;
      clearInterval(timer);
      setupModal.classList.add('hidden');
      (setupOpener || setupBtn)?.focus();
    }
    async function openSetupModal(initialStep = 0, opener = setupBtn) {
      if (busy) return;
      setupOpener = opener || setupBtn;
      setupModal.classList.remove('hidden');
      for (const el of setupModal.querySelectorAll('[data-wiz]')) el.textContent = text(...wizardText[el.dataset.wiz]);
      document.getElementById('btn-vodka-diagnose').textContent = window.LootI18n.t('btn_diagnose');
      document.getElementById('btn-update-mapdata').textContent = window.LootI18n.t('btn_update_mapdata');
      busy=true;
      page(initialStep);
      setupModal.querySelector('.modal-body').inert=true;
      const config = await refreshVodkaConfig();
      setupModal.querySelector('.modal-body').inert=false;
      busy=false;
      rememberConfig(config);
      refreshControls();
      if (!config) setOutput(text('Could not load settings. Reopen Setup.', 'Не удалось загрузить настройки. Откройте окно заново.'),true);
    }
    setupBtn.addEventListener('click', () => void openSetupModal(0, setupBtn));
    settingsBtn?.addEventListener('click', () => void openSetupModal(4, settingsBtn));
    setupClose.addEventListener('click',closeSetup);
    setupModal.addEventListener('click', e => { if (e.target===setupModal) closeSetup(); });
    setupModal.addEventListener('keydown', e => { if (e.key==='Escape') closeSetup(); });
    for (const tab of setupModal.querySelectorAll('[data-step]')) tab.addEventListener('click',()=>page(Number(tab.dataset.step)));
    back.addEventListener('click',()=>page(step===4?0:step-1));
    sync.addEventListener('change',()=>{ if (sync.checked!==profile.checked) profile.click(); });
    function runnerChanged() {
      if (!saved || !savedDirectory || fields[2].value.trim()!==savedDirectory) return;
      const previous=JSON.parse(saved);
      if (previous.vodkaDir!==fields[0].value.trim() || previous.runtimeMode!==setupMode())
        fields[2].value='';
    }
    fields[0].addEventListener('input',runnerChanged);
    fields[0].addEventListener('change',runnerChanged);
    for (const field of fields) field.addEventListener('input',refreshControls);
    next.addEventListener('click',async () => {
      if (busy) return;
      if (step>=3) return closeSetup();
      if (step!==1) return page(step+1);
      const paths = readPaths();
      busy=true;
      refreshControls();
      setupModal.querySelector('.modal-body').inert=true;
      const patch = {...paths,setupStep:'paths'};
      // An explicit empty saveDir disables discovery. Preserve it for untouched auto mode.
      if (autoSearch && !paths.saveDir) delete patch.saveDir;
      const {ok,data} = await apiJson('/api/vodka/config',{method:'POST',
        body:JSON.stringify(patch)});
      busy=false;
      setupModal.querySelector('.modal-body').inert=false;
      if (!ok || !data.ok) {
        const errors = {
          gameDir:text('Game folder not found.', 'Папка игры не найдена.'),
          saveDir:text('Save folder not found.', 'Папка сохранений не найдена.')
        };
        setOutput(errors[data.error] || (data.error && setupError(data.error)) || text('Save failed','Ошибка сохранения'), true);
        refreshControls();
        return;
      }
      rememberConfig(data);
      showSaveStatus(data.importStatus);
      page(2);
    });

    if (phoneBtn) {
      phoneBtn.addEventListener('click', openPhoneModal);
    }
    if (phoneClose && phoneModal) {
      phoneClose.addEventListener('click', () => phoneModal.classList.add('hidden'));
    }
    if (phoneModal) {
      phoneModal.addEventListener('click', (e) => {
        if (e.target === phoneModal) phoneModal.classList.add('hidden');
      });
    }

    const copyUrlBtn = document.getElementById('btn-copy-lan-url');
    if (copyUrlBtn) {
      copyUrlBtn.addEventListener('click', async () => {
        const urlEl = document.getElementById('phone-lan-url');
        if (!urlEl || !urlEl.textContent) return;
        try {
          await navigator.clipboard.writeText(urlEl.textContent);
          copyUrlBtn.textContent = window.LootI18n.t('btn_copied');
          setTimeout(() => {
            copyUrlBtn.textContent = window.LootI18n.t('btn_copy_url');
          }, 1500);
        } catch {
          // ignore
        }
      });
    }

    // Instant In-App Folder Picker + optional native Windows Dialog
    let fpState = {
      targetId: '',
      title: 'Select Folder',
      currentDir: '',
      parentDir: '',
    };

    const fpModal = document.getElementById('folder-picker-modal');
    const fpTitle = document.getElementById('folder-picker-title');
    const fpDrives = document.getElementById('fp-drives');
    const fpPathInput = document.getElementById('fp-path-input');
    const fpCurrentBadges = document.getElementById('fp-current-badges');
    const fpList = document.getElementById('fp-list');
    const fpUpBtn = document.getElementById('btn-fp-up');

    async function loadFolderPickerDir(dirPath) {
      if (!fpList) return;
      fpList.textContent = text('Loading folders…','Загрузка папок…');
      const q = dirPath ? `?dir=${encodeURIComponent(dirPath)}` : '';
      const { ok, data } = await apiJson(`/api/vodka/list-dirs${q}`);
      if (!ok || !data || !data.ok) {
        fpList.textContent = text('Cannot open folder. ','Не удалось открыть папку. ') + (data?.error || '');
        return;
      }
      fpState.currentDir = data.currentDir || '';
      fpState.parentDir = data.parentDir || '';
      if (fpPathInput) fpPathInput.value = fpState.currentDir;
      if (fpUpBtn) fpUpBtn.disabled = !fpState.parentDir;

      if (fpDrives) {
        const items = [
          ...(data.drives || []).map((d) => ({ label: `💾 ${d}`, path: d })),
          ...(data.shortcuts || []).map((s) => ({ label: `★ ${window.LootI18n.ui(s.label)}`, path: s.path })),
        ];
        fpDrives.innerHTML = '';
        for (const it of items) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = `fp-drive-chip${fpState.currentDir.toLowerCase() === it.path.toLowerCase() ? ' is-active' : ''}`;
          b.textContent = it.label;
          b.addEventListener('click', () => loadFolderPickerDir(it.path));
          fpDrives.appendChild(b);
        }
      }

      if (fpCurrentBadges) {
        const badges = Array.isArray(data.currentBadges) ? data.currentBadges : [];
        fpCurrentBadges.textContent = badges.length ? '' :
          text('Open a subfolder or select this folder.', 'Откройте вложенную папку или выберите текущую.');
        for (const badge of badges) {
          const label = document.createElement('span');
          label.className = 'fp-badge';
          label.textContent = '✓ ' + window.LootI18n.ui(badge);
          fpCurrentBadges.appendChild(label);
        }
      }

      const dirs = Array.isArray(data.dirs) ? data.dirs : [];
      if (!dirs.length) {
        fpList.textContent = data.error || text('No subfolders here.','Вложенных папок нет.');
        return;
      }
      fpList.innerHTML = '';
      for (const d of dirs) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'fp-row';
        const left = document.createElement('span');
        left.className = 'fp-row-name';
        left.textContent = `📁 ${d.name}`;
        row.appendChild(left);
        if (Array.isArray(d.badges) && d.badges.length) {
          const right = document.createElement('span');
          right.className = 'fp-row-badges';
          for (const bg of d.badges) {
            const chip = document.createElement('span');
            chip.className = 'fp-badge';
            chip.textContent = window.LootI18n.ui(bg);
            right.appendChild(chip);
          }
          row.appendChild(right);
        }
        row.addEventListener('click', () => loadFolderPickerDir(d.path));
        fpList.appendChild(row);
      }
    }

    function openFolderPicker(targetId, title, initialPath) {
      if (!fpModal) return;
      fpState.targetId = targetId;
      const names = {
        'input-vodka-dir': text('Runner folder','Папка раннера'),
        'input-save-dir': text('Story saves · 7952987A','Сюжетные сохранения · 7952987A'),
        'input-game-dir': text('Game folder','Папка игры'),
      };
      fpState.title = names[targetId] || title || text('Select Folder','Выберите папку');
      fpUpBtn.textContent = text('↑ Up','↑ Вверх');
      document.getElementById('btn-fp-go').textContent = text('Go','Перейти');
      document.getElementById('btn-fp-native').textContent = text('Windows Dialog','Окно Windows');
      document.getElementById('btn-fp-cancel').textContent = text('Cancel','Отмена');
      document.getElementById('btn-fp-select').textContent = window.LootI18n.t('fp_select_folder');
      if (fpTitle) fpTitle.textContent = fpState.title;
      fpModal.classList.remove('hidden');
      loadFolderPickerDir(initialPath || '');
    }

    function closeFolderPicker() {
      if (fpModal) fpModal.classList.add('hidden');
    }

    document.getElementById('btn-fp-close')?.addEventListener('click', closeFolderPicker);
    document.getElementById('btn-fp-cancel')?.addEventListener('click', closeFolderPicker);
    if (fpModal) {
      fpModal.addEventListener('click', (e) => {
        if (e.target === fpModal) closeFolderPicker();
      });
    }
    fpUpBtn?.addEventListener('click', () => {
      if (fpState.parentDir) loadFolderPickerDir(fpState.parentDir);
    });
    document.getElementById('btn-fp-go')?.addEventListener('click', () => {
      if (fpPathInput) loadFolderPickerDir(fpPathInput.value);
    });
    fpPathInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        loadFolderPickerDir(fpPathInput.value);
      }
    });
    document.getElementById('btn-fp-select')?.addEventListener('click', () => {
      const input = document.getElementById(fpState.targetId);
      const chosen = (fpPathInput && fpPathInput.value.trim()) || fpState.currentDir;
      if (input && chosen) {
        input.value = chosen;
        refreshControls();
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
      closeFolderPicker();
    });
    const nativeBtn = document.getElementById('btn-fp-native');
    nativeBtn?.addEventListener('click', async () => {
      nativeBtn.disabled = true;
      const prev = nativeBtn.textContent;
      nativeBtn.textContent = text('Opening…','Открытие…');
      const { data } = await apiJson('/api/vodka/browse', {
        method: 'POST',
        body: JSON.stringify({ title: fpState.title, initialPath: fpState.currentDir }),
      });
      nativeBtn.disabled = false;
      nativeBtn.textContent = prev;
      if (data && data.path) {
        const input = document.getElementById(fpState.targetId);
        if (input) {
          input.value = data.path;
          input.dispatchEvent(new Event('input',{bubbles:true}));
        }
        refreshControls();
        closeFolderPicker();
      }
    });

    // Browse buttons open the instant in-app folder picker cleanly
    document.querySelectorAll('[data-browse-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.getAttribute('data-browse-target');
        const title = btn.getAttribute('data-browse-title') || 'Select folder';
        const input = document.getElementById(targetId);
        openFolderPicker(targetId, title, input ? input.value : '');
      });
    });

    // Runtime mode switcher (VODKA vs LARPCity)
    document.querySelectorAll('#runtime-mode-switcher [data-runtime-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.getAttribute('data-runtime-mode') || 'vodka';
        if (nextMode === setupMode()) return;
        applyRuntimeModeUI(nextMode === 'manual' ? 'manual' : resolvedMode === 'manual' ? 'vodka' : resolvedMode);
        runnerChanged();
        refreshControls();
      });
    });

    const pauseBtn = document.getElementById('btn-plugin-pause');
    pauseBtn.addEventListener('click',async () => {
      if (!canAct() || !window.confirm(text('Close the game first. Change the plugin state for the next launch?',
        'Сначала закройте игру. Изменить состояние плагина для следующего запуска?'))) return;
      const paused = pauseBtn.dataset.paused !== 'true';
      busy=true;
      refreshControls();
      const {ok,data} = await apiJson('/api/vodka/plugin-pause',{method:'POST',body:JSON.stringify({...selection(),paused})});
      busy=false;
      if (ok && data.env) {
        pluginReady=ready(data.env.detected);
        renderBadges(data.env.detected);
        output.classList.add('hidden');
      } else setOutput(setupError(data.error || 'Setup failed'),true);
      refreshControls();
    });

    // One-click Install Plugin to VODKA or LARPCity
    const deployBtn = document.getElementById('btn-vodka-deploy');
    if (deployBtn) {
      deployBtn.addEventListener('click', async () => {
        if (!canAct()) return;
        const useVise = deployBtn.dataset.vise === 'true';
        if (useVise && !window.confirm(text('Install experimental ScriptHook VI support in VISE plugins?',
          'Установить экспериментальную поддержку ScriptHook VI в папку plugins VISE?'))) return;
        busy=true;
        refreshControls();
        deployBtn.disabled = true;
        setOutput(currentRuntimeMode==='position' ? 'LootGoblinPosition.asi…' : text(
          'Installing auto_tracker.asi…',
          'Установка auto_tracker.asi…'
        ));
        const { ok, data } = await apiJson('/api/vodka/deploy', {
          method: 'POST',
          body: JSON.stringify({ ...selection(), mode: 'all', useVise }),
        });
        busy=false;
        deployBtn.disabled = false;
        if (data && data.env && data.env.detected) {
          pluginReady=ready(data.env.detected);
          renderBadges(data.env.detected);
        }
        refreshControls();
        setOutput(data.output || (data.error && setupError(data.error)) || (ok && data.ok ? text('Plugin installed!', 'Плагин установлен!') : text('Deploy failed', 'Ошибка установки')), !ok || !data.ok);
      });
    }

    // One-click Diagnostics
    const diagBtn = document.getElementById('btn-vodka-diagnose');
    if (diagBtn) {
      diagBtn.addEventListener('click', async () => {
        if (!canAct()) return;
        busy=true;
        refreshControls();
        setOutput(text(
          'Checking runner and plugin…',
          'Проверка раннера и плагина…'
        ));
        const { ok, data } = await apiJson('/api/vodka/diagnose', {
          method: 'POST',
          body: JSON.stringify(selection()),
        });
        busy=false;
        refreshControls();
        const report=data.summary ? diagnosis(data.summary) : '';
        const failed=!ok || data.ok!==true || ['locked','conflict','failed','missing'].includes(data.summary?.installation)
          || ['decode_error','error','missing'].includes(data.summary?.slot) || data.summary?.updater==='error';
        const detail=data.output || (data.error && setupError(data.error)) || (failed ? text('Diagnostics failed.', 'Ошибка диагностики.') :
          text('Diagnostics complete.', 'Диагностика завершена.'));
        setOutput([report,detail].filter(Boolean).join('\n\n'), failed);
      });
    }

    // One-click Update Map Data
    const updateDataBtn = document.getElementById('btn-update-mapdata');
    if (updateDataBtn) {
      updateDataBtn.addEventListener('click', async () => {
        updateDataBtn.disabled = true;
        setOutput(text(
          'Checking GitHub for latest map data, screenshots & hashes…',
          'Проверка обновлений карты, фото и хэшей на GitHub…'
        ));
        const { ok, data } = await apiJson('/api/data/update', {
          method: 'POST',
          body: JSON.stringify({}),
        });
        updateDataBtn.disabled = false;
        const suffix = data && data.updated
          ? text('\n\nReload the page (Ctrl+F5) to display updated markers.', '\n\nПерезагрузите страницу (Ctrl+F5), чтобы увидеть обновлённые точки.')
          : text('\n\nAll map data is already up to date.', '\n\nВсе данные карты уже актуальны.');
        setOutput((data.output || data.error || text('Update check complete.', 'Проверка завершена.')) + suffix, !ok);
      });
    }

    // Upload ViceTrace.log right from browser
    const vtInput = document.getElementById('file-vicetrace');
    if (vtInput) {
      vtInput.addEventListener('change', async () => {
        const file = vtInput.files && vtInput.files[0];
        if (!file) return;
        setOutput(text(`Parsing ${file.name}…`, `Чтение ${file.name}…`));
        const content = await file.text();
        const { ok, data } = await apiJson('/api/vodka/vicetrace', {
          method: 'POST',
          body: JSON.stringify({ content }),
        });
        vtInput.value = '';
        setOutput(
          data.output || data.error || (ok ? text('ViceTrace.log parsed & pickup natives updated!', 'ViceTrace.log обработан!') : text('Parse failed', 'Ошибка чтения')),
          !ok || !data.ok
        );
      });
    }

    const checkAppBtn = document.getElementById('btn-check-app-update');
    if (checkAppBtn) {
      checkAppBtn.addEventListener('click', async () => {
        checkAppBtn.disabled = true;
        setOutput(text('Checking GitHub Releases for LootGoblin Tracker updates…', 'Проверка обновлений LootGoblin Tracker на GitHub…'));
        const { ok, data } = await apiJson('/api/app/update-check?force=1');
        checkAppBtn.disabled = false;
        if (!ok || !data) {
          setOutput(text('Failed to query local update-check endpoint.', 'Не удалось выполнить запрос проверки обновлений.'), true);
          return;
        }
        window.dispatchEvent(new CustomEvent('lootgoblin:recheck-updates', { detail: data }));
        const ch = data.betaChannel ? text('Beta + Stable', 'Бета + Стабильные') : text('Stable Only', 'Только стабильные');
        if (data.error) {
          setOutput(
            `${text('Current version', 'Текущая версия')}: v${data.currentVersion} (${ch})\nGitHub unreachable: ${data.error}\nReleases: ${data.releaseUrl}`,
            true
          );
        } else if (data.updateAvailable) {
          setOutput(
            `${text('Update available', 'Доступно обновление')}: v${data.latestVersion} (${text('current', 'установлена')}: v${data.currentVersion}, ${ch})\n${text('Click "⬆ Update" in the top bar to download & install locally.', 'Нажмите «⬆ Обновить» в верхней панели.')}\nRelease: ${data.releaseUrl}`
          );
          if (typeof window.openAppUpdateModal === 'function') {
            window.openAppUpdateModal(data);
          }
        } else {
          setOutput(text(
            `Up to date! Installed: v${data.currentVersion} (latest on GitHub: v${data.latestVersion}, channel: ${ch}).`,
            `Установлена актуальная версия: v${data.currentVersion} (на GitHub: v${data.latestVersion}, канал: ${ch}).`
          ));
        }
      });
    }

    const betaChk = document.getElementById('chk-beta-updates');
    if (betaChk) {
      betaChk.addEventListener('change', async () => {
        const { ok } = await apiJson('/api/vodka/config', {
          method: 'POST',
          body: JSON.stringify({ betaChannel: Boolean(betaChk.checked) }),
        });
        if (ok) {
          setOutput(text(
            `Update channel saved: ${betaChk.checked ? 'Beta + Stable' : 'Stable Only'}`,
            `Канал обновлений сохранён: ${betaChk.checked ? 'Бета + Стабильные' : 'Только стабильные'}`
          ));
          window.dispatchEvent(new CustomEvent('lootgoblin:recheck-updates'));
        }
      });
    }

    const copyObsBtn = document.getElementById('btn-copy-obs-url');
    if (copyObsBtn) {
      copyObsBtn.addEventListener('click', () => {
        const obsInput = document.getElementById('obs-overlay-url');
        const val = obsInput ? obsInput.value : `${window.location.origin}/overlay`;
        navigator.clipboard?.writeText(val).catch(() => {});
        copyObsBtn.textContent = window.LootI18n.t('btn_copied');
        setTimeout(() => { copyObsBtn.textContent = window.LootI18n.t('btn_copy'); }, 1200);
      });
    }

    const saveNotifConfig = async () => {
      const patch = {
        enabled: Boolean(document.getElementById('chk-notif-enabled')?.checked),
        sound: Boolean(document.getElementById('chk-notif-sound')?.checked),
        collectionComplete: Boolean(document.getElementById('chk-notif-complete')?.checked),
        position: document.getElementById('sel-notif-position')?.value || 'top-right',
        size: document.getElementById('sel-notif-size')?.value || 'medium',
        durationMs: Number(document.getElementById('sel-notif-duration')?.value || 5000),
      };
      const { ok } = await apiJson('/api/notifications/config', {
        method: 'POST',
        body: JSON.stringify(patch),
      });
      if (ok) {
        setOutput(text(
          `Live Notifications saved (${patch.enabled ? 'ON' : 'OFF'}, ${patch.position}, ${patch.size}, ${patch.durationMs}ms).`,
          `Настройки живых уведомлений сохранены (${patch.enabled ? 'ВКЛ' : 'ВЫКЛ'}, ${patch.position}, ${patch.size}, ${patch.durationMs}мс).`
        ));
      }
    };

    for (const id of ['chk-notif-enabled', 'chk-notif-sound', 'chk-notif-complete', 'sel-notif-position', 'sel-notif-size', 'sel-notif-duration']) {
      const el = document.getElementById(id);
      if (el) el.addEventListener('change', saveNotifConfig);
    }

    const testNotifBtn = document.getElementById('btn-notif-test');
    if (testNotifBtn) {
      testNotifBtn.addEventListener('click', async () => {
        const { ok } = await apiJson('/api/notifications/test', {
          method: 'POST',
          body: JSON.stringify({ complete: false }),
        });
        if (ok) setOutput(text('Test discovery notification sent to /notifications overlay.', 'Тестовое уведомление о находке отправлено в оверлей.'));
      });
    }

    const testNotif100Btn = document.getElementById('btn-notif-test-complete');
    if (testNotif100Btn) {
      testNotif100Btn.addEventListener('click', async () => {
        const { ok } = await apiJson('/api/notifications/test', {
          method: 'POST',
          body: JSON.stringify({ complete: true }),
        });
        if (ok) setOutput(text('Test 100% completion notification sent to /notifications overlay.', 'Тестовое уведомление о 100% коллекции отправлено в оверлей.'));
      });
    }

    const copyNotifBtn = document.getElementById('btn-copy-notif-url');
    if (copyNotifBtn) {
      copyNotifBtn.addEventListener('click', () => {
        const inp = document.getElementById('notif-overlay-url');
        const val = inp ? inp.value : `${window.location.origin}/notifications`;
        navigator.clipboard?.writeText(val).catch(() => {});
        copyNotifBtn.textContent = window.LootI18n.t('btn_copied');
        setTimeout(() => { copyNotifBtn.textContent = window.LootI18n.t('btn_copy'); }, 1200);
      });
    }

    for (const [btnId, inputId, fallbackPath] of [
      ['btn-copy-map-overlay-url', 'map-overlay-url', '/map-overlay'],
      ['btn-copy-collection-url', 'collection-url', '/collection'],
    ]) {
      const btn = document.getElementById(btnId);
      if (btn) {
        btn.addEventListener('click', () => {
          const inp = document.getElementById(inputId);
          const val = inp ? inp.value : `${window.location.origin}${fallbackPath}`;
          navigator.clipboard?.writeText(val).catch(() => {});
          btn.textContent = window.LootI18n.t('btn_copied');
          setTimeout(() => { btn.textContent = window.LootI18n.t('btn_copy'); }, 1200);
        });
      }
    }

    window.addEventListener('lootgoblin:lang-changed', () => {
      updateSetupTitle(step);
      for (const el of setupModal.querySelectorAll('[data-wiz]')) {
        if (wizardText[el.dataset.wiz]) el.textContent = text(...wizardText[el.dataset.wiz]);
      }
      applyRuntimeModeUI(currentRuntimeMode);
      refreshControls();
      updateMockButton(mockBtn?.classList.contains('btn-demo-active'));
    });

    // One-click Demo (Mock Player) toggle
    if (mockBtn) {
      mockBtn.addEventListener('click', async () => {
        mockBtn.disabled = true;
        const { ok, data } = await apiJson('/api/mock/toggle', {
          method: 'POST',
          body: JSON.stringify({}),
        });
        mockBtn.disabled = false;
        if (ok) {
          updateMockButton(Boolean(data.running));
        }
      });
    }

    const uninstallBtn = document.getElementById('btn-vodka-uninstall');
    if (uninstallBtn) {
      uninstallBtn.addEventListener('click', async () => {
        if (!canAct()) return;
        const confirmMsg = text(
          'Close the game first. Remove LootGoblin plugin files from your game runtime and restore any backups?',
          'Сначала закройте игру. Удалить файлы плагина LootGoblin из папки игры и восстановить резервные копии?'
        );
        if (!window.confirm(confirmMsg)) return;
        busy = true;
        refreshControls();
        setOutput(text('Uninstalling LootGoblin plugin files…', 'Удаление файлов плагина LootGoblin…'));
        const { ok, data } = await apiJson('/api/vodka/uninstall', {
          method: 'POST',
          body: JSON.stringify(selection()),
        });
        setOutput(data?.output || (data?.error && setupError(data.error)) || window.LootI18n.ui(ok ? 'Uninstalled.' : 'Uninstall failed.'), !ok);
        if (ok) rememberConfig(await refreshVodkaConfig());
        busy = false;
        refreshControls();
      });
    }

    apiJson('/api/vodka/config').then(({ok,data}) => {
      if (ok) updateMockButton(Boolean(data.mockRunning));
    });
  }

  document.addEventListener('DOMContentLoaded', initVodkaUI);
})();
