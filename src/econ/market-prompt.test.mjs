// The Market board prompt steps aside while something else owns the moment (a toast, a hunt pickup toast, the quest-done card,
// the open calm menu) and comes back at its own place after. DOM and class checks only (market-install.js momentTaken).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installMarket } from './market-install.js';
import { createLayers } from './layers.js';
import { ready, econState, AT_BOARD } from './testkit.mjs';

/** The HUD toast as src/ui/dialogue.js makes it: .show added on each toast, ended by [hidden] after 3.6 s. */
function hudToast(k) {
  const el = k.el('div'); el.className = 'toast'; el.hidden = true;
  k.hud.append(el);
  let timer = 0;
  const fired = [];
  return {
    el, fired,
    show(t) {
      if (!t) return;
      fired.push(String(t));
      el.textContent = String(t);
      el.hidden = false; el.classList.remove('show'); el.classList.add('show');
      clearTimeout(timer); timer = 'pending';
    },
    end() { el.hidden = true; timer = 0; }, // the 3.6 s timer ran out
  };
}

/** Standing at the Market board (shared MARKET_PLACE), the market on: the prompt shows. */
function atBoard({ toast } = {}) {
  const k = ready();
  k.hud._rect = { left: 0, top: 0, right: 1280, bottom: 800, width: 1280, height: 800 };
  k.net.recv({ t: 'econ_cfg', on: true, book: false, market: 'on' });
  const t = toast ? toast(k) : null;
  const mi = installMarket({
    client: k.client, layers: createLayers({ api: {}, doc: k.doc, win: k.win }), toast: t ? t.show : k.toast,
    doc: k.doc, win: k.win, autoFocus: () => false, isCompact: () => false, player: () => AT_BOARD,
  });
  k.net.recv(econState({ atJoe: true, silver: 10, mkt: { canList: true } }));
  assert.equal(mi.prompt.hidden, false, 'shown at the board');
  return { k, mi, t };
}
const tick = (mi) => mi.update(0.3);

test('a showing HUD toast hides the prompt; it comes back when the toast ends, also after back-to-back toasts', () => {
  const { k, mi, t } = atBoard({ toast: hudToast });
  t.show('Saved.'); // a toast from anywhere in the game (not the market's): seen on the next update tick
  tick(mi);
  assert.equal(mi.prompt.hidden, true);
  t.show('Saved again.'); // fired again while it shows: still .show, still not [hidden]
  tick(mi);
  assert.equal(mi.prompt.hidden, true);
  t.end();
  assert.equal(t.el.classList.contains('show'), true, 'dialogue.js leaves .show on; [hidden] is what ends it');
  tick(mi);
  assert.equal(mi.prompt.hidden, false, 'back once the toast is hidden');
  assert.equal(mi.prompt.parentNode, k.hud);
  mi.dispose();
});

test('a market sale toast hides the prompt in the same call, before the next frame (no tick)', () => {
  const { k, mi, t } = atBoard({ toast: hudToast });
  k.net.recv({ t: 'econ_mkt_sold', listingId: 8, kind: 'book.nursing', qty: 2, gross: 38, tax: 4 });
  assert.match(t.fired.at(-1), /^Sold 2×/);
  assert.equal(mi.prompt.hidden, true, 'hidden before any update tick');
  t.end();
  tick(mi);
  assert.equal(mi.prompt.hidden, false);
  mi.dispose();
});

test('the away summary and a market result toast hide the prompt at once too', () => {
  const { k, mi, t } = atBoard({ toast: hudToast });
  k.net.recv(econState({ rev: 2, atJoe: true, silver: 10, mkt: { canList: true }, soldWhileAway: [{ listingId: 3, kind: 'book.nursing', qty: 1, gross: 20, tax: 2, at: 5 }] }));
  assert.equal(t.fired.length, 1);
  assert.equal(mi.prompt.hidden, true, 'away summary: hidden with no tick');
  t.end();
  tick(mi);
  assert.equal(mi.prompt.hidden, false);
  // an accepted market action (the window is closed again by then, as after a quick cancel from My listings)
  const req = k.client.mktCancel(77);
  assert.ok(req, 'sent');
  k.net.recv({ t: 'econ_result', req, ok: true });
  assert.match(t.fired.at(-1), /Listing cancelled/);
  assert.equal(mi.prompt.hidden, true, 'result toast: hidden with no tick');
  mi.dispose();
});

