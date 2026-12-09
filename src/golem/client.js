// Client wire state machine for the Giant Snow Golem world event (docs/designs/snow-golem.md §5.1).
// Pure JS (no DOM, no Three.js) so unit tests run directly in Node.
// Sends zero golem_* frames until the server pushes golem_cfg { on: true }.
import {
  GOLEM_MIN_DAMAGE, GOLEM_MSG, GOLEM_SPOT_FALLBACK, GOLEM_WAVE_RADIUS,
  GOLEM_WAVE_SLOW_FACTOR, GOLEM_WAVE_SLOW_MS, GOLEM_WAVE_PUSH_SPEED,
} from '../../shared/golem.js';

function num(v, fallback = 0) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function posOf(raw, fallback) {
  if (Array.isArray(raw) && raw.length >= 3 && raw.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    return { x: raw[0], y: raw[1], z: raw[2] };
  }
  if (raw && typeof raw === 'object' && Number.isFinite(raw.x) && Number.isFinite(raw.z)) {
    return { x: raw.x, y: num(raw.y, fallback.y), z: raw.z };
  }
  return { ...fallback };
}

export function createGolemClient(net, opts = {}) {
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  const cfg = {
    on: false,
    v: 1,
    spot: { x: GOLEM_SPOT_FALLBACK.x, y: GOLEM_SPOT_FALLBACK.y, z: GOLEM_SPOT_FALLBACK.z },
    schedule: [12, 18, 21],
  };
  let state = {
    phase: 'idle',
    eventId: null,
    landsAt: 0,
    endsAt: 0,
    hp: 0,
    maxHp: 0,
    players: 0,
    myDamage: 0,
    minDamage: GOLEM_MIN_DAMAGE,
    pos: { ...cfg.spot },
    wave: null,
    defeat: null,
  };
  let clockOffsetMs = 0; // serverNow - localNow
  let lastReward = null;
  let disposed = false;

  const listeners = {
    cfg: new Set(),
    state: new Set(),
    hitAck: new Set(),
    wave: new Set(),
    defeat: new Set(),
    reward: new Set(),
  };

  function emit(ev, payload) {
    const set = listeners[ev];
    if (!set || !set.size) return;
    for (const fn of [...set]) {
      try { fn(payload); } catch (e) { console.error('[golem] listener', ev, e); }
    }
  }

  function syncClock(serverNow) {
    if (typeof serverNow === 'number' && Number.isFinite(serverNow) && serverNow > 0) {
      clockOffsetMs = serverNow - now();
    }
  }

  function serverNow() {
    return now() + clockOffsetMs;
  }

  function sendHello() {
    if (disposed || !cfg.on) return false;
    return !!net?.sendExt?.({ t: GOLEM_MSG.hello });
  }

  function sendHit({ s, p, f }) {
    if (disposed || !cfg.on || state.phase !== 'active') return false;
    if (!Number.isInteger(s) || s < 1) return false;
    if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)) return false;
    const msg = {
      t: GOLEM_MSG.hit,
      s,
      p: [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100, Math.round(p[2] * 100) / 100],
    };
    if (typeof f === 'number' && Number.isFinite(f) && f >= 0) {
      msg.f = Math.round(f * 1000) / 1000;
    }
    return !!net?.sendExt?.(msg);
  }

  function resetToIdle() {
    const was = state.phase;
    state = {
      phase: 'idle',
      eventId: null,
      landsAt: 0,
      endsAt: 0,
      hp: 0,
      maxHp: 0,
      players: 0,
      myDamage: 0,
      minDamage: GOLEM_MIN_DAMAGE,
      pos: { ...cfg.spot },
      wave: null,
      defeat: null,
    };
    if (was !== 'idle') emit('state', state);
  }

  function onMessage(m) {
    if (disposed || !m || typeof m.t !== 'string') return;
    if (m.t === GOLEM_MSG.cfg) {
      cfg.on = m.on === true;
      cfg.v = Number.isInteger(m.v) ? m.v : 1;
      cfg.spot = posOf(m.spot, GOLEM_SPOT_FALLBACK);
      if (Array.isArray(m.schedule) && m.schedule.length) {
        cfg.schedule = m.schedule.filter((h) => Number.isInteger(h) && h >= 0 && h <= 23);
      }
      emit('cfg', { ...cfg, spot: { ...cfg.spot } });
      if (cfg.on) sendHello();
      else resetToIdle();
      return;
    }
    if (!cfg.on) return;

    if (m.t === GOLEM_MSG.state) {
      syncClock(m.now);
      const phase = typeof m.phase === 'string' ? m.phase : 'idle';
      const sameEvent = m.eventId && m.eventId === state.eventId;
      const next = {
        phase,
        eventId: typeof m.eventId === 'string' ? m.eventId : null,
        landsAt: num(m.landsAt, 0),
        endsAt: num(m.endsAt, 0),
        hp: Math.max(0, Math.round(num(m.hp, 0))),
        maxHp: Math.max(0, Math.round(num(m.maxHp, 0))),
        players: Math.max(0, Math.round(num(m.players, 0))),
        myDamage: Math.max(0, Math.round(num(m.myDamage, sameEvent ? state.myDamage : 0))),
        minDamage: Math.max(1, Math.round(num(m.minDamage, GOLEM_MIN_DAMAGE))),
        pos: posOf(m.pos, cfg.spot),
        wave: m.wave && typeof m.wave === 'object' ? { ...m.wave } : (phase === 'active' && sameEvent ? state.wave : null),
        defeat: phase === 'defeated' && sameEvent ? state.defeat : null,
      };
      state = next;
      emit('state', state);
      return;
    }

    if (m.t === GOLEM_MSG.hitAck) {
      if (m.ok === true && (!m.eventId || m.eventId === state.eventId)) {
        if (Number.isFinite(m.hp)) state.hp = Math.max(0, Math.round(m.hp));
        if (Number.isFinite(m.maxHp)) state.maxHp = Math.max(state.maxHp, Math.round(m.maxHp));
        if (Number.isFinite(m.myDamage)) state.myDamage = Math.max(state.myDamage, Math.round(m.myDamage));
        emit('state', state);
      }
      emit('hitAck', {
        eventId: m.eventId || state.eventId,
        s: Number.isInteger(m.s) ? m.s : 0,
        ok: m.ok === true,
        dmg: num(m.dmg, 0),
        crit: m.crit === true,
        hp: state.hp,
        maxHp: state.maxHp,
        myDamage: state.myDamage,
        code: typeof m.code === 'string' ? m.code : null,
      });
      return;
    }

    if (m.t === GOLEM_MSG.wave) {
      if (m.eventId && state.eventId && m.eventId !== state.eventId) return;
      syncClock(m.now ?? m.at);
      const w = {
        eventId: m.eventId || state.eventId,
        waveId: Number.isInteger(m.waveId) ? m.waveId : 0,
        phase: m.phase === 'impact' ? 'impact' : 'telegraph',
        at: num(m.at, serverNow()),
        impactAt: num(m.impactAt, serverNow() + 2200),
        radius: num(m.radius, GOLEM_WAVE_RADIUS),
        slowMs: num(m.slowMs, GOLEM_WAVE_SLOW_MS),
        slowFactor: num(m.slowFactor, GOLEM_WAVE_SLOW_FACTOR),
        pushSpeed: num(m.pushSpeed, GOLEM_WAVE_PUSH_SPEED),
      };
      state.wave = w;
      emit('wave', w);
      return;
    }

    if (m.t === GOLEM_MSG.defeat) {
      const d = {
        eventId: m.eventId || state.eventId,
        participants: Math.max(0, Math.round(num(m.participants, 0))),
        totalDamage: Math.max(0, Math.round(num(m.totalDamage, 0))),
        durationMs: Math.max(0, Math.round(num(m.durationMs, 0))),
        top3: Array.isArray(m.top3)
          ? m.top3.slice(0, 3).map((r, i) => ({
            rank: Number.isInteger(r?.rank) ? r.rank : i + 1,
            name: typeof r?.name === 'string' ? r.name : 'Student',
            damage: Math.max(0, Math.round(num(r?.damage, 0))),
          }))
          : [],
      };
      state = { ...state, phase: 'defeated', hp: 0, wave: null, defeat: d };
      emit('defeat', d);
      emit('state', state);
      return;
    }

    if (m.t === GOLEM_MSG.reward) {
      const r = {
        eventId: typeof m.eventId === 'string' ? m.eventId : state.eventId,
        damage: Math.max(0, Math.round(num(m.damage, 0))),
        xp: Math.max(0, Math.round(num(m.xp, 0))),
        silver: Math.max(0, Math.round(num(m.silver, 0))),
        chest: Math.max(0, Math.round(num(m.chest, 0))),
        cosmetic: typeof m.cosmetic === 'string' && m.cosmetic ? m.cosmetic : null,
        bound: m.bound === true,
        cappedWb: m.cappedWb === true || (Number.isFinite(Number(m.cappedWb)) && Number(m.cappedWb) > 0),
        pending: m.pending === true || (Number.isFinite(Number(m.pending)) && Number(m.pending) > 0),
      };
      lastReward = r;
      emit('reward', r);
    }
  }

  const offs = [];
  if (typeof net?.on === 'function') {
    offs.push(net.on('message', onMessage));
    offs.push(net.on('state', (s) => {
      if (s !== 'online') {
        cfg.on = false;
        resetToIdle();
        emit('cfg', { ...cfg, spot: { ...cfg.spot } });
      }
    }));
  }

  return {
    get cfg() { return cfg; },
    get state() { return state; },
    get lastReward() { return lastReward; },
    serverNow,
    sendHello,
    sendHit,
    on(ev, fn) {
      const set = listeners[ev];
      if (!set || typeof fn !== 'function') return () => {};
      set.add(fn);
      return () => set.delete(fn);
    },
    _handleMessage: onMessage,
    dispose() {
      disposed = true;
      for (const off of offs) { try { off?.(); } catch { /* ignore */ } }
      offs.length = 0;
      for (const set of Object.values(listeners)) set.clear();
    },
  };
}
