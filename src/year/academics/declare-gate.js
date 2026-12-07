// Mandatory Level-5 "Declare Your Major" window (wave 3B CLASS). At Level DECLARE_MIN_LEVEL an Undeclared student
// gets this window and cannot dismiss it until a major is chosen: the server stops paying XP at exactly Level 5 and
// refuses classes, quests and talks (must_declare_major) until then, and allows this first declaration from anywhere.
// It opens on the live level-up and again on the next load (the server says needsDeclaration in every year_state).
// Visitors (STUDENT_GATE, src/ui/social/student.js) never see it: the server never asks them to declare.
import { h } from '../../ui/util.js';
import { isVisitor, openEnroll, openSignupOn } from '../../ui/social/student.js';
import { DECLARE_MIN_LEVEL, DEPARTMENTS, coursesForDepartment, departmentById, hexColor } from '../../../shared/academics.js';

const PENDING_TIMEOUT_MS = 8000;
const RECENT_DECLARE_MS = 2500;

const hudByApi = new WeakMap();
/** Remember the HUD (it owns the sign-in dialog) so the Character slot can offer "Enroll" without being handed it. */
export function rememberHud(api, ui) { if (api && typeof api === 'object' && ui) hudByApi.set(api, ui); }
/** Open the sign-in dialog for a visitor; false when sign-in is not available here. */
export function enrollFor(api, ui = null) {
  const hud = ui || (api && typeof api === 'object' ? hudByApi.get(api) : null) || null;
  if (!openEnroll(api, hud)) return false;
  hud?.syncModal?.();
  return true;
}
/** The net object the student gate reads (api.net is filled in after createUI; engine.net is the same object). */
export const netOf = (api, engine) => api?.net || engine?.net || null;
/** May this page offer sign-in (the visitor prompt is a button only then)? */
export const canEnroll = (net) => !!net?.features?.auth && !net?.auth?.account;

/** Pure: should the mandatory Declare window be showing right now? Never opens when the Academic Advisor NPC is active. */
export function gateShouldOpen({ state, playing, onboardActive, visitor, advisorActive = false }) {
  return !!(state && state.serverAuthoritative && state.needsDeclaration && playing && !onboardActive && !visitor && !advisorActive);
}

/** Pure: the starter card data for one department (name, college, home building, first course). */
export function gateCardData(dept) {
  const d = typeof dept === 'string' ? departmentById(dept) : dept;
  if (!d) return null;
  return {
    id: d.id,
    name: d.name,
    short: d.short,
    college: d.college,
    building: d.building,
    color: hexColor(d.color),
    starter: coursesForDepartment(d.id)[0]?.title || null,
  };
}

const FOCUSABLE = 'button:not([disabled])';

