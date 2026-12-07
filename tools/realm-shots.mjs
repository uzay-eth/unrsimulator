// Captures all Realm style-proof stills (current, A, B, C) across the 4 fixed viewpoints,
// plus VP1 dusk and VP1 390x844 phone views, and composites labelled side-by-side PNG contact sheets.
// Usage: node tools/realm-shots.mjs [baseUrl=http://127.0.0.1:5173/realm.html] [outDir=shots/realm] [filter]
// Start Vite first: npm run dev

import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const baseUrl = process.argv[2] || 'http://127.0.0.1:5173/realm.html';
const outDir = process.argv[3] || 'shots/realm';
const filter = process.argv[4] ? process.argv[4].split(',') : null;
fs.mkdirSync(outDir, { recursive: true });

const DIRS = [
  { key: 'current', label: 'Current (Milestone 1)' },
  { key: 'a', label: 'Direction A · East Asian Fantasy' },
  { key: 'b', label: 'Direction B · Painted Heritage UNR' },
  { key: 'c', label: 'Direction C · Sierra Timber & Stone' },
];

const SETS = [
  {
    id: 'vp1-quad-morrill',
    title: 'VP1 — The Quad toward Morrill Hall (Afternoon, 1440×900, Genre Camera + HUD)',
    vp: 1, time: 15.0, hud: 1, w: 1440, h: 900, mobile: false,
    sheet: 'sheet-vp1-quad-morrill.png', tileW: 720, tileH: 450,
  },
  {
    id: 'vp1-quad-morrill-dusk',
    title: 'VP1 (Dusk) — The Quad toward Morrill Hall (16:57 Dusk, 1440×900, Genre Camera + HUD)',
    vp: 1, time: 16.95, hud: 1, w: 1440, h: 900, mobile: false,
    sheet: 'sheet-vp1-quad-morrill-dusk.png', tileW: 720, tileH: 450,
  },
  {
    id: 'vp1-quad-morrill-phone',
    title: 'VP1 (Phone) — The Quad toward Morrill Hall (Afternoon, 390×844, Genre Camera + HUD)',
    vp: 1, time: 15.0, hud: 1, w: 390, h: 844, mobile: true,
    sheet: 'sheet-vp1-quad-morrill-phone.png', tileW: 390, tileH: 844,
  },
  {
    id: 'vp2-mackay-mines',
    title: 'VP2 — Mackay School of Mines & John Mackay Statue (Afternoon, 1440×900)',
    vp: 2, time: 15.0, hud: 0, w: 1440, h: 900, mobile: false,
    sheet: 'sheet-vp2-mackay-mines.png', tileW: 720, tileH: 450,
  },
  {
    id: 'vp3-flank-path',
    title: 'VP3 — West Flank Path between Ross/Jones & Thompson/Frandsen (Eye Level, 1440×900)',
    vp: 3, time: 15.0, hud: 0, w: 1440, h: 900, mobile: false,
    sheet: 'sheet-vp3-flank-path.png', tileW: 720, tileH: 450,
  },
  {
    id: 'vp4-overview',
    title: 'VP4 — High Three-Quarter Overview of Quad Precinct & Manzanita Lake (Afternoon, 1440×900)',
    vp: 4, time: 15.0, hud: 0, w: 1440, h: 900, mobile: false,
    sheet: 'sheet-vp4-overview.png', tileW: 720, tileH: 450,
  },
];

