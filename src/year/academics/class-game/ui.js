// Interactive 2-4 minute course mini-game modal controller & 4 reusable step renderers (quiz, sort, diagram, sim).
// Server-authoritative: never holds answer keys; submits every step answer to the server and renders
// post-answer explanations with manual Next advancement.
import { h } from '../../../ui/util.js';
import { evaluateSim } from '../../../../shared/class-games.js';
import { renderDiagramSvg } from './diagrams.js';
import { ECON_BUILD } from '../../../econ/build-flag.js';
import { lessonPassText } from '../../../firstclass/screens.js';

const TYPE_LABELS = Object.freeze({
  quiz: 'Concept Check',
  sort: 'Sort & Classify',
  diagram: 'Label the Diagram',
  sim: 'Interactive Lab',
});

const LETTERS = ['A', 'B', 'C', 'D'];

const NAV_KEYS = new Set(['Tab', 'Enter', ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);

export function createClassGameUI({ engine, api, ui, client, root } = {}) {
  const uiRoot = root || document.getElementById('ui') || document.body;

  let backdrop = null;
  let challenge = null;
  let stage = 'brief';       // 'brief' | 'step' | 'done' | 'failed'
  let stepIndex = 0;
  let submitting = false;
  let stepLocked = false;    // true after step passes while player reads explanation before clicking Next
  let wrongAttempts = 0;
  let maxWrongAttempts = 3;
  let lastFeedback = null;
  let inlineError = '';
  let completionData = null;

  // Per-step draft answer state
  let quizChoice = null;
  let sortMap = {};
  let diagramMap = {};
  let diagramSelectedPin = null;
  let simValues = {};

  let ownsModalLock = false;
  let addedHasModal = false;

  function setModalLock(on) {
    const next = !!on;
    if (next === ownsModalLock) return;
    ownsModalLock = next;
    const hud = document.querySelector('.ui-hud');
    const gateOpen = !next && !!document.querySelector('.yr-gate-backdrop:not([hidden])');
    if (hud) {
      if (next || !gateOpen) hud.classList.toggle('yr-has-modal', next);
      if (next) {
        addedHasModal = !hud.classList.contains('has-modal');
        if (addedHasModal) hud.classList.add('has-modal');
      } else if (addedHasModal) {
        if (!gateOpen) hud.classList.remove('has-modal');
        addedHasModal = false;
      }
    }
    if (uiRoot && uiRoot !== document.body && (next || !gateOpen)) uiRoot.classList.toggle('yr-has-modal', next);
  }

  function initStepDraft(step) {
    stepLocked = false;
    submitting = false;
    lastFeedback = null;
    inlineError = '';
    quizChoice = null;
    sortMap = {};
    diagramMap = {};
    diagramSelectedPin = step?.type === 'diagram' && step.hotspots?.length ? step.hotspots[0].id : null;
    simValues = {};
    if (step?.type === 'sim' && Array.isArray(step.controls)) {
      for (const c of step.controls) simValues[c.id] = c.initial;
    }
  }

  function closeModal({ notifyServer = false } = {}) {
    if (notifyServer && challenge && (stage === 'brief' || stage === 'step') && !completionData) {
      client?.cancelClass?.(challenge.cid);
    }
    if (backdrop) {
      backdrop.remove();
      backdrop = null;
    }
    challenge = null;
    stage = 'brief';
    submitting = false;
    stepLocked = false;
    lastFeedback = null;
    inlineError = '';
    completionData = null;
    setModalLock(false);
  }

  /** Capture-phase key gate shared by api.activateYearControl (runs inside hud.js before chat/hotkeys) and window fallback. */
  function interceptModalKey(e) {
    if (!backdrop || !challenge) return false;
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation?.();
      e.stopPropagation();
      closeModal({ notifyServer: true });
      return true;
    }
    if (stage === 'step' && !stepLocked && !submitting) {
      const step = challenge.lesson.steps[stepIndex];
      if (step?.type === 'quiz' && /^[1-4]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        if (idx < step.choices.length) {
          e.preventDefault();
          e.stopImmediatePropagation?.();
          e.stopPropagation();
          quizChoice = idx;
          inlineError = '';
          render();
          return true;
        }
      }
    }
    const inside = !!(e.target && backdrop.contains(e.target));
    if (inside && NAV_KEYS.has(e.key)) {
      // Return true to api.activateYearControl so hud.js skips Enter->chat and hotkeys;
      // backdrop's bubble-phase stopPropagation keeps Arrow/Space/Enter from reaching engine/input.js
      // while native focused buttons, sliders, and SVG pins still handle the key normally.
      return true;
    }
    // Outside-modal focus or game hotkeys (WASD, 1-8, G/C/H/I/J/M/B/E/R/T/F/P, etc.): block completely.
    e.stopImmediatePropagation?.();
    e.stopPropagation();
    if (!inside || e.key === ' ' || e.key.startsWith('Arrow')) {
      e.preventDefault();
    }
    if (!inside) {
      backdrop.querySelector('.cg-modal')?.focus?.({ preventScroll: true });
    }
    return true;
  }

  function onKeyDown(e) {
    if (!backdrop || !challenge) return;
    interceptModalKey(e);
  }

  function currentDraftReady(step) {
    if (!step) return false;
    if (step.type === 'quiz') return Number.isInteger(quizChoice);
    if (step.type === 'sort') return step.items.every((it) => typeof sortMap[it.id] === 'string' && sortMap[it.id].length > 0);
    if (step.type === 'diagram') return step.hotspots.every((hs) => typeof diagramMap[hs.id] === 'string' && diagramMap[hs.id].length > 0);
    if (step.type === 'sim') return step.controls.every((c) => Number.isFinite(Number(simValues[c.id])));
    return false;
  }

  function currentDraftPayload(step) {
    if (step.type === 'quiz') return quizChoice;
    if (step.type === 'sort') return { ...sortMap };
    if (step.type === 'diagram') return { ...diagramMap };
    if (step.type === 'sim') return { ...simValues };
    return null;
  }

  function submitCurrentStep() {
    if (!challenge || stage !== 'step' || submitting || stepLocked) return;
    const step = challenge.lesson.steps[stepIndex];
    if (!currentDraftReady(step)) {
      inlineError = step.type === 'quiz'
        ? 'Select an answer choice first.'
        : step.type === 'sort'
          ? 'Assign every card to a category before checking.'
          : step.type === 'diagram'
            ? 'Label every numbered pin on the diagram before checking.'
            : 'Adjust the controls to meet the lab goal.';
      render();
      return;
    }
    inlineError = '';
    submitting = true;
    render();
    const sent = client?.submitClassAnswer?.(challenge.cid, stepIndex, currentDraftPayload(step));
    if (!sent) {
      submitting = false;
      inlineError = 'Connection unavailable. Reconnect to submit your answer.';
      render();
    }
  }

  function advanceAfterCorrect() {
    if (!challenge || !stepLocked) return;
    if (completionData) {
      stage = 'done';
      render();
      return;
    }
    stepIndex++;
    if (stepIndex >= challenge.lesson.steps.length) {
      closeModal({ notifyServer: false });
      return;
    }
    initStepDraft(challenge.lesson.steps[stepIndex]);
    render();
  }

  function renderHeader() {
    const head = h('header', 'cg-head');
    const titleWrap = h('div', 'cg-head-main');
    const kicker = h('div', 'cg-kicker');
    kicker.append(
      h('span', 'cg-dot'),
      h('span', '', `${challenge.courseTitle} · Session ${challenge.sessionNum}/${challenge.sessionsRequired}`),
    );
    const title = h('h2', 'cg-title', challenge.lesson.title);
    titleWrap.append(kicker, title);

    const right = h('div', 'cg-head-right');
    const heartsLeft = Math.max(0, maxWrongAttempts - wrongAttempts);
    const hearts = h('div', 'cg-hearts');
    hearts.setAttribute('aria-label', `${heartsLeft} of ${maxWrongAttempts} tries remaining`);
    hearts.title = `${heartsLeft} of ${maxWrongAttempts} tries remaining`;
    for (let i = 0; i < maxWrongAttempts; i++) {
      hearts.append(h('span', 'cg-heart' + (i < heartsLeft ? ' is-full' : ' is-used'), i < heartsLeft ? '♥' : '♡'));
    }

    const closeBtn = h('button', 'cg-close', '×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Leave class session');
    closeBtn.addEventListener('click', () => closeModal({ notifyServer: true }));

    right.append(hearts, closeBtn);
    head.append(titleWrap, right);

    // Step progress strip
    const stepsBar = h('div', 'cg-steps-bar');
    const total = challenge.lesson.steps.length;
    const briefPill = h('span', 'cg-step-pill' + (stage === 'brief' ? ' is-cur' : ' is-done'), 'Brief');
    stepsBar.append(briefPill);
    for (let i = 0; i < total; i++) {
      const done = stage === 'done' || (stage === 'step' && (i < stepIndex || (i === stepIndex && stepLocked)));
      const cur = stage === 'step' && i === stepIndex && !stepLocked;
      const pill = h('span', 'cg-step-pill' + (done ? ' is-done' : (cur ? ' is-cur' : '')), `${i + 1}. ${TYPE_LABELS[challenge.lesson.steps[i].type] || 'Activity'}`);
      stepsBar.append(pill);
    }

    const wrap = h('div', 'cg-top');
    wrap.append(head, stepsBar);
    return wrap;
  }

  function renderBrief() {
    const body = h('div', 'cg-body allow-scroll');
    body.setAttribute('data-cg-stage', 'brief');

    const skillBox = h('div', 'cg-skill-chip');
    skillBox.append(h('span', 'cg-skill-k', 'Skill focus'), h('strong', '', challenge.lesson.skill));

    const briefCard = h('div', 'cg-brief-card');
    briefCard.append(h('h3', 'cg-sec-title', 'Concept Brief'), h('p', 'cg-brief-text', challenge.lesson.brief));

    const plan = h('div', 'cg-plan');
    plan.append(h('div', 'cg-plan-title', 'In this 2–4 minute session:'));
    const list = h('ol', 'cg-plan-list');
    challenge.lesson.steps.forEach((s, idx) => {
      list.append(h('li', '', `Step ${idx + 1}: ${TYPE_LABELS[s.type] || s.type}`));
    });
    plan.append(list);

    const src = h('div', 'cg-source', `Source: ${challenge.lesson.source}`);

    const foot = h('div', 'cg-actions cg-foot');
    const beginBtn = h('button', 'cg-btn cg-btn-pri', 'Begin Lesson →');
    beginBtn.type = 'button';
    beginBtn.setAttribute('data-cg-begin', '1');
    beginBtn.addEventListener('click', () => {
      stage = 'step';
      stepIndex = 0;
      initStepDraft(challenge.lesson.steps[0]);
      render();
    });
    const leaveBtn = h('button', 'cg-btn cg-btn-ghost', 'Leave');
    leaveBtn.type = 'button';
    leaveBtn.addEventListener('click', () => closeModal({ notifyServer: true }));
    foot.append(leaveBtn, beginBtn);

    body.append(skillBox, briefCard, plan, src);
    return { body, foot };
  }

  function renderQuizStep(step, container) {
    const list = h('div', 'cg-quiz-list');
    step.choices.forEach((choiceText, idx) => {
      const selected = quizChoice === idx;
      const cls = [
        'cg-choice',
        selected ? 'is-selected' : '',
        stepLocked && selected ? 'is-correct' : '',
      ].filter(Boolean).join(' ');
      const btn = h('button', cls);
      btn.type = 'button';
      btn.disabled = stepLocked || submitting;
      btn.setAttribute('data-cg-choice', String(idx));
      btn.append(
        h('span', 'cg-choice-key', LETTERS[idx] || String(idx + 1)),
        h('span', 'cg-choice-txt', choiceText),
      );
      btn.addEventListener('click', () => {
        if (stepLocked || submitting) return;
        quizChoice = idx;
        inlineError = '';
        render();
      });
      list.append(btn);
    });
    container.append(list);
  }

  function renderSortStep(step, container) {
    const wrongSet = new Set(Array.isArray(lastFeedback?.wrongIds) ? lastFeedback.wrongIds : []);
    const assignedCount = step.items.filter((it) => !!sortMap[it.id]).length;
    container.append(h('div', 'cg-submeta', `Assigned: ${assignedCount}/${step.items.length} cards`));

    const list = h('div', 'cg-sort-list');
    for (const item of step.items) {
      const picked = sortMap[item.id] || null;
      const isWrong = !stepLocked && wrongSet.has(item.id);
      const card = h('div', 'cg-sort-card' + (isWrong ? ' is-wrong' : '') + (stepLocked ? ' is-correct' : ''));
      card.setAttribute('data-cg-sort-item', item.id);
      card.append(h('div', 'cg-sort-txt', item.text));

      const bucketsRow = h('div', 'cg-sort-buckets');
      for (const b of step.buckets) {
        const bBtn = h('button', 'cg-bucket-btn' + (picked === b.id ? ' is-active' : ''), b.label);
        bBtn.type = 'button';
        bBtn.disabled = stepLocked || submitting;
        bBtn.setAttribute('data-cg-sort-bucket', b.id);
        bBtn.setAttribute('aria-pressed', picked === b.id ? 'true' : 'false');
        bBtn.addEventListener('click', () => {
          if (stepLocked || submitting) return;
          sortMap[item.id] = b.id;
          inlineError = '';
          render();
        });
        bucketsRow.append(bBtn);
      }
      card.append(bucketsRow);
      list.append(card);
    }
    container.append(list);
  }

  function renderDiagramStep(step, container) {
    const wrongSet = new Set(Array.isArray(lastFeedback?.wrongIds) ? lastFeedback.wrongIds : []);
    const wrap = h('div', 'cg-diagram-wrap');

    const svgBox = h('div', 'cg-diagram-stage');
    svgBox.append(renderDiagramSvg({
      svgSpec: step.svg,
      hotspots: step.hotspots,
      selectedId: diagramSelectedPin,
      assignments: diagramMap,
      wrongIds: lastFeedback?.wrongIds,
      locked: stepLocked || submitting,
      onSelectHotspot: (id) => {
        diagramSelectedPin = id;
        inlineError = '';
        render();
      },
    }));
    wrap.append(svgBox);

    // Pin assignment rows
    const pinsList = h('div', 'cg-pin-rows');
    for (const hs of step.hotspots) {
      const assigned = diagramMap[hs.id] || '';
      const isSel = hs.id === diagramSelectedPin;
      const isWrong = !stepLocked && wrongSet.has(hs.id);
      const row = h('button', [
        'cg-pin-row',
        isSel ? 'is-selected' : '',
        assigned ? 'is-assigned' : '',
        isWrong ? 'is-wrong' : '',
        stepLocked ? 'is-correct' : '',
      ].filter(Boolean).join(' '));
      row.type = 'button';
      row.disabled = stepLocked || submitting;
      row.setAttribute('data-cg-pin-row', hs.id);
      row.append(
        h('span', 'cg-pin-badge', String(hs.n)),
        h('span', 'cg-pin-val', assigned || 'Tap to select, then pick a label below'),
      );
      row.addEventListener('click', () => {
        diagramSelectedPin = hs.id;
        inlineError = '';
        render();
      });
      pinsList.append(row);
    }
    wrap.append(pinsList);

    // Label bank
    const usedLabels = new Set(Object.values(diagramMap));
    const bankWrap = h('div', 'cg-label-bank');
    const activePin = step.hotspots.find((hs) => hs.id === diagramSelectedPin);
    bankWrap.append(h('div', 'cg-submeta', activePin ? `Pick label for Pin ${activePin.n}:` : 'Pick a pin above to label:'));
    const chips = h('div', 'cg-label-chips');
    for (const lbl of step.labels) {
      const isCurrent = activePin && diagramMap[activePin.id] === lbl;
      const isUsedElsewhere = usedLabels.has(lbl) && !isCurrent;
      const chip = h('button', [
        'cg-label-chip',
        isCurrent ? 'is-active' : '',
        isUsedElsewhere ? 'is-used' : '',
      ].filter(Boolean).join(' '), lbl);
      chip.type = 'button';
      chip.disabled = stepLocked || submitting || !activePin;
      chip.setAttribute('data-cg-label', lbl);
      chip.addEventListener('click', () => {
        if (!activePin || stepLocked || submitting) return;
        // If another pin had this label, swap/clear it cleanly so each label maps 1-to-1
        for (const other of step.hotspots) {
          if (other.id !== activePin.id && diagramMap[other.id] === lbl) {
            delete diagramMap[other.id];
          }
        }
        diagramMap[activePin.id] = lbl;
        // Auto-select the next unlabeled pin for smooth flow
        const nextUnlabeled = step.hotspots.find((hs) => !diagramMap[hs.id]);
        if (nextUnlabeled) diagramSelectedPin = nextUnlabeled.id;
        inlineError = '';
        render();
      });
      chips.append(chip);
    }
    bankWrap.append(chips);
    wrap.append(bankWrap);

    container.append(wrap);
  }

  function renderSimStep(step, container) {
    const goal = h('div', 'cg-sim-goal');
    goal.append(h('span', 'cg-skill-k', 'Lab target'), h('strong', '', step.goalText));
    container.append(goal);

    // Live metrics readout panel (updated in-place while dragging range sliders so pointer capture is preserved)
    const readouts = h('div', 'cg-sim-metrics');
    function refreshMetrics() {
      const evalRes = evaluateSim(step.formula, simValues, step.params);
      const cards = [];
      if (evalRes?.metrics) {
        for (const m of evalRes.metrics) {
          const card = h('div', 'cg-metric');
          card.setAttribute('data-cg-metric', m.id);
          const top = h('div', 'cg-metric-top');
          top.append(h('span', 'cg-metric-k', m.label), h('strong', 'cg-metric-v', m.display));
          card.append(top);
          if (m.pct != null) {
            const bar = h('div', 'cg-metric-bar');
            const fill = h('i');
            fill.style.width = `${m.pct.toFixed(1)}%`;
            bar.append(fill);
            card.append(bar);
          }
          cards.push(card);
        }
      }
      readouts.replaceChildren(...cards);
    }
    refreshMetrics();
    container.append(readouts);

    // Controls: binary toggle switches vs numeric sliders + steppers
    if (step.formula === 'binary') {
      const bitRow = h('div', 'cg-bits');
      for (const ctrl of step.controls) {
        const val = Number(simValues[ctrl.id]) >= 0.5 ? 1 : 0;
        const btn = h('button', 'cg-bit' + (val ? ' is-on' : ''));
        btn.type = 'button';
        btn.disabled = stepLocked || submitting;
        btn.setAttribute('data-cg-sim-ctrl', ctrl.id);
        btn.setAttribute('aria-pressed', val ? 'true' : 'false');
        btn.append(h('span', 'cg-bit-lbl', ctrl.label), h('strong', 'cg-bit-val', String(val)));
        btn.addEventListener('click', () => {
          if (stepLocked || submitting) return;
          simValues[ctrl.id] = val ? 0 : 1;
          inlineError = '';
          render();
        });
        bitRow.append(btn);
      }
      container.append(bitRow);
      return;
    }

    function formatCtrlVal(ctrl, v) {
      return ctrl.unit ? (ctrl.unit === '$' ? `$${v}` : (ctrl.unit === '%' ? `${v}%` : `${v} ${ctrl.unit}`)) : String(v);
    }

    const ctrlList = h('div', 'cg-sim-ctrls');
    for (const ctrl of step.controls) {
      const val = Number(simValues[ctrl.id] ?? ctrl.initial);
      const row = h('div', 'cg-ctrl');
      row.setAttribute('data-cg-sim-ctrl', ctrl.id);
      const top = h('div', 'cg-ctrl-top');
      const valEl = h('strong', 'cg-ctrl-val', formatCtrlVal(ctrl, val));
      top.append(h('label', 'cg-ctrl-lbl', ctrl.label), valEl);

      const bar = h('div', 'cg-ctrl-row');
      const minus = h('button', 'cg-step-btn', '−');
      minus.type = 'button';
      minus.disabled = stepLocked || submitting || val <= ctrl.min;
      minus.setAttribute('aria-label', `Decrease ${ctrl.label}`);

      const range = document.createElement('input');
      range.type = 'range';
      range.className = 'cg-range';
      range.min = String(ctrl.min);
      range.max = String(ctrl.max);
      range.step = String(ctrl.step);
      range.value = String(val);
      range.disabled = stepLocked || submitting;
      range.setAttribute('aria-label', ctrl.label);

      const plus = h('button', 'cg-step-btn', '+');
      plus.type = 'button';
      plus.disabled = stepLocked || submitting || val >= ctrl.max;
      plus.setAttribute('aria-label', `Increase ${ctrl.label}`);

      function syncCtrlDom(nextVal) {
        simValues[ctrl.id] = nextVal;
        valEl.textContent = formatCtrlVal(ctrl, nextVal);
        range.value = String(nextVal);
        minus.disabled = stepLocked || submitting || nextVal <= ctrl.min;
        plus.disabled = stepLocked || submitting || nextVal >= ctrl.max;
        if (inlineError) {
          inlineError = '';
          backdrop?.querySelector('.cg-inline-err')?.remove?.();
        }
        refreshMetrics();
      }

      minus.addEventListener('click', () => {
        if (stepLocked || submitting) return;
        const cur = Number(simValues[ctrl.id] ?? ctrl.initial);
        const next = Math.max(ctrl.min, Math.round(((cur - ctrl.step) - ctrl.min) / ctrl.step) * ctrl.step + ctrl.min);
        syncCtrlDom(Number(next.toFixed(6)));
      });
      range.addEventListener('input', () => {
        if (stepLocked || submitting) return;
        syncCtrlDom(Number(range.value));
      });
      plus.addEventListener('click', () => {
        if (stepLocked || submitting) return;
        const cur = Number(simValues[ctrl.id] ?? ctrl.initial);
        const next = Math.min(ctrl.max, Math.round(((cur + ctrl.step) - ctrl.min) / ctrl.step) * ctrl.step + ctrl.min);
        syncCtrlDom(Number(next.toFixed(6)));
      });

      bar.append(minus, range, plus);
      row.append(top, bar);
      ctrlList.append(row);
    }
    container.append(ctrlList);
  }

  function renderStep() {
    const step = challenge.lesson.steps[stepIndex];
    const body = h('div', 'cg-body allow-scroll');
    body.setAttribute('data-cg-stage', 'step');
    body.setAttribute('data-cg-step-type', step.type);

    const badge = h('div', 'cg-type-tag', `Step ${stepIndex + 1} of ${challenge.lesson.steps.length} · ${TYPE_LABELS[step.type] || step.type}`);
    const prompt = h('p', 'cg-prompt', step.prompt);
    body.append(badge, prompt);

    const work = h('div', 'cg-work');
    if (step.type === 'quiz') renderQuizStep(step, work);
    else if (step.type === 'sort') renderSortStep(step, work);
    else if (step.type === 'diagram') renderDiagramStep(step, work);
    else if (step.type === 'sim') renderSimStep(step, work);
    body.append(work);

    if (inlineError) {
      body.append(h('div', 'cg-feedback is-warn cg-inline-err', inlineError));
    }

    if (lastFeedback) {
      if (lastFeedback.correct) {
        const fb = h('div', 'cg-feedback is-ok');
        fb.setAttribute('data-cg-explanation', '1');
        fb.append(
          h('strong', '', '✓ Correct!'),
          h('p', '', lastFeedback.explanation || ''),
        );
        body.append(fb);
      } else {
        const fb = h('div', 'cg-feedback is-warn');
        const triesLeft = Math.max(0, maxWrongAttempts - wrongAttempts);
        fb.append(h('strong', '', `Not quite — ${triesLeft} ${triesLeft === 1 ? 'try' : 'tries'} left`));
        if (Array.isArray(lastFeedback.feedback) && lastFeedback.feedback.length) {
          fb.append(h('p', 'cg-fb-diag', lastFeedback.feedback.join(' ')));
        }
        if (lastFeedback.hint) {
          fb.append(h('p', '', `Hint: ${lastFeedback.hint}`));
        }
        body.append(fb);
      }
    }

    const foot = h('div', 'cg-actions cg-foot');
    const srcNote = h('span', 'cg-source-mini', challenge.lesson.source);
    if (stepLocked) {
      const isLast = stepIndex >= challenge.lesson.steps.length - 1;
      const nextBtn = h('button', 'cg-btn cg-btn-pri', isLast ? 'Complete Session (+25 XP) →' : 'Next Step →');
      nextBtn.type = 'button';
      nextBtn.setAttribute('data-cg-next', '1');
      nextBtn.addEventListener('click', advanceAfterCorrect);
      foot.append(srcNote, nextBtn);
    } else {
      const label = submitting
        ? 'Checking…'
        : step.type === 'sim'
          ? 'Submit Measurement'
          : step.type === 'diagram'
            ? 'Check Labels'
            : step.type === 'sort'
              ? 'Check Classification'
              : 'Check Answer';
      const subBtn = h('button', 'cg-btn cg-btn-pri', label);
      subBtn.type = 'button';
      subBtn.disabled = submitting;
      subBtn.setAttribute('data-cg-submit', '1');
      subBtn.addEventListener('click', submitCurrentStep);
      foot.append(srcNote, subBtn);
    }
    return { body, foot };
  }

  function renderFailed() {
    const body = h('div', 'cg-body allow-scroll');
    body.setAttribute('data-cg-stage', 'failed');

    const card = h('div', 'cg-summary is-fail');
    card.append(
      h('h3', '', 'Session Not Passed Yet'),
      h('p', '', 'No daily session slot was used. Review the key explanation below, then try again with a fresh shuffle.'),
    );
    if (lastFeedback?.explanation) {
      const exp = h('div', 'cg-feedback is-info');
      exp.setAttribute('data-cg-explanation', '1');
      exp.append(h('strong', '', 'Key Takeaway'), h('p', '', lastFeedback.explanation));
      card.append(exp);
    }
    card.append(h('div', 'cg-source', `Source: ${challenge.lesson.source}`));

    const foot = h('div', 'cg-actions cg-foot');
    const leaveBtn = h('button', 'cg-btn cg-btn-ghost', 'Return to Campus');
    leaveBtn.type = 'button';
    leaveBtn.addEventListener('click', () => closeModal({ notifyServer: false }));

    const retryDept = challenge.deptId;
    const retryBtn = h('button', 'cg-btn cg-btn-pri', 'Try Again (Fresh Shuffle)');
    retryBtn.type = 'button';
    retryBtn.setAttribute('data-cg-retry', '1');
    retryBtn.addEventListener('click', () => {
      closeModal({ notifyServer: false });
      client?.startClass?.(retryDept);
    });
    foot.append(leaveBtn, retryBtn);
    body.append(card);
    return { body, foot };
  }

  function renderDone() {
    const body = h('div', 'cg-body allow-scroll');
    body.setAttribute('data-cg-stage', 'done');

    const d = completionData || {};
    const xp = d.xp || 25;
    const sDone = d.sessionsDone || challenge.sessionNum;
    const sReq = d.sessionsRequired || challenge.sessionsRequired || 4;
    const completedCourses = Array.isArray(d.completedCourses) ? d.completedCourses : [];

    const card = h('div', 'cg-summary is-pass');
    card.append(
      h('div', 'cg-pass-pill', `Session ${sDone}/${sReq} Passed · +${xp} XP`),
      h('h3', '', challenge.lesson.title),
      h('p', 'cg-pass-skill', `Learned: ${challenge.lesson.skill}`),
    );

    const noCap = !!client?.noDailyCapActive;
    const dots = h('div', 'cg-session-dots');
    for (let i = 1; i <= sReq; i++) {
      dots.append(h('span', 'cg-sdot' + (i <= sDone ? ' is-done' : ''), noCap ? `Session ${i}` : `Day ${i}`));
    }
    card.append(dots);

    if (completedCourses.length) {
      for (const cc of completedCourses) {
        card.append(h('div', 'cg-feedback is-ok', `Course Complete: ${cc.title} (+${cc.credits} academic credits, +${cc.xp} bonus XP)!`));
      }
    } else if (ECON_BUILD && api?.econ?.active) {
      const fc = client?.firstClass || null; // FIRST_CLASS: its own course's lesson names its own number
      card.append(h('p', 'cg-pass-next', fc && challenge.courseId === fc.courseId
        ? lessonPassText({ cfg: fc, completed: client?.getState?.()?.coursesCompleted || [], courseId: challenge.courseId, per: api.econ.state?.booksPerCourse || 20 })
        : `Read Skill Books to finish this course: ${api.econ.state?.booksPerCourse || 20} books read = course passed (+3 credits).`));
    } else if (sDone >= sReq && !d.questDone) {
      card.append(h('p', 'cg-pass-next', 'All 4 class sessions complete! Finish this course’s linked campus quest to claim your +3 academic credits.'));
    } else if (noCap) {
      const left = Math.max(0, sReq - sDone);
      const crNote = left > 0
        ? `${left} more session${left === 1 ? '' : 's'}${d.questDone ? '' : ' + linked campus quest'} to earn +3 academic credits. `
        : '';
      card.append(h('p', 'cg-pass-next', `${crNote}Session ${Math.min(sReq, sDone + 1)}/${sReq} is ready next — no daily cap! Keep going at this building or explore campus.`));
    } else {
      const left = Math.max(0, sReq - sDone);
      const crNote = left > 0
        ? `${left} more session${left === 1 ? '' : 's'}${d.questDone ? '' : ' + linked campus quest'} to earn +3 academic credits. `
        : '';
      card.append(h('p', 'cg-pass-next', `${crNote}One session per course per Reno day. Return tomorrow for Session ${Math.min(sReq, sDone + 1)}/${sReq}!`));
    }
    card.append(h('div', 'cg-source', `Source: ${challenge.lesson.source}`));

    const foot = h('div', 'cg-actions cg-foot');
    const doneBtn = h('button', 'cg-btn cg-btn-pri', 'Back to Campus');
    doneBtn.type = 'button';
    doneBtn.setAttribute('data-cg-done', '1');
    doneBtn.addEventListener('click', () => closeModal({ notifyServer: false }));
    foot.append(doneBtn);
    body.append(card);
    return { body, foot };
  }

  function render() {
    if (!backdrop || !challenge) return;
    const dialog = backdrop.querySelector('.cg-modal');
    if (!dialog) return;
    const prevBody = dialog.querySelector('.cg-body');
    const prevScroll = prevBody ? prevBody.scrollTop : 0;
    dialog.style.setProperty('--cg-accent', challenge.accent || '#8fb8ee');
    const view = stage === 'brief'
      ? renderBrief()
      : stage === 'step'
        ? renderStep()
        : stage === 'failed'
          ? renderFailed()
          : renderDone();
    dialog.replaceChildren(renderHeader(), view.body, view.foot);
    if (lastFeedback || inlineError) {
      view.body.scrollTop = view.body.scrollHeight;
    } else if (prevBody && prevBody.getAttribute('data-cg-stage') === view.body.getAttribute('data-cg-stage')) {
      view.body.scrollTop = prevScroll;
    }
    if (typeof document !== 'undefined' && !backdrop.contains(document.activeElement)) {
      dialog.focus?.({ preventScroll: true });
    }
  }

  function openChallenge(msg) {
    if (!msg || !msg.cid || !msg.lesson || !Array.isArray(msg.lesson.steps)) return;
    closeModal({ notifyServer: false });
    challenge = msg;
    stage = 'brief';
    stepIndex = Number.isInteger(msg.stepIndex) ? msg.stepIndex : 0;
    wrongAttempts = Number(msg.wrongAttempts) | 0;
    maxWrongAttempts = Number(msg.maxWrongAttempts) || 3;
    completionData = null;
    initStepDraft(msg.lesson.steps[stepIndex]);
    engine?.input?.keys?.clear?.();

    backdrop = h('div', 'cg-backdrop');
    for (const ev of ['keydown', 'keyup', 'keypress']) {
      backdrop.addEventListener(ev, (e) => e.stopPropagation());
    }
    const modal = h('section', 'cg-modal');
    modal.tabIndex = -1;
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', `${msg.courseTitle}: ${msg.lesson.title}`);
    modal.setAttribute('data-cg-modal', msg.cid);
    backdrop.append(modal);
    uiRoot.append(backdrop);
    setModalLock(true);
    render();
    modal.focus?.({ preventScroll: true });
  }

  function handleFeedback(msg) {
    if (!challenge || !msg || msg.cid !== challenge.cid) return;
    submitting = false;
    inlineError = '';
    wrongAttempts = Number.isInteger(msg.wrongAttempts) ? msg.wrongAttempts : wrongAttempts;
    maxWrongAttempts = Number.isInteger(msg.maxWrongAttempts) ? msg.maxWrongAttempts : maxWrongAttempts;
    lastFeedback = msg;

    if (msg.correct) {
      stepLocked = true;
      if (msg.completed && msg.sessionGranted !== false) {
        completionData = msg;
      }
      render();
      return;
    }
    if (msg.failed) {
      stage = 'failed';
      render();
      return;
    }
    render();
  }

  function handleClassEvent(msg) {
    if (!challenge || !msg) return;
    if (msg.state === 'cancelled' && msg.reason !== 'attempt_failed' && msg.reason !== 'player_left') {
      closeModal({ notifyServer: false });
      if (msg.reason === 'timed_out') ui?.showToast?.('Class session timed out. Start again anytime at the building.');
    }
  }

  function handleError(msg) {
    if (!challenge || !msg) return;
    if (msg.code === 'too_fast') {
      submitting = false;
      inlineError = 'Take a moment to review before submitting again.';
      render();
    } else if (msg.code === 'invalid_answer' || msg.code === 'incomplete_answer') {
      submitting = false;
      inlineError = 'Please complete your answer before submitting.';
      render();
    } else if (msg.code === 'challenge_expired') {
      closeModal({ notifyServer: false });
      ui?.showToast?.('Class session timed out. Start again anytime at the building.');
    } else if (msg.code === 'no_active_challenge' || msg.code === 'invalid_challenge' || msg.code === 'wrong_tab'
      || msg.code === 'visitor' || msg.code === 'must_declare_major') {
      closeModal({ notifyServer: false });
    } else if (submitting) {
      submitting = false;
      inlineError = 'Could not submit right now. Please try again.';
      render();
    }
  }

  function handleStateSync({ state: st, prev, reason } = {}) {
    if (!challenge || !st) return;
    if (st.needsDeclaration || st.canStudy === false) {
      closeModal({ notifyServer: false });
      return;
    }
    if (stage === 'done' || stage === 'failed' || completionData) return;
    const switchedAccount = prev && st.holderKind !== prev.holderKind;
    if (!st.activeClass || st.activeClass.cid !== challenge.cid) {
      if (switchedAccount || reason === 'account_merged' || reason === 'guest_reset' || reason === 'guest_replaced'
        || reason === 'signout' || reason === 'account_deleted') {
        closeModal({ notifyServer: false });
      }
    }
  }

  const offs = [];
  if (client?.on) {
    offs.push(client.on('challenge', openChallenge));
    offs.push(client.on('feedback', handleFeedback));
    offs.push(client.on('class', handleClassEvent));
    offs.push(client.on('error', handleError));
    offs.push(client.on('change', handleStateSync));
  }
  if (api && typeof api === 'object') {
    const prevActivate = api.activateYearControl;
    const wrappedActivate = (e) => {
      if (backdrop && challenge && interceptModalKey(e)) return true;
      return typeof prevActivate === 'function' ? prevActivate(e) : false;
    };
    api.activateYearControl = wrappedActivate;
    offs.push(() => {
      if (api.activateYearControl === wrappedActivate) api.activateYearControl = prevActivate;
    });
  }
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('keydown', onKeyDown, true);
    offs.push(() => window.removeEventListener('keydown', onKeyDown, true));
  }

  return {
    get isOpen() { return !!backdrop; },
    get challenge() { return challenge; },
    get stage() { return stage; },
    openChallenge,
    closeModal,
    dispose() {
      closeModal({ notifyServer: false });
      for (const off of offs) { try { off?.(); } catch {} }
      offs.length = 0;
    },
  };
}
