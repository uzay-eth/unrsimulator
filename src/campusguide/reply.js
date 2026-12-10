// Campus Guide: a chat reply (docs/designs/campus-guide.md section 3). Pure: no three.js, no DOM.
// The server's frame carries only a topic id and the channel ({t:'cg_reply', topic, ch}); every word shown comes from
// the shared table, so no player text can ever be echoed.
import { CG_SENDER, cgAnswer, parseCgReply } from '../../shared/campus-guide.js';

/**
 * The chat line for a received frame, or null (not a reply, an unknown topic or channel, the switch off, or no place
 * the answer could point at: then nothing is shown).
 * -> { ch, name, lines: [l1, l2], pointer, action: { label } }
 */
export function guideChatLine(msg, { on, ctx }) {
  if (!on) return null;
  const r = parseCgReply(msg);
  if (!r) return null;
  let a = null;
  try { a = cgAnswer(r.topic, ctx()); } catch { a = null; }
  if (!a || !a.pointer) return null;
  return { ch: r.ch, name: CG_SENDER, lines: a.lines.slice(0, 2), pointer: a.pointer, action: { label: 'Show me: ' + a.pointer.label } };
}
