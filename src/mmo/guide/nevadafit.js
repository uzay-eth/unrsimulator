// Wave 3 GUIDE lane (VITE_GUIDE=1): NevadaFIT first quest, plain action wording,
// completion + next-step announcements, START onboarding seam (`onboard.done`),
// and non-blocking intro-note / completion cards.
// Every university fact here is sourced from docs/designs/first-year-SOURCES.md (S1, S10, S15).
import { h } from '../../ui/util.js';

export const NEVADAFIT_ID = 'nevadafit';

export function nevadafitAsk(hallName = null) {
  const base = 'NevadaFIT is the required one-credit program for all first-year students the week before fall classes begin. Start by learning the Quad: go to the John Mackay statue.';
  return hallName
    ? `Your boxes are in ${hallName}. NevadaFIT starts in the morning—the required one-credit program for all first-year students the week before fall classes begin. Start by learning the Quad: go to the John Mackay statue.`
    : base;
}

export const NEVADAFIT_QUEST = Object.freeze({
  id: NEVADAFIT_ID,
  kind: 'errand',
  giver: 'NevadaFIT',
  role: 'First-year orientation',
  place: 'John Mackay',
  placeLabel: 'John Mackay statue',
  action: 'Go to the John Mackay statue',
  r: 14,
  xp: 60,
  title: 'NevadaFIT',
  ask: nevadafitAsk(),
  fact: "John Mackay's statue was unveiled here in 1908, the day the mining school beside it was dedicated.",
  src: 'S10, S15',
});

const SHORT_PLACES = Object.freeze({
  'William N Pennington Student Achievement Center': 'Pennington Student Center',
  'Pennington Student Achievement Center': 'Pennington Student Center',
  'William Pennington Engineering Building': 'Pennington Engineering',
  'William N. Pennington Health Sciences Building': 'Pennington Health Sciences',
  'William N. Pennington Heath Sciences Education': 'Pennington Health Sciences',
  'Max C. Fleischmann Agriculture Building': 'Fleischmann Agriculture',
  'Davidson Mathematics and Science Center': 'Davidson Math & Science',
  'Davidson Math and Science Center': 'Davidson Math & Science',
  'Mathewson-IGT Knowledge Center': 'Knowledge Center',
  'Joe Crowley Student Union': 'Joe Crowley Union',
  'E. L. Wiegand Fitness Center': 'Wiegand Fitness Center',
  'Rancho San Rafael Regional Park': 'Rancho San Rafael Park',
  'John Mackay': 'John Mackay statue',
});

/** Concise place label that fits cleanly in tracker, banner, and map pills without ellipsis truncation. */
export function shortPlaceName(name) {
  if (typeof name !== 'string') return '';
  const trimmed = name.trim();
  return SHORT_PLACES[trimmed] || trimmed;
}

const QUEST_ACTIONS = Object.freeze({
  [NEVADAFIT_ID]: 'Go to the John Mackay statue',
  'first-building': 'Go to Morrill Hall',
  keck: 'Go to Mackay Mines',
  advising: 'Go to Pennington Student Center',
  'collect-pebbles': 'Collect 3 Lake Pebbles by Manzanita Lake',
  'first-meal': 'Go to Argenta Hall (Pack Place)',
  library: 'Go to the Knowledge Center',
  'the-joe': 'Go to Joe Crowley Union',
  'collect-cranes': 'Collect 3 Paper Cranes in central campus',
  workout: 'Go to Wiegand Fitness Center',
  lawlor: 'Go to Lawlor Events Center',
  planetarium: 'Go to Fleischmann Planetarium',
  'collect-cones': 'Collect 3 Pine Cones near campus pines',
  stadium: 'Go to Mackay Stadium',
});

/** Plain imperative action text for the active quest target (shown in tracker, Quest Log, and announcements). */
export function actionForQuest(q, tgt = null) {
  if (!q) return '';
  if (typeof q.action === 'string' && q.action.trim()) return q.action.trim();
  if (q.id && QUEST_ACTIONS[q.id]) return QUEST_ACTIONS[q.id];
  if (q.kind === 'year') {
    if (q.chapterId === 'august' && q.ticks === 0) return 'Go to the John Mackay statue';
    if (q.chapterId === 'august' && q.ticks === 3) return 'Watch sunset at Manzanita Lake';
    const place = shortPlaceName(tgt?.label || q.target?.label || q.place || '');
    return place ? `Go to ${place}` : q.title;
  }
  if (q.kind === 'collect') {
    const label = shortPlaceName(tgt?.label || q.area?.label || q.place || 'the marked area');
    return `Search ${label}`;
  }
  const label = shortPlaceName(tgt?.label || q.placeLabel || q.place || '');
  return label ? `Go to ${label}` : (q.title || '');
}

