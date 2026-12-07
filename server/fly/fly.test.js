// Server, protocol, old-client compatibility, hunt integrity, and snowball-blocking tests for broom flight (lane T7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket, { WebSocketServer } from 'ws';
import { BROOM_TYPE, validBroom, decodeSnapshot } from '../../shared/protocol.js';
import { startServer, client, LOOK, sleep } from '../core/testkit.js';
import { huntServer, player, spots, walkTo, lastPick } from '../hunt/testkit.js';
import { campus } from '../ambient/sim/index.js';
import { createLink } from '../../src/net/link.js';
import { createBroomSync } from '../../src/fly/sync.js';
import { attachSnow } from '../snow/index.js';

async function until(fn, ms = 4000, label = 'condition') {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (fn()) return;
    await sleep(20);
  }
  assert.fail(`timeout waiting for ${label}`);
}

test('validBroom: strict schema validation and server violation on malformed payloads', async (t) => {
  assert.deepEqual(validBroom({ t: 'broom', on: true }), { on: true });
  assert.deepEqual(validBroom({ t: 'broom', on: false }), { on: false });
  for (const bad of [
    null, {}, { t: 'broom' }, { t: 'broom', on: 1 }, { t: 'broom', on: 'true' },
    { t: 'other', on: true }, [], { t: 'broom', on: true, extra: 1 }, { t: 'broom', on: false, id: 123 },
  ]) {
    assert.equal(validBroom(bad), null, JSON.stringify(bad));
  }

  const srv = await startServer(t);
  const a = client(srv);
  await a.welcome;
  a.send({ t: 'broom', on: 'yes' });
  const err = await a.type('err');
  assert.equal(err.code, 'invalid');
  assert.equal(err.m, BROOM_TYPE);
  a.send({ t: 'broom', on: true, extra: 'nope' });
  const err2 = await a.type('err');
  assert.equal(err2.code, 'invalid');
  assert.equal(err2.m, BROOM_TYPE);
  await a.close();
});

test('broom relay: nearby player sees mount, height, dismount; late viewer syncs; distant viewer (>NEAR_RADIUS) sees nothing and range exit clears', async (t) => {
  const srv = await startServer(t);
  const a = client(srv);
  const b = client(srv);
  const far = client(srv);
  const [wa, wb, wfar] = await Promise.all([a.welcome, b.welcome, far.welcome]);

  // A and B stand near The Quad; `far` stands 260 m away (beyond NEAR_RADIUS=150 m) and waits past FAR_EVERY so c.known includes A!
  a.send({ t: 's', p: [140, 19, 507, 1.5, 0, 4], seq: 1 });
  b.send({ t: 's', p: [145, 19, 507, 1.5, 0, 4], seq: 1 });
  far.send({ t: 's', p: [400, 19, 507, 1.5, 0, 4], seq: 1 });
  await b.next((f) => f.t === 'join' && f.id === wa.id);
  await far.next((f) => f.t === 'join' && f.id === wa.id, 3000);
  // Wait for at least one far-snapshot cycle so far.known explicitly contains A
  await until(() => srv.hub.conns.get(wfar.id)?.known?.has(wa.id), 3000, 'far viewer knows A via far snapshot');

  // Neither walking client received any unsolicited broom message
  assert.equal(a.frames.some((f) => f.t === 'broom'), false);
  assert.equal(b.frames.some((f) => f.t === 'broom'), false);

  // A mounts broom -> A receives authoritative self echo, B receives on:true, far (>150 m) receives NOTHING
  a.send({ t: 'broom', on: true });
  const selfEcho = await a.next((f) => f.t === 'broom' && f.id === wa.id && f.on === true, 2000);
  assert.equal(selfEcho.on, true);
  const mounted = await b.next((f) => f.t === 'broom' && f.id === wa.id && f.on === true);
  assert.equal(mounted.on, true);
  await sleep(300);
  assert.equal(far.frames.some((f) => f.t === 'broom'), false, 'distant viewer (>150 m, even with known(A)) gets zero broom frames');

  // Climb smoothly (within MAX_VSPEED = 30 m/s) up to y = 65 m
  let seq = 1;
  for (let y = 25; y <= 65; y += 10) {
    await sleep(380);
    a.send({ t: 's', p: [140, y, 507, 1.5, 11.2, 0], seq: ++seq });
  }
  await until(() => {
    for (let i = b.frames.length - 1; i >= 0; i--) {
      const f = b.frames[i];
      if (!f.bin) continue;
      const snap = decodeSnapshot(f.data);
      const entry = snap?.entries.find((e) => e.id === wa.id);
      if (entry && entry.y >= 64.5) return true;
    }
    return false;
  }, 4000, 'B receives snapshot of A at y >= 64.5 m');

  // Late viewer joins within NEAR_RADIUS while A is mid-flight -> receives broom on:true automatically
  const late = client(srv);
  const wlate = await late.welcome;
  late.send({ t: 's', p: [142, 19, 510, 0, 0, 4], seq: 1 });
  const lateBroom = await late.next((f) => f.t === 'broom' && f.id === wa.id && f.on === true, 3000);
  assert.equal(lateBroom.on, true);

  // Late viewer teleports outside NEAR_RADIUS (>150 m) -> server clears visual with broom on:false
  late.send({ t: 'tp', to: [400, 507] });
  await sleep(100);
  late.send({ t: 's', p: [400, 19, 507, 0, 0, 4], seq: 2 });
  const rangeClear = await late.next((f) => f.t === 'broom' && f.id === wa.id && f.on === false, 3000);
  assert.equal(rangeClear.on, false, 'leaving NEAR_RADIUS clears broom state');

  // A dismounts -> B receives broom on:false, far still received zero broom frames
  a.send({ t: 'broom', on: false });
  const dismountB = await b.next((f) => f.t === 'broom' && f.id === wa.id && f.on === false, 3000);
  assert.equal(dismountB.on, false);
  await sleep(200);
  assert.equal(far.frames.some((f) => f.t === 'broom'), false, 'far viewer never received any broom frame');

  assert.equal(srv.hub.fly.isFlying(wa.id), false);
  void wb; void wlate;
  await Promise.all([a.close(), b.close(), far.close(), late.close()]);
});

