// installPets: the wire client, the 3D pets, the HUD badge, the level-up card, the Companion Pets
// window, and the Bag's pet button and tile hooks. No CSS import here, so node --test can load it.
import { createLayers } from '../econ/layers.js';
import * as inventoryMod from '../econ/inventory.js';
import { petByKind, petBySpecies, petDisplayName, petLevelOfXp } from '../../shared/pets.js';
import { createPetClient, petShownName } from './client.js';
import { petIconSvg } from './icons.js';
import { createPetHudBadge } from './hud-badge.js';
import { createPetLevelUpBanner } from './levelup.js';
import {
  createPetPanel, decoratePetSlot, isBoundPet, petActState, petProgressOf, petTipLines,
} from './panel.js';
import { createPetRenderer as builtinRenderer } from './render.js';

function iconFor(info) {
  if (typeof info === 'string') return petByKind(info) || petBySpecies(info) ? petIconSvg(info) : null;
  if (!info || typeof info !== 'object') return null;
  const kind = typeof info.kind === 'string' ? info.kind : '';
  const species = typeof info.species === 'string' ? info.species : '';
  if (info.category !== 'pet' && !petByKind(kind) && !petBySpecies(species)) return null;
  return petIconSvg(species || kind);
}

/**
 * Wire pets into a running game. `engine` has net and step; `api.econ` is the economy; `ui.showToast` speaks.
 * -> the public pets api, or null when there is no engine.
 */
