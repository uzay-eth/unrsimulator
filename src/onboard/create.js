// First-visit entry (Welcome: Sign up / sign in vs Explore as a visitor), character creator
// (Step 1: Name & Person across all 16 Women/Men bodies; Step 2: Look customiser), and returning/in-game Customize.
import { BODY_CATALOG, BODY_BY_ID, WOMEN_BODIES, MEN_BODIES, applyBodyDefaultLook } from '../../shared/bodies.js';
import { NAME_MAX, clientNameHint } from '../../shared/names.js';
import { h, isolateKeys } from '../ui/util.js';
import { ICONS } from '../ui/icons.js';
import { openSignupOn } from '../ui/social/student.js';
import { playFirstOn, healthOpenSignup, onPlayFirstHealth } from '../playfirst/flag.js';
import { realAssetDirectory } from '../real/core/asset-path.js';
import { validateClientName, pickStarterName, pickRandomBody } from './store.js';

const PORTRAITS_URL = `${realAssetDirectory}people/portraits.webp`;

export function attachCreator({
  titleCtx, api, engine, state,
  onConfirm, onNameValid, onLookEdit,
  onWelcomeSignIn, onWelcomeVisitor, onCustomizeDone,
}) {
  const { root, body, foot, play, dice, look, rowEls, refresh, changed, start, aboutModal, helpModal, syncTabs } = titleCtx;
  const options = api.lookOptions || {};

  let mode = state.created ? 'customize' : 'step1'; // 'welcome' | 'step1' | 'step2' | 'customize'
  let activeGender = (BODY_BY_ID[look.body]?.g === 'm') ? 'm' : 'f';
  let customColoursEdited = false;
  let userTypedName = !!state.created;

  // In real skin, each of the 16 Rocketbox people carries their own baked haircut, so the legacy hairStyle chip row
  // is redundant once the player picks their person directly. Keep it visible in non-real / stylised skins.
  const syncRealSkin = () => {
    const isReal = engine?.skin === 'real' || !!engine?.ctx?.real;
    root.classList.toggle('onb-real-skin', isReal);
    if (rowEls.hairStyle) rowEls.hairStyle.classList.toggle('onb-hide-hairstyle', isReal);
  };
  syncRealSkin();

  // ---- Welcome block (shown on fresh online visit before sign-up or visitor exploration) ----
  const welcomeBox = h('div', 'onb-welcome-box');
  const welcomeEyebrow = h('div', 'onb-eyebrow', 'University of Nevada, Reno');
  const welcomeTitle = h('h2', 'onb-title onb-welcome-title', 'Welcome to campus');
  const welcomeSub = h('p', 'onb-welcome-sub');
  const welcomePerks = h('p', 'onb-welcome-perks');
  const welcomeVisNote = h('p', 'onb-welcome-visnote', 'Or jump right in as a Visitor — random look, walk and fly a broom freely, no quests or saved progress.');
  welcomeBox.append(welcomeEyebrow, welcomeTitle, welcomeSub, welcomePerks, welcomeVisNote);

  // ---- Step 1 header (hidden in welcome, step2 & customize) ----
  const step1Head = h('div', 'onb-head');
  const step1Left = h('div', 'onb-head-text');
  step1Left.append(h('div', 'onb-eyebrow', 'Step 1 of 2'), h('h2', 'onb-title', 'Create your character'));
  const step1Dice = h('button', 'btn btn-sm btn-ghost onb-surprise');
  step1Dice.type = 'button';
  step1Dice.innerHTML = ICONS.dice + '<span>Surprise me</span>';
  step1Head.append(step1Left, step1Dice);

  // ---- Step 2 bar (shown in step2 only) ----
  const step2Bar = h('div', 'onb-step2-bar');
  const step2Back = h('button', 'btn btn-sm btn-ghost onb-back-chip', '← Name & person');
  step2Back.type = 'button';
  const step2Meta = h('div', 'onb-step2-meta');
  const step2Eyebrow = h('span', 'onb-eyebrow', 'Step 2 of 2');
  const step2Summary = h('span', 'onb-summary');
  step2Meta.append(step2Eyebrow, step2Summary);
  step2Bar.append(step2Back, step2Meta);

  // ---- Shared Identity Block (Name + 16-body Person picker; shown in step1 & customize) ----
  const identity = h('div', 'onb-identity');

  // Name field
  const nameBlock = h('div', 'onb-field');
  const nameRowHead = h('div', 'onb-field-head');
  const nameLabel = h('label', 'onb-label', 'Display name');
  nameLabel.htmlFor = 'onb-name-input';
  const nameCount = h('span', 'onb-count');
  nameRowHead.append(nameLabel, nameCount);

  const nameInputWrap = h('div', 'onb-name-wrap');
  const nameInput = h('input', 'onb-name-input');
  nameInput.id = 'onb-name-input';
  nameInput.type = 'text';
  nameInput.maxLength = NAME_MAX;
  nameInput.autocomplete = 'nickname';
  nameInput.spellcheck = false;
  nameInput.placeholder = 'Pick a name';
  nameInput.value = state.name || '';
  isolateKeys(nameInput);
  nameInputWrap.append(nameInput);

  const nameMsg = h('div', 'onb-name-msg');
  nameMsg.setAttribute('aria-live', 'polite');
  nameBlock.append(nameRowHead, nameInputWrap, nameMsg);

  // Person picker (all 16 shipped bodies: 8 women + 8 men)
  const personBlock = h('div', 'onb-field onb-person-field');
  const personHead = h('div', 'onb-field-head');
  personHead.append(h('span', 'onb-label', 'Person'));

  const genderBar = h('div', 'onb-gender');
  genderBar.setAttribute('role', 'tablist');
  genderBar.setAttribute('aria-label', 'Choose women or men');
  const genderBtns = {};
  for (const [g, label] of [['f', `Women (${WOMEN_BODIES.length})`], ['m', `Men (${MEN_BODIES.length})`]]) {
    const b = h('button', 'onb-gender-btn', label);
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.dataset.gender = g;
    b.addEventListener('click', () => {
      // When switching gender tab, if current body is in the other group, immediately preview the first body of this group
      const cur = BODY_BY_ID[look.body];
      if (!cur || cur.g !== g) {
        const list = g === 'f' ? WOMEN_BODIES : MEN_BODIES;
        if (list[0]) selectBody(list[0].id);
        else { activeGender = g; renderBodies(); }
      } else {
        activeGender = g;
        renderBodies();
      }
      b.blur();
    });
    genderBtns[g] = b;
    genderBar.append(b);
  }

  const bodyGrid = h('div', 'onb-bodies');
  bodyGrid.setAttribute('role', 'radiogroup');
  bodyGrid.setAttribute('aria-label', 'Choose a person');

  const bodyCards = new Map();
  let fIdx = 0;
  let mIdx = 0;
  for (let i = 0; i < BODY_CATALOG.length; i++) {
    const b = BODY_CATALOG[i];
    const col = i % 4;
    const row = Math.floor(i / 4);
    const num = b.g === 'f' ? ++fIdx : ++mIdx;
    const btn = h('button', 'onb-body-card');
    btn.type = 'button';
    btn.setAttribute('role', 'radio');
    btn.dataset.body = b.id;
    btn.dataset.gender = b.g;
    const thumb = h('span', 'onb-body-thumb');
    thumb.style.backgroundImage = `url("${PORTRAITS_URL}")`;
    thumb.style.backgroundPosition = `${(col / 3) * 100}% ${(row / 3) * 100}%`;
    const check = h('span', 'onb-body-check', '✓');
    check.setAttribute('aria-hidden', 'true');
    btn.append(thumb, check);
    const label = `${b.g === 'f' ? 'Woman' : 'Man'} ${num}`;
    btn.setAttribute('aria-label', `${label} (${b.label})`);
    btn.title = label;
    btn.addEventListener('click', () => {
      selectBody(b.id);
      btn.blur();
    });
    bodyCards.set(b.id, btn);
    bodyGrid.append(btn);
  }

  personBlock.append(personHead, genderBar, bodyGrid);
  identity.append(nameBlock, personBlock);

  // Mount creation elements at the top of `.title-body` before existing customiser `.cust-head`
  body.prepend(welcomeBox, step1Head, step2Bar, identity);

  // ---- Welcome, Step 1, Step 2 & Customize footers inside `.title-foot` ----
  const footWelcome = h('div', 'onb-foot onb-foot-welcome');
  const welcomeSignInBtn = h('button', 'btn btn-primary btn-play onb-btn-signin');
  welcomeSignInBtn.type = 'button';
  const welcomeVisitorBtn = h('button', 'btn onb-btn-secondary onb-btn-visitor', 'Explore as a visitor');
  welcomeVisitorBtn.type = 'button';
  footWelcome.append(welcomeSignInBtn, welcomeVisitorBtn);

  const footStep1 = h('div', 'onb-foot onb-foot-step1');
  const quickBtn = h('button', 'btn btn-primary btn-play onb-btn-quick');
  quickBtn.type = 'button';
  quickBtn.innerHTML = '<span>Quick start</span>';
  const nextBtn = h('button', 'btn onb-btn-secondary onb-btn-next');
  nextBtn.type = 'button';
  nextBtn.textContent = 'Customize look →';
  footStep1.append(quickBtn, nextBtn);

  const footStep2 = h('div', 'onb-foot onb-foot-step2');
  const startBtn = h('button', 'btn btn-primary btn-play onb-btn-start');
  startBtn.type = 'button';
  startBtn.innerHTML = '<span>Start on campus</span><kbd class="play-key">Enter</kbd>';
  footStep2.append(startBtn);

  const footCust = h('div', 'onb-foot onb-foot-customize');
  const custDoneBtn = h('button', 'btn btn-primary btn-play onb-btn-done', 'Save & close');
  custDoneBtn.type = 'button';
  footCust.append(custDoneBtn);

  foot.insertBefore(footWelcome, play);
  foot.insertBefore(footStep1, play);
  foot.insertBefore(footStep2, play);
  foot.insertBefore(footCust, play);

  // PLAY_FIRST (docs/designs/play-first.md): "Play now" leads, sign-up second. Off or unknown: today's card, untouched.
  let welcomeLayout = 'classic'; // 'classic' | 'play'
  let welcomeSaveNote = null;
  function applyPlayFirstWelcome(net) {
    if (!welcomeSaveNote) {
      welcomeSaveNote = h('p', 'onb-welcome-savenote', '');
      footWelcome.append(welcomeSaveNote);
    }
    const open = welcomeOpenSignup(net);
    welcomeSaveNote.textContent = open ? 'Sign up any time to save your progress.' : 'Sign in any time to save your progress.';
    welcomeSub.textContent = 'Walk the Quad, fly a broom and finish your first quest. No sign-up needed.';
    welcomePerks.hidden = true;
    welcomeVisNote.hidden = true;
    welcomeSaveNote.hidden = false;
    welcomeVisitorBtn.textContent = 'Play now';
    welcomeSignInBtn.textContent = open ? 'Sign up / sign in' : 'Sign in with your UNR email';
    setWelcomeOrder('play');
  }
  /** open sign-up for the Welcome card: the build switch AND the server's word (its welcome frame once the socket has
   *  spoken, GET /health before that), so the label is right at first paint and never flips on a normal load */
  function welcomeOpenSignup(net) {
    if (!openSignupOn(null)) return false; // built without VITE_OPEN_SIGNUP
    if (net?.features?.openSignup === true) return true;
    if (net && net.selfId != null) return false; // the socket has spoken
    const fromHealth = healthOpenSignup();
    return fromHealth === null ? openSignupOn(net) : fromHealth;
  }
  function setWelcomeOrder(next) {
    if (welcomeLayout === next) return;
    welcomeLayout = next;
    const play = next === 'play';
    welcomeVisitorBtn.classList.toggle('btn-primary', play);
    welcomeVisitorBtn.classList.toggle('btn-play', play);
    welcomeVisitorBtn.classList.toggle('onb-btn-secondary', !play);
    welcomeSignInBtn.classList.toggle('btn-primary', !play);
    welcomeSignInBtn.classList.toggle('btn-play', !play);
    welcomeSignInBtn.classList.toggle('onb-btn-secondary', play);
    footWelcome.classList.toggle('onb-foot-playfirst', play);
    // first in DOM and tab order: Play now in the play-first card, Sign up in today's
    const order = play ? [welcomeVisitorBtn, welcomeSignInBtn] : [welcomeSignInBtn, welcomeVisitorBtn];
    if (welcomeSaveNote) order.push(welcomeSaveNote);
    footWelcome.replaceChildren(...order);
  }

  function refreshWelcome() {
    const pfNet = api.net || engine?.net;
    if (playFirstOn(pfNet)) { applyPlayFirstWelcome(pfNet); return; }
    if (welcomeLayout !== 'classic') {
      welcomeVisNote.hidden = false;
      if (welcomeSaveNote) welcomeSaveNote.hidden = true;
      welcomeVisitorBtn.textContent = 'Explore as a visitor';
      setWelcomeOrder('classic');
    }
    const open = openSignupOn(api.net || engine?.net);
    welcomeSub.textContent = open
      ? 'Sign up with any email to create your student, attend classes, complete quests, and chat.'
      : 'Sign in with your UNR email to create your student, attend classes, complete quests, and chat.';
    welcomePerks.textContent = 'Have a @unr.edu email? Unlock the UNR Verified badge, the Nevada Navy & Silver outfit, and welcome Wolf Bucks.';
    welcomePerks.hidden = !open;
    welcomeSignInBtn.textContent = open ? 'Sign up / sign in' : 'Sign in with your UNR email';
  }
  refreshWelcome();
  // GET /health may answer after the card is built (it normally answers first): re-render the card once it does
  onPlayFirstHealth(() => { try { refreshWelcome(); } catch { /* never break the title screen */ } });

  // ---- Helpers ----
  function validateInput(showErrors = false, { notify = true } = {}) {
    const raw = nameInput.value;
    const len = [...raw.trim()].length;
    nameCount.textContent = `${Math.min(len, NAME_MAX)}/${NAME_MAX}`;
    const res = validateClientName(raw);
    if (res.ok) {
      nameInput.setAttribute('aria-invalid', 'false');
      nameMsg.textContent = '';
      nameMsg.classList.remove('is-err');
      if (notify) onNameValid?.(res.name);
      return res;
    }
    if (showErrors || raw.trim().length > 0) {
      nameInput.setAttribute('aria-invalid', 'true');
      nameMsg.textContent = clientNameHint(res.code);
      nameMsg.classList.add('is-err');
    } else {
      nameInput.setAttribute('aria-invalid', 'false');
      nameMsg.textContent = '';
      nameMsg.classList.remove('is-err');
    }
    return res;
  }

  function selectBody(id) {
    const meta = BODY_BY_ID[id];
    if (!meta) return;
    const prevGender = BODY_BY_ID[look.body]?.g || activeGender;
    look.body = meta.id;
    look.hairStyle = meta.hairStyle;
    if (mode === 'step1' && !customColoursEdited) {
      applyBodyDefaultLook(look, meta, options);
    }
    activeGender = meta.g;
    if (mode === 'step1' && !state.created && !userTypedName && prevGender !== meta.g) {
      nameInput.value = pickStarterName(Math.random, nameInput.value, meta.g);
      validateInput(false);
    }
    onLookEdit?.();
    changed();
    renderBodies();
    updateSummary();
  }

  function renderBodies() {
    for (const g of ['f', 'm']) {
      genderBtns[g].setAttribute('aria-selected', String(activeGender === g));
    }
    for (const [id, btn] of bodyCards) {
      const show = btn.dataset.gender === activeGender;
      btn.hidden = !show;
      btn.setAttribute('aria-checked', String(look.body === id));
    }
  }

  function updateSummary() {
    const displayName = (validateClientName(nameInput.value).name) || state.name || 'Student';
    step2Summary.textContent = displayName;
  }

  function setMode(next) {
    if (next === 'step1' && (mode === 'customize' || mode === 'welcome')) {
      customColoursEdited = false;
      userTypedName = false;
    }
    mode = next;
    root.dataset.onbMode = mode;
    root.classList.toggle('onb-welcome', mode === 'welcome');
    root.classList.toggle('onb-creating', mode === 'step1' || mode === 'step2');
    syncRealSkin();
    refreshWelcome();
    renderBodies();
    updateSummary();
    if (mode === 'step2' || mode === 'customize') {
      refresh?.();
      syncTabs?.();
    }
    body.scrollTop = 0;
  }

  function ensureValidBeforeStart() {
    const res = validateInput(true);
    if (!res.ok) {
      if (mode === 'step2') setMode('step1');
      try { nameInput.focus({ preventScroll: true }); } catch { /* ignore */ }
      return false;
    }
    return true;
  }

  // ---- Wire events ----
  nameInput.addEventListener('input', () => {
    userTypedName = true;
    validateInput(false);
    updateSummary();
  });
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (validateInput(true).ok) nameInput.blur();
    }
  });
  step1Dice.addEventListener('click', () => {
    customColoursEdited = false;
    userTypedName = false;
    const picked = pickRandomBody(Math.random, look.body);
    look.body = picked.id;
    look.hairStyle = picked.hairStyle;
    applyBodyDefaultLook(look, picked, options);
    look.hat = 'none';
    look.style = 'student';
    look.saddle = -1;
    delete look.outfit;
    activeGender = picked.g;
    nameInput.value = pickStarterName(Math.random, nameInput.value, picked.g);
    validateInput(false);
    onLookEdit?.();
    changed();
    renderBodies();
    updateSummary();
    step1Dice.blur();
  });

  // Track clicks on unlocked look controls (swatches, outfit/trim chips) so Customize edits sync to server.
  body.addEventListener('click', (e) => {
    const ctl = e.target?.closest?.('.swatch, .choice');
    if (ctl && !ctl.classList.contains('is-locked') && !ctl.disabled && ctl.getAttribute('aria-disabled') !== 'true') {
      customColoursEdited = true;
      onLookEdit?.();
    }
  });

  // In Customize mode, existing "Surprise me" also samples across all 16 bodies (#195);
  // in Step 2, keep the person chosen in Step 1 so colours randomize without discarding their pick.
  dice.addEventListener('click', () => {
    customColoursEdited = true;
    onLookEdit?.();
    if (mode === 'customize') {
      const picked = pickRandomBody(Math.random, look.body);
      look.body = picked.id;
      look.hairStyle = picked.hairStyle;
      delete look.outfit;
      activeGender = picked.g;
      changed();
      renderBodies();
      updateSummary();
    }
  });

  welcomeSignInBtn.addEventListener('click', () => {
    onWelcomeSignIn?.();
    welcomeSignInBtn.blur();
  });
  welcomeVisitorBtn.addEventListener('click', () => {
    onWelcomeVisitor?.();
    welcomeVisitorBtn.blur();
  });
  custDoneBtn.addEventListener('click', () => {
    if (!api._canStartTitle || api._canStartTitle()) {
      onCustomizeDone?.();
    }
    custDoneBtn.blur();
  });

  nextBtn.addEventListener('click', () => {
    if (!ensureValidBeforeStart()) return;
    setMode('step2');
    nextBtn.blur();
  });
  step2Back.addEventListener('click', () => {
    setMode('step1');
    step2Back.blur();
  });
  quickBtn.addEventListener('click', () => {
    if (!ensureValidBeforeStart()) return;
    onConfirm?.({ quickStart: true, name: validateClientName(nameInput.value).name });
    start();
  });
  startBtn.addEventListener('click', () => {
    if (!ensureValidBeforeStart()) return;
    onConfirm?.({ quickStart: false, name: validateClientName(nameInput.value).name });
    start();
  });

  // Step 2 Escape steps back to Step 1; Welcome blocks calm's Escape-from-Customize (modals still close first).
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || root.hidden) return;
    if (aboutModal?.isOpen || helpModal?.isOpen || root.querySelector('.modal:not([hidden])')) return;
    if (mode === 'welcome') {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (mode !== 'step2') return;
    e.preventDefault();
    e.stopPropagation();
    setMode('step1');
  }, true);

  // Guard Play / Enter key on title screen so an invalid name cannot enter campus.
  api._canStartTitle = () => {
    if (mode === 'welcome') return false;
    if (mode === 'step1' || mode === 'step2') return ensureValidBeforeStart();
    // Migrated pre-Wave-3 player keeping their existing server/account name (blank input, no custom name saved yet).
    if (!nameInput.value.trim() && !state.name) return true;
    // In returning Customize mode: if the user cleared or broke the name input while editing, validate it cleanly.
    const res = validateInput(true);
    if (!res.ok) {
      try { nameInput.focus({ preventScroll: true }); } catch { /* ignore */ }
      return false;
    }
    return true;
  };

  // Sync from external updates (e.g. signed-in account profile restore or Customize close).
  function syncFromState() {
    const want = state.name || '';
    if (nameInput.value !== want) nameInput.value = want;
    if (state.created) userTypedName = true;
    const meta = BODY_BY_ID[look.body];
    if (meta) activeGender = meta.g;
    validateInput(false, { notify: false });
    renderBodies();
    refresh?.();
    refreshWelcome();
    updateSummary();
  }

  function revertInvalidName() {
    const res = validateClientName(nameInput.value);
    if (!res.ok) {
      nameInput.value = state.name || '';
      validateInput(false, { notify: false });
      updateSummary();
    }
  }

  validateInput(false, { notify: false });
  setMode(mode);

  return {
    get mode() { return mode; },
    setMode,
    syncFromState,
    refreshWelcome,
    revertInvalidName,
    selectBody,
    focusName() { try { nameInput.focus({ preventScroll: true }); } catch { /* ignore */ } },
    /** PLAY_FIRST: focus "Play now" (only when it is the card's primary action) */
    focusPlay() {
      if (mode !== 'welcome' || welcomeLayout !== 'play') return;
      try { welcomeVisitorBtn.focus({ preventScroll: true }); } catch { /* ignore */ }
    },
  };
}
