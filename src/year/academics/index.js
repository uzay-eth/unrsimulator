// Entry point for wave 3 YEAR academic system (loaded lazily from src/main.js ONLY when VITE_YEAR_LABELS=1).
// Coordinates server-authoritative progress/credits/standing, desktop hover & phone/click academic detail inspection,
// MENU Character sheet slot, and building proximity class attendance + Level-5 department declaration with GUIDE pin seam.
import './academics.css';
import { formatAcademicDetail, formatNearbyPlate } from '../../../shared/academics.js';
import { isHubLocalId } from '../../../shared/quad-hub-id.js';
import { createAcademicClient } from './client.js';
import { mountCharacterSlot } from './character-slot.js';
import { mountAcademicHover } from './hover.js';
import { mountDepartmentUI } from './declare-ui.js';
import { advisorWhere } from './advisor/where.js';

const DROP_REASONS = new Set([
  'offline',
  'signout',
  'account_merged',
  'guest_reset',
  'guest_replaced',
  'account_deleted',
]);

export function createLazyClassGameLoader({ client, ui, load, mount }) {
  let classGame = null;
  let disposed = false;
  let cgLoading = false;
  let pendingChallenge = null;
  let pendingActiveCid = null;
  const pendingOffs = [];

  const clearPendingListeners = () => {
    while (pendingOffs.length) {
      const off = pendingOffs.pop();
      try { off?.(); } catch {}
    }
  };
  const dropPending = () => {
    pendingChallenge = null;
    pendingActiveCid = null;
  };

  pendingOffs.push(client.on('class', (msg) => {
    if (!pendingChallenge || !msg) return;
    if (msg.cid && pendingChallenge.cid && msg.cid !== pendingChallenge.cid) return;
    if (msg.state === 'cancelled' || msg.state === 'completed') {
      dropPending();
      if (msg.state === 'cancelled' && msg.reason === 'timed_out') {
        ui?.showToast?.('Class session timed out. Start again anytime at the building.');
      }
    }
  }));
  pendingOffs.push(client.on('error', (msg) => {
    if (!pendingChallenge || !msg) return;
    if (msg.code === 'challenge_expired') {
      dropPending();
      ui?.showToast?.('Class session timed out. Start again anytime at the building.');
    } else if (msg.code === 'no_active_challenge' || msg.code === 'invalid_challenge' || msg.code === 'wrong_tab'
      || msg.code === 'visitor' || msg.code === 'must_declare_major') {
      dropPending();
    }
  }));
  pendingOffs.push(client.on('change', ({ state: st, prev, reason } = {}) => {
    if (!pendingChallenge || !st) return;
    if (st.needsDeclaration || st.canStudy === false || st.online === false) {
      dropPending();
      return;
    }
    const switchedAccount = prev && st.holderKind !== prev.holderKind;
    if (switchedAccount || (reason && DROP_REASONS.has(reason))) {
      dropPending();
      return;
    }
    const curCid = st.activeClass?.cid ?? null;
    if (curCid && curCid === pendingChallenge.cid) {
      pendingActiveCid = curCid;
    } else if (pendingActiveCid != null || (curCid && curCid !== pendingChallenge.cid)) {
      dropPending();
    }
  }));
  pendingOffs.push(client.on('challenge', (m) => {
    if (classGame || disposed) return;
    pendingChallenge = m;
    const curCid = client.getState?.()?.activeClass?.cid ?? null;
    pendingActiveCid = curCid && curCid === m?.cid ? curCid : null;
    if (cgLoading) return;
    cgLoading = true;
    Promise.resolve(load())
      .then((mod) => {
        clearPendingListeners();
        if (disposed) { dropPending(); return; }
        classGame = mount(mod);
        if (pendingChallenge) {
          const ch = pendingChallenge;
          const hadCid = pendingActiveCid;
          dropPending();
          const st = client.getState?.();
          const stillValid = !st?.needsDeclaration
            && st?.canStudy !== false
            && st?.online !== false
            && (hadCid == null || st?.activeClass?.cid === hadCid)
            && (!st?.activeClass || st.activeClass.cid === ch.cid);
          if (stillValid) classGame.openChallenge(ch);
        }
      })
      .catch((e) => {
        cgLoading = false;
        dropPending();
        console.error('class-game', e);
      });
  }));

  return {
    get classGame() { return classGame; },
    dispose() {
      disposed = true;
      clearPendingListeners();
      dropPending();
      classGame?.dispose?.();
      classGame = null;
    },
  };
}

