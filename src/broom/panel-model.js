// Pure view-model functions for the Broom Master panel and the broom picker (no DOM).
// Every price, chance, bonus and roll boundary comes straight from shared/broom.js.
import {
  WOODS, STARTER_WOOD, woodById,
  STEPS, MAX_LEVEL, MAX_FAILS, PATIENCE_STEP, PATIENCE_MAX, stepAt,
  attemptOf, okChance, priceOf, payKindOk, RARE_KINDS,
  shownRoll, shownNeed,
  glowTier, SPEED_BONUS_PCT, ACCEL_BONUS_PCT,
} from '../../shared/broom.js';
import { kindById } from '../../shared/hunt.js';
import { money, moneyName } from '../econ/money.js';

export const GUEST_TEXT = 'Sign in and the Master will work for you';
export const WAIT_TEXT = 'Still loading your save';
export const CLOSED_TEXT = 'The Broom Master is away';
export const LOADING_TEXT = '...';
export const LAND_FIRST_TEXT = 'Land first';
export const FINISHED_TEXT = 'This broom is finished';
export const NO_DROP_TEXT = 'Cannot drop at this level';
export const IN_FLIGHT_TEXT = 'Working at the workbench...';

/** Glow tier labels indexed by glowTier(level) from shared/broom.js. */
export const GLOW_LABELS = Object.freeze([
  'No glow',
  'Faint glow',
  'Glow and soft trail',
  'Bright glow and sparkle trail',
]);

/** Natural palette per wood for the flat inline SVG mark and row accent stripe. */
export const WOOD_PALETTE = Object.freeze({
  pine: Object.freeze({ shaft: '#c78b3e', bristle: '#e4c574', accent: '#d69c4c' }),
  aspen: Object.freeze({ shaft: '#e2dfd5', bristle: '#e3be56', accent: '#dcd8cc' }),
  juniper: Object.freeze({ shaft: '#a6553c', bristle: '#8ca58b', accent: '#c46c50' }),
  sage: Object.freeze({ shaft: '#919c90', bristle: '#b8ccb3', accent: '#9fb49c' }),
  mahogany: Object.freeze({ shaft: '#7e302a', bristle: '#59423c', accent: '#b85549' }),
  bristlecone: Object.freeze({ shaft: '#d7be80', bristle: '#b2975c', accent: '#e2ca8c' }),
});

/** Small inline SVG icon of a broom tinted for a wood and its glow tier. */
export function broomIconSvg(woodId, glow = 0) {
  const c = WOOD_PALETTE[woodId] || WOOD_PALETTE.pine;
  const band = glow >= 3 ? '#fff0b3' : glow >= 2 ? '#f2cf88' : glow >= 1 ? '#d9b56c' : '#8d99a8';
  const glint = glow >= 3
    ? '<circle cx="8" cy="21" r="1.4" fill="#fff2b8"/><circle cx="15" cy="23.5" r="1.1" fill="#ffe082"/><circle cx="6.5" cy="16.5" r="1" fill="#fff2b8"/>'
    : glow >= 2
      ? '<circle cx="8" cy="21.5" r="1.2" fill="#f2cf88"/><circle cx="14.5" cy="23" r="1" fill="#f2cf88"/>'
      : glow >= 1
        ? '<circle cx="9" cy="21.5" r="1" fill="#d9b56c" opacity=".85"/>'
        : '';
  return `<svg viewBox="0 0 28 28" width="1em" height="1em" aria-hidden="true" focusable="false"><path d="M23.5 4.5L12.2 15.8" stroke="${c.shaft}" stroke-width="2.6" stroke-linecap="round"/><path d="M10.4 14.2l3.4 3.4-6.4 6.1-3.3-3.3z" fill="${c.bristle}"/><path d="M11 14.8l2.2 2.2" stroke="${band}" stroke-width="2.4" stroke-linecap="round"/>${glint}</svg>`;
}

