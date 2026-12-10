// node --test server/  (S2: chat, PMs, sign-in, safety)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './testkit.js';
import { BANNER } from './index.js';
import { CHAT_MAX_LEN } from '../../shared/protocol.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';
const TERMS = { terms: TERMS_VERSION, age: true };

const S2_TYPES = ['chat', 'pm', 'block', 'unblock', 'mute_self', 'report', 'auth_start', 'auth_code', 'auth_logout', 'pm_pref', 'history', 'terms_accept', 'account_delete', 'unr_verify_start', 'unr_verify_code'];

test('off by default: features false and every S2 message answers disabled', async () => {
  const k = setup({});
  try {
    assert.deepEqual(k.chat.features(), { chat: false, pm: false, stream: false, auth: false });
    assert.deepEqual(k.chat.handles.sort(), [...S2_TYPES].sort());
    const c = k.connect();
    for (const t of S2_TYPES) {
      k.take(c);
      await k.send(c, { t, ch: 'campus', text: 'hi', email: 'a@unr.edu', code: '123456', to: 'x', from: 'nobody', reason: 'spam', playerId: 1, on: true, id: 'x' });
      const got = k.take(c);
      assert.equal(got.length, 1, t);
      assert.equal(got[0].t, 'err'); assert.equal(got[0].code, 'disabled', t);
    }
    assert.equal(k.mailer.sent.length, 0, 'no code mailed while off');
  } finally { k.close(); }
});

test('runtime switch through the settings table: on, banner, off again', async () => {
  const k = setup({});
  try {
    const a = k.connect();
    k.store.setSetting('chat_override', '1');
    k.chat._internals.poll();
    assert.deepEqual(k.chat.features(), { chat: true, pm: false, stream: false, auth: true });
    assert.deepEqual(k.hub.featuresSent.at(-1), { chat: true, pm: false, stream: false, auth: true });
    await k.signIn(a);
    await k.send(a, { t: 'pm', to: 'AAAAAAAAAAAA', text: 'x' });
    assert.equal(k.lastOf(a, 'err').code, 'disabled', 'pm still off');
    k.take(a);
    k.store.setSetting('chat_override', '0');
    k.chat._internals.poll();
    assert.deepEqual(k.chat.features(), { chat: false, pm: false, stream: false, auth: false });
    await k.send(a, { t: 'chat', ch: 'campus', text: 'hello' });
    assert.equal(k.lastOf(a, 'err').code, 'disabled');
    k.take(a);
    k.store.setSetting('chat_override', '1');
    k.chat._internals.poll();
    assert.ok(a.inbox.some((m) => m.t === 'sys' && m.text === BANNER), 'banner re-sent when chat comes back');
    k.store.setSetting('chat_override', null); // back to env default (off)
    k.chat._internals.poll();
    assert.equal(k.chat.features().chat, false);
  } finally { k.close(); }
});

test('sign-in: banner, account, token resumes on hello, logout ends the session', async () => {
  const k = setup();
  try {
    const a = k.connect();
    await k.send(a, { t: 'auth_start', ...TERMS, email: 'Jane.Doe@UNR.edu' });
    assert.deepEqual(k.lastOf(a, 'auth'), { t: 'auth', state: 'code_sent', resendS: 60, ttlS: 600 }, 'no code echoed by default');
    assert.equal(k.mailer.last().to, 'jane.doe@unr.edu');
    assert.match(k.mailer.last().code, /^\d{6}$/);
    await k.send(a, { t: 'auth_code', ...TERMS, email: 'jane.doe@unr.edu', code: k.mailer.last().code });
    const res = k.lastOf(a, 'auth');
    assert.equal(res.state, 'signed_in');
    assert.match(res.token, /^[A-Za-z0-9_-]{43}$/);
    assert.match(res.account.pid, /^[A-Za-z0-9_-]{12}$/);
    assert.match(res.account.name, /^[A-Z][a-z]+ [A-Z][a-z]+$/);
    assert.ok(a.inbox.some((m) => m.t === 'sys' && m.text === BANNER));
    assert.deepEqual(k.lastOf(a, 'blocked'), { t: 'blocked', ids: [] });
    assert.equal(a.account.id, res.account.pid);
    k.leave(a);

    const b = k.connect({ auth: res.token });
    assert.equal(b.account.pid, res.account.pid);
    assert.equal(b.name, res.account.name);
    await new Promise((r) => setImmediate(r));
    assert.equal(k.lastOf(b, 'auth').state, 'signed_in');
    assert.equal(k.lastOf(b, 'auth').token, undefined, 'token not re-sent');
    await k.send(b, { t: 'auth_logout' });
    assert.equal(k.lastOf(b, 'auth').state, 'signed_out');
    await k.send(b, { t: 'chat', ch: 'campus', text: 'hi' });
    assert.equal(k.lastOf(b, 'err').code, 'auth_required');
    const c = k.connect({ auth: res.token });
    assert.equal(c.account, null, 'logged-out token no longer works');
    const d = k.connect({ auth: 'forged-token-forged-token-forged' });
    assert.equal(d.account, null);
  } finally { k.close(); }
});

