// Wave 3B STORY: the turn-in loop. Pure (no DOM, no Three.js), so node --test drives every rule.
//
// A quest whose giver is one of the campus characters (data.js GIVER_IDS) is not finished by its objective. When the
// objective is met (an errand's place reached, a collecting quest's finds picked up, a fetch quest's item received) the
// quest id goes into `state.ready` and the quest turns into "Return to <giver>": the tracker, the quest log and the map
// point at the giver. Only talking to the giver on foot and pressing Next through the lines hands it in (reward, next
// quest). A `talk` quest's objective is the talk itself. Quests without a character giver (NevadaFIT, First Year
// chapters) are untouched and keep finishing by themselves.
import { GIVER_IDS, GIVER_SPOTS, HAND_IN, CRANES_ID, STORY_CRANES, STORY_QUESTS } from './data.js';
import { isQuestDone, collectProgress, mergeQuestState } from '../quests.js';
import { storyVariant } from './variant.js';

const TURN_IN_KINDS = new Set(['errand', 'collect', 'talk', 'fetch']);
const MAX_READY = 64;
const ITEM_NAMES = { pebble: 'Lake Pebbles', cone: 'Pine Cones', crane: 'Paper Cranes' };
// the landmark each giver stands at (src/npc/talkables.js `landmark`): a fallback target while the characters load
const GIVER_PLACES = {
  Clara: 'Morrill Hall', Devon: 'Mackay Mines', Hector: 'Manzanita Lake', Maya: 'William N Pennington Student Achievement Center',
  Nadia: 'Mathewson-IGT Knowledge Center', Sam: 'Joe Crowley Student Union', Jordan: 'E. L. Wiegand Fitness Center',
  Tessa: 'Lawlor Events Center', Kenji: 'Fleischmann Planetarium', Marcus: 'Mackay Stadium',
};
// the words in use: the variant's (variant.js, set while the givers stand somewhere else) or the game's own
const giverPlace = (name) => storyVariant()?.places?.[name] ?? GIVER_PLACES[name];
const giverSpot = (name) => storyVariant()?.spots?.[name] ?? GIVER_SPOTS[name];
const text = (v) => (typeof v === 'string' && v ? v : null);
const textList = (v) => (Array.isArray(v) && v.length ? v : null);

/** What the quest asks for, in the words in use. */
export function askOf(q) {
  const lines = storyVariant()?.lines;
  const other = lines && q ? text(q.id === CRANES_ID ? lines.cranes?.ask : lines.quests?.[q.id]?.ask) : null;
  return other ?? q?.ask;
}

/** A copy of the quest that knows its giver's character id (or the quest itself when its giver is nobody on campus). */
export function withGiver(q) {
  if (!q || !TURN_IN_KINDS.has(q.kind)) return q;
  const giverId = GIVER_IDS[q.giver];
  if (!giverId) return q;
  const out = { ...q, giverId };
  if (q.kind === 'fetch' && GIVER_IDS[q.fetchFrom]) out.fetchFromId = GIVER_IDS[q.fetchFrom];
  return out;
}

/**
 * The quest line's parts with the story switched on: every errand and collecting quest knows its giver, the cranes quest
 * asks you to bring them back, and the story quests follow it (each one needs the one before it finished).
 */
export function storyParts({ errands = [], collectQuests = [] } = {}) {
  return {
    errands: errands.map(withGiver),
    collectQuests: collectQuests.map((q) => withGiver(q?.id === CRANES_ID ? { ...q, title: STORY_CRANES.title, ask: STORY_CRANES.ask } : q)),
    storyQuests: STORY_QUESTS.map((q) => withGiver({ ...q, requires: CRANES_ID })), // the hunt-gated start; the line keeps the order
  };
}

export function needsTurnIn(q) {
  return !!(q && q.giverId && TURN_IN_KINDS.has(q.kind));
}

export function isReady(q, state) {
  return !!(q && !isQuestDone(q, state) && Array.isArray(state?.ready) && state.ready.includes(q.id));
}

