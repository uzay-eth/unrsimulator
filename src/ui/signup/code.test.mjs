// The email-code step (docs/designs/signup-compact.md Part A, no switch): the address with Edit, Resend with a countdown
// on the clock, the errors, Keep playing / Enter it later, and coming back to the code step.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dialog, makeClock, flush, CONSENT } from './testkit.mjs';
import * as pending from './pending.js';
import { authErrorText } from '../chatmodals.js';
import { initFunnel, getFunnel, _resetFunnel } from '../../funnel/index.js';

const TOAST = 'Code sent to me@example.com. Tap Sign up / sign in when you have it.';

for (const compact of [false, true]) {
  test(`code step (switch ${compact ? 'on' : 'off'}): the address with Edit, the junk hint, Sign in, Resend counting down, Keep playing`, async () => {
    const d = await dialog({ compact, keepPlaying: true });
    await d.toCode('me@example.com', { resendS: 45, ttlS: 600 });
    assert.equal(d.s.step, 'code');
    assert.equal(d.title.textContent, 'Enter your code');
    assert.equal(d.addr.hidden, false);
    assert.equal(d.addr.textContent, 'We sent a six-digit code to me@example.comEdit');
    assert.equal(d.addrEmail.tagName, 'B'); assert.equal(d.addrEmail.textContent, 'me@example.com');
    assert.equal(d.edit.getAttribute('aria-label'), 'Edit email address');
    assert.equal(d.editBox.hidden, true);
    assert.equal(d.intro.hidden, true, 'the address line says where the code went');
    assert.equal(d.junk.hidden, false); assert.equal(d.junk.textContent, 'No code after a minute? Check your Junk or Spam folder.');
    assert.equal(d.go.textContent, 'Sign in');
    assert.equal(d.resend.hidden, false); assert.equal(d.resend.textContent, 'Resend code in 0:45'); assert.equal(d.resend.disabled, true);
    assert.equal(d.later.hidden, false); assert.equal(d.later.textContent, 'Keep playing');
    assert.equal(d.err.getAttribute('role'), 'alert');
    assert.equal(d.fine.hidden, false);
    const p = pending.get(d.clock.now());
    assert.deepEqual(p, { email: 'me@example.com', consent: CONSENT, sentAt: d.clock.now(), resendAt: d.clock.now() + 45000, expiresAt: d.clock.now() + 600000 });
    d.s.close();
  });
}

test('Resend: the countdown follows the clock, then Resend asks again with the same address and consent', async () => {
  const d = await dialog();
  await d.toCode('me@example.com', { resendS: 60, ttlS: 600 });
  assert.equal(d.clock.running, 1, 'one interval while the code step is open');
  d.clock.advance(18000);
  assert.equal(d.resend.textContent, 'Resend code in 0:42'); assert.equal(d.resend.disabled, true);
  d.clock.advance(41000);
  assert.equal(d.resend.textContent, 'Resend code in 0:01');
  d.resend.click();
  assert.equal(d.calls.length, 1, 'disabled: nothing sent');
  d.clock.advance(1000);
  assert.equal(d.resend.textContent, 'Resend code'); assert.equal(d.resend.disabled, false);
  d.input.value = '12';
  d.resend.click();
  assert.deepEqual(d.calls.at(-1), ['start', 'me@example.com', CONSENT]);
  assert.equal(d.resend.textContent, 'Sending...'); assert.equal(d.resend.disabled, true);
  assert.equal(d.input.disabled, false, 'the code field stays usable'); assert.equal(d.go.disabled, false);
  // the answer has no resendS / ttlS (today's dev server): 60 s and 600 s
  d.s.onAuth({ state: 'code_sent' });
  assert.equal(d.resend.textContent, 'Resend code in 1:00'); assert.equal(d.resend.disabled, true);
  assert.equal(pending.get(d.clock.now()).expiresAt, d.clock.now() + 600000);
  for (const bad of [0, -1, 'x', null]) {
    d.clock.advance(60000); d.resend.click(); // each answer answers a Resend of its own
    d.s.onAuth({ state: 'code_sent', resendS: bad, ttlS: bad });
    assert.equal(d.resend.textContent, 'Resend code in 1:00', String(bad));
  }
  d.s.close();
  assert.equal(d.clock.running, 0, 'the interval stops with the dialog');
});

