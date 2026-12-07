// Regression test: "Press H for help" / phone Help chip never covers player/NPC name plates.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { createOverlay, rectOverlapsPlaced } from '../../net/overlay.js';

function makeMockCanvas(w, h) {
  const ctx2d = {
    font: '',
    textAlign: 'center',
    textBaseline: 'middle',
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    setTransform() {},
    clearRect() {},
    beginPath() {},
    roundRect() {},
    rect() {},
    arc() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fill() {},
    stroke() {},
    fillText() {},
    measureText: (t) => ({ width: String(t).length * 7.5 }),
  };
  return {
    clientWidth: w,
    clientHeight: h,
    width: w,
    height: h,
    getContext: (kind) => (kind === '2d' ? ctx2d : null),
  };
}

function makeMockHelpEl(rect) {
  const classes = new Set(['help-hint', 'show']);
  let curRect = rect;
  return {
    hidden: false,
    isConnected: true,
    classList: {
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
      contains(c) { return classes.has(c); },
      toggle(c, force) {
        const on = force === undefined ? !classes.has(c) : Boolean(force);
        if (on) classes.add(c);
        else classes.delete(c);
        return on;
      },
    },
    getBoundingClientRect: () => curRect,
    setRect(next) { curRect = next; },
  };
}

test('rectOverlapsPlaced detects direct and padded overlaps cleanly', () => {
  // Single placed plate at x=100, y=50, w=180, h=22 -> [100..280, 50..72]
  const placed = [100, 50, 180, 22];
  assert.equal(rectOverlapsPlaced(placed, 4, { left: 150, top: 48, right: 260, bottom: 88 }, 6), true);
  assert.equal(rectOverlapsPlaced(placed, 4, { left: 284, top: 50, right: 380, bottom: 72 }, 6), true, 'within 6px pad');
  assert.equal(rectOverlapsPlaced(placed, 4, { left: 290, top: 50, right: 380, bottom: 72 }, 6), false, 'outside 6px pad');
  assert.equal(rectOverlapsPlaced(placed, 4, { left: 100, top: 100, right: 260, bottom: 140 }, 6), false);
  assert.equal(rectOverlapsPlaced(placed, 0, { left: 150, top: 48, right: 260, bottom: 88 }, 6), false);
  assert.equal(rectOverlapsPlaced(placed, 4, null, 6), false);
});

