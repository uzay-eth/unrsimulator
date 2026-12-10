// In-game HUD: minimap, chips (mode, Reno time, weather), search, full map, settings, about, touch controls.
import { h, fmtTime, tempText, noStickyFocus, isolateKeys } from './util.js';
import { buttonKeepsKey, keepButtonKeys } from './keys.js';
import { ICONS, weatherIcon } from './icons.js';
import { createMinimap } from './minimap.js';
import { createFullMap } from './fullmap.js';
import { createSearch } from './search.js';
import { createTouch } from './touch.js';
import { createModal } from './modal.js';
import { createPresenceChip } from './presence.js';
import { createWheel } from './wheel.js';
import { createDialogue } from './dialogue.js';
import { createChat } from './chat.js';
import { STUDENT_GATE, createVisitorChip, openEnroll } from './social/student.js';
import { createAboutModal } from './about.js';
import { createStopNote } from './stopped.js';
import { createSheet } from './sheet.js';
import { createBannerPicker } from './banner.js';
import { createLevelUp } from './levelup.js';
import { createQuickBar } from './quickbar.js';
import { createTarget } from './target.js';
import { createEventWatch, createProgressWatch } from './netutil.js';
import { getLook, isAdventurer, bannerChosen, BANNERS, clampToUnlocks } from './lookstore.js';
import { createHelpModal, createHelpHint } from './help.js';
import { createBag } from './bag.js';
import { createStanding } from './standing.js';
import { createHuntToasts } from './hunttoast.js';
import { createHuntWatch, huntActive } from './huntutil.js';
import { HUNT_ICONS } from './huntart.js';
import { cssHex } from './util.js';
import { timeFixedByAddress } from './timeparam.js';
import { escPlan } from './esc.js';
import { captionLift, CAPTION_CLEAR } from './caption.js';

const WEATHER_CHOICES = [['', 'Live weather'], ['0', 'Clear'], ['2', 'Partly cloudy'], ['3', 'Overcast'], ['45', 'Fog'], ['61', 'Rain'], ['71', 'Snow']];
const TIME_PRESETS = [['Morning', 8], ['Noon', 12], ['Golden hour', 17.5], ['Night', 22.5]];

