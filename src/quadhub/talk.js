// Wraps ui.showDialogue(npc) so the Quad market characters and the ten campus givers open the conversation box,
// while the academic advisor and any unknown record pass through unchanged.
// The box view module is loaded lazily by the default opener so this file runs under plain `node --test` without CSS.
import { isHubLocalId } from '../../shared/quad-hub-id.js';
import { isAdvisorNpcId } from '../../shared/advisor.js';
import { HUB_LINES } from './lines.js';
import { conversationFor, giverConversation } from './content.js';

const GIVER_NAME_TO_ID = Object.freeze({
  Clara: 'morrill-tour-guide',
  Devon: 'mackay-geology-student',
  Hector: 'lake-groundskeeper',
  Maya: 'psac-peer-tutor',
  Nadia: 'kc-librarian',
  Sam: 'jcsu-barista',
  Jordan: 'wiegand-fitness-instructor',
  Tessa: 'lawlor-ticket-taker',
  Kenji: 'planetarium-volunteer',
  Marcus: 'stadium-coach',
});

let boxMod = null;
let boxLoad = null;
let openSeq = 0;

function defaultOpenBox(conversation) {
  const seq = ++openSeq;
  if (boxMod) return boxMod.openNpcDialog(conversation);
  if (!boxLoad) {
    boxLoad = import('../npcdialog/index.js').then(
      (m) => { boxMod = m; return m; },
      (err) => { boxLoad = null; console.error('[quadhub] dialog load failed', err); return null; },
    );
  }
  return boxLoad.then((m) => (m && seq === openSeq ? m.openNpcDialog(conversation) : false));
}

function isAdvisor(npc, api) {
  if (!npc || typeof npc !== 'object') return false;
  if (api?.academics?.advisor?.isAdvisorNpc?.(npc)) return true;
  if (isAdvisorNpcId(npc.id) || isAdvisorNpcId(npc.name)) return true;
  return false;
}

function isGiverNpc(npc) {
  if (!npc || typeof npc !== 'object') return false;
  if (typeof npc.id === 'string' && Object.hasOwn(HUB_LINES, npc.id)) return true;
  if (typeof npc.name === 'string' && Object.hasOwn(GIVER_NAME_TO_ID, npc.name) && (!npc.id || npc.id === npc.name)) {
    return true;
  }
  return false;
}

/**
 * A click or a tap passes a giver's name-tag entry: a name and a role, no lines and no look (src/mmo/index.js
 * openStoryTalk). The box needs both, so they are read from the character standing there, and the lines from
 * lines.js when nobody is found. A record that has its lines comes back as it is.
 */
function fullGiver(npc, env) {
  if (Array.isArray(npc.lines) && npc.lines.some((l) => typeof l === 'string' && l.trim())) return npc;
  const id = typeof npc.id === 'string' && Object.hasOwn(HUB_LINES, npc.id) ? npc.id : GIVER_NAME_TO_ID[npc.name];
  let rec = null, at = null;
  try {
    const npcs = env?.engine?.npcs;
    at = npcs?.talkablePlace?.(npc.name) || null;
    rec = at && Number.isFinite(at.x) && Number.isFinite(at.z) ? npcs.talkableNear?.(at.x, at.z, 1.5) : null;
  } catch { rec = null; }
  if (!rec || rec.name !== npc.name) { rec = null; at = null; }
  const out = { ...npc, lines: rec?.lines?.length ? rec.lines : (HUB_LINES[id] || []) };
  if (!out.role && rec?.role) out.role = rec.role;
  if (!out.look && rec?.look) out.look = rec.look;
  if (!Number.isFinite(out.x) && at) { out.x = at.x; out.z = at.z; }
  return out;
}

/**
 * Wrap ui.showDialogue for the Quad market.
 * -> { dispose() }: restores the previous showDialogue only if nobody wrapped after us, else turns into a pass-through.
 */
export function installHubTalk({ ui, api = null, env = {}, openBox = defaultOpenBox } = {}) {
  if (!ui || typeof ui.showDialogue !== 'function') {
    return { dispose() {} };
  }
  const prev = ui.showDialogue;
  let disposed = false;

  function wrapped(npc) {
    if (disposed || !npc || typeof npc !== 'object') return prev.call(this, npc);
    if (isAdvisor(npc, api)) return prev.call(this, npc);

    if (isHubLocalId(npc.id)) {
      // Professor errands (src/errands): while they are on, a hub-prof-* conversation is built by the errands module
      // (api.profErrands, registered when it installs after this); without them the faculty page below is the answer,
      // exactly as before. No import of src/errands here, so a VITE_PROF_ERRANDS=0 build is unchanged.
      const pe = api?.profErrands;
      const errandsConv = pe && typeof pe.handles === 'function' && pe.handles(npc.id) && typeof pe.conversationFor === 'function'
        ? pe.conversationFor(npc.id, env)
        : null;
      const conv = errandsConv || conversationFor(npc.id, env);
      if (!conv) return prev.call(this, npc);
      if (Number.isFinite(npc.x) && Number.isFinite(npc.z) && !conv.at) conv.at = { x: npc.x, z: npc.z };
      return openBox(conv);
    }

    if (isGiverNpc(npc)) {
      const mmo = api?.mmo;
      if (typeof mmo?.talkOptions !== 'function') return prev.call(this, npc);
      let opts;
      try { opts = mmo.talkOptions(npc); } catch (err) { console.error('[quadhub] talk options', err); return prev.call(this, npc); }
      if (opts === null) return undefined;
      const conv = giverConversation(fullGiver(npc, env), opts, env);
      if (!conv) return prev.call(this, npc);
      return openBox(conv);
    }

    return prev.call(this, npc);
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
