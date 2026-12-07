// Unit tests for shared/names.js and server/core/names.js:
// length/character/script validation, blocklist & separator bypasses, homoglyph pre-folding,
// staff/bot/NPC/real-person anti-impersonation, and online uniqueness with automatic suffixing.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NAME_MIN, NAME_MAX, NPC_NAMES, STARTER_NAMES, STARTER_NAMES_WOMEN, STARTER_NAMES_MEN,
  checkNameShape, clientNameHint, starterName,
} from '../../shared/names.js';
import {
  STUDENT_COHORTS, STUDENT_FIRST_WOMEN, STUDENT_FIRST_MEN, STUDENT_LAST_NAMES,
  BLOCKED_STUDENT_PAIRS, allStudentNames, isStudentPoolName, studentNameGender, studentName,
} from '../../shared/student-names.js';
import { loadFilter, filterWords } from '../chat/text.js';
import { checkVoice, errorsOf, loadVoice } from '../ambient/talk/voice.js';
import { renderedSafe } from '../ambient/talk/render.js';
import { validateClientName } from '../../src/onboard/store.js';
import { Names, validName, isLegacyGuestName, validateCustomName, canonicalNameKey } from './names.js';

test('shape validation: accepts clean international student names and rejects invalid shapes & mixed/spoof scripts', () => {
  for (const ok of [
    'Can', 'Uzay', 'Alex', "O'Connor", 'Jo-Anne', 'Alex_99', 'Özgür', 'Çağla', 'José', 'María',
    '민수', '太郎', 'Bo', 'Twenty Char Name1234', 'Ciara', 'Iris', 'Dev Patel',
    'अमित', // Devanagari with single combining mark
    'สมชาย', // Thai
    'محمد', // Arabic
  ]) {
    const r = checkNameShape(ok);
    assert.equal(r.ok, true, `expected valid: ${ok} (${r.code})`);
  }
  assert.equal(checkNameShape('  Alex   Rivera  ').name, 'Alex Rivera', 'whitespace collapsed and trimmed');

  for (const [bad, code] of [
    ['', 'too_short'],
    ['A', 'too_short'],
    ['   ', 'too_short'],
    ['This Name Is Definitely Too Long', 'too_long'],
    ['x'.repeat(80), 'too_long'],
    ['12345', 'letters'],
    ['A1', 'letters'],
    ['-Alex', 'chars'],
    ['Alex-', 'chars'],
    ['Alex--Rivera', 'chars'],
    ['Alex__99', 'chars'],
    ['<b>Alex</b>', 'chars'],
    ['Alex.com', 'chars'],
    ['Alex 😀', 'chars'],
    ['A\u0301\u0302\u0303lex', 'chars'],
    ['Αlex', 'chars'],      // mixed Greek + Latin
    ['Аlex', 'chars'],      // mixed Cyrillic + Latin
    ['ΗITLER', 'chars'],    // mixed Greek capital + Latin
    ['ΝAZI', 'chars'],      // mixed Greek capital + Latin
    ['ΑDΜΙΝ', 'chars'],     // mixed Greek + Latin
    ['ΜΟD', 'chars'],       // mixed Greek + Latin
    ['Ηector', 'chars'],    // mixed Greek + Latin
    ['Μaya', 'chars'],      // mixed Greek + Latin
    ['Ꮋector', 'chars'],    // Cherokee look-alike
    ['ꓮꓓꓟꓲꓠ', 'chars'],     // Lisu look-alike
    ['ꓢꓔꓮꓝꓝ', 'chars'],     // Lisu look-alike
    ['ᎪᎠᎷᏆN', 'chars'],     // Cherokee look-alike
    ['ꓝꓴꓚꓗ', 'chars'],      // Lisu look-alike
    ['Aɗmin', 'chars'],     // IPA hook d
    ['Aʼʼʼb', 'chars'],     // modifier letter Lm
    ['Alexʼ', 'chars'],     // trailing modifier letter Lm
    ['ǀǀ', 'chars'],        // dental click
    [123, 'invalid'],
    [null, 'invalid'],
  ]) {
    const r = checkNameShape(bad);
    assert.equal(r.ok, false, `expected invalid: ${String(bad)}`);
    assert.equal(r.code, code, `${String(bad)}: got ${r.code}, expected ${code}`);
    assert.ok(clientNameHint(r.code).length > 5);
  }
  assert.equal(NAME_MIN, 2);
  assert.equal(NAME_MAX, 20);
});