test('old client compatibility: unmodified createLink ignores broom frames and smoothly sees flying player at height', async (t) => {
  const srv = await startServer(t);
  const flyer = client(srv);
  const wf = await flyer.welcome;

  // An "old" client using stock createLink with NO broom listener attached
  const oldClient = createLink({ url: srv.url, getLook: () => LOOK, WS: WebSocket });
  t.after(() => oldClient.close());
  const errs = [];
  oldClient.on('err', (e) => errs.push(e));
  oldClient.connect();
  await until(() => oldClient.state === 'online', 3000, 'old client online');

  oldClient.sendState({ x: 140, y: 19, z: 507, heading: 0, speed: 0, mode: 'walk', grounded: true });
  flyer.send({ t: 's', p: [144, 19, 507, 1.0, 0, 4], seq: 1 });
  await until(() => oldClient.players.get(wf.id)?.hasPos, 3000, 'old client sees flyer');

  // Flyer mounts broom and rises to y = 45 m
  flyer.send({ t: 'broom', on: true });
  await sleep(150);
  flyer.send({ t: 's', p: [144, 34, 507, 1.0, 11.2, 0], seq: 2 });
  await sleep(550);
  flyer.send({ t: 's', p: [144, 45, 507, 1.0, 11.2, 0], seq: 3 });

  await until(() => {
    const p = oldClient.players.get(wf.id);
    const last = p?.buf?.at(-1);
    return last && last.y >= 44.5;
  }, 3000, 'old client buffer receives flying height');

  const seen = oldClient.players.get(wf.id);
  const last = seen.buf.at(-1);
  assert.equal(errs.length, 0, 'old client saw zero errors');
  assert.equal(oldClient.state, 'online', 'old client stayed online');
  assert.equal(last.st & 3, 0, 'old client decodes valid walk mode');
  assert.equal(last.st & 4, 0, 'old client sees airborne (not grounded)');
  assert.ok(last.y >= 44.5, `old client sees right height (${last.y} m)`);

  await flyer.close();
});

