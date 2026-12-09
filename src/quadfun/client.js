// Quad Attractions network client (docs/designs/quad-attractions.md §4).
// Talks qf_* frames over net.sendExt, maintains server-authoritative state (claw tries/collection,
// active food buffs, Reno-day tip leaderboard, synced busker dancers), and provides idempotent
// playClaw / buyFood / tipBusker promises. Pure JS (no DOM, no three.js) so Node tests run directly.
import {
  BUSKER_BPM, BUSKER_TIP_DAILY_CAP, CLAW_COST, CLAW_DAILY_CAP, QF_MSG, QF_REQ_PREFIX,
  clawPrizeById, validTipAmount,
} from '../../shared/quadfun.js';

const REQ_TIMEOUT_MS = 12_000;

function makeReqId() {
  const bytes = new Uint8Array(10);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${QF_REQ_PREFIX}${hex}`;
}

export function createQuadFunClient({ net = null, now = () => Date.now(), toast = () => {} } = {}) {
  const cfg = { on: false, v: 1, profErrands: false };
  const state = {
    ok: false,
    day: '',
    profErrands: false,
    clawLeft: CLAW_DAILY_CAP,
    clawCap: CLAW_DAILY_CAP,
    clawCost: CLAW_COST,
    collection: [],
    buffs: [],
    tippedToday: 0,
    tipDailyCap: BUSKER_TIP_DAILY_CAP,
    board: [],
    dance: { bpm: BUSKER_BPM, epochMs: 0, dancers: [] },
  };
  let silver = null;
  let clockOffsetMs = 0;
  let disposed = false;
  let helloSent = false;
  let retryTimer = null;
  const listeners = new Map(); // event -> Set<fn>
  const pending = new Map();   // rawReq -> { resolve, timer, action }

  function emit(ev, payload) {
    const set = listeners.get(ev);
    if (!set) return;
    for (const fn of [...set]) {
      try { fn(payload); } catch (e) { console.error('[quadfun client]', ev, e); }
    }
  }

  function send(msg) {
    if (disposed || !net) return false;
    if (typeof net.sendExt === 'function') return !!net.sendExt(msg);
    if (typeof net.send === 'function') return !!net.send(msg);
    return false;
  }

  function sendHello() {
    if (disposed || !net) return;
    helloSent = true;
    send({ t: QF_MSG.hello });
  }

  const syncedNow = () => now() + clockOffsetMs;

  function normalizeBuffs(raw) {
    const t = syncedNow();
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const out = [];
    for (const b of raw) {
      if (!b || typeof b.id !== 'string' || !Number.isFinite(b.expiresAt) || b.expiresAt <= t) continue;
      if (seen.has(b.id)) continue;
      seen.add(b.id);
      out.push({ id: b.id, expiresAt: b.expiresAt });
    }
    return out;
  }

  function applyState(m) {
    if (!m || m.ok !== true) {
      state.ok = false;
      emit('state', state);
      return;
    }
    if (Number.isFinite(m.now)) clockOffsetMs = m.now - now();
    state.ok = true;
    if (typeof m.day === 'string') state.day = m.day;
    if (typeof m.profErrands === 'boolean') { state.profErrands = m.profErrands; cfg.profErrands = m.profErrands; }
    if (Number.isInteger(m.clawLeft)) state.clawLeft = m.clawLeft;
    if (Number.isInteger(m.clawCap)) state.clawCap = m.clawCap;
    if (Number.isInteger(m.clawCost)) state.clawCost = m.clawCost;
    if (Array.isArray(m.collection)) state.collection = [...m.collection];
    if (Array.isArray(m.buffs)) state.buffs = normalizeBuffs(m.buffs);
    if (Number.isInteger(m.tippedToday)) state.tippedToday = m.tippedToday;
    if (Number.isInteger(m.tipDailyCap)) state.tipDailyCap = m.tipDailyCap;
    if (Array.isArray(m.board)) state.board = m.board.slice();
    if (m.dance && typeof m.dance === 'object') {
      state.dance = {
        bpm: Number(m.dance.bpm) || BUSKER_BPM,
        epochMs: Number(m.dance.epochMs) || 0,
        dancers: Array.isArray(m.dance.dancers) ? m.dance.dancers.slice() : [],
      };
    }
    emit('state', state);
    emit('board', state.board);
    emit('dance', state.dance);
  }

  function settlePending(req, res) {
    const key = typeof req === 'string' && req.startsWith(QF_REQ_PREFIX) ? req.slice(QF_REQ_PREFIX.length) : req;
    const p = pending.get(key) || pending.get(req);
    if (!p) return;
    clearTimeout(p.timer);
    pending.delete(key);
    pending.delete(req);
    p.resolve(res);
  }

  function onFrame(m) {
    if (disposed || !m || typeof m !== 'object') return;
    if (m.t === 'econ_state' || m.t === 'year_state') {
      if (cfg.on && !state.ok) sendHello();
      return;
    }
    if (m.t === QF_MSG.cfg) {
      cfg.on = m.on === true;
      cfg.v = Number(m.v) || 1;
      cfg.profErrands = m.profErrands === true;
      emit('cfg', { ...cfg });
      if (cfg.on && !helloSent && !state.ok) sendHello();
      return;
    }
    if (m.t === QF_MSG.state) {
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      applyState(m);
      if (m.ok !== true && m.why === 'wait' && cfg.on && !disposed) {
        retryTimer = setTimeout(() => { retryTimer = null; if (!disposed && cfg.on && !state.ok) sendHello(); }, 350);
      }
      return;
    }
    if (m.t === QF_MSG.board) {
      if (typeof m.day === 'string') state.day = m.day;
      state.board = Array.isArray(m.board) ? m.board.slice() : [];
      emit('board', state.board);
      emit('state', state);
      return;
    }
    if (m.t === QF_MSG.dance) {
      state.dance = {
        bpm: Number(m.bpm) || BUSKER_BPM,
        epochMs: Number(m.epochMs) || 0,
        dancers: Array.isArray(m.dancers) ? m.dancers.slice() : [],
      };
      if (Number.isFinite(m.now)) clockOffsetMs = m.now - now();
      emit('dance', state.dance);
      return;
    }
    if (m.t === QF_MSG.result) {
      const prizeObj = typeof m.prize === 'string'
        ? (clawPrizeById(m.prize) || { id: m.prize, name: m.prize })
        : (m.prize && typeof m.prize === 'object' ? m.prize : null);
      const norm = prizeObj ? { ...m, prize: prizeObj, prizeId: prizeObj.id } : m;
      if (Number.isInteger(m.clawLeft)) state.clawLeft = m.clawLeft;
      if (Number.isInteger(m.tippedToday)) state.tippedToday = m.tippedToday;
      if (m.ok && prizeObj?.id && !state.collection.includes(prizeObj.id)) {
        state.collection = [...state.collection, prizeObj.id];
      }
      if (m.ok && m.buff && typeof m.buff.id === 'string' && Number.isFinite(m.buff.expiresAt)) {
        const next = state.buffs.filter((b) => b.id !== m.buff.id && b.expiresAt > syncedNow());
        next.push({ id: m.buff.id, expiresAt: m.buff.expiresAt });
        state.buffs = next;
      }
      settlePending(m.req, norm);
      emit('result', norm);
      emit('state', state);
    }
  }

  function sendAction(type, payload, actionName) {
    if (disposed) return Promise.resolve({ ok: false, code: 'disposed' });
    if (!cfg.on) return Promise.resolve({ ok: false, code: 'quadfun_off' });
    const fullReq = makeReqId();
    const rawReq = fullReq.slice(QF_REQ_PREFIX.length);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(rawReq);
        pending.delete(fullReq);
        resolve({ ok: false, code: 'timeout' });
      }, REQ_TIMEOUT_MS);
      pending.set(rawReq, { resolve, timer, action: actionName });
      pending.set(fullReq, { resolve, timer, action: actionName });
      const sent = send({ t: type, req: rawReq, ...payload });
      if (!sent) {
        clearTimeout(timer);
        pending.delete(rawReq);
        pending.delete(fullReq);
        resolve({ ok: false, code: 'offline' });
      }
    });
  }

  const offs = [];
  if (net?.on) {
    offs.push(net.on('message', onFrame));
    offs.push(net.on('state', (s) => { if (s === 'online') { helloSent = false; state.ok = false; sendHello(); } }));
    offs.push(net.on('auth', () => { helloSent = false; state.ok = false; sendHello(); }));
  }
  if (!net || net.state === 'online' || net.state === undefined) sendHello();

  return {
    cfg,
    state,
    get silver() { return silver; },
    get clockOffsetMs() { return clockOffsetMs; },
    syncedNow,
    activeBuffs(at = syncedNow()) {
      return state.buffs.filter((b) => b && b.expiresAt > at);
    },
    hasBuff(buffId, at = syncedNow()) {
      return state.buffs.some((b) => b && b.id === buffId && b.expiresAt > at);
    },
    refresh: sendHello,
    playClaw() {
      return sendAction(QF_MSG.claw, {}, 'claw');
    },
    buyFood(itemId) {
      if (typeof itemId !== 'string' || !itemId) return Promise.resolve({ ok: false, code: 'bad_args' });
      return sendAction(QF_MSG.food, { itemId }, 'food');
    },
    tipBusker(amount) {
      const n = Math.floor(Number(amount));
      if (!validTipAmount(n)) return Promise.resolve({ ok: false, code: 'bad_args' });
      return sendAction(QF_MSG.tip, { amount: n }, 'tip');
    },
    setDanceJoin(active) {
      if (!cfg.on) return false;
      return send({ t: QF_MSG.danceJoin, active: !!active });
    },
    on(ev, fn) {
      if (typeof fn !== 'function') return () => {};
      let set = listeners.get(ev);
      if (!set) { set = new Set(); listeners.set(ev, set); }
      set.add(fn);
      return () => set.delete(fn);
    },
    dispose() {
      disposed = true;
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      for (const off of offs) { try { off?.(); } catch { /* ignore */ } }
      offs.length = 0;
      for (const p of new Set(pending.values())) {
        clearTimeout(p.timer);
        p.resolve({ ok: false, code: 'disposed' });
      }
      pending.clear();
      listeners.clear();
    },
    _onFrame: onFrame, // tests
    _toast: toast,
  };
}
