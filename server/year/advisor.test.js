// Server-authoritative Academic Advisor integration & security tests (ACADEMICS 2, PR 1).
// Verifies ADVISOR_ENABLED=0 (default) keeps legacy behavior identical, and ADVISOR_ENABLED=1 routes both initial
// Level-5 declaration and later major changes through Miriam at the Pennington Student Achievement Center while
// preserving Level-5 XP cap / study refusal consequences and firing the existing store.declareDepartment path once.
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { FLAG_GROUNDED, PROTOCOL_VERSION } from '../../shared/protocol.js';
import { totalXpForLevel } from '../../shared/academics.js';
import { ADVISOR_DECLARE_RADIUS_M, ADVISOR_NPC, resolveAdvisorPos } from '../../shared/advisor.js';
import { attachYear, isAdvisorEnabled } from './index.js';
import { loadYearCampus } from './campus.js';

const yearCampus = loadYearCampus();
const LOOK = {
  skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x003366, bottom: 0x2b394a,
  shoes: 0xebe8e0, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10',
};

async function startTestServer({ advisor = true, studentGate = false, extraEnv = {} } = {}) {
  let clock = Date.UTC(2026, 8, 10, 18, 0, 0);
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', QUIET: '1' });
  const srv = await createPresenceServer(cfg, {
    chatModule: false,
    huntModule: false,
    ambientModule: false,
    simModule: false,
    now: () => clock,
  });
  const env = {
    YEAR_ENABLED: '1',
    ADVISOR_ENABLED: advisor ? '1' : '0',
    STUDENT_GATE: studentGate ? '1' : '0',
    ...extraEnv,
  };
  const year = attachYear(srv.hub, env, {
    force: true,
    dbFile: ':memory:',
    campus: yearCampus,
    now: () => clock,
    classDurationMs: 0,
    classCooldownMs: 0,
  });
  return {
    srv,
    hub: srv.hub,
    year,
    url: srv.url,
    now: () => clock,
    advance(ms) { clock += ms; },
    async close() {
      year?.close?.();
      await srv.stop();
    },
  };
}

function connectClient(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const inbox = [];
    const waiters = [];
    const client = {
      ws,
      id: null,
      inbox,
      send(obj) { ws.send(JSON.stringify(obj)); },
      waitFor(pred, timeoutMs = 2500) {
        const idx = inbox.findIndex(pred);
        if (idx >= 0) return Promise.resolve(inbox.splice(idx, 1)[0]);
        return new Promise((res, rej) => {
          const timer = setTimeout(() => rej(new Error('timeout waiting for ws frame')), timeoutMs);
          waiters.push({ pred, res, timer });
        });
      },
      clearInbox() { inbox.length = 0; },
      close() { return new Promise((r) => { if (ws.readyState === 3) return r(); ws.once('close', r); ws.close(); }); },
    };
    ws.on('message', (data, isBin) => {
      if (isBin) return;
      const m = JSON.parse(data.toString('utf8'));
      if (m.t === 'welcome') client.id = m.id;
      const wi = waiters.findIndex((w) => w.pred(m));
      if (wi >= 0) {
        const [w] = waiters.splice(wi, 1);
        clearTimeout(w.timer);
        w.res(m);
        return;
      }
      inbox.push(m);
    });
    ws.on('open', () => {
      client.send({ t: 'hello', v: PROTOCOL_VERSION, look: LOOK });
      client.waitFor((m) => m.t === 'welcome').then(() => resolve(client), reject);
    });
    ws.on('error', reject);
  });
}

async function placeConnAt(c, hub, x, z, { grounded = true, flying = false } = {}) {
  const conn = hub.conns.get(c.id);
  assert.ok(conn, 'connection present on hub');
  conn.ready = true;
  conn.pos = { x, y: 0, z };
  conn.entry = { ...(conn.entry || {}), state: grounded ? FLAG_GROUNDED : 0 };
  conn.meta = { ...(conn.meta || {}), broom: flying };
  if (conn.mv) conn.mv.tp = null;
}

