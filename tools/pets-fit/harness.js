// Browser side of `node tools/econ-fit.mjs --pets`: the economy's fit harness (tools/econ-fit/harness.js) with
// src/pets installed, verifying:
//   - Bag header `Pets` button (0 px added vertical height to Bag body) and pet name + level on Bag tiles
//   - HUD small pet badge (level + XP bar): visible when active, zero overlap with HUD neighbours, auto-hides when windows open
//   - Companion Pets window (Companion tab + Rename form + Pet Stall tab at/away) on desktop and phone viewports
import { ext } from '../econ-fit/harness.js';
import { installPets } from '../../src/pets/install.js';
import { item } from '../../src/econ/testkit.mjs';
import { PET_STALL_ITEMS, PET_XP_TABLE } from '../../shared/pets.js';

const { kit } = ext;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r1 = (x) => Math.round(x * 10) / 10;
const bx = (b) => `${r1(b.left)},${r1(b.top)} ${r1(b.width)}x${r1(b.height)}`;
const meet = (a, b) => {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 0.5 && h > 0.5 ? { w, h } : null;
};

let petApi = null;
const mode = { install: true, atStall: true, active: true };

function petStateFrame() {
  const lv = 4;
  const active = mode.active ? {
    kind: 'pet.wolf-pup',
    species: 'wolf-pup',
    name: 'Luna',
    xp: PET_XP_TABLE[lv] + 70,
    level: lv,
    curLevelXp: PET_XP_TABLE[lv],
    nextLevelXp: PET_XP_TABLE[lv + 1],
    wbBonus: 1,
    xpBonusPct: 4,
  } : null;
  return {
    t: 'pet_state',
    ok: true,
    active,
    owned: {
      'pet.wolf-pup': { name: 'Luna', xp: PET_XP_TABLE[lv] + 70, level: lv },
      'pet.jackrabbit': { name: '', xp: 80, level: 2 },
    },
    dailyXp: 125,
    dailyCap: 300,
    atStall: mode.atStall,
  };
}

ext.afterBoot = (cur) => {
  try { petApi?.dispose?.(); } catch {}
  petApi = null;
  if (!mode.install) return;
  const engine = {
    net: cur.net,
    world: {
      places: [
        { name: 'The Quad', x: 140, z: 524 },
        { name: 'Bookstore counter', x: 3.46, z: -176.98 },
        { name: 'Joe Crowley Student Union', x: 0, z: -170 },
      ],
      buildings: [],
    },
    player: { x: 140, y: 0, z: 524, heading: 0, speed: 0, grounded: true, mode: 'walk' },
    events: new EventTarget(),
    step() {},
  };
  const noopRenderer = () => ({
    sync() {}, triggerFx() {}, update() {}, getTags: () => [], getState: () => ({ drawn: 0, local: null }), dispose() {},
  });
  petApi = installPets(engine, cur.api, cur.ui, {
    doc: document,
    win: window,
    createRenderer: noopRenderer,
  });
  if (!petApi) throw new Error('pets-fit: pets did not install');
  cur.pets = petApi;
  // Push server pet_cfg + pet_state so header button, Bag pet tiles, HUD badge and panel are live.
  cur.net.recv({ t: 'pet_cfg', on: true, v: 1 });
  cur.net.recv(petStateFrame());
};

const BAG_WITH_PETS = [
  item(101, 'pet.wolf-pup', 0, { bound: true }),
  item(102, 'pet.jackrabbit', 1, { bound: true }),
  item(103, 'pet.tahoe-trout', 2, { bound: false }),
  item(104, 'book.ed-studies', 3, { qty: 12 }),
  item(105, 'chest.book', 4, { bound: true }),
];

function windowChecks(w, name, tag, { isMobile, clear }, out) {
  const { hud } = kit.current;
  const b = kit.box(w);
  if (!b) { out.push({ kind: 'not-shown', sel: tag + name, px: 0, box: '' }); return; }
  const r = w.getBoundingClientRect();
  const vw = innerWidth, vh = innerHeight;
  if (r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5 || r.bottom > vh + 0.5) {
    out.push({ kind: 'off-screen', sel: tag + name, px: r1(Math.max(-r.left, -r.top, r.right - vw, r.bottom - vh)), box: bx(r) });
  }
  const sel = [clear ? kit.WIN_CLEAR : '', isMobile ? '.touch-btn, .joy-base' : ''].filter(Boolean).join(', ');
  if (!sel) return;
  for (const n of hud.querySelectorAll(sel)) {
    if (w.contains(n)) continue;
    const ob = kit.box(n); if (!ob) continue;
    const m = meet(b, ob);
    if (m) out.push({ kind: 'covers', sel: `${tag}${name} over ${kit.desc(n)}`, px: r1(Math.min(m.w, m.h)), box: `${bx(b)} / ${bx(ob)}` });
  }
}

const fits = (roots, tag, out) => {
  for (const f of kit.measure(roots)) out.push({ ...f, sel: tag + f.sel, box: '' });
};

async function up(o, st) {
  await kit.boot(o, st);
  const cur = kit.current;
  if (cur.layer) cur.api.mmo = { windows: kit.mmoStack(cur), layers: cur.layer };
  kit.snowCluster({ hud: cur.hud, isMobile: o.isMobile ?? o.compact, mmo: !!cur.layer });
  kit.layoutCalm(cur);
  return cur;
}

