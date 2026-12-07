// mmo2 lane T, chat open: terms before the first code, terms stored with the account, writing needs the current
// terms, account deletion (self and admin tool; a mute or ban survives), reports from the game listed by the tool.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup } from './testkit.js';
import { run } from '../admin/cli.js';
import { TERMS_VERSION, AGE_LINE } from '../../shared/chat-terms.js';

const TERMS = { terms: TERMS_VERSION, age: true };
const cli = (store, ...args) => { const out = []; const code = run(args, { store, out: (l) => out.push(l), env: { USER: 'tester' } }); return { code, text: out.join('\n') }; };

test('terms: no code is sent before the terms, the privacy notice and the age line are accepted', async () => {
  const k = setup();
  try {
    const c = k.connect();
    for (const extra of [{}, { terms: TERMS_VERSION }, { age: true }, { terms: 'draft-1999-01-01', age: true }, { terms: TERMS_VERSION, age: 'yes' }]) {
      k.now.advance(61000);
      await k.send(c, { t: 'auth_start', email: 'a@unr.edu', ...extra });
      assert.equal(k.lastOf(c, 'auth').error, 'terms', JSON.stringify(extra));
    }
    assert.equal(k.mailer.sent.length, 0, 'no code mailed');
    await k.send(c, { t: 'auth_start', email: 'a@unr.edu', ...TERMS });
    assert.equal(k.lastOf(c, 'auth').state, 'code_sent');
    // the code step needs them too, and stores the accepted version with the account
    const code = k.mailer.last().code;
    await k.send(c, { t: 'auth_code', email: 'a@unr.edu', code });
    assert.equal(k.lastOf(c, 'auth').error, 'terms');
    await k.send(c, { t: 'auth_code', email: 'a@unr.edu', code, ...TERMS });
    const res = k.lastOf(c, 'auth');
    assert.equal(res.state, 'signed_in');
    assert.equal(res.account.terms, TERMS_VERSION);
    const row = k.store.q.accByPid.get(res.account.pid);
    assert.equal(row.terms_version, TERMS_VERSION);
    assert.ok(row.terms_ts > 0);
    assert.match(cli(k.store, 'account', row.pid).text, new RegExp(`terms=${TERMS_VERSION}`));
  } finally { k.close(); }
});

test('terms: the final texts carry the version the code checks; the only blanks left are the two owner lines', () => {
  for (const f of ['docs/chat/TERMS.md', 'docs/chat/PRIVACY.md']) {
    const text = readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
    assert.match(text, new RegExp(`^Version: ${TERMS_VERSION}$`, 'm'), f);
    assert.doesNotMatch(text, /DRAFT/, f);
    // [contact address] and [mail provider] are filled in by Can before chat goes live (docs/wave3b/chaton/GO-LIVE.md)
    const blanks = [...text.matchAll(/\[[^\]]*\]/g)].map((m) => m[0]).filter((b) => b !== '[contact address]' && b !== '[mail provider]');
    assert.deepEqual(blanks, [], f);
    // the sign-in dialog shows one '- ' line as one item (src/ui/chatmodals.js docEls): a bullet must not wrap
    assert.doesNotMatch(text, /^\s*- .*\n[ \t]+\S/m, f);
  }
});

test('terms: an account without the current terms cannot write until it accepts them (terms_accept)', async () => {
  const k = setup();
  try {
    const a = k.connect(), b = k.connect();
    await k.signIn(a); await k.signIn(b);
    const pid = k.lastOf(a, 'auth')?.account?.pid || [...k.chat._internals.byPid.keys()][0];
    // an account made before the terms (or before a new version)
    for (const p of k.chat._internals.byPid.keys()) k.store.q.accTerms.run(null, null, p);
    // the server's view of a live account follows the table on the next sign-in or accept: simulate an old session
    const old = k.connect({ auth: undefined });
    k.store.q.accTerms.run(null, null, pid);
    a.meta.s2.account.terms = null;
    k.take(a); k.take(b);
    await k.send(a, { t: 'chat', ch: 'campus', text: 'hello' });
    assert.equal(k.lastOf(a, 'err').code, 'terms_required');
    assert.equal(k.take(b, 'chat').length, 0, 'nothing delivered');
    await k.send(a, { t: 'terms_accept', terms: 'draft-1999-01-01', age: true });
    assert.equal(k.lastOf(a, 'err').code, 'invalid');
    await k.send(a, { t: 'terms_accept', ...TERMS });
    assert.equal(k.lastOf(a, 'auth').account.terms, TERMS_VERSION);
    k.now.advance(5000);
    await k.send(a, { t: 'chat', ch: 'campus', text: 'hello now' });
    assert.equal(k.take(b, 'chat').at(-1)?.text, 'hello now');
    // a guest cannot accept anything
    await k.send(old, { t: 'terms_accept', ...TERMS });
    assert.equal(k.lastOf(old, 'err').code, 'auth_required');
  } finally { k.close(); }
});