test('ADVISOR_ENABLED=0 (default) keeps legacy declare-from-anywhere & switch-at-building behavior unchanged', async () => {
  assert.equal(isAdvisorEnabled({}), false);
  assert.equal(isAdvisorEnabled({ ADVISOR_ENABLED: '1' }), true);

  const ctx = await startTestServer({ advisor: false });
  try {
    assert.equal(ctx.year.advisorOn, false);
    assert.equal(ctx.year.advisorPos, null);

    const c = await connectClient(ctx.url);
    const cfg = await c.waitFor((m) => m.t === 'year_cfg');
    assert.equal(cfg.advisor, undefined, 'year_cfg omits advisor when switch is off');

    c.send({ t: 'year_hello' });
    const st0 = await c.waitFor((m) => m.t === 'year_state');
    const holderId = ctx.year.holderOf(c.id).holderId;
    ctx.year.store.addFlow(holderId, { xp: totalXpForLevel(5, 0), at: ctx.now() });

    // Legacy first declare works from anywhere (even far from PSAC)
    await placeConnAt(c, ctx.hub, 0, 0);
    c.send({ t: 'year_declare', deptId: 'cse' });
    const dec1 = await c.waitFor((m) => m.t === 'year_declared');
    assert.equal(dec1.deptId, 'cse');

    // Legacy major switch fails at PSAC and succeeds at target department building
    const psacPos = resolveAdvisorPos(ctx.year.campus.placeByName.get(ADVISOR_NPC.place.toLowerCase())?.building);
    await placeConnAt(c, ctx.hub, psacPos[0], psacPos[1]);
    c.send({ t: 'year_declare', deptId: 'geology' });
    const err = await c.waitFor((m) => m.t === 'year_err');
    assert.equal(err.code, 'not_at_building');

    const geo = ctx.year.campus.departments.get('geology');
    await placeConnAt(c, ctx.hub, geo.x, geo.z);
    c.send({ t: 'year_declare', deptId: 'geology' });
    const dec2 = await c.waitFor((m) => m.t === 'year_declared');
    assert.equal(dec2.deptId, 'geology');
    assert.equal(dec2.prev, 'cse');

    await c.close();
  } finally {
    await ctx.close();
  }
});