test('starter names and common real-world student names all pass server validation (zero false positives)', () => {
  for (const n of STARTER_NAMES) {
    const r = validateCustomName(n);
    assert.equal(r.ok, true, `starter name rejected: ${n} (${r.code})`);
  }
  for (const n of [
    'Can Uzay', 'Cassidy', 'Samuel', 'Samantha', 'Hannah', 'Tyler', 'Sienna', 'Mateo', 'Emre', 'Zeynep',
    'Aylin', 'Deniz', 'Priya', 'Akira', 'Yuki', 'Sofia', 'Diego', 'Amara', 'Fatima', "Liam O'Neil",
    'Dev Patel', 'Ciara', 'Iris', 'Ian', 'Isla', 'Ivy', 'Bill', 'Olivia', 'Liam', 'Goodie', 'Goldie',
    'Ηλίας', 'Иван', 'Дима', '김민준', 'محمد', 'अमित', 'สมชาย', 'José', 'Özgür', 'Çağla', 'Łukasz',
  ]) {
    const r = validateCustomName(n);
    assert.equal(r.ok, true, `normal name rejected: ${n} (${r.code})`);
  }
  assert.ok(STARTER_NAMES.includes(starterName(() => 0.5)));
  assert.ok(STARTER_NAMES_WOMEN.length >= 10 && STARTER_NAMES_MEN.length >= 10);
  const wSet = new Set(STARTER_NAMES_WOMEN);
  const mSet = new Set(STARTER_NAMES_MEN);
  assert.equal(wSet.size, STARTER_NAMES_WOMEN.length, 'women starter names unique');
  assert.equal(mSet.size, STARTER_NAMES_MEN.length, 'men starter names unique');
  for (const n of STARTER_NAMES_WOMEN) assert.equal(mSet.has(n), false, `disjoint pools: ${n}`);
  assert.deepEqual([...STARTER_NAMES], [...STARTER_NAMES_WOMEN, ...STARTER_NAMES_MEN]);
  for (const r of [-0.5, 0, 0.25, 0.5, 0.75, 0.999, 1, NaN]) {
    assert.ok(wSet.has(starterName(() => r, 'f')), `starterName(${r}, 'f') from women pool`);
    assert.ok(mSet.has(starterName(() => r, 'm')), `starterName(${r}, 'm') from men pool`);
    assert.ok(STARTER_NAMES.includes(starterName(() => r)), `starterName(${r}) from union pool`);
  }
});

test('server validation blocks profanity, slurs, self-harm, separator/squashed phrases, I/l & stroked Latin/Cyrillic spoofs, and links/phones', () => {
  for (const bad of [
    'fuck', 'F_U_C_K', 'fuk', 'fvck', 'phuk', 'Phuck', 'phucking', 'Slvt', 'Nigg',
    'sh1t', 'b1tch', 'a55hole', 'f u c k',
    'fag_alex', 'chink-boy', 'spic_kid', 'cock_alex', 'pussy-cat', 'pedo_bear', 'bastard_guy',
    'kys_now', 'kill_yourself', 'go_die', 'send_nudes', 'hang_yourself',
    'NlGGER', 'HlTLER', 'HlTLER 88', 'Hltler', 'NAZl',
    'killyourself', 'killurself', 'gokillyourself', 'drinkbleach', 'hangyourself', 'neckyourself',
    'slityourwrists', 'endyourlife', 'godie', 'sendnudes', 'jerkoff', 'jackoff', 'gypsyscum',
    'youshoulddie', 'Alex_killyourself', 'k1llyourself', 'Ki_ll_Yourself', 'K_ill_Yourself',
    'K_Ill_Yourself', 'Dr_ink_Bleach', 'Go_D_ie', 'Ha_ng_Yourself', 'Je_rk_Off', 'Ja_ck_Off',
    'Ħitler', 'ħitler', 'Sħit', 'Sħ1t', 'Biŧch', 'Biŧcħ', 'Fucĸ', 'fucĸ', 'ĸys', 'ĸike',
    'cocĸ', 'dicĸpic', 'Ħang_yourself', 'ĸill_yourself', 'Ѕһіт', 'Ѕһ1т', 'В1тсһ',
  ]) {
    const r = validateCustomName(bad);
    assert.equal(r.ok, false, `should block: ${bad}`);
    assert.equal(r.code, 'blocked', `${bad} -> ${r.code}`);
  }
  for (const bad of ['f\u03c5ck', 'fu\u0441k', 'ΗITLER', 'ΝAZI', 'NAΖI', 'ꓝꓴꓚꓗ']) {
    const r = validateCustomName(bad);
    assert.equal(r.ok, false, `should reject homoglyph/spoof: ${bad}`);
  }
  for (const bad of ['Alex_dot_com', 'Ab 123_456_7890', 'alex com', 'www alex', 'discord gg abc']) {
    const r = validateCustomName(bad);
    assert.equal(r.ok, false, `should reject link/phone bypass: ${bad}`);
    assert.equal(r.code, 'chars', `${bad} -> ${r.code}`);
  }
});

