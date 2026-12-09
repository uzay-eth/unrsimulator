// Per-wood colours, silhouette parameters, and glow tier definitions for the six Nevada brooms.
// Pure data and pure helpers with no THREE import so Node tests can verify every wood and tier directly.
import { WOODS, WOOD_IDS, STARTER_WOOD, cleanSkin, glowTier } from '../../shared/broom.js';

export const MAX_TRAILS = 8;

/** Exact palette of the starter Ponderosa Pine broom (matches the original broom colour map). */
export const PINE_LEGACY_COLORS = Object.freeze({
  wood: 0x9e5e26,
  woodWarm: 0xbc7533,
  woodLight: 0xdc994a,
  woodDark: 0x693a18,
  leather: 0x4f2e1b,
  leatherLight: 0x70462a,
  leatherDark: 0x321c10,
  twigDark: 0x6f4a24,
  twigMid: 0x9e703a,
  twigWarm: 0xc4914d,
  twigLight: 0xdcad62,
  twigTip: 0xf0d28b,
  brass: 0xe6ba4c,
  brassBright: 0xffe686,
  bronze: 0xb4863c,
});

/** Exact tier-0 material parameters of the starter Ponderosa Pine broom. */
export const PINE_LEGACY_MATERIALS = Object.freeze({
  matte: Object.freeze({
    roughness: 0.66,
    metalness: 0.04,
    emissive: 0x321c08,
    emissiveIntensity: 0.22,
  }),
  metal: Object.freeze({
    roughness: 0.28,
    metalness: 0.44,
    emissive: 0x543c10,
    emissiveIntensity: 0.38,
  }),
});

/**
 * Look definitions for all six Nevada woods, indexed by shared/broom.js wood id.
 * Every wood keeps BROOM_METRICS (seat, grip, stirrups, tail pivot) unchanged so rider posing always fits.
 */
