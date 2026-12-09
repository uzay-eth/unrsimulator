// Browser side of tools/econ-fit.mjs: renders the real ECON DOM (installEcon, the same code paths the node tests use,
// with the test fakes for the network and YEAR) into a real document styled by the real stylesheets, then measures it.
// Bundled by esbuild into the page; nothing here is part of a game build.
// Neighbours: YEAR's building bar, the quest tracker and the two toasts are DOM stubs with their real classes and the
// real CSS; the map-pin card, the quest note and the Quest Complete card are the real modules.
// The shell is the public build's HUD (deploy/public-build.env): the calm HUD (.calm, .calm-hud) with its clock, round
// map, place name and Menu button (stubs with their real classes and CSS), and the MMO Level/XP strip (#341, the real
// src/mmo/action-bar.js), always on screen. On a phone the calm corner is laid out by calm's own planCorner
// (src/ui/calm/corner.js) from the boxes as drawn, as src/ui/calm/hud.js layoutCorner does: --calm-col-bottom (under
// the clock and the strip), and the Help chip's place, icon or no-room state.
// Not measured: the player name plates (#344, #346) are drawn on the #net-overlay canvas (src/net/overlay.js, fillText),
// not in the DOM.
import { installEcon } from '../../src/econ/install.js';
import { createActionBar } from '../../src/mmo/action-bar.js';
import { planCorner, planDesktopLoad } from '../../src/ui/calm/corner.js';
import { createSnowUI } from '../../src/snow/ui.js';
import * as studentGate from '../../src/ui/social/student.js';
import { fakeNet, fakeYear, econState, item } from '../../src/econ/testkit.mjs';
import { MAX_SILVER, TASK_POOLS, MARKET_PLACE, COURSE_BOOK_ITEMS } from '../../shared/econ.js';
import { createTouch } from '../../src/ui/touch.js';
import { createQuickBar } from '../../src/ui/quickbar.js';
import { createIntroNote, createCompleteCard } from '../../src/mmo/guide/nevadafit.js';
import { createPinHudCard } from '../../src/mmo/guide/pin.js';
import { mountAdvisorTracker } from '../../src/year/academics/advisor/tracker.js';
import { mountAdvisorDialogue } from '../../src/year/academics/advisor/dialogue.js';
import { PASSIVE_MAX_DESKTOP, PASSIVE_MAX_MOBILE } from '../../src/ui/social/chat-box.js';
import { MARGIN, fits, bucket, regimeOf, noSlot, sideOf, shellKey, edgeY } from './table.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const HOUR = 3600_000;
// A table element's name: its first class. With a visitor's chip on screen, what it moves is an element of its own:
// the HUD's top-left chips with the Visitor chip among them (chip-visitor: it stands before the Level chip, so it and
// every chip after it stand lower than a student's do; its rows hold that column's worst bottom), and calm's Help chip
// (help-hint@visitor: from #358 calm's corner stacks the Help chip under the Visitor chip)
const visitorOn = (n) => !!n.ownerDocument?.querySelector('.hud-tl > .chip-visitor:not([hidden])');
const elName = (n) => {
  if (n.closest?.('.hud-tl') && visitorOn(n)) return 'chip-visitor';
  const k = [...n.classList][0];
  return k === 'help-hint' && n.closest?.('.calm-hud') && visitorOn(n) ? 'help-hint@visitor' : k;
};

// ---- the content: the longest names, the biggest numbers, and the singular
const ITEMS = [
  item(1, 'book.ed-studies', 0, { qty: 50 }), // "Education Skill Book ×50"
  item(2, 'book.cse', 1, { qty: 6 }),
  item(3, 'chest.book', 2, { bound: true }),
  item(4, 'wear.top.tahoe-ember', 3),
  item(5, 'wear.bottom.truckee-joggers', 4), // "Truckee River Joggers"
  item(6, 'book.math', 5), // one book: fee 1 at 10
  item(7, 'book.nursing', null, { place: 'pending', slot: null }),
  item(8, 'wear.shoes.sagebrush', null, { place: 'worn', wearSlot: 'shoes' }),
  item(9, 'wear.bottom.truckee-joggers', null, { place: 'worn', wearSlot: 'bottom' }),
];
// course books: the six with the longest course codes, full stacks, and a department wildcard; the first one reads
// (its course takes books), the second cannot (passed)
const LONG_BOOKS = Object.values(COURSE_BOOK_ITEMS).sort((a, b) => b.name.length - a.name.length || (a.id < b.id ? -1 : 1)).slice(0, 6);
const COURSE_ITEMS = [...LONG_BOOKS.map((b, i) => item(20 + i, b.id, i, { qty: 50 })), item(30, 'book.ed-studies', 6, { qty: 50 })];
const COURSE_STATE = { books: true, booksPerCourse: 20, progress: {}, courses: [{ courseId: LONG_BOOKS[0].courseId, books: 19, target: true }, { courseId: LONG_BOOKS[1].courseId, books: 20, target: false }] };
const RACK = ['wear.bottom.truckee-joggers', 'wear.top.basin-fleece', 'wear.top.truckee-flannel'];
// the three longest study tasks the server can deal (shared/econ.js TASK_POOLS), as it sends them; the first one's place
// is where the player stands in the 'task' state
const POOL = Object.entries(TASK_POOLS).flatMap(([deptId, arr]) => arr.map((t) => ({ deptId, text: t.text, place: t.place })))
  .sort((a, b) => b.text.length - a.text.length || b.place.length - a.place.length);
const TASKS = POOL.slice(0, 3).map((t, i) => ({ taskId: i + 1, ...t }));
const PLACES = TASKS.map((t, i) => ({ name: t.place, x: i * 2000, z: 0 }));
// where the scene stands: the Market board (the shared place entry), the first task's place 20 m east of it ('task')
// or 420 m east ('away'), and the player at the board (atJoe: the Market prompt) or 40 m east of it (no prompt)
function placeScene(place, atJoe) {
  const x0 = MARKET_PLACE.x + (place === 'task' ? 20 : 420);
  PLACES.forEach((p, i) => { p.x = x0 + i * 2000; p.z = MARKET_PLACE.z; });
  return atJoe ? { x: MARKET_PLACE.x, z: MARKET_PLACE.z } : { x: MARKET_PLACE.x + 40, z: MARKET_PLACE.z };
}
const ENROL = [{ courseId: 'ed-studies-1', sessionsLeft: 4 }, { courseId: 'ed-studies-2', sessionsLeft: 2 }];

let current = null;

/**
 * A fresh shell as the game builds it: .unr-ui (#ui) > .ui-hud, the calm corner (clock, round map, place name, Menu),
 * the chat box at rest (VITE_CHAT_BOX=1: always on screen), the NPC Talk prompt (src/ui/dialogue.js, in the DOM and
 * [hidden] until a person is near), on a phone the real touch controls (src/ui/touch.js: joystick and buttons), and with
 * the MMO shell (mmo: true, the public build) its layer with the Level/XP strip. mmo: false is a build without it.
 */
const CHAT_LINES = [['Alexandria', 'anyone at the Joe? selling two CSE books'], ['Bo', 'omw, by the Knowledge Center'], ['Sam', 'see you at office hours']];
const chatLine = ([who, text]) => { const d = el('div', 'chat-line'); d.append(el('span', 'chat-name', who), el('span', 'chat-colon', ': '), el('span', 'chat-text', text)); return d; };
/**
 * Each neighbour at the most the product lets it hold (a slot is sized for its regime's worst case,
 * and the strict room rule is read against that): the chat's passive feed at its line count (src/ui/social/chat-box.js
 * PASSIVE_MAX_DESKTOP / _MOBILE) with a 20-character name (shared/names.js NAME_MAX) and a 200-character line
 * (src/ui/chat.js MAX_LEN) each; the Talk prompt for the longest role (src/engine/engine.js: "to talk to the <role>");
 * calm's place line with the longest place name; YEAR's building bar with the longest department, building, college
 * and a course line with every clause (declare-ui.js). The key list is hud.js's own markup, the always-on panel opens at its fixed height, the Help pill,
 * the gift prompt and the trackers are as mounted. Returns the undo.
 */
const WORST_NAME = 'Maximiliana Wolfgang'; // 20
const WORST_TEXT = ('anyone heading to the Mathewson-IGT Knowledge Center after the Wednesday chemistry midterm? selling two '
  + 'barely used CSE textbooks, a graphing calculator and my winter parking pass for the West Stadium garage, DM me').slice(0, 200);
const WORST_ROLE = 'First-year orientation';
// calm's place line under the map (src/ui/calm/hud.js: the nearest place's name, no clamp): the longest name in
// public/data/world.json (calibration.test.mjs checks it stays the longest)
const WORST_PLACE = 'Silver Legacy Reno Hotel & Casino - A Caesars Rewards Destination';
function worstContent({ hud, root, isMobile }) {
  const undo = [];
  const swap = (n, fill) => { if (!n) return; const kids = [...n.childNodes]; fill(n); undo.push(() => n.replaceChildren(...kids)); };
  for (const feed of hud.querySelectorAll('.chat.is-moba .chat-feed')) {
    swap(feed, (f) => f.replaceChildren(...Array.from({ length: isMobile ? PASSIVE_MAX_MOBILE : PASSIVE_MAX_DESKTOP }, () => chatLine([WORST_NAME, WORST_TEXT]))));
  }
  swap(hud.querySelector('.calm-place'), (n) => { n.textContent = WORST_PLACE; });
  const talk = hud.querySelector('.talk-hint-text');
  if (talk) swap(talk, (t) => { t.textContent = `${isMobile ? 'Tap Talk' : 'Press E'} to talk to the ${WORST_ROLE}`; });
  for (const b of root.querySelectorAll('.yr-bldg-bar')) {
    swap(b.querySelector('.yr-bldg-title strong'), (t) => { t.textContent = 'Agriculture, Veterinary and Rangeland Sciences'; });
    swap(b.querySelector('.yr-bldg-sub'), (t) => { t.textContent = 'William N. Pennington Health Sciences Building · College of Agriculture, Biotechnology and Natural Resources'; });
    swap(b.querySelector('.yr-bldg-course'), (t) => { t.textContent = 'Principles of Rangeland and Natural Resource Management · 1/4 sessions · done today (return tomorrow) · Quest: Nadia needs three paper cranes (+3 cr)'; });
  }
  return () => { for (const u of undo.reverse()) u(); };
}
/**
 * The chat at rest. 'moba' (VITE_CHAT_BOX=1, the public build): its passive feed of the last lines and its corner
 * button. 'always' (VITE_CHAT_BOX unset): src/ui/chat.js's always-on chat, its markup as createChat builds it: the
 * panel open on a desktop (a desktop chat has no fold), folded to the strip of the last lines on a phone.
 */
function chatBox(kind, isMobile) {
  if (kind === 'moba') {
    const chat = el('div', 'chat is-moba is-collapsed');
    const feed = el('div', 'chat-feed');
    for (const l of CHAT_LINES) feed.append(chatLine(l));
    const cbtn = el('button', 'chat-moba-btn'); cbtn.append(el('span', 'chat-moba-ic'), el('span', 'chat-moba-lbl', isMobile ? 'Chat' : 'Enter'));
    chat.append(feed, cbtn, el('button', 'chat-bar'), el('div', 'chat-panel'));
    return chat;
  }
  const chat = el('div', 'chat is-always' + (isMobile ? ' is-collapsed' : ''));
  const feed = el('div', 'chat-feed'); feed.hidden = true;
  const mb = el('button', 'chat-moba-btn'); mb.hidden = true;
  const bar = el('button', 'chat-bar'); bar.type = 'button';
  const strip = el('span', 'chat-strip'); strip.hidden = !isMobile;
  for (const l of CHAT_LINES) strip.append(chatLine(l));
  bar.append(el('span', 'chat-bar-ic'), el('span', 'chat-bar-t', 'Chat'), strip, el('span', 'chat-bar-prev'), el('span', 'chat-bar-chev'));
  const panel = el('div', 'chat-panel');
  const head = el('div', 'chat-head'); const tabs = el('div', 'chat-tabs');
  for (const k of ['Campus', 'Nearby', 'Messages']) { const b = el('button', 'chat-tab' + (k === 'Campus' ? ' is-active' : '')); b.append(el('span', '', k)); tabs.append(b); }
  const ico = () => { const b = el('button', 'icon-btn chat-ico'); b.type = 'button'; return b; };
  head.append(el('span', 'chat-ch', 'CH1'), tabs, ico(), ico());
  const notice = el('div', 'chat-notice'); notice.append(el('span', 'chat-notice-ic'), el('span', '', 'Chat is logged. Abuse gets you banned. Be kind.'));
  const body = el('div', 'chat-body'); const log = el('div', 'chat-log allow-scroll');
  for (const l of CHAT_LINES) log.append(chatLine(l));
  body.append(log);
  const foot = el('div', 'chat-foot'); const form = el('form', 'chat-form'); const input = el('input', 'chat-input'); input.type = 'text';
  const send = el('button', 'icon-btn chat-send'); send.type = 'submit';
  form.append(input, send); foot.append(form);
  panel.append(head, notice, body, foot);
  chat.append(feed, mb, bar, panel);
  return chat;
}