/** Every refusal code the server can answer (spec section 5), plus client timeout. */
export const REFUSAL_CODES = Object.freeze([
  'closed',
  'wait',
  'guest',
  'rate',
  'bad_args',
  'flying',
  'not_owned',
  'owned',
  'max_level',
  'stale',
  'not_enough_silver',
  'no_finds',
  'stale_req',
  'internal',
  'timeout',
]);

const REFUSAL_BASE = Object.freeze({
  closed: 'The Broom Master is away right now.',
  wait: 'Still loading your save. Try again in a moment.',
  guest: `${GUEST_TEXT}.`,
  rate: 'Slow down a moment, then try again.',
  bad_args: 'That request did not look right. Try again.',
  flying: 'Land first before working on your broom.',
  not_owned: 'You do not own that wood yet.',
  owned: 'You already own that wood.',
  max_level: 'This broom is already finished.',
  stale: 'Your broom changed elsewhere. Nothing was charged, and the numbers are updated now.',
  not_enough_silver: `Not enough ${moneyName}.`,
  no_finds: 'Not enough finds for that.',
  stale_req: 'That request was already handled earlier, so nothing changed.',
  internal: 'Something went wrong on the server. Try again in a moment.',
  timeout: 'No answer from the Broom Master yet. Check your brooms and try again.',
});

const whole0 = (n) => (Number.isFinite(Number(n)) ? Math.max(0, Math.floor(Number(n))) : 0);
const clampInt = (n, lo, hi) => {
  const v = Number.isInteger(n) ? n : Math.floor(Number(n));
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
};

/** Format basis points (0..10000) as a percentage string with two decimals ("40.00%"). */
export function fmtBp(bp) {
  return `${shownNeed(Number(bp) || 0).toFixed(2)}%`;
}

/** Format a 0.01..100.00 roll or threshold with two decimals ("40.00"). */
export function fmtRoll(n) {
  return Number(n).toFixed(2);
}

/** Plain-English sentence for a server refusal code (or client timeout). */
export function refusalText(code, ctx = {}) {
  if (code === 'no_finds') {
    const info = typeof ctx?.kind === 'string' ? kindById(ctx.kind) : null;
    const name = info ? info.name : null;
    const hasNeed = Number.isInteger(ctx?.need) && ctx.need >= 0;
    const hasHave = Number.isInteger(ctx?.have) && ctx.have >= 0;
    if (name && hasNeed && hasHave) return `Not enough ${name} (need ${ctx.need}, you have ${ctx.have}).`;
    if (name && hasNeed) return `Not enough ${name} (need ${ctx.need}).`;
    if (name) return `Not enough ${name}.`;
    return REFUSAL_BASE.no_finds;
  }
  return REFUSAL_BASE[code] || 'Could not finish that request. Try again in a moment.';
}

/** What a level gives, read from the shared tables. */
export function levelPerks(lv) {
  const level = clampInt(lv, 0, MAX_LEVEL);
  const g = glowTier(level);
  const speedPct = SPEED_BONUS_PCT[level] ?? 0;
  const accelPct = ACCEL_BONUS_PCT[level] ?? 0;
  return {
    lv: level,
    levelText: `+${level}`,
    glowTier: g,
    glowText: GLOW_LABELS[g] || GLOW_LABELS[0],
    speedPct,
    speedText: `+${speedPct}%`,
    accelPct,
    accelText: `+${accelPct}%`,
  };
}

