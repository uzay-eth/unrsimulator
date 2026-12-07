// Level and experience with the game open in several tabs (#79, #51): nothing a tab earned is lost, nothing is paid
// twice. The tabs are those of src/mmo/tabs-kit.mjs: one stored record, each tab's own view of it, events that arrive
// later, shared Web Locks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createProgress, readLedger, writeLedger, mergeLedger, takePlain, sumsOf, levelOf, totalOf, xpToNext, XP_RULES } from '../progress/index.js';
import { createProfile } from './tabs-kit.mjs';

const KEY = 'unr.progress.v1';         // the plain record, the one the version before reads and writes
const PARTS = 'unr.progress.parts.v1'; // this version's parts
// two named buildings 400 m apart, one landmark
const world = () => ({
  buildings: [{ id: 'b1', fp: [[0, 0], [20, 0], [20, 20], [0, 20]] }, { id: 'b2', fp: [[400, 0], [420, 0], [420, 20], [400, 20]] }],
  places: [{ kind: 'building', ref: 'b1', name: 'Hall One', x: 10, z: 10 }, { kind: 'building', ref: 'b2', name: 'Hall Two', x: 410, z: 10 }],
});
const LANDMARKS = [{ id: 'lm1', name: 'The Statue', x: 200, z: 200, r: 25 }];
function openTab(profile) {
  const tab = profile.open();
  tab.progress = createProgress({ world: world(), events: null }, LANDMARKS, tab.env);
  tab.total = () => totalOf(tab.progress.level, tab.progress.xp);
  // stand at a point for a moment, on foot: places in reach are found
  tab.standAt = (x, z) => tab.progress.update(0.6, { x, z, mode: 'walk', grounded: true }, true);
  return tab;
}
// what the stored plain record says, and what the stored parts add up to
const stored = (profile) => { const v = profile.json(KEY); return v ? totalOf(v.level, v.xp) : 0; };
const storedParts = (profile) => sumsOf(readLedger(profile.raw(PARTS))).xp;
const saves = (profile) => profile.writesTo(PARTS); // a save writes the parts once (and the plain record once)
// a tab of the version before: it reads the plain record once, keeps its own copy, and writes the whole copy
function openOldTab(profile) {
  const tab = profile.open();
  const v = JSON.parse(tab.storage.getItem(KEY) || 'null') || {};
  const st = { total: totalOf(v.level, v.xp), buildings: [...(v.buildings || [])], landmarks: [...(v.landmarks || [])], npcs: [...(v.npcs || [])], metres: v.metres || 0, minutes: v.minutes || 0 };
  tab.earn = (n) => { st.total += n; };
  // a place is found once: not when this copy already lists it (it read the list when its page loaded)
  tab.find = (id) => {
    const list = id.startsWith('lm') ? st.landmarks : st.buildings;
    if (list.includes(id)) return false;
    list.push(id); st.total += id.startsWith('lm') ? XP_RULES.landmark : XP_RULES.building;
    return true;
  };
  tab.save = () => { const l = levelOf(st.total); tab.storage.setItem(KEY, JSON.stringify({ level: l.level, xp: l.xp, buildings: st.buildings, landmarks: st.landmarks, npcs: st.npcs, metres: st.metres, minutes: st.minutes })); };
  return tab;
}


test('the level sum and the level agree with the old rule (40 + 20 per level), both ways', () => {
  assert.deepEqual(levelOf(0), { level: 1, xp: 0 });
  assert.deepEqual(levelOf(59), { level: 1, xp: 59 });
  assert.deepEqual(levelOf(60), { level: 2, xp: 0 });
  for (const [level, xp] of [[1, 0], [1, 59], [2, 0], [7, 33], [12, 279], [60, 0], [60, 1240]]) {
    assert.deepEqual(levelOf(totalOf(level, xp)), { level, xp }, `level ${level}, ${xp} XP`);
  }
  assert.equal(levelOf(1e9).level, 60, 'the last level is the cap');
  assert.equal(levelOf(1e9).xp, xpToNext(60), 'and the experience inside it stops at its bar');
});

