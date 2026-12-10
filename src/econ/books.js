// Skill Books count toward courses: 20 books read for a course pass it (+3 credits). This file holds what the Read
// dialog, the tooltips and the bars need: which courses a book can be read for now (the same list and order the server
// uses, shared/econ.js bookTargets), the dialog itself, and the text of a read's answer.
//
// Fail closed: until this holder's econ_state with the bar list has come and YEAR names the holder, there are no
// targets and no Read button (the dialog says the save is loading). A target is offered only when the server's own bar
// list marks that course readable now (econ_state.courses[].target); the client's catalogue order only sorts them.
// A passed course's toast names only what the server's answer to that read says it paid.
// Two kinds of Skill Book: a course book (book.<courseId>) counts for its own course only, so its dialog has no choice:
// it reads for that course, or says why not (passed, prerequisite, not on the plan, plan full, not offered) and where
// the book can go instead. A department book (book.<deptId>) is a wildcard for any readable course of its department
// and keeps the course chooser.
import { h } from '../ui/util.js';
import { coursesForDepartment, courseById, departmentById } from '../../shared/academics.js';
import {
  BOOKS_PER_COURSE, BOOK_SELL_HINT, COUNTER, MAX_ENROLLED, bookTargets, courseBookRefusal, courseBookRefusalText, courseOfBook, defaultBookTarget,
  itemById, noCourseText,
} from '../../shared/econ.js';
import { courseBookCode, courseCode } from './model.js';
import { money } from './money.js';
import { errorText, planFullText } from './errors.js';
import { booksNeed } from '../firstclass/screens.js';

/** YEAR's side of a target choice: declared or not, the courses passed, the catalogue. null until YEAR names the holder. */
export function yearView(year) {
  const ys = year && typeof year.getState === 'function' ? year.getState() : null;
  if (!ys || !ys.online || !ys.serverAuthoritative) return null;
  const credits120 = typeof ys.credits120 === 'boolean' ? ys.credits120 : year.credits120Active === true;
  // FIRST_CLASS: YEAR's parsed year_cfg.firstClass (its course passes at its own number); only while the switch is on
  const firstClass = year.firstClass || ys.firstClass || null;
  return {
    declared: !!departmentById(ys.department),
    deptId: departmentById(ys.department)?.id || null,
    completed: Array.isArray(ys.coursesCompleted) ? ys.coursesCompleted.slice() : [],
    credits120,
    ...(firstClass ? { firstClass } : {}),
  };
}

/** "NURS 101 · Books read 7 / 20", or with `next`: "NURS 101 · Books read 7 → 8 / 20". */
export function barText(code, books, per = BOOKS_PER_COURSE, next = null) {
  return `${code} · Books read ${books}${next != null ? ' → ' + next : ''} / ${per}`;
}

/**
 * The courses a Skill Book of `deptId` can be read for now.
 * -> { ready: false } before the state or YEAR; else { ready: true, targets: [{ courseId, code, title, books, per }],
 *    def (the default pick, or null), closest (the default has more books read than every other course the server
 *    would weigh), allPassed (every course of the department is passed), planFull (declared, 4 courses, none of this
 *    department, and a course of it still to pass) }.
 */
export function readTargets(state, yv, deptId) {
  if (!state || state.books !== true || !yv || !departmentById(deptId)) return { ready: false, targets: [], def: null, closest: false, allPassed: false, planFull: false };
  const opts = { credits120: yv.credits120 };
  const per = state.booksPerCourse || BOOKS_PER_COURSE;
  const readable = new Set((state.courses || []).filter((c) => c.target).map((c) => c.courseId));
  const enrolled = (state.enrol || []).map((e) => e.courseId);
  const list = coursesForDepartment(deptId, opts);
  const allPassed = list.length > 0 && list.every((c) => yv.completed.includes(c.id));
  const all = bookTargets({ list, declared: yv.declared, enrolled, completed: yv.completed, progress: state.progress });
  const targets = all.filter((t) => !t.full && readable.has(t.courseId)).map((t) => {
    const need = booksNeed(t.courseId, yv.firstClass, per);
    return {
      courseId: t.courseId,
      code: courseCode(t.courseId, opts),
      title: courseById(t.courseId, opts)?.title || t.courseId,
      books: Math.min(need, t.books),
      per: need,
    };
  });
  const pick = defaultBookTarget(targets.map((t) => ({ ...t, full: t.books >= t.per })));
  return {
    ready: true,
    targets,
    def: pick ? targets.find((t) => t.courseId === pick.courseId) : null,
    // never on a tie: then the pick comes from the tier and the course id, not from being nearer to passing
    closest: !!pick && targets.length > 1 && all.every((t) => t.courseId === pick.courseId || t.full || t.books < pick.books),
    allPassed,
    planFull: !targets.length && !allPassed && yv.declared && enrolled.length >= MAX_ENROLLED,
  };
}

