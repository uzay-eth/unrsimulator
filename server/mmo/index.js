// MMO shell server module (lane U): person-to-person invites and per-connection block lists.
// Controlled by MMO_ENABLED (default off). Zero disk storage: blocks and invites live only as long as the sockets.
// Hooks onto a live hub via hub.onJoin + hub.onTick and wraps conn.onMsg like server/snow, so server/core is untouched.
// Protocol: docs/mmo/MMO-API.md section 6.
import { NEAR_RADIUS } from '../../shared/protocol.js';
import { Bucket } from '../core/ratelimit.js';
import { bool } from '../core/config.js';

const WS_OPEN = 1;
const MAX_FRAME = 512;          // legitimate mmo frames are < 150 B; blocks free-text smuggling
const MAX_HELLO_FRAME = 4096;   // 200 keys do not fit in 512 B; 4096 is the transport cap (MAX_FRAME_BYTES), larger lists go in via mmo_block
const MAX_BLOCKS = 400;          // 200 blocked people on the client, each sent as its key and its display name
const MAX_HELLO_PARTS = 8;      // a block list arrives as up to 8 hello parts of at most MAX_HELLO_FRAME bytes
const RECENT_MAX = 64;          // attempt timestamps kept per connection and per address (bounded; past the limit is still past it)
const MAX_KEY = 32;
const MAX_COOLDOWNS = 64;       // per-sender target cooldowns kept (oldest dropped), bounds memory
const INVITE_PER_MIN = 4;
const INVITE_BURST = 2;
const INVITE_WINDOW_MS = 60_000;
const TARGET_COOLDOWN_MS = 30_000;
const DUEL_FIRST_TO = 3;        // an accepted duel: first to 3 hits,
const DUEL_SECONDS = 60;        // or the lead after 60 s (src/mmo/duel.js DUEL shows the same numbers)
const INVITE_PER_MIN_IP = 8;    // per address (the hub's capKey: IPv4, or the IPv6 /64): a reconnect does not reset it
const T_RE = /"t"\s*:\s*"mmo_/; // cheap prefilter: only frames that claim an mmo_ type are parsed here

export function isMmoEnabled(env = process.env) {
  return bool(env?.MMO_ENABLED, false);
}

