// Test helper (evidence and the finalist-report demo only; not part of the game): a scripted client that walks at a
// legal walking pace in straight lines to chosen hunt spots on a TEST server and picks them up. It reads the spot table
// from the server code (server/hunt/spots.js), which a real client never has. It is exactly the "scripted client at legal
// speed" that RESULT-HUNT.md says the server cannot tell from a person; hunt-report shows what such a walk looks like.
// usage: node tools/hunt-walker.mjs <wsUrl> <origin> <targets> [--bag TOKEN] [--email a@unr.edu] [--speed 4.4] [--out f.json]
//   targets: comma list of spot kinds with counts, e.g. "set:quad,leaf:3,pebble:2" (a set name alone = its 5 pieces)
// Sign-in needs AUTH_ENABLED=1, MAIL_MODE=dev and AUTH_DEV_ECHO=1 on the test server.
import WebSocket from 'ws';
import fs from 'node:fs';
import { PROTOCOL_VERSION, FLAG_GROUNDED } from '../shared/protocol.js';
import { buildSpots, DEFAULT_SEED } from '../server/hunt/spots.js';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const [url, origin, targetSpec] = args;
if (!url || !origin || !targetSpec) { console.error('usage: node tools/hunt-walker.mjs <wsUrl> <origin> <targets> [--bag T] [--email E] [--speed m/s] [--out f]'); process.exit(2); }
const SPEED = Number(opt('--speed', '4.4'));
const T = buildSpots({ seed: process.env.HUNT_SEED || DEFAULT_SEED });
const spots = T.spots || T.list || T;
const all = Array.isArray(spots) ? spots : [...spots.values()];
const want = [];
for (const part of targetSpec.split(',')) {
  // "set:quad" (all five), "set:quad:3", "leaf:3"
  const bits = part.split(':');
  const kind = bits[0] === 'set' ? `set:${bits[1]}` : bits[0];
  const n = Number(bits[0] === 'set' ? bits[2] || 5 : bits[1] || 1);
  // the n spots of that kind nearest the start (the Quad), so a demo walk stays short
  want.push(...all.filter((s) => s.kind === kind).sort((a, b) => Math.hypot(a.x - 140, a.z - 520) - Math.hypot(b.x - 140, b.z - 520)).slice(0, n));
}
// visit in nearest-next order
{ const left = want.splice(0); let at = { x: 140, z: 520 };
  while (left.length) { left.sort((a, b) => Math.hypot(a.x - at.x, a.z - at.z) - Math.hypot(b.x - at.x, b.z - at.z)); at = left.shift(); want.push(at); } }
console.log(JSON.stringify({ route: want.map((s) => s.id), metres: Math.round(want.reduce((m, s, i) => m + Math.hypot(s.x - (i ? want[i - 1].x : 140), s.z - (i ? want[i - 1].z : 520)), 0)) }));
const LOOK = { skin: 0xc68a5e, hair: 0x2a1d14, hairStyle: 'short', top: 0x3b5b7a, bottom: 0x2b394a, shoes: 0xebe8e0, hat: 'none' };
const ws = new WebSocket(url, { headers: { Origin: origin } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const inbox = []; const waiters = [];
ws.on('message', (d, bin) => { if (bin) return; let m; try { m = JSON.parse(String(d)); } catch { return; } inbox.push(m); for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.res(m); } });
const next = (pred, ms = 8000) => new Promise((res, rej) => { const hit = inbox.find(pred); if (hit) return res(hit); const w = { pred, res }; waiters.push(w); setTimeout(() => { const i = waiters.indexOf(w); if (i >= 0) { waiters.splice(i, 1); rej(new Error('timeout')); } }, ms); });
await new Promise((r) => ws.once('open', r));
const hello = { t: 'hello', v: PROTOCOL_VERSION, look: LOOK, level: 3 };
if (opt('--bag')) hello.bag = opt('--bag');
ws.send(JSON.stringify(hello));
const welcome = await next((m) => m.t === 'welcome');
const bagToken = welcome.bagToken || opt('--bag') || null;
let seq = 0; let pos = { x: 140, y: 18.5, z: 520 };
const state = () => ws.send(JSON.stringify({ t: 's', p: [pos.x, pos.y, pos.z, 0, SPEED, FLAG_GROUNDED], seq: ++seq }));
if (opt('--email')) {
  ws.send(JSON.stringify({ t: 'auth_start', email: opt('--email') }));
  const a = await next((m) => m.t === 'auth' && m.code);
  ws.send(JSON.stringify({ t: 'auth_code', email: opt('--email'), code: a.code }));
  await next((m) => m.t === 'auth' && m.state === 'signed_in');
  await next((m) => m.t === 'hunt').catch(() => null);
}
for (let i = 0; i < 20; i++) { state(); await sleep(100); }
// a new connection may start anywhere, so the server wants 20 m of real travel (straight-line) before it shows or
// gives finds: a 25 m warm-up walk east, then a short pause
for (let i = 0; i < Math.ceil(250 / SPEED); i++) { pos = { ...pos, x: pos.x + SPEED / 10 }; state(); await sleep(100); }
for (let i = 0; i < 20; i++) { state(); await sleep(100); }
const got = [];
for (const s of want) {
  // walk in a straight line at SPEED (10 states per second)
  for (;;) {
    const dx = s.x - pos.x, dz = s.z - pos.z, d = Math.hypot(dx, dz);
    if (d < 1.2) break;
    const step = Math.min(d, SPEED / 10);
    pos = { x: pos.x + dx / d * step, y: pos.y + (s.y - pos.y) * Math.min(1, step / d), z: pos.z + dz / d * step };
    state(); await sleep(100);
  }
  for (let i = 0; i < 5; i++) { state(); await sleep(100); }
  const f = [...inbox].reverse().find((m) => m.t === 'finds' && (m.add || []).some((a) => a.kind === s.kind && Math.hypot(a.x - s.x, a.z - s.z) < 0.5));
  const tok = f && f.add.find((a) => a.kind === s.kind && Math.hypot(a.x - s.x, a.z - s.z) < 0.5).k;
  if (!tok) { got.push({ id: s.id, ok: false, why: 'not sent' }); console.log(JSON.stringify(got.at(-1))); continue; }
  ws.send(JSON.stringify({ t: 'pick', k: tok }));
  const ans = await next((m) => (m.t === 'got' && m.k === tok) || (m.t === 'err' && m.code === 'pick' && m.k === tok), 5000).catch(() => null);
  got.push({ id: s.id, kind: s.kind, ok: ans?.t === 'got', why: ans?.why || null, points: ans?.points ?? null });
  console.log(JSON.stringify(got.at(-1)));
}
ws.send(JSON.stringify({ t: 'bag' }));
const bag = await next((m) => m.t === 'bag').catch(() => null);
const out = { bagToken, account: inbox.find((m) => m.t === 'auth' && m.account)?.account || null, got, bag: bag?.bag || null };
if (opt('--out')) fs.writeFileSync(opt('--out'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ bagToken, picked: got.filter((g) => g.ok).length, of: got.length, points: out.bag?.points }));
ws.close(); process.exit(0);
