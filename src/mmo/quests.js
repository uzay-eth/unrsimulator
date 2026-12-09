// Linear quest line: one quest at a time, fixed order shared by everyone, no level gating.
// Pure (no DOM, no Three.js). Every campus fact below is sourced from docs/NPC-FACTS.md (NPC §n) or
// docs/designs/first-year-SOURCES.md (Sn). Order table: docs/mmo2/Q/LINE.md.
export const QUESTS_KEY = 'unr.mmo.quests.v1';
export const MAX_SCROLLS = 1;
export const NEXT_SCROLL_DELAY_MS = 1200;
const MAX_QUEST_IDS = 64, MAX_QUEST_COUNTS = 32; // sizes of the saved lists (the line has 16 quests)

export const ERRANDS = [
  {
    id: 'first-building', kind: 'errand', giver: 'Clara', role: 'tour guide', place: 'Morrill Hall', r: 28, xp: 60,
    title: 'Where it all began',
    ask: 'Every student should stand once in front of Morrill Hall, on the Quad.',
    fact: 'This 1885–86 building was the first one built on campus. Originally it housed the entire university.',
    src: 'NPC §1',
  },
  {
    id: 'keck', kind: 'errand', giver: 'Devon', role: 'geology student', place: 'Mackay Mines', r: 28, xp: 80,
    title: 'Minerals and silver',
    ask: 'The W. M. Keck Museum is inside the Mackay School of Mines. Go and see it.',
    fact: 'Inside is the W. M. Keck Museum, with early Nevada mining history, minerals, ores and fossils.',
    src: 'NPC §2',
  },
  {
    id: 'advising', kind: 'errand', giver: 'Maya', role: 'peer tutor', place: 'William N Pennington Student Achievement Center', r: 36, xp: 40,
    title: 'Find the Advising Center',
    ask: 'Stop by the Pennington Student Achievement Center and walk to its door so you know where advising is.',
    fact: 'Services here include the Writing Center, Math Center, Tutoring Center, Career Studio, Advising Center and Disability Resource Center.',
    src: 'NPC §4, S4',
  },
  {
    id: 'first-meal', kind: 'errand', giver: 'Clara', role: 'tour guide', place: 'Argenta Hall', r: 38, xp: 40,
    title: 'A first meal on campus',
    ask: 'You cannot study hungry. Pack Place, the dining hall, is inside Argenta Hall. Go and find it.',
    fact: 'Pack Place is located inside Argenta Hall and is all-you-care-to-eat.',
    src: 'S5',
  },
  {
    id: 'library', kind: 'errand', giver: 'Nadia', role: 'librarian', place: 'Mathewson-IGT Knowledge Center', r: 46, xp: 60,
    title: 'A library session',
    ask: 'Come to the Mathewson-IGT Knowledge Center and find a place to study.',
    fact: 'MARS, the Mathewson Automated Retrieval System, is a three-story storage space holding more than 800,000 items.',
    src: 'NPC §5',
  },
  {
    id: 'the-joe', kind: 'errand', giver: 'Sam', role: 'barista', place: 'Joe Crowley Student Union', r: 38, xp: 80,
    title: 'Meet at the Joe',
    ask: 'Drop by the Joe Crowley Student Union, the Joe, and learn the way.',
    fact: 'The Joe Crowley Student Union opened on November 16, 2007.',
    src: 'NPC §6, S17',
  },
  {
    id: 'workout', kind: 'errand', giver: 'Jordan', role: 'fitness instructor', place: 'E. L. Wiegand Fitness Center', r: 42, xp: 100,
    title: 'Laps on the indoor track',
    ask: 'Study hard, move too. Come to the Wiegand Fitness Center.',
    fact: 'A gym with three basketball courts, plus areas for weightlifting, cardio training, fitness classes, stadium stairs and an indoor running track.',
    src: 'NPC §7',
  },
  {
    id: 'lawlor', kind: 'errand', giver: 'Tessa', role: 'ticket-taker', place: 'Lawlor Events Center', r: 64, xp: 120,
    title: 'Game night at Lawlor',
    ask: 'The basketball teams play at Lawlor Events Center. Find the arena before the season.',
    fact: 'Lawlor is home to the university\'s basketball teams. Its capacity is 12,000.',
    src: 'NPC §8',
  },
  {
    id: 'planetarium', kind: 'errand', giver: 'Kenji', role: 'astronomy volunteer', place: 'Fleischmann Planetarium', r: 30, xp: 100,
    title: 'A night under the dome',
    ask: 'Visit the Fleischmann Planetarium, the building shaped like a hyperbolic paraboloid.',
    fact: 'It was the first planetarium in the U.S. with a 360-degree projector.',
    src: 'NPC §9',
  },
  {
    id: 'stadium', kind: 'errand', giver: 'Marcus', role: 'coach', place: 'Mackay Stadium', r: 60, xp: 150,
    title: 'A game at Mackay Stadium',
    ask: 'Mackay Stadium is on the northern part of campus. Walk up and see the field.',
    fact: 'The field sits at an elevation of 4,610 feet above sea level.',
    src: 'NPC §10',
  },
];

