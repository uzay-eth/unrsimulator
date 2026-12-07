// Milestone 2 evidence: two real browser clients on one presence server, each seeing the other move.
// usage: node tools/m2shots.mjs <baseUrl> <wsUrl> <outDir> [WxH]
// e.g.   node tools/m2shots.mjs http://127.0.0.1:4173/ ws://127.0.0.1:8530/ws shots/m2 1440x900
import { chromium } from 'playwright';
import fs from 'node:fs';

const [base = 'http://127.0.0.1:4173/', ws = 'ws://127.0.0.1:8530/ws', outDir = 'shots/m2', size = '1440x900'] = process.argv.slice(2);
const [w, h] = size.split('x').map(Number);
const mobile = w < 600;
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const q = `play&server=${encodeURIComponent(ws)}&time=14&weather=0&quality=low&nobanner`;
async function open(name) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  await page.goto(base + '?' + q, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__engine?.net?.state === 'online', null, { timeout: 300000, polling: 500 });
  return { name, page, errors };
}
const A = await open('A');
const B = await open('B');
// A stands on the Quad facing south; B stands 9 m south of A facing north (towards A)
await A.page.evaluate(() => window.__engine.teleport(140, 500, -Math.PI / 2));
await B.page.evaluate(() => window.__engine.teleport(140, 509, Math.PI / 2));
const waitSeen = (P) => P.page.waitForFunction(() => window.__engine.net.players.size >= 1, null, { timeout: 120000, polling: 500 });
await Promise.all([waitSeen(A), waitSeen(B)]);
const info = async (P) => P.page.evaluate(() => ({ self: window.__engine.net.selfId, name: window.__engine.net.name, state: window.__engine.net.state, count: window.__engine.net.count,
  others: [...window.__engine.net.players.values()].map((p) => ({ id: p.id, name: p.name, x: +p.x.toFixed(1), z: +p.z.toFixed(1), mode: p.mode })) }));
const log = [];
// 1. A walks towards B (sideways so both see movement), B waves
await A.page.keyboard.down('KeyD');
await B.page.evaluate(() => window.__engine.doEmote('wave'));
await A.page.waitForTimeout(4000);
await A.page.keyboard.up('KeyD');
await A.page.waitForTimeout(2000);
log.push({ step: 'A moved, B waved', A: await info(A), B: await info(B) });
await A.page.screenshot({ path: `${outDir}/two-clients-A-${size}.png`, timeout: 300000 });
await B.page.screenshot({ path: `${outDir}/two-clients-B-${size}.png`, timeout: 300000 });
// 2. B rides a bike past A, A says a preset phrase
await B.page.evaluate(() => { window.__engine.input.bikeQueued = true; });
await B.page.keyboard.down('KeyA');
await A.page.evaluate(() => window.__engine.doPhrase(0));
await B.page.waitForTimeout(4000);
await B.page.keyboard.up('KeyA');
await B.page.waitForTimeout(1500);
log.push({ step: 'B biked, A said a phrase', A: await info(A), B: await info(B) });
await A.page.screenshot({ path: `${outDir}/two-clients-A2-${size}.png`, timeout: 300000 });
await B.page.screenshot({ path: `${outDir}/two-clients-B2-${size}.png`, timeout: 300000 });
log.push({ errors: { A: A.errors, B: B.errors } });
fs.writeFileSync(`${outDir}/two-clients-${size}.json`, JSON.stringify(log, null, 1));
console.log(JSON.stringify(log, null, 1));
await browser.close();
