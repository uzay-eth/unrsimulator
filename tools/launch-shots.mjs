// Launch evidence (shots/launch/): guest first screen, three chat stills a minute apart, two-client ambient proof.
// usage: node tools/launch-shots.mjs <pageBaseUrl> <wsUrl> [outDir]
//   pageBaseUrl: a build WITHOUT a built-in server (so ?server= to a loopback address is honoured), e.g. `npx vite preview`
//   wsUrl: a presence server with AMBIENT=1 and AMBIENT_CHAT=1, CHAT_ENABLED=0, PM_ENABLED=0, whose ALLOWED_ORIGINS has the page origin
// ONLY=first,chat,two to run a part. Writes <outDir>/launch-shots.json with what each shot showed.
import { chromium } from 'playwright';
import fs from 'node:fs';

const [base = 'http://127.0.0.1:5194/', ws = 'ws://127.0.0.1:8540/ws', outDir = 'shots/launch'] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
const want = (n) => !ONLY || ONLY.includes(n);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const log = [];
const S = `server=${encodeURIComponent(ws)}`;

async function page(q, [w, h], { play = true } = {}) {
  const mobile = w < 600;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
  const p = await ctx.newPage(); const errors = []; const thirdParty = [];
  p.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });
  const origin = new URL(base).origin;
  p.on('request', (r) => { const u = new URL(r.url()); if (!['data:', 'blob:'].includes(u.protocol) && u.origin !== origin && r.url() !== ws) thirdParty.push(r.url()); });
  await p.goto(`${base}?${q}`, { waitUntil: 'load' });
  if (play) await p.waitForFunction(() => window.__engine?.playing && window.__stats, null, { timeout: 300000, polling: 500 });
  else await p.waitForTimeout(1500);
  return { p, ctx, errors, thirdParty, w, h };
}
async function shot(P, name, extra = {}) {
  const file = `${outDir}/${name}.png`;
  // a page that is not in front gets few animation frames, so its HUD and chat panel go stale: bring it forward first
  await P.p.bringToFront(); await P.p.waitForTimeout(2500);
  await P.p.screenshot({ path: file, timeout: 300000 });
  const s = await P.p.evaluate(() => ({
    calls: window.__stats?.calls, triangles: window.__stats?.triangles, quality: window.__stats?.quality,
    net: window.__engine?.net?.state, count: window.__engine?.net?.count, features: window.__engine?.net?.features,
    players: window.__engine?.net?.players?.size,
  })).catch(() => ({}));
  log.push({ file, ...s, ...extra, errors: P.errors.slice(0, 5), thirdParty: P.thirdParty.slice(0, 5) });
  console.log(JSON.stringify(log.at(-1)));
}
const visibleChat = (P) => P.p.evaluate(() => [...document.querySelectorAll('#ui .chat-line, #ui [class*="chat-msg"], #ui [class*="chat-line"]')].slice(-12).map((e) => e.textContent.trim()));

// 1. what a guest sees first: the title screen (people count from the server), then the first in-game screen
if (want('first')) for (const size of [[1440, 900], [390, 844]]) {
  const P = await page(`${S}&nobanner`, size, { play: false });
  await P.p.waitForFunction(() => window.__engine?.net?.state === 'online' || document.body.innerText.length > 0, null, { timeout: 300000, polling: 500 }).catch(() => {});
  await P.p.waitForTimeout(6000);
  await shot(P, `guest-first-title-${size[0]}x${size[1]}`);
  // press Play like a guest would
  const play = P.p.locator('button', { hasText: /^Play/ }).first();
  if (await play.count()) await play.click();
  await P.p.waitForFunction(() => window.__engine?.playing, null, { timeout: 300000, polling: 500 }).catch(() => {});
  await P.p.waitForTimeout(12000);
  await shot(P, `guest-first-ingame-${size[0]}x${size[1]}`, { chat: await visibleChat(P) });
  await P.ctx.close();
}

