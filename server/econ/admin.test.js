// server/admin/cli.js ECON commands, on real files in a temporary
// DATA_DIR with no server running (the tool opens chat.sqlite and year.sqlite itself).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { run } from '../admin/cli.js';
import { openStore } from '../chat/store.js';
import { openYearStore } from '../year/store.js';
import { openEconStore } from './store.js';
import { ipSharedTrades } from './admin.js';

function setup(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'econ-admin-'));
  const env = { DATA_DIR: dir, USER: 'tester' };
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, env };
}

function cli(env, argv) {
  const out = [];
  const code = run(argv, { env, out: (l) => out.push(l) });
  return { code, text: out.join('\n') };
}

/** Open the files as the server would, run fn(chat, year, econ), close them again (the server is "stopped" after). */
function withFiles(env, fn) {
  const chat = openStore({ env });
  const year = openYearStore({ env });
  const econ = openEconStore({ yearStore: year });
  year.setEconHooks({ forgetInTx: econ.forgetInTx });
  try { return fn(chat, year, econ); } finally { chat.close(); year.close(); }
}

const count = (year, sql, ...a) => Number(year.db.prepare(sql).get(...a).n);

/** After an adjust: invariants clean, and the admin ledger rows sum to the holder's wallet and item totals. */
function assertBalanced(env, pid, { silver, books }) {
  withFiles(env, (chat, year, econ) => {
    assert.deepEqual(econ.checkInvariants(), [], 'invariants');
    const h = Number(year.db.prepare('SELECT id FROM holders WHERE pid = ?').get(pid).id);
    const sum = year.db.prepare("SELECT COALESCE(SUM(silver_delta), 0) AS s, COALESCE(SUM(qty_delta), 0) AS q FROM econ_ledger WHERE holder = ? AND kind = 'admin'").get(h);
    assert.equal(Number(sum.s), silver, 'admin Silver rows');
    assert.equal(Number(sum.q), books, 'admin item rows');
    const st = econ.stateOf(h);
    assert.equal(st.silver, silver);
    assert.equal(st.items.filter((i) => i.kind === 'book.cse').reduce((n, i) => n + i.qty, 0), books);
  });
}

