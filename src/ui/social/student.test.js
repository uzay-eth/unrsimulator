// Student/visitor on the client (wave 3B CHATON, VITE_STUDENT_GATE=1): the real link keeps the server's
// {t:'student', gate, student}; the HUD chip shows "Visitor · Enroll with your UNR e-mail" only to a visitor, opens the
// sign-in dialog, and shows nothing while the build switch is off or the server's gate is off.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './fakedom.js';
import { STUDENT_GATE, ENROLL_LABEL, VISITOR_LABEL, gateOn, isVisitor, canStudy, openEnroll, createVisitorChip, _setStudentGateForTests } from './student.js';

globalThis.location ??= new URL('http://localhost/');
const ACCOUNT = { pid: 'acct00000001', name: 'Sage Otter 41', pmPref: 'everyone', selfMuted: false };

const open = [];
test.afterEach(() => { for (const l of open.splice(0)) l.close(); _setStudentGateForTests(false); });
async function page() {
  const s = setup({ features: {} });
  const { createLink } = await import('../../net/link.js');
  let socket = null;
  class Socket {
    constructor() { socket = this; this.readyState = 1; this.sent = []; }
    send(line) { this.sent.push(JSON.parse(line)); }
    close() { this.closed = true; this.readyState = 3; }
    deliver(msg) { this.onmessage({ data: JSON.stringify(msg) }); s.flush(); }
  }
  const mem = new Map();
  const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const link = createLink({ url: 'ws://localhost/ws', WS: Socket, storage, getLook: () => ({}) });
  open.push(link); link.connect(); socket.onopen();
  socket.deliver({ t: 'welcome', id: 7, name: 'Quiet Fox 12', features: { chat: true, pm: true, stream: true, auth: true } });
  return { ...s, link, get socket() { return socket; } };
}

test('helpers: off in node by default; a visitor only while the build switch and the server gate are both on', () => {
  assert.equal(STUDENT_GATE, false, 'no VITE_STUDENT_GATE in node');
  const visitor = { student: { gate: true, student: false } }, student = { student: { gate: true, student: true } };
  assert.equal(isVisitor(visitor), false, 'build switch off: nobody is a visitor on this page');
  assert.equal(canStudy(visitor), true);
  assert.equal(isVisitor(visitor, true), true); assert.equal(canStudy(visitor, true), false);
  assert.equal(isVisitor(student, true), false); assert.equal(canStudy(student, true), true);
  assert.equal(gateOn({ student: null }, true), false, 'the server never said (its gate is off)');
  assert.equal(isVisitor({ student: null }, true), false);
  assert.equal(isVisitor(null, true), false);
  assert.equal(isVisitor({ student: { gate: false, student: false } }, true), false);
});

test('link: keeps {gate, student} as booleans, a sign-out makes a visitor, a new welcome forgets it', async () => {
  const p = await page();
  const seen = [];
  p.link.on('student', (x) => seen.push(x));
  assert.equal(p.link.student, null);
  p.socket.deliver({ t: 'student', gate: true, student: false });
  assert.deepEqual(p.link.student, { gate: true, student: false });
  p.socket.deliver({ t: 'auth', state: 'signed_in', token: 'tok-1', account: ACCOUNT });
  p.socket.deliver({ t: 'student', gate: true, student: true });
  assert.deepEqual(p.link.student, { gate: true, student: true });
  p.socket.deliver({ t: 'student', gate: 'yes', student: true });
  assert.deepEqual(p.link.student, { gate: false, student: false }, 'only true counts');
  p.socket.deliver({ t: 'student', gate: true, student: true });
  p.socket.deliver({ t: 'auth', state: 'signed_out' });
  assert.deepEqual(p.link.student, { gate: true, student: false }, 'a guest is a visitor even before the server says so');
  p.socket.deliver({ t: 'welcome', id: 8, name: 'Quiet Fox 12', features: { chat: true, pm: true, stream: true, auth: true } });
  assert.equal(p.link.student, null);
  assert.equal(seen.at(-1), null);
});

test('chip: hidden with the switch off; a visitor sees "Visitor · Enroll with your UNR e-mail", which opens sign-in', async () => {
  const p = await page();
  let opened = 0;
  const api = { net: p.link };
  // build switch off: never shown
  const off = createVisitorChip(api, { openSignIn: () => opened++ });
  p.socket.deliver({ t: 'student', gate: true, student: false });
  off.update();
  assert.equal(off.el.hidden, true);
  _setStudentGateForTests(true);
  const chip = createVisitorChip(api, { openSignIn: () => opened++ });
  chip.update();
  assert.equal(chip.el.hidden, false);
  assert.equal(chip.el.textContent, VISITOR_LABEL + ENROLL_LABEL);
  assert.equal(chip.el.getAttribute('aria-label'), `${VISITOR_LABEL}. ${ENROLL_LABEL}`);
  assert.equal(chip.el.disabled, false);
  chip.el.click();
  assert.equal(opened, 1);
  // signed in with a UNR address: a student, the chip goes
  p.socket.deliver({ t: 'auth', state: 'signed_in', token: 'tok-1', account: ACCOUNT });
  p.socket.deliver({ t: 'student', gate: true, student: true });
  chip.update();
  assert.equal(chip.el.hidden, true);
  // signed in with another address: a visitor who cannot enroll from here (sign out first): plain "Visitor"
  p.socket.deliver({ t: 'student', gate: true, student: false });
  chip.update();
  assert.equal(chip.el.hidden, false);
  const cta = chip.el.children.find((c) => c.className === 'chip-visitor-cta');
  assert.equal(cta.hidden, true);
  assert.equal(chip.el.disabled, true);
  assert.equal(chip.el.getAttribute('aria-label'), VISITOR_LABEL);
  chip.el.click();
  assert.equal(opened, 1, 'no sign-in dialog for a signed-in visitor');
  // the server's gate off (a new connection without the frame): gone
  p.socket.deliver({ t: 'welcome', id: 9, name: 'Quiet Fox 12', features: { chat: true, pm: true, stream: true, auth: true } });
  chip.update();
  assert.equal(chip.el.hidden, true);
});

test('openEnroll: opens the chat box sign-in only while sign-in is available and nobody is signed in', () => {
  let n = 0;
  const hud = { chat: { _openSignIn: () => n++ } };
  assert.equal(openEnroll({ net: { features: { auth: false }, auth: { account: null } } }, hud), false);
  assert.equal(openEnroll({ net: { features: { auth: true }, auth: { account: ACCOUNT } } }, hud), false);
  assert.equal(openEnroll({ net: { features: { auth: true }, auth: { account: null } } }, {}), false);
  assert.equal(n, 0);
  assert.equal(openEnroll({ net: { features: { auth: true }, auth: { account: null } } }, hud), true);
  assert.equal(n, 1);
});
