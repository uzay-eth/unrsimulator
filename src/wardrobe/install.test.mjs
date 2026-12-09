// installWardrobe over the real economy client (installEcon) with a fake net: the wear slots in the Bag, the action
// bar's Take off, the Character page without its wear section, the stall (button, window, buy, its texts), the local
// player's own worn pieces on its avatar, and a holder change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installEcon } from '../econ/install.js';
import { errorText } from '../econ/errors.js';
import { setupDom, fire } from '../econ/testdom.mjs';
import { item, econState, fakeNet, fakeYear } from '../econ/testkit.mjs';
import { SEASON_SHOP } from '../../shared/econ-season.js';
import { installWardrobe, wornLook, saleOf, boughtText, WARDROBE_ERROR_TEXT, STALL_PIN } from './install.js';

const NOW = SEASON_SHOP.endsAt - 5 * 86_400_000;
const HAT = item(21, 'wear.hat.santa-hat', null, { place: 'worn', wearSlot: 'hat' });
const SWEATER = item(22, 'wear.top.ugly-sweater', null, { place: 'worn', wearSlot: 'top' });
const SHOES = item(23, 'wear.shoes.sagebrush', null, { place: 'worn', wearSlot: 'shoes' });
const ITEMS = [item(11, 'wear.hands.red-wool-gloves', 0), item(12, 'book.nursing', 1, { qty: 2 }), HAT, SWEATER, SHOES];
const CFG = { t: 'econ_cfg', on: true, book: false, market: false };
const WD = { sale: true, endsAt: SEASON_SHOP.endsAt, now: NOW };

function setup({ wardrobe = WD, state = { items: ITEMS }, deps = {} } = {}) {
  const dom = setupDom();
  const hud = dom.el('div'); hud.className = 'ui-hud'; hud.setAttribute('id', 'ui'); dom.doc.body.append(hud);
  const net = fakeNet();
  const year = fakeYear({ level: 6, department: 'cse' });
  const sections = [];
  const pins = [];
  const toasts = [];
  const wears = [];
  const avatar = { setWear(w) { wears.push(w); } };
  const engine = { net, world: { places: [{ name: 'Bookstore counter', x: 3, z: -177 }, { name: 'Joe Crowley Student Union', x: 0, z: -170 }], buildings: [] }, avatar };
  let pin = null;
  const api = {
    academics: year, places: engine.world.places, getPlayer: () => ({ x: 0, z: 0 }), isMobile: false,
    guide: { setPin(p) { pin = p; pins.push(p); return true; }, getPin: () => pin, clearPin() { pin = null; } },
    mmo: { character: { registerSection(sec) { sections.push(sec); return () => {}; } } },
  };
  const ui = { showToast(t) { toasts.push(t); }, update() {}, closeMap() {} };
  // one clock for the economy client (it measures the server's clock against its own) and for the wardrobe
  const econ = installEcon(engine, api, ui, { doc: dom.doc, win: dom.win, timers: { now: () => NOW } });
  net.recv({ ...CFG, ...(wardrobe ? { wardrobe } : {}) });
  if (state) net.recv(econState(state));
  const dresser = [];
  const pictures = [];
  const wd = installWardrobe(engine, api, ui, {
    doc: dom.doc, win: dom.win, now: () => NOW,
    setAccessoryDresser: (d) => dresser.push(d),
    mountAccessories: () => {}, setAccessoryLod: () => {},
    renderAvatarStill: (eng, canvas) => { pictures.push(canvas); return Promise.resolve(true); },
    ...deps,
  });
  const inv = econ._.inv;
  return {
    ...dom, hud, net, year, api, ui, engine, econ, wd, inv, sections, pins, toasts, wears, dresser, pictures, avatar,
    panelEl: () => inv.wearHost.querySelector('.wd-panel'),
    slot: (id) => inv.wearHost.querySelector(`[data-econ-wear="${id}"]`),
    stallBtn: () => inv.wearHost.querySelector('.wd-stall-btn'),
    shopEl: () => hud.querySelector('[data-win="wd-shop"]'),
    dispose() { wd?.dispose(); econ.dispose(); },
  };
}

