// Help panel (key H, toolbar button, title screen) and the one-time "Press H for help" hint.
// Plain DOM, text nodes only. Covers keyboard + mouse and touch, the bars and buttons, levels, collecting and the bag, the broom.
// The rows about controls come from src/ui/help-rows.js (shared with the About panel and the System window's Help).
import { h, storageGet, storageSet } from './util.js';
import { createModal } from './modal.js';
import { ICONS } from './icons.js';
// the same drawing as src/fly/ui.js BROOM_ICON (kept here so Help does not pull the lazy-loaded flight module in)
const BROOM_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20 15 9"/><path d="m14 6 4 4"/><path d="M15 9c2.5-1.2 4.8-.6 6 1-1.6 1.2-3.5 3.2-5 4.8-1.4-1.3-2.5-2.8-1-5.8Z"/><path d="M17.5 11.5 20 9"/></svg>';
import { HUNT_ICONS } from './huntart.js';
import { SET_PIECE_POINTS, SET_BONUS, EVERYTHING_BONUS, KINDS, seasonOf, huntOf } from './huntutil.js';
import { helpFeatures, helpTabs, quickSlotKeys, quickSlotSentence, enterRow, personMenuWords, andList, cap } from './help-rows.js';
// the same drawing as the HUD's photo mode button (src/photo/boot.js CAMERA)
const CAMERA_ICON = '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8.2h3l1.6-2.4h6.8L17 8.2h3A1.6 1.6 0 0 1 21.6 9.8v7.6A1.6 1.6 0 0 1 20 19H4a1.6 1.6 0 0 1-1.6-1.6V9.8A1.6 1.6 0 0 1 4 8.2z"/><circle cx="12" cy="13.2" r="3.5"/></svg>';

// the same drawings as the calm HUD's Menu button (src/ui/calm/hud.js) and the MMO bar's Quests button (src/mmo/ui.js)
const MENU_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4.5 7h15M4.5 12h15M4.5 17h15"/></svg>';
const QUEST_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4h10a2 2 0 0 1 2 2v13H8a2 2 0 0 1-2-2z"/><path d="M4 5a2 2 0 0 1 4 0v12a2 2 0 0 0 2 2h9a2 2 0 0 1-2 2H8a4 4 0 0 1-4-4z"/><path d="M10.5 9h5M10.5 12h5"/></svg>';

const SEEN_KEY = 'unr-sim-help-seen-v1';
export const helpSeen = () => storageGet(SEEN_KEY) === '1';
export const markHelpSeen = () => storageSet(SEEN_KEY, '1');

const kbd = (txt) => { const k = h('kbd', null, txt); return k; };
/** a row of keys: 'W A S D' -> four kbd; '/' separators stay text */
function keyNodes(spec) {
  const f = h('span', 'hp-keys');
  spec.split(' ').forEach((part, i) => {
    if (part === 'or') f.append(h('span', 'hp-or', part));
    else f.append(kbd(part));
    if (i < spec.split(' ').length - 1) f.append(document.createTextNode(' '));
  });
  return f;
}
const para = (txt, cls = 'hp-p') => h('p', cls, txt);
function rows(list) {
  const dl = h('dl', 'hp-rows');
  for (const [k, v, note] of list) {
    const dt = h('dt'); if (typeof k === 'string') dt.append(h('span', 'hp-label', k)); else dt.append(k);
    const dd = h('dd'); dd.append(document.createTextNode(v));
    if (note) dd.append(h('span', 'hp-note', note));
    dl.append(dt, dd);
  }
  return dl;
}
function group(title, node, cls = '') { const g = h('section', 'hp-group ' + cls); g.append(h('h3', 'hp-h', title), node); return g; }
const icon = (svg) => { const s = h('span', 'hp-ic'); s.innerHTML = svg; return s; };
function iconRows(list) {
  const dl = h('dl', 'hp-rows hp-rows-ic');
  for (const [svg, name, v] of list) {
    const dt = h('dt'); dt.append(icon(svg), h('span', 'hp-label', name));
    const dd = h('dd', null, v);
    dl.append(dt, dd);
  }
  return dl;
}