/**
 * The HUD without calm (VITE_UI_CALM unset, ?ui=off, or no WebGL2): src/ui/hud.js as built: the top-left status chips
 * (mode, time, weather, people, Level), the top-centre search (desktop), the top-right round map over the tool
 * buttons, and the key list (desktop).
 */
function coreHud(hud, { isMobile }) {
  const chip = (cls, text) => { const c = el(cls.includes('chip-btn') ? 'button' : 'div', 'chip ' + cls); c.append(el('span', '', text)); return c; };
  const tl = el('div', 'hud-tl');
  const people = el('div', 'chip chip-people'); people.append(el('span', 'chip-people-icon'), el('i', 'presence-dot'), el('span', 'chip-people-text', '14 on campus'));
  const lv = el('button', 'chip chip-btn chip-level'); lv.append(el('span', 'chip-level-t', 'Lv 12'), el('span', 'chip-level-bar'));
  const loading = el('small', 'real-loading-status', 'Loading campus details…'); loading.hidden = true;
  tl.append(chip('chip-btn chip-mode', 'On foot'), chip('chip-btn chip-time', '11:58 PM'), chip('chip-wx', 'Light snow 28°F'), people, lv, loading);
  const tc = el('div', 'hud-tc'); const search = el('div', 'search search-hud'); const field = el('div', 'search-field');
  const si = el('input', 'search-input'); si.placeholder = 'Search places';
  field.append(el('span', 'search-icon'), si, el('kbd', 'search-key', '/')); search.append(field); tc.append(search);
  const tr = el('div', 'hud-tr'); const tools = el('div', 'hud-tools');
  for (const c of ['tool-search', 'tool-emote', 'tool-sheet', 'tool-bag', 'tool-map', 'tool-settings', 'tool-help', 'tool-about']) {
    const b = el('button', 'icon-btn ' + c); b.type = 'button'; b.innerHTML = '<svg viewBox="0 0 24 24" width="1em" height="1em"><circle cx="12" cy="12" r="9"/></svg>';
    // the Bag button: src/ui/hud.js refreshBag shows it while a hunt is on or ECON is (ECON is on in every state here)
    tools.append(b);
  }
  const map = el('div', 'minimap'); map.append(el('canvas', 'minimap-canvas'));
  tr.append(map, tools);
  hud.append(tl, tc, tr);
}
/**
 * The key list (src/ui/hud.js .hud-hint, desktop only): shown for 16 s of a first visit and on H (calm: its first
 * minute, and H). Its markup is hud.js's own (tools/econ-fit.mjs reads it from the source into __HUD_HINT_HTML__: the
 * <kbd> keys, the <b> words) with the broom's key after Space jump, as src/fly/ui.js inserts it (__BROOM_HINT_HTML__);
 * the snowball cluster (src/snow/ui.js, where it is mounted) appends its two keys, as in the public build.
 */
function keyList(hud) {
  const hint = el('div', 'hud-hint');
  hint.innerHTML = __HUD_HINT_HTML__; // eslint-disable-line no-undef
  const broom = el('span'); broom.innerHTML = __BROOM_HINT_HTML__; // eslint-disable-line no-undef
  const jump = [...hint.querySelectorAll('span')].find((n) => n.textContent.includes('jump'));
  hint.insertBefore(broom, jump ? jump.nextSibling : null);
  hud.append(hint);
  return hint;
}

/**
 * The shell's switches (each a real build or device switch):
 *   calm: VITE_UI_CALM (and WebGL2, and no ?ui=off); mmo: VITE_MMO with the MMO shell; chat: 'moba' (VITE_CHAT_BOX=1) or
 *   'always'; isMobile: a touch device (src/ui/index.js .is-mobile, the touch controls, the Help chip); compact: what
 *   src/ui/index.js sets: (max-width: 700px), (max-height: 520px) or isMobile; sat/sab/sal/sar: the safe-area insets.
 */
function shell({ compact, isMobile = compact, calm = true, chat = 'moba', theme, sal = 0, sar = 0, sat = 0, sab = 0, mmo = true, bar = true }) {
  try { current?.econ?.dispose(); } catch {}
  document.body.replaceChildren();
  // the HUD root's classes as src/ui/hud.js toggles them: .has-bar while the Adventurer quick bar shows (refreshAdv),
  // .has-chat while the chat is visible (update: chat.isVisible; the chat shows in every state here)
  const root = el('div', 'unr-ui' + (calm ? ' calm' : '') + (mmo ? ' mmo-root mmo-esc-root' : '') + (compact ? ' compact' : '') + (isMobile ? ' is-mobile' : ''));
  root.id = 'ui';
  for (const [k, v] of [['--sal', sal], ['--sar', sar], ['--sat', sat], ['--sab', sab]]) root.style.setProperty(k, v + 'px');
  const hud = el('div', `ui-hud${calm ? ' calm-hud' : ''}${bar ? ' has-bar' : ''} has-chat${mmo ? ` mmo-on mmo-esc-on mmo-guide-v3 ${theme === 'wood' ? 'mmo-theme-a' : 'mmo-theme-b'}` : ''}`);
  if (calm) {
    // the calm corner (src/ui/calm/hud.js attach): the clock on the HUD root; the Menu button, the place name and the
    // round map in .hud-tr
    const clock = el('div', 'calm-clock'); clock.append(el('span', '', '11:58 PM'), el('span', 'calm-clock-w', 'Light snow'), el('span', 'calm-clock-deg', '28°F'));
    const tr = el('div', 'hud-tr'); const menu = el('button', 'calm-menu-btn', '≡'); menu.type = 'button';
    tr.append(menu, el('div', 'minimap'), el('div', 'calm-place', 'Mathewson-IGT Knowledge Center'));
    hud.append(tr, clock);
  } else coreHud(hud, { isMobile });
  if (!isMobile) keyList(hud);
  // the NPC Talk prompt (src/ui/dialogue.js markup: words over a Talk button on a phone), hidden until shown
  const talk = el('div', 'talk-hint'); talk.hidden = true;
  const talkBtn = el('button', 'talk-btn'); talkBtn.type = 'button'; talkBtn.append(el('span', 'talk-btn-label', 'Talk'));
  talk.append(el('span', 'talk-hint-text', `${isMobile ? 'Tap Talk' : 'Press E'} to talk to the academic advisor`), talkBtn);
  hud.append(talk);
  // the touch controls on a touch device (src/ui/hud.js appends them to the HUD when api.isMobile)
  if (isMobile) hud.append(createTouch({ input: {} }).el);
  // the Adventurer quick bar (src/ui/quickbar.js, appended to the HUD root by hud.js), shown with .has-bar (the MMO
  // shell's own bar replaces it: src/mmo/mmo.css hides .qbar under .mmo-esc-on)
  if (bar) { const q = createQuickBar({ emoteLabels: {} }, { openPhrases() {} }); q.setShown(true); hud.append(q.el); }
  hud.append(chatBox(chat, isMobile));
  let layer = null;
  if (mmo) {
    layer = el('div', 'mmo-layer');
    // the Level/XP strip (#341), as src/mmo/index.js mounts it with VITE_MENU_ESC=1: in the MMO layer, always on screen
    const strip = createActionBar({ progress: { level: 12, xp: 2380, xpToNext: 2400 } });
    layer.append(strip.el);
    hud.append(layer);
  }
  root.append(hud); document.body.append(root);
  const s = { root, hud, layer, mmo, compact, isMobile, calm };
  layoutCalm(s);
  return s;
}

/** What is always on screen beside the ECON HUD: measured against it in every state. */
function statics({ hud }) {
  const q = (sel) => [...hud.querySelectorAll(sel)];
  return [
    ...q('.calm-clock, .hud-tr .minimap, .calm-place, .calm-menu-btn'),
    ...q('.hud-tl > .chip, .hud-tc .search-field, .hud-tools > .icon-btn, .hud-hint'),
    ...q('.mmo-bottom, .qbar'),
    ...q('.joy-zone, .joy-base, .touch-btn'),
    ...q('.chat.is-moba, .chat-line, .chat-moba-btn, .chat.is-always .chat-bar, .chat.is-always .chat-panel'),
  ];
}

// src/ui/calm/hud.js layoutCorner on a phone, with its own planCorner: the boxes as drawn now (the clock, the strip,
// the Help chip measured in full, the round map and place name, the tracker, the controls)
const FLOORS = '.touch-btn, .joy-base, .snow-carry-row, .snow-throw-btn, .snow-scoop-btn, .snow-tally-pill, .snow-tally-card, .qbar, .chat, .talk-hint, .tgt';
function layoutCalm({ root, hud }) {
  for (const n of ['--calm-tl-top', '--calm-help-top', '--calm-help-left', '--calm-col-bottom', '--calm-load-top']) hud.style.removeProperty(n);
  if (!root.classList.contains('calm')) return;
  const drawn = (n) => n && !n.hidden && n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden' && Number(getComputedStyle(n).opacity) !== 0;
  const rect = (n) => { if (!n || n.hidden || !n.getClientRects().length) return null; const r = n.getBoundingClientRect(); return r.height > 0 ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom, h: n.offsetHeight, w: n.offsetWidth } : null; };
  // the loading chip while the campus streams (src/real/skin.js .is-streaming-campus): measured in full (its is-noroom
  // lifted for the read), placed as hud.js layoutCorner does, on a phone by planCorner, on a desktop by planDesktopLoad
  const ld = hud.querySelector('.real-loading-status');
  const full = (n) => { const had = n.classList.contains('is-noroom'); n.classList.remove('is-noroom'); const r = rect(n); if (had) n.classList.add('is-noroom'); return r; };
  const lb = ld && !ld.hidden && root.classList.contains('is-streaming-campus') ? full(ld) : null;
  const placeLoad = (top, hidden) => {
    if (top != null) hud.style.setProperty('--calm-load-top', Math.round(top) + 'px');
    ld?.classList.toggle('is-noroom', !!hidden);
    hud.classList.toggle('calm-load-placed', top != null);
  };
  if (!root.classList.contains('compact')) {
    let right = null;
    for (const n of [hud.querySelector('.hud-tr .minimap'), hud.querySelector('.calm-place')]) { const r = rect(n); if (r) right = Math.max(right ?? -Infinity, r.bottom); }
    if (lb && right != null) {
      const obstacles = [...hud.querySelectorAll(FLOORS + ', .hud-hint, .help-hint')].filter(drawn).map(rect).filter(Boolean);
      const p = planDesktopLoad({ gap: 8, top: right, load: lb, obstacles });
      placeLoad(p.loadTop, p.loadHidden);
    } else placeLoad(null, false);
    return;
  }
  const help = hud.querySelector('.help-hint.is-chip');
  let hb = null;
  if (help && !help.hidden) { help.classList.remove('is-noroom', 'is-icon'); const m = rect(help); if (m) hb = { h: m.h, w: m.w, iconW: m.h }; }
  let right = null;
  for (const n of [hud.querySelector('.hud-tr .minimap'), hud.querySelector('.calm-place')]) {
    const r = rect(n);
    if (r) right = { top: Math.max(right?.top ?? -Infinity, r.bottom), edge: Math.max(right?.edge ?? -Infinity, r.right) };
  }
  const t = hud.querySelector('.mmo-tracker');
  const tracker = drawn(t) ? rect(t) : null;
  const floors = [...hud.querySelectorAll(FLOORS)].filter(drawn).map(rect).filter(Boolean);
  const menu = rect(hud.querySelector('.calm-menu-btn'));
  const bar = hud.querySelector('.mmo-bottom');
  // the Visitor chip in .hud-tl (#358, main f5f7d558: calm stacks it under the clock and the MMO bar, --calm-tl-top, and
  // its column bottom passes it; a planCorner without the visitor box leaves it at the ui.css place)
  const vis = hud.querySelector('.hud-tl .chip-visitor');
  const p = planCorner({ gap: 8, clock: rect(hud.querySelector('.calm-clock')), bar: drawn(bar) ? rect(bar) : null, visitor: drawn(vis) ? rect(vis) : null, load: lb, help: hb,
    need: Infinity, menuLeft: menu ? menu.left : Infinity, right, tracker, floors });
  placeLoad(p.loadTop, p.loadHidden);
  if (p.visitorTop != null) hud.style.setProperty('--calm-tl-top', Math.round(p.visitorTop) + 'px');
  if (p.helpTop != null) hud.style.setProperty('--calm-help-top', Math.round(p.helpTop) + 'px');
  if (p.helpLeft != null) hud.style.setProperty('--calm-help-left', Math.round(p.helpLeft) + 'px');
  hud.style.setProperty('--calm-col-bottom', Math.round(p.colBottom) + 'px');
  help?.classList.toggle('is-icon', !!p.helpIcon);
  help?.classList.toggle('is-noroom', !!p.helpHidden);
}

