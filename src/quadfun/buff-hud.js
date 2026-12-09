// Active food-buff HUD chips (icon, short label, live MM:SS) for the food truck's timed buffs
// (docs/designs/quad-attractions.md section 3.3). Hidden when nothing is active and while any modal,
// menu, or chat-typing is open (the same selectors as .pet-hud-badge in quadfun.css).
// No CSS import here, so node --test can load it.
import { foodByBuffId } from '../../shared/quadfun.js';
import { foodIconSvg } from './icons.js';

function mk(doc, tag, cls, text) {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function setHidden(el, on) {
  el.hidden = !!on;
  if (on) el.setAttribute('hidden', '');
  else el.removeAttribute('hidden');
}

/** ms left -> "MM:SS" */
function fmtCountdown(ms) {
  const s = Math.max(0, Math.ceil(Number(ms) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * { client, now, doc }. now is () => ms or a fixed ms (tests).
 * -> { el, render, tick, dispose }. tick() updates the countdowns in place; the DOM is rebuilt only
 *    when the set of active buff ids changes.
 */
export function createBuffHud({ client, now = () => (typeof client?.syncedNow === 'function' ? client.syncedNow() : Date.now()), doc = globalThis.document } = {}) {
  const el = mk(doc, 'div', 'qf-buff-hud');
  el.setAttribute('data-qf-buff-hud', '');
  el.setAttribute('aria-label', 'Active food buffs');
  setHidden(el, true);

  const chips = new Map(); // buffId -> { chip, time, expiresAt }
  let lastKey = '';

  const nowMs = () => {
    if (typeof now === 'function') return Number(now()) || 0;
    if (Number.isFinite(Number(now))) return Number(now);
    return Date.now();
  };

  function activeBuffs() {
    const list = Array.isArray(client?.state?.buffs) ? client.state.buffs : [];
    const t = nowMs();
    const out = [];
    for (const b of list) {
      const food = b && foodByBuffId(b.id);
      const exp = Number(b?.expiresAt);
      if (food && Number.isFinite(exp) && exp > t) out.push({ id: b.id, expiresAt: exp, food });
    }
    out.sort((a, b) => a.expiresAt - b.expiresAt);
    return out;
  }

  function render() {
    const buffs = activeBuffs();
    const key = buffs.map((b) => b.id).join('|');
    if (key !== lastKey) {
      lastKey = key;
      el.replaceChildren();
      chips.clear();
      for (const b of buffs) {
        const chip = mk(doc, 'div', 'qf-buff-chip');
        chip.setAttribute('data-qf-buff', b.id);
        const ico = mk(doc, 'span', 'qf-buff-ico');
        ico.innerHTML = foodIconSvg(b.id);
        ico.setAttribute('aria-hidden', 'true');
        const labelText = b.food.shortLabel || b.food.label || b.food.buffLabel || b.id;
        const label = mk(doc, 'span', 'qf-buff-label', labelText);
        const time = mk(doc, 'span', 'qf-buff-time', '');
        chip.append(ico, label, time);
        chip.setAttribute('aria-label', labelText);
        el.append(chip);
        chips.set(b.id, { chip, time, expiresAt: b.expiresAt, label: labelText });
      }
    } else {
      for (const b of buffs) {
        const c = chips.get(b.id);
        if (c) c.expiresAt = b.expiresAt;
      }
    }
    setHidden(el, buffs.length === 0);
    tick();
  }

  /** One-second driver: rewrites the countdown texts only; drops expired chips; hides when empty. */
  function tick() {
    const t = nowMs();
    for (const [id, c] of [...chips]) {
      const left = c.expiresAt - t;
      if (left <= 0) {
        c.chip.remove?.();
        chips.delete(id);
      } else {
        c.time.textContent = fmtCountdown(left);
        c.chip.setAttribute('aria-label', `${c.label} — ${fmtCountdown(left)} left`);
      }
    }
    lastKey = [...chips.keys()].join('|');
    setHidden(el, chips.size === 0);
  }

  const offs = [];
  if (client?.on) {
    offs.push(client.on('state', () => render()));
    offs.push(client.on('cfg', () => render()));
  }

  render();
  const host = doc?.querySelector?.('.ui-hud') || doc?.getElementById?.('ui') || doc?.body;
  if (host && !el.isConnected) host.append(el);

  return {
    el,
    render,
    tick,
    dispose() {
      for (const off of offs) { try { off?.(); } catch { /* ignore */ } }
      offs.length = 0;
      el.remove?.();
    },
  };
}