// The reproduction of issue #79, with the browser's own globals (so the same test runs on the code before the fix:
// there the last assertion reads 0).
test('#79: experience earned in tab A is still there after tab B, opened earlier, saves', async () => {
  const prev = { ls: globalThis.localStorage, add: globalThis.addEventListener };
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const listeners = { a: [], b: [] };
  let into = listeners.a;
  globalThis.addEventListener = (type, cb) => into.push([type, cb]);
  const fire = (who, type) => { for (const [t, cb] of listeners[who]) if (t === type) cb({}); };
  try {
    const ctx = () => ({ world: { places: [], buildings: [] }, events: null });
    into = listeners.a; const a = createProgress(ctx(), []);
    into = listeners.b; createProgress(ctx(), []);
    a.grant(15);
    fire('a', 'pagehide');                // tab A saves
    assert.equal(JSON.parse(store.get(KEY)).xp, 15, 'tab A saved its 15 XP');
    fire('b', 'pagehide');                // tab B, which loaded before that, saves when it is closed
    into = []; const c = createProgress(ctx(), []);
    assert.equal(c.xp, 15, 'the 15 XP of tab A survive the save of tab B');
  } finally {
    if (prev.ls === undefined) delete globalThis.localStorage; else globalThis.localStorage = prev.ls;
    if (prev.add === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prev.add;
  }
});

test('both tabs earn: the record holds the sum, and each tab shows it once the other has saved', async () => {
  const profile = createProfile();
  const a = openTab(profile), b = openTab(profile);
  await profile.settle();
  a.progress.grant(15); b.progress.grant(30);
  a.progress.save(); b.progress.save();
  profile.deliver();
  assert.equal(stored(profile), 45);
  assert.equal(a.total(), 45, 'tab A shows both');
  assert.equal(b.total(), 45, 'tab B shows both');
  const c = openTab(profile);
  assert.equal(c.total(), 45, 'a tab opened later reads the sum');
});

test('#51: a building found in both tabs before either saw the other is paid once', async () => {
  const profile = createProfile();
  const a = openTab(profile), b = openTab(profile);
  await profile.settle();
  a.standAt(10, 10); b.standAt(10, 10);
  assert.equal(a.progress.xp, XP_RULES.building); assert.equal(b.progress.xp, XP_RULES.building);
  a.progress.save(); b.progress.save(); profile.deliver();
  assert.equal(stored(profile), XP_RULES.building, 'one payment in the record');
  assert.equal(a.total(), XP_RULES.building); assert.equal(b.total(), XP_RULES.building);
  assert.deepEqual(profile.json(KEY).buildings, ['b1']);
  // tab B then finds the second building, tab A the landmark and a person: all different deeds, all paid
  b.standAt(410, 10); a.standAt(200, 200); a.progress.talked({ id: 3, name: 'Clara' }); b.progress.talked({ id: 3, name: 'Clara' });
  a.progress.save(); b.progress.save(); profile.deliver();
  const want = XP_RULES.building * 2 + XP_RULES.landmark + XP_RULES.npc;
  assert.equal(stored(profile), want);
  assert.equal(a.total(), want); assert.equal(b.total(), want);
  assert.deepEqual(a.progress.discovered, { buildings: 2, landmarks: 1, npcs: 1 });
  assert.deepEqual(b.progress.discovered, { buildings: 2, landmarks: 1, npcs: 1 });
});

test('#51: a quest paid by its key is paid once, whichever tabs finish it, and never again after they have met', async () => {
  const profile = createProfile();
  const a = openTab(profile), b = openTab(profile);
  await profile.settle();
  assert.equal(a.progress.pay('quest:first-building', 60), true);
  assert.equal(b.progress.pay('quest:first-building', 60), true, 'tab B has not seen tab A yet: it pays in its own view');
  a.progress.save(); b.progress.save(); profile.deliver();
  assert.equal(stored(profile), 60, 'the record holds one payment');
  assert.equal(a.total(), 60); assert.equal(b.total(), 60);
  assert.equal(a.progress.pay('quest:first-building', 60), false, 'paid already');
  assert.equal(a.progress.paid('quest:first-building'), true);
  // a tab that has seen the payment does not pay at all
  assert.equal(a.progress.pay('quest:keck', 80), true);
  a.progress.save(); profile.deliver();
  assert.equal(b.progress.pay('quest:keck', 80), false);
  assert.equal(b.total(), 140);
  // a key recorded with nothing (a quest paid by an older version) is not paid later
  assert.equal(b.progress.pay('quest:old', 0), true);
  assert.equal(b.progress.pay('quest:old', 100), false);
  b.progress.save(); profile.deliver();
  assert.equal(a.progress.pay('quest:old', 100), false);
  assert.equal(stored(profile), 140);
});

test('a record of the version before is taken over as it is, and that version can still read what is saved now', async () => {
  const profile = createProfile();
  profile.set(KEY, JSON.stringify({ level: 7, xp: 33, buildings: ['b1'], landmarks: ['lm1'], npcs: ['3'], metres: 5120, minutes: 44 }));
  const a = openTab(profile);
  await profile.settle();
  assert.equal(a.progress.level, 7); assert.equal(a.progress.xp, 33);
  assert.deepEqual(a.progress.discovered, { buildings: 1, landmarks: 1, npcs: 1 });
  a.standAt(10, 10); a.progress.talked({ id: 3, name: 'Clara' });
  assert.equal(a.progress.xp, 33, 'a building and a person the old record has are not paid again');
  a.standAt(410, 10);
  a.progress.grant(10);
  a.progress.save();
  const rec = profile.json(KEY);
  // the fields the version before reads
  assert.equal(rec.level, 7); assert.equal(rec.xp, 33 + XP_RULES.building + 10);
  assert.deepEqual(rec.buildings.sort(), ['b1', 'b2']); assert.deepEqual(rec.landmarks, ['lm1']); assert.deepEqual(rec.npcs, ['3']);
  assert.equal(rec.metres, 5120); assert.equal(rec.minutes, 44);
  assert.equal(rec.v, 2);
  // read again by this version: the same
  const b = openTab(profile);
  assert.equal(b.progress.level, 7); assert.equal(b.progress.xp, 33 + XP_RULES.building + 10);
});

test('a tab still running the version before writes over the record: the larger sum is kept, not both', async () => {
  const profile = createProfile();
  profile.set(KEY, JSON.stringify({ level: 2, xp: 10, buildings: [], landmarks: [], npcs: [], metres: 0, minutes: 0 }));
  const a = openTab(profile);
  await profile.settle();
  a.progress.grant(20); a.progress.pay('quest:keck', 80); a.progress.save();
  const mine = totalOf(2, 10) + 100;
  assert.equal(a.total(), mine);
  // the old tab reads our record (so its numbers hold ours), earns 5 more and finds a building, and writes its own copy
  const oldTab = openOldTab(profile);
  oldTab.earn(5); oldTab.find('b1'); oldTab.save();
  assert.equal(profile.json(KEY).v, undefined, 'the plain record is the old tab’s for a moment');
  profile.deliver();
  assert.equal(a.total(), mine + 5 + XP_RULES.building, 'the old tab’s sum, which already holds ours');
  assert.equal(stored(profile), mine + 5 + XP_RULES.building, 'and the record is this version’s again');
  assert.equal(profile.json(KEY).v, 2);
  assert.deepEqual(profile.json(KEY).buildings, ['b1']);
  a.standAt(10, 10);
  assert.equal(a.total(), mine + 5 + XP_RULES.building, 'the building the old tab found is not paid again');
  // an old tab that knows less than we do changes nothing
  oldTab.storage.setItem(KEY, JSON.stringify({ level: 1, xp: 3, buildings: [], landmarks: [], npcs: [], metres: 0, minutes: 0 }));
  profile.deliver();
  assert.equal(a.total(), mine + 5 + XP_RULES.building);
  assert.equal(stored(profile), mine + 5 + XP_RULES.building);
  assert.equal(storedParts(profile), mine + 5 + XP_RULES.building);
  // that tab was open before this version's tab earned its 100 (it had read level 2, 10 XP) and has earned 30 by itself:
  // its copy says less than ours, so nothing of it is taken (the larger sum, not both)
  oldTab.storage.setItem(KEY, JSON.stringify({ level: 2, xp: 40, buildings: [], landmarks: [], npcs: [], metres: 0, minutes: 0 }));
  profile.deliver();
  assert.equal(stored(profile), mine + 5 + XP_RULES.building);
});

test('a level reached in another tab is announced here once, as a level from elsewhere; the level never goes down', async () => {
  const profile = createProfile();
  const a = openTab(profile), b = openTab(profile);
  await profile.settle();
  const ups = [];
  b.progress.on('levelup', (d) => ups.push(d));
  const xps = [];
  b.progress.on('xp', (d) => xps.push(d));
  a.progress.grant(60 + 80 + 5); // levels 2 and 3
  a.progress.save(); profile.deliver();
  assert.deepEqual(ups, [{ level: 2, synced: true }, { level: 3, synced: true }]);
  assert.deepEqual(xps, [], 'no experience pop for what another tab earned');
  assert.equal(b.progress.level, 3); assert.equal(b.progress.xp, 5);
  profile.deliver(); b.progress.save(); profile.deliver();
  assert.equal(ups.length, 2, 'announced once');
  // its own level-up is a plain one
  b.progress.grant(xpToNext(3));
  assert.deepEqual(ups[2], { level: 4 });
});

test('two saves in the same instant: with a slot of its own, no tab loses what it earned', async () => {
  const profile = createProfile();
  const a = openTab(profile), b = openTab(profile);
  await profile.settle();
  assert.deepEqual(profile.heldLocks(), [KEY + '.s0', KEY + '.s1'], 'each tab holds its own slot');
  a.progress.grant(7); b.progress.grant(11);
  a.progress.pay('quest:keck', 80); b.progress.pay('quest:library', 60);
  // neither tab has heard of the other's write when it writes: tab B's record replaces tab A's in the storage
  a.progress.save(); b.progress.save();
  assert.equal(stored(profile), 11 + 60, 'the storage holds only tab B’s record for now');
  profile.deliver();
  assert.equal(stored(profile), 7 + 11 + 80 + 60, 'tab A noticed and wrote the record with both');
  assert.equal(a.total(), 158); assert.equal(b.total(), 158);
  assert.equal(storedParts(profile), 158);
  const before = saves(profile);
  profile.deliver(); a.progress.save(); b.progress.save(); profile.deliver();
  assert.equal(saves(profile) - before, 2, 'the tabs do not keep writing to each other');
  assert.equal(stored(profile), 158);
});

test('without Web Locks the tabs share one slot: saves one after the other are exact, a collision never doubles', async () => {
  const profile = createProfile({ locks: false });
  const a = openTab(profile), b = openTab(profile);
  a.progress.grant(7); a.progress.save(); profile.deliver();
  b.progress.grant(11); b.progress.save(); profile.deliver();
  assert.equal(stored(profile), 18); assert.equal(a.total(), 18); assert.equal(b.total(), 18);
  assert.deepEqual(Object.keys(profile.json(PARTS).flow), ['x']);
  // the same instant: one of the two additions can be lost, never counted twice; deeds are never lost
  a.progress.grant(5); b.progress.grant(9); a.progress.pay('quest:keck', 80); b.progress.pay('quest:library', 60);
  a.progress.save(); b.progress.save(); profile.deliver();
  const sum = stored(profile);
  assert.ok(sum >= 18 + 9 + 140 && sum <= 18 + 14 + 140, `between the larger addition and both, got ${sum}`);
  assert.equal(a.total(), sum); assert.equal(b.total(), sum);
});

test('a closed tab frees its slot, a later tab takes it up and goes on from its number; the record stays small', async () => {
  const profile = createProfile();
  const keeper = openTab(profile);
  await profile.settle();
  let want = 0;
  for (let i = 0; i < 40; i++) {
    const t = openTab(profile);
    await profile.settle();
    t.progress.grant(3); want += 3;
    if (i % 2) { keeper.progress.grant(1); want += 1; }
    t.close();               // saves on pagehide
    profile.deliver();
    await profile.settle();
  }
  keeper.progress.save(); profile.deliver();
  assert.equal(stored(profile), want);
  assert.equal(keeper.total(), want);
  assert.deepEqual(Object.keys(profile.json(PARTS).flow).sort(), ['s0', 's1'], 'forty tabs, two slots');
  assert.deepEqual(profile.heldLocks(), [KEY + '.s0']);
});

test('metres and minutes add up over tabs like experience', async () => {
  const profile = createProfile();
  const a = openTab(profile), b = openTab(profile);
  await profile.settle();
  const walk = (tab, from, n) => { for (let i = 0; i <= n; i++) tab.progress.update(1, { x: 1000 + from + i * 5, z: 900, mode: 'walk', grounded: true }, true); };
  walk(a, 0, 60);   // 300 m, 61 s
  walk(b, 0, 125);  // 625 m, 126 s
  a.progress.save(); b.progress.save(); profile.deliver();
  const rec = profile.json(KEY);
  assert.equal(rec.metres, 925);
  assert.equal(rec.minutes, 3);
  assert.equal(stored(profile), 12 + 25 + 3 * XP_RULES.perMinute);
});

test('a tab in the background writes at once what the record lacks; a hidden tab saves when it is hidden', async () => {
  const profile = createProfile();
  const a = openTab(profile), b = openTab(profile);
  await profile.settle();
  b.progress.pay('quest:keck', 80);
  b.hidden = true; b.fire('visibilitychange');
  assert.equal(stored(profile), 80, 'saved when the tab was hidden, without waiting for a frame');
  // tab A's stale record lands after it (tab A has not heard of tab B yet)
  a.progress.grant(4); a.progress.save();
  assert.equal(stored(profile), 4);
  profile.deliver(); // tab B never gets a frame, yet it puts its quest back
  assert.equal(stored(profile), 84);
});

test('the stored record: merging is the same in any order and any number of times; rubbish reads as empty', () => {
  const A = readLedger(JSON.stringify({ buildings: ['b1'], landmarks: [], npcs: [],
    v: 2, base: { xp: 100, metres: 10, minutes: 1 }, top: { xp: 200, metres: 0, minutes: 5 }, deeds: { 'b:b1': 15, 'quest:keck': 80 }, flow: { s0: [5, 100, 2], x: [1, 0, 0] } }));
  const B = readLedger(JSON.stringify({ buildings: ['b2'], landmarks: ['lm1'], npcs: ['3'],
    v: 2, base: { xp: 100, metres: 10, minutes: 1 }, top: { xp: 150, metres: 300, minutes: 0 }, deeds: { 'b:b2': 15, 'quest:keck': 80, 'l:lm1': 60 }, flow: { s0: [3, 120, 1], s1: [9, 9, 9] } }));
  const copy = (L) => readLedger(writeLedger(L));
  const ab = copy(A); assert.equal(mergeLedger(ab, B), true);
  const ba = copy(B); assert.equal(mergeLedger(ba, A), true);
  assert.equal(writeLedger(ab), writeLedger(readLedger(writeLedger(ab))), 'writing and reading changes nothing');
  assert.deepEqual(sumsOf(ab), sumsOf(ba));
  assert.equal(writeLedger(readLedger(writeLedger(ba))).length, writeLedger(ab).length);
  assert.deepEqual([ab.top, ba.top], [{ xp: 200, metres: 300, minutes: 5 }, { xp: 200, metres: 300, minutes: 5 }], 'the largest totals written');
  assert.deepEqual(sumsOf(ab), { xp: 100 + 15 + 15 + 80 + 60 + 5 + 9 + 1, metres: 10 + 120 + 9, minutes: 1 + 2 + 9 });
  const again = copy(ab);
  assert.equal(mergeLedger(again, B), true, 'still holds what B lacks');
  assert.equal(mergeLedger(again, ab), false, 'nothing new the second time');
  assert.equal(writeLedger(again), writeLedger(ab));
  for (const junk of [null, '', 'x', '[1,2', '[]', '7', '{"v":2}', '{"v":2,"base":{"xp":"NaN"},"deeds":[1],"flow":{"zz":[1,2,3],"s1":"a"}}', '{"level":-5,"xp":-9}']) {
    const L = readLedger(junk);
    assert.deepEqual(sumsOf(L), { xp: 0, metres: 0, minutes: 0 }, 'empty for ' + junk);
    takePlain(L, junk, true);
    assert.deepEqual(sumsOf(L), { xp: 0, metres: 0, minutes: 0 }, 'and as a plain record, for ' + junk);
  }
  // the plain record of the version before: what exceeds the largest total this version wrote is taken, once
  const P = readLedger(JSON.stringify({ v: 2, base: { xp: 40 }, top: { xp: 100 }, flow: { s0: [60, 0, 0] } }));
  assert.deepEqual(takePlain(P, JSON.stringify({ level: 2, xp: 40, v: 2 })), { mine: true, total: { xp: 100, metres: 0, minutes: 0 }, found: { buildings: new Set(), landmarks: new Set(), npcs: new Set() }, changed: false }, 'this version’s own record says nothing new');
  assert.equal(takePlain(P, JSON.stringify({ level: 2, xp: 90, buildings: ['b1'] })).changed, true);
  assert.deepEqual([sumsOf(P).xp, P.base.xp, P.top.xp, [...P.buildings]], [150, 90, 150, ['b1']]);
  assert.equal(takePlain(P, JSON.stringify({ level: 2, xp: 90, buildings: ['b1'] })).changed, false, 'the same record again: nothing');
  assert.equal(takePlain(P, JSON.stringify({ level: 1, xp: 5 })).changed, false, 'a record that says less: nothing');
  assert.equal(sumsOf(P).xp, 150);
  const big = readLedger(JSON.stringify({ v: 2, base: { xp: 1e308 * 10, metres: -3, minutes: 2.7 }, deeds: { a: 1e9, b: -4 }, flow: { s0: [1.9, 2.9, 3.9] } }));
  assert.deepEqual(sumsOf(big), { xp: 5000 + 0 + 1, metres: 2, minutes: 2 + 3 }, 'numbers are bounded and whole');
});

// Many tabs doing things in a random order, events arriving at random moments, tabs closing and opening: at the end
// every tab and the record hold exactly what was earned (each grant once, each deed once).
test('two tabs closed in the same instant, one of them with nothing new: the last save of the other stays', async () => {
  const profile = createProfile();
  const a = openTab(profile), b = openTab(profile);
  await profile.settle();
  a.progress.grant(100); a.progress.pay('quest:first-building', 60); a.standAt(10, 10);
  const before = saves(profile);
  a.close();                               // it saves as it goes
  assert.equal(saves(profile), before + 1);
  assert.equal(stored(profile), 100 + 60 + XP_RULES.building);
  b.close();                               // the same instant: tab B has not heard of that save, and has nothing of its own to write
  assert.equal(saves(profile), before + 1, 'tab B wrote nothing');
  assert.equal(stored(profile), 100 + 60 + XP_RULES.building, 'nothing of tab A is written over');
  const c = openTab(profile);
  assert.equal(c.total(), 100 + 60 + XP_RULES.building);
  assert.deepEqual(c.progress.discovered, { buildings: 1, landmarks: 0, npcs: 0 });
});

test('known limit: two tabs that both have something unsaved and close in the same instant keep one of the two, never more than was earned', async () => {
  const profile = createProfile();
  const a = openTab(profile), b = openTab(profile);
  await profile.settle();
  a.progress.grant(30); b.progress.grant(50);
  a.close(); b.close();                    // neither hears the other, and no tab is left to put the two together
  assert.ok(stored(profile) === 50 || stored(profile) === 80, 'stored: ' + stored(profile));
  assert.ok(stored(profile) <= 80);
});

test('a save that fails (storage full) is tried again at the next save, without anything new being earned', async () => {
  const profile = createProfile();
  const a = openTab(profile);
  await profile.settle();
  const setItem = a.storage.setItem;
  a.storage.setItem = () => { throw new Error('QuotaExceededError'); };
  a.progress.grant(25);
  a.progress.save();
  assert.equal(profile.raw(KEY), null, 'the write failed');
  assert.equal(a.total(), 25, 'the tab still has it');
  a.storage.setItem = setItem;             // room again
  const far = { x: 5000, z: 5000, mode: 'walk', grounded: true };
  a.progress.update(3, far, true); a.progress.update(3, far, true); // six seconds pass, nothing is earned
  assert.equal(stored(profile), 25, 'the next save wrote it');
  const writes = profile.writes;
  a.progress.update(3, far, true); a.progress.update(3, far, true);
  assert.equal(profile.writes, writes, 'and after a save that worked, a tab with nothing new does not keep writing');
});

test('a damaged record cannot make the sums endless: numbers are capped, slot names are the sixteen and the shared one', async () => {
  const sane = (L) => { const s = sumsOf(L); for (const k of ['xp', 'metres', 'minutes']) assert.ok(Number.isFinite(s[k]) && s[k] >= 0, k + ': ' + s[k]); return s; };
  assert.equal(totalOf(1, 'Infinity'), 0);
  assert.equal(totalOf(1, '1e309'), 0);
  assert.equal(totalOf(60, 1e308), totalOf(60, 1e9));
  assert.deepEqual(levelOf(Infinity), { level: 1, xp: 0 });
  assert.deepEqual(levelOf(1e308), { level: 60, xp: xpToNext(60) });
  { const E = readLedger(null); takePlain(E, '{"level":1,"xp":"Infinity"}', true); assert.equal(sane(E).xp, 0); }
  const huge = JSON.stringify({ v: 2, top: { xp: 1e308, metres: '1e999', minutes: -1 }, base: { xp: 1e308, metres: 1e308, minutes: 1e308 }, deeds: { a: 1e308 }, flow: { s0: [1e308, 1e308, 1e308], s1: [1e308, 1e308, 1e308], x: ['Infinity', '1e999', -5] } });
  const L = readLedger(huge);
  const sums = sane(L);
  assert.equal(L.deeds.get('a'), 5000);
  assert.deepEqual(L.flow.get('x'), [0, 0, 0]);
  // an older plain record meets it: still finite, still the last level
  takePlain(L, { level: 3, xp: 10 });
  assert.deepEqual(sane(L), sums);
  takePlain(L, { level: 60, xp: 1e308, metres: 1e308, minutes: 'Infinity' });
  sane(L);
  assert.equal(levelOf(sumsOf(L).xp).level, 60);
  assert.ok(!/null|NaN|Infinity/.test(writeLedger(L)), 'nothing that is not a number is written');
  assert.deepEqual([...readLedger({ v: 2, base: {}, flow: { s0: [1, 0, 0], s15: [2, 0, 0], x: [4, 0, 0], s16: [8, 0, 0], s99: [8, 0, 0], s00: [8, 0, 0], s01: [8, 0, 0], s: [8, 0, 0], y: [8, 0, 0] } }).flow.keys()].sort(), ['s0', 's15', 'x']);
  // two tabs over the damaged record: the level stays, no level is announced again, and they settle
  const profile = createProfile();
  profile.set(PARTS, huge);
  profile.set(KEY, JSON.stringify({ level: 60, xp: 1e308, metres: 1e308, minutes: 1e308, v: 2 }));
  const a = openTab(profile), b = openTab(profile);
  await profile.settle();
  const ups = [];
  a.progress.on('levelup', (e) => ups.push(e.level)); b.progress.on('levelup', (e) => ups.push(e.level));
  assert.equal(a.progress.level, 60);
  a.progress.grant(5); a.progress.save(); profile.deliver();
  profile.set(KEY, JSON.stringify({ level: 2, xp: 0 })); // a tab of the version before writes over it
  a.progress.save(); b.progress.save(); profile.deliver();
  assert.deepEqual([a.progress.level, b.progress.level, ups], [60, 60, []]);
  const before = saves(profile);
  a.progress.save(); profile.deliver();
  assert.equal(saves(profile) - before, 1, 'at the last level, where the plain record cannot say the whole sum, the tabs still settle');
});

test('lists that are full (only a damaged record is): two tabs with different full lists do not write to each other for ever', async () => {
  const rec = (deeds, buildings) => JSON.stringify({ buildings, landmarks: [], npcs: [], v: 2, base: { xp: 0, metres: 0, minutes: 0 }, deeds, flow: {} });
  const many = (p, n) => Array.from({ length: n }, (_, i) => p + i);
  for (const [what, one, two] of [
    ['deeds', rec(Object.fromEntries(many('a', 4000).map((k) => [k, 1])), []), rec(Object.fromEntries(many('b', 4000).map((k) => [k, 1])), [])],
    ['deeds, one apart', rec(Object.fromEntries(many('a', 4000).map((k) => [k, 1])), []), rec(Object.fromEntries([...many('a', 4000).slice(1), 'zz'].map((k) => [k, 1])), [])],
    ['places', rec({}, many('a', 4000)), rec({}, many('b', 4000))],
  ]) {
    const profile = createProfile();
    profile.set(PARTS, one);
    const a = openTab(profile);
    profile.set(PARTS, two);
    const b = openTab(profile);
    await profile.settle();
    a.progress.grant(1); b.progress.grant(2);
    a.progress.save(); b.progress.save();
    const before = saves(profile);
    profile.deliver(); // throws if the events never settle
    assert.ok(saves(profile) - before <= 4, `${what}: settled after ${saves(profile) - before} more saves`);
    const v = profile.json(PARTS);
    assert.ok(Object.keys(v.deeds).length <= 4000 && v.buildings.length <= 4000, what + ': the record stays inside its limits');
    assert.equal(v.flow.s0[0] + v.flow.s1[0], 3, what + ': and what the two tabs earned is all there');
  }
});

test('what another tab earned is told as `sync`, without an experience pop; a tab\'s own save tells nothing', async () => {
  const profile = createProfile();
  const a = openTab(profile), b = openTab(profile);
  await profile.settle();
  const seen = [];
  for (const ev of ['xp', 'sync', 'levelup']) { a.progress.on(ev, (d) => seen.push(['a', ev, d.xp ?? d.amount ?? d.level])); b.progress.on(ev, (d) => seen.push(['b', ev, d.xp ?? d.amount ?? d.level])); }
  a.progress.grant(25); a.progress.save();
  assert.deepEqual(seen, [['a', 'xp', 25]]);
  profile.deliver();
  assert.deepEqual(seen, [['a', 'xp', 25], ['b', 'sync', 25]]);
  b.progress.save(); profile.deliver();
  assert.equal(seen.length, 2, 'nothing new, nothing told');
});

// A rollback of the release (or an old page out of a cache): a tab of the version before LOADS what this version saved
// and writes its own plain total back. That total already holds what this version's parts hold. The parts are in a key
// that version never writes, and of its total only what exceeds the largest total this version ever wrote is taken.
test('after a rollback, a tab of this version left open does not count again what it earned before', async () => {
  const profile = createProfile();
  const a = openTab(profile);
  await profile.settle();
  a.progress.grant(100); a.progress.save();
  const old = openOldTab(profile);          // the version before, loaded now: it reads 100, earns 50, writes 150
  old.earn(50); old.save(); old.close();
  assert.equal(profile.json(KEY).v, undefined);
  const n = openTab(profile);               // a tab of this version, loaded from that
  await profile.settle();
  assert.equal(n.total(), 150);
  a.progress.save(); n.progress.save(); profile.deliver();
  assert.equal(stored(profile), 150, 'earned: 150');
  assert.deepEqual([a.total(), n.total(), storedParts(profile)], [150, 150, 150]);
  assert.equal(openTab(profile).total(), 150);
});

test('after a rollback, a tab of this version that slept through it wakes up to the right sum', async () => {
  const profile = createProfile();
  const a = openTab(profile);
  await profile.settle();
  a.progress.grant(100); a.progress.save();  // tab A, then frozen in the background: it hears nothing for now
  const old = openOldTab(profile);
  old.earn(50); old.save(); old.close();     // the version before: reads 100, earns 50, writes 150
  const n = openTab(profile);                // this version again, a new tab: loads that, earns 10, saves
  await profile.settle();
  n.progress.grant(10); n.progress.save();
  assert.equal(stored(profile), 160);
  profile.deliver();                         // tab A wakes up and hears all of it, in order
  assert.deepEqual([a.total(), n.total(), stored(profile), storedParts(profile)], [160, 160, 160, 160]);
  a.progress.save(); n.progress.save(); profile.deliver();
  assert.equal(stored(profile), 160, 'earned: 100 + 50 + 10');
  // the same, with tab A saving something of its own before it hears anything
  const p2 = createProfile();
  const a2 = openTab(p2);
  await p2.settle();
  a2.progress.grant(100); a2.progress.save();
  const old2 = openOldTab(p2);
  old2.earn(50); old2.save();
  const n2 = openTab(p2);
  await p2.settle();
  n2.progress.grant(10); n2.progress.save();
  old2.earn(5); old2.save();                 // the old tab is still open and saves again: its copy says 155, the record 160
  a2.progress.grant(7); a2.progress.save();
  p2.deliver();
  // earned: 100 + 50 + 10 + 5 + 7. The 5 are the known limit of a tab of the version before that stays open: its copy
  // does not hold the 10 of tab N, so it says less than the record and nothing of it is taken. Never more than earned.
  assert.deepEqual([a2.total(), n2.total(), stored(p2), storedParts(p2)], [167, 167, 167, 167]);
});

test('an old tab that goes on saving next to tabs of this version is taken once each time; a save makes no other tab write', async () => {
  const profile = createProfile();
  profile.set(KEY, JSON.stringify({ level: 1, xp: 30, buildings: [], landmarks: [], npcs: [], metres: 0, minutes: 0 }));
  const a = openTab(profile), b = openTab(profile), c = openTab(profile);
  await profile.settle();
  a.progress.grant(10); a.progress.save(); profile.deliver();
  const old = openOldTab(profile);          // reads 40
  let want = 40;
  for (let i = 0; i < 5; i++) {
    old.earn(3); old.save(); want += 3;
    profile.deliver();
    assert.equal(stored(profile), want, 'round ' + i);
    assert.equal(profile.json(KEY).v, 2, 'this version’s record is back');
  }
  assert.deepEqual([a.total(), b.total(), c.total(), storedParts(profile)], [want, want, want, want]);
  // what an old tab cannot give: while it is open, what this version's tabs earn is not in its copy (the larger sum is kept)
  b.progress.grant(20); b.progress.save(); profile.deliver();
  old.earn(4); old.save(); profile.deliver();
  assert.equal(stored(profile), want + 20, 'the old tab’s copy says less than the record: nothing of it is taken');
  // a save of one tab: the two others take it in and write nothing
  const before = saves(profile);
  c.progress.grant(1); c.progress.save(); profile.deliver();
  assert.equal(saves(profile) - before, 1);
});

test('a save whose second write fails (the parts are in, the plain record is not) is tried again', async () => {
  const profile = createProfile();
  const a = openTab(profile);
  await profile.settle();
  a.progress.grant(5); a.progress.save();
  const setItem = a.storage.setItem;
  a.storage.setItem = (k, v) => { if (k === KEY) throw new Error('QuotaExceededError'); setItem(k, v); };
  a.progress.grant(25); a.progress.save();
  assert.deepEqual([storedParts(profile), stored(profile)], [30, 5]);
  a.storage.setItem = setItem;
  const far = { x: 5000, z: 5000, mode: 'walk', grounded: true };
  a.progress.update(3, far, true); a.progress.update(3, far, true);
  assert.deepEqual([storedParts(profile), stored(profile)], [30, 30]);
  // a new tab reads the parts, whatever the plain record says
  profile.set(KEY, JSON.stringify({ level: 1, xp: 5, v: 2 }));
  const b = openTab(profile);
  assert.equal(b.total(), 30);
});

// One tab alone must behave as it always did. The rule of the version before, written out: the experience is added,
// `xp` is told, then each level the experience fills is told with what is left inside it.
test('one tab alone: a listener of `xp` reads the new experience, and each level is told with what is left, as before', async () => {
  const before = (level, xp) => {
    const st = { level, xp }, seen = [];
    return { seen, add(amount) {
      st.xp += amount; seen.push(['xp', st.level, st.xp]);
      while (st.level < 60 && st.xp >= xpToNext(st.level)) { st.xp -= xpToNext(st.level); st.level++; seen.push(['levelup', st.level, st.xp]); }
      if (st.level >= 60) st.xp = Math.min(st.xp, xpToNext(st.level));
      seen.push(['after', st.level, st.xp]);
    } };
  };
  // the case of the review: level 3 with 20 XP earns 15; the bar redraws inside `xp` and must read 35
  {
    const profile = createProfile();
    profile.set(KEY, JSON.stringify({ level: 3, xp: 20, buildings: [], landmarks: [], npcs: [], metres: 0, minutes: 0 }));
    const a = openTab(profile);
    let inside = null;
    a.progress.on('xp', () => { inside = [a.progress.level, a.progress.xp]; });
    a.progress.grant(15);
    assert.deepEqual(inside, [3, 35]);
  }
  let seed = 4242;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let round = 0; round < 40; round++) {
    const level = 1 + Math.floor(rnd() * 59), xp = Math.floor(rnd() * xpToNext(level));
    const profile = createProfile();
    profile.set(KEY, JSON.stringify({ level, xp, buildings: [], landmarks: [], npcs: [], metres: 0, minutes: 0 }));
    const a = openTab(profile);
    await profile.settle();
    const ref = before(level, xp), seen = [];
    a.progress.on('xp', () => seen.push(['xp', a.progress.level, a.progress.xp]));
    a.progress.on('levelup', (e) => { assert.equal(e.synced, undefined); seen.push(['levelup', e.level, a.progress.xp]); });
    for (let step = 0; step < 30; step++) {
      const r = rnd();
      // small amounts, amounts that fill several levels at once, a quest by its key, a place found, a save in between
      if (r < 0.5) { const n = 1 + Math.floor(rnd() * 30); a.progress.grant(n); ref.add(n); }
      else if (r < 0.7) { const n = 200 + Math.floor(rnd() * 4800); a.progress.grant(n); ref.add(n); }
      else if (r < 0.85) { const n = 20 + Math.floor(rnd() * 100); if (a.progress.pay('quest:r' + round + 's' + step, n)) ref.add(n); }
      else if (r < 0.9) { const had = a.progress.paid('l:lm1'); a.standAt(200, 200); if (had) continue; ref.add(XP_RULES.landmark); }
      else { a.progress.save(); continue; }
      seen.push(['after', a.progress.level, a.progress.xp]);
    }
    assert.deepEqual(seen, ref.seen, 'round ' + round);
  }
});

