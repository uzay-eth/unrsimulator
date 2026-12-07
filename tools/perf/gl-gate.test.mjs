// Issue #181: nothing of the game is requested before the WebGL 2 check, and the build's hint check says what is
// actually wrong. src/gl-gate.js (the page's first script) against a stub document; tools/perf/preload.mjs's tags;
// tools/perf/hints-check.mjs on made-up builds.
//   node --test tools/perf/gl-gate.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { hintTags, gateAsset } from './preload.mjs';
import { checkHints } from './hints-check.mjs';

const GATE = fs.readFileSync('src/gl-gate.js', 'utf8');

// a document with the build's inert hints in it; webgl2: what canvas.getContext('webgl2') answers ('throw' throws)
function runGate({ webgl2, booted = false, hints, source = GATE }) {
  const el = (attrs) => {
    const a = new Map(Object.entries(attrs));
    return { hasAttribute: (n) => a.has(n), getAttribute: (n) => (a.has(n) ? a.get(n) : null), setAttribute: (n, v) => a.set(n, String(v)), attrs: a };
  };
  const inert = hints.map(el);
  const added = [], asked = [];
  const document = {
    createElement(tag) {
      if (tag === 'canvas') return { getContext(kind) { asked.push(kind); if (webgl2 === 'throw') throw new Error('blocked'); return webgl2 ? {} : null; } };
      return el({});
    },
    querySelectorAll(sel) { assert.equal(sel, 'link[data-rel][data-href]'); return inert.filter((l) => l.hasAttribute('data-rel') && l.hasAttribute('data-href')); },
    head: { appendChild(l) { added.push(Object.fromEntries(l.attrs)); } },
  };
  const window = booted ? { __unrBooted: true } : {};
  vm.runInNewContext(source, { window, document });
  return { window, added, asked };
}
const HINTS = [
  { 'data-rel': 'preload', as: 'fetch', crossorigin: 'anonymous', 'data-href': './data/world.json' },
  { 'data-rel': 'modulepreload', crossorigin: '', 'data-href': './assets/year-abc.js' },
  { 'data-rel': 'preload', as: 'style', crossorigin: '', 'data-href': './assets/year-abc.css' },
];

test('gate: with WebGL 2 every inert hint becomes a real one, attributes kept; the answer is left for src/main.js', () => {
  const r = runGate({ webgl2: true, hints: HINTS });
  assert.equal(r.window.__unrWebGL2, true);
  assert.deepEqual(r.asked, ['webgl2']);
  assert.deepEqual(r.added, [
    { as: 'fetch', crossorigin: 'anonymous', href: './data/world.json', rel: 'preload' },
    { crossorigin: '', href: './assets/year-abc.js', rel: 'modulepreload' },
    { as: 'style', crossorigin: '', href: './assets/year-abc.css', rel: 'preload' },
  ]);
});

test('gate: only preload and modulepreload are switched on, and only the listed attributes are carried over', () => {
  const r = runGate({ webgl2: true, hints: [
    { 'data-rel': 'stylesheet', 'data-href': './x.css' },                                  // not a hint: left alone
    { 'data-rel': 'preload modulepreload', 'data-href': './y.js' },                        // not exactly one of the two
    { 'data-rel': 'preload', as: 'fetch' },                                                // no address
    { 'data-rel': 'preload', as: 'font', type: 'font/woff2', crossorigin: '', media: 'screen', integrity: 'sha384-x', fetchpriority: 'high', onload: 'alert(1)', onerror: 'alert(2)', style: 'x', id: 'i', href: './other', 'data-href': './f.woff2' },
  ] });
  assert.deepEqual(r.added, [{ as: 'font', crossorigin: '', type: 'font/woff2', media: 'screen', integrity: 'sha384-x', fetchpriority: 'high', rel: 'preload', href: './f.woff2' }]);
});

test('gate: without WebGL 2 (null, or getContext throws) nothing is requested and the answer is false', () => {
  for (const webgl2 of [null, 'throw']) {
    const r = runGate({ webgl2, hints: HINTS });
    assert.equal(r.window.__unrWebGL2, false);
    assert.deepEqual(r.added, []);
  }
});

test('gate: arriving after the game has started it does nothing at all', () => {
  const r = runGate({ webgl2: true, booted: true, hints: HINTS });
  assert.equal('__unrWebGL2' in r.window, false);
  assert.deepEqual(r.asked, []);
  assert.deepEqual(r.added, []);
});