/** Pure completion announcement payload naming what finished, XP/level earned, and strictly ONE next step. */
export function formatCompletion(completedQ, nextQ, { paid = false, xp = 0, leveledTo = null } = {}) {
  const title = completedQ?.title || 'Quest';
  const amount = paid && Number.isFinite(xp) && xp > 0 ? Math.round(xp) : 0;
  const lv = Number.isInteger(leveledTo) && leveledTo > 1 ? `Level ${leveledTo}` : '';
  const xpText = amount > 0 && lv ? `+${amount} XP · ${lv}` : (amount > 0 ? `+${amount} XP` : lv);
  const fact = typeof completedQ?.fact === 'string' ? completedQ.fact : '';
  const nextTitle = nextQ?.title || '';
  const nextAction = nextQ ? actionForQuest(nextQ) : '';
  const nextLine = nextQ
    ? `Next: ${nextAction || nextTitle}`
    : 'All current quests are finished — more chapters coming soon. Attend classes or visit your Academic Advisor next.';
  const toastText = `Quest complete: ${title}${xpText ? '  ' + xpText : ''}${nextQ ? ' · ' + nextLine : ''}`;
  return { title, xpText, fact, nextTitle, nextAction, nextLine, toastText };
}

/**
 * Returning-save carry-over for VITE_GUIDE=1:
 * If a player already passed August tick 0 (`unr.year.v1` ticks >= 1) or already finished `year-august`,
 * fold `nevadafit` into `done` (and `seen`) silently so returning saves never replay NevadaFIT or double-grant XP.
 * Returns true if `qstate` was modified.
 */
export function syncReturningNevadafit(qstate, yearSaves, liveYearState = null) {
  if (!qstate) return false;
  const livePassed = !!(liveYearState && (liveYearState.month >= 2 || (!liveYearState.month && Number.isInteger(liveYearState.ticks) && liveYearState.ticks >= 1)));
  const augTicks = Number.isInteger(yearSaves?.aug?.ticks) ? yearSaves.aug.ticks : 0;
  const augPassed = augTicks >= 1 || livePassed || (Array.isArray(qstate.done) && qstate.done.includes('year-august'));
  if (!augPassed) return false;
  let changed = false;
  if (!Array.isArray(qstate.done)) qstate.done = [];
  if (!Array.isArray(qstate.seen)) qstate.seen = [];
  if (!qstate.done.includes(NEVADAFIT_ID)) { qstate.done.push(NEVADAFIT_ID); changed = true; }
  if (!qstate.seen.includes(NEVADAFIT_ID)) { qstate.seen.push(NEVADAFIT_ID); changed = true; }
  if (Array.isArray(qstate.accepted) && qstate.accepted.includes(NEVADAFIT_ID)) {
    qstate.accepted = qstate.accepted.filter((id) => id !== NEVADAFIT_ID);
    changed = true;
  }
  return changed;
}

/**
 * Monotonically carry over server-authoritative completed quest IDs (from year_state.questsDone)
 * into browser quest state without ever resetting local progress or double-paying XP.
 */
export function mergeServerQuestsDone(qstate, serverQuestsDone) {
  if (!qstate || !Array.isArray(serverQuestsDone) || !serverQuestsDone.length) return false;
  if (!Array.isArray(qstate.done)) qstate.done = [];
  if (!Array.isArray(qstate.seen)) qstate.seen = [];
  if (!Array.isArray(qstate.accepted)) qstate.accepted = [];
  let changed = false;
  for (const raw of serverQuestsDone) {
    if (typeof raw !== 'string') continue;
    const id = raw.startsWith('q:') ? raw.slice(2) : raw;
    if (!id || id.length > 40) continue;
    if (!qstate.done.includes(id)) { qstate.done.push(id); changed = true; }
    if (!qstate.seen.includes(id)) { qstate.seen.push(id); changed = true; }
    if (qstate.accepted.includes(id)) {
      qstate.accepted = qstate.accepted.filter((x) => x !== id);
      changed = true;
    }
  }
  return changed;
}

/**
 * Pure August tick state transition for GUIDE unification (`src/mmo/index.js`).
 * Guarantees `nevadafit` and `year-august` completion events and XP fire at most once even across
 * free-walk -> August order, Start over replays, or multi-tab races.
 */
