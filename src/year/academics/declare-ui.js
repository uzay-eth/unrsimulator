// Department & Courses modal (with GUIDE setPin seam) and non-blocking Building Proximity Banner for attending
// real-day course sessions (+25 XP/session; 4 distinct Reno days + class-linked quest = +3 credits once per course)
// and declaring / switching department at Level 5+ (never wipes progress). The mandatory Level-5 Declare window lives in
// ./declare-gate.js; visitors (STUDENT_GATE) get an "Enroll with your UNR e-mail" prompt instead of course actions.
import { h } from '../../ui/util.js';
import { createNetWatch } from '../../ui/netutil.js';
import { enrollLabel, visitorTitle, openSignupOn, isVisitor } from '../../ui/social/student.js';
import { canEnroll, enrollFor, mountDeclareGate, netOf, rememberHud } from './declare-gate.js';
import {
  COURSE_CREDITS, DECLARE_MIN_LEVEL, DEPARTMENTS, GRADUATION_CREDITS, MAX_DAILY_SESSIONS,
  QUEST_REWARDS, SERVER_XP_RULES, SESSIONS_PER_COURSE, activeCourseForDepartment, courseById,
  departmentById, evaluateDegreePlan, formatCourseLabel, formatDeclareLockLabel, hexColor,
} from '../../../shared/academics.js';
import { ECON_BUILD } from '../../econ/build-flag.js';
import { advisorWhere } from './advisor/where.js';
import {
  GO_CLASS_TOAST, booksNeed, booksRuleText, goClassButton, nextCreditsLine, progressCardBadge,
} from '../../firstclass/screens.js';

const PROXIMITY_PAD_M = 18;

function makeLockIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'yr-lock-ic');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const shackle = document.createElementNS(ns, 'path');
  shackle.setAttribute('d', 'M4.5 7V5a3.5 3.5 0 0 1 7 0v2');
  const body = document.createElementNS(ns, 'rect');
  body.setAttribute('x', '3');
  body.setAttribute('y', '7');
  body.setAttribute('width', '10');
  body.setAttribute('height', '7');
  body.setAttribute('rx', '1.8');
  svg.append(shackle, body);
  return svg;
}

