// Companion pet wire client (docs/designs/pets.md sections 5.1-5.2).
// Pure JS, no DOM: node --test drives it with a fake net.
//
// The page starts closed. It sends no pet_* frame until the server says pet_cfg { on: true }. Against a server
// that never opens pets, nothing goes out. After that, pet_hello asks for pet_state and pet_near.
// One busy key per action. The same key is not sent again while its answer is still out. An unanswered action is
// sent once more with the same req (the server replays a req it already stored), then given up as `timeout`.
import {
  PET_DAILY_XP_CAP, PET_MSG, PET_PROTOCOL_V, PET_REQ_RE, PET_XP_TABLE,
  petByKind, petDisplayName, petLevelOfXp, validPetReq,
} from '../../shared/pets.js';

const REQ_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
export const REQ_LEN = 16;
export const RESEND_MS = 6000;
export const GIVE_UP_MS = 12000;

const EVENTS = ['cfg', 'state', 'result', 'levelup', 'near', 'nearFx', 'holder'];

function defaultRandomBytes(n) {
  const a = new Uint8Array(n);
  const cryptoObj = globalThis.crypto;
  if (cryptoObj?.getRandomValues) cryptoObj.getRandomValues(a);
  else for (let i = 0; i < n; i++) a[i] = Math.floor(Math.random() * 256);
  return a;
}

/** A fresh request id: 16 characters of [A-Za-z0-9_-], inside PET_REQ_RE. */
export function makeReq(randomBytes = defaultRandomBytes) {
  const b = randomBytes(REQ_LEN);
  let s = '';
  for (let i = 0; i < REQ_LEN; i++) s += REQ_CHARS[b[i] & 63];
  return s;
}

const PET_ERROR = Object.freeze({
  pets_off: 'Companion pets are not available right now.',
  closed: 'Companion pets are not available right now.',
  retired: 'Still loading your save. Try again in a moment.',
  wait: 'Still loading your companions. Try again in a moment.',
  rate: 'Too fast. Wait a moment, then try again.',
  not_for_sale: 'The Pet Stall does not sell that.',
  pet_already_owned: 'You already have this companion.',
  not_at_place: 'Walk on foot to the Pet Stall first.',
  not_enough_silver: 'Not enough Wolf Bucks.',
  bag_full: 'Your Bag is full. Make room, then try again.',
  bad_args: 'That request did not go through. Try again.',
  no_item: 'That pet is not in your Bag any more.',
  confirm_unseal: 'Unseal this pet before summoning it.',
  rename_cooldown: 'Wait a few seconds before renaming again.',
  not_owned: 'Bond this pet before naming it.',
  bad_name: 'That name cannot be used. Try another.',
  pet_active: 'Dismiss this pet before destroying it.',
  timeout: 'Still waiting for the campus server. Try again in a moment.',
  internal: 'Something went wrong. Try again in a moment.',
});

/** A sentence for a refused pet_result. Empty when the result succeeded or is missing. */
export function petErrorText(res) {
  if (!res || res.ok === true) return '';
  const code = typeof res === 'string' ? res : res.code;
  return PET_ERROR[code] || PET_ERROR.internal;
}

function num(v, fallback = 0) {
  return Number.isFinite(v) ? v : fallback;
}

/**
 * The name to show. `pet_state.active.name` is the raw custom name (`''` when unset) and `display` is the shown
 * name. `pet_levelup` and `pet_near` put the shown name in `name` and have no raw field.
 */
export function petShownName(rec) {
  if (!rec || typeof rec !== 'object') return 'Companion Pet';
  if (typeof rec.display === 'string' && rec.display.trim()) return rec.display.trim();
  return petDisplayName(rec.kind || rec.species, typeof rec.name === 'string' ? rec.name : '');
}

