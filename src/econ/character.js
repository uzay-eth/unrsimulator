// Character page sections: the degree plan (econ-plan, order 15) and the wear slots (econ-wear, order 20).
// Registered through api.mmo.character.registerSection when MENU's API exists; otherwise the same fallback YEAR uses
// (src/year/academics/character-slot.js): a section injected into [data-win="character"] .mmo-win-body.
import { h } from '../ui/util.js';
import { BOOK_LOOP_TEXT } from '../../shared/econ.js';
import { coursesModel, itemInfo, planModel, wornBySlot, WEAR_SLOTS } from './model.js';
import { WEAR_SLOT_LABEL } from '../../shared/econ-season.js'; // WARDROBE: the label of a slot this page does not list
import { iconFor } from './inventory.js';
import { bookBar } from './books.js';

export function renderWear(container, { state, onUnwear }) {
  container.replaceChildren();
  const wrap = h('div', 'econ-wear');
  wrap.append(h('div', 'econ-sec-title', 'Wearing'));
  const row = h('div', 'econ-wear-row');
  const worn = wornBySlot(state);
  // WARDROBE: a piece worn in a slot this page does not offer (a hat, gloves: worn from the Bag in a build that has the
  // wear slots there) still shows here with its take-off, so it is never stuck on in a build that does not.
  const extra = Object.keys(worn).filter((id) => !WEAR_SLOTS.some((w) => w.id === id)).map((id) => ({ id, label: WEAR_SLOT_LABEL[id] || id }));
  for (const w of [...WEAR_SLOTS, ...extra]) {
    const it = worn[w.id] || null;
    const b = h('button', 'econ-wear-slot' + (w.later && !it ? ' is-later' : '') + (it ? ' is-worn' : ''));
    b.type = 'button';
    b.setAttribute('data-econ-wear', w.id);
    const ico = h('span', 'econ-ico');
    if (it) {
      const info = itemInfo(it.kind);
      b.style.setProperty('--econ-c', info.color);
      ico.innerHTML = iconFor(info);
      b.append(ico, h('span', 'econ-wear-l', w.label), h('small', 'econ-wear-n', info.name));
      b.title = `${info.name}: tap to take off`;
      b.setAttribute('aria-label', `${w.label}: ${info.name}. Take off`);
      b.addEventListener('click', () => onUnwear?.(w.id));
    } else {
      ico.innerHTML = iconFor({ category: 'wear', wearSlot: w.id });
      b.append(ico, h('span', 'econ-wear-l', w.label), h('small', 'econ-wear-n', w.later ? 'Coming later' : 'Your own look'));
      b.setAttribute('aria-label', `${w.label}: ${w.later ? 'coming later' : 'nothing worn'}`);
      if (w.later) b.disabled = true;
    }
    row.append(b);
  }
  wrap.append(row);
  wrap.append(h('small', 'econ-wear-hint', 'Drag a piece from the inventory here, or right-click it (long-press on a phone) to wear it.'));
  container.append(wrap);
}

/** A player with no major: the rule, then a bar per course the server lists, then the courses passed. */
function renderCourses(container, m) {
  const wrap = h('div', 'econ-plan is-courses');
  wrap.append(h('div', 'econ-sec-title econ-plan-head', m.header));
  wrap.append(h('p', 'econ-plan-loop', BOOK_LOOP_TEXT));
  const blk = h('div', 'econ-blk');
  for (const r of m.rows) {
    const row = h('div', 'econ-course is-books' + (r.target ? '' : ' is-dim'));
    row.setAttribute('data-course', r.courseId);
    const t = h('div', 'econ-course-t');
    t.append(h('strong', '', r.code), h('span', '', r.title));
    if (r.reason) t.append(h('small', 'econ-course-why', r.reason));
    row.append(t, booksSide(r));
    blk.append(row);
  }
  for (const r of m.passed) {
    const row = h('div', 'econ-course is-done');
    row.setAttribute('data-course', r.courseId);
    const t = h('div', 'econ-course-t');
    t.append(h('strong', '', r.code), h('span', '', r.title));
    const side = h('div', 'econ-course-s');
    side.append(h('span', 'econ-tag is-done', 'Passed'));
    row.append(t, side);
    blk.append(row);
  }
  wrap.append(blk);
  container.append(wrap);
  return m;
}

