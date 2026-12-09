// The other HUD cards. One busy check, layers.js hudBusy, for the study-tasks
// dock, its Next dialogue and the Joe prompt: the Quest Complete card, the onboarding tutorial, a duel, a duel invite and
// the Land bar each hide all three while they show, and they come back once the card is gone. Classes and the DOM only.
// The guide's map-pin card is not a hide case: the ECON column's slot keeps clear of it (econ.css).
// Placement is CSS only (econ.css "the ECON HUD slots"; tools/econ-fit.mjs measures every state on the real CSS): no
// ECON HUD part carries an inline position, and the Joe prompt stands in the ECON column under the card, so the two
// never meet. On a phone only (layers.js dockGivesWay, market-install.js momentTaken): the card and the prompt give
// way to the study task's Next dialogue (which takes the column's slot) and to YEAR's building bar. Desktop keeps all.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './testdom.mjs';
import { fakeNet, fakeYear, econState, boardScene } from './testkit.mjs';
import { installEcon } from './install.js';
import { dockGivesWay, hudBusy } from './layers.js';

const DAILY = [{ taskId: 1, deptId: 'cse', text: 'Read the syllabus', place: 'Knowledge Center' }];

async function boot({ vw = 1440, vh = 900, compact = false, mobile = compact } = {}, { kc = 0, atJoe = true } = {}) {
  const dom = setupDom();
  globalThis.innerWidth = vw; globalThis.innerHeight = vh;
  const root = dom.el('div'); root.className = 'unr-ui' + (compact ? ' compact' : '') + (mobile ? ' is-mobile' : '');
  const hud = dom.el('div'); hud.className = 'ui-hud mmo-on mmo-guide-v3';
  hud._rect = { left: 0, top: 0, right: vw, bottom: vh, width: vw, height: vh };
  const layer = dom.el('div'); layer.className = 'mmo-layer';
  hud.append(layer); root.append(hud); dom.doc.body.append(root);
  const net = fakeNet();
  const year = fakeYear({ level: 6, department: 'cse' });
  const ui = { showToast() {}, update() {}, closeMap() {} };
  // "at the Joe" in these tests: at the Market board, where the market prompt shows (testkit boardScene)
  const scene = boardScene(kc, atJoe);
  const api = { academics: year, places: [scene.place], getPlayer: scene.player, guide: { setPin() {} }, isMobile: mobile };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win, loadMarket: () => import('./market-install.js') });
  net.recv({ t: 'econ_cfg', on: true, book: false, market: 'on' });
  net.recv(econState({ enrol: [{ courseId: 'cse-1', sessionsLeft: 4 }], tasks: DAILY, atJoe, silver: 10, mkt: { canList: true } }));
  await econ.marketReady;
  const tick = () => ui.update(0.3);
  const dock = econ._.dock;
  const prompt = econ._.market.prompt;
  const shown = () => ({ dock: !dock.el.hidden, dlg: !dock.dlg.hidden, prompt: !prompt.hidden });
  let rev = 1;
  // the player walks up to the Joe, or on (a new econ_state, as the server sends it)
  const setJoe = (on) => (scene.at = on, net.recv(econState({ rev: ++rev, enrol: [{ courseId: 'cse-1', sessionsLeft: 4 }], tasks: DAILY, atJoe: on, silver: 10, mkt: { canList: true } })));
  return { ...dom, root, hud, layer, econ, dock, prompt, tick, shown, atJoe: setJoe };
}

const ALL_OFF = { dock: false, dlg: false, prompt: false };
// where the player stands: at the task's place (the Next dialogue shows; on a phone the Joe prompt gives way to it,
// market-install.js momentTaken) or elsewhere at the Joe (no dialogue; the prompt shows)
const SPOTS = [{ name: 'at the task place', kc: 0 }, { name: 'away from the task place', kc: 400 }];
// the card and the prompt give way to the Next dialogue on every screen (one slot: econ.css)
const before = (size, spot) => ({ dock: spot.kc !== 0, dlg: spot.kc === 0, prompt: spot.kc !== 0 });