test('Resend: offline and no answer bring the button back with today\'s lines', async () => {
  // the email step's request goes out; then the link is down; then the request's promise fails
  const answers = [() => true, () => false, () => Promise.reject(new Error('gone'))];
  const d = await dialog({ start: () => (answers.shift() || (() => true))() });
  await d.toCode('me@example.com', { resendS: 1 });
  d.clock.advance(1000);
  d.resend.click();
  assert.equal(d.err.textContent, 'Not connected to the campus server right now. Try again in a moment.');
  assert.equal(d.resend.disabled, false); assert.equal(d.resend.textContent, 'Resend code');
  d.resend.click(); await flush(); await flush();
  assert.equal(d.err.textContent, 'No answer from the server. Try again.');
  assert.equal(d.resend.disabled, false);
  d.s.close();
});

test('cooldown corrects the countdown from retryS; rate keeps Resend off without a countdown; mail says check the address', async () => {
  const d = await dialog();
  await d.toCode('me@example.com', { resendS: 1 });
  d.clock.advance(1000);
  d.resend.click();
  d.s.onAuth({ state: 'error', error: 'cooldown', retryS: 30 });
  assert.equal(d.err.textContent, 'A code was just sent. Wait 30 seconds before asking for another.');
  assert.equal(d.resend.textContent, 'Resend code in 0:30'); assert.equal(d.resend.disabled, true);
  assert.equal(pending.get(d.clock.now()).resendAt, d.clock.now() + 30000, 'the pending sign-up follows');
  d.clock.advance(30000);
  assert.equal(d.resend.disabled, false);
  d.resend.click();
  d.s.onAuth({ state: 'error', error: 'mail' });
  assert.equal(d.err.textContent, 'We could not send the email. Check the address or try again in a moment.');
  assert.equal(d.resend.disabled, false);
  d.resend.click();
  d.s.onAuth({ state: 'error', error: 'rate', retryS: 600 });
  assert.equal(d.err.textContent, 'Too many codes asked for. Try again in 10 minutes.');
  assert.equal(d.resend.disabled, true); assert.equal(d.resend.textContent, 'Resend code');
  d.clock.advance(300000);
  assert.equal(d.resend.disabled, true); assert.equal(d.resend.textContent, 'Resend code');
  d.s.close();
});

test('expired: the new line, Resend at once, the field kept; locked and banned disable the field and Sign in; wrong code clears', async () => {
  const d = await dialog();
  // a new code is this dialog's only when it asked for one
  const newCode = () => { d.clock.advance(60000); d.resend.click(); d.s.onAuth({ state: 'code_sent' }); };
  await d.toCode('me@example.com');
  d.submit('123456');
  d.s.onAuth({ state: 'error', error: 'bad_code', attemptsLeft: 4 });
  assert.equal(d.err.textContent, 'That code is not right (4 tries left). Check the six digits.');
  assert.equal(d.input.value, '');
  d.submit('123456');
  d.s.onAuth({ state: 'error', error: 'expired' });
  assert.equal(d.err.textContent, 'That code has expired. Tap Resend code for a new one.');
  assert.equal(d.resend.disabled, false); assert.equal(d.resend.textContent, 'Resend code');
  assert.equal(d.input.value, '123456', 'expired does not clear the field (today\'s rule)');
  assert.ok(pending.get(d.clock.now()), 'expired keeps the pending sign-up: the address stays and Resend is offered');
  for (const [e, re] of [['locked', /^Too many wrong codes\. Try again in 15 minutes\.$/], ['banned', /^This account cannot use chat\.$/]]) {
    newCode();
    d.submit('111111');
    d.s.onAuth({ state: 'error', error: e, retryS: 900 });
    assert.match(d.err.textContent, re);
    assert.equal(d.input.disabled, true, e); assert.equal(d.go.disabled, true, e);
    assert.equal(d.input.value, '111111', e + ' does not clear the field');
    d.form.dispatch('submit');
    assert.equal(d.calls.filter((c) => c[0] === 'code').length, e === 'locked' ? 3 : 4, 'nothing more sent');
  }
  // a new code unlocks the field
  newCode();
  assert.equal(d.input.disabled, false); assert.equal(d.go.disabled, false);
  // without the option the shared texts are today's (chat.js and the UNR-verify dialog use them)
  assert.equal(authErrorText('expired'), 'That code has expired. Go back and ask for a new one.');
  assert.equal(authErrorText('mail'), 'We could not send the email. Try again in a moment.');
  assert.equal(authErrorText('expired', null, { resend: true }), 'That code has expired. Tap Resend code for a new one.');
  assert.equal(authErrorText('mail', null, { resend: true }), 'We could not send the email. Check the address or try again in a moment.');
  assert.equal(authErrorText({ error: 'locked', retryS: 60 }, null, { resend: true }), authErrorText({ error: 'locked', retryS: 60 }));
  d.s.close();
});

