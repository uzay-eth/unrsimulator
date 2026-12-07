// The chat is always on screen (Can, 2026-12-04) once the chat switch is on (the server's features.chat, CHAT_ENABLED):
// incoming lines are always visible. On desktop the panel is open and cannot be folded (nothing remembered as "closed");
// on a phone it rests as a strip with the last lines and a tap opens the panel. While the switch is off the chat folds,
// previews and remembers exactly as before (the last tests here). Runs src/ui/chat.js against a small DOM stand-in (no
// browser on the test machine).
import test from 'node:test';
import assert from 'node:assert/strict';

import { make, line, texts } from './fakedom.js';
const ON = { chat: true, stream: true };   // the chat switch on (always on screen)

test('desktop: the chat is open from the first frame and cannot be folded, also with an old remembered "closed"', async () => {
  const t = await make({ features: ON, stored: 'closed' });
  assert.equal(t.root.hidden, false);
  assert.equal(t.root.classList.contains('is-always'), true);
  assert.equal(t.chat.isOpen, true);
  assert.equal(t.root.classList.contains('is-collapsed'), false);
  t.chat._collapse(true); t.flush(); // the calm HUD's one-time fold, and any other caller
  assert.equal(t.chat.isOpen, true);
  assert.equal(t.root.classList.contains('is-collapsed'), false);
  const fold = t.root.all('chat-ico').find((b) => /last lines/i.test(b.getAttribute('aria-label') || ''));
  assert.ok(fold && fold.hidden, 'no fold button on desktop');
  assert.deepEqual(t.writes, [], 'nothing about open or closed is stored');
});

test('desktop: a new Campus or Nearby line is in the open view at once, without a click', async () => {
  const t = await make({ features: ON });
  t.emit('chat', line(1, 'campus', 'Ana', 'hello campus'));
  t.emit('chat', line(2, 'near', 'Ben', 'hi from nearby'));
  assert.deepEqual(texts(t.log), ['hello campus', 'hi from nearby']);
  const near = t.log.all('chat-line')[1];
  assert.equal(near.all('chat-chtag')[0]?.textContent, 'Nearby');
  // nothing is counted as unread: both lines are on screen
  assert.ok(t.root.all('badge').every((b) => b.hidden));
  // the Nearby tab still shows only Nearby lines
  t.chat._setTab('near'); t.flush();
  assert.deepEqual(texts(t.log), ['hi from nearby']);
});

test('switch off, desktop: system lines and the simulated stream show as before', async () => {
  const t = await make({ features: { stream: true } });
  t.emit('sys', { text: 'The campus is busy tonight.' });
  t.emit('chat', line(3, 'campus', 'Cleo', 'Library is packed'));
  assert.deepEqual(texts(t.log), ['The campus is busy tonight.', 'Library is packed']);
  // typing is off: quick phrases, no text field
  assert.equal(t.root.all('chat-form')[0].hidden, true);
  assert.equal(t.root.all('chat-quick')[0].hidden, false);
});

test('chat off (no stream, no chat, no pm): nothing is shown, as today', async () => {
  const t = await make({ features: {} });
  assert.equal(t.root.hidden, true);
});

