// createAvatar for the `real` look: the player, every other player, the ambient players and the talkable
// characters become photographed Rocketbox people. Same API as src/avatar/index.js createAvatar.
//
// What the character editor maps to (docs/real/T2/MAPPING.md has the table):
//   hairStyle (+ hat) -> which of the 16 people (their own haircut), closest natural skin tone inside that group
//   skin, hair, top, bottom, shoes colours -> recoloured through the person's masks (fabric folds kept)
//   style 'adventurer' -> the same everyday person with the look's colours (no fantasy costume in `real`)
// Nobody is drawn as the old block figure: until a body is there a person is not drawn, then fades in.
import * as THREE from 'three';
import { loadIndex, loadPerson, loadedPeople } from './assets.js';
import { Person, BONES } from './person.js';
import { RealBike } from './bike.js';
import { RealHorse } from './horse.js';
import { addHairFins } from './hairfins.js';
import { setHat } from './hats.js';
import { BODY_CATALOG } from '../../../shared/bodies.js';

export { BODY_CATALOG };

// Hair groups by the person's own haircut (looked at in the sandbox stills); the first id is the group's default.
// Previously f13 (heeled boots) and m17 (built-in cap) were omitted from hair-group picks; both are included now so
// all 16 shipped Rocketbox bodies are wearable and reachable (issue #195).
export const HAIR_GROUPS = {
  short: ['m10', 'm12', 'm20', 'm17', 'f03', 'f13'],
  long: ['f08', 'f07'],
  bun: ['f17', 'f04'],
  curly: ['m04'],
  ponytail: ['f12', 'f01', 'm09'],
  none: ['m16', 'm18'],
};
// cap and beanie are drawn meshes on any body (hats.js)
export const HAT_PEOPLE = {};

const _col = new THREE.Color();
function lumHex(hex) { _col.setHex(hex); return 0.2126 * _col.r + 0.7152 * _col.g + 0.0722 * _col.b; }
function lumArr(a) { _col.setRGB(a[0], a[1], a[2], THREE.SRGBColorSpace); return 0.2126 * _col.r + 0.7152 * _col.g + 0.0722 * _col.b; }

/**
 * Which person wears a look. An explicit shipped `look.body` always wins (all 16 bodies, women and men). Without an
 * explicit body, skin tone, hair colour, clothes colours and hat keep the current body; only the hair style moves to
 * someone of the same gender who has that haircut. Inherited object keys ('toString', 'constructor') fall back safely.
 */
export function personForLook(look, people, currentId = null) {
  const byId = new Map(people.map((p) => [p.id, p]));
  // an explicitly chosen or network-relayed shipped body wins for both local and remote viewers
  if (look && typeof look.body === 'string' && byId.has(look.body)) return look.body;
  const rawGroup = look && typeof look.hairStyle === 'string' && Object.hasOwn(HAIR_GROUPS, look.hairStyle)
    ? HAIR_GROUPS[look.hairStyle]
    : HAIR_GROUPS.short;
  const group = rawGroup.filter((id) => byId.has(id));
  const cur = currentId && byId.get(currentId);
  if (cur) {
    if (group.includes(currentId)) return currentId;
    const same = group.find((id) => byId.get(id).g === cur.g);
    return same || currentId;
  }
  return group[0] || people[0].id;
}
void lumHex; void lumArr;

function lookColours(look) {
  if (!look) return null;
  return {
    skin: look.skin,
    hair: look.hair,
    top: look.top,
    bottom: look.bottom,
    shoes: look.shoes,
    outfit: look.outfit === 'unr' ? 'unr' : null,
  };
}

// WARDROBE: how worn accessories (look.acc, shared/protocol.js validAcc) are drawn. src/wardrobe registers it when its
// chunk is in (a VITE_WARDROBE=1 build only: nothing of it is imported here); avatars made before that are dressed then.
// dresser: { dress(person, accIds), undress(person), lod(person, level) }.
let dresser = null;
const dressable = new Set();
export function setAccessoryDresser(d) {
  dresser = d || null;
  for (const dress of [...dressable]) dress();
}
const WEAR_COLOURS = ['top', 'bottom', 'shoes'];

