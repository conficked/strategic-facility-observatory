// Headless check that the Wayback timeline slider really swaps the imagery drawn on the 3D globe.
//
// Usage (from web/):
//   VITE_E2E_HOOKS=1 npm run build
//   node e2e/wayback-swap.mjs --dist dist --out e2e/out [--chrome /path/to/chrome]
//     [--scenarios annual,local,terrain] [--latency 450] [--step-ms 110]
//
// Scenarios:
//   annual  - "Annual" timeline, scrub 2026 -> 2014 -> 2018 -> 2026 over Queen Creek, terrain on and off;
//             each stop must show that release's imagery (classified by colour), not just a changed badge.
//   local   - "Changed here" timeline against a mocked Esri catalog + tilemap with known changes;
//             the slider must list exactly those releases and each stop must show its imagery.
//   terrain - zoom out to z3 (terrain must be off) and back to z8 (terrain must be on).
//
// Every external request is answered locally, so the run needs no network:
//   - Esri Wayback / World Imagery tiles -> flat colour per release (palette below), with a 32 px grid
//   - AWS Terrarium DEM -> synthetic rolling hills (so 3D terrain draping is exercised)
//   - everything else off-origin -> 204/empty
// The map canvas is read inside a MapLibre 'render' callback (map pixels only, no Deck.gl overlay),
// classified against the palette, and diffed between years.
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync, writeFileSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : dflt;
};
const DIST = resolve(arg('dist', 'dist'));
const OUT = resolve(arg('out', 'e2e/out'));
const CHROME = arg('chrome', process.env.CHROME_PATH);
const LABEL = arg('label', 'run');
const YEARS = (arg('years', '2014,2018,2026')).split(',').map(Number);
const SCENARIOS = arg('scenarios', 'annual,local,terrain').split(',');
const CENTER = [-111.6343, 33.2487]; // Queen Creek, AZ
const ZOOM = Number(arg('zoom', '14.5'));
// Simulated network latency per tile (ms, deterministic jitter). Real tiles take 100-900 ms; the bug only
// shows when the slider moves while tiles are still in flight, so the default is realistic, not zero.
const LATENCY = Number(arg('latency', '450'));
// Slider step interval while scrubbing (ms). A hand drag across 12 years emits roughly one step per 60-150 ms.
const STEP_MS = Number(arg('step-ms', '110'));
mkdirSync(OUT, { recursive: true });

const releases = JSON.parse(readFileSync(join(DIST, 'data/map_layers/wayback_releases.json'), 'utf8')).annual_releases;
// Distinct, well-separated colours. Key = release id, or 'primary' for the current World Imagery CDN.
const PALETTE_LIST = [
  [230, 25, 75], [60, 180, 75], [255, 225, 25], [0, 130, 200], [245, 130, 48], [145, 30, 180],
  [70, 240, 240], [240, 50, 230], [210, 245, 60], [250, 190, 212], [0, 128, 128], [170, 110, 40],
  [128, 0, 0], [255, 255, 255],
];
const palette = new Map();
releases.forEach((r, i) => palette.set(String(r.release_id), { color: PALETTE_LIST[i], label: `${r.year} (rid ${r.release_id})` }));
palette.set('primary', { color: [0, 0, 128], label: '2026 (primary World Imagery CDN)' });

// Mocked Esri catalog for the 'local' scenario: the 13 annual releases plus mid-year fillers.
const FILLER_BASE = 900000;
const catalog = [];
releases.forEach((r) => catalog.push({ rid: String(r.release_id), date: r.date }));
releases.forEach((r, i) => { if (r.year < 2026) catalog.push({ rid: String(FILLER_BASE + i), date: `${r.year}-06-15` }); });
catalog.sort((a, b) => (a.date < b.date ? -1 : 1));
const byYear = (y) => String(releases.find((r) => r.year === y).release_id);
// Releases that changed the Queen Creek tile. 2017-06 filler has the same byte size as 2016, so it is the
// same image and must be dropped (Esri keeps the oldest of same-size neighbours).
const CHANGES = [
  { rid: byYear(2014), size: 11000 },
  { rid: byYear(2016), size: 12000 },
  { rid: String(FILLER_BASE + releases.findIndex((r) => r.year === 2017)), size: 12000 },
  { rid: byYear(2019), size: 13000 },
  { rid: byYear(2022), size: 14000 },
  { rid: byYear(2025), size: 15000 },
  { rid: byYear(2026), size: 16000 },
].map((c) => ({ ...c, date: catalog.find((k) => k.rid === c.rid).date }));
const EXPECTED_LOCAL = CHANGES.filter((c, i) => !(i > 0 && c.size === CHANGES[i - 1].size)).map((c) => c.rid);
const waybackConfig = Object.fromEntries(
  catalog.map((k) => [k.rid, {
    itemTitle: `World Imagery (Wayback ${k.date})`,
    itemURL: `https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/${k.rid}/{level}/{row}/{col}`,
  }])
);
let tilemapCalls = 0;
function tilemapAnswer(rid) {
  tilemapCalls++;
  const d = catalog.find((k) => k.rid === rid)?.date;
  const hit = [...CHANGES].reverse().find((c) => d && c.date <= d);
  return hit ? { data: [1], select: [Number(hit.rid)], size: [hit.size] } : { data: [0] };
}