test('phone: rests as a strip with the last lines; a tap opens the panel and the fold returns to the strip', async () => {
  const t = await make({ mobile: true, features: ON, stored: 'open' });
  assert.equal(t.chat.isOpen, false);
  assert.equal(t.strip.hidden, false);
  assert.ok(t.bar.all('chat-bar-t')[0].hidden && t.bar.all('chat-bar-prev')[0].hidden, 'the strip replaces the title and the one-line preview');
  assert.equal(t.root.classList.contains('is-collapsed'), true);
  for (let i = 1; i <= 15; i++) t.emit('chat', line(i, i % 2 ? 'campus' : 'near', 'P' + i, 'line ' + i));
  const shown = texts(t.strip);
  assert.ok(shown.length >= 3 && shown.length <= 12, 'a few lines rendered, three visible by CSS');
  assert.equal(shown[shown.length - 1], 'line 15');
  assert.deepEqual(shown.slice(-3), ['line 13', 'line 14', 'line 15']);
  // each strip line carries the name (the MMO shell hides a blocked person's lines by .chat-name)
  assert.equal(t.strip.all('chat-line').at(-1).all('chat-name')[0].textContent, 'P15');
  assert.ok(t.root.all('badge').every((b) => b.hidden), 'lines in the strip are seen, not unread');
  t.bar.click(); t.flush();
  assert.equal(t.chat.isOpen, true);
  const fold = t.root.all('chat-ico').find((b) => /last lines/i.test(b.getAttribute('aria-label') || ''));
  assert.equal(fold.hidden, false);
  fold.click(); t.flush();
  assert.equal(t.chat.isOpen, false);
  assert.deepEqual(t.writes, [], 'nothing about open or closed is stored');
});

test('phone strip: a blocked account never shows, also after the block arrives', async () => {
  const t = await make({ mobile: true, features: ON });
  t.emit('chat', line(1, 'campus', 'Ana', 'first'));
  t.emit('chat', line(2, 'campus', 'Troll', 'rude words', 'bad'));
  assert.ok(texts(t.strip).includes('rude words'));
  t.emit('blocked', { ids: ['bad'] });
  assert.deepEqual(texts(t.strip), ['first']);
  t.emit('chat', line(3, 'near', 'Troll', 'more rude words', 'bad'));
  assert.deepEqual(texts(t.strip), ['first']);
  t.bar.click(); t.flush();
  assert.deepEqual(texts(t.log), ['first']);
});

test('typing: Enter opens the input where one exists, game keys stay inside it, Esc leaves it', async () => {
  const t = await make({ features: { chat: true, stream: true }, account: { pid: 'me', name: 'Me' } });
  const input = t.root.all('chat-input')[0];
  assert.equal(t.chat.focusInput(), true);
  assert.equal(globalThis.document.activeElement, input);
  assert.equal(t.typingCalls.at(-1), true);
  for (const k of ['keydown', 'keyup', 'keypress']) assert.equal(input.dispatch(k, { key: 'w' }).stopped, true, k + ' does not reach the game');
  const esc = input.dispatch('keydown', { key: 'Escape' });
  assert.equal(esc.stopped, true);
  assert.notEqual(globalThis.document.activeElement, input);
});

test('typing on a phone: Enter opens the panel from the strip and focuses the field', async () => {
  const t = await make({ mobile: true, features: { chat: true, stream: true }, account: { pid: 'me', name: 'Me' } });
  assert.equal(t.chat.isOpen, false);
  t.chat.focusInput(); t.flush();
  assert.equal(t.chat.isOpen, true);
  assert.equal(globalThis.document.activeElement, t.root.all('chat-input')[0]);
});

test('switch off: Enter opens nothing to type into (the quick phrases stay)', async () => {
  const t = await make({ features: { stream: true } });
  assert.equal(t.chat.focusInput(), true);
  assert.equal(globalThis.document.activeElement, null);
  assert.equal(t.chat.isOpen, true);
});

test('unread: what is on screen is cleared before any badge is painted (fold to the strip; Messages -> Campus)', async () => {
  // phone: Campus lines arrive while the panel shows Nearby; folding to the strip shows them: no badge, no red border
  const p = await make({ mobile: true, features: ON });
  p.bar.click(); p.flush();
  p.chat._setTab('near'); p.flush();
  p.emit('chat', line(1, 'campus', 'Ana', 'one'));
  p.emit('chat', line(2, 'campus', 'Ana', 'two'));
  const campusBadge = () => p.root.all('chat-tab')[0].all('badge')[0];
  assert.equal(campusBadge().hidden, false, 'unread while Nearby is shown');
  p.chat._collapse(true); p.flush();
  assert.ok(p.root.all('badge').every((b) => b.hidden), 'no badge on the strip');
  assert.equal(p.bar.classList.contains('has-unread'), false);
  // desktop with PMs: a Nearby line arrives on the Messages tab; switching to Campus shows it: the Nearby tab has no badge
  const d = await make({ features: { ...ON, pm: true }, account: { pid: 'meme12345678', name: 'Me' } });
  d.chat._setTab('messages'); d.flush();
  d.emit('chat', line(3, 'near', 'Ben', 'near line'));
  const nearBadge = () => d.root.all('chat-tab')[1].all('badge')[0];
  assert.equal(nearBadge().hidden, false);
  d.chat._setTab('campus'); d.flush();
  assert.equal(nearBadge().hidden, true);
  assert.deepEqual(texts(d.log), ['near line']);
});