export const COLLECT_QUESTS = [
  {
    id: 'collect-pebbles', kind: 'collect', after: 'advising',
    giver: 'Hector', role: 'groundskeeper',
    collectKind: 'pebble', count: 3, xp: 60,
    place: 'Manzanita Lake shore',
    area: { x: 6, z: 599, radius: 110, label: 'Manzanita Lake shore', sub: 'Search the shore for Lake Pebbles' },
    title: 'Hector needs three lake pebbles',
    ask: 'Walk the shore of Manzanita Lake and pick up three Lake Pebbles for Hector.',
  },
  {
    id: 'collect-cranes', kind: 'collect', after: 'the-joe',
    giver: 'Nadia', role: 'librarian',
    collectKind: 'crane', count: 3, xp: 80,
    place: 'Central campus courtyards',
    area: { x: 80, z: 260, radius: 230, label: 'Central campus courtyards', sub: 'Search courtyards and doorways for Paper Cranes' },
    title: 'Nadia needs three paper cranes',
    ask: 'Check the courtyards and doorways around central campus and pick up three Paper Cranes for Nadia.',
  },
  {
    id: 'collect-cones', kind: 'collect', after: 'planetarium',
    giver: 'Devon', role: 'geology student',
    collectKind: 'cone', count: 3, xp: 100,
    place: 'Campus pine edges',
    area: { x: 70, z: 520, radius: 260, label: 'Campus pine edges', sub: 'Search under the pines for Pine Cones' },
    title: 'Devon needs three pine cones',
    ask: 'Look under the pines near the edges of campus and pick up three Pine Cones for Devon.',
  },
];

function dedupeIds(list) {
  const out = [];
  const seen = new Set();
  for (const x of Array.isArray(list) ? list : []) {
    if (typeof x !== 'string' || !x || x.length > 40 || seen.has(x)) continue;
    seen.add(x);
    out.push(x);
    if (out.length >= MAX_QUEST_IDS) break;
  }
  return out;
}

function sanitizeCounts(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  let n = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (typeof k !== 'string' || !k || k.length > 40) continue;
    const c = Math.max(0, Math.min(999, Number(v) | 0));
    if (c > 0) {
      out[k] = c;
      if (++n >= MAX_QUEST_COUNTS) break;
    }
  }
  return out;
}

function withExtras(base, counts, notesDismissed, ready) {
  const out = { ...base };
  const cleanCounts = sanitizeCounts(counts);
  if (Object.keys(cleanCounts).length) out.counts = cleanCounts;
  const cleanDismissed = dedupeIds(notesDismissed);
  if (cleanDismissed.length) out.notesDismissed = cleanDismissed;
  // story turn-in (wave 3B): quests whose objective is met and that wait to be handed in to their giver
  const cleanReady = dedupeIds(ready);
  if (cleanReady.length) out.ready = cleanReady;
  return out;
}

