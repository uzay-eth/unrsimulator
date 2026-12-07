// Admin CLI (server/admin/cli.js) on an in-memory store: mute flow, argument checks, terminal-escape safety.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../admin/cli.js';
import { openStore, PERMANENT } from './store.js';

function cli(store, ...args) { const out = []; const code = run(args, { store, out: (l) => out.push(l), env: { USER: 'tester' } }); return { code, text: out.join('\n') }; }

test('admin: mute/unmute, bad arguments, audit trail', () => {
  const store = openStore({ file: ':memory:', env: {} });
  try {
    store.q.accInsert.run('AAAAAAAAAAAA', 'h1', 'Quiet Heron 42', Date.now(), Date.now(), 'ff'.repeat(16));
    assert.equal(cli(store, 'mute', 'AAAAAAAAAAAA', '2h', 'spam').code, 0);
    const m = store.activeSanction('mute', 'AAAAAAAAAAAA');
    assert.ok(m && m.until > Date.now() + 7000000 && m.until < Date.now() + 7300000);
    assert.equal(cli(store, 'mute', 'AAAAAAAAAAAA', 'perm').code, 0);
    assert.equal(store.activeSanction('mute', 'AAAAAAAAAAAA').until, PERMANENT);
    assert.match(cli(store, 'account', 'AAAAAAAAAAAA').text, /mute until permanent/);
    assert.match(cli(store, 'unmute', 'AAAAAAAAAAAA').text, /unmute/);
    assert.equal(store.activeSanction('mute', 'AAAAAAAAAAAA'), null);
    assert.equal(cli(store, 'mute', 'not a pid', '2h').code, 2);
    assert.equal(cli(store, 'ban', 'AAAAAAAAAAAA', 'forever').code, 2);
    assert.equal(cli(store, 'ban-ip', 'not-an-ip', '1h').code, 2);
    assert.equal(cli(store, 'chat', 'maybe').code, 2);
    assert.equal(cli(store, 'nonsense').code, 2);
    assert.equal(cli(store, 'ban-ip', '--pid', 'AAAAAAAAAAAA', '1d').code, 0);
    assert.ok(store.activeSanction('ipban', 'ff'.repeat(16)));
    const audit = store.db.prepare('SELECT actor, action FROM audit ORDER BY id').all().map((r) => `${r.actor}:${r.action}`);
    assert.deepEqual(audit, ['tester:mute', 'tester:mute', 'tester:unmute', 'tester:ban-ip']);
  } finally { store.close(); }
});

test('admin: stored text cannot inject terminal escape sequences', () => {
  const store = openStore({ file: ':memory:', env: {} });
  try {
    const evil = 'hi \x1b]0;pwned\x07 \x1b[2J \u202Egnp.exe';
    store.q.msgInsert.run(Date.now(), 'campus', 'AAAAAAAAAAAA', 'Name\x1b[31m', null, evil, '');
    store.q.reportInsert.run(Date.now(), null, 'x', 'AAAAAAAAAAAA', null, 'N\x1b[1m', 1, 'spam', 'note\x1b[0m',
      JSON.stringify({ seen: [{ id: 1, ch: 'campus', from: 'AAAAAAAAAAAA', name: 'n\x1b', text: evil, ts: 1 }], around: [] }));
    for (const args of [['log'], ['reports'], ['show', '1']]) {
      const { text } = cli(store, ...args);
      assert.ok(!/[\x1b\x07\u202E]/.test(text), `${args[0]} output is clean`);
      if (args[0] !== 'reports') assert.match(text, /hi \?\]0;pwned\?/);
    }
  } finally { store.close(); }
});