test('the code dies while the dialog is open: the expired line, Resend at once, the pending sign-up dropped', async () => {
  const d = await dialog();
  await d.toCode('me@example.com', { resendS: 60, ttlS: 120 });
  d.clock.advance(119000);
  assert.equal(d.err.textContent, '');
  d.clock.advance(1000);
  assert.equal(d.err.textContent, 'That code has expired. Tap Resend code for a new one.');
  assert.equal(d.resend.disabled, false);
  assert.equal(pending.get(d.clock.now()), null);
  d.resend.click();
  assert.deepEqual(d.calls.at(-1), ['start', 'me@example.com', CONSENT]);
  d.s.onAuth({ state: 'code_sent' });
  assert.ok(pending.get(d.clock.now()));
  d.s.close();
});

test('Edit: the address changes only when the code was sent; an error keeps the earlier address and its code usable', async () => {
  const d = await dialog();
  await d.toCode('me@example.com');
  d.edit.click();
  assert.equal(d.addr.hidden, true); assert.equal(d.editBox.hidden, false);
  assert.equal(d.editInput.value, 'me@example.com');
  assert.equal(d.editSend.textContent, 'Send new code'); assert.equal(d.editCancel.textContent, 'Cancel');
  assert.equal(d.input.disabled, false, 'the code field stays usable while editing'); assert.equal(d.go.disabled, false);
  // the email step's check
  d.editInput.value = 'not-an-address'; d.editSend.click();
  assert.equal(d.editErr.textContent, 'That does not look like an email address.');
  assert.equal(d.editErr.getAttribute('role'), 'alert');
  assert.equal(d.calls.length, 1);
  // refused by the server: the error under the field, the earlier address in force
  d.editInput.value = '  New@Mailinator.com '; d.editSend.click();
  assert.deepEqual(d.calls.at(-1), ['start', 'new@mailinator.com', CONSENT]);
  assert.equal(d.editSend.disabled, true); assert.equal(d.editSend.textContent, 'Sending...');
  assert.equal(d.input.disabled, false, 'the code field stays usable while the new code is asked for'); assert.equal(d.go.disabled, false);
  assert.equal(d.addrEmail.textContent, 'me@example.com');
  d.s.onAuth({ state: 'error', error: 'disposable' });
  assert.match(d.editErr.textContent, /disposable email addresses are not allowed/i);
  assert.equal(d.err.textContent, '');
  assert.equal(d.editSend.disabled, false);
  assert.equal(pending.get(d.clock.now()).email, 'me@example.com');
  // the earlier code still goes to the earlier address
  d.submit('222222');
  assert.deepEqual(d.calls.at(-1), ['code', 'me@example.com', '222222', CONSENT]);
  d.s.onAuth({ state: 'error', error: 'bad_code', attemptsLeft: 3 });
  assert.match(d.err.textContent, /3 tries left/);
  assert.equal(d.editBox.hidden, false, 'still editing');
  // Cancel: the address line again
  d.editCancel.click();
  assert.equal(d.addr.hidden, false); assert.equal(d.editBox.hidden, true);
  // sent: the address, the pending sign-up and the countdown follow
  d.edit.click();
  d.editInput.value = 'other@example.com';
  d.editInput.dispatch('keydown', { key: 'Enter' });
  assert.deepEqual(d.calls.at(-1), ['start', 'other@example.com', CONSENT]);
  assert.equal(d.addrEmail.textContent, 'me@example.com');
  d.clock.advance(5000);
  d.s.onAuth({ state: 'code_sent', resendS: 60 });
  assert.equal(d.addrEmail.textContent, 'other@example.com');
  assert.equal(d.addr.hidden, false); assert.equal(d.editBox.hidden, true);
  assert.equal(d.resend.textContent, 'Resend code in 1:00');
  const p = pending.get(d.clock.now());
  assert.equal(p.email, 'other@example.com'); assert.deepEqual(p.consent, CONSENT);
  d.submit('333333');
  assert.deepEqual(d.calls.at(-1), ['code', 'other@example.com', '333333', CONSENT]);
  d.s.close();
});

