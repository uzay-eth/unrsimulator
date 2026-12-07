// Help says only what the running build has, the same way in every place (issues #177 and #37): the Help panel's
// controls (src/ui/help-rows.js), the About panel's short list (src/ui/modal.js controlsRows) and the System
// window's Help (src/mmo/index.js openHelp, systemHelpRows). Run: node --test src/mmo/help-rows.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { controlsRows } from '../ui/modal.js';

// loaded per test, so the About list's tests run on their own: the pure rows of src/ui/help-rows.js and the Controls
// rows of src/ui/help.js (keyboardRows, touchRows)
const rowsMod = async () => ({ ...(await import('../ui/help-rows.js')), ...(await import('../ui/help.js')) });

// the public build (deploy/public-build.env): snow, broom, photo mode, the MMO shell and the calm HUD on; the server
// offers no typing in chat and no whispers between players
const PUBLIC = { snow: true, broom: true, photo: true, mmo: true, calm: true, chat: false, pm: false, chatPanel: true };
const phone = { ...PUBLIC, mobile: true }, desk = { ...PUBLIC, mobile: false };
const OFF = { snow: false, broom: false, photo: false, mmo: false, calm: false, chat: false, pm: false, chatPanel: false, mobile: false };
const keyOf = (r) => r[0].keys || r[0].label;
const all = (rows) => rows.map((r) => [keyOf(r), r[1], r[2] || ''].join(' | ')).join('\n');
const row = (r) => ({ what: r[1], note: r[2] });

test('About list, phone, calm HUD: the Menu button, not top buttons or Bag and Help buttons', () => {
  const r = controlsRows(true, phone);
  const keys = r.map(([k]) => k);
  assert.ok(!keys.includes('Top buttons'), keys.join(', '));
  assert.ok(!keys.includes('Bag and Help buttons'), keys.join(', '));
  assert.ok(keys.includes('Menu button'));
  assert.ok(keys.includes('Scoop and Throw buttons'));
  assert.ok(keys.includes('Press and hold a person'));
});

test('About list, desktop: the rows of #188 in its words, and T, P, J and F', () => {
  const r = Object.fromEntries(controlsRows(false, desk));
  assert.equal(r['Right mouse button, held'], 'Turn the camera');
  assert.equal(r['Left click'], 'Walk there, or open a person\'s menu');
  assert.equal(r.Ctrl, 'Scoop snow; dive on the broom');
  assert.equal(r.T, 'Broom on / off');
  assert.equal(r.P, 'Photo mode');
  assert.equal(r.J, 'Quests');
  assert.equal(r.F, 'Aim and throw a snowball');
});

test('About list: a feature that is off has no row', () => {
  const k = controlsRows(false, OFF).map(([x]) => x);
  for (const x of ['Ctrl', 'F', 'T', 'P', 'J']) assert.ok(!k.includes(x), x);
  assert.deepEqual(Object.fromEntries(controlsRows(false, OFF))['Left click'], 'Walk there');
  const p = controlsRows(true, { ...OFF, mobile: true }).map(([x]) => x);
  for (const x of ['Broom button', 'Scoop and Throw buttons', 'Press and hold a person', 'Quest scrolls', 'Menu button']) assert.ok(!p.includes(x), x);
});

test('Help, keyboard: broom, photo mode, quests, snowballs and the person menu, each key once', async () => {
  const { keyboardRows } = await rowsMod();
  const r = keyboardRows(desk);
  const keys = r.map(keyOf);
  assert.equal(new Set(keys).size, keys.length, 'a key listed twice: ' + keys.join(', '));
  const by = Object.fromEntries(r.map((x) => [keyOf(x), row(x)]));
  assert.match(by.T.note, /Space climbs, Ctrl or X dives, Shift dashes/);
  assert.equal(by.P.what, 'Photo mode');
  assert.equal(by.J.what, 'Quests');
  assert.equal(by.F.what, 'Aim and throw a snowball');
  assert.equal(by['1 2 3'].note, '1 snowball, 2 wave and 3 broom, on the bar at the bottom.');
  // the rows #188 wrote, word for word
  assert.deepEqual([by['Right mouse button, held'].what, by['Right mouse button, held'].note], ['Turn the camera', 'Drag with it held: all the way round, and up and down. The wheel zooms.']);
  assert.deepEqual([by.Ctrl.what, by.Ctrl.note], ['Scoop snow', 'Hold it while you stand on snow. X works too. F aims and throws.']);
  assert.equal(by['Left click'].what, 'Walk there, or open a person\'s menu');
  assert.match(by['Left click'].note, /^Click the ground and you walk to that spot; W A S D stops it\. Click a person for .+\. A right click on a person opens the same menu\.$/);
  // the G row does not promise keys 1 to 7 for the Adventurer bar: with the MMO bar, 1 to 3 are its quick slots
  assert.doesNotMatch(by.G.note, /1 to 7/);
});

