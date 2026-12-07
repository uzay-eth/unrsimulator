// Fixture-DB and boot integration tests for one-time idempotent NAMES_MIGRATE=1 account migration.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore, loadSecret, makeHasher } from './store.js';
import { openProfileStore } from '../core/profiles.js';
import { createPresenceServer } from '../core/server.js';
import { testConfig, client, LOOK } from '../core/testkit.js';
import { isLegacyGuestName } from '../core/names.js';
import { isStudentPoolName, studentNameGender } from '../../shared/student-names.js';
import { isNamesMigrateEnabled, migrateLegacyAccountNames } from './migrate-names.js';

const LOOK_F08 = { ...LOOK, hairStyle: 'long', body: 'f08' };
const LOOK_M10 = { ...LOOK, hairStyle: 'short', body: 'm10' };
const LOOK_F_HAIR_ONLY = { ...LOOK, hairStyle: 'ponytail' };
delete LOOK_F_HAIR_ONLY.body;

function seedAccount(store, { pid, emailHash, name, created = 1_700_000_000_000, deleted = null }) {
  store.db.prepare(
    'INSERT INTO accounts (pid, email_hash, name, created, last_seen, last_ip_hash, deleted) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(pid, emailHash, name, created, created, 'iphash', deleted);
}

function readAccounts(store) {
  const map = new Map();
  for (const r of store.db.prepare('SELECT pid, name, deleted FROM accounts').all()) map.set(r.pid, r);
  return map;
}

test('isNamesMigrateEnabled defaults to false and accepts truthy env values only', () => {
  assert.equal(isNamesMigrateEnabled({}), false);
  assert.equal(isNamesMigrateEnabled({ NAMES_MIGRATE: '' }), false);
  assert.equal(isNamesMigrateEnabled({ NAMES_MIGRATE: '0' }), false);
  assert.equal(isNamesMigrateEnabled({ NAMES_MIGRATE: 'false' }), false);
  assert.equal(isNamesMigrateEnabled({ NAMES_MIGRATE: '1' }), true);
  assert.equal(isNamesMigrateEnabled({ NAMES_MIGRATE: 'true' }), true);
});

test('NAMES_MIGRATE=1 boot migration on pre-#344 fixture DB: exact legacy only, gender-matched, idempotent, count-only log', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'unr-names-migrate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const chatFile = join(dir, 'chat.sqlite');
  const profilesFile = join(dir, 'profiles.sqlite');

  // Seed a realistic pre-#344 fixture DB with legacy handles, custom/non-exact names, and a deleted mark.
  const seededChat = openStore({ file: chatFile, env: { DATA_DIR: dir } });
  const seededProfiles = openProfileStore({ file: profilesFile, env: { DATA_DIR: dir } });

  // Exact legacy handles that MUST be migrated:
  seedAccount(seededChat, { pid: 'legF00000001', emailHash: 'eh_leg_f1', name: 'Steady Trout 94', created: 100 });
  seedAccount(seededChat, { pid: 'legM00000002', emailHash: 'eh_leg_m2', name: 'Quiet Rabbit 65', created: 200 });
  seedAccount(seededChat, { pid: 'legH00000003', emailHash: 'eh_leg_h3', name: 'Silver Fox 10', created: 300 });
  seedAccount(seededChat, { pid: 'legN00000004', emailHash: 'eh_leg_n4', name: 'Bold Bobcat 99', created: 400 });

  // Profiles for 3 of the 4 legacy accounts:
  // - legF00000001 typed a custom profile name 'Can' on a woman body ('f08'): profile name MUST stay 'Can', account name gets woman pool name
  seededProfiles.save('legF00000001', { name: 'Can', look: LOOK_F08 });
  // - legM00000002 carried the legacy handle in profiles too on a man body ('m10'): BOTH account and profile update to same man pool name
  seededProfiles.save('legM00000002', { name: 'Quiet Rabbit 65', look: LOOK_M10 });
  // - legH00000003 has hairStyle-only woman look ('ponytail') and custom profile name 'Sienna': profile stays 'Sienna', account gets woman pool name
  seededProfiles.save('legH00000003', { name: 'Sienna', look: LOOK_F_HAIR_ONLY });
  // - legN00000004 has NO profile row (common when ONBOARD_ENABLED=0): account gets realistic student name

  // Non-exact / custom / already-new / deleted accounts that MUST NEVER be touched:
  const untouched = [
    ['newPool00001', 'eh_np1', 'Maya Robinson', null],       // already new pool
    ['custom000002', 'eh_c2', 'Uzay', null],                 // typed name
    ['lower0000003', 'eh_l3', 'steady trout 94', null],      // wrong case (case-sensitive!)
    ['upper0000004', 'eh_u4', 'STEADY TROUT 94', null],      // wrong case
    ['mixed0000005', 'eh_m5', 'Steady trout 94', null],      // wrong case
    ['badAdj000006', 'eh_ba6', 'Crimson Fox 42', null],      // adjective not in NAME_ADJECTIVES
    ['badAni000007', 'eh_bn7', 'Silver Wolf 42', null],      // animal not in NAME_ANIMALS
    ['lowNum000008', 'eh_ln8', 'Silver Fox 09', null],       // < 10 (old generator produced 10..99)
    ['oneDig000009', 'eh_od9', 'Silver Fox 9', null],        // 1 digit
    ['triDig000010', 'eh_td10', 'Silver Fox 100', null],     // 3 digits
    ['trailS000011', 'eh_ts11', 'Silver Fox 42 ', null],     // trailing space
    ['delMrk000012', 'eh_dm12', 'Calm Otter 42', 170000999], // soft-deleted mark
  ];
  for (const [pid, eh, name, deleted] of untouched) {
    seedAccount(seededChat, { pid, emailHash: eh, name, created: 500, deleted });
  }
  // Keep the soft-deleted mark alive across startup retireMarks() via an active mute sanction (just like production)
  seededChat.addSanction('mute', 'delMrk000012', Date.now() + 3_600_000, 'test');
  seededChat.close();
  seededProfiles.close();

  // 1. Boot with NAMES_MIGRATE=0 (default OFF): nothing changes, no names_migrate event logged
  const logsOff = [];
  const origLog = console.log;
  console.log = (...a) => logsOff.push(a.join(' '));
  let srvOff;
  try {
    srvOff = await createPresenceServer(
      testConfig({ quiet: false, onboardEnabled: false, env: { DATA_DIR: dir, NAMES_MIGRATE: '0' } }),
      { huntModule: false, ambientModule: false, simModule: false, flyModule: false },
    );
  } finally {
    console.log = origLog;
    if (srvOff) await srvOff.stop();
  }
  assert.equal(logsOff.some((l) => l.includes('"ev":"names_migrate"')), false, 'no migration event when NAMES_MIGRATE=0');
  {
    const check = openStore({ file: chatFile, env: { DATA_DIR: dir } });
    const rows = readAccounts(check);
    assert.equal(rows.get('legF00000001').name, 'Steady Trout 94');
    assert.equal(rows.get('legM00000002').name, 'Quiet Rabbit 65');
    check.close();
  }

  // 2. Boot with NAMES_MIGRATE=1 (even with ONBOARD_ENABLED=0, like production): migrates exact legacy handles
  const logsOn = [];
  console.log = (...a) => logsOn.push(a.join(' '));
  let srvOn;
  try {
    srvOn = await createPresenceServer(
      testConfig({ quiet: false, onboardEnabled: false, env: { DATA_DIR: dir, NAMES_MIGRATE: '1' } }),
      { huntModule: false, ambientModule: false, simModule: false, flyModule: false },
    );
  } finally {
    console.log = origLog;
    if (srvOn) await srvOn.stop();
  }

  const migLines = logsOn.filter((l) => l.includes('"ev":"names_migrate"'));
  assert.equal(migLines.length, 1, 'emits one names_migrate log line');
  const migEv = JSON.parse(migLines[0]);
  assert.deepEqual(
    { scanned: migEv.scanned, migrated: migEv.migrated, profilesMigrated: migEv.profilesMigrated, skipped: migEv.skipped },
    { scanned: 15, migrated: 4, profilesMigrated: 1, skipped: 11 },
  );
  // Count-only log check: only ts, ev, scanned, migrated, profilesMigrated, skipped keys
  assert.deepEqual(Object.keys(migEv).sort(), ['ev', 'migrated', 'profilesMigrated', 'scanned', 'skipped', 'ts']);

  const after1 = openStore({ file: chatFile, env: { DATA_DIR: dir } });
  const profAfter1 = openProfileStore({ file: profilesFile, env: { DATA_DIR: dir } });
  const rows1 = readAccounts(after1);

  const newF = rows1.get('legF00000001').name;
  const newM = rows1.get('legM00000002').name;
  const newH = rows1.get('legH00000003').name;
  const newN = rows1.get('legN00000004').name;

  for (const nm of [newF, newM, newH, newN]) {
    assert.equal(isStudentPoolName(nm), true, `migrated to realistic student pool name: ${nm}`);
    assert.equal(isLegacyGuestName(nm), false, `no longer legacy handle: ${nm}`);
  }
  // Gender matching from profiles.sqlite look (body and hairStyle fallback)
  assert.equal(studentNameGender(newF), 'f', `f08 body matched to woman's name: ${newF}`);
  assert.equal(studentNameGender(newM), 'm', `m10 body matched to man's name: ${newM}`);
  assert.equal(studentNameGender(newH), 'f', `ponytail hairStyle matched to woman's name: ${newH}`);

  // All migrated names are mutually unique and do not collide with any existing live account or custom profile name
  const migratedLower = [newF, newM, newH, newN].map((s) => s.toLowerCase());
  assert.equal(new Set(migratedLower).size, 4, 'migrated names are mutually unique');
  const existingLower = new Set([
    ...untouched.filter(([, , , del]) => del === null).map(([, , nm]) => nm.toLowerCase()),
    'can', 'sienna',
  ]);
  for (const nm of migratedLower) {
    assert.equal(existingLower.has(nm), false, `migrated name ${nm} must not collide with existing accounts/profiles`);
  }

  // Profiles: typed names untouched, exact legacy profile synced to new account name
  assert.equal(profAfter1.get('legF00000001')?.name, 'Can', 'player-typed profile name untouched');
  assert.equal(profAfter1.get('legH00000003')?.name, 'Sienna', 'player-typed profile name untouched');
  assert.equal(profAfter1.get('legM00000002')?.name, newM, 'legacy profile row synced to new account name');

  // Every non-exact account and deleted mark is completely untouched
  for (const [pid, , origName, deleted] of untouched) {
    assert.equal(rows1.get(pid).name, origName, `untouched account ${pid} stayed ${origName}`);
    assert.equal(rows1.get(pid).deleted, deleted);
  }

  // Log & audit privacy: zero old names, zero new names, zero pids appear in the migration log or audit detail
  const joinedMigLog = migLines.join('\n');
  for (const secret of ['Steady Trout 94', 'Quiet Rabbit 65', 'Silver Fox 10', 'Bold Bobcat 99', newF, newM, newH, newN, 'legF00000001', 'legM00000002']) {
    assert.equal(joinedMigLog.includes(secret), false, `migration log must not contain "${secret}"`);
  }
  const audits1 = after1.db.prepare("SELECT actor, action, detail FROM audit WHERE action = 'names_migrate'").all();
  assert.equal(audits1.length, 1);
  assert.deepEqual(JSON.parse(audits1[0].detail), { migrated: 4 });
  after1.close();
  profAfter1.close();

  // 3. Re-boot with NAMES_MIGRATE=1 (idempotency): 0 migrated, 0 writes, rows identical, no new audit row
  const logsAgain = [];
  console.log = (...a) => logsAgain.push(a.join(' '));
  let srvAgain;
  try {
    srvAgain = await createPresenceServer(
      testConfig({ quiet: false, onboardEnabled: false, env: { DATA_DIR: dir, NAMES_MIGRATE: '1' } }),
      { huntModule: false, ambientModule: false, simModule: false, flyModule: false },
    );
  } finally {
    console.log = origLog;
    if (srvAgain) await srvAgain.stop();
  }

  const migAgain = JSON.parse(logsAgain.find((l) => l.includes('"ev":"names_migrate"')));
  assert.deepEqual(
    { scanned: migAgain.scanned, migrated: migAgain.migrated, profilesMigrated: migAgain.profilesMigrated, skipped: migAgain.skipped },
    { scanned: 15, migrated: 0, profilesMigrated: 0, skipped: 15 },
  );
  const after2 = openStore({ file: chatFile, env: { DATA_DIR: dir } });
  const rows2 = readAccounts(after2);
  assert.equal(rows2.get('legF00000001').name, newF);
  assert.equal(rows2.get('legM00000002').name, newM);
  assert.equal(rows2.get('legH00000003').name, newH);
  assert.equal(rows2.get('legN00000004').name, newN);
  assert.equal(after2.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action = 'names_migrate'").get().n, 1, 'no duplicate audit row on idempotent no-op');
  after2.close();
});

test('migrateLegacyAccountNames without profiles.sqlite does not create it, avoids profile/account collisions, and recovers mid-crash legacy profiles', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'unr-names-mig-noprof-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const chatFile = join(dir, 'chat.sqlite');
  const missingProfilesFile = join(dir, 'profiles.sqlite');
  const cs = openStore({ file: chatFile, env: { DATA_DIR: dir } });
  t.after(() => cs.close());

  seedAccount(cs, { pid: 'accA00000001', emailHash: 'eh1', name: 'Steady Trout 94', created: 10 });
  seedAccount(cs, { pid: 'accB00000002', emailHash: 'eh2', name: 'Hannah Bennett', created: 20 });

  // Deterministic rand that always returns 0 (which selects first cohort/first name/first surname = 'Hannah Bennett' or 'Ethan Bennett')
  const res = migrateLegacyAccountNames({ chatStore: cs, profilesFile: missingProfilesFile, rand: () => 0 });
  assert.deepEqual(res, { scanned: 2, migrated: 1, profilesMigrated: 0, skipped: 1 });
  assert.equal(existsSync(missingProfilesFile), false, 'must never create profiles.sqlite when absent');
  const newName = cs.q.accByPid.get('accA00000001').name;
  assert.equal(isStudentPoolName(newName), true);
  assert.notEqual(newName.toLowerCase(), 'hannah bennett', 'must skip already-existing live account name');

  // Crash-recovery test: accounts already migrated, profiles still carries exact legacy handle
  const ps = openProfileStore({ file: ':memory:' });
  t.after(() => ps.close());
  ps.save('accA00000001', { name: 'Steady Trout 94', look: LOOK_F08 });
  const rec = migrateLegacyAccountNames({ chatStore: cs, profilesStore: ps, rand: () => 0 });
  assert.deepEqual(rec, { scanned: 2, migrated: 0, profilesMigrated: 1, skipped: 2 });
  assert.equal(ps.get('accA00000001')?.name, newName, 'recovers orphaned legacy profile name to match migrated account');
});

