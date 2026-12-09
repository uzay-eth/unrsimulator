// Quad Attractions client UIs: icons, claw machine, food truck, busker (+ pill), buff HUD.
// No CSS import anywhere in these modules: node --test loads them with the fake DOM from src/econ/testdom.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setupDom, fire } from '../econ/testdom.mjs';
import { createLayers } from '../econ/layers.js';
import {
  CLAW_PRIZES, CLAW_COST, CLAW_DAILY_CAP, FOOD_MENU,
  BUSKER_TIP_PRESETS, BUSKER_TIP_MIN, BUSKER_TIP_MAX, BUSKER_TIP_DAILY_CAP, BUSKER_MUSIC_RADIUS_M,
  clawPrizeById, foodByBuffId,
} from '../../shared/quadfun.js';
import { keepsakeIconSvg, foodIconSvg, attractionIconSvg } from './icons.js';
import { createClawUi } from './claw-ui.js';
import { createTruckUi } from './truck-ui.js';
import { createBuskerUi } from './busker-ui.js';
import { createBuffHud } from './buff-hud.js';

const pid = (p) => String(p?.id ?? p?.kind ?? '');

function mockClient(stateOver = {}) {
  const ls = {};
  const client = {
    cfg: { on: true, profErrands: true },
    state: {
      ok: true, day: '2025-12-09', clawLeft: CLAW_DAILY_CAP, clawCap: CLAW_DAILY_CAP, clawCost: CLAW_COST,
      collection: [], buffs: [], tippedToday: 0, tipDailyCap: BUSKER_TIP_DAILY_CAP,
      board: [], dance: { bpm: 108, epochMs: 0, dancers: [] },
      ...stateOver,
    },
    calls: { playClaw: 0, buyFood: [], tipBusker: [] },
    playResult: { ok: true, prize: clawPrizeById('plush.wolf-pup'), clawLeft: 9 },
    on(ev, fn) { (ls[ev] ||= new Set()).add(fn); return () => ls[ev].delete(fn); },
    emit(ev, ...args) { for (const fn of [...(ls[ev] || [])]) fn(...args); },
    playClaw() { client.calls.playClaw += 1; return Promise.resolve(client.playResult); },
    buyFood(id) { client.calls.buyFood.push(id); return Promise.resolve({ ok: true, buff: { id: 'x' } }); },
    tipBusker(amount) { client.calls.tipBusker.push(amount); return Promise.resolve({ ok: true, amount, tippedToday: amount }); },
  };
  return client;
}

function mockEcon(silver = 100) {
  const ls = {};
  return {
    state: { silver },
    on(ev, fn) { (ls[ev] ||= new Set()).add(fn); return () => ls[ev].delete(fn); },
    emit(ev, ...a) { for (const fn of [...(ls[ev] || [])]) fn(...a); },
  };
}

function scene() {
  const dom = setupDom();
  const hud = dom.el('div');
  hud.className = 'ui-hud';
  dom.doc.body.append(hud);
  const layers = createLayers({ api: {}, doc: dom.doc, win: dom.win });
  return { ...dom, hud, layers };
}

async function flush() {
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
}

