// Procedural hand-painted low-resolution texture library for the Realm style proof.
// Generates deterministic 256x256 tileable diffuse & emissive canvas textures inspired by
// early-2000s painterly 3D RPG craft: visible brushwork, baked ambient occlusion, weathered
// mortar/wood/tile relief, and alpha-cutout foliage clusters. Zero external image downloads.

import * as THREE from 'three';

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

function hexToRgb(hex) {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

function paintBrushNoise(ctx, w, h, rng, count, colorA, colorB, minR, maxR, alphaMax = 0.16) {
  const [r1, g1, b1] = hexToRgb(colorA);
  const [r2, g2, b2] = hexToRgb(colorB);
  for (let i = 0; i < count; i++) {
    const t = rng();
    const x = rng() * w;
    const y = rng() * h;
    const rw = minR + rng() * (maxR - minR);
    const rh = rw * (0.35 + rng() * 0.9);
    const r = r1 + (r2 - r1) * t;
    const g = g1 + (g2 - g1) * t;
    const b = b1 + (b2 - b1) * t;
    ctx.fillStyle = rgb(r, g, b, 0.04 + rng() * alphaMax);
    for (const ox of [-w, 0, w]) {
      if (x + ox < -maxR || x + ox > w + maxR) continue;
      for (const oy of [-h, 0, h]) {
        if (y + oy < -maxR || y + oy > h + maxR) continue;
        ctx.beginPath();
        ctx.ellipse(x + ox, y + oy, rw, rh, rng() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

function paintEdgeAO(ctx, w, h, topStrength = 0.28, botStrength = 0.34, topFrac = 0.18, botFrac = 0.22) {
  if (topStrength > 0) {
    const gt = ctx.createLinearGradient(0, 0, 0, h * topFrac);
    gt.addColorStop(0, `rgba(18,12,8,${topStrength})`);
    gt.addColorStop(1, 'rgba(18,12,8,0)');
    ctx.fillStyle = gt;
    ctx.fillRect(0, 0, w, h * topFrac);
  }
  if (botStrength > 0) {
    const gb = ctx.createLinearGradient(0, h * (1 - botFrac), 0, h);
    gb.addColorStop(0, 'rgba(18,14,10,0)');
    gb.addColorStop(1, `rgba(18,14,10,${botStrength})`);
    ctx.fillStyle = gb;
    ctx.fillRect(0, h * (1 - botFrac), w, h * botFrac);
  }
}

function toTexture(canvas, { repeat = true, nearest = false, srgb = true, renderer = null, tracker = null, name = 'tex' } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = nearest ? THREE.NearestMipmapLinearFilter : THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  if (renderer && renderer.capabilities) {
    tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  }
  tex.needsUpdate = true;
  if (tracker) {
    // Mipmapped RGBA8 GPU memory estimate = w * h * 4 * 1.333
    const bytes = Math.round(canvas.width * canvas.height * 4 * 1.3333);
    tracker.push({ name, width: canvas.width, height: canvas.height, vramBytes: bytes });
  }
  return tex;
}

// 1. Hand-painted weathered stone plinth / ashlar foundation
function makeStonePlinth(palette, seed, opts) {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const ctx = cv.getContext('2d');
  const rng = makeRng(seed);

  ctx.fillStyle = palette.mortar;
  ctx.fillRect(0, 0, S, S);

  const rows = palette.rows || 6;
  const rowH = S / rows;
  for (let row = 0; row < rows; row++) {
    const y0 = row * rowH;
    const cols = palette.cols || 4;
    const offset = (row % 2) * (S / cols) * 0.5;
    for (let col = -1; col <= cols; col++) {
      const wBase = S / cols;
      const x0 = col * wBase + offset + (rng() - 0.5) * 6;
      const bw = wBase - 3 + (rng() - 0.5) * 4;
      const bh = rowH - 3.5;
      const cHex = palette.stones[Math.floor(rng() * palette.stones.length)];
      const [r, g, b] = hexToRgb(cHex);
      const jitter = (rng() - 0.5) * 20;
      const bx = x0 + 1.5;
      const by = y0 + 1.8;

      // Stone face gradient (lit upper bevel -> shaded underside)
      const grad = ctx.createLinearGradient(0, by, 0, by + bh);
      grad.addColorStop(0, rgb(r + jitter + 18, g + jitter + 16, b + jitter + 12));
      grad.addColorStop(0.25, rgb(r + jitter + 4, g + jitter + 3, b + jitter + 2));
      grad.addColorStop(0.85, rgb(r + jitter - 10, g + jitter - 11, b + jitter - 10));
      grad.addColorStop(1, rgb(r + jitter - 24, g + jitter - 24, b + jitter - 22));
      ctx.fillStyle = grad;
      ctx.fillRect(bx, by, bw, bh);

      // Subtle painted bevel edge
      ctx.strokeStyle = rgb(r + 28, g + 26, b + 20, 0.35);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(bx + 1, by + bh - 1);
      ctx.lineTo(bx + 1, by + 1);
      ctx.lineTo(bx + bw - 1, by + 1);
      ctx.stroke();

      // Cracks / speckles
      for (let k = 0; k < 4; k++) {
        ctx.fillStyle = rng() < 0.5 ? 'rgba(20,16,12,0.14)' : 'rgba(245,236,216,0.10)';
        ctx.fillRect(bx + rng() * bw, by + rng() * bh, 2 + rng() * 5, 1.5 + rng() * 3);
      }
    }
  }

  paintBrushNoise(ctx, S, S, rng, 140, palette.moss || 0x4b5632, palette.stain || 0x3b3329, 4, 16, 0.14);
  // Subtle moss & earth dampness along the lower footing
  const mossG = ctx.createLinearGradient(0, S * 0.62, 0, S);
  mossG.addColorStop(0, 'rgba(46,56,28,0)');
  mossG.addColorStop(1, palette.mossTint || 'rgba(44,52,28,0.42)');
  ctx.fillStyle = mossG;
  ctx.fillRect(0, S * 0.62, S, S * 0.38);

  return toTexture(cv, { ...opts, name: palette.name || 'stonePlinth' });
}

// 2. Hand-painted Direction A plaster + dark cedar timber frame + changsal lattice windows
function makePlasterTimberWall(cfg, seed, opts) {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const ctx = cv.getContext('2d');
  const rng = makeRng(seed);

  const em = document.createElement('canvas');
  em.width = S; em.height = S;
  const ectx = em.getContext('2d');
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, S, S);

  // Warm aged plaster base
  ctx.fillStyle = cfg.plaster;
  ctx.fillRect(0, 0, S, S);
  paintBrushNoise(ctx, S, S, rng, 220, cfg.plasterHi, cfg.plasterLo, 5, 24, 0.18);

  // Lower weathered wainscot / masonry dado band
  const dadoY = Math.round(S * 0.78);
  ctx.fillStyle = cfg.dado;
  ctx.fillRect(0, dadoY, S, S - dadoY);
  paintBrushNoise(ctx, S, S - dadoY, rng, 70, cfg.dadoHi, cfg.dadoLo, 4, 14, 0.22);

  // Horizontal timber rails (top beam, sill beam, dado beam, base beam)
  const drawTimberRect = (x, y, w, h, vert = false) => {
    const [tr, tg, tb] = hexToRgb(cfg.timberHex);
    const g = vert
      ? ctx.createLinearGradient(x, 0, x + w, 0)
      : ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, rgb(tr + 16, tg + 12, tb + 8));
    g.addColorStop(0.5, rgb(tr, tg, tb));
    g.addColorStop(1, rgb(tr - 22, tg - 18, tb - 14));
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(12,8,4,0.45)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    // Wood grain streaks
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = i % 2 ? 'rgba(255,220,175,0.08)' : 'rgba(12,6,2,0.16)';
      if (vert) ctx.fillRect(x + rng() * w, y, 1.2, h);
      else ctx.fillRect(x, y + rng() * h, w, 1.2);
    }
  };

  // Top decorative eave frieze (subtle dancheong accent for landmarks/civic halls)
  if (cfg.dancheong) {
    ctx.fillStyle = '#335948';
    ctx.fillRect(0, 0, S, 24);
    for (let x = 0; x < S; x += 32) {
      ctx.fillStyle = '#8e2f25';
      ctx.fillRect(x + 4, 4, 24, 14);
      ctx.fillStyle = '#d2aa58';
      ctx.fillRect(x + 8, 8, 16, 6);
    }
  }

  drawTimberRect(0, cfg.dancheong ? 22 : 0, S, 16, false);
  drawTimberRect(0, dadoY - 8, S, 12, false);
  drawTimberRect(0, S - 10, S, 10, false);

  // Two structural bays per 256px tile (maps ~6m width x 3.6m story height)
  const postXs = [0, 120, 240];
  for (const px of postXs) {
    drawTimberRect(px, 0, 16, S, true);
  }

  // Painted wooden lattice windows (changsal) in both bays
  const winTop = cfg.dancheong ? 52 : 42;
  const winH = dadoY - winTop - 22;
  for (const bx of [26, 146]) {
    const ww = 84;
    // Recessed shadow behind frame
    ctx.fillStyle = 'rgba(16,10,6,0.45)';
    ctx.fillRect(bx - 3, winTop - 3, ww + 6, winH + 6);
    // Warm mulberry-paper / amber-tinted backing
    const wg = ctx.createLinearGradient(0, winTop, 0, winTop + winH);
    wg.addColorStop(0, cfg.winTop || '#4a3d2d');
    wg.addColorStop(0.55, cfg.winMid || '#6c583c');
    wg.addColorStop(1, cfg.winBot || '#3e3224');
    ctx.fillStyle = wg;
    ctx.fillRect(bx, winTop, ww, winH);

    // Emissive warm paper lantern glow for dusk
    const glow = rng() < 0.78;
    if (glow) {
      const eg = ectx.createRadialGradient(bx + ww * 0.5, winTop + winH * 0.52, 6, bx + ww * 0.5, winTop + winH * 0.52, ww * 0.65);
      eg.addColorStop(0, '#ffcb74');
      eg.addColorStop(0.65, '#d98434');
      eg.addColorStop(1, '#4a240c');
      ectx.fillStyle = eg;
      ectx.fillRect(bx + 4, winTop + 4, ww - 8, winH - 8);
    }

    // Timber lattice muntins
    ctx.fillStyle = cfg.lattice || '#3b2416';
    ectx.fillStyle = '#000000';
    // Outer sash
    ctx.fillRect(bx, winTop, ww, 5);
    ctx.fillRect(bx, winTop + winH - 5, ww, 5);
    ctx.fillRect(bx, winTop, 5, winH);
    ctx.fillRect(bx + ww - 5, winTop, 5, winH);
    // Grid bars
    const cols = 4, rows = 4;
    for (let c = 1; c < cols; c++) {
      const lx = bx + (ww * c) / cols - 1.5;
      ctx.fillRect(lx, winTop, 3, winH);
      ectx.fillRect(lx, winTop, 3, winH);
    }
    for (let r = 1; r < rows; r++) {
      const ly = winTop + (winH * r) / rows - 1.5;
      ctx.fillRect(bx, ly, ww, 3);
      ectx.fillRect(bx, ly, ww, 3);
    }
    // Chunky wooden sill
    drawTimberRect(bx - 5, winTop + winH, ww + 10, 7, false);
  }

  paintEdgeAO(ctx, S, S, 0.32, 0.28, 0.16, 0.18);
  return {
    map: toTexture(cv, { ...opts, name: cfg.name }),
    emissiveMap: toTexture(em, { ...opts, name: cfg.name + '_em' }),
  };
}

// 3. Hand-painted brick wall with real courses, weathered mortar & collegiate windows (Direction B & C)
function makePaintedBrickWall(cfg, seed, opts) {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const ctx = cv.getContext('2d');
  const rng = makeRng(seed);

  const em = document.createElement('canvas');
  em.width = S; em.height = S;
  const ectx = em.getContext('2d');
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, S, S);

  // Mortar backing
  ctx.fillStyle = cfg.mortar || '#c2b49b';
  ctx.fillRect(0, 0, S, S);

  const rows = 16;
  const cols = 8;
  const rh = S / rows;
  const cw = S / cols;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (cw * 0.5);
    for (let c = -1; c <= cols; c++) {
      const bx = c * cw + off + 1;
      const by = r * rh + 1;
      const hex = cfg.bricks[Math.floor(rng() * cfg.bricks.length)];
      const [rr, gg, bb] = hexToRgb(hex);
      const v = (rng() - 0.5) * 22;
      ctx.fillStyle = rgb(rr + v, gg + v * 0.8, bb + v * 0.7);
      ctx.fillRect(bx, by, cw - 2, rh - 2);
      // Painterly upper highlight + lower shade on each brick
      ctx.fillStyle = 'rgba(255,235,205,0.11)';
      ctx.fillRect(bx, by, cw - 2, 2.5);
      ctx.fillStyle = 'rgba(24,10,6,0.16)';
      ctx.fillRect(bx, by + rh - 4.5, cw - 2, 2.5);
    }
  }

  paintBrushNoise(ctx, S, S, rng, 180, cfg.washHi || 0xcfa480, cfg.washLo || 0x452218, 6, 22, 0.14);

  // Horizontal limestone / trim belt course across story top
  if (cfg.beltBand) {
    ctx.fillStyle = cfg.trimColor || '#dfd5c2';
    ctx.fillRect(0, 0, S, 12);
    ctx.fillStyle = 'rgba(30,20,12,0.28)';
    ctx.fillRect(0, 12, S, 5);
  }

  // Painted windows (if window tile; plain masonry tile skips windows)
  if (cfg.windows) {
    const wxList = [26, 150];
    const wy = 44;
    const ww = 80;
    const wh = 136;
    for (const wx of wxList) {
      // Cast stone lintel & keystone
      ctx.fillStyle = cfg.trimColor || '#e4dac6';
      ctx.fillRect(wx - 7, wy - 14, ww + 14, 13);
      ctx.fillStyle = 'rgba(25,18,12,0.34)';
      ctx.fillRect(wx - 6, wy - 1, ww + 12, 4);

      // Deep dark surround
      ctx.fillStyle = '#241e1a';
      ctx.fillRect(wx - 2, wy, ww + 4, wh + 2);

      // Hand-painted glass pane (subtle sky reflection top -> deep warm interior bottom)
      const gg = ctx.createLinearGradient(0, wy, 0, wy + wh);
      gg.addColorStop(0, cfg.glassTop || '#4a6478');
      gg.addColorStop(0.45, cfg.glassMid || '#2c3d4d');
      gg.addColorStop(1, cfg.glassBot || '#1c242e');
      ctx.fillStyle = gg;
      ctx.fillRect(wx + 4, wy + 4, ww - 8, wh - 8);

      // Subtle painted diagonal glass sheen
      ctx.fillStyle = 'rgba(220,235,248,0.12)';
      ctx.beginPath();
      ctx.moveTo(wx + 8, wy + 8);
      ctx.lineTo(wx + 44, wy + 8);
      ctx.lineTo(wx + 8, wy + 72);
      ctx.closePath();
      ctx.fill();

      // Emissive warm interior dusk glow
      const lit = rng() < 0.72;
      if (lit) {
        const eg = ectx.createLinearGradient(0, wy + 4, 0, wy + wh - 4);
        eg.addColorStop(0, '#ffd485');
        eg.addColorStop(0.6, '#e8983e');
        eg.addColorStop(1, '#7a3e14');
        ectx.fillStyle = eg;
        ectx.fillRect(wx + 5, wy + 5, ww - 10, wh - 10);
      }

      // Crisp cream or timber window frame & muntin bars
      ctx.fillStyle = cfg.sashColor || '#ece4d4';
      ectx.fillStyle = '#000000';
      // Frame border
      ctx.fillRect(wx, wy, ww, 5);
      ctx.fillRect(wx, wy + wh - 5, ww, 5);
      ctx.fillRect(wx, wy, 5, wh);
      ctx.fillRect(wx + ww - 5, wy, 5, wh);
      // Cross muntins (2x3 collegiate sash)
      ctx.fillRect(wx + ww * 0.5 - 2, wy, 4, wh);
      ectx.fillRect(wx + ww * 0.5 - 2, wy, 4, wh);
      for (const f of [0.34, 0.67]) {
        ctx.fillRect(wx, wy + wh * f - 2, ww, 4);
        ectx.fillRect(wx, wy + wh * f - 2, ww, 4);
      }

      // Projecting stone sill + under-sill shadow
      ctx.fillStyle = cfg.trimColor || '#e4dac6';
      ctx.fillRect(wx - 8, wy + wh, ww + 16, 10);
      ctx.fillStyle = 'rgba(20,12,8,0.34)';
      ctx.fillRect(wx - 7, wy + wh + 10, ww + 14, 6);
    }
  }

  paintEdgeAO(ctx, S, S, 0.25, 0.22, 0.14, 0.16);
  return {
    map: toTexture(cv, { ...opts, name: cfg.name }),
    emissiveMap: cfg.windows ? toTexture(em, { ...opts, name: cfg.name + '_em' }) : null,
  };
}

// 4. Hand-painted half-timber Sierra Frontier upper story (Direction C)
function makeFrontierTimberWall(cfg, seed, opts) {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const ctx = cv.getContext('2d');
  const rng = makeRng(seed);

  const em = document.createElement('canvas');
  em.width = S; em.height = S;
  const ectx = em.getContext('2d');
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, S, S);

  // Warm parchment-ochre hand-troweled lime plaster
  ctx.fillStyle = cfg.plaster || '#ddd0b6';
  ctx.fillRect(0, 0, S, S);
  paintBrushNoise(ctx, S, S, rng, 200, 0xf2e7d0, 0xab9674, 6, 24, 0.17);

  const beam = (x, y, w, h) => {
    ctx.fillStyle = cfg.timber || '#4a3220';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'rgba(255,215,165,0.12)';
    ctx.fillRect(x, y, w, Math.min(3, h));
    ctx.fillStyle = 'rgba(15,8,4,0.38)';
    ctx.fillRect(x, y + h, w, 4);
  };

  // Diagonal timber knee braces in corners
  ctx.strokeStyle = cfg.timber || '#4a3220';
  ctx.lineWidth = 10;
  for (const cx of [14, 142]) {
    ctx.beginPath(); ctx.moveTo(cx, 62); ctx.lineTo(cx + 38, 18); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx + 100, 62); ctx.lineTo(cx + 62, 18); ctx.stroke();
  }

  // Main horizontal & vertical cedar framing
  beam(0, 0, S, 16);
  beam(0, S - 14, S, 14);
  for (const x of [0, 122, 242]) {
    ctx.fillStyle = cfg.timber || '#4a3220';
    ctx.fillRect(x, 0, 14, S);
    ctx.fillStyle = 'rgba(255,215,170,0.10)';
    ctx.fillRect(x + 2, 0, 3, S);
  }

  // Arched / mullioned frontier casement windows with dark timber shutters
  for (const bx of [30, 152]) {
    const ww = 74, wh = 122, wy = 56;
    // Open dark cedar shutters flanking the casement
    ctx.fillStyle = '#5c3c24';
    ctx.fillRect(bx - 16, wy + 2, 14, wh - 4);
    ctx.fillRect(bx + ww + 2, wy + 2, 14, wh - 4);
    ctx.strokeStyle = 'rgba(15,8,4,0.5)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(bx - 16, wy + 2, 14, wh - 4);
    ctx.strokeRect(bx + ww + 2, wy + 2, 14, wh - 4);

    // Glass & warm golden dusk interior
    const wg = ctx.createLinearGradient(0, wy, 0, wy + wh);
    wg.addColorStop(0, '#445866');
    wg.addColorStop(0.5, '#2b3842');
    wg.addColorStop(1, '#1d242b');
    ctx.fillStyle = wg;
    ctx.fillRect(bx, wy, ww, wh);

    if (rng() < 0.8) {
      const eg = ectx.createRadialGradient(bx + ww / 2, wy + wh / 2, 6, bx + ww / 2, wy + wh / 2, ww * 0.8);
      eg.addColorStop(0, '#ffd988');
      eg.addColorStop(0.65, '#e08e36');
      eg.addColorStop(1, '#5c2b0a');
      ectx.fillStyle = eg;
      ectx.fillRect(bx + 4, wy + 4, ww - 8, wh - 8);
    }

    // Timber muntins + copper-tinted sill
    ctx.fillStyle = '#382315';
    ectx.fillStyle = '#000000';
    ctx.fillRect(bx, wy, ww, 5);
    ctx.fillRect(bx, wy + wh - 5, ww, 5);
    ctx.fillRect(bx, wy, 5, wh);
    ctx.fillRect(bx + ww - 5, wy, 5, wh);
    ctx.fillRect(bx + ww * 0.5 - 2, wy, 4, wh);
    ectx.fillRect(bx + ww * 0.5 - 2, wy, 4, wh);
    for (const f of [0.33, 0.66]) {
      ctx.fillRect(bx, wy + wh * f - 1.5, ww, 3);
      ectx.fillRect(bx, wy + wh * f - 1.5, ww, 3);
    }
    beam(bx - 6, wy + wh, ww + 12, 8);
  }

  paintEdgeAO(ctx, S, S, 0.30, 0.25, 0.16, 0.16);
  return {
    map: toTexture(cv, { ...opts, name: cfg.name }),
    emissiveMap: toTexture(em, { ...opts, name: cfg.name + '_em' }),
  };
}

