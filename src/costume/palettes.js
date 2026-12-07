// Curated colourways and banner-aware colour resolution for Adventurer classes (owner: Neon C / Neon H).
// 6 distinct palettes per class (0..3 open to everyone, 4 "Twilight" & 5 "Desert Bloom" hunt unlocks)
// designed to harmonize with UNR's sunlit high-desert world while giving strong silhouette & material contrast.

import { ALL_COLORWAYS, BANNERS, CLASS_IDS, NO_BANNER, SADDLES } from '../../shared/protocol.js';
import { shadeHex, mixHex } from '../avatar/geo.js';

export const CLASS_PALETTES = {
  warden: [
    {
      name: 'Sierra Steel',
      primary: 0x203552,     // padded under-tunic & leg cloth
      secondary: 0x324c70,   // gambeson quilting / tabard fallback
      metal: 0x9aa6b5,       // bright steel pauldrons, cuirass, greaves
      metalDark: 0x525d6c,   // layered plate under-lamellae & joints
      trim: 0xd9b04c,        // warm antique gold plate rims & finial
      leather: 0x4c3525,     // harness, belts, boot straps
      cloth: 0xd9d1c2,       // under-collar / trim cord
      wood: 0x5f432b,        // ceremonial banner pole shaft
      glow: 0xffe49c,
    },
    {
      name: 'Crimson Bulwark',
      primary: 0x7c222a,     // deep crimson gambeson
      secondary: 0x9f333a,   // accent cloth / tabard fallback
      metal: 0x555b66,       // burnished dark iron plate
      metalDark: 0x333740,   // dark steel under-plates
      trim: 0xd49446,        // warm burnished bronze trim
      leather: 0x302624,     // charcoal-brown harness
      cloth: 0xe2d2be,       // warm ivory trim
      wood: 0x4a3222,
      glow: 0xffd28a,
    },
    {
      name: 'Gilded Sentinel',
      primary: 0x244c3d,     // Tahoe pine tunic
      secondary: 0x356954,   // forest accent / tabard fallback
      metal: 0xcab68a,       // champagne brass-steel plate
      metalDark: 0x857452,   // shaded brass lamellae
      trim: 0xedd174,        // sunlit bright gold trim
      leather: 0x5e3b24,     // warm russet leather
      cloth: 0xefe7d6,       // ivory cord
      wood: 0x6b472b,
      glow: 0xfff0b2,
    },
    {
      name: 'Obsidian Guard',
      primary: 0x233f70,     // deep cobalt tunic
      secondary: 0x365d9e,   // cobalt accent / tabard fallback
      metal: 0x3b4250,       // blackened dark-steel plate
      metalDark: 0x232833,   // dark slate under-plates
      trim: 0xcdd8e6,        // bright silver edging
      leather: 0x24262e,     // obsidian leather
      cloth: 0xdfe5ed,       // pale silver cord
      wood: 0x3d322c,
      glow: 0xdbeeff,
    },
    {
      name: 'Twilight',
      primary: 0x362254,     // Sierra dusk plum-violet gambeson
      secondary: 0x52347a,   // twilight amethyst tabard fallback
      metal: 0x6b779e,       // moonlit starlight blue-steel plate
      metalDark: 0x363d59,   // indigo night-steel under-plates
      trim: 0xf0a67a,        // Sierra alpenglow rose-gold plate rims & finial
      leather: 0x282138,     // deep dusk-indigo leather
      cloth: 0xe3daf0,       // pale moonbeam lavender cord
      wood: 0x45324d,        // dark twilight-ash pole shaft
      glow: 0xcbb8ff,
    },
    {
      name: 'Desert Bloom',
      primary: 0xb8445c,     // prickly-pear cactus blossom rose-coral tunic
      secondary: 0x3a8a84,   // desert turquoise-sage accent / tabard fallback
      metal: 0xe0be88,       // sun-warmed desert rose-gold / pale sandstone bronze plate
      metalDark: 0x8c6d4d,   // warm terracotta-bronze under-plates
      trim: 0x52b8a8,        // luminous Nevada turquoise-inlay plate edging
      leather: 0x6e4130,     // warm canyon-clay leather
      cloth: 0xf7eadb,       // warm desert-petal cream cord
      wood: 0x7a4e32,        // sun-bleached cedar shaft
      glow: 0xffd6a8,
    },
  ],

  pathfinder: [
    {
      name: 'Tahoe Moss',
      primary: 0x2c523c,     // deep pine hood, half-mask & short cape
      secondary: 0x494035,   // muted trail trousers & undersleeves
      metal: 0xc99c48,       // brass lantern cage & buckles
      metalDark: 0x6b5634,   // dark bronze eyelets
      trim: 0xd2b372,        // stitched gold-tan cape border
      leather: 0x6c462c,     // warm saddle-brown brigandine & boots
      cloth: 0xc8bfa6,       // rolled parchment map & scarf wrap
      wood: 0x5c3e26,
      glow: 0xffd778,        // warm amber lantern glow
    },
    {
      name: 'Canyon Rust',
      primary: 0x8d3d2c,     // terracotta hood & cape
      secondary: 0x4b4844,   // slate-stone trousers
      metal: 0xd48e4c,       // burnished copper lantern & buckles
      metalDark: 0x6b442c,
      trim: 0xe3b982,        // warm sandstone border
      leather: 0x473328,     // dark walnut leather
      cloth: 0xdccbb2,       // parchment map
      wood: 0x523725,
      glow: 0xffc864,
    },
    {
      name: 'Nightwatch Indigo',
      primary: 0x273957,     // twilight indigo hood & cape
      secondary: 0x434954,   // cool ash trousers
      metal: 0xb6c2d1,       // pewter silver lantern & clasps
      metalDark: 0x555f6e,
      trim: 0x8aa7cc,        // silver-blue stitched trim
      leather: 0x30333c,     // charcoal riding leather
      cloth: 0xd4d9e2,       // pale grey map scroll
      wood: 0x3c342f,
      glow: 0xffe08c,
    },
    {
      name: 'High-Desert Sand',
      primary: 0xa68452,     // desert ochre hood & cape
      secondary: 0x394439,   // sage-olive trousers
      metal: 0xc79846,       // antique brass hardware
      metalDark: 0x69512c,
      trim: 0xe8d5a8,        // pale sand border
      leather: 0x5c3a25,     // rich chestnut leather
      cloth: 0xebe0c6,       // cream map roll
      wood: 0x634329,
      glow: 0xffdb82,
    },
    {
      name: 'Twilight',
      primary: 0x4b2f6b,     // luminous Sierra twilight plum-violet hood, half-mask & cape
      secondary: 0x2c344f,   // deep twilight-indigo trousers
      metal: 0xc4d0eb,       // bright starlight-silver lantern cage & buckles
      metalDark: 0x545d78,
      trim: 0xf09c72,        // warm Sierra alpenglow apricot-rose stitched cape border
      leather: 0x352842,     // dark plum-slate scout leather
      cloth: 0xe4dcf2,       // moonlit lilac-cream map scroll
      wood: 0x402f47,
      glow: 0xb8d8ff,        // cool twilight starlight-blue lantern glow
    },
    {
      name: 'Desert Bloom',
      primary: 0xc9526c,     // wild desert-rose / Indian-paintbrush coral-magenta hood & cape
      secondary: 0x4e6e5c,   // soft desert-sage trousers
      metal: 0xe6b856,       // warm sunlit gold lantern & clasps
      metalDark: 0x856630,
      trim: 0xf5d078,        // golden desert-marigold stitched cape hem & hood rim
      leather: 0x7d4c34,     // sunlit saddle-terracotta leather vest & boots
      cloth: 0xfaefe0,       // warm cream map scroll
      wood: 0x6b462c,
      glow: 0xffca8a,        // warm peach-gold lantern glow
    },
  ],

  sage: [
    {
      name: 'Astral Midnight',
      primary: 0x20325e,     // celestial midnight-indigo outer robe
      secondary: 0xdcd3c0,   // ivory inner robe & pages
      metal: 0xdeb64b,       // gilded collar trim, circlet & lantern frame
      metalDark: 0x82672d,   // dark brass clasps
      trim: 0x4e79b8,        // sky-blue celestial stole accent
      leather: 0x4d3324,     // book cover & belt
      cloth: 0xf0eadb,       // crisp book pages
      wood: 0x5e3f28,        // carved shepherd's-crook staff
      glow: 0xffe484,        // warm starlight amber lantern
    },
    {
      name: 'Amethyst Scholar',
      primary: 0x4d2a5e,     // deep plum-violet outer robe
      secondary: 0xcbc2da,   // lavender-silver inner robe
      metal: 0xd9c89e,       // pale champagne gold trim
      metalDark: 0x766954,
      trim: 0x8c5da8,        // bright amethyst stole
      leather: 0x3d2a3d,     // dark plum book cover
      cloth: 0xeee8f2,       // pages
      wood: 0x4a353b,        // dark rosewood staff
      glow: 0x9ef0ff,        // cool starlight cyan lantern
    },
    {
      name: 'Alabaster Ivory',
      primary: 0xdfd7c6,     // sunlit ivory-parchment outer robe
      secondary: 0x26487a,   // deep Nevada sapphire inner stole & lining
      metal: 0xd1a43e,       // antique gold collar rim & staff cage
      metalDark: 0x7a5f26,
      trim: 0x3a6aa8,        // bright cobalt trim
      leather: 0x633f28,     // warm leather tome
      cloth: 0xf7f2e6,       // pages
      wood: 0x6b4a2e,        // oak staff
      glow: 0xffd978,        // golden lantern
    },
    {
      name: 'Verdant Sage',
      primary: 0x1e5049,     // deep emerald-teal outer robe
      secondary: 0xd8ccb4,   // warm parchment inner robe
      metal: 0xd4a448,       // warm gold hardware
      metalDark: 0x7a5c28,
      trim: 0x438a7c,        // seafoam jade stole
      leather: 0x523927,     // dark chestnut tome
      cloth: 0xf2ebd9,       // pages
      wood: 0x573e29,
      glow: 0xd8ff96,        // luminous firefly-mint lantern
    },
    {
      name: 'Twilight',
      primary: 0x344282,     // twilight slate-periwinkle / royal blue-violet outer robe
      secondary: 0xf2b596,   // luminous Sierra alpenglow apricot-rose inner robe & lining
      metal: 0xd8dff2,       // bright starlight silver-platinum collar trim & lantern cage
      metalDark: 0x6a7491,
      trim: 0xa864a8,        // vivid dusk-violet celestial stole & rear mantle
      leather: 0x352b4a,     // twilight plum-indigo tome cover
      cloth: 0xf5eef7,       // crisp pages
      wood: 0x473854,        // twilight-violet carved staff
      glow: 0xffb8d4,        // warm alpenglow rose-starlight lantern
    },
    {
      name: 'Desert Bloom',
      primary: 0xd16552,     // warm desert-poppy coral-terracotta outer robe
      secondary: 0xf7efe0,   // sunlit desert-cream inner robe & collar lining
      metal: 0xe8be56,       // radiant desert-sun gold collar rims & staff cage
      metalDark: 0x8c6a28,
      trim: 0x36948c,        // vibrant desert-turquoise stole & rear mantle
      leather: 0x6b3f2e,     // warm mesa-leather tome
      cloth: 0xfbf4e8,       // pages
      wood: 0x70492d,        // sun-warmed juniper staff
      glow: 0xffe48c,        // golden desert-blossom lantern
    },
  ],

  mender: [
    {
      name: 'Jade Lotus',
      primary: 0x397b68,     // celadon-jade layered tunic & soft cap
      secondary: 0xe8e0ce,   // crisp ivory under-tunic & wraps
      metal: 0xe2b84e,       // bright gold charms, bells & clasps
      metalDark: 0x8a6d2c,
      trim: 0xc8573d,        // warm coral-vermilion obi sash & ribbons
      leather: 0x6d472c,     // herbalist leather satchel & boots
      cloth: 0x354549,       // deep slate-teal pleated travel trousers
      wood: 0x7d5a3b,        // wooden charm beads
      glow: 0xffe69c,
    },
    {
      name: 'Sunlit Saffron',
      primary: 0xc98932,     // warm marigold-saffron tunic & cap
      secondary: 0xeee7d7,   // cream under-tunic
      metal: 0xdfba5c,       // sunlit gold charms
      metalDark: 0x82662b,
      trim: 0x245e66,        // rich Sierra teal sash & ribbon tails
      leather: 0x5c3c27,     // chestnut satchel & boots
      cloth: 0x3b3d42,       // charcoal-slate trousers
      wood: 0x734d30,
      glow: 0xffe8a6,
    },
    {
      name: 'Blossom Rose',
      primary: 0x9b465b,     // dusty rose-crimson tunic & cap
      secondary: 0xf0e9df,   // warm pearl under-tunic
      metal: 0xe3c26e,       // champagne gold bells & charms
      metalDark: 0x8c733d,
      trim: 0x333059,        // deep twilight indigo obi sash
      leather: 0x543831,     // dark mahogany satchel & boots
      cloth: 0x3e3b48,       // muted plum-slate trousers
      wood: 0x704d3e,
      glow: 0xffdfad,
    },
    {
      name: 'Sky Porcelain',
      primary: 0x427aa8,     // serene cerulean tunic & cap
      secondary: 0xf0eee8,   // porcelain white under-tunic
      metal: 0xd9d5c5,       // silver-gold charms & bells
      metalDark: 0x7d7a6e,
      trim: 0xbd6e36,        // warm terracotta-amber obi sash
      leather: 0x61422c,     // tan-brown satchel & boots
      cloth: 0x2f3f52,       // deep denim-slate trousers
      wood: 0x78563a,
      glow: 0xfff0be,
    },
    {
      name: 'Twilight',
      primary: 0x463d7d,     // rich twilight iris-periwinkle tunic & cap
      secondary: 0xebe4f5,   // pale moonlit-pearl under-tunic & gaiters
      metal: 0xd9e0f2,       // bright starlight silver bells & charms
      metalDark: 0x737b94,
      trim: 0xe88966,        // vivid Sierra twilight alpenglow coral-peach obi sash & ribbons
      leather: 0x3b2e47,     // deep plum-charcoal satchel & boots
      cloth: 0x252842,       // midnight-indigo pleated trousers
      wood: 0x59425c,
      glow: 0xe0ccff,
    },
    {
      name: 'Desert Bloom',
      primary: 0xe38452,     // radiant Nevada desert-marigold / apricot-coral tunic & cap
      secondary: 0xfaf2e4,   // sunlit blossom-ivory under-tunic & gaiters
      metal: 0xf0c858,       // bright sunlit gold bells & charms
      metalDark: 0x8f6f29,
      trim: 0xd4467c,        // vibrant desert cactus-flower magenta-rose obi sash & ribbons
      leather: 0x6e4830,     // warm sandstone-chestnut satchel & boots
      cloth: 0x355c54,       // fresh desert-sage teal pleated trousers
      wood: 0x7a5236,
      glow: 0xffe8a8,
    },
  ],
};