// the study-task states (v3): the 20 s between claims counting down on Next, and the list empty for a moment after a claim
const COUNTDOWN = { caps: { bonusLeft: 0, counterLeft: 6, listingsLeft: 7, taskReadyAt: 2_000_020_000 }, now: 2_000_000_000 };
const EMPTY = { tasks: [] };

/**
 * The ECON HUD in one state of the game. place: 'task' (standing at the first task's place: its Next dialogue) or 'away';
 * dock: 'open', 'folded' (its header line only), 'undeclared' (Level 9, no major: no dock, YEAR asks for a declaration)
 * or 'visitor' (not a UNR student: no dock); atJoe: at the Market board (the Market prompt).
 */
async function boot(opts, { silver = MAX_SILVER, atJoe = true, market = 'on', pages = 1, items = ITEMS, mkt = { canList: true },
  tasks = TASKS, caps = { bonusLeft: 3, counterLeft: 6, listingsLeft: 7, taskReadyAt: 0 }, now = 0, place = 'task', dock = 'open', state = {}, completed = [] } = {}) {
  // the last state's ECON goes first (its window listeners, its timers): the grid boots thousands of states per page
  try { current?.econ?.dispose?.(); } catch {}
  const s = shell(opts);
  const net = fakeNet();
  const declared = dock === 'open' || dock === 'folded';
  const year = fakeYear({ level: 9, department: declared ? 'ed-studies' : null, needsDeclaration: dock === 'undeclared', coursesCompleted: completed });
  const toasts = [];
  const ui = { showToast: (t) => toasts.push(t), update() {}, closeMap() {} };
  const at = placeScene(place, atJoe);
  const api = {
    academics: year, isMobile: opts.isMobile ?? opts.compact,
    places: PLACES, getPlayer: () => ({ ...at }), guide: { setPin() {} },
  };
  const econ = installEcon({ net, world: { places: [], buildings: [] } }, api, ui, { doc: document, win: window, loadMarket: () => import('../../src/econ/market-install.js') });
  net.recv({ t: 'econ_cfg', on: true, book: false, market, ...ext.cfg }); // WARDROBE: ext.cfg, see the end of this file
  net.recv(econState({ silver, atJoe, pages, items, rack: RACK, enrol: declared ? ENROL : [], tasks: declared ? tasks : [], caps, now, mkt, student: dock !== 'visitor', ...state }));
  if (market !== false) await econ.marketReady;
  current = { ...s, net, year, econ, ui, toasts, api };
  if (dock === 'visitor') { visitorChip(s); layoutCalm(s); }
  if (dock === 'folded') { await tick(2); econ._.dock.el.querySelector('.econ-tasks-head')?.click(); }
  await ext.afterBoot?.(current); // WARDROBE: see the end of this file
  return current;
}

/**
 * A visitor's HUD chip (VITE_STUDENT_GATE=1, deploy/public-build.env): src/ui/social/student.js createVisitorChip, as
 * src/ui/hud.js mounts it in .hud-tl before the Level chip (calm moves only the people and Level chips into its menu, and
 * hides the mode, time and weather chips, so on calm it stands alone in .hud-tl), with sign-in on: the button with its
 * call to enrol, at the worst of the labels the source has (open sign-up off and on), measured here.
 */
function visitorChip({ hud }) {
  studentGate._setStudentGateForTests(true);
  const net = { student: { gate: true, student: false }, features: { auth: true }, auth: { account: null }, on: () => () => {} };
  const chip = studentGate.createVisitorChip({ net }, { openSignIn() {} });
  let tl = hud.querySelector('.hud-tl');
  if (!tl) { tl = el('div', 'hud-tl'); hud.prepend(tl); }
  tl.insertBefore(chip.el, tl.querySelector('.chip-level'));
  const cta = chip.el.querySelector('.chip-visitor-cta');
  let worst = null;
  for (const label of [studentGate.ENROLL_LABEL, studentGate.OPEN_ENROLL_LABEL].filter(Boolean)) {
    cta.textContent = label;
    const r = chip.el.getBoundingClientRect();
    if (!worst || r.height > worst.h + 0.01 || (Math.abs(r.height - worst.h) <= 0.01 && r.width > worst.w)) worst = { label, h: r.height, w: r.width };
  }
  cta.textContent = worst.label;
  return chip.el;
}

/** Wait until the client has really sent a read of this type (its pacer sends one per 500 ms), then answer it. */
async function answer(net, t, reply, from) {
  for (let i = 0; i < 80; i++) {
    const m = net.sent.slice(from).find((x) => x.t === t);
    if (m) { net.recv(typeof reply === 'function' ? reply(m) : reply); await sleep(30); return; }
    await sleep(25);
  }
  throw new Error('the client never sent ' + t);
}
const tick = async (n = 2) => { for (let i = 0; i < n; i++) { current.ui.update(0.3); await sleep(10); } };

const BROWSE = [
  { id: 41, kind: 'wear.top.tahoe-ember', qty: 1, unit: 20000, sellerName: 'Alexandria Montgomery-Whitfield', expires: Date.now() + 40 * HOUR, own: false },
  { id: 43, kind: 'book.ed-studies', qty: 50, unit: 400, sellerName: 'Bo', expires: Date.now() + 2 * HOUR, own: false },
  { id: 42, kind: 'book.ed-studies', qty: 50, unit: 400, sellerName: 'Me', expires: Date.now() + 2 * HOUR, own: true },
  { id: 44, kind: 'wear.bottom.truckee-joggers', qty: 1, unit: 1, sellerName: 'Cy', expires: Date.now() + HOUR, own: false },
];
const MINE = {
  open: [
    { id: 9, kind: 'wear.top.tahoe-ember', qtyLeft: 1, qty: 1, unit: 20000, created: 1, expires: Date.now() + 40 * HOUR },
    { id: 10, kind: 'book.ed-studies', qtyLeft: 50, qty: 50, unit: 400, created: 1, expires: Date.now() + 2 * HOUR },
  ],
  recent: [{ id: 8, kind: 'wear.bottom.truckee-joggers', qty: 1, qtyLeft: 0, unit: 1, state: 'sold', closedAt: Date.now() - 60_000 }],
};
const HIST = [
  { at: Date.now() - 1000, kind: 'wear.top.tahoe-ember', qty: 1, unit: 20000, side: 'buy', tax: 0 },
  { at: Date.now() - 2000, kind: 'book.ed-studies', qty: 50, unit: 400, side: 'sale', tax: 1600 },
  { at: Date.now() - 3000, kind: 'book.math', qty: 1, unit: 10, side: 'sale', tax: 1 },
];

async function openMarket(tab) {
  const { econ, net } = current;
  const from = net.sent.length;
  econ.openMarket('buy');
  await answer(net, 'econ_mkt_query', { t: 'econ_mkt_page', page: 0, total: BROWSE.length, median: { 'book.ed-studies': 380 }, rows: BROWSE }, from);
  const m = econ._.market.market;
  if (tab === 'mine') { const f = net.sent.length; m.setTab('mine'); await answer(net, 'econ_mkt_mine', { t: 'econ_mkt_mine', ...MINE }, f); }
  if (tab === 'hist') { const f = net.sent.length; m.setTab('hist'); await answer(net, 'econ_mkt_history', { t: 'econ_mkt_hist', page: 0, total: HIST.length, rows: HIST }, f); }
  if (tab === 'sell') m.setTab('sell');
  return m;
}
async function sellForm(itemId, unit) {
  const m = await openMarket('sell');
  m.el.querySelector(`[data-item="${itemId}"]`).click();
  await sleep(20);
  const input = m.el.querySelector('.econ-mkt-unit');
  input.value = String(unit);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await sleep(20);
  return m;
}
const confirm = () => [...document.querySelectorAll('.econ-confirm')].filter((n) => !n.hidden);

// ---- the panels: each returns the ECON roots to check
const PANELS = {
  async inventory(o) { await boot(o); current.econ.toggleInventory(); return [current.econ._.inv.el]; },
  async 'inventory-no-market'(o) { await boot(o, { market: false, atJoe: false }); current.econ.toggleInventory(); return [current.econ._.inv.el]; },
  // a visitor's Bag (sign-in on, open sign-up as in the public build): the line on keeping it by signing up
  async 'inventory-visitor'(o) {
    await boot(o);
    studentGate._setOpenSignupForTests(true);
    current.net.features = { ...(current.net.features || {}), auth: true, openSignup: true };
    current.net.auth.account = null;
    // (the test YEAR's holder is a guest from the start: a holder change here would drop the shown state until the
    // next one, as src/econ/client.js does)
    if (current.year.getState().holderKind !== 'guest') throw new Error('inventory-visitor: the holder is not a guest');
    current.econ.toggleInventory();
    const line = current.econ._.inv.el.querySelector('.econ-visitor-note');
    if (!line || line.hidden || !line.textContent) throw new Error('inventory-visitor: the visitor line is not shown');
    return [current.econ._.inv.el];
  },
  async 'inventory-one'(o) { await boot(o, { silver: 1 }); current.econ.toggleInventory(); return [current.econ._.inv.el]; },
  async 'inventory-page2'(o) {
    await boot(o, { pages: 2 }); current.econ.toggleInventory();
    current.econ._.inv.el.querySelectorAll('.econ-page')[1]?.click();
    return [current.econ._.inv.el];
  },
  async 'page-buy'(o) { await boot(o, { silver: 1240 }); current.econ.toggleInventory(); current.econ._.inv.buyPageDialog(); return confirm(); },
  async 'page-buy-max'(o) { await boot(o); current.econ.toggleInventory(); current.econ._.inv.buyPageDialog(); return confirm(); },
  async 'market-browse'(o) { await boot(o); return [(await openMarket('buy')).el]; },
  // course books: the Bag with their course codes on the slots, the Read dialog for one that reads and one that
  // cannot, and a Market search by a long course name
  async 'inventory-course-books'(o) { await boot(o, { items: COURSE_ITEMS, state: COURSE_STATE }); current.econ.toggleInventory(); return [current.econ._.inv.el]; },
  async 'read-course'(o) {
    await boot(o, { items: COURSE_ITEMS, state: COURSE_STATE });
    const it = current.econ._.client.state.items.find((i) => i.kind === LONG_BOOKS[0].id);
    return [current.econ._.reader.open(it, () => it)];
  },
  async 'read-course-refused'(o) {
    await boot(o, { items: COURSE_ITEMS, state: COURSE_STATE, completed: [LONG_BOOKS[1].courseId] });
    const it = current.econ._.client.state.items.find((i) => i.kind === LONG_BOOKS[1].id);
    return [current.econ._.reader.open(it, () => it)];
  },
  async 'market-search'(o) {
    await boot(o, { items: COURSE_ITEMS, state: COURSE_STATE });
    const m = await openMarket('buy');
    const from = current.net.sent.length;
    const rows = LONG_BOOKS.map((b, i) => ({ id: 60 + i, kind: b.id, qty: 50, unit: 400, sellerName: 'Bo', expires: Date.now() + 2 * HOUR, own: false }));
    m._.searchIn.value = LONG_BOOKS[0].name.replace(/ Skill Book$/, '');
    m._.setSearch(m._.searchIn.value, { now: true });
    await answer(current.net, 'econ_mkt_query', (q) => ({ ...q, t: 'econ_mkt_page', page: 0, total: rows.length, median: {}, rows }), from);
    return [m.el];
  },
  async 'market-buy-dialog'(o) {
    await boot(o); const m = await openMarket('buy');
    m.el.querySelector('[data-listing="43"] .econ-mkt-buybtn, .econ-mkt-row:nth-child(2) .econ-mkt-buybtn')?.click();
    await sleep(20);
    const plus = confirm()[0]?.querySelector('.econ-step-plus');
    for (let i = 0; i < 49 && plus && !plus.disabled; i++) plus.click();
    return confirm();
  },
  async 'market-sell-picker'(o) { await boot(o); return [(await openMarket('sell')).el]; },
  async 'market-sell-form-50x400'(o) { await boot(o); return [(await sellForm(1, 400)).el]; },
  async 'market-sell-form-1x20000'(o) { await boot(o); return [(await sellForm(4, 20000)).el]; },
  async 'market-sell-form-fee1'(o) { await boot(o, { silver: 0 }); return [(await sellForm(6, 10)).el]; },
  async 'market-mine'(o) { await boot(o); return [(await openMarket('mine')).el]; },
  async 'market-cancel-dialog'(o) {
    await boot(o); const m = await openMarket('mine');
    const c = m.el.querySelector('.econ-mkt-cancel');
    if (!c) throw new Error('no Cancel button on My listings');
    c.click(); await sleep(20);
    return confirm();
  },
  async 'market-history'(o) { await boot(o); return [(await openMarket('hist')).el]; },
  async character(o) {
    await boot(o, { atJoe: false });
    const win = el('section', 'mmo-win econ-char-probe'); win.setAttribute('data-win', 'character');
    const head = el('div', 'mmo-win-head'); head.append(el('strong', '', 'Character'));
    win.append(head, el('div', 'mmo-win-body'));
    current.layer.append(win);
    current.econ._.sections.refresh();
    await sleep(20);
    return [win];
  },
  async hud(o) {
    await boot(o);
    await tick(3);
    const { dock, market } = current.econ._;
    return [dock.el, dock.dlg, market.prompt];
  },
  // the Next dialogue counting down ("Next in 20 s") and the bonus line at 0 of 3, away from the Joe
  async 'hud-countdown'(o) {
    await boot(o, { atJoe: false, ...COUNTDOWN });
    await tick(3);
    const { dock } = current.econ._;
    if (!/^Next in \d+ s$/.test(dock.dlg.querySelector('.econ-next')?.textContent || '')) return [{ kind: 'not-shown', sel: 'Next in N s', px: 0 }];
    return [dock.el, dock.dlg];
  },
  // enrolled, the list empty for a moment: "New study tasks are on their way." and the bonus line
  async 'hud-empty'(o) {
    await boot(o, { atJoe: false, ...EMPTY });
    await tick(3);
    const { dock } = current.econ._;
    if (!/on their way/.test(dock.el.textContent)) return [{ kind: 'not-shown', sel: 'the empty task list', px: 0 }];
    return [dock.el];
  },
};