// each card: how it comes up and how it goes, as the MMO / onboarding code does it
const CARDS = [
  { name: 'Quest Complete card (.mmo-qdone, not [hidden])', up: (t) => { const n = t.el('div'); n.className = 'mmo-qdone'; t.layer.append(n); return () => { n.hidden = true; }; } },
  { name: 'onboarding tutorial (.unr-ui.onb-tut-active)', up: (t) => { t.root.classList.add('onb-tut-active'); return () => t.root.classList.remove('onb-tut-active'); } },
  { name: 'duel panel (.mmo-duel in the DOM)', up: (t) => { const n = t.el('div'); n.className = 'mmo-duel'; t.layer.append(n); return () => n.remove(); } },
  { name: 'duel end card (.mmo-duel-end in the DOM, up to 6 s)', up: (t) => { const n = t.el('button'); n.className = 'mmo-duel-end'; t.layer.append(n); return () => n.remove(); } },
  { name: 'duel invite (.mmo-invite in the DOM)', up: (t) => { const n = t.el('div'); n.className = 'mmo-invite'; t.layer.append(n); return () => n.remove(); } },
  { name: 'Land bar (.mmo-land, not [hidden])', up: (t) => {
    const n = t.el('div'); n.className = 'mmo-land'; n.hidden = true; t.layer.append(n);
    assert.equal(hudBusy(t.doc), false, 'a hidden Land bar is not busy');
    n.hidden = false;
    return () => { n.hidden = true; };
  } },
];

for (const card of CARDS) {
  for (const size of [{ vw: 1440, vh: 900, compact: false }, { vw: 390, vh: 844, compact: true }]) {
    for (const spot of SPOTS) {
      test(`${card.name} at ${size.vw}x${size.vh}, ${spot.name}: dock, Next dialogue and Joe prompt step aside, and come back`, async () => {
        const t = await boot(size, spot);
        t.tick();
        assert.deepEqual(t.shown(), before(size, spot), 'what shows before the card');
        const down = card.up(t);
        assert.equal(hudBusy(t.doc), true);
        t.tick();
        assert.deepEqual(t.shown(), ALL_OFF, 'all three hidden while the card shows');
        down();
        assert.equal(hudBusy(t.doc), false);
        t.tick();
        assert.deepEqual(t.shown(), before(size, spot), 'back once it is gone');
        assert.equal(t.dock.mode, 'tasks');
        t.econ.dispose();
      });
    }
  }
}

test('hudBusy on the .unr-ui root itself (market-install.js scopes to it): the tutorial class on the root counts', () => {
  const dom = setupDom();
  const root = dom.el('div'); root.className = 'unr-ui';
  dom.doc.body.append(root);
  assert.equal(hudBusy(root), false);
  root.classList.add('onb-tut-active');
  assert.equal(hudBusy(root), true);
  assert.equal(hudBusy(dom.doc), true);
});

test('the map-pin card is not busy: a study task sets a pin, and the dock stays', async () => {
  const t = await boot(undefined, { kc: 400, atJoe: true }); // away from the task place: the card and the Joe prompt
  const pin = t.el('div'); pin.className = 'mmo-pin-card'; t.layer.append(pin);
  pin._rect = { left: 1100, top: 260, right: 1420, bottom: 360, width: 320, height: 100 };
  assert.equal(hudBusy(t.doc), false);
  t.tick();
  assert.deepEqual(t.shown(), { dock: true, dlg: false, prompt: true });
  t.econ.dispose();
});

// ---- placement is CSS's: no inline position on any ECON HUD part, in any state; the prompt in the column under the card
const POS = ['top', 'left', 'right', 'bottom', 'width', 'height', 'max-height', 'max-width', 'transform', '--econ-dock-max', '--econ-dock-w', '--econ-mkt-prompt-top', '--econ-mkt-prompt-w'];
function inline(n) { return POS.filter((p) => (n.style.getPropertyValue?.(p) || n.style[p] || '') !== ''); }