// ---- the Controls tab as plain data (no DOM; src/mmo/help-rows.test.mjs reads it). A row: [keys('W A S D'), what,
// note] (each word a key) or [label('Left click'), what, note]. `f`: helpFeatures() of src/ui/help-rows.js; a row about
// a feature with a switch is there only while it is on.
const keys = (spec) => ({ keys: spec });
const label = (text) => ({ label: text });
export function keyboardRows(f) {
  const r = [[keys('W A S D'), 'Walk', 'The arrow keys work too.']];
  r.push([label('Right mouse button, held'), 'Turn the camera', 'Drag with it held: all the way round, and up and down. The wheel zooms.']);
  if (f.mmo) r.push([label('Left click'), 'Walk there, or open a person\'s menu', 'Click the ground and you walk to that spot; W A S D stops it. Click a person for ' + andList([...personMenuWords(f).slice(0, 2), 'the rest']) + '. A right click on a person opens the same menu.']);
  else r.push([label('Left click'), 'Walk there', 'Click the ground and you walk to that spot; W A S D stops it.']);
  if (f.snow) {
    r.push([keys('Ctrl'), 'Scoop snow', 'Hold it while you stand on snow. X works too. F aims and throws.']);
    r.push([keys('F'), 'Aim and throw a snowball', 'Hold it to aim, let go to throw.']);
  } else if (f.broom) r.push([keys('Ctrl'), 'Dive on the broom', 'X dives too.']);
  r.push([keys('Q E'), 'Turn the camera', 'E talks instead when someone is close.']);
  r.push([keys('Shift'), 'Run', 'Hold it.']);
  r.push([keys('Space'), 'Jump']);
  if (f.broom) r.push([keys('T'), 'Broom on or off', 'Space climbs, Ctrl or X dives, Shift dashes. See the Broom tab.']);
  if (f.photo) r.push([keys('P'), 'Photo mode', 'Space or Enter takes the picture; P or Esc leaves it.']);
  r.push([keys('G'), 'Emotes and quick phrases', f.mmo ? 'Keys 1 to 8 pick one while it is open.' : 'Keys 1 to 8 pick one. With an Adventurer look, keys 1 to 7 are the quick bar slots.']);
  if (f.mmo) r.push([keys(quickSlotKeys(f)), 'Quick slots', cap(quickSlotSentence(f)) + ', on the bar at the bottom.']);
  if (f.mmo) r.push([keys('J'), 'Quests', 'New quests come as scrolls on the left: click one to read the letter.']);
  r.push([keys('C'), 'Character sheet', 'Level, banner, looks you can wear.']);
  r.push([keys('I'), 'Bag', 'Everything you have found.']);
  r.push([keys('M'), 'Map']);
  r.push([keys('/'), 'Search for a place']);
  const enter = enterRow(f);
  if (enter) r.push(enter[1] ? [keys('Enter'), enter[0], enter[1]] : [keys('Enter'), enter[0]]);
  r.push([keys('H'), 'This help']);
  r.push(f.mmo ? [keys('Esc'), 'Close a panel or window', 'With nothing open it opens the System window.'] : [keys('Esc'), 'Close a panel']);
  return r;
}
export function touchRows(f) {
  const r = [[label('Left stick'), 'Walk', 'Push it all the way to run.']];
  r.push([label('Drag the screen'), 'Look around']);
  r.push([label('Jump button'), 'Jump']);
  r.push([label('Run button'), 'Run on or off']);
  if (f.broom) r.push([label('Broom button'), 'Hop on the broom, tap again to get off', 'While you fly, hold Climb or Dive; the Run button says Dash and dashes.']);
  r.push([label('Emote button'), 'Emotes and quick phrases']);
  r.push([label('Talk button'), 'Appears when someone is close']);
  if (f.snow) {
    r.push([label('Scoop button'), 'Pack snowballs', 'It appears when you stand by snow: hold it.']);
    r.push([label('Throw button'), 'Throw a snowball', 'Hold it to aim, let go to throw.']);
  }
  if (f.mmo) r.push([label('Press and hold a person'), 'Their menu', cap(andList([...personMenuWords(f), 'the rest'])) + '.']);
  if (f.mmo) r.push([label('Quest scrolls'), 'New quests', 'Tap a scroll to read the letter. The note beside it says where to go; the Quests button lists them all.']);
  r.push([label('Mini-map'), 'Tap for the full map and search']);
  const tools = ['search'].concat(f.broom ? ['broom'] : [], ['emotes', 'character sheet', 'bag', 'map', 'time and weather'], f.mmo ? [] : ['help'], ['about'], f.photo ? ['photo mode'] : []);
  if (f.calm) {
    r.push([label('Clock'), 'Change the time of day and the weather']);
    r.push(f.mmo
      ? [label('Menu button'), 'The System window', 'Character, quests, options, help, and All tools: ' + andList(tools) + '.']
      : [label('Menu button'), 'All the tools', cap(andList(tools)) + '.']);
  } else {
    r.push([label('Top buttons'), 'Character, bag, time and weather, help' + (f.photo ? ', photo mode' : '')]);
  }
  r.push([label('Adventurer look'), 'Tap the ground to walk there, tap a person to select them, pinch to zoom']);
  return r;
}
/** Rows of keyboardRows / touchRows / the Broom tab as a list on the page. */
const dataRows = (list) => rows(list.map(([k, what, note]) => [k.keys ? keyNodes(k.keys) : h('span', 'hp-label', k.label), what, note]));

