// Instanced flight wind streaks, broom tail slipstream wisps, and upgraded broom glow trails & sparkles (src/fly).
// Draw-call budget:
//   - Plain flight (no tier 2+ flyers): at most 2 draw calls (wind streaks + tail wisps), 0 when no one flies.
//   - Upgraded flight (tiers 2 and 3): at most 2 extra instanced draw calls total for ALL flyers together
//     (1 soft glow trail + bristle aura mesh, 1 tier-3 sparkle mesh), 0 when no tier 2+ broom is flying.
//   - At most 8 upgraded trails drawn at once, nearest to the camera first.
import * as THREE from 'three';
import { cleanSkin, glowTier } from '../../shared/broom.js';
import { WOOD_LOOKS, GLOW_TIERS, MAX_TRAILS, selectNearestTrailFlyers } from '../broom/woods-look.js';

const STREAK_COUNT = 44;
const WISP_COUNT = 48;

const TRAIL_SEGS_PER_CHANNEL = 24;
const AURA_QUADS_PER_CHANNEL = 2;
const MAX_TRAIL_INSTANCES = MAX_TRAILS * (TRAIL_SEGS_PER_CHANNEL + AURA_QUADS_PER_CHANNEL);
const SPARKLES_PER_CHANNEL = 24;
const MAX_SPARKLE_INSTANCES = MAX_TRAILS * SPARKLES_PER_CHANNEL;
const TEX_SIZE = 64;