for (const seasonOn of [false, true]) {
  test(`hunt protection [${seasonOn ? 'season active' : 'no season'}]: zero pickups in air, flight withdrawn & never mistaken for a walk`, async (t) => {
    const nowMs = Date.now();
    const season = seasonOn
      ? { id: 'broom-test-s1', start: nowMs - 60_000, end: nowMs + 3600_000, rule: 'points', text: 'test' }
      : null;
    const srv = await huntServer(t, { season });
    const c = await player(srv);
    const C = campus();

    // Pick a real hunt spot on campus with a clear 25 m straight ground approach
    let sp = null;
    let approachDir = null;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.707, 0.707], [-0.707, 0.707], [0.707, -0.707], [-0.707, -0.707]];
    for (const s of spots().spots) {
      if (s.tier !== 'common') continue;
      for (const [dx, dz] of dirs) {
        const sx = s.x + dx * 25;
        const sz = s.z + dz * 25;
        if (!C.inside(sx, sz) && C.segmentClear(sx, sz, s.x, s.z, 0.6)) {
          sp = s;
          approachDir = [dx, dz];
          break;
        }
      }
      if (sp) break;
    }
    assert.ok(sp && approachDir, 'found a common hunt spot with clear approach');

    // Walk honestly 25 m along clear ground to the spot so finds become visible
    await walkTo(c, sp, { from: 25, dir: approachDir });
    const nearFind = c.findAt(sp);
    assert.ok(nearFind, 'spot is currently visible to client after honest ground walk');

    // Mount broom! Finds must be withdrawn immediately and picking while flying must be refused
    c.send({ t: 'broom', on: true });
    await until(() => c.finds().size === 0, 2000, 'finds withdrawn immediately on broom mount');

    // Even if a hacked client replays the old token right over the spot while on broom -> refused
    c.send({ t: 's', p: [nearFind.x, nearFind.y + 0.5, nearFind.z, 0, 5, 0], seq: ++c.seq });
    await sleep(100);
    c.send({ t: 'pick', k: nearFind.k });
    const pickRefusal = await c.next((f) => f.t === 'err' && f.code === 'pick', 2000);
    assert.ok(pickRefusal.why === 'gone' || pickRefusal.why === 'air', `refused while flying (${pickRefusal.why})`);

    // Fly 45 m at high altitude across campus: must NEVER clear travel rule or receive finds while flying
    const [dx, dz] = approachDir;
    for (let i = 1; i <= 5; i++) {
      await sleep(250);
      c.send({ t: 's', p: [sp.x + dx * (i * 5), sp.y + 18, sp.z + dz * (i * 5), 0, 11.2, 0], seq: ++c.seq });
    }
    await sleep(150);
    assert.equal(c.finds().size, 0, 'still zero finds while flying 25+ m');

    // Descend back to the clear ground 25 m away, land, and dismount broom -> still zero finds (travel reset!)
    const landX = sp.x + dx * 25;
    const landZ = sp.z + dz * 25;
    const gLand = C.heightAt(landX, landZ);
    await sleep(300);
    c.send({ t: 's', p: [landX, gLand + 8, landZ, 0, 6, 0], seq: ++c.seq });
    await sleep(300);
    c.send({ t: 's', p: [landX, gLand, landZ, 0, 0, 4], seq: ++c.seq });
    await sleep(100);
    c.send({ t: 'broom', on: false });
    await sleep(200);
    assert.equal(c.finds().size, 0, 'zero finds right after broom dismount (travel rule reset)');

    // Check internal hunt PathLog: must record airJumps >= 2 and airMs > 0 (never looks like a walked path!)
    const conn = srv.hub.conns.get(c.w.id);
    const plog = conn.meta.hunt.path;
    assert.ok(plog.airJumps >= 2, `airJumps recorded on mount+dismount (${plog.airJumps})`);
    assert.ok(plog.airMs > 500, `flight airMs recorded (${plog.airMs})`);
    assert.ok(plog.maxAboveM > 10, `flight altitude recorded (${plog.maxAboveM})`);

    // Now walk honestly 25 m on clear ground back to the spot and pick it up -> report MUST flag AIRBORNE
    const nSteps = 16;
    for (let i = 1; i <= nSteps; i++) {
      const f = 1 - i / nSteps;
      const wx = sp.x + dx * 25 * f;
      const wz = sp.z + dz * 25 * f;
      c.state(wx, i === nSteps ? sp.y : C.heightAt(wx, wz), wz);
      await sleep(110);
    }
    const afterWalk = await c.findWait(sp, 3000);
    assert.ok(afterWalk, 'spot reappears only after honest 25 m ground walk');
    c.send({ t: 'pick', k: afterWalk.k });
    const got = await c.type('got', 3000);
    assert.equal(got.k, afterWalk.k);

    const lp = lastPick(srv);
    assert.ok(lp && lp.report.flags.airborne >= 1, `finalist report flags AIRBORNE after broom flight (flags: ${JSON.stringify(lp?.report?.flags)})`);

    await c.close();
  });
}

test('snowballs are not thrown from a broom on the server', async (t) => {
  const srv = await startServer(t);
  const snow = attachSnow(srv.hub, { SNOW_ENABLED: '1' }, { force: true });
  t.after(() => snow?.close?.());

  const a = client(srv);
  const b = client(srv);
  const [wa] = await Promise.all([a.welcome, b.welcome]);

  a.send({ t: 's', p: [140, 19, 507, 0, 0, 4], seq: 1 });
  b.send({ t: 's', p: [146, 19, 507, 0, 0, 4], seq: 1 });
  await b.next((f) => f.t === 'join' && f.id === wa.id);

  // Opt A into snowballs
  a.send({ t: 'snow_opt', on: true, seq: 1 });
  await a.next((f) => f.t === 'snow_opt' && f.on === true);

  // Mount broom and attempt a snowball throw -> server drops it
  a.send({ t: 'broom', on: true });
  await b.next((f) => f.t === 'broom' && f.id === wa.id && f.on === true);

  const droppedBefore = snow.stats.throwsDropped;
  a.send({ t: 'snow_throw', s: 1, o: [140, 20.3, 507], v: [12, 4, 0] });
  await sleep(150);
  assert.equal(snow.stats.throwsDropped, droppedBefore + 1, 'snowball throw dropped while on broom');
  assert.equal(b.frames.some((f) => f.t === 'snow_throw'), false, 'no snowball relayed while on broom');

  await Promise.all([a.close(), b.close()]);
});

