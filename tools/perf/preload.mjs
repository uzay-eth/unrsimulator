// Build plugin (docs/fix/C/RESULT.md): start the downloads the first frame needs from index.html, instead of one after
// another as the code reaches each import() and fetch(). Nothing runs earlier: modulepreload only fetches and compiles
// a module, stylesheets are only fetched (each is still applied by the import that needs it, in the same order as
// before), and the data preload is the same request data.js makes, so fetch() takes it from the preload cache.
//
// The hints are written into index.html INERT, as <link data-rel="preload|modulepreload" data-href=...> (no rel, no href), followed
// by one small classic script (src/gl-gate.js, emitted as assets/gl-gate-<hash>.js). That script checks WebGL 2 and
// only then adds the real <link rel=...> tags: a browser that cannot play is told so and downloads none of this
// (issue #181). The page's CSP forbids an inline script, hence the file.
//
// Only features that nothing can switch for a single visit get a hint. A feature that a URL parameter can turn off
// (or on) is NOT hinted: index.html is the same for every URL, so a hint would download it for a visitor who switched it
// off (src/life/switch.js: off = not one byte fetched). Those keep their own conditional import() in src/main.js and
// src/engine/engine.js. The list below is also the table in docs/fix/C/RESULT.md and is checked by
// tools/perf/same-answers.test.mjs and tools/perf/hints-check.mjs.
import { packedNames } from '../build/gridpack.mjs';
import fs from 'node:fs';
import { createHash } from 'node:crypto';

/** Lazy features a URL parameter can switch: never hinted. url: the run-time rule (where it is decided). */
export const SWITCHABLE = [
  { feature: 'calm start screen and HUD', entries: ['src/ui/calm/index.js'], build: 'VITE_UI_CALM=1', url: '?ui=off turns it off, ?ui=calm on (src/main.js calmUI)' },
  { feature: 'snowball fight', entries: ['src/snow/index.js'], build: 'VITE_SNOWBALL=1', url: '?snow=0 turns it off, ?snow=<other> on (src/main.js snowOn)' },
  { feature: 'broom flight', entries: ['src/fly/index.js'], build: 'VITE_BROOM=1', url: '?broom=0|off turns it off, ?broom=1|on|true on (src/main.js broomOn)' },
  { feature: 'world skin (real, realm)', entries: ['src/real/skin.js', 'src/realm/skin.js'], build: 'VITE_WORLD_SKIN', url: '?skin=real|realm|classic (src/engine/engine.js constructor)' },
  { feature: 'Paint the N', entries: ['src/paintn/index.js'], build: 'VITE_PAINT_N=1', url: '?paintn=0 turns it off (src/paintn/place.js paintNOn)' },
  { feature: 'campus wildlife', entries: ['src/life/index.js'], build: 'VITE_LIFE=1', url: '?life=0|off turns it off, ?life=1|on on (src/life/switch.js lifeOn)' },
];

/** Lazy features only the build switches (no URL parameter, no stored setting): hinted when the build turns them on,
 * with exactly src/config.js's rule ('1' only; FIRST_YEAR from vite.config.js's define). */
export const BUILD_ONLY = [
  { feature: 'First Year', entries: ['src/year/index.js'], on: (env) => env.FIRST_YEAR === '1', build: 'FIRST_YEAR=1' },
  { feature: 'MMO shell', entries: ['src/mmo/index.js'], on: (env) => env.VITE_MMO === '1', build: 'VITE_MMO=1' },
  { feature: 'home-screen app', entries: ['src/pwa/index.js'], on: (env) => env.VITE_PWA === '1', build: 'VITE_PWA=1' },
];

/** Anything else every visit of a build loads and that deserves an early request (a font, say): one line here with
 * the reason, and tools/perf/hints-check.mjs accepts it. attrs: the link's attributes: rel (preload or modulepreload),
 * href, and of as, type, crossorigin, media, integrity, fetchpriority what it needs (src/gl-gate.js carries only those).
 * Empty today. */
