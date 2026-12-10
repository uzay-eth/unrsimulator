// PLAY_FIRST save card, the DOM layer (src/playfirst/prompt.js mountSavePrompt) on the ECON test DOM: the first reward
// shows it at a calm moment, its words and buttons, Keep playing / Escape / Save my progress, a flight blocks it, a
// sign-in ends it, and with the switch off it never shows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, fire } from '../econ/testdom.mjs';
import { mountSavePrompt } from './prompt.js';
import { _setStudentGateForTests, _setOpenSignupForTests, ENROLL_LABEL } from '../ui/social/student.js';

function boot({ features = { playFirst: true, auth: true, openSignup: true }, state = { online: true, level: 2, questsDone: [] }, silver = 30 } = {}) {
  const dom = setupDom();
  _setStudentGateForTests(true); _setOpenSignupForTests(true);
  const hudEl = dom.el('div'); hudEl.className = 'ui-hud mmo-on';
  const layer = dom.el('div'); layer.className = 'mmo-layer';
  hudEl.append(layer); dom.doc.body.append(hudEl);
  const netHandlers = {};
  const net = { selfId: 1, features, student: { gate: true, student: false }, auth: { account: null }, on: (ev, f) => { (netHandlers[ev] ||= []).push(f); } };
  const acadHandlers = {};
  let st = state;
  const academics = { on: (ev, f) => { (acadHandlers[ev] ||= []).push(f); }, getState: () => st };
  let opened = 0;
  const hud = { el: hudEl, isVisible: true, chat: { _openSignIn: () => { opened++; } } };
  const api = { net, academics, econ: { state: { silver } }, onboard: { tutorial: { active: false }, modalOpen: false } };
  const engine = { net, playing: true, player: { mode: 'walk' } };
  let clock = 1_000_000;
  let card = false, wins = false, on = true;
  const p = mountSavePrompt({ api, engine, hud, layer, on: () => on, cardOpen: () => card, windowsOpen: () => wins, now: () => clock, storage: null, interval: 1e9 });
  return {
    dom, p, net, api, engine, hudEl, layer,
    el: () => layer.querySelector('.pf-save'),
    reward: (id = 'nevadafit') => { for (const f of acadHandlers.reward || []) f({ kind: 'quest', id, xp: 80, credits: 1, silver: 30 }); },
    at: (ms) => { clock = 1_000_000 + ms; p.update(); },
    setCard: (v) => { card = v; }, setWins: (v) => { wins = v; }, setOn: (v) => { on = v; }, setState: (v) => { st = v; },
    opened: () => opened,
    done() { p.dispose(); _setStudentGateForTests(false); _setOpenSignupForTests(false); },
  };
}

test('after the first reward: shown at a calm moment as a region with real buttons and the real numbers', () => {
  const t = boot();
  try {
    t.at(0); // binds the year client
    assert.equal(t.el().hidden, true);
    assert.ok(t.hudEl.classList.contains('pf-visitor'), 'the HUD is told a play-first visitor is playing');
    t.reward();
    t.at(7000); assert.equal(t.el().hidden, true, 'not before 8 s when the card was never open');
    t.at(8000); assert.equal(t.el().hidden, false);
    const el = t.el();
    assert.equal(el.getAttribute('role'), 'region', 'non-modal: never role="dialog"');
    assert.equal(el.getAttribute('aria-label'), 'Save your progress');
    assert.equal(el.querySelector('.pf-save-title').textContent, 'Save your student & progress');
    assert.equal(el.querySelector('.pf-save-body').textContent, 'Sign up free to keep Level 2, 30 Wolf Bucks and your NevadaFIT credit on any device, and to unlock classes, chat and the market.');
    const [go, later] = el.querySelectorAll('button');
    assert.equal(go.tagName, 'BUTTON'); assert.equal(go.type, 'button'); assert.equal(go.textContent, 'Save my progress');
    assert.equal(later.textContent, 'Keep playing');
    later.click();
    assert.equal(t.el().hidden, true);
    assert.equal(t.opened(), 0);
  } finally { t.done(); }
});

test('a reward of another quest, or for a student, shows nothing', () => {
  const t = boot();
  try {
    t.at(0); t.reward('first-building'); t.at(60000);
    assert.equal(t.el().hidden, true);
  } finally { t.done(); }
  const s = boot();
  try {
    s.net.student = { gate: true, student: true };
    s.at(0); s.reward(); s.at(60000);
    assert.equal(s.el().hidden, true);
  } finally { s.done(); }
});

