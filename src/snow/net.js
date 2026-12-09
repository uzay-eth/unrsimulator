// Client-side snowball network bridge.
// Receives snow_* frames via engine.net.on('message', ...) and sends snow_* frames
// over the presence WebSocket without modifying src/net/*.
import { SNOW_LIMITS } from '../../server/snow/protocol.js';

const socketsByUrl = new Map();
let hookInstalled = false;

export function installSnowSocketHook() {
  if (typeof globalThis.WebSocket !== 'function' || globalThis.WebSocket.__snowTracked) return;
  hookInstalled = true;
  const NativeWS = globalThis.WebSocket;
  class SnowTrackedWebSocket extends NativeWS {
    constructor(url, protocols) {
      if (protocols !== undefined) super(url, protocols);
      else super(url);
      const key = String(url);
      socketsByUrl.set(key, this);
      this.addEventListener('close', () => {
        if (socketsByUrl.get(key) === this) socketsByUrl.delete(key);
      });
    }
  }
  SnowTrackedWebSocket.__snowTracked = true;
  globalThis.WebSocket = SnowTrackedWebSocket;
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

export function createSnowNet(engine, handlers = {}, transport = null) {
  const net = engine?.net || null;
  const retryBackpressureMs = transport?.retryBackpressureMs ?? 50;
  const retryAckMs = transport?.retryAckMs ?? 250;
  let serverEnabled = false;
  let hitLateS = 0; // the server's snow_cfg said a hit claim may name its ball's flight time (0: it did not; an older server)
  let seq = 0;
  let optSeq = 0;
  let desiredOptIn = true;
  // Ordered outbound opt queue (max 2 entries: optional unconfirmed withdrawal followed by opt-in).
  // Every entry stays queued until explicitly acknowledged by the server so neither backpressure
  // nor a server-side rate drop can lose a withdrawal, and a later opt-in can never overtake it.
  let optQueue = [];
  let unconfirmedWithdrawal = false;
  let retryTimer = null;
  const offs = [];

  function clearRetry() {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  function scheduleRetry(delayMs) {
    clearRetry();
    retryTimer = setTimeout(() => {
      retryTimer = null;
      flushPending();
    }, delayMs);
    retryTimer.unref?.();
  }

  function rawSend(obj) {
    if (transport?.send) return !!transport.send(obj);
    const url = engine?._netUrl;
    if (!url || net?.state !== 'online') return false;
    const ws = socketsByUrl.get(url);
    if (!ws || ws.readyState !== 1) return false;
    if (ws.bufferedAmount > 65536) return false;
    try {
      ws.send(JSON.stringify(obj));
      return true;
    } catch {
      return false;
    }
  }

  function flushPending() {
    clearRetry();
    if (!serverEnabled || optQueue.length === 0) return false;
    const head = optQueue[0];
    const nowMs = Date.now();
    if (head.sent && nowMs - head.lastSentAt < retryAckMs) {
      scheduleRetry(Math.max(10, retryAckMs - (nowMs - head.lastSentAt)));
      return false;
    }
    if (rawSend({ t: 'snow_opt', on: head.on, seq: head.seq })) {
      head.sent = true;
      head.lastSentAt = nowMs;
      scheduleRetry(retryAckMs);
      return true;
    }
    head.sent = false;
    scheduleRetry(retryBackpressureMs);
    return false;
  }

  function handleMessage(m) {
    if (!m || typeof m.t !== 'string') return;
    if (m.t === 'snow_cfg') {
      serverEnabled = m.on === true;
      hitLateS = serverEnabled && Number.isFinite(m.lateS) && m.lateS > 0 ? m.lateS : 0;
      clearRetry();
      if (serverEnabled) {
        if (desiredOptIn === false) {
          unconfirmedWithdrawal = true;
          optSeq++;
          optQueue = [{ on: false, seq: optSeq, sent: false, lastSentAt: -Infinity }];
        } else if (unconfirmedWithdrawal) {
          const wSeq = ++optSeq;
          const onSeq = ++optSeq;
          optQueue = [
            { on: false, seq: wSeq, sent: false, lastSentAt: -Infinity },
            { on: true, seq: onSeq, sent: false, lastSentAt: -Infinity },
          ];
        } else {
          optSeq++;
          optQueue = [{ on: true, seq: optSeq, sent: false, lastSentAt: -Infinity }];
        }
        flushPending();
      } else {
        optQueue = [];
      }
      handlers.onConfig?.({
        on: serverEnabled,
        opt: m.opt === true,
        carry: Number.isInteger(m.carry) ? m.carry : 0,
        maxCarry: Number.isInteger(m.maxCarry) ? m.maxCarry : 5,
        piles: Array.isArray(m.piles) ? m.piles : [],
        inf: m.inf === true, // the server's owner perk: this account's carry never runs down
      });
      return;
    }
    if (m.t === 'snow_opt') {
      if (!Number.isInteger(m.id) || typeof m.on !== 'boolean') return;
      if (m.id !== net?.selfId) return;
      if (optQueue.length > 0) {
        const head = optQueue[0];
        if (head.on === false) {
          if (m.on !== false || m.seq !== head.seq) return;
          optQueue.shift();
          unconfirmedWithdrawal = false;
          if (optQueue.length > 0) {
            flushPending();
          } else {
            clearRetry();
            desiredOptIn = false;
            handlers.onSelfOpt?.(false);
          }
          return;
        }
        if (m.seq !== head.seq) return;
        optQueue.shift();
        clearRetry();
        if (optQueue.length > 0) {
          flushPending();
        } else {
          desiredOptIn = m.on;
          handlers.onSelfOpt?.(m.on);
        }
        return;
      }
      if (Number.isInteger(m.seq) && m.seq > 0 && m.seq < optSeq) return;
      desiredOptIn = m.on;
      handlers.onSelfOpt?.(m.on);
      return;
    }
    if (optQueue.length > 0) flushPending();
    if (m.t === 'snow_carry') {
      if (!Number.isInteger(m.n) || m.n < 0 || m.n > 10) return;
      const meta = {
        gather: typeof m.gather === 'boolean' ? m.gather : null,
        pid: typeof m.pid === 'string' ? m.pid : null,
        stock: Number.isInteger(m.stock) && m.stock >= 0 ? m.stock : null,
        duel: typeof m.duel === 'boolean' ? m.duel : null, // the answer to a solo duel's start
        inf: typeof m.inf === 'boolean' ? m.inf : null, // the owner perk now on (true) or taken back (false)
      };
      handlers.onCarrySync?.(m.n, meta);
      return;
    }
    if (m.t === 'snow_duel') {
      // the server's duel frames: start, score, carry (n: what the opponent holds), end (server/snow, "Duels")
      if (!Number.isInteger(m.opp) || typeof m.ev !== 'string') return;
      if (m.ev === 'carry' && !(Number.isInteger(m.n) && m.n >= 0)) return; // a count that is no count says nothing
      const int = (v, d = 0) => (Number.isFinite(v) ? Math.max(0, Math.round(v)) : d);
      handlers.onDuel?.({
        ev: m.ev, opp: m.opp, me: int(m.me), them: int(m.them),
        firstTo: int(m.firstTo, 3), ms: int(m.ms, 60000), go: int(m.go), n: int(m.n, 3), left: Number.isFinite(m.left) ? Math.max(0, m.left) : null,
        result: typeof m.result === 'string' ? m.result : null, reason: typeof m.reason === 'string' ? m.reason : null,
        inv: typeof m.inv === 'string' && m.inv.length <= 32 ? m.inv : null, // start: the invite it comes from
        id: Number.isInteger(m.id) && m.id > 0 ? m.id : null, // start: this duel's number on the server
      });
      return;
    }
    if (m.t === 'snow_pile') {
      if (typeof m.pid !== 'string' || !Number.isInteger(m.stock) || m.stock < 0) return;
      handlers.onPileSync?.({ pid: m.pid, stock: m.stock });
      return;
    }
    if (m.t === 'snow_gather') {
      if (!Number.isInteger(m.id) || typeof m.op !== 'string' || typeof m.pid !== 'string') return;
      handlers.onRemoteGather?.({ id: m.id, op: m.op, pid: m.pid });
      return;
    }
    if (m.t === 'snow_throw') {
      if (!Number.isInteger(m.id) || !Array.isArray(m.o) || !Array.isArray(m.v)) return;
      if (m.o.length !== 3 || m.v.length !== 3) return;
      if (!m.o.every(Number.isFinite) || !m.v.every(Number.isFinite)) return;
      handlers.onRemoteThrow?.({ id: m.id, s: m.s | 0, o: m.o, v: m.v });
      return;
    }
    if (m.t === 'snow_hit') {
      if (!Number.isInteger(m.from) || !Number.isInteger(m.tid) || !Array.isArray(m.p) || m.p.length !== 3) return;
      if (!m.p.every(Number.isFinite)) return;
      handlers.onServerHit?.({ from: m.from, tid: m.tid, s: m.s | 0, p: m.p });
    }
  }

  if (transport?.onMessage) {
    offs.push(transport.onMessage(handleMessage));
  } else if (net?.on) {
    offs.push(net.on('message', handleMessage));
  }
  if (net?.on) {
    offs.push(net.on('state', (st) => {
      if (st !== 'online') {
        const was = serverEnabled;
        serverEnabled = false;
        hitLateS = 0;
        if (was) { try { handlers.onOffline?.(); } catch (e) { console.error('[snow] offline', e); } }
        clearRetry();
        for (const item of optQueue) {
          item.sent = false;
          item.lastSentAt = -Infinity;
        }
      }
    }));
  }

  function sendOpt(on) {
    const next = !!on;
    desiredOptIn = next;
    optSeq++;
    if (next === false) {
      unconfirmedWithdrawal = true;
      optQueue = [{ on: false, seq: optSeq, sent: false, lastSentAt: -Infinity }];
      return flushPending();
    }
    if (optQueue.length > 0 && optQueue[0].on === false) {
      optQueue = [optQueue[0], { on: true, seq: optSeq, sent: false, lastSentAt: -Infinity }];
      flushPending();
      return false;
    }
    optQueue = [{ on: true, seq: optSeq, sent: false, lastSentAt: -Infinity }];
    return flushPending();
  }

  function canEmitAction() {
    return serverEnabled && desiredOptIn && !unconfirmedWithdrawal && !(optQueue[0]?.on === false);
  }

  function sendGather(op, pid) {
    if (!canEmitAction() || typeof pid !== 'string' || !pid) return false;
    if (op !== 'start' && op !== 'done' && op !== 'cancel') return false;
    return rawSend({ t: 'snow_gather', op, pid });
  }

  function sendDuel(opponentNetId, op = 'start', duelId = null) {
    if (!canEmitAction() || !Number.isInteger(opponentNetId) || opponentNetId < 1) return false;
    // an end names the duel it means when the server numbered it, so a late one cannot end a later duel
    if (op === 'end') return rawSend(Number.isInteger(duelId) ? { t: 'snow_duel', opp: opponentNetId, op: 'end', id: duelId } : { t: 'snow_duel', opp: opponentNetId, op: 'end' });
    return rawSend({ t: 'snow_duel', opp: opponentNetId });
  }

  // a duel with a campus character (a person only this client has): ask the server for the start snowballs
  function sendSoloDuel(op = 'start') {
    if (!canEmitAction()) return false;
    return rawSend(op === 'end' ? { t: 'snow_duel', op: 'end' } : { t: 'snow_duel', op: 'solo' });
  }

  function sendThrow(origin, velocity) {
    seq++;
    if (!canEmitAction()) return seq;
    rawSend({
      t: 'snow_throw',
      s: seq,
      o: [round1(origin[0]), round1(origin[1]), round1(origin[2])],
      v: [round1(velocity[0]), round1(velocity[1]), round1(velocity[2])],
    });
    return seq;
  }

  // flightS: how long the ball had flown when it met the target. Sent (as `f`) only to a server that said it reads
  // it: a client that draws few frames notices a hit late, and the server then checks the claim for the moment it
  // names (issue #155). An older server refuses a frame with a key it does not know, so it gets none.
  function sendHit(targetId, throwSeq, pos, flightS) {
    if (!canEmitAction() || !Number.isInteger(targetId) || !Number.isInteger(throwSeq)) return false;
    const frame = {
      t: 'snow_hit',
      tid: targetId,
      s: throwSeq,
      p: [round1(pos[0]), round1(pos[1]), round1(pos[2])],
    };
    if (hitLateS > 0 && Number.isFinite(flightS) && flightS >= 0) frame.f = Math.round(Math.min(flightS, SNOW_LIMITS.maxFlightS) * 100) / 100; // (the server refuses a longer one)
    return rawSend(frame);
  }

  return {
    get serverEnabled() { return serverEnabled; },
    get online() { return net?.state === 'online' && serverEnabled; },
    get hasPendingOpt() { return optQueue.length > 0; },
    isRemoteOptedOut() { return false; },
    sendOpt,
    flushPending,
    sendGather,
    sendDuel,
    sendSoloDuel,
    sendThrow,
    sendHit,
    dispose() {
      clearRetry();
      optQueue = [];
      unconfirmedWithdrawal = false;
      for (const off of offs) { try { off?.(); } catch { /* ignore */ } }
      offs.length = 0;
    },
  };
}