export function loadState(input) {
  let storage = input;
  if (storage === undefined) { try { storage = globalThis.localStorage ?? null; } catch { storage = null; } }
  const empty = { seen: [], accepted: [], done: [] };
  try {
    const v = JSON.parse(storage?.getItem(QUESTS_KEY) || 'null');
    if (!v || typeof v !== 'object') return empty;
    return withExtras({ seen: dedupeIds(v.seen), accepted: dedupeIds(v.accepted), done: dedupeIds(v.done) }, v.counts, v.notesDismissed, v.ready);
  } catch { return empty; }
}

export function saveState(state, input) {
  try {
    const storage = input === undefined ? globalThis.localStorage : input;
    const payload = withExtras({
      seen: dedupeIds(state?.seen),
      accepted: dedupeIds(state?.accepted),
      done: dedupeIds(state?.done),
    }, state?.counts, state?.notesDismissed, state?.ready);
    storage?.setItem(QUESTS_KEY, JSON.stringify(payload));
    return true;
  } catch { return false; }
}

/**
 * Several tabs of the game share the saved quests. Take what another tab saved (`from`) into this tab's state (`into`,
 * in place): a finished or seen quest is never forgotten and a pickup count only grows. `changed`: `into` learned
 * something; `ahead`: `into` holds something `from` lacks (the saved state should be written again).
 */
export function mergeQuestState(into, from) {
  let changed = false, ahead = false;
  if (!into || typeof into !== 'object') return { changed, ahead };
  for (const k of ['seen', 'done']) {
    if (!Array.isArray(into[k])) into[k] = [];
    const theirs = dedupeIds(from?.[k]);
    const have = new Set(into[k]), had = new Set(theirs);
    for (const id of theirs) { if (!have.has(id) && into[k].length < MAX_QUEST_IDS) { into[k].push(id); have.add(id); changed = true; } }
    // a list that is full (only a damaged save is) takes no more: what it lacks is no reason to write it again
    if (theirs.length < MAX_QUEST_IDS) for (const id of into[k]) { if (!had.has(id)) ahead = true; }
  }
  // lists that only ever grow and are kept only when not empty: dismissed notes, quests ready to hand in
  for (const k of ['notesDismissed', 'ready']) {
    const theirList = dedupeIds(from?.[k]);
    if (!theirList.length && !Array.isArray(into[k])) continue;
    const mine = dedupeIds(into[k]);
    const have = new Set(mine), had = new Set(theirList);
    for (const id of theirList) { if (!have.has(id) && mine.length < MAX_QUEST_IDS) { mine.push(id); have.add(id); changed = true; } }
    if (mine.length) into[k] = mine;
    if (theirList.length < MAX_QUEST_IDS) for (const id of mine) { if (!had.has(id)) ahead = true; }
  }
  const theirs = sanitizeCounts(from?.counts);
  for (const [k, c] of Object.entries(theirs)) {
    if (Math.max(0, into.counts?.[k] | 0) < c) {
      if (!into.counts || typeof into.counts !== 'object') into.counts = {};
      into.counts[k] = c; changed = true;
    }
  }
  const fullCounts = Object.keys(theirs).length >= MAX_QUEST_COUNTS;
  for (const [k, c] of Object.entries(sanitizeCounts(into.counts))) { if (k in theirs ? theirs[k] < c : !fullCounts) ahead = true; }
  // a quest another tab finished is no longer the one in hand
  if (changed && Array.isArray(into.accepted)) into.accepted = into.accepted.filter((id) => !into.done.includes(id));
  return { changed, ahead };
}

/**
 * What a tab does when another tab saved the quests (a `storage` event): take in what the event carries, then what
 * is stored now. The two can differ: a tab that saved after the event was sent reads its own save, and the tab that
 * sent it may be closed by now, so the event is the only place its quests still are. `ahead`: this tab knows more
 * than what is stored and should save.
 */
export function absorbQuestSave(state, event, storage) {
  let changed = false;
  if (typeof event?.newValue === 'string') changed = mergeQuestState(state, loadState({ getItem: () => event.newValue })).changed;
  const r = mergeQuestState(state, loadState(storage));
  return { changed: changed || r.changed, ahead: r.ahead };
}

