// Child of server/econ/catalogue.test.js (spec D6): reopens an existing ECON database under a catalogue whose PASS_CAP
// is 5, reads 5 Geology books into passes and uses the 5th pass. Prints one JSON line.
import { openYearStore } from '../../year/store.js';
import { openEconStore } from '../store.js';
import { PASS_CAP } from '../../../shared/econ.js';
import { courseById } from '../../../shared/academics.js';

const file = process.argv[2];
const ys = openYearStore({ file });
const es = openEconStore({ yearStore: ys });
const a = Number(ys.account('PASSCAP00001').id);
const c = courseById('geology-1');
const out = { passCap: PASS_CAP, sessions: c.sessionsRequired, schema: es.schemaVersion(), reads: [], error: null };
try {
  if (!es.enrolled(a).some((e) => e.courseId === c.id)) out.enrol = es.enrol(a, c.id).ok;
  es.grant(a, 'book.geology', 6, { ledgerKind: 'admin', system: true });
  for (let i = 0; i < 5; i++) {
    const book = es.stateOf(a).items.find((it) => it.kind === 'book.geology');
    out.reads.push(es.readBook(a, book.id, { enrolled: true, sessionsLeft: c.sessionsRequired }).ok);
  }
  out.passes = es.stateOf(a).passes.geology;
  out.sixth = es.readBook(a, es.stateOf(a).items.find((it) => it.kind === 'book.geology')?.id ?? 0, { enrolled: true, sessionsLeft: 6 });
  for (let i = 0; i < 5; i++) out[`use${i + 1}`] = es.usePass(a, 'geology');
  out.after = es.stateOf(a).passes.geology ?? 0;
  out.problems = es.checkInvariants();
} catch (err) {
  out.error = String(err?.message || err);
}
ys.close();
console.log(JSON.stringify(out));
