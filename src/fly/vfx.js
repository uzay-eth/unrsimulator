// Instanced flight wind streaks & broom tail slipstream motes (src/fly).
// Exactly 2 draw calls while active, 0 draw calls when hidden (no one flying).
import * as THREE from 'three';

const STREAK_COUNT = 44;
const WISP_COUNT = 48;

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
  let wispCursor = 0;
  let localWispClock = 0;
  let remoteWispClock = 0;
  let streakClock = 0;
  let disposed = false;

  const _m = new THREE.Matrix4();
  const _p = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _s = new THREE.Vector3();
  const _dir = new THREE.Vector3();
  const _zAxis = new THREE.Vector3(0, 0, 1);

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
    // Spawn in a clean peripheral cylinder around the rider (never clipping right into the camera lens)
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

  /**
   * Update wind streaks (for local rider) and bristle tail wisps (for local + visible remote riders).
   */
  function update(dt, localFlight, isLocalFlying, remoteFlyers = []) {
    if (disposed) return;
    const safeDt = Math.min(0.05, Math.max(0, dt || 0));
    const night = ctx.nightFactor?.() || 0;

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

    group.visible = sCount > 0 || wCount > 0;
  }

  function clear() {
    for (const s of streaks) s.active = false;
    for (const w of wisps) w.active = false;
    streakMesh.count = 0;
    streakMesh.visible = false;
    wispMesh.count = 0;
    wispMesh.visible = false;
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
  }

  return {
    update,
    clear,
    dispose,
    get counts() { return { streaks: streakMesh.count, wisps: wispMesh.count }; },
  };
}
