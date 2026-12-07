// Fixed viewpoints for the handoff, at 1440x900 and 390x844, with software WebGL.
// usage: node tools/shots.mjs [baseUrl=http://127.0.0.1:4173/] [outDir=shots] [only=name,name]
// Serve the build first: npm run build && npm run preview
import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] || 'http://127.0.0.1:4173/';
const outDir = process.argv[3] || 'shots';
const only = process.argv[4] ? process.argv[4].split(',') : null;
fs.mkdirSync(outDir, { recursive: true });

const W = 'weather=0';
// cam = x,y,z,lookx,looky,lookz with y relative to the ground (camrel)
const VIEWS = [
  { name: '01-title', q: `time=15.6&${W}&shot` },
  { name: '02-quad-morrill', q: `play&time=14&${W}&shot` },
  { name: '03-manzanita-lake', q: `play&hud=0&time=14.5&${W}&shot&camrel&cam=95,40,720,5,0,575` },
  { name: '04-knowledge-center-student-union', q: `play&hud=0&time=14&${W}&shot&camrel&cam=-120,32,-100,25,12,-118` },
  { name: '05-mackay-stadium', q: `play&hud=0&time=14&${W}&shot&camrel&cam=60,75,-230,-115,0,-420` },
  { name: '06-lawlor', q: `play&hud=0&time=14&${W}&shot&camrel&cam=-50,22,-130,-191,12,-237` },
  { name: '07-overview', q: `play&hud=0&time=14.5&${W}&shot&camrel&cam=420,520,1150,-60,0,-150` },
  { name: '08-dusk', q: `play&hud=0&time=16.85&${W}&shot&camrel&cam=40,40,320,170,8,640` },
  { name: '09-minimap-search', q: `play&time=14&${W}&shot`, ui: 'search' },
];
const SIZES = [[1440, 900], [390, 844]];
// one desktop view per hand-made landmark (RESULT.md pairs each with its reference photo)
const L = 'play&hud=0&time=14&weather=0&shot';
const LANDMARK_VIEWS = [
  { name: 'lm-morrill-hall', q: `${L}&view=Morrill Hall&viewdir=90` },
  { name: 'lm-the-quad', q: `${L}&camrel&cam=40,40,320,170,8,640` },
  { name: 'lm-mackay-mines-statue', q: `${L}&camrel&cam=129,3.5,452,121,4,410` },
  { name: 'lm-manzanita-lake', q: `${L}&camrel&cam=95,40,720,5,0,575` },
  { name: 'lm-knowledge-center', q: `${L}&view=Mathewson-IGT Knowledge Center&viewdir=150` },
  { name: 'lm-student-union', q: `${L}&view=Joe Crowley Student Union&viewdir=-90` },
  { name: 'lm-mackay-stadium', q: `${L}&camrel&cam=60,75,-230,-115,0,-420` },
  { name: 'lm-lawlor', q: `${L}&view=Lawlor Events Center&viewdir=-20` },
  { name: 'lm-planetarium', q: `${L}&view=Fleischmann Planetarium&viewdir=0` },
  { name: 'lm-pennington-sac', q: `${L}&view=William N Pennington Student Achievement Center&viewdir=0` },
  { name: 'lm-wiegand', q: `${L}&view=E. L. Wiegand Fitness Center&viewdir=45` },
];

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const report = [];
const useLm = only && only.includes('landmarks');
for (const v of useLm ? LANDMARK_VIEWS : VIEWS) {
  if (only && !useLm && !only.includes(v.name)) continue;
  if (useLm && only.length > 1 && !only.includes(v.name)) continue;
  for (const [w, h] of (useLm ? [[1440, 900]] : SIZES)) {
    const mobile = w < 600;
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
    const t0 = Date.now();
    await page.goto(base + '?' + v.q, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__shotReady === true, null, { timeout: 600000, polling: 500 });
    if (v.name === '01-title') await page.waitForTimeout(1500);
    if (v.ui === 'search') {
      await page.evaluate(() => window.__ui.openMap({ focusSearch: true }));
      await page.waitForTimeout(800);
      await page.keyboard.type('hall', { delay: 40 });
      await page.waitForTimeout(800);
    }
    await page.evaluate(() => window.__engine?.renderOnce?.());
    const file = `${outDir}/${v.name}-${w}x${h}.png`;
    await page.screenshot({ path: file, timeout: 300000 });
    const stats = await page.evaluate(() => window.__stats);
    report.push({ file, ms: Date.now() - t0, calls: stats?.calls, triangles: stats?.triangles, frameMsSoftwareGL: stats?.frameMs, errors });
    console.log(JSON.stringify(report[report.length - 1]));
    await page.close();
  }
}
await browser.close();
fs.writeFileSync(`${outDir}/stats.json`, JSON.stringify(report, null, 1));
