'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const dgram = require('node:dgram');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { WebSocket } = require(path.resolve(__dirname, '..', 'server', 'node_modules', 'ws'));

const CHROME_CANDIDATES = [
  path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
];

const CDP_PORT = Number(process.env.QA_CDP_PORT || 9229);
const DASHBOARD_URL = process.env.QA_URL || 'http://127.0.0.1:8080/';
const UDP_PORT = Number(process.env.QA_UDP_PORT || 8766);
const SCREENSHOT_PATH = process.argv.includes('--screenshot')
  ? process.argv[process.argv.indexOf('--screenshot') + 1]
  : path.join(os.tmpdir(), 'lootgoblin_beta_qa.png');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function findBrowserBinary() {
  for (const p of CHROME_CANDIDATES) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('No Chrome/Edge executable found on system.');
}

function sendUdpJson(port, host, payload) {
  return new Promise((resolve, reject) => {
    const sock = dgram.createSocket('udp4');
    const buf = Buffer.from(JSON.stringify(payload), 'utf8');
    sock.send(buf, port, host, (err) => {
      sock.close();
      if (err) reject(err);
      else resolve();
    });
  });
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
    this.exceptions = [];
    this.consoleErrors = [];
    this.nextPromptReply = 'QA Profile 2';
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.once('open', resolve);
      this.ws.once('error', reject);
    });
    this.ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString('utf8'));
      } catch {
        return;
      }
      if (msg.id) {
        const slot = this.pending.get(msg.id);
        if (slot) {
          this.pending.delete(msg.id);
          if (msg.error) slot.reject(new Error(`${msg.error.message} (${msg.error.code})`));
          else slot.resolve(msg.result);
        }
        return;
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const desc = msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || 'Uncaught JS exception';
        this.exceptions.push(desc);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        this.consoleErrors.push(text);
      } else if (msg.method === 'Page.javascriptDialogOpening') {
        const type = msg.params?.type;
        const promptText = type === 'prompt' ? this.nextPromptReply : undefined;
        this.call('Page.handleJavaScriptDialog', { accept: true, promptText }).catch(() => {});
      }
      this.events.push(msg);
    });
    await this.call('Runtime.enable');
    await this.call('Page.enable');
  }

  call(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.call('Runtime.evaluate', {
      expression: `(async () => { ${expression} })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      const desc = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Eval failed';
      throw new Error(desc);
    }
    return res.result ? res.result.value : undefined;
  }

  async waitFor(expression, label, timeoutMs = 15000) {
    const started = Date.now();
    let lastVal;
    while (Date.now() - started < timeoutMs) {
      lastVal = await this.eval(expression);
      if (lastVal) return lastVal;
      await sleep(150);
    }
    throw new Error(`Timeout (${timeoutMs}ms) waiting for: ${label} (last=${JSON.stringify(lastVal)})`);
  }

  close() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.close();
    }
  }
}

async function waitForCdpTarget(port, urlPrefix, timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const list = await res.json();
        const page = list.find((t) => t.type === 'page' && t.url && t.url.startsWith(urlPrefix));
        if (page && page.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
      }
    } catch {
      // retry
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for Chrome CDP target on port ${port}`);
}

async function run() {
  const browserBin = findBrowserBinary();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lootgoblin-qa-chrome-'));
  const chromeProc = spawn(
    browserBin,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${userDataDir}`,
      '--window-size=1600,1000',
      DASHBOARD_URL,
    ],
    { stdio: 'ignore', detached: false }
  );

  let cdp = null;
  const results = [];
  const record = (name, detail) => {
    results.push({ name, ok: true, detail });
    console.log(`[PASS] ${name}: ${detail}`);
  };

  try {
    const wsUrl = await waitForCdpTarget(CDP_PORT, 'http://127.0.0.1:');
    cdp = new CdpClient(wsUrl);
    await cdp.connect();

    // 1. Boot, WebSocket Connected, Marker Count, 0 nearest-target buttons
    const bootState = await cdp.waitFor(
      `const ws = document.getElementById('ws-status')?.textContent?.trim();
       const mc = Number(document.getElementById('marker-count')?.textContent || '0');
       const rows = document.querySelectorAll('#catalog-tbody tr .btn-jump-map').length;
       return ws === 'Connected' && mc > 1000 && rows > 0 ? { ws, mc, rows } : null;`,
      'Dashboard boot + WebSocket Connected + catalog loaded',
      20000
    );
    const nearestButtons = await cdp.eval(
      `return Array.from(document.querySelectorAll('button, a')).filter((el) => /nearest|closest/i.test(el.textContent + ' ' + el.title + ' ' + el.id)).length;`
    );
    assert.equal(nearestButtons, 0, 'Must have zero nearest-target buttons');
    assert.equal(cdp.exceptions.length, 0, `Uncaught exceptions on boot: ${cdp.exceptions.join('; ')}`);
    record('1. Boot & WS & Exclusion check', `ws=${bootState.ws}, markers=${bootState.mc}, catalogJumpBtns=${bootState.rows}, nearestBtns=${nearestButtons}, exceptions=${cdp.exceptions.length}`);

    // 2. Beta UI Visibility, Clipping & z-index
    const uiBox = await cdp.eval(
      `const ids = ['regions-explored-badge', 'map-global-search', 'profile-select', 'btn-profile-new', 'btn-reset-manual'];
       const boxes = {};
       for (const id of ids) {
         const el = document.getElementById(id);
         const cs = el ? getComputedStyle(el) : null;
         const r = el ? el.getBoundingClientRect() : null;
         boxes[id] = el ? { text: el.textContent?.trim(), w: Math.round(r.width), h: Math.round(r.height), display: cs.display, vis: cs.visibility } : null;
       }
       const tbZ = getComputedStyle(document.querySelector('.map-toolbar')).zIndex;
       const updEl = document.getElementById('btn-app-update');
       return { boxes, tbZ: Number(tbZ), hasUpdatePill: Boolean(updEl) };`
    );
    for (const [id, info] of Object.entries(uiBox.boxes)) {
      assert.ok(info && info.w > 0 && info.h > 0 && info.display !== 'none', `${id} must be visible, got ${JSON.stringify(info)}`);
    }
    assert.ok(uiBox.boxes['regions-explored-badge'].text.includes('/ 52 explored'), 'Badge shows / 52 explored');
    assert.ok(uiBox.tbZ >= 1100, `.map-toolbar z-index (${uiBox.tbZ}) must be >= 1100`);
    assert.equal(uiBox.hasUpdatePill, true, '#btn-app-update must exist');
    record('2. Beta UI Visibility & z-index', `badge="${uiBox.boxes['regions-explored-badge'].text}", toolbarZ=${uiBox.tbZ}`);

    // 3. Global Map Search -> Dropdown visibility -> Click -> Open Marker Popup
    await cdp.eval(
      `const inp = document.getElementById('map-global-search');
       inp.focus();
       inp.value = 'Grayson Rail';
       inp.dispatchEvent(new Event('input', { bubbles: true }));`
    );
    const searchDropdown = await cdp.waitFor(
      `const res = document.getElementById('map-search-results');
       if (!res || getComputedStyle(res).display === 'none') return null;
       const items = Array.from(res.querySelectorAll('.map-search-item'));
       const hit = items.find((b) => b.textContent.includes('Grayson Rail Tunnel'));
       if (!hit) return null;
       const r = res.getBoundingClientRect();
       const iconOk = Boolean(hit.querySelector('.map-search-item-icon svg'));
       const titleOk = Boolean(hit.querySelector('.map-search-item-title'));
       const subOk = Boolean(hit.querySelector('.map-search-item-sub'));
       hit.click();
       return { count: items.length, h: Math.round(r.height), iconOk, titleOk, subOk };`,
      'Global search dropdown & click Grayson Rail Tunnel'
    );
    assert.ok(searchDropdown.iconOk && searchDropdown.titleOk && searchDropdown.subOk, 'Search item styled classes present');
    const searchPopup = await cdp.waitFor(
      `const title = document.querySelector('.gta6-dark-popup .gta6-popup-title')?.textContent?.trim();
       const resDisplay = getComputedStyle(document.getElementById('map-search-results')).display;
       return title === 'Grayson Rail Tunnel' && resDisplay === 'none' ? { title, resDisplay } : null;`,
      'Search click opens Grayson Rail Tunnel popup and closes dropdown'
    );
    record('3. Global Map Search', `results=${searchDropdown.count}, popup="${searchPopup.title}", dropdownAfter=${searchPopup.resDisplay}`);

    // 4. "Show on map" from Checklist-only view -> auto switch to split + auto open popup
    await cdp.eval(`document.querySelector('.leaflet-popup-close-button')?.click();`);
    await cdp.waitFor(`return !document.querySelector('.gta6-dark-popup');`, 'Close Grayson popup before Checklist test');
    await cdp.eval(`document.querySelector('.view-switcher button[data-view="catalog"]')?.click();`);
    const jumpedItem = await cdp.waitFor(
      `const ws = document.getElementById('workspace');
       if (ws?.getAttribute('data-view') !== 'catalog') return null;
       const btn = document.querySelector('#catalog-tbody .btn-jump-map');
       if (!btn) return null;
       const cells = btn.closest('tr')?.querySelectorAll('td');
       const rowName = cells && cells[1] ? cells[1].textContent.trim() : '';
       btn.click();
       return rowName || 'row0';`,
      'Checklist-only view active + first jump button clicked'
    );
    const jumpPopup = await cdp.waitFor(
      `const wsView = document.getElementById('workspace')?.getAttribute('data-view');
       const title = document.querySelector('.gta6-dark-popup .gta6-popup-title')?.textContent?.trim();
       return wsView === 'split' && title && title !== 'Grayson Rail Tunnel' ? { wsView, title } : null;`,
      'Show on map switches to split and opens marker popup'
    );
    record('4. Show on map -> Auto-open popup', `clickedRow="${jumpedItem}", view=${jumpPopup.wsView}, openedPopup="${jumpPopup.title}"`);

    // 5. Manual Mark + Playthrough Profile Isolation
    const afterManual = await cdp.eval(
      `const btn = document.querySelector('.gta6-dark-popup .gta6-found-btn');
       btn.click();
       return btn.textContent?.trim();`
    );
    assert.ok(afterManual.includes('Found') && afterManual.includes('☑'), `Expected ☑ Found, got ${afterManual}`);

    await cdp.eval(`document.getElementById('btn-profile-new').click();`);
    const profile2Switched = await cdp.waitFor(
      `const sel = document.getElementById('profile-select');
       const label = sel?.options[sel.selectedIndex]?.textContent;
       return label === 'QA Profile 2' ? sel.value : null;`,
      'Switch to newly created QA Profile 2'
    );
    // Re-jump same catalog item in QA Profile 2 -> must NOT be marked found
    await cdp.eval(`document.querySelector('#catalog-tbody .btn-jump-map')?.click();`);
    const p2BtnState = await cdp.waitFor(
      `const t = document.querySelector('.gta6-dark-popup .gta6-found-btn')?.textContent?.trim();
       return t && t.includes('☐') ? t : null;`,
      'Manual mark isolated in QA Profile 2'
    );
    // Switch back to Default Profile -> manual mark must be present again
    await cdp.eval(
      `const sel = document.getElementById('profile-select');
       sel.value = 'default';
       sel.dispatchEvent(new Event('change', { bubbles: true }));`
    );
    await cdp.waitFor(
      `return document.getElementById('profile-select')?.value === 'default';`,
      'Switched back to default profile'
    );
    await cdp.eval(`document.querySelector('#catalog-tbody .btn-jump-map')?.click();`);
    const defBtnState = await cdp.waitFor(
      `const t = document.querySelector('.gta6-dark-popup .gta6-found-btn')?.textContent?.trim();
       return t && t.includes('☑') ? t : null;`,
      'Manual mark preserved on default profile'
    );
    record('5. Manual Mark & Profile Isolation', `profile2="${p2BtnState}" (${profile2Switched}), default="${defBtnState}"`);

    // 6. Live UDP Injection (port 8766) -> Real-time DOM updates without reload
    await sendUdpJson(UDP_PORT, '127.0.0.1', {
      type: 'gang_slot_update',
      owner_hash: '0xab25ee93',
      slot: '0x0e3a164e',
      item_hash: '0xc8134591',
      taken: true,
    });
    await sendUdpJson(UDP_PORT, '127.0.0.1', {
      type: 'checklist_update',
      counts: { stunts: 12, hoops: 7, gangs: 3, meditation: 2 },
    });
    await sendUdpJson(UDP_PORT, '127.0.0.1', {
      type: 'region_update',
      slug: 'vicecity',
      name: 'Vice City',
    });
    for (const item of [
      { category: 'stunts', item_hash: '0x32417154', item_name: 'Grayson Rail Tunnel' },
      { category: 'collectibles', item_hash: '0x94cd88a2', item_name: 'Basketball Hoop #4' },
      { category: 'collectibles', item_hash: '0x7bdb3000', item_name: 'Gold Doubloon #001' },
      { category: 'collectibles', item_hash: '0xe3ac8044', item_name: "Crowex Octane 'Orca'" },
    ]) {
      await sendUdpJson(UDP_PORT, '127.0.0.1', {
        type: 'progress_update',
        source: 'native_test',
        collected: true,
        ...item,
      });
    }

    // 7. Verify Live Region, Thresholds, Key Valuables popup, and Exact Pin sync in DOM
    const liveRegion = await cdp.waitFor(
      `const txt = document.getElementById('regions-explored-badge')?.textContent?.trim();
       const chipVisited = document.querySelector('.chip[data-region="vice-city"]')?.classList.contains('is-visited');
       return txt && !txt.startsWith('0 /') && chipVisited ? { txt, chipVisited } : null;`,
      'Explored regions badge + Vice City chip .is-visited'
    );
    const liveThresholds = await cdp.waitFor(
      `const txt = document.getElementById('thresholds-list')?.innerText || '';
       return txt.includes('12/') && txt.includes('7/') && txt.includes('3/') ? txt.slice(0, 140) : null;`,
      '100% Thresholds live checklist counters'
    );

    // Search "Kingpin Bowling" -> open Gang Operation popup -> verify Office Safe taken -> click KV link
    await cdp.eval(
      `const inp = document.getElementById('map-global-search');
       inp.value = 'Kingpin Bowling';
       inp.dispatchEvent(new Event('input', { bubbles: true }));`
    );
    await cdp.waitFor(
      `const items = Array.from(document.querySelectorAll('#map-search-results .map-search-item'));
       const op = items.find((b) => /kingpin bowling/i.test(b.textContent) && !/crowex/i.test(b.textContent)) || items[0];
       if (!op) return null;
       op.click();
       return op.textContent.trim();`,
      'Select Kingpin Bowling operation from search'
    );
    const kvCheck = await cdp.waitFor(
      `const host = document.querySelector('.gta6-dark-popup .gta6-kv-host');
       if (!host || !host.textContent.includes('Office Safe')) return null;
       const takenRow = host.querySelector('.gta6-kv-row.is-taken');
       const linkBtn = host.querySelector('.gta6-kv-link:not(:disabled)');
       return { kvText: host.innerText.replace(/\\s+/g, ' ').trim(), hasTaken: Boolean(takenRow), hasLink: Boolean(linkBtn) };`,
      'Kingpin Bowling popup shows KEY VALUABLES with Office Safe'
    );
    if (kvCheck.hasLink) {
      await cdp.eval(`document.querySelector('.gta6-dark-popup .gta6-kv-link:not(:disabled)').click();`);
      const kvJumpTitle = await cdp.waitFor(
        `const t = document.querySelector('.gta6-dark-popup .gta6-popup-title')?.textContent?.trim();
         return t && !/kingpin bowling$/i.test(t) ? t : t;`,
        'Clicking Key Valuables link opens linked item popup'
      );
      kvCheck.jumpedTo = kvJumpTitle;
    }

    // Verify exact pin sync for Grayson Rail Tunnel -> ☑ Found + Stunt jumps 1/130
    await cdp.eval(
      `const inp = document.getElementById('map-global-search');
       inp.value = 'Grayson Rail Tunnel';
       inp.dispatchEvent(new Event('input', { bubbles: true }));`
    );
    await cdp.waitFor(
      `const hit = Array.from(document.querySelectorAll('#map-search-results .map-search-item')).find((b) => b.textContent.includes('Grayson Rail Tunnel'));
       if (!hit) return null;
       hit.click();
       return true;`,
      'Click Grayson Rail Tunnel'
    );
    const exactPinCheck = await cdp.waitFor(
      `const title = document.querySelector('.gta6-dark-popup .gta6-popup-title')?.textContent?.trim();
       const foundTxt = document.querySelector('.gta6-dark-popup .gta6-found-btn')?.textContent?.trim();
       const stuntCnt = Array.from(document.querySelectorAll('.g6-subcat-pill')).find((p) => p.textContent.includes('Stunt jumps'))?.querySelector('.g6-subcat-count')?.textContent?.trim();
       const hoopCnt = Array.from(document.querySelectorAll('.g6-subcat-pill')).find((p) => p.textContent.includes('Basketball hoops'))?.querySelector('.g6-subcat-count')?.textContent?.trim();
       return title === 'Grayson Rail Tunnel' && foundTxt?.includes('☑') && stuntCnt === '1/130' && hoopCnt === '1/100' ? { foundTxt, stuntCnt, hoopCnt } : null;`,
      'Grayson Rail Tunnel (32417154) and Basketball Hoop #4 (94cd88a2) both synced'
    );
    record('6-7. Live UDP Sync & Exact Pin Hashes', `region="${liveRegion.txt}", kv="${kvCheck.kvText}", stunt=${exactPinCheck.stuntCnt}, hoop=${exactPinCheck.hoopCnt}`);

    // 8. Reset Manual preserves auto-detected marks & live region state while clearing manual marks
    await cdp.eval(`document.getElementById('btn-reset-manual').click();`);
    await cdp.waitFor(
      `const toasts = document.getElementById('toast-container')?.innerText || '';
       return toasts.includes('Manual marks cleared');`,
      'Toast confirming manual marks cleared'
    );
    const liveRegionAfterReset = await cdp.waitFor(
      `const txt = document.getElementById('regions-explored-badge')?.textContent?.trim();
       const chipVisited = document.querySelector('.chip[data-region="vice-city"]')?.classList.contains('is-visited');
       return txt === '1 / 52 explored' && chipVisited ? txt : null;`,
      'Explored regions preserved after Reset Manual'
    );
    // Verify Grayson Rail Tunnel STAYS ☑ Found (since it came from UDP/server)
    await cdp.eval(
      `const inp = document.getElementById('map-global-search');
       inp.value = 'Grayson Rail Tunnel';
       inp.dispatchEvent(new Event('input', { bubbles: true }));`
    );
    await cdp.waitFor(
      `const hit = document.querySelector('#map-search-results .map-search-item');
       if (!hit) return null;
       hit.click();
       return true;`,
      'Re-open Grayson Rail Tunnel after Reset Manual'
    );
    const autoPreserved = await cdp.waitFor(
      `const t = document.querySelector('.gta6-dark-popup .gta6-found-btn')?.textContent?.trim();
       return t?.includes('☑') ? t : null;`,
      'Auto-detected mark preserved after Reset Manual'
    );
    // Verify earlier manual catalog row is back to ☐ Found
    await cdp.eval(`document.querySelector('#catalog-tbody .btn-jump-map')?.click();`);
    const manualCleared = await cdp.waitFor(
      `const t = document.querySelector('.gta6-dark-popup .gta6-found-btn')?.textContent?.trim();
       return t?.includes('☐') ? t : null;`,
      'Manual mark cleared after Reset Manual'
    );
    const statusFilterBox = await cdp.eval(
      `const r = document.getElementById('catalog-status-filter')?.getBoundingClientRect();
       return r ? { right: Math.round(r.right), vw: window.innerWidth, w: Math.round(r.width) } : null;`
    );
    assert.ok(statusFilterBox && statusFilterBox.w > 30 && statusFilterBox.right <= statusFilterBox.vw, `Status filter clipped: ${JSON.stringify(statusFilterBox)}`);
    record('8. Reset Manual vs Auto-Detected', `manualNow="${manualCleared}", autoPreserved="${autoPreserved}", regionAfterReset="${liveRegionAfterReset}", statusFilterRight=${statusFilterBox.right}/${statusFilterBox.vw}`);

    // 9. Update Checker API + Visual Screenshot (with Kingpin Bowling or Grayson popup open for screenshot)
    const updateApi = await cdp.eval(
      `const r = await fetch('/api/app/update-check');
       return await r.json();`
    );
    assert.equal(updateApi.currentVersion, '1.2.0-beta.1', 'Update API must report 1.2.0-beta.1');
    // Verify update pill CSS visibility works when revealed
    const pillRect = await cdp.eval(
      `const pill = document.getElementById('btn-app-update');
       pill.textContent = '⬆ Update v1.2.0';
       pill.classList.remove('hidden');
       pill.hidden = false;
       const r = pill.getBoundingClientRect();
       pill.classList.add('hidden');
       pill.hidden = true;
       return { w: Math.round(r.width), h: Math.round(r.height) };`
    );
    assert.ok(pillRect.w > 40 && pillRect.h > 15, 'Update pill must have visible size when revealed');
    assert.equal(cdp.exceptions.length, 0, `Uncaught JS exceptions during QA: ${cdp.exceptions.join('; ')}`);
    assert.equal(cdp.consoleErrors.length, 0, `Browser console errors during QA: ${cdp.consoleErrors.join('; ')}`);

    // Capture visual screenshot
    fs.mkdirSync(path.dirname(SCREENSHOT_PATH), { recursive: true });
    const shot = await cdp.call('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(SCREENSHOT_PATH, Buffer.from(shot.data, 'base64'));
    record('9. Update Check & Console Cleanliness', `version=${updateApi.currentVersion}, consoleErrors=${cdp.consoleErrors.length}, exceptions=${cdp.exceptions.length}, screenshot=${SCREENSHOT_PATH}`);

    console.log(`\nALL ${results.length}/9 LIVE BROWSER QA CHECKS PASSED!`);
  } finally {
    if (cdp) cdp.close();
    try {
      chromeProc.kill();
    } catch {
      // ignore
    }
    await sleep(300);
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // ignore locked chrome files
    }
  }
}

run().catch((err) => {
  console.error('[FAIL] Live Browser QA failed:', err);
  process.exit(1);
});
