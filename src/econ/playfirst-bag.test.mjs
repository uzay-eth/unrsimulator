// PLAY_FIRST in the Bag (src/econ/install.js visitorNote with src/playfirst/copy.js): a play-first visitor reads that
// the Wolf Bucks and items are saved in this browser; with the switch off the line is today's (src/econ/polish.test.mjs
// pins it); a signed-in account sees none.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './testdom.mjs';
import { fakeNet, fakeYear, econState } from './testkit.mjs';
import { installEcon } from './install.js';
import { _setOpenSignupForTests, _setStudentGateForTests } from '../ui/social/student.js';

function boot({ features, student = { gate: true, student: false }, account = null } = {}) {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet();
  net.features = features;
  net.student = student;
  net.selfId = 1;
  net.auth.account = account;
  const year = fakeYear({ holderKind: account ? 'account' : 'guest' });
  const api = { academics: year, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: false };
  const ui = { showToast() {}, update() {}, closeMap() {} };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win });
  net.recv({ t: 'econ_cfg', on: true, book: false, market: false });
  net.recv(econState({ silver: 30 }));
  econ.openInventory();
  return { econ, line: () => hud.querySelector('.econ-visitor-note') };
}

function withSwitches(open, fn) {
  _setOpenSignupForTests(open); _setStudentGateForTests(true);
  try { fn(); } finally { _setOpenSignupForTests(false); _setStudentGateForTests(false); }
}

test('play-first visitor, open sign-up: saved in this browser, sign up to keep them anywhere and trade', () => {
  withSwitches(true, () => {
    const t = boot({ features: { auth: true, openSignup: true, playFirst: true } });
    try {
      assert.equal(t.line().hidden, false);
      assert.equal(t.line().textContent, 'Your Wolf Bucks and items are saved in this browser. Sign up to keep them on any device and to trade at the market.');
      assert.doesNotMatch(t.line().textContent, /no saved progress|not saved/i);
    } finally { t.econ.dispose(); }
  });
});

test('play-first visitor, closed sign-up: the UNR e-mail words', () => {
  withSwitches(false, () => {
    const t = boot({ features: { auth: true, playFirst: true } });
    try {
      assert.equal(t.line().textContent, 'Your Wolf Bucks and items are saved in this browser. Sign in with your UNR e-mail to keep them on any device and to trade at the market.');
    } finally { t.econ.dispose(); }
  });
});

test('switch off: today\'s line', () => {
  withSwitches(true, () => {
    const t = boot({ features: { auth: true, openSignup: true } });
    try {
      assert.equal(t.line().textContent, 'Visitors have no saved progress: sign up with any email to keep your Wolf Bucks and items.');
    } finally { t.econ.dispose(); }
  });
});

test('a signed-in account: no line', () => {
  withSwitches(true, () => {
    const t = boot({ features: { auth: true, openSignup: true, playFirst: true }, student: { gate: true, student: true }, account: { pid: 'p1', name: 'A' } });
    try { assert.equal(t.line().hidden, true); } finally { t.econ.dispose(); }
  });
});
