// The ECON corner of the HUD: the open study tasks (up to 3, a claimed one is replaced at once), once the player has a major; plus the small "Next" dialogue at a
// task place. Declaring is not here: the Level-5 Declare Your Major window (src/year/academics/declare-gate.js, #334)
// is the only Declare screen. ECON shows nothing about declaring; its degree plan and tasks come with the next
// econ_state after that window's declaration. While that window or a class mini-game shows, the dock and the
// dialogue step aside (layers.js modalShowing), and so they do while another HUD card has their spot (layers.js
// hudBusy: the "Active quest" note, the Quest Complete card, the onboarding tutorial, a duel, a duel invite, the Land
// bar); they are back once it is gone. Placement is CSS only, never measured (econ.css "the ECON HUD slots"): the card
// stands in the ECON column (.econ-col, with the Joe's Market prompt under it in the flow, so the two never meet) and
// the dialogue in that column's slot (the card gives way to it there); the slot is fixed per HUD regime and moves only
// by classes, media queries and the DOM state (a quest tracker, the Advisor's line, the Help pill showing). Who gives way when two cannot both show is one fixed
// order (layers.js): a modal or a busy card, then the Next dialogue, then the card and the prompt.
import { h } from '../ui/util.js';
import { guideToPlace } from '../year/academics/declare-ui.js';
import { dockGivesWay, hudBusy, modalShowing } from './layers.js';
import { placeIndex, taskAtPlayer } from './model.js';
import { money } from './money.js';
import * as ECON from '../../shared/econ.js';

// the paid bonus of the first study tasks of each Reno day (v3 D2): Wolf Bucks and XP on top of the chest
const BONUS_PER_DAY = Number.isInteger(ECON.TASK_BONUS_PER_DAY) ? ECON.TASK_BONUS_PER_DAY : 3;
const BONUS_SILVER = ECON.TASK_REWARD?.silver ?? 25, BONUS_XP = ECON.TASK_REWARD?.xp ?? 20;

const TASKS_FOLD_KEY = 'unr-sim.econ.tasks-folded';
const readFlag = (k, storage) => { try { return (storage ?? globalThis.localStorage)?.getItem(k) === '1'; } catch { return false; } };
const writeFlag = (k, v, storage) => { try { (storage ?? globalThis.localStorage)?.setItem(k, v ? '1' : '0'); } catch {} };

