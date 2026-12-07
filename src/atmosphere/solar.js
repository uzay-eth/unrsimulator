// Real-world solar geometry for Reno, Nevada (lat 39.5442, lon -119.8164)
// and celestial coordinate conversion into the UNR Simulator local frame:
// +x = East, +y = Up, +z = South (-z = North).

import * as THREE from 'three';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export const RENO_LAT = 39.5442;
export const RENO_LON = -119.8164;
export const RENO_TZ = 'America/Los_Angeles';

let cachedMinuteKey = -1;
let cachedDateParts = { year: 2026, month: 12, day: 1, tzOffsetHours: -8 };

let dtf = null;
try {
  dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: RENO_TZ,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hourCycle: 'h23',
  });
} catch {
  dtf = null;
}

/**
 * Extract local calendar date (year, month 1..12, day 1..31) and exact UTC offset
 * (hours, e.g. -8 PST or -7 PDT) for Reno at the given Date.
 */
export function getRenoDateParts(date) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const minuteKey = Math.floor(d.getTime() / 60000);
  if (minuteKey === cachedMinuteKey) return cachedDateParts;

  if (dtf) {
    const parts = dtf.formatToParts(d);
    let year = 2026, month = 12, day = 1, hour = 0, minute = 0, second = 0;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.type === 'year') year = Number(p.value);
      else if (p.type === 'month') month = Number(p.value);
      else if (p.type === 'day') day = Number(p.value);
      else if (p.type === 'hour') hour = Number(p.value) % 24;
      else if (p.type === 'minute') minute = Number(p.value);
      else if (p.type === 'second') second = Number(p.value);
    }
    const localAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);
    const utcRounded = Math.round(d.getTime() / 1000) * 1000;
    const tzOffsetHours = Math.round((localAsUtc - utcRounded) / 900000) / 4; // quarter-hour snap
    cachedDateParts = { year, month, day, tzOffsetHours };
  } else {
    // Fallback to PST if Intl timezone is unavailable
    const pst = new Date(d.getTime() - 8 * 3600000);
    cachedDateParts = {
      year: pst.getUTCFullYear(),
      month: pst.getUTCMonth() + 1,
      day: pst.getUTCDate(),
      tzOffsetHours: -8,
    };
  }
  cachedMinuteKey = minuteKey;
  return cachedDateParts;
}

/**
 * Compute normalized solar direction, elevation, azimuth, and stylized night moon direction
 * for Reno at the given calendar Date and local Reno hours (0..24).
 */
export function computeSolarPosition(date, hours, lat = RENO_LAT, lon = RENO_LON, out = {}) {
  const hNorm = ((Number(hours) || 0) % 24 + 24) % 24;
  const { year, month, day, tzOffsetHours } = getRenoDateParts(date);

  const utcMs = Date.UTC(year, month - 1, day, 0, 0, 0) + (hNorm - tzOffsetHours) * 3600000;
  const jd = utcMs / 86400000 + 2440587.5;
  const T = (jd - 2451545.0) / 36525.0;

  // NOAA solar ephemeris
  const L0 = ((280.46646 + T * (36000.76983 + 0.0003032 * T)) % 360 + 360) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const Mrad = M * DEG2RAD;
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);

  const C =
    Math.sin(Mrad) * (1.914602 - T * (0.004817 + 0.000014 * T)) +
    Math.sin(2 * Mrad) * (0.019993 - 0.000101 * T) +
    Math.sin(3 * Mrad) * 0.000289;

  const trueLong = L0 + C;
  const omega = (125.04 - 1934.136 * T) * DEG2RAD;
  const lambda = (trueLong - 0.00569 - 0.00478 * Math.sin(omega)) * DEG2RAD;

  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = (eps0 + 0.00256 * Math.cos(omega)) * DEG2RAD;

  const sinDecl = Math.sin(eps) * Math.sin(lambda);
  const decl = Math.asin(Math.max(-1, Math.min(1, sinDecl)));
  const cosDecl = Math.cos(decl);

  const tanHalfEps = Math.tan(eps * 0.5);
  const yEq = tanHalfEps * tanHalfEps;
  const L0rad = L0 * DEG2RAD;
  const eot =
    4 *
    RAD2DEG *
    (yEq * Math.sin(2 * L0rad) -
      2 * e * Math.sin(Mrad) +
      4 * e * yEq * Math.sin(Mrad) * Math.cos(2 * L0rad) -
      0.5 * yEq * yEq * Math.sin(4 * L0rad) -
      1.25 * e * e * Math.sin(2 * Mrad));

  const tst = (((hNorm * 60 + eot + 4 * lon - 60 * tzOffsetHours) % 1440) + 1440) % 1440;
  const hourAngleDeg = tst * 0.25 - 180;
  const H = hourAngleDeg * DEG2RAD;

  const phi = lat * DEG2RAD;
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);

  // Local ENU vector (exact unit length, zero quadrant ambiguity)
  const east = -cosDecl * Math.sin(H);
  const north = sinDecl * cosPhi - cosDecl * sinPhi * Math.cos(H);
  const up = sinDecl * sinPhi + cosDecl * cosPhi * Math.cos(H);

  // Convert ENU to UNR Simulator local frame: x = East, y = Up, z = South (-North)
  const sunDir = out.sunDir || new THREE.Vector3();
  sunDir.set(east, up, -north).normalize();

  // Moon counter-arc: rises gracefully in the east during dusk and crosses the Sierra sky at night
  const Hmoon = H + Math.PI - 0.34;
  const declMoon = 0.26; // ~15 deg N so winter & summer nights have sculpted overhead moonlight
  const sinDm = Math.sin(declMoon);
  const cosDm = Math.cos(declMoon);
  const mEast = -cosDm * Math.sin(Hmoon);
  const mNorth = sinDm * cosPhi - cosDm * sinPhi * Math.cos(Hmoon);
  const mUp = sinDm * sinPhi + cosDm * cosPhi * Math.cos(Hmoon);

  const moonDir = out.moonDir || new THREE.Vector3();
  moonDir.set(mEast, mUp, -mNorth).normalize();

  // Lunar synodic phase (0..1) for subtle crescent/gibbous shading on the moon disc
  const synodic = (((jd - 2451550.1) / 29.530588853) % 1 + 1) % 1;

  out.sunDir = sunDir;
  out.moonDir = moonDir;
  out.elevation = Math.asin(Math.max(-1, Math.min(1, sunDir.y))); // radians
  out.elevationDeg = out.elevation * RAD2DEG;
  out.azimuth = Math.atan2(east, north); // radians clockwise from North
  out.isEvening = hourAngleDeg >= 0;
  out.hours = hNorm;
  out.moonPhase = synodic;
  return out;
}