// A page of the version before, open next to a tab of this version (a tab left open across the release, or a rollback).
test('a place found here and in a page of the version before, before either has heard of the other, is counted once', async () => {
  // the case of the review: this tab has found the statue and not saved yet; the old page finds it and writes
  {
    const profile = createProfile();
    const a = openTab(profile), old = openOldTab(profile);
    await profile.settle();
    a.standAt(200, 200);
    assert.equal(a.total(), 60);
    old.find('lm1'); old.save();
    profile.deliver(); a.progress.save(); profile.deliver();
    assert.deepEqual([stored(profile), storedParts(profile), a.total()], [60, 60, 60]);
    assert.deepEqual(profile.json(KEY).landmarks, ['lm1']);
    assert.equal(openTab(profile).total(), 60, 'and a tab opened later reads the same');
  }
  // the old page also walked: what it walked is taken, the statue once
  {
    const profile = createProfile();
    const a = openTab(profile), old = openOldTab(profile);
    await profile.settle();
    a.standAt(200, 200); a.standAt(10, 10); a.progress.grant(4);
    old.find('lm1'); old.earn(10); old.save();
    profile.deliver(); a.progress.save(); profile.deliver();
    assert.equal(stored(profile), 60 + 15 + 4 + 10);
  }
  // a second tab of this version looks on: all three settle on once
  {
    const profile = createProfile();
    const a = openTab(profile), b = openTab(profile), old = openOldTab(profile);
    await profile.settle();
    a.standAt(200, 200);
    old.find('lm1'); old.save();
    profile.deliver();
    assert.deepEqual([stored(profile), a.total(), b.total()], [60, 60, 60]);
  }
  // the old page's copy says less than this version has saved: nothing of it is taken, and the deed stays whole
  {
    const profile = createProfile();
    const a = openTab(profile), old = openOldTab(profile);
    await profile.settle();
    a.progress.grant(100); a.progress.save(); profile.deliver();
    a.standAt(200, 200);
    old.find('lm1'); old.save(); // its copy: 0 + 60
    profile.deliver(); a.progress.save(); profile.deliver();
    assert.equal(stored(profile), 160);
  }
  // a place this tab has saved, listed by an old page that read it from here (every rollback): nothing gives way
  {
    const profile = createProfile();
    const a = openTab(profile);
    await profile.settle();
    a.standAt(200, 200); a.progress.save();
    const old = openOldTab(profile);
    old.earn(50); old.save();
    a.standAt(10, 10); // a new place, not saved yet, while the old record arrives
    profile.deliver(); a.progress.save(); profile.deliver();
    assert.equal(stored(profile), 60 + 50 + 15);
  }
});

