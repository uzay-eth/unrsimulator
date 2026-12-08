// Wave 3 MENU lane (VITE_MENU_ESC=1): switch, pure models for the Esc menu and slim Level/XP strip,
// Esc-menu Help rows, and the Character page seam for YEAR (college / department / credits).
// Pure (no top-level DOM access) so node --test can exercise every branch directly.
import { andList, cap, personMenuWords, photoTouchPath } from '../ui/help-rows.js';
import { GITHUB_REPO_URL } from '../../shared/links.js';

/** Build switch (off by default). Enable at build time with VITE_MENU_ESC=1. */
export const MENU_ESC_ENV = import.meta.env?.VITE_MENU_ESC === '1';

/**
 * Pure model for the always-visible slim Level + XP strip (classic MMO style).
 */
export function xpStripModel(progress = null) {
  const lvRaw = Number(progress?.level);
  const level = Number.isFinite(lvRaw) && lvRaw >= 1 ? Math.floor(lvRaw) : 1;
  const xpRaw = Number(progress?.xp);
  const xp = Number.isFinite(xpRaw) && xpRaw >= 0 ? Math.floor(xpRaw) : 0;
  const nextRaw = Number(progress?.xpToNext);
  const xpToNext = Number.isFinite(nextRaw) && nextRaw > 0 ? Math.floor(nextRaw) : 60;
  const pct = Math.max(0, Math.min(100, (xp / xpToNext) * 100));
  return {
    level,
    xp,
    xpToNext,
    pct: Number(pct.toFixed(1)),
    valText: `${xp} / ${xpToNext}`,
    ariaLabel: `Level ${level}, ${xp} of ${xpToNext} XP. Open Character`,
  };
}

/**
 * Pure item list for the Esc menu (System window under VITE_MENU_ESC=1).
 * Group 'primary' = Resume; 'windows' = the bottom-bar windows moved into Esc (2×2 grid);
 * 'system' = Options, Blocked people, Help, All tools (when calm Menu exists); 'leave' = Back to start screen.
 */
export function escMenuItems({ hasBag = false, hasMap = true, hasAllTools = false } = {}) {
  const items = [
    { id: 'resume', label: 'Resume', group: 'primary', key: 'Esc' },
    { id: 'character', label: 'Character', group: 'windows', icon: 'person', key: 'C', enabled: true },
    { id: 'bag', label: 'Bag', group: 'windows', icon: 'bag', key: 'I', enabled: !!hasBag, offMsg: 'The bag opens while a treasure hunt is on.' },
    { id: 'quests', label: 'Quests', group: 'windows', icon: 'quests', key: 'J', enabled: true },
    { id: 'map', label: 'Map', group: 'windows', icon: 'map', key: 'M', enabled: !!hasMap, offMsg: 'The map is not available.' },
    { id: 'inventory', label: 'Inventory', group: 'windows', icon: 'inventory', enabled: false, placeholder: true, slot: 'econ-inventory' },
    { id: 'options', label: 'Options', group: 'system' },
    { id: 'blocked', label: 'Blocked people', group: 'system' },
    { id: 'help', label: 'Help', group: 'system', key: 'H' },
  ];
  if (hasAllTools) items.push({ id: 'tools', label: 'All tools', group: 'system' });
  items.push({ id: 'source', label: 'Source code (GitHub)', group: 'system', href: GITHUB_REPO_URL });
  items.push({ id: 'leave', label: 'Back to the start screen', group: 'leave' });
  return items;
}

/**
 * The Esc menu with ECON on (VITE_ECON=1 and the server's ECON active): the Bag entry opens the ECON inventory (the
 * Bag button and the I key do too: src/ui/hud.js openBag), so the empty Inventory placeholder goes and one entry is
 * left. In its place, while a treasure hunt is on (hunt: src/ui/huntutil.js huntActive), Collection: the hunt's own
 * window (Things, Sets, Looks and its Standing), whose way in was the Bag's Finds tab before the Bag became ECON's one
 * grid. No key. src/mmo/index.js calls this only inside its VITE_ECON fold, so a build with ECON off carries none of it.
 */