test('delete my account: account, sessions, blocks, lines and messages go; active session is signed out; a new sign-in is a new account', async () => {
  const k = setup();
  try {
    const a = k.connect(), a2 = k.connect(), b = k.connect();
    const ra = await k.signIn(a, 'del@unr.edu'); const rb = await k.signIn(b, 'other@unr.edu');
    const token = ra.token;
    const pid = ra.account.pid, other = rb.account.pid;
    // a second tab with the same session replaces the older tab (single-session newest-wins)
    const t2 = k.connect({ auth: token }); await k.send(t2, { t: 'history', ch: 'campus' });
    assert.deepEqual(k.lastOf(a, 'session_replaced'), { t: 'session_replaced' });
    assert.equal(a.closed, 'session_replaced');
    await k.send(t2, { t: 'chat', ch: 'campus', text: 'my line' });
    k.now.advance(3000);
    await k.send(t2, { t: 'pm', to: other, text: 'a private hello' });
    k.now.advance(3000);
    await k.send(b, { t: 'pm', to: pid, text: 'a reply' });
    await k.send(t2, { t: 'block', id: other });
    await k.send(b, { t: 'report', pid, reason: 'spam' });
    await k.send(t2, { t: 'report', pid: other, reason: 'other' });
    const count = (sql, ...p) => Number(k.store.db.prepare(sql).get(...p).n);
    assert.ok(count('SELECT COUNT(*) n FROM messages WHERE from_pid = ? OR to_pid = ?', pid, pid) >= 3);
    k.take(t2);
    await k.send(t2, { t: 'account_delete' });
    assert.equal(k.lastOf(t2, 'err').code, 'invalid', 'a confirm field is needed');
    await k.send(t2, { t: 'account_delete', confirm: 'delete' });
    const m = k.lastOf(t2, 'auth'); assert.equal(m.state, 'signed_out'); assert.equal(m.reason, 'deleted'); assert.equal(t2.meta.s2.account, null);
    assert.equal(k.store.q.accByPid.get(pid), undefined);
    assert.equal(count('SELECT COUNT(*) n FROM sessions WHERE pid = ?', pid), 0);
    assert.equal(count('SELECT COUNT(*) n FROM blocks WHERE owner = ? OR target = ?', pid, pid), 0);
    assert.equal(count('SELECT COUNT(*) n FROM messages WHERE from_pid = ? OR to_pid = ?', pid, pid), 0);
    assert.equal(count('SELECT COUNT(*) n FROM reports WHERE reporter_pid = ?', pid), 0, 'its pid is gone from the reports it filed');
    assert.equal(count('SELECT COUNT(*) n FROM reports WHERE target_pid = ?', pid), 1, 'a report about it stays for the moderators');
    assert.equal(count("SELECT COUNT(*) n FROM audit WHERE action = 'account_delete'"), 1);
    // the old token is dead; the same address makes a fresh account
    const back = k.connect({ auth: token });
    await new Promise((r) => setImmediate(r));
    assert.equal(back.meta.s2.account, null);
    k.now.advance(61000);
    const again = await k.signIn(k.connect(), 'del@unr.edu');
    assert.notEqual(again.account.pid, pid);
    // deleting needs an account
    const g = k.connect();
    await k.send(g, { t: 'account_delete', confirm: 'delete' });
    assert.equal(k.lastOf(g, 'err').code, 'auth_required');
  } finally { k.close(); }
});