const pngCache = new Map();
function rasterTile(key) {
  if (pngCache.has(key)) return pngCache.get(key);
  const [r, g, b] = palette.get(key)?.color ?? [40, 40, 40];
  const png = new PNG({ width: 256, height: 256 });
  for (let y = 0; y < 256; y++)
    for (let x = 0; x < 256; x++) {
      const i = (y * 256 + x) * 4;
      const grid = x % 32 === 0 || y % 32 === 0;
      png.data[i] = grid ? r * 0.6 : r;
      png.data[i + 1] = grid ? g * 0.6 : g;
      png.data[i + 2] = grid ? b * 0.6 : b;
      png.data[i + 3] = 255;
    }
  const buf = PNG.sync.write(png);
  pngCache.set(key, buf);
  return buf;
}
function demTile(z, x, y) {
  const k = `dem/${z}/${x}/${y}`;
  if (pngCache.has(k)) return pngCache.get(k);
  const png = new PNG({ width: 256, height: 256 });
  const n = 2 ** z;
  for (let py = 0; py < 256; py++)
    for (let px = 0; px < 256; px++) {
      const wx = (x + px / 256) / n; // 0..1 world
      const wy = (y + py / 256) / n;
      const h = 600 + 250 * Math.sin(wx * 2 * Math.PI * 4000) * Math.cos(wy * 2 * Math.PI * 4000);
      const v = h + 32768;
      const i = (py * 256 + px) * 4;
      png.data[i] = Math.floor(v / 256);
      png.data[i + 1] = Math.floor(v % 256);
      png.data[i + 2] = Math.floor((v % 1) * 256);
      png.data[i + 3] = 255;
    }
  const buf = PNG.sync.write(png);
  pngCache.set(k, buf);
  return buf;
}

// Static server for dist/
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.geojson': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const f = join(DIST, p);
  if (!f.startsWith(DIST) || !existsSync(f) || statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;

const tileRequests = [];
let useMockCatalog = false;
const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox', '--in-process-gpu'],
});

const CORS = { 'access-control-allow-origin': '*' }; // Esri, AWS and OpenFreeMap all send this
let jitterSeed = 1;
const delay = () => {
  jitterSeed = (jitterSeed * 16807) % 2147483647;
  return new Promise((res) => setTimeout(res, LATENCY * (0.5 + (jitterSeed % 1000) / 1000)));
};
async function route(r) {
  const url = r.request().url();
  if (url.startsWith(ORIGIN)) return r.continue();
  if (/\/tile\/|terrarium\//.test(url)) await delay();
  let m = url.match(/wayback\.maptiles\.arcgis\.com\/.*\/tile\/(\d+)\/(\d+)\/(\d+)\/(\d+)/);
  if (m) { tileRequests.push({ key: m[1], z: +m[2] }); return r.fulfill({ status: 200, headers: CORS, contentType: 'image/png', body: rasterTile(m[1]) }); }
  m = url.match(/World_Imagery\/MapServer\/tile\/(\d+)\/(\d+)\/(\d+)/);
  if (m) { tileRequests.push({ key: 'primary', z: +m[1] }); return r.fulfill({ status: 200, headers: CORS, contentType: 'image/png', body: rasterTile('primary') }); }
  m = url.match(/terrarium\/(\d+)\/(\d+)\/(\d+)\.png/);
  if (m) return r.fulfill({ status: 200, headers: CORS, contentType: 'image/png', body: demTile(+m[1], +m[2], +m[3]) });
  if (useMockCatalog && /waybackconfig\.json/.test(url)) return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(waybackConfig) });
  m = url.match(/MapServer\/tilemap\/(\d+)\/\d+\/\d+\/\d+/);
  if (useMockCatalog && m) { await delay(); return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(tilemapAnswer(m[1])) }); }
  return r.fulfill({ status: 404, body: '' });
}

