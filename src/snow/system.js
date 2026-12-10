// Client snowball gather, pack, aim, throw & duel system (Lane S).
// Lazy-loaded ONLY when VITE_SNOWBALL=1 (or ?snow=1); zero bytes fetched when off.
// Touches ZERO player controller numbers, adds ZERO world colliders, creates ZERO audio, stores ZERO data.
// Click or tap on the 3D scene NEVER throws in any look.
import {
  SNOW_CLIENT_CONSTS,
  SNOW_PILES,
  createSessionTally,
  createCarryTracker,
  createPileStore,
  createDuelSession,
  evaluateSnowSeason,
  readFirstYearState,
  normalizeOpponentKey,
  parsePlayerNetId,
  chargeToSpeed,
  computeFreeThrowVelocity,
  solveThrowToPoint,
  findSoftAimTarget,
  sampleArcPoints,
  emptyHandsHint,
} from './state.js';
import { computeThrowOrigin, SNOW_LIMITS } from '../../server/snow/protocol.js';
import { installSnowSocketHook, createSnowNet } from './net.js';
import { createQuadArena } from './quad.js';
import { createSnowPilesVisual } from './piles.js';
import { createSnowPoseController } from './pose.js';
import { createSnowVFX } from './vfx.js';
import { createSimulatedSnowPlayers } from './simPlayers.js';
import { createSnowUI } from './ui.js';
import { allStudentNames, studentName, studentNameGender } from '../../shared/student-names.js';
import {
  isThrow2Enabled,
  THROW2_CONSTS,
  holdTimeToFastball,
  solveThrow2Velocity,
  pickCursorTarget,
  raymarchAimPoint,
  traceThrow2Arc,
  shouldCaptureDesktopLeftThrow,
} from './throw2.js';
import { createThrow2UI } from './throw2-ui.js';

export { installSnowSocketHook };

const HUMAN_CROWD_LAYERS = ['npc:walkersA', 'npc:walkersB', 'npc:walkersC', 'npc:sitters'];
const MAX_PROJECTILES = 96;
const SNOW_LIMITS_SOLO_COOLDOWN_MS = SNOW_LIMITS.soloDuelCooldownMs + 500;
// the longest duel with a campus character while connected: what the server's lease covers after the start count,
// with ten seconds to spare (60 s today, the length the game's own invite uses)
const SOLO_SERVER_MAX_SECONDS = Math.floor((SNOW_LIMITS.soloDuelMs - SNOW_LIMITS.duelCountdownMs) / 1000) - 12;
const NPC_DUEL_SCATTER_M = 0.7;
const MIN_CLAIM_MS = SNOW_LIMITS.minFlightS * 1000 + 25; // the server's 40 ms minimum flight, with a margin
// The flight time a hit claim names is never under that: a ball that met someone in the update that released it has
// flown 25 ms by its own count, the claim is due 65 ms after the throw, and the server takes no named moment before
// its 40 ms. (Matters when the claim leaves late, after a long frame: then the named moment is what is checked.)
const claimFlightS = (age) => Math.max(age, MIN_CLAIM_MS / 1000);

