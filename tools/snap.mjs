// Headless screenshot with software WebGL (Rise has no GPU).
// usage: node tools/snap.mjs <url> <out.png> [WIDTHxHEIGHT] [waitMs] [--eval "js returning a promise/value"]
// If the page sets window.__shotReady = true, the tool waits for that (up to waitMs) instead of a fixed sleep.
// Prints page errors, failed requests and window.__stats (if the page exposes it) as JSON.
import { chromium } from 'playwright';
const [url, out, size = '1440x900', waitArg = '20000'] = process.argv.slice(2);
const evalIdx = process.argv.indexOf('--eval');
const evalJs = evalIdx > 0 ? process.argv[evalIdx + 1] : null;
if (!url || !out) { console.error('usage: node tools/snap.mjs <url> <out.png> [WxH] [waitMs] [--eval js]'); process.exit(2); }
const [w, h] = size.split('x').map(Number);
const mobile = w < 600;
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 300)));
p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text().slice(0, 300)); });
const bad = []; p.on('response', r => { if (r.status() >= 400) bad.push(r.status() + ' ' + r.url()); });
const t0 = Date.now();
await p.goto(url, { waitUntil: 'load' });
const wait = Number(waitArg);
try { await p.waitForFunction(() => window.__shotReady === true, null, { timeout: wait, polling: 250 }); } catch { /* fall through after timeout */ }
let evalOut = null;
if (evalJs) { evalOut = await p.evaluate(evalJs); await p.evaluate(() => window.__engine?.renderOnce?.()); await p.waitForTimeout(500); }
await p.screenshot({ path: out, timeout: 180000 });
const stats = await p.evaluate(() => window.__stats || null).catch(() => null);
console.log(JSON.stringify({ out, ms: Date.now() - t0, ready: await p.evaluate(() => !!window.__shotReady), stats, eval: evalOut, errors: errs.slice(0, 20), badRequests: bad.slice(0, 20) }, null, 1));
await b.close();
