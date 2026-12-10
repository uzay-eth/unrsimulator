// Campus Guide (docs/designs/campus-guide.md): the lazy chunk. Loaded by ./switch.js only after the server's
// cg_cfg {on:true}; mountCampusGuide() puts everything in place and dispose() takes all of it away again (the switch
// went off: a reconnect to a server without CAMPUS_GUIDE).
//   - Sage, the greeter on the Quad (./greeter.js) with the cue bubble over the head (./bubble.js);
//   - Sage's conversation (./dialog.js) and the pointer each answer sets (./ctx.js);
//   - the "Campus Guide" chat line and reply card for a {t:'cg_reply'} frame (./reply.js, src/ui/chat.js addGuideLine);
//   - the desktop "[Enter] to chat" pill (src/ui/chat.js setGuideHint, src/ui/social.css .cg-on).
import { CG_GREETER, greeterSpot } from '../../shared/campus-guide.js';
import { npcDialog, npcDialogOpen, openNpcDialog } from '../npcdialog/index.js';
import { funnelMark } from '../funnel/index.js';
import { addGreeter, removeGreeter, SAGE_LINES } from './greeter.js';
import { createGuideBubble } from './bubble.js';
import { guideConversation, wrapShowDialogue } from './dialog.js';
import { answerCtx, setGuidePointer } from './ctx.js';
import { createPlaceResolver } from './places.js';
import { guideChatLine } from './reply.js';
import { createPillPulse, pageBusy, signedIn } from './hud.js';

export const TALKED_KEY = 'unr.cguide.v1';       // this browser has talked to Sage: the bubble is a small "?"
export const CHAT_SEEN_KEY = 'unr.cguide.chat.v1'; // this browser has opened the chat once: the Enter pill stops pulsing
const TALK_M = 3;                                 // the walk to Sage ends here (src/mmo/guide/npc-talk.js TALK_RANGE_M)
const MOUNTED = new Set(['broom', 'horse', 'bike']);

const readFlag = (k) => { try { return globalThis.localStorage?.getItem(k) === '1'; } catch { return false; } };
const writeFlag = (k) => { try { globalThis.localStorage?.setItem(k, '1'); } catch { /* private mode: this page only */ } };

