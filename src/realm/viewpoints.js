// Shared fixed viewpoints and genre camera specification for the Realm style proof.
// All coordinates are in the repo's real local metric frame (docs/WORLD-FORMAT.md).

import * as THREE from 'three';

export const PLAYER_START = {
  x: 142.5,
  z: 514.0,
  // Facing south-southeast along the real Quad axis directly toward Morrill Hall [159.1, 597.7]
  heading: Math.atan2(-(597.7 - 514.0), 159.1 - 142.5),
};

export const CAMERA_SPECS = {
  // Current UNR Simulator follow camera (src/player/camera.js)
  current: {
    dist: 6.5,
    pitch: 0.32,
    targetLift: 1.45,
    lookLift: 0.15,
    fovDesktop: 60,
    fovMobile: 72,
  },
  // Classic early-2000s MMORPG high follow camera: higher, further back, narrower FOV
  // Framed so the character stands cleanly above the quick bar while Morrill Hall's full bell cupola & sky stay visible
  realm: {
    dist: 14.5,
    pitch: 0.34,
    targetLift: 1.55,
    lookLift: 2.55,
    fovDesktop: 48,
    fovMobile: 60,
  },
};

export const VIEWPOINTS = {
  1: {
    id: 'vp1-quad-morrill',
    label: 'VP1 · Quad toward Morrill Hall',
    mode: 'follow',
    hudDefault: true,
    showAvatar: true,
  },
  2: {
    id: 'vp2-mackay-mines',
    label: 'VP2 · Mackay School of Mines Front',
    mode: 'fixed',
    hudDefault: false,
    showAvatar: false,
    pos: [132.5, 5.8, 468.0],
    look: [119.5, 6.8, 408.5],
    fovDesktop: 46,
    fovMobile: 58,
  },
  3: {
    id: 'vp3-flank-path',
    label: 'VP3 · West Flank Path (Eye Level)',
    mode: 'fixed',
    hudDefault: false,
    showAvatar: false,
    pos: [59.2, 2.2, 471.0],
    look: [71.2, 4.9, 540.0],
    fovDesktop: 48,
    fovMobile: 60,
  },
  4: {
    id: 'vp4-overview',
    label: 'VP4 · Quad & Manzanita High 3/4 Overview',
    mode: 'fixed',
    hudDefault: false,
    showAvatar: false,
    pos: [14.0, 74.0, 336.0],
    look: [128.0, 6.0, 518.0],
    fovDesktop: 48,
    fovMobile: 60,
  },
};

/**
 * Resolve exact world-space camera position, lookAt point, and FOV for a given viewpoint & direction.
 */
export function resolveViewpoint(vpNum, dir, heightAt, isPortrait) {
  const vp = VIEWPOINTS[vpNum] || VIEWPOINTS[1];
  if (vp.mode === 'follow') {
    const spec = dir === 'current' ? CAMERA_SPECS.current : CAMERA_SPECS.realm;
    const px = PLAYER_START.x;
    const pz = PLAYER_START.z;
    const py = heightAt(px, pz);
    const yaw = PLAYER_START.heading;
    const fx = Math.cos(yaw), fz = -Math.sin(yaw);
    const cp = Math.cos(spec.pitch), sp = Math.sin(spec.pitch);
    const tx = px, ty = py + spec.targetLift, tz = pz;
    const cx = tx - fx * cp * spec.dist;
    const cy = Math.max(heightAt(tx - fx * cp * spec.dist, tz - fz * cp * spec.dist) + 0.6, ty + sp * spec.dist);
    const cz = tz - fz * cp * spec.dist;
    // Slight forward look-ahead for the high genre camera so character sits cleanly above the quick bar while Morrill Hall's bell tower commands the horizon
    const lookAhead = dir === 'current' ? 0 : 14.0;
    return {
      vp,
      pos: new THREE.Vector3(cx, cy, cz),
      look: new THREE.Vector3(tx + fx * lookAhead, ty + spec.lookLift, tz + fz * lookAhead),
      fov: isPortrait ? spec.fovMobile : spec.fovDesktop,
      focus: new THREE.Vector3(px + fx * 32, py + 4, pz + fz * 32),
      showAvatar: true,
    };
  }
  const [px, ph, pz] = vp.pos;
  const [lx, lh, lz] = vp.look;
  const pos = new THREE.Vector3(px, heightAt(px, pz) + ph, pz);
  const look = new THREE.Vector3(lx, heightAt(lx, lz) + lh, lz);
  return {
    vp,
    pos,
    look,
    fov: isPortrait ? vp.fovMobile : vp.fovDesktop,
    focus: pos.clone().lerp(look, 0.55),
    showAvatar: false,
  };
}
