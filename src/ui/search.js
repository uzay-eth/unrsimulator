// Type-ahead place search box: input + result list. Used in the HUD (dropdown) and in the full map (side panel).
import { h, isolateKeys } from './util.js';
import { ICONS } from './icons.js';
import { kindColor, kindLabel, isCampusPlace, isClassPlace, partitionSearchRows, placeTier, prepSearch, runSearchRows } from './places.js';

/**
 * opts: { places, limit, placeholder, className, onPick(place), onActive(place), onEscape(), onFocus(), onBlur(),
 *         showAll, groupOffCampus, partition }
 * `partition` (full map only): the places.js ctx ({ campusPoly, buildingsById, departmentPlaces,
 * activeQuestPlace }) or a function returning it. With `groupOffCampus`, an empty query lists campus places
 * first and collapses off-campus POIs behind a toggle row; any query searches everything, campus first on
 * equal score. Without them the HUD dropdown behaves exactly as before.
 */
export function createSearch(opts) {
  const entries = prepSearch(opts.places);
  const root = h('div', 'search ' + (opts.className || ''));
  const field = h('label', 'search-field');
  const icon = h('span', 'search-icon'); icon.innerHTML = ICONS.search;
  const input = h('input', 'search-input');
  input.type = 'search'; input.placeholder = opts.placeholder || 'Search buildings and places'; input.autocomplete = 'off';
  input.spellcheck = false; input.setAttribute('autocapitalize', 'off'); input.setAttribute('aria-label', 'Search places');
  input.enterKeyHint = 'go';
  const key = h('kbd', 'search-key', '/');
  field.append(icon, input, key);
  const list = h('ul', 'search-list allow-scroll'); list.setAttribute('role', 'listbox');
  const empty = h('div', 'search-empty');
  root.append(field, list, empty);
  isolateKeys(input);

  let rows = [], results = [], active = -1;
  let lastMX = NaN, lastMY = NaN;
  // off-campus collapse (full map): how many off-campus rows are hidden behind the toggle, and where the
  // toggle row sits in the rendered list (after the campus rows when expanded, at the end when collapsed)
  let offExpanded = false, offCount = 0, toggleAt = -1;

  const markEnabled = () => typeof opts.onMark === 'function' && (!opts.canMark || opts.canMark());
  const partitionCtx = () => (typeof opts.partition === 'function' ? opts.partition() : opts.partition) || null;
  const grouping = () => !!opts.groupOffCampus && !!partitionCtx() && !input.value.trim() && offCount > 0;

  function mkToggle() {
    const li = h('li', 'search-offcampus-li');
    const b = h('button', 'search-offcampus-toggle');
    b.type = 'button';
    b.setAttribute('aria-expanded', offExpanded ? 'true' : 'false');
    const label = h('span', 'search-offcampus-label', offExpanded ? 'Hide off-campus places' : 'Show off-campus places');
    const count = h('span', 'search-offcampus-count', `(${offCount})`);
    b.append(label, count);
    b.addEventListener('click', (e) => { e.stopPropagation(); offExpanded = !offExpanded; refresh(); });
    li.append(b);
    return li;
  }

  function render() {
    list.textContent = '';
    const canPin = markEnabled();
    const part = partitionCtx();
    const grouped = grouping();
    results.forEach((p, i) => {
      if (grouped && i === toggleAt) list.appendChild(mkToggle());
      const li = h('li', 'search-item' + (i === active ? ' is-active' : ''));
      li.setAttribute('role', 'option');
      li.dataset.ri = String(i);
      const dot = h('span', 'kind-dot'); dot.style.background = kindColor(p.kind);
      const name = h('span', 'search-name'); name.append(h('span', 'search-main', p.name));
      if (rows[i] && rows[i].aka) name.append(h('span', 'search-aka', 'also called ' + rows[i].aka));
      if (part) {
        const tier = placeTier(p, part);
        if (tier === 0) name.append(h('span', 'search-badge is-quest', 'Quest'));
        else if (isClassPlace(p, part)) name.append(h('span', 'search-badge', 'Class'));
      }
      const kind = h('span', 'search-kind', kindLabel(p.kind));
      li.append(dot, name, kind);
      if (canPin) {
        const markBtn = h('button', 'search-pin', 'Target');
        markBtn.type = 'button';
        markBtn.title = 'Set navigation target';
        markBtn.setAttribute('aria-label', 'Set target: ' + p.name);
        markBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
        markBtn.addEventListener('click', (e) => { e.stopPropagation(); opts.onMark(p); });
        li.append(markBtn);
      }
      li.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse') return;
        if (e.clientX === lastMX && e.clientY === lastMY) return;
        lastMX = e.clientX; lastMY = e.clientY;
        if (active !== i) setActive(i, false);
      });
      li.addEventListener('click', () => pick(p));
      list.appendChild(li);
    });
    if (grouped && toggleAt >= results.length) list.appendChild(mkToggle());
    const q = input.value.trim();
    empty.textContent = results.length ? '' : (q ? 'No places match "' + q + '"' : '');
    root.classList.toggle('has-results', results.length > 0 || !!q);
  }
  function setActive(i, scroll = true) {
    active = i;
    for (const li of list.children) {
      if (li.classList.contains('search-offcampus-li')) continue;
      li.classList.toggle('is-active', Number(li.dataset.ri) === i);
    }
    if (i >= 0 && scroll) {
      const li = [...list.children].find((c) => Number(c.dataset.ri) === i);
      if (li && li.scrollIntoView) li.scrollIntoView({ block: 'nearest' });
    }
    if (i >= 0 && opts.onActive) opts.onActive(results[i]);
  }
  function refresh() {
    const q = input.value.trim();
    const part = partitionCtx();
    if (opts.groupOffCampus && part) {
      const p = partitionSearchRows(entries, q, opts.limit || 8, part, offExpanded);
      rows = p.rows;
      results = rows.map((r) => r.place);
      offCount = p.offCount;
      toggleAt = q ? -1 : (offExpanded ? p.campusCount : results.length);
    } else {
      rows = (q || opts.showAll) ? runSearchRows(entries, q, opts.limit || 8) : [];
      results = rows.map((r) => r.place);
      offCount = 0; toggleAt = -1;
    }
    active = ((!markEnabled() || q) && results.length) ? 0 : -1;
    render();
    if (active === 0 && q && opts.onActive) opts.onActive(results[0]);
  }
  function pick(p) {
    if (!p) return;
    if (opts.onPick) opts.onPick(p);
  }

  // keep focus (and the list) while the mouse presses inside the list, e.g. on the scrollbar
  list.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') e.preventDefault(); });
  list.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { lastMX = e.clientX; lastMY = e.clientY; } });
  input.addEventListener('input', refresh);
  input.addEventListener('focus', () => { root.classList.add('is-focused'); refresh(); if (opts.onFocus) opts.onFocus(); });
  input.addEventListener('blur', () => {
    // keep the list open long enough for a click on a result to land
    setTimeout(() => { if (document.activeElement !== input) { root.classList.remove('is-focused'); if (opts.onBlur) opts.onBlur(); } }, 150);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (results.length) setActive((active + 1) % results.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (results.length) setActive(active <= 0 ? results.length - 1 : active - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(results[Math.max(0, active)]); }
    else if (e.key === 'Escape') { e.preventDefault(); if (input.value && opts.clearOnEscape) { input.value = ''; refresh(); } else { input.blur(); if (opts.onEscape) opts.onEscape(); } }
  });

  return {
    el: root, input,
    focus() { input.focus({ preventScroll: true }); input.select(); },
    blur() { input.blur(); },
    clear() { input.value = ''; rows = []; results = []; active = -1; offExpanded = false; offCount = 0; toggleAt = -1; render(); },
    refresh,
  };
}
