// One Esc, one layer (issue #64). The HUD's key handler (hud.js) runs in the capture phase on the window, before any
// element sees the key. A whisper window (`.sw-thread`, src/ui/social/whispers.js) closes itself on Esc from a handler
// on its own element, later in the same keypress. So when the key comes from inside a whisper window:
//   - the HUD closes a panel or a dialogue (they are on top): the key stops there, the whisper window stays;
//   - nothing of the HUD's is on top: the key is the whisper window's. The selected person stays selected; a second
//     Esc deselects them.
// Typing in a field with no panel open is unchanged: the field loses the focus and the key goes on (a whisper window
// closes on it). Pure: hud.js asks, then acts.
export function escPlan({ panelOpen = false, typing = false, chatActive = false, dialogueOpen = false, targetOpen = false, inThread = false } = {}) {
  if (panelOpen) return { act: 'panels', blur: typing, stop: inThread };
  if (chatActive) return { act: 'chat', blur: typing, stop: true };
  if (typing) return { act: 'panels', blur: true, stop: false };
  if (dialogueOpen) return { act: 'dialogue', blur: false, stop: inThread };
  if (targetOpen && !inThread) return { act: 'target', blur: false, stop: false };
  return { act: null, blur: false, stop: false };
}
