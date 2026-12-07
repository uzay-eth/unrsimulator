import assert from 'node:assert/strict';
import test from 'node:test';
import { computeSolarPosition } from '../../atmosphere/solar.js';
import { activateYearControl, createHallSpawn, bellSeconds, dawnHour, septemberActions, updateSeptember } from './runtime.js';

test('the bell gives a 45-second minimum and rounds the route allowance up to 15 seconds', () => {
  assert.equal(bellSeconds({ x: 0, z: 0 }, { x: 3, z: 4 }), 45);
  assert.equal(bellSeconds({ x: 0, z: 0 }, { x: 180, z: 240 }), 75);
});

test('the local dawn button selects an eastern sunrise in each season', () => {
  for (const month of [2, 5, 8, 11]) {
    const date = new Date(Date.UTC(2026, month, 21, 18));
    const sky = computeSolarPosition(date, dawnHour(date));
    assert.ok(sky.sunDir.x > 0);
    assert.ok(Math.abs(sky.elevationDeg) < 0.1);
  }
});

test('the park action checks current location and walking mode before changing the clock', () => {
  let inside = false, airborne = false, changes = 0;
  const engine = { player: { x: 0, z: 0, mode: 'walk' }, ctx: { renoNow: () => new Date() } };
  const api = { setTimeOverride: () => changes++ };
  const year = { state: { month: 2, ticks: 2 } };
  const actions = septemberActions(engine, api, year, () => ({ measure: () => ({ inside }) }), () => airborne, () => {});
  actions.skipDawn();
  inside = true; airborne = true;
  actions.skipDawn();
  airborne = false; engine.player.mode = 'bike';
  actions.skipDawn();
  engine.player.mode = 'walk';
  assert.equal(changes, 0);
  actions.skipDawn();
  assert.equal(changes, 1);
  year.state.ticks = 1;
  actions.skipDawn();
  assert.equal(changes, 1);
});

test('the chapter recognizes eastern dawn only and forwards airborne state to progression', () => {
  const seen = [];
  const engine = { player: { x: 1, z: 0, mode: 'walk', speed: 0 } };
  const year = { state: { ticks: 2 }, sample: observation => seen.push(observation) };
  const chapter = { measure: () => ({ inside: true, outside: false, distance: 0 }), draw() {} };
  for (const [east, elevation, airborne, dawn] of [[1, 0, false, true], [-1, 0, false, false], [1, 25, false, false], [1, 0, true, true]]) {
    const api = { getAtmosphere: () => ({ sunDir: { x: east }, sunElevationDeg: elevation }) };
    let hud;
    updateSeptember(engine, api, year, chapter, { update(s) { hud = s; } }, airborne, -Infinity);
    assert.equal(seen.at(-1).dawn, dawn);
    assert.equal(seen.at(-1).airborne, airborne);
    assert.equal(hud.atPark, !airborne);
  }
});

test('a refused hall teleport cannot arm the bell or release the arrival gate', () => {
  const events = new EventTarget();
  let attempts = 0, starts = 0;
  const player = { mode: 'bike' };
  const spawn = createHallSpawn({ events, player, setMode(mode) { player.mode = mode; }, ctx: { teleport() {
    assert.equal(spawn.attempting, true);
    if (++attempts === 2) events.dispatchEvent(new Event('teleport'));
  } } }, { state: { ticks: 0 }, beginBell() { starts++; } });
  spawn.start({ door: {x:0,z:0}, target: () => ({x:40,z:0}) }, 0);
  assert.equal(spawn.pending, true);
  assert.equal(spawn.ready(performance.now()+1000), false);
  assert.equal(starts, 0);
  events.dispatchEvent(new Event('teleport'));
  assert.equal(spawn.pending, true);
  assert.equal(spawn.ready(performance.now()+2200), true);
  assert.equal(starts, 1);
  assert.equal(player.mode, 'walk');
});