test('no ECON HUD part is placed by script: the column, the card, the dialogue and the prompt carry no inline position', async () => {
  for (const size of [{ vw: 1440, vh: 900, compact: false }, { vw: 390, vh: 844, compact: true }, { vw: 844, vh: 390, compact: true }]) {
    for (const spot of [...SPOTS.map((x) => ({ ...x, atJoe: true })), { name: 'not at the Joe', kc: 400, atJoe: false }]) {
      const t = await boot(size, spot);
      // boxes that a measuring placement would have read (the pin card, the tracker, the chat, the building bar)
      for (const [cls, r] of [['mmo-pin-card', [60, 114, 254, 169]], ['mmo-tracker', [60, 114, 254, 153]], ['chat', [10, 545, 252, 660]]]) {
        const n = t.el('div'); n.className = cls; n._rect = { left: r[0], top: r[1], right: r[2], bottom: r[3], width: r[2] - r[0], height: r[3] - r[1] };
        t.layer.append(n);
      }
      for (let i = 0; i < 4; i++) t.tick();
      const { dock, prompt } = t;
      for (const [name, n] of [['column', dock.col], ['card', dock.el], ['dialogue', dock.dlg], ['prompt', prompt]]) {
        assert.deepEqual(inline(n), [], `${size.vw}x${size.vh} ${spot.name}: the ${name} has no inline position`);
      }
      assert.equal(dock.col.className, 'econ-col');
      assert.equal(dock.el.parentNode, dock.col, 'the card is in the column');
      if (!prompt.hidden) {
        assert.equal(prompt.parentNode, dock.col, 'the prompt is in the column');
        // the books guide's HUD place stands between the dialogue and the card (install.js); compared by identity
        const kids = [...dock.col.children], guideHud = dock.col.querySelector('.econ-guide-host');
        assert.ok(guideHud && kids.length === 4 && kids[0] === dock.dlg && kids[1] === guideHud && kids[2] === dock.el && kids[3] === prompt, 'under the card');
      }
      assert.equal(dock.col.parentNode, t.hud, 'the column is in .ui-hud');
      assert.equal(dock.dlg.parentNode, dock.col, 'the dialogue is the slot\'s first part');
      t.econ.dispose();
    }
  }
});

// ---- F2 / F3: on a phone the dock card gives way to YEAR's building bar, and in landscape to the Joe prompt
// (layers.js dockGivesWay: classes, the DOM and media conditions only)
const PORTRAIT_Q = (q) => q.includes('orientation: portrait');
const LANDSCAPE_Q = (q) => q.includes('orientation: landscape') && q.includes('max-height: 520px');
const ORIENT = [
  { name: 'portrait 390x844', vw: 390, vh: 844, compact: true, media: PORTRAIT_Q },
  { name: 'landscape 844x390', vw: 844, vh: 390, compact: true, media: LANDSCAPE_Q },
  { name: 'desktop 1440x900', vw: 1440, vh: 900, compact: false, media: () => false },
];
/** YEAR's building bar as declare-ui.js mounts it: on #ui (the .unr-ui root), shown and hidden by [hidden] only. */
function bldgBar(t) {
  const b = t.el('div'); b.className = 'yr-bldg-bar'; b.hidden = true; t.root.append(b);
  return b;
}

