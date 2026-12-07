// Regression tests for the cross-family security review of server/chat (one block per finding, numbered as in
// the review). See docs/SAFETY.md "Abuse cases tested".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { mkdtempSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup, tick } from './testkit.js';
import { cleanChatText, loadFilter, termPattern, compileList } from './text.js';
import { smtpSend } from './mail.js';
import { openStore, dataDir } from './store.js';
import { run } from '../admin/cli.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';
const TERMS = { terms: TERMS_VERSION, age: true };

// ---- 1 CRITICAL: ReDoS in the word filter ----
// Budget: catastrophic backtracking on a 200-character line costs seconds; a clean line costs well under 1 ms on an idle
// machine. 20 ms on the BEST run of a line keeps that gap. A busy host can slow every one of a few back-to-back runs
// (20.41 ms seen twice in review), so a line over budget is measured again, up to 40 runs with a short pause between
// the later ones; a line that stays at 250 ms or more for 3 runs is backtracking and fails at once (no retry hides it).
test('#1 word filter: unambiguous patterns, every adversarial 200-char line cleans in < 20 ms', () => {
  assert.equal(termPattern('boobs'), 'b+o{2,}b+s+');
  assert.equal(termPattern('nigger'), 'n+i+g{2,}e+r+');
  const m = loadFilter();
  assert.ok(!/\)\*/.test(m.whole.source), 'no repeated alternation in the whole-word matcher');
  assert.ok(!/(\w)\+\1\+/.test(m.whole.source), 'no x+x+ runs');
  // the masking still works for the inflections the list promises
  for (const w of ['boobs', 'booobs', 'retarded', 'retards', 'retarding', 'niggers', 'faggotz', 'chinks', 'tits']) {
    assert.ok(cleanChatText(w).flags?.includes('filter'), w);
  }
  for (const w of ['bobs', 'scunthorpe', 'classic', 'cocktail party', 'title', 'analysis']) {
    assert.ok(!cleanChatText(w).flags?.includes('filter'), w);
  }

  const cases = [];
  const entries = ['boobs', 'retard', 'niggah', 'chink', 'gook', 'titties', 'pedophile', 'faggot', 'spic', 'kys'];
  const tails = ['ers', 'er', 's', 'z', 'ed', 'ing', 'ings', 'o', 'e', 'x', '.', ' s', 'ss', 'erss'];
  for (const w of entries) for (const t of tails) {
    let s = w; while (s.length < 199) s += t;
    cases.push(s.slice(0, 199) + '!', s.slice(0, 200));
  }
  // the reviewer's payload: an entry, k copies of "ers", a mismatch
  for (const k of [20, 40, 60]) cases.push('boobs' + 'ers'.repeat(k) + 'x');
  const parts = ['boobs', 'nigger', 'retard', 'ers', 'er', 's', 'ing', 'o', 'oo', '.', 'a.', 'x.', '1 ', '@', '-', ' dot ', ' ', '.com', 'f u c k ', 'n i g ', 'g o o k ', 'z'];
  let seed = 12345; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let i = 0; i < 400; i++) { let s = ''; while (s.length < 200) s += parts[rnd(parts.length)]; cases.push(s.slice(0, 200)); }
  for (const c of ['a'.repeat(200), 'a.'.repeat(100), 'a '.repeat(100), '1 '.repeat(100), 'o'.repeat(199) + 'x', 's'.repeat(200),
    'n i g g e r '.repeat(16).slice(0, 200), ('x'.repeat(30) + '@').repeat(6), '1-'.repeat(100), 'www.'.repeat(50)]) cases.push(c);

  cleanChatText('warm up');
  const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  let worst = 0, worstCase = '';
  for (const s of cases) {
    // the best run: a GC pause or a busy host is not backtracking
    let best = Infinity;
    for (let r = 0; r < 40 && best >= 20; r++) {
      if (r >= 5) pause(5); // still over budget after 5 back-to-back runs: let the host's load pass between tries
      const t0 = performance.now(); cleanChatText(s); best = Math.min(best, performance.now() - t0);
      if (r >= 2 && best >= 250) break; // backtracking: every run costs this much
    }
    if (best > worst) { worst = best; worstCase = s; }
  }
  assert.ok(cases.length >= 500);
  assert.ok(worst < 20, `worst ${worst.toFixed(2)} ms on ${JSON.stringify(worstCase.slice(0, 60))}`);
});

