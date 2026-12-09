// Story NPCs (the campus talkers: Clara, Hector, and the other quest guides) are not people you whisper.
// Left click or a phone tap walks you to them and opens their lines. Right click is only the camera.
// Simulated students and real players keep the person menu.

export const TALK_RANGE_M = 3.2;

export function isStoryNpc(person) {
  return person?.kind === 'npc';
}

/** People-list key. A talk record's id is the landmark (morrill-tour-guide); the list is keyed by name. */
export function storyPersonKey(npc) {
  return npc && typeof npc.name === 'string' && npc.name ? 'npc:' + npc.name : null;
}

/** The dialogue card for a story NPC, plus Snowball duel when the caller already knows a duel is available. */
export function withStoryDuel(npc, person, start) {
  if (!npc || !person || !isStoryNpc(person) || typeof start !== 'function') return npc;
  return { ...npc, action: { label: 'Snowball duel', run: () => start(person) } };
}

/**
 * What a conversation box can offer for a campus character (api.mmo.talkOptions, src/mmo/index.js).
 *   blocked:  the player blocked this character -> null (the caller has shown the toast)
 *   talking:  the story's own window is open -> null (a second press opens nothing over it)
 *   act:      what the story has for this character now ('handin' | 'fetch' | 'remind'), or null
 *   openQuest() -> true when the story's window took the talk over
 *   person / duelOn / startDuel: the same Snowball duel offer the small dialogue card shows
 * -> null | { quest: null | { act, open }, duel: null | { label, run } }
 */
export function talkOptionsFor({ blocked = false, talking = false, act = null, openQuest = null, person = null, duelOn = false, startDuel = null } = {}) {
  if (blocked || talking) return null;
  const known = act === 'handin' || act === 'fetch' || act === 'remind';
  const quest = known && typeof openQuest === 'function' ? { act, open: () => openQuest() === true } : null;
  const duel = person && duelOn && isStoryNpc(person) && typeof startDuel === 'function'
    ? { label: 'Snowball duel', run: () => startDuel(person) }
    : null;
  return { quest, duel };
}

/** Right click: story NPCs do not get the whisper menu. */
export function rightClickPlan(person) {
  return isStoryNpc(person) ? 'camera' : 'menu';
}

/** Left click or tap: story NPCs are walked to. Everyone else keeps the menu. */
export function leftClickPlan(person) {
  return isStoryNpc(person) ? 'approach' : 'menu';
}

/** True when the player is on foot and close enough for the dialogue to open. */
export function talkReady(player, npc, range = TALK_RANGE_M) {
  if (!player || !npc) return false;
  if (player.mode === 'broom' || player.mode === 'horse' || player.mode === 'bike') return false;
  if (!Number.isFinite(player.x) || !Number.isFinite(player.z) || !Number.isFinite(npc.x) || !Number.isFinite(npc.z)) return false;
  return Math.hypot(player.x - npc.x, player.z - npc.z) <= range;
}