test('the plain record heard before the parts (each key keeps its own order): nothing is counted twice', async () => {
  const profile = createProfile();
  const a = openTab(profile), b = openTab(profile);
  await profile.settle();
  a.progress.grant(100); a.progress.save();
  const old = openOldTab(profile);
  old.earn(50); old.save(); old.close();
  // tab B hears of the plain record first: this version's record of 100, then the old page's 150; the parts come last
  b.queue.sort((x, y) => (x.key === KEY ? 0 : 1) - (y.key === KEY ? 0 : 1));
  assert.deepEqual(b.queue.map((e) => e.key), [KEY, KEY, PARTS]);
  profile.deliver();
  assert.deepEqual([stored(profile), storedParts(profile), a.total(), b.total()], [150, 150, 150, 150]);
});

test('a save whose second write failed, from a tab that is then closed: another tab writes the plain record', async () => {
  const far = { x: 5000, z: 5000, mode: 'walk', grounded: true };
  const broken = async () => {
    const profile = createProfile();
    const a = openTab(profile), b = openTab(profile);
    await profile.settle();
    a.progress.grant(50); a.progress.save(); profile.deliver();
    const setItem = a.storage.setItem;
    a.storage.setItem = (k, v) => { if (k === KEY) throw new Error('QuotaExceededError'); setItem(k, v); };
    a.progress.grant(100); a.close();
    profile.deliver();
    assert.deepEqual([storedParts(profile), stored(profile), b.total()], [150, 50, 150], 'the parts are in, the plain record is not');
    return { profile, b };
  };
  // the tab that stays writes it after five seconds of play, not before (a save's two writes arrive one after the other)
  {
    const { profile, b } = await broken();
    const before = saves(profile);
    b.progress.update(2, far, true); b.progress.update(2, far, true);
    assert.equal(stored(profile), 50, 'not yet');
    b.progress.update(2, far, true);
    assert.deepEqual([stored(profile), saves(profile) - before], [150, 1]);
    b.progress.update(6, far, true); b.progress.update(6, far, true);
    assert.equal(saves(profile) - before, 1, 'once');
  }
  // closed at once, it writes it on the way out; the rollback then reads all of it, and what it earns comes back
  {
    const { profile, b } = await broken();
    b.close();
    assert.equal(stored(profile), 150);
    const old = openOldTab(profile);
    old.earn(40); old.save(); old.close();
    assert.equal(openTab(profile).total(), 190);
  }
  // no tab stays: the next page of this version that plays for five seconds writes it
  {
    const { profile, b } = await broken();
    profile.set(KEY, JSON.stringify({ level: 1, xp: 50, buildings: [], landmarks: [], npcs: [], metres: 0, minutes: 0, v: 2 }));
    b.closed = true; // gone without a word (a crash)
    const c = openTab(profile);
    await profile.settle();
    assert.equal(c.total(), 150);
    c.progress.update(3, far, true); c.progress.update(3, far, true);
    assert.equal(stored(profile), 150);
  }
  // a plain record that is not behind makes no tab write: two tabs, one saves, the other plays on
  {
    const profile = createProfile();
    const a = openTab(profile), b = openTab(profile);
    await profile.settle();
    a.progress.grant(7); a.progress.save(); profile.deliver();
    const before = saves(profile);
    for (let i = 0; i < 5; i++) b.progress.update(3, far, true);
    b.close();
    assert.equal(saves(profile) - before, 0);
  }
});