test('Help, person menu: Whisper only where the server offers whispers', async () => {
  const { keyboardRows, touchRows, systemHelpRows } = await rowsMod();
  for (const f of [desk, phone]) {
    const text = all(keyboardRows(f)) + '\n' + all(touchRows(f)) + '\n' + systemHelpRows(f).flat().join('\n');
    assert.doesNotMatch(text, /whisper/i, f.mobile ? 'phone' : 'desktop');
  }
  const lc = row(keyboardRows({ ...desk, pm: true }).find((r) => keyOf(r) === 'Left click'));
  assert.match(lc.note, /Click a person for whisper, duel invite and the rest\./); // #188's words when whispers are on
  assert.match(systemHelpRows({ ...desk, pm: true })[1][1], /^Whisper, duel invite/);
});

test('Help, touch, public build: the calm Menu button, the Scoop and Throw buttons, press and hold, quest scrolls', async () => {
  const { touchRows } = await rowsMod();
  const r = touchRows(phone);
  const keys = r.map(keyOf);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(!keys.includes('Top buttons'), 'the calm HUD has one Menu button');
  const menu = row(r.find((x) => keyOf(x) === 'Menu button'));
  assert.match(menu.note, /All tools: .*photo mode/);
  for (const k of ['Scoop button', 'Throw button', 'Press and hold a person', 'Quest scrolls', 'Broom button']) assert.ok(keys.includes(k), k);
  assert.doesNotMatch(all(r), /two fingers/); // nothing turns the camera with two fingers (src/ui/touch.js)
  const old = touchRows({ ...phone, calm: false }).map(keyOf);
  assert.ok(old.includes('Top buttons') && !old.includes('Menu button'));
});

test('Help: a feature that is off has no row and no tab', async () => {
  const { keyboardRows, touchRows, helpTabs } = await rowsMod();
  const k = keyboardRows(OFF).map(keyOf), t = touchRows(OFF).map(keyOf);
  for (const x of ['T', 'P', 'J', 'F', 'Ctrl', '1 2 3']) assert.ok(!k.includes(x), x);
  for (const x of ['Broom button', 'Scoop button', 'Throw button', 'Press and hold a person', 'Quest scrolls']) assert.ok(!t.includes(x), x);
  assert.ok(!helpTabs(OFF).some(([id]) => id === 'riding'));
  assert.ok(helpTabs(PUBLIC).some(([id]) => id === 'riding'));
  // snow off, broom on: Ctrl only dives
  const ctrl = row(keyboardRows({ ...OFF, broom: true }).find((r) => keyOf(r) === 'Ctrl'));
  assert.equal(ctrl.what, 'Dive on the broom');
});

test('System window Help, phone: touch rows only (no right click first, no quick slots, no keys)', async () => {
  const { systemHelpRows } = await rowsMod();
  const r = systemHelpRows(phone);
  assert.equal(r[0][0], 'Press and hold a person');
  for (const [k, v] of r) {
    assert.doesNotMatch(k, /click|^Esc$|^[1-9J]|^Ctrl$/i, k);
    assert.doesNotMatch(v, /quick slot/i, v);
  }
  assert.ok(r.some(([k, v]) => k === 'Photo mode' && v === 'Menu, then All tools, then Photo mode'));
});

test('System window Help, desktop: agrees with #188 (left or right click opens the person menu)', async () => {
  const { systemHelpRows } = await rowsMod();
  const r = Object.fromEntries(systemHelpRows(desk));
  assert.equal(r['Click a person'], 'Duel invite, friend, profile, block and report (left or right click)');
  assert.equal(r['Click the ground'], 'Walk there');
  assert.equal(r['Right mouse button, held'], 'Turn the camera');
  assert.equal(r.Ctrl, 'Scoop snow; dive on the broom');
  assert.equal(r['1 – 3'], 'Quick slots: 1 snowball, 2 wave and 3 broom');
  assert.equal(r.J, 'Quests');
});

test('helpFeatures: live values after the campus loads, the switches and URL before', async () => {
  const { helpFeatures } = await rowsMod();
  const cfg = { SNOWBALL: true, BROOM: true, PHOTO_MODE: true, MMO: true, UI_CALM: true };
  const none = new URLSearchParams('');
  assert.deepEqual(helpFeatures({ isMobile: true }, { cfg, params: none }),
    { mobile: true, snow: true, broom: true, photo: true, mmo: true, calm: true, chat: false, pm: false, chatPanel: false });
  // loaded: api.snow / api.fly decide (main.js sets them only when on)
  const live = helpFeatures({ world: {}, fly: {}, net: { features: { pm: true } } }, { cfg, params: none });
  assert.equal(live.snow, false); assert.equal(live.broom, true); assert.equal(live.pm, true);
  const q = helpFeatures({}, { cfg, params: new URLSearchParams('snow=0&broom=off&ui=off') });
  assert.equal(q.snow, false); assert.equal(q.broom, false); assert.equal(q.calm, false);
  assert.equal(helpFeatures({}, { cfg: {}, params: none, root: { classList: { contains: (c) => c === 'calm' } } }).calm, true);
});

// ---- after the review of PR #239 ----