test('server validation blocks staff, system, role, NPC, real-person, and bot impersonation (incl. I/l, stroked, Cyrillic, prefixed/leet/case variants)', () => {
  for (const bad of [
    'Admin', 'adm1n', 'Admin99', 'AdmIn', 'ADMlN', 'Admln', 'ADMlNlSTRATOR', 'AdmInistrator',
    'OFFlClAL', 'OffIcial', 'SECURlTY', 'SecurIty', 'VezIr', 'AlphIe', 'Super_AdmIn', 'Head_AdmIn',
    'Админ', 'адмін', 'sŧaff', 'sŧaff99', 'ŧour_guide', 'Donald Ŧrump', 'Ħarry Reid', 'ĸaepernick',
    'Mod', 'm0d', 'mod99', 'Moderator', 'Staff', 'UNR Staff',
    'SuperMod', 'UNRMod', 'HeadStaff', 'Official', 'Official_UNR', 'System', 'Server', 'Owner',
    'Developer', 'GM', 'GameMaster', 'WolfPack', 'Alphie', 'Vezir', 'Deleted Account',
    'Tour Guide', 'Tour GuIde', 'Campus Tour Guide', 'Groundskeeper', 'Peer Tutor', 'LibrarIan',
    'BarIsta', 'FItness Instructor', 'TIcket Taker', 'Bot', 'NPC',
    'Brian Sandoval', 'BrIan Sandoval', 'Dr Brian Sandoval', 'Colin Kaepernick', 'Kaepernick',
    'KaepernIck', 'Real K4epernick', 'John Mackay', 'Joe Crowley', 'Mr Elon Musk', 'Im Donald Trump',
    'Real Joe Biden', 'Joe BIden', 'Kamala HarrIs', 'Harry ReId', 'Taylor SwIft',
  ]) {
    const r = validateCustomName(bad);
    assert.equal(r.ok, false, `should reserve-block: ${bad}`);
    assert.equal(r.code, 'reserved', `${bad} -> ${r.code}`);
  }
  for (const npc of NPC_NAMES) {
    for (const variant of [npc, npc.toLowerCase(), `${npc} 2`, `${npc}_99`]) {
      const r = validateCustomName(variant);
      assert.equal(r.ok, false, `should NPC-block: ${variant}`);
      assert.equal(r.code, 'npc', `${variant} -> ${r.code}`);
    }
  }
  assert.equal(validateCustomName('H3ctor').code, 'npc');
  assert.equal(validateCustomName('Ħector').code, 'npc');
  assert.equal(validateCustomName('Hecŧor').code, 'npc');
  assert.equal(validateCustomName('NadIa').code, 'npc');
  assert.equal(validateCustomName('CIara').code, 'npc', 'uppercase I standing for l in Clara');
  assert.equal(validateCustomName('Clara Tour Guide').code, 'npc');
  assert.equal(validateCustomName('Tour Guide Clara').code, 'npc');
  assert.equal(validateCustomName('Clara T0ur Gu1de').code, 'npc');

  for (const spoof of ['ΑDΜΙΝ', 'ΜΟD', 'Μaya', 'Ηector', 'Ꮋector', 'Νadia', 'ΝPC', 'VeΖir', 'ꓮꓓꓟꓲꓠ', 'Aɗmin']) {
    assert.equal(validateCustomName(spoof).ok, false, `should reject spoof: ${spoof}`);
  }

  for (const botLike of [
    'Silver Fox 42', 'silver fox 42', 'SIlver Fox 42', 'SIlver Fox', 'Brave BIson 12', 'Brave MagpIe 12',
    'BRAVE OTTER 12', 'Brave 0tter 12', 'Brave Otter 1234', 'BraveOtter12',
    'Silver_Fox_42', 'Silver-Fox-42', 'Silver Fox',
  ]) {
    const r = validateCustomName(botLike);
    assert.equal(r.ok, false, `should block bot-like: ${botLike}`);
    assert.equal(r.code, 'bot', `${botLike} -> ${r.code}`);
  }
  assert.equal(validName('Silver Fox 42'), true, 'legacy validName stays intact for guest/bot names');
});