export function escMenuEconItems(items, { hunt = false } = {}) {
  const out = [];
  for (const it of items) {
    if (it.id === 'inventory' && it.placeholder) {
      if (hunt) out.push({ id: 'collection', label: 'Collection', group: 'windows', icon: 'inventory', enabled: true });
      continue;
    }
    out.push(it);
  }
  return out;
}

/** Build one row element for a group === 'system' item in the Esc menu (button or external link). */
export function buildEscSystemRow(it, { run, btn, h, externalLink }) {
  if (it.href) {
    const a = externalLink(it.label, it.href, 'mmo-sysbtn mmo-syslink');
    a.dataset.item = it.id;
    return a;
  }
  // Keep exact plain text for 'All tools' so keyboard QA selectors stay compatible
  const b = btn(it.key ? '' : it.label, run?.[it.id], 'mmo-sysbtn');
  b.dataset.item = it.id;
  if (it.key) b.append(h('span', 'mmo-syslbl', it.label), h('kbd', 'mmo-syskbd', it.key));
  return b;
}

/**
 * System window Help rows when VITE_MENU_ESC=1 is active: matches the Esc menu and direct keys (no 1–4 bar).
 */
export function escMenuHelpRows(f = {}) {
  const menu = cap(andList([...personMenuWords(f), 'report']));
  if (f.mobile) {
    const r = [
      ['Menu button', 'Character, Bag, Quests, Map, Options, Help and All tools'],
      ['Press and hold a person', menu],
      ['Quest scrolls on the left', 'Current quest. Tap one to read the letter'],
      ['Emote button', 'Emotes and quick phrases'],
    ];
    if (f.snow) r.push(['Scoop and Throw buttons', 'Hold Scoop by snow to pack snowballs; hold Throw to aim, let go to throw']);
    if (f.broom) r.push(['Broom button', 'Hop on or off; while you fly, hold Climb or Dive']);
    if (f.photo) r.push(['Photo mode', photoTouchPath({ ...f, calm: f.calm ?? true, mmo: f.mmo ?? true })]);
    return r;
  }
  const r = [
    ['Esc', 'Close one open layer at a time, or open this menu (Character, Bag, Quests, Map, Options)'],
    ['C / I / J / M', 'Open Character, Bag, Quests or Map directly'],
    ['Click a person', menu + ' (left or right click)'],
    ['Click the ground', 'Walk there'],
    ['Right mouse button, held', 'Turn the camera'],
  ];
  if (f.snow) r.push(['Ctrl', f.broom ? 'Scoop snow; dive on the broom' : 'Scoop snow'], ['F', 'Aim and throw a snowball']);
  else if (f.broom) r.push(['Ctrl', 'Dive on the broom']);
  if (f.broom) r.push(['T', 'Broom on or off']);
  if (f.photo) r.push(['P', 'Photo mode']);
  r.push(['G', 'Emotes and quick phrases'], ['H', 'All controls and help']);
  return r;
}

/**
 * Normalize plain academic data provided by YEAR via api.characterSheetSlot.getData().
 * Returns null when nothing meaningful is provided (keeps the Character page slot hidden without fake data).
 */
export function normalizeYearSheetData(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : null);
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.floor(Number(v)) : null);
  const standing = str(raw.standing ?? raw.classYear ?? raw.year);
  const college = str(raw.college);
  const department = str(raw.department ?? raw.major);
  const credits = num(raw.credits);
  const creditsToNext = num(raw.creditsToNext ?? raw.creditsNext ?? raw.nextCredits);
  const nextStanding = str(raw.nextStanding ?? raw.nextYear);
  const note = str(raw.note);
  if (!standing && !college && !department && credits === null && !note) return null;
  return { standing, college, department, credits, creditsToNext, nextStanding, note };
}

