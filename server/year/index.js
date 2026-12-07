// Server-authoritative academic progress, credits, class standing, and department declaration module (wave 3 YEAR).
// Controlled by YEAR_ENABLED=1 (default off). Hooks onto hub via hub.onJoin + hub.onTick + conn.onMsg wrapper so
// server/core/hub.js and server/ambient/sim/looks.js stay completely untouched (#158/#196 preserved).
//
// Security & two-tab invariants:
//   - Zero client-trusted XP, level, or credit grants: client {t:'lv'} frames are blocked while YEAR_ENABLED=1, and
//     every grant is verified server-side from hub-accepted positions, server clock, server hunt bag, and SQLite.
//   - Two simultaneous browser tabs share one holder (signed-in pid or per-origin hashed guest token). Deeds use SQLite
//     PRIMARY KEY (holder, deed_key), walking distance uses a single per-holder lease, active minutes use a per-holder
//     60s gate, and class sessions allow at most one active session per holder. Every update syncs to all tabs of that
//     holder in real time.
//   - Ambient bots receive deterministic real UNR departments/standings and sim:true strictly inside year_acad frames
//     (never altering join frames or look.body).
import { createHash, randomBytes } from 'node:crypto';
import { FLAG_GROUNDED, MAX_FRAME_BYTES, MAX_LEVEL } from '../../shared/protocol.js';
import {
  CLASS_COOLDOWN_MS, CLASS_DURATION_MS, DECLARE_MIN_LEVEL, DEPARTMENTS, MAX_DAILY_SESSIONS,
  NO_DAILY_CAP_COOLDOWN_MS, QUEST_REWARDS, SERVER_XP_RULES, departmentById, renoDayKey,
  standingForCredits, validDepartmentId,
} from '../../shared/academics.js';
import {
  ADVISOR_DECLARE_RADIUS_M, ADVISOR_NPC, isAdvisorNpcId, resolveAdvisorPos,
} from '../../shared/advisor.js';
import { Bucket } from '../core/ratelimit.js';
import { bool } from '../core/config.js';
import { loadYearCampus } from './campus.js';
import { createClassGameEngine, isClassGamesEnabled } from './class-game.js';
import { GUEST_TTL_MS, isNoDailyCapEnabled, openYearStore } from './store.js';

export { isNoDailyCapEnabled };

const WS_OPEN = 1;
const MAX_FRAME = 512;
const MAX_FRAME_ANSWER = 1024;
const TOKEN_RE = /^[A-Za-z0-9_-]{22,64}$/;
const YEAR_RE = /"t"\s*:\s*"(?:year_|lv")|\\u[0-9a-f]{4}/i;
const PLACE_PAD_M = 14;
const DEPT_PAD_M = 18;
const CLASS_STAY_PAD_M = 24;
const WALK_AFTER_TP_M = 8;
const TELEPORT_JUMP_M = 25;
const MINUTE_MS = 60_000;
const ACTIVE_WINDOW_MS = 90_000;
const LEASE_IDLE_MS = 3_000;
const PRUNE_EVERY_MS = 3_600_000;
const GUEST_CREATE_PER_MIN = 20;

export function isYearEnabled(env = process.env) {
  return bool(env?.YEAR_ENABLED, false);
}

export function isAdvisorEnabled(env = process.env) {
  return bool(env?.ADVISOR_ENABLED, false);
}

function sha256(s) {
  return createHash('sha256').update(String(s)).digest('hex');
}

