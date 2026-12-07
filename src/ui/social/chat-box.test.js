// Wave 3 MOBA chat box unit tests (VITE_CHAT_BOX=1):
// - pure helpers (lineOpacity, passiveLines, tabLabel, mobaChannelTag, nextChannelTab, mobaPlaceholder, composerChannelBadge)
// - escPlan one-layer Esc handling (closes active MOBA chat box with stop=true without opening System menu)
// - help-rows enterRow with chatBox on vs off
// - full DOM lifecycle: passive floating lines + fade out, Enter open/focus/send/close, empty Enter close,
//   Esc close, Tab channel cycle, 1-click header Mute button, incoming whisper preview + sign-out wipe, switch-off parity.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, line, texts } from './fakedom.js';
import {
  FADE_HOLD_MS, FADE_DUR_MS, lineOpacity, passiveLines, tabLabel,
  mobaChannelTag, nextChannelTab, mobaPlaceholder, composerChannelBadge,
} from './chat-box.js';
import { escPlan } from '../esc.js';
import { enterRow } from '../help-rows.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function makeMoba(o = {}) {
  let clock = 1000;
  const s = setup(o);
  const { createChat } = await import('../chat.js');
  const chat = createChat(s.api, { ...s.opts, moba: o.moba ?? true, now: () => clock });
  chat.bind(); chat.update(1); s.flush();
  return {
    ...s,
    chat,
    root: chat.el,
    feed: chat.el.all('chat-feed')[0],
    mobaBtn: chat.el.all('chat-moba-btn')[0],
    muteBtn: chat.el.all('chat-mute-btn')[0],
    chPill: chat.el.all('chat-ch-pill')[0],
    log: chat.el.all('chat-log')[0],
    input: chat.el.all('chat-input')[0],
    form: chat.el.all('chat-form')[0],
    bar: chat.el.all('chat-bar')[0],
    advance(ms) { clock += ms; },
    get now() { return clock; },
  };
}

test('chat-box pure helpers: opacity ramp, passiveLines cap/expiry, labels, Tab cycle', () => {
  assert.equal(lineOpacity(0), 1);
  assert.equal(lineOpacity(FADE_HOLD_MS), 1);
  assert.ok(Math.abs(lineOpacity(FADE_HOLD_MS + FADE_DUR_MS / 2) - 0.5) < 0.01);
  assert.equal(lineOpacity(FADE_HOLD_MS + FADE_DUR_MS), 0);
  assert.equal(lineOpacity(FADE_HOLD_MS + FADE_DUR_MS + 5000), 0);

  const items = [
    { _seq: 1, _seenAt: 1000, text: 'old' },
    { _seq: 2, _seenAt: 5000, text: 'mid' },
    { _seq: 3, _seenAt: 12000, text: 'new1' },
    { _seq: 4, _seenAt: 12500, text: 'new2' },
    { _seq: 5, _seenAt: null, text: 'backlog' },
  ];
  // At t=13000: item 1 (age 12000) expired, item 5 (null) excluded; cap to 2 keeps new1 & new2
  const vis = passiveLines(items, 13000, { max: 2 });
  assert.deepEqual(vis.map((x) => x.item.text), ['new1', 'new2']);
  assert.equal(vis[0].opacity, 1);

  // At t=14750: item 2 (age 9750) is halfway through fade (fading=true)
  const midFade = passiveLines(items, 14750, { max: 6 });
  const m2 = midFade.find((x) => x.item.text === 'mid');
  assert.ok(m2 && m2.fading && m2.opacity > 0.4 && m2.opacity < 0.6);

  assert.equal(tabLabel('campus', true), 'All');
  assert.equal(tabLabel('near', true), 'Nearby');
  assert.equal(tabLabel('messages', true), 'Whispers');
  assert.equal(tabLabel('campus', false), 'Campus');
  assert.equal(tabLabel('messages', false), 'Messages');

  assert.equal(mobaChannelTag({ ch: 'campus' }, 'campus'), '');
  assert.equal(mobaChannelTag({ ch: 'near' }, 'campus'), 'Nearby');
  assert.equal(mobaChannelTag({ ch: 'pm' }, 'campus'), 'Whisper');
  assert.equal(mobaChannelTag({ sys: true }, 'campus'), '');

  assert.equal(nextChannelTab('campus', ['campus', 'near', 'messages']), 'near');
  assert.equal(nextChannelTab('near', ['campus', 'near', 'messages']), 'campus');
  assert.equal(nextChannelTab('campus', ['campus']), 'campus');

  assert.equal(composerChannelBadge('campus'), 'All');
  assert.equal(composerChannelBadge('near'), 'Nearby');
  assert.equal(composerChannelBadge('messages'), 'Whisper');
  assert.match(mobaPlaceholder('campus', { online: true }), /Message campus\.\.\. \(\/w name\)/);
  assert.equal(mobaPlaceholder('campus', { online: true, mobile: true }), 'Message campus...');
  assert.match(mobaPlaceholder('messages', { online: true, convName: 'Bob' }), /Whisper Bob/);
  assert.equal(mobaPlaceholder('campus', { online: false }), 'Reconnecting...');
});