export function applyAugustTick(detail, qstate, {
  mergeFromStorage = () => {},
  payQuest = () => false,
  getLevel = () => null,
  store = () => {},
  nextQuest = () => null,
  nextAfterAugust = () => null,
} = {}) {
  if (!detail || detail.month) return { handled: false };
  const ticks = detail.ticks;
  if (ticks === 1) {
    mergeFromStorage();
    const alreadyDone = qstate.done.includes(NEVADAFIT_ID);
    if (!alreadyDone) qstate.done.push(NEVADAFIT_ID);
    const lvBefore = getLevel();
    const paid = alreadyDone ? false : !!payQuest(NEVADAFIT_QUEST);
    const lvAfter = getLevel();
    const leveledTo = (Number.isInteger(lvBefore) && Number.isInteger(lvAfter) && lvAfter > lvBefore) ? lvAfter : null;
    store();
    const nextQ = nextQuest();
    if (alreadyDone) {
      return {
        handled: true,
        ticks,
        alreadyDone: true,
        paid: false,
        emitQuestId: null,
        nextQ,
        announcement: formatCompletion(
          { title: 'John Mackay statue', fact: NEVADAFIT_QUEST.fact },
          nextQ,
          { paid: false, xp: 0 },
        ),
        showCard: true,
        scheduleNext: true,
      };
    }
    return {
      handled: true,
      ticks,
      alreadyDone: false,
      paid,
      xp: paid ? NEVADAFIT_QUEST.xp : 0,
      leveledTo,
      emitQuestId: NEVADAFIT_ID,
      nextQ,
      announcement: formatCompletion(NEVADAFIT_QUEST, nextQ, { paid, xp: NEVADAFIT_QUEST.xp, leveledTo }),
      showCard: true,
      scheduleNext: true,
    };
  }
  if (ticks === 2 || ticks === 3) {
    const nextQ = nextQuest();
    const doneStep = ticks === 2
      ? (detail.college === 'unsure'
        ? { title: 'Advising Center', fact: 'The Advising Center is in here, for when you start choosing.' }
        : { title: 'College visit', fact: "Your college's offices are here. Remember the way back." })
      : { title: 'Pack Place', fact: 'Pack Place is all-you-care-to-eat. You take a tray.' };
    return {
      handled: true,
      ticks,
      alreadyDone: false,
      paid: false,
      emitQuestId: null,
      nextQ,
      announcement: formatCompletion(doneStep, nextQ, { paid: false, xp: 0 }),
      showCard: true,
      scheduleNext: true,
    };
  }
  if (ticks === 4) {
    mergeFromStorage();
    const augustAlreadyDone = qstate.done.includes('year-august');
    if (!qstate.done.includes(NEVADAFIT_ID)) qstate.done.push(NEVADAFIT_ID);
    if (!augustAlreadyDone) qstate.done.push('year-august');
    qstate.accepted = qstate.accepted.filter((x) => x !== 'year-august');
    store();
    const nextQ = nextAfterAugust();
    return {
      handled: true,
      ticks,
      alreadyDone: augustAlreadyDone,
      paid: false,
      xp: 0,
      emitQuestId: augustAlreadyDone ? null : 'year-august',
      nextQ,
      announcement: null, // .yr-done-wrap already announces "That's August." with Start September without overlapping
      showCard: false,
      scheduleNext: true,
    };
  }
  return { handled: false };
}

/**
 * START ↔ GUIDE seam (`docs/wave3/SEAMS.md`):
 * Wait for START's character creation + tutorial (`api.onboard`) before activating NevadaFIT.
 * Calls `onReady` at most once and cleans up all listeners immediately (including synchronous `onDone`).
 * When START onboarding is absent or already done, fires immediately.
 */
