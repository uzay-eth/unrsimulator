// installEcon: inventory window, chest / book / wear use, degree plan, study tasks
// (docs/designs/econ-books-market.md sections 2-6, 9, 11). Reads YEAR's state through api.academics (never its
// protocol); talks to the server only through net.sendExt. No CSS import here, so node --test can load it.
// Declaring a major is YEAR's Level-5 Declare Your Major window (src/year/academics/declare-gate.js) alone: the
// server runs ECON's onDeclaredInTx inside that declaration, and the degree plan and study tasks show from the next
// econ_state. While that window or a class mini-game shows (layers.js modalShowing), no ECON window opens, open ones
// close, and the dock, the task dialogue and the Market prompt step aside.
import { courseById } from '../../shared/academics.js';
import { LESSON_BOOKS, OWNER_ANSWERS } from '../../shared/econ.js';
import { guideToPlace } from '../year/academics/declare-ui.js';
import { money, moneyName } from './money.js';
import { openSignupOn } from '../ui/social/student.js';
import { visitorPlays } from '../playfirst/flag.js';
import { bagNote } from '../playfirst/copy.js';
import { huntFinds, watchFinds } from './finds.js';
import { createEconClient } from './client.js';
import { createLayers, hudBusy } from './layers.js';
import { createInventory, WAIT_TEXT } from './inventory.js';
import { bookHint, bookLines, createReader, lessonBooksText, readResultText, yearView } from './books.js';
import { createGuide } from './guide.js';
import { mountCharacterSections, renderPlan, renderWear } from './character.js';
import { createDock } from './dock.js';
import { errorText, ERROR_TEXT } from './errors.js';
import { courseCode, itemInfo, pageLabel } from './model.js';

/**
 * Toast text for a successful action (null = say nothing; the inventory tells chest/book/wear results itself).
 * Numbers come only from the server's econ_result (what was gained or paid in that action), never from the client's
 * guess, and no toast states a money total: the window shows the total from the next econ_state.
 */
export const SESSION_CHEST_TEXT = '+1 Book Chest for your class session.';

export function okText(action, meta = null, res = null, opts = null) {
  const amt = (k) => (Number.isInteger(res?.[k]) && res[k] > 0 ? res[k] : null);
  const cOpts = opts && typeof opts === 'object' ? opts : undefined;
  switch (action?.t) {
    case 'econ_task': {
      // v3 D2: every claim gives a Book Chest (chest: 1); the first claims of a Reno day also pay the bonus (silver and
      // xp above 0), and only then does the toast name it. pending: 1 when the chest went to Pending.
      const parts = [];
      const chests = amt('chest'), silver = amt('silver'), xp = amt('xp');
      if (chests) parts.push(`+${chests} Book Chest${chests > 1 ? 's' : ''}`);
      if (silver) parts.push(`+${money(silver)}`);
      if (xp) parts.push(`+${xp} XP`);
      const where = chests && res?.pending === 1 ? ' The chest is in Pending.' : '';
      return parts.length ? `Study task done: ${parts.join(', ')}.${where}` : 'Study task done.';
    }
    case 'econ_enrol': {
      const c = courseById(action.courseId, cOpts);
      return `Enrolled in ${courseCode(action.courseId, cOpts)}${c ? ' (' + c.title + ')' : ''}.`;
    }
    case 'econ_unenrol': return `Dropped ${courseCode(action.courseId, cOpts)}. Books you read for it are kept.`;
    case 'econ_page_buy': return Number.isInteger(meta?.page) ? `Inventory page ${pageLabel(meta.page)} unlocked.` : 'Inventory page unlocked.';
    case 'econ_destroy': return 'Destroyed.';
    case 'econ_unwear': return 'Taken off.';
    case 'econ_claim_pending': return 'Moved into your inventory.';
    case 'econ_counter_sell': {
      const n = Number.isInteger(res?.qty) && res.qty > 0 ? res.qty : Number(action.qty) || 1;
      const kind = typeof res?.kind === 'string' ? res.kind : action.kind;
      const silver = amt('silver');
      return `Sold ${n} ${itemInfo(kind).name}${n > 1 ? 's' : ''}${silver ? ' for ' + money(silver) : ''}.`;
    }
    case 'econ_store_buy': {
      const price = amt('price');
      return `Bought ${itemInfo(action.kind).name}${price ? ' for ' + money(price) : ''}.`;
    }
    default: return null;
  }
}

/**
 * loadMarket: () => import('./market-index.js') in a VITE_ECON_MARKET=1 build, else null. src/main.js decides it at its
 * top level (a constant there is what lets Rollup drop the chunk from a build with the switch off).
 */
