// Hosted Market stall wiring for the Quad market: passes HUB_MARKET's world spot to api.econ.setMarketSpot so the
// stall, Rosa, and the 3D board all count as the trading area and the map entry points there, and registers the
// `openMarket` conversation-box action to open api.econ.openMarket(tab).
// Imports nothing from src/econ/ so VITE_ECON=0 and VITE_ECON_MARKET=0 builds stay isolated.
import { registerNpcAction, hasNpcAction } from '../npcdialog/actions.js';

export function wireHostedBoard(api, spot = null) {
  let disposed = false;
  let spotSet = false;

  const r = spot ? (Number.isFinite(spot.r) ? spot.r : spot.radius) : NaN;
  if (spot && Number.isFinite(spot.x) && Number.isFinite(spot.z) && Number.isFinite(r)) {
    if (typeof api?.econ?.setMarketSpot === 'function') {
      try { api.econ.setMarketSpot({ x: spot.x, z: spot.z, r }); spotSet = true; } catch (e) { console.error('quadhub board spot', e); }
    }
  }

  const door = (ctx) => {
    try { return !!api?.econ?.openMarket?.(ctx?.tab === 'sell' ? 'sell' : 'buy'); } catch (e) { console.error('quadhub board', e); return false; }
  };
  let offAction = hasNpcAction('openMarket') ? null : registerNpcAction('openMarket', door);

  return {
    door,
    rebind(off) { offAction = typeof off === 'function' ? off : null; },
    dispose() {
      if (disposed) return;
      disposed = true;
      offAction?.();
      offAction = null;
      if (spotSet) {
        try { api?.econ?.setMarketSpot?.(null); } catch (e) { console.error('quadhub board spot', e); }
        spotSet = false;
      }
    },
  };
}
