// MMO windows: one frame component and every window of cut one (system, character, quests, options, blocked people,
// help, quest letter, profile, simulated whisper, duel), the person menu and the invite toast. Plain DOM, own CSS
// (mmo.css), drawn in this game's style. All text here is this game's own.
import { h } from '../ui/util.js';
import { addBadge } from '../ui/social/verified.js';

export const SVG = {
  scroll: '<svg viewBox="0 0 32 32" aria-hidden="true"><path class="sc-paper" d="M8 6h15a3 3 0 0 1 3 3v15H11a3 3 0 0 1-3-3z"/><path class="sc-roll" d="M6 5.5a2.5 2.5 0 0 1 5 0V21a3 3 0 0 0 3 3h12a2.5 2.5 0 0 1-2.5 2.5H11A5 5 0 0 1 6 21.5z"/><path class="sc-line" d="M14 11h8M14 14.5h8M14 18h5"/><circle class="sc-seal" cx="23" cy="21.5" r="2.6"/></svg>',
  snow: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7.5" fill="currentColor" opacity=".9"/><path d="M8 10.5a4.5 4.5 0 0 1 4-3.2" stroke="#fff" stroke-width="1.6" fill="none" stroke-linecap="round" opacity=".8"/></svg>',
  wave: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V12M11 11V5a1.5 1.5 0 0 1 3 0v6M14 11V6.5a1.5 1.5 0 0 1 3 0V14a6 6 0 0 1-6 6h-.5a5.5 5.5 0 0 1-4.6-2.5L4.3 15a1.5 1.5 0 0 1 2.5-1.7L8 15"/></svg>',
  bike: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="16" r="3.5"/><circle cx="18" cy="16" r="3.5"/><path d="M6 16l4-7h5l3 7M10 9l2 7h-6M14 6h2.5"/></svg>',
  broom: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 4L10.5 13.5"/><path d="M10.5 13.5l-3 .5-4 6.5 6.5-4 .5-3z"/><path d="M5.5 17.5l2-2"/></svg>',
  person: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="3.6"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></svg>',
  bag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M5 8h14l-1 12H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>',
  inventory: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2"/></svg>',
  quests: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4h10a2 2 0 0 1 2 2v13H8a2 2 0 0 1-2-2z"/><path d="M4 5a2 2 0 0 1 4 0v12a2 2 0 0 0 2 2h9a2 2 0 0 1-2 2H8a4 4 0 0 1-4-4z"/><path d="M10.5 9h5M10.5 12h5"/></svg>',
  map: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 6.5l5.5-2 6 2 5.5-2v13l-5.5 2-6-2-5.5 2z"/><path d="M9 4.5v13M15 6.5v13"/></svg>',
  classes: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 9L12 4.5 21.5 9 12 13.5z"/><path d="M6.5 11v4.5c0 1.4 2.5 3 5.5 3s5.5-1.6 5.5-3V11"/><path d="M21.5 9v5"/></svg>',
  system: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4.5 7h15M4.5 12h15M4.5 17h15"/></svg>',
  camera: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8.2h3l1.6-2.4h6.8L17 8.2h3A1.6 1.6 0 0 1 21.6 9.8v7.6A1.6 1.6 0 0 1 20 19H4a1.6 1.6 0 0 1-1.6-1.6V9.8A1.6 1.6 0 0 1 4 8.2z"/><circle cx="12" cy="13.2" r="3.4"/></svg>',
  broomAction: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 3.5 11.2 12.8"/><path d="M9.6 11.2 12.8 14.4"/><path d="M11 13c-1.8-.3-3.6.3-5.2 1.8L3.4 19.6l4.8-2.4c1.5-1.6 2.1-3.4 1.8-5.2Z"/><path d="M5.6 17.8 8 15.4"/></svg>',
  snowball: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10.5" cy="13.2" r="6.8" fill="currentColor" fill-opacity=".22"/><path d="M10.5 9.4v7.6M7.2 11.3l6.6 3.8M13.8 11.3l-6.6 3.8"/><path d="M17.5 6.5l2.8-2.4M18.8 10.2l2.4-.9" stroke-width="1.6" opacity=".85"/></svg>',
  chevDown: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9.5l6 6 6-6"/></svg>',
  chevUp: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 14.5l6-6 6 6"/></svg>',
};