test('the test server\'s code: today\'s line and the prefill, with the address line and Edit still there', async () => {
  const d = await dialog();
  await d.toCode('me@example.com', { code: '654321' });
  assert.equal(d.intro.hidden, false);
  assert.equal(d.intro.textContent, 'Test server — no mail was sent. Your code is 654321.');
  assert.equal(d.input.value, '654321');
  assert.equal(d.junk.hidden, true);
  assert.equal(d.addr.hidden, false); assert.equal(d.addrEmail.textContent, 'me@example.com');
  d.s.close();
});

test('Keep playing, X and the scrim keep the pending sign-up and toast once; open() comes back on the code step', async () => {
  const d = await dialog({ keepPlaying: true });
  await d.toCode('me@example.com', { resendS: 60 });
  d.clock.advance(18000);
  d.later.click();
  assert.equal(d.s.isOpen, false);
  assert.deepEqual(d.toasts, [TOAST]);
  assert.equal(d.clock.running, 0);
  d.clock.advance(10000);
  d.s.open();
  assert.equal(d.s.step, 'code');
  assert.equal(d.addrEmail.textContent, 'me@example.com');
  assert.equal(d.resend.textContent, 'Resend code in 0:32', 'the countdown went on while closed');
  assert.equal(d.clock.running, 1);
  d.submit('123456');
  assert.deepEqual(d.calls.at(-1), ['code', 'me@example.com', '123456', CONSENT], 'the accepted terms are kept');
  d.s.onAuth({ state: 'error', error: 'bad_code', attemptsLeft: 4 });
  d.closeX.click();
  assert.equal(d.s.isOpen, false); assert.equal(d.toasts.length, 2);
  d.s.open();
  assert.equal(d.s.step, 'code');
  d.scrim.click();
  assert.equal(d.s.isOpen, false); assert.equal(d.toasts.length, 3);
  assert.deepEqual([...new Set(d.toasts)], [TOAST]);
  // past the code's life: the consent step again, nothing ticked
  d.clock.advance(600000);
  d.s.open(); await flush();
  assert.equal(d.s.step, 'consent');
  assert.ok(d.boxes.every((b) => !b.checked));
  d.s.close();
  assert.equal(d.toasts.length, 3, 'no toast for a closed consent step');
});

test('"Enter it later" on the Welcome screen (the default); no toast without a host toast', async () => {
  const d = await dialog({ toast: false });
  assert.equal(d.later.textContent, 'Enter it later');
  await d.toCode('me@example.com');
  d.later.click();
  assert.equal(d.s.isOpen, false);
  assert.ok(pending.get(d.clock.now()));
});

test('the two dialogs share the pending sign-up: a code asked for on one is entered on the other', async () => {
  const clock = makeClock();
  const welcome = await dialog({ clock });
  await welcome.toCode('me@example.com', { resendS: 60 });
  welcome.later.click();
  const game = await dialog({ clock, keepPlaying: true, keepPending: true });
  assert.equal(game.s.step, 'code');
  assert.equal(game.addrEmail.textContent, 'me@example.com');
  game.submit('123456');
  assert.deepEqual(game.calls.at(-1), ['code', 'me@example.com', '123456', CONSENT]);
  game.s.onAuth({ state: 'signed_in', account: { pid: 'p1' } });
  welcome.s.onAuth({ state: 'signed_in', account: { pid: 'p1' } });
  assert.equal(game.s.isOpen, false);
  assert.equal(game.done.length, 1);
  assert.equal(pending.get(clock.now()), null, 'signed in: nothing pending');
  assert.deepEqual(game.toasts, [], 'no toast when the dialog closes on signing in');
  game.s.open(); await flush();
  assert.equal(game.s.step, 'consent');
  game.s.close();
});

test('a terms refusal drops the pending sign-up', async () => {
  const d = await dialog();
  await d.toCode('me@example.com');
  d.submit('123456');
  d.s.onAuth({ state: 'error', error: 'terms' });
  assert.equal(pending.get(d.clock.now()), null);
  assert.equal(d.s.step, 'consent');
  d.s.close();
  d.s.open(); await flush();
  assert.equal(d.s.step, 'consent');
  d.s.close();
});

test('closed while Resend was on its way: the pending sign-up follows the new code', async () => {
  const d = await dialog();
  await d.toCode('me@example.com', { resendS: 1 });
  d.clock.advance(1000);
  d.resend.click();
  d.later.click();
  d.clock.advance(2000);
  d.s.onAuth({ state: 'code_sent', resendS: 60, ttlS: 600 });
  assert.equal(pending.get(d.clock.now()).resendAt, d.clock.now() + 60000);
  d.s.open();
  assert.equal(d.resend.textContent, 'Resend code in 1:00'); assert.equal(d.resend.disabled, true);
  d.s.close();
});