async function compositeContactSheet(browser, set, items, outPath) {
  const gap = 14;
  const pad = 18;
  const titleH = 44;
  const compact = set.tileW < 520;
  const labelH = compact ? 44 : 30;
  const totalW = pad * 2 + items.length * set.tileW + (items.length - 1) * gap;
  const totalH = pad * 2 + titleH + labelH + set.tileH;

  const dataUrls = items.map((it) => ({
    label: it.label,
    sub: it.sub,
    src: 'data:image/png;base64,' + fs.readFileSync(it.file).toString('base64'),
  }));

  const page = await browser.newPage({ viewport: { width: Math.min(totalW, 3000), height: Math.min(totalH, 1200) }, deviceScaleFactor: 1 });
  const pngBase64 = await page.evaluate(async ({ totalW, totalH, pad, gap, titleH, labelH, tileW, tileH, compact, title, dataUrls }) => {
    const cv = document.createElement('canvas');
    cv.width = totalW;
    cv.height = totalH;
    const ctx = cv.getContext('2d');

    ctx.fillStyle = '#121110';
    ctx.fillRect(0, 0, totalW, totalH);

    // Header banner
    ctx.fillStyle = '#f2e8d2';
    ctx.font = '700 20px system-ui, -apple-system, sans-serif';
    ctx.fillText(title, pad, pad + 26);

    for (let i = 0; i < dataUrls.length; i++) {
      const it = dataUrls[i];
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = it.src; });
      const x = pad + i * (tileW + gap);
      const yImg = pad + titleH + labelH;

      // Column label chip
      ctx.fillStyle = i === 0 ? '#2b303a' : '#26211a';
      ctx.fillRect(x, pad + titleH, tileW, labelH - 4);
      ctx.strokeStyle = i === 0 ? '#687385' : '#b38f4c';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + 0.5, pad + titleH + 0.5, tileW - 1, labelH - 5);

      ctx.fillStyle = '#f6ecd6';
      ctx.font = '700 14px system-ui, -apple-system, sans-serif';
      ctx.fillText(it.label, x + 10, pad + titleH + 17);

      if (it.sub) {
        ctx.fillStyle = '#bfb39b';
        ctx.font = '500 11.5px ui-monospace, monospace';
        if (compact) {
          ctx.fillText(it.sub, x + 10, pad + titleH + 34);
        } else {
          const tw = ctx.measureText(it.sub).width;
          ctx.fillText(it.sub, x + tileW - tw - 10, pad + titleH + 17);
        }
      }

      // Draw frame + subtle border
      ctx.drawImage(img, x, yImg, tileW, tileH);
      ctx.strokeStyle = 'rgba(214, 182, 118, 0.35)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, yImg + 0.5, tileW - 1, tileH - 1);
    }

    return cv.toDataURL('image/png').split(',')[1];
  }, { totalW, totalH, pad, gap, titleH, labelH, tileW: set.tileW, tileH: set.tileH, compact, title: set.title, dataUrls });

  fs.writeFileSync(outPath, Buffer.from(pngBase64, 'base64'));
  await page.close();
}

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

const statsPath = path.join(outDir, 'stats.json');
const existingStats = fs.existsSync(statsPath) ? JSON.parse(fs.readFileSync(statsPath, 'utf8')) : [];
const statsByFile = new Map(existingStats.map((s) => [s.file, s]));

try {
  for (const set of SETS) {
    if (filter && !filter.some((f) => set.id.includes(f))) continue;
    const sheetItems = [];
    for (const d of DIRS) {
      const fileName = `${set.id}-${d.key}-${set.w}x${set.h}.png`;
      const file = path.join(outDir, fileName);
      const q = `dir=${d.key}&vp=${set.vp}&time=${set.time}&hud=${set.hud}&shot`;
      const url = `${baseUrl}?${q}`;

      const page = await browser.newPage({
        viewport: { width: set.w, height: set.h },
        deviceScaleFactor: 1,
        isMobile: set.mobile,
        hasTouch: set.mobile,
      });
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e).slice(0, 220)));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 220)); });

      const t0 = Date.now();
      await page.goto(url, { waitUntil: 'load', timeout: 120000 });
      await page.waitForFunction(() => window.__shotReady === true, null, { timeout: 300000, polling: 400 });
      await page.evaluate(() => window.__realmRenderOnce?.());
      await page.screenshot({ path: file, timeout: 180000 });
      const stats = await page.evaluate(() => window.__stats);
      await page.close();

      const rec = {
        set: set.id,
        dir: d.key,
        size: `${set.w}x${set.h}`,
        file,
        ms: Date.now() - t0,
        calls: stats?.calls,
        triangles: stats?.triangles,
        geometries: stats?.geometries,
        textures: stats?.textures,
        frameMsSoftwareGL: stats?.frameMs,
        breakdown: stats?.breakdown,
        errors,
      };
      statsByFile.set(file, rec);
      console.log(JSON.stringify({ file, calls: rec.calls, tris: rec.triangles, frameMs: rec.frameMsSoftwareGL, errors: errors.length }));
      sheetItems.push({
        file,
        label: d.label,
        sub: stats ? `${stats.calls} calls · ${(stats.triangles / 1000).toFixed(0)}k tris` : '',
      });
    }

    const sheetPath = path.join(outDir, set.sheet);
    await compositeContactSheet(browser, set, sheetItems, sheetPath);
    console.log(`CONTACT SHEET -> ${sheetPath}`);
  }
} finally {
  await browser.close();
}

const allStats = [...statsByFile.values()];
fs.writeFileSync(statsPath, JSON.stringify(allStats, null, 2));
console.log(`Wrote ${allStats.length} entries to ${statsPath}`);