/**
 * Populate the YEAR character-sheet slot inside the Character window.
 * Supports:
 *   1. api.characterSheetSlot — a function (container, ctx) => cleanup?, or { render(container, ctx) }, or { getData() }
 *   2. sections — array/iterable of { id, order, render(container, ctx) } registered via api.mmo.character.registerSection
 * Errors from external renderers are caught and logged so the Character window never breaks.
 * Returns { hasContent, cleanup() }.
 */
export function fillCharacterSlot(container, { api = null, sections = [], ctx = {}, h, bar, row } = {}) {
  const cleanups = [];
  const runCleanup = () => {
    for (const fn of cleanups.splice(0)) {
      try { fn(); } catch (e) { console.error('[mmo] character slot cleanup', e); }
    }
  };
  if (!container) return { hasContent: false, cleanup: runCleanup };
  container.replaceChildren();

  const renderData = (raw) => {
    const d = normalizeYearSheetData(raw);
    if (!d) return false;
    const card = h('div', 'mmo-year-sheet');
    const head = h('div', 'mmo-year-head');
    head.append(h('span', 'mmo-year-k', 'Academic record'));
    if (d.standing) head.append(h('strong', 'mmo-year-standing', d.standing));
    card.append(head);
    const grid = h('div', 'mmo-grid');
    if (d.college) grid.append(row('College', d.college));
    if (d.department) grid.append(row('Department', d.department));
    else if (d.standing || d.college || d.credits !== null) grid.append(row('Department', 'Undeclared'));
    if (d.credits !== null) {
      const crLabel = d.creditsToNext !== null && d.creditsToNext > 0
        ? `${d.credits} / ${d.creditsToNext}`
        : String(d.credits);
      grid.append(row('Credits', crLabel));
    }
    if (grid.childNodes.length) card.append(grid);
    if (d.credits !== null && d.creditsToNext !== null && d.creditsToNext > 0) {
      card.append(bar(d.credits, d.creditsToNext, 'is-credits'));
      if (d.nextStanding) {
        const rem = Math.max(0, d.creditsToNext - d.credits);
        card.append(h('div', 'mmo-small', rem > 0 ? `${rem} credits to ${d.nextStanding}` : `${d.nextStanding} standing reached`));
      }
    }
    if (d.note) card.append(h('p', 'mmo-small', d.note));
    container.append(card);
    return true;
  };

  // 1. Collect post-install registered sections (ordered ascending by `order`, default 50)
  const ordered = [...(sections || [])]
    .filter((s) => s && typeof s.render === 'function')
    .sort((a, b) => (Number(a.order) || 50) - (Number(b.order) || 50));

  // 2. Pre-install provider on api (YEAR runs before MMO in src/main.js).
  // Deduplicate when YEAR provides both api.characterSheetSlot AND registerSection({ id: 'year-academics' }):
  // registered sections win so the academic record never renders twice.
  const slot = api?.characterSheetSlot;
  const slotAlreadyRegistered = !!slot && ordered.some((s) => (
    s.id === 'year-academics'
    || s.render === slot
    || (typeof slot === 'object' && slot.render && s.render === slot.render)
    || (typeof slot === 'object' && slot.id && s.id === slot.id)
  ));

  if (!slotAlreadyRegistered) {
    if (typeof slot === 'function') {
      try {
        const c = slot(container, ctx);
        if (typeof c === 'function') cleanups.push(c);
      } catch (e) { console.error('[mmo] characterSheetSlot', e); }
    } else if (slot && typeof slot === 'object') {
      if (typeof slot.render === 'function') {
        try {
          const c = slot.render(container, ctx);
          if (typeof c === 'function') cleanups.push(c);
        } catch (e) { console.error('[mmo] characterSheetSlot.render', e); }
      } else if (typeof slot.getData === 'function') {
        try { renderData(slot.getData(ctx)); } catch (e) { console.error('[mmo] characterSheetSlot.getData', e); }
      } else {
        renderData(slot);
      }
    }
  }

  for (const sec of ordered) {
    const wrap = h('div', 'mmo-char-sec');
    if (sec.id) wrap.dataset.section = String(sec.id);
    try {
      const c = sec.render(wrap, ctx);
      if (typeof c === 'function') cleanups.push(c);
      if (wrap.childNodes.length > 0) container.append(wrap);
    } catch (e) {
      console.error('[mmo] character section', sec.id, e);
    }
  }

  const hasContent = container.childNodes.length > 0;
  container.hidden = !hasContent;
  return { hasContent, cleanup: runCleanup };
}