test('ADVISOR_ENABLED=1: Lv-5 consequences stay active, declare & switch both happen on foot at PSAC advisor, and onDeclaredInTx fires exactly once per real change', async () => {
  const ctx = await startTestServer({ advisor: true });
  try {
    assert.equal(ctx.year.advisorOn, true);
    const psacBldg = ctx.year.campus.placeByName.get(ADVISOR_NPC.place.toLowerCase())?.building;
    const expectedPos = resolveAdvisorPos(psacBldg);
    assert.deepEqual(ctx.year.advisorPos, { x: expectedPos[0], z: expectedPos[1] });

    // Spy on store.declareDepartment mirroring ECON's onDeclaredInTx (prev !== dept) contract
    const declaredTxEvents = [];
    const origDeclare = ctx.year.store.declareDepartment.bind(ctx.year.store);
    ctx.year.store.declareDepartment = (holderId, deptId, minLevel, at) => {
      const res = origDeclare(holderId, deptId, minLevel, at);
      if (res.ok && res.changed) declaredTxEvents.push({ holderId, deptId: res.deptId, first: !res.prev, prev: res.prev });
      return res;
    };

    const c = await connectClient(ctx.url);
    const cfg = await c.waitFor((m) => m.t === 'year_cfg');
    assert.equal(cfg.advisor, true);
    assert.deepEqual(cfg.advisorPos, { x: expectedPos[0], z: expectedPos[1] });

    c.send({ t: 'year_hello' });
    const st0 = await c.waitFor((m) => m.t === 'year_state');
    const token = st0.token;
    assert.equal(st0.needsDeclaration, false);

    // Below Level 5 at advisor: rejected with level_required
    await placeConnAt(c, ctx.hub, expectedPos[0], expectedPos[1]);
    c.send({ t: 'year_declare', deptId: 'cse' });
    const errLow = await c.waitFor((m) => m.t === 'year_err');
    assert.equal(errLow.code, 'level_required');
    assert.equal(declaredTxEvents.length, 0);

    // Reach Level 5 Undeclared -> XP capped at 360, needsDeclaration true, study actions still refused
    const holderId = ctx.year.holderOf(c.id).holderId;
    ctx.year.store.addFlow(holderId, { xp: totalXpForLevel(5, 0) + 50, at: ctx.now() });
    const capped = ctx.year.store.stateOf(holderId);
    assert.equal(capped.totalXp, totalXpForLevel(5, 0));
    assert.equal(capped.needsDeclaration, true);

    // Connect a second tab on same holder to verify live sync & refresh state
    const c2 = await connectClient(ctx.url);
    await c2.waitFor((m) => m.t === 'year_cfg');
    c2.send({ t: 'year_hello', token });
    const stLv5 = await c2.waitFor((m) => m.t === 'year_state');
    assert.equal(stLv5.needsDeclaration, true);

    // Refresh first tab state by re-helloing
    c.send({ t: 'year_hello', token });
    await c.waitFor((m) => m.t === 'year_state' && m.needsDeclaration === true);

    // Study actions remain refused while undeclared at Lv 5
    const cse = ctx.year.campus.departments.get('cse');
    await placeConnAt(c, ctx.hub, cse.x, cse.z);
    c.send({ t: 'year_class_start', deptId: 'cse' });
    const errStudy = await c.waitFor((m) => m.t === 'year_err');
    assert.equal(errStudy.code, 'must_declare_major');

    // Talking to Miriam does NOT emit unknown_npc or must_declare_major or bump stats.rejected
    const rejectedBefore = ctx.year.stats.rejected;
    c.send({ t: 'year_talk', npcId: ADVISOR_NPC.id });
    c.send({ t: 'year_talk', npcId: ADVISOR_NPC.name });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(ctx.year.stats.rejected, rejectedBefore, 'talking to advisor never rejects');

    // Remote declare away from advisor -> rejected with not_at_advisor
    c.send({ t: 'year_declare', deptId: 'cse' });
    const errFar = await c.waitFor((m) => m.t === 'year_err');
    assert.equal(errFar.code, 'not_at_advisor');
    assert.equal(declaredTxEvents.length, 0);

    // Flying / airborne at advisor -> rejected with must_be_on_foot
    await placeConnAt(c, ctx.hub, expectedPos[0], expectedPos[1], { grounded: false, flying: true });
    c.send({ t: 'year_declare', deptId: 'cse' });
    const errFly = await c.waitFor((m) => m.t === 'year_err');
    assert.equal(errFly.code, 'must_be_on_foot');
    assert.equal(declaredTxEvents.length, 0);

    // Walk on foot beside Miriam at PSAC -> declare CSE succeeds, fires once, syncs both tabs
    ctx.advance(5000);
    await placeConnAt(c, ctx.hub, expectedPos[0] + 1.5, expectedPos[1] - 1.0, { grounded: true, flying: false });
    c.send({ t: 'year_declare', deptId: 'cse' });
    const dec1 = await c.waitFor((m) => m.t === 'year_declared');
    const dec1Tab2 = await c2.waitFor((m) => m.t === 'year_declared');
    const stAfter = await c.waitFor((m) => m.t === 'year_state' && m.department === 'cse');
    assert.equal(dec1.deptId, 'cse');
    assert.equal(dec1.prev, null);
    assert.equal(dec1.changed, true);
    assert.equal(dec1Tab2.deptId, 'cse');
    assert.equal(stAfter.needsDeclaration, false);
    assert.equal(declaredTxEvents.length, 1);
    assert.deepEqual(declaredTxEvents[0], { holderId, deptId: 'cse', first: true, prev: null });

    // Re-declaring same major (CSE) does NOT fire onDeclaredInTx again
    ctx.advance(2000);
    c.send({ t: 'year_declare', deptId: 'cse' });
    const decRepeat = await c.waitFor((m) => m.t === 'year_declared');
    assert.equal(decRepeat.changed, false);
    assert.equal(declaredTxEvents.length, 1, 'same-major re-declare never re-fires onDeclaredInTx');

    // Earn XP & credit to prove major switch keeps all progress
    ctx.year.store.grantDeed(holderId, 'q:nevadafit', 80, 1, ctx.now());
    const preSwitch = ctx.year.store.stateOf(holderId);
    assert.equal(preSwitch.credits, 1);
    assert.ok(preSwitch.totalXp > totalXpForLevel(5, 0));

    // Trying to switch major at target department building (Geology) -> rejected with not_at_advisor
    ctx.advance(2000);
    const geo = ctx.year.campus.departments.get('geology');
    await placeConnAt(c, ctx.hub, geo.x, geo.z);
    c.send({ t: 'year_declare', deptId: 'geology' });
    const errSwitchFar = await c.waitFor((m) => m.t === 'year_err');
    assert.equal(errSwitchFar.code, 'not_at_advisor');
    assert.equal(declaredTxEvents.length, 1);

    // Return to Miriam at PSAC -> switch major to Geology succeeds, fires once, preserves XP & credits
    ctx.advance(2000);
    await placeConnAt(c, ctx.hub, expectedPos[0], expectedPos[1]);
    c.send({ t: 'year_declare', deptId: 'geology' });
    const decSwitch = await c.waitFor((m) => m.t === 'year_declared');
    const stSwitched = await c.waitFor((m) => m.t === 'year_state' && m.department === 'geology');
    assert.equal(decSwitch.deptId, 'geology');
    assert.equal(decSwitch.prev, 'cse');
    assert.equal(decSwitch.changed, true);
    assert.equal(declaredTxEvents.length, 2);
    assert.deepEqual(declaredTxEvents[1], { holderId, deptId: 'geology', first: false, prev: 'cse' });
    assert.equal(stSwitched.credits, preSwitch.credits, 'switching major keeps credits');
    assert.equal(stSwitched.totalXp, preSwitch.totalXp, 'switching major keeps XP');

    await c.close();
    await c2.close();
  } finally {
    await ctx.close();
  }
});

