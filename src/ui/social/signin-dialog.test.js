// The sign-in dialog's own handlers (src/ui/chatmodals.js createSignIn), driven through the DOM stand-in: what the
// player sees for each refusal, what is sent and what is not (issue #81, point 3: "no test drives the dialog itself").
// The consent step has its tests in chat-open.test.js; these start after it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './fakedom.js';
import { TERMS_VERSION } from '../../../shared/chat-terms.js';
import * as pending from '../signup/pending.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
const TEXTS = { terms: '# Terms\n- no hate', privacy: '# Privacy\nwhat we store' };
const CONSENT = { terms: TERMS_VERSION, age: true };

async function dialog({ start = () => true, code = () => true, loadTexts = async () => TEXTS, auth = true } = {}) {
  const { createSignIn } = await import('../chatmodals.js');
  pending.clear(); // a code asked for in an earlier test would bring this dialog back on its code step
  const t = setup({ features: { chat: true, stream: true } });
  const calls = [], done = [];
  if (auth) t.net.auth = { account: null, start: (...a) => { calls.push(['start', ...a]); return start(...a); }, code: (...a) => { calls.push(['code', ...a]); return code(...a); } };
  else t.net.auth = null;
  const s = createSignIn(t.api, { onChange() {}, onDone: (m) => done.push(m), loadTexts });
  s.open(); await tick(); await tick();
  const m = s.el;
  const el = { input: m.all('si-input')[0], form: m.all('si-form')[0], err: m.all('si-err')[1], consentErr: m.all('si-err')[0], go: m.all('btn').find((b) => b.type === 'submit'), edit: m.all('si-code-edit')[0], editInput: m.all('si-code-field')[0], editSend: m.all('si-code-send')[0], addrEmail: m.all('si-code-email')[0], intro: m.all('si-intro')[0], junk: m.all('si-junk')[0], cont: m.all('btn').find((b) => /^continue$/i.test(b.textContent)), boxes: m.all('si-check') };
  el.form.requestSubmit = () => el.form.dispatch('submit'); // the stand-in's form has none
  const accept = () => { el.boxes.forEach((b) => { b.checked = true; b.dispatch('change'); }); el.cont.click(); };
  const submit = (v) => { el.input.value = v; el.form.dispatch('submit'); };
  return { s, calls, done, ...el, accept, submit, close: () => s.close() };
}

test('the texts did not load: Continue stays off, no address field, nothing sent', async () => {
  const d = await dialog({ loadTexts: async () => { throw new Error('offline'); } });
  assert.match(d.s.el.all('si-doc')[0].textContent, /could not load the texts/i);
  d.boxes.forEach((b) => { b.checked = true; b.dispatch('change'); });
  assert.equal(d.cont.disabled, true, 'both boxes ticked, but the texts were never shown');
  d.cont.click();
  assert.equal(d.s.step, 'consent');
  assert.match(d.consentErr.textContent, /accept the terms/i);
  assert.equal(d.form.hidden, true);
  assert.deepEqual(d.calls, []);
  d.close();
});

test('address step: a bad address or no connection sends nothing and says why; a refusal keeps the address', async () => {
  const answers = [false, true, true];
  const d = await dialog({ start: () => answers.shift() });
  d.accept();
  assert.equal(d.s.step, 'email');
  assert.equal(d.junk.hidden, true, 'the junk line waits until a code was mailed');
  for (const bad of ['', 'me', 'me@unr', 'a b@unr.edu', 'x'.repeat(116) + '@unr.edu']) {
    d.submit(bad);
    assert.match(d.err.textContent, /does not look like an email/i, JSON.stringify(bad));
  }
  assert.deepEqual(d.calls, [], 'nothing left the dialog');
  // typing clears the message
  d.input.value = 'm'; d.input.dispatch('input');
  assert.equal(d.err.textContent, '');
  // the link is down: the request is refused locally, the field is usable again
  d.submit('  Me@UNR.edu ');
  assert.deepEqual(d.calls[0], ['start', 'me@unr.edu', CONSENT], 'trimmed and lower-cased, with the consent');
  assert.match(d.err.textContent, /not connected/i);
  assert.equal(d.go.disabled, false); assert.equal(d.input.disabled, false);
  // sent: busy until the server answers, and a second submit meanwhile sends nothing
  d.submit('me@unr.edu');
  assert.equal(d.go.disabled, true); assert.match(d.go.textContent, /sending/i);
  d.form.dispatch('submit');
  assert.equal(d.calls.length, 2);
  // the server's refusals, each in words; the dialog stays on the address step with the address kept
  for (const [msg, re] of [
    [{ error: 'domain' }, /only @unr\.edu and @nevada\.unr\.edu addresses/i],
    [{ error: 'cooldown', retryS: 41.2 }, /wait 42 seconds/i],
    [{ error: 'rate', retryS: 600 }, /too many codes/i],
    [{ error: 'banned' }, /cannot use chat/i],
    [{ error: 'mail' }, /could not send the email/i],
    [{ error: 'disabled' }, /switched off/i],
  ]) {
    d.s.onAuth({ state: 'error', ...msg });
    assert.match(d.err.textContent, re, msg.error);
    assert.equal(d.s.step, 'email'); assert.equal(d.go.disabled, false);
  }
  assert.equal(d.input.value, 'me@unr.edu');
  d.close();
});

