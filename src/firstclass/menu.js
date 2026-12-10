// FIRST_CLASS: the Menu's "Classes" tile (docs/designs/first-class.md, "What the player sees" 1). Pure: no DOM.
// src/mmo/index.js wraps escMenuItems (src/mmo/menu-esc.js, whose order its tests pin) with this; the tile opens the
// course list ("UNR Departments & Courses", api.academics.openCourses). Shown for visitors too. No key.

export const CLASSES_TILE = Object.freeze({ id: 'classes', label: 'Classes', group: 'windows', icon: 'classes', enabled: true });

/** `items` with the Classes tile right after the Quests tile when `on`; `items` itself (same list) when not. */
export function withClassesTile(items, on) {
  if (!on || !Array.isArray(items)) return items;
  if (items.some((it) => it && it.id === CLASSES_TILE.id)) return items;
  const at = items.findIndex((it) => it && it.id === 'quests' && it.group === 'windows');
  const out = items.slice();
  // no Quests tile (never in today's menu): last of the window tiles, so it still sits with them
  let i = at;
  if (i < 0) for (let k = 0; k < out.length; k++) if (out[k]?.group === 'windows') i = k;
  out.splice(i + 1, 0, { ...CLASSES_TILE });
  return out;
}