test('an ungrounded walker cannot earn dawn or change the clock; a grounded walker gets the wait in minutes', () => {
  const date = new Date('2026-09-11T19:00:00Z');
  const sky = { sunDir:{x:1}, sunElevationDeg:0, hours:5 };
  const api = { getAtmosphere:()=>sky, setTimeOverride() { assert.fail('clock changed midair'); } };
  const engine = { player:{x:2,z:2,mode:'walk',grounded:false}, ctx:{renoNow:()=>date} };
  let hud, sample;
  const year = {state:{month:2,ticks:2},sample(s){sample=s;}};
  const ch = {measure:()=>({inside:true,outside:false,distance:0}),draw(){}};
  septemberActions(engine,api,year,()=>ch,()=>false,()=>{}).skipDawn();
  const update = () => updateSeptember(engine,api,year,ch,{update(s){hud=s;}},false,-Infinity);
  update();
  assert.equal(sample.onFoot,false);
  assert.equal(hud.atPark,false);
  engine.player.grounded=true;
  sky.sunElevationDeg=-15;
  update();
  assert.equal(hud.atPark,true);
  assert.ok(hud.minutesToDawn>60 && hud.minutesToDawn<90);
});

test('focused year actions consume Enter and Space once before the chat or jump shortcut', () => {
  let clicked=0, cancelled=0;
  const target={closest:()=>({click(){clicked++;}})};
  for(const key of ['Enter',' ']) {
    for(const repeat of [false,true]) assert.ok(activateYearControl({key,target,repeat,
      preventDefault(){cancelled++;},stopImmediatePropagation(){}}));
  }
  assert.equal(clicked,2);
  assert.equal(cancelled,4);
  assert.equal(activateYearControl({key:'Enter',target:{closest:()=>null}}),false);
});

test('Skip to dawn on a clock-change morning shows eastern civil twilight before sunrise', () => {
  for (const midnight of ['2026-03-08T08:30:00Z', '2026-11-01T07:30:00Z']) {
    const before = new Date(midnight);
    const engine = { player: { x: 0, z: 0, mode: 'walk', grounded: true }, ctx: { renoNow: () => before } };
    const year = { state: { month: 2, ticks: 2 } };
    let hour;
    const api = { setTimeOverride(value) { hour = value; } };
    const actions = septemberActions(engine, api, year, () => ({ measure: () => ({ inside: true }) }), () => false, () => {});
    actions.skipDawn();
    const shifted = new Date(before.getTime() + (hour - 0.5) * 3600000);
    const sun = computeSolarPosition(shifted, hour);
    assert.ok(sun.sunDir.x > 0);
    assert.ok(Math.abs(sun.elevationDeg + 3.5) < 0.1);
  }
});

test('the park countdown measures elapsed minutes to the next dated Reno dawn', () => {
  const chapter = { measure: () => ({ inside: true }), draw() {} };
  const year = { state: { ticks: 2 }, sample() {} };
  for (const [utc, hours, expected] of [
    ['2026-03-08T08:30:00Z', 0.5, 325], // spring: the 02:00 hour is skipped
    ['2026-11-01T07:30:00Z', 0.5, 390], // autumn: the 01:00 hour repeats
    ['2026-11-01T08:30:00Z', 1.5, 330],
    ['2026-11-01T09:30:00Z', 1.5, 270],
    ['2026-09-11T19:00:00Z', 12, 1091], // after dawn: use tomorrow's solar position
    ['2026-09-11T13:09:46Z', 6 + 9 / 60 + 46 / 3600, 1],
  ]) {
    const date = new Date(utc);
    const sun = computeSolarPosition(date, hours);
    const sky = { hours, sunElevationDeg: sun.elevationDeg, sunDir: sun.sunDir };
    const engine = { player: { mode: 'walk', grounded: true }, ctx: { renoNow: () => date } };
    let hud;
    updateSeptember(engine, { getAtmosphere: () => sky }, year, chapter,
      { update(info) { hud = info; } }, false, -Infinity);
    assert.equal(hud.minutesToDawn, expected, utc);
  }
});

test('park dawn frames the flight once and stays visible only on the lawn during dawn', () => {
  let inside = true, drawn, framed = 0;
  const engine = { player: { mode: 'walk', grounded: true } };
  const year = { state: { ticks: 2 }, sample() { this.state.ticks = 3; } };
  const chapter = {
    measure: () => ({ inside, distance: 0 }),
    facePatrol() { framed++; },
    draw(ticks, dawn, dt) { drawn = [ticks, dawn, dt]; },
  };
  const sky = { sunDir: {x: 1}, sunElevationDeg: -3.5 };
  const update = () => updateSeptember(engine, {getAtmosphere: () => sky}, year, chapter, null, false, -Infinity, 1/60);
  update();
  assert.deepEqual(drawn, [3, true, 1/60]);
  inside = false;
  update();
  assert.equal(drawn[1], false);
  inside = true;
  sky.sunElevationDeg = 15;
  update();
  assert.equal(drawn[1], false);
  assert.equal(framed, 1);
});
