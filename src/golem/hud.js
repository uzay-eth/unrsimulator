// Giant Snow Golem HUD: warning countdown banner, shared boss HP bar, chill pill, and reward toast.
// Collision-free across desktop 1440x900 and phone 390x844; hides cleanly behind open windows/modals.
import { GOLEM_MIN_DAMAGE, GOLEM_WEAR, formatGolemCountdown } from '../../shared/golem.js';

const COSMETIC_NAME = new Map(GOLEM_WEAR.map((it) => [it.id, it.name]));

export function formatRewardLine(r) {
  if (!r || typeof r !== 'object') return '';
  const parts = [];
  if (r.xp > 0) parts.push(`+${r.xp} XP`);
  if (r.silver > 0) parts.push(`+${r.silver} WB`);
  else if (r.cappedWb) parts.push('Daily WB cap');
  if (r.chest > 0) parts.push(r.chest === 1 ? 'Book Chest' : `${r.chest}× Book Chest`);
  if (r.cosmetic) parts.push(`${COSMETIC_NAME.get(r.cosmetic) || r.cosmetic}!`);
  const tags = [];
  if (r.bound && (r.chest > 0 || r.cosmetic)) tags.push('Bound');
  if (r.pending) tags.push('Pending');
  const base = parts.join(' · ') || 'Event Complete';
  return tags.length ? `${base} (${tags.join(', ')})` : base;
}

