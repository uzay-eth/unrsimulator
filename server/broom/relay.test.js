// What others see of a flyer's broom (docs/designs/broom-master.md section 5, "What others see"): the broom relay's
// "on" frame carries { w, lv } only when the Broom Master says the flyer's broom is not the plain starter. Without that
// module, and for plain brooms, every frame is byte for byte what it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, sleep } from '../core/testkit.js';
import { applyState, createMover, H_BUDGET_MAX } from '../core/movement.js';
import { MAX_SPEED } from '../../shared/protocol.js';
import { SPEED_BONUS_MAX_PCT, speedMul } from '../../shared/broom.js';
import { FLY } from '../../src/fly/physics.js';

async function until(fn, ms = 4000, label = 'condition') {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (fn()) return; await sleep(20); }
  assert.fail(`timeout waiting for ${label}`);
}

/** Two players standing side by side on the Quad who know each other; raw text of every broom frame each one gets. */
async function pair(t) {
  const srv = await startServer(t);
  const a = client(srv), b = client(srv);
  const raw = { a: [], b: [] };
  a.ws.on('message', (d, bin) => { if (!bin && String(d).includes('"t":"broom"')) raw.a.push(String(d)); });
  b.ws.on('message', (d, bin) => { if (!bin && String(d).includes('"t":"broom"')) raw.b.push(String(d)); });
  const [wa, wb] = await Promise.all([a.welcome, b.welcome]);
  a.send({ t: 's', p: [140, 19, 507, 1.5, 0, 4], seq: 1 });
  b.send({ t: 's', p: [145, 19, 507, 1.5, 0, 4], seq: 1 });
  await b.next((f) => f.t === 'join' && f.id === wa.id);
  await a.next((f) => f.t === 'join' && f.id === wb.id);
  return { srv, a, b, wa, wb, raw };
}

test('without the Broom Master, and for a plain broom, the frames are exactly the old ones', async (t) => {
  const { srv, a, b, wa, raw } = await pair(t);
  a.send({ t: 'broom', on: true });
  await b.next((f) => f.t === 'broom' && f.id === wa.id && f.on === true);
  a.send({ t: 'broom', on: false });
  await b.next((f) => f.t === 'broom' && f.id === wa.id && f.on === false);
  await until(() => raw.a.length >= 2, 2000, 'both echoes');
  const on = JSON.stringify({ t: 'broom', id: wa.id, on: true }), off = JSON.stringify({ t: 'broom', id: wa.id, on: false });
  assert.deepEqual(raw.b, [on, off]);
  assert.deepEqual(raw.a, [on, off]);

  // the module attached, but this flyer rides the plain starter (skinOf answers null): still the old bytes
  raw.a.length = 0; raw.b.length = 0;
  srv.hub.broom = { skinOf: () => null };
  await sleep(600); // the relay's toggle bucket
  a.send({ t: 'broom', on: true });
  await until(() => raw.b.length >= 1 && raw.a.length >= 1, 2000, 'plain mount');
  assert.deepEqual(raw.b, [on]);
  assert.deepEqual(raw.a, [on]);
  await a.close(); await b.close();
});

