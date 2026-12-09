// Standalone dev harness for the Broom Master panel (never part of the production build).
// URL params:
//   ?case=fresh|mid|top|max|poor|nofinds|guest|wait|closed|result-up|result-stay|result-drop
//   &next=up|stay|drop   (outcome returned by the fake client after 300 ms on interactive + presses)
//   &flying=1            (simulate flying to inspect "Land first")
//   &table=1             (open "All chances" automatically)
import '../broom.css';
import {
  STARTER_WOOD, MAX_LEVEL, MAX_FAILS,
  attemptOf, priceOf, payKindOk, resolveAttempt, woodById,
} from '../../../shared/broom.js';
import { createBroomPanel } from '../panel.js';

const params = new URLSearchParams(location.search);
const caseName = params.get('case') || 'mid';
const nextParam = params.get('next') || 'up';
const startFlying = params.get('flying') === '1';
const openTable = params.get('table') === '1';

function clone(obj) {
  return obj == null ? obj : JSON.parse(JSON.stringify(obj));
}

function buildInitial(name) {
  switch (name) {
    case 'fresh':
      return {
        cfg: { on: true },
        state: {
          ok: true,
          eq: 'pine',
          owned: {},
          wb: 120,
          finds: { cone: 4, leaf: 3, pebble: 1, crane: 0 },
        },
      };
    case 'mid':
      return {
        cfg: { on: true },
        state: {
          ok: true,
          eq: 'juniper',
          owned: {
            pine: { lv: 3, f: 0 },
            aspen: { lv: 4, f: 1 },
            juniper: { lv: 6, f: 3 },
          },
          wb: 640,
          finds: {
            cone: 18, leaf: 15, pebble: 20, crane: 14,
            feather: 1, lens: 4, compass: 3, postcard: 0,
          },
        },
      };
    case 'top':
      return {
        cfg: { on: true },
        state: {
          ok: true,
          eq: 'mahogany',
          owned: {
            pine: { lv: 4, f: 0 },
            mahogany: { lv: 8, f: 1 },
            bristlecone: { lv: 2, f: 0 },
          },
          wb: 1120,
          finds: {
            cone: 9, leaf: 8, pebble: 6, crane: 5,
            feather: 1, lens: 5, compass: 3, postcard: 0,
          },
        },
      };
    case 'max':
      return {
        cfg: { on: true },
        state: {
          ok: true,
          eq: 'bristlecone',
          owned: {
            pine: { lv: 5, f: 0 },
            aspen: { lv: 7, f: 2 },
            bristlecone: { lv: MAX_LEVEL, f: 0 },
          },
          wb: 2450,
          finds: {
            cone: 12, leaf: 10, pebble: 15, crane: 10,
            feather: 3, lens: 4, compass: 2, postcard: 2,
          },
        },
      };
    case 'poor':
      return {
        cfg: { on: true },
        state: {
          ok: true,
          eq: 'aspen',
          owned: { pine: { lv: 2, f: 0 }, aspen: { lv: 5, f: 2 } },
          wb: 35,
          finds: { cone: 10, leaf: 16, pebble: 12, crane: 8, lens: 3 },
        },
      };
    case 'nofinds':
      return {
        cfg: { on: true },
        state: {
          ok: true,
          eq: 'aspen',
          owned: { pine: { lv: 2, f: 0 }, aspen: { lv: 5, f: 0 } },
          wb: 520,
          finds: { cone: 1, leaf: 2, pebble: 0, crane: 0 },
        },
      };
    case 'guest':
      return { cfg: { on: true }, state: { ok: false, why: 'guest' } };
    case 'wait':
      return { cfg: { on: true }, state: { ok: false, why: 'wait' } };
    case 'closed':
      return { cfg: { on: false }, state: { ok: false, why: 'closed' } };
    case 'result-up':
      return {
        cfg: { on: true },
        state: {
          ok: true,
          eq: 'juniper',
          owned: { pine: { lv: 3, f: 0 }, aspen: { lv: 4, f: 0 }, juniper: { lv: 6, f: 2 } },
          wb: 620,
          finds: { cone: 10, leaf: 12, pebble: 14, lens: 4, compass: 2 },
        },
        seedOutcome: 'up',
      };
    case 'result-stay':
      return {
        cfg: { on: true },
        state: {
          ok: true,
          eq: 'juniper',
          owned: { pine: { lv: 3, f: 0 }, juniper: { lv: 7, f: 0 } },
          wb: 620,
          finds: { cone: 10, pebble: 14, lens: 4, compass: 2 },
        },
        seedOutcome: 'stay',
      };
    case 'result-drop':
      return {
        cfg: { on: true },
        state: {
          ok: true,
          eq: 'mahogany',
          owned: { pine: { lv: 4, f: 0 }, mahogany: { lv: 8, f: 0 } },
          wb: 860,
          finds: { cone: 10, lens: 4, compass: 4 },
        },
        seedOutcome: 'drop',
      };
    default:
      return buildInitial('mid');
  }
}

function rollsForOutcome(attempt, wantOutcome) {
  const need = attempt.ok;
  const drop = attempt.dropOnFail;
  if (wantOutcome === 'up' || need >= 10000) {
    return { r1: Math.max(0, Math.min(need - 1, Math.floor(need * 0.62))), r2: 4200 };
  }
  const r1 = Math.min(9999, Math.max(need, Math.min(9999, need + 2127)));
  if (wantOutcome === 'drop' && drop > 0) {
    return { r1, r2: Math.max(0, Math.min(drop - 1, Math.floor(drop * 0.37))) };
  }
  const r2 = drop > 0 ? Math.min(9999, Math.max(drop, Math.floor(drop + (10000 - drop) * 0.72))) : 5100;
  return { r1, r2 };
}