/** Procedural 64x64 soft feathered radial glow texture (pure RGBA bytes, no DOM dependency, zero edge seams). */
function createSoftGlowTexture() {
  const data = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  for (let y = 0; y < TEX_SIZE; y++) {
    const ny = ((y + 0.5) / TEX_SIZE) * 2 - 1;
    for (let x = 0; x < TEX_SIZE; x++) {
      const nx = ((x + 0.5) / TEX_SIZE) * 2 - 1;
      const r = Math.hypot(nx, ny);
      let a = 0;
      let core = 0;
      if (r < 1) {
        const fade = 1 - r;
        const smooth = fade * fade * (3 - 2 * fade);
        const halo = Math.exp(-r * r * 4.2) * smooth;
        core = Math.exp(-r * r * 14.0) * smooth;
        a = Math.min(1, halo * 0.82 + core * 0.48);
      }
      const rgb = Math.round(Math.min(1, 0.72 + core * 0.28) * 255);
      const o = (y * TEX_SIZE + x) * 4;
      data[o] = rgb;
      data[o + 1] = rgb;
      data[o + 2] = rgb;
      data[o + 3] = Math.round(a * 255);
    }
  }
  const tex = new THREE.DataTexture(data, TEX_SIZE, TEX_SIZE, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Procedural 64x64 crisp 4-point star-glint texture for tier-3 (+9) sparkles. */
function createSparkleTexture() {
  const data = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  for (let y = 0; y < TEX_SIZE; y++) {
    const ny = ((y + 0.5) / TEX_SIZE) * 2 - 1;
    for (let x = 0; x < TEX_SIZE; x++) {
      const nx = ((x + 0.5) / TEX_SIZE) * 2 - 1;
      const r = Math.hypot(nx, ny);
      let a = 0;
      if (r < 1) {
        const edge = 1 - r;
        const env = edge * edge;
        const ax = Math.abs(nx);
        const ay = Math.abs(ny);
        // Horizontal and vertical razor-clean star rays
        const rayH = Math.exp(-ay * 16.0 - ax * 2.6);
        const rayV = Math.exp(-ax * 16.0 - ay * 2.6);
        // Subtle 45-degree secondary diamond glint
        const dx = Math.abs(nx + ny) * 0.7071;
        const dy = Math.abs(nx - ny) * 0.7071;
        const diag = (Math.exp(-dx * 20.0 - dy * 5.2) + Math.exp(-dy * 20.0 - dx * 5.2)) * 0.34;
        // Hot starlight center
        const center = Math.exp(-r * r * 24.0) * 1.1;
        const halo = Math.exp(-r * r * 6.5) * 0.24;
        a = Math.min(1, (rayH + rayV + diag + center + halo) * env);
      }
      const o = (y * TEX_SIZE + x) * 4;
      data[o] = 255;
      data[o + 1] = 255;
      data[o + 2] = 255;
      data[o + 3] = Math.round(a * 255);
    }
  }
  const tex = new THREE.DataTexture(data, TEX_SIZE, TEX_SIZE, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export function createFlightVFX(ctx) {
  const group = new THREE.Group();
  group.name = 'fly-vfx';
  group.visible = false;
  ctx.scene.add(group);

  // 1. Crisp translucent aerodynamic wind streak ribbons streaming past the rider at speed
  const streakGeo = new THREE.BoxGeometry(0.016, 0.012, 1.0);
  const streakMat = new THREE.MeshBasicMaterial({
    color: 0xf4f9ff,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });
  const streakMesh = new THREE.InstancedMesh(streakGeo, streakMat, STREAK_COUNT);
  streakMesh.name = 'fly-wind-streaks';
  streakMesh.frustumCulled = false;
  streakMesh.castShadow = false;
  streakMesh.receiveShadow = false;
  streakMesh.count = 0;
  streakMesh.visible = false;
  group.add(streakMesh);

  // 2. Soft golden-straw & pale-sky air wisps trailing off flying broom bristle tips (local + remotes)
  const wispGeo = new THREE.OctahedronGeometry(0.055, 0);
  const wispMat = new THREE.MeshBasicMaterial({
    color: 0xffe8b5,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  const wispMesh = new THREE.InstancedMesh(wispGeo, wispMat, WISP_COUNT);
  wispMesh.name = 'fly-tail-wisps';
  wispMesh.frustumCulled = false;
  wispMesh.castShadow = false;
  wispMesh.receiveShadow = false;
  wispMesh.count = 0;
  wispMesh.visible = false;
  group.add(wispMesh);

  // 3. Upgraded broom luminous flight trails & soft bristle aura (tiers 2 & 3, nearest 8 flyers, 1 draw call total)
  const trailGeo = new THREE.PlaneGeometry(1, 1);
  const trailTex = createSoftGlowTexture();
  const trailMat = new THREE.MeshBasicMaterial({
    map: trailTex,
    color: 0xffffff,
    transparent: true,
    opacity: 1,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.FrontSide,
    forceSinglePass: true,
  });
  const trailMesh = new THREE.InstancedMesh(trailGeo, trailMat, MAX_TRAIL_INSTANCES);
  trailMesh.name = 'fly-glow-trails';
  trailMesh.frustumCulled = false;
  trailMesh.castShadow = false;
  trailMesh.receiveShadow = false;
  trailMesh.count = 0;
  trailMesh.visible = false;

  // 4. Upgraded broom starlight sparkles (tier 3 / +9 ONLY, 1 draw call total)
  const sparkleGeo = new THREE.PlaneGeometry(1, 1);
  const sparkleTex = createSparkleTexture();
  const sparkleMat = new THREE.MeshBasicMaterial({
    map: sparkleTex,
    color: 0xffffff,
    transparent: true,
    opacity: 1,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.FrontSide,
    forceSinglePass: true,
  });
  const sparkleMesh = new THREE.InstancedMesh(sparkleGeo, sparkleMat, MAX_SPARKLE_INSTANCES);
  sparkleMesh.name = 'fly-glow-sparkles';
  sparkleMesh.frustumCulled = false;
  sparkleMesh.castShadow = false;
  sparkleMesh.receiveShadow = false;
  sparkleMesh.count = 0;
  sparkleMesh.visible = false;

  // Initialize instanceColor attributes up-front so USE_INSTANCING_COLOR compiles from frame 0
  const _initWhite = new THREE.Color(1, 1, 1);
  trailMesh.setColorAt(0, _initWhite);
  sparkleMesh.setColorAt(0, _initWhite);
  group.add(trailMesh, sparkleMesh);

  const streaks = Array.from({ length: STREAK_COUNT }, (_, i) => ({
    active: false,
    x: 0, y: 0, z: 0,
    vx: 0, vy: 0, vz: 0,
    len: 1.5,
    age: (i / STREAK_COUNT) * 0.45,
    life: 0.45,
  }));

  const wisps = Array.from({ length: WISP_COUNT }, () => ({
    active: false,
    x: 0, y: 0, z: 0,
    vx: 0, vy: 0, vz: 0,
    age: 0,
    life: 0.65,
    scale: 1,
  }));

  // Fixed pool of 8 nearest-camera trail channels (zero per-frame allocations)
  const channels = Array.from({ length: MAX_TRAILS }, () => ({
    inUse: false,
    matched: false,
    key: null,
    wood: 'pine',
    tier: 0,
    lastX: 0, lastY: 0, lastZ: 0,
    auraX: 0, auraY: 0, auraZ: 0,
    hx: 0, hz: -1,
    speed: 0,
    dashing: false,
    trailClock: 0,
    sparkleClock: 0,
    trailCursor: 0,
    sparkleCursor: 0,
    trails: Array.from({ length: TRAIL_SEGS_PER_CHANNEL }, () => ({
      active: false,
      x: 0, y: 0, z: 0,
      vx: 0, vy: 0, vz: 0,
      dx: 0, dy: 0, dz: 1,
      age: 0,
      life: 0.5,
      width: 0.25,
      length: 0.55,
      intensity: 0.6,
      colorHex: 0xffffff,
      coreHex: 0xffffff,
      coreMix: 0,
    })),
    sparkles: Array.from({ length: SPARKLES_PER_CHANNEL }, () => ({
      active: false,
      x: 0, y: 0, z: 0,
      vx: 0, vy: 0, vz: 0,
      age: 0,
      life: 0.7,
      scale: 0.2,
      intensity: 1.2,
      spin: 0,
      spinRate: 0,
      twinklePhase: 0,
      twinkleRate: 12,
      colorHex: 0xffffff,
    })),
  }));

  // Pre-allocated candidate scratch pool for nearest-8 selection (zero GC per frame)
  const candidatePool = Array.from({ length: 64 }, () => ({
    key: null,
    x: 0, y: 0, z: 0,
    vx: 0, vy: 0, vz: 0,
    heading: 0,
    pitch: 0,
    speed: 0,
    dashing: false,
    wood: 'pine',
    tier: 0,
    distSq: 0,
    channelIdx: -1,
  }));
  const nearestOut = [];

  let wispCursor = 0;
  let localWispClock = 0;
  let remoteWispClock = 0;
  let streakClock = 0;
  let activeTrailCount = 0;
  let vfxTime = 0;
  let rngState = 0x9e3779b9;
  let disposed = false;

  const _m = new THREE.Matrix4();
  const _p = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _spinQ = new THREE.Quaternion();
  const _s = new THREE.Vector3();
  const _dir = new THREE.Vector3();
  const _zAxis = new THREE.Vector3(0, 0, 1);
  const _camPos = new THREE.Vector3();
  const _camQ = new THREE.Quaternion();
  const _toCam = new THREE.Vector3();
  const _side = new THREE.Vector3();
  const _norm = new THREE.Vector3();
  const _col = new THREE.Color();
  const _colCore = new THREE.Color();

  /** Deterministic fast PRNG for glow trails & sparkles (repeatable stills at fixed time, zero allocations). */
  function nextRand() {
    rngState = (rngState + 0x6d2b79f5) | 0;
    let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function resetChannelParticles(ch) {
    for (let i = 0; i < TRAIL_SEGS_PER_CHANNEL; i++) ch.trails[i].active = false;
    for (let i = 0; i < SPARKLES_PER_CHANNEL; i++) ch.sparkles[i].active = false;
    ch.trailClock = 0;
    ch.sparkleClock = 0;
    ch.trailCursor = 0;
    ch.sparkleCursor = 0;
  }

  function spawnWisp(x, y, z, vx, vy, vz, scale = 1) {
    const w = wisps[wispCursor];
    wispCursor = (wispCursor + 1) % WISP_COUNT;
    w.active = true;
    w.x = x + (Math.random() - 0.5) * 0.22;
    w.y = y + (Math.random() - 0.5) * 0.16;
    w.z = z + (Math.random() - 0.5) * 0.22;
    w.vx = vx * 0.18 + (Math.random() - 0.5) * 0.8;
    w.vy = vy * 0.15 + (Math.random() - 0.5) * 0.5 + 0.2;
    w.vz = vz * 0.18 + (Math.random() - 0.5) * 0.8;
    w.age = 0;
    w.life = 0.45 + Math.random() * 0.35;
    w.scale = scale * (0.75 + Math.random() * 0.65);
  }

  function spawnStreak(flight) {
    const slot = streaks.find((s) => !s.active) || streaks[0];
    const sp = Math.max(8, flight.speed);
    const vLen = Math.hypot(flight.vx, flight.vz);
    const fx = vLen > 1 ? flight.vx / vLen : Math.cos(flight.heading);
    const fz = vLen > 1 ? flight.vz / vLen : -Math.sin(flight.heading);
    const rx = -fz;
    const rz = fx;
    const angle = Math.random() * Math.PI * 2;
    const radius = 1.9 + Math.random() * 4.4;
    const side = Math.cos(angle) * radius;
    const up = Math.sin(angle) * radius * 0.62 + 0.9;
    const ahead = 4.0 + Math.random() * 7.5;

    slot.active = true;
    slot.x = flight.x + fx * ahead + rx * side;
    slot.y = flight.y + up + flight.vy * 0.14;
    slot.z = flight.z + fz * ahead + rz * side;
    slot.vx = -fx * (sp * 1.25 + 3.5);
    slot.vy = -flight.vy * 0.55;
    slot.vz = -fz * (sp * 1.25 + 3.5);
    slot.len = 0.95 + (sp / 16.5) * 1.65;
    slot.age = 0;
    slot.life = 0.24 + Math.random() * 0.18;
  }

  function spawnTrailPlume(ch, cand, look, tierSpec) {
    const seg = ch.trails[ch.trailCursor];
    ch.trailCursor = (ch.trailCursor + 1) % TRAIL_SEGS_PER_CHANNEL;

    const hx = Math.cos(cand.heading);
    const hz = -Math.sin(cand.heading);
    const rx = -hz;
    const rz = hx;
    const tipDist = look.shape.bristleEndZ - 0.08;
    const pitchDrop = Math.sin(cand.pitch) * tipDist;
    const jitterSide = (nextRand() - 0.5) * look.shape.bristleRadius * 0.75;
    const jitterUp = (nextRand() - 0.5) * look.shape.bristleRadius * 0.62;
    const speed = Math.max(0, cand.speed);
    const backSpeed = Math.max(1.2, speed * 0.34);

    seg.active = true;
    seg.x = cand.x - hx * tipDist + rx * jitterSide;
    seg.y = cand.y + 0.68 - pitchDrop + jitterUp;
    seg.z = cand.z - hz * tipDist + rz * jitterSide;
    seg.vx = -hx * backSpeed + rx * (nextRand() - 0.5) * 0.35;
    seg.vy = -(cand.vy || 0) * 0.20 + (nextRand() - 0.5) * 0.25 + 0.08;
    seg.vz = -hz * backSpeed + rz * (nextRand() - 0.5) * 0.35;
    seg.dx = -hx;
    seg.dy = -Math.sin(cand.pitch) * 0.4;
    seg.dz = -hz;
    seg.age = 0;
    const dashMul = cand.dashing ? 1.22 : 1.0;
    seg.life = tierSpec.trailLife * (0.85 + nextRand() * 0.30);
    seg.width = tierSpec.trailWidth * (0.82 + nextRand() * 0.38) * (cand.dashing ? 1.12 : 1.0);
    seg.length = tierSpec.trailLength * (0.55 + Math.min(1.25, speed / 11.2) * 0.65) * dashMul;
    seg.intensity = tierSpec.trailIntensity * (cand.dashing ? 1.18 : 1.0);
    seg.colorHex = look.glow.trail;
    seg.coreHex = look.glow.core;
    seg.coreMix = cand.tier >= 3 ? 0.28 : 0.10;
  }

  function spawnSparkle(ch, cand, look, tierSpec) {
    const sp = ch.sparkles[ch.sparkleCursor];
    ch.sparkleCursor = (ch.sparkleCursor + 1) % SPARKLES_PER_CHANNEL;

    const hx = Math.cos(cand.heading);
    const hz = -Math.sin(cand.heading);
    const rx = -hz;
    const rz = hx;
    const span = look.shape.bristleEndZ - 0.72;
    const along = 0.78 + nextRand() * span;
    const pitchDrop = Math.sin(cand.pitch) * along;
    const rad = look.shape.bristleRadius * (0.75 + nextRand() * 1.15);
    const ang = nextRand() * Math.PI * 2;
    const backSpeed = Math.max(1.0, Math.max(0, cand.speed) * 0.34);

    sp.active = true;
    sp.x = cand.x - hx * along + rx * Math.cos(ang) * rad;
    sp.y = cand.y + 0.69 - pitchDrop + Math.sin(ang) * rad * 0.92;
    sp.z = cand.z - hz * along + rz * Math.cos(ang) * rad;
    sp.vx = -hx * (backSpeed * (0.75 + nextRand() * 0.55)) + rx * Math.cos(ang) * (0.45 + nextRand() * 0.65);
    sp.vy = -(cand.vy || 0) * 0.14 + Math.sin(ang) * 0.48 + 0.22 + nextRand() * 0.38;
    sp.vz = -hz * (backSpeed * (0.75 + nextRand() * 0.55)) + rz * Math.cos(ang) * (0.45 + nextRand() * 0.65);
    sp.age = 0;
    sp.life = tierSpec.sparkleLife * (0.68 + nextRand() * 0.64);
    sp.scale = tierSpec.sparkleScale * (0.65 + nextRand() * 0.85) * (cand.dashing ? 1.18 : 1.0);
    sp.intensity = tierSpec.sparkleIntensity * (cand.dashing ? 1.15 : 1.0);
    sp.spin = nextRand() * Math.PI;
    sp.spinRate = (nextRand() - 0.5) * 4.5;
    sp.twinklePhase = nextRand() * Math.PI * 2;
    sp.twinkleRate = 11.0 + nextRand() * 9.0;
    // Mix incandescent starlight-core and wood's saturated glow colour for sparkle depth
    sp.colorHex = nextRand() < 0.62 ? look.glow.sparkle : look.glow.color;
  }

  function pushCandidate(count, key, x, y, z, vx, vy, vz, heading, pitch, speed, dashing, skin) {
    if (!skin) return count;
    const cleaned = cleanSkin(skin);
    const tier = glowTier(cleaned.level);
    if (tier < 2) return count;
    let slot = candidatePool[count];
    if (!slot) {
      slot = { key: null, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, heading: 0, pitch: 0, speed: 0, dashing: false, wood: 'pine', tier: 0, distSq: 0, channelIdx: -1 };
      candidatePool.push(slot);
    }
    slot.key = key;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.heading = heading;
    slot.pitch = pitch;
    slot.speed = speed;
    slot.dashing = dashing;
    slot.wood = cleaned.wood;
    slot.tier = tier;
    slot.channelIdx = -1;
    return count + 1;
  }

  /** Write a camera-facing billboard matrix into `_m` without allocations. */
  function composeBillboard(px, py, pz, sx, sy, spinRad) {
    _p.set(px, py, pz);
    if (spinRad !== 0) {
      _spinQ.setFromAxisAngle(_zAxis, spinRad);
      _q.copy(_camQ).multiply(_spinQ);
    } else {
      _q.copy(_camQ);
    }
    _s.set(sx, sy, 1);
    _m.compose(_p, _q, _s);
  }

  /** Write a cylindrical velocity-aligned billboard matrix (quad Y along `_dir`, facing camera) into `_m`. */
  function composeTrailBillboard(px, py, pz, dx, dy, dz, width, length) {
    _dir.set(dx, dy, dz);
    const dLen = _dir.length();
    if (dLen < 1e-4) {
      composeBillboard(px, py, pz, width, width, 0);
      return;
    }
    _dir.divideScalar(dLen);
    _toCam.set(_camPos.x - px, _camPos.y - py, _camPos.z - pz);
    const cLenSq = _toCam.lengthSq();
    if (cLenSq < 1e-6) {
      composeBillboard(px, py, pz, width, width, 0);
      return;
    }
    _toCam.multiplyScalar(1 / Math.sqrt(cLenSq));
    _side.crossVectors(_dir, _toCam);
    const sLenSq = _side.lengthSq();
    if (sLenSq < 1e-4) {
      composeBillboard(px, py, pz, width, width, 0);
      return;
    }
    _side.multiplyScalar(1 / Math.sqrt(sLenSq));
    _norm.crossVectors(_side, _dir).normalize();

    const te = _m.elements;
    te[0] = _side.x * width;
    te[1] = _side.y * width;
    te[2] = _side.z * width;
    te[3] = 0;
    te[4] = _dir.x * length;
    te[5] = _dir.y * length;
    te[6] = _dir.z * length;
    te[7] = 0;
    te[8] = _norm.x;
    te[9] = _norm.y;
    te[10] = _norm.z;
    te[11] = 0;
    te[12] = px;
    te[13] = py;
    te[14] = pz;
    te[15] = 1;
  }

  /**
   * Update wind streaks (local), tail wisps (local + remotes), and upgraded trails & sparkles (nearest 8 tier 2+ flyers).
   * Calling with the four original arguments behaves identically to before (0 trail/sparkle draw calls).
   */
  function update(dt, localFlight, isLocalFlying, remoteFlyers = [], localSkin = null) {
    if (disposed) return;
    const safeDt = Math.min(0.05, Math.max(0, dt || 0));
    vfxTime += safeDt;
    const night = typeof ctx.nightFactor === 'function' ? (ctx.nightFactor() || 0) : (Number(ctx.nightFactor) || 0);

    // Emit streaks when local rider is flying at speed
    if (isLocalFlying && localFlight && !localFlight.grounded && localFlight.speed > 4.2) {
      const rate = localFlight.dashing ? 68 : 20 + ((localFlight.speed - 4.2) / 12) * 34;
      streakClock += safeDt * rate;
      while (streakClock >= 1) {
        streakClock -= 1;
        spawnStreak(localFlight);
      }
    } else {
      streakClock = 0;
    }

    // Emit bristle tail wisps for local rider
    if (isLocalFlying && localFlight && !localFlight.grounded && localFlight.speed > 1.8) {
      const rate = localFlight.dashing ? 34 : 14 + (localFlight.speed / 12) * 12;
      localWispClock += safeDt * rate;
      const hx = Math.cos(localFlight.heading);
      const hz = -Math.sin(localFlight.heading);
      while (localWispClock >= 1) {
        localWispClock -= 1;
        spawnWisp(
          localFlight.x - hx * 1.56,
          localFlight.y + 0.68 - Math.sin(localFlight.pitch) * 1.35,
          localFlight.z - hz * 1.56,
          -localFlight.vx, -localFlight.vy, -localFlight.vz,
          localFlight.dashing ? 1.25 : 0.95,
        );
      }
    } else {
      localWispClock = 0;
    }

    // Emit bristle tail wisps for visible remote riders so they catch the eye across campus
    if (remoteFlyers.length > 0) {
      remoteWispClock += safeDt * 18;
      while (remoteWispClock >= 1) {
        remoteWispClock -= 1;
        const rf = remoteFlyers[Math.floor(Math.random() * remoteFlyers.length)];
        if (rf && rf.speed > 1.5) {
          const hx = Math.cos(rf.heading);
          const hz = -Math.sin(rf.heading);
          spawnWisp(
            rf.x - hx * 1.52,
            rf.y + 0.68,
            rf.z - hz * 1.52,
            -hx * rf.speed, -(rf.vy || 0), -hz * rf.speed,
            0.9,
          );
        }
      }
    } else {
      remoteWispClock = 0;
    }

    // Update wind streaks instances
    let sCount = 0;
    const streakAlpha = isLocalFlying && localFlight
      ? Math.min(0.42, 0.14 + (localFlight.speed / 16.5) * 0.20 + (localFlight.dashing ? 0.08 : 0))
      : 0.26;
    streakMat.opacity = streakAlpha * (1 - night * 0.25);

    for (let i = 0; i < STREAK_COUNT; i++) {
      const s = streaks[i];
      if (!s.active) continue;
      s.age += safeDt;
      if (s.age >= s.life) {
        s.active = false;
        continue;
      }
      s.x += s.vx * safeDt;
      s.y += s.vy * safeDt;
      s.z += s.vz * safeDt;

      const u = s.age / s.life;
      const env = Math.sin(u * Math.PI);
      _p.set(s.x, s.y, s.z);
      _dir.set(s.vx, s.vy, s.vz);
      const vLen = _dir.length();
      if (vLen > 1e-4) {
        _dir.divideScalar(vLen);
        _q.setFromUnitVectors(_zAxis, _dir);
      } else {
        _q.identity();
      }
      _s.set(0.65 + env * 0.7, 0.65 + env * 0.7, s.len * (0.45 + env * 0.75));
      _m.compose(_p, _q, _s);
      streakMesh.setMatrixAt(sCount++, _m);
    }
    streakMesh.count = sCount;
    streakMesh.visible = sCount > 0;
    if (sCount > 0) streakMesh.instanceMatrix.needsUpdate = true;

    // Update tail wisp instances
    let wCount = 0;
    wispMat.opacity = 0.52 + night * 0.22;
    for (let i = 0; i < WISP_COUNT; i++) {
      const w = wisps[i];
      if (!w.active) continue;
      w.age += safeDt;
      if (w.age >= w.life) {
        w.active = false;
        continue;
      }
      w.x += w.vx * safeDt;
      w.y += w.vy * safeDt;
      w.z += w.vz * safeDt;
      const u = w.age / w.life;
      const sc = w.scale * (1 - u) * (0.65 + 0.55 * Math.sin(u * Math.PI));
      _p.set(w.x, w.y, w.z);
      _q.setFromAxisAngle(_zAxis, w.age * 4.5 + i);
      _s.set(sc, sc, sc * 1.6);
      _m.compose(_p, _q, _s);
      wispMesh.setMatrixAt(wCount++, _m);
    }
    wispMesh.count = wCount;
    wispMesh.visible = wCount > 0;
    if (wCount > 0) wispMesh.instanceMatrix.needsUpdate = true;

    // ---- Upgraded broom glow trails (tiers 2 & 3) and starlight sparkles (tier 3) ----
    // Gather flying tier 2+ candidates (only while airborne)
    let candCount = 0;
    if (isLocalFlying && localFlight && !localFlight.grounded && localSkin) {
      candCount = pushCandidate(
        candCount, 'local',
        localFlight.x, localFlight.y, localFlight.z,
        localFlight.vx || 0, localFlight.vy || 0, localFlight.vz || 0,
        localFlight.heading || 0, localFlight.pitch || 0,
        localFlight.speed || 0, Boolean(localFlight.dashing),
        localSkin,
      );
    }
    for (let i = 0; i < remoteFlyers.length; i++) {
      const rf = remoteFlyers[i];
      if (!rf || rf.grounded || !rf.skin) continue;
      const key = rf.id !== undefined && rf.id !== null ? rf.id : null;
      const hx = Math.cos(rf.heading || 0);
      const hz = -Math.sin(rf.heading || 0);
      const sp = rf.speed || 0;
      candCount = pushCandidate(
        candCount, key,
        rf.x, rf.y, rf.z,
        hx * sp, rf.vy || 0, hz * sp,
        rf.heading || 0, rf.pitch || 0,
        sp, Boolean(rf.dashing || sp > 13.0),
        rf.skin,
      );
    }

    // Read camera pose for nearest-8 distance sorting and billboarding
    if (ctx.camera) {
      ctx.camera.getWorldPosition(_camPos);
      ctx.camera.getWorldQuaternion(_camQ);
    } else if (localFlight) {
      _camPos.set(localFlight.x, localFlight.y + 2, localFlight.z + 6);
      _camQ.identity();
    } else {
      _camPos.set(0, 2, 6);
      _camQ.identity();
    }

    // Select up to 8 nearest tier 2+ flying brooms to the camera
    selectNearestTrailFlyers(candidatePool, candCount, _camPos.x, _camPos.y, _camPos.z, MAX_TRAILS, nearestOut);

    for (let i = 0; i < MAX_TRAILS; i++) channels[i].matched = false;

    // Pass 1: match candidates to existing channels by explicit id key first
    for (let i = 0; i < nearestOut.length; i++) {
      const c = nearestOut[i];
      if (c.key === null) continue;
      for (let j = 0; j < MAX_TRAILS; j++) {
        const ch = channels[j];
        if (ch.inUse && !ch.matched && ch.key === c.key) {
          ch.matched = true;
          c.channelIdx = j;
          break;
        }
      }
    }
    // Pass 2: match keyless remote candidates by closest spatial proximity with matching wood
    for (let i = 0; i < nearestOut.length; i++) {
      const c = nearestOut[i];
      if (c.channelIdx >= 0) continue;
      let bestJ = -1;
      let bestD2 = 36; // within 6 m between frames
      for (let j = 0; j < MAX_TRAILS; j++) {
        const ch = channels[j];
        if (!ch.inUse || ch.matched || ch.key !== null || ch.wood !== c.wood) continue;
        const dx = ch.lastX - c.x;
        const dy = ch.lastY - c.y;
        const dz = ch.lastZ - c.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestJ = j;
        }
      }
      if (bestJ >= 0) {
        channels[bestJ].matched = true;
        c.channelIdx = bestJ;
      }
    }
    // Pass 3: claim free or evicted channels for remaining top-8 candidates
    for (let i = 0; i < nearestOut.length; i++) {
      const c = nearestOut[i];
      if (c.channelIdx >= 0) continue;
      let pick = -1;
      for (let j = 0; j < MAX_TRAILS; j++) {
        if (!channels[j].inUse) { pick = j; break; }
      }
      if (pick < 0) {
        for (let j = 0; j < MAX_TRAILS; j++) {
          if (!channels[j].matched) { pick = j; break; }
        }
      }
      if (pick >= 0) {
        const ch = channels[pick];
        resetChannelParticles(ch);
        ch.inUse = true;
        ch.matched = true;
        ch.key = c.key;
        ch.wood = c.wood;
        ch.tier = c.tier;
        c.channelIdx = pick;
      }
    }

    // Emit new trail plumes & sparkles for each matched top-8 flyer
    for (let i = 0; i < nearestOut.length; i++) {
      const c = nearestOut[i];
      if (c.channelIdx < 0) continue;
      const ch = channels[c.channelIdx];
      const look = WOOD_LOOKS[c.wood] || WOOD_LOOKS.pine;
      const tierSpec = GLOW_TIERS[c.tier];
      if (ch.wood !== c.wood) {
        resetChannelParticles(ch);
        ch.wood = c.wood;
      }
      ch.tier = c.tier;
      ch.key = c.key;
      ch.lastX = c.x;
      ch.lastY = c.y;
      ch.lastZ = c.z;
      ch.speed = c.speed;
      ch.dashing = c.dashing;
      ch.hx = Math.cos(c.heading);
      ch.hz = -Math.sin(c.heading);
      const auraDist = look.shape.bristleCenterZ + 0.08;
      ch.auraX = c.x - ch.hx * auraDist;
      ch.auraY = c.y + 0.69 - Math.sin(c.pitch) * auraDist;
      ch.auraZ = c.z - ch.hz * auraDist;

      // Trail emission while moving (plus gentle ambient wisps when hovering at tier 3)
      if (c.speed > 1.2 || c.tier >= 3) {
        const speedScale = c.speed > 1.2 ? (0.55 + Math.min(1.4, c.speed / 11.2) * 0.65) : 0.35;
        ch.trailClock += safeDt * tierSpec.trailRate * speedScale * (c.dashing ? 1.25 : 1.0);
        let emitted = 0;
        while (ch.trailClock >= 1 && emitted < 4) {
          ch.trailClock -= 1;
          spawnTrailPlume(ch, c, look, tierSpec);
          emitted++;
        }
        if (ch.trailClock > 4) ch.trailClock = 0;
      }

      // Starlight sparkle emission: tier 3 (+9) ONLY
      if (c.tier >= 3) {
        const spScale = 0.55 + Math.min(1.3, c.speed / 11.2) * 0.65;
        ch.sparkleClock += safeDt * tierSpec.sparkleRate * spScale * (c.dashing ? 1.2 : 1.0);
        let emitted = 0;
        while (ch.sparkleClock >= 1 && emitted < 4) {
          ch.sparkleClock -= 1;
          spawnSparkle(ch, c, look, tierSpec);
          emitted++;
        }
        if (ch.sparkleClock > 4) ch.sparkleClock = 0;
      }
    }

    // Radiance balance: slightly punchier additive brightness in daylight so trails read clearly over bright sky,
    // gracefully balanced at dusk and night so hues stay vivid without clipping white.
    const trailLightGain = 1.24 - night * 0.28;
    const sparkleLightGain = 1.32 - night * 0.24;

    let tCount = 0;
    let spCount = 0;
    activeTrailCount = 0;

    for (let j = 0; j < MAX_TRAILS; j++) {
      const ch = channels[j];
      if (!ch.inUse) continue;
      let hasAny = false;

      // Soft additive fake-bloom aura anchored around the glowing bristles for currently flying matched channels
      if (ch.matched && ch.tier >= 2) {
        const look = WOOD_LOOKS[ch.wood] || WOOD_LOOKS.pine;
        const tierSpec = GLOW_TIERS[ch.tier];
        const pulse = 0.92 + 0.08 * Math.sin(vfxTime * 5.2 + j * 1.7);
        const auraGain = tierSpec.auraIntensity * pulse * (1.08 - night * 0.14);

        // Outer soft coloured halo
        const outerR = tierSpec.auraScale * (0.95 + look.shape.bristleRadius * 1.65);
        composeBillboard(ch.auraX, ch.auraY, ch.auraZ, outerR, outerR, 0);
        trailMesh.setMatrixAt(tCount, _m);
        _col.setHex(look.glow.color).multiplyScalar(auraGain * 0.72);
        trailMesh.setColorAt(tCount, _col);
        tCount++;
        hasAny = true;

        // Tier 3 (+9) adds an incandescent inner core halo right over the glowing bristle tips
        if (ch.tier >= 3) {
          const innerR = outerR * 0.56;
          const tipShift = 0.18;
          composeBillboard(ch.auraX - ch.hx * tipShift, ch.auraY - 0.01, ch.auraZ - ch.hz * tipShift, innerR, innerR, 0);
          trailMesh.setMatrixAt(tCount, _m);
          _col.setHex(look.glow.core).multiplyScalar(auraGain * 0.68);
          trailMesh.setColorAt(tCount, _col);
          tCount++;
        }
      }

      // Update & render luminous trail plumes
      const tr = ch.trails;
      for (let i = 0; i < TRAIL_SEGS_PER_CHANNEL; i++) {
        const seg = tr[i];
        if (!seg.active) continue;
        seg.age += safeDt;
        if (seg.age >= seg.life) {
          seg.active = false;
          continue;
        }
        seg.x += seg.vx * safeDt;
        seg.y += seg.vy * safeDt;
        seg.z += seg.vz * safeDt;

        const u = seg.age / seg.life;
        // Smooth fade-in near bristles, graceful comet taper along tail
        const fadeIn = u < 0.12 ? u / 0.12 : 1;
        const fadeOut = (1 - u) * (1 - u);
        const alpha = fadeIn * fadeOut * seg.intensity * trailLightGain;
        const w = seg.width * (0.72 + u * 0.55) * (1 - u * 0.35);
        const l = seg.length * (0.65 + Math.sin(u * Math.PI) * 0.55);

        composeTrailBillboard(seg.x, seg.y, seg.z, seg.dx, seg.dy, seg.dz, w, l);
        trailMesh.setMatrixAt(tCount, _m);
        _col.setHex(seg.colorHex);
        if (seg.coreMix > 0 && u < 0.5) {
          _colCore.setHex(seg.coreHex);
          _col.lerp(_colCore, seg.coreMix * (1 - u * 2));
        }
        _col.multiplyScalar(alpha);
        trailMesh.setColorAt(tCount, _col);
        tCount++;
        hasAny = true;
      }

      // Update & render tier-3 starlight sparkles
      const sps = ch.sparkles;
      for (let i = 0; i < SPARKLES_PER_CHANNEL; i++) {
        const sp = sps[i];
        if (!sp.active) continue;
        sp.age += safeDt;
        if (sp.age >= sp.life) {
          sp.active = false;
          continue;
        }
        sp.x += sp.vx * safeDt;
        sp.y += sp.vy * safeDt;
        sp.z += sp.vz * safeDt;
        sp.spin += sp.spinRate * safeDt;

        const u = sp.age / sp.life;
        const env = u < 0.16 ? u / 0.16 : (1 - u) / 0.84;
        const tw = Math.sin(sp.twinklePhase + sp.age * sp.twinkleRate);
        const twinkle = 0.32 + 0.68 * (tw * tw);
        const sc = sp.scale * (0.45 + 0.75 * env) * (0.75 + 0.35 * twinkle);
        const alpha = env * twinkle * sp.intensity * sparkleLightGain;

        composeBillboard(sp.x, sp.y, sp.z, sc, sc, sp.spin);
        sparkleMesh.setMatrixAt(spCount, _m);
        _col.setHex(sp.colorHex).multiplyScalar(alpha);
        sparkleMesh.setColorAt(spCount, _col);
        spCount++;
        hasAny = true;
      }

      if (hasAny) activeTrailCount++;
      else if (!ch.matched) ch.inUse = false;
    }

    trailMesh.count = tCount;
    trailMesh.visible = tCount > 0;
    if (tCount > 0) {
      trailMesh.instanceMatrix.needsUpdate = true;
      if (trailMesh.instanceColor) trailMesh.instanceColor.needsUpdate = true;
    }

    sparkleMesh.count = spCount;
    sparkleMesh.visible = spCount > 0;
    if (spCount > 0) {
      sparkleMesh.instanceMatrix.needsUpdate = true;
      if (sparkleMesh.instanceColor) sparkleMesh.instanceColor.needsUpdate = true;
    }

    group.visible = sCount > 0 || wCount > 0 || tCount > 0 || spCount > 0;
  }

  function clear() {
    for (const s of streaks) s.active = false;
    for (const w of wisps) w.active = false;
    for (let j = 0; j < MAX_TRAILS; j++) {
      resetChannelParticles(channels[j]);
      channels[j].inUse = false;
      channels[j].matched = false;
      channels[j].key = null;
    }
    activeTrailCount = 0;
    streakMesh.count = 0;
    streakMesh.visible = false;
    wispMesh.count = 0;
    wispMesh.visible = false;
    trailMesh.count = 0;
    trailMesh.visible = false;
    sparkleMesh.count = 0;
    sparkleMesh.visible = false;
    group.visible = false;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    clear();
    ctx.scene.remove(group);
    streakGeo.dispose();
    streakMat.dispose();
    wispGeo.dispose();
    wispMat.dispose();
    trailGeo.dispose();
    trailTex.dispose();
    trailMat.dispose();
    sparkleGeo.dispose();
    sparkleTex.dispose();
    sparkleMat.dispose();
  }

  return {
    update,
    clear,
    dispose,
    get counts() {
      return {
        streaks: streakMesh.count,
        wisps: wispMesh.count,
        trails: trailMesh.count,
        sparkles: sparkleMesh.count,
        activeTrails: activeTrailCount,
      };
    },
  };
}
