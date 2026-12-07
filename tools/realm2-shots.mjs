// Phase 2 evidence & budget benchmark harness for Direction C ("Sierra Timber & Stone").
// Captures classic | realm side-by-side labelled PNGs at 1440x900 and 390x844 for all
// 12 required places, Quad & Mackay Stadium at dusk/night/rain, Adventurer on horse &
// Student on bike stills in Realm, LOD walk verification strip, plus exact high/low
// triangle/draw-call/VRAM and 4x CPU-throttled load-time benchmarks on the same commit.
//
// Usage: node tools/realm2-shots.mjs <baseUrl> [outDir]
// Optional env: ONLY=places|states|avatars|bench|lod  SIZES=1440x900,390x844

import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const [base = 'http://127.0.0.1:5181/', outDir = 'shots/realm2'] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });

const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;
const want = (k) => !ONLY || ONLY.has(k);
const SIZES = (process.env.SIZES || '1440x900,390x844')
  .split(',')
  .map((s) => s.split('x').map(Number));

// 12 required places (camera pos & look use ground-relative Y = heightAt(x,z) + dy)
const PLACES = [
  { id: '01-quad-morrill',      label: '01. The Quad toward Morrill Hall',      pos: [132, 3.6, 486],  look: [158, 9.5, 594] },
  { id: '02-mackay-mines',      label: '02. Mackay School of Mines',            pos: [138, 3.4, 486],  look: [117, 8.5, 400] },
  { id: '03-knowledge-center',  label: '03. Mathewson-IGT Knowledge Center',    pos: [-36, 7.0, -32],  look: [48, 12.5, -65] },
  { id: '04-student-union',     label: '04. Joe Crowley Student Union',         pos: [-4, 6.0, -98],   look: [3, 12.0, -175] },
  { id: '05-mackay-stadium',    label: '05. Mackay Stadium',                    pos: [-56, 22.0, -366], look: [-126, 7.0, -456] },
  { id: '06-lawlor',            label: '06. Lawlor Events Center',              pos: [-106, 9.5, -166], look: [-191, 12.0, -237] },
  { id: '07-parking-garage',    label: '07. Whalen Parking Complex',            pos: [24, 11.0, 58],   look: [-56, 8.5, 17] },
  { id: '08-manzanita-lake',    label: '08. Manzanita Lake',                    pos: [40, 5.2, 608],   look: [-10, 3.0, 566] },
  { id: '09-north-lab-block',   label: '09. Pennington Medical Education (Lab)', pos: [-16, 15.0, -556], look: [51, 9.5, -622] },
  { id: '10-residence-hall',    label: '10. Argenta & Nye Residence Halls',     pos: [-94, 14.0, 496], look: [-180, 15.0, 446] },
  { id: '11-tier-boundary',     label: '11. Campus Full-Detail / Tier-2 Edge',  pos: [-265, 24.0, 615], look: [-285, 6.0, 445] },
  { id: '12-campus-overview',   label: '12. High Campus Overview',              pos: [350, 290.0, 940], look: [-35, 10.0, -100] },
];

// Quad & Mackay Stadium weather/time states (dusk 16.8h, night 21h with lamps, rain weather=61)
const STATE_SHOTS = [
  { id: '13-quad-dusk',     label: 'The Quad — Dusk (16:48)',               pos: [148, 5.2, 566],   look: [131, 4.5, 455],  time: 16.8, weather: 0 },
  { id: '14-quad-night',    label: 'The Quad — Night with Lamps (21:00)',   pos: [148, 5.2, 566],   look: [131, 4.5, 455],  time: 21.0, weather: 0 },
  { id: '15-quad-rain',     label: 'The Quad — Rain (14:00, WMO 61)',       pos: [148, 5.2, 566],   look: [131, 4.5, 455],  time: 14.0, weather: 61 },
  { id: '16-stadium-dusk',  label: 'Mackay Stadium — Dusk (16:48)',         pos: [-56, 22.0, -366], look: [-126, 7.0, -456], time: 16.8, weather: 0 },
  { id: '17-stadium-night', label: 'Mackay Stadium — Night (21:00)',        pos: [-56, 22.0, -366], look: [-126, 7.0, -456], time: 21.0, weather: 0 },
  { id: '18-stadium-rain',  label: 'Mackay Stadium — Rain (14:00, WMO 61)', pos: [-56, 22.0, -366], look: [-126, 7.0, -456], time: 14.0, weather: 61 },
];

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

