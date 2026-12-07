// PEOPLE lane (wave 3B) regression: a simulated student must not be told apart from a real player on screen.
// - the nameplate and detail formatters give both the same shape, text rule, accent and label (no badge field)
// - the person menu computes identical rows for both (ambient bots are kind:'player', simulated:null)
// - no player-visible string literal anywhere in src/server/shared says "Simulated student" or "SIM"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatNearbyPlate, formatAcademicDetail } from '../../shared/academics.js';
import { menuRows } from './menu-model.js';

const simAcad = { dept: 'geology', standing: 'junior', level: 16, sim: true };
const realAcad = { dept: 'geology', standing: 'junior', level: 16, sim: false };

test('nameplate formatter: sim and real students produce identical plates (no badge, same accent rule)', () => {
  const sim = formatNearbyPlate({ name: 'Sage Owl 19', level: 16, academic: simAcad, kind: 'player' });
  const real = formatNearbyPlate({ name: 'Sage Owl 19', level: 16, academic: realAcad, kind: 'player' });
  assert.equal(sim.text, real.text);
  assert.equal(sim.text, 'Lv 16 Sage Owl 19 · Geology');
  assert.equal(sim.accent, real.accent);
  assert.equal('badge' in sim, false);
  assert.equal('badge' in real, false);
  assert.ok(sim.kind === 'bot' && real.kind === 'player'); // code identifier only, never drawn differently
  // no department yet: same fallback accent for both
  const simU = formatNearbyPlate({ name: 'x', level: 2, academic: { dept: null, standing: 'freshman', sim: true } });
  const realU = formatNearbyPlate({ name: 'x', level: 2, academic: { dept: null, standing: 'freshman', sim: false } });
  assert.equal(simU.accent, realU.accent);
  assert.equal(simU.text, realU.text);
});

test('detail formatter: sim and real students get the same kindLabel and accent rule', () => {
  const sim = formatAcademicDetail({ name: 'Sage Owl 19', level: 16, academic: simAcad, kind: 'player' });
  const real = formatAcademicDetail({ name: 'Sage Owl 19', level: 16, academic: realAcad, kind: 'player' });
  assert.equal(sim.kindLabel, 'Student');
  assert.equal(real.kindLabel, 'Student');
  assert.equal(sim.accent, real.accent);
  assert.equal(sim.college, real.college);
  assert.equal(sim.department, real.department);
  assert.equal(sim.standing, real.standing);
  const simU = formatAcademicDetail({ name: 'x', level: 1, academic: { dept: null, standing: 'freshman', sim: true } });
  const realU = formatAcademicDetail({ name: 'x', level: 1, academic: { dept: null, standing: 'freshman', sim: false } });
  assert.equal(simU.accent, realU.accent);
});

test('person menu: an ambient simulated student (kind player, simulated null) gets the exact same rows as a real player', () => {
  // this is what src/mmo/people.js playerRows() produces for an ambient bot: the client never marks it
  const simPerson = { key: 'player:31', kind: 'player', id: 31, name: 'Sage Owl 19', level: 16, simulated: null, blockKey: 'Sage Owl 19' };
  const realPerson = { key: 'player:12', kind: 'player', id: 12, name: 'Wren', level: 7, simulated: null, blockKey: 'Wren' };
  const ctx = () => ({ blocked: () => false, friend: () => false, actions: {}, features: { pm: true, signedIn: true, mmoServer: true, report: true, snow: true }, canWhisper: () => true });
  const a = menuRows(simPerson, ctx()).map((r) => ({ id: r.id, label: r.label, order: r.order, enabled: r.enabled }));
  const b = menuRows(realPerson, ctx()).map((r) => ({ id: r.id, label: r.label, order: r.order, enabled: r.enabled }));
  assert.deepEqual(a, b);
});

test('acceptance grep: no player-visible string literal in src/server/shared says "Simulated student" or SIM', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const skip = /\.test\.|qa[\\/]|lint|cli\.js|README|\.md$/;
  const reSimLabel = /['"`][^'"`\n]*simulated student[^'"`\n]*['"`]/i;
  const reSimTag = /['"`][^'"`\n]*\bSIM\b[^'"`\n]*['"`]/; // uppercase SIM tag only, case-sensitive
  const hits = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'dist') walk(p); continue; }
      if (!/\.(js|mjs|html|css)$/.test(e.name)) continue;
      if (skip.test(e.name) || skip.test(p)) continue;
      const lines = fs.readFileSync(p, 'utf8').split('\n');
      lines.forEach((l, i) => { if (reSimLabel.test(l) || reSimTag.test(l)) hits.push(`${path.relative(root, p)}:${i + 1}: ${l.trim().slice(0, 120)}`); });
    }
  };
  for (const d of ['src', 'server', 'shared']) walk(path.join(root, d));
  assert.deepEqual(hits, []);
});

test('PEOPLE 2: story NPCs keep their original names while client snow simPlayers use realistic gender-matched First Last names', async () => {
  const { NPC_NAMES } = await import('../../shared/names.js');
  const { isStudentPoolName, studentNameGender } = await import('../../shared/student-names.js');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const talkablesSrc = fs.readFileSync(path.join(root, 'src/npc/talkables.js'), 'utf8');
  for (const npc of ['Clara', 'Devon', 'Hector', 'Maya', 'Nadia', 'Sam', 'Jordan', 'Tessa', 'Kenji', 'Marcus']) {
    assert.ok(NPC_NAMES.includes(npc), `NPC_NAMES keeps ${npc}`);
    assert.ok(talkablesSrc.includes(`name: '${npc}'`), `talkables.js keeps story NPC ${npc}`);
  }
  const snowSimSrc = fs.readFileSync(path.join(root, 'src/snow/simPlayers.js'), 'utf8');
  const matches = [...snowSimSrc.matchAll(/name:\s*'([^']+)'[\s\S]*?body:\s*'([fm]\d\d)'/g)];
  assert.equal(matches.length, 2, 'two offline quad simulated snowball students');
  for (const [, name, body] of matches) {
    assert.equal(isStudentPoolName(name), true, `snow simPlayer uses realistic student name: ${name}`);
    assert.equal(studentNameGender(name), body[0], `snow simPlayer ${name} matches body ${body}`);
  }
});