/**
 * A course book now: { ready, courseId, code, title, books, per, readable, reason }. Not ready (no reading, no reason)
 * until this holder's state with the bar list and YEAR's view have come. readable: the server's own bar list marks the
 * course readable now; reason: why not (shared courseBookRefusal, from the plan and the passed courses), or null when
 * the bar list says no without a rule to name (the text then says only that it cannot be read now).
 */
export function courseBookView(state, yv, kind) {
  const courseId = courseOfBook(kind);
  if (!courseId) return null;
  const opts = { credits120: yv?.credits120 };
  const course = yv ? courseById(courseId, opts) : null;
  // the code as the rest of the game shows it for the catalogue the server runs; before YEAR, the book's own name's
  const code = course ? courseCode(courseId, opts) : courseBookCode(itemById(kind));
  const title = course?.title || courseById(courseId, { credits120: true })?.title || '';
  const out = { ready: false, courseId, code, title, books: 0, per: BOOKS_PER_COURSE, readable: false, reason: null };
  if (!state || state.books !== true || !yv) return out;
  const per = booksNeed(courseId, yv.firstClass, state.booksPerCourse || BOOKS_PER_COURSE);
  const bar = (state.courses || []).find((c) => c.courseId === courseId);
  const books = Math.min(per, Number(bar?.books ?? state.progress?.[courseId]) || 0);
  const enrolled = (state.enrol || []).map((e) => e.courseId);
  const reason = courseBookRefusal({ course, completed: yv.completed, declared: yv.declared, enrolled });
  const readable = !reason && bar?.target === true && books < per;
  return { ...out, ready: true, books, per, readable, reason: readable ? null : reason };
}

/** Why a course book cannot be read now, and where it can go: the counter or the Market, or (bound) that it stays. */
export function courseBookWhyText(v, { bound = false } = {}) {
  if (!v) return null;
  const text = courseBookRefusalText(v.reason, v.courseId);
  return bound ? text.replace(BOOK_SELL_HINT, BOUND_HINT) : text;
}

/** Why a book has no course now (the Read dialog's text): every course passed, a full plan, or the general rule. */
export function noTargetText(deptId, { planFull = false, bound = false, allPassed = false } = {}) {
  const d = departmentById(deptId);
  if (allPassed) {
    return `You have passed every ${d ? d.name + ' ' : ''}course. ${bound ? 'This book is bound to you, so it cannot be sold.' : 'You can sell this book at the bookstore counter in the Joe.'}`;
  }
  if (planFull) return planFullText(deptId);
  if (!bound) return noCourseText(deptId);
  return `Enrol in a ${d ? d.name : 'matching'} course to read this. It is bound to you, so it cannot be sold.`;
}

/** Where a book with no course can go: the counter, with its price and daily limit. */
export const COUNTER_HINT = `Sell at the bookstore counter in the Joe: ${money(COUNTER.bookPrice)} (${COUNTER.dailyBooks} a day)`;
/** Said for a bound book wherever selling is offered. */
export const BOUND_HINT = 'Bound to you: it cannot be sold.';

/**
 * The tooltip's lines about a book now. A course book: its course, the books read x / 20, then "Read for <course>" or
 * why it cannot be read with where it can go. A department book: a wildcard for its department, its default course's
 * bar, or the counter (or, bound, that it stays). [] before the state (only the course a course book is for).
 */