test('NAMES_MIGRATE=1 with ONBOARD_ENABLED=1 uses hub.profiles directly and existing session token welcomes with migrated name', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'unr-names-mig-onboard-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const chatFile = join(dir, 'chat.sqlite');
  const profilesFile = join(dir, 'profiles.sqlite');
  const cs = openStore({ file: chatFile, env: { DATA_DIR: dir } });
  const ps = openProfileStore({ file: profilesFile, env: { DATA_DIR: dir } });
  const hasher = makeHasher(loadSecret({ DATA_DIR: dir }, dir));
  const rawToken = 'existing-pre344-session-token-1234567890';
  seedAccount(cs, { pid: 'onbF00000001', emailHash: 'eh_onb_1', name: 'Gentle Sparrow 24', created: 100 });
  cs.q.sessInsert.run(hasher.token(rawToken), 'onbF00000001', Date.now(), Date.now() + 86_400_000);
  ps.save('onbF00000001', { name: 'Gentle Sparrow 24', look: LOOK_F08 });
  cs.close();
  ps.close();

  const srv = await createPresenceServer(
    testConfig({ quiet: true, onboardEnabled: true, env: { DATA_DIR: dir, NAMES_MIGRATE: '1', AUTH_ENABLED: '1' } }),
    { huntModule: false, ambientModule: false, simModule: false, flyModule: false },
  );
  t.after(() => srv.stop());

  const acc = srv.hub.chat._internals.store.q.accByPid.get('onbF00000001');
  const prof = srv.hub.profiles.get('onbF00000001');
  assert.equal(isStudentPoolName(acc.name), true);
  assert.equal(studentNameGender(acc.name), 'f', 'woman body f08 migrated to woman name');
  assert.equal(prof?.name, acc.name, 'legacy profile row updated in-place via attached hub.profiles');

  // Returning player reconnecting with pre-existing session token immediately gets the migrated name
  const c = client(srv, { hello: false });
  t.after(() => c.close());
  await c.open;
  c.send({ t: 'hello', v: 1, look: LOOK_F08, auth: rawToken });
  const w = await c.type('welcome');
  assert.equal(w.name, acc.name, 'returning session welcomes with migrated realistic name');
});
