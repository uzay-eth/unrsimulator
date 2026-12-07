// Photo mode, entry-chunk part: the switch, the spot link (?s=), the P key and the HUD button. The mode itself
// (src/photo/mode.js and its stylesheet) is downloaded the first time someone opens it.
//
// The switch is PHOTO_MODE in src/config.js. Off: no button, no key, ?s= is ignored, nothing here touches the game.
// This file edits no shared code: it hangs its button in the HUD's tool row by class name and listens for keys in the
// capture phase, registered before the HUD exists, so while photo mode is open no key reaches the game or the HUD.
import * as config from '../config.js';
import { parseSpot, spotInWorld } from './spot.js';

export const PHOTO_ON = config.PHOTO_MODE !== false;

const CAMERA = '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8.2h3l1.6-2.4h6.8L17 8.2h3A1.6 1.6 0 0 1 21.6 9.8v7.6A1.6 1.6 0 0 1 20 19H4a1.6 1.6 0 0 1-1.6-1.6V9.8A1.6 1.6 0 0 1 4 8.2z"/><circle cx="12" cy="13.2" r="3.5"/></svg>';
const typing = (t) => !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);

/**
 * Call once after the world has loaded and before the title screen or the HUD is shown.
 * engine: the Engine; api: the object main.js gives the UI; uiRoot: #ui.
 */
export function installPhoto(engine, api, uiRoot) {
  if (!PHOTO_ON || !engine || !engine.follow || engine.follow.fixed) return null; // a fixed camera is screenshot tooling
  const params = engine.params;

  // ---- a link to a spot: stand there, look that way, at that time of day. The title screen and Play stay as they are.
  const spot = parseSpot(params.get('s'));
  if (spotInWorld(spot, engine.world?.meta?.bounds)) {
    engine.teleport(spot.x, spot.z, spot.yaw); // Controller.place moves a spot inside a wall to the nearest free ground
    const view = () => { const f = engine.follow; f.yaw = spot.yaw; if (spot.pitch != null && !f.classic) f.pitch = spot.pitch; f.inited = false; };
    view();
    if (spot.hours != null && !params.has('time')) api.setTimeOverride(spot.hours);
    const play = api.onPlay;
    api.onPlay = (look) => { play(look); view(); api.onPlay = play; }; // choosing a look on the title screen may reset the camera
  }

  // ---- photo mode
  let mode = null, loading = null;
  const canOpen = () => {
    const hud = uiRoot.querySelector('.ui-hud');
    return !!engine.playing && !engine.follow.fixed && !!hud && !hud.hidden && !/(^|\s)(has-modal|has-dlg|chat-typing)(\s|$)/.test(hud.className);
  };
  const open = () => {
    if (mode) { if (canOpen()) mode.enter(canOpen); return; }
    loading ||= import('./mode.js').then((m) => {
      mode = m.createPhotoMode({ engine, api, uiRoot });
      handle.mode = mode;
      if (canOpen()) mode.enter(canOpen);
    }).catch((e) => {
      // most likely a new version went live while this page was open and the old file is gone
      loading = null; console.error('photo mode', e); engine.ui?.showToast?.('Photo mode could not load. Reload the page and try again.');
    });
  };
  addEventListener('keydown', (e) => {
    if (mode?.active) { mode.onKey(e); return; }
    if (e.code !== 'KeyP' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || typing(e.target) || !canOpen()) return;
    e.preventDefault(); e.stopImmediatePropagation();
    open();
  }, true);
  addEventListener('keyup', (e) => { if (mode?.active) mode.onKey(e); }, true);

  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'icon-btn tool-photo'; btn.innerHTML = CAMERA;
  btn.title = 'Photo mode (P)'; btn.setAttribute('aria-label', 'Photo mode');
  btn.addEventListener('click', () => { btn.blur(); if (canOpen()) open(); });
  const hang = () => { const tools = uiRoot.querySelector('.hud-tools'); if (tools) tools.append(btn); return !!tools; };
  if (!hang()) { const mo = new MutationObserver(() => { if (hang()) mo.disconnect(); }); mo.observe(uiRoot, { childList: true, subtree: true }); }

  const handle = { open, canOpen, mode: null, button: btn, spot: spotInWorld(spot, engine.world?.meta?.bounds) ? spot : null };
  return handle;
}
