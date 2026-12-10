// Phone HUD density and overlaps (docs/designs/phone-hud.md). Installed by installCalm once the HUD exists; every part
// is its own file and fails alone (a part that throws is logged and the others still install).
import './density.css';
import './overlaps.css';
import { installDensity } from './density.js';
import { installOverlaps } from './overlaps.js';
import { installOneModal } from './one-modal.js';

export function installPhoneHud(ctx) {
  const parts = {};
  for (const [name, fn] of [['density', installDensity], ['overlaps', installOverlaps], ['oneModal', installOneModal]]) {
    try { parts[name] = fn(ctx) || null; } catch (e) { console.error('phone-hud ' + name, e); parts[name] = null; }
  }
  return {
    parts,
    update(dt) { for (const p of Object.values(parts)) if (p && typeof p.update === 'function') { try { p.update(dt); } catch (e) { console.error('phone-hud update', e); } } },
  };
}
