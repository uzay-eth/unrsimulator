// Campus Guide: Sage's conversation (docs/designs/campus-guide.md section 2). No DOM and no three.js here: the box
// itself (src/npcdialog openNpcDialog) is passed in, so node --test builds and walks the pages.
//
// ui.showDialogue is wrapped the way src/quadhub/talk.js and src/quadfun/index.js wrap it: an npc with id 'hub-guide'
// opens Sage's box, every other id passes through. Every way of starting a talk ends there with that id:
//   - E on a keyboard / Talk on a phone: engine.talk() -> ui.showDialogue(publicRecord) (id 'hub-guide');
//   - a click or a tap on Sage's body or name tag: src/mmo openStoryTalk(tagEntry) -> ui.showDialogue({ id: tag id })
//     (src/npc/talkables.js gives a 'hub-' person's tag entry its id).
import { CG_CHOICES, CG_GREETER, CG_GREETER_TOPICS, CG_GREETING, cgAnswer } from '../../shared/campus-guide.js';

export const CG_NO_ANSWER = "I can't point you there right now. Ask me again in a moment.";
export const CG_BACK = 'Something else';
export const CG_THANKS = 'Thanks';
export const CG_BYE = 'Goodbye';
/** Sage's look: UNR navy top (the avatar adds a silver stripe on dark tops), a beanie with silver trim. */
export const SAGE_LOOK = Object.freeze({ skin: 0xc68e68, hair: 0x2a1d17, hairStyle: 'ponytail', top: 0x003366, bottom: 0x2b3446, shoes: 0xebe8e0, hat: 'beanie' });
export const SAGE_TINT = '#0d2747';

/**
 * Sage's conversation for the box.
 * ctx(): the cgAnswer ctx now; point(pointer): sets the pointer; at: where Sage stands ({ x, z }) or null.
 * -> { id, name, title, look, tint, at, page }
 */
export function guideConversation({ ctx, point, at = null }) {
  const first = () => ({
    text: CG_GREETING,
    choices: [
      ...CG_GREETER_TOPICS.map((topic) => ({ label: CG_CHOICES[topic], run: () => answerPage(topic) })),
      { label: CG_BYE },
    ],
  });
  const after = () => [{ label: CG_BACK, run: () => first() }, { label: CG_THANKS }];
  function answerPage(topic) {
    let a = null;
    try { a = cgAnswer(topic, ctx()); } catch (e) { console.error('[campusguide] answer', e); a = null; }
    if (!a) return { text: CG_NO_ANSWER, choices: after() };
    try { point(a.pointer); } catch (e) { console.error('[campusguide] pointer', e); }
    // the box shows text as one paragraph (no line breaks): the two lines are two sentences
    return { text: a.lines.filter(Boolean).join(' '), choices: after() };
  }
  const conv = { id: CG_GREETER.id, name: CG_GREETER.name, title: CG_GREETER.role, look: SAGE_LOOK, tint: SAGE_TINT, page: first() };
  if (at && Number.isFinite(at.x) && Number.isFinite(at.z)) conv.at = { x: at.x, z: at.z };
  return conv;
}

/**
 * Wrap ui.showDialogue. openBox(conv) opens the box; isOpenOnGuide() says the box shows Sage already (then a second
 * start, e.g. a talk key and a click at once, leaves the page as it is); onOpen() runs each time Sage's box opens.
 * -> { dispose() }: restores the previous showDialogue if nobody wrapped after us, else becomes a pass-through.
 */
export function wrapShowDialogue(ui, { openBox, isOpenOnGuide = () => false, conversation, onOpen = () => {} }) {
  if (!ui || typeof ui.showDialogue !== 'function') return { dispose() {} };
  const prev = ui.showDialogue;
  let disposed = false;
  function wrapped(npc) {
    if (disposed || !npc || npc.id !== CG_GREETER.id) return prev.call(this, npc);
    if (isOpenOnGuide()) return true;
    const ok = openBox(conversation());
    if (ok !== false) { try { onOpen(); } catch (e) { console.error('[campusguide] open', e); } }
    return ok;
  }
  ui.showDialogue = wrapped;
  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      if (ui.showDialogue === wrapped) ui.showDialogue = prev;
    },
  };
}
