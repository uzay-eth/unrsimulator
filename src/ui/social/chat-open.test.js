// mmo2 lane T, chat open (client): the consent step before any code, "Sign in to write" only where signing in exists,
// "Delete my account", the terms prompt for an account that has not accepted them, and the pid every chat record
// carries so the MMO shell can hide a blocked person's lines and Messages rows (#150).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { make, line } from './fakedom.js';
import { TERMS_VERSION, AGE_LINE } from '../../../shared/chat-terms.js';
import { _setOpenSignupForTests } from './student.js';
import { lineBlocked, createBlocks } from '../../mmo/blocks.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
const byText = (root, cls, re) => root.all(cls).find((b) => re.test(b.textContent));
const signInModal = (t) => t.chat.modals[0];

function authSpy(t) {
  const calls = [];
  t.net.auth = {
    account: t.net.auth?.account || null,
    start: (email, consent) => { calls.push(['start', email, consent]); return true; },
    code: (email, code, consent) => { calls.push(['code', email, code, consent]); return true; },
    acceptTerms: (c) => { calls.push(['accept', c]); return true; },
    deleteAccount: () => { calls.push(['delete']); return true; },
    logout() {},
  };
  return calls;
}

test('switches off (stream only, as live): no sign-in entry anywhere, nothing loaded', async () => {
  const t = await make({ features: { stream: true } });
  authSpy(t);
  const guest = t.root.all('chat-guest')[0];
  assert.equal(guest.hidden, true, 'no "Sign in to write" while typing is off');
  t.chat._menu(true); t.flush();
  assert.equal(byText(t.root, 'chat-menu-h', /account/i), undefined, 'no Account section');
  assert.equal(byText(t.root, 'btn', /^sign in$/i), undefined);
});

test('chat on: a visible "Sign in to write" entry opens the consent step first; no code is asked for before both boxes', async () => {
  const t = await make({ features: { chat: true, stream: true } });
  const calls = authSpy(t);
  const entry = t.root.all('chat-signin')[0];
  assert.equal(entry.textContent, 'Sign in to write');
  assert.equal(t.root.all('chat-guest')[0].hidden, false);
  // the dialog with injected texts (the real ones are a lazy chunk of docs/chat/*-DRAFT.md)
  entry.click();
  const m = signInModal(t);
  assert.equal(m.hidden, false);
  const consent = m.all('si-consent')[0], form = m.all('si-form')[0];
  assert.equal(consent.hidden, false); assert.equal(form.hidden, true);
  const [age, terms] = m.all('si-check');
  const go = byText(m, 'btn', /^continue$/i);
  await tick(); await tick();
  // texts: the lazy import fails under node (no ?raw), so the step stays closed: nothing can be accepted unseen
  age.checked = true; terms.checked = true; age.dispatch('change');
  assert.equal(go.disabled, true, 'not before the texts are shown');
  assert.deepEqual(calls, []);
});

test('consent step with the texts shown: both boxes, then the e-mail; the code request and the code carry the version and the age line', async () => {
  const { createSignIn } = await import('../chatmodals.js');
  const t = await make({ features: { chat: true, stream: true } });
  const calls = authSpy(t);
  const s = createSignIn(t.api, { onChange() {}, onDone() {}, loadTexts: async () => ({ terms: '# Terms (DRAFT)\nVersion: x\n- no hate', privacy: '# Privacy\n| What | Why |\n| --- | --- |\n| a | b |' }) });
  s.open(); await tick(); await tick();
  const m = s.el;
  const doc = m.all('si-doc')[0];
  assert.match(doc.textContent, /Terms \(DRAFT\).*no hate.*Privacy.*a · b/s);
  assert.doesNotMatch(doc.textContent, /\*\*|\| ---/);
  const [age, terms] = m.all('si-check');
  const go = byText(m, 'btn', /^continue$/i);
  assert.equal(go.disabled, true);
  age.checked = true; age.dispatch('change');
  assert.equal(go.disabled, true, 'the age line alone is not enough');
  terms.checked = true; terms.dispatch('change');
  assert.equal(go.disabled, false);
  go.click();
  assert.equal(s.step, 'email');
  const input = m.all('si-input')[0], form = m.all('si-form')[0];
  input.value = 'me@unr.edu'; form.dispatch('submit');
  assert.deepEqual(calls[0], ['start', 'me@unr.edu', { terms: TERMS_VERSION, age: true }]);
  s.onAuth({ state: 'code_sent' });
  input.value = '123456'; form.dispatch('submit');
  assert.deepEqual(calls[1], ['code', 'me@unr.edu', '123456', { terms: TERMS_VERSION, age: true }]);
  // a server that refuses for terms sends the player back to the consent step, boxes cleared
  s.onAuth({ state: 'error', error: 'terms' });
  assert.equal(s.step, 'consent');
  assert.equal(age.checked, false); assert.equal(terms.checked, false);
  // every new opening starts at the consent step again
  s.close(); s.open();
  assert.equal(s.step, 'consent');
  // accept-only (a signed-in account asked for the current terms): Continue hands the consent to the caller
  s.close();
  const got = [];
  s.openAccept((c) => got.push(c)); await tick(); await tick();
  assert.equal(byText(m, 'btn', /^continue$/i).disabled, true);
  age.checked = true; terms.checked = true; terms.dispatch('change');
  byText(m, 'btn', /^continue$/i).click();
  assert.deepEqual(got, [{ terms: TERMS_VERSION, age: true }]);
  assert.equal(s.isOpen, false);
});

