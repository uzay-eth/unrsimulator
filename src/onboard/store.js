// First-visit onboarding and character persistence store (localStorage + account profile sync).
// Pure ES module so unit tests can run it in Node with an injected storage mock.
import { BODY_CATALOG, BODY_BY_ID, WOMEN_BODIES, MEN_BODIES, applyBodyDefaultLook, bodyGender as resolveBodyGender } from '../../shared/bodies.js';
import {
  checkNameShape,
  starterName,
  STARTER_NAMES_WOMEN,
  STARTER_NAMES_MEN,
  isStudentPoolName,
  studentNameGender,
  NPC_NAMES,
  NPC_ROLES,
  STAFF_RESERVED_WORDS,
  STAFF_SUBSTRINGS,
} from '../../shared/names.js';
import { CLASSES, BANNERS, NO_BANNER, BODIES } from '../../shared/protocol.js';

export const ONBOARD_KEY = 'unr.onboard.v1';
export const LEGACY_BODY_KEY = 'unr-real-body-v1';
export const LEGACY_LOOK_KEY = 'unr-sim-look-v1';
export const LEGACY_PROGRESS_KEY = 'unr.progress.v1';

const RESERVED_SET = new Set(STAFF_RESERVED_WORDS);
const NPC_NAME_SET = new Set(NPC_NAMES.map((n) => n.toLowerCase()));
const NPC_ROLE_SET = new Set(NPC_ROLES.map((r) => r.toLowerCase()));
const STARTER_WOMEN_SET = new Set(STARTER_NAMES_WOMEN.map((n) => n.toLowerCase()));
const STARTER_MEN_SET = new Set(STARTER_NAMES_MEN.map((n) => n.toLowerCase()));
// Legacy single-word #322 starter defaults (only used to detect an unconfirmed pre-Play gender mismatch on reload).
const LEGACY_STARTER_WOMEN_SET = new Set([
  'avery', 'casey', 'dakota', 'elena', 'hannah', 'harper', 'iris', 'layla', 'mina',
  'morgan', 'nora', 'olivia', 'priya', 'quinn', 'riley', 'sienna', 'sofia', 'zara', 'zoe',
]);
const LEGACY_STARTER_MEN_SET = new Set([
  'alex', 'blake', 'cam', 'emre', 'ezra', 'finley', 'kai', 'leo', 'liam',
  'lucas', 'mateo', 'noah', 'omar', 'owen', 'river', 'rowan', 'tariq',
]);

function defaultStorage() {
  try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; }
}

export function defaultOnboardState() {
  return {
    version: 1,
    created: false,
    name: '',
    quickStart: false,
    tutorial: 'pending', // 'pending' | 'done' | 'skipped'
    createdAt: 0,
    lookEditedPending: false,
  };
}

