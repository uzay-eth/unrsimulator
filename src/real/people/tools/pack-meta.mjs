// Merge per-avatar and per-gender metadata into public/real/people/people.json (runtime index).
import fs from 'node:fs';
const [W, OUT, ...ids] = process.argv.slice(2);
const people = ids.map((id) => {
  const m = JSON.parse(fs.readFileSync(`${W}/${id}.meta.json`, 'utf8'));
  return { id, source: m.source, g: id[0], height: m.height, pelvisY: m.pelvisY,
    skin: m.skin, hair: m.hair, top: m.top, bottom: m.bottom, shoes: m.shoes,
    hasHair: m.maskCoverage.hair > 1500, tris: m.tris };
});
const anims = {};
for (const g of ['m', 'f']) anims[g] = JSON.parse(fs.readFileSync(`${W}/anim-${g}.json`, 'utf8'));
fs.writeFileSync(`${OUT}/people.json`, JSON.stringify({ version: 1, people, anims }) + '\n');
console.log('people.json', people.length);
