// The hunt (docs/HUNT.md): things to find on campus, a bag per holder, a season with a public standing.
// The server decides everything: where things are (server/hunt/spots.js), which ones a connection may see (only those
// within HUNT_SEE_M of its server-accepted position, under random per-connection tokens), whether a pickup happened
// (reach measured from the movement-validated position, travel since the last teleport, rate) and what a holder has.
// Plugs into the presence hub (server/core/hub.js: hub.attachHunt) like the chat module.
//
// export function createHunt(hub, env[, opts]) -> hunt
import { createHash, createHmac, randomBytes } from 'node:crypto';
import {
  KINDS, SETS, SET_IDS, SET_PIECE_POINTS, SET_BONUS, EVERYTHING_BONUS, EVERYTHING_UNLOCK, clampLook, kindById, setById,
  HUNT_SEE_M, PICK_REACH_M, PICK_AFTER_TELEPORT_M,
} from '../../shared/hunt.js';
import { Bucket } from '../core/ratelimit.js';
import { buildSpots, DEFAULT_SEED } from './spots.js';
import { openHuntStore } from './store.js';
import { renoDayStart, renoWeekStart } from './time.js';
import { PathLog, RECONNECT_HOP_M } from './path.js';
import {
  VerticalGuard, AIR_M, AIR_MS, UNDER_M, REACH_M, LONG_STEP_M, detourBucket, DETOUR_ACCOUNT_RATE, DETOUR_GUEST_RATE, DETOUR_ADDR_RATE, DETOUR_RATE, DETOUR_BURST,
} from './vertical.js';
import { loadGeometry } from './geometry.js';
import { DATA_DIR as SIM_DATA_DIR } from '../ambient/sim/world.js';
import { MAX_SPEED, MAX_VSPEED, TELEPORT_COOLDOWN_MS } from '../../shared/protocol.js';
import { H_BUDGET_MAX, V_BUDGET_MAX, SPAWN_MAX_Y } from '../core/movement.js';
import { loadSolids, SOLIDS_FILE } from './solids.js';
import { chatBanCheck } from './eligibility.js';
import { campus as simCampus } from '../ambient/sim/index.js';

export const HUNT_TYPES = ['pick', 'bag', 'standing', 'give'];
// wave 3B story: finds a quest giver takes. Common kinds only (rare items count for Everything), a few at a time.
export const GIVE_KINDS = KINDS.filter((k) => k.tier === 'common').map((k) => k.id);
export const GIVE_MAX = 10;
export const PICK_VREACH_M = 3;        // vertical reach (docs/HUNT.md)
// a pickup effect carries the picker's position, which is within reach of the spot: it goes only to connections that
// may see that spot anyway (within HUNT_SEE_M of the SPOT, horizontal), real and ambient picks alike
export const FX_RADIUS_M = HUNT_SEE_M;
export const SEE_HYSTERESIS_M = 4;     // a sent spot is withdrawn only beyond HUNT_SEE_M + this (no flicker at the edge)
export const PENDING_MS = 1500;        // a pick slightly out of reach waits this long for the next accepted states
export const PENDING_RANGE_M = 8;      //   ... when the accepted position is within this distance
export const STANDING_TOP = 20;
// after a spawn (first state of a connection: a reconnect may start anywhere) or a teleport, a pickup needs
// PICK_AFTER_TELEPORT_M of accepted travel AND this much time: the movement budget lets 20.5 m through in one burst
export const AFTER_JUMP_MS = 1500;
// The travel rule (picks AND finds): after a jump (first state, teleport, scoring handoff, a long time in the air) a
// connection is "cleared" once its accepted position has been at least PICK_AFTER_TELEPORT_M in a straight line from
// the jump point (net displacement, so a zig-zag on the spot does not count) and afterJumpMs have passed. Until then
// it gets no finds and its picks answer 'teleport'. Every jump withdraws the finds it was sent.
// The air rule: more than AIR_M above the surface a player can stand on (terrain, a walkable stadium surface, row by
// row) at the pick answers 'air'; more than AIR_MS up there since the last jump (dips do not reset it) is a jump: finds
// withdrawn, travel again after landing. A rise the surface does not explain (more than 3 m in any 1 s) or a fall
// faster than gravity is a jump at once (server/hunt/vertical.js).
export { AIR_M, AIR_MS };
// The flag policy (fix/hunt-flags, docs/hunt/FLAGS.md). While no season is active (nothing scores), a failed path check
// FLAGS the pickup and does nothing else: no find is withdrawn and the travel rule does not start again. The checks are
// main's, unchanged; after a failure they start again from that state (the guard is anchored there, as main's jump
// did, so every later verdict is the one main gave) and the pickup log keeps the failure with the place it happened
// (path.js flag(); the finalist report shows it on the path). Refused outright, as before, are only the failures that
// no network timing, sampling or report gap produces from honest play:
//  - speed: the movement authority (server/core/movement.js) corrects a state over budget (unchanged, not a hunt check);
//  - teleport: a search, or a join beyond legal travel, is a jump (unchanged);
//  - INSIDE-SOLID and UNDERGROUND as positions: the state the client sent (or the anchor point it starts from) is inside
//    a solid or more than UNDER_M inside the terrain, and the movement authority did not move it there. A position
//    the speed budget made (fix round, review Neon 87 Q1-2: the 20.5 m burst cap shortens a long step after a report
//    gap but keeps its height change, which can put an honest player's accepted feet in a wall or under a slope) is
//    only flagged, and so is the next state's look back at that anchor.
// Flagged only: UNSUPPORTED-RISE and FAST-FALL (jump-arc physics with slack: report gaps and arrival jitter produce them
// from honest play, 727 of the 1,328 mixed-gap traces on main), the air rule (more than AIR_MS up there), and every
// segment through a solid that the positions at both ends do not explain (fix round, review Neon 87 Q1-1, Q1-3: the
// way-round search fails for honest players over a terrain dip at the end of the Mackay stand, and arrival jitter
// shortens the gap it searches with; a starved search is no evidence either). A pick more than AIR_M above the floor is
// allowed and flagged as air (fix round, Neon 87 Q1-4: jumping onto a find from a ledge); a season refuses it ('air').
// NOT ENOUGH FOR A PRIZE SEASON (docs/hunt/NEXT-APPROACH.md: a person can only flag what a cheat shows). While a season
// is active, every failed check is a foul again exactly as on main (finds withdrawn, travel again): the smaller of
// "keep today's fouls" and "refuse to start"; the server logs hunt_warn_policy at start when a season is configured.
export const HARD_FOULS = ['inside', 'under'];
/** what a path-check verdict (vertical.js step()) does. fouling: a season is active; moved: the movement authority
 * corrected this state (or the anchor it is judged from was such a state). -> null | {act: 'jump' | 'air' | 'flag',
 * kind: 'inside' | 'under' | 'rise' | 'fall' | 'air'} */
export function verdictAction(v, fouling, { moved = false } = {}) {
  if (v?.foul) {
    // a segment through a solid can hide feet under the terrain (the verdict names the solid first): underground wins
    const kind = v.foul === 'inside' && !v.inPoint && v.under ? 'under' : v.foul;
    const position = kind === 'inside' ? v.inPoint : kind === 'under'; // the state itself, not the way to it
    return { act: fouling || (position && !moved) ? 'jump' : 'flag', kind };
  }
  if (v?.airFoul) return { act: fouling ? 'air' : 'flag', kind: 'air' };
  return null;
}
// The holder's trail (review N4, Codex 5; HF5): where the holder's scoring connection last was (ONE place per holder,
// review N4-2: four places made a warp network), with the movement authority's remaining distance credit (horizontal
// and vertical, server/core/movement.js) as of the state that wrote it, the path checks' state there, and the holder's
// path log (below). Only the connection holding the scoring lease writes its place (on each accepted state, and when
// the lease passes to it); a secondary tab's movement or map teleport never does. A connection that joins the holder
// (a new connection's first state, a lease handoff, a sign-in on a live tab) is judged against it, the holder's
// teleport cooldown FIRST (review N4-2):
//  - within TELEPORT_COOLDOWN_MS of the holder's last teleport: a new connection starts at the place, with its balance,
//    all of it taken (the hub budgets the state from there: a hop is corrected back, an honest reconnect where the
//    player was is not); a sign-in farther than that balance is moved back to the place (a correction);
//  - otherwise within the place's legal reach (the credit left there plus MAX_SPEED x the time since): it starts with
//    that reach minus the distance (at most one burst) and the place's credit is taken. So N reconnects cover no
//    more ground than one connection that stayed, in the same time (the socket boundary renews nothing);
//  - beyond it: a teleport for the holder (cooldown, sibling reservations dropped).
// The holder's last teleport time (any tab's landing, or a join that counted as one) is holder-wide. Kept TRAIL_MS
// after the last write, for at most TRAIL_MAX holders; at capacity the oldest entry of a holder with no live
// connection and no running cooldown is dropped first.
// The holder's path log (HF5, review Codex 6): the pickup log's audit figures (path.js) belong to the holder and run
// on across reconnects, handoffs and sign-ins until its next pickup, so a finalist's row covers every leg since the
// previous pickup. Only the lease connection writes to it; a secondary tab keeps a scratch log nobody reads (review
// N4-3: a tab's walking before it took the lease counted as the path). With no live connection left, the log keeps at
// most PARKED_POINTS (accounts) or PARKED_GUEST_POINTS (guest bags) intermediate points and all of its counts.
export const TRAIL_MS = 30 * 60000;
export const TRAIL_MAX = 50000;
export const TRAIL_SLOTS = 1;
export const PARKED_POINTS = 200;
export const PARKED_GUEST_POINTS = 16;
// A reload respawns the browser client at The Quad (src/engine/engine.js: findPlace('The Quad'), the point itself, at
// the spawn floor). A new connection whose first state is within RESPAWN_M of that point, within RESPAWN_DY of the
// spawn floor there, is a respawn whatever its distance from where the holder was (review Codex 6: within the movement
// balance it was a hop): a note in the finalist report, never RECONNECT-HOP; beyond legal travel it is also the
// holder's teleport (cooldown; inside it the connection starts where the holder was, like any far hop) (review R5).
// A respawn starts a fresh anchor on the spawn floor (the client placed the player there; the straight line from the
// old place is no path).
export const RESPAWN_M = 8;
export const RESPAWN_DY = 0.5;
export const SPAWN_PLACE = 'the quad';
// guest connections from one address (IPv4, or IPv6 /64) that get finds at once; more get none until one leaves
export const GUESTS_PER_ADDRESS = 8;
const TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;
const RARE_KINDS = KINDS.filter((k) => k.tier === 'rare').map((k) => k.id);
const on = (v, d) => (v === undefined || v === '' ? d : ['1', 'true', 'yes', 'on'].includes(String(v).trim().toLowerCase()));