/** "Books read 7 / 20" with its bar. */
function booksSide(r) {
  const side = h('div', 'econ-course-s econ-course-books');
  side.append(h('small', 'econ-course-info', `Books read ${r.books} / ${r.per}`), bookBar(r.books, r.per, `${r.code}: books read`));
  return side;
}

export function renderPlan(container, { year, state, onEnrol, onDrop }) {
  container.replaceChildren();
  const m = planModel(year, state);
  if (!m) {
    const cm = year?.department ? null : coursesModel(year, state);
    return cm ? renderCourses(container, cm) : null;
  }
  const wrap = h('div', 'econ-plan');
  const head = h('div', 'econ-sec-title econ-plan-head', m.header);
  wrap.append(head);
  if (m.hasBooks) wrap.append(h('p', 'econ-plan-loop', BOOK_LOOP_TEXT));
  const bar = h('div', 'econ-plan-bar');
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-label', 'Plan courses');
  bar.setAttribute('aria-valuenow', String(m.planCompleted));
  bar.setAttribute('aria-valuemax', String(m.planTotal));
  const fill = h('i');
  fill.style.width = ((m.planCompleted / m.planTotal) * 100).toFixed(1) + '%';
  bar.append(fill);
  wrap.append(bar);
  wrap.append(h('small', 'econ-plan-load', `Enrolled: ${m.load} of 4 courses`));
  for (const b of m.blocks) {
    const blk = h('div', 'econ-blk' + (b.done ? ' is-done' : ''));
    blk.setAttribute('data-block', b.id);
    const bh = h('div', 'econ-blk-head');
    bh.append(h('strong', '', b.label), h('span', 'econ-blk-n', b.done ? 'Done' : `${b.filled} / ${b.need}${b.kind === 'one' ? ' (choose one)' : ''}`));
    blk.append(bh);
    for (const r of b.rows) blk.append(courseRow(r, { onEnrol, onDrop }));
    wrap.append(blk);
  }
  if (m.electivesEnrolled.length) {
    const blk = h('div', 'econ-blk');
    blk.append(h('div', 'econ-blk-head', 'Electives (enrolled)'));
    for (const r of m.electivesEnrolled) blk.append(courseRow(r, { onEnrol, onDrop }));
    wrap.append(blk);
  }
  if (m.otherBooks.length) {
    const blk = h('div', 'econ-blk');
    blk.append(h('div', 'econ-blk-head', 'Other courses with books read'));
    for (const r of m.otherBooks) blk.append(courseRow(r, { onEnrol, onDrop }));
    wrap.append(blk);
  }
  if (m.electiveNeed > 0) {
    const doneEl = Math.min(m.electiveNeed, m.electives.length);
    wrap.append(h('small', 'econ-plan-el', `Electives: ${doneEl} of ${m.electiveNeed} courses (${doneEl * 3} / ${m.electiveNeed * 3} cr toward ${m.creditsTarget} cr)`));
  } else if (m.electives.length) {
    wrap.append(h('small', 'econ-plan-el', `Electives finished: ${m.electives.length}`));
  }
  container.append(wrap);
  return m;
}

