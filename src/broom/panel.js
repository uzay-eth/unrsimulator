// The Broom Master panel: thin DOM over panel-model.js.
// Built lazily on first open; zero per-frame work while closed; dispose() removes every listener and node.
// No CSS import here so node --test can load this module directly (src/broom/index.js imports ./broom.css).
import { h } from '../ui/util.js';
import { kindIcon } from '../ui/huntart.js';
import {
  WOOD_PALETTE, broomIconSvg, buildPanelModel, stateMode,
} from './panel-model.js';
import { createBroomPicker } from './picker.js';

const LAYER_ID = 'broom-master';
const WAIT_RETRY_MS = 1500;
const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]';

export function createBroomPanel({
  root,
  client,
  layers = null,
  doc = globalThis.document,
  win = globalThis.window,
  setTimer = globalThis.setTimeout,
  clearTimer = globalThis.clearTimeout,
} = {}) {
  let disposed = false;
  let opened = false;
  let built = false;
  let inFlight = false;
  let selectedWood = null;
  let userPickedWood = false;
  let chosenRareKind = null;
  let lastResult = null;
  let resultSeq = 0;
  let paintedResultSeq = -1;
  let showTable = false;
  let waitTimer = null;
  let prevFocus = null;
  let clientOffs = [];

  // DOM refs (built lazily on first open)
  let el = null;
  let walletEl = null;
  let guestPillEl = null;
  let bodyEl = null;
  let liveEl = null;
  let stateCardEl = null;
  let layoutEl = null;
  let benchColEl = null;
  let benchHeadEl = null;
  let benchPerksEl = null;
  let benchWorkEl = null;
  let resultWrapEl = null;
  let tableToggleEl = null;
  let tableWrapEl = null;
  let woodsListEl = null;
  let pickerSectionEl = null;
  let pickerHostEl = null;
  let picker = null;

  function clearWaitTimer() {
    if (waitTimer != null) {
      clearTimer(waitTimer);
      waitTimer = null;
    }
  }

  function syncWaitTimer() {
    const mode = stateMode(client?.cfg, client?.state ?? null);
    if (opened && !disposed && mode === 'wait') {
      if (waitTimer == null) {
        waitTimer = setTimer(() => {
          waitTimer = null;
          if (!opened || disposed) return;
          if (stateMode(client?.cfg, client?.state ?? null) === 'wait') {
            client?.hello?.();
            syncWaitTimer();
          }
        }, WAIT_RETRY_MS);
      }
    } else {
      clearWaitTimer();
    }
  }

  function isVisibleFocusable(node) {
    if (!node || node.disabled || node.hidden) return false;
    if (node.getAttribute?.('tabindex') === '-1') return false;
    if (typeof node.closest === 'function' && node.closest('[hidden]')) return false;
    return true;
  }

  function focusables() {
    if (!el) return [];
    return [...el.querySelectorAll(FOCUSABLE)].filter(isVisibleFocusable);
  }

  function onWinKey(e) {
    if (!opened || disposed) return;
    if (e.key !== 'Escape' || e.repeat || e.defaultPrevented) return;
    e.preventDefault();
    e.stopImmediatePropagation?.();
    e.stopPropagation?.();
    close();
  }

  function onPanelKey(e) {
    if (!opened || disposed) return;
    if (e.key === 'Escape' && !layers && !e.repeat && !e.defaultPrevented) {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key === 'Tab') {
      const list = focusables();
      const active = doc?.activeElement;
      if (!list.length) {
        e.preventDefault();
        el.focus?.();
      } else if (!active || !el.contains(active) || active === el) {
        e.preventDefault();
        (e.shiftKey ? list[list.length - 1] : list[0]).focus();
      } else if (e.shiftKey && active === list[0]) {
        e.preventDefault();
        list[list.length - 1].focus();
      } else if (!e.shiftKey && active === list[list.length - 1]) {
        e.preventDefault();
        list[0].focus();
      }
    }
    e.stopPropagation();
  }

  function stopBubble(e) {
    e.stopPropagation();
  }

  function ensureDom() {
    if (built) return;
    built = true;

    el = h('section', 'broom-panel');
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'broom-panel-title');
    el.tabIndex = -1;

    const head = h('header', 'broom-head');
    const titleGroup = h('div', 'broom-title-group');
    const titleEl = h('h2', 'broom-title', 'Broom Master');
    titleEl.id = 'broom-panel-title';
    const subEl = h('span', 'broom-sub', 'Quad Workbench');
    guestPillEl = h('span', 'broom-pill broom-guest-pill', 'Read-only');
    guestPillEl.hidden = true;
    titleGroup.append(titleEl, subEl, guestPillEl);

    walletEl = h('span', 'broom-wallet');
    walletEl.hidden = true;

    const closeBtn = h('button', 'broom-close', '×');
    closeBtn.type = 'button';
    closeBtn.dataset.broomFocus = 'close';
    closeBtn.setAttribute('aria-label', 'Close Broom Master');
    closeBtn.addEventListener('click', () => close());

    head.append(titleGroup, walletEl, closeBtn);

    bodyEl = h('div', 'broom-body allow-scroll');

    stateCardEl = h('div', 'broom-state');
    stateCardEl.hidden = true;

    layoutEl = h('div', 'broom-layout');
    layoutEl.hidden = true;

    // Main column: workbench for the selected broom
    benchColEl = h('div', 'broom-bench');
    benchHeadEl = h('div', 'broom-bench-head');
    benchPerksEl = h('div', 'broom-perks');
    benchWorkEl = h('div', 'broom-work');
    resultWrapEl = h('div', 'broom-result');
    resultWrapEl.hidden = true;

    const tableBar = h('div', 'broom-table-bar');
    tableToggleEl = h('button', 'broom-link', 'All chances');
    tableToggleEl.type = 'button';
    tableToggleEl.dataset.broomFocus = 'table-toggle';
    tableToggleEl.setAttribute('aria-expanded', 'false');
    tableToggleEl.addEventListener('click', () => {
      showTable = !showTable;
      render();
      if (showTable) {
        try { tableWrapEl.scrollIntoView?.({ block: 'nearest' }); } catch {}
      }
    });
    tableBar.append(tableToggleEl);

    tableWrapEl = h('div', 'broom-table-wrap');
    tableWrapEl.hidden = true;

    benchColEl.append(benchHeadEl, benchPerksEl, benchWorkEl, resultWrapEl, tableBar, tableWrapEl);

    // Side column: all six woods + owned-broom Ride picker
    const sideCol = h('div', 'broom-side');
    const woodsHead = h('h3', 'broom-sec-title', 'Six woods');
    woodsListEl = h('div', 'broom-woods');
    woodsListEl.setAttribute('role', 'list');

    pickerSectionEl = h('div', 'broom-ride-sec');
    const pickerTitle = h('h3', 'broom-sec-title', 'Riding');
    pickerHostEl = h('div', 'broom-ride-host');
    picker = createBroomPicker({
      client,
      onEquipResult(res) {
        if (disposed || !opened) return;
        lastResult = res;
        resultSeq += 1;
        render();
      },
    });
    pickerHostEl.append(picker.el);
    pickerSectionEl.append(pickerTitle, pickerHostEl);

    sideCol.append(woodsHead, woodsListEl, pickerSectionEl);
    layoutEl.append(benchColEl, sideCol);

    liveEl = h('div', 'broom-sr-live');
    liveEl.setAttribute('aria-live', 'polite');
    liveEl.setAttribute('aria-atomic', 'true');

    bodyEl.append(stateCardEl, layoutEl);
    el.append(head, bodyEl, liveEl);

    el.addEventListener('keydown', onPanelKey);
    el.addEventListener('keyup', stopBubble);
    el.addEventListener('keypress', stopBubble);
  }

  function recordResult(res) {
    lastResult = res;
    resultSeq += 1;
  }

  function clearResult() {
    lastResult = null;
    resultSeq += 1;
  }

  function doUpgrade(woodId, payKind) {
    if (disposed || !opened || inFlight || typeof client?.up !== 'function') return;
    inFlight = true;
    render();
    Promise.resolve(client.up(woodId, payKind)).then((res) => {
      if (disposed) return;
      inFlight = false;
      recordResult(res);
      if (opened) render();
    });
  }

  function doBuy(woodId) {
    if (disposed || !opened || inFlight || typeof client?.buy !== 'function') return;
    inFlight = true;
    render();
    Promise.resolve(client.buy(woodId)).then((res) => {
      if (disposed) return;
      inFlight = false;
      if (res && res.ok) {
        selectedWood = woodId;
        userPickedWood = true;
        chosenRareKind = null;
      }
      recordResult(res);
      if (opened) render();
    });
  }

  function selectWood(woodId) {
    if (selectedWood === woodId && userPickedWood) return;
    selectedWood = woodId;
    userPickedWood = true;
    chosenRareKind = null;
    clearResult();
    render();
  }

  function renderFindChip(kindId, kindName, need, have, enough) {
    const chip = h('span', 'broom-find-chip');
    if (have != null && !enough) chip.classList.add('is-short');
    const ico = h('span', 'broom-find-ico');
    ico.innerHTML = kindIcon(kindId);
    const label = h('span', 'broom-find-txt', `${need} ${kindName}`);
    chip.append(ico, label);
    if (have != null) {
      chip.append(h('span', 'broom-find-have', `(have ${have})`));
    }
    return chip;
  }

  function renderPerks(perks, nextPerks) {
    benchPerksEl.replaceChildren();
    const cur = h('div', 'broom-perks-row');
    cur.append(
      h('span', `broom-perk-glow is-glow-${perks.glowTier}`, perks.glowText),
      h('span', 'broom-perk-stat', `Top speed ${perks.speedText}`),
      h('span', 'broom-perk-stat', `Acceleration ${perks.accelText}`),
    );
    benchPerksEl.append(cur);
    if (nextPerks) {
      const next = h('p', 'broom-perks-next',
        `At ${nextPerks.levelText}: ${nextPerks.glowText} · Top speed ${nextPerks.speedText} · Acceleration ${nextPerks.accelText}`);
      benchPerksEl.append(next);
    }
  }

  function renderWorkbench(m) {
    const b = m.bench;
    const pal = WOOD_PALETTE[b.wood.id] || WOOD_PALETTE.pine;
    benchColEl.style.setProperty('--broom-wood', pal.accent);

    // Header of selected broom
    const ico = h('span', 'broom-bench-ico');
    ico.innerHTML = broomIconSvg(b.wood.id, b.wood.glowTier);
    const titleWrap = h('div', 'broom-bench-titles');
    const nameRow = h('div', 'broom-bench-name-row');
    nameRow.append(h('h3', 'broom-bench-name', b.wood.name));
    if (b.wood.owned) {
      nameRow.append(h('span', `broom-lv is-lg is-glow-${b.wood.glowTier}`, b.wood.levelText));
    } else {
      nameRow.append(h('span', 'broom-pill', 'Not owned'));
    }
    if (b.wood.riding) {
      nameRow.append(h('span', 'broom-pill is-riding', 'Riding'));
    }
    titleWrap.append(nameRow);
    benchHeadEl.replaceChildren(ico, titleWrap);

    renderPerks(b.perks, b.nextPerks);
    benchWorkEl.replaceChildren();

    if (b.kind === 'unowned') {
      const card = h('div', 'broom-buy-card');
      const costRow = h('div', 'broom-cost-row');
      const wbEl = h('span', 'broom-cost-wb', b.buy.wbText);
      if (b.buy.have != null && !b.buy.enoughWb) wbEl.classList.add('is-short');
      costRow.append(wbEl, renderFindChip(b.buy.kind, b.buy.kindName, b.buy.finds, b.buy.have, b.buy.enoughFinds));
      card.append(h('div', 'broom-label', 'Price to craft'), costRow);
      card.append(h('p', 'broom-note', b.commonNote));

      if (b.buy.showButton) {
        const actRow = h('div', 'broom-act-row');
        const btn = h('button', 'broom-btn is-primary', `Buy ${b.wood.name}`);
        btn.type = 'button';
        btn.dataset.broomFocus = `bench-buy:${b.wood.id}`;
        btn.disabled = b.buy.disabled;
        btn.addEventListener('click', () => { if (!b.buy.disabled) doBuy(b.wood.id); });
        actRow.append(btn);
        if (b.buy.disabled && b.buy.reason) {
          actRow.append(h('span', 'broom-why', b.buy.reason));
        }
        card.append(actRow);
      } else {
        card.append(h('p', 'broom-guest-inline', b.buy.guestText));
      }
      benchWorkEl.append(card);
      return;
    }

    if (b.kind === 'max') {
      const done = h('div', 'broom-finished');
      done.append(h('p', 'broom-finished-line', b.finishedText));
      benchWorkEl.append(done);
      return;
    }

    // Upgrade view
    const costSec = h('div', 'broom-cost-sec');
    costSec.append(h('div', 'broom-label', `Next press (${b.wood.levelText} to ${b.nextLevelText})`));
    const costRow = h('div', 'broom-cost-row');
    const wbEl = h('span', 'broom-cost-wb', b.wbText);
    if (!m.isGuest && !b.enoughWb) wbEl.classList.add('is-short');
    costRow.append(wbEl);

    if (b.tier === 'common') {
      costRow.append(renderFindChip(b.payKind, b.payKindName, b.findsNeed, b.payHave, b.enoughFinds));
      costSec.append(costRow);
    } else {
      costRow.append(h('span', 'broom-cost-rare-lbl', `${b.findsNeed} rare find${b.findsNeed === 1 ? '' : 's'} of one kind`));
      costSec.append(costRow);

      const rareWrap = h('div', 'broom-rare-grid');
      rareWrap.setAttribute('role', 'radiogroup');
      rareWrap.setAttribute('aria-label', 'Rare find to pay with');
      for (const opt of b.rareOptions) {
        const rb = h('button', 'broom-rare-btn');
        rb.type = 'button';
        rb.dataset.rareKind = opt.id;
        rb.dataset.broomFocus = `rare:${opt.id}`;
        rb.setAttribute('role', 'radio');
        rb.setAttribute('aria-checked', opt.selected ? 'true' : 'false');
        rb.classList.toggle('is-selected', opt.selected);
        rb.disabled = opt.disabled;

        const rIco = h('span', 'broom-find-ico');
        rIco.innerHTML = kindIcon(opt.id);
        const rName = h('span', 'broom-rare-name', opt.name);
        rb.append(rIco, rName);
        if (opt.have != null) {
          rb.append(h('span', 'broom-rare-have', `${opt.have}/${opt.need}`));
        }
        rb.addEventListener('click', () => {
          if (opt.disabled || inFlight) return;
          chosenRareKind = opt.id;
          render();
        });
        rareWrap.append(rb);
      }
      costSec.append(rareWrap);
    }

    // Chances meter + rows
    const chanceSec = h('div', 'broom-chances');
    const bar = h('div', 'broom-meter');
    bar.setAttribute('aria-hidden', 'true');
    for (const c of b.chances) {
      const seg = h('span', `broom-meter-seg is-${c.id}`);
      seg.style.setProperty('--broom-seg', String(c.bp));
      bar.append(seg);
    }
    chanceSec.append(bar);

    const rowsWrap = h('dl', 'broom-chance-list');
    for (const c of b.chances) {
      const row = h('div', `broom-chance-row is-${c.id}`);
      row.dataset.chance = c.id;
      const dt = h('dt', 'broom-chance-k');
      dt.append(h('span', `broom-dot is-${c.id}`), h('span', '', c.label));
      const dd = h('dd', 'broom-chance-v', c.pct);
      row.append(dt, dd);
      rowsWrap.append(row);
    }
    chanceSec.append(rowsWrap);

    if (b.patienceText) {
      chanceSec.append(h('p', 'broom-patience', `Master's patience: ${b.patienceText}`));
    }
    if (b.noDropText) {
      chanceSec.append(h('p', 'broom-nodrop', b.noDropText));
    }

    // Primary "+" action row (or guest notice)
    const actSec = h('div', 'broom-act-sec');
    if (b.showButton) {
      const actRow = h('div', 'broom-act-row');
      const plusBtn = h('button', 'broom-plus-btn');
      plusBtn.type = 'button';
      plusBtn.dataset.broomFocus = 'plus';
      plusBtn.disabled = b.disabled;
      plusBtn.append(
        h('span', 'broom-plus-sym', '+'),
        h('span', 'broom-plus-lbl', b.actionLabel),
      );
      plusBtn.addEventListener('click', () => {
        if (b.disabled) return;
        doUpgrade(b.wood.id, b.payKind);
      });
      actRow.append(plusBtn);
      if (b.disabled && b.reason) {
        actRow.append(h('span', 'broom-why', b.reason));
      }
      actSec.append(actRow);
    } else {
      actSec.append(h('p', 'broom-guest-inline', b.guestText));
    }

    benchWorkEl.append(costSec, chanceSec, actSec);
  }

  function renderResult(m) {
    if (!m.result) {
      resultWrapEl.replaceChildren();
      resultWrapEl.hidden = true;
      if (paintedResultSeq !== resultSeq) {
        paintedResultSeq = resultSeq;
        liveEl.textContent = '';
      }
      return;
    }
    resultWrapEl.hidden = false;
    if (paintedResultSeq === resultSeq) return;
    paintedResultSeq = resultSeq;

    const r = m.result;
    const card = h('div', `broom-result-card is-${r.outcome}`);
    if (r.ok && r.act === 'up') {
      card.classList.add('is-strike');
      const track = h('div', 'broom-strike-track');
      track.setAttribute('aria-hidden', 'true');
      track.append(h('span', 'broom-strike-bar'));
      card.append(track);
    }

    const copy = h('div', 'broom-result-copy');
    copy.append(h('p', 'broom-result-head', r.headline));
    if (r.roll1) copy.append(h('p', 'broom-result-roll', r.roll1));
    if (r.roll2) copy.append(h('p', 'broom-result-roll broom-result-roll2', r.roll2));
    card.append(copy);

    resultWrapEl.replaceChildren(card);
    liveEl.textContent = r.announcement;
  }

  function renderTable(m) {
    tableToggleEl.setAttribute('aria-expanded', m.showTable ? 'true' : 'false');
    tableToggleEl.textContent = m.showTable ? 'Hide all chances' : 'All chances';
    tableWrapEl.hidden = !m.showTable;
    if (!m.showTable || !m.table) {
      tableWrapEl.replaceChildren();
      return;
    }

    const tbl = h('table', 'broom-table');
    const thead = h('thead');
    const htr = h('tr');
    for (const col of ['From', 'Cost', 'Finds', 'Goes up', 'Miss drops']) {
      htr.append(h('th', '', col));
    }
    thead.append(htr);

    const tbody = h('tbody');
    for (const row of m.table.rows) {
      const tr = h('tr');
      if (m.bench.wood.owned && m.bench.wood.lv === row.from) tr.classList.add('is-current');
      tr.append(
        h('td', 'broom-t-num', row.fromText),
        h('td', 'broom-t-num', row.wbText),
        h('td', '', row.findsText),
        h('td', 'broom-t-num', row.okText),
        h('td', '', row.dropText),
      );
      tbody.append(tr);
    }
    tbl.append(thead, tbody);

    const note = h('p', 'broom-table-note', m.table.patienceNote);
    tableWrapEl.replaceChildren(tbl, note);
  }

  function renderWoods(m) {
    const items = m.woods.map((w) => {
      const pal = WOOD_PALETTE[w.id] || WOOD_PALETTE.pine;
      const item = h('div', 'broom-wood-item');
      item.setAttribute('role', 'listitem');
      item.style.setProperty('--broom-wood', pal.accent);
      item.classList.toggle('is-selected', w.selected);
      item.classList.toggle('is-owned', w.owned);

      const selBtn = h('button', 'broom-wood-btn');
      selBtn.type = 'button';
      selBtn.dataset.wood = w.id;
      selBtn.dataset.broomFocus = `wood:${w.id}`;
      selBtn.setAttribute('aria-pressed', w.selected ? 'true' : 'false');

      const ico = h('span', 'broom-ico');
      ico.innerHTML = broomIconSvg(w.id, w.glowTier);

      const info = h('span', 'broom-wood-info');
      info.append(h('span', 'broom-wood-name', w.name));
      if (!w.owned && w.buy) {
        const sub = h('span', 'broom-wood-price');
        const wbSpan = h('span', 'broom-wood-wb', w.buy.wbText);
        if (w.buy.have != null && !w.buy.enoughWb) wbSpan.classList.add('is-short');
        sub.append(wbSpan);
        const findMini = h('span', 'broom-wood-find');
        if (w.buy.have != null && !w.buy.enoughFinds) findMini.classList.add('is-short');
        const fIco = h('span', 'broom-find-ico is-sm');
        fIco.innerHTML = kindIcon(w.buy.kind);
        findMini.append(fIco, h('span', '', `${w.buy.finds} ${w.buy.kindName}`));
        if (w.buy.have != null) findMini.append(h('span', 'broom-wood-have', `· have ${w.buy.have}`));
        sub.append(findMini);
        info.append(sub);
      }

      const badges = h('span', 'broom-wood-badges');
      if (w.owned) {
        badges.append(h('span', `broom-lv is-glow-${w.glowTier}`, w.levelText));
        if (w.riding) badges.append(h('span', 'broom-pill is-riding', 'Riding'));
      }

      selBtn.append(ico, info, badges);
      selBtn.addEventListener('click', () => selectWood(w.id));
      item.append(selBtn);

      if (!w.owned && w.buy && w.buy.showButton) {
        const buyWrap = h('div', 'broom-wood-buy');
        const buyBtn = h('button', 'broom-btn broom-buy-btn', 'Buy');
        buyBtn.type = 'button';
        buyBtn.dataset.buyWood = w.id;
        buyBtn.dataset.broomFocus = `buy:${w.id}`;
        buyBtn.setAttribute('aria-label', `Buy ${w.name}`);
        buyBtn.disabled = w.buy.disabled;
        if (w.buy.disabled && w.buy.reason) buyBtn.title = w.buy.reason;
        buyBtn.addEventListener('click', () => { if (!w.buy.disabled) doBuy(w.id); });
        buyWrap.append(buyBtn);
        item.append(buyWrap);
      }
      return item;
    });
    woodsListEl.replaceChildren(...items);
  }

  function render() {
    if (!built || disposed) return;

    // Remember focused control key inside our panel so DOM updates keep keyboard flow steady.
    const active = doc?.activeElement;
    const hadFocusInside = !!(active && el.contains(active));
    const focusKey = hadFocusInside ? active.dataset?.broomFocus || null : null;

    const state = client?.state ?? null;
    const cfg = client?.cfg ?? { on: true };
    const mode = stateMode(cfg, state);

    // Clear stale results when leaving signed-in mode.
    if (mode !== 'ok' && lastResult) {
      lastResult = null;
      resultSeq += 1;
    }
    // Default selected wood to the equipped broom until the player manually picks another.
    if (mode === 'ok' && !userPickedWood) {
      selectedWood = state.eq || null;
    }

    const m = buildPanelModel({
      cfg,
      state,
      flying: typeof client?.flying === 'function' ? !!client.flying() : false,
      selectedWood,
      chosenRareKind,
      inFlight,
      lastResult,
      showTable,
    });

    if (m.mode === 'loading' || m.mode === 'wait' || m.mode === 'closed') {
      el.classList.add('is-compact-state');
      walletEl.hidden = true;
      walletEl.textContent = '';
      guestPillEl.hidden = true;
      layoutEl.hidden = true;
      resultWrapEl.replaceChildren();
      resultWrapEl.hidden = true;
      paintedResultSeq = resultSeq;
      liveEl.textContent = '';
      stateCardEl.hidden = false;
      stateCardEl.className = `broom-state is-${m.mode}`;
      stateCardEl.replaceChildren(h('p', 'broom-state-text', m.message));
      syncWaitTimer();
      restoreInnerFocus(hadFocusInside, focusKey);
      return;
    }

    el.classList.remove('is-compact-state');
    syncWaitTimer();
    stateCardEl.hidden = true;
    layoutEl.hidden = false;

    if (m.isGuest) {
      walletEl.hidden = true;
      walletEl.textContent = '';
      guestPillEl.hidden = false;
      pickerSectionEl.hidden = true;
    } else {
      walletEl.hidden = false;
      walletEl.textContent = m.wbText;
      walletEl.setAttribute('aria-label', `You have ${m.wbText}`);
      guestPillEl.hidden = true;
      pickerSectionEl.hidden = false;
      picker?.refresh();
    }

    renderWorkbench(m);
    renderResult(m);
    renderTable(m);
    renderWoods(m);
    restoreInnerFocus(hadFocusInside, focusKey);
  }

  function restoreInnerFocus(hadFocusInside, focusKey) {
    if (!hadFocusInside || !el || !opened) return;
    if (doc?.activeElement && el.contains(doc.activeElement) && doc.activeElement !== el) return;
    if (focusKey) {
      const target = el.querySelector(`[data-broom-focus="${focusKey}"]`);
      if (target && isVisibleFocusable(target)) {
        try { target.focus({ preventScroll: true }); } catch { target.focus?.(); }
        return;
      }
    }
    try { el.focus({ preventScroll: true }); } catch { el.focus?.(); }
  }

  function finishClose() {
    if (!opened) return;
    opened = false;
    clearWaitTimer();
    if (!layers) win?.removeEventListener?.('keydown', onWinKey, true);
    for (const off of clientOffs) { try { off(); } catch {} }
    clientOffs = [];
    lastResult = null;
    resultSeq += 1;
    paintedResultSeq = resultSeq;
    showTable = false;
    inFlight = false;
    const toFocus = prevFocus;
    prevFocus = null;
    if (toFocus && toFocus.isConnected && toFocus !== el && !el?.contains?.(toFocus)) {
      try { toFocus.focus?.(); } catch {}
    }
  }

  function open() {
    if (disposed) return;
    if (opened) {
      client?.hello?.();
      render();
      return;
    }
    const cur = doc?.activeElement || null;
    prevFocus = cur && (!el || !el.contains(cur)) ? cur : null;

    ensureDom();
    selectedWood = null;
    userPickedWood = false;
    chosenRareKind = null;
    lastResult = null;
    resultSeq += 1;
    paintedResultSeq = resultSeq;
    showTable = false;
    inFlight = false;

    opened = true;

    if (typeof client?.on === 'function') {
      const onChange = () => { if (opened && !disposed) render(); };
      const offS = client.on('state', onChange);
      const offC = client.on('cfg', onChange);
      if (typeof offS === 'function') clientOffs.push(offS);
      if (typeof offC === 'function') clientOffs.push(offC);
    }

    if (layers && typeof layers.open === 'function') {
      const host = root || doc?.body;
      if (host && !el.isConnected) host.append(el);
      const accepted = layers.open(el, LAYER_ID, () => finishClose());
      if (accepted === false) {
        el.remove();
        finishClose();
        return;
      }
    } else {
      const host = root || doc?.body;
      if (host) host.append(el);
      win?.addEventListener?.('keydown', onWinKey, true);
    }

    client?.hello?.();
    render();
    try { el.focus({ preventScroll: true }); } catch { el.focus?.(); }
  }

  function close() {
    if (!opened) return;
    if (layers && typeof layers.close === 'function' && layers.isOpen?.(LAYER_ID)) {
      layers.close(LAYER_ID);
      if (opened) finishClose();
      return;
    }
    el?.remove?.();
    finishClose();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    close();
    clearWaitTimer();
    picker?.dispose?.();
    picker = null;
    if (el) {
      el.removeEventListener('keydown', onPanelKey);
      el.removeEventListener('keyup', stopBubble);
      el.removeEventListener('keypress', stopBubble);
      el.remove();
    }
    el = null;
    built = false;
  }

  return {
    open,
    close,
    get isOpen() { return opened; },
    dispose,
  };
}
