// Character page academic record slot (agreed MENU <-> YEAR seam: board/MENU.md & board/YEAR.md).
// Registers BOTH:
//   1. api.characterSheetSlot ({ getData(), render(container, ctx) })
//   2. api.mmo.character.registerSection({ id: 'year-academics', order: 10, render }) when MENU's API is present
// Plus a non-invasive fallback observer for [data-win="character"] .mmo-win-body when running standalone on origin/main
// (skipped automatically whenever MENU's [data-slot="year-character"] exists).
import { h } from '../../ui/util.js';
import { createNetWatch } from '../../ui/netutil.js';
import { enrollLabel, visitorTitle, isVisitor } from '../../ui/social/student.js';
import {
  COURSE_CREDITS, QUEST_REWARDS, SERVER_XP_RULES, SESSIONS_PER_COURSE,
  STANDINGS, courseById, departmentById, formatCourseLabel, hexColor,
} from '../../../shared/academics.js';
import { canEnroll, enrollFor } from './declare-gate.js';
import { ECON_BUILD } from '../../econ/build-flag.js';
import { advisorWhere } from './advisor/where.js';
import { deptNoteText, nextCreditsLine, sessionNoteText, undeclaredNoteText } from '../../firstclass/screens.js';

export function mountCharacterSlot({ api, client, openDepartments, guideToAdvisor }) {
  const mountedContainers = new Set();
  let guideAdvisorFn = typeof guideToAdvisor === 'function' ? guideToAdvisor : null;

  function renderInto(container) {
    if (!container) return;
    mountedContainers.add(container);
    const data = client.getSlotData();
    const credits120 = !!(data.credits120 || client.credits120Active);
    const rawState = client.getState?.() || {};
    const completedSet = new Set(Array.isArray(rawState.coursesCompleted) ? rawState.coursesCompleted : []);
    const questsSet = new Set(Array.isArray(rawState.questsDone) ? rawState.questsDone : []);
    const inProgress = [];
    for (const [cid, entry] of Object.entries(rawState.courseSessions || {})) {
      if (completedSet.has(cid)) continue;
      const count = Math.max(0, Number(entry?.count ?? entry ?? 0) | 0);
      if (count <= 0) continue;
      const c = courseById(cid, { credits120 });
      if (!c) continue;
      const req = c.sessionsRequired || SESSIONS_PER_COURSE;
      const left = Math.max(0, req - count);
      const questDone = questsSet.has(c.questId);
      const questTitle = Object.hasOwn(QUEST_REWARDS, c.questId) ? QUEST_REWARDS[c.questId].title : c.questId;
      inProgress.push({ course: c, count, req, left, questDone, questTitle });
    }
    const dept = departmentById(data.departmentId);
    const accent = dept ? hexColor(dept.color) : '#8fb8ee';

    container.replaceChildren();
    const wrap = h('div', 'yr-acad-slot');
    wrap.style.setProperty('--yr-accent', accent);

    // Header: Academic Record + Class Standing badge (+ Graduated badge at 120+ credits when CREDITS_120=1)
    const head = h('div', 'yr-acad-head');
    const pills = h('div', 'yr-acad-pills');
    pills.append(h('span', 'yr-standing-pill', data.standing));
    if (data.graduated) pills.append(h('span', 'yr-grad-pill', 'Graduated'));
    head.append(
      h('span', 'yr-acad-title', 'Academic record'),
      pills,
    );
    wrap.append(head);

    // College + Department rows
    const rows = h('div', 'yr-acad-rows');
    const mkRow = (label, val, muted = false) => {
      const r = h('div', 'yr-acad-row');
      r.append(h('span', 'yr-acad-k', label), h('strong', 'yr-acad-v' + (muted ? ' is-muted' : ''), val));
      return r;
    };
    const inProgTag = inProgress.length > 0 ? ` · ${inProgress.length} in progress` : '';
    const coursesVal = data.noDailyCap
      ? `${data.coursesCompleted} / ${data.coursesTotal}${inProgTag}${data.todaySessions > 0 ? ` · ${data.todaySessions} today` : ''}`
      : `${data.coursesCompleted} / ${data.coursesTotal}${inProgTag} · ${data.todaySessions}/${data.maxDailySessions} today`;
    rows.append(
      mkRow('College', data.college, !dept),
      mkRow('Department', data.department, !dept),
      mkRow('Class year', data.standing, false),
      mkRow('Courses', coursesVal, false),
    );
    wrap.append(rows);

    // Credits bar (Freshman 0-29 -> Sophomore 30-59 -> Junior 60-89 -> Senior 90+ -> Graduation 120 when CREDITS_120=1)
    const crBox = h('div', 'yr-credits-box');
    const crHead = h('div', 'yr-credits-head');
    const crLabel = data.nextStanding
      ? `${data.credits} / ${data.creditsNextThreshold} credits to ${data.nextStanding}`
      : (data.credits120
        ? (data.graduated
          ? `${data.credits} / ${data.graduationCredits} credits · Graduated!`
          : `${data.credits} / ${data.graduationCredits} credits to Graduation`)
        : `${data.credits} credits earned (Senior)`);
    crHead.append(h('span', '', 'Academic credits'), h('strong', '', crLabel));
    // FIRST_CLASS: "Next +3 cr: GEOL 101 1/3 books" ('' while the switch is off or ECON's state has not come)
    const fc = client.firstClass || null;
    const fcWording = !!fc && !completedSet.has(fc.courseId); // the first-class wording until its course is passed
    const nextLine = ECON_BUILD && api?.econ?.active && fc && !isVisitor(api?.net) ? nextCreditsLine({
      cfg: fc, credits120, completed: completedSet, declared: !!dept, econ: api.econ.state,
    }) : '';

    const span = Math.max(1, data.creditsNextThreshold - data.creditsMin);
    const inTier = Math.max(0, Math.min(span, data.credits - data.creditsMin));
    const gradTarget = data.graduationCredits || 120;
    const pct = data.nextStanding ? (inTier / span) * 100 : Math.min(100, (data.credits / gradTarget) * 100);
    const track = h('div', 'yr-credits-bar');
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-label', 'Academic credits');
    track.setAttribute('aria-valuenow', String(data.credits));
    track.setAttribute('aria-valuemax', String(data.nextStanding ? data.creditsNextThreshold : gradTarget));
    const fill = h('i');
    fill.style.width = pct.toFixed(1) + '%';
    track.append(fill);

    const steps = h('div', 'yr-standing-steps');
    for (const s of STANDINGS) {
      const sp = h('span', s.id === data.standingId ? 'is-cur' : (data.credits >= s.minCredits ? 'is-done' : ''), `${s.label} ${s.minCredits}`);
      steps.append(sp);
    }
    if (data.credits120) {
      steps.append(h('span', data.graduated ? 'is-cur' : '', `Grad ${gradTarget}`));
    }
    crBox.append(crHead);
    if (nextLine) crBox.append(h('div', 'yr-plan-note', nextLine));
    crBox.append(track, steps);
    // ONE degree-plan model: when ECON is active for students, ECON's unified econ-plan section owns the degree plan
    // on the Character page; keep YEAR's compact 4-block chips whenever ECON is off.
    const econPlanActive = !!(api?.econ?.active && api.econ.state && api.econ.state.student !== false);
    if (data.credits120 && data.degreePlan && !econPlanActive) {
      const p = data.degreePlan;
      const chips = h('div', 'yr-plan-chips');
      const mkChip = (label, blk) => h('span', 'yr-plan-chip' + (blk.complete ? ' is-done' : ''), `${label} ${blk.credits}/${blk.requiredCredits}`);
      chips.append(
        mkChip('Core', p.core),
        mkChip('Major', p.major),
        mkChip('Supp', p.supporting),
        mkChip('Elec', p.electives),
      );
      crBox.append(chips);
    }
    wrap.append(crBox);

    const commonReq = inProgress.length > 0 && inProgress.every((x) => x.req === inProgress[0].req)
      ? inProgress[0].req
      : null;
    // ECON builds: ECON's degree plan section shows each course's books-read bar, so YEAR's session list steps aside
    if (!(ECON_BUILD && econPlanActive) && inProgress.length > 0) {
      const progBox = h('div', 'yr-inprog');
      const reqTag = commonReq ? `${commonReq}/${commonReq} + quest done` : 'sessions + quest done';
      progBox.append(h('div', 'yr-inprog-title', `In-progress courses (+${COURSE_CREDITS} credits when ${reqTag})`));
      for (const item of inProgress) {
        const row = h('div', 'yr-inprog-row');
        const status = item.left > 0
          ? `${item.count}/${item.req} sessions · ${item.left} more${item.questDone ? '' : ' + quest'} for +${item.course.credits} cr`
          : (item.questDone
            ? `${item.count}/${item.req} sessions`
            : `${item.count}/${item.req} sessions · finish "${item.questTitle}" for +${item.course.credits} cr`);
        row.append(
          h('span', 'yr-inprog-name', formatCourseLabel(item.course, { credits120 })),
          h('span', 'yr-inprog-meta', status),
        );
        progBox.append(row);
      }
      wrap.append(progBox);
    }

    const visitor = isVisitor(api?.net);
    const vTitle = visitorTitle(api?.net);
    let noteText = visitor ? vTitle : data.note;
    if (!visitor && data.credits === 0 && inProgress.length > 0 && dept) {
      const reqLabel = commonReq ? `${commonReq}/${commonReq} sessions` : 'all required sessions';
      noteText = ECON_BUILD && api?.econ?.active
        ? (fcWording
          ? sessionNoteText({ cfg: fc, completed: completedSet, per: api.econ.state?.booksPerCourse || 20, credits120, sessionXp: SERVER_XP_RULES.sessionXp })
          : `Each class session grants +${SERVER_XP_RULES.sessionXp} XP and Skill Books. Credits (+${COURSE_CREDITS} cr per course) come at ${api.econ.state?.booksPerCourse || 20} books read for the course.`)
        : `Each class session grants +${SERVER_XP_RULES.sessionXp} XP. Credits (+${COURSE_CREDITS} cr per course) are awarded once a course reaches ${reqLabel} plus its linked campus quest.`;
    } else if (!visitor && client.advisorActive) {
      if (!dept && data.canDeclare) {
        noteText = `Level 5 reached — visit your Academic Advisor at ${advisorWhere()} to declare your major.`;
      } else if (!dept) {
        noteText = `Reach Level ${data.declareMinLevel} to declare your major with your Academic Advisor at ${advisorWhere()}.`;
      } else if (!data.nextStanding) {
        noteText = data.credits120
          ? (data.graduated
            ? `Graduation milestone reached (${data.credits} / ${gradTarget} credits)! Visit your Academic Advisor at ${advisorWhere()} to switch majors anytime.`
            : `Senior standing reached (90+ credits) — earn ${data.creditsToNext} more credit${data.creditsToNext === 1 ? '' : 's'} to reach Graduation.`)
          : `Senior standing reached (90+ credits). Visit your Academic Advisor at ${advisorWhere()} to switch majors anytime.`;
      }
    }
    if (ECON_BUILD && api?.econ?.active && !visitor && noteText === data.note) {
      // ECON builds: a course passes at its books read, not at sessions and a linked quest (the same values as data.note)
      const per = api.econ.state?.booksPerCourse || 20;
      if (dept && data.nextStanding) noteText = `Complete department courses (${per} Skill Books read = +${COURSE_CREDITS} cr each) for ${data.creditsToNext} more credit${data.creditsToNext === 1 ? '' : 's'} to reach ${data.nextStanding}.`;
      else if (!dept && !data.canDeclare) noteText = `Complete department courses (${per} Skill Books read = +${COURSE_CREDITS} cr once each). Reach Level ${data.declareMinLevel} to declare a department.`;
      // FIRST_CLASS: the same two notes name the first class's own number until its course is passed
      if (fcWording && noteText !== data.note) {
        noteText = dept
          ? deptNoteText({ cfg: fc, completed: completedSet, per, credits120, creditsToNext: data.creditsToNext, nextStanding: data.nextStanding })
          : undeclaredNoteText({ cfg: fc, completed: completedSet, per, credits120, declareMinLevel: data.declareMinLevel });
      }
    }
    wrap.append(h('p', 'yr-acad-note', noteText));

    const acts = h('div', 'yr-acad-acts');
    if (visitor) {
      // Visitors (STUDENT_GATE): enroll instead of Declare / course actions
      if (canEnroll(api?.net)) {
        const enrollBtn = h('button', 'yr-acad-btn yr-enroll-btn', enrollLabel(api?.net));
        enrollBtn.type = 'button';
        enrollBtn.title = vTitle;
        enrollBtn.addEventListener('click', () => { enrollFor(api); });
        acts.append(enrollBtn);
      } else {
        const chip = h('span', 'yr-visitor-tag', 'Visitor');
        chip.title = vTitle;
        acts.append(chip);
      }
      wrap.append(acts);
      container.append(wrap);
      return;
    }
    if (client.advisorActive && guideAdvisorFn && data.canDeclare) {
      const advBtn = h('button', 'yr-acad-btn', !dept ? 'Guide to Academic Advisor' : 'Switch major at Advisor');
      advBtn.type = 'button';
      advBtn.addEventListener('click', () => { guideAdvisorFn({ openMap: false }); });
      acts.append(advBtn);
    }
    const btnLabel = !dept
      ? (client.advisorActive ? 'Browse UNR courses & majors' : (data.canDeclare ? 'Choose a department building' : 'Browse UNR courses & departments'))
      : (client.advisorActive ? 'Browse courses & departments' : 'Browse courses / switch department');
    const dirBtn = h('button', 'yr-acad-btn', btnLabel);
    dirBtn.type = 'button';
    dirBtn.addEventListener('click', () => openDepartments?.());
    acts.append(dirBtn);
    wrap.append(acts);

    container.append(wrap);
  }

  function refreshAll() {
    for (const el of [...mountedContainers]) {
      if (!el.isConnected) { mountedContainers.delete(el); continue; }
      renderInto(el);
    }
    try { api.mmo?.character?.refresh?.(); } catch {}
  }

  // 1. Pre/post-install slot contract agreed with MENU
  api.characterSheetSlot = {
    getData: () => client.getSlotData(),
    refresh: refreshAll,
    render(container) {
      renderInto(container);
      return () => mountedContainers.delete(container);
    },
  };

  // 2. Post-install section registration if MENU's API is already loaded
  let unregSection = null;
  if (typeof api.mmo?.character?.registerSection === 'function') {
    unregSection = api.mmo.character.registerSection({
      id: 'year-academics',
      order: 10,
      render(container) {
        renderInto(container);
        return () => mountedContainers.delete(container);
      },
    });
  }

  // 3. Standalone fallback for origin/main (before MENU merges its dedicated [data-slot="year-character"] container)
  function injectStandaloneIfNeeded() {
    const win = document.querySelector('[data-win="character"]');
    if (!win) return;
    if (win.querySelector('[data-slot="year-character"], .yr-acad-slot, .yr-acad-host')) return; // MENU or already mounted
    const body = win.querySelector('.mmo-win-body');
    if (!body) return;
    const host = h('section', 'yr-acad-host');
    host.setAttribute('aria-label', 'Academic record');
    const grid = body.querySelector('.mmo-grid');
    if (grid) body.insertBefore(host, grid);
    else body.append(host);
    renderInto(host);
  }

  let obs = null;
  if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
    obs = new MutationObserver(() => injectStandaloneIfNeeded());
    const target = document.getElementById('ui') || document.body;
    if (target) obs.observe(target, { childList: true, subtree: true });
    injectStandaloneIfNeeded();
  }

  const unSub = client.on('change', () => { watch.check(); refreshAll(); });
  const unCfg = client.on('cfg', () => { refreshAll(); });
  // Student/visitor status changes re-render the record at once (src/ui/social/student.js)
  let watchOff = false;
  const watch = createNetWatch({ get net() { return watchOff ? null : api?.net || null; } });
  for (const ev of ['student', 'auth', 'features']) watch.on(ev, () => refreshAll());
  watch.check();

  return {
    refresh: refreshAll,
    setGuideAdvisor(fn) { guideAdvisorFn = typeof fn === 'function' ? fn : null; refreshAll(); },
    dispose() {
      unSub?.();
      unCfg?.();
      watchOff = true;
      watch.check(); // unbinds the net listeners
      unregSection?.();
      obs?.disconnect();
      mountedContainers.clear();
    },
  };
}