// 5. Hand-painted East Asian fluted giwa clay roof tiles (Direction A)
function makeGiwaRoofTexture(cfg, seed, opts) {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const ctx = cv.getContext('2d');
  const rng = makeRng(seed);

  const [br, bg, bb] = hexToRgb(cfg.baseHex);
  ctx.fillStyle = rgb(br, bg, bb);
  ctx.fillRect(0, 0, S, S);

  // Horizontal overlapping tile courses
  const rows = 10;
  const rh = S / rows;
  for (let r = 0; r < rows; r++) {
    const y0 = r * rh;
    const g = ctx.createLinearGradient(0, y0, 0, y0 + rh);
    g.addColorStop(0, rgb(br + 14, bg + 16, bb + 14));
    g.addColorStop(0.75, rgb(br - 4, bg - 4, bb - 4));
    g.addColorStop(0.92, rgb(br - 28, bg - 26, bb - 24));
    g.addColorStop(1, rgb(br - 38, bg - 36, bb - 34));
    ctx.fillStyle = g;
    ctx.fillRect(0, y0, S, rh);
  }

  // Prominent vertical semi-cylindrical giwa ribs (signature East Asian tile silhouette)
  const cols = 12;
  const cw = S / cols;
  for (let c = 0; c < cols; c++) {
    const x0 = c * cw;
    const rg = ctx.createLinearGradient(x0, 0, x0 + cw, 0);
    rg.addColorStop(0, 'rgba(10,14,14,0.44)');
    rg.addColorStop(0.22, 'rgba(220,234,226,0.22)');
    rg.addColorStop(0.42, 'rgba(255,255,248,0.12)');
    rg.addColorStop(0.68, 'rgba(12,18,18,0.24)');
    rg.addColorStop(0.86, 'rgba(140,164,154,0.10)');
    rg.addColorStop(1, 'rgba(8,12,12,0.44)');
    ctx.fillStyle = rg;
    ctx.fillRect(x0, 0, cw, S);
  }

  // Painterly weathering, moss patina & subtle tile variation
  paintBrushNoise(ctx, S, S, rng, 150, cfg.mossHex || 0x4c624d, cfg.darkHex || 0x1e2624, 5, 18, 0.16);
  // Crisp eave-edge ornamental round tile ends along bottom course
  for (let c = 0; c < cols; c++) {
    ctx.fillStyle = 'rgba(218,224,214,0.34)';
    ctx.beginPath();
    ctx.arc(c * cw + cw * 0.34, S - 7, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  return toTexture(cv, { ...opts, name: cfg.name });
}

// 6. Hand-painted slate / cedar shingles & standing-seam oxidized copper (Direction B & C)
function makeShingleRoofTexture(cfg, seed, opts) {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const ctx = cv.getContext('2d');
  const rng = makeRng(seed);

  ctx.fillStyle = cfg.base || '#4d4642';
  ctx.fillRect(0, 0, S, S);

  if (cfg.standingSeam) {
    // Ribbed patinated verdigris copper (Mackay Mines & Frontier copper roofs)
    const [br, bg, bb] = hexToRgb(cfg.baseHex);
    const cols = 10;
    const cw = S / cols;
    for (let c = 0; c < cols; c++) {
      const x0 = c * cw;
      const v = (rng() - 0.5) * 18;
      const pg = ctx.createLinearGradient(x0, 0, x0 + cw, 0);
      pg.addColorStop(0, rgb(br - 28 + v, bg - 24 + v, bb - 20 + v));
      pg.addColorStop(0.14, rgb(br + 24 + v, bg + 28 + v, bb + 22 + v));
      pg.addColorStop(0.32, rgb(br + 4 + v, bg + 8 + v, bb + 6 + v));
      pg.addColorStop(0.88, rgb(br - 8 + v, bg - 6 + v, bb - 5 + v));
      pg.addColorStop(1, rgb(br - 32 + v, bg - 28 + v, bb - 24 + v));
      ctx.fillStyle = pg;
      ctx.fillRect(x0, 0, cw, S);
    }
    // Horizontal copper panel solder seams
    for (let y = 64; y < S; y += 64) {
      ctx.fillStyle = 'rgba(18,34,28,0.30)';
      ctx.fillRect(0, y, S, 3);
      ctx.fillStyle = 'rgba(190,235,215,0.18)';
      ctx.fillRect(0, y + 3, S, 2);
    }
    paintBrushNoise(ctx, S, S, rng, 180, 0x7ebaa4, 0x2b4a3f, 6, 26, 0.22);
    return toTexture(cv, { ...opts, name: cfg.name });
  }

  const rows = 12;
  const cols = 10;
  const rh = S / rows;
  const cw = S / cols;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (cw * 0.5);
    const y0 = r * rh;
    for (let c = -1; c <= cols; c++) {
      const x0 = c * cw + off;
      const hex = cfg.shingles[Math.floor(rng() * cfg.shingles.length)];
      const [sr, sg, sb] = hexToRgb(hex);
      const v = (rng() - 0.5) * 20;
      const g = ctx.createLinearGradient(0, y0, 0, y0 + rh);
      g.addColorStop(0, rgb(sr + v + 12, sg + v + 10, sb + v + 8));
      g.addColorStop(0.75, rgb(sr + v - 4, sg + v - 4, sb + v - 4));
      g.addColorStop(1, rgb(sr + v - 26, sg + v - 24, sb + v - 22));
      ctx.fillStyle = g;
      ctx.fillRect(x0 + 1, y0, cw - 2, rh - 1);
      ctx.fillStyle = 'rgba(14,10,8,0.42)';
      ctx.fillRect(x0, y0 + rh - 2.5, cw, 2.5);
    }
  }
  paintBrushNoise(ctx, S, S, rng, 150, cfg.highlightHex || 0xa0947c, cfg.mossHex || 0x3b4832, 5, 18, 0.16);
  return toTexture(cv, { ...opts, name: cfg.name });
}

// 7. Hand-painted weathered wood / timber / bark
function makeWoodTexture(cfg, seed, opts) {
  const S = 128;
  const cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const ctx = cv.getContext('2d');
  const rng = makeRng(seed);

  const [r, g, b] = hexToRgb(cfg.baseHex);
  ctx.fillStyle = rgb(r, g, b);
  ctx.fillRect(0, 0, S, S);

  // Vertical grain & plank grooves
  for (let i = 0; i < 90; i++) {
    const x = rng() * S;
    const w = 1 + rng() * 3.5;
    const d = (rng() - 0.5) * 38;
    ctx.fillStyle = rgb(r + d, g + d * 0.85, b + d * 0.7, 0.35);
    ctx.fillRect(x, 0, w, S);
  }
  if (cfg.planks) {
    for (let x = 0; x < S; x += 32) {
      ctx.fillStyle = 'rgba(12,6,2,0.45)';
      ctx.fillRect(x, 0, 2, S);
      ctx.fillStyle = 'rgba(255,220,180,0.12)';
      ctx.fillRect(x + 2, 0, 2, S);
    }
  }
  paintBrushNoise(ctx, S, S, rng, 50, cfg.hiHex || 0x8f6642, cfg.loHex || 0x2a180d, 3, 12, 0.16);
  return toTexture(cv, { ...opts, name: cfg.name });
}

// 8. Hand-painted stone cobble / flagstone / worn earth path texture
function makePathTexture(cfg, seed, opts) {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const ctx = cv.getContext('2d');
  const rng = makeRng(seed);

  // Packed warm earth bed
  ctx.fillStyle = cfg.earth;
  ctx.fillRect(0, 0, S, S);
  paintBrushNoise(ctx, S, S, rng, 180, cfg.earthHi, cfg.earthLo, 6, 22, 0.24);

  // Irregular hand-painted stones / pavers leaving soft worn earth shoulders at edges
  const rows = cfg.rows || 8;
  const cols = cfg.cols || 6;
  const rh = S / rows;
  const cw = (S * 0.80) / cols;
  const marginX = S * 0.10;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (cw * 0.45);
    for (let c = 0; c < cols; c++) {
      const sx = marginX + c * cw + off - (r % 2 ? cw * 0.2 : 0) + (rng() - 0.5) * 4;
      const sy = r * rh + (rng() - 0.5) * 3;
      const sw = cw - 4.5 + (rng() - 0.5) * 3;
      const sh = rh - 4.5 + (rng() - 0.5) * 2;
      if (sx < marginX - 4 || sx + sw > S - marginX + 4) continue;
      const hex = cfg.stones[Math.floor(rng() * cfg.stones.length)];
      const [sr, sg, sb] = hexToRgb(hex);
      const v = (rng() - 0.5) * 22;

      ctx.fillStyle = 'rgba(26,18,12,0.34)';
      ctx.beginPath();
      ctx.roundRect(sx + 1, sy + 2, sw, sh, 4);
      ctx.fill();

      const sg2 = ctx.createLinearGradient(0, sy, 0, sy + sh);
      sg2.addColorStop(0, rgb(sr + v + 14, sg + v + 12, sb + v + 10));
      sg2.addColorStop(1, rgb(sr + v - 14, sg + v - 14, sb + v - 12));
      ctx.fillStyle = sg2;
      ctx.beginPath();
      ctx.roundRect(sx, sy, sw, sh, 4);
      ctx.fill();
    }
  }

  // Soft painterly dirt fade on left and right edges so path blends organically into grass
  const leftFade = ctx.createLinearGradient(0, 0, S * 0.16, 0);
  leftFade.addColorStop(0, cfg.edgeFade);
  leftFade.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = leftFade;
  ctx.fillRect(0, 0, S * 0.16, S);

  const rightFade = ctx.createLinearGradient(S * 0.84, 0, S, 0);
  rightFade.addColorStop(0, 'rgba(0,0,0,0)');
  rightFade.addColorStop(1, cfg.edgeFade);
  ctx.fillStyle = rightFade;
  ctx.fillRect(S * 0.84, 0, S * 0.16, S);

  return toTexture(cv, { ...opts, name: cfg.name });
}