/** Normalize an ok:true state without inventing arithmetic. Starter wood is always owned at +0. */
export function normalizeState(state) {
  const rawOwned = state?.owned && typeof state.owned === 'object' ? state.owned : {};
  const ownedMap = new Map();
  for (const w of WOODS) {
    const entry = Object.hasOwn(rawOwned, w.id) ? rawOwned[w.id] : null;
    if (entry && typeof entry === 'object') {
      ownedMap.set(w.id, {
        lv: clampInt(entry.lv, 0, MAX_LEVEL),
        f: clampInt(entry.f, 0, MAX_FAILS),
      });
    } else if (w.id === STARTER_WOOD) {
      ownedMap.set(w.id, { lv: 0, f: 0 });
    }
  }
  const eq = typeof state?.eq === 'string' && ownedMap.has(state.eq) ? state.eq : STARTER_WOOD;
  const wb = whole0(state?.wb);
  const finds = {};
  if (state?.finds && typeof state.finds === 'object') {
    for (const [k, v] of Object.entries(state.finds)) finds[k] = whole0(v);
  }
  return { eq, ownedMap, wb, finds };
}

/** Determine the high-level panel mode from cfg and state. */
export function stateMode(cfg, state) {
  if (cfg && cfg.on === false) return 'closed';
  if (state == null) return 'loading';
  if (state.ok === true) return 'ok';
  if (state.why === 'guest') return 'guest';
  if (state.why === 'wait') return 'wait';
  return 'closed';
}

/**
 * Pick which rare find kind is selected for a rare-tier press:
 * keep the player's explicit choice if they hold enough of it; otherwise pick the rare kind they hold most of.
 */
export function pickRareKind(finds, need, preferred = null) {
  const have = (k) => whole0(finds?.[k]);
  if (typeof preferred === 'string' && RARE_KINDS.includes(preferred) && have(preferred) >= need) {
    return preferred;
  }
  let best = RARE_KINDS[0];
  let bestHave = -1;
  for (const k of RARE_KINDS) {
    const n = have(k);
    if (n > bestHave) {
      bestHave = n;
      best = k;
    }
  }
  return best;
}

/** Full chances table built straight from shared/broom.js STEPS. */
export function allChancesTable() {
  const rows = STEPS.map((s) => ({
    from: s.from,
    to: s.from + 1,
    fromText: `+${s.from}`,
    stepText: `+${s.from} to +${s.from + 1}`,
    wb: s.wb,
    wbText: money(s.wb),
    finds: s.finds,
    tier: s.tier,
    findsText: `${s.finds} ${s.tier}`,
    okBp: s.ok,
    okText: fmtBp(s.ok),
    dropOnFailBp: s.drop,
    dropText: s.drop > 0 ? `${fmtBp(s.drop)} of misses` : 'Never',
  }));
  const stepPct = shownNeed(PATIENCE_STEP).toFixed(2);
  const maxPct = shownNeed(PATIENCE_MAX).toFixed(2);
  const patienceNote = `Each miss in a row at the same level adds +${stepPct}% to goes up (up to +${maxPct}% after ${MAX_FAILS} misses). A broom is never destroyed and never drops more than one level.`;
  return { rows, patienceNote };
}