test('ADVISOR_ENABLED=1 + STUDENT_GATE=1: visitors are refused at advisor and never get needsDeclaration', async () => {
  const ctx = await startTestServer({ advisor: true, studentGate: true });
  try {
    const c = await connectClient(ctx.url);
    await c.waitFor((m) => m.t === 'year_cfg');
    c.send({ t: 'year_hello' });
    const st = await c.waitFor((m) => m.t === 'year_state');
    assert.equal(st.canStudy, false);
    assert.equal(st.needsDeclaration, false);

    await placeConnAt(c, ctx.hub, ctx.year.advisorPos.x, ctx.year.advisorPos.z);
    c.send({ t: 'year_declare', deptId: 'cse' });
    const err = await c.waitFor((m) => m.t === 'year_err');
    assert.equal(err.code, 'visitor');

    await c.close();
  } finally {
    await ctx.close();
  }
});

test('QUAD MARKET: a major is declared at the advisor\'s stall on the square or at her office, and refused away from both', async () => {
  const ctx = await startTestServer({ advisor: true });
  try {
    const stall = ctx.year.campus.hubSpot(ADVISOR_NPC.id);
    assert.ok(stall && Number.isFinite(stall.x) && Number.isFinite(stall.z), 'the advisor has a place on the square');
    const office = ctx.year.advisorPos;
    assert.ok(Math.hypot(stall.x - office.x, stall.z - office.z) > 60, 'the two places are far apart');
    // year_cfg still names the office: a page opened before the market was released reads it from there
    const c = await connectClient(ctx.url);
    const cfg = await c.waitFor((m) => m.t === 'year_cfg');
    assert.deepEqual(cfg.advisorPos, office);
    c.send({ t: 'year_hello' });
    await c.waitFor((m) => m.t === 'year_state');
    const holderId = ctx.year.holderOf(c.id).holderId;
    ctx.year.store.addFlow(holderId, { xp: totalXpForLevel(5, 0) + 50, at: ctx.now() });

    // the far side of the tree from her stall: more than 18 m from both places
    const coach = ctx.year.campus.npcs.get('stadium-coach').hub, west = ctx.year.campus.hubSpot('hub-prof-sci');
    assert.ok(Math.hypot(west.x - stall.x, west.z - stall.z) > ADVISOR_DECLARE_RADIUS_M + 2);
    await placeConnAt(c, ctx.hub, west.x, west.z);
    c.send({ t: 'year_declare', deptId: 'cse' });
    assert.equal((await c.waitFor((m) => m.t === 'year_err')).code, 'not_at_advisor');
    // flying over her stall: refused as at the office
    ctx.advance(2000);
    await placeConnAt(c, ctx.hub, stall.x, stall.z, { grounded: false, flying: true });
    c.send({ t: 'year_declare', deptId: 'cse' });
    assert.equal((await c.waitFor((m) => m.t === 'year_err')).code, 'must_be_on_foot');
    // on foot in front of her counter: declared
    ctx.advance(2000);
    await placeConnAt(c, ctx.hub, (stall.x + coach.x) / 2, (stall.z + coach.z) / 2);
    assert.ok(Math.hypot((stall.x + coach.x) / 2 - stall.x, (stall.z + coach.z) / 2 - stall.z) <= ADVISOR_DECLARE_RADIUS_M);
    c.send({ t: 'year_declare', deptId: 'cse' });
    assert.equal((await c.waitFor((m) => m.t === 'year_declared')).deptId, 'cse');
    // and a switch at her office still works
    ctx.advance(2000);
    await placeConnAt(c, ctx.hub, office.x + 1, office.z);
    c.send({ t: 'year_declare', deptId: 'geology' });
    const sw = await c.waitFor((m) => m.t === 'year_declared' && m.deptId === 'geology');
    assert.equal(sw.prev, 'cse');
    await c.close();
  } finally {
    await ctx.close();
  }
});