test('an account without the current terms is shown them (as "new chat rules") when the server says terms_required', async () => {
  const t = await make({ features: { chat: true, stream: true }, account: { pid: 'meme12345678', name: 'Me' } });
  const calls = authSpy(t);
  t.emit('err', { code: 'terms_required', ref: 'chat' });
  const m = signInModal(t);
  assert.equal(m.hidden, false);
  assert.match(m.all('modal-title')[0].textContent, /new chat rules/i);
  assert.deepEqual(calls, []);
});

test('Delete my account: asks once more, then asks the server; the deleted answer says so and leaves a guest', async () => {
  const t = await make({ features: { chat: true, stream: true }, account: { pid: 'meme12345678', name: 'Me' } });
  const calls = authSpy(t);
  t.chat._menu(true); t.flush();
  byText(t.root, 'btn', /^delete my account$/i).click();
  assert.deepEqual(calls, [], 'not on the first tap');
  byText(t.root, 'btn', /^keep it$/i).click();
  assert.ok(byText(t.root, 'btn', /^delete my account$/i));
  byText(t.root, 'btn', /^delete my account$/i).click();
  byText(t.root, 'btn', /^delete for good$/i).click();
  assert.deepEqual(calls, [['delete']]);
  t.net.auth.account = null;
  t.emit('auth', { state: 'signed_out', reason: 'deleted' });
  assert.match(t.toasts.at(-1), /account is deleted/i);
  // a guest has no delete button
  t.chat._menu(true); t.flush();
  assert.equal(byText(t.root, 'btn', /delete my account/i), undefined);
});

test('#150: every chat record carries its pid (log, phone strip, Messages rows), and a pid-blocked person stays hidden after a rename', async () => {
  const t = await make({ mobile: true, features: { chat: true, pm: true, stream: true }, account: { pid: 'meme12345678', name: 'Me' } });
  t.emit('chat', line(1, 'campus', 'Old Name', 'hello', 'bad123456789'));
  const strip = t.root.all('chat-strip')[0];
  assert.equal(strip.all('chat-line')[0].getAttribute('data-pid'), 'bad123456789');
  t.root.all('chat-bar')[0].click(); t.flush();
  assert.equal(t.root.all('chat-log')[0].all('chat-line')[0].getAttribute('data-pid'), 'bad123456789');
  t.emit('pm', { id: 9, from: { pid: 'bad123456789', name: 'New Name' }, to: { pid: 'meme12345678', name: 'Me' }, text: 'psst', ts: Date.now() });
  t.chat._setTab('messages'); t.flush();
  const row = t.root.all('conv-row')[0];
  assert.equal(row.getAttribute('data-pid'), 'bad123456789');
  // the MMO shell's rule (src/mmo/index.js hideBlockedChat): by name or by the record's pid
  const store = new Map();
  const blocks = createBlocks({ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) });
  blocks.add('bad123456789', 'Old Name');
  const names = new Set(['Old Name']);
  assert.equal(lineBlocked('New Name', row.getAttribute('data-pid'), names, blocks), true, 'renamed: hidden by pid');
  assert.equal(lineBlocked('Old Name', null, names, blocks), true);
  assert.equal(lineBlocked('Someone', 'good12345678', names, blocks), false);
  assert.equal(lineBlocked('', '', names, blocks), false);
});