test('econ adjust / market / report with the server stopped; invariants stay clean', (t) => {
  const { env } = setup(t);
  const pid = withFiles(env, (chat, year, econ) => {
    const s = chat.signIn({ emailHash: 'eh-econ-1', name: () => 'Calm Otter 21', ipHash: 'ip-1', terms: null, tokenHash: 'tok-e1', sessionMs: 3600000 });
    assert.equal(s.state, 'signed_in');
    const acct = year.account(s.row.pid);
    econ.ensureWallet(acct.id);
    return s.row.pid;
  });

  let r = cli(env, ['econ', 'adjust', pid, 'silver', '+500', 'refund for a lost chest']);
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /silver \+500 -> 500; invariants clean/);
  assertBalanced(env, pid, { silver: 500, books: 0 });
  r = cli(env, ['econ', 'adjust', pid, 'silver', '-600', 'too much']);
  assert.equal(r.code, 2);
  assert.match(r.text, /not_enough_silver/);
  r = cli(env, ['econ', 'adjust', pid, 'silver', '+100000000', 'over the cap']);
  assert.equal(r.code, 2);
  assert.match(r.text, /silver_cap/);
  assertBalanced(env, pid, { silver: 500, books: 0 });
  r = cli(env, ['econ', 'adjust', pid, 'item', 'book.cse', '+3', 'support']);
  assert.equal(r.code, 0, r.text);
  assertBalanced(env, pid, { silver: 500, books: 3 });
  r = cli(env, ['econ', 'adjust', pid, 'item', 'book.cse', '-2', 'support undo']);
  assert.equal(r.code, 0, r.text);
  assertBalanced(env, pid, { silver: 500, books: 1 });
  r = cli(env, ['econ', 'adjust', pid, 'item', 'book.cse', '-5', 'more than held']);
  assert.equal(r.code, 2);
  assert.match(r.text, /no_item \(holds 1\)/);
  r = cli(env, ['econ', 'adjust', pid, 'silver', '-500', 'back to zero']);
  assert.equal(r.code, 0, r.text);
  assertBalanced(env, pid, { silver: 0, books: 1 });
  r = cli(env, ['econ', 'adjust', pid, 'silver', '+500', 'again']);
  assert.equal(r.code, 0, r.text);
  assert.equal(cli(env, ['econ', 'adjust', pid, 'item', 'book.nope', '+1', 'x']).code, 2);
  assert.equal(cli(env, ['econ', 'adjust', pid, 'silver', '+5']).code, 2, 'a reason is required');
  assert.equal(cli(env, ['econ', 'adjust', 'not-a-pid', 'silver', '+5', 'x']).code, 2);

  assert.equal(cli(env, ['econ', 'market', 'readonly']).code, 0);
  assert.equal(cli(env, ['econ', 'market', 'sideways']).code, 2);

  // A second account that "traded" with the first (a balanced buy/sale pair) from the same IP hash on the same day.
  const other = withFiles(env, (chat, year, econ) => {
    const s2 = chat.signIn({ emailHash: 'eh-econ-2', name: () => 'Quiet Heron 7', ipHash: 'ip-2', terms: null, tokenHash: 'tok-e2', sessionMs: 3600000 });
    const a = Number(year.db.prepare('SELECT id FROM holders WHERE pid = ?').get(pid).id);
    const b = Number(year.account(s2.row.pid).id);
    econ.ensureWallet(b);
    year.tx(() => {
      const at = Date.now();
      year.db.prepare("INSERT INTO econ_ledger (holder, at, kind, silver_delta, counterparty) VALUES (?, ?, 'buy', -20, ?)").run(a, at, b);
      year.db.prepare("INSERT INTO econ_ledger (holder, at, kind, silver_delta, counterparty) VALUES (?, ?, 'sale', 20, ?)").run(b, at, a);
      year.db.prepare('UPDATE econ_wallet SET silver = silver - 20 WHERE holder = ?').run(a);
      year.db.prepare('UPDATE econ_wallet SET silver = silver + 20 WHERE holder = ?').run(b);
      year.db.prepare("INSERT INTO econ_ip (holder, day_key, ip_hash) VALUES (?, '2026-12-05', 'iphash-shared-9f'), (?, '2026-12-05', 'iphash-shared-9f')").run(a, b);
    });
    assert.deepEqual(econ.checkInvariants(), []);
    return { pid: s2.row.pid, a, b };
  });

  r = cli(env, ['econ', 'report', '--days', '3']);
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /invariants: clean/);
  assert.match(r.text, /market_mode: readonly/);
  assert.match(r.text, new RegExp(`holder=${other.a} account "Calm Otter 21" silver=480`));
  assert.match(r.text, new RegExp(`holder=${other.b} account "Quiet Heron 7" silver=20`));
  assert.match(r.text, /admin=\+1000\/-500/);
  assert.match(r.text, new RegExp(`buyer holder=${other.a} account "Calm Otter 21" seller holder=${other.b} account "Quiet Heron 7" trades=1 silver=20`));
  // Spec 12: no pid, no IP and no IP hash anywhere in the report.
  for (const secret of [pid, other.pid, 'iphash-shared-9f', 'ip-1', 'ip-2', 'eh-econ-1', 'tok-e1']) {
    assert.ok(!r.text.includes(secret), `the report shows ${secret}`);
  }
  assert.doesNotMatch(r.text, /pid|ip_hash|ipHash/i);

  withFiles(env, (chat, year, econ) => {
    const h = Number(year.db.prepare("SELECT id FROM holders WHERE pid = ?").get(pid).id);
    const st = econ.stateOf(h);
    assert.equal(st.silver, 480);
    assert.equal(st.items.filter((i) => i.kind === 'book.cse').reduce((s, i) => s + i.qty, 0), 1);
    const rows = year.db.prepare("SELECT silver_delta, item_kind, qty_delta, note FROM econ_ledger WHERE holder = ? AND kind = 'admin' ORDER BY id").all(h);
    assert.equal(rows.length, 5);
    assert.equal(rows[0].note, 'tester: refund for a lost chest');
    assert.equal(econ.meta('market_mode'), 'readonly');
    assert.deepEqual(econ.checkInvariants(), []);
  });
});

test('econ commands without year.sqlite or without ECON tables say so', (t) => {
  const { env } = setup(t);
  let r = cli(env, ['econ', 'report']);
  assert.equal(r.code, 2);
  assert.match(r.text, /no year.sqlite here/);
  openYearStore({ env }).close();
  r = cli(env, ['econ', 'report']);
  assert.equal(r.code, 2);
  assert.match(r.text, /no ECON tables/);
  const year = openYearStore({ env });
  try {
    assert.equal(count(year, "SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'econ_%'"), 0, 'the tool created no ECON tables');
  } finally { year.close(); }
});