test('wornLook: colours for the worn colour slots, accessory ids sorted, nothing without a state', () => {
  assert.equal(wornLook(null), null);
  assert.deepEqual(wornLook({ items: [] }), { acc: [] });
  const w = wornLook({ items: ITEMS });
  assert.deepEqual(w.acc, ['santa-hat', 'sweater-ugly']);
  assert.equal(w.top, 0xb5121b);
  assert.equal(typeof w.shoes, 'number');
  assert.equal('bottom' in w, false);
  assert.deepEqual(wornLook({ items: ITEMS }, { accessories: false }).acc, [], 'a server without the wardrobe shows none');
});

test('saleOf: from econ_cfg on the server\'s clock; off without the field', () => {
  const c = (wardrobe, active = true) => ({ active, cfg: { wardrobe } });
  assert.deepEqual(saleOf(c(null), NOW), { on: false, open: false, endsAt: SEASON_SHOP.endsAt, now: NaN });
  assert.equal(saleOf(c({ sale: true, endsAt: SEASON_SHOP.endsAt, skewMs: 0 }, false), NOW).on, false);
  assert.deepEqual(saleOf(c({ sale: true, endsAt: SEASON_SHOP.endsAt, skewMs: 1000 }), NOW), { on: true, open: true, endsAt: SEASON_SHOP.endsAt, now: NOW + 1000 });
  assert.equal(saleOf(c({ sale: false, endsAt: SEASON_SHOP.endsAt, skewMs: 0 }), NOW).open, false);
  // the device clock is a day ahead, the server's is not: the skew corrects it
  assert.equal(saleOf(c({ sale: true, endsAt: SEASON_SHOP.endsAt, skewMs: -86_400_000 }), SEASON_SHOP.endsAt + 1000).open, true);
  assert.equal(saleOf(c({ sale: true, endsAt: SEASON_SHOP.endsAt, skewMs: 0 }), SEASON_SHOP.endsAt).open, false);
});

test('install: needs the economy client; mounts the panel in the Bag, takes the wear section off the Character page', () => {
  assert.equal(installWardrobe({}, {}, {}, { doc: {}, win: {} }), null, 'no api.econ: nothing installed');
  const t = setup();
  try {
    assert.equal(t.api.wardrobe, t.wd);
    assert.equal(t.dresser.length, 1);
    assert.deepEqual(Object.keys(t.dresser[0]).sort(), ['dress', 'lod', 'undress']);
    // the Character page
    const page = t.el('div'); t.hud.append(page);
    t.sections.find((s) => s.id === 'econ-wear').render(page);
    assert.equal(page.querySelector('.econ-wear-host').hidden, true);
    // the Bag
    t.econ.openInventory();
    assert.ok(t.inv.el.classList.contains('wd-on'));
    assert.ok(t.panelEl());
    assert.equal(t.inv.wearHost.hidden, false);
    assert.deepEqual(['hat', 'top', 'hands', 'bottom', 'shoes'].map((id) => t.slot(id).classList.contains('is-worn')), [true, true, false, false, true]);
    assert.equal(t.slot('hat').getAttribute('data-kind'), 'wear.hat.santa-hat');
    assert.equal(t.stallBtn().hidden, false, 'the sale is open');
    assert.equal(t.pictures.length, 1, 'the picture is taken when the Bag opens');
    // closing and opening again takes it again (the look may have changed), a plain state does not
    t.net.recv(econState({ rev: 2, items: ITEMS }));
    assert.equal(t.pictures.length, 1);
    t.econ.closeInventory();
    t.econ.openInventory();
    assert.equal(t.pictures.length, 2);
  } finally { t.dispose(); }
});

test('the local avatar wears what the Bag state says: at install, on every change, never twice for the same set', () => {
  const t = setup();
  try {
    assert.equal(t.wears.length, 1);
    assert.deepEqual(t.wears[0].acc, ['santa-hat', 'sweater-ugly']);
    assert.equal(t.wears[0].top, 0xb5121b);
    t.net.recv(econState({ rev: 2, items: ITEMS }));
    assert.equal(t.wears.length, 1, 'the same set is not applied again');
    t.net.recv(econState({ rev: 3, items: ITEMS.filter((i) => i !== HAT) }));
    assert.deepEqual(t.wears.at(-1).acc, ['sweater-ugly']);
    // a new avatar object (the engine replaced it): dressed again
    t.engine.avatar = { setWear(w) { t.wears.push(['new', w]); } };
    t.net.recv(econState({ rev: 4, items: ITEMS.filter((i) => i !== HAT) }));
    assert.equal(t.wears.at(-1)[0], 'new');
    // the server has no wardrobe: colours still follow the worn pieces, accessories do not show
    t.net.recv({ ...CFG });
    assert.deepEqual(t.wears.at(-1)[1].acc, []);
    assert.equal(t.wears.at(-1)[1].top, 0xb5121b);
  } finally { t.dispose(); }
});

