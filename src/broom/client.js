// Broom Master client: broom_cfg / broom_state / broom_result (docs/designs/broom-master.md sections 5 and 8).
// Pure JS (no DOM, no THREE), so node --test drives it with a fake net.
//
// Rules this file keeps:
// - The client keeps no broom state of its own. `state` is the last broom_state of this socket, replaced whole by the
//   next one; it is null until one has come, and null again when the socket goes, when the link reports a sign-in or a
//   sign-out, and when the server says the Master is closed.
// - broom_hello goes out once per socket as soon as it is online (the server answers broom_cfg and then broom_state:
//   this code may have loaded after the cfg sent at join), and after that only while broom_cfg said on.
// - A state that names brooms (ok: true) is shown only while the link names a signed-in account: brooms belong to
//   accounts. So a frame still on its way to an account that signed out here is never shown to the guest.
// - One action at a time. An action is answered by its own broom_result (matched by req); an answer for a req that is
//   not waiting here is ignored. An unanswered action is sent once more with the same req on the same socket (the
//   server answers a req it already handled with the stored result, so nothing is charged or rolled twice), then
//   given up as `timeout` with a hello, whose state shows what is true. Nothing is ever resent on another socket or
//   after a sign-in or sign-out: those end the wait (`timeout`, `wait`) and the next state shows what happened.
// - Nothing here decides a price, a chance or an outcome. The numbers shown come from shared/broom.js, the result
//   from the server.
import {
  BROOM_MSG, BROOM_REQ_RE, STARTER_WOOD, WOOD_IDS, cleanSkin, isFails, isLevel, woodById,
} from '../../shared/broom.js';
import { KINDS } from '../../shared/hunt.js';

const REQ_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'; // 64: 6 bits a character
export const REQ_LEN = 16;
export const RESEND_MS = 6000;   // an action unanswered this long is sent once more (same req, same socket)
export const GIVE_UP_MS = 12000; // and this long after it was first sent it is given up as `timeout`
export const HELLO_GAP_MS = 400; // two hellos are never closer than this (the server allows 2 frames a second)
export const WAIT_RETRY_MS = [2000, 4000, 8000, 16000, 30000]; // while the server says `wait`: hello again, then every 30 s

const WHY = new Set(['guest', 'wait', 'closed']);
const KIND_IDS = KINDS.map((k) => k.id);

function defaultRandomBytes(n) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  return a;
}

/** A fresh request id: 16 characters of [A-Za-z0-9_-]. */
export function makeReq(randomBytes = defaultRandomBytes) {
  const b = randomBytes(REQ_LEN);
  let s = '';
  for (let i = 0; i < REQ_LEN; i++) s += REQ_CHARS[b[i] & 63];
  return s;
}

const WAIT = Object.freeze({ ok: false, why: 'wait' });

/**
 * A server broom_state as a clean object the UI can trust, in the frame's own shape (unknown fields dropped). A frame
 * that says ok but does not hold together (an unknown wood ridden, a wood ridden that is not owned) reads as `wait`:
 * nothing is shown rather than something guessed.
 */
export function normalizeState(m) {
  if (!m || typeof m !== 'object') return WAIT;
  if (m.ok !== true) return { ok: false, why: WHY.has(m.why) ? m.why : 'wait' };
  if (!woodById(m.eq)) return WAIT;
  const owned = {};
  const src = m.owned && typeof m.owned === 'object' && !Array.isArray(m.owned) ? m.owned : {};
  for (const id of WOOD_IDS) {
    const o = Object.prototype.hasOwnProperty.call(src, id) ? src[id] : null;
    if (o && typeof o === 'object' && isLevel(o.lv) && isFails(o.f)) owned[id] = { lv: o.lv, f: o.f };
  }
  if (m.eq !== STARTER_WOOD && !owned[m.eq]) return WAIT;
  const finds = {};
  const fs = m.finds && typeof m.finds === 'object' && !Array.isArray(m.finds) ? m.finds : {};
  for (const k of KIND_IDS) {
    const n = Object.prototype.hasOwnProperty.call(fs, k) ? fs[k] : 0;
    if (Number.isSafeInteger(n) && n > 0) finds[k] = n;
  }
  return { ok: true, eq: m.eq, owned, wb: Number.isSafeInteger(m.wb) && m.wb > 0 ? m.wb : 0, finds };
}

/** The level and misses in a row of a wood in a state ({ lv: 0, f: 0 } for the starter before its first press); null if not owned. */
export function broomIn(state, wood) {
  if (!state?.ok || !woodById(wood)) return null;
  const o = state.owned[wood];
  if (o) return { lv: o.lv, f: o.f };
  return wood === STARTER_WOOD ? { lv: 0, f: 0 } : null;
}