export function createRealAvatar(ctx, initialLook, classicFactory, opts) {
  const object = new THREE.Group();
  object.name = 'RealAvatar';
  let look = initialLook;
  let backpackOn = opts?.backpack !== false;
  const packColor = () => (backpackOn ? 0x3b4452 : null);
  const useShadow = () => backpackOn || ctx.quality !== 'low';
  // Nobody is drawn as the old block figure in the real look (classicFactory is not used). The local player (the
  // engine's first avatar, created before Play) fetches its own body at once instead of waiting for T0's loader,
  // so Customize and the first frame of play already show it; anyone else shows a loaded stand-in person or nothing
  // until their body arrives, and every body fades in.
  void classicFactory;
  const isLocal = !ctx.__realPlayerAvatar; ctx.__realPlayerAvatar = true;
  // the engine creates the player with the default look and applies the saved one only at Play: start from the
  // saved look (src/ui/lookstore.js keeps it under this key) so the first body fetched is the right one
  if (isLocal) look = { ...look, ...savedLook() };
  let readyResolve; const ready = new Promise((r) => { readyResolve = r; });
  // `ready` settles with the first body shown, which may be a stand-in (see mount). `own` settles when the look's own
  // model stands (true) or the avatar is disposed first (false); standIn() tells which of the two is shown now.
  let ownResolve; const own = new Promise((r) => { ownResolve = r; });
  let standIn = false;
  object.userData.realPeople = { person: () => person, ready, own, standIn: () => standIn, isLocal };
  let retries = 0;
  let person = null;
  let personId = null;
  let wantId = null; // the body this avatar is (or will be) shown on
  let people = null; // the people index once loaded (synchronous resolution for the local player's look)
  function resolveLocal(lk) {
    if (lk && typeof lk.body === 'string' && people.some((p) => p.id === lk.body)) {
      wantId = lk.body;
      storeBody(wantId);
      return wantId;
    }
    const id = personForLook({ ...lk, body: undefined }, people, wantId || storedBody(people));
    wantId = id; storeBody(id);
    return id;
  }
  // Every look the network sends for the local player carries the body this avatar shows (`wantId`), so every viewer
  // (late joiners included) shows the same one. src/net's setLook is wrapped once the network exists (hello, the start
  // of play and every look change go through it); the wrapper only reads the body, it never resolves one, so an
  // outgoing look that differs from what the avatar shows (?play sends the default look) cannot change the body. A
  // look sent before the body was known is sent again with it.
  let netLast = null, netSentBody = null, netWrapped = null;
  function wrapNet() {
    const net = ctx.net;
    if (disposed || !net || typeof net.setLook !== 'function') return false;
    if (netWrapped === net) return true;
    if (net.__realBodyOrig) return false; // another (local) avatar owns it
    const orig = net.setLook;
    net.__realBodyOrig = orig;
    net.setLook = (l) => {
      netLast = l;
      const out = l && typeof l === 'object' && wantId ? { ...l, body: wantId } : l;
      netSentBody = out?.body ?? null;
      return orig.call(net, out);
    };
    netWrapped = net;
    return true;
  }
  function unwrapNet() {
    const net = netWrapped;
    if (net && net.__realBodyOrig) { net.setLook = net.__realBodyOrig; delete net.__realBodyOrig; }
    netWrapped = null;
  }
  // the network may not exist yet when the body resolves (the engine builds it after the avatar): retried each frame
  function publishBody() {
    if (!isLocal || !wantId || !wrapNet()) return;
    // the last look the network was given; before the wrapper existed it is not known here, and the avatar's own look
    // (what the player sees, the saved look included) is sent instead
    if (wantId !== netSentBody) netWrapped.setLook(netLast || look);
  }
  let disposed = false;
  let loadToken = 0;
  let bike = null, horse = null;
  let lastState = { speed: 0, grounded: true, mode: 'walk' };
  let strides = null;
  let wasSitting = false;

  // Before the body arrives there is nothing to seat (src/fly/rider.js then poses nothing).
  object.userData.poseBroom = metrics => person?.poseBroom(object, metrics);

  // Hats (cap / beanie) are removed from the game: never attach one even from legacy saves or older clients.
  function hatFor() { if (person) setHat(person, 'none'); }
  // WARDROBE: what this avatar wears. Other players: their look's `acc`, set by the server. The local player is not
  // sent its own look back, so src/wardrobe gives it its worn pieces from its own Bag state (setWear below):
  // { top, bottom, shoes (colours of worn pieces, or absent), acc }.
  let wear = null;
  let lodNow = -1;
  const accIds = () => (wear ? wear.acc : look?.acc) || [];
  const colours = (lk) => {
    const c = lookColours(lk);
    if (c && wear) for (const k of WEAR_COLOURS) if (Number.isInteger(wear[k])) c[k] = wear[k];
    return c;
  };
  function dress() {
    if (disposed || !person || !dresser) return;
    try { dresser.dress(person, accIds()); lodNow = -1; } catch (e) { console.warn('[wardrobe] dress', e?.message || e); }
  }
  function undress() {
    if (!person || !dresser) return;
    try { dresser.undress(person); } catch (e) { console.warn('[wardrobe] undress', e?.message || e); }
  }
  dressable.add(dress);
  function place(next, id) {
    const first = !person;
    if (person) { setHat(person, 'none'); undress(); person.dispose(); }
    person = next; personId = id;
    person.footLockAlways = true; // an avatar's feet are held on the ground on every tier (phones draw it with the far mesh)
    object.add(person.object);
    person.update(0, { speed: 0, grounded: true });
    hatFor();
    if (first) person.fadeIn(0.35); // the first body fades in; a look change swaps at once
    dress(); // WARDROBE: after the fade starts, so worn pieces wait with the rest of what the fade holds back
    person.update(0, lastState);
    readyResolve?.(true);
  }

  async function mount(lk) {
    const token = ++loadToken;
    try {
      const ix = await loadIndex(ctx);
      if (disposed || token !== loadToken) return;
      // the body a look is shown on: kept across picks (only a hair style of the same gender changes it), and for the
      // local player kept across sessions too
      people = ix.index.people;
      // the local player resolves its own body (honouring explicit `body` picks, or resolving by `hairStyle` when only
      // hair style changed in the legacy customiser); everyone else shows the body their look carries
      const id = isLocal ? resolveLocal(lk) : personForLook(lk, people, wantId);
      wantId = id;
      publishBody(); // a look the network already sent without the body (Play before the index) is corrected
      if (person) { person.setLook(colours(lk)); if (id === personId) { hatFor(lk); dress(); } } // colours, hat and worn accessories at once
      if (id === personId && person) return;
      // while this look's own model streams in, a person who has already arrived (same gender if possible) stands
      // in, dressed in the look's colours: other players are never empty and never the old figure
      if (!person && !loadedPeople.has(id) && loadedPeople.size) {
        const g = id[0];
        const pick = [...loadedPeople.values()].find((a) => a.meta.g === g) || loadedPeople.values().next().value;
        standIn = true;
        place(new Person(pick, { quality: ctx.quality, look: colours(lk), strides: stridesFor(ix, pick), seed: 3, backpack: packColor(), shadow: useShadow() }), pick.id);
      }
      const asset = await loadPerson(ctx, id, undefined, isLocal); // the player's own body: fetched at once
      if (disposed || token !== loadToken) return;
      strides = {};
      for (const [k, v] of Object.entries(ix.index.anims[asset.meta.g])) if (v.stride) strides[k] = v.stride;
      const next = new Person(asset, { quality: ctx.quality, look: colours(lk), strides, seed: (lk?.top ?? 0) % 97, backpack: packColor(), shadow: useShadow() }); // the classic student always carries this slate pack unless disabled
      if (ctx.quality !== 'low') addHairFins(next); // +1 draw on high/medium; phones keep their count
      standIn = false;
      place(next, id);
      ownResolve?.(true);
      retries = 0;
    } catch (e) {
      if (disposed || token !== loadToken) return;
      console.warn('[real/people] avatar load failed, retrying:', e?.message || e);
      // keep trying (capped backoff) until it loads or the avatar is disposed
      retries++;
      if (!disposed) setTimeout(() => { if (!disposed && token === loadToken) mount(look); }, Math.min(2000 * retries, 15000));
    }
  }
  mount(look);

  function ensureBike() {
    if (!bike) { bike = new RealBike(ctx, look); object.add(bike.object); }
    return bike;
  }
  function ensureHorse() {
    if (!horse) { horse = new RealHorse(ctx, look); object.add(horse.object); }
    return horse;
  }

  return {
    object,
    get height() { return person ? person.asset.meta.height : 1.75; },
    /** Bone names of the real rig (for other lanes' tools). */
    bones: RIG_BONES,
    setBackpack(on) {
      if (disposed) return;
      backpackOn = on !== false;
      if (!backpackOn && person) {
        if (person.backpack) {
          if (person.fade?.held) person.fade.held = person.fade.held.filter((o) => o !== person.backpack);
          person.backpack.removeFromParent();
          person.backpack = null;
        }
        if (!useShadow() && person.shadow) {
          if (person.fade?.held) person.fade.held = person.fade.held.filter((o) => o !== person.shadow);
          person.shadow.removeFromParent();
          person.shadow = null;
        }
      }
    },
    setLook(next) {
      if (disposed) return;
      look = { ...look, ...next };
      // A look passed without `body` (e.g. legacy hairStyle-only edit or an old remote client) clears any stale `body`
      // so hairStyle resolution runs normally instead of staying pinned to the previous body.
      if (next && !('body' in next)) delete look.body;
      if (next && next.outfit !== 'unr') delete look.outfit;
      if (next && !('acc' in next)) delete look.acc; // WARDROBE: a look without the list wears no accessory (a reused avatar keeps none)
      look.hat = 'none';
      look.style = 'student';
      look.saddle = -1;
      // the local player's body follows its picks at once (synchronously, before src/net sends this look)
      if (isLocal && people) { resolveLocal(look); wrapNet(); }
      if (person && (!people || wantId === personId)) person.setLook(colours(look));
      retries = 0;
      if (bike) bike.setLook?.(look);
      if (horse) horse.setLook?.(look);
      mount(look);
    },
    /**
     * WARDROBE: the local player's own worn pieces (see `wear` above), or null for none. Drawn here only: nothing is
     * sent, and the look itself (what the creator edits and saves) is not changed.
     */
    setWear(w) {
      if (disposed) return;
      wear = w && typeof w === 'object' ? { top: w.top, bottom: w.bottom, shoes: w.shoes, acc: Array.isArray(w.acc) ? [...w.acc] : [] } : null;
      if (person && (!people || wantId === personId)) person.setLook(colours(look));
      dress();
    },
    update(dt, state = {}) {
      if (disposed) return;
      lastState = state;
      if (isLocal && wantId && netWrapped !== ctx.net) publishBody();
      if (!person) return; // nothing drawn until the body is there (it fades in)
      const mode = state.mode === 'bike' ? 'bike' : state.mode === 'horse' ? 'horse' : state.mode === 'broom' ? 'broom' : 'walk';
      if (bike) bike.object.visible = mode === 'bike';
      if (horse) horse.object.visible = mode === 'horse';
      if (mode === 'bike') {
        const b = ensureBike();
        b.update(dt, state);
        person.ride = b.rideFor(person);
      } else if (mode === 'horse') {
        const h = ensureHorse();
        h.update(dt, state);
        person.ride = h.rideFor(person);
      } else if (mode === 'broom') {
        // T7's src/fly/rider.js seats the rider right after this update through object.userData.poseBroom;
        // here the person only gets a neutral base for it (idle clip, no foot grounding or jump pose)
        person.ride = BROOM_BASE;
      } else {
        person.ride = null;
      }
      // sit: on a bench if one is right behind (probed once when the sit starts), otherwise on the grass
      const sitting = mode === 'walk' && state.emote === 'sit' && (state.speed || 0) <= 0.5;
      if (sitting && !wasSitting) person.benchH = probeSeat(ctx, object);
      if (!sitting && person.wSit <= 0.01) person.benchH = null; // keep the bench until the sit has eased out
      wasSitting = sitting;
      person.update(Math.min(dt, 0.1), state);
      // after the update (the fade may have just released it): walking only, never under a body still fading in
      if (person.shadow) person.shadow.visible = useShadow() && mode === 'walk' && !person.fade?.held?.length;
      // distance LOD for other players; the local player is always LOD0
      const cam = ctx.camera;
      if (cam) {
        object.getWorldPosition(_p);
        const d = _p.distanceTo(cam.position);
        const isLowTier = (ctx.quality === 'low');
        const lod = isLowTier || d > 22 ? 1 : 0;
        person.setLOD(lod);
        // WARDROBE: near-only pieces. The player's own are drawn on every tier (two small meshes beside the camera's
        // subject), so a low-quality phone shows what its owner bought; other players' follow the body's level.
        const accLod = isLocal ? 0 : lod;
        if (dresser && accLod !== lodNow) { lodNow = accLod; dresser.lod(person, accLod); }
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (isLocal) { unwrapNet(); ctx.__realPlayerAvatar = false; } // a replacement avatar is the local one again
      readyResolve?.(false);
      ownResolve?.(false);
      dressable.delete(dress); // WARDROBE
      if (person) { setHat(person, 'none'); undress(); } // the hat's own material; the accessories' meshes
      person?.dispose(); person = null;

      bike?.dispose(); horse?.dispose();
    },
  };
}
const _p = new THREE.Vector3();
const LOOK_FIELDS = ['skin', 'hair', 'hairStyle', 'top', 'bottom', 'shoes', 'body', 'outfit'];
const BODY_KEY = 'unr-real-body-v1'; // lane P's own key: the local player's body, kept across sessions
function storedBody(people) {
  try { const id = globalThis.localStorage?.getItem(BODY_KEY); return people.some((p) => p.id === id) ? id : null; } catch { return null; }
}
function storeBody(id) { try { globalThis.localStorage?.setItem(BODY_KEY, id); } catch { /* private mode */ } }
function savedLook() {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem('unr-sim-look-v1') || 'null');
    if (!v || typeof v !== 'object') return {};
    const out = {};
    for (const k of LOOK_FIELDS) if (k in v && (typeof v[k] === 'number' || typeof v[k] === 'string')) out[k] = v[k];
    return out;
  } catch { return {}; }
}
function stridesFor(ix, asset) {
  const out = {};
  for (const [k, v] of Object.entries(ix.index.anims[asset.meta.g])) if (v.stride) out[k] = v.stride;
  return out;
}
const _r = new THREE.Raycaster(), _o = new THREE.Vector3(), _d = new THREE.Vector3(0, -1, 0);
export const RIG_BONES = BONES;

