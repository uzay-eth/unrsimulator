// Realm style-proof sandbox entry: loads real UNR world data (public/data/*) read-only
// and renders the Quad precinct in four modes: ?dir=current|a|b|c
// Supports ?vp=1|2|3|4, ?time=15|16.95, ?hud=0|1, ?shot (Playwright capture),
// plus interactive WASD walking + mouse drag camera when opened without ?shot.

import * as THREE from 'three';
import * as config from '../config.js';
import { PALETTE } from '../atmosphere/palette.js';
import { createAtmosphere } from '../atmosphere/index.js';
import { createAvatar, DEFAULT_LOOK } from '../avatar/index.js';
import { LANDMARKS } from '../landmarks/index.js';
import { loadWorld, makeHeightAt } from '../world/data.js';
import { setOrigin } from '../world/geo.js';
import { buildGroundTexture, createTerrain } from '../world/terrain.js';
import { createRoads, createWater } from '../world/roads.js';
import { createBuildings, roofModel } from '../world/buildings.js';
import { createTrees } from '../world/trees.js';
import { createBackdrop } from '../world/backdrop.js';
import { createLabels } from '../world/labels.js';
import { Collision } from '../engine/collision.js';
import { Input } from '../engine/input.js';
import { Controller } from '../player/controller.js';
import { createUI } from '../ui/index.js';

import { createDirectionTextures } from './textures.js';
import { createRealmBuildings, QUAD_CENTER } from './buildings.js';
import { createRealmLandmarks, HANDCRAFTED_IDS } from './landmarks.js';
import { createRealmTerrain, createRealmRoads, createRealmWater, createRealmTrees, createRealmProps } from './environment.js';
import { createRealmAtmosphere } from './atmosphere.js';
import { createRealmHUD } from './hud.js';
import { PLAYER_START, CAMERA_SPECS, VIEWPOINTS, resolveViewpoint } from './viewpoints.js';

const params = new URLSearchParams(location.search);
const rawDir = (params.get('dir') || 'a').toLowerCase();
const DIR = ['current', 'a', 'b', 'c'].includes(rawDir) ? rawDir : 'a';
const VP_PARAM = params.has('vp') ? Math.max(1, Math.min(4, Number(params.get('vp')) || 1)) : (params.has('shot') ? 1 : 0);
const TIME_HOURS = params.has('time') ? Number(params.get('time')) : 15.0;
const IS_SHOT = params.has('shot');
const HUD_OVERRIDE = params.has('hud') ? params.get('hud') !== '0' : null;

const appEl = document.getElementById('app');
const labelsEl = document.getElementById('labels');
const uiEl = document.getElementById('ui');
const switcherEl = document.getElementById('realm-switcher');
const loadEl = document.getElementById('realm-loading');

function setStatus(msg) {
  if (loadEl) loadEl.textContent = msg;
}

// Build interactive switcher bar (hidden automatically during ?shot captures)
function setupSwitcher(dir, vpNum, timeH, hudOn) {
  if (!switcherEl) return;
  if (IS_SHOT) {
    switcherEl.style.display = 'none';
    return;
  }
  const link = (next) => {
    const p = new URLSearchParams();
    p.set('dir', next.dir ?? dir);
    if ((next.vp ?? vpNum) > 0) p.set('vp', String(next.vp ?? vpNum));
    p.set('time', String(next.time ?? timeH));
    if (next.hud !== undefined && next.hud !== null) p.set('hud', next.hud ? '1' : '0');
    return `?${p.toString()}`;
  };
  const dirs = [
    ['current', 'Current'],
    ['a', 'Dir A · East Asian'],
    ['b', 'Dir B · Painted UNR'],
    ['c', 'Dir C · Sierra Guild'],
  ];
  const vps = [
    [0, 'Free Walk'],
    [1, 'VP1 Quad'],
    [2, 'VP2 Mackay'],
    [3, 'VP3 Flank'],
    [4, 'VP4 Overview'],
  ];
  switcherEl.innerHTML = `
    <div class="rs-group">
      ${dirs.map(([k, lbl]) => `<a class="${dir === k ? 'on' : ''}" href="${link({ dir: k })}">${lbl}</a>`).join('')}
    </div>
    <div class="rs-group">
      ${vps.map(([k, lbl]) => `<a class="${vpNum === k ? 'on' : ''}" href="${link({ vp: k })}">${lbl}</a>`).join('')}
    </div>
    <div class="rs-group">
      <a class="${timeH < 16 ? 'on' : ''}" href="${link({ time: 15.0 })}">Afternoon</a>
      <a class="${timeH >= 16 ? 'on' : ''}" href="${link({ time: 16.95 })}">Dusk</a>
      <a class="${hudOn ? 'on' : ''}" href="${link({ hud: !hudOn })}">HUD ${hudOn ? 'On' : 'Off'}</a>
    </div>
  `;
}