// Deterministic [0, 1) draw from (seed, key): a bot's temperament and answer delay are the same on every run
// and for every viewer, and independent of entity id ranges.
function seededUnit(seed, key) {
  let h = (seed ^ 0x811c9dc5) >>> 0;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function hashStr(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

const validKey = (k) => typeof k === 'string' && k.length >= 1 && k.length <= MAX_KEY;
const unusable = (c) => !c || c.closing || c.closed || c.ws?.readyState !== WS_OPEN;

export function attachMmo(hub, env = process.env, opts = {}) {
  if (!opts.force && !isMmoEnabled(env)) return null;

  const now = opts.now || (() => hub.now());
  const rand = opts.rand || Math.random;
  const botSeed = opts.botSeed ?? (env?.AMBIENT_SEED ? hashStr(String(env.AMBIENT_SEED)) : ((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0));
  // MMO_INVITE_TTL_S: how long a person has to answer (default 30 s, clamped 10..300 s; a slow preview machine)
  const envTtl = Number(env?.MMO_INVITE_TTL_S);
  const realInvites = opts.realInvites ?? bool(env?.MMO_REAL_INVITES, false);
  const inviteTtlMs = opts.inviteTtlMs ?? (Number.isFinite(envTtl) ? Math.max(10, Math.min(300, envTtl)) * 1000 : 30_000);
  // the campus should feel alive: ambient players accept about 7 in 10 invites (each its own temperament, ±0.15),
  // answer in 2 to 5 s, and about 1 in 10 never answer (expired, like a person who looks away)
  const botDelayRange = opts.botDelayRange || [2000, 5000];
  const botAcceptP = opts.botAcceptP ?? 0.7;
  // Every ambient player answers (the owner's order of 2026-12-04: a simulated person answers an invite within a few
  // seconds every time, no panel hangs). `botSilentP` above 0 makes that share never answer, like a person who looks
  // away; it stays as an option for whoever wants ambient players harder to tell from people over many invites.
  const botSilentP = opts.botSilentP ?? 0;
  const ips = new Map(); // capKey -> { recent: [t...], cooldowns: Map(targetId -> until) }: survives reconnects
  const targetUntil = new Map(); // targetId -> until: one invite per target per TARGET_COOLDOWN_MS from anyone
  const unseenInvite = new Set(); // targetIds whose running cooldown was left by an invite they were never shown (onInvite, steps 6 and 7)

  const states = new Map();   // conn.id -> { conn, blocks:Set, listBucket, inviteBucket, cooldowns:Map(targetId -> until) }
  const invites = new Map();  // inv -> { inv, kind, from: conn, to: entity, toId, at, bot: null | { answerAt, ok } }
  const openBySender = new Map(); // conn.id -> inv (at most one open invite per sender)
  const botCount = new Map(); // bot key -> invites it has been sent, so repeat invites do not always get the same answer
  let seq = 0;
  let closed = false;

  const stats = { invites: 0, delivered: 0, results: 0, limited: 0, unavailable: 0, blockedHits: 0, malformed: 0, oversize: 0, botAnswers: 0, noStart: 0 };
  Object.defineProperty(stats, 'unseenHeld', { enumerable: true, get: () => unseenInvite.size }); // how many such cooldowns run now

  function send(conn, obj) {
    if (unusable(conn)) return false;
    return hub.send(conn, obj);
  }

  // Targets that count as "a person who can be invited right now". Every miss answers the same way.
  function entityOk(ent) {
    if (!ent || ent.closing || ent.closed) return false;
    if (ent.phase !== 'live' || !ent.ready) return false;
    if (ent.hidden || ent.invisible || ent.meta?.hidden || ent.meta?.invisible) return false;
    return true;
  }

  const pidOf = (ent) => ent.account?.pid || ent.pid || null;
  const botKey = (bot) => String(bot.pid || bot.name || `b:${bot.id}`);

  function makeState(conn, t) {
    const st = {
      conn,
      blocks: new Set(),
      listBucket: new Bucket(2, 10, t),
      helloBucket: new Bucket(1, MAX_HELLO_PARTS + 2, t), // hello parts do not compete with block taps
      nextBlocks: null, nextPart: 0, nextSync: null,
      // fail closed: until this connection's first whole list has arrived it neither sends nor receives invites
      listReady: false,
      inviteBucket: new Bucket(INVITE_PER_MIN / 60, INVITE_BURST, t),
      recent: [], // attempt times inside the last minute: the bucket alone would allow 2 + 4 per minute
      cooldowns: new Map(),
    };
    states.set(conn.id, st);
    return st;
  }

  // ---- invite lifecycle ----

  function closeInvite(rec) {
    invites.delete(rec.inv);
    if (openBySender.get(rec.from.id) === rec.inv) openBySender.delete(rec.from.id);
  }

  // Tell both sides how it ended. `to` is always the OTHER party's id so the client can label the line.
  function finish(rec, state, { toSender = true, toTarget = true } = {}) {
    closeInvite(rec);
    stats.results++;
    // An accepted duel is a snowball fight that the snow module starts, counts and ends (server/snow, "Duels"). When
    // snow is loaded and cannot start it (someone got on a bike, switched snowball fights off, is already in a duel),
    // the invite does not end as accepted: both sides read that it could not start.
    let started = null;
    if (state === 'accepted' && hub.snow?.startDuel) {
      try { started = hub.snow.startDuel(rec.from.id, rec.toId, { snowballs: 3, firstTo: DUEL_FIRST_TO, seconds: DUEL_SECONDS, inv: rec.inv }) === true; } catch (e) { started = false; hub.log('mmo_error', { where: 'snow_duel', err: String(e?.message) }); }
      if (!started) { state = 'nostart'; stats.noStart++; }
    }
    if (toSender) send(rec.from, { t: 'mmo_result', inv: rec.inv, to: rec.toId, state });
    // (a person who was never shown the invite, because they could not duel, is not told how it ended either)
    if (toTarget && !rec.bot?.auto && hub.conns.get(rec.toId) === rec.to) send(rec.to, { t: 'mmo_result', inv: rec.inv, to: rec.from.id, state });
  }

  // Can these two fight a snowball duel right now? '' = yes (also when the snow module is not loaded: then the
  // server has no say), otherwise 'self' (the sender is not ready), 'other', 'off' or 'gone'.
  function duelBar(fromId, toId) {
    try { return hub.snow?.canDuel ? hub.snow.canDuel(fromId, toId) : ''; } catch { return ''; }
  }

  function failInvite(conn, to, state, req) {
    if (state === 'limited') stats.limited++; else stats.unavailable++;
    const m = { t: 'mmo_result', inv: null, to, state };
    if (req !== undefined) m.req = req; // the client's request number, so it can tell which invite this answers
    send(conn, m);
  }

  // Bot answers come from the tick loop (no timers): hash of (seed, bot, how many invites it has had) picks
  // accept/decline around botAcceptP (each bot has its own temperament) and the delay inside botDelayRange.
  function planBotAnswer(bot, t) {
    const key = botKey(bot);
    const n = (botCount.get(key) || 0) + 1;
    botCount.set(key, n);
    const p = Math.max(0.05, Math.min(0.95, botAcceptP + (seededUnit(botSeed, key) - 0.5) * 0.3));
    const ok = seededUnit(botSeed, `${key}#a${n}`) < p;
    if (seededUnit(botSeed, `${key}#s${n}`) < botSilentP) return { silent: true, ok: false, answerAt: Infinity };
    const delay = botDelayRange[0] + seededUnit(botSeed, `${key}#d${n}`) * (botDelayRange[1] - botDelayRange[0]);
    return { answerAt: t + delay, ok };
  }

  function onInvite(conn, msg, t) {
    const st = states.get(conn.id);
    if (!st) return;
    // any `to` is answered (an integer id echoes back, anything else echoes null) after it has paid for the attempt
    const to = Number.isInteger(msg.to) ? msg.to : null;
    const echo = to;
    const req = Number.isInteger(msg.req) && msg.req >= 0 && msg.req < 1e9 ? msg.req : undefined;
    const fail = (to2, state) => failInvite(conn, to2, state, req);

    // 1. Rate. Every attempt (also the ones that end unavailable) pays a token, so ids cannot be probed for free.
    const ipKey = conn.capKey || conn.ip || `c:${conn.id}`;
    let ip = ips.get(ipKey);
    if (!ip) { ip = { recent: [], cooldowns: new Map() }; ips.set(ipKey, ip); }
    const cd = Math.max(st.cooldowns.get(to) ?? -Infinity, ip.cooldowns.get(to) ?? -Infinity);
    while (st.recent.length && t - st.recent[0] >= INVITE_WINDOW_MS) st.recent.shift();
    while (ip.recent.length && t - ip.recent[0] >= INVITE_WINDOW_MS) ip.recent.shift();
    const rateOk = st.recent.length < INVITE_PER_MIN && ip.recent.length < INVITE_PER_MIN_IP && st.inviteBucket.take(t);
    // every attempt counts, refused ones too, so hammering keeps a sender and its address limited
    // bounded, and the newest entries are the ones kept (dropping new refusals would lift the limit early)
    st.recent.push(t); if (st.recent.length > RECENT_MAX) st.recent.shift();
    ip.recent.push(t); if (ip.recent.length > RECENT_MAX) ip.recent.shift();
    if (!rateOk || (to !== null && t < cd)) return fail(echo, 'limited');
    if (msg.kind !== 'duel' || to === null) { stats.malformed++; return fail(echo, 'unavailable'); }
    // 1b. Fail closed: a sender whose block list has not arrived yet cannot invite (it may be inviting someone it blocked).
    if (!st.listReady) return fail(echo, 'unavailable');
    // 2. One open invite per sender.
    if (openBySender.has(conn.id)) return fail(to, 'limited');

    // 3. The target must be a person this sender can currently see and reach.
    const target = hub.entity(to);
    const near = target && entityOk(target) && target !== conn && conn.known?.has(to) &&
      Math.hypot(target.pos.x - conn.pos.x, target.pos.z - conn.pos.z) <= NEAR_RADIUS;
    if (!near) return fail(to, 'unavailable');
    // MMO_REAL_INVITES off (the default): invites between two real players are refused with a readable state; ambient
    // players still answer. Real-to-real invites wait for the owner's chat decision (docs/SAFETY.md section 8).
    if (!realInvites && hub.conns.get(to) === target) return fail(to, 'off');

    // 4. Target blocks sender: identical answer, shape and timing to an absent target. Never reveal the block.
    //    A target whose list has not arrived yet (it just connected or reconnected) is treated the same way: until
    //    its whole list is in, nobody can be shown to be allowed through.
    const isConnTarget = hub.conns.get(to) === target;
    if (isConnTarget) {
      if (!states.get(to)?.listReady) { stats.blockedHits++; return fail(to, 'unavailable'); }
      const tb = states.get(to)?.blocks;
      const spid = pidOf(conn);
      if (tb && (tb.has(conn.name) || (spid && tb.has(spid)))) {
        stats.blockedHits++;
        return fail(to, 'unavailable');
      }
    }
    // 5. Sender blocks target (the sender knows their own list, so this one may say so).
    const tpid = pidOf(target);
    if (st.blocks.has(target.name) || (tpid && st.blocks.has(tpid))) return fail(to, 'blocked');
    // 6. One invite per target per 30 s, whoever sends it: a target cannot be flooded by many senders. To another
    //    sender a recently invited target looks like an absent one.
    //    A cooldown left by an invite the target was never shown (step 7: they could not duel then and were answered
    //    for) holds only while that is still so. Once these two can duel, the next invite goes through; otherwise an
    //    invite nobody saw would keep a person from being invited for 30 s after they got off the bike, and could
    //    be sent again and again without them ever seeing who does it. A sender who cannot duel is answered as
    //    before. The rule is the same for a person and a simulated player.
    const bar = duelBar(conn.id, to); // '' when these two can duel now (asked once: steps 6 and 7 judge the same answer)
    if ((targetUntil.get(to) ?? -Infinity) > t && !(unseenInvite.has(to) && bar === '')) return fail(to, 'unavailable');
    // 7. The duel is a snowball fight: a sender who cannot fight one now (snowball fights off, riding, flying, in a
    //    duel) is told so ('notready'). A target who cannot (a person or a simulated player, the same for both, so
    //    the first answer never tells them apart) still shows as invited: the sender gets mmo_sent and, a few seconds
    //    later, 'declined', like someone who is busy. A person in that state is not shown the invite at all.
    if (bar === 'self') return fail(to, 'notready');

    const inv = `${(++seq).toString(36)}${Math.floor(rand() * 46656).toString(36)}`;
    const busyPerson = isConnTarget && !!bar; // a person who cannot duel now: answered for, never shown the invite
    const rec = {
      inv, kind: 'duel', from: conn, to: target, toId: to, at: t,
      bot: isConnTarget ? (busyPerson ? { answerAt: t + botDelayRange[0] + rand() * (botDelayRange[1] - botDelayRange[0]), ok: false, auto: true } : null) : planBotAnswer(target, t),
    };
    if (rec.bot && bar && !rec.bot.silent) rec.bot.ok = false;
    invites.set(inv, rec);
    openBySender.set(conn.id, inv);
    stats.invites++;
    st.cooldowns.set(to, t + TARGET_COOLDOWN_MS);
    ip.cooldowns.set(to, t + TARGET_COOLDOWN_MS);
    targetUntil.set(to, t + TARGET_COOLDOWN_MS);
    if (bar) unseenInvite.add(to); else unseenInvite.delete(to);
    while (st.cooldowns.size > MAX_COOLDOWNS) st.cooldowns.delete(st.cooldowns.keys().next().value);
    while (ip.cooldowns.size > MAX_COOLDOWNS) ip.cooldowns.delete(ip.cooldowns.keys().next().value);

    // The inviter needs the id to cancel; same shape whether the target is a person or an ambient one.
    const sent = { t: 'mmo_sent', inv, to, kind: 'duel', ttl: Math.round(inviteTtlMs / 1000) };
    if (req !== undefined) sent.req = req;
    send(conn, sent);
    if (isConnTarget && !busyPerson) {
      stats.delivered++;
      send(target, { t: 'mmo_invite', inv, kind: 'duel', from: { id: conn.id, name: conn.name, level: conn.level } });
    }
  }

  function onAnswer(conn, msg) {
    if (typeof msg.inv !== 'string' || typeof msg.ok !== 'boolean') { stats.malformed++; return; }
    const rec = invites.get(msg.inv);
    if (!rec || rec.to !== conn || hub.conns.get(conn.id) !== conn) return; // only the invited connection may answer
    finish(rec, msg.ok ? 'accepted' : 'declined');
  }

  function onCancel(conn, msg) {
    if (typeof msg.inv !== 'string') { stats.malformed++; return; }
    const rec = invites.get(msg.inv);
    if (!rec || rec.from !== conn) return; // only the inviter
    finish(rec, 'cancelled');
  }

  // The block list arrives as hello parts {blocks, part, of, sync}: part 0 starts a new list, the last part replaces
  // the old one. A part out of order drops the half-built list. Every applied list or change is acknowledged with the
  // list's size and the client's `sync` number, so a client whose frame was dropped (rate, size) sends it again.
  const syncOf = (msg) => (Number.isInteger(msg.sync) && msg.sync >= 0 && msg.sync < 1e9 ? msg.sync : null);
  function ack(conn, st, msg) { send(conn, { t: 'mmo_blocks', n: st.blocks.size, sync: syncOf(msg) }); }
  function onHello(conn, msg, t) {
    const st = states.get(conn.id);
    if (!st || !Array.isArray(msg.blocks)) { stats.malformed++; return; }
    if (!st.helloBucket.take(t)) { hub.stats.rateDrops++; return; }
    const of = msg.of === undefined ? 1 : msg.of, part = msg.part === undefined ? 0 : msg.part;
    if (!Number.isInteger(of) || of < 1 || of > MAX_HELLO_PARTS || !Number.isInteger(part) || part < 0 || part >= of) { stats.malformed++; st.nextBlocks = null; return; }
    const sync = syncOf(msg);
    if (part === 0) { st.nextBlocks = new Set(); st.nextOf = of; st.nextSync = sync; }
    // every part of one list carries the sync of its part 0: a part of another revision drops the half-built list
    else if (!st.nextBlocks || part !== st.nextPart + 1 || of !== st.nextOf || sync !== st.nextSync) { stats.malformed++; st.nextBlocks = null; return; }
    st.nextPart = part;
    for (let i = 0; i < msg.blocks.length && st.nextBlocks.size < MAX_BLOCKS; i++) {
      const k = msg.blocks[i];
      if (validKey(k)) st.nextBlocks.add(k); else stats.malformed++;
    }
    if (part === of - 1) { st.blocks = st.nextBlocks; st.nextBlocks = null; st.listReady = true; ack(conn, st, msg); }
  }

  function onBlock(conn, msg, t, add) {
    const st = states.get(conn.id);
    if (!st || !validKey(msg.key)) { stats.malformed++; return; }
    if (!st.listBucket.take(t)) { hub.stats.rateDrops++; return; }
    if (!add) st.blocks.delete(msg.key);
    else if (st.blocks.size < MAX_BLOCKS || st.blocks.has(msg.key)) st.blocks.add(msg.key);
    ack(conn, st, msg);
  }

  // Raw WS interceptor: true when the frame was an mmo_ message and is handled (or deliberately dropped) here.
  function handleRaw(conn, data, isBinary) {
    if (closed || isBinary || conn.closing || conn.closed || conn.phase !== 'live') return false;
    const len = data.length ?? data.byteLength ?? 0;
    // Only frames that claim an mmo_ type are touched; everything else goes to hub.js untouched.
    const str = data.toString('utf8');
    if (!T_RE.test(str)) return false;
    let msg = null;
    if (len <= MAX_HELLO_FRAME) { try { msg = JSON.parse(str); } catch { msg = null; } }
    if (msg && (typeof msg !== 'object' || Array.isArray(msg) || typeof msg.t !== 'string' || !msg.t.startsWith('mmo_'))) return false;

    // Mirror hub.js's global '*' bucket first: if exhausted, fall through so floods still score violations.
    const t = now();
    if (!conn.buckets['*'].take(t)) return false;
    conn.lastMsgAt = t;
    conn.bytesIn += len;
    hub.stats.msgsIn++;
    hub.stats.bytesIn += len;

    if (!msg) { stats.malformed++; return true; }
    if (len > MAX_FRAME && !(msg.t === 'mmo_hello' && len <= MAX_HELLO_FRAME)) { stats.oversize++; return true; }
    switch (msg.t) {
      case 'mmo_hello': onHello(conn, msg, t); break;
      case 'mmo_block': onBlock(conn, msg, t, true); break;
      case 'mmo_unblock': onBlock(conn, msg, t, false); break;
      case 'mmo_invite': onInvite(conn, msg, t); break;
      case 'mmo_answer': onAnswer(conn, msg); break;
      case 'mmo_cancel': onCancel(conn, msg); break;
      default: stats.malformed++; // unknown mmo_ type: swallowed so it cannot reach hub.js as 'unknown'
    }
    return true;
  }

  // Everything tied to a leaving connection: its state, the invites it sent or received, whoever waits on them.
  function cleanupConn(conn) {
    const st = states.get(conn.id);
    if (st && st.conn === conn) states.delete(conn.id);
    for (const rec of [...invites.values()]) {
      if (rec.from === conn) finish(rec, 'cancelled', { toSender: false });
      else if (rec.to === conn) finish(rec, 'cancelled', { toTarget: false });
    }
    openBySender.delete(conn.id);
  }

  function onJoin(conn) {
    if (closed || states.has(conn.id)) return;
    makeState(conn, now());
    const orig = conn.onMsg;
    if (orig && conn.ws) {
      conn.ws.off('message', orig);
      const wrapped = (data, isBinary) => {
        if (handleRaw(conn, data, isBinary)) return;
        orig(data, isBinary);
      };
      conn.onMsg = wrapped;
      conn.ws.on('message', wrapped);
    }
    conn.ws?.once?.('close', () => cleanupConn(conn));
    hub.send(conn, { t: 'mmo_cfg', on: true, realInvites });
  }

  function onTick(t) {
    if (closed) return;
    // Leak guard (same idea as snow): a conn that left without its close event reaching us is cleaned here.
    for (const [id, st] of states) {
      const c = st.conn;
      if (!c || c.closing || c.closed || hub.conns.get(id) !== c) cleanupConn(c || { id });
      else for (const [tid, until] of st.cooldowns) if (t >= until) st.cooldowns.delete(tid);
    }
    for (const [id, until] of targetUntil) if (t >= until) { targetUntil.delete(id); unseenInvite.delete(id); }
    // an ambient player that left takes its invite counter with it
    if (botCount.size) {
      const present = new Set();
      for (const b of hub.bots.values()) present.add(botKey(b));
      for (const k of botCount.keys()) if (!present.has(k)) botCount.delete(k);
    }
    for (const [k, ip] of ips) {
      while (ip.recent.length && t - ip.recent[0] >= INVITE_WINDOW_MS) ip.recent.shift();
      for (const [tid, until] of ip.cooldowns) if (t >= until) ip.cooldowns.delete(tid);
      if (!ip.recent.length && !ip.cooldowns.size) ips.delete(k);
    }
    for (const rec of [...invites.values()]) {
      if (!invites.has(rec.inv)) continue;
      if (hub.conns.get(rec.from.id) !== rec.from) { finish(rec, 'cancelled', { toSender: false }); continue; }
      if (rec.bot) {
        if ((rec.bot.auto ? hub.conns.get(rec.toId) : hub.bots.get(rec.toId)) !== rec.to) { finish(rec, 'cancelled', { toTarget: false }); continue; }
        if (rec.bot.silent) { if (t - rec.at >= inviteTtlMs) finish(rec, 'expired'); }
        else if (t >= rec.bot.answerAt) {
          if (rec.bot.auto) finish(rec, 'declined'); // a person who could not duel: answered for (see onInvite, step 7)
          else { stats.botAnswers++; finish(rec, rec.bot.ok && duelBar(rec.from.id, rec.toId) !== 'other' ? 'accepted' : 'declined'); }
        }
      } else if (hub.conns.get(rec.toId) !== rec.to) {
        finish(rec, 'cancelled', { toTarget: false });
      } else if (t - rec.at >= inviteTtlMs) {
        finish(rec, 'expired');
      }
    }
  }

  const unJoin = hub.onJoin(onJoin);
  const unTick = hub.onTick(onTick);
  for (const c of hub.conns.values()) onJoin(c);
  hub.log('mmo_loaded', { on: true });

  return {
    stats,
    blocksOf(id) { return states.get(id) ? [...states.get(id).blocks] : null; },
    openInvites() { return invites.size; },
    botCounters() { return botCount.size; },
    close() {
      if (closed) return;
      closed = true;
      unJoin();
      unTick();
      states.clear();
      invites.clear();
      openBySender.clear();
      botCount.clear();
      ips.clear();
      targetUntil.clear();
      unseenInvite.clear();
    },
  };
}
