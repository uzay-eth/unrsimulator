// The MMO shell, cut one (docs/designs/school-mmo.md; contract docs/mmo/MMO-API.md). Loaded only while the MMO switch
// is on (VITE_MMO=1): the seam in src/main.js imports this chunk lazily, so with the switch off none of it is fetched.
// It adds, over the existing HUD and without rewriting it: the Esc system window, the person menu on every person,
// quest scrolls at the left edge with a level-up moment, and an MMO bottom bar in two themes.
import './mmo.css';
import { h, cssHex, externalLink } from '../ui/util.js';
import { GITHUB_REPO_URL } from '../../shared/links.js';
import { SIMULATED_LINE } from '../ui/about.js';
import { createWindowStack } from './stack.js';
import { createBlocks, helloParts, blockedNames, previewBlocked, lineBlocked, personKeyBlocked } from './blocks.js';
import { createBlockSync } from './sync.js';
import { createInviteTracker, createCancelRace, duelIsOfOpenInvite } from './invites.js';
import { createPeople, playerRows, npcRows } from './people.js';
import { menuRows } from './menu-model.js';
import { ERRANDS, COLLECT_QUESTS, NEXT_SCROLL_DELAY_MS, QUESTS_KEY, loadState, saveState, mergeQuestState, absorbQuestSave, buildQuestLine, currentQuest, carryOverState, scrollsFor, newScrolls, questProgress, isQuestDone, errandReached, collectProgress, collectInfoForKind, pickupForQuests, createHuntPatience, mustDeclareFirst, serverAway, augustStepHeld, createWalkMeter, watchYearClaims, yearAuthoritative } from './quests.js';
import { createQuestGuide, resolvePlaceTarget } from './guide/index.js';
import { readYearSaves, readYearChapters, activeRunningYearChapter } from './guide/year.js';
import { GUIDE } from './guide/switch.js';
import { NEVADAFIT_ID, NEVADAFIT_QUEST, actionForQuest, formatCompletion, syncReturningNevadafit, mergeServerQuestsDone, applyAugustTick, watchOnboardDone, createIntroNote, createCompleteCard } from './guide/nevadafit.js';
import { arrivalHintFor, arrivalRadiusForTarget, inLandZone, landBeside, mountedMode, questArrivalRadius } from './guide/land.js';
import { isStoryNpc, leftClickPlan, rightClickPlan, storyPersonKey, talkReady, withStoryDuel, talkOptionsFor } from './guide/npc-talk.js';
import { canStudy, isVisitor, openEnroll, openSignupOn, enrollLabel } from '../ui/social/student.js';
import { mountSavePrompt } from '../playfirst/prompt.js';
import '../playfirst/prompt.css';
import { trackerLine } from '../playfirst/copy.js';
import { playFirstGate, playFirstLine, playFirstCompletion, visitorQuestsPanel, watchPlayFirstClaims } from './playfirst.js';
import { buildingAt, waterAt } from '../year/chapter/geometry.js';
import { bagOf, huntActive, huntAvailability, signinAvailable, signedIn, createHuntWatch } from '../ui/huntutil.js';
import { BANNERS, getLook, hasUnrOutfit, commitLook } from '../ui/lookstore.js';
import { buildChoiceRow, TRIM_CHOICES } from '../ui/lookpick.js';
import { acceptsDuel, answerDelayMs, PLAYER_LINES, simAnswer } from './sim.js';
import { DUEL, snowDuelAvailable, startDuel, activeDuel, clockText, endWords, ballsWords, markerPlace } from './duel.js';
import { createLevelUpFx, createBanner, sounds } from './fx.js';
import { SVG, btn, frame, bar, row, personMenu, clampToView, inviteToast, questLetter } from './ui.js';
import { funnelMark } from '../funnel/index.js';
import { appendBadge, isVerified, VERIFIED_LABEL } from '../ui/social/verified.js';
import { ownerFitsAccount, personEvent } from '../onboard/owner.js';
import { createBottomBar } from './hud.js';
import { createActionBar } from './action-bar.js';
import {
  MENU_ESC_ENV,
  escMenuItems,
  escMenuEconItems,
  buildEscSystemRow,
  escMenuHelpRows,
  fillCharacterSlot,
  patchHelpModalForMenuEsc,
  patchAboutModalForMenuEsc,
  patchLevelChipTitle,
} from './menu-esc.js';
import { STORY, YEAR_CLIENT } from './story/switch.js';
import { createStory } from './story/index.js';
import { storyParts, migrateTurnIn, needsTurnIn, markReady, reopenObjective, isReady as isTurnInReady } from './story/turnin.js';
import { createServerClaims } from './story/claim.js';
import { QUEST_REWARDS } from '../../shared/academics.js';
import { personGestures } from './gestures.js';
import { helpFeatures, systemHelpRows } from '../ui/help-rows.js';
import { firstClassQuests, firstClassCtx, runningYearFor } from '../firstclass/quest.js';
import { withClassesTile } from '../firstclass/menu.js';
import { advisorWhere } from '../year/academics/advisor/where.js';

const HAND_NOTE_MS = 900; // a story hand-in with no answer yet after this long says "Handing in…"


const PREFS_KEY = 'unr.mmo.prefs.v1';
const FRIENDS_KEY = 'unr.mmo.friends.v1';
const readJSON = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v ?? d; } catch { return d; } };
const writeJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const isTyping = (t) => !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);