function courseRow(r, { onEnrol, onDrop }) {
  const row = h('div', 'econ-course is-' + r.status + (r.dim ? ' is-books is-dim' : r.status === 'enrolled' && r.books != null ? ' is-books' : ''));
  row.setAttribute('data-course', r.courseId);
  const t = h('div', 'econ-course-t');
  t.append(h('strong', '', r.code), h('span', '', r.title));
  if (r.dim) t.append(h('small', 'econ-course-why', r.dim));
  row.append(t);
  // a course with books read and no book to take now: its bar, dimmed (the Enrol button stays under it)
  if (r.dim) row.append(booksSide(r));
  const side = h('div', 'econ-course-s');
  if (r.status === 'done') side.append(h('span', 'econ-tag is-done', 'Passed'));
  else if (r.status === 'elective') side.append(h('span', 'econ-tag', 'Passed · elective'));
  else if (r.status === 'enrolled') {
    if (r.books != null) row.append(booksSide(r));
    const b = h('button', 'econ-btn econ-drop', 'Drop');
    b.type = 'button';
    b.addEventListener('click', () => onDrop?.(r.courseId));
    side.append(b);
  } else {
    const b = h('button', 'econ-btn econ-enrol', 'Enrol');
    b.type = 'button';
    if (r.status === 'open') b.addEventListener('click', () => onEnrol?.(r.courseId));
    else {
      b.disabled = true;
      b.title = r.reason;
      if (!r.dim) side.append(h('small', 'econ-course-why', r.reason));
    }
    side.append(b);
  }
  if (r.note) t.append(h('small', 'econ-course-note', r.note));
  row.append(side);
  return row;
}

/**
 * Keeps both sections mounted wherever the Character page draws them. sections: [{ id, order, cls, label, render(el) }];
 * a section whose render returns false is hidden.
 */
export function mountCharacterSections({ api, sections, doc = document }) {
  const mounted = new Map(); // id -> Set(container)
  const draw = (sec, el) => {
    const shown = sec.render(el) !== false;
    el.hidden = !shown;
  };
  const unregs = [];
  const reg = api.mmo?.character?.registerSection;
  if (typeof reg === 'function') {
    for (const sec of sections) {
      mounted.set(sec.id, new Set());
      unregs.push(reg.call(api.mmo.character, {
        id: sec.id,
        order: sec.order,
        render(container) {
          const host = h('section', sec.cls);
          host.setAttribute('aria-label', sec.label);
          container.append(host);
          mounted.get(sec.id).add(host);
          draw(sec, host);
          return () => mounted.get(sec.id)?.delete(host);
        },
      }));
    }
  }

  // fallback (before MENU's registerSection lands): inject after YEAR's academic record, before the stats grid
  function inject() {
    if (typeof reg === 'function') return;
    const win = doc.querySelector?.('[data-win="character"]');
    const body = win?.querySelector?.('.mmo-win-body');
    if (!body) return;
    let after = body.querySelector('.yr-acad-host, [data-slot="year-character"]');
    for (const sec of sections) {
      let host = body.querySelector('.' + sec.cls);
      if (!host) {
        host = h('section', sec.cls);
        host.setAttribute('aria-label', sec.label);
        const ref = after ? after.nextSibling : body.querySelector('.mmo-grid');
        if (ref) body.insertBefore(host, ref);
        else body.append(host);
        if (!mounted.has(sec.id)) mounted.set(sec.id, new Set());
        mounted.get(sec.id).add(host);
        draw(sec, host);
      }
      after = host;
    }
  }
  let obs = null;
  if (typeof reg !== 'function' && typeof MutationObserver !== 'undefined') {
    obs = new MutationObserver(() => inject());
    const target = doc.getElementById?.('ui') || doc.body;
    if (target) obs.observe(target, { childList: true, subtree: true });
  }
  inject();

  function refresh() {
    for (const sec of sections) {
      for (const el of [...(mounted.get(sec.id) || [])]) {
        if (!el.isConnected) { mounted.get(sec.id).delete(el); continue; }
        draw(sec, el);
      }
    }
  }
  return {
    refresh,
    inject,
    dispose() {
      obs?.disconnect();
      for (const u of unregs) { try { u?.(); } catch {} }
      for (const set of mounted.values()) for (const el of set) el.remove?.();
      mounted.clear();
    },
  };
}
