// Offline/solo simulated campus snowball players (Lane S).
// Play by the EXACT SAME rules as real players:
//   - Walk to a non-empty snow pile on the Quad
//   - Crouch, scoop and pack (~1.5 s per snowball, visibly depleting the pile)
//   - Carry at most 5 snowballs (starts at 0)
//   - Walk to a throwing vantage, turn to aim with snowball in right hand, throw at a human pace
//   - Stop after a short bout (2-3 throws) or when empty; NEVER instant return fire out of nowhere!
// Hidden automatically when connected to a snow-enabled presence server (where server bots play by the same rules).
import * as THREE from 'three';
import { createAvatar } from '../avatar/index.js';
import { PALETTE } from '../atmosphere/palette.js';
import { SNOW_CLIENT_CONSTS, solveThrowToPoint } from './state.js';

const SIM_SPECS = [
  {
    id: 'quad-alex',
    key: 'snowbot:quad-alex',
    name: 'Diego Ramirez',
    level: 14,
    homeX: 133.2,
    homeZ: 514.2,
    vantagePoints: [
      [135.4, 517.2],
      [131.5, 520.5],
      [137.0, 522.8],
    ],
    look: {
      body: 'm10',
      skin: 0xebc29e,
      hair: 0x452d1e,
      hairStyle: 'short',
      top: 0x1e5288,
      bottom: 0x2b394a,
      shoes: 0xebe8e0,
      hat: 'beanie',
      style: 'student',
    },
  },
  {
    id: 'quad-jordan',
    key: 'snowbot:quad-jordan',
    name: 'Maya Robinson',
    level: 19,
    homeX: 148.4,
    homeZ: 522.0,
    vantagePoints: [
      [146.2, 520.0],
      [149.8, 515.5],
      [144.2, 526.0],
    ],
    look: {
      body: 'f12',
      skin: 0xd49c6e,
      hair: 0x1e1815,
      hairStyle: 'ponytail',
      top: PALETTE.unrBlue,
      bottom: 0x465a73,
      shoes: 0x242830,
      hat: 'none',
      style: 'student',
    },
  },
];

