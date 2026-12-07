// Launch review (Neon H1): neither snapshot order, join order nor entity ids separate players from ambient players.
import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeSnapshot } from '../../shared/protocol.js';
import { createHub } from './hub.js';
import { testConfig, LOOK, FakeWS } from './testkit.js';

const O = 'http://127.0.0.1:5173';
const flush = () => new Promise((r) => setImmediate(r));

async function player(hub, x, z) {
  const ws = new FakeWS();
  const conn = hub.accept(ws, { ip: '198.51.100.' + (1 + (hub.sockets.size % 200)), origin: O });
  ws.emit('message', Buffer.from(JSON.stringify({ t: 'hello', v: 1, look: LOOK })), false);
  await flush();
  ws.emit('message', Buffer.from(JSON.stringify({ t: 's', p: [x, 0, z, 0, 0, 4], seq: 1 })), false);
  return { ws, conn };
}

test('snapshot order: real players and bots are interleaved at random every tick (mean rank test)', async () => {
  const hub = createHub(testConfig({ maxConnections: 100, maxPerIp: 100 }));
  const me = await player(hub, 0, 0);
  const reals = [];
  // the same spread of positions for both (grid cells are visited in spatial order, which only repeats positions)
  const spot = () => [Math.random() * 200 - 100, Math.random() * 200 - 100];
  for (let i = 0; i < 8; i++) { const [x, z] = spot(); reals.push((await player(hub, x, z)).conn.id); }
  for (let i = 0; i < 24; i++) { const [x, z] = spot(); hub.addAmbient({ look: LOOK, x, z }); }
  const isBot = (id) => hub.bots.has(id);
  let realRank = 0, realN = 0, botRank = 0, botN = 0, partitioned = 0, snaps = 0;
  for (let k = 0; k < 300; k++) {
    me.ws.sent.length = 0;
    hub.tickOnce();
    for (const d of me.ws.sent) {
      if (typeof d === 'string') continue;
      const s = decodeSnapshot(new Uint8Array(d).buffer);
      const ids = s.entries.map((e) => e.id);
      if (ids.length !== 32) continue;
      snaps++;
      ids.forEach((id, i) => { const r = i / (ids.length - 1); if (isBot(id)) { botRank += r; botN++; } else { realRank += r; realN++; } });
      const lastReal = Math.max(...ids.map((id, i) => (isBot(id) ? -1 : i)));
      const firstBot = ids.findIndex(isBot);
      if (lastReal < firstBot) partitioned++;
    }
  }
  assert.ok(snaps >= 250, `snapshots ${snaps}`);
  const mr = realRank / realN, mb = botRank / botN;
  // shuffled: both near 0.5 (standard error ~0.006 here); before the fix real players sat at ~0.11 and bots at ~0.63
  assert.ok(Math.abs(mr - 0.5) < 0.05 && Math.abs(mb - 0.5) < 0.05, `mean rank real ${mr.toFixed(3)} bot ${mb.toFixed(3)}`);
  assert.ok(partitioned / snaps < 0.02, `all players before all bots in ${partitioned}/${snaps} snapshots`);
  // join frames follow the same shuffled order: a newcomer's first joins are not all players then all bots
  let joinPart = 0;
  for (let trial = 0; trial < 30; trial++) {
    const p = await player(hub, 1, 1);
    p.ws.sent.length = 0;
    for (let k = 0; k < 10; k++) hub.tickOnce();
    const js = p.ws.json().filter((f) => f.t === 'join').map((f) => f.id).filter((id) => reals.includes(id) || isBot(id));
    const lastReal = Math.max(...js.map((id, i) => (isBot(id) ? -1 : i)));
    if (js.length >= 32 && lastReal < js.findIndex(isBot)) joinPart++;
    p.ws.close(1000); await flush();
  }
  assert.ok(joinPart <= 2, `join order partitioned in ${joinPart}/30 newcomers`);
  await hub.close();
});

test('entity ids carry no signal: random over the u16 space for players and bots, not in sequence', async () => {
  const hub = createHub(testConfig({ maxConnections: 300, maxPerIp: 300 }));
  const bots = [];
  for (let i = 0; i < 60; i++) bots.push(hub.addAmbient({ look: LOOK, x: i, z: 0 }).id);
  const players = [];
  for (let i = 0; i < 60; i++) players.push((await player(hub, i, 5)).conn.id);
  const all = [...bots, ...players];
  assert.equal(new Set(all).size, all.length, 'unique');
  for (const id of all) assert.ok(Number.isInteger(id) && id >= 1 && id <= 65535, String(id));
  const seq = (a) => a.slice(1).filter((id, i) => id === a[i] + 1).length;
  assert.ok(seq(bots) <= 2 && seq(players) <= 2, `consecutive: bots ${seq(bots)} players ${seq(players)}`);
  // players do not all sit above (or below) the bots that came first
  const maxBot = Math.max(...bots), minBot = Math.min(...bots);
  const above = players.filter((id) => id > maxBot).length, below = players.filter((id) => id < minBot).length;
  assert.ok(above < 20 && below < 20, `players above all bots ${above}, below ${below}`);
  // spread over the whole space (a contiguous low block would have max < 200)
  assert.ok(maxBot > 20000 && Math.max(...players) > 20000, `max bot ${maxBot}`);
  await hub.close();
});

test('a freed id is not drawn again for ID_QUARANTINE_MS', async () => {
  let T = 1_000_000;
  const hub = createHub(testConfig(), { now: () => T });
  const { ID_QUARANTINE_MS } = await import('./hub.js');
  const freed = new Set();
  for (let i = 0; i < 2000; i++) { const b = hub.addAmbient({ look: LOOK }); freed.add(b.id); hub.removeAmbient(b); }
  for (let i = 0; i < 2000; i++) { const b = hub.addAmbient({ look: LOOK }); assert.ok(!freed.has(b.id), `id ${b.id} reused within the quarantine`); hub.removeAmbient(b); }
  T += ID_QUARANTINE_MS + 1;
  hub.sweep();
  await hub.close();
});