test('an upgraded broom: the viewer and the echo get w and lv; a late viewer too; a new look in the air is sent again', async (t) => {
  const { srv, a, b, wa, raw } = await pair(t);
  let skin = { w: 5, lv: 9 };
  srv.hub.broom = { skinOf: (flyer) => (flyer.id === wa.id ? skin : null) };
  a.send({ t: 'broom', on: true });
  await until(() => raw.b.length >= 1 && raw.a.length >= 1, 2000, 'mount');
  assert.deepEqual(JSON.parse(raw.b[0]), { t: 'broom', id: wa.id, on: true, w: 5, lv: 9 });
  assert.deepEqual(JSON.parse(raw.a[0]), { t: 'broom', id: wa.id, on: true, w: 5, lv: 9 });

  // a viewer who arrives later is told by the tick, with the look
  const c = client(srv);
  const rawC = [];
  c.ws.on('message', (d, bin) => { if (!bin && String(d).includes('"t":"broom"')) rawC.push(String(d)); });
  await c.welcome;
  c.send({ t: 's', p: [142, 19, 509, 1.5, 0, 4], seq: 1 });
  await until(() => rawC.length >= 1, 4000, 'late viewer');
  assert.deepEqual(JSON.parse(rawC[0]), { t: 'broom', id: wa.id, on: true, w: 5, lv: 9 });

  // the flyer's look changes in the air (its holder changed): the viewers that know it flying are told again
  skin = { w: 1, lv: 4 };
  const flyer = srv.hub.conns.get(wa.id);
  srv.hub.fly.reskin(flyer);
  await until(() => raw.b.length >= 2 && rawC.length >= 2, 2000, 'reskin');
  assert.deepEqual(JSON.parse(raw.b[1]), { t: 'broom', id: wa.id, on: true, w: 1, lv: 4 });
  assert.deepEqual(JSON.parse(rawC[1]), { t: 'broom', id: wa.id, on: true, w: 1, lv: 4 });
  // back to the plain starter: the old frame
  skin = null;
  srv.hub.fly.reskin(flyer);
  await until(() => raw.b.length >= 3, 2000, 'reskin to plain');
  assert.equal(raw.b[2], JSON.stringify({ t: 'broom', id: wa.id, on: true }));
  // someone who is not flying is not announced
  const n = raw.a.length;
  srv.hub.fly.reskin(srv.hub.conns.get([...srv.hub.conns.keys()].find((id) => id !== wa.id)));
  await sleep(150);
  assert.equal(raw.a.length, n);
  // a skinOf that throws never breaks the relay
  srv.hub.broom = { skinOf: () => { throw new Error('boom'); } };
  a.send({ t: 'broom', on: false });
  await until(() => raw.b.some((s) => s === JSON.stringify({ t: 'broom', id: wa.id, on: false })), 2000, 'dismount');
  await a.close(); await b.close(); await c.close();
});

test('a +9 broom at full dash for 60 s is never corrected by the server\'s mover, and the budget is unchanged', () => {
  // the one named line: SPEED_BONUS_MAX_PCT. Dash at +9 against the mover (10 Hz states, as the client sends them)
  const v = FLY.DASH_SPEED * speedMul(9);
  assert.equal(speedMul(9), 1 + SPEED_BONUS_MAX_PCT / 100);
  assert.ok(v <= FLY.MAX_H_SPEED && FLY.MAX_H_SPEED < MAX_SPEED);
  const mv = createMover();
  let t = 1_000_000, x = 0;
  applyState(mv, { x, y: 40, z: 0 }, t);
  let corrected = 0;
  for (let i = 0; i < 600; i++) {
    t += 100; x += v * 0.1;
    const r = applyState(mv, { x, y: 40, z: 0 }, t);
    if (r.corrected) corrected++;
  }
  assert.equal(corrected, 0);
  // and the flight model's hard cap itself passes too (the fastest any broom can go, in a steep dive)
  const mv2 = createMover();
  t = 2_000_000; x = 0; applyState(mv2, { x, y: 40, z: 0 }, t);
  for (let i = 0; i < 600; i++) { t += 100; x += FLY.MAX_H_SPEED * 0.1; assert.equal(applyState(mv2, { x, y: 40, z: 0 }, t).corrected, false); }
  // while anything over the server's budget is held back, whatever broom the client claims: over 60 s the accepted
  // position never gets further than the budget allows (MAX_SPEED on average plus the one-second allowance)
  const mv3 = createMover();
  t = 3_000_000; x = 0; applyState(mv3, { x, y: 40, z: 0 }, t);
  let over = 0, got = 0;
  for (let i = 0; i < 600; i++) {
    t += 100; x += (MAX_SPEED * 1.05) * 0.1;
    const r = applyState(mv3, { x, y: 40, z: 0 }, t);
    if (r.corrected) over++;
    got = r.x;
  }
  assert.ok(over > 300, `only ${over} corrections at 5% over the budget`);
  assert.ok(got <= MAX_SPEED * 60 + H_BUDGET_MAX + 1e-6, `accepted ${got} m in 60 s`);
  assert.ok(got < x - 30, 'the claimed position ran ahead of the accepted one');
});
