// Pure quest target resolver (no DOM, no CSS, no Three.js): maps a quest to a point or area guide target.
import { GUIDE } from './switch.js';
import { actionForQuest, shortPlaceName } from './nevadafit.js';
import { arrivalRadiusForTarget, questArrivalRadius } from './land.js';
import { groundSpot } from '../../year/chapter/geometry.js';

export function resolvePlaceTarget(q, api, world) {
  if (!q) return null;
  const resolvedAction = q.action || (GUIDE ? actionForQuest(q) : null);
  const fmtLabel = (raw) => (GUIDE ? shortPlaceName(raw) : raw);
  // Area target (used by collecting quests; never a single spot)
  if (q.area && Number.isFinite(q.area.x) && Number.isFinite(q.area.z)) {
    return {
      kind: 'area',
      id: q.id,
      title: q.title,
      label: fmtLabel(q.area.label || q.place || q.title),
      ...(resolvedAction ? { action: resolvedAction } : {}),
      sub: q.area.sub || '',
      x: q.area.x,
      z: q.area.z,
      radius: q.area.radius || 90,
      fromYear: false,
    };
  }
  // Running First Year chapter supplies its own live tick target
  if (q.kind === 'year' && q.target && Number.isFinite(q.target.x) && Number.isFinite(q.target.z)) {
    return {
      kind: 'point',
      id: `${q.id}:${q.ticks ?? 0}`,
      title: q.title,
      label: fmtLabel(q.target.label || q.placeLabel || q.place || q.title),
      ...(resolvedAction ? { action: resolvedAction } : {}),
      x: q.target.x,
      z: q.target.z,
      top: Number.isFinite(q.target.top) ? q.target.top : null,
      arrivalRadius: arrivalRadiusForTarget(q.target),
      fromYear: true,
      unifiedMarker: q.chapterId === 'august' && q.started !== false,
    };
  }
  // Standard campus errand resolved against api.places / world.places + building roof height
  if (!q.place) return null;
  const places = (api?.places && api.places.length ? api.places : world?.places) || [];
  const p = places.find((x) => x.name === q.place || x.aka?.includes(q.place)) || null;
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) return null;
  // Door on walkable ground. A place that is not a building (a lake, a statue) stays where it is.
  const spot = groundSpot(world, p.name) || groundSpot(world, q.place) || { x: p.x, z: p.z, top: null };
  const building = p.ref && Array.isArray(world?.buildings)
    ? world.buildings.find((b) => b.id === p.ref) || null
    : null;
  const arrivalRadius = questArrivalRadius(q, { building, spot, place: p });
  return {
    kind: 'point',
    id: q.id,
    title: q.title,
    label: fmtLabel(q.placeLabel || q.place),
    ...(resolvedAction ? { action: resolvedAction } : {}),
    x: spot.x,
    z: spot.z,
    top: null,
    arrivalRadius,
    fromYear: false,
  };
}
