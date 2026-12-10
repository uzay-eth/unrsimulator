// installGolem: connects the wire client, 3D Giant Snow Golem, shockwave knockback/chill,
// snowball target hook, HUD bar/toast, and minimap marker. No CSS import here so node --test loads cleanly.
import {
  GOLEM_BODY_RADIUS, GOLEM_CLIENT_HIT_RADIUS, GOLEM_HEIGHT, GOLEM_HIT_MAX_DY, GOLEM_LABEL_HIDE_RADIUS,
  GOLEM_TARGET_DY, GOLEM_WAVE_HOP_VY, GOLEM_WAVE_PUSH_SPEED, GOLEM_WAVE_RADIUS, GOLEM_WAVE_SLIDE_S,
  GOLEM_WAVE_SLOW_FACTOR, GOLEM_WAVE_SLOW_MS, GOLEM_WAVE_TELEGRAPH_MS, formatGolemCountdown, resolveGolemSpot,
} from '../../shared/golem.js';
import { createGolemClient } from './client.js';
import { createGolemModel } from './model.js';
import { createGolemHud } from './hud.js';
import { Vector3 } from 'three';

// "CHILLED!" over the local player (docs/designs/phone-hud.md, 6): above the own name tag, never on it. The tag
// (src/net/overlay.js) is drawn with its bottom edge at the projected point AVATAR_HEIGHT + 0.3 m over the feet and is
// 19 px (phone, viewport under 600 px wide) or 22 px (desktop) tall on screen at every distance: a fixed world offset
// cannot clear a fixed-pixel tag at every zoom, so the pop's anchor is lifted by a screen distance turned into metres
// at the player's own depth, anew each frame while the pop is up (the wave throws the player). The pop is centred on its anchor, about 26 px
// tall, and then only rises: its lower edge starts CHILL_POP_CLEAR_PX above the tag's top.
export const OWN_TAG_HEAD_M = 1.75 + 0.3;
export const OWN_TAG_PX = { phone: 19, desktop: 22 };
export const CHILL_POP_HALF_PX = 14;
export const CHILL_POP_CLEAR_PX = 8;
/** World anchor [x, y, z] of the CHILLED pop for a player standing at `p` (walk mode). `project(x, y, z)` gives screen
 *  [sx, sy] (or null); `small` is the phone tag size. Without a usable projection it falls back to a lift of 1 m.
 *  Pure apart from `project`. */
export function chillPopAnchor(p, project, { small = false } = {}) {
  const headY = p.y + OWN_TAG_HEAD_M;
  const liftPx = (small ? OWN_TAG_PX.phone : OWN_TAG_PX.desktop) + CHILL_POP_CLEAR_PX + CHILL_POP_HALF_PX;
  let lift = 1;
  const a = typeof project === 'function' ? project(p.x, headY, p.z) : null;
  if (a) {
    // the height whose projection is liftPx above the tag's anchor. Perspective is not linear near the camera, so it
    // is searched: grow the step until the point is high enough on screen, then bisect.
    const goal = a[1] - liftPx;
    const up = (m) => { const q = project(p.x, headY + m, p.z); return q ? q[1] <= goal : null; };
    let lo = 0, hi = 0.25;
    while (hi < 6 && up(hi) === false) { lo = hi; hi = Math.min(6, hi * 2); }
    if (up(hi)) {
      for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; if (up(mid)) hi = mid; else lo = mid; }
      lift = hi;
    } else lift = hi; // never high enough within 6 m (a camera far overhead): as high as allowed
  }
  return [p.x, headY + lift, p.z];
}