test('whisper from the person menu: by live player id with a request id; only our own echo binds the thread (review of #171)', async () => {
  const t = await make({ features: { chat: true, pm: true, stream: true }, account: { pid: 'meme12345678', name: 'Me' } });
  const pms = [];
  t.net.chat.pm = (to, text, ref) => { pms.push([to, text, ref]); return true; };
  // two players with the same display name (ids 5 and 6), both live
  t.net.players = new Map([[5, { id: 5, name: 'Blue Owl 7' }], [6, { id: 6, name: 'Blue Owl 7' }]]);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const input = () => t.root.all('chat-input')[0];
  const send = async (text) => { await wait(650); input().value = text; t.root.all('chat-form')[0].dispatch('submit'); };
  const log = () => t.root.all('chat-log')[0].all('chat-text').map((x) => x.textContent);
  assert.equal(t.chat.messagePlayer(5, 'Blue Owl 7'), true); t.flush();
  await send('to five');
  const ref5 = pms[0][2];
  assert.deepEqual(pms[0].slice(0, 2), [{ playerId: 5 }, 'to five']);
  assert.match(ref5, /^[A-Za-z0-9_-]{1,24}$/);
  t.chat.messagePlayer(6, 'Blue Owl 7'); t.flush();
  await send('to six');
  const ref6 = pms[1][2];
  assert.notEqual(ref5, ref6);
  // another tab's echo (same name, no ref) binds nothing; the echo for six (its ref) binds six only
  t.emit('pm', { id: 10, from: { pid: 'meme12345678', name: 'Me' }, to: { pid: 'xxxx12345678', name: 'Blue Owl 7' }, text: 'from my other tab', ts: Date.now() });
  t.emit('pm', { id: 11, ref: ref6, from: { pid: 'meme12345678', name: 'Me' }, to: { pid: 'six123456789', name: 'Blue Owl 7' }, text: 'to six', ts: Date.now() });
  assert.deepEqual(log(), ['to six'], 'the open thread is six, bound to its account');
  await send('six again');
  assert.deepEqual(pms[2], ['six123456789', 'six again', undefined], 'now by account');
  // five's echo arrives with five's ref while five's account already has a thread: merged into it
  t.emit('pm', { id: 12, from: { pid: 'five12345678', name: 'Blue Owl 7' }, to: { pid: 'meme12345678', name: 'Me' }, text: 'hi from five', ts: Date.now() });
  t.emit('pm', { id: 13, ref: ref5, from: { pid: 'meme12345678', name: 'Me' }, to: { pid: 'five12345678', name: 'Blue Owl 7' }, text: 'to five', ts: Date.now() });
  t.root.all('chat-ico').find((x) => x.getAttribute('aria-label') === 'Back to messages').click(); t.flush();
  const rows = t.root.all('conv-row').map((r) => r.getAttribute('data-pid')).sort();
  assert.deepEqual(rows, ['five12345678', 'six123456789', 'xxxx12345678'], 'no thread left keyed by a live id');
  // a reused id: the player left and someone else has id 7 now: nothing is sent
  t.net.players.set(7, { id: 7, name: 'Red Fox 1' });
  t.chat.messagePlayer(7, 'Red Fox 1'); t.flush();
  t.net.players.set(7, { id: 7, name: 'Someone Else 2' });
  const before = pms.length;
  await send('are you there');
  assert.equal(pms.length, before, 'not sent to whoever has that id now');
  // PMs off: nothing opens
  t.net.features.pm = false; t.chat.update(1); t.flush();
  assert.equal(t.chat.messagePlayer(6, 'X'), false);
});

test('sign-out (or deletion) clears what the account was shown; the guest starts from guest history', async () => {
  const t = await make({ features: { chat: true, stream: true }, account: { pid: 'meme12345678', name: 'Me' } });
  const asked = [];
  t.net.chat.history = (ch) => asked.push(ch);
  t.emit('chat', line(1, 'campus', 'Real Person 1', 'a real line only accounts receive', 'real12345678'));
  assert.ok(t.root.all('chat-text').some((x) => x.textContent === 'a real line only accounts receive'));
  t.net.auth.account = null;
  t.emit('auth', { state: 'signed_out', reason: 'deleted' });
  assert.equal(t.root.all('chat-text').some((x) => x.textContent === 'a real line only accounts receive'), false);
  t.chat.update(1); t.flush();
  assert.ok(asked.includes('campus'), 'guest history asked for again');
});


test('review of #171 round 2: sign-out closes an open report, empties the composer and forgets names and blocks', async () => {
  const t = await make({ features: { chat: true, stream: true }, account: { pid: 'meme12345678', name: 'Me' } });
  t.emit('blocked', { ids: ['bad123456789'] });
  t.emit('chat', line(1, 'campus', 'Some Person 3', 'a line to report', 'some12345678'));
  t.chat.reportPlayer(101, 'Some Person 3');
  const rep = t.chat.modals[1];
  assert.equal(rep.hidden, false);
  t.root.all('chat-input')[0].value = 'half written';
  t.net.auth.account = null;
  t.emit('auth', { state: 'signed_out' });
  assert.equal(rep.hidden, true, 'the report dialog is closed');
  assert.equal(rep.all('rp-who')[0].textContent, '');
  assert.equal(t.root.all('chat-input')[0].value, '');
  t.chat._menu(true); t.flush();
  assert.equal(t.root.all('chat-menu-row').some((r) => /bad1234|Player bad/.test(r.textContent)), false, 'no blocked rows of the account');
});

