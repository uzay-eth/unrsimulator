// The first-time books guide: five short steps, once per player, remembered by the server (econ_state.guide.done).
//   1. "Get Skill Books for your courses": when the first books or chests are there and the Bag is closed. Each book
//      counts for its own course; lessons, study tasks and Book Chests give them.
//   2. Open the Bag (the I key, or the Bag button).
//   3. Open the Book Chest, while the Bag is open and it holds a chest and no book.
//   4. Read a Skill Book, while the Bag is open and it holds one: a book that reads now (its course's "Books read
//      0 → 1 / 20"); the books you cannot use are sold at the counter or traded in the Market.
//   5. After the first read: the bar, "20 books = course passed (+3 credits)", and where the rest go. Done ends it.
// Done, Skip, or the server's guide.done (the second read makes it) end it; Done and Skip send econ_guide_done once.
// The card never takes the focus or a key, never covers a control: in the HUD it stands in the ECON column (econ.css,
// a clipped column: what does not fit is not seen, never over another part) and hides while a modal, a busy HUD card or
// the task dialogue has the moment; with the Bag open it stands at the top of the Bag. Everything here (the step the
// player is on, Done or Skip pressed, Done sent) belongs to one holder and is cleared on every identity reset.
import { h } from '../ui/util.js';
import { BOOKS_PER_COURSE, itemById } from '../../shared/econ.js';
import { barText, courseBookView, readTargets, yearView } from './books.js';
import { courseCode } from './model.js';
import { booksNeed } from '../firstclass/screens.js';

const heldOf = (state, cat) => (state?.items || []).some((it) => (it.place === 'bag' || it.place === 'pending') && itemById(it.kind)?.category === cat);
const heldKind = (state, kind) => (state?.items || []).some((it) => (it.place === 'bag' || it.place === 'pending') && it.kind === kind);

/**
 * The step to show, or null. { state, yv (books.js yearView), bagOpen, intro (step 1 passed), ended (Done or Skip),
 * lastRead ({ courseId, books } of this holder's last read here, or null) }.
 */
export function guideStep({ state, yv = null, bagOpen = false, intro = false, ended = false, lastRead = null } = {}) {
  if (ended || !state || state.books !== true || state.student === false || !state.guide || state.guide.done !== false) return null;
  const per = state.booksPerCourse || BOOKS_PER_COURSE;
  const opts = { credits120: yv?.credits120 };
  // a book read already (here, or before this page): step 5, with the bar of the course read for
  const readSum = Object.values(state.progress || {}).reduce((a, n) => a + (Number(n) || 0), 0);
  if (lastRead || readSum > 0) {
    let courseId = lastRead?.courseId || null, books = lastRead?.books ?? null;
    if (!courseId) {
      for (const [id, n] of Object.entries(state.progress || {})) if (n > 0 && (books == null || n > books)) { courseId = id; books = n; }
    }
    const need = booksNeed(courseId, yv?.firstClass || null, per); // FIRST_CLASS: the first class passes at its own number
    return {
      n: 5,
      title: `${need === per ? BOOKS_PER_COURSE : need} books = course passed (+3 credits)`,
      line: courseId ? barText(courseCode(courseId, opts), Math.min(need, books), need) : null,
      text: 'Lessons and study tasks give more. Sell the books you cannot use at the counter, or trade them in the Market.',
      act: 'done',
    };
  }
  const book = heldOf(state, 'book'), chest = heldKind(state, 'chest.book');
  if (!book && !chest) return null; // nothing has come yet
  if (!bagOpen) {
    if (!intro) return { n: 1, title: 'Get Skill Books for your courses', text: 'Each Skill Book counts for its own course. Lessons, study tasks and Book Chests give them.', act: 'next' };
    return { n: 2, title: 'Open your Bag', text: 'Press I, or tap the Bag button.', act: 'bag' };
  }
  if (book) {
    // the first book in the Bag that reads now (a course book for its own course, a department book for its default
    // course) gives the line; with none, the step says where books that cannot be read go
    let line = null;
    for (const it of state.items || []) {
      if (it.place !== 'bag' || itemById(it.kind)?.category !== 'book') continue;
      const v = courseBookView(state, yv, it.kind);
      if (v) { if (v.readable) { line = barText(v.code, v.books, v.per, v.books + 1); break; } continue; }
      const r = readTargets(state, yv, itemById(it.kind).deptId);
      if (r.def) { line = barText(r.def.code, r.def.books, r.def.per, r.def.books + 1); break; }
    }
    return {
      n: 4,
      title: 'Read a Skill Book',
      text: line ? 'Right-click it (long-press on a phone), then Read.' : 'Right-click a book (long-press on a phone) to see its course. Books you cannot use: sell them at the counter or trade them in the Market.',
      line,
      act: null,
    };
  }
  return { n: 3, title: 'Open the Book Chest', text: 'Right-click it (long-press on a phone) to see the books inside.', act: null };
}