// Helper page that composites two base64 PNGs side-by-side with a crisp header bar
const compCtx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
const compPage = await compCtx.newPage();

async function composeSideBySide(bufLeft, bufRight, leftTitle, rightTitle, outPath) {
  const b64L = bufLeft.toString('base64');
  const b64R = bufRight.toString('base64');
  const dataUrl = await compPage.evaluate(async ({ b64L, b64R, leftTitle, rightTitle }) => {
    const load = (src) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
    const [imL, imR] = await Promise.all([load('data:image/png;base64,' + b64L), load('data:image/png;base64,' + b64R)]);
    const narrow = imL.width < 520;
    const bar = narrow ? 54 : 42, gap = 6;
    const W = imL.width + imR.width + gap;
    const H = Math.max(imL.height, imR.height) + bar;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#14171c';
    ctx.fillRect(0, 0, W, H);
    ctx.drawImage(imL, 0, bar);
    ctx.drawImage(imR, imL.width + gap, bar);
    ctx.fillStyle = '#252a33';
    ctx.fillRect(imL.width, 0, gap, H);
    const drawTitle = (title, x0, maxW, color) => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, 0, maxW, bar);
      ctx.clip();
      ctx.fillStyle = color;
      ctx.textBaseline = 'middle';
      if (narrow && title.includes('[')) {
        const idx = title.indexOf('[');
        const l1 = title.slice(0, idx).trim();
        const l2 = title.slice(idx).trim();
        ctx.font = '600 13px system-ui, -apple-system, sans-serif';
        ctx.fillText(l1, x0 + 8, 17, maxW - 14);
        ctx.font = '500 12px system-ui, -apple-system, sans-serif';
        ctx.fillText(l2, x0 + 8, 38, maxW - 14);
      } else {
        ctx.font = `600 ${narrow ? 13 : 18}px system-ui, -apple-system, sans-serif`;
        ctx.fillText(title, x0 + 12, bar * 0.5, maxW - 20);
      }
      ctx.restore();
    };
    drawTitle(leftTitle, 0, imL.width, '#e8edf5');
    drawTitle(rightTitle, imL.width + gap, imR.width, '#f5d292');
    return cv.toDataURL('image/png');
  }, { b64L, b64R, leftTitle, rightTitle });
  fs.writeFileSync(outPath, Buffer.from(dataUrl.split(',')[1], 'base64'));
}

async function composeStrip(frames, outPath) {
  const payload = frames.map((f) => ({ b64: f.buf.toString('base64'), title: f.title }));
  const dataUrl = await compPage.evaluate(async (items) => {
    const load = (src) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
    const imgs = await Promise.all(items.map((it) => load('data:image/png;base64,' + it.b64)));
    const scale = 0.5;
    const pw = Math.round(imgs[0].width * scale), ph = Math.round(imgs[0].height * scale);
    const bar = 36, gap = 6;
    const cv = document.createElement('canvas');
    cv.width = pw * imgs.length + gap * (imgs.length - 1);
    cv.height = ph + bar;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#14171c';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.font = '600 15px system-ui, -apple-system, sans-serif';
    ctx.textBaseline = 'middle';
    imgs.forEach((im, i) => {
      const x = i * (pw + gap);
      ctx.drawImage(im, x, bar, pw, ph);
      ctx.fillStyle = '#f5d292';
      ctx.fillText(items[i].title, x + 10, bar * 0.5);
    });
    return cv.toDataURL('image/png');
  }, payload);
  fs.writeFileSync(outPath, Buffer.from(dataUrl.split(',')[1], 'base64'));
}