export function installGolem(engine, api, ui, opts = {}) {
  if (!engine) return null;
  const doc = opts.doc || globalThis.document;
  const win = opts.win || globalThis.window;
  const net = engine.net;
  let disposed = false;

  const client = createGolemClient(net, opts.client || {});
  const worldSpot = resolveGolemSpot(engine.world, (x, z) => engine.ctx?.heightAt?.(x, z));
  let model;
  try {
    model = (opts.createModel || createGolemModel)(engine.ctx);
    model.setSpot(worldSpot.x, worldSpot.y, worldSpot.z, worldSpot.rotY);
  } catch (e) {
    console.error('[golem] model', e);
    model = { setSpot() {}, setPhase() {}, triggerHit() {}, triggerWave() {}, update() {}, stats: () => ({}), dispose() {} };
  }

  const hudRoot = doc?.querySelector?.('.ui-hud') || doc?.getElementById?.('ui') || doc?.body;
  const hud = (opts.createHud || createGolemHud)({ doc, hudRoot, isMobile: !!api?.isMobile });

  let hudClock = 0;
  let lastWaveImpactId = -1;

  function activeSpot() {
    const st = client.state;
    if (st.pos && Number.isFinite(st.pos.x) && Number.isFinite(st.pos.z)) {
      const gy = typeof engine.ctx?.heightAt === 'function' ? engine.ctx.heightAt(st.pos.x, st.pos.z) : st.pos.y;
      return { x: st.pos.x, y: Number.isFinite(gy) ? gy : st.pos.y, z: st.pos.z };
    }
    return worldSpot;
  }

  const _pv = new Vector3();
  function projectToScreen(x, y, z) {
    const cam = engine.camera;
    if (!cam || typeof cam.updateMatrixWorld !== 'function' || !win) return null;
    _pv.set(x, y, z).project(cam);
    if (!Number.isFinite(_pv.x) || !Number.isFinite(_pv.y) || _pv.z < -1 || _pv.z > 1) return null;
    return [(_pv.x * 0.5 + 0.5) * (win.innerWidth || 0), (-_pv.y * 0.5 + 0.5) * (win.innerHeight || 0)];
  }

  function applyShockwaveToLocalPlayer(w) {
    const p = engine.player;
    if (!p || p.mode !== 'walk') return false;
    const sp = activeSpot();
    const dx = p.x - sp.x;
    const dz = p.z - sp.z;
    const dist = Math.hypot(dx, dz);
    const rad = Number.isFinite(w.radius) ? w.radius : GOLEM_WAVE_RADIUS;
    if (dist > rad) return false;

    const dirX = dist > 0.05 ? dx / dist : Math.sin(worldSpot.rotY || 0);
    const dirZ = dist > 0.05 ? dz / dist : Math.cos(worldSpot.rotY || 0);
    const falloff = Math.max(0.75, 1.15 - (dist / rad) * 0.4);
    const speed = (w.pushSpeed || GOLEM_WAVE_PUSH_SPEED) * falloff;
    p.applyKnockback?.(dirX * speed, GOLEM_WAVE_HOP_VY, dirZ * speed, GOLEM_WAVE_SLIDE_S);
    const slowMs = w.slowMs || GOLEM_WAVE_SLOW_MS;
    const slowFactor = w.slowFactor || GOLEM_WAVE_SLOW_FACTOR;
    p.applySlow?.(slowFactor, slowMs / 1000);
    hud.setChill(slowMs);
    // the anchor is asked anew each frame: the wave throws the player (a hop and a slide), and a pop left where the
    // player stood was passed by the rising name tag in its first frames
    const small = (win?.innerWidth ?? 1280) < 600;
    api?.snow?.showEventPop?.('CHILLED!', () => chillPopAnchor(engine.player || p, projectToScreen, { small }), 'got');
    return true;
  }

  function pushOutOfBodyCollider() {
    if (client.state.phase !== 'active') return;
    const p = engine.player;
    if (!p || p.mode !== 'walk') return;
    const sp = activeSpot();
    const dx = p.x - sp.x;
    const dz = p.z - sp.z;
    const dist = Math.hypot(dx, dz);
    const minR = GOLEM_BODY_RADIUS + 0.34; // golem radius + player capsule radius
    if (dist < minR) {
      const nx = dist > 1e-4 ? dx / dist : 0;
      const nz = dist > 1e-4 ? dz / dist : 1;
      const tx = sp.x + nx * minR;
      const tz = sp.z + nz * minR;
      const col = engine.collision;
      if (col && typeof col.resolve === 'function') {
        const res = col.resolve(tx, tz, 0.34, p.y + 0.55, p.y + 1.75);
        p.x = res.x;
        p.z = res.z;
      } else {
        p.x = tx;
        p.z = tz;
      }
    }
  }

  function syncEventFocus(st = client.state) {
    if (!engine.ctx) return;
    if (!disposed && client.cfg.on && st && st.phase === 'active') {
      const sp = activeSpot();
      engine.ctx.eventFocus = {
        x: sp.x,
        y: sp.y,
        z: sp.z,
        radius: GOLEM_CLIENT_HIT_RADIUS + 0.45,
        height: GOLEM_HEIGHT + 0.2,
        labelHideRadius: GOLEM_LABEL_HIDE_RADIUS,
      };
    } else if (engine.ctx.eventFocus) {
      engine.ctx.eventFocus = null;
    }
  }

  // Register Golem as a snowball target in src/snow/system.js
  if (typeof api?.snow?.setExternalTarget === 'function') {
    api.snow.setExternalTarget(() => {
      if (disposed || !client.cfg.on || client.state.phase !== 'active') return null;
      const sp = activeSpot();
      return {
        id: 'snow-golem',
        key: 'event:snow-golem',
        name: 'Giant Snow Golem',
        x: sp.x,
        y: sp.y + GOLEM_TARGET_DY,
        z: sp.z,
        feetY: sp.y,
        hitRadius: GOLEM_CLIENT_HIT_RADIUS,
        hitHeight: GOLEM_HIT_MAX_DY - 0.3,
        onHit({ s, p, f, isSelf }) {
          model.triggerHit(p, false);
          if (isSelf) client.sendHit({ s, p, f });
        },
      };
    });
  }

  // Minimap & full-map marker (independent of questGuide)
  const golemMarker = {
    get() {
      const st = client.state;
      if (disposed || !client.cfg.on || (st.phase !== 'warning' && st.phase !== 'active')) return null;
      const sp = activeSpot();
      const left = st.phase === 'warning'
        ? Math.max(0, (st.landsAt || 0) - client.serverNow())
        : Math.max(0, (st.endsAt || 0) - client.serverNow());
      return {
        x: sp.x,
        z: sp.z,
        phase: st.phase,
        label: st.phase === 'warning' ? 'Snow Golem Soon' : 'Giant Snow Golem',
        sub: st.phase === 'warning'
          ? `In ${formatGolemCountdown(left)}`
          : `${st.hp}/${st.maxHp} HP`,
      };
    },
    sig() {
      const st = client.state;
      if (disposed || !client.cfg.on || (st.phase !== 'warning' && st.phase !== 'active')) return '';
      const sp = activeSpot();
      return `${st.phase}|${st.eventId || ''}|${Math.round(sp.x)}|${Math.round(sp.z)}`;
    },
  };
  if (api) api.golemMarker = golemMarker;

  // Wire client callbacks
  client.on('state', (st) => {
    const sp = activeSpot();
    const hpFrac = st.maxHp > 0 ? st.hp / st.maxHp : 1;
    model.setPhase(st.phase, { pos: sp, rotY: worldSpot.rotY, hpFrac });
    syncEventFocus(st);
    hud.render(st, { serverNowMs: client.serverNow(), snowOptIn: api?.snow?.optIn !== false });
  });

  client.on('hitAck', (ack) => {
    if (!ack.ok) return;
    const sp = activeSpot();
    const popY = sp.y + (ack.crit ? 6.2 : 4.4);
    model.triggerHit([sp.x, popY, sp.z], ack.crit);
    api?.snow?.showEventPop?.(ack.crit ? `CRIT -${ack.dmg}!` : `-${ack.dmg}`, [sp.x, popY, sp.z], ack.crit ? 'duel' : 'hit');
  });

  client.on('wave', (w) => {
    if (w.phase === 'telegraph') {
      const durS = Math.max(0.5, ((w.impactAt || (w.at + GOLEM_WAVE_TELEGRAPH_MS)) - client.serverNow()) / 1000);
      model.triggerWave('telegraph', w.radius, durS);
    } else if (w.phase === 'impact') {
      model.triggerWave('impact', w.radius, 0.7);
      if (w.waveId !== lastWaveImpactId) {
        lastWaveImpactId = w.waveId;
        applyShockwaveToLocalPlayer(w);
      }
    }
  });

  client.on('reward', (r) => {
    hud.showReward(r);
  });

  // Step hook in engine loop
  const baseStep = typeof engine.step === 'function' ? engine.step.bind(engine) : null;
  function stepGolem(dt) {
    if (disposed) return;
    pushOutOfBodyCollider();
    const atm = api?.getAtmosphere?.();
    const night = atm?.night ?? 0;
    const tint = atm?.sunColor || null;
    model.update(dt, tint, night);
    hudClock += dt;
    if (hudClock >= 0.2) {
      hudClock = 0;
      hud.render(client.state, { serverNowMs: client.serverNow(), snowOptIn: api?.snow?.optIn !== false });
    }
  }
  if (baseStep) {
    engine.step = (dt) => {
      baseStep(dt);
      stepGolem(dt);
    };
  }

  const golemApi = {
    client,
    model,
    hud,
    marker: golemMarker,
    get state() { return client.state; },
    get cfg() { return client.cfg; },
    step: stepGolem,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (engine.ctx?.eventFocus) engine.ctx.eventFocus = null;
      api?.snow?.setExternalTarget?.(null);
      if (api?.golemMarker === golemMarker) api.golemMarker = null;
      client.dispose();
      model.dispose();
      hud.dispose();
      if (win && win.__golem === golemApi) delete win.__golem;
    },
  };

  if (api) api.golem = golemApi;
  if (win) win.__golem = golemApi;
  return golemApi;
}
