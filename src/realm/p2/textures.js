// Direction C ("Sierra Timber & Stone") procedural texture pack for Phase 2.
// Packs all 10 architectural surface layers into one WebGL 2 DataArrayTexture
// (512x512x10 on high/medium, 256x256x10 on low) with hardware mipmaps, repeat
// wrapping, anisotropic filtering, and pixel-accurate window-pane emissive masks
// in alpha — PLUS a paired 256x256x10 RGBA8 tangent-space normal / roughness /
// cavity-AO DataArrayTexture (`archDetail`, also attached at `archArray.userData.detailArray`)
// authored at multi-scale architectural proportions (5 m, 15 m, 40 m) with beveled
// transitions >= 2.5 texels on low quality to eliminate moire and shimmer.

import * as THREE from 'three';

export const LAYER = {
  STONE: 0,        // Sierra granite ashlar foundation & masonry
  BRICK_WIN: 1,    // Heritage kiln brick with recessed mullioned collegiate windows
  TIMBER_WIN: 2,   // Half-timber cedar & hand-troweled lime plaster with shuttered casements
  BRICK_PLAIN: 3,  // Plain weathered heritage kiln brick (piers, gables, chimneys, blind walls)
  SLATE: 4,        // Split Sierra slate roof shingles
  COPPER: 5,       // Oxidized verdigris standing-seam copper roofing & domes
  WOOD: 6,         // Weathered dark cedar timber beams, planks & soffits
  GARAGE: 7,       // Tiered Sierra stone-arcade carriage deck (parking complexes)
  SANDSTONE: 8,    // Dressed Sierra sandstone / limestone ashlar, drums & classical trim
  CIVIC_GLASS: 9,  // Deep recessed cedar-and-bronze mullioned curtain wall glazing
};

export const LAYER_COUNT = 10;

const S = 512;

