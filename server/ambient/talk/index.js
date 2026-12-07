// Chat that moves: picks written lines from the corpus, fills them from the live world and paces them by the
// campus day. Driven by tick(t) (the server calls it every 250 ms; the lint and the tests drive it with virtual
// time), so one run is reproducible from a seed. Contract: docs/LAUNCH.md "Chat that moves".
import { EMOTES, PHRASES, NEARBY_CHAT_RADIUS } from '../../../shared/protocol.js';
import { renoHour, moodAt } from './world.js';
import { whenHolds, botCanSay, render } from './render.js';
import { placeSafe, loadVoice } from './voice.js';
import { PHRASE_TAGS } from './corpus.js';
import { capKey } from '../../core/ip.js';

// campus lines per minute by campus mood (docs/LAUNCH.md: ~3-6 by day, ~1-2 at night)
export const CAMPUS_RATE = { morning: 4, classchange: 6, lunch: 5.5, afternoon: 4.5, evening: 3, late: 1.5 };
// mean seconds between Nearby lines heard by one real player standing near ambient players
export const NEAR_MEAN_S = { morning: 90, classchange: 75, lunch: 75, afternoon: 90, evening: 105, late: 150 };
export const TEXT_REPEAT_MS = 6 * 3600_000;
export const TEMPLATE_REPEAT_MS = 75 * 60_000;
export const MAX_CAMPUS_SILENCE_MS = 150_000; // after an utterance ends, the next campus line starts within 2.5 min
export const BOT_GAP_MS = 75_000;          // one ambient player says at most one campus line per 75 s
export const REACT_RADIUS = 12;            // metres
export const REACT_PLAYER_GAP_MS = 60_000; // never more than once per visitor address (core capKey) per minute
// Reaction limits against one address with many tabs (launch review, Neon M3): a bot answers at most once per
// BOT_REACT_GAP_MS; the whole campus gives at most REACT_PER_MIN answers a minute; written answers (`when.reply`
// lines) are rarer still, per address and campus-wide, so the reply pool (TEMPLATE_REPEAT_MS) cannot be used up.
export const BOT_REACT_GAP_MS = 20_000;
export const REACT_PER_MIN = 12;
export const REPLY_KEY_GAP_MS = 10 * 60_000;   // one written answer per visitor address per 10 min
export const REPLY_WINDOW_MS = 10 * 60_000, REPLY_PER_WINDOW = 2; // campus-wide written answers per 10 min
export const REACT_DELAY = [1500, 6000];
const ATTEMPTS = 40;

// answers in kind: emote -> [kind, value] choices; phrase index -> choices
const EMOTE_ANSWER = {
  wave: [['em', 'wave'], ['ph', 0]], cheer: [['em', 'cheer'], ['em', 'clap']], dance: [['em', 'dance'], ['em', 'clap'], ['em', 'laugh']],
  clap: [['em', 'clap'], ['em', 'cheer']], laugh: [['em', 'laugh']], point: [['em', 'shrug'], ['em', 'point']],
  shrug: [['em', 'shrug'], ['em', 'laugh']], sit: [['em', 'wave']],
};
const PH = (s) => PHRASES.indexOf(s);
const PHRASE_ANSWER = {
  'Hi!': [['ph', PH('Hi!')], ['em', 'wave']],
  'Follow me': [['em', 'shrug'], ['ph', PH('Nice!')]],
  'Wait for me': [['em', 'wave']],
  'Where is the Knowledge Center?': [['em', 'point']],
  'Meet at the Quad': [['ph', PH('Nice!')], ['em', 'wave']],
  'Late for class!': [['em', 'laugh'], ['em', 'wave']],
  'Nice!': [['ph', PH('Thanks!')], ['em', 'clap']],
  'Thanks!': [['em', 'wave']],
  'Broom race?': [['em', 'laugh'], ['ph', PH('Nice!')]],
  'See you at the lake': [['ph', PH('Bye!')], ['em', 'wave']],
  'Go Nevada!': [['ph', PH('Go Nevada!')], ['em', 'cheer']],
  'Bye!': [['ph', PH('Bye!')], ['em', 'wave']],
};
const REACT_P = { wave: 0.6, Hi: 0.6, default: 0.4 };
export const REPLY_LINE_P = 0.5;   // a reaction is a written Nearby line (when one fits) instead of an emote/phrase
export const LEAVING_NEAR_P = 0.6;   // an announced departure next to a real player gets a Nearby goodbye
export const LEAVING_CAMPUS_P = 0.1; // ...elsewhere a campus goodbye (it takes the next campus slot)
const special = (it) => !!(it.when.reply || it.when.leaving);

