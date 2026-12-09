// Wave 3B STORY: the turn-in loop wired to the game (VITE_STORY=1). src/mmo/index.js owns the quest line and its save;
// this module owns what happens when the player talks to a quest giver, the hand-in window, and the head markers.
//  - talking to the giver of the quest in hand opens a window of her lines; Next only, no timer;
//  - the last Next of a hand-in asks the campus server first (claim); once it pays, the reward goes through the quest
//    line (complete); the server took the finds from the bag with the payment (server/year takeFinds), and only a
//    hand-in counted here with no server keeping the quest takes them from the page; a refusal says why (refused) and
//    keeps the quest;
//  - the last Next of a fetch talk gives the item (the quest becomes "Return to <giver>");
//  - on the broom nobody talks: "Land first";
//  - walking away (more than WALK_AWAY_M from where the talk started) or Esc closes the window, nothing is handed in.
import './story.css';
import { h } from '../../ui/util.js';
import { settleHandIn, claimThenHandIn, talkId, talkPlan, questView, markerStates, needsTurnIn, markReady, handInItems, migrateTurnIn, isReady } from './turnin.js';
import { isQuestDone } from '../quests.js';
import { mountedMode } from '../guide/land.js';
import { createGiverMarkers } from './markers.js';

export const WALK_AWAY_M = 9;

