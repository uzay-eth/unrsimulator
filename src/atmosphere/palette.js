// Shared color palette for UNR Simulator (owner: Neon A).
// High-desert Nevada campus aesthetic: warm red-clay brick, Sierra sandstone/ivory trim,
// irrigated campus lawns contrasted against golden dry foothill grass and silvery sagebrush,
// weathered blue-slate asphalt, and deep Nevada blue + silver accents.
// All keys from docs/ENGINE-API.md are preserved as flat hex numbers.

export const PALETTE = {
  // Architecture — historic Quad brick & Sierra stone/concrete
  brick: 0x9e4736,
  brickDark: 0x6b2f24,
  sandstone: 0xcfb892,
  concrete: 0xc2bcb2,
  concreteWarm: 0xd4c6b0,
  stucco: 0xddd1bc,
  glass: 0x6f95b0,
  glassDark: 0x2f475c,
  roofFlat: 0x9a948a,
  roofTile: 0x834b38,
  roofMetal: 0x616e7a,
  metal: 0x9ea7b0,
  trim: 0xeee7da,

  // Terrain — crisp irrigated campus oasis vs. high-desert Great Basin hills
  // Tuned for clear contrast under the engine's world-space ground noise (amp 0.22)
  grass: 0x74ab4c,
  grassDry: 0xc9b478,
  sage: 0x7f937a,
  dirt: 0xb68d65,

  // Roads, paths & water
  asphalt: 0x4d505c,
  asphaltLine: 0xf2ebd4,
  path: 0xe6dfd0,
  parking: 0x626672,
  water: 0x3882a6,
  waterDeep: 0x225470,

  // Vegetation & athletics
  treeLeaf: 0x568c3e,
  treeLeafDry: 0xb39a48,
  conifer: 0x2d593e,
  trunk: 0x5f4735,
  pitch: 0x579e43,
  track: 0xb0503b,

  // Campus accents & labels (no official logos/marks)
  unrBlue: 0x003366,
  unrSilver: 0xa8aeb5,
  labelText: 0xf7f9fc,
  labelBg: 0x0c1d33,
};