test('sign-in: the address is not stored; aliases, +tags and case map to one account', async () => {
  const k = setup();
  try {
    const a = k.connect();
    const r1 = await k.signIn(a, 'Wolf.Student@unr.edu');
    const b = k.connect({ ip: '10.0.0.2' });
    const r2 = await k.signIn(b, 'wolf.student+chat@nevada.unr.edu');
    assert.equal(r1.account.pid, r2.account.pid);
    const dump = JSON.stringify(k.store.db.prepare("SELECT * FROM accounts").all()) + JSON.stringify(k.store.db.prepare("SELECT * FROM codes").all())
      + JSON.stringify(k.store.db.prepare("SELECT * FROM counters").all()) + JSON.stringify(k.store.db.prepare("SELECT * FROM sessions").all());
    assert.ok(!/wolf|student|unr\.edu/i.test(dump), 'no e-mail fragment in any table');
    assert.ok(!dump.includes(r1.token), 'session token stored only hashed');
  } finally { k.close(); }
});

test('sign-in: domain allow-list (exact domains only)', async () => {
  const k = setup();
  try {
    const a = k.connect();
    for (const [email, want] of [
      ['someone@gmail.com', 'domain'], ['x@unr.edu.evil.com', 'domain'], ['x@med.unr.edu', 'domain'], ['x@evilunr.edu', 'domain'],
      ['not-an-email', 'invalid'], ['a@@unr.edu', 'invalid'], ['<script>@unr.edu', 'invalid'], ['+tag@unr.edu', 'invalid'], ['x'.repeat(300) + '@unr.edu', 'invalid'],
    ]) {
      await k.send(a, { t: 'auth_start', ...TERMS, email });
      assert.equal(k.lastOf(a, 'auth').error, want, email);
      k.now.advance(1000);
    }
    assert.equal(k.mailer.sent.length, 0);
    await k.send(a, { t: 'auth_start', ...TERMS, email: 'ok@nevada.unr.edu' });
    assert.equal(k.lastOf(a, 'auth').state, 'code_sent');
  } finally { k.close(); }
});

test('sign-in abuse: code guessing locks out (per code, per e-mail, per IP), expiry, resend cooldown', async () => {
  const k = setup();
  try {
    const a = k.connect({ ip: '192.0.2.10' });
    const email = 'victim@unr.edu';
    await k.send(a, { t: 'auth_start', ...TERMS, email });
    const real = k.mailer.last().code;
    const wrong = (i) => String((Number(real) + 1 + i) % 1000000).padStart(6, '0');
    // resend cooldown
    await k.send(a, { t: 'auth_start', ...TERMS, email });
    assert.equal(k.lastOf(a, 'auth').error, 'cooldown');
    assert.ok(k.lastOf(a, 'auth').retryS > 0);
    // 5 wrong guesses kill the code, even the right one fails afterwards
    for (let i = 0; i < 5; i++) { k.now.advance(600); await k.send(a, { t: 'auth_code', ...TERMS, email, code: wrong(i) }); }
    assert.equal(k.lastOf(a, 'auth').error, 'expired');
    k.now.advance(600);
    await k.send(a, { t: 'auth_code', ...TERMS, email, code: real });
    assert.equal(k.lastOf(a, 'auth').state, 'error', 'code is dead after 5 wrong tries');
    // new code; fails for this e-mail keep counting: 10 per hour -> locked
    k.now.advance(61000);
    await k.send(a, { t: 'auth_start', ...TERMS, email });
    const real2 = k.mailer.last().code;
    for (let i = 0; i < 6; i++) { k.now.advance(600); await k.send(a, { t: 'auth_code', ...TERMS, email, code: String((Number(real2) + 7 + i) % 1e6).padStart(6, '0') }); }
    k.now.advance(600);
    await k.send(a, { t: 'auth_code', ...TERMS, email, code: real2 });
    assert.equal(k.lastOf(a, 'auth').error, 'locked', 'e-mail locked even with the right code');
    k.now.advance(61000);
    await k.send(a, { t: 'auth_start', ...TERMS, email });
    assert.equal(k.lastOf(a, 'auth').error, 'locked', 'no new code while locked');
    // an hour later it works again
    k.now.advance(3600000);
    await k.send(a, { t: 'auth_start', ...TERMS, email });
    const real3 = k.mailer.last().code;
    k.now.advance(600);
    await k.send(a, { t: 'auth_code', ...TERMS, email, code: real3 });
    assert.equal(k.lastOf(a, 'auth').state, 'signed_in');
    // expiry: a code older than 10 minutes is refused
    const b = k.connect({ ip: '192.0.2.11' });
    await k.send(b, { t: 'auth_start', ...TERMS, email: 'late@unr.edu' });
    const late = k.mailer.last().code;
    k.now.advance(10 * 60000 + 1000);
    await k.send(b, { t: 'auth_code', ...TERMS, email: 'late@unr.edu', code: late });
    assert.equal(k.lastOf(b, 'auth').error, 'expired');
    // malformed codes count as failures, not crashes
    for (const code of ['12345', '1234567', 'abcdef', '', ' 12 34 ']) { k.now.advance(600); await k.send(b, { t: 'auth_code', ...TERMS, email: 'late@unr.edu', code }); assert.equal(k.lastOf(b, 'auth').state, 'error'); }
  } finally { k.close(); }
});

