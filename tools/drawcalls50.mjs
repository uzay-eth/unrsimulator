// Client draw calls with N remote avatars in view (bots from `node server/loadtest/run.js --bots-only --bots 50`).
// usage: node tools/drawcalls50.mjs <pageBaseUrl> <wsUrl> [WxH] [outPng]
import { chromium } from 'playwright';
const [base = 'http://127.0.0.1:5173/', ws = 'ws://127.0.0.1:8521/ws', size = '1440x900', out = 'shots/m2/fifty-avatars-1440x900.png'] = process.argv.slice(2);
const [w, h] = size.split('x').map(Number);
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: w < 600, hasTouch: w < 600 });
await p.goto(`${base}?play&server=${encodeURIComponent(ws)}&time=14&weather=0&nobanner`, { waitUntil: 'load' });
await p.waitForFunction(() => window.__engine?.net?.state === 'online' && window.__engine.net.players.size >= 40, null, { timeout: 300000, polling: 1000 });
// look across the cluster at the Quad from a little behind and above
await p.evaluate(() => { const e = window.__engine; e.teleport(140, 470, -Math.PI / 2); e.follow.wantDist = 16; e.follow.pitch = 0.45; });
await p.waitForTimeout(8000);
const s = await p.evaluate(() => ({ ...window.__stats, players: window.__engine.net.players.size, avatars: window.__engine.scene.children.filter(o => o.isGroup).length }));
await p.screenshot({ path: out, timeout: 300000 });
console.log(JSON.stringify({ size, calls: s.calls, triangles: s.triangles, players: s.players, quality: s.quality, frameMsCpu: s.frameMs, net: s.net }));
await b.close();