function hashStr(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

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

const unusable = (c) => !c || c.closing || c.closed || c.ws?.readyState !== WS_OPEN;

export function attachYear(hub, env = process.env, opts = {}) {
  if (!opts.force && !isYearEnabled(env)) return null;

  const now = opts.now || (() => hub.now());
  const campus = opts.campus || loadYearCampus(opts.world);
  const noDailyCapOn = opts.noDailyCap != null
    ? !!opts.noDailyCap
    : (opts.store?.noDailyCap != null ? !!opts.store.noDailyCap : isNoDailyCapEnabled(env));
  const store = opts.store || openYearStore({ env, file: opts.dbFile, now, noDailyCap: noDailyCapOn });
  const ownStore = !opts.store;

  const classDurationMs = (() => {
    if (Number.isFinite(opts.classDurationMs)) return Math.max(0, opts.classDurationMs);
    const v = Number(env?.YEAR_CLASS_MS);
    return Number.isFinite(v) && v >= 0 && v <= 60_000 ? v : CLASS_DURATION_MS;
  })();
  const defaultCooldownMs = noDailyCapOn ? NO_DAILY_CAP_COOLDOWN_MS : CLASS_COOLDOWN_MS;
  const classCooldownMs = (() => {
    if (Number.isFinite(opts.classCooldownMs)) return Math.max(0, opts.classCooldownMs);
    const v = Number(env?.YEAR_CLASS_COOLDOWN_MS);
    return Number.isFinite(v) && v >= 0 && v <= 3_600_000 ? v : defaultCooldownMs;
  })();
  const botSeed = opts.botSeed ?? (env?.AMBIENT_SEED ? hashStr(String(env.AMBIENT_SEED)) : 0x59454152);
  // Student/visitor gate (wave 3B, STUDENT_GATE=1, off by default): hub.auth (server/chat) answers per connection and is
  // read at call time, never cached. Without hub.auth the gate fails closed (everyone is a visitor) when it is on.
  const studentGateEnv = bool(env?.STUDENT_GATE, false);
  const canStudy = (conn) => (hub.auth ? !!hub.auth.canStudy(conn) : !studentGateEnv);
  const advisorOn = opts.advisor != null ? !!opts.advisor : isAdvisorEnabled(env);
  const psacBuilding = campus.placeByName?.get(ADVISOR_NPC.place.toLowerCase())?.building || null;
  const [advisorX, advisorZ] = Array.isArray(opts.advisorPos) && opts.advisorPos.length === 2
    ? [Number(opts.advisorPos[0]), Number(opts.advisorPos[1])]
    : resolveAdvisorPos(psacBuilding);
  const isNearAdvisor = (x, z, radius = ADVISOR_DECLARE_RADIUS_M) => (
    Number.isFinite(x) && Number.isFinite(z) && Math.hypot(x - advisorX, z - advisorZ) <= radius
  );
  const classGamesOn = opts.classGames != null ? !!opts.classGames : isClassGamesEnabled(env);
  const classGame = classGamesOn
    ? createClassGameEngine({
        registry: opts.lessonRegistry,
        minSubmitGapMs: opts.minSubmitGapMs,
        challengeTimeoutMs: opts.challengeTimeoutMs,
        maxWrongAttempts: opts.maxWrongAttempts,
        rng: opts.rng,
      })
    : null;

  const states = new Map();       // conn.id -> ConnState
  const holders = new Map();      // holderId -> HolderRuntime
  const ipCreates = new Map();    // capKey -> Bucket (limits guest holder creation per address)
  const botAcadCache = new Map(); // bot.id -> { key, level, banner, data }
  let closed = false;
  let acadSeq = 1;
  let lastDayKey = renoDayKey(now());
  let lastDayCheckAt = now();

  const stats = {
    hellos: 0,
    deeds: 0,
    quests: 0,
    classesStarted: 0,
    classesCompleted: 0,
    classGamesStarted: 0,
    classGamesPassed: 0,
    classGamesFailed: 0,
    coursesCompleted: 0,
    declarations: 0,
    blockedClientLv: 0,
    rejected: 0,
  };

  function send(conn, obj) {
    if (unusable(conn)) return false;
    return hub.send(conn, obj);
  }

  function isFlying(conn) {
    return !!(conn.meta?.broom || hub.fly?.isFlying?.(conn.id));
  }

  function isGrounded(conn) {
    if (!conn.entry) return true;
    return !!(conn.entry.state & FLAG_GROUNDED);
  }

  function getHolderRuntime(holderId) {
    let rt = holders.get(holderId);
    if (!rt) {
      const t = now();
      rt = {
        id: holderId,
        conns: new Set(),
        lease: null,        // single connection that accrues walking flow XP
        leaseActiveAt: 0,
        lastActiveAt: t,
        lastMinuteAt: t,
        carryFoot: 0,
        carryMount: 0,
        pendingMetres: 0,
        activeClass: null,  // { deptId, startedAt, endsAt, connId }
        knownDeeds: store.knownDeeds(holderId),
        version: ++acadSeq,
        state: store.stateOf(holderId),
      };
      holders.set(holderId, rt);
    }
    return rt;
  }

  function resetConnLevel(conn) {
    if (!conn || conn.level === 1) return;
    conn.level = 1;
    hub.broadcast({ t: 'lv', id: conn.id, level: 1 }, (other) => other !== conn && other.known?.has(conn.id));
  }

  function acadOfEntity(ent) {
    if (!ent) return null;
    if (hub.isAmbient(ent.id)) return botAcademic(ent);
    const st = states.get(ent.id);
    if (!st || !st.holder) {
      return {
        id: ent.id,
        dept: null,
        standing: 'freshman',
        level: ent.level || 1,
        sim: false,
        ver: `u:${ent.level || 1}`,
      };
    }
    const hs = st.holder.state;
    return {
      id: ent.id,
      dept: hs?.department || null,
      standing: hs?.standing || 'freshman',
      level: hs?.level || 1,
      sim: false,
      ver: `h:${st.holder.version}`,
    };
  }

  function botAcademic(bot) {
    const key = String(bot.pid || bot.name || `b:${bot.id}`);
    const level = Math.max(1, Math.min(MAX_LEVEL, bot.level | 0 || 1));
    const banner = Number.isInteger(bot.look?.banner) ? bot.look.banner : -1;
    const cached = botAcadCache.get(bot.id);
    if (cached && cached.key === key && cached.level === level && cached.banner === banner) {
      return cached.data;
    }
    let data;
    if (level < DECLARE_MIN_LEVEL) {
      data = { id: bot.id, dept: null, standing: 'freshman', level, sim: true, ver: `b:${level}:u` };
    } else {
      // Prefer a real department whose college matches the bot's banner when possible; else deterministic pick.
      let pool = DEPARTMENTS;
      if (banner >= 0) {
        const matched = DEPARTMENTS.filter((d) => d.bannerIndex === banner);
        if (matched.length) pool = matched;
      }
      const dept = pool[Math.floor(seededUnit(botSeed, `${key}#dept`) * pool.length)];
      // Realistic class standing correlated with bot level (Freshman / Sophomore / Junior / Senior).
      const u = seededUnit(botSeed, `${key}#year`);
      let standing = 'freshman';
      if (level >= 28) standing = u < 0.72 ? 'senior' : 'junior';
      else if (level >= 16) standing = u < 0.25 ? 'senior' : u < 0.8 ? 'junior' : 'sophomore';
      else if (level >= 8) standing = u < 0.3 ? 'junior' : u < 0.8 ? 'sophomore' : 'freshman';
      else standing = u < 0.35 ? 'sophomore' : 'freshman';
      data = { id: bot.id, dept: dept.id, standing, level, sim: true, ver: `b:${level}:${dept.id}:${standing}` };
    }
    if (botAcadCache.size > 2000) botAcadCache.clear();
    botAcadCache.set(bot.id, { key, level, banner, data });
    return data;
  }

  /** year_state for one connection: needsDeclaration (the mandatory Lv-5 Declare window) applies only to students. */
  function publicState(rt, extra = {}, conn = null) {
    const s = rt.state;
    if (!s) return null;
    const t = now();
    const study = conn ? canStudy(conn) : !studentGateEnv;
    if (conn) { const cst = states.get(conn.id); if (cst) cst.lastStudy = study; }
    const msg = {
      t: 'year_state',
      holderKind: s.kind,
      level: s.level,
      xp: s.xp,
      xpToNext: s.xpToNext,
      totalXp: s.totalXp,
      credits: s.credits,
      standing: s.standing,
      department: s.department,
      needsDeclaration: study && s.level >= DECLARE_MIN_LEVEL && !s.department,
      canStudy: study,
      discovered: s.discovered,
      totals: { buildings: campus.buildingCount, landmarks: campus.landmarkCount, npcs: campus.npcCount },
      questsDone: s.questsDone,
      coursesCompleted: s.coursesCompleted || [],
      courseSessions: s.courseSessions || {},
      todayKey: s.todayKey || renoDayKey(t),
      todaySessions: s.todaySessions || 0,
      maxDailySessions: noDailyCapOn ? null : (s.maxDailySessions || MAX_DAILY_SESSIONS),
      ...(noDailyCapOn
        ? {
            noDailyCap: true,
            cooldownLeftMs: s.lastSessionAt && classCooldownMs > 0
              ? Math.max(0, (s.lastSessionAt + classCooldownMs) - t)
              : 0,
          }
        : {}),
      classesCount: s.classesCount,
      metres: s.metres,
      minutes: s.minutes,
      activeClass: rt.activeClass
        ? (rt.activeClass.mode === 'game' && classGame
            ? classGame.publicSummary(rt.activeClass, t)
            : {
                deptId: rt.activeClass.deptId,
                courseId: rt.activeClass.courseId,
                title: rt.activeClass.title,
                startedAt: rt.activeClass.startedAt,
                endsAt: rt.activeClass.endsAt,
                remainingMs: Math.max(0, rt.activeClass.endsAt - t),
                durationMs: Math.max(0, rt.activeClass.endsAt - rt.activeClass.startedAt),
              })
        : null,
      ...extra,
    };
    return msg;
  }

  function notifyCompletedCourses(rt, completedCourses) {
    if (!rt || !Array.isArray(completedCourses) || !completedCourses.length) return;
    for (const cc of completedCourses) {
      stats.coursesCompleted++;
      for (const c of rt.conns) {
        send(c, {
          t: 'year_course',
          state: 'completed',
          courseId: cc.courseId,
          deptId: cc.deptId,
          title: cc.title,
          xp: cc.xp,
          credits: cc.credits,
        });
      }
    }
  }

  /** Sync holder's latest SQLite state to ALL live tabs of this holder and update hub level & nearby viewers. */
  function syncHolder(rt, reason = null) {
    if (!rt) return;
    const prevLevel = rt.state?.level ?? 1;
    const prevDept = rt.state?.department ?? null;
    const prevStanding = rt.state?.standing ?? 'freshman';
    const next = store.stateOf(rt.id);
    if (!next) return;
    rt.state = next;
    const acadChanged = next.level !== prevLevel || next.department !== prevDept || next.standing !== prevStanding;
    if (acadChanged) rt.version = ++acadSeq;

    const extra = reason ? { reason } : {};
    for (const c of rt.conns) {
      if (unusable(c)) continue;
      const oldConnLv = c.level;
      c.level = next.level;
      send(c, publicState(rt, extra, c));
      if (next.level !== oldConnLv) {
        hub.broadcast({ t: 'lv', id: c.id, level: c.level }, (other) => other !== c && other.known?.has(c.id));
      }
    }
  }

  function flushPendingMetres(rt, t = now()) {
    if (!rt || !(rt.pendingMetres >= 1)) return;
    const m = rt.pendingMetres;
    rt.pendingMetres = 0;
    store.addFlow(rt.id, { xp: 0, metres: m, minutes: 0, at: t });
  }

  function detachConn(st) {
    const rt = st.holder;
    if (!rt) return;
    st.holder = null;
    rt.conns.delete(st.conn);
    let cancelledClass = false;
    if (rt.activeClass && rt.activeClass.connId === st.conn.id) {
      const deptId = rt.activeClass.deptId;
      const mode = rt.activeClass.mode || undefined;
      rt.activeClass = null;
      cancelledClass = true;
      for (const c of rt.conns) send(c, { t: 'year_class', state: 'cancelled', mode, deptId, reason: 'disconnected' });
    }
    if (rt.lease === st.conn) {
      rt.lease = rt.conns.size ? rt.conns.values().next().value : null;
      rt.leaseActiveAt = 0;
    }
    if (rt.conns.size === 0) {
      flushPendingMetres(rt);
      holders.delete(rt.id);
    } else if (cancelledClass) {
      syncHolder(rt, 'class_cancelled');
    }
  }

  function attachHolder(st, holderRow, issuedToken = null, reason = null) {
    if (!holderRow || holderRow.retired) return false;
    const extra = {};
    if (issuedToken) extra.token = issuedToken;
    if (reason) extra.reason = reason;
    if (st.holder && st.holder.id === holderRow.id) {
      const rt = st.holder;
      const fresh = store.stateOf(rt.id);
      if (fresh) {
        rt.state = fresh;
        rt.knownDeeds = store.knownDeeds(rt.id);
      }
      send(st.conn, publicState(rt, extra, st.conn));
      return true;
    }
    detachConn(st);
    const rt = getHolderRuntime(holderRow.id);
    rt.conns.add(st.conn);
    if (!rt.lease) { rt.lease = st.conn; rt.leaseActiveAt = 0; }
    st.holder = rt;
    st.boundPid = holderRow.kind === 'account' ? (holderRow.pid || null) : null;
    rt.state = store.stateOf(rt.id);
    rt.knownDeeds = store.knownDeeds(rt.id);
    rt.version = ++acadSeq;
    const oldLv = st.conn.level;
    st.conn.level = rt.state.level;
    if (st.conn.level !== oldLv) {
      hub.broadcast({ t: 'lv', id: st.conn.id, level: st.conn.level }, (other) => other !== st.conn && other.known?.has(st.conn.id));
    }
    send(st.conn, publicState(rt, extra, st.conn));
    return true;
  }

  function takeGuestCreateSlot(conn, t) {
    const key = conn.capKey || conn.ip || `c:${conn.id}`;
    let b = ipCreates.get(key);
    if (!b) {
      if (ipCreates.size > 10_000) {
        for (const [k, v] of ipCreates) if (v.full(t)) ipCreates.delete(k);
        if (ipCreates.size > 10_000) {
          let drop = Math.ceil(ipCreates.size / 10);
          for (const k of ipCreates.keys()) {
            ipCreates.delete(k);
            if (--drop <= 0) break;
          }
        }
      }
      b = new Bucket(GUEST_CREATE_PER_MIN / 60, GUEST_CREATE_PER_MIN, t);
      ipCreates.set(key, b);
    }
    return b.take(t);
  }

  function createFreshGuest(st, t, { bypassRate = false, reason = null } = {}) {
    if (!bypassRate && !takeGuestCreateSlot(st.conn, t)) {
      stats.rejected++;
      resetConnLevel(st.conn);
      send(st.conn, { t: 'year_err', code: 'rate' });
      return false;
    }
    const plain = randomBytes(18).toString('base64url');
    const created = store.createGuest(sha256(plain));
    return attachHolder(st, created, plain, reason);
  }

  /** Atomically merge a guest holder into an account, re-bind/unstrand any live guest tabs, and sync all account tabs. */
  function mergeAndRebindGuest(guestId, acctRow, t) {
    if (!guestId || !acctRow) return false;
    const guestRt = holders.get(guestId);
    let siblings = [];
    if (guestRt) {
      flushPendingMetres(guestRt, t);
      if (guestRt.activeClass) {
        const deptId = guestRt.activeClass.deptId;
        const mode = guestRt.activeClass.mode || undefined;
        guestRt.activeClass = null;
        for (const c of guestRt.conns) send(c, { t: 'year_class', state: 'cancelled', mode, deptId, reason: 'account_merged' });
      }
      siblings = [...guestRt.conns];
    }
    const merged = store.mergeGuestToAccount(guestId, acctRow.id, t);
    for (const c of siblings) {
      const cst = states.get(c.id);
      if (!cst) continue;
      if (c.account?.pid && c.account.pid === acctRow.pid) {
        attachHolder(cst, acctRow);
      } else {
        // Unsigned-in sibling tab on the now-retired guest holder: issue a fresh guest holder so it never soft-locks.
        detachConn(cst);
        resetConnLevel(c);
        if (!unusable(c)) createFreshGuest(cst, t, { bypassRate: true, reason: 'guest_reset' });
      }
    }
    const acctRt = holders.get(acctRow.id);
    if (acctRt) {
      acctRt.knownDeeds = store.knownDeeds(acctRow.id);
      if (merged?.completedCourses?.length) notifyCompletedCourses(acctRt, merged.completedCourses);
      syncHolder(acctRt, 'account_merged');
    }
    return merged;
  }

  function ensureHolder(st, rawToken, t) {
    const pid = st.conn.account?.pid || null;
    if (pid) {
      const acct = store.account(pid);
      attachHolder(st, acct);
      if (typeof rawToken === 'string' && TOKEN_RE.test(rawToken)) {
        const g = store.guest(sha256(rawToken));
        if (g && !g.retired) {
          mergeAndRebindGuest(g.id, acct, t);
        }
      }
      return true;
    }
    if (typeof rawToken === 'string' && TOKEN_RE.test(rawToken)) {
      const g = store.guest(sha256(rawToken));
      if (g && !g.retired) {
        return attachHolder(st, g);
      }
      return createFreshGuest(st, t, { reason: 'guest_replaced' });
    }
    return createFreshGuest(st, t);
  }

  function checkAccountTransition(st, t) {
    const pid = st.conn.account?.pid || null;
    if (pid === st.boundPid) return;
    if (pid) {
      const prevGuestId = st.holder?.state?.kind === 'guest' ? st.holder.id : null;
      const acct = store.account(pid);
      attachHolder(st, acct);
      if (prevGuestId) {
        mergeAndRebindGuest(prevGuestId, acct, t);
      } else {
        syncHolder(st.holder, 'account_merged');
      }
    } else {
      // Signed out: detach from account, reset level, and attach fresh guest so this socket cannot mutate the signed-out account
      detachConn(st);
      st.boundPid = null;
      resetConnLevel(st.conn);
      createFreshGuest(st, t, { bypassRate: true, reason: 'signed_out' });
    }
  }

  function huntBagCount(conn, kind) {
    if (typeof opts.getBagCount === 'function') return Number(opts.getBagCount(conn, kind)) || 0;
    try {
      if (typeof hub.hunt?.itemCount === 'function') {
        return Number(hub.hunt.itemCount(conn, kind)) || 0;
      }
      const h = conn.meta?.hunt?.holder;
      const storeHunt = hub.hunt?._internals?.store || hub.hunt?.store;
      if (h && !h.retired && storeHunt?.q?.itemGet) {
        return Number(storeHunt.q.itemGet.get(h.id, kind)?.n || 0);
      }
    } catch { /* hunt absent */ }
    return 0;
  }

  // ---- inbound handlers ----
  /** Refuse study actions from visitors (STUDENT_GATE) and from students who must declare a major first. */
  function refuseStudy(st) {
    if (!canStudy(st.conn)) {
      stats.rejected++;
      send(st.conn, { t: 'year_err', code: 'visitor' });
      return true;
    }
    const s = st.holder?.state;
    if (s?.needsDeclaration) {
      stats.rejected++;
      send(st.conn, { t: 'year_err', code: 'must_declare_major', need: DECLARE_MIN_LEVEL, level: s.level });
      return true;
    }
    return false;
  }

  function onYearHello(st, msg, t) {
    if (!st.helloBucket.take(t)) { stats.rejected++; return; }
    stats.hellos++;
    const tok = typeof msg.token === 'string' && TOKEN_RE.test(msg.token) ? msg.token : null;
    ensureHolder(st, tok, t);
  }

  function onYearTalk(st, msg, t) {
    if (!st.actBucket.take(t) || !st.holder) { stats.rejected++; return; }
    const npcId = typeof msg.npcId === 'string' ? msg.npcId.slice(0, 48) : '';
    if (advisorOn && isAdvisorNpcId(npcId)) return; // advising dialogue is not a 10-NPC discovery deed
    if (refuseStudy(st)) return;
    const npc = campus.resolveNpc(npcId);
    if (!npc) { stats.rejected++; send(st.conn, { t: 'year_err', code: 'unknown_npc' }); return; }
    if (!st.conn.ready || isFlying(st.conn) || !isGrounded(st.conn) || !campus.isNearNpc(npc.id, st.conn.pos.x, st.conn.pos.z, 12)) {
      stats.rejected++;
      send(st.conn, { t: 'year_err', code: 'not_near_npc', npcId: npc.id });
      return;
    }
    st.holder.lastActiveAt = t;
    const key = 'n:' + npc.id;
    if (st.holder.knownDeeds.has(key)) return;
    const res = store.grantDeed(st.holder.id, key, SERVER_XP_RULES.npc, 0, t);
    if (res.granted) {
      st.holder.knownDeeds.add(key);
      stats.deeds++;
      syncHolder(st.holder, 'npc');
    } else if (!res.retired) {
      st.holder.knownDeeds.add(key);
    }
  }

  /** Synchronize teleport / large-jump displacement state immediately so same-tick tp+s+claim cannot bypass WALK_AFTER_TP_M. */
  function syncTeleportState(st) {
    const conn = st.conn;
    if (!conn?.ready) return true;
    const x = conn.pos.x, z = conn.pos.z;
    const tpPending = !!conn.mv?.tp;
    const tpAt = conn.mv?.lastTpAt ?? -Infinity;
    if (tpPending || tpAt !== st.lastTpAt) {
      st.lastTpAt = tpAt;
      st.sinceTp = 0;
      st.tpAnchor = tpPending ? null : { x, z };
      st.lastPos = { x, z };
      return tpPending;
    }
    if (st.lastPos && Math.hypot(x - st.lastPos.x, z - st.lastPos.z) > TELEPORT_JUMP_M) {
      st.sinceTp = 0;
      st.tpAnchor = { x, z };
      st.lastPos = { x, z };
    }
    return false;
  }

  function onYearQuest(st, msg, t) {
    if (!st.actBucket.take(t) || !st.holder) { stats.rejected++; return; }
    if (refuseStudy(st)) return;
    const qid = typeof msg.id === 'string' ? msg.id.slice(0, 40) : '';
    const q = Object.hasOwn(QUEST_REWARDS, qid) ? QUEST_REWARDS[qid] : null;
    if (!q) { stats.rejected++; send(st.conn, { t: 'year_err', code: 'unknown_quest' }); return; }
    const key = 'q:' + q.id;
    if (st.holder.knownDeeds.has(key) || store.hasDeed(st.holder.id, key)) {
      st.holder.knownDeeds.add(key);
      return; // idempotent
    }

    if (q.kind === 'collect') {
      const count = huntBagCount(st.conn, q.collectKind);
      if (count < q.count) {
        stats.rejected++;
        send(st.conn, { t: 'year_err', code: 'collect_incomplete', id: q.id, have: count, need: q.count });
        return;
      }
      st.holder.lastActiveAt = t;
      // Collecting quests NEVER grant academic credits — strictly XP only.
      const res = store.grantDeed(st.holder.id, key, q.xp, 0, t);
      if (res.granted) {
        st.holder.knownDeeds.add(key);
        stats.quests++;
        send(st.conn, { t: 'year_reward', kind: 'quest', id: q.id, title: q.title, xp: res.xp, credits: 0 });
        syncHolder(st.holder, 'quest');
      }
      return;
    }

    if (syncTeleportState(st) || !st.conn.ready || !isGrounded(st.conn) || isFlying(st.conn) || st.sinceTp < WALK_AFTER_TP_M) {
      stats.rejected++;
      send(st.conn, { t: 'year_err', code: 'must_walk_to_quest', id: q.id });
      return;
    }
    if (!campus.isAtPlace(q.place, q.r, st.conn.pos.x, st.conn.pos.z, PLACE_PAD_M)) {
      stats.rejected++;
      send(st.conn, { t: 'year_err', code: 'not_at_place', id: q.id, place: q.place });
      return;
    }
    st.holder.lastActiveAt = t;
    const credits = q.classLinked ? q.credits : 0;
    const res = store.grantDeed(st.holder.id, key, q.xp, credits, t);
    if (res.granted) {
      st.holder.knownDeeds.add(key);
      stats.quests++;
      send(st.conn, { t: 'year_reward', kind: 'quest', id: q.id, title: q.title, xp: res.xp, credits });
      const chk = store.checkCourseCompletions(st.holder.id, t);
      if (chk.completedCourses.length) notifyCompletedCourses(st.holder, chk.completedCourses);
      syncHolder(st.holder, 'quest');
    }
  }

  function onYearClassStart(st, msg, t) {
    if (!st.actBucket.take(t) || !st.holder) { stats.rejected++; return; }
    if (refuseStudy(st)) return;
    const deptId = validDepartmentId(msg.deptId);
    if (!deptId) { stats.rejected++; send(st.conn, { t: 'year_err', code: 'invalid_department' }); return; }
    const rt = st.holder;
    if (rt.activeClass) {
      stats.rejected++;
      send(st.conn, { t: 'year_err', code: 'class_in_progress', deptId: rt.activeClass.deptId, endsAt: rt.activeClass.endsAt });
      return;
    }
    if (syncTeleportState(st) || !st.conn.ready || !isGrounded(st.conn) || isFlying(st.conn) || st.sinceTp < WALK_AFTER_TP_M) {
      stats.rejected++;
      send(st.conn, { t: 'year_err', code: 'must_walk_to_building', deptId });
      return;
    }
    if (!campus.isAtDepartment(deptId, st.conn.pos.x, st.conn.pos.z, DEPT_PAD_M)) {
      stats.rejected++;
      send(st.conn, { t: 'year_err', code: 'not_at_building', deptId });
      return;
    }
    const check = store.canStartSession(rt.id, deptId, classCooldownMs, t);
    if (!check.ok) {
      stats.rejected++;
      send(st.conn, {
        t: 'year_err',
        code: check.code,
        deptId,
        courseId: check.courseId,
        questId: check.questId,
        retryMs: check.retryMs,
        dayKey: check.dayKey,
        maxDailySessions: check.maxDailySessions,
      });
      return;
    }
    const course = check.course;
    rt.lastActiveAt = t;
    if (classGame && msg.gameCapable !== false) {
      const sessionNum = (check.sessionsDone || 0) + 1;
      if (classGame.hasLesson(course.id, sessionNum)) {
        const dept = departmentById(deptId);
        const issued = dept ? classGame.issueChallenge({ connId: st.conn.id, dept, course, sessionNum, at: t }) : null;
        if (!issued) {
          stats.rejected++;
          send(st.conn, { t: 'year_err', code: 'internal' });
          return;
        }
        stats.classesStarted++;
        rt.activeClass = issued.activeClass;
        stats.classGamesStarted++;
        for (const c of rt.conns) {
          send(c, {
            t: 'year_class',
            state: 'started',
            mode: 'game',
            deptId,
            courseId: course.id,
            title: course.title,
            lessonTitle: issued.activeClass.lessonTitle,
            sessionNum,
            cid: issued.activeClass.cid,
            endsAt: issued.activeClass.expiresAt,
          });
        }
        send(st.conn, issued.payload);
        syncHolder(rt);
        return;
      }
    }
    stats.classesStarted++;
    if (classDurationMs === 0) {
      const done = store.recordCourseSession(rt.id, course.id, classCooldownMs, t);
      if (!done.ok) {
        stats.rejected++;
        send(st.conn, { t: 'year_err', code: done.code, deptId, courseId: done.courseId, questId: done.questId, retryMs: done.retryMs });
        return;
      }
      stats.classesCompleted++;
      for (const c of rt.conns) {
        send(c, {
          t: 'year_class',
          state: 'completed',
          deptId,
          courseId: done.courseId,
          title: done.title,
          xp: done.sessionXp,
          credits: 0,
          sessionsDone: done.sessionsDone,
          sessionsRequired: done.sessionsRequired,
          questDone: done.questDone,
        });
      }
      notifyCompletedCourses(rt, done.completedCourses);
      syncHolder(rt, 'class');
      return;
    }
    rt.activeClass = {
      deptId,
      courseId: course.id,
      title: course.title,
      startedAt: t,
      endsAt: t + classDurationMs,
      connId: st.conn.id,
    };
    for (const c of rt.conns) {
      send(c, {
        t: 'year_class',
        state: 'started',
        deptId,
        courseId: course.id,
        title: course.title,
        durationMs: classDurationMs,
        endsAt: rt.activeClass.endsAt,
      });
    }
    syncHolder(rt);
  }

  function onYearClassAnswer(st, msg, t) {
    if (!classGame || !st.actBucket.take(t) || !st.holder) { stats.rejected++; return; }
    const rt = st.holder;
    const ac = rt.activeClass;
    if (!ac || ac.mode !== 'game') {
      stats.rejected++;
      send(st.conn, { t: 'year_err', code: 'no_active_challenge' });
      return;
    }
    if (ac.connId !== st.conn.id) {
      stats.rejected++;
      send(st.conn, { t: 'year_err', code: 'wrong_tab' });
      return;
    }
    if (!canStudy(st.conn)) {
      stats.rejected++;
      cancelClassAsVisitor(rt);
      send(st.conn, { t: 'year_err', code: 'visitor' });
      return;
    }
    if (rt.state?.needsDeclaration) {
      stats.rejected++;
      rt.activeClass = null;
      for (const c of rt.conns) send(c, { t: 'year_class', state: 'cancelled', mode: 'game', deptId: ac.deptId, reason: 'must_declare_major' });
      send(st.conn, { t: 'year_err', code: 'must_declare_major', need: DECLARE_MIN_LEVEL, level: rt.state.level });
      syncHolder(rt, 'class_cancelled');
      return;
    }
    if (syncTeleportState(st) || !st.conn.ready || !isGrounded(st.conn) || isFlying(st.conn) || st.sinceTp < WALK_AFTER_TP_M
      || !campus.isAtDepartment(ac.deptId, st.conn.pos.x, st.conn.pos.z, CLASS_STAY_PAD_M)) {
      rt.activeClass = null;
      for (const c of rt.conns) send(c, { t: 'year_class', state: 'cancelled', mode: 'game', deptId: ac.deptId, reason: 'left_building' });
      syncHolder(rt, 'class_cancelled');
      return;
    }
    const res = classGame.gradeAnswer(ac, { cid: msg.cid, step: msg.step, answer: msg.answer, at: t });
    if (!res.ok) {
      if (res.code === 'challenge_expired') {
        rt.activeClass = null;
        for (const c of rt.conns) send(c, { t: 'year_class', state: 'cancelled', mode: 'game', deptId: ac.deptId, reason: 'timed_out' });
        syncHolder(rt, 'class_cancelled');
        return;
      }
      stats.rejected++;
      send(st.conn, { t: 'year_err', code: res.code, retryMs: res.retryMs, expectedStep: res.expectedStep });
      return;
    }
    rt.lastActiveAt = t;

    if (res.completed) {
      rt.activeClass = null;
      const done = store.recordCourseSession(rt.id, ac.courseId, classCooldownMs, t);
      if (done.ok) {
        stats.classesCompleted++;
        stats.classGamesPassed++;
        send(st.conn, {
          t: 'year_class_feedback',
          ...res,
          sessionGranted: true,
          xp: done.sessionXp,
          sessionsDone: done.sessionsDone,
          sessionsRequired: done.sessionsRequired,
          questDone: done.questDone,
          completedCourses: done.completedCourses,
        });
        for (const c of rt.conns) {
          send(c, {
            t: 'year_class',
            state: 'completed',
            mode: 'game',
            deptId: ac.deptId,
            courseId: done.courseId,
            title: done.title,
            lessonTitle: ac.lessonTitle,
            sessionNum: ac.sessionNum,
            xp: done.sessionXp,
            credits: 0,
            sessionsDone: done.sessionsDone,
            sessionsRequired: done.sessionsRequired,
            questDone: done.questDone,
          });
        }
        notifyCompletedCourses(rt, done.completedCourses);
        syncHolder(rt, 'class');
      } else {
        send(st.conn, { t: 'year_class_feedback', ...res, sessionGranted: false, code: done.code });
        for (const c of rt.conns) send(c, { t: 'year_class', state: 'cancelled', mode: 'game', deptId: ac.deptId, reason: done.code });
        syncHolder(rt);
      }
      return;
    }

    if (res.failed) {
      stats.classGamesFailed++;
      rt.activeClass = null;
      send(st.conn, { t: 'year_class_feedback', ...res, sessionGranted: false });
      for (const c of rt.conns) {
        send(c, { t: 'year_class', state: 'cancelled', mode: 'game', deptId: ac.deptId, courseId: ac.courseId, reason: 'attempt_failed' });
      }
      syncHolder(rt, 'class_failed');
      return;
    }

    send(st.conn, { t: 'year_class_feedback', ...res });
    if (res.correct) syncHolder(rt);
  }

  function onYearClassCancel(st, msg, t) {
    if (!classGame || !st.actBucket.take(t) || !st.holder) { stats.rejected++; return; }
    const rt = st.holder;
    const ac = rt.activeClass;
    if (!ac || ac.mode !== 'game' || ac.connId !== st.conn.id) return;
    if (msg.cid && msg.cid !== ac.cid) return;
    const deptId = ac.deptId;
    rt.activeClass = null;
    for (const c of rt.conns) send(c, { t: 'year_class', state: 'cancelled', mode: 'game', deptId, reason: 'player_left' });
    syncHolder(rt, 'class_cancelled');
  }

  function onYearDeclare(st, msg, t) {
    if (!st.actBucket.take(t) || !st.holder) { stats.rejected++; return; }
    const deptId = validDepartmentId(msg.deptId);
    if (!canStudy(st.conn)) { stats.rejected++; send(st.conn, { t: 'year_err', code: 'visitor' }); return; }
    if (!deptId) { stats.rejected++; send(st.conn, { t: 'year_err', code: 'invalid_department' }); return; }
    const rt = st.holder;
    const curState = store.stateOf(rt.id);
    if (!curState || curState.level < DECLARE_MIN_LEVEL) {
      stats.rejected++;
      send(st.conn, { t: 'year_err', code: 'level_required', need: DECLARE_MIN_LEVEL, level: curState?.level ?? 1 });
      return;
    }
    // Under ADVISOR_ENABLED=1 (ACADEMICS 2 PR 1), both first declaration and switching majors happen on foot beside
    // the Academic Advisor NPC at the Pennington Student Achievement Center. With the switch off, keep the legacy
    // blocking-modal behavior (first declaration from anywhere; switching majors at the target department building).
    if (advisorOn) {
      if (!st.conn.ready || st.conn.mv?.tp || !isGrounded(st.conn) || isFlying(st.conn)) {
        stats.rejected++;
        send(st.conn, { t: 'year_err', code: 'must_be_on_foot', deptId });
        return;
      }
      if (!isNearAdvisor(st.conn.pos.x, st.conn.pos.z)) {
        stats.rejected++;
        send(st.conn, { t: 'year_err', code: 'not_at_advisor', deptId });
        return;
      }
    } else if (curState.department) {
      if (!st.conn.ready || !isGrounded(st.conn) || isFlying(st.conn)) {
        stats.rejected++;
        send(st.conn, { t: 'year_err', code: 'must_be_on_foot', deptId });
        return;
      }
      if (!campus.isAtDepartment(deptId, st.conn.pos.x, st.conn.pos.z, DEPT_PAD_M)) {
        stats.rejected++;
        send(st.conn, { t: 'year_err', code: 'not_at_building', deptId });
        return;
      }
    }
    rt.lastActiveAt = t;
    const res = store.declareDepartment(rt.id, deptId, DECLARE_MIN_LEVEL, t);
    if (!res.ok) {
      stats.rejected++;
      send(st.conn, { t: 'year_err', code: res.code, need: res.need, level: res.level });
      return;
    }
    stats.declarations++;
    for (const c of rt.conns) {
      send(c, { t: 'year_declared', deptId: res.deptId, prev: res.prev, changed: res.changed });
    }
    syncHolder(rt, 'declare');
  }

  // Intercept year_* frames and block ALL client-forged {t:'lv'} frames (up to MAX_FRAME_BYTES) while YEAR_ENABLED=1.
  function handleRaw(conn, data, isBinary) {
    if (closed || isBinary || conn.closing || conn.closed || conn.phase !== 'live') return false;
    const len = data.length ?? data.byteLength ?? 0;
    if (len > MAX_FRAME_BYTES) return false;
    const str = data.toString('utf8');
    if (!YEAR_RE.test(str)) return false;
    let msg = null;
    try { msg = JSON.parse(str); } catch { msg = null; }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.t !== 'string') return false;
    const isLv = msg.t === 'lv';
    const isYear = msg.t.startsWith('year_');
    if (!isLv && !isYear) return false;

    const t = now();
    const okRate = conn.buckets['*'].take(t);
    conn.lastMsgAt = t;
    conn.bytesIn += len;
    hub.stats.msgsIn++;
    hub.stats.bytesIn += len;

    if (isLv) {
      // Server-authoritative levels: never trust client-sent level-ups (any size up to MAX_FRAME_BYTES), always metered.
      stats.blockedClientLv++;
      if (!okRate) stats.rejected++;
      return true;
    }
    if (!okRate) {
      stats.rejected++;
      return true;
    }
    const maxLen = classGame && msg.t === 'year_class_answer' ? MAX_FRAME_ANSWER : MAX_FRAME;
    if (len > maxLen) {
      stats.rejected++;
      send(conn, { t: 'year_err', code: 'too_large' });
      return true;
    }

    const st = states.get(conn.id);
    if (!st) return true;
    try {
      checkAccountTransition(st, t);
      switch (msg.t) {
        case 'year_hello': onYearHello(st, msg, t); break;
        case 'year_talk': onYearTalk(st, msg, t); break;
        case 'year_quest': onYearQuest(st, msg, t); break;
        case 'year_class_start': onYearClassStart(st, msg, t); break;
        case 'year_class_answer': onYearClassAnswer(st, msg, t); break;
        case 'year_class_cancel': onYearClassCancel(st, msg, t); break;
        case 'year_declare': onYearDeclare(st, msg, t); break;
        default: stats.rejected++;
      }
    } catch (err) {
      hub.log?.('year_err', { id: conn.id, msg: msg.t, err: String(err?.message || err) });
      send(conn, { t: 'year_err', code: 'internal' });
    }
    return true;
  }

  function cleanupConn(conn) {
    const st = states.get(conn.id);
    if (!st || st.conn !== conn) return;
    detachConn(st);
    states.delete(conn.id);
  }

  function onJoin(conn) {
    if (closed || states.has(conn.id)) return;
    bindAuth();
    const t = now();
    const st = {
      conn,
      holder: null,
      boundPid: conn.account?.pid || null,
      helloBucket: new Bucket(1, 4, t),
      actBucket: new Bucket(2, 8, t),
      lastPos: null,
      tpAnchor: null,
      lastTpAt: conn.mv?.lastTpAt ?? -Infinity,
      sinceTp: 0,
      lastScanAt: 0,
      sentAcad: new Map(), // entityId -> version string
    };
    states.set(conn.id, st);

    // Prevent client-forged hello.level from appearing before year_hello resolves: reset to 1 until holder loads.
    conn.level = 1;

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

    const cfgMsg = {
      t: 'year_cfg',
      on: true,
      declareMinLevel: DECLARE_MIN_LEVEL,
      classDurationMs,
      classCooldownMs,
    };
    if (advisorOn) {
      cfgMsg.advisor = true;
      cfgMsg.advisorPos = { x: advisorX, z: advisorZ };
    }
    if (noDailyCapOn) {
      cfgMsg.noDailyCap = true;
    }
    if (classGame) {
      cfgMsg.classGames = true;
      cfgMsg.lessonCourses = classGame.lessonCourseIds();
    }
    send(conn, cfgMsg);

    // If already signed in via hello.auth, attach account immediately.
    if (conn.account?.pid) {
      ensureHolder(st, null, t);
    }
  }

  function stepMovementAndDiscovery(st, t) {
    const conn = st.conn;
    const rt = st.holder;
    if (!rt || !conn.ready) return;
    const study = canStudy(conn); // visitors walk and fly freely but earn no XP, metres, minutes or discoveries

    const x = conn.pos.x, z = conn.pos.z;
    const flying = isFlying(conn);
    const grounded = isGrounded(conn);
    if (syncTeleportState(st)) return;
    if (!st.tpAnchor) {
      st.tpAnchor = { x, z };
      st.lastPos = { x, z };
      st.sinceTp = 0;
      return;
    }

    if (st.lastPos) {
      const d = Math.hypot(x - st.lastPos.x, z - st.lastPos.z);
      if (d > TELEPORT_JUMP_M) {
        st.sinceTp = 0;
        st.tpAnchor = { x, z };
      } else if (d > 0.05) {
        rt.lastActiveAt = t;
        if (!flying && grounded) {
          st.sinceTp = Math.max(st.sinceTp, Math.hypot(x - st.tpAnchor.x, z - st.tpAnchor.z));
        }
        if (!study) { st.lastPos = { x, z }; return; }
        // Single walking lease per holder (no 2-tab double count), transferring if current lease tab has been idle >= 3 s.
        if (!rt.lease || unusable(rt.lease) || (rt.lease !== conn && t - rt.leaseActiveAt >= LEASE_IDLE_MS)) {
          rt.lease = conn;
        }
        if (rt.lease === conn) {
          rt.leaseActiveAt = t;
          let xpGain = 0;
          if (flying) {
            rt.carryMount += d / SERVER_XP_RULES.mountedMetres;
            if (rt.carryMount >= 1) { const n = Math.floor(rt.carryMount); rt.carryMount -= n; xpGain += n; }
          } else {
            rt.carryFoot += d / SERVER_XP_RULES.footMetres;
            if (rt.carryFoot >= 1) { const n = Math.floor(rt.carryFoot); rt.carryFoot -= n; xpGain += n; }
          }
          rt.pendingMetres += d;
          if (xpGain > 0 || rt.pendingMetres >= 25) {
            const m = rt.pendingMetres;
            rt.pendingMetres = 0;
            store.addFlow(rt.id, { xp: xpGain, metres: m, minutes: 0, at: t });
            if (xpGain > 0) syncHolder(rt, 'distance');
          }
        }
      }
    }
    st.lastPos = { x, z };
    if (!study) return;

    // Per-holder active minute XP (at most +2 XP per 60 s across ALL open tabs, only while active within 90 s).
    if (t - rt.lastMinuteAt >= MINUTE_MS) {
      rt.lastMinuteAt = t;
      if (t - rt.lastActiveAt <= ACTIVE_WINDOW_MS) {
        store.addFlow(rt.id, { xp: SERVER_XP_RULES.perMinute, metres: 0, minutes: 1, at: t });
        syncHolder(rt, 'time');
      }
    }

    // Server-side building & landmark discovery (grounded, on foot, >= 8 m net walk since teleport; zero DB writes for known deeds).
    if (!flying && grounded && st.sinceTp >= WALK_AFTER_TP_M && t - st.lastScanAt >= 500) {
      st.lastScanAt = t;
      let any = false;
      for (const b of campus.buildings) {
        const key = 'b:' + b.id;
        if (rt.knownDeeds.has(key)) continue;
        if (Math.hypot(x - b.x, z - b.z) < b.r) {
          const r = store.grantDeed(rt.id, key, SERVER_XP_RULES.building, 0, t);
          if (!r.retired) rt.knownDeeds.add(key);
          if (r.granted) { stats.deeds++; any = true; }
        }
      }
      for (const lm of campus.landmarks) {
        const key = 'l:' + lm.id;
        if (rt.knownDeeds.has(key)) continue;
        if (Math.hypot(x - lm.x, z - lm.z) < lm.r) {
          const r = store.grantDeed(rt.id, key, SERVER_XP_RULES.landmark, 0, t);
          if (!r.retired) rt.knownDeeds.add(key);
          if (r.granted) { stats.deeds++; any = true; }
        }
      }
      if (any) syncHolder(rt, 'discover');
    }
  }

  function cancelClassAsVisitor(rt, { sync = true } = {}) {
    const ac = rt?.activeClass;
    if (!ac) return false;
    rt.activeClass = null;
    for (const c of rt.conns) send(c, { t: 'year_class', state: 'cancelled', mode: ac.mode || undefined, deptId: ac.deptId, reason: 'visitor' });
    if (sync) syncHolder(rt);
    return true;
  }

  /** hub.auth.onChange: a live connection became a student or a visitor (sign-in, sign-out, account deletion). */
  function onStudentChange(conn) {
    if (closed || !conn) return;
    const st = states.get(conn.id);
    if (!st || st.conn !== conn) return;
    try {
      const rt = st.holder;
      if (!rt) return;
      const study = canStudy(conn);
      // A sign-in, sign-out or account deletion changes conn.account too: that transition is the existing paths' job
      // (next frame / tick, hub.year.forget) and they send the fresh holder's state. Never push the old holder's state
      // to a socket that just left its account.
      const sameAccount = (conn.account?.pid || null) === st.boundPid;
      if (rt.activeClass && rt.activeClass.connId === conn.id && !study) {
        cancelClassAsVisitor(rt, { sync: sameAccount });
      } else if (sameAccount && st.lastStudy !== study) {
        syncHolder(rt); // the Declare window and canStudy follow the new status at once
      }
    } catch (err) {
      hub.log?.('year_err', { id: conn.id, msg: 'student_change', err: String(err?.message || err) });
    }
  }

  // hub.auth may be attached after this module (or replaced); bind its onChange lazily and re-bind when it changes.
  let authBound = null;
  let offAuth = null;
  function bindAuth() {
    const auth = hub.auth || null;
    if (auth === authBound) return;
    try { offAuth?.(); } catch {}
    offAuth = null;
    authBound = auth;
    if (auth && typeof auth.onChange === 'function') {
      const off = auth.onChange((conn) => onStudentChange(conn));
      offAuth = typeof off === 'function' ? off : null;
    }
  }

  function stepClasses(t) {
    for (const rt of holders.values()) {
      const ac = rt.activeClass;
      if (!ac) continue;
      const st = states.get(ac.connId);
      const conn = st?.conn;
      if (conn && !unusable(conn) && !canStudy(conn)) {
        cancelClassAsVisitor(rt);
        continue;
      }
      if (!conn || unusable(conn) || !conn.ready || syncTeleportState(st) || isFlying(conn)
        || !campus.isAtDepartment(ac.deptId, conn.pos.x, conn.pos.z, CLASS_STAY_PAD_M)) {
        rt.activeClass = null;
        for (const c of rt.conns) send(c, { t: 'year_class', state: 'cancelled', mode: ac.mode || undefined, deptId: ac.deptId, reason: 'left_building' });
        syncHolder(rt);
        continue;
      }
      if (ac.mode === 'game') {
        if (t >= ac.expiresAt) {
          rt.activeClass = null;
          for (const c of rt.conns) send(c, { t: 'year_class', state: 'cancelled', mode: 'game', deptId: ac.deptId, reason: 'timed_out' });
          syncHolder(rt);
        }
        continue;
      }
      if (t >= ac.endsAt) {
        rt.activeClass = null;
        const done = store.recordCourseSession(rt.id, ac.courseId, classCooldownMs, t);
        if (done.ok) {
          stats.classesCompleted++;
          for (const c of rt.conns) {
            send(c, {
              t: 'year_class',
              state: 'completed',
              deptId: ac.deptId,
              courseId: done.courseId,
              title: done.title,
              xp: done.sessionXp,
              credits: 0,
              sessionsDone: done.sessionsDone,
              sessionsRequired: done.sessionsRequired,
              questDone: done.questDone,
            });
          }
          notifyCompletedCourses(rt, done.completedCourses);
          syncHolder(rt, 'class');
        } else {
          for (const c of rt.conns) send(c, { t: 'year_class', state: 'cancelled', deptId: ac.deptId, reason: done.code });
          syncHolder(rt);
        }
      }
    }
  }

  function syncNearbyAcademics(st) {
    const conn = st.conn;
    if (unusable(conn) || !conn.known) return;
    // Drop departed/out-of-interest entries
    for (const id of st.sentAcad.keys()) {
      if (!conn.known.has(id)) st.sentAcad.delete(id);
    }
    const batch = [];
    for (const id of conn.known) {
      const ent = hub.entity(id);
      if (!ent) continue;
      const a = acadOfEntity(ent);
      if (!a) continue;
      if (st.sentAcad.get(id) === a.ver) continue;
      st.sentAcad.set(id, a.ver);
      batch.push({ id: a.id, dept: a.dept, standing: a.standing, level: a.level, sim: a.sim });
    }
    if (batch.length) {
      send(conn, { t: 'year_acad', list: batch });
    }
  }

  function onTick(t) {
    if (closed) return;
    bindAuth();
    for (const [id, st] of [...states]) {
      const c = st.conn;
      if (!c || c.closing || c.closed || hub.conns.get(id) !== c) {
        cleanupConn(c || { id });
        continue;
      }
      checkAccountTransition(st, t);
      stepMovementAndDiscovery(st, t);
    }
    stepClasses(t);
    // Sync connected holders cleanly across Reno midnight rollover so daily session caps reset without reload (throttled to 1 Hz)
    if (t - lastDayCheckAt >= 1000 || t < lastDayCheckAt) {
      lastDayCheckAt = t;
      const dayNow = renoDayKey(t);
      if (dayNow !== lastDayKey) {
        lastDayKey = dayNow;
        for (const rt of holders.values()) syncHolder(rt, 'day_rollover');
      }
    }
    for (const st of states.values()) {
      syncNearbyAcademics(st);
    }
  }

  // Prune stale guest rows (>GUEST_TTL_MS = 60 days) at startup and hourly on an unref'd timer so year.sqlite stays bounded.
  try { store.pruneGuests(now() - GUEST_TTL_MS); } catch {}
  const pruneTimer = setInterval(() => {
    if (closed) return;
    try { store.pruneGuests(now() - GUEST_TTL_MS); } catch {}
  }, PRUNE_EVERY_MS);
  pruneTimer.unref?.();

  bindAuth();
  const unJoin = hub.onJoin(onJoin);
  const unLeave = hub.onLeave?.(cleanupConn) || (() => {});
  const unTick = hub.onTick(onTick);
  for (const c of hub.conns.values()) onJoin(c);
  const loadedLog = {
    on: true,
    departments: DEPARTMENTS.length,
    buildings: campus.buildingCount,
    landmarks: campus.landmarkCount,
  };
  if (advisorOn) {
    loadedLog.advisor = true;
  }
  if (noDailyCapOn) {
    loadedLog.noDailyCap = true;
  }
  if (classGamesOn) {
    loadedLog.classGames = true;
    loadedLog.lessonCourses = classGame ? classGame.lessonCourseIds().length : 0;
  }
  hub.log('year_loaded', loadedLog);

  const api = {
    stats,
    store,
    campus,
    advisorOn,
    advisorPos: advisorOn ? { x: advisorX, z: advisorZ } : null,
    noDailyCapOn,
    classCooldownMs,
    classGamesOn,
    classGame,
    botAcademic,
    holderOf(connId) { return states.get(connId)?.holder?.state || null; },
    /** Account deletion hook for server/chat dropDeleted(). */
    forget(pid) {
      const ok = store.forgetAccount(pid);
      const t = now();
      for (const st of states.values()) {
        if (st.boundPid === pid) {
          detachConn(st);
          st.boundPid = null;
          resetConnLevel(st.conn);
          if (!unusable(st.conn)) {
            createFreshGuest(st, t, { bypassRate: true, reason: 'account_deleted' });
          }
        }
      }
      return ok;
    },
    close() {
      if (closed) return;
      closed = true;
      clearInterval(pruneTimer);
      try { offAuth?.(); } catch {}
      offAuth = null;
      authBound = null;
      for (const rt of holders.values()) flushPendingMetres(rt);
      unJoin();
      unLeave();
      unTick();
      states.clear();
      holders.clear();
      ipCreates.clear();
      botAcadCache.clear();
      if (ownStore) store.close();
    },
  };

  hub.year = api;
  return api;
}