test('sign-in abuse: one IP spraying many e-mails is locked by the per-IP limits', async () => {
  const k = setup();
  try {
    const a = k.connect({ ip: '198.51.100.7' });
    let sendRate = null;
    for (let i = 0; i < 25; i++) {
      k.now.advance(600);
      await k.send(a, { t: 'auth_start', ...TERMS, email: `spray${i}@unr.edu` });
      const r = k.lastOf(a, 'auth');
      if (r.error === 'rate') { sendRate = i; break; }
    }
    assert.equal(sendRate, 20, 'the 21st code request from one IP in an hour is refused');
    let locked = null;
    for (let i = 0; i < 40; i++) {
      k.now.advance(600);
      await k.send(a, { t: 'auth_code', ...TERMS, email: `spray${i % 20}@unr.edu`, code: '000000' });
      if (k.lastOf(a, 'auth').error === 'locked') { locked = i; break; }
    }
    assert.ok(locked !== null && locked <= 30, `IP locked after ${locked} wrong codes`);
  } finally { k.close(); }
});

test('guests cannot send free text; HTML/script is relayed and stored as plain text', async () => {
  const k = setup();
  try {
    const g = k.connect();
    await k.send(g, { t: 'chat', ch: 'campus', text: 'hello' });
    assert.equal(k.lastOf(g, 'err').code, 'auth_required');
    const a = k.connect(); const b = k.connect({ ip: '10.0.0.9' });
    await k.signIn(a); await k.signIn(b);
    k.take(g);
    const evil = '<img src=x onerror=alert(1)><script>alert("x")</script> &amp; "quotes"';
    await k.send(a, { t: 'chat', ch: 'campus', text: evil });
    const got = k.lastOf(b, 'chat');
    assert.equal(got.text, evil, 'relayed verbatim as a string (client renders text nodes)');
    assert.equal(got.ch, 'campus');
    assert.equal(got.from.pid, a.account.pid);
    assert.equal(got.from.id, a.id);
    assert.equal(k.store.q.msgGet.get(got.id).text, evil);
    assert.equal(g.inbox.filter((m) => m.t === 'chat').length, 0, 'guests receive no free text');
  } finally { k.close(); }
});