test('icons: all 12 keepsakes, 4 food items (by id and buff id), and 7 attraction glyphs are inline svg', () => {
  const kinds = CLAW_PRIZES.map(pid);
  assert.equal(kinds.length, 12);
  const seen = new Set();
  for (const k of kinds) {
    const s = keepsakeIconSvg(k);
    assert.match(s, /^<svg/, k);
    assert.ok(s.includes('</svg>'), k);
    seen.add(s);
  }
  assert.equal(seen.size, 12, 'every keepsake has distinct art');
  assert.equal(keepsakeIconSvg('wolf-pup'), keepsakeIconSvg('plush.wolf-pup'), 'last segment works too');
  assert.match(keepsakeIconSvg('mystery'), /^<svg/, 'unknown kind still gets the fallback plushie');

  assert.equal(FOOD_MENU.length, 4);
  for (const f of FOOD_MENU) {
    const byId = foodIconSvg(f.id);
    assert.match(byId, /^<svg/, f.id);
    assert.equal(foodIconSvg(f.buffId), byId, `buff id ${f.buffId} maps to the same art`);
  }
  assert.match(foodIconSvg('nope'), /^<svg/);

  const glyphs = ['photo', 'claw', 'truck', 'busker', 'music', 'mute', 'dance'];
  const seenA = new Set();
  for (const g of glyphs) {
    const s = attractionIconSvg(g);
    assert.match(s, /^<svg/, g);
    seenA.add(s);
  }
  assert.equal(seenA.size, glyphs.length, 'every attraction glyph is distinct');
  assert.match(attractionIconSvg('nope'), /^<svg/);
});

test('claw-ui: modal chrome, 12 odds totaling 100%, collection shelf, strict prize-copy hygiene', () => {
  const s = scene();
  const client = mockClient();
  const ui = createClawUi({
    client, econClient: mockEcon(100), layers: s.layers, toast: () => {}, doc: s.doc, win: s.win,
  });
  assert.equal(ui.isOpen(), false);
  assert.equal(ui.open(), true);
  assert.equal(ui.isOpen(), true);
  const el = ui.el;
  assert.ok(el.classList.contains('mmo-win') && el.classList.contains('qf-win') && el.classList.contains('qf-claw-win'));
  assert.equal(el.getAttribute('data-win'), 'qf-claw');
  assert.equal(el.getAttribute('role'), 'dialog');
  assert.equal(el.getAttribute('aria-label'), 'Wolf Pack Claw');
  assert.equal(el.querySelector('.qf-title').textContent, 'Wolf Pack Claw');
  assert.equal(el.querySelector('.qf-subtitle').textContent, 'Campus Keepsake Crane');
  assert.equal(el.querySelector('.qf-x').getAttribute('aria-label'), 'Close Wolf Pack Claw');

  const pcts = [...el.querySelectorAll('[data-qf-odds-pct]')].map((n) => parseFloat(n.textContent));
  assert.equal(pcts.length, 12, 'all 12 keepsakes show their exact odds');
  const sum = pcts.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 100) < 0.05, `odds total ${sum}`);
  for (const p of pcts) assert.ok(p > 0 && p <= 12.5, `sane per-item odds ${p}`);
  const groups = [...el.querySelectorAll('[data-qf-odds-group]')].map((g) => ({
    key: g.getAttribute('data-qf-odds-group'),
    name: g.querySelector('.qf-odds-group-name').textContent,
    pct: parseFloat(g.querySelector('.qf-odds-group-pct').textContent),
  }));
  assert.deepEqual(groups.map((g) => g.key), ['hat', 'plushie', 'keychain']);
  assert.deepEqual(groups.map((g) => g.name), ['Small Hats', 'Pet Plushies', 'Campus Keychains']);
  assert.deepEqual(groups.map((g) => g.pct), [18, 48, 34]);
  assert.match(el.textContent, /Every play drops a bound campus keepsake \u2014 no Wolf Bucks prizes, not tradeable\./);

  assert.equal(el.querySelector('[data-qf-collection-count]').textContent, 'My Collection (0 / 12)');
  assert.equal(el.querySelectorAll('[data-qf-keep]').length, 12);
  assert.equal(el.querySelectorAll('.qf-shelf-tile.is-sil').length, 12);
  for (const tile of el.querySelectorAll('[data-qf-keep]')) {
    assert.match(tile.querySelector('.qf-shelf-ico').innerHTML, /^<svg/);
    assert.equal(tile.getAttribute('aria-label'), 'Not collected yet');
  }

  assert.equal(el.querySelector('[data-qf-plays]').textContent, `Plays left today: ${CLAW_DAILY_CAP} / ${CLAW_DAILY_CAP}`);
  assert.equal(el.querySelector('[data-qf-wb]').textContent, '100 WB');
  const play = el.querySelector('[data-qf-claw-play]');
  assert.equal(play.textContent, `Drop the Claw \u00b7 ${CLAW_COST} WB`);
  assert.equal(play.disabled, false);

  // Strict copy hygiene: no forbidden words in anything the machine renders nor in its source.
  const FORBIDDEN = /\b(gambl\w*|bet|bets|betting|wager\w*|jackpot\w*|casino\w*|slot machine|payout\w*|loot\s?box\w*|win big|almost had it)\b/i;
  assert.doesNotMatch(el.textContent, FORBIDDEN);
  const src = readFileSync(fileURLToPath(new URL('./claw-ui.js', import.meta.url)), 'utf8');
  assert.doesNotMatch(src, FORBIDDEN);

  el.querySelector('.qf-x').click();
  assert.equal(ui.isOpen(), false, 'the \u00d7 button closes the window');
  ui.dispose();
});