// a narrow desktop window (compact, no touch): the slot stands at the right under the bar (econ.css), nothing gives way
const NARROW_DESK = { name: 'narrow desktop 680x900', vw: 680, vh: 900, compact: true, mobile: false, media: PORTRAIT_Q };
for (const o of [...ORIENT, NARROW_DESK]) {
  const phone = o.compact && o.mobile !== false;
  test(`F2 ${o.name}: YEAR's building bar showing ${phone ? 'hides the dock card' : 'leaves the dock alone'}; gone, the dock is back`, async () => {
    const t = await boot(o, { kc: 400, atJoe: false }); // the dock alone: not at the task place, not at the Joe
    t.win.setMedia(o.media);
    t.tick();
    assert.deepEqual(t.shown(), { dock: true, dlg: false, prompt: false }, 'before the bar');
    const bar = bldgBar(t);
    t.tick();
    assert.equal(t.shown().dock, true, 'a [hidden] bar is not showing');
    bar.hidden = false;
    assert.equal(dockGivesWay({ doc: t.doc, win: t.win, compact: phone }), phone);
    t.tick();
    assert.deepEqual(t.shown(), { dock: !phone, dlg: false, prompt: false }, phone ? 'the dock card gives way' : 'desktop: they do not meet');
    bar.hidden = true;
    t.tick();
    assert.deepEqual(t.shown(), { dock: true, dlg: false, prompt: false }, 'back once the bar is gone');
    t.econ.dispose();
  });

  test(`F3 ${o.name}: the Joe prompt showing stands under the card in the ECON column; the card stays; gone, as before`, async () => {
    const t = await boot(o, { kc: 400, atJoe: false }); // away from the task place: no dialogue
    t.win.setMedia(o.media);
    t.tick();
    assert.deepEqual(t.shown(), { dock: true, dlg: false, prompt: false }, 'before the Joe');
    // the player walks up to the Joe: the Market prompt shows, under the card in the same column
    t.atJoe(true);
    t.tick();
    assert.equal(dockGivesWay({ doc: t.doc, win: t.win, compact: o.compact }), false);
    assert.deepEqual(t.shown(), { dock: true, dlg: false, prompt: true }, 'both: one column, the prompt under the card');
    assert.equal(t.prompt.parentNode, t.dock.col);
    const kids = [...t.dock.col.children], guideHud = t.dock.col.querySelector('.econ-guide-host');
    assert.ok(guideHud && kids.length === 4 && kids[0] === t.dock.dlg && kids[1] === guideHud && kids[2] === t.dock.el && kids[3] === t.prompt, 'dialogue, guide, card, prompt');
    // and walks on: the prompt goes, the card stays
    t.atJoe(false);
    t.tick();
    assert.deepEqual(t.shown(), { dock: true, dlg: false, prompt: false }, 'the prompt is gone');
    t.econ.dispose();
  });
}

test('the Joe prompt gives way to the study task\'s Next dialogue on every screen (one slot)', async () => {
  for (const o of ORIENT) {
    const t = await boot(o, { kc: 400 }); // at the Joe, away from the task place
    t.win.setMedia(o.media);
    t.tick();
    assert.equal(t.shown().prompt, true, `${o.name}: the prompt shows`);
    t.dock.showDlg({ taskId: 1, deptId: 'cse', text: 'Read the syllabus', place: 'Knowledge Center' });
    t.econ._.market.refresh();
    assert.equal(t.shown().dlg, true);
    assert.equal(t.shown().prompt, false, `${o.name}: the prompt gives way`);
    t.dock.dlg.hidden = true;
    t.econ._.market.refresh();
    assert.equal(t.shown().prompt, true, `${o.name}: the prompt is back`);
    t.econ.dispose();
  }
});

test('F2 portrait at the task place: the building bar hides the dock card, never the Next dialogue (a task at that building)', async () => {
  const t = await boot({ vw: 390, vh: 844, compact: true }, { atJoe: false });
  t.win.setMedia(PORTRAIT_Q);
  t.tick();
  const bar = bldgBar(t);
  bar.hidden = false;
  t.tick();
  assert.deepEqual(t.shown(), { dock: false, dlg: true, prompt: false });
  t.econ.dispose();
});

test('the dock card gives way to its own Next dialogue on every screen (it stands in the same slot)', async () => {
  for (const o of ORIENT) {
    const t = await boot(o, { atJoe: false }); // at the task place
    t.win.setMedia(o.media);
    t.tick();
    assert.deepEqual(t.shown(), { dock: false, dlg: true, prompt: false }, o.name);
    assert.equal(dockGivesWay({ doc: t.doc, win: t.win, compact: o.compact }), true);
    // Next pressed (or the player walks on): the dialogue goes, the card comes back
    t.dock.dlg.hidden = true;
    t.dock.refresh();
    assert.equal(t.shown().dock, true, `${o.name}: the card is back`);
    t.econ.dispose();
  }
});