// ---- the chat switch off (live today): nothing of "always on screen" applies

test('switch off, desktop: the chat folds to its bar, remembers it, and shows a one-line preview there', async () => {
  const t = await make({ stored: 'closed' });
  assert.equal(t.root.classList.contains('is-always'), false);
  assert.equal(t.chat.isOpen, false, 'a remembered "closed" is kept');
  assert.equal(t.strip.hidden, true, 'no strip');
  assert.equal(t.bar.all('chat-bar-t')[0].hidden, false);
  t.emit('chat', line(1, 'campus', 'Ana', 'hello campus'));
  assert.equal(t.bar.all('chat-bar-prev')[0].textContent, 'Ana: hello campus');
  assert.equal(t.bar.all('chat-bar-prev')[0].hidden, false);
  assert.equal(t.bar.classList.contains('has-unread'), true, 'a line behind the folded bar is unread');
  t.bar.click(); t.flush();
  assert.equal(t.chat.isOpen, true);
  assert.deepEqual(t.writes.at(-1), ['unr-sim-chat-v1', 'open']);
  const fold = t.root.all('chat-ico').find((b) => /collapse chat/i.test(b.getAttribute('aria-label') || ''));
  assert.ok(fold && !fold.hidden, 'the fold button is there on desktop');
  fold.click(); t.flush();
  assert.equal(t.chat.isOpen, false);
  assert.deepEqual(t.writes.at(-1), ['unr-sim-chat-v1', 'closed']);
});

test('switch off: the Campus view shows Campus lines only; a Nearby line waits behind its tab with a badge', async () => {
  const t = await make();
  t.emit('chat', line(1, 'campus', 'Ana', 'hello campus'));
  t.emit('chat', line(2, 'near', 'Ben', 'hi from nearby'));
  assert.deepEqual(texts(t.log), ['hello campus']);
  assert.equal(t.log.all('chat-chtag').length, 0);
  assert.equal(t.root.all('chat-tab')[1].all('badge')[0].hidden, false);
  assert.equal(t.root.all('chat-tab')[0].title, 'Everyone on campus');
  t.chat._setTab('near'); t.flush();
  assert.deepEqual(texts(t.log), ['hi from nearby']);
});

test('switch off, phone: starts folded to the bar (no strip) and a remembered "open" is kept', async () => {
  const a = await make({ mobile: true });
  assert.equal(a.chat.isOpen, false);
  assert.equal(a.strip.hidden, true);
  assert.equal(a.strip.all('chat-line').length, 0, 'the strip is not even filled');
  const b = await make({ mobile: true, stored: 'open' });
  assert.equal(b.chat.isOpen, true);
});