export function installMmo(engine, api, ui) {
  const net = engine.net;
  const progress = api.progress || engine.progress;
  const savedPrefs = readJSON(PREFS_KEY, {});
  const prefs = { sound: savedPrefs?.sound !== false };
  const friends = new Set(Array.isArray(readJSON(FRIENDS_KEY, [])) ? readJSON(FRIENDS_KEY, []).filter((k) => typeof k === 'string').slice(0, 200) : []);
  const blocks = createBlocks();
  const events = new EventTarget();
  const fire = (type, detail) => events.dispatchEvent(new CustomEvent(type, { detail }));
  const registry = new Map();
  const charSections = new Map();
  const menuEsc = MENU_ESC_ENV;
  let hud = null, layer = null, bottom = null, serverOn = false;
  let charSlotEl = null, charSlotCleanup = null;
  const play = (s) => { if (prefs.sound) { try { sounds[s]?.(); } catch { /* no audio */ } } };
  const toast = (t) => ui.showToast(t);
  const hudTool = (sel) => hud?.el.querySelector('.hud-tools ' + sel) || hud?.el.querySelector(sel) || null;

  // ---------- people ----------
  const v3 = { x: 0, y: 0, z: 0 };
  function project(x, y, z) {
    const cam = engine.camera;
    if (!cam) return null;
    const e = cam.matrixWorldInverse.elements, p = cam.projectionMatrix.elements;
    // view space, then clip space (three's Vector3.project without allocating a Vector3)
    const vx = e[0] * x + e[4] * y + e[8] * z + e[12], vy = e[1] * x + e[5] * y + e[9] * z + e[13], vz = e[2] * x + e[6] * y + e[10] * z + e[14];
    const cx = p[0] * vx + p[4] * vy + p[8] * vz + p[12], cy = p[1] * vx + p[5] * vy + p[9] * vz + p[13];
    const cw = p[3] * vx + p[7] * vy + p[11] * vz + p[15];
    if (cw <= 0.01) return null;
    v3.x = (cx / cw * 0.5 + 0.5) * innerWidth; v3.y = (-cy / cw * 0.5 + 0.5) * innerHeight;
    return { x: v3.x, y: v3.y, visible: v3.x >= 0 && v3.x <= innerWidth && v3.y >= 0 && v3.y <= innerHeight };
  }
  const people = createPeople({ selfPos: () => engine.player, project });
  engine._visitorNoQuests = () => !canStudy(engine.net);
  // PLAY_FIRST (docs/designs/play-first.md, src/mmo/playfirst.js): a visitor plays the first chapter of the quest line, no
  // more. pfOff: the server refused that claim (an old server, its switch off), so this visit is as before from then on.
  let pfOff = false;
  const pfGate = playFirstGate(() => engine.net); // visitorPlays(net), kept over a reconnect's welcome clear
  const firstChapter = () => !pfOff && pfGate();
  const mayQuest = () => canStudy(engine.net) || firstChapter();
  people.register((me) => playerRows(net, me));
  people.register((me) => npcRows(engine.npcs?.talkables?.(), me));
  const isBlocked = (p) => blocks.hasAny(p.blockKey, p.altKey) || (p.kind === 'player' && blocks.hasName(p.name));

  // ---------- the window stack ----------
  const stack = createWindowStack({ openSystem: () => openSystem() });
  const wins = new Map(); // id -> element
  function closeHudPanels() { try { hud?.closeAll(); } catch { /* ignore */ } }
  function openWin(id, build, { keepUnder = true } = {}) {
    if (!layer) return null;
    // one window at a time (src/ui/calm/phone/one-modal.js): a blocking surface (sign-up holding typed text) stays and this window yields to it
    if (!globalThis.__calm?.phone?.parts?.oneModal?.blocking?.().length) closeHudPanels();
    closeMenu();
    if (!keepUnder) stack.closeAll();
    if (wins.has(id)) stack.close(id);
    const f = frame(id, build.title, { wide: build.wide, parchment: build.parchment, onClose: () => stack.close(id) });
    build.fill(f.body, f);
    layer.append(f.el);
    wins.set(id, f.el);
    stack.open(id, () => { f.el.remove(); wins.delete(id); build.onClose?.(); });
    f.el.querySelector('.mmo-win-body button, .mmo-x')?.focus({ preventScroll: true, focusVisible: false });
    if (document.pointerLockElement) { try { document.exitPointerLock(); } catch { /* ignore */ } }
    return f;
  }
  stack.onChange(() => { hud?.el.classList.toggle('mmo-has-win', stack.size > 0 && stack.ids().some((i) => i !== 'pmenu' && i !== 'invite')); });

  // ---------- windows ----------
  function openSystem() {
    if (!menuEsc) {
      openWin('system', { title: 'System', fill(body) {
        const list = h('div', 'mmo-syslist');
        const item = (label, fn, cls = '') => { const b = btn(label, fn, 'mmo-sysbtn ' + cls); list.append(b); return b; };
        item('Resume', () => stack.close('system'), 'is-primary');
        item('Character', openCharacter);
        item('Quests', openQuests);
        item('Options', openOptions);
        item('Blocked people', openBlocked);
        item('Help', openHelp);
        if (hud?.el.querySelector('.calm-menu-btn')) item('All tools', () => { stack.closeAll(); bypassCalm = true; hud.el.querySelector('.calm-menu-btn').click(); bypassCalm = false; });
        const src = externalLink('Source code (GitHub)', GITHUB_REPO_URL, 'mmo-sysbtn mmo-syslink');
        src.dataset.item = 'source';
        list.append(src);
        item('Back to the start screen', confirmLeave, 'is-leave');
        body.append(list);
      } }, { keepUnder: false });
      return;
    }
    openWin('system', { title: 'Menu', fill(body) {
      const lv = progress?.level ?? 1;
      const xp = Math.floor(progress?.xp ?? 0);
      const xpNext = progress?.xpToNext ?? 1;
      const status = h('div', 'mmo-sys-head');
      const lvBadge = h('div', 'mmo-sys-lv');
      lvBadge.append(h('small', '', 'Lv'), h('strong', '', String(lv)));
      const info = h('div', 'mmo-sys-info');
      const who = h('div', 'mmo-sys-who');
      who.append(h('strong', '', net?.name || 'You'), h('span', '', `${xp} / ${xpNext} XP`));
      info.append(who, bar(xp, xpNext, 'is-xp'));
      status.append(lvBadge, info);
      body.append(status);

      const bagTool = hudTool('.tool-bag');
      const mapTool = hudTool('.tool-map');
      const hasBag = !!(bagTool && !bagTool.hidden);
      const hasMap = !!mapTool;
      const hasAllTools = !!hud?.el.querySelector('.calm-menu-btn');
      const items = withClassesTile(escMenuItems({ hasBag, hasMap, hasAllTools }), !!api.academics?.firstClass);

      const run = {
        resume: () => stack.close('system'),
        character: () => openCharacter(),
        bag: () => {
          const t = hudTool('.tool-bag');
          if (t && !t.hidden) { stack.closeAll(); t.click(); }
          else toast('The bag opens while a treasure hunt is on.');
        },
        quests: () => openQuests(),
        map: () => {
          const t = hudTool('.tool-map');
          if (t) { stack.closeAll(); t.click(); }
          else toast('The map is not available.');
        },
        options: () => openOptions(),
        blocked: () => openBlocked(),
        help: () => openHelp(),
        tools: () => { stack.closeAll(); bypassCalm = true; hud?.el.querySelector('.calm-menu-btn')?.click(); bypassCalm = false; },
        leave: () => confirmLeave(),
        classes: () => { const a = api.academics, open = a?.openCourses || a?.openDepartments; if (typeof open !== 'function') { toast('Classes are not available.'); return; } stack.closeAll(); open.call(a); },
      };

      const list = h('div', 'mmo-syslist');
      const winGrid = h('div', 'mmo-sysgrid');
      const restGrid = h('div', 'mmo-sysrest');
      // VITE_ECON=1 with ECON on: Bag (I) opens the ECON inventory, the placeholder goes, and while a hunt is on
      // Collection opens the hunt's own window (src/ui/hud.js openHuntBag: Things, Sets, Looks, Standing). Written
      // without ?. on the switch so a build with ECON off folds both back to main's
      if (import.meta.env.VITE_ECON === '1' && api.econ?.active) run.collection = () => { stack.closeAll(); hud?.openHuntBag?.(); };
      for (const it of (import.meta.env.VITE_ECON === '1' && api.econ?.active ? escMenuEconItems(items, { hunt: huntActive(api) }) : items)) {
        if (it.group === 'primary') {
          const b = btn(it.label, run[it.id], 'mmo-sysbtn is-primary');
          b.dataset.item = it.id;
          list.append(b, winGrid, restGrid);
        } else if (it.group === 'windows') {
          if (it.placeholder) {
            const b = h('button', 'mmo-sysbtn mmo-syswin mmo-sysinv is-off');
            b.type = 'button';
            b.disabled = true;
            b.setAttribute('aria-disabled', 'true');
            b.dataset.item = it.id;
            if (it.slot) b.dataset.slot = it.slot;
            if (it.icon && SVG[it.icon]) b.innerHTML = SVG[it.icon];
            b.append(h('span', 'mmo-syslbl', it.label), h('span', 'mmo-sysbadge', 'Empty'));
            winGrid.append(b);
          } else {
            const b = btn('', run[it.id], 'mmo-sysbtn mmo-syswin' + (it.enabled === false ? ' is-off' : ''));
            b.dataset.item = it.id;
            if (it.icon && SVG[it.icon]) b.innerHTML = SVG[it.icon];
            b.append(h('span', 'mmo-syslbl', it.label));
            if (it.key) b.append(h('kbd', 'mmo-syskbd', it.key));
            if (it.enabled === false && it.offMsg) b.title = it.offMsg;
            winGrid.append(b);
          }
        } else if (it.group === 'system') {
          restGrid.append(buildEscSystemRow(it, { run, btn, h, externalLink }));
        } else if (it.group === 'leave') {
          const b = btn(it.label, run[it.id], 'mmo-sysbtn is-leave');
          b.dataset.item = it.id;
          list.append(b);
        }
      }
      body.append(list);
    } }, { keepUnder: false });
  }
  function confirmLeave() {
    openWin('leave', { title: 'Back to the start screen', fill(body) {
      body.append(h('p', 'mmo-p', 'Leave the campus and go back to the start screen? Your level, quests and blocks stay on this device.'));
      const acts = h('div', 'mmo-acts');
      acts.append(btn('Go to the start screen', () => {
        try { dispatchEvent(new Event('pagehide')); } catch { /* progress saves on pagehide */ }
        const q = new URLSearchParams(location.search); for (const k of ['play', 'cam', 'look', 'hud']) q.delete(k);
        location.href = location.pathname + (q.toString() ? '?' + q : '');
      }, 'mmo-ok'), btn('Stay', () => stack.close('leave')));
      body.append(acts);
    } });
  }
  function refreshCharSlot() {
    if (!charSlotEl) return;
    if (charSlotCleanup) { charSlotCleanup(); charSlotCleanup = null; }
    const res = fillCharacterSlot(charSlotEl, {
      api,
      sections: charSections.values(),
      ctx: { api, engine, progress, close: () => stack.closeAll() },
      h,
      bar,
      row,
    });
    charSlotCleanup = res.cleanup;
  }
  function openCharacter() {
    openWin('character', { title: 'Character', fill(body) {
      const lv = progress?.level ?? 1;
      const head = h('div', 'mmo-char-head');
      const badge = h('div', 'mmo-char-lv'); badge.append(h('small', '', 'Level'), h('strong', '', String(lv)));
      const who = h('div', 'mmo-char-who');
      const meName = h('strong', '', net?.name || 'You');
      const visitor = isVisitor(net);
      const unr = hasUnrOutfit(api);
      who.append(meName, h('span', '', visitor ? 'Visitor' : (unr ? 'UNR Verified Student' : 'Student')));
      appendBadge(meName, net?.auth?.account); // UNR verified: the own account, as the server said at sign-in (inline: the name is a grid item)
      head.append(badge, who);
      body.append(head);
      const xpShown = menuEsc ? Math.floor(progress?.xp ?? 0) : (progress?.xp ?? 0);
      body.append(bar(progress?.xp ?? 0, progress?.xpToNext ?? 1, 'is-xp'), h('div', 'mmo-small', xpShown + ' / ' + (progress?.xpToNext ?? 0) + ' XP to level ' + (lv + 1)));
      // Dedicated Character page slot for YEAR's academic record (college / department / credits)
      const slot = h('section', 'mmo-char-slot');
      slot.dataset.slot = 'year-character';
      slot.setAttribute('aria-label', 'Academic record');
      slot.hidden = true;
      body.append(slot);
      charSlotEl = slot;
      refreshCharSlot();
      const d = progress?.discovered || {}, tot = progress?.totals || {};
      const qprog = questProgress(qstate, questLine(), questOpts());
      const grid = h('div', 'mmo-grid');
      grid.append(row('Buildings found', (d.buildings ?? 0) + ' / ' + (tot.buildings ?? '?')), row('Landmarks found', (d.landmarks ?? 0) + ' / ' + (tot.landmarks ?? '?')),
        row('People met', (d.npcs ?? 0) + ' / ' + (tot.npcs ?? '?')), row('Quests done', qprog.doneCount + ' / ' + qprog.total),
        row('Friends', friends.size), row('Blocked', blocks.list().length));
      body.append(grid);
      if (menuEsc) {
        // Single Character page: Customize look, optional late UNR verification, Banner & Banner trim live right here.
        const acts = h('div', 'mmo-acts');
        if (!visitor && typeof api.onboard?.openCustomize === 'function') {
          acts.append(btn('Customize look', () => { stack.closeAll(); api.onboard.openCustomize(); }, 'mmo-btn'));
        }
        if (net?.auth?.account && !unr && openSignupOn(net) && typeof hud?.chat?._openUnrVerify === 'function') {
          acts.append(btn('Verify @unr.edu', () => { stack.closeAll(); hud.chat._openUnrVerify(); }, 'mmo-btn'));
        }
        if (visitor && net?.features?.auth && typeof hud?.chat?._openSignIn === 'function') {
          acts.append(btn(enrollLabel(net), () => { stack.closeAll(); openEnroll(api, hud); }, 'mmo-btn'));
        }
        if (acts.childNodes.length) body.append(acts);

        const look = getLook(api);
        const bi = look?.banner;
        const curBanner = Number.isInteger(bi) && bi >= 0 && bi < BANNERS.length ? BANNERS[bi] : null;
        const bnRow = h('div', 'mmo-char-banner');
        const bnChip = h('span', 'mmo-char-bn-chip');
        if (curBanner) bnChip.style.background = cssHex(curBanner.color);
        const bnInfo = h('div', 'mmo-char-bn-info');
        bnInfo.append(h('small', '', 'Banner'), h('strong', '', curBanner ? curBanner.name : 'No banner'));
        bnRow.append(bnChip, bnInfo);
        if (typeof hud?.openBanner === 'function') {
          bnRow.append(btn('Change', () => { stack.closeAll(); hud.openBanner(); }, 'mmo-btn'));
        }
        body.append(bnRow);
        const hunt = huntActive(api);
        if (hunt) {
          const looks = h('div', 'mmo-char-looks');
          const lookRows = [];
          const pick = (field) => (v) => { const cur = getLook(api); cur[field] = v; commitLook(api); for (const r of lookRows) r.refresh(); };
          lookRows.push(buildChoiceRow(api, look, 'trim', 'Banner trim', TRIM_CHOICES, { onPick: pick('trim') }));
          for (const r of lookRows) { r.refresh(); looks.append(r.el); }
          body.append(looks);
        }
      } else {
        const acts = h('div', 'mmo-acts');
        if (!visitor && typeof api.onboard?.openCustomize === 'function') {
          acts.append(btn('Customize look', () => { stack.closeAll(); api.onboard.openCustomize(); }));
        } else if (hud?.el.querySelector('.tool-sheet')) {
          acts.append(btn('Change look', () => { stack.closeAll(); hud.el.querySelector('.tool-sheet').click(); }));
        }
        body.append(acts);
      }
    }, onClose() {
      if (charSlotCleanup) { charSlotCleanup(); charSlotCleanup = null; }
      charSlotEl = null;
    } });
  }
  function openOptions() {
    openWin('options', { title: 'Options', fill(body) {
      const sec = (t) => { const s = h('fieldset', 'mmo-sec'); s.append(h('legend', '', t)); body.append(s); return s; };
      const check = (parent, label, on, fn) => {
        const l = h('label', 'mmo-check'); const c = h('input'); c.type = 'checkbox'; c.checked = !!on;
        c.addEventListener('change', () => fn(c.checked)); l.append(c, h('span', '', label)); parent.append(l); return c;
      };
      const radio = (parent, name, opts, cur, fn) => {
        const g = h('div', 'mmo-radio'); g.setAttribute('role', 'radiogroup');
        for (const [v, label] of opts) {
          const b = btn(label, () => { fn(v); for (const x of g.children) x.setAttribute('aria-checked', String(x.dataset.v === v)); });
          b.dataset.v = v; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(v === cur)); g.append(b);
        }
        parent.append(g);
      };
      const s1 = sec('Sound');
      check(s1, 'Quest and level-up sounds', prefs.sound, (v) => { prefs.sound = v; writeJSON(PREFS_KEY, prefs); });
      if (api.quadFun?.audio) {
        check(s1, 'Quad busker music', !api.quadFun.audio.isLocallyMuted(), (v) => { api.quadFun.audio.setMuted(!v); });
      }
      const s2 = sec('Graphics quality');
      radio(s2, 'q', [['high', 'High'], ['medium', 'Medium'], ['low', 'Low']], engine.quality, (v) => { engine.setQuality?.(v); engine.qualityPinned = true; });
      const s4 = sec('Controls');
      const labels = menuEsc
        ? { clickToMove: 'Click the ground to walk there', classicCamera: 'Classic camera (higher and further back)', targetSelect: 'Click a person to select them' }
        : { clickToMove: 'Click the ground to walk there', classicCamera: 'Classic camera (higher and further back)', quickBar: 'Quick bar', targetSelect: 'Click a person to select them' };
      for (const [k, label] of Object.entries(labels)) if (k in (engine.settings || {})) check(s4, label, engine.settings[k], (v) => api.setSetting?.(k, v));
    } });
  }
  function openBlocked() {
    openWin('blocked', { title: 'Blocked people', fill(body) {
      const render = () => {
        body.replaceChildren();
        const list = blocks.list();
        if (!list.length) body.append(h('p', 'mmo-p', 'Nobody is blocked. Click a person (on a phone: press and hold) and choose Block.'));
        for (const r of list) {
          const line = h('div', 'mmo-blockrow');
          line.append(h('span', '', r.name + (r.key.startsWith('npc:') ? ' (campus character)' : '')), btn('Unblock', () => { unblock(r.key, r.name); render(); }));
          body.append(line);
        }
        if (!blocks.fits()) body.append(h('p', 'mmo-p', T_TOO_LONG));
        body.append(h('p', 'mmo-small', blocks.persistent ? 'Kept on this device. A blocked person’s chat lines, whispers and invites are hidden.' : 'This browser does not keep data: the list lasts until you close the page.'));
      };
      render();
    } });
  }
  function openHelp() {
    openWin('help', { title: 'Help', fill(body) {
      // the same rows as the Help panel (src/ui/help-rows.js): on a phone the touch ones, only what this build has on
      const f = helpFeatures(api, { root: hud?.el.closest('.unr-ui') || null });
      const keys = menuEsc ? escMenuHelpRows(f) : systemHelpRows(f);
      const dl = h('dl', 'mmo-keys');
      for (const [k, v] of keys) dl.append(h('dt', '', k), h('dd', '', v));
      body.append(dl, h('p', 'mmo-small', SIMULATED_LINE));
      if (hud?.el.querySelector('.tool-help')) { const a = h('div', 'mmo-acts'); a.append(btn('All controls', () => { stack.closeAll(); hud.el.querySelector('.tool-help').click(); })); body.append(a); }
    } });
  }
  function openProfile(p) {
    openWin('profile', { title: p.name, fill(body) {
      const grid = h('div', 'mmo-grid');
      grid.append(row('Level', p.level ?? 1));
      if (p.role) grid.append(row('Role', p.role));
      grid.append(row('On campus', p.kind === 'npc' ? 'Campus character (scripted)' : 'Player'));
      if (isVerified(p.raw)) grid.append(row(VERIFIED_LABEL, 'Signed in with a UNR e-mail'));
      grid.append(row('Distance', Math.round(p.d ?? 0) + ' m'));
      grid.append(row('Friend', friends.has(p.blockKey) ? 'Yes' : 'No'));
      body.append(grid);
    } });
  }

  // ---------- quests (linear, one at a time, guided on map and world) ----------
  if (GUIDE) api.guideHandlesYear = true;
  let serverHuntOn = net?.state === 'online' ? !!(net?.hunt?.on) : null;
  const rawLoaded = loadState();
  const returningNf = GUIDE ? syncReturningNevadafit(rawLoaded, readYearSaves(), api.yearEvents?.state) : false;
  let qstate = null;
  const nfDone = () => (qstate ? qstate.done : rawLoaded.done).includes(NEVADAFIT_ID);
  // with the story switch on, every quest of a campus character waits to be handed in to her, and the story follows
  // the cranes quest (src/mmo/story)
  const LINE_PARTS = STORY ? storyParts({ errands: ERRANDS, collectQuests: COLLECT_QUESTS }) : { errands: ERRANDS, collectQuests: COLLECT_QUESTS, storyQuests: [] };
  // FIRST_CLASS (src/firstclass/quest.js): [] or the guided first class, built fresh; [] while api.academics.firstClass is
  // null, and [] for a visitor (PLAY_FIRST's first chapter is NevadaFIT alone; the class comes with the saved student)
  const firstClassNow = () => firstClassQuests(firstClassCtx({ api, player: engine.player, world: engine.world, canStudy: canStudy(engine.net), seen: (qstate || rawLoaded).seen }));
  const questLine = () => playFirstLine(buildQuestLine({
    firstQuests: GUIDE ? [NEVADAFIT_QUEST, ...firstClassNow()] : [],
    errands: LINE_PARTS.errands,
    collectQuests: LINE_PARTS.collectQuests,
    storyQuests: LINE_PARTS.storyQuests,
    yearChapters: readYearChapters({ api, world: engine.world, guideMode: GUIDE, nevadafitDone: nfDone() }),
  }), firstChapter());
  const runningYearNow = () => (firstChapter() ? null : activeRunningYearChapter({ api, world: engine.world, guideMode: GUIDE, nevadafitDone: nfDone() }));
  // a collecting quest waits for a connection being made, but not for ever: see createHuntPatience (#50)
  const patience = createHuntPatience();
  const rawHuntState = () => huntAvailability(api, { net, serverHuntOn });
  // before Play nothing has tried to connect yet: the link's "connecting" is not waiting
  const huntState = () => { const raw = rawHuntState(); return engine.playing ? patience.read(raw, performance.now()) : raw; };
  // what the hunt itself is doing, for a find in hand and for the letter: while the quest line has let a collecting quest
  // go, a connection that is back has finds on the ground again before the quest returns
  const huntLive = () => (rawHuntState() === 'on' ? 'on' : huntState());
  const questOpts = () => ({ runningYear: runningYearFor({ quest: GUIDE ? firstClassNow()[0] : null, nevadafitDone: nfDone(), runningYear: runningYearNow() }), hunt: huntState() });
  const bagItemsNow = () => bagOf(api)?.items || null;
  qstate = carryOverState(rawLoaded, questLine(), questOpts());
  // story switch on for a save made without it: finds all picked up become "Return to <giver>" (finished stays finished)
  const storyMigrated = STORY ? migrateTurnIn(qstate, questLine(), { bagItems: bagItemsNow() }) : false;
  // Several tabs share the saved quests and the saved experience. A save first takes in what another tab saved, so a
  // quest finished there is never written over; and a quest's experience is paid through its key in the progress
  // record, which pays a key once however many tabs finish the quest (#51, #79).
  // a page replaced by a newer one (one tab per account: engine.haltForReplaced) writes the quest save no more: its old
  // state would bring back what the live page changed since (a ready flag a refused hand-in cleared, a higher count)
  function storeQ() { if (engine.halted) return false; mergeQuestState(qstate, loadState()); return saveState(qstate); }
  const questKey = (id) => 'quest:' + id;
  function payQuest(q) {
    if (!q?.xp) return false;
    if (typeof progress?.pay !== 'function') { progress?.grant?.(q.xp, 'quest'); return !!progress?.grant; }
    const paid = progress.pay(questKey(q.id), q.xp, 'quest', q.title);
    progress.save?.(); // with the quest: a tab closed in the next seconds has not lost the experience
    return paid;
  }
  // quests finished before experience had keys were paid then: record their keys, pay nothing
  function markPaid() { for (const id of qstate.done) progress?.pay?.(questKey(id), 0, 'carried'); }
  if (returningNf || storyMigrated || rawLoaded.accepted.length > 1 || rawLoaded.done.length !== qstate.done.length) storeQ();
  markPaid();
  const placeByName = (n) => (api.places || []).find((p) => p.name === n || p.aka?.includes(n)) || null;
  const buildingByRef = (ref) => (ref && Array.isArray(engine.world?.buildings)) ? (engine.world.buildings.find((b) => b.id === ref) || null) : null;
  let guide = null, introNote = null, completeCard = null, stopOnboardWatch = null, pendingNext = false, nextTimer = 0, heldAnn = null, heldAt = null, suppressLevelBanner = false, lastRunningYearId = runningYearNow()?.id || null, lastActiveKey = '', questStarted = false;
  let guideReady = !GUIDE;
  let lastPickSeq = null, lastPickResult = null;
  let acadBound = false, lastAutoActivateKey = '', deferredRewardToast = null;

  function syncServerQuests(questsDone) {
    // only into the keys of the account the server says this page is (src/onboard/owner.js): on a shared browser the
    // keys can still be the previous person's until the sign-in is answered, and are then put aside under that person
    if (!ownerFitsAccount(engine.net?.auth?.account)) return false;
    const merged = mergeServerQuestsDone(qstate, questsDone);
    const nfChanged = GUIDE ? syncReturningNevadafit(qstate, readYearSaves(), api.yearEvents?.state) : false;
    if (!merged && !nfChanged) return false;
    storeQ();
    markPaid();
    ensureActiveYearChapter();
    bottom?.refresh();
    renderScrolls();
    renderTracker();
    syncGuide();
    return true;
  }
  function bindAcademics() {
    if (acadBound || !api.academics?.on) return;
    acadBound = true;
    watchYearClaims(api.academics); // claims lost with a connection are sent again (src/mmo/quests.js)
    watchPlayFirstClaims({ acad: api.academics, events, isOn: firstChapter, onRefused: () => { pfOff = true; refreshStudy(); } }); // PLAY_FIRST: refused -> as before
    syncServerQuests(api.academics.getState?.()?.questsDone);
    api.academics.on('change', ({ state }) => {
      syncServerQuests(state?.questsDone);
    });
    // While .mmo-qdone is open, guide-quest.css hides .toast so cards never collide. Mirror any Wolf Bucks reward onto
    // the card badge right away and replay the toast once the card closes so the player always sees "+30 WB".
    api.academics.on('reward', (m) => {
      const silver = Number(m?.silver);
      if (m?.kind !== 'quest' || !Number.isFinite(silver) || silver <= 0) return;
      if (!completeCard?.isOpen) return;
      const wb = `+${Math.floor(silver)} WB`;
      completeCard.appendReward?.(wb);
      const credits = Math.max(0, Math.floor(Number(m.credits) || 0));
      deferredRewardToast = m.id === 'nevadafit'
        ? (credits > 0 ? `NevadaFIT complete! +${credits} credit${credits === 1 ? '' : 's'} · ${wb}` : `NevadaFIT complete! ${wb}`)
        : `${m.title || 'Quest'} complete! ${wb}`;
    });
    // the sign-in (or the end of a session) answered after the year state came: taken in now, once the owner record has
    // followed it (watchOwner's own listener runs first; a hand-over starts the page again instead)
    const again = () => setTimeout(() => syncServerQuests(api.academics.getState?.()?.questsDone), 0);
    engine.net?.on?.('auth', again);
    engine.net?.on?.('err', (e) => { if (e?.code === 'auth') again(); });
  }
  function ensureActiveYearChapter() {
    if (!engine.playing || !canStudy(engine.net) || pendingNext || !guideReady) return false;
    if (api.onboard?.modalOpen) return false;
    if (typeof api.activateYearChapter !== 'function') return false;
    if (typeof document !== 'undefined' && document.querySelector('.yr-done-wrap:not([hidden])')) return false;
    const cur = rawActiveQuest();
    if (!cur || cur.kind !== 'year' || cur.done) { lastAutoActivateKey = ''; return false; }
    if (api.isYearChapterActive?.(cur.chapterId)) return false;
    const tryKey = `${cur.id}|${cur.ticks ?? 0}|${cur.started ? 1 : 0}`;
    if (tryKey === lastAutoActivateKey) return false;
    lastAutoActivateKey = tryKey;
    const ok = api.activateYearChapter(cur.chapterId, {
      inPlace: true,
      department: api.academics?.getState?.()?.department || null,
      doneQuests: qstate.done,
    });
    if (ok) {
      lastAutoActivateKey = '';
      lastRunningYearId = runningYearNow()?.id || cur.id;
      if (!qstate.seen.includes(cur.id)) {
        qstate.seen.push(cur.id);
        qstate.accepted = [cur.id];
        storeQ();
      }
      renderScrolls();
      renderTracker();
      syncGuide();
    }
    return !!ok;
  }

  const rawActiveQuest = () => (!mayQuest() || pendingNext || !guideReady ? null : currentQuest(qstate, questLine(), questOpts()));
  let story = null; // src/mmo/story (VITE_STORY=1), made once the HUD's windows exist
  // the quest as the HUD shows it: in a turn-in phase it points at the giver ("Return to Nadia")
  const storyView = (q) => (story ? story.view(q) : q);
  const activeQuest = () => storyView(rawActiveQuest());
  const targetFor = (q) => story?.targetFor(q) || resolvePlaceTarget(q, api, engine.world);
  // a quest of a campus character whose objective is met: it waits for her (src/mmo/story/turnin.js)
  function objectiveDone(q) {
    if (!markReady(qstate, q.id)) return false;
    storeQ();
    const v = storyView(q);
    play('scroll');
    toast((q.kind === 'collect' ? `${q.count} of ${q.count} found. ` : '') + (v?.action || 'Return to ' + q.giver) + '.');
    fire('quest', { id: q.id, state: 'ready' });
    renderTracker(); syncGuide();
    return true;
  }
  const turnIn = (q) => STORY && needsTurnIn(q);
  // STORY: the campus server records the arrival at an errand's place, and pays a hand-in, before the page counts
  // either (server/year/index.js year_arrive / year_quest; src/mmo/story/claim.js). Without a server keeping this
  // student's quests (no year server, offline) the page counts them itself, as before.
  // a hand-in whose answer came after its wait (a reply lost on a reconnect): settled as paid then (story.latePaid)
  // and one refused after its wait (not at the place, finds missing): the objective is asked for again then (story.lateRefused)
  const claims = STORY ? createServerClaims({ net: engine.net, academics: () => api.academics, onLatePaid: (id) => story?.latePaid?.(id), onLateRefused: (id, r) => story?.lateRefused?.(id, r), onRetry: () => toast('The campus server is busy. Trying once more…') }) : null;
  let serverStoryOff = false; // the server answered unknown_quest: its STORY switch is off, the page counts alone
  // ...until the page connects again: the server may have been started since with its switch on
  if (STORY) engine.net?.on?.('state', (s) => { if (s === 'online') serverStoryOff = false; });
  const arriveTried = new Map(); // quest id -> when its arrival was last sent
  const serverKeeps = (q) => !!(claims && q && Object.hasOwn(QUEST_REWARDS, q.id) && yearAuthoritative(api.academics)
    && !(serverStoryOff && (QUEST_REWARDS[q.id].kind === 'npc' || q.kind === 'errand')));
  const toldOnce = new Set();
  const toastOnce = (key, text) => { if (toldOnce.has(key)) return; toldOnce.add(key); toast(text); };
  // An arrival or a hand-in the campus server pays waits, on a page with a presence server and the year client, until
  // this connection has the year server's answer (connAway: src/year/academics state.online, set by its first year_state
  // and cleared when the connection drops). Before it, the page cannot tell whether the server keeps this student's
  // quests, and counting alone would finish a quest the server never records. No time limit: a server with STORY on
  // always has its year server (STORY_ENABLED needs YEAR_ENABLED, deploy/public-build.env), which answers every hello.
  // The same while the year client is missing on a page built with it (its lazy import has not finished, or failed:
  // src/main.js VITE_YEAR_LABELS): with no academics the page cannot tell, and does not count alone either.
  const awayKeeps = (q) => !!(claims && q && Object.hasOwn(QUEST_REWARDS, q.id) && (connAway() || yearMissing()));
  function arriveErrand(q) {
    if (awayKeeps(q)) {
      toastOnce(`away:${q.id}`, net?.state === 'online'
        ? `${q.title}: waiting for the campus server. It counts in a moment.`
        : `${q.title}: reconnecting to the campus server. It counts once you are back online.`);
      return;
    }
    if (!serverKeeps(q)) { objectiveDone(q); return; }
    if (claims.pending(q.id)) return;
    const now = Date.now();
    if (now - (arriveTried.get(q.id) || 0) < 4000) return;
    arriveTried.set(q.id, now);
    claims.arrive(q.id).then((r) => {
      const c = rawActiveQuest();
      const still = c && c.id === q.id && turnIn(c) && !isTurnInReady(c, qstate);
      if (r?.ok) { if (still) objectiveDone(c); return; }
      if (r?.code === 'unknown_quest') { serverStoryOff = true; if (still) objectiveDone(c); return; }
      if (r?.code === 'must_walk_to_quest') toastOnce(`walk:${q.id}`, `Walk a few steps on foot here to count ${q.place || 'it'}.`);
      // not at the place by the server's reckoning, no answer, offline: tried again on a later check while here
    });
  }
  /** STORY hand-in: -> { ok } once the campus server paid it (or keeps nothing for this quest), else why not. */
  function handInClaim(q) {
    // local: decided here, nothing sent (a hand-in still waiting for a late answer keeps waiting for it: story/index.js)
    if (awayKeeps(q)) return Promise.resolve({ ok: false, local: true, code: net?.state === 'online' ? 'year_wait' : 'offline' });
    if (!serverKeeps(q)) return Promise.resolve({ ok: true, local: true });
    if (mustDeclareFirst(api.academics)) return Promise.resolve({ ok: false, local: true, code: 'must_declare_major' });
    // the talk window is closed by now: if the answer takes more than a moment, say what is happening
    const who = q.giver || 'the quest giver';
    const slow = setTimeout(() => toast(`Handing in to ${who}…`), HAND_NOTE_MS);
    return claims.handIn(q.id).then((r) => {
      clearTimeout(slow);
      if (r?.code === 'unknown_quest') { serverStoryOff = true; return { ok: true, local: true }; }
      return r || { ok: false, code: 'timeout' };
    }, (e) => { clearTimeout(slow); throw e; });
  }
  function handInRefused(q, r) {
    const who = q.giver || 'the quest giver';
    const code = r?.code;
    if (code === 'visitor') return; // src/year/academics/declare-ui.js says it
    if (code === 'must_declare_major') { toast(`${q.title}: declare your major first, then come back to ${who}.`); return; }
    if (code === 'collect_incomplete' || code === 'not_at_place') {
      // the server does not see the objective met: the quest asks for it again (never a dead end); a refusal that came
      // after its wait finds the quest done meanwhile (another tab) or another in hand: nothing to ask for then
      const cur = rawActiveQuest();
      if (!cur || cur.id !== q.id || isQuestDone(cur, qstate)) return;
      reopenObjective(qstate, q, code === 'collect_incomplete' ? r.have : null, { load: () => loadState(), save: (s) => { if (!engine.halted) saveState(s); } });
      if (code === 'collect_incomplete') net?.hunt?.requestBag?.();
      toast(code === 'collect_incomplete'
        ? `${q.title}: the campus server counts ${r.have ?? 0} of ${r.need ?? q.count ?? 3} in your bag. Find the rest, then come back to ${who}.`
        : `${q.title}: go to ${q.place || 'the place'} first, then come back to ${who}.`);
      renderTracker(); syncGuide();
      return;
    }
    if (code === 'not_near_giver') { toast(`Stand next to ${who} to hand it in.`); return; }
    if (code === 'must_walk_to_quest') { toast(`Walk a few steps on foot, then talk to ${who} again.`); return; }
    if (code === 'offline') { toast(`Reconnecting to the campus server. Talk to ${who} again once you are back online.`); return; }
    if (code === 'year_wait') { toast(`The campus server has not answered yet. Talk to ${who} again in a moment.`); return; }
    // the server could not record it, also on the second try it made by itself (src/mmo/story/claim.js)
    if (code === 'internal' || code === 'try_again') { toast(`${q.title}: the campus server could not record that just now. Nothing is lost. Talk to ${who} again.`); return; }
    toast(`No answer from the campus server. Talk to ${who} again in a moment.`);
  }

  const isLiveQuestDone = (q) => ((q?.kind === 'year' && q.started && !q.done) ? false : isQuestDone(q, qstate));
  function isIntroQuest(q) {
    return !!(GUIDE && q && (q.id === NEVADAFIT_ID || q.unifiedFirst));
  }
  function noteDismissed(id) {
    return Array.isArray(qstate.notesDismissed) && qstate.notesDismissed.includes(id);
  }
  function dismissIntroNote() {
    if (!Array.isArray(qstate.notesDismissed)) qstate.notesDismissed = [];
    if (!qstate.notesDismissed.includes(NEVADAFIT_ID)) qstate.notesDismissed.push(NEVADAFIT_ID);
    storeQ();
    introNote?.hide();
  }
  function maybeShowIntroNote(q = activeQuest()) {
    if (!GUIDE || !introNote) return;
    if (!q || !isIntroQuest(q) || qstate.done.includes(NEVADAFIT_ID) || isLiveQuestDone(q) || noteDismissed(NEVADAFIT_ID)) {
      introNote.hide();
      return;
    }
    const tgt = targetFor(q);
    introNote.show(q, { hasMap: !!tgt });
  }
  function syncGuide() {
    const q = activeQuest();
    const visible = q && qstate.seen.includes(q.id);
    guide?.setTarget(visible ? targetFor(q) : null);
  }
  function saveQ() { storeQ(); bottom?.refresh(); renderScrolls(); renderTracker(); syncGuide(); }
  // another tab saved the quests: take them in and show them
  addEventListener('storage', (ev) => {
    const e = personEvent(ev); // this page's own slot only (src/onboard/owner.js)
    if (!e || (e.key != null && e.key !== QUESTS_KEY)) return;
    const r = absorbQuestSave(qstate, e);
    if (r.ahead && !engine.halted) saveState(qstate);
    if (!r.changed) return;
    if (GUIDE && (noteDismissed(NEVADAFIT_ID) || qstate.done.includes(NEVADAFIT_ID))) introNote?.hide();
    bottom?.refresh(); renderScrolls(); renderTracker(); syncGuide();
  });

  function clearLevelOverlays() {
    if (!GUIDE || !hud?.el) return;
    const pop = hud.el.querySelector('.xp-pop');
    if (pop) { pop.hidden = true; pop.classList.remove('go'); }
    const lu = hud.el.querySelector('.lvlup');
    if (lu) { lu.hidden = true; lu.classList.remove('go'); }
  }

  // -> true only when this call finished the quest (false: nothing in hand, or already done here or in another tab)
  function completeQuest(q) {
    if (!q) return false;
    if (GUIDE) mergeQuestState(qstate, loadState());
    if (isQuestDone(q, qstate)) return false;
    if (isIntroQuest(q)) introNote?.hide();
    if (!qstate.done.includes(q.id)) qstate.done.push(q.id);
    qstate.accepted = qstate.accepted.filter((x) => x !== q.id);
    const lvBefore = progress?.level ?? 1;
    // The experience first, then the quest. If the page dies between the two writes, a quest that is paid and not
    // finished is finished again and paid nothing; the other way round it would be finished and never paid.
    let paid = false;
    if (GUIDE) {
      suppressLevelBanner = true;
      try { paid = payQuest(q); } finally { suppressLevelBanner = false; }
      clearLevelOverlays();
    } else {
      paid = payQuest(q);
    }
    const lvAfter = progress?.level ?? 1;
    const leveledTo = lvAfter > lvBefore ? lvAfter : null;
    storeQ();
    if (!leveledTo) play('scroll');
    const nextQ = GUIDE ? storyView(currentQuest(qstate, questLine(), questOpts())) : null;
    let ann = null;
    if (GUIDE) {
      banner?.hide?.();
      ann = formatCompletion(q, nextQ, { paid, xp: q.xp, leveledTo });
      if (!nextQ && firstChapter()) ann = playFirstCompletion(ann, engine.net);
      if (!completeCard) toast(ann.toastText);
      const donePayload = { id: q.id, nextId: nextQ?.id || null, paid, xp: paid ? q.xp : 0 };
      guide?.emit('quest-complete', donePayload);
      guide?.emit('complete', donePayload);
    } else {
      toast('Quest complete: ' + q.title + (paid ? '  +' + q.xp + ' XP' : ''));
    }
    fire('quest', { id: q.id, state: 'done', ...(GUIDE ? { nextId: nextQ?.id || null } : {}) });
    bottom?.refresh();
    if (GUIDE && completeCard && ann) holdNext(ann, engine.player);
    else scheduleNextScroll();
    return true;
  }

  if (api.yearEvents?.addEventListener) {
    const yearQuestIdFor = (d) => (!d ? null : (d.month === 3 ? 'year-october' : d.month === 2 ? 'year-september' : 'year-august'));
    api.yearEvents.addEventListener('chapter', ({ detail }) => {
      lastAutoActivateKey = '';
      lastRunningYearId = runningYearNow()?.id || yearQuestIdFor(detail);
      if (lastRunningYearId && !qstate.seen.includes(lastRunningYearId)) {
        qstate.seen.push(lastRunningYearId);
        qstate.accepted = [lastRunningYearId];
        storeQ();
      }
      renderScrolls(); renderTracker(); syncGuide();
    });
    api.yearEvents.addEventListener('tick', ({ detail }) => {
      if (!detail) return;
      if (!canStudy(engine.net)) return;
      if (detail.month) {
        const yid = yearQuestIdFor(detail);
        const done = detail.doneDate || detail.ticks >= 3;
        if (done && yid && !qstate.done.includes(yid)) {
          qstate.done.push(yid);
          qstate.accepted = qstate.accepted.filter((x) => x !== yid);
          storeQ();
          fire('quest', { id: yid, state: 'done' });
        }
        lastRunningYearId = runningYearNow()?.id || null;
        bottom?.refresh();
        renderScrolls(); renderTracker(); syncGuide();
        return;
      }
      if (!GUIDE) {
        lastRunningYearId = runningYearNow()?.id || null;
        renderScrolls(); renderTracker(); syncGuide();
        return;
      }
      introNote?.hide();
      const lvBefore = progress?.level ?? 1;
      let res;
      suppressLevelBanner = true;
      try {
        res = applyAugustTick(detail, qstate, {
          mergeFromStorage: () => mergeQuestState(qstate, loadState()),
          payQuest,
          getLevel: () => progress?.level ?? 1,
          store: storeQ,
          nextQuest: () => currentQuest(qstate, questLine(), questOpts()),
          nextAfterAugust: () => currentQuest(qstate, questLine(), { ...questOpts(), runningYear: null }),
        });
      } finally {
        suppressLevelBanner = false;
      }
      if (!res.handled) return;
      clearLevelOverlays();
      if (res.nextQ && !res.scheduleNext) {
        lastActiveKey = `${res.nextQ.id}|${res.nextQ.ticks ?? ''}|${res.nextQ.place ?? ''}`;
      }
      if (res.showCard && res.announcement) {
        banner?.hide?.();
        if ((progress?.level ?? 1) === lvBefore) play('scroll');
        if (!completeCard) toast(res.announcement.toastText);
      } else if (!res.showCard) {
        completeCard?.hide();
        banner?.hide?.();
      }
      if (res.emitQuestId) {
        fire('quest', { id: res.emitQuestId, state: 'done', nextId: res.nextQ?.id || null });
        const donePayload = { id: res.emitQuestId, nextId: res.nextQ?.id || null, paid: !!res.paid, xp: res.xp || 0 };
        guide?.emit('quest-complete', donePayload);
        guide?.emit('complete', donePayload);
      }
      bottom?.refresh();
      if (res.scheduleNext) {
        if (completeCard && res.showCard && res.announcement) holdNext(res.announcement, engine.player);
        else scheduleNextScroll();
        return;
      }
      renderScrolls(); renderTracker(); syncGuide();
    });
    api.yearEvents.addEventListener('sync', ({ detail }) => {
      if (GUIDE && detail && (detail.month >= 2 || detail.ticks >= 1)) {
        introNote?.hide();
        if (syncReturningNevadafit(qstate, null, detail)) {
          storeQ();
          markPaid();
          bottom?.refresh();
        }
      } else if (GUIDE) {
        maybeShowIntroNote();
      }
      lastAutoActivateKey = '';
      lastRunningYearId = runningYearNow()?.id || null;
      renderScrolls(); renderTracker(); syncGuide();
    });
  }

  // a collecting quest of a campus character with every find in hand is not complete: it waits for its giver, and the
  // hunt toast and the bag say "Return to <giver>" (src/ui/huntutil.js), never "Quest complete"
  function withTurnIn(info) {
    if (!STORY || !info || !info.active || !(info.have >= info.count)) return info;
    const q = questLine().find((x) => x.id === info.id);
    return q && turnIn(q) && !isQuestDone(q, qstate) ? { ...info, completed: false, returnTo: q.giver } : info;
  }

  function collectInfo(kind) {
    return withTurnIn(collectInfoForKind(kind, qstate, questLine(), { ...questOpts(), bagItems: bagItemsNow() }));
  }

  function onPickup(m) {
    if (!m || typeof m.kind !== 'string') return null;
    if (m.seq != null && m.seq === lastPickSeq) return lastPickResult;
    if (!canStudy(engine.net)) {
      if (m.seq != null) { lastPickSeq = m.seq; lastPickResult = null; }
      return null;
    }
    // a find the server has confirmed counts for the collecting quest the player has seen, also in the half minute
    // after a connection came back in which the tracker still shows the next quest (#50): the hunt itself is asked
    let res = pickupForQuests(qstate, m.kind, questLine(), { runningYear: runningYearNow(), hunt: huntLive(), bagItems: bagItemsNow(), bagCount: m.n, pendingNext });
    if (res?.matched) {
      storeQ();
      if (res.completed && turnIn(res.quest)) { if (!objectiveDone(res.quest)) renderTracker(); }
      else if (res.completed && !awayHold(res.quest)) completeQuest(res.quest); // held: finished by checkErrands once online
      else renderTracker();
    }
    res = withTurnIn(res);
    if (m.seq != null) { lastPickSeq = m.seq; lastPickResult = res; }
    return res;
  }

  const huntWatch = createHuntWatch(api);
  huntWatch.onBind(() => { qAcc = 0; });
  huntWatch.on('got', (m) => { onPickup(m); });
  huntWatch.on('bag', () => { qAcc = 0; renderTracker(); });
  net?.on?.('welcome', (m) => { serverHuntOn = !!(m?.hunt && m.hunt.on === true); qAcc = 0; });
  net?.on?.('hunt', (h) => { serverHuntOn = !!h?.on; qAcc = 0; });
  net?.on?.('season', () => { if (net?.state === 'online') { serverHuntOn = !!net?.hunt?.on; qAcc = 0; } });

  function openLetter(q) {
    q = storyView(q);
    const done = isLiveQuestDone(q);
    const tgt = !done ? targetFor(q) : null;
    const me = engine.player;
    const dist = tgt && me && tgt.kind === 'point' ? Math.hypot(tgt.x - me.x, tgt.z - me.z) : null;
    const collect = q.kind === 'collect' ? collectProgress(q, qstate, bagItemsNow()) : null;
    const canActivate = q.kind === 'year' && !done && typeof api.activateYearChapter === 'function';
    const chapterRunning = canActivate ? !!api.isYearChapterActive?.(q.chapterId) : !!(q.kind === 'year' && q.running);
    const bellMissed = q.kind === 'year' && q.chapterId === 'september' && !!api.yearBellMissed?.();
    openWin('letter', { title: q.kind === 'year' ? (q.unifiedFirst ? 'Quest' : 'First Year') : 'Quest', parchment: true, fill(body) {
      body.append(questLetter(q, {
        done,
        placeKnown: !q.place || !!tgt || done,
        distance: dist,
        collect,
        action: GUIDE ? actionForQuest(q, tgt) : null,
        huntStatus: huntLive(),
        note: q.storyTalkTo ? `Walk to ${q.storyTalkTo} on foot and talk (E, or Talk on a phone). The map points to where ${q.storyTalkTo} stands.` : null,
        canSignIn: signinAvailable(api) && !signedIn(api),
        chapterRunning,
        bellMissed,
        onActivateChapter: canActivate && !chapterRunning ? () => {
          stack.close('letter');
          api.activateYearChapter(q.chapterId, {
            inPlace: q.ticks > 0,
            department: api.academics?.getState?.()?.department || null,
            doneQuests: qstate.done,
          });
          renderScrolls(); renderTracker(); syncGuide();
        } : null,
        onRetryBell: chapterRunning && bellMissed && typeof api.retryYearBell === 'function' ? () => {
          stack.close('letter');
          api.retryYearBell();
          renderScrolls(); renderTracker(); syncGuide();
        } : null,
        onShowMap: tgt ? () => { stack.closeAll(); if (GUIDE) guide?.clearPin?.(); guide?.openOnMap(tgt); } : null,
        onStartScreen: q.kind === 'year' && !q.started && !canActivate ? () => { stack.close('letter'); confirmLeave(); } : null,
      }));
    } });
  }
  function openQuests() {
    openWin('quests', { title: 'Quests', wide: true, fill(body) {
      if (firstChapter()) { body.append(visitorQuestsPanel({ net: engine.net, line: questLine(), done: qstate.done, actionFor: (q) => actionForQuest(q), onOpen: (q) => openLetter(q), onSave: () => { stack.closeAll(); openEnroll(api, hud); }, withMoney: !!api.econ })); return; }
      if (!canStudy(engine.net)) {
        const open = openSignupOn(engine.net);
        body.append(h('p', 'mmo-small', open ? 'Quests are for signed-in students. Sign up with any email to start classes and quests.' : 'Quests are for students signed in with a UNR e-mail.'));
        const enroll = h('button', 'btn btn-primary btn-sm', enrollLabel(engine.net));
        enroll.type = 'button';
        enroll.addEventListener('click', () => { openEnroll(api, hud); });
        body.append(enroll);
        return;
      }
      const prog = questProgress(qstate, questLine(), questOpts());
      const head = h('div', 'mmo-qprog');
      const prow = h('div', 'mmo-qprog-row');
      prow.append(h('strong', '', prog.label), h('span', '', !prog.current && prog.total > 0 ? 'All finished' : prog.doneCount + ' finished'));
      head.append(prow, bar(prog.doneCount, Math.max(1, prog.total), 'is-xp'));
      body.append(head);
      const group = (t, items, empty, cls) => {
        const s = h('section', 'mmo-qgroup'); s.append(h('h3', '', t));
        if (!items.length) s.append(h('p', 'mmo-small', empty));
        for (const q0 of items) {
          const q = cls === 'is-current' ? storyView(q0) : q0;
          const b = btn('', () => openLetter(q), 'mmo-qrow ' + cls);
          let meta = q.giver;
          if (q.kind === 'collect' && !q.storyTalkTo) {
            const cp = collectProgress(q, qstate, bagItemsNow());
            meta += ` · ${cp ? cp.have : 0} of ${q.count}`;
          } else if (GUIDE && !isLiveQuestDone(q)) {
            meta += ' · ' + actionForQuest(q);
          } else if (q.place) {
            meta += ' · ' + (q.placeLabel || q.place);
          }
          if (q.xp) meta += ' · ' + q.xp + ' XP';
          b.append(h('strong', '', q.title), h('span', '', meta));
          s.append(b);
        }
        body.append(s);
      };
      const finishedList = prog.current
        ? prog.finished.filter((q) => q.id !== prog.current.id)
        : prog.finished;
      if (prog.current) {
        group('Current', [prog.current], '', 'is-current');
      } else {
        const s = h('section', 'mmo-qgroup');
        s.append(h('h3', '', 'Current'));
        const more = h('div', 'mmo-qmore');
        more.append(
          h('strong', '', 'More quests coming soon'),
          h('p', '', `You have finished every quest currently on campus. While new chapters are on the way, attend department classes to earn academic credits toward your next class standing or visit your Academic Advisor at ${advisorWhere()}.`),
        );
        const acts = h('div', 'mmo-qmore-acts');
        if (typeof api.academics?.openDepartments === 'function') {
          acts.append(btn('Browse classes & departments', () => {
            stack.close('quests');
            api.academics.openDepartments();
          }, 'mmo-ok'));
        }
        if (api.academics?.advisorActive && typeof api.academics?.guideToAdvisor === 'function') {
          acts.append(btn('Guide to Academic Advisor', () => {
            stack.close('quests');
            api.academics.guideToAdvisor({ openMap: false });
          }));
        }
        if (acts.children.length) more.append(acts);
        s.append(more);
        body.append(s);
      }
      group('Finished', finishedList, 'None yet.', 'is-done');
    } });
  }

  // single scroll + single tracker (left edge)
  const column = h('div', 'mmo-scrolls'); column.setAttribute('aria-label', 'Quest scroll');
  const tracker = h('div', 'mmo-tracker'); tracker.setAttribute('aria-label', 'Current quest');
  let trackBtn = null, trackTitleEl = null, trackPlaceEl = null, trackDistEl = null, trackQuest = null;
  function scrollList(dropping = []) {
    if (!mayQuest() || pendingNext || !guideReady) return [];
    const list = scrollsFor(progress?.level ?? 1, qstate, questLine(), questOpts());
    return list.filter((q) => qstate.seen.includes(q.id) || dropping.includes(q.id));
  }
  function renderScrolls(dropping = []) {
    column.replaceChildren();
    scrollList(dropping).forEach((q) => {
      const isDrop = dropping.includes(q.id);
      const b = btn('', () => openLetter(q), 'mmo-scroll' + (isDrop ? ' is-drop' : ''));
      b.innerHTML = SVG.scroll; b.title = q.title; b.setAttribute('aria-label', 'Quest scroll: ' + q.title);
      b.style.setProperty('--i', '0');
      if (isDrop) b.append(h('i', 'mmo-scroll-burst'));
      column.append(b);
    });
  }
  let nextStepBtn = null;
  function renderTracker() {
    if (!mayQuest()) { tracker.hidden = true; return; }
    if (pendingNext && heldAnn) {
      const showing = !completeCard?.isOpen;
      tracker.hidden = !showing;
      if (!showing) return;
      const nextLabel = heldAnn.nextAction || heldAnn.nextTitle || 'Continue to next quest';
      if (!nextStepBtn) {
        nextStepBtn = btn('', () => acknowledgeHeld(), 'mmo-track');
        const tStrong = h('strong', '', `${heldAnn.title || 'Quest'} complete`);
        const tSub = h('span', 'mmo-track-sub');
        tSub.append(h('span', 'mmo-track-place', nextLabel));
        nextStepBtn.append(tStrong, tSub);
        nextStepBtn.setAttribute('aria-label', `Next quest: ${nextLabel}`);
        tracker.replaceChildren(nextStepBtn);
        trackBtn = null;
      }
      return;
    }
    nextStepBtn = null;
    const q = activeQuest();
    const shown = q && qstate.seen.includes(q.id);
    if (!shown) {
      const prog = guideReady ? questProgress(qstate, questLine(), questOpts()) : null;
      const allDone = !!(prog && prog.total > 0 && !prog.current && prog.doneCount >= prog.total);
      if (allDone) {
        tracker.hidden = false;
        trackQuest = null;
        if (!trackBtn) {
          trackBtn = btn('', () => { if (trackQuest) openLetter(trackQuest); else if (!(firstChapter() && openEnroll(api, hud))) openQuests(); }, 'mmo-track');
          trackTitleEl = h('strong', '');
          const sub = h('span', 'mmo-track-sub');
          trackPlaceEl = h('span', 'mmo-track-place');
          trackDistEl = h('b', 'mmo-track-dist');
          sub.append(trackPlaceEl, trackDistEl);
          trackBtn.append(trackTitleEl, sub);
          tracker.replaceChildren(trackBtn);
        }
        const tTitle = firstChapter() ? trackerLine(engine.net) : 'More quests coming';
        const tSub = firstChapter() ? '' : api.academics?.advisorActive ? 'Take classes or visit Advisor' : 'Take classes for credits';
        if (trackTitleEl.textContent !== tTitle) trackTitleEl.textContent = tTitle;
        if (trackPlaceEl.textContent !== tSub) trackPlaceEl.textContent = tSub;
        if (trackDistEl.textContent !== '') trackDistEl.textContent = '';
        trackDistEl.hidden = true;
        return;
      }
      tracker.hidden = true;
      if (trackBtn) { tracker.replaceChildren(); trackBtn = null; trackQuest = null; }
      return;
    }
    tracker.hidden = false;
    const tgt = targetFor(q);
    const me = engine.player;
    const basePlaceText = GUIDE ? actionForQuest(q, tgt) : (tgt?.label || q.place || '');
    const pointSpot = tgt && tgt.kind === 'point' && Number.isFinite(tgt.x) && Number.isFinite(tgt.z) ? { x: tgt.x, z: tgt.z } : null;
    const arrivalCue = pointSpot && me && q.kind !== 'collect' && q.kind !== 'class' // FIRST_CLASS: its quest names its own step
      ? arrivalHintFor(me, pointSpot, arrivalRadiusForTarget(tgt))
      : null;
    const placeText = arrivalCue || basePlaceText;
    let badgeText = '';
    if (q.kind === 'collect' && !q.storyTalkTo) {
      const cp = collectProgress(q, qstate, bagItemsNow());
      badgeText = cp ? `${cp.have} of ${cp.count}` : '';
    } else if (tgt && me) {
      badgeText = Math.round(Math.hypot(tgt.x - me.x, tgt.z - me.z)) + ' m';
    }
    // Update text in place so touch taps never get dropped across a 0.25 s tick rebuild
    trackQuest = q;
    if (!trackBtn) {
      trackBtn = btn('', () => { if (trackQuest) openLetter(trackQuest); else if (!(firstChapter() && openEnroll(api, hud))) openQuests(); }, 'mmo-track');
      trackTitleEl = h('strong', '');
      const sub = h('span', 'mmo-track-sub');
      trackPlaceEl = h('span', 'mmo-track-place');
      trackDistEl = h('b', 'mmo-track-dist');
      sub.append(trackPlaceEl, trackDistEl);
      trackBtn.append(trackTitleEl, sub);
      tracker.replaceChildren(trackBtn);
    }
    if (trackTitleEl.textContent !== q.title) trackTitleEl.textContent = q.title;
    if (trackPlaceEl.textContent !== placeText) trackPlaceEl.textContent = placeText;
    if (trackDistEl.textContent !== badgeText) trackDistEl.textContent = badgeText;
    trackDistEl.hidden = !badgeText;
  }
  function dropNew() {
    questStarted = true;
    bindAcademics();
    if (!mayQuest() || pendingNext || !guideReady) return [];
    const line = questLine();
    const fresh = newScrolls(progress?.level ?? 1, qstate, line, questOpts());
    if (!fresh.length) {
      ensureActiveYearChapter();
      const cur = activeQuest();
      lastActiveKey = cur ? `${cur.id}|${cur.ticks ?? ''}|${cur.place ?? ''}` : '';
      renderScrolls(); renderTracker(); syncGuide();
      if (GUIDE) maybeShowIntroNote(cur);
      return [];
    }
    const q = fresh[0];
    if (!qstate.seen.includes(q.id)) qstate.seen.push(q.id);
    qstate.accepted = [q.id];
    storeQ();
    ensureActiveYearChapter();
    const curNow = activeQuest() || q;
    lastActiveKey = `${curNow.id}|${curNow.ticks ?? ''}|${curNow.place ?? ''}`;
    renderScrolls([q.id]);
    renderTracker();
    syncGuide();
    if (GUIDE) maybeShowIntroNote(curNow);
    play('scroll');
    fire('quest', { id: q.id, state: 'offered' });
    guide?.emit('quest-start', { id: q.id, title: q.title });
    funnelMark('first_quest'); // the first-session funnel (src/funnel): silent unless the server advertises it
    return [curNow];
  }
  function refreshStudy() {
    if (!mayQuest()) { deferredRewardToast = null; introNote?.hide(); completeCard?.hide(); hideLandPrompt(); hideNearRing(); }
    else if (guideReady) dropNew();
    renderScrolls();
    renderTracker();
    syncGuide();
  }
  function startFirstQuest() {
    guideReady = true;
    if (!mayQuest()) { refreshStudy(); return null; }
    dropNew();
    return activeQuest();
  }
  function acknowledgeHeld() {
    heldAnn = null;
    heldAt = null;
    finishPendingNext();
  }
  function holdNext(ann, player) {
    clearTimeout(nextTimer);
    nextTimer = 0;
    hideNearRing();
    pendingNext = true;
    heldAnn = ann || null;
    if (player && Number.isFinite(player.x) && Number.isFinite(player.z)) heldAt = { x: player.x, z: player.z };
    if (completeCard && heldAnn) completeCard.show(heldAnn, { onDone: acknowledgeHeld });
    renderScrolls();
    renderTracker();
    syncGuide();
  }
  function finishPendingNext() {
    clearTimeout(nextTimer);
    nextTimer = 0;
    if (!pendingNext) return;
    pendingNext = false;
    heldAnn = null;
    heldAt = null;
    if (GUIDE) {
      completeCard?.hide();
      banner?.hide?.();
      clearLevelOverlays();
    }
    const fresh = dropNew();
    if (!fresh.length) { renderScrolls(); renderTracker(); syncGuide(); }
    if (deferredRewardToast) {
      const msg = deferredRewardToast;
      deferredRewardToast = null;
      ui?.showToast?.(msg, { force: true });
    }
  }
  function scheduleNextScroll() {
    clearTimeout(nextTimer);
    hideNearRing();
    pendingNext = true;
    renderScrolls(); renderTracker(); syncGuide();
    nextTimer = setTimeout(finishPendingNext, NEXT_SCROLL_DELAY_MS);
  }
  let qAcc = 0;
  let landSpot = null;
  let landEl = null;
  let nearRingEl = null;
  function hideNearRing() {
    if (nearRingEl) nearRingEl.hidden = true;
  }
  function showNearRing(text) {
    if (!nearRingEl) return;
    if (nearRingEl.textContent !== text) nearRingEl.textContent = text;
    nearRingEl.hidden = false;
  }
  function hideLandPrompt() {
    landSpot = null;
    if (landEl) landEl.hidden = true;
  }
  function showLandPrompt(spot) {
    landSpot = spot;
    hideNearRing();
    if (landEl) landEl.hidden = false;
  }
  let approach = null;
  function openStoryTalk(npc) {
    if (npc && mountedMode(engine.player?.mode)) { if (STORY) story?.landFirst(npc); return; }
    if (!npc) return;
    const id = npc.id || npc.name;
    ui.showDialogue?.({ id, name: npc.name, role: npc.role || '', lines: Array.isArray(npc.lines) ? npc.lines : [] });
    engine.progress?.talked?.({ id, name: npc.name });
  }
  function beginApproach(person) {
    if (!isStoryNpc(person)) return false;
    const npc = person.raw || person;
    if (talkReady(engine.player, npc)) { openStoryTalk(npc); return true; }
    if (mountedMode(engine.player?.mode)) { if (STORY) story?.landFirst(npc); return true; }
    approach = { key: person.key };
    engine.autopilot?.moveTo?.(npc.x, npc.z, engine.player);
    return true;
  }
  function tickApproach() {
    if (!approach) return;
    const npc = people.get(approach.key)?.raw;
    if (!npc) { approach = null; engine.autopilot?.cancel?.(); return; }
    if (talkReady(engine.player, npc)) {
      engine.autopilot?.cancel?.();
      approach = null;
      openStoryTalk(npc);
      return;
    }
    if (!engine.autopilot?.active) { approach = null; return; }
    engine.autopilot.moveTo(npc.x, npc.z, engine.player);
  }
  function landHere() {
    const spot = landSpot;
    if (!spot || !engine.playing) return;
    const p = engine.player;
    const dest = landBeside(spot, p, (x, z) => !!buildingAt(engine.world, x, z) || !!waterAt(engine.world, x, z));
    if (!dest) return;
    const heading = Math.atan2(-(spot.z - dest.z), spot.x - dest.x);
    if (mountedMode(p.mode)) p.setMode('walk');
    engine.teleport?.(dest.x, dest.z, heading);
    hideLandPrompt();
  }
  // An errand counts only after the walk the server asks for since the player last landed (createWalkMeter,
  // src/mmo/quests.js): a jump, the land-here jump, a server correction, a new connection. Said once per quest.
  const walkMeter = createWalkMeter();
  let walkedEnough = false, walkNoteFor = null;
  engine.events?.addEventListener?.('teleport', () => { walkMeter.jumped(); walkedEnough = false; });
  net?.on?.('correction', () => { walkMeter.jumped(); walkedEnough = false; });
  net?.on?.('welcome', () => { walkMeter.jumped(); walkedEnough = false; });
  // The walk is measured on the positions the server got (net.sent, net.sentJumps: a congested socket skips some, and a
  // move of more than 25 m between two it got is a jump to the server too); without a server, on the player's own.
  let sentJumpsSeen = net?.sentJumps || 0;
  function walkSample() {
    if (!net?.url) return engine.player;
    if ((net.sentJumps || 0) !== sentJumpsSeen) { sentJumpsSeen = net.sentJumps || 0; walkMeter.jumped(); }
    const s = net.state === 'online' ? net.sent : null;
    return s ? { x: s.x, z: s.z, grounded: s.grounded, mode: engine.player?.mode } : null;
  }
  // the server has the player's position where the page has it (within a few metres): a claim sent now is checked there
  const SEEN_NEAR_M = 3;
  function serverSees(me) {
    if (!net?.url || !api.academics?.serverOn) return true;
    const s = net.state === 'online' ? net.sent : null;
    return !!(s && me && Number.isFinite(me.x) && Math.hypot(s.x - me.x, s.z - me.z) <= SEEN_NEAR_M);
  }
  function walkHold(q) {
    if (walkedEnough || !api.academics?.serverOn) { walkNoteFor = null; return false; }
    if (walkNoteFor !== q.id) {
      walkNoteFor = q.id;
      toast(`${q.title}: walk a few steps on foot here to count it.`);
    }
    return true;
  }
  // A quest whose goal is met while a major must be declared waits (mustDeclareFirst, src/mmo/quests.js): it finishes on
  // the first check after the declaration, an errand once the player is at its place again. Said once per quest.
  let declareNoteFor = null, awayNoteFor = null;
  // the connection has no answer from the year server yet (down for the moment, or up without this connection's year
  // state): a quest finished now waits for it (serverAway), however long that takes
  function connAway() { return serverAway(api.academics, !!net?.url); }
  function yearMissing() { return !!(YEAR_CLIENT && net?.url && !api.academics); }
  function awayHold(q) {
    if (!connAway()) { awayNoteFor = null; return false; }
    if (awayNoteFor !== q.id) { awayNoteFor = q.id; toast(net?.state === 'online' ? `${q.title}: waiting for the campus server. It finishes in a moment.` : `${q.title}: reconnecting to the campus server. It finishes once you are back online.`); }
    return true;
  }
  // The August steps that are claimed, NevadaFIT (ticks 0) and the lake (ticks 3), are counted by the First Year engine's
  // samples (src/year/runtime.js), taken only while engine._visitorNoQuests() is false. While the connection is down for
  // the moment they are not taken, so such a step is never done here with its claim lost: it counts on the first sample
  // once back online. Said once each time.
  // The same steps wait, as an errand does, for the walk the server asks for since the player last landed and for the
  // server to have the player's position (walkedEnough, serverSees).
  let augustNoteShown = '';
  function augustAwayHold() {
    const away = connAway();
    const unseen = !away && !!api.academics?.serverOn && (!walkedEnough || !serverSees(engine.player));
    if (!augustStepHeld(api.yearEvents?.state, away || unseen)) { augustNoteShown = ''; return false; }
    const why = away ? 'away' : (!walkedEnough ? 'walk' : '');
    if (why && augustNoteShown !== why) {
      augustNoteShown = why;
      toast(why === 'away' ? 'Reconnecting to the campus server. Your August step counts once you are back online.' : 'Walk a few steps on foot here to count your August step.');
    }
    return true;
  }
  engine._visitorNoQuests = () => !canStudy(engine.net) || augustAwayHold();
  function declareHold(q) {
    if (!mustDeclareFirst(api.academics)) { declareNoteFor = null; return false; }
    if (declareNoteFor !== q.id) {
      declareNoteFor = q.id;
      toast(q.kind === 'collect'
        ? `${q.title}: declare your major first. The quest finishes as soon as you have.`
        : `${q.title}: declare your major first, then come back here to finish it.`);
    }
    return true;
  }
  function checkErrands(dt) {
    qAcc -= dt; if (qAcc > 0) return; qAcc = 0.25;
    tickApproach();
    bindAcademics();
    walkedEnough = walkMeter.sample(walkSample());
    if (!canStudy(engine.net)) { if (!firstChapter()) { hideLandPrompt(); hideNearRing(); introNote?.hide(); completeCard?.hide(); guide?.setTarget(null); return; } }
    const me = engine.player;
    if (pendingNext && heldAt && completeCard?.isOpen && me && Number.isFinite(me.x)) {
      if (Math.hypot(me.x - heldAt.x, me.z - heldAt.z) > 12) {
        completeCard.away();
        renderTracker();
      }
    }
    const ry = runningYearNow();
    // Detect completion of a running First Year chapter without modifying src/year/**
    if (lastRunningYearId && (!ry || ry.id !== lastRunningYearId)) {
      const doneCh = readYearChapters({ api, world: engine.world, guideMode: GUIDE, nevadafitDone: nfDone() }).find((c) => c.id === lastRunningYearId && c.done);
      if (doneCh && !qstate.done.includes(doneCh.id)) {
        qstate.done.push(doneCh.id);
        qstate.accepted = qstate.accepted.filter((x) => x !== doneCh.id);
        storeQ();
        fire('quest', { id: doneCh.id, state: 'done' });
        lastRunningYearId = ry?.id || null;
        scheduleNextScroll();
        return;
      }
    }
    lastRunningYearId = ry?.id || null;
    if (pendingNext || !guideReady) { hideLandPrompt(); hideNearRing(); return; }
    ensureActiveYearChapter();

    const cur = rawActiveQuest();
    const aKey = cur ? `${cur.id}|${cur.ticks ?? ''}|${cur.place ?? ''}|${cur.bellMissed ? 1 : 0}` : '';
    if (aKey !== lastActiveKey) {
      lastActiveKey = aKey;
      if (questStarted && cur && !qstate.seen.includes(cur.id)) {
        dropNew();
        return;
      }
      renderScrolls();
      syncGuide();
    }
    // in a turn-in phase the target (and the land prompt) is the giver's own spot
    const tgt = cur ? targetFor(storyView(cur)) : null;
    const spot = tgt && tgt.kind === 'point' && Number.isFinite(tgt.x) && Number.isFinite(tgt.z) ? { x: tgt.x, z: tgt.z } : null;
    const spotRadius = arrivalRadiusForTarget(tgt);
    if (spot && mountedMode(me?.mode) && inLandZone(me, spot)) {
      showLandPrompt(spot);
    } else {
      hideLandPrompt();
      const cue = spot && cur && cur.kind !== 'collect' && cur.kind !== 'class' ? arrivalHintFor(me, spot, spotRadius) : null;
      if (cue) showNearRing(cue);
      else hideNearRing();
    }
    if (cur && cur.kind === 'errand' && qstate.seen.includes(cur.id)) {
      const place = placeByName(cur.place);
      const building = buildingByRef(place?.ref);
      const groundY = typeof engine.ctx?.heightAt === 'function' ? engine.ctx.heightAt(me.x, me.z) : undefined;
      const errandRadius = questArrivalRadius(cur, { building, spot, place });
      if (turnIn(cur)) {
        if (!isTurnInReady(cur, qstate) && errandReached(cur, place, me, { groundY, building, spot, spotRadius: errandRadius }) && !walkHold(cur) && serverSees(me)) arriveErrand(cur);
      } else if (errandReached(cur, place, me, { groundY, building, spot, spotRadius: errandRadius })) {
        if (!awayHold(cur) && !walkHold(cur) && !declareHold(cur) && serverSees(me)) { completeQuest(cur); return; }
      }
    } else if (cur && cur.kind === 'collect' && qstate.seen.includes(cur.id)) {
      const cp = collectProgress(cur, qstate, bagItemsNow());
      if (cp && cp.have >= cp.count) {
        if (turnIn(cur)) { if (!isTurnInReady(cur, qstate)) objectiveDone(cur); }
        else if (!awayHold(cur) && !declareHold(cur)) { completeQuest(cur); return; }
      }
    }
    renderTracker();
    syncGuide();
  }

  // level-up moment: light around the body, banner (level is earned, never gates quests)
  const lvFx = createLevelUpFx(engine);
  let banner = null;
  progress?.on?.('levelup', ({ level, synced }) => {
    // a level reached in another tab of the game: the light, the sound and the banner played there, here the bar follows
    if (!synced) {
      lvFx.play(); play('levelUp');
      if (!suppressLevelBanner && !(GUIDE && completeCard?.isOpen)) banner?.show(level, '');
    }
    bottom?.refresh();
  });
  progress?.on?.('xp', () => bottom?.refresh());
  progress?.on?.('sync', () => bottom?.refresh()); // what another tab earned: no pop, the bar follows

  // ---------- the person menu ----------
  let menuEl = null, menuPerson = null, bypassCalm = false, realInvites = false, saidTooLong = false;
  // a block list saved by an older version can be too long to send whole; the server then lets this player neither
  // send nor receive invites, and the player is told so (once as a toast, in the Duel row, in Blocked people)
  const T_TOO_LONG = 'Your block list is too long to send to the server, so duel invites with other players are off. Unblock a few people to turn them back on.';
  function closeMenu() { if (menuEl) stack.close('pmenu'); }
  function features() {
    const f = net?.features || {};
    return { pm: !!f.pm, signedIn: !!net?.auth?.account, mmoServer: serverOn && net?.state === 'online', snow: snowDuelAvailable(api, menuPerson),
      report: !!(f.chat || f.pm || f.stream), listTooLong: !blocks.fits() };
  }
  // a simulated student (the year layer flags it): actions that only make sense with a real account fail softly,
  // exactly like a real player who is busy — never with a message that names bots
  const isSimStudent = (p) => p?.kind === 'player' && p?.raw?.academic?.sim === true;
  const simBusy = (p) => toast(p.name + ' is busy right now.');
  const actions = {
    // without the social menu (the public build) a whisper opens the chat's Messages thread with that player (PM_ENABLED)
    whisper: (p) => {
      if (p.simulated) return openSimWhisper(p);
      if (isSimStudent(p)) { simBusy(p); return true; } // the server would refuse the PM anyway; same soft answer here
      return (api.socialWhisper ? api.socialWhisper(p.raw) : hud?.chat?.messagePlayer?.(p.id, p.name)) || toast('This player is not taking whispers right now.');
    },
    duel: (p) => invite(p),
    friend: (p) => {
      if (isSimStudent(p)) { simBusy(p); return; }
      if (friends.has(p.blockKey)) { friends.delete(p.blockKey); toast(p.name + ' is no longer a friend.'); } else { friends.add(p.blockKey); toast(p.name + ' added to your friends (on this device).'); } writeJSON(FRIENDS_KEY, [...friends]);
    },
    profile: (p) => openProfile(p),
    block: (p) => block(p),
    unblock: (p) => { unblock(p.blockKey, p.name); if (p.altKey) unblock(p.altKey, p.name); },
    report: (p) => { if (isSimStudent(p)) { simBusy(p); return; } if (p.kind === 'player') hud?.chat?.reportPlayer?.(p.id, p.name, true); },
  };
  function rowsFor(p) {
    return menuRows(p, { blocked: isBlocked, friend: (q) => friends.has(q.blockKey), features: features(), actions, extra: [...registry.values()],
      canWhisper: (q) => (api.socialWhisperable ? (api.socialWhisperable(q.raw) ? true : 'This player is not taking whispers right now.') : q.kind === 'player' && hud?.chat?.messagePlayer ? true : 'Whispers need the social menu in this build.') });
  }
  function openMenu(p, x, y) {
    if (!layer || !p) return;
    closeMenu(); closeHudPanels();
    menuPerson = p;
    menuEl = personMenu(p, rowsFor(p), x, y, (r, b) => {
      if (r.enabled !== true) { const why = menuEl.querySelector(`[data-why="${r.id}"]`); if (why) why.hidden = false; b.blur(); clampToView(menuEl, parseFloat(menuEl.style.left), parseFloat(menuEl.style.top)); return; }
      const person = people.get(p.key) || p;
      stack.close('pmenu');
      try { r.run?.(person); } catch (e) { console.error('[mmo] menu action', r.id, e); }
    });
    layer.append(menuEl);
    clampToView(menuEl, x + 6, y + 6);
    const el = menuEl;
    stack.open('pmenu', () => { el.remove(); if (menuEl === el) { menuEl = null; menuPerson = null; } });
    fire('menu', { person: p });
  }
  // a press anywhere else closes the menu (that press does not also walk: the engine saw the menu open when it began)
  document.addEventListener('pointerdown', (e) => { if (menuEl && !e.target.closest?.('.mmo-pmenu')) closeMenu(); }, true);

  function block(p) {
    // only a block that is really in the list is confirmed
    if (!blocks.add(p.blockKey, p.name)) {
      toast(blocks.has(p.blockKey) ? p.name + ' is already blocked.' : 'Your block list is full (200 people). Unblock someone in System › Blocked people first.');
      return;
    }
    if (p.kind === 'player') {
      const f = net?.features || {};
      if ((f.chat || f.pm || f.stream) && (net.auth?.account || f.stream)) { try { hud?.chat?.blockPlayer?.(p.id, p.name, true); } catch { /* chat path refused */ } }
      resync();
    }
    fire('block', { blockKey: p.blockKey, name: p.name });
    hideBlockedChat();
    toast(p.name + ' is blocked. Undo it in System › Blocked people.');
  }
  function unblock(key, name) {
    if (!blocks.remove(key)) return;
    resync(); // the server's list is replaced whole: the key and its display-name alias both go
    if (!key.startsWith('npc:') && key.length >= 10 && net?.chat?.blocked?.has(key)) { try { net.chat.unblock(key); } catch { /* ignore */ } }
    fire('unblock', { blockKey: key, name });
    hideBlockedChat();
    toast(name + ' is unblocked.');
  }
  // chat lines from blocked people (by display name; signed-in blocks also go through the chat server's own list)
  function hideBlockedChat() {
    const names = blockedNames(blocks, net?.players?.values?.() || [], seenBlockedNames);
    for (const line of hud?.el.querySelectorAll('.chat-line') || []) {
      const n = line.querySelector('.chat-name')?.textContent;
      line.classList.toggle('mmo-blocked-line', lineBlocked(n, line.getAttribute('data-pid'), names, blocks));
    }
    // the Messages list: one row per conversation, named
    for (const row of hud?.el.querySelectorAll('.conv-row') || []) {
      const n = row.querySelector('.conv-name')?.textContent;
      row.classList.toggle('mmo-blocked-line', lineBlocked(n, row.getAttribute('data-pid'), names, blocks));
    }
    // the folded chat's one-line preview is "Name: text"
    for (const prev of hud?.el.querySelectorAll('.chat-bar-prev') || []) {
      prev.classList.toggle('mmo-blocked-prev', previewBlocked(prev.textContent, names));
    }
  }
  // a blocked player's speech bubble is cleared in the same event that set it, before any frame can draw it
  // a display name seen speaking with a blocked pid stays hidden for the page, also after that player has left
  const seenBlockedNames = new Set();
  function noteSpeaker(from) {
    if (from && typeof from.name === 'string' && from.name && blocks.hasAny(from.pid) && !seenBlockedNames.has(from.name)) { seenBlockedNames.add(from.name); hideBlockedChat(); }
  }
  const blockedPlayer = (p) => !!p && (blocks.hasAny(p.pid, p.name) || blocks.hasName(p.name));
  const clearBubble = (p) => { if (blockedPlayer(p)) p.bubble = null; };
  net?.on?.('phrase', (d) => clearBubble(d?.player));
  net?.on?.('emote', (d) => clearBubble(d?.player));
  net?.on?.('chat', (m) => { noteSpeaker(m?.from); const id = m?.from?.id; if (Number.isInteger(id)) clearBubble(net.players?.get(id)); });
  net?.on?.('pm', (m) => noteSpeaker(m?.from));
  // a blocked campus character does not open its dialogue
  const showDialogue = ui.showDialogue;
  ui.showDialogue = function (npc) {
    if (npc && blocks.has('npc:' + npc.name)) { toast('You blocked ' + npc.name + '.'); return; }
    if (STORY && story?.onTalk(npc)) return; // a quest giver with business for the quest in hand (src/mmo/story)
    const person = npc ? people.get(storyPersonKey(npc)) : null;
    // Story NPCs have no person menu. E, the phone Talk button, and a click all pass the talk record,
    // whose id is the landmark, so the people list is read by name.
    const shown = person && snowDuelAvailable(api, person)
      ? withStoryDuel(npc, person, (p) => { ui.closeDialogue?.(); beginDuel(p); })
      : npc;
    return showDialogue.call(this, shown);
  };
  // the same three answers for a conversation box that shows them as choices (api.mmo.talkOptions; the Quad market's
  // box, src/quadhub/talk.js, asks here before it opens and then does not call the wrapper above)
  function talkOptions(npc) {
    if (!npc || typeof npc !== 'object') return null;
    const blocked = blocks.has('npc:' + npc.name);
    if (blocked) toast('You blocked ' + npc.name + '.');
    const person = people.get(storyPersonKey(npc)) || null;
    return talkOptionsFor({
      blocked,
      talking: !!(STORY && story?.isTalking()),
      act: STORY ? story?.planAct(npc) || null : null,
      openQuest: () => !!(STORY && story?.onTalk(npc)),
      person,
      duelOn: !!person && snowDuelAvailable(api, person),
      startDuel: (p) => { ui.closeDialogue?.(); beginDuel(p); },
    });
  }

  // whisper to a simulated campus character: set lines out, scripted lines back
  function openSimWhisper(p) {
    let turn = 0;
    const lines = engine.npcs?.talkableNear?.(p.x, p.z, 1.5)?.lines || [];
    openWin('whisper', { title: 'Whisper · ' + p.name, fill(body) {
      const log = h('div', 'mmo-wlog allow-scroll'); log.setAttribute('role', 'log');
      const say = (who, text, cls) => { const l = h('p', cls); l.append(h('strong', '', who + ' '), document.createTextNode(text)); log.append(l); log.scrollTop = log.scrollHeight; };
      const opts = h('div', 'mmo-wopts');
      PLAYER_LINES.forEach((t, i) => opts.append(btn(t, () => {
        say('You', t, 'is-me');
        const reply = simAnswer(p, i, lines, turn++);
        setTimeout(() => { if (wins.has('whisper')) say(p.name, reply, 'is-them'); }, answerDelayMs(p.name) / 2);
      })));
      body.append(log, opts, h('p', 'mmo-small', p.name + ' is a campus character and answers with scripted lines.'));
    } });
  }

  // ---------- duel invites ----------
  let outgoing = null; // { person, inv }
  // Every invite ends in something the player can read: accepted (the duel starts), declined, no answer, or why it
  // could not be sent. While it is open a small panel says it is pending, with Cancel.
  let pendingEl = null, outTimer = 0;
  // (an ended invite's outcome line stays a few seconds: a new invite, or a duel, clears whatever is still up)
  const clearPending = () => { for (const n of layer?.querySelectorAll('.mmo-pending') || []) n.remove(); pendingEl = null; };
  function showPending(p) {
    clearPending();
    const el = h('div', 'mmo-duel mmo-pending'); el.setAttribute('role', 'status');
    el.append(h('div', 'mmo-duel-sub', 'Duel invite sent to ' + p.name + ' · waiting for an answer'), btn('Cancel', () => cancelOutgoing(), 'mmo-duel-leave'));
    layer?.append(el); pendingEl = el;
  }
  // the outcome stays readable in the panel for a few seconds (the shared toast is often overwritten at once by
  // snowball hits), and goes to the toast too
  function endOutgoing(text) {
    clearTimeout(outTimer); outTimer = 0;
    const o = outgoing; outgoing = null;
    const el = pendingEl; pendingEl = null;
    if (el) {
      if (text && o) { el.replaceChildren(h('div', 'mmo-duel-sub mmo-outcome', o.person.name + text)); setTimeout(() => el.remove(), 4000); }
      else el.remove();
    }
    if (text && o) toast(o.person.name + text);
    return o;
  }
  const inviteTracker = createInviteTracker(); // which server replies belong to the open invite (src/mmo/invites.js)
  // give up the open server invite: a cancel goes now, or as soon as the server's mmo_sent arrives
  function abandonServerInvite() { const c = inviteTracker.cancel(); if (c.send) sendServer(c.send); return c; }
  // An invite cancelled here can still be accepted over there before the cancel arrives, and the server then starts
  // the duel. A duel that begins with someone whose cancelled invite the server has not yet resolved is left at once
  // (they read that this side left), so a cancel is always a cancel. The record belongs to that one invite
  // (src/mmo/invites.js createCancelRace): it goes when the server reports that invite's end or when the connection
  // drops, and not when this side accepts an invite from the same person (that is another invite).
  const cancelRace = createCancelRace();
  function cancelOutgoing() {
    if (!outgoing) return;
    if (!outgoing.person.simulated) { const c = abandonServerInvite(); if (c.had) cancelRace.note(outgoing.person.key, c.req, c.inv); }
    endOutgoing(': you cancelled the invite.');
  }
  // A duel began that is not the open invite's own (this side accepted someone else's invite, or the same person's
  // crossed one): the invite must not stay open behind the fight. Its panel goes with the duel panel, so it could
  // not be cancelled any more, and accepted later it would start a second duel. It is cancelled like any cancel.
  function dropOutgoingForDuel(key, inviteId) {
    const o = outgoing;
    if (!o) return;
    if (duelIsOfOpenInvite({ personKey: o.person.key, simulated: !!o.person.simulated, openInv: inviteTracker.open?.inv ?? null }, key, inviteId)) return;
    if (!o.person.simulated) { const c = abandonServerInvite(); if (c.had) cancelRace.note(o.person.key, c.req, c.inv); }
    endOutgoing(null);
    toast('Your duel invite to ' + o.person.name + ' was cancelled: a duel began.');
  }
  function invite(p) {
    if (outgoing) { toast('You already have an invite out. Wait for an answer.'); return; }
    if (p.simulated) {
      // the server gives a campus character's duel its start snowballs at most every 20 s
      const wait = Number(api.snow?.soloDuelWait?.()) || 0;
      if (wait > 0) { toast('Catch your breath: ' + p.name + ' can be invited in ' + wait + ' s.'); return; }
      outgoing = { person: p, inv: 'sim' };
      showPending(p);
      const o = outgoing;
      outTimer = setTimeout(() => {
        if (outgoing !== o) return;
        if (isBlocked(p)) { endOutgoing(' did not answer.'); return; }
        if (acceptsDuel(p.name)) { endOutgoing(' accepted the duel!'); layer?.querySelector('.mmo-pending')?.remove(); beginDuel(p); } else endOutgoing(' declined the duel.');
      }, answerDelayMs(p.name));
      return;
    }
    // every cancelled invite is remembered until the server reports its end; with too many of those open no new
    // invite goes out (nothing is forgotten to make room, a forgotten cancel could become a duel)
    const req = cancelRace.full ? null : inviteTracker.start(p);
    if (req == null) { toast(inviteTracker.full || cancelRace.full ? 'The campus has not answered your last invites yet. Try again in a moment.' : 'You already have an invite out. Wait for an answer.'); return; }
    if (!sendServer({ t: 'mmo_invite', kind: 'duel', to: p.id, req })) { inviteTracker.discard(); toast('Duel invites are off on this server.'); return; }
    outgoing = { person: p, at: performance.now() };
    showPending(p);
    // the server answers every invite at once (mmo_sent or a refusal); silence means it never got there
    outTimer = setTimeout(() => { const c = abandonServerInvite(); if (c?.had) cancelRace.note(p.key, c.req, c.inv); endOutgoing(': the invite did not reach the server. Try again in a moment.'); }, 5000);
  }
  // what an accepted invite waits for: the server's duel (src/snow shows it through its `duel` event). If it does
  // not come, the player reads that instead of a panel that never opens.
  let expectTimer = 0;
  function expectDuel(p) {
    clearTimeout(expectTimer);
    if (duel?.handle.active && duel.person.key === p.key) return;
    expected = p;
    expectTimer = setTimeout(() => {
      if (expected !== p) return;
      expected = null;
      if (!(duel?.handle.active && duel.person.key === p.key)) toast('The duel with ' + p.name + ' could not start.');
    }, 4000);
  }
  let expected = null;
  const RESULT_TEXT = { __proto__: null, nostart: ': the duel could not start (one of you is flying or has snowball fights off).', notready: ': you cannot duel right now. Get off the broom and keep snowball fights on.', off: ': duel invites between players are off in this version of the game.', declined: ' declined the duel.', expired: ' did not answer.', cancelled: ': the invite was cancelled.', unavailable: ' cannot be invited right now.', limited: ': wait a little before inviting again.', blocked: ': you blocked this person.' };
  let incoming = null; // { inv, from }
  function onServer(m) {
    if (!m || typeof m.t !== 'string' || !m.t.startsWith('mmo_')) return;
    if (m.t === 'mmo_cfg') { serverOn = m.on === true; if (serverOn) {
      realInvites = m.realInvites === true;
      if (!sync.connected() && !blocks.fits() && !saidTooLong) { saidTooLong = true; toast(T_TOO_LONG); }
    } return; }
    if (m.t === 'mmo_blocks') { sync.ack(m); return; }
    if (m.t === 'mmo_invite') {
      const from = m.from || {};
      const name = typeof from.name === 'string' ? from.name.slice(0, 32) : 'Player';
      // a blocked person's invite (the server refuses those too, once it has our list): no answer at all, so it
      // ends as "expired" like any unanswered invite and the block is not revealed
      if (blocks.hasAny(name, net?.players?.get(from.id)?.pid) || blocks.hasName(name)) return;
      if (incoming) { sendServer({ t: 'mmo_answer', inv: m.inv, ok: false }); return; }
      incoming = { inv: m.inv, from: { id: from.id, name, level: from.level ?? 1 } };
      play('invite');
      showInvite(incoming);
      return;
    }
    if (m.t === 'mmo_sent') {
      const r = inviteTracker.sent(m);
      if (r.type === 'cancel') { cancelRace.bind(m.req, m.inv); sendServer(r.send); return; } // an invite given up before its mmo_sent came
      if (r.type === 'sent' && outgoing && !outgoing.person.simulated) {
        // the server expires an unanswered invite after `ttl` seconds and says so; this is only a fallback
        clearTimeout(outTimer);
        const ttl = Number.isFinite(r.ttl) ? Math.max(10, Math.min(300, r.ttl)) : 30;
        // (it is a cancel like any other: the other side may have accepted in the same moment, and that invite's
        // duel must then be left, so the cancel is remembered until the server reports the invite's end)
        const who = outgoing.person.key;
        outTimer = setTimeout(() => { const c = abandonServerInvite(); if (c.had) cancelRace.note(who, c.req, c.inv); endOutgoing(' did not answer.'); }, (ttl + 5) * 1000);
      }
      return;
    }
    if (m.t === 'mmo_result') {
      // the server reports the end of an invite this side had cancelled: that invite's race is over. If it ended
      // accepted, its duel has begun (the start frame comes first) and was left there.
      cancelRace.resolved(m);
      if (incoming && m.inv === incoming.inv) {
        const inc = incoming; incoming = null; stack.close('invite');
        if (m.state === 'accepted') expectDuel(people.get('player:' + inc.from.id) || { key: 'player:' + inc.from.id, kind: 'player', id: inc.from.id, name: inc.from.name, level: inc.from.level, simulated: null });
        else if (m.state === 'nostart') toast('The duel with ' + inc.from.name + ' could not start (one of you is flying or has snowball fights off).');
        else if (m.state === 'cancelled' || m.state === 'expired') toast('The duel invite from ' + inc.from.name + ' ended.');
        return;
      }
      // only the open invite's own reply ends it (matched on its request number, then its invite id)
      const r = inviteTracker.result(m);
      if (r.type === 'end' && outgoing && !outgoing.person.simulated) {
        const accepted = r.state === 'accepted';
        const o = endOutgoing(accepted ? ' accepted the duel!' : (RESULT_TEXT[r.state] || ' did not answer.'));
        if (accepted && o) { layer?.querySelector('.mmo-pending')?.remove(); expectDuel(o.person); }
      }
    }
  }
  function showInvite(inc) {
    if (!layer) return;
    const el = inviteToast({ name: inc.from.name, level: inc.from.level, what: 'invites you to a snowball duel · first to ' + DUEL.firstTo }, (ok) => {
      if (inc.answered) return;
      inc.answered = true; // the toast closes now; `incoming` stays until the server's result starts (or ends) the duel
      sendServer({ t: 'mmo_answer', inv: inc.inv, ok }); stack.close('invite');
      if (!ok) incoming = null;
    });
    layer.append(el);
    // closed without an answer (Esc, a new window): that is a decline
    stack.open('invite', () => { el.remove(); if (incoming === inc && !inc.answered) { inc.answered = true; sendServer({ t: 'mmo_answer', inv: inc.inv, ok: false }); incoming = null; } });
  }
  // ---------- the duel: a snowball fight (src/snow; against a presence player the server runs it) ----------
  // One panel with both names, the score and the clock; a start count; a marker over the opponent (an arrow at the
  // screen edge when they are out of view); an end card that stays until it is read. The panel follows whatever
  // duel src/snow is running: one started here against a campus character, or the server's after an accepted invite.
  let duel = null; // { handle, person, el, score, clock, sub, mark, markTxt, count, lastCount, goUntil, offs }
  let endCard = null, endTimer = 0;
  const nameOfKey = (key, fallback) => people.get(key)?.name || fallback || 'your opponent';
  function closeEndCard() { clearTimeout(endTimer); endTimer = 0; endCard?.remove(); endCard = null; }
  function showEndCard(words) {
    closeEndCard();
    if (!layer) return;
    const el = h('button', 'mmo-duel-end is-' + words.tone); el.type = 'button'; el.setAttribute('aria-live', 'polite');
    el.append(h('strong', '', words.title), h('span', '', words.line), h('small', '', 'Snowball duel'));
    el.addEventListener('click', closeEndCard);
    layer.append(el); endCard = el;
    endTimer = setTimeout(closeEndCard, 6000);
  }
  function removeDuelUi(d) {
    for (const off of d.offs) { try { off?.(); } catch { /* ignore */ } }
    d.el.remove(); d.mark.remove(); d.count.remove();
    if (duel === d) { duel = null; layer?.classList.remove('mmo-in-duel'); }
    if (window.__mmoDuel === d.handle) window.__mmoDuel = null;
  }
  function showDuel(handle, person, inviteId = null) {
    if (!layer || !handle) return;
    if (duel) removeDuelUi(duel);
    clearPending();
    closeEndCard(); closeMenu();
    if (expected && expected.key === person.key) { expected = null; clearTimeout(expectTimer); }
    const el = h('div', 'mmo-duel'); el.setAttribute('role', 'status');
    const score = h('div', 'mmo-duel-score');
    const sub = h('div', 'mmo-duel-sub');
    const clock = h('span', 'mmo-duel-clock');
    sub.append(h('span', 'mmo-duel-what', 'Snowball duel · first to ' + handle.firstTo + ' · '), clock);
    el.append(score, sub, btn('Leave duel', () => handle.abort(), 'mmo-duel-leave'));
    const mark = h('div', 'mmo-duel-mark'); mark.setAttribute('aria-hidden', 'true');
    const markTxt = h('span', 'mmo-duel-mark-t', 'Opponent');
    mark.append(h('i', 'mmo-duel-mark-a'), markTxt);
    const count = h('div', 'mmo-duel-count'); count.setAttribute('aria-live', 'assertive'); count.hidden = true;
    layer.append(el, mark, count);
    layer.classList.add('mmo-in-duel'); // on a phone the quest tracker gives its place to the duel panel
    // the score: "You 1 – 0 Clara", and under the opponent's name one dot for each snowball they can hold, the ones
    // they hold now filled in (so a player sees when the other side has to run for snow)
    const meTxt = h('span', 'mmo-duel-me'), themTxt = h('span', 'mmo-duel-name');
    const balls = h('span', 'mmo-duel-balls'); balls.setAttribute('role', 'img'); balls.hidden = true;
    const dots = []; for (let i = 0; i < handle.maxSnowballs; i++) { const b = h('b'); balls.append(b); dots.push(b); }
    const them = h('span', 'mmo-duel-them'); them.append(themTxt, balls);
    score.append(meTxt, h('i', '', '–'), them);
    const d = { handle, person, el, score, clock, sub, mark, markTxt, count, them, balls, dots, lastBalls: undefined, lastCount: null, lastClock: null, lastMark: null, lastLabel: 'Opponent', goUntil: 0, offs: [] };
    duel = d;
    const draw = (s = handle.read()) => { meTxt.textContent = 'You ' + s.me; themTxt.textContent = s.them + ' ' + person.name; };
    draw();
    d.offs.push(handle.on('hit', (s) => { draw(s); el.classList.remove('is-hit'); void el.offsetWidth; el.classList.add('is-hit'); }));
    const end = (event) => (detail) => {
      const s = { me: detail?.me ?? handle.score.me, them: detail?.them ?? handle.score.them };
      removeDuelUi(d);
      const words = endWords(event, detail?.reason, s, person.name);
      showEndCard(words);
      toast(words.title + (words.tone === 'off' ? '' : ' · ' + s.me + ' – ' + s.them));
      fire('duel-end', { person, result: event, reason: detail?.reason || null, score: s });
    };
    d.offs.push(handle.on('win', end('win')), handle.on('lose', end('lose')), handle.on('abort', end('abort')));
    window.__mmoDuel = handle;
    fire('duel-start', { person, firstTo: handle.firstTo, seconds: handle.seconds, inviteId });
    updateDuelUi();
  }
  // where the duel opponent is now: { x, y, z, head } with y at the feet, or null when not in view of this client
  const _opp = { x: 0, y: 0, z: 0, head: 1.7 };
  function opponentNow(person) {
    if (person.kind === 'player') {
      const p = net?.players?.get(person.id);
      if (!p || !p.hasPos) return null;
      _opp.x = p.x; _opp.y = p.y ?? 0; _opp.z = p.z; _opp.head = 1.2;
      return _opp;
    }
    for (const t of engine.npcs?.talkables?.() || []) {
      if (t.name !== person.name) continue;
      _opp.x = t.x; _opp.y = t.y - 2.1; _opp.z = t.z; _opp.head = 1.3; // as src/mmo/people.js npcRows
      return _opp;
    }
    const q = people.get(person.key); // someone a registered provider brought (a crowd person): the slow way
    if (!q) return null;
    _opp.x = q.x; _opp.y = q.y; _opp.z = q.z; _opp.head = q.head || 1.7;
    return _opp;
  }
  // every frame while a duel is on: the clock, the start count, the marker over the opponent
  function updateDuelUi() {
    const d = duel;
    if (!d) return;
    if (!d.handle.active) { removeDuelUi(d); return; } // ended without an event reaching us: never a stale panel
    const cd = d.handle.countdown;
    const clk = cd > 0 ? 'get ready' : clockText(d.handle.remainingSeconds);
    if (clk !== d.lastClock) { d.clock.textContent = clk; d.lastClock = clk; } // once a second, not once a frame
    if ((cd > 0) !== d.counting) { d.counting = cd > 0; d.el.classList.toggle('is-count', d.counting); } // the phone row drops "get ready": the big count says it
    // the opponent's snowballs: written only when the number changes; no dots at all while it is not known
    const nb = d.handle.opponentSnowballs;
    if (nb !== d.lastBalls) {
      d.lastBalls = nb;
      d.balls.hidden = nb === null; d.them.classList.toggle('has-balls', nb !== null);
      if (nb !== null) {
        for (let i = 0; i < d.dots.length; i++) d.dots[i].classList.toggle('is-on', i < nb);
        const words = ballsWords(d.person.name, nb);
        d.balls.setAttribute('aria-label', words); d.balls.title = words;
      }
    }
    const now = performance.now();
    const n = cd > 0 ? Math.ceil(cd) : 0;
    if (n !== d.lastCount) {
      if (n > 0) { d.count.textContent = String(n); d.count.hidden = false; d.count.classList.remove('is-go'); }
      else if (d.lastCount !== null) { d.count.textContent = 'Go!'; d.count.hidden = false; d.count.classList.add('is-go'); d.goUntil = now + 900; play('invite'); }
      // each number pops in: restart the animation
      d.count.style.animation = 'none'; void d.count.offsetWidth; d.count.style.animation = '';
      d.lastCount = n;
    }
    if (n === 0 && !d.count.hidden && now > d.goUntil) d.count.hidden = true;
    // the marker: the opponent is looked up directly (not through the whole sorted people list, every frame)
    const q = opponentNow(d.person);
    const me = engine.player;
    if (!q || !me || !engine.camera) { if (!d.mark.hidden) d.mark.hidden = true; return; }
    const head = project(q.x, q.y + q.head + 0.42, q.z);
    const m = engine.camera.matrixWorld.elements; // column 0 = the camera's right, column 2 = its back
    const rx = q.x - m[12], rz = q.z - m[14];
    const side = rx * m[0] + rz * m[2], ahead = -(rx * m[8] + rz * m[10]);
    const place = markerPlace(head ? { ...head, behind: false } : { behind: true }, innerWidth, innerHeight, Math.atan2(side, ahead));
    const dist = Math.hypot(q.x - me.x, q.z - me.z);
    if (d.mark.hidden) d.mark.hidden = false;
    // only what changed is written (the HUD watches its subtree for changes)
    const edgeSide = place.edge ? (place.x > innerWidth / 2 ? 'r' : 'l') : '';
    const tf = Math.round(place.x) + ',' + Math.round(place.y) + ',' + edgeSide;
    if (tf !== d.lastMark) {
      d.lastMark = tf;
      d.mark.classList.toggle('is-edge', place.edge);
      d.mark.classList.toggle('is-left', edgeSide === 'l'); d.mark.classList.toggle('is-right', edgeSide === 'r');
      d.mark.style.transform = 'translate(' + Math.round(place.x) + 'px,' + Math.round(place.y) + 'px)';
      d.mark.style.setProperty('--a', place.angle + 'rad');
    }
    // over the head the person's own name tag already says who it is; at the edge the marker carries name and distance
    const label = place.edge ? d.person.name + ' · ' + Math.round(dist) + ' m' : 'Opponent';
    if (label !== d.lastLabel) { d.markTxt.textContent = label; d.lastLabel = label; }
  }
  // a duel with a campus character starts here (after it accepted); a presence player's starts on the server
  function beginDuel(p) {
    const handle = startDuel(api, p, DUEL);
    if (!handle) {
      const wait = Number(api.snow?.soloDuelWait?.()) || 0;
      toast(wait > 0 ? 'The duel could not start yet: try again in ' + wait + ' s.' : 'The duel could not start: snowball fights are not possible right now.');
      fire('duel-end', { person: p, result: 'abort', reason: 'no_start' });
    }
  }
  // src/snow says a duel began (this client's own start above, or the server's): draw it
  api.snow?.on?.('duel', (dd) => {
    if (dd?.state !== 'start') return;
    const handle = activeDuel(api);
    if (!handle) return;
    const key = dd.opponentId;
    // wanted: this side accepted their invite (expected), or has a new invite out to them
    const wanted = !!(expected && expected.key === key) || !!(outgoing && outgoing.person.key === key) || !!(incoming && incoming.answered && 'player:' + incoming.from.id === key);
    if (cancelRace.shouldLeave(key, wanted, dd.inviteId ?? null)) { handle.abort(); return; }
    dropOutgoingForDuel(key, dd.inviteId ?? null);
    let known = people.get(key) || (expected?.key === key ? expected : null) || (outgoing?.person.key === key ? outgoing.person : null);
    const id = /^player:(\d+)$/.exec(key);
    // the duel starts before the invite's result arrives; when this client has not learnt the other player's name yet
    // (the people list then says "Player"), the invite that was just answered or sent carries it
    const fromInvite = incoming && 'player:' + incoming.from.id === key ? incoming.from.name : (outgoing?.person.key === key ? outgoing.person.name : null);
    if (known && known.name === 'Player' && fromInvite && fromInvite !== 'Player') known = { ...known, name: fromInvite };
    showDuel(handle, known || { key, kind: id ? 'player' : 'npc', id: id ? Number(id[1]) : key, name: nameOfKey(key, id ? net?.players?.get(Number(id[1]))?.name : key.replace(/^npc:/, '')), level: 1, simulated: id ? null : true }, dd.inviteId ?? (dd.server ? null : 'sim')); // the accepted invite's id; 'sim' for a campus character's, as before
  });

  // ---------- server link ----------
  // ---------- block list sync ----------
  // The server keeps this connection's list only while the socket lives, and refuses invites to and from it until a
  // whole list has arrived, so the list goes on every join and after every change (src/mmo/sync.js: hello parts under
  // 4096 bytes, an answer per list, separate edit and resend timers).
  const sync = createBlockSync({
    send: (o) => sendServer(o), keys: () => blocks.serverKeys(), parts: helloParts,
    isOnline: () => serverOn && net?.state === 'online',
  });
  function resync() { sync.changed(); }
  function sendServer(obj) {
    if (!serverOn || net?.state !== 'online' || typeof net.sendExt !== 'function') return false;
    return !!net.sendExt(obj);
  }
  net?.on?.('message', onServer);
  // net.student is a getter (the link store). Read it through canStudy at each check. A null frame is the
  // welcome clear, before the server's own student frame, so it does not grant a quest in that gap.
  net?.on?.('student', (s) => { if (s && typeof s === 'object') refreshStudy(); });
  net?.on?.('state', (s) => { if (s !== 'online') { serverHuntOn = null; qAcc = 0; serverOn = false; inviteTracker.reset(); expected = null; clearTimeout(expectTimer); cancelRace.clear(); if (outgoing && !outgoing.person.simulated) endOutgoing(': the connection to the campus dropped, so the invite ended.'); if (incoming) { incoming = null; stack.forget('invite'); layer?.querySelector('.mmo-invite')?.remove(); } } });

  // ---------- gestures: click, right-click and long-press on the world ----------
  function canvasGestures() {
    const surfaces = [engine.renderer.domElement, hud?.el.querySelector('.touch-look')].filter(Boolean);
    let heldPoint = null;
    window.addEventListener('click', (e) => {
      if (!heldPoint) return;
      const { x, y } = heldPoint; heldPoint = null;
      if (Math.hypot(e.clientX - x, e.clientY - y) < 14) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
    const picked = (x, y) => {
      if (!engine.playing || !hud?.isVisible || hud.el.matches('.has-modal')) return null;
      if (stack.ids().some((id) => id !== 'pmenu')) return null;
      return people.pick(x, y);
    };
    // Right click and a long press: a player or a simulated student. A story NPC is the camera only.
    const tryOpen = (x, y) => {
      const p = picked(x, y);
      if (!p || rightClickPlan(p) === 'camera') return false;
      openMenu(p, x, y);
      return true;
    };
    // Left click: a story NPC is walked to, and their lines open in range. Everyone else keeps the menu.
    engine.worldClick = (x, y) => {
      const p = picked(x, y);
      if (!p) return false;
      if (leftClickPlan(p) === 'approach') return beginApproach(p);
      openMenu(p, x, y);
      return true;
    };
    // A phone tap is not a mouse click. Only a story NPC under it starts the walk-and-talk.
    engine.storyNpcTap = (x, y) => {
      const p = picked(x, y);
      if (!p || leftClickPlan(p) !== 'approach') return false;
      return beginApproach(p);
    };
    const talkCursor = (on) => { document.documentElement?.classList?.toggle?.('unr-talk', !!on); };
    for (const s of surfaces) {
      personGestures(s, { tryOpen, onHeld: (x, y) => { heldPoint = { x, y }; } });
      s.addEventListener('pointermove', (e) => {
        if (e.pointerType === 'touch') return;
        if (document.documentElement?.classList?.contains?.('unr-cam-look')) { talkCursor(false); return; }
        const p = people.pick(e.clientX, e.clientY);
        talkCursor(!!(p && isStoryNpc(p)));
      });
      s.addEventListener('pointerleave', () => talkCursor(false));
    }
  }

  // ---------- keyboard ----------
  // Capture, registered before the HUD exists: an open MMO window takes Esc first (it is the topmost thing),
  // except when YEAR's full-screen Departments directory (.yr-dir-backdrop, z-index 62) is open above Character.
  const modalOpen = () => hud.el.matches('.has-modal,.yr-has-modal') || !!document.querySelector('.yr-dir-backdrop');
  const photoOn = () => document.documentElement.classList.contains('photo-on') || !!window.__photo?.mode?.active;
  const chatBoxActive = () => !!hud.el.querySelector('.chat.is-moba.is-active');
  window.addEventListener('keydown', (e) => {
    if (!hud?.isVisible || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape' && stack.size && !document.querySelector('.yr-dir-backdrop')) { e.preventDefault(); e.stopImmediatePropagation(); stack.escape(); return; }
    if (isTyping(e.target)) return;
    if (STORY && story?.onKey(e)) { e.preventDefault(); e.stopImmediatePropagation(); return; } // E / Enter: Next
    if (e.repeat) return;
    if (e.code === 'KeyL' && landEl && !landEl.hidden) {
      e.preventDefault();
      e.stopImmediatePropagation();
      landHere();
      return;
    }
    if (e.code === 'KeyJ' && !modalOpen()) { e.preventDefault(); e.stopImmediatePropagation(); if (!stack.close('quests')) openQuests(); return; }
    if (menuEsc && e.code === 'KeyC' && !e.shiftKey && !modalOpen()) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (typeof api.openCharacterPage === 'function') api.openCharacterPage();
      else if (!stack.close('character')) openCharacter();
      return;
    }
    // While any MMO window stack is open (Esc menu, Character, Quests, Options...), single-key shortcuts for HUD
    // panels (M, I, H) close the stack first so panels never open behind it, and digits/G never leak to hidden emotes.
    if (menuEsc && stack.size && stack.top() !== 'pmenu' && !modalOpen()) {
      if (!e.shiftKey && (e.code === 'KeyM' || e.code === 'KeyH')) { stack.closeAll(); return; }
      if (!e.shiftKey && e.code === 'KeyI') {
        const bt = hudTool('.tool-bag');
        if (bt && !bt.hidden) { stack.closeAll(); return; }
        e.preventDefault(); e.stopImmediatePropagation(); toast('The bag opens while a treasure hunt is on.'); return;
      }
      if (!e.shiftKey && (/^(Digit|Numpad)[1-8]$/.test(e.code) || e.code === 'KeyG')) {
        e.preventDefault(); e.stopImmediatePropagation(); return;
      }
    }
    if (stack.size && stack.top() !== 'pmenu') return; // a window is open: keys stay with it
    if (menuEsc) {
      // During NPC dialogue (e.g. Hector), digits never fall through to background emotes or retired quick bar
      if (/^(Digit|Numpad)[1-8]$/.test(e.code) && !e.shiftKey && hud.el.matches('.has-dlg') && !modalOpen() && !hud.el.matches('.chat-typing') && !photoOn()) {
        e.preventDefault(); e.stopImmediatePropagation(); return;
      }
      // Number keys 1–4 do nothing in normal play (the 1–4 action bar is removed; broom stays on T, photo on P, emotes on G).
      // Still allowed inside open modals (Emote wheel .has-modal, Class Game quiz .yr-has-modal) and typing inputs.
      if (/^(Digit|Numpad)[1-4]$/.test(e.code) && !e.shiftKey && !modalOpen() && !hud.el.matches('.has-dlg,.chat-typing') && !photoOn()) {
        e.preventDefault(); e.stopImmediatePropagation(); return;
      }
      // Under VITE_MENU_ESC=1 the Adventurer 7-slot .qbar is retired: keep Digit5-8 from triggering hidden qbar slots
      // (while leaving Digit1-8 working inside the Emote wheel, where .has-modal is active).
      if (/^(Digit|Numpad)[5-8]$/.test(e.code) && !e.shiftKey && hud.el.classList.contains('has-bar') && !modalOpen() && !hud.el.matches('.has-dlg,.chat-typing') && !photoOn()) {
        e.preventDefault(); e.stopImmediatePropagation(); return;
      }
    } else if (/^Digit[1-3]$/.test(e.code) && !e.shiftKey && !hud.el.matches('.has-modal')) {
      e.preventDefault(); e.stopImmediatePropagation(); bottom?.slot(Number(e.code.slice(5)) - 1);
    }
  }, true);
  // Bubble: after every other handler. Esc nobody used, with nothing open, opens the system window.
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.repeat || !hud?.isVisible || !engine.playing) return;
    const blocked = menuEsc
      ? (modalOpen() || hud.el.matches('.has-dlg,.chat-typing') || chatBoxActive() || isTyping(e.target) || photoOn())
      : (hud.el.matches('.has-modal,.has-dlg') || isTyping(e.target) || !!document.querySelector('.photo-mode, .ph-ui:not([hidden])'));
    if (stack.escape({ handled: e.defaultPrevented, blocked }) === 'opened') e.preventDefault();
  });

  // ---------- HUD ----------
  function attach(x) {
    if (hud || !x?.el) return;
    hud = x;
    hud.el.classList.add('mmo-on');
    hud.el.classList.remove('mmo-theme-a', 'mmo-theme-b');
    if (GUIDE) hud.el.classList.add('mmo-guide-v3');
    hud.el.parentElement?.classList.add('mmo-root');
    if (menuEsc) {
      hud.el.classList.add('mmo-esc-on');
      hud.el.parentElement?.classList.add('mmo-esc-root');
      // Single Character page: redirect every HUD Character entry (C, .chip-level, .tool-sheet, Bag looks) to [data-win="character"]
      api.openCharacterPage = () => {
        if (hud?.el.classList.contains('calm-menu-open')) {
          bypassCalm = true;
          try { hud.el.querySelector('.calm-menu-btn')?.click(); } finally { bypassCalm = false; }
        }
        if (!stack.close('character')) openCharacter();
      };
    }
    layer = h('div', 'mmo-layer');
    banner = createBanner(layer);
    bottom = menuEsc
      ? createActionBar({
        progress,
        onOpenCharacter: () => { if (typeof api.openCharacterPage === 'function') api.openCharacterPage(); else if (!stack.close('character')) openCharacter(); },
      })
      : createBottomBar({ engine, api, progress, hud, toast, open: { character: openCharacter, quests: openQuests, system: openSystem } });
    landEl = h('div', 'mmo-land');
    landEl.hidden = true;
    landEl.setAttribute('role', 'status');
    const landBtn = h('button', 'mmo-land-btn', 'Land');
    landBtn.type = 'button';
    landBtn.setAttribute('aria-label', 'Land to check in');
    landEl.append(h('span', 'mmo-land-text', 'Land to check in'), h('kbd', 'mmo-land-key', 'L'), landBtn);
    landBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); });
    landBtn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); landHere(); });
    nearRingEl = h('div', 'mmo-near-ring', 'Almost there, step into the ring');
    nearRingEl.hidden = true;
    nearRingEl.setAttribute('role', 'status');
    nearRingEl.setAttribute('aria-live', 'polite');
    layer.append(column, tracker, bottom.el, landEl, nearRingEl);
    hud.el.append(layer);
    if (GUIDE) {
      introNote = createIntroNote(layer, {
        isMobile: !!api.isMobile,
        onDismiss: () => dismissIntroNote(),
        onOpenLog: (q) => { if (q) openLetter(q); else openQuests(); },
        onShowMap: (q) => {
          const tgt = q ? targetFor(q) : null;
          if (tgt) { guide?.clearPin?.(); guide?.openOnMap(tgt); }
        },
      });
      completeCard = createCompleteCard(layer, {
        onDone: () => acknowledgeHeld(),
        onHide: () => renderTracker(),
      });
    }
    // PLAY_FIRST: the "Save your student & progress" card after a visitor's first reward (src/playfirst/prompt.js)
    mountSavePrompt({ api, engine, hud, layer, on: firstChapter, cardOpen: () => !!completeCard?.isOpen, windowsOpen: () => stack.size > 0, guideReady: () => guideReady });
    guide = createQuestGuide({
      engine, api, ui, layer, collectInfo, onPickup,
      getActiveQuest: activeQuest,
      openQuestLog: () => { openQuests(); return true; },
      startFirstQuest,
    });
    // Keep the live Help panel (H), About controls list, and legacy level chip title accurate under VITE_MENU_ESC=1
    if (menuEsc) {
      let patchingHelp = false;
      const uiScope = hud.el.parentElement || hud.el;
      const helpObservers = [];
      const syncHelp = () => {
        if (patchingHelp) return;
        patchingHelp = true;
        try {
          const f = helpFeatures(api, { root: hud.el.closest('.unr-ui') || null });
          for (const helpEl of uiScope.querySelectorAll('.modal-help')) patchHelpModalForMenuEsc(helpEl, f, h);
          for (const aboutEl of uiScope.querySelectorAll('.modal-about')) patchAboutModalForMenuEsc(aboutEl);
          patchLevelChipTitle(hud.el);
        } finally {
          for (const ob of helpObservers) ob.takeRecords();
          patchingHelp = false;
        }
      };
      syncHelp();
      for (const modalEl of uiScope.querySelectorAll('.modal-help, .modal-about')) {
        const ob = new MutationObserver(syncHelp);
        ob.observe(modalEl, { attributes: true, attributeFilter: ['hidden'], childList: true, subtree: true });
        helpObservers.push(ob);
      }
      const lvChip = hud.el.querySelector('.chip-level');
      if (lvChip) {
        const ob = new MutationObserver(syncHelp);
        ob.observe(lvChip, { attributes: true, attributeFilter: ['title'] });
        helpObservers.push(ob);
      }
    }
    if (STORY) {
      story = createStory({
        engine, api, openWin, stack, toast, btn, play,
        getQuest: rawActiveQuest,
        getState: () => qstate,
        isSeen: (id) => qstate.seen.includes(id),
        bagItems: bagItemsNow,
        reachedNow: (q) => {
          if (q?.kind !== 'errand') return false;
          const place = placeByName(q.place), me = engine.player;
          const groundY = typeof engine.ctx?.heightAt === 'function' ? engine.ctx.heightAt(me.x, me.z) : undefined;
          const tgt = resolvePlaceTarget(q, api, engine.world);
          const spot = tgt && tgt.kind === 'point' && Number.isFinite(tgt.x) && Number.isFinite(tgt.z) ? { x: tgt.x, z: tgt.z } : null;
          const bldg = buildingByRef(place?.ref);
          const spotRadius = questArrivalRadius(q, { building: bldg, spot, place });
          return errandReached(q, place, me, { groundY, building: bldg, spot, spotRadius });
        },
        store: storeQ,
        sync: () => mergeQuestState(qstate, loadState()),
        complete: (q) => completeQuest(q),
        claim: handInClaim,
        refused: handInRefused,
        refresh: () => { renderScrolls(); renderTracker(); syncGuide(); },
        // finds handed in with no server keeping the quest leave the bag here (server/hunt `give`, where offered); a hand-in
        // the server paid had them taken by the server with the payment (server/year takeFinds)
        giveItems: (kind, n) => (huntLive() === 'on' ? !!net?.hunt?.give?.(kind, n) : false),
      });
    }
    // the calm HUD's Menu button opens the same system window (touch); "All tools" in it still opens the calm list
    hud.el.addEventListener('click', (e) => {
      if (menuEsc && e.target.closest?.('.chip-level, .tool-sheet')) {
        e.preventDefault(); e.stopImmediatePropagation();
        api.openCharacterPage?.();
        return;
      }
      const b = e.target.closest?.('.calm-menu-btn');
      if (!b || bypassCalm) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (stack.has('system')) { if (menuEsc) stack.closeAll(); else stack.close('system'); }
      else openSystem();
    }, true);
    canvasGestures();
    renderScrolls(); renderTracker(); syncGuide();
    new MutationObserver(() => hideBlockedChat()).observe(hud.el, { childList: true, subtree: true });
    // first scroll of a new player drops in when play starts (under VITE_GUIDE=1, waits for START's onboard.done if active)
    let first = true;
    const startPlay = () => {
      if (!first || !engine.playing) return;
      first = false;
      if (GUIDE) {
        stopOnboardWatch?.();
        stopOnboardWatch = watchOnboardDone(api, engine, () => startFirstQuest());
      } else setTimeout(dropNew, 900);
    };
    const show = hud.show?.bind(hud);
    if (show) hud.show = (...a) => { const r = show(...a); startPlay(); return r; };
    if (hud.isVisible) startPlay();
  }
  const prevAttach = api.attachSocial;
  api.attachSocial = (x) => { prevAttach?.(x); attach(x); };
  if (ui.hud) attach(ui.hud);

  // ---------- per frame ----------
  const update = ui.update;
  let last = performance.now();
  ui.update = function (dt) {
    update.call(this, dt);
    const now = performance.now(); const d = Number.isFinite(dt) ? dt : (now - last) / 1000; last = now;
    lvFx.update(d);
    huntWatch.check();
    if (!hud?.isVisible) return;
    checkErrands(d);
    story?.update(d);
    guide?.update(d);
    bottom?.update(d);
    updateDuelUi();
    // speech bubbles over blocked players' heads
    for (const p of net?.players?.values?.() || []) if (p.bubble && (blocks.hasAny(p.pid, p.name) || blocks.hasName(p.name))) p.bubble = null;
    if (menuPerson && !people.get(menuPerson.key)) closeMenu(); // the person left
  };

  api.mmo = {
    version: 1,
    events,
    talkOptions,
    people: { pick: (x, y) => people.pick(x, y), list: () => people.list(), get: (k) => people.get(k), register: (fn) => people.register(fn) },
    menu: {
      register(row) { if (!row || typeof row.id !== 'string' || typeof row.run !== 'function') return () => {}; registry.set(row.id, row); return () => registry.delete(row.id); },
      open: (p, x, y) => openMenu(p, x, y),
      close: closeMenu,
    },
    character: {
      registerSection(sec) {
        if (!sec || typeof sec.id !== 'string' || typeof sec.render !== 'function') return () => {};
        charSections.set(sec.id, sec);
        refreshCharSlot();
        return () => { charSections.delete(sec.id); refreshCharSlot(); };
      },
      refresh: refreshCharSlot,
    },
    actionBar: {
      enabled: false,
      isHidden: () => false,
      setHidden: () => false,
      slot: () => false,
    },
    // has(): a Person, a block key, or an MMO person key ('player:<net id>' is resolved to that player's pid and name)
    blocks: { has: (x) => (typeof x === 'string' ? personKeyBlocked(blocks, x, net?.players) : isBlocked(x)), list: () => blocks.list() },
    windows: {
      open(el, { onClose, id = 'ext:' + Math.random().toString(36).slice(2) } = {}) { layer?.append(el); stack.open(id, () => { el.remove(); onClose?.(); }); return id; },
      close: (id) => stack.close(id), top: () => stack.top(),
    },
    // tests and stills
    _: { stack, blocks, openSystem, openCharacter, openQuests, openOptions, openBlocked, openHelp, openLetter, openProfile, openSimWhisper, openMenu,
      showInvite: (from) => { incoming = { inv: 'test', from }; showInvite(incoming); }, beginDuel, duel: () => duel, showEndCard, dropNew, renderScrolls, lvFx, banner: () => banner, qstate: () => qstate,
      questLine, currentQuest: activeQuest, story: () => story, huntState, huntLive, guide: () => guide, introNote: () => introNote, completeCard: () => completeCard, startFirstQuest, collectInfo, onPickup, checkErrands: () => { qAcc = 0; checkErrands(0.3); },
      project, resetQuests() { clearTimeout(nextTimer); nextTimer = 0; pendingNext = false; heldAnn = null; heldAt = null; questStarted = false; lastActiveKey = ''; lastAutoActivateKey = ''; lastPickSeq = null; lastPickResult = null; patience.reset(); introNote?.hide(); completeCard?.hide(); qstate = { seen: [], accepted: [], done: [] }; saveState(qstate); saveQ(); }, prefs, people, menuEsc },
  };
  window.__mmo = api.mmo;
  return api.mmo;
}
