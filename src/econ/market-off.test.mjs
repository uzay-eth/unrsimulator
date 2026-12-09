// The release ships with the player Market ON (deploy/public-build.env sets VITE_ECON_MARKET=1 and deploy/pack.sh
// allows it), while the rollback / market-off switch stays intact: with VITE_ECON_MARKET unset (src/main.js passes no
// loadMarket) or the server saying market: false, nothing of the market mounts, no econ_mkt_* frame is sent, and a
// market-off build emits zero market chunks. The last test is the control: with both switches on the same checks find
// the market, so they can see it.
// (node cannot import market-index.js's CSS side effect, so the build-on cases load market-install.js, as the other market tests do.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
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

test('release state is ON in deploy/public-build.env and allowed by deploy/pack.sh; src/main.js still gates the market chunk on VITE_ECON_MARKET=1', () => {
  const main = readFileSync(new URL('../main.js', import.meta.url), 'utf8');
  const m = main.match(/const econMarketUI = ([^;]+);/);
  assert.ok(m, 'econMarketUI');
  assert.match(m[1], /import\.meta\.env\.VITE_ECON === '1' && import\.meta\.env\.VITE_ECON_MARKET === '1'\s*\?\s*\(\) => import\('\.\/econ\/market-index\.js'\)\s*:\s*null/);
  assert.equal((main.match(/market-index\.js/g) || []).length, 1, 'imported nowhere else');
  assert.match(main, /if \(import\.meta\.env\.VITE_ECON === '1' && import\.meta\.env\.VITE_ECON_MARKET === '1'\)\s+econP\?\.then\(/, 'Market board place entry is gated on VITE_ECON_MARKET=1');
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const envPath = join(root, 'deploy/public-build.env');
  const envLines = readFileSync(envPath, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  assert.ok(envLines.includes('VITE_ECON=1'), 'deploy/public-build.env sets VITE_ECON=1');
  assert.ok(envLines.includes('VITE_ECON_MARKET=1'), 'deploy/public-build.env sets VITE_ECON_MARKET=1');
  // deploy/pack.sh is excluded from the public OSS export; verify it whenever present
  const packPath = join(root, 'deploy/pack.sh');
  if (existsSync(packPath)) {
    const pack = readFileSync(packPath, 'utf8');
    assert.match(pack, /\[VITE_ECON_MARKET\]='0 1'/, "deploy/pack.sh allows [VITE_ECON_MARKET]='0 1'");
    const checked = execFileSync('bash', [packPath, '--check-settings', envPath], { encoding: 'utf8' }).trim().split(/\r?\n/);
    assert.ok(checked.includes('VITE_ECON_MARKET=1'), 'pack.sh --check-settings accepts VITE_ECON_MARKET=1');
  }
});

test('market-off build (VITE_ECON=1, VITE_ECON_MARKET unset): 0 market chunks and 0 market strings', { timeout: 180000 }, () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const envPath = join(root, 'deploy/public-build.env');
  const flags = {};
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.trim().match(/^([A-Z][A-Z0-9_]*)=([A-Za-z0-9]+)$/);
    if (m && m[1] !== 'VITE_ECON_MARKET') flags[m[1]] = m[2];
  }
  flags.VITE_ECON = '1';
  const outDir = mkdtempSync(join(tmpdir(), 'econ-market-off-build-'));
  try {
    execFileSync(process.execPath, [
      join(root, 'node_modules/vite/bin/vite.js'), 'build', '--manifest', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error',
    ], {
      cwd: root,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, ...flags },
      stdio: 'pipe',
    });
    const assetsDir = join(outDir, 'assets');
    const assets = readdirSync(assetsDir);
    assert.deepEqual(assets.filter((f) => /market/i.test(f)), [], '0 market chunks in assets/');
    const manifest = readFileSync(join(outDir, '.vite/manifest.json'), 'utf8');
    assert.equal(manifest.includes('market-index'), false, '0 market-index entries in manifest');
    const leaked = assets.filter((f) => /\.(js|css)$/.test(f) && /Open the Market|quad-market|Market board/.test(readFileSync(join(assetsDir, f), 'utf8')));
    assert.deepEqual(leaked, [], '0 market strings in market-off build');
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('the control: both switches on, the same checks find the market (the Market prompt at the Joe)', async () => {
  const t = await boot({ loadMarket: () => import('./market-install.js'), market: 'on' });
  assert.ok(t.econ._.market, 'installed');
  assert.ok(t.dom.doc.querySelectorAll(MARKET_SEL).length > 0, 'market elements are found');
  t.econ.dispose();
});
