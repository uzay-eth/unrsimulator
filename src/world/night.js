// Uniform objects shared by every world material (buildings, terrain, roads, lamps).
// They are created at import time so materials can reference them before the lamps exist.
//  NIGHT.value   0 (day) .. 1 (night). The engine writes it every frame through buildings.nightUniform (the same object),
//                lamps.update() also copies ctx.nightFactor() into it.
//  HOUR.value    Reno clock hours 0..24 (respects ?time=), refreshed from buildings' onBeforeRender, twice a second.
//  LAMPLIGHT     the ground light map painted by createLamps(): R8 texture over world.meta.bounds, row 0 = minZ.
import * as THREE from 'three';

export const NIGHT = { value: 0 };
export const HOUR = { value: 12 };

const blank = new THREE.DataTexture(new Uint8Array([0]), 1, 1, THREE.RedFormat, THREE.UnsignedByteType);
blank.needsUpdate = true;
export const LAMPLIGHT = {
  map: { value: blank },
  rect: { value: new THREE.Vector4(0, 0, 1, 1) }, // minX, minZ, maxX, maxZ
};

// smoothstep used by every consumer so lamps, pools and windows come on together at dusk
export function lampOn(n = NIGHT.value) {
  const t = Math.min(1, Math.max(0, (n - 0.12) / (0.55 - 0.12)));
  return t * t * (3 - 2 * t);
}