// what the seat probe leaves out by name, and which single materials can be a seat (see probeSeat)
const NOT_SEATS = /^(real:crowd$|RealPerson:|RealBike$|september:balloons$)/;
const maySeat = (m) => Array.isArray(m) || (!!m && !m.transparent && m.depthWrite !== false && m.visible !== false);

/**
 * Height of a seat (bench) 0.3-0.65 m up, 0.25-0.45 m behind the avatar; null when there is none.
 *
 * Only visible, solid, still world geometry can be a seat (issue #186). In the real look the benches are opaque
 * meshes merged into the landmark groups (the Quad, Manzanita Lake, the stadium's seats) and the static instanced
 * street furniture (src/real/ground/furniture.js); low walls, steps, rims and boulders are the same kind of mesh.
 * Everything else is left out before any ray is cast, so nothing else can hide a bench or give a wrong height:
 *  - hidden things and everything under them (a stadium seat LOD level that is not shown, a hidden effect);
 *  - people: the sitter, every avatar (userData.realPeople: body, hair, hat, broom, bike, contact shadow), skinned
 *    meshes and anything hung on a bone (the crowd's hats and backpacks), and by the names their builders give
 *    them the real crowd (real:crowd), any person (RealPerson:<id>) and any bike (RealBike): a crowd cyclist's
 *    bike is opaque meshes added to the person, not to a bone;
 *  - anything that is not a Mesh: sprites (whose raycast needs a camera, issue #183), points (the fountain's drops,
 *    rain and snow), lines;
 *  - billboards drawn from an instanced buffer (the crowd's impostors), and instanced meshes whose instances move
 *    (instanceMatrix with DynamicDrawUsage: snowballs, hunt finds, trees, the classic crowd, snow piles), and the
 *    September balloons (september:balloons: opaque instanced meshes moved every frame with static usage);
 *  - a mesh whose one material is see-through, writes no depth or is switched off (no ray is spent on it);
 *  - per hit, a face whose material is see-through, writes no depth or is switched off (the level-up column and
 *    core, aim mark, markers, water surface, glass, contact-shadow and weathering overlays).
 */