export const OTHER_HINTS = [];

/** The lazy entries hinted for a build environment. */
export function lazyEntries(env) {
  return BUILD_ONLY.filter((f) => f.on(env)).flatMap((f) => f.entries);
}

/** public/data files that data.js fetches before anything is built (names from world.json's meta, as data.js does). */
export function dataFiles(root = '.') {
  try {
    const head = fs.readFileSync(`${root}/public/data/world.json`, 'utf8');
    const m = JSON.parse(head).meta;
    // the built page reads the packed height grids its world.json names (tools/build/gridpack.mjs, issue #180)
    const packed = packedNames(`${root}/public/data`);
    return ['world.json', packed.terrain, packed.far, m.trees.file].filter((f) => typeof f === 'string' && /^[\w.-]+$/.test(f));
  } catch { return []; }
}

/** The tags for a Rollup bundle (fileName -> chunk/asset) and a build environment: the inert hints, then the gate script. */
export function hintTags(bundle, env, data = dataFiles(), gate = gateAsset()) {
  const chunks = Object.values(bundle).filter((c) => c.type === 'chunk');
  const entry = chunks.find((c) => c.isEntry);
  const seen = new Set(entry ? [entry.fileName, ...entry.imports] : []);
  const js = [], css = [];
  const add = (c) => {
    if (!c || seen.has(c.fileName)) return;
    seen.add(c.fileName);
    for (const i of c.imports) add(bundle[i]);
    js.push(c.fileName);
    for (const f of c.viteMetadata?.importedCss || []) if (!css.includes(f)) css.push(f);
  };
  for (const id of lazyEntries(env)) add(chunks.find((c) => c.facadeModuleId?.replace(/\\/g, '/').endsWith('/' + id)));
  const links = [
    ...data.map((f) => ({ rel: 'preload', as: 'fetch', crossorigin: 'anonymous', href: `./data/${f}` })),
    ...js.map((f) => ({ rel: 'modulepreload', crossorigin: '', href: `./${f}` })),
    // crossorigin as on the <link rel=stylesheet crossorigin> Vite's import adds later, or the preload is not reused
    ...css.map((f) => ({ rel: 'preload', as: 'style', crossorigin: '', href: `./${f}` })),
    ...OTHER_HINTS.map((h) => ({ ...h.attrs })),
  ];
  if (!links.length) return [];
  // inert until src/gl-gate.js has seen WebGL 2: data-rel and data-href instead of rel and href (such a <link> requests
  // nothing, the browser's preload scanner does not see it, and Vite's loader, which skips a chunk's own hint when a
  // <link> with that href exists, does not count it); the gate script comes after them, so they exist when it runs
  return [
    ...links.map(({ rel, href, ...attrs }) => ({ tag: 'link', attrs: { 'data-rel': rel, ...attrs, 'data-href': href }, injectTo: 'head' })),
    // async: runs when it has arrived, without waiting for the page's stylesheet as a plain or deferred script would
    { tag: 'script', attrs: { async: true, src: `./${gate.fileName}` }, injectTo: 'head' },
  ];
}

/** src/gl-gate.js as the build ships it: its code without the comment lines (every visit downloads it first), under a
 * name that carries its hash (assets/ is cached for a year). */
export function gateAsset(root = '.') {
  const source = fs.readFileSync(`${root}/src/gl-gate.js`, 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  return { source, fileName: `assets/gl-gate-${createHash('sha256').update(source).digest('hex').slice(0, 8)}.js` };
}

export default function preloadPlugin(env) {
  const gate = gateAsset();
  return {
    name: 'unr-preload',
    apply: 'build',
    enforce: 'post',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: gate.fileName, source: gate.source });
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        if (!ctx.bundle) return html;
        return { html, tags: hintTags(ctx.bundle, env, dataFiles(), gate) };
      },
    },
  };
}
