// Shared class mini-game constants, SVG allow-list, and pure deterministic simulation evaluators.
// Plain ES module with zero DOM dependencies and zero answer keys, imported by server/year/** and lazily by
// src/year/academics/class-game/** ONLY when VITE_CLASS_GAMES=1.

export const CLASS_GAME_TYPES = Object.freeze(['quiz', 'sort', 'diagram', 'sim']);
export const CLASS_STEPS_PER_SESSION = 3;
export const CLASS_MAX_WRONG_ATTEMPTS = 3;
export const CLASS_CHALLENGE_TIMEOUT_MS = 15 * 60 * 1000; // 15 min generous window for a 2–4 min lesson
export const CLASS_MIN_SUBMIT_GAP_MS = 600;               // server rate-guard against automated brute-force

export const SVG_VIEWBOX_RE = /^\d{1,4}\s+\d{1,4}\s+\d{1,4}\s+\d{1,4}$/;
export const SVG_ALLOWED_TAGS = Object.freeze([
  'rect', 'circle', 'ellipse', 'line', 'path', 'polygon', 'polyline', 'text',
]);
const SVG_TAG_SET = new Set(SVG_ALLOWED_TAGS);

export const SVG_ALLOWED_ATTRS = Object.freeze([
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry',
  'width', 'height', 'd', 'points', 'fill', 'stroke', 'strokeWidth',
  'strokeDasharray', 'opacity', 'fontSize', 'fontWeight', 'textAnchor',
]);
const SVG_ATTR_SET = new Set(SVG_ALLOWED_ATTRS);
const SAFE_COLOR_RE = /^(?:none|transparent|currentColor|#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/;
const SAFE_PATH_RE = /^[0-9eE.,+\-\sMmLlHhVvCcSsQqTtAaZz]+$/;
const SAFE_POINTS_RE = /^[0-9.,+\-\s]+$/;
const SAFE_DASH_RE = /^[0-9.,\s]+$/;

export function isSafeSvgShape(shape) {
  if (!shape || typeof shape !== 'object' || Array.isArray(shape)) return false;
  if (typeof shape.tag !== 'string' || !SVG_TAG_SET.has(shape.tag)) return false;
  for (const [k, v] of Object.entries(shape)) {
    if (k === 'tag') continue;
    if (k === 'text') {
      if (shape.tag !== 'text' || typeof v !== 'string' || v.length > 80) return false;
      continue;
    }
    if (!SVG_ATTR_SET.has(k)) return false;
    if (k === 'fill' || k === 'stroke') {
      if (typeof v !== 'string' || !SAFE_COLOR_RE.test(v)) return false;
    } else if (k === 'd') {
      if (typeof v !== 'string' || v.length > 800 || !SAFE_PATH_RE.test(v)) return false;
    } else if (k === 'points') {
      if (typeof v !== 'string' || v.length > 500 || !SAFE_POINTS_RE.test(v)) return false;
    } else if (k === 'strokeDasharray') {
      if (typeof v !== 'string' || v.length > 40 || !SAFE_DASH_RE.test(v)) return false;
    } else if (k === 'textAnchor') {
      if (v !== 'start' && v !== 'middle' && v !== 'end') return false;
    } else if (k === 'fontWeight') {
      if (v !== 'normal' && v !== 'bold' && v !== '600' && v !== '700' && v !== 600 && v !== 700) return false;
    } else {
      if (typeof v !== 'number' || !Number.isFinite(v)) return false;
    }
  }
  return true;
}

export function parseViewBox(vb) {
  if (typeof vb !== 'string' || !SVG_VIEWBOX_RE.test(vb.trim())) return null;
  const parts = vb.trim().split(/\s+/).map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [x, y, w, h] = parts;
  if (w < 80 || h < 80 || w > 1200 || h > 1200) return null;
  return { x, y, w, h };
}

function roundTo(n, decimals = 2) {
  const f = Math.pow(10, decimals);
  return Math.round((Number(n) + Number.EPSILON) * f) / f;
}

function fmt(n, decimals = 2, unit = '') {
  const v = Number.isFinite(n) ? n : 0;
  const s = decimals > 0 ? v.toFixed(decimals).replace(/\.?0+$/, '') : String(Math.round(v));
  if (!unit) return s;
  if (unit === '$') return v < 0 ? `-$${Math.abs(v).toFixed(decimals).replace(/\.?0+$/, '')}` : `$${s}`;
  if (unit === '%') return `${s}%`;
  return `${s} ${unit}`;
}

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function makeMetric(id, label, value, { unit = '', decimals = 2, gaugeMax = null } = {}) {
  const v = roundTo(value, decimals);
  const pct = gaugeMax && gaugeMax > 0 ? Math.max(0, Math.min(100, (v / gaugeMax) * 100)) : null;
  return { id, label, value: v, unit, display: fmt(v, decimals, unit), pct };
}

/**
 * Pure deterministic simulation evaluators shared between server grading and client live readouts.
 * Every evaluator returns `{ metrics: [{ id, label, value, unit, display, pct }], values: { [id]: number } }`.
 */
export const SIM_FORMULAS = Object.freeze({
  /** Dilution / mixing: C1 * V1 = C2 * (V1 + Vw). Controls: `stock`, `water`. */
  dilution(values, params = {}) {
    const cStock = num(params.cStock, 1.0);
    const stockUnit = typeof params.stockUnit === 'string' ? params.stockUnit : 'M';
    const volUnit = typeof params.volUnit === 'string' ? params.volUnit : 'mL';
    const maxVol = num(params.maxVol, 1000);
    const stock = Math.max(0, num(values?.stock, 0));
    const water = Math.max(0, num(values?.water, 0));
    const totalVol = stock + water;
    const concentration = totalVol > 0 ? (cStock * stock) / totalVol : 0;
    const metrics = [
      makeMetric('totalVol', 'Total Volume', totalVol, { unit: volUnit, decimals: 1, gaugeMax: maxVol }),
      makeMetric('concentration', 'Final Concentration', concentration, { unit: stockUnit, decimals: 3, gaugeMax: cStock }),
    ];
    return packMetrics(metrics);
  },

  /** Budget allocation across named categories. Controls match `params.categories[].id`. */
  budget(values, params = {}) {
    const totalBudget = Math.max(1, num(params.totalBudget, 1000));
    const unit = typeof params.unit === 'string' ? params.unit : '$';
    const cats = Array.isArray(params.categories) ? params.categories : [];
    let spent = 0;
    const catVals = [];
    for (const c of cats) {
      const v = Math.max(0, num(values?.[c.id], 0));
      spent += v;
      catVals.push({ id: c.id, label: c.label || c.id, v });
    }
    const remaining = totalBudget - spent;
    const metrics = [
      makeMetric('spent', 'Total Allocated', spent, { unit, decimals: 0, gaugeMax: totalBudget }),
      makeMetric('remaining', 'Remaining Balance', remaining, { unit, decimals: 0 }),
    ];
    for (const c of catVals) {
      const share = (c.v / totalBudget) * 100;
      metrics.push(makeMetric(`pct_${c.id}`, `${c.label} Share`, share, { unit: '%', decimals: 1, gaugeMax: 100 }));
    }
    return packMetrics(metrics);
  },

  /** Linear supply & demand market equilibrium. Controls: `price` (and optional `tax`). */
  equilibrium(values, params = {}) {
    const aS = num(params.supplyIntercept, 0);
    const bS = num(params.supplySlope, 2);
    const aD = num(params.demandIntercept, 100);
    const bD = num(params.demandSlope, 2);
    const unit = typeof params.unit === 'string' ? params.unit : 'units';
    const priceUnit = typeof params.priceUnit === 'string' ? params.priceUnit : '$';
    const price = Math.max(0, num(values?.price, 0));
    const tax = Math.max(0, num(values?.tax, 0));
    const qs = Math.max(0, aS + bS * (price - tax));
    const qd = Math.max(0, aD - bD * price);
    const gap = qs - qd;
    const traded = Math.min(qs, qd);
    const revenue = price * traded;
    const maxQ = Math.max(aD, aS + bS * num(params.maxPrice, 50), 10);
    const metrics = [
      makeMetric('qd', 'Quantity Demanded', qd, { unit, decimals: 1, gaugeMax: maxQ }),
      makeMetric('qs', 'Quantity Supplied', qs, { unit, decimals: 1, gaugeMax: maxQ }),
      makeMetric('gap', 'Surplus (+) / Shortage (-)', gap, { unit, decimals: 1 }),
      makeMetric('revenue', 'Market Revenue', revenue, { unit: priceUnit, decimals: 0 }),
    ];
    return packMetrics(metrics);
  },

  /** Clinical dosing & IV infusion rates. Modes: `drip`, `weight`, `infusion`. */
  dosage(values, params = {}) {
    const mode = params.mode || 'drip';
    if (mode === 'weight') {
      const weightKg = Math.max(1, num(params.weightKg, 70));
      const conc = Math.max(0.01, num(params.stockConcMgPerMl, 10));
      const doseUnit = typeof params.doseUnit === 'string' ? params.doseUnit : 'mg';
      const volumeMl = Math.max(0, num(values?.volumeMl, 0));
      const dosesPerDay = Math.max(1, num(values?.dosesPerDay, num(params.dosesPerDay, 1)));
      const singleDose = volumeMl * conc;
      const perKg = singleDose / weightKg;
      const dailyDose = singleDose * dosesPerDay;
      return packMetrics([
        makeMetric('singleDose', 'Single Dose', singleDose, { unit: doseUnit, decimals: 1 }),
        makeMetric('perKg', 'Dose per kg', perKg, { unit: `${doseUnit}/kg`, decimals: 2 }),
        makeMetric('dailyDose', 'Total Daily Dose', dailyDose, { unit: doseUnit, decimals: 1 }),
      ]);
    }
    if (mode === 'infusion') {
      const conc = Math.max(0.01, num(params.stockConcMgPerMl, 1));
      const rateMlHr = Math.max(0, num(values?.rateMlHr, 0));
      const hours = Math.max(0.25, num(values?.hours, num(params.hours, 1)));
      const totalMl = rateMlHr * hours;
      const totalMg = totalMl * conc;
      return packMetrics([
        makeMetric('rateMlHr', 'Pump Rate', rateMlHr, { unit: 'mL/hr', decimals: 1 }),
        makeMetric('totalMl', 'Total Volume', totalMl, { unit: 'mL', decimals: 1 }),
        makeMetric('totalMg', 'Total Drug Delivered', totalMg, { unit: 'mg', decimals: 1 }),
      ]);
    }
    // default 'drip': manual IV gravity tubing drop rate
    const dropFactor = Math.max(1, num(params.dropFactor, 20));
    const volumeMl = Math.max(0, num(values?.volumeMl, num(params.volumeMl, 500)));
    const minutes = Math.max(1, num(values?.minutes, num(params.minutes, 60)));
    const gttPerMin = (volumeMl * dropFactor) / minutes;
    const mlPerHr = (volumeMl / minutes) * 60;
    return packMetrics([
      makeMetric('gttPerMin', 'Drip Rate', gttPerMin, { unit: 'gtt/min', decimals: 1 }),
      makeMetric('mlPerHr', 'Hourly Rate', mlPerHr, { unit: 'mL/hr', decimals: 1 }),
      makeMetric('volumeMl', 'Total Volume', volumeMl, { unit: 'mL', decimals: 0 }),
    ]);
  },

  /** Ohm's law & electrical power: I = V / R, P = V * I. Controls: `voltage` (V), `resistance` (Ω). */
  ohms(values, params = {}) {
    const voltage = Math.max(0, num(values?.voltage, num(params.voltage, 5)));
    const resistance = Math.max(0.1, num(values?.resistance, num(params.resistance, 100)));
    const currentA = voltage / resistance;
    const currentMa = currentA * 1000;
    const powerW = voltage * currentA;
    const powerMw = powerW * 1000;
    return packMetrics([
      makeMetric('currentMa', 'Current', currentMa, { unit: 'mA', decimals: 1, gaugeMax: num(params.maxMa, 200) }),
      makeMetric('currentA', 'Current (A)', currentA, { unit: 'A', decimals: 3 }),
      makeMetric('powerW', 'Power', powerW, { unit: 'W', decimals: 3 }),
      makeMetric('powerMw', 'Power (mW)', powerMw, { unit: 'mW', decimals: 1 }),
    ]);
  },

  /** Binary bit switches (`b7`..`b0` or `b3`..`b0`, values 0 or 1). */
  binary(values, params = {}) {
    const bits = Math.max(2, Math.min(8, Math.floor(num(params.bits, 8))));
    let decimal = 0;
    let ones = 0;
    for (let i = 0; i < bits; i++) {
      const bit = num(values?.[`b${i}`], 0) >= 0.5 ? 1 : 0;
      if (bit) {
        decimal += (1 << i);
        ones++;
      }
    }
    const maxVal = (1 << bits) - 1;
    const parity = ones % 2;
    const metrics = [
      makeMetric('decimal', 'Decimal Value', decimal, { decimals: 0, gaugeMax: maxVal }),
      {
        id: 'hex',
        label: 'Hexadecimal',
        value: decimal,
        unit: '',
        display: '0x' + decimal.toString(16).toUpperCase().padStart(Math.ceil(bits / 4), '0'),
        pct: null,
      },
      makeMetric('ones', '1-Bits Count', ones, { decimals: 0, gaugeMax: bits }),
      makeMetric('parity', 'Parity (0=even, 1=odd)', parity, { decimals: 0 }),
    ];
    return packMetrics(metrics);
  },

  /** Statistical sampling: Standard Error = sigma / sqrt(n), Margin of Error = z * SE, z-score. */
  stats(values, params = {}) {
    const sigma = Math.max(0.01, num(values?.sigma, num(params.sigma, 15)));
    const z = Math.max(0.1, num(params.z, 1.96));
    const mu0 = num(params.mu0, 0);
    const xBar = num(values?.xBar, num(params.xBar, mu0));
    const n = Math.max(1, Math.floor(num(values?.n, num(params.n, 25))));
    const se = sigma / Math.sqrt(n);
    const moe = z * se;
    const zScore = se > 0 ? (xBar - mu0) / se : 0;
    const unit = typeof params.unit === 'string' ? params.unit : '';
    const metrics = [
      makeMetric('se', 'Standard Error (SE)', se, { unit, decimals: 2 }),
      makeMetric('moe', 'Margin of Error', moe, { unit, decimals: 2 }),
    ];
    if (params.showZScore) {
      metrics.push(makeMetric('zScore', 'z-Statistic', zScore, { decimals: 2 }));
    }
    return packMetrics(metrics);
  },

  /** Exponential half-life decay / radiometric dating: N = N0 * (0.5)^(t / T_half). */
  decay(values, params = {}) {
    const initial = Math.max(1, num(params.initial, 100));
    const halfLife = Math.max(0.001, num(params.halfLife, 1));
    const unit = typeof params.unit === 'string' ? params.unit : '%';
    const halfLives = values?.halfLives != null
      ? Math.max(0, num(values.halfLives, 0))
      : Math.max(0, num(values?.elapsed, 0)) / halfLife;
    const remaining = initial * Math.pow(0.5, halfLives);
    const decayed = initial - remaining;
    const ratio = remaining > 0.0001 ? decayed / remaining : 9999;
    return packMetrics([
      makeMetric('remaining', params.parentLabel || 'Parent Remaining', remaining, { unit, decimals: 2, gaugeMax: initial }),
      makeMetric('decayed', params.daughterLabel || 'Daughter Formed', decayed, { unit, decimals: 2, gaugeMax: initial }),
      makeMetric('ratio', 'Daughter : Parent Ratio', ratio, { decimals: 2 }),
    ]);
  },

  /** Universal multi-metric weighted linear model: metric = bias + sum(weight_i * value_i). */
  linear(values, params = {}) {
    const specs = Array.isArray(params.metrics) ? params.metrics : [];
    const metrics = specs.map((spec) => {
      let total = num(spec.bias, 0);
      if (spec.weights && typeof spec.weights === 'object') {
        for (const [ctrlId, w] of Object.entries(spec.weights)) {
          total += num(w, 0) * num(values?.[ctrlId], 0);
        }
      }
      return makeMetric(spec.id, spec.label || spec.id, total, {
        unit: typeof spec.unit === 'string' ? spec.unit : '',
        decimals: Number.isInteger(spec.decimals) ? Math.max(0, Math.min(6, spec.decimals)) : 1,
        gaugeMax: Number.isFinite(Number(spec.gaugeMax)) ? Number(spec.gaugeMax) : null,
      });
    });
    return packMetrics(metrics);
  },
});

function packMetrics(metrics) {
  const values = {};
  for (const m of metrics) values[m.id] = m.value;
  return { metrics, values };
}

export const SIM_FORMULA_IDS = Object.freeze(Object.keys(SIM_FORMULAS));

/** Evaluate a simulation formula safely. Returns `{ metrics, values }` or `null` if formula unknown. */
export function evaluateSim(formula, values, params = {}) {
  if (typeof formula !== 'string' || !Object.hasOwn(SIM_FORMULAS, formula)) return null;
  return SIM_FORMULAS[formula](values || {}, params || {});
}

/** Check whether evaluated simulation metrics satisfy all server check bounds (`{ [metricId]: { min?, max? } }`). */
export function checkSimMetrics(evalResult, checkSpec) {
  if (!evalResult || !checkSpec || typeof checkSpec !== 'object') {
    return { ok: false, feedback: ['Invalid simulation state.'] };
  }
  const byId = new Map(evalResult.metrics.map((m) => [m.id, m]));
  const feedback = [];
  for (const [metricId, rule] of Object.entries(checkSpec)) {
    if (!rule || typeof rule !== 'object') continue;
    const m = byId.get(metricId);
    if (!m) {
      feedback.push(`Metric "${metricId}" unavailable.`);
      continue;
    }
    const v = m.value;
    if (!Number.isFinite(v)) {
      feedback.push(`${m.label} is not a valid finite value.`);
      continue;
    }
    if (Number.isFinite(rule.min) && v < rule.min - 1e-9) {
      feedback.push(`${m.label} (${m.display}) is too low.`);
    } else if (Number.isFinite(rule.max) && v > rule.max + 1e-9) {
      feedback.push(`${m.label} (${m.display}) is too high.`);
    }
  }
  return { ok: feedback.length === 0, feedback };
}
