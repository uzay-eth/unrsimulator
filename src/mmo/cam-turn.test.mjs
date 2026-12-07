// Metin2-style turn and broom pitch. The body turns at a fixed speed. The broom climbs with the camera.
import test from 'node:test';
import assert from 'node:assert/strict';
import { turnToward, turnTowardOld, pitchClamp, legacyCam, broomPitchClimb, WALK_TURN, PITCH_MIN, PITCH_MAX, PITCH_REST, PITCH_REST_CLASSIC } from '../player/turn.js';
import { createFlightState, stepFlight } from '../fly/physics.js';

test('a turn is a fixed speed, and standing still does not change the facing', () => {
  const start = 0;
  const want = Math.PI;
  const one = turnToward(start, want, 1 / 60);
  assert.ok(Math.abs(one) < WALK_TURN / 60 + 1e-9, 'one frame moves at most the turn speed');
  assert.ok(Math.abs(one) > 0.02, 'one frame does move');
  let h = start;
  for (let i = 0; i < 120; i++) h = turnToward(h, want, 1 / 60);
  assert.ok(Math.abs(Math.abs(h) - Math.PI) < 0.05 || Math.abs(h + Math.PI) < 0.05, 'it arrives without overshooting past a half turn');
  assert.equal(turnToward(1.2, 1.2, 1 / 60), 1.2);
  const snapped = turnTowardOld(0, Math.PI, 0.05);
  assert.ok(Math.abs(snapped) > 1.4, 'the old exponential closes most of a half turn in one 50 ms frame');
});

test('pitch stays above the chest and short of overhead, and ?cam=old is the old range', () => {
  assert.equal(pitchClamp(-1, false), PITCH_MIN);
  assert.equal(pitchClamp(2, false), PITCH_MAX);
  assert.equal(pitchClamp(0.4, false), 0.4);
  assert.equal(pitchClamp(-1, true), -0.25);
  assert.equal(pitchClamp(2, true), 1.4);
  assert.equal(legacyCam({ get: (k) => (k === 'cam' ? 'old' : null) }), true);
  assert.equal(legacyCam({ get: () => '10,2,3,4,5,6' }), false);
});

test('looking up and holding W climbs, looking down dives, and the resting pitch stays level', () => {
  assert.ok(broomPitchClimb(PITCH_MIN) > 4, 'full look-up climbs');
  assert.ok(broomPitchClimb(PITCH_MAX) < -4, 'full look-down dives');
  assert.equal(broomPitchClimb(PITCH_REST), 0);
  assert.equal(broomPitchClimb(PITCH_REST_CLASSIC, 9.5, 13.5, PITCH_REST_CLASSIC), 0, 'classic rest does not dive');
  assert.ok(broomPitchClimb(PITCH_MIN, 9.5, 13.5, PITCH_REST_CLASSIC) > 4, 'looking up from the classic camera climbs');
  const ctx = { heightAt: () => 0, world: { meta: { bounds: { minX: -500, maxX: 500, minZ: -500, maxZ: 500 } } } };
  const air = () => {
    const s = createFlightState();
    s.y = 20; s.grounded = false; s.airSpeed = 8; s.takeoffT = 0; s.heading = 0;
    return s;
  };
  const up = air();
  stepFlight(up, 0.2, { moveX: 0, moveY: 1, analog: 1, mouseAlt: true, camPitch: PITCH_MIN }, 0, ctx, null);
  assert.ok(up.vy > 1, 'W with the camera up climbs, vy ' + up.vy);
  const down = air();
  stepFlight(down, 0.2, { moveX: 0, moveY: 1, analog: 1, mouseAlt: true, camPitch: PITCH_MAX }, 0, ctx, null);
  assert.ok(down.vy < -1, 'W with the camera down dives, vy ' + down.vy);
  const keys = air();
  stepFlight(keys, 0.2, { moveX: 0, moveY: 1, analog: 1, climb: true, mouseAlt: true, camPitch: PITCH_MAX }, 0, ctx, null);
  assert.ok(keys.vy > 0, 'Space still climbs even when the camera looks down');
  const classic = air();
  for (let i = 0; i < 50; i++) stepFlight(classic, 0.02, { moveX: 0, moveY: 1, analog: 1, mouseAlt: true, camPitch: PITCH_REST_CLASSIC, pitchRest: PITCH_REST_CLASSIC }, 0, ctx, null);
  assert.ok(Math.abs(classic.vy) < 0.2 && Math.abs(classic.y - 20) < 0.5, 'classic rest stays level, y ' + classic.y + ' vy ' + classic.vy);
  const lift = createFlightState();
  lift.y = 0; lift.grounded = false; lift.takeoffT = 0.52; lift.takeoffTargetY = 1.75; lift.vy = 3.6; lift.heading = 0;
  let peak = lift.y;
  for (let i = 0; i < 40; i++) {
    stepFlight(lift, 0.02, { moveX: 0, moveY: 1, analog: 1, mouseAlt: true, camPitch: PITCH_REST, pitchRest: PITCH_REST }, 0, ctx, null);
    peak = Math.max(peak, lift.y);
  }
  assert.ok(peak > 1.5, 'holding W does not cut the takeoff, peak ' + peak);
});