/** Format an action result (buy, equip, up, or refusal) into display strings and an aria-live announcement. */
export function formatResult(res) {
  if (!res || typeof res !== 'object') return null;
  if (!res.ok) {
    const msg = refusalText(res.code, res);
    return {
      ok: false,
      act: res.act || null,
      outcome: 'error',
      headline: msg,
      roll1: null,
      roll2: null,
      detailLines: [],
      announcement: msg,
    };
  }
  const wood = woodById(res.wood);
  const woodName = wood ? wood.name : String(res.wood || 'Broom');
  if (res.act === 'buy') {
    const headline = `Bought ${woodName}.`;
    return { ok: true, act: 'buy', outcome: 'buy', wood: res.wood, headline, roll1: null, roll2: null, detailLines: [], announcement: headline };
  }
  if (res.act === 'equip') {
    const headline = `Now riding ${woodName}.`;
    return { ok: true, act: 'equip', outcome: 'equip', wood: res.wood, headline, roll1: null, roll2: null, detailLines: [], announcement: headline };
  }
  if (res.act === 'up') {
    const outcome = res.outcome === 'up' || res.outcome === 'drop' ? res.outcome : 'stay';
    const headline = outcome === 'up'
      ? `${woodName} went up from +${res.from} to +${res.to}.`
      : outcome === 'drop'
        ? `${woodName} dropped from +${res.from} to +${res.to}.`
        : `${woodName} stayed at +${res.to}.`;
    const hasRoll1 = Number.isInteger(res.need) && Number.isInteger(res.r1);
    const roll1 = hasRoll1
      ? `Needed ${fmtRoll(shownNeed(res.need))} or less, rolled ${fmtRoll(shownRoll(res.r1))}`
      : null;
    const hasDropRoll = outcome !== 'up' && Number.isInteger(res.drop) && res.drop > 0 && Number.isInteger(res.r2);
    const roll2 = hasDropRoll
      ? `Drop check: needed ${fmtRoll(shownNeed(res.drop))} or less, rolled ${fmtRoll(shownRoll(res.r2))}`
      : null;
    const detailLines = [roll1, roll2].filter(Boolean);
    const announcement = detailLines.length ? `${headline} ${detailLines.join('. ')}.` : headline;
    return {
      ok: true,
      act: 'up',
      outcome,
      wood: res.wood,
      from: res.from,
      to: res.to,
      headline,
      roll1,
      roll2,
      detailLines,
      announcement,
    };
  }
  return null;
}

/** Pure model for the owned-broom picker (used inside the panel and later in the Bag). */
export function buildPickerModel({ cfg = { on: true }, state = null, flying = false, inFlight = false } = {}) {
  const mode = stateMode(cfg, state);
  if (mode === 'loading') return { mode, message: LOADING_TEXT, items: [] };
  if (mode === 'wait') return { mode, message: WAIT_TEXT, items: [] };
  if (mode === 'closed') return { mode, message: CLOSED_TEXT, items: [] };
  if (mode === 'guest') {
    const starter = woodById(STARTER_WOOD);
    return {
      mode,
      message: GUEST_TEXT,
      items: [{
        id: starter.id,
        name: starter.name,
        lv: 0,
        levelText: '+0',
        glowTier: glowTier(0),
        riding: true,
        disabled: true,
        reason: GUEST_TEXT,
      }],
    };
  }
  const norm = normalizeState(state);
  const items = [];
  for (const w of WOODS) {
    const owned = norm.ownedMap.get(w.id);
    if (!owned) continue;
    const riding = norm.eq === w.id;
    let disabled = false;
    let reason = null;
    if (inFlight) { disabled = true; reason = IN_FLIGHT_TEXT; }
    else if (!riding && flying) { disabled = true; reason = LAND_FIRST_TEXT; }
    items.push({
      id: w.id,
      name: w.name,
      lv: owned.lv,
      levelText: `+${owned.lv}`,
      glowTier: glowTier(owned.lv),
      riding,
      disabled,
      reason,
    });
  }
  return {
    mode: 'ok',
    eq: norm.eq,
    flying: !!flying,
    inFlight: !!inFlight,
    note: flying ? LAND_FIRST_TEXT : null,
    items,
  };
}