export function installEcon(engine, api, ui, { doc = document, win = window, loadMarket = null, timers = null } = {}) {
  const net = engine.net;
  const year = api.academics || null;
  // timers: the client's (its hello wait under the lock, spec 10), the Bag's (the chest lid) and the Market's, for a
  // test's own clock
  const client = createEconClient({ net, year, ...(timers || {}) });
  const layers = createLayers({ api, doc, win });
  // ECON's toasts go through the game's one shared toast (src/ui/dialogue.js). The text of ECON's last one is kept so
  // that an identity reset can take it down (a sale's receipt never stays on the next holder's HUD), but only while the
  // shared toast still shows exactly that text: a toast another part of the game said since is never touched.
  let lastToast = null;
  const toast = (t) => { if (t) { lastToast = String(t); ui?.showToast?.(t); } };
  function hideOwnToast() {
    const text = lastToast;
    lastToast = null;
    if (!text) return;
    try {
      for (const el of doc.querySelectorAll?.('.toast') || []) if (!el.hidden && el.textContent === text) el.hidden = true;
    } catch { /* never in the way of the reset */ }
  }
  const reducedMotion = () => { try { return !!win.matchMedia?.('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

  // A visitor's Bag: the state shown is a guest holder's (YEAR's holderKind 'guest'; the client shows a state only while
  // the link's auth agrees, so no account is signed in) and this server has sign-in. A guest's progress is not saved,
  // and a sign-up carries its Wolf Bucks and items into the new account (the server's first merge into an account).
  // The words follow the game's other sign-up lines (src/ui/social/student.js, src/onboard/create.js).
  const visitorNote = () => {
    if (!net?.features?.auth || net?.auth?.account) return null;
    if (year?.getState?.()?.holderKind !== 'guest') return null;
    if (visitorPlays(net)) return bagNote(net, moneyName); // PLAY_FIRST: kept in this browser (src/playfirst/copy.js)
    return openSignupOn(net)
      ? `Visitors have no saved progress: sign up with any email to keep your ${moneyName} and items.`
      : `Visitors have no saved progress: sign in with your UNR e-mail to keep your ${moneyName} and items.`;
  };
  const catalogOpts = () => ({ credits120: !!year?.credits120Active });
  const guardOnline = () => { if (client.canAct) return true; toast('Not connected to the campus server right now.'); return false; };
  const sent = (req, key) => { if (req == null && client.canAct && client.isBusy?.(key) && client.waiting) toast(WAIT_TEXT); return req; };
  // the bookstore counter in the Joe, where a book with no course can be sold: the guide pin (no map marker of ECON's)
  const JOE_PIN = 'econ-joe';
  const showJoe = () => {
    // the counter's own map place (src/main.js, ECON builds), else the Joe itself
    const w = engine.world || api.world;
    const title = 'Sell Skill Books at the bookstore counter';
    const res = guideToPlace(api, ui, w, { id: JOE_PIN, place: 'Bookstore counter', title }) || guideToPlace(api, ui, w, { id: JOE_PIN, place: OWNER_ANSWERS.marketPlace, title });
    if (!res) toast(`${OWNER_ANSWERS.marketPlace} is not on the map yet.`);
    return res;
  };
  // a guide pin to one of ECON's places by its map name (the market chunk's board): ids start with "econ-"
  const showPlace = (id, place, title) => guideToPlace(api, ui, engine.world || api.world, { id: 'econ-' + id, place, title });
  const reader = createReader({ client, layers, year, toast, autoFocus: () => !api.isMobile, guardOnline, sent, onShowJoe: showJoe });
  const inv = createInventory({
    client, layers, toast, reducedMotion, visitorNote,
    readBook: (it, recheck) => reader.open(it, recheck),
    bookHint: (it) => bookHint(client.state, yearView(year), it),
    bookLines: (it) => bookLines(client.state, yearView(year), it),
    catalogOpts,
    // the hunt's finds in the Bag's one grid (finds.js): shown, never acted on
    finds: () => huntFinds(api),
    autoFocus: () => !api.isMobile,
    doc, win,
    ...(timers || {}),
  });

  const kindOf = (itemId) => (client.state?.items || []).find((it) => it.id === itemId)?.kind;
  let wearInBag = false; // WARDROBE: true once src/wardrobe shows the wear slots in the Bag (wearMovedToBag below)
  const sections = mountCharacterSections({
    api,
    doc,
    sections: [
      {
        id: 'econ-plan', order: 15, cls: 'econ-plan-host', label: 'Degree plan',
        render(el) {
          const st = client.state;
          if (!client.active || !st || st.student === false) { el.replaceChildren(); return false; }
          return !!renderPlan(el, {
            year: year?.getState?.(), state: st,
            onEnrol: (id) => { if (!client.enrol(id) && !client.canAct) toast('Not connected to the campus server right now.'); },
            onDrop: (id) => { if (!client.unenrol(id) && !client.canAct) toast('Not connected to the campus server right now.'); },
          });
        },
      },
      {
        id: 'econ-wear', order: 20, cls: 'econ-wear-host', label: 'Wearing',
        render(el) {
          const st = client.state;
          if (!client.active || !st || wearInBag) { el.replaceChildren(); return false; } // WARDROBE: the Bag has them then
          renderWear(el, { state: st, onUnwear: (slot) => { if (!client.unwear(slot) && !client.canAct) toast('Not connected to the campus server right now.'); } });
          return true;
        },
      },
    ],
  });

  // the dialogue, the Joe prompt and the dock card decide in turn within one frame (each may give way to the one
  // before it on a phone): a change in one re-decides the next at once
  const dock = createDock({ api, ui, engine, client, year, toast, doc, win, onDlg: () => market?.refresh?.() });

  // the first-time books guide (guide.js): in the ECON column under the task dialogue, or at the top of the open Bag
  const guideHud = doc.createElement('div');
  guideHud.className = 'econ-guide-host is-hud';
  guideHud.hidden = true;
  dock.col.insertBefore(guideHud, dock.el);
  const guide = createGuide({
    client, year,
    hosts: { hud: guideHud, bag: inv.guideHost },
    bagOpen: () => inv.isOpen,
    openBag: () => publicApi.openInventory(),
    // the HUD card gives way to a modal, a busy HUD card and the task dialogue (the order of layers.js)
    hidden: () => !client.active || layers.blocked || hudBusy(doc) || !dock.dlg.hidden,
  });

  // the Market chunk: fetched once the server says the market is on (or read-only), never before
  let market = null;
  let marketLoad = null;
  let marketSpot = null;
  let disposed = false;
  function wantMarket() {
    if (!loadMarket || market || marketLoad || disposed || !client.active || client.cfg.market === 'off') return marketLoad;
    marketLoad = Promise.resolve()
      .then(() => loadMarket())
      .then((m) => {
        if (disposed) return null;
        market = m.installMarket({ client, layers, inv, toast, doc, win, ...(timers || {}), autoFocus: () => !api.isMobile, closePanels: () => ui?.closeMap?.(),
          // the board's place: the player's position (display only), the catalogue for the search, the way there
          player: () => (typeof api?.getPlayer === 'function' ? api.getPlayer() : engine?.player) || null,
          extraPlace: () => marketSpot, places: () => api?.places,
          catalogOpts, showPlace,
          onPrompt: () => dock.settle(), host: () => { dock.mount(); return dock.col; },
          windowOpen: () => layers.count > 0 || !!api.mmo?.windows?.top?.() || layers.blocked });
        return market;
      })
      .catch((e) => { console.error('[econ] market', e); marketLoad = null; return null; });
    return marketLoad;
  }

  const refreshAll = () => {
    inv.render();
    sections.refresh();
    dock.refresh();
    try { api.characterSheetSlot?.refresh?.(); } catch {}
    try { api.academics?.refresh?.(); } catch {}
    try { api.mmo?.character?.refresh?.(); } catch {}
  };
  const offs = [
    client.on('state', refreshAll),
    // another holder (client.js resetIdentity): the Bag, the card, the Character sections repaint from no state (each
    // module closes its own dialogs and timers on the same event: inventory.js, dock.js, market.js, market-install.js)
    client.on('holder', () => { hideOwnToast(); refreshAll(); }),
    // an action went or was answered (CI3-2): Joe's buttons show their action's busy key (disabled while unanswered)
    client.on('pending', () => inv.render()),
    client.on('cfg', (cfg) => { if (!cfg.on) inv.close(); refreshAll(); wantMarket(); }),
    client.on('result', (res) => {
      dock.onResult(res);
      if (!res.ok) {
        const a = res.action || {};
        toast(errorText(res.code, { ...a, ...res, credits120: !!year?.credits120Active, kind: res.kind || a.kind || kindOf(a.itemId) || res.meta?.kind }));
        return;
      }
      if (res.action?.t === 'econ_use') { inv.onUseResult(res); return; }
      // a read: the bar as it is now, and "Course passed: …" with what each passed course paid (the server's answer)
      if (res.action?.t === 'econ_read') { toast(readResultText(res, catalogOpts())); inv.sayPaid(res); return; }
      if (res.action?.t === 'econ_guide_done') return;
      toast(okText(res.action, res.meta, res, { credits120: !!year?.credits120Active }));
    }),
    // a counted class session gave a Book Chest (v3 D3): told once, when econ_state.lastSessionChest rises (client.js
    // takes the first value after a connect, a reconnect or a holder change as the baseline, so none of those toasts)
    client.on('session_chest', () => toast(SESSION_CHEST_TEXT)),
    // a lesson gave Skill Books: told once, when econ_state.lastLessonBooks changes (the first one after a connect, a
    // reconnect or a holder change is the baseline: a grant made while away shows only in the bar)
    client.on('lesson_books', (g) => toast(lessonBooksText(g, catalogOpts(), LESSON_BOOKS))),
    // another holder: a way to the Joe (or another ECON place) shown for the last one goes too
    client.on('holder', () => {
      try { if (String(api?.guide?.getPin?.()?.id || '').startsWith('quest:econ-')) api.guide.clearPin?.(); } catch {}
    }),
  ];
  // the Declare window or a class mini-game came up: ECON's windows close and the dock / prompt step aside at once
  // (the 4 Hz update below catches anything else). YEAR's own listeners show those modals first (installed earlier);
  // a class game mounts from a lazy chunk, so its challenge is looked at once more after this turn.
  const yieldToModal = () => { layers.sweep(); dock.refresh(); market?.refresh?.(); };
  if (year?.on) {
    offs.push(year.on('change', () => { sections.refresh(); yieldToModal(); }));
    offs.push(year.on('challenge', () => { Promise.resolve().then(yieldToModal); }));
    // session hint: YEAR's lesson start bar asked for a pass or an enrolment (the book gate, spec 9 / 10.2)
    offs.push(year.on('error', (m) => {
      if (!client.active || !m) return;
      if (m.code === 'needs_pass' || m.code === 'not_enrolled') toast(errorText(m.code, { ...m, credits120: !!year?.credits120Active }));
      // the course's lessons are all counted: the rest comes from reading (YEAR has no sentence for this code)
      else if (m.code === 'lessons_done') toast(ERROR_TEXT.lessons_done);
    }));
  }

  const finds = watchFinds(api, inv); // the finds follow the hunt live
  let guideAcc = 0;
  const prevUpdate = ui?.update;
  if (typeof prevUpdate === 'function') {
    ui.update = function (dt) {
      prevUpdate.call(this, dt);
      finds.tick(dt);
      layers.sweep();
      dock.update(Number.isFinite(dt) ? dt : 0.016);
      guideAcc += Number.isFinite(dt) ? dt : 0.016;
      if (guideAcc >= 0.25) { guideAcc = 0; guide.render(); }
      market?.update(Number.isFinite(dt) ? dt : 0.016);
    };
  }

  const publicApi = {
    version: 1,
    get active() { return client.active; },
    get state() { return client.state; },
    /** The I key / Bag button (src/ui/hud.js openBag): opens or closes the Inventory window. A tab hud.js may pass is
     * not ECON's: the Bag is one grid (the hunt's finds after the slots). */
    toggleInventory() { if (!client.active || (layers.blocked && !inv.isOpen)) return false; ui?.closeMap?.(); inv.toggle(); return true; },
    openInventory() { if (!client.active || layers.blocked) return false; if (!inv.isOpen) { ui?.closeMap?.(); inv.open(); } return true; },
    closeInventory: () => inv.close(),
    get inventoryOpen() { return inv.isOpen; },
    /** The Market window (VITE_ECON_MARKET=1 builds, once the server has the market on); tab: buy | sell | mine | hist. */
    openMarket(tab) { if (!market || layers.blocked) return false; ui?.closeMap?.(); return market.open(tab); },
    /** Optional second trading spot for the Quad stall and 3D board ({ x, z, r }); null clears it. */
    setMarketSpot(spot) {
      marketSpot = spot && Number.isFinite(spot.x) && Number.isFinite(spot.z) && Number.isFinite(spot.r)
        ? { x: spot.x, z: spot.z, r: spot.r } : null;
      market?.setSpot?.(marketSpot);
    },
    get marketReady() { return wantMarket(); },
    /** An ECON window or dialog is open (hud.js leaves Esc to it then: one Esc, one layer). */
    get layersOpen() { return layers.count > 0; },
    /** The Level-5 Declare window or a class mini-game shows: ECON opens nothing now. */
    get blocked() { return layers.blocked; },
    itemInfo,
    /** WARDROBE (src/wardrobe): the wear slots are in the Bag now, so the Character page stops showing its own. */
    wearMovedToBag() { wearInBag = true; sections.refresh(); },
    _: { client, inv, dock, sections, layers, reader, guide, toast, get market() { return market; } }, // WARDROBE: toast
    dispose() {
      disposed = true;
      market?.dispose();
      for (const off of offs) { try { off?.(); } catch {} }
      if (ui && ui.update !== prevUpdate) ui.update = prevUpdate;
      guide.dispose();
      reader.dispose();
      inv.dispose();
      dock.dispose();
      sections.dispose();
      layers.dispose();
      client.dispose();
      if (api.econ === publicApi) api.econ = null;
    },
  };
  api.econ = publicApi;
  win.__econ = publicApi;
  // econ_cfg may have come before this chunk loaded: ask once more now that we listen (no-op until YEAR is in)
  client.hello();
  wantMarket();
  return publicApi;
}