/** Record that a quest's objective is met (it waits for its giver). -> true when the state changed. */
export function markReady(state, id) {
  if (!state || typeof id !== 'string' || !id || id.length > 40) return false;
  if (!Array.isArray(state.ready)) state.ready = [];
  if (state.ready.includes(id) || state.ready.length >= MAX_READY) return false;
  if (Array.isArray(state.done) && state.done.includes(id)) return false;
  state.ready.push(id);
  return true;
}

/** The server refused a hand-in because the objective is not met there after all: the quest asks for it again. */
export function clearReady(state, id) {
  if (!Array.isArray(state?.ready)) return false;
  const i = state.ready.indexOf(id);
  if (i < 0) return false;
  state.ready.splice(i, 1);
  return true;
}

/**
 * Is the objective met? `reachedNow`: the player stands at an errand's place right now (the caller measures it).
 * A collecting quest counts its saved, server-confirmed pickups and what the bag holds (collectProgress).
 */
export function objectiveMet(q, state, { bagItems = null, reachedNow = false } = {}) {
  if (!q) return false;
  if (isQuestDone(q, state) || isReady(q, state)) return true;
  if (q.kind === 'talk') return true;
  if (q.kind === 'collect') { const cp = collectProgress(q, state, bagItems); return !!cp && cp.have >= cp.count; }
  if (q.kind === 'errand') return !!reachedNow;
  return false; // fetch: only the talk to fetchFrom meets it
}

/** Who the player should walk to and talk to now, or null while the objective is somewhere else. */
export function talkTarget(q, state, opts = {}) {
  if (!needsTurnIn(q) || isQuestDone(q, state)) return null;
  if (q.kind === 'fetch' && !isReady(q, state)) return q.fetchFrom ? { name: q.fetchFrom, id: q.fetchFromId || GIVER_IDS[q.fetchFrom] || null, phase: 'fetch' } : null;
  if (q.kind === 'talk' || objectiveMet(q, state, opts)) return { name: q.giver, id: q.giverId, phase: 'return' };
  return null;
}

/** The tracker / quest log / map wording for a quest in its turn-in phase. */
export function turnInAction(q, phase) {
  if (phase === 'fetch') return `Talk to ${q.fetchFrom}`;
  // a talk quest, or an errand whose giver stands at the errand's own place: she is right there
  if (q.kind === 'talk' || (q.kind === 'errand' && giverPlace(q.giver) === q.place)) return `Talk to ${q.giver}`;
  return `Return to ${q.giver}`;
}

function returnAsk(q, phase) {
  const spot = giverSpot(q.giver) || q.place || '';
  const at = spot ? ` at ${spot}` : '';
  if (phase === 'fetch' || q.kind === 'talk') return askOf(q);
  if (q.kind === 'collect') return `You have ${q.count} ${ITEM_NAMES[q.collectKind] || 'finds'}. Bring them back to ${q.giver}${at}.`;
  if (q.kind === 'fetch') return `You have the ${q.fetchItem || 'package'}. Bring it to ${q.giver}${at}.`;
  return `You found ${q.placeLabel || q.place}. Go and tell ${q.giver}${at}.`;
}

/**
 * The quest as the HUD shows it right now. In a turn-in phase: the action says who to talk to, the search area is gone,
 * the place is the giver's landmark (fallback target), and `storyTalkTo` names the character the map points at.
 * Outside a turn-in phase the quest itself comes back unchanged (same object), unless the words in use ask for it
 * differently (variant.js): then a copy with that ask.
 */
export function questView(q, state, opts = {}) {
  // already a view (the tracker hands its quest to the letter, which asks again): a second pass would read the
  // giver's name and place as the errand's own ("You found Sam.", "Talk to Sam" for an errand to return from)
  if (q && q.storyPhase) return q;
  const t = talkTarget(q, state, opts);
  if (!t) { const ask = askOf(q); return !q || ask === q.ask ? q : { ...q, ask }; }
  return {
    ...q,
    action: turnInAction(q, t.phase),
    ask: returnAsk(q, t.phase),
    area: null,
    place: giverPlace(t.name) || q.place,
    placeLabel: t.name,
    storyTalkTo: t.name,
    storyTalkToId: t.id,
    storyPhase: t.phase,
  };
}

