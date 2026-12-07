// The bag (key I, toolbar button): what you hold and where it was found, the sets with their progress (missing pieces are
// silhouettes that only name the set's part of campus), and the looks the sets opened. Works in both interface tones (CSS: .is-adv).
// Reads api.hunt (HUNT.md "Client seams"); never invents a number and never shows a spot.
import { h } from './util.js';
import { createModal } from './modal.js';
import { ICONS } from './icons.js';
import { kindIcon, setIcon, silhouetteIcon, HUNT_ICONS } from './huntart.js';
import { bagOf, bagModel, huntOf, lockedText, seasonOf, signedIn, EVERYTHING_UNLOCK, UNLOCKS, kindReason, setReason, everythingReason } from './huntutil.js';

const TABS = [['things', 'Things'], ['sets', 'Sets'], ['looks', 'Looks']];

function pic(svg, cls) { const s = h('span', 'bag-pic ' + (cls || '')); s.innerHTML = svg; return s; }

export function createBag(api, { onChange, onOpenStanding, onOpenLooks }) {
  const modal = createModal('Bag', 'modal-bag', onChange);
  const b = modal.body;

  const top = h('div', 'bag-top');
  const summary = h('div', 'bag-summary'); summary.setAttribute('aria-live', 'polite');
  const stBtn = h('button', 'btn btn-sm bag-standing'); stBtn.type = 'button';
  stBtn.innerHTML = HUNT_ICONS.list + '<span>Standing</span>';
  stBtn.addEventListener('click', () => { if (onOpenStanding) onOpenStanding(); });
  top.append(summary, stBtn);

  const nav = h('div', 'bag-tabs'); nav.setAttribute('role', 'tablist');
  const tabBtns = {}, panes = {};
  let tab = 'things';
  for (const [id, label] of TABS) {
    const bt = h('button', 'bag-tab'); bt.type = 'button'; bt.setAttribute('role', 'tab'); bt.dataset.tab = id;
    bt.append(h('span', 'bag-tab-l', label), h('span', 'bag-tab-n'));
    bt.addEventListener('click', () => { tab = id; show(); });
    nav.append(bt); tabBtns[id] = bt;
    const p = h('div', 'bag-pane'); p.dataset.pane = id; p.setAttribute('role', 'tabpanel'); panes[id] = p;
  }
  b.append(top, ...TABS.map(([id]) => panes[id]));
  modal.head.append(nav);

  const expanded = new Set();
  let model = null;

  function show() {
    for (const [id] of TABS) { panes[id].classList.toggle('is-on', id === tab); tabBtns[id].setAttribute('aria-selected', String(id === tab)); }
  }

  // ------------------------------------------------------------ things
  function tile(k) {
    const held = k.n > 0;
    const quest = api.questGuide?.collectInfo?.(k.id) || null;
    const reason = kindReason(k, { quest, everythingUnlockName: UNLOCKS[EVERYTHING_UNLOCK]?.name || '' });
    const t = h('button', 'bag-tile tier-' + k.tier + (held ? ' is-held' : ' is-missing') + (quest?.active ? ' is-needed' : '')); t.type = 'button';
    t.dataset.kind = k.id;
    t.append(pic(held ? kindIcon(k.id) : silhouetteIcon(k.id, false), held ? '' : 'is-sil'));
    const txt = h('span', 'bag-txt');
    txt.append(h('span', 'bag-name', k.name));
    if (reason) txt.append(h('small', 'bag-for', reason));
    if (held) {
      txt.append(h('span', 'bag-where', k.latest ? 'Latest: ' + k.latest : 'Found on campus'));
      t.append(txt, h('span', 'bag-n', '×' + k.n));
      const open = expanded.has(k.id);
      t.setAttribute('aria-expanded', String(open));
      t.classList.toggle('is-open', open);
      const list = h('span', 'bag-places');
      if (k.places.length) for (const p of k.places) { const r = h('span', 'bag-place'); r.append(h('span', 'bag-place-n', p.place), h('span', 'bag-place-c', '×' + p.n)); list.append(r); }
      else list.append(h('span', 'bag-place', 'Where it was found is not listed.'));
      t.append(list);
      t.addEventListener('click', () => { if (expanded.has(k.id)) expanded.delete(k.id); else expanded.add(k.id); t.classList.toggle('is-open'); t.setAttribute('aria-expanded', String(expanded.has(k.id))); });
    } else {
      txt.append(h('span', 'bag-where', k.hint || 'Not found yet'));
      t.append(txt, h('span', 'bag-n is-zero', '–'));
      t.disabled = true; t.setAttribute('aria-label', k.name + (reason ? ', ' + reason : '') + ', not found yet');
    }
    return t;
  }
  function renderThings() {
    const p = panes.things; p.textContent = '';
    if (!model.held) p.append(h('p', 'bag-empty', 'Your bag is empty. Things lie around campus: walk into one to pick it up.'));
    for (const [tier, label] of [['common', 'Common · back every day'], ['rare', 'Rare · back every Monday']]) {
      p.append(h('h3', 'bag-h', label));
      const g = h('div', 'bag-grid');
      for (const k of model.kinds.filter((x) => x.tier === tier)) g.append(tile(k));
      p.append(g);
    }
  }

  // ------------------------------------------------------------ sets
  // a strip of five slots (held ones in colour, missing ones as dark shapes), then one line per held piece
  function slot(s, pc) {
    const c = h('span', 'bag-slot' + (pc.have ? ' is-held' : ' is-missing'));
    c.append(pic(pc.have ? setIcon(s.id) : silhouetteIcon(s.id, true), pc.have ? '' : 'is-sil'));
    c.setAttribute('role', 'img'); c.setAttribute('aria-label', pc.have ? pc.name : 'Piece ' + (pc.i + 1) + ', not found yet');
    return c;
  }
  function renderSets() {
    const p = panes.sets; p.textContent = '';
    for (const s of model.sets) {
      const card = h('section', 'bag-set' + (s.complete ? ' is-complete' : '')); card.dataset.set = s.id;
      const head = h('div', 'bag-set-head');
      head.append(h('h3', 'bag-set-name', s.name), h('span', 'bag-set-n', s.n + ' / ' + s.total));
      const bar = h('div', 'bag-bar'); const fill = h('i'); fill.style.width = (s.n / s.total * 100).toFixed(0) + '%'; bar.append(fill);
      bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', String(s.total)); bar.setAttribute('aria-valuenow', String(s.n)); bar.setAttribute('aria-label', s.name);
      // only the part of campus, never the spot
      const area = h('p', 'bag-area', s.area);
      const row = h('div', 'bag-strip');
      for (const pc of s.pieces) row.append(slot(s, pc));
      const held = h('ul', 'bag-held');
      for (const pc of s.pieces.filter((x) => x.have)) { const li = h('li'); li.append(h('span', 'bag-held-n', pc.name)); if (pc.place) li.append(h('span', 'bag-held-p', pc.place)); held.append(li); }
      held.hidden = !held.children.length;
      const un = model.unlocks.find((u) => u.set && u.set.id === s.id);
      const foot = h('p', 'bag-opens' + (un && un.open ? ' is-open' : ''));
      if (un) { foot.innerHTML = (un.open ? ICONS.check : HUNT_ICONS.lock); foot.append(h('span', null, setReason(s, { unlockName: un.name, open: un.open }))); }
      card.append(head, bar, area, row, held, foot);
      p.append(card);
    }
    const e = model.everything;
    const ev = h('section', 'bag-set bag-everything' + (e.done ? ' is-complete' : ''));
    const eh = h('div', 'bag-set-head'); eh.append(h('h3', 'bag-set-name', 'Everything'), h('span', 'bag-set-n', e.sets + ' / ' + e.setsTotal + ' sets · ' + e.rare + ' / ' + e.rareTotal + ' rare'));
    const total = e.setsTotal + e.rareTotal, got = e.sets + e.rare;
    const bar = h('div', 'bag-bar'); const fill = h('i'); fill.style.width = (got / total * 100).toFixed(0) + '%'; bar.append(fill);
    const uev = model.unlocks.find((u) => u.id === EVERYTHING_UNLOCK);
    const ef = h('p', 'bag-opens' + (uev && uev.open ? ' is-open' : ''));
    if (uev) { ef.innerHTML = uev.open ? ICONS.check : HUNT_ICONS.lock; ef.append(h('span', null, everythingReason({ unlockName: uev.name, open: uev.open, setsTotal: e.setsTotal, rareTotal: e.rareTotal }))); }
    ev.append(eh, bar, h('p', 'bag-area', 'All five sets, and one of each rare kind.'), ef);
    p.append(ev);
  }

  // ------------------------------------------------------------ looks
  function lookRow(u) {
    const r = h('div', 'bag-look' + (u.open ? ' is-open' : ' is-locked'));
    r.append(pic(u.open ? ICONS.check : HUNT_ICONS.lock, 'bag-look-ic'));
    const t = h('span', 'bag-look-t'); t.append(h('span', 'bag-look-n', u.name));
    t.append(h('span', 'bag-look-s', u.open ? 'Opened' : lockedText(u.id)));
    r.append(t);
    return r;
  }
  function renderLooks() {
    const p = panes.looks; p.textContent = '';
    const open = model.unlocks.filter((u) => u.open), shut = model.unlocks.filter((u) => !u.open);
    const go = h('button', 'btn btn-primary btn-sm bag-wear'); go.type = 'button'; go.innerHTML = ICONS.sheet + '<span>Open the look picker</span>';
    go.addEventListener('click', () => { if (onOpenLooks) onOpenLooks(); });
    p.append(h('p', 'bag-p', open.length ? 'Looks you have opened. Wear them from the character sheet.' : 'Finish a set to open a look. They are listed below.'), go);
    if (open.length) { p.append(h('h3', 'bag-h', 'Opened')); const l = h('div', 'bag-looks'); for (const u of open) l.append(lookRow(u)); p.append(l); }
    if (shut.length) { p.append(h('h3', 'bag-h', 'Still locked')); const l = h('div', 'bag-looks'); for (const u of shut) l.append(lookRow(u)); p.append(l); }
  }

  // ------------------------------------------------------------ header
  function renderTop() {
    const season = seasonOf(api);
    const bits = [`${model.held} held`, `${model.sets.filter((s) => s.complete).length} of ${model.sets.length} sets complete`];
    if (season && signedIn(api) && model.seasonPoints != null) bits.push(model.seasonPoints + ' points');
    summary.textContent = bits.join(' · ');
    tabBtns.things.querySelector('.bag-tab-n').textContent = String(model.held);
    tabBtns.sets.querySelector('.bag-tab-n').textContent = model.sets.reduce((a, s) => a + s.n, 0) + '/' + model.sets.reduce((a, s) => a + s.total, 0);
    tabBtns.looks.querySelector('.bag-tab-n').textContent = model.unlocks.filter((u) => u.open).length + '/' + model.unlocks.length;
  }

  function refresh() {
    model = bagModel(bagOf(api), api);
    renderTop(); renderThings(); renderSets(); renderLooks(); show();
  }
  return {
    el: modal.el,
    get isOpen() { return modal.isOpen; },
    open(which) { if (which && panes[which]) tab = which; refresh(); modal.open(); },
    close() { modal.close(); },
    refresh() { if (modal.isOpen) refresh(); },
    get hasHunt() { return !!huntOf(api); },
  };
}