async function openSkinPage(skin, [w, h], extraQ = '', throttle4x = false) {
  const mobile = w < 600;
  const quality = mobile ? 'low' : 'high';
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
  const page = await ctx.newPage();
  const errors = [];
  const consoleErrs = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 240)));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrs.push(m.text().slice(0, 240)); });
  let cdp = null;
  if (throttle4x) {
    cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  }
  const tStart = Date.now();
  const url = `${base}?skin=${skin}&play&hud=0&weather=0&time=14&quality=${quality}&nobanner&shot&shotframes=1${extraQ}`;
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__shotReady && window.__engine?.playing && window.__stats, null, { timeout: 300000, polling: 200 });
  const loadWallMs = Date.now() - tStart;
  if (cdp) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  return { ctx, page, errors, consoleErrs, loadWallMs, quality, w, h, skin };
}

async function setViewAndCapture(P, { pos, look, time = 14, weather = 0 }) {
  const stats = await P.page.evaluate(async ({ pos, look, time, weather }) => {
    const e = window.__engine;
    const T = e.ctx.THREE;
    const h0 = e.ctx.heightAt(pos[0], pos[2]);
    const h1 = e.ctx.heightAt(look[0], look[2]);
    e.follow.fixed = {
      pos: new T.Vector3(pos[0], h0 + pos[1], pos[2]),
      look: new T.Vector3(look[0], h1 + look[1], look[2]),
    };
    e.timeOverride = time;
    e.atmosphere.setTimeOverride(time);
    e.atmosphere.setWeatherOverride({ code: weather });
    // Step simulation (updates terrain, trees, building LOD, atmosphere, lamps, rain) without extra GPU renders
    for (let i = 0; i < 4; i++) e.step(0.05);
    // Ensure >500 ms has elapsed so buildings.onBeforeRender refreshes HOUR uniform before the single render!
    await new Promise((r) => setTimeout(r, 520));
    e.step(0.05);
    e.renderer.render(e.scene, e.camera);
    e.labels?.update?.(e.camera);
    const info = e.renderer.info.render;
    const mem = e.renderer.info.memory;
    const lmOk = (e.landmarks || []).filter((l) => l.ok).length;
    const lmFail = (e.landmarks || []).filter((l) => !l.ok).map((l) => `${l.id}:${l.error}`);
    const lod = e.buildings?.getLodSummary?.() || null;
    return { calls: info.calls, triangles: info.triangles, geometries: mem.geometries, textures: mem.textures, lmOk, lmFail, skin: e.skin, quality: e.quality, lod };
  }, { pos, look, time, weather });
  const buf = await P.page.screenshot({ timeout: 300000 });
  return { buf, stats };
}

const report = {
  places: [],
  states: [],
  avatars: [],
  benchmarks: {},
  lodCheck: [],
  errors: [],
};

