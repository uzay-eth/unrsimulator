import { computeSolarPosition, getRenoDateParts } from '../../atmosphere/solar.js';
import { sameChapter } from '../engine.js';
import { arrivalRadiusForTarget, atQuestEntrance } from '../../mmo/guide/land.js';
import { createSeptemberChapter, balloonFact, dawnWindow, isDawn, previewText } from './chapter.js';

// The residence-hall route uses Late to Class's distance-to-bell rule.
export function bellSeconds(door, target) {
  return Math.max(45, Math.ceil(Math.hypot(door.x - target.x, door.z - target.z) * 1.4 / 6 / 15) * 15);
}

export function dawnHour(date, elevation = 0) {
  const { year, month, day } = getRenoDateParts(date);
  // Reno noon uses the offset in effect at sunrise, including on DST change days.
  const daylight = new Date(Date.UTC(year, month - 1, day, 20));
  return morningCrossing(daylight, elevation, 12);
}

function morningCrossing(daylight, elevation, iterations) {
  let early = 3, late = 10;
  for (let i = 0; i < iterations; i++) {
    const hour = (early + late) / 2;
    if (computeSolarPosition(daylight, hour).elevationDeg < elevation) early = hour;
    else late = hour;
  }
  return (early + late) / 2;
}

export { createSeptemberChapter as septemberChapter };

// A rate-limited map jump emits no teleport event. Wait for a confirmed hall
// spawn before starting the bell or sampling arrivals, including on Retry.
export function createHallSpawn(engine, year) {
  let pending, heading, nextAttempt, attempting = false;
  function ready(now) {
    if (!pending) return true;
    if (now < nextAttempt) return false;
    nextAttempt = now + 2100;
    const arrived = () => {
      if (year.state.ticks === 0) {
        if (engine.player.mode === 'bike' || engine.player.mode === 'horse') engine.setMode('walk');
        year.beginBell(bellSeconds(pending.door, pending.target(0)), now);
      }
      pending = null;
    };
    engine.events.addEventListener('teleport', arrived);
    attempting = true;
    try { engine.ctx.teleport(pending.door.x, pending.door.z, heading); }
    finally {
      attempting = false;
      engine.events.removeEventListener('teleport', arrived);
    }
    return !pending;
  }
  return {
    start(chapter, bearing) { pending = chapter; heading = bearing; nextAttempt = 0; ready(performance.now()); },
    ready,
    clear() { pending = null; },
    get pending() { return !!pending; },
    get attempting() { return attempting; },
  };
}

export function activateYearControl(event) {
  if (event.key !== 'Enter' && event.key !== ' ') return false;
  const button = event.target?.closest?.('.yr-hud.yr-sept-on button, .yr-modal.yr-sept-on button');
  if (!button || button.disabled) return false;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (!event.repeat) button.click();
  return true;
}

export function septemberActions(engine, api, year, chapter, flying, start) {
  return {
    broomEnabled: !!api.fly?.enabled,
    fact: balloonFact,
    text: previewText,
    start() {
      if (year.state?.month === 2) {
        year.resume();
        if (year.state) start();
      } else {
        year.startSeptember();
        if (year.state?.month === 2) start();
      }
    },
    retryBell() { year.retryBell(); },
    skipDawn() {
      const { x, z, mode } = engine.player;
      if (year.state?.month === 2 && year.state.ticks === 2 && !flying() && mode === 'walk' && engine.player.grounded !== false && chapter()?.measure(2, x, z).inside) {
        api.setTimeOverride(dawnHour(engine.ctx.renoNow(), -3.5));
      }
    },
  };
}

const dawnByChapter = new WeakMap();
const HOUR = 3600000;
const DAY = 24 * HOUR;

// utcDay identifies a Reno calendar date. At dawn the offset can differ
// from the one at midnight, or from the one on the preceding evening.
function civilDawnAt(utcDay) {
  const daylight = new Date(utcDay + 20 * HOUR);
  const { tzOffsetHours } = getRenoDateParts(daylight);
  const hour = morningCrossing(daylight, dawnWindow.min, 32);
  return utcDay + (hour - tzOffsetHours) * HOUR;
}

function dawnWait(chapter, date, hours) {
  const { year, month, day, tzOffsetHours } = getRenoDateParts(date);
  const utcDay = Date.UTC(year, month - 1, day);
  let cache = dawnByChapter.get(chapter);
  if (cache?.utcDay !== utcDay) {
    cache = { utcDay, today: civilDawnAt(utcDay), tomorrow: civilDawnAt(utcDay + DAY) };
    dawnByChapter.set(chapter, cache);
  }
  const now = utcDay + (hours - tzOffsetHours) * HOUR;
  const dawn = now <= cache.today ? cache.today : cache.tomorrow;
  return Math.ceil((dawn - now) / 60000);
}

export function updateSeptember(engine, api, year, chapter, screens, airborne, lastSample, dt = 0, opts = null) {
  const { x, z, mode, speed, grounded } = engine.player;
  const onFoot = mode === 'walk' && grounded !== false;
  const before = year.state;
  let ticks = before.ticks;
  let geometry = ticks < 3 ? chapter.measure(ticks, x, z) : null;
  const nowMs = performance.now();
  if (geometry && !engine._visitorNoQuests?.() && nowMs - lastSample >= (ticks === 2 ? dawnWindow.checkMs : 100)) {
    const sky = ticks === 2 ? api.getAtmosphere() : null;
    const dawn = isDawn(sky);
    const prev = ticks;
    const tgt = typeof chapter.target === 'function' ? chapter.target(ticks) : null;
    const atDoor = tgt?.kind === 'presence' ? true : atQuestEntrance(tgt, x, z);
    year.sample({ x, z, onFoot, airborne, riding: mode !== 'walk', nowMs, inside: geometry.inside && atDoor, outside: geometry.outside, dawn });
    lastSample = nowMs;
    if (!year.state || !sameChapter(year.state, before)) return lastSample;
    if (year.state.ticks !== ticks) {
      ticks = year.state.ticks;
      if (prev === 2 && ticks === 3) chapter.facePatrol();
      geometry = ticks < 3 ? chapter.measure(ticks, x, z) : null;
    }
  }
  const onLawn = ticks === 2 ? geometry.inside : ticks === 3 && chapter.measure(2, x, z).inside;
  const parkSky = onLawn ? api.getAtmosphere() : null;
  chapter.draw(ticks, isDawn(parkSky), dt);
  const atPark = ticks === 2 && !airborne && onFoot && !!geometry?.inside;
  let minutesToDawn = 0;
  if (atPark) {
    const sky = parkSky;
    if (sky && !isDawn(sky) && Number.isFinite(sky.hours)) {
      minutesToDawn = dawnWait(chapter, engine.ctx.renoNow(), sky.hours);
    }
  }
  const curTgt = ticks < 3 && typeof chapter.target === 'function' ? chapter.target(ticks) : null;
  const doorDist = (curTgt?.building && Number.isFinite(curTgt.x) && Number.isFinite(curTgt.z))
    ? Math.max(0, Math.hypot(curTgt.x - x, curTgt.z - z) - arrivalRadiusForTarget(curTgt))
    : 0;
  screens?.update({ distance: geometry ? Math.max(geometry.distance, doorDist) : 0, moving: speed > 0.2,
    atPark, minutesToDawn,
    bellSeconds: ticks === 0 && !opts?.bellPending ? year.remainingBell(nowMs) : null });
  return lastSample;
}