test('parts that cannot be read, next to a good plain record: the level is not lost', async () => {
  const profile = createProfile();
  const a = openTab(profile);
  await profile.settle();
  a.progress.grant(500); a.standAt(200, 200); a.progress.save();
  a.close();
  profile.set(PARTS, '{"v":2,"base":{"xp":0'); // cut off in the middle
  const b = openTab(profile);
  await profile.settle();
  assert.equal(b.total(), 560);
  assert.equal(b.progress.discovered.landmarks, 1);
  b.standAt(200, 200);
  assert.equal(b.total(), 560, 'the statue is not found again');
  b.progress.grant(1); b.progress.save();
  assert.deepEqual([stored(profile), storedParts(profile), openTab(profile).total()], [561, 561, 561]);
});

test('at the last level the experience stops growing: a place the plain record lacks is still written into it', async () => {
  const profile = createProfile();
  profile.set(KEY, JSON.stringify({ level: 60, xp: xpToNext(60), buildings: [], landmarks: [], npcs: [], metres: 0, minutes: 0 }));
  const a = openTab(profile);
  await profile.settle();
  a.progress.grant(1); a.progress.save();
  const b = openTab(profile);
  await profile.settle();
  // tab A finds a building and saves, but its plain record does not arrive (the write fails)
  const setItem = a.storage.setItem;
  a.storage.setItem = (k, v) => { if (k === KEY) throw new Error('QuotaExceededError'); setItem(k, v); };
  a.standAt(10, 10); a.progress.save(); a.close();
  profile.deliver();
  assert.deepEqual(profile.json(KEY).buildings, []);
  b.close();
  assert.deepEqual(profile.json(KEY).buildings, ['b1'], 'the tab that stays writes it, though the experience reads the same');
  assert.equal(profile.json(KEY).level, 60);
});

