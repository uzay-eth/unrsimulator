// Companion Pets window, HUD badge, and Bag pet tiles. No CSS import: node --test loads the modules with a fake DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fire, setupDom } from '../econ/testdom.mjs';
import { createLayers } from '../econ/layers.js';
import { iconFor, setPetIconProvider } from '../econ/inventory.js';
import { money } from '../econ/money.js';
import {
  PET_SHOP, PET_SPECIES, PET_STALL_ITEMS, petBonusText, petLevelOfXp,
} from '../../shared/pets.js';
import { createPetClient } from './client.js';
import { petIconSvg } from './icons.js';
import { createPetHudBadge } from './hud-badge.js';
import { PET_ADOPT_ID, PET_UNSEAL_ID, PET_WIN_ID, createPetPanel } from './panel.js';
import { installPets } from './install.js';

function fakeNet() {
  const ls = {};
  const net = {
    state: 'online',
    sent: [],
    sendExt(obj) {
      if (net.state !== 'online') return false;
      net.sent.push(JSON.parse(JSON.stringify(obj)));
      return true;
    },
    on(ev, fn) {
      (ls[ev] ||= new Set()).add(fn);
      return () => ls[ev].delete(fn);
    },
    deliver(m) {
      for (const fn of [...(ls.message || [])]) fn(m);
    },
  };
  return net;
}

function hudDom() {
  const dom = setupDom();
  const hud = dom.el('div');
  hud.className = 'ui-hud';
  dom.doc.body.append(hud);
  return { ...dom, hud };
}

const CFG = { t: 'pet_cfg', on: true, v: 1 };

function stateFrame({ name = 'Luna', display = 'Luna', xp = 200, level = 3, atStall = false, dailyXp = 40 } = {}) {
  return {
    t: 'pet_state', ok: true, atStall, dailyXp, dailyCap: 300,
    active: { kind: 'pet.wolf-pup', species: 'wolf-pup', name, display, xp, level },
    owned: { 'pet.wolf-pup': { name, xp, level } },
  };
}

const WOLF = { id: 4, kind: 'pet.wolf-pup', qty: 1, bound: 1, place: 'bag', slot: 0 };
const RAVEN = { id: 9, kind: 'pet.raven', qty: 1, bound: 0, place: 'bag', slot: 1 };

function scene({ frame = stateFrame(), items = [WOLF, RAVEN], silver = 5000 } = {}) {
  const dom = hudDom();
  const net = fakeNet();
  const client = createPetClient(net);
  const guided = [];
  const toasts = [];
  const layers = createLayers({ api: {}, doc: dom.doc, win: dom.win });
  const econ = { state: { silver, items, pages: 1 }, on() { return () => {}; } };
  const panel = createPetPanel({
    client,
    econClient: econ,
    layers,
    doc: dom.doc,
    toast: (t) => toasts.push(t),
    guideTo: (place) => { guided.push(place); return true; },
    autoFocus: () => false,
  });
  net.deliver(CFG);
  if (frame) net.deliver(frame);
  return { ...dom, net, client, panel, layers, guided, toasts, econ };
}

test('petIconSvg draws all 6 species and a paw for anything else', () => {
  assert.equal(PET_SPECIES.length, 6);
  const paw = petIconSvg('not-a-pet');
  assert.match(paw, /^<svg/);
  assert.match(petIconSvg({ category: 'pet' }), /^<svg/);
  assert.equal(petIconSvg({ category: 'pet' }), paw);
  const seen = new Set();
  for (const spec of PET_SPECIES) {
    const svg = petIconSvg(spec.species);
    assert.match(svg, /^<svg/, spec.species);
    assert.notEqual(svg, paw, spec.species);
    assert.equal(petIconSvg(spec.id), svg);
    assert.equal(petIconSvg({ category: 'pet', kind: spec.id, species: spec.species }), svg);
    seen.add(svg);
  }
  assert.equal(seen.size, 6);
});

