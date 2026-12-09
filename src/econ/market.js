// The Market window (spec 7 and 11; messages in spec 9): tabs Buy | Sell | My listings | History.
// Prices and listings can be read from anywhere, and a listing can be cancelled from anywhere; listing and buying only
// at the Market board (shared/econ.js MARKET_PLACE: one entry for the place, its point and radius; `atMarket()` says
// whether the player stands there, display only). The server checks every rule again, on foot at that place.
// Books are found by course: the search box resolves a course code or name to exact item kinds on the client
// (searchBooks) and sends only those (the `kinds` filter); no typed text reaches the server.
// Built only while VITE_ECON_MARKET=1 (and VITE_ECON=1). No CSS import here, so node --test can load it.
import { h } from '../ui/util.js';
import { DEPARTMENTS, courseById, departmentById, hexColor } from '../../shared/academics.js';
import { COURSE_BOOK_ITEMS, MARKET, MARKET_AWAY_TEXT, bandFor, bookIdFor, itemById, listingFee, salesTax, sellerNet, validMarketKinds, validPrice } from '../../shared/econ.js';
import { queryKey } from './client.js';
import { courseBookCode, courseCode, itemInfo } from './model.js';
import { amount, fillMoney, money, moneyEl, moneyName, moneyRange } from './money.js';
import { iconFor, NO_STATE_TEXT } from './inventory.js';
import { marketWhyText } from './market-errors.js';
import { createPress } from './press.js';

export const TABS = Object.freeze([
  Object.freeze({ id: 'buy', label: 'Buy' }),
  Object.freeze({ id: 'sell', label: 'Sell' }),
  Object.freeze({ id: 'mine', label: 'My listings' }),
  Object.freeze({ id: 'hist', label: 'History' }),
]);
export const WALK_TEXT = MARKET_AWAY_TEXT;
/** Listings are kept while their seller is offline (the server's rule), said on My listings. */
export const KEPT_TEXT = 'Your listings stay up while you are offline, until they sell, you cancel them or they end after 3 days.';
export const READONLY_TEXT = 'The market is read-only right now: you can look and cancel your listings, but not buy or list.';
const OFFLINE_TEXT = 'Not connected to the campus server right now.';
const PETS_ON = !!(import.meta.env && import.meta.env.VITE_PETS === '1');
const TOUCH_CLICK_GUARD_MS = 600;

const n0 = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : 0);
const plain = amount; // "1,240" without the money name (a two-word name: never "1,240 Wolf")

/** The money lines of the Sell tab, from the shared rules (fee on listing, tax per sale). */
export function sellLines(qty, unit) {
  const q = Math.max(1, n0(qty));
  const u = n0(unit);
  return { gross: q * u, fee: listingFee(q, u), tax: salesTax(q, u), net: sellerNet(q, u) };
}

/**
 * What the Sell tab offers from the bag: books and clothing only. A bound or worn piece is shown but cannot be
 * picked, with the reason; chests, boxes, Pending and listed items are not shown.
 */
export function sellable(state, { pets = PETS_ON } = {}) {
  const out = [];
  for (const it of Array.isArray(state?.items) ? state.items : []) {
    const def = itemById(it.kind);
    if (!def || (def.category !== 'book' && def.category !== 'wear' && !(pets && def.category === 'pet'))) continue;
    if (it.place !== 'bag' && it.place !== 'worn') continue;
    let why = null;
    if (it.place === 'worn') why = 'Worn: take it off first';
    else if (it.bound || def.tradeable !== true) why = 'Bound to you: cannot be sold';
    out.push({ item: it, ok: !why, why });
  }
  out.sort((a, b) => (a.ok === b.ok ? (a.item.slot ?? 1e9) - (b.item.slot ?? 1e9) : a.ok ? -1 : 1));
  return out;
}

