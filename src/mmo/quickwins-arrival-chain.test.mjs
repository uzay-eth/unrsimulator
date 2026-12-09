// Quick wins #3 & #4 regression suite:
// - #3: NevadaFIT 14 m arrival radius (<= server 24 m), full audit of every other on-foot arrival quest against
//   server campus.isAtPlace, visible ground ring at that exact radius, 'Almost there, step into the ring' under 25 m,
//   and 'Land to check in' on a broom.
// - #4: Closing (×) or walking away (>12 m) from the Quest Complete card immediately activates/offers the next quest
//   and never renders a bare 'Read' tracker button.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { QUEST_REWARDS } from '../../shared/academics.js';
import { loadYearCampus } from '../../server/year/campus.js';
import { ERRANDS, errandReached } from './quests.js';
import { NEVADAFIT_QUEST } from './guide/nevadafit.js';
import { resolvePlaceTarget } from './guide/target.js';
import { resolveYearTarget } from './guide/year.js';
import { createWorldMarker } from './guide/marker.js';
import {
  arrivalHintFor, arrivalRadiusForTarget, atQuestEntrance, questArrivalRadius,
} from './guide/land.js';
import { resolveChapter } from '../year/chapter/index.js';
import { createMarker as createYearMarker } from '../year/chapter/marker.js';
import { septemberTargets } from '../year/september/chapter.js';
import { octoberTargets } from '../year/october/chapter.js';

const world = JSON.parse(readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));
const campus = loadYearCampus();

test('#3 audit: NevadaFIT (14 m) and every MMO on-foot errand ring is >= 11 m, <= server r, and 100% accepted by server campus.isAtPlace', () => {
  const allErrands = [NEVADAFIT_QUEST, ...ERRANDS];
  for (const q of allErrands) {
    const tgt = resolvePlaceTarget(q, { places: world.places }, world);
    assert.ok(tgt && tgt.kind === 'point', `resolved point target for ${q.id}`);
    const r = tgt.arrivalRadius;
    const srv = QUEST_REWARDS[q.id];
    assert.ok(srv, `server QUEST_REWARDS entry exists for ${q.id}`);

    if (q.id === 'nevadafit') {
      assert.equal(r, 14, 'NevadaFIT client arrival radius must match its own r = 14 m');
      assert.ok(r <= 24, 'NevadaFIT client arrival radius must never exceed server 24 m');
    } else {
      assert.ok(r >= 11, `${q.id} must not have a 3 m bullseye (got ${r} m)`);
    }
    assert.ok(r <= srv.r, `${q.id} client radius (${r}) must not exceed server r (${srv.r})`);

    // Every point on the visible ground ring circumference must be accepted by server campus.isAtPlace (pad 14 m)
    for (let deg = 0; deg < 360; deg += 15) {
      const a = (deg * Math.PI) / 180;
      const px = tgt.x + Math.cos(a) * r;
      const pz = tgt.z + Math.sin(a) * r;
      assert.equal(
        campus.isAtPlace(q.place, srv.r, px, pz, 14),
        true,
        `${q.id} ring edge at ${deg}° (${r} m from spot) must be accepted by server campus.isAtPlace`,
      );
    }

    // On-foot check inside the ring succeeds; outside fails; broom inside ring fails
    const place = world.places.find((p) => p.name === q.place);
    const bldg = place?.ref ? world.buildings.find((b) => b.id === place.ref) : null;
    assert.equal(
      errandReached(q, place, { x: tgt.x + r - 0.2, z: tgt.z, mode: 'walk' }, { spot: tgt, spotRadius: r, building: bldg }),
      true,
      `${q.id} completes on foot just inside ${r} m ring`,
    );
    assert.equal(
      errandReached(q, place, { x: tgt.x + r + 1.0, z: tgt.z, mode: 'walk' }, { spot: tgt, spotRadius: r, building: bldg }),
      false,
      `${q.id} does not complete outside ${r} m ring`,
    );
    assert.equal(
      errandReached(q, place, { x: tgt.x, z: tgt.z, mode: 'broom' }, { spot: tgt, spotRadius: r, building: bldg }),
      false,
      `${q.id} never completes while mounted on a broom`,
    );
  }
});