function cleanActive(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = typeof raw.kind === 'string' ? raw.kind : '';
  const spec = petByKind(kind) || null;
  const species = typeof raw.species === 'string' && raw.species ? raw.species : (spec?.species || '');
  if (!species && !kind) return null;
  const xp = num(raw.xp, 0);
  const derived = petLevelOfXp(xp);
  const name = typeof raw.name === 'string' ? raw.name : '';
  return {
    kind,
    species,
    name,
    display: petShownName({ kind, species, name, display: raw.display }),
    xp,
    level: Number.isInteger(raw.level) && raw.level >= 1 ? raw.level : derived.level,
    curLevelXp: Number.isFinite(raw.curLevelXp) ? raw.curLevelXp : derived.curLevelXp,
    nextLevelXp: Number.isFinite(raw.nextLevelXp) ? raw.nextLevelXp : derived.nextLevelXp,
    wbBonus: num(raw.wbBonus, 0),
    xpBonusPct: num(raw.xpBonusPct, 0),
  };
}

function cleanOwned(raw) {
  const owned = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return owned;
  for (const key of Object.keys(raw)) {
    if (!petByKind(key)) continue;
    const row = raw[key];
    if (!row || typeof row !== 'object') continue;
    const xp = num(row.xp, 0);
    owned[key] = {
      name: typeof row.name === 'string' ? row.name : '',
      xp,
      level: Number.isInteger(row.level) && row.level >= 1 ? row.level : petLevelOfXp(xp).level,
    };
  }
  return owned;
}

function cleanState(m) {
  if (!m || typeof m !== 'object') return null;
  return {
    ok: m.ok !== false,
    active: cleanActive(m.active),
    owned: cleanOwned(m.owned),
    dailyXp: Math.max(0, num(m.dailyXp, 0)),
    dailyCap: Number.isFinite(m.dailyCap) && m.dailyCap > 0 ? m.dailyCap : PET_DAILY_XP_CAP,
    atStall: m.atStall === true,
  };
}

/**
 * net: { state, sendExt(obj), on(ev, fn) }.
 * -> { cfg, state, near, hello, buy, summon, dismiss, rename, on, isBusy, dispose }.
 * Events: 'cfg', 'state', 'result', 'levelup', 'near', 'nearFx', 'holder'.
 */
