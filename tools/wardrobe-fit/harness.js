// Browser side of `node tools/econ-fit.mjs --wardrobe`: the economy's fit harness (tools/econ-fit/harness.js) with the
// wardrobe installed in every state it boots, so each of its own passes (the Bag panels, the windows pass, the grid)
// measures the Bag with the wear slots at its top; plus one pass of its own, window.econFit.wardrobe, run in every grid
// shell: the Bag with every slot worn and with none, a worn slot selected, and the season's stall window in each of its
// states (at the stall, away from it, too poor, closed) with its Buy dialog.
// The wardrobe is the real src/wardrobe/install.js over the real economy client; what it draws in 3D is not here (no
// WebGL in this sweep): the picture is a canvas painted flat, at the size the real one has.
import { ext } from '../econ-fit/harness.js';
import { installWardrobe } from '../../src/wardrobe/install.js';
import { item } from '../../src/econ/testkit.mjs';
import { MAX_SILVER } from '../../shared/econ.js';
import { SEASON_SHOP, SEASON_WEAR } from '../../shared/econ-season.js';

const { kit } = ext;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r1 = (x) => Math.round(x * 10) / 10;
const bx = (b) => `${r1(b.left)},${r1(b.top)} ${r1(b.width)}x${r1(b.height)}`;
const meet = (a, b) => { const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top); return w > 0.5 && h > 0.5 ? { w, h } : null; };

// the sale as the server sends it: on, with the longest "time left" line (days and two-digit hours); or closed
const DAY = 86_400_000;
const SALE_NOW = SEASON_SHOP.endsAt - 9 * DAY - 23 * 3_600_000 - 30 * 60_000;
const mode = { sale: true, install: true };
let wd = null;
ext.afterBoot = (cur) => {
  try { wd?.dispose(); } catch {}
  wd = null;
  if (!mode.install) return;
  const engine = { net: cur.net, world: { places: [{ name: SEASON_SHOP.places[0].pin, x: 3, z: -177 }, { name: SEASON_SHOP.places[0].place, x: 0, z: -170 }], buildings: [] }, avatar: { setWear() {} } };
  wd = installWardrobe(engine, cur.api, cur.ui, {
    doc: document, win: window,
    setAccessoryDresser: () => {}, mountAccessories: () => {}, setAccessoryLod: () => {},
    renderAvatarStill: (eng, canvas) => { const g = canvas.getContext('2d'); g.fillStyle = '#31425c'; g.fillRect(0, 0, canvas.width, canvas.height); return Promise.resolve(true); },
  });
  if (!wd) throw new Error('wardrobe-fit: the wardrobe did not install');
  cur.wardrobe = wd;
};
const setSale = (on) => { mode.sale = on; ext.cfg = { wardrobe: { sale: on, endsAt: SEASON_SHOP.endsAt, now: on ? SALE_NOW : SEASON_SHOP.endsAt + DAY } }; };
/** The economy alone, as a build without the wardrobe has it (the Bag's own fit in this shell). */
const setInstall = (on) => { mode.install = on; if (on) setSale(mode.sale); else ext.cfg = null; };
setSale(true);

// ---- the content: the longest names in each slot, the season's pieces in the Bag beside books
const WORN = [
  item(31, 'wear.hat.reindeer-antlers', null, { place: 'worn', wearSlot: 'hat' }),
  item(32, 'wear.top.ugly-sweater', null, { place: 'worn', wearSlot: 'top' }), // "Ugly Christmas Sweater"
  item(33, 'wear.hands.red-wool-gloves', null, { place: 'worn', wearSlot: 'hands' }),
  item(34, 'wear.bottom.truckee-joggers', null, { place: 'worn', wearSlot: 'bottom' }), // "Truckee River Joggers"
  item(35, 'wear.shoes.sagebrush', null, { place: 'worn', wearSlot: 'shoes' }),
];
const BAG = [
  item(1, 'book.ed-studies', 0, { qty: 50 }), item(2, 'wear.top.carson-night', 1), item(3, 'wear.top.nordic-sweater', 2),
  item(4, 'wear.hat.santa-hat', 3), item(5, 'wear.shoes.elf-shoes', 4), item(6, 'wear.hat.snowflake-beanie', 5),
  item(7, 'chest.book', 6, { bound: true }),
];
const SLOTS = ['hat', 'top', 'hands', 'bottom', 'shoes'];
const CHEAPEST = Math.min(...SEASON_WEAR.map((p) => p.seasonPrice));