test('rate-limit recovery & BROOM_ENABLED=0 disabled reply keep client and server in sync', async (t) => {
  // 1. Rapid 6 alternating toggles hit burst=5 -> server replies rate:broom, then retry after refill converges!
  const srv = await startServer(t);
  const a = client(srv);
  const wa = await a.welcome;
  a.send({ t: 's', p: [140, 19, 507, 0, 0, 4], seq: 1 });
  await sleep(60);

  for (let i = 0; i < 6; i++) {
    a.send({ t: 'broom', on: i % 2 === 0 });
    await sleep(30);
  }
  const rateErr = await a.next((f) => f.t === 'err' && f.code === 'rate' && f.m === BROOM_TYPE, 2000);
  assert.equal(rateErr.m, BROOM_TYPE);
  // Server currently still holds true (5th toggle was on:true; 6th on:false was dropped)
  assert.equal(srv.hub.conns.get(wa.id).meta.broom, true);

  // Retry after 600 ms refill -> server accepts on:false and echoes authoritative ack
  await sleep(620);
  a.frames.length = 0;
  a.send({ t: 'broom', on: false });
  const ack = await a.next((f) => f.t === 'broom' && f.id === wa.id && f.on === false, 2000);
  assert.equal(ack.on, false);
  assert.equal(srv.hub.conns.get(wa.id).meta.broom, false);
  await a.close();

  // 2. Server with BROOM_ENABLED=0 rejects mount with err { code:'disabled', m:'broom' }
  const srvOff = await startServer(t, { env: { BROOM_ENABLED: '0' } });
  const cOff = client(srvOff);
  await cOff.welcome;
  cOff.send({ t: 'broom', on: true });
  const disErr = await cOff.next((f) => f.t === 'err' && f.code === 'disabled' && f.m === BROOM_TYPE, 2000);
  assert.equal(disErr.code, 'disabled');
  assert.equal(disErr.m, BROOM_TYPE);
  await cOff.close();
});

test('high-altitude ceiling dismount: capped 24 m/s fall produces zero server position corrections', async (t) => {
  const srv = await startServer(t);
  const a = client(srv);
  await a.welcome;
  const g0 = 19;
  a.send({ t: 's', p: [140, g0, 507, 0, 0, 4], seq: 1 });
  await sleep(100);

  // Mount and climb smoothly up to 148 m AGL (y = 167) at 24 m/s (<= MAX_VSPEED = 30 m/s)
  a.send({ t: 'broom', on: true });
  let seq = 1;
  let y = g0;
  while (y < g0 + 148) {
    await sleep(105);
    y = Math.min(g0 + 148, y + 2.4);
    a.send({ t: 's', p: [140, y, 507, 0, 8, 0], seq: ++seq });
  }
  assert.equal(a.frames.filter((f) => f.t === 'you').length, 0, 'zero corrections during climb');

  // Dismount at 148 m AGL and fall at capped 24 m/s (2.4 m per 100 ms tick) all the way to ground
  a.send({ t: 'broom', on: false });
  while (y > g0) {
    await sleep(105);
    y = Math.max(g0, y - 2.4);
    a.send({ t: 's', p: [140, y, 507, 0, 0, y === g0 ? 4 : 0], seq: ++seq });
  }
  await sleep(150);
  const corrections = a.frames.filter((f) => f.t === 'you');
  assert.equal(corrections.length, 0, `expected zero server corrections on 148 m dismount fall, got ${corrections.length}`);
  await a.close();
});