test('flood: burst then rate errors, then an automatic mute; duplicates are throttled', async () => {
  const k = setup();
  try {
    const a = k.connect(); const b = k.connect({ ip: '10.0.0.2' });
    await k.signIn(a); await k.signIn(b);
    const codes = [];
    for (let i = 0; i < 8; i++) { await k.send(a, { t: 'chat', ch: 'campus', text: `msg number ${i}` }); codes.push(k.lastOf(a, 'err')?.code ?? 'ok'); k.take(a); }
    assert.deepEqual(codes, ['ok', 'ok', 'ok', 'ok', 'ok', 'rate', 'rate', 'rate']);
    assert.equal(b.inbox.filter((m) => m.t === 'chat').length, 5);
    // keep hammering: 10 refusals within a minute -> muted for 10 minutes
    let muted = false;
    for (let i = 0; i < 30 && !muted; i++) { k.now.advance(500); await k.send(a, { t: 'chat', ch: 'campus', text: `spam ${i}` }); muted = k.lastOf(a, 'err')?.code === 'muted'; k.take(a); }
    assert.ok(muted, 'auto-muted');
    k.now.advance(60000);
    await k.send(a, { t: 'chat', ch: 'campus', text: 'am I muted' });
    assert.equal(k.lastOf(a, 'err').code, 'muted');
    k.now.advance(10 * 60000);
    k.take(a);
    await k.send(a, { t: 'chat', ch: 'campus', text: 'back again' });
    assert.equal(k.lastOf(a, 'err'), undefined);
    // duplicates (case, spacing and look-alikes do not make a line "new")
    k.now.advance(10000);
    for (const t of ['Same line', 'same   LINE', 'ѕаme line']) { await k.send(b, { t: 'chat', ch: 'campus', text: t }); k.now.advance(3000); }
    const errs = b.inbox.filter((m) => m.t === 'err').map((m) => m.code);
    assert.deepEqual(errs, ['duplicate', 'duplicate']);
    k.now.advance(31000); k.take(b);
    await k.send(b, { t: 'chat', ch: 'campus', text: 'same line' });
    assert.equal(k.lastOf(b, 'err'), undefined, 'allowed again after the window');
  } finally { k.close(); }
});

test('length cap after normalisation; empty and invisible-only text; non-string text', async () => {
  const k = setup();
  try {
    const a = k.connect(); await k.signIn(a);
    const tries = [
      ['x'.repeat(CHAT_MAX_LEN), 'ok'], ['x'.repeat(CHAT_MAX_LEN + 1), 'too_long'], ['x'.repeat(5000), 'too_long'],
      ['🙂'.repeat(CHAT_MAX_LEN), 'ok'], ['a\u200B'.repeat(CHAT_MAX_LEN), 'ok'], // zero-width chars removed before counting
      ['   ', 'empty'], ['\u200B\u200D\u2060\uFEFF', 'empty'], ['\u3164\u3164', 'empty'], [42, 'invalid'], [{ toString: 'x' }, 'invalid'], [null, 'invalid'],
    ];
    for (const [text, want] of tries) {
      k.now.advance(5000); k.take(a);
      await k.send(a, { t: 'chat', ch: 'campus', text });
      assert.equal(k.lastOf(a, 'err')?.code ?? 'ok', want, typeof text === 'string' ? text.slice(0, 20) : typeof text);
    }
    k.now.advance(5000); k.take(a);
    await k.send(a, { t: 'chat', ch: 'campus', text: 'bad\u202Eside\u0007bell\nnew line' });
    assert.equal(k.lastOf(a, 'chat').text, 'badsidebell new line', 'bidi override and control chars stripped');
  } finally { k.close(); }
});

test('word filter: slurs and look-alike bypasses are masked; harmless words pass', async () => {
  const k = setup();
  try {
    const a = k.connect(); await k.signIn(a);
    const cases = [
      ['you are a faggot', 'you are a ******'],
      ['ｆａｇｇｏｔ', '******'], // full-width
      ['fаggоt', '******'], // Cyrillic а and о
      ['f4gg0t', '******'], // leet
      ['f.a.g.g.o.t', '***********'],
      ['f a g g o t', '* * * * * *'],
      ['fa\u200Bggot', '******'], // zero-width inside
      ['𝖋𝖆𝖌𝖌𝖔𝖙', '******'], // mathematical letters
      ['faaaggggot', '**********'], // repeats
      ['kys', '***'], ['just kill yourself', 'just **** ********'], ['k y s', '* * *'],
      ['send nudes', '**** *****'],
      ['the cocktail at the analysis class with Bob\'s grass', 'the cocktail at the analysis class with Bob\'s grass'],
      ['summa cum laude, Scunthorpe, assassin, spices', 'summa cum laude, Scunthorpe, assassin, spices'],
    ];
    for (const [text, want] of cases) {
      k.now.advance(31000); k.take(a); // past the duplicate window (look-alikes count as duplicates)
      await k.send(a, { t: 'chat', ch: 'campus', text });
      assert.equal(k.lastOf(a, 'chat')?.text, want, text);
    }
    assert.ok(k.store.db.prepare("SELECT COUNT(*) n FROM messages WHERE flags LIKE '%filter%'").get().n >= 12);
  } finally { k.close(); }
});