/** Client-side UX check (server/core/names.js remains authoritative). */
export function validateClientName(raw) {
  const shape = checkNameShape(raw);
  if (!shape.ok) return shape;
  const low = shape.name.toLowerCase();
  const compact = low.replace(/[^a-z0-9]/g, '');
  if (NPC_NAME_SET.has(low) || NPC_ROLE_SET.has(low)) return { ok: false, code: 'npc' };
  const words = low.split(/[ _'-]+/).filter(Boolean);
  if (RESERVED_SET.has(low) || RESERVED_SET.has(compact) || words.some((w) => RESERVED_SET.has(w))) {
    return { ok: false, code: 'reserved' };
  }
  for (const sub of STAFF_SUBSTRINGS) {
    if (compact.includes(sub)) return { ok: false, code: 'reserved' };
  }
  return shape;
}

export function pickStarterName(rand = Math.random, avoid = '', gender = null) {
  const prev = String(avoid || '').toLowerCase();
  for (let i = 0; i < 8; i++) {
    const n = starterName(rand, gender);
    if (n.toLowerCase() !== prev) return n;
  }
  return starterName(rand, gender);
}

export function pickRandomBody(rand = Math.random, avoid = '') {
  for (let i = 0; i < 8; i++) {
    const b = BODY_CATALOG[Math.floor(rand() * BODY_CATALOG.length)];
    if (b && b.id !== avoid) return b;
  }
  return BODY_CATALOG[0];
}

/**
 * Assign a random Visitor look (50/50 Women or Men, random body in that group, normal palette).
 * Mutates `look` in memory without touching localStorage or marking a character created.
 */
export function pickVisitorCharacter(look, lookOptions = {}, rand = Math.random) {
  const gender = rand() < 0.5 ? 'f' : 'm';
  const group = gender === 'f' ? WOMEN_BODIES : MEN_BODIES;
  const idx = Math.min(group.length - 1, Math.max(0, Math.floor(rand() * group.length)));
  const b = group[idx] || BODY_CATALOG[0];
  const pick = (arr) => (Array.isArray(arr) && arr.length ? arr[Math.min(arr.length - 1, Math.max(0, Math.floor(rand() * arr.length)))] : undefined);
  if (look && typeof look === 'object') {
    look.body = b.id;
    look.hairStyle = b.hairStyle;
    applyBodyDefaultLook(look, b, lookOptions || null);
    const top = pick(lookOptions?.top);
    const bottom = pick(lookOptions?.bottom);
    const shoes = pick(lookOptions?.shoes);
    if (top !== undefined) look.top = top;
    if (bottom !== undefined) look.bottom = bottom;
    if (shoes !== undefined) look.shoes = shoes;
    look.style = 'student';
    look.cls = CLASSES[0].id;
    look.colorway = 0;
    look.hat = 'none';
    look.saddle = -1;
    look.banner = NO_BANNER;
    look.trim = 0;
    delete look.outfit;
  }
  return { gender, body: b.id, look };
}

export function loadOnboardState(storage = defaultStorage()) {
  const base = defaultOnboardState();
  if (!storage) return base;
  try {
    const raw = storage.getItem(ONBOARD_KEY);
    if (!raw) return base;
    const saved = JSON.parse(raw);
    if (!saved || typeof saved !== 'object') return base;
    base.created = saved.created === true;
    if (typeof saved.name === 'string') {
      const check = checkNameShape(saved.name);
      if (check.ok) base.name = check.name;
    }
    base.quickStart = saved.quickStart === true;
    if (saved.tutorial === 'done' || saved.tutorial === 'skipped' || saved.tutorial === 'pending') {
      base.tutorial = saved.tutorial;
    }
    if (Number.isFinite(saved.createdAt) && saved.createdAt > 0) base.createdAt = saved.createdAt;
    base.lookEditedPending = saved.lookEditedPending === true;
    if (isVisitorTutorialStatus(saved.visitorTutorial)) base.visitorTutorial = saved.visitorTutorial;
  } catch { /* corrupt JSON: defaults */ }
  return base;
}

export function saveOnboardState(state, storage = defaultStorage()) {
  if (!storage || !state) return false;
  try {
    const payload = {
      version: 1,
      created: !!state.created,
      name: typeof state.name === 'string' ? state.name : '',
      quickStart: !!state.quickStart,
      tutorial: state.tutorial === 'done' || state.tutorial === 'skipped' ? state.tutorial : 'pending',
      createdAt: Number.isFinite(state.createdAt) ? state.createdAt : 0,
    };
    if (state.lookEditedPending) payload.lookEditedPending = true;
    if (isVisitorTutorialStatus(state.visitorTutorial)) payload.visitorTutorial = state.visitorTutorial;
    storage.setItem(ONBOARD_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

/**
 * Fill in sensible defaults for a first-time visitor without marking `created` yet.
 * Preserves pre-Wave-3 players' saved body (`unr-real-body-v1`), look, and server/account name without
 * overwriting storage at boot. Samples from all 16 shipped bodies for fresh visitors (#195) and writes a
 * `created: false` marker so reloading before Play still returns to first-visit creation.
 */
export function ensureInitialCharacter(state, look, opts = {}) {
  const rand = opts.rand || Math.random;
  const storage = opts.storage !== undefined ? opts.storage : defaultStorage();

  if (!state.created) {
    let hasOnboardRecord = false;
    let storedBodyId = null;
    let hasLegacySave = false;
    const preBody = typeof opts.preBody === 'string' && BODY_BY_ID[opts.preBody] ? opts.preBody : null;
    try {
      if (storage) {
        hasOnboardRecord = !!storage.getItem(ONBOARD_KEY);
        const rawBody = storage.getItem(LEGACY_BODY_KEY);
        if (typeof rawBody === 'string' && BODY_BY_ID[rawBody]) storedBodyId = rawBody;
        hasLegacySave = !!storage.getItem(LEGACY_LOOK_KEY) || !!storage.getItem(LEGACY_PROGRESS_KEY);
      }
    } catch { /* private mode */ }
    if (!hasOnboardRecord && hasLegacySave) {
      // Pre-Wave-3 player: keep their saved body, hairStyle, and look; leave state.name empty so
      // hello carries no random name and signed-in accounts keep their established server name.
      state.created = true;
      state._migratedExisting = true;
      if (!state.createdAt) state.createdAt = Date.now();
      const keptBody = (look && typeof look.body === 'string' && BODY_BY_ID[look.body])
        ? look.body
        : (preBody || storedBodyId);
      if (look && typeof look === 'object' && keptBody) {
        look.body = keptBody;
        if (!look.hairStyle) look.hairStyle = BODY_BY_ID[keptBody].hairStyle;
      }
      return state;
    }
    if (look && typeof look === 'object') {
      if (!look.body || !BODY_BY_ID[look.body]) {
        if (!opts.keepBody) {
          const b = pickRandomBody(rand);
          look.body = b.id;
          look.hairStyle = b.hairStyle;
          applyBodyDefaultLook(look, b, opts.lookOptions || null);
        }
      } else if (!look.hairStyle) {
        look.hairStyle = BODY_BY_ID[look.body].hairStyle;
      }
    }
    // Draw the initial default display name AFTER body selection so it fits the selected person,
    // and re-draw on pre-Play reloads if an auto-saved starter name belongs to the opposite pool.
    const bodyGender = resolveBodyGender(look);
    const wrongPool = bodyGender === 'f' ? STARTER_MEN_SET : bodyGender === 'm' ? STARTER_WOMEN_SET : null;
    const wrongLegacy = bodyGender === 'f' ? LEGACY_STARTER_MEN_SET : bodyGender === 'm' ? LEGACY_STARTER_WOMEN_SET : null;
    const lowName = state.name ? state.name.toLowerCase() : '';
    const wrongGenerated = !!(bodyGender && state.name && isStudentPoolName(state.name) && studentNameGender(state.name) !== bodyGender);
    if (!state.name || (wrongPool && wrongPool.has(lowName)) || (wrongLegacy && wrongLegacy.has(lowName)) || wrongGenerated) {
      state.name = pickStarterName(rand, state.name, bodyGender);
    }
    // Persist a `created: false` marker on a fresh non-direct visit so avatar.js / title.show writing
    // unr-real-body-v1 / unr-sim-look-v1 before Play cannot misclassify a reload as a pre-Wave-3 player.
    if (!hasOnboardRecord && !opts.keepBody) saveOnboardState(state, storage);
    return state;
  }

  if (look && typeof look === 'object') {
    if (!look.body || !BODY_BY_ID[look.body]) {
      if (!opts.keepBody) {
        const b = pickRandomBody(rand);
        look.body = b.id;
        look.hairStyle = b.hairStyle;
      }
    } else if (!look.hairStyle) {
      look.hairStyle = BODY_BY_ID[look.body].hairStyle;
    }
  }
  return state;
}

/** Clear signed-in account name/look from local browser storage on explicit sign-out (shared-computer safety). */
export function clearStoredProfile(state, fallbackName = '', storage = defaultStorage()) {
  const check = checkNameShape(fallbackName);
  state.name = check.ok ? check.name : '';
  state.created = false;
  state.quickStart = false;
  state.createdAt = 0;
  state.lookEditedPending = false;
  if (storage) {
    try {
      storage.removeItem(LEGACY_LOOK_KEY);
      storage.removeItem(LEGACY_BODY_KEY);
      // Always write an empty `created: false` marker with zero account data so a subsequent
      // `pagehide` flush of `unr.progress.v1` (or guest look save) cannot trigger legacy migration on reload.
      storage.setItem(ONBOARD_KEY, JSON.stringify({
        version: 1,
        created: false,
        name: '',
        quickStart: false,
        tutorial: state.tutorial === 'done' || state.tutorial === 'skipped' ? state.tutorial : 'pending',
        createdAt: 0,
        // this browser's visitor tutorial (PLAY_FIRST) is the browser's, not the account's: it survives a sign-out
        ...(isVisitorTutorialStatus(state.visitorTutorial) ? { visitorTutorial: state.visitorTutorial } : {}),
      }));
    } catch { /* private mode */ }
  }
  return state;
}

/** Mark the player's first character as created and persist to browser storage. */
export function markCreated(state, { name, quickStart = false } = {}, storage = defaultStorage()) {
  const check = checkNameShape(name || state.name);
  if (check.ok) state.name = check.name;
  state.created = true;
  state.quickStart = !!quickStart;
  if (!state.createdAt) state.createdAt = Date.now();
  // PLAY_FIRST: this browser's visitor already played (or skipped) the compact tutorial; the new character does not
  // get it again
  if (state.tutorial === 'pending' && isVisitorTutorialStatus(state.visitorTutorial)) state.tutorial = state.visitorTutorial;
  saveOnboardState(state, storage);
  return state;
}

/** Persist tutorial completion or skip so it never repeats on later visits. */
export function markTutorial(state, status, storage = defaultStorage()) {
  if (status !== 'done' && status !== 'skipped') return state;
  state.tutorial = status;
  saveOnboardState(state, storage);
  return state;
}

/** 'done' | 'skipped': the PLAY_FIRST visitor tutorial has run in this browser (docs/designs/play-first.md) */
export function isVisitorTutorialStatus(v) {
  return v === 'done' || v === 'skipped';
}

/**
 * Remember that this browser's visitor finished or skipped the compact tutorial (PLAY_FIRST), so it runs once per
 * browser. Kept in `unr.onboard.v1` beside the account fields, which it never touches: `created` stays false for a
 * visitor (a later sign-up still gets the character creator) and `tutorial` stays the account's own.
 */
export function markVisitorTutorial(state, status, storage = defaultStorage()) {
  if (!state || !isVisitorTutorialStatus(status)) return state;
  state.visitorTutorial = status;
  saveOnboardState(state, storage);
  return state;
}

/** Update stored display name without wiping creation state, tutorial state, or progress. */
export function updateStoredName(state, name, storage = defaultStorage()) {
  const check = checkNameShape(name);
  if (!check.ok) return false;
  state.name = check.name;
  saveOnboardState(state, storage);
  return true;
}

/**
 * Apply a saved signed-in account character from server `welcome.profile` / `{ t: 'profile' }`.
 * Restores name and look across browsers while never touching progress, quests, or tutorial history.
 */
export function applyAccountProfile(state, profile, look, lookOptions = {}, storage = defaultStorage()) {
  if (!profile || typeof profile !== 'object' || profile.cleared) return { nameChanged: false, lookChanged: false };
  let nameChanged = false;
  let lookChanged = false;
  if (typeof profile.name === 'string') {
    const check = checkNameShape(profile.name);
    if (check.ok && state.name !== check.name) {
      state.name = check.name;
      nameChanged = true;
    }
  }
  if (profile.saved && !state.created) {
    state.created = true;
    if (!state.createdAt) state.createdAt = Date.now();
  }
  const src = profile.look;
  if (look && src && typeof src === 'object') {
    const setField = (k, val) => {
      if (look[k] !== val) { look[k] = val; lookChanged = true; }
    };
    for (const k of Object.keys(lookOptions || {})) {
      if (k === 'hat') continue; // hats are retired
      const opts = lookOptions[k];
      if (Array.isArray(opts) && opts.includes(src[k])) setField(k, src[k]);
    }
    if (typeof src.body === 'string' && BODIES.includes(src.body)) {
      setField('body', src.body);
      const meta = BODY_BY_ID[src.body];
      if (meta && !src.hairStyle) setField('hairStyle', meta.hairStyle);
    }
    // Always migrate removed Adventurer/hat/broom-scarf fields cleanly to the normal student look
    setField('style', 'student');
    setField('cls', CLASSES[0].id);
    setField('colorway', 0);
    setField('hat', 'none');
    setField('saddle', -1);
    if (src.trim === 0 || src.trim === 1) setField('trim', src.trim);
    if (Number.isInteger(src.banner) && src.banner >= -1 && src.banner < BANNERS.length) setField('banner', src.banner);
    if (src.outfit === 'unr') {
      if (look.outfit !== 'unr') { look.outfit = 'unr'; lookChanged = true; }
    } else if ('outfit' in look) {
      delete look.outfit;
      lookChanged = true;
    }
  }
  saveOnboardState(state, storage);
  return { nameChanged, lookChanged };
}