test('code step: only six digits go out; a wrong code says how many tries are left; Edit asks for a code for another address', async () => {
  const d = await dialog();
  d.accept(); d.submit('me@unr.edu');
  d.s.onAuth({ state: 'code_sent' });
  assert.equal(d.s.step, 'code');
  assert.equal(d.addrEmail.textContent, 'me@unr.edu');
  assert.match(d.addrEmail.parent.textContent, /six-digit code to me@unr\.edu/);
  assert.equal(d.junk.hidden, false);
  assert.equal(d.junk.textContent, 'No code after a minute? Check your Junk or Spam folder.');
  assert.doesNotMatch(d.intro.textContent, /your code is/i, 'no code on screen unless the test server sent one');
  assert.equal(d.input.value, '');
  d.submit('12345');
  assert.match(d.err.textContent, /not right/i);
  assert.equal(d.calls.length, 1, 'five digits are not sent');
  // typing: letters are dropped, and the sixth digit sends by itself
  d.input.value = '12a3 45x6'; d.input.dispatch('input');
  assert.equal(d.input.value, '123456');
  assert.deepEqual(d.calls.at(-1), ['code', 'me@unr.edu', '123456', CONSENT]);
  const sentCodes = () => d.calls.filter((c) => c[0] === 'code').length;
  const n = sentCodes();
  assert.equal(d.go.disabled, true); assert.match(d.go.textContent, /checking/i);
  d.s.onAuth({ state: 'error', error: 'bad_code', attemptsLeft: 4 });
  assert.match(d.err.textContent, /not right \(4 tries left\)/i);
  assert.equal(d.s.step, 'code'); assert.equal(d.go.disabled, false);
  d.s.onAuth({ state: 'error', error: 'bad_code', attemptsLeft: 1 });
  assert.match(d.err.textContent, /\(1 try left\)/i);
  assert.equal(sentCodes(), n, 'a refusal sends nothing by itself');
  // Edit (it replaced "Use a different email"): the address in a field, prefilled; the consent given is kept for the new request
  d.edit.click();
  assert.equal(d.s.step, 'code'); assert.equal(d.editInput.value, 'me@unr.edu');
  d.editInput.value = 'other@nevada.unr.edu'; d.editSend.click();
  assert.deepEqual(d.calls.at(-1), ['start', 'other@nevada.unr.edu', CONSENT]);
  d.close();
});

test('a code the test server sends back is shown as a test code; signed in closes the dialog and tells the caller once', async () => {
  const d = await dialog();
  d.accept(); d.submit('me@unr.edu');
  d.s.onAuth({ state: 'code_sent', code: '654321' });
  assert.match(d.intro.textContent, /test server.*no mail was sent.*654321/i);
  assert.equal(d.junk.hidden, true, 'a test code was not mailed');
  assert.equal(d.input.value, '654321');
  // anything but six digits is never put on screen (the answer to a Send new code, so the dialog takes it)
  d.edit.click(); d.editInput.value = 'me@unr.edu'; d.editSend.click();
  d.s.onAuth({ state: 'code_sent', code: '<b>1</b>' });
  assert.doesNotMatch(d.intro.textContent, /<b>/);
  d.submit('654321');
  d.s.onAuth({ state: 'signed_in', account: { pid: 'p1', name: 'Quiet Heron 42' } });
  assert.equal(d.s.isOpen, false);
  assert.equal(d.done.length, 1);
  // a late answer for a dialog that is closed changes nothing
  d.s.onAuth({ state: 'code_sent' }); d.s.onAuth({ state: 'error', error: 'bad_code' });
  assert.equal(d.s.isOpen, false);
});

test('sign-in switched off on the client side (no auth on the link): the dialog says so and sends nothing', async () => {
  const d = await dialog({ auth: false });
  d.accept(); d.submit('me@unr.edu');
  assert.match(d.err.textContent, /switched off/i);
  d.close();
});

test('the request throws or its promise fails: the dialog recovers with a message', async () => {
  const d = await dialog({ start: () => { throw new Error('boom'); } });
  d.accept(); d.submit('me@unr.edu');
  assert.match(d.err.textContent, /could not send the email/i);
  assert.equal(d.go.disabled, false);
  d.close();
  const p = await dialog({ start: () => Promise.reject(new Error('gone')) });
  p.accept(); p.submit('me@unr.edu'); await tick(); await tick();
  assert.match(p.err.textContent, /no answer from the server/i);
  assert.equal(p.go.disabled, false);
  p.close();
});
