// PLAY_FIRST in the MMO shell (docs/designs/play-first.md): a visitor plays the first chapter of the quest line
// (shared/playfirst.js PLAY_FIRST_QUEST_IDS) exactly as a student does, and nothing after it. src/mmo/index.js asks
// visitorPlays(net) (src/playfirst/flag.js) and calls in here; with the switch off nothing here is used.
// No CSS import: node --test loads it.
import { h } from '../ui/util.js';
import { isPlayFirstQuest } from '../../shared/playfirst.js';
import { questDoneLine, rewardLine, nextLine, saveLabel, completeNextLine } from '../playfirst/copy.js';
import { playFirstOn, visitorPlays } from '../playfirst/flag.js';

/**
 * visitorPlays(net), kept over the welcome clear of a reconnect: the link sets net.student to null until the server's own
 * student frame comes, and a play-first visitor's quest, card and tracker must not go and come back in that gap (a
 * student's do not: canStudy is true while the gate is unknown). Anything the server says (a student frame, features
 * without playFirst) decides at once. getNet() -> the link.
 */
export function playFirstGate(getNet) {
  let last = false;
  return () => {
    const n = getNet();
    if (last && n && n.student == null && playFirstOn(n)) return true;
    last = visitorPlays(n);
    return last;
  };
}

/** The quest line a play-first visitor sees: the normal line filtered to the first chapter, in its order. */
export function playFirstLine(line, on) {
  if (!on || !Array.isArray(line)) return line;
  return line.filter((q) => q && isPlayFirstQuest(q.id));
}

/** every first-chapter quest of this line is done (the soft "next" line takes the tracker and the Quests window) */
export function firstChapterDone(line, done) {
  const ids = (Array.isArray(line) ? line : []).filter((q) => q && isPlayFirstQuest(q.id)).map((q) => q.id);
  const have = new Set(Array.isArray(done) ? done : []);
  return ids.length > 0 && ids.every((id) => have.has(id));
}

/**
 * The Quest Complete card's announcement for a visitor whose first chapter has just ended (no next quest): the soft
 * "next" line instead of a student's "attend classes or visit your Academic Advisor".
 */
export function playFirstCompletion(ann, net) {
  if (!ann) return ann;
  return { ...ann, nextLine: completeNextLine(net) };
}

/**
 * The Quests window of a play-first visitor: the first chapter's quests with their state, then the soft "next" line and
 * the sign-up button. Returns the element to append to the window body.
 * deps: { net, line (the visitor's line), done (ids), actionFor(q), onOpen(q), onSave(), withMoney }
 */
export function visitorQuestsPanel({ net, line = [], done = [], actionFor = null, onOpen = null, onSave = null, withMoney = true } = {}) {
  const box = h('div', 'mmo-pf-quests');
  const finished = new Set(Array.isArray(done) ? done : []);
  for (const q of Array.isArray(line) ? line : []) {
    if (!q) continue;
    const isDone = finished.has(q.id);
    const s = h('section', 'mmo-qgroup');
    s.append(h('h3', '', isDone ? 'Finished' : 'Current'));
    const row = h('button', 'mmo-qrow ' + (isDone ? 'is-done' : 'is-current'));
    row.type = 'button';
    if (isDone) {
      row.append(h('strong', '', questDoneLine(q)), h('span', '', rewardLine(q, { withMoney })));
    } else {
      const act = (typeof actionFor === 'function' ? actionFor(q) : '') || q.action || q.place || '';
      row.append(h('strong', '', q.title), h('span', '', [q.giver, act, q.xp ? q.xp + ' XP' : ''].filter(Boolean).join(' · ')));
    }
    if (typeof onOpen === 'function') row.addEventListener('click', () => onOpen(q));
    s.append(row);
    box.append(s);
  }
  const more = h('div', 'mmo-qmore');
  more.append(h('p', '', nextLine(net)));
  const acts = h('div', 'mmo-qmore-acts');
  const save = h('button', 'btn btn-primary btn-sm mmo-pf-save', saveLabel(net));
  save.type = 'button';
  if (typeof onSave === 'function') save.addEventListener('click', () => onSave());
  acts.append(save);
  more.append(acts);
  box.append(more);
  return box;
}

/**
 * The server's answer to a visitor's first-chapter claim. A server with PLAY_FIRST on pays it (year_reward); one without
 * it (an old server, the switch turned off) refuses it with year_err code 'visitor', which carries no id (a visitor's
 * talk claims are refused the same way). So a 'visitor' refusal counts as this claim's only while one is waiting: sent in
 * the last windowMs and not yet paid. Then onRefused() runs once and the page goes back to today's visitor screens.
 * deps: { acad (api.academics: on('reward'|'error')), events (src/mmo's EventTarget: 'quest' {id, state}), isOn(),
 *         onRefused(), now() ms, windowMs }
 */
export function watchPlayFirstClaims({ acad, events, isOn = () => true, onRefused = null, now = () => Date.now(), windowMs = 15000 } = {}) {
  let waiting = null; // { id, at }
  let refused = false;
  const claimed = (id) => { if (!refused && isPlayFirstQuest(id) && isOn()) waiting = { id, at: now() }; };
  events?.addEventListener?.('quest', (ev) => { const d = ev?.detail; if (d?.state === 'done') claimed(d.id); });
  acad?.on?.('reward', (m) => { if (m?.kind === 'quest' && waiting && m.id === waiting.id) waiting = null; });
  acad?.on?.('error', (m) => {
    if (refused || m?.code !== 'visitor' || !waiting) return;
    if (now() - waiting.at > windowMs) { waiting = null; return; }
    waiting = null;
    refused = true;
    try { onRefused?.(); } catch { /* the page goes on as before */ }
  });
  return { claimed, get refused() { return refused; }, get waiting() { return waiting; } };
}
