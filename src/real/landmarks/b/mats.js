// Material ids are lane T1's (board T1.md, 02:16Z catalog). The resolver asks the registry the real skin hands us;
// until that registry knows an id (or in the T3b test scene) a flat fallback with the photographed colour stands in.
import * as THREE from 'three';

// colour, roughness, metalness of the fallback, picked from the reference photos
const FALLBACK = {
  brick_red: [0x8a3f2c, 0.9, 0],
  brick_buff: [0xb89a74, 0.9, 0],
  sandstone: [0xd8c7a2, 0.85, 0],
  granite: [0x9d9a95, 0.8, 0],
  concrete: [0xb9b6ae, 0.9, 0],
  board_concrete: [0xaaa59b, 0.92, 0],
  concrete_precast: [0xc9c1b0, 0.85, 0],
  stucco: [0xd8d0bf, 0.92, 0],
  metal_panel: [0xb4b9bd, 0.4, 0.75],
  metal_dark: [0x34383c, 0.45, 0.7],
  roof_membrane: [0xa8aaa8, 0.9, 0],
  roof_standing_seam: [0xa4a8aa, 0.35, 0.8],
  copper_patina: [0x6f9c88, 0.6, 0.3],
  glass: [0x55697a, 0.06, 0.6],
  glass_curtain: [0x6f8796, 0.05, 0.65],
  glass_lit: [0x7a8a90, 0.08, 0.4],
  sidewalk_concrete: [0xc8c4ba, 0.9, 0],
  brick_pavers: [0x9a5a44, 0.9, 0],
  turf_field: [0x3f7a35, 0.95, 0],
  wood: [0x8a6a4a, 0.8, 0],
  // T3b-only accents (no T1 id needed: plain painted colours)
  paint_white: [0xeeeeea, 0.6, 0],
  paint_blue: [0x1f3f73, 0.55, 0.1],
  seat_blue: [0x2a4f8c, 0.55, 0],
  seat_silver: [0x9aa1a8, 0.5, 0.3],
  line_white: [0xf2f2ee, 0.8, 0],
  rubber_dark: [0x2a2b2d, 0.95, 0],
  emissive_lamp: [0xfff6dd, 0.4, 0],
  goal_yellow: [0xe8c22a, 0.5, 0.2],
  bronze_taupe: [0x5c534e, 0.5, 0.35],
};

const cache = new Map();

function fallback(id) {
  if (cache.has(id)) return cache.get(id);
  if (id === 'glass_clear') {
    // T3b's see-through glazing (rooms behind it): thin, sky-reflecting, drawn after the opaque pass
    const g = new THREE.MeshPhysicalMaterial({ color: 0x5d7180, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.36, envMapIntensity: 1.8, clearcoat: 1, clearcoatRoughness: 0.03, depthWrite: false });
    g.name = 'T3b:glass_clear';
    cache.set(id, g);
    return g;
  }
  const f = FALLBACK[id] || [0xff00ff, 0.8, 0];
  const m = new THREE.MeshStandardMaterial({ color: f[0], roughness: f[1], metalness: f[2] });
  if (id === 'emissive_lamp') { m.emissive = new THREE.Color(0xfff2d0); m.emissiveIntensity = 2.0; }
  m.name = 'T3b-fallback:' + id;
  cache.set(id, m);
  return m;
}

/** A resolver over whatever registry the skin gives (`get(id)`), falling back per id. Painted accents stay local. */
export function makeResolver(registry) {
  const local = new Set(['paint_white', 'paint_blue', 'seat_blue', 'seat_silver', 'line_white', 'rubber_dark', 'emissive_lamp', 'goal_yellow', 'bronze_taupe', 'glass_clear']);
  return (id) => {
    if (!local.has(id) && registry && typeof registry.get === 'function') {
      try {
        const m = registry.get(id);
        if (m) {
          // the registry's untouched flat default (before T1 registers this id): give it the photographed colour;
          // T1's register() later copies its real material onto this same shared reference
          const f = FALLBACK[id];
          if (f && !m.map && !m.userData?.realMaterial && m.color?.getHex?.() === 0xb9b2a5) {
            m.color.setHex(f[0]); m.roughness = f[1]; m.metalness = f[2]; m.needsUpdate = true;
          }
          return m;
        }
      } catch { /* fall through */ }
    }
    return fallback(id);
  };
}

export const FALLBACK_IDS = Object.keys(FALLBACK);
