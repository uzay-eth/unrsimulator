// Onboarding coordinator (VITE_ONBOARD=1, or ?onboard=1):
// First-visit character creation (name + all 16 shipped bodies + look customiser), returning-visit persistence
// (browser + signed-in account profile sync), own floating nameplate, and the START <-> GUIDE seam (docs/wave3/SEAMS.md).
// Loaded lazily by src/main.js only when the switch is on; with it off not one byte of src/onboard is fetched.
import { BODY_BY_ID, bodyGender } from '../../shared/bodies.js';
import { NAME_MAX, clientNameHint } from '../../shared/names.js';
import { h, isolateKeys } from '../ui/util.js';
import { ICONS } from '../ui/icons.js';
import { getLook, commitLook } from '../ui/lookstore.js';
import { createSignIn } from '../ui/chatmodals.js';
import { codeSentToast, CODE_SENT_TOAST_OPTS } from '../ui/signup/codesent.js';
import {
  loadOnboardState,
  saveOnboardState,
  ensureInitialCharacter,
  markCreated,
  markTutorial,
  updateStoredName,
  applyAccountProfile,
  clearStoredProfile,
  validateClientName,
  pickStarterName,
  pickVisitorCharacter,
  markVisitorTutorial,
  isVisitorTutorialStatus,
} from './store.js';
import { attachCreator } from './create.js';
import { mountTutorial as defaultMountTutorial } from './tutorial-ui.js';
import { funnelMark } from '../funnel/index.js';
import { playFirstOn } from '../playfirst/flag.js';

function dispatchAll(targets, type, detail) {
  for (const t of targets) {
    if (!t || typeof t.dispatchEvent !== 'function') continue;
    try { t.dispatchEvent(new CustomEvent(type, { detail })); } catch { /* ignore listener errors */ }
  }
}