/**
 * Combine optional opening quests, campus errands, woven collecting quests, story quests and any enabled First Year
 * chapters into one fixed line. A story quest goes right after the quest its `after` names (a chain of story quests
 * keeps its order); one whose `after` is not in the line goes before the First Year chapters.
 */
export function buildQuestLine({ errands = ERRANDS, collectQuests = COLLECT_QUESTS, yearChapters = [], firstQuests = [], storyQuests = [] } = {}) {
  const out = [];
  if (Array.isArray(firstQuests)) out.push(...firstQuests.filter(Boolean));
  const byAfter = new Map();
  const trailing = [];
  for (const cq of Array.isArray(collectQuests) ? collectQuests.filter(Boolean) : []) {
    if (cq.after) {
      if (!byAfter.has(cq.after)) byAfter.set(cq.after, []);
      byAfter.get(cq.after).push(cq);
    } else {
      trailing.push(cq);
    }
  }
  for (const e of Array.isArray(errands) ? errands.filter(Boolean) : []) {
    out.push(e);
    const list = byAfter.get(e.id);
    if (list) {
      out.push(...list);
      byAfter.delete(e.id);
    }
  }
  for (const list of byAfter.values()) out.push(...list);
  out.push(...trailing);
  for (const sq of Array.isArray(storyQuests) ? storyQuests.filter(Boolean) : []) {
    const at = sq.after ? out.findIndex((q) => q.id === sq.after) : -1;
    if (at >= 0) out.splice(at + 1, 0, sq);
    else out.push(sq);
  }
  if (Array.isArray(yearChapters)) out.push(...yearChapters.filter(Boolean));
  return out;
}

export const QUEST_LINE = buildQuestLine({ errands: ERRANDS, collectQuests: COLLECT_QUESTS });

/** True when a quest is finished (either saved in state.done or a completed read-only First Year chapter). */
export function isQuestDone(q, state) {
  if (!q) return false;
  if (q.done === true) return true;
  return Array.isArray(state?.done) && state.done.includes(q.id);
}

/**
 * True when, with the hunt off, an unfinished story quest waits for the quest it `requires`; otherwise ONLY when an
 * unfinished collecting quest that is not ready to hand in is explicitly unavailable because the hunt is genuinely off
 * (offline / no server URL, server confirmed HUNT_ENABLED=0 or omitted hunt on welcome, or client hunt absent).
 * Unknown or pending hunt availability ('pending', e.g. delayed welcome or reconnecting) is NEVER treated as off.
 */
export function isQuestUnavailable(q, state, { hunt = 'on' } = {}) {
  if (!q || isQuestDone(q, state)) return false;
  // with the hunt off a story quest waits for the collecting quest it starts from (`requires`): skipped for that reason,
  // it holds its whole story back with it (the line's order keeps the beats one after another)
  if (hunt === 'off' && typeof q.requires === 'string' && !(Array.isArray(state?.done) && state.done.includes(q.requires))) return true;
  if (q.kind !== 'collect') return false;
  // finds already picked up and waiting for the giver need no hunt to be handed in
  if (Array.isArray(state?.ready) && state.ready.includes(q.id)) return false;
  return hunt === 'off';
}

/**
 * How long a collecting quest waits for the campus server (#50). Picking a find up needs the server, and while the
 * connection is being made (`pending`) the quest stays in hand. A connection that never comes back, or one that drops
 * again and again, would hold the whole line on a quest that cannot be finished. So the waiting is counted: after
 * `awayMaxS` seconds of `pending` the hunt counts as `off` for the quest line (the next quest takes over) until the
 * connection has held for `steadyS` seconds in a row. A pickup and the letter ask the hunt itself (see pickupForQuests). Short drops add up; only
 * a connection that holds clears the count. `read(status, nowMs)` is asked as often as wanted; time between two
 * calls counts up to `maxStepS` (a tab that was not drawing has not been waiting).
 */