export function createHUD(api, model, ctrl) {
  const root = h('div', 'ui-hud'); root.hidden = true;
  const places = api.places && api.places.length ? api.places : ((api.world && api.world.places) || []);
  let timeOverridden = timeFixedByAddress(typeof location !== 'undefined' ? location.search : ''), weatherOverridden = false, visible = false, chipClock = 0, lastHasChat = null, lastChatOpen = null;
  api.events?.addEventListener('timeoverride', ({ detail }) => { timeOverridden = Number.isFinite(detail.hours); chipClock = 0; }); // @first-year
  const settingsHooks = { syncAdv: () => {}, read: () => ({ clickToMove: true, classicCamera: true, quickBar: true, targetSelect: true }) };

  // ---- top-left chips
  const tl = h('div', 'hud-tl');
  const modeChip = h('button', 'chip chip-btn chip-mode'); modeChip.type = 'button'; noStickyFocus(modeChip);
  const timeChip = h('button', 'chip chip-btn chip-time'); timeChip.type = 'button'; noStickyFocus(timeChip);
  const wxChip = h('div', 'chip chip-wx');
  const presence = createPresenceChip(api);
  const lvChip = h('button', 'chip chip-btn chip-level'); lvChip.type = 'button'; noStickyFocus(lvChip); lvChip.title = 'Character sheet (C)';
  const lvTxt = h('span', 'chip-level-t'); const lvBar = h('span', 'chip-level-bar'); const lvFill = h('i'); lvBar.append(lvFill);
  lvChip.append(lvTxt, lvBar); lvChip.hidden = true;
  tl.append(modeChip, timeChip, wxChip, presence.el, lvChip, h('small', 'real-loading-status', 'Loading campus details…'));
  modeChip.addEventListener('click', () => { api.fly?.toggle?.(); chipClock = 0; }); // the broom is the only ride
  lvChip.addEventListener('click', () => openSheet());
  timeChip.addEventListener('click', () => openSettings());

  // ---- top-centre search (desktop)
  const tc = h('div', 'hud-tc');
  const hudSearch = createSearch({
    places, limit: 8, className: 'search-hud', onPick: (p) => goTo(p),
    onEscape: () => {}, onFocus: () => { tc.classList.add('is-open'); }, onBlur: () => { tc.classList.remove('is-open'); },
  });
  tc.appendChild(hudSearch.el);

  // ---- top-right: minimap + tool buttons
  const tr = h('div', 'hud-tr');
  const minimap = createMinimap(api, model, { onOpen: () => openMap() });
  const tools = h('div', 'hud-tools');
  const tool = (icon, label, fn, cls = '') => { const b = h('button', 'icon-btn ' + cls); b.type = 'button'; b.innerHTML = icon; b.setAttribute('aria-label', label); b.title = label; b.addEventListener('click', fn); noStickyFocus(b); return b; };
  tools.append(
    tool(ICONS.search, 'Search places', () => openMap({ focusSearch: true }), 'tool-search'),
    tool(ICONS.smile, 'Emotes and phrases (G)', () => toggleWheel(), 'tool-emote'),
    tool(ICONS.sheet, 'Character sheet (C)', () => openSheet(), 'tool-sheet'),
    tool(HUNT_ICONS.bag, 'Bag (I)', () => openBag(), 'tool-bag'),
    tool(ICONS.map, 'Map (M)', () => openMap(), 'tool-map'),
    tool(ICONS.gear, 'Time and weather', () => openSettings(), 'tool-settings'),
    tool(HUNT_ICONS.help, 'Help and controls (H)', () => openHelp(), 'tool-help'),
    tool(ICONS.info, 'About and credits', () => openAbout(), 'tool-about'),
  );
  const bagBtn = tools.querySelector('.tool-bag'); bagBtn.hidden = true; // only while there is a hunt
  const bagDot = h('i', 'tool-dot'); bagDot.hidden = true; bagBtn.append(bagDot);
  tr.append(minimap.el, tools);

  // ---- caption + hint
  const caption = h('div', 'hud-caption'); caption.setAttribute('aria-live', 'polite');
  const hint = h('div', 'hud-hint');
  if (!api.isMobile) {
    hint.innerHTML = '<span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> move</span><span><b>Left click</b> walk there</span><span><b>Right drag</b> camera</span><span><kbd>Shift</kbd> run</span><span><kbd>Space</kbd> jump</span><span><kbd>G</kbd> emotes</span><span><kbd>C</kbd> character</span><span><kbd>I</kbd> bag</span><span><kbd>M</kbd> map</span><span><kbd>H</kbd> help</span>';
  } else hint.hidden = true;

  // ---- touch controls
  let chatTyping = false;
  const wheel = createWheel(api, { onChange: () => syncModal() });
  const adv = () => isAdventurer(getLook(api));
  const touch = api.isMobile ? createTouch(api, { onEmote: () => toggleWheel(), isAdv: adv }) : null;
  const sheet = createSheet(api, { onChange: () => syncModal(), onChangeBanner: () => { banner.open(); syncModal(); } });
  const banner = createBannerPicker(api, { onChange: () => { syncModal(); sheet.refresh(); } });
  const levelup = createLevelUp(api);

  // ---- NPC dialogue, talk hint, toasts
  const dlg = createDialogue(api, { onChange: () => root.classList.toggle('has-dlg', dlg.isOpen) });

  // ---- chat (hidden until api.net.features turn it on)
  const chat = createChat(api, {
    onTyping: (on) => { chatTyping = on; root.classList.toggle('chat-typing', on); if (touch) touch.setVisible(!anyOpen() && !on); },
    onModalChange: () => syncModal(),
    onToast: (t, o) => dlg.showToast(t, o),
  });
  // student gate (VITE_STUDENT_GATE=1): a visitor's "Visitor · Enroll with your UNR e-mail" chip, before the level chip
  const visitor = STUDENT_GATE ? createVisitorChip(api, { openSignIn: () => { openEnroll(api, { chat }); syncModal(); } }) : null;
  if (visitor) tl.insertBefore(visitor.el, lvChip);
  const qbar = createQuickBar(api, { openPhrases: () => { if (!wheel.isOpen && !anyOpen()) wheel.open('phrases'); } });
  const target = createTarget(api, { chat, toast: (t) => dlg.showToast(t) });
  const events = createEventWatch(api);
  events.on('select', (d) => target.set(adv() ? d : null));
  events.on('follow', (d) => target.setFollowing(d));
  const progress = createProgressWatch(api);
  progress.on('levelup', (d) => { levelup.showLevelUp(d && d.level); sheet.refresh(); });
  progress.on('xp', (d) => levelup.xpPop(d));

  // ---- full map
  const fullMap = createFullMap(api, model, { places, onPick: (p) => goTo(p), onClose: () => closeAll() });

  // ---- settings modal
  const settings = createModal('Time and weather', 'modal-settings', syncModal);
  {
    const b = settings.body;
    const timeLabel = h('div', 'set-label'); const timeBig = h('span', 'set-big'); const timeNote = h('span', 'set-note');
    timeLabel.append(h('span', null, 'Time of day (Reno)'), timeBig);
    const slider = h('input', 'set-range'); slider.type = 'range'; slider.min = '0'; slider.max = '24'; slider.step = '0.25'; slider.setAttribute('aria-label', 'Time of day');
    isolateKeys(slider);
    const presets = h('div', 'chip-row');
    const live = h('button', 'btn btn-sm', 'Live'); live.type = 'button';
    const presetBtns = TIME_PRESETS.map(([n, hr]) => { const bt = h('button', 'btn btn-sm', n); bt.type = 'button'; bt.addEventListener('click', () => setTime(hr)); return bt; });
    presets.append(live, ...presetBtns);
    b.append(timeLabel, slider, timeNote, presets);

    const wxLabel = h('div', 'set-label set-gap'); wxLabel.append(h('span', null, 'Weather'));
    const sel = h('select', 'set-select'); sel.setAttribute('aria-label', 'Weather');
    for (const [v, n] of WEATHER_CHOICES) { const o = h('option', null, n); o.value = v; sel.appendChild(o); }
    isolateKeys(sel);
    b.append(wxLabel, sel);

    function setTime(hr) { chipClock = 0; timeOverridden = true; api.setTimeOverride(hr); slider.value = String(hr); renderSettings(); }
    slider.addEventListener('input', () => { chipClock = 0; timeOverridden = true; api.setTimeOverride(parseFloat(slider.value)); renderSettings(true); });
    live.addEventListener('click', () => { chipClock = 0; timeOverridden = false; api.setTimeOverride(null); renderSettings(); });
    sel.addEventListener('change', () => { weatherOverridden = sel.value !== ''; api.setWeatherOverride(sel.value === '' ? null : { code: parseInt(sel.value, 10) }); chipClock = 0; });
    // Adventurer controls (engine settings store); the section only shows for the Adventurer look
    const advSec = h('div', 'set-adv'); advSec.hidden = true;
    advSec.append(h('div', 'set-label set-gap', 'Adventurer controls'));
    const advRows = {};
    for (const [key, label, sub] of [['clickToMove', 'Click or tap to walk', 'Pick a spot on the ground and your character walks there'], ['classicCamera', 'Classic camera', 'Higher and further back; two fingers orbit on a phone, zoom with wheel or pinch'], ['quickBar', 'Quick bar', 'Numbered slots 1 to 7 for emotes, phrases and the broom'], ['targetSelect', 'Select players and people', 'Tap someone to see their name, level and banner']]) {
      const row = h('button', 'set-switch'); row.type = 'button'; row.setAttribute('role', 'switch');
      const txt = h('span', 'set-switch-t'); txt.append(h('span', 'set-switch-n', label), h('span', 'set-switch-s', sub));
      row.append(txt, h('span', 'set-switch-knob'));
      row.addEventListener('click', () => { const cur = readSettings()[key]; if (typeof api.setSetting === 'function') api.setSetting(key, !cur); localSettings[key] = !cur; syncAdv(); row.blur(); });
      advRows[key] = row; advSec.append(row);
    }
    b.append(advSec);
    const localSettings = {};
    function readSettings() { const s0 = typeof api.getSettings === 'function' ? (api.getSettings() || {}) : {}; return { clickToMove: true, classicCamera: true, quickBar: true, targetSelect: true, ...localSettings, ...s0 }; }
    function syncAdv() { advSec.hidden = !adv(); if (advSec.hidden) return; const st0 = readSettings(); for (const k of Object.keys(advRows)) advRows[k].setAttribute('aria-checked', String(!!st0[k])); }
    settingsHooks.syncAdv = syncAdv; settingsHooks.read = readSettings;
    settings.render = () => renderSettings();
    function renderSettings(fromSlider) {
      const a = api.getAtmosphere() || {};
      const hrs = timeOverridden && fromSlider ? parseFloat(slider.value) : (typeof a.hours === 'number' ? a.hours : parseFloat(slider.value));
      if (!fromSlider && document.activeElement !== slider) slider.value = String(hrs);
      timeBig.textContent = fmtTime(hrs);
      live.classList.toggle('is-on', !timeOverridden);
      timeNote.textContent = timeOverridden ? 'Fixed time. Press Live to follow the real Reno clock.' : 'Following the real Reno clock.';
    }
    settings.refresh = () => { if (settings.isOpen) { renderSettings(); syncAdv(); } };
  }

  // ---- about modal
  const about = createAboutModal(api, syncModal);

  // ---- help, bag, standing (the hunt: docs/HUNT.md "Client seams"; api.hunt may appear late or not at all)
  const help = createHelpModal(api, syncModal);
  const helpHint = createHelpHint(api, { onOpen: () => openHelp(), ready: () => visible && !anyOpen() && !dlg.isOpen });
  const standing = createStanding(api, { onChange: syncModal, onSignIn: () => { standing.close(); if (chat && typeof chat._openSignIn === 'function') chat._openSignIn(); syncModal(); } });
  const bag = createBag(api, { onChange: syncModal, onOpenStanding: () => openStanding(), onOpenLooks: () => openSheet() });
  const huntToasts = createHuntToasts(api, { onNew: () => {} });
  const huntWatch = createHuntWatch(api);
  huntWatch.onBind(() => { huntToasts.seed(); clampToUnlocks(api); refreshBag(); });
  huntWatch.on('got', (m) => { huntToasts.onGot(m); bag.refresh(); noteNew(); });
  huntWatch.on('unlock', (m) => { huntToasts.onUnlock(m); bag.refresh(); sheet.refresh(); noteNew(); });
  huntWatch.on('bag', () => { huntToasts.onBag(); bag.refresh(); refreshBag(); });
  huntWatch.on('standing', (m) => standing.onStanding(m));
  huntWatch.on('season', () => { standing.refresh(); help.refresh(); });
  let bagNew = false;
  function noteNew() { if (!bag.isOpen) { bagNew = true; bagDot.hidden = false; } }
  // VITE_ECON=1: the Bag button and the I key open the Inventory window (src/econ) whenever ECON is on, hunt or not
  // (the same switch as ECON in src/config.js, written without ?. so the build folds it away when off; hud.js never runs in node)
  const econOn = () => import.meta.env.VITE_ECON === '1' && !!api.econ?.active;
  function refreshBag() { bagBtn.hidden = !huntActive(api) && !econOn(); }

  // ---- the shared campus stopped for good (banned, replaced in another tab, new version): one calm panel, the game stays playable
  const stopNote = createStopNote(api, { onChange: () => syncModal(), onStopped: (code, chip) => presence.setStopped(chip) });

  root.append(tl, tc, tr, caption, hint, helpHint.el, huntToasts.el);
  if (touch) root.append(touch.el);
  chat.bind(); // listen from the start so nothing said on the title screen is lost
  root.append(...dlg.els, ...levelup.els, qbar.el, target.el, chat.el);
  root.append(fullMap.el, settings.el, about.el, help.el, bag.el, standing.el, wheel.el, sheet.el, banner.el, ...chat.modals, stopNote.el);
  api.snow?.mountUI?.(root, settings.body, touch?.el || null);
  api.fly?.mountUI?.(root, tools, modeChip, touch?.el || null);

  // keep the walk/broom chip in sync when the engine changes mode (T key)
  { const prev = api.onModeChange; api.onModeChange = (m) => { if (typeof prev === 'function') prev(m); chipClock = 0; }; }

  // ---- behaviour
  function anyOpen() { return fullMap.isOpen || settings.isOpen || about.isOpen || help.isOpen || bag.isOpen || standing.isOpen || wheel.isOpen || sheet.isOpen || banner.isOpen || chat.modalOpen || stopNote.isOpen || !!api.onboard?.modalOpen; }
  function openSheet() { if (banner.isOpen || chat.modalOpen) return; if (typeof api.openCharacterPage === 'function') { closeAllExcept(); syncModal(); api.openCharacterPage(); return; } if (sheet.isOpen) { sheet.close(); return; } closeAllExcept(); sheet.open(); syncModal(); }
  function openBanner() { if (banner.isOpen) return; closeAllExcept(); sheet.close(); banner.open(); syncModal(); }
  function closeAllExcept() { fullMap.close(); settings.close(); about.close(); help.close(); bag.close(); standing.close(); wheel.close(); }
  function toggleWheel() { if (wheel.isOpen) { wheel.close(); return; } if (anyOpen()) return; if (chat.isTyping) document.activeElement && document.activeElement.blur(); wheel.open(); }
  function syncModal() {
    const open = anyOpen();
    root.classList.toggle('has-modal', open);
    if (touch) touch.setVisible(!open && !chatTyping);
    if (open && document.exitPointerLock && document.pointerLockElement) { try { document.exitPointerLock(); } catch { /* ignore */ } }
  }
  function closeAll() { fullMap.close(); settings.close(); about.close(); help.close(); bag.close(); standing.close(); wheel.close(); sheet.close(); banner.close(); chat.closeModals(); stopNote.close(); api.onboard?.closeRename?.(); hudSearch.blur(); syncModal(); }
  function openMap(opts) { settings.close(); about.close(); help.close(); bag.close(); standing.close(); wheel.close(); sheet.close(); hudSearch.blur(); fullMap.open(opts || {}); syncModal(); }
  function openSettings() { fullMap.close(); about.close(); help.close(); bag.close(); standing.close(); wheel.close(); sheet.close(); settings.open(); settings.refresh(); syncModal(); }
  function openAbout() { fullMap.close(); settings.close(); help.close(); bag.close(); standing.close(); wheel.close(); sheet.close(); about.open(); syncModal(); }
  function openHelp(tab) { if (help.isOpen) { help.close(); return; } if (banner.isOpen || chat.modalOpen) return; closeAllExcept(); sheet.close(); helpHint.dismiss(); help.open(tab); syncModal(); }
  function openBag(tab) { if (econOn() && !bag.isOpen) { if (banner.isOpen || chat.modalOpen) return; bagNew = false; bagDot.hidden = true; api.econ.toggleInventory(tab); return; } openHuntBag(tab); }
  // the hunt's bag: with ECON on it is the Inventory window's Finds tab
  function openHuntBag(tab) { if (bag.isOpen) { bag.close(); return; } if (!huntActive(api) || banner.isOpen || chat.modalOpen) return; closeAllExcept(); sheet.close(); bagNew = false; bagDot.hidden = true; bag.open(tab); syncModal(); }
  function openStanding() { if (!huntActive(api)) return; closeAllExcept(); sheet.close(); standing.open(); syncModal(); }
  const satProbe = h('div', 'hud-sat-probe'); satProbe.setAttribute('aria-hidden', 'true'); satProbe.style.cssText = 'position:absolute;top:0;left:0;width:0;height:var(--sat,0px);visibility:hidden;pointer-events:none';
  function showCaption(text) {
    caption.textContent = text;
    // laid out at its usual place first, then lifted clear of the controls on screen (caption.js; issue #39). The
    // offsets are the layout box: the entrance animation's transform does not move them.
    caption.style.removeProperty('--cap-lift');
    const base = root.getBoundingClientRect(), x = base.left + caption.offsetLeft, y = base.top + caption.offsetTop;
    const drawn = (el) => { if (el === caption || el.closest('[hidden]') || !el.getClientRects().length) return false; const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && Number(cs.opacity) !== 0; };
    const obstacles = [...root.querySelectorAll(CAPTION_CLEAR)].filter(drawn).map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
    // the caption may not go above the safe area's top (a notch): a probe as tall as --sat measures it
    if (!satProbe.isConnected) root.append(satProbe);
    const lift = captionLift({ box: { left: x, top: y, right: x + caption.offsetWidth, bottom: y + caption.offsetHeight }, obstacles, ceil: base.top + satProbe.getBoundingClientRect().height });
    if (lift) caption.style.setProperty('--cap-lift', lift + 'px');
    caption.classList.remove('show'); void caption.offsetWidth; caption.classList.add('show');
  }
  function goTo(place) {
    api.teleportToPlace(place);
    closeAll();
    hudSearch.clear();
    showCaption(place.name);
  }

  keepButtonKeys();
  // Capture: an open dialogue takes E / Enter / Space before the engine's jump, and before a quest card on the same key.
  window.addEventListener('keydown', (e) => {
    if (!visible || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    if (typing) return;
    if (buttonKeepsKey(e)) return;
    // A held Space used to return on e.repeat before the key was stopped, so the repeat reached the jump.
    if (dlg.isOpen && !anyOpen() && (e.code === 'KeyE' || e.code === 'Space' || e.key === 'Enter')) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) dlg.advance();
    }
  }, true);
  window.addEventListener('keydown', (e) => {
    if (!visible || e.ctrlKey || e.metaKey || e.altKey) return;
    if (api.onboard?.modalOpen) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); api.onboard.closeRename?.(); syncModal(); return; }
      if (buttonKeepsKey(e) || e.key === 'Tab') return;
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      e.stopPropagation();
      return;
    }
    if (api.activateYearControl?.(e)) return; // @september
    const t = e.target;
    const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    if (e.key === 'Escape') {
      // VITE_ECON=1 only (folded away otherwise): while an MMO or ECON window is open the HUD yields this key entirely
      // (no preventDefault, no panel closed). That window is the top layer (z 31 over the HUD's panels): its own Esc
      // listener closes it, and a HUD panel closes on a later Esc. The key goes on, so later listeners still hear it.
      if (import.meta.env.VITE_ECON === '1' && (api.mmo?.windows?.top?.() || api.econ?.layersOpen)) return;
      // one Esc, one layer (esc.js): a key from inside a whisper window never also deselects the person or closes twice
      const plan = escPlan({ panelOpen: anyOpen(), typing, chatActive: !!chat.isActive, dialogueOpen: dlg.isOpen, targetOpen: target.isOpen, inThread: !!(t && t.closest && t.closest('.sw-thread')) });
      if (plan.act) e.preventDefault();
      if (plan.act === 'panels') { closeAll(); if (plan.blur && t.blur) t.blur(); }
      else if (plan.act === 'chat') { if (plan.blur && t.blur) t.blur(); chat.closeActive?.(); }
      else if (plan.act === 'dialogue') dlg.close();
      else if (plan.act === 'target') { if (typeof api.select === 'function') api.select(null); target.hide(); }
      if (plan.stop) e.stopPropagation();
      return;
    }
    if (typing) return;
    // A focused button of an open MMO window, a duel invite or the open calm menu list keeps Enter and Space: they press
    // it. They are not the chat key, a dialogue's next line or a jump there (issue #105: the keyboard reaches the menu).
    // Nothing is stopped here: the button and its own listeners must hear the key (keepButtonKeys stops it later).
    if (buttonKeepsKey(e)) return;
    if (e.code === 'KeyG' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) toggleWheel(); return; }
    if (e.code === 'KeyC' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) openSheet(); return; }
    if (e.code === 'KeyH' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) openHelp(); return; }
    if (e.code === 'KeyI' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) openBag(); return; }
    if (/^Digit[1-8]$/.test(e.code) && !e.shiftKey && (wheel.isOpen || !anyOpen())) {
      e.preventDefault(); e.stopPropagation();
      const n = parseInt(e.code.slice(5), 10) - 1;
      // the Adventurer quick bar takes the number keys; otherwise they are the plain emote shortcuts
      if (!e.repeat) { if (!wheel.isOpen && qbar.isShown) qbar.trigger(n); else wheel.emoteByIndex(n); }
      return;
    }
    if (e.key === 'Enter' && chat.isVisible && !anyOpen() && !root.classList.contains('mmo-has-win') && !e.repeat) { e.preventDefault(); e.stopPropagation(); chat.focusInput(); return; }
    if (e.key === 'm' || e.key === 'M') { e.preventDefault(); e.stopPropagation(); fullMap.isOpen ? closeAll() : openMap(); return; }
    if (e.key === '/') {
      e.preventDefault(); e.stopPropagation();
      if (fullMap.isOpen) fullMap.focusSearch();
      else if (api.isMobile || getComputedStyle(tc).display === 'none') openMap({ focusSearch: true });
      else { settings.close(); about.close(); syncModal(); hudSearch.focus(); }
      return;
    }
    // while a panel is open the game must not move behind it (key-ups still pass so nothing sticks)
    if (anyOpen()) e.stopPropagation();
  }, true);

  let lastMode = null, lastTime = '', lastWx = '', lastLv = '', lastAdv = null, lastBar = null;
  function refreshLevel() {
    const pr = api.progress;
    lvChip.hidden = !pr;
    if (!pr) return;
    const bi = getLook(api).banner;
    const col = bi >= 0 && bi < BANNERS.length ? cssHex(BANNERS[bi].color) : '';
    const k = pr.level + '|' + Math.floor(pr.xp) + '|' + pr.xpToNext + '|' + col;
    if (k === lastLv) return; lastLv = k;
    lvTxt.textContent = 'Lv ' + pr.level;
    lvFill.style.width = Math.max(0, Math.min(100, pr.xp / pr.xpToNext * 100)).toFixed(0) + '%';
    lvChip.style.setProperty('--bn', col || '#8fb8ee');
    lvChip.title = 'Level ' + pr.level + ', ' + Math.floor(pr.xp) + ' of ' + pr.xpToNext + ' XP. Character sheet (C)';
  }
  function refreshAdv() {
    const a = adv();
    const st0 = settingsHooks.read();
    const showBar = a && st0.quickBar !== false && !(api.isMobile && chat.isOpen);
    if (a !== lastAdv) { lastAdv = a; if (!a) target.hide(); }
    if (showBar !== lastBar) { lastBar = showBar; qbar.setShown(showBar); root.classList.toggle('has-bar', showBar); }
    if (!a || st0.targetSelect === false) { if (target.isOpen) target.hide(); }
  }
  function refreshChips() {
    const p = api.getPlayer(); const a = api.getAtmosphere() || {};
    const mode = p && p.mode === 'broom' ? 'broom' : 'walk';
    if (mode !== lastMode) {
      lastMode = mode;
      if (mode !== 'broom') {
        modeChip.innerHTML = ICONS.walk + '<span>Walking</span>';
        modeChip.title = api.fly ? 'Get on the broom (T)' : 'Walking';
      }
      if (touch) touch.syncMode(mode);
    }
    refreshLevel(); refreshBag();
    const tt = typeof a.hours === 'number' ? fmtTime(a.hours) : '';
    const tk = tt + '|' + timeOverridden + '|' + !!a.isNight;
    if (tk !== lastTime) {
      lastTime = tk;
      timeChip.innerHTML = (a.isNight ? ICONS.moon : ICONS.sun) + `<span>${tt}</span>` + (timeOverridden ? '<i class="chip-flag">set</i>' : '');
      timeChip.title = 'Reno time. Tap to change time and weather.';
    }
    const w = a.weather || {};
    const wk = (w.label || '') + '|' + w.tempC + '|' + w.code + '|' + !!a.isNight;
    if (wk !== lastWx) {
      lastWx = wk;
      const temp = tempText(w.tempC);
      wxChip.innerHTML = weatherIcon(w, a.isNight) + `<span>${w.label ? w.label.replace(/</g, '&lt;') : 'Weather'}</span>` + (temp ? `<span class="chip-temp">${temp}</span>` : '');
      wxChip.title = typeof w.tempC === 'number' ? Math.round(w.tempC) + '°C' + (w.source === 'live' ? ', live from Open-Meteo' : '') : '';
    }
    presence.update();
    visitor?.update();
    refreshAdv();
    sheet.refresh();
    target.refresh();
    settings.refresh();
  }

  return {
    el: root,
    show() {
      visible = true; root.hidden = false;
      chat.bind(); stopNote.update(); events.check(); progress.check(); huntWatch.check(); refreshBag();
      helpHint.start();
      // first entry: pick a banner once (not in screenshot / camera-test mode)
      if (!api.deferYearBanner?.() && !api.deferFirstPopups?.()) // @first-year
      if (!bannerChosen() && !/[?&](shot|cam|nobanner)\b/.test(location.search)) setTimeout(() => { if (visible && !anyOpen() && !bannerChosen()) { banner.open(); syncModal(); } }, 700);
      refreshChips(); minimap.build();
      if (!api.isMobile) { hint.classList.add('show'); setTimeout(() => hint.classList.remove('show'), 16000); }
      else showCaption('Drag to look around');
    },
    update(dt) {
      if (!visible) return;
      minimap.update(dt);
      chat.update(dt); stopNote.update(); dlg.update();
      events.check(); progress.check(); huntWatch.check();
      const hasChat = !!chat.isVisible, chatOpen = !!chat.isOpen;
      if (hasChat !== lastHasChat) { lastHasChat = hasChat; root.classList.toggle('has-chat', hasChat); }
      if (chatOpen !== lastChatOpen) { lastChatOpen = chatOpen; root.classList.toggle('chat-open', chatOpen); }
      qbar.update();
      chipClock -= dt;
      if (chipClock <= 0) { chipClock = 0.25; refreshChips(); }
    },
    prepare() { minimap.build(); },
    openMap, closeAll, syncModal, openHelp, openBag, openHuntBag, openStanding, openBanner,
    closeMap() { fullMap.close(); syncModal(); }, // the map alone (one window at a time, src/ui/calm/phone/one-modal.js): its × closes every HUD panel
    get bag() { return bag; }, get standing() { return standing; }, get help() { return help; },
    showDialogue: (npc) => dlg.open(npc), closeDialogue: () => dlg.close(), setTalkHint: (t) => dlg.setTalkHint(t), showToast: (t, opts) => dlg.showToast(t, opts),
    get chat() { return chat; },
    get isVisible() { return visible; },
  };
}
