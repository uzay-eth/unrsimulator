// node --test src/photo/*.test.mjs : the spot link (?s=) and the words and limits of a picture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSpot, formatSpot, spotInWorld, spotUrl, PITCH_MIN_DEG, PITCH_MAX_DEG } from './spot.js';
import { insideRing, placeName, fileName, pictureSize, clampCamera, clock, FALLBACK_PLACE, RADIUS, RISE } from './caption.js';

const BOUNDS = { minX: -1150, maxX: 1150, minZ: -1600, maxZ: 1600 };
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

test('a spot survives the round trip to a decimetre, a degree and a minute', () => {
  const spot = { x: 139.88, z: 507.26, yaw: 2.2, pitch: 0.32, hours: 17.5 };
  const text = formatSpot(spot);
  assert.match(text, /^-?\d+(\.-?\d+){4}$/);
  const back = parseSpot(text);
  assert.ok(near(back.x, 139.9, 1e-6) && near(back.z, 507.3, 1e-6));
  assert.ok(Math.abs(back.yaw - spot.yaw) < Math.PI / 180);
  assert.ok(Math.abs(back.pitch - spot.pitch) < Math.PI / 180);
  assert.equal(back.hours, 17.5);
  assert.equal(formatSpot(back), text, 'formatting a parsed spot gives the same text');
});

test('negative coordinates, a westward look and minus zero', () => {
  const back = parseSpot(formatSpot({ x: -312.14, z: -1045.26, yaw: -Math.PI + 0.001, pitch: -0.2, hours: 0 }));
  assert.ok(near(back.x, -312.1, 1e-6) && near(back.z, -1045.3, 1e-6));
  assert.ok(Math.abs(Math.abs(back.yaw) - Math.PI) < 0.02);
  assert.equal(back.hours, 0);
  assert.equal(formatSpot({ x: -0.01, z: 0, yaw: 0 }), '0.0.0');
});

test('short forms: place and direction only; pitch without time', () => {
  assert.deepEqual(parseSpot('1399.5073.90'), { x: 139.9, z: 507.3, yaw: Math.PI / 2, pitch: null, hours: null });
  const p = parseSpot('1399.5073.90.20');
  assert.ok(near(p.pitch, 20 * Math.PI / 180) && p.hours === null);
  assert.equal(formatSpot({ x: 1, z: 2, yaw: 0 }), '10.20.0');
  assert.equal(formatSpot({ x: 1, z: 2, yaw: 0, hours: 6 }).split('.').length, 5, 'a time brings the default pitch with it');
});

test('pitch is kept inside the follow camera limits; a time outside the day is dropped, the spot stays', () => {
  assert.ok(near(parseSpot('0.0.0.999').pitch, PITCH_MAX_DEG * Math.PI / 180));
  assert.ok(near(parseSpot('0.0.0.-999').pitch, PITCH_MIN_DEG * Math.PI / 180));
  assert.equal(parseSpot('0.0.0.10.1440').hours, null);
  assert.equal(parseSpot('0.0.0.10.-5').hours, null);
  assert.equal(parseSpot('0.0.0.10.1439').hours, 1439 / 60);
  const y = parseSpot('0.0.-725').yaw; // any whole number of degrees wraps
  assert.ok(y > -Math.PI - 1e-9 && y <= Math.PI + 1e-9);
});

test('anything that is not five small whole numbers is not a spot', () => {
  const bad = [null, undefined, 12, {}, [], '', ' ', '1', '1.2', '1.2.3.4.5.6', '1,2,3', '1_2_3', 'a.b.c', '1.2.x', '1e3.2.3', '0x10.2.3',
    '1.2.3 ', ' 1.2.3', '1.2.3\n', '+1.2.3', '--1.2.3', '1..2.3', '.1.2.3', '1.2.3.', '1234567.2.3', '1.2.3.4.12345678', 'NaN.1.2', 'Infinity.1.2',
    '1.5.2.3.4.5', '<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', 'javascript:alert(1)', '%3Cscript%3E', '1.2.3<script>', '../../etc/passwd',
    '１.２.３', '1.2.3\u0000', '9'.repeat(41), '1.2.3#x', '1.2.3&time=4'];
  for (const b of bad) assert.equal(parseSpot(b), null, JSON.stringify(b));
});

test('out-of-world coordinates are refused, the edge margin included', () => {
  assert.equal(spotInWorld(parseSpot('1399.5073.90'), BOUNDS), true);
  for (const t of ['999999.0.0', '-999999.0.0', '0.999999.0', '0.-999999.0', '11460.0.0', '0.15960.0', '-11451.0.0'])
    assert.equal(spotInWorld(parseSpot(t), BOUNDS), false, t);
  assert.equal(spotInWorld(parseSpot('11450.15950.0'), BOUNDS), true, 'exactly on the margin');
  assert.equal(spotInWorld(null, BOUNDS), false);
  assert.equal(spotInWorld(parseSpot('0.0.0'), null), false);
});

test('the address is the page address plus ?s=, with nothing else carried over', () => {
  const spot = { x: 10, z: -20, yaw: 0, pitch: 0.3, hours: 12 };
  assert.equal(spotUrl('https://unrsimulator.com/', spot), 'https://unrsimulator.com/?s=100.-200.0.17.720');
  assert.equal(spotUrl('https://unrsimulator.com/?server=ws://evil&x=1#frag', spot), 'https://unrsimulator.com/?s=100.-200.0.17.720');
  const u = new URL(spotUrl('http://127.0.0.1:8660/', spot));
  assert.deepEqual(parseSpot(u.searchParams.get('s')), parseSpot('100.-200.0.17.720'));
});