async function waitIdle(page, cap = 20000) {
  await page.evaluate(
    (cap) =>
      new Promise((res) => {
        const map = window.__SFO_MAP__;
        const t0 = performance.now();
        const tick = () => {
          if ((map.loaded() && !map.isMoving()) || performance.now() - t0 > cap) return setTimeout(res, 400);
          setTimeout(tick, 100);
        };
        tick();
      }),
    cap
  );
}

async function grabMapPixels(page) {
  const dataUrl = await page.evaluate(
    () =>
      new Promise((res) => {
        const map = window.__SFO_MAP__;
        map.once('render', () => res(map.getCanvas().toDataURL('image/png')));
        map.triggerRepaint();
      })
  );
  return PNG.sync.read(Buffer.from(dataUrl.split(',')[1], 'base64'));
}

function classify(png) {
  // Lower 60% of the canvas (skip sky at pitch 54); nearest palette colour within distance 60.
  const counts = new Map();
  let total = 0;
  for (let y = Math.floor(png.height * 0.4); y < png.height; y += 2)
    for (let x = 0; x < png.width; x += 2) {
      const i = (y * png.width + x) * 4;
      const px = [png.data[i], png.data[i + 1], png.data[i + 2]];
      let best = null, bd = 1e9;
      for (const [k, v] of palette) {
        const d = Math.hypot(px[0] - v.color[0], px[1] - v.color[1], px[2] - v.color[2]);
        if (d < bd) { bd = d; best = k; }
      }
      total++;
      if (bd < 60) counts.set(best, (counts.get(best) ?? 0) + 1);
    }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const [topKey, topN] = ranked[0] ?? ['none', 0];
  return { top: topKey, topLabel: palette.get(topKey)?.label ?? 'none', share: +(topN / total).toFixed(3) };
}

function diff(a, b) {
  let changed = 0, n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    n++;
    const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
    if (d > 30) changed++;
  }
  return +(changed / n).toFixed(3);
}

async function marks(page) {
  return page.$$eval('.timeline-mark', (els) => els.map((e) => ({ rid: e.dataset.rid, date: e.dataset.date })));
}

async function scrubToIndex(page, target) {
  // Walk the slider one step at a time, like a hand drag, without waiting for tiles in between.
  let cur = Number(await page.getAttribute('#globe-timeline-slider', 'value'));
  while (cur !== target) {
    cur += target > cur ? 1 : -1;
    await setSlider(page, cur);
    await page.waitForTimeout(STEP_MS);
  }
}

async function setSlider(page, year) {
  await page.evaluate((year) => {
    const el = document.getElementById('globe-timeline-slider');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, String(year));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, year);
}

const results = [];

async function openApp() {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  await ctx.route('**/*', route);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.stack ?? e).slice(0, 600)));
  await page.goto(`${ORIGIN}/`);
  await page.waitForFunction(() => window.__SFO_MAP__ && window.__SFO_MAP__.loaded !== undefined, null, { timeout: 30000 });
  await page.evaluate(() => { window.__errs = []; window.__SFO_MAP__.on('error', (e) => window.__errs.push(String(e.error?.message ?? e.error) + ' ' + (e.sourceId ?? ''))); });
  await waitIdle(page);
  return { ctx, page, errors };
}

async function finish(scenario, terrain, ctx, page, errors) {
  const mapErrors = await page.evaluate(() => window.__errs);
  const tally = {};
  for (const e of mapErrors) if (!/openfreemap/.test(e)) tally[e.slice(0, 120)] = (tally[e.slice(0, 120)] ?? 0) + 1;
  if (Object.keys(tally).length) results.push({ label: LABEL, scenario, terrain, mapErrors: tally });
  if (errors.length) results.push({ label: LABEL, scenario, terrain, pageErrors: errors.slice(0, 3) });
  await ctx.close();
}

async function shoot(page, tag, expected) {
  await page.waitForTimeout(150);
  await waitIdle(page);
  const px = await grabMapPixels(page);
  writeFileSync(join(OUT, `${tag}_map.png`), PNG.sync.write(px));
  await page.screenshot({ path: join(OUT, `${tag}_page.png`) });
  const badge = await page.textContent('.time-active-badge').catch(() => null);
  const onScreen = classify(px);
  return { px, badge, onScreen, pass: onScreen.top === expected && onScreen.share > 0.5 };
}

const flyIn = (page) =>
  page.evaluate(([c, z]) => window.__SFO_MAP__.jumpTo({ center: c, zoom: z, pitch: 54, bearing: -15 }), [CENTER, ZOOM]);

