// Phone frame cost (draw calls and triangles, never fps: Rise renders in software) at fixed spots on campus.
// usage: node tools/framecost.mjs <pageBaseUrl> <label> [wsUrl] [WxH]
//   M2 baseline: the M2 build, no server.  Launch: this build with a server running AMBIENT=1 (ambient players in view).
// For each spot: teleport, wait for the crowd and remote players to settle, sample __stats 5 times over 5 s, keep the max.
import { chromium } from 'playwright';

const [base, label = 'run', ws = '', size = '390x844'] = process.argv.slice(2);
if (!base) { console.error('usage: node tools/framecost.mjs <pageBaseUrl> <label> [wsUrl] [WxH]'); process.exit(2); }
const [w, h] = size.split('x').map(Number);
const mobile = w < 600;
// three busy places, reached the way the map does it (teleportToPlace)
const SPOTS = [['quad', 'The Quad'], ['knowledge-center', 'Knowledge Center'], ['student-union', 'Student Union']];
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
const p = await ctx.newPage();
const errors = []; p.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
const q = `play&quality=low&time=12.9&weather=0&nobanner${ws ? '&server=' + encodeURIComponent(ws) : ''}`;
await p.goto(`${base}?${q}`, { waitUntil: 'load' });
await p.waitForFunction(() => window.__engine?.playing && window.__stats, null, { timeout: 300000, polling: 500 });
if (ws) await p.waitForFunction(() => window.__engine.net.state === 'online', null, { timeout: 60000, polling: 500 }).catch(() => {});
const out = [];
for (const [name, place] of SPOTS) {
  const where = await p.evaluate((place) => { const e = window.__engine; const pl = e.ctx.findPlace(place); if (!pl) return null; e.teleportToPlace(pl, true); return pl.name; }, place);
  if (!where) { console.log(JSON.stringify({ spot: name, missing: place })); continue; }
  await p.waitForTimeout(9000);
  let best = null;
  for (let i = 0; i < 5; i++) {
    const s = await p.evaluate(() => {
      const e = window.__engine; const st = window.__stats;
      const near = e.net ? [...e.net.players.values()].filter((r) => r.hasPos && Math.hypot(r.x - e.player.x, r.z - e.player.z) < 60).length : 0;
      return { calls: st.calls, triangles: st.triangles, npcs: st.npcs, quality: st.quality, remoteWithin60m: near, online: e.net?.count ?? 1 };
    });
    if (!best || s.calls > best.calls) best = s;
    await p.waitForTimeout(1000);
  }
  out.push({ label, size, spot: name, place: where, ...best });
  console.log(JSON.stringify(out.at(-1)));
}
if (errors.length) console.log(JSON.stringify({ errors: errors.slice(0, 5) }));
await b.close();