export function watchOnboardDone(api, engine, onReady) {
  let fired = false;
  const cleanups = [];
  const dispose = () => {
    while (cleanups.length) {
      const fn = cleanups.pop();
      try { fn(); } catch { /* ignore */ }
    }
  };
  const fire = (detail = null) => {
    if (fired) return;
    fired = true;
    dispose();
    onReady(detail);
  };

  const ob = api?.onboard || engine?.onboard || null;
  if (!ob || ob.done === true) {
    fire(typeof ob?.state === 'function' ? ob.state() : null);
    return dispose;
  }

  if (typeof ob.onDone === 'function') {
    const off = ob.onDone((detail) => fire(detail));
    if (fired) {
      try { off?.(); } catch { /* ignore */ }
      dispose();
      return dispose;
    }
    if (typeof off === 'function') cleanups.push(off);
  } else if (!ob.active) {
    fire(typeof ob?.state === 'function' ? ob.state() : null);
    return dispose;
  }

  const onEvt = (e) => fire(e?.detail ?? null);
  for (const [target, ev] of [
    [ob.events, 'onboard.done'],
    [ob.events, 'done'],
    [engine?.events, 'onboard.done'],
    [api?.events, 'onboard.done'],
    [typeof window !== 'undefined' ? window : null, 'unr:onboard-done'],
    [typeof window !== 'undefined' ? window : null, 'onboard.done'],
  ]) {
    if (target && typeof target.addEventListener === 'function') {
      target.addEventListener(ev, onEvt);
      cleanups.push(() => target.removeEventListener(ev, onEvt));
    }
  }
  return dispose;
}

/**
 * Non-blocking dismissible first-quest note card (NevadaFIT).
 * Closing this note (`×`) NEVER closes or cancels the quest; the full note stays readable in the Quest Log.
 */
export function createIntroNote(layer, { onDismiss, onOpenLog, onShowMap, isMobile = false } = {}) {
  if (!layer || typeof document === 'undefined') {
    return { show() {}, hide() {}, get isOpen() { return false; }, dispose() {} };
  }
  const el = h('aside', 'mmo-qnote');
  el.hidden = true;
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', 'NevadaFIT quest note');

  const head = h('div', 'mmo-qnote-head');
  const kicker = h('span', 'mmo-qnote-kicker', 'Active quest');
  const close = h('button', 'mmo-qnote-x', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close note');
  close.title = 'Close note (quest stays active)';
  head.append(kicker, close);

  const title = h('h3', 'mmo-qnote-title');
  const body = h('p', 'mmo-qnote-body');
  const objective = h('div', 'mmo-qnote-obj');
  const acts = h('div', 'mmo-qnote-acts');
  const mapBtn = h('button', 'mmo-qnote-btn is-primary', 'Show on map');
  mapBtn.type = 'button';
  const logBtn = h('button', 'mmo-qnote-btn', 'Quest log');
  logBtn.type = 'button';
  acts.append(mapBtn, logBtn);
  const foot = h('div', 'mmo-qnote-hint', isMobile
    ? 'Closing this note keeps the quest active. Reread anytime in Quests.'
    : 'Closing this note keeps the quest active. Reread anytime in Quests (J).');

  el.append(head, title, body, objective, acts, foot);
  layer.append(el);

  let current = null;
  let open = false;

  const hide = () => { open = false; el.hidden = true; };
  close.addEventListener('click', (e) => {
    e.stopPropagation();
    hide();
    onDismiss?.(current);
  });
  mapBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    onShowMap?.(current);
  });
  logBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    onOpenLog?.(current);
  });

  return {
    show(q, { hasMap = true } = {}) {
      if (!q) { hide(); return; }
      current = q;
      title.textContent = q.title || 'NevadaFIT';
      body.textContent = q.ask || nevadafitAsk();
      objective.textContent = actionForQuest(q);
      mapBtn.hidden = !hasMap;
      open = true;
      el.hidden = false;
    },
    hide,
    get isOpen() { return open; },
    dispose() { hide(); el.remove(); },
  };
}

/** One readable page per fact and per "next" line. Nothing here advances on a timer. */
export function questTextSteps(ann) {
  if (!ann) return [];
  const title = ann.title || 'Quest';
  const steps = [];
  if (ann.fact) steps.push({ title, body: ann.fact });
  if (ann.nextLine) steps.push({ title, body: ann.nextLine });
  if (!steps.length) steps.push({ title, body: ann.toastText || title });
  return steps;
}

/**
 * `next` moves one page and reports done on the last page.
 * `close` and `away` dismiss the card AND advance (`done: true`) so the quest chain never stalls behind a bare button.
 */
export function stepQuestText(step, count, action) {
  const n = Math.max(0, count | 0);
  const i = Math.max(0, step | 0);
  if (action === 'close' || action === 'away') return { step: i, done: true, open: false };
  if (action === 'next') {
    if (i + 1 < n) return { step: i + 1, done: false, open: true };
    return { step: i, done: true, open: false };
  }
  return { step: i, done: false, open: true };
}

/**
 * Quest text at a stop. Each page waits for Next (click, tap, Enter, or Space).
 * Closing (`×`) or walking away (>12 m) finishes the card and hands straight off to the next quest so nothing stalls.
 */
