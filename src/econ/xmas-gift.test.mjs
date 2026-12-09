// The Christmas gift prompt (main #343/#345, VITE_XMAS=1 in the public build: src/xmas/index.js mounts .xmas-prompt
// on the .unr-ui root, centred low on the screen; [hidden] when no gift is near). The room rule (spec 11, at the worst
// case): nothing gives way to it. On a landscape phone it stands in the ECON HUD's strip, which then
// starts 8 px under it (econ.css, class and DOM state only; tools/econ-fit.mjs measures the room left there and that
// nothing meets); in portrait and on desktop the slot is clear of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './testdom.mjs';
import { fakeNet, fakeYear, econState, boardScene } from './testkit.mjs';
import { installEcon } from './install.js';
import { readFileSync } from 'node:fs';
import { dockGivesWay } from './layers.js';

const TASKS = [{ taskId: 1, deptId: 'cse', text: 'Read the syllabus', place: 'Knowledge Center' }];
const PORTRAIT_Q = (q) => q.includes('orientation: portrait');
const LANDSCAPE_Q = (q) => q.includes('orientation: landscape') && q.includes('max-height: 520px');
const ORIENT = [
  { name: 'portrait 390x844', vw: 390, vh: 844, compact: true, media: PORTRAIT_Q },
  { name: 'landscape 844x390', vw: 844, vh: 390, compact: true, media: LANDSCAPE_Q },
  { name: 'desktop 1440x900', vw: 1440, vh: 900, compact: false, media: () => false },
];

async function boot(o, { kc = 0, atJoe = true } = {}) {
  const dom = setupDom();
  globalThis.innerWidth = o.vw; globalThis.innerHeight = o.vh;
  const root = dom.el('div'); root.className = 'unr-ui calm' + (o.compact ? ' compact is-mobile' : '');
  const hud = dom.el('div'); hud.className = 'ui-hud calm-hud mmo-on mmo-esc-on mmo-guide-v3';
  hud._rect = { left: 0, top: 0, right: o.vw, bottom: o.vh, width: o.vw, height: o.vh };
  const layer = dom.el('div'); layer.className = 'mmo-layer';
  hud.append(layer); root.append(hud); dom.doc.body.append(root);
  dom.win.setMedia(o.media);
  const net = fakeNet();
  const ui = { showToast() {}, update() {}, closeMap() {} };
  const scene = boardScene(kc, atJoe); // "at the Joe" here: at the Market board, where the market prompt shows
  const api = { academics: fakeYear({ level: 6, department: 'cse' }), places: [scene.place], getPlayer: scene.player, guide: { setPin() {} }, isMobile: o.compact };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win, loadMarket: () => import('./market-install.js') });
  net.recv({ t: 'econ_cfg', on: true, book: false, market: 'on' });
  net.recv(econState({ enrol: [{ courseId: 'cse-1', sessionsLeft: 4 }], tasks: TASKS, atJoe, silver: 10, mkt: { canList: true } }));
  await econ.marketReady;
  const { dock, market } = econ._;
  const tick = () => ui.update(0.3); // one 4 Hz frame: the dialogue, the Joe prompt and the dock card all decide in it
  const shown = () => ({ dock: !dock.el.hidden, dlg: !dock.dlg.hidden, prompt: !market.prompt.hidden });
  // the gift prompt as src/xmas/index.js builds it: a button on the .unr-ui root, [hidden] while no gift is near
  const gift = dom.el('button'); gift.className = 'xmas-prompt'; gift.hidden = true; root.append(gift);
  return { ...dom, root, hud, econ, tick, shown, gift };
}

test('at the task place and at the Joe: the gift prompt showing hides none of the dialogue, the card and the prompt, in any orientation', async () => {
  for (const o of ORIENT) {
    for (const [kc, atJoe, base] of [[0, false, { dock: false, dlg: true, prompt: false }], [400, true, { dock: true, dlg: false, prompt: true }]]) {
      const t = await boot(o, { kc, atJoe });
      t.tick();
      assert.deepEqual(t.shown(), base, `${o.name}: before the gift`);
      t.gift.hidden = false;
      t.tick();
      assert.equal(dockGivesWay({ doc: t.doc, compact: o.compact }), base.dlg, `${o.name}: the card gives way only to its dialogue`);
      assert.deepEqual(t.shown(), base, `${o.name}: the gift prompt shows`);
      t.gift.hidden = true;
      t.tick();
      assert.deepEqual(t.shown(), base, `${o.name}: after`);
      t.econ.dispose();
    }
  }
});

test('econ.css: on a landscape phone the slot starts 8 px under the gift prompt while it shows (224 px up, about 42 px tall)', () => {
  const css = readFileSync(new URL('./econ.css', import.meta.url), 'utf8');
  const block = [...css.matchAll(/@media \(max-height: 520px\) and \(orientation: landscape\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]).join('\n');
  const rule = block.match(/\.unr-ui\.compact\.is-mobile:has\(\.xmas-prompt:not\(\[hidden\]\)\) \.ui-hud:not\(\.has-dlg, \.has-modal, \.chat-typing, \.mmo-has-win, \.yr-has-modal\) \.econ-col \{ --econ-t3: ([^;]+); \}/);
  assert.ok(rule, 'the rule, landscape phone only, not while the gift prompt hides itself (src/xmas/xmas.css)');
  assert.equal(rule[1], 'calc(100vh - var(--sab, 0px) - 216px)', 'the prompt\'s bottom (224 px up) plus 8 px');
});