export function mountCampusGuide({ engine, api, ui, latch = null }) {
  const offs = [];
  let disposed = false;
  const mobile = !!(api?.isMobile ?? engine?.isMobile);
  const net = api?.net || engine?.net || null;

  // ---- Sage
  const spot = engine?.world ? greeterSpot(engine.world) : null;
  const sage = spot ? addGreeter(engine?.npcs, spot, engine?.scene) : null;
  if (spot && !sage) console.warn('[campusguide] Sage could not be placed (the id or the name is taken)');
  const bubble = sage && engine?.scene ? createGuideBubble({ scene: engine.scene, mobile, small: readFlag(TALKED_KEY) }) : null;
  const sageAt = () => (sage ? { x: sage.homeX, z: sage.homeZ } : spot);

  // ---- answers and the pointer
  const resolve = createPlaceResolver({ engine, api, greeter: sageAt });
  const ctx = () => answerCtx({ api, resolve });
  const point = (p) => setGuidePointer(api, ui, p, { player: engine?.player || null });

  // ---- the conversation (E / Talk, and a click or tap on Sage's body or tag, all reach ui.showDialogue)
  const guideOnBox = () => npcDialogOpen() && npcDialog()?.who === CG_GREETER.id;
  const talk = wrapShowDialogue(ui, {
    openBox: openNpcDialog,
    isOpenOnGuide: guideOnBox,
    conversation: () => guideConversation({ ctx, point, at: sageAt() }),
    onOpen: () => { funnelMark('guide_talk'); writeFlag(TALKED_KEY); bubble?.setSmall(true); },
  });
  const openTalk = () => ui?.showDialogue?.({ id: CG_GREETER.id, name: CG_GREETER.name, role: CG_GREETER.role, lines: [...SAGE_LINES] });

  // ---- the bubble is a tap target. A click (desktop) reaches engine.worldClick and a phone tap engine.storyNpcTap,
  // both only after the engine's own click test (short, moved less than DRAG_PX, not begun over a window:
  // src/engine/mouse.js isWorldClick) and before any walk. src/mmo sets both when its HUD attaches (possibly after this
  // mount), so they are wrapped from the frame loop as soon as they exist; without src/mmo they are set here.
  // A press on the bubble always means "walk to Sage and talk", run here (never handed on as a screen point, which could
  // pick someone standing in front of Sage), and is consumed: no "walk there" past Sage. While anything is open over the
  // world (./hud.js GUIDE_BUSY) the bubble takes no press at all and the press goes on as if there were no bubble.
  // src/mmo/index.js is not edited.
  const view = () => ({ w: globalThis.innerWidth || 1440, h: globalThis.innerHeight || 900 });
  let walking = false;
  function approachHere() {
    const pl = engine?.player, at = sageAt();
    if (!pl || !at || MOUNTED.has(pl.mode)) return;
    if (Math.hypot(pl.x - at.x, pl.z - at.z) <= TALK_M) { openTalk(); return; }
    if (typeof engine.autopilot?.moveTo !== 'function') return;
    engine.autopilot.moveTo(at.x, at.z, pl);
    walking = true;
  }
  function tickApproach() {
    if (!walking) return;
    const pl = engine?.player, at = sageAt();
    if (!pl || !at || MOUNTED.has(pl.mode)) { walking = false; return; }
    if (Math.hypot(pl.x - at.x, pl.z - at.z) <= TALK_M) { walking = false; engine.autopilot?.cancel?.(); openTalk(); return; }
    if (!engine.autopilot?.active) walking = false; // the player took over
  }
  const onBubble = (x, y) => {
    if (disposed || !bubble || guideOnBox() || pageBusy()) return false;
    const { w, h } = view();
    return bubble.hit(x, y, engine.camera, w, h);
  };
  const wraps = new Map(); // engine key -> { orig, fn }
  function wrapPress(key) {
    const cur = engine?.[key];
    if (wraps.has(key) && wraps.get(key).fn === cur) return;
    if (cur != null && typeof cur !== 'function') return;
    const orig = typeof cur === 'function' ? cur : null;
    const fn = function campusGuidePress(x, y) {
      if (onBubble(x, y)) { approachHere(); return true; }
      return orig ? orig.call(this, x, y) : false;
    };
    wraps.set(key, { orig, fn });
    engine[key] = fn;
  }

  // ---- the chat: the Enter pill, and the Campus Guide line + card
  // the pill stops pulsing once this browser opened the chat: the input's focus, a click on the pill, or the panel open
  let chatRef = null, chatInput = null, chatPill = null;
  const pulse = createPillPulse({
    seen: () => readFlag(CHAT_SEEN_KEY),
    store: () => writeFlag(CHAT_SEEN_KEY),
    show: (on) => { try { chatRef?.setGuideHint?.(true, { pulse: on }); } catch { /* ignore */ } },
  });
  const onChatFocus = () => pulse.seen();
  function syncChat() {
    const c = ui?.hud?.chat || null;
    if (c === chatRef) return;
    releaseChat();
    chatRef = c;
    if (!c || typeof c.setGuideHint !== 'function') return;
    pulse.start();
    chatInput = c.el?.querySelector?.('.chat-input') || null;
    chatInput?.addEventListener('focus', onChatFocus);
    chatPill = c.el?.querySelector?.('.chat-moba-btn') || null;
    chatPill?.addEventListener('click', onChatFocus);
  }
  function releaseChat() {
    chatInput?.removeEventListener('focus', onChatFocus); chatInput = null;
    chatPill?.removeEventListener('click', onChatFocus); chatPill = null;
    try { chatRef?.setGuideHint?.(false); chatRef?.hideGuideCard?.(); } catch { /* ignore */ }
    chatRef = null;
  }
  if (net?.on) {
    offs.push(net.on('message', (m) => {
      if (disposed || !m || m.t !== 'cg_reply') return;
      if (!signedIn(net)) return; // a reply still on its way when the account signed out: not the guest's
      const line = guideChatLine(m, { on: !latch || latch.on, ctx });
      if (!line) return;
      syncChat();
      const chat = chatRef || ui?.hud?.chat;
      if (typeof chat?.addGuideLine !== 'function') return;
      // guide_chat is counted by the server when it sends the reply; nothing is marked here
      chat.addGuideLine({ ch: line.ch, name: line.name, lines: line.lines, action: { label: line.action.label, run: () => point(line.pointer) } });
    }));
  }

  // ---- the frame: the bubble, the walk, late HUD pieces
  const baseStep = engine?.step?.bind(engine);
  let hudAcc = 1;
  const step = (dt) => {
    baseStep?.(dt);
    if (disposed) return;
    try {
      hudAcc += dt || 0;
      if (hudAcc >= 0.5) { hudAcc = 0; syncChat(); wrapPress('worldClick'); wrapPress('storyNpcTap'); }
      tickApproach();
      if (chatRef) pulse.open(chatRef.isOpen);
      if (bubble && sage?.entry) {
        const te = sage.entry, { w, h } = view();
        const seen = sage.object ? sage.object.visible !== false : true;
        bubble.update(dt, { x: te.x, y: te.y, z: te.z, camera: engine.camera, viewW: w, viewH: h, hidden: !seen || guideOnBox() });
      }
    } catch (e) { console.error('[campusguide]', e); }
  };
  if (baseStep) engine.step = step;
  syncChat(); wrapPress('worldClick'); wrapPress('storyNpcTap');

  const handle = {
    sage, spot, bubble, resolve, ctx, point, // QA handles: api.campusGuide
    dispose() {
      if (disposed) return;
      disposed = true;
      if (walking) { walking = false; engine?.autopilot?.cancel?.(); }
      if (baseStep && engine.step === step) engine.step = baseStep;
      for (const [key, { orig, fn }] of wraps) if (engine[key] === fn) engine[key] = orig || undefined; // else it stays a pass-through
      wraps.clear();
      for (const off of offs) { try { off?.(); } catch { /* ignore */ } }
      offs.length = 0;
      talk.dispose();
      if (guideOnBox()) { try { npcDialog()?.close(); } catch { /* ignore */ } }
      releaseChat();
      bubble?.dispose();
      if (sage) removeGreeter(engine.npcs, sage);
      if (api?.campusGuide === handle) delete api.campusGuide;
    },
  };
  if (api) api.campusGuide = handle;
  return handle;
}