/** "2 d 5 h", "5 h 12 m", "12 m", "under 1 m", "ended" */
export function timeLeft(expires, now = Date.now()) {
  const ms = n0(expires) - now;
  if (ms <= 0) return 'ended';
  const m = Math.floor(ms / 60000);
  if (m < 1) return 'under 1 m';
  const d = Math.floor(m / 1440), hh = Math.floor((m % 1440) / 60), mm = m % 60;
  if (d) return `${d} d ${hh} h`;
  if (hh) return `${hh} h ${mm} m`;
  return `${mm} m`;
}
/** "3 h 12 m left", or "ended" once it has (never "ended left"). */
export function leftText(expires, now = Date.now()) {
  const t = timeLeft(expires, now);
  return t === 'ended' ? t : `${t} left`;
}
export function agoText(at, now = Date.now()) {
  const m = Math.floor((now - n0(at)) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} m ago`;
  if (m < 1440) return `${Math.floor(m / 60)} h ago`;
  return `${Math.floor(m / 1440)} d ago`;
}

/** "Sold 2× Nursing Skill Book for 38 Wolf Bucks (tax 4)" */
export function soldText(s) {
  return `Sold ${Math.max(1, n0(s.qty))}× ${itemInfo(s.kind).name} for ${money(s.gross)} (tax ${plain(s.tax)})`;
}
export const AWAY_SHOWN = 3;
/**
 * One toast for everything that sold while you were away. Each sale with the gross and tax the server sent for it
 * (no client sums); past AWAY_SHOWN sales, the rest are counted: My listings and History have them all.
 */
export function awayText(sales) {
  const list = (sales || []).filter(Boolean);
  if (!list.length) return null;
  const part = (s) => soldText(s).replace(/^Sold /, '');
  const shown = list.slice(0, AWAY_SHOWN).map(part).join('; ');
  const more = list.length - AWAY_SHOWN;
  return `While you were away you sold ${shown}${more > 0 ? `; and ${more} more sale${more > 1 ? 's' : ''} (see History)` : ''}.`;
}

const normText = (t) => String(t ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * The Skill Books a search means: typed text -> exact kinds. Each word must start a word of a course book's code
 * ("MATH 181", or "MATH181" run together), its course's name or its department's; the department books of the matched
 * courses come too, as wildcards for them. Only courses of the catalogue the server runs (`credits120`).
 * -> null for empty text; else { kinds (sorted, valid for the `kinds` filter, or [] when none or too many), courses
 *    [{ courseId, code, title }], wild [deptId], tooMany }.
 */
export function searchBooks(text, { credits120 } = {}) {
  const q = normText(text).slice(0, 60).trim();
  if (!q) return null;
  const words = q.split(' ');
  const joined = q.replace(/ /g, '');
  const opts = { credits120: credits120 === true };
  const courses = [];
  for (const it of COURSE_BOOK_ITEMS) {
    const c = courseById(it.courseId, opts);
    if (!c) continue;
    const d = departmentById(it.deptId);
    const code = courseCode(it.courseId, opts);
    const hay = normText([code, courseBookCode(it), c.title, d?.name, d?.short].join(' ')).split(' ');
    const codes = [normText(code).replace(/ /g, ''), normText(courseBookCode(it)).replace(/ /g, '')];
    const hit = words.every((w) => hay.some((x) => x.startsWith(w))) || (joined.length > 1 && codes.some((x) => x.startsWith(joined)));
    if (hit) courses.push({ courseId: it.courseId, code, title: c.title, kind: it.id, deptId: it.deptId });
  }
  const wild = [...new Set(courses.map((c) => c.deptId))].filter((d) => bookIdFor(d));
  const kinds = [...new Set([...courses.map((c) => c.kind), ...wild.map((d) => bookIdFor(d))])].sort();
  const tooMany = kinds.length > MARKET.maxKinds;
  return { kinds: !tooMany && kinds.length && validMarketKinds(kinds) ? kinds : [], courses, wild, tooMany };
}

/** The line under the search box: what it found, or how to find more. */
export function searchLine(found) {
  if (!found) return '';
  if (found.tooMany) return `${found.courses.length} courses match. Type more of a course code or name.`;
  if (!found.courses.length) return 'No course matches. Try a course code like MATH 181, or a name like Calculus.';
  const codes = found.courses.map((c) => c.code);
  const named = found.courses.length === 1 ? `${codes[0]} (${found.courses[0].title})` : codes.length <= 4 ? codes.join(', ') : `${codes.slice(0, 3).join(', ')} and ${codes.length - 3} more`;
  const wild = found.wild.map((d) => departmentById(d)?.short).filter(Boolean);
  return `Books for ${named}${wild.length ? `, and ${wild.join(', ')} wildcard books` : ''}.`;
}

// the listing rules a buyer must pass as well (the server's order: signed in, Level 5, student); the 48 h age and the
// 10 own tasks are for listing only
const BUY_WHY = new Set(['signed_in_only', 'level_required', 'visitor']);

/**
 * What the window may do now. cfg.market: 'off' | 'on' | 'readonly'; state: normalized econ_state.
 * buy and list need the board, the market on and a live connection, and the holder rules (mkt.why); cancel works
 * from anywhere, also in readonly.
 */
export function tradeMode({ cfg, state, canAct, atMarket = false }) {
  const market = cfg?.market === 'on' || cfg?.market === 'readonly' ? cfg.market : 'off';
  // at the Market board (display only: the server checks on foot at the place); never without this holder's state
  const atJoe = !!state && !!atMarket;
  const live = !!canAct;
  const why = state?.mkt?.canList === true ? null : state?.mkt?.why || null;
  const buyWhy = state && state.student === false ? 'visitor' : BUY_WHY.has(why) ? why : null;
  const cancel = market !== 'off' && live;
  const buy = market === 'on' && atJoe && live && !!state && !buyWhy;
  const list = buy && state?.mkt?.canList === true && n0(state?.caps?.listingsLeft) > 0;
  // the banner says one thing; bannerWhy is the reason it shows, if any (the Sell tab then does not say it twice)
  let line = null;
  let bannerWhy = null;
  if (market === 'readonly') line = READONLY_TEXT;
  else if (!live) line = OFFLINE_TEXT;
  else if (buyWhy) { line = marketWhyText(buyWhy); bannerWhy = buyWhy; }
  else if (!atJoe) line = WALK_TEXT;
  return { market, atJoe, buy, list, cancel, readonly: market === 'readonly', line, why, buyWhy, bannerWhy };
}

export function createMarket({
  client, layers, toast = () => {}, doc = document, win = window, autoFocus = () => true, now = () => Date.now(),
  setTimer = setTimeout, clearTimer = clearTimeout, vibrate = (ms) => { try { globalThis.navigator?.vibrate?.(ms); } catch {} },
  // atMarket(): the player stands at the Market board now; catalogOpts(): { credits120 } for the search;
  // showWay(): a way to the board (the guide pin), or null
  atMarket = () => false, catalogOpts = () => ({}), showWay = null,
} = {}) {
  let opened = false;
  let tab = 'buy';
  // search: the text typed and what it resolved to (searchBooks); both belong to one holder
  const filter = { cat: 'book', dept: null, search: '', found: null };
  let buyPage = 0;
  let histPage = 0;
  let pick = null; // item id picked on the Sell tab
  let sellQty = 1;
  let sellUnit = 0;
  let unitTouched = false;
  let sellRaw = '';
  let offs = [];
  let lastTouch = -1e9;
  let sellSig = '';
  let sellView = null; // the Sell form on screen: { pick, qty, node, patch() }, updated in place (focus stays)
  let buySync = null; // the open Buy dialog's estimate and button, re-checked on every econ_state
  const tnow = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now());

  // ---- frame
  const el = h('section', 'mmo-win is-wide econ-mkt');
  el.setAttribute('data-win', 'econ-market');
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Market');
  const head = h('header', 'mmo-win-head econ-mkt-head');
  head.append(h('h2', 'mmo-win-title', 'Market'));
  const x = h('button', 'mmo-x', '×');
  x.type = 'button';
  x.setAttribute('aria-label', 'Close Market');
  x.addEventListener('click', () => close());
  head.append(x);
  const tabsEl = h('div', 'econ-tabs econ-mkt-tabs');
  tabsEl.setAttribute('role', 'tablist');
  const tabBtns = {};
  for (const t of TABS) {
    const b = h('button', 'econ-tab', t.label);
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.setAttribute('data-tab', t.id);
    b.addEventListener('click', () => setTab(t.id));
    tabBtns[t.id] = b;
    tabsEl.append(b);
  }
  const banner = h('p', 'econ-mkt-line');
  banner.setAttribute('role', 'status');
  banner.hidden = true;
  // away from the board, the way there, beside the line that says to walk there
  const wayBtn = h('button', 'econ-btn econ-mkt-way', 'Show the way');
  wayBtn.type = 'button';
  wayBtn.setAttribute('aria-label', 'Show the way to the Market board');
  wayBtn.hidden = true;
  wayBtn.addEventListener('click', () => { if (typeof showWay === 'function') { close(); showWay(); } });
  const lineBox = h('div', 'econ-mkt-linebox');
  lineBox.hidden = true;
  lineBox.append(banner, wayBtn);
  // the search for books by course (Buy tab): outside the redrawn body, so typing keeps its focus and caret
  const search = h('div', 'econ-mkt-search');
  search.hidden = true;
  const searchIn = h('input', 'econ-mkt-q');
  searchIn.type = 'search';
  searchIn.setAttribute('aria-label', 'Search Skill Books by course code or name');
  searchIn.setAttribute('placeholder', 'Course code or name: MATH 181, Calculus');
  searchIn.setAttribute('maxlength', '60');
  searchIn.setAttribute('autocomplete', 'off');
  searchIn.setAttribute('enterkeyhint', 'search');
  const searchX = h('button', 'econ-btn econ-mkt-q-x', 'Clear');
  searchX.type = 'button';
  searchX.setAttribute('aria-label', 'Clear the search');
  searchX.hidden = true;
  const searchNote = h('small', 'econ-mkt-q-note');
  searchNote.setAttribute('role', 'status');
  const searchRow = h('div', 'econ-mkt-q-row');
  searchRow.append(searchIn, searchX);
  search.append(searchRow, searchNote);
  const body = h('div', 'mmo-win-body econ-mkt-body allow-scroll');
  const foot = h('div', 'econ-mkt-foot');
  const silverEl = h('span', 'econ-silver');
  foot.append(silverEl);
  el.append(head, tabsEl, lineBox, search, body, foot);

  let searchTimer = null;
  function setSearch(text, { now: at = false } = {}) {
    if (searchTimer != null) { clearTimer(searchTimer); searchTimer = null; }
    const apply = () => {
      searchTimer = null;
      filter.search = String(text ?? '').slice(0, 60);
      filter.found = searchBooks(filter.search, catalogOpts() || {});
      if (filter.found) { filter.cat = 'book'; filter.dept = null; }
      buyPage = 0;
      load();
      render();
    };
    if (at) apply(); else searchTimer = setTimer(apply, 250);
  }
  searchIn.addEventListener('input', () => { searchX.hidden = !searchIn.value; setSearch(searchIn.value); });
  searchIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault?.(); setSearch(searchIn.value, { now: true }); searchIn.blur?.(); }
  });
  searchX.addEventListener('click', () => { searchIn.value = ''; searchX.hidden = true; setSearch('', { now: true }); });
  function clearSearch() {
    if (searchTimer != null) { clearTimer(searchTimer); searchTimer = null; }
    searchIn.value = '';
    searchX.hidden = true;
    filter.search = '';
    filter.found = null;
  }

  // a finger: a long press does what a tap does (the same as the inventory), and moving more than 6 px cancels it,
  // so a scroll of the list never buys or picks anything
  const press = createPress({
    setTimer, clearTimer,
    onHold: (fn) => { lastTouch = tnow(); vibrate(15); fn?.(); },
    onTap: (fn) => { lastTouch = tnow(); fn?.(); },
  });
  function wirePress(node, fn) {
    // a press that acted (a tap, or a long press) ends with its touchend cancelled: the browser then sends no click of
    // its own for that touch, which would land on what the press just opened under the finger (the Buy dialog's
    // confirm button: one tap would buy)
    let acted = false;
    node.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
      lastTouch = tnow();
      acted = false;
      press.down(e.pointerId, e.clientX, e.clientY, () => { acted = true; fn(); });
    });
    node.addEventListener('touchend', (e) => { if (acted) { acted = false; if (e.cancelable !== false) e.preventDefault?.(); } });
    node.addEventListener('pointermove', (e) => { if (e.pointerType === 'touch' || e.pointerType === 'pen') press.move(e.pointerId, e.clientX, e.clientY); });
    node.addEventListener('pointerup', (e) => { if (e.pointerType === 'touch' || e.pointerType === 'pen') { press.up(e.pointerId); lastTouch = tnow(); } });
    node.addEventListener('pointercancel', () => press.cancel());
    node.addEventListener('contextmenu', (e) => e.preventDefault());
    node.addEventListener('click', () => { if (tnow() - lastTouch < TOUCH_CLICK_GUARD_MS) return; fn(); });
  }

  const mode = () => tradeMode({ cfg: client.cfg, state: client.state, canAct: client.canAct, atMarket: !!atMarket() });

  // ---- tabs
  function setTab(id) {
    if (!TABS.some((t) => t.id === id)) return;
    tab = id;
    sellSig = '';
    load();
    render();
  }
  const buyQuery = () => ({
    ...(filter.cat ? { cat: filter.cat } : {}),
    ...(filter.cat === 'book' && filter.dept && !filter.found ? { dept: filter.dept } : {}),
    ...(filter.cat === 'book' && filter.found?.kinds.length ? { kinds: filter.found.kinds } : {}),
    page: buyPage,
  });
  // a search that found nothing (or too much) asks the server nothing: its list is empty here
  const searchEmpty = () => filter.cat === 'book' && !!filter.found && !filter.found.kinds.length;
  const queryKeyOf = queryKey;

  /** Ask for what the open tab shows (served from the client's cache while fresh). */
  function load(force = false) {
    if (!opened) return;
    if (tab === 'buy') { if (!searchEmpty()) client.mktQuery(buyQuery(), { force }); }
    else if (tab === 'mine') client.mktMine({ force });
    else if (tab === 'hist') client.mktHistory(histPage, { force });
    else if (tab === 'sell') {
      const it = pickedItem();
      if (it) client.mktQuery({ kind: it.kind, page: 0 }, { force });
    }
  }
  const cachedPage = (q) => client.mktQuery(q, { peek: true });

  // ---- Buy
  function renderBuy() {
    const m = mode();
    const wrap = h('div', 'econ-mkt-buy');
    const cats = h('div', 'econ-chips');
    cats.setAttribute('role', 'group');
    cats.setAttribute('aria-label', 'Show');
    const catList = PETS_ON ? [['book', 'Books'], ['wear', 'Clothes'], ['pet', 'Pets']] : [['book', 'Books'], ['wear', 'Clothes']];
    for (const [id, label] of catList) {
      const c = h('button', 'econ-chip' + (filter.cat === id ? ' is-on' : ''), label);
      c.type = 'button';
      c.setAttribute('data-cat', id);
      c.setAttribute('aria-pressed', String(filter.cat === id));
      c.addEventListener('click', () => { if (id !== 'book') clearSearch(); filter.cat = id; filter.dept = null; buyPage = 0; load(); render(); });
      cats.append(c);
    }
    wrap.append(cats);
    if (filter.cat === 'book' && !filter.found) {
      const depts = h('div', 'econ-chips econ-chips-dept allow-scroll');
      depts.setAttribute('role', 'group');
      depts.setAttribute('aria-label', 'Department');
      const all = h('button', 'econ-chip' + (!filter.dept ? ' is-on' : ''), 'All');
      all.type = 'button';
      all.setAttribute('data-dept', '');
      all.setAttribute('aria-pressed', String(!filter.dept));
      all.addEventListener('click', () => { filter.dept = null; buyPage = 0; load(); render(); });
      depts.append(all);
      for (const d of DEPARTMENTS) {
        const c = h('button', 'econ-chip' + (filter.dept === d.id ? ' is-on' : ''), d.short);
        c.type = 'button';
        c.setAttribute('data-dept', d.id);
        c.setAttribute('aria-pressed', String(filter.dept === d.id));
        c.style.setProperty('--econ-c', hexColor(d.color));
        c.addEventListener('click', () => { filter.dept = d.id; buyPage = 0; load(); render(); });
        depts.append(c);
      }
      wrap.append(depts);
    }
    if (searchEmpty()) return wrap; // the line under the search box says why
    const q = buyQuery();
    const data = cachedPage(q);
    if (!data) { wrap.append(h('p', 'econ-empty', 'Loading listings…')); return wrap; }
    if (!data.rows.length) wrap.append(h('p', 'econ-empty', filter.cat === 'pet' ? 'No pets for sale right now.' : filter.cat === 'wear' ? 'No clothing for sale right now.' : filter.found ? 'None of these books are for sale right now.' : 'No books for sale right now.'));
    const list = h('ul', 'econ-mkt-list');
    for (const r of data.rows) list.append(buyRow(r, m));
    if (data.rows.length) wrap.append(list);
    wrap.append(pager(data.page, data.total, (p) => { buyPage = p; load(); render(); }));
    return wrap;
  }
  function itemCell(kind, qty) {
    const info = itemInfo(kind);
    const ico = h('span', 'econ-ico econ-mkt-ico');
    ico.innerHTML = iconFor(info);
    ico.style.setProperty('--econ-c', info.color);
    const name = h('strong', 'econ-mkt-name', info.name);
    const q = h('span', 'econ-mkt-qty', '×' + qty);
    return { ico, name, q, info };
  }
  function buyRow(r, m) {
    const li = h('li', 'econ-mkt-row' + (r.own ? ' is-own' : ''));
    li.setAttribute('data-listing', String(r.id));
    li.setAttribute('data-kind', r.kind);
    const { ico, name, q, info } = itemCell(r.kind, r.qty);
    const t = h('div', 'econ-mkt-t');
    const top = h('div', 'econ-mkt-l1');
    top.append(name, q);
    const sub = h('small', 'econ-mkt-l2', `${info.wild ? 'Wildcard: any course of its department · ' : ''}${r.sellerName || 'A student'} · ${leftText(r.expires, now())}`);
    t.append(top, sub);
    const price = moneyEl('econ-mkt-price', r.unit, { label: `${money(r.unit)} each` });
    li.append(ico, t, price);
    if (r.own) {
      li.append(h('span', 'econ-tag econ-mkt-yours', 'Yours'));
    } else {
      const b = h('button', 'econ-btn econ-mkt-buybtn', 'Buy');
      b.type = 'button';
      b.disabled = !m.buy;
      b.setAttribute('aria-label', `Buy ${info.name} at ${money(r.unit)} each`);
      wirePress(b, () => { if (!b.disabled) buyDialog(r); });
      li.append(b);
    }
    return li;
  }
  function pager(page, total, go) {
    const pages = Math.max(1, Math.ceil(n0(total) / MARKET.pageSize));
    const row = h('div', 'econ-mkt-pager');
    if (pages <= 1) { row.hidden = true; return row; }
    const prev = h('button', 'econ-btn econ-mkt-prev', '‹ Prev');
    const next = h('button', 'econ-btn econ-mkt-next', 'Next ›');
    prev.type = next.type = 'button';
    prev.disabled = page <= 0;
    next.disabled = page >= pages - 1;
    prev.addEventListener('click', () => go(Math.max(0, page - 1)));
    next.addEventListener('click', () => go(Math.min(pages - 1, page + 1)));
    row.append(prev, h('span', 'econ-mkt-pg', `Page ${page + 1} of ${pages}`), next);
    return row;
  }

  // ---- dialogs (layers: Esc closes only the dialog)
  function dialog({ id, title, build, okLabel, warn = false, onOk, onClose = null }) {
    const d = h('section', 'mmo-win econ-confirm econ-mkt-dlg');
    d.setAttribute('data-win', id);
    d.setAttribute('role', 'alertdialog');
    d.setAttribute('aria-label', title);
    const hd = h('header', 'mmo-win-head');
    hd.append(h('h2', 'mmo-win-title', title));
    const bd = h('div', 'mmo-win-body');
    const ok = h('button', 'econ-btn econ-ok' + (warn ? ' is-warn' : ''), okLabel);
    const cancel = h('button', 'econ-btn econ-cancel', 'Back');
    ok.type = cancel.type = 'button';
    build(bd, ok);
    const row = h('div', 'econ-confirm-acts');
    cancel.addEventListener('click', () => layers.close(id));
    ok.addEventListener('click', () => { if (ok.disabled) return; layers.close(id); onOk(); });
    row.append(cancel, ok);
    bd.append(row);
    d.append(hd, bd);
    layers.open(d, id, onClose);
    if (autoFocus()) (ok.disabled ? cancel : ok).focus?.();
    return d;
  }
  function stepper(max, get, set) {
    const step = h('div', 'econ-step');
    const minus = h('button', 'econ-btn econ-step-minus', '−');
    const plus = h('button', 'econ-btn econ-step-plus', '+');
    const val = h('span', 'econ-step-n', String(get()));
    minus.type = plus.type = 'button';
    minus.setAttribute('aria-label', 'One less');
    plus.setAttribute('aria-label', 'One more');
    const sync = () => { val.textContent = String(get()); minus.disabled = get() <= 1; plus.disabled = get() >= max; };
    minus.addEventListener('click', () => { set(Math.max(1, get() - 1)); sync(); });
    plus.addEventListener('click', () => { set(Math.min(max, get() + 1)); sync(); });
    sync();
    step.append(minus, val, plus);
    return step;
  }
  function buyDialog(r) {
    const info = itemInfo(r.kind);
    let n = 1;
    return dialog({
      id: 'econ-mkt-buy',
      title: 'Buy',
      okLabel: 'Buy',
      build(bd, ok) {
        bd.append(h('p', 'mmo-p econ-confirm-text', `${info.name} from ${r.sellerName || 'a student'}, ${money(r.unit)} each.`));
        const total = h('p', 'econ-mkt-total');
        const after = h('small', 'econ-confirm-note econ-mkt-after');
        const sync = () => {
          const have = n0(client.state?.silver);
          const cost = n * r.unit;
          total.textContent = `Total: ${money(cost)}`;
          after.textContent = cost > have ? `You have ${money(have)}: not enough.` : `About ${money(have - cost)} after (the server has the last word)`;
          ok.disabled = cost > have || !mode().buy;
          ok.textContent = `Buy ${n}× for ${money(cost)}`;
        };
        if (r.qty > 1) bd.append(stepper(r.qty, () => n, (v) => { n = v; sync(); }));
        bd.append(total, after);
        sync();
        buySync = sync;
      },
      onClose: () => { buySync = null; },
      onOk: () => {
        if (!client.canAct) { toast(OFFLINE_TEXT); return; }
        // expectUnit: the unit price this row showed; the server refuses with price_changed if it moved
        client.mktBuy(r.id, n, r.unit, { kind: r.kind, unit: r.unit });
      },
    });
  }
  function cancelDialog(l) {
    const info = itemInfo(l.kind);
    return dialog({
      id: 'econ-mkt-cancel',
      title: 'Cancel listing',
      okLabel: 'Cancel listing',
      warn: true,
      build(bd, ok) {
        bd.append(h('p', 'mmo-p econ-confirm-text', `Take ${l.qtyLeft}× ${info.name} off the market? They come back to your inventory (to Pending if it is full). The listing fee is not refunded.`));
        ok.disabled = !mode().cancel;
      },
      onOk: () => { if (!client.canAct) { toast(OFFLINE_TEXT); return; } client.mktCancel(l.id, { kind: l.kind }); },
    });
  }

  // ---- Sell
  function pickedItem() {
    if (pick == null) return null;
    const it = (client.state?.items || []).find((i) => i.id === pick);
    return it && it.place === 'bag' && !it.bound ? it : null;
  }
  function medianOf(kind) {
    const d = client.mktQuery({ kind, page: 0 }, { peek: true });
    return d && d.median && n0(d.median[kind]) > 0 ? n0(d.median[kind]) : null;
  }
  function choose(it) {
    pick = it.id;
    sellQty = it.qty;
    unitTouched = false;
    sellUnit = 0;
    sellSig = '';
    client.mktQuery({ kind: it.kind, page: 0 });
    render();
  }
  function renderSell() {
    const st = client.state;
    const wrap = h('div', 'econ-mkt-sell');
    const caps = h('p', 'econ-mkt-caps');
    const whyEl = h('p', 'econ-mkt-why');
    wrap.append(caps, whyEl);
    // the lines above the form, from the newest state (also when the form is patched in place)
    const syncHead = () => {
      const s2 = client.state;
      const m2 = mode();
      caps.textContent = `Listings left today: ${n0(s2?.caps?.listingsLeft)}`;
      const why = s2 && s2.mkt && !s2.mkt.canList && s2.mkt.why && s2.mkt.why !== m2.bannerWhy ? marketWhyText(s2.mkt.why) : '';
      whyEl.textContent = why;
      // only in the page while it says something (the banner may already say it)
      if (!why) whyEl.remove();
      else if (whyEl.parentNode !== wrap) wrap.insertBefore(whyEl, caps.nextSibling);
    };
    syncHead();
    const it = pickedItem();
    if (!it) {
      pick = null;
      const offer = sellable(st);
      if (!offer.length) { wrap.append(h('p', 'econ-empty', 'Nothing to sell: Skill Books and clothing from your inventory show here.')); return wrap; }
      wrap.append(h('p', 'econ-mkt-hint', 'Pick a Skill Book or a clothing piece from your inventory.'));
      const grid = h('div', 'econ-mkt-pick allow-scroll');
      for (const o of offer) {
        const info = itemInfo(o.item.kind, { bound: o.item.bound });
        const b = h('button', 'econ-mkt-tile' + (o.ok ? '' : ' is-off'));
        b.type = 'button';
        b.setAttribute('data-item', String(o.item.id));
        b.setAttribute('data-kind', o.item.kind);
        b.style.setProperty('--econ-c', info.color);
        const ico = h('span', 'econ-ico');
        ico.innerHTML = iconFor(info);
        const t = h('span', 'econ-mkt-tile-t');
        t.append(h('strong', '', o.item.qty > 1 ? `${info.name} ×${o.item.qty}` : info.name));
        if (o.why) t.append(h('small', 'econ-mkt-tile-why', o.why));
        b.append(ico, t);
        if (o.ok) wirePress(b, () => choose(o.item));
        else { b.disabled = true; b.setAttribute('aria-disabled', 'true'); b.setAttribute('aria-label', `${info.name}: ${o.why}`); }
        grid.append(b);
      }
      wrap.append(grid);
      return wrap;
    }
    // the form for the picked item
    const info = itemInfo(it.kind);
    const band = bandFor(it.kind);
    let med = medianOf(it.kind);
    const defaultUnit = () => (band ? Math.min(band.max, Math.max(band.min, med || band.min)) : 0);
    if (!unitTouched) sellUnit = defaultUnit();
    sellQty = Math.max(1, Math.min(it.qty, sellQty));
    const form = h('div', 'econ-mkt-form');
    form.setAttribute('data-item', String(it.id));
    const { ico, name } = itemCell(it.kind, it.qty);
    const hd = h('div', 'econ-mkt-form-head');
    const back = h('button', 'econ-btn econ-mkt-back', 'Change');
    back.type = 'button';
    back.addEventListener('click', () => { pick = null; sellSig = ''; render(); });
    hd.append(ico, name, back);
    form.append(hd);
    if (it.qty > 1) {
      const qrow = h('div', 'econ-mkt-field');
      qrow.append(h('span', 'econ-mkt-lbl', 'Quantity'), stepper(it.qty, () => sellQty, (v) => { sellQty = v; syncLines(); }));
      form.append(qrow);
    }
    const prow = h('label', 'econ-mkt-field');
    const input = h('input', 'econ-mkt-unit');
    input.type = 'number';
    input.setAttribute('inputmode', 'numeric');
    input.setAttribute('min', String(band?.min ?? 1));
    input.setAttribute('max', String(band?.max ?? 1));
    input.setAttribute('step', '1');
    input.value = unitTouched ? sellRaw : String(sellUnit);
    // whole money units only: "15.5" or "1e3" is not taken (and not floored) but said
    input.addEventListener('input', () => {
      unitTouched = true;
      sellRaw = String(input.value ?? '');
      sellUnit = /^\d{1,9}$/.test(sellRaw.trim()) ? Number(sellRaw.trim()) : NaN;
      syncLines();
    });
    prow.append(h('span', 'econ-mkt-lbl', 'Price each'), input, h('span', 'econ-mkt-unit-m', moneyName));
    form.append(prow);
    form.append(h('small', 'econ-mkt-band', band ? `Allowed: ${moneyRange(band.min, band.max)} each` : ''));
    const medEl = h('small', 'econ-mkt-median');
    const medText = () => { medEl.textContent = med ? `Recent sales: median ${money(med)}` : 'Recent sales: none yet'; };
    medText();
    form.append(medEl);
    const lines = h('dl', 'econ-mkt-lines');
    const lineFee = h('dd', 'econ-mkt-fee');
    const lineTax = h('dd', 'econ-mkt-tax');
    const lineNet = h('dd', 'econ-mkt-net');
    lines.append(h('dt', '', 'Listing fee (now, not refunded)'), lineFee, h('dt', '', 'Sales tax (when it sells)'), lineTax, h('dt', '', 'You receive'), lineNet);
    form.append(lines);
    const bad = h('p', 'econ-mkt-bad');
    bad.hidden = true;
    form.append(bad);
    const listBtn = h('button', 'econ-btn econ-mkt-list-btn', 'List for sale');
    listBtn.type = 'button';
    listBtn.addEventListener('click', () => {
      if (listBtn.disabled) return;
      if (!client.canAct) { toast(OFFLINE_TEXT); return; }
      client.mktList(it.id, sellQty, sellUnit, { kind: it.kind, qty: sellQty, unit: sellUnit });
    });
    form.append(listBtn);
    function syncLines() {
      const l = sellLines(sellQty, sellUnit);
      const whole = Number.isInteger(sellUnit);
      const priceOk = whole && validPrice(it.kind, sellUnit);
      lineFee.textContent = priceOk ? money(l.fee) : '–';
      lineTax.textContent = priceOk ? money(l.tax) : '–';
      lineNet.textContent = priceOk ? money(l.net) : '–';
      const have = n0(client.state?.silver);
      let why = '';
      if (!whole) why = `Type the price in whole ${moneyName} (no decimals).`;
      else if (!priceOk) why = band ? `The price must be ${moneyRange(band.min, band.max)} each.` : 'This item cannot be sold.';
      else if (l.fee > have) why = `The listing fee is ${money(l.fee)}; you have ${money(have)}.`;
      bad.textContent = why;
      bad.hidden = !why;
      listBtn.disabled = !mode().list || !!why;
      listBtn.textContent = priceOk ? `List ${sellQty}× for ${money(sellQty * sellUnit)}` : 'List for sale';
    }
    syncLines();
    wrap.append(form);
    // a later state or page for the same pick (a median arriving or moving, caps, why, money, offline) patches this
    // form in place: the price field keeps its node, its focus and what was typed
    sellView = {
      pick: it.id,
      qty: it.qty,
      node: wrap,
      patch() {
        syncHead();
        const nm = medianOf(it.kind);
        if (nm !== med) { med = nm; medText(); }
        if (!unitTouched) {
          const u = defaultUnit();
          if (u !== sellUnit || input.value !== String(u)) { sellUnit = u; input.value = String(u); }
        }
        syncLines();
      },
    };
    return wrap;
  }
  function sellSignature() {
    const st = client.state;
    const it = pickedItem();
    const m = mode();
    return JSON.stringify([pick, it?.qty, (st?.items || []).map((i) => [i.id, i.qty, i.place, i.bound]), st?.mkt, st?.caps?.listingsLeft, st?.silver,
      m.list, m.line]);
  }

  // ---- My listings
  function renderMine() {
    const m = mode();
    const wrap = h('div', 'econ-mkt-mine');
    const data = client.mktMine({ peek: true });
    if (!data) { wrap.append(h('p', 'econ-empty', 'Loading your listings…')); return wrap; }
    wrap.append(h('p', 'econ-mkt-caps', `${data.open.length} of ${MARKET.maxOpen} open · listings left today: ${n0(client.state?.caps?.listingsLeft)}`));
    wrap.append(h('p', 'econ-mkt-kept', KEPT_TEXT));
    if (!data.open.length) wrap.append(h('p', 'econ-empty', 'You have no open listings.'));
    const list = h('ul', 'econ-mkt-list');
    for (const l of data.open) {
      const li = h('li', 'econ-mkt-row');
      li.setAttribute('data-listing', String(l.id));
      const { ico, name, q } = itemCell(l.kind, l.qtyLeft);
      const t = h('div', 'econ-mkt-t');
      const top = h('div', 'econ-mkt-l1');
      top.append(name, q);
      t.append(top, h('small', 'econ-mkt-l2', `${l.qtyLeft < l.qty ? `${l.qty - l.qtyLeft} of ${l.qty} sold · ` : ''}${leftText(l.expires, now())}`));
      const b = h('button', 'econ-btn is-warn econ-mkt-cancel', 'Cancel');
      b.type = 'button';
      b.disabled = !m.cancel;
      b.addEventListener('click', () => { if (!b.disabled) cancelDialog(l); });
      li.append(ico, t, moneyEl('econ-mkt-price', l.unit, { label: `${money(l.unit)} each` }), b);
      list.append(li);
    }
    if (data.open.length) wrap.append(list);
    if (data.recent.length) {
      wrap.append(h('div', 'econ-sec-title', 'Recently closed'));
      const rec = h('ul', 'econ-mkt-list is-recent');
      const STATE = { sold: 'Sold', expired: 'Expired: back in your inventory', cancelled: 'Cancelled', removed: 'Removed by staff' };
      for (const r of data.recent) {
        const li = h('li', 'econ-mkt-row is-' + r.state);
        const { ico, name, q } = itemCell(r.kind, r.qty);
        const t = h('div', 'econ-mkt-t');
        const top = h('div', 'econ-mkt-l1');
        top.append(name, q);
        t.append(top, h('small', 'econ-mkt-l2', r.closedAt == null ? STATE[r.state] : `${STATE[r.state]} · ${agoText(r.closedAt, now())}`));
        li.append(ico, t, moneyEl('econ-mkt-price', r.unit, { label: `${money(r.unit)} each` }));
        rec.append(li);
      }
      wrap.append(rec);
    }
    return wrap;
  }

  // ---- History
  function renderHist() {
    const wrap = h('div', 'econ-mkt-hist');
    const data = client.mktHistory(histPage, { peek: true });
    if (!data) { wrap.append(h('p', 'econ-empty', 'Loading your history…')); return wrap; }
    if (!data.rows.length) wrap.append(h('p', 'econ-empty', 'No sales or purchases yet.'));
    const list = h('ul', 'econ-mkt-list');
    for (const r of data.rows) {
      const li = h('li', 'econ-mkt-row is-' + r.side);
      const { ico, name, q } = itemCell(r.kind, r.qty);
      const t = h('div', 'econ-mkt-t');
      const top = h('div', 'econ-mkt-l1');
      top.append(name, q);
      const what = r.side === 'sale' ? `Sold at ${money(r.unit)} each · tax ${plain(r.tax)}` : `Bought at ${money(r.unit)} each`;
      t.append(top, h('small', 'econ-mkt-l2', `${what} · ${agoText(r.at, now())}`));
      const sum = r.side === 'sale' ? `+${plain(r.qty * r.unit - r.tax)}` : `−${plain(r.qty * r.unit)}`;
      li.append(ico, t, h('span', 'econ-mkt-price econ-mkt-' + r.side, sum));
      list.append(li);
    }
    if (data.rows.length) wrap.append(list);
    wrap.append(pager(data.page, data.total, (p) => { histPage = p; load(); render(); }));
    return wrap;
  }

  // ---- render
  function render() {
    if (!opened) return;
    const m = mode();
    for (const t of TABS) {
      const b = tabBtns[t.id];
      b.classList.toggle('is-on', t.id === tab);
      b.setAttribute('aria-selected', String(t.id === tab));
    }
    banner.textContent = m.line || '';
    banner.hidden = !m.line;
    lineBox.hidden = !m.line;
    // away from the board: the way there (the board's place on the map), only where the line says to walk there
    wayBtn.hidden = !(m.line === WALK_TEXT && typeof showWay === 'function');
    // the search: Buy tab only, with this holder's state
    search.hidden = !(tab === 'buy' && client.state);
    searchNote.textContent = searchLine(filter.found);
    searchNote.hidden = !filter.found;
    banner.classList.toggle('is-readonly', m.readonly);
    el.classList.toggle('is-trade', m.buy || m.cancel);
    const st = client.state;
    if (st) fillMoney(silverEl, st.silver, { label: `You have ${money(st.silver)}` });
    else { silverEl.replaceChildren(); silverEl.removeAttribute('aria-label'); silverEl.removeAttribute('title'); }
    if (tab === 'sell' && st) {
      // the same picked item still on screen: patched in place, never redrawn under the player's fingers
      const it = pickedItem();
      if (sellView && it && sellView.pick === it.id && sellView.qty === it.qty && sellView.node.parentNode === body) { sellView.patch(); return; }
      const sig = sellSignature();
      if (sig === sellSig && body.firstChild) return; // the item picker: unrelated state frames do not redraw it
      sellSig = sig;
    }
    sellView = null;
    press.cancel(); // a press on a node about to go never fires on its replacement
    let content;
    // no state: the socket is down, or another holder's state has not come yet (client.js resetIdentity)
    if (!st) content = h('p', 'econ-empty', client.connected ? NO_STATE_TEXT : 'Connecting to the campus server…');
    else if (tab === 'buy') content = renderBuy();
    else if (tab === 'sell') content = renderSell();
    else if (tab === 'mine') content = renderMine();
    else content = renderHist();
    body.replaceChildren(content);
  }

  // ---- answers
  function onPage(ev) {
    if (!opened) return;
    const d = ev?.data;
    // a page past the end (listings sold or ended since): show the last page that has rows
    if (tab === 'buy' && ev.key === queryKeyOf(buyQuery()) && d && !d.rows.length && d.page > 0 && d.total > 0) {
      buyPage = Math.max(0, Math.ceil(d.total / MARKET.pageSize) - 1);
      load();
      render();
      return;
    }
    // an answer to a query the window no longer shows (a filter clicked since) is cached, not drawn
    if (tab === 'buy' && ev.key !== queryKeyOf(buyQuery())) return;
    if (tab === 'buy' || tab === 'sell') render(); // the Sell form redraws only if its median changed (its signature)
  }
  function onHist(d) {
    if (!opened || tab !== 'hist') return;
    if (d.page !== histPage) return;
    if (!d.rows.length && d.page > 0 && d.total > 0) { histPage = Math.max(0, Math.ceil(d.total / MARKET.pageSize) - 1); load(); render(); return; }
    render();
  }
  function onResult(res) {
    const t = res?.action?.t || '';
    if (!t.startsWith('econ_mkt_')) return;
    if (t === 'econ_mkt_list' && res.ok) { pick = null; unitTouched = false; sellSig = ''; }
    if (res.ok || res.code === 'price_changed' || res.code === 'listing_gone') load(true);
    render();
  }

  function subscribe() {
    offs = [
      client.on('mkt_page', onPage),
      client.on('mkt_mine', () => { if (opened && tab === 'mine') render(); }),
      client.on('mkt_hist', onHist),
      client.on('mkt_sold', () => load(true)),
      client.on('state', () => { render(); buySync?.(); }),
      // the connection drops or comes back while a tab is open: banner, reasons and buttons follow at once
      // the socket closed: an action not answered by now is forgotten (never resent on the next socket), so a Buy or
      // Cancel dialog of the old socket closes; on the next one the open tab asks again (its reads died too)
      client.on('offline', () => { closeDialogs(); render(); }),
      client.on('online', () => { load(true); render(); }),
      client.on('cfg', (c) => { if (!c.on || c.market === 'off') close(); else render(); }),
      client.on('result', onResult),
    ];
  }
  function unsubscribe() {
    for (const off of offs) { try { off?.(); } catch {} }
    offs = [];
  }

  // another holder on this socket (sign-in, sign-out, a guest replaced or reset, an account switch): nothing of the
  // old one stays on screen. Its dialogs close, the Sell pick goes, and an open window asks again for the new one.
  function closeDialogs() {
    layers.close('econ-mkt-buy');
    layers.close('econ-mkt-cancel');
    buySync = null;
  }
  function onHolder() {
    closeDialogs();
    press.cancel();
    clearSearch(); // the last holder's search and what it found go too
    filter.cat = 'book';
    filter.dept = null;
    pick = null;
    sellQty = 1;
    sellUnit = 0;
    unitTouched = false;
    sellRaw = '';
    sellView = null;
    sellSig = '';
    buyPage = 0;
    histPage = 0;
    if (opened) { load(true); render(); }
  }
  const offHolder = client.on('holder', onHolder);

  function open(which) {
    if (which) tab = TABS.some((t) => t.id === which) ? which : tab;
    if (opened) { sellSig = ''; load(); render(); return; }
    if (layers.blocked) return; // the Declare window or a class mini-game is up (layers.js modalShowing)
    opened = true;
    sellSig = '';
    subscribe();
    layers.open(el, 'econ-market', () => { opened = false; unsubscribe(); press.cancel(); layers.close('econ-mkt-buy'); layers.close('econ-mkt-cancel'); });
    load(true);
    render();
    if (autoFocus()) tabBtns[tab].focus?.();
  }
  function close() {
    if (!opened) return;
    layers.close('econ-market');
    if (opened) { opened = false; unsubscribe(); press.cancel(); }
  }

  return {
    el,
    get isOpen() { return opened; },
    get tab() { return tab; },
    get listenerCount() { return offs.length; },
    open,
    close,
    toggle(which) { if (opened) close(); else open(which); },
    render,
    setTab,
    buyDialog,
    cancelDialog,
    choose,
    _: { body, banner, wayBtn, search, searchIn, searchX, searchNote, tabBtns, press, filter, setSearch, get buyPage() { return buyPage; }, set buyPage(v) { buyPage = v; } },
    dispose() { close(); closeDialogs(); clearSearch(); press.cancel(); unsubscribe(); offHolder?.(); },
  };
}