// ---- the overlap pass: the ECON HUD (the study-tasks dock, its Next dialogue, the Joe's Market prompt) in every state
// (econFit.overlap: at a task place or away, the dock open, folded, absent for an undeclared player or a visitor, at the
// Joe or not; the node side runs it with and without the MMO shell) beside what is always on screen (statics: the calm
// corner, the Level/XP strip, the touch controls, the chat) and one more neighbour at a time. Each neighbour: mount
// returns the elements to keep clear of; mmo: only with the MMO shell; dock: only in those dock states (the Advisor's
// tracker shows only to an undeclared student); busy: it owns the moment, and the ECON HUD may step aside (the order:
// a modal or a busy card, then the task dialogue, then the dock and the prompt); above: it must paint over the ECON HUD
// where they meet (a toast, a modal), never under it.
const NEIGHBOURS = {
  none: { mount: () => [] },
  // the chat box once its passive lines have faded (src/ui/chat.js hides .chat-feed when no line is left): only its
  // Chat button stays (every other neighbour runs with three passive lines showing)
  'chat-quiet': { mount({ hud }) { for (const f of hud.querySelectorAll('.chat-feed')) f.hidden = true; return []; } },
  // YEAR's building bar (a DOM stub with its real classes and CSS; mounted on #ui as declare-ui.js does)
  'yr-bldg-bar': {
    bldg: true,
    mount({ root }) {
      const b = el('div', 'yr-bldg-bar'); b.setAttribute('role', 'region');
      const top = el('div', 'yr-bldg-top'); const info = el('div', 'yr-bldg-info'); const t = el('div', 'yr-bldg-title');
      t.append(el('span', 'yr-bldg-dot'), el('strong', '', 'English'));
      info.append(t, el('div', 'yr-bldg-sub', 'Frandsen Humanities · College of Liberal Arts')); top.append(info); b.append(top);
      b.append(el('div', 'yr-bldg-course', 'ENG 101 · Composition I · lesson 1/4'));
      const acts = el('div', 'yr-bldg-acts');
      // main #349 (VITE_NO_DAILY_CAP=1): between two sessions the button counts down, its longest label
      acts.append(el('button', 'yr-btn yr-btn-primary', 'Next session in 45s'), el('button', 'yr-btn', 'Courses'));
      b.append(acts);
      root.append(b);
      return [b];
    },
  },
  // the quest tracker (a stub with its real class and CSS) and the guide's map-pin card (real, src/mmo/guide/pin.js)
  'mmo-tracker': {
    mmo: true,
    mount({ layer }) {
      const tr = el('div', 'mmo-tracker'); const q = el('div', 'mmo-tq');
      q.append(el('strong', '', 'NevadaFIT'), el('span', '', 'Walk to the Knowledge Center'));
      tr.append(q); layer.append(tr); return [tr];
    },
  },
  // the building bar with the quest tracker over the ECON slot (portrait: the slot's top goes under the tracker, the
  // one-line dialogue must still end above the bar)
  'yr-bldg-bar+mmo-tracker': { mmo: true, bldg: true, mount: (o) => [...NEIGHBOURS['yr-bldg-bar'].mount(o), ...NEIGHBOURS['mmo-tracker'].mount(o)] },
  'mmo-pin-card': {
    mmo: true,
    mount({ layer }) {
      const card = createPinHudCard(layer, { onOpenMap() {}, onClear() {} });
      card.update({ id: 'pin:kc', isPin: true, title: 'Knowledge Center', label: 'Knowledge Center', action: 'Walk there', x: 40, z: 30 }, { x: 0, z: 0 });
      return [layer.querySelector('.mmo-pin-card')];
    },
  },
  // main's Academic Advisor (#347, VITE_ADVISOR=1 in the public build): its Level-5 tracker line (real, tracker.js, on
  // #ui) shows only while YEAR asks for a declaration, so only beside an undeclared student (no dock)
  'adv-tracker': { dock: ['undeclared'], mount: advTracker },
  'adv-tracker+mmo-tracker': { mmo: true, dock: ['undeclared'], mount: (o) => [...advTracker(o), ...NEIGHBOURS['mmo-tracker'].mount(o)] },
  // the advising dialogue (real, dialogue.js: full screen, marks the HUD .yr-has-modal)
  'adv-dialogue': {
    busy: true,
    mount({ root }) {
      const client = { getState: () => ({ serverAuthoritative: true, needsDeclaration: true, level: 5, department: null, online: true }), on: () => () => {} };
      const d = mountAdvisorDialogue({ engine: {}, api: { getPlayer: () => ({ x: 0, z: 0 }) }, ui: {}, client, deptUI: {}, uiRoot: root, toast() {} });
      if (!d.open()) throw new Error('the Advisor dialogue did not open');
      return [d._.backdrop];
    },
  },
  // the NPC Talk prompt beside a person (the Advisor among them): its words and, on a phone, its Talk button
  'talk-hint': {
    mount({ hud }) { const t = hud.querySelector('.talk-hint'); t.hidden = false; return [t.querySelector('.talk-hint-text'), t.querySelector('.talk-btn')]; },
  },
  // "Loading campus details…" while the campus streams (src/ui/hud.js .real-loading-status in .hud-tl, drawn while
  // src/real/skin.js sets .is-streaming-campus on the root; calm places it, layoutCalm here as hud.js does)
  // On every shell it is busy (src/econ/layers.js loadingShowing): the study tasks, their dialogue and the Joe prompt
  // wait while it is drawn (not while calm keeps it out, is-noroom); without calm a desktop has it at the bottom-right
  // corner, where a short window's column ends. It has no rows in the calibration table (noTable), so the strict room
  // rule does not count it.
  loading: {
    busy: (ctx, [chip]) => visible(chip),
    noTable: true,
    mount({ root, hud }) {
      let tl = hud.querySelector('.hud-tl');
      if (!tl) { tl = el('div', 'hud-tl'); hud.prepend(tl); }
      let chip = tl.querySelector('.real-loading-status');
      if (!chip) { chip = el('small', 'real-loading-status', 'Loading campus details…'); tl.append(chip); }
      chip.hidden = false;
      root.classList.add('is-streaming-campus');
      return [chip];
    },
  },
  // the first-visit "Press H for help" pill / Help chip (#346: src/ui/help.js createHelpHint markup; on a phone calm's
  // planCorner places it, as an icon or not at all where there is no room)
  'help-hint': {
    mount({ hud, isMobile }) {
      const b = el('button', 'help-hint show' + (isMobile ? ' is-chip' : '')); b.type = 'button';
      if (isMobile) { const i = el('span', 'help-ic'); i.innerHTML = '<svg viewBox="0 0 24 24" width="1em" height="1em"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2"/></svg>'; b.append(i, el('span', '', 'Help')); }
      else b.append(el('span', '', 'Press '), el('kbd', '', 'H'), el('span', '', ' for help'));
      hud.append(b);
      return [b];
    },
  },
  // the Christmas gift prompt (#343/#345, src/xmas/index.js markup; VITE_XMAS=1 in the public build)
  'xmas-prompt': {
    gift: true,
    mount({ root }) {
      const b = el('button', 'xmas-prompt'); b.type = 'button';
      b.append(el('kbd', 'xmas-prompt-kbd', 'E'), el('span', '', 'Open Holiday Gift'));
      root.append(b);
      return [b];
    },
  },
  // the HUD toast and a hunt pickup toast (stubs with their real classes and CSS): they paint over the ECON HUD
  toast: { above: true, mount({ hud }) { const t = el('div', 'toast show', 'Study task done: +1 Book Chest, +25 Wolf Bucks, +20 XP.'); hud.append(t); return [t]; } },
  'hunt-toasts': {
    above: true,
    mount({ hud }) {
      const w = el('div', 'hunt-toasts'); const c = el('div', 'hunt-toast'); c.append(el('strong', '', 'Silver Feather found'), el('span', '', '+10 XP'));
      w.append(c); hud.append(w); return [w];
    },
  },
  // a HUD modal (Settings, the full map, Help: src/ui .modal, z 8, the HUD marked .has-modal while one is open)
  modal: {
    above: true, busy: true,
    mount({ hud }) {
      const m = el('div', 'modal'); m.append(el('div', 'modal-scrim'));
      const card = el('div', 'modal-card'); card.append(el('div', 'modal-head', 'Settings')); m.append(card);
      hud.append(m); hud.classList.add('has-modal');
      return [m];
    },
  },
  // the guide's quest note and Quest Complete card (real, src/mmo/guide/nevadafit.js)
  'mmo-qnote': {
    mmo: true, busy: true,
    mount({ layer, compact }) { const n = createIntroNote(layer, { isMobile: compact }); n.show({ id: 'nevadafit', title: 'NevadaFIT' }); return [layer.querySelector('.mmo-qnote')]; },
  },
  // QA L1: a Level-5 undeclared holder on first load at the Quad: the Active-quest note, the Advisor's tracker line and
  // the GUIDE pin card together (the note is busy: ECON steps aside; tools/econ-fit.mjs --l1 measures the three)
  'qnote+adv-tracker+pin-card': {
    mmo: true, busy: true, dock: ['undeclared'],
    mount: (o) => [...NEIGHBOURS['mmo-qnote'].mount(o), ...advTracker(o), ...NEIGHBOURS['mmo-pin-card'].mount(o)],
  },
  'mmo-qdone': {
    mmo: true, busy: true,
    mount({ layer }) {
      const c = createCompleteCard(layer, {});
      c.show({ title: 'NevadaFIT', body: 'You found the Knowledge Center.', xpText: '+50 XP' });
      return [layer.querySelector('.mmo-qdone')];
    },
  },
};
function advTracker({ root }) {
  const client = Object.assign(Object.create(current.year), { advisorActive: true });
  const t = mountAdvisorTracker({ engine: { playing: true }, api: { getPlayer: () => ({ x: 0, z: 0 }), guide: { setPin() {}, getPin: () => null } },
    ui: {}, client, uiRoot: root, getAdvisorPos: () => ({ x: 57, z: 366 }) });
  t.update();
  if (t.el.hidden) throw new Error('the Advisor tracker did not show');
  return [t.el];
}
// ---- the generated matrix (tools/econ-fit.mjs --grid): scenes of the HUD states a player meets, each over the ECON
// states. A scene mounts several neighbours at once (they are all measured against the ECON HUD); busy scenes need the
// ECON HUD hidden, so two states are enough there. help: the first-visit Help pill / chip; keys: the key list
// (desktop: calm's .calm-hints, or the core HUD's .hud-hint.show); mmo: only with the MMO shell; dock: only these dock
// states; desktop: only without touch. A scene named x/no-help is scene x after the Help pill has gone.
const SCENES = {
  base: { nbs: [], help: true },
  quiet: { nbs: ['chat-quiet'] },
  keys: { nbs: [], keys: true, desktop: true },
  trackers: { nbs: ['mmo-tracker', 'mmo-pin-card'], help: true, mmo: true },
  adv: { nbs: ['adv-tracker'], help: true, dock: ['undeclared'] },
  'adv+tracker': { nbs: ['adv-tracker', 'mmo-tracker'], help: true, mmo: true, dock: ['undeclared'] },
  bldg: { nbs: ['yr-bldg-bar'], help: true },
  'bldg+tracker': { nbs: ['yr-bldg-bar', 'mmo-tracker'], help: true, mmo: true },
  talk: { nbs: ['talk-hint'], help: true },
  xmas: { nbs: ['xmas-prompt'], help: true },
  toasts: { nbs: ['toast', 'hunt-toasts'], help: true },
  modal: { nbs: ['modal'] },
  'adv-dialogue': { nbs: ['adv-dialogue'] },
  qnote: { nbs: ['mmo-qnote'], mmo: true },
  loading: { nbs: ['loading'], help: true },
  // the same neighbours after the Help pill's 14 s: the slot's top must clear them on its own, not only under the pill
  'adv/no-help': { nbs: ['adv-tracker'], dock: ['undeclared'] },
  'adv+tracker/no-help': { nbs: ['adv-tracker', 'mmo-tracker'], mmo: true, dock: ['undeclared'] },
  'bldg/no-help': { nbs: ['yr-bldg-bar'] },
  'trackers/no-help': { nbs: ['mmo-tracker', 'mmo-pin-card'], mmo: true },
  'talk/no-help': { nbs: ['talk-hint'] },
};
const GRID_STATES = [
  { place: 'task', dock: 'open', atJoe: true }, { place: 'task', dock: 'open', atJoe: false },
  { place: 'away', dock: 'open', atJoe: true }, { place: 'away', dock: 'open', atJoe: false },
  { place: 'task', dock: 'folded', atJoe: false }, { place: 'away', dock: 'folded', atJoe: true },
  { place: 'away', dock: 'undeclared', atJoe: true }, { place: 'away', dock: 'undeclared', atJoe: false },
  { place: 'away', dock: 'visitor', atJoe: true },
];
const BUSY_STATES = [{ place: 'task', dock: 'open', atJoe: true }, { place: 'away', dock: 'undeclared', atJoe: true }];

