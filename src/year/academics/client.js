// Client controller for server-authoritative academic progress, credits, class standing & department declaration.
// Pure JS (no DOM, no THREE) so node --test can drive it with fake net & storage.
import {
  DECLARE_MIN_LEVEL, DEPARTMENTS, MAX_DAILY_SESSIONS, activeCourseForDepartment,
  departmentById, evaluateDegreePlan, formatCharacterSlotData, levelOfXp, renoDayKey,
  standingById, standingForCredits, validCourseId, validDepartmentId,
} from '../../../shared/academics.js';
import { parseFirstClassCfg } from '../../../shared/first-class.js';

export const YEAR_TOKEN_PREFIX = 'unr-sim.year@';
const TOKEN_RE = /^[A-Za-z0-9_-]{22,64}$/;

export function originOfUrl(url) {
  if (typeof url !== 'string' || !url) return null;
  try {
    const o = new URL(url).origin;
    return o && o !== 'null' ? o : null;
  } catch {
    return null;
  }
}

export function createTokenStore(origin, storage) {
  const getStorage = () => {
    if (storage !== undefined) return storage;
    try { return globalThis.localStorage ?? null; } catch { return null; }
  };
  const key = origin ? YEAR_TOKEN_PREFIX + origin : null;
  return {
    key,
    get() {
      if (!key) return null;
      try {
        const raw = getStorage()?.getItem(key);
        if (!raw) return null;
        const v = JSON.parse(raw);
        return v && v.o === origin && typeof v.t === 'string' && TOKEN_RE.test(v.t) ? v.t : null;
      } catch {
        return null;
      }
    },
    set(token) {
      if (!key || typeof token !== 'string' || !TOKEN_RE.test(token)) return false;
      try {
        getStorage()?.setItem(key, JSON.stringify({ o: origin, t: token }));
        return true;
      } catch {
        return false;
      }
    },
    del() {
      if (!key) return;
      try { getStorage()?.removeItem(key); } catch {}
    },
  };
}