test('openAccept ignores a pending sign-up', async () => {
  const d = await dialog();
  await d.toCode('me@example.com');
  d.later.click();
  d.s.openAccept(() => {}); await flush();
  assert.equal(d.s.step, 'consent');
  assert.equal(d.title.textContent, 'New chat rules');
  d.s.close();
  assert.ok(pending.get(d.clock.now()), 'still pending for the sign-in dialog');
});

// ---- whose answer is it: the code requests in flight, the other dialog on the page, the consent ----

test('a late code_sent after a reopen on the consent step changes nothing, and nothing goes out without consent', async () => {
  const d = await dialog();
  d.accept(); d.submit('me@example.com');
  d.closeX.click();
  d.s.open(); await flush();
  assert.equal(d.s.step, 'consent');
  d.s.onAuth({ state: 'code_sent', resendS: 60, ttlS: 600 });
  assert.equal(d.s.step, 'consent');
  assert.equal(d.consentBox.hidden, false); assert.equal(d.form.hidden, true);
  assert.equal(pending.get(d.clock.now()), null);
  // the code field's form, submitted anyway, sends no code without a consent
  d.input.value = '123456'; d.form.dispatch('submit');
  assert.equal(d.s.step, 'consent');
  assert.deepEqual(d.calls, [['start', 'me@example.com', CONSENT]]);
  d.s.close();
});

test('two dialogs on one page: only the one that asked takes the code', async () => {
  const clock = makeClock();
  const a = await dialog({ clock });
  a.accept(); a.submit('a@example.com');
  const b = await dialog({ clock, share: a });
  assert.equal(b.s.step, 'consent');
  for (const x of [a, b]) x.s.onAuth({ state: 'code_sent', resendS: 60, ttlS: 600 });
  assert.equal(a.s.step, 'code'); assert.equal(a.addrEmail.textContent, 'a@example.com');
  assert.equal(b.s.step, 'consent'); assert.equal(b.consentBox.hidden, false);
  const p = pending.get(clock.now());
  assert.equal(p.email, 'a@example.com'); assert.deepEqual(p.consent, CONSENT);
  a.s.close(); b.s.close();
});

test('"New chat rules" (openAccept) ignores a code_sent, even one its earlier sign-up asked for', async () => {
  const d = await dialog({ keepPlaying: true });
  await d.toCode('me@example.com', { resendS: 1 });
  d.clock.advance(1000); d.resend.click();
  d.later.click();
  d.s.openAccept(() => {}); await flush();
  d.s.onAuth({ state: 'code_sent' });
  assert.equal(d.s.step, 'consent'); assert.equal(d.title.textContent, 'New chat rules');
  assert.equal(d.consentBox.hidden, false); assert.equal(d.form.hidden, true);
  d.s.close();
  const e = await dialog({ open: false });
  e.s.openAccept(() => {}); await flush();
  e.s.onAuth({ state: 'code_sent' });
  assert.equal(e.s.step, 'consent'); assert.equal(e.title.textContent, 'New chat rules');
  assert.equal(pending.get(e.clock.now()), null);
  e.s.close();
});

test('the first Send code, closed before the answer: the code is kept and opening lands on the code step', async () => {
  const d = await dialog();
  d.accept(); d.submit('me@example.com');
  d.closeX.click();
  d.s.onAuth({ state: 'code_sent', resendS: 60, ttlS: 600 });
  assert.equal(d.s.isOpen, false);
  const p = pending.get(d.clock.now());
  assert.equal(p.email, 'me@example.com'); assert.deepEqual(p.consent, CONSENT);
  d.s.open();
  assert.equal(d.s.step, 'code'); assert.equal(d.addrEmail.textContent, 'me@example.com');
  assert.equal(d.go.disabled, false); assert.equal(d.go.textContent, 'Sign in');
  d.submit('123456');
  assert.deepEqual(d.calls.at(-1), ['code', 'me@example.com', '123456', CONSENT]);
  d.s.close();
});

test('signed_out (this page is a guest) keeps the pending sign-up, open or closed', async () => {
  const d = await dialog();
  await d.toCode('me@example.com');
  d.s.onAuth({ state: 'signed_out' });
  assert.equal(d.s.step, 'code'); assert.equal(d.addr.hidden, false);
  assert.ok(pending.get(d.clock.now()));
  d.later.click();
  d.s.onAuth({ state: 'signed_out' });
  assert.equal(pending.get(d.clock.now()).email, 'me@example.com');
  d.s.open();
  assert.equal(d.s.step, 'code'); assert.equal(d.addrEmail.textContent, 'me@example.com');
  d.s.close();
});