const STATES = [];
for (const place of ['task', 'away']) for (const dock of ['open', 'folded', 'undeclared', 'visitor']) for (const atJoe of [true, false]) STATES.push({ place, dock, atJoe });

// ---- measuring
const SCROLLERS = '.econ-chips-dept, .econ-mkt-tabs, .econ-pend-strip';
const CONTROL = 'button, input, select, textarea, [role="button"]';
function visible(n) {
  if (!(n instanceof Element) || n.closest('[hidden]') || n.closest('svg')) return false;
  if (!n.getClientRects().length) return false;
  const cs = getComputedStyle(n);
  return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0;
}
const ownText = (n) => [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
function desc(n) {
  const cls = [...n.classList].slice(0, 3).map((c) => '.' + c).join('');
  const parent = n.parentElement && [...n.parentElement.classList][0] ? `.${[...n.parentElement.classList][0]} > ` : '';
  const text = (n.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28);
  return `${parent}${n.tagName.toLowerCase()}${cls}${text ? ` "${text}"` : ''}`;
}
const r1 = (x) => Math.round(x * 10) / 10;

function measure(roots) {
  const out = [];
  const vw = innerWidth, vh = innerHeight;
  const fail = (kind, n, px) => out.push({ kind, sel: desc(n), px: r1(px) });
  for (const root of roots) {
    if (!root || !visible(root)) { out.push({ kind: 'not-shown', sel: root ? desc(root) : '(missing)', px: 0 }); continue; }
    const rr = root.getBoundingClientRect();
    if (rr.left < -0.5) fail('viewport-left', root, -rr.left);
    if (rr.right > vw + 0.5) fail('viewport-right', root, rr.right - vw);
    if (rr.top < -0.5) fail('viewport-top', root, -rr.top);
    if (rr.bottom > vh + 0.5) fail('viewport-bottom', root, rr.bottom - vh);
    for (const n of [root, ...root.querySelectorAll('*')]) {
      if (!visible(n)) continue;
      const cs = getComputedStyle(n);
      const inScroller = !!n.parentElement?.closest(SCROLLERS);
      // 1. nothing overflows its own box sideways (an ellipsis is meant to; the chip and tab strips scroll on purpose)
      if (cs.display !== 'inline' && !n.matches(SCROLLERS) && !inScroller && cs.textOverflow !== 'ellipsis') {
        const over = n.scrollWidth - n.clientWidth;
        if (n.clientWidth > 0 && over > 1) fail('overflow-x', n, over);
      }
      const text = ownText(n);
      if (!n.matches(CONTROL) && !text) continue;
      const r = n.getBoundingClientRect();
      // 2. a control or a text box stays inside every clipping ancestor (sideways) and the viewport
      if (!inScroller) {
        for (let a = n.parentElement; a && a !== document.body; a = a.parentElement) {
          const acs = getComputedStyle(a);
          if (acs.overflowX === 'visible') continue;
          const ar = a.getBoundingClientRect();
          const left = ar.left + a.clientLeft, right = left + a.clientWidth;
          if (r.right > right + 0.5) { fail('clipped-right by ' + desc(a).split(' "')[0], n, r.right - right); break; }
          if (r.left < left - 0.5) { fail('clipped-left by ' + desc(a).split(' "')[0], n, left - r.left); break; }
        }
        if (r.right > vw + 0.5) fail('off-viewport-right', n, r.right - vw);
        if (r.left < -0.5) fail('off-viewport-left', n, -r.left);
      }
      // 3. a text box with text keeps a few characters: never squeezed under 24 px
      if (text && r.width < 24 && n.scrollWidth > n.clientWidth + 1) fail('squeezed-to', n, r.width);
    }
  }
  return out;
}

/** What of a neighbour paints: its box cut by every clipping ancestor of its own (the MMO shell's chat feed caps its
 *  lines at 60-92 px and hides the rest), up to the HUD (whose root clips only at the screen's edge). */
function box(n) {
  if (!n || !visible(n)) return null;
  const r = n.getBoundingClientRect();
  let { left, top, right, bottom } = r;
  for (let a = n.parentElement; a && a !== document.body && !a.classList.contains('ui-hud') && !a.classList.contains('unr-ui'); a = a.parentElement) {
    const cs = getComputedStyle(a);
    if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
    const ar = a.getBoundingClientRect();
    const l = ar.left + a.clientLeft, t = ar.top + a.clientTop;
    left = Math.max(left, l); top = Math.max(top, t); right = Math.min(right, l + a.clientWidth); bottom = Math.min(bottom, t + a.clientHeight);
  }
  if (right - left < 0.5 || bottom - top < 0.5) return null;
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}
/** What of n paints: its box cut by every clipping ECON ancestor (the ECON column and the dialogue scroll inside their
 *  slot, so a part may stand partly out of sight there; that part paints nowhere). null: nothing of it paints. Only
 *  ECON's own boxes clip here: the HUD's root clips at the screen edge, and a part past that edge must still count as
 *  off the screen. */
function clipBox(n) {
  if (!n || !visible(n)) return null;
  const r = n.getBoundingClientRect();
  let { left, top, right, bottom } = r;
  for (let a = n.parentElement; a && a !== document.body; a = a.parentElement) {
    if (![...a.classList].some((c) => c.startsWith('econ-'))) continue;
    const cs = getComputedStyle(a);
    if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
    const ar = a.getBoundingClientRect();
    const l = ar.left + a.clientLeft, t = ar.top + a.clientTop;
    left = Math.max(left, l); top = Math.max(top, t); right = Math.min(right, l + a.clientWidth); bottom = Math.min(bottom, t + a.clientHeight);
  }
  if (right - left < 0.5 || bottom - top < 0.5) return null;
  return { left, top, right, bottom, width: right - left, height: bottom - top, full: r };
}
// the core HUD's landscape-phone query (src/ui/social.css, hunt.css, advisor.css ...) and YEAR's narrow width
const PHONE_LANDSCAPE_Q = '(max-height: 520px) and (orientation: landscape)';
/**
 * What must show and what must give way, as the rule states it (econ.css "the ECON HUD slots", layers.js), written out
 * here on its own: a modal or a busy card first; then the Next dialogue, which stands in the column's slot, so the
 * column (the card and the prompt) gives way to it on every screen; on a phone the column also gives way to YEAR's
 * building bar, on a landscape phone (without the MMO shell) all three to the chat's passive lines. Under the core HUD's corner (calm off) a portrait phone up to 640 px has no slot for the dialogue
 * above the full-width building bar: it hides there.
 */
function expected(o, st, { busy = false, gift = false, above = false, bldg = false, talk = false, help = false }, { hud, dock }) {
  const phoneLandscape = matchMedia(PHONE_LANDSCAPE_Q).matches, narrow = matchMedia('(max-width: 640px)').matches;
  const isMobile = o.isMobile ?? o.compact, chat = o.chat || 'moba';
  const declared = st.dock === 'open' || st.dock === 'folded';
  // the phone's stacked column (a compact touch HUD); a compact desktop keeps ECON in the right column (econ.css),
  // clear of the bar, the chat, the Help pill and the gift prompt, so none of these hides is its
  const phone = o.compact && isMobile;
  const g = false; // nothing gives way to the gift prompt: on a landscape phone the slot starts under it (econ.css)
  // a landscape phone's uncapped chat lines without the MMO shell (econ.css; upright the floors stand over them)
  // (up to 1019 px: wider, the slot's floor stands over them)
  const feed = !o.mmo && phone && phoneLandscape && matchMedia('(max-width: 1019px)').matches && !!hud.querySelector('.chat.is-moba .chat-feed:not([hidden])');
  // under the core HUD's corner (portrait, up to 640 px) no room is left above YEAR's full-width building bar: the
  // dialogue hides; on a landscape phone the strip starts under the bar and the Talk prompt instead (econ.css)
  const barHide = phone && bldg && o.calm === false && narrow && !phoneLandscape;
  const talkHide = false;
  // ...and while the first-visit Help pill stands in the slot (a phone, calm off, portrait)
  const helpHide = false; // the slot goes under the Help pill (econ.css --econ-t3), never hides for it
  const dlgOn = !dock.dlg.hidden;
  const off = busy || g || feed || helpHide;
  const colOff = off || talkHide || dlgOn || (phone && bldg);
  // the hides that are for want of room (the slot's neighbour stands where it would be), as opposed to the fixed order
  // (a busy card, the dialogue's moment, a toast above): the strict check (strictRoom) holds each of them to the
  // free strip the other HUD boxes really leave in the slot's column
  const roomHide = { 'econ-task-dlg': g || feed || helpHide || barHide || talkHide, col: g || feed || helpHide || talkHide };
  const wantIfRoom = {
    'econ-task-dlg': !busy && st.place === 'task' && declared,
    'econ-dock': !busy && !dlgOn && declared && !(phone && bldg),
    'econ-mkt-prompt': !busy && !dlgOn && st.atJoe && !above && !(phone && bldg),
  };
  return {
    want: { 'econ-task-dlg': st.place === 'task' && declared && !off && !barHide && !talkHide, 'econ-dock': declared && !colOff, 'econ-mkt-prompt': st.atJoe && !colOff && !above },
    giveWay: { 'econ-task-dlg': off || barHide || talkHide, 'econ-dock': colOff, 'econ-mkt-prompt': colOff || above },
    roomHide, wantIfRoom,
  };
}
/**
 * The strict room rule (spec 11). A regime's worst case spans its whole width bucket and its heights:
 * a neighbour that wraps, grows or shrinks anywhere in the bucket counts at its largest (tools/econ-fit/table.js). So
 * the room is read off the calibration table (tools/econ-fit/calibration.txt, the probe's worst edges), never off this
 * viewport's boxes: every HUD box in the slot's column (what is always there, the Help pill and every neighbour that
 * does not paint over the ECON HUD, at its worst-case content) is looked up by its name, its regime, width bucket and
 * shell, and gives the slot's top or floor. Two checks:
 *   - the slot is exactly that strip (1 px of rounding): a top or a floor the CSS gets wrong (a rule out-specified, as
 *     a fixed :338, or a constant off the table) fails here, wherever it is in the bucket;
 *   - a part may fold (or the slot hide for want of room) only where that strip has no room for it: the parts that do
 *     show at their smallest, 8 px between parts, and its own smallest size must not fit. A neighbour in the column with
 *     no row in the table is a failure too (the table must be generated again).
 * On the wide end of a bucket ECON may so fold or hide while it would have fit: the accepted cost.
 */
const TOP_BAND = 56;
function tableStrip(o, col, obstacles) {
  const cr = col.getBoundingClientRect();
  const W = innerWidth, H = innerHeight;
  const reg = regimeOf(W, H, { touch: !!(o.isMobile ?? o.compact), compact: !!o.compact });
  if (noSlot(reg, H, cr.width)) return null;
  const cs = getComputedStyle(col);
  const sat = parseFloat(cs.getPropertyValue('--sat')) || 0, sab = parseFloat(cs.getPropertyValue('--sab')) || 0;
  // every neighbour that shows counts, in the column at this width or not: the bucket's worst is where it reaches the
  // column (at the bucket's narrow end, or at another height)
  const els = new Map(); // name -> in the column here
  for (const n of obstacles) {
    const b = n && box(n);
    if (!b || b.width < 0.5 || b.height < 0.5) continue;
    const inCol = Math.min(cr.right, b.right) - Math.max(cr.left, b.left) > 0.5;
    const k = elName(n);
    els.set(k, els.get(k) || inCol);
  }
  const shell = (lines) => shellKey({ calm: o.calm !== false, mmo: !!o.mmo, chatAlways: o.chat === 'always', bar: !!o.bar, lines });
  const key = shell(els.has('chat-line')), alt = shell(!els.has('chat-line'));
  const bk = bucket(W);
  // under the HUD's top row (56 px: the status bar's inset, calm's clock and Level strip or the core HUD's first chips)
  let top = sat + TOP_BAND + MARGIN, bottom = H - sab - MARGIN;
  const missing = [], from = { top: 'top row', bottom: 'screen' };
  for (const [el, inCol] of els) {
    const side = sideOf(reg, el, W, !!o.mmo);
    const find = (k) => (o.table || []).find((r) => r.reg === reg && r.width === bk && r.el === el && r.side === side && r.shells.includes(k));
    const row = find(key) || find(alt);
    if (!row) { if (inCol) missing.push(`${el} (${side})`); continue; }
    const y = edgeY(row, { sat, sab, H });
    if (side === 'over' && y > top) { top = y; from.top = el; }
    if (side === 'under' && y < bottom) { bottom = y; from.bottom = el; }
  }
  return { reg, bk, key, top, bottom, h: Math.max(0, bottom - top), missing, from };
}
/** Its whole content's height: the floor a flex item with min-height: auto and visible overflow keeps. */
function contentHeight(p) {
  const prev = p.getAttribute('style');
  p.style.flex = '0 0 auto'; p.style.height = 'auto'; p.style.minHeight = '0';
  const h = p.getBoundingClientRect().height;
  if (prev === null) p.removeAttribute('style'); else p.setAttribute('style', prev);
  return h;
}
/**
 * A part's smallest usable size, as the slot's wrapping column sizes it: its flex basis (the card's head, the
 * dialogue's --econ-dlg-min, the prompt whole), its min-height, and where that is auto with visible overflow (a phone's
 * dialogue beside YEAR's bar, its place line wrapped) its whole content.
 */
function smallest(p) {
  const cs = getComputedStyle(p);
  const basis = cs.flexBasis.endsWith('px') ? parseFloat(cs.flexBasis) : p.offsetHeight;
  const auto = cs.minHeight === 'auto' && cs.overflowY === 'visible' && cs.display !== 'none';
  return Math.max(basis, auto ? contentHeight(p) : parseFloat(cs.minHeight) || 0);
}
function strictRoom(parts, exp, obstacles, add, label, o) {
  const col = parts[0].parentElement?.classList.contains('econ-col') ? parts[0].parentElement : parts[0].closest('.econ-col');
  if (!col) return;
  const ts = tableStrip(o, col, obstacles);
  if (!ts) return;
  const where = `${ts.reg} ${ts.bk} ${ts.key}`;
  if (ts.missing.length) add({ kind: `in the slot's column but not in the calibration table (${label})`, sel: 'econ-col', px: 0, box: `${where}: ${ts.missing.join(', ')}` });
  const cr = col.getBoundingClientRect();
  const fmt = (t, h) => `y ${r1(t)}..${r1(t + h)} (${r1(h)} px)`;
  if (getComputedStyle(col).visibility !== 'hidden') {
    const off = ts.h > 0 ? Math.max(Math.abs(cr.top - ts.top), Math.abs(cr.height - ts.h)) : cr.height;
    if (off > 1) add({ kind: `the slot is not the calibration table's strip (${label})`, sel: 'econ-col', px: r1(off), box: `slot ${fmt(cr.top, cr.height)}, table ${fmt(ts.top, ts.h)} (under ${ts.from.top}, over ${ts.from.bottom}; ${where})` });
  }
  // what the ECON parts that do show take, at their smallest, with 8 px between parts
  const shown = parts.filter((p) => clipBox(p) && p.parentElement === col);
  const taken = shown.reduce((n, p) => n + smallest(p) + MARGIN, 0);
  for (const p of parts) {
    const k = [...p.classList][0];
    if (clipBox(p) || p.parentElement !== col) continue;
    const roomHidden = exp.wantIfRoom[k] && (k === 'econ-task-dlg' ? exp.roomHide[k] : exp.roomHide.col) && exp.giveWay[k];
    const foldedOut = exp.want[k];
    if (!roomHidden && !foldedOut) continue;
    const need = smallest(p), room = ts.h - taken;
    if (fits(room, need)) {
      add({ kind: `${roomHidden ? 'hidden for want of room' : 'folded'} although the table's strip has room (${label})`, sel: k, px: r1(room),
        box: `table strip ${fmt(ts.top, ts.h)}, ${r1(taken)} px taken by the parts that show; ${k} needs ${r1(need)} px (${where})` });
    }
  }
}
// the control that makes each part usable: it must be in sight whole, not cut by the slot's floor
const KEY_CONTROL = { 'econ-dock': '.econ-tasks-head', 'econ-mkt-prompt': '.econ-mkt-prompt-btn', 'econ-task-dlg': '.econ-next' };
/**
 * A part the slot has no room for wraps into the slot's second column, outside its box (econ.css: a wrapping flex
 * column led by a 0 px item): a fold, not a failure, so long as it really had no room. true: folded for want of room;
 * a string: the reason it is a failure.
 */
function folded(p) {
  const col = p.parentElement?.classList.contains('econ-col') ? p.parentElement : null;
  if (!col || !visible(col) || getComputedStyle(p).display === 'none') return 'not in the slot';
  const cr = col.getBoundingClientRect(), room = col.clientHeight > 0 ? cr.height - (col.offsetHeight - col.clientHeight) : 0;
  const pr = p.getBoundingClientRect();
  if (pr.left < cr.left + col.clientLeft + col.clientWidth - 0.5) return 'in the slot, but not seen';
  let used = 0;
  for (const c of col.children) {
    if (c === p) break;
    const r = c.getBoundingClientRect();
    if (c.offsetParent && r.left < cr.left + col.clientLeft + col.clientWidth - 0.5) used = Math.max(used, r.bottom - cr.top - col.clientTop);
  }
  const cs = getComputedStyle(p);
  const hyp = smallest(p);
  const need = used + (parseFloat(cs.marginTop) || 0) + hyp;
  // a failure only where it clearly had room (half a pixel of rounding either way is the browser's call)
  return need > room - 0.5 ? true : `folded although its ${r1(hyp)} px fit the ${r1(room - used)} px left`;
}
function checkParts(parts, { want, giveWay }, add, label, folds) {
  for (const p of parts) {
    const k = [...p.classList][0];
    const b = clipBox(p);
    if (want[k] && !b) {
      const f = folded(p);
      if (f === true) folds?.push(`${label} ${k}`);
      else add({ kind: `missing (${label})`, sel: k, px: 0, box: f === 'not in the slot' ? 'nothing outranks it here' : f });
    }
    if (giveWay[k] && b) add({ kind: `shown (must give way, ${label})`, sel: k, px: 0, box: 'the order says it gives way here' });
    const c = b && p.querySelector(KEY_CONTROL[k]);
    if (c && visible(c)) {
      const cb = clipBox(c), full = c.getBoundingClientRect();
      const cut = cb ? Math.max(0, full.height - cb.height, full.width - cb.width) : full.height;
      if (cut > 0.5) add({ kind: `cut off (${label}): its ${KEY_CONTROL[k]} is out of sight by`, sel: k, px: r1(cut), box: `${k} ${r1(b.left)},${r1(b.top)} ${r1(b.width)}x${r1(b.height)} of ${r1(b.full.height)}` });
    }
  }
}
/** Does `top` paint over `under` at (x, y)? Read from the browser's own hit order, every element hit-testable meanwhile. */
function paintsOver(top, under, x, y) {
  document.body.classList.add('econfit-pe');
  try {
    const stack = document.elementsFromPoint(x, y);
    const i = stack.findIndex((n) => top.contains(n)), j = stack.findIndex((n) => under.contains(n));
    return i >= 0 && (j < 0 || i < j);
  } finally { document.body.classList.remove('econfit-pe'); }
}
function overlaps(econEls, neighbour, name, { above = false } = {}) {
  const out = [];
  for (const e of econEls) {
    const a = clipBox(e);
    const eName = [...e.classList][0];
    // every ECON part that shows stays on screen (a part moved out of a neighbour's way must not be moved off it)
    if (a && (a.left < -0.5 || a.top < -0.5 || a.right > innerWidth + 0.5 || a.bottom > innerHeight + 0.5)) {
      out.push({ kind: `off-viewport with ${name}`, sel: eName, px: r1(Math.max(-a.left, -a.top, a.right - innerWidth, a.bottom - innerHeight)),
        box: `${eName} ${r1(a.left)},${r1(a.top)} ${r1(a.width)}x${r1(a.height)}` });
    }
    for (const n of neighbour) {
      if (!n || n === e || n.contains(e) || e.contains(n)) continue;
      const b = box(n);
      if (!a || !b) continue; // one of the two is hidden (by rule): fine
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const hgt = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (!(w > 0.5 && hgt > 0.5)) continue;
      const nName = [...n.classList][0];
      // a toast or a modal may meet the ECON HUD only painting over it
      if (above && paintsOver(n, e, Math.max(a.left, b.left) + w / 2, Math.max(a.top, b.top) + hgt / 2)) continue;
      out.push({
        kind: `${above ? 'paints over' : 'overlaps'} ${nName}${name !== 'none' && name !== nName ? ` (with ${name})` : ''}`, sel: eName, px: r1(w) + 'x' + r1(hgt),
        box: `${eName} ${r1(a.left)},${r1(a.top)} ${r1(a.width)}x${r1(a.height)} / ${nName} ${r1(b.left)},${r1(b.top)} ${r1(b.width)}x${r1(b.height)}` });
    }
  }
  return out;
}

window.econFit = {
  panels: Object.keys(PANELS),
  neighbours: Object.keys(NEIGHBOURS),
  needsMmo: Object.keys(NEIGHBOURS).filter((k) => NEIGHBOURS[k].mmo),
  async run(panel, o) {
    let roots = await PANELS[panel](o);
    await sleep(30);
    // the HUD parts may be hidden by a rule (the dock gives way to the Joe prompt on a landscape phone): what shows is
    // measured, and at least one shows
    if (panel.startsWith('hud')) {
      const shown = roots.filter((r) => r && visible(r));
      if (!shown.length) return [{ kind: 'not-shown', sel: 'the ECON HUD', px: 0 }];
      roots = shown;
    }
    return measure(roots);
  },
  /**
   * One neighbour in every state (STATES) with what is always on screen. Fails: an overlap, an ECON part off screen, a
   * toast or modal painted under ECON, and an ECON part missing where nothing outranks it (the order: a modal or a busy
   * card, then the task dialogue, then the dock and the Joe prompt; on a phone the building bar takes the dock's place
   * and the dialogue takes the dock's and the prompt's; on a landscape phone the gift prompt takes all three, and so
   * do the chat's passive lines without the MMO shell).
   */
  /** Debug: the boxes of everything on screen in one state with one neighbour (tools/econ-fit.mjs --probe). */
  async probe(name, o, st) {
    await boot(o, st);
    const { root, hud, layer } = current;
    const others = NEIGHBOURS[name].mount({ root, hud, layer, compact: o.compact, isMobile: o.isMobile ?? o.compact });
    layoutCalm(current);
    await tick(3);
    const { dock, market } = current.econ._;
    const r = (n) => { const b = box(n); return b ? `${[...n.classList].slice(0, 2).join('.')} x${r1(b.left)}-${r1(b.right)} y${r1(b.top)}-${r1(b.bottom)}` : null; };
    return [...statics(current), ...others, dock.el, dock.dlg, market.prompt].map(r).filter(Boolean);
  },
  /**
   * QA L1: the Active-quest note, the Advisor tracker and the GUIDE pin card, with ECON installed or not at all
   * (withEcon false: no installEcon, as a VITE_ECON=0 build). Returns their boxes and where they overlap.
   */
  async l1(o, withEcon) {
    if (withEcon) await boot(o, { dock: 'undeclared', place: 'away', atJoe: false });
    else {
      const s = shell(o);
      current = { ...s, year: fakeYear({ level: 5, department: null, needsDeclaration: true }), ui: { update() {} } };
    }
    const { root, hud, layer } = current;
    const els = NEIGHBOURS['qnote+adv-tracker+pin-card'].mount({ root, hud, layer, compact: o.compact, isMobile: o.isMobile ?? o.compact });
    layoutCalm(current);
    if (withEcon) await tick(3); else await sleep(30);
    const named = [['mmo-qnote', els[0]], ['yr-adv-tracker', els[1]], ['mmo-pin-card', els[2]], ['qnote-x', layer.querySelector('.mmo-qnote-x')],
      ['qnote-kicker', layer.querySelector('.mmo-qnote-kicker')]];
    const rows = named.map(([k, n]) => { const b = n && box(n); return `${k} ${b ? `x${r1(b.left)}-${r1(b.right)} y${r1(b.top)}-${r1(b.bottom)} z${getComputedStyle(n.closest('.yr-adv-tracker, .mmo-layer, .mmo-qnote') || n).zIndex}` : '(not drawn)'}`; });
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) {
      const a = box(named[i][1]), b = box(named[j][1]);
      if (!a || !b) continue;
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), hgt = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 0.5 && hgt > 0.5) rows.push(`OVERLAP ${named[i][0]} / ${named[j][0]} ${r1(w)}x${r1(hgt)}`);
    }
    const xb = named[3][1] && box(named[3][1]);
    if (xb) {
      document.body.classList.add('econfit-pe');
      const at = document.elementFromPoint((xb.left + xb.right) / 2, (xb.top + xb.bottom) / 2);
      document.body.classList.remove('econfit-pe');
      rows.push(`elementFromPoint(qnote x centre) = ${at ? [...at.classList].join('.') || at.tagName : 'null'}`);
    }
    rows.push(`ECON in the DOM: ${!!document.querySelector('.econ-col')}`);
    return rows;
  },
  async overlap(name, o) {
    const nb = NEIGHBOURS[name];
    if (nb.mmo && !o.mmo) return [];
    const out = [];
    for (const st of STATES) {
      if (nb.dock && !nb.dock.includes(st.dock)) continue;
      await boot(o, st);
      const { root, hud, layer } = current;
      const others = nb.mount({ root, hud, layer, compact: o.compact, isMobile: o.isMobile ?? o.compact });
      layoutCalm(current); // calm relayouts when a control or the Help chip comes (hud.js observers)
      await tick(3);
      const { dock, market } = current.econ._;
      const parts = [dock.el, dock.dlg, market.prompt];
      const tag = `${o.mmo ? 'mmo' : 'no-mmo'} ${st.place} ${st.dock}${st.atJoe ? ' joe' : ''} `;
      const add = (f) => out.push({ ...f, sel: tag + f.sel });
      for (const f of overlaps(parts, statics(current), name)) add(f);
      for (const f of overlaps(parts, others, name, { above: !!nb.above })) add(f);
      // the ECON HUD with itself (a part inside another is fine: the prompt may stand in the dock)
      for (const f of overlaps([dock.el, market.prompt], [dock.dlg], 'econ-task-dlg')) add(f);
      for (const f of overlaps([market.prompt], [dock.el], 'econ-dock')) add(f);
      // what must show, and what must give way (the fixed order): shown there, it is a failure even where nothing is under it
      const nbBusy = typeof nb.busy === 'function' ? nb.busy({ compact: o.compact }, others) : !!nb.busy;
      checkParts(parts, expected(o, st, { busy: nbBusy, gift: !!nb.gift, above: !!nb.above, bldg: !!nb.bldg, talk: name === 'talk-hint' }, { hud, dock }), add, `with ${name}`);
    }
    return out;
  },
  scenes: Object.keys(SCENES),
  /**
   * Calibration (tools/econ-fit.mjs --ideal): one grid scene at its neighbours' worst-case content. The slot's column
   * (its x range and box as CSS puts it) and every obstacle interval in that x range (merged: iv; one per element, named
   * by its first class: els), so each regime's top and floor can be read off the boxes (tools/econ-fit/calibrate.mjs):
   * the slot must stand in a free strip, 8 px from what is above and below it.
   */
  async ideal(sceneName, o) {
    const sc = SCENES[sceneName];
    const isMobile = o.isMobile ?? o.compact;
    if ((sc.mmo && !o.mmo) || (sc.desktop && isMobile)) return null;
    if (sc.nbs.some((n) => NEIGHBOURS[n].busy)) return null;
    if (o.dock && sc.dock && !sc.dock.includes(o.dock)) return null;
    await boot(o, { place: 'away', dock: o.dock || sc.dock?.[0] || 'open', atJoe: true });
    const { root, hud, layer } = current;
    const ctx = { root, hud, layer, compact: o.compact, isMobile };
    const mounted = sc.nbs.map((n) => [n, NEIGHBOURS[n], NEIGHBOURS[n].mount(ctx)]);
    if (sc.help) NEIGHBOURS['help-hint'].mount(ctx);
    if (sc.keys) { if (o.calm === false) hud.querySelector('.hud-hint')?.classList.add('show'); else hud.classList.add('calm-hints'); }
    layoutCalm(current);
    await tick(3);
    worstContent(ctx);
    await tick(1);
    const col = current.econ._.dock.el.parentElement;
    const cr = col.getBoundingClientRect();
    const help = [...hud.querySelectorAll('.help-hint')];
    const obstacles = [...statics(current), ...help, ...mounted.filter(([, nb]) => !nb.above).flatMap(([, , els]) => els)];
    const iv = [];
    for (const n of obstacles) {
      const b = n && box(n);
      if (!b || b.width < 0.5 || b.height < 0.5) continue;
      if (Math.min(cr.right, b.right) - Math.max(cr.left, b.left) <= 0.5) continue;
      iv.push([r1(b.top), r1(b.bottom), elName(n)]);
    }
    iv.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const [t, bt, k] of iv) {
      const last = merged[merged.length - 1];
      if (last && t <= last[1]) { last[1] = Math.max(last[1], bt); if (!last[2].includes(k)) last[2] += '+' + k; } else merged.push([t, bt, k]);
    }
    const sat = parseFloat(getComputedStyle(col).getPropertyValue('--sat')) || 0, sab = parseFloat(getComputedStyle(col).getPropertyValue('--sab')) || 0;
    return { col: [r1(cr.left), r1(cr.right)], slot: [r1(cr.top), r1(cr.bottom)], hidden: getComputedStyle(col).visibility === 'hidden', sat, sab, H: innerHeight, iv: merged, els: iv };
  },
  /** Debug (tools/econ-fit.mjs --gprobe=<scene>): the boxes of what is on screen in one grid scene, ECON parts included. */
  async gprobe(sceneName, o, st = GRID_STATES[2], worst = false) {
    const sc = SCENES[sceneName];
    const isMobile = o.isMobile ?? o.compact;
    await boot(o, st);
    const { root, hud, layer } = current;
    const ctx = { root, hud, layer, compact: o.compact, isMobile };
    const els = [...statics(current)];
    for (const n of sc.nbs) els.push(...NEIGHBOURS[n].mount(ctx));
    if (sc.help) els.push(...NEIGHBOURS['help-hint'].mount(ctx));
    if (sc.keys) { if (o.calm === false) hud.querySelector('.hud-hint')?.classList.add('show'); else hud.classList.add('calm-hints'); }
    layoutCalm(current);
    await tick(3);
    if (worst) { worstContent(ctx); await tick(1); }
    const { dock, market } = current.econ._;
    const rows = [];
    for (const n of [...els, dock.el, dock.dlg, market.prompt]) {
      const b = box(n);
      if (b) rows.push(`${[...n.classList].slice(0, 2).join('.')} x ${r1(b.left)}..${r1(b.right)} y ${r1(b.top)}..${r1(b.bottom)} (bottom gap ${r1(innerHeight - b.bottom)}, top gap from bottom ${r1(innerHeight - b.top)})`);
    }
    return rows;
  },
  /**
   * The phone's task dialogue beside YEAR's building bar with the longest place and the longest
   * task words the pools hold (tools/econ-fit.mjs --dlg): is the place line whole, and is only the words' line cut?
   */
  async dlg(o) {
    const longPlace = POOL.reduce((a, t) => (t.place.length > a.length ? t.place : a), '');
    const longText = POOL.reduce((a, t) => (t.text.length > a.length ? t.text : a), '');
    PLACES.unshift({ name: longPlace, x: 0, z: 0 });
    try { return await dlgAt(o, longPlace, longText); } finally { PLACES.shift(); }
  },
};
async function dlgAt(o, longPlace, longText) {
  {
    await boot(o, { place: 'task', dock: 'open', atJoe: false, tasks: [{ taskId: 9, deptId: 'cse', place: longPlace, text: longText }, ...TASKS.slice(1)] });
    const { root, hud, layer } = current;
    NEIGHBOURS['yr-bldg-bar'].mount({ root, hud, layer, compact: o.compact, isMobile: o.isMobile ?? o.compact });
    layoutCalm(current);
    await tick(3);
    const d = current.econ._.dock.dlg, k = d.querySelector('.econ-dlg-k'), t = d.querySelector('.econ-dlg-text');
    const b = clipBox(d);
    const lines = (n) => { const lh = parseFloat(getComputedStyle(n).lineHeight) || parseFloat(getComputedStyle(n).fontSize) * 1.2; return Math.round(n.getBoundingClientRect().height / lh); };
    return {
      shown: !!b, box: b && `${r1(b.left)},${r1(b.top)} ${r1(b.width)}x${r1(b.height)} of ${r1(b.full.height)}`,
      place: k.textContent, placeLines: lines(k), placeWhole: k.scrollWidth <= k.clientWidth + 0.5 && k.scrollHeight <= k.clientHeight + 0.5 && (!b || b.height >= b.full.height - 0.5),
      placeEllipsis: getComputedStyle(k).textOverflow, text: t.textContent, textCut: t.scrollWidth > t.clientWidth + 0.5, textEllipsis: getComputedStyle(t).textOverflow,
    };
  }
}
// ---- the windows pass: an open Bag beside the right-hand HUD column and the
// snowball cluster (tools/econ-fit.mjs, over the generated grid). The snow cluster is the real src/snow/ui.js at its
// widest (three snowballs carried, at a pile: the Scoop button and its hint, the tally pill with the longest title). With the MMO
// shell the Bag goes on a stand-in of its window stack (src/mmo/index.js: in .mmo-layer, .mmo-has-win on the HUD
// while one is open); without it the Bag is on ECON's own stack (src/econ/layers.js: on the HUD root).
const SNOW_SNAP = { optIn: true, seasonActive: true, carry: 3, maxCarry: 5, nearPile: { stock: 4 }, gathering: false, armed: false, gatherProgress: 0,
  tally: { title: 'Abominable Thrower', hits: 128, streak: 12, bestStreak: 12, thrown: 140, gathered: 150, campusHits: 0, targetHits: 0, timesHit: 0 } };