test('switch off (no playFirst in the features): never shows', () => {
  const t = boot({ features: { auth: true, openSignup: true } });
  try { t.at(0); t.reward(); t.at(60000); assert.equal(t.el().hidden, true); } finally { t.done(); }
});

test('never over the Quest Complete card, a window or a flight; shown at the next calm moment', () => {
  const t = boot();
  try {
    t.at(0); t.setCard(true); t.reward();
    t.at(30000); assert.equal(t.el().hidden, true, 'the card is open');
    t.setCard(false); t.engine.player.mode = 'broom';
    t.at(31000); assert.equal(t.el().hidden, true, 'flying');
    t.engine.player.mode = 'walk'; t.setWins(true);
    t.at(32000); assert.equal(t.el().hidden, true, 'a window is open');
    t.setWins(false); t.api.onboard.tutorial.active = true;
    t.at(33000); assert.equal(t.el().hidden, true, 'the tutorial');
    t.api.onboard.tutorial.active = false; t.setState({ online: true, level: 2, questsDone: ['nevadafit'], activeClass: { cid: 'c1' } });
    t.at(34000); assert.equal(t.el().hidden, true, 'a class');
    t.setState({ online: true, level: 2, questsDone: ['nevadafit'] }); t.hudEl.className = 'ui-hud mmo-on has-modal';
    t.at(35000); assert.equal(t.el().hidden, true, 'a modal');
    t.hudEl.className = 'ui-hud mmo-on';
    t.at(36000); assert.equal(t.el().hidden, false, 'deferred, not dropped');
  } finally { t.done(); }
});

test('Escape (focus in the card) dismisses; Save my progress opens the existing sign-up and hides the card', () => {
  const t = boot();
  try {
    t.at(0); t.reward(); t.at(8000);
    fire(t.el().querySelector('button'), 'keydown', { key: 'Escape' });
    assert.equal(t.el().hidden, true);
    t.at(8000 + 6 * 60 * 1000); assert.equal(t.el().hidden, false, 'back 6 minutes after the dismissal');
    t.el().querySelector('.is-primary').click();
    assert.equal(t.opened(), 1, 'openEnroll -> chat._openSignIn');
    assert.equal(t.el().hidden, true);
  } finally { t.done(); }
});

test('closed sign-up: the UNR label and sentence', () => {
  const t = boot({ features: { playFirst: true, auth: true, openSignup: false }, state: { online: false } });
  try {
    t.at(0); t.reward(); t.at(8000);
    assert.equal(t.el().querySelector('.is-primary').textContent, ENROLL_LABEL);
    assert.match(t.el().querySelector('.pf-save-body').textContent, /^Sign in with your UNR email to keep 30 Wolf Bucks and your NevadaFIT credit/);
  } finally { t.done(); }
});

test('a later visit: the year state already has NevadaFIT when play starts here -> once, 20 s later', () => {
  const t = boot({ state: { online: true, level: 2, questsDone: ['nevadafit'] } });
  try {
    t.at(0);
    t.at(19000); assert.equal(t.el().hidden, true);
    t.at(20000); assert.equal(t.el().hidden, false);
  } finally { t.done(); }
});

test('gone for good when the page signs in, and hidden while visitorPlays(net) is false', () => {
  const t = boot();
  try {
    t.at(0); t.reward(); t.at(8000);
    assert.equal(t.el().hidden, false);
    t.net.student = null; // the welcome clear on a reconnect: not a visitor for the moment
    t.at(9000); assert.equal(t.el().hidden, true);
    t.net.student = { gate: true, student: false };
    t.at(10000); assert.equal(t.el().hidden, false, 'back after the gap, as it was');
    assert.equal(t.p.scheduler.shows, 1);
    t.net.auth.account = { pid: 'p1' };
    t.at(60 * 60 * 1000); assert.equal(t.el().hidden, true);
    assert.equal(t.p.scheduler.gone, true);
    assert.equal(t.hudEl.classList.contains('pf-visitor'), false, 'signed in: the HUD mark goes (the chip is the HUD\'s again)');
  } finally { t.done(); }
});
