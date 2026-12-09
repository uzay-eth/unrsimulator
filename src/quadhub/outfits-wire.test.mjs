// Hosted Christmas Outfits stall wiring: Tree Ring Outfits stall integration with Wardrobe via openSeasonShop().
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { quadOutline, hubSpots } from '../../shared/quad-hub.js';
import { hasNpcAction, registerNpcAction, runNpcAction } from '../npcdialog/actions.js';
import { wireHostedOutfits } from './outfits-wire.js';
import { installEcon } from '../econ/install.js';
import { installWardrobe } from '../wardrobe/install.js';
import { attachWardrobe } from '../../server/wardrobe/index.js';
import { loadYearCampus } from '../../server/year/campus.js';
import { fakeNet, fakeYear, econState } from '../econ/testkit.mjs';
import { setupDom } from '../econ/testdom.mjs';

const world = JSON.parse(readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));
const ring = quadOutline(world);
const OUTFITS = hubSpots(ring).get('hub-outfits');
const campus = loadYearCampus(world);

test('wireHostedOutfits sets api.wardrobe.setStallSpot, wires openSeasonShop, and restores cleanly on dispose', () => {
  const spots = [];
  let opened = 0;
  const api = {
    wardrobe: {
      setStallSpot(s) { spots.push(s); },
      openSeasonShop() { opened++; return true; },
    },
  };

  const w = wireHostedOutfits(api, OUTFITS);
  assert.equal(spots.length, 1);
  assert.equal(spots[0].x, OUTFITS.x);
  assert.equal(spots[0].z, OUTFITS.z);
  assert.equal(spots[0].r, 14);
  assert.equal(spots[0].label, 'the Quad Outfits stall');
  assert.equal(hasNpcAction('openSeasonShop'), true);

  assert.equal(runNpcAction('openSeasonShop'), true);
  assert.equal(opened, 1);

  w.dispose();
  assert.equal(hasNpcAction('openSeasonShop'), false);
  assert.equal(spots.at(-1), null);
  w.dispose();
  assert.equal(spots.length, 2);
});

test('wireHostedOutfits preserves a pre-registered openSeasonShop handler and returns false when wardrobe is absent', () => {
  const wOff = wireHostedOutfits({}, OUTFITS);
  assert.equal(runNpcAction('openSeasonShop'), false);
  wOff.dispose();
  assert.equal(hasNpcAction('openSeasonShop'), false);

  let extCalls = 0;
  const offExt = registerNpcAction('openSeasonShop', () => { extCalls++; return true; });
  const w = wireHostedOutfits({}, OUTFITS);
  assert.equal(runNpcAction('openSeasonShop'), true);
  assert.equal(extCalls, 1);
  w.dispose();
  assert.equal(hasNpcAction('openSeasonShop'), true, 'external handler stays registered after dispose');
  offExt();
});

test('async boot: wireHostedOutfits before installWardrobe enables atStall, away label, and Show me pin at the Quad stall', () => {
  const dom = setupDom();
  const net = fakeNet();
  const year = fakeYear();
  let pin = null;
  const player = { x: OUTFITS.x + 2, z: OUTFITS.z + 2 };
  const api = {
    places: [],
    guide: { setPin(p) { pin = p; }, getPin: () => pin, clearPin() { pin = null; } },
    getPlayer: () => player,
  };
  const ui = { showToast() {}, closeMap() {} };
  const engine = { net, player, world };

  const econ = installEcon(engine, api, ui, { doc: dom.doc, win: dom.win, year });
  const w = wireHostedOutfits(api, OUTFITS);
  assert.ok(api.wardrobeStallSpot, 'spot stashed for late wardrobe boot');

  const wd = installWardrobe(engine, api, ui, { doc: dom.doc, win: dom.win });
  net.recv({ t: 'econ_cfg', on: true, market: 'off', wardrobe: { sale: true, endsAt: Date.UTC(2026, 11, 27, 8), now: Date.UTC(2026, 11, 20, 12) } });
  net.recv(econState({ rev: 1, silver: 1000, atJoe: false, pages: 1, items: [] }));

  // Standing by the Quad Outfits stall (even with atJoe: false): openSeasonShop opens the stall with Buy enabled
  assert.equal(runNpcAction('openSeasonShop'), true);
  assert.equal(wd.shopOpen, true);
  assert.equal(wd._.shop.el.querySelector('.wd-away'), null, 'no away banner when standing at the Quad Outfits stall');
  assert.equal(wd._.shop.el.querySelector('[data-wd-kind="wear.hat.santa-hat"] .wd-buy')?.disabled, false);

  // Move far away and reopen: away banner names the Quad Outfits stall and Show me pins the Quad stall coordinates
  wd.closeSeasonShop();
  player.x = OUTFITS.x + 120;
  player.z = OUTFITS.z + 120;
  assert.equal(runNpcAction('openSeasonShop'), true);
  const awayText = wd._.shop.el.querySelector('.wd-away-text')?.textContent || '';
  assert.match(awayText, /Quad Outfits stall/);
  assert.equal(wd._.shop.el.querySelector('[data-wd-kind="wear.hat.santa-hat"] .wd-buy')?.disabled, true);
  wd._.shop.el.querySelector('.wd-show')?.click();
  assert.ok(pin, 'Show me sets a guide pin');
  assert.equal(pin.x, OUTFITS.x);
  assert.equal(pin.z, OUTFITS.z);

  w.dispose();
  assert.equal(api.wardrobeStallSpot, undefined);
  wd.dispose();
  econ.dispose();
});

test('server attachWardrobe accepts on-foot buys at the Quad Outfits stall and refuses flying or far away', () => {
  const hs = campus.hubSpot('hub-outfits');
  assert.ok(hs && Number.isFinite(hs.x) && Number.isFinite(hs.z), 'campus resolves hub-outfits spot');

  const mkWardrobe = (footOk) => attachWardrobe({
    env: { WARDROBE_ENABLED: '1' },
    hub: {},
    store: { stateOf: () => ({ items: [] }), seasonBuyInTx: () => ({ ok: true }) },
    year: {
      campus,
      footCheck: (_conn, place) => (footOk && place === 'The Quad' ? { ok: true } : { ok: false, code: 'must_walk' }),
    },
    act: (_c, _h, _m, fn) => fn(),
    fail: (code, extra) => ({ ok: false, code, ...extra }),
  });

  const wdOn = mkWardrobe(true);
  const near = wdOn.stallAt({ pos: { x: hs.x + 3, z: hs.z - 2 } });
  assert.equal(near?.place, 'The Quad');
  assert.equal(near?.label, 'the Quad Outfits stall');

  const far = wdOn.stallAt({ pos: { x: hs.x + 30, z: hs.z } });
  assert.equal(far, null, 'outside 14 m radius is refused');

  const wdFly = mkWardrobe(false);
  assert.equal(wdFly.stallAt({ pos: { x: hs.x, z: hs.z } }), null, 'flying or just teleported is refused');
});

test('outfits-wire.js imports nothing from src/wardrobe/ so VITE_WARDROBE=0 stays isolated', () => {
  const src = readFileSync(new URL('./outfits-wire.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /from\s+['"][^'"]*wardrobe/, 'no import from src/wardrobe/');
});
