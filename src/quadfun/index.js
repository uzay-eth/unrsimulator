// Quad Attractions client entry point (docs/designs/quad-attractions.md):
// Installs the four Quad attractions (Wolf Pack Claw, Quad Photo Booth, Reno Food Truck "Sierra Bites",
// Street Busker "Juno"), low-poly 3D scenery, overhead markers, minimap/fullmap pins, Mateo & Juno NPCs,
// spatial looping busker music, synced group dance, Food Truck buff HUD & 3D VFX, and client-only PNG Photo Booth.
// Compiled into dist only while VITE_QUAD_FUN=1 (vite.config.js strips // @quadfun lines otherwise).
import './quadfun.css';
import './photobooth.css';
import { quadFrame, quadOutline } from '../../shared/quad-hub.js';
import {
  BUSKER_DANCE_RADIUS_M, BUSKER_MUSIC_FULL_M, BUSKER_MUSIC_RADIUS_M,
  FOOD_SPEED_MULT, QUADFUN_NPC_IDS, QUADFUN_REACH_M,
  buskerBeatPhase, quadFunSpots,
} from '../../shared/quadfun.js';
import { xmasOn } from '../xmas/switch.js';
import { createLayers } from '../econ/layers.js';
import { setKeepsakeIconProvider } from '../econ/inventory.js';
import { isCompetitiveMode, quadFunOn } from './switch.js';
import { buildQuadFun, createBuffVfx } from './build.js';
import { createQuadFunMarkers } from './markers.js';
import { createBuskerAudio } from './busker-audio.js';
import { createQuadFunClient } from './client.js';
import { createPhotoBooth } from './photobooth.js';
import { createClawUi } from './claw-ui.js';
import { createTruckUi } from './truck-ui.js';
import { createBuskerUi } from './busker-ui.js';
import { createBuffHud } from './buff-hud.js';
import { keepsakeIconSvg } from './icons.js';

const HUB_TAG = Object.freeze({ tagRange: [8, 13], tagGroup: 'hub', tagGroupMax: [6, 9] });
const MARKER_Y = 2.95;

const ATTRACTION_NPCS = Object.freeze({
  truck: Object.freeze({
    id: QUADFUN_NPC_IDS.truck,
    name: 'Mateo',
    role: 'Food Truck Chef',
    level: 32,
    look: { skin: 0xc98c5c, hair: 0x1e1612, hairStyle: 'short', top: 0xc94a36, bottom: 0x262c36, shoes: 0x23262c, hat: 'cap' },
    lines: [
      'Hot cocoa, street tacos, warm churros — freshly made right here on the Quad!',
      'Grab a snack before class. Nothing stacks past one of each, so mix and match!',
    ],
  }),
  busker: Object.freeze({
    id: QUADFUN_NPC_IDS.busker,
    name: 'Juno',
    role: 'Quad Busker',
    level: 29,
    look: { skin: 0xe6bc96, hair: 0x4b2e1e, hairStyle: 'curly', top: 0x4a2a6a, bottom: 0x2b3446, shoes: 0x5c3d2e, hat: 'beanie' },
    lines: [
      'Pull up a spot on the lawn and drop a Dance emote — everyone nearby locks onto the beat!',
      'Tips go straight into keeping the guitar strings fresh. Today\'s top tippers are up on my chalkboard!',
    ],
  }),
});

const MINIMAP_META = Object.freeze({
  claw:   { glyph: 'claw',  color: '#e8a838', label: 'Wolf Pack Claw' },
  photo:  { glyph: 'cam',   color: '#5ca7ff', label: 'Quad Photo Booth' },
  truck:  { glyph: 'food',  color: '#e66b4c', label: 'Sierra Bites Food Truck' },
  busker: { glyph: 'music', color: '#c084fc', label: 'Juno · Quad Busker' },
});