test('the switch turning on and off while the page is open', async () => {
  // desktop, folded and remembered: the switch on opens it for good; off brings the remembered state back
  const d = await make({ stored: 'closed' });
  assert.equal(d.chat.isOpen, false);
  d.net.features = { chat: true, pm: false, stream: true }; d.chat.update(1); d.flush();
  assert.equal(d.chat.isOpen, true);
  assert.equal(d.root.classList.contains('is-always'), true);
  // a desktop's tab row never becomes a scroll box (its tabs keep their focus ring; review of #163, Neon)
  const tabs = d.root.all('chat-tabs')[0];
  assert.equal(tabs.classList.contains('allow-scroll'), false);
  d.chat._collapse(true); d.flush();
  assert.equal(d.chat.isOpen, true);
  d.net.features = { chat: false, pm: false, stream: true }; d.chat.update(1); d.flush();
  assert.equal(d.root.classList.contains('is-always'), false);
  assert.equal(d.chat.isOpen, false, 'back to the remembered "closed"');
  assert.deepEqual(d.writes, [], 'always on screen stored nothing');
  // phone, open and remembered: the switch on rests it as the strip
  const p = await make({ mobile: true, stored: 'open' });
  assert.equal(p.chat.isOpen, true);
  p.net.features = { chat: true, pm: false, stream: true }; p.chat.update(1); p.flush();
  assert.equal(p.chat.isOpen, false);
  assert.equal(p.strip.hidden, false);
  // a phone's tab row may scroll (three tabs on a narrow screen) only while always on screen: the touch layer needs the class
  const ptabs = p.root.all('chat-tabs')[0];
  assert.equal(ptabs.classList.contains('allow-scroll'), true);
  p.net.features = { chat: false, pm: false, stream: true }; p.chat.update(1); p.flush();
  assert.equal(ptabs.classList.contains('allow-scroll'), false, "switch off: the tab row is main's");
});

// review of #163 (Neon, wave 2): the server's welcome arrives between two of the chat's own looks (every 0.25 s), and
// the calm HUD folds a chat it finds open (hud.js calls _collapse(true) every frame while it wants it folded)
test('chat switched on by the link\'s features event: always on screen at once, a fold in the same moment stores nothing', async () => {
  // desktop, nothing remembered: the page came up before the server said anything
  const d = await make({ features: { stream: false } });
  assert.deepEqual(d.writes, []);
  d.net.features = { chat: true, pm: false, stream: true };
  d.emit('features', d.net.features);            // no chat.update() in between
  assert.equal(d.root.classList.contains('is-always'), true, 'always on screen as soon as chat is announced');
  d.chat._collapse(true); d.flush();             // the HUD's fold of the same frame
  assert.equal(d.chat.isOpen, true, 'a desktop chat stays open');
  assert.deepEqual(d.writes, [], '"closed" is not stored');
  d.chat.update(0.01); d.flush();
  assert.equal(d.chat.isOpen, true);
  // phone with a remembered "open": the event rests it as the strip, and the memory is left alone
  const p = await make({ mobile: true, stored: 'open', features: { stream: false } });
  p.net.features = { chat: true, pm: false, stream: true };
  p.emit('features', p.net.features);
  assert.equal(p.chat.isOpen, false, 'the strip');
  assert.equal(p.strip.hidden, false);
  p.chat._collapse(true); p.flush();
  assert.deepEqual(p.writes, []);
  // and off again by the event: back to the remembered state
  p.net.features = { chat: false, pm: false, stream: true };
  p.emit('features', p.net.features);
  assert.equal(p.root.classList.contains('is-always'), false);
  assert.equal(p.chat.isOpen, true, 'the remembered "open"');
});

test('phone strip: lines that are for signed-in players only (chat on, stream off) are not shown to a guest', async () => {
  const p = await make({ mobile: true, features: { chat: true, stream: false }, account: { pid: 'acct00000001', name: 'Sage Otter 41' } });
  p.emit('chat', { ch: 'campus', id: 1, ts: Date.now(), from: { id: 9, pid: 'acct00000002', name: 'Bold Hawk 22' }, text: 'for signed-in eyes' });
  p.chat.update(1); p.flush();
  assert.match(p.strip.textContent, /for signed-in eyes/);
  p.net.auth.account = null; p.emit('auth', { state: 'signed_out' }); // signed out on this page
  p.chat.update(1); p.flush();
  assert.doesNotMatch(p.strip.textContent, /for signed-in eyes/);
  assert.equal(p.strip.textContent, 'Chat');
});