test('canonicalNameKey folds case, uppercase Greek/Cyrillic, stroked Latin, I<->l, diacritics, and separators while keeping Ciara distinct from Clara', () => {
  assert.equal(canonicalNameKey('Alex'), 'alex');
  assert.equal(canonicalNameKey('alex'), 'alex');
  assert.equal(canonicalNameKey('A_lex'), 'alex');
  assert.equal(canonicalNameKey('AIex'), 'alex', 'uppercase I folds with l');
  assert.equal(canonicalNameKey('Isla'), canonicalNameKey('lsla'));
  assert.equal(canonicalNameKey('Ian'), canonicalNameKey('lan'));
  assert.equal(canonicalNameKey('Iris'), canonicalNameKey('lris'));
  assert.equal(canonicalNameKey('IVAN'), canonicalNameKey('lVAN'));
  assert.equal(canonicalNameKey('ALI'), canonicalNameKey('ALl'));
  assert.equal(canonicalNameKey('Bill'), canonicalNameKey('BiII'));
  assert.equal(canonicalNameKey('Hannah'), canonicalNameKey('Hannaħ'));
  assert.equal(canonicalNameKey('Αlex'), 'alex', 'Greek Alpha folds to a');
  assert.equal(canonicalNameKey('Аlex'), 'alex', 'Cyrillic A folds to a');
  assert.equal(canonicalNameKey('Ηector'), 'hector', 'Greek capital Eta folds to h, not n');
  assert.equal(canonicalNameKey('Ήector'), 'hector', 'Accented Greek capital Eta folds to h');
  assert.equal(canonicalNameKey('Μaya'), 'maya', 'Greek capital Mu folds to m, not u');
  assert.equal(canonicalNameKey('Νadia'), 'nadia', 'Greek capital Nu folds to n, not v');
  assert.equal(canonicalNameKey('Álex'), 'alex');
  assert.equal(canonicalNameKey('Özgür'), canonicalNameKey('Ozgur'));
  assert.notEqual(canonicalNameKey('Alex'), canonicalNameKey('Alex 2'));
  assert.notEqual(canonicalNameKey('Ciara'), canonicalNameKey('Clara'), 'real name Ciara stays distinct from Clara');
  assert.notEqual(canonicalNameKey('민수'), canonicalNameKey('지훈'));
});

