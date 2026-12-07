import { realAssetDirectory } from '../core/asset-path.js';
// Material catalog, UNR fallback palette, alias map, and spec lookup for UNR Simulator (`real` skin, lane T1).
import manifest from './runtime-manifest.json' with { type: 'json' };

// Calibrated UNR placeholder colours used briefly before WebP textures stream in after Play.
const FALLBACK_COLORS = {
  brick_red: 0x77372a,
  brick_historic: 0x5c2d23,
  brick_buff: 0xc2ab87,
  sandstone: 0xd3c4a8,
  granite: 0x9aa0a6,
  concrete: 0xb7b4ae,
  board_concrete: 0xa6a39c,
  concrete_precast: 0xc6c2b9,
  stucco: 0xdcd5c6,
  metal_panel: 0xb9bec4,
  metal_dark: 0x2e3135,
  copper_patina: 0x5c8b78,
  bronze_patina: 0x3b352c,
  wood_painted: 0xe6decd,
  wood: 0x7b5c43,
  wood_door: 0x5d3922,
  roof_shingle: 0x6d6155,
  roof_membrane: 0xb5b7b8,
  roof_standing_seam: 0x5d646b,
  clay_tile: 0x9e4b30,
  slate: 0x454c54,
  asphalt: 0x47494c,
  sidewalk_concrete: 0xcbc7be,
  brick_pavers: 0x8e4c3b,
  lawn: 0x5a7641,
  dry_grass: 0x9c8b62,
  dirt: 0x8a7054,
  gravel: 0x9e978b,
  stone_riprap: 0x7e7971,
  turf_field: 0x457337,
  bark: 0x594d42,
  bark_conifer: 0x664938,
  bark_pale: 0x9c9589,
  lap_siding: 0xdcd9d0,
  cmu_block: 0x8e8d89,
  corrugated_metal: 0x888f96,
};

export const GLASS_SPECS = {
  glass: {
    id: 'glass',
    category: 'glass',
    mode: 'glass',
    variant: 'window',
    tileMeters: 2.0,
    color: 0x16212b,
    roughness: 0.05,
    metalness: 0.08,
    clearcoat: 0.88,
    clearcoatRoughness: 0.04,
    paneSize: [1.25, 2.2],
    nightOccupancy: 0.52,
    nightIntensity: 0.98,
    tint: [0.09, 0.13, 0.17],
    skyReflectBoost: 0.48,
  },
  glass_curtain: {
    id: 'glass_curtain',
    category: 'glass',
    mode: 'glass',
    variant: 'curtain',
    tileMeters: 3.0,
    color: 0x1d3140,
    roughness: 0.04,
    metalness: 0.12,
    clearcoat: 0.94,
    clearcoatRoughness: 0.03,
    paneSize: [1.6, 3.2],
    nightOccupancy: 0.58,
    nightIntensity: 0.88,
    tint: [0.13, 0.21, 0.28],
    skyReflectBoost: 0.58,
  },
  glass_lit: {
    id: 'glass_lit',
    category: 'glass',
    mode: 'glass',
    variant: 'lit',
    tileMeters: 2.0,
    color: 0x1a242c,
    roughness: 0.05,
    metalness: 0.08,
    clearcoat: 0.88,
    clearcoatRoughness: 0.04,
    paneSize: [1.4, 2.4],
    nightOccupancy: 0.84,
    nightIntensity: 1.25,
    tint: [0.11, 0.14, 0.18],
    skyReflectBoost: 0.42,
  },
};

export const MATERIAL_ALIASES = {
  red_brick: 'brick_red',
  brick_red_dark: 'brick_historic',
  dark_brick: 'brick_historic',
  buff_brick: 'brick_buff',
  board_formed_concrete: 'board_concrete',
  standing_seam: 'roof_standing_seam',
  standing_seam_metal: 'roof_standing_seam',
  shingle: 'roof_shingle',
  wood_shingle: 'roof_shingle',
  painted_wood_cream: 'wood_painted',
  dark_metal: 'metal_dark',
  window_glass: 'glass',
  grass: 'lawn',
  mulch: 'gravel',
  curb_concrete: 'concrete',
  siding: 'lap_siding',
  cmu: 'cmu_block',
  corrugated: 'corrugated_metal',
};

const byId = new Map();
for (const entry of manifest.materials) {
  byId.set(entry.id, {
    ...entry,
    fallbackColor: FALLBACK_COLORS[entry.id] ?? 0x99958d,
  });
}

export const PBR_IDS = manifest.materials.map((m) => m.id);
export const GLASS_IDS = Object.keys(GLASS_SPECS);
export const MATERIAL_IDS = [...PBR_IDS, ...GLASS_IDS];
export const MANIFEST_TOTALS_BYTES = manifest.totalsBytes;

export function resolveMaterialId(id) {
  return MATERIAL_ALIASES[id] || id;
}

export function normalizeTier(tier) {
  return tier === 'low' || tier === 'medium' || tier === 'high' ? tier : 'high';
}

export function getMaterialSpec(id, tier = 'high') {
  const canonical = resolveMaterialId(id);
  const t = normalizeTier(tier);
  if (GLASS_SPECS[canonical]) {
    return { ...GLASS_SPECS[canonical], canonicalId: canonical, tier: t, urls: null };
  }
  const entry = byId.get(canonical);
  if (!entry) return null;
  return {
    ...entry,
    canonicalId: canonical,
    tier: t,
    urls: {
      color: `./${realAssetDirectory}pbr/${t}/${canonical}/color.webp`,
      normal: `./${realAssetDirectory}pbr/${t}/${canonical}/normal.webp`,
      orm: `./${realAssetDirectory}pbr/${t}/${canonical}/orm.webp`,
    },
  };
}
