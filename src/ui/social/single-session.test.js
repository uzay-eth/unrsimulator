// Client UI tests for single-session replacement screen and legacy stop-note suppression.
import test from 'node:test';
import assert from 'node:assert/strict';
import { El, setup } from './fakedom.js';
import { SESSION_REPLACED_TEXT } from '../../net/single-tab.js';
import { renderSessionReplaced } from '../replaced.js';
import { createStopNote } from '../stopped.js';

function withFakeDom(fn) {
  return async () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    try {
      await fn();
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
    }
  };
}

test('renderSessionReplaced shows exact full-screen copy + Play here button, hides siblings, and blocks game keys', withFakeDom(() => {
  setup({ features: { auth: true, chat: true, pm: true, stream: true } });
  const listeners = [];
  globalThis.window.addEventListener = (type, fn, capture) => listeners.push({ type, fn, capture });
  globalThis.window.removeEventListener = () => {};

  const root = new El('div');
  const hud = new El('div');
  const title = new El('div');
  const error = new El('div');
  error.hidden = true;
  root.append(hud, title, error);

  let hideCalled = 0;
  let reloadCalled = 0;
  const { msg, btn } = renderSessionReplaced(root, error, {
    title: 'UNR Simulator',
    onHideSiblings: () => { hideCalled++; },
    onReload: () => { reloadCalled++; },
  });

  assert.equal(hideCalled, 1);
  assert.equal(root.classList.contains('is-replaced'), true);
  assert.equal(hud.hidden, true);
  assert.equal(title.hidden, true);
  assert.equal(error.hidden, false);
  assert.equal(error.className, 'ui-error ui-replaced');
  assert.equal(msg.textContent, 'UNR Simulator is open in another tab or device. Only one can play at a time.');
  assert.equal(msg.textContent, SESSION_REPLACED_TEXT);
  assert.equal(btn.textContent, 'Play here');

  // Clicking Play here invokes reload callback
  btn.click();
  assert.equal(reloadCalled, 1);

  // Capture-phase keydown blocker swallows walking/chat/menu keys but allows activating Play here
  const kb = listeners.find((l) => l.type === 'keydown' && l.capture === true);
  assert.ok(kb, 'capture-phase keydown blocker installed');

  const blockedEv = {
    key: 'w', target: root,
    prevented: false, stopped: false,
    preventDefault() { this.prevented = true; },
    stopPropagation() { this.stopped = true; },
    stopImmediatePropagation() { this.stopped = true; },
  };
  kb.fn(blockedEv);
  assert.equal(blockedEv.prevented, true, 'movement key blocked');
  assert.equal(blockedEv.stopped, true);

  const allowBtnEnter = {
    key: 'Enter', target: btn,
    prevented: false, stopped: false,
    preventDefault() { this.prevented = true; },
    stopPropagation() { this.stopped = true; },
    stopImmediatePropagation() { this.stopped = true; },
  };
  kb.fn(allowBtnEnter);
  assert.equal(allowBtnEnter.prevented, false, 'Enter on Play here button stays allowed');
}));

test('createStopNote suppresses legacy Keep exploring modal for session_replaced and replaced, keeps banned', withFakeDom(() => {
  const { api, emit } = setup({ features: { auth: true, chat: true, pm: true, stream: true } });
  const stoppedCodes = [];
  const note = createStopNote(api, {
    onChange: () => {},
    onStopped: (c) => stoppedCodes.push(c),
  });
  note.update();

  emit('stopped', { code: 'session_replaced', close: 4001 });
  assert.equal(note.isOpen, false, 'session_replaced never opens Keep exploring modal');
  assert.deepEqual(stoppedCodes, []);

  emit('stopped', { code: 'replaced', close: 4001 });
  assert.equal(note.isOpen, false, 'replaced never opens Keep exploring modal');
  assert.deepEqual(stoppedCodes, []);

  emit('stopped', { code: 'banned', close: 4002 });
  assert.equal(note.isOpen, true, 'banned still shows the calm stop note');
  assert.deepEqual(stoppedCodes, ['banned']);
}));