export function colorwayColors(cls, index = 0) {
  const list = CLASS_PALETTES[cls] || CLASS_PALETTES.warden;
  const p = list[Math.max(0, Math.min(list.length - 1, Number(index) || 0))] || list[0];
  if (cls === 'warden') return [p.metal, p.primary];
  if (cls === 'sage') return [p.primary, p.secondary];
  return [p.primary, p.trim];
}

export function resolveBannerColor(bannerIndex, fallbackHex = 0x355070) {
  if (Number.isInteger(bannerIndex) && bannerIndex >= 0 && bannerIndex < BANNERS.length) {
    return BANNERS[bannerIndex].color;
  }
  return fallbackHex;
}

export function hasBannerSelected(bannerIndex) {
  return Number.isInteger(bannerIndex) && bannerIndex >= 0 && bannerIndex < BANNERS.length;
}

export function sanitizeCostumeLook(input, fallback = null) {
  const fb = fallback || {
    skin: 0xd49c6e,
    hair: 0x1e1815,
    hairStyle: 'short',
    cls: CLASS_IDS[0],
    colorway: 0,
    banner: NO_BANNER,
    saddle: -1,
    trim: 0,
  };
  const src = input && typeof input === 'object' ? input : {};
  const skin = typeof src.skin === 'number' && Number.isFinite(src.skin) ? src.skin : fb.skin;
  const hair = typeof src.hair === 'number' && Number.isFinite(src.hair) ? src.hair : fb.hair;
  const validHair = ['short', 'long', 'bun', 'curly', 'ponytail', 'none'];
  const hairStyle = validHair.includes(src.hairStyle) ? src.hairStyle : fb.hairStyle;
  const cls = CLASS_IDS.includes(src.cls) ? src.cls : fb.cls;
  const colorway = Number.isInteger(src.colorway) && src.colorway >= 0 && src.colorway < ALL_COLORWAYS
    ? src.colorway
    : (Number.isInteger(fb.colorway) && fb.colorway >= 0 && fb.colorway < ALL_COLORWAYS ? fb.colorway : 0);
  const banner = Number.isInteger(src.banner) && src.banner >= 0 && src.banner < BANNERS.length
    ? src.banner
    : (src.banner === NO_BANNER ? NO_BANNER : fb.banner);
  const saddle = Number.isInteger(src.saddle) && src.saddle >= -1 && src.saddle < SADDLES
    ? src.saddle
    : (Number.isInteger(fb.saddle) && fb.saddle >= -1 && fb.saddle < SADDLES ? fb.saddle : -1);
  const trim = src.trim === 1 || src.trim === 0
    ? src.trim
    : (fb.trim === 1 ? 1 : 0);

  return { skin, hair, hairStyle, cls, colorway, banner, saddle, trim };
}

