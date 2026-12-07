// Two scripted presence clients on a running server: invite, accept, then nothing for the length of the duel.
// Prints every snow_duel and mmo_ frame each side gets with the seconds since the duel's start: does the server end
// an untouched duel on time, for both, as a tie?   node tools/fix/duelprobe.mjs ws://127.0.0.1:8933/ws
import WebSocket from 'ws';
const url = process.argv[2] || 'ws://127.0.0.1:8933/ws';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let t0 = 0;
async function client(name, x) {
  const ws = new WebSocket(url);
  const msgs = [];
  ws.on('message', (d, bin) => { if (bin) return; try { const m = JSON.parse(String(d)); msgs.push(m); if (/^snow_duel|^mmo_(invite|sent|result)/.test(m.t)) { if (m.t === 'snow_duel' && m.ev === 'start' && !t0) t0 = Date.now(); console.log(name, '<-', t0 ? ((Date.now() - t0) / 1000).toFixed(1) + ' s' : '', JSON.stringify(m)); } } catch { /* ignore */ } });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const send = (o) => ws.send(JSON.stringify(o));
  send({ t: 'hello', v: 1, level: 3, look: { skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x7a2f3a, bottom: 0x2b394a, shoes: 0xebe8e0, hat: 'none' } });
  for (let i = 0; i < 50 && !msgs.some((m) => m.t === 'welcome'); i++) await sleep(100);
  const id = msgs.find((m) => m.t === 'welcome').id;
  let seq = 0;
  const tick = setInterval(() => { try { send({ t: 's', p: [x, 18.4, 507, 0, 0, 4], seq: ++seq }); } catch { /* closed */ } }, 100);
  await sleep(500);
  send({ t: 'mmo_hello', blocks: [], sync: 0 });
  send({ t: 'snow_opt', on: true, seq: 1 });
  await sleep(700);
  return { id, send, msgs, close() { clearInterval(tick); ws.close(); } };
}
const a = await client('A', 139), b = await client('B', 146);
await sleep(1500); // each learns of the other from the snapshots
a.send({ t: 'mmo_invite', kind: 'duel', to: b.id, req: 1 });
for (let i = 0; i < 50 && !b.msgs.some((m) => m.t === 'mmo_invite'); i++) await sleep(100);
const inv = b.msgs.find((m) => m.t === 'mmo_invite');
if (!inv) { console.log('B got no invite:', JSON.stringify(a.msgs.filter((m) => /^mmo_/.test(m.t)))); a.close(); b.close(); process.exit(1); }
b.send({ t: 'mmo_answer', inv: inv.inv, ok: true });
const wait = Number(process.argv[3] || 70);
await sleep(wait * 1000);
const ends = [a, b].map((c) => c.msgs.find((m) => m.t === 'snow_duel' && m.ev === 'end'));
console.log('ends:', JSON.stringify(ends));
a.close(); b.close();
process.exit(ends.every((e) => e && e.result === 'tie' && e.reason === 'time') ? 0 : 1);
