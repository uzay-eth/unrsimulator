// Pure JS Academic Advisor controller (zero CSS import so node --test can drive it directly).
// Wrapped by ./index.js which adds the lazy ./advisor.css import for Vite builds.
import { isVisitor } from '../../../ui/social/student.js';
import { netOf } from '../declare-gate.js';
import { isAdvisorNpcId } from '../../../../shared/advisor.js';
import { mountAdvisorNpc } from './npc.js';
import { mountAdvisorTracker } from './tracker.js';
import { mountAdvisorDialogue } from './dialogue.js';

export function mountAdvisorController({ engine, api, ui, client, deptUI }) {
  const uiRoot = document.getElementById('ui') || document.body;
  const toast = (msg) => ui?.showToast?.(msg);

  const isActive = () => !client.serverOn || !!client.advisorActive;
  const shouldShowMarker = () => {
    const st = client.getState();
    const visitor = isVisitor(netOf(api, engine));
    return !!(client.advisorActive && st.serverAuthoritative && st.needsDeclaration && !visitor);
  };

  const npc = mountAdvisorNpc({ engine, isActive, shouldShowMarker });
  const dialogue = mountAdvisorDialogue({ engine, api, ui, client, deptUI, uiRoot, toast });
  const tracker = mountAdvisorTracker({
    engine,
    api,
    ui,
    client,
    uiRoot,
    getAdvisorPos: () => npc.pos,
    isDialogueOpen: () => dialogue.isOpen,
  });

  // Intercept ui.showDialogue ONLY for Miriam so clicking/tapping her or pressing E/Talk opens the advising dialogue
  // cleanly without touching STORY's files or showing a snowball-duel button.
  const origShowDialogue = typeof ui?.showDialogue === 'function' ? ui.showDialogue : null;
  if (origShowDialogue) {
    ui.showDialogue = function (targetNpc) {
      if (targetNpc && (isAdvisorNpcId(targetNpc.id) || isAdvisorNpcId(targetNpc.name))) {
        dialogue.open();
        return;
      }
      return origShowDialogue.call(this, targetNpc);
    };
  }

  let acc = 0;
  function update(dt) {
    npc.update(dt, engine?.camera, engine?.player);
    acc += Number.isFinite(dt) ? dt : 0.016;
    if (acc < 0.25) return;
    acc = 0;
    dialogue.update();
    tracker.update();
  }

  tracker.update();

  return {
    get pos() { return npc.pos; },
    get isDialogueOpen() { return dialogue.isOpen; },
    get justDeclared() { return dialogue.justDeclared; },
    get trackerVisible() { return tracker.visible; },
    get markerVisible() { return npc.markerVisible; },
    isAdvisorNpc(x) { return !!(x && (isAdvisorNpcId(x.id) || isAdvisorNpcId(x.name))); },
    guideToAdvisor(opts) { return tracker.guideToAdvisor(opts); },
    openDialogue() { return dialogue.open(); },
    closeDialogue() { dialogue.close(); },
    update,
    dispose() {
      if (origShowDialogue && ui) ui.showDialogue = origShowDialogue;
      tracker.dispose();
      dialogue.dispose();
      npc.dispose();
    },
    _: { npc, tracker, dialogue },
  };
}
