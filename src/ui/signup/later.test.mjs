// "Code sent to ..." passes the first-visit tutorial's toast gate, and "Enter it later" hands the Welcome screen an
// onLater hook (src/ui/chatmodals.js createSignIn; the gate is src/ui/dialogue.js toastGateOpen; the forwarders are
// src/ui/chat.js and src/ui/hud.js). The Welcome screen's side is src/onboard/signup-later.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dialog, makeClock, CONSENT } from './testkit.mjs';
import * as pending from './pending.js';
import { codeSentToast, CODE_SENT_TOAST_OPTS } from './codesent.js';
import { toastGateOpen } from '../dialogue.js';
import { setup } from '../social/fakedom.js';

const TOAST = 'Code sent to me@example.com. Tap Sign up / sign in when you have it.';

test('the toast line lives in one place and is the line the dialog shows', () => {
  assert.equal(codeSentToast('me@example.com'), TOAST);
  assert.deepEqual({ ...CODE_SENT_TOAST_OPTS }, { force: true });
  assert.ok(Object.isFrozen(CODE_SENT_TOAST_OPTS), 'no caller can change it for the other');
  const src = readFileSync(new URL('../chatmodals.js', import.meta.url), 'utf8');
  assert.ok(!src.includes('Tap Sign up / sign in when you have it'), 'chatmodals.js has no copy of its own');
});

test('closed on the code step (Keep playing, X, the scrim, a host close): the toast carries { force: true }', async () => {
  const d = await dialog({ keepPlaying: true });
  await d.toCode('me@example.com');
  d.later.click();
  d.s.open(); d.closeX.click();
  d.s.open(); d.scrim.click();
  d.s.open(); d.s.close(); // Escape: the host closes the dialog
  assert.deepEqual(d.toasts, [TOAST, TOAST, TOAST, TOAST]);
  assert.deepEqual(d.toastOpts, [{ force: true }, { force: true }, { force: true }, { force: true }]);
});

test('the tutorial gate lets that toast through with the options the dialog passes, and only with them', () => {
  const api = { onboard: { tutorial: { active: true } } };
  assert.equal(toastGateOpen(api, CODE_SENT_TOAST_OPTS), true);
  assert.equal(toastGateOpen(api, { force: true }), true);
  assert.equal(toastGateOpen(api), false, 'without them the tutorial swallows it (the bug)');
  assert.equal(toastGateOpen(api, undefined), false);
  assert.equal(toastGateOpen({ onboard: { tutorial: { active: false } } }, undefined), true, 'no tutorial: as before');
});

test('Enter it later: onLater once with the pending address, after the close; the pending sign-up stays', async () => {
  const seen = [];
  let d;
  d = await dialog({ onLater: (x) => seen.push({ ...x, open: d.s.isOpen, pending: !!pending.get(d.clock.now()) }) });
  assert.equal(d.later.textContent, 'Enter it later');
  await d.toCode('me@example.com', { resendS: 60 });
  d.later.click();
  assert.deepEqual(seen, [{ email: 'me@example.com', open: false, pending: true }]);
  assert.equal(d.s.isOpen, false);
  assert.equal(pending.get(d.clock.now()).email, 'me@example.com');
  assert.deepEqual(d.toasts, [TOAST], 'the dialog\'s own close toast, as before');
  // back on the code step: the X, the scrim and a host close (Escape) never call it
  d.s.open(); assert.equal(d.s.step, 'code');
  d.closeX.click();
  d.s.open(); d.scrim.click();
  d.s.open(); d.s.close();
  assert.equal(seen.length, 1, 'only the later button calls onLater');
  // and the code is still enterable afterwards
  d.s.open(); d.submit('123456');
  assert.deepEqual(d.calls.at(-1), ['code', 'me@example.com', '123456', CONSENT]);
  d.s.close();
});

test('Enter it later after the code died while the step was open: onLater gets an empty address', async () => {
  const seen = [];
  const clock = makeClock();
  const d = await dialog({ clock, onLater: (x) => seen.push(x) });
  await d.toCode('me@example.com', { ttlS: 600 });
  clock.advance(600000);
  assert.equal(pending.get(clock.now()), null);
  d.later.click();
  assert.deepEqual(seen, [{ email: '' }]);
});

test('without onLater nothing changes: the later button only closes, pending kept, the toast as before', async () => {
  const d = await dialog();
  await d.toCode('me@example.com');
  d.later.click();
  assert.equal(d.s.isOpen, false);
  assert.ok(pending.get(d.clock.now()));
  assert.deepEqual(d.toasts, [TOAST]);
  d.s.open(); assert.equal(d.s.step, 'code');
  d.s.close();
});

test('the in-game chat forwards the toast options to its host (src/ui/chat.js)', async () => {
  pending.clear();
  const got = [];
  const c = setup();
  const { createChat } = await import('../chat.js');
  const chat = createChat(c.api, { ...c.opts, onToast: (t, o) => got.push([t, o]) });
  chat.bind(); chat.update(1); c.flush();
  pending.set({ email: 'me@example.com', consent: CONSENT, sentAt: Date.now(), resendAt: Date.now(), expiresAt: Date.now() + 600000 });
  chat._openSignIn();
  const modal = chat.modals[0];
  assert.equal(modal.hidden, false);
  assert.equal(modal.all('si-code-later')[0].textContent, 'Keep playing');
  modal.all('si-code-later')[0].click();
  assert.equal(modal.hidden, true);
  assert.deepEqual(got, [[TOAST, CODE_SENT_TOAST_OPTS]]);
  pending.clear();
});

test('the HUD forwards the chat\'s toast options to the toast line (src/ui/hud.js; source check: the HUD is not built in Node)', () => {
  const src = readFileSync(new URL('../hud.js', import.meta.url), 'utf8');
  assert.match(src, /createChat\(api, \{[\s\S]{0,400}?onToast: \(t, o\) => dlg\.showToast\(t, o\),/);
  assert.match(src, /showToast: \(t, opts\) => dlg\.showToast\(t, opts\)/, 'and ui.showToast keeps its options too');
});