test('hunt integrity edge cases: rooftop dismount (no false rise foul), client-order dismount (0 walked dist/netMax), pre-first-state mount (preserves air jump)', async (t) => {
  const nowMs = Date.now();
  const srv = await huntServer(t, { season: { id: 'edge-s1', start: nowMs - 60_000, end: nowMs + 3600_000, rule: 'points', text: 'test' } });
  const C = campus();

  // --- Edge A: mounting BEFORE first state (and reconnect order) preserves both spawn AND air jump ---
  const cPre = await player(srv);
  cPre.send({ t: 'broom', on: true });
  await sleep(50);
  const gQuad = C.heightAt(140, 507);
  cPre.send({ t: 's', p: [140, gQuad + 12, 507, 0, 8, 0], seq: ++cPre.seq });
  await sleep(120);
  const preConn = srv.hub.conns.get(cPre.w.id);
  assert.ok(preConn.meta.hunt.path.spawns >= 1, 'spawn marker preserved');
  assert.ok(preConn.meta.hunt.path.airJumps >= 1, 'air marker preserved when broom sent before first state');
  assert.equal(preConn.meta.hunt.path.fouls.rise, 0, 'no false rise foul on pre-state mount');
  await cPre.close();

  // --- Edge B: client-order dismount (broom:false sent BEFORE final low-altitude flight state) credits 0 walked distance & 0 netMax ---
  const cTail = await player(srv);
  const gx0 = 140, gz0 = 507;
  const gy0 = C.heightAt(gx0, gz0);
  cTail.send({ t: 's', p: [gx0, gy0, gz0, 0, 0, 4], seq: ++cTail.seq });
  await sleep(100);
  cTail.send({ t: 'broom', on: true });
  await sleep(100);
  // Low hover (< 2.5 m) then send broom:false BEFORE sending the final 1.6 m flight-tail state
  const gx1 = gx0 + 1.4, gz1 = gz0;
  cTail.send({ t: 's', p: [gx1, C.heightAt(gx1, gz1) + 1.2, gz1, 0, 11, 0], seq: ++cTail.seq });
  await sleep(110);
  const tailConn = srv.hub.conns.get(cTail.w.id);
  const distBefore = tailConn.meta.hunt.path.dist;
  cTail.send({ t: 'broom', on: false });
  await sleep(110);
  // Final flight-tail displacement arrives right after broom:false (normal client ordering)
  const gx2 = gx1 + 1.5, gz2 = gz1;
  cTail.send({ t: 's', p: [gx2, C.heightAt(gx2, gz2), gz2, 0, 4, 4], seq: ++cTail.seq });
  await sleep(120);
  assert.equal(tailConn.meta.hunt.path.dist, distBefore, 'final flight-tail state after broom:false adds 0 m walked distance');
  assert.equal(tailConn.meta.hunt.netMax, 0, 'final flight-tail state after broom:false adds 0 m to netMax');
  await cTail.close();

  // --- Edge C: legal rooftop dismount on Mackay Science (31.83) and Student Union (48.60) triggers 0 false rise fouls ---
  const fs = await import('node:fs');
  const world = JSON.parse(fs.readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));
  const roofNames = ['Mackay Science', 'Joe Crowley Student Union'];
  for (const rName of roofNames) {
    const b = world.buildings.find((x) => x.name === rName);
    assert.ok(b, `found ${rName}`);
    let cx = 0, cz = 0;
    for (const [px, pz] of b.fp) { cx += px; cz += pz; }
    cx /= b.fp.length; cz /= b.fp.length;
    const roofY = b.eave ?? b.top;

    const cRoof = await player(srv);
    // Start outside on ground, mount broom, fly up and land on roof
    const startX = cx + 32, startZ = cz + 32;
    cRoof.send({ t: 's', p: [startX, C.heightAt(startX, startZ), startZ, 0, 0, 4], seq: ++cRoof.seq });
    await sleep(100);
    cRoof.send({ t: 'broom', on: true });
    await sleep(100);
    // Fly in legal steps up to roof height and over centroid
    for (let k = 1; k <= 20; k++) {
      const f = k / 20;
      const x = startX + (cx - startX) * f;
      const z = startZ + (cz - startZ) * f;
      const y = k < 10 ? C.heightAt(startX, startZ) + (roofY + 4 - C.heightAt(startX, startZ)) * (k / 10) : roofY + (1 - (k - 10) / 10) * 4;
      cRoof.send({ t: 's', p: [x, y, z, 0, 10, 0], seq: ++cRoof.seq });
      await sleep(150);
    }
    // Land on roof and dismount
    cRoof.send({ t: 's', p: [cx, roofY, cz, 0, 0, 4], seq: ++cRoof.seq });
    await sleep(120);
    cRoof.send({ t: 'broom', on: false });
    await sleep(120);
    // Stand and take two gentle steps on the flat roof
    cRoof.send({ t: 's', p: [cx, roofY, cz, 0, 0, 4], seq: ++cRoof.seq });
    await sleep(120);
    cRoof.send({ t: 's', p: [cx + 0.3, roofY, cz, 0, 2, 4], seq: ++cRoof.seq });
    await sleep(120);
    cRoof.send({ t: 's', p: [cx + 0.6, roofY, cz, 0, 2, 4], seq: ++cRoof.seq });
    await sleep(120);
    const roofConn = srv.hub.conns.get(cRoof.w.id);
    assert.equal(roofConn.meta.hunt.path.fouls.rise, 0, `${rName} rooftop dismount must produce 0 rise fouls`);
    assert.equal(roofConn.meta.hunt.path.checks.rise, 0, `${rName} rooftop dismount must produce 0 rise flags`);
    await cRoof.close();
  }
});

test('issue #111a: pre-broom server {code:invalid, m:unknown} triggers fallback after 1 frame without disconnecting or tripping on unrelated errors', async (t) => {
  // Emulate origin/main (9a092c2) server/core/hub.js:529 for unknown message types
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0, path: '/ws' });
  t.after(() => new Promise((r) => { for (const c of wss.clients) c.terminate(); wss.close(r); }));
  await new Promise((r) => wss.once('listening', r));
  const { port } = wss.address();

  let receivedBroom = 0;
  let violations = 0;
  let closeCode = null;
  let serverSocket = null;
  wss.on('connection', (ws) => {
    serverSocket = ws;
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw));
      if (m.t === 'hello') {
        ws.send(JSON.stringify({ t: 'welcome', id: 101, name: 'Test Flyer', resume: 'tok', features: { chat: false, pm: false, stream: false, auth: false }, tick: 10, serverTime: Date.now(), count: 1 }));
        return;
      }
      if (m.t === BROOM_TYPE) {
        receivedBroom++;
        violations++;
        ws.send(JSON.stringify({ t: 'err', code: 'invalid', m: 'unknown' }));
        if (violations >= 10) ws.close(1008, 'violations');
      }
    });
    ws.on('close', (code) => { closeCode = code; });
  });

  const link = createLink({ url: `ws://127.0.0.1:${port}/ws`, getLook: () => LOOK, WS: WebSocket });
  t.after(() => link.close());
  let flying = false;
  let fakeNow = 10_000;
  const sync = createBroomSync({
    send: (on) => link.state === 'online' && link.send({ t: BROOM_TYPE, on: !!on }),
    isOnline: () => link.state === 'online',
    getSelfId: () => link.selfId,
    getLocalFlying: () => flying,
    onForceDismount: () => { flying = false; },
    now: () => fakeNow,
  });
  t.after(() => sync.dispose());
  link.on('message', (m) => sync.onMessage(m));
  link.on('err', (e) => sync.onErr(e));
  link.on('state', (st) => sync.onNetState(st));

  link.connect();
  await until(() => link.state === 'online', 3000, 'link online against pre-broom server');

  // Unrelated invalid error when NOT awaiting broom ack must NOT disable broom sync
  serverSocket.send(JSON.stringify({ t: 'err', code: 'invalid', m: 'chat' }));
  await sleep(60);
  assert.equal(sync.serverRejectsBroom, false, 'unrelated invalid:chat never trips broom fallback');

  // Attempt 12 toggles spaced beyond debounce/send-gap -> pre-broom server rejects the 1st with invalid:unknown
  // and client must stop sending further broom frames (0 violation disconnects)
  for (let i = 0; i < 12; i++) {
    fakeNow += 1000;
    flying = !flying;
    sync.onLocalChange(flying);
    await sleep(40);
  }
  await sleep(100);
  assert.equal(receivedBroom, 1, `expected exactly 1 probe frame on pre-broom server, got ${receivedBroom}`);
  assert.equal(sync.serverRejectsBroom, true, 'fallback engaged on invalid:unknown while broom ack pending');
  assert.equal(closeCode, null, 'client was NOT disconnected by old server violation cap');
  assert.equal(link.state, 'online');
});