function pointInPoly(fp, x, z) {
  let inside = false;
  for (let i = 0, j = fp.length - 1; i < fp.length; j = i++) {
    const xi = fp[i][0], zi = fp[i][1], xj = fp[j][0], zj = fp[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function pointSegDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const len2 = dx * dx + dz * dz;
  if (len2 <= 1e-9) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

function distToFp(fp, x, z) {
  if (!Array.isArray(fp) || fp.length < 3) return Infinity;
  if (pointInPoly(fp, x, z)) return 0;
  let best = Infinity;
  for (let i = 0, j = fp.length - 1; i < fp.length; j = i++) {
    const d = pointSegDist(x, z, fp[j][0], fp[j][1], fp[i][0], fp[i][1]);
    if (d < best) best = d;
  }
  return best;
}

/** Resolve the 9 real UNR department buildings against engine.world footprints & api.places. */
export function resolveDepartmentLocations(world, places = []) {
  const byId = new Map((world?.buildings || []).map((b) => [b.id, b]));
  const placeMap = new Map();
  for (const p of [...(world?.places || []), ...(places || [])]) {
    if (p && typeof p.name === 'string') placeMap.set(p.name.toLowerCase(), p);
  }
  const out = [];
  for (const dept of DEPARTMENTS) {
    const b = (dept.buildingRef && byId.get(dept.buildingRef)) || null;
    const p = placeMap.get(dept.place.toLowerCase()) || null;
    let x = p?.x, z = p?.z;
    if ((!Number.isFinite(x) || !Number.isFinite(z)) && b?.fp?.length) {
      let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
      for (const [fx, fz] of b.fp) {
        if (fx < minx) minx = fx; if (fx > maxx) maxx = fx;
        if (fz < minz) minz = fz; if (fz > maxz) maxz = fz;
      }
      x = (minx + maxx) / 2; z = (minz + maxz) / 2;
    }
    if (Number.isFinite(x) && Number.isFinite(z)) {
      out.push({ dept, x, z, fp: b?.fp || null, ref: b?.id || dept.buildingRef || null });
    }
  }
  return out;
}

/** Point GUIDE's single target pin (or fallback map focus) at a department building. */
export function guideToDepartment(api, ui, loc) {
  if (!loc) return false;
  const { dept, x, z, ref } = loc;
  const action = `Go to ${dept.building} (${dept.short})`;
  const pin = {
    id: `dept:${dept.id}`,
    kind: 'point',
    name: dept.building,
    label: dept.building,
    action,
    x,
    z,
    ref: ref || undefined,
    fromYearDept: true,
  };
  if (typeof api.guide?.setPin === 'function') {
    api.guide.setPin(pin);
    return 'pin';
  }
  if (typeof api.questGuide?.setPin === 'function') {
    api.questGuide.setPin(pin);
    return 'pin';
  }
  if (typeof api.questGuide?.openOnMap === 'function') {
    api.questGuide.openOnMap(pin);
    return 'map';
  }
  if (typeof ui?.openMap === 'function') {
    ui.openMap({ focus: { x, z } });
    return 'map';
  }
  return false;
}

/** Point GUIDE's single target pin (or fallback map focus) at a campus quest / fieldwork place. */
export function guideToPlace(api, ui, world, quest) {
  if (!quest || !quest.place) return false;
  const targetName = quest.place.toLowerCase();
  const p = [...(world?.places || []), ...(api.places || [])].find((x) => typeof x?.name === 'string' && x.name.toLowerCase() === targetName);
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) return false;
  const pin = {
    id: `quest:${quest.id}`,
    kind: 'point',
    name: p.name,
    label: p.name,
    action: `${quest.title} (${p.name})`,
    x: p.x,
    z: p.z,
    ref: p.ref || undefined,
    fromYearQuest: true,
  };
  if (typeof api.guide?.setPin === 'function') { api.guide.setPin(pin); return 'pin'; }
  if (typeof api.questGuide?.setPin === 'function') { api.questGuide.setPin(pin); return 'pin'; }
  if (typeof api.questGuide?.openOnMap === 'function') { api.questGuide.openOnMap(pin); return 'map'; }
  if (typeof ui?.openMap === 'function') { ui.openMap({ focus: { x: p.x, z: p.z } }); return 'map'; }
  return false;
}

export function mountDepartmentUI({ engine, api, ui, client }) {
  const uiRoot = document.getElementById('ui') || document.body;
  const locs = resolveDepartmentLocations(engine.world, api.places);
  const locById = new Map(locs.map((l) => [l.dept.id, l]));
  const buildingById = new Map((engine.world?.buildings || []).map((b) => [b.id, b]));
  const placeByName = new Map();
  for (const p of [...(engine.world?.places || []), ...(api.places || [])]) {
    if (p && typeof p.name === 'string' && Number.isFinite(p.x) && Number.isFinite(p.z)) {
      const b = p.ref ? buildingById.get(p.ref) : null;
      placeByName.set(p.name.toLowerCase(), { ...p, fp: b?.fp || p.fp || null });
    }
  }
  const toast = (msg) => ui?.showToast?.(msg);
  rememberHud(api, ui);
  const visitorNow = () => isVisitor(netOf(api, engine));
  // Mounted before this file's own listeners so its 'declared' handler runs first (see gate.justDeclared below).
  const gate = mountDeclareGate({ engine, api, ui, client, uiRoot, toast });

  /** The visitor prompt: a button that opens sign-in when available here, else a plain chip. */
  function makeEnrollPrompt(cls = 'yr-btn yr-btn-pri') {
    const net = netOf(api, engine);
    const vTitle = visitorTitle(net);
    if (!canEnroll(net)) {
      const chip = h('span', 'yr-visitor-tag', 'Visitor');
      chip.title = vTitle;
      return chip;
    }
    const b = h('button', cls + ' yr-enroll-btn', enrollLabel(net));
    b.type = 'button';
    b.title = vTitle;
    b.addEventListener('click', () => {
      b.blur();
      closeDepartments();
      if (!enrollFor(api, ui)) toast(vTitle);
    });
    return b;
  }

  // ---- Non-blocking building proximity banner ----
  const banner = h('div', 'yr-bldg-bar');
  banner.setAttribute('role', 'region');
  banner.setAttribute('aria-label', 'Campus department building');
  banner.hidden = true;
  uiRoot.append(banner);

  let currentLoc = null;
  let lastRenderSig = '';
  let dirOverlay = null;
  let dirWinId = null;
  let dirEscHandler = null;
  let guidedQuestId = null;
  let advisorBridge = null; // optional lazy advisor controller ({ guideToAdvisor(), justDeclared })
  const questClaimCooldown = new Map();

  function nearbyDepartment(player) {
    if (!player || !Number.isFinite(player.x) || !Number.isFinite(player.z)) return null;
    let best = null, bestD = PROXIMITY_PAD_M;
    for (const loc of locs) {
      const d = loc.fp ? distToFp(loc.fp, player.x, player.z) : Math.hypot(player.x - loc.x, player.z - loc.z);
      if (d <= bestD) { bestD = d; best = loc; }
    }
    return best;
  }

  function activeOpts() {
    const enrol = api?.econ?.active ? api.econ.state?.enrol : null;
    return Array.isArray(enrol) && enrol.length
      ? { enrolledCourseIds: enrol.map((e) => e?.courseId).filter(Boolean) }
      : null;
  }

  function renderBanner(loc) {
    const st = client.getState();
    const ac = st.activeClass;
    const isThisClass = ac && ac.deptId === loc.dept.id;
    const endsAtLocal = isThisClass ? (ac.localEndsAt ?? ac.endsAt) : 0;
    const secLeft = isThisClass ? Math.max(0, Math.ceil((endsAtLocal - Date.now()) / 1000)) : 0;
    const infoCourse = activeCourseForDepartment(loc.dept.id, st, activeOpts());
    const isGameMode = ac?.mode === 'game';
    const hasLessonGame = import.meta.env?.VITE_CLASS_GAMES === '1' && !!client.hasCourseGame?.(infoCourse?.course?.id);
    const noDailyCap = !!client.noDailyCapActive;
    const credits120 = !!client.credits120Active;
    const cdSecLeft = noDailyCap && st.localCooldownEndsAt > Date.now()
      ? Math.max(0, Math.ceil((st.localCooldownEndsAt - Date.now()) / 1000))
      : 0;
    const sig = [
      loc.dept.id, st.level, st.department, st.online,
      isThisClass ? (isGameMode ? `g:${ac.stepIndex}` : secLeft) : 'no', st.credits,
      infoCourse?.course?.id || 'all',
      infoCourse?.sessionsDone ?? 0,
      infoCourse?.doneToday ? 1 : 0,
      infoCourse?.questDone ? 1 : 0,
      st.todaySessions,
      st.todayKey,
      visitorNow() ? 'v' : 's',
      canEnroll(netOf(api, engine)) ? 'e' : '-',
      openSignupOn(netOf(api, engine)) ? 'o' : '-',
      hasLessonGame ? 1 : 0,
      client.advisorActive ? 1 : 0,
      noDailyCap ? 1 : 0,
      credits120 ? 1 : 0,
      cdSecLeft,
    ].join('|');
    if (sig === lastRenderSig && !banner.hidden) return;
    lastRenderSig = sig;

    const d = loc.dept;
    banner.replaceChildren();
    banner.style.setProperty('--yr-accent', hexColor(d.color));

    const top = h('div', 'yr-bldg-top');
    const info = h('div', 'yr-bldg-info');
    const titleRow = h('div', 'yr-bldg-title');
    titleRow.append(h('span', 'yr-bldg-dot'), h('strong', '', d.name));
    const sub = h('div', 'yr-bldg-sub', `${d.building} · ${d.college}`);
    info.append(titleRow, sub);
    top.append(info);
    banner.append(top);

    if (visitorNow()) {
      banner.append(h('div', 'yr-bldg-course yr-visitor-note', openSignupOn(netOf(api, engine))
        ? 'Visitors can explore campus. Sign up with any email for classes, quests, and credits.'
        : 'Visitors can explore campus. Classes, quests, and credits are for UNR students.'));
      const vActs = h('div', 'yr-bldg-acts');
      vActs.append(makeEnrollPrompt());
      banner.append(vActs);
      banner.hidden = false;
      return;
    }

    if (isThisClass) {
      const prog = h('div', 'yr-class-prog');
      const cTitle = ac.lessonTitle || ac.title || infoCourse?.course?.title || d.classTitle;
      if (isGameMode) {
        const totalSteps = Math.max(1, ac.totalSteps || 3);
        const curStep = Math.min(totalSteps, (ac.stepIndex || 0) + 1);
        prog.append(h('span', '', `Lesson in progress: ${cTitle} (step ${curStep}/${totalSteps})`));
        const bar = h('div', 'yr-credits-bar');
        const fill = h('i');
        fill.style.width = `${Math.round(((ac.stepIndex || 0) / totalSteps) * 100)}%`;
        bar.append(fill);
        prog.append(bar);
      } else {
        const totalMs = Math.max(1000, ac.durationMs || client.config.classDurationMs || 6000);
        const frac = Math.max(0, Math.min(1, 1 - (endsAtLocal - Date.now()) / totalMs));
        prog.append(h('span', '', `In session: ${cTitle} (${secLeft}s left — stay at building)`));
        const bar = h('div', 'yr-credits-bar');
        const fill = h('i');
        fill.style.width = `${(frac * 100).toFixed(0)}%`;
        bar.append(fill);
        prog.append(bar);
      }
      banner.append(prog);
      banner.hidden = false;
      return;
    }

    // Course progress status line
    if (infoCourse) {
      const courseLine = h('div', 'yr-bldg-course');
      if (!infoCourse.course) {
        courseLine.textContent = `All ${infoCourse.totalForDept} ${d.short} courses complete (${infoCourse.completedCount * COURSE_CREDITS} credits earned)`;
      } else {
        const c = infoCourse.course;
        const cLabel = formatCourseLabel(c, { credits120 });
        const qName = infoCourse.quest?.title || c.questId;
        const qStatus = infoCourse.questDone ? 'Quest done ✓' : `Quest: ${qName}`;
        const dayHint = infoCourse.doneToday && infoCourse.sessionsDone < infoCourse.sessionsRequired ? ' · done today (return tomorrow)' : '';
        courseLine.textContent = ECON_BUILD && api?.econ?.active
          ? `${cLabel} · ${infoCourse.sessionsDone}/${infoCourse.sessionsRequired} sessions${dayHint} · +${c.credits} cr at ${booksNeed(c.id, client.firstClass, api.econ.state?.booksPerCourse || 20)} Skill Books read`
          : `${cLabel} · ${infoCourse.sessionsDone}/${infoCourse.sessionsRequired} sessions${dayHint} · ${qStatus} (+${c.credits} cr at ${infoCourse.sessionsRequired}/${infoCourse.sessionsRequired})`;
      }
      banner.append(courseLine);
    }

    const acts = h('div', 'yr-bldg-acts');

    // Course session / fieldwork action button
    if (infoCourse && !infoCourse.course) {
      acts.append(h('span', 'yr-declared-tag', 'All courses done'));
    } else if (ECON_BUILD && api?.econ?.active && infoCourse?.blockReason === 'needs_quest_only' && infoCourse.questDone) {
      // ECON builds: lessons and the optional quest are both done, so only the Skill Books are left: offer nothing
      acts.append(h('span', 'yr-declared-tag', 'Lessons done'));
    } else if (infoCourse?.blockReason === 'needs_quest_only' && infoCourse.quest) {
      // ECON builds: the lessons are done and the course passes at its Skill Books read; the campus quest is optional
      const qBtn = h('button', 'yr-btn yr-btn-sec', ECON_BUILD && api?.econ?.active
        ? `Optional quest: ${infoCourse.quest.title}`
        : `Guide to quest: ${infoCourse.quest.title}`);
      qBtn.type = 'button';
      qBtn.addEventListener('click', () => {
        qBtn.blur();
        guidedQuestId = infoCourse.quest.id;
        const res = guideToPlace(api, ui, engine.world, infoCourse.quest);
        if (res) toast(ECON_BUILD && api?.econ?.active
          ? `Guided to ${infoCourse.quest.place} for ${infoCourse.quest.title} (optional: ${infoCourse.course.title} passes at ${booksNeed(infoCourse.course.id, client.firstClass, api.econ.state?.booksPerCourse || 20)} Skill Books read).`
          : `Guided to ${infoCourse.quest.place} to complete ${infoCourse.quest.title} (+${infoCourse.course.credits} cr for ${infoCourse.course.title}).`);
      });
      acts.append(qBtn);
    } else {
      const nextNum = Math.min(SESSIONS_PER_COURSE, (infoCourse?.sessionsDone ?? 0) + 1);
      let label = hasLessonGame
        ? `Start lesson ${nextNum}/${SESSIONS_PER_COURSE} (+${SERVER_XP_RULES.sessionXp} XP)`
        : `Attend session ${nextNum}/${SESSIONS_PER_COURSE} (+${SERVER_XP_RULES.sessionXp} XP)`;
      let disabled = !st.online || !!ac;
      let title = hasLessonGame
        ? `Play a 2–4 min interactive lesson for ${infoCourse?.course?.title || d.name} (+${SERVER_XP_RULES.sessionXp} XP; pass to earn session credit).`
        : (noDailyCap
          ? `Attend session ${nextNum} of ${SESSIONS_PER_COURSE} toward ${infoCourse?.course?.title || d.name} (+${COURSE_CREDITS} credits once completed).`
          : `Attend 1 of ${SESSIONS_PER_COURSE} real-day sessions toward ${infoCourse?.course?.title || d.name} (+${COURSE_CREDITS} credits once completed).`);
      if (infoCourse?.doneToday) {
        label = `Done today (${infoCourse.sessionsDone}/${infoCourse.sessionsRequired})`;
        disabled = true;
        title = 'One session per course per Reno calendar day. Return tomorrow or visit another department building.';
      } else if (infoCourse?.dailyLimitReached) {
        label = `Daily limit (${infoCourse.todaySessions}/${infoCourse.maxDailySessions})`;
        disabled = true;
        title = `Maximum ${infoCourse.maxDailySessions} class sessions per Reno calendar day across all departments.`;
      } else if (cdSecLeft > 0) {
        label = hasLessonGame ? `Next lesson in ${cdSecLeft}s` : `Next session in ${cdSecLeft}s`;
        disabled = true;
        title = `Short breather between sessions (${cdSecLeft} s left).`;
      } else if (!st.online) {
        title = 'Connect to the campus server to attend course sessions.';
      }
      const classBtn = h('button', 'yr-btn yr-btn-sec', label);
      classBtn.type = 'button';
      classBtn.disabled = disabled;
      classBtn.title = title;
      classBtn.addEventListener('click', () => {
        classBtn.blur();
        if (!client.startClass(d.id)) toast('Connect to the campus server to attend course sessions.');
      });
      acts.append(classBtn);
    }

    // Declare / Switch department button (Level 5+)
    if (st.department === d.id) {
      acts.append(h('span', 'yr-declared-tag', 'Your department'));
    } else if (st.level < DECLARE_MIN_LEVEL) {
      const lockBtn = h('button', 'yr-btn yr-btn-lock is-locked');
      lockBtn.type = 'button';
      lockBtn.setAttribute('aria-disabled', 'true');
      lockBtn.title = `Locked until Level ${DECLARE_MIN_LEVEL}. Earn XP from quests, sessions, and exploring campus.`;
      lockBtn.append(makeLockIcon(), h('span', '', formatDeclareLockLabel(st.level)));
      lockBtn.addEventListener('click', () => {
        lockBtn.blur();
        toast(`Locked until Level ${DECLARE_MIN_LEVEL} (you are Level ${st.level}). Earn XP from quests, sessions, and exploring campus to declare ${d.name} here.`);
      });
      acts.append(lockBtn);
    } else if (client.advisorActive) {
      const label = st.department ? 'Switch major at Advisor' : 'Declare major at Advisor';
      const advBtn = h('button', 'yr-btn yr-btn-pri', label);
      advBtn.type = 'button';
      advBtn.title = `Visit your Academic Advisor at ${advisorWhere()} to declare or switch majors.`;
      advBtn.addEventListener('click', () => {
        advBtn.blur();
        const res = advisorBridge?.guideToAdvisor?.({ openMap: false });
        if (res === 'pin') toast(`Guided to your Academic Advisor at ${advisorWhere({ the: false })}.`);
        else if (res === 'map') toast(`Showing ${advisorWhere()} on the map.`);
        else toast(`Visit your Academic Advisor at ${advisorWhere()}.`);
      });
      acts.append(advBtn);
    } else {
      const label = st.department ? `Switch to ${d.short}` : `Declare ${d.short}`;
      const decBtn = h('button', 'yr-btn yr-btn-pri', label);
      decBtn.type = 'button';
      decBtn.disabled = !st.online;
      decBtn.title = st.department ? 'Changing department never wipes your XP, credits, or standing.' : `Declare ${d.name}`;
      decBtn.addEventListener('click', () => {
        decBtn.blur();
        if (!client.declareDepartment(d.id)) toast('Connect to the campus server to declare your department.');
      });
      acts.append(decBtn);
    }

    const allBtn = h('button', 'yr-btn yr-btn-ghost', 'Courses');
    allBtn.type = 'button';
    allBtn.title = 'Browse all UNR departments & courses';
    allBtn.addEventListener('click', () => { allBtn.blur(); openDepartments(); });
    acts.append(allBtn);

    banner.append(acts);
    banner.hidden = false;
  }

  function closeDepartments() {
    if (dirEscHandler) {
      window.removeEventListener('keydown', dirEscHandler, true);
      dirEscHandler = null;
    }
    if (dirWinId && api.mmo?.windows?.close) {
      const id = dirWinId;
      dirWinId = null;
      api.mmo.windows.close(id);
    }
    if (dirOverlay) {
      dirOverlay.remove();
      dirOverlay = null;
    }
  }

  function openDepartments() {
    closeDepartments();
    gate.update();
    if (gate.isOpen) return false; // the mandatory Declare window is the directory while a major is required
    const st = client.getState();
    const fc = client.firstClass; // FIRST_CLASS: null while the switch is off
    const me = engine.player;
    const visitor = visitorNow();

    const modal = h('section', 'yr-dir');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', 'UNR Departments & Courses');

    const head = h('header', 'yr-dir-head');
    head.append(h('h2', '', 'UNR Departments & Courses'));
    const xBtn = h('button', 'yr-dir-x', '×');
    xBtn.type = 'button';
    xBtn.setAttribute('aria-label', 'Close departments');
    xBtn.addEventListener('click', closeDepartments);
    head.append(xBtn);

    const body = h('div', 'yr-dir-body allow-scroll');
    const curDept = departmentById(st.department);
    const intro = h('p', 'yr-dir-intro');
    const dailyNote = ECON_BUILD && api?.econ?.active
      ? (fc && !st.coursesCompleted.includes(fc.courseId)
        ? booksRuleText({ cfg: fc, completed: st.coursesCompleted, per: api.econ.state?.booksPerCourse || 20, credits120: !!client.credits120Active })
        : `Read Skill Books for your courses: ${api.econ.state?.booksPerCourse || 20} books read = course passed (+${COURSE_CREDITS} credits).`)
      : client.noDailyCapActive
      ? `No daily session cap — complete ${SESSIONS_PER_COURSE} sessions + linked quest = +${COURSE_CREDITS} credits once per course${st.todaySessions > 0 ? ` (${st.todaySessions} session${st.todaySessions === 1 ? '' : 's'} today)` : ''}.`
      : `Sessions today: ${st.todaySessions}/${st.maxDailySessions || MAX_DAILY_SESSIONS} (max 1/course/day, ${SESSIONS_PER_COURSE} real days + linked quest = +${COURSE_CREDITS} credits once per course).`;
    if (visitor) {
      intro.textContent = visitorTitle(netOf(api, engine));
    } else if (curDept) {
      intro.textContent = client.advisorActive
        ? `Declared: ${curDept.name} (${curDept.college}). Visit your Academic Advisor at ${advisorWhere()} to switch majors anytime — changing never wipes progress. ${dailyNote}`
        : `Declared: ${curDept.name} (${curDept.college}). Visit another department's building to switch anytime — changing never wipes progress. ${dailyNote}`;
    } else if (st.level >= DECLARE_MIN_LEVEL) {
      intro.textContent = client.advisorActive
        ? `Level ${st.level} reached — see your Academic Advisor at ${advisorWhere()} to declare your major and keep earning XP. ${dailyNote}`
        : `Level ${st.level} reached — declare your major to keep earning XP (switch later at any department building). ${dailyNote}`;
    } else {
      intro.textContent = client.advisorActive
        ? `Currently Undeclared — reach Level ${DECLARE_MIN_LEVEL} (you are Level ${st.level}) to declare your major with your Academic Advisor at ${advisorWhere()}. ${dailyNote}`
        : `Currently Undeclared — reach Level ${DECLARE_MIN_LEVEL} (you are Level ${st.level}) to declare a department at its campus building. ${dailyNote}`;
    }
    body.append(intro);
    const goClass = goClassButton({ cfg: fc, visitor, level: st.level, completed: st.coursesCompleted });
    if (goClass) {
      // FIRST_CLASS: under the major level (and for a visitor) the gold button leads to the first class's building
      const goRow = h('div', 'yr-dir-visitor');
      const goBtn = h('button', 'yr-btn yr-btn-pri yr-dir-go', goClass.label);
      goBtn.type = 'button';
      goBtn.addEventListener('click', () => {
        const res = guideFirstClass();
        closeDepartments();
        if (res) toast(GO_CLASS_TOAST);
      });
      goRow.append(goBtn);
      body.append(goRow);
    } else if (!visitor && client.advisorActive && advisorBridge?.guideToAdvisor) {
      const advRow = h('div', 'yr-dir-visitor');
      const advGuideBtn = h('button', 'yr-btn yr-btn-pri yr-dir-go', curDept ? 'Guide to Academic Advisor (switch major)' : 'Guide to Academic Advisor (declare major)');
      advGuideBtn.type = 'button';
      advGuideBtn.addEventListener('click', () => {
        const res = advisorBridge.guideToAdvisor({ openMap: false });
        closeDepartments();
        if (res === 'pin') toast(`Guided to your Academic Advisor at ${advisorWhere({ the: false })}.`);
        else if (res === 'map') toast(`Showing ${advisorWhere()} on the map.`);
      });
      advRow.append(advGuideBtn);
      body.append(advRow);
    }
    if (visitor) {
      const vRow = h('div', 'yr-dir-visitor');
      vRow.append(makeEnrollPrompt('yr-btn yr-btn-pri yr-dir-go'));
      body.append(vRow);
    }

    if (!visitor && client.credits120Active) {
      const planCard = h('div', 'yr-plan-card');
      const plan = curDept ? evaluateDegreePlan(curDept.id, st) : null;
      // FIRST_CLASS: "Next +3 cr: GEOL 101 0/3 books" ('' while the switch is off or ECON's state has not come)
      const nextLine = ECON_BUILD && api?.econ?.active && fc ? nextCreditsLine({
        cfg: fc, credits120: !!client.credits120Active, completed: st.coursesCompleted, declared: !!curDept, econ: api.econ.state,
      }) : '';
      if (plan) {
        const pHead = h('div', 'yr-plan-head');
        pHead.append(
          h('strong', '', `${curDept.short} 120-Credit Degree Plan`),
          h('span', 'yr-plan-badge' + (plan.graduated ? ' is-done' : ''), plan.graduated ? `Graduated · ${plan.totalCredits} cr` : `${plan.totalCredits} / ${GRADUATION_CREDITS} cr`),
        );
        const grid = h('div', 'yr-plan-grid');
        const mkBlock = (label, blk) => {
          const item = h('div', 'yr-plan-item' + (blk.complete ? ' is-done' : ''));
          item.append(
            h('span', 'yr-plan-k', label),
            h('strong', 'yr-plan-v', `${blk.credits}/${blk.requiredCredits} cr`),
            h('span', 'yr-plan-sub', `${blk.done}/${blk.required} courses`),
          );
          return item;
        };
        grid.append(
          mkBlock('Silver Core', plan.core),
          mkBlock('Major', plan.major),
          mkBlock('Supporting', plan.supporting),
          mkBlock('Electives', plan.electives),
        );
        planCard.append(pHead);
        if (nextLine) planCard.append(h('div', 'yr-plan-note', nextLine));
        planCard.append(grid);
      } else {
        const pHead = h('div', 'yr-plan-head');
        const pc = progressCardBadge({ credits: st.credits, next: nextLine });
        pHead.append(
          h('strong', '', '120-Credit Degree Progress'),
          h('span', 'yr-plan-badge', pc.badge),
        );
        planCard.append(pHead);
        if (pc.total) planCard.append(h('div', 'yr-plan-note', pc.total));
        planCard.append(
          h('div', 'yr-plan-note', 'Declare a major to track your Silver Core (30 cr), Major, Supporting, and Elective (48 cr) blocks toward 120 credits.'),
        );
      }
      body.append(planCard);
    }

    const list = h('div', 'yr-dir-list');
    const sorted = [...locs].sort((a, b) => {
      if (!me) return a.dept.name.localeCompare(b.dept.name);
      return Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z);
    });

    for (const loc of sorted) {
      const d = loc.dept;
      const dist = me ? Math.round(Math.hypot(loc.x - me.x, loc.z - me.z)) : null;
      const isCur = st.department === d.id;
      const infoC = activeCourseForDepartment(d.id, st, activeOpts());
      const row = h('div', 'yr-dir-row' + (isCur ? ' is-current' : ''));
      row.style.setProperty('--yr-accent', hexColor(d.color));

      const left = h('div', 'yr-dir-info');
      const titleLine = h('div', 'yr-dir-name');
      titleLine.append(h('span', 'yr-bldg-dot'), h('strong', '', d.name));
      if (isCur) titleLine.append(h('span', 'yr-declared-tag', 'Declared'));
      if (client.credits120Active && infoC) {
        titleLine.append(h('span', 'yr-dir-count', `${infoC.completedCount}/${infoC.totalForDept}`));
      }
      const cLabel = infoC?.course ? formatCourseLabel(infoC.course, { credits120: !!client.credits120Active }) : null;
      const courseMeta = visitor
        ? `Starter course: ${cLabel || d.classTitle}`
        : infoC?.course
        ? (ECON_BUILD && api?.econ?.active
          ? `${cLabel} (${infoC.sessionsDone}/${infoC.sessionsRequired} sessions${infoC.doneToday ? ', done today' : ''})`
          : `${cLabel} (${infoC.sessionsDone}/${infoC.sessionsRequired} sessions${infoC.doneToday ? ', done today' : ''} · ${infoC.questDone ? 'Quest ✓' : `Quest: ${infoC.quest?.title || infoC.course.questId}`})`)
        : `All ${infoC?.totalForDept || 4} courses complete ✓`;
      left.append(
        titleLine,
        h('div', 'yr-dir-college', d.college),
        h('div', 'yr-dir-bldg', `${d.building}${dist != null ? ` · ${dist} m` : ''}`),
        h('div', 'yr-dir-course', courseMeta),
      );

      const btnCol = h('div', 'yr-dir-btns');
      const guideBtn = h('button', 'yr-btn yr-btn-sec yr-dir-go', 'Guide building');
      guideBtn.type = 'button';
      guideBtn.addEventListener('click', () => {
        const res = guideToDepartment(api, ui, loc);
        closeDepartments();
        if (res === 'pin') toast(`Guided to ${d.building} (${d.short}).`);
        else if (res === 'map') toast(`Showing ${d.building} on the map.`);
      });
      btnCol.append(guideBtn);

      if (!visitor && infoC?.course && !infoC.questDone && infoC.quest) {
        const qBtn = h('button', 'yr-btn yr-btn-ghost yr-dir-go', 'Guide quest');
        qBtn.type = 'button';
        qBtn.title = `${infoC.quest.title} (${infoC.quest.place})`;
        qBtn.addEventListener('click', () => {
          guidedQuestId = infoC.quest.id;
          const res = guideToPlace(api, ui, engine.world, infoC.quest);
          closeDepartments();
          if (res) toast(`Guided to ${infoC.quest.place} for ${infoC.quest.title}.`);
        });
        btnCol.append(qBtn);
      }

      row.append(left, btnCol);
      list.append(row);
    }
    body.append(list);
    modal.append(head, body);

    if (api.mmo?.windows?.open) {
      dirWinId = api.mmo.windows.open(modal, {
        id: 'year-departments',
        onClose: () => { dirWinId = null; },
      });
    } else {
      const backdrop = h('div', 'yr-dir-backdrop');
      backdrop.append(modal);
      backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeDepartments(); });
      uiRoot.append(backdrop);
      dirOverlay = backdrop;
      dirEscHandler = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeDepartments(); }
      };
      window.addEventListener('keydown', dirEscHandler, true);
    }
    return true;
  }

  /** FIRST_CLASS: point guidance at the first class's building ('pin', 'map' or false; false while the switch is off). */
  function guideFirstClass() {
    const fc = client.firstClass;
    const loc = fc ? locById.get(fc.deptId) : null;
    return loc ? guideToDepartment(api, ui, loc) : false;
  }

  // Server feedback toasts
  const offs = [
    client.on('class', (m) => {
      const d = departmentById(m.deptId);
      const name = m.title || (d ? d.classTitle : 'Session');
      if (m.state === 'started') {
        if (m.mode !== 'game') toast(`In session: ${name} — stay at the building (+${SERVER_XP_RULES.sessionXp} XP).`);
      } else if (m.state === 'completed') {
        const left = m.sessionsDone && m.sessionsRequired ? Math.max(0, m.sessionsRequired - m.sessionsDone) : 0;
        const prog = m.sessionsDone && m.sessionsRequired
          ? ` (${m.sessionsDone}/${m.sessionsRequired} sessions${!(ECON_BUILD && api?.econ?.active) && left > 0 ? ` — ${left} more for +${COURSE_CREDITS} cr` : ''})`
          : '';
        toast(`Session complete: ${name}${prog} (+${m.xp} XP)`);
      } else if (m.state === 'cancelled') {
        if (m.reason !== 'player_left' && m.reason !== 'attempt_failed') {
          const reasonLabels = {
            left_building: 'left the building',
            timed_out: 'session timed out',
            disconnected: 'connection closed',
            account_merged: 'account signed in',
            course_done_today: 'already completed today',
            daily_session_limit: 'daily session limit reached',
            visitor: openSignupOn(netOf(api, engine)) ? 'student sign-in required' : 'UNR student sign-in required',
            must_declare_major: 'declare your major at Level 5 first',
          };
          const why = (m.reason && reasonLabels[m.reason]) || 'cancelled';
          toast(`Session ended early (${why}).`);
        }
      }
      lastRenderSig = '';
    }),
    client.on('course', (m) => {
      if (m.state === 'completed') {
        const c = m.courseId ? courseById(m.courseId, { credits120: !!client.credits120Active }) : null;
        const label = c ? formatCourseLabel(c, { credits120: !!client.credits120Active }) : m.title;
        toast(`Course complete: ${label}! (+${m.credits} academic credits, +${m.xp} XP)`);
      }
      lastRenderSig = '';
    }),
    client.on('declared', (m) => {
      const d = departmentById(m.deptId);
      if (d && !(gate.justDeclared && !m.prev) && !advisorBridge?.justDeclared) {
        toast(m.prev ? `Switched department to ${d.name} (${d.college}). All progress kept!` : `Declared ${d.name} (${d.college})!`);
      }
      lastRenderSig = '';
    }),
    client.on('standingup', ({ standing, credits }) => {
      toast(`Class standing advanced: ${standing.label}! (${credits} credits)`);
    }),
    client.on('reward', (m) => {
      if (guidedQuestId && m.id === guidedQuestId) guidedQuestId = null;
      if (m.credits > 0) toast(`${m.title}: +${m.credits} credit${m.credits === 1 ? '' : 's'}, +${m.xp} XP`);
      else if (m.xp > 0) toast(`Fieldwork complete: ${m.title} (+${m.xp} XP)`);
    }),
    client.on('error', (m) => {
      const q = m.questId && Object.hasOwn(QUEST_REWARDS, m.questId) ? QUEST_REWARDS[m.questId] : null;
      const msgs = {
        level_required: `Reach Level ${m.need || DECLARE_MIN_LEVEL} to declare a department (currently Level ${m.level || 1}).`,
        not_at_building: 'Walk to that department’s building on campus first.',
        not_at_advisor: `Walk up to your Academic Advisor at ${advisorWhere()} first.`,
        must_walk_to_building: 'Walk on foot up to the building entrance before attending a session.',
        must_be_on_foot: client.advisorActive
          ? 'Land on foot beside your Academic Advisor to declare your major.'
          : 'Land on foot at the building to declare your department.',
        cooldown: `Next session opens in ${Math.max(1, Math.ceil((m.retryMs || 0) / 1000))} s.`,
        class_in_progress: 'A course session is already in progress.',
        course_done_today: 'You already attended this course today (max 1 session per course per Reno day). Return tomorrow!',
        daily_session_limit: `Daily session limit reached (${m.maxDailySessions || MAX_DAILY_SESSIONS} sessions per Reno day across all courses). Return tomorrow!`,
        needs_course_quest: `All ${SESSIONS_PER_COURSE} sessions complete! Finish ${q ? `"${q.title}" at ${q.place}` : 'the linked campus quest'} to earn +${COURSE_CREDITS} credits.`,
        dept_courses_complete: 'You already completed every course in this department!',
        must_declare_major: client.advisorActive
          ? `Level ${m.need || DECLARE_MIN_LEVEL} reached: visit your Academic Advisor at ${advisorWhere()} to declare your major.`
          : `Reach Level ${m.need || DECLARE_MIN_LEVEL}: declare your major to keep earning XP.`,
        visitor: openSignupOn(netOf(api, engine))
          ? 'Classes, quests, and credits are for signed-in students — sign up or sign in to start.'
          : 'Classes, quests, and credits are for UNR students — enroll with your UNR e-mail.',
      };
      // the open Declare / Advisor dialog already shows errors inline
      if (m.code === 'must_declare_major' && gate.isOpen) return;
      if ((m.code === 'not_at_advisor' || m.code === 'must_be_on_foot') && advisorBridge?.isDialogueOpen) return;
      if (msgs[m.code]) toast(msgs[m.code]);
    }),
    client.on('change', () => { lastRenderSig = ''; }),
    client.on('cfg', () => { lastRenderSig = ''; }),
  ];

  // Student/visitor status (src/ui/social/student.js): re-render the banner and directory, re-check the Declare window.
  let netWatchOff = false;
  const netWatch = createNetWatch({ get net() { return netWatchOff ? null : netOf(api, engine); } });
  const onStudentChange = () => {
    lastRenderSig = '';
    gate.update();
    if (dirOverlay || dirWinId) openDepartments();
  };
  for (const ev of ['student', 'auth', 'features']) netWatch.on(ev, onStudentChange);
  netWatch.check();

  let scanAcc = 0;
  function update(dt) {
    scanAcc += dt;
    if (scanAcc < 0.25) return;
    scanAcc = 0;
    if (netWatch.check()) lastRenderSig = '';
    gate.update(); // opens right after the title screen / onboarding when a reload skipped it
    const hud = document.querySelector('.ui-hud');
    const blocked = !engine.playing || hud?.matches('.has-modal, .has-dlg, .yr-has-modal') || !!api.mmo?.windows?.top?.();
    if (blocked) {
      banner.hidden = true;
      return;
    }
    // If player walked on foot to a guided fieldwork quest (or a fieldwork quest for any started course), claim it on the server
    const stNow = client.getState();
    if (client.serverOn && engine.player && !stNow.needsDeclaration && !visitorNow()) {
      const st = stNow;
      const nowMs = Date.now();
      const candidates = new Set();
      if (guidedQuestId) {
        if (st.questsDone.includes(guidedQuestId)) guidedQuestId = null;
        else candidates.add(guidedQuestId);
      }
      for (const locItem of locs) {
        const acInfo = activeCourseForDepartment(locItem.dept.id, st, activeOpts());
        if (acInfo?.course && acInfo.sessionsDone > 0 && !acInfo.questDone && acInfo.quest?.id) {
          candidates.add(acInfo.quest.id);
        }
      }
      for (const qid of candidates) {
        const lastTry = questClaimCooldown.get(qid) || 0;
        if (nowMs - lastTry < 4000) continue;
        const q = Object.hasOwn(QUEST_REWARDS, qid) ? QUEST_REWARDS[qid] : null;
        if (!q || !q.place) continue;
        const p = placeByName.get(q.place.toLowerCase());
        const atPlace = p && (
          Math.hypot(engine.player.x - p.x, engine.player.z - p.z) <= (q.r || 28)
          || (p.fp && distToFp(p.fp, engine.player.x, engine.player.z) <= 14)
        );
        if (atPlace) {
          questClaimCooldown.set(qid, nowMs);
          client.claimQuest(q.id);
        }
      }
    }
    const loc = nearbyDepartment(engine.player);
    currentLoc = loc;
    if (!loc) {
      banner.hidden = true;
      return;
    }
    renderBanner(loc);
  }

  function refresh() {
    lastRenderSig = '';
    if (currentLoc && !banner.hidden) renderBanner(currentLoc);
    if (dirOverlay || dirWinId) openDepartments();
  }

  return {
    update,
    refresh,
    openDepartments,
    closeDepartments,
    guideTo(deptId) { return guideToDepartment(api, ui, locById.get(deptId)); },
    /** FIRST_CLASS: true when a guide pin now points at the first class's building. */
    guideToFirstClass() { return guideFirstClass() === 'pin'; },
    setAdvisorBridge(bridge) { advisorBridge = bridge || null; lastRenderSig = ''; },
    get locations() { return locs; },
    gate,
    dispose() {
      for (const off of offs) { try { off?.(); } catch {} }
      gate.dispose();
      netWatchOff = true;
      netWatch.check(); // unbinds the net listeners
      closeDepartments();
      banner.remove();
    },
  };
}
