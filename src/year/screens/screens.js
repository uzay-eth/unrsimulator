// First Year screens: title doors, "Who are you?" card (reusing today's look picker),
// August title card, HUD month/chip, local checklist, along-the-way lines, completion card, and year page.
// Contract: docs/year/CONTRACT.md. Copy: docs/designs/first-year-TEXT.md.
import { h, noStickyFocus } from '../../ui/util.js';
import { ICONS } from '../../ui/icons.js';
import { sameChapter } from '../engine.js';
import {
  CHAPTER_ONE_MONTH,
  CHAPTER_ONE_SHORT,
  FALLBACK_HALLS,
  FALLBACK_COLLEGES,
  fmt,
  isUnsureCollege,
  defaultCollegeId,
  pickRandomHallId,
  labelFor,
  sayIdForTick,
  doorState,
  checklistItems,
  yearPageRows,
  fallbackPlaceName,
  formatDistanceMetres,
  formatMinutesToSunset,
} from './text.js';
import { createSeptember } from './september.js'; // @september
import { withOctober } from './october.js'; // @october

const PICKER_SELECTOR = '.cust-head, .style-toggle, .cust-tabs, .cust-row';
const SAY_FADE_MS = 3600;
const SAY_HIDE_MS = 4000;

export function createScreens(foot, opts = {}) {
  const {
    year = null,
    start = () => {},
    begin = () => {},
    chapter = () => null,
    skipSunset = () => {},
    unifiedGuide = () => false,
    halls: rawHalls,
    colleges: rawColleges,
    text: rawText,
    rng = Math.random,
  } = opts;
  let sept = null; // @september

  const hallList = Array.isArray(rawHalls) && rawHalls.length ? rawHalls : FALLBACK_HALLS;
  const collegeList = Array.isArray(rawColleges) && rawColleges.length ? rawColleges : FALLBACK_COLLEGES;
  const dict = rawText && typeof rawText === 'object' ? rawText : null;
  const t = (id, vars) => fmt(dict, id, vars);

  const card = foot?.closest?.('.title-card') || null;
  const titleBody = card?.querySelector?.('.title-body') || null;
  let titleEl = foot?.closest?.('.ui-title') || null;
  let calmPanel = null;
  let calmPlay = null;
  let calmPlayFocusState = null;
  let origPlayFocusState = null;
  // Note: src/ui/index.js constructs createTitle() before inserting .ui-title into #ui (.unr-ui),
  // so resolve the UI root dynamically instead of caching foot.parentElement (.title-card).
  function getUiRoot() {
    const fromTree = foot?.closest?.('.unr-ui') || calmPanel?.closest?.('.unr-ui') || titleEl?.parentElement || null;
    if (fromTree) return fromTree;
    if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
      const found = document.querySelector('.unr-ui');
      if (found) return found;
    }
    if (foot?.parentElement && foot.parentElement !== card && foot.parentElement !== titleEl) {
      return foot.parentElement;
    }
    return typeof document !== 'undefined' ? document.body : null;
  }

  // Locate existing look picker nodes inside .title-body so we can move and restore them intact.
  const pickerNodes = titleBody
    ? [...titleBody.children].filter((el) => el.matches && el.matches(PICKER_SELECTOR))
    : [];
  const pickerAnchor = pickerNodes.length && titleBody ? document.createComment('yr-picker-anchor') : null;
  if (pickerAnchor && titleBody) titleBody.insertBefore(pickerAnchor, pickerNodes[0]);
  let pickerAttached = false;

  // ---- state
  let currentState = year?.state ? { ...year.state } : null;
  let active = false;
  let whoOpen = false;
  let whoInGame = false;
  let selectedHall = pickRandomHallId(hallList, rng);
  let selectedCollege = defaultCollegeId(collegeList);
  let expandedQ = null; // 'hall' | 'college' | 'look' | null (used in compact/phone layout)
  let checklistOpen = false;
  let checklistEverOpened = false;
  let titleCardOpen = false;
  let doneCardOpen = false;
  let yearPageOpen = false;
  let resetConfirming = false;
  let doneShown = !!(currentState && (currentState.doneDate || currentState.ticks >= 4));
  const shownSay = new Set();

  // Live update values (memoized so 60 fps update() does zero redundant DOM writes)
  let liveDistance = null;
  let liveAtLake = false;
  let liveMinutes = null;
  let lastChipSig = '';
  let lastSunsetSig = '';
  let lastBuilding = '';
  let lastDesktopTop = 0;
  let sayFadeTimer = 0;
  let sayHideTimer = 0;
  let titleDismissArmed = false;

  const isPersistent = () => year?.persistent !== false;
  const isTitleShowing = () => !!(titleEl && !titleEl.hidden && !titleEl.classList.contains('hide'));
  const titleModalsOpen = () => !!(titleEl && titleEl.querySelector('.modal:not([hidden])'));
  const isCalmCustomizing = () => !!(titleEl && titleEl.classList.contains('calm-cust'));
  let wasTitleVisible = isTitleShowing();

  function focusEl(el, focusOpts) {
    if (!el || typeof el.focus !== 'function') return;
    try {
      el.focus(focusOpts);
    } catch {
      try { el.focus(); } catch { /* ignore */ }
    }
  }

  function redirectPlayFocus(btn, existingState) {
    if (!btn || existingState) return existingState || null;
    const hadOwn = Object.prototype.hasOwnProperty.call(btn, 'focus');
    const prev = hadOwn ? btn.focus : null;
    btn.focus = (focusOpts) => {
      if (!isTitleShowing()) return;
      if (whoOpen && !whoInGame) {
        focusEl(whoGo, focusOpts);
        return;
      }
      if (isCalmCustomizing()) {
        const doneBtn = titleEl?.querySelector?.('.calm-done');
        if (doneBtn) focusEl(doneBtn, focusOpts);
        return;
      }
      focusEl(doorYear, focusOpts);
    };
    return { hadOwn, prev };
  }

  function restorePlayFocus(btn, state) {
    if (!btn || !state) return;
    if (state.hadOwn) btn.focus = state.prev;
    else delete btn.focus;
  }

  function detachCalmPanel() {
    if (calmPlay) {
      restorePlayFocus(calmPlay, calmPlayFocusState);
      calmPlay.hidden = false;
    }
    calmPlay = null;
    calmPlayFocusState = null;
    if (calmPanel) calmPanel.classList.remove('yr-calm-mounted');
    calmPanel = null;
    if (foot) foot.classList.remove('yr-calm-foot');
  }

  function getChapter() {
    try { return typeof chapter === 'function' ? chapter() : null; } catch { return null; }
  }

  function resolveBuilding(state) {
    if (sept?.isSept(state)) return sept.resolveBuilding(state); // @september
    const ch = getChapter();
    if (ch && typeof ch.target === 'function') {
      try {
        const t2 = ch.target(1);
        if (t2 && (t2.building || t2.label)) return String(t2.building || t2.label);
      } catch { /* ignore */ }
    }
    const c = collegeList.find((x) => x.id === state?.college);
    return (c && c.building) || '';
  }

  function resolveCurrentPlace(state) {
    if (sept?.isSept(state)) return sept.resolveCurrentPlace(state); // @september
    const ticks = state && Number.isInteger(state.ticks) ? state.ticks : 0;
    const ch = getChapter();
    if (ch && typeof ch.target === 'function') {
      try {
        const tgt = ch.target(ticks);
        if (tgt && (tgt.label || tgt.building)) return String(tgt.label || tgt.building);
      } catch { /* ignore */ }
    }
    const b = resolveBuilding(state);
    return fallbackPlaceName(ticks, state?.college, { building: b, colleges: collegeList });
  }

  // =========================================================================
  // 1. Start screen doors (mounted in today's .title-foot; reparentable to calm start panel)
  // =========================================================================
  const origPlay = foot?.querySelector?.('.btn-play') || null;
  if (origPlay) {
    origPlay.hidden = true;
    origPlayFocusState = redirectPlayFocus(origPlay, origPlayFocusState);
  }
  if (foot) foot.classList.add('yr-mounted');
  if (card) card.classList.add('yr-card-mounted');

  const doorsWrap = h('div', 'yr-doors');
  const doorYear = h('button', 'btn btn-primary yr-door yr-door-year');
  doorYear.type = 'button';
  const doorYearTitle = h('span', 'yr-door-title');
  const doorYearSub = h('span', 'yr-door-sub');
  doorYear.append(doorYearTitle, doorYearSub);

  const doorWalk = h('button', 'btn yr-door yr-door-walk');
  doorWalk.type = 'button';
  const doorWalkTitle = h('span', 'yr-door-title', t('door.walk'));
  const doorWalkSub = h('span', 'yr-door-sub', t('door.walk.sub'));
  doorWalk.append(doorWalkTitle, doorWalkSub);

  doorsWrap.append(doorYear, doorWalk);

  const footStorageNote = h('p', 'yr-storage-note', t('off.storage'));
  footStorageNote.hidden = isPersistent();

  if (foot) {
    foot.insertBefore(footStorageNote, foot.firstChild);
    foot.insertBefore(doorsWrap, footStorageNote);
  }

  function renderDoors() {
    if (sept?.renderDoors(year?.state ?? currentState)) return; // @september
    const st = year?.state ?? currentState;
    const d = doorState(dict, st);
    doorYearTitle.textContent = d.title;
    doorYearSub.textContent = d.sub;
    doorYear.dataset.mode = d.mode;
    footStorageNote.hidden = isPersistent();
  }

  function moveDoorsTo(panel, play = null) {
    if (!panel || typeof panel.insertBefore !== 'function') return false;
    const nextPlay = play || panel.querySelector?.('.calm-btn-main') || null;
    if (calmPanel && calmPanel !== panel) {
      detachCalmPanel();
    } else if (calmPlay && calmPlay !== nextPlay) {
      restorePlayFocus(calmPlay, calmPlayFocusState);
      calmPlay.hidden = false;
      calmPlayFocusState = null;
    }

    calmPanel = panel;
    calmPlay = nextPlay;
    if (!titleEl && typeof panel.closest === 'function') {
      titleEl = panel.closest('.ui-title') || titleEl;
    }

    if (calmPlay) {
      calmPlay.hidden = true;
      calmPlayFocusState = redirectPlayFocus(calmPlay, calmPlayFocusState);
    }

    if (calmPlay && calmPlay.parentElement === panel) {
      panel.insertBefore(doorsWrap, calmPlay);
      panel.insertBefore(footStorageNote, calmPlay);
    } else {
      const custBtn = panel.querySelector?.('.calm-btn') || null;
      if (custBtn && custBtn.parentElement === panel) {
        panel.insertBefore(doorsWrap, custBtn);
        panel.insertBefore(footStorageNote, custBtn);
      } else {
        panel.appendChild(doorsWrap);
        panel.appendChild(footStorageNote);
      }
    }

    panel.classList.add('yr-calm-mounted');
    if (foot) foot.classList.add('yr-calm-foot');
    renderDoors();
    return true;
  }

  doorYear.addEventListener('click', () => {
    const st = year?.state ?? currentState;
    doorYear.blur();
    if (sept?.onDoorYearClick(st)) return; // @september
    if (!st) {
      openWho({ inGame: false });
    } else {
      begin();
    }
  });

  doorWalk.addEventListener('click', () => {
    doorWalk.blur();
    active = false;
    syncHudVisibility();
    start();
  });

  // =========================================================================
  // 2. "Who are you?" card (reuses actual look picker from .title-body)
  // =========================================================================
  const whoEl = h('div', 'yr-who');
  whoEl.hidden = true;
  whoEl.setAttribute('role', 'region');
  whoEl.setAttribute('aria-label', t('who.title'));

  const whoHead = h('div', 'yr-who-head');
  const whoBack = h('button', 'btn btn-ghost yr-who-back');
  whoBack.type = 'button';
  whoBack.innerHTML = ICONS.back;
  whoBack.append(h('span', null, t('who.back')));
  const whoTitle = h('h2', 'yr-who-title', t('who.title'));
  whoHead.append(whoBack, whoTitle);

  const whoBody = h('div', 'yr-who-body allow-scroll');

  // Helper to build a collapsible (on phone) / always-open (on desktop) question section
  const qSections = {};
  function makeQuestion(key, labelText) {
    const sec = h('section', 'yr-q');
    sec.dataset.q = key;
    sec.dataset.open = 'false';

    const headBtn = h('button', 'yr-q-head');
    headBtn.type = 'button';
    headBtn.setAttribute('aria-expanded', 'false');
    const qText = h('span', 'yr-q-label', labelText);
    const qRight = h('span', 'yr-q-right');
    const qVal = h('span', 'yr-q-val');
    const qChev = h('span', 'yr-q-chev');
    qChev.innerHTML = ICONS.chevDown;
    qRight.append(qVal, qChev);
    headBtn.append(qText, qRight);

    const qBody = h('div', 'yr-q-body');
    sec.append(headBtn, qBody);

    headBtn.addEventListener('click', () => {
      expandedQ = expandedQ === key ? null : key;
      syncWhoSections();
      if (expandedQ === key && typeof sec.scrollIntoView === 'function') {
        try { sec.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch { /* ignore */ }
      }
    });

    qSections[key] = { sec, headBtn, qVal, qBody };
    return qSections[key];
  }

  // Q1: Residence hall
  const qHall = makeQuestion('hall', t('who.hall'));
  qHall.qBody.append(h('p', 'yr-q-note', t('who.hall.note')));
  const hallChipsWrap = h('div', 'yr-chips yr-chips-hall');
  hallChipsWrap.setAttribute('role', 'radiogroup');
  hallChipsWrap.setAttribute('aria-label', t('who.hall'));
  const hallButtons = hallList.map((item) => {
    const b = h('button', 'yr-pick-chip', item.label);
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.dataset.value = item.id;
    b.addEventListener('click', () => {
      selectedHall = item.id;
      syncWhoChoices();
    });
    hallChipsWrap.append(b);
    return { id: item.id, label: item.label, el: b };
  });
  qHall.qBody.append(hallChipsWrap);

  // Q2: College
  const qCollege = makeQuestion('college', t('who.college'));
  const collegeChipsWrap = h('div', 'yr-chips yr-chips-college');
  collegeChipsWrap.setAttribute('role', 'radiogroup');
  collegeChipsWrap.setAttribute('aria-label', t('who.college'));
  const collegeButtons = collegeList.map((item) => {
    const b = h('button', 'yr-pick-chip', item.label);
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.dataset.value = item.id;
    b.addEventListener('click', () => {
      selectedCollege = item.id;
      syncWhoChoices();
    });
    collegeChipsWrap.append(b);
    return { id: item.id, label: item.label, el: b };
  });
  qCollege.qBody.append(collegeChipsWrap);

  // Q3: Look (reuses actual picker!)
  const qLook = makeQuestion('look', t('who.look'));
  const lookDots = h('span', 'yr-look-dots');
  lookDots.setAttribute('aria-hidden', 'true');
  qLook.qVal.append(lookDots);
  const lookHost = h('div', 'yr-look-host');
  qLook.qBody.append(lookHost);

  whoBody.append(qHall.sec, qCollege.sec, qLook.sec);

  const whoFoot = h('div', 'yr-who-foot');
  const whoGo = h('button', 'btn btn-primary yr-who-go', t('who.go'));
  whoGo.type = 'button';
  const whoLater = h('p', 'yr-who-later', t('who.later'));
  whoFoot.append(whoGo, whoLater);

  whoEl.append(whoHead, whoBody, whoFoot);

  // In-game modal host for "Who are you?" when opened from "Start over"
  const whoModal = h('div', 'modal yr-modal yr-who-modal');
  whoModal.hidden = true;
  const whoScrim = h('div', 'modal-scrim');
  const whoModalCard = h('div', 'yr-who-modal-card');
  whoModalCard.setAttribute('role', 'dialog');
  whoModalCard.setAttribute('aria-modal', 'true');
  whoModalCard.setAttribute('aria-label', t('who.title'));
  whoModal.append(whoScrim, whoModalCard);
  whoScrim.addEventListener('click', () => closeWho());

  function attachPicker() {
    if (pickerAttached || !pickerNodes.length) return;
    for (const node of pickerNodes) lookHost.appendChild(node);
    pickerAttached = true;
    syncLookSummary();
  }

  function restorePicker() {
    if (!pickerAttached || !pickerNodes.length || !titleBody || !pickerAnchor) return;
    for (const node of pickerNodes) titleBody.insertBefore(node, pickerAnchor);
    pickerAttached = false;
  }

  function syncLookSummary() {
    lookDots.textContent = '';
    const scope = pickerAttached ? lookHost : titleBody;
    if (!scope) return;
    const pressed = scope.querySelectorAll('.swatch[aria-pressed="true"]');
    let count = 0;
    for (const sw of pressed) {
      if (count >= 4) break;
      const c = sw.style.getPropertyValue('--c') || getComputedStyle(sw).backgroundColor;
      if (!c) continue;
      const dot = h('i', 'yr-look-dot');
      dot.style.background = c;
      lookDots.append(dot);
      count++;
    }
  }

  lookHost.addEventListener('click', () => {
    setTimeout(syncLookSummary, 0);
  });

  function syncWhoChoices() {
    for (const b of hallButtons) {
      const on = b.id === selectedHall;
      b.el.setAttribute('aria-checked', String(on));
      b.el.tabIndex = on ? 0 : -1;
      b.el.classList.toggle('is-picked', on);
    }
    for (const b of collegeButtons) {
      const on = b.id === selectedCollege;
      b.el.setAttribute('aria-checked', String(on));
      b.el.tabIndex = on ? 0 : -1;
      b.el.classList.toggle('is-picked', on);
    }
    qHall.qVal.textContent = labelFor(hallList, selectedHall);
    qCollege.qVal.textContent = labelFor(collegeList, selectedCollege);
  }

  function syncWhoSections() {
    for (const key of Object.keys(qSections)) {
      const open = expandedQ === key;
      qSections[key].sec.dataset.open = String(open);
      qSections[key].headBtn.setAttribute('aria-expanded', String(open));
    }
    if (card) card.classList.toggle('yr-who-expanded', expandedQ !== null);
    whoModalCard.classList.toggle('yr-who-expanded', expandedQ !== null);
  }

  function openWho({ inGame = false } = {}) {
    whoInGame = inGame || !card;
    selectedHall = pickRandomHallId(hallList, rng);
    selectedCollege = defaultCollegeId(collegeList);
    expandedQ = null;
    whoOpen = true;

    attachPicker();
    syncWhoChoices();
    syncWhoSections();
    syncLookSummary();

    if (whoInGame) {
      ensureHudMounted();
      whoModalCard.appendChild(whoEl);
      whoEl.hidden = false;
      whoModal.hidden = false;
      syncModalLock();
    } else {
      card.appendChild(whoEl);
      if (titleBody) titleBody.hidden = true;
      if (foot) foot.hidden = true;
      card.classList.add('yr-who-open');
      if (titleEl) titleEl.classList.add('yr-who-active');
      wasTitleVisible = isTitleShowing();
      whoEl.hidden = false;
    }
    whoBody.scrollTop = 0;
    focusEl(whoGo, { preventScroll: true });
  }

  function closeWho({ restoreFocus = true } = {}) {
    if (!whoOpen) return;
    whoOpen = false;
    expandedQ = null;
    syncWhoSections();
    restorePicker();
    whoEl.hidden = true;
    if (whoInGame) {
      whoModal.hidden = true;
      syncModalLock();
    } else {
      if (card) card.classList.remove('yr-who-open', 'yr-who-expanded');
      if (titleEl) titleEl.classList.remove('yr-who-active');
      if (titleBody) titleBody.hidden = false;
      if (foot) foot.hidden = false;
      if (restoreFocus && isTitleShowing()) {
        focusEl(doorYear, { preventScroll: true });
      }
    }
  }

  whoBack.addEventListener('click', () => {
    whoBack.blur();
    closeWho();
  });

  whoGo.addEventListener('click', () => {
    const hall = selectedHall;
    const college = selectedCollege;
    whoGo.blur();
    closeWho({ restoreFocus: false });
    begin(hall, college);
  });

  // =========================================================================
  // 3. In-game HUD layer (month, chip, sunset prompt, checklist, title card,
  //    along-the-way line, completion card) + Year Page modal
  // =========================================================================
  const hudLayer = h('div', 'yr-hud');
  hudLayer.hidden = true;

  // ---- top-left (desktop) / above-stick (phone) anchor: month + sunset bar + chip + checklist
  const anchor = h('div', 'yr-hud-anchor');

  const monthEl = h('div', 'yr-month', CHAPTER_ONE_MONTH);

  // Sunset wait + quick skip bar (shown right by the chip when at lake before sunset)
  const sunsetBar = h('div', 'yr-sunset-bar');
  sunsetBar.hidden = true;
  const sunsetWaitEl = h('span', 'yr-sunset-wait');
  const sunsetSkipBtn = h('button', 'btn yr-sunset-btn', t('ch1.t4.skip'));
  sunsetSkipBtn.type = 'button';
  noStickyFocus(sunsetSkipBtn);
  sunsetSkipBtn.addEventListener('click', () => {
    skipSunset();
  });
  sunsetBar.append(sunsetWaitEl, sunsetSkipBtn);

  // Main chip button
  const chipBtn = h('button', 'yr-chip');
  chipBtn.type = 'button';
  chipBtn.setAttribute('aria-expanded', 'false');
  chipBtn.title = t('chip.open');
  noStickyFocus(chipBtn);

  const chipIcon = h('span', 'yr-chip-icon');
  chipIcon.innerHTML = ICONS.pin;
  const chipText = h('span', 'yr-chip-text');
  const chipMon = h('span', 'yr-chip-mon');
  const chipPlace = h('span', 'yr-chip-place');
  const chipDist = h('span', 'yr-chip-dist');
  chipText.append(chipMon, chipPlace, chipDist);
  const chipChev = h('span', 'yr-chip-chev');
  chipChev.innerHTML = ICONS.chevDown;
  chipBtn.append(chipIcon, chipText, chipChev);

  const chipHint = h('div', 'yr-chip-hint', t('chip.open'));
  chipHint.hidden = true;

  // Checklist card (toggled by chip)
  const listCard = h('div', 'yr-list');
  listCard.hidden = true;
  listCard.setAttribute('role', 'region');
  listCard.setAttribute('aria-label', t('ch1.title'));

  const listHead = h('div', 'yr-list-head');
  const listTitles = h('div', 'yr-list-titles');
  listTitles.append(
    h('div', 'yr-list-kicker', t('ch1.kicker')),
    h('div', 'yr-list-title', t('ch1.title')),
  );
  const listClose = h('button', 'icon-btn yr-close-btn');
  listClose.type = 'button';
  listClose.innerHTML = ICONS.close;
  listClose.setAttribute('aria-label', t('who.back'));
  noStickyFocus(listClose);
  listHead.append(listTitles, listClose);

  const listBody = h('div', 'yr-list-body allow-scroll');
  const listUl = h('ul', 'yr-list-ul');
  const listSoon = h('p', 'yr-list-soon', t('next.soon'));
  listSoon.hidden = true;
  listBody.append(listUl, listSoon);

  const listFoot = h('div', 'yr-list-foot');
  const openYearBtn = h('button', 'btn yr-open-year', t('year.title'));
  openYearBtn.type = 'button';
  noStickyFocus(openYearBtn);
  listFoot.append(openYearBtn);

  listCard.append(listHead, listBody, listFoot);

  anchor.append(monthEl, listCard, sunsetBar, chipBtn, chipHint);

  chipBtn.addEventListener('click', () => {
    checklistOpen = !checklistOpen;
    if (checklistOpen) {
      checklistEverOpened = true;
      if (titleCardOpen) dismissTitleCard();
      chipHint.hidden = true;
      renderChecklist();
    }
    syncChecklistUI();
  });
  listClose.addEventListener('click', () => {
    checklistOpen = false;
    syncChecklistUI();
  });
  openYearBtn.addEventListener('click', () => {
    checklistOpen = false;
    syncChecklistUI();
    openYearPage();
  });

  // ---- Chapter title card (stays until tap or stick move; never blocks stick)
  const titleCardWrap = h('div', 'yr-title-card-wrap');
  titleCardWrap.hidden = true;
  const titleCard = h('div', 'yr-title-card');
  titleCard.setAttribute('role', 'region');
  titleCard.setAttribute('aria-label', t('ch1.title'));
  const tcHead = h('div', 'yr-tc-head');
  const tcKicker = h('span', 'yr-tc-kicker', t('ch1.kicker'));
  const tcClose = h('button', 'icon-btn yr-close-btn');
  tcClose.type = 'button';
  tcClose.innerHTML = ICONS.close;
  tcClose.setAttribute('aria-label', t('who.back'));
  noStickyFocus(tcClose);
  tcHead.append(tcKicker, tcClose);
  const tcTitle = h('h2', 'yr-tc-title', t('ch1.title'));
  const tcBody = h('p', 'yr-tc-body');
  titleCard.append(tcHead, tcTitle, tcBody);
  titleCardWrap.append(titleCard);

  titleCard.addEventListener('click', (e) => {
    e.stopPropagation();
    dismissTitleCard();
  });
  tcClose.addEventListener('click', (e) => {
    e.stopPropagation();
    dismissTitleCard();
  });

  // ---- Along-the-way line (fades after 4 seconds, once per tick)
  const sayEl = h('div', 'yr-say');
  sayEl.hidden = true;
  sayEl.setAttribute('role', 'status');
  sayEl.setAttribute('aria-live', 'polite');

  // ---- Completion card ("That's August." shown once on done)
  const doneWrap = h('div', 'yr-done-wrap');
  doneWrap.hidden = true;
  const doneCard = h('div', 'yr-done-card');
  doneCard.setAttribute('role', 'status');
  doneCard.setAttribute('aria-live', 'polite');
  const doneTitle = h('h2', 'yr-done-title', t('ch1.done'));
  const doneBody = h('p', 'yr-done-body', t('next.soon'));
  const doneActions = h('div', 'yr-done-actions');
  const doneYearBtn = h('button', 'btn btn-primary yr-done-year', t('year.title'));
  doneYearBtn.type = 'button';
  noStickyFocus(doneYearBtn);
  const doneWalkBtn = h('button', 'btn yr-done-walk', t('next.walk'));
  doneWalkBtn.type = 'button';
  noStickyFocus(doneWalkBtn);
  doneActions.append(doneYearBtn, doneWalkBtn);
  doneCard.append(doneTitle, doneBody, doneActions);
  doneWrap.append(doneCard);

  doneYearBtn.addEventListener('click', () => {
    doneCardOpen = false;
    doneWrap.hidden = true;
    openYearPage();
  });
  doneWalkBtn.addEventListener('click', () => {
    doneCardOpen = false;
    doneWrap.hidden = true;
  });

  hudLayer.append(sayEl, titleCardWrap, doneWrap, anchor);

  // ---- Year Page modal (10 rows, saved/private note, Start over + confirmation)
  const yearModal = h('div', 'modal yr-modal yr-year-modal');
  yearModal.hidden = true;
  const yearScrim = h('div', 'modal-scrim');
  const yearCard = h('div', 'modal-card yr-year-card allow-scroll');
  yearCard.setAttribute('role', 'dialog');
  yearCard.setAttribute('aria-modal', 'true');
  yearCard.setAttribute('aria-label', t('year.title'));

  const yearHead = h('div', 'modal-head yr-year-head');
  const yearHeading = h('h2', 'modal-title yr-year-title', t('year.title'));
  const yearClose = h('button', 'icon-btn yr-close-btn');
  yearClose.type = 'button';
  yearClose.innerHTML = ICONS.close;
  yearClose.setAttribute('aria-label', t('who.back'));
  noStickyFocus(yearClose);
  yearHead.append(yearHeading, yearClose);

  const yearList = h('ol', 'yr-year-list');
  const yearSaved = h('p', 'yr-year-saved');

  const resetWrap = h('div', 'yr-reset-wrap');
  const resetBtn = h('button', 'btn yr-reset-btn', t('year.reset'));
  resetBtn.type = 'button';
  noStickyFocus(resetBtn);

  const resetAskBox = h('div', 'yr-reset-box');
  resetAskBox.hidden = true;
  const resetAskText = h('p', 'yr-reset-ask', t('year.reset.ask'));
  const resetActions = h('div', 'yr-reset-actions');
  const resetYes = h('button', 'btn btn-primary yr-reset-yes', t('year.reset.yes'));
  resetYes.type = 'button';
  noStickyFocus(resetYes);
  const resetNo = h('button', 'btn yr-reset-no', t('year.reset.no'));
  resetNo.type = 'button';
  noStickyFocus(resetNo);
  resetActions.append(resetYes, resetNo);
  resetAskBox.append(resetAskText, resetActions);
  resetWrap.append(resetBtn, resetAskBox);

  yearCard.append(yearHead, yearList, yearSaved, resetWrap);
  yearModal.append(yearScrim, yearCard);

  yearScrim.addEventListener('click', () => closeYearPage());
  yearClose.addEventListener('click', () => closeYearPage());
  resetBtn.addEventListener('click', () => {
    resetConfirming = true;
    syncResetUI();
    focusEl(resetNo);
  });
  resetNo.addEventListener('click', () => {
    resetConfirming = false;
    syncResetUI();
    focusEl(resetBtn);
  });
  resetYes.addEventListener('click', () => {
    performReset();
  });

  // ---- Mount HUD + Modals inside .ui-hud when present (so .fullmap / .modal z-index order stays intact)
  let mountedHost = null;
  function ensureHudMounted() {
    const root = getUiRoot();
    const targetHost =
      root?.querySelector?.('.ui-hud') ||
      (typeof document !== 'undefined' && typeof document.querySelector === 'function' ? document.querySelector('.ui-hud') : null) ||
      root;
    if (!targetHost || targetHost === card || targetHost === titleEl || mountedHost === targetHost) return;
    mountedHost = targetHost;
    const beforeModal = targetHost.querySelector?.('.fullmap, .modal') || null;
    if (beforeModal && beforeModal.parentElement === targetHost) {
      targetHost.insertBefore(hudLayer, beforeModal);
    } else {
      targetHost.appendChild(hudLayer);
    }
    targetHost.appendChild(yearModal);
    targetHost.appendChild(whoModal);
  }

  function syncModalLock() {
    const open = yearPageOpen || (whoOpen && whoInGame);
    const root = getUiRoot();
    const hudEl = root?.querySelector?.('.ui-hud');
    if (hudEl) hudEl.classList.toggle('yr-has-modal', open);
    if (root) root.classList.toggle('yr-has-modal', open);
  }

  function syncDesktopAnchorTop() {
    if (!active) return;
    const root = getUiRoot();
    if (root?.classList?.contains('compact')) return;
    if (root?.classList?.contains('calm')) {
      if (lastDesktopTop !== -1) {
        lastDesktopTop = -1;
        if (typeof anchor.style.removeProperty === 'function') anchor.style.removeProperty('--yr-top');
        else anchor.style.setProperty('--yr-top', '');
      }
      return;
    }
    const tl = root?.querySelector?.('.hud-tl');
    if (!tl || typeof tl.getBoundingClientRect !== 'function') return;
    const r = tl.getBoundingClientRect();
    if (!r || r.height <= 0) return;
    const nextTop = Math.max(64, Math.ceil(r.bottom) + 10);
    if (nextTop !== lastDesktopTop) {
      lastDesktopTop = nextTop;
      anchor.style.setProperty('--yr-top', nextTop + 'px');
    }
  }

  function syncHudVisibility() {
    sept?.syncHudVisibility(active); // @september
    ensureHudMounted();
    const unified = !!unifiedGuide();
    hudLayer.hidden = !active;
    hudLayer.classList.toggle('yr-unified-guide', unified);
    if (active) {
      syncDesktopAnchorTop();
      if (unified) {
        monthEl.hidden = true;
        chipBtn.hidden = true;
        chipHint.hidden = true;
        listCard.hidden = true;
        titleCardWrap.hidden = true;
        sayEl.hidden = true;
      } else {
        monthEl.hidden = false;
        chipBtn.hidden = false;
      }
    } else {
      checklistOpen = false;
      titleCardOpen = false;
      doneCardOpen = false;
      clearTimeout(sayFadeTimer);
      clearTimeout(sayHideTimer);
      sayEl.hidden = true;
      sayEl.classList.remove('is-fading');
      syncChecklistUI();
      titleCardWrap.hidden = true;
      doneWrap.hidden = true;
    }
  }

  function syncChecklistUI() {
    listCard.hidden = !checklistOpen;
    chipBtn.setAttribute('aria-expanded', String(checklistOpen));
    chipBtn.classList.toggle('is-open', checklistOpen);
  }

  function syncResetUI() {
    resetBtn.hidden = resetConfirming;
    resetAskBox.hidden = !resetConfirming;
  }

  function showTitleCard(state) {
    if (unifiedGuide()) {
      dismissTitleCard();
      return;
    }
    if (sept?.showTitleCard(state)) return; // @september
    if (!state || state.doneDate || state.ticks >= 4) {
      dismissTitleCard();
      return;
    }
    const hall = hallList.find(item => item.id === state.hall);
    const hallName = hall?.name ?? labelFor(hallList, state.hall);
    tcBody.textContent = t('ch1.body', { hall: hallName });
    titleCardOpen = true;
    titleDismissArmed = false;
    titleCardWrap.hidden = false;
    chipHint.hidden = true;
    // Arm tap-anywhere dismissal after the current pointer/click event finishes so "Move in" doesn't dismiss it.
    setTimeout(() => {
      if (titleCardOpen) titleDismissArmed = true;
    }, 60);
  }

  function dismissTitleCard() {
    if (!titleCardOpen) return;
    titleCardOpen = false;
    titleDismissArmed = false;
    titleCardWrap.hidden = true;
    if (active && !checklistEverOpened && !checklistOpen && currentState && !currentState.doneDate && currentState.ticks < 4) {
      chipHint.hidden = false;
    }
    if (sept?.isChapterDone(currentState)) chipHint.hidden = true; // @september
  }

  function showSayLine(sayId) {
    if (unifiedGuide()) return;
    const line = t(sayId);
    if (!line) return;
    clearTimeout(sayFadeTimer);
    clearTimeout(sayHideTimer);
    sayEl.textContent = line;
    sayEl.classList.remove('is-fading');
    sayEl.hidden = false;
    sayFadeTimer = setTimeout(() => {
      sayEl.classList.add('is-fading');
    }, SAY_FADE_MS);
    sayHideTimer = setTimeout(() => {
      sayEl.hidden = true;
      sayEl.classList.remove('is-fading');
    }, SAY_HIDE_MS);
  }

  function showDoneCard() {
    sept?.syncDoneCard(currentState); // @september
    dismissTitleCard();
    doneCardOpen = true;
    doneWrap.hidden = false;
  }

  function renderChip(force = false) {
    if (unifiedGuide()) {
      monthEl.hidden = true;
      chipBtn.hidden = true;
      chipHint.hidden = true;
      return;
    }
    if (sept?.renderChip(force)) return; // @september
    if (!active || !currentState) return;
    const done = !!(currentState.doneDate || currentState.ticks >= 4);
    const place = done ? '' : resolveCurrentPlace(currentState);
    const dist = done ? null : liveDistance;
    const sig = done ? 'done' : `${currentState.ticks}|${place}|${dist}`;
    if (!force && sig === lastChipSig) return;
    lastChipSig = sig;

    if (done) {
      chipIcon.innerHTML = ICONS.check;
      chipMon.textContent = '';
      chipMon.hidden = true;
      chipPlace.textContent = t('chip.done', { month: CHAPTER_ONE_MONTH });
      chipDist.textContent = '';
      chipDist.hidden = true;
      chipBtn.classList.add('is-done');
      chipBtn.setAttribute('aria-label', `${t('chip.done', { month: CHAPTER_ONE_MONTH })}. ${t('chip.open')}`);
      chipHint.hidden = true;
      return;
    }

    chipBtn.classList.remove('is-done');
    chipIcon.innerHTML = ICONS.pin;
    // Split approved chip template `{mon} · {place} · {n} m` around `{place}` so long place names ellipsize
    // while keeping the month prefix (phone) and metres suffix intact.
    const tpl = t('chip');
    const parts = tpl.split('{place}');
    const prefix = (parts[0] || '{mon} · ').replace(/\{mon\}/g, CHAPTER_ONE_SHORT);
    const suffix = dist != null
      ? (parts[1] || ' · {n} m').replace(/\{n\}/g, String(dist))
      : '';
    chipMon.textContent = prefix;
    chipMon.hidden = false;
    chipPlace.textContent = place;
    chipDist.textContent = suffix;
    chipDist.hidden = !suffix;
    const fullLabel = dist != null
      ? t('chip', { mon: CHAPTER_ONE_SHORT, place, n: dist })
      : `${prefix}${place}`;
    chipBtn.setAttribute('aria-label', `${fullLabel}. ${t('chip.open')}`);
  }

  function waitingAtLake() {
    return currentState?.ticks === 3 && !currentState.doneDate && liveAtLake && liveMinutes !== 0;
  }

  function renderSunsetPrompt(force = false) {
    if (sept?.renderPrompts(force)) return; // @september
    if (!active || !currentState) {
      sunsetBar.hidden = true;
      return;
    }
    const waiting = waitingAtLake();
    const sig = `${waiting}|${liveMinutes}`;
    if (!force && sig === lastSunsetSig) return;
    lastSunsetSig = sig;

    sunsetBar.hidden = !waiting;
    if (!waiting) return;
    if (liveMinutes !== null && liveMinutes > 0) {
      sunsetWaitEl.textContent = t('ch1.t4.wait', { m: liveMinutes });
      sunsetWaitEl.hidden = false;
    } else {
      sunsetWaitEl.hidden = true;
    }
  }

  function renderChecklist() {
    if (sept?.renderChecklist()) return; // @september
    if (!currentState) return;
    const building = resolveBuilding(currentState);
    lastBuilding = building;
    const items = checklistItems(dict, currentState, { building, colleges: collegeList });
    const showSkipInList = waitingAtLake();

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

      if (item.tick === 4 && showSkipInList) {
        const sub = h('div', 'yr-list-sunset');
        if (liveMinutes !== null && liveMinutes > 0) {
          sub.append(h('span', 'yr-list-wait', t('ch1.t4.wait', { m: liveMinutes })));
        }
        const skip = h('button', 'btn yr-list-skip', t('ch1.t4.skip'));
        skip.type = 'button';
        noStickyFocus(skip);
        skip.addEventListener('click', () => skipSunset());
        sub.append(skip);
        li.append(sub);
      }

      listUl.append(li);
    }
    listSoon.hidden = currentState.ticks < 4;
    sept?.afterAugustChecklist(); // @september
  }

  function renderYearPage() {
    if (sept?.renderYearPage()) return; // @september
    const st = year?.state ?? currentState;
    const rows = yearPageRows(dict, st);
    yearList.textContent = '';
    for (const row of rows) {
      const li = h('li', 'yr-year-row');
      li.dataset.status = row.status;
      const badge = h('span', 'yr-year-mark');
      badge.setAttribute('aria-hidden', 'true');
      if (row.status === 'done') badge.innerHTML = ICONS.check;
      li.append(badge, h('span', 'yr-year-text', row.text));
      yearList.append(li);
    }
    yearSaved.textContent = isPersistent() ? t('year.saved') : t('off.storage');
    syncResetUI();
  }

  function openYearPage() {
    ensureHudMounted();
    resetConfirming = false;
    renderYearPage();
    yearPageOpen = true;
    yearModal.hidden = false;
    syncModalLock();
    focusEl(yearClose);
  }

  function closeYearPage() {
    if (!yearPageOpen) return;
    yearPageOpen = false;
    resetConfirming = false;
    yearModal.hidden = true;
    syncModalLock();
    focusEl(chipBtn);
  }

  function performReset() {
    sept?.onReset(); // @september
    try { year?.reset?.(); } catch { /* ignore */ }
    forgetYear();
    // Open "Who are you?" immediately so the player can pick a hall/college (or tap Move in) with their look kept.
    openWho({ inGame: !isTitleShowing() });
  }

  function forgetYear() {
    currentState = year?.state ? { ...year.state } : null;
    active = false;
    doneShown = false;
    shownSay.clear();
    liveDistance = null;
    liveAtLake = false;
    liveMinutes = null;
    lastChipSig = '';
    lastSunsetSig = '';
    checklistEverOpened = false;
    clearTimeout(sayFadeTimer);
    clearTimeout(sayHideTimer);
    sayEl.hidden = true;

    closeYearPage();
    syncHudVisibility();
    renderDoors();
  }

  // =========================================================================
  // 4. Year EventTarget listeners
  // =========================================================================
  function onChapter(e) {
    const snap = e?.detail || year?.state || null;
    if (!snap) return;
    currentState = { ...snap };
    active = true;
    liveDistance = null;
    liveAtLake = false;
    liveMinutes = null;
    lastChipSig = '';
    lastSunsetSig = '';
    shownSay.clear();
    for (let k = 1; k <= (currentState.ticks || 0); k++) shownSay.add(k);
    doneShown = !!(currentState.doneDate || currentState.ticks >= 4);
    sept?.onChapter(currentState); // @september
    checklistOpen = false;
    doneCardOpen = false;

    renderDoors();
    syncHudVisibility();
    doneWrap.hidden = true;
    renderChip(true);
    renderSunsetPrompt(true);
    if (!doneShown) {
      showTitleCard(currentState);
    } else {
      dismissTitleCard();
    }
    // In case the lead creates the chapter adapter right after year.start() dispatches 'chapter', refresh once.
    queueMicrotask(() => {
      if (!active) return;
      renderChip(true);
      if (checklistOpen) renderChecklist();
    });
  }

  function onTick(e) {
    const snap = e?.detail || year?.state || null;
    if (!snap) return;
    currentState = { ...snap };
    if (sept?.onTick(currentState)) return; // @september
    const ticks = currentState.ticks;
    if (ticks >= 1 && ticks <= 4 && !shownSay.has(ticks)) {
      shownSay.add(ticks);
      const sayId = sayIdForTick(ticks, currentState.college, collegeList);
      if (sayId) showSayLine(sayId);
    }
    renderDoors();
    renderChip(true);
    renderSunsetPrompt(true);
    if (checklistOpen) renderChecklist();
    if (yearPageOpen) renderYearPage();
  }

  function onDone(e) {
    const snap = e?.detail || year?.state || null;
    if (snap) currentState = { ...snap };
    renderDoors();
    renderChip(true);
    renderSunsetPrompt(true);
    if (checklistOpen) renderChecklist();
    if (yearPageOpen) renderYearPage();
    if (!doneShown) {
      doneShown = true;
      showDoneCard();
    }
  }

  // Another tab saved the year. Show its state as a reload would: no say line, no completion card. A chapter
  // that is no longer the one on screen (another month or run) closes; the year started over clears the HUD.
  function onSync() {
    const snap = year?.state || null;
    if (!snap) {
      sept?.onReset(); // @september
      forgetYear();
      return;
    }
    if (whoOpen) closeWho({ restoreFocus: false });
    if (active && !sameChapter(snap, currentState)) {
      active = false;
      syncHudVisibility();
    }
    currentState = { ...snap };
    if (!active) {
      renderDoors();
      if (yearPageOpen) renderYearPage();
      return;
    }
    for (let k = 1; k <= (snap.ticks || 0); k++) shownSay.add(k);
    if (snap.doneDate) doneShown = true;
    onTick({ detail: snap });
    // A finished chapter opens without its title card after a reload; close one still open from the start here.
    if (snap.doneDate) dismissTitleCard();
  }

  if (year && typeof year.addEventListener === 'function') {
    year.addEventListener('chapter', onChapter);
    year.addEventListener('tick', onTick);
    year.addEventListener('done', onDone);
    year.addEventListener('sync', onSync);
  }

  // =========================================================================
  // 5. Global pointer & keyboard handlers (never block stick; clean Escape/Enter)
  // =========================================================================
  function onPointerDown(e) {
    if (!titleCardOpen || !titleDismissArmed) return;
    // Ignore clicks inside any modal or on the year chip/checklist so e.g. banner modal never hides the card early.
    if (e.target && e.target.closest && e.target.closest('.modal, .fullmap, .yr-modal, .yr-chip, .yr-list')) return;
    dismissTitleCard();
  }
  window.addEventListener('pointerdown', onPointerDown, true);

  function isTitleButtonTarget(target) {
    if (!target || target.tagName !== 'BUTTON' || target.hidden) return false;
    if (calmPanel) {
      if (isCalmCustomizing()) {
        return !!((titleEl && titleEl.contains(target) && !calmPanel.contains(target)) || (card && card.contains(target)));
      }
      return calmPanel.contains(target);
    }
    return !!(card && card.contains(target));
  }

  function onKeyDown(e) {
    const target = e.target;
    const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);

    // 1. Year Page modal open
    if (yearPageOpen) {
      if (e.key === 'Tab') {
        if (sept?.onYearPageTab(e)) return; // @september
        const controls = resetConfirming ? [yearClose, resetYes, resetNo] : [yearClose, resetBtn];
        const i = controls.indexOf(document.activeElement);
        const step = e.shiftKey ? -1 : 1;
        const next = i < 0 ? 0 : (i + step + controls.length) % controls.length;
        e.preventDefault();
        e.stopImmediatePropagation();
        focusEl(controls[next]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeYearPage();
        return;
      }
      if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.stopImmediatePropagation();
      }
      return;
    }

    // 2. "Who are you?" open (either on title screen or in-game after Start over)
    if (whoOpen) {
      if (!whoInGame && titleModalsOpen()) return;
      if (whoInGame && e.key === 'Tab') {
        const focused = document.activeElement;
        if (!whoEl.contains(focused) || focused === (e.shiftKey ? whoBack : whoGo)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          focusEl(e.shiftKey ? whoGo : whoBack);
          return;
        }
      }
      const choiceGroup = target?.parentElement;
      if ((choiceGroup === hallChipsWrap || choiceGroup === collegeChipsWrap) &&
          ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        const group = choiceGroup === hallChipsWrap ? hallButtons : collegeButtons;
        const current = group.findIndex(b => b.el === target);
        const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
        const next = group[(current + step + group.length) % group.length].el;
        e.preventDefault();
        e.stopImmediatePropagation();
        next.click();
        focusEl(next);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeWho();
        return;
      }
      if (e.key === 'Enter' && !typing) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (target && target.tagName === 'BUTTON' && whoEl.contains(target)) {
          target.click();
        } else if (!whoInGame || whoEl.contains(target)) {
          whoGo.click();
        }
        return;
      }
      if (whoInGame && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.stopImmediatePropagation();
      }
      return;
    }

    // 3. Title screen doors showing (or calm Customize view open — never intercept Enter during onboarding creation/welcome)
    const inOnboarding = !!(titleEl && (titleEl.classList.contains('onb-creating') || titleEl.classList.contains('onb-welcome') || titleEl.classList.contains('onb-ingame-cust')));
    if (isTitleShowing() && !titleModalsOpen() && !inOnboarding && e.key === 'Enter' && !typing) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (isTitleButtonTarget(target)) {
        target.click();
      } else if (isCalmCustomizing()) {
        const doneBtn = titleEl?.querySelector?.('.calm-done');
        if (doneBtn) doneBtn.click();
      } else {
        doorYear.click();
      }
      return;
    }

    // 4. In-game year overlays (Escape dismisses topmost)
    if (active && e.key === 'Escape' && !typing) {
      if (doneCardOpen) {
        e.preventDefault();
        e.stopImmediatePropagation();
        doneCardOpen = false;
        doneWrap.hidden = true;
        return;
      }
      if (checklistOpen) {
        e.preventDefault();
        e.stopImmediatePropagation();
        checklistOpen = false;
        syncChecklistUI();
        return;
      }
      if (titleCardOpen) {
        e.preventDefault();
        e.stopImmediatePropagation();
        dismissTitleCard();
      }
    }
  }
  window.addEventListener('keydown', onKeyDown, true);

  // Sync doors whenever titleEl transitions from hidden/hiding to visible.
  // Track previous visibility so class toggles while visible (calm-title, calm-cust, yr-who-active)
  // never close an open "Who are you?" card.
  let titleObserver = null;
  if (titleEl && typeof MutationObserver !== 'undefined') {
    titleObserver = new MutationObserver(() => {
      const showing = isTitleShowing();
      const becameVisible = showing && !wasTitleVisible;
      wasTitleVisible = showing;
      if (becameVisible) {
        if (whoOpen && !whoInGame) closeWho({ restoreFocus: false });
        renderDoors();
      }
    });
    titleObserver.observe(titleEl, { attributes: true, attributeFilter: ['hidden', 'class'] });
  }

  // Also observe uiRoot so .yr-hud moves inside .ui-hud as soon as HUD is constructed.
  let rootObserver = null;
  function watchUiRoot() {
    const root = getUiRoot();
    if (!root || root === card || root === titleEl) return;
    ensureHudMounted();
    if (root.querySelector?.('.ui-hud')) return;
    if (!rootObserver && typeof MutationObserver !== 'undefined') {
      rootObserver = new MutationObserver(() => {
        if (root.querySelector('.ui-hud')) {
          ensureHudMounted();
          rootObserver.disconnect();
          rootObserver = null;
        }
      });
      rootObserver.observe(root, { childList: true });
    }
  }

  function onResize() {
    lastDesktopTop = 0;
    syncDesktopAnchorTop();
  }
  window.addEventListener('resize', onResize);

  sept = opts.september ? createSeptember(opts.september, { // @september
    year, dict, t, hallList, collegeList, // @september
    getState: () => currentState, isActive: () => active, isPersistent, getChapter, getDistance: () => liveDistance, // @september
    isChecklistOpen: () => checklistOpen, setChecklistOpen: (v) => { checklistOpen = v; }, // @september
    isTitleCardOpen: () => titleCardOpen, setTitleCardOpen: (v) => { titleCardOpen = v; }, setTitleDismissArmed: (v) => { titleDismissArmed = v; }, // @september
    isDoneCardOpen: () => doneCardOpen, setDoneCardOpen: (v) => { doneCardOpen = v; }, setDoneShown: (v) => { doneShown = v; }, // @september
    isYearPageOpen: () => yearPageOpen, setYearPageOpen: (v) => { yearPageOpen = v; }, // @september
    isResetConfirming: () => resetConfirming, setResetConfirming: (v) => { resetConfirming = v; }, // @september
    shownSay, getChipSig: () => lastChipSig, setChipSig: (s) => { lastChipSig = s; }, setLastBuilding: (b) => { lastBuilding = b; }, // @september
    clearSayTimers: () => { clearTimeout(sayFadeTimer); clearTimeout(sayHideTimer); }, setSayTimers: (f, h2) => { sayFadeTimer = f; sayHideTimer = h2; }, // @september
    syncChecklistUI, syncResetUI, syncModalLock, dismissTitleCard, renderDoors, renderChip, renderSunsetPrompt, renderChecklist, renderYearPage, focusEl, // @september
    els: { // @september
      hudLayer, anchor, monthEl, sunsetBar, chipBtn, chipIcon, chipMon, chipPlace, chipDist, chipHint, // @september
      listCard, listTitles, listUl, listSoon, listFoot, openYearBtn, // @september
      titleCardWrap, titleCard, tcKicker, tcTitle, tcBody, sayEl, // @september
      doneWrap, doneTitle, doneBody, doneActions, doneYearBtn, // @september
      yearModal, yearCard, yearClose, yearList, yearSaved, resetBtn, resetYes, resetNo, // @september
      doorYear, doorYearTitle, doorYearSub, footStorageNote, // @september
    }, // @september
  }) : null; // @september
  if (sept && opts.october) sept = withOctober(sept, opts.october); // @october
  // Initial render (and re-check after createTitle returns and ui/index.js inserts .ui-title into #ui)
  renderDoors();
  watchUiRoot();
  queueMicrotask(watchUiRoot);

  // =========================================================================
  // 6. Per-frame update handle
  // =========================================================================
  function update(info) {
    if (!active || !info) return;
    ensureHudMounted();
    if (!lastDesktopTop) syncDesktopAnchorTop();
    if (info.moving && titleCardOpen) {
      dismissTitleCard();
    }
    const nextDist = formatDistanceMetres(info.distance);
    const nextLake = !!info.atLake;
    const nextMin = formatMinutesToSunset(info.minutesToSunset);
    const sunsetChanged = nextLake !== liveAtLake || nextMin !== liveMinutes;
    liveDistance = nextDist;
    liveAtLake = nextLake;
    liveMinutes = nextMin;
    sept?.update(info); // @september

    renderChip(false);
    renderSunsetPrompt(false);

    if (checklistOpen) {
      const b = resolveBuilding(currentState);
      if (sunsetChanged || b !== lastBuilding) {
        renderChecklist();
      }
    }
    sept?.syncOpenChecklist(); // @september
  }

  function dispose() {
    sept?.dispose(); // @september
    clearTimeout(sayFadeTimer);
    clearTimeout(sayHideTimer);
    if (year && typeof year.removeEventListener === 'function') {
      year.removeEventListener('chapter', onChapter);
      year.removeEventListener('tick', onTick);
      year.removeEventListener('done', onDone);
      year.removeEventListener('sync', onSync);
    }
    window.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('resize', onResize);
    titleObserver?.disconnect();
    rootObserver?.disconnect();
    closeWho({ restoreFocus: false });
    detachCalmPanel();
    doorsWrap.remove();
    footStorageNote.remove();
    whoEl.remove();
    hudLayer.remove();
    yearModal.remove();
    whoModal.remove();
    if (origPlay) {
      restorePlayFocus(origPlay, origPlayFocusState);
      origPlayFocusState = null;
      origPlay.hidden = false;
    }
    if (foot) foot.classList.remove('yr-mounted', 'yr-calm-foot');
    if (card) card.classList.remove('yr-card-mounted', 'yr-who-open', 'yr-who-expanded');
    if (titleEl) titleEl.classList.remove('yr-who-active');
  }

  return { update, dispose, moveDoorsTo, openYearPage, dismissTitleCard };
}