test('a hunt pickup toast (a child of .hunt-toasts) hides the prompt; an empty stack does not', () => {
  const { k, mi } = atBoard();
  const stack = k.el('div'); stack.className = 'hunt-toasts'; k.hud.append(stack);
  tick(mi);
  assert.equal(mi.prompt.hidden, false, 'the empty stack is always in the HUD');
  const one = k.el('div'); one.className = 'hunt-toast'; stack.append(one);
  tick(mi);
  assert.equal(mi.prompt.hidden, true);
  one.classList.add('out'); // fading out: still a child for 350 ms
  tick(mi);
  assert.equal(mi.prompt.hidden, true);
  one.remove();
  tick(mi);
  assert.equal(mi.prompt.hidden, false);
  mi.dispose();
});

test('the guide-v3 quest-done card hides the prompt while it is not [hidden]', () => {
  const { k, mi } = atBoard();
  const layer = k.el('div'); layer.className = 'mmo-layer'; k.hud.append(layer);
  const card = k.el('button'); card.className = 'mmo-qdone'; card.hidden = true; layer.append(card);
  tick(mi);
  assert.equal(mi.prompt.hidden, false, 'the card is always there, hidden');
  card.hidden = false; card.classList.add('is-show');
  tick(mi);
  assert.equal(mi.prompt.hidden, true);
  card.hidden = true; card.classList.remove('is-show');
  tick(mi);
  assert.equal(mi.prompt.hidden, false);
  mi.dispose();
});

test('the open calm menu hides the prompt (on the HUD root itself), and it comes back as the menu closes', () => {
  const { k, mi } = atBoard();
  k.hud.classList.add('calm-hud', 'calm-menu-open'); // src/ui/calm/hud.js toggles it on its root
  tick(mi);
  assert.equal(mi.prompt.hidden, true);
  k.hud.classList.remove('calm-menu-open');
  tick(mi);
  assert.equal(mi.prompt.hidden, false);
  mi.dispose();
});

test('under a .unr-ui root the checks look in that root (the toast and the MMO layer are its children)', () => {
  const k = ready();
  const ui = k.el('div'); ui.className = 'unr-ui';
  k.doc.body.append(ui);
  k.hud.remove(); ui.append(k.hud);
  k.hud._rect = { left: 0, top: 0, right: 1280, bottom: 800, width: 1280, height: 800 };
  k.net.recv({ t: 'econ_cfg', on: true, book: false, market: 'on' });
  const mi = installMarket({ client: k.client, layers: createLayers({ api: {}, doc: k.doc, win: k.win }), doc: k.doc, win: k.win, autoFocus: () => false, isCompact: () => false, player: () => AT_BOARD });
  k.net.recv(econState({ atJoe: true, silver: 10, mkt: { canList: true } }));
  assert.equal(mi.prompt.hidden, false);
  const card = k.el('button'); card.className = 'mmo-qdone'; ui.append(card); // a sibling of .ui-hud
  tick(mi);
  assert.equal(mi.prompt.hidden, true);
  card.hidden = true;
  tick(mi);
  assert.equal(mi.prompt.hidden, false);
  mi.dispose();
});

test('the prompt comes back where it was (in the same parent, no inline position: econ.css places it)', () => {
  const { mi, t } = atBoard({ toast: hudToast });
  const parent = mi.prompt.parentNode;
  t.show('x'); tick(mi);
  assert.equal(mi.prompt.hidden, true);
  t.end(); tick(mi);
  assert.equal(mi.prompt.hidden, false);
  assert.equal(mi.prompt.parentNode, parent);
  assert.equal(mi.prompt.style.left || '', '');
  assert.equal(mi.prompt.style.top || '', '');
  mi.dispose();
});

test('the GUIDE marker is untouched: no [data-hud-avoid] hook, and the prompt carries no such attribute', () => {
  const marker = readFileSync(new URL('../mmo/guide/marker.js', import.meta.url), 'utf8');
  assert.equal(marker.includes('data-hud-avoid'), false);
  const { mi } = atBoard();
  assert.equal(mi.prompt.getAttribute('data-hud-avoid'), null);
  mi.dispose();
});