/** Pure model for the full Broom Master panel. */
export function buildPanelModel({
  cfg = { on: true },
  state = null,
  flying = false,
  selectedWood = null,
  chosenRareKind = null,
  inFlight = false,
  lastResult = null,
  showTable = false,
} = {}) {
  const mode = stateMode(cfg, state);
  if (mode === 'loading') return { mode, message: LOADING_TEXT };
  if (mode === 'wait') return { mode, message: WAIT_TEXT };
  if (mode === 'closed') return { mode, message: CLOSED_TEXT };

  const isGuest = mode === 'guest';
  const norm = isGuest ? null : normalizeState(state);
  const eq = isGuest ? STARTER_WOOD : norm.eq;
  const wb = isGuest ? null : norm.wb;
  const wbText = isGuest ? null : money(wb);
  const finds = isGuest ? {} : norm.finds;
  const activeWood = woodById(selectedWood) || woodById(eq) || WOODS[0];
  const activeId = activeWood.id;

  const woods = WOODS.map((w) => {
    const ownedEntry = isGuest
      ? (w.id === STARTER_WOOD ? { lv: 0, f: 0 } : null)
      : (norm.ownedMap.get(w.id) || null);
    const owned = !!ownedEntry;
    const lv = owned ? ownedEntry.lv : null;
    const f = owned ? ownedEntry.f : 0;
    const commonKind = kindById(w.common);
    let buy = null;
    if (!owned) {
      const p = priceOf(w.id);
      const buyInfo = p ? kindById(p.kind) : null;
      const buyKindName = buyInfo ? buyInfo.name : (p?.kind || '');
      const have = isGuest ? null : whole0(finds[p.kind]);
      const enoughWb = !isGuest && wb >= p.wb;
      const enoughFinds = !isGuest && have >= p.finds;
      let disabled = false;
      let reason = null;
      if (isGuest) {
        disabled = true;
        reason = GUEST_TEXT;
      } else if (inFlight) {
        disabled = true;
        reason = IN_FLIGHT_TEXT;
      } else if (flying) {
        disabled = true;
        reason = LAND_FIRST_TEXT;
      } else if (!enoughWb && !enoughFinds) {
        disabled = true;
        reason = `Not enough ${moneyName} or ${buyKindName}`;
      } else if (!enoughWb) {
        disabled = true;
        reason = `Not enough ${moneyName}`;
      } else if (!enoughFinds) {
        disabled = true;
        reason = `Not enough ${buyKindName}`;
      }
      buy = {
        wb: p.wb,
        wbText: money(p.wb),
        kind: p.kind,
        kindName: buyKindName,
        finds: p.finds,
        have,
        haveText: isGuest ? null : `You have ${have}`,
        enoughWb,
        enoughFinds,
        showButton: !isGuest,
        disabled,
        reason,
        guestText: isGuest ? GUEST_TEXT : null,
      };
    }
    return {
      id: w.id,
      name: w.name,
      starter: !!w.starter,
      commonKind: w.common,
      commonKindName: commonKind ? commonKind.name : w.common,
      owned,
      lv,
      f,
      levelText: owned ? `+${lv}` : null,
      glowTier: owned ? glowTier(lv) : 0,
      riding: owned && w.id === eq,
      selected: w.id === activeId,
      buy,
    };
  });

  const sel = woods.find((w) => w.id === activeId) || woods[0];
  const perks = levelPerks(sel.owned ? sel.lv : 0);
  const nextPerks = sel.owned && sel.lv < MAX_LEVEL ? levelPerks(sel.lv + 1) : null;

  const maxCommonStep = STEPS.filter((s) => s.tier === 'common').at(-1)?.from ?? 0;

  let bench;
  if (!sel.owned) {
    bench = {
      kind: 'unowned',
      wood: sel,
      perks,
      nextPerks: null,
      buy: sel.buy,
      commonNote: `Presses from +0 to +${maxCommonStep} use ${sel.commonKindName}.`,
    };
  } else if (sel.lv >= MAX_LEVEL) {
    bench = {
      kind: 'max',
      wood: sel,
      perks,
      nextPerks: null,
      finishedText: FINISHED_TEXT,
    };
  } else {
    const attempt = attemptOf(sel.id, sel.lv, sel.f);
    const step = stepAt(sel.lv);
    const okBp = okChance(sel.lv, sel.f);
    const canDrop = attempt.dropOnFail > 0;
    const chances = [
      { id: 'up', label: 'Goes up', bp: okBp, pct: fmtBp(okBp) },
      { id: 'stay', label: 'Stays', bp: attempt.stayBp, pct: fmtBp(attempt.stayBp) },
    ];
    if (canDrop) {
      chances.push({ id: 'drop', label: 'Drops one level', bp: attempt.dropBp, pct: fmtBp(attempt.dropBp) });
    }
    const patienceBp = okBp - step.ok;
    const patienceText = sel.f > 0 && patienceBp > 0
      ? `+${shownNeed(patienceBp).toFixed(2)} from ${sel.f} ${sel.f === 1 ? 'miss' : 'misses'}`
      : null;

    const enoughWb = !isGuest && wb >= attempt.wb;
    let payKind;
    let payKindName;
    let payHave;
    let enoughFinds;
    let rareOptions = null;

    if (attempt.tier === 'rare') {
      payKind = isGuest
        ? RARE_KINDS[0]
        : pickRareKind(finds, attempt.finds, payKindOk(sel.id, sel.lv, chosenRareKind) ? chosenRareKind : null);
      const chosenInfo = kindById(payKind);
      payKindName = chosenInfo ? chosenInfo.name : payKind;
      payHave = isGuest ? null : whole0(finds[payKind]);
      enoughFinds = !isGuest && payHave >= attempt.finds;
      rareOptions = RARE_KINDS.map((k) => {
        const info = kindById(k);
        const h = isGuest ? null : whole0(finds[k]);
        const ok = !isGuest && h >= attempt.finds;
        return {
          id: k,
          name: info ? info.name : k,
          have: h,
          need: attempt.finds,
          enough: ok,
          disabled: isGuest || !ok,
          selected: !isGuest && k === payKind,
        };
      });
    } else {
      payKind = attempt.kind;
      const info = kindById(payKind);
      payKindName = info ? info.name : payKind;
      payHave = isGuest ? null : whole0(finds[payKind]);
      enoughFinds = !isGuest && payHave >= attempt.finds;
    }

    let disabled = false;
    let reason = null;
    if (isGuest) {
      disabled = true;
      reason = GUEST_TEXT;
    } else if (inFlight) {
      disabled = true;
      reason = IN_FLIGHT_TEXT;
    } else if (flying) {
      disabled = true;
      reason = LAND_FIRST_TEXT;
    } else if (!enoughWb && !enoughFinds) {
      disabled = true;
      reason = attempt.tier === 'rare'
        ? `Not enough ${moneyName} or rare finds`
        : `Not enough ${moneyName} or ${payKindName}`;
    } else if (!enoughWb) {
      disabled = true;
      reason = `Not enough ${moneyName}`;
    } else if (!enoughFinds) {
      disabled = true;
      reason = attempt.tier === 'rare'
        ? `Not enough rare finds (need ${attempt.finds} of one kind)`
        : `Not enough ${payKindName}`;
    }

    bench = {
      kind: 'upgrade',
      wood: sel,
      perks,
      nextPerks,
      nextLevelText: `+${sel.lv + 1}`,
      wb: attempt.wb,
      wbText: money(attempt.wb),
      enoughWb,
      tier: attempt.tier,
      findsNeed: attempt.finds,
      payKind,
      payKindName,
      payHave,
      payHaveText: isGuest ? null : `You have ${payHave}`,
      enoughFinds,
      rareOptions,
      canDrop,
      chances,
      noDropText: canDrop ? null : NO_DROP_TEXT,
      patienceBp,
      patienceText,
      showButton: !isGuest,
      guestText: isGuest ? GUEST_TEXT : null,
      disabled,
      reason,
      actionLabel: `Upgrade to +${sel.lv + 1}`,
    };
  }

  return {
    mode,
    isGuest,
    guestBanner: isGuest ? GUEST_TEXT : null,
    eq,
    wb,
    wbText,
    flying: !!flying,
    inFlight: !!inFlight,
    woods,
    bench,
    result: formatResult(lastResult),
    showTable: !!showTable,
    table: showTable ? allChancesTable() : null,
  };
}
