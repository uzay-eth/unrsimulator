// Speed-reactive, banking broom flight camera modifier (src/fly).
// Runs after FollowCamera.update() while flying, and eases cleanly back to default on dismount.
import * as THREE from 'three';
import { FLY, wrapAngle, flightLookYaw } from './physics.js';

const WORLD_UP = new THREE.Vector3(0, 1, 0);

function damp(cur, target, rate, dt) {
  return target + (cur - target) * Math.exp(-rate * dt);
}

export function createFlightCamera(engine) {
  let extraDist = 0;
  let curFovOffset = 0;
  let camRoll = 0;
  let lookAheadY = 0;
  let sideOffset = 0;
  let pitchBias = 0;
  let active = false;

  const _fwd = new THREE.Vector3();
  const _right = new THREE.Vector3();
  const _up = new THREE.Vector3();
  const _lookAt = new THREE.Vector3();
  const _pos = new THREE.Vector3();
  const _rayDir = new THREE.Vector3();

  function baseFov() {
    return engine.camera.aspect < 1 ? 72 : 60;
  }

  function applyFov(offset) {
    const target = baseFov() + offset;
    if (Math.abs(engine.camera.fov - target) > 0.02) {
      engine.camera.fov = target;
      engine.camera.updateProjectionMatrix();
    }
  }

  function update(dt, flight, isFlying, dragLook = false) {
    const follow = engine.follow;
    const cam = engine.camera;
    if (!follow || !cam || follow.fixed) {
      if (active) {
        cam.up.copy(WORLD_UP);
        applyFov(0);
        active = false;
      }
      return;
    }

    const safeDt = Math.min(0.05, Math.max(0.001, dt || 0.016));

    if (!isFlying) {
      if (!active) return;
      extraDist = damp(extraDist, 0, 6.5, safeDt);
      curFovOffset = damp(curFovOffset, 0, 6.5, safeDt);
      camRoll = damp(camRoll, 0, 8.0, safeDt);
      lookAheadY = damp(lookAheadY, 0, 6.5, safeDt);
      sideOffset = damp(sideOffset, 0, 6.5, safeDt);
      pitchBias = damp(pitchBias, 0, 6.5, safeDt);
      applyFov(curFovOffset);
      if (Math.abs(camRoll) > 0.002) {
        cam.getWorldDirection(_fwd);
        _right.crossVectors(_fwd, WORLD_UP).normalize();
        cam.up.copy(WORLD_UP).multiplyScalar(Math.cos(camRoll)).addScaledVector(_right, -Math.sin(camRoll)).normalize();
        cam.lookAt(follow.target);
      } else {
        cam.up.copy(WORLD_UP);
      }
      if (
        Math.abs(extraDist) < 0.02
        && Math.abs(curFovOffset) < 0.05
        && Math.abs(camRoll) < 0.002
        && Math.abs(sideOffset) < 0.02
        && Math.abs(pitchBias) < 0.002
      ) {
        cam.up.copy(WORLD_UP);
        applyFov(0);
        extraDist = 0;
        curFovOffset = 0;
        camRoll = 0;
        lookAheadY = 0;
        sideOffset = 0;
        pitchBias = 0;
        active = false;
      }
      return;
    }

    active = true;
    const speedFrac = Math.min(1, flight.speed / FLY.DASH_SPEED);
    const cruiseFrac = Math.min(1, flight.speed / FLY.CRUISE_SPEED);
    const isPortrait = cam.aspect < 1;

    // Smooth auto-follow behind broom heading while airborne (when user is not manually orbiting).
    // A right-drag owns the orbit: do not pull the camera back behind the broom while it is held.
    const idleLook = performance.now() - (engine.input?.lastLookTime ?? -1e9) > 1300;
    if (!dragLook && !follow.classic && idleLook && flight.speed > 1.2) {
      const rate = (1.6 + cruiseFrac * 1.1) * Math.min(1, flight.speed / 6);
      follow.yaw = wrapAngle(follow.yaw + wrapAngle(flight.heading - follow.yaw) * (1 - Math.exp(-rate * safeDt)));
    }

    // Tight, heroic flight framing: close enough to read the seated crouch & full wooden broom shaft
    // in hover, cruise, and dash, with dynamic FOV rush instead of distant zoom-out.
    // Adventurer classic camera starts at wantDist=14, pitch=0.72 (high MMORPG overview); ease it
    // down into the same readable flight chase range while flying, and restore smoothly on dismount.
    const classicPull = follow.classic ? -Math.max(0, Math.min(7.5, follow.wantDist - 6.5)) : 0;
    const targetExtra = classicPull + (flight.grounded
      ? -1.35
      : -1.15 + cruiseFrac * 0.55 + (flight.dashing ? 0.55 : 0));
    const targetFov = flight.grounded ? 0 : cruiseFrac * 3.8 + (flight.dashing ? 5.2 : 0);
    const targetRoll = flight.grounded ? 0 : Math.max(-0.16, Math.min(0.16, flight.bank * 0.24));
    const targetLookY = flight.grounded ? -0.18 : -0.14 + Math.max(-0.8, Math.min(0.8, flight.vy * 0.05));

    // Gentle right-shoulder 3/4 offset so the forward broom shaft, hands, bent knees & twig tail
    // separate unmistakably in silhouette rather than hiding behind the rider's back (both classic & realm).
    const baseSide = isPortrait ? 1.18 : 1.56;
    const targetSide = flight.grounded
      ? baseSide * 0.94
      : baseSide + cruiseFrac * 0.16 - flight.bank * 0.90;
    const targetPitchBias = follow.classic
      ? Math.max(0.11, Math.min(0.50, follow.pitch - 0.21))
      : (flight.grounded ? 0.11 : 0.13);

    extraDist = damp(extraDist, targetExtra, 4.5, safeDt);
    curFovOffset = damp(curFovOffset, targetFov, 4.5, safeDt);
    camRoll = damp(camRoll, targetRoll, 7.2, safeDt);
    lookAheadY = damp(lookAheadY, targetLookY, 5.5, safeDt);
    sideOffset = damp(sideOffset, targetSide, 5.0, safeDt);
    pitchBias = damp(pitchBias, targetPitchBias, 5.0, safeDt);

    applyFov(curFovOffset);

    // Recompute collision-safe orbit position along the exact offset ray from rider to camera
    const wantD = Math.max(2.6, Math.min(follow.classic ? 44 : 32, follow.wantDist + extraDist));
    const fx = Math.cos(follow.yaw);
    const fz = -Math.sin(follow.yaw);
    const rx = -fz; // camera screen-right unit vector
    const rz = fx;
    const effPitch = Math.max(0.05, follow.pitch - pitchBias);
    const cp = Math.cos(effPitch);
    const sp = Math.sin(effPitch);
    const lat = sideOffset * Math.min(1.15, wantD / 5.4);

    // Vector from follow.target to desired camera position
    const wantOffX = -fx * cp * wantD + rx * lat;
    const wantOffY = sp * wantD;
    const wantOffZ = -fz * cp * wantD + rz * lat;
    const totalRayLen = Math.hypot(wantOffX, wantOffY, wantOffZ);
    _rayDir.set(wantOffX, wantOffY, wantOffZ).multiplyScalar(1 / Math.max(totalRayLen, 1e-4));

    let allowed = totalRayLen;
    const step = 0.35;
    for (let d = step; ; d = Math.min(totalRayLen, d + step)) {
      const px = follow.target.x + _rayDir.x * d;
      const py = follow.target.y + _rayDir.y * d;
      const pz = follow.target.z + _rayDir.z * d;
      if (engine.collision.solidAt(px, py, pz) || py < engine.ctx.heightAt(px, pz) + 0.4) {
        allowed = Math.max(0.8, d - step - 0.3);
        break;
      }
      if (d >= totalRayLen) break;
    }

    follow.curDist = allowed < follow.curDist
      ? allowed
      : follow.curDist + (allowed - follow.curDist) * (1 - Math.exp(-4.5 * safeDt));

    const d = Math.min(totalRayLen, follow.curDist);
    _pos.set(
      follow.target.x + _rayDir.x * d,
      follow.target.y + _rayDir.y * d,
      follow.target.z + _rayDir.z * d,
    );
    const minY = engine.ctx.heightAt(_pos.x, _pos.z) + 0.45;
    if (_pos.y < minY) _pos.y = minY;

    // Look slightly forward. A right-drag looks along the orbit yaw (the same turn as on foot);
    // with the button up, the view leads along the broom's nose.
    const lead = flight.grounded ? 0.35 : 0.55 + speedFrac * 0.85;
    const lookYaw = flightLookYaw(follow.yaw, flight.heading, dragLook);
    _lookAt.set(
      follow.target.x + Math.cos(lookYaw) * lead + rx * (lat * 0.14),
      follow.target.y + lookAheadY,
      follow.target.z - Math.sin(lookYaw) * lead + rz * (lat * 0.14),
    );

    // Bank camera horizon slightly into turns
    _fwd.copy(_lookAt).sub(_pos).normalize();
    _right.crossVectors(_fwd, WORLD_UP).normalize();
    _up.copy(WORLD_UP).multiplyScalar(Math.cos(camRoll)).addScaledVector(_right, -Math.sin(camRoll)).normalize();

    cam.position.copy(_pos);
    cam.up.copy(_up);
    cam.lookAt(_lookAt);
  }

  function reset() {
    extraDist = 0;
    curFovOffset = 0;
    camRoll = 0;
    lookAheadY = 0;
    sideOffset = 0;
    pitchBias = 0;
    active = false;
    if (engine.camera) {
      engine.camera.up.copy(WORLD_UP);
      applyFov(0);
    }
  }

  return { update, reset, get active() { return active; } };
}