test('src/main.js takes the gate\'s answer, marks the start before it asks, and asks before any lazy import', () => {
  // main.js cannot be loaded here (it builds the page); the lines the gate relies on are read from its text
  const main = fs.readFileSync('src/main.js', 'utf8');
  const fn = main.slice(main.indexOf('function hasWebGL2()'), main.indexOf('let engine = null'));
  assert.match(fn, /window\.__unrBooted = true;[^\n]*\n\s*if \(typeof window\.__unrWebGL2 === 'boolean'\) return window\.__unrWebGL2;/);
  assert.ok(fn.indexOf('__unrBooted = true') < fn.indexOf("getContext('webgl2')"));
  // asked once, at the top, and every import() that runs while the module is evaluated (outside any function, so
  // before boot() can turn the browser away) waits for a yes: the public build's home-screen app and calm interface
  // chunks are among the hinted files (issue #181, found in review)
  const lines = main.split('\n');
  const ask = lines.findIndex((l) => /^const webgl2 = hasWebGL2\(\);/.test(l));
  assert.ok(ask >= 0, 'const webgl2 = hasWebGL2(); at the top level');
  const topLevelImports = lines.map((l, i) => [l, i]).filter(([l]) => /^(const|let|var)\b.*\bimport\(/.test(l) || /^import\(/.test(l));
  assert.equal(topLevelImports.length, 2, topLevelImports.map(([l]) => l.slice(0, 60)).join(' | '));
  for (const [l, i] of topLevelImports) { assert.ok(i > ask, l.slice(0, 60)); assert.match(l, /= webgl2 && /, l.slice(0, 80)); }
  assert.match(main, /async function boot\(\) \{\n  if \(!webgl2\) \{/);
  assert.equal(main.match(/hasWebGL2\(\)/g).length, 2, 'the function and its one call');
});

const chunk = (fileName, id, imports = [], css = []) => ({ type: 'chunk', fileName, facadeModuleId: id && '/repo/' + id, imports, isEntry: false, viteMetadata: { importedCss: new Set(css) } });
const PUB = { FIRST_YEAR: '1', VITE_MMO: '1', VITE_PWA: '1' };

test('build tags: every hint is inert (data-rel and data-href, no rel, no href), then one async gate script named by its hash', () => {
  const bundle = {};
  for (const c of [{ ...chunk('assets/main.js', null), isEntry: true }, chunk('assets/year.js', 'src/year/index.js', [], ['assets/year.css']), chunk('assets/mmo.js', 'src/mmo/index.js')]) bundle[c.fileName] = c;
  const gate = gateAsset();
  // shipped without its comment lines, otherwise the same code (and it still runs: the first gate test, on this text)
  assert.equal(gate.source, GATE.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n'));
  assert.ok(!/^\s*\/\//m.test(gate.source) && gate.source.length < 1000, `${gate.source.length} bytes`);
  assert.deepEqual(runGate({ webgl2: true, hints: HINTS, source: gate.source }).added.length, 3);
  assert.equal(gate.fileName, `assets/gl-gate-${createHash('sha256').update(gate.source).digest('hex').slice(0, 8)}.js`);
  const tags = hintTags(bundle, PUB, ['world.json', 'terrain.bin']);
  const links = tags.filter((t) => t.tag === 'link');
  assert.deepEqual(links.map((t) => [t.attrs['data-rel'], t.attrs['data-href']]), [['preload', './data/world.json'], ['preload', './data/terrain.bin'], ['modulepreload', './assets/year.js'], ['modulepreload', './assets/mmo.js'], ['preload', './assets/year.css']]);
  assert.ok(links.every((t) => !('rel' in t.attrs) && !('href' in t.attrs) && t.injectTo === 'head'));
  assert.deepEqual(links[0].attrs, { 'data-rel': 'preload', as: 'fetch', crossorigin: 'anonymous', 'data-href': './data/world.json' });
  assert.deepEqual(tags.at(-1), { tag: 'script', attrs: { async: true, src: `./${gate.fileName}` }, injectTo: 'head' });
  assert.equal(tags.length, links.length + 1);
  // nothing to hint: no gate script either (src/main.js then asks itself)
  assert.deepEqual(hintTags({ 'assets/main.js': { ...chunk('assets/main.js', null), isEntry: true } }, {}, []), []);
});

// a build folder with a manifest shaped like Vite's and an index.html made of the given head
function fakeBuild(head) {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-'));
  fs.mkdirSync(path.join(dist, '.vite')); fs.mkdirSync(path.join(dist, 'assets'));
  fs.writeFileSync(path.join(dist, 'assets/gl-gate-0a1b2c3d.js'), GATE);
  fs.writeFileSync(path.join(dist, '.vite/manifest.json'), JSON.stringify({
    'index.html': { file: 'assets/main.js', isEntry: true, imports: ['_three.js'], css: ['assets/main.css'], dynamicImports: ['src/year/index.js', 'src/snow/index.js', 'src/tips/index.js'] },
    '_three.js': { file: 'assets/three.js' },
    'src/year/index.js': { file: 'assets/year.js', isDynamicEntry: true, css: ['assets/year.css'] },
    'src/snow/index.js': { file: 'assets/snow.js', isDynamicEntry: true },
    'src/tips/index.js': { file: 'assets/tips.js', isDynamicEntry: true }, // a lazy chunk no list in preload.mjs names
  }));
  fs.writeFileSync(path.join(dist, 'index.html'), `<html><head>${head}</head></html>`);
  return dist;
}
const inert = (rel, href) => `<link data-rel="${rel}" crossorigin="" data-href="./${href}">`;
const GATE_TAG = '<script async src="./assets/gl-gate-0a1b2c3d.js"></script>';
const OWN = '<link rel="modulepreload" crossorigin href="./assets/three.js"><link rel="stylesheet" crossorigin href="./assets/main.css">'; // what Vite writes for the entry
const problems = (head, other) => { const d = fakeBuild(head); try { return checkHints(d, ['world.json'], other).problems; } finally { fs.rmSync(d, { recursive: true, force: true }); } };

test('hint check: a build as preload.mjs writes it passes; the entry\'s own modulepreload may be live', () => {
  assert.deepEqual(problems(OWN + inert('preload', 'data/world.json') + inert('modulepreload', 'assets/year.js') + inert('preload', 'assets/year.css') + GATE_TAG), []);
  assert.deepEqual(problems(OWN), []); // nothing hinted: no gate script needed
});

test('hint check: a live hint for world data or a lazy chunk fails as "before the WebGL 2 check"', () => {
  const p = problems(OWN + '<link rel="preload" as="fetch" crossorigin="anonymous" href="./data/world.json">' + "<link href='./assets/year.js' rel='modulepreload'>" + GATE_TAG);
  assert.equal(p.length, 2);
  assert.match(p[0], /^data\/world\.json is requested by index\.html itself .*before the WebGL 2 check/);
  assert.match(p[1], /^assets\/year\.js is requested by index\.html itself/);
});

test('hint check: a live hint written without quotes, or among other rel words, is still seen', () => {
  const p = problems(OWN + '<link rel=preload as=fetch href=./data/world.json>' + '<link rel="prefetch modulepreload" href=./assets/year.js >' + GATE_TAG);
  assert.equal(p.length, 2);
  assert.match(p[0], /^data\/world\.json is requested by index\.html itself/);
  assert.match(p[1], /^assets\/year\.js is requested by index\.html itself/);
});

test('hint check: an inert hint of a shape the gate script does not switch on fails, each with its reason', () => {
  const ok = inert('preload', 'data/world.json');
  assert.match(problems(OWN + ok + '<link data-rel="stylesheet" data-href="./assets/year.css">' + GATE_TAG).join('\n'), /<link data-rel="stylesheet"> \(assets\/year\.css\): src\/gl-gate\.js switches on only preload and modulepreload/);
  assert.match(problems(OWN + ok + '<link data-rel="preload" as="fetch">' + GATE_TAG).join('\n'), /has no data-href/);
  assert.match(problems(OWN + ok + '<link data-rel="modulepreload" href="./assets/year.js" data-href="./assets/year.js">' + GATE_TAG).join('\n'), /the inert hint for assets\/year\.js also has a rel or an href/);
  assert.match(problems(OWN + ok + '<link data-rel="preload" rel="x" data-href="./data/world.json">' + GATE_TAG).join('\n'), /also has a rel or an href/);
  assert.deepEqual(problems(OWN + ok + GATE_TAG), []);
});

test('hint check: a switchable feature is named with its URL rule; an unlisted file gets "cannot tell" and the way out', () => {
  const p = problems(OWN + inert('modulepreload', 'assets/snow.js') + inert('modulepreload', 'assets/tips.js') + inert('preload', 'fonts/ui.woff2') + GATE_TAG);
  assert.equal(p.length, 3);
  assert.match(p[0], /^assets\/snow\.js is hinted, but it belongs only to snowball fight, which a visit can switch off \(\?snow=0/);
  for (const q of p.slice(1)) { assert.match(q, /cannot tell whether every visit loads it/); assert.match(q, /BUILD_ONLY or the file in OTHER_HINTS/); assert.doesNotMatch(q, /not loaded by every visit/); }
  // the way out works: a font listed with its reason passes
  const listed = [{ why: 'the start screen\'s face', attrs: { rel: 'preload', as: 'font', type: 'font/woff2', crossorigin: '', href: './fonts/ui.woff2' } }];
  assert.deepEqual(problems(OWN + inert('preload', 'fonts/ui.woff2') + GATE_TAG, listed), []);
});

test('hint check: inert hints need the async gate script after them, and the file in the build', () => {
  const h = OWN + inert('preload', 'data/world.json');
  assert.match(problems(h)[0], /no gl-gate script after them/);
  assert.match(problems(OWN + GATE_TAG + inert('preload', 'data/world.json'))[0], /no gl-gate script after them/);
  assert.match(problems(h + '<script src="./assets/gl-gate-0a1b2c3d.js"></script>')[0], /must be <script async src>/);
  assert.match(problems(h + '<script async type="module" src="./assets/gl-gate-0a1b2c3d.js"></script>')[0], /must be <script async src>/);
  assert.match(problems(h + '<script async src="./assets/gl-gate-ffffffff.js"></script>')[0], /is named by index\.html but is not in the build/);
});