test('signed_in with Send new code on its way and a rate refusal behind: the next sign-up starts clean', async () => {
  const clock = makeClock();
  const a = await dialog({ clock });
  await a.toCode('me@example.com', { resendS: 1 });
  clock.advance(1000); a.resend.click();
  a.s.onAuth({ state: 'error', error: 'rate', retryS: 600 });
  assert.equal(a.resend.disabled, true);
  a.edit.click(); a.editInput.value = 'other@example.com'; a.editSend.click();
  assert.equal(a.editSend.textContent, 'Sending...');
  a.s.onAuth({ state: 'signed_in', account: { pid: 'p' } });
  assert.equal(a.s.isOpen, false);
  // a new sign-up on the other dialog of the page, then this one opens it
  const b = await dialog({ clock, share: a, keepPlaying: true });
  b.accept(); b.submit('new@example.com');
  for (const x of [a, b]) x.s.onAuth({ state: 'code_sent', resendS: 1, ttlS: 600 });
  b.later.click();
  a.s.open();
  assert.equal(a.s.step, 'code'); assert.equal(a.addrEmail.textContent, 'new@example.com');
  a.edit.click();
  assert.equal(a.editSend.disabled, false); assert.equal(a.editSend.textContent, 'Send new code');
  assert.equal(a.editCancel.disabled, false); assert.equal(a.editInput.disabled, false);
  a.editCancel.click();
  clock.advance(1000);
  assert.equal(a.resend.disabled, false, 'the earlier rate refusal does not block this sign-up'); assert.equal(a.resend.textContent, 'Resend code');
  a.s.close();
});

for (const e of ['disposable', 'mail']) {
  test(`a Resend refused (${e}) while the dialog is closed: reopening finds Resend and Send new code usable`, async () => {
    const d = await dialog({ keepPlaying: true });
    await d.toCode('me@example.com', { resendS: 1 });
    d.clock.advance(1000); d.resend.click();
    d.later.click();
    d.s.onAuth({ state: 'error', error: e });
    assert.equal(d.err.textContent, '', 'nothing written while closed');
    assert.ok(pending.get(d.clock.now()));
    d.s.open();
    assert.equal(d.resend.textContent, 'Resend code'); assert.equal(d.resend.disabled, false);
    assert.equal(d.err.textContent, '');
    d.edit.click();
    assert.equal(d.editSend.textContent, 'Send new code'); assert.equal(d.editSend.disabled, false);
    d.s.close();
  });
}

test('Resend on its way, Keep playing, 25 s with no answer: ended without a word; reopening finds Resend usable', async (t) => {
  const d = await dialog({ keepPlaying: true });
  await d.toCode('me@example.com', { resendS: 1 });
  d.clock.advance(1000);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  d.resend.click();
  d.later.click();
  t.mock.timers.tick(25000);
  assert.equal(d.err.textContent, '', 'no timeout line written while closed');
  // the late answer is no longer this dialog's
  d.s.onAuth({ state: 'code_sent', resendS: 300 });
  assert.equal(pending.get(d.clock.now()).resendAt, d.clock.now(), 'the pending sign-up keeps its own countdown');
  d.s.open();
  assert.equal(d.err.textContent, '');
  assert.equal(d.resend.textContent, 'Resend code'); assert.equal(d.resend.disabled, false);
  d.resend.click();
  assert.deepEqual(d.calls.at(-1), ['start', 'me@example.com', CONSENT]);
  d.s.close();
  t.mock.timers.reset();
});

test('Send code on its way, closed, 25 s with no answer: ended without a word; a late answer is not taken', async (t) => {
  const d = await dialog();
  d.accept();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  d.submit('me@example.com');
  d.closeX.click();
  t.mock.timers.tick(25000);
  assert.equal(d.err.textContent, '');
  assert.equal(d.go.disabled, false);
  d.s.onAuth({ state: 'code_sent' });
  assert.equal(pending.get(d.clock.now()), null);
  t.mock.timers.reset();
});

