// The Quad market: the lawn in front of Morrill Hall as the game's town square. A ring of stalls around the tree,
// the campus characters and nine new ones standing there, one conversation box for all of them.
// Compiled only while VITE_QUADHUB=1 (src/quadhub/switch.js). Where everyone stands is shared data
// (shared/quad-hub.js): the server accepts a talk at the same spots.
import { quadFrame, quadOutline, hubSpots, hubMarketPlace, HUB_MOVED_IDS, HUB_TREE } from '../../shared/quad-hub.js';
import { ADVISOR_NPC } from '../../shared/advisor.js';
import { setNpcPlace } from '../npc/places.js';
import { registerNpcAction, hasNpcAction, npcActionHandler } from '../npcdialog/actions.js';
import { npcDialogOpen, closeNpcDialog } from '../npcdialog/index.js';
import { guideToPlace } from '../year/academics/declare-ui.js';
import { xmasOn } from '../xmas/switch.js';
import { hubOn } from './switch.js';
import { buildHub } from './build.js';
import { createCards } from './cards.js';
import { createStanders } from './standers.js';
import { createMarkers } from './markers.js';
import { HUB_NEW_PEOPLE } from './people.js';
import { HUB_LINES } from './lines.js';
import { createCharm } from './charm.js';
import { installHubTalk } from './talk.js';
import { wireHostedBoard } from './board-wire.js';
import { wireHostedBroom } from './broom-wire.js';
import { wireHostedOutfits } from './outfits-wire.js';
import { setStoryVariant } from '../mmo/story/variant.js';
import { HUB_GIVER_SPOTS, HUB_GIVER_PLACES, HUB_STORY_LINES } from './story-text.js';

// People who stand close together limit their own name tags (src/net/overlay.js): metres [phone, desktop], and how
// many of the square's tags are drawn at once.
const HUB_TAG = Object.freeze({ tagRange: [8, 12], tagGroup: 'hub', tagGroupMax: [5, 8] });
// The words for the advisor's place on the square, read by her own module (src/year/academics/advisor/where.js).
const ADVISOR_WORDS = Object.freeze({
  where: 'the Advising stall on the Quad',
  pin: 'Quad',
  desk: 'Advising stall, the Quad',
  welcome: 'Welcome to Advising! My office is still at the Pennington Student Achievement Center; for the market I am out here on the Quad.',
});
const MARKER_ABOVE_GROUND = 2.45; // a role marker floats this far above the ground its character stands on
const TALK_REACH = 4.5; // the person the box is open on is the nearest one within this distance of the player

// Professor errands (src/errands) move the five hub-prof-* out of the square to their campus buildings. Decided here
// inline (build switches + ?errands=0), never by importing src/errands, so a VITE_PROF_ERRANDS=0 build is byte for
// byte what it was: no import of the errands chunk can appear from this file.
const errandsParamOn = (p) => {
  const raw = p && typeof p.get === 'function' ? p.get('errands') : null;
  if (raw == null) return true;
  const v = String(raw).trim().toLowerCase();
  return !(v === '0' || v === 'off' || v === 'false');
};
const profErrandsActive = (params) => import.meta.env.VITE_PROF_ERRANDS === '1' && import.meta.env.VITE_ECON === '1' && errandsParamOn(params);

