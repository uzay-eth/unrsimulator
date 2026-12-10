// Snowball fight UI (Lane S):
//   - 5 small carried-snowball icons right above the Throw control
//   - Contextual Scoop button (touch + desktop) that appears near a snow pile with circular 1.5s progress ring
//   - Hold-to-aim Throw button (F on desktop, hold + thumb-drag aim on phone; NEVER throws on scene click/tap)
//   - Compact Duel score & countdown banner during an active snowball duel
//   - Session tally pill & detail card + "Snowball fights" setting switch
//   - Completely hidden whenever `seasonActive === false` (e.g., First Year warm months like August)

const SNOW_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2v20M2 12h20M4.9 4.9l14.2 14.2M19.1 4.9L4.9 19.1"/><circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"/></svg>';
const SCOOP_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 17c2-4 5-6 8-6s6 2 8 6"/><path d="M2 19h20"/><circle cx="12" cy="7.5" r="3" fill="currentColor" stroke="none"/></svg>';

const RING_R = 34;
const RING_C = 2 * Math.PI * RING_R;
const SCOOP_R = 28;
const SCOOP_C = 2 * Math.PI * SCOOP_R;

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function fmtDuelTime(secs) {
  const s = Math.max(0, Math.ceil(Number(secs) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

/** Phone HUD (docs/designs/phone-hud.md, 1): are the carry row ("0/5") and THROW drawn? On a phone only while there is
 *  snow to use: a snowball carried, the owner's infinite-snow perk, a pile in scoop reach (the row comes with the Scoop
 *  button, as the invitation to scoop), a scoop or a throw under way, or a duel running. A desktop always draws them, as
 *  before (its key hints stay too). Pure: reads only the snapshot the snow system hands the UI. */
export function snowControlsShown(snap, { phone = false } = {}) {
  if (!phone) return true;
  if (!snap) return false;
  return (Number(snap.carry) || 0) > 0 || snap.infinite === true || !!snap.nearPile || !!snap.gathering
    || !!snap.charging || !!snap.aiming || !!(snap.activeDuel && snap.activeDuel.active !== false);
}

/** How the row and THROW are drawn: 'shown'; 'room' (not drawn, not touchable, but keeping their place, while the
 *  session tally pill or its card stands above them: the pill is drawn for its full time and never moves onto another
 *  control); or 'hidden' (no box at all). Pure. */
export function snowControlsState(snap, { phone = false, tallyShown = false } = {}) {
  if (snowControlsShown(snap, { phone })) return 'shown';
  return tallyShown ? 'room' : 'hidden';
}

export function createSnowUI({ api, snowApi, hudRoot, settingsBody, onSubscribe, throw2 = false, throw2UI = null }) {
  // 1. Throw + Carry icons + Scoop + Tally cluster
  const wrap = el('div', 'snow-throw-wrap');

  const card = el('div', 'snow-tally-card');
  card.hidden = true;
  const cardHead = el('div', 'snow-card-head');
  const cardTitle = el('span', 'snow-card-title', 'Warming Up');
  const cardX = el('button', 'snow-card-x', '×');
  cardX.type = 'button';
  cardX.setAttribute('aria-label', 'Close session tally');
  cardHead.append(cardTitle, cardX);
  const cardRows = el('div', 'snow-card-rows');
  const cardNote = el('p', 'snow-card-note', 'Your session tally only. Not a leaderboard.');
  card.append(cardHead, cardRows, cardNote);

  const pill = el('button', 'snow-tally-pill');
  pill.type = 'button';
  pill.setAttribute('aria-label', 'Snowball session tally');
  const pillIc = el('span'); pillIc.innerHTML = SNOW_SVG;
  const pillTitle = el('span', 'snow-tally-title', 'Snowballs');
  const pillHits = el('span', 'snow-tally-hits', '0 hits');
  const pillStreak = el('span', 'snow-tally-streak');
  pillStreak.hidden = true;
  pill.append(pillIc, pillTitle, pillHits, pillStreak);
  pill.addEventListener('click', (e) => {
    e.stopPropagation();
    card.hidden = !card.hidden;
    applyControls();
    pill.blur();
  });
  cardX.addEventListener('click', (e) => {
    e.stopPropagation();
    card.hidden = true;
    applyControls();
  });

  // 5 compact snowball carry icons
  const carryRow = el('div', 'snow-carry-row');
  carryRow.setAttribute('role', 'status');
  carryRow.setAttribute('aria-label', 'Snowballs carried: 0 of 5');
  const carrySlots = [];
  for (let i = 0; i < 5; i++) {
    const dot = el('span', 'snow-carry-ball');
    carryRow.append(dot);
    carrySlots.push(dot);
  }
  const carryCountTxt = el('span', 'snow-carry-num', '0/5');
  carryRow.append(carryCountTxt);

  // Action buttons row: contextual Scoop button + Throw button
  const btnRow = el('div', 'snow-btn-row');

  const scoopBtn = el('button', 'snow-scoop-btn');
  scoopBtn.type = 'button';
  scoopBtn.hidden = true;
  scoopBtn.tabIndex = -1;
  scoopBtn.setAttribute('aria-label', 'Hold to scoop and pack snowballs');
  scoopBtn.title = 'Hold Ctrl (or X) or hold Scoop at a snow pile to pack snowballs';
  scoopBtn.innerHTML = `<svg class="snow-scoop-ring" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="${SCOOP_R}" stroke-dasharray="${SCOOP_C.toFixed(1)}" stroke-dashoffset="${SCOOP_C.toFixed(1)}"/></svg><span class="snow-scoop-ic">${SCOOP_SVG}</span><span class="snow-scoop-lb">Scoop</span><span class="snow-scoop-key">Ctrl</span>`;
  const scoopCircle = scoopBtn.querySelector('.snow-scoop-ring circle');

  let scoopPtr = null;
  scoopBtn.addEventListener('pointerdown', (e) => {
    if (!snowApi.optIn || !snowApi.seasonActive) return;
    e.preventDefault();
    e.stopPropagation();
    scoopPtr = e.pointerId;
    try { scoopBtn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    scoopBtn.classList.add('is-scooping');
    snowApi.startGather();
  });
  const endScoopPtr = (e) => {
    if (scoopPtr === null || e.pointerId !== scoopPtr) return;
    scoopPtr = null;
    scoopBtn.classList.remove('is-scooping');
    snowApi.stopGather();
  };
  scoopBtn.addEventListener('pointerup', endScoopPtr);
  scoopBtn.addEventListener('pointercancel', endScoopPtr);
  scoopBtn.addEventListener('lostpointercapture', endScoopPtr);
  scoopBtn.addEventListener('contextmenu', (e) => e.preventDefault());

  const throwBtn = el('button', 'snow-throw-btn is-empty');
  throwBtn.type = 'button';
  throwBtn.setAttribute('aria-label', throw2 ? 'Aim and throw snowball' : 'Hold to aim and throw snowball');
  throwBtn.title = throw2
    ? 'Click to toggle mouse throw, or hold F / Throw to aim and release'
    : 'Hold F or hold Throw to aim, release to throw';
  throwBtn.tabIndex = -1;
  throwBtn.innerHTML = `<svg class="snow-charge-ring" viewBox="0 0 76 76" aria-hidden="true"><circle cx="38" cy="38" r="${RING_R}" stroke-dasharray="${RING_C.toFixed(1)}" stroke-dashoffset="${RING_C.toFixed(1)}"/></svg><span class="snow-throw-ic">${SNOW_SVG}</span><span class="snow-throw-lb">Throw</span><span class="snow-throw-key">F</span>`;
  const ringCircle = throwBtn.querySelector('.snow-charge-ring circle');

  // Hold-to-aim & release-to-throw pointer handling (touch drag nudges aim cleanly; Throw2 desktop click arms mouse aim)
  let activePtr = null;
  throwBtn.addEventListener('pointerdown', (e) => {
    if (!snowApi.optIn || !snowApi.seasonActive) return;
    e.preventDefault();
    e.stopPropagation();
    const isTouch = e.pointerType === 'touch' || !!api?.isMobile;
    if (throw2 && !isTouch) {
      if (snowApi.carryCount < 1) snowApi.startCharge();
      else snowApi.toggleArmed?.();
      throwBtn.blur();
      return;
    }
    activePtr = { id: e.pointerId, x: e.clientX, y: e.clientY, isTouch, inCancel: false };
    try { throwBtn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const started = snowApi.startCharge();
    if (started) {
      throwBtn.classList.add('is-charging');
      if (throw2 && isTouch) throw2UI?.setTouchCancel?.(true, false);
    }
  });
  throwBtn.addEventListener('pointermove', (e) => {
    if (!activePtr || e.pointerId !== activePtr.id) return;
    const dx = e.clientX - activePtr.x;
    const dy = e.clientY - activePtr.y;
    activePtr.x = e.clientX;
    activePtr.y = e.clientY;
    if (activePtr.isTouch && throw2 && throw2UI) {
      const overCancel = throw2UI.isPointInCancel(e.clientX, e.clientY);
      if (overCancel !== activePtr.inCancel) {
        activePtr.inCancel = overCancel;
        throw2UI.setTouchCancel(true, overCancel);
      }
      if (!overCancel && (dx || dy) && api?.input?.setLook) {
        api.input.setLook(dx * 0.95, dy * 0.62);
      }
    } else if (activePtr.isTouch && (dx || dy) && api?.input?.setLook) {
      api.input.setLook(dx * 0.9, dy * 0.55);
    }
    e.preventDefault();
  });
  const endPtr = (e) => {
    if (!activePtr || e.pointerId !== activePtr.id) return;
    const wasCancel = activePtr.inCancel;
    activePtr = null;
    throwBtn.classList.remove('is-charging', 'is-locked');
    if (throw2) throw2UI?.setTouchCancel?.(false, false);
    if (e.type === 'pointerup' && !wasCancel) snowApi.releaseCharge();
    else snowApi.cancelCharge();
  };
  throwBtn.addEventListener('pointerup', endPtr);
  throwBtn.addEventListener('pointercancel', endPtr);
  throwBtn.addEventListener('lostpointercapture', endPtr);
  throwBtn.addEventListener('contextmenu', (e) => e.preventDefault());

  btnRow.append(scoopBtn, throwBtn);

  // Contextual small hint below/beside Scoop when near a pile
  const pileHint = el('div', 'snow-pile-hint');
  pileHint.hidden = true;

  wrap.append(card, pill, carryRow, pileHint, btnRow);

  // 2. Active Duel banner (hidden when no duel is running)
  const duelBar = el('div', 'snow-duel-bar');
  duelBar.hidden = true;
  const duelLabel = el('span', 'snow-duel-label', 'Snowball Duel');
  const duelScore = el('strong', 'snow-duel-score', '0 – 0');
  const duelTime = el('span', 'snow-duel-time', '1:30');
  duelBar.append(duelLabel, duelScore, duelTime);

  // 3. Floating hit / title / empty-carry pop
  const pop = el('div', 'snow-pop');
  pop.setAttribute('aria-live', 'polite');

  hudRoot?.append(wrap, duelBar, pop);

  // The key row at the bottom of the screen names every other action; snow's two keys belong in it (desktop only:
  // on a phone the Scoop and Throw buttons are their own labels).
  let hintSpans = null;
  const keyHint = hudRoot?.querySelector?.('.hud-hint');
  if (keyHint && !api?.isMobile) {
    const scoopKey = el('span', 'snow-key-hint'); scoopKey.innerHTML = '<kbd>Ctrl</kbd> scoop snow';
    const throwKey = el('span', 'snow-key-hint');
    throwKey.innerHTML = throw2
      ? '<kbd>F</kbd> aim &amp; throw (or Left-Click in duel)'
      : '<kbd>F</kbd> hold to aim, release to throw';
    keyHint.append(scoopKey, throwKey);
    hintSpans = [scoopKey, throwKey];
  }

  // 4. "Snowball fights" switch inside existing Settings modal
  let optSwitch = null;
  let optSection = null;
  if (settingsBody) {
    optSection = el('div', 'snow-set-sec');
    optSwitch = el('button', 'set-switch');
    optSwitch.type = 'button';
    optSwitch.setAttribute('role', 'switch');
    optSwitch.setAttribute('aria-checked', 'true');
    const txt = el('span', 'set-switch-t');
    txt.append(
      el('span', 'set-switch-n', 'Snowball fights'),
      el('span', 'set-switch-s', 'Gather snow from piles, aim and throw. Turn off so nobody can hit you and you cannot throw.'),
    );
    optSwitch.append(txt, el('span', 'set-switch-knob'));
    optSwitch.addEventListener('click', () => {
      snowApi.setOptIn(!snowApi.optIn);
      optSwitch.blur();
    });
    optSection.append(optSwitch);
    settingsBody.append(optSection);
  }

  function showPop(text, long = false) {
    if (!text) return;
    pop.textContent = text;
    pop.classList.remove('go', 'is-long');
    void pop.offsetWidth;
    pop.classList.toggle('is-long', !!long); // a hint to read (where the snow is) stays longer than a hit pop
    pop.classList.add('go');
  }

  function renderCard(t, carry, maxCarry, infinite = false) {
    cardTitle.textContent = t.title;
    cardRows.textContent = '';
    const rows = [
      ['Carrying', infinite ? '∞' : `${carry} / ${maxCarry}`],
      ['Session hits', String(t.hits)],
      ['Current streak', String(t.streak)],
      ['Best streak', String(t.bestStreak)],
      ['Snowballs thrown', String(t.thrown)],
      ['Snowballs packed', String(t.gathered || 0)],
    ];
    if (t.campusHits > 0) rows.splice(2, 0, ['Campus hits', String(t.campusHits)]);
    if (t.targetHits > 0) rows.push(['Quad targets', String(t.targetHits)]);
    if (t.timesHit > 0) rows.push(['Times splatted', String(t.timesHit)]);
    for (const [label, val] of rows) {
      const r = el('div', 'snow-card-row');
      r.append(el('span', null, label), el('strong', null, val));
      cardRows.append(r);
    }
  }

  function setCharge(frac, locked) {
    const f = Math.max(0, Math.min(1, Number(frac) || 0));
    ringCircle.style.strokeDashoffset = (RING_C * (1 - f)).toFixed(1);
    throwBtn.classList.toggle('is-charging', f > 0.01);
    throwBtn.classList.toggle('is-locked', f > 0.01 && !!locked);
  }

  function setGatherProgress(frac, gathering) {
    const f = Math.max(0, Math.min(1, Number(frac) || 0));
    scoopCircle.style.strokeDashoffset = (SCOOP_C * (1 - f)).toFixed(1);
    scoopBtn.classList.toggle('is-scooping', !!gathering);
  }

  function renderCarry(carry, maxCarry, infinite = false) {
    // the server's owner perk: every slot full and an infinity sign in place of the count
    carryRow.classList.toggle('is-infinite', infinite);
    carryRow.setAttribute('aria-label', infinite ? 'Snowballs carried: unlimited' : `Snowballs carried: ${carry} of ${maxCarry}`);
    carryCountTxt.textContent = infinite ? '∞' : `${carry}/${maxCarry}`;
    for (let i = 0; i < carrySlots.length; i++) {
      carrySlots[i].classList.toggle('is-filled', infinite || i < carry);
    }
    throwBtn.classList.toggle('is-empty', !infinite && carry <= 0);
  }

  // Phone: the row and THROW only while there is snow to use (snowControlsShown). While the session tally pill is up
  // (after a hit) they keep their room, drawn as nothing (visibility), so the pill above them never moves; otherwise
  // they are hidden outright.
  let lastSnap = null, duelNow = null;
  function applyControls() {
    if (!lastSnap) return;
    const phone = !!api?.isMobile;
    const snap = duelNow && !lastSnap.activeDuel ? { ...lastSnap, activeDuel: duelNow } : lastSnap;
    const st = snowControlsState(snap, { phone, tallyShown: !pill.hidden || !card.hidden });
    for (const n of [carryRow, throwBtn]) {
      if (n.hidden !== (st === 'hidden')) n.hidden = st === 'hidden';
      if (n.classList.contains('is-snow-ghost') !== (st === 'room')) n.classList.toggle('is-snow-ghost', st === 'room');
    }
  }

  function updateDuel(duel) {
    // called every frame by the snow system as well: a duel that starts between two snapshots shows THROW at once
    const d = duel && duel.active ? duel : null;
    if (d !== duelNow) { duelNow = d; applyControls(); }
    // with the MMO shell on, its duel panel is the one score a player reads (src/mmo/index.js); this bar is for a
    // build without it
    if (!duel || !duel.active || api?.mmo) {
      duelBar.hidden = true;
      return;
    }
    duelBar.hidden = false;
    duelLabel.textContent = `Duel · first to ${duel.firstTo}`;
    duelScore.textContent = `${duel.score.self} – ${duel.score.opponent}`;
    duelTime.textContent = fmtDuelTime(duel.remainingSeconds);
  }

  const unsub = onSubscribe?.((snap, ev) => {
    const on = !!snap.optIn && !!snap.seasonActive;
    wrap.hidden = !on;
    if (!on) {
      card.hidden = true;
      duelBar.hidden = true;
    }
    if (optSwitch) optSwitch.setAttribute('aria-checked', String(!!snap.optIn));
    if (hintSpans) for (const sp of hintSpans) sp.hidden = !on;
    if (optSection) optSection.hidden = !snap.seasonActive;

    const carry = snap.carry ?? 0;
    const maxCarry = snap.maxCarry ?? 5;
    const infinite = snap.infinite === true;
    renderCarry(carry, maxCarry, infinite);
    if (throw2) throwBtn.classList.toggle('is-armed', !!snap.armed);
    setGatherProgress(snap.gatherProgress || 0, snap.gathering);
    updateDuel(snap.activeDuel);

    // Show contextual Scoop button whenever near a snow pile (and not full)
    const np = snap.nearPile;
    const showScoop = on && !infinite && !!np && (np.stock > 0 || snap.gathering) && carry < maxCarry;
    scoopBtn.hidden = !showScoop;
    scoopBtn.disabled = !np || (np.stock <= 0 && !snap.gathering);

    if (on && np && !infinite) {
      if (carry >= maxCarry) {
        pileHint.hidden = false;
        pileHint.textContent = 'Carrying max (5/5)';
      } else if (np.stock <= 0) {
        pileHint.hidden = false;
        pileHint.textContent = 'Pile depleted · regrowing…';
      } else if (snap.gathering) {
        pileHint.hidden = false;
        pileHint.textContent = 'Packing snowball…';
      } else {
        pileHint.hidden = false;
        pileHint.textContent = api?.isMobile ? 'Hold Scoop to pack snowballs' : 'Hold Ctrl to scoop snowballs';
      }
    } else {
      pileHint.hidden = true;
    }

    const t = snap.tally;
    pill.classList.toggle('is-zero', t.hits === 0);
    pill.hidden = t.hits === 0;
    pillTitle.textContent = t.title;
    pillHits.textContent = `${t.hits} ${t.hits === 1 ? 'hit' : 'hits'}`;
    if (t.streak >= 2) {
      pillStreak.hidden = false;
      pillStreak.textContent = `${t.streak}x`;
    } else {
      pillStreak.hidden = true;
    }
    renderCard(t, carry, maxCarry, infinite);
    lastSnap = snap;
    applyControls();

    if (ev?.kind === 'hit') {
      if (ev.newTitle) showPop(`New title: ${ev.newTitle}!`);
      else if (ev.streakMilestone) showPop(`${ev.streakMilestone}x Streak!`);
      else if (ev.targetKind === 'target') showPop(`Bullseye! (${ev.who})`);
      else if (ev.targetKind === 'campus') showPop(`Hit ${ev.who}!`);
    } else if (ev?.kind === 'got_hit') {
      showPop(ev.text || 'Splatted!');
    } else if (ev?.kind === 'empty') {
      showPop(ev.text || 'No snowballs: scoop at a snow pile (hold Ctrl)', true);
    } else if (ev?.kind === 'gather') {
      if (carry >= maxCarry) showPop('Packed 5/5 snowballs!');
    } else if (ev?.kind === 'duel') {
      if (ev.text && !api?.mmo) showPop(ev.text);
    } else if (ev?.kind === 'opt') {
      showPop(snap.optIn ? 'Snowball fights on' : 'Snowball fights off');
    }
  });

  return {
    setCharge,
    setGatherProgress,
    updateDuel,
    el: wrap,
    scoopBtn,
    throwBtn,
    carryRow,
    optSwitch,
    dispose() {
      unsub?.();
      wrap.remove();
      duelBar.remove();
      pop.remove();
      if (hintSpans) for (const sp of hintSpans) sp.remove();
      optSection?.remove();
    },
  };
}