function detectProfErrands(api, params) {
  if (api?.profErrands) return true;
  if (import.meta.env?.VITE_PROF_ERRANDS !== '1' || import.meta.env?.VITE_ECON !== '1') return false;
  const p = params instanceof URLSearchParams ? params : null;
  if (p) {
    const v = String(p.get('errands') ?? '').trim().toLowerCase();
    if (v === '0' || v === 'off' || v === 'false') return false;
  }
  return true;
}

// ---- 0-WB guard (first-10-min item #10): a paid attraction never opens a dead-end modal from a walk-up ----------------
/** Paid attractions: Wolf Pack Claw and Sierra Bites. The Photo Booth and Juno (free music & dance) stay open at 0 WB. */
export const PAID_ATTRACTIONS = Object.freeze(['claw', 'truck']);
/** The non-blocking hint shown instead of a paid modal at 0 WB. */
export const ZERO_WB_HINT = 'Earn WB from quests & errands';

/** The player's Wolf Bucks when known (ECON's state, else the quadfun client's), else null (offline, not told yet). */
export function knownWb(econClient, client) {
  const raw = econClient?.state?.silver ?? client?.silver;
  if (raw == null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * True when a walk-up open (E, the proximity prompt, talking to Mateo) of a paid attraction would land on a dead end:
 * the attraction is on and online, and the balance is known to be 0 WB. Unknown balance, offline, or a free attraction:
 * false (the modal opens as before). Direct API opens (openClaw, openTruck, openAttraction) never ask.
 */
export function zeroWbBlocks(id, { econClient = null, client = null } = {}) {
  if (!PAID_ATTRACTIONS.includes(id)) return false;
  if (econClient?.state?.ok === false || client?.cfg?.on === false || client?.state?.ok === false) return false;
  const wb = knownWb(econClient, client);
  return wb != null && wb <= 0;
}

/** The proximity prompt's text for a kiosk; at 0 WB the claw's names the hint instead of offering a play. */
export function kioskPromptText(id, { mobile = false, broke = false } = {}) {
  if (id === 'claw') {
    if (broke) return `Wolf Pack Claw · ${ZERO_WB_HINT}`;
    return mobile ? 'Play Wolf Pack Claw' : 'E · Play Wolf Pack Claw';
  }
  return mobile ? 'Step into Photo Booth' : 'E · Step into Photo Booth';
}

function mkPrompt(doc, uiRoot) {
  const btn = doc.createElement('button');
  btn.type = 'button';
  btn.className = 'qf-prompt';
  btn.setAttribute('data-qf-prompt', '');
  btn.hidden = true;
  uiRoot?.append?.(btn);
  return btn;
}

export function installQuadFun(engine, api, ui, uiRoot, params) {
  if (!quadFunOn(params) || !engine?.scene || !engine.world) return null;
  const ring = quadOutline(engine.world);
  const frame = quadFrame(ring);
  if (!frame) return null;

  const doc = globalThis.document;
  const heightAt = (x, z) => { const y = engine.ctx?.heightAt?.(x, z); return Number.isFinite(y) ? y : 0; };
  const tier = () => (['high', 'medium', 'low'].includes(engine.quality) ? engine.quality : 'high');
  const night = () => Number(engine.nightFactor || 0);
  const winter = xmasOn({ params });
  const profErrands = detectProfErrands(api, params);
  const spots = quadFunSpots({ profErrands });

  // World positions of each attraction (plus front standing spot for NPCs/camera)
  const worldSpots = {};
  for (const s of spots) {
    const [x, z] = frame.toWorld(s.lx, s.lz);
    const heading = frame.headingOf(s.faceDeg);
    worldSpots[s.id] = { ...s, x, y: heightAt(x, z), z, heading };
  }

  // Register custom keepsake SVG icons in the ECON Bag
  setKeepsakeIconProvider((info) => keepsakeIconSvg(info?.kind || info?.id));

  // ---- 1. Low-poly 3D scenery & overhead markers ------------------------------------------------------------------
  const scenery = buildQuadFun(frame, heightAt, { spots, quality: tier(), winter });
  engine.scene.add(scenery.root);
  for (const col of scenery.colliders) engine.collision?.add?.(col);

  const markerList = spots.map((s) => {
    const w = worldSpots[s.id];
    const lift = s.id === 'truck' ? 3.55 : (s.id === 'photo' ? 3.75 : (s.id === 'claw' ? 3.15 : MARKER_Y));
    return { id: `qf:${s.id}`, kind: s.id, x: w.x, y: w.y + lift, z: w.z };
  });
  const markers = createQuadFunMarkers({ scene: engine.scene }, markerList);
  const buffVfx = createBuffVfx({ scene: engine.scene });

  // ---- 2. Food Truck NPC (Mateo) & Street Busker NPC (Juno) -------------------------------------------------------
  const addNpc = (id, offsetFront, offsetSide = 0) => {
    const spec = ATTRACTION_NPCS[id];
    const w = worldSpots[id];
    if (!spec || !w || !engine.npcs?.addHubPerson) return;
    const fx = Math.cos(w.heading), fz = -Math.sin(w.heading);
    const rx = Math.sin(w.heading), rz = Math.cos(w.heading);
    const nx = w.x + fx * offsetFront + rx * offsetSide;
    const nz = w.z + fz * offsetFront + rz * offsetSide;
    engine.npcs.addHubPerson({
      id: spec.id,
      name: spec.name,
      role: spec.role,
      level: spec.level,
      look: spec.look,
      lines: spec.lines,
      x: nx,
      z: nz,
      heading: w.heading,
      tag: HUB_TAG,
    });
  };
  // Mateo stands right by the open serving window of Sierra Bites; Juno stands centred on the busker rug
  addNpc('truck', 1.55, -0.45);
  addNpc('busker', 0.08, -0.05);

  // ---- 3. Client, spatial busker audio, and all four attraction UIs -----------------------------------------------
  const toast = (msg) => { if (msg) { try { ui?.showToast?.(msg); } catch { /* ignore */ } } };
  const client = createQuadFunClient({ net: api.net || engine.net || null, toast });
  const audio = createBuskerAudio({ engine, fullM: BUSKER_MUSIC_FULL_M, maxM: BUSKER_MUSIC_RADIUS_M });
  const econClient = api.econ?.client || api.econ?._?.client || null;
  const sharedLayers = (api.econ?._?.layers && typeof api.econ._.layers.open === 'function')
    ? api.econ._.layers
    : ((api.mmo?.layers && typeof api.mmo.layers.open === 'function') ? api.mmo.layers : null);
  const ownLayers = !sharedLayers;
  const layers = sharedLayers || createLayers({ api, doc, win: globalThis.window });

  const photoBooth = createPhotoBooth({
    engine,
    api,
    uiRoot,
    boothSpot: () => worldSpots.photo,
    toast,
  });

  const clawUi = createClawUi({
    client,
    econClient,
    layers,
    toast,
    onPlayAnim: () => scenery.triggerClawAnim(),
  });

  const truckUi = createTruckUi({
    client,
    econClient,
    layers,
    toast,
  });

  function triggerBuskerDance() {
    const bw = worldSpots.busker;
    const pl = engine.player;
    if (bw && pl && Math.hypot(pl.x - bw.x, pl.z - bw.z) > BUSKER_DANCE_RADIUS_M) {
      toast('Walk closer to Juno on the Quad to join the group dance!');
      return;
    }
    buskerUi.close();
    try { api.emote?.('dance'); } catch { /* ignore */ }
    client.setDanceJoin(true);
  }

  const buskerUi = createBuskerUi({
    client,
    econClient,
    audio,
    layers,
    toast,
    onDance: triggerBuskerDance,
  });

  const buffHud = createBuffHud({ client });

  function closeAll() {
    photoBooth.exit();
    clawUi.close();
    truckUi.close();
    buskerUi.close();
  }

  function openAttraction(id) {
    if (id === 'photo') { clawUi.close(); truckUi.close(); buskerUi.close(); photoBooth.enter(); return true; }
    if (id === 'claw') { photoBooth.exit(); truckUi.close(); buskerUi.close(); clawUi.open(); return true; }
    if (id === 'truck') { photoBooth.exit(); clawUi.close(); buskerUi.close(); truckUi.open(); return true; }
    if (id === 'busker') { photoBooth.exit(); clawUi.close(); truckUi.close(); buskerUi.open(); return true; }
    return false;
  }

  /** A walk-up open (E, the prompt, Mateo): at 0 WB a paid attraction shows the hint instead of its modal. */
  function openInteractive(id) {
    if (zeroWbBlocks(id, { econClient, client })) { toast(ZERO_WB_HINT); return false; }
    return openAttraction(id);
  }

  // Sync live leaderboard onto Juno's 3D chalkboard & dancer count onto ground beat ring
  const offBoard = client.on('board', (board) => scenery.updateLeaderboard(board));
  const offDance = client.on('dance', (dance) => {
    const list = Array.isArray(dance?.dancers) ? dance.dancers : [];
    scenery.setDancerCount(list.length);
  });
  scenery.updateLeaderboard(client.state.board);

  // ---- 4. Dialog & proximity E/tap interaction hooks --------------------------------------------------------------
  let prevShowDialogue = null;
  let wrappedShowDialogue = null;
  if (ui && typeof ui.showDialogue === 'function') {
    prevShowDialogue = ui.showDialogue;
    wrappedShowDialogue = function quadFunDialogue(npc) {
      if (npc?.id === QUADFUN_NPC_IDS.truck) { openInteractive('truck'); return true; }
      if (npc?.id === QUADFUN_NPC_IDS.busker) { openAttraction('busker'); return true; }
      return prevShowDialogue.call(this, npc);
    };
    ui.showDialogue = wrappedShowDialogue;
  }

  // Proximity prompt button for Claw Machine & Photo Booth kiosks (clickable & works with E key)
  const promptBtn = doc ? mkPrompt(doc, uiRoot) : null;
  let nearKioskId = null;
  let promptSig = '';

  function nearestKiosk() {
    const pl = engine.player;
    if (!pl || pl.mode === 'broom' || pl.mode === 'bike' || pl.mode === 'horse') return null;
    let best = null, bestD = QUADFUN_REACH_M;
    for (const id of ['claw', 'photo']) {
      const w = worldSpots[id];
      if (!w) continue;
      const d = Math.hypot(pl.x - w.x, pl.z - w.z);
      if (d <= bestD) { bestD = d; best = id; }
    }
    return best;
  }

  promptBtn?.addEventListener('click', () => {
    if (nearKioskId) openInteractive(nearKioskId);
  });

  // Wrap engine.talk() so pressing E near Claw Machine or Photo Booth opens it cleanly when no NPC is closer
  const baseTalk = engine.talk?.bind(engine);
  const wrappedTalk = () => {
    if (photoBooth.active) return null;
    const hit = baseTalk ? baseTalk() : null;
    if (hit) return hit;
    const k = nearestKiosk();
    if (k) { openInteractive(k); return { id: `qf-${k}`, name: worldSpots[k].name }; }
    return null;
  };
  if (baseTalk) engine.talk = wrappedTalk;

  // ---- 5. Minimap, Full Map & Places integration (composable with Professor Errands!) -----------------------------
  const myMarkers = spots.map((s) => {
    const w = worldSpots[s.id];
    const m = MINIMAP_META[s.id] || { glyph: '!', color: '#f2cf88', label: s.name };
    return {
      id: `quadfun:${s.id}`,
      quadFunId: s.id,
      name: m.label,
      label: m.label,
      x: w.x,
      z: w.z,
      glyph: m.glyph,
      color: m.color,
      priority: 1,
    };
  });
  const markerSig = `qf:${profErrands ? 1 : 0}:${myMarkers.length}`;
  let removeMapMarkers = () => {};
  if (typeof api.addMinimapMarkers === 'function') {
    removeMapMarkers = api.addMinimapMarkers({ list: () => myMarkers, sig: () => markerSig });
  } else {
    const prevMarkers = api.minimapMarkers || null;
    const combined = {
      list: () => [...(prevMarkers?.list?.() || []), ...myMarkers],
      sig: () => `${prevMarkers?.sig?.() || ''}|${markerSig}`,
    };
    api.minimapMarkers = combined;
    removeMapMarkers = () => {
      if (api.minimapMarkers === combined) api.minimapMarkers = prevMarkers;
    };
  }

  const addedPlaces = [];
  if (Array.isArray(api.places)) {
    for (const m of myMarkers) {
      const place = { name: m.name, kind: 'poi', x: m.x, z: m.z, quadFunId: m.quadFunId, aka: ['Quad Attractions', 'The Quad'] };
      api.places.push(place);
      addedPlaces.push(place);
    }
    api.places.sort((a, b) => a.name.localeCompare(b.name));
  }

  // ---- 6. Per-frame loop: animations, spatial music, synced group dance, speed buff, VFX -------------------------
  let time = 0;
  let hudTickAcc = 0;
  let localDanceSent = false;
  let disposed = false;

  const inCompetitiveMode = () => isCompetitiveMode(api, doc);

  function dancePhaseFor(pos) {
    const bw = worldSpots.busker;
    if (!bw || !pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.z)) return null;
    if (Math.hypot(pos.x - bw.x, pos.z - bw.z) > BUSKER_DANCE_RADIUS_M) return null;
    const d = client.state.dance;
    return buskerBeatPhase(client.syncedNow(), d?.epochMs || 0, d?.bpm || 108);
  }

  const netRef = api.net || engine.net || null;
  if (netRef) netRef._dancePhaseFor = dancePhaseFor;

  const onQuality = () => { scenery.applyQuality(tier()); };
  engine.events?.addEventListener?.('quality', onQuality);

  const baseStep = engine.step.bind(engine);
  const step = (dt) => {
    const d = Math.min(0.05, Math.max(0, Number(dt) || 0));
    const pl = engine.player;

    // Apply Food Truck +10% on-foot run speed buff (non-stacking, suppressed in snowball duels & class games)
    if (pl) {
      const speedBuff = client.hasBuff('run_speed') && !inCompetitiveMode();
      pl.speedMultiplier = speedBuff ? FOOD_SPEED_MULT : 1;
    }

    baseStep(dt);
    if (disposed) return;
    time += d;

    try {
      const n = night();
      scenery.update(time, n, d);
      markers.update(time, engine.camera, photoBooth.active);

      // Local player proximity to Busker: spatial music + audio pill + synced dance phase
      const bw = worldSpots.busker;
      let buskerDist = Infinity;
      if (pl && bw) {
        buskerDist = Math.hypot(pl.x - bw.x, pl.z - bw.z);
        audio.update(buskerDist);
        buskerUi.updateProximity(buskerDist);

        const dancingNear = engine.emote?.name === 'dance' && buskerDist <= BUSKER_DANCE_RADIUS_M;
        if (dancingNear) {
          const ph = dancePhaseFor(pl);
          if (ph != null) engine.emote.t = ph;
        }
        if (dancingNear !== localDanceSent) {
          localDanceSent = dancingNear;
          client.setDanceJoin(dancingNear);
        }
        // Keep local dancer visual ring alive even before server echoes
        const serverDancers = client.state.dance?.dancers?.length || 0;
        scenery.setDancerCount(Math.max(serverDancers, dancingNear ? 1 : 0));
      }

      // Food buff cosmetic 3D VFX
      buffVfx.update(d, pl, {
        warmHands: client.hasBuff('warm_hands'),
        ciderGlow: client.hasBuff('cider_glow'),
      });

      // Proximity E / tap prompt for Claw Machine & Photo Booth
      if (promptBtn) {
        const modalOpen = photoBooth.active || clawUi.isOpen() || truckUi.isOpen() || buskerUi.isOpen();
        const k = modalOpen ? null : nearestKiosk();
        const broke = !!k && zeroWbBlocks(k, { econClient, client });
        const sig = k ? `${k}|${broke ? 1 : 0}` : '';
        if (k !== nearKioskId || sig !== promptSig) {
          nearKioskId = k;
          promptSig = sig;
          if (k) {
            promptBtn.textContent = kioskPromptText(k, { mobile: !!api.isMobile, broke });
            promptBtn.hidden = false;
          } else {
            promptBtn.hidden = true;
          }
        }
      }

      // Live buff HUD countdown tick (once per second)
      hudTickAcc += d;
      if (hudTickAcc >= 0.5) {
        hudTickAcc = 0;
        buffHud.tick();
      }
    } catch (e) {
      console.error('[quadfun]', e);
    }
  };
  engine.step = step;
  scenery.update(0, night(), 0);

  // ---- 7. Public API & QA handle ----------------------------------------------------------------------------------
  const handle = {
    spots,
    worldSpots,
    profErrands,
    client,
    audio,
    photoBooth,
    clawUi,
    truckUi,
    buskerUi,
    buffHud,
    openAttraction,
    openInteractive,
    openPhotoBooth: () => openAttraction('photo'),
    openClaw: () => openAttraction('claw'),
    openTruck: () => openAttraction('truck'),
    openBusker: () => openAttraction('busker'),
    closeAll,
    dancePhaseFor,
    /** Stand the player in front of an attraction facing it (QA & stills helper). */
    standAt(id, dist = 3.0) {
      const w = worldSpots[id];
      const pl = engine.player;
      if (!w || !pl) return false;
      const fx = Math.cos(w.heading), fz = -Math.sin(w.heading);
      const px = w.x + fx * dist, pz = w.z + fz * dist;
      const heading = Math.atan2(-(w.z - pz), w.x - px);
      pl.place(px, pz, heading);
      if (engine.follow) { engine.follow.yaw = heading; engine.follow.inited = false; }
      return { x: pl.x, z: pl.z };
    },
    get stats() {
      return { ...scenery.stats, markers: markers.count, profErrands, buffVfx: buffVfx.active };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      engine.events?.removeEventListener?.('quality', onQuality);
      if (engine.step === step) engine.step = baseStep;
      if (engine.talk === wrappedTalk) engine.talk = baseTalk;
      if (ui && ui.showDialogue === wrappedShowDialogue) ui.showDialogue = prevShowDialogue;
      if (engine.player) engine.player.speedMultiplier = 1;
      if (netRef && netRef._dancePhaseFor === dancePhaseFor) netRef._dancePhaseFor = null;
      offBoard?.();
      offDance?.();
      removeMapMarkers();
      if (Array.isArray(api.places) && addedPlaces.length) {
        for (const p of addedPlaces) {
          const i = api.places.indexOf(p);
          if (i >= 0) api.places.splice(i, 1);
        }
      }
      promptBtn?.remove?.();
      photoBooth.dispose();
      clawUi.dispose();
      truckUi.dispose();
      buskerUi.dispose();
      buffHud.dispose();
      if (ownLayers) layers?.dispose?.();
      audio.dispose();
      client.dispose();
      buffVfx.dispose();
      markers.dispose();
      scenery.dispose();
      setKeepsakeIconProvider(null);
      if (api.quadFun === handle) delete api.quadFun;
      if (globalThis.window?.__quadfun === handle) delete globalThis.window.__quadfun;
    },
  };

  api.quadFun = handle;
  if (globalThis.window) globalThis.window.__quadfun = handle;
  return handle;
}
