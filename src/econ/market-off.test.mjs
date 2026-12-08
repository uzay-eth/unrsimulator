// ECON v1 ships without the market: VITE_ECON_MARKET stays unset (src/main.js then passes no loadMarket), and the
// server may say market: false. Either switch alone keeps every market entry off the screen: no Market prompt at the
// Joe, no "Market prices" button or Joe's Market row in the Bag, no Market window, and no econ_mkt_* frame sent. The
// last test is the control: with both switches on the same checks do find the market, so they can see it.
// (node cannot import market-index.js's CSS side effect, so the build-on cases load market-install.js, as the other market tests do.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeNet, fakeYear, econState, item } from './testkit.mjs';
import { setupDom } from './testdom.mjs';
import { installEcon } from './install.js';

const PLACE = { name: 'Mathewson-IGT Knowledge Center', x: 0, z: 0 };
const MARKET_SEL = '.econ-mkt-prompt, .econ-mkt-open, .econ-mkt-joe, .econ-mkt-win, .econ-market';

async function boot({ loadMarket, market }) {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; dom.doc.body.append(hud);
  const net = fakeNet(); net.auth.account = { pid: 'pidA', name: 'A' }; // the link names the account YEAR holds
  const year = fakeYear({ holderKind: 'account', level: 6, department: 'cse' });
  const toasts = [];
  const api = { academics: year, places: [PLACE], getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {} }, isMobile: false };
  const ui = { showToast: (t) => toasts.push(t), update() {}, closeMap() {} };
  const econ = installEcon({ net, world: { places: [PLACE], buildings: [] } }, api, ui, { doc: dom.doc, win: dom.win, loadMarket });
  net.recv({ t: 'econ_cfg', on: true, book: false, market });
  net.recv(econState({ atJoe: true, items: [item(1, 'book.cse', 0, { qty: 3 })] }));
  await econ.marketReady;
  for (let i = 0; i < 3; i++) { ui.update(0.3); await new Promise((r) => setTimeout(r, 0)); }
  econ.openInventory();
  ui.update(0.3);
  return { dom, net, econ, toasts };
}

/** Nothing of the market anywhere: no element, no window, nothing asked of the server. */
function noMarket(t, tag) {
  assert.equal(t.econ._.market, null, `${tag}: the market chunk is not installed`);
  assert.equal(t.econ.openMarket('buy'), false, `${tag}: no Market window opens`);
  assert.deepEqual([...t.dom.doc.querySelectorAll(MARKET_SEL)].map((n) => n.className), [], `${tag}: no market element in the page`);
  assert.equal(t.net.sent.filter((m) => String(m.t).startsWith('econ_mkt_')).length, 0, `${tag}: no econ_mkt_* frame`);
  assert.equal(t.econ.inventoryOpen, true, `${tag}: the Bag itself works`);
  assert.ok(t.dom.doc.querySelector('.econ-counter'), `${tag}: Joe's bookstore counter is there (v1)`);
}

test('the build switch alone: VITE_ECON_MARKET unset (no loadMarket), the server says the market is on: nothing of the market mounts', async () => {
  const t = await boot({ loadMarket: null, market: 'on' });
  noMarket(t, 'build off, server on');
  t.econ.dispose();
});

test('the server switch alone: the build has the market (loadMarket), the server says market: false: the chunk is never fetched, nothing mounts', async () => {
  let fetched = 0;
  const t = await boot({ loadMarket: () => { fetched++; return import('./market-install.js'); }, market: false });
  assert.equal(fetched, 0, 'the market chunk is not fetched');
  noMarket(t, 'build on, server off');
  t.econ.dispose();
});

test('src/main.js builds the market chunk only with VITE_ECON_MARKET=1 (and VITE_ECON=1); no deploy env turns it on', () => {
  const main = readFileSync(new URL('../main.js', import.meta.url), 'utf8');
  const m = main.match(/const econMarketUI = ([^;]+);/);
  assert.ok(m, 'econMarketUI');
  assert.match(m[1], /import\.meta\.env\.VITE_ECON === '1' && import\.meta\.env\.VITE_ECON_MARKET === '1'\s*\?\s*\(\) => import\('\.\/econ\/market-index\.js'\)\s*:\s*null/);
  assert.equal((main.match(/market-index\.js/g) || []).length, 1, 'imported nowhere else');
  // no deploy or CI file turns the market on (walks deploy/ and .github/ read-only)
  const walk = (d) => { let out = []; let ents = []; try { ents = readdirSync(d, { withFileTypes: true }); } catch { return out; }
    for (const e of ents) { const f = join(d, e.name); out = e.isDirectory() ? out.concat(walk(f)) : out.concat([f]); } return out; };
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const on = [...walk(join(root, 'deploy')), ...walk(join(root, '.github'))].filter((f) => /VITE_ECON_MARKET\s*[:=]\s*['"]?1/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(on, [], 'no deploy or CI file sets VITE_ECON_MARKET=1');
});

test('the control: both switches on, the same checks find the market (the Market prompt at the Joe)', async () => {
  const t = await boot({ loadMarket: () => import('./market-install.js'), market: 'on' });
  assert.ok(t.econ._.market, 'installed');
  assert.ok(t.dom.doc.querySelectorAll(MARKET_SEL).length > 0, 'market elements are found');
  t.econ.dispose();
});