export function installPets(engine, api, ui, opts = {}) {
  if (!engine) return null;
  const doc = opts.doc || globalThis.document;
  const win = opts.win || globalThis.window;
  const net = engine.net;
  const Renderer = opts.createRenderer || opts.createPetRenderer || builtinRenderer;
  const reducedMotion = opts.reducedMotion || (() => {
    try { return !!win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches; } catch { return false; }
  });
  let disposed = false;

  const client = createPetClient(net, opts.timers || {});
  let renderer;
  try {
    renderer = Renderer(engine, {
      reducedMotion,
      isLocalFlying: () => Boolean(api?.fly?.flying),
    });
  } catch (e) {
    console.error('[pets] renderer', e);
    renderer = { sync() {}, triggerFx() {}, update() {}, getTags: () => [], getState: () => ({}), dispose() {} };
  }

  const layers = (api?.mmo?.layers && typeof api.mmo.layers.open === 'function')
    ? api.mmo.layers
    : createLayers({ api, doc, win });
  const toast = (t) => { if (t) ui?.showToast?.(t); };
  const econClient = api?.econ?.client || api?.econ?._?.client || null;
  const inv = api?.econ?.inventory || api?.econ?._?.inv || null;

  function guideTo(placeName) {
    if (!placeName) return false;
    try {
      if (typeof api?.guide?.goTo === 'function') return api.guide.goTo(placeName) ?? true;
      if (typeof api?.questGuide?.goTo === 'function') return api.questGuide.goTo(placeName) ?? true;
    } catch (e) { console.error('[pets] guide', e); }
    const places = [
      ...(Array.isArray(api?.places) ? api.places : []),
      ...(Array.isArray(engine?.world?.places) ? engine.world.places : []),
    ];
    const want = String(placeName).toLowerCase();
    const p = places.find((x) => typeof x?.name === 'string' && (
      x.name.toLowerCase() === want || (Array.isArray(x.aka) && x.aka.some((a) => String(a).toLowerCase() === want))
    ));
    if (p && Number.isFinite(p.x) && Number.isFinite(p.z)) {
      const pin = {
        id: 'quest:pet-stall', kind: 'point', name: p.name, label: p.name,
        action: `Pet Stall (${p.name})`, x: p.x, z: p.z,
      };
      if (typeof api?.guide?.setPin === 'function') { api.guide.setPin(pin); return true; }
      if (typeof api?.questGuide?.setPin === 'function') { api.questGuide.setPin(pin); return true; }
      if (typeof ui?.openMap === 'function') { ui.openMap({ focus: { x: p.x, z: p.z } }); return true; }
    }
    toast(`Walk to ${placeName}.`);
    return false;
  }

  const levelup = createPetLevelUpBanner({ doc, reducedMotion, ...(opts.timers || {}) });
  const panel = createPetPanel({
    client, econClient, layers, toast, guideTo, doc,
    autoFocus: () => !api?.isMobile,
  });
  const badge = createPetHudBadge({
    client,
    doc,
    onOpen: () => { if (!disposed) panel.open({ tab: 'companion' }); },
  });
  const hudHost = doc?.querySelector?.('.ui-hud') || doc?.getElementById?.('ui') || doc?.body;
  if (badge?.el && hudHost && badge.el.parentNode !== hudHost) hudHost.append(badge.el);

  function ownerBlocked(connId) {
    try {
      const chat = api?.net?.chat;
      const mmo = api?.mmo;
      if (typeof chat?.isBlocked === 'function' && chat.isBlocked(connId)) return true;
      if (typeof mmo?.isBlocked === 'function' && mmo.isBlocked(connId)) return true;
      const pl = engine?.net?.players?.get?.(connId);
      const name = pl?.name;
      if (name && typeof chat?.isBlocked === 'function' && chat.isBlocked(name)) return true;
      if (name && typeof mmo?.isBlocked === 'function' && mmo.isBlocked(name)) return true;
    } catch { /* a block-list throw must not drop the pet */ }
    return false;
  }

  function syncWorld() {
    if (disposed) return;
    const active = client.cfg.on ? client.state?.active : null;
    const local = active?.species ? {
      species: active.species,
      name: petShownName(active),
      level: petLevelOfXp(active.xp).level || active.level || 1,
    } : null;
    const remotes = new Map();
    if (client.cfg.on) {
      for (const [id, e] of client.near) {
        const blocked = ownerBlocked(id);
        remotes.set(id, {
          id,
          species: e.species,
          name: blocked ? petDisplayName(e.species, '') : petDisplayName(e.species, e.name),
          level: e.level || 1,
          blocked,
        });
      }
    }
    try { renderer.sync({ local, remotes }); } catch (e) { console.error('[pets] sync', e); }
  }

  const headerBtn = doc.createElement('button');
  headerBtn.type = 'button';
  headerBtn.className = 'econ-btn pet-bag-btn';
  headerBtn.textContent = 'Pets';
  headerBtn.setAttribute('aria-label', 'Companion Pets');
  headerBtn.addEventListener('click', () => { if (!disposed) panel.toggle(); });

  function renderBagBtn() {
    const on = client.cfg.on === true;
    headerBtn.hidden = !on;
    if (on) headerBtn.removeAttribute('hidden');
    else headerBtn.setAttribute('hidden', '');
    const active = on && client.state?.active ? client.state.active : null;
    const level = active ? petProgressOf(active).level : 0;
    const shown = active ? petShownName(active) : '';
    headerBtn.textContent = level ? `${shown} · Lv ${level}` : 'Pets';
    headerBtn.setAttribute('aria-label', level ? `${shown}, Level ${level}. Open Companion Pets.` : 'Companion Pets');
  }

  function usePet(item, recheck) {
    const cur = typeof recheck === 'function' ? recheck() : item;
    if (!cur || cur.id == null) return null;
    if (!isBoundPet(cur)) {
      panel.openUnsealDialog(cur, typeof recheck === 'function' ? recheck : () => cur);
      return null;
    }
    return client.summon(cur.id, { mode: 'toggle' });
  }

  const part = {
    headerBtn,
    iconFor,
    decorateSlot(slotEl, item, info) { decoratePetSlot(slotEl, item, info, client); },
    tipLines(item, info) { return petTipLines(item, info, client); },
    actState(item, info) { return petActState(item, info, client); },
    onName(item) { panel.open({ tab: 'companion', focusRenameKind: item?.kind }); },
    usePet,
    render: renderBagBtn,
  };

  if (typeof inventoryMod.setPetIconProvider === 'function') inventoryMod.setPetIconProvider(petIconSvg);
  try { inv?.setPetPart?.(part); } catch (e) { console.error('[pets] bag', e); }

  const prevStep = engine.step;
  const baseStep = typeof prevStep === 'function' ? prevStep.bind(engine) : null;
  const step = (dt) => {
    baseStep?.(dt);
    if (disposed) return;
    try { renderer.update(dt); } catch (e) { console.error('[pets] update', e); }
  };
  if (baseStep) engine.step = step;
  if (net) net.petTags = () => renderer.getTags();

  function refreshBag() {
    renderBagBtn();
    try { badge.render(); } catch (e) { console.error('[pets] badge', e); }
    try { panel.render(); } catch (e) { console.error('[pets] panel', e); }
    try { inv?.render?.(); } catch (e) { console.error('[pets] bag', e); }
  }

  const offs = [];
  offs.push(client.on('state', () => { syncWorld(); refreshBag(); }));
  offs.push(client.on('near', () => { syncWorld(); }));
  offs.push(client.on('cfg', () => { syncWorld(); refreshBag(); }));
  offs.push(client.on('holder', () => { syncWorld(); refreshBag(); }));
  offs.push(client.on('levelup', (ev) => {
    try { renderer.triggerFx('local'); } catch (e) { console.error('[pets] fx', e); }
    levelup.show(ev);
    refreshBag();
  }));
  offs.push(client.on('nearFx', (id) => {
    try { renderer.triggerFx(id); } catch (e) { console.error('[pets] fx', e); }
  }));
  if (econClient?.on) offs.push(econClient.on('state', () => { refreshBag(); }));
  renderBagBtn();
  syncWorld();

  function open(opts) { return panel.open(opts); }
  function close() { panel.close(); }
  function toggle() { panel.toggle(); }

  const publicApi = {
    client,
    panel,
    badge,
    renderer,
    open,
    close,
    toggle,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const off of offs) { try { off?.(); } catch { /* ignore */ } }
      offs.length = 0;
      if (engine.step === step) engine.step = prevStep;
      if (net?.petTags) delete net.petTags;
      try { panel.dispose(); } catch (e) { console.error('[pets]', e); }
      try { badge.dispose(); } catch (e) { console.error('[pets]', e); }
      try { levelup.dispose(); } catch (e) { console.error('[pets]', e); }
      try { renderer.dispose(); } catch (e) { console.error('[pets]', e); }
      try { client.dispose(); } catch (e) { console.error('[pets]', e); }
      if (api && api.pets === publicApi) api.pets = null;
    },
  };
  if (api) api.pets = publicApi;
  return { ...publicApi, levelup, part };
}
