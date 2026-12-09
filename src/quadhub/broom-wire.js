// Hosted Broom Master wiring for the Quad market: hides the fallback Broom Master NPC and workbench via
// api.broom.setExternalMaster(true), registers the `openBroomMaster` conversation-box action to open
// api.broom.openBroomMaster(), and keeps the map's "Broom Master" search entry pointed at the Tree Ring stall.
// Imports nothing from src/broom/ so VITE_BROOM_UPGRADES=0 builds keep zero broom-upgrade code.
import { registerNpcAction, hasNpcAction } from '../npcdialog/actions.js';

const BROOM_PLACE_NAME = 'Broom Master';
const byName = (a, b) => String(a?.name || '').localeCompare(String(b?.name || ''));

export function wireHostedBroom(api, broomSpot = null) {
  let disposed = false;
  let externalSet = false;
  let addedPlace = null;

  if (api) {
    if (typeof api.broom?.setExternalMaster === 'function') {
      try { api.broom.setExternalMaster(true); externalSet = true; } catch (e) { console.error('quadhub broom external', e); }
    } else {
      api.broomMasterExternal = true;
      externalSet = true;
    }
  }

  if (api?.broom && Array.isArray(api.places) && broomSpot && Number.isFinite(broomSpot.x) && Number.isFinite(broomSpot.z)) {
    if (!api.places.some((p) => p?.name === BROOM_PLACE_NAME)) {
      addedPlace = {
        name: BROOM_PLACE_NAME,
        kind: 'poi',
        x: broomSpot.x,
        z: broomSpot.z,
        aka: ['Broom upgrades', 'Broom workbench', 'Brooms'],
      };
      api.places.push(addedPlace);
      api.places.sort(byName);
    }
  }

  const door = () => {
    try { return !!api?.broom?.openBroomMaster?.(); } catch (e) { console.error('quadhub broom', e); return false; }
  };
  let offAction = hasNpcAction('openBroomMaster') ? null : registerNpcAction('openBroomMaster', door);

  return {
    door,
    rebind(off) { offAction = typeof off === 'function' ? off : null; },
    dispose() {
      if (disposed) return;
      disposed = true;
      offAction?.();
      offAction = null;
      if (addedPlace && Array.isArray(api?.places)) {
        const i = api.places.indexOf(addedPlace);
        if (i >= 0) api.places.splice(i, 1);
      }
      addedPlace = null;
      if (externalSet && api) {
        if (typeof api.broom?.setExternalMaster === 'function') {
          try { api.broom.setExternalMaster(false); } catch (e) { console.error('quadhub broom external', e); }
        } else {
          api.broomMasterExternal = false;
        }
      }
      externalSet = false;
    },
  };
}
