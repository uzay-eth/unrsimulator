// Campus Guide: Sage on the Quad (docs/designs/campus-guide.md section 2). No three.js import: the body is made by
// the talkables manager (src/npc/talkables.js through the engine.npcs facade of src/npc/index.js), so this file runs
// under node --test with the real manager or a fake one.
import { CG_GREETER } from '../../shared/campus-guide.js';
import { SAGE_LOOK } from './dialog.js';

export const SAGE_LEVEL = 40;
/** What Sage says if a talk ever reaches the plain dialogue (the conversation box is the normal path). */
export const SAGE_LINES = Object.freeze(["Hi, I'm Sage, the Campus Guide. Ask me about your first class, flying, or things to do."]);
export const SAGE_OBJECT = `npc:talkable:${CG_GREETER.id}`; // the body's name in the scene (talkables.js _add)

/**
 * Put Sage at `spot` ({ x, z, heading } from shared/campus-guide.js greeterSpot).
 * -> { id, entry, object } (entry: the name tag entry the manager keeps in place every frame; object: the body), or
 *    null (no spot, no manager, or the id or the name is taken).
 *
 * addCampusPerson, not addHubPerson: a hub person is a Quad "stander" that src/quadhub/standers.js turns into a flat
 * card beyond 9-20 m (and hides until the cards are baked). A campus person is a full body at every distance (culled
 * only outside the view or beyond 175 m), with the same talk record, E prompt and click handling. The id still starts
 * with 'hub-', so a talk is client-only (no XP, no server talk claim: shared/quad-hub-id.js isHubLocalId), and the
 * tag entry carries the id (talkables.js), so a click reaches ui.showDialogue with id 'hub-guide'.
 */
export function addGreeter(npcs, spot, scene = null) {
  if (!npcs || typeof npcs.addCampusPerson !== 'function' || !spot) return null;
  const ok = npcs.addCampusPerson({
    id: CG_GREETER.id, name: CG_GREETER.name, role: CG_GREETER.role, level: SAGE_LEVEL, look: SAGE_LOOK, lines: [...SAGE_LINES],
    x: spot.x, z: spot.z, heading: spot.heading, landmark: 'The Quad',
  });
  if (!ok) return null;
  const list = typeof npcs.talkables === 'function' ? npcs.talkables() : null;
  const entry = Array.isArray(list) ? list.find((t) => t && t.id === CG_GREETER.id) || null : null;
  // its tag is ordered first (src/net/overlay.js tagOrderDist), so a phone's five tags never drop it
  if (entry) entry.tagPriority = true;
  const object = scene?.getObjectByName?.(SAGE_OBJECT) || null;
  // snowballs pass through Sage: no aim assist, no hit, no flinch (src/snow/system.js isSnowTalkable)
  if (object) object.userData.noSnow = true;
  return { id: CG_GREETER.id, entry, object, homeX: spot.x, homeZ: spot.z };
}

/** Take Sage off the campus again (the manager's removePerson: record, anchor, tag and body). */
export function removeGreeter(npcs, sage) {
  if (!npcs || !sage || typeof npcs.removePerson !== 'function') return false;
  return npcs.removePerson(sage.id);
}
