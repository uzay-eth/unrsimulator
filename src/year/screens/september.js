// Private-only September (month 2, "Up at dawn") screen controller.
// Plugs into src/year/screens/screens.js exclusively through // @september hook lines,
// so removing marked lines recovers exact main bytes when September is disabled.
import { h, noStickyFocus } from '../../ui/util.js';
import { ICONS } from '../../ui/icons.js';
import { CHAPTER_ONE_MONTH, formatMinutesToSunset } from './text.js';
import {
  CHAPTER_TWO_MONTH,
  CHAPTER_TWO_SHORT,
  SEPTEMBER_TICKS,
  sfmt,
  isSeptState,
  isAugustDone,
  isSeptDone,
  isChapterDone,
  septSayIdForTick,
  formatBellSeconds,
  formatBellClock,
  septDoorState,
  septChecklistItems,
  septYearPageRows,
  septChipPlaceName,
} from './september-text.js';

const SAY_FADE_MS = 3600;
const SAY_HIDE_MS = 4000;

export function createSeptember(septOpts, ctx) {
  const {
    year,
    dict,
    t,
    collegeList,
    getState,
    isActive,
    isPersistent,
    getChapter,
    getDistance,
    isChecklistOpen,
    setChecklistOpen,
    isTitleCardOpen,
    setTitleCardOpen,
    setTitleDismissArmed,
    isDoneCardOpen,
    setDoneCardOpen,
    setDoneShown,
    isYearPageOpen,
    setYearPageOpen,
    isResetConfirming,
    setResetConfirming,
    shownSay,
    getChipSig,
    setChipSig,
    setLastBuilding,
    clearSayTimers,
    setSayTimers,
    syncChecklistUI,
    syncResetUI,
    syncModalLock,
    dismissTitleCard,
    renderDoors,
    renderChip,
    renderSunsetPrompt,
    renderChecklist,
    renderYearPage,
    focusEl,
    els,
  } = ctx;

  const {
    hudLayer,
    anchor,
    monthEl,
    sunsetBar,
    chipBtn,
    chipIcon,
    chipMon,
    chipPlace,
    chipDist,
    chipHint,
    listCard,
    listTitles,
    listUl,
    listSoon,
    listFoot,
    openYearBtn,
    titleCardWrap,
    titleCard,
    tcKicker,
    tcTitle,
    tcBody,
    sayEl,
    doneWrap,
    doneTitle,
    doneBody,
    doneActions,
    doneYearBtn,
    yearModal,
    yearCard,
    yearClose,
    yearList,
    yearSaved,
    resetBtn,
    resetYes,
    resetNo,
    doorYear,
    doorYearTitle,
    doorYearSub,
    footStorageNote,
  } = els;

  const listKickerEl = listTitles?.querySelector?.('.yr-list-kicker') || null;
  const listTitleEl = listTitles?.querySelector?.('.yr-list-title') || null;
  const septDict = septOpts?.text && typeof septOpts.text === 'object' ? septOpts.text : null;
  const st = (id, vars) => sfmt(septDict, id, vars);
  const getFact = () => (typeof septOpts?.fact === 'string' ? septOpts.fact.trim() : '');

  let liveBellSeconds = null;
  let liveAtPark = false;
  let liveDawnMinutes = null;
  let lastBellSig = '';
  let lastDawnSig = '';
  let lastLinesSig = '';
  let checklistDirty = false;
  let retryingBell = false;

  // Scope opaque-backing and September layout rules to enabled instances only.
  hudLayer.classList.add('yr-sept-on');
  yearModal.classList.add('yr-sept-on');
  if (isChapterDone(getState())) setDoneShown(true);

  const chipRide = h('span', 'yr-chip-ride', st(septOpts.broomEnabled ? 'ch2.chip.ride' : 'ch2.chip.groundRide'));
  chipRide.hidden = true;
  chipPlace.parentElement.append(chipRide);

  // ---- Action bars inside .yr-hud-anchor (mutually exclusive with .yr-sunset-bar)
  const bellBar = h('div', 'yr-bell-bar');
  bellBar.hidden = true;
  const bellCountdownEl = h('span', 'yr-bell-time');
  const bellMissedEl = h('span', 'yr-bell-missed');
  bellMissedEl.setAttribute('role', 'status');
  bellMissedEl.setAttribute('aria-live', 'polite');
  bellMissedEl.hidden = true;
  const bellRetryBtn = h('button', 'btn yr-bell-retry', st('ch2.bell.retry'));
  bellRetryBtn.type = 'button';
  bellRetryBtn.hidden = true;
  noStickyFocus(bellRetryBtn);
  bellBar.append(bellCountdownEl, bellMissedEl, bellRetryBtn);

  const dawnBar = h('div', 'yr-dawn-bar');
  dawnBar.hidden = true;
  const dawnWaitEl = h('span', 'yr-dawn-wait');
  dawnWaitEl.hidden = true;
  const dawnSkipBtn = h('button', 'btn yr-dawn-btn', st('ch2.t3.skip'));
  dawnSkipBtn.type = 'button';
  noStickyFocus(dawnSkipBtn);
  dawnBar.append(dawnWaitEl, dawnSkipBtn);

  anchor.insertBefore(bellBar, chipBtn);
  anchor.insertBefore(dawnBar, chipBtn);

  // ---- "Start September" buttons (August completion card, post-August checklist, Your year page)
  const doneSeptBtn = h('button', 'btn btn-primary yr-done-sept', st('sept.start'));
  doneSeptBtn.type = 'button';
  doneSeptBtn.hidden = true;
  noStickyFocus(doneSeptBtn);
  doneActions.insertBefore(doneSeptBtn, doneYearBtn);

  const listSeptBtn = h('button', 'btn btn-primary yr-list-sept', st('sept.start'));
  listSeptBtn.type = 'button';
  listSeptBtn.hidden = true;
  noStickyFocus(listSeptBtn);
  listFoot.insertBefore(listSeptBtn, openYearBtn);

  const yearSeptBtn = h('button', 'btn btn-primary yr-year-sept', st('sept.start'));
  yearSeptBtn.type = 'button';
  yearSeptBtn.hidden = true;
  noStickyFocus(yearSeptBtn);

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

  function handleStartSeptember() {
    closeOverlaysForStart();
    septOpts?.start?.();
  }

  function handleRetryBell() {
    if (isTitleCardOpen()) dismissTitleCard();
    if (isChecklistOpen()) {
      setChecklistOpen(false);
      syncChecklistUI();
    }
    liveBellSeconds = null;
    lastBellSig = '';
    checklistDirty = true;
    renderPrompts(true);
    retryingBell = true;
    try {
      septOpts?.retryBell?.();
    } finally {
      retryingBell = false;
    }
  }

  function handleSkipDawn() {
    if (!waitingAtPark()) return;
    septOpts?.skipDawn?.();
  }

  doneSeptBtn.addEventListener('click', handleStartSeptember);
  listSeptBtn.addEventListener('click', handleStartSeptember);
  yearSeptBtn.addEventListener('click', handleStartSeptember);
  bellRetryBtn.addEventListener('click', handleRetryBell);
  dawnSkipBtn.addEventListener('click', handleSkipDawn);

  function readChapterLines() {
    const ch = getChapter();
    if (ch && Array.isArray(ch.lines) && ch.lines.length >= SEPTEMBER_TICKS) {
      return ch.lines.slice(0, SEPTEMBER_TICKS).map((line) => String(line ?? ''));
    }
    return null;
  }

  function resolveBuilding(state) {
    const ch = getChapter();
    if (ch && typeof ch.target === 'function') {
      try {
        const t0 = ch.target(0);
        if (t0 && (t0.building || t0.label)) return String(t0.building || t0.label);
      } catch { /* ignore */ }
    }
    const c = collegeList.find((x) => x.id === state?.college);
    return (c && c.building) || '';
  }

  function resolveCurrentPlace(state) {
    const building = state.ticks === 0 ? resolveBuilding(state) : '';
    return septChipPlaceName(septDict, state, { building, colleges: collegeList });
  }

  function waitingAtPark() {
    const cur = getState();
    return isSeptState(cur) && cur.ticks === 2 && !isSeptDone(cur) && liveAtPark;
  }

  function showingBell() {
    const cur = getState();
    return isSeptState(cur) && cur.ticks === 0 && !isSeptDone(cur) && liveBellSeconds !== null;
  }

  function dawnWaitLine() {
    if (liveDawnMinutes === null || liveDawnMinutes <= 0) return '';
    return st('ch2.t3.wait', { m: liveDawnMinutes });
  }

  function restoreAugustHeaders() {
    monthEl.textContent = CHAPTER_ONE_MONTH;
    titleCard.setAttribute('aria-label', t('ch1.title'));
    tcKicker.textContent = t('ch1.kicker');
    tcTitle.textContent = t('ch1.title');
    tcBody.hidden = false;
    listCard.setAttribute('aria-label', t('ch1.title'));
    if (listKickerEl) listKickerEl.textContent = t('ch1.kicker');
    if (listTitleEl) listTitleEl.textContent = t('ch1.title');
  }

  function showSayText(line) {
    if (!line) return;
    clearSayTimers();
    sayEl.textContent = line;
    sayEl.classList.remove('is-fading');
    sayEl.hidden = false;
    const fade = setTimeout(() => {
      sayEl.classList.add('is-fading');
    }, SAY_FADE_MS);
    const hide = setTimeout(() => {
      sayEl.hidden = true;
      sayEl.classList.remove('is-fading');
    }, SAY_HIDE_MS);
    setSayTimers(fade, hide);
  }

  // ---- Hook 1: Title screen doors
  function renderSeptDoors(cur) {
    const d = septDoorState(dict, septDict, cur);
    if (!d) return false;
    doorYearTitle.textContent = d.title;
    doorYearSub.textContent = d.sub;
    doorYear.dataset.mode = d.mode;
    footStorageNote.hidden = isPersistent();
    return true;
  }

  function onDoorYearClick(cur) {
    if (!cur) return false;
    if (isAugustDone(cur) || isSeptState(cur)) {
      handleStartSeptember();
      return true;
    }
    return false;
  }

  // ---- Hook 2: HUD visibility
  function syncHudVisibility(active) {
    if (!active) {
      bellBar.hidden = true;
      dawnBar.hidden = true;
      lastBellSig = '';
      lastDawnSig = '';
    }
  }

  // ---- Hook 3: Chapter title card ("Up at dawn")
  function showTitleCard(state) {
    if (!isSeptState(state)) {
      restoreAugustHeaders();
      return false;
    }
    if (isSeptDone(state) || retryingBell) {
      dismissTitleCard();
      return true;
    }
    const title = st('ch2.title');
    const body = st('ch2.body') || getFact();
    titleCard.setAttribute('aria-label', title);
    tcKicker.textContent = st('ch2.kicker');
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

  // ---- Hook 4: Completion card (August done -> Start September; September done -> That's September.)
  function syncDoneCard(state) {
    if (isSeptState(state)) {
      hudLayer.classList.add('yr-sept-finish');
      doneTitle.textContent = st('ch2.done');
      doneBody.textContent = resolveSayLine(state) || st('next.oct.soon');
      clearSayTimers();
      sayEl.hidden = true;
      doneBody.hidden = false;
      doneSeptBtn.hidden = true;
      doneYearBtn.classList.add('btn-primary');
      return;
    }
    doneTitle.textContent = t('ch1.done');
    doneBody.textContent = '';
    doneBody.hidden = true;
    doneSeptBtn.hidden = false;
    doneYearBtn.classList.remove('btn-primary');
  }

  // ---- Hook 5: HUD month pill & chip ('Sep')
  function renderSeptChip(force = false) {
    const cur = getState();
    if (!isActive() || !cur) return false;
    if (!isSeptState(cur)) {
      monthEl.textContent = CHAPTER_ONE_MONTH;
      return false;
    }
    monthEl.textContent = CHAPTER_TWO_MONTH;
    const done = isSeptDone(cur);
    const place = done ? '' : resolveCurrentPlace(cur);
    const dist = done ? null : getDistance();
    const sig = done ? 'sept|done' : `sept|${cur.ticks}|${place}|${dist}`;
    if (!force && sig === getChipSig()) return true;
    setChipSig(sig);

    chipRide.hidden = done || cur.ticks !== 2;
    if (done) {
      chipIcon.innerHTML = ICONS.check;
      chipMon.textContent = '';
      chipMon.hidden = true;
      chipPlace.textContent = t('chip.done', { month: CHAPTER_TWO_MONTH });
      chipDist.textContent = '';
      chipDist.hidden = true;
      chipBtn.classList.add('is-done');
      chipBtn.setAttribute('aria-label', `${t('chip.done', { month: CHAPTER_TWO_MONTH })}. ${t('chip.open')}`);
      chipHint.hidden = true;
      return true;
    }

    chipBtn.classList.remove('is-done');
    chipIcon.innerHTML = ICONS.pin;
    const tpl = t('chip');
    const parts = tpl.split('{place}');
    const prefix = (parts[0] || '{mon} · ').replace(/\{mon\}/g, CHAPTER_TWO_SHORT);
    const suffix = dist != null
      ? (parts[1] || ' · {n} m').replace(/\{n\}/g, String(dist))
      : '';
    chipMon.textContent = prefix;
    chipMon.hidden = false;
    chipPlace.textContent = place;
    chipDist.textContent = suffix;
    chipDist.hidden = !suffix;
    const fullLabel = dist != null
      ? t('chip', { mon: CHAPTER_TWO_SHORT, place, n: dist })
      : `${prefix}${place}`;
    const rideLabel = chipRide.hidden ? '' : `${chipRide.textContent} `;
    chipBtn.setAttribute('aria-label', `${fullLabel}. ${rideLabel}${t('chip.open')}`);
    return true;
  }

  // ---- Hook 6: Bell & dawn HUD bars
  function renderPrompts(force = false) {
    const cur = getState();
    if (!isActive() || !cur) {
      bellBar.hidden = true;
      dawnBar.hidden = true;
      lastBellSig = '';
      lastDawnSig = '';
      return false;
    }
    if (!isSeptState(cur)) {
      if (!bellBar.hidden || lastBellSig) {
        bellBar.hidden = true;
        lastBellSig = '';
      }
      if (!dawnBar.hidden || lastDawnSig) {
        dawnBar.hidden = true;
        lastDawnSig = '';
      }
      return false;
    }

    sunsetBar.hidden = true;

    const hasBell = showingBell();
    const missed = hasBell && liveBellSeconds <= 0;
    const clock = hasBell && !missed ? formatBellClock(liveBellSeconds) : '';
    const bellSig = `${hasBell}|${missed}|${clock}`;
    if (force || bellSig !== lastBellSig) {
      lastBellSig = bellSig;
      bellBar.hidden = !hasBell;
      bellBar.classList.toggle('is-missed', missed);
      if (hasBell) {
        if (missed) {
          bellCountdownEl.hidden = true;
          bellCountdownEl.textContent = '';
          bellMissedEl.textContent = st('ch2.bell.missed');
          bellMissedEl.hidden = false;
          bellRetryBtn.hidden = false;
        } else {
          bellMissedEl.hidden = true;
          bellMissedEl.textContent = '';
          bellRetryBtn.hidden = true;
          bellCountdownEl.textContent = st('ch2.bell.wait', { time: clock });
          bellCountdownEl.hidden = false;
        }
      }
    }

    const hasDawn = waitingAtPark();
    const waitText = hasDawn ? dawnWaitLine() : '';
    const dawnSig = `${hasDawn}|${waitText}`;
    if (force || dawnSig !== lastDawnSig) {
      lastDawnSig = dawnSig;
      dawnBar.hidden = !hasDawn;
      if (hasDawn) {
        dawnWaitEl.textContent = waitText;
        dawnWaitEl.hidden = !waitText;
      }
    }
    return true;
  }

  // ---- Hook 7: Checklist (3 steps for September; Start September button after August done)
  function renderSeptChecklist() {
    const cur = getState();
    if (!cur) return false;
    if (!isSeptState(cur)) {
      listCard.setAttribute('aria-label', t('ch1.title'));
      if (listKickerEl) listKickerEl.textContent = t('ch1.kicker');
      if (listTitleEl) listTitleEl.textContent = t('ch1.title');
      return false;
    }

    const title = st('ch2.title');
    listCard.setAttribute('aria-label', title);
    if (listKickerEl) listKickerEl.textContent = st('ch2.kicker');
    if (listTitleEl) listTitleEl.textContent = title;

    const building = resolveBuilding(cur);
    setLastBuilding(building);
    const lines = readChapterLines();
    lastLinesSig = lines ? lines.join('\n') : '';
    checklistDirty = false;

    const items = septChecklistItems(septDict, cur, { building, colleges: collegeList, lines });
    const hasBell = showingBell();
    const bellMissed = hasBell && liveBellSeconds <= 0;
    const showSkipDawn = waitingAtPark();
    const waitText = showSkipDawn ? dawnWaitLine() : '';

    listUl.textContent = '';
    for (const item of items) {
      const li = h('li', 'yr-list-item');
      li.dataset.state = item.state;

      const row = h('div', 'yr-list-row');
      const mark = h('span', 'yr-list-mark');
      mark.setAttribute('aria-hidden', 'true');
      if (item.state === 'done') mark.innerHTML = ICONS.check;
      const txt = h('span', 'yr-list-text', item.text);
      row.append(mark, txt);
      li.append(row);

      if (item.tick === 1 && hasBell) {
        const sub = h('div', bellMissed ? 'yr-list-bell is-missed' : 'yr-list-bell');
        if (bellMissed) {
          sub.append(h('span', 'yr-list-bell-missed', st('ch2.bell.missed')));
          const retry = h('button', 'btn yr-list-retry', st('ch2.bell.retry'));
          retry.type = 'button';
          noStickyFocus(retry);
          retry.addEventListener('click', handleRetryBell);
          sub.append(retry);
        } else {
          sub.append(h('span', 'yr-list-bell-time', st('ch2.bell.wait', { time: formatBellClock(liveBellSeconds) })));
        }
        li.append(sub);
      }

      if (item.tick === 3 && showSkipDawn) {
        const sub = h('div', 'yr-list-dawn');
        if (waitText) {
          sub.append(h('span', 'yr-list-dawn-wait', waitText));
        }
        const skip = h('button', 'btn yr-list-skip-dawn', st('ch2.t3.skip'));
        skip.type = 'button';
        noStickyFocus(skip);
        skip.addEventListener('click', handleSkipDawn);
        sub.append(skip);
        li.append(sub);
      }

      listUl.append(li);
    }

    listSeptBtn.hidden = true;
    listSoon.textContent = st('next.oct.soon');
    listSoon.hidden = !isSeptDone(cur);
    return true;
  }

  function afterAugustChecklist() {
    const cur = getState();
    if (!cur || isSeptState(cur)) return;
    if (isAugustDone(cur)) {
      listSoon.hidden = true;
      listSeptBtn.hidden = false;
    } else {
      listSoon.textContent = t('next.soon');
      listSeptBtn.hidden = true;
    }
  }

  // ---- Hook 8: Year page modal (August done, September ready/now/done + Start September)
  function renderSeptYearPage() {
    const cur = year?.state ?? getState();
    const rows = septYearPageRows(dict, septDict, cur);
    yearList.textContent = '';
    yearSeptBtn.hidden = true;
    if (yearSeptBtn.parentElement) yearSeptBtn.remove();

    for (const row of rows) {
      const li = h('li', 'yr-year-row');
      li.dataset.status = row.status;
      const badge = h('span', 'yr-year-mark');
      badge.setAttribute('aria-hidden', 'true');
      if (row.status === 'done') badge.innerHTML = ICONS.check;
      li.append(badge, h('span', 'yr-year-text', row.text));
      if (row.status === 'ready') {
        yearSeptBtn.hidden = false;
        li.append(yearSeptBtn);
      }
      yearList.append(li);
    }
    yearSaved.textContent = isPersistent() ? t('year.saved') : t('off.storage');
    syncResetUI();
    return true;
  }

  function onYearPageTab(e) {
    if (yearSeptBtn.hidden || !yearCard.contains(yearSeptBtn)) return false;
    const controls = isResetConfirming()
      ? [yearClose, yearSeptBtn, resetYes, resetNo]
      : [yearClose, yearSeptBtn, resetBtn];
    const i = controls.indexOf(document.activeElement);
    const step = e.shiftKey ? -1 : 1;
    const next = i < 0 ? 0 : (i + step + controls.length) % controls.length;
    e.preventDefault();
    e.stopImmediatePropagation();
    focusEl(controls[next]);
    return true;
  }

  // ---- Hook 9: Lifecycle (chapter, tick, reset, update, dispose)
  function onChapter(state) {
    liveBellSeconds = null;
    liveAtPark = false;
    liveDawnMinutes = null;
    lastBellSig = '';
    lastDawnSig = '';
    lastLinesSig = '';
    checklistDirty = false;
    const sept = isSeptState(state);
    hudLayer.classList.toggle('yr-sept-chapter', sept);
    hudLayer.classList.remove('yr-sept-finish');
    chipRide.hidden = true;
    if (isYearPageOpen()) {
      setYearPageOpen(false);
      setResetConfirming(false);
      yearModal.hidden = true;
      syncModalLock();
    }
    setDoneShown(isChapterDone(state));
    if (!sept) {
      restoreAugustHeaders();
    }
  }

  function resolveSayLine(state) {
    const ticks = state.ticks;
    const ch = getChapter();
    let sayKey = null;
    if (ch && typeof ch.target === 'function') {
      try { sayKey = ch.target(ticks - 1)?.say || null; } catch { /* ignore */ }
    }
    if (!sayKey) sayKey = septSayIdForTick(ticks, state.college, collegeList);
    if (typeof sayKey === 'string') {
      if (septDict && typeof septDict[sayKey] === 'string' && septDict[sayKey]) return septDict[sayKey];
      if (!sayKey.startsWith('ch1.') && dict && typeof dict[sayKey] === 'string' && dict[sayKey]) return dict[sayKey];
    }
    return ticks === SEPTEMBER_TICKS ? getFact() : '';
  }

  function onTick(state) {
    if (!isSeptState(state)) return false;
    const ticks = state.ticks;
    if (ticks >= 1) liveBellSeconds = null;
    if (ticks >= SEPTEMBER_TICKS) {
      liveAtPark = false;
      liveDawnMinutes = null;
    }
    if (ticks >= 1 && ticks <= SEPTEMBER_TICKS && !shownSay.has(ticks)) {
      shownSay.add(ticks);
      const line = resolveSayLine(state);
      if (line && ticks < SEPTEMBER_TICKS) showSayText(line);
    }
    renderDoors();
    renderChip(true);
    renderSunsetPrompt(true);
    if (isChecklistOpen()) renderChecklist();
    if (isYearPageOpen()) renderYearPage();
    return true;
  }

  function onReset() {
    liveBellSeconds = null;
    liveAtPark = false;
    liveDawnMinutes = null;
    lastBellSig = '';
    lastDawnSig = '';
    lastLinesSig = '';
    checklistDirty = false;
    retryingBell = false;
    bellBar.hidden = true;
    dawnBar.hidden = true;
    doneSeptBtn.hidden = true;
    listSeptBtn.hidden = true;
    yearSeptBtn.hidden = true;
    if (yearSeptBtn.parentElement) yearSeptBtn.remove();
    hudLayer.classList.remove('yr-sept-chapter', 'yr-sept-finish');
    chipRide.hidden = true;
    restoreAugustHeaders();
    doneTitle.textContent = t('ch1.done');
    doneBody.textContent = t('next.soon');
    doneBody.hidden = false;
    doneYearBtn.classList.add('btn-primary');
    listSoon.textContent = t('next.soon');
  }

  function update(info) {
    const cur = getState();
    if (!isSeptState(cur)) {
      if (liveBellSeconds !== null || liveAtPark || liveDawnMinutes !== null) {
        liveBellSeconds = null;
        liveAtPark = false;
        liveDawnMinutes = null;
        checklistDirty = true;
      }
      return false;
    }
    const nextBell = cur.ticks === 0 && !isSeptDone(cur) ? formatBellSeconds(info.bellSeconds) : null;
    const nextPark = cur.ticks === 2 && !isSeptDone(cur) && !!info.atPark;
    const rawDawn = info.minutesToDawn !== undefined ? info.minutesToDawn : info.minutesToSunset;
    const nextDawnMin = nextPark ? formatMinutesToSunset(rawDawn) : null;
    const lines = readChapterLines();
    const linesSig = lines ? lines.join('\n') : '';
    const changed = nextBell !== liveBellSeconds
      || nextPark !== liveAtPark
      || nextDawnMin !== liveDawnMinutes
      || linesSig !== lastLinesSig;
    liveBellSeconds = nextBell;
    liveAtPark = nextPark;
    liveDawnMinutes = nextDawnMin;
    if (changed) checklistDirty = true;
    return changed;
  }

  function syncOpenChecklist() {
    if (isChecklistOpen() && checklistDirty) {
      renderChecklist();
    }
  }

  function dispose() {
    chipRide.remove();
    bellBar.remove();
    dawnBar.remove();
    doneSeptBtn.remove();
    listSeptBtn.remove();
    yearSeptBtn.remove();
    hudLayer.classList.remove('yr-sept-on', 'yr-sept-chapter', 'yr-sept-finish');
    yearModal.classList.remove('yr-sept-on');
    restoreAugustHeaders();
    doneTitle.textContent = t('ch1.done');
    doneBody.textContent = t('next.soon');
    doneBody.hidden = false;
    doneYearBtn.classList.add('btn-primary');
    listSoon.textContent = t('next.soon');
  }

  return {
    ctx: { ...ctx, septDict }, // @october
    isSept: isSeptState,
    isChapterDone,
    resolveBuilding,
    resolveCurrentPlace,
    renderDoors: renderSeptDoors,
    onDoorYearClick,
    syncHudVisibility,
    showTitleCard,
    syncDoneCard,
    renderChip: renderSeptChip,
    renderPrompts,
    renderChecklist: renderSeptChecklist,
    afterAugustChecklist,
    renderYearPage: renderSeptYearPage,
    onYearPageTab,
    onChapter,
    onTick,
    onReset,
    update,
    syncOpenChecklist,
    dispose,
  };
}