test('links, e-mail addresses and phone numbers are stripped', async () => {
  const k = setup();
  try {
    const a = k.connect(); await k.signIn(a);
    const cases = [
      ['join https://evil.example/x?y=1 now', 'join [link removed] now'],
      ['go to www.badsite.org', 'go to [link removed]'],
      ['discord.gg/abcdef', '[link removed]'],
      ['evil . com', '[link removed]'],
      ['evil dot com', '[link removed]'],
      ['ｅｖｉｌ．ｃｏｍ', '[link removed]'],
      ['mail me: someone@gmail.com', 'mail me: [link removed]'],
      ['snap: myhandle', '[link removed]'],
      ['call 775-555-0123', 'call [number removed]'],
      ['text +1 (775) 555 0123 pls', 'text [number removed] pls'],
      ['７７５５５５０１２３', '[number removed]'],
      ['meet at 10:30 by the lake. Me and 3 friends', 'meet at 10:30 by the lake. Me and 3 friends'],
    ];
    for (const [text, want] of cases) {
      k.now.advance(31000); k.take(a); // past the duplicate window (look-alikes count as duplicates)
      await k.send(a, { t: 'chat', ch: 'campus', text });
      assert.equal(k.lastOf(a, 'chat')?.text, want, text);
    }
  } finally { k.close(); }
});

test('nearby channel reaches only signed-in players within NEARBY_CHAT_RADIUS', async () => {
  const k = setup();
  try {
    const a = k.connect({ x: 0, z: 0 }); const near = k.connect({ x: 30, z: 20, ip: '10.0.0.2' }); const far = k.connect({ x: 100, z: 0, ip: '10.0.0.3' });
    const guestNear = k.connect({ x: 5, z: 0, ip: '10.0.0.4' });
    await k.signIn(a); await k.signIn(near); await k.signIn(far);
    await k.send(a, { t: 'chat', ch: 'near', text: 'anyone here?' });
    assert.equal(k.lastOf(a, 'chat').ch, 'near', 'sender gets an echo');
    assert.equal(k.lastOf(near, 'chat')?.text, 'anyone here?');
    assert.equal(k.lastOf(far, 'chat'), undefined);
    assert.equal(k.lastOf(guestNear, 'chat'), undefined);
    await k.send(a, { t: 'chat', ch: 'world', text: 'x' });
    assert.equal(k.lastOf(a, 'err').code, 'invalid');
  } finally { k.close(); }
});

test('block: blocked user disappears from your chat and history and cannot PM you', async () => {
  const k = setup();
  try {
    const me = k.connect(); const troll = k.connect({ ip: '10.0.0.2' }); const other = k.connect({ ip: '10.0.0.3' });
    await k.signIn(me); await k.signIn(troll); await k.signIn(other);
    await k.send(troll, { t: 'chat', ch: 'campus', text: 'before block' });
    await k.send(me, { t: 'block', id: troll.account.pid });
    assert.deepEqual(k.lastOf(me, 'blocked').ids, [troll.account.pid]);
    k.take(me); k.take(other);
    k.now.advance(5000);
    await k.send(troll, { t: 'chat', ch: 'campus', text: 'after block' });
    assert.equal(k.lastOf(me, 'chat'), undefined, 'not delivered to the blocker');
    assert.equal(k.lastOf(other, 'chat').text, 'after block', 'others still see it');
    await k.send(troll, { t: 'pm', to: me.account.pid, text: 'hey' });
    assert.equal(k.lastOf(troll, 'err').code, 'pm_refused');
    assert.equal(k.lastOf(me, 'pm'), undefined);
    await k.send(me, { t: 'history', ch: 'campus' });
    assert.ok(k.lastOf(me, 'history').items.every((i) => i.from.pid !== troll.account.pid));
    await k.send(me, { t: 'pm', to: troll.account.pid, text: 'x' });
    assert.equal(k.lastOf(me, 'err').code, 'you_blocked');
    // block by player id works too; unblock restores
    await k.send(me, { t: 'unblock', id: troll.account.pid });
    assert.deepEqual(k.lastOf(me, 'blocked').ids, []);
    await k.send(me, { t: 'block', playerId: troll.id });
    assert.deepEqual(k.lastOf(me, 'blocked').ids, [troll.account.pid]);
    await k.send(me, { t: 'block', id: me.account.pid });
    assert.equal(k.lastOf(me, 'err').code, 'invalid', 'cannot block yourself');
  } finally { k.close(); }
});