// 9. Painterly alpha-tested foliage cluster texture (broadleaf & pine boughs)
function makeFoliageTexture(kind, seed, opts) {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const ctx = cv.getContext('2d');
  const rng = makeRng(seed);

  ctx.clearRect(0, 0, S, S);
  const cx = S * 0.5;
  const cy = S * 0.5;

  if (kind === 'pine') {
    // Layered dark pine needle fans radiating from branch core
    for (let layer = 0; layer < 3; layer++) {
      const count = 42;
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.25;
        const dist = (18 + rng() * 78) * (1 - layer * 0.14);
        const lx = cx + Math.cos(a) * dist;
        const ly = cy + Math.sin(a) * dist;
        const shade = layer === 0 ? 150 : layer === 1 ? 198 : 242;
        const tint = (rng() - 0.5) * 26;
        ctx.save();
        ctx.translate(lx, ly);
        ctx.rotate(a);
        ctx.fillStyle = rgb(shade * 0.82 + tint, shade + tint, shade * 0.86 + tint, 0.96);
        ctx.beginPath();
        ctx.moveTo(-14, 0);
        ctx.lineTo(18, -7);
        ctx.lineTo(28, 0);
        ctx.lineTo(18, 7);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
  } else {
    // Broadleaf painterly clustered leaf silhouette (shaded back -> bright sunlit crown)
    const count = 95;
    for (let i = 0; i < count; i++) {
      const a = rng() * Math.PI * 2;
      const rad = Math.sqrt(rng()) * 92;
      const lx = cx + Math.cos(a) * rad;
      const ly = cy + Math.sin(a) * rad;
      // Top of card is brighter, underside is richer shaded value (early-2000s baked canopy light!)
      const topBias = 1 - (ly / S);
      const val = 135 + topBias * 112 + (rng() - 0.5) * 32;
      const rw = 16 + rng() * 18;
      const rh = 11 + rng() * 13;
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(rng() * Math.PI);
      ctx.fillStyle = rgb(val * 0.98, val * 1.02, val * 0.92, 0.98);
      ctx.beginPath();
      ctx.ellipse(0, 0, rw, rh, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  return toTexture(cv, { ...opts, repeat: false, name: `foliage_${kind}` });
}

// 10. Painterly rippled water sheen texture
function makeWaterTexture(baseHex, rippleHex, seed, opts) {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const ctx = cv.getContext('2d');
  const rng = makeRng(seed);

  const [br, bg, bb] = hexToRgb(baseHex);
  const [rr, rg, rb] = hexToRgb(rippleHex);
  ctx.fillStyle = rgb(br, bg, bb);
  ctx.fillRect(0, 0, S, S);
  paintBrushNoise(ctx, S, S, rng, 120, baseHex, rippleHex, 10, 34, 0.22);

  for (let i = 0; i < 65; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const len = 18 + rng() * 38;
    ctx.strokeStyle = rgb(rr + 36, rg + 42, rb + 40, 0.26);
    ctx.lineWidth = 1.4 + rng() * 1.6;
    for (const ox of [-S, 0, S]) {
      ctx.beginPath();
      ctx.moveTo(x + ox, y);
      ctx.quadraticCurveTo(x + ox + len * 0.5, y - 3 + rng() * 6, x + ox + len, y);
      ctx.stroke();
    }
  }
  return toTexture(cv, { ...opts, name: 'waterPainted' });
}

/**
 * Create the complete texture pack for a direction ('a' | 'b' | 'c').
 * Returns { textures, stats } where stats lists exact VRAM footprints.
 */
export function createDirectionTextures(dir, renderer) {
  const tracker = [];
  const opts = { renderer, tracker };

  if (dir === 'a') {
    const stonePlinth = makeStonePlinth({
      name: 'a_stone_plinth',
      mortar: '#3b3730',
      stones: [0x8b8679, 0x7c786c, 0x979082, 0x6f6c62, 0xa29a8a],
      moss: 0x4b5c34,
      stain: 0x3b3328,
      rows: 5,
      cols: 4,
    }, 101, opts);

    const wallMain = makePlasterTimberWall({
      name: 'a_plaster_timber',
      plaster: '#e5dac2',
      plasterHi: 0xf5ecd6,
      plasterLo: 0xb6a488,
      dado: '#9a9080',
      dadoHi: 0xb0a695,
      dadoLo: 0x746b5f,
      timberHex: 0x573722,
      lattice: '#422616',
      winTop: '#7a684c',
      winMid: '#9c845f',
      winBot: '#61513b',
      dancheong: false,
    }, 102, opts);

    const wallCivic = makePlasterTimberWall({
      name: 'a_civic_timber',
      plaster: '#e6d6b8',
      plasterHi: 0xf6e8ca,
      plasterLo: 0xb59872,
      dado: '#8b5e4c',
      dadoHi: 0xa3705c,
      dadoLo: 0x623d2f,
      timberHex: 0x8f3428,
      lattice: '#522218',
      winTop: '#88704c',
      winMid: '#ab8e62',
      winBot: '#685337',
      dancheong: true,
    }, 103, opts);

    const roofMain = makeGiwaRoofTexture({
      name: 'a_giwa_slate',
      baseHex: 0x3c4a49,
      mossHex: 0x4b6352,
      darkHex: 0x1d2526,
    }, 104, opts);

    const roofJade = makeGiwaRoofTexture({
      name: 'a_giwa_jade',
      baseHex: 0x3a645a,
      mossHex: 0x528272,
      darkHex: 0x1e3832,
    }, 105, opts);

    const woodDark = makeWoodTexture({ name: 'a_wood_dark', baseHex: 0x4a2f1d, planks: true }, 106, opts);
    const woodCrimson = makeWoodTexture({ name: 'a_wood_crimson', baseHex: 0x822a20, hiHex: 0xa83b2c, loHex: 0x4a1610, planks: false }, 107, opts);
    const bark = makeWoodTexture({ name: 'a_bark', baseHex: 0x4a3829, hiHex: 0x6b543f, loHex: 0x261c14, planks: false }, 108, opts);

    const path = makePathTexture({
      name: 'a_path_stone',
      earth: '#8b7756',
      earthHi: 0xa8926d,
      earthLo: 0x67553b,
      stones: [0x9f9580, 0x8f8572, 0xb0a58e, 0x7e7665],
      edgeFade: 'rgba(118,100,68,0.85)',
      rows: 7,
      cols: 5,
    }, 109, opts);

    const foliageLeaf = makeFoliageTexture('leaf', 110, opts);
    const foliagePine = makeFoliageTexture('pine', 111, opts);
    const water = makeWaterTexture(0x2d5e59, 0x568b80, 112, opts);

    return {
      textures: {
        stonePlinth,
        wallMain: wallMain.map, wallMainEmissive: wallMain.emissiveMap,
        wallCivic: wallCivic.map, wallCivicEmissive: wallCivic.emissiveMap,
        roofMain, roofAccent: roofJade,
        woodDark, woodAccent: woodCrimson, bark,
        path, foliageLeaf, foliagePine, water,
      },
      stats: summarizeTracker(tracker),
    };
  }

  if (dir === 'b') {
    const stonePlinth = makeStonePlinth({
      name: 'b_stone_plinth',
      mortar: '#6b6254',
      stones: [0xbeb29c, 0xafa38d, 0xcac0ab, 0x9f9480],
      moss: 0x58663d,
      stain: 0x574c3e,
      rows: 6,
      cols: 4,
    }, 201, opts);

    const brickWin = makePaintedBrickWall({
      name: 'b_brick_win',
      mortar: '#c5b89e',
      bricks: [0x9b4534, 0x8c3c2d, 0xa8503c, 0x7c3426, 0xb15c45],
      trimColor: '#e6dcc8',
      sashColor: '#efe7d8',
      beltBand: true,
      windows: true,
    }, 202, opts);

    const brickPlain = makePaintedBrickWall({
      name: 'b_brick_plain',
      mortar: '#c4b69c',
      bricks: [0x9e4836, 0x8d3d2e, 0xa9523e, 0x7f3527, 0xb35d47],
      beltBand: false,
      windows: false,
    }, 203, opts);

    const sandstoneWin = makePaintedBrickWall({
      name: 'b_sandstone_win',
      mortar: '#8f826c',
      bricks: [0xcbb896, 0xbda987, 0xd4c3a3, 0xb39f7e],
      washHi: 0xe6d9bc,
      washLo: 0x7a6a52,
      trimColor: '#eee5d2',
      sashColor: '#f2eadb',
      beltBand: true,
      windows: true,
    }, 204, opts);

    const roofShingle = makeShingleRoofTexture({
      name: 'b_roof_shingle',
      shingles: [0x784c3c, 0x6b4335, 0x855644, 0x5f3c30, 0x7e5442],
      highlightHex: 0xa87c64,
      mossHex: 0x454e34,
    }, 205, opts);

    const roofCopper = makeShingleRoofTexture({
      name: 'b_roof_copper',
      standingSeam: true,
      baseHex: 0x568d79,
    }, 206, opts);

    const woodDark = makeWoodTexture({ name: 'b_wood_oak', baseHex: 0x5e3e26, planks: true }, 207, opts);
    const bark = makeWoodTexture({ name: 'b_bark', baseHex: 0x523d2d, hiHex: 0x735942, loHex: 0x2b1f16, planks: false }, 208, opts);

    const path = makePathTexture({
      name: 'b_path_cobble',
      earth: '#9e8868',
      earthHi: 0xb9a484,
      earthLo: 0x78644a,
      stones: [0xc8bba4, 0xb7a790, 0xa86f58, 0xc0b097, 0x9b8e7b],
      edgeFade: 'rgba(136,118,86,0.82)',
      rows: 9,
      cols: 6,
    }, 209, opts);

    const foliageLeaf = makeFoliageTexture('leaf', 210, opts);
    const foliagePine = makeFoliageTexture('pine', 211, opts);
    const water = makeWaterTexture(0x2e6d88, 0x68a5ba, 212, opts);

    return {
      textures: {
        stonePlinth,
        wallMain: brickWin.map, wallMainEmissive: brickWin.emissiveMap,
        wallPlain: brickPlain.map,
        wallCivic: sandstoneWin.map, wallCivicEmissive: sandstoneWin.emissiveMap,
        roofMain: roofShingle, roofAccent: roofCopper,
        woodDark, woodAccent: woodDark, bark,
        path, foliageLeaf, foliagePine, water,
      },
      stats: summarizeTracker(tracker),
    };
  }

  // Direction C — Sierra Timber-and-Stone Frontier Guild Town
  const stonePlinth = makeStonePlinth({
    name: 'c_sierra_granite',
    mortar: '#423c35',
    stones: [0x8c877d, 0x9e978b, 0x7a766d, 0xaba294, 0x6d6960],
    moss: 0x506138,
    stain: 0x3b342b,
    rows: 5,
    cols: 4,
  }, 301, opts);

  const brickLower = makePaintedBrickWall({
    name: 'c_kiln_brick',
    mortar: '#9a8c76',
    bricks: [0x984632, 0x863b2a, 0xa8533b, 0x783424, 0xb05d42],
    trimColor: '#d9ccb2',
    sashColor: '#3f291a',
    beltBand: true,
    windows: true,
  }, 302, opts);

  const timberUpper = makeFrontierTimberWall({
    name: 'c_frontier_timber',
    plaster: '#dfd1b4',
    timber: '#4b311e',
  }, 303, opts);

  const roofSlate = makeShingleRoofTexture({
    name: 'c_frontier_slate',
    shingles: [0x475257, 0x3d484d, 0x556064, 0x364146, 0x4f5a5c],
    highlightHex: 0x879496,
    mossHex: 0x475e46,
  }, 304, opts);

  const roofCopper = makeShingleRoofTexture({
    name: 'c_frontier_copper',
    standingSeam: true,
    baseHex: 0x4a826f,
  }, 305, opts);

  const woodDark = makeWoodTexture({ name: 'c_cedar_timber', baseHex: 0x52341f, hiHex: 0x754d30, loHex: 0x2c1a0e, planks: true }, 306, opts);
  const bark = makeWoodTexture({ name: 'c_bark', baseHex: 0x4c3726, hiHex: 0x6f533b, loHex: 0x291c12, planks: false }, 307, opts);

  const path = makePathTexture({
    name: 'c_path_flagstone',
    earth: '#947e5c',
    earthHi: 0xb39a74,
    earthLo: 0x6e5b40,
    stones: [0xb4aa99, 0xa39a8a, 0xc2b7a3, 0x91897b, 0xbba98e],
    edgeFade: 'rgba(130,112,78,0.85)',
    rows: 6,
    cols: 4,
  }, 308, opts);

  const foliageLeaf = makeFoliageTexture('leaf', 309, opts);
  const foliagePine = makeFoliageTexture('pine', 310, opts);
  const water = makeWaterTexture(0x2a6173, 0x5c96a2, 311, opts);

  return {
    textures: {
      stonePlinth,
      wallMain: brickLower.map, wallMainEmissive: brickLower.emissiveMap,
      wallCivic: timberUpper.map, wallCivicEmissive: timberUpper.emissiveMap,
      roofMain: roofSlate, roofAccent: roofCopper,
      woodDark, woodAccent: woodDark, bark,
      path, foliageLeaf, foliagePine, water,
    },
    stats: summarizeTracker(tracker),
  };
}

function summarizeTracker(tracker) {
  const totalVramBytes = tracker.reduce((s, t) => s + t.vramBytes, 0);
  return {
    count: tracker.length,
    totalVramBytes,
    totalVramMB: +(totalVramBytes / (1024 * 1024)).toFixed(2),
    items: tracker,
  };
}
