// Milestone 2 evidence: the chat panel with all three tabs (switches ON, test data, dev mail sender with AUTH_DEV_ECHO=1).
// usage: node tools/m2chat.mjs <baseUrl> <wsUrlOfChatEnabledServer> <outDir>
// Start a test server first, e.g.:
//   HOST=127.0.0.1 PORT=8534 CHAT_ENABLED=1 PM_ENABLED=1 AUTH_DEV_ECHO=1 DATA_DIR=/tmp/unr-chat-test node server/index.js
import { chromium } from 'playwright';
import fs from 'node:fs';

const [base = 'http://127.0.0.1:4173/', ws = 'ws://127.0.0.1:8534/ws', outDir = 'shots/m2'] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
async function mk(name, w, h, look) {
  const mobile = w < 600;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
  await p.goto(`${base}?play&quality=low&time=14&weather=0&nobanner&look=${look}&server=${encodeURIComponent(ws)}`, { waitUntil: 'load' });
  await p.waitForFunction(() => window.__engine?.net?.state === 'online' && document.querySelector('.chat-panel, .chat-bar'), null, { timeout: 300000, polling: 500 });
  await p.evaluate(() => { window.__codes = []; window.__pids = {}; const n = window.__engine.net;
    n.on('auth', (m) => { if (m.code) window.__codes.push(m.code); });
    n.on('chat', (m) => { if (m.from?.pid) window.__pids[m.from.name] = m.from.pid; }); });
  return { name, p, errs, mobile, w, h };
}
async function signIn(c, email) {
  const { p } = c;
  if (c.mobile) await p.click('.chat-bar');
  await p.click('.chat-guest .btn'); await p.fill('.si-input', email); await p.click('.si-row .btn-primary');
  await p.waitForFunction(() => window.__codes.length > 0, null, { timeout: 30000 });
  const code = await p.evaluate(() => window.__codes[window.__codes.length - 1]);
  await p.waitForTimeout(300); await p.fill('.si-input', code);
  await p.waitForFunction(() => !!document.querySelector('.chat-form:not([hidden])'), null, { timeout: 30000 });
}
const say = (c, ch, text) => c.p.evaluate(([ch, text]) => window.__engine.net.chat.send(ch, text), [ch, text]);
const A = await mk('desktop', 1440, 900, 'adventurer:sage:0:5');
const B = await mk('phone', 390, 844, 'student');
await A.p.evaluate(() => window.__engine.teleport(140, 500, -Math.PI / 2));
await B.p.evaluate(() => window.__engine.teleport(146, 512, Math.PI / 2));
await signIn(A, 'test.student.one@unr.edu');
await signIn(B, 'test.student.two@nevada.unr.edu');
await say(B, 'campus', 'Anyone at the Quad? Meet by the John Mackay statue');
await A.p.waitForTimeout(1200);
await say(A, 'campus', 'On my way, heading north past Morrill Hall');
await say(A, 'near', 'I can see you, waving now');
await A.p.evaluate(() => window.__engine.doEmote('wave'));
await B.p.waitForTimeout(1500);
await say(B, 'near', 'Hi! <b>this stays plain text</b> https://example.com');
await A.p.waitForTimeout(1500);
// private message from A to B (B's account id was learned from B's campus line)
const pm = await A.p.evaluate(() => { const me = window.__engine.net.name; const pid = Object.entries(window.__pids).find(([n]) => n !== me)?.[1]; if (!pid) return false; window.__engine.net.chat.pm(pid, 'Study group at the Knowledge Center at 7?'); return true; });
await B.p.waitForTimeout(1500);
const pm2 = await B.p.evaluate(() => { const me = window.__engine.net.name; const pid = Object.entries(window.__pids).find(([n]) => n !== me)?.[1]; if (!pid) return false; window.__engine.net.chat.pm(pid, 'Sounds good, see you there'); return true; });
await A.p.waitForTimeout(1500);
const out = [];
for (const c of [A, B]) {
  for (const tab of ['Campus', 'Nearby', 'Messages']) {
    await c.p.click(`.chat-tab:has-text("${tab}")`);
    await c.p.waitForTimeout(700);
    if (tab === 'Messages') { const t = await c.p.$('.chat-log .chat-thread, .chat-log .pm-row, .chat-log button'); if (t) { await t.click().catch(() => {}); await c.p.waitForTimeout(600); } }
    const file = `${outDir}/chat-${tab.toLowerCase()}-${c.w}x${c.h}.png`;
    await c.p.screenshot({ path: file, timeout: 300000 });
    out.push(file);
  }
}
// the injected HTML must not have produced an element
const injected = await A.p.evaluate(() => [...document.querySelectorAll('.chat-log b')].length);
console.log(JSON.stringify({ shots: out, pmSent: [pm, pm2], injectedBoldElements: injected, errors: { A: A.errs, B: B.errs } }, null, 1));
await browser.close();