/** Season settings (env). -> {id, start, end, rule, text} | null when SEASON_ID/START/END are not all valid */
export function seasonConfig(env = {}) {
  const id = String(env.SEASON_ID || '').trim();
  const start = Date.parse(env.SEASON_START || ''), end = Date.parse(env.SEASON_END || '');
  if (!id || !/^[A-Za-z0-9._-]{1,40}$/.test(id) || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  const rule = env.SEASON_RULE === 'first' ? 'first' : 'points';
  return { id, start, end, rule, text: String(env.SEASON_TEXT || '').slice(0, 2000) };
}

export function createHunt(hub, env = process.env, opts = {}) {
  const now = opts.now || Date.now;
  const afterJumpMs = opts.afterJumpMs ?? AFTER_JUMP_MS, pendingMs = opts.pendingMs ?? PENDING_MS;
  const guestCap = (() => { const n = Number(env.HUNT_GUESTS_PER_IP); return Number.isInteger(n) && n >= 1 && n <= 1000 ? n : GUESTS_PER_ADDRESS; })();
  const enabled = on(env.HUNT_ENABLED, true);
  const storyEnabled = on(env.STORY_ENABLED, false); // wave 3B: `give` (finds handed in to a quest giver)
  const season = opts.season !== undefined ? opts.season : seasonConfig(env);
  const log = (ev, d) => { try { hub.log?.(ev, d); } catch { /* never breaks the hunt */ } };
  // the landmark solids the placement keeps finds out of: a missing, malformed or empty file stops the hunt from opening
  // (server/core/server.js logs hunt_error with its reason; the rest of the server runs) rather than silently placing
  // finds where the client has a solid (review Codex 5, low)
  const solidsDoc = opts.solids || loadSolids(opts.solidsFile || SOLIDS_FILE);
  const solids = opts.spots ? null : solidsDoc;
  const store = opts.store || openHuntStore({ env, now });
  const ownStore = !opts.store;
  // where things are: HUNT_SEED when set; in a season, the season's private seed (made once, kept in hunt.sqlite, never
  // logged); the documented DEFAULT_SEED only for the free hunt without a season (and tests)
  let seasonRow = season ? store.seasonPut(season) : null;
  const seedFrom = env.HUNT_SEED ? 'env' : seasonRow ? 'season' : 'default';
  let T = opts.spots || null;
  for (let tries = 0; !T; tries++) {
    try { T = buildSpots({ seed: env.HUNT_SEED || seasonRow?.seed || DEFAULT_SEED, campus: opts.campus, solids }); } catch (e) {
      // a private seed whose table cannot be built (not seen in 40 random seeds; guarded so a season can never be stuck
      // on one): draw another while nothing has been picked in the season yet
      if (seedFrom !== 'season' || tries >= 5 || !store.seasonReseed(season.id)) throw e;
      seasonRow = store.seasonGet(season.id);
      log('hunt_warn_seed', { why: 'the season seed could not place every find; a new one was drawn' });
    }
  }
  let C = null; // the sim's campus model (building footprints) for the path figures; loaded once, shared with the sim
  const inBuilding = (x, z) => { try { C ||= opts.campus || simCampus(); return C.inBuilding(x, z); } catch { return false; } };
  // the solid world the client collides with (server/hunt/geometry.js): the path checks (server/hunt/vertical.js)
  C ||= opts.campus || simCampus();
  const geo = opts.geometry || loadGeometry({ campus: C, solidsDoc, dataDir: SIM_DATA_DIR });
  // the floor under a player at height y (terrain, or any landmark or building top at or just below the feet)
  const groundAt = (x, z, y = Infinity) => geo.floorAt(x, z, y);
  // the path checks' detour searches (server/hunt/vertical.js): HF7 (review N6-2b) splits HF6's one server pool, which
  // guest sockets could drain for every account. A search draws on its connection's bucket, its holder's (across the
  // holder's connections: a reconnect renews nothing), and for an account the accounts' pool, for a guest its
  // address's share and the guests' pool. Only the holder's scoring connection searches, and a guest only within its
  // address's cap: any other connection never does (a solid on its straight line stands).
  const accountPool = detourBucket(DETOUR_ACCOUNT_RATE), guestPool = detourBucket(DETOUR_GUEST_RATE);
  const buckets = new Map(); // 'h:' holder key | 'a:' address -> bucket; a full one is the same as a new one
  let bucketSweep = 0;
  function keyedBucket(k, rate, burst = rate) {
    let b = buckets.get(k);
    if (!b) {
      const t = now();
      if (buckets.size >= 20000 && t - bucketSweep > 1000) {
        bucketSweep = t;
        for (const [kk, o] of buckets) if (o.budget + (o.rate * Math.max(0, t - (o.at ?? t))) / 1000 >= o.burst) buckets.delete(kk);
      }
      buckets.set(k, (b = detourBucket(rate, burst)));
    }
    return b;
  }
  function detourBuckets(conn) {
    const h = conn.meta?.hunt?.holder;
    if (!h || h.retired || h.lease !== conn) return null;
    const hb = keyedBucket(`h:${h.key}`, DETOUR_RATE, DETOUR_BURST);
    if (h.kind === 'account') return [hb, accountPool];
    if (!guestActive(conn)) return null;
    return [hb, keyedBucket(`a:${addrOf(conn)}`, DETOUR_ADDR_RATE), guestPool];
  }
  // where a reload respawns the client (src/engine/engine.js)
  const spawnPoint = (() => {
    const pl = (C.places || []).find((q) => String(q.name || '').toLowerCase().includes(SPAWN_PLACE));
    return pl ? { x: pl.x, z: pl.z } : null;
  })();
  const fallbackKey = randomBytes(32);
  const ipHash = (conn) => conn.meta?.s2?.ipHash || (() => {
    try { const h = hub.chat?._internals?.hasher; if (h) return h.ip(conn.ip || ''); } catch { /* chat absent */ }
    return createHmac('sha256', fallbackKey).update(String(conn.ip || '')).digest('hex').slice(0, 32);
  })();
  const sha = (s) => createHash('sha256').update(String(s)).digest('hex');

  // spatial grid of spots (40 m cells)
  const CELL = 40;
  const grid = new Map();
  for (const s of T.spots) {
    const k = `${Math.floor(s.x / CELL)},${Math.floor(s.z / CELL)}`;
    (grid.get(k) || grid.set(k, []).get(k)).push(s);
  }
  function spotsNear(x, z, r) {
    const out = [];
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++)
      for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) {
        const a = grid.get(`${i},${j}`);
        if (a) for (const s of a) out.push(s);
      }
    return out;
  }

  // ---------- season ----------
  const seasonPublic = () => (season ? { id: season.id, start: new Date(season.start).toISOString(), end: new Date(season.end).toISOString(), rule: season.rule, text: season.text } : null);
  const seasonStarted = (t) => !!season && t >= season.start;
  const seasonActive = (t) => !!season && t >= season.start && t < season.end;
  // set pieces belong to the season once it has started (and stay with it after it ends, until the next one)
  const seasonKey = (t) => (seasonStarted(t) ? season.id : '');

  // ---------- availability (per holder) ----------
  // h: the holder asking. An account inside an active season gets a clean slate: anything taken before the season
  // started (by itself, or by a guest bag merged into it) is available again, so a guest's or a pre-season pickup
  // never locks an account out of scoring a spot in the season.
  function available(spot, at, t, h = null) {
    if (!at) return true;
    if (h?.kind === 'account' && seasonActive(t) && at < season.start) return true;
    if (spot.tier === 'common') return at < renoDayStart(t);
    if (spot.tier === 'rare') return at < renoWeekStart(t);
    return seasonStarted(t) && at < season.start; // set pieces never come back within a season
  }

  // ---------- holders ----------
  // One scoring connection per holder (the lease): the connection that attached to the holder most recently. Only it
  // gets finds and may pick; the holder's other connections (tabs) read the bag and the standing, and their picks
  // answer why 'tab'. When the lease moves to a connection that is already moving (sign-in on a live tab, or the lease
  // holder left and the most recent remaining tab takes over), that is a jump: the new scoring connection must
  // travel PICK_AFTER_TELEPORT_M and wait afterJumpMs, as after a teleport. So two tabs cannot score two places.
  const holders = new Map(); // key -> {key, id, kind, pid, th, taken, unlocked, conns:Set, lease, bucket, retired}
  function holderFor(key, load) {
    let h = holders.get(key);
    if (!h) { h = load(); h.key = key; h.conns = new Set(); h.lease = null; h.bucket = new Bucket(2, 2, now()); holders.set(key, h); }
    return h;
  }
  // the lease: the most recently attached connection that has an accepted position. A tab that has never sent a state
  // cannot take it (review N4-3: tabs opened before any state left the holder's place unwritten); it takes it at its
  // first state if no newer tab holds it. -> true when conn took it now
  let attachSeq = 0;
  function claimLease(h, conn) {
    if (!conn || h.lease === conn) return false;
    const cur = h.lease;
    if (cur && cur.meta.hunt.seq > conn.meta.hunt.seq) return false; // a newer tab scores
    h.lease = conn;
    if (cur?.meta?.hunt) clearVisible(cur); // a tab without the lease gets no finds
    return true;
  }
  // the lease holder left: the most recently attached remaining tab with a position takes it, a jump from where it is
  // (a fresh anchor, support at the spawn floor) judged against the holder's place like any join (review N4-3)
  function handoff(h, t) {
    let next = null;
    for (const c of h.conns) if (c.meta.hunt.lastPos && c.ready && !c.closing && !c.closed && (!next || c.meta.hunt.seq > next.meta.hunt.seq)) next = c;
    if (!next || !claimLease(h, next)) return;
    joinLive(h, next, t, hubNow(), 'handoff', 'handoff');
  }
  // the mover's credit refilled to the hub's clock now, as its next state would (server/core/movement.js applyState)
  function refill(mv, hubT) {
    if (!mv || !Number.isFinite(hubT) || !Number.isFinite(mv.at)) return;
    const dtS = Math.max(0, (hubT - mv.at) / 1000);
    mv.hb = Math.min(H_BUDGET_MAX, mv.hb + MAX_SPEED * dtS); mv.vb = Math.min(V_BUDGET_MAX, mv.vb + MAX_VSPEED * dtS);
    mv.at = Math.max(mv.at, hubT);
  }
  /**
   * a live connection (it has an accepted position and a mover) joins the holder's place: a lease handoff, or a
   * sign-in on a live tab (HF6, review N5-2, N5-4, Codex B1). The join's verdict is used in full, like a new
   * connection's first state: held beyond the place's reach (the holder's teleport cooldown) -> moved back to the
   * place (a `you` correction) with the place's balance; otherwise within reach -> its mover keeps the holder's
   * credit at the place less the displacement, never more than it had (a socket or a tab boundary renews nothing);
   * beyond reach after the cooldown -> the holder's teleport (judgeJoin). Then the mover's clock and the trail's are
   * set to now together, so the next refill counts no time twice, and the place is written from here.
   */
  function joinLive(h, conn, t, hubT, mode, kind, extra = null) {
    const hs = conn.meta.hunt, mv = conn.mv;
    let p = hs.lastPos;
    refill(mv, hubT);
    const j = judgeJoin(h, conn, p, t, hubT, mode);
    if (j.place && j.kind === 'held' && !j.within) {
      const q = j.place;
      const to = { x: q.x, y: q.y, z: q.z };
      if (hub.relocate?.(conn, to, { hb: Math.min(H_BUDGET_MAX, j.b.hb), vb: Math.min(V_BUDGET_MAX, j.b.vb) })) { p = to; hs.lastPos = p; }
      else if (mv) { mv.hb = 0; mv.vb = 0; }
    } else if (j.place && j.kind !== 'teleport' && mv) {
      mv.hb = Math.max(0, Math.min(mv.hb, j.b.hb - j.m)); mv.vb = Math.max(0, Math.min(mv.vb, j.b.vb - j.dy));
    }
    if (mv && Number.isFinite(hubT)) mv.at = hubT;
    hs.lastT = t;
    jumpTo(conn, t, p, kind, { ...hopInfo(j, p), ...extra });
    trailPut(h, conn, p, t); // the holder's scoring place is now where this connection is
    return j;
  }
  // a jump: the travel rule starts again from p, every find sent so far is withdrawn; the path checks start again
  // from p with the support at the spawn floor (server/hunt/vertical.js), or resume: the guard snapshot of the holder's
  // place this connection continues (a reconnect within reach)
  function jumpTo(conn, t, p, kind, info = null, { resume = null, allowRoof = false } = {}) {
    const hs = conn.meta.hunt;
    hs.jumpAt = t; hs.anchor = { x: p.x, z: p.z }; hs.netMax = 0; hs.airFoul = false; hs.airFlag = false; hs.flagsSinceJump = 0; hs.softAnchor = false;
    if (hs.clearTimer) { clearTimeout(hs.clearTimer); hs.clearTimer = null; }
    hs.vg.anchor(t, p, resume, allowRoof ? { allowRoof: true } : null);
    hs.path.jump(t, p, kind, { ...info, above: p.y - groundAt(p.x, p.z, p.y) });
    clearVisible(conn);
  }
  // a path-check verdict on an accepted state (verdictAction above). air: false where main never applied the air rule
  function applyVerdict(conn, t, p, v, { air = true, moved = false } = {}) {
    const hs = conn.meta.hunt, soft = hs.softAnchor;
    hs.softAnchor = false;
    const a = verdictAction(air ? v : { ...v, airFoul: false }, seasonActive(t), { moved: moved || soft });
    if (!a) return;
    if (a.act === 'jump') return jumpTo(conn, t, p, 'foul', { foul: a.kind });
    // a connection already held by the air rule (a season was active when it went up) ends it as main does
    if (a.act === 'air' || hs.airFoul) {
      // too long in the air since the last jump: no finds while up there, a jump where it lands
      if (!hs.airFoul) { hs.airFoul = true; clearVisible(conn); }
      if (v.foul) jumpTo(conn, t, p, 'foul', { foul: v.foul });
      else if (v.above <= AIR_M) jumpTo(conn, t, p, 'air');
      return;
    }
    // flagged: the pickup log keeps it; the checks start again from here as after main's jump; finds and travel stay
    if (a.kind === 'air') {
      if (!hs.airFlag) { hs.airFlag = true; hs.flagsSinceJump++; hs.path.flag(t, p, 'air', v); }
      if (v.above <= AIR_M) { hs.vg.anchor(t, p); hs.airFlag = false; hs.softAnchor = moved; }
      return;
    }
    hs.vg.anchor(t, p); hs.airFlag = false; hs.flagsSinceJump++;
    hs.softAnchor = moved; // an anchor the speed budget placed: the next state's look back at it is no position claim
    hs.path.flag(t, p, a.kind, v);
  }
  // the holder's trail (see TRAIL_MS above), kept after its connections leave
  const trails = new Map(); // holder key -> {t, tpAt, slots: [{tag, x, y, z, t, hb, vb, bAt, vg}] (at most one), path}
  function trailOf(h, t) {
    const r = trails.get(h.key);
    if (!r) return null;
    r.slots = r.slots.filter((s) => t - s.t <= TRAIL_MS);
    if (!r.slots.length && t - r.tpAt > TELEPORT_COOLDOWN_MS && !holders.get(h.key)?.conns.size && t - r.t > TRAIL_MS) { trails.delete(h.key); return null; }
    return r;
  }
  function trailRec(h, t) {
    let r = trails.get(h.key);
    if (r) trails.delete(h.key); else r = { tpAt: -Infinity, slots: [], path: null };
    r.t = t;
    trails.set(h.key, r); // most recently written last
    if (trails.size > TRAIL_MAX) {
      // drop the oldest that no live connection uses and that holds no running cooldown; only if all do, the oldest
      for (const [k, o] of trails) {
        if (trails.size <= TRAIL_MAX) break;
        if (k === h.key || holders.get(k)?.conns.size || t - o.tpAt < TELEPORT_COOLDOWN_MS) continue;
        trails.delete(k);
      }
      while (trails.size > TRAIL_MAX) trails.delete(trails.keys().next().value);
    }
    return r;
  }
  // the holder's path log (see PARKED_POINTS above)
  function holderPath(h, t = now()) {
    const r = trails.get(h.key) || trailRec(h, t);
    return (r.path ||= new PathLog(t, { inBuilding }));
  }
  // the lease holder's place and its mover's remaining distance credit (conn.mv: server/core/movement.js), as of the
  // connection's last accepted state (hs.lastT, this module's clock: the mover refilled then)
  function trailPut(h, conn, p, t) {
    const r = trailRec(h, t), tag = conn.meta.hunt.tag, mv = conn.mv;
    const s = { tag, x: p.x, y: p.y, z: p.z, t };
    const at = conn.meta.hunt.lastT;
    if (mv && Number.isFinite(mv.hb) && Number.isFinite(mv.vb) && Number.isFinite(at)) { s.hb = mv.hb; s.vb = mv.vb; s.bAt = at; }
    else { s.hb = H_BUDGET_MAX; s.vb = V_BUDGET_MAX; s.bAt = -Infinity; }
    s.vg = conn.meta.hunt.vg.snapshot(); // the path checks a reconnect here resumes (support, air time, last state)
    r.slots = [s];
    while (r.slots.length > TRAIL_SLOTS) r.slots.shift();
  }
  // the legal reach from a place at time t: the credit left there plus MAX_SPEED (MAX_VSPEED) x the time since,
  // what one connection that stayed could have covered by then. The new mover starts with this minus the displacement,
  // never more than one burst (the hub clamps to H_BUDGET_MAX / V_BUDGET_MAX)
  const balanceOf = (s, t) => {
    const dt = Math.max(0, (t - s.bAt) / 1000);
    if (!Number.isFinite(dt)) return { hb: Infinity, vb: Infinity };
    return { hb: s.hb + MAX_SPEED * dt, vb: s.vb + MAX_VSPEED * dt };
  };
  // a teleport of the holder (an accepted tp landing in any tab, or a reconnect farther than legal travel) consumes the
  // holder's teleport authority: every connection of the holder waits TELEPORT_COOLDOWN_MS before its next tp, and any
  // reservation another tab made before it is void (hubT: the hub's clock, which the movers use)
  function holderTeleported(h, t, hubT) {
    trailRec(h, t).tpAt = t;
    for (const c of h.conns) {
      if (!c.mv) continue;
      c.mv.tp = null;
      if (Number.isFinite(hubT)) c.mv.lastTpAt = Math.max(c.mv.lastTpAt ?? -Infinity, hubT);
    }
  }
  // the joining mover takes the holder's teleport cooldown, and any tp it reserved before it joined is void (HF6,
  // review N5-4: a guest's reservation survived a sign-in and landed inside the account's cooldown)
  function inheritCooldown(conn, h, t, hubT) {
    if (conn.mv) conn.mv.tp = null;
    const tr = h ? trailOf(h, t) : null;
    if (!tr || !conn.mv || !Number.isFinite(hubT) || !Number.isFinite(tr.tpAt)) return;
    conn.mv.lastTpAt = Math.max(conn.mv.lastTpAt ?? -Infinity, hubT - (t - tr.tpAt));
  }
  const hubNow = () => { try { const v = hub.now?.(); if (Number.isFinite(v)) return v; } catch { /* no hub clock */ } return Date.now(); };
  // a reload's respawn at The Quad: near the point, on the spawn floor there (Controller.place)
  const isRespawn = (p) => !!spawnPoint && Math.hypot(p.x - spawnPoint.x, p.z - spawnPoint.z) <= RESPAWN_M
    && Math.abs(p.y - geo.groundFloor(p.x, p.z)) <= RESPAWN_DY;
  /**
   * a connection joins the holder at p (a new connection's first state, a lease handoff, a sign-in): the cooldown
   * first, then the place's reach (see TRAIL_MS above). Takes the place's credit when it continues from there.
   * -> {kind: 'none' | 'held' | 'resume' | 'teleport', place, b (the place's balance), m, dy, respawn, inCooldown}
   */
  function judgeJoin(h, conn, p, t, hubT, mode) {
    const tr = trailOf(h, t);
    const inCooldown = !!tr && t - tr.tpAt < TELEPORT_COOLDOWN_MS;
    // the joining mover takes the holder's teleport cooldown; a tp it reserved before is void
    inheritCooldown(conn, h, t, hubT);
    const s = tr?.slots[0];
    // a reload's respawn: only when the holder was somewhere (HF6, review Codex 7: a first-ever spawn at The Quad is
    // a spawn); onState confirms it on the accepted position (review N5-3: a held one never went there)
    const respawn = !!s && mode === 'connect' && isRespawn(p);
    // triedRespawn: what the join asked for (onState narrows `respawn` to what it was accepted as; review N6-3)
    if (!s) return { kind: 'none', respawn, triedRespawn: respawn, inCooldown, at: p };
    const y = Math.min(p.y, SPAWN_MAX_Y);
    const b = balanceOf(s, t), m = Math.hypot(p.x - s.x, p.z - s.z), dy = Math.abs(y - s.y);
    const within = m <= b.hb && dy <= b.vb;
    const out = { place: s, b, m, dy, respawn, triedRespawn: respawn, inCooldown, within, at: p };
    if (inCooldown) { s.hb = 0; s.vb = 0; s.bAt = t; return { ...out, kind: 'held' }; }
    if (within) { s.hb = 0; s.vb = 0; s.bAt = t; return { ...out, kind: 'resume' }; }
    holderTeleported(h, t, hubT);
    return { ...out, kind: 'teleport' };
  }
  // the hop a join made, measured in 3D from the holder's place to the accepted position p (review R2c): a respawn
  // is a note instead; farther than legal travel it also counts as a teleport
  // HF6 (review N5-3): a join held back at the place (beyond its reach, inside the holder's cooldown) did not happen:
  // it is no teleport and no respawn (the path goes on from the place); the hop it tried is recorded (a hop, measured
  // to where it asked to start), unless it was a reload's respawn at The Quad (the browser's normal behaviour). Only a
  // join that counted as the holder's teleport is one; only a respawn accepted at The Quad is one.
  // HF7 (review N6-3, Codex 8): a held reload is told apart by what it asked for (triedRespawn), which onState's check
  // of the accepted position does not clear: it moved nobody, so it is no hop either, only a note (heldRespawn).
  function hopInfo(j, p) {
    if (!j?.place) return null;
    const s = j.place, held = j.kind === 'held' && !j.within;
    const heldRespawn = held && !!j.triedRespawn;
    const q = held ? (heldRespawn ? s : j.at || p) : p;
    const m3 = Math.hypot(q.x - s.x, q.y - s.y, q.z - s.z), dy = q.y - s.y;
    return { hopM: m3, hopDy: dy, hopBig: m3 > RECONNECT_HOP_M || Math.abs(dy) > REACH_M, teleport: j.kind === 'teleport', respawn: !held && !!j.respawn, held, heldRespawn, near: j.within };
  }
  const cleared = (hs, t) => !hs.broom && hs.netMax >= PICK_AFTER_TELEPORT_M && t - hs.jumpAt >= afterJumpMs && !hs.airFoul;
  // guest connections per address (hub conn.capKey): only the first guestCap of them get finds
  const guestsByAddr = new Map();
  const addrOf = (conn) => String(conn.capKey ?? conn.ip ?? '');
  function guestActive(conn) {
    let i = 0;
    for (const c of guestsByAddr.get(addrOf(conn)) || []) { if (c === conn) return i < guestCap; i++; }
    return false;
  }
  function untrackGuest(conn) {
    const k = addrOf(conn), set = guestsByAddr.get(k);
    if (set?.delete(conn) && !set.size) guestsByAddr.delete(k);
  }
  function accountHolder(conn) {
    const pid = conn.account?.pid || conn.account?.id;
    // a cached holder whose row is gone or was stripped to an exclusion mark since (the account was deleted by the admin
    // tool and signed in again before chat's poll dropped the old one): the old live side is forgotten first, so the
    // account gets the row it has now and nothing of the deleted record (review of #171, Neon)
    const cached = holders.get(`a:${pid}`);
    if (cached) {
      const row = store.q.byPid.get(pid);
      if (!row || Number(row.id) !== cached.id || (row.name == null && (conn.account?.displayName || conn.name))) dropLive(pid);
    }
    return holderFor(`a:${pid}`, () => {
      const row = store.account(pid, conn.account?.displayName || conn.name);
      return { id: Number(row.id), kind: 'account', pid, taken: store.taken(row.id), unlocked: new Set(store.unlocks(row.id)) };
    });
  }
  // a guest bag by token; {holder, token?: new token to send}
  function guestHolder(token) {
    let fresh = false;
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) { token = randomBytes(16).toString('base64url'); fresh = true; }
    let th = sha(token);
    let row = store.guest(th);
    if (row?.retired) { token = randomBytes(16).toString('base64url'); fresh = true; th = sha(token); row = null; }
    const h = holderFor(`g:${th}`, () => (row
      ? { id: Number(row.id), kind: 'guest', th, taken: store.taken(row.id), unlocked: new Set(store.unlocks(row.id)) }
      : { id: null, kind: 'guest', th, taken: new Map(), unlocked: new Set() })); // made in the store at its first pickup
    if (h.id) store.touch(h.id);
    return { holder: h, token: fresh ? token : null, rawToken: token };
  }
  // attach: the connection joins the holder's tabs; it takes the lease at its first accepted state (onState), or at
  // once on a sign-in of a live tab (onAccount)
  function attach(conn, h) {
    const hs = conn.meta.hunt;
    if (hs.holder === h) return;
    if (hs.holder) detachHolder(conn);
    hs.holder = h; h.conns.add(conn); hs.seq = ++attachSeq;
    if (h.kind === 'guest') { const k = addrOf(conn); (guestsByAddr.get(k) || guestsByAddr.set(k, new Set()).get(k)).add(conn); }
  }
  function detachHolder(conn) {
    const hs = conn.meta.hunt, h = hs?.holder;
    if (!h) return;
    untrackGuest(conn);
    h.conns.delete(conn); hs.holder = null;
    if (h.lease === conn) { h.lease = null; handoff(h, now()); } // the most recently attached tab with a position
    if (!h.conns.size) {
      holders.delete(h.key);
      // nobody plays this holder now: its path log keeps its counts and a few points until it comes back
      const r = trails.get(h.key);
      r?.path?.park(h.kind === 'account' ? PARKED_POINTS : PARKED_GUEST_POINTS);
    }
  }
  // sign-in: a live guest bag moves into the account once (store.merge is atomic and idempotent)
  function mergeInto(guest, acct) {
    if (!guest || guest.kind !== 'guest' || !guest.id || guest.retired) return false;
    const done = store.merge(guest.id, acct.id, (spotId) => T.byId.get(spotId)?.tier !== 'common'); // only commons stay taken
    // refused because the account's row went in this instant (the admin tool): the guest row still exists unmerged,
    // so it stays the live bag of its tabs (#267). An already-merged or purged guest row retires as before.
    const row = done ? null : store.q.holder.get(guest.id);
    if (!done && row && row.merged_into == null) return false;
    guest.retired = true;
    holders.delete(guest.key);
    if (done) {
      acct.taken = store.taken(acct.id);
      acct.unlocked = new Set(store.unlocks(acct.id));
      log('hunt_merge', { into: acct.pid });
    }
    // other tabs still on that guest bag get a new one of their own
    for (const c of [...guest.conns]) if (c.meta?.hunt && !c.account) { guest.conns.delete(c); c.meta.hunt.holder = null; toNewGuest(c); }
    guest.lease = null;
    // the retired bag's trail (its place and path log, up to RAW_MAX points) goes too: nobody can join it again
    // (HF7, review Codex 8: its connections left through this loop, never through the last-disconnect parking)
    trails.delete(guest.key);
    buckets.delete(`h:${guest.key}`);
    return done;
  }
  // a live connection moves to a fresh guest bag (sign-out, or a sibling tab of a guest bag merged at a sign-in): it
  // is that holder's only connection, so it takes the lease at once and starts its travel from where it is (HF6,
  // review N5-5 / Codex B3: its first state was long past, so it never got the lease and saw no finds until a reload)
  function toNewGuest(conn) {
    const g = guestHolder(null);
    attach(conn, g.holder);
    const hs = conn.meta.hunt;
    if (hs.lastPos && conn.ready && !conn.closing && !conn.closed) {
      const t = now();
      claimLease(g.holder, conn);
      refill(conn.mv, hubNow());
      hs.lastT = t;
      jumpTo(conn, t, hs.lastPos, 'spawn');
      trailPut(g.holder, conn, hs.lastPos, t);
    }
    resend(conn, g.token);
  }

  function bagOf(h) {
    if (!h?.id) return { items: {}, found: [], sets: Object.fromEntries(SET_IDS.map((s) => [s, { have: [false, false, false, false, false], done: false }])), unlocked: [], points: 0, seasonPoints: 0 };
    return store.bag(h.id, seasonKey(now()), SET_IDS);
  }
  function huntPayload(conn) { return { on: enabled, season: seasonPublic(), bag: bagOf(conn.meta.hunt.holder), ...(enabled && storyEnabled ? { story: true } : {}) }; }

  // ---------- per connection ----------
  function state(conn) {
    conn.meta ||= {};
    if (!conn.meta.hunt) {
      const hs = conn.meta.hunt = {
        holder: null, visible: new Map(), byToken: new Map(), pending: null, seq: 0,
        jumpAt: now(), anchor: null, netMax: 0, airFoul: false, airFlag: false, broom: false, broomAirPending: false, broomDismountPending: false, flagsSinceJump: 0, softAnchor: false, aboveNow: 0, clearTimer: null, vg: null, join: null,
        lastPos: null, lastT: null, lastVisAt: 0, visPos: null, tag: randomBytes(4).toString('hex'), own: new PathLog(now(), { inBuilding }),
      };
      // the path log: the holder's while this connection holds the lease, its own scratch log otherwise
      hs.vg = new VerticalGuard(geo, () => detourBuckets(conn));
      Object.defineProperty(hs, 'path', { enumerable: true, get() { const h = hs.holder; return h && h.lease === conn ? holderPath(h) : hs.own; } });
    }
    return conn.meta.hunt;
  }
  const send = (c, o) => { try { hub.send(c, o); } catch { /* closed */ } };
  const r1 = (v) => Math.round(v * 10) / 10;

  // the finds this connection may see: available to its holder, within HUNT_SEE_M of the accepted position; only for
  // the holder's scoring connection, once it is cleared by the travel rule, and for at most guestCap guests per address
  function updateVisible(conn, t, force = false) {
    const hs = conn.meta?.hunt;
    if (!hs || !enabled || !conn.ready || !hs.holder) return;
    if (hs.holder.lease !== conn || !cleared(hs, t) || (hs.holder.kind === 'guest' && !guestActive(conn))) {
      if (hs.visible.size) clearVisible(conn);
      hs.visPos = null;
      return;
    }
    const p = conn.pos;
    if (!force && hs.visPos && t - hs.lastVisAt < 1000 && Math.hypot(p.x - hs.visPos.x, p.z - hs.visPos.z) < 1.5) return;
    hs.lastVisAt = t; hs.visPos = { x: p.x, z: p.z };
    const h = hs.holder, add = [], del = [];
    for (const [id, k] of hs.visible) {
      const s = T.byId.get(id);
      if (Math.hypot(s.x - p.x, s.z - p.z) > HUNT_SEE_M + SEE_HYSTERESIS_M || !available(s, h.taken.get(id), t, h)) {
        hs.visible.delete(id); hs.byToken.delete(k); del.push(k);
        if (hs.pending?.k === k) clearPending(hs);
      }
    }
    for (const s of spotsNear(p.x, p.z, HUNT_SEE_M)) {
      if (hs.visible.has(s.id) || Math.hypot(s.x - p.x, s.z - p.z) > HUNT_SEE_M || !available(s, h.taken.get(s.id), t, h)) continue;
      const k = randomBytes(9).toString('base64url');
      hs.visible.set(s.id, k); hs.byToken.set(k, s.id);
      add.push({ k, kind: s.kind, ...(s.set ? { set: s.set } : {}), x: r1(s.x), y: r1(s.y), z: r1(s.z) });
    }
    if (add.length || del.length) send(conn, { t: 'finds', add, del });
  }
  function clearVisible(conn) {
    const hs = conn.meta.hunt;
    const del = [...hs.visible.values()];
    hs.visible.clear(); hs.byToken.clear(); clearPending(hs);
    if (del.length) send(conn, { t: 'finds', add: [], del });
  }
  // holder changed mid-session: new bag, new finds, looks clamped again
  function resend(conn, bagToken) {
    clearVisible(conn);
    send(conn, { t: 'hunt', ...huntPayload(conn), ...(bagToken ? { bagToken } : {}) });
    reclamp(conn);
    updateVisible(conn, now(), true);
  }
  function reclamp(conn) {
    const lk = clampLook(conn.look, conn.meta.hunt.holder?.unlocked);
    if (lk && JSON.stringify(lk) !== JSON.stringify(conn.look)) hub.setLook?.(conn, lk);
  }

  // ---------- pickup ----------
  function pickErr(conn, k, why) { send(conn, { t: 'err', code: 'pick', why, ...(typeof k === 'string' ? { k } : {}) }); }

  const FALLBACK_BUCKET = new Bucket(2, 2, now());
  function onPick(conn, msg, t) {
    const hs = state(conn);
    const k = msg.k;
    if (!enabled) return pickErr(conn, k, 'off');
    if (typeof k !== 'string' || k.length > 64) return pickErr(conn, null, 'gone');
    if (hs.holder && hs.holder.lease !== conn) return pickErr(conn, k, 'tab'); // another tab of this holder scores
    if (!(hs.holder?.bucket || FALLBACK_BUCKET).take(t)) return pickErr(conn, k, 'rate'); // per holder
    const id = hs.byToken.get(k);
    if (!id) return pickErr(conn, k, 'gone'); // not visible to this connection: another's token, a replay, a guess
    if (hs.pending && hs.pending.k !== k) pickErr(conn, hs.pending.k, 'far');
    clearPending(hs);
    attempt(conn, k, id, t, 'first');
  }
  function clearPending(hs) { if (hs.pending?.timer) clearTimeout(hs.pending.timer); hs.pending = null; }

  // mode 'first': the pick message itself (may wait pendingMs for the accepted position to arrive within reach);
  // 'state': a re-check on a new accepted state; 'expire': the wait is over (answered even if no state came)
  function attempt(conn, k, id, t, mode) {
    const first = mode === 'first';
    const hs = conn.meta.hunt, s = T.byId.get(id), h = hs.holder;
    if (!h || h.retired || !available(s, h.taken.get(id), t, h)) { clearPending(hs); forget(conn, id); return pickErr(conn, k, 'gone'); }
    if (h.lease !== conn) { clearPending(hs); return pickErr(conn, k, 'tab'); } // another tab of this holder scores
    if (!conn.ready) { clearPending(hs); return pickErr(conn, k, 'far'); }
    if (hs.broom) { clearPending(hs); return pickErr(conn, k, 'air'); }
    if (!cleared(hs, t) && !hs.airFoul) { clearPending(hs); return pickErr(conn, k, 'teleport'); }
    // a check flagged before a season started is a foul once it runs (as main's jump would have been): travel again
    // (fix round, review Neon 87 Q2 edge 2)
    if (hs.flagsSinceJump > 0 && seasonActive(t)) { clearPending(hs); jumpTo(conn, t, { ...conn.pos }, 'foul'); return pickErr(conn, k, 'teleport'); }
    if (hs.airFoul || (hs.aboveNow > AIR_M && seasonActive(t))) { clearPending(hs); return pickErr(conn, k, 'air'); }
    const p = conn.pos; // the movement-validated position (server/core/movement.js), never a client claim
    const dh = Math.hypot(p.x - s.x, p.z - s.z), dv = Math.abs(p.y - s.y);
    if (dh <= PICK_REACH_M && dv <= PICK_VREACH_M) {
      clearPending(hs);
      if (hs.aboveNow > AIR_M) hs.path.flag(t, p, 'air', null); // no season: a pick from up there is flagged, not refused
      return take(conn, k, s, t);
    }
    if (first && dh <= PENDING_RANGE_M && dv <= PICK_VREACH_M + 2) {
      const timer = setTimeout(() => { if (hs.pending?.k === k && !conn.closing && !conn.closed) attempt(conn, k, id, now(), 'expire'); }, pendingMs + 5);
      timer.unref?.();
      hs.pending = { k, id, until: t + pendingMs, timer };
      return;
    }
    if (mode === 'state' && t < hs.pending?.until) return;
    clearPending(hs);
    pickErr(conn, k, 'far');
  }
  function forget(conn, id) {
    const hs = conn.meta.hunt, k = hs.visible.get(id);
    if (!k) return;
    hs.visible.delete(id); hs.byToken.delete(k);
    if (hs.pending?.k === k) clearPending(hs);
    return k;
  }

  function take(conn, k, s, t) {
    const hs = conn.meta.hunt;
    let h = hs.holder;
    if (h.lease !== conn) { forget(conn, s.id); return pickErr(conn, k, 'tab'); }
    const signedIn = h.kind === 'account';
    if (!h.id) { const row = store.createGuest(h.th); h.id = Number(row.id); }
    const scoring = signedIn && seasonActive(t);
    // the path so far, kept until the store has the pickup (HF6, review Codex 7: a refused or failed write erased it)
    const plog = hs.path, at = { x: conn.pos.x, y: conn.pos.y, z: conn.pos.z };
    const path = plog.snap(t, at);
    const prev = store.q.lastPick.get(h.id);
    if (prev) path.sincePrev = { ms: t - Number(prev.ts), straightM: +Math.hypot(Number(prev.x) - conn.pos.x, Number(prev.z) - conn.pos.z).toFixed(1), sameConn: prev.conn === `${hs.tag}#${conn.id}` };
    const r = store.pickup({
      holder: h.id, signedIn, spot: s, at: t, pos: { x: r1(conn.pos.x), y: r1(conn.pos.y), z: r1(conn.pos.z) },
      season: { id: season?.id || null, key: seasonKey(t), scoring },
      conn: `${hs.tag}#${conn.id}`, ipHash: ipHash(conn), session: conn.meta?.s2?.token ? sha(conn.meta.s2.token).slice(0, 16) : null,
      path, points: s.tier === 'set' ? SET_PIECE_POINTS : kindById(s.kind)?.points || 1,
      bonus: { set: SET_BONUS, everything: EVERYTHING_BONUS }, setIds: SET_IDS, rareKinds: RARE_KINDS,
      unlockOf: (sid) => setById(sid)?.unlock || null, everythingUnlock: EVERYTHING_UNLOCK,
      available: (at) => available(s, at, t, h),
    });
    if (!r.ok) { forget(conn, s.id); return pickErr(conn, k, 'gone'); }
    plog.reset(t, at); // stored: the next pickup's path starts here
    h.taken.set(s.id, t);
    for (const u of r.unlocked) h.unlocked.add(u);
    forget(conn, s.id);
    // the holder's other connections (tabs) lose the find too
    for (const c of h.conns) if (c !== conn) { const kk = forget(c, s.id); if (kk) send(c, { t: 'finds', add: [], del: [kk] }); }
    // the whole bag, the same shape as the `bag` message: one representation end to end
    send(conn, { t: 'got', k, kind: s.kind, ...(s.set ? { set: s.set, piece: s.piece } : {}), n: r.n, points: r.gained, bag: bagOf(h), ...(r.unlocked.length ? { unlocked: r.unlocked } : {}) });
    fx(conn, s.kind, conn.pos, s);
    log('hunt_pick', { id: conn.id, tier: s.tier, signedIn, scored: scoring });
  }

  // everyone else within FX_RADIUS_M (= HUNT_SEE_M) of the SPOT sees the pickup: the same message for a player and an
  // ambient player. Measured from the spot, not the picker: the picker's position is within reach of the spot, so an
  // effect sent farther away would tell where a find was to someone who may not see it.
  function fx(who, kind, pos, spot) {
    const r2 = FX_RADIUS_M * FX_RADIUS_M;
    const m = { t: 'fx', id: who.id, e: 'pick', kind, x: r1(pos.x), y: r1(pos.y), z: r1(pos.z) };
    const to = new Set();
    for (const c of hub.conns.values()) {
      if (c === who || !c.ready || c.closing || c.closed) continue;
      const dx = c.pos.x - spot.x, dz = c.pos.z - spot.z;
      if (dx * dx + dz * dz <= r2) to.add(c);
    }
    if (to.size) hub.broadcast(m, (c) => to.has(c));
    return to.size;
  }

  // ---------- messages ----------
  function onBag(conn) { send(conn, { t: 'bag', bag: bagOf(state(conn).holder) }); }

  // Finds handed in to a quest giver (wave 3B story, STORY_ENABLED=1). The player only ever loses items by it, so the
  // server checks the shape and takes at most what the bag holds; every tab of the holder gets the new bag.
  function onGive(conn, msg) {
    if (!enabled || !storyEnabled) return send(conn, { t: 'err', code: 'give', why: 'off' });
    const kind = msg.kind, n = msg.n;
    if (typeof kind !== 'string' || !GIVE_KINDS.includes(kind) || !Number.isInteger(n) || n < 1 || n > GIVE_MAX) return send(conn, { t: 'err', code: 'give', why: 'shape' });
    const h = state(conn).holder;
    if (!h?.id) return onBag(conn); // nothing picked up yet: nothing to take
    const r = store.give(h.id, kind, n);
    if (!r.ok) return send(conn, { t: 'err', code: 'give', why: 'gone' });
    const bag = bagOf(h);
    for (const c of new Set([conn, ...(h.conns || [])])) send(c, { t: 'bag', bag });
    log('hunt_give', { id: conn.id, kind, asked: n, taken: r.taken });
  }

  let standingCache = null;
  // the shared eligibility (server/hunt/eligibility.js) reads bans from the chat module's store
  const banCheck = () => chatBanCheck(hub.chat?._internals?.store || null);
  function onStanding(conn) {
    const hs = state(conn);
    if (!season) return send(conn, { t: 'standing', season: null, top: [], me: null });
    const t = now();
    if (!standingCache || t - standingCache.at > 2000) {
      standingCache = { at: t, ...store.standing(season.id, season.rule, { limit: STANDING_TOP, isBanned: banCheck() }) };
    }
    const row = (r) => ({ rank: r.rank, name: r.name, points: r.points, sets: r.sets, at: new Date(r.at).toISOString(), ...(season.rule === 'first' ? { complete: r.complete ? new Date(r.complete).toISOString() : null } : {}) });
    const h = hs.holder;
    let me = null;
    if (h?.kind === 'account') {
      const mine = standingCache.all.find((r) => r.pid === h.pid);
      me = mine ? row(mine) : { rank: null, name: null, points: 0, sets: 0, at: null };
    }
    send(conn, { t: 'standing', season: seasonPublic(), top: standingCache.top.map(row), me });
  }

  // ---------- ambient players (no holder, nothing stored) ----------
  const botTaken = new Map(); // spot id -> ms: bots leave a spot alone for a while after one of them picked there
  let ambientTimer = null;
  function ambientTick() {
    const sim = hub.sim;
    if (!enabled || !sim || sim.closed || typeof sim.collect !== 'function') return;
    const t = now();
    for (const [id, at] of botTaken) if (t - at > 15 * 60000) botTaken.delete(id);
    for (const bot of hub.bots.values()) {
      if (!bot._s || bot.activity !== 'walk' || Math.random() > (opts.ambientChance ?? 0.02)) continue;
      let best = null, bd = 25;
      for (const s of spotsNear(bot.pos.x, bot.pos.z, 25)) {
        if (s.tier !== 'common' || botTaken.has(s.id)) continue;
        const d = Math.hypot(s.x - bot.pos.x, s.z - bot.pos.z);
        if (d < bd) { bd = d; best = s; }
      }
      if (!best) continue;
      const s = best;
      if (sim.collect(bot, s.x, s.z, () => {
        if (hub.bots.get(bot.id) !== bot || Math.hypot(bot.pos.x - s.x, bot.pos.z - s.z) > PICK_REACH_M) return;
        botTaken.set(s.id, now());
        fx(bot, s.kind, bot.pos, s);
      })) botTaken.set(s.id, t);
    }
  }

  // season start/end: tell everyone, refresh what they see (set pieces come back at a season start)
  let lastActive = seasonActive(now());
  function slow() {
    const t = now();
    const a = seasonActive(t);
    if (a !== lastActive) {
      lastActive = a;
      hub.broadcast({ t: 'season', on: enabled, season: seasonPublic() });
      log('hunt_season', { active: a, id: season?.id || null });
    }
    for (const c of hub.conns.values()) if (c.meta?.hunt) updateVisible(c, t, true);
  }
  // ---------- deleted accounts (docs/SAFETY.md §12) ----------
  // chat.sqlite is the authority and commits first; this file follows. The chat store says per pid 'live', 'held' (a
  // deletion mark kept for the hunt exclusion) or 'gone'; with no chat module nothing here is ever forgotten.
  const chatStore = () => { const s = hub.chat?._internals?.store; return typeof s?.accountStatus === 'function' ? s : null; };
  // the live side of a forgotten account: its holder, path log and detour bucket go; a connection still on it (none
  // after chat's sign-out, which moved each to a fresh guest bag through onAccount) moves to a fresh guest bag too
  function dropLive(pid) {
    const key = `a:${pid}`, h = holders.get(key);
    if (h) {
      h.retired = true; // a pick already under way answers 'gone' (attempt), nothing is written under it
      for (const c of [...h.conns]) {
        const hs = c.meta?.hunt;
        if (hs?.holder !== h) { h.conns.delete(c); continue; }
        detachHolder(c);
        if (hs.hello && c.phase === 'live' && !c.closing && !c.closed) toNewGuest(c);
      }
      holders.delete(key);
    }
    trails.delete(key);
    buckets.delete(`h:${key}`);
    standingCache = null;
  }
  // one account deleted (chat's poll saw its audit row, or the player deleted it here): forget its record
  function accountGone(pid) {
    const cs = chatStore();
    if (!cs || typeof pid !== 'string') return null;
    const st = cs.accountStatus(pid);
    if (st === 'live') return null; // signed in again since (a revived mark): its record is its own again
    dropLive(pid);
    const r = store.forgetAccount(pid, { keepExcluded: st === 'held' });
    log('hunt_forget', { holders: r.holders, stripped: r.stripped > 0 });
    return r;
  }
  // every deleted account, also after a crash between the two files or a deletion by the admin tool (at start, hourly)
  function reconcile(where) {
    const cs = chatStore();
    if (!cs) return null;
    try {
      const r = store.reconcileWithChat(cs);
      for (const pid of r.forgotten) dropLive(pid);
      if (r.forgotten.length || r.orphans) log('hunt_reconcile', { where, accounts: r.forgotten.length, orphans: r.orphans });
      return r;
    } catch (e) { log('hunt_error', { where: 'reconcile', err: String(e?.message) }); return null; }
  }
  reconcile('start');

  let slowTimer = null, purgeTimer = null;
  if (opts.timers !== false) {
    slowTimer = setInterval(slow, 5000); slowTimer.unref?.();
    ambientTimer = setInterval(ambientTick, 1000); ambientTimer.unref?.();
    const purge = () => { try { const n = store.purge(); if (n) log('hunt_purge', { guests: n }); } catch (e) { log('hunt_error', { where: 'purge', err: String(e?.message) }); } };
    purge();
    purgeTimer = setInterval(() => { purge(); reconcile('purge'); }, 3600000); purgeTimer.unref?.();
  }
  if (!season && (env.SEASON_ID || env.SEASON_START || env.SEASON_END)) log('hunt_warn_season', { why: 'SEASON_ID, SEASON_START and SEASON_END must all be valid (end after start); running without a season' });
  if (season) log('hunt_warn_policy', { why: 'flag-only path checks are not enough for a prize season: while the season is active every failed path check is a foul again, as before (docs/hunt/FLAGS.md)' });
  log('hunt_ready', { on: enabled, spots: T.spots.length, seedFrom, season: season?.id || null }); // never the seed

  return {
    handles: HUNT_TYPES, spots: T, store, enabled,
    get season() { return season; },

    /** before welcome: picks the holder (account or guest bag), clamps the look, merges a guest bag at sign-in.
     * -> {hunt, bagToken?} for the welcome */
    onHello(conn, msg, hubT) {
      const hs = state(conn);
      let bagToken = null;
      if (conn.account) {
        const acct = accountHolder(conn);
        if (typeof msg.bag === 'string' && TOKEN_RE.test(msg.bag)) {
          const row = store.guest(sha(msg.bag));
          if (row && !row.retired) {
            const g = holders.get(`g:${sha(msg.bag)}`) || { id: Number(row.id), kind: 'guest', key: `g:${sha(msg.bag)}`, conns: new Set() };
            mergeInto(g, acct);
          }
        }
        attach(conn, acct);
      } else {
        const g = guestHolder(msg.bag);
        attach(conn, g.holder);
        bagToken = g.token;
      }
      conn.look = clampLook(conn.look, hs.holder.unlocked);
      hs.hello = true;
      // the new mover inherits the holder's teleport cooldown now, so a tp it asks for before its first state is refused
      // inside it like any other (review R2a; hubT: the hub's clock, which the movers use)
      inheritCooldown(conn, hs.holder, now(), hubT);
      return { hunt: huntPayload(conn), ...(bagToken ? { bagToken } : {}) };
    },

    /**
     * the first state of a connection, before the movement authority (hub.onState; st: the state as sent, hubT: the
     * hub's clock). A holder's reconnect farther from where it was than legal travel covers is a teleport for the
     * holder; within the holder's teleport cooldown -> {x, y, z}: the connection starts there instead (the hub then
     * budgets the state from it). -> null otherwise
     */
    firstState(conn, st, hubT) {
      const hs = conn.meta?.hunt, h = hs?.holder;
      if (!hs?.hello || !h) return null;
      const t = now();
      hs.join = null;
      // only a connection that takes the lease with this state joins the holder's place; an older tab's first state
      // (a newer tab scores) moves nothing of the holder's
      const lead = !h.lease || h.lease.meta.hunt.seq < hs.seq;
      if (!lead) { inheritCooldown(conn, h, t, hubT); return null; }
      const p = { x: st.x, y: Math.min(st.y, SPAWN_MAX_Y), z: st.z };
      const j = judgeJoin(h, conn, p, t, hubT, 'connect');
      hs.join = j;
      if (j.kind === 'held') {
        if (!j.within) log('hunt_hop_held', { id: conn.id });
        const s = j.place;
        return { from: { x: s.x, y: s.y, z: s.z }, hb: Math.min(H_BUDGET_MAX, j.b.hb), vb: Math.min(V_BUDGET_MAX, j.b.vb) };
      }
      if (j.kind === 'resume') return { hb: Math.min(H_BUDGET_MAX, j.b.hb - j.m), vb: Math.min(V_BUDGET_MAX, j.b.vb - j.dy) };
      return null; // no place, or a teleport landing: the mover starts with a full burst, as after an accepted tp
    },

    /** every accepted state (hub.onState): r = movement result, first = first state of the connection, hubT = hub clock */
    onState(conn, r, first, hubT) {
      const hs = conn.meta?.hunt;
      if (!hs?.hello) return;
      const t = now();
      const p = { x: r.x, y: r.y, z: r.z };
      const wasCleared = cleared(hs, t);
      const h = hs.holder;
      let v = null;
      if (first || r.teleported) {
        const j = first ? hs.join : null;
        hs.join = null;
        // a respawn is one only where it was accepted: at The Quad (review N5-3: a held reload stayed at the place)
        if (j) j.respawn = !!j.respawn && !(j.kind === 'held' && !j.within) && isRespawn(p);
        // the first state of the newest tab takes the lease (and the holder's path log with it)
        if (first && h && j) claimLease(h, conn);
        // a reconnect that continues the holder's path (held or within reach, not a respawn): its path checks resume
        // at the place and its first state is a step from there (a foul there is a jump from here); skipped if flying
        const resume = !hs.broom && j && (j.kind === 'held' || j.kind === 'resume') && !j.respawn ? j.place.vg || null : null;
        jumpTo(conn, t, p, first ? 'spawn' : 'teleport', first ? hopInfo(j, p) : null, { resume });
        if (resume) {
          v = hs.vg.step(t, p);
          // its verdicts reach the holder's path log as an ordinary state's do (an unsure detour, building metres,
          // the rise and the fall), its distance not: the hop above holds it (HF7, review N6-2a, Codex 8)
          hs.path.audit(j.place, p, v, { segment: Math.hypot(p.x - j.place.x, p.z - j.place.z) <= LONG_STEP_M });
          applyVerdict(conn, t, p, v, { air: false, moved: !!r.corrected });
        }
        if (hs.broomAirPending || (first && hs.broom)) {
          hs.broomAirPending = false;
          jumpTo(conn, t, p, 'air');
        }
        hs.broomDismountPending = false;
        // a landing in any tab is the holder's teleport (cooldown, sibling reservations void); only the scoring tab's
        // landing moves the holder's place (below)
        if (r.teleported && h) {
          holderTeleported(h, t, hubT);
          // another tab's landing is the holder's teleport in the holder's path log too (review N5-3)
          if (h.lease !== conn) holderPath(h, t).tabTeleport();
        }
      } else if (hs.broom && hs.lastPos) {
        // broom flight: never recorded as a walked path, earns zero travel credit, and still flags solid/underground claims
        const aboveFly = Math.max(p.y - groundAt(p.x, p.z, p.y), p.y - geo.groundFloor(p.x, p.z));
        hs.vg.anchor(t, p);
        hs.aboveNow = aboveFly;
        hs.path.maxAboveM = Math.max(hs.path.maxAboveM, aboveFly);
        hs.path.airMs += Math.max(0, t - (hs.lastT ?? t));
        if (!r.corrected && geo.insideAt(p.x, p.z, p.y)) hs.path.flag(t, p, 'inside', null);
        else if (!r.corrected && p.y < geo.terrain(p.x, p.z) - UNDER_M) hs.path.flag(t, p, 'under', null);
        hs.lastPos = p; hs.lastT = t;
        if (h && h.lease === conn) trailPut(h, conn, p, t);
        if (hs.pending) attempt(conn, hs.pending.k, hs.pending.id, t, 'state');
        updateVisible(conn, t, false);
        return;
      } else if (hs.broomDismountPending && hs.lastPos) {
        // first state right after dismount closes the final flight segment without crediting walked distance or netMax
        hs.broomDismountPending = false;
        const aboveFly = Math.max(p.y - groundAt(p.x, p.z, p.y), p.y - geo.groundFloor(p.x, p.z));
        hs.aboveNow = aboveFly;
        hs.path.maxAboveM = Math.max(hs.path.maxAboveM, aboveFly);
        hs.path.airMs += Math.max(0, t - (hs.lastT ?? t));
        if (!r.corrected && geo.insideAt(p.x, p.z, p.y)) hs.path.flag(t, p, 'inside', null);
        else if (!r.corrected && p.y < geo.terrain(p.x, p.z) - UNDER_M) hs.path.flag(t, p, 'under', null);
        hs.jumpAt = t; hs.anchor = { x: p.x, z: p.z }; hs.netMax = 0;
        hs.vg.anchor(t, p, null, { allowRoof: true });
        hs.path.last = { x: p.x, z: p.z, t };
        hs.lastPos = p; hs.lastT = t;
        if (h && h.lease === conn) trailPut(h, conn, p, t);
        if (hs.pending) attempt(conn, hs.pending.k, hs.pending.id, t, 'state');
        updateVisible(conn, t, false);
        return;
      } else if (hs.lastPos) {
        const d = Math.hypot(p.x - hs.lastPos.x, p.z - hs.lastPos.z);
        v = hs.vg.step(t, p);
        hs.path.step(t, p, d, { mode: (conn.entry?.state ?? 0) & 3, above: v.above, dy: p.y - hs.lastPos.y, v });
        // a path a body cannot take (inside a solid, underground, a rise no jump explains, a fall faster than gravity,
        // a hover): a jump, the support back at the spawn floor (server/hunt/vertical.js); not an AIRBORNE landing
        // (refused or flagged: applyVerdict, the flag policy above)
        applyVerdict(conn, t, p, v, { moved: !!r.corrected });
      }
      const above = v ? v.above : p.y - groundAt(p.x, p.z, p.y);
      hs.aboveNow = above;
      if (hs.anchor && !hs.airFoul && !hs.broom && above <= AIR_M) hs.netMax = Math.max(hs.netMax, Math.hypot(p.x - hs.anchor.x, p.z - hs.anchor.z));
      hs.lastPos = p; hs.lastT = t;
      if (h && h.lease === conn) trailPut(h, conn, p, t);
      if (hs.pending) attempt(conn, hs.pending.k, hs.pending.id, t, 'state');
      const now2 = cleared(hs, t);
      // far enough but not long enough yet: look again when the time is up (a player standing still sends no states)
      if (!now2 && hs.netMax >= PICK_AFTER_TELEPORT_M && !hs.airFoul && !hs.clearTimer) {
        hs.clearTimer = setTimeout(() => { hs.clearTimer = null; if (!conn.closing && !conn.closed) updateVisible(conn, now(), true); }, Math.max(0, afterJumpMs - (t - hs.jumpAt)) + 5);
        hs.clearTimer.unref?.();
      }
      updateVisible(conn, t, first || r.teleported || (now2 && !wasCleared));
    },

    /** broom flight toggle (server/fly): withdraws finds and marks an air jump on mount & dismount */
    onBroom(conn, on) {
      const hs = conn.meta?.hunt;
      if (!hs?.hello) return;
      const next = !!on;
      if (hs.broom === next) return;
      hs.broom = next;
      const t = now();
      const p = conn.ready ? { x: conn.pos.x, y: conn.pos.y, z: conn.pos.z } : null;
      if (next) {
        hs.broomDismountPending = false;
        if (p) {
          hs.broomAirPending = false;
          jumpTo(conn, t, p, 'air');
          if (hs.holder && hs.holder.lease === conn) trailPut(hs.holder, conn, p, t);
        } else {
          hs.broomAirPending = true;
          clearVisible(conn);
        }
      } else {
        hs.broomAirPending = false;
        if (p) {
          hs.broomDismountPending = true;
          jumpTo(conn, t, p, 'air', null, { allowRoof: true });
          if (hs.holder && hs.holder.lease === conn) trailPut(hs.holder, conn, p, t);
        } else {
          hs.broomDismountPending = false;
          clearVisible(conn);
        }
      }
    },

    /** a look the server is about to accept: fields the holder has not unlocked go back to their defaults */
    clampLook(conn, look) { return clampLook(look, conn.meta?.hunt?.holder?.unlocked); },

    /** year: read-only server-authoritative count of a hunt item kind held by conn's holder */
    itemCount(conn, kind) {
      const h = conn?.meta?.hunt?.holder;
      if (!h || h.retired || typeof kind !== 'string' || !kind) return 0;
      return Number(store.q.itemGet.get(h.id, kind)?.n || 0);
    },

    /**
     * year (wave 3B story): a collect quest handed in to its giver takes its finds from conn's holder's bag before the
     * year server records it (paid, or held while a major is due), all of them or none. Every tab of the holder gets
     * the new bag. -> how many were taken: n, or 0 (no holder, a bag without them all, or the write failed)
     */
    takeItems(conn, kind, n) {
      const h = conn?.meta?.hunt?.holder;
      if (!h?.id || h.retired || typeof kind !== 'string' || !kind || !Number.isInteger(n) || n < 1) return 0;
      let r;
      try { r = store.give(h.id, kind, n, { all: true }); } catch (e) { log('hunt_quest_take_failed', { id: conn.id, kind, err: String(e?.message || e) }); return 0; }
      if (!r.ok || r.taken !== n) return 0;
      const bag = bagOf(h);
      for (const c of new Set([conn, ...(h.conns || [])])) send(c, { t: 'bag', bag });
      log('hunt_quest_take', { id: conn.id, kind, taken: r.taken });
      return r.taken;
    },
    /** year (wave 3B story): finds taken for a hand-in the year server then could not record go back. -> ok */
    returnItems(conn, kind, n) {
      const h = conn?.meta?.hunt?.holder;
      if (!h?.id || typeof kind !== 'string' || !kind || !Number.isInteger(n) || n < 1) return false;
      let ok = false;
      try { ok = store.putBack(h.id, kind, n); } catch (e) { log('hunt_quest_return_failed', { id: conn.id, kind, n, err: String(e?.message || e) }); return false; }
      if (!ok) return false;
      const bag = bagOf(h);
      for (const c of new Set([conn, ...(h.conns || [])])) send(c, { t: 'bag', bag });
      log('hunt_quest_return', { id: conn.id, kind, n });
      return true;
    },

    /** chat: is this account excluded from the hunt (its deletion keeps a mark, docs/SAFETY.md §12) */
    excluded(pid) { return typeof pid === 'string' && store.q.byPid.get(pid)?.excluded != null; },
    /** chat: this account was deleted (chat committed first): forget its record and its live holder */
    accountGone,
    reconcile,

    /** the chat module attached or detached an account on a live connection (sign-in / sign-out) */
    onAccount(conn) {
      const hs = conn.meta?.hunt;
      if (!hs?.hello || conn.phase !== 'live' || conn.closing || conn.closed) return;
      if (conn.account) {
        const acct = accountHolder(conn);
        if (hs.holder === acct) return;
        const prev = hs.holder;
        attach(conn, acct);
        // a sign-in on a live tab is a reconnect of the account (review N4-4, Codex 6): the account's teleport cooldown,
        // its place (cooldown first, then reach: a hop inside the cooldown is moved back to the place), a fresh anchor
        // with the support at the spawn floor, and the account's path log from here (the guest's walking is not it)
        const t = now(), hubT = hubNow();
        if (hs.lastPos && conn.ready && conn.mv?.pos) {
          claimLease(acct, conn);
          joinLive(acct, conn, t, hubT, 'signin', 'spawn', { signin: true });
        } else inheritCooldown(conn, acct, t, hubT); // the lease and the place wait for its first state
        if (prev?.kind === 'guest') mergeInto(prev, acct);
        resend(conn, null);
      } else if (hs.holder?.kind === 'account') {
        detachHolder(conn);
        toNewGuest(conn);
      }
    },

    onMessage(conn, msg) {
      const t = now();
      switch (msg.t) {
        case 'pick': return onPick(conn, msg, t);
        case 'bag': return onBag(conn);
        case 'standing': return onStanding(conn);
        case 'give': return onGive(conn, msg);
        default: return undefined;
      }
    },

    onLeave(conn) {
      const hs = conn.meta?.hunt;
      if (!hs) return;
      detachHolder(conn); clearPending(hs);
      if (hs.clearTimer) { clearTimeout(hs.clearTimer); hs.clearTimer = null; }
    },

    close() {
      clearInterval(slowTimer); clearInterval(ambientTimer); clearInterval(purgeTimer);
      if (ownStore) store.close();
    },

    // tests
    _internals: { holders, detourBuckets, accountPool, guestPool, buckets, available, updateVisible, ambientTick, slow, fx, seasonActive, botTaken, seedFrom, guestsByAddr, groundAt, geo, spawnPoint, mergeInto, trails, holderPath },
  };
}