test('Companion tab shows the hero, XP, daily counter, bonus, rename form, and Bag pets', () => {
  const s = scene();
  s.panel.open({ tab: 'companion' });
  const root = s.panel.el;
  const prog = petLevelOfXp(200);
  assert.equal(root.querySelector('.pet-hero-name').textContent, 'Luna');
  assert.equal(root.querySelector('.pet-lv').textContent, `Lv ${prog.level}`);
  assert.equal(root.querySelector('.pet-xp-label').textContent, `${prog.intoLevel} / ${prog.needForNext} XP`);
  assert.equal(root.querySelector('.pet-daily').textContent, '40 / 300 today');
  assert.equal(root.querySelector('.pet-bonus').textContent, petBonusText(prog.level));
  const bar = root.querySelector('.pet-hero [role="progressbar"]');
  assert.ok(bar);
  assert.equal(bar.getAttribute('aria-valuemin'), '0');
  assert.match(root.querySelector('.pet-ico-wrap').innerHTML, /^<svg/);

  const input = root.querySelector('[data-pet-rename-input]');
  const count = root.querySelector('[data-pet-count]');
  const preview = root.querySelector('[data-pet-name-preview]');
  const save = root.querySelector('[data-pet-rename-save]');
  const reset = root.querySelector('[data-pet-rename-reset]');
  assert.equal(input.value, 'Luna');
  assert.equal(input.placeholder, 'Wolf Pup');
  assert.equal(count.textContent, '4 / 16');
  assert.equal(preview.textContent, 'Looks good');
  assert.equal(save.textContent, 'Save');
  assert.equal(reset.textContent, 'Reset');
  assert.equal(save.disabled, false);

  input.value = 'A';
  fire(input, 'input');
  assert.equal(count.textContent, '1 / 16');
  assert.equal(preview.textContent, 'Use at least 2 characters');
  assert.equal(save.disabled, true);

  input.value = 'A'.repeat(16);
  fire(input, 'input');
  assert.equal(count.textContent, '16 / 16');
  assert.equal(preview.textContent, 'Looks good');
  assert.equal(save.disabled, false);

  input.value = 'A'.repeat(17);
  fire(input, 'input');
  assert.equal(count.textContent, '17 / 16');
  assert.equal(preview.textContent, 'At most 16 characters');
  assert.equal(save.disabled, true);

  input.value = 'Luna!';
  fire(input, 'input');
  assert.equal(preview.textContent, 'Those characters cannot be used');
  assert.equal(save.disabled, true);

  input.value = '';
  fire(input, 'input');
  assert.equal(count.textContent, '0 / 16');
  assert.equal(preview.textContent, 'Clears to the species name');
  assert.equal(save.disabled, false);

  reset.click();
  const cleared = s.net.sent.filter((m) => m.t === 'pet_rename');
  assert.equal(cleared.at(-1).kind, 'pet.wolf-pup');
  assert.equal(cleared.at(-1).name, '');
  s.net.deliver({ t: 'pet_result', req: cleared.at(-1).req, ok: true, act: 'rename' });

  const again = s.panel.el.querySelector('[data-pet-rename-input]');
  again.value = 'Pip';
  fire(again, 'input');
  s.panel.el.querySelector('[data-pet-rename-save]').click();
  const saved = s.net.sent.filter((m) => m.t === 'pet_rename');
  assert.equal(saved.at(-1).name, 'Pip');

  const rows = s.panel.el.querySelectorAll('[data-pet-row]');
  assert.equal(rows.length, 2);
  const wolf = s.panel.el.querySelector('[data-pet-row="4"]');
  assert.equal(wolf.querySelector('.pet-bag-name').textContent, 'Luna');
  assert.match(wolf.textContent, /Lv 3/);
  assert.match(wolf.textContent, /With you/);
  const raven = s.panel.el.querySelector('[data-pet-row="9"]');
  assert.equal(raven.querySelector('.pet-bag-name').textContent, 'Campus Raven');
  assert.match(raven.textContent, /Sealed/);
  assert.equal(raven.querySelector('[data-pet-use]').textContent, 'Unseal');
  s.panel.dispose();
});

test('an unset custom name prefills empty, and a level-up keeps the species name off the Rename field', () => {
  const s = scene({ frame: stateFrame({ name: '', display: 'Wolf Pup', xp: 0, level: 1, dailyXp: 0 }) });
  s.panel.open({ tab: 'companion' });
  const input = () => s.panel.el.querySelector('[data-pet-rename-input]');
  assert.equal(s.panel.el.querySelector('.pet-hero-name').textContent, 'Wolf Pup');
  assert.equal(input().value, '');
  assert.equal(input().placeholder, 'Wolf Pup');
  s.net.deliver({
    t: 'pet_levelup', kind: 'pet.wolf-pup', species: 'wolf-pup', name: 'Wolf Pup', level: 2, wbBonus: 1, xpBonusPct: 2,
  });
  assert.equal(s.client.state.active.name, '');
  assert.equal(input().value, '');
  assert.equal(s.panel.el.querySelector('.pet-hero-name').textContent, 'Wolf Pup');
  assert.match(s.panel.el.querySelector('.pet-lv').textContent, /^Lv 2$/);
  s.panel.dispose();
});