test('#1 a custom list with doubled letters and an "s" ending stays linear', () => {
  const m = compileList(['aaaaas', 'sss', 'bb bb']);
  const t0 = performance.now();
  for (let i = 0; i < 50; i++) { m.whole.test('a'.repeat(100) + 's'.repeat(99) + 'x'); m.phrases[0][0].test('b'.repeat(199) + 'x'); }
  assert.ok(performance.now() - t0 < 50);
});

// ---- 4 HIGH: report framing (ban-ip --report must hit the author, never a bystander) ----
test('#4 report: msgId of A plus playerId of unrelated B is refused; the IP hash always comes from the author', async () => {
  const k = setup();
  try {
    const me = k.connect({ ip: '10.0.0.1' }); const a = k.connect({ ip: '198.51.100.7' }); const b = k.connect({ ip: '203.0.113.9' });
    await k.signIn(me); await k.signIn(a); await k.signIn(b);
    await k.send(a, { t: 'chat', ch: 'campus', text: 'something rude' });
    const line = k.lastOf(me, 'chat');
    const count = () => Number(k.store.db.prepare('SELECT COUNT(*) n FROM reports').get().n);

    await k.send(me, { t: 'report', msgId: line.id, playerId: b.id, reason: 'harassment' });
    assert.equal(k.lastOf(me, 'err').code, 'invalid'); assert.equal(count(), 0); k.take(me);
    await k.send(me, { t: 'report', pid: a.account.pid, playerId: b.id, reason: 'harassment' });
    assert.equal(k.lastOf(me, 'err').code, 'invalid'); assert.equal(count(), 0); k.take(me);
    await k.send(me, { t: 'report', msgId: line.id, pid: b.account.pid, reason: 'harassment' });
    assert.equal(k.lastOf(me, 'err').code, 'invalid'); assert.equal(count(), 0); k.take(me);

    const aIp = k.chat._internals.hasher.ip('198.51.100.7');
    for (const extra of [{ msgId: line.id }, { msgId: line.id, playerId: a.id }, { pid: a.account.pid }, { pid: a.account.pid, playerId: a.id }]) {
      k.now.advance(1000);
      await k.send(me, { t: 'report', reason: 'harassment', ...extra });
      const row = k.store.db.prepare('SELECT * FROM reports WHERE id = ?').get(k.lastOf(me, 'reported').id);
      assert.equal(row.target_pid, a.account.pid, JSON.stringify(extra));
      assert.equal(row.target_ip_hash, aIp, JSON.stringify(extra));
      k.take(me);
    }
    // offline author: stored last_ip_hash, not some other socket
    k.leave(a);
    await k.send(me, { t: 'report', msgId: line.id, reason: 'spam' });
    assert.equal(k.store.db.prepare('SELECT target_ip_hash h FROM reports WHERE id = ?').get(k.lastOf(me, 'reported').id).h, aIp);
    // reporting yourself is refused
    k.take(me);
    await k.send(me, { t: 'report', pid: me.account.pid, reason: 'spam' });
    assert.equal(k.lastOf(me, 'err').code, 'invalid');
  } finally { k.close(); }
});