/**
 * hosts: { hud: element in the ECON column, bag: element at the top of the Bag }. bagOpen(): the Bag shows. openBag():
 * opens it (step 2's button). hidden(): a modal, a busy HUD card or the task dialogue has the moment (the HUD card
 * hides then; the Bag's copy belongs to the Bag window).
 */
export function createGuide({ client, year, hosts, bagOpen = () => false, openBag = () => false, hidden = () => false } = {}) {
  let intro = false; // step 1's Next was pressed, or the Bag was opened
  let ended = false; // Done or Skip pressed
  let sentDone = false; // econ_guide_done went for this holder
  let lastRead = null; // { courseId, books } of this holder's last successful read
  let sig = '';

  function end() {
    ended = true;
    if (!sentDone && client.guideDone?.()) sentDone = true;
    render();
  }

  function card(step, where) {
    const box = h('div', 'econ-guide is-step-' + step.n + (where === 'bag' ? ' is-in-bag' : ''));
    box.setAttribute('role', 'note');
    box.setAttribute('aria-label', 'Getting started with Skill Books');
    box.setAttribute('data-guide-step', String(step.n));
    box.append(h('small', 'econ-guide-k', `Skill Books · ${step.n} of 5`));
    box.append(h('strong', 'econ-guide-t', step.title));
    if (step.line) box.append(h('span', 'econ-guide-line', step.line));
    box.append(h('p', 'econ-guide-p', step.text));
    const row = h('div', 'econ-guide-acts');
    if (step.act !== 'done') {
      const skip = h('button', 'econ-btn econ-guide-skip', 'Skip');
      skip.type = 'button';
      skip.setAttribute('aria-label', 'Skip the Skill Books guide');
      skip.addEventListener('click', () => end());
      row.append(skip);
    }
    if (step.act === 'next') {
      const b = h('button', 'econ-btn econ-ok econ-guide-next', 'Next');
      b.type = 'button';
      b.addEventListener('click', () => { intro = true; render(); });
      row.append(b);
    } else if (step.act === 'bag') {
      const b = h('button', 'econ-btn econ-ok econ-guide-bag', 'Open Bag');
      b.type = 'button';
      b.addEventListener('click', () => { if (openBag()) { intro = true; render(); } });
      row.append(b);
    } else if (step.act === 'done') {
      const b = h('button', 'econ-btn econ-ok econ-guide-done', 'Done');
      b.type = 'button';
      b.addEventListener('click', () => end());
      row.append(b);
    }
    box.append(row); // Skip, or Done, is always there
    return box;
  }

  function current() {
    const open = !!bagOpen();
    if (open) intro = true;
    return { open, step: guideStep({ state: client.state, yv: yearView(year), bagOpen: open, intro, ended, lastRead }) };
  }

  function render() {
    const { open, step } = current();
    const where = !step ? null : open ? 'bag' : 'hud';
    const hide = where === 'hud' && hidden();
    const key = step ? `${where}|${step.n}|${step.line || ''}|${hide}` : '-';
    if (hosts?.hud) hosts.hud.hidden = where !== 'hud' || hide;
    if (hosts?.bag) hosts.bag.hidden = where !== 'bag';
    if (key === sig) return step;
    sig = key;
    hosts?.hud?.replaceChildren();
    hosts?.bag?.replaceChildren();
    if (where && !hide) hosts?.[where]?.append(card(step, where));
    return step;
  }

  function onResult(res) {
    if (!res?.ok || res.action?.t !== 'econ_read') return;
    if (typeof res.courseId === 'string' && Number.isInteger(res.books)) lastRead = { courseId: res.courseId, books: res.books };
    render();
  }

  function onHolder() {
    intro = false;
    ended = false;
    sentDone = false;
    lastRead = null;
    sig = '';
    render();
  }

  const offs = [client.on?.('holder', onHolder), client.on?.('state', () => render()), client.on?.('result', onResult)];
  return {
    render,
    get step() { return current().step; },
    get ended() { return ended; },
    end,
    dispose() { for (const o of offs) { try { o?.(); } catch {} } hosts?.hud?.replaceChildren(); hosts?.bag?.replaceChildren(); },
  };
}
