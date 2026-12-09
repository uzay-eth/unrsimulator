// NPC dialogue panel, the talk hint / Talk button, and toasts. All text goes in as textContent.
import { h } from './util.js';
import { ICONS } from './icons.js';

// While the onboarding tutorial is active, non-onboarding toasts are dropped (the tutorial card and the
// finish toast carry the session); opts.onboarding / opts.force always pass. Pure enough to unit-test in Node.
export function toastGateOpen(api, opts = null) {
  if (opts?.onboarding === true || opts?.force === true) return true;
  if (api?.onboard?.tutorial?.active) return false;
  if (typeof document !== 'undefined' && document.querySelector?.('.unr-ui.onb-tut-active')) return false;
  return true;
}

export function createDialogue(api, { onChange }) {
  // ---- dialogue panel
  const root = h('div', 'dlg'); root.hidden = true;
  const card = h('div', 'dlg-card'); card.setAttribute('role', 'dialog'); card.setAttribute('aria-live', 'polite');
  const head = h('div', 'dlg-head');
  const nameEl = h('span', 'dlg-name'); const roleEl = h('span', 'dlg-role');
  const x = h('button', 'dlg-x'); x.type = 'button'; x.innerHTML = ICONS.close; x.setAttribute('aria-label', 'Close');
  head.append(nameEl, roleEl, x);
  const text = h('p', 'dlg-text');
  const foot = h('div', 'dlg-foot');
  const dots = h('div', 'dlg-dots');
  const next = h('button', 'btn btn-primary btn-sm dlg-next'); next.type = 'button';
  const keyHint = h('span', 'dlg-keyhint');
  let actionBtn = null;
  foot.append(dots, keyHint, next);
  card.append(head, text, foot);
  root.appendChild(card);

  let lines = [], idx = 0, startX = 0, startZ = 0, npcKey = '';
  const resume = new Map();
  const isOpen = () => !root.hidden;

  function renderLine() {
    text.textContent = lines[idx] || '';
    text.classList.remove('swap'); void text.offsetWidth; text.classList.add('swap');
    dots.textContent = '';
    for (let i = 0; i < lines.length; i++) dots.append(h('i', i === idx ? 'is-on' : ''));
    const last = idx >= lines.length - 1;
    next.textContent = last ? 'Done' : 'Next';
    keyHint.textContent = api.isMobile ? '' : (last ? 'Enter, Space, or Esc' : 'Enter or Space');
  }
  function clearAction() { actionBtn?.remove(); actionBtn = null; }
  function setAction(action) {
    clearAction();
    if (!action || typeof action.label !== 'string' || !action.label) return;
    actionBtn = h('button', 'btn btn-sm dlg-duel', action.label);
    actionBtn.type = 'button';
    actionBtn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); action.run?.(); });
    foot.insertBefore(actionBtn, next);
  }
  function open(npc) {
    if (!npc) return;
    const ls = (Array.isArray(npc.lines) ? npc.lines : []).filter((l) => typeof l === 'string' && l.trim());
    lines = ls.length ? ls : ['...'];
    npcKey = String(npc.id || npc.name || '');
    const saved = resume.get(npcKey);
    idx = Number.isInteger(saved) && saved >= 0 && saved < lines.length ? saved : 0;
    nameEl.textContent = String(npc.name || '');
    roleEl.textContent = npc.role ? String(npc.role) : '';
    roleEl.hidden = !npc.role;
    setAction(npc.action);
    const p = api.getPlayer && api.getPlayer(); startX = p ? p.x : 0; startZ = p ? p.z : 0;
    const was = isOpen();
    root.hidden = false;
    renderLine();
    if (!was && onChange) onChange();
  }
  function close(reason) {
    if (!isOpen()) return;
    if (reason === 'done') resume.delete(npcKey);
    else if (npcKey) resume.set(npcKey, idx);
    clearAction();
    root.hidden = true;
    if (onChange) onChange();
  }
  function mountedNow() {
    const p = api.getPlayer?.();
    return !!p && (p.mode === 'broom' || p.mode === 'horse' || p.mode === 'bike');
  }
  function advance() {
    if (!isOpen() || mountedNow()) return;
    if (idx >= lines.length - 1) close('done');
    else { idx++; if (npcKey) resume.set(npcKey, idx); renderLine(); }
  }
  next.addEventListener('click', advance);
  x.addEventListener('click', close);
  card.addEventListener('click', (e) => { if (e.target === card || e.target === text) advance(); });
  card.addEventListener('pointerdown', (e) => e.stopPropagation());

  // ---- talk hint (desktop: a line of text; phones: a Talk button)
  const hint = h('div', 'talk-hint'); hint.hidden = true;
  const hintText = h('span', 'talk-hint-text');
  const talkBtn = h('button', 'talk-btn'); talkBtn.type = 'button'; talkBtn.setAttribute('aria-label', 'Talk');
  talkBtn.innerHTML = ICONS.talk + '<span class="talk-btn-label">Talk</span>';
  hint.append(hintText, talkBtn);
  const doTalk = () => { if (typeof api.talk === 'function') api.talk(); else if (api.input && typeof api.input.talk === 'function') api.input.talk(); };
  talkBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); });
  talkBtn.addEventListener('click', (e) => { e.stopPropagation(); doTalk(); talkBtn.blur(); });
  hintText.addEventListener('click', () => { doTalk(); });
  let hintValue = null;
  function setTalkHint(t) {
    const v = t ? String(t) : null;
    if (v === hintValue) return;
    hintValue = v;
    hint.hidden = !v;
    hintText.textContent = v || '';
  }

  // ---- toast
  const toast = h('div', 'toast'); toast.hidden = true; toast.setAttribute('role', 'status'); toast.setAttribute('aria-live', 'polite');
  let toastTimer = 0;
  function showToast(t, opts = null) {
    if (!t) return;
    if (!toastGateOpen(api, opts)) return; // tutorial running: only onboarding/forced toasts show
    toast.textContent = String(t);
    toast.dataset.onboarding = (opts?.onboarding === true || opts?.force === true) ? '1' : '';
    toast.hidden = false; toast.classList.remove('show'); void toast.offsetWidth; toast.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { toast.hidden = true; toast.dataset.onboarding = ''; }, 3600);
  }

  return {
    els: [root, hint, toast],
    get isOpen() { return isOpen(); },
    open, close, advance, setTalkHint, showToast,
    get hasHint() { return !!hintValue; },
    /** called every frame: close when the player has walked away from where the talk started */
    update() {
      if (!isOpen()) return;
      const p = api.getPlayer && api.getPlayer();
      if (p && Math.hypot(p.x - startX, p.z - startZ) > 9) close('away');
    },
  };
}