export function createHuntPatience({ awayMaxS = 20, steadyS = 30, maxStepS = 1 } = {}) {
  let away = 0, steady = 0, gaveUp = false, lastMs = null;
  return {
    read(status, nowMs) {
      const dt = lastMs == null || !Number.isFinite(nowMs) ? 0 : Math.max(0, Math.min(maxStepS, (nowMs - lastMs) / 1000));
      if (Number.isFinite(nowMs) && (lastMs == null || nowMs > lastMs)) lastMs = nowMs; // a clock that steps back counts nothing, then or later
      if (status === 'pending') { away += dt; steady = 0; if (away >= awayMaxS) gaveUp = true; }
      else if (status === 'on') { steady += dt; if (steady >= steadyS) { away = 0; gaveUp = false; } }
      else steady = 0;
      return gaveUp && status !== 'off' ? 'off' : status;
    },
    get gaveUp() { return gaveUp; },
    get awayS() { return away; },
    reset() { away = 0; steady = 0; gaveUp = false; lastMs = null; },
  };
}

/**
 * The single current quest:
 * - While a First Year chapter is running and unfinished, that chapter is the current quest.
 * - Otherwise, the earliest unfinished, available quest in the fixed line (finish first, only then next; level never gates quests).
 */
export function currentQuest(state, line = QUEST_LINE, { runningYear = null, hunt = 'on' } = {}) {
  if (runningYear && !runningYear.done) return runningYear;
  for (const q of line) {
    if (!isQuestDone(q, state) && !isQuestUnavailable(q, state, { hunt })) return q;
  }
  return null;
}

/**
 * Carry over a saved game from the earlier multi-quest system:
 * - every finished quest in `done` stays done;
 * - any old multi-quest `accepted` list is replaced by the earliest unfinished quest in the line.
 */
export function carryOverState(state, line = QUEST_LINE, opts = {}) {
  const done = dedupeIds(state?.done);
  // Also fold any already-completed First Year chapters into done so progress survives consistently.
  for (const q of line) {
    if (q && q.done === true && !done.includes(q.id)) done.push(q.id);
  }
  const seen = dedupeIds(state?.seen);
  const counts = sanitizeCounts(state?.counts);
  const notesDismissed = dedupeIds(state?.notesDismissed);
  const ready = dedupeIds(state?.ready);
  const cur = currentQuest(withExtras({ seen, accepted: [], done }, counts, notesDismissed, ready), line, opts);
  const accepted = cur ? [cur.id] : [];
  return withExtras({ seen, accepted, done }, counts, notesDismissed, ready);
}

/** At most one quest scroll on screen: the current quest. Level is ignored (never gates a quest). */
export function scrollsFor(_level, state, line = QUEST_LINE, opts = {}) {
  const cur = currentQuest(state, line, opts);
  return cur ? [cur] : [];
}

/** The scroll that drops in now with the arrival effect: current quest if not yet seen. */
export function newScrolls(level, state, line = QUEST_LINE, opts = {}) {
  const seen = new Set(state?.seen || []);
  return scrollsFor(level, state, line, opts).filter((q) => !seen.has(q.id));
}

/**
 * View model for the Quests window: ONLY the current quest, finished quests, and line progress ("3 of 16").
 * Deliberately excludes all upcoming quests so their texts never leak ahead of time.
 */
export function questProgress(state, line = QUEST_LINE, opts = {}) {
  const hunt = opts?.hunt ?? 'on';
  const activeLine = line.filter((q) => !isQuestUnavailable(q, state, { hunt }));
  const finished = line.filter((q) => isQuestDone(q, state));
  const current = currentQuest(state, line, opts);
  const total = activeLine.length;
  const doneCount = finished.length;
  const step = total === 0 ? 0 : (current ? Math.min(doneCount + 1, total) : total);
  const label = `${step} of ${total}`;
  return { current, finished, doneCount, total, step, label };
}

/** Progress of a collecting quest, counting both tracked pickups and items already held in the Bag. */
export function collectProgress(q, state, bagItems = null) {
  if (!q || q.kind !== 'collect') return null;
  const count = Math.max(1, q.count | 0);
  const done = isQuestDone(q, state);
  if (done) return { have: count, count, done: true };
  const saved = Math.max(0, state?.counts?.[q.id] | 0);
  const held = Math.max(0, bagItems?.[q.collectKind] | 0);
  const have = Math.min(count, Math.max(saved, held));
  return { have, count, done: false };
}

