// Fakes shared by the ECON tests: a net, a YEAR client, and a ready ECON client. Not part of any build.
import { setupDom } from './testdom.mjs';
import { createEconClient } from './client.js';
import { MARKET_PLACE } from '../../shared/econ.js';

/** A player standing at the Market board (shared MARKET_PLACE), and one far from it. */
export const AT_BOARD = Object.freeze({ x: MARKET_PLACE.x, z: MARKET_PLACE.z });
export const AWAY = Object.freeze({ x: 0, z: 0 });

/**
 * A scene for the HUD tests: the Market board, the Knowledge Center (a study task's place, radius 30 m) `kc` metres
 * past a spot 20 m east of the board, and the player, at the board (`at`) or 40 m east of it. kc 0: the player at the
 * board is also at the task place, and so is the player away from the board; kc 400: neither is.
 */
export function boardScene(kc = 0, at = true) {
  const scene = {
    at,
    place: { name: 'Knowledge Center', x: AT_BOARD.x + 20 + kc, z: AT_BOARD.z },
    player: () => (scene.at ? AT_BOARD : { x: AT_BOARD.x + 40, z: AT_BOARD.z }),
  };
  return scene;
}

export function fakeNet() {
  const listeners = new Map();
  const sent = [];
  const net = {
    state: 'online',
    url: 'ws://127.0.0.1:9051/ws',
    players: new Map(),
    sent,
    auth: { account: null }, // as net.auth (src/net/link.js): account { pid, name } once signed in
    sendExt(o) { if (net.state !== 'online') return false; sent.push(JSON.parse(JSON.stringify(o))); return true; },
    on(ev, cb) { if (!listeners.has(ev)) listeners.set(ev, new Set()); listeners.get(ev).add(cb); return () => listeners.get(ev)?.delete(cb); },
    emit(ev, d) { for (const cb of [...(listeners.get(ev) || [])]) cb(d); },
    recv(m) { net.emit('message', m); },
    of(t) { return sent.filter((m) => m.t === t); },
    last() { return sent[sent.length - 1] || null; },
  };
  return net;
}

export function fakeYear(init = {}) {
  const listeners = new Map();
  let state = { online: true, serverAuthoritative: true, holderKind: 'guest', level: 1, department: null, coursesCompleted: [], credits: 0, ...init };
  const emit = (ev, d) => { for (const cb of [...(listeners.get(ev) || [])]) cb(d); };
  return {
    getState: () => ({ ...state, coursesCompleted: [...state.coursesCompleted] }),
    on(ev, cb) { if (!listeners.has(ev)) listeners.set(ev, new Set()); listeners.get(ev).add(cb); return () => listeners.get(ev)?.delete(cb); },
    set(patch, reason = null) { const prev = state; state = { ...state, ...patch }; emit('change', { state, prev, reason }); },
    error(m) { emit('error', m); },
  };
}

export const item = (id, kind, slot, extra = {}) => ({ id, kind, qty: 1, bound: false, place: 'bag', slot, wearSlot: null, ...extra });

export function econState(patch = {}) {
  return { t: 'econ_state', rev: 1, student: true, silver: 1240, pages: 1, items: [], passes: {}, enrol: [], tasks: [], caps: { bonusLeft: 3, counterLeft: 6, taskReadyAt: 0 }, rack: [], atJoe: false, ...patch };
}

/** DOM + net + YEAR + an ECON client that is on, hello sent, and ready to act. */
export function ready({ year: yearInit = {}, state = null, now = undefined } = {}) {
  const dom = setupDom();
  const hud = dom.el('div');
  hud.className = 'ui-hud';
  hud.setAttribute('id', 'ui');
  dom.doc.body.append(hud);
  const net = fakeNet();
  const year = fakeYear(yearInit);
  const client = createEconClient({ net, year, ...(now ? { now } : {}) });
  net.recv({ t: 'econ_cfg', on: true, book: false, market: false });
  if (state) net.recv(econState(state));
  const toasts = [];
  return { ...dom, hud, net, year, client, toasts, toast: (t) => toasts.push(t) };
}

/** Manual timers for createEconClient({ setTimer, clearTimer }): run(ms) moves the clock and fires what is due, in order. */
export function clock() {
  let t = 0, id = 0;
  const due = new Map();
  return {
    setTimer: (f, ms) => { const k = ++id; due.set(k, { f, at: t + (ms || 0) }); return k; },
    clearTimer: (k) => { due.delete(k); },
    pending: () => due.size,
    /** the clock's time (ms): createEconClient({ now }) reads the same clock as its timers */
    now: () => t,
    run(ms) {
      const end = t + ms;
      for (;;) {
        const next = [...due.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        due.delete(next[0]); t = next[1].at; next[1].f();
      }
      t = end;
    },
  };
}