export const WOOD_LOOKS = Object.freeze({
  pine: Object.freeze({
    id: 'pine',
    name: 'Ponderosa Pine',
    signature: 'Classic turned honey-amber prow with triple hammered brass bands and streamlined golden-straw teardrop bristles',
    colors: PINE_LEGACY_COLORS,
    materials: PINE_LEGACY_MATERIALS,
    shape: Object.freeze({
      style: 'pine',
      prowZ: -2.18,
      shaftRadiusScale: 1.0,
      bristleEndZ: 1.62,
      bristleCenterZ: 1.12,
      bristleRadius: 0.188,
      bristleCount: 18,
      bristleSplay: 0.46,
    }),
    glow: Object.freeze({
      color: 0xffa424,
      core: 0xfff0b8,
      trail: 0xffb844,
      sparkle: 0xfff4c8,
    }),
  }),

  aspen: Object.freeze({
    id: 'aspen',
    name: 'Quaking Aspen',
    signature: 'Chalk-white bark marked with dark charcoal eye knots, brushed silver bands, and wide flared golden-leaf bristles',
    colors: Object.freeze({
      wood: 0xe6e3da,
      woodWarm: 0xf2f0e8,
      woodLight: 0xfaf8f2,
      woodDark: 0xc2beb2,
      knot: 0x262425,
      leather: 0x3a373d,
      leatherLight: 0x56525b,
      leatherDark: 0x222024,
      twigDark: 0xa6630d,
      twigMid: 0xd48c16,
      twigWarm: 0xf0b822,
      twigLight: 0xffd740,
      twigTip: 0xfff08a,
      leaf: 0xffcc2a,
      brass: 0xc6d0dc,
      brassBright: 0xedf4fc,
      bronze: 0x8995a3,
    }),
    materials: Object.freeze({
      matte: Object.freeze({ roughness: 0.62, metalness: 0.03, emissive: 0x2a2822, emissiveIntensity: 0.18 }),
      metal: Object.freeze({ roughness: 0.24, metalness: 0.52, emissive: 0x3c4450, emissiveIntensity: 0.30 }),
    }),
    shape: Object.freeze({
      style: 'aspen',
      prowZ: -2.24,
      shaftRadiusScale: 0.94,
      bristleEndZ: 1.66,
      bristleCenterZ: 1.16,
      bristleRadius: 0.222,
      bristleCount: 20,
      bristleSplay: 0.64,
    }),
    glow: Object.freeze({
      color: 0xffdf30,
      core: 0xffffe0,
      trail: 0xffe858,
      sparkle: 0xffffd8,
    }),
  }),

  juniper: Object.freeze({
    id: 'juniper',
    name: 'Utah Juniper',
    signature: 'Shaggy red-brown fibrous bark strips along the shaft, layered grey-green juniper bough bristles, and blue-grey berry beads at the copper binding',
    colors: Object.freeze({
      wood: 0x7c3923,
      woodWarm: 0x964a2e,
      woodLight: 0xb05d3c,
      woodDark: 0x502214,
      barkStrip: 0x622b19,
      berry: 0x5c94c4,
      berryLight: 0x9bd2f8,
      leather: 0x462b1c,
      leatherLight: 0x64402b,
      leatherDark: 0x2b1910,
      twigDark: 0x2f4538,
      twigMid: 0x486452,
      twigWarm: 0x63826e,
      twigLight: 0x81a38d,
      twigTip: 0xa6c4ad,
      brass: 0xb86a3e,
      brassBright: 0xe09262,
      bronze: 0x7c462b,
    }),
    materials: Object.freeze({
      matte: Object.freeze({ roughness: 0.76, metalness: 0.03, emissive: 0x241612, emissiveIntensity: 0.24 }),
      metal: Object.freeze({ roughness: 0.34, metalness: 0.46, emissive: 0x462818, emissiveIntensity: 0.34 }),
    }),
    shape: Object.freeze({
      style: 'juniper',
      prowZ: -2.14,
      shaftRadiusScale: 1.05,
      bristleEndZ: 1.50,
      bristleCenterZ: 1.07,
      bristleRadius: 0.204,
      bristleCount: 14,
      bristleSplay: 0.62,
    }),
    glow: Object.freeze({
      color: 0x3cd0ff,
      core: 0xdaf8ff,
      trail: 0x54dcff,
      sparkle: 0xd8faff,
    }),
  }),

  sage: Object.freeze({
    id: 'sage',
    name: 'Big Sagebrush',
    signature: 'Gnarled, sinuously twisted silver-grey desert stem ending in a split natural forked prow with long airy pale sage-green wispy bristles',
    colors: Object.freeze({
      wood: 0x939892,
      woodWarm: 0xabb1a9,
      woodLight: 0xc6ccc3,
      woodDark: 0x676d67,
      knot: 0x565b56,
      leather: 0x5e564c,
      leatherLight: 0x7b7164,
      leatherDark: 0x3e3832,
      twigDark: 0x5a705e,
      twigMid: 0x79937d,
      twigWarm: 0x99b49c,
      twigLight: 0xb8d0ba,
      twigTip: 0xdbeada,
      brass: 0x8f98a0,
      brassBright: 0xbac3cc,
      bronze: 0x676f77,
    }),
    materials: Object.freeze({
      matte: Object.freeze({ roughness: 0.78, metalness: 0.02, emissive: 0x202822, emissiveIntensity: 0.22 }),
      metal: Object.freeze({ roughness: 0.40, metalness: 0.42, emissive: 0x343c44, emissiveIntensity: 0.30 }),
    }),
    shape: Object.freeze({
      style: 'sage',
      prowZ: -2.28,
      shaftRadiusScale: 0.96,
      bristleEndZ: 1.74,
      bristleCenterZ: 1.20,
      bristleRadius: 0.175,
      bristleCount: 16,
      bristleSplay: 0.94,
    }),
    glow: Object.freeze({
      color: 0x48f0a8,
      core: 0xdcffef,
      trail: 0x66f5ba,
      sparkle: 0xe0fff2,
    }),
  }),

  mahogany: Object.freeze({
    id: 'mahogany',
    name: 'Curl-leaf Mountain Mahogany',
    signature: 'Very dark red-brown heartwood with a heavy dark-bronze collared ferrule, spear prow, and short stiff bluntly cropped dark bristles',
    colors: Object.freeze({
      wood: 0x421714,
      woodWarm: 0x5d221c,
      woodLight: 0x7a2f27,
      woodDark: 0x260c0a,
      leather: 0x251412,
      leatherLight: 0x3c221e,
      leatherDark: 0x150a09,
      twigDark: 0x220e0e,
      twigMid: 0x3b1917,
      twigWarm: 0x562621,
      twigLight: 0x73342c,
      twigTip: 0x91483c,
      brass: 0x86582e,
      brassBright: 0xb88148,
      bronze: 0x58381b,
    }),
    materials: Object.freeze({
      matte: Object.freeze({ roughness: 0.56, metalness: 0.06, emissive: 0x2a110e, emissiveIntensity: 0.30 }),
      metal: Object.freeze({ roughness: 0.32, metalness: 0.52, emissive: 0x402812, emissiveIntensity: 0.36 }),
    }),
    shape: Object.freeze({
      style: 'mahogany',
      prowZ: -2.16,
      shaftRadiusScale: 1.08,
      bristleEndZ: 1.24,
      bristleCenterZ: 0.97,
      bristleRadius: 0.156,
      bristleCount: 22,
      bristleSplay: 0.88,
    }),
    glow: Object.freeze({
      color: 0xff3b28,
      core: 0xffcbb0,
      trail: 0xff5436,
      sparkle: 0xffd6b8,
    }),
  }),

  bristlecone: Object.freeze({
    id: 'bristlecone',
    name: 'Great Basin Bristlecone Pine',
    signature: 'Pale gold weathered wood with raised helical spiral-grain ridges, a wind-swept crescent prow, and plump whorled bottle-brush bristles',
    colors: Object.freeze({
      wood: 0xd8bc7e,
      woodWarm: 0xe8d096,
      woodLight: 0xf4e3b5,
      woodDark: 0x8c6d38,
      spiralRidge: 0xf8ebbf,
      spiralGroove: 0x78592b,
      leather: 0x7a5d3e,
      leatherLight: 0x997852,
      leatherDark: 0x523c26,
      twigDark: 0x243e2c,
      twigMid: 0x3c6044,
      twigWarm: 0x5c8054,
      twigLight: 0x98ac60,
      twigTip: 0xe6d07a,
      brass: 0xe2cc82,
      brassBright: 0xfff3be,
      bronze: 0xb29a56,
    }),
    materials: Object.freeze({
      matte: Object.freeze({ roughness: 0.64, metalness: 0.04, emissive: 0x2e2614, emissiveIntensity: 0.24 }),
      metal: Object.freeze({ roughness: 0.24, metalness: 0.50, emissive: 0x52461c, emissiveIntensity: 0.38 }),
    }),
    shape: Object.freeze({
      style: 'bristlecone',
      prowZ: -2.28,
      shaftRadiusScale: 1.04,
      bristleEndZ: 1.40,
      bristleCenterZ: 1.05,
      bristleRadius: 0.205,
      bristleCount: 24,
      bristleSplay: 0.90,
    }),
    glow: Object.freeze({
      color: 0xb07cff,
      core: 0xfff5d4,
      trail: 0x9c64ff,
      sparkle: 0xfff6d8,
    }),
  }),
});