export function createCompleteCard(layer, { onDone = null, onHide = null } = {}) {
  if (!layer || typeof document === 'undefined') {
    return { show() {}, hide() {}, away() {}, get isOpen() { return false; }, get step() { return 0; }, dispose() {} };
  }
  const el = h('div', 'mmo-qdone');
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-live', 'polite');
  el.setAttribute('aria-label', 'Quest');

  const head = h('div', 'mmo-qdone-head');
  const badge = h('span', 'mmo-qdone-badge', 'Quest');
  const xpEl = h('span', 'mmo-qdone-xp');
  const x = h('button', 'mmo-qdone-x');
  x.type = 'button';
  x.textContent = '×';
  x.setAttribute('aria-label', 'Close');
  head.append(badge, xpEl, x);

  const titleEl = h('strong', 'mmo-qdone-title');
  const factEl = h('p', 'mmo-qdone-fact');
  const foot = h('div', 'mmo-qdone-next');
  const hint = h('span', 'mmo-qdone-hint', 'Enter or Space');
  const nextBtn = h('button', 'mmo-qdone-go', 'Next');
  nextBtn.type = 'button';
  foot.append(hint, nextBtn);
  el.append(head, titleEl, factEl, foot);
  layer.append(el);

  let open = false;
  let steps = [];
  let step = 0;
  let key = '';
  let pinned = false;
  let doneFn = onDone;

  function render() {
    const s = steps[step] || { title: '', body: '' };
    const last = step >= steps.length - 1;
    titleEl.textContent = s.title || '';
    factEl.textContent = s.body || '';
    factEl.hidden = !s.body;
    nextBtn.textContent = last ? 'Next' : 'Next';
    badge.textContent = steps.length > 1 ? `Quest ${step + 1}/${steps.length}` : 'Quest';
  }
  function apply(action, { silent = false } = {}) {
    const r = stepQuestText(step, steps.length, action);
    step = r.step;
    open = r.open;
    el.hidden = !r.open;
    if (r.open) render();
    else el.classList.remove('is-show');
    if (r.done) {
      key = '';
      pinned = false;
      if (!silent) doneFn?.();
    } else if (!r.open && !silent) {
      onHide?.();
    }
    return r;
  }
  const hide = ({ silent = true } = {}) => {
    if (open) apply('close', { silent });
    else { el.hidden = true; el.classList.remove('is-show'); }
  };
  nextBtn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); apply('next'); });
  x.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); apply('close'); });
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  factEl.addEventListener('click', () => { if (open) apply('next'); });

  function onKey(e) {
    if (!open || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const dlg = document.querySelector?.('.dlg:not([hidden])');
    if (dlg) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (t && t.closest && t.closest('button, a, [role="button"]') && t !== nextBtn) return;
    if (e.code !== 'Enter' && e.code !== 'NumpadEnter' && e.code !== 'Space') return;
    e.preventDefault();
    e.stopPropagation();
    apply('next');
  }
  window.addEventListener('keydown', onKey, true);

  return {
    show(ann, { onDone: nextDone = null } = {}) {
      if (!ann) { hide(); return; }
      const nextKey = `${ann.title || ''}|${ann.fact || ''}|${ann.nextLine || ''}`;
      const reopened = nextKey === key && !open;
      if (nextKey !== key) { key = nextKey; steps = questTextSteps(ann); step = 0; pinned = false; }
      else if (reopened) { pinned = true; }
      if (nextDone) doneFn = nextDone;
      if (reopened && layer.querySelectorAll) {
        for (const closeBtn of layer.querySelectorAll('.mmo-win .mmo-x')) closeBtn.click();
      }
      xpEl.textContent = ann.xpText || '';
      xpEl.hidden = !ann.xpText;
      open = true;
      el.hidden = false;
      render();
      el.classList.remove('is-show');
      void el.offsetWidth;
      el.classList.add('is-show');
      if (reopened) nextBtn.focus?.({ preventScroll: true });
    },
    hide,
    away() { if (open && !pinned) apply('away'); },
    appendReward(text) {
      if (!open || !text) return;
      const piece = String(text).trim();
      if (!piece || (xpEl.textContent || '').includes(piece)) return;
      xpEl.textContent = xpEl.textContent ? `${xpEl.textContent} · ${piece}` : piece;
      xpEl.hidden = false;
    },
    get isOpen() { return open; },
    get step() { return step; },
    dispose() { window.removeEventListener('keydown', onKey, true); hide(); el.remove(); },
  };
}