/** Summary of the collecting quest (if any) that asks for a given hunt kind id (used by the Bag and pickup messages). */
export function collectInfoForKind(kind, state, line = QUEST_LINE, { runningYear = null, bagItems = null, hunt = 'on' } = {}) {
  if (!kind || typeof kind !== 'string') return null;
  const q = line.find((x) => x && x.kind === 'collect' && x.collectKind === kind) || null;
  if (!q) return null;
  const cur = currentQuest(state, line, { runningYear, hunt });
  const prog = collectProgress(q, state, bagItems);
  return {
    id: q.id,
    title: q.title,
    giver: q.giver,
    collectKind: q.collectKind,
    count: prog.count,
    have: prog.have,
    active: !prog.done && cur?.id === q.id,
    done: prog.done,
  };
}

/**
 * Apply a server-validated pickup of `kind` to the active collecting quest (mutates state.counts if active).
 * Returns `{ matched, quest, giver, count, have, active, done, completed }` or null when no collecting quest uses `kind`.
 */
export function applyCollectPickup(state, kind, line = QUEST_LINE, { runningYear = null, bagItems = null, bagCount = null, hunt = 'on' } = {}) {
  const info = collectInfoForKind(kind, state, line, { runningYear, bagItems, hunt });
  if (!info) return null;
  if (!info.active) return { matched: false, ...info, completed: false };
  const q = line.find((x) => x && x.id === info.id);
  const saved = Math.max(0, state?.counts?.[q.id] | 0);
  const fromBag = Number.isFinite(bagCount) ? Math.max(0, bagCount | 0) : Math.max(0, bagItems?.[kind] | 0);
  const next = Math.min(info.count, Math.max(saved + 1, fromBag));
  if (state) {
    if (!state.counts || typeof state.counts !== 'object') state.counts = {};
    state.counts[q.id] = next;
  }
  const completed = next >= info.count;
  return {
    matched: true,
    quest: q,
    id: q.id,
    title: q.title,
    giver: q.giver,
    collectKind: q.collectKind,
    count: info.count,
    have: next,
    active: true,
    done: completed,
    completed,
  };
}

/**
 * What a pickup the server has confirmed does to the quests (#50). It is counted (state.counts is changed) only when
 * the collecting quest that asks for this kind is the quest in hand, the player has seen its scroll, and no next scroll
 * is on its way (`pendingNext`). `hunt` is the hunt's own availability at this moment, not what the quest line shows:
 * in the half minute after a connection came back the line still shows the next quest, and a find picked up then
 * still counts. A pickup that is not counted says so (`matched: false`) and is never `active`: no "1 of 3" note for a
 * quest the player has not been handed or that is not in hand.
 * Returns null when no collecting quest uses `kind`.
 */
export function pickupForQuests(state, kind, line = QUEST_LINE, { runningYear = null, hunt = 'on', bagItems = null, bagCount = null, pendingNext = false } = {}) {
  const cur = pendingNext ? null : currentQuest(state, line, { runningYear, hunt });
  const seen = !!(cur && cur.kind === 'collect' && Array.isArray(state?.seen) && state.seen.includes(cur.id));
  if (seen && cur.collectKind === kind) {
    const res = applyCollectPickup(state, kind, line, { runningYear, hunt, bagItems, bagCount });
    if (res?.matched) return res;
  }
  const info = collectInfoForKind(kind, state, line, { runningYear, hunt, bagItems });
  return info ? { ...info, matched: false, active: false, completed: false } : null;
}

function footprintDist(fp, x, z) {
  let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
  for (const [px, pz] of fp) {
    if (px < minx) minx = px;
    if (px > maxx) maxx = px;
    if (pz < minz) minz = pz;
    if (pz > maxz) maxz = pz;
  }
  const dx = x < minx ? minx - x : x > maxx ? x - maxx : 0;
  const dz = z < minz ? minz - z : z > maxz ? z - maxz : 0;
  return Math.hypot(dx, dz);
}