test('Pet Stall shows the away banner, four adoptable pets, and the Adopt confirm', () => {
  const s = scene({ frame: stateFrame({ atStall: false }), items: [WOLF] });
  s.panel.open({ tab: 'stall' });
  const away = s.panel.el.querySelector('[data-pet-away]');
  assert.ok(away);
  assert.match(away.textContent, /Quad Market/);
  const guides = [...s.panel.el.querySelectorAll('[data-pet-guide]')];
  assert.equal(guides.length, PET_SHOP.places.length);
  assert.equal(guides.every((b) => b.textContent.startsWith('Show the way')), true);
  guides[0].click();
  guides[1].click();
  assert.deepEqual(s.guided, ['The Quad', 'Bookstore counter']);

  const kinds = [...s.panel.el.querySelectorAll('[data-pet-kind]')].map((el) => el.getAttribute('data-pet-kind'));
  assert.deepEqual(kinds, PET_STALL_ITEMS.map((p) => p.id));
  assert.equal(PET_STALL_ITEMS.length, 4);
  const wolfBtn = s.panel.el.querySelector('[data-pet-adopt="pet.wolf-pup"]');
  assert.equal(wolfBtn.textContent, 'Owned');
  assert.equal(wolfBtn.disabled, true);
  wolfBtn.click();
  assert.equal(s.doc.querySelector(`[data-win="${PET_ADOPT_ID}"]`), null);

  s.net.deliver(stateFrame({ atStall: true }));
  assert.equal(s.panel.el.querySelector('[data-pet-away]'), null);
  const owned = s.panel.el.querySelector('[data-pet-adopt="pet.wolf-pup"]');
  assert.equal(owned.textContent, 'Owned');
  assert.equal(owned.disabled, true);
  const jack = PET_STALL_ITEMS.find((p) => p.id === 'pet.jackrabbit');
  const adopt = s.panel.el.querySelector('[data-pet-adopt="pet.jackrabbit"]');
  assert.equal(adopt.textContent, 'Adopt');
  assert.equal(adopt.disabled, false);
  adopt.click();
  const dlg = s.doc.querySelector(`[data-win="${PET_ADOPT_ID}"]`);
  assert.equal(dlg.getAttribute('role'), 'alertdialog');
  assert.ok(dlg.textContent.includes(jack.name));
  assert.ok(dlg.textContent.includes(money(jack.stallPrice)));
  dlg.querySelector('.econ-cancel').click();
  assert.equal(s.doc.querySelector(`[data-win="${PET_ADOPT_ID}"]`), null);
  assert.equal(s.net.sent.some((m) => m.t === 'pet_buy'), false);

  s.panel.el.querySelector('[data-pet-adopt="pet.jackrabbit"]').click();
  s.doc.querySelector(`[data-win="${PET_ADOPT_ID}"] .econ-ok`).click();
  const buy = s.net.sent.filter((m) => m.t === 'pet_buy');
  assert.equal(buy.length, 1);
  assert.equal(buy[0].kind, 'pet.jackrabbit');
  s.panel.dispose();
});

test('Unseal asks in an alertdialog and Esc closes it', () => {
  const s = scene();
  s.panel.open({ tab: 'companion' });
  s.panel.el.querySelector('[data-pet-use="9"]').click();
  const dlg = s.doc.querySelector(`[data-win="${PET_UNSEAL_ID}"]`);
  assert.equal(dlg.getAttribute('role'), 'alertdialog');
  assert.match(dlg.textContent, /Campus Raven/);
  assert.match(dlg.textContent, /bound to you/);
  assert.equal(s.layers.top(), PET_UNSEAL_ID);
  s.win.dispatch('keydown', { key: 'Escape' });
  assert.equal(s.doc.querySelector(`[data-win="${PET_UNSEAL_ID}"]`), null);
  assert.equal(s.panel.isOpen, true);
  assert.equal(s.layers.isOpen(PET_WIN_ID), true);
  assert.equal(s.net.sent.some((m) => m.t === 'pet_summon'), false);
  s.panel.dispose();
});

test('HUD pet badge hides until a pet is summoned, then shows icon, name, level, and XP', () => {
  const { doc, hud } = hudDom();
  const net = fakeNet();
  const client = createPetClient(net);
  let opened = 0;
  const badge = createPetHudBadge({ client, doc, onOpen: () => { opened += 1; } });
  assert.equal(badge.el.parentNode, hud);
  assert.equal(badge.el.hidden, true);

  net.deliver(CFG);
  net.deliver({ ...stateFrame(), active: null });
  assert.equal(badge.el.hidden, true, 'on, but nothing summoned');

  net.deliver(stateFrame({ name: 'Luna', display: 'Luna', xp: 200, level: 3 }));
  assert.equal(badge.el.hidden, false);
  assert.equal(badge.el.hasAttribute('hidden'), false);
  assert.match(badge.el.querySelector('.pet-hud-ico').innerHTML, /^<svg/);
  assert.equal(badge.el.querySelector('.pet-hud-name').textContent, 'Luna');
  assert.equal(badge.el.querySelector('.pet-hud-lv').textContent, 'Lv 3');
  const bar = badge.el.querySelector('[role="progressbar"]');
  assert.ok(bar);
  assert.equal(bar.getAttribute('aria-valuemin'), '0');
  badge.el.click();
  assert.equal(opened, 1);

  net.deliver(stateFrame({ name: '', display: 'Wolf Pup', xp: 0, level: 1 }));
  assert.equal(badge.el.querySelector('.pet-hud-name').textContent, 'Wolf Pup');
  net.deliver({ t: 'pet_cfg', on: false, v: 1 });
  assert.equal(badge.el.hidden, true);
  badge.dispose();
});