test('PMs: newest session replaces older tab and receives PMs; "nobody" preference refuses with the same neutral code', async () => {
  const k = setup();
  try {
    const a = k.connect(); const b = k.connect({ ip: '10.0.0.2' });
    const r = await k.signIn(b);
    await k.signIn(a);
    const b2 = k.connect({ ip: '10.0.0.2', auth: r.token });
    await new Promise((x) => setImmediate(x));
    assert.deepEqual(k.lastOf(b, 'session_replaced'), { t: 'session_replaced' }, 'older tab is notified of replacement');
    assert.equal(b.closed, 'session_replaced', 'older tab is closed');
    assert.equal(b.account, null, 'older tab is detached');
    k.take(b); k.take(b2);
    await k.send(a, { t: 'pm', to: b2.account.pid, text: 'hi there <b>bold</b>' });
    const got = k.lastOf(b2, 'pm');
    assert.deepEqual({ ...got, id: 0, ts: 0 }, { t: 'pm', id: 0, ts: 0, from: { pid: a.account.pid, name: a.account.displayName }, to: { pid: b2.account.pid, name: b2.account.displayName }, text: 'hi there <b>bold</b>' });
    assert.equal(k.lastOf(b, 'pm'), undefined, 'replaced tab gets no PM');
    assert.equal(k.lastOf(a, 'pm').text, 'hi there <b>bold</b>', 'sender echo');
    await k.send(b2, { t: 'pm_pref', from: 'nobody' });
    assert.deepEqual(k.lastOf(b2, 'pref'), { t: 'pref', pmPref: 'nobody', selfMuted: false });
    k.now.advance(5000);
    await k.send(a, { t: 'pm', to: b2.account.pid, text: 'still there?' });
    assert.equal(k.lastOf(a, 'err').code, 'pm_refused');
    await k.send(a, { t: 'pm', to: 'ZZZZZZZZZZZZ', text: 'unknown' });
    assert.equal(k.lastOf(a, 'err').code, 'pm_refused', 'unknown account: same code');
    await k.send(a, { t: 'pm', playerId: b2.id, text: 'by player id' });
    assert.equal(k.lastOf(a, 'err').code, 'pm_refused');
    await k.send(b2, { t: 'pm_pref', from: 'everyone' });
    k.now.advance(5000); k.take(a);
    await k.send(a, { t: 'pm', playerId: b2.id, text: 'by player id' });
    assert.equal(k.lastOf(b2, 'pm').text, 'by player id');
    await k.send(b2, { t: 'history', ch: 'pm' });
    assert.deepEqual(k.lastOf(b2, 'history').items.map((i) => i.text), ['hi there <b>bold</b>', 'by player id']);
    await k.send(b2, { t: 'pm_pref', from: 'maybe' });
    assert.equal(k.lastOf(b2, 'err').code, 'invalid');
  } finally { k.close(); }
});

test('self-mute hides public chat for that account but not its own lines', async () => {
  const k = setup();
  try {
    const a = k.connect(); const b = k.connect({ ip: '10.0.0.2' });
    await k.signIn(a); await k.signIn(b);
    await k.send(a, { t: 'mute_self', on: true });
    assert.equal(k.lastOf(a, 'pref').selfMuted, true);
    await k.send(b, { t: 'chat', ch: 'campus', text: 'hello all' });
    assert.equal(k.lastOf(a, 'chat'), undefined);
    await k.send(a, { t: 'chat', ch: 'campus', text: 'my own line' });
    assert.equal(k.lastOf(a, 'chat').text, 'my own line');
    await k.send(a, { t: 'mute_self', on: false });
    k.now.advance(5000);
    await k.send(b, { t: 'chat', ch: 'campus', text: 'hello again' });
    assert.equal(k.lastOf(a, 'chat').text, 'hello again');
  } finally { k.close(); }
});