// The connection has no answer from the year server yet: it is down for the moment (retrying, a network switch, a server
// restart), or up without the year server's year state for this connection yet (a page just loaded, a reconnect whose
// answer is slow). A claim sent now is dropped (src/year/academics sends one only once the year server has answered),
// so a quest finished now would be done in this browser for good and missing on the account. So it waits, with no time
// limit: a build with the year client (VITE_YEAR_LABELS=1) is served by a server with the year server on
// (deploy/public-build.env), which answers every connection's hello with a year state.
// academics: api.academics or null (no year client: nothing waits). expectServer: this page has a presence server.
export function serverAway(academics, expectServer = false) {
  if (!academics || !expectServer) return false;
  let st = null;
  try { st = academics.getState?.() || null; } catch { st = null; }
  return !st?.online;
}

// The August steps the server pays, NevadaFIT (August ticks 0 to 1) and the lake (ticks 3 to 4), are counted by the First
// Year engine (src/year) as the player arrives; while the connection is down for the moment (away) they must not be,
// or the step is done in this browser and its claim lost. yearState: the year engine's state (api.yearEvents.state).
export function augustStepHeld(yearState, away) {
  if (!away || !yearState || yearState.month) return false;
  return yearState.ticks === 0 || yearState.ticks === 3;
}

// An undeclared student at Level 5 gets no quest from the server (server/year refuseStudy: must_declare_major) until a
// major is chosen, and with the Academic Advisor on nothing stops the player meanwhile. A quest finished then would be
// done in this browser for good and missing on the account: its deed, its experience, a course's fieldwork. So it waits.
// academics: api.academics (src/year/academics) or null; true only while the server says a declaration is due.
/** The campus server keeps this student's quests (src/year/academics answered with a server state). */
export function yearAuthoritative(academics) {
  if (!academics?.serverOn) return false;
  try { return !!academics.getState?.()?.serverAuthoritative; } catch { return false; }
}

export function mustDeclareFirst(academics) {
  if (!academics?.serverOn) return false;
  let st = null;
  try { st = academics.getState?.() || null; } catch { st = null; }
  return !!(st?.serverAuthoritative && st.needsDeclaration);
}

// The server counts an errand only once the player has gone 8 m on foot from where they last landed: a map jump, the
// land-here jump beside a quest's spot, a server correction, or the start of the connection (server/year
// WALK_AFTER_TP_M, the farthest point reached from that spot; a move of more than 25 m between two positions is a jump
// too). A claim made sooner is refused (must_walk_to_quest) and never sent again, while the quest would be done in this
// browser: its deed, its experience and a course's fieldwork would be missing on the account. So an errand waits for
// the same walk, with a margin (10 m). The server also keeps a claim refused at the place only for the walk (a 'w:'
// deed, from a page path that did not wait, a landing in the air or a different sampling) and counts it once the
// player has walked 8 m on foot near the place.
export const WALK_AFTER_JUMP_M = 10;
export function createWalkMeter(need = WALK_AFTER_JUMP_M) {
  let anchor = null, last = null, since = 0;
  return {
    /** The player landed somewhere (a jump, a correction, a new connection): the walk starts again from there. */
    jumped() { anchor = null; last = null; since = 0; },
    /** One position (x, z, mode, grounded); true once the player has walked far enough since landing. */
    sample(pos) {
      if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.z)) return false;
      const p = { x: pos.x, z: pos.z };
      if (!anchor) { anchor = p; last = p; since = 0; return false; }
      const d = Math.hypot(p.x - last.x, p.z - last.z);
      if (d > 25) { anchor = p; since = 0; }
      else if (d > 0.05 && pos.mode !== 'broom' && pos.grounded !== false) since = Math.max(since, Math.hypot(p.x - anchor.x, p.z - anchor.z));
      last = p;
      return since >= need;
    },
    get walked() { return since; },
  };
}

