// Broom flight system entry point (src/fly).
// Lazy-loaded ONLY when VITE_BROOM=1 or ?broom=1; zero bytes fetched when off.
// Works in every skin (classic, realm, real) and for both Student and Adventurer looks.
import { BROOM_TYPE } from '../../shared/protocol.js';
import { FLY, createFlightState, startFlight, stepFlight, syncControllerFromFlight, faceCameraYaw } from './physics.js';
import { createBroomVisual } from './broom.js';
import { applyBroomRiderPose, clearBroomRiderPose } from './rider.js';
import { createFlightCamera } from './camera.js';
import { createFlightVFX } from './vfx.js';
import { createFlyUI } from './ui.js';
import { createBroomSync } from './sync.js';
import { ctrlDives } from '../engine/mouse.js';
import { PITCH_REST, PITCH_REST_CLASSIC } from '../player/turn.js';

const POST_DISMOUNT_MAX_FALL = 24; // strictly below protocol MAX_VSPEED (30 m/s) so mid-air dismounts never trigger server snap-back

export function createFlySystem(engine, api) {
  const ctx = engine.ctx;
  const player = engine.player;
  const flight = createFlightState();
  const flightCam = createFlightCamera(engine);
  const vfx = createFlightVFX(ctx);

  let localBroom = null;
  let wasFlying = false;
  let toggleQueued = false;
  let touchClimb = false;
  let touchDive = false;
  let postDismountFall = false;
  let uiCtrl = null;
  let disposed = false;

  // Remote flying players:
  //   remoteFlying: Set<id> from {t:'broom', id, on}
  //   remoteVisuals: Map<THREE.Object3D, { id, visual, lookRef, bank, pitch, t }>
  const remoteFlying = new Set();
  const remoteVisuals = new Map();
  const remoteFlyersScratch = [];

  const sync = createBroomSync({
    send: (on) => Boolean(engine.net?.setBroom?.(on)),
    isOnline: () => engine.net?.state === 'online',
    getSelfId: () => engine.net?.selfId ?? null,
    getLocalFlying: () => player.mode === 'broom',
    onForceDismount: (reason) => {
      if (player.mode === 'broom') {
        // 'disabled': the server refused the mount, nothing to undo there. 'unconfirmed': the server may have applied the
        // mount and only its replies were lost (congested socket), so tell it we are off: otherwise it keeps us mounted
        // and refuses pickups and throws after the socket drains (review of #116, finding 1).
        exitBroom({ skipNet: reason === 'disabled' });
        engine.ui?.showToast?.(
          reason === 'disabled'
            ? 'Broom flight is disabled on this server'
            : 'Could not confirm broom flight with server',
        );
      }
    },
  });

  function ensureLocalBroom() {
    if (!localBroom) {
      localBroom = createBroomVisual(engine.look || null);
      localBroom.group.visible = false;
      engine.avatar?.object?.add(localBroom.group);
    } else if (engine.avatar?.object && localBroom.group.parent !== engine.avatar.object) {
      engine.avatar.object.add(localBroom.group);
    }
    return localBroom;
  }

  function enterBroom() {
    if (disposed || player.mode === 'broom') return;
    if (sync.serverDisabledBroom && engine.net?.state === 'online') {
      engine.ui?.showToast?.('Broom flight is disabled on this server');
      return;
    }
    // Cancel any active autopilot, emote, or snowball charge
    engine.autopilot?.cancel?.();
    engine.emote = null;
    api.snow?.cancelCharge?.();
    postDismountFall = false;

    startFlight(flight, player, ctx, engine.collision);
    player.mode = 'broom';
    syncControllerFromFlight(player, flight);

    const b = ensureLocalBroom();
    b.setLook(engine.look || null);
    b.group.visible = true;

    engine.events.dispatchEvent(new CustomEvent('modechange', { detail: { mode: 'broom' } }));
    sync.onLocalChange(true);
  }

  function exitBroom(opts = null) {
    if (disposed || player.mode !== 'broom') return;
    touchClimb = false;
    touchDive = false;
    player.mode = 'walk';
    // Prevent using dismount as an upward launch; cap mid-air fall rate below server MAX_VSPEED (30 m/s)
    player.vy = Math.max(-POST_DISMOUNT_MAX_FALL, Math.min(0, flight.vy));
    player.vx = flight.vx * 0.4;
    player.vz = flight.vz * 0.4;
    player.speed = Math.hypot(player.vx, player.vz);
    player.grounded = flight.grounded;
    player.running = false;
    postDismountFall = !flight.grounded;

    if (localBroom) localBroom.group.visible = false;
    clearBroomRiderPose(engine.avatar?.object);
    if (!opts?.skipNet) sync.onLocalChange(false, { immediate: Boolean(opts?.immediate) });

    engine.events.dispatchEvent(new CustomEvent('modechange', { detail: { mode: 'walk' } }));
  }

  // ---- Hook Controller.setMode & Controller.update cleanly without modifying src/player/** ----
  const origSetMode = player.setMode;
  const baseSetMode = origSetMode.bind(player);
  const wrappedSetMode = (mode) => {
    if (disposed) return baseSetMode(mode);
    if (mode === 'broom') {
      enterBroom();
      return;
    }
    if (player.mode === 'broom') {
      if (mode === 'walk') exitBroom(); // anything but walk (the old 'bike' and 'horse') leaves a flying player flying
      return;
    }
    baseSetMode(mode);
  };
  player.setMode = wrappedSetMode;

  const origPlayerUpdate = player.update;
  const basePlayerUpdate = origPlayerUpdate.bind(player);
  const wrappedPlayerUpdate = (dt, input, camYaw) => {
    if (disposed) return basePlayerUpdate(dt, input, camYaw);
    if (toggleQueued) {
      toggleQueued = false;
      if (sync.tryUserToggle()) {
        player.setMode(player.mode === 'broom' ? 'walk' : 'broom');
      }
    }

    if (player.mode !== 'broom') {
      if (postDismountFall) {
        const prevY = player.y;
        basePlayerUpdate(dt, input, camYaw);
        if (player.grounded) {
          postDismountFall = false;
        } else {
          const safeDt = Math.min(0.05, Math.max(0.001, dt || 0.016));
          const minY = prevY - POST_DISMOUNT_MAX_FALL * safeDt;
          if (player.y < minY) player.y = minY;
          if (player.vy < -POST_DISMOUNT_MAX_FALL) player.vy = -POST_DISMOUNT_MAX_FALL;
        }
      } else {
        basePlayerUpdate(dt, input, camYaw);
      }
      return;
    }

    // the old B and R keys do nothing: drain them so a press does not wait for the next time the player walks
    input.consumeBike?.();
    input.consumeHorse?.();

    // Drain queued ground jump so dismounting later never fires a stale jump
    input.consumeJump?.();

    const mv = input.move ? input.move() : { x: 0, y: 0, analog: 0 };
    const keys = engine.input?.keys;
    const climb = Boolean(keys?.has('Space') || touchClimb);
    const dive = Boolean(ctrlDives(keys) || keys?.has('KeyX') || keys?.has('KeyZ') || touchDive);
    const dash = Boolean(input.running?.());

    stepFlight(flight, dt, {
      moveX: mv.x, moveY: mv.y, analog: mv.analog, climb, dive, dash,
      mouseAlt: !player.legacyTurn,
      camPitch: engine.follow?.pitch,
      pitchRest: engine.follow?.classic ? PITCH_REST_CLASSIC : PITCH_REST,
    }, camYaw, ctx, engine.collision);
    syncControllerFromFlight(player, flight);
    player.t += dt;
  };
  player.update = wrappedPlayerUpdate;

  // ---- Hook teleport (search/map "Go there"): dismount cleanly before landing ----
  const origTeleport = engine.teleport;
  const baseTeleport = origTeleport.bind(engine);
  const wrappedTeleport = (x, z, heading) => {
    if (disposed) return baseTeleport(x, z, heading);
    if (player.mode === 'broom') exitBroom();
    // the engine refuses a teleport inside its cooldown (it keeps _lastTp): then the player is still where they were,
    // maybe falling from a dismount, so the fall guard (no talking until grounded) stays (review of #116, round 2)
    const before = engine._lastTp;
    const r = baseTeleport(x, z, heading);
    if (engine._lastTp !== before) {
      postDismountFall = false;
      vfx.clear();
    }
    return r;
  };
  engine.teleport = wrappedTeleport;

  // ---- No talking to people while flying or falling after a mid-air dismount (E over an NPC from the air) ----
  const origTalk = engine.talk;
  const baseTalk = typeof origTalk === 'function' ? origTalk.bind(engine) : null;
  const wrappedTalk = () => (disposed ? (baseTalk ? baseTalk() : null) : (player.mode === 'broom' || postDismountFall || !baseTalk ? null : baseTalk()));
  engine.talk = wrappedTalk;

  // ---- Hook setLook so broom updates cleanly while preserving opts (e.g. { syncNet: false }) ----
  const origSetLook = engine.setLook;
  const baseSetLook = origSetLook.bind(engine);
  const wrappedSetLook = (look, opts) => {
    if (disposed) return baseSetLook(look, opts);
    baseSetLook(look, opts);
    localBroom?.setLook(look);
  };
  engine.setLook = wrappedSetLook;

  // ---- Hook server correction so flight velocity never fights a server snap ----
  const baseCorrection = engine.net?.onCorrection || null;
  const wrappedCorrection = (x, y, z) => {
    if (disposed) return baseCorrection?.(x, y, z);
    baseCorrection?.(x, y, z);
    if (player.mode === 'broom') {
      flight.x = x;
      flight.y = y;
      flight.z = z;
      flight.vx = 0;
      flight.vy = 0;
      flight.vz = 0;
      flight.speed = 0;
      flight.airSpeed = 0;
    }
  };
  if (engine.net) {
    engine.net.onCorrection = wrappedCorrection;
  }

  // ---- Network listeners for remote flying players, self acks & reconnect sync ----
  const offs = [];
  if (engine.net?.on) {
    offs.push(engine.net.on('message', (m) => {
      if (!m || m.t !== BROOM_TYPE) return;
      if (!Number.isInteger(m.id) || typeof m.on !== 'boolean') return;
      if (sync.onMessage(m)) return;
      if (m.on) remoteFlying.add(m.id);
      else remoteFlying.delete(m.id);
    }));

    offs.push(engine.net.on('leave', (p) => {
      if (p && Number.isInteger(p.id)) remoteFlying.delete(p.id);
    }));

    offs.push(engine.net.on('state', (st) => {
      sync.onNetState(st);
      if (st !== 'online' && st !== 'connecting') remoteFlying.clear();
    }));

    offs.push(engine.net.on('err', (e) => {
      sync.onErr(e);
    }));
  }

  // ---- Keyboard shortcut: free key T toggles broom flight ----
  const isTyping = () => {
    const a = document.activeElement;
    return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable);
  };
  const modalOpen = () => {
    const hudEl = document.querySelector('.ui-hud');
    return !!(hudEl && (hudEl.classList.contains('has-modal') || hudEl.classList.contains('has-dlg') || hudEl.classList.contains('chat-typing')));
  };
  const onKeyDown = (e) => {
    if (e.code !== 'KeyT' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!engine.playing || engine.follow?.fixed || isTyping() || modalOpen()) return;
    e.preventDefault();
    toggleQueued = true;
  };
  const onBlur = () => {
    touchClimb = false;
    touchDive = false;
  };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('blur', onBlur);

  // ---- Remote broom visuals synchronization ----
  function detachRemoteVisual(avatarObj) {
    const rec = remoteVisuals.get(avatarObj);
    if (!rec) return;
    if (rec.visual.group.parent) rec.visual.group.parent.remove(rec.visual.group);
    rec.visual.dispose();
    clearBroomRiderPose(avatarObj);
    remoteVisuals.delete(avatarObj);
  }

  let cachedRemGroup = null;
  const liveObjs = new Set();
  function updateRemoteBrooms(dt) {
    remoteFlyersScratch.length = 0;
    if (remoteFlying.size === 0 && remoteVisuals.size === 0) return;
    if (!cachedRemGroup || !cachedRemGroup.parent) {
      cachedRemGroup = engine.scene.getObjectByName('net-remotes') || null;
    }
    const remGroup = cachedRemGroup;
    if (engine.net?.remotesHidden || (remGroup && !remGroup.visible)) return;
    liveObjs.clear();

    if (remGroup && remoteFlying.size > 0) {
      const safeDt = Math.min(0.05, Math.max(0.001, dt || 0.016));
      const k = 1 - Math.exp(-8.5 * safeDt);
      for (let i = 0; i < remGroup.children.length; i++) {
        const ch = remGroup.children[i];
        const rid = ch.userData?.remoteId;
        if (rid === undefined || !remoteFlying.has(rid)) continue;
        const p = engine.net?.players?.get(rid);
        if (!p || !p.hasPos) continue;
        liveObjs.add(ch);

        let rec = remoteVisuals.get(ch);
        if (!rec || rec.id !== rid) {
          if (rec) detachRemoteVisual(ch);
          const visual = createBroomVisual(p.look || null);
          ch.add(visual.group);
          rec = { id: rid, visual, lookRef: p.look, bank: 0, pitch: 0, t: (rid % 79) * 0.41 };
          remoteVisuals.set(ch, rec);
        }
        if (p.look !== rec.lookRef) {
          rec.lookRef = p.look;
          rec.visual.setLook(p.look || null);
        }

        rec.t += safeDt;
        const speedNorm = Math.min(1.4, (p.speed || 0) / FLY.CRUISE_SPEED);
        const targetBank = p.grounded ? 0 : Math.max(-FLY.MAX_BANK, Math.min(FLY.MAX_BANK, (p.turnRate || 0) * (0.20 + 0.24 * Math.min(1, speedNorm))));
        const targetPitch = p.grounded ? 0 : Math.max(FLY.MAX_PITCH_DOWN, Math.min(FLY.MAX_PITCH_UP, Math.atan2(p.vy || 0, Math.max(p.speed || 0, 6)) * 0.65 - Math.min(1, (p.speed || 0) / FLY.DASH_SPEED) * 0.08));
        rec.bank += (targetBank - rec.bank) * k;
        rec.pitch += (targetPitch - rec.pitch) * k;

        const remoteDashing = !p.grounded && (p.speed || 0) > 13.0;
        rec.visual.update(safeDt, { speed: p.speed, vy: p.vy, bank: rec.bank, grounded: p.grounded, dashing: remoteDashing });
        applyBroomRiderPose(ch, { speed: p.speed, vy: p.vy, bank: rec.bank, pitch: rec.pitch, grounded: p.grounded, dashing: remoteDashing, t: rec.t });

        if (!p.grounded) {
          remoteFlyersScratch.push({ x: p.x, y: p.y, z: p.z, heading: p.heading, speed: p.speed, vy: p.vy });
        }
      }
    }

    // Clean up detached, dismounted, or pool-reused remote avatars immediately
    if (remoteVisuals.size > 0) {
      for (const [obj] of [...remoteVisuals]) {
        if (!liveObjs.has(obj) || !obj.parent) {
          detachRemoteVisual(obj);
        }
      }
    }
  }

  // ---- Per-frame update (runs right after engine.step, before renderer.render) ----
  function update(dt) {
    if (disposed) return;
    const isFlying = player.mode === 'broom';

    if (isFlying) {
      wasFlying = true;
      engine.emote = null;
      const b = ensureLocalBroom();
      b.group.visible = true;
      b.update(dt, { speed: flight.speed, vy: flight.vy, bank: flight.bank, grounded: flight.grounded, dashing: flight.dashing });
      applyBroomRiderPose(engine.avatar?.object, {
        speed: flight.speed,
        vy: flight.vy,
        bank: flight.bank,
        pitch: flight.pitch,
        grounded: flight.grounded,
        dashing: flight.dashing,
        t: flight.flightTime,
      });
      // Hide ground talk hints & mobile Talk button while airborne
      if (!flight.grounded) {
        if (engine.input) engine.input.talkAvailable = false;
        if (engine._hint) {
          engine._hint = null;
          engine.ui?.setTalkHint?.(null);
        }
      }
    } else if (wasFlying) {
      wasFlying = false;
      if (localBroom) localBroom.group.visible = false;
      clearBroomRiderPose(engine.avatar?.object);
    }

    if (engine.playing) {
      const wasCamActive = flightCam.active;
      // Right-drag turns the camera yaw in FollowCamera. While that drag is active (or this frame
      // still has the mouse delta), the broom faces the same yaw, on the ground and in the air.
      const dragLook = !!(engine.input?.cameraDrag || engine.input?.sawLook);
      // ?cam=old: a right-drag snaps the broom to the camera. Otherwise the body only turns while it is moving.
      if (isFlying && engine.follow && player.legacyTurn) {
        flight.heading = faceCameraYaw(flight.heading, engine.follow.yaw, dragLook);
        player.heading = flight.heading;
      }
      flightCam.update(dt, flight, isFlying, dragLook);
      if (isFlying || flightCam.active || wasCamActive) {
        engine.camera.updateMatrixWorld();
        engine.labels?.update?.(engine.camera);
      }
    }
    updateRemoteBrooms(dt);
    vfx.update(dt, flight, isFlying, remoteFlyersScratch);
    uiCtrl?.sync({
      flying: isFlying,
      agl: flight.agl,
      speed: flight.speed,
      grounded: flight.grounded,
      dashing: flight.dashing,
    });
  }

  function mountUI(hudRoot, toolsEl, modeChip, touchEl) {
    if (uiCtrl) return uiCtrl;
    uiCtrl = createFlyUI({ api, flyApi, hudRoot, toolsEl, modeChip, touchEl });
    uiCtrl.sync({
      flying: player.mode === 'broom',
      agl: flight.agl,
      speed: flight.speed,
      grounded: flight.grounded,
      dashing: flight.dashing,
    });
    return uiCtrl;
  }

  const flyApi = {
    get enabled() { return true; },
    get flying() { return player.mode === 'broom'; },
    toggle() {
      if (!engine.playing) return false;
      if (!sync.tryUserToggle()) return player.mode === 'broom';
      player.setMode(player.mode === 'broom' ? 'walk' : 'broom');
      return player.mode === 'broom';
    },
    mount() { player.setMode('broom'); return player.mode === 'broom'; },
    dismount() { if (player.mode === 'broom') player.setMode('walk'); return player.mode !== 'broom'; },
    setTouchClimb(on) { touchClimb = Boolean(on); },
    setTouchDive(on) { touchDive = Boolean(on); },
    mountUI,
    getState() {
      return {
        flying: player.mode === 'broom',
        x: +flight.x.toFixed(2),
        y: +flight.y.toFixed(2),
        z: +flight.z.toFixed(2),
        agl: +flight.agl.toFixed(2),
        ceilingY: +flight.ceilingY.toFixed(2),
        speed: +flight.speed.toFixed(2),
        mph: +(flight.speed * FLY.MPS_TO_MPH).toFixed(1),
        vy: +flight.vy.toFixed(2),
        bank: +flight.bank.toFixed(3),
        pitch: +flight.pitch.toFixed(3),
        grounded: flight.grounded,
        dashing: flight.dashing,
        remoteFlyers: [...remoteFlying],
        vfx: vfx.counts,
      };
    },
  };

  if (typeof window !== 'undefined') window.__fly = flyApi;

  return {
    api: flyApi,
    update,
    dispose() {
      if (disposed) return;
      if (player.mode === 'broom') exitBroom({ immediate: true });
      sync.dispose();
      disposed = true;
      postDismountFall = false;
      toggleQueued = false;
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', onBlur);
      for (const off of offs) { try { off?.(); } catch { /* ignore */ } }
      offs.length = 0;
      // Restore wrapped controller & engine methods only if nothing else wrapped after us
      if (player.setMode === wrappedSetMode) player.setMode = origSetMode;
      if (player.update === wrappedPlayerUpdate) player.update = origPlayerUpdate;
      if (engine.teleport === wrappedTeleport) engine.teleport = origTeleport;
      if (engine.talk === wrappedTalk) engine.talk = origTalk;
      if (engine.setLook === wrappedSetLook) engine.setLook = origSetLook;
      if (engine.net && engine.net.onCorrection === wrappedCorrection) engine.net.onCorrection = baseCorrection;
      if (localBroom) {
        if (localBroom.group.parent) localBroom.group.parent.remove(localBroom.group);
        localBroom.dispose();
        localBroom = null;
      }
      for (const [obj] of [...remoteVisuals]) detachRemoteVisual(obj);
      remoteFlying.clear();
      flightCam.reset();
      vfx.dispose();
      uiCtrl?.dispose?.();
    },
  };
}