const ALL_TABS = [['controls', 'Controls'], ['screen', 'The screen'], ['levels', 'Levels'], ['collect', 'Collecting'], ['riding', 'Broom']];

/**
 * Fill `body` with the help content. What it says follows the features that are on in the running build
 * (src/ui/help-rows.js helpFeatures): it is written again by refresh(), which the modal calls each time it opens.
 * `isMobile` decides which controls come first. Returns { show(tab), refresh(), nav }.
 */
export function fillHelp(body, api, onTab) {
  const nav = h('div', 'hp-tabs'); nav.setAttribute('role', 'tablist');
  const panes = {}, tabBtns = {};
  for (const [id, label] of ALL_TABS) {
    const b = h('button', 'hp-tab', label); b.type = 'button'; b.setAttribute('role', 'tab'); b.dataset.tab = id;
    b.addEventListener('click', () => show(id));
    nav.append(b); tabBtns[id] = b;
    const p = h('div', 'hp-pane'); p.setAttribute('role', 'tabpanel'); p.dataset.pane = id; panes[id] = p;
  }
  body.append(...ALL_TABS.map(([id]) => panes[id]));
  // the body scrolls under the tabs; while there is more below, a cue at its bottom edge says so (src/ui/ui.css)
  const more = h('div', 'hp-more'); more.setAttribute('aria-hidden', 'true');
  more.append(h('span', null, 'More below'));
  body.append(more);
  const syncMore = () => { body.classList.toggle('hp-has-more', body.scrollHeight - body.clientHeight - body.scrollTop > 4); };
  body.addEventListener('scroll', syncMore, { passive: true });
  if (typeof ResizeObserver === 'function') { const ro = new ResizeObserver(syncMore); ro.observe(body); for (const p of Object.values(panes)) ro.observe(p); }

  let f = null, fKey = '', cur = 'controls';

  function renderControls() {
    const mobile = f.mobile;
    const a = group('Keyboard and mouse', dataRows(keyboardRows(f)), 'hp-g-kb'), t = group('Touch screen', dataRows(touchRows(f)), 'hp-g-touch');
    const wrap = h('div', 'hp-cols' + (mobile ? ' is-touch-first' : ''));
    wrap.append(...(mobile ? [t, a] : [a, t]));
    panes.controls.replaceChildren(wrap);
  }

  function renderScreen() {
    const groups = [];
    if (f.calm) {
      const top = [
        [ICONS.sun, 'Clock', 'The time in Reno and the weather over campus, from a public weather service. Tap it to change the time of day and the weather for yourself.'],
        [ICONS.compass, 'Round map', 'Where you are and which way you face, with the name of the place under it. Tap it for the full map. The small button on it turns the map with you.'],
        [MENU_ICON, 'Menu', f.mmo ? 'Opens the System window: character, quests, options, blocked people, help, and All tools (the list below).' : 'Opens the list below.'],
      ];
      groups.push(group('On the screen', iconRows(top)));
    } else {
      groups.push(group('Top left', iconRows([
        [ICONS.walk, 'Walking', f.broom ? 'It says Flying when you are on the broom. Tap it to hop on or off.' : 'How you are getting around.'],
        [ICONS.sun, 'Time', 'The time in Reno. Tap it to change the time of day and the weather.'],
        [ICONS.partly, 'Weather', 'The weather over campus right now, from a public weather service.'],
        [ICONS.users, 'People', 'Who is on campus with you. "Just you" means nobody else is here right now.'],
        [ICONS.star, 'Lv', 'Your level and the bar to the next one. Tap it for the character sheet.'],
      ])));
      groups.push(group('The round map', iconRows([
        [ICONS.compass, 'Mini-map', 'Where you are and which way you face. Tap it for the full map. The small button on it turns the map with you.'],
      ])));
    }
    if (f.mmo) {
      const bar = f.mobile
        ? [[ICONS.star, 'Level bar', f.calm
          ? 'Under the clock: your level and the experience to the next one, with the Character and Quests buttons.'
          : 'Near the top left: your level and the experience to the next one, with the Character, Quests and System buttons.']]
        : [[ICONS.star, 'Level bar', 'At the bottom: your level and the experience to the next one, the quick slots (' + quickSlotSentence(f) + '), and the Character, Bag, Quests, Map and System buttons.']];
      bar.push([QUEST_ICON, 'Quest scrolls', 'On the left: each new quest is a scroll. ' + (f.mobile ? 'Tap' : 'Click') + ' it to read the letter; the note beside it says where to go next.']);
      groups.push(group('Your bar and quests', iconRows(bar)));
    }
    const tools = [[ICONS.search, 'Search', 'Find a building or a place and jump to it.']];
    if (f.broom) tools.push([BROOM_ICON, 'Broom', 'Hop on or off the broom: the quick way around campus.']);
    tools.push(
      [ICONS.smile, 'Emotes', 'Wave, dance and say a quick phrase to people nearby.'],
      [ICONS.sheet, 'Character', 'Level, banner and the looks you can wear.'],
      [HUNT_ICONS.bag, 'Bag', 'The things you have found, sets and looks.'],
      [ICONS.map, 'Map', 'The whole campus.'],
      [ICONS.gear, 'Time and weather', 'Change the hour or the weather for yourself.'],
      [HUNT_ICONS.help, 'Help', 'This panel.'],
      [ICONS.info, 'About', 'What this is, credits and privacy.'],
    );
    if (f.photo) tools.push([CAMERA_ICON, 'Photo mode', 'Take a picture of the campus without the buttons. P on a keyboard.']);
    groups.push(group(f.calm ? (f.mmo ? 'All tools (Menu, then All tools)' : 'In the Menu') : 'Buttons', iconRows(tools)));
    if (!f.mmo) groups.push(group('Adventurer look', para('The quick bar at the bottom holds slots 1 to 7 for emotes, phrases and the broom. Tap a person to see their name, level and banner.')));
    panes.screen.replaceChildren(...groups);
  }

  function renderLevels() {
    const g = h('div', 'hp-stack');
    g.append(
      para('You gain experience by exploring. It comes from walking ' + (f.broom ? 'and flying ' : '') + 'around campus, from visiting a building or a landmark for the first time, and from talking to the people you meet' + (f.mmo ? '. Finished quests give experience too.' : '.')),
      para('The bar next to "Lv" fills as you go. When it is full you level up. The character sheet (C on a keyboard, or Character sheet in ' + (f.calm ? (f.mmo ? 'Menu, then All tools' : 'the Menu') : 'the top buttons') + ') shows your level, how much of the campus you have seen, and your banner.'),
      para('Your banner is the colour other players see next to your name. You pick one the first time you play and can change it on the character sheet.'),
    );
    panes.levels.replaceChildren(group('How levels work', g));
  }

  // ---- collecting and the bag
  const collect = h('div', 'hp-stack');
  panes.collect.append(group('Things to find', collect));
  function renderCollect() {
    collect.textContent = '';
    const common = KINDS.filter((k) => k.tier === 'common').length, rare = KINDS.filter((k) => k.tier === 'rare').length;
    collect.append(
      para('Small things lie around campus: leaves, pebbles, paper cranes and stranger finds. Each has a soft glow, easy to spot by day and after dark. Walk into one to pick it up. There is nothing to press.'),
      para(`Common finds (${common} kinds) come back every day. Rare ones (${rare} kinds) come back every Monday and take some looking. Some places hold set pieces: five per set, each found once. Everybody collects from the first minute, as a guest or signed in.`),
      group('Sets', para(`A set is five pieces from one part of campus. Finish one and you open a look: a colourway, a scarf colour for your broom or a trim for your banner. Wear what you have opened from the character sheet. Find all five sets and one of each rare kind to open one more.`), 'hp-sub'),
      group('The bag', para('Open it with I or the bag button. It shows what you hold, how many, and the place where you found each one. Sets show how far along you are; the pieces you have not found yet are dark shapes, and each set tells you only the part of campus it belongs to.'), 'hp-sub'),
      group('Points', rows([
        ['Common find', '1 point'], ['Rare find', '5 points'], ['Set piece', SET_PIECE_POINTS + ' points'], ['A finished set', '+' + SET_BONUS + ' points'], ['Everything', '+' + EVERYTHING_BONUS + ' points'],
      ]), 'hp-sub'),
    );
    const hu = huntOf(api), season = hu ? seasonOf(api) : null;
    const note = season
      ? 'Points count in the standing only for signed-in players. A guest keeps everything found; the bag moves into the account at sign-in. The standing is in the bag.'
      : 'A guest keeps everything found. If you sign in later, the bag moves into your account.';
    collect.append(para(note, 'hp-p hp-dim'));
  }

  // ---- the broom (only while it is on)
  function renderRiding() {
    if (!f.broom) { panes.riding.replaceChildren(); return; }
    const good = h('div', 'hp-stack');
    good.append(
      para('The broom is the quick way around campus, and you earn experience for the distance you fly.'),
      para('Land to pick up things from the ground and to find new buildings and landmarks: both happen on foot.'),
      para((f.snow ? 'Snowballs cannot be thrown from the broom, and you' : 'You') + ' cannot talk to people while you fly.'),
      para('Other players see you on your broom.'),
    );
    panes.riding.replaceChildren(
      group('Getting around', dataRows([
        [keys('T'), 'Get on the broom, press again to get off', 'On a phone: the Broom button. You can get on from the ground, walking or running.'],
        [keys('W A S D'), 'Steer'],
        [keys('Space'), 'Climb', 'On a phone: hold the Climb button.'],
        [keys('Ctrl'), 'Dive', 'X dives too. Let go of Ctrl before you press W: Ctrl and W together close the browser tab. On a phone: hold the Dive button.'],
        [keys('Shift'), 'Dash', 'On a phone: the Run button, which says Dash while you fly.'],
      ])),
      group('Good to know', good),
    );
  }

  function render() {
    f = helpFeatures(api, { root: body.closest('.unr-ui') });
    const k = JSON.stringify(f);
    if (k === fKey) return;
    fKey = k;
    const on = new Set(helpTabs(f).map(([id]) => id));
    for (const [id] of ALL_TABS) tabBtns[id].hidden = !on.has(id);
    renderControls(); renderScreen(); renderLevels(); renderRiding();
    if (!on.has(cur)) show('controls');
  }

  function show(id) {
    if (!panes[id] || tabBtns[id].hidden) id = ALL_TABS[0][0];
    cur = id;
    for (const [tid] of ALL_TABS) { panes[tid].classList.toggle('is-on', tid === id); tabBtns[tid].setAttribute('aria-selected', String(tid === id)); }
    body.scrollTop = 0;
    syncMore();
    if (onTab) onTab(id);
  }
  render(); renderCollect();
  show('controls');
  return { show, refresh() { render(); renderCollect(); syncMore(); }, sync: syncMore, nav, features: () => f };
}

