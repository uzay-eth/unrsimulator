// Non-blocking Level-5 Academic Advisor tracker line + GUIDE target / map pin helper (ACADEMICS 2, PR 1).
// Replaces the blocking Level-5 modal with a compact HUD tracker line ("Declare your major: see your academic advisor"),
// automatic GUIDE target + map pin pointing directly to Miriam at the Pennington Student Achievement Center, and
// automatic pin/tracker cleanup once a major is declared.
import { h } from '../../../ui/util.js';
import { isVisitor } from '../../../ui/social/student.js';
import { netOf } from '../declare-gate.js';
import { ADVISOR_NPC, ADVISOR_TRACKER_TEXT } from '../../../../shared/advisor.js';

/** Pure: should the non-blocking Level-5 advisor tracker line be visible right now? */
export function trackerShouldShow({ state, playing, onboardActive, visitor, advisorActive, blocked = false }) {
  return !!(
    advisorActive
    && state?.serverAuthoritative
    && state.needsDeclaration
    && playing
    && !onboardActive
    && !visitor
    && !blocked
  );
}

/** Point GUIDE's single target pin (or fallback map focus) directly at the Academic Advisor NPC at PSAC. */
export function guideToAdvisorTarget(api, ui, pos, { openMap = false } = {}) {
  if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.z)) return false;
  // Omit building `ref` so the map pin, A* walk route, and 3D world beacon land directly on Miriam on the PSAC plaza
  // (rather than auto-clearing early on the far side of the PSAC building footprint).
  const pin = {
    id: `advisor:${ADVISOR_NPC.id}`,
    kind: 'point',
    name: `${ADVISOR_NPC.name} · Academic Advisor`,
    label: 'Academic Advisor · PSAC',
    action: ADVISOR_TRACKER_TEXT,
    x: pos.x,
    z: pos.z,
    fromYearAdvisor: true,
  };
  let mode = false;
  if (typeof api?.guide?.setPin === 'function') {
    api.guide.setPin(pin);
    mode = 'pin';
    if (openMap) api.guide.openOnMap?.(pin);
  } else if (typeof api?.questGuide?.setPin === 'function') {
    api.questGuide.setPin(pin);
    mode = 'pin';
    if (openMap) api.questGuide.openOnMap?.(pin);
  } else if (typeof api?.questGuide?.openOnMap === 'function') {
    api.questGuide.openOnMap(pin);
    mode = 'map';
  } else if (typeof ui?.openMap === 'function') {
    ui.openMap({ focus: { x: pos.x, z: pos.z } });
    mode = 'map';
  }
  return mode;
}

export function mountAdvisorTracker({ engine, api, ui, client, uiRoot, getAdvisorPos, isDialogueOpen = () => false }) {
  const root = uiRoot || document.getElementById('ui') || document.body;
  const bar = h('div', 'yr-adv-tracker');
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', 'Academic advising reminder');
  bar.hidden = true;

  const mainBtn = h('button', 'yr-adv-tracker-main');
  mainBtn.type = 'button';
  mainBtn.title = 'Pin your Academic Advisor on the map and GUIDE';

  const badge = h('span', 'yr-adv-tracker-dot');
  badge.setAttribute('aria-hidden', 'true');
  const textEl = h('span', 'yr-adv-tracker-text', ADVISOR_TRACKER_TEXT);
  const distEl = h('span', 'yr-adv-tracker-dist');
  mainBtn.append(badge, textEl, distEl);

  const mapBtn = h('button', 'yr-adv-tracker-go', 'Map');
  mapBtn.type = 'button';
  mapBtn.title = 'Show Academic Advisor at Pennington Student Achievement Center on the map';

  bar.append(mainBtn, mapBtn);
  root.append(bar);

  let autoPinned = false;
  let lastDistText = '';
  let disposed = false;

  function isOurPinActive() {
    const cur = api?.guide?.getPin?.() || api?.questGuide?.getPin?.() || null;
    if (!cur) return false;
    const pos = getAdvisorPos();
    return !!(pos && Math.hypot(cur.x - pos.x, cur.z - pos.z) <= 2.5);
  }

  function guideToAdvisor({ openMap = false } = {}) {
    const pos = getAdvisorPos();
    return guideToAdvisorTarget(api, ui, pos, { openMap });
  }

  mainBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    mainBtn.blur();
    const alreadyPinned = isOurPinActive();
    const res = guideToAdvisor({ openMap: alreadyPinned });
    if (res === 'pin' && !alreadyPinned) {
      ui?.showToast?.(`Guided to ${ADVISOR_NPC.name} (Academic Advisor) at ${ADVISOR_NPC.landmark}.`);
    }
  });

  mapBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    mapBtn.blur();
    guideToAdvisor({ openMap: true });
  });

  function clearOurPinIfSet() {
    if (!isOurPinActive()) return;
    if (typeof api?.guide?.clearPin === 'function') api.guide.clearPin({ silent: true });
    else if (typeof api?.questGuide?.clearPin === 'function') api.questGuide.clearPin({ silent: true });
  }

  function evaluate() {
    if (disposed) return;
    const st = client.getState();
    const visitor = isVisitor(netOf(api, engine));
    const hud = root.querySelector?.('.ui-hud') || document.querySelector?.('.ui-hud');
    const blocked = !!isDialogueOpen()
      || !!hud?.matches?.('.has-modal, .has-dlg, .yr-has-modal, .mmo-has-win, .calm-menu-open')
      || !!hud?.querySelector?.('.mmo-in-duel')
      || !!api?.mmo?.windows?.top?.();
    const needTracker = trackerShouldShow({
      state: st,
      playing: !!engine?.playing,
      onboardActive: !!api?.onboard?.active,
      visitor,
      advisorActive: !!client.advisorActive,
      blocked,
    });

    if (client.advisorActive && st.serverAuthoritative && st.needsDeclaration && !visitor && engine?.playing && !api?.onboard?.active) {
      if (!autoPinned && (typeof api?.guide?.setPin === 'function' || typeof api?.questGuide?.setPin === 'function')) {
        autoPinned = true;
        guideToAdvisor({ openMap: false });
      }
    } else if (!st.needsDeclaration) {
      if (autoPinned) {
        autoPinned = false;
        clearOurPinIfSet();
      }
    }

    bar.hidden = !needTracker;
    if (!needTracker) return;

    const pl = api?.getPlayer?.() || engine?.player || null;
    const pos = getAdvisorPos();
    const dText = pl && pos && Number.isFinite(pl.x) && Number.isFinite(pl.z)
      ? `${Math.max(0, Math.round(Math.hypot(pos.x - pl.x, pos.z - pl.z)))}\u00A0m`
      : '';
    if (dText !== lastDistText) {
      lastDistText = dText;
      distEl.textContent = dText;
      distEl.hidden = !dText;
    }
  }

  const offs = [
    client.on('cfg', () => evaluate()),
    client.on('change', () => evaluate()),
    client.on('declared', () => {
      autoPinned = false;
      clearOurPinIfSet();
      evaluate();
    }),
  ];

  return {
    el: bar,
    get visible() { return !bar.hidden; },
    guideToAdvisor,
    update: evaluate,
    dispose() {
      disposed = true;
      for (const off of offs) { try { off?.(); } catch {} }
      clearOurPinIfSet();
      bar.remove();
    },
  };
}
