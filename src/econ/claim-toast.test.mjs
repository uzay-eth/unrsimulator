// The study-task claim toast names what the server credited in that econ_result, never the rule's 25 Wolf Bucks: the
// wallet cap can clamp the bonus silver to 0..25 (spec 9), and at 0 the toast has no money part.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeNet, fakeYear, econState } from './testkit.mjs';
import { setupDom } from './testdom.mjs';
import { installEcon, okText } from './install.js';

const TASK = { taskId: 7, deptId: 'cse', place: 'Mathewson-IGT Knowledge Center', text: 'Return a book at Mathewson-IGT Knowledge Center' };

function boot() {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet();
  const year = fakeYear({ level: 6, department: 'cse', holderKind: 'guest' });
  const toasts = [];
  const api = { academics: year, places: [], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: false };
  const ui = { showToast: (t) => toasts.push(t), update() {}, closeMap() {} };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win });
  net.recv({ t: 'econ_cfg', on: true });
  net.recv(econState({ rev: 1, tasks: [TASK] }));
  const claim = (res) => {
    econ._.client.task(7);
    const sent = net.last();
    assert.equal(sent.t, 'econ_task');
    net.recv({ t: 'econ_result', req: sent.req, ok: true, taskId: 7, ...res });
    return toasts.at(-1);
  };
  return { econ, net, toasts, claim };
}

test('a claim the wallet cap clamped to 10 says +10 Wolf Bucks, the number received', () => {
  const b = boot();
  assert.equal(b.claim({ chest: 1, silver: 10, xp: 20, pending: 0 }), 'Study task done: +1 Book Chest, +10 Wolf Bucks, +20 XP.');
  assert.doesNotMatch(b.toasts.join('\n'), /25/);
  b.econ.dispose();
});

test('a claim clamped to 0 silver has no money part; the full 25 says 25', () => {
  assert.equal(okText({ t: 'econ_task', taskId: 7 }, null, { ok: true, taskId: 7, chest: 1, silver: 0, xp: 20, pending: 0 }), 'Study task done: +1 Book Chest, +20 XP.');
  assert.equal(okText({ t: 'econ_task', taskId: 7 }, null, { ok: true, taskId: 7, chest: 1, silver: 1, xp: 20, pending: 0 }), 'Study task done: +1 Book Chest, +1 Wolf Buck, +20 XP.');
  assert.equal(okText({ t: 'econ_task', taskId: 7 }, null, { ok: true, taskId: 7, chest: 1, silver: 25, xp: 20, pending: 0 }), 'Study task done: +1 Book Chest, +25 Wolf Bucks, +20 XP.');
  const b = boot();
  assert.equal(b.claim({ chest: 1, silver: 0, xp: 20, pending: 1 }), 'Study task done: +1 Book Chest, +20 XP. The chest is in Pending.');
  assert.doesNotMatch(b.toasts.at(-1), /Wolf|WB/);
  b.econ.dispose();
});