test('issue #111b: ack timer recovers from untagged connection-wide rate drop on BROOM_ENABLED=0 and bounds silent drops', async (t) => {
  // --- Subcase 1: Real BROOM_ENABLED=0 hub where connection-wide `all` bucket drops mount with untagged {code:'rate'} ---
  const srvOff = await startServer(t, { env: { BROOM_ENABLED: '0' } });
  const link = createLink({ url: srvOff.url, getLook: () => LOOK, WS: WebSocket });
  t.after(() => link.close());

  let flying = false;
  const dismounts = [];
  const sync = createBroomSync({
    send: (on) => link.state === 'online' && link.send({ t: BROOM_TYPE, on: !!on }),
    isOnline: () => link.state === 'online',
    getSelfId: () => link.selfId,
    getLocalFlying: () => flying,
    onForceDismount: (reason) => { flying = false; dismounts.push(reason); },
    retryMs: 180,
    ackTimeoutMs: 250,
  });
  t.after(() => sync.dispose());
  link.on('message', (m) => sync.onMessage(m));
  link.on('err', (e) => sync.onErr(e));
  link.on('state', (st) => sync.onNetState(st));

  link.connect();
  await until(() => link.state === 'online' && srvOff.hub.conns.has(link.selfId), 3000, 'online on BROOM_ENABLED=0');

  // Force the hub's connection-wide rate limiter (hub.js:501) to decline exactly one message with untagged {code:'rate'}
  const conn = srvOff.hub.conns.get(link.selfId);
  const origTake = conn.buckets['*'].take.bind(conn.buckets['*']);
  let declinedOnce = false;
  conn.buckets['*'].take = (t, n) => {
    if (!declinedOnce) { declinedOnce = true; return false; }
    return origTake(t, n);
  };

  const seenErrs = [];
  link.on('err', (e) => seenErrs.push(e));

  flying = true;
  sync.onLocalChange(true);

  await until(() => !flying && sync.serverDisabledBroom, 2500, 'client dismounted after untagged rate drop retry hit disabled:broom');
  assert.ok(seenErrs.some((e) => e.code === 'rate' && !e.m), `expected untagged rate error first, saw ${JSON.stringify(seenErrs)}`);
  assert.ok(seenErrs.some((e) => e.code === 'disabled' && e.m === BROOM_TYPE), 'retry received disabled:broom');
  assert.deepEqual(dismounts, ['disabled']);
  assert.equal(flying, false, 'client reconciled to walk matching server');
  assert.equal(Boolean(conn.meta?.broom), false);

  // --- Subcase 2: Silent server that never echoes or errors -> bounded ack timer retries then safely dismounts ---
  const wssSilent = new WebSocketServer({ host: '127.0.0.1', port: 0, path: '/ws' });
  t.after(() => new Promise((r) => { for (const c of wssSilent.clients) c.terminate(); wssSilent.close(r); }));
  await new Promise((r) => wssSilent.once('listening', r));
  let silentSent = 0;
  wssSilent.on('connection', (ws) => {
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw));
      if (m.t === 'hello') {
        ws.send(JSON.stringify({ t: 'welcome', id: 202, name: 'Silent Test', resume: 'tok2', features: { chat: false, pm: false, stream: false, auth: false }, tick: 10, serverTime: Date.now(), count: 1 }));
      } else if (m.t === BROOM_TYPE) {
        silentSent++; // drop silently: no echo, no err
      }
    });
  });

  const link2 = createLink({ url: `ws://127.0.0.1:${wssSilent.address().port}/ws`, getLook: () => LOOK, WS: WebSocket });
  t.after(() => link2.close());
  let flying2 = false;
  const dismounts2 = [];
  const sync2 = createBroomSync({
    send: (on) => link2.state === 'online' && link2.send({ t: BROOM_TYPE, on: !!on }),
    isOnline: () => link2.state === 'online',
    getSelfId: () => link2.selfId,
    getLocalFlying: () => flying2,
    onForceDismount: (reason) => { flying2 = false; dismounts2.push(reason); },
    ackTimeoutMs: 90,
    maxAckRetries: 2,
    minSendGapMs: 10,
  });
  t.after(() => sync2.dispose());
  link2.on('message', (m) => sync2.onMessage(m));
  link2.on('err', (e) => sync2.onErr(e));
  link2.on('state', (st) => sync2.onNetState(st));

  link2.connect();
  await until(() => link2.state === 'online', 3000, 'online on silent server');
  flying2 = true;
  sync2.onLocalChange(true);
  await until(() => !flying2 && dismounts2.includes('unconfirmed'), 2000, 'bounded ack timeout dismounts safely');
  assert.equal(silentSent, 3, '1 initial send + 2 bounded retries before safe dismount');
  assert.deepEqual(dismounts2, ['unconfirmed']);
});

