// The campus hunt's finds in the Bag's one grid (inventory.js draws them after the slots). Read only, through the hunt's
// own client seams (src/ui/huntutil.js: api.hunt.bag(), its 'bag' event): the hunt's server and frames are the hunt's,
// a find never takes an ECON slot, and no ECON frame ever names one. No CSS import here, so node --test can load it.
import { bagOf, bagModel, createHuntWatch, kindReason } from '../ui/huntutil.js';
import { kindIcon } from '../ui/huntart.js';

/**
 * The things the player holds now: [{ id, name, n, tier, icon, reason, where }] in the hunt's own order (its kinds,
 * common then rare), so they always stand together. reason: what it is for, as the hunt's bag says it (a quest that
 * asks for it, through api.questGuide.collectInfo; the Everything look; its XP). [] while there is no hunt bag.
 */
export function huntFinds(api) {
  const bag = bagOf(api);
  if (!bag) return [];
  return bagModel(bag, api).kinds.filter((k) => k.n > 0).map((k) => {
    let quest = null;
    try { quest = api.questGuide?.collectInfo?.(k.id) || null; } catch { /* no quest guide */ }
    return { id: k.id, name: k.name, n: k.n, tier: k.tier, icon: kindIcon(k.id), reason: kindReason(k, { quest }), where: k.latest ? 'Latest: ' + k.latest : 'Found on campus' };
  });
}

/**
 * Keeps the Bag's finds live: the hunt's 'bag' event repaints them at once (a pickup, a bag the server sends, a quest
 * that takes some), and while the Bag is open a 4 Hz look catches the rest (a quest's count, the hunt starting or
 * ending, api.hunt replaced). tick(dt) runs each frame.
 */
export function watchFinds(api, inv) {
  const watch = createHuntWatch(api);
  watch.on('bag', () => inv.refreshFinds());
  watch.check();
  let t = 0;
  return {
    tick(dt) {
      watch.check();
      if (!inv.isOpen) { t = 0; return; }
      t += Number.isFinite(dt) ? dt : 0.016;
      if (t >= 0.25) { t = 0; inv.refreshFinds(); }
    },
  };
}