// What this version cannot give next to a page of the version before. These three are wrong sums, kept here as they
// are today so that the PR's "Limits" can be replayed; each needs a page of the version before open at the same time.
test('known limits next to a page of the version before: three orders in which experience is counted twice', async () => {
  // 1. Two tabs of this version save without having heard each other; a page of this version loads before the first
  //    has put its record back. The later save's parts say `top` 10 where the old page had read 100.
  {
    const profile = createProfile();
    const a = openTab(profile), b = openTab(profile);
    await profile.settle();
    a.progress.grant(100); a.progress.save();
    const old = openOldTab(profile);   // reads 100
    old.earn(50);
    b.progress.grant(10); b.close();   // has not heard tab A: writes parts without A's slot
    old.save(); old.close();           // 150
    const c = openTab(profile);        // parts: top 10; plain record: 150 from the version before
    await profile.settle();
    c.progress.grant(5); c.progress.save();
    profile.deliver();
    assert.equal(stored(profile), 255, 'earned: 100 + 10 + 50 + 5 = 165');
  }
  // 2. A place found by a tab of this version and by the old page; the tab saves before it hears of the old page's
  //    record, and a second tab of this version hears of that record before it hears of the save.
  {
    const profile = createProfile();
    const a = openTab(profile), b = openTab(profile), old = openOldTab(profile);
    await profile.settle();
    old.find('lm1'); old.save();
    a.standAt(200, 200); a.progress.save();
    profile.deliver();
    assert.deepEqual([stored(profile), a.total(), b.total()], [120, 120, 120], 'earned: 60');
  }
  // 3. A quest finished in the old page and in a tab of this version. The plain record names no quests, so the deed
  //    cannot give way. (In the game the tab hears of the finished quest through the quests' own key, within
  //    milliseconds, and does not finish it again; this is the order in which it has not heard yet.)
  {
    const profile = createProfile();
    const a = openTab(profile), old = openOldTab(profile);
    await profile.settle();
    old.earn(80); old.save();
    profile.set(KEY, profile.raw(KEY)); // a browser whose tabs read the store itself: tab A sees the record at once
    a.progress.pay('quest:keck', 80); a.progress.save();
    profile.deliver();
    assert.equal(stored(profile), 160, 'earned: 80');
  }
});