test('report on a message and on a player stores the last 20 lines of context', async () => {
  const k = setup();
  try {
    const me = k.connect(); const bad = k.connect({ ip: '203.0.113.5' });
    await k.signIn(me); await k.signIn(bad);
    for (let i = 0; i < 24; i++) { k.now.advance(3000); await k.send(i % 2 ? bad : me, { t: 'chat', ch: 'campus', text: `line ${i}` }); }
    const target = k.lastOf(me, 'chat');
    assert.equal(target.from.pid, bad.account.pid);
    await k.send(me, { t: 'report', msgId: target.id, reason: 'harassment', note: 'keeps following me' });
    const ack = k.lastOf(me, 'reported');
    assert.ok(ack.id > 0);
    const row = k.store.db.prepare('SELECT * FROM reports WHERE id = ?').get(ack.id);
    assert.equal(row.target_pid, bad.account.pid);
    assert.equal(row.target_ip_hash, k.chat._internals.hasher.ip('203.0.113.5'));
    assert.equal(row.reporter_pid, me.account.pid);
    const ctx = JSON.parse(row.context);
    assert.equal(ctx.seen.length, 20);
    assert.equal(ctx.seen.at(-1).text, 'line 23');
    assert.equal(ctx.around.length, 20);
    assert.equal(ctx.around.at(-1).id, target.id);
    await k.send(me, { t: 'report', playerId: bad.id, reason: 'spam' });
    const row2 = k.store.db.prepare('SELECT * FROM reports WHERE id = ?').get(k.lastOf(me, 'reported').id);
    assert.equal(row2.target_pid, bad.account.pid);
    for (const bad1 of [{ reason: 'nope', playerId: bad.id }, { reason: 'spam' }, { reason: 'spam', msgId: 999999 }]) {
      await k.send(me, { t: 'report', ...bad1 });
      assert.ok(['invalid', 'not_found'].includes(k.lastOf(me, 'err').code));
      k.take(me);
    }
    // report flood: 10 per hour
    let rate = 0;
    for (let i = 0; i < 12; i++) { k.now.advance(1000); await k.send(me, { t: 'report', playerId: bad.id, reason: 'other' }); if (k.lastOf(me, 'err')?.code === 'rate') rate++; k.take(me); }
    assert.ok(rate >= 2);
  } finally { k.close(); }
});

test('bans: IP ban refuses hello and kicks live connections; account ban refuses token and sign-in', async () => {
  const k = setup();
  try {
    const a = k.connect({ ip: '203.0.113.9' }); const r = await k.signIn(a, 'banme@unr.edu');
    const b = k.connect({ ip: '10.0.0.2' }); await k.signIn(b);
    const h = k.chat._internals.hasher;
    k.store.addSanction('ipban', h.ip('203.0.113.9'), k.now() + 86400000, 'test');
    k.chat._internals.poll(); // the admin tool bumped mod_seq
    assert.deepEqual(k.hub.kicked.at(-1), { id: a.id, code: 'banned' });
    assert.equal(k.connect({ ip: '203.0.113.9' }).refused, 'banned');
    assert.equal(k.connect({ ip: '::ffff:203.0.113.9' }).refused, 'banned', 'IPv4-mapped IPv6 is the same address');
    k.store.liftSanction('ipban', h.ip('203.0.113.9'));
    // IPv6: the /64 is banned
    k.store.addSanction('ipban', h.ip('2001:db8:1:2::5'), k.now() + 86400000, 'v6');
    assert.equal(k.connect({ ip: '2001:db8:1:2:aaaa::1' }).refused, 'banned');
    assert.ok(!k.connect({ ip: '2001:db8:1:3::1' }).refused);
    // account ban
    k.store.addSanction('ban', r.account.pid, k.now() + 86400000, 'test');
    assert.equal(k.connect({ ip: '10.9.9.9', auth: r.token }).refused, 'banned');
    const c = k.connect({ ip: '10.9.9.8' });
    const sentBefore = k.mailer.sent.length;
    await k.send(c, { t: 'auth_start', ...TERMS, email: 'banme@unr.edu' });
    assert.equal(k.lastOf(c, 'auth').state, 'code_sent', 'auth_start does not reveal ban status');
    assert.equal(k.mailer.sent.length, sentBefore, 'no email sent to banned address');
    await k.send(c, { t: 'auth_code', ...TERMS, email: 'banme@unr.edu', code: '000000' });
    assert.equal(k.lastOf(c, 'auth').state, 'error');
    assert.equal(c.meta?.s2?.account || null, null, 'banned address cannot sign in');
    // a banned account's live connection is kicked on its next message even before the poll
    k.store.addSanction('ban', b.account.pid, k.now() + 86400000, 'x');
    await k.send(b, { t: 'chat', ch: 'campus', text: 'hi' });
    assert.deepEqual(k.hub.kicked.at(-1), { id: b.id, code: 'banned' });
    // admin mute
    const d = k.connect({ ip: '10.0.0.7' }); await k.signIn(d);
    k.store.addSanction('mute', d.account.pid, k.now() + 3600000, 'cool down');
    await k.send(d, { t: 'chat', ch: 'campus', text: 'hello?' });
    assert.equal(k.lastOf(d, 'err').code, 'muted');
    assert.equal(k.lastOf(d, 'err').until, k.now() + 3600000);
  } finally { k.close(); }
});

