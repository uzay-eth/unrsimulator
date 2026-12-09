// T2 people and mounts: registration with the `real` skin (docs/real/CONTRACT.md).
// The player, other players, ambient players and talkable characters come through createAvatar; the campus crowd
// through a render-time adapter over the classic crowd layers (crowd.js). ctx.real.people is the API other modules
// use (docs/mmo/P/PEOPLE-API.md).
import * as THREE from 'three';
import { createRealAvatar } from './avatar.js';
import { installRealCrowd } from './crowd.js';
import { loadIndex } from './assets.js';

function personOf(obj) {
  const rp = obj?.userData?.realPeople;
  return rp ? rp.person() : null;
}

/** PEOPLE-API v1: see docs/mmo/P/PEOPLE-API.md. Nothing here throws. */
export function createPeopleApi(crowd) {
  return {
    version: 1,
    isRealBody(obj) { return !!personOf(obj); },
    whenRealBody(obj) {
      const rp = obj?.userData?.realPeople;
      return rp ? rp.ready.then((ok) => ok && !!rp.person()) : Promise.resolve(false);
    },
    handSocket(obj, side = 'right') { return personOf(obj)?.sockets?.[side] || null; },
    handWorldPosition(obj, side = 'right', out) {
      const s = personOf(obj)?.sockets?.[side];
      return s ? s.getWorldPosition(out || new THREE.Vector3()) : null;
    },
    playOneShot(obj, name, opts = {}) {
      try { return personOf(obj)?.playOneShot(name, opts) || 0; } catch { return 0; }
    },
    crowdNear(x, z, radius = 3) {
      try { return crowd?.nearPerson(x, z, radius) || null; } catch { return null; }
    },
  };
}

export function register(ctx) {
  if (ctx?.params?.has?.('realpeople') && ctx.params.get('realpeople') === '0') return null;
  // the index (6 KB) is fetched at once; the local player's own body and clips follow at once from createAvatar
  loadIndex().catch((e) => console.warn('[real/people] index failed:', e?.message || e));
  // crowd: a scene.onBeforeRender adapter over the classic crowd layers (T0 decision 02:25Z; src/npc stays frozen)
  const crowd = installRealCrowd(ctx);
  if (ctx.real) ctx.real.people = createPeopleApi(crowd);
  return { createAvatar: (c, look, classicFactory, opts) => createRealAvatar(c, look, classicFactory, opts) }; // opts: { backpack: false } for people who stand in a crowd
}
