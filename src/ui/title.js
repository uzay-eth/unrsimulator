// Title screen with the character customiser. The engine draws the avatar preview in the canvas behind it.
// Creator v2 (Can 2026-12-07): Student/Adventurer class split, Hat (Cap/Beanie), and Broom scarf removed.
// Women/Men person picker lives in src/onboard/create.js; here we provide Skin, Hair, Top, Bottom, Shoes,
// the exclusive UNR-verified Nevada Navy & Silver outfit row, and Banner trim (when hunt is active).
import { h, cssHex, creditInfo, externalLink } from './util.js';
import { GITHUB_REPO_URL } from '../../shared/links.js';
import { ICONS } from './icons.js';
import { getLook, commitLook, clampToUnlocks, hasUnrOutfit } from './lookstore.js';
import { createAboutModal } from './about.js';
import { createHelpModal } from './help.js';
import { buildChoiceRow, TRIM_CHOICES, unlockSig } from './lookpick.js';
import { HUNT_ICONS } from './huntart.js';
import { huntActive } from './huntutil.js';

const SWATCH_ROWS = [['skin', 'Skin'], ['hair', 'Hair'], ['top', 'Top'], ['bottom', 'Bottom'], ['shoes', 'Shoes']];
const GARMENT_KEYS = new Set(['top', 'bottom', 'shoes']);
const CHIP_ROWS = [['hairStyle', 'Hair style']];
// phone layout shows one category at a time
const TABS = [
  ['skin', 'Skin', ['skin']],
  ['hair', 'Hair', ['hair', 'hairStyle']],
  ['top', 'Top', ['top']],
  ['bottom', 'Bottom', ['bottom']],
  ['shoes', 'Shoes', ['shoes']],
  ['outfit', 'UNR outfit', ['outfit']],
  ['banner', 'Banner', ['trim']],
];
// rows that exist only while there is a hunt (banner trim)
const HUNT_ROWS = new Set(['trim']);

function sameValue(a, b) { return a === b || (typeof a === 'number' && typeof b === 'number' && a === b); }