/**
 * Strictly ordered glow tier specs (0..3 from shared/broom.js glowTier(level)):
 *   0 (+0..+3): none
 *   1 (+4..+6): faint glow on bristles and bands
 *   2 (+7, +8): clear glow + soft luminous trail in flight
 *   3 (+9):     bright glow + lush trail, bristle halo aura, and starlight sparkles in flight
 */
export const GLOW_TIERS = Object.freeze([
  Object.freeze({
    tier: 0,
    hasGlow: false,
    hasTrail: false,
    hasSparkles: false,
    bristleMid: 0,
    bristleTip: 0,
    bristleRim: 0,
    metalBase: 0,
    metalRim: 0,
    shaftRim: 0,
    waveAmp: 0,
    auraScale: 0,
    auraIntensity: 0,
    trailRate: 0,
    trailLife: 0,
    trailWidth: 0,
    trailLength: 0,
    trailIntensity: 0,
    sparkleRate: 0,
    sparkleLife: 0,
    sparkleScale: 0,
    sparkleIntensity: 0,
  }),
  Object.freeze({
    tier: 1,
    hasGlow: true,
    hasTrail: false,
    hasSparkles: false,
    bristleMid: 0.06,
    bristleTip: 0.44,
    bristleRim: 0.36,
    metalBase: 0.36,
    metalRim: 0.34,
    shaftRim: 0.0,
    waveAmp: 0.07,
    auraScale: 0,
    auraIntensity: 0,
    trailRate: 0,
    trailLife: 0,
    trailWidth: 0,
    trailLength: 0,
    trailIntensity: 0,
    sparkleRate: 0,
    sparkleLife: 0,
    sparkleScale: 0,
    sparkleIntensity: 0,
  }),
  Object.freeze({
    tier: 2,
    hasGlow: true,
    hasTrail: true,
    hasSparkles: false,
    bristleMid: 0.16,
    bristleTip: 0.94,
    bristleRim: 0.72,
    metalBase: 0.64,
    metalRim: 0.66,
    shaftRim: 0.18,
    waveAmp: 0.18,
    auraScale: 0.56,
    auraIntensity: 0.26,
    trailRate: 25,
    trailLife: 0.54,
    trailWidth: 0.32,
    trailLength: 0.58,
    trailIntensity: 0.36,
    sparkleRate: 0,
    sparkleLife: 0,
    sparkleScale: 0,
    sparkleIntensity: 0,
  }),
  Object.freeze({
    tier: 3,
    hasGlow: true,
    hasTrail: true,
    hasSparkles: true,
    bristleMid: 0.38,
    bristleTip: 2.15,
    bristleRim: 1.50,
    metalBase: 1.25,
    metalRim: 1.30,
    shaftRim: 0.48,
    waveAmp: 0.32,
    auraScale: 1.02,
    auraIntensity: 0.64,
    trailRate: 30,
    trailLife: 0.66,
    trailWidth: 0.44,
    trailLength: 0.80,
    trailIntensity: 0.64,
    sparkleRate: 30,
    sparkleLife: 0.80,
    sparkleScale: 0.25,
    sparkleIntensity: 1.48,
  }),
]);

