// PLAY_FIRST funnel counters (docs/designs/play-first.md "Funnel"): `first_reward` (server only, from YEAR's quest_deed
// event, once per first session) and `save_prompt` (the page's save-progress card, client-allowed). Counters only: the
// rows hold a day, a device class, a milestone id and a count, never a person.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { attachStats } from './index.js';
import { renoDayStartOf } from './time.js';
import {
  FUNNEL_CLIENT_ALLOWED, FUNNEL_LABELS, FUNNEL_MILESTONES, FUNNEL_SERVER_ONLY, isClientMilestone, isServerOnlyMilestone,
} from '../../shared/funnel.js';

const DAY = '2026-12-09';
const T0 = renoDayStartOf(DAY) + 11 * 3_600_000;
let sidSeq = 0;
const newSid = () => (0x20000000 + ++sidSeq).toString(16).padStart(24, 'b');

class MockWs extends EventEmitter { constructor() { super(); this.readyState = 1; } }

/** The hub surface attachStats + the funnel use (a trimmed copy of server/stats/funnel.test.js mockHub). */
function mockHub() {
  let clock = T0;
  const joinHooks = [], leaveHooks = [], stateHooks = [], chatHooks = [], yearHooks = [];
  const conns = new Map(), bots = new Map();
  let nextId = 1;
  const hub = {
    conns, bots, stats: {}, funnel: null,
    now: () => clock,
    advance(ms) { clock += ms; },
    isAmbient: (x) => bots.has(typeof x === 'object' && x ? x.id : x),
    onJoin: (fn) => { joinHooks.push(fn); return () => joinHooks.splice(joinHooks.indexOf(fn), 1); },
    onLeave: (fn) => { leaveHooks.push(fn); return () => leaveHooks.splice(leaveHooks.indexOf(fn), 1); },
    onState: (fn) => { stateHooks.push(fn); return () => stateHooks.splice(stateHooks.indexOf(fn), 1); },
    log: () => {},
    send(conn, obj) { conn.sent.push(obj); return true; },
    snow: { hasPerk: () => false },
    chat: { onEvent: (fn) => { chatHooks.push(fn); return () => chatHooks.splice(chatHooks.indexOf(fn), 1); } },
    year: {
      onEvent: (fn) => { yearHooks.push(fn); return () => yearHooks.splice(yearHooks.indexOf(fn), 1); },
      emit: (ev, data) => { for (const fn of [...yearHooks]) fn(ev, data); },
    },
    probe(ip) { return { id: 0, ip, capKey: ip, ownerNonce: `p${nextId++}`, phase: 'funnel', closeReason: null, closed: false, closing: false, sent: [] }; },
    preSend(conn, frame) { hub.funnel.handlePreHello(conn, frame, clock); },
    preClose(conn, code = 1000) { conn.closeReason = `peer_${code}`; conn.closed = true; conn.closing = true; hub.funnel?.onPreHelloClose(conn); },
    join({ ip }) {
      const id = nextId++;
      const ws = new MockWs();
      const conn = { id, ip, capKey: ip, ownerNonce: `n${id}`, ws, phase: 'live', sent: [], closing: false, closed: false, account: null, meta: {}, buckets: null };
      conn.onMsg = () => {};
      ws.on('message', conn.onMsg);
      conns.set(id, conn);
      for (const fn of [...joinHooks]) fn(conn);
      return conn;
    },
    liveSend(conn, frame) { conn.ws.emit('message', Buffer.from(JSON.stringify(frame)), false); },
  };
  return hub;
}

function visitor(hub, ip, device = 'phone') {
  const sid = newSid();
  const probe = hub.probe(ip);
  hub.preSend(probe, { t: 'funnel_open', sid, device, isNew: true });
  const conn = hub.join({ ip });
  hub.liveSend(conn, { t: 'funnel_handoff', sid, device, isNew: false, resuming: true, loadMs: 2000 });
  hub.preClose(probe, 1000);
  return conn;
}

