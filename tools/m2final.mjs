// Milestone 2 evidence that needs interaction (not a frozen ?shot frame): NPC crowd, night lamps, bike from behind,
// character sheet and level-up toast, Part E2 classic controls, a group of mixed players with tags and banners.
// usage: node tools/m2final.mjs <baseUrl> <outDir> [botsWsUrl]
//   botsWsUrl: a server with bots, e.g. `node server/loadtest/run.js --bots-only --bots 50` (ws://127.0.0.1:8521/ws)
import { chromium } from 'playwright';
import fs from 'node:fs';

const [base = 'http://127.0.0.1:4173/', outDir = 'shots/m2', bots = ''] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const SIZES = [[1440, 900], [390, 844]];
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
const want = (n) => !ONLY || ONLY.includes(n);
const log = [];
async function page(q, [w, h]) {
  const mobile = w < 600;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
  const p = await ctx.newPage(); const errors = [];
  p.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  await p.goto(`${base}?${q}`, { waitUntil: 'load' });
  await p.waitForFunction(() => window.__engine?.playing && window.__stats, null, { timeout: 300000, polling: 500 });
  await p.waitForTimeout(2500);
  return { p, errors, ctx, w, h };
}
async function shot(P, name) {
  const file = `${outDir}/${name}-${P.w}x${P.h}.png`;
  await P.p.screenshot({ path: file, timeout: 300000 });
  const s = await P.p.evaluate(() => ({ calls: window.__stats.calls, triangles: window.__stats.triangles, npcs: window.__stats.npcs, quality: window.__stats.quality }));
  log.push({ file, ...s, errors: P.errors.slice(0, 5) });
  console.log(JSON.stringify(log[log.length - 1]));
}
const Q = 'play&weather=0&nobanner';
for (const size of SIZES) {
  // NPC crowd at 09:55 (class-change rush) and at 02:00, on the Quad looking north
  for (const [t, name] of [[9.92, 'npc-0955'], [2.0, 'npc-0200']]) {
    if (!want('npc')) break;
    const P = await page(`${Q}&time=${t}&hud=0&camrel&cam=151,5.2,566,133,1.8,470`, size);
    await P.p.waitForTimeout(4000);
    await shot(P, name); await P.ctx.close();
  }
  // night lamps: Quad at 21:00 from above the east walk, and a path elsewhere on campus
  if (want('night')) for (const [cam, name] of [['play&hud=0&camrel&cam=151,5.2,566,133,1.8,470', 'night-lamps-quad'], ['play&hud=0&camrel&cam=40,40,320,170,8,640', 'night-lamps-campus']]) {
    const P = await page(`${cam}&weather=0&nobanner&time=21`, size);
    await P.p.waitForTimeout(2000);
    await shot(P, name); await P.ctx.close();
  }
  // the bike from behind at the normal follow distance, riding north on the Quad
  if (want('bike')) {
    const P = await page(`${Q}&time=14&bike&closecam`, size);
    await P.p.evaluate(() => { const e = window.__engine; e.teleport(140, 560, Math.PI / 2); });
    await P.p.keyboard.down('KeyW'); await P.p.waitForTimeout(3500); await P.p.keyboard.up('KeyW');
    await shot(P, 'bike-behind'); await P.ctx.close();
  }
  // character sheet and level-up toast (adventurer look)
  if (want('sheet')) {
    const P = await page(`${Q}&time=15&look=adventurer:warden:1:3`, size);
    await P.p.evaluate(() => window.__engine.progress.grant(120, 'test'));
    await P.p.waitForFunction(() => /level up/i.test(document.body.innerText), null, { timeout: 20000, polling: 100 }).catch(() => {});
    // software GL screenshots take seconds: hold the level-up animation at 1 s so the card is captured
    await P.p.addStyleTag({ content: '.lvlup.go .lvlup-card,.lvlup.go .lvlup-rays,.lvlup.go .lvlup-sparks i{animation-delay:-1s!important;animation-play-state:paused!important}' });
    await shot(P, 'levelup-toast');
    await P.p.waitForTimeout(3500);
    await P.p.keyboard.press('KeyC');
    await P.p.waitForTimeout(900);
    await shot(P, 'character-sheet'); await P.ctx.close();
  }
  // Part E2: classic camera + quick bar + click-to-move marker
  if (want('e2')) {
    const P = await page(`${Q}&time=14&look=adventurer:pathfinder:2:7`, size);
    await P.p.evaluate(() => { const e = window.__engine; e.autopilot.moveTo(146, 530, e.player); });
    await P.p.waitForTimeout(1500);
    await shot(P, 'e2-classic-camera-click-to-move'); await P.ctx.close();
  }
}
// group of mixed players with tags and banners + target frame (needs a bots server)
if (bots && want('group')) {
  for (const size of SIZES) {
    const P = await page(`${Q}&time=14&look=adventurer:sage:0:5&server=${encodeURIComponent(bots)}`, size);
    await P.p.waitForFunction(() => window.__engine.net.players.size >= 20, null, { timeout: 120000, polling: 1000 });
    await P.p.evaluate(() => { const e = window.__engine; e.teleport(140, 470, -Math.PI / 2); });
    await P.p.waitForTimeout(6000);
    await shot(P, 'group-tags-banners');
    await P.p.evaluate(() => { const e = window.__engine; const q = [...e.net.players.values()].sort((a, b) => Math.hypot(a.x - e.player.x, a.z - e.player.z) - Math.hypot(b.x - e.player.x, b.z - e.player.z))[0];
      if (q) e.select({ kind: 'player', id: q.id, name: q.name, level: q.level ?? 1, banner: q.look?.banner ?? -1 }); });
    await P.p.waitForTimeout(900);
    await shot(P, 'e2-target-frame');
    await P.ctx.close();
  }
}
fs.writeFileSync(`${outDir}/m2final${ONLY ? '-' + ONLY.join('-') : ''}.json`, JSON.stringify(log, null, 1));
await browser.close();
