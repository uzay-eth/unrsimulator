// After a build: what index.html asks for early, and when.
//   node tools/perf/hints-check.mjs [dist]        (runs at the end of `npm run build`, after the budgets)
// tools/perf/preload.mjs writes its hints inert (<link data-rel="preload|modulepreload" data-href=...>) and
// src/gl-gate.js switches them on after the WebGL 2 check. This check fails a build, with the reason, when:
//   1. an inert hint names a file that belongs only to a feature a URL parameter can switch off (SWITCHABLE in
//      preload.mjs): index.html is the same for every URL, so that visit would download what it switched off. A chunk
//      shared by two such features and by nothing every visit loads counts too;
//   2. an inert hint names a file this check cannot place: not world data, not reachable by static imports from the
//      page entry or from a BUILD_ONLY feature's entry, not listed in OTHER_HINTS. It may well be loaded by every
//      visit; the check does not know, and says how to tell it;
//   3. a hint is live in index.html itself (rel="preload|modulepreload") for anything but the page entry's own static
//      imports (Vite adds those; the page needs them even to say that WebGL 2 is missing): that file would be
//      requested before the WebGL 2 check (issue #181);
//   4. there are inert hints but no <script async src=...gl-gate-<hash>.js> after them (they would never be switched
//      on, or too late);
//   5. an inert hint is not of the shape the gate script switches on (a data-rel other than preload or modulepreload,
//      no data-href, or a rel or href of its own).
// Every <link> is read, whatever the attribute order and whether its values are quoted.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BUILD_ONLY, SWITCHABLE, OTHER_HINTS, dataFiles } from './preload.mjs';

const clean = (href) => (href || '').replace(/^\.\//, '').replace(/^\//, '');

export function checkHints(dist = 'dist', data = dataFiles(), other = OTHER_HINTS) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dist, '.vite/manifest.json'), 'utf8'));
  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  // an attribute's value, quoted either way or not at all; undefined when the tag has no such attribute
  const attr = (tag, name) => { const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i')); return m ? m[1] ?? m[2] ?? m[3] : undefined; };
  const has = (tag, name) => new RegExp(`\\s${name}(?=[\\s=>/])`, 'i').test(tag);
  // rel is a list of words: any of them being a hint makes the link one
  const isHint = (v) => (v || '').toLowerCase().split(/\s+/).some((w) => w === 'preload' || w === 'modulepreload');
  const links = [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => ({ tag: m[0], at: m.index }));
  const live = links.filter((l) => isHint(attr(l.tag, 'rel'))).map((l) => clean(attr(l.tag, 'href')));
  const inertLinks = links.filter((l) => has(l.tag, 'data-rel'));
  const inert = inertLinks.map((l) => clean(attr(l.tag, 'data-href')));

  // files reachable by static imports from a set of manifest keys (the chunk, its stylesheets and assets)
  const closure = (keys) => {
    const files = new Set(), seen = new Set();
    const visit = (k) => {
      const r = manifest[k];
      if (!r || seen.has(k)) return;
      seen.add(k);
      files.add(r.file);
      for (const c of r.css || []) files.add(c);
      for (const a of r.assets || []) files.add(a);
      for (const i of r.imports || []) visit(i);
    };
    keys.forEach(visit);
    return files;
  };
  const entry = closure(Object.keys(manifest).filter((k) => manifest[k].isEntry));
  const always = new Set([...entry, ...closure(BUILD_ONLY.flatMap((f) => f.entries)), ...data.map((f) => `data/${f}`), ...other.map((h) => clean(h.attrs?.href))]);
  const problems = [];
  // the shape src/gl-gate.js switches on: data-rel preload or modulepreload, data-href, and neither rel nor href
  for (const l of inertLinks) {
    const rel = attr(l.tag, 'data-rel'), href = attr(l.tag, 'data-href');
    if (rel !== 'preload' && rel !== 'modulepreload') problems.push(`<link data-rel="${rel ?? ''}"> (${clean(href) || 'no data-href'}): src/gl-gate.js switches on only preload and modulepreload, this one would never be requested early`);
    if (!href) problems.push(`an inert hint (<link data-rel="${rel ?? ''}">) has no data-href: src/gl-gate.js takes the address from data-href`);
    if (has(l.tag, 'href') || has(l.tag, 'rel')) problems.push(`the inert hint for ${clean(href) || '?'} also has a rel or an href: it must carry data-rel and data-href only (with an href, the bundler's loader takes it for a hint already made and adds none of its own when the gate script does not run)`);
  }
  for (const h of inert) {
    if (!h) continue; // reported above
    if (always.has(h)) continue;
    const of = SWITCHABLE.filter((f) => closure(f.entries).has(h));
    if (of.length) problems.push(`${h} is hinted, but it belongs only to ${of.map((f) => f.feature).join(' and ')}, which a visit can switch off (${of.map((f) => f.url).join('; ')}): no hint for it`);
    else problems.push(`${h} is hinted, and this check cannot tell whether every visit loads it: it is not world data and not reached by static imports from the page entry or a BUILD_ONLY feature. If every visit loads it, list its entry in BUILD_ONLY or the file in OTHER_HINTS (tools/perf/preload.mjs); if a URL parameter can switch it off, list it in SWITCHABLE and do not hint it`);
  }
  for (const h of live) {
    if (entry.has(h)) continue;
    problems.push(`${h} is requested by index.html itself (rel=), before the WebGL 2 check: write it as <link data-rel=...> (tools/perf/preload.mjs does) so src/gl-gate.js switches it on after the check`);
  }
  if (inertLinks.length) {
    const lastHint = Math.max(...inertLinks.map((l) => l.at));
    const gate = [...html.matchAll(/<script\b[^>]*\ssrc\s*=\s*["']([^"']*gl-gate-[0-9a-f]+\.js)["'][^>]*>/gi)].find((m) => m.index > lastHint);
    if (!gate) problems.push('index.html has inert hints (<link data-rel=...>) but no gl-gate script after them: they would never be switched on');
    else if (!/\sasync\b/i.test(gate[0]) || /\s(defer|type)\b/i.test(gate[0])) problems.push('the gl-gate script must be <script async src> (no defer, no type): it has to run as soon as it arrives, not after the stylesheet or the module graph');
    else if (!fs.existsSync(path.join(dist, clean(gate[1])))) problems.push(`${clean(gate[1])} is named by index.html but is not in the build`);
  }
  return { hinted: inert, live, problems };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { hinted, live, problems } = checkHints(process.argv[2] || 'dist');
  console.log(`index.html hints, switched on after the WebGL 2 check (${hinted.length}): ${hinted.join(' ')}`);
  console.log(`index.html requests at once, besides the entry script and its stylesheet (${live.length}): ${live.join(' ') || 'nothing'}`);
  if (problems.length) { console.error(problems.join('\n')); process.exitCode = 1; } else console.log('hints: only what every visit loads, and only after the WebGL 2 check');
}