test('review of #171 round 2: whisper again after a rename or a reused id opens a fresh thread that can send', async () => {
  const t = await make({ features: { chat: true, pm: true, stream: true }, account: { pid: 'meme12345678', name: 'Me' } });
  const pms = [];
  t.net.chat.pm = (to, text, ref) => { pms.push([to, text, ref]); return true; };
  t.net.players = new Map([[5, { id: 5, name: 'Old Name 1' }]]);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const send = async (text) => { await wait(650); t.root.all('chat-input')[0].value = text; t.root.all('chat-form')[0].dispatch('submit'); };
  t.chat.messagePlayer(5, 'Old Name 1'); t.flush();
  t.net.players.set(5, { id: 5, name: 'New Name 2' }); // renamed (signed in) or the id was reused
  await send('old thread');
  assert.equal(pms.length, 0, 'the old thread keeps its guard');
  t.chat.messagePlayer(5, 'New Name 2'); t.flush();
  assert.equal(t.root.all('conv-title')[0].textContent, 'New Name 2');
  await send('fresh thread');
  assert.equal(pms.length, 1);
  assert.notEqual(pms[0][2], undefined);
  // the echo binds with the name the server gives the account
  t.emit('pm', { id: 3, ref: pms[0][2], from: { pid: 'meme12345678', name: 'Me' }, to: { pid: 'new123456789', name: 'Account Name 9' }, text: 'fresh thread', ts: Date.now() });
  assert.equal(t.root.all('conv-title')[0].textContent, 'Account Name 9');
});

test('consent dialog renders 18+ age confirmation line and open-signup 18+ intro for v2 terms', async () => {
  const { createSignIn } = await import('../chatmodals.js');
  const termsMd = readFileSync(new URL('../../../docs/chat/TERMS.md', import.meta.url), 'utf8');
  const privacyMd = readFileSync(new URL('../../../docs/chat/PRIVACY.md', import.meta.url), 'utf8');
  _setOpenSignupForTests(true);
  try {
    const t = await make({ features: { chat: true, stream: true, openSignup: true } });
    authSpy(t);
    const s = createSignIn(t.api, {
      onChange() {},
      onDone() {},
      loadTexts: async () => ({ terms: termsMd, privacy: privacyMd }),
    });
    s.open(); await tick(); await tick();
    const m = s.el;
    const intro = m.all('si-intro')[0].textContent;
    const docText = m.all('si-doc')[0].textContent;
    const checkRows = m.all('si-checkrow').map((el) => el.textContent);
    assert.equal(AGE_LINE, 'I am 18 or older.');
    assert.match(intro, /18 or older/i, 'open-signup consent intro states 18 or older');
    assert.match(docText, new RegExp(`Version: ${TERMS_VERSION}`), 'dialog renders current TERMS_VERSION');
    assert.match(docText, /You must be 18 or older\./, 'dialog renders 18+ requirement from TERMS.md');
    assert.match(docText, /Accounts and chat are for people 18 or older\./, 'dialog renders 18+ notice from PRIVACY.md');
    assert.ok(checkRows.some((txt) => txt.includes('I am 18 or older.')), 'age checkbox reads I am 18 or older.');
    assert.doesNotMatch(intro + ' ' + docText + ' ' + checkRows.join(' '), /\b13\b|\b13[-–]17\b|\bminor\b/i, 'no 13+/minor text in dialog');
    // Accept-only ("New chat rules") for returning v1 account shows 18+ checkbox and emits current TERMS_VERSION
    const got = [];
    s.openAccept((c) => got.push(c)); await tick(); await tick();
    assert.match(m.all('modal-title')[0].textContent, /new chat rules/i);
    assert.ok(m.all('si-checkrow').some((el) => el.textContent.includes('I am 18 or older.')));
    for (const box of m.all('si-check')) { box.checked = true; box.dispatch('change'); }
    byText(m, 'btn', /^continue$/i).click();
    assert.deepEqual(got, [{ terms: TERMS_VERSION, age: true }]);
    s.close();
  } finally {
    _setOpenSignupForTests(false);
  }
});