export function installOnboard(engine, api, ui, uiRoot, params = new URLSearchParams(), opts = {}) {
  if (!engine || !api || !ui || !uiRoot || uiRoot.classList.contains('onb')) return null;
  uiRoot.classList.add('onb');

  const storage = opts.storage;
  const directPlay = !!(params && (params.has('play') || params.has('cam')));
  const state = loadOnboardState(storage);
  const look = opts.look || getLook(api);
  ensureInitialCharacter(state, look, {
    storage,
    preBody: opts.preBody,
    lookOptions: api.lookOptions || null,
    keepBody: directPlay || !!params?.has('look'),
  });

  // Apply the chosen body before playerBodyReady() so fresh visitors preview one of all 16 bodies instead of always m10 (#195).
  // Never overwrite pre-Wave-3 returning players' saved unr-real-body-v1 at boot.
  if (!directPlay && !state._migratedExisting && look.body) engine.setLook?.({ ...look });

  const currentGender = () => bodyGender(look);
  const hasOnlineAuth = !!(engine.net && engine.net.url) && !opts.skipWelcome;

  let activeName = state.name;
  let didEditLook = !!state.lookEditedPending;
  let didEditName = false;
  let pendingEditedName = '';
  let lastRequestedName = '';
  let pendingRenameFallback = '';
  // true only when the player explicitly submitted a rename (rename modal / onboard.rename / an in-game or
  // title edit) — NOT on the initial auto-sync on Play, whose "Name updated to …" toast is suppressed
  let explicitRenamePending = false;
  let visitorSession = false;
  let inGameCust = false;
  let inGameCustFirstCreate = false;
  let heroCamAttached = false;
  let inGameEditedLook = false;
  let inGameEditedName = false;
  let inGameFixedCam = null;
  let inGameCamT = 0;
  let titleCtxRef = null;
  let titleSignIn = null;
  engine.net?.setLocalName?.(activeName || null);
  engine.net?.setLookEdited?.(didEditLook);

  const mountTutorial = opts.mountTutorial || defaultMountTutorial;
  const events = new EventTarget();
  const shouldRunTutorial = () => !directPlay && !state._migratedExisting && state.tutorial === 'pending';
  // PLAY_FIRST (docs/designs/play-first.md): a visitor gets the compact tutorial once per browser
  const shouldRunVisitorTutorial = () => !directPlay && playFirstOn(engine.net || api.net) && !isVisitorTutorialStatus(state.visitorTutorial);
  // PLAY_FIRST broom nudge: a visitor who skipped the tutorial and has not been on the broom 40 s into play; once a session
  const BROOM_NUDGE_S = 40;
  let broomNudge = null; // { t, rode, armed }
  let broomNudgeShown = false;
  let active = !directPlay && (!state.created || shouldRunTutorial());
  let done = false;
  let doneDetail = null;
  let creator = null;
  let tutorial = null;
  let returningPill = null;
  let returningNameEl = null;
  let pendingConfirm = null;
  let renameModal = null;
  let sessionFirstVisit = false;
  let sessionQuickStart = false;

  const snapshot = () => ({
    active,
    done,
    created: !!state.created,
    tutorial: state.tutorial,
    name: activeName || state.name,
    body: look.body || null,
    look: { ...look },
    detail: doneDetail ? { ...doneDetail } : null,
  });

  function emitName(nextName, source, adjusted = null) {
    const prev = activeName || null;
    if (!nextName || (nextName === prev && !adjusted)) return;
    activeName = nextName;
    updateReturningPill();
    dispatchAll([engine.events, events], 'onboard.name', { name: activeName, prev, source, adjusted });
  }

  function finishOnboard({ tutorial = 'off', reason = 'completed', completedSteps = [] } = {}) {
    if (done) return doneDetail;
    const detail = {
      name: activeName || state.name,
      body: look.body || null,
      look: { ...look },
      firstVisit: sessionFirstVisit,
      quickStart: sessionQuickStart,
      tutorial,
      skipped: tutorial === 'skipped',
      reason,
      completedSteps: [...completedSteps],
      at: Date.now(),
    };
    // Seam invariant (docs/wave3/SEAMS.md): active=false and done=true MUST be set before dispatching onboard.done.
    active = false;
    done = true;
    doneDetail = detail;
    dispatchAll([engine.events, events], 'onboard.done', detail);
    dispatchAll([events], 'done', detail);
    if (typeof window !== 'undefined') dispatchAll([window], 'unr:onboard-done', detail);
    return detail;
  }

  // ---- Returning-visit badge inside calm start panel ----
  function mountReturningPill() {
    const panel = typeof window !== 'undefined' ? window.__calm?.start?.panel : null;
    if (!panel || returningPill) return;
    returningPill = h('div', 'onb-returning-pill');
    returningPill.append(h('span', 'onb-returning-label', 'Playing as '), (returningNameEl = h('strong', 'onb-returning-name', '')));
    const titleEl = panel.querySelector('.calm-name');
    if (titleEl && titleEl.nextSibling) panel.insertBefore(returningPill, titleEl.nextSibling);
    else panel.prepend(returningPill);
    updateReturningPill();
  }

  function updateReturningPill() {
    if (!returningPill || !returningNameEl) return;
    const display = activeName || state.name;
    returningNameEl.textContent = display || '';
    returningPill.hidden = !state.created || !display;
  }

  // ---- Capture-phase modal keyboard guard registered once during installOnboard() ----
  // Registered strictly before createHUD() / calm/hud attach so renameModal and in-game Customize intercept
  // Escape, Tab, and HUD/game hotkeys cleanly ahead of HUD listeners.
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', (e) => {
      if (renameModal?.isOpen) { renameModal.onKeyDown(e); return; }
      if (inGameCust && e.key === 'Escape') {
        if (titleCtxRef?.root?.querySelector?.('.modal:not([hidden])')) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        closeCustomize({ save: true });
      }
    }, true);
    window.addEventListener('keyup', (e) => {
      if (!renameModal?.isOpen) return;
      renameModal.onKeyUp(e);
    }, true);
  }

  // ---- Compact in-world rename modal (shown if server rejects a name, or via api.onboard.openRename) ----
  function ensureRenameModal() {
    if (renameModal) return renameModal;
    const wrap = h('div', 'onb-rename-backdrop');
    wrap.hidden = true;
    const card = h('div', 'onb-rename-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-label', 'Choose a display name');

    const title = h('h2', 'onb-rename-title', 'Choose your display name');
    const sub = h('p', 'onb-rename-sub', 'Pick a name shown above your character on campus.');
    const inputWrap = h('div', 'onb-name-wrap');
    const input = h('input', 'onb-name-input');
    input.type = 'text';
    input.maxLength = NAME_MAX;
    input.autocomplete = 'nickname';
    input.spellcheck = false;
    isolateKeys(input);

    const diceBtn = h('button', 'onb-name-dice');
    diceBtn.type = 'button';
    diceBtn.title = 'Roll a random name';
    diceBtn.setAttribute('aria-label', 'Roll a random name');
    diceBtn.innerHTML = ICONS.dice;
    inputWrap.append(input, diceBtn);

    const msg = h('div', 'onb-name-msg');
    msg.setAttribute('aria-live', 'polite');

    const actions = h('div', 'onb-rename-actions');
    const saveBtn = h('button', 'btn btn-primary onb-rename-save', 'Save name');
    saveBtn.type = 'button';
    const cancelBtn = h('button', 'btn btn-ghost onb-rename-cancel', 'Keep current');
    cancelBtn.type = 'button';
    actions.append(cancelBtn, saveBtn);

    card.append(title, sub, inputWrap, msg, actions);
    wrap.append(card);
    uiRoot.append(wrap);

    const showErr = (text) => { msg.textContent = text || ''; msg.classList.toggle('is-err', !!text); };
    const focusables = [input, diceBtn, cancelBtn, saveBtn];
    let prevFocus = null;
    let addedHasModal = false;

    const onModalKey = (e) => {
      if (wrap.hidden) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        close();
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        const cur = typeof document !== 'undefined' ? document.activeElement : null;
        const idx = focusables.indexOf(cur);
        const nextIdx = e.shiftKey
          ? (idx <= 0 ? focusables.length - 1 : idx - 1)
          : (idx < 0 || idx >= focusables.length - 1 ? 0 : idx + 1);
        try { focusables[nextIdx].focus({ preventScroll: true }); } catch { /* ignore */ }
        return;
      }
      // Keep game movement & HUD/MMO hotkeys blocked while dialog is open (even if focus is on a button or backdrop).
      if (e.target !== input) {
        e.stopPropagation();
        e.stopImmediatePropagation();
        const isBrowserShortcut = (e.ctrlKey || e.metaKey) && !['Control', 'Meta', 'Alt', 'Shift'].includes(e.key);
        const onBtn = e.target && e.target.tagName === 'BUTTON';
        if (!isBrowserShortcut && !(onBtn && (e.key === 'Enter' || e.key === ' '))) e.preventDefault();
      }
    };
    const onModalKeyUp = (e) => {
      if (wrap.hidden) return;
      if (e.target !== input) {
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
    };

    const close = () => {
      if (wrap.hidden) return;
      wrap.hidden = true;
      if (ui.hud?.syncModal) {
        ui.hud.syncModal();
        addedHasModal = false;
      } else if (addedHasModal) {
        uiRoot.querySelector?.('.ui-hud')?.classList.remove('has-modal');
        addedHasModal = false;
      }
      try { prevFocus?.focus?.({ preventScroll: true }); } catch { /* ignore */ }
      prevFocus = null;
    };
    const open = (note = '', initialValue = null) => {
      const wasHidden = wrap.hidden;
      input.value = typeof initialValue === 'string' ? initialValue : (state.name || activeName || '');
      showErr(note);
      wrap.hidden = false;
      if (wasHidden) {
        prevFocus = typeof document !== 'undefined' ? document.activeElement : null;
        if (ui.hud?.syncModal) {
          ui.hud.syncModal();
        } else {
          if (typeof document !== 'undefined' && document.exitPointerLock && document.pointerLockElement) {
            try { document.exitPointerLock(); } catch { /* ignore */ }
          }
          const hudEl = uiRoot.querySelector?.('.ui-hud');
          if (hudEl && !hudEl.classList.contains('has-modal')) {
            hudEl.classList.add('has-modal');
            addedHasModal = true;
          }
        }
      }
      setTimeout(() => { try { input.focus({ preventScroll: true }); input.select(); } catch { /* ignore */ } }, 30);
    };
    const submit = () => {
      const check = validateClientName(input.value);
      if (!check.ok) { showErr(clientNameHint(check.code)); return; }
      pendingRenameFallback = '';
      if (engine.net?.state === 'online') {
        showErr('');
        lastRequestedName = check.name;
        explicitRenamePending = true; // an explicit rename from the modal: the confirmation toast may show
        const sent = engine.net.setName(check.name);
        if (!sent) { lastRequestedName = ''; explicitRenamePending = false; showErr('Unable to reach the server right now.'); }
      } else {
        updateStoredName(state, check.name, storage);
        engine.net?.setLocalName?.(check.name);
        emitName(check.name, 'local', null);
        creator?.syncFromState();
        ui.showToast?.(`Name updated to ${check.name}.`, { onboarding: true });
        close();
      }
    };

    diceBtn.addEventListener('click', () => {
      input.value = pickStarterName(Math.random, input.value, currentGender());
      showErr('');
      try { input.focus({ preventScroll: true }); } catch { /* ignore */ }
    });
    saveBtn.addEventListener('click', submit);
    cancelBtn.addEventListener('click', close);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); submit(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); close(); }
    });
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });

    renameModal = { el: wrap, open, close, showErr, onKeyDown: onModalKey, onKeyUp: onModalKeyUp, get isOpen() { return !wrap.hidden; } };
    return renameModal;
  }

  function ensureTitleSignIn() {
    if (titleSignIn || !titleCtxRef?.root) return titleSignIn;
    titleSignIn = createSignIn(api, {
      onChange: () => {},
      onDone: () => {},
      onLater: titleLater,
    });
    titleCtxRef.root.append(titleSignIn.el);
    return titleSignIn;
  }
  // "Enter it later" on the title dialog's code step: only from the Welcome card, and only once, the player goes in
  // through the card's own play button (Play now / Explore as a visitor); then one toast says where the code went
  function titleLater({ email = '' } = {}) {
    if (engine.playing || creator?.mode !== 'welcome' || engine.net?.auth?.signedIn) return;
    titleCtxRef?.root?.querySelector?.('.onb-btn-visitor')?.click();
    if (email && engine.playing && !engine.net?.auth?.signedIn) ui.showToast?.(codeSentToast(email), CODE_SENT_TOAST_OPTS);
  }

  function stepInGameHeroCam(dt) {
    if (!inGameCust || !engine?.player || !engine?.camera || !engine?.follow) return;
    inGameCamT += Math.min(0.05, Number.isFinite(dt) ? dt : 0);
    const p = engine.player;
    const heading = Number.isFinite(p.heading) ? p.heading : 0;
    const sway = Math.sin(inGameCamT * 0.22) * 0.14;
    const a = heading + 0.14 + sway;
    const w = typeof window !== 'undefined' && Number.isFinite(window.innerWidth) ? window.innerWidth : 1280;
    const hh = typeof window !== 'undefined' && Number.isFinite(window.innerHeight) ? window.innerHeight : 800;
    const portrait = (engine.isMobile && w < hh) || w < 700;
    const d = portrait ? 3.25 : 2.75;
    const camY = p.y + (portrait ? 1.32 : 1.34);
    const cx = p.x + Math.cos(a) * d;
    const cz = p.z - Math.sin(a) * d;
    let dx = p.x - cx, dz = p.z - cz;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    const rx = -dz, rz = dx;
    const k = portrait ? 0 : 0.88;
    const lookY = p.y + (portrait ? 0.30 : 0.96);
    if (!inGameFixedCam) {
      const pos = engine.camera.position.clone ? engine.camera.position.clone() : { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
      const tgt = engine.camera.position.clone ? engine.camera.position.clone() : { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
      inGameFixedCam = { pos, look: tgt };
    }
    inGameFixedCam.pos.set(cx, camY, cz);
    inGameFixedCam.look.set(p.x - rx * k, lookY, p.z - rz * k);
    engine.follow.fixed = inGameFixedCam;
  }

  function syncPreviewClear() {
    const on = heroCamAttached || inGameCust;
    engine.net?.setRemotesHidden?.(on);
    if (engine.ctx) engine.ctx.previewClear = on;
    engine.scene?.__realCrowd?.setHidden?.(on);
  }

  function openCustomize({ firstCreate = false } = {}) {
    if (!titleCtxRef || !creator || !engine.playing) return false;
    inGameCust = true;
    inGameCustFirstCreate = !!firstCreate;
    inGameEditedLook = false;
    inGameEditedName = false;
    inGameCamT = 0;
    if (firstCreate && !state.name) {
      const acctName = engine.net?.auth?.account?.name;
      state.name = (typeof acctName === 'string' && acctName.trim()) ? acctName : pickStarterName(Math.random, '', currentGender());
    }
    titleCtxRef.root.hidden = false;
    titleCtxRef.root.classList.remove('hide');
    titleCtxRef.root.classList.add('onb-ingame-cust', 'calm-cust');
    creator.setMode('customize');
    creator.syncFromState();
    titleCtxRef.refresh?.();
    if (typeof document !== 'undefined' && document.exitPointerLock && document.pointerLockElement) {
      try { document.exitPointerLock(); } catch { /* ignore */ }
    }
    ui.hud?.syncModal?.();
    stepInGameHeroCam(0);
    syncPreviewClear();
    return true;
  }

  function closeCustomize({ save = true } = {}) {
    if (!inGameCust) return false;
    const editedLook = inGameEditedLook;
    const editedName = inGameEditedName;
    const wasFirstCreate = inGameCustFirstCreate;
    inGameCust = false;
    inGameCustFirstCreate = false;
    inGameEditedLook = false;
    inGameEditedName = false;
    syncPreviewClear();
    if (engine.follow && engine.follow.fixed === inGameFixedCam) {
      engine.follow.fixed = null;
      engine.follow.inited = false;
    }
    if (titleCtxRef?.root) {
      titleCtxRef.root.classList.remove('onb-ingame-cust', 'calm-cust');
      titleCtxRef.root.hidden = true;
    }
    if (save && creator) {
      creator.revertInvalidName();
      if (wasFirstCreate && !state.created) {
        markCreated(state, { name: state.name, quickStart: false }, storage);
        funnelMark('onb_created');
      }
      if (editedLook || wasFirstCreate) {
        didEditLook = false;
        state.lookEditedPending = false;
        saveOnboardState(state, storage);
        engine.net?.setLookEdited?.(false);
        commitLook(api, { syncNet: true });
      }
      if ((editedName || wasFirstCreate) && state.name) {
        updateStoredName(state, state.name, storage);
        if (engine.net?.state === 'online') {
          lastRequestedName = state.name;
          if (editedName) explicitRenamePending = true; // the player typed a new name in Customize
          engine.net.setName(state.name);
        } else {
          engine.net?.setLocalName?.(state.name);
          emitName(state.name, 'local', null);
        }
      } else if (editedLook) {
        ui.showToast?.('Look saved.');
      }
    }
    ui.hud?.syncModal?.();
    return true;
  }

  function flushStartScreenCustomize() {
    if (!creator) return;
    creator.revertInvalidName();
    if (state.created && state.name) {
      updateStoredName(state, state.name, storage);
      engine.net?.setLocalName?.(state.name);
    }
    if (didEditLook) {
      if (engine.net?.state === 'online') {
        commitLook(api, { syncNet: true });
        didEditLook = false;
        state.lookEditedPending = false;
        saveOnboardState(state, storage);
        engine.net?.setLookEdited?.(false);
      } else {
        state.lookEditedPending = true;
        saveOnboardState(state, storage);
        engine.net?.setLookEdited?.(true);
      }
    }
    if (didEditName && pendingEditedName && engine.net?.state === 'online') {
      lastRequestedName = pendingEditedName;
      explicitRenamePending = true; // an explicit edit on the title screen
      engine.net.setName(pendingEditedName);
      didEditName = false;
      pendingEditedName = '';
    }
    updateReturningPill();
  }

  // The first-session funnel (src/funnel; silent unless the server advertises it): which creator screen a first-time
  // visitor sees. create.js mirrors its mode on the title root's data-onb-mode.
  function noteCreatorMode() {
    if (state.created || !creator) return;
    const m = creator.mode;
    if (m === 'welcome') funnelMark('onb_welcome');
    else if (m === 'step1') funnelMark('onb_step1');
    else if (m === 'step2') funnelMark('onb_step2');
  }

  // ---- Title screen hook ----
  const prevTitleBuild = api._onTitleBuild;
  api._onTitleBuild = (titleCtx) => {
    prevTitleBuild?.(titleCtx);
    titleCtxRef = titleCtx;
    creator = attachCreator({
      titleCtx,
      api,
      engine,
      state,
      onNameValid(validName) {
        if (inGameCust) {
          if (validName !== state.name) inGameEditedName = true;
          state.name = validName;
          activeName = validName;
          return;
        }
        if (state.created) {
          if (validName !== state.name) {
            didEditName = true;
            pendingEditedName = validName;
          }
          updateStoredName(state, validName, storage);
        } else {
          state.name = validName;
        }
        activeName = validName;
        engine.net?.setLocalName?.(validName);
        updateReturningPill();
      },
      onLookEdit() {
        if (inGameCust) {
          inGameEditedLook = true;
          engine.net?.setLookEdited?.(true);
          return;
        }
        didEditLook = true;
        if (state.created) {
          state.lookEditedPending = true;
          saveOnboardState(state, storage);
        }
        engine.net?.setLookEdited?.(true);
      },
      onConfirm(info) {
        pendingConfirm = info;
      },
      onWelcomeSignIn() {
        if (hasOnlineAuth && engine.net && engine.net.state !== 'online') {
          engine.connectPresence?.();
        }
        ensureTitleSignIn()?.open();
      },
      onWelcomeVisitor() {
        funnelMark('onb_visitor');
        visitorSession = true;
        pickVisitorCharacter(look, api.lookOptions || {});
        engine.net?.setVisitor?.(true);
        engine.setLook?.({ ...look }, { syncNet: true });
        activeName = engine.net?.name || 'Visitor';
        // Leave welcome mode so titleCtx.start()'s _canStartTitle guard passes cleanly
        creator?.setMode('customize');
        titleCtx.start();
      },
      onCustomizeDone() {
        if (inGameCust) {
          closeCustomize({ save: true });
          return;
        }
        flushStartScreenCustomize();
        if (typeof window !== 'undefined' && window.__calm?.start?.setCustomizing) {
          window.__calm.start.setCustomizing(false);
        }
      },
    });
    try {
      if (typeof MutationObserver === 'function' && titleCtx?.root) {
        new MutationObserver(noteCreatorMode).observe(titleCtx.root, { attributes: true, attributeFilter: ['data-onb-mode'] });
      }
    } catch { /* the funnel never breaks the title screen */ }
  };

  // Closer 3D hero camera during character creation & Customize (desktop and portrait phone).
  // Shadows engine.titleCamera only while creating/customizing and deletes it cleanly on release/Play.
  let heroCamT = 0;
  function heroTitleCamera(dt) {
    if (!engine?.player || !engine?.camera) return;
    heroCamT += Math.min(0.05, Number.isFinite(dt) ? dt : 0);
    const p = engine.player;
    const h = p.heading;
    const sway = Math.sin(heroCamT * 0.22) * 0.16;
    const a = h + 0.14 + sway;
    const w = typeof window !== 'undefined' && Number.isFinite(window.innerWidth) ? window.innerWidth : 1280;
    const hh = typeof window !== 'undefined' && Number.isFinite(window.innerHeight) ? window.innerHeight : 800;
    const portrait = (engine.isMobile && w < hh) || w < 700;
    const d = portrait ? 3.25 : 2.75;
    const camY = p.y + (portrait ? 1.32 : 1.34);
    engine.camera.position.set(p.x + Math.cos(a) * d, camY, p.z - Math.sin(a) * d);
    const cam = engine.camera.position;
    let dx = p.x - cam.x, dz = p.z - cam.z;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    const rx = -dz, rz = dx;
    const k = portrait ? 0 : 0.88;
    const lookY = p.y + (portrait ? 0.30 : 0.96);
    engine.camera.lookAt(p.x - rx * k, lookY, p.z - rz * k);
  }
  function attachHeroCam() {
    if (!engine || engine.playing) return;
    heroCamT = 0;
    heroCamAttached = true;
    engine.titleCamera = heroTitleCamera;
    if (engine.follow) { engine.follow.fixed = null; engine.follow.inited = false; }
    heroTitleCamera(0);
    syncPreviewClear();
  }
  function detachHeroCam() {
    heroCamAttached = false;
    if (engine && engine.titleCamera === heroTitleCamera) delete engine.titleCamera;
    syncPreviewClear();
  }

  api._onCustomizeToggle = (isCustomizing) => {
    if (inGameCust) return;
    if (isCustomizing) {
      attachHeroCam();
      return;
    }
    detachHeroCam();
    flushStartScreenCustomize();
  };

  // Defer the 700ms first-visit banner picker while onboarding is active without overloading api.deferYearBanner
  // (which src/mmo/guide/year.js and src/snow/state.js read as "a First Year chapter is enabled/running").
  const prevDeferPopups = api.deferFirstPopups;
  api.deferFirstPopups = () => (active || visitorSession || !!prevDeferPopups?.());

  // ---- Wrap ui.showTitle & api.onPlay & ui.showHUD ----
  const origShowTitle = ui.showTitle;
  ui.showTitle = function (...args) {
    if (tutorial) { tutorial.dispose?.(); tutorial = null; }
    if (inGameCust) closeCustomize({ save: false });
    visitorSession = false;
    const r = origShowTitle.apply(this, args);
    mountReturningPill();
    if (hasOnlineAuth && !directPlay) {
      engine.net?.setVisitor?.(!state.created && !engine.net?.auth?.hasToken);
      engine.connectPresence?.();
    }
    if (!state.created) {
      active = true;
      if (hasOnlineAuth && !engine.net?.auth?.signedIn) {
        creator?.setMode('welcome');
        if (typeof window !== 'undefined') window.__calm?.start?.setCustomizing?.(true);
        attachHeroCam();
        if (!api.isMobile) setTimeout(() => creator?.focusPlay?.(), 90); // PLAY_FIRST: "Play now" (no-op otherwise)
      } else {
        creator?.setMode('step1');
        // Release calm aerial tour so the live 3D avatar stands close and clear beside/above the creation panel.
        if (typeof window !== 'undefined') window.__calm?.start?.setCustomizing?.(true);
        attachHeroCam();
        // Focus the name field cleanly on desktop (avoid popping the soft keyboard unasked on phones).
        if (!api.isMobile) setTimeout(() => creator?.focusName(), 90);
      }
      noteCreatorMode();
    } else {
      detachHeroCam();
      creator?.setMode('customize');
      creator?.syncFromState();
      updateReturningPill();
    }
    return r;
  };

  const origOnPlay = api.onPlay;
  api.onPlay = function (playedLook, ...rest) {
    detachHeroCam();
    titleSignIn?.close?.();
    if (visitorSession) {
      pendingConfirm = null;
      sessionFirstVisit = false;
      sessionQuickStart = false;
      activeName = engine.net?.name || 'Visitor';
      if (engine.net) engine.net.showOwnTag = true;
      const r = origOnPlay.call(this, playedLook || { ...look }, ...rest);
      const runVisitorTut = shouldRunVisitorTutorial();
      const readyDetail = {
        name: activeName,
        body: look.body || null,
        look: { ...look },
        firstVisit: false,
        quickStart: false,
        visitor: true,
        tutorialActive: runVisitorTut,
        at: Date.now(),
      };
      dispatchAll([engine.events, events], 'onboard.ready', readyDetail);
      if (runVisitorTut) {
        // PLAY_FIRST: the compact tutorial (walk, camera, broom), then onboard.done opens the first quest
        active = true;
        broomNudge = { t: 0, rode: false, armed: false };
        tutorial?.dispose?.();
        tutorial = mountTutorial({
          engine,
          api,
          ui,
          uiRoot,
          compact: true,
          onFinish(result) {
            markVisitorTutorial(state, result.status, storage);
            if (state.created) markTutorial(state, result.status, storage); // signed up during the tutorial
            if (broomNudge) {
              broomNudge.armed = result.status === 'skipped';
              if ((result.completedSteps || []).includes('broom-mount')) broomNudge.rode = true;
            }
            finishOnboard({ tutorial: result.status, reason: 'visitor', completedSteps: result.completedSteps });
          },
        });
        tutorial.start();
        return r;
      }
      finishOnboard({ tutorial: 'off', reason: 'visitor', completedSteps: [] });
      return r;
    }

    const wasFirst = !state.created;
    const confirmName = pendingConfirm?.name || state.name;
    const usedQuick = !!pendingConfirm?.quickStart;
    pendingConfirm = null;

    if (wasFirst) {
      markCreated(state, { name: confirmName, quickStart: usedQuick }, storage);
      funnelMark('onb_created');
      sessionFirstVisit = true;
      sessionQuickStart = usedQuick;
      didEditLook = true;
      state.lookEditedPending = true;
      saveOnboardState(state, storage);
    } else {
      if (confirmName) updateStoredName(state, confirmName, storage);
      sessionFirstVisit = false;
      sessionQuickStart = false;
    }

    activeName = state.name;
    const syncNow = engine.net?.state === 'online';
    commitLook(api, { syncNet: syncNow });
    if (syncNow) {
      didEditLook = false;
      state.lookEditedPending = false;
      saveOnboardState(state, storage);
    }
    engine.net?.setLocalName?.(activeName || null);
    engine.net?.setLookEdited?.(didEditLook);
    if (syncNow && activeName && (wasFirst || didEditName) && activeName !== engine.net?.name) {
      lastRequestedName = activeName;
      engine.net.setName(activeName);
      didEditName = false;
      pendingEditedName = '';
    }
    if (engine.net) engine.net.showOwnTag = true;

    const r = origOnPlay.call(this, playedLook || { ...look }, ...rest);

    const runTut = shouldRunTutorial();
    const readyDetail = {
      name: activeName,
      body: look.body || null,
      look: { ...look },
      firstVisit: sessionFirstVisit,
      quickStart: sessionQuickStart,
      tutorialActive: runTut,
      at: Date.now(),
    };
    dispatchAll([engine.events, events], 'onboard.ready', readyDetail);

    if (runTut) {
      active = true;
      tutorial?.dispose?.();
      tutorial = mountTutorial({
        engine,
        api,
        ui,
        uiRoot,
        onFinish(result) {
          markTutorial(state, result.status, storage);
          finishOnboard({
            tutorial: result.status,
            reason: result.status === 'skipped' ? 'skipped' : 'completed',
            completedSteps: result.completedSteps,
          });
        },
      });
      tutorial.start();
    } else {
      finishOnboard({
        tutorial: state.tutorial === 'done' || state.tutorial === 'skipped' ? 'prior' : 'off',
        reason: wasFirst ? 'completed' : 'returning',
        completedSteps: [],
      });
    }
    return r;
  };

  if (typeof ui.update === 'function') {
    const origUpdate = ui.update;
    ui.update = function (dt) {
      origUpdate.call(this, dt);
      tutorial?.update?.(dt);
      if (inGameCust) stepInGameHeroCam(dt);
      if (broomNudge) stepBroomNudge(dt);
    };
  }

  function stepBroomNudge(dt) {
    if (broomNudgeShown || !visitorSession || !engine.playing) return;
    if (engine.player?.mode === 'broom') broomNudge.rode = true;
    broomNudge.t += Math.max(0, Math.min(0.5, Number.isFinite(dt) ? dt : 0));
    if (!broomNudge.armed || broomNudge.rode || broomNudge.t < BROOM_NUDGE_S || !api.fly) return;
    if (inGameCust || renameModal?.isOpen) return;
    broomNudgeShown = true;
    ui.showToast?.(api.isMobile ? 'Try your broom: tap Broom' : 'Try your broom: press T', { onboarding: true });
  }

  function finishDirectPlay() {
    if (!directPlay || done) return;
    dispatchAll([engine.events, events], 'onboard.ready', {
      name: activeName || state.name,
      body: look.body || null,
      look: { ...look },
      firstVisit: false,
      quickStart: false,
      tutorialActive: false,
      at: Date.now(),
    });
    finishOnboard({ tutorial: 'off', reason: 'direct', completedSteps: [] });
  }

  if (typeof engine.start === 'function') {
    const origStart = engine.start.bind(engine);
    engine.start = function (...args) {
      const r = origStart(...args);
      if (directPlay && !done) finishDirectPlay();
      return r;
    };
  }

  const origShowHUD = ui.showHUD;
  ui.showHUD = function (...args) {
    if (engine.net) {
      engine.net.setLocalName?.(activeName || null);
      engine.net.showOwnTag = true;
    }
    const r = origShowHUD.apply(this, args);
    finishDirectPlay();
    return r;
  };

  // ---- Server synchronization (signed-in account profile, suffixed/rejected names, live renames) ----
  engine.net?.on?.('features', () => {
    creator?.refreshWelcome?.();
  });

  engine.net?.on?.('auth', (m) => {
    if (!m) return;
    titleSignIn?.onAuth?.(m);
    if (m.state === 'signed_in') {
      const wasVisitor = visitorSession;
      visitorSession = false;
      engine.net?.setVisitor?.(false);
      titleCtxRef?.refresh?.();
      if (!engine.playing) {
        // Never abort an active first-visit character creation if the WebSocket reconnects and resumes the session.
        if (!state.created && (creator?.mode === 'step1' || creator?.mode === 'step2')) {
          return;
        }
        if (state.created || m.isNew !== true) {
          if (!state.created) {
            const acctName = typeof m.account?.name === 'string' && m.account.name ? m.account.name : state.name;
            state.created = true;
            if (m.isNew !== true && state.tutorial === 'pending') state.tutorial = 'done';
            if (acctName) state.name = acctName;
            if (!state.createdAt) state.createdAt = Date.now();
            saveOnboardState(state, storage);
            if (acctName) {
              engine.net?.setLocalName?.(acctName);
              emitName(acctName, 'auth', null);
            }
          }
          active = false;
          creator?.setMode('customize');
          creator?.syncFromState();
          if (typeof window !== 'undefined') window.__calm?.start?.setCustomizing?.(false);
          detachHeroCam();
          updateReturningPill();
          if (titleSignIn && m.token) {
            ui.showToast?.(state.name ? `Welcome back, ${state.name}.` : 'Signed in.');
          }
        } else {
          // Brand-new account signed up on the Welcome screen -> proceed to Step 1 character creator
          active = true;
          if (!state.name) {
            state.name = pickStarterName(Math.random, '', currentGender());
          }
          creator?.setMode('step1');
          creator?.syncFromState();
          if (typeof window !== 'undefined') window.__calm?.start?.setCustomizing?.(true);
          attachHeroCam();
          if (!api.isMobile) setTimeout(() => creator?.focusName(), 90);
        }
      } else {
        // Signed in mid-session (e.g. Visitor clicked Enroll / Sign up in HUD)
        if (wasVisitor && m.isNew === true && !state.created) {
          openCustomize({ firstCreate: true });
        } else if (!state.created && m.isNew !== true && !inGameCust) {
          const acctName = typeof m.account?.name === 'string' && m.account.name ? m.account.name : '';
          state.created = true;
          if (state.tutorial === 'pending') state.tutorial = 'done';
          if (acctName) state.name = acctName;
          if (!state.createdAt) state.createdAt = Date.now();
          saveOnboardState(state, storage);
          if (acctName) emitName(acctName, 'auth', null);
          creator?.syncFromState();
        }
      }
    } else if (m.state === 'signed_out') {
      titleCtxRef?.refresh?.();
      if (!engine.playing && hasOnlineAuth && !state.created) {
        engine.net?.setVisitor?.(true);
        creator?.setMode('welcome');
        if (typeof window !== 'undefined') window.__calm?.start?.setCustomizing?.(true);
        attachHeroCam();
      }
    }
  });

  engine.net?.on?.('profile', (profile) => {
    // Never let a background WebSocket reconnect clobber unsaved edits while in-game Customize is open.
    if (inGameCust && !profile?.cleared && (inGameEditedLook || inGameEditedName)) {
      return;
    }
    didEditLook = false;
    state.lookEditedPending = false;
    engine.net?.setLookEdited?.(false);
    if (profile?.cleared) {
      didEditName = false;
      pendingEditedName = '';
      pendingRenameFallback = '';
      const nextGuest = typeof profile.name === 'string' && profile.name ? profile.name : '';
      clearStoredProfile(state, nextGuest, storage);
      if (nextGuest) emitName(nextGuest, 'server', null);
      else activeName = '';
      creator?.syncFromState();
      updateReturningPill();
      return;
    }
    const wantRename = didEditName && pendingEditedName && pendingEditedName !== profile?.name;
    const renameTarget = wantRename ? pendingEditedName : '';
    const fallbackProfileName = wantRename && typeof profile?.name === 'string' ? profile.name : '';
    didEditName = false;
    pendingEditedName = '';

    const profileToApply = wantRename ? { ...profile, name: undefined } : profile;
    const res = applyAccountProfile(state, profileToApply, look, api.lookOptions || {}, storage);
    if (res.lookChanged) {
      // commitLook persists unr-sim-look-v1 and notifies api.onLookChange -> engine.setLook without echoing back to server.
      commitLook(api, { syncNet: false });
    }
    if (wantRename && engine.net?.state === 'online' && typeof engine.net.setName === 'function') {
      lastRequestedName = renameTarget;
      pendingRenameFallback = fallbackProfileName;
      explicitRenamePending = true; // a pending explicit rename from before the reconnect
      engine.net.setName(renameTarget);
    } else if (!wantRename) {
      pendingRenameFallback = '';
      const restoredName = typeof profile?.name === 'string' && profile.name ? profile.name : state.name;
      if (res.nameChanged || (restoredName && restoredName !== activeName)) {
        engine.net?.setLocalName?.(restoredName);
        emitName(restoredName, 'profile', null);
      }
    }
    if (!engine.playing && profile?.saved && creator?.mode === 'welcome') {
      if (state.tutorial === 'pending') {
        state.tutorial = 'done';
        saveOnboardState(state, storage);
      }
      active = false;
      creator.setMode('customize');
      if (typeof window !== 'undefined') window.__calm?.start?.setCustomizing?.(false);
      detachHeroCam();
    }
    creator?.syncFromState();
    updateReturningPill();
    if (engine.playing && !wantRename && (res.nameChanged || res.lookChanged)) {
      ui.showToast?.(`Signed in — restored ${state.name}.`);
    }
  });

  engine.net?.on?.('nameStatus', (ev) => {
    if (!ev || typeof ev !== 'object') return;
    const assigned = typeof ev.name === 'string' && ev.name ? ev.name : activeName;
    if (ev.adjusted === 'suffixed') {
      // Keep the unsuffixed base name as localName so an in-session reconnect retries the base name.
      if (state.name) engine.net?.setLocalName?.(state.name);
      emitName(assigned, 'server', 'suffixed');
      creator?.syncFromState();
      ui.showToast?.(`That name is in use online — playing as ${assigned}.`, { onboarding: true });
    } else if (ev.rejected) {
      // Clear the rejected name from localStorage (never storing the server's guest tag either, which fails code:'bot')
      // so subsequent visits do not re-submit the rejected name or loop on the rename modal.
      state.name = '';
      saveOnboardState(state, storage);
      engine.net?.setLocalName?.(null);
      emitName(assigned, 'server', 'rejected');
      creator?.syncFromState();
      const reason = clientNameHint(ev.rejected);
      ui.showToast?.(`${reason} Playing as ${assigned}.`, { onboarding: true });
      if (engine.playing) ensureRenameModal().open(reason, pickStarterName(Math.random, '', currentGender()));
    }
  });

  engine.net?.on?.('name', (m) => {
    if (!m || typeof m !== 'object') return;
    if (m.ok === true && typeof m.name === 'string') {
      const explicit = explicitRenamePending; // only an explicit rename announces itself
      explicitRenamePending = false;
      const storeName = (m.adjusted === 'suffixed' && lastRequestedName) ? lastRequestedName : m.name;
      lastRequestedName = '';
      pendingRenameFallback = '';
      updateStoredName(state, storeName, storage);
      engine.net?.setLocalName?.(storeName);
      emitName(m.name, 'server', m.adjusted || null);
      creator?.syncFromState();
      if (renameModal?.isOpen) renameModal.close();
      if (m.adjusted === 'suffixed') {
        ui.showToast?.(`That name is taken online — now playing as ${m.name}.`, { onboarding: true });
      } else if (explicit) {
        ui.showToast?.(`Name updated to ${m.name}.`, { onboarding: true });
      }
      // initial auto-sync on Play (onPlay -> setName): no "Name updated to …" toast
    } else if (m.ok === false) {
      lastRequestedName = '';
      explicitRenamePending = false;
      if (pendingRenameFallback) {
        const fb = pendingRenameFallback;
        pendingRenameFallback = '';
        updateStoredName(state, fb, storage);
        engine.net?.setLocalName?.(fb);
        emitName(fb, 'profile', null);
        creator?.syncFromState();
      }
      const hint = clientNameHint(m.code);
      if (renameModal?.isOpen) renameModal.showErr(hint);
      else {
        ui.showToast?.(hint, { onboarding: true });
        if (engine.playing) ensureRenameModal().open(hint, pickStarterName(Math.random, '', currentGender()));
      }
    }
  });

  engine.net?.on?.('err', (m) => {
    if (!m || m.m !== 'name') return;
    lastRequestedName = '';
    explicitRenamePending = false;
    if (pendingRenameFallback) {
      const fb = pendingRenameFallback;
      pendingRenameFallback = '';
      updateStoredName(state, fb, storage);
      engine.net?.setLocalName?.(fb);
      emitName(fb, 'profile', null);
      creator?.syncFromState();
    }
    const hint = clientNameHint(m.code);
    if (renameModal?.isOpen) renameModal.showErr(hint);
    else ui.showToast?.(hint, { onboarding: true });
  });

  engine.net?.on?.('welcome', (m) => {
    didEditLook = false;
    if (state.lookEditedPending) {
      state.lookEditedPending = false;
      saveOnboardState(state, storage);
    }
    didEditName = false;
    pendingEditedName = '';
    if (!m?.profile) pendingRenameFallback = '';
    engine.net?.setLookEdited?.(false);
    creator?.refreshWelcome?.();
    if (m && typeof m.name === 'string' && m.name && !m.profile && !m.nameAdjusted && !m.nameRejected) {
      if (m.name !== activeName) {
        emitName(m.name, 'server', null);
      }
    }
  });

  // ---- Public seam surface (docs/wave3/SEAMS.md) ----
  const onboard = {
    get active() { return active; },
    get done() { return done; },
    get modalOpen() { return !!renameModal?.isOpen || inGameCust; },
    get visitorSession() { return visitorSession; },
    events,
    state: snapshot,
    onDone(cb) {
      if (typeof cb !== 'function') return () => {};
      if (done) {
        cb(doneDetail);
        return () => {};
      }
      const handler = (e) => {
        events.removeEventListener('onboard.done', handler);
        cb(e.detail);
      };
      events.addEventListener('onboard.done', handler);
      return () => events.removeEventListener('onboard.done', handler);
    },
    rename(nextName) {
      const check = validateClientName(nextName);
      if (!check.ok) return { ok: false, code: check.code };
      pendingRenameFallback = '';
      if (engine.net?.state === 'online') {
        lastRequestedName = check.name;
        explicitRenamePending = true; // an explicit rename through the seam
        const ok = !!engine.net.setName(check.name);
        if (!ok) { lastRequestedName = ''; explicitRenamePending = false; }
        return { ok, pending: true };
      }
      updateStoredName(state, check.name, storage);
      engine.net?.setLocalName?.(check.name);
      emitName(check.name, 'local', null);
      creator?.syncFromState();
      return { ok: true, name: check.name };
    },
    openRename(note, initialValue) { ensureRenameModal().open(note || '', initialValue); },
    closeRename() { renameModal?.close?.(); },
    openCustomize(o) { return openCustomize(o); },
    closeCustomize(o) { return closeCustomize(o); },
    skipTutorial() { tutorial?.skip?.(); },
    get creator() { return creator; },
    get tutorial() { return tutorial; },
  };

  api.onboard = onboard;
  engine.onboard = onboard;
  if (typeof window !== 'undefined') window.__onboard = onboard;
  return onboard;
}