export function bookLines(state, yv, it) {
  const kind = typeof it === 'string' ? it : it?.kind;
  const bound = typeof it === 'object' && (it?.bound === true);
  const v = courseBookView(state, yv, kind);
  if (v) {
    const lines = [{ cls: 'course', text: `${v.code}${v.title ? ' · ' + v.title : ''}` }];
    if (!v.ready) return lines;
    lines.push({ cls: 'bar', text: `Books read ${v.books} / ${v.per}` });
    lines.push(v.readable ? { cls: 'read', text: `Read for ${v.code}` } : { cls: 'why', text: courseBookWhyText(v, { bound }) });
    return lines;
  }
  const deptId = itemById(kind)?.deptId;
  const r = readTargets(state, yv, deptId);
  if (!r.ready) return [];
  if (r.def) return [{ cls: 'bar', text: barText(r.def.code, r.def.books, r.def.per) }];
  return [{ cls: 'why', text: bound ? BOUND_HINT : COUNTER_HINT }];
}

/** The tooltip's line about where a book goes now (bookLines joined), or null. */
export function bookHint(state, yv, it) {
  const lines = bookLines(state, yv, it);
  return lines.length ? lines.map((l) => l.text).join(' · ') : null;
}

/** What a passed course paid, from its entry in the server's answer only: nothing it does not state is named. */
function paidFor(c) {
  const n = (v) => (Number.isInteger(v) && v > 0 ? v : 0);
  const credits = n(c.credits), xp = n(c.xp), silver = n(c.reward?.silver), boxes = n(c.reward?.boxes);
  return [
    credits && `+${credits} credit${credits === 1 ? '' : 's'}`,
    xp && `+${xp} XP`,
    silver && `+${money(silver)}`,
    boxes && `+${boxes} ${itemById('box.wear').name}${boxes === 1 ? '' : 'es'}`,
  ].filter(Boolean);
}

/** The toast after a read: the bar as it is now, and each course it passed with what that paid. */
export function readResultText(res, opts) {
  const lines = [];
  const per = Number.isInteger(res?.booksPerCourse) && res.booksPerCourse > 0 ? res.booksPerCourse : booksNeed(res?.courseId, opts?.firstClass, BOOKS_PER_COURSE);
  const done = Array.isArray(res?.completed) ? res.completed.filter((c) => c && typeof c === 'object' && typeof c.courseId === 'string') : [];
  const passed = new Set(done.map((c) => c.courseId));
  if (typeof res?.courseId === 'string' && Number.isInteger(res.books) && !passed.has(res.courseId)) {
    lines.push(barText(courseCode(res.courseId, opts), res.books, per) + '.');
  }
  for (const c of done) {
    const paid = paidFor(c);
    lines.push(`Course passed${paid.length ? ': ' + paid.join(', ') : ''} (${courseCode(c.courseId, opts)}).`);
  }
  return lines.join(' ') || null;
}

/** "+3 NURS 101 Skill Books. Read them to fill your NURS 101 bar." plus the plan line when the lesson enrolled it. */
export function lessonBooksText(g, opts, n = 3) {
  const it = itemById(g?.kind);
  const d = departmentById(it?.deptId) || departmentById(courseById(g?.courseId, opts)?.deptId);
  // the books' own name, as the Bag shows them: a course book's ("NURS 101 Skill Books"), or a department book's
  const head = it?.category === 'book' ? `+${n} ${it.name}s.` : `+${n} ${d ? d.short + ' ' : ''}Skill Books.`;
  const course = g?.courseId ? courseCode(g.courseId, opts) : null;
  const fill = course ? ` Read them to fill your ${course} bar.` : '';
  const plan = g?.enrolled ? ` ${courseCode(g.enrolled, opts)} is on your degree plan now.` : '';
  return head + fill + plan;
}

/** A progress bar: `books` of `per`, with an accessible name. */
export function bookBar(books, per = BOOKS_PER_COURSE, label = 'Books read') {
  const bar = h('div', 'econ-bookbar');
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-label', label);
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', String(per));
  bar.setAttribute('aria-valuenow', String(books));
  const fill = h('i');
  fill.style.width = ((Math.max(0, Math.min(per, books)) / per) * 100).toFixed(1) + '%';
  bar.append(fill);
  return bar;
}

export const READ_DIALOG_ID = 'econ-read';

/**
 * The Read dialog. open(item, recheck): `recheck()` returns the item as the player still sees it (or null). Read sends
 * econ_read once per confirm, for the course shown, after checking again that the book is there and the course still
 * takes it. onShowJoe: a book with no course offers the way to the Joe's counter (the guide pin).
 */
