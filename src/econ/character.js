// Character page sections: the degree plan (econ-plan, order 15) and the wear slots (econ-wear, order 20).
// Registered through api.mmo.character.registerSection when MENU's API exists; otherwise the same fallback YEAR uses
// (src/year/academics/character-slot.js): a section injected into [data-win="character"] .mmo-win-body.
import { h } from '../ui/util.js';
import { itemInfo, planModel, wornBySlot, WEAR_SLOTS } from './model.js';
import { iconFor } from './inventory.js';

export function renderWear(container, { state, onUnwear }) {
  container.replaceChildren();
  const wrap = h('div', 'econ-wear');
  wrap.append(h('div', 'econ-sec-title', 'Wearing'));
  const row = h('div', 'econ-wear-row');
  const worn = wornBySlot(state);
  for (const w of WEAR_SLOTS) {
    const it = worn[w.id] || null;
    const b = h('button', 'econ-wear-slot' + (w.later ? ' is-later' : '') + (it ? ' is-worn' : ''));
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

export function renderPlan(container, { year, state, onEnrol, onDrop }) {
  container.replaceChildren();
  const m = planModel(year, state);
  if (!m) return null;
  const wrap = h('div', 'econ-plan');
  const head = h('div', 'econ-sec-title econ-plan-head', m.header);
  wrap.append(head);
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
  const row = h('div', 'econ-course is-' + r.status);
  row.setAttribute('data-course', r.courseId);
  const t = h('div', 'econ-course-t');
  t.append(h('strong', '', r.code), h('span', '', r.title));
  row.append(t);
  const side = h('div', 'econ-course-s');
  if (r.status === 'done') side.append(h('span', 'econ-tag is-done', 'Done'));
  else if (r.status === 'elective') side.append(h('span', 'econ-tag', 'Elective'));
  else if (r.status === 'enrolled') {
    const info = r.grandfathered ? 'No pass needed' : `${r.sessionsLeft} session${r.sessionsLeft === 1 ? '' : 's'} left · ${r.passes} pass${r.passes === 1 ? '' : 'es'}`;
    side.append(h('small', 'econ-course-info', info));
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
      side.append(h('small', 'econ-course-why', r.reason));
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