/** Where a scroll key takes the Help body: its new scrollTop, or null for any other key. `top` is the scrollTop now,
 *  `page` the body's height, `max` the furthest it scrolls. Pure. */
export function helpScrollTop(key, { top = 0, page = 0, max = 0 } = {}) {
  const step = Math.round(page * 0.9);
  const to = key === 'ArrowDown' ? top + 40 : key === 'ArrowUp' ? top - 40 : key === 'PageDown' ? top + step : key === 'PageUp' ? top - step : key === 'Home' ? 0 : key === 'End' ? max : null;
  return to == null ? null : Math.max(0, Math.min(max, to));
}

export function createHelpModal(api, onChange) {
  const modal = createModal('Help', 'modal-help', onChange);
  modal.body.classList.add('allow-scroll'); // the body scrolls under the title and the tabs (src/ui/ui.css)
  const view = fillHelp(modal.body, api);
  modal.head.append(view.nav); // tabs ride in the sticky head
  // Only the body scrolls, and the title and the tabs are outside it: with the focus on a tab or on the close button
  // (or nowhere) the browser has nothing to scroll for an arrow key. So the body is a tab stop (the browser then
  // scrolls it itself), and the scroll keys move it wherever else the focus is in the panel. Heard on window in the
  // capture phase: while a panel is open the HUD stops keys before they reach the panel (src/ui/hud.js).
  modal.body.tabIndex = 0;
  window.addEventListener('keydown', (e) => {
    if (!modal.isOpen || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const a = document.activeElement, b = modal.body;
    if (a && a !== document.body && !modal.el.contains(a)) return; // the focus is somewhere else (a field)
    if (a && b.contains(a)) return; // on the body or inside it: the browser scrolls
    const to = helpScrollTop(e.key, { top: b.scrollTop, page: b.clientHeight, max: b.scrollHeight - b.clientHeight });
    if (to == null) return;
    e.preventDefault(); b.scrollTop = to;
  }, true);
  const open0 = modal.open;
  return {
    el: modal.el,
    get isOpen() { return modal.isOpen; },
    open(tab) { markHelpSeen(); view.refresh(); view.show(tab || 'controls'); open0(); view.sync(); }, // sync again once it is drawn: the cue needs sizes
    close() { modal.close(); },
    refresh() { view.refresh(); },
    toggle() { if (modal.isOpen) modal.close(); else this.open(); },
  };
}

/**
 * The first-visit hint's time on screen (issues #164 and #179). The HUD may keep the hint out while it has no room for it
 * (src/ui/calm/hud.js sets `is-noroom`: on a phone while the campus streams, the corner can be full); while it is kept
 * out it is not counted as seen and its 14 s do not run. `block(true|false)` says whether it is kept out now (it starts
 * kept out until told otherwise); the first `block(false)` calls `onSeen`, and `onEnd` follows once it has been free for
 * `ms` in all (a pause keeps what is left). `stop()` ends it and clears its timer. Pure apart from the timers it is
 * given.
 */
export function helpCountdown({ ms = 14000, onSeen, onEnd, setTimer = (f, t) => setTimeout(f, t), clearTimer = (t) => clearTimeout(t), now = () => Date.now() } = {}) {
  let left = ms, from = 0, timer = null, blocked = true, seen = false, over = false;
  return {
    block(b) {
      b = !!b;
      if (over || b === blocked) return;
      blocked = b;
      if (b) { if (timer !== null) { clearTimer(timer); timer = null; left = Math.max(0, left - (now() - from)); } return; }
      if (!seen) { seen = true; if (onSeen) onSeen(); }
      from = now();
      timer = setTimer(() => { timer = null; over = true; if (onEnd) onEnd(); }, left);
    },
    stop() { over = true; if (timer !== null) clearTimer(timer); timer = null; },
    get seen() { return seen; },
    get over() { return over; },
  };
}

/**
 * First visit only: a small, non-blocking hint ("Press H for help", a Help chip on phones). It never takes a key and goes away on its own.
 * `ready()` says whether it may show now (no panel open); it is tried every second for a minute. While the HUD keeps it
 * out for want of room (`is-noroom`), it is not marked seen and its 14 s wait (helpCountdown).
 */
export function createHelpHint(api, { onOpen, ready }) {
  const el = h('button', 'help-hint'); el.type = 'button'; el.hidden = true;
  if (api.isMobile) { el.classList.add('is-chip'); el.innerHTML = HUNT_ICONS.help + '<span>Help</span>'; el.setAttribute('aria-label', 'Help'); }
  else { el.append(h('span', null, 'Press '), kbd('H'), h('span', null, ' for help')); el.setAttribute('aria-label', 'Press H for help'); }
  let timer = 0, tries = 0, shown = false, done = helpSeen(), count = null, mo = null;
  const hide = () => { el.classList.remove('show'); setTimeout(() => { el.hidden = true; }, 350); };
  const quiet = () => { if (count) count.stop(); if (mo) mo.disconnect(); mo = null; };
  function finish() { clearTimeout(timer); quiet(); done = true; markHelpSeen(); if (shown) hide(); }
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  el.addEventListener('click', () => { finish(); if (onOpen) onOpen(); });
  function tick() {
    if (done) return;
    if (!ready || ready()) {
      shown = true; el.hidden = false; void el.offsetWidth; el.classList.add('show');
      // seen (once) and its 14 s begun only while the HUD has room for it: read once the HUD has placed it (its own
      // observer of `hidden` runs first, in this same microtask checkpoint), then on each change of its classes
      count = helpCountdown({ onSeen: markHelpSeen, onEnd: () => { quiet(); done = true; hide(); } });
      const sync = () => { if (count) count.block(el.classList.contains('is-noroom') || el.classList.contains('is-plate-under')); };
      if (typeof MutationObserver === 'function') { mo = new MutationObserver(sync); mo.observe(el, { attributes: true, attributeFilter: ['class'] }); }
      if (typeof queueMicrotask === 'function') queueMicrotask(sync); else Promise.resolve().then(sync);
      return;
    }
    if (++tries < 90) timer = setTimeout(tick, 1000);
  }
  return {
    el,
    start() { if (done || shown) return; clearTimeout(timer); timer = setTimeout(tick, 1800); },
    dismiss() { if (!done) finish(); },
    get active() { return shown && !done; },
  };
}
