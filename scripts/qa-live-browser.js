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
      await sleep(140);
    }
    const diag = await this.eval(`return window.__qaDiag ?? null;`).catch(() => null);
    throw new Error(`Timeout (${timeoutMs}ms) waiting for: ${label} (last=${JSON.stringify(lastVal)}, diag=${JSON.stringify(diag)})`);
  }

  close() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.close();
    }
  }
}

async function waitForCdpTarget(profile, urlPrefix, timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const port = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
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
  throw new Error(`Timed out waiting for isolated Chrome at ${urlPrefix}`);
}

async function run() {
  const health = await fetch(new URL('/api/health', DASHBOARD_URL)).then(r => r.json());
  assert.equal(health.gameCommandsEnabled, false, 'Use an isolated tracker with CMD_UDP_PORT=0');
  assert.equal(health.ports.udp, UDP_PORT, 'QA_UDP_PORT must match the test server');
  assert.equal(health.wsClients, 0, 'Use a dedicated server without active users');
  const browserBin = findBrowserBinary();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lootgoblin-qa-chrome-'));
  const chromeProc = spawn(
    browserBin,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      ...(process.env.QA_ISOLATED ? ['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] : []),
      '--remote-debugging-port=0',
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
    const wsUrl = await waitForCdpTarget(userDataDir, new URL(DASHBOARD_URL).origin + '/');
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
    record('1. Boot & WS & Exclusion check', `ws=${bootState.ws}, markers=${bootState.mc}, catalogJumpBtns=${bootState.rows}, nearestBtns=${nearestButtons}`);

    // 1b. First-Run Interactive Quick Guide + Dedicated Settings Button
    await cdp.waitFor(
      `const m = document.getElementById('onboarding-modal');
       return m && !m.classList.contains('hidden') ? true : null;`,
      'First-run onboarding guide modal auto-opens on fresh launch',
      10000
    );
    const guideImgCheck = [];
    for (let slideIdx = 0; slideIdx < 8; slideIdx++) {
      const slideInfo = await cdp.waitFor(
        `const img = document.getElementById('ob-slide-img');
         const cnt = document.getElementById('ob-step-counter')?.textContent?.trim();
         if (!img || !img.complete || img.naturalWidth <= 0) return null;
         const finishVis = !document.getElementById('btn-ob-finish')?.classList.contains('hidden');
         const setupVis = !document.getElementById('btn-ob-setup')?.classList.contains('hidden');
         return { src: img.getAttribute('src'), cnt, nw: img.naturalWidth, finishVis, setupVis };`,
        `Onboarding slide ${slideIdx + 1} illustration loaded`
      );
      guideImgCheck.push(slideInfo);
      if (slideIdx < 7) {
        await cdp.eval(`document.getElementById('btn-ob-next').click();`);
      }
    }
    assert.equal(guideImgCheck[4].src, 'guide/guide-route.svg');
    assert.equal(guideImgCheck[5].src, 'guide/guide-containers.svg');
    assert.equal(guideImgCheck[6].src, 'guide/guide-lite.svg');
    assert.equal(guideImgCheck[7].cnt, '8 / 8');
    assert.equal(guideImgCheck[7].finishVis, true, 'Finish button visible on final onboarding slide');
    assert.equal(guideImgCheck[7].setupVis, true, 'Setup button visible on final onboarding slide');
    await cdp.eval(`document.getElementById('btn-ob-finish').click();`);
    await cdp.waitFor(
      `const m = document.getElementById('onboarding-modal');
       return m && m.classList.contains('hidden') && localStorage.getItem('lootgoblin_onboarding_seen') === '1.7.8' ? true : null;`,
      'Onboarding modal closes and persists seen flag'
    );

    if (process.env.QA_ISOLATED) {
      await cdp.eval(`
        localStorage.setItem('lootgoblin_last_seen_version','1.6.3');
        localStorage.setItem('lootgoblin_onboarding_seen','1');
        await fetch('/api/vodka/config', {method:'POST', headers:{'Content-Type':'application/json'},
          body:JSON.stringify({onboardingSeen:true,guideVersion:'',lastSeenVersion:'1.6.3'})});
      `);
      await cdp.call('Page.reload', {ignoreCache:true});
      await sleep(600);
      await cdp.waitFor(`return document.querySelector('#whats-new-modal:not(.hidden)') &&
        document.querySelector('#onboarding-modal.hidden') && document.querySelector('#wn-latest-section').textContent.includes('1.7.8') ? true : null;`, 'Upgrade shows news first');
      await cdp.eval(`document.querySelector('#btn-wn-ack').click();`);
      await cdp.waitFor(`return document.querySelector('#whats-new-modal.hidden') &&
        document.querySelector('#onboarding-modal:not(.hidden)') &&
        document.querySelector('#ob-slide-img').src.endsWith('guide-lite.svg') ? true : null;`, 'Upgrade opens the Lite slide after news');
      await cdp.eval(`document.querySelector('#btn-ob-skip').click();`);
      await cdp.waitFor(`const {config}=await (await fetch('/api/vodka/config')).json();
        return config.guideVersion==='1.7.8' && config.lastSeenVersion==='1.7.8' ? true : null;`, 'Updated guide and news persisted');
      await cdp.call('Page.reload', {ignoreCache:true});
      await sleep(1500);
      assert.ok(await cdp.eval(`return !!document.querySelector('#onboarding-modal.hidden') &&
        !!document.querySelector('#whats-new-modal.hidden');`));
      record('1c. Upgrade', 'News, then new guide, neither repeats');
    }

    // Dedicated topbar Settings button opens modal directly on step 4 (Updates / Beta / Notifications)
    await cdp.eval(`document.getElementById('btn-open-settings').click();`);
    const settingsState = await cdp.waitFor(
      `const m = document.getElementById('vodka-modal');
       const p4 = m?.querySelector('section[data-page="4"]');
       const body = m?.querySelector('.modal-body');
       const upd = document.getElementById('btn-check-app-update');
       const beta = document.getElementById('chk-beta-updates');
       const title = document.getElementById('vodka-modal-title')?.textContent?.trim();
       return m && !m.classList.contains('hidden') && p4 && !p4.hidden && body && !body.inert && upd && beta ? { title, ok: true } : null;`,
      'Topbar Settings button opens step 4 directly'
    );
    if (process.env.QA_ISOLATED === '1') {
      await cdp.waitFor("return !!document.querySelector('#native-gpsKey');",'Native key settings');
      assert.deepEqual(await cdp.eval(`
        const key=document.querySelector('#native-gpsKey'), save=document.querySelector('#native-keys-save');
        const choose=value=>{ key.value=value; key.dispatchEvent(new Event('change',{bubbles:true})); };
        const read=async()=> (await (await fetch('/api/overlay/state')).json()).config.gpsKey;
        choose(119);
        const duplicate=save.disabled;
        choose(117);
        await save.onclick();
        const changed=await read();
        document.querySelector('#native-keys-reset').click();
        await save.onclick();
        return [duplicate,changed,await read()];
      `),[true,117,118]);
      record('Native keyboard','Duplicate blocked, GPS remapped and defaults restored');
      const diagnostic=await cdp.eval(`
        const previous=window.fetch, btn=document.querySelector('#btn-vodka-diagnose');
        const panel=document.querySelector('#vodka-output');
        try {
          window.fetch=(url,options)=>url==='/api/vodka/diagnose' ? Promise.resolve(Response.json({
            ok:false,exitCode:1,output:'Fixture failure',
            summary:{installation:'failed',connection:'stale',slot:'needs_keys',updater:'error'}
          })) : previous(url,options);
          btn.click();
          await new Promise(resolve=>setTimeout(resolve,30));
          return [!btn.disabled,panel.classList.contains('is-error'),
            panel.textContent.includes('Fixture failure'),panel.textContent.includes('10+ seconds'),
            panel.textContent.includes('Tracker update failed'),!panel.classList.contains('hidden')];
        } finally {window.fetch=previous;}
      `);
      assert.deepEqual(diagnostic,[true,true,true,true,true,true]);
      record('Diagnostics','HTTP success with failed preflight displays a warning');
    }
    await cdp.eval(`document.getElementById('btn-vodka-close').click();`);
    await cdp.waitFor(
      `return document.getElementById('vodka-modal')?.classList.contains('hidden') ? true : null;`,
      'Settings modal closes cleanly'
    );

    // Reopen guide via dedicated visible topbar button
    const guideBtnOk = await cdp.eval(`
      const btn = document.getElementById('btn-open-guide');
      if (!btn || !btn.offsetWidth) return false;
      const r = btn.getBoundingClientRect();
      const topEl = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return btn.contains(topEl);
    `);
    assert.equal(guideBtnOk, true, 'Topbar #btn-open-guide must be visible and unobstructed');
    await cdp.eval(`document.getElementById('btn-open-guide').click();`);
    await cdp.waitFor(
      `const m = document.getElementById('onboarding-modal');
       return m && !m.classList.contains('hidden') && document.getElementById('ob-step-counter')?.textContent?.trim() === '1 / 8' ? true : null;`,
      'Topbar Guide button reopens onboarding modal on slide 1'
    );
    await cdp.eval(`document.getElementById('btn-ob-close').click();`);
    await cdp.waitFor(`return document.getElementById('onboarding-modal')?.classList.contains('hidden') ? true : null;`, 'Guide closes cleanly');
    record('1b. First-Run Quick Guide & Settings Button', `slides=8 (all SVG loaded), settingsTitle="${settingsState.title}"`);

    const layout = await cdp.eval(`
      const current = () => [document.querySelector('#workspace').dataset.view,
        [...document.querySelectorAll('button[data-view].active')].map(b=>b.dataset.view),
        [...document.querySelectorAll('button[data-map-style].active')].map(b=>b.dataset.mapStyle),
        window.LeonidaHDMap.style, !!document.querySelector('#catalog-pane').offsetWidth];
      document.querySelector('[data-view="map"]').click();
      const tools = document.querySelector('#map-tools');
      tools.querySelector('summary').click();
      const nightBtn = tools.querySelector('[data-map-style="night"]');
      const r = nightBtn.getBoundingClientRect();
      if (document.elementFromPoint(r.x+r.width/2,r.y+r.height/2) !== nightBtn) return 'Night button obstructed';
      nightBtn.click();
      if (!tools.open) return 'Menu closed after theme toggle';
      const night = current();
      document.querySelector('button[data-view="split"]').click();
      if (tools.open) return 'Menu stayed open after outside click';
      const split = current();
      document.querySelector('[data-map-style="map"]').click();
      return [night, split, current()];`);
    assert.deepEqual(layout, [
      ['map', ['map'], ['night'], 'night', false],
      ['split', ['split'], ['night'], 'night', true],
      ['split', ['split'], ['map'], 'map', true],
    ]);
    async function checkMenus() {
      for (const [menu, item] of [['app-tools','btn-export'], ['map-tools','btn-trail']]) {
        const visible = await cdp.eval(`
          const menu = document.getElementById('${menu}');
          const button = document.getElementById('${item}');
          if (button.offsetWidth || menu.open) return false;
          menu.querySelector('summary').click();
          const r = button.getBoundingClientRect();
          return button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));`);
        assert.ok(visible, item + ' must be reachable inside the disclosure');
        await cdp.call('Input.dispatchKeyEvent', {type:'keyDown',key:'Escape',code:'Escape'});
        await cdp.call('Input.dispatchKeyEvent', {type:'keyUp',key:'Escape',code:'Escape'});
        assert.ok(await cdp.eval(`return !document.querySelector('#${menu}').open &&
          document.activeElement === document.querySelector('#${menu} summary');`));
      }
    }
    await checkMenus();
    // 2. Beta UI Visibility, Clipping & z-index
    const uiBox = await cdp.eval(
      `const ids = ['project-link', 'map-global-search', 'profile-select', 'btn-profile-new', 'btn-reset-manual'];
       const boxes = {};
       for (const id of ids) {
         const el = document.getElementById(id);
         const cs = el ? getComputedStyle(el) : null;
         const r = el ? el.getBoundingClientRect() : null;
         boxes[id] = el ? { text: el.textContent?.trim(), w: Math.round(r.width), h: Math.round(r.height), display: cs.display, right: Math.round(r.right) } : null;
       }
       const tbZ = Number(getComputedStyle(document.querySelector('.map-toolbar')).zIndex);
       const statusFilterRect = document.getElementById('catalog-status-filter')?.getBoundingClientRect();
       return { boxes, tbZ, sfRight: Math.round(statusFilterRect.right), vw: window.innerWidth, hasUpdatePill: Boolean(document.getElementById('btn-app-update')) };`
    );
    for (const [id, info] of Object.entries(uiBox.boxes)) {
      assert.ok(info && info.w > 0 && info.h > 0 && info.display !== 'none', `${id} must be visible, got ${JSON.stringify(info)}`);
    }
    assert.ok(uiBox.tbZ >= 1100, `.map-toolbar z-index (${uiBox.tbZ}) must be >= 1100`);
    assert.ok(uiBox.sfRight <= uiBox.vw, `#catalog-status-filter clipped (${uiBox.sfRight} > ${uiBox.vw})`);
    assert.equal(uiBox.hasUpdatePill, true, '#btn-app-update must exist');
    record('2. Beta UI Visibility & z-index', `badge="${uiBox.boxes['project-link'].text}", toolbarZ=${uiBox.tbZ}, statusRight=${uiBox.sfRight}/${uiBox.vw}`);

    await cdp.eval(`document.querySelector('#screen-gallery').click();
      document.querySelector('.album-deck').dispatchEvent(new WheelEvent('wheel',{deltaY:100,bubbles:true,cancelable:true}));`);
    await cdp.waitFor(`return document.querySelector('.album-deck').scrollLeft>40;`,'Collection wheel moves deck');
    await cdp.eval(`document.querySelector('#gallery').dispatchEvent(new WheelEvent('wheel',{deltaY:-100,bubbles:true,cancelable:true}));`);
    await cdp.waitFor(`return document.querySelector('.album-deck').scrollLeft<4;`,'Wheel returns to first cover');
    const covers = await cdp.eval(`
      const posters = [...document.querySelectorAll('.album-cover .item-cover')];
      return Promise.all(posters.map(async poster => {
        const image = new Image();
        image.src = '/covers/' + poster.parentElement.dataset.group + '.webp';
        await image.decode();
        return image.naturalWidth >= 900 && image.naturalHeight > image.naturalWidth &&
          getComputedStyle(poster).backgroundImage.includes(image.src);
      }));`);
    assert.equal(covers.length,12);
    assert.ok(covers.every(Boolean), 'All custom album covers must load in portrait resolution');
    const album = await cdp.eval(`
      document.querySelector('[data-group="vehicles"]').click();
      const cards = [...document.querySelectorAll('.album-tile')];
      const car = document.querySelector('[data-id="6a3806d9"]');
      car.click();
      const points = document.querySelectorAll('.album-destination');
      const before = await (await fetch('/api/progress',{cache:'no-store'})).json();
      const data = [cards.length, new Set(cards.map(el=>el.dataset.id)).size, points.length, !before.activeWaypoint,
        cards[3].offsetTop > cards[0].offsetTop + cards[0].offsetHeight - 1, !document.querySelector('#gallery').hidden];
      points[1].click();
      return data;`);
    assert.deepEqual(album,[280,280,3,true,true,true]);
    await cdp.waitFor(`const wp = (await (await fetch('/api/progress',{cache:'no-store'})).json()).activeWaypoint;
      return document.querySelector('#gallery').hidden && wp && wp.x === 2007.1 && wp.y === 813;`,'Alternate Standout location');
    assert.equal(await cdp.eval("return document.querySelector('#gallery').childElementCount"),0,
      'Hidden album should release its tiles');
    await cdp.eval(`document.getElementById('btn-waypoint-clear').click();
      document.querySelector('.leaflet-popup-close-button')?.click();`);
    await cdp.waitFor(`return !(await (await fetch('/api/progress',{cache:'no-store'})).json()).activeWaypoint;`,'Gallery GPS cleared');
    const missionRoutes = await cdp.eval(`
      document.querySelector('#screen-gallery').click();
      const st=qaGps.state, old=st.progressMap, ext=st.extendedProgress, sync=st.gameSync;
      try {
        st.progressMap=new Map(old);st.gameSync=true;
        const ids=['002eb6cd','0f7cea84','99a7c190','e4071965'];
        const statePins=ids.map(h=>st.markers.find(m=>m.id==='standout-mission-'+h));
        const native=(await (await fetch('/api/overlay/pins?full=1')).json()).pins;
        const results=ids.map((h,i)=>{
          const pin=statePins[i], np=native.find(n=>n.id===pin?.id);
          document.querySelector('.album-tile[data-id="'+h+'"]').focus();
          const note=[...document.querySelectorAll('.album-note')].some(n=>n.textContent.includes('Mission only'));
          const route=document.querySelector('.album-destination');
          st.progressMap.set('vehicles:'+h,{source:'runtime_hook',collected:true});
          st.extendedProgress={vehicles:[h]}; const wrong=qaGps.isMarkerFound(pin);
          st.extendedProgress={standouts:[h]}; const right=qaGps.isMarkerFound(pin);
          return [note,route?.textContent.includes('Mission-only GPS'),pin.missionOnly,np?.missionOnly,
            pin.wx===np?.wx&&pin.wy===np?.wy&&pin.wz===np?.gpsZ,wrong,right];
        });
        return results;
      } finally {st.progressMap=old;st.extendedProgress=ext;st.gameSync=sync;}
    `);
    assert.deepEqual(missionRoutes,Array.from({length:4},()=>[true,true,true,true,true,false,true]),'Mission-stage Standout labels, Native parity and exact ownership');
    await cdp.eval(`document.querySelector('.album-tile[data-id="002eb6cd"]').focus(); document.querySelector('.album-destination').click();`);
    await cdp.waitFor(`const wp=(await (await fetch('/api/progress',{cache:'no-store'})).json()).activeWaypoint;
      return wp && wp.x===-1303.3819580078125 && wp.y===2771.58740234375 && wp.z===9.995746612548828;`,'Mission-only Standout GPS');
    await cdp.eval(`document.getElementById('btn-waypoint-clear').click();document.querySelector('.leaflet-popup-close-button')?.click();`);
    await cdp.waitFor(`return !(await (await fetch('/api/progress',{cache:'no-store'})).json()).activeWaypoint;`,'Mission GPS cleared');
    await cdp.eval(`document.querySelector('#screen-gallery').click();
      const input = document.querySelector('.album-search');
      input.value = '1010';
      input.dispatchEvent(new Event('input'));
    `);
    assert.deepEqual(await cdp.eval(`return [...document.querySelectorAll('.album-stat progress')].map(p=>p.value)`),[7.7,7.1,6.6,3.9,3]);
    await cdp.eval(`document.querySelector('.album-destination').click()`);
    await cdp.waitFor(`const wp = (await (await fetch('/api/progress',{cache:'no-store'})).json()).activeWaypoint;
      return wp && wp.x === -1410 && wp.y === -1277;`,'Cheetah GPS');
    await cdp.eval(`document.getElementById('btn-waypoint-clear').click();
      document.querySelector('.leaflet-popup-close-button')?.click();`);
    await cdp.waitFor(`return !(await (await fetch('/api/progress',{cache:'no-store'})).json()).activeWaypoint;`,'Cheetah GPS cleared');
    const albumData = await cdp.eval(`
      document.querySelector('#screen-gallery').click();
      document.querySelector('.album-title .album-back').click();
      for (const [group,hash,title,count] of [
        ['style','5e1fabd5','Hipster Mustache',47],
        ['scans','e1551980','Nuestra Señora del Ocio',141],
        ['wyman','459290fb','Transgressor',15]
      ]) {
        document.querySelector('[data-group="'+group+'"]').click();
        document.querySelector('[data-mode="places"]').click();
        const tiles = document.querySelectorAll('.album-tile');
        const tile = document.querySelector('.album-tile[data-id="'+hash+'"]');
        if (tiles.length!==count || !tile?.title.includes(title) || [...tiles].some(t=>t.classList.contains('guide-only')))
          throw Error('Game ID missing for '+group);
        tile.focus();
        if (!document.querySelector('.album-destination')) throw Error('Missing destination for '+hash);
        document.querySelector('.album-title .album-back').click();
      }
      document.querySelector('[data-group="flamingos"]').click();
      document.querySelector('[data-mode="places"]').click();
      const sites = document.querySelectorAll('.album-tile:not(.guide-only)').length;
      const dock = ['04baaa49','f6f00eb4'].map(id=>{
        const tile = document.querySelector('.album-tile[data-id="'+id+'"]');
        tile.focus();
        return [tile.title,document.querySelector('.album-destination').textContent,tile.querySelector('img')?.getAttribute('src')];
      });
      if (dock[0][0]===dock[1][0] || !dock[0][1].includes('-8757, 499') || !dock[1][1].includes('-8750, 488'))
        throw Error('Belpoint dock GPS must be distinct');
      if (dock[0][2]!=='/api/gallery/items/open-cy67h64j.webp' || dock[1][2])
        throw Error('Belpoint photo belongs only to under-dock flamingo 050A');
      const photo=await fetch(dock[0][2]);
      if (!photo.ok || !(await photo.arrayBuffer()).byteLength)
        throw Error('Belpoint 050A photo could not be served');
      if (!document.querySelector('[data-subcat="flamingos"] .g6-subcat-count').textContent.endsWith('/125')) throw Error('Flamingo map counter');
      document.querySelector('[data-mode="progress"]').click();
      const items = document.querySelectorAll('.album-tile').length;
      document.querySelector('.album-title .album-back').click();
      document.querySelector('[data-group="cards"]').click();
      const cards = document.querySelectorAll('.album-tile img').length;
      const links = document.querySelectorAll('#gallery a').length;
      document.querySelector('[data-id="00f01fa2"]').click();
      return [sites,items,cards,links];`);
    assert.deepEqual(albumData,[125,125,480,0]);
    await cdp.waitFor(`const wp = (await (await fetch('/api/progress',{cache:'no-store'})).json()).activeWaypoint;
      const pin = (await (await fetch('/api/overlay/pins?full=1')).json()).pins.find(p=>p.id==='rat0p2');
      return wp && wp.x===-3906.44 && wp.y===-3038.364 && wp.z===2.669 &&
        pin.gameHash==='00f01fa2' && wp.x===pin.wx && wp.y===pin.wy && wp.z===pin.gpsZ;`,'Card GPS');
    await cdp.eval(`document.getElementById('btn-waypoint-clear').click();
      document.querySelector('.leaflet-popup-close-button')?.click();`);
    await cdp.waitFor(`return !(await (await fetch('/api/progress',{cache:'no-store'})).json()).activeWaypoint;`,'Card GPS cleared');
    record('Collection','Standout specs, separate places and progress, cards and GPS');
    if (process.env.QA_ISOLATED) {
      for (const [query,x,y,z] of [['Bird Nest on the Mast',-2547.111,-2337.101,400.667],
          ['Missing Wife',-2340.368,-5803.813,3.923]]) {
        await cdp.eval(`
          const input=document.querySelector('#map-global-search');
          input.value=${JSON.stringify(query)};
          input.dispatchEvent(new Event('input',{bubbles:true}));
          document.querySelector('#map-search-results .map-search-item').click();
          const card=Array.from(document.querySelectorAll('.gta6-popup-card')).find(el=>
            el.querySelector('.gta6-popup-title').textContent.includes(${JSON.stringify(query)}));
          card.querySelector('.gta6-wp-btn').click();`);
        await cdp.waitFor(`const wp=(await (await fetch('/api/progress',{cache:'no-store'})).json()).activeWaypoint;
          window.__qaDiag={wp};
          return wp?.x===${x} && wp.y===${y} && wp.z===${z};`,query+' GPS coordinates');
        await cdp.eval(`document.querySelector('#btn-waypoint-clear').click();
          LeonidaHDMap.layer._map.closePopup();`);
        await cdp.waitFor(`return !(await (await fetch('/api/progress',{cache:'no-store'})).json()).activeWaypoint &&
          !document.querySelector('.gta6-popup-card');`,query+' GPS cleared');
      }
      assert.deepEqual(await cdp.eval(`
        const pick = window.qaGps.catalogDestination;
        const row = {hash:'0x12345678',wx:5,wy:6,wz:70};
        const pins = [{id:'other',wx:12,wy:9},{id:'street',wx:5,wy:6,wz:0},{id:'roof',wx:5,wy:6,wz:70}]
          .map(pin=>({...pin,gameHash:row.hash}));
        return [pick({...row,placeId:'roof'},pins)?.id,pick(row,pins)?.id,
          pick({...row,wz:40},pins),pick({...row,wz:null},pins)];`),['roof','roof',null,null]);
      const edge = await cdp.eval(`const gps = window.qaGps;
        return gps.markerDestination({x:0,y:0,wx:123}, gps.uvToLatLng(0,0));`);
      assert.deepEqual(edge, {wx:-11344,wy:11216,wz:null});
      await cdp.eval(`
        const original = window.fetch;
        window.fetch = async (...args) => {
          const response = await original(...args);
          if(args[0]==='/api/game/waypoint' && args[1]?.method==='POST') {
            window.fetch = original;
            await new Promise(resolve => {window.releaseGps = resolve;});
          }
          return response;
        };
        window.pendingGps = window.qaGps.setGameWaypoint(-17,42,20,'Race');`);
      await cdp.waitFor(`return window.releaseGps && window.qaGps.state.activeWaypoint?.name==='Race';`, 'Waypoint visible before POST response');
      await cdp.eval(`await fetch('/api/game/waypoint',{method:'DELETE'});`);
      await cdp.waitFor(`return !window.qaGps.state.activeWaypoint;`, 'External GPS clear received');
      assert.equal(await cdp.eval(`window.releaseGps(); await window.pendingGps; return window.qaGps.state.activeWaypoint;`),null);
      record('GPS coordinates','Popup targets, map edges and delayed responses');
    }
    // 3. Global Map Search -> Dropdown visibility -> Click -> Open Marker Popup
    const mergedCard = await cdp.eval(`
      const input = document.getElementById('map-global-search');
      input.value = 'Yellow Loot Box (street performer)';
      input.dispatchEvent(new Event('input',{bubbles:true}));
      const results = document.querySelectorAll('#map-search-results .map-search-item');
      const count = results.length;
      results[0]?.click();
      const next = document.querySelector('.gta6-card-next-photo');
      const photo = document.querySelector('.gta6-card-shot');
      const first = photo?.src;
      next?.click();
      const changed = Boolean(first && first !== photo?.src);
      next?.click();
      const desc = document.querySelector('.gta6-popup-desc')?.textContent || '';
      document.querySelector('.leaflet-popup-close-button')?.click();
      return [count,changed,first === photo?.src,desc.includes('guitar'),desc.includes('performer')];`);
    assert.deepEqual(mergedCard,[1,true,true,true,true],'Legacy name, both descriptions and photo navigation');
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
       const iconOk = Boolean(hit.querySelector('.map-search-item-icon svg'));
       const titleOk = Boolean(hit.querySelector('.map-search-item-title'));
       const subOk = Boolean(hit.querySelector('.map-search-item-sub'));
       hit.click();
       return { count: items.length, iconOk, titleOk, subOk };`,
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
    await cdp.eval(`document.querySelector('.gta6-dark-popup .gta6-found-btn').click();`);
    const afterManual = await cdp.waitFor(
      `return document.querySelector('.gta6-dark-popup .gta6-found-btn.is-found:not(:disabled)')?.textContent?.trim();`,
      'Manual mark confirmed by the current scope'
    );
    assert.ok(afterManual.includes('☑'), `Expected ☑ Found, got ${afterManual}`);

    await cdp.eval(`document.getElementById('btn-profile-new').click();`);
    const profile2Switched = await cdp.waitFor(
      `const sel = document.getElementById('profile-select');
       const label = sel?.options[sel.selectedIndex]?.textContent;
       return label === 'QA Profile 2' && !sel.hasAttribute('aria-busy') ? sel.value : null;`,
      'Switch to newly created QA Profile 2'
    );
    await cdp.eval(`document.querySelector('#catalog-tbody .btn-jump-map')?.click();`);
    const p2BtnState = await cdp.waitFor(
      `const t = document.querySelector('.gta6-dark-popup .gta6-found-btn')?.textContent?.trim();
       return t && t.includes('☐') ? t : null;`,
      'Manual mark isolated in QA Profile 2'
    );
    await cdp.eval(
      `const sel = document.getElementById('profile-select');
       sel.value = 'default';
       sel.dispatchEvent(new Event('change', { bubbles: true }));`
    );
    await cdp.waitFor(`return document.querySelector('#profile-select:not([aria-busy])')?.value === 'default';`, 'Switched back to default profile');
    await cdp.eval(`document.querySelector('#catalog-tbody .btn-jump-map')?.click();`);
    const defBtnState = await cdp.waitFor(
      `const t = document.querySelector('.gta6-dark-popup .gta6-found-btn')?.textContent?.trim();
       return t && t.includes('☑') ? t : null;`,
      'Manual mark preserved on default profile'
    );
    record('5. Manual Mark & Profile Isolation', `profile2="${p2BtnState}" (${profile2Switched}), default="${defBtnState}"`);

    // A real storage event from a same-origin second document must synchronize
    // profile UI, not redirect the first tab's still-visible old-profile state.
    const immediateProfile = await cdp.eval(`const frame=document.createElement('iframe');
      frame.hidden=true; document.body.appendChild(frame); window.__qaProfileFrame=frame;
      frame.contentWindow.localStorage.setItem('lg_active_profile_v1', ${JSON.stringify(profile2Switched)});
      return window.VodkaDB.getActiveProfileId();`);
    assert.equal(immediateProfile,'default','A foreign tab cannot change the active write scope before UI reload');
    await cdp.waitFor(`return document.querySelector('#profile-select:not([aria-busy])')?.value === ${JSON.stringify(profile2Switched)};`, 'Cross-document profile reload');
    await cdp.eval(`document.querySelector('#catalog-tbody .btn-jump-map')?.click();`);
    await cdp.waitFor(`return document.querySelector('.gta6-dark-popup .gta6-found-btn')?.textContent?.trim() === ${JSON.stringify(p2BtnState)};`, 'Other profile mark stays separate');
    await cdp.eval(`window.__qaProfileFrame.contentWindow.localStorage.setItem('lg_active_profile_v1','default');`);
    await cdp.waitFor(`return document.querySelector('#profile-select:not([aria-busy])')?.value === 'default';`, 'Cross-document return to default');
    await cdp.eval(`window.__qaProfileFrame.remove(); document.querySelector('#catalog-tbody .btn-jump-map')?.click();`);
    await cdp.waitFor(`return document.querySelector('.gta6-dark-popup .gta6-found-btn')?.textContent?.trim() === ${JSON.stringify(defBtnState)};`, 'Default mark survives other document profile change');
    record('Cross-document profiles','Real storage event reloads UI and isolates write scope');
    if (process.env.QA_ISOLATED === '1') {
      // The profile selector adopts the new DB scope synchronously. A context
      // click while its async reload is pending must not save the old pins in it.
      const notes = await cdp.eval(`
        const map=qaGps.state.map;
        const choose=id=>{const sel=document.getElementById('profile-select');sel.value=id;sel.dispatchEvent(new Event('change'));};
        const note=(name)=>{const p=window.prompt;window.prompt=(_,value)=>value==='My Note'?name:'qa';
          try{map.fire('contextmenu',{latlng:L.latLng(2,2),originalEvent:{preventDefault(){}}});}finally{window.prompt=p;}};
        note('QA note A');
        const keyA='lootgoblin_custom_pins_default',keyB='lootgoblin_custom_pins_'+${JSON.stringify(profile2Switched)};
        const beforeA=localStorage.getItem(keyA),beforeB=localStorage.getItem(keyB);
        const oldPlaylist=document.getElementById('playlist-count');
        choose(${JSON.stringify(profile2Switched)});
        const busy=qaGps.state.switchingProfile;
        oldPlaylist.value='2';oldPlaylist.dispatchEvent(new Event('change'));
        note('QA transitory note');
        return {busy,beforeA,beforeB,afterA:localStorage.getItem(keyA),afterB:localStorage.getItem(keyB)};
      `);
      assert.ok(notes.busy && JSON.parse(notes.beforeA).some(p=>p.name==='QA note A'), 'Race fixture has an old-profile note and pending reload');
      assert.equal(notes.afterA,notes.beforeA,'Old profile notes preserved');
      assert.equal(notes.afterB,notes.beforeB,'Pending profile reload cannot copy old notes into the destination profile');
      await cdp.waitFor(`return document.querySelector('#profile-select:not([aria-busy])')?.value === ${JSON.stringify(profile2Switched)};`, 'Notes destination profile reload');
      assert.ok(await cdp.eval(`return !(await VodkaDB.getAllProgress()).some(r=>r.itemKey==='checklist:playlists');`),'A stale playlist counter cannot overwrite the destination profile during reload');
      assert.ok(await cdp.eval(`
        const map=qaGps.state.map,p=window.prompt;window.prompt=(_,value)=>value==='My Note'?'QA note B':'qa';
        try{map.fire('contextmenu',{latlng:L.latLng(3,3),originalEvent:{preventDefault(){}}});}finally{window.prompt=p;}
        const b=JSON.parse(localStorage.getItem('lootgoblin_custom_pins_'+${JSON.stringify(profile2Switched)}));
        return b.length===1 && b[0].name==='QA note B';
      `),'A note can still be added after the profile loads');
      await cdp.eval(`const sel=document.getElementById('profile-select');sel.value='default';sel.dispatchEvent(new Event('change'));`);
      await cdp.waitFor(`return document.querySelector('#profile-select:not([aria-busy])')?.value==='default' && qaGps.state.customPins.length===1 && qaGps.state.customPins[0].name==='QA note A';`, 'Original note remains isolated');
      await cdp.eval(`
        localStorage.removeItem('lootgoblin_custom_pins_default');
        localStorage.removeItem('lootgoblin_custom_pins_'+${JSON.stringify(profile2Switched)});
        qaGps.state.customPins=[];
      `);
      record('Custom notes profile reload','No notes migrate during a pending switch; settled additions remain per-profile');
      // Queue a replacement write behind the first transaction of a clear.
      // Filtering and deleting in separate transactions can remove a newer
      // record whose source no longer matches the reset request.
      const atomicClear = await cdp.eval(`
        const db=window.VodkaDB, first='qa-regression:reset-race', second='qa-regression:reset-unmodified';
        const row=(itemKey,source)=>({itemKey,category:'qa-regression',source,collected:true});
        await db.bulkSetProgress([row(first,'qa-before-reset'),row(second,'qa-before-reset')]);
        const clearing=db.clearProgressBySource('qa-before-reset');
        const replacement=db.setProgressItem(row(first,'qa-after-reset'));
        await Promise.all([clearing,replacement]);
        const rows=await db.getAllProgress();
        const retained=rows.some(r=>r.itemKey===first && r.source==='qa-after-reset');
        const deleted=!rows.some(r=>r.itemKey===second);
        await db.clearProgressBySource('qa-after-reset');
        return {retained,deleted};
      `);
      assert.deepEqual(atomicClear,{retained:true,deleted:true},'Reset deletes only the matching current records, never a newer replacement');
      record('Atomic progress reset','Concurrent replacement is preserved; unchanged matching source cleared');
    }

    await sendUdpJson(UDP_PORT, '127.0.0.1', {
      type: 'progress_update', source: 'runtime_hook', category: 'collectibles',
      item_hash: '0x0000000001832c64', native_id:'0xB2C37E9607C2C225', collected: true
    });
    await cdp.waitFor(`return document.querySelector('#tab-cnt-collectibles').textContent === '1/1508';`,
      'Live unnamed pickup before any save');

    // 6. Live UDP Injection (port 8766) covering all 6 exact-hash pin types + gang slots + checklist + region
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
      { category: 'stunts', item_hash: '0x48821fc4', item_name: 'Salton Overpass' },
      { category: 'stunts', item_hash: '0x7aef4d19', item_name: 'Rico Huxley Hotels' },
      { category: 'collectibles', item_hash: '0x94cd88a2', item_name: 'Basketball Hoop #4' },
      { category: 'collectibles', item_hash: '0x7bdb3000', item_name: 'Gold Doubloon #001' },
      { category: 'collectibles', item_hash: '0xe3ac8044', item_name: "Crowex Octane 'Orca'" },
    ]) {
      await sendUdpJson(UDP_PORT, '127.0.0.1', {
        type: 'progress_update',
        source: 'runtime_hook',
        native_id:item.category==='stunts'?'0x37FD10C1898043D5':'0xB2C37E9607C2C225',
        collected: true,
        ...(item.category==='stunts'?{completion_state:1}:{}),
        ...item,
      });
    }
    // Verify legacy random_event proximity packet right on an encounter pin is ignored
    await sendUdpJson(UDP_PORT, '127.0.0.1', {
      type: 'progress_update',
      source: 'random_event',
      category: 'encounters',
      item_hash: '0xdeadbeef',
      pos: { x: -6388, y: 3216, z: 6 },
    });

    // 7. Verify Live Region, Thresholds, KEY VALUABLES, and five auto-tracked categories and one manual category
    const checkRegion = () => cdp.waitFor(
      `const data = await (await fetch('/api/progress', {cache:'no-store'})).json();
       return data.exploredRegions.visited.some(r => r.slug === 'vicecity') ? {txt:'Vice City'} : null;`,
      'Region remains tracked for trophies without a sidebar filter'
    );
    const liveRegion = await checkRegion();
    const liveThresholds = await cdp.waitFor(
      `const txt = document.getElementById('thresholds-list')?.innerText || '';
       return txt.includes('12/') && txt.includes('2/') && txt.includes('3/') ? txt.slice(0, 140) : null;`,
      '100% Thresholds live checklist counters'
    );
    const extras = require('../vendor/gta6-weapons-data/extra_pois.json');
    const encounters = extras.filter(p=>p.subcat==='encounters');
    const coinIds = extras.filter(p=>p.subcat==='doubloons').map(p=>p.id);
    const coinTotal = coinIds.includes('treasure-056') ? 104 : 103;
    if (coinTotal === 103) assert.deepEqual(coinIds.sort(), ['024','028','033','041','050'].map(n=>'treasure-'+n));
    const catalogEvents = encounters.length;
    const eventIds = new Set(encounters.map(p=>p.id));
    assert.equal(eventIds.size, catalogEvents);
    // Exact audited physical baseline: 1,219 distinct encounter pins; the four
    // existing verified one-time starts contribute one logical event.
    assert.equal(catalogEvents, 1219);
    assert.ok(eventIds.has('random-event-1123'));
    for (let n=1032; n<=1038; ++n) assert.ok(eventIds.has('random-event-'+n));
    for (let n=1124; n<=1224; ++n) if (n!==1203) assert.ok(eventIds.has('random-event-'+n));
    assert.ok(!eventIds.has('random-event-1203')); // deliberately absent in the pinned upstream snapshot
    const logicalCatalogEvents = catalogEvents - 3;
    assert.equal(logicalCatalogEvents,1216);
    const all6Counters = await cdp.waitFor(
      `const pills = Array.from(document.querySelectorAll('.g6-subcat-pill'));
       const getCnt = (lbl) => pills.find((p) => p.querySelector('.g6-subcat-label')?.textContent?.trim() === lbl)?.querySelector('.g6-subcat-count')?.textContent?.trim();
       const s = {
         stunts: getCnt('Stunt jumps'),
         bridges: getCnt('Under the bridges'),
         knife: getCnt('Knife flights'),
         hoops: getCnt('Basketball hoops'),
         doubloons: getCnt('Doubloons'),
         watches: getCnt('Luxury watches'),
         encounters: getCnt('Random events'),
       };
       window.__qaDiag = s;
       return s.stunts === '1/130' && s.bridges === '1/202' && s.knife === '1/40' && s.hoops === '0/100' && s.doubloons === '1/${coinTotal}' && s.watches === '1/39' && s.encounters === '0/${logicalCatalogEvents}' ? s : null;`,
      `Five categories updated, hoops ignored and Random events stays 0/${logicalCatalogEvents}`
    );
    record('6-7. 5 Exact-Hash Syncs + Manual Hoops + Thresholds + Regions', `region="${liveRegion.txt}", counts=${JSON.stringify(all6Counters)}`);

    // 8. KEY VALUABLES Gang Ops popup & linked item jump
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
       return true;`,
      'Select Kingpin Bowling operation from search'
    );
    const kvCheck = await cdp.waitFor(
      `const host = document.querySelector('.gta6-dark-popup .gta6-kv-host');
       if (!host || !host.textContent.includes('Office Safe')) return null;
       const takenRows = host.querySelectorAll('.gta6-kv-row.is-taken').length;
       const linkBtn = host.querySelector('.gta6-kv-link:not(:disabled)');
       const txt = host.innerText.replace(/\\s+/g, ' ').trim();
       if (linkBtn) linkBtn.click();
       return { txt, takenRows, hasLink: Boolean(linkBtn) };`,
      'Kingpin Bowling KEY VALUABLES live slots & clickable link'
    );
    const kvJumped = await cdp.waitFor(
      `const t = document.querySelector('.gta6-dark-popup .gta6-popup-title')?.textContent?.trim();
       return t && t !== 'Kingpin Bowling' ? t : null;`,
      'Clicking KEY VALUABLES item opens linked item popup'
    );
    record('8. KEY VALUABLES Slots & Link Jump', `taken=${kvCheck.takenRows}, jumpedTo="${kvJumped}"`);

    // 9. Reset Manual preserves auto-detected marks & live region state while clearing manual marks
    await cdp.eval(`document.getElementById('btn-reset-manual').click();`);
    await cdp.waitFor(
      `const toasts = document.getElementById('toast-container')?.innerText || '';
       return toasts.includes('Manual marks cleared');`,
      'Toast confirming manual marks cleared'
    );
    const liveRegionAfterReset = (await checkRegion()).txt;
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
      'Open Grayson Rail Tunnel after Reset Manual'
    );
    const autoPreserved = await cdp.waitFor(
      `const t = document.querySelector('.gta6-dark-popup .gta6-found-btn')?.textContent?.trim();
       return t?.includes('☑') ? t : null;`,
      'Auto-detected mark preserved after Reset Manual'
    );
    await cdp.eval(`document.querySelector('#catalog-tbody .btn-jump-map')?.click();`);
    const manualCleared = await cdp.waitFor(
      `const t = document.querySelector('.gta6-dark-popup .gta6-found-btn')?.textContent?.trim();
       return t?.includes('☐') ? t : null;`,
      'Manual mark cleared after Reset Manual'
    );
    record('9. Reset Manual Preserves Auto Progress', `manualNow="${manualCleared}", autoPreserved="${autoPreserved}", region="${liveRegionAfterReset}"`);

    // 10. Version and repository link in the sidebar footer
    const footerVisible = () => cdp.eval(`
      const link = document.getElementById('project-link');
      const box = link.getBoundingClientRect();
      return !document.querySelector('#region-chips,#regions-explored-badge,[data-region]') &&
        link.href === 'https://github.com/Matotoru/LootGoblinTracker' &&
        link.textContent.includes('v1.7.8') && box.bottom <= innerHeight && box.width > 0 &&
        link.contains(document.elementFromPoint(box.x + box.width/2, box.y + box.height/2));`);
    assert.equal(await footerVisible(), true);
    await cdp.eval(
      `const inp = document.getElementById('map-global-search');
       inp.value = 'Crowex Octane';
       inp.dispatchEvent(new Event('input', { bubbles: true }));`
    );
    await cdp.waitFor(
      `const hit = Array.from(document.querySelectorAll('#map-search-results .map-search-item')).find((b) => b.textContent.includes('Kingpin Bowling'));
       if (!hit) return null;
       hit.click();
       return true;`,
      'Jump to non-Port-Gellhorn marker via search'
    );
    record('10. Sidebar version and GitHub link', 'Correct URL and installed version, no region chips');

    // 11. All 5 Catalog Tabs + Jump Popup on Weapons & Gang Ops
    const tabResults = {};
    for (const tab of ['vehicles', 'gang_operations', 'robberies', 'weapons', 'collectibles']) {
      await cdp.eval(`document.querySelector('#catalog-tabs .tab[data-tab="${tab}"]')?.click();`);
      const rowCnt = await cdp.waitFor(
        `const active = document.querySelector('#catalog-tabs .tab[data-tab="${tab}"]')?.classList.contains('active');
         const n = document.querySelectorAll('#catalog-tbody tr').length;
         return active && n > 5 ? n : null;`,
        `Catalog tab ${tab} populated`
      );
      tabResults[tab] = rowCnt;
      if (tab === 'weapons' || tab === 'gang_operations') {
        await cdp.eval(`
          window.__qaDiag = Array.from(document.querySelectorAll('.gta6-dark-popup')).map((p) => ({
            title: p.querySelector('.gta6-popup-title')?.textContent?.trim(),
            opacity: getComputedStyle(p).opacity,
            btns: p.querySelectorAll('.leaflet-popup-close-button').length
          }));
          document.querySelectorAll('.leaflet-popup-close-button').forEach((b) => b.click());
        `);
        await cdp.waitFor(`return !document.querySelector('.gta6-dark-popup');`, `Close popup before jumping in ${tab}`);
        await cdp.eval(`document.querySelector('#catalog-tbody .btn-jump-map')?.click();`);
        const pop = await cdp.waitFor(
          `return document.querySelector('.gta6-dark-popup .gta6-popup-title')?.textContent?.trim() || null;`,
          `Show on map popup opened on ${tab} tab`
        );
        tabResults[`${tab}_popup`] = pop;
      }
    }
    record('11. All 5 Catalog Tabs & Jump Popups', JSON.stringify(tabResults));

    // 12. Live Telemetry UDP + Map Toolbar Controls (Follow, Hide Found, Night/Day, Clear Trail)
    await sendUdpJson(UDP_PORT, '127.0.0.1', {
      type: 'telemetry',
      pos: { x: 120.5, y: -340.2, z: 12.0 },
      heading_rad: 1.57,
      in_vehicle: true,
    });
    const telDom = await cdp.waitFor(
      `const x = document.getElementById('tel-x')?.textContent?.trim();
       const y = document.getElementById('tel-y')?.textContent?.trim();
       const m = document.getElementById('tel-mode')?.textContent?.trim();
       return x === '120.5' && y === '-340.2' && m === 'VEHICLE' ? { x, y, m } : null;`,
      'Live UDP telemetry updates HUD coordinates & vehicle mode'
    );
    const mcBeforeHide = await cdp.eval(`return Number(document.getElementById('marker-count')?.textContent || '0');`);
    await cdp.eval(`document.getElementById('btn-hide-found').click();`);
    const mcAfterHide = await cdp.waitFor(
      `const txt = document.getElementById('btn-hide-found')?.textContent || '';
       const mc = Number(document.getElementById('marker-count')?.textContent || '0');
       return txt === 'Hide found' && document.querySelector('#btn-hide-found[aria-pressed=true].active') && mc < ${mcBeforeHide} ? mc : null;`,
      'Hide Found hides collected one-time markers'
    );
    await cdp.eval(`
      document.getElementById('btn-hide-found').click();
      document.getElementById('btn-follow').click();
      document.querySelector('#map-style-switcher button[data-map-style="night"]').click();
      document.getElementById('btn-clear-trail').click();
    `);
    const toolbarAfter = await cdp.eval(`return {
      follow: document.querySelector('#btn-follow.active[aria-pressed=true]')?.textContent?.trim(),
      hide: document.querySelector('#btn-hide-found:not(.active)[aria-pressed=false]')?.textContent?.trim(),
      nightActive: document.querySelector('#map-style-switcher button[data-map-style="night"]')?.classList.contains('active')
    };`);
    assert.ok(toolbarAfter.follow === 'Follow player' && toolbarAfter.hide === 'Hide found' && toolbarAfter.nightActive);
    await cdp.eval(`
      document.getElementById('btn-follow').click();
      document.querySelector('#map-style-switcher button[data-map-style="map"]').click();
    `);
    record('12. Live Telemetry & Toolbar Controls', `tel=${telDom.x},${telDom.y} (${telDom.m}), hideFound=${mcBeforeHide}->${mcAfterHide}`);

    if (process.env.QA_ISOLATED === '1') {
      // Full dashboard regression for issue #24: manual hoops obey Hide Found.
      const hoopId = 'basketball-001';
      const otherHoopId = 'basketball-002';
      const serviceId = await cdp.eval(`const p = qaGps.state.markers.find(m => (m.subcatKey || m.catId) === 'garages' && !m.guideOnly && !qaGps.isMarkerFound(m)); return p?.id || null;`);
      assert.ok(serviceId, 'A permanent garage is available as a control');
      const openPin = id => cdp.eval(`
        const pin = qaGps.state.markers.find(m => m.id === ${JSON.stringify(id)});
        if (!pin) throw Error('Fixture pin missing: ' + ${JSON.stringify(id)});
        const input = document.getElementById('map-global-search');
        input.value = pin.name;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        const hit = [...document.querySelectorAll('.map-search-item')].find(row => row.querySelector('.map-search-item-title')?.firstChild?.textContent === pin.name);
        if (!hit) throw Error('No search result for ' + pin.name);
        hit.click();
        if (qaGps.state.pinPopup?.pin?.id !== pin.id) throw Error('Wrong popup opened');
      `);
      const found = id => cdp.eval(`return qaGps.isMarkerFound(qaGps.state.markers.find(m => m.id === ${JSON.stringify(id)}));`);
      const onMap = id => cdp.eval(`return qaGps.state.canvasMarkerLayer._markers.some(m => m.id === ${JSON.stringify(id)});`);
      const hideFound = () => cdp.eval(`document.getElementById('btn-hide-found').click();`);
      const clickFound = async () => {
        await cdp.eval(`document.querySelector('.gta6-dark-popup .gta6-found-btn').click();`);
        await cdp.waitFor(`return !document.querySelector('.gta6-dark-popup .gta6-found-btn:disabled');`, 'Manual mark response applied');
      };
      await openPin(serviceId);
      await clickFound();
      assert.equal(await found(serviceId), true);
      await openPin(hoopId);
      assert.equal(await found(hoopId), false);
      await clickFound();
      assert.equal(await found(hoopId), true);
      assert.equal(await onMap(hoopId), true, 'A manual hoop stays visible with Hide Found off');
      assert.equal(await cdp.eval(`return !!document.querySelector('.gta6-found-btn.is-found');`), true);
      await hideFound();
      assert.equal(await onMap(hoopId), false, 'Hide Found must omit a manually marked hoop');
      assert.equal(await onMap(otherHoopId), true, 'An unmarked hoop remains visible');
      assert.equal(await onMap(serviceId), true, 'Permanent garages are not hidden');
      assert.equal(await cdp.eval(`return ![...document.querySelectorAll('.map-search-item')].some(row => row.querySelector('.map-search-item-title')?.firstChild?.textContent === qaGps.state.markers.find(m => m.id === ${JSON.stringify(hoopId)}).name);`), true, 'Hide Found also omits the hoop from global search');
      await hideFound();
      assert.equal(await onMap(hoopId), true, 'Turning off Hide Found restores the hoop');
      await openPin(hoopId);
      await clickFound();
      assert.equal(await found(hoopId), false);
      await hideFound();
      assert.equal(await onMap(hoopId), true);
      await clickFound();
      assert.equal(await onMap(hoopId), false, 'Marking a hoop with Hide Found active hides it immediately');
      assert.equal(await cdp.eval(`return !document.querySelector('.gta6-dark-popup');`), true, 'Hidden hoop popup closes');
      await hideFound();
      await openPin(hoopId);
      await clickFound();
      await openPin(serviceId);
      await clickFound();
      assert.equal(await found(hoopId), false);
      assert.equal(await found(serviceId), false);
      await cdp.eval(`document.querySelector('.leaflet-popup-close-button')?.click();`);
      record('12a. Hide Found basketball regression', 'Manual hoop hidden on map and in search, checkmark restored after toggling; unmarked hoop and permanent garage visible');
      // Only the isolated browser profile receives a synthetic historical mark.
      const legacyId='basketball-034',newHoopId='jzqb3b';
      const reviewOpen=()=>cdp.eval(`document.getElementById('btn-legacy-hoops').click();`);
      const reviewLine=id=>cdp.eval(`return [...document.querySelectorAll('#legacy-hoop-review p')].find(p=>p.textContent.includes('['+ ${JSON.stringify(id)} +']'))?.textContent||null;`);
      const reviewClose=()=>cdp.eval(`document.getElementById('legacy-hoop-review')?.close();`);
      const switchQAProfile=async id=>{
        await cdp.eval(`const sel=document.getElementById('profile-select');sel.value=${JSON.stringify(id)};sel.dispatchEvent(new Event('change',{bubbles:true}));`);
        await cdp.waitFor(`return document.querySelector('#profile-select:not([aria-busy])')?.value===${JSON.stringify(id)}&&!qaGps.state.switchingProfile;`,'Legacy review profile switched');
      };
      assert.equal(await cdp.eval(`return qaGps.state.markers.filter(m=>(m.subcatKey||m.catId)==='hoops').length;`),100);
      assert.equal(await cdp.eval(`return qaGps.state.markers.some(m=>m.id===${JSON.stringify(legacyId)});`),false);
      assert.equal(await found(newHoopId),false);
      await cdp.eval(`const st=qaGps.state,record={itemKey:'hoops:'+ ${JSON.stringify(legacyId)},category:'hoops',item_hash:${JSON.stringify(legacyId)},item_name:'Historical guide hoop',source:'manual',collected:true,slotId:st.gameSync?st.slotId:'offline',updatedAt:Date.now()};
        st.progressMap.set(record.itemKey,record);await window.VodkaDB.bulkSetProgress([record]);`);
      await reviewOpen();
      await cdp.waitFor(`return document.getElementById('legacy-hoop-review')?.open===true;`,'Legacy review opened');
      assert.match(await reviewLine(legacyId),/FOUND/);
      await reviewClose();
      await switchQAProfile(profile2Switched);
      await reviewOpen();
      await cdp.waitFor(`return document.getElementById('legacy-hoop-review')?.open===true;`,'Other profile legacy review opened');
      assert.match(await reviewLine(legacyId),/not recorded/);
      await reviewClose();
      await switchQAProfile('default');
      await reviewOpen();
      await cdp.waitFor(`return document.getElementById('legacy-hoop-review')?.open===true;`,'Default profile legacy review restored');
      assert.match(await reviewLine(legacyId),/FOUND/);
      await cdp.eval(`[...document.querySelectorAll('#legacy-hoop-review p')].find(p=>p.textContent.includes('['+${JSON.stringify(legacyId)}+']')).querySelector('button').click();`);
      await cdp.waitFor(`return [...document.querySelectorAll('#legacy-hoop-review p')].some(p=>p.textContent.includes('['+${JSON.stringify(legacyId)}+']')&&p.textContent.includes('CLEARED'));`,'Explicit legacy clear completed');
      assert.equal(await found(newHoopId),false);
      await reviewClose();
      record('12a-2. Legacy hoop review','100 physical pins; isolated old mark shown only in its profile, explicitly cleared; no migration');
      const eventId = 'random-event-001', anotherEventId='random-event-002';
      const eventSelect = '.gta6-encounter-status-select';
      const openEvent = () => openPin(eventId);
      const chooseEventStatus = status => cdp.eval(`
        const select = document.querySelector('${eventSelect}');
        select.value = '${status}'; select.dispatchEvent(new Event('change',{bubbles:true}));
      `);
      const serverEvent = status => cdp.waitFor(`
        const data = await (await fetch('/api/overlay/pins?full=1')).json();
        const p = data.pins.find(pin=>pin.id==='${eventId}');
        return p?.encounterStatus===${status} && p.f===(${status}===2?1:0);
      `,'Server/native event status '+status);
      await openEvent();
      const checkStartedBadge = async n => {
        const label=`Encounters found or started but not completed: ${n}.`;
        await cdp.waitFor(`const pill=document.querySelector('button[data-subcat=encounters]');
          const badge=pill?.querySelector('.g6-encounter-started');
          return pill?.getAttribute('aria-description')===${JSON.stringify(label)} &&
            pill.title.includes(${JSON.stringify(label)}) &&
            ${n ? `badge?.textContent==='!${n}' && badge.title===${JSON.stringify(label)}` : '!badge'};`,
          'Accessible encounter count '+n);
      };
      await checkStartedBadge(0);
      assert.deepEqual(await cdp.eval(`return [...document.querySelector('${eventSelect}').options].map(o=>[o.value,o.textContent.trim()]);`),
        [['0','Not found'],['1','Found / started'],['2','Completed']]);
      assert.equal(await cdp.eval(`return !document.querySelector('.gta6-found-btn') && document.querySelector('${eventSelect}').value==='0';`),true);
      await chooseEventStatus(1);
      await serverEvent(1);
      await cdp.waitFor(`return document.querySelector('${eventSelect}')?.closest('.gta6-encounter-status')?.dataset.status==='1' && !document.querySelector('${eventSelect}').disabled;`,'Started event selector updates after server result');
      assert.equal(await found(eventId),false,'Started is not completed');
      assert.equal(await cdp.eval(`
        const backup = await VodkaDB.exportAllData();
        return backup.progress.some(r=>r.category==='encounters' && r.item_hash==='${eventId}' &&
          r.source==='manual' && r.encounterStatus===1 && r.collected===false);
      `),true,'Backup preserves the explicit intermediate status');

      assert.equal(await found(anotherEventId),false,'Other occurrence independent');
      await checkStartedBadge(1);
      await cdp.eval(`const l=document.getElementById('language-select');l.value='ru';l.dispatchEvent(new Event('change',{bubbles:true}));`);
      await cdp.waitFor(`const p=document.querySelector('button[data-subcat=encounters]');
        return p?.getAttribute('aria-description')===window.LootI18n.t('encounter_unfinished_count').replace('{n}','1') &&
          p.querySelector('.g6-encounter-started')?.title===p.getAttribute('aria-description') && window.LootI18n.getLang()==='ru';`,'Started badge Russian language switched');
      await cdp.eval(`const l=document.getElementById('language-select');l.value='en';l.dispatchEvent(new Event('change',{bubbles:true}));`);
      await checkStartedBadge(1);
      await openPin(anotherEventId);
      await chooseEventStatus(1);
      await checkStartedBadge(2);
      assert.equal(await found(anotherEventId),false);
      await chooseEventStatus(0);
      await checkStartedBadge(1);
      await openEvent();
      await hideFound();
      assert.equal(await onMap(eventId),true,'Hide Found leaves started events visible');
      await chooseEventStatus(2);
      await serverEvent(2);
      await cdp.waitFor(`return !document.querySelector('${eventSelect}') && !qaGps.state.canvasMarkerLayer._markers.some(m=>m.id==='${eventId}');`,'Completed event hidden and popup closed');
      assert.equal(await found(eventId),true);
      assert.equal(await found(anotherEventId),false);
      await hideFound();
      await openEvent();
      assert.equal(await cdp.eval(`return document.querySelector('${eventSelect}').value;`),'2');
      // Native-style scoped HTTP correction updates the open Companion popup.
      assert.equal(await cdp.eval(`
        const scope=await (await fetch('/api/overlay/pins?full=1')).json();
        const {profile,slot,gameSync,scopeVersion}=scope;
        return (await fetch('/api/overlay/pin-toggle',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({profile,slot,gameSync,scopeVersion,id:'${eventId}',encounterStatus:1,found:false})})).status;
      `),200);
      await cdp.waitFor(`return document.querySelector('${eventSelect}')?.value==='1';`,'Native correction arrives at Companion');
      assert.equal(await found(eventId),false);
      await chooseEventStatus(0);
      await serverEvent(0);
      await cdp.waitFor(`return document.querySelector('${eventSelect}')?.value==='0' && !document.querySelector('${eventSelect}').disabled;`,'Reset encounter status');
      await cdp.eval("document.querySelector('.leaflet-popup-close-button')?.click();");
      record('12b. Random encounters: three manual states', 'Explicit selector, authoritative Native/Companion synchronization, independent events, started badge and completed-only Hide Found');
      // A checked range venue / pool table is not the 100% objective: only
      // authoritative gold medals / defeated opponents contribute.
      const thresholdPins=await cdp.eval(`
        return ['shooting-ranges','pool','meditations'].map(subcat=>qaGps.state.markers.find(m=>m.subcatKey===subcat&&(subcat!=='meditations'||m.id==='e7by9x')&&!qaGps.isMarkerFound(m))?.id);
      `);
      assert.ok(thresholdPins.every(Boolean));
      const manualFlag=(id,found)=>cdp.eval(`
        return (await fetch('/api/overlay/pin-toggle',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({id:${JSON.stringify(id)},found:${found}})})).status;
      `);
      for(const pin of thresholdPins) {
        assert.equal(await manualFlag(pin,true),200);
        await cdp.waitFor(`return qaGps.isMarkerFound(qaGps.state.markers.find(m=>m.id===${JSON.stringify(pin)}));`,'Manual venue/table control checked');
      }
      const counts=await cdp.eval(`
        const old=qaGps.state.liveChecklist;
        try {
          const totals=()=>['shootingranges','pool','meditation'].map(key=>qaGps.computeThresholdCurrent({key}));
          const sources={shootingranges:'native',pool:'native',meditation:'native'};
          qaGps.state.liveChecklist={...old,countSources:sources,counts:{...old?.counts,shootingranges:0,pool:0,meditation:0,cat_meditations:12}};
          const noObjectives=totals();
          qaGps.state.liveChecklist={...old,countSources:sources,counts:{...old?.counts,shootingranges:3,pool:2,meditation:16}};
          const exact=totals();
          qaGps.state.liveChecklist={...old,countSources:sources,counts:{...old?.counts,meditation:19}};
          return [noObjectives,exact,qaGps.computeThresholdCurrent({key:'meditation'})];
        } finally {qaGps.state.liveChecklist=old;}
      `);
      assert.deepEqual(counts,[[0,0,0],[3,2,16],null],'Manual pins cannot fabricate gold medals, defeated opponents, or unique meditation stats');
      for(const pin of thresholdPins) {
        assert.equal(await manualFlag(pin,false),200);
        await cdp.waitFor(`return !qaGps.isMarkerFound(qaGps.state.markers.find(m=>m.id===${JSON.stringify(pin)}));`,'Manual control restored');
      }
      record('12c. 100% shooting range, pool and meditation semantics','Manual venues/tables/sites are not gold medals, defeated opponents, or unique meditation stats; live/save objective counts used');
      const checklistAudit=await cdp.eval(`
        const st=qaGps.state,old=st.progressMap,lc=st.liveChecklist,ext=st.extendedProgress,rev=st.reviewedCompletion,sync=st.gameSync;
        try {
          st.progressMap=new Map();st.gameSync=true;st.extendedProgress={};st.reviewedCompletion={...rev,found:new Set()};
          const cases=[['optionaltasks','side-missions'],['gangs','operations'],['bankjobs','banks'],['paydayloans','payday-loans'],['smashngrabs','jewelry'],['stickups','convenience'],['kenton','kenton'],['waink','landmarks'],['underwater','underwater'],['magazines','reading'],['styles','style-magazines'],['stunts','stunt-jumps'],['hoops','hoops'],['drones','drone-races'],['races','races'],['videogames','arcade'],['minigolf','minigolf'],['flamingos','flamingos']];
          const norm=id=>/^[0-9a-f]{1,8}$/.test(id)?id.padStart(8,'0'):id;
          const pins=cases.map(([key,sub])=>st.markers.find(m=>sub==='minigolf'?m.catId==='minigolf'&&m.subcatKey==='golf':m.subcatKey===sub));
          for(let i=0;i<pins.length;i++){const m=pins[i];if(!m)throw Error('Missing checklist test pin '+cases[i].join('/'));st.progressMap.set((m.category||'landmarks')+':'+norm(m.id),{source:'manual',collected:true});}
          const manual=pins.every(m=>qaGps.isMarkerFound(m));
          st.liveChecklist={counts:{cat_flamingos:125,cat_landmarks:200,cat_underwater:33,cat_stunt_jumps:300,kenton:41,story:91,waink:100},countSources:{kenton:'unverified',story:'unverified',waink:'unverified'},checklist:{lines:[]}};
          const uncertain=cases.map(([key])=>qaGps.computeThresholdCurrent({key}));
          const countValues={optionaltasks:25,gangs:3,bankjobs:4,paydayloans:2,smashngrabs:3,stickups:8,kenton:2,stunts:10,drones:6,races:7,videogames:1,minigolf:2,challenges:5,vehicles:100,weapons:25,animals:40};
          const countSources=Object.fromEntries(Object.keys(countValues).map(key=>[key,'native']));
          st.liveChecklist={counts:countValues,countSources,checklist:{lines:[{key:'story',source:'percent',pct:57.25},{key:'waink',source:'percent',count:10,of:100},{key:'underwater',source:'percent',count:2,of:33},{key:'magazines',source:'percent',count:3,of:30},{key:'styles',source:'percent',count:4,of:70}]}};
          st.extendedProgress={scoredHoops:Array.from({length:90},(_,i)=>i),flamingosCompleted:0};
          const exact=cases.map(([key])=>qaGps.computeThresholdCurrent({key}));
          const story=qaGps.computeThresholdCurrent({key:'story'});
          const savedOnly=qaGps.computeThresholdCurrent({key:'flamingos'});
          st.extendedProgress={};const flames=st.markers.filter(m=>m.subcatKey==='flamingos'&&rev.bindings[m.id]).slice(0,3);
          st.reviewedCompletion.found=new Set(flames.map(m=>m.id));const liveLower=qaGps.computeThresholdCurrent({key:'flamingos'});
          st.gameSync=false;const offline=qaGps.computeThresholdCurrent({key:'bankjobs'});
          return {manual,uncertain,exact,story,savedOnly,liveLower,offline};
        } finally {st.progressMap=old;st.liveChecklist=lc;st.extendedProgress=ext;st.reviewedCompletion=rev;st.gameSync=sync;}
      `);
      assert.equal(checklistAudit.manual,true,'Manual map progress remains visible');
      assert.deepEqual(checklistAudit.uncertain,Array(18).fill(null),'Manual and unverified aggregate counts cannot award actual objectives');
      assert.deepEqual(checklistAudit.exact,[25,3,4,2,3,8,2,10,2,3,4,10,90,6,7,1,2,0]);
      assert.equal(checklistAudit.story,57.25);assert.equal(checklistAudit.savedOnly,0);assert.equal(checklistAudit.liveLower,3);assert.equal(checklistAudit.offline,null);
      record('12c2. Checklist exact objective sources','Manual map marks remain; typed counters, saved percentages, full hoop vector, flamingo zero and exact lower bound only');
      // No Paws Clause has four verified start locations, one logical event.
      const oneOff='random-event-065', alternatives=['random-event-065','random-event-336','random-event-357','random-event-360'];
      const groupFound=()=>cdp.eval(`return ${JSON.stringify(alternatives)}.map(id=>qaGps.isMarkerFound(qaGps.state.markers.find(m=>m.id===id)));`);
      const counter=()=>cdp.eval("return document.querySelector('[data-subcat=encounters] .g6-subcat-count')?.textContent.trim();");
      await openPin(oneOff);
      assert.ok(await cdp.eval("return document.querySelector('.gta6-encounter-group')?.textContent.includes('No Paws Clause') && document.querySelector('.gta6-encounter-group').textContent.includes('4');"));
      assert.equal(await counter(),'0/1216','Four alternate starts count once, not four times');
      await cdp.eval("await fetch('/qa-encounter-auto-2',{method:'POST'});");
      await cdp.waitFor(`return ${JSON.stringify(alternatives)}.every(id=>qaGps.isMarkerFound(qaGps.state.markers.find(m=>m.id===id)));`,'Proven saved completion visible at all four starts');
      assert.equal(await counter(),'1/1216','One successful event, four physical checked pins');
      await cdp.waitFor(`return document.querySelector('${eventSelect}')?.value==='2';`,'Open event popup follows automatic group status');
      await hideFound();
      for(const pin of alternatives)assert.equal(await onMap(pin),false);
      await hideFound();
      await openPin(oneOff);
      await chooseEventStatus(1);
      await cdp.waitFor(`return document.querySelector('${eventSelect}')?.value==='1' && !document.querySelector('${eventSelect}').disabled;`,'One manual group edit overrides automatic completion');
      assert.deepEqual(await groupFound(),[false,false,false,false]);assert.equal(await counter(),'0/1216');
      assert.equal(await cdp.eval("return document.querySelector('.g6-encounter-started')?.textContent.trim();"),'!1','Group started once');
      // Native chooses a different physical spawn, and all starts become completed.
      assert.equal(await cdp.eval(`
        const {profile,slot,gameSync,scopeVersion}=await (await fetch('/api/overlay/pins?full=1')).json();
        return (await fetch('/api/overlay/pin-toggle',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({profile,slot,gameSync,scopeVersion,id:'random-event-336',encounterStatus:2,found:true})})).status;
      `),200);
      await cdp.waitFor(`return document.querySelector('${eventSelect}')?.value==='2';`,'Native alternate updates original Companion popup');
      assert.deepEqual(await groupFound(),[true,true,true,true]);assert.equal(await counter(),'1/1216');
      await chooseEventStatus(0);
      await cdp.waitFor(`return document.querySelector('${eventSelect}')?.value==='0' && !document.querySelector('${eventSelect}').disabled;`,'Reset all alternatives');
      await cdp.eval("await fetch('/qa-encounter-auto-2',{method:'POST'});");
      await cdp.waitFor(`return document.querySelector('${eventSelect}')?.value==='0';`,'Explicit manual zero remains authoritative');
      assert.deepEqual(await groupFound(),[false,false,false,false]);assert.equal(await counter(),'0/1216');
      await cdp.eval("document.querySelector('.leaflet-popup-close-button')?.click();");
      record('12d. Reviewed one-time alternative starts','Four verified No Paws Clause locations share one status and count, saved completion/manual override/Native alternate/Hide Found synchronized');



    if(process.env.QA_ISOLATED){
      const reviewed=require('../server/reviewed_completion_links.json').rows;
      const poster=reviewed.find(r=>r.kind==='collection'&&r.category==='playlists'&&r.status==='verified');
      const scored=reviewed.find(r=>r.kind==='hoop'&&r.status==='verified'&&r.id!==hoopId&&r.id!==otherHoopId);
      const base=reviewed.find(r=>r.kind==='stunt'&&r.status==='verified');
      const send=data=>sendUdpJson(UDP_PORT,'127.0.0.1',data);
      const proof={type:'progress_update',category:'collectibles',source:'runtime_hook',item_hash:poster.hashes[0],native_id:'0xB2C37E9607C2C225',collected:true};
      await send({...proof,native_id:'0x1'});await send({...proof,category:'stunts'});await send({...proof,source:'save_parser'});await sleep(100);assert.equal(await found(poster.id),false);
      await send(proof);await cdp.waitFor(`return qaGps.isMarkerFound(qaGps.state.markers.find(m=>m.id===${JSON.stringify(poster.id)}));`,'Exact playlist proof');
      await send({...proof,collected:false});await cdp.waitFor(`return !qaGps.isMarkerFound(qaGps.state.markers.find(m=>m.id===${JSON.stringify(poster.id)}));`,'Exact playlist retraction');
      const jump={type:'progress_update',category:'stunts',source:'runtime_hook',item_hash:base.hashes[0],native_id:'0x37FD10C1898043D5',collected:true,completion_state:1};
      await send(jump);await cdp.waitFor(`return qaGps.isMarkerFound(qaGps.state.markers.find(m=>m.id===${JSON.stringify(base.id)}));`,'Exact BASE jump');
      await send({...jump,collected:false});await cdp.waitFor(`return !qaGps.isMarkerFound(qaGps.state.markers.find(m=>m.id===${JSON.stringify(base.id)}));`,'BASE jump retraction');
      const basket={type:'hoop_score_update',owner_hash:'0x5B5EEFFE',qualifier:scored.hashes[0],native_id:'0x518C0B70EE4A192D',scored:true,ts:Date.now()};
      await send({...basket,owner_hash:'0x1'});await sleep(100);assert.equal(await found(scored.id),false);
      await send(basket);await cdp.waitFor(`return qaGps.isMarkerFound(qaGps.state.markers.find(m=>m.id===${JSON.stringify(scored.id)}));`,'Owner-qualified live score');
      await send({...basket,scored:false,ts:Date.now()});await cdp.waitFor(`return !qaGps.isMarkerFound(qaGps.state.markers.find(m=>m.id===${JSON.stringify(scored.id)}));`,'Score retraction');
      const med=reviewed.find(r=>r.kind==='meditation'&&r.hashes.length===2);
      await cdp.eval(`await fetch('/qa-med-one',{method:'POST'});`);await sleep(100);assert.equal(await found(med.id),false);
      await cdp.eval(`await fetch('/qa-med-two',{method:'POST'});`);await cdp.waitFor(`return qaGps.isMarkerFound(qaGps.state.markers.find(m=>m.id===${JSON.stringify(med.id)}));`,'Both saved meditation variants');
      await cdp.eval(`await fetch('/qa-med-clear',{method:'POST'});`);await cdp.waitFor(`return !qaGps.isMarkerFound(qaGps.state.markers.find(m=>m.id===${JSON.stringify(med.id)}));`,'No stale meditation after negative snapshot');
      const street=reviewed.find(r=>r.category==='street-art'&&r.previousHash&&r.previousHash!==r.hashes[0]);
      assert.equal(await cdp.eval(`return qaGps.state.markers.find(m=>m.id===${JSON.stringify(street.id)}).gameHash;`),street.hashes[0]);
      record('12a2. Exact reviewed live flags','Playlist/jump/hoop typed evidence, rejected wrong owner/source/category/native, saved meditation AND and corrected street identity, live retractions');

      const canonicalCard='1y5jiqk', staleCard='collectible-card-023', cardAlternatives=['6ey59a','1vqccfl'];
      const cardProof={...proof,item_hash:'1ef84be7'};
      await send({...cardProof,category:'stunts'});await send({...cardProof,native_id:'0x1'});
      await send({...cardProof,source:'save_parser'});await sleep(100);
      assert.equal(await found(canonicalCard),false);assert.equal(await found(staleCard),false);
      await send(cardProof);
      await cdp.waitFor(`return qaGps.isMarkerFound(qaGps.state.markers.find(m=>m.id===${JSON.stringify(canonicalCard)}));`,'Exact card variant proof');
      assert.equal(await found(staleCard),false,'Legacy duplicate remains manual');

      const legacyCard=await cdp.eval(`
        const st=qaGps.state,old=st.progressMap;
        try {
          st.progressMap=new Map(old);
          const sites=['6ey59a','1vqccfl','1y5jiqk','collectible-card-023'].map(id=>st.markers.find(m=>m.id===id));
          st.progressMap.set('collectibles:e1e95d20',{source:'manual',collected:true});
          st.progressMap.set('collectibles:1ef84be7',{source:'import',collected:true});
          const legacy=sites.map(m=>qaGps.isMarkerFound(m));
          st.progressMap.set('collectibles:6ey59a',{source:'manual',collected:false});
          const veto=sites.map(m=>qaGps.isMarkerFound(m));
          st.progressMap.set('collectibles:e1e95d20',{source:'runtime_hook',collected:true});
          return [legacy,veto,sites.slice(0,2).map(m=>qaGps.isMarkerFound(m))];
        } finally {st.progressMap=old;}
      `);
      assert.deepEqual(legacyCard,[[true,true,true,false],[false,true,true,false],[false,false]],'Only explicit legacy verified variant marks preserved; physical false wins; candidate and stale auto never inherit');

      await send({...cardProof,item_hash:'e1e95d20'});
      await cdp.waitFor(`return ${JSON.stringify(cardAlternatives)}.every(id=>qaGps.isMarkerFound(qaGps.state.markers.find(m=>m.id===id)));`,'Exact shared variant alternatives');
      await send({...cardProof,collected:false});await send({...cardProof,item_hash:'e1e95d20',collected:false});
      await cdp.waitFor(`return ${JSON.stringify([canonicalCard,...cardAlternatives])}.every(id=>!qaGps.isMarkerFound(qaGps.state.markers.find(m=>m.id===id)));`,'Exact card variant retractions');
      const cardThreshold=await cdp.eval(`
        const st=qaGps.state,old=st.progressMap,lc=st.liveChecklist,ext=st.extendedProgress,sync=st.gameSync;
        try {
          st.progressMap=new Map(old);st.extendedProgress={};st.gameSync=true;
          st.liveChecklist={...lc,counts:{...lc?.counts,cardsets:18}};
          const norm=id=>/^[0-9a-f]{1,8}$/.test(id)?id.padStart(8,'0'):id;
          const all=st.markers.filter(m=>String(m.subcatKey||'').startsWith('cardset:'));
          for(const m of all)st.progressMap.set((m.category||'landmarks')+':'+norm(m.id),{source:'manual',collected:true});
          return [all.length,all.filter(m=>qaGps.isMarkerFound(m)).length,qaGps.computeThresholdCurrent({key:'cardsets'})];
        } finally {st.progressMap=old;st.liveChecklist=lc;st.extendedProgress=ext;st.gameSync=sync;}
      `);
      assert.deepEqual(cardThreshold,[483,483,0],'All physical card pins manually marked cannot prove a game-completed set or trust untyped aggregate');
      await cdp.eval("await fetch('/qa-card-count-3',{method:'POST'});");
      await cdp.waitFor("return qaGps.computeThresholdCurrent({key:'cardsets'})===3;",'Typed save card-set count reaches objective');
      await cdp.eval("await fetch('/qa-card-count-clear',{method:'POST'});");
      await cdp.waitFor("return qaGps.computeThresholdCurrent({key:'cardsets'})===0;",'Removed save authority clears card-set objective');
      const standoutExact=await cdp.eval(`
        const st=qaGps.state,old=st.progressMap,ext=st.extendedProgress,sync=st.gameSync;
        try {
          st.progressMap=new Map(old);st.gameSync=true;
          const p=st.markers.find(m=>m.catId==='standouts'&&m.gameHash);
          const h=p.gameHash,k='vehicles:'+h;
          st.progressMap.set(k,{source:'runtime_hook',collected:true});
          st.extendedProgress={vehicles:[h]};const model=qaGps.isMarkerFound(p);
          st.extendedProgress={standouts:[h]};const exact=qaGps.isMarkerFound(p);
          st.progressMap.set(k,{source:'manual',collected:false});const veto=qaGps.isMarkerFound(p);
          st.progressMap.set(k,{source:'import',collected:true});st.extendedProgress={};st.gameSync=false;
          return [model,exact,veto,qaGps.isMarkerFound(p)];
        } finally {st.progressMap=old;st.extendedProgress=ext;st.gameSync=sync;}
      `);
      assert.deepEqual(standoutExact,[false,true,false,true],'Ordinary model progress cannot mark a Standout; exact saved preset or explicit manual record only');
      record('12a3. Exact card variants and objective','Card source/native/domain guard, explicit two-location variant, stale duplicate manual, all 483 manual markers cannot prove a set; typed save counter only');

    }


      // An actual pickup can confirm its own ID, not an unrelated nearby POI.
      const untypedHash = '071074bd';
      const bottleId = 'message-bottle-001';
      const pos = await cdp.eval(`
        const p = qaGps.state.markers.find(m => m.id === ${JSON.stringify(bottleId)});
        const item = qaAlbum.catalog().collectibles.find(row => row.hash === ${JSON.stringify(untypedHash)});
        if (!p || p.gameHash || qaGps.isMarkerFound(p) || !item || CollectionUI.collectibleGroup(item) !== 'unknown') return null;
        return {x:p.wx,y:p.wy,z:p.wz || 0};
      `);
      assert.ok(pos, 'Fixture includes the unbound bottle and a tracked unknown-group ID');
      await sendUdpJson(UDP_PORT, '127.0.0.1', {type:'progress_update',category:'collectibles',source:'collectible_pickup',item_hash:'0x'+untypedHash,pos});
      await cdp.waitFor(`return qaGps.state.progressMap.get('collectibles:${untypedHash}')?.source === 'collectible_pickup' &&
        qaGps.state.progressMap.get('collectibles:${untypedHash}')?.collected;`, 'Exact unnamed pickup still recorded');
      assert.equal(await cdp.eval(`
        const p = qaGps.state.markers.find(m => m.id === ${JSON.stringify(bottleId)});
        return Boolean(qaGps.isMarkerFound(p) || p.gameHash || qaAlbum.catalog().pickupPlaces[${JSON.stringify(untypedHash)}]);
      `), false, 'An unnamed pickup must not bind or complete the nearby bottle');
      record('12b. Untyped pickup identity', 'Exact unnamed pickup credited; unrelated nearby bottle neither linked nor marked');
      // A reported aggregate 6 cannot mark any of six physical bottle pins or
      // inflate the sidebar. One proven individual flag counts exactly one.
      const bottleCount = "document.querySelector('[data-subcat=bottles] .g6-subcat-count')?.textContent.trim()";
      await cdp.eval("await fetch('/qa-bottles-aggregate',{method:'POST'});");
      await cdp.waitFor("return qaGps.state.extendedProgress?.bottlesFoundCount===6;",'Aggregate bottle diagnostic received');
      assert.equal(await cdp.eval("return "+bottleCount+";"),'0/6');
      assert.equal(await cdp.eval("return qaGps.state.markers.filter(m=>m.subcatKey==='bottles'&&qaGps.isMarkerFound(m)).length;"),0);
      await cdp.eval("await fetch('/qa-bottles-one',{method:'POST'});");
      await cdp.waitFor("return "+bottleCount+"==='1/6';",'One reviewed bottle reflected in physical sidebar');
      assert.equal(await cdp.eval("return qaGps.state.markers.filter(m=>m.subcatKey==='bottles'&&qaGps.isMarkerFound(m)).length;"),1);
      await cdp.eval("await fetch('/qa-bottles-clear',{method:'POST'});");
      await cdp.waitFor("return "+bottleCount+"==='0/6';",'Bottle proof retracted without aggregate inflation');
      record('12b2. Individual bottle count','Aggregate 6 stays diagnostic with 0/6 physical finds; one exact save proof and retraction update the sidebar');
      await cdp.eval("await fetch('/qa-effigy-complete',{method:'POST'});");
      await cdp.waitFor("return qaGps.state.extendedProgress?.skunkApeCompleted===true;",'Kirk mission diagnostic received');
      const effigies=await cdp.eval(`return qaGps.state.markers.filter(m=>m.subcatKey==='effigies').map(m=>[m.id,qaGps.isMarkerFound(m)]);`);
      assert.equal(effigies.length,9);assert.ok(effigies.every(([,found])=>!found),'Quest completion cannot mark nine separate effigy locations');
      const effigyId=effigies[0][0];
      const effigyManual=found=>cdp.eval(`return (await fetch('/api/overlay/pin-toggle',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:${JSON.stringify(effigyId)},found:${found}})})).status;`);
      assert.equal(await effigyManual(true),200);
      await cdp.waitFor(`return qaGps.state.markers.filter(m=>m.subcatKey==='effigies'&&qaGps.isMarkerFound(m)).map(m=>m.id).join()===${JSON.stringify(effigyId)};`,'Only explicitly marked effigy is found');
      assert.equal(await effigyManual(false),200);
      await cdp.waitFor(`return !qaGps.state.markers.some(m=>m.subcatKey==='effigies'&&qaGps.isMarkerFound(m));`,'Manual effigy mark restores zero');
      record('12b3. Individual effigy evidence','Kirk quest complete stays diagnostic; nine physical pins manual only; explicit one-pin correction and clear');


    }

    await cdp.eval(`
      const map=LeonidaHDMap.layer._map;
      window.qaPlayer=Object.values(map._layers).find(l=>l.getElement?.()?.classList.contains('player-dot-icon'));
      window.qaStart=qaPlayer.getLatLng();
      document.querySelector('#screen-gallery').click();
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));`);
    await sendUdpJson(UDP_PORT,'127.0.0.1',{type:'telemetry',x:450,y:-340.2,z:23});
    await cdp.waitFor("return document.querySelector('#tel-z').textContent==='23.0';",'Telemetry continues behind the album');
    assert.equal(await cdp.eval('return qaPlayer.getLatLng().equals(qaStart);'),true,'Hidden map must not animate');
    await cdp.eval("document.querySelector('#screen-map').click();");
    await cdp.waitFor("return Math.abs(qaPlayer.getLatLng().lng*64-450)<1;",'Map catches up without waiting for another packet');
    await cdp.eval('delete window.qaPlayer; delete window.qaStart;');
    const checkResize = async selectors => {
      for (const [width,height,deviceScaleFactor] of [[1366,768,1],[1093,614,1.25],[910,512,1.5],[683,384,2],[390,844,2],[1366,768,1]]) {
        await cdp.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor,mobile:width<600});
        await sleep(300);
        const clipped=await cdp.eval(`
          const errors=[];
          for (const selector of ${JSON.stringify(selectors)}) {
            const el=document.querySelector(selector);
            const r=el?.getBoundingClientRect();
            if(!r || r.width<1 || r.height<1 || r.left < -1 || r.top < -1 ||
              r.right>innerWidth+1 || r.bottom>innerHeight+1 || getComputedStyle(el).visibility!=='visible')
              errors.push([selector,r?.toJSON()]);
          }
          return errors;`);
        assert.deepEqual(clipped,[],JSON.stringify({width,height,deviceScaleFactor,clipped}));
      }
      await cdp.call('Emulation.clearDeviceMetricsOverride');
    };
    for (const [width,height] of [[1366,768],[960,540],[390,844]]) {
      await cdp.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<600});
      const result=await cdp.eval(`
        const gallery=document.querySelector('#screen-gallery'), map=document.querySelector('#screen-map');
        gallery.click();
        if (document.querySelector('.album-grid')) gallery.click();
        document.querySelector('[data-group="vehicles"]').click();
        const grid=document.querySelector('.album-grid');
        grid.scrollTop=grid.scrollHeight*0.57;
        const top=grid.scrollTop;
        map.click();
        gallery.click();
        const restored=document.querySelector('.album-grid');
        const delta=Math.abs(restored.scrollTop-top);
        const fits=['.album-info','.album-grid'].every(sel=>{
          const rect=document.querySelector(sel).getBoundingClientRect();
          return rect.width>0 && rect.height>0 && rect.left>=-1 && rect.right<=innerWidth+1;
        });
        gallery.click();
        map.click();
        return {top,delta,fits};
      `);
      assert.ok(result.top>0 && result.delta<=1 && result.fits,JSON.stringify({width,height,result}));
    }
    await cdp.call('Emulation.clearDeviceMetricsOverride');
    record('Album scroll','Map round trip at 1366x768, 960x540 and 390x844');
    await cdp.eval(`document.querySelector('#screen-gallery').click();
      if(document.querySelector('.album-grid'))document.querySelector('#screen-gallery').click();
      document.querySelector('[data-group="vehicles"]').click();`);
    await checkResize(['.album-grid','.album-info','.album-footer']);
    await cdp.eval("document.querySelector('#screen-gallery').click();document.querySelector('#screen-map').click();");
    if (process.env.QA_ISOLATED && process.env.QA_MEMORY) {
      const samples=[];
      const rounds=Number(process.env.QA_MEMORY_ROUNDS || 4);
      assert.ok(Number.isInteger(rounds) && rounds>=4);
      for(let batch=0;batch<rounds;batch++){
        await cdp.eval(`
          for(let i=0;i<10;i++){
            document.querySelector('#screen-gallery').click();
            if (document.querySelector('.album-grid')) document.querySelector('#screen-gallery').click();
            document.querySelector('[data-group="vehicles"]').click();
            if(document.querySelectorAll('.album-tile').length!==280)throw Error('Missing cars');
            document.querySelector('#screen-map').click();
            await new Promise(resolve=>requestAnimationFrame(resolve));
          }`);
        await sleep(500);
        await cdp.call('HeapProfiler.collectGarbage');
        samples.push({cycles:(batch+1)*10,heapMiB:Math.round((await cdp.call('Runtime.getHeapUsage')).usedSize/104857.6)/10,
          ...(await cdp.call('Memory.getDOMCounters'))});
        if ((batch+1)%20===0) console.log('Stress sample', JSON.stringify(samples.at(-1)));
      }
      console.log('Album memory',JSON.stringify(samples));
      await cdp.eval("document.querySelector('#screen-gallery').click();document.querySelector('#screen-gallery').click();document.querySelector('#screen-map').click();");
    }

    // A stationary player must not restart panning, even when maxBounds clamps the center.
    await cdp.eval(`
      const map = LeonidaHDMap.layer._map;
      map.closePopup();
      window.followQA = {center:map.getCenter(), zoom:map.getZoom(), moves:0, count:()=>followQA.moves++};
      map.on('moveend',followQA.count);
      document.querySelector('#btn-follow').click();
    `);
    for (const zoom of [1.25, 2.5, 4.75, 9]) {
      await cdp.eval(`LeonidaHDMap.layer._map.setView([-340.2/64,120.5/64],${zoom},{animate:false});`);
      const tick = z => sendUdpJson(UDP_PORT,'127.0.0.1',{type:'telemetry', x:120.5, y:-340.2, z});
      await tick(1);
      await cdp.waitFor(`return document.querySelector('#tel-z').textContent === '1.0';`, 'Follow initial position');
      await sleep(350);
      await cdp.eval('followQA.moves=0;');
      for (let i=2;i<=6;i++) { await tick(i); await sleep(50); }
      await cdp.waitFor(`return document.querySelector('#tel-z').textContent === '6.0';`, 'Stationary telemetry processed');
      await sleep(300);
      assert.deepEqual(await cdp.eval(`const map=LeonidaHDMap.layer._map;
        return [map.getZoom(),followQA.moves,!!document.querySelector('.leaflet-tile-loaded')];`),
        [zoom,0,true], 'Repeated stationary packets must leave the map still');
      if (zoom === 4.75) {
        const pan = await cdp.eval(`
          const map = LeonidaHDMap.layer._map;
          const layer = Object.values(map._layers).find(l=>l._hitGrid);
          const origin = layer._lastOrigin;
          const pin = layer._firstVisiblePin;
          const point = () => map.latLngToContainerPoint(pin.latlng);
          const before = point(), hit = layer.hitTestContainerPoint(before);
          map.panBy([50,35],{animate:false});
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
          const after = point();
          const result = [before.distanceTo(after)>28, origin===layer._lastOrigin,
            !!hit && layer.hitTestContainerPoint(after)===hit];
          map.panBy([-50,-35],{animate:false});
          return result;`);
        assert.deepEqual(pan,[true,true,true],'Short pans must reuse pins and move their click targets');
      }
    }
    const panned = await cdp.eval(`
      const map=LeonidaHDMap.layer._map;
      map.panBy([138,90],{animate:false});
      followQA.moves=0;
      return map.getCenter().lng;`);
    await sendUdpJson(UDP_PORT,'127.0.0.1',{type:'telemetry',x:120.6,y:-340.2,z:7,heading_rad:2});
    await cdp.waitFor("return document.querySelector('#tel-z').textContent==='7.0';",'Stationary player turned');
    assert.deepEqual(await cdp.eval('return [LeonidaHDMap.layer._map.getCenter().lng,followQA.moves];'),[panned,0]);
    await sendUdpJson(UDP_PORT,'127.0.0.1',{type:'telemetry',x:500,y:-340.2,z:5});
    await cdp.waitFor(`const map=LeonidaHDMap.layer._map;
      return followQA.moves>0 && Math.abs(map.getCenter().lng*64-500)<4;`, 'Follow resumes when player moves');
    await cdp.eval(`
      const map=LeonidaHDMap.layer._map;
      map.off('moveend',followQA.count);
      document.querySelector('#btn-follow').click();
      document.querySelector('#btn-clear-trail').click();
      map.setView(followQA.center,followQA.zoom,{animate:false});
      delete window.followQA;
    `);
    record('Map stability', 'No stationary pans at 1.25, 2.5, 4.75 and 9. Player movement tracked.');

    // 13. Modals: Calibration Modal/Banner, VODKA/LARPCity Setup Modal, Phone QR Modal
    await cdp.eval(`document.getElementById('btn-calibrate').click();`);
    await cdp.waitFor(`return !document.getElementById('calib-modal')?.classList.contains('hidden');`, 'Calibration modal opened');
    await cdp.eval(`document.getElementById('btn-calib-pick-mode').click();`);
    await cdp.waitFor(`return !document.getElementById('calib-banner')?.classList.contains('hidden');`, 'Calibration pick-mode banner opened');
    await cdp.eval(`document.getElementById('btn-calib-cancel').click();`);
    await cdp.waitFor(`return document.getElementById('calib-banner')?.classList.contains('hidden');`, 'Calibration banner cancelled');

    await cdp.eval(`document.getElementById('btn-vodka-setup').click();`);
    await cdp.waitFor(`return !document.getElementById('vodka-modal')?.classList.contains('hidden') && (document.getElementById('vodka-status-pills')?.children?.length || 0) > 0;`, 'Setup modal opened & loaded');
    await cdp.waitFor("return !document.querySelector('#btn-vodka-save').disabled;",'Setup is interactive');
    await cdp.eval("document.querySelector('[data-runtime-mode=manual]').click()");
    await checkResize(['#vodka-modal .modal-card','#vodka-modal .modal-body','#vodka-modal .modal-header']);
    record('Resize','Album and Setup stay within the viewport from 1x to 2x');
    const manualSwitchOk = await cdp.waitFor("return document.querySelector('[data-runtime-mode=manual]').classList.contains('active') && !/vodka|larp/i.test(document.querySelector('#vodka-modal').innerText);",'Neutral manual mode selected');
    await cdp.eval("document.querySelector('[data-runtime-mode=auto]').click(); document.querySelector('#btn-vodka-save').click()");
    await cdp.eval(`document.querySelector('[data-browse-target="input-vodka-dir"]')?.click();`);
    const fpOpened = await cdp.waitFor(
      `const fp = document.getElementById('folder-picker-modal');
       const drives = document.querySelectorAll('#fp-drives .fp-drive-chip').length;
       const rows = document.querySelectorAll('#fp-list .fp-row').length;
       const btn = document.querySelector('[data-browse-target="input-vodka-dir"]');
       return fp && !fp.classList.contains('hidden') && drives >= 1 && rows >= 1 && btn && !btn.disabled ? { drives, rows, btnText: btn.textContent.trim() } : null;`,
      'Browse button opens in-app folder picker with drives & folders'
    );
    await cdp.eval(`document.getElementById('btn-fp-select').click();`);
    await cdp.waitFor(`return document.getElementById('folder-picker-modal')?.classList.contains('hidden');`, 'Folder picker closes on Select');
    const vodkaPathAfterBrowse = await cdp.eval(`return document.getElementById('input-vodka-dir')?.value?.trim() || '';`);
    assert.ok(vodkaPathAfterBrowse.length > 0, 'Browse folder picker must populate input-vodka-dir');
    if (process.env.QA_ISOLATED) {
      const fixture=JSON.stringify(process.env.QA_SETUP_DIR);
      assert.ok(await cdp.eval(`
        const field=document.querySelector('#input-vodka-dir');
        field.value=${fixture}+'/missing';
        field.dispatchEvent(new Event('input'));
        const previous=window.confirm;
        let asked=false;
        window.confirm=()=>{asked=true;return false;};
        try { document.querySelector('#btn-vodka-close').click(); } finally { window.confirm=previous; }
        return asked && !document.querySelector('#vodka-modal').classList.contains('hidden') &&
          field.value===${fixture}+'/missing' && [2,3].every(n=>document.querySelector('[data-step="'+n+'"]').disabled);`));
      await cdp.eval(`
        document.querySelector('#btn-vodka-save').click();`);
      await cdp.waitFor(`return document.querySelector('#vodka-output.is-error')?.offsetWidth &&
        !document.querySelector('[data-page="1"]').hidden;`, 'Invalid paths block Next');
      assert.equal(await cdp.eval("return (await (await fetch('/api/vodka/config',{cache:'no-store'})).json()).config.vodkaDir;"),'');
      await cdp.eval(`
        document.querySelector('#input-vodka-dir').value=${fixture};
        document.querySelector('#input-save-dir').value='';
        document.querySelector('#btn-vodka-save').click();`);
      await cdp.waitFor(`return !document.querySelector('[data-page="2"]').hidden;`, 'Auto-discovery preserved');
      assert.ok(await cdp.eval(`const config=(await (await fetch('/api/vodka/config',{cache:'no-store'})).json()).config;
        return !config.saveDiscoveryDisabled && !config.saveDir;`));
      await cdp.eval(`
        document.querySelector('#wizard-back').click();
        document.querySelector('#input-save-dir').value=${fixture};
        document.querySelector('#btn-vodka-save').click();`);
      await cdp.waitFor(`return !document.querySelector('[data-page="2"]').hidden;`, 'Paths saved before plugin step');
      assert.ok(await cdp.eval(`const config=(await (await fetch('/api/vodka/config',{cache:'no-store'})).json()).config;
        return config.vodkaDir===${fixture} && config.saveDir===${fixture};`));
      await cdp.waitFor(`return document.querySelector('#plugin-compatibility').innerText.includes('Menyoo');`, 'Menyoo warning');
      await cdp.eval("document.querySelector('#btn-vodka-deploy').click()");
      await cdp.waitFor("return !document.querySelector('#btn-plugin-pause').hidden;",'Installed temporary plugin');
      for (const paused of ['true','false']) {
        await cdp.eval(`const old=window.confirm;window.confirm=()=>true;
          try {document.querySelector('#btn-plugin-pause').click();}finally{window.confirm=old;}`);
        await cdp.waitFor(`return document.querySelector('#btn-plugin-pause').dataset.paused==='${paused}' &&
          document.querySelector('#btn-vodka-deploy').disabled===${paused};`,'Pause state '+paused);
      }
      const larp=path.join(process.env.QA_SETUP_DIR,'Larp');
      const bridge=path.join(larp,'plugins','LootGoblinScriptHookVI.asi');
      async function changeRuntime(mode,dir) {
        await cdp.eval(`document.querySelector('[data-step="0"]').click();
          document.querySelector('[data-runtime-mode=${mode}]').click();
          document.querySelector('#btn-vodka-save').click();
          document.querySelector('#input-vodka-dir').value=${JSON.stringify(dir)};
          document.querySelector('#btn-vodka-save').click();`);
        await cdp.waitFor(`return !document.querySelector('[data-page="2"]').hidden;`, 'Runtime switched to '+mode);
      }
      await changeRuntime('auto',larp);
      for (const accept of [false,true]) {
        assert.ok(await cdp.eval(`let asked=false;
          const old=window.confirm;window.confirm=msg=>{asked=msg.includes('VISE');return ${accept};};
          try {document.querySelector('#btn-vodka-deploy').click();}finally{window.confirm=old;}
          return asked;`));
        if (!accept) assert.equal(fs.existsSync(bridge),false);
      }
      await cdp.waitFor("return !document.querySelector('#btn-plugin-pause').hidden;",'VISE installation complete');
      assert.equal(fs.readFileSync(path.join(larp,'xinput1_4.dll'),'utf8'),'vise_core_bootstrap');
      assert.ok(fs.readFileSync(bridge).equals(fs.readFileSync(path.resolve(__dirname,'../runtime/scripthook-vi/mods-folder/mods/ScriptHookVI.dll'))));
      await changeRuntime('auto',process.env.QA_SETUP_DIR);
      await cdp.eval("document.querySelector('#btn-vodka-save').click()");
    } else {
      await cdp.eval("document.querySelector('#btn-vodka-close').click()");
      await cdp.eval("document.querySelector('#btn-vodka-setup').click()");
      await cdp.waitFor("return !document.querySelector('[data-step=\"3\"]').disabled;",'Configured sync');
      await cdp.eval("document.querySelector('[data-step=\"3\"]').click()");
    }
    assert.ok(await cdp.eval(`
      const btn = document.getElementById('btn-connect-saves');
      btn.scrollIntoView({block: 'center', behavior: 'instant'});
      const r = btn.getBoundingClientRect();
      if (!btn.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2))) return false;
      const previous = window.confirm;
      let asked = false;
      window.confirm = text => { asked = !!text; return false; };
      try { btn.click(); } finally { window.confirm = previous; }
      return asked && !btn.disabled && !!document.getElementById('save-import-status').textContent.trim();
    `), 'Local save import is visible and cancellation leaves it idle');
    await cdp.eval("document.getElementById('btn-vodka-close').click()");

    await cdp.eval(`document.getElementById('btn-phone-qr').click();`);
    const lanUrl = await cdp.waitFor(
      `const modal = document.getElementById('qr-modal');
       const u = document.getElementById('phone-lan-url')?.textContent?.trim();
       return modal && !modal.classList.contains('hidden') && u && u.startsWith('http://') ? u : null;`,
      'Phone QR modal opened with LAN URL'
    );
    await cdp.waitFor(`const img=document.querySelector('#phone-qr-img');
      return img.src.startsWith('data:image/') && img.complete && img.naturalWidth>0;`,'QR rendered locally');
    await cdp.eval(`document.getElementById('btn-qr-close').click();`);
    record('13. Modals (Calibration, Setup, Phone QR)', `manualSwitch=${manualSwitchOk}, lanUrl="${lanUrl}"`);

    // 14. Update Checker API, Local Self-Update Modal & What's New Modal
    const updateApi = await cdp.eval(`return await (await fetch('/api/app/update-check')).json();`);
    assert.equal(updateApi.currentVersion, '1.7.8', 'Update API must report 1.7.8');
    assert.equal(typeof updateApi.canSelfUpdate, 'boolean', 'Update API must expose canSelfUpdate boolean');
    const pillRect = await cdp.eval(
      `const pill = document.getElementById('btn-app-update');
       pill.textContent = '⬆ Update v1.7.8';
       pill.classList.remove('hidden');
       pill.hidden = false;
       if (typeof window.openAppUpdateModal === 'function') {
         window.openAppUpdateModal({
           currentVersion: '1.7.8',
           latestVersion: '1.7.8',
           downloadSize: 28 * 1024 * 1024,
           downloadUrl: 'https://github.com/Matotoru/LootGoblinTracker/releases/download/v1.7.8/Full-LootGoblinTracker-Portable.zip',
           releaseUrl: 'https://github.com/Matotoru/LootGoblinTracker/releases/tag/v1.7.8',
           canSelfUpdate: true,
           requiresPluginReinstall: true,
           highlightsEn: ["Automatic What's New modal", 'Plugin reinstall warning'],
         });
       }
       const r = pill.getBoundingClientRect();
       const m = document.getElementById('app-update-modal');
       const cardRect = m?.querySelector('.modal-card')?.getBoundingClientRect();
       const instBtn = document.getElementById('btn-upd-install');
       const ghLink = document.getElementById('upd-github-link');
       const warnBox = document.getElementById('upd-reinstall-warn');
       const hlBox = document.getElementById('upd-highlights-box');
       const okWarn = Boolean(warnBox && !warnBox.classList.contains('hidden') && warnBox.textContent.trim().length > 5);
       const okHighlights = Boolean(hlBox && !hlBox.classList.contains('hidden') && hlBox.textContent.includes('Plugin reinstall warning'));
       const okModal = Boolean(m && !m.classList.contains('hidden') && cardRect && cardRect.width > 200 && instBtn && !instBtn.disabled && ghLink && okWarn && okHighlights);
       document.getElementById('btn-upd-close')?.click();
       pill.classList.add('hidden');
       pill.hidden = true;

       // Also test What's New / Changelog modal via #btn-whats-new
       document.getElementById('btn-whats-new')?.click();
       await new Promise((res) => setTimeout(res, 250));
       const wnModal = document.getElementById('whats-new-modal');
       const wnLatest = document.getElementById('wn-latest-section');
       const wnCards = document.querySelectorAll('#wn-history-list .wn-release-card').length;
       const okWhatsNew = Boolean(wnModal && !wnModal.classList.contains('hidden') && wnLatest && wnLatest.textContent.includes('1.7.8') && wnCards >= 5);
       document.getElementById('btn-wn-ack')?.click();
       await new Promise((res) => setTimeout(res, 100));
       const okWhatsNewClosed = Boolean(wnModal && wnModal.classList.contains('hidden'));
       return { w: Math.round(r.width), h: Math.round(r.height), okModal, okWhatsNew, okWhatsNewClosed, wnCards };`
    );
    assert.ok(pillRect.w > 40 && pillRect.h > 15, 'Update pill must have visible box when shown');
    assert.equal(pillRect.okModal, true, 'Self-update modal must open visibly with Install button, GitHub link, reinstall warning & highlights');
    assert.equal(pillRect.okWhatsNew, true, 'What\'s New modal must open visibly via #btn-whats-new with >= 5 release cards');
    assert.equal(pillRect.okWhatsNewClosed, true, 'What\'s New modal must close cleanly on #btn-wn-ack');
    record('14. Update Check API, Self-Update & What\'s New Modal', `version=${updateApi.currentVersion}, betaChannel=${updateApi.betaChannel}, modalOk=${pillRect.okModal}, wnCards=${pillRect.wnCards}`);

    // 15. v1.3.0 Interactive UI Features (Game: Live, Sound, EN/RU, Setup Beta+OBS, Filter Presets, Trail, GPS Waypoint, Route Mode, 4 Extended Tabs)
    // Setup can outlast the ten-second telemetry window. Exercise the live pill with a fresh packet.
    await sendUdpJson(UDP_PORT, '127.0.0.1', {type:'telemetry', x:500, y:-340.2, z:5});
    const gameLive = await cdp.waitFor(
      `const gp = document.getElementById('game-pill');
       const txt = document.getElementById('game-status')?.textContent?.trim();
       return gp && gp.classList.contains('is-live') && txt === 'Game: Live' ? txt : null;`,
      'Game: Live pill active after UDP telemetry'
    );

    await cdp.eval(`document.getElementById('btn-sound-toggle').click();`);
    const soundOffTxt = await cdp.eval(`return document.getElementById('btn-sound-toggle')?.textContent?.trim();`);
    assert.equal(soundOffTxt, '🔇 Sound');
    await cdp.eval(`document.getElementById('btn-sound-toggle').click();`);

    async function chooseLanguage(lang) {
      const state = await cdp.eval(`
        const select = document.querySelector('select#language-select');
        select.value = ${JSON.stringify(lang)};
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return [select.value, document.documentElement.lang, localStorage.getItem('lootgoblin_lang')];
      `);
      assert.deepEqual(state, [lang, lang==='zh'?'zh-CN':lang, lang]);
    }
    await chooseLanguage('zh');
    assert.ok(await cdp.eval(`
      return document.querySelector('#btn-vodka-setup').textContent.includes('安装设置') &&
        document.querySelector('[data-subcat="safehouses"] .g6-subcat-label').textContent==='安全屋' &&
        LootI18n.t('encounter_started')==='已发现 / 已开始' &&
        LootI18n.pinLabel('247 - Millport').includes('米尔港') &&
        LootI18n.pinLabel('<img src=x onerror=alert(1)>')==='<img src=x onerror=alert(1)>';
    `));
    await cdp.waitFor(`return (await (await fetch('/api/overlay/state')).json()).config.lang==='zh';`,'Chinese overlay config persisted');
    assert.ok(await cdp.eval(`
      const zone=document.querySelector('#zone-filter'), previousZone=zone.value;
      const input=document.querySelector('#map-global-search');
      const search=value=>{input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));};
      try{
        zone.value='';zone.dispatchEvent(new Event('change'));
        search('247 - Millport');
        const hit=[...document.querySelectorAll('#map-search-results .map-search-item')].some(b=>b.textContent.includes('米尔港'));
        search('24/7 便利店 · 米尔港');
        const matches=[...document.querySelectorAll('#map-search-results .map-search-item')];
        return hit && matches.some(b=>b.textContent.includes('24/7 便利店 · 米尔港'));
      }finally{search('');zone.value=previousZone;zone.dispatchEvent(new Event('change'));}
    `),'English and Chinese names find the same translated marker');
    assert.ok(await cdp.eval(`
      const st=qaGps.state,input=document.querySelector('#map-global-search');
      const zone=document.querySelector('#zone-filter'), oldZone=zone.value;
      const pin=st.markers.find(m=>m.name==='247 - Millport');
      if(!pin)return false;
      const original=st.markers;
      const custom={...pin,id:'qa-custom-name-collision',isCustomPin:true,category:'custom',catId:'custom-note',subcatKey:'custom-note'};
      const search=value=>{input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));};
      try{
        zone.value='';zone.dispatchEvent(new Event('change'));
        st.markers=[custom,pin];
        search('247 - Millport');
        const both=[...document.querySelectorAll('#map-search-results .map-search-item-title')].map(e=>e.textContent);
        search('24/7 便利店 · 米尔港');
        const zh=[...document.querySelectorAll('#map-search-results .map-search-item-title')].map(e=>e.textContent);
        return both.some(x=>x.startsWith('247 - Millport')) && both.some(x=>x.startsWith('24/7 便利店 · 米尔港')) &&
          zh.length===1 && zh[0].startsWith('24/7 便利店 · 米尔港');
      }finally{st.markers=original;zone.value=oldZone;zone.dispatchEvent(new Event('change'));search('');}
    `),'A custom note with the same name as a game marker is never translated');


    // The tracker deliberately denies framing. Exercise separate browser targets
    // using the same isolated Chrome profile and preserve this security header.
    const languagePages=[];
    async function openLanguagePage(src){
      const url=new URL(src,DASHBOARD_URL).href;
      const {targetId}=await cdp.call('Target.createTarget',{url});
      const client=new CdpClient(await waitForCdpTarget(userDataDir,url));
      languagePages.push({targetId,client});
      await client.connect();
      return client;
    }
    try {
      const overlay=await openLanguagePage('/overlay?lang=zh');
      const map=await openLanguagePage('/map-overlay?lang=zh');
      const notif=await openLanguagePage('/notifications?lang=zh');
      const english=await openLanguagePage('/overlay?lang=en');
      await overlay.waitFor(`return document.querySelector('.pct-label')?.textContent==='追踪项目';`,'Chinese OBS overlay text');
      await map.waitFor(`return document.querySelector('[data-i18n="ov_map_title"]')?.textContent==='地图叠加层';`,'Chinese map overlay text');
      await notif.waitFor(`return document.documentElement.lang==='zh-CN';`,'Chinese notification language');
      await english.waitFor(`return document.querySelector('.pct-label')?.textContent==='Tracked Items';`,'English overlay remains explicit');
      assert.equal(await cdp.eval("return localStorage.getItem('lootgoblin_lang');"),'zh','Explicit overlay URLs cannot change the dashboard locale');
      await sleep(500);
      assert.equal(await cdp.eval(`return fetch('/api/notifications/test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({complete:true})}).then(r=>r.ok);`),true);
      await notif.waitFor(`return document.querySelector('.notif-kicker')?.textContent.includes('收集完成');`,'Chinese notification banner',15000);
      await chooseLanguage('ru');
      assert.equal(await overlay.eval("return document.documentElement.lang;"),'zh-CN');
      for(const {client} of languagePages)assert.deepEqual(client.exceptions,[]);
    } finally {
      for(const {client,targetId} of languagePages){client.close();await cdp.call('Target.closeTarget',{targetId});}
      await cdp.call('Page.bringToFront');
    }
    await cdp.waitFor(`return (await (await fetch('/api/overlay/state')).json()).config.lang==='ru';`,'Russian overlay config restored');
    record('Chinese dashboard and browser overlays','Exact UI text, overlay/config/notification locale and explicit URL isolation');
    const ruSetupTxt = await cdp.waitFor(
      `const t = document.getElementById('btn-vodka-setup')?.textContent?.trim();
       return t && t.includes('Настройка') &&
         document.querySelector('[data-subcat="safehouses"] .g6-subcat-label').textContent === 'Убежища' &&
         document.querySelector('[data-i18n="map_important"]').textContent === 'Недвижимость' ? t : null;`,
      'EN/RU language switch applies Russian labels'
    );
    await chooseLanguage('it');
    assert.equal(await cdp.eval("return document.documentElement.lang"),'it');
    assert.ok(await cdp.eval("return document.getElementById('btn-vodka-setup').textContent.includes('Impostazioni')"));
    await chooseLanguage('en');
    await cdp.waitFor(
      `return document.getElementById('btn-vodka-setup')?.textContent?.includes('Setup');`,
      'EN/RU language switch restores English labels'
    );

    await cdp.eval(`document.getElementById('btn-vodka-setup').click();`);
    await cdp.waitFor("return !document.querySelector('#btn-vodka-save').disabled;", 'Setup ready again');
    if (process.env.QA_ISOLATED) assert.equal(await cdp.eval("return document.querySelector('#input-vodka-dir').value;"), process.env.QA_SETUP_DIR);
    await cdp.eval(`document.querySelector('[data-step="4"]').click();`);
    await cdp.call('Emulation.setDeviceMetricsOverride',{width:640,height:360,deviceScaleFactor:1,mobile:false});
    assert.ok(await cdp.eval(`
      const log=document.querySelector('#vodka-output');
      log.classList.remove('hidden');
      log.textContent='long'.repeat(10000);
      const visible=['#wizard-back','#btn-vodka-save','#btn-vodka-close'].every(id=>{
        const el=document.querySelector(id), r=el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      });
      log.scrollTop=100;
      const scrollable=log.scrollTop>0 && log.clientWidth>=log.scrollWidth;
      log.textContent='';
      log.classList.add('hidden');
      return visible && scrollable;`));
    await cdp.call('Emulation.clearDeviceMetricsOverride');
    const betaObsCheck = await cdp.waitFor(
      `const modal = document.getElementById('vodka-modal');
       const chk = document.getElementById('chk-beta-updates');
       const obs = document.getElementById('obs-overlay-url')?.value || '';
       const updBtn = document.getElementById('btn-check-app-update');
       return modal && !modal.classList.contains('hidden') && chk && updBtn && obs.includes('/overlay') ? { obs, checked: chk.checked } : null;`,
      'Setup modal exposes #chk-beta-updates, #btn-check-app-update and OBS overlay URL'
    );
    await cdp.eval(`document.getElementById('btn-check-app-update').click();`);
    await cdp.waitFor(
      `const out = document.getElementById('vodka-output');
       return out && !out.classList.contains('hidden') && out.textContent.includes('1.7.8') ? out.textContent : null;`,
      'Check Updates button shows update check result in Setup output'
    );
    await cdp.eval(`document.getElementById('btn-vodka-close').click();`);

    await cdp.eval(`document.querySelector('#filter-presets .preset-btn[data-preset="weapons"]')?.click();`);
    const weaponsMc = await cdp.waitFor(
      `const mc = Number(document.getElementById('marker-count')?.textContent || '0');
       return mc > 0 && mc < 1000 ? mc : null;`,
      'Weapons filter preset narrows map markers'
    );
    await cdp.eval(`document.querySelector('#filter-presets .preset-btn[data-preset="all"]')?.click();`);
    const allPresetMc = await cdp.waitFor(
      `const mc = Number(document.getElementById('marker-count')?.textContent || '0');
       return mc > 1000 ? mc : null;`,
      'All filter preset restores full map markers'
    );

    if (process.env.QA_ISOLATED) {
      const alignment=await cdp.eval(`
        const native=(await (await fetch('/api/overlay/pins?full=1')).json()).pins;
        const byId=new Map(native.map(pin=>[pin.id,pin]));
        const layer=Object.values(LeonidaHDMap.layer._map._layers).find(l=>l._spatialGrid && Array.isArray(l._markers));
        const matched=layer._markers.filter(p=>byId.has(p.id));
        const missingWeapons=layer._markers.filter(p=>p.subcatKey==='unique-weapons' && !byId.has(p.id));
        const errors=matched.filter(p=>{
          const other=byId.get(p.id);
          return !Number.isFinite(p.wx) || !Number.isFinite(p.wy) ||
            !Number.isFinite(other.wx) || !Number.isFinite(other.wy) ||
            Math.hypot(p.wx-other.wx,p.wy-other.wy)>0.01 ||
            (['easter-eggs','encounters','bottles'].includes(p.subcatKey) && other.gpsZ!==(p.wz ?? 20));
        });
        const album=window.CollectionUI.groupsFor(window.qaAlbum.catalog());
        const linked=Object.fromEntries(album.map(g=>[g.key,g.items.filter(row=>
          row.locations?.length && row.locations.every(p=>byId.has(p.id) &&
            p.wx===byId.get(p.id).wx && p.wy===byId.get(p.id).wy)).length]));
        return {linked,count:matched.length,errors:errors.length,examples:errors.slice(0,8).map(p=>p.id),
          missingWeapons:missingWeapons.map(p=>p.id),weapons:matched.filter(p=>p.subcatKey==='unique-weapons').length};
      `);
      console.log('Album markers',JSON.stringify(alignment.linked));
      assert.equal(alignment.linked.cards,480);
      assert.equal(alignment.linked.coins,103);
      assert.equal(alignment.linked.flamingos,125);
      assert.equal(alignment.linked.rocks,295);
      assert.equal(alignment.linked.kenton,38);
      assert.equal(alignment.linked.street,112);
      assert.equal(alignment.linked.books,7);
      assert.ok(alignment.count>1000);
      assert.deepEqual(alignment.missingWeapons,[]);
      assert.ok(alignment.weapons>100);
      assert.equal(alignment.errors,0,JSON.stringify(alignment));
      record('Companion and Native positions',alignment.count+' shared markers including '+alignment.weapons+' weapons');
    }

    assert.equal(await cdp.eval(`return Boolean(document.getElementById('btn-fog-overlay'));`), false);
    await cdp.eval(`document.getElementById('btn-trail').click();`);
    await cdp.waitFor(`return document.querySelector('#btn-trail[aria-pressed="false"]') &&
      document.getElementById('btn-clear-trail').disabled;`, 'Trail disabled');

    // Waypoint from popup
    await cdp.eval(`document.querySelector('#catalog-tbody .btn-jump-map')?.click();`);
    await cdp.waitFor(`return document.querySelector('.gta6-dark-popup .gta6-wp-btn');`, 'Popup Waypoint button present');
    await cdp.eval(`document.querySelector('.gta6-dark-popup .gta6-wp-btn').click();`);
    const wpPillTxt = await cdp.waitFor(
      `const p = document.getElementById('waypoint-pill');
       const t = document.getElementById('waypoint-pill-text')?.textContent?.trim();
       return p && !p.classList.contains('hidden') && t && t.startsWith('📍') ? t : null;`,
      'Waypoint pill displays after popup Waypoint click'
    );
    const hasToast = (message, count = 1) => `return Array.from(document.querySelectorAll('#toast-container .toast'))
      .filter(el => el.textContent.includes(${JSON.stringify(message)})).reduce((sum,el)=>sum+Number(el.dataset.count || 1),0) >= ${count};`;
    assert.equal(await cdp.eval(hasToast('GPS Waypoint set')), false, 'HTTP acceptance alone cannot confirm GPS');
    const gpsAck = { type: 'waypoint_ack', action: 'set', waypoint_active: true, blip: 0, has_blip_native: false };
    await sendUdpJson(UDP_PORT, '127.0.0.1', { ...gpsAck, ok: false });
    await cdp.waitFor(hasToast('GPS waypoint not confirmed'), 'Previous active pin is not a successful set');
    await sendUdpJson(UDP_PORT, '127.0.0.1', { ...gpsAck, ok: true, waypoint_active: false });
    await cdp.waitFor(hasToast('GPS waypoint not confirmed', 2), 'Inactive waypoint cannot confirm set');
    assert.equal(await cdp.eval(hasToast('GPS Waypoint set')), false);
    await sendUdpJson(UDP_PORT, '127.0.0.1', { ...gpsAck, ok: true });
    await cdp.waitFor(hasToast('In-game GPS Waypoint set'), 'Plugin confirms GPS');
    await cdp.eval(`document.getElementById('btn-waypoint-clear').click();`);
    await cdp.waitFor(`return document.getElementById('waypoint-pill')?.classList.contains('hidden');`, 'Waypoint pill hides after clear');
    assert.equal(await cdp.eval(hasToast('GPS Waypoint cleared')), false, 'HTTP acceptance alone cannot confirm clear');
    await sendUdpJson(UDP_PORT, '127.0.0.1', { ...gpsAck, action: 'clear', ok: false, waypoint_active: false });
    await cdp.waitFor(hasToast('GPS waypoint clear not confirmed'), 'Failed clear is reported');
    await sendUdpJson(UDP_PORT, '127.0.0.1', { ...gpsAck, action: 'clear', ok: true });
    await cdp.waitFor(hasToast('GPS waypoint clear not confirmed', 2), 'Active waypoint cannot confirm clear');
    assert.equal(await cdp.eval(hasToast('GPS Waypoint cleared')), false);
    await sendUdpJson(UDP_PORT, '127.0.0.1', { ...gpsAck, action: 'clear', ok: true, waypoint_active: false });
    await cdp.waitFor(hasToast('In-game GPS Waypoint cleared'), 'Plugin confirms clear');

    // Route planner + Single-Canvas Marker Hit-Testing + Map Tile LRU Cache QA
    await cdp.eval(`document.querySelectorAll('.leaflet-popup-close-button').forEach((b) => b.click());`);
    await cdp.waitFor(`return !document.querySelector('.gta6-dark-popup');`, 'Close popup before canvas pin QA');

    // A popup can close while Leaflet is still animating its offset.
    const mapSettled = `const map=LeonidaHDMap.layer._map;
      return !map._animatingZoom && !map._panAnim?._inProgress;`;
    await cdp.waitFor(mapSettled, 'Finish popup pan before marker click');
    const canvasPinState = await cdp.waitFor(
      `const domPins = document.querySelectorAll('.gta6-map-pin').length;
       const cvs = document.querySelector('canvas.gta6-marker-canvas');
       const stats = typeof window.__markerLayerStats === 'function' ? window.__markerLayerStats() : null;
       return domPins === 0 && cvs && cvs.width > 100 && stats && stats.firstPinClientPos ? { domPins, cw: cvs.width, ch: cvs.height, stats } : null;`,
      'Single-canvas marker layer active with zero DOM SVG pins and rendered hit pin'
    );
    const pinPt = canvasPinState.stats.firstPinClientPos;
    await cdp.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: pinPt.x, y: pinPt.y, button: 'left', clickCount: 1 });
    await cdp.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pinPt.x, y: pinPt.y, button: 'left', clickCount: 1 });
    await cdp.waitFor(`return Boolean(document.querySelector('.gta6-dark-popup .gta6-popup-title'));`, 'Clicking canvas pin opens popup cleanly');
    await cdp.eval(`document.querySelectorAll('.leaflet-popup-close-button').forEach((b) => b.click());`);
    await cdp.waitFor(`return !document.querySelector('.gta6-dark-popup');`, 'Close canvas pin popup');

    // Verify Route Planner works by clicking rendered canvas pin
    await cdp.eval(`document.getElementById('btn-route-mode').click();`);
    await cdp.waitFor(`return document.getElementById('btn-route-mode')?.classList.contains('active');`, 'Route mode ON');
    await cdp.waitFor(mapSettled, 'Finish marker pan before route click');
    const routePinPt = await cdp.eval(`return window.__markerLayerStats()?.firstPinClientPos;`);
    assert.ok(routePinPt && Number.isFinite(routePinPt.x), 'Canvas marker pos available for route click');
    await cdp.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: routePinPt.x, y: routePinPt.y, button: 'left', clickCount: 1 });
    await cdp.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: routePinPt.x, y: routePinPt.y, button: 'left', clickCount: 1 });
    const routeTxt = await cdp.waitFor(
      `const b = document.getElementById('btn-route-clear');
       return b && !b.classList.contains('hidden') && b.textContent.includes('Clear Route') ? b.textContent.trim() : null;`,
      'Route mode adds stop and reveals Clear Route button'
    );
    await cdp.eval(`document.getElementById('btn-route-clear').click(); document.getElementById('btn-route-mode').click();`);

    // Verify Tile LRU Cache hits after zoom-out + zoom-back-in via real UI buttons
    await cdp.eval(`document.querySelector('.leaflet-control-zoom-out')?.click();`);
    await sleep(400);
    await cdp.eval(`document.querySelector('.leaflet-control-zoom-in')?.click();`);
    await sleep(400);
    const tileStatsAfterPan = await cdp.eval(`return window.LeonidaHDMap ? window.LeonidaHDMap.getStats() : null;`);
    assert.ok(tileStatsAfterPan && tileStatsAfterPan.cacheSize > 0, `Tile cache must be populated, got ${JSON.stringify(tileStatsAfterPan)}`);
    assert.ok(tileStatsAfterPan.cacheHits > 0, `Tile LRU cache must have cache hits on zoom/pan back, got ${JSON.stringify(tileStatsAfterPan)}`);

    // 4 Extended Tabs
    const extTabs = {};
    for (const t of ['challenges', 'trophies', 'animals', 'side_missions']) {
      await cdp.eval(`document.querySelector('#catalog-tabs .tab[data-tab="${t}"]')?.click();`);
      const info = await cdp.waitFor(
        `const act = document.querySelector('#catalog-tabs .tab[data-tab="${t}"]')?.classList.contains('active');
         const rows = document.querySelectorAll('#catalog-tbody tr').length;
         const cnt = document.getElementById('tab-cnt-${t}')?.textContent?.trim() || '';
         return act && rows >= 8 ? { rows, cnt } : null;`,
        `Extended tab ${t} populated`
      );
      assert.ok(Number(info.cnt.split('/')[1]) > 0, t + ' needs a nonempty catalog');
      if (t === 'animals') {
        assert.ok(await cdp.eval(`
          const rows = [...document.querySelectorAll('#catalog-tbody tr')];
          const shark = rows.find(row => row.textContent.includes('Blacktip Shark'));
          const gator = rows.find(row => row.textContent.includes('Albino American Alligator'));
          return !!shark && !shark.querySelector('.btn-jump-map') && !!gator?.querySelector('.btn-jump-map');`),
          'Only animals with confirmed locations should have a jump button');
      }
      extTabs[t] = info;
    }
    await cdp.eval(`document.querySelector('#catalog-tabs .tab[data-tab="collectibles"]')?.click();`);

    const countParities = await cdp.eval(`
      const pills = Array.from(document.querySelectorAll('.g6-subcat-pill'));
      const totalOf = (lbl) => {
        const txt = pills.find((p) => p.querySelector('.g6-subcat-label')?.textContent?.trim() === lbl)?.querySelector('.g6-subcat-count')?.textContent?.trim() || '0/0';
        return Number(txt.split('/')[1] || 0);
      };
      return {
        styleMagazines: totalOf('Style magazines'),
        nightclubs: totalOf('Nightclubs'),
        uniqueWeapons: totalOf('Unique weapons'),
        bars: totalOf('Bars'),
        kenton: totalOf("Kenton's treasures"),
        banks: totalOf('Banks'),
        golf: totalOf('Golf'),
        gangTab: document.getElementById('tab-cnt-gang_operations')?.textContent?.trim() || '',
        vehTabTotal: Number((document.getElementById('tab-cnt-vehicles')?.textContent?.split('/')[1]) || 0),
        weapTabTotal: Number((document.getElementById('tab-cnt-weapons')?.textContent?.split('/')[1]) || 0),
        thresholdsCount: document.querySelectorAll('#thresholds-list .threshold-item').length,
        standoutClassPills: document.querySelectorAll('.g6-section[data-sec="standout-vehicles"] .g6-subcat-pill').length,
        standoutSecHasMuscle: Boolean(Array.from(document.querySelectorAll('.g6-section[data-sec="standout-vehicles"] .g6-subcat-label')).some((el) => el.textContent.trim() === 'Muscle Cars'))
      };
    `);
    assert.equal(countParities.styleMagazines, 45, 'Style magazines must be 45');
    assert.equal(countParities.nightclubs, 6, 'Nightclubs must be 6');
    assert.ok(countParities.uniqueWeapons >= 117, `Unique weapons >= 117, got ${countParities.uniqueWeapons}`);
    assert.ok(countParities.bars >= 158, `Bars >= 158, got ${countParities.bars}`);
    assert.equal(countParities.kenton,41, 'Kenton treasure IDs must exclude duplicate dive guides');
    assert.ok(countParities.banks >= 14, `Banks >= 14, got ${countParities.banks}`);
    assert.ok(countParities.golf >= 6, `Golf >= 6, got ${countParities.golf}`);
    assert.equal(countParities.gangTab, '0/40', 'Gang Ops catalog must be 40');
    assert.equal(countParities.thresholdsCount, 35, 'Official 100% thresholds must have all 35 rows');
    assert.ok(countParities.standoutClassPills >= 10 && countParities.standoutSecHasMuscle, 'Standout Vehicles sidebar section must be split by class');
    assert.equal(countParities.vehTabTotal, 280, 'Each Standout preset counts once, excluding base vehicles and unverified pins');
    assert.equal(countParities.weapTabTotal,130,'Only unique weapon kits count, one row per ID');

    record(
      '15. v1.3.0 UI Features & 4 Extended Tabs',
      `game=${gameLive}, ru="${ruSetupTxt}", obs="${betaObsCheck.obs}", wp="${wpPillTxt}", route="${routeTxt}", tabs=${JSON.stringify(extTabs)}, parities=${JSON.stringify(countParities)}`
    );

    // 16. OBS /overlay + Mobile 390x844 Responsive Layout + Final Screenshots
    const ovCheck = await cdp.eval(`
      const r = await fetch('/overlay');
      const txt = await r.text();
      return { status: r.status, hasTitle: txt.includes('LOOTGOBLIN 100%') };
    `);
    assert.equal(ovCheck.status, 200);
    assert.equal(ovCheck.hasTitle, true);

    await cdp.call('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await sleep(250);
    await checkMenus();
    await cdp.eval("document.querySelector('#app-tools summary').click()");
    await sleep(100);
    await cdp.call('Emulation.setDeviceMetricsOverride', {width:640,height:360,deviceScaleFactor:1,mobile:true});
    await cdp.waitFor(`
      const sheet = document.querySelector('#app-tools .tool-sheet');
      const button = document.querySelector('#btn-export');
      button.scrollIntoView({block:'nearest'});
      const r = button.getBoundingClientRect();
      return sheet.getBoundingClientRect().bottom <= document.querySelector('#mobile-nav').getBoundingClientRect().top &&
        document.elementFromPoint(r.x+r.width/2,r.y+r.height/2) === button;`, 'Export accessible after rotation');
    await cdp.eval("document.querySelector('#app-tools summary').click()");
    for (const width of [640, 768]) {
      await cdp.call('Emulation.setDeviceMetricsOverride', {width, height:360, deviceScaleFactor:1, mobile:true});
      await cdp.eval("document.querySelector('#map-tools summary').click()");
      await cdp.waitFor(`
        const sheet = document.querySelector('#map-tools .tool-sheet');
        sheet.scrollTop = sheet.scrollHeight;
        const r = document.querySelector('#btn-clear-trail').getBoundingClientRect();
        return sheet.clientHeight > 50 && sheet.getBoundingClientRect().bottom <=
          document.querySelector('#mobile-nav').getBoundingClientRect().top &&
          document.elementFromPoint(r.x+r.width/2, r.y+r.height/2)?.id === 'btn-clear-trail';`,
        'Landscape map controls reachable at ' + width);
      await cdp.eval("document.querySelector('#map-tools summary').click()");
    }
    await cdp.call('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:2,mobile:true});
    const mobCheck = await cdp.waitFor(
      `const nav = document.getElementById('mobile-nav');
       const navShown = nav && getComputedStyle(nav).display !== 'none';
       const sw = document.documentElement.scrollWidth;
       return navShown && sw <= 395 ? { sw } : null;`,
      'Mobile bottom navigation visible without horizontal overflow'
    );
    await cdp.eval(`document.querySelector('#mobile-nav .mob-nav-btn[data-mob-pane="filters"]')?.click();`);
    await cdp.waitFor(`return getComputedStyle(document.querySelector('.sidebar')).display !== 'none';`, 'Mobile Filters pane opens');
    assert.equal(await footerVisible(), true);
    await cdp.eval(`document.querySelector('#mobile-nav .mob-nav-btn[data-mob-pane="catalog"]')?.click();`);
    await cdp.waitFor(`return getComputedStyle(document.querySelector('.catalog-pane')).display !== 'none';`, 'Mobile Checklist pane opens');
    await cdp.eval(`document.querySelector('#mobile-nav .mob-nav-btn[data-mob-pane="map"]')?.click();`);
    await sleep(250);
    const mobileShotPath = path.join(path.dirname(SCREENSHOT_PATH), 'v1.3.0_mobile_qa.png');
    fs.mkdirSync(path.dirname(mobileShotPath), { recursive: true });
    const mobShot = await cdp.call('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(mobileShotPath, Buffer.from(mobShot.data, 'base64'));

    await cdp.call('Emulation.clearDeviceMetricsOverride');
    await sleep(250);

    // Open Kingpin Bowling popup for desktop screenshot verification of live KEY VALUABLES
    await cdp.eval(
      `const inp = document.getElementById('map-global-search');
       inp.value = 'Kingpin Bowling';
       inp.dispatchEvent(new Event('input', { bubbles: true }));`
    );
    await cdp.waitFor(
      `const op = Array.from(document.querySelectorAll('#map-search-results .map-search-item')).find((b) => /kingpin bowling/i.test(b.textContent) && !/crowex/i.test(b.textContent));
       if (!op) return null;
       op.click();
       return true;`,
      'Open Kingpin Bowling for final screenshot'
    );
    await cdp.waitFor(`return document.querySelector('.gta6-dark-popup .gta6-kv-host')?.textContent?.includes('Office Safe');`, 'Kingpin Bowling KEY VALUABLES visible for screenshot');
    await sleep(350);

    const shot = await cdp.call('Page.captureScreenshot', { format: 'png' });
    const udp = data => sendUdpJson(UDP_PORT, '127.0.0.1', data);
    const move = x => udp({ type: 'telemetry', x, y: 120, z: 2 });
    const reload = async () => {
      await cdp.eval(`window.__oldPage = true;`);
      await cdp.call('Page.reload');
      await cdp.waitFor(`return !window.__oldPage && document.querySelector('#ws-dot.connected') &&
        document.getElementById('ws-status')?.textContent.trim() === window.LootI18n.t('ws_connected');`, 'Reconnect after reload');
    };
    await cdp.eval(`await fetch('/api/game/waypoint', {method:'POST', body:JSON.stringify({x:900,y:120})});`);
    await cdp.waitFor(`return !!document.querySelector('.gta6-wp-pin');`, 'GPS marker visible');
    await move(895);
    await cdp.waitFor(`return !document.querySelector('.gta6-wp-pin') && document.querySelector('#waypoint-pill').hidden;`, 'Arrival clears pin and pill');
    const drivenModel={type:'progress_update',category:'vehicles',source:'runtime_hook',native_id:'0x37FD10C1898043D5',collected:true};
    await udp({...drivenModel,item_hash:'0x00000000c1e908d2'});
    await cdp.waitFor(`window.__qaDiag = { vehicles: document.querySelector('#tab-cnt-vehicles').textContent,
      rows: (await VodkaDB.getAllProgress()).filter(x => x.category === 'vehicles').map(x => x.itemKey) };
      return window.__qaDiag.vehicles === '0/280' && window.__qaDiag.rows.includes('vehicles:c1e908d2');`, 'Base model saved separately', 3500);
    for (const hash of ['55d2367e','6a3806d9']) await udp({...drivenModel,item_hash:hash});
    await sleep(150);
    assert.equal(await cdp.eval(`return document.querySelector('#tab-cnt-vehicles').textContent;`),'0/280','Runtime preset/alias cannot prove saved Standout');
    const exactStandoutCount=process.env.QA_ISOLATED==='1'?1:0;
    if(exactStandoutCount){
      await cdp.eval("await fetch('/qa-standout-exact',{method:'POST'});");
      await cdp.waitFor(`return document.querySelector('#tab-cnt-vehicles').textContent === '1/280';`, 'Exact saved Standout counts once');
    }
    await udp({ type: 'checklist_update', counts: { cat_playlists: 7, hoops: 8, stunts: 13 } });
    await cdp.waitFor(`return [...document.querySelectorAll('.threshold-item')].some(item =>
      /stunt/i.test(item.textContent) && item.querySelector('.threshold-nums').textContent.startsWith('13/'));`, 'Music discovery update received');
    assert.equal(await cdp.eval(`return document.querySelector('#playlist-count').value;`), '');
    await udp({ type: 'checklist_update', counts: { playlists: 4, stunts: 14 } });
    await cdp.waitFor(`return [...document.querySelectorAll('.threshold-item')].some(item =>
      /stunt/i.test(item.textContent) && item.querySelector('.threshold-nums').textContent.startsWith('14/'));`, 'Untrusted aggregate received');
    assert.equal(await cdp.eval(`return document.querySelector('#playlist-count').value;`), '');
    if(process.env.QA_ISOLATED){
    const exactPlaylist = await cdp.eval(`
      const st=qaGps.state, old=st.extendedProgress, sync=st.gameSync;
      try {
        const count=()=>qaGps.computeThresholdCurrent({key:'playlists'});
        st.gameSync=true; st.extendedProgress={playlistCompletion:{sniper:0}}; const partial=count();
        st.extendedProgress={playlistCompletion:{sniper:1,vault:0}}; const sniper=count();
        st.extendedProgress={playlistCompletion:{vault:1}}; const replaced=count();
        st.extendedProgress={playlistCompletion:{sniper:1,vault:1}}; const both=count();
        st.gameSync=false; const disabled=count();
        return [partial,sniper,replaced,both,disabled];
      } finally {st.extendedProgress=old;st.gameSync=sync;}
    `);
    assert.deepEqual(exactPlaylist,[0,1,1,2,0],'Exact groups count once; replacement never unions prior slot evidence');
    }
    assert.deepEqual(await cdp.eval(`return [...document.querySelector('#playlist-count').options].map(o=>o.value);`),['','0','1','2']);
    await cdp.eval(`
      const count = document.querySelector('#playlist-count');
      count.value = '2';
      count.dispatchEvent(new Event('change'));
      document.querySelector('[data-preset="weapons"]').click();
      document.querySelector('#btn-hide-found').click();
      document.querySelector('[data-tab="vehicles"]').click();
      const search = document.querySelector('#catalog-search');
      search.value = 'Banshee';
      search.dispatchEvent(new Event('input'));
      const subcat = document.querySelector('#catalog-subcat-filter');
      subcat.value = 'Standout • Sports';
      subcat.dispatchEvent(new Event('change'));
      const f = document.querySelector('#catalog-status-filter');
      f.value = 'remaining';
      f.dispatchEvent(new Event('change'));
      await VodkaDB.bulkSetProgress([
        {itemKey:'weapons:0094be96',item_hash:'0094be96',category:'weapons',source:'runtime_hook',collected:true},
        {itemKey:'weapons:026f10c5',item_hash:'026f10c5',category:'weapons',source:'manual',collected:false}
      ]);`);
    await reload();
    await cdp.waitFor(`return document.querySelector('[data-preset="weapons"].active') &&
      document.querySelector('#btn-hide-found.active') &&
      document.querySelector('#btn-trail[aria-pressed="false"]') && document.querySelector('[data-tab="vehicles"].active') &&
      document.querySelector('#catalog-status-filter').value === 'remaining' &&
      document.querySelector('#catalog-search').value === 'Banshee' &&
      document.querySelector('#catalog-subcat-filter').value === 'Standout • Sports' &&
      document.querySelector('#tab-cnt-vehicles').textContent.startsWith('${exactStandoutCount}/') &&
      document.querySelector('[data-subcat="unique-weapons"].is-active') &&
      !document.querySelector('[data-subcat="garages"].is-active') &&
      document.querySelector('#playlist-count').value === '2' && !document.querySelector('.gta6-wp-pin') &&
      document.querySelector('#tab-cnt-weapons').textContent.startsWith('0/');`, 'Profile filters and corrections survive reload');
    const checkInventory = `const all = await VodkaDB.getAllProgress();
      return all.some(r => r.itemKey === 'weapons:0094be96' && r.collected && r.source === 'weapon_owned') &&
        all.some(r => r.itemKey === 'weapons:026f10c5' && !r.collected && r.source === 'manual') &&
        document.querySelector('#tab-cnt-weapons').textContent.startsWith('1/');`;
    const savedVehicleState=await cdp.eval(`const items=(await VodkaDB.getAllProgress()).filter(r=>r.category==='vehicles');
      const ext=(await (await fetch('/api/progress',{cache:'no-store'})).json()).extendedProgress;
      return {base:items.some(r=>r.itemKey==='vehicles:c1e908d2'&&r.collected),
        forged:items.some(r=>['vehicles:55d2367e','vehicles:6a3806d9'].includes(r.itemKey)&&r.source==='runtime_hook'&&r.collected),
        exact:ext?.standouts||[]};`);
    assert.equal(savedVehicleState.base,true,'Real base-model stat remains independently stored');
    assert.equal(savedVehicleState.forged,false,'No forged runtime Standout or alias record');
    if(exactStandoutCount)assert.deepEqual(savedVehicleState.exact,['6a3806d9']);
    await udp({ type: 'progress_update', category: 'weapons', item_hash: '0x026f10c5', source: 'weapon_owned' });
    if (process.env.QA_ISOLATED === '1') {
      const dropped = await fetch(new URL('/qa-disconnect', DASHBOARD_URL), { method:'POST' });
      assert.equal(dropped.status, 200);
      await cdp.waitFor(`return document.getElementById('ws-status').textContent.trim() !== 'Connected';`, 'Socket closed');
    }
    await udp({ type: 'progress_update', category: 'weapons', item_hash: '0x0094be96', source: 'weapon_owned' });
    await cdp.waitFor(checkInventory, 'Recover missed inventory event on WebSocket reconnect');
    await move(100);
    await move(200);
    await cdp.waitFor(`return document.querySelector('#tel-x').textContent.trim() === '200.0';`, 'Movement while trail disabled');
    await cdp.waitFor(checkInventory, 'Manual exclusion and inventory acquisition');
    const hasLine = `const d = document.querySelector('path.player-trail')?.getAttribute('d') || ''; return d.includes('L');`;
    assert.equal(await cdp.eval(hasLine), false);
    await cdp.eval(`document.querySelector('#btn-trail').click();`);
    await move(300);
    await cdp.waitFor(`return document.querySelector('#tel-x').textContent.trim() === '300.0';`, 'Trail starts fresh');
    assert.equal(await cdp.eval(hasLine), false);
    await move(500);
    await cdp.waitFor(hasLine, 'Trail draws after re-enable');
    await cdp.eval(`document.querySelector('#btn-trail').click();`);
    await cdp.waitFor(`return !document.querySelector('path.player-trail')?.getAttribute('d')?.includes('L');`, 'Trail removed immediately');
    await cdp.eval(`document.querySelector('[data-subcat="garages"]').click();`);
    await reload();
    await cdp.waitFor(`return document.querySelector('[data-subcat="garages"].is-active') &&
      document.querySelector('[data-subcat="unique-weapons"].is-active') &&
      !document.querySelector('#filter-presets .active');`, 'Custom map selection survives reload');
    const searchCheck=await cdp.eval(`
      const field=document.querySelector('#filter-search');
      const set=value=>{field.value=value;field.dispatchEvent(new Event('input'));};
      const active=()=>Array.from(document.querySelectorAll('[data-subcat].is-active'),b=>b.dataset.subcat).sort().join();
      const before=active();
      const pill=document.querySelector('[data-subcat="garages"]');
      const section=pill.closest('.g6-section');
      const button=section.querySelector('[data-sec-eye]');
      const collapsed=section.classList.contains('is-collapsed');
      set('garages');
      const visible=!pill.hidden && !section.hidden && section.querySelectorAll('[data-subcat]:not([hidden])').length===1;
      button.click();
      const changed=active()!==before;
      button.click();
      set('not-a-real-category');
      const empty=!document.getElementById('filter-no-results').hidden;
      set('');
      return [visible,changed,empty,active()===before,collapsed===section.classList.contains('is-collapsed')];`);
    assert.deepEqual(searchCheck,[true,true,true,true,true],'Category search and scoped toggles');
    const filterTiming=await cdp.eval(`
      const get=()=>document.querySelector('[data-subcat="garages"]');
      const original=get();
      const startCount=document.getElementById('marker-count').textContent;
      original.focus({preventScroll:true});
      const timings=[];
      for(let i=0;i<12;i++){
        const before=get().classList.contains('is-active');
        const t=performance.now();
        get().click();
        timings.push(performance.now()-t);
        if(get().classList.contains('is-active')===before) throw Error('Filter did not toggle');
      }
      return {ms:timings.sort((a,b)=>a-b)[6],focused:document.activeElement===original,
        restored:startCount===document.getElementById('marker-count').textContent};`);
    console.log('Filter timing',filterTiming);
    assert.ok(filterTiming.restored);
    assert.ok(filterTiming.focused, 'Filter toggles should retain keyboard focus');
    const presetUi=await cdp.eval(`
      const el=id=>document.getElementById(id);
      const add=name=>{
        el('save-preset').click();
        el('preset-name').value=name;
        el('preset-star').click();
        el('preset-submit').click();
      };
      add('Garage & weapons');
      el('saved-filters').value='quick:loot';
      el('saved-filters').dispatchEvent(new Event('change'));
      const loot=!!document.querySelector('[data-subcat="scoops"].is-active');
      add('Weekend');
      el('manage-presets').click();
      const dlg=el('preset-dialog');
      const rect=dlg.getBoundingClientRect();
      document.querySelector('.preset-row button:nth-child(4)').click();
      return [loot,dlg.open,rect.top>=0 && rect.bottom<=innerHeight,
        document.querySelector('.preset-row button').textContent.includes('Weekend'),
        el('favorite-filters').children.length];`);
    assert.deepEqual(presetUi,[true,true,true,true,2]);
    const presetShot=await cdp.call('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync(path.join(path.dirname(SCREENSHOT_PATH),'presets.png'),Buffer.from(presetShot.data,'base64'));
    await cdp.eval(`
      document.querySelector('.preset-row button:nth-child(5)').click();
      document.getElementById('preset-name').value='Loot run';
      document.getElementById('preset-submit').click();
      document.querySelector('[data-preset="none"]').click();
      document.getElementById('btn-hide-found').click();
      document.querySelector('#favorite-filters button:last-child').click();`);
    await reload();
    await cdp.waitFor(`const config=(await (await fetch('/api/overlay/state')).json()).config;
      return config.filterCount===2 && document.querySelector('#favorite-filters .active')?.textContent.includes('Garage') &&
        document.querySelector('#btn-hide-found.active') && document.querySelector('[data-subcat="garages"].is-active') &&
        document.querySelector('[data-subcat="unique-weapons"].is-active');`,'Named preset and hide found restored');
    assert.equal(await cdp.eval(`const res=await fetch('/api/overlay/config',{method:'POST',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({presetStep:1})});
      const {config}=await res.json();
      return config.filterName==='Loot run' && config.activeCategories.includes('scoops');`),true);
    await cdp.eval(`
      const originalFetch=window.fetch;
      window.libraryAttempts=0;
      window.fetch=async (url,options)=>{
        if(url==='/api/overlay/config' && options?.method==='POST' &&
            JSON.parse(options.body).filterLibrary?.length===2 &&
            JSON.parse(options.body).filterLibrary[0].name==='Garage & weapons' &&
            ++window.libraryAttempts===1) return new Response('',{status:503});
        return originalFetch(url,options);
      };
      window.restoreLibraryFetch=()=>{window.fetch=originalFetch;};
    `);
    const presetIO=await cdp.eval(`
      const el=id=>document.getElementById(id);
      el('manage-presets').click();
      const original=HTMLAnchorElement.prototype.click;
      let download;
      HTMLAnchorElement.prototype.click=function(){download=fetch(this.href).then(r=>r.json());};
      try { el('preset-export').click(); } finally { HTMLAnchorElement.prototype.click=original; }
      const data=await download;
      const importFile=async obj=>{
        const dt=new DataTransfer();
        dt.items.add(new File([JSON.stringify(obj)],'presets.json',{type:'application/json'}));
        el('preset-file').files=dt.files;
        await el('preset-file').onchange();
      };
      await importFile(data);
      const rejected=!!el('preset-error').textContent && el('preset-list').children.length===2;
      const prior=window.confirm;
      window.confirm=()=>true;
      try { document.querySelector('.preset-row button:last-child').click(); } finally {window.confirm=prior;}
      const deleted=el('preset-list').children.length===1;
      await importFile({version:1,presets:[data.presets[0]]});
      const restored=el('preset-list').children.length===2 && !el('preset-error').textContent;
      await importFile({version:1,presets:[{...data.presets[0],name:'Invalid',subcats:['missing-category']}]});
      const invalid=!!el('preset-error').textContent && el('preset-list').children.length===2;
      el('preset-close').click();
      return [data.version,data.presets[0].name,rejected,deleted,restored,invalid];`);
    assert.deepEqual(presetIO,[1,'Loot run',true,true,true,true]);
    await cdp.waitFor(`const config=(await (await fetch('/api/overlay/state')).json()).config;
      return window.libraryAttempts>=2 && config.filterCount===2;`, 'Latest preset list retried after temporary server failure');
    await cdp.eval('window.restoreLibraryFetch(); delete window.restoreLibraryFetch; delete window.libraryAttempts;');
    record('Named presets','Create, favorite, reorder, rename, restore, Native selection, delete and JSON round trip');
    await cdp.eval(`document.querySelectorAll('[data-sec-eye]').forEach(b => {
      const current = document.querySelector('[data-sec-eye="' + b.dataset.secEye + '"]');
      if (current.closest('.g6-section').querySelector('[data-subcat].is-active')) current.click();
    });`);
    await reload();
    assert.equal(await cdp.eval(`return document.querySelector('#marker-count').textContent;`), '0');
    await cdp.waitFor(checkInventory, 'Manual exclusion and inventory acquisition');
    await cdp.eval(`const p = document.querySelector('#profile-select'); p.value = 'qa-profile-2';
      p.dispatchEvent(new Event('change'));`);
    await cdp.waitFor(`return !document.querySelector('#profile-sync').checked &&
      document.querySelector('#playlist-count')?.value === '' &&
      document.querySelector('#tab-cnt-vehicles').textContent.startsWith('0/');`, 'New profile excludes earlier game progress');
    await cdp.waitFor(`return !document.querySelector('#favorite-filters button') &&
      (await (await fetch('/api/overlay/state')).json()).config.filterCount===0;`,'Profile isolates saved presets');
    await reload();
    await cdp.waitFor(`return !document.querySelector('#profile-sync').checked &&
      document.querySelector('#tab-cnt-vehicles').textContent.startsWith('0/');`, 'Offline profile survives reload');
    assert.ok(await cdp.eval(`
      const rows = await VodkaDB.importAllData({progress:[
        {category:'weapons', itemKey:'weapons:0094be96', source:'runtime_hook', collected:true},
        {category:'encounters', itemKey:'encounters:event', source:'random_event', collected:true}
      ]});
      return !rows.some(r => ['weapons:0094be96','encounters:event'].includes(r.itemKey));`),
      'Legacy shop and random events must not return from backups');
    const backupCheck=await cdp.eval(`
      const db=window.VodkaDB;
      const snapshot=await db.exportAllData();
      await db.saveBeforeUpdate();
      const saved=await db.getRecovery('update');
      const before=await db.getRecovery('import');
      let rejected=false;
      try { await db.importAllData({progress:[{itemKey:'p:default::test',collected:true}]}); } catch { rejected=true; }
      const unchanged=JSON.stringify(before)===JSON.stringify(await db.getRecovery('import'));
      const original=db.getActiveProfileId();
      const pending=db.importAllData({progress:[{itemKey:'collectibles:qa-race',collected:true,source:'manual'}]});
      db.setActiveProfile('default');
      let isolated=false;
      try {await pending;} catch {isolated=true;}
      isolated=isolated && !(await db.getAllProgress()).some(r=>r.itemKey==='collectibles:qa-race') && !(await db.getRecovery('update'));
      db.setActiveProfile(original);
      return [!!before,saved.profileId===original,JSON.stringify(snapshot.progress)===JSON.stringify(saved.progress),rejected,unchanged,isolated];`);
    assert.deepEqual(backupCheck,[true,true,true,true,true,true],'Recovery snapshots and profile isolation');
    const backupABA=await cdp.eval(`
      const db=VodkaDB, profile=db.getActiveProfileId();
      const before=JSON.stringify(await db.getRecovery('import'));
      const job=db.importAllData({progress:[{itemKey:'collectibles:qa-import-aba',collected:true,source:'manual'}]});
      db.setActiveProfile('default');db.setActiveProfile(profile);
      let rejected=false;
      try{await job;}catch{rejected=true;}
      const untouched=!(await db.getAllProgress()).some(r=>r.itemKey==='collectibles:qa-import-aba');
      return [rejected,untouched,before===JSON.stringify(await db.getRecovery('import'))];`);
    assert.deepEqual(backupABA,[true,true,true],'A->B->A must not resume a stale import or overwrite recovery');
    assert.ok(await cdp.eval(`
      const db=VodkaDB, profile=db.getActiveProfileId();
      const before=JSON.stringify(await db.getRecovery('import'));
      const input=document.querySelector('#file-import'), dt=new DataTransfer();
      dt.items.add(new File([JSON.stringify({progress:[
        {itemKey:'collectibles:qa-file-aba',collected:true,source:'manual'}
      ]})],'progress.json',{type:'application/json'}));
      const original=File.prototype.text;
      let unblock;
      try{
        File.prototype.text=function(){const read=original.call(this);return new Promise(resolve=>{unblock=()=>resolve(read);});};
        input.files=dt.files;
        input.dispatchEvent(new Event('change'));
        if(!unblock)throw Error('File import did not wait for text');
        db.setActiveProfile('default');db.setActiveProfile(profile);
        unblock();
        for(let i=0;i<100&&input.files.length;i++)await new Promise(r=>setTimeout(r,10));
        return input.files.length===0 &&
          !(await db.getAllProgress()).some(r=>r.itemKey==='collectibles:qa-file-aba') &&
          before===JSON.stringify(await db.getRecovery('import'));
      }finally{if(unblock)unblock();File.prototype.text=original;}
    `),'Real file import rejects a profile ABA while reading the file');
    assert.ok(await cdp.eval(`
      const db=VodkaDB, original=db.progressScope;
      let generation=0;db.progressScope=()=>String(generation);
      try {
        const before=JSON.stringify(await db.getRecovery('import'));
        const pending=db.importAllData({progress:[{itemKey:'collectibles:qa-slot-aba',collected:true,source:'manual'}]});
        generation+=2;
        let rejected=false;try{await pending;}catch{rejected=true;}
        return rejected && !((await db.getAllProgress()).some(r=>r.itemKey==='collectibles:qa-slot-aba')) &&
          before===JSON.stringify(await db.getRecovery('import'));
      }finally{db.progressScope=original;}
    `),'Scope generation changes cannot commit stale imports even with the same slot name');
    record('Backup scope ABA','Delayed IndexedDB and file input reject profile/slot round trips without changing progress or recovery');


    await cdp.eval(`document.getElementById('profile-sync').click();`);
    await cdp.waitFor(`return document.querySelector('#playlist-count')?.value === '' &&
      document.querySelector('#btn-trail[aria-pressed="true"]') &&
      Number(document.querySelector('#marker-count').textContent) > 1000;`, 'Filters and playlist count isolated between profiles');

    await cdp.eval(`document.querySelector('#screen-gallery').click();
      document.querySelector('[data-group="flamingos"]').click();`);
    await udp({type:'progress_update',category:'collectibles',source:'collectible_pickup',native_id:'0xB2C37E9607C2C225',item_hash:'0xd45befc0',pos:{x:-5919,y:-6176,z:4}});
    await cdp.waitFor(`return document.querySelector('[data-id="d45befc0"].found') &&
      document.querySelector('.album-total').textContent.endsWith('1 / 125');`, 'Fresh pickup links the location and counts once');
    await udp({type:'progress_update',category:'collectibles',source:'runtime_hook',item_hash:'0xd45befc0',pos:{x:0,y:0,z:0}});
    await cdp.eval(`document.querySelector('[data-mode="progress"]').click();
      document.querySelector('.album-tile[data-id="d45befc0"]').click();`);
    await cdp.waitFor(`const wp=(await (await fetch('/api/progress',{cache:'no-store'})).json()).activeWaypoint;
      window.__qaDiag={wp,hidden:document.querySelector('#gallery').hidden};
      return wp?.x===-5356.71 && wp.y===8099.69;`,'Snapshot cannot move pickup GPS',4000);
    await udp({type:'progress_update',category:'collectibles',source:'collectible_pickup',native_id:'0xB2C37E9607C2C225',
      item_hash:'0x7e29435c',pos:{x:-4817,y:3165,z:1}});
    await cdp.eval("document.querySelector('#screen-gallery').click(); document.querySelector('.album-title .album-back')?.click(); if(document.querySelector('[data-group=unknown],[data-group=hoops]')) throw Error('Non-collection group'); document.querySelector('[data-group=flamingos]').click(); document.querySelector('[data-mode=progress]').click();");
    await cdp.waitFor(`const c=document.querySelector('[data-id="7e29435c"].found img');
      c?.scrollIntoView();
      return c && c.complete && c.naturalWidth>0;`,
      'Identified flamingo pickup loads its verified picture');
    const albumTop=await cdp.eval(`
      const top=document.querySelector('.album-grid').scrollTop;
      document.querySelector('.album-tile[data-id="7e29435c"]').click();
      return top;`);
    assert.deepEqual(cdp.exceptions,[]);
    await cdp.waitFor(`const resp=await fetch('/api/progress',{cache:'no-store'});
      const json=await resp.json();
      const wp=json.activeWaypoint;
      window.__qaDiag={wp,code:resp.status,err:json.error,hidden:document.querySelector('#gallery').hidden, label:document.querySelector('.album-destination')?.textContent};
      return wp?.x===-5260.28 && wp?.y===8109.51;`,'Player coordinates cannot override game GPS');
    const restored=await cdp.eval(`
      document.querySelector('#screen-gallery').click();
      const grid=document.querySelector('.album-grid');
      const result={top:grid.scrollTop,selected:grid.querySelector('.selected')?.dataset.id};
      document.querySelector('#screen-map').click();
      return result;`);
    assert.equal(restored.selected,'7e29435c');
    assert.ok(Math.abs(restored.top-albumTop)<=1);
    assert.equal(cdp.exceptions.length, 0, `Uncaught JS exceptions during QA: ${cdp.exceptions.join('; ')}`);
    assert.equal(cdp.consoleErrors.length, 0, `Browser console errors during QA: ${cdp.consoleErrors.join('; ')}`);

    if (process.env.QA_ISOLATED) {
      await cdp.eval(`document.querySelector('button[data-tab=story]').click();
        await fetch('/qa-story',{method:'POST'});`);
      await cdp.waitFor(`
        const table=document.querySelector('#catalog-tbody');
        return document.querySelector('#tab-cnt-story').textContent==='12.34%' &&
          table.querySelectorAll('tr.is-collected').length===1 &&
          table.querySelector('tr.is-collected').textContent.includes('Prologue') &&
          table.textContent.includes('Undiscovered mission') && !table.textContent.includes('Gone Fishing');`,
        'Story groups duplicate completions and hides spoilers');
      assert.ok(await cdp.eval(`document.querySelector('#story-spoilers').click();
        return document.querySelector('#catalog-tbody').textContent.includes('Gone Fishing');`));
      assert.ok(await cdp.eval(`const icons=Object.values(GTA6Icons.ICON_SVGS);
        await Promise.all(icons.map(svg=>{const img=new Image();img.src='data:image/svg+xml,'+encodeURIComponent(svg);return img.decode();}));
        const markers = ['standouts','vehicle-spawns','randy-wishlist','moses-vehicles','wyman',
          'unique-weapons','weapon-pickups','gun-stores','armor-spawns'].map(catId=>({catId}));
        markers.push({catId:'standouts',subcatKey:'unassigned-vehicle-pins'});
        const pins=markers.map(m=>GTA6Icons.getMarkerSvg(m));
        const holder=document.createElement('span');
        for (const btn of document.querySelectorAll('.g6-subcat-pill')) {
          const key=btn.dataset.subcat;
          holder.innerHTML=GTA6Icons.getMarkerSvg({catId:key,subcatKey:key});
          if (btn.querySelector('svg')?.outerHTML!==holder.firstElementChild.outerHTML) return false;
        }
        return icons.length>=95 && new Set(pins).size===pins.length &&
          !pins.includes(GTA6Icons.getIconSvg('landmark'));`));
      assert.deepEqual(cdp.exceptions,[]);
      assert.deepEqual(cdp.consoleErrors,[]);
    }
    fs.mkdirSync(path.dirname(SCREENSHOT_PATH), { recursive: true });

    fs.writeFileSync(SCREENSHOT_PATH, Buffer.from(shot.data, 'base64'));
    record('16. OBS Overlay, Mobile Responsive & Final Screenshots', `overlay=${ovCheck.status}, mobWidth=${mobCheck.sw}, mobileShot=${mobileShotPath}, desktopShot=${SCREENSHOT_PATH}`);

    record('17. GPS arrival, trail, progress and saved filters', 'Reload, live updates and manual overrides passed');
    async function checkNavigation(native) {
      for (const lang of ['ru','it','en']) {
        await chooseLanguage(lang);
        for (const width of [360,390,640,1280]) {
          await cdp.call('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<700});
          await sleep(200);
          const bounds = await cdp.eval(`return [...document.querySelectorAll('#screen-nav > button,#overlay-mode-switcher,#screen-nav .overall-progress,#language-select')].map(e=>{
            const r=e.getBoundingClientRect();
            const target=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
            return {clickable:e.contains(target),id:e.id||e.className,left:r.left,right:r.right,top:r.top,bottom:r.bottom,hidden:e.hidden};
          });`);
          const visible=bounds.filter(b=>b.right>b.left);
          for (const id of ['screen-map','screen-gallery','language-select',...(native?['btn-overlay-sync-filters']:[])]) {
            assert.ok(visible.some(b=>b.id===id && b.clickable), JSON.stringify(bounds));
          }
          for (const a of visible) {
            assert.ok(!a.hidden && a.left>=0 && a.right<=width, JSON.stringify(bounds));
            for(const b of visible) if(a!==b) assert.ok(a.right<=b.left || b.right<=a.left ||
              a.bottom<=b.top || b.bottom<=a.top, JSON.stringify(bounds));
          }
        }
        assert.ok(await cdp.eval("return document.getElementById('btn-vodka-setup').textContent.includes('Setup')") === (lang==='en'));
      }
    }
    await checkNavigation(false);
    const switched=await cdp.eval(`document.querySelector('[data-overlay-mode=native]').click();await new Promise(r=>setTimeout(r,250));const tip=document.querySelector('#native-minimap-tip-modal'),shown=!tip.classList.contains('hidden');document.querySelector('#btn-native-tip-ok').click();return [shown,tip.classList.contains('hidden'),document.querySelector('#screen-map').getAttribute('aria-pressed'),(await(await fetch('/api/overlay/state')).json()).mode];`);
    assert.deepEqual(switched,[true,true,'true','native']);
    await checkNavigation(true);
    const syncResult=await cdp.eval(`
      const btn=document.querySelector('#btn-overlay-sync-filters'),real=window.fetch;
      const posts=[];
      const pause=ms=>new Promise(r=>setTimeout(r,ms));
      window.fetch=(url,options)=>{
        if(url==='/api/overlay/config' && options?.method==='POST'){
          posts.push(JSON.parse(options.body));
          if(posts.length===1)return Promise.resolve(new Response('{}',{status:500}));
        }
        return real(url,options);
      };
      try {
        btn.click();
        await pause(180);
        const failure=btn.textContent;
        btn.click();
        await pause(350);
        const success=btn.textContent;
        const filter=document.querySelector('[data-subcat=unique-weapons]');
        const before=filter.classList.contains('is-active');
        filter.click();
        await pause(250);
        const after=document.querySelector('[data-subcat=unique-weapons]').classList.contains('is-active');
        const snapshot=(await (await fetch('/api/overlay/state')).json()).config.activeCategories;
        return [failure,success,posts.length,before!==after,JSON.stringify(snapshot)===JSON.stringify(posts[1].activeCategories)];
      } finally {window.fetch=real;}`);
    assert.deepEqual(syncResult,['Failed · retry','✓ Synced',2,true,true]);
    record('18. Mobile navigation and Native sync','No clipped controls or false success after HTTP 500');
    if (process.env.QA_ISOLATED === '1') {
      const click = id => cdp.eval("document.getElementById("+JSON.stringify(id)+").click()");
      await click('toggle-sections');
      assert.ok(await cdp.eval("return document.querySelectorAll('.g6-section.is-collapsed').length > 1 && !document.querySelector('.g6-section:not(.is-collapsed)')"));
      await click('toggle-sections');
      assert.equal(await cdp.eval("return document.querySelectorAll('.g6-section.is-collapsed').length"),0);
      const zone = await cdp.eval(`const z=document.querySelector('#zone-filter');
        document.querySelector('[data-preset=all]').click();
        const total=Number(document.querySelector('#marker-count').textContent);
        z.value='Key Lento'; z.dispatchEvent(new Event('change'));
        return [z.options.length,total,Number(document.querySelector('#marker-count').textContent)];`);
      assert.ok(zone[0]===53 && zone[1]>zone[2] && zone[2]>0,JSON.stringify(zone));
      const regionalToggle = await cdp.eval(`
        const z=document.querySelector('#zone-filter');
        const change=value=>{ z.value=value; z.dispatchEvent(new Event('change')); };
        const keys=sec=>Array.from(sec.querySelectorAll('[data-subcat]'), p=>p.dataset.subcat);
        change('');
        const groups=new Map(Array.from(document.querySelectorAll('.g6-section'), s=>[s.dataset.sec,keys(s)]));
        change('Key Lento');
        const section=Array.from(document.querySelectorAll('.g6-section')).find(s=>keys(s).length<groups.get(s.dataset.sec).length);
        const visible=new Set(keys(section));
        const id=section.dataset.sec;
        section.querySelector('[data-sec-eye]').click();
        change('');
        const group=Array.from(document.querySelectorAll('.g6-section')).find(s=>s.dataset.sec===id);
        const ok=Array.from(group.querySelectorAll('[data-subcat]')).every(p=>p.classList.contains('is-active')!==visible.has(p.dataset.subcat));
        document.querySelector('[data-preset=all]').click();
        change('Key Lento');
        return ok;`);
      assert.ok(regionalToggle, 'Regional toggles should preserve hidden categories');
      await reload();
      assert.equal(await cdp.eval("return document.querySelector('#zone-filter').value"),'Key Lento');
      await cdp.eval(`const z=document.querySelector('#zone-filter');z.value='';z.dispatchEvent(new Event('change'));
        document.querySelector('[data-preset=none]').click();`);
      await cdp.waitFor("return document.querySelector('#marker-count').textContent==='0'",'Hide all removes pins');
      record('19. Map controls','Collapse, expand, 52 regions, persisted region, hide all');
      assert.equal(await cdp.eval("return document.getElementById('track-visits').checked"),false);
      await click('track-visits');
      const home=require('../vendor/gta6-weapons-data/extra_pois.json').find(p=>p.id==='safehouse-001');
      const visits="return (await VodkaDB.getAllProgress()).filter(r=>r.category==='visits' && r.collected).map(r=>r.item_hash)";
      const progress=await cdp.eval("return document.querySelector('#tab-cnt-robberies').textContent");
      for(let i=0;i<14;i++){
        await udp({type:'telemetry',x:home.wx,y:home.wy,z:0,in_vehicle:false});
        if(i===2)assert.deepEqual(await cdp.eval(visits),[]);
        await sleep(350);
      }
      assert.deepEqual(await cdp.eval(visits),[home.id]);
      assert.equal(await cdp.eval("return document.querySelector('#tab-cnt-robberies').textContent"),progress);
      await click('track-visits');
      record('20. Optional visits','Dwell recorded separately without completing a robbery');
      await click('btn-route-mode');
      await cdp.eval(`const map=LeonidaHDMap.layer._map;
        for(const x of [100,300]) map.fire('click',{latlng:L.latLng(120/64,x/64),containerPoint:L.point(-100,-100)});`);
      await click('btn-route-gps');
      const waypointX="return (await (await fetch('/api/progress',{cache:'no-store'})).json()).activeWaypoint?.x";
      await cdp.waitFor(waypointX+'===100','First route destination');
      await move(100);
      await cdp.waitFor(waypointX+'===300','Second destination after arrival');
      await move(300);
      await cdp.waitFor("return document.querySelector('#btn-route-gps').textContent.includes('Restart GPS')",'Route completion');
      await click('btn-route-gps');
      await cdp.waitFor(waypointX+'===100','Restart route');
      await cdp.eval("await fetch('/api/game/waypoint',{method:'DELETE'})");
      await cdp.waitFor("return document.querySelector('#btn-route-gps').textContent.includes('Resume GPS')",'External removal pauses route');
      await click('btn-route-clear');
      assert.deepEqual(cdp.exceptions,[]);
      record('21. Route GPS','Two arrivals, restart and external cancellation');
      await chooseLanguage('zh');
      await reload();
      await cdp.waitFor(`return document.documentElement.lang === 'zh-CN' &&
        document.querySelector('#language-select')?.value === 'zh' &&
        document.querySelector('#btn-vodka-setup')?.textContent.includes('安装设置');`,'Chinese restored after reload');
      await chooseLanguage('it');
      await reload();
      await cdp.waitFor(`return document.documentElement.lang === 'it' &&
        document.querySelector('#language-select')?.value === 'it' &&
        document.querySelector('#btn-vodka-setup')?.textContent.includes('Impostazioni');`, 'Italian restored after reload');
      await cdp.eval("document.querySelector('#btn-open-guide').click();");
      await cdp.waitFor("return document.querySelector('#onboarding-modal:not(.hidden) .ob-dot');",'Italian guide opens');
      assert.equal(await cdp.eval(`
        const dots=[...document.querySelectorAll('.ob-dot')];
        return dots.every((dot,i)=>{
          dot.click();
          return document.querySelector('#ob-slide-kicker').textContent.startsWith('Passo '+(i+1)) &&
            document.querySelectorAll('#ob-slide-bullets li').length===3 &&
            document.querySelector('#ob-slide-img').alt===document.querySelector('#ob-slide-title').textContent;
        }) && dots.length===8 && document.querySelector('#btn-ob-finish').textContent.trim()==='Inizia';`),true);
      await cdp.eval("document.querySelector('#btn-ob-finish').click();");
      await chooseLanguage('en');
      record('22. Language dropdown','Italian restored after reload');

      const slot = async id => assert.equal((await fetch(new URL('/qa-slot-'+id,DASHBOARD_URL),{method:'POST'})).status,200);
      const marked = "return VodkaDB.snapshotProgress().some(r=>r.item_hash==='yellow-loot-box-221' && r.collected && r.source==='manual');";
      await slot('a');
      await cdp.waitFor("return VodkaDB.currentSlot()==='qa-slot-a';",'First slot loaded');
      await cdp.eval(`
        const original=window.fetch;
        window.fetch=async (url,options)=>{
          const response=await original(url,options);
          if(url==='/api/overlay/manual' && JSON.parse(options.body).slot==='qa-slot-b'){
            window.fetch=original;
            await new Promise(resolve=>window.releaseSlot=resolve);
          }
          return response;
        };`);
      await slot('b');
      await cdp.waitFor("return !!window.releaseSlot;",'Second slot response paused');
      await slot('a');
      await sleep(120);
      await cdp.eval('window.releaseSlot();delete window.releaseSlot;');
      await sleep(200);
      const finalSlot=await cdp.eval('return VodkaDB.currentSlot();');
      assert.equal(finalSlot,'qa-slot-a','Late response must not restore the previous slot');
      // The server switches immediately; the local slot remains old while
      // its manual marks response is pending. A real UDP observation arriving
      // during that interval must not be persisted in the previous slot.
      await cdp.eval(`
        const original=window.fetch;
        window.fetch=async (url,options)=>{
          const response=await original(url,options);
          if(url==='/api/overlay/manual' && JSON.parse(options.body).slot==='qa-slot-b'){
            window.fetch=original;
            await new Promise(resolve=>window.releasePickupSlot=resolve);
          }
          return response;
        };`);
      await slot('b');
      await cdp.waitFor("return !!window.releasePickupSlot;",'New slot manual scope delayed');
      await udp({type:'progress_update',category:'collectibles',item_hash:'0x00c0ffee',item_name:'QA transition observation',source:'runtime_hook',native_id:'0xB2C37E9607C2C225',ts:Date.now(),collected:true});
      await sleep(250);
      assert.ok(await cdp.eval(`return !(await VodkaDB.getAllProgress()).some(row=>row.item_hash==='00c0ffee' && row.slotId==='qa-slot-a');`),'A pickup arriving during the handover cannot be written to the previous slot');
      await cdp.eval('window.releasePickupSlot();delete window.releasePickupSlot;');
      await cdp.waitFor(`return VodkaDB.currentSlot()==='qa-slot-b' && VodkaDB.snapshotProgress().some(row=>row.item_hash==='00c0ffee' && row.slotId==='qa-slot-b' && row.collected);`,'Deferred pickup recovered from current server snapshot in slot B');
      await slot('a');
      await cdp.waitFor(`return VodkaDB.currentSlot()==='qa-slot-a' && !VodkaDB.snapshotProgress().some(row=>row.item_hash==='00c0ffee' && row.collected);`,'Deferred pickup absent from previous slot A');
      record('Slot-transition live pickup','Delayed manual response does not misattribute live progress; fresh snapshot recovers it in the new slot');
      assert.equal(await cdp.eval(marked),false);
      // Hold a real popup action before transmission, then put the server
      // back on the same visible slot via another slot (generation ABA).
      // A refused action must never be published locally or persisted as
      // an IndexedDB seed during later scope reconciliation.
      await cdp.eval(`
        const id='yellow-loot-box-221';
        qaGps.jumpToMapMarker(qaGps.state.markers.find(m=>m.id===id));
        const original=window.fetch;
        window.fetch=async (url,options)=>{
          if(url!=='/api/overlay/pin-toggle'||JSON.parse(options.body).id!==id) return original(url,options);
          window.fetch=original;
          window.staleMarkRequest=JSON.parse(options.body);
          await new Promise(resolve=>window.releaseStaleMark=resolve);
          const response=await original(url,options);
          window.staleMarkStatus=response.status;
          return response;
        };
        document.querySelector('.gta6-dark-popup .gta6-found-btn').click();
      `);
      await cdp.waitFor("return !!window.releaseStaleMark;",'Hold an ordinary mark before HTTP transmission');
      assert.equal(await cdp.eval(marked),false,'Pending mark must not publish locally');
      await slot('b');
      await slot('a');
      await cdp.eval('window.releaseStaleMark();delete window.releaseStaleMark;');
      await cdp.waitFor(`return window.staleMarkStatus===409 && !qaGps.state.syncingSlot &&
        VodkaDB.currentSlot()==='qa-slot-a' && qaGps.state.encounterScopeVersion!==window.staleMarkRequest.scopeVersion;`,
        'Stale ordinary mark rejected and current scope refreshed');
      assert.equal(await cdp.eval(marked),false,'Refused mark must not publish locally');
      assert.equal(await cdp.eval(`return (await VodkaDB.getAllProgress()).some(r=>r.item_hash==='yellow-loot-box-221' && r.source==='manual');`),
        false,'Refused mark must not become an IndexedDB seed');
      assert.equal(await cdp.eval(`return (await (await fetch('/api/overlay/pins?full=1')).json()).pins.find(p=>p.id==='yellow-loot-box-221').f;`),
        0,'Refused mark must not change the authoritative native snapshot');
      record('Stale ordinary map mark','Real delayed popup POST rejected after slot ABA; no IndexedDB or native mark');
      const savedPins = `const ids=['yellow-loot-box-790','1u9fca9'];
        const markers=qaGps.state.markers.filter(p=>ids.includes(p.id));
        return markers.length===2 ? markers.filter(p=>qaGps.isMarkerFound(p)).length : -1;`;
      assert.equal(await cdp.eval(savedPins),0);
      assert.equal((await fetch(new URL('/qa-containers',DASHBOARD_URL),{method:'POST'})).status,200);
      await cdp.waitFor("return (()=>{" + savedPins + "})()===2;",'Restore the bank roof box and Scoop in Companion');
      assert.equal(await cdp.eval(savedPins),2);
      const stashState=(x,found)=>`const p=qaGps.state.markers.find(m=>m.id==='hidden-package-056');
        return p?.wx===${x} && Boolean(qaGps.isMarkerFound(p))===${found};`;
      const sendStash=z=>udp({type:'live_action_pickup',action:'object_already_looted',
        model:0x9e9fb710,subcats:['yellow-loot-boxes','scoops','hidden-packages','treasures'],x:-3609,y:2075,z});
      assert.equal(await cdp.eval(stashState(-3612,false)),true);
      await sendStash(4);
      await cdp.waitFor(stashState(-3609,true),'Calibrated stash in Companion');
      await sendStash(10);
      await cdp.waitFor(stashState(-3612,false),'Conflicting height restores Companion marker and progress');
      record('Stash calibration','Saved model, live position and floor rollback without reload');
      const disconnect=await fetch(new URL('/qa-disconnect',DASHBOARD_URL),{method:'POST'});
      assert.equal(disconnect.status,200);
      await cdp.waitFor("return document.getElementById('ws-status').textContent.trim()!=='Connected';",'Disconnected before Native change');
      await udp({type:'telemetry',x:723.5,y:-252,z:5});
      const toggle=await cdp.eval(`return (await fetch('/api/overlay/pin-toggle',{method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({id:'yellow-loot-box-221',found:true,slot:'qa-slot-a'})})).status;`);
      assert.equal(toggle,200);
      await cdp.waitFor("return document.getElementById('ws-status').textContent.trim()==='Connected';",'Reconnect after Native change');
      await cdp.waitFor(marked,'Recover missed Native correction even in the same slot');
      await cdp.waitFor("return document.querySelector('#tel-x').textContent==='723.5';",'Recover position without a new telemetry packet');
      assert.equal(await cdp.eval(savedPins),2,'Recovered containers survive reconnect');
      await slot('b');
      await cdp.waitFor("return VodkaDB.currentSlot()==='qa-slot-b';",'Switch to clean slot');
      assert.equal(await cdp.eval(savedPins),0,'Recovered containers stay in their story slot');
      assert.equal(await cdp.eval(marked),false);
      await slot('a');
      await cdp.waitFor(marked,'Original slot restores the Native correction');
      assert.deepEqual(cdp.exceptions,[]);
      record('23. Slot changes and reconnect','Delayed responses, missed corrections and player position');
      // Reviewed logical ordinary race evidence must not enter the generic
      // collectible path or mark a neighbouring course after a single victory.
      const ordinary=['race-033','race-040','race-041','race-047','race-055'];
      const checkOrdinary=`const st=qaGps.state; return ${JSON.stringify(ordinary)}.map(id=>{
        const p=st.markers.find(m=>m.id===id); if(!p)throw Error('Missing race marker '+id);
        return Boolean(qaGps.isMarkerFound(p));});`;
      assert.deepEqual(await cdp.eval(checkOrdinary),[false,false,false,false,false]);
      await udp({type:'progress_update',category:'ordinaryRaces',item_hash:'race:race-047',source:'save_parser',collected:true,ts:Date.now()});
      await sleep(100);
      assert.deepEqual(await cdp.eval(checkOrdinary),[false,false,false,false,false]);
      await cdp.eval("await fetch('/qa-ordinary-race-one',{method:'POST'});");
      await cdp.waitFor(`return qaGps.isMarkerFound(qaGps.state.markers.find(p=>p.id==='race-047'));`,'Exact saved ordinary race winner visible');
      assert.deepEqual(await cdp.eval(checkOrdinary),[false,false,false,true,false]);
      const savedOrdinary=await cdp.eval(`const p=await (await fetch('/api/overlay/pins?full=1')).json();return p.pins.filter(x=>${JSON.stringify(ordinary)}.includes(x.id)&&x.f).map(x=>x.id);`);
      assert.deepEqual(savedOrdinary,['race-047']);
      // Rialto Run and Beach Blast are separate routes sharing a meet. A
      // reviewed last-result first place is positive evidence only, not a
      // group completion or a replacement for another route's stored win.
      assert.equal(await cdp.eval(`return qaGps.isMarkerFound(qaGps.state.markers.find(m=>m.id==='race-042'));`),false);
      await cdp.eval("await fetch('/qa-ordinary-race-last',{method:'POST'});");
      await cdp.waitFor(`return qaGps.isMarkerFound(qaGps.state.markers.find(p=>p.id==='race-042'));`,'Exact saved last-result first place visible');
      assert.deepEqual(await cdp.eval(checkOrdinary),[false,false,false,true,false]);
      const bothWinners=await cdp.eval(`const p=await (await fetch('/api/overlay/pins?full=1')).json();return p.pins.filter(x=>['race-042','race-047','race-041'].includes(x.id)&&x.f).map(x=>x.id).sort();`);
      assert.deepEqual(bothWinners,['race-042','race-047']);
      record('25. Exact ordinary last result','A first-place result only marks its individual route, not another course at the same meetup');
      // Simulated parser publication of Basic Loop's exact typed win + time
      // proof. Time-only and malformed stat controls are exercised in parser QA.
      assert.equal(await cdp.eval(`return qaGps.isMarkerFound(qaGps.state.markers.find(m=>m.id==='race-038'));`),false);
      await cdp.eval("await fetch('/qa-ordinary-race-basic',{method:'POST'});");
      await cdp.waitFor(`return qaGps.isMarkerFound(qaGps.state.markers.find(p=>p.id==='race-038'));`,'Exact saved Basic Loop completed proof visible');
      const exactThree=await cdp.eval(`const p=await (await fetch('/api/overlay/pins?full=1')).json();return p.pins.filter(x=>['race-038','race-042','race-047','race-041','race-035','race-037'].includes(x.id)&&x.f).map(x=>x.id).sort();`);
      assert.deepEqual(exactThree,['race-038','race-042','race-047']);
      record('26. Exact ordinary Basic Loop','Typed win and time publication marks only its stable logical route');
      await slot('b');
      await cdp.waitFor(`return VodkaDB.currentSlot()==='qa-slot-b'&&!qaGps.isMarkerFound(qaGps.state.markers.find(p=>p.id==='race-047'));`,'Ordinary race proof is scoped to the written slot');
      assert.deepEqual(await cdp.eval(checkOrdinary),[false,false,false,false,false]);
      assert.equal(await cdp.eval(`return qaGps.isMarkerFound(qaGps.state.markers.find(m=>m.id==='race-042'));`),false);
      assert.equal(await cdp.eval(`return qaGps.isMarkerFound(qaGps.state.markers.find(m=>m.id==='race-038'));`),false);
      assert.deepEqual(cdp.exceptions,[]);
      record('24. Exact ordinary race','One saved victory, no spoofed UDP, no neighbouring route or other slot credit');
      // The experimental LMB host advertises only position capability.
      // Even if Native mode was selected before connecting, the dashboard
      // must fall back to Companion and never optimistically claim GPS.
      assert.equal(await cdp.eval("return (await fetch('/api/overlay/mode',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode:'native'})})).status;"),200);
      await udp({type:'telemetry',x:700,y:800,z:5,ts:Date.now(),sender_id:'a'.repeat(32),sender_seq:1,runtime_profile:'lmb_native',runtime_capabilities:1});
      await cdp.waitFor("return qaGps.state.runtimeCapabilities?.mask===1&&qaGps.state.overlayMode==='companion'&&document.querySelector('[data-overlay-mode=native]').disabled;",'LMB position-only capability switches to Companion');
      assert.equal(await cdp.eval("return await qaGps.setGameWaypoint(10,20,3,'unsupported');"),false);
      const refused=await cdp.eval("return (await fetch('/api/game/waypoint',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({x:1,y:2,z:3})})).status;");
      assert.equal(refused,409);
      assert.equal(await cdp.eval("const res=await fetch('/api/progress?qa-lmb-caps=1',{cache:'no-store'});const data=await res.json();return res.ok&&Object.hasOwn(data,'activeWaypoint')&&data.activeWaypoint===null;"),true);
      assert.deepEqual(cdp.exceptions,[]);
      assert.doesNotMatch(await cdp.eval("return document.querySelector('#game-pill').innerText+' '+document.querySelector('#game-pill').title;"),/vodka|larp|lmb/i);
      record('Native capability handshake','Position remains visible; Native and GPS are explicitly disabled, neutral status, no optimistic waypoint');

    }
    console.log(`\nALL ${results.length} LIVE BROWSER QA CHECKS PASSED!`);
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
      // ignore
    }
  }
}

module.exports={CdpClient,waitForCdpTarget,findBrowserBinary,sendUdpJson};
if (require.main===module) run().catch((err) => {
  console.error('[FAIL] Live Browser QA failed:', err);
  process.exit(1);
});