test('Names.resolveUnique prevents I<->l & stroked collisions, preserves shape/phone checks on suffix, enforces strict owner release & pid resume', () => {
  const n = new Names({ ttlMs: 10_000 });
  const a = n.resolveUnique('Alex', 0, 'conn:aaa');
  assert.deepEqual(a, { name: 'Alex', suffixed: false });
  n.claim(a.name, 'conn:aaa');

  // Visual I/l pairs collide in both directions while Ciara/Clara stay distinct
  n.claim('Isla', 'conn:isla');
  assert.equal(n.resolveUnique('lsla', 0, 'conn:other').suffixed, true, 'Isla vs lsla');
  n.claim('Olivia', 'conn:olivia');
  assert.equal(n.resolveUnique('OlivIa', 0, 'conn:other').suffixed, true, 'Olivia vs OlivIa');
  n.claim('Liam', 'conn:liam');
  assert.equal(n.resolveUnique('LIam', 0, 'conn:other').suffixed, true, 'Liam vs LIam');
  n.claim('Bill', 'conn:bill');
  assert.equal(n.resolveUnique('BiII', 0, 'conn:other').suffixed, true, 'Bill vs BiII');
  n.claim('Hannah', 'conn:hannah');
  assert.equal(n.resolveUnique('Hannaħ', 0, 'conn:other').suffixed, true, 'Hannah vs Hannaħ');
  n.claim('Ciara', 'conn:ciara');
  assert.equal(n.resolveUnique('Clara', 0, 'conn:other').suffixed, false, 'Ciara does not collide with Clara');

  // Suffixing a 6-digit name never produces an invalid 7-digit phone number
  n.claim('Ab 123456', 'conn:p1');
  assert.equal(n.resolveUnique('Ab 123456', 0, 'conn:p2'), null, 'rejects phone-pattern suffix Ab 123456 2');

  // Different player requesting different casing or I->l spoof gets suffixed
  const b = n.resolveUnique('alex', 0, 'conn:bbb');
  assert.deepEqual(b, { name: 'alex 2', suffixed: true });
  n.claim(b.name, 'conn:bbb');

  const c = n.resolveUnique('AIex', 0, 'conn:ccc');
  assert.equal(c.suffixed, true);
  assert.equal(canonicalNameKey(c.name), 'alex3');
  n.claim(c.name, 'conn:ccc');

  // Strict release: wrong explicit ownerKey does NOT decrement another owner's claim
  n.claim('Bob', 'pid:acct12345678');
  n.release('Bob', 'conn:wrong');
  assert.equal(n.free('Bob', 0, 'conn:other'), false, 'wrong owner release must not free Bob');
  n.release('Bob', 'pid:acct12345678');
  assert.equal(n.free('Bob', 0, 'conn:other'), true);

  // Same signed-in account on two tabs shares its name without suffixing
  const acc1 = n.resolveUnique('Elena', 0, 'pid:acc123456789');
  assert.deepEqual(acc1, { name: 'Elena', suffixed: false });
  n.claim(acc1.name, 'pid:acc123456789');
  const acc2 = n.resolveUnique('Elena', 0, 'pid:acc123456789');
  assert.deepEqual(acc2, { name: 'Elena', suffixed: false });
  n.claim(acc2.name, 'pid:acc123456789');

  // Account-held reconnect token cannot be resumed by a guest or another account
  n.claim('Zara', 'pid:acctZ1234567');
  n.hold('Zara', 'tokZ', 100, 'pid:acctZ1234567');
  assert.equal(n.resume('tokZ', 500, null), null, 'guest cannot resume pid-held token');
  assert.equal(n.resume('tokZ', 500, 'acctOther123'), null, 'other pid cannot resume pid-held token');
  assert.equal(n.resume('tokZ', 500, 'acctZ1234567'), 'Zara', 'same pid resumes cleanly');

  // Max-length name gets truncated cleanly so suffixed result stays <= NAME_MAX without trailing separator
  const longName = 'Alexander-Montgomery';
  assert.equal(longName.length, NAME_MAX);
  n.claim(longName, 'conn:10');
  const long2 = n.resolveUnique(longName, 0, 'conn:11');
  assert.equal(long2.suffixed, true);
  assert.ok([...long2.name].length <= NAME_MAX, `length ${long2.name.length}: ${long2.name}`);
  assert.ok(!/[ _'-] 2$/.test(long2.name), `no dangling separator: ${long2.name}`);
  assert.equal(checkNameShape(long2.name).ok, true);

  // Edge case: name with second letter at char 20 refuses invalid 1-letter truncation
  const edge = 'A12345_12345_12345_b';
  n.claim(edge, 'conn:20');
  assert.equal(n.resolveUnique(edge, 0, 'conn:21'), null, 'never produces shape-invalid 1-letter suffixed name');

  // Truncation on collision MUST re-validate every candidate with validateCustomName (no slur/staff/link exposure)
  for (const payload of ['Hey_My_Friends_fagzz', 'Alex_aaaaaaa_staffzz', 'Alex_aaaaaaaaa_comzz']) {
    assert.equal(validateCustomName(payload).ok, true, `precondition: ${payload} passes initially`);
    n.claim(payload, 'conn:30');
    const resolved = n.resolveUnique(payload, 0, 'conn:31');
    if (resolved) {
      assert.equal(resolved.suffixed, true);
      assert.equal(validateCustomName(resolved.name).ok, true, `suffixed candidate must pass validateCustomName: ${resolved.name}`);
      assert.ok(!/ (2|3|4|5|6|7|8|9)$/.test(resolved.name), `must skip invalid 18-char truncation: ${resolved.name}`);
    }
    n.release(payload, 'conn:30');
  }

  // Event-loop DoS guard: all-fail truncation payload and 998-taken/held collisions stay deterministically O(1)
  const dosName = 'I_b_c_d_e_f_klkesszz';
  assert.equal(validateCustomName(dosName).ok, true);
  n.claim(dosName, 'conn:40');
  const origFree = n.free.bind(n);
  let probeCalls = 0;
  n.free = (...a) => { probeCalls++; return origFree(...a); };
  try {
    probeCalls = 0;
    const tDos0 = performance.now();
    assert.equal(n.resolveUnique(dosName, 0, 'conn:41'), null);
    const dosMs = performance.now() - tDos0;
    assert.ok(probeCalls <= 1, `all-fail truncation must reject bases before probing suffixes (got ${probeCalls} probes)`);
    assert.ok(dosMs < 250, `all-fail resolveUnique must not stall event loop (took ${dosMs.toFixed(2)} ms)`);
  } finally {
    n.free = origFree;
  }
  n.release(dosName, 'conn:40');

  const fullBase = 'a_b_c_d_e_f_g_h';
  n.claim(fullBase, 'conn:50');
  for (let i = 2; i <= 999; i++) n.claim(`${fullBase} ${i}`, `conn:${50 + i}`);
  n.free = (...a) => { probeCalls++; return origFree(...a); };
  try {
    const tFull0 = performance.now();
    for (let k = 0; k < 120; k++) {
      probeCalls = 0;
      assert.equal(n.resolveUnique(fullBase, 0, `conn:burst${k}`), null);
      assert.ok(probeCalls <= 33, `998-taken resolveUnique must bound free() probes to O(1) (got ${probeCalls})`);
    }
    const fullBurstMs = performance.now() - tFull0;
    assert.ok(fullBurstMs < 2500, `120x 998-taken resolveUnique burst must stay bounded (took ${fullBurstMs.toFixed(2)} ms)`);
  } finally {
    n.free = origFree;
  }
  n.release(fullBase, 'conn:50');
  for (let i = 2; i <= 999; i++) n.release(`${fullBase} ${i}`, `conn:${50 + i}`);

  // Same O(1) probe bound when attacker fills 998 reconnect-held slots (hold() + 120x burst)
  const heldBase = 'b_c_d_e_f_g_h_i';
  n.hold(heldBase, 'tok-base', 0, 'conn:h0');
  for (let i = 2; i <= 999; i++) n.hold(`${heldBase} ${i}`, `tok-h-${i}`, 0, `conn:h${i}`);
  n.free = (...a) => { probeCalls++; return origFree(...a); };
  try {
    const tHeld0 = performance.now();
    for (let k = 0; k < 120; k++) {
      probeCalls = 0;
      assert.equal(n.resolveUnique(heldBase, 100, `conn:hburst${k}`), null);
      assert.ok(probeCalls <= 33, `998-held resolveUnique must bound free() probes to O(1) (got ${probeCalls})`);
    }
    const heldBurstMs = performance.now() - tHeld0;
    assert.ok(heldBurstMs < 2500, `120x 998-held resolveUnique burst must stay bounded (took ${heldBurstMs.toFixed(2)} ms)`);
  } finally {
    n.free = origFree;
  }
  // Expire holds past ttlMs (10_000) so normal resolution resumes cleanly
  assert.deepEqual(n.resolveUnique(heldBase, 20_000, 'conn:afterTtl'), { name: heldBase, suffixed: false });

  // Phone-suffix bucket skip: 6-digit valid base ('Ab_123456') fails stripPhones on 1/2/3-digit suffixes in O(1) checks
  assert.equal(validateCustomName('Ab_123456').ok, true);
  n.claim('Ab_123456', 'conn:60');
  n.free = (...a) => { probeCalls++; return origFree(...a); };
  try {
    probeCalls = 0;
    const tPhone0 = performance.now();
    assert.equal(n.resolveUnique('Ab_123456', 0, 'conn:61'), null);
    assert.ok(probeCalls <= 4, `phone-suffix bucket skip must stop after 1 probe per bucket (got ${probeCalls})`);
    assert.ok(performance.now() - tPhone0 < 250);
  } finally {
    n.free = origFree;
  }
  n.release('Ab_123456', 'conn:60');

  // 3-digit bucket skip: skips invalid 18- and 17-char truncations and lands on 16-char + ' 100'
  assert.equal(validateCustomName('Alex_aaaaa_dot_comzz').ok, true);
  n.claim('Alex_aaaaa_dot_comzz', 'conn:62');
  assert.deepEqual(n.resolveUnique('Alex_aaaaa_dot_comzz', 0, 'conn:63'), { name: 'Alex_aaaaa_dot_c 100', suffixed: true });
  n.release('Alex_aaaaa_dot_comzz', 'conn:62');

  // Held guest reconnect name blocks newcomers until TTL expires, while resume returns it cleanly
  n.hold('Alex', 'tokA', 100, 'conn:aaa');
  assert.equal(n.free('alex', 500, 'conn:99'), false);
  assert.equal(n.resume('tokA', 500), 'Alex');
  assert.equal(n.free('Alex', 500, 'conn:99'), true);

  // Custom flag on held names survives reconnect even when the chosen name is in the realistic student pool
  n.claim('Hannah Kim', 'conn:hk');
  n.hold('Hannah Kim', 'tokHK', 100, 'conn:hk', true);
  assert.equal(n.isHeldCustom('tokHK'), true);
  assert.equal(n.resume('tokHK', 500), 'Hannah Kim');
  n.claim('Diego Ramirez', 'conn:dr');
  n.hold('Diego Ramirez', 'tokDR', 100, 'conn:dr', false);
  assert.equal(n.isHeldCustom('tokDR'), false);
  assert.equal(n.resume('tokDR', 500), 'Diego Ramirez');
});

test('PEOPLE 2 student name pool: exhaustive validation across every First Last pair, diversity, gender disjointness, and save compat', () => {
  // All 7 Reno campus groups represented (Asian American split into East/Southeast/South for natural pairings)
  const cohortIds = new Set(STUDENT_COHORTS.map((c) => c.id));
  for (const id of ['anglo', 'latino', 'east_asian', 'southeast_asian', 'south_asian', 'black', 'mena', 'pacific_islander', 'native']) {
    assert.ok(cohortIds.has(id), `missing cohort ${id}`);
  }

  // Strictly disjoint women and men first-name pools
  const wFirst = new Set(STUDENT_FIRST_WOMEN);
  const mFirst = new Set(STUDENT_FIRST_MEN);
  for (const w of wFirst) assert.equal(mFirst.has(w), false, `gender overlap on first name: ${w}`);

  // Concrete examples from brief exist in pool and pass custom-name validation
  for (const [ex, g] of [['Maya Robinson', 'f'], ['Diego Ramirez', 'm'], ['Hannah Kim', 'f']]) {
    assert.equal(isStudentPoolName(ex), true, `example in pool: ${ex}`);
    assert.equal(studentNameGender(ex), g, `example gender: ${ex}`);
    assert.equal(validName(ex), true, `validName accepts: ${ex}`);
    assert.equal(validateCustomName(ex).ok, true, `validateCustomName accepts: ${ex}`);
    assert.equal(validateClientName(ex).ok, true, `validateClientName accepts: ${ex}`);
  }

  // Save/compat: legacy animal handles stay valid for existing accounts while still blocked for new custom names
  assert.equal(isLegacyGuestName('Calm Otter 42'), true);
  assert.equal(validName('Calm Otter 42'), true);
  assert.equal(isLegacyGuestName('Maya Robinson'), false);
  assert.equal(validateCustomName('Calm Otter 42').code, 'bot');

  // Exhaustively verify every producible pair passes shape, client, server, chat profanity filter, and ambient voice rules
  const flt = loadFilter();
  const voice = loadVoice();
  let count = 0;
  for (const full of allStudentNames()) {
    count++;
    assert.match(full, /^[A-Z][a-z]+ [A-Z][a-z]+$/, `First Last ASCII shape: ${full}`);
    assert.ok(full.length <= NAME_MAX, `within NAME_MAX: ${full}`);
    assert.equal(validName(full), true, `validName: ${full}`);
    assert.equal(checkNameShape(full).ok, true, `checkNameShape: ${full}`);
    assert.equal(validateClientName(full).ok, true, `validateClientName: ${full}`);
    assert.equal(validateCustomName(full, { filter: flt }).ok, true, `validateCustomName: ${full}`);
    assert.equal(filterWords(full, flt).hits, 0, `chat word filter clean: ${full}`);
    assert.deepEqual(errorsOf(checkVoice(`hey ${full}, how are you`, voice)), [], `ambient voice clean: ${full}`);
    assert.equal(renderedSafe(`hey ${full}`), true, `ambient render ASCII safe: ${full}`);
  }
  assert.ok(count >= 4000, `large non-repeating pool (${count} pairs)`);

  // Every starter name is a valid gender-matched First Last pair from the student pool
  for (const s of STARTER_NAMES_WOMEN) {
    assert.equal(isStudentPoolName(s), true, `starter woman in pool: ${s}`);
    assert.equal(studentNameGender(s), 'f', `starter woman gender: ${s}`);
  }
  for (const s of STARTER_NAMES_MEN) {
    assert.equal(isStudentPoolName(s), true, `starter man in pool: ${s}`);
    assert.equal(studentNameGender(s), 'm', `starter man gender: ${s}`);
  }

  // Every blocked public-figure/title pair is excluded from starters, pool lookup, and random generation
  const starterSet = new Set(STARTER_NAMES);
  for (const blocked of BLOCKED_STUDENT_PAIRS) {
    assert.equal(isStudentPoolName(blocked), false, `blocked pair excluded from pool: ${blocked}`);
    assert.equal(starterSet.has(blocked), false, `blocked pair excluded from starters: ${blocked}`);
  }
  for (const spot of [
    'Isaiah Simmons', 'Nathan Chen', 'Victor Cruz', 'Andre Reed', 'Andre Ward', 'Evan Turner',
    'Isaac Hayes', 'Abigail Spencer', 'Dylan Walsh', 'Zoe Bell', 'Monique Coleman', 'Nico Santos',
    'Arjun Reddy', 'Evan Hansen', 'Julian Alvarez', 'Daniela Vega',
    'Sofia Reyes', 'Zoe Perry', 'Imani Perry', 'Joel Miller', 'Luke Hughes',
  ]) {
    assert.equal(isStudentPoolName(spot), false, `famous pair absent: ${spot}`);
  }
  assert.equal(STUDENT_LAST_NAMES.includes('Lomeli'), false, 'Lomeli removed from Native cohort');
  assert.equal(STUDENT_LAST_NAMES.includes('Chino'), false, 'Chino removed from Native cohort');

  // studentName respects gender argument and never yields a blocked pair across 10,000 draws
  let seed = 1337;
  const rng = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < 10000; i++) {
    const wf = studentName(rng, 'f');
    const wm = studentName(rng, 'm');
    assert.equal(studentNameGender(wf), 'f', wf);
    assert.equal(studentNameGender(wm), 'm', wm);
    assert.equal(BLOCKED_STUDENT_PAIRS.has(wf), false, `random woman not blocked: ${wf}`);
    assert.equal(BLOCKED_STUDENT_PAIRS.has(wm), false, `random man not blocked: ${wm}`);
  }
});