/** Small deterministic PRNG (mulberry32) for seeded runs. */
export function seededRand(seed = 1) {
  let a = (Number(seed) >>> 0) || 1;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * opts: {sim, corpus (compiled), weather ({reading()}), deliver(bot, ch, text, info) -> recipients,
 *   realConns() -> iterable of conns ({id, pos}), now, rand, log, enabled() -> bool}
 */
export function createTalk(opts) {
  const { sim, corpus } = opts;
  const now = opts.now || Date.now;
  const rand = opts.rand || Math.random;
  const log = opts.log || (() => {});
  const enabled = opts.enabled || (() => true);
  const voice = opts.voice || loadVoice();
  const placeCache = new Map();
  const placeOk = (n) => { let v = placeCache.get(n); if (v === undefined) { v = placeSafe(n, voice); placeCache.set(n, v); } return v; };

  const textSeen = new Map(); // rendered text (lowercase) -> ts
  const tplSeen = new Map();  // template id -> ts
  const botSpoke = new Map(); // bot id -> ts of its last campus line
  const nearNext = new Map(); // real conn id -> ts of its next Nearby line
  const reactLast = new Map(); // visitor key (capKey of the address) -> ts of the last reaction it got
  const replyLast = new Map(); // visitor key -> ts of the last written answer it got
  const botReacted = new Map(); // bot id -> ts of its last reaction
  let reactTimes = [], replyTimes = []; // campus-wide, within the last minute / REPLY_WINDOW_MS
  const leavingAt = new Map(); // bot id -> ms it leaves (announced): says nothing else from then on
  let queue = [];             // [{at, fn}] pending turns and reactions
  let nextCampusAt = 0, lastNearStep = 0, lastPrune = 0;
  const stats = { campus: 0, near: 0, exchanges: 0, starved: 0, reactions: 0, aborted: 0, emitted: [] };
  const keepEmitted = !!opts.keepEmitted;
  const offs = [];

  const exp = (mean) => -Math.log(1 - rand()) * mean;
  const uni = (a, b) => a + rand() * (b - a);
  const mood = () => { try { return sim.mood?.() || moodAt(now()); } catch { return moodAt(now()); } };
  const liveBots = () => [...sim.bots()].filter((b) => !leavingAt.has(b.id));
  const alive = (bot) => { try { return !!sim.get(bot.id); } catch { return false; } };
  const real = () => [...opts.realConns()].filter((c) => c && c.pos);

  function world(t) {
    let places = [];
    try { places = (sim.places?.() || []).map((p) => p.name).filter(placeOk); } catch { /* none */ }
    return { t, hour: renoHour(t), mood: mood(), weather: opts.weather?.reading?.() || null, places, bots: liveBots() };
  }

  const fresh = (id, t) => !tplSeen.has(id) || t - tplSeen.get(id) >= TEMPLATE_REPEAT_MS;
  const textFresh = (s, t) => { const k = s.toLowerCase(); return !textSeen.has(k) || t - textSeen.get(k) >= TEXT_REPEAT_MS; };

  function weightedOrder(items) {
    // Efraimidis-Spirakis: random order biased by weight
    return items.map((it) => [Math.pow(rand(), 1 / it.weight), it]).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
  }
  function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  /**
   * Try to make one utterance. chans: allowed `ch` values; speakers: candidate bots for A; partners(a): bots for B/C.
   * -> {item, cast: {A,B,C}, texts: [..]} | null
   */
  function compose(t, w, chans, speakers, partners, { items } = {}) {
    const src = items || [...corpus.lines, ...corpus.exchanges].filter((it) => !special(it)); // reply/goodbye lines only on their trigger
    const pool = src.filter((it) => (items || chans.includes(it.ch)) && fresh(it.id, t) && whenHolds({ ...it.when, speaker: undefined }, w, null));
    let tries = 0;
    for (const item of weightedOrder(pool)) {
      if (tries++ >= ATTEMPTS) break;
      const firstParts = item.kind === 'line' ? item.parts : item.turns.filter((x) => x.who === 'A').map((x) => x.parts).flat();
      const cands = shuffle(speakers.filter((b) => whenHolds(item.when, w, b) && botCanSay(firstParts, b)));
      for (const a of cands.slice(0, 6)) {
        if (item.kind === 'line') {
          const s = render(item.parts, { bot: a, world: w, fills: corpus.fills, rand, placeOk });
          if (s && textFresh(s, t)) return { item, cast: { A: a }, texts: [s] };
          continue;
        }
        const others = shuffle(partners(a).filter((b) => b.id !== a.id));
        if (others.length < item.speakers - 1) continue;
        const cast = { A: a, B: others[0], C: others[1] };
        const texts = [];
        let ok = true;
        for (const turn of item.turns) {
          const bot = cast[turn.who];
          if (!botCanSay(turn.parts, bot)) { ok = false; break; }
          const other = turn.who === 'A' ? cast.B : cast.A;
          const s = render(turn.parts, { bot, other, world: w, fills: corpus.fills, rand, placeOk });
          if (!s || !textFresh(s, t) || texts.includes(s)) { ok = false; break; }
          texts.push(s);
        }
        if (ok) return { item, cast, texts };
      }
    }
    return null;
  }

  function mark(u, t) {
    tplSeen.set(u.item.id, t);
    for (const s of u.texts) textSeen.set(s.toLowerCase(), t);
  }

  function emit(bot, ch, text, info, t) {
    if (!alive(bot) || !enabled()) return 0; // stream off: nothing more is said or acted out (Neon L4)
    if (ch === 'near' && (bot.meta?.broom || bot.activity === 'fly')) return 0; // never emit queued Nearby speech while flying
    const n = opts.deliver(bot, ch, text, info) || 0;
    // a line that says what the speaker does ("waving at everyone") comes with that emote (rate limits may refuse it)
    if (info.emote) { try { sim.emote(bot, info.emote); } catch { /* bot gone */ } }
    stats[ch === 'campus' ? 'campus' : 'near']++;
    if (keepEmitted) stats.emitted.push({ t, ch, text, tpl: info.tpl, bot: bot.name, n });
    return n;
  }

  /** schedule an utterance's turns; returns its duration in ms */
  function play(u, ch, t) {
    mark(u, t);
    if (u.item.kind === 'line') {
      emit(u.cast.A, ch, u.texts[0], { tpl: u.item.id, emote: u.item.emote }, t);
      return 0;
    }
    stats.exchanges++;
    let at = t, aborted = false;
    u.item.turns.forEach((turn, i) => {
      if (i > 0) at += uni(turn.delay[0], turn.delay[1]) * 1000;
      const bot = u.cast[turn.who];
      const text = u.texts[i];
      const fn = (tt) => {
        if (aborted) return;
        if (!alive(bot)) { aborted = true; stats.aborted++; return; } // a speaker left: the exchange just stops
        emit(bot, ch, text, { tpl: u.item.id, turn: i, emote: turn.emote }, tt);
      };
      if (i === 0) fn(t); else queue.push({ at, fn });
    });
    return at - t;
  }

  function campusStep(t) {
    if (!nextCampusAt) { nextCampusAt = t + uni(5000, 20000); return; } // not a burst right after a restart
    if (t < nextCampusAt) return;
    const w = world(t);
    const bots = w.bots;
    if (!bots.length) { nextCampusAt = t + 5000; return; }
    const speakers = bots.filter((b) => !botSpoke.has(b.id) || t - botSpoke.get(b.id) >= BOT_GAP_MS);
    const partners = (a) => {
      const g = a.group != null ? bots.filter((b) => b.group === a.group) : [];
      return g.length > 1 ? g : bots;
    };
    const u = compose(t, w, ['campus', 'any'], speakers, partners);
    if (!u) { stats.starved++; nextCampusAt = t + 5000; return; }
    const dur = play(u, 'campus', t);
    for (const b of Object.values(u.cast)) if (b) botSpoke.set(b.id, t + dur);
    const rate = CAMPUS_RATE[w.mood] ?? 3;
    const mean = 60_000 / rate;
    let gap = 0;
    for (let i = 0; i < u.texts.length; i++) gap += Math.min(3 * mean, Math.max(0.3 * mean, exp(mean)));
    // the campus channel never stays quiet for long, night included
    nextCampusAt = t + Math.min(Math.max(dur + 3000, gap), dur + MAX_CAMPUS_SILENCE_MS);
  }

  function nearStep(t) {
    if (t - lastNearStep < 1000) return;
    lastNearStep = t;
    const conns = real();
    const seen = new Set();
    let w = null, bots = null;
    const r2 = NEARBY_CHAT_RADIUS * NEARBY_CHAT_RADIUS;
    const d2 = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
    for (const c of conns) {
      seen.add(c.id);
      if (!nearNext.has(c.id)) { nearNext.set(c.id, t + Math.max(20_000, exp(45_000))); continue; }
      if (t < nearNext.get(c.id)) continue;
      bots ||= liveBots();
      const near = bots.filter((b) => b.pos && !b.meta?.broom && b.activity !== 'fly' && d2(b.pos, c.pos) <= r2 && Math.abs((b.pos.y || 0) - (c.pos.y || 0)) <= 6);
      if (!near.length) { nearNext.set(c.id, t + 15_000); continue; }
      w ||= world(t);
      const u = compose(t, w, ['near', 'any'], near, () => near);
      const m = (NEAR_MEAN_S[w.mood] ?? 90) * 1000;
      if (!u) { stats.starved++; nearNext.set(c.id, t + 20_000); continue; }
      const dur = play(u, 'near', t);
      // everyone who heard it waits for the next one
      const sp = u.cast.A.pos;
      for (const o of conns) if (d2(o.pos, sp) <= r2) nearNext.set(o.id, t + dur + Math.min(4 * m, Math.max(25_000, exp(m))));
    }
    for (const id of [...nearNext.keys()]) if (!seen.has(id)) nearNext.delete(id);
  }

  function runQueue(t) {
    if (!queue.length) return;
    const due = queue.filter((q) => q.at <= t);
    if (!due.length) return;
    queue = queue.filter((q) => q.at > t);
    due.sort((a, b) => a.at - b.at);
    for (const q of due) { try { q.fn(t); } catch (e) { log('talk_error', { error: String(e?.message).slice(0, 120) }); } }
  }

  function prune(t) {
    if (t - lastPrune < 600_000) return;
    lastPrune = t;
    for (const [k, v] of textSeen) if (t - v >= TEXT_REPEAT_MS) textSeen.delete(k);
    for (const [k, v] of tplSeen) if (t - v >= TEMPLATE_REPEAT_MS) tplSeen.delete(k);
    for (const [k, v] of botSpoke) if (t - v >= BOT_GAP_MS) botSpoke.delete(k);
    for (const [k, v] of reactLast) if (t - v >= REACT_PLAYER_GAP_MS) reactLast.delete(k);
    for (const [k, v] of replyLast) if (t - v >= REPLY_KEY_GAP_MS) replyLast.delete(k);
    for (const [k, v] of botReacted) if (t - v >= BOT_REACT_GAP_MS) botReacted.delete(k);
    for (const [k, v] of leavingAt) if (t - v >= 60_000) leavingAt.delete(k);
  }

  function tick(t = now()) {
    try {
      prune(t);
      // stream off stops everything already queued too: exchange turns, reactions, goodbyes and their emotes (Neon L4)
      if (!enabled()) { queue = []; return; }
      runQueue(t);
      campusStep(t);
      nearStep(t);
    } catch (e) { log('talk_error', { error: String(e?.message).slice(0, 160) }); }
  }

  // ---- reactions to real players' emotes and phrases ----
  /** a written answer to what a real player just did (`when.reply` lines), spoken on Nearby */
  function replyLine(bot, tag, t) {
    if (!enabled()) return null;
    const isPhrase = PHRASE_TAGS.includes(tag);
    const items = [...corpus.lines, ...corpus.exchanges].filter((it) => it.when.reply && (it.when.reply.includes(tag) || it.when.reply.includes('any') || (isPhrase && it.when.reply.includes('phrase'))));
    if (!items.length) return null;
    const w = world(t);
    const near = w.bots.filter((b) => b.id !== bot.id && b.pos && bot.pos && (b.pos.x - bot.pos.x) ** 2 + (b.pos.z - bot.pos.z) ** 2 <= 15 * 15);
    return compose(t, w, ['near', 'campus', 'any'], [bot], () => near, { items });
  }
  // a visitor is its address (all tabs and reconnects from one address or IPv6 /64 share it), not its connection id
  const visitorKey = (conn) => conn.capKey || (conn.ip ? capKey(conn.ip) : `id:${conn.id}`);
  function react(bot, conn, choices, t, tag) {
    if (!enabled() || !bot || !conn || !choices || leavingAt.has(bot.id)) return false;
    if (sim.isAmbient?.(conn.id)) return false; // only real players
    const key = visitorKey(conn);
    if (reactLast.has(key) && t - reactLast.get(key) < REACT_PLAYER_GAP_MS) return false;
    if (botReacted.has(bot.id) && t - botReacted.get(bot.id) < BOT_REACT_GAP_MS) return false;
    reactTimes = reactTimes.filter((x) => t - x < 60_000);
    if (reactTimes.length >= REACT_PER_MIN) return false;
    const pos = conn.pos, bp = bot.pos;
    if (pos && bp && (pos.x - bp.x) ** 2 + (pos.z - bp.z) ** 2 > REACT_RADIUS * REACT_RADIUS) return false;
    reactLast.set(key, t); botReacted.set(bot.id, t); reactTimes.push(t);
    replyTimes = replyTimes.filter((x) => t - x < REPLY_WINDOW_MS);
    const mayWrite = replyTimes.length < REPLY_PER_WINDOW && !(replyLast.has(key) && t - replyLast.get(key) < REPLY_KEY_GAP_MS)
      && !(botSpoke.has(bot.id) && t - botSpoke.get(bot.id) < BOT_REACT_GAP_MS);
    const u = mayWrite && rand() < REPLY_LINE_P ? replyLine(bot, tag, t) : null;
    if (u) {
      replyLast.set(key, t); replyTimes.push(t);
      mark(u, t); // reserved now so nothing else uses the same words meanwhile
      queue.push({ at: t + uni(REACT_DELAY[0], REACT_DELAY[1]), fn: (tt) => {
        if (!alive(bot) || bot.meta?.broom || bot.activity === 'fly') return;
        stats.reactions++;
        play(u, 'near', tt);
      } });
      return true;
    }
    const [kind, value] = choices[Math.floor(rand() * choices.length) % choices.length];
    queue.push({ at: t + uni(REACT_DELAY[0], REACT_DELAY[1]), fn: () => {
      if (!alive(bot) || bot.meta?.broom || bot.activity === 'fly') return;
      stats.reactions++;
      if (kind === 'em' && EMOTES.includes(value)) sim.emote(bot, value);
      else if (kind === 'ph' && value >= 0) sim.phrase(bot, value);
    } });
    return true;
  }
  function onNearEmote({ bot, conn, e }) {
    const t = now();
    if (rand() >= (REACT_P[e] ?? REACT_P.default)) return false;
    return react(bot, conn, EMOTE_ANSWER[e], t, e);
  }
  function onNearPhrase({ bot, conn, i }) {
    const t = now();
    const p = PHRASES[i];
    if (rand() >= (p === 'Hi!' ? REACT_P.Hi : REACT_P.default)) return false;
    return react(bot, conn, PHRASE_ANSWER[p], t, PHRASE_TAGS[i]);
  }

  // ---- goodbyes: only from an ambient player that announced its departure (sim event 'leaving' {bot, at}) ----
  function onLeaving({ bot, at }) {
    const t = now();
    if (!bot) return false;
    leavingAt.set(bot.id, Number.isFinite(at) ? at : t + 60_000); // from now on it starts nothing new
    if (!enabled() || !Number.isFinite(at) || at - t < 4000) return false;
    const window = at - t - 2500; // the last word is said before the player is gone
    const r2 = NEARBY_CHAT_RADIUS * NEARBY_CHAT_RADIUS;
    const heard = bot.pos && !bot.meta?.broom && bot.activity !== 'fly'
      && real().some((c) => (c.pos.x - bot.pos.x) ** 2 + (c.pos.z - bot.pos.z) ** 2 <= r2 && Math.abs((c.pos.y || 0) - (bot.pos.y || 0)) <= 6);
    const ch = heard ? 'near' : 'campus';
    if (rand() >= (heard ? LEAVING_NEAR_P : LEAVING_CAMPUS_P)) return false;
    const items = [...corpus.lines, ...corpus.exchanges].filter((it) => it.when.leaving && (it.ch === ch || it.ch === 'any')
      && (it.kind === 'line' || it.turns.reduce((s, x, i) => s + (i ? x.delay[1] * 1000 : 0), 0) <= window - 6000));
    if (!items.length) return false;
    const w = world(t);
    const others = w.bots.filter((b) => b.id !== bot.id && (ch === 'campus' || (b.pos && (b.pos.x - bot.pos.x) ** 2 + (b.pos.z - bot.pos.z) ** 2 <= r2)));
    const u = compose(t, w, [ch, 'any'], [bot], () => others, { items });
    if (!u) return false;
    mark(u, t);
    if (ch === 'campus') { const mean = 60_000 / (CAMPUS_RATE[w.mood] ?? 3); nextCampusAt = Math.max(nextCampusAt, t + mean * u.texts.length); }
    queue.push({ at: t + uni(500, Math.min(5000, Math.max(600, window - (u.item.kind === 'line' ? 0 : 15_000)))), fn: (tt) => { if (alive(bot)) play(u, ch, tt); } });
    return true;
  }

  if (typeof sim.on === 'function' && opts.listen !== false) {
    offs.push(sim.on('nearEmote', onNearEmote));
    offs.push(sim.on('nearPhrase', onNearPhrase));
    offs.push(sim.on('leaving', onLeaving));
  }

  let timer = null;
  return {
    tick, stats, onNearEmote, onNearPhrase, onLeaving,
    start(everyMs = 250) { if (!timer) { timer = setInterval(() => tick(now()), everyMs); timer.unref?.(); } },
    close() { clearInterval(timer); timer = null; queue = []; for (const off of offs) { try { off?.(); } catch { /* gone */ } } },
    _state: { textSeen, tplSeen, queue: () => queue, reactLast, replyLast, botReacted },
  };
}