export function buildCostumeColorMap(look) {
  const palettes = CLASS_PALETTES[look.cls] || CLASS_PALETTES.warden;
  const p = palettes[look.colorway] || palettes[0];
  const hasB = hasBannerSelected(look.banner);
  const bannerHex = hasB ? BANNERS[look.banner].color : p.secondary;

  return {
    skin: look.skin,
    skinShade: shadeHex(look.skin, 0.86),
    hair: look.hair,
    hairShade: shadeHex(look.hair, 0.78),
    eye: 0x181c24,
    eyeShine: 0xffffff,
    mouth: shadeHex(look.skin, 0.62),

    primary: p.primary,
    primaryDark: shadeHex(p.primary, 0.72),
    primaryLight: mixHex(p.primary, 0xffffff, 0.16),

    secondary: p.secondary,
    secondaryDark: shadeHex(p.secondary, 0.76),

    metal: p.metal,
    metalDark: p.metalDark,
    metalBright: mixHex(p.metal, 0xffffff, 0.22),

    trim: p.trim,
    trimDark: shadeHex(p.trim, 0.74),

    leather: p.leather,
    leatherDark: shadeHex(p.leather, 0.72),
    leatherLight: mixHex(p.leather, 0xd8b48c, 0.22),

    cloth: p.cloth,
    clothDark: shadeHex(p.cloth, 0.78),

    wood: p.wood,
    woodDark: shadeHex(p.wood, 0.72),

    glow: p.glow,
    glowCore: mixHex(p.glow, 0xffffff, 0.48),

    banner: bannerHex,
    bannerDark: shadeHex(bannerHex, 0.76),
    bannerTrim: mixHex(bannerHex, 0xfff0c8, 0.45),
    bannerGold: 0xf4c444,
    bannerGoldBright: 0xffe584,
    bannerGoldDark: 0xb88620,

    // Charm / herb accents for Mender
    jade: 0x4ca88c,
    coral: 0xd9684e,
    herb: 0x5a8e46,
  };
}