export function probeSeat(ctx, object) {
  if (!ctx.scene) return null;
  object.updateWorldMatrix(true, false);
  const solids = [];
  (function collect(o) {
    if (!o.visible || o === object || o.isBone || o.isSkinnedMesh || o.userData?.realPeople || NOT_SEATS.test(o.name)) return;
    if (o.isMesh && !o.geometry?.isInstancedBufferGeometry
      && !(o.isInstancedMesh && o.instanceMatrix.usage === THREE.DynamicDrawUsage) && maySeat(o.material)) solids.push(o);
    for (const c of o.children) collect(c);
  })(ctx.scene);
  if (!solids.length) return null;
  const y0 = object.getWorldPosition(_p).y;
  let best = null;
  for (const back of [0.3, 0.4]) {
    object.localToWorld(_o.set(0, 1.2, back));
    _r.set(_o, _d); _r.far = 1.3;
    for (const h of _r.intersectObjects(solids, false)) {
      const mats = h.object.material;
      const m = Array.isArray(mats) ? mats[h.face?.materialIndex ?? 0] : mats;
      if (!m || m.transparent || m.depthWrite === false || m.visible === false) continue;
      const above = h.point.y - y0;
      if (above > 0.3 && above < 0.65) best = Math.max(best ?? 0, above);
      break;
    }
  }
  return best;
}

const BROOM_BASE = { apply() {} };