// ---------------------------------------------------------------------------
// 1. 12 PLACES + 6 WEATHER/TIME STATES (side-by-side classic | realm @ 1440x900 & 390x844)
// ---------------------------------------------------------------------------
if (want('places') || want('states')) {
  for (const size of SIZES) {
    const tag = `${size[0]}x${size[1]}`;
    console.log(`\n=== Opening classic & realm pages at ${tag} ===`);
    const C = await openSkinPage('classic', size);
    const R = await openSkinPage('realm', size);
    const realmMeta = await R.page.evaluate(() => window.__realmStats || null);
    if (realmMeta) report.benchmarks[`realmStats_${tag}`] = realmMeta;

    if (want('places')) {
      for (const pl of PLACES) {
        const cRes = await setViewAndCapture(C, { pos: pl.pos, look: pl.look, time: 14, weather: 0 });
        const rRes = await setViewAndCapture(R, { pos: pl.pos, look: pl.look, time: 14, weather: 0 });
        const outPath = path.join(outDir, `${pl.id}-${tag}.png`);
        const dcPct = (((rRes.stats.calls - cRes.stats.calls) / Math.max(1, cRes.stats.calls)) * 100).toFixed(1);
        const triPct = (((rRes.stats.triangles - cRes.stats.triangles) / Math.max(1, cRes.stats.triangles)) * 100).toFixed(1);
        await composeSideBySide(
          cRes.buf,
          rRes.buf,
          `CLASSIC — ${pl.label}  [${cRes.stats.calls} dc, ${(cRes.stats.triangles / 1000).toFixed(0)}k tris]`,
          `REALM — ${pl.label}  [${rRes.stats.calls} dc (${dcPct}%), ${(rRes.stats.triangles / 1000).toFixed(0)}k tris (${triPct}%)]`,
          outPath,
        );
        const row = { id: pl.id, size: tag, quality: R.quality, classic: cRes.stats, realm: rRes.stats, dcPct: +dcPct, triPct: +triPct, file: outPath };
        report.places.push(row);
        console.log(`  ${pl.id} (${tag}): classic ${cRes.stats.calls}dc/${(cRes.stats.triangles / 1e3).toFixed(0)}k -> realm ${rRes.stats.calls}dc/${(rRes.stats.triangles / 1e3).toFixed(0)}k (${dcPct}% dc, ${triPct}% tris)`);
      }
    }

    if (want('states')) {
      for (const st of STATE_SHOTS) {
        const cRes = await setViewAndCapture(C, st);
        const rRes = await setViewAndCapture(R, st);
        const outPath = path.join(outDir, `${st.id}-${tag}.png`);
        await composeSideBySide(
          cRes.buf,
          rRes.buf,
          `CLASSIC — ${st.label}  [${cRes.stats.calls} dc]`,
          `REALM — ${st.label}  [${rRes.stats.calls} dc]`,
          outPath,
        );
        report.states.push({ id: st.id, size: tag, classic: cRes.stats, realm: rRes.stats, file: outPath });
        console.log(`  ${st.id} (${tag}): classic ${cRes.stats.calls}dc -> realm ${rRes.stats.calls}dc`);
      }
    }

    if (C.errors.length || C.consoleErrs.length) report.errors.push({ skin: 'classic', size: tag, errors: C.errors, consoleErrs: C.consoleErrs });
    if (R.errors.length || R.consoleErrs.length) report.errors.push({ skin: 'realm', size: tag, errors: R.errors, consoleErrs: R.consoleErrs });
    await C.ctx.close();
    await R.ctx.close();
  }
}

// ---------------------------------------------------------------------------
// 2. AVATAR STILLS IN REALM TOWN: Adventurer on Horse & Student on Bike
// ---------------------------------------------------------------------------
if (want('avatars')) {
  console.log('\n=== Capturing Adventurer on Horse & Student on Bike in Realm ===');
  for (const size of SIZES) {
    const tag = `${size[0]}x${size[1]}`;
    // Adventurer (Pathfinder) riding horse on the Quad facing Morrill Hall
    const P1 = await openSkinPage('realm', size, '&look=adventurer:pathfinder:0:0&horse&closecam');
    await P1.page.evaluate(() => {
      const e = window.__engine;
      e.teleport(140, 520, -Math.PI / 2);
      e.follow.yaw = -Math.PI / 2 - 0.55;
      e.follow.pitch = 0.22;
      e.follow.wantDist = e.follow.curDist = 5.4;
      e.follow.inited = false;
      for (let i = 0; i < 6; i++) e.step(0.05);
      e.renderer.render(e.scene, e.camera);
      e.labels?.update?.(e.camera);
    });
    const f1 = path.join(outDir, `19-adventurer-horse-${tag}.png`);
    await P1.page.screenshot({ path: f1, timeout: 300000 });
    report.avatars.push({ id: 'adventurer-horse', size: tag, file: f1, errors: P1.errors });
    console.log(`  Saved ${f1}`);
    await P1.ctx.close();

    // Student on bike on the Quad flagstone walkway facing Mackay Mines
    const P2 = await openSkinPage('realm', size, '&look=student&bike&closecam');
    await P2.page.evaluate(() => {
      const e = window.__engine;
      e.teleport(121, 525, Math.PI / 2);
      e.follow.yaw = Math.PI / 2 + 0.52;
      e.follow.pitch = 0.20;
      e.follow.wantDist = e.follow.curDist = 4.8;
      e.follow.inited = false;
      for (let i = 0; i < 6; i++) e.step(0.05);
      e.renderer.render(e.scene, e.camera);
      e.labels?.update?.(e.camera);
    });
    const f2 = path.join(outDir, `20-student-bike-${tag}.png`);
    await P2.page.screenshot({ path: f2, timeout: 300000 });
    report.avatars.push({ id: 'student-bike', size: tag, file: f2, errors: P2.errors });
    console.log(`  Saved ${f2}`);
    await P2.ctx.close();
  }
}

