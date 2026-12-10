// Calm UI (VITE_UI_CALM=1, or ?ui=calm for one visit): a start screen that is the campus seen from above behind one small
// panel, and an in-play HUD that leaves the screen to the campus. Loaded lazily by src/main.js only when the switch is
// on; with it off not one byte of src/ui/calm is fetched and the game is exactly as before.
// installCalm wraps four existing entry points from outside (ui.showTitle, ui.showHUD, ui.update, api.onPlay); it does
// not change any existing UI file.
import './calm.css';
import { storageGet } from '../util.js';
import { createStart } from './start.js';
import { createCalmHud } from './hud.js';
import { installPhoneHud } from './phone/index.js';

export function installCalm(engine, api, ui, uiRoot) {
  if (!engine || !ui || !uiRoot || uiRoot.classList.contains('calm')) return null;
  uiRoot.classList.add('calm');
  // a first visit = the one-time help hint has never been seen (read only; nothing new is stored)
  const firstVisit = storageGet('unr-sim-help-seen-v1') !== '1';
  const start = createStart(engine, api, uiRoot);
  const hud = createCalmHud(api, { firstVisit });

  const { showTitle, showHUD, update } = ui;
  const onPlay = api.onPlay;
  ui.showTitle = function (...a) { const r = showTitle.apply(this, a); start.show(); return r; };
  // the tour gives the camera back before the engine starts the game
  api.onPlay = function (...a) { start.stop(); return onPlay.apply(this, a); };
  // the phone HUD parts (src/ui/calm/phone) install once, when the HUD first exists
  let phone = null;
  ui.showHUD = function (...a) {
    start.stop(); const r = showHUD.apply(this, a); hud.attach(ui.hud); hud.show();
    if (!phone && ui.hud) { phone = installPhoneHud({ engine, api, ui, uiRoot, hud: ui.hud }); calm.phone = phone; }
    return r;
  };
  ui.update = function (dt) { update.call(this, dt); hud.update(dt); if (phone) phone.update(dt); };
  const calm = { start, hud, firstVisit, phone: null };
  window.__calm = calm; // stills and the reachability test
  return calm;
}