/** What the giver says when the quest is handed in. */
export function handInLines(q) {
  const other = storyVariant()?.lines;
  const own = textList(other?.quests?.[q?.id]?.handIn) || textList(q?.handIn);
  if (own) return own.slice();
  if (q?.id === CRANES_ID) return (textList(other?.cranes?.handIn) || STORY_CRANES.handIn).slice();
  const h = other?.handIn?.[q?.id] || HAND_IN[q?.id];
  const fact = typeof q?.fact === 'string' && q.fact ? [q.fact] : [];
  if (h) return [...h.before, ...fact, ...h.after];
  return [...fact, 'Thank you. That is exactly what I needed.'];
}

/** What the giver says while the objective is not met yet. */
export function remindLines(q, state, { bagItems = null } = {}) {
  if (q?.id === CRANES_ID) {
    const cp = collectProgress(q, state, bagItems);
    const lines = (textList(storyVariant()?.lines?.cranes?.remind) || STORY_CRANES.remind).slice();
    if (cp && cp.have > 0) lines.push(`You have ${cp.have} of ${cp.count} so far.`);
    return lines;
  }
  if (q?.kind === 'collect') {
    const cp = collectProgress(q, state, bagItems);
    return [askOf(q), `You have ${cp ? cp.have : 0} of ${q.count}. Come back to me when you have them all.`];
  }
  if (q?.kind === 'fetch') return [askOf(q)];
  return [askOf(q) || '', 'Come back and tell me once you have been there.'].filter(Boolean);
}

/**
 * The talkable id of the person a talk record names. E and the phone Talk button pass the talkable's own record
 * (id 'kc-librarian'); a click on a story NPC (src/mmo/guide/npc-talk.js) passes the name tag record, whose id is the
 * name ('Nadia'). Campus character names are unique, so the name decides; anything else keeps its own id.
 */
export function talkId(npc) {
  if (!npc || typeof npc !== 'object') return null;
  const byName = typeof npc.name === 'string' && Object.prototype.hasOwnProperty.call(GIVER_IDS, npc.name) ? GIVER_IDS[npc.name] : null;
  return byName || (typeof npc.id === 'string' && npc.id ? npc.id : null);
}

/**
 * What talking to a campus character does for the quest in hand. -> null (nothing to do with this quest: the
 * character's usual lines) or { act: 'handin' | 'fetch' | 'remind', lines, q }.
 * `seen`: the quest's scroll has been shown (an unseen quest is not in hand yet).
 */
export function talkPlan(npcId, q, state, { seen = true, bagItems = null, reachedNow = false } = {}) {
  if (!npcId || !seen || !needsTurnIn(q) || isQuestDone(q, state)) return null;
  if (q.kind === 'fetch' && !isReady(q, state)) {
    if (npcId === q.fetchFromId) return { act: 'fetch', lines: q.fetchLines?.length ? q.fetchLines.slice() : [askOf(q)], q };
    if (npcId === q.giverId) return { act: 'remind', lines: remindLines(q, state, { bagItems }), q };
    return null;
  }
  if (npcId !== q.giverId) return null;
  if (objectiveMet(q, state, { bagItems, reachedNow })) return { act: 'handin', lines: handInLines(q), q };
  return { act: 'remind', lines: remindLines(q, state, { bagItems }), q };
}

/**
 * Head markers: name -> 'offer' (this character's quest is in hand, its objective is elsewhere) or 'ready' (talk to
 * this character now: hand in, or pick up what a fetch quest needs).
 */
export function markerStates(q, state, { seen = true, bagItems = null, reachedNow = false } = {}) {
  const out = new Map();
  if (!seen || !needsTurnIn(q) || isQuestDone(q, state)) return out;
  const t = talkTarget(q, state, { bagItems, reachedNow });
  if (t) out.set(t.name, 'ready');
  if (!out.has(q.giver)) out.set(q.giver, 'offer');
  return out;
}

/**
 * Existing saves when the story switch goes on: finished stays finished; a collecting quest whose finds are all picked
 * up (saved count, or what the bag holds) and whose scroll was shown becomes ready to hand in. -> true when the state changed.
 */