function snowCluster({ hud, isMobile, mmo }) {
  // throw2: VITE_THROW2=1 in the public build (its Throw key's longer line in the key list)
  return createSnowUI({ api: { isMobile, mmo: mmo ? {} : null, input: { setLook() {} } }, snowApi: { optIn: true, seasonActive: true, carryCount: 3 },
    hudRoot: hud, settingsBody: null, throw2: true, onSubscribe: (fn) => { fn(SNOW_SNAP, null); return () => {}; } });
}
function mmoStack({ hud, layer }) {
  const open = new Map();
  const sync = () => hud.classList.toggle('mmo-has-win', open.size > 0);
  return {
    open(win, { id, onClose } = {}) { open.set(id, { win, onClose }); layer.append(win); sync(); },
    close(id) { const w = open.get(id); if (!w) return false; open.delete(id); w.win.remove(); sync(); w.onClose?.(); return true; },
  };
}
// what an open window must leave uncovered: the round map and its place name, the calm Menu button, the core HUD's tool
// buttons, the snowball cluster's buttons and lines, the ECON column (the study tasks, their dialogue, the prompt) and
// the loading chip while the campus streams; on a touch device also the joystick and the touch buttons (the Bag ends
// above them, or stands between them in landscape)
const WIN_CLEAR = '.hud-tr .minimap, .calm-place, .calm-menu-btn, .hud-tools > .icon-btn, .snow-throw-btn, .snow-scoop-btn, .snow-carry-row, .snow-pile-hint, .snow-tally-pill, .econ-col > *, .real-loading-status';
const meet = (a, b) => { const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top); return w > 0.5 && h > 0.5 ? { w, h } : null; };
const bx = (b) => `${r1(b.left)},${r1(b.top)} ${r1(b.width)}x${r1(b.height)}`;