test('installPets wires the renderer, HUD, Bag tiles, and the Pets header button', () => {
  const dom = hudDom();
  const net = fakeNet();
  const syncs = [];
  let constructed = 0;
  const inv = { part: null, setPetPart(part) { this.part = part; }, render() {} };
  const api = { econ: { inventory: inv, client: { state: { silver: 0, items: [] }, on() { return () => {}; } } } };
  let pets = null;
  try {
    pets = installPets({ net, world: { places: [] }, step() {} }, api, { showToast() {} }, {
      doc: dom.doc,
      win: dom.win,
      createRenderer() {
        constructed += 1;
        return {
          sync(payload) { syncs.push(payload); },
          triggerFx() {}, update() {}, getTags: () => [], getState: () => ({}), dispose() {},
        };
      },
    });
    assert.equal(constructed, 1);
    assert.equal(pets.badge.el.parentNode, dom.hud);
    assert.equal(inv.part, pets.part);
    assert.equal(pets.part.headerBtn.hidden, true);
    assert.equal(pets.part.headerBtn.textContent, 'Pets');

    const info = { category: 'pet', kind: 'pet.wolf-pup', species: 'wolf-pup', name: 'Wolf Pup' };
    assert.equal(iconFor(info), petIconSvg(info));

    net.deliver(CFG);
    assert.equal(pets.part.headerBtn.hidden, false);
    assert.equal(pets.part.headerBtn.textContent, 'Pets');

    net.deliver(stateFrame({ name: '', display: 'Wolf Pup', xp: 0, level: 1, dailyXp: 0 }));
    assert.equal(syncs.at(-1).local.species, 'wolf-pup');
    assert.equal(syncs.at(-1).local.name, 'Wolf Pup');
    assert.equal(syncs.at(-1).local.level, 1);
    assert.equal(pets.part.headerBtn.textContent, 'Wolf Pup · Lv 1');
    assert.equal(pets.badge.el.hidden, false);
    assert.equal(pets.badge.el.querySelector('.pet-hud-name').textContent, 'Wolf Pup');

    net.deliver(stateFrame({ name: 'Luna', display: 'Luna', xp: 60, level: 2, dailyXp: 0 }));
    assert.equal(pets.part.headerBtn.textContent, 'Luna · Lv 2');
    net.deliver(stateFrame({ name: '', display: 'Wolf Pup', xp: 0, level: 1, dailyXp: 0 }));

    const slot = dom.el('div');
    pets.part.decorateSlot(slot, WOLF, info);
    assert.equal(slot.classList.contains('is-pet'), true);
    assert.equal(slot.classList.contains('is-pet-active'), true);
    assert.equal(slot.querySelector('.pet-slot-name').textContent, 'Wolf Pup');
    assert.equal(slot.querySelector('.pet-slot-lv').textContent, 'Lv 1');
    const tip = pets.part.tipLines(WOLF, info);
    assert.equal(tip.name, 'Wolf Pup');
    const act = pets.part.actState(WOLF, info);
    assert.equal(act.useLabel, 'Dismiss');
    assert.equal(act.destroyDisabled, true);

    const seal = dom.el('div');
    const ravenInfo = { category: 'pet', kind: 'pet.raven', species: 'raven', name: 'Campus Raven' };
    pets.part.decorateSlot(seal, RAVEN, ravenInfo);
    assert.equal(seal.classList.contains('is-pet-active'), false);
    assert.equal(seal.querySelector('.pet-slot-lv').textContent, 'SEAL');
    assert.equal(seal.querySelector('.pet-slot-name').textContent, 'Campus Raven');
    assert.equal(pets.part.tipLines(RAVEN, ravenInfo).name, 'Campus Raven');
    assert.equal(pets.part.actState(RAVEN, ravenInfo).useLabel, 'Unseal');

    pets.badge.el.click();
    assert.equal(pets.panel.isOpen, true);
    assert.equal(pets.panel.el.querySelector('[data-pet-rename-input]').value, '');
    assert.equal(pets.panel.el.querySelector('.pet-hero-name').textContent, 'Wolf Pup');

    net.deliver({ t: 'pet_cfg', on: false, v: 1 });
    assert.equal(pets.part.headerBtn.hidden, true);
    assert.equal(pets.badge.el.hidden, true);
  } finally {
    pets?.dispose();
    setPetIconProvider(null);
  }
});