test('claw-ui: a play runs the claw, reveals the won keepsake card, and the shelf follows state', async () => {
  const s = scene();
  const client = mockClient();
  const toasts = [];
  const anims = [];
  const ui = createClawUi({
    client, econClient: mockEcon(100), layers: s.layers, toast: (t) => toasts.push(t),
    onPlayAnim: (stage, prize) => anims.push(pid(prize)), doc: s.doc, win: s.win,
  });
  ui.open();
  client.playResult = { ok: true, prize: clawPrizeById('plush.raven'), clawLeft: 9 };
  ui.el.querySelector('[data-qf-claw-play]').click();
  await flush();
  assert.equal(client.calls.playClaw, 1);
  assert.deepEqual(anims, ['plush.raven'], 'onPlayAnim hook fired with the won prize');
  const card = ui.el.querySelector('[data-qf-claw-prize]');
  assert.equal(card.hidden, false);
  assert.match(card.querySelector('.qf-claw-prize-name').textContent, /Campus Raven Plushie/);
  assert.match(card.querySelector('.qf-claw-prize-tag').textContent, /Pet Plushie/);
  assert.match(card.textContent, /Saved to Bag!/);
  assert.match(card.querySelector('.qf-claw-prize-ico').innerHTML, /^<svg/);

  client.state = { ...client.state, clawLeft: 9, collection: ['plush.raven'] };
  client.emit('state');
  assert.equal(ui.el.querySelector('[data-qf-collection-count]').textContent, 'My Collection (1 / 12)');
  assert.equal(ui.el.querySelectorAll('.qf-shelf-tile.is-collected').length, 1);
  assert.equal(ui.el.querySelector('[data-qf-keep="plush.raven"] .qf-shelf-name').textContent, 'Campus Raven Plushie');
  assert.equal(ui.el.querySelector('[data-qf-plays]').textContent, 'Plays left today: 9 / 10');

  client.emit('result', { action: 'claw', ok: false, code: 'bag_full' });
  assert.ok(toasts.some((t) => /Bag is full/.test(t)), 'server error surfaces as a toast');
  ui.dispose();
});

