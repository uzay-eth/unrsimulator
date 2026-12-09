// The MMO guide's "Active quest" note (.mmo-qnote, src/mmo/guide/nevadafit.js createIntroNote, z 30 in .mmo-layer)
// sits where the study-tasks dock is (QA on 2c609bf6: desktop note 14,216 334x263 over dock 64,206 300x273; phone and
// desktop right after declaring through the Level-5 window). Lead rule: hide while busy, never dodge by measuring.
// While the note shows, the dock, the Next dialogue and the Joe prompt step aside; closed by its ×, they come back.
// Run with the real note at the three gate sizes; nothing here reads a box.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './testdom.mjs';
import { fakeNet, fakeYear, econState, boardScene } from './testkit.mjs';
import { installEcon } from './install.js';
import { questNoteShowing } from './layers.js';
import { createIntroNote } from '../mmo/guide/nevadafit.js';

const SIZES = [
  { name: 'desktop 1440x900', vw: 1440, vh: 900, compact: false },
  { name: 'phone 390x844', vw: 390, vh: 844, compact: true },
  { name: 'landscape 844x390', vw: 844, vh: 390, compact: true },
];
const DAILY = [{ taskId: 1, deptId: 'cse', text: 'Read the syllabus', place: 'Knowledge Center' }];
// where the player stands: at the task's place (the Next dialogue shows; on a phone the Joe prompt gives way to it,
// market-install.js momentTaken) or elsewhere at the Joe (no dialogue; the prompt shows)
const SPOTS = [{ name: 'at the task place', kc: 0 }, { name: 'away from the task place', kc: 400 }];
// what shows before the note and comes back after it
// on a phone the card and the prompt give way to the Next dialogue (it takes the ECON column's slot: layers.js)
// the card and the prompt give way to the Next dialogue on every screen (one slot: econ.css)
const before = (size, spot) => ({ dock: spot.kc !== 0, dlg: spot.kc === 0, prompt: spot.kc !== 0 });

async function boot({ vw, vh, compact }, { kc = 0 } = {}) {
  const dom = setupDom();
  globalThis.innerWidth = vw; globalThis.innerHeight = vh;
  const root = dom.el('div'); root.className = 'unr-ui' + (compact ? ' compact' : '');
  const hud = dom.el('div'); hud.className = 'ui-hud mmo-on mmo-guide-v3 mmo-esc-on';
  hud._rect = { left: 0, top: 0, right: vw, bottom: vh, width: vw, height: vh };
  const layer = dom.el('div'); layer.className = 'mmo-layer';
  hud.append(layer); root.append(hud); dom.doc.body.append(root);
  // the guide's note, as src/mmo/index.js builds it in its layer (before ECON installs)
  const note = createIntroNote(layer, { isMobile: compact });
  const net = fakeNet();
  const year = fakeYear({ level: 6, department: 'cse' });
  const ui = { showToast() {}, update() {}, closeMap() {} };
  const scene = boardScene(kc, true); // at the Market board (where the market prompt shows)
  const api = { academics: year, places: [scene.place], getPlayer: scene.player, guide: { setPin() {} }, isMobile: compact };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win, loadMarket: () => import('./market-install.js') });
  net.recv({ t: 'econ_cfg', on: true, book: false, market: 'on' });
  net.recv(econState({ enrol: [{ courseId: 'cse-1', sessionsLeft: 4 }], tasks: DAILY, atJoe: true, silver: 10, mkt: { canList: true } }));
  await econ.marketReady;
  const tick = () => ui.update(0.3); // the 4 Hz update ECON hooks into ui.update
  return { ...dom, hud, layer, note, net, year, econ, dock: econ._.dock, prompt: econ._.market.prompt, tick };
}

for (const size of SIZES) {
  for (const spot of SPOTS) {
    test(`${size.name}, ${spot.name}: the quest note showing hides the dock, the Next dialogue and the Joe prompt; closing it brings them back`, async () => {
      const t = await boot(size, spot);
      const shown = () => ({ dock: !t.dock.el.hidden, dlg: !t.dock.dlg.hidden, prompt: !t.prompt.hidden });
      t.tick();
      assert.equal(t.dock.mode, 'tasks');
      assert.deepEqual(shown(), before(size, spot), 'before the note');
      // the note opens (guide: first quest, or right after declaring through the Level-5 window)
      t.note.show({ id: 'nevadafit', title: 'NevadaFIT' });
      assert.equal(questNoteShowing(t.doc), true);
      t.tick();
      assert.deepEqual(shown(), { dock: false, dlg: false, prompt: false }, 'all three hidden under the note');
      // a YEAR change (the path after declaring) keeps it so, without waiting for the tick
      t.year.set({ credits: 3 });
      assert.equal(t.dock.el.hidden, true);
      t.tick();
      assert.equal(t.dock.el.hidden, true, 'still hidden while the note shows');
      // the note's × closes it (the quest stays): they come back on the next tick
      t.layer.querySelector('.mmo-qnote-x').click();
      assert.equal(questNoteShowing(t.doc), false);
      t.tick();
      assert.equal(t.dock.mode, 'tasks');
      assert.deepEqual(shown(), before(size, spot), 'back once it is closed');
      t.econ.dispose();
    });
  }
}

test('a note in the DOM but [hidden] is not showing; no .mmo-qnote at all (no MMO shell) is not either', () => {
  const dom = setupDom();
  assert.equal(questNoteShowing(dom.doc), false);
  const n = dom.el('aside'); n.className = 'mmo-qnote'; n.hidden = true; dom.doc.body.append(n);
  assert.equal(questNoteShowing(dom.doc), false);
  n.hidden = false;
  assert.equal(questNoteShowing(dom.doc), true);
});