test('escPlan closes active MOBA chat box cleanly without triggering System menu; modals still close first', () => {
  // Active MOBA chat with no modal open -> closes chat, stops propagation so System menu does not open
  assert.deepEqual(escPlan({ panelOpen: false, typing: true, chatActive: true, dialogueOpen: true, targetOpen: true }), {
    act: 'chat', blur: true, stop: true,
  });
  // Active MOBA chat while browsing history (not focused in input) -> still closes chat cleanly
  assert.deepEqual(escPlan({ panelOpen: false, typing: false, chatActive: true }), {
    act: 'chat', blur: false, stop: true,
  });
  // Modal open over active MOBA chat -> modal closes first (one layer at a time)
  assert.deepEqual(escPlan({ panelOpen: true, typing: false, chatActive: true }), {
    act: 'panels', blur: false, stop: false,
  });
  // Switch off (chatActive=false) -> unchanged
  assert.deepEqual(escPlan({ panelOpen: false, typing: false, chatActive: false, dialogueOpen: true }), {
    act: 'dialogue', blur: false, stop: false,
  });

  // Help Enter row reflects MOBA mode when chatBox is on
  const rowOn = enterRow({ chat: true, chatPanel: true, chatBox: true });
  assert.match(rowOn[1], /Enter opens and sends; Esc closes/);
  assert.deepEqual(enterRow({ chat: true, chatPanel: true, chatBox: false }), ['Chat', '']);
});

test('MOBA passive feed fades recent lines out and Enter opens full history, sends & closes back to play', async () => {
  const t = await makeMoba({ features: { chat: true, pm: true, stream: true }, account: { pid: 'meme12345678', name: 'Me' } });
  assert.equal(t.root.classList.contains('is-moba'), true);
  assert.equal(t.chat.isActive, false);
  assert.equal(t.chat.isOpen, false);
  assert.equal(t.bar.hidden, true);
  assert.equal(t.mobaBtn.hidden, false);

  // Incoming lines show in passive feed
  t.emit('chat', line(1, 'campus', 'Ana', 'hello quad', 'ana123456789'));
  t.emit('chat', line(2, 'near', 'Ben', 'right next to you', 'ben123456789'));
  assert.equal(t.feed.hidden, false);
  assert.deepEqual(texts(t.feed), ['hello quad', 'right next to you']);

  // Advance past hold+fade -> passive feed clears completely
  t.advance(FADE_HOLD_MS + FADE_DUR_MS + 100);
  t.chat.update(0.2);
  assert.equal(t.feed.hidden, true);
  assert.deepEqual(texts(t.feed), []);

  // Enter (focusInput) opens active panel with FULL history (including faded lines) and focuses input
  assert.equal(t.chat.focusInput(), true);
  assert.equal(t.chat.isActive, true);
  assert.equal(t.chat.isOpen, true);
  assert.equal(t.mobaBtn.hidden, true);
  assert.equal(globalThis.document.activeElement, t.input);
  assert.deepEqual(texts(t.log), ['hello quad', 'right next to you']);

  // Tab on empty input cycles All -> Nearby -> All and updates channel pill
  assert.equal(t.chPill.textContent, 'All');
  const tab1 = t.input.dispatch('keydown', { key: 'Tab' });
  assert.equal(tab1.e.defaultPrevented, true);
  assert.equal(t.chPill.textContent, 'Nearby');
  t.input.dispatch('keydown', { key: 'Tab' });
  assert.equal(t.chPill.textContent, 'All');

  // Typing a message and pressing Enter sends, clears input, closes active box & releases focus
  await wait(650);
  t.input.value = 'entering the quad';
  t.form.dispatch('submit');
  t.flush();
  assert.deepEqual(t.sent.at(-1), ['campus', 'entering the quad']);
  assert.equal(t.input.value, '');
  assert.equal(t.chat.isActive, false, 'Enter send returns to passive play');
  assert.notEqual(globalThis.document.activeElement, t.input);

  // Enter on empty input closes active box cleanly
  t.chat.focusInput();
  assert.equal(t.chat.isActive, true);
  t.input.value = '   ';
  t.form.dispatch('submit');
  t.flush();
  assert.equal(t.chat.isActive, false);

  // Esc inside input closes active box and stops propagation
  t.chat.focusInput();
  assert.equal(t.chat.isActive, true);
  const esc = t.input.dispatch('keydown', { key: 'Escape' });
  assert.equal(esc.e.defaultPrevented, true);
  assert.equal(esc.stopped, true);
  assert.equal(t.chat.isActive, false);
});