Object.assign(window.econFit, {
  /**
   * The windows pass in one grid shell. Fails: the Bag off the screen; the Bag over the round map, the place name, the
   * Menu button, a tool button, the snowball cluster or (on a touch device) the touch controls (each drawn: a part the
   * open window hides is fine). With the key list on (desktop: the first minute of a first visit, and H) the Bag over it
   * fails too. The Character window (its shell and its place) is the MMO shell's (src/mmo), not checked here. Returns { ran, out, boxes } (boxes: what was measured, for --wprobe).
   */
  async windows(o) {
    const isMobile = o.isMobile ?? o.compact;
    const base = [['bag']];
    const out = [], boxes = [];
    // the states: away at the Joe (the study tasks and the Market prompt), at a task's place (its dialogue), away while
    // the campus streams (the loading chip), and on a desktop away with the key list on
    const states = [{ place: 'away', dock: 'open', atJoe: true, cases: base }, { place: 'task', dock: 'open', atJoe: false, cases: base },
      { place: 'away', dock: 'open', atJoe: true, loading: true, cases: base }];
    if (!isMobile) states.push({ place: 'away', dock: 'open', atJoe: true, keys: true, cases: base });
    let ran = 0;
    for (const st of states) for (const c of st.cases) {
      ran++;
      await boot(o, st);
      if (st.loading) NEIGHBOURS.loading.mount(current);
      if (st.keys) { if (o.calm === false) current.hud.querySelector('.hud-hint')?.classList.add('show'); else current.hud.classList.add('calm-hints'); }
      const { hud, layer } = current;
      if (layer) current.api.mmo = { windows: mmoStack(current) };
      snowCluster({ hud, isMobile, mmo: !!layer });
      layoutCalm(current);
      const wins = [];
      for (const w of c) {
        current.econ.toggleInventory(); wins.push(['bag', current.econ._.inv.el]);
      }
      if (layer && !wins.every(([, w]) => w.parentElement === layer)) throw new Error('a window is not on the MMO stack');
      layoutCalm(current);
      await tick(2);
      const tag = `${st.place}${st.atJoe ? ' joe' : ''}${st.loading ? ' loading' : ''}${st.keys ? ' keys' : ''} ${c.join('+')} `;
      const vw = innerWidth, vh = innerHeight;
      const obs = [...hud.querySelectorAll(WIN_CLEAR + (st.keys ? ', .hud-hint' : '') + (isMobile ? ', .touch-btn, .joy-base' : ''))].map((n) => [n, box(n)]).filter(([, b]) => b);
      // (compact: the list waits while a window is open, src/econ/econ.css)
      if (st.keys && !o.compact && !obs.some(([n]) => n.classList.contains('hud-hint'))) out.push({ kind: 'not-shown', sel: tag + 'the key list', px: 0, box: '' });
      // with a window open econ.css keeps the list to its room's rows (an upper bound for other engines and zoom); in
      // Chromium the rows fit, so nothing of it is cut off here
      const keysEl = st.keys && !o.compact ? hud.querySelector('.hud-hint') : null;
      if (keysEl && keysEl.scrollHeight > keysEl.clientHeight + 0.5) out.push({ kind: 'cut', sel: tag + 'the key list (clamped)', px: r1(keysEl.scrollHeight - keysEl.clientHeight), box: bx(keysEl.getBoundingClientRect()) });
      const wb = wins.map(([name, w]) => [name, w, box(w)]);
      boxes.push(tag + wb.map(([n, , b]) => `${n} ${b ? bx(b) : '(not drawn)'}`).join('; ') + ' | ' + obs.map(([n, b]) => `${[...n.classList][0]} ${bx(b)}`).join('; '));
      for (const [name, w, b] of wb) {
        // on a phone only the top window shows (src/mmo/mmo.css: the ones under it wait, hidden)
        if (!b && o.compact && layer && w !== layer.querySelector(':scope > section.mmo-win:last-of-type')) continue;
        if (!b) { out.push({ kind: 'not-shown', sel: tag + name, px: 0, box: '' }); continue; }
        const r = w.getBoundingClientRect();
        if (r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5 || r.bottom > vh + 0.5) out.push({ kind: 'off-screen', sel: tag + name, px: r1(Math.max(-r.left, -r.top, r.right - vw, r.bottom - vh)), box: bx(r) });
        for (const [n, ob] of obs) {
          const m = meet(b, ob);
          if (m) out.push({ kind: 'covers', sel: `${tag}${name} over ${desc(n)}`, px: r1(Math.min(m.w, m.h)), box: `${bx(b)} / ${bx(ob)}` });
        }
        const bodyEl = w.querySelector(':scope > .mmo-win-body, :scope > .econ-inv-body');
        const head = w.querySelector(':scope > .mmo-win-head');
        if (head && bodyEl?.contains(head)) out.push({ kind: 'cut', sel: `${tag}${name} head scrolls`, px: 0, box: '' });
      }
    }
    return { ran, out, boxes };
  },
  /** One scene of the generated matrix in every state it applies to (tools/econ-fit.mjs --grid). */
  async grid(sceneName, o) {
    const sc = SCENES[sceneName];
    const isMobile = o.isMobile ?? o.compact;
    if ((sc.mmo && !o.mmo) || (sc.desktop && isMobile)) return { ran: 0, out: [] };
    const nbs = sc.nbs.map((n) => [n, NEIGHBOURS[n]]);
    // busy: a neighbour that owns the moment; a function decides it per state, once mounted and laid out (the loading
    // chip on a phone, while drawn)
    const staticBusy = nbs.some(([, n]) => n.busy === true), gift = nbs.some(([, n]) => n.gift), bldg = nbs.some(([, n]) => n.bldg);
    const anyAbove = nbs.some(([, n]) => n.above);
    const states = (staticBusy ? BUSY_STATES : GRID_STATES).filter((st) => (!sc.dock || sc.dock.includes(st.dock)) && (!o.dock || st.dock === o.dock));
    const out = [], folds = [];
    for (const st of states) {
      await boot(o, st);
      const { root, hud, layer } = current;
      const ctx = { root, hud, layer, compact: o.compact, isMobile };
      const mounted = nbs.map(([n, nb]) => [n, nb, nb.mount(ctx)]);
      if (sc.help) NEIGHBOURS['help-hint'].mount(ctx);
      if (sc.keys) { if (o.calm === false) hud.querySelector('.hud-hint')?.classList.add('show'); else hud.classList.add('calm-hints'); }
      layoutCalm(current);
      const busy = staticBusy || mounted.some(([, nb, els]) => typeof nb.busy === 'function' && nb.busy(ctx, els));
      await tick(3);
      const { dock, market } = current.econ._;
      const parts = [dock.el, dock.dlg, market.prompt];
      const tag = `${sceneName} ${st.place} ${st.dock}${st.atJoe ? ' joe' : ''} `;
      const addF = (f) => out.push({ ...f, sel: tag + f.sel });
      const help = [...hud.querySelectorAll('.help-hint')];
      for (const f of overlaps(parts, [...statics(current), ...help], sceneName)) addF(f);
      for (const [n, nb, els] of mounted) for (const f of overlaps(parts, els, n, { above: !!nb.above })) addF(f);
      for (const f of overlaps([dock.el, market.prompt], [dock.dlg], 'econ-task-dlg')) addF(f);
      for (const f of overlaps([market.prompt], [dock.el], 'econ-dock')) addF(f);
      const talk = nbs.some(([n]) => n === 'talk-hint');
      const exp = expected(o, st, { busy, gift, above: anyAbove, bldg, talk, help: !!sc.help }, { hud, dock });
      checkParts(parts, exp, addF, sceneName, folds);
      // the obstacles in the slot's column: what is always there, the Help pill, and every neighbour that does not paint
      // over the ECON HUD (a toast or a modal above it is no reason to fold)
      const obstacles = [...statics(current), ...help, ...mounted.filter(([, nb]) => !nb.above).flatMap(([, , els]) => els)];
      // the strict rule and a second overlap pass with every neighbour at its worst-case content (worstContent)
      const restore = worstContent(ctx);
      await tick(1);
      for (const f of overlaps(parts, [...statics(current), ...help], sceneName + ' worst')) addF(f);
      for (const [n, nb, els] of mounted) for (const f of overlaps(parts, els, n + ' worst', { above: !!nb.above })) addF(f);
      // (read again: the worst-case content puts new nodes in, the chat's passive lines)
      if (!busy) strictRoom(parts, exp, [...statics(current), ...hud.querySelectorAll('.help-hint'), ...mounted.filter(([, nb]) => !nb.above && !nb.noTable).flatMap(([, , els]) => els)], addF, sceneName + ' worst', o);
      restore();
    }
    return { ran: states.length, out, folds };
  },
});

// WARDROBE (tools/wardrobe-fit/harness.js, the sweep's --wardrobe run): what a second harness needs of this one. cfg is
// spread into every state's econ_cfg; afterBoot runs once a state is up. Both are empty in ECON's own runs.
export const ext = { cfg: null, afterBoot: null, kit: { boot, measure, box, desc, tick, mmoStack, snowCluster, layoutCalm, NEIGHBOURS, WIN_CLEAR, get current() { return current; } } };