async function boot() {
  const isMobile = matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const small = Math.min(innerWidth, innerHeight) < 700;
  const quality = params.get('quality') || (isMobile || small ? 'low' : 'high');

  const renderer = new THREE.WebGLRenderer({
    antialias: quality === 'high',
    powerPreference: 'high-performance',
    preserveDrawingBuffer: IS_SHOT,
  });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, quality === 'high' ? 2 : 1.5));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  appEl.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(48, innerWidth / innerHeight, 0.3, 30000);

  setStatus('Loading real UNR world data…');
  const { world, terrain: terrainGrid, far: farGrid, treesBuf } = await loadWorld((f, label) => {
    setStatus(`${label} (${Math.round(f * 100)}%)`);
  });
  setOrigin(world.meta.origin);
  const heightAt = makeHeightAt(terrainGrid, farGrid);
  const byId = new Map(world.buildings.map((b) => [b.id, b]));
  const collision = new Collision();
  const events = new EventTarget();

  // Shared baseline engine materials (used read-only by current mode and landmarks)
  const P = PALETTE;
  const baseMats = {};
  const mk = (k, o = {}) => (baseMats[k] = new THREE.MeshStandardMaterial({ color: P[k] ?? 0xcccccc, roughness: 0.85, metalness: 0, ...o }));
  for (const k of ['brick', 'brickDark', 'sandstone', 'concrete', 'concreteWarm', 'stucco', 'trim', 'roofFlat', 'roofTile', 'grass', 'dirt', 'path', 'asphalt']) mk(k);
  mk('glass', { roughness: 0.15, metalness: 0.3 }); mk('glassDark', { roughness: 0.12, metalness: 0.35 });
  mk('metal', { roughness: 0.4, metalness: 0.6 }); mk('roofMetal', { roughness: 0.5, metalness: 0.4 });
  mk('water', { roughness: 0.08, metalness: 0.2 }); mk('unrBlue'); mk('unrSilver', { roughness: 0.4, metalness: 0.5 });

  let playerState = { x: PLAYER_START.x, y: heightAt(PLAYER_START.x, PLAYER_START.z), z: PLAYER_START.z, heading: PLAYER_START.heading, mode: 'walk', speed: 0 };

  // Build deterministic Reno Date matching TIME_HOURS (Dec 1 PST matches Milestone 1 shots/08-dusk!)
  const renoNow = () => {
    const d = new Date(Date.UTC(2026, 11, 1, 0, 0, 0));
    // Reno is PST (UTC-8) in December
    d.setUTCHours(Math.floor(TIME_HOURS) + 8, Math.round((TIME_HOURS % 1) * 60), 0, 0);
    return d;
  };

  const ctx = {
    THREE,
    config,
    renderer,
    scene,
    camera,
    world,
    heightAt,
    farGrid,
    normalAt(x, z) {
      const e = 1;
      return new THREE.Vector3(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e)).normalize();
    },
    building: (id) => byId.get(id) || null,
    findPlace(text) {
      const t = String(text).toLowerCase();
      return world.places.find((p) => p.name.toLowerCase() === t) || world.places.find((p) => p.name.toLowerCase().includes(t)) || null;
    },
    addCollider: (c) => collision.add(c),
    materials: baseMats,
    palette: P,
    quality,
    isMobile,
    events,
    getPlayer: () => playerState,
    teleport: () => {},
    renoNow,
    renoHours: () => TIME_HOURS,
  };

  // Register building footprints as colliders for interactive walking
  for (const b of world.buildings) {
    const pitched = roofModel(b).regions != null;
    collision.add({ type: 'poly', pts: b.fp, y0: b.base - 2, y1: pitched ? (b.eave + b.top) / 2 : b.eave, id: b.id });
  }

  let terrainObj = null;
  let currentAtmos = null;
  let currentBuildings = null;
  let currentTrees = null;
  let currentLabels = null;
  let currentUI = null;

  let realmAtmos = null;
  let realmHUD = null;
  let realmEmissives = [];
  let realmHaloMat = null;
  let realmBreakdown = {};

  const activeVpNum = VP_PARAM || 1;
  const vpInfo = VIEWPOINTS[activeVpNum] || VIEWPOINTS[1];
  const showHud = HUD_OVERRIDE !== null ? HUD_OVERRIDE : (VP_PARAM === 0 ? true : vpInfo.hudDefault);
  setupSwitcher(DIR, VP_PARAM, TIME_HOURS, showHud);

  setStatus(`Building Direction ${DIR.toUpperCase()}…`);

  if (DIR === 'current') {
    // 100% unmodified Milestone 1 rendering pipeline imported read-only
    currentAtmos = createAtmosphere(ctx);
    currentAtmos.setTimeOverride(TIME_HOURS);
    currentAtmos.setWeatherOverride({ code: 0 });

    const tex = buildGroundTexture(world, P, world.meta.bounds, 2, renderer);
    const coreRect = { minX: -520, maxX: 504, minZ: -1080, maxZ: 968 };
    const coreTex = buildGroundTexture(world, P, coreRect, quality === 'high' ? 0.5 : 1, renderer);
    terrainObj = createTerrain(ctx, tex, { tex: coreTex, rect: coreRect });
    createRoads(ctx);
    createWater(ctx);
    createBackdrop(ctx);

    const hidden = new Set();
    for (const L of LANDMARKS) {
      try {
        const ids = new Set((L.replaces || []).filter((id) => byId.has(id)));
        if (L.find?.name) for (const b of world.buildings) if (b.name && b.name.toLowerCase() === L.find.name.toLowerCase()) ids.add(b.id);
        const obj = L.build(ctx);
        if (obj) scene.add(obj);
        for (const id of ids) hidden.add(id);
      } catch (e) {
        console.warn('current landmark skipped:', L.id, e);
      }
    }
    currentBuildings = createBuildings(ctx, hidden);
    currentTrees = createTrees(ctx, treesBuf);
    currentLabels = createLabels(ctx, labelsEl);

    if (showHud) {
      currentUI = createUI(uiEl, {
        title: config.TITLE,
        lookOptions: {},
        defaultLook: DEFAULT_LOOK,
        onPlay: () => {},
        onLookChange: () => {},
        world,
        places: world.places.slice().sort((a, b) => a.name.localeCompare(b.name)),
        getPlayer: () => playerState,
        teleportToPlace: () => {},
        setMode: () => {},
        setTimeOverride: () => {},
        setWeatherOverride: () => {},
        getAtmosphere: () => currentAtmos.getState(),
        credits: config.CREDITS,
        isMobile,
        input: { setJoystick() {}, setLook() {}, jump() {}, toggleRun() {} },
      });
      currentUI.showHUD();
    }
    realmBreakdown = { mode: 'current' };
  } else {
    // Realm skin (Direction A, B, or C)
    const { textures, stats: texStats } = createDirectionTextures(DIR, renderer);
    realmAtmos = createRealmAtmosphere(ctx, DIR);
    realmAtmos.setTime(TIME_HOURS);

    const { terrain, groundTracker } = createRealmTerrain(ctx, DIR, renderer);
    terrainObj = terrain;
    createRealmRoads(ctx, DIR, textures);
    createRealmWater(ctx, DIR, textures);
    createBackdrop(ctx);

    const bld = createRealmBuildings(ctx, DIR, textures, HANDCRAFTED_IDS);
    const lm = createRealmLandmarks(ctx, DIR, bld.materials);
    const props = createRealmProps(ctx, DIR, bld.materials);
    const tr = createRealmTrees(ctx, DIR, textures, treesBuf);

    realmEmissives = bld.emissiveMaterials;
    realmHaloMat = props.haloMat;

    const groundVramBytes = groundTracker.reduce((s, t) => s + t.vramBytes, 0);
    realmBreakdown = {
      mode: DIR,
      textures: texStats,
      groundTextures: { count: groundTracker.length, totalVramMB: +(groundVramBytes / (1024 * 1024)).toFixed(2) },
      buildings: bld.stats,
      landmarks: lm.stats,
      props: props.stats,
      trees: { nearCount: tr.nearCount, farCount: tr.farCount },
    };

    if (showHud) {
      realmHUD = createRealmHUD(uiEl, DIR, world);
    }
  }

  // Player avatar (reuses existing avatar module read-only with direction-harmonised traveler attire!)
  const avatarLook = DIR === 'a'
    ? { ...DEFAULT_LOOK, top: 0x7c261d, bottom: 0x262422, shoes: 0x3b2a1e }
    : DIR === 'b'
      ? { ...DEFAULT_LOOK, top: 0x163966, bottom: 0x2f3b4a, shoes: 0x4b3424 }
      : DIR === 'c'
        ? { ...DEFAULT_LOOK, top: 0x244c59, bottom: 0x38322b, shoes: 0x452d1d }
        : DEFAULT_LOOK;
  const avatar = createAvatar(ctx, avatarLook);
  scene.add(avatar.object);

  // Interactive controller & genre follow camera for free walking (VP_PARAM === 0)
  const input = new Input(renderer.domElement);
  const controller = new Controller(ctx, collision);
  controller.place(PLAYER_START.x, PLAYER_START.z, PLAYER_START.heading);

  const camSpec = DIR === 'current' ? CAMERA_SPECS.current : CAMERA_SPECS.realm;
  let camYaw = PLAYER_START.heading;
  let camPitch = camSpec.pitch;
  let camDist = camSpec.dist;

  function applyFixedViewpoint(vpNum) {
    const isPortrait = innerWidth < innerHeight;
    const res = resolveViewpoint(vpNum, DIR, heightAt, isPortrait);
    camera.fov = res.fov;
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    camera.position.copy(res.pos);
    camera.lookAt(res.look);

    avatar.object.visible = res.showAvatar;
    const py = heightAt(PLAYER_START.x, PLAYER_START.z);
    avatar.object.position.set(PLAYER_START.x, py, PLAYER_START.z);
    avatar.object.rotation.y = PLAYER_START.heading - Math.PI / 2;
    avatar.update(0.016, { speed: 0, vy: 0, grounded: true, mode: 'walk', running: false, t: 0 });
    playerState = { x: PLAYER_START.x, y: py, z: PLAYER_START.z, heading: PLAYER_START.heading, mode: 'walk', speed: 0 };

    // Ensure high-res near terrain covers the Quad viewpoint cleanly
    terrainObj?.update(res.focus.x, res.focus.z);
    currentTrees?.update(res.focus.x, res.focus.z);

    if (currentAtmos) {
      currentAtmos.update(0.016, res.focus);
      const st = currentAtmos.getState();
      const sunUp = st.sunDir ? st.sunDir.y : 1;
      if (currentBuildings) currentBuildings.nightUniform.value = Math.min(1, Math.max(0, (0.06 - sunUp) / 0.16));
    }
    if (realmAtmos) {
      realmAtmos.update(0.016, res.focus, realmEmissives, realmHaloMat);
    }
    if (currentLabels) {
      if (showHud) currentLabels.update(camera);
      else labelsEl.getContext('2d')?.clearRect(0, 0, labelsEl.width, labelsEl.height);
    }
    if (currentUI) currentUI.update(0.016);
    if (realmHUD) realmHUD.update(playerState.x, playerState.z, playerState.heading);
  }

  addEventListener('resize', () => {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    if (VP_PARAM > 0) applyFixedViewpoint(VP_PARAM);
    else {
      camera.fov = innerWidth < innerHeight ? camSpec.fovMobile : camSpec.fovDesktop;
      camera.updateProjectionMatrix();
    }
  });

  if (loadEl) loadEl.style.display = 'none';

  let frames = 0;
  let last = performance.now();
  const frameTimes = [];

  if (VP_PARAM > 0) {
    applyFixedViewpoint(VP_PARAM);
  } else {
    terrainObj?.update(QUAD_CENTER[0], QUAD_CENTER[1]);
    currentTrees?.update(QUAD_CENTER[0], QUAD_CENTER[1]);
  }

  window.__realmRenderOnce = () => {
    if (VP_PARAM > 0) applyFixedViewpoint(VP_PARAM);
    renderer.render(scene, camera);
    if (currentLabels && showHud) {
      currentLabels.update(camera);
      currentLabels.update(camera);
    }
  };

  function loop() {
    if (IS_SHOT && frames > 4) {
      window.__shotReady = true;
      return;
    }
    requestAnimationFrame(loop);
    const now = performance.now();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;

    const t0 = performance.now();
    if (VP_PARAM > 0) {
      applyFixedViewpoint(VP_PARAM);
    } else {
      const [dx, dy] = input.consumeLook();
      camYaw -= dx * 0.0052 + input.camTurn() * 2.2 * dt;
      camPitch = Math.max(0.08, Math.min(1.25, camPitch + dy * 0.0042));
      const zoom = input.consumeZoom();
      if (zoom) camDist = Math.max(4, Math.min(34, camDist * (zoom > 0 ? 1.12 : 1 / 1.12)));

      controller.update(dt, input, camYaw);
      playerState = {
        x: controller.x, y: controller.y, z: controller.z,
        heading: controller.heading, mode: controller.mode, speed: controller.speed,
      };
      avatar.object.visible = true;
      avatar.object.position.set(controller.x, controller.y, controller.z);
      avatar.object.rotation.y = controller.heading - Math.PI / 2;
      avatar.update(dt, controller.state());

      const fx = Math.cos(camYaw), fz = -Math.sin(camYaw);
      const cp = Math.cos(camPitch), sp = Math.sin(camPitch);
      const tx = controller.x, ty = controller.y + camSpec.targetLift, tz = controller.z;
      const cx = tx - fx * cp * camDist;
      const cz = tz - fz * cp * camDist;
      const cy = Math.max(heightAt(cx, cz) + 0.5, ty + sp * camDist);
      camera.fov = innerWidth < innerHeight ? camSpec.fovMobile : camSpec.fovDesktop;
      camera.updateProjectionMatrix();
      camera.position.set(cx, cy, cz);
      const lookAhead = DIR === 'current' ? 0 : 10.0;
      camera.lookAt(tx + fx * lookAhead, ty + camSpec.lookLift, tz + fz * lookAhead);

      const focus = new THREE.Vector3(controller.x, controller.y, controller.z);
      terrainObj?.update(focus.x, focus.z);
      currentTrees?.update(focus.x, focus.z);
      if (currentAtmos) {
        currentAtmos.update(dt, focus);
        const st = currentAtmos.getState();
        const sunUp = st.sunDir ? st.sunDir.y : 1;
        if (currentBuildings) currentBuildings.nightUniform.value = Math.min(1, Math.max(0, (0.06 - sunUp) / 0.16));
      }
      if (realmAtmos) realmAtmos.update(dt, focus, realmEmissives, realmHaloMat);
      if (currentLabels && showHud) currentLabels.update(camera);
      if (currentUI) currentUI.update(dt);
      if (realmHUD) realmHUD.update(playerState.x, playerState.z, playerState.heading);
    }

    renderer.render(scene, camera);
    const ft = performance.now() - t0;
    frameTimes.push(ft);
    if (frameTimes.length > 30) frameTimes.shift();

    const info = renderer.info.render;
    window.__stats = {
      dir: DIR,
      vp: VP_PARAM,
      time: TIME_HOURS,
      calls: info.calls,
      triangles: info.triangles,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      frameMs: +(frameTimes.reduce((s, v) => s + v, 0) / frameTimes.length).toFixed(1),
      breakdown: realmBreakdown,
    };
    frames++;
  }
  loop();
}

boot().catch((err) => {
  console.error(err);
  setStatus('Error: ' + String(err));
});