export function mountDeclareGate({ engine, api, ui, client, uiRoot, toast }) {
  const root = uiRoot || document.getElementById('ui') || document.body;
  let open = false;
  let selected = null;
  let pending = false;
  let pendingTimer = null;
  let errorText = '';
  let addedHasModal = false;
  let prevCtl = null;
  let lastDeclaredAt = -Infinity;
  let inCtl = false;
  const handled = new WeakSet();

  // ---- DOM (built once, shown/hidden) ----
  const backdrop = h('div', 'yr-gate-backdrop');
  backdrop.hidden = true;
  const modal = h('section', 'yr-gate');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'yr-gate-title');
  modal.setAttribute('aria-describedby', 'yr-gate-intro');
  modal.tabIndex = -1;

  const head = h('header', 'yr-gate-head');
  const title = h('h2', 'yr-gate-title', `Level ${DECLARE_MIN_LEVEL} Reached — Declare Your Major`);
  title.id = 'yr-gate-title';
  head.append(title, h('span', 'yr-gate-pill', 'Required'));
  const intro = h('p', 'yr-gate-intro',
    `Choose a UNR department to keep earning XP beyond Level ${DECLARE_MIN_LEVEL}. `
    + 'You can switch departments later at any department building without losing progress.');
  intro.id = 'yr-gate-intro';

  const list = h('div', 'yr-gate-list allow-scroll');
  list.setAttribute('role', 'group');
  list.setAttribute('aria-label', 'UNR departments');
  const cards = new Map();
  for (const d of DEPARTMENTS) {
    const data = gateCardData(d);
    const card = h('button', 'yr-gate-card');
    card.type = 'button';
    card.dataset.dept = data.id;
    card.setAttribute('aria-pressed', 'false');
    card.style.setProperty('--yr-accent', data.color);
    const nameRow = h('span', 'yr-gate-name');
    nameRow.append(h('span', 'yr-gate-dot'), h('strong', '', data.name), h('span', 'yr-gate-check', '✓'));
    card.append(
      nameRow,
      h('span', 'yr-gate-college', data.college),
      h('span', 'yr-gate-meta', `Home: ${data.building}`),
    );
    if (data.starter) card.append(h('span', 'yr-gate-course', `Starter course: ${data.starter}`));
    card.addEventListener('click', () => {
      if (pending) return;
      selected = data.id;
      errorText = '';
      render();
    });
    cards.set(data.id, card);
    list.append(card);
  }

  const foot = h('footer', 'yr-gate-foot');
  const status = h('p', 'yr-gate-status');
  status.setAttribute('aria-live', 'polite');
  const cta = h('button', 'yr-gate-cta', 'Choose a department');
  cta.type = 'button';
  cta.addEventListener('click', () => submit());
  foot.append(status, cta);

  modal.append(head, intro, list, foot);
  backdrop.append(modal);
  root.append(backdrop);

  // Backdrop click does nothing; keys that reach the window bubble no further (the game hears them on window).
  const stop = (e) => { e.stopPropagation(); };
  backdrop.addEventListener('keydown', stop);
  backdrop.addEventListener('keyup', stop);
  backdrop.addEventListener('keypress', stop);
  backdrop.addEventListener('pointerdown', (e) => { if (e.target === backdrop) e.preventDefault(); });
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) { e.preventDefault(); focusInside(); } });

  function focusInside() {
    const a = document.activeElement;
    if (a && modal.contains(a)) return;
    try { modal.focus({ preventScroll: true }); } catch { modal.focus?.(); }
  }

  function focusables() { return [...modal.querySelectorAll(FOCUSABLE)].filter((el) => !el.closest('[hidden]')); }

  /** Every key while the window is open (the HUD asks api.activateYearControl first; window capture is the fallback). */
  function gateKey(e) {
    if (!open) return false;
    if (handled.has(e)) return true;
    handled.add(e);
    const t = e.target;
    const inside = !!(t && typeof t.closest === 'function' && modal.contains(t));
    if (e.key === 'Escape') {
      e.preventDefault();
    } else if (e.key === 'Tab') {
      const f = focusables();
      const a = document.activeElement;
      if (!f.length) { e.preventDefault(); focusInside(); }
      else if (!a || !modal.contains(a) || a === modal) { e.preventDefault(); (e.shiftKey ? f[f.length - 1] : f[0]).focus(); }
      else if (e.shiftKey && a === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && a === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    } else if (!inside) {
      // Space, arrows, Enter aimed at the page behind: no jump, no scroll, no chat; bring the focus back in.
      if (e.key === ' ' || e.key === 'Enter' || e.key.startsWith?.('Arrow')) e.preventDefault();
      focusInside();
    } else if ((e.key === ' ' || e.key === 'Enter') && !(t.matches?.('button'))) {
      e.preventDefault();
    }
    // Native Enter/Space on a focused button inside still presses it (default action kept), but nobody else hears it.
    e.stopImmediatePropagation();
    return true;
  }
  const ctl = (e) => {
    if (open) return gateKey(e);
    if (inCtl || typeof prevCtl !== 'function') return false; // re-entrancy guard if someone chained around us
    inCtl = true;
    try { return !!prevCtl(e); } finally { inCtl = false; }
  };
  const winKey = (e) => { if (open) gateKey(e); };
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

  function hudEl() { return root.querySelector?.('.ui-hud') || document.querySelector('.ui-hud'); }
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
    if (hud) {
      hud.classList.remove('yr-has-modal');
      if (addedHasModal) hud.classList.remove('has-modal');
    }
    addedHasModal = false;
    root.classList?.remove('yr-has-modal');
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

  function submit() {
    if (!open || pending || !selected) return;
    const st = client.getState();
    if (!st.online) { render(); return; }
    errorText = '';
    if (!client.declareDepartment(selected)) {
      errorText = 'Reconnecting to server…';
      render();
      return;
    }
    setPending(true);
    render();
  }

  function render() {
    const st = client.getState();
    const offline = !st.online;
    for (const [id, card] of cards) {
      const on = id === selected;
      card.classList.toggle('is-selected', on);
      card.setAttribute('aria-pressed', on ? 'true' : 'false');
      card.disabled = pending;
    }
    const d = gateCardData(selected);
    cta.textContent = pending ? 'Declaring…' : d ? `Declare ${d.short}` : 'Choose a department';
    cta.disabled = !d || pending || offline;
    cta.classList.toggle('is-pending', pending);
    let msg = '';
    if (offline) msg = 'Reconnecting to server…';
    else if (errorText) msg = errorText;
    else if (pending && d) msg = `Declaring ${d.name}…`;
    else if (d) msg = `${d.name} · ${d.college}`;
    else msg = 'Tap a department, then confirm.';
    status.textContent = msg;
    status.classList.toggle('is-warn', offline || !!errorText);
  }

  function show() {
    if (open) return;
    open = true;
    errorText = '';
    setPending(false);
    backdrop.hidden = false;
    lockModal();
    chainControl();
    try { engine?.input?.keys?.clear?.(); engine?.input?.consumeJump?.(); } catch {}
    window.addEventListener('keydown', winKey, true);
    document.addEventListener('focusin', onFocusIn, true);
    try { document.activeElement?.blur?.(); } catch {}
    render();
    focusInside();
  }

  function hide({ declared = false, deptId = null } = {}) {
    if (!open) return;
    open = false;
    setPending(false);
    backdrop.hidden = true;
    window.removeEventListener('keydown', winKey, true);
    document.removeEventListener('focusin', onFocusIn, true);
    unchainControl();
    releaseModal();
    if (modal.contains(document.activeElement)) { try { document.activeElement.blur(); } catch {} }
    selected = null;
    if (declared) {
      lastDeclaredAt = Date.now();
      const d = departmentById(deptId || client.getState().department);
      if (d) toast?.(`Declared ${d.name} (${d.college})! XP unlocked.`);
    }
  }

  function evaluate() {
    const st = client.getState();
    const visitor = isVisitor(netOf(api, engine));
    const want = gateShouldOpen({
      state: st,
      playing: !!engine?.playing,
      onboardActive: !!api?.onboard?.active,
      visitor,
      advisorActive: !!client.advisorActive,
    });
    // year_declared arrives just before the year_state that clears needsDeclaration: do not flash the window back open
    if (want && !st.department && Date.now() - lastDeclaredAt < RECENT_DECLARE_MS) return;
    if (want) {
      if (!open) show();
      else {
        // keep the lock: the HUD's syncModal rewrites .has-modal, another module may re-set api.activateYearControl
        const hud = hudEl();
        if (hud && !hud.classList.contains('has-modal')) { hud.classList.add('has-modal'); addedHasModal = true; }
        if (hud && !hud.classList.contains('yr-has-modal')) hud.classList.add('yr-has-modal');
        chainControl();
      }
      return;
    }
    if (open) hide({ declared: !!st.department && !st.needsDeclaration });
  }

  const offs = [
    client.on('cfg', () => evaluate()),
    client.on('change', () => { if (open) render(); evaluate(); }),
    client.on('declared', (m) => {
      if (!open || !m?.deptId) return;
      hide({ declared: true, deptId: m.deptId });
    }),
    client.on('error', (m) => {
      if (!open || !pending) return;
      setPending(false);
      const msgs = {
        invalid_department: 'That department is not available. Choose another one.',
        level_required: `Declaring opens at Level ${m?.need || DECLARE_MIN_LEVEL}.`,
        visitor: openSignupOn(netOf(api, engine))
          ? 'Majors are for signed-in students: sign up or sign in to declare.'
          : 'Majors are for UNR students: enroll with your UNR e-mail.',
        rate: 'Too many tries at once. Wait a moment and try again.',
        internal: 'The campus server had a problem. Try again.',
      };
      errorText = msgs[m?.code] || 'Could not declare right now. Try again.';
      render();
    }),
  ];

  return {
    get isOpen() { return open; },
    /** true for a short while after this window closed because a major was declared (declare-ui skips its own toast) */
    get justDeclared() { return Date.now() - lastDeclaredAt < RECENT_DECLARE_MS; },
    update: evaluate,
    dispose() {
      for (const off of offs) { try { off?.(); } catch {} }
      hide();
      unchainControl();
      backdrop.remove();
    },
    _: { gateKey, select(id) { selected = id; render(); }, submit, modal, backdrop },
  };
}