export function createStory({
  engine, api = null, openWin, stack, toast, btn, play = () => {},
  getQuest, getState, isSeen, bagItems = () => null, reachedNow = () => false,
  store, complete, refresh, giveItems = () => false, sync = () => {},
  claim = null, refused = () => {},
}) {
  const asking = new Set(); // quest ids whose hand-in waits for the server's answer
  const markers = createGiverMarkers(engine);
  let talk = null; // { npcId, name, plan, idx, startX, startZ, render }
  let markerAcc = 0;
  let states = new Map();

  const opts = (q) => ({ seen: !!(q && isSeen(q.id)), bagItems: bagItems(), reachedNow: !!(q && reachedNow(q)) });
  // on the broom (or any other mount) nobody talks and nothing is handed in
  const onBroom = () => mountedMode(engine?.player?.mode);
  // the talk window is the topmost MMO window: only then do its pages turn
  const talkOnTop = () => !!talk && stack.top() === 'talk';

  function view(q) {
    if (!q || !needsTurnIn(q)) return q;
    return questView(q, getState(), { bagItems: bagItems() });
  }

  /** The map / minimap / world target while the quest points at a person: where that person stands (open ground). */
  function targetFor(v) {
    if (!v?.storyTalkTo) return null;
    const p = engine?.npcs?.talkablePlace?.(v.storyTalkTo);
    if (!p) return null;
    const x = Number.isFinite(p.homeX) ? p.homeX : p.x, z = Number.isFinite(p.homeZ) ? p.homeZ : p.z;
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    return {
      kind: 'point',
      id: `${v.id}:${v.storyPhase}:${v.storyTalkTo}`,
      title: v.title,
      label: v.storyTalkTo,
      action: v.action,
      x, z,
      top: null,
      fromYear: false,
      person: v.storyTalkTo,
    };
  }

  function closeTalk() { if (stack.has('talk')) stack.close('talk'); talk = null; }

  function finish(plan) {
    const q = plan.q;
    const cur = getQuest();
    // the quest in hand changed meanwhile (another tab, a reload): nothing to hand in
    if (!cur || cur.id !== q.id) return;
    const state = getState();
    if (plan.act === 'fetch') {
      if (markReady(state, q.id)) { store(); refresh(); }
      play('scroll');
      toast(`${q.fetchItem || 'Item'} received. Bring it to ${q.giver}.`);
      return;
    }
    if (plan.act !== 'handin') return;
    if (typeof claim !== 'function') { handIn(q); return; }
    claimThenHandIn(q, {
      claim,
      handIn: (hq, r) => { late.delete(hq.id); handIn(hq, r); },
      // no answer in time: the server may have paid it all the same (latePaid settles it then)
      // nothing sent now (offline, the year server's first answer not in yet, any refusal the page made itself: local)
      // an earlier hand-in still waiting for its late answer stays watched
      refused: (rq, r) => {
        const code = r?.code;
        // (or the server could not record it, twice: still watched, its payment may yet be reported)
        if (code === 'timeout' || code === 'internal' || code === 'try_again') late.set(rq.id, rq);
        else if (!r?.local && code !== 'offline' && code !== 'year_wait') late.delete(rq.id);
        refused(rq, r);
      },
      asking,
    });
  }
  const late = new Map(); // quest id -> quest, for hand-ins whose answer did not come in time
  /** The server paid a hand-in whose answer came after its wait (src/mmo/story/claim.js onLatePaid): settled as paid. */
  function latePaid(id) {
    const q = late.get(id);
    if (!q) return false;
    late.delete(id);
    handIn(q, { ok: true });
    return true;
  }
  /** The server refused a hand-in after its wait ran out (src/mmo/story/claim.js onLateRefused): refused as if in time. */
  function lateRefused(id, r) {
    const q = late.get(id);
    if (!q) return false;
    late.delete(id);
    refused(q, r);
    return true;
  }

  // r: the server's answer (src/mmo/story/claim.js). Another tab may have handed it in already: the save is read first,
  // and the finds go only with the hand-in that finished the quest, or with the one the server paid (settleHandIn).
  const givenFor = new Set(); // quests whose finds this page gave away
  function handIn(q, r = null) {
    const cur = getQuest();
    const res = settleHandIn(q, { r, current: cur, sync, isDone: () => isQuestDone(q, getState()), complete: () => complete(cur), give: giveItems, given: givenFor });
    if (res === 'moved' || res === 'already' || res === 'elsewhere') refresh();
  }

  function render(body) {
    if (!talk) return;
    const { plan, idx } = talk;
    const lines = plan.lines.length ? plan.lines : ['...'];
    const last = idx >= lines.length - 1;
    const box = h('div', 'story-talk');
    const who = h('div', 'story-talk-who');
    who.append(h('strong', '', talk.name), h('span', '', talk.role ? ' · ' + talk.role : ''));
    const quest = h('div', 'story-talk-quest', plan.q.title);
    const text = h('p', 'story-talk-line', lines[idx]);
    text.setAttribute('aria-live', 'polite');
    const dots = h('div', 'story-talk-dots');
    for (let i = 0; i < lines.length; i++) dots.append(h('i', i === idx ? 'is-on' : ''));
    box.append(who, quest, text);
    if (last && plan.act === 'handin') {
      const reward = h('div', 'story-talk-reward');
      const items = handInItems(plan.q);
      if (items) reward.append(h('span', '', `Hand in: ${items.n} × ${plan.q.collectKind === 'crane' ? 'Paper Crane' : plan.q.collectKind === 'pebble' ? 'Lake Pebble' : plan.q.collectKind === 'cone' ? 'Pine Cone' : items.kind}`));
      else if (plan.q.kind === 'fetch' && plan.q.fetchItem) reward.append(h('span', '', `Hand in: ${plan.q.fetchItem}`));
      if (plan.q.xp) reward.append(h('strong', '', `Reward: ${plan.q.xp} XP`));
      box.append(reward);
    } else if (last && plan.act === 'fetch' && plan.q.fetchItem) {
      box.append(h('div', 'story-talk-reward', `You receive: ${plan.q.fetchItem}`));
    }
    const label = !last ? 'Next' : plan.act === 'handin' ? 'Complete quest' : plan.act === 'fetch' ? 'Take it' : 'Goodbye';
    const next = btn(label, () => advance(), 'story-talk-next' + (last && plan.act !== 'remind' ? ' is-final' : ''));
    const foot = h('div', 'story-talk-foot');
    foot.append(dots, next);
    if (!engine?.isMobile) foot.append(h('span', 'story-talk-key', 'E or Enter: next'));
    box.append(foot);
    body.replaceChildren(box);
    if (talkOnTop()) next.focus({ preventScroll: true });
  }

  function advance() {
    // another window on top (Quests, Character...): the talk underneath does not move
    if (!talkOnTop()) return;
    // mounted between two frames (the HUD broom button): close, hand nothing in
    if (onBroom()) { const name = talk.name; closeTalk(); toast(`Land first to talk to ${name}.`); return; }
    const lines = talk.plan.lines;
    if (talk.idx < lines.length - 1) { talk.idx++; talk.render(); return; }
    const plan = talk.plan;
    closeTalk();
    finish(plan);
  }

  function open(npc, plan) {
    const p = engine?.player;
    talk = { npcId: npc.id, name: npc.name, role: npc.role || '', plan, idx: 0, startX: p?.x ?? 0, startZ: p?.z ?? 0, render: () => {} };
    const mine = talk;
    const f = openWin('talk', {
      title: npc.name,
      parchment: true,
      fill(body) { mine.render = () => render(body); },
      onClose() { if (talk === mine) talk = null; },
    });
    if (!f) { talk = null; return; }
    mine.render();
  }

  /** The player talks to a campus character (E / Talk). -> true when the quest flow took the talk over. */
  function onTalk(npc) {
    const id = talkId(npc);
    if (!id) return false;
    // already talking to this person: nothing more. E as Next is the key handler's (onKey); the engine's queued talk of
    // the same press arrives here too and must not turn a second page, nor one behind another window
    if (talk && talk.npcId === id && stack.has('talk')) return true;
    const q = getQuest();
    const plan = q ? talkPlan(id, q, getState(), opts(q)) : null;
    if (!plan) return false;
    if (onBroom()) { toast(`Land first to talk to ${npc.name}.`); return true; }
    open({ ...npc, id }, plan);
    return true;
  }

  /**
   * What talking to this character would do for the quest in hand, without doing it (a conversation box shows it as a
   * choice first). -> 'handin' | 'fetch' | 'remind' | null
   */
  function planAct(npc) {
    const id = talkId(npc);
    const q = id ? getQuest() : null;
    const plan = q ? talkPlan(id, q, getState(), opts(q)) : null;
    return plan ? plan.act : null;
  }

  /**
   * On a mount the engine does not pass a talk on (src/engine/engine.js talk()), so the reason is given here: a giver
   * with business for the quest in hand says "Land first". -> true when said.
   */
  function landFirst(npc) {
    const id = talkId(npc);
    const q = id ? getQuest() : null;
    if (!q || !onBroom() || !talkPlan(id, q, getState(), opts(q))) return false;
    toast(`Land first to talk to ${npc.name}.`);
    return true;
  }

  // a mounted player pressing E or tapping Talk next to a giver with business: "Land first". Not through engine.talk():
  // the broom (src/fly) wraps that after this module and returns before anything inside it runs on a broom. So the two
  // inputs themselves: E reaches onKey below, the phone Talk button (src/ui/dialogue.js) calls api.talk. Only with no
  // MMO window open (the window menu and an invite card are not windows), and nothing else changes.
  const winOpen = () => stack.ids().some((i) => i !== 'pmenu' && i !== 'invite');
  function mountedTalk() {
    if (!onBroom() || talk || winOpen()) return false;
    const p = engine?.player;
    const npc = p ? engine?.npcs?.talkableNear?.(p.x, p.z, 3.5) : null;
    return npc ? landFirst(npc) : false;
  }
  const apiTalk = typeof api?.talk === 'function' ? api.talk : null;
  const wrappedApiTalk = apiTalk ? function (...args) { mountedTalk(); return apiTalk.apply(this, args); } : null;
  if (wrappedApiTalk) api.talk = wrappedApiTalk;

  /** E or Enter while the talk window is on top is Next. -> true when used (the caller stops the key there). */
  function onKey(e) {
    if (!talkOnTop()) {
      if (e.code === 'KeyE' && !e.repeat) mountedTalk(); // the engine still gets this E (it does nothing on a mount)
      return false;
    }
    if (e.code !== 'KeyE' && e.key !== 'Enter') return false;
    if (!e.repeat) advance();
    return true;
  }

  function update(dt) {
    if (talk) {
      const p = engine?.player;
      if (p && Math.hypot(p.x - talk.startX, p.z - talk.startZ) > WALK_AWAY_M) closeTalk();
      else if (onBroom()) closeTalk();
    }
    markerAcc -= dt;
    if (markerAcc <= 0) {
      markerAcc = 0.25;
      const q = getQuest();
      states = q ? markerStates(q, getState(), opts(q)) : new Map();
    }
    markers.update(dt, states);
  }

  return {
    view, targetFor, onTalk, planAct, onKey, landFirst, update, latePaid, lateRefused,
    isTalking: () => !!talk,
    markersShown: () => markers.shown(),
    migrate: (line) => migrateTurnIn(getState(), line, { bagItems: bagItems() }),
    markReady: (id) => markReady(getState(), id),
    isReady: (q) => isReady(q, getState()),
    needsTurnIn,
    dispose() {
      closeTalk(); markers.dispose();
      if (wrappedApiTalk && api.talk === wrappedApiTalk) api.talk = apiTalk; // only if nothing wrapped it after us
    },
  };
}