function wrapPi(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** A campus character snowballs aim at and hit; `userData.noSnow` (src/campusguide: Sage) is passed through. */
export function isSnowTalkable(o) {
  return !!o && o.visible && typeof o.name === 'string' && o.name.startsWith('npc:talkable:') && o.userData?.noSnow !== true;
}

export function createSnowSystem(engine, api) {
  const ctx = engine.ctx;
  const THREE = ctx.THREE;
  const tally = createSessionTally();
  const carry = createCarryTracker(SNOW_CLIENT_CONSTS.maxCarry);
  // The server's owner perk (snow_cfg / snow_carry `inf`): the carry never runs down. Only the server sets it; it is
  // never stored and has no setter, and it ends with the connection.
  let infiniteSnow = false;
  const pileStore = createPileStore(SNOW_PILES, SNOW_CLIENT_CONSTS.pileRegrowS);
  const poseCtrl = createSnowPoseController(ctx);
  const vfx = createSnowVFX(ctx);
  const quad = createQuadArena(ctx);
  const pilesVis = createSnowPilesVisual(ctx, pileStore);

  let optIn = true;
  let seasonActive = true;
  let seasonReason = 'calendar_winter';
  let driftDensity = 'full';
  let seasonCheckClock = 0;
  let disposed = false;
  let lastThrowMs = -1e9;
  let lastSelfThrowMs = -1e9; // when the local player last threw: what joins them in (see canTargetPlayer)
  let mmoRegistered = false;
  let unregisterMmoMenu = null;

  // Gathering state (hold Ctrl or X, or touch the Scoop button, at a snow pile; ~1.5 s per snowball)
  let gatherHeld = false;
  // the keys now holding the scoop (X, either Ctrl): it ends when the last of them is let go, not the first. Emptied
  // whenever the hold ends, however it ends, so no key of an old hold keeps a later scoop going.
  const scoopKeys = new Set();
  let gathering = false;
  let gatherPileId = null;
  let gatherElapsed = 0;
  let gatherStartMs = 0;  // when this scoop began on the clock (a hitch before the key press is not part of it)
  let gatherCycle = 0;    // which scoop a pose clip's onDone belongs to
  let lastUpdateMs = 0;
  let nearPile = null; // { id, label, stock, maxStock, dist } | null
  let pendingOnlineGather = null; // { pileId, prevCarry, at } | null (commit online gather strictly on server confirmation)

  // Aiming & overarm throw state (hold F or touch THROW to aim, release to throw; Throw2 adds direct-point cursor aiming)
  const throw2 = isThrow2Enabled(engine.params);
  let aiming = false;
  let aimTime = 0;
  let aimHeading = 0;
  let aimLocked = null;
  let throwing = false;
  let pendingThrow = null; // { charge, aimDir, aimHeading, lock, targetPos, throw2Point? }
  let desktopArmed = false;
  let mouseAimPtrId = null;
  let cursorX = null;
  let cursorY = null;
  let lastThrow2Plan = null;
  let throw2UI = null;

  // Active snowball duel (SNOW-API.md)
  let duelCtrl = null; // { handle, recordHit, setScore, end, update, opponentKey, opponentNetId, server, npcThrowTimer, npcCarry }
  let lastSoloDuelMs = -1e9; // the server grants a campus-character duel's start snowballs at most every 20 s

  // Active flying snowballs (local, remote, simulated)
  const projectiles = [];
  // Optional world-event target provider (e.g. Giant Snow Golem): () => { id, key, x, y, z, feetY, hitRadius, hitHeight, name, onHit } | null
  let externalTargetFn = null;
  // hit claims held back until the ball has flown the server's minimum flight time: [{ at (ms), id, seq, p }]
  const pendingHits = [];
  let pendingHitTimer = null;
  // Where each player in sight stood at the previous update (id -> {x,y,z}). On a device that draws a frame every
  // 0.1 s or slower a ball flies a long way in one update: each part of that way is tested against where the target
  // was at that part's time, not where it is at the end (see checkProjectileCollision and issue #155).
  const seenBefore = new Map();
  const SLOW_FRAME_S = 0.1;
  // A duel this side ended must be ended on the server too. When the socket cannot take the message (its buffer is
  // full) it is kept here and sent again until it went out, the connection changed (the server ends everything of a
  // socket with the socket), a new duel with the same opponent began, or the server's own time for that duel passed.
  const soloAsked = []; // the campus-character duels whose start request the server has not answered yet, oldest first
  const pendingEnds = []; // { solo: bool, opp: netId | null, until: ms }
  let pendingEndTimer = 0;
  function trySendEnd(e) { return e.solo ? snowNet.sendSoloDuel('end') : snowNet.sendDuel(e.opp, 'end', e.id ?? null); }
  function queueEnd(e) {
    pendingEnds.push(e);
    if (!pendingEndTimer) { pendingEndTimer = setTimeout(retryEnds, 300); pendingEndTimer.unref?.(); }
  }
  function flushPendingEnds() {
    if (!pendingEnds.length) return;
    const t = performance.now();
    for (let i = pendingEnds.length - 1; i >= 0; i--) {
      const e = pendingEnds[i];
      if (disposed || t > e.until || !snowNet.online) { pendingEnds.splice(i, 1); continue; }
      if (trySendEnd(e)) pendingEnds.splice(i, 1);
    }
  }
  function retryEnds() {
    pendingEndTimer = 0;
    flushPendingEnds();
    if (pendingEnds.length && !disposed) { pendingEndTimer = setTimeout(retryEnds, 300); pendingEndTimer.unref?.(); }
  }
  function dropPendingEnds(match = null) {
    for (let i = pendingEnds.length - 1; i >= 0; i--) if (!match || match(pendingEnds[i])) pendingEnds.splice(i, 1);
    if (!pendingEnds.length && pendingEndTimer) { clearTimeout(pendingEndTimer); pendingEndTimer = 0; }
  }
  // The server's part of a campus-character duel (its start snowballs, and that nobody may invite this player
  // meanwhile) lives with the connection. When the connection goes, or a new one begins, that part is gone, so the
  // duel ends here too: otherwise an invite could be accepted on top of a fight this side still shows.
  // `fresh`: a new connection's first frame arrived. Then ANY campus-character duel ends, also one begun while the
  // socket was away: the new connection knows nothing of it, so the server would let an invite land on top of it.
  // (With no server at all there is never such a frame, and that duel runs by itself.)
  function endSoloDuelWithConnection(fresh = false) {
    dropPendingEnds();
    soloAsked.length = 0; // a closed socket's answers never come
    if (duelCtrl?.handle?.active && !duelCtrl.server && (fresh || duelCtrl.soloOnServer)) { duelCtrl.soloGone = true; duelCtrl.handle.abort('offline'); }
  }

  // Visual-only flinch timers (NEVER touch player controller position/speed/collision!)
  let selfFlinch = null;
  const remoteFlinches = new Map();
  const talkableFlinches = new Map();
  const crowdFlinches = [];
  // Stable realistic student names for instanced campus crowd people (gender-matched to the real body when present,
  // unique across active crowd entries and online players).
  const crowdNames = new Map();
  const crowdNameUsed = new Set();
  function collectOnlineTakenNames() {
    const taken = new Set();
    if (engine.net?.players) for (const q of engine.net.players.values()) if (q?.name) taken.add(q.name);
    if (engine.net?.name) taken.add(engine.net.name);
    if (simPlayers?.bots) for (const b of simPlayers.bots) if (b?.name) taken.add(b.name);
    return taken;
  }
  function crowdStudentName(meshName, idx, x, z, prebuiltOnline = null) {
    const k = `${meshName}:${idx}`;
    const bodyG = ctx.real?.people?.crowdNear?.(x, z, 1.5)?.gender || null;
    const onlineTaken = prebuiltOnline || collectOnlineTakenNames();
    const prev = crowdNames.get(k);
    if (prev && (!bodyG || studentNameGender(prev) === bodyG) && !onlineTaken.has(prev)) return prev;
    if (prev) crowdNameUsed.delete(prev);
    const g = bodyG || ((idx & 1) ? 'm' : 'f');
    const liveTaken = new Set(crowdNameUsed);
    for (const n of onlineTaken) liveTaken.add(n);
    let h = 2166136261 >>> 0;
    for (let j = 0; j < k.length; j++) { h ^= k.charCodeAt(j); h = Math.imul(h, 16777619) >>> 0; }
    const nextRand = () => {
      h = (h + 0x6d2b79f5) >>> 0;
      let t = Math.imul(h ^ (h >>> 15), 1 | h);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    let picked = studentName(nextRand, g);
    for (let tries = 0; tries < 40 && liveTaken.has(picked); tries++) picked = studentName(nextRand, g);
    if (liveTaken.has(picked)) {
      for (const cand of allStudentNames(g)) {
        if (!liveTaken.has(cand)) { picked = cand; break; }
      }
    }
    crowdNames.set(k, picked);
    crowdNameUsed.add(picked);
    return picked;
  }
  const remoteCarryEst = new Map(); // player net id -> last known/estimated carry

  // Event bus (sound hooks + SNOW-API events)
  const listeners = {
    throw: new Set(),
    hit: new Set(),
    gather: new Set(),
    carry: new Set(),
    season: new Set(),
    duel: new Set(),
  };
  function on(ev, cb) {
    if (!listeners[ev] || typeof cb !== 'function') return () => {};
    listeners[ev].add(cb);
    return () => listeners[ev].delete(cb);
  }
  function emitEvent(ev, detail) {
    for (const cb of [...(listeners[ev] || [])]) {
      try { cb(detail); } catch (e) { console.error('[snow] listener', ev, e); }
    }
    try {
      engine.events?.dispatchEvent(new CustomEvent(`snow:${ev}`, { detail }));
    } catch { /* ignore */ }
  }

  // UI listeners
  const uiSubscribers = new Set();
  function notifyUI(event = null) {
    const snap = getState();
    for (const fn of uiSubscribers) {
      try { fn(snap, event); } catch (e) { console.error('[snow] ui', e); }
    }
  }

  // Scratch vectors (zero per-frame GC)
  const _camDir = new THREE.Vector3();
  const _handPos = new THREE.Vector3();
  const _selfBallPos = new THREE.Vector3();
  const _mat = new THREE.Matrix4();
  const _pos = new THREE.Vector3();
  const _quat = new THREE.Quaternion();
  const _scl = new THREE.Vector3();
  const _flinchQ = new THREE.Quaternion();
  const _flinchE = new THREE.Euler(0, 0, 0, 'YXZ');
  const _projV = new THREE.Vector3();
  const _rayFar = new THREE.Vector3();
  const _rayDir = new THREE.Vector3();

  function viewportSize() {
    return [
      typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1280,
      typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 720,
    ];
  }

  function defaultReticleScreen() {
    const [W, H] = viewportSize();
    return [W * 0.5, H * THROW2_CONSTS.phoneReticleYFrac];
  }

  function activeAimScreen() {
    if (api?.isMobile || !Number.isFinite(cursorX) || !Number.isFinite(cursorY)) {
      return defaultReticleScreen();
    }
    const [W, H] = viewportSize();
    return [Math.max(0, Math.min(W, cursorX)), Math.max(0, Math.min(H, cursorY))];
  }

  function projectWorldToScreen(x, y, z) {
    const cam = engine.camera;
    if (!cam || typeof cam.updateMatrixWorld !== 'function') return null;
    const [W, H] = viewportSize();
    _projV.set(x, y, z).project(cam);
    if (!Number.isFinite(_projV.x) || !Number.isFinite(_projV.y) || _projV.z < -1 || _projV.z > 1) return null;
    return [(_projV.x * 0.5 + 0.5) * W, (-_projV.y * 0.5 + 0.5) * H];
  }

  function screenToWorldRay(sx, sy) {
    const cam = engine.camera;
    if (!cam) return null;
    const [W, H] = viewportSize();
    const ndcX = (sx / W) * 2 - 1;
    const ndcY = -(sy / H) * 2 + 1;
    if (typeof _rayFar.unproject === 'function' && cam.projectionMatrixInverse) {
      _rayFar.set(ndcX, ndcY, 0.5).unproject(cam);
      _rayDir.copy(_rayFar).sub(cam.position).normalize();
      return [[cam.position.x, cam.position.y, cam.position.z], [_rayDir.x, _rayDir.y, _rayDir.z]];
    }
    cam.getWorldDirection(_camDir);
    const cp = cam.position || engine.player || { x: 0, y: 1.6, z: 0 };
    return [[cp.x, cp.y, cp.z], [_camDir.x, _camDir.y, _camDir.z]];
  }

  function isBlockedKey(keyOrName) {
    if (!keyOrName) return false;
    try {
      return !!api?.mmo?.blocks?.has?.(keyOrName);
    } catch {
      return false;
    }
  }

  function distToPlayer(x, y, z) {
    const p = engine.player;
    if (!p) return 0;
    return Math.hypot(x - p.x, y - (p.y + 1.2), z - p.z);
  }

  // Evaluate snow season rule (First Year chapter month > Reno calendar Nov-Mar > live snow weather)
  function evaluateCurrentSeason() {
    const fy = readFirstYearState(api, typeof document !== 'undefined' ? document : null);
    const paramMonth = engine.params?.has?.('snowmonth') ? Number(engine.params.get('snowmonth')) : null;
    const atmo = engine.atmosphere?.getState?.() || api?.getAtmosphere?.() || null;
    const weatherCode = atmo?.weather?.code ?? null;
    const date = typeof ctx.renoNow === 'function' ? ctx.renoNow() : new Date();
    return evaluateSnowSeason({
      date,
      month: Number.isInteger(paramMonth) ? paramMonth : null,
      weatherCode,
      firstYearActive: fy.active,
      firstYearMonth: fy.month,
    });
  }

  function applySeasonVisibility(active, reason, nextDriftDensity = 'full') {
    const density = nextDriftDensity === 'thin' ? 'thin' : 'full';
    const changed = active !== seasonActive || reason !== seasonReason || density !== driftDensity;
    seasonActive = active;
    seasonReason = reason;
    driftDensity = density;
    quad.setVisible(active);
    pilesVis.setDriftDensity?.(density);
    pilesVis.setVisible(active);
    simPlayers.setVisible(active && optIn && !snowNet.online);

    if (!active) {
      cancelGather(false);
      cancelAim();
      if (duelCtrl?.handle?.active) duelCtrl.handle.abort('season_off');
      projectiles.length = 0;
      vfx.clearAll();
      if (changed) emitEvent('season', { active: false, reason, driftDensity: density });
      notifyUI({ kind: 'season', active: false, reason, driftDensity: density });
    } else if (changed) {
      emitEvent('season', { active: true, reason, driftDensity: density });
      notifyUI({ kind: 'season', active: true, reason, driftDensity: density });
    }
    return seasonActive;
  }

  function refreshSeasonState() {
    const res = evaluateCurrentSeason();
    const density = res.driftDensity || (res.winter === false ? 'thin' : 'full');
    if (res.active !== seasonActive || res.reason !== seasonReason || density !== driftDensity) {
      applySeasonVisibility(res.active, res.reason, density);
    }
    return seasonActive;
  }

  function setLocalCarry(next, silent = false) {
    const res = carry.set(next);
    if (throw2 && res.count === 0 && desktopArmed) {
      desktopArmed = false;
      throw2UI?.hideReticle?.();
      throw2UI?.setArmedBadge?.('');
    }
    if (res.changed && !silent) {
      emitEvent('carry', { carry: res.count, maxCarry: carry.max, prev: res.prev });
      notifyUI();
    }
    return res.count;
  }

  let cachedCrowd = null;
  let cachedCrowdLookT = -1e9;
  function findCrowdMeshes() {
    const now = performance.now();
    if (!cachedCrowd || (cachedCrowd.length === 0 && now - cachedCrowdLookT > 3000) || cachedCrowd.some((m) => !m.parent)) {
      cachedCrowdLookT = now;
      cachedCrowd = [];
      for (let i = 0; i < HUMAN_CROWD_LAYERS.length; i++) {
        const m = engine.scene.getObjectByName(HUMAN_CROWD_LAYERS[i]);
        if (m && m.isInstancedMesh) cachedCrowd.push(m);
      }
    }
    const out = [];
    for (let i = 0; i < cachedCrowd.length; i++) {
      const m = cachedCrowd[i];
      if (m.visible && m.count > 0) out.push(m);
    }
    return out;
  }

  function findTalkables() {
    const out = [];
    const ch = engine.scene.children;
    for (let i = 0; i < ch.length; i++) {
      const o = ch[i];
      if (isSnowTalkable(o)) out.push(o);
    }
    return out;
  }

  // A campus character's key is the one the MMO shell uses for that person: 'npc:<the name a player reads>'
  // (src/mmo/people.js). The scene object is named by the character's internal id, so both are accepted.
  function talkableKeyOf(o) {
    return `npc:${o.userData?.npcName || o.name.replace('npc:talkable:', '')}`;
  }
  function findTalkableObject(key) {
    if (typeof key !== 'string' || !key.startsWith('npc:')) return null;
    const want = key.slice(4);
    const ch = engine.scene.children;
    for (let i = 0; i < ch.length; i++) {
      const o = ch[i];
      if (typeof o.name !== 'string' || !o.name.startsWith('npc:talkable:')) continue;
      if (o.userData?.npcName === want || o.userData?.npcId === want || o.name === `npc:talkable:${want}`) return o;
    }
    return null;
  }

  let cachedSnowRemGroup = null;
  function findRemoteAvatarObject(remoteId) {
    const pl = engine.net?.players?.get(remoteId);
    if (!pl) return null;
    if (pl.avatar?.object) return pl.avatar.object;
    if (!cachedSnowRemGroup || !cachedSnowRemGroup.parent) {
      cachedSnowRemGroup = engine.scene.getObjectByName('net-remotes') || null;
    }
    const remGroup = cachedSnowRemGroup;
    if (!remGroup) return null;
    let best = null;
    let bestD2 = 0.64;
    for (let i = 0; i < remGroup.children.length; i++) {
      const ch = remGroup.children[i];
      if (ch.name === 'net-markers') continue;
      const d2 = (ch.position.x - pl.x) ** 2 + (ch.position.z - pl.z) ** 2;
      if (d2 < bestD2) { bestD2 = d2; best = ch; }
    }
    return best;
  }

  // Offline/solo simulated snowball players (exact same gather -> aim -> throw -> stop rules!)
  const simPlayers = createSimulatedSnowPlayers({
    ctx,
    engine,
    pileStore,
    poseCtrl,
    vfx,
    quad,
    onThrowProjectile(desc) {
      spawnProjectile(desc);
    },
    // Nobody is pelted who has not joined in (the server's rule, here for play without a server): a simulated
    // player opens on the local player only for a while after the player's own throw, or as their duel opponent.
    canTargetPlayer(bot = null, asDuelOpponent = false) {
      if (!(seasonActive && optIn && engine.playing && engine.player?.mode !== 'broom')) return false;
      if (asDuelOpponent) return true;
      if (duelCtrl?.handle?.active) return false; // in a duel only the opponent throws at the player
      return performance.now() - lastSelfThrowMs < SNOW_LIMITS.engageWindowMs;
    },
    isBlocked: isBlockedKey,
  });

  // Gather nearby valid aim-assist candidates
  function collectAimCandidates(px, pz) {
    const out = [];
    const maxD2 = SNOW_CLIENT_CONSTS.aimAssistMaxDist * SNOW_CLIENT_CONSTS.aimAssistMaxDist;

    // 0. World-event target (e.g. Giant Snow Golem)
    const ext = externalTargetFn ? externalTargetFn() : null;
    if (ext && Number.isFinite(ext.x) && Number.isFinite(ext.z)) {
      const dx = ext.x - px, dz = ext.z - pz;
      const extMax = (SNOW_CLIENT_CONSTS.aimAssistMaxDist + 8) ** 2;
      if (dx * dx + dz * dz <= extMax) {
        out.push({
          id: ext.id || 'event',
          key: ext.key || 'event:target',
          kind: 'target',
          x: ext.x,
          y: Number.isFinite(ext.y) ? ext.y : (ext.feetY || 0) + 3.45,
          z: ext.z,
          feetY: Number.isFinite(ext.feetY) ? ext.feetY : (ext.y || 0),
          hitRadius: ext.hitRadius || 3.35,
          hitHeight: ext.hitHeight || 6.9,
          name: ext.name || 'Snow Golem',
          ref: ext,
        });
      }
    }

    // 1. Online remote players
    if (engine.net?.players) {
      for (const q of engine.net.players.values()) {
        if (!q.hasPos) continue;
        const dx = q.x - px, dz = q.z - pz;
        if (dx * dx + dz * dz > maxD2) continue;
        out.push({ id: q.id, key: `player:${q.id}`, kind: 'player', x: q.x, y: q.y + 1.18, z: q.z, feetY: q.y, hitRadius: 0.72, hitHeight: 1.95, name: q.name || 'Player' });
      }
    }

    // 2. Offline Quad simulated snowball players
    for (const bot of simPlayers.listTargets()) {
      const dx = bot.x - px, dz = bot.z - pz;
      if (dx * dx + dz * dz > maxD2) continue;
      out.push({ id: bot.key, key: bot.key, kind: 'sim', x: bot.x, y: bot.y + 1.18, z: bot.z, feetY: bot.y, hitRadius: 0.64, hitHeight: 1.85, name: bot.name, ref: bot });
    }

    // 3. Quad snowman targets
    for (let i = 0; i < quad.targets.length; i++) {
      const t = quad.targets[i];
      const dx = t.x - px, dz = t.z - pz;
      if (dx * dx + dz * dz > maxD2) continue;
      out.push({ id: t.id, key: `target:${t.id}`, kind: 'target', x: t.x, y: t.y + 0.95, z: t.z, feetY: t.y, hitRadius: t.radius || 0.55, hitHeight: t.height || 1.65, name: t.label || 'Snowman', ref: t });
    }

    // 4. Talkable landmark characters
    const talkables = findTalkables();
    for (let i = 0; i < talkables.length; i++) {
      const o = talkables[i];
      const dx = o.position.x - px, dz = o.position.z - pz;
      if (dx * dx + dz * dz > maxD2) continue;
      const tName = o.userData?.npcName || o.name.replace('npc:talkable:', '') || 'Campus Guide';
      out.push({ id: o.name, key: talkableKeyOf(o), kind: 'talkable', x: o.position.x, y: o.position.y + 1.18, z: o.position.z, feetY: o.position.y, hitRadius: 0.65, hitHeight: 1.85, name: tName, ref: o });
    }

    // 5. Instanced campus crowd walkers & sitters
    const layers = findCrowdMeshes();
    const onlineTaken = layers.length ? collectOnlineTakenNames() : null;
    for (let li = 0; li < layers.length; li++) {
      const mesh = layers[li];
      const arr = mesh.instanceMatrix.array;
      const isSit = mesh.name === 'npc:sitters';
      for (let i = 0; i < mesh.count; i++) {
        const off = i * 16;
        const x = arr[off + 12], y = arr[off + 13], z = arr[off + 14];
        const dx = x - px, dz = z - pz;
        if (dx * dx + dz * dz > maxD2) continue;
        out.push({ id: `${mesh.name}:${i}`, key: `crowd:${mesh.name}:${i}`, kind: 'ambient', x, y: y + (isSit ? 0.65 : 1.15), z, feetY: y, hitRadius: 0.62, hitHeight: isSit ? 1.25 : 1.85, name: crowdStudentName(mesh.name, i, x, z, onlineTaken), mesh, idx: i });
      }
    }
    return out;
  }

  function computeThrow2Plan(fastballPct, sx, sy, forcedOrigin = null) {
    const p = engine.player;
    const origin = forcedOrigin || computePlayerHandOrigin();
    const cands = p ? collectAimCandidates(p.x, p.z) : [];
    const duelKey = duelCtrl?.handle?.active ? duelCtrl.opponentKey : null;
    const projected = [];
    for (let i = 0; i < cands.length; i++) {
      const c = cands[i];
      const pr = projectWorldToScreen(c.x, c.y, c.z);
      if (!pr) continue;
      const dist = p ? Math.hypot(c.x - p.x, c.z - p.z) : 0;
      projected.push({ ...c, sx: pr[0], sy: pr[1], dist });
    }
    const radiusPx = api?.isMobile ? THROW2_CONSTS.touchMagnetPx : THROW2_CONSTS.cursorMagnetPx;
    const picked = pickCursorTarget(sx, sy, projected, { radiusPx, duelOpponentKey: duelKey });

    let aimPoint;
    let intendedTarget = null;
    if (picked) {
      aimPoint = [picked.x, picked.y, picked.z];
      intendedTarget = picked;
    } else {
      const ray = screenToWorldRay(sx, sy);
      if (ray && p) {
        const marched = raymarchAimPoint(ray[0], ray[1], p, {
          heightAt: ctx.heightAt,
          solidAt: engine.collision?.solidAt ? (x, y, z) => engine.collision.solidAt(x, y, z) : null,
          maxDist: THROW2_CONSTS.maxAimDist,
        });
        aimPoint = marched.point;
      } else {
        engine.camera.getWorldDirection(_camDir);
        aimPoint = [origin[0] + _camDir.x * 14, origin[1] + _camDir.y * 14, origin[2] + _camDir.z * 14];
      }
    }

    const solved = solveThrow2Velocity(origin, aimPoint, fastballPct, THROW2_CONSTS.gravity);
    const arc = traceThrow2Arc(origin, solved.velocity, {
      heightAt: ctx.heightAt,
      solidAt: engine.collision?.solidAt ? (x, y, z) => engine.collision.solidAt(x, y, z) : null,
      targets: cands,
      forts: quad.fortColliders,
      gravity: THROW2_CONSTS.gravity,
    });

    let locked = null;
    let state = 'ground';
    let label = '';
    let distM = p ? Math.hypot(arc.landing[0] - p.x, arc.landing[2] - p.z) : solved.horizDist;
    if (arc.hitKind === 'target' && arc.hitTarget) {
      locked = arc.hitTarget;
      const isDuel = !!(duelKey && locked.key === duelKey);
      state = isDuel ? 'duel' : 'target';
      label = locked.name || 'Target';
      distM = p ? Math.hypot(locked.x - p.x, locked.z - p.z) : solved.horizDist;
    } else if (arc.hitKind === 'wall' || arc.hitKind === 'fort') {
      state = intendedTarget ? 'blocked' : 'ground';
    }

    const dx = aimPoint[0] - origin[0];
    const dz = aimPoint[2] - origin[2];
    const heading = Math.hypot(dx, dz) > 0.05 ? Math.atan2(-dz, dx) : (p?.heading || 0);
    return {
      origin,
      velocity: solved.velocity,
      fastballPct,
      aimPoint,
      arc,
      locked,
      state,
      label,
      distM,
      heading,
      screenX: sx,
      screenY: sy,
    };
  }

  function computePlayerHandOrigin() {
    const p = engine.player;
    const hand = poseCtrl.getHandWorldPosition(engine.avatar?.object, 'right', _handPos);
    if (hand) {
      // Safety clamp inside server origin slack around player in case of transient rig load frame
      const dh = Math.hypot(hand.x - p.x, hand.z - p.z);
      const dv = Math.abs(hand.y - (p.y + SNOW_CLIENT_CONSTS.shoulderHeight));
      if (dh <= 1.8 && dv <= 1.4) {
        return [hand.x, hand.y, hand.z];
      }
    }
    return computeThrowOrigin(p, p.heading);
  }

  function computeAimedThrow(charge, customDir = null, forcedOrigin = null, forcedTarget = null) {
    const origin = forcedOrigin || computePlayerHandOrigin();
    let dx, dy, dz;
    if (customDir) {
      dx = customDir[0]; dy = customDir[1]; dz = customDir[2];
    } else {
      engine.camera.getWorldDirection(_camDir);
      dx = _camDir.x; dy = _camDir.y; dz = _camDir.z;
    }
    const spd = chargeToSpeed(charge);
    if (forcedTarget) {
      const vel = solveThrowToPoint(origin, [forcedTarget.x, forcedTarget.y, forcedTarget.z], spd, SNOW_CLIENT_CONSTS.gravity);
      return { origin, vel, lock: forcedTarget };
    }
    const p = engine.player;
    const cands = collectAimCandidates(p.x, p.z);
    // Only soft-aim onto targets cleanly reachable at the current throw speed (no vertical question-mark lobs on short holds!)
    const c = Math.max(0, Math.min(1, Number(charge) || 0));
    const maxSafeDist = Math.min(SNOW_CLIENT_CONSTS.aimAssistMaxDist, (spd * spd) / (SNOW_CLIENT_CONSTS.gravity * 1.15));
    const minSafeDist = Math.max(SNOW_CLIENT_CONSTS.aimAssistMinDist, maxSafeDist * 0.42);
    const lock = findSoftAimTarget(origin, [dx, dy, dz], cands, maxSafeDist, minSafeDist);
    const vel = lock
      ? solveThrowToPoint(origin, [lock.x, lock.y, lock.z], spd, SNOW_CLIENT_CONSTS.gravity)
      : computeFreeThrowVelocity(dx, dy, dz, c);
    return { origin, vel, lock };
  }

  function spawnProjectile({ ownerKind, ownerId, seq = 0, origin, velocity, isSelf = false }) {
    if (projectiles.length >= MAX_PROJECTILES) projectiles.shift();
    const b = {
      ownerKind, // 'self' | 'remote' | 'ambient'
      ownerId,
      seq,
      isSelf,
      ox: origin[0], oy: origin[1], oz: origin[2],
      x: origin[0], y: origin[1], z: origin[2],
      vx: velocity[0], vy: velocity[1], vz: velocity[2],
      age: 0,
      trailClock: 0,
      scale: 1.0,
      hitSent: false,
      fresh: true, // released during this update: its first step is one engine step, not the whole frame interval
      bornMs: performance.now(),
    };
    projectiles.push(b);
    emitEvent('throw', {
      fromId: ownerId,
      isSelf,
      isAmbient: ownerKind === 'ambient',
      origin: [...origin],
      velocity: [...velocity],
      power: Math.min(1, Math.max(0, (Math.hypot(velocity[0], velocity[1], velocity[2]) - 10.5) / 14)),
      distToListener: distToPlayer(origin[0], origin[1], origin[2]),
    });
    return b;
  }

  function triggerSelfFlinch(vx, vz) {
    const l = Math.hypot(vx, vz) || 1;
    selfFlinch = { age: 0, dur: SNOW_CLIENT_CONSTS.flinchDuration, dirX: vx / l, dirZ: vz / l };
  }
  function triggerRemoteFlinch(id, vx, vz) {
    const l = Math.hypot(vx, vz) || 1;
    remoteFlinches.set(id, { age: 0, dur: SNOW_CLIENT_CONSTS.flinchDuration, dirX: vx / l, dirZ: vz / l });
  }
  function triggerTalkableFlinch(obj, vx, vz) {
    const l = Math.hypot(vx, vz) || 1;
    talkableFlinches.set(obj, { age: 0, dur: SNOW_CLIENT_CONSTS.flinchDuration, dirX: vx / l, dirZ: vz / l });
  }
  function triggerCrowdFlinch(mesh, x, z, vx, vz) {
    const l = Math.hypot(vx, vz) || 1;
    crowdFlinches.push({ mesh, x, z, age: 0, dur: SNOW_CLIENT_CONSTS.flinchDuration, dirX: vx / l, dirZ: vz / l });
  }

  function recordDuelHitIfMatches(by, targetKey) {
    if (!duelCtrl?.handle?.active) return;
    // the deciding hit ends the duel inside recordHit (duelCtrl is null after it): read nothing from it afterwards
    const ctl = duelCtrl;
    if (by === 'self' && targetKey === ctl.opponentKey) ctl.recordHit('self', targetKey);
    else if (by === 'opponent' && targetKey === ctl.opponentKey) ctl.recordHit('opponent', 'self');
    else return;
    uiController?.updateDuel?.(duelCtrl ? duelCtrl.handle : null);
  }

  // Network bridge
  const snowNet = createSnowNet(engine, {
    onConfig(cfg) {
      pendingOnlineGather = null;
      dropPendingHits();
      // a fresh snow_cfg is a new connection: whatever duel the old one had on the server is gone
      if (duelCtrl?.handle?.active && duelCtrl.server) { duelCtrl.endedByServer = true; duelCtrl.handle.abort('left'); }
      endSoloDuelWithConnection(true);
      infiniteSnow = cfg.inf === true;
      if (Number.isInteger(cfg.carry)) setLocalCarry(cfg.carry, true);
      else if (infiniteSnow) setLocalCarry(carry.max, true);
      if (Array.isArray(cfg.piles)) {
        // Reset omitted piles to full stock before applying server's currently depleted entries
        for (const pl of pileStore.list) {
          pileStore.setStock(pl.id, pl.maxStock);
        }
        for (const entry of cfg.piles) {
          if (Array.isArray(entry) && entry.length >= 2) {
            pileStore.setStock(entry[0], entry[1]);
          }
        }
      }
      simPlayers.setVisible(seasonActive && optIn && !snowNet.online);
      notifyUI();
    },
    onSelfOpt(onVal) {
      if (optIn !== onVal) {
        optIn = onVal;
        if (!optIn) onOptedOutCleanup();
        simPlayers.setVisible(seasonActive && optIn && !snowNet.online);
        notifyUI({ kind: 'opt' });
      }
    },
    onCarrySync(n, meta = null) {
      const prev = carry.count;
      const prevInf = infiniteSnow;
      if (typeof meta?.inf === 'boolean') infiniteSnow = meta.inf;
      // Apply confirmed pile stock FIRST so any emitted gather event or next-scoop check sees fresh stock!
      if (meta?.pid && Number.isInteger(meta.stock)) {
        pileStore.setStock(meta.pid, meta.stock);
      }
      setLocalCarry(n);
      // The server answers the requests for a campus-character duel in the order they were sent. Each answer belongs
      // to the duel that asked: an answer to an earlier duel (left before its answer came) says nothing about the
      // one running now, which still waits for its own.
      const asked = typeof meta?.duel === 'boolean' ? soloAsked.shift() : null;
      const mine = !!asked && asked === duelCtrl;
      if (meta?.duel === false && mine && duelCtrl.handle?.active && !duelCtrl.server && duelCtrl.awaitingGrant) {
        // the server did not give this duel its start snowballs (too soon after the last one, or riding)
        duelCtrl.awaitingGrant = false;
        duelCtrl.handle.abort('no_start');
      } else if (meta?.duel === true) {
        lastSoloDuelMs = performance.now(); // the server's 20 s between such grants starts now
        if (mine) duelCtrl.awaitingGrant = false;
      }
      if (meta?.gather === true) {
        const pid = meta.pid || pendingOnlineGather?.pileId || null;
        pendingOnlineGather = null;
        const pl = pid ? pileStore.get(pid) : null;
        const stock = Number.isInteger(meta.stock) ? meta.stock : (pl ? pl.stock : 0);
        tally.recordGather();
        emitEvent('gather', {
          pileId: pid,
          carry: carry.count,
          stock,
          maxStock: pl ? pl.maxStock : SNOW_CLIENT_CONSTS.pileMaxStock,
        });
        notifyUI({ kind: 'gather', pileId: pid });
        if (gatherHeld && !gathering && canGatherNow() && pl && stock > 0) {
          beginOneScoopCycle(pl);
        } else if (!gathering) {
          poseCtrl.endScoopHold(engine.avatar?.object);
        }
      } else if (meta?.gather === false) {
        pendingOnlineGather = null;
        if (gatherHeld && !gathering && canGatherNow()) {
          const p = engine.player;
          const found = p ? pileStore.nearest(p.x, p.z, SNOW_CLIENT_CONSTS.gatherRadius) : null;
          if (found && found.pile.stock > 0) {
            beginOneScoopCycle(found.pile);
            notifyUI();
            return;
          }
        }
        if (!gathering) {
          poseCtrl.endScoopHold(engine.avatar?.object);
        }
        notifyUI();
      } else if (n !== prev || infiniteSnow !== prevInf) {
        notifyUI();
      }
    },
    onPileSync({ pid, stock }) {
      pileStore.setStock(pid, stock);
    },
    onDuel(msg) {
      onServerDuel(msg);
    },
    // The socket went away. The server ends a duel with the socket that held it, so that duel is over here too,
    // now: not at the next drawn frame, which in a hidden tab may be minutes away (by then the socket is back and
    // nothing would ever end it).
    onOffline() {
      if (infiniteSnow) { infiniteSnow = false; notifyUI(); }
      dropPendingHits();
      if (duelCtrl?.handle?.active && duelCtrl.server) { duelCtrl.endedByServer = true; duelCtrl.handle.abort('left'); }
      endSoloDuelWithConnection();
    },
    onRemoteGather(msg) {
      if (!engine.playing || !seasonActive) return;
      if (msg.id === engine.net?.selfId) return;
      const obj = findRemoteAvatarObject(msg.id);
      if (!obj) return;
      if (msg.op === 'start') {
        poseCtrl.startScoop(obj, { duration: SNOW_CLIENT_CONSTS.gatherDurationS });
      } else if (msg.op === 'cancel') {
        poseCtrl.cancelClip(obj, 'scoop');
      } else if (msg.op === 'done') {
        const prev = remoteCarryEst.get(msg.id) || 0;
        remoteCarryEst.set(msg.id, Math.min(SNOW_CLIENT_CONSTS.maxCarry, prev + 1));
        const pile = pileStore.get(msg.pid);
        if (pile) vfx.spawnScoopPuffs(pile.x, ctx.heightAt(pile.x, pile.z) + 0.22, pile.z, 7);
      }
    },
    onRemoteThrow(msg) {
      if (!engine.playing || !seasonActive) return;
      if (msg.id === engine.net?.selfId) return;
      const prev = remoteCarryEst.get(msg.id) || 1;
      remoteCarryEst.set(msg.id, Math.max(0, prev - 1));
      const obj = findRemoteAvatarObject(msg.id);
      if (obj) {
        // Trigger visual overarm throw animation on remote player (releasing right away since packet already left hand)
        poseCtrl.startThrow(obj, { charge: 0.5, duration: 0.55, releaseAt: 0.02 });
      }
      spawnProjectile({
        ownerKind: 'remote',
        ownerId: `player:${msg.id}`,
        seq: msg.s,
        origin: msg.o,
        velocity: msg.v,
        isSelf: false,
      });
    },
    onServerHit(msg) {
      if (!engine.playing || !seasonActive) return;
      const [hx, hy, hz] = msg.p;
      const isSelfHit = msg.tid === engine.net?.selfId;
      const isSelfThrow = msg.from === engine.net?.selfId;

      if (isSelfHit && !optIn) return;
      vfx.spawnBurst(hx, hy, hz, 22, 1.1);

      if (isSelfHit) {
        const p = engine.player;
        const fromPl = engine.net?.players?.get(msg.from);
        const dirX = fromPl ? p.x - fromPl.x : 0;
        const dirZ = fromPl ? p.z - fromPl.z : 1;
        triggerSelfFlinch(dirX, dirZ);
        vfx.addSplat({
          key: 'self',
          x: hx, y: hy, z: hz,
          offsetY: Math.max(0.8, Math.min(1.55, hy - p.y)),
          offsetFwd: 0.21,
          offsetSide: (Math.random() - 0.5) * 0.16,
          duration: SNOW_CLIENT_CONSTS.splatDuration,
          trackFn: () => (optIn && engine.player ? { x: engine.player.x, y: engine.player.y, z: engine.player.z, heading: engine.player.heading } : null),
        });
        tally.recordGotHit();
        recordDuelHitIfMatches('opponent', `player:${msg.from}`);
        const who = fromPl?.name || 'Someone';
        if (throw2) {
          throw2UI?.flashGotHit?.();
          const W = typeof window !== 'undefined' ? window.innerWidth : 1280;
          const H = typeof window !== 'undefined' ? window.innerHeight : 720;
          throw2UI?.spawnScorePop?.({ text: 'SPLATTED!', screenPos: [W * 0.5, H * 0.62], kind: 'got' });
        }
        notifyUI({ kind: 'got_hit', text: `Splatted by ${who}!` });
      } else {
        const tgt = engine.net?.players?.get(msg.tid);
        if (tgt) {
          const fromPl = isSelfThrow ? engine.player : engine.net?.players?.get(msg.from);
          const dirX = fromPl ? tgt.x - fromPl.x : 0;
          const dirZ = fromPl ? tgt.z - fromPl.z : 1;
          triggerRemoteFlinch(msg.tid, dirX, dirZ);
          vfx.addSplat({
            key: `remote:${msg.tid}`,
            x: hx, y: hy, z: hz,
            offsetY: Math.max(0.8, Math.min(1.55, hy - tgt.y)),
            offsetFwd: 0.21,
            offsetSide: (Math.random() - 0.5) * 0.16,
            duration: SNOW_CLIENT_CONSTS.splatDuration,
            trackFn: () => {
              const cur = engine.net?.players?.get(msg.tid);
              return cur && cur.hasPos ? { x: cur.x, y: cur.y, z: cur.z, heading: cur.heading } : null;
            },
          });
        }
        if (isSelfThrow) {
          const res = tally.recordHit('campus');
          const isDuelHit = !!(duelCtrl?.handle?.active && duelCtrl.opponentNetId === msg.tid && duelCtrl.handle.countdown <= 0 && duelCtrl.handle.remainingSeconds > 0);
          recordDuelHitIfMatches('self', `player:${msg.tid}`);
          if (throw2) {
            const sp = projectWorldToScreen(hx, hy, hz);
            vfx.spawnImpactRing(hx, hy, hz, isDuelHit);
            throw2UI?.flashHitmarker?.({ x: sp?.[0], y: sp?.[1], duel: isDuelHit });
            throw2UI?.spawnScorePop?.({
              text: isDuelHit ? '+1 HIT!' : 'HIT!',
              worldPos: [hx, hy + 0.08, hz],
              screenPos: sp,
              kind: isDuelHit ? 'duel' : 'hit',
              offsetX: api?.isMobile ? 54 : 64,
            });
          }
          const who = tgt?.name || 'Student';
          notifyUI({ kind: 'hit', targetKind: 'campus', who, ...res });
        }
      }

      emitEvent('hit', {
        fromId: msg.from,
        targetId: msg.tid,
        targetKind: 'character',
        isSelfHit,
        isSelfThrow,
        pos: [hx, hy, hz],
        distToListener: distToPlayer(hx, hy, hz),
      });
    },
  });

  function onOptedOutCleanup() {
    pendingOnlineGather = null;
    desktopArmed = false;
    mouseAimPtrId = null;
    cancelGather(false);
    cancelAim();
    if (duelCtrl?.handle?.active) duelCtrl.handle.abort('opted_out');
    setLocalCarry(0);
    vfx.updateAimArc(null);
    throw2UI?.hideReticle?.();
    throw2UI?.setArmedBadge?.('');
    throw2UI?.setTouchCancel?.(false, false);
    vfx.clearSplatsForKey('self');
    selfFlinch = null;
    if (engine.avatar?.object) {
      engine.avatar.object.rotation.x = 0;
      engine.avatar.object.rotation.z = 0;
    }
  }

  function setOptIn(onVal) {
    const next = !!onVal;
    if (optIn === next) return optIn;
    optIn = next;
    if (!optIn) onOptedOutCleanup();
    simPlayers.setVisible(seasonActive && optIn && !snowNet.online);
    snowNet.sendOpt(optIn);
    notifyUI({ kind: 'opt', optIn });
    return optIn;
  }

  // ---- Gathering (Scoop & Pack at a snow pile) ----

  function canGatherNow() {
    if (infiniteSnow) return false; // the owner perk: nothing to scoop
    if (!seasonActive || !optIn || !engine.playing || disposed) return false;
    const p = engine.player;
    if (!p || p.mode !== 'walk') return false;
    if (p.speed > SNOW_CLIENT_CONSTS.gatherCancelSpeed) return false;
    if (!carry.canGather()) return false;
    if (aiming || throwing) return false;
    const found = pileStore.nearest(p.x, p.z, SNOW_CLIENT_CONSTS.gatherRadius);
    return !!(found && found.pile.stock > 0);
  }

  function beginOneScoopCycle(pile) {
    if (snowNet.online) {
      const sent = snowNet.sendGather('start', pile.id);
      if (!sent) {
        gathering = false;
        gatherPileId = null;
        notifyUI();
        return;
      }
    }
    gathering = true;
    gatherPileId = pile.id;
    gatherElapsed = 0;
    gatherStartMs = performance.now();
    const cycle = ++gatherCycle;

    // Turn character naturally toward the snow pile
    const p = engine.player;
    if (p) {
      const dx = pile.x - p.x;
      const dz = pile.z - p.z;
      if (Math.hypot(dx, dz) > 0.15) {
        p.heading = Math.atan2(-dz, dx);
        if (engine.avatar?.object) engine.avatar.object.rotation.y = p.heading - Math.PI * 0.5;
      }
    }

    poseCtrl.startScoop(engine.avatar?.object, {
      duration: SNOW_CLIENT_CONSTS.gatherDurationS,
      continuous: true,
      onGather: () => {
        const gy = ctx.heightAt(pile.x, pile.z);
        vfx.spawnScoopPuffs(pile.x, gy + 0.24, pile.z, 10);
      },
      onDone: () => {
        // the clip runs in the engine's clamped time; the clock in update() usually ends the scoop first
        if (!gathering || gatherPileId !== pile.id || cycle !== gatherCycle) return;
        if (gatherElapsed < SNOW_CLIENT_CONSTS.gatherDurationS - 0.051) return; // update() ends it on the clock
        completeOneScoop(pile);
      },
    });
    notifyUI();
  }

  function completeOneScoop(pile) {
    gathering = false;
    gatherElapsed = 0;
    const curPile = pileStore.get(pile.id);
    if (!curPile || curPile.stock < 1 || !carry.canGather()) {
      gatherPileId = null;
      poseCtrl.endScoopHold(engine.avatar?.object);
      notifyUI();
      return;
    }

    if (snowNet.online) {
      // Online: commit inventory, tally, and gather events strictly on server snow_carry confirmation
      const sent = snowNet.sendGather('done', curPile.id);
      if (sent) {
        pendingOnlineGather = { pileId: curPile.id, prevCarry: carry.count, at: performance.now() };
      } else {
        pendingOnlineGather = null;
      }
      gatherPileId = null;
      uiController?.setGatherProgress?.(0, false);
      // Stay smoothly crouched during brief server RTT if player is still holding X with room & snow remaining
      const expectMore = sent && gatherHeld && (carry.count + 1 < carry.max) && (curPile.stock > 1);
      if (!expectMore) {
        poseCtrl.endScoopHold(engine.avatar?.object);
      }
      notifyUI();
      return;
    }

    // Offline / solo: deplete & add locally immediately
    pileStore.deplete(curPile.id, 1);
    const prev = carry.count;
    carry.add(1);
    tally.recordGather();
    emitEvent('carry', { carry: carry.count, maxCarry: carry.max, prev });
    emitEvent('gather', { pileId: curPile.id, carry: carry.count, stock: curPile.stock, maxStock: curPile.maxStock });
    notifyUI({ kind: 'gather', pileId: curPile.id });

    // Continue packing seamlessly from the same crouch if user is still holding Scoop, has room (< 5), and pile still has snow
    if (gatherHeld && canGatherNow()) {
      const next = pileStore.get(curPile.id);
      if (next && next.stock > 0) {
        beginOneScoopCycle(next);
        return;
      }
    }
    gatherPileId = null;
    poseCtrl.endScoopHold(engine.avatar?.object);
    uiController?.setGatherProgress?.(0, false);
    notifyUI();
  }

  function startGather() {
    gatherHeld = true;
    if (gathering) return true;
    if (!seasonActive || !optIn || !engine.playing || disposed || throwing) return false;
    const p = engine.player;
    if (!p || p.mode !== 'walk') return false;
    if (!carry.canGather()) {
      notifyUI({ kind: 'empty', text: 'Carrying max 5 snowballs' });
      return false;
    }
    const found = pileStore.nearest(p.x, p.z, SNOW_CLIENT_CONSTS.gatherRadius);
    if (!found) return false;
    if (found.pile.stock < 1) {
      notifyUI({ kind: 'empty', text: 'This snow pile is empty — wait for it to grow back' });
      return false;
    }
    // Serialize online gather starts strictly until the previous cycle's server reply arrives or connection resets
    if (pendingOnlineGather) {
      if (snowNet.online) return true;
      pendingOnlineGather = null;
    }
    cancelAim();
    beginOneScoopCycle(found.pile);
    return true;
  }

  function cancelGather(notify = true, immediate = false) {
    const was = gathering;
    const prevPid = gatherPileId;
    gatherHeld = false;
    scoopKeys.clear();
    gathering = false;
    gatherPileId = null;
    gatherElapsed = 0;
    if (immediate) {
      poseCtrl.cancelClip(engine.avatar?.object, 'scoop');
    } else {
      // Smoothly rise out of crouch once with zero snap!
      poseCtrl.endScoopHold(engine.avatar?.object);
    }
    if (was && prevPid) {
      snowNet.sendGather('cancel', prevPid);
    }
    uiController?.setGatherProgress?.(0, false);
    if (notify) notifyUI();
  }

  function stopGather() {
    cancelGather(true);
  }

  // ---- Aiming & Overarm Throwing (Hold F / Hold THROW -> Release to Throw) ----

  function canStartAim() {
    if (!seasonActive || !optIn || !engine.playing || disposed) return false;
    if (engine.player?.mode === 'broom') return false;
    if (throwing) return false;
    if (!carry.canThrow()) return false;
    return performance.now() - lastThrowMs >= SNOW_CLIENT_CONSTS.cooldownMs;
  }

  function startAim() {
    if (!seasonActive || !optIn || !engine.playing || disposed) return false;
    if (engine.player?.mode === 'broom') return false;
    if (throwing) return false;
    if (!carry.canThrow()) {
      // say where the nearest snow is and what to do there, not only that the hands are empty
      const pl = engine.player;
      const near = pl ? pileStore.nearestAvailable(pl.x, pl.z) : null;
      engine.camera.getWorldDirection(_camDir);
      const hint = emptyHandsHint({
        near,
        inReach: !!(nearPile && nearPile.stock > 0),
        dx: near ? near.pile.x - pl.x : 0,
        dz: near ? near.pile.z - pl.z : 0,
        fx: _camDir.x,
        fz: _camDir.z,
        mobile: !!api?.isMobile,
      });
      notifyUI({ kind: 'empty', text: hint });
      return false;
    }
    if (performance.now() - lastThrowMs < SNOW_CLIENT_CONSTS.cooldownMs) return false;
    cancelGather(false, true);
    aiming = true;
    aimTime = 0;
    engine.camera.getWorldDirection(_camDir);
    aimHeading = Math.atan2(-_camDir.z, _camDir.x);
    notifyUI();
    return true;
  }

  function cancelAim() {
    if (!aiming) return;
    aiming = false;
    aimTime = 0;
    aimLocked = null;
    lastThrow2Plan = null;
    mouseAimPtrId = null;
    vfx.updateAimArc(null);
    throw2UI?.hideReticle?.();
    throw2UI?.setTouchCancel?.(false, false);
    uiController?.setCharge?.(0, false);
    notifyUI();
  }

  function triggerOverarmThrow(charge = 0.25, customDir = null, forcedTarget = null, throw2Point = null) {
    if (!seasonActive || !optIn || !engine.playing || disposed || engine.player?.mode === 'broom') return false;
    if (throwing || !carry.canThrow()) return false;
    if (performance.now() - lastThrowMs < SNOW_CLIENT_CONSTS.cooldownMs) return false;

    lastThrowMs = performance.now();
    throwing = true;

    let aimDir;
    if (throw2Point && engine.player) {
      const dx = throw2Point[0] - engine.player.x;
      const dy = throw2Point[1] - (engine.player.y + 1.38);
      const dz = throw2Point[2] - engine.player.z;
      const l = Math.hypot(dx, dy, dz) || 1;
      aimDir = [dx / l, dy / l, dz / l];
    } else if (customDir) {
      aimDir = [customDir[0], customDir[1], customDir[2]];
    } else if (forcedTarget && engine.player) {
      const dx = forcedTarget.x - engine.player.x;
      const dy = forcedTarget.y - (engine.player.y + 1.4);
      const dz = forcedTarget.z - engine.player.z;
      const l = Math.hypot(dx, dy, dz) || 1;
      aimDir = [dx / l, dy / l, dz / l];
    } else {
      engine.camera.getWorldDirection(_camDir);
      aimDir = [_camDir.x, _camDir.y, _camDir.z];
    }

    const throwHeading = Math.atan2(-aimDir[2], aimDir[0]);
    if (engine.player) {
      engine.player.heading = throwHeading;
      if (engine.avatar?.object) engine.avatar.object.rotation.y = throwHeading - Math.PI * 0.5;
    }

    pendingThrow = {
      charge: Math.max(0, Math.min(1, Number(charge) || 0)),
      aimDir,
      aimHeading: throwHeading,
      forcedTarget,
      throw2Point: throw2Point ? [throw2Point[0], throw2Point[1], throw2Point[2]] : null,
    };

    const clipDur = throw2 && pendingThrow.throw2Point ? THROW2_CONSTS.clipDurationS : SNOW_CLIENT_CONSTS.throwClipDurationS;
    const relAt = throw2 && pendingThrow.throw2Point ? THROW2_CONSTS.releaseAtS : SNOW_CLIENT_CONSTS.throwReleaseAtS;

    poseCtrl.startThrow(engine.avatar?.object, {
      charge: pendingThrow.charge,
      duration: clipDur,
      releaseAt: relAt,
      onRelease: () => {
        const pt = pendingThrow;
        pendingThrow = null;
        if (!pt || !seasonActive || !optIn || !carry.canThrow()) return;
        const prevCarry = carry.count;
        if (!infiniteSnow && !carry.spend()) return;
        if (throw2 && carry.count === 0 && desktopArmed) {
          desktopArmed = false;
          throw2UI?.hideReticle?.();
          throw2UI?.setArmedBadge?.('');
        }
        emitEvent('carry', { carry: carry.count, maxCarry: carry.max, prev: prevCarry });

        // Exact right-hand world position ON THE RELEASE FRAME!
        const origin = computePlayerHandOrigin();
        const vel = pt.throw2Point
          ? solveThrow2Velocity(origin, pt.throw2Point, pt.charge, THROW2_CONSTS.gravity).velocity
          : computeAimedThrow(pt.charge, pt.aimDir, origin, pt.forcedTarget).vel;
        const seq = snowNet.sendThrow(origin, vel);
        lastSelfThrowMs = performance.now();
        tally.recordThrow();
        spawnProjectile({
          ownerKind: 'self',
          ownerId: engine.net?.selfId != null ? `player:${engine.net.selfId}` : 'self',
          seq,
          origin,
          velocity: vel,
          isSelf: true,
        });
        notifyUI({ kind: 'throw' });
      },
      onDone: () => {
        throwing = false;
        pendingThrow = null;
        notifyUI();
      },
    });
    notifyUI();
    return true;
  }

  function releaseAim() {
    if (!aiming) return false;
    if (throw2) {
      const fastball = holdTimeToFastball(aimTime);
      const [sx, sy] = activeAimScreen();
      const plan = lastThrow2Plan || computeThrow2Plan(fastball, sx, sy);
      aiming = false;
      aimTime = 0;
      aimLocked = null;
      lastThrow2Plan = null;
      mouseAimPtrId = null;
      vfx.updateAimArc(null);
      throw2UI?.hideReticle?.();
      throw2UI?.setTouchCancel?.(false, false);
      uiController?.setCharge?.(0, false);
      return triggerOverarmThrow(fastball, null, null, plan.aimPoint);
    }
    const pct = Math.min(1, aimTime / SNOW_CLIENT_CONSTS.chargeSeconds);
    aiming = false;
    aimTime = 0;
    aimLocked = null;
    vfx.updateAimArc(null);
    uiController?.setCharge?.(0, false);
    return triggerOverarmThrow(pct);
  }

  // hit claims held back until the ball has flown the server's minimum flight time (see checkProjectileCollision)
  function flushPendingHits() {
    if (disposed) { pendingHits.length = 0; return; }
    const t = performance.now();
    let next = Infinity;
    for (let i = pendingHits.length - 1; i >= 0; i--) {
      if (t < pendingHits[i].at) { next = Math.min(next, pendingHits[i].at); continue; }
      const h = pendingHits.splice(i, 1)[0];
      if (typeof h.send === 'function') {
        if (snowNet.online) { try { h.send(); } catch { /* ignore */ } }
      } else if (snowNet.online) snowNet.sendHit(h.id, h.seq, h.p, h.f);
    }
    // One is not due yet (also when the timer woke a moment early): a timer for it, so it is sent as soon as it may
    // be. On a slow device the next update is too late for the server's flight-time check.
    if (next < Infinity && pendingHitTimer === null) {
      pendingHitTimer = setTimeout(() => { pendingHitTimer = null; flushPendingHits(); }, Math.max(1, next - t + 1));
      pendingHitTimer.unref?.();
    }
  }
  // the connection the held-back claims were for is gone: the server no longer knows their throws
  function dropPendingHits() {
    pendingHits.length = 0;
    seenBefore.clear(); // (the ids of the people in sight are the old connection's too)
    if (pendingHitTimer !== null) { clearTimeout(pendingHitTimer); pendingHitTimer = null; }
  }

  // ---- Collision & Impact Marks ----

  function onLocalHitCharacter(b, key, hitX, hitY, hitZ, trackFn, flinchFn, label = 'Student') {
    vfx.spawnBurst(hitX, hitY, hitZ, 20, 1.05);
    vfx.addSplat({
      key,
      x: hitX, y: hitY, z: hitZ,
      offsetY: 1.15,
      offsetFwd: 0.21,
      offsetSide: (Math.random() - 0.5) * 0.16,
      duration: SNOW_CLIENT_CONSTS.splatDuration,
      trackFn,
    });
    flinchFn?.();
    if (b.isSelf) {
      const res = tally.recordHit('campus');
      const isDuelHit = !!(duelCtrl?.handle?.active && duelCtrl.opponentKey === key && duelCtrl.handle.countdown <= 0 && duelCtrl.handle.remainingSeconds > 0);
      recordDuelHitIfMatches('self', key);
      if (throw2) {
        const sp = projectWorldToScreen(hitX, hitY, hitZ);
        vfx.spawnImpactRing(hitX, hitY, hitZ, isDuelHit);
        throw2UI?.flashHitmarker?.({ x: sp?.[0], y: sp?.[1], duel: isDuelHit });
        throw2UI?.spawnScorePop?.({
          text: isDuelHit ? '+1 HIT!' : 'HIT!',
          worldPos: [hitX, hitY + 0.08, hitZ],
          screenPos: sp,
          kind: isDuelHit ? 'duel' : 'hit',
          offsetX: api?.isMobile ? 54 : 64,
        });
      }
      notifyUI({ kind: 'hit', targetKind: 'campus', who: label, ...res });
    }
    emitEvent('hit', {
      fromId: b.ownerId,
      targetId: key,
      targetKind: 'character',
      isSelfHit: false,
      isSelfThrow: b.isSelf,
      pos: [hitX, hitY, hitZ],
      distToListener: distToPlayer(hitX, hitY, hitZ),
    });
  }

  // `back` (0..1): how far back towards the previous update this part of the ball's way lies (0: now). Only a slow
  // frame gives more than 0, and only the other players are placed by it.
  function checkProjectileCollision(b, layers, talkables, back = 0) {
    const bx = b.x, by = b.y, bz = b.z;
    const p = engine.player;

    // 1. Local player hit (from simulated/offline/remote snowballs, ONLY if opted in!)
    if (!b.isSelf && optIn && p && b.age > 0.08) {
      const dx = bx - p.x, dz = bz - p.z;
      const dy = by - p.y;
      if (dx * dx + dz * dz < 0.62 * 0.62 && dy >= 0.05 && dy <= 1.85) {
        if (b.ownerKind === 'ambient' || !snowNet.online) {
          vfx.spawnBurst(bx, by, bz, 22, 1.1);
          triggerSelfFlinch(b.vx, b.vz);
          vfx.addSplat({
            key: 'self',
            x: bx, y: by, z: bz,
            offsetY: Math.max(0.75, Math.min(1.55, dy)),
            offsetFwd: 0.21,
            offsetSide: (Math.random() - 0.5) * 0.16,
            duration: SNOW_CLIENT_CONSTS.splatDuration,
            trackFn: () => (optIn && engine.player ? { x: engine.player.x, y: engine.player.y, z: engine.player.z, heading: engine.player.heading } : null),
          });
          tally.recordGotHit();
          recordDuelHitIfMatches('opponent', b.ownerId);
          if (throw2) {
            throw2UI?.flashGotHit?.();
            const W = typeof window !== 'undefined' ? window.innerWidth : 1280;
            const H = typeof window !== 'undefined' ? window.innerHeight : 720;
            throw2UI?.spawnScorePop?.({ text: 'SPLATTED!', screenPos: [W * 0.5, H * 0.62], kind: 'got' });
          }
          notifyUI({ kind: 'got_hit', text: 'Splatted!' });
          emitEvent('hit', {
            fromId: b.ownerId,
            targetId: engine.net?.selfId ?? 'self',
            targetKind: 'player',
            isSelfHit: true,
            isSelfThrow: false,
            pos: [bx, by, bz],
            distToListener: 0,
          });
          return true;
        }
      }
    }

    // 1b. World-event target (e.g. Giant Snow Golem)
    const ext = externalTargetFn ? externalTargetFn() : null;
    if (ext && Number.isFinite(ext.x) && Number.isFinite(ext.z)) {
      const ex = bx - ext.x, ez = bz - ext.z;
      const eFeet = Number.isFinite(ext.feetY) ? ext.feetY : (ext.y || 0);
      const ey = by - eFeet;
      const er = ext.hitRadius || 3.35;
      const eh = ext.hitHeight || 6.9;
      if (ex * ex + ez * ez <= er * er && ey >= -0.2 && ey <= eh) {
        vfx.spawnBurst(bx, by, bz, 22, 1.15);
        if (b.isSelf) {
          if (throw2) {
            const sp = projectWorldToScreen(bx, by, bz);
            vfx.spawnImpactRing(bx, by, bz, false);
            throw2UI?.flashHitmarker?.({ x: sp?.[0], y: sp?.[1], duel: false });
          }
          if (!b.hitSent) {
            b.hitSent = true;
            const hitPayload = { s: b.seq, p: [bx, by, bz], f: claimFlightS(b.age), isSelf: true, vx: b.vx, vz: b.vz };
            const sinceThrowMs = performance.now() - (b.bornMs ?? 0);
            if (snowNet.online && sinceThrowMs < MIN_CLAIM_MS) {
              pendingHits.push({ at: (b.bornMs ?? performance.now()) + MIN_CLAIM_MS, send: () => ext.onHit?.(hitPayload) });
              flushPendingHits();
            } else {
              ext.onHit?.(hitPayload);
            }
          }
        } else {
          ext.onHit?.({ s: b.seq, p: [bx, by, bz], f: claimFlightS(b.age), isSelf: false, vx: b.vx, vz: b.vz });
        }
        emitEvent('hit', {
          fromId: b.ownerId,
          targetId: ext.id || 'event',
          targetKind: 'target',
          isSelfHit: false,
          isSelfThrow: b.isSelf,
          pos: [bx, by, bz],
          distToListener: distToPlayer(bx, by, bz),
        });
        return true;
      }
    }

    // 2. Online remote players
    if (b.isSelf && optIn && engine.net?.players) {
      for (const q of engine.net.players.values()) {
        if (!q.hasPos) continue;
        let qx = q.x, qy = q.y, qz = q.z;
        const was = back > 0 ? seenBefore.get(q.id) : null;
        // (not across a teleport: the server's 8 m rule)
        if (was && Math.hypot(was.x - qx, was.z - qz) <= SNOW_LIMITS.teleportJumpM && Math.abs(was.y - qy) <= SNOW_LIMITS.teleportJumpM) {
          qx += (was.x - qx) * back; qy += (was.y - qy) * back; qz += (was.z - qz) * back;
        }
        const dx = bx - qx, dz = bz - qz;
        const dy = by - qy;
        if (dx * dx + dz * dz < 0.72 * 0.72 && dy >= 0.0 && dy <= 1.95) {
          if (snowNet.online) {
            if (!b.hitSent) {
              b.hitSent = true;
              // The server refuses a hit claimed less than 40 ms after its throw (minFlightS). A ball that meets
              // someone standing right in front of the thrower in the very update that released it is therefore
              // claimed a moment later (pendingHits, sent from update()), not in the throw's instant.
              const sinceThrowMs = performance.now() - (b.bornMs ?? 0);
              if (b.isSelf && sinceThrowMs < MIN_CLAIM_MS) {
                pendingHits.push({ at: (b.bornMs ?? performance.now()) + MIN_CLAIM_MS, id: q.id, seq: b.seq, p: [bx, by, bz], f: claimFlightS(b.age) });
                // sent by a timer as soon as it may be (on a slow device the next update is too late for the
                // server's flight-time check), or by the next update, whichever comes first
                flushPendingHits();
              } else snowNet.sendHit(q.id, b.seq, [bx, by, bz], claimFlightS(b.age)); // b.age: how long the ball had flown (a slow frame notices late)
            }
            vfx.spawnBurst(bx, by, bz, 8, 0.65);
            return true;
          }
          onLocalHitCharacter(
            b, `player:${q.id}`, bx, by, bz,
            () => (engine.net?.players?.get(q.id) ? { x: q.x, y: q.y, z: q.z, heading: q.heading } : null),
            () => triggerRemoteFlinch(q.id, b.vx, b.vz),
            q.name || 'Student',
          );
          return true;
        }
      }
    }

    // 3. Offline simulated snowball players
    const simBots = simPlayers.listTargets();
    for (let i = 0; i < simBots.length; i++) {
      const bot = simBots[i];
      if (b.ownerId === bot.key && b.age < 0.25) continue;
      const dx = bx - bot.x, dz = bz - bot.z;
      const dy = by - bot.y;
      if (dx * dx + dz * dz < 0.64 * 0.64 && dy >= 0.05 && dy <= 1.85) {
        onLocalHitCharacter(
          b, bot.key, bx, by, bz,
          () => ({ x: bot.x, y: bot.y, z: bot.z, heading: bot.heading }),
          () => simPlayers.onHitBot(bot, b.vx, b.vz, b.isSelf),
          bot.name,
        );
        return true;
      }
    }

    // 4. Quad snowman targets
    for (let i = 0; i < quad.targets.length; i++) {
      const t = quad.targets[i];
      const dx = bx - t.x, dz = bz - t.z;
      const dy = by - t.y;
      if (dx * dx + dz * dz < t.radius * t.radius && dy >= 0.05 && dy <= t.height) {
        quad.hitTarget(t, b.vx, b.vz);
        vfx.spawnBurst(bx, by, bz, 22, 1.05);
        vfx.addSplat({
          key: `target:${t.id}`,
          x: bx, y: by, z: bz,
          offsetY: Math.max(0.4, Math.min(1.35, dy)),
          offsetFwd: 0.31,
          offsetSide: (Math.random() - 0.5) * 0.12,
          yaw: t.yaw,
          duration: SNOW_CLIENT_CONSTS.splatDuration,
          trackFn: () => ({ x: t.x, y: t.y, z: t.z, heading: t.yaw + Math.PI * 0.5 }),
        });
        if (b.isSelf) {
          const res = tally.recordHit('target');
          if (throw2) {
            const sp = projectWorldToScreen(bx, by, bz);
            vfx.spawnImpactRing(bx, by, bz, false);
            throw2UI?.flashHitmarker?.({ x: sp?.[0], y: sp?.[1], duel: false });
            throw2UI?.spawnScorePop?.({
              text: 'BULLSEYE!',
              worldPos: [bx, by + 0.08, bz],
              screenPos: sp,
              kind: 'hit',
              offsetX: api?.isMobile ? 54 : 64,
            });
          }
          notifyUI({ kind: 'hit', targetKind: 'target', who: t.label, ...res });
        }
        emitEvent('hit', {
          fromId: b.ownerId,
          targetId: t.id,
          targetKind: 'target',
          isSelfHit: false,
          isSelfThrow: b.isSelf,
          pos: [bx, by, bz],
          distToListener: distToPlayer(bx, by, bz),
        });
        return true;
      }
    }

    // 5. Quad snow forts
    const forts = quad.fortColliders;
    for (let i = 0; i < forts.length; i++) {
      const f = forts[i];
      const dx = bx - f.x, dz = bz - f.z;
      if (dx * dx + dz * dz < f.r * f.r && Math.abs(by - f.y) <= f.halfH) {
        vfx.spawnBurst(bx, by, bz, 16, 0.9);
        vfx.addSplat({
          key: null,
          x: bx, y: by, z: bz,
          yaw: Math.atan2(-b.vx, -b.vz),
          duration: SNOW_CLIENT_CONSTS.groundMarkDuration,
        });
        if (b.isSelf) tally.recordMiss();
        emitEvent('hit', {
          fromId: b.ownerId, targetId: 'fort', targetKind: 'world',
          isSelfHit: false, isSelfThrow: b.isSelf, pos: [bx, by, bz], distToListener: distToPlayer(bx, by, bz),
        });
        return true;
      }
    }

    // 6. Talkable landmark NPCs (NO instant throw-back out of nowhere!)
    for (let i = 0; i < talkables.length; i++) {
      const o = talkables[i];
      const key = talkableKeyOf(o);
      if (b.ownerId === key && b.age < 0.25) continue;
      const dx = bx - o.position.x, dz = bz - o.position.z;
      const dy = by - o.position.y;
      if (dx * dx + dz * dz < 0.65 * 0.65 && dy >= 0.05 && dy <= 1.85) {
        onLocalHitCharacter(
          b, key, bx, by, bz,
          () => (o.visible ? { x: o.position.x, y: o.position.y, z: o.position.z, heading: o.rotation.y + Math.PI * 0.5 } : null),
          () => triggerTalkableFlinch(o, b.vx, b.vz),
          'Campus Guide',
        );
        return true;
      }
    }

    // 7. Instanced campus crowd walkers & sitters (NO instant throw-back out of nowhere!)
    for (let li = 0; li < layers.length; li++) {
      const mesh = layers[li];
      const arr = mesh.instanceMatrix.array;
      const isSit = mesh.name === 'npc:sitters';
      const maxH = isSit ? 1.25 : 1.85;
      for (let i = 0; i < mesh.count; i++) {
        const key = `crowd:${mesh.name}:${i}`;
        const off = i * 16;
        const nx = arr[off + 12], ny = arr[off + 13], nz = arr[off + 14];
        const dx = bx - nx, dz = bz - nz;
        const dy = by - ny;
        if (dx * dx + dz * dz < 0.62 * 0.62 && dy >= 0.05 && dy <= maxH) {
          const track = { x: nx, y: ny, z: nz };
          onLocalHitCharacter(
            b, key, bx, by, bz,
            () => {
              const a = mesh.instanceMatrix.array;
              let bestIdx = -1, bestD2 = 1.3 * 1.3;
              for (let k = 0; k < mesh.count; k++) {
                const o2 = k * 16;
                const d2 = (a[o2 + 12] - track.x) ** 2 + (a[o2 + 14] - track.z) ** 2;
                if (d2 < bestD2) { bestD2 = d2; bestIdx = k; }
              }
              if (bestIdx < 0) return null;
              const o2 = bestIdx * 16;
              track.x = a[o2 + 12]; track.y = a[o2 + 13]; track.z = a[o2 + 14];
              const rotY = Math.atan2(a[o2 + 8], a[o2 + 0]);
              return { x: track.x, y: track.y, z: track.z, heading: rotY + Math.PI * 0.5 };
            },
            () => triggerCrowdFlinch(mesh, nx, nz, b.vx, b.vz),
            crowdStudentName(mesh.name, i, nx, nz),
          );
          return true;
        }
      }
    }

    // 8. Ground / building collision — bursts on impact AND leaves a snow splash mark for ~5.5 seconds!
    const gy = ctx.heightAt(bx, bz);
    const hitGround = by <= gy + 0.07;
    const hitWall = !hitGround && engine.collision?.solidAt?.(bx, by, bz);
    if (hitGround || hitWall) {
      const iy = hitGround ? gy + 0.04 : by;
      vfx.spawnBurst(bx, iy + 0.04, bz, 16, 0.85);
      if (hitGround) {
        const n = ctx.normalAt ? ctx.normalAt(bx, bz) : { x: 0, y: 1, z: 0 };
        vfx.addSplat({
          key: null,
          x: bx, y: iy, z: bz,
          scale: 1.25,
          surfaceNormal: [n.x, n.y, n.z],
          duration: SNOW_CLIENT_CONSTS.groundMarkDuration,
        });
      } else {
        const horiz = Math.hypot(b.vx, b.vz) || 1;
        vfx.addSplat({
          key: null,
          x: bx - (b.vx / horiz) * 0.06,
          y: iy,
          z: bz - (b.vz / horiz) * 0.06,
          scale: 1.15,
          surfaceNormal: [-b.vx / horiz, 0.15, -b.vz / horiz],
          duration: SNOW_CLIENT_CONSTS.groundMarkDuration,
        });
      }
      if (b.isSelf) {
        tally.recordMiss();
        notifyUI();
      }
      emitEvent('hit', {
        fromId: b.ownerId, targetId: hitGround ? 'ground' : 'building', targetKind: 'world',
        isSelfHit: false, isSelfThrow: b.isSelf, pos: [bx, iy, bz], distToListener: distToPlayer(bx, iy, bz),
      });
      return true;
    }

    return false;
  }

  // ---- Duels (SNOW-API.md for Lane U) ----

  function canDuel(opponentId = null) {
    refreshSeasonState();
    if (!seasonActive || !optIn || disposed) return false;
    if (duelCtrl?.handle?.active) return false;
    // a snowball cannot be thrown from a bike, a horse or a broom, so nobody duels from one
    if (engine.player && engine.player.mode !== 'walk') return false;
    if (opponentId !== null && opponentId !== undefined) {
      const key = normalizeOpponentKey(opponentId);
      if (!key) return false;
      if (isBlockedKey(key)) return false;
    }
    return true;
  }

  const duelEndText = (ev, payload) => (ev === 'win'
    ? `Snowball duel won (${payload.score.self}–${payload.score.opponent})!`
    : ev === 'lose'
      ? `Snowball duel lost (${payload.score.self}–${payload.score.opponent})`
      : payload.reason === 'tie'
        ? `Snowball duel tied (${payload.score.self}–${payload.score.opponent})`
        : payload.reason === 'left'
          ? 'Your opponent left the duel'
          : payload.reason === 'no_start'
            ? 'The duel could not start'
            : 'Snowball duel ended');

  // How many snowballs the opponent of the duel `handle` holds now; null when this client cannot know. A campus
  // character and an offline simulated player are counted here. A presence player's count is the server's alone
  // (snow_duel `carry` frames): what this client sees of their scoops and throws is only what happens near it, so
  // against a server that sends no such frame the answer is "not known", never a guess.
  function duelOpponentSnowballs(handle) {
    const c = duelCtrl;
    if (!c || c.handle !== handle || !handle.active) return null;
    if (c.server) return c.oppCarry;
    if (c.opponentKey.startsWith('npc:')) return c.npcCarry;
    const sim = simPlayers.findByKey(c.opponentKey);
    return sim ? sim.carry : null;
  }

  // One duel at a time. `session` comes from createDuelSession; `server`: the server runs it.
  function installDuel(session, key, { server = false, inviteId = null, serverDuelId = null } = {}) {
    duelCtrl = {
      ...session,
      opponentKey: key,
      opponentNetId: parsePlayerNetId(key),
      server,
      serverDuelId, // the server's number for this duel (its start frame): an `end` sent later names it
      startedMs: performance.now(),
      awaitingGrant: false,
      npcThrowTimer: 2.3 + Math.random() * 1.4, // a campus character's first throw: a moment after go, like a person
      npcCarry: session.handle.startSnowballs,
      oppCarry: null, // a presence player's snowballs, as the server last said (its `carry` frames); null: not said
    };
    emitEvent('duel', {
      state: 'start',
      duelId: session.handle.id,
      opponentId: key,
      firstTo: session.handle.firstTo,
      seconds: session.handle.seconds,
      countdown: session.handle.countdown,
      startSnowballs: session.handle.startSnowballs,
      server,
      inviteId, // the invite the server started it from, when it said (src/mmo leaves the duel of a cancelled one)
    });
    notifyUI({ kind: 'duel', text: `Snowball duel! First to ${session.handle.firstTo}` });
    return session.handle;
  }

  function duelEnded(session, key, ev, payload) {
    if (duelCtrl?.handle !== session.handle) return;
    const ctl = duelCtrl;
    duelCtrl = null;
    simPlayers.endDuelWith(key);
    if (key.startsWith('npc:')) { try { engine.npcs?.driveTalkable?.(key.slice(4), null); } catch { /* it walks back by itself */ } }
    if (snowNet.online) {
      // tell the server when this side ended it; an end that came from the server needs no answer. A message the
      // socket could not take is sent again (pendingEnds): the fight is over here, so it must end there.
      const t = performance.now();
      if (ctl.server && !ctl.endedByServer && ctl.opponentNetId != null) {
        const e = { solo: false, opp: ctl.opponentNetId, id: ctl.serverDuelId ?? null, until: t + (session.handle.seconds + 20) * 1000 };
        if (!trySendEnd(e)) queueEnd(e);
      } else if (!ctl.server && !ctl.soloGone) {
        const e = { solo: true, opp: null, until: t + SNOW_LIMITS.soloDuelMs };
        if (!trySendEnd(e)) queueEnd(e);
      }
    }
    uiController?.updateDuel?.(null);
    emitEvent('duel', { state: ev, duelId: session.handle.id, opponentId: key, ...payload });
    notifyUI({ kind: 'duel', text: duelEndText(ev, payload) });
  }

  // A duel against a presence player (a real person or a simulated player) is started, counted and ended by the
  // server: it begins when the server's start frame arrives (after an accepted invite), never from this side alone.
  function onServerDuel(msg) {
    if (disposed) return;
    const key = `player:${msg.opp}`;
    if (msg.ev === 'start') {
      if (duelCtrl?.handle?.active) duelCtrl.handle.abort('aborted'); // a server duel replaces whatever ran here
      dropPendingEnds((e) => !e.solo && e.opp === msg.opp); // a late "end" for an earlier duel with them must not end this one
      const pl = engine.net?.players?.get(msg.opp);
      const session = createDuelSession({
        opponentId: key,
        opponentName: pl?.name || null,
        firstTo: msg.firstTo,
        seconds: msg.ms / 1000,
        startSnowballs: msg.n,
        countdownSeconds: msg.go / 1000,
        external: true,
        onEnd(ev, payload) { duelEnded(session, key, ev, payload); },
        opponentSnowballs: () => duelOpponentSnowballs(session.handle),
      });
      if (!session) return;
      cancelGather(false);
      installDuel(session, key, { server: true, inviteId: msg.inv ?? null, serverDuelId: msg.id ?? null });
      return;
    }
    if (!duelCtrl?.handle?.active || !duelCtrl.server || duelCtrl.opponentKey !== key) return;
    if (msg.ev === 'score') {
      duelCtrl.setScore(msg.me, msg.them, msg.left === null ? null : msg.left / 1000);
      // the server's clock in this frame is the clock as of now: the next update counts time from here, not from
      // the last drawn frame (which in a paused tab was long ago), and a 0:00 seen before it means nothing any more
      if (msg.left !== null) { duelCtrl.clockSyncMs = performance.now(); duelCtrl.zeroSeenMs = 0; }
      uiController?.updateDuel?.(duelCtrl.handle);
    } else if (msg.ev === 'carry') {
      // what the opponent holds now (after the start, and each time they pack or throw one)
      duelCtrl.oppCarry = Math.max(0, Math.min(SNOW_CLIENT_CONSTS.maxCarry, msg.n));
    } else if (msg.ev === 'end') {
      duelCtrl.endedByServer = true;
      duelCtrl.end(msg.result, msg.reason, msg.me, msg.them);
    }
  }

  function startDuel({
    opponentId,
    firstTo = SNOW_CLIENT_CONSTS.duelDefaultFirstTo,
    seconds = SNOW_CLIENT_CONSTS.duelDefaultSeconds,
    startSnowballs = SNOW_CLIENT_CONSTS.duelDefaultSnowballs,
    opponentName = null,
  } = {}) {
    const key = normalizeOpponentKey(opponentId);
    if (!key) return null;
    const netId = parsePlayerNetId(key);

    // A presence player while connected: the server's duel. If its start frame is already here, this is that duel;
    // otherwise both sides ask the server (the mutual start) and the duel begins when the server says so.
    if (netId != null && snowNet.online) {
      if (duelCtrl?.handle?.active && duelCtrl.server && duelCtrl.opponentKey === key) return duelCtrl.handle;
      if (canDuel(key)) snowNet.sendDuel(netId, 'start');
      return null;
    }
    if (!canDuel(key)) return null;
    // a campus character's duel needs the server's start snowballs; it gives them at most every 20 s. The request
    // goes out before anything is shown: if it cannot be sent there is no duel (and nothing to end).
    if (snowNet.online) {
      if (performance.now() - lastSoloDuelMs < SNOW_LIMITS_SOLO_COOLDOWN_MS) return null;
      flushPendingEnds(); // an unsent "end" of the last such duel goes first; if it still cannot go, neither can a start
      if (pendingEnds.some((e) => e.solo)) return null;
      if (!snowNet.sendSoloDuel('start')) return null;
    }

    const session = createDuelSession({
      opponentId: key,
      opponentName,
      firstTo,
      // while connected the server counts this player as busy for a fixed time (its lease, SNOW_LIMITS.soloDuelMs):
      // the duel is never longer than what that covers, or an invite could land on top of its last seconds
      seconds: snowNet.online ? Math.min(Number(seconds) || SNOW_CLIENT_CONSTS.duelDefaultSeconds, SOLO_SERVER_MAX_SECONDS) : seconds,
      startSnowballs,
      countdownSeconds: SNOW_CLIENT_CONSTS.duelCountdownS,
      onEnd(ev, payload) { duelEnded(session, key, ev, payload); },
      opponentSnowballs: () => duelOpponentSnowballs(session.handle),
    });
    if (!session) { if (snowNet.online) soloAsked.push(null); return null; } // the request went out: its answer is nobody's
    cancelGather(false);
    const handle = installDuel(session, key, { server: false });

    if (snowNet.online) {
      // the count of snowballs is the server's: it answers with snow_carry {duel: true} (or {duel: false})
      soloAsked.push(duelCtrl);
      duelCtrl.awaitingGrant = true;
      duelCtrl.soloOnServer = true; // the server holds this duel's lease: it ends with the connection
    } else {
      setLocalCarry(Math.max(carry.count, session.handle.startSnowballs));
      if (netId != null) remoteCarryEst.set(netId, session.handle.startSnowballs);
      else simPlayers.startDuelWith(key, session.handle.startSnowballs);
    }
    return handle;
  }

  // ---- A campus character as a duel opponent ----
  // It fights like a person would: it keeps moving between throws (a standing target is easy), stops to aim and
  // throw at a human pace, and when its hands are empty it jogs to the nearest drift, packs two or three and comes
  // back. It never conjures a snowball. All of it runs on this client: a campus character exists only here.
  const _npcBall = new THREE.Vector3();
  function stepNpcDuelist(ctl, npcObj, p, realDt, handBalls) {
    const name = ctl.opponentKey.slice(4);
    const npcs = engine.npcs;
    const canMove = typeof npcs?.driveTalkable === 'function';
    const st = ctl.npc || (ctl.npc = {
      mode: 'think', wait: 0.4, x: npcObj.position.x, z: npcObj.position.z, tx: 0, tz: 0,
      home: { x: npcObj.position.x, z: npcObj.position.z }, heading: npcObj.rotation.y + Math.PI * 0.5,
      pile: null, want: 0, aim: 0,
    });
    const faceTo = (x, z) => Math.atan2(-(z - st.z), x - st.x);
    const clear = (x, z) => {
      const y = ctx.heightAt(x, z), y0 = ctx.heightAt(st.x, st.z);
      if (!Number.isFinite(y) || !Number.isFinite(y0) || Math.abs(y - y0) > 1.4) return false;
      return !engine.collision?.solidAt?.(x, y + 1.0, z);
    };
    const toPlayer = Math.hypot(p.x - st.x, p.z - st.z);
    const inRange = toPlayer >= 2.2 && toPlayer <= 32;
    let speed = 0;
    ctl.npcThrowTimer -= realDt;
    st.wait -= realDt;

    if (st.mode === 'think' && st.wait <= 0) {
      if (ctl.npcCarry < 1) {
        // empty hands: the nearest drift that has snow (it stands at one already when that is within reach)
        const found = pileStore.nearestAvailable(st.x, st.z, canMove ? 34 : SNOW_CLIENT_CONSTS.gatherRadius + 1.5);
        if (found) {
          const pl = found.pile;
          const ang = Math.atan2(st.z - pl.z, st.x - pl.x);
          const r = (pl.radius || 1.4) + 0.8;
          st.pile = pl; st.want = 2 + (Math.random() < 0.5 ? 1 : 0);
          st.tx = pl.x + Math.cos(ang) * r; st.tz = pl.z + Math.sin(ang) * r;
          st.mode = found.dist <= SNOW_CLIENT_CONSTS.gatherRadius ? 'scoop' : 'fetch';
          if (st.mode === 'scoop') st.wait = 0;
        } else st.wait = 1.5;
      } else if (ctl.npcThrowTimer <= 0.8 && inRange) {
        st.mode = 'aim'; st.aim = 0.8;
      } else if (canMove) {
        // a few steps to another spot near its place, not closer than 5 m to the player
        for (let i = 0; i < 6; i++) {
          const a = Math.random() * Math.PI * 2, r = 1.6 + Math.random() * 3.6;
          const x = st.home.x + Math.cos(a) * r, z = st.home.z + Math.sin(a) * r;
          if (Math.hypot(x - st.x, z - st.z) < 1.2 || Math.hypot(x - p.x, z - p.z) < 5 || !clear(x, z)) continue;
          st.tx = x; st.tz = z; st.mode = 'move';
          break;
        }
        if (st.mode === 'think') st.wait = 0.4;
      } else st.wait = 0.3;
    }

    if (st.mode === 'move' || st.mode === 'fetch') {
      // a throw that is due interrupts a stroll (never the run for snow)
      if (st.mode === 'move' && ctl.npcCarry > 0 && ctl.npcThrowTimer <= 0.8 && inRange) { st.mode = 'aim'; st.aim = 0.8; }
      else if (!canMove) { st.mode = 'think'; st.wait = 0.5; }
      else {
        const v = st.mode === 'fetch' ? 3.4 : 2.0;
        const dx = st.tx - st.x, dz = st.tz - st.z, d = Math.hypot(dx, dz);
        const stepM = Math.min(d, v * realDt);
        const nx = d > 1e-6 ? st.x + (dx / d) * stepM : st.x, nz = d > 1e-6 ? st.z + (dz / d) * stepM : st.z;
        if (d <= 0.12) {
          st.mode = st.mode === 'fetch' ? 'scoop' : 'think';
          st.wait = st.mode === 'scoop' ? 0 : 0.3 + Math.random() * 0.7;
        } else if (!clear(nx, nz)) { st.mode = 'think'; st.wait = 0.2; }
        else { st.x = nx; st.z = nz; st.heading = faceTo(st.tx, st.tz); speed = v; }
      }
    }

    if (st.mode === 'scoop' && st.wait <= 0) {
      const pl = st.pile ? pileStore.get(st.pile.id) : null;
      const reach = pl ? Math.hypot(pl.x - st.x, pl.z - st.z) <= SNOW_CLIENT_CONSTS.gatherRadius + 0.6 : false;
      if (!pl || !reach || pl.stock < 1 || st.want < 1 || ctl.npcCarry >= SNOW_CLIENT_CONSTS.maxCarry) { st.mode = 'think'; st.wait = 0.2; st.pile = null; }
      else {
        st.heading = faceTo(pl.x, pl.z);
        st.mode = 'packing'; st.wait = SNOW_CLIENT_CONSTS.gatherDurationS;
        poseCtrl.startScoop(npcObj, {
          duration: SNOW_CLIENT_CONSTS.gatherDurationS,
          onGather: () => vfx.spawnScoopPuffs(pl.x, ctx.heightAt(pl.x, pl.z) + 0.24, pl.z, 8),
        });
      }
    } else if (st.mode === 'packing' && st.wait <= 0) {
      // one snowball packed (on the clock, like the player's own scoop)
      // Offline the drift's stock is this client's, and her scoop lowers it. While connected the stock is the
      // server's, and the server knows of no scoop of hers (she exists only here): she takes one while the drift has
      // snow and the stock stays what the server says, for this client as for everyone else at that drift.
      const pl = st.pile ? pileStore.get(st.pile.id) : null;
      const took = !!pl && (snowNet.online ? pl.stock >= 1 : pileStore.deplete(pl.id, 1));
      if (took) { ctl.npcCarry = Math.min(SNOW_CLIENT_CONSTS.maxCarry, ctl.npcCarry + 1); st.want--; }
      else st.want = 0;
      st.mode = 'scoop'; st.wait = 0.15;
      if (ctl.npcThrowTimer < 1.2) ctl.npcThrowTimer = 1.2 + Math.random();
    }

    if (st.mode === 'aim') {
      st.heading = faceTo(p.x, p.z);
      st.aim -= realDt;
      poseCtrl.applyAimPose(npcObj, 0.5, 1.0);
      if (!inRange || ctl.npcCarry < 1) { st.mode = 'think'; st.wait = 0.3; }
      else if (st.aim <= 0) {
        ctl.npcThrowTimer = 3.2 + Math.random() * 1.6;
        st.mode = 'recover'; st.wait = SNOW_CLIENT_CONSTS.throwClipDurationS * 0.8;
        const keyCopy = ctl.opponentKey;
        poseCtrl.startThrow(npcObj, {
          charge: 0.5,
          duration: SNOW_CLIENT_CONSTS.throwClipDurationS,
          releaseAt: SNOW_CLIENT_CONSTS.throwReleaseAtS,
          onRelease: () => {
            if (!duelCtrl?.handle?.active || duelCtrl !== ctl || ctl.npcCarry < 1) return;
            ctl.npcCarry--;
            const hp = poseCtrl.getHandWorldPosition(npcObj, 'right', _handPos);
            const orig = hp ? [hp.x, hp.y, hp.z] : [npcObj.position.x, npcObj.position.y + 1.45, npcObj.position.z];
            // her aim wanders 0.7 m each way: about six throws in ten land on someone standing still (0.62 m hit radius)
            const aim = [p.x + (Math.random() - 0.5) * NPC_DUEL_SCATTER_M * 2, p.y + 1.15, p.z + (Math.random() - 0.5) * NPC_DUEL_SCATTER_M * 2];
            const dist = Math.hypot(aim[0] - orig[0], aim[2] - orig[2]);
            const vel = solveThrowToPoint(orig, aim, Math.max(12, Math.min(22, 10.5 + dist * 0.52)), SNOW_CLIENT_CONSTS.gravity);
            spawnProjectile({ ownerKind: 'ambient', ownerId: keyCopy, origin: orig, velocity: vel, isSelf: false });
          },
        });
      }
    } else if (st.mode === 'recover') {
      st.heading = faceTo(p.x, p.z);
      if (st.wait <= 0) { st.mode = 'think'; st.wait = 0.1; }
    } else if (st.mode === 'think' && inRange && ctl.npcCarry > 0) {
      st.heading = faceTo(p.x, p.z); // standing between moves: it watches its opponent
    }

    if (canMove) npcs.driveTalkable(name, { x: st.x, z: st.z, heading: st.heading, speed });
    else npcObj.rotation.y = st.heading - Math.PI * 0.5;
    // the ball it carries is in its throwing hand
    if (ctl.npcCarry > 0) {
      const nh = poseCtrl.computeHeldBall(npcObj, { aiming: st.mode === 'aim', carry: ctl.npcCarry, out: _npcBall });
      if (nh) handBalls.push(nh);
    }
  }

  // seconds until a duel with a campus character can start again (0 = now)
  function soloDuelWait() {
    if (!snowNet.online) return 0;
    return Math.max(0, Math.ceil((SNOW_LIMITS_SOLO_COOLDOWN_MS - (performance.now() - lastSoloDuelMs)) / 1000));
  }

  // ---- Visual Flinches ----

  function applyVisualFlinches(dt) {
    const avObj = engine.avatar?.object;
    if (avObj) {
      if (selfFlinch) {
        selfFlinch.age += dt;
        const u = selfFlinch.age / selfFlinch.dur;
        if (u >= 1) {
          selfFlinch = null;
          avObj.rotation.x = 0;
          avObj.rotation.z = 0;
        } else {
          const amp = Math.sin(u * Math.PI) * Math.exp(-u * 1.4) * 0.34;
          avObj.rotation.x = -amp;
          avObj.rotation.z = Math.sin(u * Math.PI * 3) * amp * 0.55;
        }
      } else if (engine.player?.mode !== 'broom' && (avObj.rotation.x !== 0 || avObj.rotation.z !== 0)) {
        avObj.rotation.x = 0;
        avObj.rotation.z = 0;
      }
    }

    for (const [obj, fl] of talkableFlinches) {
      fl.age += dt;
      const u = fl.age / fl.dur;
      if (u >= 1 || !obj.parent) {
        obj.rotation.x = 0;
        obj.rotation.z = 0;
        talkableFlinches.delete(obj);
      } else {
        const amp = Math.sin(u * Math.PI) * Math.exp(-u * 1.3) * 0.36;
        obj.rotation.x = -amp;
        obj.rotation.z = Math.sin(u * Math.PI * 3) * amp * 0.5;
      }
    }

    for (const [id, fl] of remoteFlinches) {
      fl.age += dt;
      const u = fl.age / fl.dur;
      const targetObj = findRemoteAvatarObject(id);
      if (u >= 1 || !engine.net?.players?.has(id)) {
        if (targetObj) { targetObj.rotation.x = 0; targetObj.rotation.z = 0; }
        remoteFlinches.delete(id);
      } else if (targetObj) {
        const amp = Math.sin(u * Math.PI) * Math.exp(-u * 1.3) * 0.36;
        targetObj.rotation.x = -amp;
        targetObj.rotation.z = Math.sin(u * Math.PI * 3) * amp * 0.5;
      }
    }

    for (let i = crowdFlinches.length - 1; i >= 0; i--) {
      const fl = crowdFlinches[i];
      fl.age += dt;
      const u = fl.age / fl.dur;
      if (u >= 1 || !fl.mesh?.visible) {
        crowdFlinches.splice(i, 1);
        continue;
      }
      const arr = fl.mesh.instanceMatrix.array;
      let bestIdx = -1, bestD2 = 1.3 * 1.3;
      for (let k = 0; k < fl.mesh.count; k++) {
        const o2 = k * 16;
        const d2 = (arr[o2 + 12] - fl.x) ** 2 + (arr[o2 + 14] - fl.z) ** 2;
        if (d2 < bestD2) { bestD2 = d2; bestIdx = k; }
      }
      if (bestIdx < 0) { crowdFlinches.splice(i, 1); continue; }
      fl.mesh.getMatrixAt(bestIdx, _mat);
      _mat.decompose(_pos, _quat, _scl);
      fl.x = _pos.x; fl.z = _pos.z;
      const amp = Math.sin(u * Math.PI) * Math.exp(-u * 1.3) * 0.36;
      _flinchE.set(-amp, 0, Math.sin(u * Math.PI * 3) * amp * 0.5);
      _flinchQ.setFromEuler(_flinchE);
      _quat.multiply(_flinchQ);
      _mat.compose(_pos, _quat, _scl);
      fl.mesh.setMatrixAt(bestIdx, _mat);
      fl.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  // Optional MMO menu registration (runs lazily if api.mmo boots after snow)
  function tryRegisterMmoHooks() {
    if (mmoRegistered || !api?.mmo?.menu?.register) return;
    mmoRegistered = true;
    try {
      unregisterMmoMenu = api.mmo.menu.register({
        id: 'snow-throw-at',
        label: 'Throw a snowball at',
        order: 35,
        when: () => seasonActive && optIn,
        enabled: () => (carry.count > 0 ? true : 'Scoop snowballs first'),
        run: (person) => {
          if (!person || !canStartAim()) return;
          triggerOverarmThrow(0.45, null, { x: person.x, y: person.y + 1.15, z: person.z, id: person.key });
        },
      });
    } catch { /* ignore if MMO absent */ }
  }

  // ---- Main Frame Update (runs right after engine.step and right before render) ----

  function update(dt) {
    if (disposed) return;
    const safeDt = Math.min(0.05, Math.max(0.001, Number.isFinite(dt) && dt >= 0 ? dt : 0.016));
    // The engine clamps a step to 0.05 s, so below 20 frames a second its time runs slower than the clock, and the
    // server (which checks a scoop's length and a snowball's flight time against its own clock) would refuse what a
    // slow device sends. What the server times therefore follows the real time since the last update whenever a
    // frame took longer than the clamp: the scoop, the throw charge, the flight of the balls and the duel clock.
    // At 20 fps and above the engine's own step is used unchanged (never the larger of the two: that would run
    // ahead of the clock on every bit of frame jitter).
    const nowMs = performance.now();
    const prevUpdateMs = lastUpdateMs;
    const wallDt = prevUpdateMs ? Math.max(0, (nowMs - prevUpdateMs) / 1000) : 0;
    lastUpdateMs = nowMs;
    const clockDt = wallDt > 0.05 ? wallDt : safeDt;
    const realDt = Math.min(1.0, clockDt);
    // how much of this step something that began at `sinceMs` has really lived through: a scoop or a duel that
    // started after the previous update (a frame hitch, then the key press) is not credited with the hitch
    const stepSince = (sinceMs, step) => (wallDt > 0.05 && prevUpdateMs ? Math.min(step, Math.max(0, (nowMs - Math.max(prevUpdateMs, sinceMs)) / 1000)) : step);
    if (snowNet.hasPendingOpt) snowNet.flushPending();
    tryRegisterMmoHooks();

    // 0. Periodically re-check snow season (First Year chapter entry / live weather change)
    seasonCheckClock += safeDt;
    if (seasonCheckClock >= 0.35) {
      seasonCheckClock = 0;
      refreshSeasonState();
    }

    // Update pile regrowth & visual smoothing even while idle
    pileStore.update(safeDt, { regrowLocally: !snowNet.online });

    if (!seasonActive) {
      return;
    }

    const p = engine.player;
    const avObj = engine.avatar?.object || null;

    // 1. Proximity check to nearest snow pile
    const prevNearId = nearPile?.id || null;
    const prevNearStock = nearPile?.stock ?? -1;
    let activePileObj = null;
    if (p && p.mode === 'walk' && optIn && engine.playing) {
      const found = pileStore.nearest(p.x, p.z, SNOW_CLIENT_CONSTS.gatherRadius);
      if (found) {
        activePileObj = found.pile;
        nearPile = {
          id: found.pile.id,
          label: found.pile.label,
          stock: found.pile.stock,
          maxStock: found.pile.maxStock,
          dist: Math.round(found.dist * 10) / 10,
        };
      } else {
        nearPile = null;
      }
    } else {
      nearPile = null;
    }
    if ((nearPile?.id || null) !== prevNearId || (nearPile?.stock ?? -1) !== prevNearStock) {
      notifyUI();
    }

    // Clear pending online gather state if the connection drops so crouch never hangs
    if (pendingOnlineGather && !snowNet.online) {
      pendingOnlineGather = null;
      if (!gathering && !gatherHeld) {
        poseCtrl.endScoopHold(avObj);
      }
    }

    // 2. Active gathering check (cancels cleanly if player walks away, moves > 1.5 m/s, or mounts)
    if (gathering) {
      const gPile = gatherPileId ? pileStore.get(gatherPileId) : null;
      const dist = gPile && p ? Math.hypot(p.x - gPile.x, p.z - gPile.z) : Infinity;
      if (
        !gPile ||
        !p ||
        p.mode !== 'walk' ||
        p.speed > SNOW_CLIENT_CONSTS.gatherCancelSpeed ||
        dist > SNOW_CLIENT_CONSTS.gatherRadius + 0.5 ||
        !carry.canGather() ||
        gPile.stock < 1
      ) {
        cancelGather(true);
      } else {
        // The steps never add up to more than the clock: a scoop has not lasted longer than the time since it began.
        // (On a device whose frame time hops across 50 ms from frame to frame, the long frames are stepped by the
        // clock and the short ones by the engine's step, which was measured before this frame's own work: together
        // they ran ahead, and the scoop was reported done under the server's 1.2 s minimum.)
        // (Never back either: should the clock itself step back, the scoop waits where it is.)
        const sinceStartS = Math.max(0, (nowMs - gatherStartMs) / 1000);
        gatherElapsed = Math.max(gatherElapsed, Math.min(SNOW_CLIENT_CONSTS.gatherDurationS, gatherElapsed + stepSince(gatherStartMs, realDt), sinceStartS));
        uiController?.setGatherProgress?.(gatherElapsed / SNOW_CLIENT_CONSTS.gatherDurationS, true);
        // 1.5 s on the clock, whatever the frame rate (the server accepts a scoop 1.2 to 6.5 s after its start)
        if (gatherElapsed >= SNOW_CLIENT_CONSTS.gatherDurationS) completeOneScoop(gPile);
        // Keep character facing the snow pile cleanly while crouching & packing
        const wantH = Math.atan2(-(gPile.z - p.z), gPile.x - p.x);
        p.heading = wrapPi(p.heading + wrapPi(wantH - p.heading) * (1 - Math.exp(-12 * safeDt)));
        if (avObj) avObj.rotation.y = p.heading - Math.PI * 0.5;
      }
    }

    // 3. Active aiming check: turn body toward aim direction, pose raised right hand, preview arc & landing mark
    if (aiming) {
      if (!optIn || !engine.playing || !carry.canThrow() || p?.mode === 'broom' || (throw2 && (modalOpen() || windowOpen()))) {
        cancelAim();
      } else if (throw2) {
        aimTime += realDt;
        const fastball = holdTimeToFastball(aimTime);
        const [sx, sy] = activeAimScreen();
        // Pose raised arm first so hand origin matches the real throw origin
        if (avObj) poseCtrl.applyAimPose(avObj, 0.35 + fastball * 0.65, 1.0);
        const origin = computePlayerHandOrigin();
        const plan = computeThrow2Plan(fastball, sx, sy, origin);
        lastThrow2Plan = plan;
        aimHeading = plan.heading;
        aimLocked = plan.locked;

        // Turn character body smoothly toward exact aim target
        if (p) {
          p.heading = wrapPi(p.heading + wrapPi(aimHeading - p.heading) * (1 - Math.exp(-18 * safeDt)));
          if (avObj) avObj.rotation.y = p.heading - Math.PI * 0.5;
        }

        const lockObj = plan.locked ? { x: plan.locked.x, y: plan.locked.y, z: plan.locked.z } : null;
        const tone = plan.state === 'duel' ? 'duel' : plan.state === 'target' ? 'target' : plan.state === 'blocked' ? 'blocked' : 'plain';
        // Project locked target chest onto screen for magnetic reticle snap (desktop & phone)
        const retPr = plan.locked ? projectWorldToScreen(plan.locked.x, plan.locked.y, plan.locked.z) : null;
        // Open-center halo reticle + ground marker under target (no chest beacon covering avatar) + short faint arc
        // trimmed in both 3D target distance and 2D screen space so dots never cross inside the open ring or cover the target
        vfx.updateAimArc(plan.arc, !!plan.locked, lockObj, tone, false, {
          subtle: true,
          excludeScreen: retPr ? { x: retPr[0], y: retPr[1], rx: 38, ry: 38 } : null,
          project: projectWorldToScreen,
          minTargetDistM: 1.8,
        });
        throw2UI?.updateReticle?.({
          x: retPr ? retPr[0] : sx,
          y: retPr ? retPr[1] : sy,
          fastball,
          state: plan.state,
          label: plan.label,
          distM: plan.distM,
          readyOnly: false,
        });
        uiController?.setCharge?.(fastball, !!plan.locked);
      } else {
        aimTime = Math.min(SNOW_CLIENT_CONSTS.chargeSeconds, aimTime + realDt);
        const pct = Math.min(1, aimTime / SNOW_CLIENT_CONSTS.chargeSeconds);
        engine.camera.getWorldDirection(_camDir);
        aimHeading = Math.atan2(-_camDir.z, _camDir.x);

        // Turn character body smoothly to face the aim direction
        if (p) {
          p.heading = wrapPi(p.heading + wrapPi(aimHeading - p.heading) * (1 - Math.exp(-15 * safeDt)));
          if (avObj) avObj.rotation.y = p.heading - Math.PI * 0.5;
        }

        // Apply ready-to-throw raised right-arm pose BEFORE computing hand position & arc!
        if (avObj) poseCtrl.applyAimPose(avObj, pct, 1.0);

        const origin = computePlayerHandOrigin();
        const { vel, lock } = computeAimedThrow(pct, null, origin);
        aimLocked = lock;
        const arc = sampleArcPoints(origin, vel, ctx.heightAt, 16, 2.4, SNOW_CLIENT_CONSTS.gravity);
        vfx.updateAimArc(arc, !!lock);
        uiController?.setCharge?.(pct, !!lock);
      }
    } else if (throwing && pendingThrow && p && avObj) {
      // Keep body locked to throw heading through the overarm release whip
      p.heading = wrapPi(p.heading + wrapPi(pendingThrow.aimHeading - p.heading) * (1 - Math.exp(-18 * safeDt)));
      avObj.rotation.y = p.heading - Math.PI * 0.5;
    } else if (throw2 && throw2UI) {
      // Ready-only desktop reticle & subtle control cue when in an active duel or explicitly armed
      const duelRunning = !!(duelCtrl?.handle?.active && duelCtrl.handle.countdown <= 0);
      const ready = !api?.isMobile && optIn && engine.playing && p?.mode === 'walk' && carry.canThrow() && !modalOpen() && !windowOpen() && (duelRunning || desktopArmed);
      if (ready) {
        const [sx, sy] = activeAimScreen();
        const cands = p ? collectAimCandidates(p.x, p.z) : [];
        const duelKey = duelCtrl?.handle?.active ? duelCtrl.opponentKey : null;
        const projected = [];
        for (let i = 0; i < cands.length; i++) {
          const c = cands[i];
          const pr = projectWorldToScreen(c.x, c.y, c.z);
          if (!pr) continue;
          projected.push({ ...c, sx: pr[0], sy: pr[1], dist: Math.hypot(c.x - p.x, c.z - p.z) });
        }
        const hovered = pickCursorTarget(sx, sy, projected, { radiusPx: THROW2_CONSTS.cursorMagnetPx, duelOpponentKey: duelKey });
        const hState = hovered ? (hovered.isDuelOpponent ? 'duel' : 'target') : 'ground';
        throw2UI.updateReticle({
          x: hovered ? hovered.sx : sx,
          y: hovered ? hovered.sy : sy,
          fastball: 0,
          state: hState,
          label: hovered ? hovered.name : '',
          distM: hovered ? hovered.dist : null,
          readyOnly: true,
        });
        throw2UI.setArmedBadge(duelRunning
          ? 'Hold Left-Click (or F) to throw · Right-drag turns · Ctrl scoops'
          : 'Snowball Ready · Hold Left-Click to throw · Esc to exit');
      } else {
        throw2UI.hideReticle();
        throw2UI.setArmedBadge('');
      }
    }

    // 4. Advance active one-shot poses (scoop & overarm throw for local, remote, and simulated actors!)
    poseCtrl.update(safeDt);

    // 5. Update offline simulated snowball players (and collect their held snowballs)
    const handBalls = simPlayers.update(safeDt);
    const selfHeld = avObj && optIn
      ? poseCtrl.computeHeldBall(avObj, { aiming, carry: carry.count, out: _selfBallPos })
      : null;
    if (selfHeld) handBalls.push(selfHeld);

    // 6. Active duel timer, talkable NPC duel partner & abort checks
    if (duelCtrl?.handle?.active) {
      if (p?.mode === 'broom') duelCtrl.handle.abort('broom');
      else if (isBlockedKey(duelCtrl.opponentKey)) duelCtrl.handle.abort('blocked');
      else if (duelCtrl.server && !snowNet.online) duelCtrl.handle.abort('left'); // the connection dropped: the server ended it
      else {
        // a campus character as the opponent fights like a person would (after the start count)
        if (duelCtrl.opponentKey.startsWith('npc:') && p && duelCtrl.handle.countdown <= 0) {
          const npcObj = findTalkableObject(duelCtrl.opponentKey);
          if (npcObj) stepNpcDuelist(duelCtrl, npcObj, p, realDt, handBalls);
        }
        const dctl = duelCtrl;
        dctl.update(stepSince(Math.max(dctl.startedMs, dctl.clockSyncMs || 0), clockDt));
        // a duel the server runs is ended by the server. If its clock has run out here and no end has come for ten
        // seconds (a frame lost with the connection, a server restart), it is over for this side: never a panel
        // stuck at 0:00.
        // The ten seconds are measured on the clock from the first update that saw 0:00, never from the length of
        // one frame: after a frame that took longer than that (a tab coming back, a machine that stalls) the
        // server's own end frame is still on its way and must win.
        if (duelCtrl === dctl && dctl.server && dctl.handle.active) {
          if (dctl.handle.remainingSeconds > 0) dctl.zeroSeenMs = 0;
          else if (!dctl.zeroSeenMs) dctl.zeroSeenMs = nowMs;
          else if (nowMs - dctl.zeroSeenMs > 10000) dctl.handle.abort('ended');
        }
        if (duelCtrl) uiController?.updateDuel?.(duelCtrl.handle);
      }
    }

    // 7. Advance projectiles with 2x sub-stepping so fast snowballs never tunnel
    const layers = projectiles.length > 0 ? findCrowdMeshes() : [];
    const talkables = projectiles.length > 0 ? findTalkables() : [];
    // hit claims that were held back because the ball had not yet flown the server's minimum (a point-blank hit)
    flushPendingHits();
    flushPendingEnds();
    // A ball's flight follows the clock. One released during this update (by a pose clip's release callback above)
    // has been flying for no more than one engine step, however long the frame took: otherwise a slow client would
    // report a throw and its hit in the same instant, and the server (which wants at least 40 ms of flight) would
    // refuse the hit.

    for (let i = projectiles.length - 1; i >= 0; i--) {
      const b = projectiles[i];
      const flightDt = b.fresh ? Math.min(realDt, safeDt) : realDt;
      // a slow frame: this update covers the whole time since the last one, so each part of the ball's way is
      // tested against where the other players were at that part's time
      const spread = !b.fresh && b.isSelf && realDt > SLOW_FRAME_S;
      b.fresh = false;
      const subSteps = Math.max(2, Math.ceil(flightDt / 0.025));
      const stepDt = flightDt / subSteps;
      let removed = false;
      for (let s = 0; s < subSteps; s++) {
        b.age += stepDt;
        b.vy -= SNOW_CLIENT_CONSTS.gravity * stepDt;
        b.x += b.vx * stepDt;
        b.y += b.vy * stepDt;
        b.z += b.vz * stepDt;
        const range = Math.hypot(b.x - b.ox, b.z - b.oz);
        if (b.age > 3.2 || range > SNOW_CLIENT_CONSTS.maxRange + 4) {
          if (b.isSelf) { tally.recordMiss(); notifyUI(); }
          removed = true;
          break;
        }
        if (checkProjectileCollision(b, layers, talkables, spread ? 1 - (s + 1) / subSteps : 0)) {
          removed = true;
          break;
        }
      }
      if (removed) {
        projectiles.splice(i, 1);
        continue;
      }
      b.trailClock += flightDt;
      if (b.trailClock >= 0.055) {
        b.trailClock = 0;
        vfx.spawnTrailPuff(b.x, b.y, b.z, b.vx, b.vy, b.vz);
      }
    }

    // where the players in sight stand now, for the next update's balls (see seenBefore)
    if (snowNet.online && optIn && engine.net?.players) {
      for (const id of seenBefore.keys()) if (!engine.net.players.has(id)) seenBefore.delete(id);
      for (const q of engine.net.players.values()) {
        if (!q.hasPos) { seenBefore.delete(q.id); continue; }
        const was = seenBefore.get(q.id);
        if (was) { was.x = q.x; was.y = q.y; was.z = q.z; } else seenBefore.set(q.id, { x: q.x, y: q.y, z: q.z });
      }
    } else if (seenBefore.size) seenBefore.clear();

    // 8. Sync VFX, snow piles, Quad arena wobbles, and visual flinches
    const night = engine.nightFactor || 0;
    const tint = vfx.update(safeDt, projectiles, night, handBalls);
    const canScoopActive = !!(
      activePileObj &&
      activePileObj.stock > 0 &&
      carry.canGather() &&
      !aiming &&
      !throwing &&
      p &&
      p.mode === 'walk' &&
      p.speed <= SNOW_CLIENT_CONSTS.gatherCancelSpeed
    );
    pilesVis.update(safeDt, tint, night, canScoopActive ? activePileObj : null, gathering);
    quad.update(safeDt, tint, night);
    applyVisualFlinches(safeDt);
    if (throw2 && throw2UI) throw2UI.update(safeDt, projectWorldToScreen);
  }

  // ---- Desktop keyboard listeners ONLY (KeyF = aim/throw, Ctrl or KeyX = scoop; ZERO canvas click-to-throw!) ----
  const isTyping = () => {
    const a = document.activeElement;
    return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable);
  };
  const modalOpen = () => {
    const hudEl = document.querySelector('.ui-hud');
    return !!(hudEl && (hudEl.classList.contains('has-modal') || hudEl.classList.contains('has-dlg') || hudEl.classList.contains('chat-typing')));
  };

  // A window of the game shell or a chapter screen is open: Ctrl there is the start of a browser shortcut (find,
  // copy, select all), so it scoops nothing behind the window. X is as it was.
  const windowOpen = () => {
    const hudEl = document.querySelector('.ui-hud');
    return !!(hudEl && (hudEl.classList.contains('mmo-has-win') || hudEl.classList.contains('yr-has-modal')));
  };

  // Ctrl by itself scoops, like X (the key the owner asked for). Ctrl together with another key is the browser's or
  // nobody's: Shift+Ctrl starts nothing, and a key pressed while Ctrl is down (Ctrl+C, Ctrl+F, and AltGr, which on a
  // Windows keyboard arrives as Ctrl and then Alt) ends a scoop that Ctrl began.
  const isCtrlCode = (code) => code === 'ControlLeft' || code === 'ControlRight';
  const isScoopKey = (e) => e.code === 'KeyX' || ((e.code === 'ControlLeft' || e.code === 'ControlRight') && !e.altKey && !e.metaKey && !e.shiftKey && !e.getModifierState?.('AltGraph'));
  const onKeyDown = (e) => {
    const ctrlItself = isCtrlCode(e.code);
    if ((e.ctrlKey && !ctrlItself) || e.metaKey || e.altKey) {
      if (e.ctrlKey && !e.repeat) {
        // Ctrl is now part of a shortcut and holds no scoop; one that X still holds goes on, and so does one the
        // Scoop button on the screen holds (no key holds that one)
        const left = scoopKeys.delete('ControlLeft'), right = scoopKeys.delete('ControlRight');
        if ((left || right) && !scoopKeys.size && (gatherHeld || gathering || pendingOnlineGather)) stopGather();
      }
      return;
    }
    if (!engine.playing || !optIn || !seasonActive || isTyping() || modalOpen()) return;
    if (e.code === 'Escape' && aiming) {
      e.preventDefault();
      cancelAim();
      return;
    }
    if (throw2 && e.code === 'Escape' && desktopArmed) {
      e.preventDefault();
      desktopArmed = false;
      throw2UI?.hideReticle?.();
      throw2UI?.setArmedBadge?.('');
      notifyUI();
      return;
    }
    if (e.code === 'KeyF' && !e.repeat) {
      e.preventDefault();
      startAim();
      return;
    }
    if (isScoopKey(e) && !e.repeat && engine.player?.mode === 'walk') {
      if (ctrlItself && windowOpen()) return;
      if (nearPile || pileStore.nearest(engine.player.x, engine.player.z, SNOW_CLIENT_CONSTS.gatherRadius)) {
        e.preventDefault();
        scoopKeys.add(e.code);
        startGather();
      }
    }
  };
  const onKeyUp = (e) => {
    if (e.code === 'KeyF' && aiming) {
      e.preventDefault();
      releaseAim();
      return;
    }
  };
  // A scoop key let go. Heard in the capture phase: the player may have clicked into the chat or the search field
  // meanwhile, and a text field keeps its key events from the game (isolateKeys in src/ui/util.js).
  const onScoopKeyUp = (e) => {
    // only a key that was holding the scoop ends it: an x typed in a text field, or Ctrl let go after a copy, is
    // nothing to a scoop that the Scoop button on the screen holds
    if (!scoopKeys.delete(e.code)) return;
    if (!scoopKeys.size && (gatherHeld || gathering || pendingOnlineGather)) {
      e.preventDefault();
      stopGather();
    }
  };
  const onBlur = () => {
    desktopArmed = false;
    mouseAimPtrId = null;
    cancelAim();
    cancelGather(true);
  };
  // The page may be about to close or reload (and with Ctrl held the game makes the browser ask first). The key-up
  // is lost behind that question, so nothing stays held: no scoop goes on by itself if the player stays.
  const onLeave = () => onBlur();
  const onWeatherEv = () => refreshSeasonState();
  const onModeChangeEv = (e) => {
    if (e?.detail?.mode !== 'walk') {
      desktopArmed = false;
      cancelGather(true);
    }
    if (e?.detail?.mode === 'broom') {
      cancelAim();
      if (duelCtrl?.handle?.active) duelCtrl.handle.abort('broom');
    }
  };

  // Throw2 desktop mouse-aim listeners (capture phase ONLY when actively in a duel or explicitly armed;
  // free-walking clicks NEVER trigger throws and pass straight to src/engine/input.js!).
  const onPointerMove = (e) => {
    if (e.pointerType === 'touch') return;
    cursorX = e.clientX;
    cursorY = e.clientY;
  };
  const onCanvasPointerDown = (e) => {
    if (!throw2) return;
    const duelRunning = !!(duelCtrl?.handle?.active && duelCtrl.handle.countdown <= 0);
    const canvasEl = engine.renderer?.domElement || null;
    const capture = shouldCaptureDesktopLeftThrow({
      throw2,
      playing: !!engine.playing,
      optIn,
      seasonActive,
      onWalk: engine.player?.mode === 'walk',
      isMobile: !!api?.isMobile,
      carryCount: carry.count,
      duelRunning,
      desktopArmed,
      modalOrWindowOpen: modalOpen() || windowOpen(),
      isCanvasTarget: !!(canvasEl && e.target === canvasEl),
      button: e.button,
      pointerType: e.pointerType || 'mouse',
      ctrlKey: !!e.ctrlKey,
      metaKey: !!e.metaKey,
      altKey: !!e.altKey,
      cooldownReady: performance.now() - lastThrowMs >= SNOW_CLIENT_CONSTS.cooldownMs,
      throwing,
    });
    if (!capture) return;
    cursorX = e.clientX;
    cursorY = e.clientY;
    e.preventDefault();
    e.stopImmediatePropagation();
    mouseAimPtrId = e.pointerId;
    startAim();
  };
  const onCanvasPointerUp = (e) => {
    if (mouseAimPtrId === null || e.pointerId !== mouseAimPtrId) return;
    mouseAimPtrId = null;
    cursorX = e.clientX;
    cursorY = e.clientY;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type === 'pointerup' && aiming) releaseAim();
    else if (aiming) cancelAim();
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('keyup', onScoopKeyUp, true);
  window.addEventListener('blur', onBlur);
  window.addEventListener('beforeunload', onLeave);
  if (throw2) {
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onCanvasPointerDown, true);
    window.addEventListener('pointerup', onCanvasPointerUp, true);
    window.addEventListener('pointercancel', onCanvasPointerUp, true);
  }
  engine.events?.addEventListener?.('weather', onWeatherEv);
  engine.events?.addEventListener?.('modechange', onModeChangeEv);

  let uiController = null;
  function mountUI(hudRoot, settingsBody, touchRoot) {
    if (uiController) return uiController;
    if (throw2 && hudRoot) {
      throw2UI = createThrow2UI({ hudRoot, isMobile: !!api?.isMobile });
    }
    uiController = createSnowUI({
      api,
      snowApi,
      hudRoot,
      settingsBody,
      touchRoot,
      throw2,
      throw2UI,
      onSubscribe(fn) { uiSubscribers.add(fn); return () => uiSubscribers.delete(fn); },
    });
    notifyUI();
    return uiController;
  }

  function getCarryCount(personKey = null) {
    if (!personKey || personKey === 'self') return carry.count;
    const key = normalizeOpponentKey(personKey);
    if (!key) return 0;
    const netId = parsePlayerNetId(key);
    if (netId != null) {
      if (netId === engine.net?.selfId) return carry.count;
      // the opponent of the running duel: the server's own count, when it has said it
      if (duelCtrl?.handle?.active && duelCtrl.server && duelCtrl.opponentNetId === netId && duelCtrl.oppCarry !== null) return duelCtrl.oppCarry;
      return remoteCarryEst.get(netId) ?? 0;
    }
    const sim = simPlayers.findByKey(key);
    if (sim) return sim.carry;
    if (duelCtrl?.handle?.active && duelCtrl.opponentKey === key && key.startsWith('npc:')) return duelCtrl.npcCarry;
    return 0;
  }

  function getState() {
    return {
      version: 1,
      enabled: true,
      seasonActive,
      seasonReason,
      driftDensity,
      optIn,
      carry: carry.count,
      maxCarry: carry.max,
      infinite: infiniteSnow,
      gathering,
      gatherProgress: gathering ? Math.min(1, gatherElapsed / SNOW_CLIENT_CONSTS.gatherDurationS) : 0,
      nearPile,
      aiming,
      charging: aiming,
      charge: aiming ? (throw2 ? holdTimeToFastball(aimTime) : Math.min(1, aimTime / SNOW_CLIENT_CONSTS.chargeSeconds)) : 0,
      throwing,
      locked: !!aimLocked,
      throw2,
      armed: desktopArmed,
      aimState: lastThrow2Plan?.state || null,
      aimTargetName: lastThrow2Plan?.label || null,
      activeDuel: duelCtrl?.handle?.active ? duelCtrl.handle : null,
      online: snowNet.online,
      tally: tally.snapshot(),
      activeBalls: projectiles.length,
      vfxCounts: vfx.counts,
      piles: pileStore.list.map((pl) => ({ id: pl.id, x: pl.x, z: pl.z, stock: pl.stock, maxStock: pl.maxStock })),
    };
  }

  // Initial season check
  const initSeason = evaluateCurrentSeason();
  applySeasonVisibility(initSeason.active, initSeason.reason, initSeason.driftDensity);

  const snowApi = {
    version: 1,
    get enabled() { return true; },
    get seasonActive() { return seasonActive; },
    isSnowSeason: refreshSeasonState,
    get optIn() { return optIn; },
    setOptIn,
    get maxCarry() { return carry.max; },
    get carryCount() { return carry.count; },
    get infiniteSnow() { return infiniteSnow; },
    getCarryCount,
    canDuel,
    startDuel,
    soloDuelWait,
    get activeDuel() { return duelCtrl?.handle?.active ? duelCtrl.handle : null; },
    startGather,
    stopGather,
    startCharge: startAim,
    releaseCharge: releaseAim,
    cancelCharge: cancelAim,
    get throw2() { return throw2; },
    get armed() { return desktopArmed; },
    setArmed(onVal) {
      if (!throw2) return false;
      desktopArmed = !!onVal && optIn && seasonActive && engine.player?.mode === 'walk';
      if (!desktopArmed) {
        throw2UI?.hideReticle?.();
        throw2UI?.setArmedBadge?.('');
      }
      notifyUI();
      return desktopArmed;
    },
    toggleArmed() {
      return snowApi.setArmed(!desktopArmed);
    },
    setCursor(x, y) {
      cursorX = Number(x);
      cursorY = Number(y);
    },
    throwNow: (charge = 0.25, dir = null) => triggerOverarmThrow(charge, dir),
    setExternalTarget(fn) { externalTargetFn = typeof fn === 'function' ? fn : null; },
    showEventPop(text, worldPos, kind = 'hit') {
      if (!throw2 || !throw2UI || !text) return;
      // `worldPos` may be a function giving the anchor anew each frame (a pop that stays with a moving player)
      const live = typeof worldPos === 'function' ? worldPos : null;
      if (live) { try { worldPos = live(); } catch { worldPos = null; } }
      const sp = Array.isArray(worldPos) ? projectWorldToScreen(worldPos[0], worldPos[1], worldPos[2]) : null;
      throw2UI.spawnScorePop?.({
        text: String(text),
        worldPos: Array.isArray(worldPos) ? worldPos : null,
        follow: live,
        screenPos: sp,
        kind,
        offsetX: api?.isMobile ? 48 : 60,
      });
    },
    getState,
    on,
    mountUI,
    // Read-only inspection helpers
    get piles() { return pileStore.list; },
    get quadTargets() { return quad.targets; },
    get simBots() { return simPlayers.bots; },
    get vfxCounts() { return vfx.counts; },
    getHandWorldPosition: (out) => poseCtrl.getHandWorldPosition(engine.avatar?.object, 'right', out),
  };

  window.__snow = snowApi;

  return {
    api: snowApi,
    update,
    dispose() {
      disposed = true;
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('keyup', onScoopKeyUp, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('beforeunload', onLeave);
      if (throw2) {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerdown', onCanvasPointerDown, true);
        window.removeEventListener('pointerup', onCanvasPointerUp, true);
        window.removeEventListener('pointercancel', onCanvasPointerUp, true);
      }
      engine.events?.removeEventListener?.('weather', onWeatherEv);
      engine.events?.removeEventListener?.('modechange', onModeChangeEv);
      unregisterMmoMenu?.();
      if (duelCtrl?.handle?.active) duelCtrl.handle.abort('aborted');
      dropPendingEnds(); // after the abort: what it queued goes too, no retry timer outlives the system
      dropPendingHits();
      externalTargetFn = null;
      throw2UI?.dispose?.();
      throw2UI = null;
      uiController?.dispose?.();
      simPlayers.dispose();
      poseCtrl.dispose();
      snowNet.dispose();
      vfx.dispose();
      pilesVis.dispose();
      quad.dispose();
      projectiles.length = 0;
      crowdNames.clear();
      crowdNameUsed.clear();
      uiSubscribers.clear();
      for (const set of Object.values(listeners)) set.clear();
      if (typeof window !== 'undefined' && window.__snow === snowApi) {
        delete window.__snow;
      }
    },
  };
}