export function createGolemHud({ doc = globalThis.document, hudRoot = null, isMobile = false, now = () => Date.now() } = {}) {
  if (!doc || typeof doc.createElement !== 'function') {
    return {
      el: null, toastEl: null, chillEl: null,
      render() {}, showReward() {}, setChill() {}, dispose() {},
    };
  }
  const h = (tag, cls, txt) => {
    const el = doc.createElement(tag);
    if (cls) el.className = cls;
    if (txt != null) el.textContent = String(txt);
    return el;
  };

  // Main boss / warning HUD bar
  const root = h('div', 'golem-hud');
  root.setAttribute('role', 'status');
  root.setAttribute('aria-live', 'polite');
  root.hidden = true;

  const topRow = h('div', 'golem-hud-top');
  const titleEl = h('span', 'golem-hud-title', 'Giant Snow Golem');
  const timeEl = h('span', 'golem-hud-time', '');
  topRow.append(titleEl, timeEl);

  const hpTrack = h('div', 'golem-hp-track');
  const hpFill = h('div', 'golem-hp-fill');
  const hpText = h('span', 'golem-hp-text', '');
  hpTrack.append(hpFill, hpText);

  const subRow = h('div', 'golem-hud-sub');
  const metaEl = h('span', 'golem-hud-meta', '');
  const dmgEl = h('span', 'golem-hud-dmg', '');
  subRow.append(metaEl, dmgEl);

  root.append(topRow, hpTrack, subRow);

  // Chilled status pill (during shockwave slow)
  const chillEl = h('div', 'golem-chill', 'Chilled!');
  chillEl.hidden = true;
  chillEl.setAttribute('aria-live', 'polite');

  // Non-blocking Reward Toast
  const toastEl = h('div', 'golem-toast');
  toastEl.setAttribute('role', 'status');
  toastEl.setAttribute('aria-live', 'polite');
  toastEl.hidden = true;
  const toastHead = h('div', 'golem-toast-head', 'Snow Golem Defeated!');
  const toastBody = h('div', 'golem-toast-body', '');
  toastEl.append(toastHead, toastBody);

  const host = hudRoot || doc.querySelector?.('.ui-hud') || doc.getElementById?.('ui') || doc.body;
  const uiRoot = host?.closest?.('.unr-ui') || doc.getElementById?.('ui') || null;
  if (host) host.append(root, chillEl, toastEl);

  let toastTimer = null;
  let chillUntil = 0;

  function hasBlockingClass(el) {
    const cl = el?.classList;
    return !!cl && (cl.contains('has-modal') || cl.contains('has-dlg') || cl.contains('calm-menu-open') || cl.contains('yr-has-modal'));
  }

  function modalBlocking() {
    if (hasBlockingClass(host) || hasBlockingClass(uiRoot)) return true;
    if (doc.querySelector?.('.mmo-win:not([hidden]), .fullmap:not([hidden])')) return true;
    return false;
  }

  function setHostActive(on) {
    for (const el of [host, uiRoot]) {
      if (!el?.classList) continue;
      if (el.classList.contains('golem-hud-active') !== on) {
        el.classList.toggle('golem-hud-active', on);
      }
    }
  }

  function render(st, { serverNowMs = now(), snowOptIn = true } = {}) {
    const blocked = modalBlocking();
    const tNow = Number.isFinite(serverNowMs) ? serverNowMs : now();
    if (toastEl.classList) toastEl.classList.toggle('is-blocked', blocked);

    // Update Chilled pill
    const chilled = !blocked && chillUntil > now();
    if (chilled) {
      const secs = Math.max(0.1, (chillUntil - now()) / 1000).toFixed(1);
      chillEl.textContent = `Chilled · ${secs}s`;
    }
    if (chillEl.hidden === chilled) chillEl.hidden = !chilled;

    const phase = st?.phase || 'idle';
    const showBar = !blocked && (phase === 'warning' || phase === 'active' || phase === 'defeated' || phase === 'escaped');
    setHostActive(showBar);
    if (!showBar) {
      root.hidden = true;
      return;
    }
    root.hidden = false;
    root.dataset.phase = phase;

    if (phase === 'warning') {
      const left = Math.max(0, (st.landsAt || 0) - tNow);
      titleEl.textContent = isMobile ? 'Snow Golem Soon' : 'Giant Snow Golem Incoming';
      timeEl.textContent = formatGolemCountdown(left);
      hpTrack.hidden = true;
      metaEl.textContent = 'Gather snowballs on The Quad!';
      dmgEl.textContent = '';
      return;
    }

    if (phase === 'active') {
      const left = Math.max(0, (st.endsAt || 0) - tNow);
      const maxHp = Math.max(1, st.maxHp || 300);
      const hp = Math.max(0, Math.min(maxHp, st.hp ?? maxHp));
      const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
      titleEl.textContent = isMobile ? 'Snow Golem' : 'Giant Snow Golem';
      timeEl.textContent = formatGolemCountdown(left);
      hpTrack.hidden = false;
      hpFill.style.width = `${pct.toFixed(1)}%`;
      hpTrack.classList.toggle('is-low', pct <= 25);
      hpText.textContent = `${hp} / ${maxHp}`;
      const fighters = Math.max(0, st.players || 0);
      if (!snowOptIn) {
        metaEl.textContent = 'Enable Snowball Fights to throw';
      } else {
        metaEl.textContent = fighters === 1 ? '1 fighter' : `${fighters} fighters`;
      }
      const myDmg = Math.max(0, st.myDamage || 0);
      const minDmg = Math.max(1, st.minDamage || GOLEM_MIN_DAMAGE);
      const qual = myDmg >= minDmg;
      dmgEl.textContent = qual ? `Dmg ${myDmg} ✓` : `Dmg ${myDmg}/${minDmg}`;
      dmgEl.classList.toggle('is-qual', qual);
      return;
    }

    if (phase === 'defeated') {
      titleEl.textContent = 'Giant Snow Golem Defeated!';
      timeEl.textContent = '';
      hpTrack.hidden = false;
      hpFill.style.width = '0%';
      hpText.textContent = '0 HP';
      const top1 = st.defeat?.top3?.[0];
      metaEl.textContent = top1 ? `Top: ${top1.name} (${top1.damage})` : 'The Quad is safe!';
      dmgEl.textContent = st.myDamage > 0 ? `Your dmg: ${st.myDamage}` : '';
      return;
    }

    // escaped
    titleEl.textContent = 'Snow Golem Melted Away';
    timeEl.textContent = '';
    hpTrack.hidden = true;
    metaEl.textContent = 'Returns at the next Reno spawn';
    dmgEl.textContent = '';
  }

  function showReward(reward, durMs = 6500) {
    if (!reward) return;
    toastHead.textContent = reward.cosmetic ? 'Rare Drop! Snow Golem Defeated' : 'Snow Golem Reward!';
    toastBody.textContent = formatRewardLine(reward);
    toastEl.classList.toggle('is-rare', !!reward.cosmetic);
    toastEl.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
      toastTimer = null;
    }, Math.max(1500, durMs));
    toastTimer.unref?.();
  }

  function setChill(durationMs) {
    const ms = Number(durationMs) || 0;
    if (ms > 0) chillUntil = Math.max(chillUntil, now() + ms);
    else chillUntil = 0;
  }

  return {
    el: root,
    toastEl,
    chillEl,
    render,
    showReward,
    setChill,
    dispose() {
      if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
      setHostActive(false);
      root.remove?.();
      chillEl.remove?.();
      toastEl.remove?.();
    },
  };
}