test('MOBA header Mute toggle, whisper preview in All + click-to-open, guest Enter, and sign-out wipe', async () => {
  const t = await makeMoba({ features: { chat: true, pm: true, stream: true }, account: { pid: 'meme12345678', name: 'Me' } });
  const mutes = [];
  t.net.chat.setSelfMute = (on) => { mutes.push(on); return true; };

  // Open box and click 1-click Mute icon button in header
  t.chat.focusInput();
  assert.equal(t.muteBtn.hidden, false);
  t.muteBtn.click(); t.flush();
  assert.equal(t.chat.isMuted, true);
  assert.deepEqual(mutes, [true]);
  assert.equal(t.muteBtn.getAttribute('aria-pressed'), 'true');
  // Close to passive -> muted tag visible on corner pill
  t.chat.closeActive();
  assert.equal(t.root.all('chat-moba-muted')[0].hidden, false);
  // Public chat from others stays hidden while muted
  t.emit('chat', line(10, 'campus', 'Ana', 'muted line', 'ana123456789'));
  assert.equal(texts(t.feed).includes('muted line'), false);
  // Unmute via header button
  t.chat.focusInput();
  t.muteBtn.click(); t.flush();
  assert.equal(t.chat.isMuted, false);
  t.chat.closeActive();

  // Incoming whisper floats in passive feed with Whisper tag & updates corner unread badge
  t.emit('pm', { id: 90, from: { pid: 'owl123456789', name: 'Swift Owl 86' }, to: { pid: 'meme12345678', name: 'Me' }, text: 'meet at Morrill', ts: Date.now() });
  assert.equal(t.feed.hidden, false);
  assert.ok(texts(t.feed).includes('meet at Morrill'));
  assert.equal(t.mobaBtn.all('badge')[0].textContent, '1');

  // Open All tab and click the Whisper line -> jumps straight to that Whisper conversation
  t.chat.focusInput();
  const pmRow = t.log.all('chat-line').find((el) => el.classList.contains('is-pm'));
  assert.ok(pmRow, 'whisper line shown in All tab');
  pmRow.click(); t.flush();
  assert.equal(t.root.all('conv-title')[0]?.textContent, 'Swift Owl 86');

  // Sign-out wipes passive feed, logs, whispers, and closes active box
  t.net.auth.account = null;
  t.emit('auth', { state: 'signed_out' });
  assert.equal(t.chat.isActive, false);
  assert.equal(t.feed.hidden, true);
  assert.equal(t.feed.textContent, '');
  assert.equal(t.log.textContent, '');

  // Guest pressing Enter opens active panel with Sign in button (no surprise full-screen modal hijack)
  assert.equal(t.chat.focusInput(), true);
  assert.equal(t.chat.isActive, true);
  assert.equal(t.chat.modalOpen, false);
});

test('Switch-off parity (moba=false): legacy classes/tabs/bar remain completely unchanged', async () => {
  const t = await makeMoba({ moba: false, features: { chat: true, pm: true, stream: true } });
  assert.equal(t.root.classList.contains('is-moba'), false);
  assert.equal(t.feed.hidden, true);
  assert.equal(t.mobaBtn.hidden, true);
  assert.equal(t.muteBtn.hidden, true);
  assert.deepEqual(t.root.all('chat-tab').map((b) => b.firstChild.textContent), ['Campus', 'Nearby', 'Messages']);
});