if (SCENARIOS.includes('annual')) {
  useMockCatalog = false; // catalog fetch 404s -> app falls back to the annual list, as it must
  for (const terrain of [true, false]) {
    const { ctx, page, errors } = await openApp();
    if (await page.$('#tl-mode-annual')) await page.click('#tl-mode-annual');
    if (!terrain) {
      await page.click('#layer-terrain3d');
      await page.waitForTimeout(500);
      await waitIdle(page);
    }
    // Fly in and start scrubbing straight away, as a user does: tiles for the new view are still loading.
    await flyIn(page);
    const terrainActive = await page.evaluate(() => !!window.__SFO_MAP__.getTerrain());
    let list = await marks(page);
    // Builds before this change had a year-valued slider and no marks: drive it by year instead.
    const legacy = list.length === 0;
    if (legacy) list = releases.map((r) => ({ rid: String(r.release_id), date: r.date }));
    const shots = {};
    for (const yr of YEARS) {
      const idx = list.findIndex((m) => Number(m.date.slice(0, 4)) === yr);
      await scrubToIndex(page, legacy ? yr : idx);
      const expected = yr >= 2026 ? 'primary' : list[idx].rid;
      const r = await shoot(page, `${LABEL}_annual_terrain-${terrain ? 'on' : 'off'}_${yr}`, expected);
      shots[yr] = r.px;
      results.push({ label: LABEL, scenario: 'annual', terrain, terrainActive, year: yr, badge: r.badge, expected, onScreen: r.onScreen, pass: r.pass });
    }
    for (let i = 1; i < YEARS.length; i++) {
      results.push({ label: LABEL, scenario: 'annual', terrain, pixelDiff: `${YEARS[i - 1]}->${YEARS[i]}`, changedShare: diff(shots[YEARS[i - 1]], shots[YEARS[i]]) });
    }
    await finish('annual', terrain, ctx, page, errors);
  }
}

if (SCENARIOS.includes('local')) {
  useMockCatalog = true;
  tilemapCalls = 0;
  const { ctx, page, errors } = await openApp();
  await flyIn(page);
  await page.waitForFunction(() => /changed here/.test(document.getElementById('timeline-scope')?.textContent ?? ''), null, { timeout: 30000 });
  const scope = await page.textContent('#timeline-scope');
  const list = await marks(page);
  const listRids = list.map((m) => m.rid);
  const listOk = JSON.stringify(listRids) === JSON.stringify(EXPECTED_LOCAL);
  results.push({ label: LABEL, scenario: 'local', scope, catalogSize: catalog.length, tilemapCalls, expected: EXPECTED_LOCAL, got: listRids, pass: listOk });
  for (let i = list.length - 1; i >= 0; i--) {
    // newest -> oldest, one step per stop
    await scrubToIndex(page, i);
    const expected = i === list.length - 1 ? 'primary' : list[i].rid;
    const r = await shoot(page, `${LABEL}_local_${list[i].date}`, expected);
    results.push({ label: LABEL, scenario: 'local', index: i, date: list[i].date, badge: r.badge, expected, onScreen: r.onScreen, pass: r.pass });
  }
  await finish('local', true, ctx, page, errors);
  useMockCatalog = false;
}

if (SCENARIOS.includes('terrain')) {
  const { ctx, page, errors } = await openApp();
  const check = async (zoom) => {
    await page.evaluate((z) => window.__SFO_MAP__.jumpTo({ center: [-111.6343, 33.2487], zoom: z, pitch: 20 }), zoom);
    await page.waitForTimeout(300);
    return page.evaluate(() => !!window.__SFO_MAP__.getTerrain());
  };
  const at3 = await check(3);
  const at68 = await check(6.8); // inside the 6.5-7 gap, coming from below: stays off
  const at8 = await check(8);
  const at68b = await check(6.8); // inside the gap, coming from above: stays on
  const at6 = await check(6);
  const at14 = await check(14.5);
  results.push({ label: LABEL, scenario: 'terrain', terrainOn: { z3: at3, z6_8_fromBelow: at68, z8: at8, z6_8_fromAbove: at68b, z6: at6, z14_5: at14 },
    pass: !at3 && !at68 && at8 && at68b && !at6 && at14 });
  await finish('terrain', true, ctx, page, errors);
}

await browser.close();
server.close();
writeFileSync(join(OUT, `${LABEL}_results.json`), JSON.stringify(results, null, 2));
for (const r of results) console.log(JSON.stringify(r));