test('per-connection rate limit on all S2 messages; malformed messages never throw', async () => {
  const k = setup();
  try {
    const a = k.connect(); await k.signIn(a);
    let rate = 0;
    for (let i = 0; i < 30; i++) { await k.send(a, { t: 'pm_pref', from: 'everyone' }); if (k.lastOf(a, 'err')?.code === 'rate') rate++; k.take(a); }
    assert.ok(rate >= 15, `rate refusals ${rate}`);
    k.now.advance(10000);
    const junk = [{ t: 'chat' }, { t: 'chat', ch: {}, text: [] }, { t: 'pm', to: 5 }, { t: 'block', id: { $gt: 1 } }, { t: 'report', msgId: '1 OR 1=1', reason: 'spam' },
      { t: 'history', ch: '__proto__' }, { t: 'auth_code', ...TERMS, email: 1, code: 2 }, { t: 'auth_start', ...TERMS, email: 'a'.repeat(10000) }, { t: 'mute_self', on: 'yes' }];
    for (const m of junk) { k.now.advance(1000); await k.send(a, m); }
    assert.ok(a.inbox.every((m) => m.t === 'err' || m.t === 'auth'), JSON.stringify(a.inbox));
    assert.ok(a.inbox.every((m) => !('stack' in m)));
  } finally { k.close(); }
});

test('retention: purge deletes chat and reports older than CHAT_RETENTION_DAYS', async () => {
  const k = setup();
  try {
    const a = k.connect(); const b = k.connect({ ip: '10.0.0.2' }); await k.signIn(a); await k.signIn(b);
    await k.send(a, { t: 'chat', ch: 'campus', text: 'old line' });
    await k.send(b, { t: 'report', msgId: k.lastOf(b, 'chat').id, reason: 'spam' });
    k.now.advance(31 * 86400000);
    await k.send(a, { t: 'chat', ch: 'campus', text: 'new line' });
    const res = k.store.purge(30);
    assert.equal(res.messages, 1);
    assert.equal(res.reports, 1);
    assert.deepEqual(k.store.db.prepare('SELECT text FROM messages').all().map((r) => r.text), ['new line']);
  } finally { k.close(); }
});

test('campus history: last 50 lines, oldest first', async () => {
  const k = setup();
  try {
    const a = k.connect(); await k.signIn(a);
    for (let i = 0; i < 60; i++) { k.now.advance(3000); await k.send(a, { t: 'chat', ch: 'campus', text: `n${i}` }); }
    await k.send(a, { t: 'history', ch: 'campus' });
    const h = k.lastOf(a, 'history');
    assert.equal(h.items.length, 50);
    assert.equal(h.items[0].text, 'n10'); assert.equal(h.items.at(-1).text, 'n59');
    assert.equal(h.items[0].t, 'chat');
  } finally { k.close(); }
});

test('store.signIn avoids duplicating live account names and currently online names', () => {
  const k = setup();
  try {
    const seq1 = ['Ethan Parker', 'Ethan Parker', 'Lucas Bennett'];
    let i1 = 0;
    const r1 = k.store.signIn({
      emailHash: 'eh1', name: () => seq1[Math.min(i1++, seq1.length - 1)],
      ipHash: 'ip1', terms: 'v1', tokenHash: 'th1', sessionMs: 60000, unr: 1,
    });
    assert.equal(r1.row.name, 'Ethan Parker');

    const seq2 = ['Ethan Parker', 'Lucas Bennett', 'Owen Foster'];
    let i2 = 0;
    const r2 = k.store.signIn({
      emailHash: 'eh2',
      name: () => seq2[Math.min(i2++, seq2.length - 1)],
      isFree: (cand) => cand !== 'Lucas Bennett',
      ipHash: 'ip2', terms: 'v1', tokenHash: 'th2', sessionMs: 60000, unr: 1,
    });
    assert.equal(r2.row.name, 'Owen Foster', 'skips both existing account name and online-taken name');
  } finally { k.close(); }
});

test('PM recipient label uses live suffixed conn.name even when ONBOARD_ENABLED=0', async () => {
  const k = setup();
  try {
    const a = k.connect();
    const b = k.connect({ ip: '10.0.0.2' });
    await k.signIn(a, 'pm-a@unr.edu');
    await k.signIn(b, 'pm-b@unr.edu');
    // Simulate a collision suffix assigned by the presence hub on b
    b.name = `${b.meta.s2.account.name} 2`;
    k.take(a); k.take(b);
    await k.send(a, { t: 'pm', to: b.meta.s2.account.pid, text: 'hello there' });
    const pmA = k.lastOf(a, 'pm');
    const pmB = k.lastOf(b, 'pm');
    assert.equal(pmA.to.name, b.name, 'sender PM receipt shows recipient live suffixed name');
    assert.equal(pmB.to.name, b.name, 'receiver PM delivery shows recipient live suffixed name');
  } finally { k.close(); }
});
