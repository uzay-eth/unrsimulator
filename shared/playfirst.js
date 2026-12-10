// PLAY_FIRST (docs/designs/play-first.md): a visitor (signed out, STUDENT_GATE=1) plays the real start of the game
// before any sign-up. Shared by the server (what a visitor may be paid for) and the page (what it offers a visitor).
//
// The server switch is PLAY_FIRST=1 (default off). The page follows what the server advertises: `playFirst: true` in
// GET /health (before the socket) and in the welcome / features frames. There is no build switch.

/**
 * The first chapter: every quest a visitor may finish and be paid for, in order. Each one is a YEAR deed ('q:<id>'),
 * once per holder, and a guest's deed merges into its account once by that key. Nothing else pays a visitor.
 */
export const PLAY_FIRST_QUEST_IDS = Object.freeze(['nevadafit']);

const QUEST_SET = new Set(PLAY_FIRST_QUEST_IDS);

/** true for a quest id a visitor may finish while PLAY_FIRST is on */
export function isPlayFirstQuest(id) {
  return typeof id === 'string' && QUEST_SET.has(id);
}
