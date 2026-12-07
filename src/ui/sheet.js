// Character sheet: class (or student), banner, level, XP bar, places discovered. Reads api.progress; nothing is invented when it is missing.
import { h, cssHex } from './util.js';
import { createModal } from './modal.js';
import { BANNERS, NO_BANNER, getLook, commitLook } from './lookstore.js';
import { buildChoiceRow, TRIM_CHOICES } from './lookpick.js';
import { huntActive } from './huntutil.js';
import { appendBadge } from './social/verified.js';

export function createSheet(api, { onChange, onChangeBanner }) {
  const modal = createModal('Character', 'modal-sheet', onChange);
  const b = modal.body;

  const top = h('div', 'sh-top');
  const medal = h('div', 'sh-medal'); const medalLv = h('span', 'sh-medal-lv'); medal.append(h('span', 'sh-medal-t', 'Lv'), medalLv);
  const who = h('div', 'sh-who');
  const nameEl = h('div', 'sh-name'); const clsEl = h('div', 'sh-class'); const blurbEl = h('div', 'sh-blurb');
  who.append(nameEl, clsEl, blurbEl);
  top.append(medal, who);

  const xp = h('div', 'sh-xp');
  const xpHead = h('div', 'sh-xp-head'); const xpLabel = h('span', null, 'Experience'); const xpNum = h('span', 'sh-num');
  xpHead.append(xpLabel, xpNum);
  const bar = h('div', 'sh-bar'); const fill = h('div', 'sh-fill'); bar.append(fill); bar.setAttribute('role', 'progressbar');
  xp.append(xpHead, bar);

  const disc = h('div', 'sh-disc');
  disc.append(h('div', 'sh-h', 'Places discovered'));
  const dRows = {};
  for (const [k, label] of [['buildings', 'Buildings'], ['landmarks', 'Landmarks'], ['npcs', 'People']]) {
    const row = h('div', 'sh-drow'); const nm = h('span', null, label); const num = h('span', 'sh-num');
    const mini = h('div', 'sh-mini'); const mf = h('div', 'sh-mini-fill'); mini.append(mf);
    row.append(nm, mini, num); disc.append(row); dRows[k] = { num, mf };
  }

  const bn = h('div', 'sh-banner');
  bn.append(h('div', 'sh-h', 'Banner'));
  const bnRow = h('div', 'sh-bn-row'); const bnChip = h('span', 'bn-chip'); const bnName = h('span', 'sh-bn-name');
  const bnBtn = h('button', 'btn btn-sm', 'Change'); bnBtn.type = 'button';
  bnRow.append(bnChip, bnName, bnBtn); bn.append(bnRow);
  bnBtn.addEventListener('click', () => { if (onChangeBanner) onChangeBanner(); });

  // looks the hunt opens: banner trim (Adventurer colourways and broom scarf removed).
  const looks = h('div', 'sh-looks');
  looks.append(h('div', 'sh-h', 'Looks you can wear'));
  const lookRows = [];
  const pick = (field) => (v) => { const look = getLook(api); look[field] = v; commitLook(api); refresh(); };
  lookRows.push(buildChoiceRow(api, getLook(api), 'trim', 'Banner trim', TRIM_CHOICES, { onPick: pick('trim') }));
  for (const r of lookRows) looks.append(r.el);

  b.append(top, xp, disc, bn, looks, h('p', 'sh-note', 'You level up by exploring: walking and flying, visiting buildings and landmarks for the first time, and talking to people on campus.'));

  const pct = (a, t) => (t > 0 ? Math.max(0, Math.min(100, (a / t) * 100)) : 0).toFixed(1) + '%';
  function refresh() {
    const look = getLook(api), pr = api.progress;
    nameEl.textContent = (api.net && api.net.name) || 'You'; // also drops the previous badge
    appendBadge(nameEl, api.net && api.net.auth && api.net.auth.account); // UNR verified (own account, server-decided; inline in the block name)
    clsEl.textContent = 'Student';
    blurbEl.textContent = 'Everyday campus look.';
    lookRows[0].el.hidden = !huntActive(api);
    for (const r of lookRows) r.refresh();
    looks.hidden = lookRows.every((r) => r.el.hidden);
    const bi = look.banner;
    const banner = bi >= 0 && bi < BANNERS.length ? BANNERS[bi] : null;
    bnChip.style.background = banner ? cssHex(banner.color) : ''; bnChip.classList.toggle('is-none', !banner);
    bnName.textContent = banner ? banner.name : 'No banner';
    medal.style.setProperty('--bn', banner ? cssHex(banner.color) : '#8693a6');
    if (pr) {
      medalLv.textContent = String(pr.level);
      xpNum.textContent = Math.floor(pr.xp) + ' / ' + pr.xpToNext;
      fill.style.width = pct(pr.xp, pr.xpToNext);
      bar.setAttribute('aria-valuenow', String(Math.floor(pr.xp))); bar.setAttribute('aria-valuemax', String(pr.xpToNext)); bar.setAttribute('aria-label', 'Experience');
      const d = pr.discovered || {}, t = pr.totals || {};
      for (const k of Object.keys(dRows)) { dRows[k].num.textContent = (d[k] || 0) + ' / ' + (t[k] || 0); dRows[k].mf.style.width = pct(d[k] || 0, t[k] || 0); }
    } else {
      medalLv.textContent = '1'; xpNum.textContent = '-'; fill.style.width = '0%';
      for (const k of Object.keys(dRows)) { dRows[k].num.textContent = '-'; dRows[k].mf.style.width = '0%'; }
    }
  }
  return {
    el: modal.el,
    get isOpen() { return modal.isOpen; },
    open() { refresh(); modal.open(); },
    close() { modal.close(); },
    refresh() { if (modal.isOpen) refresh(); },
  };
}