test('issue #111c: toggle debounce keeps rapid key mashing free of rate errors and violation points', async (t) => {
  const srv = await startServer(t);
  const link = createLink({ url: srv.url, getLook: () => LOOK, WS: WebSocket });
  t.after(() => link.close());

  let flying = false;
  let acceptedToggles = 0;
  const errs = [];
  const sync = createBroomSync({
    send: (on) => link.state === 'online' && link.send({ t: BROOM_TYPE, on: !!on }),
    isOnline: () => link.state === 'online',
    getSelfId: () => link.selfId,
    getLocalFlying: () => flying,
    onForceDismount: () => { flying = false; },
  });
  t.after(() => sync.dispose());
  link.on('message', (m) => sync.onMessage(m));
  link.on('err', (e) => { errs.push(e); sync.onErr(e); });
  link.on('state', (st) => sync.onNetState(st));

  link.connect();
  await until(() => link.state === 'online' && srv.hub.conns.has(link.selfId), 3000, 'online for mash test');

  // Mash 20 rapid toggles at 45 ms intervals (~900 ms total, >22 Hz!)
  for (let i = 0; i < 20; i++) {
    if (sync.tryUserToggle()) {
      acceptedToggles++;
      flying = !flying;
      sync.onLocalChange(flying);
    }
    await sleep(45);
  }
  await sleep(250);

  const conn = srv.hub.conns.get(link.selfId);
  assert.ok(acceptedToggles >= 2 && acceptedToggles <= 3, `expected debounce to accept 2..3 toggles over ~900 ms, got ${acceptedToggles}`);
  assert.equal(errs.filter((e) => e.code === 'rate').length, 0, `expected 0 rate errors under mashing, got ${JSON.stringify(errs)}`);
  assert.equal(conn.vscore, 0, `expected 0 server violation points, got ${conn.vscore}`);
  assert.equal(link.state, 'online');
  assert.equal(Boolean(conn.meta?.broom), flying, 'client and server broom state match after rapid mashing');
});