/**
 * Arrival check for an errand quest. A broom, horse or bike never completes it.
 * With `opts.spot` (the entrance), the player must be on foot within `opts.spotRadius` metres of that point.
 * Without a spot, the older place-radius / footprint-pad check remains for callers that have no entrance yet.
 */
export function errandReached(q, place, pos, opts = {}) {
  if (!q || !place || !pos) return false;
  if (!Number.isFinite(pos.x) || !Number.isFinite(pos.z)) return false;
  if (pos.mode === 'broom' || pos.mode === 'horse' || pos.mode === 'bike') return false;
  const spot = opts.spot;
  if (spot && Number.isFinite(spot.x) && Number.isFinite(spot.z)) {
    const fallbackR = Number.isFinite(q.r) && q.r > 0 ? Math.min(q.r, opts.building ? 11 : 14) : 11;
    const r = Number.isFinite(opts.spotRadius) ? opts.spotRadius : fallbackR;
    return Math.hypot(spot.x - pos.x, spot.z - pos.z) <= r;
  }
  if (Math.hypot(place.x - pos.x, place.z - pos.z) <= q.r) return true;
  const fp = opts.building?.fp;
  if (Array.isArray(fp) && fp.length >= 3) {
    const pad = Number.isFinite(opts.footprintPad) ? opts.footprintPad : 12;
    if (footprintDist(fp, pos.x, pos.z) <= pad) return true;
  }
  return false;
}

/** Read-only First Year chapter summary from its saved state (August / September / October). */
export function yearQuest(chapter, saved) {
  if (!chapter) return null;
  const ticks = Number.isInteger(saved?.ticks) ? saved.ticks : 0;
  const steps = chapter.ticks.map((t, i) => ({
    label: t.label || (t.id === 'college' ? 'Your college' : t.place),
    done: i < ticks,
  }));
  const done = ticks >= chapter.ticks.length;
  return {
    id: 'year-' + chapter.id,
    kind: 'year',
    giver: 'First Year',
    role: chapter.month + ': ' + chapter.title,
    xp: 0,
    readOnly: true,
    title: 'First Year · ' + chapter.month + ': ' + chapter.title,
    ask: saved
      ? (done ? 'You finished this chapter.' : 'Your chapter is under way. The map guide points to your current stop.')
      : 'Start this chapter from the start screen: choose ' + chapter.month + '.',
    steps,
    started: !!saved,
    done,
    ticks,
    totalTicks: chapter.ticks.length,
  };
}

// Quest claims sent to the year server (src/year/academics claimQuest: this page's quest line, the guide and the
// department window) with no answer yet. A frame can be lost with its connection after the page counted the quest, and
// nothing sent it again. Each is sent again on the first year state of the next connection unless that state has it
// done; the server's answer for the id (a reward, or a refusal it keeps or says why) settles it. In memory, for this
// page. acad: api.academics (its client is acad._.client). -> the ids not settled (tests)
export function watchYearClaims(acad) {
  const client = acad?._?.client;
  if (!client || typeof client.claimQuest !== 'function' || typeof acad.on !== 'function') return null;
  if (client.claimQuest.unsettled) return client.claimQuest.unsettled;
  const unsettled = new Set();
  const claim = client.claimQuest.bind(client);
  const watched = (id) => {
    if (typeof id === 'string' && id && !acad.getState?.()?.questsDone?.includes(id)) unsettled.add(id);
    return claim(id);
  };
  watched.unsettled = unsettled;
  client.claimQuest = watched;
  acad.on('reward', (m) => { if (m?.kind === 'quest' && typeof m.id === 'string') unsettled.delete(m.id); });
  acad.on('error', (m) => {
    if (m?.code === 'visitor') unsettled.clear(); // a visitor's claims count nowhere
    else if (typeof m?.id === 'string' && m.step !== 'arrive') unsettled.delete(m.id); // a refused arrival is not the claim's answer
  });
  acad.on('change', ({ state, prev } = {}) => {
    for (const id of state?.questsDone || []) unsettled.delete(id);
    if (state?.online && !prev?.online) for (const id of [...unsettled]) claim(id); // claims lost with the last connection
  });
  return unsettled;
}