test('claw-ui: drop button disables with a plain-English status when out of tries, short on WB, or off', () => {
  let s = scene();
  let client = mockClient({ clawLeft: 0 });
  let ui = createClawUi({ client, econClient: mockEcon(500), layers: s.layers, toast: () => {}, doc: s.doc, win: s.win });
  ui.open();
  let play = ui.el.querySelector('[data-qf-claw-play]');
  assert.equal(play.disabled, true);
  assert.match(ui.el.querySelector('[data-qf-claw-status]').textContent, /No plays left today/);
  play.click();
  assert.equal(client.calls.playClaw, 0, 'disabled button sends nothing');
  ui.dispose();

  s = scene();
  client = mockClient();
  const econ = mockEcon(10);
  ui = createClawUi({ client, econClient: econ, layers: s.layers, toast: () => {}, doc: s.doc, win: s.win });
  ui.open();
  play = ui.el.querySelector('[data-qf-claw-play]');
  assert.equal(play.disabled, true);
  assert.match(ui.el.querySelector('[data-qf-claw-status]').textContent, new RegExp(`Need ${CLAW_COST} WB`));
  play.click();
  assert.equal(client.calls.playClaw, 0);
  econ.state.silver = 100;
  econ.emit('state');
  assert.equal(ui.el.querySelector('[data-qf-claw-play]').disabled, false, 'WB top-up re-enables the button');
  ui.dispose();

  s = scene();
  client = mockClient();
  ui = createClawUi({ client, econClient: mockEcon(100), layers: s.layers, toast: () => {}, doc: s.doc, win: s.win });
  ui.open();
  client.cfg = { on: false, profErrands: true };
  client.emit('cfg');
  assert.equal(ui.isOpen(), false, 'cfg off closes the window');
  assert.equal(ui.open(), true);
  play = ui.el.querySelector('[data-qf-claw-play]');
  assert.equal(play.disabled, true);
  assert.match(ui.el.querySelector('[data-qf-claw-status]').textContent, /off right now/);
  ui.dispose();
});

test('truck-ui: four menu cards, live Active badge + Refresh, buyFood dispatch, non-stacking note', async () => {
  const s = scene();
  const client = mockClient({ buffs: [{ id: 'run_speed', expiresAt: Date.now() + 5 * 60 * 1000 }] });
  const econ = mockEcon(200);
  const ui = createTruckUi({ client, econClient: econ, layers: s.layers, toast: () => {}, doc: s.doc, win: s.win });
  ui.open();
  const el = ui.el;
  assert.equal(el.getAttribute('data-win'), 'qf-truck');
  assert.equal(el.getAttribute('role'), 'dialog');
  assert.equal(el.getAttribute('aria-label'), 'Sierra Bites Food Truck');
  assert.match(el.querySelector('.qf-title').textContent, /Sierra Bites Food Truck/);
  assert.match(el.querySelector('.qf-subtitle').textContent, /Chef Mateo/);
  assert.match(el.querySelector('.qf-truck-hello').textContent, /Chef Mateo/);
  assert.match(el.textContent, /Buffs do not stack past one of each and never grant Wolf Bucks\. Re-ordering refreshes the timer\./);
  assert.equal(el.querySelector('[data-qf-wb]').textContent, '200 WB');

  const cards = [...el.querySelectorAll('[data-qf-food]')].map((c) => c.getAttribute('data-qf-food'));
  assert.deepEqual(cards, FOOD_MENU.map((f) => f.id));
  assert.equal(cards.length, 4);
  for (const f of FOOD_MENU) {
    const card = el.querySelector(`[data-qf-food="${f.id}"]`);
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(card.querySelector('.qf-food-ico').innerHTML, /^<svg/);
    assert.match(card.querySelector('.qf-food-name').textContent, new RegExp(esc(f.name).slice(0, 8)));
    assert.match(card.textContent, new RegExp(esc(f.label || f.buffLabel)));
    assert.match(card.textContent, new RegExp(esc(f.effect)));
    assert.match(card.textContent, /min/);
    assert.match(card.querySelector('[data-qf-order]').textContent, new RegExp(`${f.price} WB`));
  }

  const tacos = el.querySelector('[data-qf-food="street-tacos"]');
  const badge = tacos.querySelector('[data-qf-food-active]');
  assert.equal(badge.hidden, false, 'live badge on the active buff');
  assert.match(badge.textContent, /^Active \u00b7 0[45]:[0-5]\d$/);
  const order = tacos.querySelector('[data-qf-order]');
  assert.match(order.textContent, /^Refresh \u00b7 18 WB$/, 're-ordering refreshes instead of stacking');
  order.click();
  await flush();
  assert.deepEqual(client.calls.buyFood, ['street-tacos']);

  const cocoa = el.querySelector('[data-qf-food="hot-cocoa"]');
  assert.equal(cocoa.querySelector('[data-qf-food-active]').hidden, true);
  assert.match(cocoa.querySelector('[data-qf-order]').textContent, /^Order \u00b7 12 WB$/);
  cocoa.querySelector('[data-qf-order]').click();
  await flush();
  assert.deepEqual(client.calls.buyFood, ['street-tacos', 'hot-cocoa']);

  // buff expires -> badge hides and the button is an Order again
  client.state = { ...client.state, buffs: [] };
  client.emit('state');
  assert.equal(el.querySelector('[data-qf-food="street-tacos"] [data-qf-food-active]').hidden, true);
  assert.match(el.querySelector('[data-qf-food="street-tacos"] [data-qf-order]').textContent, /^Order \u00b7 18 WB$/);

  // not enough WB -> disabled with a Need label
  econ.state.silver = 5;
  econ.emit('state');
  const churroBtn = el.querySelector('[data-qf-food="churro"] [data-qf-order]');
  assert.equal(churroBtn.disabled, true);
  assert.match(churroBtn.textContent, /Need 20 WB/);
  ui.dispose();
});