test('createOverlay fades .help-hint while a player name plate overlaps it and restores it when clear or emptied', () => {
  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  const W = 1440;
  const H = 900;
  const canvas = makeMockCanvas(W, H);
  // Desktop top-bar help hint slot beside the Menu button
  const helpEl = makeMockHelpEl({ left: 1052, top: 16, right: 1212, bottom: 60, width: 160, height: 44 });

  globalThis.document = {
    getElementById: (id) => (id === 'net-overlay' ? canvas : null),
    querySelector: (sel) => (sel === '.help-hint' ? helpEl : null),
  };
  globalThis.window = { devicePixelRatio: 1 };

  try {
    const cam = new THREE.PerspectiveCamera(60, W / H, 0.3, 1000);
    cam.position.set(0, 2, 10);
    cam.lookAt(0, 2, 0);
    cam.updateMatrixWorld();

    // Helper: unproject screen point (sx, sy) at distance `dist` m in front of camera
    const worldAtScreen = (sx, sy, dist = 10) => {
      const ndc = new THREE.Vector3((sx / W) * 2 - 1, 1 - (sy / H) * 2, 0.5).unproject(cam);
      const dir = ndc.sub(cam.position).normalize();
      const pt = cam.position.clone().addScaledVector(dir, dist);
      return { x: pt.x, y: pt.y - 2.05, z: pt.z, dist2: dist * dist };
    };

    const link = { self: { bubble: null }, level: 2 };
    const net = {
      showOwnTag: false,
      formatPlate: ({ name, level }) => ({ text: `Lv ${level} ${name} · Undeclared`, badge: null, kind: 'student', accent: '#60a5fa' }),
    };
    const overlay = createOverlay({ THREE, palette: {} }, link, net);
    assert.ok(overlay);

    // 0. Very faint distant plate (43 m -> alpha ~0.11 < 0.25) behind .help-hint does NOT hide the hint
    const faintPos = worldAtScreen(1132, 48, 43);
    const pFaint = { ...faintPos, name: 'Far Student 01', level: 1, mode: 'walk', academic: {} };
    overlay.draw(cam, 900, [pFaint]);
    assert.equal(helpEl.classList.contains('is-plate-under'), false, 'barely-visible distant plates must not hide the hint');

    // 1. Readable player plate directly behind .help-hint -> sets is-plate-under
    const hitPos = worldAtScreen(1132, 48, 10);
    const pHit = { ...hitPos, name: 'Snowy Hawk 09', level: 2, mode: 'walk', academic: {} };
    overlay.draw(cam, 1000, [pHit]);
    assert.equal(helpEl.classList.contains('is-plate-under'), true, 'hint fades when a readable plate overlaps it');

    // 2. Player moves well below the top bar -> clears is-plate-under
    const clearPos = worldAtScreen(720, 450);
    const pClear = { ...clearPos, name: 'Snowy Hawk 09', level: 2, mode: 'walk', academic: {} };
    overlay.draw(cam, 1200, [pClear]);
    assert.equal(helpEl.classList.contains('is-plate-under'), false, 'hint returns once plate moves clear');

    // 3. Re-overlap then empty frame (no players left) -> clears is-plate-under
    overlay.draw(cam, 1400, [pHit]);
    assert.equal(helpEl.classList.contains('is-plate-under'), true);
    overlay.draw(cam, 1600, []);
    assert.equal(helpEl.classList.contains('is-plate-under'), false, 'empty frame clears occlusion');

    // 4. Phone chip rect overlap -> works identically for phone Help chip, and clear() resets it
    helpEl.setRect({ left: 293, top: 214, right: 378, bottom: 254, width: 85, height: 40 });
    const phoneHit = { ...worldAtScreen(335, 240), name: 'Snowy Hawk 09', level: 2, mode: 'walk', academic: {} };
    overlay.draw(cam, 1800, [phoneHit]);
    assert.equal(helpEl.classList.contains('is-plate-under'), true, 'phone Help chip also fades under plates');
    overlay.clear();
    assert.equal(helpEl.classList.contains('is-plate-under'), false, 'clear() resets occlusion');

    // 5. Hidden help hint never keeps is-plate-under
    overlay.draw(cam, 2000, [phoneHit]);
    assert.equal(helpEl.classList.contains('is-plate-under'), true);
    helpEl.hidden = true;
    overlay.draw(cam, 2200, [phoneHit]);
    assert.equal(helpEl.classList.contains('is-plate-under'), false);
  } finally {
    if (origDoc === undefined) delete globalThis.document;
    else globalThis.document = origDoc;
    if (origWin === undefined) delete globalThis.window;
    else globalThis.window = origWin;
  }
});

test('CSS moves desktop Press H hint into the top HUD bar, disables reduced-motion fade, and help.js pauses countdown while occluded', () => {
  const calmCss = fs.readFileSync(new URL('./calm.css', import.meta.url), 'utf8');
  const huntCss = fs.readFileSync(new URL('../hunt.css', import.meta.url), 'utf8');
  const helpJs = fs.readFileSync(new URL('../help.js', import.meta.url), 'utf8');
  assert.match(calmCss, /\.unr-ui\.calm:not\(\.compact\)\s+\.calm-hud\s+\.help-hint:not\(\.is-chip\)/);
  assert.match(calmCss, /top:\s*calc\(var\(--sat\)\s*\+\s*var\(--k-gap\)\)/);
  assert.match(calmCss, /right:\s*calc\(var\(--sar\)\s*\+\s*var\(--k-gap\)\s*\+\s*var\(--mm\)\s*\+\s*64px\)/);
  assert.match(huntCss, /\.unr-ui\s+\.help-hint\.show\.is-plate-under\s*\{[^}]*opacity:\s*0;[^}]*pointer-events:\s*none;/);
  assert.match(huntCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)[^\n]*\.unr-ui\s+\.help-hint\.show\.is-plate-under\s*\{\s*transition:\s*none;\s*\}/);
  assert.match(helpJs, /count\.block\(el\.classList\.contains\('is-noroom'\)\s*\|\|\s*el\.classList\.contains\('is-plate-under'\)\)/);
});