export function migrateTurnIn(state, line, { bagItems = null } = {}) {
  let changed = false;
  for (const q of Array.isArray(line) ? line : []) {
    if (!needsTurnIn(q) || q.kind !== 'collect' || isQuestDone(q, state) || isReady(q, state)) continue;
    if (!Array.isArray(state?.seen) || !state.seen.includes(q.id)) continue; // not handed to the player yet
    const saved = Math.max(0, state?.counts?.[q.id] | 0);
    const held = Math.max(0, bagItems?.[q.collectKind] | 0);
    if (Math.max(saved, held) >= Math.max(1, q.count | 0) && markReady(state, q.id)) changed = true;
  }
  return changed;
}

/** How many of which bag item a hand-in takes from the bag (collecting quests only). */
export function handInItems(q) {
  if (q?.kind !== 'collect' || typeof q.collectKind !== 'string') return null;
  const n = Math.max(1, Math.min(10, q.count | 0));
  return { kind: q.collectKind, n };
}

/**
 * The last Next of a hand-in. The save is read again first (another tab may have handed it in), the quest line
 * completes it, and the finds leave the bag only when that completion was this call's own (`complete` returns true
 * only when it finished the quest just now). Two tabs never both take the finds.
 * -> 'already' | 'elsewhere' | 'done' | 'given'
 */
/**
 * The campus server is asked first (claim -> { ok } | refusal); only an ok goes on to handIn (which finishes the quest
 * and then gives the finds away); a refusal goes to refused and nothing changes. One ask per quest at a time (asking:
 * a Set of ids). -> a promise of 'handed' | 'refused' | 'busy'.
 */
export function claimThenHandIn(q, { claim, handIn, refused = () => {}, asking = new Set() }) {
  if (!q || asking.has(q.id)) return Promise.resolve('busy');
  asking.add(q.id);
  return Promise.resolve().then(() => claim(q)).then(
    (r) => ({ r: r || { ok: false, code: 'timeout' } }),
    () => ({ r: { ok: false, code: 'timeout' } }),
  ).then(({ r }) => {
    asking.delete(q.id);
    if (r.ok) { handIn(q, r); return 'handed'; }
    refused(q, r);
    return 'refused';
  });
}

/**
 * The server refused a hand-in because it does not see the objective met (not_at_place, collect_incomplete): the quest
 * asks for it again. The save is read in first and then written as it is here, not merged again: a merge keeps every
 * ready flag and the highest count, which would bring the cleared flag straight back. A collect's count comes down to
 * what the server counts in the bag (have). -> true when the state changed.
 */
export function reopenObjective(state, q, have, { load = () => null, save = () => {} } = {}) {
  if (!state || !q) return false;
  const saved = load();
  if (saved) mergeQuestState(state, saved);
  let changed = clearReady(state, q.id);
  if (q.kind === 'collect' && Number.isFinite(have)) {
    const n = Math.max(0, Math.floor(have));
    if (Math.max(0, state.counts?.[q.id] | 0) > n) { state.counts[q.id] = n; changed = true; }
  }
  if (changed) save(state);
  return changed;
}

/**
 * After the server's answer (r, from claimThenHandIn): the hand-in as runHandIn does it. A hand-in the campus server
 * paid gives nothing away here: the server took the finds from the bag with the payment (server/year onYearQuest,
 * takeFinds), so a reply lost on a reconnect, a retry or a reload cannot leave them in the bag or take them twice. Only
 * a hand-in the page counts alone (no server keeps this quest: r.local, or no answer object) gives them here, once per
 * page (given: the ids whose finds this page gave away).
 * -> 'moved' (the quest in hand is another) | runHandIn's result
 */
export function settleHandIn(q, { r = null, current, sync = () => {}, isDone, complete, give = () => false, given = new Set() }) {
  const paid = !!(r?.ok && !r.local);
  if (!current || current.id !== q.id) return 'moved';
  const giveHere = (kind, n) => {
    if (paid || given.has(q.id)) return false;
    given.add(q.id);
    return give(kind, n);
  };
  return runHandIn(q, { sync, isDone, complete, give: giveHere });
}

export function runHandIn(q, { sync = () => {}, isDone, complete, give = () => false }) {
  sync();
  if (isDone()) return 'already';
  if (complete() !== true) return 'elsewhere';
  const items = handInItems(q);
  if (!items) return 'done';
  give(items.kind, items.n);
  return 'given';
}
