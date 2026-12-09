// Professor errands on the client (docs/designs/professor-errands.md section 5): the five professors at their campus
// buildings (TalkableManager.addCampusPerson), one instanced draw call of floating quest markers, the errand network
// client, the conversation hook the Quad market's talk wrapper delegates to (api.profErrands), minimap/full-map pins
// (api.minimapMarkers), and the professors in the place list (api.places) for Map search and "Show me the way".
// Loaded lazily from src/main.js only in a VITE_PROF_ERRANDS=1 build; with the switch off this file is 0 bytes in dist.
import { PROF_CAMPUS_SPOTS, isProfessorId } from '../../shared/prof-errands.js';
import { guideToPlace } from '../year/academics/declare-ui.js';
import { errandsOn } from './switch.js';
import { createErrandClient } from './client.js';
import { createErrandMarkers } from './markers.js';
import { conversationFor } from './dialog.js';

// minimap/fullmap glyph per marker state ('!' gold, '?' bright gold, 'p' silver ?, 'b' blue badge)
const MARKER_GLYPH = Object.freeze({ available: '!', ready: '?', progress: 'p', done: 'b' });
const MARKER_COLOR = Object.freeze({ available: '#ffc94d', ready: '#ffe27a', progress: '#cfd8e3', done: '#8fc1ff' });
const MARKER_PRIORITY = Object.freeze({ done: 0, progress: 1, available: 2, ready: 3 });

/**
 * installProfErrands(engine, api, ui, uiRoot, params) -> handle | null (null when the switch is off for this page).
 */
export function installProfErrands(engine, api, ui, uiRoot, params) {
  if (!errandsOn(params)) return null;
  if (!engine?.npcs || typeof engine.npcs.addCampusPerson !== 'function' || !engine.scene) return null;

  // ---- 1. the five professors at their department buildings ------------------------------------------------------
  for (const spot of PROF_CAMPUS_SPOTS) {
    engine.npcs.addCampusPerson({
      id: spot.id,
      name: spot.name,
      role: spot.role,
      level: spot.level,
      x: spot.x,
      z: spot.z,
      heading: spot.heading,
      look: spot.look,
      lines: spot.lines,
      landmark: spot.buildingName,
    });
  }

  // ---- 2. the errand network client ------------------------------------------------------------------------------
  const toast = (t) => { if (t) { try { ui?.showToast?.(t); } catch { /* no HUD yet */ } } };
  const client = createErrandClient({ net: api.net || engine.net || null, toast });

  // ---- 3. the floating 3D markers (one instanced draw call) -------------------------------------------------------
  const markers = createErrandMarkers(engine, PROF_CAMPUS_SPOTS);
  const syncMarkers = () => { for (const s of PROF_CAMPUS_SPOTS) markers.setState(s.id, client.markerStateFor(s.id)); };
  syncMarkers();
  const offChange = client.onChange(syncMarkers);

  let time = 0;
  const baseStep = engine.step.bind(engine);
  const step = (dt) => {
    baseStep(dt);
    time += Math.min(0.05, Math.max(0, Number(dt) || 0));
    markers.update(time, engine.camera);
  };
  engine.step = step;

  // ---- 4. the talk hook (src/quadhub/talk.js delegates hub-prof-* here through api.profErrands) ---------------------
  const env = {
    api, ui, engine,
    client,
    declaredDept: () => { try { return api.academics?.getState?.()?.department || null; } catch { return null; } },
    guideDept: (deptId) => { try { return !!api.academics?.guideTo?.(deptId); } catch { return false; } },
    guidePlace: (place) => { try { return !!guideToPlace(api, ui, engine.world, { id: `errand:${place}`, place, title: 'Walk there' }); } catch { return false; } },
  };
  const profErrandsApi = {
    handles: isProfessorId,
    conversationFor: (id, quadEnv = {}) => conversationFor(id, { ...env, ...quadEnv, client }),
    client,
    spots: PROF_CAMPUS_SPOTS,
    markerStateFor: (id) => client.markerStateFor(id),
    refresh: syncMarkers,
    /** current markers / positions / state, for automated QA */
    get debug() {
      return {
        state: client.state,
        markers: PROF_CAMPUS_SPOTS.map((s) => ({ id: s.id, state: client.markerStateFor(s.id), x: s.x, z: s.z })),
        spots: PROF_CAMPUS_SPOTS.map((s) => ({ id: s.id, name: s.name, x: s.x, z: s.z })),
        drawCalls: 1,
      };
    },
  };
  api.profErrands = profErrandsApi;

  // ---- 5. minimap & full map pins (read live by src/ui/minimap.js and src/ui/fullmap.js; a no-op when absent) ------
  const minimapMarkers = {
    list: () => PROF_CAMPUS_SPOTS.map((s) => {
      const state = client.markerStateFor(s.id);
      return {
        id: s.id,
        x: s.x,
        z: s.z,
        label: s.name,
        role: s.role,
        glyph: MARKER_GLYPH[state] || 'b',
        color: MARKER_COLOR[state] || MARKER_COLOR.done,
        priority: MARKER_PRIORITY[state] ?? 0,
        state,
      };
    }),
    sig: () => PROF_CAMPUS_SPOTS.map((s) => client.markerStateFor(s.id)).join(','),
  };
  api.minimapMarkers = minimapMarkers;

  // ---- 6. the professors in the place list: Map search ("Prof. Ada"), tap and pin ---------------------------------
  const placeEntries = PROF_CAMPUS_SPOTS.map((s) => ({
    name: s.name,
    kind: 'poi',
    x: s.x,
    z: s.z,
    profId: s.id,
    aka: [`Professor ${s.name.replace(/^Prof\.\s*/, '')}`, s.buildingName],
  }));
  if (Array.isArray(api.places)) {
    api.places.push(...placeEntries);
    api.places.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }

  if (typeof window !== 'undefined') window.__profErrands = profErrandsApi;

  let disposed = false;
  const handle = {
    client,
    markers,
    get debug() { return profErrandsApi.debug; },
    dispose() {
      if (disposed) return;
      disposed = true;
      offChange();
      client.dispose();
      markers.dispose();
      if (engine.step === step) engine.step = baseStep;
      if (api.profErrands === profErrandsApi) api.profErrands = null;
      if (api.minimapMarkers === minimapMarkers) api.minimapMarkers = null;
      if (Array.isArray(api.places)) {
        for (let i = api.places.length - 1; i >= 0; i--) if (api.places[i] && api.places[i].profId) api.places.splice(i, 1);
      }
      if (typeof window !== 'undefined' && window.__profErrands === profErrandsApi) delete window.__profErrands;
    },
  };
  return handle;
}