/** Resolve a wood id or skin object to its WOOD_LOOKS entry (defaults to Ponderosa Pine). */
export function woodLookFor(woodOrSkin) {
  if (typeof woodOrSkin === 'string' && Object.prototype.hasOwnProperty.call(WOOD_LOOKS, woodOrSkin)) {
    return WOOD_LOOKS[woodOrSkin];
  }
  const skin = cleanSkin(woodOrSkin);
  return WOOD_LOOKS[skin.wood] || WOOD_LOOKS[STARTER_WOOD];
}

/** Resolve a skin (or wood id + level) into its full visual look and glow tier specification. */
export function glowSpecFor(skinOrWood, levelOverride) {
  const skin = typeof skinOrWood === 'string'
    ? cleanSkin({ wood: skinOrWood, level: levelOverride ?? 0 })
    : cleanSkin(levelOverride === undefined ? skinOrWood : { ...skinOrWood, level: levelOverride });
  const tier = glowTier(skin.level);
  const look = WOOD_LOOKS[skin.wood] || WOOD_LOOKS[STARTER_WOOD];
  return {
    wood: skin.wood,
    level: skin.level,
    tier,
    look,
    tierSpec: GLOW_TIERS[tier],
    glow: look.glow,
  };
}

/**
 * Select up to `maxCount` nearest candidates (by squared distance to camera) into `out` without allocating.
 * Expects each candidate in `candidates[0..count-1]` to have numeric `x, y, z` (and writes `distSq` on it).
 */
export function selectNearestTrailFlyers(candidates, count, camX, camY, camZ, maxCount = MAX_TRAILS, out = []) {
  out.length = 0;
  const limit = Math.max(0, maxCount | 0);
  if (!limit || count <= 0) return out;
  for (let i = 0; i < count; i++) {
    const c = candidates[i];
    const dx = c.x - camX;
    const dy = c.y - camY;
    const dz = c.z - camZ;
    const d2 = dx * dx + dy * dy + dz * dz;
    c.distSq = d2;
    if (out.length < limit) {
      let pos = out.length;
      out.push(c);
      while (pos > 0 && out[pos - 1].distSq > d2) {
        out[pos] = out[pos - 1];
        pos--;
      }
      out[pos] = c;
    } else if (d2 < out[limit - 1].distSq) {
      let pos = limit - 1;
      while (pos > 0 && out[pos - 1].distSq > d2) {
        out[pos] = out[pos - 1];
        pos--;
      }
      out[pos] = c;
    }
  }
  return out;
}

export { WOODS, WOOD_IDS, STARTER_WOOD, cleanSkin, glowTier };