test('random play in up to four tabs: the sum is exact, whatever the order', async () => {
  let seed = 20261205;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const DEEDS = Array.from({ length: 12 }, (_, i) => ['quest:q' + i, 20 + i * 10]);
  for (let round = 0; round < (Number(process.env.ROUNDS) || 30); round++) {
    const profile = createProfile();
    const tabs = [openTab(profile), openTab(profile)];
    await profile.settle();
    let flow = 0; const paid = new Map(); const places = new Set();
    for (let step = 0; step < 120; step++) {
      const r = rnd(), t = pick(tabs);
      if (r < 0.30) { const n = 1 + Math.floor(rnd() * 9); t.progress.grant(n); flow += n; }
      else if (r < 0.50) { const [k, x] = pick(DEEDS); t.progress.pay(k, x); paid.set(k, x); }
      else if (r < 0.58) { const at = pick([[10, 10, 'b1'], [410, 10, 'b2'], [200, 200, 'lm1']]); t.standAt(at[0], at[1]); places.add(at[2]); }
      else if (r < 0.78) t.progress.save();
      else if (r < 0.90) profile.deliver();
      // a page takes seconds to load: the events on their way (a few milliseconds) have arrived by then
      else if (r < 0.95 && tabs.length < 4) { profile.deliver(); tabs.push(openTab(profile)); await profile.settle(); }
      else if (tabs.length > 1) { t.close(); tabs.splice(tabs.indexOf(t), 1); await profile.settle(); }
    }
    for (const t of tabs) t.progress.save();
    profile.deliver();
    let want = flow;
    for (const x of paid.values()) want += x;
    for (const id of places) want += id === 'lm1' ? XP_RULES.landmark : XP_RULES.building;
    assert.equal(stored(profile), want, `round ${round}: the record`);
    for (const t of tabs) assert.equal(t.total(), want, `round ${round}: a tab`);
    const c = openTab(profile);
    assert.equal(c.total(), want, `round ${round}: a new tab`);
  }
});