test('busker-ui: presets, custom tip validation, leaderboard, dance, mute/volume, proximity pill', async () => {
  const s = scene();
  const client = mockClient();
  const econ = mockEcon(500);
  const audioCalls = { muted: [], vols: [] };
  const audio = {
    _m: false, _v: 0.7,
    isMuted() { return this._m; },
    getVolume() { return this._v; },
    setMuted(b) { this._m = !!b; audioCalls.muted.push(!!b); },
    setVolume(v) { this._v = v; audioCalls.vols.push(v); },
  };
  let dances = 0;
  const ui = createBuskerUi({
    client, econClient: econ, audio, layers: s.layers, toast: () => {},
    onDance: () => { dances += 1; }, doc: s.doc, win: s.win,
  });
  assert.equal(ui.pill.parentNode, s.hud, 'pill mounts in .ui-hud');
  assert.equal(ui.pill.hidden, true, 'pill hidden before any proximity reading');

  ui.open();
  assert.equal(ui.isOpen(), true);
  assert.equal(ui.el.getAttribute('data-win'), 'qf-busker');
  assert.equal(ui.el.getAttribute('role'), 'dialog');
  assert.equal(ui.el.getAttribute('aria-label'), 'Street Busker Juno');
  assert.match(ui.el.querySelector('.qf-title').textContent, /Juno/);

  ui.updateProximity(4);
  assert.equal(ui.pill.hidden, true, 'pill stays hidden while the modal is open');
  ui.close();
  assert.equal(ui.isOpen(), false);
  assert.equal(ui.pill.hidden, false, `pill shows within ${BUSKER_MUSIC_RADIUS_M} m`);
  ui.updateProximity(BUSKER_MUSIC_RADIUS_M);
  assert.equal(ui.pill.hidden, false, 'exactly at the radius still shows');
  ui.updateProximity(BUSKER_MUSIC_RADIUS_M + 0.1);
  assert.equal(ui.pill.hidden, true, 'pill hides beyond the music radius');
  ui.updateProximity(30);
  assert.equal(ui.pill.hidden, true);

  ui.open();
  const el = ui.el;
  assert.match(el.querySelector('.qf-busker-hello').textContent, /Juno/);
  assert.match(el.textContent, /Pure campus tip \u2014 supports live Quad music!/);
  assert.equal(el.querySelector('[data-qf-tipped]').textContent, `Tipped today: 0 / ${BUSKER_TIP_DAILY_CAP} WB`);

  const presets = [...el.querySelectorAll('[data-qf-tip]')].map((b) => b.textContent);
  assert.deepEqual(presets, BUSKER_TIP_PRESETS.map((n) => `${n} WB`));
  el.querySelector('[data-qf-tip="50"]').click();
  await flush();
  assert.deepEqual(client.calls.tipBusker, [50]);

  const custom = el.querySelector('[data-qf-tip-custom]');
  assert.equal(custom.min, String(BUSKER_TIP_MIN));
  assert.equal(custom.max, String(BUSKER_TIP_MAX));
  custom.value = '300';
  el.querySelector('[data-qf-tip-go]').click();
  await flush();
  assert.deepEqual(client.calls.tipBusker, [50, 300], 'custom amount in range is sent');
  custom.value = '0';
  el.querySelector('[data-qf-tip-go]').click();
  await flush();
  assert.deepEqual(client.calls.tipBusker, [50, 300], 'out-of-range custom amount is not sent');
  assert.match(el.querySelector('[data-qf-tip-status]').textContent, new RegExp(`${BUSKER_TIP_MIN}\u2013${BUSKER_TIP_MAX} WB`));

  client.state = { ...client.state, tippedToday: BUSKER_TIP_DAILY_CAP };
  client.emit('state');
  assert.equal(el.querySelector('[data-qf-tip="5"]').disabled, true, 'daily cap disables tipping');
  assert.match(el.querySelector('[data-qf-tip-status]').textContent, /Daily tip limit reached/);
  client.state = { ...client.state, tippedToday: 0 };
  client.emit('state');

  assert.equal(el.querySelector('[data-qf-board-empty]').textContent, 'Be the first to tip Juno today!');
  client.state = { ...client.state, board: [
    { rank: 1, name: 'A. Student', total: 500 },
    { rank: 2, name: 'B. Student', total: 120 },
  ] };
  client.emit('board');
  const rows = [...el.querySelectorAll('[data-qf-board-row]')].map((r) => r.textContent);
  assert.equal(rows.length, 2);
  assert.match(rows[0], /1\. A\. Student \u2014 500 WB/);
  assert.equal(el.querySelector('[data-qf-board-empty]'), null);

  assert.equal(el.querySelector('[data-qf-dance-count]').hidden, true, 'no dancer badge at 0');
  client.state = { ...client.state, dance: { bpm: 108, epochMs: 0, dancers: [{ id: 'x' }, { id: 'y' }] } };
  client.emit('dance');
  assert.equal(el.querySelector('[data-qf-dance-count]').hidden, false);
  assert.equal(el.querySelector('[data-qf-dance-count]').textContent, '2 dancing');
  el.querySelector('[data-qf-dance]').click();
  assert.equal(dances, 1, 'dance button calls onDance');

  assert.equal(el.querySelector('[data-qf-mute]').textContent, 'Mute');
  el.querySelector('[data-qf-mute]').click();
  assert.deepEqual(audioCalls.muted, [true]);
  assert.equal(el.querySelector('[data-qf-mute]').textContent, 'Unmute');
  const vol = el.querySelector('[data-qf-vol]');
  assert.equal(vol.value, '70');
  vol.value = '40';
  fire(vol, 'input');
  assert.deepEqual(audioCalls.vols, [0.4], 'slider drives audio.setVolume(0..1)');

  ui.close();
  ui.updateProximity(5);
  assert.equal(ui.pill.hidden, false);
  const pillMute = ui.pill.querySelector('[data-qf-pill-mute]');
  assert.equal(pillMute.textContent, 'Unmute', 'pill mirrors the audio state');
  pillMute.click();
  assert.deepEqual(audioCalls.muted, [true, false]);
  assert.equal(ui.pill.querySelector('[data-qf-pill-mute]').textContent, 'Mute');
  const pvol = ui.pill.querySelector('[data-qf-pill-vol]');
  pvol.value = '25';
  fire(pvol, 'input');
  assert.deepEqual(audioCalls.vols, [0.4, 0.25]);
  ui.pill.querySelector('[data-qf-pill-dance]').click();
  assert.equal(dances, 2, 'pill dance works without opening the panel');
  assert.equal(ui.isOpen(), false);
  ui.pill.querySelector('[data-qf-pill-tip]').click();
  assert.equal(ui.isOpen(), true, 'pill tip opens Juno\u2019s panel');
  ui.dispose();
});