Object.assign(window.econFit, {
  async pets(o) {
    const isMobile = o.isMobile ?? o.compact;
    const out = [], boxes = [];
    let ran = 0;

    // 1. HUD pet badge visible when active & no window open; clear of screen edges and HUD neighbours
    {
      ran++;
      mode.active = true;
      mode.atStall = true;
      const cur = await up(o, { place: 'away', dock: 'open', atJoe: false, silver: 1200, items: BAG_WITH_PETS });
      await kit.tick(2); await sleep(20);
      const badge = document.querySelector('[data-pet-hud]');
      const tag = 'hud-badge ';
      const bb = badge && kit.box(badge);
      if (!bb) {
        out.push({ kind: 'not-shown', sel: tag + 'badge', px: 0, box: '' });
      } else {
        const vw = innerWidth, vh = innerHeight;
        if (bb.left < -0.5 || bb.top < -0.5 || bb.right > vw + 0.5 || bb.bottom > vh + 0.5) {
          out.push({ kind: 'off-screen', sel: tag + 'badge', px: r1(Math.max(-bb.left, -bb.top, bb.right - vw, bb.bottom - vh)), box: bx(bb) });
        }
        const xpBar = badge.querySelector('[role="progressbar"]');
        const xpb = xpBar && kit.box(xpBar);
        if (!xpBar || !xpb || xpb.width < 36 || xpb.height < 3) {
          out.push({ kind: 'missing', sel: tag + 'visible xp progressbar', px: xpb ? r1(xpb.width) : 0, box: xpb ? bx(xpb) : bx(bb) });
        }
        const avoidSel = '.mmo-abar, .joy-base, .touch-btn, .econ-col, .hud-clock, .chat-panel, .hud-map-wrap, .minimap';
        for (const n of document.querySelectorAll(avoidSel)) {
          if (badge.contains(n) || n.contains(badge)) continue;
          const nb = kit.box(n); if (!nb) continue;
          const m = meet(bb, nb);
          if (m) out.push({ kind: 'overlap', sel: `${tag}badge over ${kit.desc(n)}`, px: r1(Math.min(m.w, m.h)), box: `${bx(bb)} / ${bx(nb)}` });
        }
        boxes.push(`${tag}${bx(bb)}`);
      }

      // 2. Bag with Pets header button and pet name + level on tiles (and HUD badge auto-hides behind Bag)
      ran++;
      cur.econ.toggleInventory();
      kit.layoutCalm(cur);
      await kit.tick(2); await sleep(20);
      const bag = cur.econ._.inv.el;
      const btag = 'bag-pets ';
      fits([bag], btag, out);
      windowChecks(bag, 'the Bag', btag, { isMobile, clear: true }, out);
      const pbtn = bag.querySelector('.pet-bag-btn');
      if (!pbtn || !kit.box(pbtn)) out.push({ kind: 'not-shown', sel: btag + 'Pets header button', px: 0, box: '' });
      const petSlot = bag.querySelector('.econ-slot.is-pet');
      if (!petSlot) {
        out.push({ kind: 'not-shown', sel: btag + 'pet slot', px: 0, box: '' });
      } else {
        if (!petSlot.querySelector('.pet-slot-lv')) out.push({ kind: 'missing', sel: btag + 'pet level badge on tile', px: 0, box: '' });
        if (!petSlot.querySelector('.pet-slot-name')) out.push({ kind: 'missing', sel: btag + 'pet name on tile', px: 0, box: '' });
      }
      if (badge && kit.box(badge)) {
        out.push({ kind: 'state', sel: btag + 'HUD badge stayed visible behind Bag', px: 0, box: bx(kit.box(badge)) });
      }
      cur.econ.toggleInventory();
      await kit.tick(1);
    }

    // 3. Companion Pets window: Companion tab and Pet Stall tab (at stall and away)
    for (const tabCase of [
      { name: 'companion', tab: 'companion', atStall: true },
      { name: 'stall-at', tab: 'stall', atStall: true },
      { name: 'stall-away', tab: 'stall', atStall: false },
    ]) {
      ran++;
      mode.active = true;
      mode.atStall = tabCase.atStall;
      const cur = await up(o, { place: 'away', dock: 'open', atJoe: tabCase.atStall, silver: 1200, items: BAG_WITH_PETS });
      cur.pets.open({ tab: tabCase.tab });
      kit.layoutCalm(cur);
      await kit.tick(2); await sleep(20);
      const win = document.querySelector('[data-win="pets"]');
      const tag = `pets-${tabCase.name} `;
      if (!win || !kit.box(win)) {
        out.push({ kind: 'not-shown', sel: tag + 'window', px: 0, box: '' });
        continue;
      }
      fits([win], tag, out);
      windowChecks(win, 'Companion Pets', tag, { isMobile, clear: false }, out);
      if (tabCase.tab === 'stall') {
        const rows = win.querySelectorAll('[data-pet-buy], .pet-stall-row');
        if (rows.length < PET_STALL_ITEMS.length) {
          out.push({ kind: 'state', sel: `${tag}stall rows ${rows.length} < ${PET_STALL_ITEMS.length}`, px: 0, box: '' });
        }
      }
      boxes.push(`${tag}${bx(win.getBoundingClientRect())}`);
    }

    return { ran, out, boxes };
  },
});
