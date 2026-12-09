// Engine: renderer, ctx, world assembly, game loop. Contract for modules: docs/ENGINE-API.md.
import * as THREE from 'three';
import { createPhoneRes, PHONE_RATIOS } from './phone-res.js';
import * as config from '../config.js';
import { PALETTE } from '../atmosphere/palette.js';
import { createAtmosphere } from '../atmosphere/index.js';
import { createHunt } from '../hunt/index.js';
import { createAvatar, LOOK_OPTIONS, DEFAULT_LOOK } from '../avatar/index.js';
import { loadWorld, makeHeightAt } from '../world/data.js';
import { setOrigin } from '../world/geo.js';
import { buildGroundTexture, createTerrain } from '../world/terrain.js';
import { createRoads, createWater } from '../world/roads.js';
import { createBuildings, roofModel } from '../world/buildings.js';
import { createTrees } from '../world/trees.js';
import { createLabels } from '../world/labels.js';
import { createBackdrop } from '../world/backdrop.js';
import { createLamps } from '../world/lamps.js';
import { Collision } from './collision.js';
import { Input } from './input.js';
import { createPresence } from './presence.js';
import { pickPresenceUrl } from '../net/index.js';
import { createNPCs } from '../npc/index.js';
import { createProgress } from '../progress/index.js';
import { Autopilot } from './autopilot.js';
import { EMOTES, PHRASES } from '../../shared/protocol.js';
import { Controller } from '../player/controller.js';
import { FollowCamera } from '../player/camera.js';
import { pickQuadSpawnPoint } from './spawn.js';

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

const RENO_TIME_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: config.RENO.tz, hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
});
let _renoRefMs = -1e15;
let _renoRefHours = 0;
function renoHoursReal(d = new Date()) {
  const ms = d.getTime();
  const deltaMs = ms - _renoRefMs;
  if (deltaMs >= 0 && deltaMs < 60000) {
    return (_renoRefHours + deltaMs / 3600000) % 24;
  }
  const parts = RENO_TIME_FMT.formatToParts(d);
  let h = 0, m = 0, s = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.type === 'hour') h = Number(p.value) || 0;
    else if (p.type === 'minute') m = Number(p.value) || 0;
    else if (p.type === 'second') s = Number(p.value) || 0;
  }
  const hrs = h + m / 60 + s / 3600;
  _renoRefMs = ms;
  _renoRefHours = hrs;
  return hrs;
}

// What lies over the world for the mouse right now: 'panel' (a HUD modal, a dialogue, the chat being typed in, an
// MMO window, a chapter screen: a click beside it is not a walk), 'menu' (a person's menu or the tools menu: the press
// that closes it does not also walk), '' (nothing).
const PANELS = '.ui-hud.has-modal, .ui-hud.has-dlg, .ui-hud.chat-typing, .ui-hud.mmo-has-win, .ui-hud.yr-has-modal';
const MENUS = '.mmo-pmenu, .calm-menu-open';
export function uiOpen() {
  if (typeof document === 'undefined' || !document.querySelector) return '';
  return document.querySelector(PANELS) ? 'panel' : document.querySelector(MENUS) ? 'menu' : '';
}

export class Engine {
  constructor(container, params, opts = {}) {
    this.params = params;
    this.container = container;
    this._tabId = opts?.tabId || null;
    this.halted = false;
    this._rafId = 0;
    const isMobile = matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    const small = Math.min(innerWidth, innerHeight) < 700;
    const qp = params.get('quality');
    this.quality = ['high', 'medium', 'low'].includes(qp) ? qp : (isMobile ? 'low' : small ? 'medium' : 'high');
    this.qualityPinned = !!qp || params.has('shot'); // no automatic step-down for pinned quality or screenshots
    const sp = params.get('skin');
    const defaultSkin = import.meta.env?.VITE_WORLD_SKIN;
    this.skin = ['real', 'realm', 'classic'].includes(sp) ? sp : (['real', 'realm'].includes(defaultSkin) ? defaultSkin : 'classic');
    this.isMobile = isMobile;
    // a phone's picture starts at the sharpest step and comes down on a phone that cannot keep up (src/engine/phone-res.js);
    // not with a pinned quality or a screenshot (their size is fixed), and ?pr=<number> fixes the ratio for a measurement
    const prq = params.has('pr') ? Number(params.get('pr')) : NaN;
    this.pixelRatioFixed = Number.isFinite(prq) && prq >= 0.25 && prq <= 3 ? prq : null;
    this.phoneRes = isMobile && !this.qualityPinned && this.pixelRatioFixed == null ? createPhoneRes() : null;
    const renderer = new THREE.WebGLRenderer({ antialias: this.quality === 'high', powerPreference: 'high-performance', preserveDrawingBuffer: params.has('shot') });
    renderer.setPixelRatio(this.pixelRatio());
    renderer.setSize(innerWidth, innerHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    container.appendChild(renderer.domElement);
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.3, 30000);
    this.events = new EventTarget();
    this.timeOverride = params.has('time') ? Number(params.get('time')) : null;
    this.collision = new Collision();
    this.input = new Input(renderer.domElement);
    this.input.playing = () => this.playing;
    this.input.uiOpen = uiOpen;
    this.playing = false;
    this.emote = null; // own emote {name, t}
    this.selected = null;
    this.settings = { clickToMove: true, classicCamera: true, quickBar: true, targetSelect: true };
    try { Object.assign(this.settings, JSON.parse(localStorage.getItem('unr.settings.v1') || '{}')); } catch { /* defaults */ }
    if (params.has('closecam')) this.settings.classicCamera = false; // screenshots: normal follow distance for portraits
    this.frameTimes = [];
    addEventListener('resize', () => this.resize());
    this.resize();
  }
  // lowCap: what the "low" level may draw per CSS pixel (a phone: the step its picture is at; otherwise 1)
  static pixelRatioFor(q, lowCap = 1) { return Math.min(devicePixelRatio || 1, q === 'high' ? 2 : q === 'medium' ? 1.5 : lowCap); }
  pixelRatio() {
    if (this.pixelRatioFixed != null) return this.pixelRatioFixed;
    // a pinned quality or a screenshot on a phone keeps the sharpest step (nothing steps it down)
    const lowCap = this.phoneRes ? this.phoneRes.ratio : (this.isMobile ? PHONE_RATIOS[0] : 1);
    return (this._ownRatio = Engine.pixelRatioFor(this.quality, lowCap));
  }
  // quality levels: high (AA, 2048 shadows, DPR<=2), medium (1024 shadows, DPR<=1.5), low (512 shadows, DPR<=1, on a
  // phone DPR<=1.5 stepping down to 1);
  // modules listening to 'quality' drop their own detail (trees, NPCs, remote avatars, lamps, labels)
  setQuality(q) {
    if (q === this.quality || !['high', 'medium', 'low'].includes(q)) return;
    this.quality = q; if (this.ctx) this.ctx.quality = q;
    this.renderer.setPixelRatio(this.pixelRatio());
    this.resize();
    const sun = this.atmosphere?.sun;
    if (sun) {
      const size = q === 'high' ? 2048 : q === 'medium' ? 1024 : 512;
      if (sun.shadow.mapSize.x !== size) { sun.shadow.mapSize.set(size, size); sun.shadow.map?.dispose(); sun.shadow.map = null; }
    }
    this.events.dispatchEvent(new CustomEvent('quality', { detail: { quality: q } }));
  }
  resize() {
    this.renderer.setSize(innerWidth, innerHeight);
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.fov = this.camera.aspect < 1 ? 72 : 60; // portrait phones: see more of the campus
    this.camera.updateProjectionMatrix();
  }
  renoHours() { return this.timeOverride != null ? this.timeOverride : renoHoursReal(); }
  renoNow() {
    const now = new Date();
    if (this.timeOverride == null) return now;
    return new Date(now.getTime() + (this.timeOverride - renoHoursReal(now)) * 3600e3);
  }