function setDd(dd, title, note, h) {
  const curText = (dd.textContent || '').replace(/\s+/g, ' ').trim();
  const wantText = (note ? `${title}${note}` : title).replace(/\s+/g, ' ').trim();
  if (curText === wantText && (!note || !!dd.querySelector?.('.hp-note'))) return false;
  dd.replaceChildren(document.createTextNode(title));
  if (note) dd.append(h('span', 'hp-note', note));
  return true;
}

function setText(el, next) {
  if (!el || el.textContent === next) return false;
  el.textContent = next;
  return true;
}

function removeNode(node) {
  if (!node) return;
  if (typeof node.remove === 'function') { node.remove(); return; }
  const p = node.parentNode;
  if (!p) return;
  if (typeof p.removeChild === 'function') { p.removeChild(node); return; }
  const i = p.childNodes?.indexOf?.(node);
  if (i >= 0) { p.childNodes.splice(i, 1); node.parentNode = null; }
}

function dlPairs(dl) {
  const out = [];
  if (!dl) return out;
  const kids = [...(dl.children || dl.childNodes || [])];
  for (let i = 0; i < kids.length - 1; i++) {
    if (kids[i].tagName === 'DT' && kids[i + 1].tagName === 'DD') {
      out.push([kids[i], kids[i + 1]]);
      i++;
    }
  }
  return out;
}

/**
 * Align the live Help modal (key H, src/ui/help.js) with VITE_MENU_ESC=1 without editing shared src/ui/help* files.
 * Removes legacy Quick slots / 1–4 action bar rows, aligns C Character, Esc menu, touch menu, The screen (slim Level bar),
 * and Levels tab copy. Safe and idempotent on every refresh.
 */
