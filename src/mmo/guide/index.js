// Quest & map-target guide coordinator.
// Exposes api.questGuide (and api.guide under VITE_GUIDE=1) for src/ui/minimap.js & src/ui/fullmap.js
// (zero core-bundle dependency on src/mmo), caches the lazy obstacle-free footpath A* route,
// arbitrates strictly ONE active target across big map, minimap, and 3D world, and drives the 3D beacon + distance readout.
import './guide.css';
import './guide-quest.css';
import './guide-pin.css';
import { GUIDE } from './switch.js';
import { buildWalkGraph, findWalkRoute } from './path.js';
import { createWorldMarker } from './marker.js';
import { normalizePinTarget, pinReached, createPinHudCard } from './pin.js';
export { resolvePlaceTarget } from './target.js';

export function createQuestGuide({
  engine, api, ui, layer, collectInfo = null, onPickup = null,
  getActiveQuest = null, openQuestLog = null, startFirstQuest = null,
}) {
  let questTarget = null;
  let customPin = null;
  let walkGraph = null;
  let graphBuilt = false;
  let cachedRouteKey = '';
  let cachedRoute = null;
  let pinCheckAcc = 0;
  const events = new EventTarget();
  const emit = (type, detail) => events.dispatchEvent(new CustomEvent(type, { detail }));

  const marker = createWorldMarker(engine, layer, { unifiedYear: GUIDE });
  const pinCard = GUIDE
    ? createPinHudCard(layer, {
      onOpenMap: () => openOnMap(customPin),
      onClear: () => clearPin(),
    })
    : null;

  function activeTarget() {
    return (GUIDE && customPin) ? customPin : questTarget;
  }

  function buildingFor(ref) {
    if (!ref || !Array.isArray(engine.world?.buildings)) return null;
    return engine.world.buildings.find((b) => b.id === ref) || null;
  }

  function syncHudClasses() {
    const hudEl = layer?.closest?.('.ui-hud');
    const cur = activeTarget();
    if (hudEl) {
      hudEl.classList.toggle('mmo-guide-year', !!(cur?.fromYear || questTarget?.fromYear));
      hudEl.classList.toggle('mmo-guide-has-pin', !!(GUIDE && customPin));
    }
    if (pinCard) {
      if (GUIDE && customPin) pinCard.update(customPin, api.getPlayer?.() || engine.player || null);
      else pinCard.hide();
    }
  }

  function ensureGraph() {
    if (graphBuilt) return walkGraph;
    graphBuilt = true;
    try {
      walkGraph = engine.world ? buildWalkGraph(engine.world, { avoidObstacles: GUIDE }) : null;
    } catch (e) {
      console.error('[mmo] walk graph failed, falling back to direction + distance', e);
      walkGraph = null;
    }
    return walkGraph;
  }

  function routeFor(t, player) {
    if (!t || t.kind !== 'point' || !player) return null;
    const kx = Math.round(player.x / 6);
    const kz = Math.round(player.z / 6);
    const key = `${t.source || 'quest'}|${t.id}|${t.x.toFixed(1)}|${t.z.toFixed(1)}|${kx}|${kz}`;
    if (key === cachedRouteKey && cachedRoute) return cachedRoute;
    cachedRouteKey = key;
    cachedRoute = findWalkRoute(
      ensureGraph(),
      { x: player.x, z: player.z },
      { x: t.x, z: t.z },
      { strictWalkable: GUIDE },
    );
    return cachedRoute;
  }

  function sig() {
    const cur = activeTarget();
    if (!cur) return '';
    return `${cur.source || 'quest'}|${cur.kind}|${cur.id}|${cur.x.toFixed(1)}|${cur.z.toFixed(1)}|${cur.radius ?? ''}`;
  }

  function invalidateRoute() {
    cachedRouteKey = '';
    cachedRoute = null;
  }

  function setTarget(next) {
    const prevSig = sig();
    questTarget = next || null;
    const cur = activeTarget();
    if (!cur) {
      invalidateRoute();
      marker.hide();
    }
    syncHudClasses();
    if (sig() !== prevSig) {
      invalidateRoute();
      emit('target', cur);
    }
  }

  function setPin(input) {
    if (!GUIDE) return null;
    const norm = normalizePinTarget(input, engine.world);
    if (!norm) return null;
    const prevSig = sig();
    customPin = norm;
    pinCheckAcc = 0;
    invalidateRoute();
    syncHudClasses();
    emit('pin', customPin);
    if (sig() !== prevSig) emit('target', activeTarget());
    return customPin;
  }

  function clearPin({ silent = false } = {}) {
    if (!customPin) return false;
    const prevSig = sig();
    customPin = null;
    invalidateRoute();
    const cur = activeTarget();
    if (!cur) marker.hide();
    syncHudClasses();
    if (!silent) emit('pin', null);
    if (sig() !== prevSig) emit('target', cur);
    return true;
  }

  function get({ withRoute = false, player = null } = {}) {
    const cur = activeTarget();
    if (!cur) return null;
    if (!withRoute || cur.kind !== 'point') return cur;
    const pl = player || api.getPlayer?.() || engine.player || null;
    const route = routeFor(cur, pl);
    return { ...cur, route };
  }

  function openOnMap(customTarget = null) {
    const t = customTarget || activeTarget();
    if (!t || !Number.isFinite(t.x) || !Number.isFinite(t.z)) return false;
    ui?.openMap?.({ focus: { x: t.x, z: t.z, radius: t.radius || null } });
    return true;
  }

  function update(dt) {
    const cur = activeTarget();
    marker.update(dt, cur);
    if (GUIDE && customPin) {
      const pl = api.getPlayer?.() || engine.player || null;
      pinCard?.update(customPin, pl);
      pinCheckAcc -= (Number.isFinite(dt) ? Math.min(0.25, Math.max(0, dt)) : 0);
      if (pinCheckAcc <= 0 && pl && engine.playing !== false) {
        pinCheckAcc = 0.25;
        const groundY = (pl.mode === 'broom' && typeof engine.ctx?.heightAt === 'function')
          ? engine.ctx.heightAt(pl.x, pl.z)
          : 0;
        if (pinReached(customPin, pl, { building: buildingFor(customPin.ref), groundY })) {
          const arrived = customPin;
          clearPin();
          emit('pin-arrived', arrived);
          ui?.showToast?.(`Arrived at ${arrived.label}`);
        }
      }
    } else if (pinCard?.visible) {
      pinCard.hide();
    }
  }

  const publicApi = {
    guideEnabled: GUIDE,
    handlesYearMarker: GUIDE,
    handlesYearHud: GUIDE,
    events,
    on(type, fn) {
      if (typeof fn !== 'function') return () => {};
      const wrap = (e) => fn(e.detail);
      events.addEventListener(type, wrap);
      return () => events.removeEventListener(type, wrap);
    },
    get,
    sig,
    openOnMap,
    setPin,
    clearPin,
    getPin: () => customPin,
    getActiveQuest: () => (typeof getActiveQuest === 'function' ? getActiveQuest() : null),
    openQuestLog: () => (typeof openQuestLog === 'function' ? openQuestLog() : false),
    startFirstQuest: () => (typeof startFirstQuest === 'function' ? startFirstQuest() : false),
    stats: () => marker.stats(),
    collectInfo: (kind) => (typeof collectInfo === 'function' ? collectInfo(kind) : null),
    onPickup: (m) => (typeof onPickup === 'function' ? onPickup(m) : null),
  };
  api.questGuide = publicApi;
  if (GUIDE) api.guide = publicApi;

  return {
    api: publicApi,
    emit,
    setTarget,
    setPin,
    clearPin,
    getPin: () => customPin,
    update,
    openOnMap,
    getTarget: activeTarget,
    getQuestTarget: () => questTarget,
    dispose() {
      marker.dispose();
      pinCard?.dispose();
      const hudEl = layer?.closest?.('.ui-hud');
      hudEl?.classList.remove('mmo-guide-has-pin');
      if (api.questGuide === publicApi) api.questGuide = null;
      if (api.guide === publicApi) api.guide = null;
    },
  };
}