export function btn(label, onClick, cls = '') {
  const b = h('button', cls, label); b.type = 'button';
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

// A window frame: carved/glass frame (theme), title, × and a body. Returns { el, body, title }.
export function frame(id, title, { wide = false, parchment = false, onClose } = {}) {
  const el = h('section', 'mmo-win' + (wide ? ' is-wide' : '') + (parchment ? ' is-parchment' : ''));
  el.dataset.win = id;
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', title);
  const head = h('header', 'mmo-win-head');
  const t = h('h2', 'mmo-win-title', title);
  const x = btn('×', () => onClose?.(), 'mmo-x'); x.setAttribute('aria-label', 'Close ' + title);
  head.append(t, x);
  const body = h('div', 'mmo-win-body allow-scroll');
  el.append(head, body);
  return { el, body, title: t };
}

export function bar(value, max, cls = '') {
  const b = h('div', 'mmo-bar ' + cls);
  const f = h('i'); f.style.width = Math.max(0, Math.min(100, max ? (value / max) * 100 : 0)).toFixed(1) + '%';
  b.append(f);
  return b;
}

export function row(label, value) {
  const r = h('div', 'mmo-kv');
  r.append(h('span', '', label), h('strong', '', String(value)));
  return r;
}

// The person menu at the pointer. rows: menuRows() output. Returns the element (already positioned).
export function personMenu(person, rows, x, y, onPick) {
  const el = h('div', 'mmo-pmenu');
  el.setAttribute('role', 'menu'); el.setAttribute('aria-label', person.name);
  const head = h('div', 'mmo-pmenu-head');
  const nameEl = h('strong', '', person.name);
  head.append(h('span', 'mmo-lv', 'Lv ' + (person.level ?? 1)), nameEl);
  addBadge(nameEl, person.raw); // UNR verified (a player's link entry; NPCs never)
  if (person.role) head.append(h('small', '', person.role));
  el.append(head);
  for (const r of rows) {
    const b = btn(r.label, null, 'mmo-pmenu-row' + (r.enabled === true ? '' : ' is-off') + (r.id === 'block' || r.id === 'report' ? ' is-warn' : ''));
    b.setAttribute('role', 'menuitem');
    b.dataset.row = r.id;
    if (r.enabled !== true) { b.setAttribute('aria-disabled', 'true'); b.title = r.enabled; }
    b.addEventListener('click', () => onPick(r, b));
    el.append(b);
    if (r.enabled !== true) { const why = h('div', 'mmo-pmenu-why', r.enabled); why.dataset.why = r.id; why.hidden = true; el.append(why); }
  }
  el.style.left = x + 'px'; el.style.top = y + 'px';
  return el;
}
// keep the menu inside the screen (after it is in the DOM and has a size)
export function clampToView(el, x, y, pad = 8) {
  const r = el.getBoundingClientRect();
  const W = innerWidth, H = (window.visualViewport?.height || innerHeight);
  el.style.left = Math.max(pad, Math.min(x, W - r.width - pad)) + 'px';
  el.style.top = Math.max(pad, Math.min(y, H - r.height - pad)) + 'px';
}

// An incoming invite: name, what, Accept / Decline, a countdown bar.
export function inviteToast({ name, level, what }, onAnswer, seconds = 30) {
  const el = h('div', 'mmo-invite');
  el.setAttribute('role', 'alertdialog'); el.setAttribute('aria-label', what + ' from ' + name);
  const t = h('div', 'mmo-invite-t');
  t.append(h('span', 'mmo-lv', 'Lv ' + level), h('strong', '', name));
  const s = h('div', 'mmo-invite-s', what);
  const acts = h('div', 'mmo-invite-acts');
  acts.append(btn('Accept', () => onAnswer(true), 'mmo-ok'), btn('Decline', () => onAnswer(false)));
  const timer = h('div', 'mmo-invite-timer'); const f = h('i'); f.style.animationDuration = seconds + 's'; timer.append(f);
  el.append(t, s, acts, timer);
  return el;
}

// The quest letter: parchment, who asks, what to do, the reward, and Show on map.
export function questLetter(q, {
  done = false, placeKnown = true, distance = null, collect = null, huntStatus = 'on',
  canSignIn = false, action = null, onShowMap = null, onStartScreen = null, note = null,
  chapterRunning = false, bellMissed = false, onActivateChapter = null, onRetryBell = null,
} = {}) {
  const box = h('div', 'mmo-letter');
  const from = h('div', 'mmo-letter-from');
  from.append(h('strong', '', q.giver), h('span', '', q.role ? ' · ' + q.role : ''));
  box.append(from, h('h3', 'mmo-letter-title', q.title), h('p', 'mmo-letter-ask', q.ask));
  if (q.steps) {
    const ul = h('ul', 'mmo-steps');
    for (const s of q.steps) { const li = h('li', s.done ? 'is-done' : '', s.label); ul.append(li); }
    box.append(ul);
  }
  if (q.fact) box.append(h('p', 'mmo-letter-fact', q.fact));
  const meta = h('div', 'mmo-letter-meta');
  if (q.kind === 'collect') {
    const have = done ? q.count : (collect ? collect.have : 0);
    meta.append(row('Collected', `${have} of ${q.count}`));
  }
  const objAction = action || q.action || null;
  if (objAction && !q.area) {
    const distText = !done && Number.isFinite(distance) ? ' · ' + Math.round(distance) + '\u00A0m' : '';
    meta.append(row('Objective', objAction + (placeKnown ? distText : ' (not on this map)')));
  } else if (q.place) {
    const distText = !done && !q.area && Number.isFinite(distance) ? ' · ' + Math.round(distance) + ' m' : '';
    meta.append(row(q.area ? 'Search area' : 'Go to', (q.placeLabel || q.place) + (placeKnown ? distText : ' (not on this map)')));
  }
  meta.append(row(q.kind === 'collect' ? 'XP' : 'Reward', q.xp ? q.xp + ' XP' : 'Chapter progress'));
  box.append(meta);
  const acts = h('div', 'mmo-letter-acts');
  if (!done && q.kind === 'year' && !chapterRunning && onActivateChapter) {
    const month = q.month || 'chapter';
    acts.append(btn(q.started ? `Continue ${month}` : `Start ${month}`, onActivateChapter, 'mmo-ok mmo-start-chapter'));
  }
  if (!done && q.kind === 'year' && chapterRunning && bellMissed && onRetryBell) {
    acts.append(btn('Retry from hall', onRetryBell, 'mmo-ok mmo-retry-bell'));
  }
  if (!done && onShowMap && placeKnown) acts.append(btn('Show on map', onShowMap, 'mmo-ok mmo-showmap'));
  if (done) acts.append(h('span', 'mmo-note', 'Finished.'));
  else if (note) acts.append(h('span', 'mmo-note', note)); // the caller knows better (a quest waiting for its giver)
  else if (q.kind === 'year' && !chapterRunning && onActivateChapter) {
    acts.append(h('span', 'mmo-note', q.started
      ? 'Continue this chapter right here on campus to light up the world beacon and track your stops.'
      : 'Start this chapter right here on campus — no start screen needed.'));
  } else if (q.kind === 'year' && !q.started) {
    if (onStartScreen) acts.append(btn('Start screen', onStartScreen));
    acts.append(h('span', 'mmo-note', 'Start this chapter from the start screen.'));
  } else if (q.kind === 'year') {
    acts.append(h('span', 'mmo-note', bellMissed
      ? 'The first bell rang! Retry from your hall to start a fresh run on foot.'
      : 'Active chapter. Follow the beacon and map guide to your current stop.'));
  } else if (q.kind === 'collect') {
    const note = huntStatus === 'pending'
      ? 'Connecting to the campus server. Once connected, search the marked campus area on foot to pick up finds.'
      : huntStatus === 'off'
        ? 'Campus finds are unavailable offline or when the campus hunt is off.'
        : canSignIn
          ? 'Search the marked campus area on foot (land if on a broom). On busy campus Wi-Fi, sign in if finds do not appear.'
          : 'Search the marked campus area, land if on a broom, and walk into finds to pick them up.';
    acts.append(h('span', 'mmo-note', note));
  } else {
    acts.append(h('span', 'mmo-note', 'Current quest. Follow the map guide to finish it.'));
  }
  box.append(acts);
  return box;
}
