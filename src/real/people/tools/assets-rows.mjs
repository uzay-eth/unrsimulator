// Regenerate this lane's rows in ASSETS.md (## people section) from public/real/people and public/real/mounts.
// node src/real/people/tools/assets-rows.mjs   (run from the repository root)
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
const RB = 'https://github.com/microsoft/Microsoft-Rocketbox';
const AUTH = 'Microsoft Corporation (Microsoft Rocketbox Avatar Library: Mar Gonzalez-Franco, Markus Wojcik, et al.)';
const ix = JSON.parse(fs.readFileSync('public/real/people/people.json', 'utf8'));
const src = Object.fromEntries(ix.people.map((p) => [p.id, p.source]));
function info(rel) {
  const base = path.basename(rel);
  if (rel.startsWith('public/real/mounts/')) {
    const m = JSON.parse(fs.readFileSync('src/real/people/tools/mounts-credits.json', 'utf8'))[base];
    if (!m) throw Error('no credit for ' + rel);
    return m;
  }
  if (base === 'people.json') return { url: RB, lic: 'MIT', changes: 'Index written by pack-meta.mjs: per-person height, region mean colours; per clip the speed of the planted foot and the stride phase, measured on the shipped clips by gait-meta.mjs', tiers: 'high,medium,low' };
  if (base === 'portraits.webp') return { url: RB, lic: 'MIT', changes: "4x4 studio portrait sprite sheet (640x640, WebP) rendered from the 16 catalogued Rocketbox adult avatars (f01-f20, m01-m20) wearing each body's defaultLook clothing colours for the character creator body picker", tiers: 'high,medium,low' };
  const am = base.match(/^anim-([mf])\.glb$/);
  if (am) return { url: `${RB}/tree/master/Assets/Animations`, lic: 'MIT', changes: `20 ${am[1] === 'm' ? 'male' : 'female'} Rocketbox clips (idle, look, talk, phone, wave, cheer, clap, laugh, shrug, dance, point, sit, walk x3, run x2, turn left 90 and right 90 in place, scoop = crouch_gestic) merged; facial bones dropped; long takes trimmed; 15 fps; resampled; rotations int16`, tiers: 'high,medium,low' };
  const m = base.match(/^([mf]\d\d)\.(glb|l1\.glb|c2\.webp|c1\.webp|n1\.webp|m\.webp)$/);
  if (!m) throw Error('unknown file ' + rel);
  const s = src[m[1]];
  const url = `${RB}/tree/master/Assets/Avatars/Adults/${s}`;
  const t = {
    glb: ['hipoly mesh (LOD0) + 30 % collapse-decimated LOD1 on one 52-bone skeleton (46 facial bones merged into the head); UVs packed into one atlas; KHR_mesh_quantization', 'high,medium'],
    'l1.glb': ['LOD1 mesh only (phone tier and far people), skeleton as above; KHR_mesh_quantization', 'low'],
    'c2.webp': ['body 1024 + head 512 + hair 512 colour textures packed into one 2048x1024 atlas, WebP q82', 'high'],
    'c1.webp': ['same atlas at 1024x512, WebP q80', 'medium,low'],
    'n1.webp': ['body + head normal maps packed into the atlas layout, 1024x512, WebP q88', 'high,medium'],
    'm.webp': ['recolour mask (R skin, G hair, B top, A bottom/shoes), 1024x512 lossless: head and clothes halves labelled per UV island and 3D head geometry by remask.mjs (eyes preserved from convert_avatar.py)', 'high,medium,low'],
  }[m[2]];
  return { url, lic: 'MIT', changes: t[0], tiers: t[1] };
}
const rows = [];
for (const dir of ['public/real/people', 'public/real/mounts']) {
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir).sort()) {
    const rel = `${dir}/${f}`;
    const data = fs.readFileSync(rel);
    const i = info(rel);
    rows.push(`| ${rel} | ${i.url} | ${i.lic} | ${i.author || AUTH} | ${createHash('sha256').update(data).digest('hex')} | ${data.length} | ${i.changes} | ${i.tiers} |`);
  }
}
const md = fs.readFileSync('ASSETS.md', 'utf8');
const head = '## people\n\n| Path | Source URL | Licence | Author | SHA256 | Bytes | Changes | Tiers |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n';
const a = md.indexOf(head); if (a < 0) throw Error('people section not found');
const rest = md.slice(a + head.length);
const next = rest.search(/^## /m);
const out = md.slice(0, a) + head + rows.join('\n') + (rows.length ? '\n' : '') + '\n' + rest.slice(next);
fs.writeFileSync('ASSETS.md', out);
const sum = { high: 0, medium: 0, low: 0 };
for (const r of rows) { const c = r.split('|').map((s) => s.trim()); for (const t of c[8].split(',')) sum[t] += Number(c[6]); }
console.log(rows.length, 'rows', sum);