  async load(onProgress) {
    // docs/fix/C: the skin's code downloads while the world data does (it used to start only after it). Same rule as
    // before (this.skin: ?skin= or the build's VITE_WORLD_SKIN), so a visit without that skin fetches none of it.
    const skinMod = this.skin === 'realm' ? import('../realm/skin.js') : this.skin === 'real' ? import('../real/skin.js') : null;
    skinMod?.catch(() => {}); // a failure is reported where it is awaited below, as before
    // Classic landmarks are only needed for classic and realm skins; the real skin replaces every one of them.
    const classicLandmarksMod = this.skin === 'real' ? null : import('../landmarks/index.js');
    classicLandmarksMod?.catch(() => {});
    const { world, terrain, far, treesBuf } = await loadWorld((f, label) => onProgress(f * 0.7, label));
    this.world = world;
    setOrigin(world.meta.origin);
    const heightAt = makeHeightAt(terrain, far);
    const P = PALETTE;
    const mats = {};
    const mk = (k, o = {}) => (mats[k] = new THREE.MeshStandardMaterial({ color: P[k] ?? 0xcccccc, roughness: 0.85, metalness: 0, ...o }));
    for (const k of ['brick', 'brickDark', 'sandstone', 'concrete', 'concreteWarm', 'stucco', 'trim', 'roofFlat', 'roofTile', 'grass', 'dirt', 'path', 'asphalt']) mk(k);
    mk('glass', { roughness: 0.15, metalness: 0.3 }); mk('glassDark', { roughness: 0.12, metalness: 0.35 });
    mk('metal', { roughness: 0.4, metalness: 0.6 }); mk('roofMetal', { roughness: 0.5, metalness: 0.4 });
    mk('water', { roughness: 0.08, metalness: 0.2 }); mk('unrBlue'); mk('unrSilver', { roughness: 0.4, metalness: 0.5 });
    const byId = new Map(world.buildings.map((b) => [b.id, b]));
    const self = this;
    const ctx = this.ctx = {
      THREE, config, renderer: this.renderer, scene: this.scene, camera: this.camera, world, heightAt,
      farGrid: far,
      normalAt(x, z) { const e = 1; const n = new THREE.Vector3(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e)); return n.normalize(); },
      building: (id) => byId.get(id) || null,
      findPlace(text) { const t = String(text).toLowerCase(); return world.places.find((p) => p.name.toLowerCase() === t) || world.places.find((p) => p.name.toLowerCase().includes(t)) || null; },
      addCollider: (c) => this.collision.add(c),
      materials: mats, palette: P, quality: this.quality, isMobile: this.isMobile, events: this.events,
      getPlayer: () => { const p = self.player; return p ? { x: p.x, y: p.y, z: p.z, heading: p.heading, mode: p.mode, speed: p.speed } : { x: 0, y: 0, z: 0, heading: 0, mode: 'walk', speed: 0 }; },
      teleport: (x, z, heading) => self.teleport(x, z, heading),
      renoNow: () => this.renoNow(), renoHours: () => this.renoHours(),
      nightFactor: () => this.nightFactor || 0,
      getAtmosphere: () => this.atmosphere?.getState() || null,
      collision: { solidAt: (x, y, z) => this.collision.solidAt(x, y, z), topUnder: (x, z, maxY) => this.collision.topUnder(x, z, maxY) },
      waterAt: (x, z) => this.waterAt(x, z),
      net: null, npcs: null,
      // no third-party request from production builds (docs/LAUNCH.md): the presence server relays its weather reading;
      // dev builds or VITE_WEATHER_DIRECT=1 keep the direct Open-Meteo fetch for offline work
      weatherLive: !!import.meta.env?.DEV || import.meta.env?.VITE_WEATHER_DIRECT === '1',
    };
    this._water = world.areas.filter((a) => a.kind === 'water').map((a) => {
      let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
      for (const [x, z] of a.ring) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); minz = Math.min(minz, z); maxz = Math.max(maxz, z); }
      return { ring: a.ring, holes: a.holes || [], bb: [minx, minz, maxx, maxz] };
    });
    this.buildWaterMask();
    const stage = async (f, label, fn) => { onProgress(f, label); await nextFrame(); return fn(); };
    const classicLandmarks = classicLandmarksMod ? (await classicLandmarksMod).LANDMARKS : [];
    const rb = this.skin === 'realm' ? (await skinMod).createRealmBuilders(ctx)
      : this.skin === 'real' ? (await skinMod).createRealBuilders(ctx, classicLandmarks) : null;

    this.atmosphere = await stage(0.72, 'Lighting the high desert sky', () => (rb?.createAtmosphere ? rb.createAtmosphere() : createAtmosphere(ctx)));
    if (this.timeOverride != null) this.atmosphere.setTimeOverride(this.timeOverride);
    if (this.params.has('weather')) this.atmosphere.setWeatherOverride({ code: Number(this.params.get('weather')) });
    if (rb?.createTerrain) {
      this.terrain = await stage(0.77, 'Painting Sierra campus grounds', () => rb.createTerrain());
    } else {
      const tex = await stage(0.75, 'Painting lawns, lots and the Quad', () => buildGroundTexture(world, P, world.meta.bounds, 2, this.renderer));
      const coreRect = { minX: -520, maxX: 504, minZ: -1080, maxZ: 968 };
      const coreTex = await stage(0.77, 'Painting campus paths', () => buildGroundTexture(world, P, coreRect, this.quality === 'high' ? 0.5 : 1, this.renderer));
      this.terrain = await stage(0.79, 'Shaping the hill', () => createTerrain(ctx, tex, { tex: coreTex, rect: coreRect }));
    }
    await stage(0.82, 'Laying out roads and paths', () => {
      if (rb?.createRoadsAndWater) this.water = rb.createRoadsAndWater();
      else { createRoads(ctx); this.water = createWater(ctx); }
      createBackdrop(ctx);
    });
    // landmarks first: a failed landmark leaves the generic building in place
    const hidden = new Set();
    const keepCol = new Set();
    this.landmarks = [];
    const landmarks = rb ? rb.landmarks : classicLandmarks;
    await stage(0.85, 'Raising Morrill Hall and friends', () => {
      for (const L of landmarks) {
        try {
          const ids = new Set((L.replaces || []).filter((id) => byId.has(id)));
          if (L.find?.name) for (const b of world.buildings) if (b.name && b.name.toLowerCase() === L.find.name.toLowerCase()) ids.add(b.id);
          const obj = L.build(ctx);
          if (obj) { obj.name = obj.name || 'landmark:' + L.id; this.scene.add(obj); (this.landmarkObjects ||= []).push(obj); }
          for (const id of ids) { hidden.add(id); if (L.keepCollider !== false) keepCol.add(id); }
          this.landmarks.push({ id: L.id, name: L.name, ids: [...ids], ok: true, entrance: typeof L.entrance === 'function' ? L.entrance.bind(L) : null, find: L.find?.name || null });
        } catch (e) {
          console.error('landmark failed', L.id, e);
          this.landmarks.push({ id: L.id, name: L.name, ok: false, error: String(e) });
        }
      }
    });
    await stage(0.87, 'Switching on the path lamps', () => {
      try { this.lamps = rb?.createLamps ? rb.createLamps() : createLamps(ctx); } catch (e) { console.error('lamps failed', e); this.lamps = null; }
    });
    await stage(0.89, `Extruding ${world.buildings.length} buildings from lidar`, () => {
      this.buildings = rb?.createBuildings ? rb.createBuildings(hidden) : createBuildings(ctx, hidden);
      for (const b of world.buildings) {
        if (hidden.has(b.id) && !keepCol.has(b.id)) continue;
        const pitched = roofModel(b).regions != null;
        this.collision.add({ type: 'poly', pts: b.fp, y0: b.base - 2, y1: pitched ? (b.eave + b.top) / 2 : b.eave, id: b.id });
      }
    });
    this.trees = await stage(0.93, `Planting ${world.meta.trees.count} lidar trees`, () => (rb?.createTrees ? rb.createTrees(treesBuf) : createTrees(ctx, treesBuf)));
    this.labels = createLabels(ctx, document.getElementById('labels'));
    await stage(0.96, 'Waking up your character', () => {
      this.avatar = createAvatar(ctx, DEFAULT_LOOK);
      this.scene.add(this.avatar.object);
      this.player = new Controller(ctx, this.collision);
      this.follow = new FollowCamera(this.camera, ctx, this.collision);
    });
    await stage(0.97, 'Filling the campus with people', () => {
      try { this.npcs = createNPCs(ctx); } catch (e) { console.error('npcs failed', e); this.npcs = null; }
      ctx.npcs = this.npcs;
      // exploration progress: named buildings come from the data, landmarks from the hand-made list
      const lmTargets = [];
      for (const L of this.landmarks) {
        if (!L.ok) continue;
        const b = L.ids.length ? byId.get(L.ids[0]) : null;
        const pl = !b ? ctx.findPlace(L.name) || (L.find && ctx.findPlace(L.find)) : null;
        let x, z, r = 25;
        if (b) {
          let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
          for (const [px, pz] of b.fp) { minx = Math.min(minx, px); maxx = Math.max(maxx, px); minz = Math.min(minz, pz); maxz = Math.max(maxz, pz); }
          x = (minx + maxx) / 2; z = (minz + maxz) / 2; r = Math.hypot(maxx - minx, maxz - minz) / 2 * 0.75 + 15;
        } else if (pl) { x = pl.x; z = pl.z; }
        if (x !== undefined) lmTargets.push({ id: L.id, name: L.name, x, z, r });
      }
      this.progress = createProgress(ctx, lmTargets);
      ctx.progress = this.progress;
      this.progress.on('levelup', (e) => this.net?.setLevel?.(e.level));
    });
    // presence: ?server= (runtime) overrides VITE_PRESENCE_URL (build time); neither means offline
    // a ?server= override that differs from the built-in URL is honoured only in dev builds or for private addresses
    const url = pickPresenceUrl(this.params.get('server'), import.meta.env?.VITE_PRESENCE_URL || null, !!import.meta.env?.DEV);
    this._netUrl = url;
    this.net = createPresence(ctx, { url, look: DEFAULT_LOOK, tabId: this._tabId });
    ctx.net = this.net;
    this.net.on?.('weather', (w) => { try { this.atmosphere?.setLiveWeather?.(w); } catch (e) { console.error('weather', e); } });
    // hunt (docs/HUNT.md): finds the server sends near the player; art loads lazily only when a hunt sends finds
    try { this.hunt = createHunt(ctx, () => import('../hunt/art.js').then((m) => m.createFindArt(ctx))); ctx.hunt = this.hunt.api; } catch (e) { console.error('hunt', e); this.hunt = null; }
    this.net.onCorrection = (x, y, z) => { this.player.x = x; this.player.y = y; this.player.z = z; this.player.vx = this.player.vz = 0; this.player.bikeSpeed = 0; };
    // spawn
    const at = this.params.get('at');
    const spawnPlace = (at && ctx.findPlace(at)) || ctx.findPlace('The Quad');
    // ?at= / ?shot / ?cam / ?view stay exactly where they were (QA shots and tests depend on it); a normal
    // default Quad spawn lands on a clear arc around the origin instead of on top of the ambient bots
    const deterministicSpawn = !!at || this.params.has('shot') || this.params.has('cam') || this.params.has('view');
    if (spawnPlace && !deterministicSpawn) {
      const pt = pickQuadSpawnPoint({ world: this.world, heightAt, collision: this.collision, npcs: this.npcs });
      this.teleport(pt.x, pt.z, pt.heading);
    } else if (spawnPlace) this.teleportToPlace(spawnPlace, !at);
    else this.player.place(0, 0);
    if (this.params.has('view')) {
      const pl = ctx.findPlace(this.params.get('view'));
      if (pl) this.follow.fixed = this.autoView(pl, Number.isFinite(Number(this.params.get('viewdir'))) && this.params.has('viewdir') ? (Number(this.params.get('viewdir')) * Math.PI) / 180 : null);
    }
    if (this.params.get('cam') === 'old') {
      this.follow.legacy = true;
      this.player.legacyTurn = true;
    } else if (this.params.has('cam')) {
      const v = this.params.get('cam').split(',').map(Number);
      if (this.params.has('camrel')) { v[1] += heightAt(v[0], v[2]); v[4] += heightAt(v[3], v[5]); }
      this.follow.fixed = { pos: new THREE.Vector3(v[0], v[1], v[2]), look: new THREE.Vector3(v[3], v[4], v[5]) };
    }
    this.autopilot = new Autopilot(ctx, this.collision);
    await this.precompile();
    onProgress(1, 'Ready');
    this.events.dispatchEvent(new CustomEvent('ready'));
  }

  // docs/fix/C: link the shader programs of the built campus together before the first frame. Otherwise three.js links
  // them one at a time inside that frame, each a blocking wait on the GPU process. renderer.compile() issues every
  // compile and link at once and returns (three 0.170: the WebGLProgram constructor calls gl.linkProgram; every query of
  // the result waits for the program's first use), so the browser can link them in parallel; then one cancellable
  // 10 ms loop waits until each program reports ready (WebGLProgram.isReady(): KHR_parallel_shader_compile's
  // COMPLETION_STATUS where the browser has it, true at once where it does not, as compileAsync reads it), and stops
  // early on a lost context, a context reset (programs gone), or after capMs. Same programs as the first frame (same
  // lights, fog, shadows; tone mapping as the post chain draws them), so nothing looks different.
  // Relies on: renderer.compile (public, returns the Set of materials), renderer.properties.get(material)
  // .currentProgram.isReady() (what three's own compileAsync polls), renderer.getContext(), the canvas's
  // webglcontextlost event.
  async precompile(capMs = 15000) {
    const r = this.renderer;
    const gl = r.getContext?.();
    if (typeof r.compile !== 'function' || !gl || gl.isContextLost?.()) return;
    const canvas = r.domElement;
    let lost = false, timer = 0, done = null;
    const onLost = () => { lost = true; if (done) done(); };
    canvas?.addEventListener?.('webglcontextlost', onLost);
    // high and medium draw the scene into the post chain's target (tone mapping happens in its last pass), low straight
    // to the screen: three.js keys programs on that, so compile against a target of the same kind
    const post = this.ctx.real ? this.atmosphere?.parts?.post : null;
    try {
      // the lights as the first frame has them: the night lamps' point lights switch on in the atmosphere's update
      // (after dark, desktop and medium), and the light count is part of every lit program's key. Same call and
      // camera as the first title frame, with no time passing.
      const p = this.player;
      this.titleCamera(0);
      this.atmosphere?.update?.(0, (this._focus ||= new THREE.Vector3()).set(p.x, p.y, p.z));
      // only what can be drawn: three's compile() walks invisible subtrees too (hidden levels of detail, night-only
      // parts). Lights, fog and environment still come from the real scene (the third argument).
      const shown = [];
      this.scene.traverseVisible((o) => { if (o !== this.scene) shown.push(o); });
      const view = { traverse: (cb) => { for (const o of shown) cb(o); }, traverseVisible() {} };
      const prev = r.getRenderTarget();
      const target = post?.enabled ? new THREE.WebGLRenderTarget(1, 1) : null;
      let materials;
      const firstFrame = new Map(); // material -> the program its first frame uses
      try {
        r.setRenderTarget(target);
        // the programs of the first frame; these are the ones waited for below
        materials = [...r.compile(view, this.camera, this.scene)];
        for (const m of materials) firstFrame.set(m, r.properties?.get?.(m)?.currentProgram);
        // docs/wave2/speed: the photographed materials are fetched after Play and each then needs a second program (the
        // one with texture maps), which three.js would link inside a frame of play, blocking it. Issue those links
        // now as well, after the first frame's so they do not hold the start screen back, with stand-in textures in
        // the slots the real ones will fill. They finish in the background (nothing waits for them here) and are in
        // the program cache when the textures arrive. A failure here leaves the start as it was.
        const future = this.ctx.real?.materialCatalog?.withFutureTextures;
        if (typeof future === 'function') {
          try {
            future((changed) => {
              const uses = (m) => (Array.isArray(m) ? m.some((x) => changed.has(x)) : changed.has(m));
              const some = shown.filter((o) => o.material && uses(o.material));
              if (some.length) r.compile({ traverse: (cb) => { for (const o of some) cb(o); }, traverseVisible() {} }, this.camera, this.scene);
            });
          } catch (e) {
            console.warn('precompile: programs for the textures to come', e);
          }
        }
      } finally {
        r.setRenderTarget(prev);
        target?.dispose();
      }
      if (post?.enabled && typeof post.precompile === 'function') materials.push(...post.precompile()); // its own passes
      const pending = new Set(materials);
      const t0 = performance.now();
      await new Promise((resolve) => {
        done = resolve;
        const tick = () => {
          timer = 0;
          try {
            if (lost || gl.isContextLost?.() || performance.now() - t0 >= capMs) return resolve();
            for (const m of pending) {
              const current = r.properties?.get?.(m)?.currentProgram;
              const program = current && (firstFrame.get(m) || current);
              if (!program || typeof program.isReady !== 'function') return resolve(); // context reset: nothing to wait for
              if (program.isReady()) pending.delete(m);
            }
            if (pending.size) timer = setTimeout(tick, 10);
            else resolve();
          } catch {
            resolve(); // anything unexpected ends the wait, as a reset does; the first frame links what is left
          }
        };
        tick();
      });
    } catch (e) {
      console.warn('precompile', e);
    } finally {
      clearTimeout(timer);
      done = null;
      canvas?.removeEventListener?.('webglcontextlost', onLost);
    }
  }

  teleport(x, z, heading) {
    // the server honours one teleport per 2 s; a second one inside that window would be snapped back
    const now = performance.now();
    if (this.net?.state === 'online' && now - (this._lastTp || -1e9) < 2100) { this.ui?.showToast?.('One moment before the next jump'); return; }
    this._lastTp = now;
    this.autopilot?.cancel();
    this.player.place(x, z, heading);
    this.net?.teleport(this.player.x, this.player.z); // announce the final free spot (the server allows 30 m around it)
    if (heading !== undefined) this.follow.yaw = heading;
    this.follow.inited = false;
    this.terrain.update(this.player.x, this.player.z);
    this.trees.update(this.player.x, this.player.z);
    this.buildings?.update?.(this.player.x, this.player.z);
    this.events.dispatchEvent(new CustomEvent('teleport', { detail: { x: this.player.x, z: this.player.z } }));
  }

  // stand in front of a place, looking at it
  teleportToPlace(place, spawn = false) {
    // a landmark with an entrance(): stand where the landmark author says, facing the main entrance
    if (!spawn) {
      const L = (this.landmarks || []).find((l) => l.ok && l.entrance && (
        (place.ref && l.ids.includes(place.ref)) || [l.name, l.find].filter(Boolean).some((n) => n.toLowerCase() === place.name.toLowerCase())));
      if (L) {
        try {
          const e = L.entrance(this.ctx);
          if (e && Number.isFinite(e.x) && Number.isFinite(e.z)) { this.teleport(e.x, e.z, Number.isFinite(e.heading) ? e.heading : undefined); return; }
        } catch (err) { console.warn('entrance failed', L.id, err); }
      }
    }
    const b = place.ref ? this.ctx.building(place.ref) : null;
    let cx = place.x, cz = place.z, r = 8;
    if (b) {
      let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
      for (const [x, z] of b.fp) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); minz = Math.min(minz, z); maxz = Math.max(maxz, z); }
      cx = (minx + maxx) / 2; cz = (minz + maxz) / 2; r = Math.hypot(maxx - minx, maxz - minz) / 2;
    }
    if (spawn || !b) { // open places: stand at the point itself
      this.teleport(place.x, place.z, spawn ? -Math.PI / 2 : undefined);
      return;
    }
    const dist = r + 18;
    let best = null;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const px = cx + Math.cos(a) * dist, pz = cz - Math.sin(a) * dist;
      let blocked = 0;
      for (let s = r * 0.6; s <= dist; s += 3) {
        const qx = cx + Math.cos(a) * s, qz = cz - Math.sin(a) * s;
        if (this.collision.solidAt(qx, this.ctx.heightAt(qx, qz) + 1.5, qz) && !(b && Math.hypot(qx - cx, qz - cz) < r * 0.6)) blocked++;
      }
      const end = this.collision.solidAt(px, this.ctx.heightAt(px, pz) + 1, pz) ? 5 : 0;
      const score = blocked + end + (Math.abs(Math.sin(a) + 1) < 0.01 ? -0.1 : 0);
      if (!best || score < best.score) best = { score, a, px, pz };
    }
    const heading = best.a + Math.PI; // face the building
    this.teleport(best.px, best.pz, heading);
  }

  // Find a camera with a clear view of a place: search directions, distances and heights, scoring blocked
  // samples along the sight line (other buildings' colliders and lidar tree crowns). prefAngle: frame radians.
  autoView(place, prefAngle = null) {
    const b = place.ref ? this.ctx.building(place.ref) : null;
    const area = !b && place.ref ? this.world.areas.find((a) => a.id === place.ref) : null;
    const ring = b ? b.fp : area ? area.ring : null;
    let cx = place.x, cz = place.z, r = 15, top = this.ctx.heightAt(place.x, place.z) + 8;
    if (ring) {
      let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
      for (const [x, z] of ring) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); minz = Math.min(minz, z); maxz = Math.max(maxz, z); }
      cx = (minx + maxx) / 2; cz = (minz + maxz) / 2; r = Math.hypot(maxx - minx, maxz - minz) / 2;
    }
    if (b) top = b.top;
    const g0 = this.ctx.heightAt(cx, cz);
    const tgt = new THREE.Vector3(cx, b ? b.base + (top - b.base) * 0.45 : g0 + 2, cz);
    const T = this.trees.positions;
    const treeBlock = (x, y, z) => {
      let n = 0;
      for (let i = 0; i < T.X.length; i++) {
        const dx = T.X[i] - x, dz = T.Z[i] - z;
        const rr = T.R[i] + 1.5;
        if (dx * dx + dz * dz > rr * rr) continue;
        const ty = this.ctx.heightAt(T.X[i], T.Z[i]);
        if (y > ty + T.Hh[i] * 0.35 && y < ty + T.Hh[i] + 0.5) { n++; break; }
      }
      return n;
    };
    let best = null;
    const dists = [r * 1.3 + 25, r * 1.8 + 40];
    const heights = [8, 18, 32];
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      for (const d of dists) for (const h of heights) {
        const px = cx + Math.cos(a) * d, pz = cz - Math.sin(a) * d;
        const py = this.ctx.heightAt(px, pz) + h;
        if (this.collision.solidAt(px, py, pz)) continue;
        let blocked = 0;
        const steps = 40;
        for (let s = 0; s < steps; s++) {
          const t = s / steps;
          const x = px + (tgt.x - px) * t, y = py + (tgt.y - py) * t, z = pz + (tgt.z - pz) * t;
          if (b && Collision.inside(b.fp, x, z)) break; // reached the target
          if (this.collision.solidAt(x, y, z)) blocked += 2;
          else if (y < this.ctx.heightAt(x, z)) blocked += 2;
          else blocked += treeBlock(x, y, z) * (t < 0.3 ? 3 : 1); // trees next to the camera hide the most
        }
        let score = blocked * 10 + h * 0.08 + d * 0.01;
        if (prefAngle != null) score += (1 - Math.cos(a - prefAngle)) * 6;
        if (!best || score < best.score) best = { score, pos: new THREE.Vector3(px, py, pz) };
      }
    }
    if (!best) return { pos: new THREE.Vector3(cx + r + 40, this.ctx.heightAt(cx, cz) + 40, cz), look: tgt };
    return { pos: best.pos, look: tgt };
  }

  // water lookup: a 2 m raster of all water polygons over the world box (built once; the OSM river outline has
  // ~10,700 vertices, so per-call polygon tests made click-to-move plans take about a second)
  buildWaterMask() {
    const b = this.world.meta.bounds, C = 2;
    const nx = Math.ceil((b.maxX - b.minX) / C), nz = Math.ceil((b.maxZ - b.minZ) / C);
    const mask = new Uint8Array(nx * nz);
    const xs = [];
    const rowZ = (j) => b.minZ + (j + 0.5) * C;
    for (const w of this._water) {
      // docs/fix/C: each edge is filed under the rows it crosses, so a row tests only its own edges (the river's
      // 12,000 edges were tested on every one of 1,600 rows). Same crossing test, same formula, same ring order: the
      // mask is the same bit for bit.
      const rows = new Map();
      for (const ring of [w.ring, ...w.holes]) {
        for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
          const z1 = ring[i][1], z2 = ring[k][1];
          if (z1 === z2) continue;
          const j0 = Math.max(0, Math.floor((Math.min(z1, z2) - b.minZ) / C - 0.5) - 1);
          const j1 = Math.min(nz - 1, Math.ceil((Math.max(z1, z2) - b.minZ) / C - 0.5) + 1);
          for (let j = j0; j <= j1; j++) {
            const z = rowZ(j);
            if ((z1 > z) === (z2 > z)) continue;
            let list = rows.get(j);
            if (!list) rows.set(j, (list = []));
            list.push(ring[i], ring[k]);
          }
        }
      }
      for (const [j, list] of rows) {
        const z = rowZ(j);
        if (z < w.bb[1] || z > w.bb[3]) continue;
        xs.length = 0;
        for (let e = 0; e < list.length; e += 2) {
          const [x1, z1] = list[e], [x2, z2] = list[e + 1];
          xs.push(x1 + ((z - z1) / (z2 - z1)) * (x2 - x1));
        }
        xs.sort((p, q) => p - q);
        for (let k = 0; k + 1 < xs.length; k += 2) {
          const i0 = Math.max(0, Math.ceil((xs[k] - b.minX) / C - 0.5)), i1 = Math.min(nx - 1, Math.floor((xs[k + 1] - b.minX) / C - 0.5));
          for (let i = i0; i <= i1; i++) mask[j * nx + i] = 1;
        }
      }
    }
    this._waterMask = { mask, nx, nz, C, x0: b.minX, z0: b.minZ };
  }
  waterAt(x, z) {
    const m = this._waterMask;
    if (m) {
      const i = Math.floor((x - m.x0) / m.C), j = Math.floor((z - m.z0) / m.C);
      if (i >= 0 && j >= 0 && i < m.nx && j < m.nz) return m.mask[j * m.nx + i] === 1;
    }
    for (const w of this._water || []) {
      if (x < w.bb[0] || x > w.bb[2] || z < w.bb[1] || z > w.bb[3]) continue;
      if (Collision.inside(w.ring, x, z) && !w.holes.some((h) => Collision.inside(h, x, z))) return true;
    }
    return false;
  }
  doEmote(name) {
    if (!EMOTES.includes(name)) return;
    this.emote = { name, t: 0 };
    this.net?.emote(name);
  }
  doPhrase(i) { if (Number.isInteger(i) && i >= 0 && i < PHRASES.length) this.net?.phrase(i); }
  talk() {
    const p = this.player;
    if (p && (p.mode === 'broom' || p.mode === 'horse' || p.mode === 'bike')) return null;
    const npc = this.npcs?.talkableNear(p.x, p.z, 3.5);
    if (npc) { this.ui?.showDialogue?.(npc); this.progress?.talked(npc); }
    return npc;
  }
  setMode(mode) { this.player?.setMode(mode); }
  // ---- Adventurer classic controls (docs/ENGINE-API.md) ----
  adventurer() { return this.look?.style === 'adventurer'; }
  setSetting(key, value) {
    if (!(key in this.settings)) return;
    this.settings[key] = !!value;
    try { localStorage.setItem('unr.settings.v1', JSON.stringify(this.settings)); } catch { /* session only */ }
    this.applyControls();
    this.events.dispatchEvent(new CustomEvent('settings', { detail: { settings: { ...this.settings } } }));
  }
  applyControls() {
    const adv = this.adventurer();
    this.follow?.setClassic(adv && this.settings.classicCamera);
    if (!this.settings.clickToMove) this.autopilot?.cancel();
    if (!adv || !this.settings.targetSelect) this.select(null);
  }
  select(t) {
    this.selected = t || null;
    if (!t) this.autopilot?.followId != null && this.autopilot.cancel();
    this.events.dispatchEvent(new CustomEvent('select', { detail: this.selected }));
  }
  followTarget(t) {
    if (!t) { this.autopilot.cancel(); return; }
    this.selected = t;
    this.autopilot.follow(`${t.kind}:${t.id}`);
  }
  targetPos(t) {
    if (!t) return null;
    if (t.kind === 'player') { const q = this.net?.players?.get(t.id); return q ? { x: q.x, z: q.z } : null; }
    const n = this.npcs?.talkables?.()?.find((q) => String(q.id ?? q.name) === String(t.id));
    return n ? { x: n.x, z: n.z } : null;
  }
  // A click on the world. `c.mouse`: a left click of the mouse (desktop, every look); otherwise a tap from the touch
  // layer, which only the Adventurer controls and the social menu send. `adv`: those older controls are on.
  handleClick(c, adv = true) {
    const W = innerWidth, H = innerHeight, v = this._pv || (this._pv = new THREE.Vector3());
    if (c.mouse) {
      // a window or dialog is open over the world: the click belongs to it (a press that began over one never gets
      // here: src/engine/input.js; this is for one that opened since)
      if (uiOpen() === 'panel') return;
      // a person, a campus character or anything else with a menu under the pointer: that menu (src/mmo), no walk
      if (this.worldClick?.(c.x, c.y)) return;
      // the press closed a small menu: that is all it does
      if (c.noWalk) return;
    }
    if (adv && this.settings.targetSelect) {
      let best = null;
      const p0 = this.player;
      const consider = (kind, id, x, y, z, info) => {
        if (Math.hypot(x - p0.x, z - p0.z) > 80) return; // only people near you can be selected
        v.set(x, y, z).project(this.camera);
        if (v.z > 1 || v.z < -1) return;
        const sx = (v.x * 0.5 + 0.5) * W, sy = (-v.y * 0.5 + 0.5) * H, d = Math.hypot(sx - c.x, sy - c.y);
        if (d < 44 && (!best || d < best.d)) best = { d, t: { kind, id, ...info } };
      };
      for (const q of this.net?.players?.values?.() || []) consider('player', q.id, q.x, q.y + 1.2, q.z, { name: q.name, level: q.level ?? 1, banner: q.look?.banner ?? -1 });
      for (const n of this.npcs?.talkables?.() || []) consider('npc', n.id ?? n.name, n.x, (n.y ?? 0) - 0.8, n.z, { name: n.name, level: n.level ?? 1, banner: -1, role: n.role });
      if (best) { this.select(best.t); return; }
    }
    if (!this.settings.clickToMove) return;
    if (this.player.mode === 'broom') return; // on the broom a click does not start a walk
    const ray = this._ray || (this._ray = new THREE.Raycaster());
    ray.setFromCamera({ x: (c.x / W) * 2 - 1, y: -(c.y / H) * 2 + 1 }, this.camera);
    const targets = [...this.terrain.meshes().filter(Boolean).slice(0, 2), this.buildings.mesh];
    const hits = [...ray.intersectObjects(targets, false), ...ray.intersectObjects(this.landmarkObjects || [], true)].sort((a, b) => a.distance - b.distance);
    const hit = hits[0];
    if (hit) { if (this.autopilot.followId != null) this.autopilot.follow(null); this.autopilot.moveTo(hit.point.x, hit.point.z, this.player); }
  }
  setLook(look, opts) { this.look = look; this.avatar?.setLook(look); if (opts?.syncNet !== false) this.net?.setLook(look); this.applyControls(); }
  connectPresence() {
    if (this.halted) return;
    if (this.net && this._netUrl && !this._netStarted) {
      this._netStarted = true;
      this.net.setLook?.(this.look || DEFAULT_LOOK);
      this.net.connect();
    }
  }
  haltForReplaced() {
    if (this.halted) return;
    this.halted = true;
    this.playing = false;
    if (this._rafId) { cancelAnimationFrame(this._rafId); this._rafId = 0; }
    try { this.autopilot?.cancel?.(); } catch { /* ignore */ }
    try { this.input?.keys?.clear?.(); } catch { /* ignore */ }
    try { this.net?.replaceLocally?.(); } catch { /* ignore */ }
    try { if (this.renderer?.domElement) this.renderer.domElement.style.display = 'none'; } catch { /* ignore */ }
    try { const lb = document.getElementById('labels'); if (lb) lb.hidden = true; } catch { /* ignore */ }
  }
  start() {
    if (this.halted) return;
    // drop anything typed or dragged on the title screen so Play does not start with a jump or a camera whip
    const i = this.input; i.consumeLook(); i.consumeZoom(); i.consumeJump(); i.consumeBike(); i.consumeHorse(); i.consumeTalk(); i.consumeClick(); i.keys.clear();
    this.playing = true; this.ctx.real?.loader.start(); this.renderer.domElement.focus?.();
    // an old link with ?horse or ?bike starts walking: the bike and the horse are gone (the broom is the only ride)
    if (this.params.has('closecam')) { this.follow.setClassic(false); this.follow.wantDist = this.follow.curDist = 4.2; this.follow.pitch = 0.2; this.follow.inited = false; }
    if (this.params.has('face')) { this.follow.yaw = this.player.heading + Math.PI; this.follow.pitch = 0.18; } // camera in front of the avatar
    this.connectPresence();
  }
  // labels are hidden on the title screen (see step)

  run(ui) {
    this.ui = ui;
    let last = performance.now();
    let frames = 0;
    const dbg = document.getElementById('debug');
    if (this.params.has('debug')) dbg.style.display = 'block';
    const shotFrames = Number(this.params.get('shotframes') || 3);
    const renderScene = () => {
      if (this.ctx.real && this.atmosphere.render) this.atmosphere.render(this.renderer, this.scene, this.camera);
      else this.renderer.render(this.scene, this.camera);
    };
    this.renderOnce = () => { renderScene(); if (this.playing) { this.labels.update(this.camera); this.labels.update(this.camera); } };
    const intervals = [];
    let slowFor = 0;
    const loop = () => {
      if (this.halted) return;
      if (this.params.has('shot') && frames > shotFrames) { window.__shotReady = true; return; } // freeze for capture
      this._rafId = requestAnimationFrame(loop);
      const now = performance.now();
      const rawDt = (now - last) / 1000;
      const dt = Math.min(0.05, rawDt);
      last = now;
      intervals.push(rawDt * 1000); if (intervals.length > 90) intervals.shift();
      // automatic quality step-down: frame interval above 33 ms for 3 s while playing
      if (this.playing && !this.qualityPinned && this.quality !== 'low' && document.visibilityState === 'visible' && rawDt < 0.5) {
        slowFor = rawDt > 0.033 ? slowFor + rawDt : Math.max(0, slowFor - rawDt * 2);
        if (slowFor > 3) { slowFor = 0; this.setQuality(this.quality === 'high' ? 'medium' : 'low'); this.ui?.showToast?.(`Graphics set to ${this.quality} for smoother play`); }
      }
      // a phone's picture: one step less sharp when this phone keeps missing its frames with it. Only while the size on
      // the renderer is still the one set here (a test tool that set its own keeps it).
      if (this.phoneRes && this.quality === 'low' && this.playing && document.visibilityState === 'visible' && this.renderer.getPixelRatio() === this._ownRatio) {
        if (this.phoneRes.frame(rawDt) != null) { this.renderer.setPixelRatio(this.pixelRatio()); this.resize(); }
      }
      const t0 = performance.now();
      this.step(dt);
      renderScene();
      const ft = performance.now() - t0;
      this.frameTimes.push(ft); if (this.frameTimes.length > 60) this.frameTimes.shift();
      const info = this.renderer.info.render;
      if (frames % 10 === 0 || this.params.has('shot')) window.__stats = {
        calls: info.calls, triangles: info.triangles, frameMs: +(this.frameTimes.reduce((s, v) => s + v, 0) / this.frameTimes.length).toFixed(1),
        geometries: this.renderer.info.memory.geometries, textures: this.renderer.info.memory.textures,
        player: this.player ? { x: +this.player.x.toFixed(1), y: +this.player.y.toFixed(1), z: +this.player.z.toFixed(1) } : null,
        camera: this.camera.position.toArray().map((v) => +v.toFixed(1)), quality: this.quality, pixelRatio: this.renderer.getPixelRatio(), skin: this.skin,
        landmarks: this.landmarks,
        fps: +(1000 / Math.max(1, intervals.reduce((s, v) => s + v, 0) / intervals.length)).toFixed(1),
        frameIntervalMs: +(intervals.reduce((s, v) => s + v, 0) / intervals.length).toFixed(1),
        net: this.net ? { state: this.net.state, count: this.net.count, players: this.net.players?.size || 0 } : null,
        npcs: this.npcs ? this.npcs.count() : 0,
      };
      if (dbg.style.display === 'block' && (frames % 10 === 0)) {
        const s = window.__stats;
        dbg.textContent = `${s.fps} fps  frame ${s.frameIntervalMs} ms  cpu+submit ${s.frameMs} ms\ncalls ${s.calls}  tris ${(s.triangles / 1000).toFixed(0)}k  quality ${s.quality}${this.qualityPinned ? ' (pinned)' : ''}\nnet ${s.net?.state} ${s.net?.count ?? ''}  npcs ${s.npcs}\npos ${s.player?.x} ${s.player?.y} ${s.player?.z}`;
      }
      frames++;
    };
    loop();
  }

  step(dt) {
    if (this.halted) return;
    const p = this.player;
    if (this.playing && !this.follow.fixed) {
      const click = this.input.consumeClick();
      const adv = this.adventurer() || config.SOCIAL_MENU;
      // a phone tap on a story NPC walks over and talks, in every look. Anything else is as before:
      // a mouse click walks and picks for every look; a tap from the touch layer only with the older controls
      if (click && !click.mouse && this.storyNpcTap?.(click.x, click.y)) { /* the NPC took the tap */ }
      else if (click && (adv || click.mouse)) this.handleClick(click, adv);
      const following = this.autopilot.followId != null;
      const tpos = following ? this.targetPos(this.selected) : null;
      if (this.autopilot.active && !following && p.mode === 'broom') this.autopilot.cancel(); // hopped on the broom mid-walk
      const ap = (adv || this.autopilot.active) && (this.settings.clickToMove || following) ? this.autopilot.input(dt, this.input, p, this.follow.yaw, tpos) : null;
      // while a click walks the player the camera stays where the player put it (it does not swing behind them:
      // the next click would land somewhere else)
      this.follow.holdYaw = this.autopilot.active;
      p.update(dt, ap || this.input, this.follow.yaw);
      if (this.selected && this.selected.kind === 'player' && !this.net?.players?.has(this.selected.id)) this.select(null);
      if (this.input.consumeTalk()) this.talk();
    } else if (this.playing) {
      this.input.consumeLook(); this.input.consumeJump(); this.input.consumeBike(); this.input.consumeTalk(); this.input.consumeClick();
    }
    if (this.emote) { this.emote.t += dt; if (p.speed > 0.5 || (this.emote.name !== 'sit' && this.emote.name !== 'dance' && this.emote.t > 3)) this.emote = null; }
    const pst = p.state();
    pst.emote = this.emote ? this.emote.name : null; pst.emoteT = this.emote ? this.emote.t : 0;
    this.avatar.object.position.set(p.x, p.y, p.z);
    this.avatar.object.rotation.y = p.heading - Math.PI / 2;
    this.avatar.update(dt, pst);
    if (this.playing) this.follow.update(dt, this.input, p);
    else this.titleCamera(dt);
    const focus = this._focus || (this._focus = new THREE.Vector3());
    focus.set(p.x, p.y, p.z);
    if (this.follow.fixed) focus.copy(this.follow.fixed.look);
    // near terrain and near trees follow the view; fixed cameras (screenshots) centre detail between camera and target
    const nf = this.follow.fixed ? this.follow.fixed.pos.clone().lerp(this.follow.fixed.look, 0.4) : focus;
    this.terrain.update(nf.x, nf.z);
    this.trees.update(nf.x, nf.z);
    this.buildings?.update?.(nf.x, nf.z);
    this.atmosphere.update(dt, focus);
    const st = this.atmosphere.getState();
    const sunUp = st.sunDir ? st.sunDir.y : 1;
    this.nightFactor = Math.min(1, Math.max(0, (0.06 - sunUp) / 0.16));
    this.buildings.nightUniform.value = this.nightFactor;
    this.lamps?.update(dt);
    this.progress?.update(dt, p, this.playing && !this.follow.fixed);
    if (this.npcs) { try { this.npcs.update(dt, this.camera, this.ctx.getPlayer()); } catch (e) { console.error('npcs', e); this.npcs = null; } }
    if (this.hunt) { try { this.hunt.update(dt, this.camera); } catch (e) { console.error('hunt', e); } }
    if (this.playing) {
      this.net?.sendState({ x: p.x, y: p.y, z: p.z, heading: p.heading, speed: p.speed, mode: p.running && p.speed > 4 ? 'run' : 'walk', grounded: p.grounded, emote: pst.emote });
      const npc = this.npcs && !this.follow.fixed ? this.npcs.talkableNear(p.x, p.z, 3.5) : null;
      const hint = npc ? `${this.isMobile ? 'Tap Talk' : 'Press E'} to talk to the ${npc.role || npc.name}` : null;
      this.input.talkAvailable = !!npc;
      if (hint !== this._hint) { this._hint = hint; this.ui?.setTalkHint?.(hint); }
    }
    this.net?.update(dt, this.camera);
    if (this.playing) this.labels.update(this.camera);
    this.ui?.update(dt);
  }

  titleCamera(dt) {
    this._tt = (this._tt || 0) + dt;
    const p = this.player;
    const h = p.heading;
    const fx = Math.cos(h), fz = -Math.sin(h);
    const sway = Math.sin(this._tt * 0.25) * 0.35;
    const a = h + 0.25 + sway;
    const d = this.isMobile && innerWidth < innerHeight ? 7.5 : 5.2;
    this.camera.position.set(p.x + Math.cos(a) * d, p.y + 1.7, p.z - Math.sin(a) * d);
    // look at a point left of the avatar (as seen from the camera) so it sits right of the title panel on desktop
    const cam = this.camera.position;
    let dx = p.x - cam.x, dz = p.z - cam.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const rx = -dz, rz = dx;
    const k = this.isMobile || innerWidth < 700 ? 0 : 1.9;
    void fx; void fz;
    this.camera.lookAt(p.x - rx * k, p.y + (innerWidth < 700 ? 0.6 : 1.1), p.z - rz * k);
  }
}

export { LOOK_OPTIONS, DEFAULT_LOOK };
