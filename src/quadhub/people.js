// The nine characters that exist only on the Quad market square. Pure data (no DOM, no three.js).
// Their ids match the hub-local entries in shared/quad-hub.js (HUB_PEOPLE) and their department ids match
// shared/academics.js (DEPARTMENTS). All names are invented; none is a real member of the university's staff.

const freezeLook = (look) => Object.freeze({ ...look });
const person = ({ id, name, role, level, marker, look, lines, depts }) => Object.freeze({
  id,
  name,
  role,
  level,
  marker,
  look: freezeLook(look),
  lines: Object.freeze([...lines]),
  ...(Array.isArray(depts) ? { depts: Object.freeze([...depts]) } : {}),
});

/** Frozen list of the nine characters standing only at the Quad market. */
export const HUB_NEW_PEOPLE = Object.freeze([
  person({
    id: 'hub-market',
    name: 'Rosa',
    role: 'Market keeper',
    level: 30,
    marker: 'market',
    look: { skin: 0xd49c6e, hair: 0x2c1e16, hairStyle: 'bun', top: 0x1f5c3a, bottom: 0x3b3028, shoes: 0x3a2c20, hat: 'beanie' },
    lines: [
      'The board has stood through more winters than I have. Do not lean on it; it has seniority.',
      'If you ever need quick Wolf Bucks for extra Skill Books, the bookstore counter in the Joe still pays on the spot.',
      'Every listing on this board comes from another student. Fair prices and warm gloves keep the square running.',
    ],
  }),
  person({
    id: 'hub-reader',
    name: 'Madame Sierra',
    role: 'Fortune reader',
    level: 38,
    marker: 'fortune',
    look: { skin: 0xe2b58e, hair: 0x241628, hairStyle: 'long', top: 0x4a2a6a, bottom: 0x2a1a3a, shoes: 0x242830, hat: 'none' },
    lines: [
      'Twelve cards, one for each hour on a clock face, and the deck turns at midnight in Reno.',
      'A lucky place is only an excuse to take a walk you had not planned yet.',
      'Keep an eye on your heels after a reading. The sparkle stays with you until the day ends.',
    ],
  }),
  person({
    id: 'hub-outfits',
    name: 'Holly',
    role: 'Outfitter',
    level: 28,
    marker: 'outfits',
    look: { skin: 0xf2d2b6, hair: 0x8c3b20, hairStyle: 'ponytail', top: 0xa82838, bottom: 0x2f333b, shoes: 0x6b4b32, hat: 'beanie' },
    lines: [
      'Reno wind cuts right across the Quad once the sun drops behind the Sierra. Layer up before you head north.',
      'I mend collars, steam wool coats and fold more scarves than I can count between classes.',
      'Stop back when the seasonal racks are ready; there is always something bright for the winter market.',
    ],
  }),
  person({
    id: 'hub-brooms',
    name: 'Elda',
    role: 'Broom Master',
    level: 40,
    marker: 'brooms',
    look: { skin: 0xdcb18c, hair: 0xc8cdd4, hairStyle: 'bun', top: 0x6e3b24, bottom: 0x25282e, shoes: 0x1e1c1a, hat: 'none' },
    lines: [
      'Good ash handles and balanced bristles make all the difference when you bank past Morrill Hall.',
      'Remember to land on your own two feet before you talk to anyone on campus. Courteous flyers make good neighbours.',
      'Give the bristles a brush after flying through snow, or the tail pulls left on every turn.',
    ],
  }),
  person({
    id: 'hub-prof-eng',
    name: 'Prof. Ada',
    role: 'Professor · Engineering',
    level: 45,
    marker: 'faculty',
    depts: ['cse'],
    look: { skin: 0x8d5a3b, hair: 0x1e1815, hairStyle: 'bun', top: 0x26487a, bottom: 0x2c3038, shoes: 0x242830, hat: 'none' },
    lines: [
      'People think a university is its buildings. Half the real thinking happens on the walk between them.',
      'We keep our labs warm inside the engineering building, even when the Quad is frosted over.',
    ],
  }),
  person({
    id: 'hub-prof-sci',
    name: 'Prof. Stellan',
    role: 'Professor · Science',
    level: 48,
    marker: 'faculty',
    depts: ['math', 'geology'],
    look: { skin: 0xebc29e, hair: 0xc8cdd4, hairStyle: 'short', top: 0x36604d, bottom: 0x4a4038, shoes: 0x3a2c20, hat: 'beanie' },
    lines: [
      'Between pure mathematics and Nevada geology, you learn to read both numbers and stone.',
      'Bring a notebook when you head to class; the clearest proofs start as quick sketches.',
    ],
  }),
  person({
    id: 'hub-prof-biz',
    name: 'Prof. Marisol',
    role: 'Professor · Business',
    level: 44,
    marker: 'faculty',
    depts: ['econ'],
    look: { skin: 0xd49c6e, hair: 0x452d1e, hairStyle: 'long', top: 0x6e2844, bottom: 0x2c3038, shoes: 0x242830, hat: 'none' },
    lines: [
      'A busy campus market is the best live lecture on supply and demand you will ever see.',
      'Watch how people trade time for convenience on the Quad, then bring your notes to class.',
    ],
  }),
  person({
    id: 'hub-prof-arts',
    name: 'Prof. Whit',
    role: 'Professor · Arts & Media',
    level: 46,
    marker: 'faculty',
    depts: ['english', 'journalism'],
    look: { skin: 0xf0d0b0, hair: 0x7b5233, hairStyle: 'curly', top: 0x946b32, bottom: 0x3b4252, shoes: 0x3a2c20, hat: 'none' },
    lines: [
      'Every bench and archway on the Quad has a story if you slow down long enough to listen.',
      'Clear sentences and verified facts never go out of style, whether you write essays or news.',
    ],
  }),
  person({
    id: 'hub-prof-life',
    name: 'Prof. Noor',
    role: 'Professor · Health & Nature',
    level: 47,
    marker: 'faculty',
    depts: ['nursing', 'ed-studies', 'nres'],
    look: { skin: 0xb67b4d, hair: 0x1e1815, hairStyle: 'ponytail', top: 0x256d78, bottom: 0x2c3038, shoes: 0xebe8e0, hat: 'beanie' },
    lines: [
      'Caring for people, guiding learners and tending the land all begin with paying close attention.',
      'Take a deep breath of cold Sierra air on your walk to class; it wakes the mind right up.',
    ],
  }),
]);

const BY_ID = new Map(HUB_NEW_PEOPLE.map((p) => [p.id, p]));

/** Look up one of the nine hub-only characters by id, or null. */
export function hubPersonById(id) {
  return typeof id === 'string' ? BY_ID.get(id) || null : null;
}