function wrapPi(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function createSimulatedSnowPlayers({
  ctx,
  engine,
  pileStore,
  poseCtrl,
  vfx,
  quad,
  onThrowProjectile,
  canTargetPlayer,
  isBlocked,
}) {
  const group = new THREE.Group();
  group.name = 'snow:sim-players';
  ctx.scene.add(group);

  const bots = [];
  let visible = false;
  let spawned = false;
  const _handPos = new THREE.Vector3();

  function ensureSpawned() {
    if (spawned) return;
    spawned = true;
    for (let i = 0; i < SIM_SPECS.length; i++) {
      const spec = SIM_SPECS[i];
      const av = createAvatar(ctx, spec.look);
      av.object.name = `snow:bot:${spec.id}`;
      const y = ctx.heightAt(spec.homeX, spec.homeZ);
      av.object.position.set(spec.homeX, y, spec.homeZ);
      group.add(av.object);

      bots.push({
        id: spec.id,
        key: spec.key,
        name: spec.name,
        level: spec.level,
        spec,
        avatar: av,
        x: spec.homeX,
        y,
        z: spec.homeZ,
        heading: i === 0 ? -Math.PI * 0.35 : Math.PI * 0.75,
        speed: 0,
        carry: 0,
        state: 'idle',        // 'idle' | 'walk_to_pile' | 'gather' | 'walk_to_spot' | 'aim' | 'throw'
        timer: 4.5 + i * 5.0, // staggered natural start
        targetPile: null,
        destX: spec.homeX,
        destZ: spec.homeZ,
        wantGather: 0,
        boutThrowsLeft: 0,
        aimTarget: null,      // { kind, x, y, z, id }
        aimCharge: 0.4,
        aimDuration: 0.9,
        duelMode: false,
        flinch: null,         // { age, dur, dirX, dirZ }
      });
    }
  }

  function setVisible(on) {
    const next = !!on;
    if (next && !spawned) ensureSpawned();
    visible = next;
    group.visible = next;
  }

  function findByKey(key) {
    for (let i = 0; i < bots.length; i++) {
      if (bots[i].key === key || bots[i].id === key) return bots[i];
    }
    return null;
  }

  function startDuelWith(key, startSnowballs = 3) {
    const bot = findByKey(key);
    if (!bot) return false;
    bot.duelMode = true;
    bot.carry = Math.max(0, Math.min(SNOW_CLIENT_CONSTS.maxCarry, startSnowballs));
    bot.boutThrowsLeft = Math.max(bot.carry, 3);
    bot.state = 'idle';
    bot.timer = 1.6;
    poseCtrl.cancelClip(bot.avatar.object);
    return true;
  }

  function endDuelWith(key) {
    const bot = findByKey(key);
    if (!bot) return;
    bot.duelMode = false;
    bot.boutThrowsLeft = 0;
    bot.state = 'idle';
    bot.timer = 18 + Math.random() * 14;
    poseCtrl.cancelClip(bot.avatar.object);
  }

  function onHitBot(bot, vx, vz, fromSelf) {
    const len = Math.hypot(vx, vz) || 1;
    bot.flinch = { age: 0, dur: SNOW_CLIENT_CONSTS.flinchDuration, dirX: vx / len, dirZ: vz / len };
    // Never instant return fire! Only if idle and hit by player, maybe walk to gather or calmly prepare later.
    if (fromSelf && bot.state === 'idle' && !bot.duelMode) {
      if (bot.carry > 0) {
        bot.boutThrowsLeft = Math.min(bot.carry, 2);
        bot.timer = Math.min(bot.timer, 2.2 + Math.random() * 1.6);
      } else {
        // Must walk to a snow pile and gather first!
        bot.timer = Math.min(bot.timer, 1.4 + Math.random() * 1.2);
      }
    }
  }

  function pickTargetForBot(bot) {
    const p = engine.player;
    // In a duel, always target the player if in range
    if (bot.duelMode && p && canTargetPlayer(bot, true)) {
      const d = Math.hypot(p.x - bot.x, p.z - bot.z);
      if (d >= 2.2 && d <= 34) {
        return { kind: 'player', id: 'self', x: p.x, y: p.y + 1.15, z: p.z };
      }
    }
    const cands = [];
    // Friendly snowmen targets on the Quad (so simulated people play naturally even when player just watches!)
    for (const t of quad.targets || []) {
      const d = Math.hypot(t.x - bot.x, t.z - bot.z);
      if (d >= 4.0 && d <= 24) cands.push({ kind: 'target', id: t.id, x: t.x, y: t.y + 0.95, z: t.z });
    }
    // Other Quad simulated snowball player
    for (const other of bots) {
      if (other === bot) continue;
      const d = Math.hypot(other.x - bot.x, other.z - bot.z);
      if (d >= 4.0 && d <= 26) cands.push({ kind: 'sim', id: other.key, x: other.x, y: other.y + 1.15, z: other.z });
    }
    // Local player (only if opted in, not blocked, and within comfortable range)
    if (p && canTargetPlayer(bot, false) && !isBlocked?.(bot.key)) {
      const d = Math.hypot(p.x - bot.x, p.z - bot.z);
      if (d >= 5.0 && d <= 24) {
        cands.push({ kind: 'player', id: 'self', x: p.x, y: p.y + 1.15, z: p.z });
      }
    }
    if (!cands.length) return null;
    return cands[Math.floor(Math.random() * cands.length)];
  }

  function beginWalkToPile(bot) {
    const found = pileStore.nearestAvailable(bot.x, bot.z, 38);
    if (!found) {
      bot.state = 'idle';
      bot.timer = 6.0;
      return;
    }
    const pile = found.pile;
    const ang = Math.atan2(bot.z - pile.z, bot.x - pile.x);
    const standR = (pile.radius || 1.45) + 0.85;
    bot.targetPile = pile;
    bot.destX = pile.x + Math.cos(ang) * standR;
    bot.destZ = pile.z + Math.sin(ang) * standR;
    bot.state = 'walk_to_pile';
  }

  function startGatherCycle(bot) {
    const pile = bot.targetPile;
    if (!pile || pile.stock < 1 || bot.carry >= SNOW_CLIENT_CONSTS.maxCarry) {
      bot.state = 'idle';
      bot.timer = 1.0;
      return;
    }
    bot.speed = 0;
    bot.heading = Math.atan2(-(pile.z - bot.z), pile.x - bot.x);
    bot.state = 'gather';
    poseCtrl.startScoop(bot.avatar.object, {
      duration: SNOW_CLIENT_CONSTS.gatherDurationS,
      onGather: () => {
        const gy = ctx.heightAt(pile.x, pile.z);
        vfx.spawnScoopPuffs(pile.x, gy + 0.25, pile.z, 8);
      },
      onDone: () => {
        if (bot.state !== 'gather') return;
        if (pile.stock > 0 && bot.carry < SNOW_CLIENT_CONSTS.maxCarry) {
          if (pileStore.deplete(pile.id, 1)) {
            bot.carry++;
          }
        }
        if (bot.carry < bot.wantGather && pile.stock > 0 && bot.carry < SNOW_CLIENT_CONSTS.maxCarry) {
          startGatherCycle(bot);
        } else {
          // Done gathering! Walk to a vantage point and play a short bout
          bot.boutThrowsLeft = bot.duelMode ? Math.max(bot.carry, 2) : Math.min(bot.carry, 2 + (Math.random() < 0.45 ? 1 : 0));
          const vp = bot.spec.vantagePoints[Math.floor(Math.random() * bot.spec.vantagePoints.length)];
          bot.destX = vp[0] + (Math.random() - 0.5) * 1.4;
          bot.destZ = vp[1] + (Math.random() - 0.5) * 1.4;
          bot.state = 'walk_to_spot';
        }
      },
    });
  }

  function launchBotThrow(bot) {
    if (bot.carry < 1) {
      bot.state = 'idle';
      bot.timer = 2.0;
      return;
    }
    bot.state = 'throw';
    const tgt = bot.aimTarget;
    const charge = bot.aimCharge;
    poseCtrl.startThrow(bot.avatar.object, {
      charge,
      duration: SNOW_CLIENT_CONSTS.throwClipDurationS,
      releaseAt: SNOW_CLIENT_CONSTS.throwReleaseAtS,
      onRelease: () => {
        if (bot.carry < 1) return;
        bot.carry--;
        if (bot.boutThrowsLeft > 0) bot.boutThrowsLeft--;
        const hand = poseCtrl.getHandWorldPosition(bot.avatar.object, 'right', _handPos);
        const origin = hand
          ? [hand.x, hand.y, hand.z]
          : [bot.x + Math.cos(bot.heading) * 0.4, bot.y + 1.5, bot.z - Math.sin(bot.heading) * 0.4];

        // Refresh live target position with human scatter
        let tx = tgt?.x ?? (bot.x + Math.cos(bot.heading) * 12);
        let ty = tgt?.y ?? (bot.y + 1.15);
        let tz = tgt?.z ?? (bot.z - Math.sin(bot.heading) * 12);
        if (tgt?.kind === 'player' && engine.player) {
          tx = engine.player.x;
          ty = engine.player.y + 1.15;
          tz = engine.player.z;
        }
        const scatter = bot.duelMode ? 0.42 : 0.68;
        const aimPt = [
          tx + (Math.random() - 0.5) * 2 * scatter,
          ty + (Math.random() - 0.5) * 0.25,
          tz + (Math.random() - 0.5) * 2 * scatter,
        ];
        const dist = Math.hypot(aimPt[0] - origin[0], aimPt[2] - origin[2]);
        const spd = Math.max(12.0, Math.min(22.5, 10.5 + dist * 0.52));
        const vel = solveThrowToPoint(origin, aimPt, spd, SNOW_CLIENT_CONSTS.gravity);
        onThrowProjectile({
          ownerKind: 'ambient',
          ownerId: bot.key,
          origin,
          velocity: vel,
          isSelf: false,
        });
      },
      onDone: () => {
        bot.aimTarget = null;
        if (bot.duelMode) {
          bot.state = 'idle';
          bot.timer = bot.carry > 0 ? (2.2 + Math.random() * 1.8) : 0.8;
        } else if (bot.boutThrowsLeft > 0 && bot.carry > 0) {
          // Human-paced pause between throws
          bot.state = 'idle';
          bot.timer = 3.8 + Math.random() * 2.8;
        } else {
          // Bout complete: STOP and relax for 22-36 seconds before playing again
          bot.boutThrowsLeft = 0;
          bot.state = 'idle';
          bot.timer = 22.0 + Math.random() * 14.0;
        }
      },
    });
  }

  function stepMoveToward(bot, dt, tx, tz, walkSpeed = 2.75) {
    const dx = tx - bot.x;
    const dz = tz - bot.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.22) {
      bot.speed = 0;
      return true;
    }
    const wantHeading = Math.atan2(-dz, dx);
    bot.heading = wrapPi(bot.heading + wrapPi(wantHeading - bot.heading) * (1 - Math.exp(-10 * dt)));
    const step = Math.min(dist, walkSpeed * dt);
    bot.x += (dx / dist) * step;
    bot.z += (dz / dist) * step;
    bot.y = ctx.heightAt(bot.x, bot.z);
    bot.speed = step / Math.max(dt, 1e-4);
    return dist - step < 0.22;
  }

  function update(dt) {
    if (!visible || !bots.length) return [];
    const heldBalls = [];

    for (let i = 0; i < bots.length; i++) {
      const bot = bots[i];
      bot.speed = 0;

      if (bot.state === 'idle') {
        bot.timer -= dt;
        if (bot.timer <= 0) {
          if (bot.carry < 1) {
            bot.wantGather = bot.duelMode ? 3 : (2 + (Math.random() < 0.45 ? 1 : 0));
            beginWalkToPile(bot);
          } else if (bot.boutThrowsLeft > 0 || bot.duelMode) {
            const tgt = pickTargetForBot(bot);
            if (tgt) {
              bot.aimTarget = tgt;
              bot.aimDuration = 0.75 + Math.random() * 0.45;
              bot.timer = bot.aimDuration;
              bot.aimCharge = 0.25;
              bot.state = 'aim';
            } else {
              bot.timer = 4.5;
            }
          } else {
            // Start a fresh short bout (if already carrying) or gather
            bot.boutThrowsLeft = Math.min(bot.carry, 2);
            bot.timer = 1.2;
          }
        }
      } else if (bot.state === 'walk_to_pile') {
        const arrived = stepMoveToward(bot, dt, bot.destX, bot.destZ, 2.75);
        if (arrived) {
          startGatherCycle(bot);
        }
      } else if (bot.state === 'walk_to_spot') {
        const arrived = stepMoveToward(bot, dt, bot.destX, bot.destZ, 2.65);
        if (arrived) {
          bot.state = 'idle';
          bot.timer = 0.9 + Math.random() * 0.9;
        }
      } else if (bot.state === 'aim') {
        const tgt = bot.aimTarget;
        if (tgt?.kind === 'player' && engine.player) {
          tgt.x = engine.player.x;
          tgt.y = engine.player.y + 1.15;
          tgt.z = engine.player.z;
        }
        if (tgt) {
          const wantH = Math.atan2(-(tgt.z - bot.z), tgt.x - bot.x);
          bot.heading = wrapPi(bot.heading + wrapPi(wantH - bot.heading) * (1 - Math.exp(-12 * dt)));
        }
        bot.timer -= dt;
        const frac = 1 - Math.max(0, bot.timer) / Math.max(0.1, bot.aimDuration);
        bot.aimCharge = 0.2 + frac * 0.55;
        if (bot.timer <= 0) {
          launchBotThrow(bot);
        }
      }

      // Sync avatar transform & base locomotion animation
      bot.avatar.object.position.set(bot.x, bot.y, bot.z);
      bot.avatar.object.rotation.y = bot.heading - Math.PI * 0.5;
      bot.avatar.update(dt, { speed: bot.speed, grounded: true, mode: 'walk' });

      // Apply aiming stance on top of idle rig
      if (bot.state === 'aim' && bot.carry > 0) {
        poseCtrl.applyAimPose(bot.avatar.object, bot.aimCharge, 1.0);
      }

      // Apply visual recoil flinch on top if hit
      if (bot.flinch) {
        bot.flinch.age += dt;
        const u = bot.flinch.age / bot.flinch.dur;
        if (u >= 1) {
          bot.flinch = null;
          bot.avatar.object.rotation.x = 0;
          bot.avatar.object.rotation.z = 0;
        } else {
          const amp = Math.sin(u * Math.PI) * Math.exp(-u * 1.4) * 0.34;
          bot.avatar.object.rotation.x = -amp;
          bot.avatar.object.rotation.z = Math.sin(u * Math.PI * 3) * amp * 0.5;
        }
      }

      // Collect visible held/packing snowball for instanced rendering
      const hb = poseCtrl.computeHeldBall(bot.avatar.object, {
        aiming: bot.state === 'aim',
        carry: bot.carry,
        out: new THREE.Vector3(),
      });
      if (hb) heldBalls.push(hb);
    }

    return heldBalls;
  }

  function listTargets() {
    if (!visible) return [];
    return bots;
  }

  return {
    group,
    bots,
    setVisible,
    listTargets,
    findByKey,
    startDuelWith,
    endDuelWith,
    onHitBot,
    update,
    dispose() {
      for (const b of bots) {
        poseCtrl.cancelClip(b.avatar.object);
        b.avatar.dispose?.();
      }
      bots.length = 0;
      ctx.scene.remove(group);
    },
  };
}