test('a refused econ adjust writes nothing, not even an empty wallet row', (t) => {
  const { env } = setup(t);
  const pid = withFiles(env, (chat, year) => {
    const s = chat.signIn({ emailHash: 'eh-nowallet', name: () => 'Calm Otter 40', ipHash: 'ip-9', terms: null, tokenHash: 'tok-nw', sessionMs: 3600000 });
    year.account(s.row.pid);
    return s.row.pid;
  });
  for (const argv of [['silver', '-5', 'x'], ['item', 'book.cse', '-1', 'x'], ['silver', '+100000001', 'x']]) {
    const r = cli(env, ['econ', 'adjust', pid, ...argv]);
    assert.equal(r.code, 2, r.text);
  }
  withFiles(env, (chat, year, econ) => {
    const h = Number(year.db.prepare('SELECT id FROM holders WHERE pid = ?').get(pid).id);
    for (const tb of ['econ_wallet', 'econ_ledger', 'econ_items']) {
      assert.equal(count(year, `SELECT COUNT(*) AS n FROM ${tb} WHERE holder = ?`, h), 0, tb);
    }
    assert.deepEqual(econ.checkInvariants(), []);
  });
});

/** Seed year.sqlite (with ECON rows) for pids; -> { key: holderId } */
function seedYear(env, pids) {
  const year = openYearStore({ env });
  try {
    const econ = openEconStore({ yearStore: year });
    const ids = {};
    for (const [k, pid] of Object.entries(pids)) {
      ids[k] = Number(year.account(pid).id);
      econ.grant(ids[k], 'chest.book', 2, { ledgerKind: 'admin', silver: 500, system: true });
    }
    return ids;
  } finally { year.close(); }
}
const yearKept = (env, id) => {
  const year = openYearStore({ env });
  try {
    return { holder: !!year.holderCreatedAt(id), econ: count(year, 'SELECT COUNT(*) AS n FROM econ_wallet WHERE holder = ?', id) + count(year, 'SELECT COUNT(*) AS n FROM econ_ledger WHERE holder = ?', id) };
  } finally { year.close(); }
};

test('ipSharedTrades: buyer/seller pairs that logged the same IP hash on the same Reno day', () => {
  const year = openYearStore({ file: ':memory:' });
  try {
    openEconStore({ yearStore: year });
    const db = year.db;
    const ins = db.prepare("INSERT INTO econ_ledger (holder, at, kind, item_kind, qty_delta, silver_delta, counterparty) VALUES (?, 1, 'buy', 'book.cse', 1, ?, ?)");
    ins.run(1, -20, 2);
    ins.run(1, -30, 2);
    ins.run(3, -15, 4);
    db.prepare("INSERT INTO econ_ip (holder, day_key, ip_hash) VALUES (1, '2026-12-01', 'aa'), (2, '2026-12-01', 'aa'), (3, '2026-12-01', 'bb'), (4, '2026-12-02', 'bb')").run();
    assert.deepEqual(ipSharedTrades(db), [{ buyer: 1, seller: 2, n: 2, silver: 50 }]);
  } finally {
    year.close();
  }
});

test('delete-account and purge are main\'s: they never open year.sqlite (the running server\'s reconcile forgets the YEAR record)', (t) => {
  const { dir, env } = setup(t);
  const pid = withFiles(env, (chat, year, econ) => {
    const s = chat.signIn({ emailHash: 'eh-r14-del', name: () => 'Calm Otter 61', ipHash: 'ip-1', terms: null, tokenHash: 'tok-r14-del', sessionMs: 3600000 });
    const acct = year.account(s.row.pid);
    econ.ensureWallet(acct.id);
    return s.row.pid;
  });
  const yearFile = path.join(dir, 'year.sqlite');
  const before = readFileSync(yearFile);
  let r = cli(env, ['delete-account', pid, '--yes']);
  assert.equal(r.code, 0, r.text);
  r = cli(env, ['purge', '0']);
  assert.equal(r.code, 0, r.text);
  assert.ok(readFileSync(yearFile).equals(before), 'year.sqlite is byte-for-byte unchanged');
  withFiles(env, (chat, year) => {
    assert.equal(count(year, 'SELECT COUNT(*) AS n FROM holders WHERE pid = ?', pid), 1, 'the YEAR record is still there for the server to forget');
  });
});