function createFakeClient(initial) {
  const listeners = { state: new Set(), cfg: new Set() };
  let isFlying = startFlying;
  let nextOutcome = nextParam;
  let upDelayMs = 300;

  const client = {
    cfg: clone(initial.cfg),
    state: clone(initial.state),
    flying: () => isFlying,
    on(ev, fn) {
      listeners[ev]?.add(fn);
      return () => listeners[ev]?.delete(fn);
    },
    hello() {
      // Dev harness keeps current state; hello calls are counted for inspection.
      client.helloCalls += 1;
    },
    helloCalls: 0,
    setNextOutcome(o) { nextOutcome = o; },
    setUpDelay(ms) { upDelayMs = ms; },
    setFlying(v) {
      isFlying = !!v;
      emit('state');
    },
    buy(wood) {
      return new Promise((resolve) => {
        setTimeout(() => {
          if (!client.cfg.on || !client.state?.ok) {
            resolve({ ok: false, code: client.state?.why || 'closed' });
            return;
          }
          if (isFlying) { resolve({ ok: false, code: 'flying' }); return; }
          const w = woodById(wood);
          const p = priceOf(wood);
          if (!w || !p) { resolve({ ok: false, code: 'bad_args' }); return; }
          if (client.state.owned[wood]) { resolve({ ok: false, code: 'owned' }); return; }
          if (client.state.wb < p.wb) { resolve({ ok: false, code: 'not_enough_silver' }); return; }
          const have = client.state.finds[p.kind] || 0;
          if (have < p.finds) {
            resolve({ ok: false, code: 'no_finds', kind: p.kind, need: p.finds, have });
            return;
          }
          const next = clone(client.state);
          next.wb -= p.wb;
          next.finds[p.kind] = have - p.finds;
          next.owned[wood] = { lv: 0, f: 0 };
          client.state = next;
          emit('state');
          resolve({ ok: true, act: 'buy', wood });
        }, 120);
      });
    },
    equip(wood) {
      return new Promise((resolve) => {
        setTimeout(() => {
          if (!client.cfg.on || !client.state?.ok) {
            resolve({ ok: false, code: client.state?.why || 'closed' });
            return;
          }
          if (isFlying) { resolve({ ok: false, code: 'flying' }); return; }
          if (wood !== STARTER_WOOD && !client.state.owned[wood]) {
            resolve({ ok: false, code: 'not_owned' });
            return;
          }
          const next = clone(client.state);
          next.eq = wood;
          client.state = next;
          emit('state');
          resolve({ ok: true, act: 'equip', wood });
        }, 80);
      });
    },
    up(wood, kind) {
      return new Promise((resolve) => {
        const run = () => {
          if (!client.cfg.on || !client.state?.ok) {
            resolve({ ok: false, code: client.state?.why || 'closed' });
            return;
          }
          if (isFlying) { resolve({ ok: false, code: 'flying' }); return; }
          const owned = client.state.owned[wood] || (wood === STARTER_WOOD ? { lv: 0, f: 0 } : null);
          if (!owned) { resolve({ ok: false, code: 'not_owned' }); return; }
          if (owned.lv >= MAX_LEVEL) { resolve({ ok: false, code: 'max_level' }); return; }
          const attempt = attemptOf(wood, owned.lv, owned.f);
          if (!attempt || !payKindOk(wood, owned.lv, kind)) {
            resolve({ ok: false, code: 'bad_args' });
            return;
          }
          if (client.state.wb < attempt.wb) {
            resolve({ ok: false, code: 'not_enough_silver' });
            return;
          }
          const have = client.state.finds[kind] || 0;
          if (have < attempt.finds) {
            resolve({ ok: false, code: 'no_finds', kind, need: attempt.finds, have });
            return;
          }
          const { r1, r2 } = rollsForOutcome(attempt, nextOutcome);
          const resolved = resolveAttempt(owned.lv, owned.f, r1, r2);
          const next = clone(client.state);
          next.wb -= attempt.wb;
          next.finds[kind] = have - attempt.finds;
          next.owned[wood] = { lv: resolved.level, f: Math.min(MAX_FAILS, resolved.fails) };
          client.state = next;
          emit('state');
          resolve({
            ok: true,
            act: 'up',
            wood,
            from: owned.lv,
            to: resolved.level,
            outcome: resolved.outcome,
            r1,
            need: attempt.ok,
            r2,
            drop: attempt.dropOnFail,
            kind,
          });
        };
        if (upDelayMs <= 0) run();
        else setTimeout(run, upDelayMs);
      });
    },
  };

  function emit(ev) {
    for (const fn of [...(listeners[ev] || [])]) fn();
  }

  return client;
}

const initial = buildInitial(caseName);
const client = createFakeClient(initial);
const root = document.getElementById('dev-root');
const panel = createBroomPanel({ root, client, layers: null });
panel.open();

if (initial.seedOutcome) {
  client.setNextOutcome(initial.seedOutcome);
  client.setUpDelay(0);
  root.querySelector('.broom-plus-btn')?.click();
  client.setUpDelay(300);
  client.setNextOutcome(nextParam);
}

if (openTable) {
  root.querySelector('.broom-link')?.click();
}

window.__broomDev = { client, panel, caseName };
