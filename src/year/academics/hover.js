// Hover & click/tap full academic inspector card: shows full College + Department + Class standing (and Student /
// Campus staff role) when hovering over a person on desktop, or via Profile / Inspect on phone &
// desktop. Real players and simulated students get the identical card. Zero click interception; pointer-events: none on hover card.
import { h } from '../../ui/util.js';
import { formatAcademicDetail } from '../../../shared/academics.js';
import { addBadge } from '../../ui/social/verified.js';

const HOVER_THROTTLE_MS = 80;

export function mountAcademicHover({ engine, api, client }) {
  const uiRoot = document.getElementById('ui') || document.body;
  const card = h('div', 'yr-hover');
  card.setAttribute('role', 'status');
  card.setAttribute('aria-live', 'off');
  card.hidden = true;
  uiRoot.append(card);

  let hoveredKey = null;
  let lastScan = 0;
  let pointerX = -1, pointerY = -1;
  let active = false;

  function detailForPerson(p) {
    if (!p) return null;
    if (p.kind === 'npc') {
      const raw = p.raw || {};
      const landmark = raw.landmark || null;
      return formatAcademicDetail({
        name: p.name,
        level: p.level,
        role: p.role || raw.role || '',
        landmark,
        kind: 'npc',
      });
    }
    const live = engine.net?.players?.get?.(p.id) || p.raw || null;
    const acad = live?.academic || client.getPeerAcademic(p.id) || null;
    const det = formatAcademicDetail({
      name: p.name || live?.name || 'Student',
      level: live?.level ?? p.level ?? 1,
      academic: acad,
      kind: 'player',
    });
    return live?.verified === true ? { ...det, verified: true } : det; // UNR verified (server-decided)
  }

  function renderCard(det, sx, sy) {
    if (!det) { card.hidden = true; return; }
    card.replaceChildren();
    card.className = `yr-hover is-${det.kind}`;
    card.style.setProperty('--yr-accent', det.accent || '#8fb8ee');

    const head = h('div', 'yr-hover-head');
    const nameEl = h('strong', 'yr-hover-name', det.name);
    head.append(
      h('span', 'yr-hover-dot'),
      nameEl,
      h('span', 'yr-hover-lv', `Lv ${det.level}`),
    );
    addBadge(nameEl, det);
    card.append(head);

    const kindRow = h('div', 'yr-hover-kind');
    kindRow.append(h('span', 'yr-hover-badge is-' + det.kind, det.kindLabel));
    if (det.standing) kindRow.append(h('span', 'yr-hover-standing', det.standing));
    card.append(kindRow);

    const meta = h('div', 'yr-hover-meta');
    if (det.kind === 'staff') {
      meta.append(kv('Role', det.role));
      if (det.landmark) meta.append(kv('Campus post', det.landmark));
    } else {
      meta.append(
        kv('College', det.college || '—'),
        kv('Department', det.department),
        kv('Class year', det.standing),
      );
    }
    card.append(meta);
    card.hidden = false;

    const r = card.getBoundingClientRect();
    const W = window.innerWidth || 1440;
    const H = window.innerHeight || 900;
    const left = Math.max(10, Math.min(W - r.width - 10, sx + 18));
    const top = Math.max(10, Math.min(H - r.height - 10, sy - r.height * 0.5));
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  }

  function kv(k, v) {
    const row = h('div', 'yr-hover-kv');
    row.append(h('span', '', k), h('strong', '', String(v)));
    return row;
  }

  function hide() {
    hoveredKey = null;
    card.hidden = true;
  }

  function uiBlocked() {
    if (!engine.playing) return true;
    if (document.pointerLockElement) return true;
    const hud = document.querySelector('.ui-hud');
    if (hud?.matches('.has-modal, .has-dlg')) return true;
    if (api.mmo?.windows?.top?.()) return true;
    return false;
  }

  function pickAt(x, y) {
    if (api.mmo?.people?.pick) {
      return api.mmo.people.pick(x, y);
    }
    return null;
  }

  function scan(nowMs) {
    if (!active || uiBlocked()) { hide(); return; }
    if (nowMs - lastScan < HOVER_THROTTLE_MS) return;
    lastScan = nowMs;
    const p = pickAt(pointerX, pointerY);
    if (!p) { hide(); return; }
    hoveredKey = p.key;
    renderCard(detailForPerson(p), pointerX, pointerY);
  }

  const canvas = engine.renderer?.domElement;
  function onMove(e) {
    if (e.pointerType !== 'mouse') { hide(); return; }
    const target = e.target;
    if (target !== canvas && !target?.closest?.('#app')) {
      active = false;
      hide();
      return;
    }
    active = true;
    pointerX = e.clientX;
    pointerY = e.clientY;
    scan(performance.now());
  }
  function onLeave() { active = false; hide(); }
  function onDown() { hide(); }

  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerdown', onDown, { passive: true });
  window.addEventListener('blur', onLeave);

  // Enrich MMO Profile window and person menu header with full College / Department / Class year
  // so phone users (no mouse hover) and click-to-inspect users see the exact same complete academic details!
  function enrichProfileAndMenu() {
    const prof = document.querySelector('[data-win="profile"]');
    if (prof && !prof.dataset.yrEnriched) {
      const name = prof.querySelector('.mmo-win-title')?.textContent?.trim();
      const grid = prof.querySelector('.mmo-grid');
      if (name && grid && api.mmo?.people?.list) {
        const match = api.mmo.people.list().find((p) => p.name === name);
        const det = match ? detailForPerson(match) : null;
        if (det) {
          prof.dataset.yrEnriched = '1';
          const mkKv = (l, v) => {
            const r = h('div', 'mmo-kv yr-prof-kv');
            r.append(h('span', '', l), h('strong', '', String(v)));
            return r;
          };
          if (det.kind === 'staff') {
            grid.prepend(mkKv('Staff role', det.role));
          } else {
            grid.prepend(
              mkKv('Status', det.kindLabel),
              mkKv('Class year', det.standing),
              mkKv('College', det.college || '—'),
              mkKv('Department', det.department),
            );
          }
        }
      }
    }
    const pmenu = document.querySelector('.mmo-pmenu');
    if (pmenu && !pmenu.dataset.yrEnriched) {
      const name = pmenu.getAttribute('aria-label');
      const head = pmenu.querySelector('.mmo-pmenu-head');
      if (name && head && api.mmo?.people?.list) {
        const match = api.mmo.people.list().find((p) => p.name === name);
        const det = match ? detailForPerson(match) : null;
        if (det) {
          pmenu.dataset.yrEnriched = '1';
          const sub = h('div', 'yr-pmenu-sub');
          sub.textContent = det.kind === 'staff'
            ? `${det.role} · ${det.kindLabel}`
            : `${det.kindLabel} · ${det.standing} · ${det.college ? `${det.college} — ${det.department}` : det.department}`;
          head.after(sub);
          // Re-clamp inside viewport in case adding the subtitle pushed the menu past the bottom edge
          const rect = pmenu.getBoundingClientRect();
          const maxTop = (window.innerHeight || 900) - rect.height - 8;
          if (rect.top > maxTop && maxTop >= 8) {
            pmenu.style.top = `${Math.round(maxTop)}px`;
          }
        }
      }
    }
  }

  let obs = null;
  if (typeof MutationObserver !== 'undefined') {
    obs = new MutationObserver(() => enrichProfileAndMenu());
    obs.observe(uiRoot, { childList: true, subtree: true });
  }

  const unPeers = client.on('peers', () => {
    if (hoveredKey && !card.hidden && api.mmo?.people?.get) {
      const p = api.mmo.people.get(hoveredKey);
      if (p) renderCard(detailForPerson(p), pointerX, pointerY);
    }
  });

  return {
    hide,
    inspect(person, x = window.innerWidth / 2, y = window.innerHeight / 2) {
      renderCard(detailForPerson(person), x, y);
    },
    dispose() {
      unPeers?.();
      obs?.disconnect();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('blur', onLeave);
      card.remove();
    },
  };
}