export function patchHelpModalForMenuEsc(helpEl, f = {}, h) {
  if (!helpEl || typeof helpEl.querySelector !== 'function') return false;
  let changed = false;

  // 1. Controls -> Keyboard & mouse
  const kbDl = helpEl.querySelector('.hp-g-kb .hp-rows');
  for (const [dt, dd] of dlPairs(kbDl)) {
    const dtTxt = (dt.textContent || '').replace(/\s+/g, ' ').trim();
    const ddTxt = (dd.textContent || '').replace(/\s+/g, ' ').trim();
    if (/^Quick slots/i.test(ddTxt) || /^Action bar/i.test(ddTxt)) {
      removeNode(dt);
      removeNode(dd);
      changed = true;
    } else if (dtTxt === 'C') {
      if (setDd(dd, 'Character', 'Level, record, and Change look & banner.', h)) changed = true;
    } else if (dtTxt === 'Esc') {
      if (setDd(dd, 'Close a panel or window', 'Closes one layer at a time; with nothing open it opens the Esc menu (Character, Bag, Quests, Map, Options, Help).', h)) changed = true;
    }
  }

  // 2. Controls -> Touch screen
  const touchDl = helpEl.querySelector('.hp-g-touch .hp-rows');
  if (touchDl) {
    for (const [dt, dd] of dlPairs(touchDl)) {
      const dtTxt = (dt.textContent || '').replace(/\s+/g, ' ').trim();
      if (dt.dataset?.menuEsc === 'abar' || dtTxt === 'Action bar (1–4)') {
        removeNode(dt);
        removeNode(dd);
        changed = true;
      } else if (dtTxt === 'Menu button') {
        if (setDd(dd, 'The Esc menu', 'Character, Bag, Quests, Map, Options, Blocked people, Help, and All tools.', h)) changed = true;
      } else if (dtTxt === 'Quest scrolls') {
        const note = dd.querySelector?.('.hp-note');
        if (note && /the Quests button lists them all/.test(note.textContent || '')) {
          if (setText(note, note.textContent.replace('the Quests button lists them all', 'Menu › Quests lists them all'))) changed = true;
        }
      }
    }
  }

  // 3. The screen tab
  const screenPane = helpEl.querySelector('[data-pane="screen"]');
  if (screenPane) {
    for (const dl of screenPane.querySelectorAll('.hp-rows')) {
      for (const [dt, dd] of dlPairs(dl)) {
        const lbl = dt.querySelector?.('.hp-label');
        const name = (lbl?.textContent || dt.textContent || '').trim();
        if (name === 'Menu') {
          if (setText(dd, 'Opens the Esc menu: Character, Bag, Quests, Map, Options, Blocked people, Help, and All tools.')) changed = true;
        } else if (name === 'Level bar' || name === 'Action bar (1–4)') {
          if (lbl && setText(lbl, 'Level bar')) changed = true;
          const desc = f.mobile
            ? 'Under the clock: a slim level and XP strip (tap it for Character). Character, Bag, Quests, Map and System are in Menu.'
            : 'At the bottom: a slim level and XP strip (click it for Character). Character, Bag, Quests, Map and System are in the Esc menu.';
          if (setText(dd, desc)) changed = true;
        } else if (name === 'Character') {
          if (setText(dd, 'Level, record, banner, and looks you can wear.')) changed = true;
        }
      }
    }
  }

  // 4. Levels tab
  const levelsPane = helpEl.querySelector('[data-pane="levels"]');
  if (levelsPane) {
    for (const p of levelsPane.querySelectorAll('p')) {
      const t = p.textContent || '';
      if (/The bar next to "Lv"/.test(t) || /Character sheet in Menu/.test(t)) {
        if (setText(p, 'Your level and XP bar show in the Esc menu and Character window. The Character window (C on a keyboard, or Esc › Character) shows your level, how much of the campus you have seen, and Change look & banner.')) changed = true;
      }
    }
  }

  return changed;
}

/**
 * Align the About modal's short controls list (src/ui/about.js + src/ui/help-rows.js shortRows) with VITE_MENU_ESC=1.
 */
export function patchAboutModalForMenuEsc(aboutEl) {
  if (!aboutEl || typeof aboutEl.querySelector !== 'function') return false;
  const dl = aboutEl.querySelector('dl');
  if (!dl) return false;
  let changed = false;

  for (const [dt, dd] of dlPairs(dl)) {
    const k = (dt.textContent || '').replace(/\s+/g, ' ').trim();
    if (dt.dataset?.menuEsc === 'abar') {
      removeNode(dt);
      removeNode(dd);
      changed = true;
    } else if (k === 'C') {
      if (setText(dd, 'Character')) changed = true;
    } else if (k === 'Esc') {
      if (setText(dd, 'Close one layer, or open the Esc menu')) changed = true;
    } else if (k === 'Menu button') {
      if (setText(dd, 'The Esc menu: Character, Bag, Quests, Map, Options, Help and All tools')) changed = true;
    }
  }

  return changed;
}

/** Update the legacy HUD level chip title when present under VITE_MENU_ESC=1. */
export function patchLevelChipTitle(hudEl) {
  const chip = hudEl?.querySelector?.('.chip-level');
  if (!chip || typeof chip.title !== 'string') return false;
  if (!chip.title.includes('Character sheet (C)')) return false;
  chip.title = chip.title.replace('Character sheet (C)', 'Character (C)');
  return true;
}