test('buff-hud: hidden when empty, chips with live MM:SS, in-place tick, clean expiry', () => {
  const s = scene();
  let t = 1_000_000;
  const client = mockClient();
  const lbl = (id) => { const f = foodByBuffId(id); return f.shortLabel || f.label || f.buffLabel; };
  const hud = createBuffHud({ client, now: () => t, doc: s.doc });
  assert.equal(hud.el.parentNode, s.hud, 'mounts in .ui-hud');
  assert.equal(hud.el.getAttribute('data-qf-buff-hud'), '');
  assert.equal(hud.el.hidden, true, 'hidden with no active buffs');

  client.state = { ...client.state, buffs: [
    { id: 'warm_hands', expiresAt: t + 600000 },
    { id: 'run_speed', expiresAt: t + 300000 },
  ] };
  client.emit('state');
  assert.equal(hud.el.hidden, false);
  const ids = [...hud.el.querySelectorAll('[data-qf-buff]')].map((c) => c.getAttribute('data-qf-buff'));
  assert.deepEqual(ids, ['run_speed', 'warm_hands'], 'chips sorted by soonest expiry');
  const warm = hud.el.querySelector('[data-qf-buff="warm_hands"]');
  assert.equal(warm.querySelector('.qf-buff-label').textContent, lbl('warm_hands'));
  assert.equal(warm.querySelector('.qf-buff-time').textContent, '10:00');
  assert.match(warm.querySelector('.qf-buff-ico').innerHTML, /^<svg/);
  const run = hud.el.querySelector('[data-qf-buff="run_speed"]');
  assert.equal(run.querySelector('.qf-buff-label').textContent, lbl('run_speed'));
  assert.equal(run.querySelector('.qf-buff-time').textContent, '05:00');

  t += 61000;
  hud.tick();
  const warmAfter = hud.el.querySelector('[data-qf-buff="warm_hands"]');
  assert.equal(warmAfter, warm, 'tick() rewrites the countdown without rebuilding the chip');
  assert.equal(warmAfter.querySelector('.qf-buff-time').textContent, '08:59');
  assert.equal(hud.el.querySelector('[data-qf-buff="run_speed"] .qf-buff-time').textContent, '03:59');
  hud.render();
  assert.equal(hud.el.querySelector('[data-qf-buff="warm_hands"]'), warm, 'render() with an unchanged set keeps the nodes');

  t += 240000;
  hud.tick();
  assert.equal(hud.el.querySelector('[data-qf-buff="run_speed"]'), null, 'expired buff chip is removed');
  assert.equal(hud.el.querySelector('[data-qf-buff="warm_hands"] .qf-buff-time').textContent, '04:59');
  assert.equal(hud.el.hidden, false);

  t += 300000;
  hud.tick();
  assert.equal(hud.el.hidden, true, 'hides again when the last buff expires');
  assert.equal(hud.el.querySelectorAll('[data-qf-buff]').length, 0);

  client.state = { ...client.state, buffs: [{ id: 'cider_glow', expiresAt: t + 480000 }] };
  client.emit('state');
  assert.equal(hud.el.hidden, false);
  const glow = hud.el.querySelector('[data-qf-buff="cider_glow"]');
  assert.equal(glow.querySelector('.qf-buff-label').textContent, lbl('cider_glow'));
  assert.equal(glow.querySelector('.qf-buff-time').textContent, '08:00');
  hud.dispose();
});