test('caption: nearest campus place; shops, cemeteries and the campus-wide area never name a picture', () => {
  const places = [
    { name: 'The Quad', kind: 'lawn', x: 140, z: 507 }, { name: 'Morrill Hall', kind: 'building', x: 158, z: 594, ref: 'a' },
    { name: 'Corner Shop', kind: 'building', x: 141, z: 508, ref: 'shop' }, { name: 'Cafe', kind: 'poi', x: 140, z: 507 },
    { name: 'Old Cemetery', kind: 'cemetery', x: 140, z: 507 }, { name: 'University of Nevada, Reno', kind: 'area', x: 140, z: 507 },
    { name: 'West Lot', kind: 'parking', x: 150, z: 507 }, { name: '', kind: 'lawn', x: 140, z: 507 }, null,
  ];
  const campus = (p) => p.ref === 'a';
  assert.equal(placeName(places, 141, 508, campus), 'The Quad');
  assert.equal(placeName(places, 158, 590, campus), 'Morrill Hall');
  assert.equal(placeName(places, 152, 507, campus), 'The Quad', 'a car park loses to a real place nearby');
  assert.equal(placeName([places[6]], 152, 507, campus), 'West Lot', 'and names the picture when alone');
  assert.equal(placeName(places, 900, -900, campus), FALLBACK_PLACE);
  assert.equal(placeName([], 0, 0), FALLBACK_PLACE);
  assert.equal(placeName(null, 0, 0), FALLBACK_PLACE);
});

test('caption: standing on a lawn names the lawn, even when a building is nearer than the lawn\'s middle', () => {
  const quad = [[100, 450], [180, 450], [180, 580], [100, 580]];
  const places = [{ name: 'The Quad', kind: 'lawn', x: 140, z: 507, ref: 'q' }, { name: 'Morrill Hall', kind: 'building', x: 158, z: 594, ref: 'a' }, { name: 'Far Lawn', kind: 'lawn', x: 900, z: 900, ref: 'far' }];
  const outline = (p) => (p.ref === 'q' ? quad : p.ref === 'far' ? [[0, 0], [2000, 0], [2000, 2000], [0, 2000]] : null);
  assert.equal(placeName(places, 152, 565, () => true), 'Morrill Hall', 'without outlines the nearest middle wins');
  assert.equal(placeName(places, 152, 565, () => true, 170, outline), 'The Quad');
  assert.equal(placeName(places, 152, 585, () => true, 170, outline), 'Morrill Hall', 'off the lawn again');
  assert.equal(insideRing(quad, 140, 500), true); assert.equal(insideRing(quad, 99, 500), false);
  assert.equal(insideRing(null, 0, 0), false); assert.equal(insideRing([[0, 0], [1, 1]], 0, 0), false);
});

test('file name: lower-case words, a date, nothing a file system dislikes', () => {
  const d = new Date(2026, 11, 2, 3, 4);
  assert.equal(fileName('Morrill Hall', d), 'unr-simulator-morrill-hall-20261202-0304.jpg');
  assert.equal(fileName('E. L. Wiegand Fitness Center', d), 'unr-simulator-e-l-wiegand-fitness-center-20261202-0304.jpg');
  assert.equal(fileName('../../<x>:"|?*', d), 'unr-simulator-x-20261202-0304.jpg');
  assert.equal(fileName('', d), 'unr-simulator-20261202-0304.jpg');
  assert.match(fileName('Café Égalité ' + 'x'.repeat(80), d), /^unr-simulator-cafe-egalite-x{1,40}-20261202-0304\.jpg$/);
});

test('picture size keeps the screen shape and reaches 1920 on the long side', () => {
  assert.deepEqual(pictureSize(1440, 900), { width: 1920, height: 1200, scale: 1920 / 1440 });
  const phone = pictureSize(390, 844);
  assert.equal(phone.height, 1920); assert.equal(phone.width, Math.round(390 * 1920 / 844));
  assert.equal(pictureSize(2560, 1440).scale, 1, 'never smaller than the screen');
});

test('the camera stays in a short cylinder around the player and above the ground', () => {
  const player = { x: 100, y: 20, z: -50 }, ground = () => 20;
  let c = clampCamera(100 + 40, 21, -50, player, ground);
  assert.ok(near(Math.hypot(c[0] - 100, c[2] + 50), RADIUS, 1e-9));
  c = clampCamera(100 + 3, 500, -50 + 4, player, ground);
  assert.deepEqual(c, [103, 20 + RISE, -46]);
  c = clampCamera(100, -500, -50, player, ground);
  assert.equal(c[1], 20.4);
  // a hill beside the player higher than the allowed rise: the ground wins, the camera is never under it
  c = clampCamera(105, 0, -50, player, () => 40);
  assert.equal(c[1], 40.4);
  for (let i = 0; i < 200; i++) {
    const a = i * 0.7, r = i * 0.9;
    const q = clampCamera(100 + Math.cos(a) * r, 20 + Math.sin(i) * 60, -50 + Math.sin(a) * r, player, ground);
    assert.ok(Math.hypot(q[0] - 100, q[2] + 50) <= RADIUS + 1e-9 && q[1] >= 20.4 - 1e-9 && q[1] <= 20 + RISE + 1e-9);
  }
});

test('clock text', () => {
  assert.equal(clock(0), '12:00 AM'); assert.equal(clock(12), '12:00 PM'); assert.equal(clock(14.5), '2:30 PM');
  assert.equal(clock(23.999), '12:00 AM'); assert.equal(clock(-1), '11:00 PM'); assert.equal(clock(24), '12:00 AM');
});
