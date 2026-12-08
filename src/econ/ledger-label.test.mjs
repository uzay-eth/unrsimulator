// The UNR welcome grant: a server ledger row of kind `unr_welcome`; its client text is at most a ledger
// label. The label is "UNR welcome", it names a kind the server really writes, and no toast or other text says it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { LEDGER_LABEL, ledgerLabel } from './model.js';

test('the UNR welcome ledger kind has its label; other or unknown kinds have none', () => {
  assert.equal(ledgerLabel('unr_welcome'), 'UNR welcome');
  assert.deepEqual(Object.keys(LEDGER_LABEL), ['unr_welcome']);
  for (const k of ['welcome', 'starter', 'task_reward', '', null, undefined, 'toString', '__proto__']) assert.equal(ledgerLabel(k), null, String(k));
});

test('the label names a ledger kind the server writes (server/econ/store.js LEDGER_KINDS, read as text)', () => {
  const src = readFileSync(new URL('../../server/econ/store.js', import.meta.url), 'utf8');
  const m = src.match(/export const LEDGER_KINDS = Object\.freeze\(\[([\s\S]*?)\]\)/);
  assert.ok(m, 'LEDGER_KINDS');
  const kinds = [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
  for (const k of Object.keys(LEDGER_LABEL)) assert.ok(kinds.includes(k), k);
});

test('no other client text for the welcome: the label is the only place src/econ says it', () => {
  const dir = new URL('./', import.meta.url);
  const hits = readdirSync(dir).filter((f) => /\.js$/.test(f))
    .filter((f) => /UNR welcome|unr_welcome/i.test(readFileSync(new URL(f, dir), 'utf8')));
  assert.deepEqual(hits, ['model.js']);
});