function daily(dir) {
  const db = new DatabaseSync(join(dir, 'stats.sqlite'), { readOnly: true });
  try {
    const out = {};
    for (const r of db.prepare('SELECT milestone, count FROM stats_funnel_daily').all()) out[r.milestone] = (out[r.milestone] || 0) + Number(r.count);
    return out;
  } finally { db.close(); }
}

test('shared contract: first_reward is server-only, save_prompt is client-allowed, both labelled and ordered', () => {
  assert.equal(isServerOnlyMilestone('first_reward'), true);
  assert.equal(isClientMilestone('first_reward'), false);
  assert.equal(FUNNEL_SERVER_ONLY.includes('first_reward'), true);
  assert.equal(isClientMilestone('save_prompt'), true);
  assert.equal(isServerOnlyMilestone('save_prompt'), false);
  assert.equal(FUNNEL_CLIENT_ALLOWED.includes('save_prompt'), true);
  assert.equal(FUNNEL_LABELS.first_reward, 'First quest reward (server)');
  assert.equal(FUNNEL_LABELS.save_prompt, 'Save-progress card shown');
  const at = (m) => FUNNEL_MILESTONES.indexOf(m);
  assert.ok(at('first_quest') < at('first_reward') && at('first_reward') < at('first_class'));
  assert.ok(at('first_chat') < at('save_prompt') && at('save_prompt') < at('signup_prompt'));
  for (const m of FUNNEL_MILESTONES) assert.equal(typeof FUNNEL_LABELS[m], 'string', m);
});

test('first_reward: counted from quest_deed once per first session; a client spoof is ignored; save_prompt once; no PII', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pf-funnel-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const hub = mockHub();
  const stats = attachStats(hub, { DATA_DIR: dir, STATS_ENABLED: '1' }, {
    force: true, flushIntervalMs: 0, latestIntervalMs: 0, latestFile: null, dbFile: join(dir, 'stats.sqlite'), funnel: { sweepMs: 0 },
  });
  t.after(() => stats.close());
  const a = visitor(hub, '203.0.113.41');
  const b = visitor(hub, '203.0.113.42', 'desktop');
  hub.liveSend(b, { t: 'funnel_ev', m: 'first_reward' }); // server-only: a page cannot claim it
  hub.year.emit('quest_deed', { conn: a });
  hub.year.emit('quest_deed', { conn: a }); // once per session
  hub.year.emit('quest_deed', {});           // an event without its connection credits nobody
  hub.liveSend(a, { t: 'funnel_ev', m: 'save_prompt' });
  hub.advance(5000);
  hub.liveSend(a, { t: 'funnel_ev', m: 'save_prompt' }); // once per page
  hub.liveSend(b, { t: 'funnel_ev', m: 'save_prompt' });
  stats.flush();
  const d = daily(dir);
  assert.equal(d.first_reward, 1);
  assert.equal(d.first_quest, 1);
  assert.equal(d.save_prompt, 2);
  assert.equal(d.page_open, 2);
  stats.close();
  // counters only: every funnel column is a day, a device class, a milestone or a count
  const db = new DatabaseSync(join(dir, 'stats.sqlite'), { readOnly: true });
  try {
    const allowed = new Set(['day', 'device', 'milestone', 'bucket', 'reason', 'count', 'updated_at']);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'stats_funnel_%'").all().map((r) => r.name);
    for (const tbl of tables) for (const c of db.prepare(`PRAGMA table_info(${tbl})`).all()) assert.ok(allowed.has(c.name), `${tbl}.${c.name}`);
    for (const tbl of tables) {
      for (const row of db.prepare(`SELECT * FROM ${tbl}`).all()) {
        for (const v of Object.values(row)) assert.doesNotMatch(String(v), /203\.0\.113\.|[0-9a-f]{16,}/, `${tbl}: ${v}`);
      }
    }
  } finally { db.close(); }
});
