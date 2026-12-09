// Daily fortune tests: Reno-day determinism, key kinds, card coverage, cosmetic-only contract, map place names.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FORTUNE_CARDS, LUCKY_PLACES, dailyFortune, fortunePlayerKey, renoDay } from './fortune.js';

const world = JSON.parse(readFileSync(new URL('../../public/data/world.json', import.meta.url), 'utf8'));
const mapPlaceNames = new Set((world.places || []).map((p) => p && p.name).filter(Boolean));

// Winter in Reno (PST, UTC-8): 2026-12-08 00:00:01 and 23:59:59, then 2026-12-09 00:00:01.
const DEC8_START = Date.UTC(2026, 11, 8, 8, 0, 1);
const DEC8_END = Date.UTC(2026, 11, 9, 7, 59, 59);
const DEC9_START = Date.UTC(2026, 11, 9, 8, 0, 1);

// Summer in Reno (PDT, UTC-7): 2026-07-04 00:00:01 and 23:59:59, then 2026-07-05 00:00:01.
const JUL4_START = Date.UTC(2026, 6, 4, 7, 0, 1);
const JUL4_END = Date.UTC(2026, 6, 5, 6, 59, 59);
const JUL5_START = Date.UTC(2026, 6, 5, 7, 0, 1);

test('same key and Reno day give the same card, stars, place and colour at 00:00:01 and 23:59:59 Reno time', () => {
  assert.equal(renoDay(DEC8_START), '2026-12-08');
  assert.equal(renoDay(DEC8_END), '2026-12-08');
  const morning = dailyFortune('acct-1042', DEC8_START);
  const night = dailyFortune('acct-1042', DEC8_END);
  assert.deepEqual(morning, night);
  assert.equal(morning.day, '2026-12-08');
  assert.ok(morning.stars >= 2 && morning.stars <= 5);

  // Also holds during Pacific Daylight Time (UTC-7).
  assert.equal(renoDay(JUL4_START), '2026-07-04');
  assert.equal(renoDay(JUL4_END), '2026-07-04');
  assert.deepEqual(dailyFortune('acct-1042', JUL4_START), dailyFortune('acct-1042', JUL4_END));
});

test('the day after gives a reading computed from the new Reno day', () => {
  assert.equal(renoDay(DEC9_START), '2026-12-09');
  assert.equal(renoDay(JUL5_START), '2026-07-05');

  let changed = 0;
  for (let i = 0; i < 40; i++) {
    const key = `player-${i}`;
    const d1 = dailyFortune(key, DEC8_END);
    const d2 = dailyFortune(key, DEC9_START);
    assert.equal(d1.day, '2026-12-08');
    assert.equal(d2.day, '2026-12-09');
    assert.deepEqual(d2, dailyFortune(key, Date.UTC(2026, 11, 9, 20, 0, 0)));
    if (d1.card.id !== d2.card.id || d1.place !== d2.place || d1.color !== d2.color || d1.stars !== d2.stars) {
      changed++;
    }
  }
  assert.ok(changed >= 38, `expected readings to turn at Reno midnight (${changed}/40 differed)`);
});

test('the three kinds of player key: account id, display name, and guest fallback', () => {
  assert.equal(fortunePlayerKey({ accountId: 'acct-99', displayName: 'Pinecone' }), 'acct-99');
  assert.equal(fortunePlayerKey({ accountId: 404, displayName: 'Pinecone' }), '404');
  assert.equal(fortunePlayerKey({ accountId: '', displayName: 'Pinecone' }), 'Pinecone');
  assert.equal(fortunePlayerKey({ accountId: null, displayName: '   ' }), 'guest');
  assert.equal(fortunePlayerKey({}), 'guest');
  assert.equal(fortunePlayerKey(null), 'guest');
  assert.equal(fortunePlayerKey(''), 'guest');

  const byAccount = dailyFortune(fortunePlayerKey({ accountId: 'acct-99', displayName: 'Pinecone' }), DEC8_START);
  const byName = dailyFortune(fortunePlayerKey({ displayName: 'Pinecone' }), DEC8_START);
  const byGuestA = dailyFortune('', DEC8_START);
  const byGuestB = dailyFortune(null, DEC8_END);
  const byGuestLiteral = dailyFortune('guest', DEC8_START);

  assert.deepEqual(byGuestA, byGuestB);
  assert.deepEqual(byGuestA, byGuestLiteral);
  assert.deepEqual(byName, dailyFortune('Pinecone', DEC8_END));
  assert.deepEqual(byAccount, dailyFortune('acct-99', DEC8_END));
});

test('over 2,000 keys every one of the twelve cards appears', () => {
  assert.equal(FORTUNE_CARDS.length, 12);
  const cards = new Set();
  const places = new Set();
  const stars = new Set();
  for (let i = 0; i < 2000; i++) {
    const f = dailyFortune(`key-${i}`, DEC8_START);
    cards.add(f.card.id);
    places.add(f.place);
    stars.add(f.stars);
  }
  assert.equal(cards.size, 12, `only ${cards.size} of 12 cards appeared`);
  assert.equal(places.size, LUCKY_PLACES.length, 'all lucky places should be reachable');
  assert.deepEqual([...stars].sort(), [2, 3, 4, 5]);
});

test('a reading has no field named or valued as money, XP, an item or credits, and no gambling words', () => {
  const forbiddenKey = /(money|bucks|silver|gold|coin|xp|experience|item|credit|reward|prize|stake|wager|bet|win|odds|payout)/i;
  const forbiddenVal = /(wolf\s*bucks|\bwb\b|\bxp\b|\bcredits?\b|\bitems?\b|\bmoney\b|\bprize\b|\bwager\b|\bgambl|\bstakes?\b|\bwinning|\bjackpot|\bbets?\b|\bcoins?\b|\bpayout)/i;

  function inspect(obj, path = '') {
    for (const [k, v] of Object.entries(obj)) {
      const full = path ? `${path}.${k}` : k;
      assert.doesNotMatch(k, forbiddenKey, `forbidden field name ${full}`);
      if (v && typeof v === 'object') {
        inspect(v, full);
      } else if (typeof v === 'string') {
        assert.doesNotMatch(v, forbiddenVal, `forbidden value at ${full}: ${v}`);
        assert.equal(v.includes('\u2014'), false, `no em dash in ${full}`);
      }
    }
  }

  for (const card of FORTUNE_CARDS) {
    inspect(card, `card:${card.id}`);
  }
  for (let i = 0; i < 200; i++) {
    const reading = dailyFortune(`audit-${i}`, DEC8_START);
    assert.deepEqual(Object.keys(reading).sort(), ['card', 'color', 'dateLabel', 'day', 'place', 'stars']);
    inspect(reading, `reading:${i}`);
  }
});

test('every lucky place is one of the places in the map data (public/data/world.json)', () => {
  assert.ok(LUCKY_PLACES.length >= 10, 'expected campus landmarks in LUCKY_PLACES');
  for (const place of LUCKY_PLACES) {
    assert.ok(mapPlaceNames.has(place), `lucky place "${place}" is missing from public/data/world.json`);
  }
  for (let i = 0; i < 500; i++) {
    const f = dailyFortune(`place-check-${i}`, DEC8_START);
    assert.ok(mapPlaceNames.has(f.place), `"${f.place}" is not in world.json places`);
  }
  // Caller-provided list is honoured when non-empty.
  const custom = dailyFortune('acct-1', DEC8_START, ['Morrill Hall']);
  assert.equal(custom.place, 'Morrill Hall');
});