test('delete while banned or muted: the mark stays, sign-in stays refused, a mute holds on the same account', async () => {
  const k = setup();
  try {
    const a = k.connect();
    const ra = await k.signIn(a, 'troll@unr.edu');
    const pid = ra.account.pid;
    assert.equal(cli(k.store, 'mute', pid, '7d', 'spam').code, 0);
    k.chat._internals.poll();
    await k.send(a, { t: 'account_delete', confirm: 'delete' });
    const mark = k.store.q.accByPid.get(pid);
    assert.ok(mark && mark.deleted > 0, 'row kept as a mark');
    assert.equal(mark.name, 'Deleted account');
    assert.ok(k.store.activeSanction('mute', pid), 'mute kept');
    // signing in again finds the same pid, still muted
    k.now.advance(61000);
    const c = k.connect();
    const r2 = await k.signIn(c, 'troll@unr.edu');
    assert.equal(r2.account.pid, pid);
    assert.notEqual(r2.account.name, 'Deleted account');
    await k.send(c, { t: 'chat', ch: 'campus', text: 'free at last' });
    assert.equal(k.lastOf(c, 'err').code, 'muted');
    // a ban: deleting through the admin tool, the address stays refused
    assert.equal(cli(k.store, 'ban', pid, 'perm', 'slurs').code, 0);
    assert.equal(cli(k.store, 'delete-account', pid).code, 2, '--yes is required');
    const del = cli(k.store, 'delete-account', pid, '--yes');
    assert.equal(del.code, 0); assert.match(del.text, /mark/);
    k.now.advance(61000);
    const d = k.connect();
    const sentBefore = k.mailer.sent.length;
    await k.send(d, { t: 'auth_start', email: 'troll@unr.edu', ...TERMS });
    assert.equal(k.lastOf(d, 'auth').state, 'code_sent', 'auth_start answers like a normal send (no ban oracle)');
    assert.equal(k.mailer.sent.length, sentBefore, 'no code mailed to banned mark');
    await k.send(d, { t: 'auth_code', email: 'troll@unr.edu', code: '123456', ...TERMS });
    assert.equal(k.lastOf(d, 'auth').state, 'error');
    assert.equal(d.meta?.s2?.account || null, null, 'banned mark cannot sign in');
  } finally { k.close(); }
});

test('admin delete-account signs the live connections out on the next poll', async () => {
  const k = setup();
  try {
    const a = k.connect(), b = k.connect();
    const ra = await k.signIn(a, 'gone@unr.edu'); await k.signIn(b);
    k.take(a); k.take(b);
    assert.equal(cli(k.store, 'delete-account', ra.account.pid, '--yes').code, 0);
    assert.equal(cli(k.store, 'delete-account', ra.account.pid, '--yes').code, 2, 'no such account the second time');
    k.chat._internals.poll();
    const m = k.lastOf(a, 'auth');
    assert.equal(m.state, 'signed_out'); assert.equal(m.reason, 'deleted');
    assert.equal(a.meta.s2.account, null);
    assert.equal(k.take(b, 'auth').length, 0, 'other accounts untouched');
    assert.ok(b.meta.s2.account);
    await k.send(a, { t: 'chat', ch: 'campus', text: 'still here?' });
    assert.equal(k.lastOf(a, 'err').code, 'auth_required');
  } finally { k.close(); }
});

