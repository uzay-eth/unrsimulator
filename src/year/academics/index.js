// Entry point for wave 3 YEAR academic system (loaded lazily from src/main.js ONLY when VITE_YEAR_LABELS=1).
// Coordinates server-authoritative progress/credits/standing, desktop hover & phone/click academic detail inspection,
// MENU Character sheet slot, and building proximity class attendance + Level-5 department declaration with GUIDE pin seam.
import './academics.css';
import { formatAcademicDetail, formatNearbyPlate } from '../../../shared/academics.js';
import { createAcademicClient } from './client.js';
import { mountCharacterSlot } from './character-slot.js';
import { mountAcademicHover } from './hover.js';
import { mountDepartmentUI } from './declare-ui.js';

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
        if (npc?.id && !advisor?.isAdvisorNpc?.(npc)) client.claimTalk(String(npc.id));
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
        ? ' See your academic advisor at Pennington Student Achievement Center to declare your major.'
        : ' Choose your major to keep earning XP.')
      : '';
    ui?.showToast?.(`Level ${level}!${note}`);
  });

  const deptUI = mountDepartmentUI({ engine, api, ui, client });
  const charSlot = mountCharacterSlot({ api, client, openDepartments: () => deptUI.openDepartments() });
  const hover = mountAcademicHover({ engine, api, client });

  let advisor = null;
  let classGame = null;
  let disposed = false;
  let pendingChallenge = null;
  let offPending = null;
  if (import.meta.env.VITE_ADVISOR === '1') {
    import('./advisor/index.js')
      .then((m) => {
        if (disposed) return;
        advisor = m.mountAdvisor({ engine, api, ui, client, deptUI });
        deptUI.setAdvisorBridge(advisor);
        charSlot.setGuideAdvisor((opts) => advisor?.guideToAdvisor?.(opts));
      })
      .catch((e) => console.error('advisor', e));
  }
  if (import.meta.env.VITE_CLASS_GAMES === '1') {
    offPending = client.on('challenge', (m) => { pendingChallenge = m; });
    import('./class-game/index.js')
      .then((m) => {
        offPending?.();
        offPending = null;
        if (disposed) return;
        classGame = m.mountClassGame({ engine, api, ui, client });
        if (pendingChallenge) {
          const ch = pendingChallenge;
          pendingChallenge = null;
          classGame.openChallenge(ch);
        }
      })
      .catch((e) => console.error('class-game', e));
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
    getState: () => client.getState(),
    getSlotData: () => client.getSlotData(),
    getActiveCourse: (deptId) => client.getActiveCourse(deptId),
    getPeerAcademic: (id) => client.getPeerAcademic(id),
    formatDetail: formatAcademicDetail,
    on: (ev, cb) => client.on(ev, cb),
    openDepartments: () => deptUI.openDepartments(),
    guideTo: (deptId) => deptUI.guideTo(deptId),
    guideToAdvisor: (opts) => advisor?.guideToAdvisor?.(opts) ?? false,
    openAdvisor: () => advisor?.openDialogue?.() ?? false,
    startClass: (deptId) => client.startClass(deptId),
    submitClassAnswer: (cid, step, answer) => client.submitClassAnswer(cid, step, answer),
    cancelClass: (cid) => client.cancelClass(cid),
    hasCourseGame: (courseId) => client.hasCourseGame(courseId),
    get advisor() { return advisor; },
    get classGame() { return classGame; },
    declareDepartment: (deptId) => client.declareDepartment(deptId),
    departments: client.departments,
    _: { client, deptUI, charSlot, hover },
    dispose() {
      disposed = true;
      offPending?.();
      offPending = null;
      pendingChallenge = null;
      advisor?.dispose?.();
      advisor = null;
      deptUI.setAdvisorBridge(null);
      charSlot.setGuideAdvisor(null);
      classGame?.dispose?.();
      classGame = null;
      unLv?.();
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
