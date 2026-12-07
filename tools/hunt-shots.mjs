// Hunt evidence (shots/hunt/): help panel, a find by day and night, the pickup moment, the bag half full, a completed set
// and what it opened, the standing, a simulated player picking something up. Both sizes unless noted.
// usage: node tools/hunt-shots.mjs <pageBaseUrl> <wsUrl> <bagToken> [outDir]
//   the bag token is the guest bag filled on the TEST server by tools/hunt-walker.mjs (the browser then shows that bag)
//   ONLY=help,find,pick,bag,set,standing,ambient
import { chromium } from 'playwright';
import fs from 'node:fs';

const [base = 'http://127.0.0.1:5190/', ws = 'ws://127.0.0.1:8540/ws', bagToken = '', outDir = 'shots/hunt'] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
const want = (n) => !ONLY || ONLY.includes(n);
const SIZES = (process.env.SIZES || '1440x900,390x844').split(',').map((v) => v.split('x').map(Number));
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const origin = new URL(ws).origin;
const log = [];

async function page(q, [w, h], { bag = false, helpSeen = true } = {}) {
  const mobile = w < 600;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
  await ctx.addInitScript(([origin, token, bag, helpSeen]) => {
    try {
      if (bag && token) localStorage.setItem('unr-sim.bag@' + origin, JSON.stringify({ o: origin, t: token }));
      if (helpSeen) localStorage.setItem('unr-sim-help-seen-v1', '1');
    } catch { /* ignore */ }
  }, [origin, bagToken, bag, helpSeen]);
  const p = await ctx.newPage(); const errors = [];
  p.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  await p.goto(`${base}?play&nobanner&weather=0&server=${encodeURIComponent(ws)}&${q}`, { waitUntil: 'load' });
  await p.waitForFunction(() => window.__engine?.playing && window.__engine.net?.state === 'online', null, { timeout: 300000, polling: 500 });
  await p.waitForTimeout(3000);
  // a fresh connection sees no finds until it has walked 20 m from where it appeared (docs/HUNT.md addendum 2): walk 25 m
  await p.evaluate(async () => { const e = window.__engine; for (let i = 0; i < 60; i++) { e.player.x += 0.45; await new Promise((r) => setTimeout(r, 100)); } });
  await p.waitForTimeout(2500);
  return { p, ctx, errors, w, h };
}
async function shot(P, name, extra = {}) {
  const file = `${outDir}/${name}-${P.w}x${P.h}.png`;
  await P.p.bringToFront(); await P.p.waitForTimeout(1500);
  await P.p.screenshot({ path: file, timeout: 300000 });
  log.push({ file, ...extra, errors: P.errors.slice(0, 5) }); console.log(JSON.stringify(log.at(-1)));
}
const key = (P, code) => P.p.evaluate((code) => document.dispatchEvent(new KeyboardEvent('keydown', { code, key: code.replace('Key', '').toLowerCase(), bubbles: true })), code);
// stand 6 m from the nearest find of a kind, facing it, camera close
const faceNearest = (P, pred) => P.p.evaluate((src) => {
  const e = window.__engine; const fs = [...e.net.hunt.finds.values()].filter(new Function('f', 'return ' + src));
  const p = e.player; fs.sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z));
  const f = fs[0]; if (!f) return null;
  const ang = Math.atan2(-(f.z - p.z), f.x - p.x);
  return { k: f.k, kind: f.kind, x: f.x, z: f.z, d: Math.round(Math.hypot(f.x - p.x, f.z - p.z)) };
}, pred);
async function walkTo(P, f, stop = 6) {
  // walk the local player in a straight line, the way a person would press forward (states go out at 10 Hz)
  await P.p.evaluate(async ({ f, stop }) => {
    const e = window.__engine; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 600; i++) {
      const p = e.player; const dx = f.x - p.x, dz = f.z - p.z, d = Math.hypot(dx, dz);
      if (d <= stop) break;
      const s = Math.min(d - stop, 0.45); p.x += dx / d * s; p.z += dz / d * s; p.heading = Math.atan2(-dz, dx);
      await sleep(100);
    }
  }, { f, stop });
}

