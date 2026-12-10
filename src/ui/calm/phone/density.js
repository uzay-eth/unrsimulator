// Density parts (docs/designs/phone-hud.md, 1-3, 5, 6). ctx: { engine, api, ui, uiRoot, hud } (hud = ui.hud, its root is hud.el).
// 1 (snowballs only when there is snow) lives in src/snow/ui.js; 6's CHILLED in src/golem/install.js. Here: the emote
// button beside Chat (2) and the fading chat lines (3); the 44 px touch boxes (5) and the infinity sign (6) are CSS
// (density.css). Each part fails alone.
import { installEmoteButton } from './emote-button.js';
import { installChatFade } from './chat-fade.js';

export function installDensity(ctx) {
  const parts = [];
  for (const [name, fn] of [['emote', installEmoteButton], ['chatFade', installChatFade]]) {
    try { const p = fn(ctx); if (p) parts.push(p); } catch (e) { console.error('phone-hud density ' + name, e); }
  }
  return {
    parts,
    update(dt) { for (const p of parts) { try { p.update(dt); } catch (e) { console.error('phone-hud density update', e); } } },
  };
}