function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function clamp255(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function rgb(r, g, b, a = 1) {
  return `rgba(${clamp255(r)},${clamp255(g)},${clamp255(b)},${a})`;
}

function gray(v, a = 1) {
  const c = clamp255(v * 255);
  return `rgba(${c},${c},${c},${a})`;
}

// Roughness (R) + Cavity AO (G) packing helper for detail canvas
function rao(rough, ao, a = 1) {
  return `rgba(${clamp255(rough * 255)},${clamp255(ao * 255)},0,${a})`;
}

function hexRgb(hex) {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

// Wrap-safe tiled drawing callback over [-S, 0, S] when a rect crosses a tile border
function drawWrapped(x, y, w, h, fn) {
  const oxs = [0];
  if (x < 0) oxs.push(S);
  if (x + w > S) oxs.push(-S);
  const oys = [0];
  if (y < 0) oys.push(S);
  if (y + h > S) oys.push(-S);
  for (const ox of oxs) {
    for (const oy of oys) fn(x + ox, y + oy);
  }
}

// Tileable painterly brush strokes in logical 512x512 space (broad, band-limited >= 14 px)
function brushMottle(ctx, rng, count, hexA, hexB, minR, maxR, alphaMax = 0.14) {
  const [r1, g1, b1] = hexRgb(hexA);
  const [r2, g2, b2] = hexRgb(hexB);
  for (let i = 0; i < count; i++) {
    const t = rng();
    const x = rng() * S;
    const y = rng() * S;
    const rw = minR + rng() * (maxR - minR);
    const rh = rw * (0.42 + rng() * 0.78);
    const ang = rng() * Math.PI;
    ctx.fillStyle = rgb(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t, 0.035 + rng() * alphaMax);
    for (const ox of [-S, 0, S]) {
      if (x + ox < -maxR || x + ox > S + maxR) continue;
      for (const oy of [-S, 0, S]) {
        if (y + oy < -maxR || y + oy > S + maxR) continue;
        ctx.beginPath();
        ctx.ellipse(x + ox, y + oy, rw, rh, ang, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

// Story-edge AO used ONLY on 1-story window/arcade tiles (never on continuous masonry/roof tiles)
function storyEdgeAO(ctx, topStr = 0.16, botStr = 0.14, topH = 54, botH = 56) {
  if (topStr > 0) {
    const g = ctx.createLinearGradient(0, 0, 0, topH);
    g.addColorStop(0, `rgba(18,12,8,${topStr})`);
    g.addColorStop(1, 'rgba(18,12,8,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, topH);
  }
  if (botStr > 0) {
    const g = ctx.createLinearGradient(0, S - botH, 0, S);
    g.addColorStop(0, 'rgba(18,14,10,0)');
    g.addColorStop(1, `rgba(18,14,10,${botStr})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, S - botH, S, botH);
  }
}

// Paint a softly beveled height pillow onto hctx (4-step smooth chamfer so Scharr normals survive mip 1-2!)
function paintBevelHeight(hctx, x, y, w, h, hLow, hHigh, bevel = 7, topTilt = 0) {
  const b = Math.min(bevel, w * 0.32, h * 0.32);
  drawWrapped(x, y, w, h, (rx, ry) => {
    const steps = 3;
    for (let s = 0; s < steps; s++) {
      const f = (s + 1) / steps;
      const ins = b * (s / steps);
      const hv = hLow + (hHigh - hLow) * (0.28 + 0.72 * f);
      if (s === steps - 1 && Math.abs(topTilt) > 0.005) {
        const g = hctx.createLinearGradient(0, ry + ins, 0, ry + h - ins);
        g.addColorStop(0, gray(Math.min(1, Math.max(0, hv + topTilt))));
        g.addColorStop(1, gray(Math.min(1, Math.max(0, hv - topTilt))));
        hctx.fillStyle = g;
      } else {
        hctx.fillStyle = gray(hv);
      }
      hctx.fillRect(rx + ins, ry + ins, Math.max(1, w - ins * 2), Math.max(1, h - ins * 2));
    }
  });
}

function fillWrappedRect(ctx, x, y, w, h, style) {
  ctx.fillStyle = style;
  drawWrapped(x, y, w, h, (rx, ry) => ctx.fillRect(rx, ry, w, h));
}

function makeCanvas(size) {
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.scale(size / S, size / S);
  return { cv, ctx };
}

// Seamless variable-width block partitions summing exactly to S (for hand-laid ashlar & Flemish brick)
function partitionRow(rng, weights) {
  const sum = weights.reduce((a, b) => a + b, 0);
  const out = [];
  let acc = 0;
  for (let i = 0; i < weights.length; i++) {
    const w = i === weights.length - 1 ? S - acc : Math.round((weights[i] / sum) * S);
    out.push([acc, w]);
    acc += w;
  }
  return out;
}

// ============================================================================
// Shared Heritage Kiln Brick Masonry Painter (12 courses/story, ~30 cm/course)
// Calibrated for 5 m, 15 m, and 40 m readability on both 390x844 low and 1440x900 high:
// - 12 courses = 42.7 logical px (21.3 texels on low -> 11.6 px at 15 m, 4.35 px at 40 m phone)
// - Every 4th course is a subtle clinker header bonding course (1.2 m macro rhythm at 40 m!)
// - 6 px soft beveled lime mortar bed (~3 texels on low, zero sub-2px flicker)
// - Rich kiln-fired colour range strictly centered on frozen Direction C brick (#a34e38)
// ============================================================================
function paintBrickCourses(ctx, hctx, rctx, rng, {
  bricks,
  clinkers,
  mortar,
  rows = 12,
  jointH = 6.0,
  jointV = 5.4,
}) {
  ctx.fillStyle = mortar;
  ctx.fillRect(0, 0, S, S);
  hctx.fillStyle = gray(0.18);
  hctx.fillRect(0, 0, S, S);
  rctx.fillStyle = rao(0.96, 0.68);
  rctx.fillRect(0, 0, S, S);

  const rh = S / rows;

  for (let r = 0; r < rows; r++) {
    const y0 = r * rh;
    const isHeaderRow = r % 4 === 1;
    // Flemish/running bond: regular rows mix 5-6 stretchers & half-bats; every 4th row has shorter headers
    const count = isHeaderRow ? 8 : 6;
    const weights = [];
    for (let i = 0; i < count; i++) {
      const baseW = isHeaderRow ? 1.0 : (i % 3 === 1 ? 0.72 : 1.14);
      weights.push(baseW * (0.88 + rng() * 0.24));
    }
    const segs = partitionRow(rng, weights);
    const shift = ((r * 137) + Math.floor(rng() * 28)) % S;
    const rowTone = isHeaderRow ? -9 : ((r % 3) - 1) * 4;

    for (let i = 0; i < segs.length; i++) {
      const [sx, sw] = segs[i];
      const bx = ((sx + shift) % S) + jointV * 0.5;
      const by = y0 + jointH * 0.5;
      const bw = Math.max(14, sw - jointV);
      const bh = rh - jointH;

      // Pick kiln tone: occasional darker clinker brick, balanced warm/cool terracotta
      const useClinker = isHeaderRow ? rng() < 0.42 : rng() < 0.16;
      const pal = useClinker ? clinkers : bricks;
      const [rr, gg, bb] = hexRgb(pal[Math.floor(rng() * pal.length)]);
      const v = (rng() - 0.5) * 28 + rowTone;
      const rCol = rr + v;
      const gCol = gg + v * 0.76;
      const bCol = bb + v * 0.64;

      // Soft top-to-bottom brick face gradient (warm lit upper bevel, grounded lower edge)
      drawWrapped(bx, by, bw, bh, (rx, ry) => {
        const g = ctx.createLinearGradient(0, ry, 0, ry + bh);
        g.addColorStop(0, rgb(rCol + 18, gCol + 14, bCol + 11));
        g.addColorStop(0.22, rgb(rCol + 4, gCol + 3, bCol + 2));
        g.addColorStop(0.80, rgb(rCol - 6, gCol - 5, bCol - 4));
        g.addColorStop(1, rgb(rCol - 24, gCol - 20, bCol - 16));
        ctx.fillStyle = g;
        ctx.fillRect(rx, ry, bw, bh);

        // Soft cast shadow onto the mortar bed directly below brick (survives mips cleanly!)
        ctx.fillStyle = 'rgba(34,18,12,0.28)';
        ctx.fillRect(rx, ry + bh, bw, Math.min(3.5, jointH * 0.55));

        // Subtle kiln-scorch variation patch inside wider bricks (broad >= 14 px, no speckle noise)
        if (bw > 44 && rng() < 0.45) {
          const px = rx + 6 + rng() * (bw - 24);
          const pw = 14 + rng() * Math.min(28, bw * 0.45);
          ctx.fillStyle = rng() < 0.55 ? 'rgba(28,12,8,0.13)' : 'rgba(248,214,178,0.11)';
          ctx.fillRect(px, ry + 4, pw, bh - 8);
        }
      });

      // Co-authored beveled height & roughness/AO per brick
      const proud = 0.78 + rng() * 0.16;
      const tilt = (rng() - 0.45) * 0.06;
      paintBevelHeight(hctx, bx, by, bw, bh, 0.20, proud, 5.5, tilt);
      fillWrappedRect(rctx, bx + 2, by + 2, Math.max(4, bw - 4), Math.max(4, bh - 4), rao(0.76 + rng() * 0.08, 0.96 + rng() * 0.04));
    }
  }
}

// ============================================================================
// Layer 0: Sierra Granite Ashlar Foundation & Stonework (5 unequal courses)
// Seamless in X & Y, NO per-tile edgeAO or bottom moss (eliminates repeating
// dark bands on Mackay Stadium bleachers and tall granite towers).
// ============================================================================
function paintStone(ctx, mctx, hctx, rctx) {
  const rng = makeRng(301);
  mctx.fillStyle = '#000000';
  mctx.fillRect(0, 0, S, S);

  // Recessed warm-grey Sierra mortar bed (balanced contrast so bleachers & piers stay calm without heavy black grids)
  ctx.fillStyle = '#686055';
  ctx.fillRect(0, 0, S, S);
  hctx.fillStyle = gray(0.20);
  hctx.fillRect(0, 0, S, S);
  rctx.fillStyle = rao(0.95, 0.72);
  rctx.fillRect(0, 0, S, S);

  // Frozen Sierra granite palette centered on #9b9488
  const stones = [0x9c968b, 0xafa89a, 0x878177, 0xbab1a2, 0x7a746a, 0xa49d90, 0x918b80];
  const courseHeights = [116, 86, 112, 92, 106]; // sum = 512 (37-50 cm blocks on 2.2 m plinth)
  const joint = 10.5; // ~4.8 cm world mortar channel -> ~5.2 texels on low (256), survives 15-40 m!

  let y0 = 0;
  for (let r = 0; r < courseHeights.length; r++) {
    const ch = courseHeights[r];
    const blockCount = r % 2 === 0 ? 4 : 3;
    const weights = [];
    for (let c = 0; c < blockCount; c++) weights.push(0.72 + rng() * 0.58);
    const segs = partitionRow(rng, weights);
    const shift = ((r * 193) + Math.floor(rng() * 44)) % S;

    for (let c = 0; c < segs.length; c++) {
      const [sx, sw] = segs[c];
      const bx = ((sx + shift) % S) + joint * 0.5;
      const by = y0 + joint * 0.5;
      const bw = Math.max(32, sw - joint);
      const bh = ch - joint;

      const [sr, sg, sb] = hexRgb(stones[Math.floor(rng() * stones.length)]);
      const j = (rng() - 0.5) * 28;
      // Subtle warm/cool mineral cast per cut granite block (mean shift = 0)
      const warm = (rng() - 0.5) * 10;
      const br = sr + j + warm;
      const bg = sg + j + warm * 0.35;
      const bb = sb + j - warm * 0.55;

      drawWrapped(bx, by, bw, bh, (rx, ry) => {
        // Broad chiseled granite bevel & directional facet shading (no razor 1px outlines)
        const grad = ctx.createLinearGradient(0, ry, 0, ry + bh);
        grad.addColorStop(0, rgb(br + 24, bg + 22, bb + 18));
        grad.addColorStop(0.16, rgb(br + 9, bg + 8, bb + 6));
        grad.addColorStop(0.78, rgb(br - 7, bg - 7, bb - 6));
        grad.addColorStop(1, rgb(br - 26, bg - 25, bb - 22));
        ctx.fillStyle = grad;
        ctx.fillRect(rx, ry, bw, bh);

        // Soft horizontal chiseled face plane & left-to-right light catch
        const hgrad = ctx.createLinearGradient(rx, 0, rx + bw, 0);
        hgrad.addColorStop(0, 'rgba(246,238,224,0.16)');
        hgrad.addColorStop(0.14, 'rgba(246,238,224,0)');
        hgrad.addColorStop(0.86, 'rgba(20,16,12,0)');
        hgrad.addColorStop(1, 'rgba(20,16,12,0.20)');
        ctx.fillStyle = hgrad;
        ctx.fillRect(rx, ry, bw, bh);

        // Broad granite mineral clouds (>= 16 px wide — zero high-frequency speckle shimmer!)
        for (let k = 0; k < 3; k++) {
          const mw = 18 + rng() * Math.min(44, bw * 0.52);
          const mh = 12 + rng() * Math.min(28, bh * 0.45);
          const mx = rx + 6 + rng() * Math.max(4, bw - mw - 12);
          const my = ry + 6 + rng() * Math.max(4, bh - mh - 12);
          ctx.fillStyle = rng() < 0.52 ? 'rgba(28,24,18,0.11)' : 'rgba(244,236,220,0.10)';
          ctx.fillRect(mx, my, mw, mh);
        }

        // Soft recessed shadow lip directly under block into mortar bed
        ctx.fillStyle = 'rgba(24,20,15,0.24)';
        ctx.fillRect(rx, ry + bh, bw, 4.0);
      });

      // Sculpted pillowed block height + varied face tilt so directional & sky light sculpt each stone!
      const proud = 0.76 + rng() * 0.18;
      const tilt = (rng() - 0.35) * 0.10;
      paintBevelHeight(hctx, bx, by, bw, bh, 0.16, proud, 9.5, tilt);
      fillWrappedRect(rctx, bx + 4, by + 4, Math.max(8, bw - 8), Math.max(8, bh - 8), rao(0.73 + rng() * 0.11, 0.94 + rng() * 0.06));
    }
    y0 += ch;
  }

  // Gentle organic granite mineral weathering (broad 18-48 px clouds, subtle moss flecks, NO bottom stripe!)
  brushMottle(ctx, rng, 65, 0x5c6642, 0x423a30, 18, 48, 0.08);
}

// ============================================================================
// Layer 1: Heritage Kiln Brick + Deep Recessed Mullioned Windows
// Preserves exact 2-window layout (wx=[52,304]) & alpha emissive mask contract!
// ============================================================================
function paintBrickWin(ctx, mctx, hctx, rctx) {
  const rng = makeRng(302);
  const bricks = [0xa8523c, 0x944330, 0xb86046, 0x8a3d2b, 0xc36b4f, 0x9e4c36, 0xb15941];
  const clinkers = [0x783325, 0x863b2a, 0x6f2f23, 0x914230];
  paintBrickCourses(ctx, hctx, rctx, rng, { bricks, clinkers, mortar: '#b2a38a', rows: 12, jointH: 6.0, jointV: 5.4 });
  brushMottle(ctx, rng, 70, 0xdcb48e, 0x4a251a, 20, 56, 0.09);

  mctx.fillStyle = '#000000';
  mctx.fillRect(0, 0, S, S);

  // Carved dressed-sandstone horizontal belt course at story top (with vertical ashlar joints!)
  ctx.fillStyle = '#d8cbb2';
  ctx.fillRect(0, 0, S, 26);
  for (let bx = 0; bx < S; bx += 128) {
    const d = (rng() - 0.5) * 14;
    ctx.fillStyle = rgb(216 + d, 203 + d * 0.92, 178 + d * 0.85);
    ctx.fillRect(bx + 2, 0, 124, 26);
    ctx.fillStyle = 'rgba(72,62,48,0.40)';
    ctx.fillRect(bx, 0, 3, 26);
  }
  ctx.fillStyle = 'rgba(255,248,234,0.28)';
  ctx.fillRect(0, 0, S, 6);
  ctx.fillStyle = 'rgba(24,16,10,0.40)';
  ctx.fillRect(0, 26, S, 13);
  paintBevelHeight(hctx, 0, 0, S, 26, 0.50, 0.96, 5, 0.04);
  rctx.fillStyle = rao(0.82, 0.98);
  rctx.fillRect(0, 0, S, 26);

  // Two deeply recessed collegiate sash windows
  const wxList = [52, 304];
  const wy = 88;
  const ww = 156;
  const wh = 272;

  for (let wi = 0; wi < wxList.length; wi++) {
    const wx = wxList[wi];

    // Dressed sandstone lintel + proud central keystone + cast underside shadow
    ctx.fillStyle = '#ddd0b7';
    ctx.fillRect(wx - 16, wy - 30, ww + 32, 28);
    ctx.fillStyle = 'rgba(255,248,236,0.26)';
    ctx.fillRect(wx - 16, wy - 30, ww + 32, 6);
    ctx.fillStyle = '#e8dec9';
    ctx.fillRect(wx + ww * 0.5 - 18, wy - 36, 36, 36);
    ctx.fillStyle = 'rgba(42,32,22,0.34)';
    ctx.fillRect(wx + ww * 0.5 - 20, wy - 34, 3, 32);
    ctx.fillRect(wx + ww * 0.5 + 17, wy - 34, 3, 32);
    ctx.fillStyle = 'rgba(18,12,8,0.48)';
    ctx.fillRect(wx - 14, wy - 2, ww + 28, 12);
    paintBevelHeight(hctx, wx - 16, wy - 30, ww + 32, 28, 0.45, 0.96, 5, 0.05);
    paintBevelHeight(hctx, wx + ww * 0.5 - 18, wy - 36, 36, 36, 0.55, 1.0, 5, 0.04);
    rctx.fillStyle = rao(0.82, 0.98);
    rctx.fillRect(wx - 16, wy - 30, ww + 32, 28);

    // Deep brick reveal jambs (strong 3D recessed window depth!)
    ctx.fillStyle = '#26140e';
    ctx.fillRect(wx - 6, wy, ww + 12, wh + 4);
    ctx.fillStyle = '#5c2d1f';
    ctx.fillRect(wx - 6, wy, 10, wh);
    ctx.fillRect(wx + ww - 4, wy, 10, wh);
    ctx.fillStyle = '#1b120e';
    ctx.fillRect(wx + 2, wy, ww - 4, 16);

    // Glass pane with rich sky gradient & subtle per-window interior depth difference
    const gg = ctx.createLinearGradient(0, wy + 10, 0, wy + wh - 8);
    gg.addColorStop(0, wi === 0 ? '#4d677b' : '#445d70');
    gg.addColorStop(0.42, '#2b3c4b');
    gg.addColorStop(1, '#18212a');
    ctx.fillStyle = gg;
    ctx.fillRect(wx + 8, wy + 10, ww - 16, wh - 18);

    // Soft sky reflection band (not identical harsh triangle!)
    ctx.fillStyle = 'rgba(225,238,248,0.12)';
    ctx.beginPath();
    ctx.moveTo(wx + 12, wy + 14);
    ctx.lineTo(wx + (wi === 0 ? 92 : 72), wy + 14);
    ctx.lineTo(wx + 12, wy + (wi === 0 ? 148 : 118));
    ctx.closePath();
    ctx.fill();

    // Recessed window height & glossy low-roughness glass
    hctx.fillStyle = gray(0.10);
    hctx.fillRect(wx - 4, wy, ww + 8, wh);
    rctx.fillStyle = rao(0.18, 0.62);
    rctx.fillRect(wx + 6, wy + 8, ww - 12, wh - 16);

    // Emissive window mask (alpha channel): bright interior center, softer edges
    const eg = mctx.createLinearGradient(0, wy + 12, 0, wy + wh - 10);
    eg.addColorStop(0, '#c8c8c8');
    eg.addColorStop(0.35, '#ffffff');
    eg.addColorStop(0.85, '#e8e8e8');
    eg.addColorStop(1, '#8c8c8c');
    mctx.fillStyle = eg;
    mctx.fillRect(wx + 10, wy + 12, ww - 20, wh - 22);

    // Dark cedar outer sash & crisp 2x3 muntins (>= 8-10 px -> >= 4 texels on low; zeroed in emissive mask!)
    const drawSash = (x, y, w, h) => {
      ctx.fillStyle = '#3c2517';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = 'rgba(196,154,112,0.14)';
      ctx.fillRect(x, y, w, Math.min(2.5, h));
      mctx.fillStyle = '#000000';
      mctx.fillRect(x, y, w, h);
      hctx.fillStyle = gray(0.56);
      hctx.fillRect(x, y, w, h);
      rctx.fillStyle = rao(0.76, 0.86);
      rctx.fillRect(x, y, w, h);
    };
    drawSash(wx + 4, wy + 4, ww - 8, 11);
    drawSash(wx + 4, wy + wh - 13, ww - 8, 11);
    drawSash(wx + 4, wy + 4, 11, wh - 8);
    drawSash(wx + ww - 15, wy + 4, 11, wh - 8);
    drawSash(wx + ww * 0.5 - 4.5, wy + 4, 9, wh - 8);
    drawSash(wx + 4, wy + wh * 0.34 - 4, ww - 8, 8);
    drawSash(wx + 4, wy + wh * 0.66 - 5, ww - 8, 10);

    // Projecting carved sandstone sill + deep under-sill drip shadow
    ctx.fillStyle = '#e0d4bc';
    ctx.fillRect(wx - 18, wy + wh, ww + 36, 22);
    ctx.fillStyle = 'rgba(255,248,236,0.32)';
    ctx.fillRect(wx - 18, wy + wh, ww + 36, 6);
    const sd = ctx.createLinearGradient(0, wy + wh + 22, 0, wy + wh + 42);
    sd.addColorStop(0, 'rgba(18,12,8,0.48)');
    sd.addColorStop(1, 'rgba(18,12,8,0)');
    ctx.fillStyle = sd;
    ctx.fillRect(wx - 16, wy + wh + 22, ww + 32, 20);
    paintBevelHeight(hctx, wx - 18, wy + wh, ww + 36, 22, 0.40, 0.98, 5, 0.08);
    rctx.fillStyle = rao(0.82, 0.98);
    rctx.fillRect(wx - 18, wy + wh, ww + 36, 22);
  }

  storyEdgeAO(ctx, 0.14, 0.14, 52, 54);
}

// ============================================================================
// Layer 2: Sierra Half-Timber & Hand-Troweled Lime Plaster + Shuttered Casements
// Broad lime plaster trowel clouds + chamfered wood-grained cedar beams with
// clear cast shadows so timber reads as real carved wood even in north shadow!
// ============================================================================
function paintTimberWin(ctx, mctx, hctx, rctx) {
  const rng = makeRng(303);

  // Hand-troweled Sierra lime plaster base (frozen #ece0c8 center)
  ctx.fillStyle = '#ebe0c8';
  ctx.fillRect(0, 0, S, S);
  hctx.fillStyle = gray(0.46);
  hctx.fillRect(0, 0, S, S);
  rctx.fillStyle = rao(0.93, 0.96);
  rctx.fillRect(0, 0, S, S);

  // Broad, multi-scale plaster limewash & trowel patches (survive 15-40 m cleanly!)
  brushMottle(ctx, rng, 110, 0xf8efe0, 0xb8a382, 26, 76, 0.18);
  brushMottle(ctx, rng, 45, 0xd9c6a4, 0x9e8868, 22, 54, 0.11);
  // Broad sculpted trowel swells into height map (soft >= 28 px patches, zero speckle!)
  for (let i = 0; i < 36; i++) {
    const tx = rng() * S, ty = rng() * S, rx = 28 + rng() * 44, ry = 18 + rng() * 32;
    hctx.fillStyle = rng() < 0.5 ? 'rgba(255,255,255,0.09)' : 'rgba(0,0,0,0.08)';
    for (const ox of [-S, 0, S]) {
      if (tx + ox < -rx || tx + ox > S + rx) continue;
      for (const oy of [-S, 0, S]) {
        if (ty + oy < -ry || ty + oy > S + ry) continue;
        hctx.beginPath();
        hctx.ellipse(tx + ox, ty + oy, rx, ry, rng() * Math.PI, 0, Math.PI * 2);
        hctx.fill();
      }
    }
  }

  mctx.fillStyle = '#000000';
  mctx.fillRect(0, 0, S, S);

  // Chamfered, wood-grained dark Sierra cedar beam helper (casts broad soft shadow onto plaster)
  const drawTimber = (x, y, w, h, vert = false) => {
    const g = vert
      ? ctx.createLinearGradient(x, 0, x + w, 0)
      : ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, '#724d32');
    g.addColorStop(0.18, '#5a3b24');
    g.addColorStop(0.76, '#462c1a');
    g.addColorStop(1, '#2f1c0f');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);

    // Band-limited directional cedar wood grain (>= 5 px wide, strictly along beam axis!)
    const strips = 4;
    for (let i = 0; i < strips; i++) {
      const f = (i + 0.5) / strips;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(248,206,158,0.14)' : 'rgba(18,9,4,0.22)';
      if (vert) ctx.fillRect(x + w * f - 2.5, y, 5, h);
      else ctx.fillRect(x, y + h * f - 2.5, w, 5);
    }

    // Soft cast shadow onto surrounding lime plaster (reads as 3D half-timber overhang at 40 m!)
    if (vert) {
      const sg = ctx.createLinearGradient(x + w, 0, x + w + 12, 0);
      sg.addColorStop(0, 'rgba(22,13,7,0.42)');
      sg.addColorStop(1, 'rgba(22,13,7,0)');
      ctx.fillStyle = sg;
      ctx.fillRect(x + w, y, 12, h);
    } else {
      const sg = ctx.createLinearGradient(0, y + h, 0, y + h + 16);
      sg.addColorStop(0, 'rgba(22,13,7,0.46)');
      sg.addColorStop(1, 'rgba(22,13,7,0)');
      ctx.fillStyle = sg;
      ctx.fillRect(x, y + h, w, 16);
    }

    paintBevelHeight(hctx, x, y, w, h, 0.46, 0.90, 6, vert ? 0 : 0.04);
    rctx.fillStyle = rao(0.72, 0.92);
    rctx.fillRect(x, y, w, h);
  };

  // Diagonal cedar knee braces with warm chamfer highlight & cast shadow
  for (const cx of [26, 282]) {
    const drawBrace = (x0, y0, x1, y1) => {
      ctx.strokeStyle = 'rgba(20,12,6,0.34)';
      ctx.lineWidth = 24;
      ctx.beginPath(); ctx.moveTo(x0 + 5, y0 + 7); ctx.lineTo(x1 + 5, y1 + 7); ctx.stroke();
      ctx.strokeStyle = '#4f331f';
      ctx.lineWidth = 22;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      ctx.strokeStyle = 'rgba(235,190,140,0.18)';
      ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(x0 - 4, y0 - 4); ctx.lineTo(x1 - 4, y1 - 4); ctx.stroke();
      hctx.strokeStyle = gray(0.84);
      hctx.lineWidth = 20;
      hctx.beginPath(); hctx.moveTo(x0, y0); hctx.lineTo(x1, y1); hctx.stroke();
      rctx.strokeStyle = rao(0.74, 0.90);
      rctx.lineWidth = 22;
      rctx.beginPath(); rctx.moveTo(x0, y0); rctx.lineTo(x1, y1); rctx.stroke();
    };
    drawBrace(cx, 126, cx + 78, 34);
    drawBrace(cx + 202, 126, cx + 124, 34);
  }

  // Primary horizontal & vertical cedar framing
  drawTimber(0, 0, S, 34, false);
  drawTimber(0, S - 30, S, 30, false);
  for (const x of [0, 241, 482]) drawTimber(x, 0, 30, S, true);

  // Carved mortise-and-tenon wooden pegs at timber beam joints
  for (const px of [15, 256, 497]) {
    for (const py of [17, S - 15]) {
      ctx.fillStyle = '#24140a';
      ctx.beginPath(); ctx.arc(px, py, 5.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(235,194,148,0.22)';
      ctx.beginPath(); ctx.arc(px - 1.5, py - 1.5, 2.5, 0, Math.PI * 2); ctx.fill();
    }
  }

  // Two recessed casement windows flanked by paneled dark-cedar shutters
  for (let wi = 0; wi < 2; wi++) {
    const bx = wi === 0 ? 62 : 306;
    const ww = 144, wh = 242, wy = 112;

    // Open louvered/paneled dark cedar shutters + iron strap hinges
    for (const sx of [bx - 34, bx + ww + 4]) {
      ctx.fillStyle = '#5e3e26';
      ctx.fillRect(sx, wy + 4, 30, wh - 8);
      ctx.fillStyle = 'rgba(255,220,175,0.16)';
      ctx.fillRect(sx + 2, wy + 6, 6, wh - 12);
      ctx.fillStyle = 'rgba(18,10,5,0.34)';
      ctx.fillRect(sx + 26, wy + 6, 5, wh - 10);
      // Recessed louver panels (16 px spacing -> smooth anti-aliased shadow bands, zero shimmer!)
      ctx.fillStyle = '#3b2414';
      ctx.fillRect(sx + 5, wy + 18, 20, wh * 0.40);
      ctx.fillRect(sx + 5, wy + wh * 0.50, 20, wh * 0.40);
      for (let ly = wy + 24; ly < wy + wh - 20; ly += 16) {
        if (ly > wy + wh * 0.42 && ly < wy + wh * 0.51) continue;
        ctx.fillStyle = 'rgba(220,180,136,0.15)';
        ctx.fillRect(sx + 6, ly, 18, 5);
      }
      // Forged dark-iron strap hinges
      ctx.fillStyle = '#262a2e';
      ctx.fillRect(sx, wy + 34, 26, 8);
      ctx.fillRect(sx, wy + wh - 46, 26, 8);

      paintBevelHeight(hctx, sx, wy + 4, 30, wh - 8, 0.46, 0.78, 4, 0);
      rctx.fillStyle = rao(0.74, 0.88);
      rctx.fillRect(sx, wy + 4, 30, wh - 8);
    }

    // Recessed casement shadow reveal
    ctx.fillStyle = '#20130b';
    ctx.fillRect(bx - 5, wy - 5, ww + 10, wh + 10);

    // Glass pane
    const wg = ctx.createLinearGradient(0, wy, 0, wy + wh);
    wg.addColorStop(0, wi === 0 ? '#49606f' : '#405564');
    wg.addColorStop(0.5, '#2a3843');
    wg.addColorStop(1, '#192129');
    ctx.fillStyle = wg;
    ctx.fillRect(bx + 6, wy + 6, ww - 12, wh - 12);

    ctx.fillStyle = 'rgba(225,238,248,0.12)';
    ctx.beginPath();
    ctx.moveTo(bx + 10, wy + 10);
    ctx.lineTo(bx + (wi === 0 ? 78 : 64), wy + 10);
    ctx.lineTo(bx + 10, wy + (wi === 0 ? 116 : 96));
    ctx.closePath();
    ctx.fill();

    hctx.fillStyle = gray(0.12);
    hctx.fillRect(bx - 3, wy - 3, ww + 6, wh + 6);
    rctx.fillStyle = rao(0.18, 0.62);
    rctx.fillRect(bx + 6, wy + 6, ww - 12, wh - 12);

    // Emissive window mask in alpha
    const eg = mctx.createRadialGradient(bx + ww * 0.5, wy + wh * 0.48, 12, bx + ww * 0.5, wy + wh * 0.5, ww * 0.9);
    eg.addColorStop(0, '#ffffff');
    eg.addColorStop(0.65, '#dcdcdc');
    eg.addColorStop(1, '#787878');
    mctx.fillStyle = eg;
    mctx.fillRect(bx + 8, wy + 8, ww - 16, wh - 16);

    // Dark cedar casement sash & muntins (>= 8 px -> >= 4 texels on low; zeroed in emissive mask!)
    const drawMuntin = (x, y, w, h) => {
      ctx.fillStyle = '#382214';
      ctx.fillRect(x, y, w, h);
      mctx.fillStyle = '#000000';
      mctx.fillRect(x, y, w, h);
      hctx.fillStyle = gray(0.58);
      hctx.fillRect(x, y, w, h);
      rctx.fillStyle = rao(0.74, 0.86);
      rctx.fillRect(x, y, w, h);
    };
    drawMuntin(bx, wy, ww, 11);
    drawMuntin(bx, wy + wh - 11, ww, 11);
    drawMuntin(bx, wy, 11, wh);
    drawMuntin(bx + ww - 11, wy, 11, wh);
    drawMuntin(bx + ww * 0.5 - 5, wy, 10, wh);
    drawMuntin(bx, wy + wh * 0.33 - 4, ww, 8);
    drawMuntin(bx, wy + wh * 0.66 - 4, ww, 8);

    // Heavy projecting cedar sill beam
    drawTimber(bx - 16, wy + wh, ww + 32, 20, false);
  }

  storyEdgeAO(ctx, 0.14, 0.12, 52, 52);
}

// ============================================================================
// Layer 3: Plain Heritage Kiln Brick (no windows, seamless — NO per-tile edgeAO!)
// ============================================================================
function paintBrickPlain(ctx, mctx, hctx, rctx) {
  const rng = makeRng(304);
  const bricks = [0xaa543e, 0x964532, 0xba6248, 0x8b3e2c, 0xc46d51, 0xa04d37, 0xb35b43];
  const clinkers = [0x7a3426, 0x883c2b, 0x703024, 0x934432];
  paintBrickCourses(ctx, hctx, rctx, rng, { bricks, clinkers, mortar: '#b4a58c', rows: 12, jointH: 6.0, jointV: 5.4 });
  brushMottle(ctx, rng, 75, 0xdcb48c, 0x4b261b, 20, 56, 0.09);
  mctx.fillStyle = '#000000';
  mctx.fillRect(0, 0, S, S);
}

// ============================================================================
// Layer 4: Split Sierra Slate Shingles (8 bold overlapping courses x 6 slates)
// 64 logical px/row = 32 texels on low -> ~35 cm reveal on pitched roofs ->
// > 3.2 px per row even obliquely at 40 m on a phone! Sawtooth wedge normals
// catch sun & skylight cleanly on every shingle row.
// ============================================================================
function paintSlate(ctx, mctx, hctx, rctx) {
  const rng = makeRng(305);
  mctx.fillStyle = '#000000';
  mctx.fillRect(0, 0, S, S);

  ctx.fillStyle = '#2d363b';
  ctx.fillRect(0, 0, S, S);
  hctx.fillStyle = gray(0.18);
  hctx.fillRect(0, 0, S, S);
  rctx.fillStyle = rao(0.94, 0.56);
  rctx.fillRect(0, 0, S, S);

  // Frozen Sierra split-slate palette centered on #455156
  const shingles = [0x47545a, 0x3b464b, 0x58666b, 0x343f44, 0x515e62, 0x434f54, 0x4b5551];
  const rows = 8;
  const cols = 6;
  const rh = S / rows; // 64 px
  const laps = [];

  for (let r = 0; r < rows; r++) {
    const y0 = r * rh;
    const weights = [];
    for (let c = 0; c < cols; c++) weights.push(0.84 + rng() * 0.34);
    const segs = partitionRow(rng, weights);
    const shift = ((r % 2) * Math.round(S / (cols * 2)) + Math.floor(rng() * 14)) % S;
    const rowLift = ((r % 2) ? 4 : -4);

    for (let c = 0; c < segs.length; c++) {
      const [sx, sw] = segs[c];
      const keyway = 5.5;
      const x0 = ((sx + shift) % S) + keyway * 0.5;
      const w = Math.max(24, sw - keyway);
      const dropJitter = (rng() - 0.5) * 4.5;
      const sh = rh - 3.0 + dropJitter;

      const [sr, sg, sb] = hexRgb(shingles[Math.floor(rng() * shingles.length)]);
      const v = (rng() - 0.5) * 28 + rowLift;
      const rCol = sr + v, gCol = sg + v * 0.96, bCol = sb + v * 0.92;

      drawWrapped(x0, y0, w, sh, (rx, ry) => {
        // Stepped split-slate face gradient: darker under upper course, bright mineral cleavage near exposed butt!
        const g = ctx.createLinearGradient(0, ry, 0, ry + sh);
        g.addColorStop(0, rgb(rCol - 16, gCol - 15, bCol - 14));
        g.addColorStop(0.26, rgb(rCol + 2, gCol + 3, bCol + 4));
        g.addColorStop(0.82, rgb(rCol + 16, gCol + 17, bCol + 18));
        g.addColorStop(0.95, rgb(rCol + 26, gCol + 27, bCol + 28));
        g.addColorStop(1, rgb(rCol - 20, gCol - 18, bCol - 16));
        ctx.fillStyle = g;
        ctx.fillRect(rx, ry, w, sh);

        // Chiseled split-stone vertical facet edge (broad 6 px, never 1px noise)
        ctx.fillStyle = 'rgba(210,226,232,0.14)';
        ctx.fillRect(rx + 1.5, ry + 4, 5.5, sh - 10);

        // Subtle horizontal slate cleavage striation (>= 10 px tall)
        if (rng() < 0.55) {
          ctx.fillStyle = rng() < 0.5 ? 'rgba(220,234,240,0.09)' : 'rgba(12,18,22,0.12)';
          ctx.fillRect(rx + 6, ry + 14 + rng() * (sh - 28), w - 12, 10 + rng() * 10);
        }
      });

      laps.push({ x0, yButt: y0 + sh, w });

      // Sawtooth overlapping wedge heightfield! (Slopes upward toward bottom butt edge, then steps sharply down)
      const hBot = 0.84 + rng() * 0.14;
      drawWrapped(x0, y0, w, sh, (rx, ry) => {
        const hg = hctx.createLinearGradient(0, ry, 0, ry + sh);
        hg.addColorStop(0, gray(0.30));
        hg.addColorStop(0.86, gray(hBot));
        hg.addColorStop(1, gray(0.20));
        hctx.fillStyle = hg;
        hctx.fillRect(rx + 1.5, ry, w - 3, sh);
      });
      fillWrappedRect(rctx, x0 + 2, y0 + 8, Math.max(8, w - 4), Math.max(8, sh - 10), rao(0.58 + rng() * 0.11, 0.94 + rng() * 0.06));
    }
  }

  // Pass 2: Cast overlapping butt-edge shadows ONTO the course below (wraps cleanly row 7 -> row 0!)
  for (const { x0, yButt, w } of laps) {
    drawWrapped(x0 - 2, yButt - 2, w + 4, 15, (rx, ry) => {
      const lap = ctx.createLinearGradient(0, ry, 0, ry + 15);
      lap.addColorStop(0, 'rgba(8,12,15,0.68)');
      lap.addColorStop(0.42, 'rgba(8,12,15,0.38)');
      lap.addColorStop(1, 'rgba(8,12,15,0)');
      ctx.fillStyle = lap;
      ctx.fillRect(rx, ry, w + 4, 15);
    });
    fillWrappedRect(rctx, x0, yButt - 1, w, 7, rao(0.92, 0.56));
  }

  // Broad subtle Sierra lichen & mineral weathering clouds (no tile-edge stripes!)
  brushMottle(ctx, rng, 65, 0x89989a, 0x455c47, 22, 58, 0.12);
}

// ============================================================================
// Layer 5: Oxidized Verdigris Standing-Seam Copper (6 architectural 53 cm pans)
// Reduced from 12 narrow seams to 6 stately batten seams -> 7.7 px/bay even at
// 40 m on a phone (zero vertical moire!), plus horizontal cross-lock seams and
// dramatic roughness contrast between burnished ribs (0.30) and patina pans (0.56).
// ============================================================================
function paintCopper(ctx, mctx, hctx, rctx) {
  const rng = makeRng(306);
  mctx.fillStyle = '#000000';
  mctx.fillRect(0, 0, S, S);

  const [br, bg, bb] = hexRgb(0x4a8370);
  const cols = 6;
  const cw = S / cols; // 85.33 px

  for (let c = 0; c < cols; c++) {
    const x0 = c * cw;
    const v = (rng() - 0.5) * 26;
    const g = ctx.createLinearGradient(x0, 0, x0 + cw, 0);
    // Bold 14-px sculpted standing-seam batten profile on left/right edges of pan
    g.addColorStop(0.00, rgb(br - 36 + v, bg - 32 + v, bb - 25 + v));
    g.addColorStop(0.05, rgb(br + 36 + v, bg + 42 + v, bb + 34 + v));
    g.addColorStop(0.11, rgb(br + 18 + v, bg + 22 + v, bb + 16 + v));
    g.addColorStop(0.18, rgb(br - 18 + v, bg - 16 + v, bb - 12 + v));
    g.addColorStop(0.28, rgb(br + 4 + v, bg + 8 + v, bb + 5 + v));
    g.addColorStop(0.84, rgb(br - 8 + v, bg - 6 + v, bb - 5 + v));
    g.addColorStop(0.94, rgb(br - 24 + v, bg - 20 + v, bb - 16 + v));
    g.addColorStop(1.00, rgb(br - 36 + v, bg - 32 + v, bb - 25 + v));
    ctx.fillStyle = g;
    ctx.fillRect(x0, 0, cw, S);

    // Height profile: flat slightly oil-canned pan (0.44) + raised standing-seam rib (0.96)
    const hg = hctx.createLinearGradient(x0, 0, x0 + cw, 0);
    hg.addColorStop(0.00, gray(0.32));
    hg.addColorStop(0.06, gray(0.96));
    hg.addColorStop(0.13, gray(0.82));
    hg.addColorStop(0.20, gray(0.42));
    hg.addColorStop(0.55, gray(0.48));
    hg.addColorStop(0.92, gray(0.42));
    hg.addColorStop(1.00, gray(0.32));
    hctx.fillStyle = hg;
    hctx.fillRect(x0, 0, cw, S);

    // Roughness & AO: glossy burnished rib (0.30) vs oxidized verdigris pan (0.48-0.60)
    const panRough = 0.48 + rng() * 0.12;
    rctx.fillStyle = rao(panRough, 0.96);
    rctx.fillRect(x0, 0, cw, S);
    rctx.fillStyle = rao(0.30, 0.98);
    rctx.fillRect(x0 + 2, 0, 9, S);
    rctx.fillStyle = rao(0.66, 0.72);
    rctx.fillRect(x0 + 12, 0, 6, S);

    // Broad vertical rain-patina wash streaks down each copper sheet (16-28 px wide)
    for (let s = 0; s < 2; s++) {
      const sx = x0 + 20 + rng() * (cw - 36);
      const sw = 14 + rng() * 18;
      ctx.fillStyle = s === 0 ? 'rgba(136,198,174,0.14)' : 'rgba(34,62,52,0.14)';
      ctx.fillRect(sx, 0, sw, S);
    }
  }

  // Two clear soldered horizontal cross-lock sheet seams per tile (staggered slightly across pans)
  for (let c = 0; c < cols; c++) {
    const x0 = c * cw;
    const offY = (c % 2) * 128;
    for (const baseY of [128, 384]) {
      const y = (baseY + offY) % S;
      ctx.fillStyle = 'rgba(16,32,26,0.40)';
      ctx.fillRect(x0, y, cw, 6);
      ctx.fillStyle = 'rgba(195,240,220,0.24)';
      ctx.fillRect(x0, y + 6, cw, 4);
      hctx.fillStyle = gray(0.28);
      hctx.fillRect(x0, y, cw, 5);
      hctx.fillStyle = gray(0.68);
      hctx.fillRect(x0, y + 5, cw, 5);
      rctx.fillStyle = rao(0.68, 0.78);
      rctx.fillRect(x0, y, cw, 7);
    }
  }

  // Broad verdigris patina clouds & subtle aged-bronze warmth
  brushMottle(ctx, rng, 80, 0x82bfa8, 0x2a493e, 20, 58, 0.18);
  brushMottle(ctx, rng, 28, 0x6f5b42, 0x3b685a, 16, 40, 0.10);
}

// ============================================================================
// Layer 6: Weathered Dark Cedar Timber & Planks (longitudinal planks along U)
// Horizontal plank courses & flowing longitudinal grain along U match long cedar
// benches, eave fascias, and timber friezes (eliminating aligned vertical zebra
// cuts on Mackay Stadium seats while keeping warm cedar grain on posts & ribs).
// ============================================================================
function paintWood(ctx, mctx, hctx, rctx) {
  const rng = makeRng(307);
  mctx.fillStyle = '#000000';
  mctx.fillRect(0, 0, S, S);

  // Subtle warm-umber plank groove base
  ctx.fillStyle = '#3e2616';
  ctx.fillRect(0, 0, S, S);
  hctx.fillStyle = gray(0.46);
  hctx.fillRect(0, 0, S, S);
  rctx.fillStyle = rao(0.88, 0.84);
  rctx.fillRect(0, 0, S, S);

  // Tightly harmonized weathered dark-cedar palette centered on #543520
  const planks = [0x50321e, 0x573823, 0x52341f, 0x5a3a24, 0x4f311d, 0x563722];
  const rows = 6;
  const rh = S / rows; // 85.33 px horizontal planks along U
  const seam = 3.5;

  for (let row = 0; row < rows; row++) {
    const y0 = row * rh + seam * 0.5;
    const ph = rh - seam;
    const [r, g, b] = hexRgb(planks[row % planks.length]);
    const j = (rng() - 0.5) * 7;
    const pr = r + j, pg = g + j * 0.84, pb = b + j * 0.68;

    // Gentle crowned plank shading across plank height (V)
    const grad = ctx.createLinearGradient(0, y0, 0, y0 + ph);
    grad.addColorStop(0.00, rgb(pr - 7, pg - 5, pb - 4));
    grad.addColorStop(0.14, rgb(pr + 6, pg + 5, pb + 4));
    grad.addColorStop(0.42, rgb(pr + 2, pg + 2, pb + 1));
    grad.addColorStop(0.86, rgb(pr - 2, pg - 2, pb - 1));
    grad.addColorStop(1.00, rgb(pr - 8, pg - 6, pb - 4));
    ctx.fillStyle = grad;
    ctx.fillRect(0, y0, S, ph);

    // Smooth chamfered height profile across plank height
    const hg = hctx.createLinearGradient(0, y0, 0, y0 + ph);
    hg.addColorStop(0.00, gray(0.54));
    hg.addColorStop(0.14, gray(0.80));
    hg.addColorStop(0.50, gray(0.84));
    hg.addColorStop(0.86, gray(0.79));
    hg.addColorStop(1.00, gray(0.52));
    hctx.fillStyle = hg;
    hctx.fillRect(0, y0, S, ph);

    // Broad band-limited flowing longitudinal cedar grain along U (seamlessly X-periodic)
    const phase = rng() * Math.PI * 2;
    for (let k = 0; k < 5; k++) {
      const gy = y0 + 8 + ((k + 0.5) / 5) * (ph - 16);
      const gw = 7 + rng() * 9;
      const d = (k % 2 === 0 ? 1 : -1) * (8 + rng() * 6);
      ctx.strokeStyle = rgb(pr + d, pg + d * 0.84, pb + d * 0.68, 0.24);
      ctx.lineWidth = gw;
      hctx.strokeStyle = k % 2 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)';
      hctx.lineWidth = gw;
      ctx.beginPath();
      hctx.beginPath();
      for (let x = 0; x <= S; x += 32) {
        const wave = Math.sin((x / S) * Math.PI * 2 + phase + k * 0.8) * 4.0;
        const py = Math.max(y0 + 5, Math.min(y0 + ph - 5, gy + wave));
        if (x === 0) { ctx.moveTo(x, py); hctx.moveTo(x, py); }
        else { ctx.lineTo(x, py); hctx.lineTo(x, py); }
      }
      ctx.stroke();
      hctx.stroke();
    }

    rctx.fillStyle = rao(0.73 + rng() * 0.06, 0.96);
    rctx.fillRect(0, y0 + 2, S, ph - 4);
  }

  // Soft broad organic cedar patina (zero repeating cross-row stripes)
  brushMottle(ctx, rng, 56, 0x6b472b, 0x3b2313, 24, 62, 0.11);
}

// ============================================================================
// Layer 7: Tiered Sierra Stone-Arcade Carriage Deck (Parking Complexes)
// Clearer structural concrete/granite horizontal deck slabs, visible open-air
// safety-rail gap, deep interior shadow bays & recessed night ceiling strips.
// ============================================================================
function paintGarageArcade(ctx, mctx, hctx, rctx) {
  const rng = makeRng(308);
  mctx.fillStyle = '#000000';
  mctx.fillRect(0, 0, S, S);

  // Deep shadowy open parking deck interior
  const bg = ctx.createLinearGradient(0, 0, 0, S);
  bg.addColorStop(0, '#141210');
  bg.addColorStop(0.45, '#221f1c');
  bg.addColorStop(1, '#2c2823');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, S, S);
  hctx.fillStyle = gray(0.06);
  hctx.fillRect(0, 0, S, S);
  rctx.fillStyle = rao(0.96, 0.42);
  rctx.fillRect(0, 0, S, S);

  // Subtle recessed interior ceiling beam & fluorescent/lantern strip (glows softly at night inside open bays!)
  ctx.fillStyle = '#332f29';
  ctx.fillRect(0, 92, S, 36);
  mctx.fillStyle = '#747474';
  mctx.fillRect(20, 98, S - 40, 26);

  // Interior recessed structural columns visible in shadow
  ctx.fillStyle = '#38342e';
  for (const cx of [112, 282, 452]) {
    ctx.fillRect(cx, 72, 28, 240);
    ctx.fillStyle = 'rgba(220,210,192,0.07)';
    ctx.fillRect(cx, 72, 6, 240);
    ctx.fillStyle = '#38342e';
  }

  // Heavy horizontal Sierra granite deck slabs (bold 2-course spandrels instead of tiny muddy rows!)
  const stones = [0x9c9588, 0x8b8579, 0xaaa192, 0x807a6f];
  const drawDeckSlab = (y0, h, rows) => {
    ctx.fillStyle = '#433d35';
    ctx.fillRect(0, y0, S, h);
    hctx.fillStyle = gray(0.28);
    hctx.fillRect(0, y0, S, h);
    rctx.fillStyle = rao(0.94, 0.72);
    rctx.fillRect(0, y0, S, h);
    const rh = h / rows;
    const cols = 4;
    const cw = S / cols;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * (cw * 0.5);
      for (let c = -1; c <= cols; c++) {
        const [sr, sg, sb] = hexRgb(stones[Math.floor(rng() * stones.length)]);
        const j = (rng() - 0.5) * 18;
        const bx = c * cw + off + 3;
        const by = y0 + r * rh + 3;
        const bw = cw - 6, bh = rh - 6;
        const g = ctx.createLinearGradient(0, by, 0, by + bh);
        g.addColorStop(0, rgb(sr + j + 14, sg + j + 13, sb + j + 10));
        g.addColorStop(1, rgb(sr + j - 14, sg + j - 13, sb + j - 11));
        ctx.fillStyle = g;
        ctx.fillRect(bx, by, bw, bh);
        paintBevelHeight(hctx, bx, by, bw, bh, 0.34, 0.86, 5, 0.04);
        rctx.fillStyle = rao(0.79, 0.94);
        rctx.fillRect(bx + 2, by + 2, bw - 4, bh - 4);
      }
    }
  };

  // Top ceiling beam spandrel (0..70) & lower parapet slab (314..512)
  drawDeckSlab(0, 70, 1);
  drawDeckSlab(314, 198, 2);

  // Three sturdy chamfered dressed-granite arcade piers + arch haunches framing 3 open carriage bays
  const bayW = S / 3;
  for (let i = 0; i < 3; i++) {
    const x0 = i * bayW;
    const pg = ctx.createLinearGradient(x0, 0, x0 + 36, 0);
    pg.addColorStop(0, '#aba496');
    pg.addColorStop(0.25, '#958e81');
    pg.addColorStop(0.82, '#7d776b');
    pg.addColorStop(1, '#5d584e');
    ctx.fillStyle = pg;
    ctx.fillRect(x0, 68, 36, 248);
    paintBevelHeight(hctx, x0, 68, 36, 248, 0.30, 0.92, 6, 0);
    rctx.fillStyle = rao(0.78, 0.95);
    rctx.fillRect(x0 + 3, 68, 30, 248);

    // Block glow mask behind solid pier
    mctx.fillStyle = '#000000';
    mctx.fillRect(x0 - 4, 0, 46, S);

    // Shallow stone arch haunches at top of each bay
    ctx.fillStyle = '#8b8477';
    ctx.beginPath();
    ctx.moveTo(x0 + 34, 68);
    ctx.lineTo(x0 + bayW, 68);
    ctx.lineTo(x0 + bayW, 112);
    ctx.quadraticCurveTo(x0 + 34 + (bayW - 34) * 0.5, 62, x0 + 34, 112);
    ctx.closePath();
    ctx.fill();
    hctx.fillStyle = gray(0.84);
    hctx.beginPath();
    hctx.moveTo(x0 + 34, 68);
    hctx.lineTo(x0 + bayW, 68);
    hctx.lineTo(x0 + bayW, 112);
    hctx.quadraticCurveTo(x0 + 34 + (bayW - 34) * 0.5, 62, x0 + 34, 112);
    hctx.closePath();
    hctx.fill();
  }
  mctx.fillStyle = '#000000';
  mctx.fillRect(0, 0, S, 94);
  mctx.fillRect(0, 250, S, S - 250);

  // Crisp dressed-sandstone deck coping + dark-cedar/iron open safety rail with open air gap below
  ctx.fillStyle = '#d8ccb5';
  ctx.fillRect(0, 300, S, 18);
  ctx.fillStyle = 'rgba(255,250,240,0.28)';
  ctx.fillRect(0, 300, S, 5);
  paintBevelHeight(hctx, 0, 300, S, 18, 0.45, 0.96, 4, 0.06);
  rctx.fillStyle = rao(0.82, 0.98);
  rctx.fillRect(0, 300, S, 18);

  // Horizontal cedar guard rail above open gap
  ctx.fillStyle = '#563923';
  ctx.fillRect(0, 260, S, 16);
  ctx.fillStyle = 'rgba(255,214,165,0.20)';
  ctx.fillRect(0, 260, S, 4);
  paintBevelHeight(hctx, 0, 260, S, 16, 0.35, 0.88, 4, 0.05);
  rctx.fillStyle = rao(0.74, 0.90);
  rctx.fillRect(0, 260, S, 16);

  ctx.fillStyle = 'rgba(16,10,6,0.42)';
  ctx.fillRect(0, 70, S, 12);
  brushMottle(ctx, rng, 55, 0x525a3c, 0x3b342b, 16, 42, 0.08);
}

// ============================================================================
// Layer 8: Dressed Sierra Sandstone / Limestone Ashlar (5 monumental courses)
// Seamless in X & Y, NO per-tile edgeAO (eliminates repeating dark bands every
// 3.8 m across Lawlor Events Center's sandstone drum and Church Fine Arts!).
// ============================================================================
function paintSandstone(ctx, mctx, hctx, rctx) {
  const rng = makeRng(309);
  mctx.fillStyle = '#000000';
  mctx.fillRect(0, 0, S, S);

  // Warm recessed rusticated mortar bed
  ctx.fillStyle = '#8b7d67';
  ctx.fillRect(0, 0, S, S);
  hctx.fillStyle = gray(0.20);
  hctx.fillRect(0, 0, S, S);
  rctx.fillStyle = rao(0.95, 0.68);
  rctx.fillRect(0, 0, S, S);

  // Frozen Sierra sandstone palette centered on #cfc0a4
  const tones = [0xd6c7ac, 0xc8b89b, 0xe0d3ba, 0xbcae92, 0xd1c1a3, 0xc3b397];
  const courseHeights = [112, 92, 108, 96, 104]; // sum = 512 (68-82 cm classical ashlar on 3.8 m tile!)
  const joint = 9.0; // ~4.5 texels on low -> legible rusticated ashlar even at 40 m on a phone!

  let y0 = 0;
  for (let r = 0; r < courseHeights.length; r++) {
    const ch = courseHeights[r];
    const blockCount = r % 2 === 0 ? 4 : 3;
    const weights = [];
    for (let c = 0; c < blockCount; c++) weights.push(0.78 + rng() * 0.46);
    const segs = partitionRow(rng, weights);
    const shift = ((r * 167) + Math.floor(rng() * 34)) % S;

    for (let c = 0; c < segs.length; c++) {
      const [sx, sw] = segs[c];
      const bx = ((sx + shift) % S) + joint * 0.5;
      const by = y0 + joint * 0.5;
      const bw = Math.max(36, sw - joint);
      const bh = ch - joint;

      const [sr, sg, sb] = hexRgb(tones[Math.floor(rng() * tones.length)]);
      const j = (rng() - 0.5) * 24;
      const br = sr + j, bg = sg + j * 0.95, bb = sb + j * 0.88;

      drawWrapped(bx, by, bw, bh, (rx, ry) => {
        const g = ctx.createLinearGradient(0, ry, 0, ry + bh);
        g.addColorStop(0, rgb(br + 18, bg + 16, bb + 13));
        g.addColorStop(0.14, rgb(br + 5, bg + 4, bb + 3));
        g.addColorStop(0.84, rgb(br - 6, bg - 6, bb - 5));
        g.addColorStop(1, rgb(br - 20, bg - 19, bb - 17));
        ctx.fillStyle = g;
        ctx.fillRect(rx, ry, bw, bh);

        // Subtle horizontal sedimentary sandstone strata (broad 14-22 px bands, low contrast)
        for (let b = 0; b < 2; b++) {
          const sy = ry + 14 + rng() * Math.max(8, bh - 34);
          ctx.fillStyle = b === 0 ? 'rgba(252,244,228,0.10)' : 'rgba(98,84,62,0.09)';
          ctx.fillRect(rx + 6, sy, bw - 12, 12 + rng() * 10);
        }

        // Soft cast shadow lip directly under stone block into rusticated bed joint
        ctx.fillStyle = 'rgba(42,34,24,0.32)';
        ctx.fillRect(rx, ry + bh, bw, 4);
      });

      const proud = 0.82 + rng() * 0.14;
      const tilt = (rng() - 0.4) * 0.07;
      paintBevelHeight(hctx, bx, by, bw, bh, 0.22, proud, 7.5, tilt);
      fillWrappedRect(rctx, bx + 4, by + 4, Math.max(8, bw - 8), Math.max(8, bh - 8), rao(0.78 + rng() * 0.08, 0.95 + rng() * 0.05));
    }
    y0 += ch;
  }

  brushMottle(ctx, rng, 65, 0xede2cc, 0x807058, 22, 56, 0.09);
}

// ============================================================================
// Layer 9: Recessed Bronze-and-Cedar Mullioned Civic Glazing
// Preserves 4-bay vertical x 3-row transom structure & clean alpha emissive mask.
// ============================================================================
function paintCivicGlass(ctx, mctx, hctx, rctx) {
  const rng = makeRng(310);

  // Deep reflective glass interior gradient
  const g = ctx.createLinearGradient(0, 0, 0, S);
  g.addColorStop(0, '#506b7f');
  g.addColorStop(0.35, '#314556');
  g.addColorStop(0.75, '#21303d');
  g.addColorStop(1, '#1a242e');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  hctx.fillStyle = gray(0.16);
  hctx.fillRect(0, 0, S, S);
  rctx.fillStyle = rao(0.18, 0.88);
  rctx.fillRect(0, 0, S, S);

  // Subtle per-bay interior architectural variation (breaks identical-stamp feel on wide atriums!)
  const glintW = [66, 48, 78, 56];
  const glintH = [140, 108, 162, 124];
  for (let i = 0; i < 4; i++) {
    const x0 = i * 128;
    // Slight subtle room tone shift per vertical bay
    ctx.fillStyle = i % 2 === 0 ? 'rgba(130,170,198,0.06)' : 'rgba(18,28,36,0.08)';
    ctx.fillRect(x0 + 8, 24, 112, S - 48);
    // Recessed horizontal interior ceiling slab shadow behind upper glazing
    ctx.fillStyle = 'rgba(12,18,24,0.16)';
    ctx.fillRect(x0 + 8, 28, 112, 34);
    ctx.fillRect(x0 + 8, 192, 112, 22);
    // Varied soft sky reflection
    ctx.fillStyle = 'rgba(225,240,252,0.10)';
    ctx.beginPath();
    ctx.moveTo(x0 + 12, 26);
    ctx.lineTo(x0 + 12 + glintW[i], 26);
    ctx.lineTo(x0 + 12, 26 + glintH[i]);
    ctx.closePath();
    ctx.fill();
  }
  brushMottle(ctx, rng, 45, 0x7092a8, 0x16222c, 22, 56, 0.09);

  // Emissive mask (interior panes glow warmly at dusk/night, dark mullions stay crisply silhouetted!)
  const mg = mctx.createLinearGradient(0, 0, 0, S);
  mg.addColorStop(0, '#b8b8b8');
  mg.addColorStop(0.42, '#f5f5f5');
  mg.addColorStop(0.84, '#d8d8d8');
  mg.addColorStop(1, '#686868');
  mctx.fillStyle = mg;
  mctx.fillRect(0, 0, S, S);

  // Heavy beveled dark-cedar & aged-bronze mullion grid (>= 12-16 px -> reads cleanly at 15-40 m!)
  const drawFrame = (x, y, w, h, color = '#3c291b', vert = false) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'rgba(218,188,142,0.22)';
    if (vert) ctx.fillRect(x + 2, y, 3, h);
    else ctx.fillRect(x, y + 2, w, 3);
    ctx.fillStyle = 'rgba(16,10,6,0.34)';
    if (vert) ctx.fillRect(x + w - 3, y, 3, h);
    else ctx.fillRect(x, y + h - 3, w, 3);
    mctx.fillStyle = '#000000';
    mctx.fillRect(x, y, w, h);
    paintBevelHeight(hctx, x, y, w, h, 0.25, 0.88, 4, 0);
    rctx.fillStyle = rao(0.56, 0.82);
    rctx.fillRect(x, y, w, h);
  };
  drawFrame(0, 0, S, 28, '#47301f', false);
  drawFrame(0, S - 26, S, 26, '#47301f', false);
  for (let i = 0; i <= 4; i++) {
    const w = 16;
    const x = i === 0 ? 0 : i === 4 ? S - w : i * 128 - w * 0.5;
    drawFrame(x, 0, w, S, i % 2 === 0 ? '#3b2618' : '#4a3525', true);
  }
  drawFrame(0, 178, S, 14, '#3d2a1d', false);
  drawFrame(0, 342, S, 12, '#3d2a1d', false);
}

// ============================================================================
// Secondary Environment Textures (flagstone path, foliage, water, tree bark)
// ============================================================================

// Hand-painted Sierra flagstone & worn-earth path ribbon texture
function makeFlagstonePath(size, renderer, tracker) {
  const { cv, ctx } = makeCanvas(size);
  const rng = makeRng(311);

  ctx.fillStyle = '#927b59';
  ctx.fillRect(0, 0, S, S);
  brushMottle(ctx, rng, 130, 0xb59b74, 0x6b583e, 14, 42, 0.22);

  const stones = [0xb6ac9b, 0xa49b8b, 0xc4b9a5, 0x938a7c, 0xbca98e];
  const rows = 6;
  const cols = 4;
  const rh = S / rows;
  const cw = (S * 0.78) / cols;
  const mx = S * 0.11;

  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (cw * 0.44);
    for (let c = 0; c < cols; c++) {
      const sx = mx + c * cw + off - (r % 2 ? cw * 0.22 : 0) + (rng() - 0.5) * 8;
      const sy = r * rh + (rng() - 0.5) * 5;
      const sw = cw - 9 + (rng() - 0.5) * 6;
      const sh = rh - 10 + (rng() - 0.5) * 5;
      if (sx < mx - 8 || sx + sw > S - mx + 8) continue;
      const [sr, sg, sb] = hexRgb(stones[Math.floor(rng() * stones.length)]);
      const v = (rng() - 0.5) * 24;
      drawWrapped(sx, sy, sw, sh, (rx, ry) => {
        ctx.fillStyle = 'rgba(24,16,10,0.36)';
        ctx.beginPath(); ctx.roundRect(rx + 2, ry + 4, sw, sh, 9); ctx.fill();
        const g = ctx.createLinearGradient(0, ry, 0, ry + sh);
        g.addColorStop(0, rgb(sr + v + 18, sg + v + 16, sb + v + 13));
        g.addColorStop(1, rgb(sr + v - 16, sg + v - 15, sb + v - 13));
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.roundRect(rx, ry, sw, sh, 9); ctx.fill();
      });
    }
  }

  // Soft worn earth shoulders along left & right edges so flagstones settle into lawns
  const lf = ctx.createLinearGradient(0, 0, S * 0.16, 0);
  lf.addColorStop(0, 'rgba(130,110,76,0.88)');
  lf.addColorStop(1, 'rgba(130,110,76,0)');
  ctx.fillStyle = lf;
  ctx.fillRect(0, 0, S * 0.16, S);

  const rf = ctx.createLinearGradient(S * 0.84, 0, S, 0);
  rf.addColorStop(0, 'rgba(130,110,76,0)');
  rf.addColorStop(1, 'rgba(130,110,76,0.88)');
  ctx.fillStyle = rf;
  ctx.fillRect(S * 0.84, 0, S * 0.16, S);

  return finishCanvasTex(cv, 'p2_path_flagstone', { repeat: true, renderer, tracker });
}

// Painterly alpha-cutout foliage clusters (broadleaf & pine — exact silhouette preserved)
function makeFoliageTex(kind, size, renderer, tracker) {
  const { cv, ctx } = makeCanvas(size);
  const rng = makeRng(kind === 'pine' ? 312 : 313);
  ctx.clearRect(0, 0, S, S);
  const cx = S * 0.5, cy = S * 0.5;

  if (kind === 'pine') {
    for (let layer = 0; layer < 3; layer++) {
      const count = 46;
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.25;
        const dist = (36 + rng() * 156) * (1 - layer * 0.14);
        const lx = cx + Math.cos(a) * dist;
        const ly = cy + Math.sin(a) * dist;
        const shade = layer === 0 ? 148 : layer === 1 ? 196 : 244;
        const t = (rng() - 0.5) * 26;
        ctx.save();
        ctx.translate(lx, ly);
        ctx.rotate(a);
        ctx.fillStyle = rgb(shade * 0.82 + t, shade + t, shade * 0.86 + t, 0.96);
        ctx.beginPath();
        ctx.moveTo(-28, 0);
        ctx.lineTo(36, -14);
        ctx.lineTo(56, 0);
        ctx.lineTo(36, 14);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
  } else {
    for (let i = 0; i < 110; i++) {
      const a = rng() * Math.PI * 2;
      const rad = Math.sqrt(rng()) * 184;
      const lx = cx + Math.cos(a) * rad;
      const ly = cy + Math.sin(a) * rad;
      const topBias = 1 - ly / S;
      const val = 160 + topBias * 92 + (rng() - 0.5) * 28;
      const rw = 30 + rng() * 36;
      const rh = 22 + rng() * 26;
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(rng() * Math.PI);
      ctx.fillStyle = rgb(val * 0.98, val * 1.02, val * 0.91, 0.98);
      ctx.beginPath();
      ctx.ellipse(0, 0, rw, rh, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  return finishCanvasTex(cv, `p2_foliage_${kind}`, { repeat: false, renderer, tracker });
}

// Tranquil multi-scale Sierra water ripples (softer, non-streaky, frozen #2a6274 palette)
function makeWaterTex(size, renderer, tracker) {
  const { cv, ctx } = makeCanvas(size);
  const rng = makeRng(314);
  ctx.fillStyle = '#2a6274';
  ctx.fillRect(0, 0, S, S);
  brushMottle(ctx, rng, 110, 0x225364, 0x4c8796, 28, 86, 0.20);
  brushMottle(ctx, rng, 55, 0x629ca9, 0x1e4a59, 18, 46, 0.12);
  for (let i = 0; i < 42; i++) {
    const x = rng() * S, y = rng() * S, len = 46 + rng() * 94;
    const dy = (rng() - 0.5) * 22;
    ctx.strokeStyle = 'rgba(154,208,218,0.16)';
    ctx.lineWidth = 4.5 + rng() * 4.5;
    ctx.lineCap = 'round';
    for (const ox of [-S, 0, S]) {
      for (const oy of [-S, 0, S]) {
        if (x + ox < -len || x + ox > S + len || y + oy < -24 || y + oy > S + 24) continue;
        ctx.beginPath();
        ctx.moveTo(x + ox, y + oy);
        ctx.quadraticCurveTo(x + ox + len * 0.5, y + oy + dy, x + ox + len, y + oy);
        ctx.stroke();
      }
    }
  }
  return finishCanvasTex(cv, 'p2_water', { repeat: true, renderer, tracker });
}

// Broad furrowed Sierra pine/elm bark ridges (frozen #4c3726 palette, zero 2px noise)
function makeBarkTex(size, renderer, tracker) {
  const { cv, ctx } = makeCanvas(size);
  const rng = makeRng(315);
  const [r, g, b] = hexRgb(0x4c3726);
  ctx.fillStyle = rgb(r - 12, g - 9, b - 7);
  ctx.fillRect(0, 0, S, S);
  const cols = 10;
  const cw = S / cols;
  for (let c = 0; c < cols; c++) {
    const x = c * cw + 4;
    const w = cw - 8;
    const d = (rng() - 0.5) * 26;
    const bg = ctx.createLinearGradient(x, 0, x + w, 0);
    bg.addColorStop(0, rgb(r + d - 20, g + d * 0.85 - 16, b + d * 0.72 - 12));
    bg.addColorStop(0.35, rgb(r + d + 16, g + d * 0.85 + 13, b + d * 0.72 + 10));
    bg.addColorStop(1, rgb(r + d - 18, g + d * 0.85 - 14, b + d * 0.72 - 10));
    ctx.fillStyle = bg;
    ctx.fillRect(x, 0, w, S);
  }
  brushMottle(ctx, rng, 55, 0x6f533b, 0x261a10, 16, 40, 0.16);
  return finishCanvasTex(cv, 'p2_bark', { repeat: true, renderer, tracker });
}

function finishCanvasTex(cv, name, { repeat = true, renderer = null, tracker = null } = {}) {
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  if (renderer?.capabilities) {
    tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  }
  tex.needsUpdate = true;
  if (tracker) {
    tracker.push({ name, width: cv.width, height: cv.height, layers: 1, vramBytes: Math.round(cv.width * cv.height * 4 * 1.3333) });
  }
  return tex;
}

// Tileable 3x3 Scharr tangent-space normal baker: height (R) + rough/ao (RG) -> RGBA8 (nx, ny, rough, ao)
function bakeLayerDetail(hData, rData, out, dstOff, D, strength) {
  const mask = D - 1;
  const H = (x, y) => hData[(((y & mask) * D + (x & mask)) << 2)] * (1 / 255);
  for (let y = 0; y < D; y++) {
    const ym = (y - 1) & mask;
    const yp = (y + 1) & mask;
    for (let x = 0; x < D; x++) {
      const xm = (x - 1) & mask;
      const xp = (x + 1) & mask;
      const h00 = H(xm, ym), h10 = H(x, ym), h20 = H(xp, ym);
      const h01 = H(xm, y),                  h21 = H(xp, y);
      const h02 = H(xm, yp), h12 = H(x, yp), h22 = H(xp, yp);
      const gx = (-3 * h00 + 3 * h20 - 10 * h01 + 10 * h21 - 3 * h02 + 3 * h22) * (1 / 32);
      const gy = (-3 * h00 - 10 * h10 - 3 * h20 + 3 * h02 + 10 * h12 + 3 * h22) * (1 / 32);
      const nx = -gx * strength;
      const ny = -gy * strength;
      const inv = 1 / Math.hypot(nx, ny, 1.0);
      const p = (y * D + x) << 2;
      out[dstOff + p]     = clamp255((nx * inv) * 127.5 + 127.5);
      out[dstOff + p + 1] = clamp255((ny * inv) * 127.5 + 127.5);
      out[dstOff + p + 2] = rData[p];
      out[dstOff + p + 3] = rData[p + 1];
    }
  }
}

/**
 * Build the complete Phase 2 Direction C texture pack.
 * High/medium quality uses 512x512 crisp architectural layers; low quality uses 256x256 for phone VRAM & load budgets.
 * Paired 256x256x10 RGBA8 tangent-normal/roughness/cavity-AO array (`archDetail`) gives crisp relief lighting at 5-40 m.
 */
export function createRealmP2Textures(renderer, quality = 'high') {
  const t0 = performance.now();
  const isLow = quality === 'low';
  const layerSize = isLow ? 256 : 512;
  const detailSize = 256;
  const tracker = [];

  // Per-layer relief normal strengths calibrated for sculpted 5-40 m lighting without plastic glare or shimmer
  const layers = [
    { fn: paintStone,        strength: 2.8 }, // 0 STONE
    { fn: paintBrickWin,     strength: 3.0 }, // 1 BRICK_WIN
    { fn: paintTimberWin,    strength: 3.2 }, // 2 TIMBER_WIN
    { fn: paintBrickPlain,   strength: 3.0 }, // 3 BRICK_PLAIN
    { fn: paintSlate,        strength: 3.6 }, // 4 SLATE
    { fn: paintCopper,       strength: 2.8 }, // 5 COPPER
    { fn: paintWood,         strength: 2.7 }, // 6 WOOD
    { fn: paintGarageArcade, strength: 3.2 }, // 7 GARAGE
    { fn: paintSandstone,    strength: 2.8 }, // 8 SANDSTONE
    { fn: paintCivicGlass,   strength: 2.4 }, // 9 CIVIC_GLASS
  ];

  // Reuse scratch canvases so we only allocate once
  const { cv: colCv, ctx: colCtx } = makeCanvas(layerSize);
  const { cv: maskCv, ctx: maskCtx } = makeCanvas(layerSize);
  const { cv: hCv, ctx: hCtx } = makeCanvas(detailSize);
  const { cv: rCv, ctx: rCtx } = makeCanvas(detailSize);

  const layerBytes = layerSize * layerSize * 4;
  const arrayData = new Uint8Array(layerBytes * LAYER_COUNT);
  const detailBytes = detailSize * detailSize * 4;
  const detailData = new Uint8Array(detailBytes * LAYER_COUNT);

  for (let i = 0; i < LAYER_COUNT; i++) {
    colCtx.save(); maskCtx.save(); hCtx.save(); rCtx.save();
    colCtx.setTransform(layerSize / S, 0, 0, layerSize / S, 0, 0);
    maskCtx.setTransform(layerSize / S, 0, 0, layerSize / S, 0, 0);
    hCtx.setTransform(detailSize / S, 0, 0, detailSize / S, 0, 0);
    rCtx.setTransform(detailSize / S, 0, 0, detailSize / S, 0, 0);
    layers[i].fn(colCtx, maskCtx, hCtx, rCtx);
    colCtx.restore(); maskCtx.restore(); hCtx.restore(); rCtx.restore();

    const rgbData = colCtx.getImageData(0, 0, layerSize, layerSize).data;
    const emData = maskCtx.getImageData(0, 0, layerSize, layerSize).data;
    const dstOff = i * layerBytes;
    for (let p = 0; p < layerBytes; p += 4) {
      arrayData[dstOff + p] = rgbData[p];
      arrayData[dstOff + p + 1] = rgbData[p + 1];
      arrayData[dstOff + p + 2] = rgbData[p + 2];
      // Alpha carries pixel-accurate emissive window mask (0 = masonry/mullion, 1..255 = glass pane)
      arrayData[dstOff + p + 3] = emData[p];
    }

    const hData = hCtx.getImageData(0, 0, detailSize, detailSize).data;
    const rData = rCtx.getImageData(0, 0, detailSize, detailSize).data;
    bakeLayerDetail(hData, rData, detailData, i * detailBytes, detailSize, layers[i].strength);
  }

  const maxAniso = renderer?.capabilities ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 1;

  // RGBA8 (NoColorSpace) ensures WebGL 2 hardware generateMipmap succeeds cleanly; shader decodes sRGB->linear.
  const archArray = new THREE.DataArrayTexture(arrayData, layerSize, layerSize, LAYER_COUNT);
  archArray.format = THREE.RGBAFormat;
  archArray.type = THREE.UnsignedByteType;
  archArray.colorSpace = THREE.NoColorSpace;
  archArray.wrapS = THREE.RepeatWrapping;
  archArray.wrapT = THREE.RepeatWrapping;
  archArray.generateMipmaps = true;
  archArray.minFilter = THREE.LinearMipmapLinearFilter;
  archArray.magFilter = THREE.LinearFilter;
  archArray.anisotropy = maxAniso;
  archArray.needsUpdate = true;

  // Paired linear RGBA8 detail array (R=nx, G=ny, B=roughness, A=cavityAO), mipmapped with hardware trilinear + aniso
  const archDetail = new THREE.DataArrayTexture(detailData, detailSize, detailSize, LAYER_COUNT);
  archDetail.format = THREE.RGBAFormat;
  archDetail.type = THREE.UnsignedByteType;
  archDetail.colorSpace = THREE.NoColorSpace;
  archDetail.wrapS = THREE.RepeatWrapping;
  archDetail.wrapT = THREE.RepeatWrapping;
  archDetail.generateMipmaps = true;
  archDetail.minFilter = THREE.LinearMipmapLinearFilter;
  archDetail.magFilter = THREE.LinearFilter;
  archDetail.anisotropy = maxAniso;
  archDetail.needsUpdate = true;

  // Expose paired detail array via userData so frozen skin.js -> createRealmArchMaterial(textures.archArray) picks it up seamlessly
  archArray.userData.detailArray = archDetail;

  tracker.push({
    name: `p2_arch_array_${layerSize}x${layerSize}x${LAYER_COUNT}`,
    width: layerSize,
    height: layerSize,
    layers: LAYER_COUNT,
    vramBytes: Math.round(layerSize * layerSize * 4 * LAYER_COUNT * 1.3333),
  });
  tracker.push({
    name: `p2_arch_detail_${detailSize}x${detailSize}x${LAYER_COUNT}`,
    width: detailSize,
    height: detailSize,
    layers: LAYER_COUNT,
    vramBytes: Math.round(detailSize * detailSize * 4 * LAYER_COUNT * 1.3333),
  });

  const path = makeFlagstonePath(isLow ? 256 : 512, renderer, tracker);
  const foliageLeaf = makeFoliageTex('leaf', 256, renderer, tracker);
  const foliagePine = makeFoliageTex('pine', 256, renderer, tracker);
  const water = makeWaterTex(256, renderer, tracker);
  const bark = makeBarkTex(128, renderer, tracker);

  const totalVramBytes = tracker.reduce((s, x) => s + x.vramBytes, 0);

  return {
    archArray,
    archDetail,
    path,
    foliageLeaf,
    foliagePine,
    water,
    bark,
    stats: {
      buildMs: Math.round(performance.now() - t0),
      layerSize,
      detailSize,
      count: tracker.length,
      totalVramBytes,
      totalVramMB: +(totalVramBytes / (1024 * 1024)).toFixed(2),
      items: tracker,
    },
    dispose() {
      archArray.dispose();
      archDetail.dispose();
      path.dispose();
      foliageLeaf.dispose();
      foliagePine.dispose();
      water.dispose();
      bark.dispose();
    },
  };
}