test('Send new code and a code check both on their way: banned and bad_code are the check\'s, the new code still waits', async () => {
  const d = await dialog();
  await d.toCode('me@example.com');
  d.edit.click(); d.editInput.value = 'other@example.com'; d.editSend.click();
  d.submit('123456');
  assert.equal(d.go.textContent, 'Checking...'); assert.equal(d.editSend.textContent, 'Sending...');
  d.s.onAuth({ state: 'error', error: 'banned' });
  assert.equal(d.err.textContent, 'This account cannot use chat.');
  assert.equal(d.editErr.textContent, '');
  assert.equal(d.input.disabled, true); assert.equal(d.go.disabled, true);
  assert.equal(d.go.textContent, 'Sign in', 'not left on Checking...');
  assert.equal(d.editSend.textContent, 'Sending...'); assert.equal(d.editSend.disabled, true);
  d.s.close();
  // bad_code when the check is no longer busy (the dialog was reopened meanwhile)
  const e = await dialog({ keepPlaying: true });
  await e.toCode('me@example.com');
  e.submit('123456');
  e.later.click(); e.s.open();
  assert.equal(e.go.textContent, 'Sign in');
  e.edit.click(); e.editInput.value = 'other@example.com'; e.editSend.click();
  e.input.value = '98';
  e.s.onAuth({ state: 'error', error: 'bad_code', attemptsLeft: 2 });
  assert.match(e.err.textContent, /2 tries left/);
  assert.equal(e.editErr.textContent, '');
  assert.equal(e.input.value, '', 'the wrong code is cleared');
  assert.equal(e.editSend.textContent, 'Sending...'); assert.equal(e.editSend.disabled, true);
  e.s.onAuth({ state: 'code_sent' });
  assert.equal(e.addrEmail.textContent, 'other@example.com', 'the new code is still taken');
  e.s.close();
});

test('Send new code refused for another address: cooldown leaves this address\'s Resend alone; locked leaves the code field', async () => {
  const d = await dialog();
  await d.toCode('me@example.com', { resendS: 1 });
  d.clock.advance(1000);
  assert.equal(d.resend.disabled, false);
  const before = pending.get(d.clock.now()).resendAt;
  d.edit.click(); d.editInput.value = 'other@example.com'; d.editSend.click();
  d.s.onAuth({ state: 'error', error: 'cooldown', retryS: 45 });
  assert.equal(d.editErr.textContent, 'A code was just sent. Wait 45 seconds before asking for another.');
  assert.equal(d.err.textContent, '');
  assert.equal(d.resend.disabled, false); assert.equal(d.resend.textContent, 'Resend code');
  assert.equal(pending.get(d.clock.now()).resendAt, before);
  d.input.value = '12345';
  d.editSend.click();
  d.s.onAuth({ state: 'error', error: 'locked', retryS: 900 });
  assert.match(d.editErr.textContent, /Too many wrong codes/);
  assert.equal(d.input.disabled, false); assert.equal(d.go.disabled, false);
  assert.equal(d.input.value, '12345', 'the digits typed are kept');
  d.s.close();
});

test('a Resend refusal keeps the digits typed in the code field', async () => {
  const d = await dialog();
  await d.toCode('me@example.com', { resendS: 1 });
  for (const msg of [{ error: 'cooldown', retryS: 1 }, { error: 'mail' }, { error: 'rate', retryS: 1 }]) {
    d.clock.advance(1000);
    d.input.value = '12';
    d.resend.click();
    assert.equal(d.resend.textContent, 'Sending...', msg.error);
    d.s.onAuth({ state: 'error', ...msg });
    assert.equal(d.input.value, '12', msg.error); assert.equal(d.input.disabled, false, msg.error);
  }
  d.s.close();
});

test('Cancel and the edit field are off while Send new code is on its way', async () => {
  const d = await dialog();
  await d.toCode('me@example.com');
  d.edit.click(); d.editInput.value = 'other@example.com'; d.editSend.click();
  assert.equal(d.editCancel.disabled, true); assert.equal(d.editInput.disabled, true);
  d.editCancel.click();
  assert.equal(d.editBox.hidden, false, 'still editing');
  d.s.onAuth({ state: 'error', error: 'mail' });
  assert.equal(d.editCancel.disabled, false); assert.equal(d.editInput.disabled, false);
  d.editCancel.click();
  assert.equal(d.editBox.hidden, true);
  d.s.close();
});

test('terms with a code check and Send new code both on their way: both end, the consent step, nothing pending', async () => {
  const d = await dialog();
  await d.toCode('me@example.com');
  d.edit.click(); d.editInput.value = 'other@example.com'; d.editSend.click();
  d.submit('123456');
  d.s.onAuth({ state: 'error', error: 'terms' });
  assert.equal(d.s.step, 'consent');
  assert.equal(pending.get(d.clock.now()), null);
  assert.equal(d.go.disabled, false); assert.notEqual(d.go.textContent, 'Checking...');
  assert.equal(d.editSend.disabled, false); assert.equal(d.editSend.textContent, 'Send new code');
  // a late code_sent for the edit is no longer this dialog's
  d.s.onAuth({ state: 'code_sent' });
  assert.equal(d.s.step, 'consent');
  d.s.close();
});