test('#3 audit: First Year August, September, and October on-foot arrival stops use their real arrival radii (no 3 m bullseye)', () => {
  const aug = resolveChapter(world, { hall: 'argenta', college: 'engineering' });
  assert.equal(arrivalRadiusForTarget(aug.targets[0]), 12, 'August statue stop uses 12 m');
  assert.equal(atQuestEntrance(aug.targets[0], aug.targets[0].x + 11.5, aug.targets[0].z), true);
  assert.equal(arrivalRadiusForTarget(aug.targets[1]), 8, 'August college building uses 8 m');
  assert.equal(atQuestEntrance(aug.targets[1], aug.targets[1].x + 7.5, aug.targets[1].z), true);
  assert.equal(arrivalRadiusForTarget(aug.targets[2]), 8, 'August Argenta Hall uses 8 m');

  const sep = septemberTargets(world, 'engineering');
  assert.equal(arrivalRadiusForTarget(sep[0]), 8, 'September college building uses 8 m');
  assert.equal(arrivalRadiusForTarget(sep[1]), 8, 'September Knowledge Center uses 8 m');

  const oct = octoberTargets(world);
  assert.equal(arrivalRadiusForTarget(oct[0]), 8, 'October Church Fine Arts uses 8 m');
  assert.equal(arrivalRadiusForTarget(oct[1]), 10, 'October N trailhead uses 10 m');
  assert.equal(atQuestEntrance(oct[1], oct[1].x + 9.5, oct[1].z), true);
});

test('#3 visible ground ring scales to exact quest arrival radius with <= 4 draw calls and proximity/broom prompts work', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1440 / 900, 0.3, 30000);
  const engine = {
    scene,
    camera,
    playing: true,
    player: { x: 139.88, y: 0, z: 507.26, mode: 'walk' },
    ctx: { heightAt: () => 0, nightFactor: () => 0 },
  };
  const marker = createWorldMarker(engine, null, { unifiedYear: true });

  const nfTgt = resolvePlaceTarget(NEVADAFIT_QUEST, { places: world.places }, world);
  marker.update(0.016, nfTgt);
  assert.equal(marker.stats().visible, true);
  assert.equal(marker.stats().ringRadius, 14, 'NevadaFIT ground ring outer radius is 14 m');
  assert.equal(marker.stats().drawCalls, 4);

  const morrillTgt = resolvePlaceTarget(ERRANDS[0], { places: world.places }, world);
  marker.update(0.016, morrillTgt);
  assert.equal(marker.stats().ringRadius, 11, 'Morrill Hall ground ring outer radius is 11 m');
  assert.equal(marker.stats().drawCalls, 4);

  marker.update(0.016, { kind: 'point', id: 'pin:test', x: 100, z: 400, isPin: true, label: 'Pin' });
  assert.equal(marker.stats().ringRadius, 3, 'Custom pin keeps compact 3 m ring');

  // Proximity cues around NevadaFIT 14 m ring
  assert.equal(arrivalHintFor({ x: nfTgt.x + 24.5, z: nfTgt.z, mode: 'walk' }, nfTgt, 14), 'Almost there, step into the ring');
  assert.equal(arrivalHintFor({ x: nfTgt.x + 15.0, z: nfTgt.z, mode: 'walk' }, nfTgt, 14), 'Almost there, step into the ring');
  assert.equal(arrivalHintFor({ x: nfTgt.x + 14.0, z: nfTgt.z, mode: 'walk' }, nfTgt, 14), null);
  assert.equal(arrivalHintFor({ x: nfTgt.x + 25.0, z: nfTgt.z, mode: 'walk' }, nfTgt, 14), null);
  assert.equal(arrivalHintFor({ x: nfTgt.x + 2, z: nfTgt.z, mode: 'broom' }, nfTgt, 14), 'Land to check in');

  marker.dispose();
});