export function createPetClient(net, {
  now = () => Date.now(),
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  randomBytes = defaultRandomBytes,
} = {}) {
  let cfg = { on: false, v: PET_PROTOCOL_V };
  let state = null;
  const near = new Map();
  const inflight = new Map(); // req -> { req, key, msg, act, timer, resent }
  const listeners = Object.fromEntries(EVENTS.map((ev) => [ev, new Set()]));
  const offs = [];
  let disposed = false;

  const online = () => !!net && net.state === 'online' && typeof net.sendExt === 'function';

  function emit(ev, payload) {
    const set = listeners[ev];
    if (!set) return;
    for (const fn of [...set]) {
      try { fn(payload); } catch (e) { console.error('[pets]', e); }
    }
  }

  function rawSend(obj) {
    if (!online()) return false;
    try { return !!net.sendExt(obj); } catch (e) { console.error('[pets]', e); return false; }
  }

  function dropInflight() {
    for (const entry of inflight.values()) {
      if (entry.timer != null) clearTimer(entry.timer);
    }
    inflight.clear();
  }

  function setCfg(next) {
    if (cfg.on === next.on && cfg.v === next.v) return false;
    cfg = { on: !!next.on, v: next.v };
    emit('cfg', cfg);
    return true;
  }

  function forgetHolder(reason) {
    const wasOn = cfg.on;
    dropInflight();
    state = null;
    near.clear();
    if (wasOn) {
      cfg = { on: false, v: cfg.v || PET_PROTOCOL_V };
      emit('cfg', cfg);
    }
    emit('state', state);
    emit('near', near);
    emit('holder', reason || 'holder');
  }

  function hello() {
    if (disposed || !cfg.on || !online()) return false;
    return rawSend({ t: PET_MSG.hello });
  }

  function isBusy(key) {
    for (const entry of inflight.values()) if (entry.key === key) return true;
    return false;
  }

  function onQuiet(req) {
    const entry = inflight.get(req);
    if (!entry || disposed) return;
    entry.timer = null;
    if (!entry.resent && cfg.on && online()) {
      entry.resent = true;
      rawSend(entry.msg);
      entry.timer = setTimer(() => onQuiet(req), GIVE_UP_MS - RESEND_MS);
      entry.timer?.unref?.();
      return;
    }
    inflight.delete(req);
    emit('result', { ok: false, code: 'timeout', req, act: entry.act, kind: entry.msg.kind, itemId: entry.msg.itemId });
    hello();
  }

  function arm(entry) {
    entry.timer = setTimer(() => onQuiet(entry.req), RESEND_MS);
    entry.timer?.unref?.();
  }

  function act(actName, type, fields, key) {
    if (disposed || !cfg.on || !online()) return null;
    if (isBusy(key)) return null;
    let req = makeReq(randomBytes);
    let guard = 0;
    while ((!validPetReq(req) || inflight.has(req)) && guard < 8) {
      req = makeReq(randomBytes);
      guard++;
    }
    if (!PET_REQ_RE.test(req)) return null;
    const msg = { t: type, req, ...fields };
    if (!rawSend(msg)) return null;
    const entry = { req, key, msg, act: actName, timer: null, resent: false, at: now() };
    inflight.set(req, entry);
    arm(entry);
    return req;
  }

  function onCfg(m) {
    const on = m.on === true;
    const v = Number.isInteger(m.v) ? m.v : PET_PROTOCOL_V;
    const was = cfg.on;
    setCfg({ on, v });
    if (on && !was) hello();
    if (!on && was) {
      dropInflight();
      state = null;
      near.clear();
      emit('state', state);
      emit('near', near);
      emit('holder', 'off');
    }
  }

  function onState(m) {
    if (!cfg.on) return;
    state = cleanState(m);
    emit('state', state);
  }

  function onResult(m) {
    if (!m || typeof m.req !== 'string') return;
    const entry = inflight.get(m.req);
    if (!entry) return;
    if (entry.timer != null) clearTimer(entry.timer);
    inflight.delete(m.req);
    const ok = m.ok === true;
    emit('result', {
      ok,
      req: m.req,
      act: typeof m.act === 'string' ? m.act : entry.act,
      code: ok ? null : (typeof m.code === 'string' && m.code ? m.code : 'internal'),
      kind: typeof m.kind === 'string' ? m.kind : entry.msg.kind,
      itemId: m.itemId != null ? m.itemId : entry.msg.itemId,
    });
  }

  function onLevelUp(m) {
    if (!m || typeof m !== 'object') return;
    const kind = typeof m.kind === 'string' ? m.kind : '';
    const species = typeof m.species === 'string' ? m.species : (petByKind(kind)?.species || '');
    const level = Number.isInteger(m.level) ? m.level : num(m.level, 0);
    // pet_levelup.name is the shown name. The raw custom name stays until the next pet_state.
    const shown = typeof m.name === 'string' ? m.name : '';
    if (state?.active && kind && state.active.kind === kind) {
      const floor = PET_XP_TABLE[level] ?? state.active.xp;
      const xp = Math.max(num(state.active.xp, 0), Number.isFinite(floor) ? floor : 0);
      const derived = petLevelOfXp(xp);
      const rawName = typeof state.active.name === 'string' ? state.active.name : '';
      const nextSpecies = species || state.active.species;
      state = {
        ...state,
        active: {
          ...state.active,
          kind,
          species: nextSpecies,
          name: rawName,
          display: petShownName({ kind, species: nextSpecies, name: rawName, display: state.active.display }),
          level: level || derived.level,
          xp,
          curLevelXp: derived.curLevelXp,
          nextLevelXp: derived.nextLevelXp,
          wbBonus: Number.isFinite(m.wbBonus) ? m.wbBonus : state.active.wbBonus,
          xpBonusPct: Number.isFinite(m.xpBonusPct) ? m.xpBonusPct : state.active.xpBonusPct,
        },
        owned: { ...state.owned },
      };
      if (state.owned[kind]) {
        state.owned[kind] = {
          ...state.owned[kind],
          xp: Math.max(num(state.owned[kind].xp, 0), xp),
          level: level || state.owned[kind].level,
        };
      }
      emit('state', state);
    }
    emit('levelup', {
      kind,
      species,
      name: shown,
      level,
      wbBonus: num(m.wbBonus, 0),
      xpBonusPct: num(m.xpBonusPct, 0),
    });
  }

  function onNear(m) {
    if (!cfg.on) return;
    const entries = Array.isArray(m?.entries) ? m.entries : [];
    for (const e of entries) {
      if (!e || e.id == null) continue;
      if (e.sp == null) near.delete(e.id);
      else {
        near.set(e.id, {
          id: e.id,
          species: e.sp,
          name: typeof e.name === 'string' ? e.name : '',
          level: Number.isFinite(e.lv) ? e.lv : 1,
        });
      }
      if (e.fx) emit('nearFx', e.id);
    }
    emit('near', near);
  }

  function onMessage(m) {
    if (disposed || !m || typeof m.t !== 'string') return;
    switch (m.t) {
      case PET_MSG.cfg: onCfg(m); break;
      case PET_MSG.state: onState(m); break;
      case PET_MSG.result: onResult(m); break;
      case PET_MSG.levelup: onLevelUp(m); break;
      case PET_MSG.near: onNear(m); break;
      default: break;
    }
  }

  if (net?.on) {
    offs.push(net.on('message', onMessage));
    offs.push(net.on('state', (s) => {
      if (s === 'online') return;
      forgetHolder('offline');
    }));
    offs.push(net.on('leave', (p) => {
      if (p?.id == null) return;
      if (!near.has(p.id)) return;
      near.delete(p.id);
      emit('near', near);
    }));
    offs.push(net.on('auth', (m) => {
      const st = m?.state;
      if (st !== 'signed_in' && st !== 'signed_out') return;
      dropInflight();
      state = null;
      near.clear();
      emit('state', state);
      emit('near', near);
      emit('holder', st);
      if (cfg.on) hello();
    }));
  }

  return {
    get cfg() { return cfg; },
    get state() { return state; },
    get near() { return near; },
    hello,
    buy(kind) {
      if (typeof kind !== 'string' || !kind) return null;
      return act('buy', PET_MSG.buy, { kind }, 'buy:' + kind);
    },
    summon(itemId, { unseal = false, mode = 'toggle' } = {}) {
      if (itemId == null || itemId === '') return null;
      const modeName = mode === 'summon' || mode === 'dismiss' || mode === 'toggle' ? mode : 'toggle';
      const fields = { itemId, mode: modeName };
      if (unseal) fields.unseal = true;
      return act('summon', PET_MSG.summon, fields, 'summon:' + itemId);
    },
    dismiss() {
      return act('dismiss', PET_MSG.dismiss, {}, 'dismiss');
    },
    rename(kind, name) {
      if (typeof kind !== 'string' || !kind) return null;
      if (typeof name !== 'string') return null;
      return act('rename', PET_MSG.rename, { kind, name }, 'rename:' + kind);
    },
    on(event, fn) {
      const set = listeners[event];
      if (!set || typeof fn !== 'function') return () => {};
      set.add(fn);
      return () => set.delete(fn);
    },
    isBusy,
    dispose() {
      if (disposed) return;
      disposed = true;
      dropInflight();
      for (const off of offs) {
        try { off?.(); } catch { /* already gone */ }
      }
      offs.length = 0;
      for (const set of Object.values(listeners)) set.clear();
      near.clear();
      state = null;
    },
  };
}