test('funnel: signup_code_sent once, for the first code of a sign-up only', async () => {
  _resetFunnel();
  initFunnel({});
  const marks = [];
  getFunnel().mark = (m) => marks.push(m);
  try {
    const d = await dialog();
    const other = await dialog({ share: d }); // the page's other dialog, open on its consent step
    d.accept(); d.submit('me@example.com');
    for (const x of [d, other]) x.s.onAuth({ state: 'code_sent', resendS: 1 });
    assert.equal(other.s.step, 'consent');
    other.s.close();
    assert.deepEqual(marks.filter((m) => m === 'signup_code_sent'), ['signup_code_sent']);
    d.clock.advance(1000); d.resend.click(); d.s.onAuth({ state: 'code_sent', resendS: 1 });
    d.edit.click(); d.editInput.value = 'other@example.com'; d.editSend.click(); d.s.onAuth({ state: 'code_sent' });
    assert.equal(d.addrEmail.textContent, 'other@example.com');
    assert.deepEqual(marks.filter((m) => m === 'signup_code_sent'), ['signup_code_sent'], 'not for Resend or Send new code');
    d.s.close();
  } finally { _resetFunnel(); }
});

test('Send code on its way, closed through close(), 25 s with no answer: ended without a word; a late answer is not taken', async (t) => {
  const d = await dialog();
  d.accept();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  d.submit('me@example.com');
  d.s.close(); // Escape in game, "Play as visitor" on the Welcome screen
  t.mock.timers.tick(25000);
  d.s.onAuth({ state: 'code_sent' });
  assert.equal(pending.get(d.clock.now()), null);
  d.s.open();
  assert.equal(d.s.step, 'consent');
  assert.equal(d.err.textContent, ''); assert.equal(d.consentErr.textContent, '');
  d.s.close();
  t.mock.timers.reset();
});

test('two dialogs: a Send code ended by a reopen on the other\'s sign-up does not take that sign-up\'s next code', async () => {
  const clock = makeClock();
  const a = await dialog({ clock });
  a.accept();
  const b = await dialog({ clock, share: a });
  b.accept(); b.submit('b@example.com');
  for (const x of [a, b]) x.s.onAuth({ state: 'code_sent', resendS: 1, ttlS: 600 });
  assert.equal(a.s.step, 'email'); assert.equal(b.s.step, 'code');
  a.submit('a@example.com');
  a.s.close();
  a.s.open();
  assert.equal(a.s.step, 'code'); assert.equal(a.addrEmail.textContent, 'b@example.com');
  clock.advance(1000); b.resend.click();
  for (const x of [b, a]) x.s.onAuth({ state: 'code_sent', resendS: 60, ttlS: 600 });
  assert.equal(pending.get(clock.now()).email, 'b@example.com');
  assert.equal(a.addrEmail.textContent, 'b@example.com');
  a.s.close(); b.s.close();
});

test('invalid answers the code check like locked: Sign in usable at once, the words in the dialog\'s line', async () => {
  const d = await dialog();
  await d.toCode('me@example.com');
  d.submit('123456');
  assert.equal(d.go.textContent, 'Checking...');
  d.s.onAuth({ state: 'error', error: 'invalid' });
  assert.equal(d.go.disabled, false); assert.equal(d.go.textContent, 'Sign in'); assert.equal(d.input.disabled, false);
  assert.equal(d.err.textContent, 'That does not look like an email address.');
  d.s.close();
});

test('Send code answered with a code-check refusal (banned): the button is usable at once, the words shown', async () => {
  const d = await dialog();
  d.accept(); d.submit('me@example.com');
  assert.equal(d.go.textContent, 'Sending...');
  d.s.onAuth({ state: 'error', error: 'banned' });
  assert.equal(d.go.disabled, false); assert.equal(d.go.textContent, 'Send code'); assert.equal(d.input.disabled, false);
  assert.equal(d.err.textContent, 'This account cannot use chat.');
  d.s.onAuth({ state: 'code_sent' });
  assert.equal(pending.get(d.clock.now()), null, 'the request ended with its answer');
  d.s.close();
});