// ---------------------------------------------------------------------------
// 3. SMOOTH DISTANCE LOD SWITCH VERIFICATION WHILE WALKING/RIDING
// ---------------------------------------------------------------------------
if (want('lod')) {
  console.log('\n=== Capturing distance LOD switch verification strip ===');
  const P = await openSkinPage('realm', [1440, 900]);
  const frames = [];
  for (const [stepName, zPos] of [['Dist 360m (Tier-2 Far)', 260], ['Dist 260m (Crossing Switch)', 360], ['Dist 160m (Tier-2 Near)', 460]]) {
    const res = await setViewAndCapture(P, { pos: [-275, 16.0, zPos], look: [-310, 6.0, 620], time: 14, weather: 0 });
    const lTag = res.stats.lod ? `, Tier2-near ${res.stats.lod.ctxNear}/${res.stats.lod.ctxTotal}` : '';
    frames.push({ buf: res.buf, title: `${stepName} — ${res.stats.calls} dc, ${(res.stats.triangles / 1e3).toFixed(0)}k tris${lTag}` });
    report.lodCheck.push({ stepName, zPos, ...res.stats });
  }
  const stripPath = path.join(outDir, '21-lod-switch-verify-1440x900.png');
  await composeStrip(frames, stripPath);
  console.log(`  Saved ${stripPath}`);
  await P.ctx.close();
}

// ---------------------------------------------------------------------------
// 4. 4x CPU-THROTTLED COLD-LOAD BUILD TIME & VRAM BENCHMARK (phone stand-in)
// ---------------------------------------------------------------------------
if (want('bench')) {
  console.log('\n=== Running 4x CPU-throttled cold-load benchmarks (headless Chromium stand-in) ===');
  for (const [label, skin, size] of [
    ['classic_high_4x', 'classic', [1440, 900]],
    ['realm_high_4x',   'realm',   [1440, 900]],
    ['classic_low_4x',  'classic', [390, 844]],
    ['realm_low_4x',    'realm',   [390, 844]],
  ]) {
    const P = await openSkinPage(skin, size, '', true);
    const details = await P.page.evaluate(() => {
      const e = window.__engine;
      const info = e.renderer.info;
      return {
        skin: e.skin,
        quality: e.quality,
        calls: info.render.calls,
        triangles: info.render.triangles,
        geometries: info.memory.geometries,
        textures: info.memory.textures,
        classicBuildingsMs: e.buildings?.buildMs ?? null,
        lampsMs: e.lamps?.buildMs ?? null,
        realmStats: window.__realmStats ?? null,
      };
    });
    report.benchmarks[label] = { loadWallMs4x: P.loadWallMs, ...details, errors: P.errors };
    console.log(`  ${label}: wallLoad4x=${P.loadWallMs} ms, calls=${details.calls}, tris=${(details.triangles / 1e3).toFixed(0)}k, tex=${details.textures}`);
    await P.ctx.close();
  }
}

fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
console.log(`\nWrote ${path.join(outDir, 'report.json')}`);
await compCtx.close();
await browser.close();