test('About list, phone: photo mode has a row whenever photo mode is on, with where to find it', () => {
  const calm = controlsRows(true, phone);
  assert.deepEqual(calm.find(([, what]) => what === 'Photo mode'), ['Menu, then All tools, then Photo mode', 'Photo mode']);
  const calmNoMmo = controlsRows(true, { ...phone, mmo: false });
  assert.deepEqual(calmNoMmo.find(([, what]) => what === 'Photo mode'), ['Menu, then Photo mode', 'Photo mode']);
  const old = controlsRows(true, { ...phone, calm: false });
  assert.deepEqual(old.find(([, what]) => what === 'Photo mode'), ['The camera button at the top', 'Photo mode']);
  assert.equal(controlsRows(true, { ...phone, photo: false }).some(([k, what]) => /photo/i.test(k + what)), false);
});

test('Enter: no row where there is no chat panel; with whispers only it does not say typing is off', async () => {
  const { keyboardRows, helpFeatures, enterRow } = await rowsMod();
  const enter = (f) => keyboardRows(f).find((r) => keyOf(r) === 'Enter');
  assert.equal(enter({ ...desk, chatPanel: false }), undefined, 'offline, or a server with no chat, whispers or stream: Enter does nothing');
  assert.deepEqual(enter(desk).slice(1), ['Open the chat panel', 'Typing your own words is off here; G has quick phrases.']);
  const pmOnly = enter({ ...desk, pm: true });
  assert.equal(pmOnly[1], 'Open the chat panel');
  assert.match(pmOnly[2], /^Whispers are typed there/);
  assert.deepEqual(enter({ ...desk, chat: true }).slice(1), ['Chat']);
  assert.equal(enterRow({ chat: false, pm: false, chatPanel: false }), null);
  // the panel is on screen when the server offers typing, whispers or the read-only stream (src/ui/chat.js)
  const cfg = { MMO: true }, params = new URLSearchParams('');
  for (const [features, want] of [[{}, false], [{ stream: true }, true], [{ pm: true }, true], [{ chat: true }, true]]) assert.equal(helpFeatures({ net: { features } }, { cfg, params }).chatPanel, want, JSON.stringify(features));
  assert.equal(helpFeatures({}, { cfg, params }).chatPanel, false, 'no server');
});

test('quick slots: each word has its own key, and a slot that is off is not promised a key', async () => {
  const { keyboardRows, systemHelpRows, quickSlotKeys, quickSlotSentence } = await rowsMod();
  const slot = (f) => keyboardRows(f).find((r) => r[1] === 'Quick slots');
  assert.equal(keyOf(slot(desk)), '1 2 3');
  const noSnow = { ...desk, snow: false }, neither = { ...desk, snow: false, broom: false }, noBroom = { ...desk, broom: false };
  assert.equal(keyOf(slot(noSnow)), '2 3'); assert.equal(slot(noSnow)[2], '2 wave and 3 broom, on the bar at the bottom.');
  assert.equal(keyOf(slot(neither)), '2'); assert.equal(slot(neither)[2], '2 wave, on the bar at the bottom.');
  assert.equal(keyOf(slot(noBroom)), '1 2'); assert.equal(slot(noBroom)[2], '1 snowball and 2 wave, on the bar at the bottom.');
  const sys = (f) => systemHelpRows(f).find(([, what]) => /^Quick slots/.test(what));
  assert.deepEqual(sys(neither), ['2', 'Quick slots: 2 wave']);
  assert.deepEqual(sys(noSnow), ['2 3', 'Quick slots: 2 wave and 3 broom']);
  assert.equal(quickSlotKeys(desk), '1 2 3'); assert.equal(quickSlotSentence(desk), '1 snowball, 2 wave and 3 broom');
  // the slots' keys in the game itself (src/mmo/hud.js): 1 snowball, 2 wave, 3 broom
  const hud = (await import('node:fs')).readFileSync(new URL('./hud.js', import.meta.url), 'utf8');
  assert.match(hud, /key: '1', label: 'Snowball'/); assert.match(hud, /key: '2', label: 'Wave'/); assert.match(hud, /key: '3', label: 'Broom'/);
});

test('the Help body scrolls from the keyboard wherever the focus is in the panel', async () => {
  const { helpScrollTop } = await rowsMod();
  const at = { top: 100, page: 600, max: 1500 };
  assert.equal(helpScrollTop('ArrowDown', at), 140); assert.equal(helpScrollTop('ArrowUp', at), 60);
  assert.equal(helpScrollTop('PageDown', at), 640); assert.equal(helpScrollTop('PageUp', at), 0);
  assert.equal(helpScrollTop('End', at), 1500); assert.equal(helpScrollTop('Home', at), 0);
  assert.equal(helpScrollTop('PageDown', { top: 1400, page: 600, max: 1500 }), 1500, 'never past the end');
  for (const k of ['Enter', ' ', 'Tab', 'ArrowLeft', 'ArrowRight', 'a']) assert.equal(helpScrollTop(k, at), null, k + ' is not a scroll key');
});
