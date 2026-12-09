// UNR Simulator UI: DOM + CSS over the canvas. Contract: docs/ENGINE-API.md, section "UI".
//   createUI(root, api) -> { showTitle, setProgress, showError, showHUD, update }
// Extra (additive): openMap(), closeMap(), showDialogue(npc), closeDialogue(), setTalkHint(text|null), showToast(text), openHelp(tab?), openBag(tab?), openStanding().
import './ui.css';
import './social.css';
import './adventurer.css';
import './hunt.css';
import { TITLE } from '../config.js';
import { renderSessionReplaced } from './replaced.js';
import { h } from './util.js';
import { ICONS } from './icons.js';
import { createLoading } from './loading.js';
import { createTitle } from './title.js';
import { createHUD } from './hud.js';
import { prepareMap } from './mapdraw.js';
import { getLook, subscribeLook, isAdventurer } from './lookstore.js';

export function createUI(root, api) {
  root.classList.add('unr-ui');
  root.classList.toggle('is-mobile', !!api.isMobile);
  // Adventurer look = old-client interface tone (ornate frames, serif numerals); the student look keeps the clean one
  root.classList.toggle('is-adv', isAdventurer(getLook(api)));
  subscribeLook((l) => root.classList.toggle('is-adv', isAdventurer(l)));
  if (!api.title) api.title = TITLE; // same object: the engine fills world/places/input in later
  // compact = phone-sized layouts (also narrow or short desktop windows)
  const mq = window.matchMedia('(max-width: 700px), (max-height: 520px)');
  const syncCompact = () => root.classList.toggle('compact', mq.matches || !!api.isMobile);
  syncCompact();
  if (mq.addEventListener) mq.addEventListener('change', syncCompact);

  let model = null, hud = null, title = null, failed = false;
  // api.world, api.places and api.input are null until loading has finished: build the pieces that need them lazily
  const getModel = () => model || (model = prepareMap(api.world));
  const getTitle = () => title || (title = (() => { const t = createTitle(api, { onPlay: (look) => api.onPlay(look) }); root.insertBefore(t.el, loading.strip); return t; })());
  const getHUD = () => hud || (hud = (() => { const x = createHUD(api, getModel()); root.insertBefore(x.el, root.firstChild); api.attachSocial?.(x); return x; })());

  const loading = createLoading(api.title, !!api.isMobile);
  const error = h('div', 'ui-error'); error.hidden = true;

  root.append(loading.strip, loading.el, error);

  return {
    showTitle() {
      if (failed) return;
      loading.toTitle();
      getTitle().show();
      // build the HUD (and the minimap base image) while the player is customising
      setTimeout(() => { if (!failed) getHUD().prepare(); }, 120);
    },
    setProgress(fraction, label) { if (!failed) loading.setProgress(fraction, label); },
    showError(html) {
      failed = true;
      loading.hideAll(); if (title) title.el.hidden = true; if (hud) hud.el.hidden = true;
      error.hidden = false; error.className = 'ui-error'; error.textContent = '';
      const card = h('div', 'err-card');
      const icon = h('div', 'err-icon'); icon.innerHTML = ICONS.warn;
      const head = h('h1', 'err-title', api.title + " can't start");
      const msg = h('div', 'err-body'); msg.innerHTML = html;
      card.append(icon, head, msg);
      error.append(card);
    },
    showSessionReplaced({ onReload } = {}) {
      failed = true;
      renderSessionReplaced(root, error, {
        title: api.title,
        onReload,
        onHideSiblings: () => {
          loading.hideAll();
          if (title) { try { title.forceHide?.(); } catch { /* ignore */ } title.el.hidden = true; }
          if (hud) { try { hud.closeAll?.(); } catch { /* ignore */ } hud.el.hidden = true; }
        },
      });
    },
    showHUD() {
      if (failed) return;
      loading.hideAll(); // also covers ?play, where the engine skips the title screen
      if (title) title.forceHide();
      getHUD().show();
    },
    update(dt) { if (failed) return; if (hud) hud.update(dt); api.updateSocial?.(); },
    openMap(opts) { if (!failed) getHUD().openMap(opts); },
    closeMap() { if (hud) hud.closeAll(); },
    get hud() { return hud; }, // test hook for the sandbox
    // Milestone 2 (additive)
    showDialogue(npc) { if (!failed) getHUD().showDialogue(npc); },
    closeDialogue() { if (hud) hud.closeDialogue(); },
    setTalkHint(text) { if (failed || (!hud && !text)) return; getHUD().setTalkHint(text || null); },
    showToast(text, opts) { if (!failed && text) getHUD().showToast(text, opts); },
    // Hunt (additive): the help panel (also H), the bag (also I) and the standing
    openHelp(tab) { if (!failed) getHUD().openHelp(tab); },
    openBag(tab) { if (!failed) getHUD().openBag(tab); },
    openStanding() { if (!failed) getHUD().openStanding(); },
  };
}