/**
 * net: the game's link ({ state, sendExt(obj), on(ev, fn), auth: { account } }). flying: () => boolean (the player is
 * on the broom now). Timers and the random bytes can be given for a test's own clock.
 * -> { state, cfg, busy, flying(), skin(), on(ev, fn), hello(), buy(wood), up(wood, kind), equip(wood), dispose() }.
 * Events: 'state' (after every change of `state`), 'cfg' (after every change of `cfg`).
 */
export function createBroomClient({
  net, flying = () => false, randomBytes = defaultRandomBytes, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout,
} = {}) {
  let cfg = { on: false };
  let state = null;
  let helloed = false;        // a hello went out on this socket
  let lastHelloAt = -Infinity;
  let helloTimer = null;      // a hello held back by HELLO_GAP_MS
  let waitTimer = null, waitStep = 0;
  let pending = null;         // { req, msg, resolve, timer, resent }
  let disposed = false;
  const listeners = { state: new Set(), cfg: new Set() };

  const online = () => !!net && net.state === 'online' && typeof net.sendExt === 'function';
  const signedIn = () => !!net?.auth?.account;
  const rawSend = (obj) => online() && !!net.sendExt(obj);

  function emit(ev) {
    for (const fn of [...listeners[ev]]) { try { fn(ev === 'state' ? state : cfg); } catch (e) { console.error('[broom]', e); } }
  }
  function setState(next) {
    const a = JSON.stringify(state), b = JSON.stringify(next);
    state = next;
    if (a !== b) emit('state');
  }
  function setCfg(on) {
    if (cfg.on === on) return;
    cfg = { on };
    emit('cfg');
  }

  // ---- hello -----------------------------------------------------------------------------------------------------
  function clearHelloTimer() { if (helloTimer != null) { clearTimer(helloTimer); helloTimer = null; } }
  function clearWait() { if (waitTimer != null) { clearTimer(waitTimer); waitTimer = null; } waitStep = 0; }
  function sendHello() {
    clearHelloTimer();
    if (disposed || !online()) return false;
    const gap = now() - lastHelloAt;
    if (gap < HELLO_GAP_MS) {
      helloTimer = setTimer(() => { helloTimer = null; sendHello(); }, HELLO_GAP_MS - gap);
      helloTimer?.unref?.();
      return true;
    }
    if (!rawSend({ t: BROOM_MSG.hello })) return false;
    helloed = true;
    lastHelloAt = now();
    return true;
  }
  /** Ask the server for the whole state again. Never while the server said the Master is closed or has not answered a first hello's cfg. */
  function hello() {
    if (disposed || !online()) return false;
    if (helloed && !cfg.on) return false;
    return sendHello();
  }
  function armWait() {
    if (waitTimer != null || disposed) return;
    const ms = WAIT_RETRY_MS[Math.min(waitStep, WAIT_RETRY_MS.length - 1)];
    waitStep++;
    waitTimer = setTimer(() => {
      waitTimer = null;
      if (disposed || !online() || !cfg.on || state?.why !== 'wait') return;
      sendHello();
      armWait();
    }, ms);
    waitTimer?.unref?.();
  }

  // ---- actions ---------------------------------------------------------------------------------------------------
  function settle(res) {
    const p = pending;
    if (!p) return;
    pending = null;
    if (p.timer != null) clearTimer(p.timer);
    try { p.resolve(res); } catch (e) { console.error('[broom]', e); }
  }
  const refuse = (code) => Promise.resolve({ ok: false, code });

  function onQuiet() {
    const p = pending;
    if (!p) return;
    p.timer = null;
    if (!p.resent && online()) {
      // the same frame once more: the server replays a req it already handled, so this never presses twice
      p.resent = true;
      rawSend(p.msg);
      p.timer = setTimer(onQuiet, GIVE_UP_MS - RESEND_MS);
      p.timer?.unref?.();
      return;
    }
    settle({ ok: false, code: 'timeout' });
    hello();
  }

  function act(msg) {
    if (disposed) return refuse('closed');
    if (!online() || !cfg.on) return refuse('closed');
    if (!state) return refuse('wait');
    if (!state.ok) return refuse(state.why);
    if (pending) return refuse('rate');
    const req = makeReq(randomBytes);
    if (!BROOM_REQ_RE.test(req)) return refuse('internal');
    const frame = { ...msg, req };
    if (!rawSend(frame)) return refuse('closed');
    return new Promise((resolve) => {
      const p = { req, msg: frame, resolve, timer: null, resent: false };
      p.timer = setTimer(onQuiet, RESEND_MS);
      p.timer?.unref?.();
      pending = p;
    });
  }

  function buy(wood) {
    if (!woodById(wood)) return refuse('bad_args');
    return act({ t: BROOM_MSG.buy, wood });
  }
  /** One press on `wood`, paid with find kind `kind`. The level and misses sent are the ones the state here shows. */
  function up(wood, kind) {
    if (!woodById(wood) || typeof kind !== 'string') return refuse('bad_args');
    if (state?.ok) {
      const b = broomIn(state, wood);
      if (!b) return refuse('not_owned');
      return act({ t: BROOM_MSG.up, wood, lv: b.lv, fails: b.f, kind });
    }
    return act({ t: BROOM_MSG.up, wood, lv: 0, fails: 0, kind }); // refused in act() with the state's own reason
  }
  function equip(wood) {
    if (!woodById(wood)) return refuse('bad_args');
    return act({ t: BROOM_MSG.equip, wood });
  }

  // ---- frames ----------------------------------------------------------------------------------------------------
  function onMessage(m) {
    if (disposed || !m || typeof m.t !== 'string' || !m.t.startsWith('broom_') || !online()) return;
    if (m.t === BROOM_MSG.cfg) {
      const on = m.on === true && m.v === 1;
      const was = cfg.on;
      setCfg(on);
      if (!on) {
        clearWait();
        settle({ ok: false, code: 'closed' });
        setState(null);
      } else if (!was) {
        hello(); // the Master opened (or this is the first cfg seen on this socket): the state for it
      }
      return;
    }
    if (!cfg.on) return; // nothing of a closed Master is shown
    if (m.t === BROOM_MSG.state) {
      let next = normalizeState(m);
      if (next.ok && !signedIn()) next = WAIT; // brooms are an account's: never shown while the link names none
      setState(next);
      if (next.why === 'wait') armWait(); else clearWait();
      return;
    }
    if (m.t === BROOM_MSG.result) {
      if (!pending || m.req !== pending.req) return; // a late answer for an action no longer waited for
      const { t: _t, req: _req, ...res } = m;
      settle(res.ok === true ? res : { ...res, ok: false, code: typeof res.code === 'string' ? res.code : 'internal' });
    }
  }

  /** The socket went, or another one is here: nothing of the last one stays. */
  function socketGone() {
    clearHelloTimer();
    clearWait();
    helloed = false;
    lastHelloAt = -Infinity;
    settle({ ok: false, code: 'timeout' });
    setCfg(false);
    setState(null);
  }

  const offs = [];
  if (net?.on) {
    offs.push(net.on('message', onMessage));
    offs.push(net.on('state', (s) => {
      if (disposed) return;
      if (s !== 'online') { socketGone(); return; }
      socketGone(); // a new socket starts from nothing, also when no 'offline' state was seen in between
      sendHello();
    }));
    offs.push(net.on('socket', (ev) => { if (!disposed && ev && ev.open === false) socketGone(); }));
    // every sign-in and sign-out the link reports: what was shown was the last identity's. The server sends the next
    // state itself once it has bound the socket again; the hello covers a server that had nothing to compare with.
    offs.push(net.on('auth', (m) => {
      if (disposed || (m?.state !== 'signed_in' && m?.state !== 'signed_out')) return;
      clearWait();
      settle({ ok: false, code: 'wait' });
      setState(null);
      hello();
    }));
  }
  if (online()) sendHello(); // loaded on a socket that is already open

  return {
    get state() { return state; },
    get cfg() { return cfg; },
    get busy() { return !!pending; },
    flying: () => { try { return !!flying(); } catch { return false; } },
    /** The broom the player rides, as { wood, level }; null while no state names one (the plain starter is drawn). */
    skin() {
      if (!state?.ok) return null;
      const b = broomIn(state, state.eq);
      return b ? cleanSkin({ wood: state.eq, level: b.lv }) : null;
    },
    on(ev, fn) {
      if (!listeners[ev] || typeof fn !== 'function') return () => {};
      listeners[ev].add(fn);
      return () => listeners[ev].delete(fn);
    },
    hello, buy, up, equip,
    dispose() {
      if (disposed) return;
      settle({ ok: false, code: 'closed' });
      disposed = true;
      clearHelloTimer();
      clearWait();
      for (const off of offs) { try { off?.(); } catch { /* ignore */ } }
      offs.length = 0;
      listeners.state.clear(); listeners.cfg.clear();
      cfg = { on: false };
      state = null;
    },
  };
}