test('moderation from the game: a report on a chat line and one from the person menu are listed by cli.js reports', async () => {
  const k = setup();
  try {
    const me = k.connect(), them = k.connect();
    await k.signIn(me); const rt = await k.signIn(them);
    await k.send(them, { t: 'chat', ch: 'campus', text: 'something nasty' });
    const line = k.lastOf(me, 'chat');
    // chat line: Report (src/ui/chat.js -> createReport: msgId)
    await k.send(me, { t: 'report', msgId: line.id, reason: 'harassment', note: 'line report' });
    const r1 = k.lastOf(me, 'reported');
    k.now.advance(1000);
    // person menu: Report (src/mmo/index.js -> hud.chat.reportPlayer(id, name, true): the live player id only)
    await k.send(me, { t: 'report', playerId: them.id, reason: 'spam', note: 'menu report' });
    const r2 = k.lastOf(me, 'reported');
    assert.ok(r1 && r2 && r2.id > r1.id);
    const list = cli(k.store, 'reports').text;
    assert.match(list, new RegExp(`#${r1.id} .*harassment target=${rt.account.pid}.*msg=${line.id}.*line report`));
    assert.match(list, new RegExp(`#${r2.id} .*spam target=${rt.account.pid}.*menu report`));
    assert.match(cli(k.store, 'show', String(r1.id)).text, />> #\d+ .*something nasty/);
  } finally { k.close(); }
});

test('review of #171: an admin deletion pending when another account deletes itself is still applied at once', async () => {
  const k = setup();
  try {
    const a = k.connect(), b = k.connect();
    const ra = await k.signIn(a, 'aa@unr.edu'); await k.signIn(b, 'bb@unr.edu');
    k.take(a); k.take(b);
    assert.equal(cli(k.store, 'delete-account', ra.account.pid, '--yes').code, 0); // no poll yet
    await k.send(b, { t: 'account_delete', confirm: 'delete' });
    assert.equal(k.lastOf(a, 'auth')?.state, 'signed_out', 'A is signed out on B’s deletion, not left for a skipped poll');
    assert.equal(a.meta.s2.account, null);
    k.chat._internals.poll(); // and the poll after it changes nothing
    assert.equal(a.meta.s2.account, null);
  } finally { k.close(); }
});

test('review of #171: a muted account deleted and signed in again before the poll: the old sessions are dropped, the new one stays', async () => {
  const k = setup();
  try {
    const a1 = k.connect();
    const r1 = await k.signIn(a1, 'mm@unr.edu');
    const a2 = k.connect({ auth: r1.token }); await new Promise((r) => setImmediate(r));
    assert.ok(a2.meta.s2.account);
    assert.equal(cli(k.store, 'mute', r1.account.pid, '7d').code, 0);
    assert.equal(cli(k.store, 'delete-account', r1.account.pid, '--yes').code, 0);
    k.now.advance(61000);
    const a3 = k.connect();
    const r3 = await k.signIn(a3, 'mm@unr.edu');
    assert.equal(r3.account.pid, r1.account.pid, 'the mark comes back while muted');
    k.chat._internals.poll();
    assert.equal(a1.meta.s2.account, null); assert.equal(a2.meta.s2.account, null);
    assert.ok(a3.meta.s2.account, 'the new session stays');
  } finally { k.close(); }
});

test('review of #171: a deleted account’s lines never enter a later report from another viewer', async () => {
  const k = setup();
  try {
    const a = k.connect(), b = k.connect(), c = k.connect();
    await k.signIn(a, 'gone2@unr.edu'); await k.signIn(b); const rc = await k.signIn(c);
    await k.send(a, { t: 'chat', ch: 'campus', text: 'my words, soon deleted' });
    assert.ok(k.take(b, 'chat').some((m) => m.text === 'my words, soon deleted'));
    await k.send(a, { t: 'account_delete', confirm: 'delete' });
    k.now.advance(1000);
    await k.send(b, { t: 'report', pid: rc.account.pid, reason: 'other' });
    const id = k.lastOf(b, 'reported').id;
    const ctx = k.store.db.prepare('SELECT context FROM reports WHERE id = ?').get(id).context;
    assert.doesNotMatch(ctx, /soon deleted/);
  } finally { k.close(); }
});

test('review of #171: a deletion mark is retired when its sanction ends (purge, or the next sign-in), blocks of it go too', async () => {
  const k = setup();
  try {
    const a = k.connect(), b = k.connect();
    const ra = await k.signIn(a, 'mark@unr.edu'); await k.signIn(b);
    await k.send(b, { t: 'block', id: ra.account.pid });
    k.store.addSanction('ban', ra.account.pid, k.now() + 2 * 3600000, 'test'); // on the test clock (the tool uses the real one)
    k.chat._internals.poll();
    const before = Number(k.store.getSetting('mod_seq'));
    assert.equal(cli(k.store, 'delete-account', ra.account.pid, '--yes').code, 0);
    assert.ok(Number(k.store.getSetting('mod_seq')) > before, 'the deletion told the server');
    const mark = k.store.q.accByPid.get(ra.account.pid);
    assert.ok(mark.deleted); assert.equal(mark.last_seen, null);
    assert.ok(k.store.q.blockHas.get(b.meta.s2.account.pid, ra.account.pid), 'blocks of it stay while the ban lasts');
    assert.equal(k.store.retireMarks(), 0, 'not while banned');
    k.now.advance(3 * 3600000); // the ban ended
    assert.equal(k.store.purge(30).marks, 1);
    assert.equal(k.store.q.accByPid.get(ra.account.pid), undefined);
    assert.equal(k.store.q.blockHas.get(b.meta.s2.account.pid, ra.account.pid), undefined);
    const again = await k.signIn(k.connect(), 'mark@unr.edu');
    assert.notEqual(again.account.pid, ra.account.pid, 'a new account');
    // a muted mark whose mute ended before any purge is retired at the next sign-in
    const c = k.connect(); const rc = await k.signIn(c, 'mute2@unr.edu');
    k.store.addSanction('mute', rc.account.pid, k.now() + 600000, 'test');
    await k.send(c, { t: 'account_delete', confirm: 'delete' });
    k.now.advance(3600000);
    const back = await k.signIn(k.connect(), 'mute2@unr.edu');
    assert.notEqual(back.account.pid, rc.account.pid);
  } finally { k.close(); }
});

test('review of #171 round 2: an admin deletion of an offline account drops its cached last lines; sign-in on a mark is decided under the lock', async () => {
  const k = setup();
  try {
    const a = k.connect();
    const ra = await k.signIn(a, 'offline@unr.edu');
    await k.send(a, { t: 'chat', ch: 'campus', text: 'remember me' });
    assert.ok(k.chat._internals.recent.has(ra.account.pid));
    k.leave(a);
    assert.equal(cli(k.store, 'delete-account', ra.account.pid, '--yes').code, 0);
    k.chat._internals.poll();
    assert.equal(k.chat._internals.recent.has(ra.account.pid), false, 'the normalized text is gone');
    assert.equal(k.chat._internals.chatBuckets.has(ra.account.pid), false);
    // reviveOrRetire: revived under a live mute, retired without one, untouched for a normal account
    const b = k.connect(); const rb = await k.signIn(b, 'rr@unr.edu');
    k.store.addSanction('mute', rb.account.pid, k.now() + 600000, 'test');
    await k.send(b, { t: 'account_delete', confirm: 'delete' });
    assert.equal(k.store.reviveOrRetire(rb.account.pid, 'Fresh Name 1'), 'revived');
    assert.equal(k.store.q.accByPid.get(rb.account.pid).deleted, null);
    const c = k.connect(); const rc = await k.signIn(c, 'rr2@unr.edu');
    k.store.addSanction('mute', rc.account.pid, k.now() + 600000, 'test');
    await k.send(c, { t: 'account_delete', confirm: 'delete' });
    k.now.advance(3600000);
    assert.equal(k.store.reviveOrRetire(rc.account.pid, 'X Y 1'), 'retired');
    assert.equal(k.store.q.accByPid.get(rc.account.pid), undefined);
  } finally { k.close(); }
});

test('review of #171 round 2 (Neon): a ban pending when another player deletes itself still kicks the banned socket; a deleted mark takes no settings or PMs', async () => {
  const k = setup();
  try {
    const a = k.connect(), c = k.connect(), d = k.connect();
    const ra = await k.signIn(a, 'tobeban@unr.edu'); await k.signIn(c, 'selfdel@unr.edu'); const rd = await k.signIn(d, 'other@unr.edu');
    assert.equal(cli(k.store, 'ban', ra.account.pid, 'perm', 'test').code, 0); // no poll yet
    await k.send(c, { t: 'account_delete', confirm: 'delete' });
    assert.ok(k.hub.kicked.some((x) => x.id === a.id && x.code === 'banned'), 'the banned socket is kicked, not left as a guest');
    // a muted account deleted by the tool sends pm_pref before the poll: the mark is not changed, no PM lands on it
    const m = k.connect(); const rm = await k.signIn(m, 'muted@unr.edu');
    await k.send(m, { t: 'pm_pref', from: 'nobody' });
    k.store.addSanction('mute', rm.account.pid, k.now() + 600000, 'test');
    assert.equal(cli(k.store, 'delete-account', rm.account.pid, '--yes').code, 0);
    await k.send(m, { t: 'pm_pref', from: 'everyone' });
    assert.equal(k.store.q.accByPid.get(rm.account.pid).pm_pref, 'nobody', 'the mark keeps its settings');
    assert.equal(m.meta.s2.account, null, 'and the socket is signed out');
    k.store.q.accPmPref.run('everyone', rm.account.pid); // even if a mark said everyone
    k.now.advance(5000);
    await k.send(d, { t: 'pm', to: rm.account.pid, text: 'to a mark' });
    assert.equal(k.lastOf(d, 'err').code, 'pm_refused');
    assert.equal(Number(k.store.db.prepare('SELECT COUNT(*) n FROM messages WHERE to_pid = ?').get(rm.account.pid).n), 0);
    void rd;
  } finally { k.close(); }
});

test('v2 18+ terms: TERMS.md, PRIVACY.md and shared/chat-terms.js require 18+, drop 13+ wording, and bump past v1', () => {
  assert.notEqual(TERMS_VERSION, 'v1-2026-12-05', 'version bumped past v1');
  assert.equal(TERMS_VERSION, 'v2-2026-12-07c');
  assert.equal(AGE_LINE, 'I am 18 or older.');
  const terms = readFileSync(new URL('../../docs/chat/TERMS.md', import.meta.url), 'utf8');
  const privacy = readFileSync(new URL('../../docs/chat/PRIVACY.md', import.meta.url), 'utf8');
  for (const [name, text] of [['TERMS.md', terms], ['PRIVACY.md', privacy]]) {
    assert.match(text, new RegExp(`^Version: ${TERMS_VERSION}$`, 'm'), `${name} carries current version`);
    assert.match(text, /\b18 or older\b/, `${name} requires 18 or older`);
    assert.doesNotMatch(text, /\b13 or older\b|\b13[-–]17\b|\bminor\b/i, `${name} has no 13+/minor wording`);
  }
  assert.match(terms, /30 minutes/i, 'TERMS.md states 30-minute whisper wait');
  assert.match(terms, /Wolf Bucks.*no real-world cash value/is, 'TERMS.md states Wolf Bucks have no cash value');
  assert.match(privacy, /treasure-hunt finds.*random token in your browser.*60 days.*move to your account/i, 'PRIVACY.md discloses 60-day guest treasure-hunt bag retention');
  assert.match(privacy, /welcome perk is kept indefinitely while the game runs so the perk cannot be claimed twice/i, 'PRIVACY.md table states indefinite claim-hash retention');
  assert.match(privacy, /keyed hash of that UNR address, kept indefinitely while the game runs so deleting an account cannot claim the welcome perk twice/i, 'PRIVACY.md deletion section states indefinite claim-hash retention');
});

test('v1 -> v2 upgrade: existing v1 UNR account is asked to accept v2 once and keeps name, UNR badge and welcome perk', async () => {
  const k = setup({ CHAT_ENABLED: '1', PM_ENABLED: '1', OPEN_SIGNUP: '1', VERIFIED_BADGE: '1', STUDENT_GATE: '1' });
  try {
    const a = k.connect(), b = k.connect();
    const ra = await k.signIn(a, 'connor@unr.edu');
    await k.signIn(b, 'peer@gmail.com');
    const pid = ra.account.pid;
    // Simulate a pre-existing live UNR account that accepted v1 (e.g. Connor Tucker)
    k.store.db.prepare('UPDATE accounts SET name = ?, terms_version = ?, unr = 1, unr_welcome_pending = 1, unr_welcome_granted = 1 WHERE pid = ?')
      .run('Connor Tucker', 'v1-2026-12-05', pid);
    // Resume session on a fresh connection with the saved token (as an existing browser does after release)
    const resumed = k.connect({ auth: ra.token });
    await new Promise((r) => setImmediate(r));
    const authRes = k.lastOf(resumed, 'auth');
    assert.equal(authRes.state, 'signed_in');
    assert.equal(authRes.account.name, 'Connor Tucker');
    assert.equal(authRes.account.terms, 'v1-2026-12-05');
    assert.equal(authRes.account.unr, true);
    assert.equal(authRes.account.unrWelcome, true);
    // Writing before accepting v2 triggers terms_required once
    k.take(resumed); k.take(b);
    await k.send(resumed, { t: 'chat', ch: 'campus', text: 'before v2' });
    assert.equal(k.lastOf(resumed, 'err').code, 'terms_required');
    assert.equal(k.take(b, 'chat').length, 0);
    // Old v1 version is rejected
    await k.send(resumed, { t: 'terms_accept', terms: 'v1-2026-12-05', age: true });
    assert.equal(k.lastOf(resumed, 'err').code, 'invalid');
    // Accepting v2 succeeds once and preserves account identity, UNR status and welcome flag
    await k.send(resumed, { t: 'terms_accept', terms: TERMS_VERSION, age: true });
    const accepted = k.lastOf(resumed, 'auth');
    assert.equal(accepted.state, 'signed_in');
    assert.equal(accepted.account.pid, pid);
    assert.equal(accepted.account.name, 'Connor Tucker');
    assert.equal(accepted.account.terms, TERMS_VERSION);
    assert.equal(accepted.account.unr, true);
    assert.equal(accepted.account.unrWelcome, true);
    // Writing now works without prompting again, and a later resumed session still has v2
    k.now.advance(5000);
    await k.send(resumed, { t: 'chat', ch: 'campus', text: 'after v2' });
    assert.equal(k.take(b, 'chat').at(-1)?.text, 'after v2');
    const later = k.connect({ auth: ra.token });
    await new Promise((r) => setImmediate(r));
    assert.equal(k.lastOf(later, 'auth').account.terms, TERMS_VERSION);
  } finally { k.close(); }
});