export function createDock({ api, ui, engine, client, year, doc = document, win = globalThis.window, storage, toast = () => {}, isCompact = null, blocked = () => modalShowing(doc),
  busy = () => hudBusy(doc), onDlg = null } = {}) {
  // the ECON column (econ.css): the study-tasks card, then the Joe's Market prompt (market-install.js puts it here)
  const col = h('div', 'econ-col');
  const el = h('div', 'econ-dock');
  el.hidden = true;
  col.append(el);
  const dlg = h('div', 'econ-task-dlg');
  dlg.hidden = true;
  dlg.setAttribute('role', 'dialog');
  dlg.setAttribute('aria-live', 'polite');
  col.prepend(dlg); // the slot's first part (econ.css "the ECON HUD slot")
  let mode = null; // 'tasks' | null
  let tasksFolded = readFlag(TASKS_FOLD_KEY, storage);
  let sig = '';
  let dlgTask = null; // the task the Next dialogue is showing (taskId)
  let places = null;

  const yearState = () => (year && typeof year.getState === 'function' ? year.getState() : null);
  const world = () => engine?.world || api?.world || null;
  const placeIdx = () => places || (places = placeIndex(world(), api?.places));

  // ---- Study tasks
  function guideTask(t) {
    const res = guideToPlace(api, ui, world(), { id: `econ-task:${t.taskId}`, place: t.place, title: t.text });
    if (!res) toast(`${t.place} is not on the map yet.`);
    return res;
  }
  function renderTasks(st) {
    el.replaceChildren();
    const box = h('div', 'econ-tasks' + (tasksFolded ? ' is-folded' : ''));
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', 'Study tasks');
    const tasks = st.tasks || [];
    const head = h('button', 'econ-tasks-head');
    head.type = 'button';
    head.setAttribute('aria-expanded', String(!tasksFolded));
    head.append(h('strong', '', 'Study tasks'), h('span', 'econ-tasks-n', tasks.length ? String(tasks.length) : ''));
    head.addEventListener('click', () => { tasksFolded = !tasksFolded; writeFlag(TASKS_FOLD_KEY, tasksFolded, storage); sig = ''; refresh(); });
    box.append(head);
    if (!tasksFolded) {
      const enrolled = (st.enrol || []).length > 0;
      if (!tasks.length) box.append(h('p', 'econ-tasks-empty', enrolled ? 'New study tasks are on their way.' : 'Enrol in a course to get study tasks'));
      for (const t of tasks) {
        const b = h('button', 'econ-task');
        b.type = 'button';
        b.setAttribute('data-task-id', String(t.taskId));
        b.append(h('span', 'econ-task-mark', ''), h('span', 'econ-task-t', t.text), h('small', 'econ-task-p', t.place));
        b.addEventListener('click', () => guideTask(t));
        box.append(b);
      }
      // the paid bonus left this Reno day: every claim gives a Book Chest, the first few also Wolf Bucks and XP
      if (tasks.length || enrolled) {
        const left = Math.min(BONUS_PER_DAY, st.caps?.bonusLeft ?? 0);
        const bonus = h('small', 'econ-tasks-bonus', `Bonus today: ${left} of ${BONUS_PER_DAY}`);
        bonus.title = `Every study task gives a Book Chest. The first ${BONUS_PER_DAY} of each Reno day also give ${money(BONUS_SILVER)} and ${BONUS_XP} XP.`;
        box.append(bonus);
      }
    }
    el.append(box);
  }

  // ---- the Next dialogue at a task place (never advances by itself)
  function showDlg(t) {
    if (dlgTask === t.taskId && !dlg.hidden) return;
    dlgTask = t.taskId;
    dlg.replaceChildren();
    dlg.append(h('small', 'econ-dlg-k', `Study task · ${t.place}`), h('p', 'econ-dlg-text', `“${t.text}”`));
    const next = h('button', 'econ-btn econ-next', 'Next');
    next.type = 'button';
    next.addEventListener('click', () => {
      if (client.isBusy('task:' + t.taskId) || waitMs() > 0) return;
      if (!client.canAct) { toast('Not connected to the campus server right now.'); return; }
      client.task(t.taskId);
      syncNext();
    });
    dlg.append(next);
    const came = dlg.hidden;
    dlg.hidden = false;
    if (came) onDlg?.(); // the Joe prompt gives way to it on a phone (market-install.js momentTaken): now, not a tick later
    syncNext();
  }
  const waitMs = () => (typeof client.taskWaitMs === 'function' ? client.taskWaitMs() : 0);
  /**
   * Next is disabled while the client holds this task's econ_task unanswered (dropped = enabled again), and while the
   * 20 s between two claims runs: then it counts down, "Next in 12 s" (caps.taskReadyAt, or a task_too_soon's retryMs).
   */
  function syncNext() {
    const btn = dlg.querySelector?.('.econ-next');
    if (!btn) return;
    const wait = waitMs();
    btn.disabled = wait > 0 || (dlgTask != null && client.isBusy('task:' + dlgTask));
    const label = wait > 0 ? `Next in ${Math.ceil(wait / 1000)} s` : 'Next';
    if (btn.textContent !== label) btn.textContent = label;
  }
  // another holder (client.js resetIdentity): its Next dialogue goes, the card repaints from no state, and a map pin
  // to one of its tasks is cleared (guideToPlace's pin id is quest:econ-task:<taskId>)
  function onHolder() {
    hideDlg();
    sig = '';
    try { if (String(api?.guide?.getPin?.()?.id || '').startsWith('quest:econ-task:')) api.guide.clearPin?.(); } catch {}
    refresh();
  }
  const offPending = [client.on?.('pending', syncNext), client.on?.('offline', syncNext), client.on?.('state', syncNext), client.on?.('holder', onHolder)];
  function hideDlg() { const went = !dlg.hidden; dlg.hidden = true; dlgTask = null; if (went) onDlg?.(); }
  /**
   * The card's give-way rule once more, after another ECON HUD part changed in this frame (the Joe prompt came or went,
   * install.js): the card never shows for a tick between the two.
   */
  function settle() {
    if (!mode) return;
    el.hidden = givesWay();
  }

  /**
   * Study tasks only for a declared student with ECON on; never while the Declare window or a class game shows
   * (blocked), nor while another HUD card has the dock's spot (busy, layers.js hudBusy): back once it is gone.
   */
  function wantMode() {
    if (!client.active || blocked() || busy()) return null;
    const st = client.state;
    if (st && st.student !== false && yearState()?.department) return 'tasks';
    return null;
  }
  // the phone's stacked column (a compact touch HUD); a compact desktop keeps ECON in the right column, clear of the bar
  const phoneUi = (root) => !!root?.classList.contains('compact') && root.classList.contains('is-mobile');
  const compactNow = () => (typeof isCompact === 'function' ? !!isCompact() : phoneUi(doc.querySelector?.('.ui-hud')?.closest?.('.unr-ui')));
  /** The card only (not the Next dialogue) gives way: to its own dialogue on every screen, on a phone also to the
   *  building bar (layers.js). */
  const givesWay = () => dockGivesWay({ doc, compact: compactNow() });
  function refresh() {
    const m = wantMode();
    const st = client.state;
    const key = m === 'tasks' ? `t|${tasksFolded}|${JSON.stringify(st?.tasks)}|${st?.caps?.bonusLeft}|${(st?.enrol || []).length}` : '-';
    mode = m;
    el.classList.toggle('is-tasks', m === 'tasks');
    el.hidden = !m || givesWay();
    if (m !== 'tasks') hideDlg();
    if (key === sig) return;
    sig = key;
    if (m === 'tasks') renderTasks(st);
    else el.replaceChildren();
  }

  function onResult(res) {
    if (res?.action?.t !== 'econ_task') return;
    syncNext();
    if (res.ok) hideDlg();
  }

  // ---- placement: in the HUD; where is CSS's (econ.css), nothing here measures a box
  const hudRoot = () => doc.querySelector?.('.ui-hud');
  function mount() {
    const root = hudRoot();
    if (!root) return null;
    if (col.parentNode !== root) root.append(col);
    if (dlg.parentNode !== col) col.prepend(dlg); // the slot's first part (econ.css): the card and the prompt give way to it
    return root;
  }

  let acc = 0;
  function update(dt) {
    acc += dt;
    if (acc < 0.25) return;
    acc = 0;
    mount();
    refresh();
    syncNext(); // a busy window (BUSY_MS) that ran out enables Next again
    // the Next dialogue: only while standing at an open task's place (display only; the server checks for real)
    if (mode === 'tasks' && client.state) {
      const p = typeof api?.getPlayer === 'function' ? api.getPlayer() : engine?.player;
      const t = taskAtPlayer(client.state.tasks, placeIdx(), p);
      if (t) showDlg(t);
      else hideDlg();
    } else hideDlg();
    // the card gives way to the dialogue (dockGivesWay): decided now, not a tick later
    if (mode) el.hidden = givesWay();
  }

  return {
    el,
    col,
    dlg,
    mount,
    get mode() { return mode; },
    refresh,
    update,
    settle,
    onResult,
    guideTask,
    showDlg,
    dispose() { for (const off of offPending) { try { off?.(); } catch {} } col.remove?.(); dlg.remove?.(); },
  };
}