test('PEOPLE 2: ambient bot broom relay matches players (NEAR_RADIUS scoped, late viewer sync, distant silent, takeoff/flight/dismount)', async (t) => {
  const srv = await startServer(t, {
    env: { AMBIENT: '1', AMBIENT_SEED: '42', AMBIENT_MIN: '0', AMBIENT_MAX: '0', AMBIENT_WARM: '0', AMBIENT_WEATHER: '0', AMBIENT_CHAT: '0', BROOM_ENABLED: '1' },
  }, { ambientModule: undefined });
  assert.ok(srv.hub.sim && srv.hub.fly, 'both ambient sim and fly relay attached');
  const C = campus();
  const quad = C.placeByName.get('The Quad');
  const startN = C.nodes[quad.flyNode >= 0 ? quad.flyNode : quad.node];
  // Destination ~50..85 m away (inside NEAR_RADIUS = 150 m from Quad so near viewer sees takeoff, flight, and natural landing dismount)
  const dest = C.places.find((p) => p.flyNode >= 0 && Math.hypot(C.nodes[p.flyNode].x - startN.x, C.nodes[p.flyNode].z - startN.z) >= 45 && Math.hypot(C.nodes[p.flyNode].x - startN.x, C.nodes[p.flyNode].z - startN.z) <= 85)
    || C.places.find((p) => p.flyNode >= 0 && p !== quad);
  assert.ok(dest, 'found nearby open-sky campus destination');

  const bot = srv.hub.sim._arrive({ x: startN.x, z: startN.z });
  assert.ok(bot);
  bot._s.task = { type: 'stand', until: Date.now() + 60_000 };

  const near = client(srv);
  const far = client(srv);
  const [wNear, wFar] = await Promise.all([near.welcome, far.welcome]);
  near.send({ t: 's', p: [startN.x + 4, C.heightAt(startN.x + 4, startN.z), startN.z, 0, 0, 4], seq: 1 });
  far.send({ t: 's', p: [startN.x + 280, C.heightAt(startN.x + 280, startN.z), startN.z, 0, 0, 4], seq: 1 });
  await near.next((f) => f.t === 'join' && f.id === bot.id, 3000);
  await until(() => srv.hub.conns.get(wNear.id)?.known?.has(bot.id) && srv.hub.conns.get(wFar.id)?.known?.has(bot.id), 3000, 'both viewers know bot');
  assert.equal(near.frames.some((f) => f.t === 'broom' && f.id === bot.id), false);

  // Launch simulated student broom flight -> near viewer gets broom on:true, far viewer (>150 m) gets nothing
  assert.equal(srv.hub.sim._startFlight(bot, dest, { cruiseAgl: 6.5, cruiseSpeed: 12 }), true);
  const mounted = await near.next((f) => f.t === 'broom' && f.id === bot.id && f.on === true, 2500);
  assert.equal(mounted.on, true);
  assert.equal(srv.hub.fly.isFlying(bot.id), true);

  // Wait for binary snapshots showing bot airborne above local ground
  const g0 = C.heightAt(startN.x, startN.z);
  await until(() => {
    for (let i = near.frames.length - 1; i >= 0; i--) {
      const f = near.frames[i];
      if (!f.bin) continue;
      const snap = decodeSnapshot(f.data);
      const e = snap?.entries.find((x) => x.id === bot.id);
      if (e && e.y >= g0 + 2.5 && (e.state & 4) === 0 && (e.state & 3) === 0) return true;
    }
    return false;
  }, 4000, 'near viewer sees airborne bot snapshot');

  // Late viewer joins within NEAR_RADIUS while bot is mid-flight -> automatically receives broom on:true
  const late = client(srv);
  await late.welcome;
  late.send({ t: 's', p: [bot.pos.x + 5, C.heightAt(bot.pos.x + 5, bot.pos.z), bot.pos.z, 0, 0, 4], seq: 1 });
  const lateBroom = await late.next((f) => f.t === 'broom' && f.id === bot.id && f.on === true, 3000);
  assert.equal(lateBroom.on, true);

  // Wait for the bot to naturally finish its flight, flare onto open ground, and dismount on its own
  const dismountNear = await near.next((f) => f.t === 'broom' && f.id === bot.id && f.on === false, 18000);
  const dismountLate = await late.next((f) => f.t === 'broom' && f.id === bot.id && f.on === false, 4000);
  assert.equal(dismountNear.on, false);
  assert.equal(dismountLate.on, false);
  assert.equal(srv.hub.fly.isFlying(bot.id), false);
  assert.equal(bot.mode, 'walk');
  assert.equal(C.blocked(bot.pos.x, bot.pos.z), false, 'bot landed on open walkable ground');

  // Distant viewer (>NEAR_RADIUS) never got any broom frame for this bot
  assert.equal(far.frames.some((f) => f.t === 'broom' && f.id === bot.id), false, 'far viewer (>150 m) received 0 broom frames');

  await Promise.all([near.close(), far.close(), late.close()]);
});

test('pre-first-state real player broom mount survives hub ticks until first movement state and relays to nearby viewers', async (t) => {
  const srv = await startServer(t);
  const a = client(srv);
  const b = client(srv);
  const [wa] = await Promise.all([a.welcome, b.welcome]);

  // Viewer B is positioned near The Quad; A mounts BEFORE sending its first `s` state (`a.ready === false`)
  b.send({ t: 's', p: [145, 19, 507, 0, 0, 4], seq: 1 });
  await sleep(80);
  a.send({ t: 'broom', on: true });
  const selfEcho = await a.next((f) => f.t === 'broom' && f.id === wa.id && f.on === true, 2000);
  assert.equal(selfEcho.on, true);

  // Wait across multiple 50 ms hub ticks while A still has not sent its first position state
  await sleep(260);
  assert.equal(srv.hub.conns.get(wa.id).ready, false, 'A still pre-first-state');
  assert.equal(srv.hub.fly.isFlying(wa.id), true, 'onTick must NOT prune a pre-first-state real flyer');
  assert.equal(b.frames.some((f) => f.t === 'broom' && f.id === wa.id), false, 'B waits until A is positioned');

  // Once A sends its first movement state near B, B automatically receives broom on:true on the next tick
  a.send({ t: 's', p: [140, 19, 507, 0, 0, 4], seq: 1 });
  const relayed = await b.next((f) => f.t === 'broom' && f.id === wa.id && f.on === true, 2000);
  assert.equal(relayed.on, true);
  assert.equal(srv.hub.fly.isFlying(wa.id), true);

  // Detaching and immediately closing the relay flushes on:false so nearby viewers never keep stale brooms
  const oldFly = srv.hub.fly;
  srv.hub.attachFly(null);
  oldFly.close();
  const cleared = await b.next((f) => f.t === 'broom' && f.id === wa.id && f.on === false, 2000);
  assert.equal(cleared.on, false);
  assert.equal(oldFly.isFlying(wa.id), false);

  await Promise.all([a.close(), b.close()]);
});