/** A window on screen, clear of what an open window must leave uncovered (the economy harness's list for the Bag). */
function windowChecks(w, name, tag, { isMobile, clear }, out) {
  const { hud } = kit.current;
  const b = kit.box(w);
  if (!b) { out.push({ kind: 'not-shown', sel: tag + name, px: 0, box: '' }); return; }
  const r = w.getBoundingClientRect();
  const vw = innerWidth, vh = innerHeight;
  if (r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5 || r.bottom > vh + 0.5) out.push({ kind: 'off-screen', sel: tag + name, px: r1(Math.max(-r.left, -r.top, r.right - vw, r.bottom - vh)), box: bx(r) });
  const sel = [clear ? kit.WIN_CLEAR : '', isMobile ? '.touch-btn, .joy-base' : ''].filter(Boolean).join(', ');
  if (!sel) return;
  for (const n of hud.querySelectorAll(sel)) {
    if (w.contains(n)) continue;
    const ob = kit.box(n); if (!ob) continue;
    const m = meet(b, ob);
    if (m) out.push({ kind: 'covers', sel: `${tag}${name} over ${kit.desc(n)}`, px: r1(Math.min(m.w, m.h)), box: `${bx(b)} / ${bx(ob)}` });
  }
}
const fits = (roots, tag, out) => { for (const f of kit.measure(roots)) out.push({ ...f, sel: tag + f.sel, box: '' }); };
/** n is drawn whole inside its clipping ancestors (a slot under the fold of a scrolling Bag is cut; one in view is not). */
function whole(n, what, tag, out, { min = 0 } = {}) {
  const b = kit.box(n);
  if (!b) { out.push({ kind: 'not-shown', sel: tag + what, px: 0, box: '' }); return; }
  const r = n.getBoundingClientRect();
  if (b.width < r.width - 0.5 || b.height < r.height - 0.5) out.push({ kind: 'cut', sel: tag + what, px: r1(Math.max(r.width - b.width, r.height - b.height)), box: bx(r) });
  if (min && (r.width < min - 0.5 || r.height < min - 0.5)) out.push({ kind: 'small', sel: `${tag}${what} under ${min}px`, px: r1(Math.min(r.width, r.height)), box: bx(r) });
}

async function up(o, st, { loading = false } = {}) {
  await kit.boot(o, st);
  const cur = kit.current;
  if (loading) kit.NEIGHBOURS.loading.mount(cur);
  if (cur.layer) cur.api.mmo = { windows: kit.mmoStack(cur) };
  kit.snowCluster({ hud: cur.hud, isMobile: o.isMobile ?? o.compact, mmo: !!cur.layer });
  kit.layoutCalm(cur);
  return cur;
}