/**
 * First-10-min starter: the toast for a quest reward that paid Wolf Bucks (year_reward with silver > 0, e.g. the
 * one-time NevadaFIT starter), or null when it paid none. Shown after the department UI's own reward toast, so the
 * one toast line names both the credit and the Wolf Bucks.
 */
export function questSilverToast(m) {
  const silver = Number(m?.silver);
  if (m?.kind !== 'quest' || !Number.isFinite(silver) || silver <= 0) return null;
  const wb = `+${Math.floor(silver)} WB`;
  if (m.id === 'nevadafit') {
    const credits = Math.max(0, Math.floor(Number(m.credits) || 0));
    return credits > 0 ? `NevadaFIT complete! +${credits} credit${credits === 1 ? '' : 's'} · ${wb}` : `NevadaFIT complete! ${wb}`;
  }
  const title = typeof m.title === 'string' && m.title ? m.title : 'Quest';
  return `${title} complete! ${wb}`;
}

export function installAcademics(engine, api, ui) {
  const net = engine.net;
  // Register runtime nameplate formatter on net (keeps shared/academics.js 100% out of the default off-switch bundle)
  if (net) net.formatPlate = formatNearbyPlate;
  const client = createAcademicClient({ net });

  // Bridge server-authoritative XP/level/discovered/totals onto engine.progress when YEAR_ENABLED=1 is active on the server,
  // without altering src/progress/index.js or breaking wave-2 two-tab offline behavior.
  const pr = api.progress || engine.progress;
  if (pr) {
    const descLv = Object.getOwnPropertyDescriptor(pr, 'level');
    const descXp = Object.getOwnPropertyDescriptor(pr, 'xp');
    const descNext = Object.getOwnPropertyDescriptor(pr, 'xpToNext');
    const descDisc = Object.getOwnPropertyDescriptor(pr, 'discovered');
    const descTot = Object.getOwnPropertyDescriptor(pr, 'totals');
    if (descLv?.configurable && descXp?.configurable && descNext?.configurable && descDisc?.configurable) {
      const defs = {
        level: {
          configurable: true,
          get: () => (client.isServerAuthoritative ? client.getState().level : descLv.get.call(pr)),
        },
        xp: {
          configurable: true,
          get: () => (client.isServerAuthoritative ? client.getState().xp : descXp.get.call(pr)),
        },
        xpToNext: {
          configurable: true,
          get: () => (client.isServerAuthoritative ? client.getState().xpToNext : descNext.get.call(pr)),
        },
        discovered: {
          configurable: true,
          get: () => (client.isServerAuthoritative ? client.getState().discovered : descDisc.get.call(pr)),
        },
      };
      if (descTot?.configurable) {
        const origTot = descTot.get ? () => descTot.get.call(pr) : () => descTot.value;
        defs.totals = {
          configurable: true,
          get: () => (client.isServerAuthoritative ? client.getState().totals : origTot()),
        };
      }
      Object.defineProperties(pr, defs);
    }
    // Forward NPC talks to server for server-verified XP (position checked on server)
    if (typeof pr.talked === 'function') {
      const origTalked = pr.talked.bind(pr);
      pr.talked = (npc) => {
        // a character that exists only at the Quad market is not a campus deed: nothing is sent for it
        if (npc?.id && !isHubLocalId(npc.id) && !advisor?.isAdvisorNpc?.(npc)) client.claimTalk(String(npc.id));
        return origTalked(npc);
      };
    }
  }

  // Forward completed quests from MMO / GUIDE to the server for server-verified XP & class-linked credits
  api.mmo?.events?.addEventListener?.('quest', (ev) => {
    const d = ev?.detail;
    if (d?.state === 'done' && typeof d.id === 'string') client.claimQuest(d.id);
  });
  api.guide?.on?.('complete', (d) => {
    if (typeof d?.id === 'string') client.claimQuest(d.id);
  });

  const unLv = client.on('levelup', ({ level }) => {
    const st = client.getState();
    const note = level === 5 && st.needsDeclaration
      ? (client.advisorActive
        ? ` See your academic advisor at ${advisorWhere({ the: false })} to declare your major.`
        : ' Choose your major to keep earning XP.')
      : '';
    ui?.showToast?.(`Level ${level}!${note}`);
  });

  const deptUI = mountDepartmentUI({ engine, api, ui, client });
  // Registered after the department UI's reward toast, so this one (credit and Wolf Bucks together) is the one shown.
  const unQuestSilver = client.on('reward', (m) => {
    const text = questSilverToast(m);
    if (text) ui?.showToast?.(text, { force: true });
  });
  const charSlot = mountCharacterSlot({ api, client, openDepartments: () => deptUI.openDepartments() });
  const hover = mountAcademicHover({ engine, api, client });

  let advisor = null;
  let classGameLoader = null;
  let disposed = false;
  let advisorTimer = 0;
  if (import.meta.env.VITE_ADVISOR === '1') {
    advisorTimer = setTimeout(() => {
      advisorTimer = 0;
      if (disposed) return;
      import('./advisor/index.js')
        .then((m) => {
          if (disposed) return;
          advisor = m.mountAdvisor({ engine, api, ui, client, deptUI });
          deptUI.setAdvisorBridge(advisor);
          charSlot.setGuideAdvisor((opts) => advisor?.guideToAdvisor?.(opts));
        })
        .catch((e) => console.error('advisor', e));
    }, 250);
  }
  if (import.meta.env.VITE_CLASS_GAMES === '1') {
    classGameLoader = createLazyClassGameLoader({
      client,
      ui,
      load: () => import('./class-game/index.js'),
      mount: (mod) => mod.mountClassGame({ engine, api, ui, client }),
    });
  }

  // Hook into ui.update for building proximity check (runs at 4 Hz internally)
  const prevUpdate = ui?.update;
  if (typeof prevUpdate === 'function') {
    ui.update = function (dt) {
      prevUpdate.call(this, dt);
      const safeDt = Number.isFinite(dt) ? dt : 0.016;
      deptUI.update(safeDt);
      advisor?.update?.(safeDt);
    };
  }

  const publicApi = {
    version: 1,
    get serverOn() { return client.serverOn; },
    get advisorActive() { return client.advisorActive; },
    get noDailyCapActive() { return client.noDailyCapActive; },
    get credits120Active() { return client.credits120Active; },
    /** FIRST_CLASS: the parsed year_cfg.firstClass, or null while the server switch is off. */
    get firstClass() { return client.firstClass; },
    // the state carries firstClass only while the switch is on (ECON's Character page bars read it from here)
    getState: () => {
      const s = client.getState();
      const fc = client.firstClass;
      return fc ? { ...s, firstClass: fc } : s;
    },
    getSlotData: () => client.getSlotData(),
    getDegreePlan: (deptId) => client.getDegreePlan(deptId),
    getActiveCourse: (deptId) => {
      const enrol = api?.econ?.active ? api.econ.state?.enrol : null;
      const opts = Array.isArray(enrol) && enrol.length
        ? { enrolledCourseIds: enrol.map((e) => e?.courseId).filter(Boolean) }
        : null;
      return client.getActiveCourse(deptId, opts);
    },
    refresh: () => deptUI.refresh(),
    getPeerAcademic: (id) => client.getPeerAcademic(id),
    formatDetail: formatAcademicDetail,
    on: (ev, cb) => client.on(ev, cb),
    openDepartments: () => deptUI.openDepartments(),
    /** The "UNR Departments & Courses" window (Menu > Classes); true when it opened. */
    openCourses: () => deptUI.openDepartments() === true,
    /** FIRST_CLASS: guide pin at the first class's building; true when a pin was set. */
    guideToFirstClass: () => deptUI.guideToFirstClass() === true,
    guideTo: (deptId) => deptUI.guideTo(deptId),
    guideToAdvisor: (opts) => advisor?.guideToAdvisor?.(opts) ?? false,
    openAdvisor: () => advisor?.openDialogue?.() ?? false,
    startClass: (deptId) => client.startClass(deptId),
    submitClassAnswer: (cid, step, answer) => client.submitClassAnswer(cid, step, answer),
    cancelClass: (cid) => client.cancelClass(cid),
    hasCourseGame: (courseId) => client.hasCourseGame(courseId),
    get advisor() { return advisor; },
    get classGame() { return classGameLoader?.classGame || null; },
    declareDepartment: (deptId) => client.declareDepartment(deptId),
    departments: client.departments,
    _: { client, deptUI, charSlot, hover },
    dispose() {
      disposed = true;
      if (advisorTimer) { clearTimeout(advisorTimer); advisorTimer = 0; }
      classGameLoader?.dispose?.();
      classGameLoader = null;
      advisor?.dispose?.();
      advisor = null;
      deptUI.setAdvisorBridge(null);
      charSlot.setGuideAdvisor(null);
      unLv?.();
      unQuestSilver?.();
      hover.dispose();
      charSlot.dispose();
      deptUI.dispose();
      client.dispose();
      if (net && net.formatPlate === formatNearbyPlate) delete net.formatPlate;
    },
  };

  api.academics = publicApi;
  window.__academics = publicApi;
  return publicApi;
}
