// Dismissable Academic Advisor dialogue window (ACADEMICS 2, PR 1).
// Opens when the player walks up and clicks/taps Miriam (or presses E / Talk) at the Pennington Student Achievement Center.
// Lets the player browse all 9 UNR majors (one-line description + degree plan summary), pick one, and confirm — calling
// the existing server declare path (year_declare -> store.declareDepartment -> onDeclaredInTx once) for both initial
// Level-5 declaration and changing majors later. Fully dismissable via ×, Esc, backdrop click, or walking away.
import { h } from '../../../ui/util.js';
import { enrollLabel, visitorTitle, openSignupOn, isVisitor } from '../../../ui/social/student.js';
import { canEnroll, enrollFor, netOf } from '../declare-gate.js';
import { DECLARE_MIN_LEVEL, departmentById } from '../../../../shared/academics.js';
import { ADVISOR_NPC, allAdvisorMajors, advisorMajorSummary } from '../../../../shared/advisor.js';

const PENDING_TIMEOUT_MS = 8000;
const WALK_AWAY_M = 9;
const RECENT_DECLARE_MS = 2500;
const FOCUSABLE = 'button:not([disabled])';

export function mountAdvisorDialogue({ engine, api, ui, client, deptUI, uiRoot, toast }) {
  const root = uiRoot || document.getElementById('ui') || document.body;
  const getMajor = (id) => advisorMajorSummary(id, { credits120: !!client.credits120Active });
  const majors = allAdvisorMajors({ credits120: !!client.credits120Active });

  let open = false;
  let selected = null;
  let pending = false;
  let pendingTimer = null;
  let errorText = '';
  let addedHasModal = false;
  let prevCtl = null;
  let inCtl = false;
  let startX = 0;
  let startZ = 0;
  let lastDeclaredAt = -Infinity;
  const handled = new WeakSet();

  // ---- DOM ----
  const backdrop = h('div', 'yr-adv-backdrop');
  backdrop.hidden = true;

  const dialog = h('section', 'yr-adv-dlg');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'yr-adv-title');
  dialog.setAttribute('aria-describedby', 'yr-adv-speech');
  dialog.tabIndex = -1;

  const head = h('header', 'yr-adv-head');
  const headInfo = h('div', 'yr-adv-head-info');
  const titleRow = h('div', 'yr-adv-title-row');
  const titleEl = h('h2', 'yr-adv-title', `${ADVISOR_NPC.name} · Academic Advisor`);
  titleEl.id = 'yr-adv-title';
  const pillEl = h('span', 'yr-adv-pill', 'Advising');
  titleRow.append(titleEl, pillEl);
  const subEl = h('div', 'yr-adv-sub', 'Exploratory & Pre-Professional Advising · Pennington Student Achievement Center');
  headInfo.append(titleRow, subEl);
  const closeBtn = h('button', 'yr-adv-x', '×');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close advising dialogue');
  closeBtn.addEventListener('click', () => close());
  head.append(headInfo, closeBtn);

  const speech = h('p', 'yr-adv-speech');
  speech.id = 'yr-adv-speech';

  const body = h('div', 'yr-adv-body');
  const listWrap = h('div', 'yr-adv-list-wrap');
  listWrap.dataset.more = '0';
  const listViewport = h('div', 'yr-adv-list-viewport');
  const list = h('div', 'yr-adv-list allow-scroll');
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'UNR majors');

  const rows = new Map();
  for (const m of majors) {
    const wrap = h('div', 'yr-adv-item');
    wrap.dataset.dept = m.id;
    wrap.style.setProperty('--yr-accent', m.color);

    const row = h('button', 'yr-adv-row');
    row.type = 'button';
    row.dataset.dept = m.id;
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', 'false');
    row.setAttribute('aria-expanded', 'false');
    row.style.setProperty('--yr-accent', m.color);

    const rHead = h('span', 'yr-adv-row-head');
    const curBadge = h('span', 'yr-adv-cur-tag', 'Current');
    curBadge.hidden = true;
    const selBadge = h('span', 'yr-adv-sel-tag', 'Selected');
    selBadge.hidden = true;
    const checkIc = h('span', 'yr-adv-check', '✓');
    checkIc.setAttribute('aria-hidden', 'true');
    rHead.append(h('span', 'yr-adv-dot'), h('strong', '', m.name), curBadge, selBadge, checkIc);

    const planEl = h('span', 'yr-adv-row-plan', m.planHeadline);
    row.append(
      rHead,
      h('span', 'yr-adv-row-college', m.college),
      h('span', 'yr-adv-row-blurb', m.blurb),
      planEl,
    );
    const inlineDetail = h('div', 'yr-adv-inline-detail');
    inlineDetail.setAttribute('aria-label', `${m.name} degree plan summary`);
    inlineDetail.hidden = true;

    row.addEventListener('click', () => {
      if (pending) return;
      selected = m.id;
      errorText = '';
      render();
      if (typeof window !== 'undefined' && Number(window.innerWidth) > 0 && window.innerWidth <= 720) {
        const scrollItem = () => {
          try { wrap.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); } catch {}
          updateScrollCue();
        };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(scrollItem);
        else scrollItem();
      }
    });
    rows.set(m.id, { wrap, el: row, curBadge, selBadge, planEl, inlineDetail });
    wrap.append(row, inlineDetail);
    list.append(wrap);
  }

  const scrollFade = h('div', 'yr-adv-list-fade');
  scrollFade.setAttribute('aria-hidden', 'true');
  scrollFade.hidden = true;
  const scrollCue = h('button', 'yr-adv-scroll-cue', `↓ Scroll for all ${majors.length} majors`);
  scrollCue.type = 'button';
  scrollCue.setAttribute('aria-label', `Scroll down to see all ${majors.length} majors`);
  scrollCue.hidden = true;
  scrollCue.addEventListener('click', () => {
    if (typeof list.scrollBy === 'function') list.scrollBy({ top: 180, behavior: 'smooth' });
    else list.scrollTop = (Number(list.scrollTop) || 0) + 180;
    updateScrollCue();
  });
  listViewport.append(list, scrollFade);
  listWrap.append(listViewport, scrollCue);

  const detail = h('aside', 'yr-adv-detail allow-scroll');
  detail.setAttribute('aria-label', 'Selected major degree plan summary');
  body.append(listWrap, detail);

  function updateScrollCue() {
    const sh = Number(list.scrollHeight) || 0;
    const ch = Number(list.clientHeight) || 0;
    const st = Number(list.scrollTop) || 0;
    const hasMore = sh > 0 && ch > 0 && (sh - ch - st > 8);
    listWrap.dataset.more = hasMore ? '1' : '0';
    scrollFade.hidden = !hasMore;
    scrollCue.hidden = !hasMore;
  }
  list.addEventListener('scroll', updateScrollCue);

  const foot = h('footer', 'yr-adv-foot');
  const statusEl = h('p', 'yr-adv-status');
  statusEl.setAttribute('aria-live', 'polite');
  const footBtns = h('div', 'yr-adv-foot-btns');
  const cancelBtn = h('button', 'yr-adv-cancel', 'Close');
  cancelBtn.type = 'button';
  cancelBtn.addEventListener('click', () => close());
  const confirmBtn = h('button', 'yr-adv-cta', 'Select a major');
  confirmBtn.type = 'button';
  confirmBtn.addEventListener('click', () => submit());
  footBtns.append(cancelBtn, confirmBtn);
  foot.append(statusEl, footBtns);

  dialog.append(head, speech, body, foot);
  backdrop.append(dialog);
  root.append(backdrop);

  // Stop keys bubbling into the canvas while open; backdrop click dismisses cleanly
  const stop = (e) => { e.stopPropagation(); };
  backdrop.addEventListener('keydown', stop);
  backdrop.addEventListener('keyup', stop);
  backdrop.addEventListener('keypress', stop);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop && !pending) close(); });

  function hudEl() { return root.querySelector?.('.ui-hud') || document.querySelector?.('.ui-hud'); }
  function focusInside() {
    const a = document.activeElement;
    if (a && dialog.contains(a)) return;
    try { dialog.focus({ preventScroll: true }); } catch { dialog.focus?.(); }
  }
  function focusables() { return [...dialog.querySelectorAll(FOCUSABLE)].filter((el) => !el.closest('[hidden]')); }

  function dlgKey(e) {
    if (!open) return false;
    if (handled.has(e)) return true;
    handled.add(e);
    const t = e.target;
    const inside = !!(t && typeof t.closest === 'function' && dialog.contains(t));
    if (e.key === 'Escape') {
      e.preventDefault();
      if (!pending) close();
    } else if (e.key === 'Tab') {
      const f = focusables();
      const a = document.activeElement;
      if (!f.length) { e.preventDefault(); focusInside(); }
      else if (!a || !dialog.contains(a) || a === dialog) { e.preventDefault(); (e.shiftKey ? f[f.length - 1] : f[0]).focus(); }
      else if (e.shiftKey && a === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && a === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    } else if (!inside) {
      if (e.key === ' ' || e.key === 'Enter' || e.key.startsWith?.('Arrow')) e.preventDefault();
      focusInside();
    } else if ((e.key === ' ' || e.key === 'Enter') && !(t.matches?.('button'))) {
      e.preventDefault();
    }
    e.stopImmediatePropagation();
    return true;
  }

  const ctl = (e) => {
    if (open) return dlgKey(e);
    if (inCtl || typeof prevCtl !== 'function') return false;
    inCtl = true;
    try { return !!prevCtl(e); } finally { inCtl = false; }
  };
  const winKey = (e) => { if (open) dlgKey(e); };
  const onFocusIn = (e) => { if (open && e.target && !backdrop.contains(e.target)) focusInside(); };

  function chainControl() {
    const cur = api?.activateYearControl;
    if (cur === ctl) return;
    prevCtl = typeof cur === 'function' ? cur : null;
    if (api) api.activateYearControl = ctl;
  }
  function unchainControl() {
    if (api && api.activateYearControl === ctl) api.activateYearControl = prevCtl || undefined;
    if (api && api.activateYearControl === undefined) delete api.activateYearControl;
  }

  function lockModal() {
    const hud = hudEl();
    if (hud) {
      hud.classList.add('yr-has-modal');
      if (!hud.classList.contains('has-modal')) { hud.classList.add('has-modal'); addedHasModal = true; }
    }
    root.classList?.add('yr-has-modal');
  }
  function releaseModal() {
    const hud = hudEl();
    const otherYearModal = !!document.querySelector?.('.yr-gate-backdrop:not([hidden]), .cg-backdrop:not([hidden])');
    if (hud) {
      if (!otherYearModal) hud.classList.remove('yr-has-modal');
      if (addedHasModal && !otherYearModal) hud.classList.remove('has-modal');
    }
    addedHasModal = false;
    if (!otherYearModal) root.classList?.remove('yr-has-modal');
    try { ui?.syncModal?.(); } catch {}
  }

  function setPending(on) {
    pending = on;
    clearTimeout(pendingTimer);
    pendingTimer = null;
    if (on) {
      pendingTimer = setTimeout(() => {
        pendingTimer = null;
        if (!pending) return;
        pending = false;
        errorText = 'No answer from the campus server yet. Try again.';
        render();
      }, PENDING_TIMEOUT_MS);
    }
  }

  function fillPlanSummary(target, m, st, { includeHeader = true } = {}) {
    target.replaceChildren();
    if (!m) {
      if (includeHeader) {
        target.append(h('p', 'yr-adv-detail-empty', 'Select a major from the list to inspect its degree plan summary.'));
      }
      return;
    }
    target.style.setProperty('--yr-accent', m.color);
    const isCur = st.department === m.id;
    const coursesUl = h('ol', 'yr-adv-courses');
    for (const title of m.courses) coursesUl.append(h('li', '', `${title} (3 cr)`));

    const planBox = h('div', 'yr-adv-plan-box');
    planBox.append(
      h('div', 'yr-adv-plan-kicker', 'Degree Plan Summary'),
      h('div', 'yr-adv-plan-headline', m.planHeadline),
      h('div', 'yr-adv-plan-row', `Home building: ${m.building}`),
      h('div', 'yr-adv-plan-row', `Core areas: ${m.planCore}`),
      h('div', 'yr-adv-plan-row', `Supporting: ${m.planSupporting}`),
      h('div', 'yr-adv-plan-sub', 'Major sequence:'),
      coursesUl,
    );

    if (includeHeader) {
      const headD = h('div', 'yr-adv-detail-head');
      headD.append(h('span', 'yr-adv-dot'), h('strong', '', m.name));
      if (isCur) headD.append(h('span', 'yr-adv-cur-tag', 'Current major'));
      target.append(
        headD,
        h('div', 'yr-adv-detail-college', m.college),
        h('p', 'yr-adv-detail-blurb', m.blurb),
      );
    }
    target.append(planBox);

    if (st.department && !isCur) {
      target.append(h('p', 'yr-adv-keep-note', 'Switching majors keeps all of your XP, credits, completed courses, and standing.'));
    }
    if (typeof deptUI?.guideTo === 'function') {
      const gBtn = h('button', 'yr-adv-bldg-btn', `Guide to ${m.short} building`);
      gBtn.type = 'button';
      gBtn.addEventListener('click', () => {
        const res = deptUI.guideTo(m.id);
        close();
        if (res === 'pin') toast?.(`Guided to ${m.building} (${m.short}).`);
      });
      target.append(gBtn);
    }
  }

  function renderDetail(m, st) {
    fillPlanSummary(detail, m, st, { includeHeader: true });
  }

  function render() {
    const st = client.getState();
    const net = netOf(api, engine);
    const visitor = isVisitor(net);
    const open = openSignupOn(net);
    const curDept = departmentById(st.department);
    const offline = !st.online;
    const tooLow = !visitor && st.level < DECLARE_MIN_LEVEL;

    if (visitor) {
      pillEl.textContent = 'Visitor';
      speech.textContent = open
        ? 'Welcome to Advising at the Pennington Student Achievement Center! You can browse all nine UNR majors and degree plans below. Sign up with any email to declare a major and earn credits.'
        : 'Welcome to Advising at the Pennington Student Achievement Center! You can browse all nine UNR majors and degree plans below. Enroll with your UNR e-mail to declare a major and earn credits.';
    } else if (curDept) {
      pillEl.textContent = `Current: ${curDept.short}`;
      speech.textContent = `Welcome back! You are declared in ${curDept.name}. Browse any of our nine UNR majors below to review degree plans or switch majors — switching never resets your XP, credits, or completed courses.`;
    } else if (tooLow) {
      pillEl.textContent = `Level ${st.level} / ${DECLARE_MIN_LEVEL}`;
      speech.textContent = `Welcome to Advising at the Pennington Student Achievement Center! Preview all nine UNR majors and degree plans below. Come back at Level ${DECLARE_MIN_LEVEL} to officially declare your major.`;
    } else {
      pillEl.textContent = `Level ${st.level} · Declare Major`;
      speech.textContent = 'Welcome to Advising at the Pennington Student Achievement Center! Let’s choose your major together. Browse all nine UNR majors below, review each degree plan, and confirm your choice when ready.';
    }

    for (const [id, item] of rows) {
      const on = id === selected;
      const isCur = st.department === id;
      const majorInfo = getMajor(id);
      if (majorInfo && item.planEl) item.planEl.textContent = majorInfo.planHeadline;
      item.wrap.classList.toggle('is-selected', on);
      item.wrap.classList.toggle('is-current', isCur);
      item.el.classList.toggle('is-selected', on);
      item.el.classList.toggle('is-current', isCur);
      item.el.setAttribute('aria-selected', on ? 'true' : 'false');
      item.el.setAttribute('aria-expanded', on ? 'true' : 'false');
      item.el.disabled = pending;
      item.curBadge.hidden = !isCur;
      item.selBadge.hidden = !on;
      if (on) {
        fillPlanSummary(item.inlineDetail, majorInfo, st, { includeHeader: false });
        item.inlineDetail.hidden = false;
      } else {
        item.inlineDetail.replaceChildren();
        item.inlineDetail.hidden = true;
      }
    }

    const m = selected ? getMajor(selected) : null;
    renderDetail(m, st);
    updateScrollCue();
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(updateScrollCue);

    const sameAsCurrent = !!(m && st.department === m.id);
    if (visitor) {
      confirmBtn.textContent = canEnroll(net) ? enrollLabel(net) : (open ? 'Signed-in students only' : 'UNR students only');
      confirmBtn.disabled = !canEnroll(net);
    } else if (tooLow) {
      confirmBtn.textContent = `Unlocks at Level ${DECLARE_MIN_LEVEL}`;
      confirmBtn.disabled = true;
    } else if (pending) {
      confirmBtn.textContent = curDept ? 'Switching…' : 'Declaring…';
      confirmBtn.disabled = true;
    } else if (!m) {
      confirmBtn.textContent = 'Select a major';
      confirmBtn.disabled = true;
    } else if (sameAsCurrent) {
      confirmBtn.textContent = `Already in ${m.short}`;
      confirmBtn.disabled = true;
    } else {
      confirmBtn.textContent = curDept ? `Confirm switch to ${m.short}` : `Confirm & declare ${m.short}`;
      confirmBtn.disabled = offline;
    }
    confirmBtn.classList.toggle('is-pending', pending);
    cancelBtn.disabled = pending;

    let msg = '';
    if (visitor) msg = visitorTitle(net);
    else if (offline) msg = 'Connect to the campus server to declare your major.';
    else if (errorText) msg = errorText;
    else if (pending && m) msg = curDept ? `Switching to ${m.name}…` : `Declaring ${m.name}…`;
    else if (tooLow) msg = `Reach Level ${DECLARE_MIN_LEVEL} (currently Level ${st.level}) to declare.`;
    else if (sameAsCurrent && m) msg = `${m.name} is already your declared major. Pick another to switch.`;
    else if (m) msg = `${m.name} · ${m.college}`;
    else msg = 'Pick a major to review its degree plan, then confirm.';
    statusEl.textContent = msg;
    statusEl.classList.toggle('is-warn', offline || !!errorText);
  }

  function submit() {
    if (!open || pending) return;
    const visitor = isVisitor(netOf(api, engine));
    if (visitor) {
      if (canEnroll(netOf(api, engine))) {
        close();
        enrollFor(api, ui);
      }
      return;
    }
    const st = client.getState();
    if (!selected || st.department === selected || st.level < DECLARE_MIN_LEVEL || !st.online) {
      render();
      return;
    }
    errorText = '';
    if (!client.declareDepartment(selected)) {
      errorText = 'Connect to the campus server to declare your major.';
      render();
      return;
    }
    setPending(true);
    render();
  }

  function openDialogue() {
    const p = api?.getPlayer?.() || engine?.player || null;
    if (p && (p.mode === 'broom' || p.mode === 'horse' || p.mode === 'bike')) {
      toast?.(`Land first to speak with ${ADVISOR_NPC.name}.`);
      return false;
    }
    if (open) { render(); return true; }
    open = true;
    errorText = '';
    setPending(false);
    const st = client.getState();
    selected = st.department || majors[0]?.id || null;
    startX = p?.x ?? 0;
    startZ = p?.z ?? 0;
    backdrop.hidden = false;
    lockModal();
    chainControl();
    try { engine?.input?.keys?.clear?.(); engine?.input?.consumeJump?.(); } catch {}
    window.addEventListener('keydown', winKey, true);
    window.addEventListener('resize', updateScrollCue);
    document.addEventListener('focusin', onFocusIn, true);
    try { document.activeElement?.blur?.(); } catch {}
    render();
    focusInside();
    return true;
  }

  function close() {
    if (!open) return;
    open = false;
    setPending(false);
    backdrop.hidden = true;
    window.removeEventListener('keydown', winKey, true);
    window.removeEventListener('resize', updateScrollCue);
    document.removeEventListener('focusin', onFocusIn, true);
    unchainControl();
    releaseModal();
    if (dialog.contains(document.activeElement)) { try { document.activeElement.blur(); } catch {} }
  }

  function update() {
    if (!open) return;
    const p = api?.getPlayer?.() || engine?.player || null;
    if (p && Number.isFinite(p.x) && Number.isFinite(p.z)) {
      if (p.mode === 'broom' || p.mode === 'horse' || p.mode === 'bike') {
        close();
        return;
      }
      if (Math.hypot(p.x - startX, p.z - startZ) > WALK_AWAY_M) {
        close();
      }
    }
  }

  const offs = [
    client.on('cfg', () => { if (open) render(); }),
    client.on('change', () => { if (open) render(); }),
    client.on('declared', (m) => {
      if (!open || !m?.deptId) return;
      lastDeclaredAt = Date.now();
      const d = departmentById(m.deptId);
      close();
      if (d) {
        toast?.(m.prev
          ? `Switched major to ${d.name} (${d.college}) with ${ADVISOR_NPC.name}. All progress kept!`
          : `Declared ${d.name} (${d.college}) with ${ADVISOR_NPC.name}! XP unlocked.`);
      }
    }),
    client.on('error', (m) => {
      if (!open || !pending) return;
      setPending(false);
      const msgs = {
        not_at_advisor: `Walk up to ${ADVISOR_NPC.name} at the Pennington Student Achievement Center to declare.`,
        not_at_building: 'Walk to that department’s building on campus first.',
        must_be_on_foot: `Stand on foot beside ${ADVISOR_NPC.name} to declare your major.`,
        invalid_department: 'That major is not available. Choose another one.',
        level_required: `Declaring opens at Level ${m?.need || DECLARE_MIN_LEVEL}.`,
        visitor: openSignupOn(netOf(api, engine))
          ? 'Majors are for signed-in students — sign up or sign in to declare.'
          : 'Majors are for UNR students — enroll with your UNR e-mail.',
        rate: 'Too many tries at once. Wait a moment and try again.',
        internal: 'The campus server had a problem. Try again.',
      };
      errorText = msgs[m?.code] || 'Could not declare right now. Try again.';
      render();
    }),
  ];

  return {
    get isOpen() { return open; },
    get justDeclared() { return Date.now() - lastDeclaredAt < RECENT_DECLARE_MS; },
    open: openDialogue,
    close,
    update,
    dispose() {
      for (const off of offs) { try { off?.(); } catch {} }
      list.removeEventListener('scroll', updateScrollCue);
      close();
      unchainControl();
      backdrop.remove();
    },
    _: { select(id) { selected = id; render(); }, submit, dlgKey, dialog, backdrop, rows, listWrap, list, scrollCue, updateScrollCue },
  };
}
