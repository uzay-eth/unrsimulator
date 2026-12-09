// Companion Pets window: the summoned pet, naming, the Bag list, and the Pet Stall
// (docs/designs/pets.md sections 2 and 7.3). No CSS import here, so node --test can load it.
import { nameCodePointLength } from '../../shared/names.js';
import {
  PET_DAILY_XP_CAP, PET_DROP_ITEMS, PET_NAME_MAX, PET_SHOP, PET_STALL_ITEMS, PET_XP_TABLE,
  checkPetNameShape, petBonusText, petByKind, petDisplayName, petLevelOfXp,
} from '../../shared/pets.js';
import { money } from '../econ/money.js';
import { petErrorText, petShownName } from './client.js';
import { petIconSvg } from './icons.js';

export const PET_WIN_ID = 'pets';
export const PET_UNSEAL_ID = 'pet-unseal';
export const PET_ADOPT_ID = 'pet-adopt';

const OFFLINE_TEXT = 'Not connected to the campus server right now.';
const WAIT_TEXT = 'Still waiting for the campus server. Try again in a moment.';

function mk(doc, tag, cls, text) {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function hexColor(n) {
  if (typeof n === 'string') return n;
  if (!Number.isFinite(n)) return '#8a94a3';
  return '#' + (n >>> 0).toString(16).padStart(6, '0').slice(-6);
}

function setHidden(el, on) {
  el.hidden = !!on;
  if (on) el.setAttribute('hidden', '');
  else el.removeAttribute('hidden');
}

/** A tradeable seal is sealed until bound is 1. Starter species are bonded from the stall. */
export function isBoundPet(item, spec = petByKind(item?.kind)) {
  if (!spec) return false;
  if (spec.tradeable !== true) return true;
  return item?.bound === 1 || item?.bound === true;
}

export function petProgressOf(active) {
  if (!active) return petLevelOfXp(0);
  let xp = Number(active.xp);
  if (!Number.isFinite(xp)) {
    const lv = Number(active.level);
    xp = Number.isInteger(lv) && PET_XP_TABLE[lv] != null ? PET_XP_TABLE[lv] : 0;
  }
  return petLevelOfXp(xp);
}

/**
 * What a Bag pet tile, tooltip and action row show.
 * petState is client.state ({ active, owned }).
 */
export function petItemView(item, petState) {
  const spec = petByKind(item?.kind);
  if (!spec || !item) return null;
  const bound = isBoundPet(item, spec);
  const owned = petState?.owned?.[item.kind] || null;
  const activeRec = bound && petState?.active && petState.active.kind === item.kind ? petState.active : null;
  const xp = activeRec ? activeRec.xp : (owned?.xp ?? 0);
  const prog = petLevelOfXp(Number.isFinite(Number(xp)) ? Number(xp) : 0);
  const level = bound ? (Number(activeRec?.level) || Number(owned?.level) || prog.level) : null;
  const custom = activeRec ? activeRec.name : owned?.name;
  const name = bound
    ? (activeRec ? petShownName(activeRec) : petDisplayName(item.kind, custom))
    : spec.name;
  return { spec, bound, sealed: !bound, active: !!activeRec, level, name, prog, xp: Number(xp) || 0 };
}

function viewLines(view) {
  if (!view) return [];
  if (view.sealed) {
    return [
      { cls: 'species', text: view.spec.name },
      { cls: 'seal', text: 'Sealed' },
      { cls: 'bound', text: 'Tradeable while sealed' },
    ];
  }
  const prog = view.prog;
  const xpText = prog.max ? 'Max Level' : `${prog.intoLevel} / ${prog.needForNext} XP`;
  return [
    { cls: 'species', text: view.spec.name },
    { cls: 'level', text: `Level ${view.level}` },
    { cls: 'xp', text: xpText },
    { cls: 'bonus', text: petBonusText(view.level) },
    { cls: 'bound', text: 'Bound to you' },
  ].filter((l) => l.text);
}

function verbOf(view) {
  if (!view) return 'Use';
  if (view.sealed) return 'Unseal';
  if (view.active) return 'Dismiss';
  return 'Summon';
}

/** Top-left Lv / SEAL pill, bottom name strip, active outline, and an accessible name. */
export function decoratePetSlot(slotEl, item, info, client) {
  if (!slotEl || !item) return;
  const view = petItemView(item, client?.state);
  if (!view && info?.category !== 'pet') return;
  const doc = slotEl.ownerDocument || globalThis.document;
  slotEl.classList.add('is-pet');
  slotEl.classList.toggle('is-pet-active', !!view?.active);
  for (const old of slotEl.querySelectorAll?.('.pet-slot-lv, .pet-slot-name') || []) old.remove();
  if (!view) return;
  const lv = mk(doc, 'span', 'pet-slot-lv', view.sealed ? 'SEAL' : `Lv ${view.level}`);
  lv.setAttribute('aria-hidden', 'true');
  const nm = mk(doc, 'span', 'pet-slot-name', view.name);
  nm.setAttribute('aria-hidden', 'true');
  slotEl.append(lv, nm);
  const label = view.sealed
    ? `${view.name}, sealed. Tradeable until unsealed.`
    : `${view.name}, Level ${view.level} ${view.spec.name}${view.active ? ', summoned' : ''}.`;
  slotEl.setAttribute('aria-label', label);
}

/** Bag hover tooltip for a pet item. */
export function petTipLines(item, info, client) {
  const view = petItemView(item, client?.state);
  if (!view) return { name: info?.name || 'Companion Pet', lines: [], verb: 'Use' };
  return { name: view.name, lines: viewLines(view), verb: verbOf(view) };
}

/** Bag selection bar for a pet item. Destroy stays disabled while that pet is summoned. */
export function petActState(item, info, client) {
  const view = petItemView(item, client?.state);
  const name = view?.name || info?.name || 'Companion Pet';
  const lines = viewLines(view);
  const verb = verbOf(view);
  const busy = view?.sealed
    ? false
    : (view?.active ? !!client?.isBusy?.('dismiss') || !!client?.isBusy?.('summon:' + item?.id) : !!client?.isBusy?.('summon:' + item?.id));
  return {
    name,
    does: lines.map((l) => l.text).join(' · '),
    useLabel: verb,
    useDisabled: !client?.cfg?.on || busy,
    destroyDisabled: !!view?.active,
    showNameBtn: !!view?.bound,
  };
}

function namePreview(raw) {
  const text = typeof raw === 'string' ? raw : '';
  if (text.trim() === '') return { ok: true, text: 'Clears to the species name' };
  const shape = checkPetNameShape(text);
  if (shape.ok) return { ok: true, text: 'Looks good' };
  if (shape.code === 'too_short' || shape.code === 'letters') return { ok: false, text: 'Use at least 2 characters' };
  if (shape.code === 'long' || shape.code === 'too_long') return { ok: false, text: 'At most 16 characters' };
  if (shape.code === 'chars') return { ok: false, text: 'Those characters cannot be used' };
  return { ok: false, text: 'That name cannot be used' };
}

function codePoints(s) {
  return nameCodePointLength(typeof s === 'string' ? s : '');
}

/**
 * { client, econClient, layers, toast, guideTo, doc, autoFocus }.
 * -> { el, open, close, toggle, render, openUnsealDialog, dispose }.
 */
export function createPetPanel({
  client,
  econClient = null,
  layers,
  toast = () => {},
  guideTo = () => {},
  doc = globalThis.document,
  autoFocus = () => true,
} = {}) {
  let opened = false;
  let tab = 'companion';
  let renameKind = null;
  let renameDraft = null;
  let renameError = '';
  let focusPending = false;

  const el = mk(doc, 'section', 'mmo-win pet-win');
  el.setAttribute('data-win', PET_WIN_ID);
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Companion Pets');

  const head = mk(doc, 'header', 'mmo-win-head pet-head');
  const title = mk(doc, 'h2', 'mmo-win-title pet-title', 'Companion Pets');
  const closeBtn = mk(doc, 'button', 'mmo-x', '×');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close Companion Pets');
  closeBtn.addEventListener('click', () => close());
  head.append(title, closeBtn);

  const tabs = mk(doc, 'div', 'pet-tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Companion Pets');
  const tabBtns = ['companion', 'stall'].map((id) => {
    const b = mk(doc, 'button', 'pet-tab', id === 'companion' ? 'Companion' : 'Pet Stall');
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.setAttribute('data-pet-tab', id);
    b.addEventListener('click', () => { tab = id; render(); });
    tabs.append(b);
    return b;
  });

  const body = mk(doc, 'div', 'mmo-win-body pet-body allow-scroll');
  el.append(head, tabs, body);

  function bagPets() {
    const items = econClient?.state?.items;
    if (!Array.isArray(items)) return [];
    return items.filter((it) => it && it.place === 'bag' && petByKind(it.kind))
      .slice()
      .sort((a, b) => (Number(a.slot) || 0) - (Number(b.slot) || 0));
  }

  function activeRec() {
    return client?.cfg?.on !== false ? client?.state?.active || null : null;
  }

  function renameTargetKind() {
    const pets = bagPets();
    const wanted = renameKind && pets.some((it) => it.kind === renameKind && isBoundPet(it)) ? renameKind : null;
    if (wanted) return wanted;
    const active = activeRec();
    if (active?.kind && pets.some((it) => it.kind === active.kind && isBoundPet(it))) return active.kind;
    if (active?.kind && !pets.length) return active.kind;
    const first = pets.find((it) => isBoundPet(it));
    return first?.kind || (active?.kind || null);
  }

  function customOf(kind) {
    const active = client?.state?.active;
    if (active?.kind === kind && typeof active.name === 'string') return active.name;
    const row = client?.state?.owned?.[kind];
    return typeof row?.name === 'string' ? row.name : '';
  }

  function say(text) { if (text) toast(text); }

  function send(req, key) {
    if (req == null) {
      if (!client?.cfg?.on) say(petErrorText({ code: 'pets_off' }));
      else if (key && client?.isBusy?.(key)) say(WAIT_TEXT);
      else say(OFFLINE_TEXT);
    }
    return req;
  }

  function iconSpan(parent, species, color) {
    const box = mk(doc, 'span', 'pet-ico-wrap');
    if (color) box.style.setProperty('--pet-c', hexColor(color));
    box.innerHTML = petIconSvg(species);
    parent.append(box);
    return box;
  }

  function xpBar(prog) {
    const max = prog.max === true;
    const pct = max || !(prog.needForNext > 0) ? 100 : (prog.intoLevel / prog.needForNext) * 100;
    const track = mk(doc, 'span', 'pet-xp-track' + (max ? ' is-max' : ''));
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', max ? '100' : String(prog.needForNext));
    track.setAttribute('aria-valuenow', max ? '100' : String(prog.intoLevel));
    const fill = mk(doc, 'span', 'pet-xp-fill');
    fill.style.setProperty('width', `${pct}%`);
    track.append(fill);
    return track;
  }

  function openAdoptDialog(spec) {
    const d = mk(doc, 'section', 'mmo-win econ-confirm pet-confirm');
    d.setAttribute('data-win', PET_ADOPT_ID);
    d.setAttribute('role', 'alertdialog');
    d.setAttribute('aria-label', 'Adopt');
    const hd = mk(doc, 'header', 'mmo-win-head');
    hd.append(mk(doc, 'h2', 'mmo-win-title', 'Adopt'));
    const bd = mk(doc, 'div', 'mmo-win-body');
    const priceText = money(spec.stallPrice);
    bd.append(mk(doc, 'p', 'mmo-p econ-confirm-text', `Adopt ${spec.name} for ${priceText}?`));
    const acts = mk(doc, 'div', 'econ-confirm-acts');
    const cancel = mk(doc, 'button', 'econ-btn econ-cancel', 'Cancel');
    const ok = mk(doc, 'button', 'econ-btn econ-ok', 'Adopt');
    cancel.type = ok.type = 'button';
    let acted = false;
    cancel.addEventListener('click', () => layers?.close?.(PET_ADOPT_ID));
    ok.addEventListener('click', () => {
      if (acted) return;
      acted = true;
      layers?.close?.(PET_ADOPT_ID);
      if (client?.state?.atStall !== true) return;
      if (ownsBoundStarter(spec.id)) return;
      const have = silverOf();
      if (have < spec.stallPrice) return;
      send(client?.buy?.(spec.id), 'buy:' + spec.id);
    });
    acts.append(cancel, ok);
    bd.append(acts);
    d.append(hd, bd);
    layers?.open?.(d, PET_ADOPT_ID);
    if (autoFocus()) ok.focus?.();
  }

  function openUnsealDialog(item, recheck) {
    const spec = petByKind(item?.kind);
    const view = petItemView(item, client?.state);
    const name = view?.name || spec?.name || 'this pet';
    const d = mk(doc, 'section', 'mmo-win econ-confirm pet-confirm');
    d.setAttribute('data-win', PET_UNSEAL_ID);
    d.setAttribute('role', 'alertdialog');
    d.setAttribute('aria-label', 'Unseal');
    const hd = mk(doc, 'header', 'mmo-win-head');
    hd.append(mk(doc, 'h2', 'mmo-win-title', 'Unseal'));
    const bd = mk(doc, 'div', 'mmo-win-body');
    bd.append(mk(doc, 'p', 'mmo-p econ-confirm-text',
      `Unseal and bond ${name} to you? Once unsealed, this pet is bound to you and cannot be sold on the Market.`));
    const acts = mk(doc, 'div', 'econ-confirm-acts');
    const cancel = mk(doc, 'button', 'econ-btn econ-cancel', 'Cancel');
    const ok = mk(doc, 'button', 'econ-btn econ-ok', 'Unseal');
    cancel.type = ok.type = 'button';
    let acted = false;
    cancel.addEventListener('click', () => layers?.close?.(PET_UNSEAL_ID));
    ok.addEventListener('click', () => {
      if (acted) return;
      acted = true;
      layers?.close?.(PET_UNSEAL_ID);
      const cur = typeof recheck === 'function' ? recheck() : item;
      if (!cur?.id) return;
      send(client?.summon?.(cur.id, { unseal: true, mode: 'summon' }), 'summon:' + cur.id);
    });
    acts.append(cancel, ok);
    bd.append(acts);
    d.append(hd, bd);
    layers?.open?.(d, PET_UNSEAL_ID);
    if (autoFocus()) ok.focus?.();
  }

  function silverOf() {
    const n = Number(econClient?.state?.silver);
    return Number.isFinite(n) ? Math.floor(n) : 0;
  }

  function ownsBoundStarter(kind) {
    const spec = petByKind(kind);
    if (!spec || spec.tradeable) return false;
    return bagPets().some((it) => it.kind === kind && isBoundPet(it, spec));
  }

  function paintCompanion() {
    const active = activeRec();
    const hero = mk(doc, 'section', 'pet-hero');
    hero.setAttribute('data-pet-hero', '');
    if (!active) {
      hero.append(mk(doc, 'p', 'pet-empty',
        'No companion is with you. Summon a pet from your Bag, or visit the Pet Stall to adopt one.'));
    } else {
      const spec = petByKind(active.kind) || petBySpeciesSafe(active.species);
      const prog = petProgressOf(active);
      const name = petShownName(active);
      const card = mk(doc, 'div', 'pet-hero-card');
      iconSpan(card, active.species || active.kind, spec?.color);
      const meta = mk(doc, 'div', 'pet-hero-meta');
      const row = mk(doc, 'div', 'pet-hero-row');
      row.append(mk(doc, 'strong', 'pet-hero-name', name));
      row.append(mk(doc, 'span', 'pet-lv', prog.max ? `Lv ${prog.level}` : `Lv ${prog.level}`));
      meta.append(row);
      meta.append(xpBar(prog));
      meta.append(mk(doc, 'span', 'pet-xp-label', prog.max ? 'Max Level' : `${prog.intoLevel} / ${prog.needForNext} XP`));
      const cap = Number(client?.state?.dailyCap) > 0 ? client.state.dailyCap : PET_DAILY_XP_CAP;
      const daily = Math.max(0, Number(client?.state?.dailyXp) || 0);
      meta.append(mk(doc, 'span', 'pet-daily', `${daily} / ${cap} today`));
      const bonus = petBonusText(prog.level);
      if (bonus) meta.append(mk(doc, 'span', 'pet-bonus', bonus));
      const dismiss = mk(doc, 'button', 'econ-btn pet-dismiss', 'Dismiss');
      dismiss.type = 'button';
      dismiss.setAttribute('data-pet-dismiss', '');
      dismiss.disabled = !!client?.isBusy?.('dismiss');
      dismiss.addEventListener('click', () => send(client?.dismiss?.(), 'dismiss'));
      meta.append(dismiss);
      card.append(meta);
      hero.append(card);
    }
    body.append(hero);
    paintRename();
    paintBagList();
  }

  function petBySpeciesSafe(sp) {
    return PET_STALL_ITEMS.find((p) => p.species === sp)
      || PET_DROP_ITEMS.find((p) => p.species === sp)
      || null;
  }

  function paintRename() {
    const kind = renameTargetKind();
    const spec = petByKind(kind);
    const box = mk(doc, 'form', 'pet-rename');
    box.setAttribute('data-pet-rename', '');
    box.addEventListener('submit', (e) => { e.preventDefault?.(); saveName(); });
    box.append(mk(doc, 'h3', 'pet-h', 'Name'));
    if (!spec) {
      box.append(mk(doc, 'p', 'pet-note', 'Bond a pet to give it a name.'));
      body.append(box);
      return;
    }
    const boundHere = bagPets().some((it) => it.kind === kind && isBoundPet(it)) || activeRec()?.kind === kind;
    const draft = renameDraft != null ? renameDraft : customOf(kind);
    const input = mk(doc, 'input', 'pet-rename-input');
    input.setAttribute('data-pet-rename-input', '');
    input.setAttribute('maxlength', String(PET_NAME_MAX));
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('aria-label', `Name for ${spec.name}`);
    input.placeholder = spec.name;
    input.value = draft;
    input.maxLength = PET_NAME_MAX;
    const preview = namePreview(draft);
    const count = mk(doc, 'span', 'pet-rename-count', `${codePoints(draft)} / ${PET_NAME_MAX}`);
    count.setAttribute('data-pet-count', '');
    const prevEl = mk(doc, 'p', 'pet-rename-preview' + (preview.ok ? '' : ' is-bad'), preview.text);
    prevEl.setAttribute('data-pet-name-preview', '');
    const err = mk(doc, 'p', 'pet-rename-error', renameError);
    err.setAttribute('data-pet-rename-error', '');
    setHidden(err, !renameError);
    const acts = mk(doc, 'div', 'pet-rename-acts');
    const save = mk(doc, 'button', 'econ-btn pet-rename-save', 'Save');
    const reset = mk(doc, 'button', 'econ-btn pet-rename-reset', 'Reset');
    save.type = reset.type = 'button';
    save.setAttribute('data-pet-rename-save', '');
    reset.setAttribute('data-pet-rename-reset', '');
    const busy = !!client?.isBusy?.('rename:' + kind);
    save.disabled = !boundHere || busy || !preview.ok;
    reset.disabled = !boundHere || busy;
    input.disabled = !boundHere;
    input.addEventListener('input', () => {
      renameDraft = input.value;
      const next = namePreview(input.value);
      count.textContent = `${codePoints(input.value)} / ${PET_NAME_MAX}`;
      prevEl.textContent = next.text;
      prevEl.classList.toggle('is-bad', !next.ok);
      save.disabled = !boundHere || !!client?.isBusy?.('rename:' + kind) || !next.ok;
    });
    save.addEventListener('click', () => saveName());
    reset.addEventListener('click', () => {
      renameDraft = '';
      renameError = '';
      if (!kind) { render(); return; }
      send(client?.rename?.(kind, ''), 'rename:' + kind);
      render();
    });
    acts.append(save, reset);
    const field = mk(doc, 'label', 'pet-rename-field');
    field.append(input, count);
    box.append(field, prevEl, err, acts);
    if (!boundHere) box.append(mk(doc, 'p', 'pet-note', 'Unseal this pet before naming it.'));
    body.append(box);
    if (focusPending && autoFocus()) input.focus?.();
    focusPending = false;
  }

  function saveName() {
    const kind = renameTargetKind();
    if (!kind) return;
    const input = body.querySelector?.('[data-pet-rename-input]');
    const draft = input ? String(input.value) : (renameDraft ?? '');
    renameDraft = draft;
    if (draft.trim() !== '' && !checkPetNameShape(draft).ok) return;
    renameError = '';
    send(client?.rename?.(kind, draft), 'rename:' + kind);
  }

  function paintBagList() {
    const list = mk(doc, 'section', 'pet-bag-list');
    list.setAttribute('data-pet-bag', '');
    list.append(mk(doc, 'h3', 'pet-h', 'Your Bag Pets'));
    const pets = bagPets();
    if (!pets.length) {
      list.append(mk(doc, 'p', 'pet-note', 'No pets in your Bag yet.'));
      body.append(list);
      return;
    }
    const ul = mk(doc, 'ul', 'pet-bag-rows');
    for (const it of pets) {
      const view = petItemView(it, client?.state);
      if (!view) continue;
      const li = mk(doc, 'li', 'pet-bag-row' + (view.active ? ' is-active' : ''));
      li.setAttribute('data-pet-row', String(it.id));
      iconSpan(li, view.spec.species, view.spec.color);
      const meta = mk(doc, 'div', 'pet-bag-meta');
      const line = mk(doc, 'div', 'pet-bag-line');
      line.append(mk(doc, 'strong', 'pet-bag-name', view.name));
      line.append(mk(doc, 'span', view.sealed ? 'pet-pill is-seal' : 'pet-lv', view.sealed ? 'Sealed' : `Lv ${view.level}`));
      if (view.active) line.append(mk(doc, 'span', 'pet-with-you', 'With you'));
      meta.append(line);
      li.append(meta);
      const use = mk(doc, 'button', 'econ-btn pet-row-use', verbOf(view));
      use.type = 'button';
      use.setAttribute('data-pet-use', String(it.id));
      const key = 'summon:' + it.id;
      use.disabled = !!client?.isBusy?.(key) || !client?.cfg?.on;
      use.addEventListener('click', () => {
        if (view.sealed) { openUnsealDialog(it, () => bagPets().find((x) => x.id === it.id) || null); return; }
        if (view.active) send(client?.summon?.(it.id, { mode: 'dismiss' }), 'summon:' + it.id);
        else send(client?.summon?.(it.id, { mode: 'summon' }), 'summon:' + it.id);
      });
      li.append(use);
      if (view.bound) {
        const nameBtn = mk(doc, 'button', 'econ-btn pet-row-name', 'Name');
        nameBtn.type = 'button';
        nameBtn.setAttribute('data-pet-name', String(it.id));
        nameBtn.addEventListener('click', () => {
          tab = 'companion';
          renameKind = it.kind;
          renameDraft = null;
          renameError = '';
          focusPending = true;
          render();
        });
        li.append(nameBtn);
      }
      ul.append(li);
    }
    list.append(ul);
    body.append(list);
  }

  function paintStall() {
    const here = client?.state?.atStall === true;
    if (!here) {
      const away = mk(doc, 'section', 'pet-away');
      away.setAttribute('data-pet-away', '');
      away.append(mk(doc, 'p', 'pet-away-text',
        'Walk on foot to the Quad Market or the Joe Crowley Student Union bookstore counter to adopt a companion.'));
      const guides = mk(doc, 'div', 'pet-away-acts');
      for (const place of PET_SHOP.places) {
        const where = place.pin || place.place;
        const btnLabel = place.id === 'quad' ? 'Show the way (Quad)' : "Show the way (Joe's)";
        const b = mk(doc, 'button', 'econ-btn pet-guide', btnLabel);
        b.type = 'button';
        b.setAttribute('data-pet-guide', where);
        b.setAttribute('aria-label', `Show the way to ${place.label}`);
        b.addEventListener('click', () => {
          try { guideTo(where); } catch (e) { console.error('[pets]', e); }
        });
        guides.append(b);
      }
      away.append(guides);
      body.append(away);
    }
    const grid = mk(doc, 'ul', 'pet-stall-list');
    grid.setAttribute('data-pet-stall', '');
    const have = silverOf();
    for (const spec of PET_STALL_ITEMS) {
      const li = mk(doc, 'li', 'pet-stall-row');
      li.setAttribute('data-pet-kind', spec.id);
      iconSpan(li, spec.species, spec.color);
      const meta = mk(doc, 'div', 'pet-stall-meta');
      meta.append(mk(doc, 'strong', 'pet-stall-name', spec.name));
      meta.append(mk(doc, 'p', 'pet-blurb', spec.blurb));
      meta.append(mk(doc, 'span', 'pet-pill ' + (spec.tradeable ? 'is-trade' : 'is-bound'),
        spec.tradeable ? 'Tradeable (sealed)' : 'Bound'));
      meta.append(mk(doc, 'span', 'pet-price', `${spec.stallPrice} WB`));
      li.append(meta);
      const owned = ownsBoundStarter(spec.id);
      const short = Math.max(0, spec.stallPrice - have);
      let label = 'Adopt';
      let disabled = !here || !client?.cfg?.on;
      if (owned) { label = 'Owned'; disabled = true; }
      else if (here && have < spec.stallPrice) { label = `Need ${short} WB`; disabled = true; }
      else if (client?.isBusy?.('buy:' + spec.id)) disabled = true;
      const buy = mk(doc, 'button', 'econ-btn pet-adopt', label);
      buy.type = 'button';
      buy.disabled = disabled;
      buy.setAttribute('data-pet-adopt', spec.id);
      buy.addEventListener('click', () => { if (!buy.disabled) openAdoptDialog(spec); });
      li.append(buy);
      grid.append(li);
    }
    body.append(grid);

    const drops = mk(doc, 'section', 'pet-drops');
    drops.setAttribute('data-pet-drops', '');
    drops.append(mk(doc, 'h3', 'pet-h', 'Rare Campus Drops'));
    drops.append(mk(doc, 'p', 'pet-note',
      'The first 3 Book Chests you open each day, and passing a course, can award one sealed companion. While sealed, Campus Raven and Bighorn Lamb can be sold on the Player Market.'));
    const ul = mk(doc, 'ul', 'pet-drop-list');
    for (const spec of PET_DROP_ITEMS) {
      const li = mk(doc, 'li', 'pet-drop-row');
      li.setAttribute('data-pet-drop', spec.id);
      iconSpan(li, spec.species, spec.color);
      const meta = mk(doc, 'div', 'pet-stall-meta');
      const line = mk(doc, 'div', 'pet-bag-line');
      line.append(mk(doc, 'strong', 'pet-stall-name', spec.name));
      line.append(mk(doc, 'span', 'pet-pill is-trade', spec.rarity === 'rare' ? 'Rare' : 'Uncommon'));
      meta.append(line);
      meta.append(mk(doc, 'p', 'pet-blurb', spec.blurb));
      li.append(meta);
      ul.append(li);
    }
    drops.append(ul);
    body.append(drops);
  }

  function render() {
    for (const b of tabBtns) {
      const on = b.getAttribute('data-pet-tab') === tab;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    }
    body.replaceChildren();
    if (!client?.cfg?.on) {
      body.append(mk(doc, 'p', 'pet-note', 'Companion pets are not available right now.'));
      return;
    }
    if (tab === 'stall') paintStall();
    else paintCompanion();
  }

  function open(opts = {}) {
    if (opts?.tab === 'stall' || opts?.tab === 'companion') tab = opts.tab;
    if (typeof opts?.focusRenameKind === 'string' && opts.focusRenameKind) {
      tab = 'companion';
      renameKind = opts.focusRenameKind;
      renameDraft = null;
      focusPending = true;
    }
    if (layers?.blocked) return false;
    if (opened) { render(); return true; }
    opened = true;
    const ok = layers?.open?.(el, PET_WIN_ID, () => { opened = false; });
    if (ok === false) { opened = false; return false; }
    render();
    return true;
  }

  function close() {
    if (!opened) return;
    layers?.close?.(PET_WIN_ID);
    opened = false;
  }

  function onResult(res) {
    if (res?.act === 'rename') {
      if (res.ok) { renameError = ''; renameDraft = null; }
      else renameError = petErrorText(res);
    } else if (res && res.ok === false) {
      say(petErrorText(res));
    }
    render();
  }

  const offs = [];
  if (client?.on) {
    offs.push(client.on('state', () => render()));
    offs.push(client.on('cfg', () => {
      if (!client.cfg?.on) {
        layers?.close?.(PET_UNSEAL_ID);
        layers?.close?.(PET_ADOPT_ID);
        close();
      }
      render();
    }));
    offs.push(client.on('result', onResult));
    offs.push(client.on('holder', () => {
      renameError = '';
      renameDraft = null;
      layers?.close?.(PET_UNSEAL_ID);
      layers?.close?.(PET_ADOPT_ID);
      close();
      render();
    }));
    offs.push(client.on('levelup', () => render()));
  }
  if (econClient?.on) offs.push(econClient.on('state', () => render()));

  render();

  return {
    el,
    get isOpen() { return opened; },
    open,
    close,
    toggle() { if (opened) close(); else open(); },
    render,
    openUnsealDialog,
    dispose() {
      for (const off of offs) { try { off?.(); } catch { /* ignore */ } }
      offs.length = 0;
      layers?.close?.(PET_UNSEAL_ID);
      layers?.close?.(PET_ADOPT_ID);
      close();
      el.remove?.();
    },
  };
}