export function installQuadHub(engine, api, ui, uiRoot, params) {
  if (!hubOn(params) || !engine?.scene || !engine.world) return null;
  const npcs = engine.npcs;
  if (!npcs || typeof npcs.placeOnHub !== 'function') return null;
  const ring = quadOutline(engine.world), frame = quadFrame(ring);
  if (!frame) return null; // a map without the lawn's outline: everyone keeps their campus place
  const profErrands = profErrandsActive(params); // the square knows from the first frame whether the professors moved out
  const spots = hubSpots(ring, { profErrands });
  const heightAt = (x, z) => { const y = engine.ctx?.heightAt?.(x, z); return Number.isFinite(y) ? y : 0; };
  const tier = () => (['high', 'medium', 'low'].includes(engine.quality) ? engine.quality : 'high');
  const night = () => Number(engine.nightFactor || 0);
  const winter = xmasOn({ params });

  // --- who stands where ------------------------------------------------------------------------------------------
  for (const id of HUB_MOVED_IDS) {
    const s = spots.get(id);
    if (!s) continue;
    if (id === ADVISOR_NPC.id) { setNpcPlace(id, { x: s.x, z: s.z, heading: s.heading, tag: HUB_TAG, words: ADVISOR_WORDS }); continue; } // her own module moves her
    npcs.placeOnHub(id, s, HUB_TAG);
  }
  for (const [id, lines] of Object.entries(HUB_LINES)) npcs.setTalkableLines(id, lines);
  const newIds = [];
  for (const p of HUB_NEW_PEOPLE) {
    const s = spots.get(p.id);
    if (!s) continue;
    if (npcs.addHubPerson({ id: p.id, name: p.name, role: p.role, level: p.level, look: p.look, lines: p.lines, x: s.x, z: s.z, heading: s.heading, tag: HUB_TAG })) newIds.push(p.id);
  }

  // --- scenery, the far people as cards, role markers -----------------------------------------------------------
  const hub = buildHub(frame, heightAt, { quality: tier(), winter, profErrands });
  engine.scene.add(hub.root);
  for (const c of hub.colliders) engine.collision?.add?.(c);

  const cards = createCards({ renderer: engine.renderer, scene: engine.scene, quality: tier() });
  const boxPerson = () => {
    if (!npcDialogOpen()) return null;
    const pl = engine.player; if (!pl) return null;
    let best = null, bd = TALK_REACH;
    for (const s of npcs.standers()) { const d = Math.hypot(s.x - pl.x, s.z - pl.z); if (d < bd) { bd = d; best = s.id; } }
    return best;
  };
  const standers = createStanders({ npcs, cards, quality: tier(), forcedBody: boxPerson });
  Promise.resolve().then(() => cards.bake(npcs.standers())).catch((e) => console.error('quadhub cards', e));
  const markers = createMarkers({ scene: engine.scene }, HUB_NEW_PEOPLE.filter((p) => newIds.includes(p.id)).map((p) => {
    const s = spots.get(p.id);
    return { id: p.id, kind: p.marker, x: s.x, y: heightAt(s.x, s.z) + MARKER_ABOVE_GROUND, z: s.z };
  }));

  // --- talking ---------------------------------------------------------------------------------------------------
  const charm = createCharm({ scene: engine.scene });
  const env = {
    api, ui, engine,
    now: () => Date.now(),
    // the account when signed in, else the saved display name, else one shared word: a reading is the same all day
    playerKey: () => { const a = engine.net?.auth?.account; return String(a?.id ?? a?.pid ?? engine.net?.name ?? 'guest'); },
    declaredDept: () => api.academics?.getState?.()?.department || null,
    guideDept: (deptId) => { try { return !!api.academics?.guideTo?.(deptId); } catch (e) { console.error('quadhub guide', e); return false; } },
    guidePlace: (place) => { try { return !!guideToPlace(api, ui, engine.world, { id: `hub:${place}`, place, title: 'Walk there' }); } catch (e) { console.error('quadhub guide', e); return false; } },
    charm,
  };
  const talk = installHubTalk({ ui, api, env });
  // the givers stand on the square from here on, so the story says so (its words stay after dispose, as the
  // characters' places do)
  setStoryVariant({ spots: HUB_GIVER_SPOTS, places: HUB_GIVER_PLACES, lines: HUB_STORY_LINES });
  // The Market stall and 3D board stand in the Tree Ring: extend ECON's trading zone and map entry to HUB_MARKET
  // (while keeping ECON's MARKET_PLACE valid for old tabs and rollbacks) and wire openMarket.
  const board = wireHostedBoard(api, hubMarketPlace(ring));
  // The Broom Master stands at the Brooms stall in the Tree Ring: hide the fallback NPC/workbench and wire openBroomMaster.
  const broom = wireHostedBroom(api, spots.get('hub-brooms'));
  // The Christmas Outfits stall stands in the Tree Ring: point Wardrobe's stall spot there and wire openSeasonShop.
  const outfits = wireHostedOutfits(api, spots.get('hub-outfits'));

  // --- every frame -----------------------------------------------------------------------------------------------
  let time = 0, disposed = false;
  const onQuality = () => { const q = tier(); hub.applyQuality(q); standers.setQuality?.(q); cards.setQuality?.(q); };
  engine.events?.addEventListener?.('quality', onQuality);
  const baseStep = engine.step.bind(engine);
  const step = (dt) => {
    baseStep(dt);
    if (disposed) return;
    const d = Math.min(0.05, Math.max(0, Number(dt) || 0));
    time += d;
    try {
      const n = night();
      hub.update(time, n);
      standers.update(d, engine.camera, n);
      markers.update(time, engine.camera);
      charm.update(d, engine.player);
    } catch (e) { console.error('quadhub', e); }
  };
  engine.step = step;
  hub.update(0, night());

  const advisorStands = () => !!api.academics?.advisor; // her body is drawn by her own module and is never a card
  const handle = {
    frame,
    /** whether the professor errands moved the five professors off the square when this installed */
    profErrands,
    /** Counts read by the frame gate and the stills: bodies + cards === people once the cards are baked. */
    get stats() {
      const s = standers.stats, adv = advisorStands() ? 1 : 0;
      return { ...hub.stats, people: s.people + adv, bodies: s.bodies + adv, cards: s.cards, baked: !!s.baked, advisor: adv === 1, markers: markers.count, charm: !!charm.active, winter };
    },
    /** world { x, y, z } of a point of the Quad's own frame (lx east, lz south, in metres) */
    spot(lx, lz) { const [x, z] = frame.toWorld(lx, lz); return { x, y: heightAt(x, z), z }; },
    /** everyone of the square: [{ id, x, y, z, heading, busy }] */
    people: () => npcs.standers().map((p) => ({ id: p.id, x: p.x, y: p.y, z: p.z, heading: p.heading, busy: p.busy })),
    /** stand the player at a point of the Quad's frame, facing faceDeg (0 = south), camera behind (stills and checks) */
    stand(lx, lz, faceDeg = 0) {
      const [x, z] = frame.toWorld(lx, lz), heading = frame.headingOf(faceDeg);
      engine.player.place(x, z, heading);
      if (engine.follow) { engine.follow.yaw = heading; engine.follow.inited = false; }
      return { x: engine.player.x, z: engine.player.z };
    },
    /** stand the player in front of a person of the square, looking at them (stills and checks) */
    face(id, dist = 2.4) {
      const p = npcs.standers().find((s) => s.id === id), pl = engine.player;
      if (!p || !pl) return false;
      const t = frame.toWorld(HUB_TREE.lx, HUB_TREE.lz);
      // stall keepers stand behind a counter: come from the side they face, which is the tree's side
      let fx = Math.cos(p.heading), fz = -Math.sin(p.heading);
      if (!Number.isFinite(fx) || !Number.isFinite(fz)) { const dx = t[0] - p.x, dz = t[1] - p.z, d = Math.hypot(dx, dz) || 1; fx = dx / d; fz = dz / d; }
      const x = p.x + fx * dist, z = p.z + fz * dist, heading = Math.atan2(-(p.z - z), p.x - x);
      pl.place(x, z, heading);
      if (engine.follow) { engine.follow.yaw = heading; engine.follow.inited = false; }
      return true;
    },
    /** For the checks only. */
    debug: {
      /**
       * Put another handler under an action name, or none (fn null: the choice then answers as if nothing were
       * registered). -> a function that puts back what was there.
       */
      setAction(name, fn = null) {
        const before = npcActionHandler(name);
        const off = registerNpcAction(name, typeof fn === 'function' ? fn : () => false);
        return () => {
          off();
          if (!before || hasNpcAction(name)) return;
          const again = registerNpcAction(name, before);
          if (before === board.door) board.rebind(again); // so that dispose still takes the square's own door away
          if (before === broom.door) broom.rebind(again);
          if (before === outfits.door) outfits.rebind(again);
        };
      },
    },
    /** Takes the scenery, the cards and the talk wrapper away. The characters stay where the square put them (the
     *  talkables have no way back); this runs at page teardown and in checks. */
    dispose() {
      if (disposed) return; disposed = true;
      engine.events?.removeEventListener?.('quality', onQuality);
      if (engine.step === step) engine.step = baseStep;
      board.dispose();
      broom.dispose();
      outfits.dispose();
      talk.dispose(); closeNpcDialog();
      setNpcPlace(ADVISOR_NPC.id, null);
      charm.dispose(); markers.dispose(); standers.dispose(); cards.dispose();
      engine.scene.remove(hub.root); hub.dispose();
      if (window.__quadhub === handle) delete window.__quadhub;
    },
  };
  window.__quadhub = handle;
  return handle;
}