test('take off from the action bar: select a worn slot, the bar says Take off, one econ_unwear; a Bag slot takes the selection back', () => {
  const t = setup();
  try {
    t.econ.openInventory();
    const { act, actUse, actDestroy } = t.inv._;
    t.slot('hat').click();
    assert.ok(t.slot('hat').classList.contains('is-sel'));
    assert.equal(act.hidden, false);
    assert.match(act.textContent, /Santa Hat/);
    assert.equal(actUse.textContent, 'Take off');
    assert.equal(actDestroy.hidden, true);
    actUse.click();
    assert.deepEqual({ ...t.net.last(), req: '-' }, { t: 'econ_unwear', req: '-', wearSlot: 'hat' });
    assert.equal(t.net.of('econ_unwear').length, 1);
    // selecting a Bag slot clears the worn selection, and the other way round
    t.slot('top').click();
    assert.ok(t.slot('top').classList.contains('is-sel'));
    t.inv._.select(0);
    assert.equal(t.slot('top').classList.contains('is-sel'), false);
    assert.equal(actUse.textContent, 'Wear');
    t.slot('shoes').click();
    assert.equal(t.inv._.slotEls[0].classList.contains('is-sel'), false);
    assert.equal(actUse.textContent, 'Take off');
    // an empty wear slot: nothing selected, no bar
    t.slot('bottom').click();
    assert.equal(act.hidden, true);
    // right-click on a worn slot takes off at once
    fire(t.slot('shoes'), 'contextmenu', {});
    assert.deepEqual({ ...t.net.last(), req: '-' }, { t: 'econ_unwear', req: '-', wearSlot: 'shoes' });
    // offline: said, nothing sent
    t.slot('top').click();
    t.net.state = 'offline';
    const n = t.net.sent.length;
    actUse.click();
    assert.equal(t.net.sent.length, n);
  } finally { t.dispose(); }
});

test('wear by dropping a Bag piece on its wear slot; a wrong slot says so', () => {
  const t = setup();
  try {
    t.econ.openInventory();
    const gloves = t.econ.state.items.find((i) => i.id === 11);
    assert.ok(t.inv.drop(gloves, { type: 'wear', wearSlot: 'hands' }));
    assert.deepEqual({ ...t.net.last(), req: '-' }, { t: 'econ_use', req: '-', itemId: 11 });
    const n = t.net.sent.length;
    assert.equal(t.inv.drop(gloves, { type: 'wear', wearSlot: 'hat' }), null);
    assert.equal(t.net.sent.length, n);
    assert.equal(t.toasts.at(-1), 'That does not go there.');
  } finally { t.dispose(); }
});

test('the stall: the button opens it, a buy is one econ_wd_buy, the answer is told once; the hook works without the Bag', () => {
  const t = setup({ state: { items: ITEMS, silver: 2000, atJoe: true } });
  try {
    assert.equal(t.api.wardrobe.sale.open, true);
    t.econ.openInventory();
    t.stallBtn().click();
    assert.ok(t.shopEl(), 'the stall window is open');
    assert.equal(t.api.wardrobe.shopOpen, true);
    const row = t.shopEl().querySelector('[data-wd-kind="wear.hat.reindeer-antlers"]');
    row.querySelector('.wd-buy').click();
    const confirm = t.hud.querySelector('[data-win="wd-buy"]');
    assert.ok(confirm);
    confirm.querySelector('.econ-ok').click();
    const sent = t.net.last();
    assert.deepEqual({ ...sent, req: '-' }, { t: 'econ_wd_buy', req: '-', kind: 'wear.hat.reindeer-antlers' });
    const before = t.toasts.length;
    t.net.recv({ t: 'econ_result', req: sent.req, ok: true, kind: 'wear.hat.reindeer-antlers', price: 550 });
    assert.deepEqual(t.toasts.slice(before), ['Bought Reindeer Antlers for 550 Wolf Bucks. It is in your Bag.']);
    // a refusal: the stall's own sentence, once
    row.querySelector('.wd-buy').click();
    t.hud.querySelector('[data-win="wd-buy"] .econ-ok').click();
    const again = t.net.last();
    const b2 = t.toasts.length;
    t.net.recv({ t: 'econ_result', req: again.req, ok: false, code: 'season_closed' });
    assert.deepEqual(t.toasts.slice(b2), [WARDROBE_ERROR_TEXT.season_closed]);
    t.api.wardrobe.closeSeasonShop();
    assert.equal(t.shopEl(), null);
    t.econ.closeInventory();
    assert.equal(t.api.wardrobe.openSeasonShop(), true, 'a stall in the world opens it with the Bag closed');
    assert.ok(t.shopEl());
  } finally { t.dispose(); }
});