Object.assign(window.econFit, {
  /**
   * The wardrobe in one grid shell. Fails: anything in the Bag or the stall window cut off, overflowing, squeezed or
   * off the screen (the economy harness's measure); the Bag over the round map, the place name, the Menu button, a tool
   * button, the snowball cluster, the economy's column or (touch) the joystick and the touch buttons; the stall window
   * over the joystick or a touch button; its Buy dialog off the screen; a wear slot cut, or under a finger's size on a touch device; the
   * first row of the Bag's grid or its action row out of sight under the wear slots. Returns { ran, out, boxes, notes, narrow }.
   */
  async wardrobe(o) {
    const isMobile = o.isMobile ?? o.compact;
    const out = [], boxes = [], notes = [];
    let ran = 0;
    const landscapePhone = matchMedia('(max-height: 520px) and (orientation: landscape)').matches;
    // the panel is one row of slots without the picture on a phone on its side and on a short upright one
    // (src/wardrobe/wardrobe.css), where the Bag's sheet is too short for the picture
    const oneRow = !!o.compact && matchMedia('(max-height: 520px) and (orientation: landscape), (max-height: 780px) and (orientation: portrait)').matches;
    // The Bag alone first: where it does not fit, the wear slots and the stall have no room either. Narrow: its own
    // grid is cut off, or on a screen on its side the room between the joystick and the touch buttons is under the
    // 245 px the economy's stylesheet is built down to (a screen under 667 px wide, or under 761 px with a notch at
    // both ends). Short: see below. Such a shell is counted and not measured.
    {
      setInstall(false);
      const cur = await up(o, { place: 'away', dock: 'open', atJoe: false, items: BAG });
      cur.econ.toggleInventory(); kit.layoutCalm(cur);
      await kit.tick(2); await sleep(20);
      const alone = kit.measure([cur.econ._.inv.el]);
      // (on its side the Bag stands between the joystick and the touch buttons; the economy's stylesheet is built down
      // to the 245 px that a 667 px screen leaves there: "the 245 px between the zones of a 667 x 375 phone hold 5")
      const bagW = cur.econ._.inv.el.getBoundingClientRect().width;
      if (!alone.length && landscapePhone && bagW < 244.5) alone.push({ kind: 'width', sel: `the Bag is ${r1(bagW)}px wide between the touch controls, under the 245px it is built down to` });
      // ... and where its sheet is too short to show one of its own slots whole, scrolled to (an upright screen under
      // about 450 px tall leaves the sheet above the touch controls no body at all)
      const f = cur.econ._.inv.el.querySelector('.econ-grid .econ-slot');
      let short = null;
      if (f && !alone.length) {
        f.scrollIntoView({ block: 'nearest' }); await sleep(0);
        const fb = kit.box(f), fr = f.getBoundingClientRect();
        if (!fb || fb.height < fr.height - 0.5) short = `its body shows ${r1(fb?.height || 0)}px of a ${r1(fr.height)}px slot`;
      }
      setInstall(true);
      if (alone.length) return { ran: 0, out: [], notes: [], boxes: [`narrow: the Bag alone does not fit (${alone[0].kind} ${alone[0].sel})`], narrow: 'narrow' };
      if (short) return { ran: 0, out: [], notes: [], boxes: [`short: the Bag alone does not fit (${short})`], narrow: 'short' };
    }
    // a finger's sizes, as the economy's own stylesheet has them: 44 px slots and 40 px buttons, 36 px on a phone on its
    // side (src/econ/econ.css: its Bag slots go down to 36 px there)
    const tap = landscapePhone ? 36 : 44, btn = landscapePhone ? 36 : 40;

    // ---- the Bag: every slot worn (the stall's button on) and none worn (the sale over: no button)
    for (const c of [{ name: 'worn', items: [...BAG, ...WORN], sale: true, atJoe: true }, { name: 'bare', items: BAG, sale: false, atJoe: false },
      { name: 'worn loading', items: [...BAG, ...WORN], sale: true, atJoe: false, loading: true }]) {
      ran++;
      setSale(c.sale);
      const cur = await up(o, { place: 'away', dock: 'open', atJoe: c.atJoe, items: c.items }, c);
      cur.econ.toggleInventory();
      kit.layoutCalm(cur);
      await kit.tick(2); await sleep(20);
      const inv = cur.econ._.inv, bag = inv.el;
      const tag = `bag ${c.name} `;
      const panel = bag.querySelector('.wd-panel');
      if (!panel || !bag.classList.contains('wd-on')) { out.push({ kind: 'not-shown', sel: tag + 'the wear panel', px: 0, box: '' }); continue; }
      // at the Joe the Bag's body is long (the counter and the store stand over the grid) and a keyboard's focus may
      // have scrolled it to the grid: the panel is measured at the top of the body, where it stands
      const body = bag.querySelector('.econ-inv-body');
      let focusScrolled = false; // (then the first slot was in sight as the Bag opened: it is what the focus scrolled to)
      if (c.atJoe) { body.scrollTop = 0; await sleep(0); }
      else if (body.scrollTop > 0.5) {
        // A keyboard's focus is on the Bag's first slot as the Bag opens (src/econ/inventory.js), and the browser scrolls
        // it into sight: in a small window that may move the wear slots partly out. Noted, not a failure, where the
        // focused slot is whole in sight; the panel is then measured at the top of the body. On a touch device nothing
        // is focused, so a scrolled Bag is a failure.
        const f = bag.querySelector('.econ-grid .econ-slot'), fb = f && kit.box(f), fr = f?.getBoundingClientRect();
        if (isMobile || !fb || fb.height < fr.height - 0.5) out.push({ kind: 'state', sel: tag + 'the Bag opened scrolled past the wear slots', px: r1(body.scrollTop), box: '' });
        else { notes.push(`${tag}a keyboard's focus scrolled the Bag ${r1(body.scrollTop)}px as it opened`); focusScrolled = true; }
        body.scrollTop = 0; await sleep(0);
      }
      fits([bag], tag, out);
      windowChecks(bag, 'the Bag', tag, { isMobile, clear: true }, out);
      for (const id of SLOTS) {
        const s = panel.querySelector(`[data-econ-wear="${id}"]`);
        if (!s) { out.push({ kind: 'not-shown', sel: `${tag}slot ${id}`, px: 0, box: '' }); continue; }
        whole(s, `slot ${id}`, tag, out, { min: isMobile ? tap : 0 });
        const want = c.name === 'bare' ? 'is-empty' : 'is-worn';
        if (!s.classList.contains(want)) out.push({ kind: 'state', sel: `${tag}slot ${id} is not ${want}`, px: 0, box: '' });
      }
      const pic = panel.querySelector('.wd-pic');
      const picShown = !!pic && !!kit.box(pic);
      // the one-row panel has no picture; every other screen has it
      if (picShown === oneRow) out.push({ kind: 'state', sel: `${tag}the picture is ${picShown ? 'shown in the one-row panel' : 'missing'}`, px: 0, box: '' });
      if (picShown) whole(pic, 'the picture', tag, out);
      const stall = panel.querySelector('.wd-stall-btn');
      const stallShown = !!stall && !!kit.box(stall);
      if (stallShown !== c.sale) out.push({ kind: 'state', sel: `${tag}the stall button is ${stallShown ? 'shown after the sale' : 'missing'}`, px: 0, box: '' });
      if (stallShown) whole(stall, 'the stall button', tag, out, { min: isMobile ? btn : 0 });
      // the grid's first row is in sight with the panel above it
      const first = bag.querySelector('.econ-grid .econ-slot');
      if (first && !c.atJoe && !focusScrolled) {
        // away from the Joe the grid's first row is in sight under the panel as the Bag opens: at least 40% of it, so
        // there is a grid to see and to scroll (the shortest sheet, a 667 px screen with a notch and a home bar, has
        // 136 px for its body)
        const fb = kit.box(first), fr = first.getBoundingClientRect();
        // One case is noted and is not a failure: a phone on its side whose Bag is too narrow for the stall's button to
        // stand in the slots' row (under 262 px inside: the 245 px Bag of a 667 px screen holds five 36 px slots and
        // 10 px more), so while the sale is on the button has a row of its own and the grid starts one swipe down.
        const row = panel.querySelector('[data-econ-wear]').getBoundingClientRect();
        const wrapped = stallShown && stall.getBoundingClientRect().top >= row.bottom - 0.5;
        if (!fb || fb.height < fr.height * 0.4) {
          if (landscapePhone && wrapped) notes.push(`${tag}the stall button has its own row: the grid's first row is ${r1(fb?.height || 0)}px in sight as the Bag opens`);
          else out.push({ kind: 'cut', sel: tag + 'the first Bag slot as the Bag opens (under 40% in sight)', px: r1(fr.height - (fb?.height || 0)), box: bx(fr) });
        }
      }
      // and scrolled to, it is whole
      if (first) { first.scrollIntoView({ block: 'nearest' }); await sleep(0); whole(first, 'the first Bag slot scrolled to', tag, out); body.scrollTop = 0; await sleep(0); }
      boxes.push(`${tag}bag ${bx(bag.getBoundingClientRect())} panel ${bx(panel.getBoundingClientRect())} slot ${bx(panel.querySelector('[data-econ-wear]').getBoundingClientRect())}`);
      if (c.name !== 'worn') continue;
      // a worn slot selected: the action row (the piece's name and Take off) under the grid
      cur.wardrobe._.panel.select('top');
      await kit.tick(1); await sleep(20);
      const act = bag.querySelector('.econ-act');
      const stag = tag + 'top selected ';
      if (!act || !kit.box(act)) out.push({ kind: 'not-shown', sel: stag + 'the action row', px: 0, box: '' });
      else {
        fits([bag], stag, out);
        windowChecks(bag, 'the Bag', stag, { isMobile, clear: true }, out);
        for (const b of act.querySelectorAll('button')) if (kit.box(b)) whole(b, `action "${b.textContent.trim()}"`, stag, out);
        if (![...act.querySelectorAll('button')].some((b) => /take off/i.test(b.textContent) && kit.box(b))) out.push({ kind: 'not-shown', sel: stag + 'Take off', px: 0, box: '' });
      }
    }

    // ---- the stall window
    const stalls = [
      { name: 'at stall', sale: true, atJoe: true, silver: MAX_SILVER, buy: true },
      { name: 'away', sale: true, atJoe: false, silver: MAX_SILVER },
      { name: 'poor', sale: true, atJoe: true, silver: CHEAPEST - 1 },
      { name: 'closed', sale: false, atJoe: true, silver: MAX_SILVER },
    ];
    for (const c of stalls) {
      ran++;
      setSale(c.sale);
      const cur = await up(o, { place: 'away', dock: 'open', atJoe: c.atJoe, silver: c.silver, items: [...BAG, ...WORN] });
      const tag = `stall ${c.name} `;
      if (!cur.wardrobe.openSeasonShop()) { out.push({ kind: 'not-shown', sel: tag + 'the window did not open', px: 0, box: '' }); continue; }
      kit.layoutCalm(cur);
      await kit.tick(2); await sleep(20);
      const shop = cur.hud.querySelector('[data-win="wd-shop"]');
      if (!shop) { out.push({ kind: 'not-shown', sel: tag + 'the window', px: 0, box: '' }); continue; }
      fits([shop], tag, out);
      windowChecks(shop, 'the stall', tag, { isMobile, clear: false }, out);
      const rows = [...shop.querySelectorAll('.wd-row')];
      if (rows.length !== SEASON_WEAR.length) out.push({ kind: 'state', sel: `${tag}${rows.length} rows`, px: 0, box: '' });
      const buys = [...shop.querySelectorAll('.wd-buy')];
      if (c.name === 'closed' ? buys.length : buys.length !== SEASON_WEAR.length) out.push({ kind: 'state', sel: `${tag}${buys.length} Buy buttons`, px: 0, box: '' });
      if (c.name === 'away' && !kit.box(shop.querySelector('.wd-show'))) out.push({ kind: 'not-shown', sel: tag + 'Show me', px: 0, box: '' });
      // the list scrolls where the window is short: its first row is in sight, and a touch Buy button is a tap wide
      if (rows[0] && c.name !== 'away') whole(rows[0], 'the first row', tag, out); // (away, the way there stands first)
      if (buys[0] && isMobile && c.name !== 'away') whole(buys[0], 'Buy', tag, out, { min: btn });
      if (c.name === 'away') { const sm = shop.querySelector('.wd-show'); if (sm) whole(sm, 'Show me', tag, out, { min: isMobile ? btn : 0 }); }
      const x = shop.querySelector('.mmo-win-head button');
      if (x) whole(x, 'the close button', tag, out); // (its size is the window shell's)
      boxes.push(`${tag}stall ${bx(shop.getBoundingClientRect())}`);
      if (!c.buy) continue;
      // the Buy dialog of the piece with the longest name
      const row = rows.find((r) => r.getAttribute('data-wd-kind') === 'wear.top.ugly-sweater');
      row?.querySelector('.wd-buy')?.click();
      await kit.tick(1); await sleep(20);
      const dlg = cur.hud.querySelector('[data-win="wd-buy"]');
      const dtag = tag + 'buy dialog ';
      if (!dlg || !kit.box(dlg)) { out.push({ kind: 'not-shown', sel: dtag + 'the dialog', px: 0, box: '' }); continue; }
      fits([dlg], dtag, out);
      // the dialog is the economy's confirm frame (its place on every screen is src/econ/econ.css's): on screen, whole
      if (!dlg.classList.contains('econ-confirm')) out.push({ kind: 'state', sel: dtag + 'not the economy\'s confirm frame', px: 0, box: '' });
      { const r = dlg.getBoundingClientRect(); if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) out.push({ kind: 'off-screen', sel: dtag + 'the dialog', px: r1(Math.max(-r.left, -r.top, r.right - innerWidth, r.bottom - innerHeight)), box: bx(r) }); }
      for (const b of dlg.querySelectorAll('button')) if (kit.box(b)) whole(b, `"${b.textContent.trim()}"`, dtag, out, { min: isMobile ? btn : 0 });
    }
    setSale(true);
    return { ran, out, boxes, notes };
  },
});