export function createTitle(api, { onPlay }) {
  const options = api.lookOptions || {};
  const look = getLook(api);
  const info = creditInfo(api);

  const root = h('div', 'ui-title'); root.hidden = true;
  const col = h('div', 'title-col');

  // brand
  const brand = h('div', 'title-brand');
  const words = String(api.title).split(' ');
  const h1 = h('h1', 'brand-h1'); h1.append(h('span', 'brand-a', words[0]), h('span', 'brand-b', words.slice(1).join(' ')));
  brand.append(h1, h('p', 'brand-tag', 'Walk, run and fly a broom around a stylised University of Nevada, Reno.'));

  // card
  const card = h('div', 'title-card');
  const body = h('div', 'title-body allow-scroll');
  const head = h('div', 'cust-head');
  head.append(h('h2', 'cust-title', 'Your look'));
  const dice = h('button', 'btn btn-sm btn-ghost'); dice.type = 'button'; dice.innerHTML = ICONS.dice + '<span>Surprise me</span>';
  head.append(dice);
  body.append(head);

  const tabs = h('div', 'cust-tabs'); tabs.setAttribute('role', 'tablist');
  body.append(tabs);

  const rows = {}, rowEls = {};
  const lookRows = []; // rows that carry hunt unlocks (locked chips, hidden while there is no hunt)

  // Outfit row: Everyday (uses Top/Bottom/Shoes swatches) vs exclusive Nevada Navy & Silver (UNR-verified perk)
  let outfitRow = null;
  let outfitNote = null;
  let outfitBtns = null;
  function buildOutfitRow() {
    const row = h('div', 'cust-row cust-row-outfit');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', 'Outfit');
    row.dataset.field = 'outfit';
    row.append(h('div', 'cust-label', 'Outfit'));
    const rcol = h('div', 'cust-col');
    const wrap = h('div', 'choice-row');
    const note = h('div', 'lock-note');
    note.setAttribute('role', 'status');
    note.hidden = true;

    const everydayBtn = h('button', 'choice look-choice');
    everydayBtn.type = 'button';
    everydayBtn.dataset.outfit = 'none';
    everydayBtn.append(h('span', 'look-choice-t', 'Everyday'));

    const unrBtn = h('button', 'choice look-choice unr-outfit-choice');
    unrBtn.type = 'button';
    unrBtn.dataset.outfit = 'unr';
    const dot = h('span', 'cw-dot unr-outfit-dot');
    dot.style.background = 'linear-gradient(135deg, #003366 50%, #d2dae2 50%)';
    const lockIc = h('span', 'look-lock');
    lockIc.innerHTML = HUNT_ICONS.lock;
    unrBtn.append(dot, h('span', 'look-choice-t', 'Nevada Navy & Silver'), lockIc);

    everydayBtn.addEventListener('click', () => {
      delete look.outfit;
      note.hidden = true;
      changed();
    });
    unrBtn.addEventListener('click', () => {
      if (!hasUnrOutfit(api)) {
        note.textContent = 'Sign in or verify a @unr.edu email to unlock the Nevada Navy & Silver outfit.';
        note.hidden = false;
        return;
      }
      look.outfit = 'unr';
      note.hidden = true;
      changed();
    });

    wrap.append(everydayBtn, unrBtn);
    rcol.append(wrap, note);
    row.append(rcol);
    outfitRow = row;
    outfitNote = note;
    outfitBtns = { everyday: everydayBtn, unr: unrBtn };
    rows.outfit = [{ el: everydayBtn, value: 'none' }, { el: unrBtn, value: 'unr' }];
    rowEls.outfit = row;
    body.append(row);
  }

  function refreshOutfitRow() {
    if (!outfitRow || !outfitBtns) return;
    const unlocked = hasUnrOutfit(api);
    const wearingUnr = unlocked && look.outfit === 'unr';
    outfitBtns.everyday.setAttribute('aria-pressed', String(!wearingUnr));
    outfitBtns.unr.setAttribute('aria-pressed', String(wearingUnr));
    outfitBtns.unr.classList.toggle('is-locked', !unlocked);
    outfitBtns.unr.setAttribute('aria-disabled', String(!unlocked));
    outfitBtns.unr.title = unlocked ? 'Exclusive UNR-verified Nevada Navy & Silver outfit' : 'Verify a @unr.edu email to unlock';
    if (unlocked) {
      outfitBtns.unr.removeAttribute('data-opens');
      outfitNote.hidden = true;
    } else {
      outfitBtns.unr.setAttribute('data-opens', '@unr.edu');
    }
  }

  function changed(opts) {
    refresh();
    const syncNet = opts?.syncNet !== undefined
      ? opts.syncNet
      : (!root.classList.contains('onb-creating') && !root.classList.contains('onb-welcome') && !root.classList.contains('onb-ingame-cust'));
    commitLook(api, { syncNet });
  }
  function refresh() {
    for (const k of Object.keys(rows)) {
      if (k === 'outfit') continue;
      for (const b of rows[k]) b.el.setAttribute('aria-pressed', String(sameValue(b.value, look[k])));
    }
    refreshOutfitRow();
    for (const k of Object.keys(rowEls)) rowEls[k].hidden = HUNT_ROWS.has(k) && !huntActive(api);
    for (const r of lookRows) r.refresh();
    syncTabs();
  }

  for (const [key, label] of SWATCH_ROWS) {
    const opts = options[key]; if (!opts || !opts.length) continue;
    const row = h('div', 'cust-row'); row.setAttribute('role', 'group'); row.setAttribute('aria-label', label);
    row.append(h('div', 'cust-label', label));
    const sw = h('div', 'swatches');
    rows[key] = [];
    for (const v of opts) {
      const b = h('button', 'swatch'); b.type = 'button'; b.style.setProperty('--c', cssHex(v)); b.setAttribute('aria-label', label + ' ' + cssHex(v)); b.title = label;
      b.addEventListener('click', () => {
        look[key] = v;
        // Switching any garment colour exits the UNR preset outfit so the swatch change always shows immediately.
        if (GARMENT_KEYS.has(key) && look.outfit === 'unr') delete look.outfit;
        changed();
      });
      sw.append(b); rows[key].push({ el: b, value: v });
    }
    row.append(sw); body.append(row); rowEls[key] = row;
  }
  for (const [key, label] of CHIP_ROWS) {
    const opts = options[key]; if (!opts || !opts.length) continue;
    const row = h('div', 'cust-row'); row.setAttribute('role', 'group'); row.setAttribute('aria-label', label);
    row.append(h('div', 'cust-label', label));
    const cs = h('div', 'choice-row');
    rows[key] = [];
    for (const v of opts) {
      const b = h('button', 'choice', String(v).charAt(0).toUpperCase() + String(v).slice(1)); b.type = 'button';
      b.addEventListener('click', () => { look[key] = v; if (key === 'hairStyle') delete look.body; changed(); });
      cs.append(b); rows[key].push({ el: b, value: v });
    }
    row.append(cs); body.append(row); rowEls[key] = row;
  }

  buildOutfitRow();

  // Banner trim (kept when hunt is active; Broom scarf dropped)
  {
    const r = buildChoiceRow(api, look, 'trim', 'Banner trim', TRIM_CHOICES, { onPick: (v) => { look.trim = v; changed(); } });
    rows.trim = r.entries; rowEls.trim = r.el; lookRows.push(r); body.append(r.el);
  }

  const tabBtns = [];
  let activeTab = null;
  function selectTab(id) {
    activeTab = id;
    for (const [tid, , keys] of TABS) for (const k of keys) if (rowEls[k]) rowEls[k].classList.toggle('is-tab-active', tid === id);
    for (const t of tabBtns) t.el.setAttribute('aria-selected', String(t.id === id));
  }
  function tabVisible(t) { return t[2].some((k) => rowEls[k] && !(HUNT_ROWS.has(k) && !huntActive(api))); }
  function syncTabs() {
    if (!tabBtns.length) return;
    for (const t of tabBtns) t.el.hidden = !tabVisible(t.def);
    if (!activeTab || !tabBtns.some((t) => t.id === activeTab && !t.el.hidden)) { const f = tabBtns.find((t) => !t.el.hidden); if (f) selectTab(f.id); }
    else selectTab(activeTab);
  }
  for (const def of TABS) {
    const [id, label, keys] = def;
    if (!keys.some((k) => rowEls[k])) continue;
    const b = h('button', 'cust-tab', label); b.type = 'button'; b.setAttribute('role', 'tab');
    b.addEventListener('click', () => selectTab(id));
    tabs.append(b); tabBtns.push({ id, el: b, def });
  }
  dice.addEventListener('click', () => {
    for (const key of SWATCH_ROWS.map((r) => r[0])) {
      const o = options[key];
      if (o && o.length) look[key] = o[Math.floor(Math.random() * o.length)];
    }
    if (!api.onboard) {
      const hs = options.hairStyle;
      if (hs && hs.length) look.hairStyle = hs[Math.floor(Math.random() * hs.length)];
      delete look.body;
    }
    // Never randomize removed fields (Adventurer / hat / broom scarf), and exit preset UNR outfit so random colors show
    look.style = 'student';
    look.hat = 'none';
    look.saddle = -1;
    delete look.outfit;
    changed(); dice.blur();
  });

  // controls hint
  const ctl = h('div', 'ctl-hint');
  if (api.isMobile) ctl.innerHTML = '<span><b>Left stick</b> move</span><span><b>Drag</b> look</span><span><b>Buttons</b> jump, run, broom</span>';
  else ctl.innerHTML = '<span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> move</span><span><b>Left click</b> walk there</span><span><b>Right drag</b> camera</span><span><kbd>Shift</kbd> run</span><span><kbd>Space</kbd> jump</span><span><kbd>T</kbd> broom</span><span><kbd>G</kbd> emotes</span><span><kbd>I</kbd> bag</span><span><kbd>M</kbd> map</span><span><kbd>H</kbd> help</span>';
  body.append(ctl);

  // credits (on the title screen itself)
  const cred = h('div', 'title-credits');
  for (const c of info.credits) cred.append(h('div', 'credit-line', c));
  body.append(cred);

  // pinned footer: Play + disclaimer
  const foot = h('div', 'title-foot');
  const play = h('button', 'btn btn-primary btn-play'); play.type = 'button';
  play.innerHTML = '<span>Play</span><kbd class="play-key">Enter</kbd>';
  const aboutBtn = h('button', 'btn btn-ghost btn-sm title-about', 'About this project'); aboutBtn.type = 'button';
  const helpBtn = h('button', 'btn btn-ghost btn-sm title-about title-help'); helpBtn.type = 'button';
  helpBtn.innerHTML = HUNT_ICONS.help + '<span>Controls and help</span>' + (api.isMobile ? '' : '<kbd>H</kbd>');
  const links = h('div', 'title-links'); links.append(helpBtn, aboutBtn);
  const githubLink = externalLink('Open source on GitHub', GITHUB_REPO_URL, 'btn btn-ghost btn-sm title-oss');
  links.append(githubLink);
  foot.append(play, h('p', 'disclaimer', info.disclaimer), links);
  card.append(body, foot);
  col.append(brand, card);
  const aboutModal = createAboutModal(api, () => {});
  const helpModal = createHelpModal(api, () => {});
  aboutBtn.addEventListener('click', () => { helpModal.close(); aboutModal.open(); aboutBtn.blur(); });
  helpBtn.addEventListener('click', () => { aboutModal.close(); helpModal.open(); helpBtn.blur(); });
  root.append(col, aboutModal.el, helpModal.el);

  let visible = false, started = false, hideTimer = 0;
  function start() {
    if (!visible || started) return;
    if (api._canStartTitle && !api._canStartTitle()) return;
    started = true; visible = false;
    root.classList.add('hide'); clearInterval(sigTimer);
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (!visible && !root.classList.contains('onb-ingame-cust')) root.hidden = true;
    }, 450);
    onPlay({ ...look });
  }
  play.addEventListener('click', start);
  api.mountYearDoors?.(foot, start); // @first-year
  window.addEventListener('keydown', (e) => {
    if (visible && e.key === 'Escape' && (aboutModal.isOpen || helpModal.isOpen)) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); aboutModal.close(); helpModal.close(); return; }
    const t = e.target;
    const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
    // H opens the help here too (and closes it again)
    if (visible && e.code === 'KeyH' && !e.ctrlKey && !e.metaKey && !e.altKey && !typing) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) { if (helpModal.isOpen) helpModal.close(); else { aboutModal.close(); helpModal.open(); } } return; }
    if (!visible || e.key !== 'Enter' || aboutModal.isOpen || helpModal.isOpen) return;
    if (root.querySelector('.modal:not([hidden])')) return;
    if (root.classList.contains('onb-welcome') || root.classList.contains('onb-ingame-cust')) return;
    if (typing || (t && (t.tagName === 'BUTTON' || t.tagName === 'A') && t !== play)) return;
    e.preventDefault(); e.stopPropagation(); start();
  }, true);

  // what the hunt or account verification has opened can arrive after the title is up: redraw when it changes
  let sig = '', sigTimer = 0;
  function pollUnlocks() {
    const k = unlockSig(api) + '|' + (huntActive(api) ? 1 : 0);
    if (k === sig) return; sig = k;
    clampToUnlocks(api); refresh();
  }

  api._onTitleBuild?.({ root, col, card, body, foot, play, dice, head, styleRow: null, tabs, look, rows, rowEls, refresh, changed, start, aboutModal, helpModal, syncTabs });
  refresh();
  return {
    el: root,
    get look() { return { ...look }; },
    show() {
      started = false; visible = true; clearTimeout(hideTimer); root.hidden = false; root.classList.remove('hide');
      pollUnlocks(); commitLook(api, { syncNet: false });
      clearInterval(sigTimer); sigTimer = setInterval(pollUnlocks, 700);
      setTimeout(() => { try { play.focus({ preventScroll: true }); } catch { /* ignore */ } }, 50);
    },
    forceHide() { visible = false; started = true; clearTimeout(hideTimer); aboutModal.close(); helpModal.close(); clearInterval(sigTimer); root.hidden = true; },
    get isVisible() { return visible; },
  };
}
