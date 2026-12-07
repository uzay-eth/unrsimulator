// server/admin/cli.js hunt commands: report flags, exclusion, spots table.
import { seasonConfig } from './index.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runHunt } from '../admin/cli.js';
import { openHuntStore } from './store.js';
import { spots } from './testkit.js';

const T = spots();
const NOBAN = { isBanned: () => null }; // nobody banned (the store refuses to rank without a ban check)
const SEASON_ENV = { SEASON_ID: 's1', SEASON_START: '2026-01-01T00:00:00Z', SEASON_END: '2027-01-01T00:00:00Z' };

function log(store, holder, s, ts, path, extra = {}) {
  store.q.pickAdd.run(holder, ts, s.id, s.kind, s.set ?? null, s.set ? s.piece : null, s.x, s.y, s.z, 's1', 1, 1, 1, extra.conn || 'aa#1', extra.ip || 'ip1', 'sess', JSON.stringify(path));
}

test('hunt-report: speed, after-teleport, impossible gap, many IP hashes, long session; hunt-exclude', async () => {
  const store = openHuntStore({ file: ':memory:' });
  store.seasonPut(seasonConfig(SEASON_ENV)); // the server stores its season on start; the CLI reads the stored one
  const h = store.account('QQQQQQQQQQQQ', 'Calm Otter 11');
  const [a, b, c, d] = T.spots.filter((s) => s.kind === 'leaf');
  const t0 = Date.parse('2026-06-01T09:00:00Z'); // 02:00 Reno: night
  const base = { distM: 30, ms: 10000, teleports: 0, spawns: 0, maxSpeed: 3.6, meanSpeed: 3, sinceJumpMs: null };
  log(store, h.id, a, t0, { ...base, spawns: 1, sinceJumpMs: 4000, lastJump: 'spawn' }, { ip: 'ip1' });
  log(store, h.id, b, t0 + 2000, { ...base, maxSpeed: 22 }, { ip: 'ip2' }); // fast, and far from a in 2 s
  log(store, h.id, c, t0 + 7 * 3600000, { ...base, teleports: 1, sinceJumpMs: 3000, lastJump: 'teleport' }, { ip: 'ip3' });
  log(store, h.id, d, t0 + 7 * 3600000 + 600000, base, { ip: 'ip3' });
  store.q.scorePut.run('s1', h.id, 4, t0, 0, null);
  const out = [];
  assert.equal(await runHunt('hunt-report', ['--pid', 'QQQQQQQQQQQQ'], { env: SEASON_ENV, out: (l) => out.push(l), huntStore: store }), 0);
  const text = out.join('\n');
  for (const f of ['AFTER-CONNECT', 'AFTER-TELEPORT', 'SPEED', 'many-ip-hashes=1', 'long-session=1', 'night=']) assert.ok(text.includes(f), `${f} in\n${text}`);
  if (Math.hypot(a.x - b.x, a.z - b.z) / 2 > 13.5) assert.ok(text.includes('IMPOSSIBLE-GAP'));
  assert.ok(text.includes('rank 1'));
  const out2 = [];
  await runHunt('hunt-report', ['--all-top', '5'], { env: SEASON_ENV, out: (l) => out2.push(l), huntStore: store });
  assert.ok(out2.join('\n').includes('QQQQQQQQQQQQ'));
  await runHunt('hunt-exclude', ['QQQQQQQQQQQQ', 'review'], { env: SEASON_ENV, out: () => {}, huntStore: store });
  assert.equal(store.standing('s1', 'points', NOBAN).top.length, 0);
  await runHunt('hunt-include', ['QQQQQQQQQQQQ'], { env: SEASON_ENV, out: () => {}, huntStore: store });
  assert.equal(store.standing('s1', 'points', NOBAN).top.length, 1);
  store.close();
});

test('hunt-spots prints every spot with its nearest named place', async () => {
  const out = [];
  assert.equal(await runHunt('hunt-spots', [], { env: {}, out: (l) => out.push(l) }), 0);
  assert.equal(out.length, T.spots.length + 2);
  assert.ok(out.some((l) => l.startsWith('feather-01') && l.includes('Mackay Stadium')));
});

// launch re-review (Codex, 8042c8b): the stored season decides; no ban data ranks nobody; --all-top prints finalists only
test('finalist queries: stored season wins over a stale shell; no ban store ranks nobody; --all-top lists ranked accounts only', async () => {
  const { chatBanCheck } = await import('./eligibility.js');
  const FIRST = { SEASON_ID: 'review', SEASON_START: '2026-01-01T00:00:00Z', SEASON_END: '2027-01-01T00:00:00Z', SEASON_RULE: 'first' };
  const store = openHuntStore({ file: ':memory:' });
  store.seasonPut(seasonConfig(FIRST));
  const h = store.account('RRRRRRRRRRRR', 'Quick Hare 12');
  store.q.scorePut.run('review', h.id, 100, Date.parse('2026-06-01T00:00:00Z'), 0, null); // 100 points, not complete
  const noBans = { activeSanction: () => null };
  const run = async (args, env) => { const out = []; const rc = await runHunt(args[0], args.slice(1), { env, out: (l) => out.push(l), huntStore: store, chatStore: noBans }); return { rc, text: out.join('\n') }; };
  // a stale shell that says "points" for the same season is refused instead of making the unfinished account rank 1
  const stale = await run(['hunt-report', '--pid', 'RRRRRRRRRRRR'], { ...FIRST, SEASON_RULE: 'points' });
  assert.equal(stale.rc, 2); assert.match(stale.text, /contradict the stored season/);
  const staleRule = await run(['hunt-standing', '--season', 'review'], { SEASON_RULE: 'points' });
  assert.equal(staleRule.rc, 2);
  for (const k of ['SEASON_START', 'SEASON_END']) {
    assert.equal((await run(['hunt-standing', '--season', 'review'], { [k]: '2030-01-01T00:00:00Z' })).rc, 2, `a lone contradictory ${k}`);
  }
  assert.equal((await run(['hunt-standing', '--season', 'review'], { SEASON_START: FIRST.SEASON_START })).rc, 0, 'a matching lone value is fine');
  // the stored rule: unfinished, so unranked everywhere
  const mine = await run(['hunt-report', '--pid', 'RRRRRRRRRRRR', '--season', 'review'], {});
  assert.equal(mine.rc, 0); assert.ok(!/rank 1/.test(mine.text), mine.text);
  const top = await run(['hunt-report', '--all-top', '1', '--season', 'review'], {});
  assert.equal(top.rc, 0); assert.ok(!top.text.includes('RRRRRRRRRRRR'), 'no finalists while nobody finished'); assert.match(top.text, /no accounts/);
  // an unknown season id is refused
  assert.equal((await run(['hunt-standing', '--season', 'nope'], {})).rc, 2);
  // no chat store: eligibility cannot be checked, nobody is ranked (scores stay)
  store.seasonPut(seasonConfig({ ...FIRST, SEASON_ID: 'pts', SEASON_RULE: 'points' }));
  store.q.scorePut.run('pts', h.id, 5, Date.parse('2026-06-01T00:00:00Z'), 0, null);
  assert.equal(store.standing('pts', 'points', { isBanned: chatBanCheck(noBans) }).top.length, 1);
  assert.equal(store.standing('pts', 'points', { isBanned: chatBanCheck(null) }).top.filter((r) => r.rank != null).length, 0);
  store.close();
});
