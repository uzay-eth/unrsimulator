// PLAY_FIRST in chat (src/ui/chat.js with src/playfirst/copy.js): a play-first visitor reads soft words in the guest bar,
// the nothing-to-read state and Messages; chat stays read-only (no input for a guest); with the switch off every string
// is today's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './fakedom.js';
import { _setOpenSignupForTests, _setStudentGateForTests } from './student.js';

const VISITOR = { gate: true, student: false };

async function boot({ features, student = VISITOR, moba = false, open = true } = {}) {
  _setStudentGateForTests(true); _setOpenSignupForTests(open);
  const s = setup({ features });
  s.net.student = student;
  const { createChat } = await import('../chat.js');
  const chat = createChat(s.api, { ...s.opts, moba });
  chat.bind(); chat.update(1); s.flush();
  const guestText = () => chat.el.all('chat-guest-t')[0].textContent;
  const empty = () => chat.el.all('chat-empty').map((e) => [e.all('chat-empty-a')[0]?.textContent, e.all('chat-empty-b')[0]?.textContent]);
  const render = () => { chat._setTab('campus'); s.flush(); };
  return { ...s, chat, guestText, empty, render };
}
const done = () => { _setStudentGateForTests(false); _setOpenSignupForTests(false); };

test('switch off: today\'s guest bar and empty state', async () => {
  try {
    const t = await boot({ features: { chat: true, auth: true, openSignup: true } });
    assert.equal(t.guestText(), 'Real people write here. Sign in with your email.');
    const n = await boot({ features: { chat: true, auth: true, openSignup: true, stream: false } });
    n.chat._menu?.(false); n.render();
    assert.deepEqual(n.empty()[0], ['Campus chat is for signed-in players.', 'Sign in with your email to read and write. Emotes and quick phrases (G) work for everyone.']);
  } finally { done(); }
});

test('play-first visitor: "You can read campus chat. Sign up to join in." and still no input', async () => {
  try {
    const t = await boot({ features: { chat: true, stream: true, auth: true, openSignup: true, playFirst: true } });
    assert.equal(t.guestText(), 'You can read campus chat. Sign up to join in.');
    assert.equal(t.chat.el.all('chat-guest')[0].hidden, false);
    assert.equal(t.chat.el.all('chat-form')[0].hidden, true, 'read-only: posting needs an account with the 18+ consent');
    assert.equal(t.chat.el.all('chat-signin')[0].textContent, 'Sign in to write', 'the button still opens the existing sign-in');
  } finally { done(); }
});

test('play-first visitor, chat box (moba) and closed sign-up variants', async () => {
  try {
    const m = await boot({ moba: true, features: { chat: true, stream: true, auth: true, openSignup: true, playFirst: true } });
    assert.equal(m.guestText(), 'Sign up to chat.');
    const c = await boot({ open: false, features: { chat: true, stream: true, auth: true, playFirst: true } });
    assert.equal(c.guestText(), 'You can read campus chat. Sign in with your UNR email to join in.');
  } finally { done(); }
});

test('play-first visitor with nothing to read: the soft empty state; Messages: "Private messages come with an account."', async () => {
  try {
    const t = await boot({ features: { chat: true, pm: true, stream: false, auth: true, openSignup: true, playFirst: true } });
    t.render();
    assert.deepEqual(t.empty()[0], ['Campus chat opens when you sign up.', 'Emotes and quick phrases (G) work right now.']);
    assert.equal(t.guestText(), 'Sign up to read and join campus chat.', 'never "you can read" where a guest reads nothing');
    t.chat._setTab('messages'); t.flush();
    assert.deepEqual(t.empty()[0], ['Private messages come with an account.', 'Sign in with your email to send and receive messages.']);
  } finally { done(); }
});

test('a student (or the student frame not yet in): today\'s words', async () => {
  try {
    const s = await boot({ student: { gate: true, student: true }, features: { chat: true, stream: true, auth: true, openSignup: true, playFirst: true } });
    assert.equal(s.guestText(), 'Real people write here. Sign in with your email.');
    const n = await boot({ student: null, features: { chat: true, stream: true, auth: true, openSignup: true, playFirst: true } });
    assert.equal(n.guestText(), 'Real people write here. Sign in with your email.');
    // the student frame arrives: the words follow it
    n.net.student = VISITOR; n.emit('student', VISITOR); n.chat.update(1); n.flush();
    assert.equal(n.guestText(), 'You can read campus chat. Sign up to join in.');
  } finally { done(); }
});
