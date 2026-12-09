// Hosted Christmas Outfits stall wiring for the Quad market: passes the Tree Ring Outfits stall spot to
// api.wardrobe.setStallSpot (or stashes api.wardrobeStallSpot for late wardrobe boot) so standing at the Quad stall
// counts as at-stall and "Show me" guides there, and registers the `openSeasonShop` conversation-box action.
// Imports nothing from src/wardrobe/ so VITE_WARDROBE=0 builds keep zero wardrobe code.
import { registerNpcAction, hasNpcAction } from '../npcdialog/actions.js';

const STALL_RADIUS = 14;
const STALL_LABEL = 'the Quad Outfits stall';

export function wireHostedOutfits(api, spot = null) {
  let disposed = false;
  let spotSet = false;
  let stashed = null;

  const valid = spot && Number.isFinite(spot.x) && Number.isFinite(spot.z);
  const spec = valid ? { x: spot.x, z: spot.z, r: Number.isFinite(spot.r) && spot.r > 0 ? spot.r : STALL_RADIUS, label: STALL_LABEL } : null;
  if (spec && api) {
    if (typeof api.wardrobe?.setStallSpot === 'function') {
      try { api.wardrobe.setStallSpot(spec); spotSet = true; } catch (e) { console.error('quadhub outfits spot', e); }
    } else {
      api.wardrobeStallSpot = spec;
      stashed = spec;
      spotSet = true;
    }
  }

  const door = () => {
    try { return !!api?.wardrobe?.openSeasonShop?.(); } catch (e) { console.error('quadhub outfits', e); return false; }
  };
  let offAction = hasNpcAction('openSeasonShop') ? null : registerNpcAction('openSeasonShop', door);

  return {
    door,
    rebind(off) { offAction = typeof off === 'function' ? off : null; },
    dispose() {
      if (disposed) return;
      disposed = true;
      offAction?.();
      offAction = null;
      if (spotSet && api) {
        if (typeof api.wardrobe?.setStallSpot === 'function') {
          try { api.wardrobe.setStallSpot(null); } catch (e) { console.error('quadhub outfits spot', e); }
        }
        if (stashed && api.wardrobeStallSpot === stashed) delete api.wardrobeStallSpot;
        stashed = null;
        spotSet = false;
      }
    },
  };
}