if (want('help')) for (const size of SIZES) {
  const P = await page('time=14', size);
  await key(P, 'KeyH'); await P.p.waitForTimeout(1200);
  await shot(P, 'help-panel'); await P.ctx.close();
}
if (want('find')) for (const size of SIZES) for (const [t, label] of [[14, 'day'], [22, 'night']]) {
  const P = await page(`time=${t}`, size);
  // a find on the open Quad lawn (around 140, 520), so trees and lamp posts do not hide it
  const f = await faceNearest(P, "f.kind === 'set:quad'"); // a fresh guest: the Quad pieces sit on the open lawn
  if (f) {
    await walkTo(P, f, 6);
    // step 2 m to the side so the player's body does not hide the find; face it; a close, low camera
    // stand short of the find and a little to the side, the follow camera turned toward it
    await P.p.evaluate((f) => { const e = window.__engine; const p = e.player; let ux = f.x - p.x, uz = f.z - p.z; const d = Math.hypot(ux, uz) || 1; ux /= d; uz /= d;
      p.x = f.x - ux * 3.5; p.z = f.z - uz * 3.5; p.heading = Math.atan2(-(f.z - p.z), f.x - p.x);
      // the camera swung ~30 degrees around the player so the line of sight to the find passes beside the avatar
      e.follow.setClassic?.(false); e.follow.yaw = p.heading + 0.55; e.follow.wantDist = 4.2; e.follow.pitch = 0.3; e.follow.inited = false; }, f);
    await P.p.waitForTimeout(3000);
  }
  await shot(P, `find-${label}`, { find: f }); await P.ctx.close();
}
if (want('pick')) for (const size of SIZES) {
  const P = await page('time=15', size);
  const f = await faceNearest(P, 'true');
  let got = null;
  if (f) {
    await walkTo(P, f, 7);
    await P.p.evaluate(() => { window.__got = null; window.__engine.net.on('got', (m) => { window.__got = m; }); });
    await P.p.evaluate(() => { const e = window.__engine; e.follow.wantDist = 4.5; e.follow.pitch = 0.3;
      // the moment the server says "got": hold every page animation (toast) so the slow software screenshot still shows it
      e.net.on('got', () => { const st = document.createElement('style'); st.textContent = '*,*::before,*::after{animation-play-state:paused!important;transition:none!important}'; document.head.append(st); }); });
    await walkTo(P, f, 0.5);
    await P.p.waitForFunction(() => window.__got, null, { timeout: 8000, polling: 20 }).catch(() => {});
    got = await P.p.evaluate(() => window.__got);
  }
  const file = `${outDir}/pickup-moment-${P.w}x${P.h}.png`;
  await P.p.screenshot({ path: file, timeout: 300000 }); // at once: the sparkle lasts about a second
  log.push({ file, find: f, got, errors: P.errors.slice(0, 5) }); console.log(JSON.stringify(log.at(-1)));
  await P.ctx.close();
}
if (want('bag')) for (const size of SIZES) {
  const P = await page('time=14', size, { bag: true });
  await key(P, 'KeyI'); await P.p.waitForTimeout(1200);
  await shot(P, 'bag-half-full', { bag: await P.p.evaluate(() => window.__engine.net.hunt.bag) });
  // sets tab
  await P.p.evaluate(() => { const t = [...document.querySelectorAll('#ui button')].find((b) => /^Sets/.test(b.textContent.trim())); t?.click(); });
  await P.p.waitForTimeout(800);
  await shot(P, 'bag-completed-set');
  await P.p.evaluate(() => { const t = [...document.querySelectorAll('#ui button')].find((b) => /^Looks/.test(b.textContent.trim())); t?.click(); });
  await P.p.waitForTimeout(800);
  await shot(P, 'bag-what-it-opened');
  await P.ctx.close();
}
if (want('set')) for (const size of SIZES) {
  // wearing what the Quad set opened: the Twilight colourway (the server accepts it only because this bag unlocked it)
  const P = await page('time=14&look=adventurer:warden:4:3', size, { bag: true });
  await P.p.evaluate(() => { const e = window.__engine; e.follow.wantDist = 4.5; e.follow.pitch = 0.2; });
  await P.p.waitForTimeout(2500);
  await shot(P, 'set-unlock-worn');
  await P.ctx.close();
}
if (want('standing')) for (const size of SIZES) {
  const P = await page('time=14', size, { bag: true });
  await key(P, 'KeyI'); await P.p.waitForTimeout(800);
  await P.p.evaluate(() => { const t = [...document.querySelectorAll('#ui button')].find((b) => /Standing/.test(b.textContent)); t?.click(); });
  await P.p.waitForTimeout(2500);
  await shot(P, 'standing', { standing: await P.p.evaluate(() => window.__engine.hunt?.api?.standing?.()) });
  await P.ctx.close();
}
if (want('ambient')) for (const size of SIZES) {
  // stand on the Quad, where most simulated players walk, with a wide camera; the server sends a pickup effect only to
  // players within 40 m of the spot, so any effect that arrives is in view range: shoot at once (the sparkle lasts ~1 s).
  // Simulated players step off their way to a common find within 25 m now and then (server/hunt ambientTick).
  const P = await page('time=14', size);
  await walkTo(P, { x: 150, z: 510 }, 1); // between two finds the simulated players often take (a leaf at 170,499 and a crane at 106,530)
  await P.p.evaluate(() => { const e = window.__engine; e.follow.setClassic?.(false); e.follow.yaw = e.player.heading; e.follow.wantDist = 14; e.follow.pitch = 0.55; e.follow.inited = false;
    window.__fx = null; e.net.on('fx', (f) => { const p = e.player;
      if (!window.__fx && Number.isFinite(f.x) && f.player && Math.hypot(f.x - p.x, f.z - p.z) < 30) { window.__fx = f;
        // turn the camera toward it at once; the picker stands there 0.7-2.2 s after picking (server/ambient/sim collected())
        e.follow.yaw = Math.atan2(-(f.z - p.z), f.x - p.x); e.follow.wantDist = 9; e.follow.pitch = 0.4; } }); });
  const ok = await P.p.waitForFunction(() => window.__fx, null, { timeout: 1500000, polling: 50 }).then(() => true).catch(() => false);
  if (ok) await P.p.waitForTimeout(400);
  const file = `${outDir}/ambient-pickup-${P.w}x${P.h}.png`;
  await P.p.screenshot({ path: file, timeout: 300000 });
  const fx = await P.p.evaluate(() => { const f = window.__fx; return f && { id: f.id, kind: f.kind, x: f.x, z: f.z, name: f.player?.name || null }; });
  log.push({ file, ok, fx, errors: P.errors.slice(0, 5) }); console.log(JSON.stringify(log.at(-1)));
  await P.ctx.close();
}
fs.writeFileSync(`${outDir}/hunt-shots${ONLY ? '-' + ONLY.join('-') : ''}.json`, JSON.stringify(log, null, 1));
await browser.close();
