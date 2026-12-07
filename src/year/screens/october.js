// Private-only October (month 3, "The N") screen controller.
// Wraps the September controller (src/year/screens/september.js) and exposes the same hook
// interface, so screens.js needs only // @october lines. Removing them restores the exact
// September build. Screens never award progress: ticks and completion come only from year events.
import { h, noStickyFocus } from '../../ui/util.js';
import { ICONS } from '../../ui/icons.js';
import { sfmt } from './september-text.js';
import {
  CHAPTER_THREE_MONTH,
  CHAPTER_THREE_SHORT,
  OCTOBER_TICKS,
  ofmt,
  isOctState,
  isOctDone,
  isSeptDoneState,
  octSayIdForTick,
  octDoorState,
  octChecklistItems,
  octChipPlaceName,
  octYearPageRows,
} from './october-text.js';

const SAY_FADE_MS = 3600;
const SAY_HIDE_MS = 4000;

export function withOctober(sept, octOpts = {}) {
  const ctx = sept?.ctx;
  if (!ctx) return sept;
  const {
    year, dict, t, getState, isActive, isPersistent, getChapter, getDistance,
    isChecklistOpen, setChecklistOpen, isTitleCardOpen, setTitleCardOpen, setTitleDismissArmed,
    isDoneCardOpen, setDoneCardOpen, setDoneShown, isYearPageOpen, setYearPageOpen,
    isResetConfirming, setResetConfirming, shownSay, getChipSig, setChipSig, setLastBuilding,
    clearSayTimers, setSayTimers, syncChecklistUI, syncResetUI, syncModalLock, dismissTitleCard,
    renderDoors, renderChip, renderSunsetPrompt, renderChecklist, renderYearPage, focusEl, els,
  } = ctx;
  const {
    hudLayer, anchor, monthEl, sunsetBar, chipBtn, chipIcon, chipMon, chipPlace, chipDist, chipHint,
    listCard, listTitles, listUl, listSoon, listFoot, openYearBtn,
    titleCardWrap, titleCard, tcKicker, tcTitle, tcBody, sayEl,
    doneWrap, doneTitle, doneBody, doneActions, doneYearBtn,
    yearModal, yearCard, yearClose, yearList, yearSaved, resetBtn, resetYes, resetNo,
    doorYear, doorYearTitle, doorYearSub, footStorageNote,
  } = els;

  const octDict = octOpts.text && typeof octOpts.text === 'object' ? octOpts.text : null;
  const septDict = ctx.septDict || null;
  const ot = (id, vars) => ofmt(octDict, id, vars);
  const listKickerEl = listTitles?.querySelector?.('.yr-list-kicker') || null;
  const listTitleEl = listTitles?.querySelector?.('.yr-list-title') || null;

  let liveAtN = false;
  let painting = false;
  let disposed = false;
  let lastPaintSig = '';
  let lastLinesSig = '';
  let checklistDirty = false;

  hudLayer.classList.add('yr-oct-on');

  // Second chip line while the N is the destination.
  const chipFoot = h('span', 'yr-chip-foot', ot(octOpts.visit ? 'ch3.local' : 'ch3.chip.foot'));
  chipFoot.hidden = true;
  chipPlace.parentElement.append(chipFoot);

  // Paint bar inside .yr-hud-anchor (exclusive with the sunset, bell and dawn bars).
  const paintBar = h('div', 'yr-paint-bar');
  paintBar.hidden = true;
  const paintBtn = h('button', 'btn yr-paint-btn', ot('ch3.paint'));
  paintBtn.type = 'button';
  noStickyFocus(paintBtn);
  paintBtn.hidden = octOpts.allowBrush === false;
  const viewBtn = octOpts.visit && actionButton('yr-view-btn', 'ch3.view', octOpts.visit);
  paintBar.append(paintBtn);
  if (viewBtn) paintBar.append(viewBtn);
  anchor.insertBefore(paintBar, chipBtn);

  const rideBtn = h('button', 'btn yr-paint-btn yr-ride-btn', ot('oct.ride'));
  rideBtn.type = 'button';
  rideBtn.hidden = true;
  noStickyFocus(rideBtn);
  rideBtn.addEventListener('click', () => octOpts.ride?.());
  anchor.insertBefore(rideBtn, chipBtn);

  // "Start October" buttons (September completion card, September-done checklist, Your year page).
  const doneOctBtn = h('button', 'btn btn-primary yr-done-oct', ot('oct.start'));
  doneOctBtn.type = 'button';
  doneOctBtn.hidden = true;
  noStickyFocus(doneOctBtn);
  doneActions.insertBefore(doneOctBtn, doneYearBtn);

  const listOctBtn = h('button', 'btn btn-primary yr-list-oct', ot('oct.start'));
  listOctBtn.type = 'button';
  listOctBtn.hidden = true;
  noStickyFocus(listOctBtn);
  listFoot.insertBefore(listOctBtn, openYearBtn);

  const yearOctBtn = h('button', 'btn btn-primary yr-year-oct', ot('oct.start'));
  yearOctBtn.type = 'button';
  yearOctBtn.hidden = true;
  noStickyFocus(yearOctBtn);

  function hideSeptButton(root, cls) {
    const b = root?.querySelector?.(cls);
    if (b) b.hidden = true;
  }

  function closeOverlaysForStart() {
    if (isDoneCardOpen()) {
      setDoneCardOpen(false);
      doneWrap.hidden = true;
    }
    if (isChecklistOpen()) {
      setChecklistOpen(false);
      syncChecklistUI();
    }
    if (isYearPageOpen()) {
      setYearPageOpen(false);
      setResetConfirming(false);
      yearModal.hidden = true;
      syncModalLock();
    }
  }

  function handleStartOctober() {
    closeOverlaysForStart();
    octOpts.start?.();
  }

  function showingPaint() {
    const cur = getState();
    return isOctState(cur) && cur.ticks === OCTOBER_TICKS - 1 && !isOctDone(cur) && liveAtN;
  }

  function syncPaintButtons() {
    for (const b of [paintBtn, viewBtn, ...listUl.querySelectorAll('.yr-list-paint')].filter(Boolean)) {
      b.disabled = painting;
      b.setAttribute('aria-disabled', String(painting));
    }
    paintBar.setAttribute('aria-busy', String(painting));
  }

  function actionButton(className, label, action) {
    const button = h('button', 'btn yr-list-paint ' + className, ot(label));
    button.type = 'button';
    button.disabled = painting;
    button.setAttribute('aria-disabled', String(painting));
    noStickyFocus(button);
    button.addEventListener('click', () => handleAction(action));
    return button;
  }

  function handleAction(action) {
    if (painting || !showingPaint()) return;
    if (isTitleCardOpen()) dismissTitleCard();
    if (isChecklistOpen()) {
      setChecklistOpen(false);
      syncChecklistUI();
    }
    painting = true;
    syncPaintButtons();
    let result;
    try {
      result = action?.();
    } catch {
      result = false;
    }
    Promise.resolve(result).catch(() => false).then(() => {
      if (disposed) return;
      painting = false;
      syncPaintButtons();
      checklistDirty = true;
      renderPrompts(true);
      syncOpenChecklist();
    });
  }

  doneOctBtn.addEventListener('click', handleStartOctober);
  listOctBtn.addEventListener('click', handleStartOctober);
  yearOctBtn.addEventListener('click', handleStartOctober);
  paintBtn.addEventListener('click', () => handleAction(octOpts.paint));

  function readChapterLines() {
    const ch = getChapter();
    if (ch && Array.isArray(ch.lines) && ch.lines.length >= OCTOBER_TICKS) {
      const lines = ch.lines.slice(0, OCTOBER_TICKS).map(String);
      if (octOpts.visit) lines[2] = ot('ch3.view');
      return lines;
    }
    return null;
  }

  function resolveSayLine(state) {
    const ticks = state.ticks;
    if (ticks === 2 && octOpts.allowBrush === false) return ot('ch3.local');
    const ch = getChapter();
    let sayKey = null;
    if (ch && typeof ch.target === 'function') {
      try { sayKey = ch.target(ticks - 1)?.say || null; } catch { /* ignore */ }
    }
    if (!sayKey) sayKey = octSayIdForTick(ticks);
    if (typeof sayKey === 'string' && octDict && typeof octDict[sayKey] === 'string') return octDict[sayKey];
    return '';
  }

  function showSayText(line) {
    if (!line) return;
    clearSayTimers();
    sayEl.textContent = line;
    sayEl.classList.remove('is-fading');
    sayEl.hidden = false;
    const fade = setTimeout(() => sayEl.classList.add('is-fading'), SAY_FADE_MS);
    const hide = setTimeout(() => {
      sayEl.hidden = true;
      sayEl.classList.remove('is-fading');
    }, SAY_HIDE_MS);
    setSayTimers(fade, hide);
  }

  // ---- Doors
  function renderOctDoors(cur) {
    const d = octDoorState(dict, octDict, cur);
    if (!d) return sept.renderDoors(cur);
    doorYearTitle.textContent = d.title;
    doorYearSub.textContent = d.sub;
    doorYear.dataset.mode = d.mode;
    footStorageNote.hidden = isPersistent();
    return true;
  }

  function onDoorYearClick(cur) {
    if (isSeptDoneState(cur) || isOctState(cur)) {
      handleStartOctober();
      return true;
    }
    return sept.onDoorYearClick(cur);
  }

  function syncHudVisibility(active) {
    sept.syncHudVisibility(active);
    if (!active) {
      paintBar.hidden = true;
      rideBtn.hidden = true;
      lastPaintSig = '';
    }
  }

  // ---- Title card ("The N")
  function showTitleCard(state) {
    if (!isOctState(state)) return sept.showTitleCard(state);
    if (isOctDone(state)) {
      dismissTitleCard();
      return true;
    }
    const title = ot('ch3.title');
    const body = ot('ch3.body');
    titleCard.setAttribute('aria-label', title);
    tcKicker.textContent = ot('ch3.kicker');
    tcTitle.textContent = title;
    tcBody.textContent = body;
    tcBody.hidden = !body;
    setTitleCardOpen(true);
    setTitleDismissArmed(false);
    titleCardWrap.hidden = false;
    chipHint.hidden = true;
    setTimeout(() => {
      if (isTitleCardOpen()) setTitleDismissArmed(true);
    }, 60);
    return true;
  }

  // ---- Completion card
  function syncDoneCard(state) {
    if (isOctState(state)) {
      hudLayer.classList.add('yr-sept-finish');
      doneTitle.textContent = ot('ch3.done');
      doneBody.textContent = resolveSayLine(state) || ot('next.nov.soon');
      clearSayTimers();
      sayEl.hidden = true;
      doneBody.hidden = false;
      hideSeptButton(doneActions, '.yr-done-sept');
      doneOctBtn.hidden = true;
      doneYearBtn.classList.add('btn-primary');
      return;
    }
    sept.syncDoneCard(state);
    if (isSeptDoneState(state)) {
      // October is open, so the card leads to it instead of saying it opens soon.
      if (doneBody.textContent === sfmt(septDict, 'next.oct.soon')) {
        doneBody.textContent = '';
        doneBody.hidden = true;
      }
      doneOctBtn.hidden = false;
      doneYearBtn.classList.remove('btn-primary');
    } else {
      doneOctBtn.hidden = true;
    }
  }

  // ---- HUD month pill and chip ('Oct')
  function renderOctChip(force = false) {
    const cur = getState();
    if (!isActive() || !cur || !isOctState(cur)) {
      chipFoot.hidden = true;
      return sept.renderChip(force);
    }
    monthEl.textContent = CHAPTER_THREE_MONTH;
    const done = isOctDone(cur);
    const place = done ? '' : octChipPlaceName(octDict, cur);
    const dist = done ? null : getDistance();
    const sig = done ? 'oct|done' : `oct|${cur.ticks}|${place}|${dist}`;
    if (!force && sig === getChipSig()) return true;
    setChipSig(sig);

    chipFoot.hidden = done || cur.ticks !== OCTOBER_TICKS - 1;
    if (done) {
      chipIcon.innerHTML = ICONS.check;
      chipMon.textContent = '';
      chipMon.hidden = true;
      chipPlace.textContent = t('chip.done', { month: CHAPTER_THREE_MONTH });
      chipDist.textContent = '';
      chipDist.hidden = true;
      chipBtn.classList.add('is-done');
      chipBtn.setAttribute('aria-label', `${t('chip.done', { month: CHAPTER_THREE_MONTH })}. ${t('chip.open')}`);
      chipHint.hidden = true;
      return true;
    }

    chipBtn.classList.remove('is-done');
    chipIcon.innerHTML = ICONS.pin;
    const parts = t('chip').split('{place}');
    const prefix = (parts[0] || '{mon} · ').replace(/\{mon\}/g, CHAPTER_THREE_SHORT);
    const suffix = dist != null ? (parts[1] || ' · {n} m').replace(/\{n\}/g, String(dist)) : '';
    chipMon.textContent = prefix;
    chipMon.hidden = false;
    chipPlace.textContent = place;
    chipDist.textContent = suffix;
    chipDist.hidden = !suffix;
    const fullLabel = dist != null
      ? t('chip', { mon: CHAPTER_THREE_SHORT, place, n: dist })
      : `${prefix}${place}`;
    const footLabel = chipFoot.hidden ? '' : `${chipFoot.textContent} `;
    chipBtn.setAttribute('aria-label', `${fullLabel}. ${footLabel}${t('chip.open')}`);
    return true;
  }

  // ---- Paint bar
  function renderPrompts(force = false) {
    const cur = getState();
    if (!isActive() || !cur || !isOctState(cur)) {
      paintBar.hidden = true;
      lastPaintSig = '';
      return sept.renderPrompts(force);
    }
    sept.renderPrompts(force); // hides the bell and dawn bars outside September
    sunsetBar.hidden = true;
    const show = showingPaint();
    const sig = `${show}|${painting}`;
    if (force || sig !== lastPaintSig) {
      lastPaintSig = sig;
      paintBar.hidden = !show;
      syncPaintButtons();
    }
    return true;
  }

  // ---- Checklist
  function renderOctChecklist() {
    const cur = getState();
    if (!cur) return false;
    if (!isOctState(cur)) {
      const handled = sept.renderChecklist();
      if (handled && isSeptDoneState(cur)) {
        listSoon.hidden = true;
        listOctBtn.hidden = false;
      } else {
        listOctBtn.hidden = true;
      }
      return handled;
    }
    const title = ot('ch3.title');
    listCard.setAttribute('aria-label', title);
    if (listKickerEl) listKickerEl.textContent = ot('ch3.kicker');
    if (listTitleEl) listTitleEl.textContent = title;
    setLastBuilding('');
    const lines = readChapterLines();
    lastLinesSig = lines ? lines.join('\n') : '';
    checklistDirty = false;

    const items = octChecklistItems(octDict, cur, { lines });
    const showPaint = showingPaint();
    listUl.textContent = '';
    for (const item of items) {
      const li = h('li', 'yr-list-item');
      li.dataset.state = item.state;
      const row = h('div', 'yr-list-row');
      const mark = h('span', 'yr-list-mark');
      mark.setAttribute('aria-hidden', 'true');
      if (item.state === 'done') mark.innerHTML = ICONS.check;
      row.append(mark, h('span', 'yr-list-text', item.text));
      li.append(row);
      if (item.tick === OCTOBER_TICKS && showPaint) {
        const sub = h('div', 'yr-list-paint-row');
        if (octOpts.allowBrush !== false) sub.append(actionButton('yr-brush', 'ch3.paint', octOpts.paint));
        if (octOpts.visit) sub.append(actionButton('yr-view-btn', 'ch3.view', octOpts.visit));
        li.append(sub);
      }
      listUl.append(li);
    }
    hideSeptButton(listFoot, '.yr-list-sept');
    listOctBtn.hidden = true;
    listSoon.textContent = ot('next.nov.soon');
    listSoon.hidden = !isOctDone(cur);
    return true;
  }

  function afterAugustChecklist() {
    sept.afterAugustChecklist();
    listOctBtn.hidden = true;
  }

  // ---- Your year page
  function renderOctYearPage() {
    const cur = year?.state ?? getState();
    const rows = octYearPageRows(dict, septDict, octDict, cur);
    yearOctBtn.hidden = true;
    if (yearOctBtn.parentElement) yearOctBtn.remove();
    if (!rows) return sept.renderYearPage();
    yearList.textContent = '';
    for (const row of rows) {
      const li = h('li', 'yr-year-row');
      li.dataset.status = row.status;
      const badge = h('span', 'yr-year-mark');
      badge.setAttribute('aria-hidden', 'true');
      if (row.status === 'done') badge.innerHTML = ICONS.check;
      li.append(badge, h('span', 'yr-year-text', row.text));
      if (row.status === 'ready') {
        yearOctBtn.hidden = false;
        li.append(yearOctBtn);
      }
      yearList.append(li);
    }
    yearSaved.textContent = isPersistent() ? t('year.saved') : t('off.storage');
    syncResetUI();
    return true;
  }

  function onYearPageTab(e) {
    if (yearOctBtn.hidden || !yearCard.contains(yearOctBtn)) return sept.onYearPageTab(e);
    const controls = isResetConfirming()
      ? [yearClose, yearOctBtn, resetYes, resetNo]
      : [yearClose, yearOctBtn, resetBtn];
    const i = controls.indexOf(document.activeElement);
    const step = e.shiftKey ? -1 : 1;
    const next = i < 0 ? 0 : (i + step + controls.length) % controls.length;
    e.preventDefault();
    e.stopImmediatePropagation();
    focusEl(controls[next]);
    return true;
  }

  // ---- Lifecycle
  function resetLive() {
    liveAtN = false;
    lastPaintSig = '';
    lastLinesSig = '';
    checklistDirty = false;
  }

  function onChapter(state) {
    sept.onChapter(state);
    resetLive();
    const oct = isOctState(state);
    rideBtn.hidden = true;
    hudLayer.classList.toggle('yr-oct-chapter', oct);
    chipFoot.hidden = true;
    paintBar.hidden = true;
    if (oct) setDoneShown(isOctDone(state));
  }

  function onTick(state) {
    if (!isOctState(state)) return sept.onTick(state);
    const ticks = state.ticks;
    if (ticks >= OCTOBER_TICKS) liveAtN = false;
    if (ticks >= 1 && ticks <= OCTOBER_TICKS && !shownSay.has(ticks)) {
      shownSay.add(ticks);
      // The final line belongs to the completion card.
      if (ticks < OCTOBER_TICKS) showSayText(resolveSayLine(state));
    }
    renderDoors();
    renderChip(true);
    renderSunsetPrompt(true);
    if (isChecklistOpen()) renderChecklist();
    if (isYearPageOpen()) renderYearPage();
    return true;
  }

  function onReset() {
    rideBtn.hidden = true;
    sept.onReset();
    resetLive();
    painting = false;
    paintBar.hidden = true;
    chipFoot.hidden = true;
    doneOctBtn.hidden = true;
    listOctBtn.hidden = true;
    yearOctBtn.hidden = true;
    if (yearOctBtn.parentElement) yearOctBtn.remove();
    hudLayer.classList.remove('yr-oct-chapter');
  }

  function update(info) {
    rideBtn.hidden = !(isActive() && octOpts.canRide?.());
    const septChanged = sept.update(info);
    const cur = getState();
    if (!isOctState(cur)) {
      if (liveAtN) {
        liveAtN = false;
        checklistDirty = true;
      }
      return septChanged;
    }
    const nextAtN = cur.ticks === OCTOBER_TICKS - 1 && !isOctDone(cur) && !!info.atN;
    const lines = readChapterLines();
    const linesSig = lines ? lines.join('\n') : '';
    const changed = nextAtN !== liveAtN || linesSig !== lastLinesSig;
    liveAtN = nextAtN;
    if (changed) checklistDirty = true;
    return changed;
  }

  function syncOpenChecklist() {
    sept.syncOpenChecklist();
    if (isChecklistOpen() && checklistDirty) renderChecklist();
  }

  function dispose() {
    disposed = true;
    chipFoot.remove();
    paintBar.remove();
    rideBtn.remove();
    doneOctBtn.remove();
    listOctBtn.remove();
    yearOctBtn.remove();
    hudLayer.classList.remove('yr-oct-on', 'yr-oct-chapter');
    sept.dispose();
  }

  return {
    ctx,
    isSept: (state) => sept.isSept(state) || isOctState(state),
    isChapterDone: (state) => (isOctState(state) ? isOctDone(state) : sept.isChapterDone(state)),
    resolveBuilding: (state) => (isOctState(state) ? '' : sept.resolveBuilding(state)),
    resolveCurrentPlace: (state) => (isOctState(state) ? octChipPlaceName(octDict, state) : sept.resolveCurrentPlace(state)),
    renderDoors: renderOctDoors,
    onDoorYearClick,
    syncHudVisibility,
    showTitleCard,
    syncDoneCard,
    renderChip: renderOctChip,
    renderPrompts,
    renderChecklist: renderOctChecklist,
    afterAugustChecklist,
    renderYearPage: renderOctYearPage,
    onYearPageTab,
    onChapter,
    onTick,
    onReset,
    update,
    syncOpenChecklist,
    dispose,
  };
}