// The same with tabs of the version before in between (a rollback and back, old pages left open): they write their own
// plain total over the record whenever they like. What they earn can be lost then, as before this version (the larger
// sum is kept). What must hold: never more than was earned, never less than this version's own tabs earned, and all
// tabs of this version agree.
test('random play with tabs of the version before in between: never more than was earned, and this version loses nothing of its own', async () => {
  let seed = 51079;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const DEEDS = Array.from({ length: 8 }, (_, i) => ['quest:q' + i, 20 + i * 10]);
  for (let round = 0; round < (Number(process.env.ROUNDS) || 30); round++) {
    const profile = createProfile();
    const tabs = [openTab(profile)], olds = [];
    await profile.settle();
    let mine = 0, theirs = 0; const paid = new Map();
    for (let step = 0; step < 120; step++) {
      const r = rnd(), t = pick(tabs);
      if (r < 0.25) { const n = 1 + Math.floor(rnd() * 9); t.progress.grant(n); mine += n; }
      else if (r < 0.35) { const [k, x] = pick(DEEDS); t.progress.pay(k, x); paid.set(k, x); }
      else if (r < 0.50) t.progress.save();
      else if (r < 0.62) profile.deliver();
      else if (r < 0.68 && tabs.length < 3) { profile.deliver(); tabs.push(openTab(profile)); await profile.settle(); }
      else if (r < 0.72 && tabs.length > 1) { t.close(); tabs.splice(tabs.indexOf(t), 1); await profile.settle(); }
      else if (r < 0.80 && olds.length < 2) olds.push(openOldTab(profile));
      else if (r < 0.90 && olds.length) { const n = 1 + Math.floor(rnd() * 9); pick(olds).earn(n); theirs += n; }
      else if (r < 0.97 && olds.length) pick(olds).save();
      else if (olds.length) { const o = pick(olds); o.save(); o.close(); olds.splice(olds.indexOf(o), 1); }
    }
    for (const o of olds) { o.save(); o.close(); }
    profile.deliver();
    for (const t of tabs) t.progress.save();
    profile.deliver();
    for (const x of paid.values()) mine += x;
    const got = stored(profile);
    assert.ok(got <= mine + theirs, `round ${round}: ${got} stored, ${mine + theirs} earned`);
    assert.ok(got >= mine, `round ${round}: ${got} stored, this version's tabs earned ${mine}`);
    assert.equal(storedParts(profile), got, `round ${round}: the parts and the plain record agree`);
    for (const t of tabs) assert.equal(t.total(), got, `round ${round}: a tab`);
    assert.equal(openTab(profile).total(), got, `round ${round}: a new tab`);
  }
});
