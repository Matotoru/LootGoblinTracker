'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { WebSocket } = require(path.resolve(__dirname, '..', 'server', 'node_modules', 'ws'));

const REPO_ROOT = path.resolve(__dirname, '..');
const DASHBOARD_DIR = path.join(REPO_ROOT, 'dashboard');
const ICONS_JS_PATH = path.join(DASHBOARD_DIR, 'icons.js');
const OUT_PNG = path.join(DASHBOARD_DIR, 'overlay-atlas.png');
const OUT_JSON = path.join(DASHBOARD_DIR, 'overlay-atlas.json');

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH || '',
  path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
].filter(Boolean);

function findBrowserBinary() {
  for (const p of CHROME_CANDIDATES) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('No Chrome/Edge executable found on system.');
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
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
    await sleep(120);
  }
  throw new Error(`Timeout waiting for CDP target ${urlPrefix}`);
}

async function main() {
  if (!fs.existsSync(ICONS_JS_PATH)) {
    throw new Error(`Missing ${ICONS_JS_PATH}`);
  }
  const iconsJs = fs.readFileSync(ICONS_JS_PATH, 'utf8');

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>Atlas Builder</title></head>
<body>
<script src="/icons.js"></script>
<script>
window.buildAtlasPayload = async function() {
  const CELL = 56;
  const COLS = 12; // 6 icons per row, each [normal, found] side-by-side
  const DRAW_OFFSET = 4;
  const DRAW_SIZE = 48;
  const iconsObj = window.GTA6Icons && window.GTA6Icons.ICON_SVGS ? window.GTA6Icons.ICON_SVGS : {};
  const catMap = window.GTA6Icons && window.GTA6Icons.CAT_ID_TO_ICON ? window.GTA6Icons.CAT_ID_TO_ICON : {};
  const keys = Object.keys(iconsObj).sort();
  const pairsPerRow = COLS / 2;
  const rows = Math.max(1, Math.ceil(keys.length / pairsPerRow));

  const atlas = document.createElement('canvas');
  atlas.width = COLS * CELL;
  atlas.height = rows * CELL;
  const ctx = atlas.getContext('2d');
  ctx.clearRect(0, 0, atlas.width, atlas.height);

  const loadSvgImage = (svgText) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(new Error('SVG load error'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgText);
  });

  const metaIcons = {};
  for (let idx = 0; idx < keys.length; idx++) {
    const key = keys[idx];
    const row = Math.floor(idx / pairsPerRow);
    const colPair = idx % pairsPerRow;
    const normX = (colPair * 2) * CELL;
    const normY = row * CELL;
    const foundX = (colPair * 2 + 1) * CELL;
    const foundY = row * CELL;

    const img = await loadSvgImage(iconsObj[key]);

    // 1. Normal cell (matches dashboard/app.js createSpriteAtlas)
    const norm = document.createElement('canvas');
    norm.width = CELL;
    norm.height = CELL;
    const nctx = norm.getContext('2d');
    nctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
    nctx.shadowBlur = 4;
    nctx.shadowOffsetX = 0;
    nctx.shadowOffsetY = 2;
    nctx.drawImage(img, DRAW_OFFSET, DRAW_OFFSET, DRAW_SIZE, DRAW_SIZE);
    ctx.drawImage(norm, normX, normY);

    // 2. Found cell with green checkmark badge (matches dashboard/app.js)
    const fnd = document.createElement('canvas');
    fnd.width = CELL;
    fnd.height = CELL;
    const fctx = fnd.getContext('2d');
    fctx.globalAlpha = 0.78;
    fctx.filter = 'saturate(0.75)';
    fctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    fctx.shadowBlur = 3;
    fctx.shadowOffsetY = 1;
    fctx.drawImage(img, DRAW_OFFSET, DRAW_OFFSET, DRAW_SIZE, DRAW_SIZE);

    fctx.globalAlpha = 1;
    fctx.filter = 'none';
    fctx.shadowColor = 'rgba(0, 0, 0, 0.7)';
    fctx.shadowBlur = 2;
    fctx.shadowOffsetY = 1;
    fctx.beginPath();
    fctx.arc(43, 43, 10.5, 0, Math.PI * 2);
    fctx.fillStyle = '#10b981';
    fctx.fill();
    fctx.lineWidth = 2.4;
    fctx.strokeStyle = '#0b1220';
    fctx.stroke();

    fctx.shadowBlur = 0;
    fctx.beginPath();
    fctx.moveTo(38.2, 43.2);
    fctx.lineTo(41.5, 46.5);
    fctx.lineTo(48.0, 39.8);
    fctx.strokeStyle = '#ffffff';
    fctx.lineWidth = 2.8;
    fctx.lineCap = 'round';
    fctx.lineJoin = 'round';
    fctx.stroke();

    ctx.drawImage(fnd, foundX, foundY);

    metaIcons[key] = {
      normal: [normX, normY],
      found: [foundX, foundY],
    };
  }

  return {
    dataUrl: atlas.toDataURL('image/png'),
    meta: {
      cellSize: CELL,
      cols: COLS,
      rows,
      width: atlas.width,
      height: atlas.height,
      iconCount: keys.length,
      icons: metaIcons,
      catMap,
    },
  };
};
</script>
</body>
</html>`;

  const srv = http.createServer((req, res) => {
    if (req.url === '/icons.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(iconsJs);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });

  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const port = srv.address().port;
  const url = `http://127.0.0.1:${port}/`;
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lgm_atlas_'));
  let browserProc = null;
  let ws = null;

  try {
    const exe = findBrowserBinary();
    browserProc = spawn(exe, [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      url,
    ], { stdio: 'ignore' });

    const wsUrl = await waitForCdpTarget(profileDir, url, 15000);
    ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });

    let nextId = 1;
    const cdpCall = (method, params = {}) => new Promise((resolve, reject) => {
      const id = nextId++;
      const onMsg = (raw) => {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.id === id) {
          ws.off('message', onMsg);
          if (msg.error) reject(new Error(msg.error.message));
          else resolve(msg.result);
        }
      };
      ws.on('message', onMsg);
      ws.send(JSON.stringify({ id, method, params }));
    });

    await cdpCall('Runtime.enable');
    // Wait until window.buildAtlasPayload exists
    for (let i = 0; i < 40; i++) {
      const ready = await cdpCall('Runtime.evaluate', {
        expression: 'Boolean(window.buildAtlasPayload)',
        returnByValue: true,
      });
      if (ready?.result?.value) break;
      await sleep(100);
    }

    const evalRes = await cdpCall('Runtime.evaluate', {
      expression: 'window.buildAtlasPayload()',
      awaitPromise: true,
      returnByValue: true,
    });
    if (evalRes.exceptionDetails) {
      throw new Error(evalRes.exceptionDetails.exception?.description || 'Atlas build failed in browser');
    }
    const payload = evalRes?.result?.value;
    if (!payload || !payload.dataUrl || !payload.meta) {
      throw new Error('Empty payload returned from buildAtlasPayload()');
    }

    const b64 = payload.dataUrl.replace(/^data:image\/png;base64,/, '');
    const pngBuf = Buffer.from(b64, 'base64');
    fs.writeFileSync(OUT_PNG, pngBuf);
    fs.writeFileSync(OUT_JSON, JSON.stringify(payload.meta, null, 2) + '\n', 'utf8');

    console.log(`Built ${OUT_PNG} (${pngBuf.length} bytes, ${payload.meta.width}x${payload.meta.height})`);
    console.log(`Built ${OUT_JSON} (${payload.meta.iconCount} icons, ${Object.keys(payload.meta.catMap).length} cat mappings)`);
  } finally {
    try { if (ws) ws.close(); } catch {}
    try { if (browserProc) browserProc.kill(); } catch {}
    try { srv.close(); } catch {}
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