export function createAcademicClient({
  net, storage, onStorageEvent, useLocks = true, advisorBuildOn, noDailyCapBuildOn, credits120BuildOn,
} = {}) {
  const origin = originOfUrl(net?.url);
  const tokenStore = createTokenStore(origin, storage);
  const handlers = new Map();
  const peerAcad = new Map(); // entityId -> { id, dept, standing, level, sim }
  const hasAdvisorBuild = advisorBuildOn != null ? !!advisorBuildOn : (import.meta.env?.VITE_ADVISOR === '1');
  const hasNoDailyCapBuild = noDailyCapBuildOn != null ? !!noDailyCapBuildOn : (import.meta.env?.VITE_NO_DAILY_CAP === '1');
  const hasCredits120Build = credits120BuildOn != null ? !!credits120BuildOn : (import.meta.env?.VITE_CREDITS_120 === '1');

  let serverOn = false;
  let initialized = false;
  let boundToken = null;
  let lockRelease = null;
  let cfg = {
    declareMinLevel: DECLARE_MIN_LEVEL,
    classDurationMs: 6000,
    classCooldownMs: 60_000,
    advisor: false,
    advisorPos: null,
    noDailyCap: false,
    credits120: false,
    classGames: false,
    lessonCourses: [],
    firstClass: null,
  };
  let state = {
    online: false,
    serverAuthoritative: false,
    holderKind: null,
    level: 1,
    xp: 0,
    xpToNext: 60,
    totalXp: 0,
    credits: 0,
    standing: 'freshman',
    department: null,
    needsDeclaration: false,
    canStudy: true,
    discovered: { buildings: 0, landmarks: 0, npcs: 0 },
    totals: { buildings: 0, landmarks: 0, npcs: 10 },
    questsDone: [],
    coursesCompleted: [],
    courseSessions: {},
    todayKey: renoDayKey(),
    todaySessions: 0,
    maxDailySessions: MAX_DAILY_SESSIONS,
    noDailyCap: false,
    credits120: false,
    localCooldownEndsAt: 0,
    classesCount: 0,
    metres: 0,
    minutes: 0,
    activeClass: null,
  };

  function on(ev, cb) {
    if (!handlers.has(ev)) handlers.set(ev, new Set());
    handlers.get(ev).add(cb);
    return () => handlers.get(ev)?.delete(cb);
  }
  function emit(ev, detail) {
    for (const cb of [...(handlers.get(ev) || [])]) {
      try { cb(detail); } catch (e) { console.error('[year] listener', ev, e); }
    }
  }

  function send(obj) {
    if (!serverOn || !net || net.state !== 'online') return false;
    if (typeof net.sendExt === 'function') return !!net.sendExt(obj);
    return false;
  }

  function applySelfAcademic() {
    if (!net) return;
    net.selfAcademic = {
      dept: state.department,
      standing: state.standing,
      level: state.level,
      sim: false,
    };
  }

  function applyPeerToNet(entry) {
    if (!entry || !Number.isInteger(entry.id)) return;
    const clean = {
      id: entry.id,
      dept: validDepartmentId(entry.dept),
      standing: standingById(entry.standing).id,
      level: Number.isInteger(entry.level) && entry.level > 0 ? entry.level : 1,
      sim: entry.sim === true,
    };
    peerAcad.set(clean.id, clean);
    const p = net?.players?.get?.(clean.id);
    if (p) {
      p.academic = clean;
      if (clean.level > 0) p.level = clean.level;
    }
  }

  function releaseInitLock() {
    const fn = lockRelease;
    lockRelease = null;
    if (fn) { try { fn(); } catch {} }
  }

  function sendHello(explicitToken = undefined) {
    const token = explicitToken !== undefined ? explicitToken : tokenStore.get();
    if (token) {
      boundToken = token;
      send({ t: 'year_hello', token });
    } else {
      send({ t: 'year_hello' });
    }
  }

  // Serialize first-ever guest token creation across simultaneous cold-start tabs using Web Locks when available.
  function sendHelloCoordinated() {
    const existing = tokenStore.get();
    if (!useLocks || existing || !tokenStore.key || typeof globalThis.navigator?.locks?.request !== 'function') {
      sendHello(existing);
      return;
    }
    globalThis.navigator.locks.request(`unr-sim.year.init@${origin}`, () => new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (lockRelease === finish) lockRelease = null;
        resolve();
      };
      const timer = setTimeout(finish, 2000);
      lockRelease = finish;
      if (!serverOn) { finish(); return; }
      const tokNow = tokenStore.get();
      sendHello(tokNow);
      if (tokNow) finish();
    })).catch(() => {
      if (serverOn) sendHello();
    });
  }

  function onMessage(m) {
    if (!m || typeof m.t !== 'string' || !m.t.startsWith('year_')) return;
    switch (m.t) {
      case 'year_cfg': {
        serverOn = m.on === true;
        if (Number.isInteger(m.declareMinLevel) && m.declareMinLevel >= 1) cfg.declareMinLevel = m.declareMinLevel;
        if (Number.isFinite(m.classDurationMs) && m.classDurationMs >= 0) cfg.classDurationMs = m.classDurationMs;
        if (Number.isFinite(m.classCooldownMs) && m.classCooldownMs >= 0) cfg.classCooldownMs = m.classCooldownMs;
        cfg.advisor = m.advisor === true;
        cfg.advisorPos = (m.advisorPos && Number.isFinite(Number(m.advisorPos.x)) && Number.isFinite(Number(m.advisorPos.z)))
          ? { x: Number(m.advisorPos.x), z: Number(m.advisorPos.z) }
          : null;
        cfg.noDailyCap = m.noDailyCap === true;
        cfg.credits120 = m.credits120 === true;
        cfg.classGames = m.classGames === true;
        // FIRST_CLASS: present only while the server switch is on; a later year_cfg without it turns it off again
        cfg.firstClass = parseFirstClassCfg(m.firstClass);
        const activeCredits120 = !!(hasCredits120Build && cfg.credits120);
        cfg.lessonCourses = Array.isArray(m.lessonCourses)
          ? m.lessonCourses.filter((id) => !!validCourseId(id, { credits120: activeCredits120 }))
          : [];
        const activeNoCap = !!(hasNoDailyCapBuild && cfg.noDailyCap);
        state = {
          ...state,
          noDailyCap: activeNoCap,
          credits120: activeCredits120,
          maxDailySessions: activeNoCap ? null : (state.maxDailySessions || MAX_DAILY_SESSIONS),
        };
        if (serverOn) sendHelloCoordinated();
        emit('cfg', { ...cfg, lessonCourses: [...cfg.lessonCourses], on: serverOn });
        return;
      }
      case 'year_state': {
        const prev = state;
        const wasInit = initialized;
        if (typeof m.token === 'string' && TOKEN_RE.test(m.token)) {
          const stored = tokenStore.get();
          // Two-tab cold-start race guard: if another tab already persisted a different guest token while our
          // tokenless hello was in flight (whether storage fired before or after this message), NEVER overwrite
          // localStorage — adopt the stored token if not already requested, and discard the stale tokenless reply.
          if (stored && stored !== m.token && !m.reason) {
            releaseInitLock();
            if (boundToken !== stored) {
              boundToken = stored;
              sendHello(stored);
            }
            return;
          }
          tokenStore.set(m.token);
          boundToken = m.token;
        }
        releaseInitLock();
        const totalXp = Math.max(0, Math.floor(Number(m.totalXp) || 0));
        const lv = levelOfXp(totalXp);
        const credits = Math.max(0, Math.floor(Number(m.credits) || 0));
        const standing = standingForCredits(credits).id;
        const department = validDepartmentId(m.department);
        const discovered = m.discovered && typeof m.discovered === 'object'
          ? {
              buildings: Math.max(0, Number(m.discovered.buildings) | 0),
              landmarks: Math.max(0, Number(m.discovered.landmarks) | 0),
              npcs: Math.max(0, Number(m.discovered.npcs) | 0),
            }
          : prev.discovered;
        const totals = m.totals && typeof m.totals === 'object'
          ? {
              buildings: Math.max(0, Number(m.totals.buildings) | 0),
              landmarks: Math.max(0, Number(m.totals.landmarks) | 0),
              npcs: Math.max(0, Number(m.totals.npcs) | 0),
            }
          : prev.totals;

        const nowClient = Date.now();
        const credits120 = !!(hasCredits120Build && (cfg.credits120 || m.credits120 === true));
        const catalogOpts = { credits120 };
        let activeClass = null;
        if (m.activeClass && typeof m.activeClass === 'object' && validDepartmentId(m.activeClass.deptId)) {
          const durationMs = Math.max(1000, Number(m.activeClass.durationMs) || cfg.classDurationMs || 6000);
          const remainingMs = Number.isFinite(Number(m.activeClass.remainingMs))
            ? Math.max(0, Number(m.activeClass.remainingMs))
            : Math.max(0, (Number(m.activeClass.endsAt) || nowClient) - nowClient);
          activeClass = {
            mode: m.activeClass.mode === 'game' ? 'game' : 'timer',
            cid: typeof m.activeClass.cid === 'string' ? m.activeClass.cid.slice(0, 32) : null,
            deptId: m.activeClass.deptId,
            courseId: validCourseId(m.activeClass.courseId, catalogOpts),
            title: typeof m.activeClass.title === 'string' ? m.activeClass.title.slice(0, 80) : null,
            lessonTitle: typeof m.activeClass.lessonTitle === 'string' ? m.activeClass.lessonTitle.slice(0, 100) : null,
            sessionNum: Number.isInteger(m.activeClass.sessionNum) ? m.activeClass.sessionNum : null,
            stepIndex: Number.isInteger(m.activeClass.stepIndex) ? m.activeClass.stepIndex : 0,
            totalSteps: Number.isInteger(m.activeClass.totalSteps) ? m.activeClass.totalSteps : 0,
            startedAt: Number(m.activeClass.startedAt) || nowClient,
            endsAt: Number(m.activeClass.endsAt) || (nowClient + remainingMs),
            localEndsAt: nowClient + remainingMs,
            durationMs,
          };
        }

        const coursesCompleted = Array.isArray(m.coursesCompleted)
          ? m.coursesCompleted.filter((x) => !!validCourseId(x, catalogOpts))
          : prev.coursesCompleted;
        let courseSessions = prev.courseSessions;
        if (m.courseSessions && typeof m.courseSessions === 'object' && !Array.isArray(m.courseSessions)) {
          courseSessions = {};
          for (const [cid, val] of Object.entries(m.courseSessions)) {
            if (!validCourseId(cid, catalogOpts) || !val || typeof val !== 'object') continue;
            courseSessions[cid] = {
              count: Math.max(0, Number(val.count) | 0),
              lastDay: typeof val.lastDay === 'string' ? val.lastDay.slice(0, 10) : null,
            };
          }
        }
        const todayKey = typeof m.todayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(m.todayKey)
          ? m.todayKey
          : (prev.todayKey || renoDayKey());
        const todaySessions = Number.isFinite(Number(m.todaySessions))
          ? Math.max(0, Number(m.todaySessions) | 0)
          : prev.todaySessions;
        const noDailyCap = !!(hasNoDailyCapBuild && (cfg.noDailyCap || m.noDailyCap === true));
        const maxDailySessions = noDailyCap
          ? null
          : (Number.isInteger(m.maxDailySessions) && m.maxDailySessions > 0
            ? m.maxDailySessions
            : (prev.maxDailySessions || MAX_DAILY_SESSIONS));
        const cooldownLeftMs = noDailyCap && Number.isFinite(Number(m.cooldownLeftMs))
          ? Math.max(0, Number(m.cooldownLeftMs))
          : 0;
        const localCooldownEndsAt = cooldownLeftMs > 0 ? nowClient + cooldownLeftMs : 0;

        const holderKind = m.holderKind === 'account' || m.holderKind === 'guest' ? m.holderKind : prev.holderKind;
        // Mandatory Lv-5 Declare window: the server decides (students only under STUDENT_GATE); older servers omit it.
        const needsDeclaration = typeof m.needsDeclaration === 'boolean'
          ? m.needsDeclaration
          : (lv.level >= DECLARE_MIN_LEVEL && !department);
        const canStudy = typeof m.canStudy === 'boolean' ? m.canStudy : true;
        state = {
          online: true,
          serverAuthoritative: true,
          holderKind,
          level: lv.level,
          xp: lv.xp,
          xpToNext: lv.xpToNext,
          totalXp,
          credits,
          standing,
          department,
          needsDeclaration,
          canStudy,
          discovered,
          totals,
          questsDone: Array.isArray(m.questsDone) ? m.questsDone.filter((x) => typeof x === 'string') : prev.questsDone,
          coursesCompleted,
          courseSessions,
          todayKey,
          todaySessions,
          maxDailySessions,
          noDailyCap,
          credits120,
          localCooldownEndsAt,
          classesCount: Math.max(0, Number(m.classesCount) | 0),
          metres: Math.max(0, Number(m.metres) | 0),
          minutes: Math.max(0, Number(m.minutes) | 0),
          activeClass,
        };
        initialized = true;
        applySelfAcademic();
        emit('change', { state, prev, reason: m.reason || null });
        if (wasInit && state.level > prev.level) {
          emit('levelup', { level: state.level, prevLevel: prev.level, reason: m.reason || null });
        }
        if (wasInit && standingById(state.standing).minCredits > standingById(prev.standing).minCredits) {
          emit('standingup', { standing: standingById(state.standing), prevStanding: standingById(prev.standing), credits: state.credits });
        }
        return;
      }
      case 'year_acad': {
        if (Array.isArray(m.list)) {
          for (const entry of m.list) applyPeerToNet(entry);
          emit('peers', m.list);
        }
        return;
      }
      case 'year_class': {
        const nextCdEnds = m.state === 'completed' && hasNoDailyCapBuild && cfg.noDailyCap && cfg.classCooldownMs > 0
          ? Math.max(state.localCooldownEndsAt || 0, Date.now() + cfg.classCooldownMs)
          : state.localCooldownEndsAt;
        if ((m.state === 'cancelled' || m.state === 'completed') && (state.activeClass || nextCdEnds !== state.localCooldownEndsAt)) {
          const prev = state;
          state = { ...state, activeClass: null, localCooldownEndsAt: nextCdEnds };
          emit('change', { state, prev, reason: m.state === 'completed' ? 'class' : 'class_cancelled' });
        }
        emit('class', m);
        return;
      }
      case 'year_class_challenge': {
        emit('challenge', m);
        return;
      }
      case 'year_class_feedback': {
        emit('feedback', m);
        return;
      }
      case 'year_course': {
        emit('course', m);
        return;
      }
      case 'year_declared': {
        emit('declared', {
          deptId: validDepartmentId(m.deptId),
          prev: validDepartmentId(m.prev),
          changed: m.changed === true,
        });
        return;
      }
      case 'year_reward': {
        emit('reward', m);
        return;
      }
      case 'year_err': {
        emit('error', m);
        return;
      }
    }
  }

  const offs = [];
  if (net?.on) {
    offs.push(net.on('message', onMessage));
    offs.push(net.on('join', (p) => {
      if (!p) return;
      const cached = peerAcad.get(p.id);
      if (cached) {
        p.academic = cached;
        if (cached.level > 0) p.level = cached.level;
      }
    }));
    offs.push(net.on('leave', (p) => {
      if (p) peerAcad.delete(p.id);
    }));
    offs.push(net.on('state', (s) => {
      if (s !== 'online') {
        releaseInitLock();
        serverOn = false;
        peerAcad.clear();
        state = { ...state, online: false, holderKind: null, activeClass: null, localCooldownEndsAt: 0 };
        applySelfAcademic();
        emit('change', { state, prev: state, reason: 'offline' });
      }
    }));
  }

  // If another tab writes a guest token on this origin, converge unsigned-in cold tabs onto that single guest holder.
  // Signed-in account tabs NEVER adopt guest tokens from localStorage (prevents merge/reset ping-pong with sibling guest tabs).
  function handleStorage(e) {
    if (!tokenStore.key || (e && e.key != null && e.key !== tokenStore.key)) return;
    if (!serverOn || state.holderKind === 'account' || net?.auth?.signedIn) return;
    const tok = tokenStore.get();
    if (!tok || tok === boundToken) return;
    const isFresh = !state.serverAuthoritative || (state.totalXp === 0 && state.credits === 0 && !state.department);
    if (isFresh) sendHello(tok);
  }
  if (typeof onStorageEvent === 'function') {
    offs.push(onStorageEvent(handleStorage));
  } else if (typeof addEventListener === 'function') {
    addEventListener('storage', handleStorage);
    offs.push(() => removeEventListener('storage', handleStorage));
  }

  applySelfAcademic();

  return {
    get serverOn() { return serverOn; },
    get isServerAuthoritative() { return serverOn && state.serverAuthoritative; },
    get advisorActive() { return !!(hasAdvisorBuild && cfg.advisor); },
    get noDailyCapActive() { return !!(hasNoDailyCapBuild && cfg.noDailyCap); },
    get credits120Active() { return !!(hasCredits120Build && cfg.credits120); },
    /** FIRST_CLASS: the parsed year_cfg.firstClass ({ courseId, deptId, books }), or null while the switch is off. */
    get firstClass() { return cfg.firstClass ? { ...cfg.firstClass } : null; },
    get config() { return { ...cfg, advisorPos: cfg.advisorPos ? { ...cfg.advisorPos } : null, lessonCourses: [...cfg.lessonCourses], firstClass: cfg.firstClass ? { ...cfg.firstClass } : null }; },
    hasCourseGame(courseId) {
      return cfg.classGames === true && typeof courseId === 'string' && cfg.lessonCourses.includes(courseId);
    },
    getState() {
      const courseSessions = {};
      for (const [k, v] of Object.entries(state.courseSessions || {})) courseSessions[k] = { ...v };
      return {
        ...state,
        discovered: { ...state.discovered },
        totals: { ...state.totals },
        questsDone: [...state.questsDone],
        coursesCompleted: [...state.coursesCompleted],
        courseSessions,
      };
    },
    getSlotData() { return formatCharacterSlotData(state); },
    getDegreePlan(deptId = state.department) {
      return state.credits120 && deptId ? evaluateDegreePlan(deptId, state) : null;
    },
    getActiveCourse(deptId, opts) { return activeCourseForDepartment(deptId, state, opts); },
    getPeerAcademic(id) { return peerAcad.get(id) || net?.players?.get?.(id)?.academic || null; },
    get departments() { return DEPARTMENTS; },
    departmentById,
    on,

    claimTalk(npcId) {
      if (typeof npcId !== 'string' || !npcId) return false;
      return send({ t: 'year_talk', npcId });
    },
    claimQuest(questId) {
      if (typeof questId !== 'string' || !questId) return false;
      return send({ t: 'year_quest', id: questId });
    },
    startClass(deptId) {
      const id = validDepartmentId(deptId);
      if (!id) return false;
      const msg = { t: 'year_class_start', deptId: id };
      if (cfg.classGames === true && import.meta.env?.VITE_CLASS_GAMES !== '1') msg.gameCapable = false;
      return send(msg);
    },
    submitClassAnswer(cid, step, answer) {
      if (typeof cid !== 'string' || !cid || !Number.isInteger(step)) return false;
      return send({ t: 'year_class_answer', cid, step, answer });
    },
    cancelClass(cid) {
      return send(typeof cid === 'string' && cid ? { t: 'year_class_cancel', cid } : { t: 'year_class_cancel' });
    },
    declareDepartment(deptId) {
      const id = validDepartmentId(deptId);
      if (!id) return false;
      return send({ t: 'year_declare', deptId: id });
    },
    dispose() {
      releaseInitLock();
      for (const off of offs) { try { off?.(); } catch {} }
      offs.length = 0;
      handlers.clear();
      peerAcad.clear();
    },
  };
}
