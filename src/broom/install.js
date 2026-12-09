// installBroom: the Broom Master on the client (docs/designs/broom-master.md section 8). The state and the requests
// (client.js), the Master's panel (panel.js), the Bag's broom slot (bag-slot.js), the Master and his workbench at the
// fallback spot (npc.js, given as `createMaster`), and the looks and level gains of brooms in flight (src/fly, through
// api.fly.setSkins / setSkin). No CSS import here, so node --test can load it.
//
// The engine api gains `api.broom`:
//   openBroomMaster()        opens the panel, or says why not ("Land first", "The Broom Master is away"). This is the
//                            hook for whoever places the Master in the world.
//   setExternalMaster(on)    another module has placed the Master: the fallback NPC and workbench go (or come back).
//                            A module that loads first may set api.broomMasterExternal = true instead.
//   mountBagSlot(element)    draws the ridden broom as a slot that opens the list of owned brooms; -> { dispose }.
//   skin()                   the local player's { wood, level }, or null for the plain starter.
import { createLayers } from '../econ/layers.js';
import { createBroomClient } from './client.js';
import { createBroomPanel } from './panel.js';
import { createBagSlot } from './bag-slot.js';
import { CLOSED_TEXT, LAND_FIRST_TEXT } from './panel-model.js';

export const MASTER_PLACE_NAME = 'Broom Master';

export function installBroom(engine, api, ui, {
  doc = document, win = window, createMaster = null, timers = null,
} = {}) {
  const net = engine.net;
  let disposed = false;
  const client = createBroomClient({ net, flying: () => !!api.fly?.flying, ...(timers || {}) });
  const layers = createLayers({ api, doc, win });
  const hudRoot = () => doc.querySelector?.('.ui-hud') || doc.getElementById?.('ui') || doc.body;
  const toast = (t) => { if (t) ui?.showToast?.(t); };

  // ---- the panel: built on first open, nothing per frame while closed
  let panel = null;
  function openBroomMaster() {
    if (disposed) return false;
    if (!client.cfg.on) { toast(`${CLOSED_TEXT}.`); return false; }
    if (client.flying()) { toast(`${LAND_FIRST_TEXT}.`); return false; }
    if (layers.blocked) return false; // a mandatory window of another feature owns the screen
    if (!panel) {
      panel = createBroomPanel({
        root: hudRoot(), client, layers, doc, win,
        ...(timers?.setTimer ? { setTimer: timers.setTimer, clearTimer: timers.clearTimer } : {}),
      });
    }
    ui?.closeMap?.();
    panel.open();
    return !!panel.isOpen;
  }
  const closePanel = () => { if (panel?.isOpen) panel.close(); };

  // ---- flight: the local broom's look and gains follow the server's state; remote looks come from the relay
  const pushSkin = () => { try { api.fly?.setSkin?.(client.skin()); } catch (e) { console.error('[broom]', e); } };
  try { api.fly?.setSkins?.(true); } catch (e) { console.error('[broom]', e); }
  pushSkin();

  // ---- the Master and his workbench at the fallback spot
  let master = null;
  let external = api.broomMasterExternal === true;
  let place = null;
  const byName = (a, b) => String(a.name).localeCompare(String(b.name));
  function syncPlace(on) {
    if (!Array.isArray(api.places)) return;
    if (on && !place && master?.pos && Number.isFinite(master.pos.x) && Number.isFinite(master.pos.z)) {
      place = { name: MASTER_PLACE_NAME, kind: 'poi', x: master.pos.x, z: master.pos.z, aka: ['Broom upgrades', 'Broom workbench', 'Brooms'] };
      api.places.push(place);
      api.places.sort(byName);
    } else if (!on && place) {
      const i = api.places.indexOf(place);
      if (i >= 0) api.places.splice(i, 1);
      place = null;
    }
  }
  function syncMaster() {
    if (api.broomMasterExternal === true) external = true;
    const want = !disposed && client.cfg.on && !external;
    if (want && !master && typeof createMaster === 'function') {
      try { master = createMaster({ engine, api, onTalk: () => { openBroomMaster(); } }); } catch (e) { console.error('[broom]', e); master = null; }
    }
    try { master?.setVisible?.(want); } catch (e) { console.error('[broom]', e); }
    syncPlace(want && !!master);
  }

  // ---- the Bag's slot
  const slots = new Map(); // element -> slot
  function mountBagSlot(element) {
    if (disposed || !element || typeof element.append !== 'function') return { dispose() {} };
    let slot = slots.get(element);
    if (!slot) {
      slot = createBagSlot({ client, host: element, doc });
      slots.set(element, slot);
    } else {
      slot.refresh();
    }
    return { dispose() { if (slots.get(element) === slot) { slots.delete(element); slot.dispose(); } } };
  }
  // the Bag says when it opens and where a row of ours may go (src/econ/inventory.js)
  const onBagOpen = (e) => { const host = e?.detail?.extras; if (host) mountBagSlot(host); };
  doc.addEventListener?.('econ-bag-open', onBagOpen);

  // ---- wiring
  const offs = [];
  offs.push(client.on('state', () => { pushSkin(); }));
  offs.push(client.on('cfg', () => { syncMaster(); if (!client.cfg.on) pushSkin(); }));
  if (net?.on) {
    // another identity at the link: nothing the last one saw (a roll, a refusal) stays on screen
    offs.push(net.on('auth', (m) => { if (m?.state === 'signed_in' || m?.state === 'signed_out') closePanel(); }));
  }
  const onMode = (e) => { if (e?.detail?.mode === 'broom') closePanel(); };
  engine.events?.addEventListener?.('modechange', onMode);

  // once a frame: the Master's idle behaviour; a mandatory window that came up closes ours
  const prevStep = engine.step;
  const baseStep = typeof prevStep === 'function' ? prevStep.bind(engine) : null;
  const step = (dt) => {
    baseStep?.(dt);
    if (disposed) return;
    if (master) master.update?.(dt);
    if (layers.count) layers.sweep();
  };
  if (baseStep) engine.step = step;

  syncMaster();

  const publicApi = {
    version: 1,
    /** The server says the Master is open. */
    get active() { return client.cfg.on; },
    get state() { return client.state; },
    get panelOpen() { return !!panel?.isOpen; },
    openBroomMaster,
    closeBroomMaster: closePanel,
    setExternalMaster(on = true) { external = !!on; if (!on) api.broomMasterExternal = false; syncMaster(); },
    mountBagSlot,
    skin: () => client.skin(),
    _: { client, layers, get panel() { return panel; }, get master() { return master; } },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const off of offs) { try { off?.(); } catch { /* ignore */ } }
      offs.length = 0;
      doc.removeEventListener?.('econ-bag-open', onBagOpen);
      engine.events?.removeEventListener?.('modechange', onMode);
      if (engine.step === step) engine.step = prevStep;
      syncPlace(false);
      try { master?.dispose?.(); } catch (e) { console.error('[broom]', e); }
      master = null;
      for (const slot of slots.values()) slot.dispose();
      slots.clear();
      panel?.dispose();
      panel = null;
      layers.dispose();
      client.dispose();
      try { api.fly?.setSkin?.(null); api.fly?.setSkins?.(false); } catch { /* the fly system is gone */ }
      if (api.broom === publicApi) api.broom = null;
      if (win.__broom === publicApi) win.__broom = null;
    },
  };
  api.broom = publicApi;
  win.__broom = publicApi;
  return publicApi;
}