test('#3 questArrivalRadius never exceeds server 24 m even if a quest supplies a larger r', () => {
  assert.equal(questArrivalRadius({ id: 'nevadafit', r: 14 }, { spot: { x: 0, z: 0 }, place: { x: 0, z: 0 } }), 14);
  assert.equal(questArrivalRadius({ id: 'nevadafit', r: 30 }, { spot: { x: 0, z: 0 }, place: { x: 0, z: 0 } }), 14);
  assert.ok(questArrivalRadius({ id: 'nevadafit', r: 30 }, { spot: { x: 0, z: 0 }, place: { x: 0, z: 0 }, serverRadius: 24 }) <= 24);
});

test('#3 review fix: resolveYearTarget and chapter marker.draw propagate id/building so rings match accept radii (no 8-14 m dead zone)', () => {
  const saved = { college: 'engineering', hall: 'argenta' };
  const expectCases = [
    ['august', 0, 12], // statue
    ['august', 1, 8],  // college door
    ['august', 2, 8],  // Argenta door
    ['august', 3, 14], // Manzanita Lake (water within 30 m)
    ['september', 0, 8],  // college door
    ['september', 1, 8],  // Knowledge Center door
    ['september', 2, 14], // Park (circle inside 30 m)
    ['october', 0, 8],    // Church Fine Arts door
    ['october', 1, 10],   // N trailhead
    ['october', 2, 10],   // N paint at trailhead
  ];
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1440 / 900, 0.3, 30000);
  const engine = {
    scene,
    camera,
    playing: true,
    player: { x: 0, y: 0, z: 0, mode: 'walk' },
    ctx: { THREE, heightAt: () => 0, nightFactor: () => 0 },
  };
  const guideMarker = createWorldMarker(engine, null, { unifiedYear: true });
  const yearMarker = createYearMarker(engine);
  try {
    for (const [ch, ticks, wantR] of expectCases) {
      const raw = resolveYearTarget(ch, { ...saved, ticks }, world);
      assert.ok(raw, `${ch} tick ${ticks} resolved`);
      assert.equal(arrivalRadiusForTarget(raw), wantR, `${ch} tick ${ticks} resolveYearTarget radius`);
      const resolved = resolvePlaceTarget({ kind: 'year', id: `year-${ch}`, chapterId: ch, title: ch, ticks, target: raw }, { places: world.places }, world);
      assert.equal(resolved.arrivalRadius, wantR, `${ch} tick ${ticks} resolvePlaceTarget radius`);
      guideMarker.update(0.016, resolved);
      if (resolved.unifiedMarker) {
        assert.equal(guideMarker.stats().ringRadius, wantR, `${ch} tick ${ticks} guide 3D ring radius`);
      }
      yearMarker.draw({ x: raw.x, z: raw.z, top: raw.top, id: raw.id, building: raw.building });
      const yrRing = scene.getObjectByName('year:marker')?.children?.find((c) => c?.geometry?.parameters?.outerRadius != null);
      assert.equal(yrRing?.geometry?.parameters?.outerRadius, wantR, `${ch} tick ${ticks} chapter 3D ring radius`);
    }
    // Verify all 3 chapter draw() call sites pass id and building to marker.draw
    for (const rel of ['../year/chapter/index.js', '../year/september/chapter.js', '../year/october/chapter.js']) {
      const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
      assert.match(src, /marker\.draw\(\{\s*x:\s*t\.x,\s*z:\s*t\.z,\s*top:\s*t\.top,\s*id:\s*t\.id,\s*building:\s*t\.building\s*\}\)/, `${rel} passes id & building to marker.draw`);
    }
  } finally {
    guideMarker.dispose();
    yearMarker.dispose();
  }
});
