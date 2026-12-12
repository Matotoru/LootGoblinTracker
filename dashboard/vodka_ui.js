/* Zero-CLI VODKA Setup, Diagnostics, ViceTrace, Mock Toggle & Companion Phone UI */
(() => {
  'use strict';

  let currentRuntimeMode = 'vodka';

  async function apiJson(url, opts = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok && !data.error) {
      data.error = `HTTP ${res.status}`;
    }
    return { ok: res.ok, data };
  }

  function setOutput(text, isError = false) {
    const el = document.getElementById('vodka-output');
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('is-error', Boolean(isError));
    el.classList.remove('hidden');
  }

  function applyRuntimeModeUI(mode) {
    currentRuntimeMode = mode === 'larpcity' ? 'larpcity' : 'vodka';
    document.querySelectorAll('#runtime-mode-switcher [data-runtime-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-runtime-mode') === currentRuntimeMode);
    });
    const labelEl = document.getElementById('label-runtime-dir');
    const vodkaInput = document.getElementById('input-vodka-dir');
    const saveInput = document.getElementById('input-save-dir');
    const deployBtn = document.getElementById('btn-vodka-deploy');

    if (currentRuntimeMode === 'larpcity') {
      if (labelEl) labelEl.innerHTML = 'LARPCity Folder (<code>Larp\\</code> or <code>Larp\\bin\\</code> with <code>larp.exe</code>)';
      if (vodkaInput) vodkaInput.placeholder = 'C:\\Games\\Larp (or Larp\\bin)';
      if (saveInput) saveInput.placeholder = '%LOCALAPPDATA%\\larp\\data\\7952987A';
      if (deployBtn) deployBtn.textContent = 'Install Plugin to LARPCity';
    } else {
      if (labelEl) labelEl.innerHTML = 'VODKA Folder (contains <code>vodka.exe</code> &amp; <code>mods\\</code>)';
      if (vodkaInput) vodkaInput.placeholder = 'C:\\Games\\VODKA';
      if (saveInput) saveInput.placeholder = 'C:\\Games\\VODKA\\data\\7952987A';
      if (deployBtn) deployBtn.textContent = 'Install Plugin to VODKA';
    }
  }

  function renderBadges(detected) {
    const host = document.getElementById('vodka-status-pills');
    if (!host || !detected) return;
    const isLarp = (detected.runtimeMode || currentRuntimeMode) === 'larpcity';
    const pills = isLarp
      ? [
          { label: 'larp.exe', ok: detected.larpExeExists },
          { label: 'xinput1_4.dll', ok: detected.proxyDllInstalled },
          { label: 'ScriptHookVI.dll', ok: detected.shviDllInstalled },
          { label: 'auto_tracker.asi', ok: detected.asiInstalled },
        ]
      : [
          { label: 'vodka.exe', ok: detected.vodkaExeExists },
          { label: 'ScriptHookVI.dll', ok: detected.shviDllInstalled },
          { label: 'auto_tracker.asi', ok: detected.asiInstalled },
          { label: 'VISE .luau', ok: detected.viseInstalled },
          { label: 'LARP_NO_MODS', ok: !detected.larpNoMods, warnText: detected.larpNoMods ? 'BLOCKED (=1)' : 'OK' },
        ];
    host.innerHTML = pills
      .map(
        (p) =>
          `<span class="status-pill ${p.ok ? 'pill-ok' : 'pill-warn'}">${p.label}: <strong>${
            p.warnText || (p.ok ? 'Ready' : 'Not installed')
          }</strong></span>`
      )
      .join('');
  }

  function updateMockButton(running) {
    const btn = document.getElementById('btn-mock-toggle');
    if (!btn) return;
    btn.classList.toggle('btn-demo-active', Boolean(running));
    btn.textContent = running ? '■ Stop Demo' : '▶ Demo';
    btn.title = running
      ? 'Stop simulated Leonida player telemetry'
      : 'Start simulated Leonida player telemetry (test without launching GTA VI)';
  }

  async function refreshVodkaConfig() {
    const { ok, data } = await apiJson('/api/vodka/config');
    if (!ok) return null;
    const det = data.detected || {};
    const vodkaInput = document.getElementById('input-vodka-dir');
    const gameInput = document.getElementById('input-game-dir');
    const saveInput = document.getElementById('input-save-dir');

    if (vodkaInput && !vodkaInput.value) vodkaInput.value = det.vodkaDir || '';
    if (gameInput && !gameInput.value) gameInput.value = det.gameDir || '';
    if (saveInput && !saveInput.value) saveInput.value = det.saveDir || '';

    applyRuntimeModeUI(det.runtimeMode || 'vodka');
    renderBadges(det);
    updateMockButton(Boolean(data.mockRunning));
    const betaChk = document.getElementById('chk-beta-updates');
    if (betaChk && data.config) {
      betaChk.checked = Boolean(data.config.betaChannel);
    }
    const obsInput = document.getElementById('obs-overlay-url');
    if (obsInput) {
      obsInput.value = `${window.location.origin}/overlay`;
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
      qrImg.src = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&bgcolor=0b0e17&color=00f0ff&data=${encodeURIComponent(
        primary
      )}`;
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
    const setupBtn = document.getElementById('btn-vodka-setup');
    const setupModal = document.getElementById('vodka-modal');
    const setupClose = document.getElementById('btn-vodka-close');
    const phoneBtn = document.getElementById('btn-phone-qr');
    const phoneModal = document.getElementById('qr-modal');
    const phoneClose = document.getElementById('btn-qr-close');
    const mockBtn = document.getElementById('btn-mock-toggle');

    if (setupBtn && setupModal) {
      setupBtn.addEventListener('click', () => {
        setupModal.classList.remove('hidden');
        const reqMode = currentRuntimeMode;
        refreshVodkaConfig().then(() => {
          if (currentRuntimeMode !== reqMode) {
            applyRuntimeModeUI(currentRuntimeMode);
          }
        });
      });
    }
    if (setupClose && setupModal) {
      setupClose.addEventListener('click', () => setupModal.classList.add('hidden'));
    }
    if (setupModal) {
      setupModal.addEventListener('click', (e) => {
        if (e.target === setupModal) setupModal.classList.add('hidden');
      });
    }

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
          copyUrlBtn.textContent = 'Copied!';
          setTimeout(() => {
            copyUrlBtn.textContent = 'Copy URL';
          }, 1500);
        } catch {
          // ignore
        }
      });
    }

    // Browse buttons (native Windows FolderBrowserDialog)
    document.querySelectorAll('[data-browse-target]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const targetId = btn.getAttribute('data-browse-target');
        const title = btn.getAttribute('data-browse-title') || 'Select folder';
        const input = document.getElementById(targetId);
        btn.disabled = true;
        const prev = btn.textContent;
        btn.textContent = '…';
        const { data } = await apiJson('/api/vodka/browse', {
          method: 'POST',
          body: JSON.stringify({ title, initialPath: input ? input.value : '' }),
        });
        btn.disabled = false;
        btn.textContent = prev;
        if (data && data.path && input) {
          input.value = data.path;
        }
      });
    });

    // Runtime mode switcher (VODKA vs LARPCity)
    document.querySelectorAll('#runtime-mode-switcher [data-runtime-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.getAttribute('data-runtime-mode') || 'vodka';
        currentRuntimeMode = nextMode;
        applyRuntimeModeUI(nextMode);
        refreshVodkaConfigBadgesOnly(nextMode);
      });
    });

    async function refreshVodkaConfigBadgesOnly(mode) {
      const vodkaDir = document.getElementById('input-vodka-dir')?.value || '';
      const gameDir = document.getElementById('input-game-dir')?.value || '';
      const saveDir = document.getElementById('input-save-dir')?.value || '';
      const { ok, data } = await apiJson('/api/vodka/config', {
        method: 'POST',
        body: JSON.stringify({ runtimeMode: mode, vodkaDir, gameDir, saveDir }),
      });
      if (ok && data && data.detected) renderBadges(data.detected);
    }

    // Save paths
    const saveBtn = document.getElementById('btn-vodka-save');
    if (saveBtn) {
      saveBtn.addEventListener('click', async () => {
        const vodkaDir = document.getElementById('input-vodka-dir')?.value || '';
        const gameDir = document.getElementById('input-game-dir')?.value || '';
        const saveDir = document.getElementById('input-save-dir')?.value || '';
        const { ok, data } = await apiJson('/api/vodka/config', {
          method: 'POST',
          body: JSON.stringify({ runtimeMode: currentRuntimeMode, vodkaDir, gameDir, saveDir }),
        });
        if (ok) {
          renderBadges(data.detected);
          setOutput(`Configuration saved (${currentRuntimeMode.toUpperCase()}). Save watcher updated.`);
        } else {
          setOutput(`Failed to save config: ${data.error || 'Unknown error'}`, true);
        }
      });
    }

    // One-click Install Plugin to VODKA or LARPCity
    const deployBtn = document.getElementById('btn-vodka-deploy');
    if (deployBtn) {
      deployBtn.addEventListener('click', async () => {
        const vodkaDir = document.getElementById('input-vodka-dir')?.value || '';
        deployBtn.disabled = true;
        setOutput(`Installing auto_tracker.asi & ScriptHook VI runtime (${currentRuntimeMode.toUpperCase()})…`);
        const { ok, data } = await apiJson('/api/vodka/deploy', {
          method: 'POST',
          body: JSON.stringify({ vodkaDir, runtimeMode: currentRuntimeMode, mode: 'all' }),
        });
        deployBtn.disabled = false;
        if (data && data.env && data.env.detected) {
          renderBadges(data.env.detected);
        }
        setOutput(data.output || data.error || (ok ? 'Plugin installed!' : 'Deploy failed'), !ok || !data.ok);
      });
    }

    // One-click Diagnostics
    const diagBtn = document.getElementById('btn-vodka-diagnose');
    if (diagBtn) {
      diagBtn.addEventListener('click', async () => {
        const vodkaDir = document.getElementById('input-vodka-dir')?.value || '';
        const gameDir = document.getElementById('input-game-dir')?.value || '';
        const saveDir = document.getElementById('input-save-dir')?.value || '';
        diagBtn.disabled = true;
        setOutput(`Running ${currentRuntimeMode.toUpperCase()} preflight & crash-log diagnostics…`);
        const { ok, data } = await apiJson('/api/vodka/diagnose', {
          method: 'POST',
          body: JSON.stringify({ vodkaDir, gameDir, saveDir, runtimeMode: currentRuntimeMode }),
        });
        diagBtn.disabled = false;
        setOutput(data.output || data.error || 'Diagnostics complete.', !ok);
      });
    }

    // One-click Update Map Data (GitHub: fbritoferreira/gta6, save-garage, gta6-hash-database)
    const updateDataBtn = document.getElementById('btn-update-mapdata');
    if (updateDataBtn) {
      updateDataBtn.addEventListener('click', async () => {
        updateDataBtn.disabled = true;
        setOutput('Checking GitHub for latest GTA VI map data, screenshots & hashes…');
        const { ok, data } = await apiJson('/api/data/update', {
          method: 'POST',
          body: JSON.stringify({}),
        });
        updateDataBtn.disabled = false;
        const suffix = data && data.updated ? '\n\nReload the page (Ctrl+F5) to display updated markers.' : '\n\nAll map data is already up to date.';
        setOutput((data.output || data.error || 'Update check complete.') + suffix, !ok);
      });
    }

    // Upload ViceTrace.log right from browser
    const vtInput = document.getElementById('file-vicetrace');
    if (vtInput) {
      vtInput.addEventListener('change', async () => {
        const file = vtInput.files && vtInput.files[0];
        if (!file) return;
        setOutput(`Parsing ${file.name}…`);
        const content = await file.text();
        const { ok, data } = await apiJson('/api/vodka/vicetrace', {
          method: 'POST',
          body: JSON.stringify({ content }),
        });
        vtInput.value = '';
        setOutput(
          data.output || data.error || (ok ? 'ViceTrace.log parsed & pickup natives updated!' : 'Parse failed'),
          !ok || !data.ok
        );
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
          setOutput(`Update channel saved: ${betaChk.checked ? 'Beta + Stable' : 'Stable Only'}`);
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
        const prev = copyObsBtn.textContent;
        copyObsBtn.textContent = 'Copied!';
        setTimeout(() => { copyObsBtn.textContent = prev; }, 1200);
      });
    }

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

    // Initial config & mock status sync
    refreshVodkaConfig();
  }

  document.addEventListener('DOMContentLoaded', initVodkaUI);
})();