test('the stall away from its place: Show me sets the pin on the bookstore counter; a holder change clears it', () => {
  const t = setup({ state: { items: ITEMS, silver: 2000, atJoe: false } });
  try {
    t.api.wardrobe.openSeasonShop();
    const show = t.shopEl().querySelector('.wd-show');
    assert.ok(show);
    show.click();
    assert.equal(t.pins.length, 1);
    assert.equal(t.pins[0].id, 'quest:' + STALL_PIN);
    assert.equal(t.shopEl(), null, 'the window closes so the way shows');
    t.net.auth = { account: { pid: 'pid_other', name: 'Heron' } };
    t.year.set({ holderKind: 'account' }, 'rebind');
    t.net.emit('auth', {});
    t.net.recv(econState({ rev: 9, items: [] }));
    assert.equal(t.api.guide.getPin() === null || t.api.guide.getPin().id !== 'quest:' + STALL_PIN, true);
  } finally { t.dispose(); }
});

test('sale stopped or over: no stall button, the hook opens the closed window without Buy; no wardrobe on the server: no stall at all', () => {
  const closed = setup({ wardrobe: { ...WD, sale: false } });
  try {
    closed.econ.openInventory();
    assert.equal(closed.stallBtn().hidden, true);
    assert.equal(closed.api.wardrobe.openSeasonShop(), true);
    assert.match(closed.shopEl().textContent, /The stall is closed/);
    assert.equal(closed.shopEl().querySelector('.wd-buy'), null);
    // the sale comes back (econ_cfg): the button shows again
    closed.net.recv({ ...CFG, wardrobe: WD });
    assert.equal(closed.stallBtn().hidden, false);
  } finally { closed.dispose(); }
  const none = setup({ wardrobe: null });
  try {
    none.econ.openInventory();
    assert.ok(none.panelEl(), 'the wear slots are there all the same');
    assert.equal(none.stallBtn().hidden, true);
    assert.equal(none.api.wardrobe.openSeasonShop(), false);
    assert.equal(none.shopEl(), null);
    assert.deepEqual(none.wears.at(-1).acc, []);
  } finally { none.dispose(); }
});

test('texts: the stall\'s refusal codes while installed, the economy\'s own fallback after dispose; boughtText', () => {
  const t = setup();
  assert.equal(errorText('season_off'), WARDROBE_ERROR_TEXT.season_off);
  assert.equal(errorText('not_for_sale'), WARDROBE_ERROR_TEXT.not_for_sale);
  assert.equal(errorText('not_at_place', { place: 'the Joe bookstore counter' }), 'Walk to the Joe bookstore counter first.');
  assert.equal(boughtText({ kind: 'wear.hat.santa-hat', price: 500 }), 'Bought Santa Hat for 500 Wolf Bucks. It is in your Bag.');
  assert.equal(boughtText({ action: { kind: 'wear.shoes.elf-shoes' } }), 'Bought Elf Shoes. It is in your Bag.');
  t.dispose();
  assert.notEqual(errorText('season_off'), WARDROBE_ERROR_TEXT.season_off);
});

test('dispose: the Bag is as before, the avatar is bare, the drawing functions are unregistered, api.wardrobe is gone', () => {
  const t = setup();
  t.econ.openInventory();
  t.wd.dispose();
  assert.equal(t.inv.wearHost.children.length, 0);
  assert.equal(t.inv.el.classList.contains('wd-on'), false);
  assert.equal(t.wears.at(-1), null);
  assert.equal(t.dresser.at(-1), null);
  assert.equal(t.api.wardrobe, null);
  t.wd.dispose(); // twice is harmless
  t.econ.dispose();
});