// 2. the stream moving: three stills of the same guest screen, one minute apart
if (want('chat')) {
  const P = await page(`play&${S}&nobanner`, [1440, 900]);
  await P.p.waitForTimeout(8000);
  for (let i = 1; i <= 3; i++) {
    await shot(P, `chat-still-${i}-1440x900`, { at: new Date().toISOString(), chat: await visibleChat(P) });
    if (i < 3) await P.p.waitForTimeout(60000);
  }
  await P.ctx.close();
}

// 3. two clients, same moment: the ambient players exist once, for everybody (same names at the same places)
if (want('two')) {
  const A = await page(`play&${S}&nobanner&time=14&weather=0`, [1440, 900]);
  const B = await page(`play&${S}&nobanner&time=14&weather=0`, [1440, 900]);
  for (const P of [A, B]) await P.p.waitForFunction(() => window.__engine.net.state === 'online' && window.__engine.net.players.size >= 8, null, { timeout: 120000, polling: 500 });
  // put both clients at the same spot with the same camera, looking at the busiest cluster of ambient players
  const target = await A.p.evaluate(() => {
    const ps = [...window.__engine.net.players.values()].filter((p) => p.hasPos);
    let best = null, bn = -1;
    for (const p of ps) { const n = ps.filter((q) => Math.hypot(q.x - p.x, q.z - p.z) < 25).length; if (n > bn) { bn = n; best = p; } }
    return best ? { x: best.x, z: best.z, n: bn } : { x: 140, z: 520, n: 0 };
  });
  for (const [P, dx] of [[A, -6], [B, 6]]) await P.p.evaluate(({ x, z, dx }) => { const e = window.__engine; e.teleport(x + dx, z + 22, Math.PI / 2); e.follow.wantDist = 14; e.follow.pitch = 0.42; }, { ...target, dx });
  await Promise.all([A.p.waitForTimeout(6000), B.p.waitForTimeout(6000)]);
  const lists = await Promise.all([A, B].map((P) => P.p.evaluate(() => {
    const e = window.__engine;
    return { self: e.net.selfId, name: e.net.name, count: e.net.count, players: [...e.net.players.values()].filter((p) => p.hasPos).map((p) => ({ id: p.id, name: p.name, level: p.level, x: Math.round(p.x), z: Math.round(p.z) })) };
  })));
  await shot(A, 'two-client-ambient-A-1440x900'); await shot(B, 'two-client-ambient-B-1440x900');
  // compare: every ambient player both clients know must have the same name and level, and (within interpolation and
  // interest-rate differences) the same place
  const [la, lb] = lists; const mb = new Map(lb.players.map((p) => [p.id, p]));
  const common = la.players.filter((p) => mb.has(p.id) && p.id !== lb.self && p.id !== la.self);
  const sameName = common.filter((p) => mb.get(p.id).name === p.name && mb.get(p.id).level === p.level).length;
  const maxDist = Math.max(0, ...common.map((p) => Math.hypot(p.x - mb.get(p.id).x, p.z - mb.get(p.id).z)));
  // players within 60 m of the target get full-rate snapshots on both clients; far ones arrive at 1 Hz while moving
  const near = common.filter((p) => Math.hypot(p.x - target.x, p.z - target.z) < 60);
  const maxNear = Math.max(0, ...near.map((p) => Math.hypot(p.x - mb.get(p.id).x, p.z - mb.get(p.id).z)));
  const proof = { at: new Date().toISOString(), target, countA: la.count, countB: lb.count, knownA: la.players.length, knownB: lb.players.length, common: common.length, sameNameAndLevel: sameName, maxPositionDiffM: Math.round(maxDist * 10) / 10, near60m: near.length, maxNearPositionDiffM: Math.round(maxNear * 10) / 10, sample: common.slice(0, 12).map((p) => ({ name: p.name, A: [p.x, p.z], B: [mb.get(p.id).x, mb.get(p.id).z] })) };
  fs.writeFileSync(`${outDir}/two-client-ambient.json`, JSON.stringify(proof, null, 1));
  console.log(JSON.stringify(proof));
  await A.ctx.close(); await B.ctx.close();
}
fs.writeFileSync(`${outDir}/launch-shots${ONLY ? '-' + ONLY.join('-') : ''}.json`, JSON.stringify(log, null, 1));
await browser.close();