// ---- 5 MEDIUM: SMTP credentials never in errors ----
function scriptedSmtp(onLine) {
  const server = net.createServer((sock) => {
    let buf = '';
    const w = (l) => sock.write(l + '\r\n');
    sock.on('data', (d) => {
      buf += d.toString();
      let i; while ((i = buf.indexOf('\r\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2); onLine(l, w, sock); }
    });
    sock.on('error', () => {});
    w('220 fake ESMTP');
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, port: server.address().port })));
}
const smtpCfg = (port, over = {}) => ({ host: '127.0.0.1', port, secure: false, requireTls: false, user: 'mailbot@unr.edu', pass: 'Sup3rS3cretPa55', from: 'noreply@unr.edu', helo: 'test', timeoutMs: 3000, subject: 's', rejectUnauthorized: false, ...over });

test('#5 smtp: a refused AUTH LOGIN user or password never puts the credential (or its base64) in the error', async () => {
  for (const failAt of ['user', 'pass', 'plain']) {
    let step = 0;
    const f = await scriptedSmtp((l, w) => {
      const up = l.toUpperCase();
      if (up.startsWith('EHLO')) return w(failAt === 'plain' ? '250-fake\r\n250 AUTH PLAIN' : '250-fake\r\n250 AUTH LOGIN');
      if (up.startsWith('AUTH PLAIN')) return w('535 no');
      if (up === 'AUTH LOGIN') { step = 1; return w('334 VXNlcm5hbWU6'); }
      if (step === 1) { step = 2; return w(failAt === 'user' ? '535 no' : '334 UGFzc3dvcmQ6'); }
      if (step === 2) { step = 0; return w('535 no'); }
      w('500 ?');
    });
    try {
      const cfg = smtpCfg(f.port);
      const e = await smtpSend(cfg, 'a@unr.edu', 'x').catch((x) => x);
      assert.ok(e instanceof Error, failAt);
      const msg = String(e.message);
      for (const secret of [cfg.user, cfg.pass, Buffer.from(cfg.user).toString('base64'), Buffer.from(cfg.pass).toString('base64'),
        Buffer.from(`\0${cfg.user}\0${cfg.pass}`).toString('base64')]) assert.ok(!msg.includes(secret), `${failAt}: ${msg}`);
      assert.match(msg, /AUTH/);
    } finally { f.server.close(); }
  }
});

// ---- 9 MEDIUM: STARTTLS response injection ----
test('#9 smtp: bytes sent after the STARTTLS 220 (before the handshake) abort the session', async () => {
  const f = await scriptedSmtp((l, w) => {
    const up = l.toUpperCase();
    if (up.startsWith('EHLO')) return w('250-fake\r\n250-STARTTLS\r\n250 AUTH PLAIN');
    if (up === 'STARTTLS') return w('220 go\r\n250-injected\r\n250 AUTH PLAIN'); // one write, pre-TLS
    w('500 ?');
  });
  try {
    const e = await smtpSend(smtpCfg(f.port, { requireTls: true }), 'a@unr.edu', 'x').catch((x) => x);
    assert.ok(e instanceof Error);
    assert.match(e.message, /after STARTTLS/);
  } finally { f.server.close(); }
});

// ---- 6 MEDIUM: single-session replaces older tab; auth_logout revokes only the active token, not other stored sessions ----
test('#6 auth_logout revokes the active session token without revoking other sessions; newer tab replaces older', async () => {
  const k = setup();
  try {
    const a = k.connect();
    const res = await k.signIn(a);
    const other = k.connect();
    const resOther = await k.signIn(other, `user${a.id}@unr.edu`); // same account, second stored session (replaces a)
    assert.deepEqual(k.lastOf(a, 'session_replaced'), { t: 'session_replaced' });
    assert.equal(a.closed, 'session_replaced');
    const b = k.connect({ auth: res.token }); await tick(); // takes session back with res.token (replaces other)
    assert.deepEqual(k.lastOf(other, 'session_replaced'), { t: 'session_replaced' });
    assert.equal(other.closed, 'session_replaced');
    assert.equal(b.account.pid, res.account.pid);
    k.take(b);
    await k.send(b, { t: 'auth_logout' });
    assert.equal(k.lastOf(b, 'auth')?.state, 'signed_out');
    assert.equal(b.account, null);
    k.now.advance(5000);
    await k.send(b, { t: 'chat', ch: 'campus', text: 'still here?' });
    assert.equal(k.lastOf(b, 'err').code, 'auth_required');
    assert.equal(k.chat._internals.auth.resolve(res.token), null, 'logged-out token is revoked');
    assert.equal(k.chat._internals.auth.resolve(resOther.token)?.pid, res.account.pid, 'a different stored session token stays valid');
  } finally { k.close(); }
});

// ---- 7 MEDIUM: ring reset across accounts, no third-party PMs in a campus report ----
test('#7 report context: no lines from a previous account on the socket, no PMs with third parties', async () => {
  const k = setup();
  try {
    const s = k.connect(); const x = k.connect({ ip: '10.0.0.2' }); const y = k.connect({ ip: '10.0.0.3' });
    await k.signIn(s, 'first@unr.edu'); await k.signIn(x); await k.signIn(y);
    await k.send(x, { t: 'pm', to: s.account.pid, text: 'private to first account' });
    assert.equal(k.lastOf(s, 'pm').text, 'private to first account');
    await k.send(s, { t: 'auth_logout' });
    await k.signIn(s, 'second@unr.edu');
    k.now.advance(3000);
    await k.send(y, { t: 'chat', ch: 'campus', text: 'campus line by y' });
    await k.send(s, { t: 'report', msgId: k.lastOf(s, 'chat').id, reason: 'spam' });
    let ctx = JSON.parse(k.store.db.prepare('SELECT context FROM reports WHERE id = ?').get(k.lastOf(s, 'reported').id).context);
    assert.ok(!JSON.stringify(ctx).includes('private to first account'), 'previous account\'s PM leaked');

    // same account: a PM with x (third party) is not attached to a report about y's campus line
    k.now.advance(3000);
    await k.send(x, { t: 'pm', to: s.account.pid, text: 'secret with x' });
    k.now.advance(3000);
    await k.send(y, { t: 'chat', ch: 'campus', text: 'another by y' });
    k.now.advance(1000);
    await k.send(s, { t: 'report', msgId: k.lastOf(s, 'chat').id, reason: 'spam' });
    ctx = JSON.parse(k.store.db.prepare('SELECT context FROM reports WHERE id = ?').get(k.lastOf(s, 'reported').id).context);
    assert.ok(!ctx.seen.some((l) => l.text === 'secret with x'));
    assert.ok(ctx.seen.some((l) => l.text === 'another by y'));
    // a report about x keeps the PMs with x
    k.now.advance(1000);
    await k.send(s, { t: 'report', pid: x.account.pid, reason: 'harassment' });
    ctx = JSON.parse(k.store.db.prepare('SELECT context FROM reports WHERE id = ?').get(k.lastOf(s, 'reported').id).context);
    assert.ok(ctx.seen.some((l) => l.text === 'secret with x'));
  } finally { k.close(); }
});

// ---- 8 MEDIUM: variation selectors and 1-char domains ----
test('#8 links and phone numbers: variation selectors and one-letter domains do not bypass stripping', () => {
  const r = cleanChatText('visit evil.c︀om or x.com/phish call 7︀7︀5-5︀5︀5-1︀2︀3︀4');
  assert.ok(r.ok);
  assert.ok(!/evil|x\.com|\d{3}/.test(r.text), r.text);
  assert.deepEqual(r.flags.sort(), ['link', 'phone']);
  for (const t of ['t.me/abc', 'x . com', 'a.co', 'q\u{E0100}.io', 'x dot com', 'go to 1.gg now']) assert.ok(cleanChatText(t).flags?.includes('link'), t);
  for (const t of ['see you at 9 a.m', 'e.g. this', 'the U.S. team', 'Mr. Smith', 'i.e. nope', 'ok. Me too']) assert.ok(!cleanChatText(t).flags?.includes('link'), t);
  assert.equal(cleanChatText('️️').code, 'empty');
});

// ---- 10 LOW: empty PM is no block oracle ----
test('#10 an empty or too-long PM answers the same whether the receiver blocked you, refuses PMs or accepts', async () => {
  const k = setup();
  try {
    const me = k.connect(); const open = k.connect({ ip: '10.0.0.2' }); const blocker = k.connect({ ip: '10.0.0.3' }); const closed = k.connect({ ip: '10.0.0.4' });
    for (const c of [me, open, blocker, closed]) await k.signIn(c);
    await k.send(blocker, { t: 'block', id: me.account.pid });
    await k.send(closed, { t: 'pm_pref', from: 'nobody' });
    for (const text of ['', '   ', '​', 'x'.repeat(500)]) {
      const codes = [];
      for (const to of [open, blocker, closed]) { k.take(me); k.now.advance(3000); await k.send(me, { t: 'pm', to: to.account.pid, text }); codes.push(k.lastOf(me, 'err')?.code); }
      assert.equal(new Set(codes).size, 1, `${JSON.stringify(text.slice(0, 5))}: ${codes}`);
      assert.notEqual(codes[0], 'pm_refused');
    }
    // a refused PM does not make the same text a "duplicate" for the next receiver
    k.take(me); k.now.advance(3000);
    await k.send(me, { t: 'pm', to: blocker.account.pid, text: 'hello there' });
    assert.equal(k.lastOf(me, 'err').code, 'pm_refused');
    k.take(me); k.now.advance(3000);
    await k.send(me, { t: 'pm', to: open.account.pid, text: 'hello there' });
    assert.equal(k.lastOf(open, 'pm')?.text, 'hello there');
  } finally { k.close(); }
});

// ---- 11 LOW: guests, probing, quota ----
test('#11 reports: guests only on players, ids must exist, not_found and logout do not give free quota', async () => {
  const k = setup();
  try {
    const guest = k.connect({ ip: '10.0.0.9' }); const a = k.connect({ ip: '10.0.0.2' }); const me = k.connect();
    await k.signIn(a); await k.signIn(me);
    await k.send(a, { t: 'chat', ch: 'campus', text: 'hi all' });
    const line = k.lastOf(me, 'chat');
    await k.send(guest, { t: 'report', msgId: line.id, reason: 'spam' });
    assert.equal(k.lastOf(guest, 'err').code, 'auth_required'); k.take(guest);
    await k.send(guest, { t: 'report', pid: a.account.pid, reason: 'spam' });
    assert.equal(k.lastOf(guest, 'err').code, 'auth_required'); k.take(guest);
    await k.send(guest, { t: 'report', playerId: a.id, reason: 'cheating' });
    assert.ok(k.lastOf(guest, 'reported'), 'guests may report a player');
    const g = k.store.db.prepare('SELECT * FROM reports WHERE id = ?').get(k.lastOf(guest, 'reported').id);
    assert.equal(g.reporter_pid, null); assert.equal(g.target_pid, a.account.pid);

    // unknown pid -> not_found, and probing counts against the hourly quota (10)
    let codes = [];
    for (let i = 0; i < 12; i++) { k.take(me); k.now.advance(600); await k.send(me, { t: 'report', pid: `ZZZZZZZZZZ${String(i).padStart(2, '0')}`, reason: 'spam' }); codes.push(k.lastOf(me, 'err')?.code); }
    assert.equal(codes.filter((c) => c === 'not_found').length, 10);
    assert.equal(codes.filter((c) => c === 'rate').length, 2);
    // signing out and in with another account on the same IP gives no fresh quota
    await k.send(me, { t: 'auth_logout' });
    await k.signIn(me, 'fresh@unr.edu');
    k.take(me);
    await k.send(me, { t: 'report', pid: a.account.pid, reason: 'spam' });
    assert.equal(k.lastOf(me, 'err')?.code, 'rate');
  } finally { k.close(); }
});

// ---- suspicions: banned-address probes do not reveal 'banned' and still cost IP quota; idle per-account state is pruned ----
test('banned-address probes return code_sent without mailing and still count against the per-IP send quota', async () => {
  const k = setup();
  try {
    const cap = k.chat._internals.cfg.maxSendsPerIpHour;
    const bannedEmails = [];
    for (let i = 0; i < cap + 3; i++) {
      const a = k.connect({ ip: `10.8.${Math.floor(i / 200)}.${(i % 200) + 1}` });
      const email = `banned${i}@unr.edu`;
      await k.signIn(a, email);
      k.store.addSanction('ban', a.account.pid, Date.now() + 1e12, 'test');
      bannedEmails.push(email);
    }
    const mailsBefore = k.mailer.sent.length;
    const p = k.connect({ ip: '10.9.9.9' });
    const replies = [];
    for (const email of bannedEmails) {
      k.now.advance(1000);
      await k.send(p, { t: 'auth_start', ...TERMS, email });
      replies.push(k.lastOf(p, 'auth'));
      k.take(p);
    }
    assert.equal(k.mailer.sent.length, mailsBefore, 'no email is sent for banned addresses');
    assert.equal(replies.filter((r) => r?.error === 'banned').length, 0, 'auth_start must not reveal banned');
    assert.equal(replies.slice(0, cap).filter((r) => r?.state === 'code_sent').length, cap);
    assert.ok(replies.slice(cap).every((r) => r?.error === 'rate'), replies.map((r) => r?.error || r?.state).join(','));
  } finally { k.close(); }
});

test('hourly purge forgets rate, duplicate and flood state of accounts that are offline', async () => {
  const k = setup();
  try {
    const a = k.connect(); const b = k.connect({ ip: '10.0.0.2' });
    await k.signIn(a); await k.signIn(b);
    await k.send(a, { t: 'chat', ch: 'campus', text: 'one' });
    await k.send(b, { t: 'chat', ch: 'campus', text: 'two' });
    const { chatBuckets, recent, purge } = k.chat._internals;
    assert.equal(chatBuckets.size, 2); assert.equal(recent.size, 2);
    k.leave(a);
    purge();
    assert.deepEqual([...chatBuckets.keys()], [b.account.pid]);
    assert.deepEqual([...recent.keys()], [b.account.pid]);
  } finally { k.close(); }
});

// ---- 13 LOW: file modes; DATA_DIR resolved like server/core ----
test('#13 DATA_DIR is 0700, chat.sqlite and its -wal/-shm are 0600; relative DATA_DIR resolves against the repo root', () => {
  const root = mkdtempSync(join(tmpdir(), 's2-perm-'));
  const dir = join(root, 'data');
  const old = process.umask(0o022);
  try {
    const store = openStore({ env: { DATA_DIR: dir } });
    store.q.setSetting.run('k', 'v', 1);
    const mode = (f) => statSync(f).mode & 0o777;
    assert.equal(mode(dir), 0o700);
    for (const f of ['chat.sqlite', 'chat.sqlite-wal', 'chat.sqlite-shm']) if (existsSync(join(dir, f))) assert.equal(mode(join(dir, f)), 0o600, f);
    assert.ok(existsSync(join(dir, 'chat.sqlite-wal')));
    store.close();
  } finally { process.umask(old); rmSync(root, { recursive: true, force: true }); }
  const repo = fileURLToPath(new URL('../../', import.meta.url));
  assert.equal(dataDir({ DATA_DIR: 'server/data' }), join(repo, 'server/data'));
  assert.equal(dataDir({}), join(repo, 'server/data'));
  assert.equal(dataDir({ DATA_DIR: '/var/x' }), '/var/x');
});

// ---- 15 (CLI part): --limit validation ----
test('#15 cli: --limit must be a whole number 1..1000 (exit 2 otherwise)', () => {
  const store = openStore({ file: ':memory:', env: {} });
  try {
    const cli = (...args) => run(args, { store, out: () => {}, env: { USER: 't' } });
    for (const cmd of ['log', 'reports']) {
      for (const bad of ['0', '-5', 'abc', '1001', '1.5', '1e3', '', '99999']) assert.equal(cli(cmd, '--limit', bad), 2, `${cmd} --limit ${bad}`);
      for (const ok of ['1', '50', '1000']) assert.equal(cli(cmd, '--limit', ok), 0, `${cmd} --limit ${ok}`);
      assert.equal(cli(cmd), 0);
    }
  } finally { store.close(); }
});
