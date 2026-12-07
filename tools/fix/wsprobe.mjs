// A scripted presence client that opts in to snow, stands at a drift and gathers: is the server's side of gather sound?
//   node tools/fix/wsprobe.mjs ws://127.0.0.1:8931/ws
import WebSocket from 'ws';
const url = process.argv[2] || 'ws://127.0.0.1:8931/ws';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ws = new WebSocket(url);
const msgs = [];
ws.on('message', (d, bin) => { if (!bin) { try { const m = JSON.parse(String(d)); msgs.push(m); if (/^snow_|^mmo_/.test(m.t)) console.log('<-', JSON.stringify(m).slice(0, 200)); } catch { /* ignore */ } } });
await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
const send = (o) => { console.log('->', JSON.stringify(o)); ws.send(JSON.stringify(o)); };
ws.send(JSON.stringify({ t: 'hello', v: 1, level: 3, look: { skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x7a2f3a, bottom: 0x2b394a, shoes: 0xebe8e0, hat: 'none' } }));
for (let i = 0; i < 50 && !msgs.some((m) => m.t === 'welcome'); i++) await sleep(100);
console.log('welcome id', msgs.find((m) => m.t === 'welcome')?.id);
let seq = 0;
const pos = [136 - 2.2, 18.4, 511.2];
const tick = setInterval(() => { try { ws.send(JSON.stringify({ t: 's', p: [...pos, 0, 0, 4], seq: ++seq })); } catch { /* closed */ } }, 100);
await sleep(600);
send({ t: 'snow_opt', on: true, seq: 1 });
await sleep(600);
send({ t: 'snow_gather', op: 'start', pid: 'quad-spawn-edge' });
await sleep(1500);
send({ t: 'snow_gather', op: 'done', pid: 'quad-spawn-edge' });
await sleep(1200);
clearInterval(tick); ws.close();