export function createReader({ client, layers, year, toast = () => {}, autoFocus = () => true, guardOnline = () => true, sent = (r) => r, onShowJoe = null } = {}) {
  let openFor = null; // the item id the dialog was opened for

  function close() { if (openFor != null) layers.close(READ_DIALOG_ID); openFor = null; }

  function open(it, recheck = () => it) {
    const info = itemById(it?.kind);
    if (!info || info.category !== 'book') return null;
    if (typeof info.courseId === 'string') return openCourse(it, info, recheck);
    const deptId = info.deptId;
    const dept = departmentById(deptId);
    const r = readTargets(client.state, yearView(year), deptId);
    if (openFor != null) layers.close(READ_DIALOG_ID);
    const d = h('section', 'mmo-win econ-confirm econ-read');
    d.setAttribute('data-win', READ_DIALOG_ID);
    d.setAttribute('role', 'dialog');
    d.setAttribute('aria-label', `Read ${info.name}`);
    const hd = h('header', 'mmo-win-head');
    hd.append(h('h2', 'mmo-win-title', `Read ${info.name}`));
    const bd = h('div', 'mmo-win-body');
    const row = h('div', 'econ-confirm-acts');
    const cancel = h('button', 'econ-btn econ-cancel', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', () => close());
    let choice = r.def ? r.def.courseId : null;
    let ok = null;
    if (!r.ready) {
      bd.append(h('p', 'mmo-p econ-confirm-text', 'Loading your save…'));
      cancel.textContent = 'Close';
      row.append(cancel);
    } else if (!r.targets.length) {
      bd.append(h('p', 'mmo-p econ-confirm-text econ-read-none', noTargetText(deptId, { planFull: r.planFull, bound: it.bound === true, allPassed: r.allPassed })));
      cancel.textContent = 'Close';
      row.append(cancel);
      if (it.bound !== true && typeof onShowJoe === 'function') {
        const way = h('button', 'econ-btn econ-read-joe', 'Show the way');
        way.type = 'button';
        way.setAttribute('aria-label', 'Show the way to the bookstore counter in the Joe');
        way.addEventListener('click', () => { close(); onShowJoe(); });
        row.append(way);
      }
    } else {
      // FIRST_CLASS: when every course offered passes at the same number, the rule names that one
      const pers = new Set(r.targets.map((t) => t.per));
      const per = pers.size === 1 ? [...pers][0] : client.state?.booksPerCourse || BOOKS_PER_COURSE;
      bd.append(h('p', 'mmo-p econ-confirm-text econ-read-rule', `Each book adds 1 to a ${dept ? dept.name + ' ' : ''}course. ${per} books pass it. Uses 1 book.`));
      if (r.targets.length === 1) {
        const t = r.targets[0];
        const one = h('div', 'econ-read-t');
        one.setAttribute('data-course', t.courseId);
        one.append(h('strong', 'econ-read-line', barText(t.code, t.books, t.per, t.books + 1)), h('small', 'econ-read-title', t.title), bookBar(t.books + 1, t.per, `${t.code}: books read after this one`));
        bd.append(one);
      } else {
        const list = h('div', 'econ-read-opts');
        list.setAttribute('role', 'radiogroup');
        list.setAttribute('aria-label', 'Course');
        for (const t of r.targets) {
          const lab = h('label', 'econ-read-opt');
          lab.setAttribute('data-course', t.courseId);
          const inp = h('input');
          inp.type = 'radio';
          inp.name = 'econ-read-course';
          inp.value = t.courseId;
          inp.checked = t.courseId === choice;
          inp.addEventListener('change', () => { if (inp.checked) choice = t.courseId; });
          const txt = h('span', 'econ-read-opt-t');
          txt.append(h('strong', 'econ-read-line', barText(t.code, t.books, t.per, t.books + 1)), h('small', 'econ-read-title', t.title), bookBar(t.books + 1, t.per, `${t.code}: books read after this one`));
          if (r.closest && t.courseId === r.def.courseId) txt.append(h('small', 'econ-read-why', 'Selected: closest to passing'));
          lab.append(inp, txt);
          list.append(lab);
        }
        bd.append(list);
      }
      ok = h('button', 'econ-btn econ-ok econ-read-go', 'Read');
      ok.type = 'button';
      let went = false;
      ok.addEventListener('click', () => {
        if (went) return; // one send per confirm
        went = true;
        ok.disabled = true;
        close();
        const cur = recheck();
        if (!cur || cur.kind !== it.kind) { toast(errorText('no_item')); return; }
        // the course must still take this book (a state may have come while the dialog was open)
        const now = readTargets(client.state, yearView(year), deptId);
        if (!now.targets.some((t) => t.courseId === choice)) { toast(errorText('not_target', { courseId: choice, credits120: yearView(year)?.credits120 })); return; }
        if (!guardOnline()) return;
        sent(client.read(cur.id, choice, { slot: cur.slot, kind: cur.kind, courseId: choice }), 'use:' + cur.id);
      });
      row.append(cancel, ok);
    }
    bd.append(row);
    d.append(hd, bd);
    openFor = it.id;
    layers.open(d, READ_DIALOG_ID, () => { openFor = null; });
    if (autoFocus()) (ok || cancel).focus?.();
    return d;
  }

  /** A course book: no choice. Read for its own course, or the reason it cannot be read and where it can go. */
  function openCourse(it, info, recheck) {
    const v = courseBookView(client.state, yearView(year), it.kind);
    if (openFor != null) layers.close(READ_DIALOG_ID);
    const d = h('section', 'mmo-win econ-confirm econ-read is-course');
    d.setAttribute('data-win', READ_DIALOG_ID);
    d.setAttribute('data-course', v.courseId);
    d.setAttribute('role', 'dialog');
    d.setAttribute('aria-label', `Read ${info.name}`);
    const hd = h('header', 'mmo-win-head');
    hd.append(h('h2', 'mmo-win-title', `Read ${info.name}`));
    const bd = h('div', 'mmo-win-body');
    const row = h('div', 'econ-confirm-acts');
    const cancel = h('button', 'econ-btn econ-cancel', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', () => close());
    let ok = null;
    if (!v.ready) {
      bd.append(h('p', 'mmo-p econ-confirm-text', 'Loading your save…'));
      cancel.textContent = 'Close';
      row.append(cancel);
    } else if (!v.readable) {
      bd.append(h('p', 'mmo-p econ-confirm-text econ-read-none', courseBookWhyText(v, { bound: it.bound === true })));
      cancel.textContent = 'Close';
      row.append(cancel);
      if (it.bound !== true && typeof onShowJoe === 'function') {
        const way = h('button', 'econ-btn econ-read-joe', 'Show the way');
        way.type = 'button';
        way.setAttribute('aria-label', 'Show the way to the bookstore counter in the Joe');
        way.addEventListener('click', () => { close(); onShowJoe(); });
        row.append(way);
      }
    } else {
      bd.append(h('p', 'mmo-p econ-confirm-text econ-read-rule', `This book counts for ${v.code} only. ${v.per} books pass it. Uses 1 book.`));
      const one = h('div', 'econ-read-t');
      one.setAttribute('data-course', v.courseId);
      one.append(h('strong', 'econ-read-line', barText(v.code, v.books, v.per, v.books + 1)), h('small', 'econ-read-title', v.title), bookBar(v.books + 1, v.per, `${v.code}: books read after this one`));
      bd.append(one);
      ok = h('button', 'econ-btn econ-ok econ-read-go', `Read for ${v.code}`);
      ok.type = 'button';
      let went = false;
      ok.addEventListener('click', () => {
        if (went) return; // one send per confirm
        went = true;
        ok.disabled = true;
        close();
        const cur = recheck();
        if (!cur || cur.kind !== it.kind) { toast(errorText('no_item')); return; }
        // the course must still take this book (a state may have come while the dialog was open)
        const now = courseBookView(client.state, yearView(year), cur.kind);
        if (!now?.readable) { toast(now?.ready ? courseBookWhyText(now, { bound: cur.bound === true }) : errorText('not_target', { courseId: v.courseId, credits120: yearView(year)?.credits120 })); return; }
        if (!guardOnline()) return;
        // a course book names its own course (the server answers not_target for any other)
        sent(client.read(cur.id, v.courseId, { slot: cur.slot, kind: cur.kind, courseId: v.courseId, bound: cur.bound === true }), 'use:' + cur.id);
      });
      row.append(cancel, ok);
    }
    bd.append(row);
    d.append(hd, bd);
    openFor = it.id;
    layers.open(d, READ_DIALOG_ID, () => { openFor = null; });
    if (autoFocus()) (ok || cancel).focus?.();
    return d;
  }

  const offHolder = client.on?.('holder', () => close());
  return {
    open,
    close,
    get openFor() { return openFor; },
    dispose() { close(); offHolder?.(); },
  };
}
