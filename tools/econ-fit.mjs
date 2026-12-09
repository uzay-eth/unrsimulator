#!/usr/bin/env node
// ECON fit sweep: nothing in the ECON panels is cut off, sticks out or is squeezed to nothing, and the ECON HUD does
// not sit under (or over) its neighbours, measured in headless Chromium on the real stylesheets and the real ECON DOM
// (tools/econ-fit/harness.js renders it with installEcon, as the node tests do). No WebGL, no game build.
//
//   node tools/econ-fit.mjs            the whole matrix; one line per failure; exit 1 on any
//   node tools/econ-fit.mjs --only market-sell-picker,hud   some panels only (overlap pass included unless --no-overlap)
//   node tools/econ-fit.mjs --no-cq    as a browser without container queries reads the stylesheets
//   node tools/econ-fit.mjs --stream   also each failure on stderr the moment it is found (a long run is read as it goes)
//   node tools/econ-fit.mjs --grid-only --dock=visitor   the grid in one ECON state's dock only (a visitor: the HUD's
//                                      Visitor chip in .hud-tl); --vp=, --shell=, --scene= narrow it further
//
// Matrix: 1440x900, 1024x768, 390x844, 375x667, 360x740, 844x390, 844x390 with 47 px safe areas left and right,
// 667x375; the MMO shell's one flat theme; every panel in harness.js PANELS; for the overlap pass every
// neighbour in NEIGHBOURS in every state (harness.js STATES), with the MMO shell (the public build) and without it.
// Then the generated grid (--no-grid skips it, --grid-only runs it alone): its widths are both sides of every @media
// width breakpoint in src/**/*.css (read now, so a new breakpoint is in the next run), each at a portrait and a
// landscape height, plus both sides of every height breakpoint at 844 and 1280 wide, plus 800x1280, 680x900 and
// 1280x720; each with calm on and off, the MMO shell on and off, the chat box (moba) and the always-on chat, and a touch
// device (isMobile: .is-mobile, the touch controls, notched insets) or not; compact as src/ui/index.js sets it; every
// scene (harness.js SCENES) over the ECON states; and in each grid shell the windows pass (harness.js windows: the Bag,
// against the round map's column, the snowball cluster and on a touch device the touch controls, and on a desktop
// against the key list too; the Character window is src/mmo's). --jobs=N pages at once
// (default 4).
//   node tools/econ-fit.mjs --windows  the windows pass alone, over the whole grid (--vp=, --shell= narrow it); with
//                                      --wprobe also every box it measured
//   node tools/econ-fit.mjs --wardrobe  the whole run with the wear slots in the Bag (src/wardrobe) and the season's
//                                      stall in every grid shell; --wardrobe-only: the wardrobe's own pass alone
// Needs the playwright devDependency and its Chromium (npx playwright install chromium). Not part of npm test.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { parseTable, regimeOf, bucket } from './econ-fit/table.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// the slot's calibration table (tools/econ-fit/calibrate.mjs): the strict room rule reads each regime's worst case there
const TABLE = parseTable(readFileSync(join(ROOT, 'tools/econ-fit/calibration.txt'), 'utf8'));
const CSS = [
  'src/ui/ui.css', 'src/ui/social.css', 'src/ui/adventurer.css', 'src/ui/hunt.css', 'src/ui/calm/calm.css', 'src/year/academics/academics.css', 'src/year/academics/advisor/advisor.css', 'src/mmo/mmo.css',
  'src/mmo/guide/guide.css', 'src/mmo/guide/guide-quest.css', 'src/mmo/guide/guide-pin.css', 'src/econ/econ.css', 'src/econ/market.css', 'src/xmas/xmas.css',
  'src/snow/snow.css',
];
const VIEWPORTS = [
  { name: '1440x900', width: 1440, height: 900, compact: false },
  { name: '1024x768', width: 1024, height: 768, compact: false },
  { name: '390x844', width: 390, height: 844, compact: true },
  { name: '375x667', width: 375, height: 667, compact: true },
  { name: '360x740', width: 360, height: 740, compact: true },
  { name: '844x390', width: 844, height: 390, compact: true },
  { name: '844x390-notched', width: 844, height: 390, compact: true, sal: 47, sar: 47 },
  { name: '667x375', width: 667, height: 375, compact: true },
];
const THEMES = ['glass'];

// ---- the generated grid
function cssFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const f = join(dir, e.name);
    if (e.isDirectory()) out.push(...cssFiles(f)); else if (e.name.endsWith('.css')) out.push(f);
  }
  return out;
}
/** Both sides of every @media width / height breakpoint in src/**\/*.css: max-width: N -> N and N+1; min-width: N -> N-1, N. */
export function breakpoints(root = ROOT) {
  const w = new Set(), h = new Set();
  for (const f of cssFiles(join(root, 'src'))) {
    for (const m of readFileSync(f, 'utf8').matchAll(/@media[^{]*/g)) {
      for (const q of m[0].matchAll(/(min|max)-(width|height)\s*:\s*(\d+(?:\.\d+)?)px/g)) {
        const v = Math.round(Number(q[3])); const set = q[2] === 'width' ? w : h;
        if (q[1] === 'max') { set.add(v); set.add(v + 1); } else { set.add(v - 1); set.add(v); }
      }
    }
  }
  return { widths: [...w].sort((a, b) => a - b), heights: [...h].sort((a, b) => a - b) };
}
/** The grid's heights for a width breakpoint: short (a landscape phone's 390, under the 520 px query), normal, tall. */
export const GRID_HEIGHTS = [390, 768, 1180];
function gridViewports() {
  const { widths, heights } = breakpoints();
  const vps = new Map();
  const add = (width, height) => { const name = `${width}x${height}`; if (!vps.has(name)) vps.set(name, { name, width, height }); };
  // every width breakpoint (both sides) at a short, a normal and a tall height
  for (const w of widths) for (const hgt of GRID_HEIGHTS) add(w, hgt);
  // every height breakpoint (both sides) at a portrait width (9:16, at least 320) and at landscape widths
  for (const hgt of heights) {
    const pw = Math.max(320, Math.round((hgt * 9) / 16));
    if (pw < hgt) add(pw, hgt);
    for (const w of [844, 1280]) if (hgt < w) add(w, hgt);
  }
  for (const v of VIEWPORTS) add(v.width, v.height);
  // the earlier review rectangles and QA's (680x900), and the old extras
  add(701, 600); add(720, 900); add(770, 700); add(844, 390); add(800, 1280); add(680, 900); add(1280, 720);
  return { list: [...vps.values()], widths, heights };
}
/** The switches of one grid run: every combination, compact as src/ui/index.js decides it. */
function gridShells(vp) {
  const out = [];
  // bar: the Adventurer quick bar (src/ui/hud.js .has-bar on the HUD root, its .qbar), on or off
  for (const calm of [true, false]) for (const mmo of [true, false]) for (const chat of ['moba', 'always']) for (const isMobile of [false, true]) for (const bar of [true, false]) {
    const compact = vp.width <= 700 || vp.height <= 520 || isMobile;
    const portrait = vp.height >= vp.width;
    const ins = isMobile ? (portrait ? { sat: 47, sab: 34 } : { sal: 47, sar: 47, sab: 21 }) : {};
    out.push({ calm, mmo, chat, isMobile, compact, bar, theme: 'glass', sal: 0, sar: 0, sat: 0, sab: 0, ...ins });
  }
  return out;
}
const shellTag = (o) => `${o.calm ? 'calm' : 'no-calm'} ${o.mmo ? 'mmo' : 'no-mmo'} ${o.chat === 'moba' ? 'chatbox' : 'chat-always'} ${o.isMobile ? 'touch' : 'desk'} ${o.bar ? 'bar' : 'no-bar'}${o.compact ? ' compact' : ''}`;

const args = process.argv.slice(2);
const only = (args.find((a) => a.startsWith('--only=')) || (args.includes('--only') ? '--only=' + args[args.indexOf('--only') + 1] : ''))
  .replace('--only=', '').split(',').filter(Boolean);
const noOverlap = args.includes('--no-overlap');
// --nb=a,b: these overlap neighbours only; --vp=390x844,...: these viewports only
const onlyNb = (args.find((a) => a.startsWith('--nb=')) || '--nb=').slice(5).split(',').filter(Boolean);
const onlyVp = (args.find((a) => a.startsWith('--vp=')) || '--vp=').slice(5).split(',').filter(Boolean);
// --no-cq: the stylesheets as a browser without container queries reads them (the @container blocks dropped, the
// @supports not (container-type) fallbacks applied)
const noCq = args.includes('--no-cq');
const noGrid = args.includes('--no-grid');
const windowsOnly = args.includes('--windows');
const gridOnly = args.includes('--grid-only') || windowsOnly || args.includes('--wardrobe-only') || args.includes('--pets-only');
const wprobe = args.includes('--wprobe');
// WARDROBE: --wardrobe: the same run with src/wardrobe installed in every state (tools/wardrobe-fit/harness.js: the Bag
// with the wear slots at its top) and, in each grid shell, its own pass (the Bag worn and bare, the season's stall);
// --wardrobe-only: that pass alone over the grid
const wardrobeOnly = args.includes('--wardrobe-only');
const wardrobe = args.includes('--wardrobe') || wardrobeOnly;
// PETS: --pets / --pets-only: Bag with Pets header button & pet tiles, HUD pet badge zero-overlap, Companion Pets window
const petsOnly = args.includes('--pets-only');
const pets = args.includes('--pets') || petsOnly;
const jobs = Math.max(1, Number((args.find((a) => a.startsWith('--jobs=')) || '--jobs=4').slice(7)) || 4);
// --shell=calm,no-mmo,...: grid shells whose tag has every word
const onlyShell = (args.find((a) => a.startsWith('--shell=')) || '--shell=').slice(8).split(',').filter(Boolean);
const onlyScene = (args.find((a) => a.startsWith('--scene=')) || '--scene=').slice(8).split(',').filter(Boolean);
// --dock=visitor (or open, folded, undeclared): the grid's and --ideal's ECON states with that dock only (--ideal: every
// scene in it; its lines carry the dock word after the shell's)
const onlyDock = (args.find((a) => a.startsWith('--dock=')) || '--dock=').slice(7) || undefined;
if (args.includes('--breakpoints')) { const g = gridViewports(); console.log(JSON.stringify({ ...breakpoints(), containerQueries: containerQueries(), viewports: g.list.length, shells: g.list.reduce((n, v) => n + gridShells(v).length, 0) })); process.exit(0); }
/** Every @container query in src/**\/*.css (the grid's viewports cover the widths its panels reach; listed here). */
function containerQueries(root = ROOT) {
  const out = [];
  for (const f of cssFiles(join(root, 'src'))) for (const m of readFileSync(f, 'utf8').matchAll(/@container[^{]*/g)) out.push(`${f.slice(root.length + 1)}: ${m[0].trim()}`);
  return out;
}
function dropContainerQueries(text) {
  let out = '', i = 0;
  for (;;) {
    const at = text.indexOf('@container', i);
    if (at < 0) return out + text.slice(i);
    out += text.slice(i, at);
    let j = text.indexOf('{', at), depth = 0;
    for (; j < text.length; j++) { if (text[j] === '{') depth++; else if (text[j] === '}' && --depth === 0) break; }
    i = j + 1;
  }
}

// the core HUD's key list as src/ui/hud.js writes it (its <kbd> and <b> tags, its words), read from the source now, so
// the harness draws the real markup and a change to it is in the next run
const HUD_HINT = /hint\.innerHTML = '([^']+)';/.exec(readFileSync(join(ROOT, 'src/ui/hud.js'), 'utf8'))?.[1];
if (!HUD_HINT || !HUD_HINT.includes('<kbd>')) throw new Error('econ-fit: the key list markup was not found in src/ui/hud.js');
// the broom's key, which src/fly/ui.js puts in the list after Space jump (VITE_BROOM=1 in the public build)
const BROOM_HINT = /addedHintSpan\.innerHTML = '([^']+)';/.exec(readFileSync(join(ROOT, 'src/fly/ui.js'), 'utf8'))?.[1];
if (!BROOM_HINT || !BROOM_HINT.includes('<kbd>')) throw new Error('econ-fit: the broom key markup was not found in src/fly/ui.js');
const bundle = await build({
  entryPoints: [join(ROOT, pets ? 'tools/pets-fit/harness.js' : wardrobe ? 'tools/wardrobe-fit/harness.js' : 'tools/econ-fit/harness.js')], bundle: true, format: 'iife', write: false, platform: 'browser',
  target: 'es2022', define: { 'import.meta.env': JSON.stringify(pets ? { VITE_PETS: '1' } : {}), __HUD_HINT_HTML__: JSON.stringify(HUD_HINT), __BROOM_HINT_HTML__: JSON.stringify(BROOM_HINT) }, logLevel: 'error',
});
const js = bundle.outputFiles[0].text;
// animations and transitions off: every box is measured where it settles
let css = [...CSS, ...(wardrobe ? ['src/wardrobe/wardrobe.css', 'src/wardrobe/shop.css'] : []), ...(pets ? ['src/pets/pets.css'] : [])].map((f) => `/* ${f} */\n${readFileSync(join(ROOT, f), 'utf8')}`).join('\n')
  + '\n*, *::before, *::after { animation: none !important; transition: none !important; }'
  + '\nbody.econfit-pe, body.econfit-pe * { pointer-events: auto !important; }';
if (noCq) css = dropContainerQueries(css).replaceAll('@supports not (container-type: inline-size)', '@supports (display: block)');
const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body></body><script>${js}</script></html>`;

const browser = await chromium.launch();
// --probe=<neighbour>: print every box in each viewport (MMO on, at the Joe, away, the dock open), then stop
const probe = (args.find((a) => a.startsWith('--probe=')) || '').slice(8);
if (probe) {
  for (const vp of VIEWPORTS) {
    if (onlyVp.length && !onlyVp.includes(vp.name)) continue;
    const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
    await page.setContent(html);
    const st = { place: args.includes('--at-task') ? 'task' : 'away', dock: (args.find((a) => a.startsWith('--dock=')) || '--dock=open').slice(7), atJoe: !args.includes('--no-joe') };
    const rows = await page.evaluate(([n, o, s]) => window.econFit.probe(n, o, s), [probe, { compact: vp.compact, theme: 'glass', sal: vp.sal || 0, sar: vp.sar || 0, mmo: !args.includes('--no-mmo') }, st]);
    console.log(`== ${vp.name}\n  ` + rows.join('\n  '));
    await page.close();
  }
  await browser.close();
  process.exit(0);
}
// --ideal: every non-busy grid scene in the grid viewports and shells picked by --vp and --shell (all by default) at its
// neighbours' worst-case content: the slot's column and the obstacle intervals in it (calibration of the regimes)
if (args.includes('--ideal')) {
  const scenes = await (async () => { const p = await browser.newPage(); await p.setContent(html); const s = await p.evaluate(() => window.econFit.scenes); await p.close(); return s; })();
  const vps = gridViewports().list.filter((vp) => !onlyVp.length || onlyVp.includes(vp.name));
  const work = [];
  for (const vp of vps) for (const o of gridShells(vp)) { const tag = shellTag(o); if (onlyShell.length && !onlyShell.every((w) => tag.split(' ').includes(w))) continue; work.push([vp, o, tag]); }
  let next = 0;
  await Promise.all(Array.from({ length: jobs }, async () => {
    while (next < work.length) {
      const [vp, o, tag] = work[next++];
      const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
      await page.setContent(html);
      for (const sc of scenes) {
        if (onlyScene.length && !onlyScene.includes(sc)) continue;
        const r = await page.evaluate(([n, oo]) => window.econFit.ideal(n, oo), [sc, { ...o, dock: onlyDock }]);
        if (r) console.log(`ideal ${vp.name} ${tag}${onlyDock ? ' ' + onlyDock : ''} ${sc} ${JSON.stringify(r)}`);
      }
      await page.close();
    }
  }));
  await browser.close();
  process.exit(0);
}
// --gprobe=<scene>: every box of one grid scene in the grid viewports and shells picked by --vp and --shell, then stop
const gprobe = (args.find((a) => a.startsWith('--gprobe=')) || '').slice(9);
if (gprobe) {
  for (const vp of gridViewports().list) {
    if (onlyVp.length && !onlyVp.includes(vp.name)) continue;
    for (const o of gridShells(vp)) {
      const tag = shellTag(o);
      if (onlyShell.length && !onlyShell.every((w) => tag.split(' ').includes(w))) continue;
      const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
      await page.setContent(html);
      const st = { place: args.includes('--at-task') ? 'task' : 'away', dock: (args.find((a) => a.startsWith('--dock=')) || '--dock=open').slice(7), atJoe: !args.includes('--no-joe') };
      const rows = await page.evaluate(([n, oo, s, w]) => window.econFit.gprobe(n, oo, s, w), [gprobe, o, st, args.includes('--worst')]);
      console.log(`== ${vp.name} ${tag}\n  ` + rows.join('\n  '));
      await page.close();
    }
  }
  await browser.close();
  process.exit(0);
}
// --dlg: the phone's task dialogue beside YEAR's building bar with the longest place and task words (QA)
if (args.includes('--dlg')) {
  for (const [w, hgt] of [[390, 844], [375, 667], [360, 740], [340, 740]]) {
    for (const o of [{ calm: true, mmo: true }, { calm: true, mmo: false }, { calm: false, mmo: true }]) {
      const page = await browser.newPage({ viewport: { width: w, height: hgt } });
      await page.setContent(html);
      const r = await page.evaluate((oo) => window.econFit.dlg(oo), { ...o, compact: true, isMobile: true, theme: 'glass', sat: 47, sab: 34, sal: 0, sar: 0 });
      console.log(`${w}x${hgt} ${o.calm ? 'calm' : 'no-calm'} ${o.mmo ? 'mmo' : 'no-mmo'}: ${JSON.stringify(r)}`);
      await page.close();
    }
  }
  await browser.close();
  process.exit(0);
}
// --l1: QA L1 (the quest note, the Advisor tracker, the pin card) with ECON and without it, then stop
if (args.includes('--l1')) {
  for (const vp of VIEWPORTS) {
    if (onlyVp.length && !onlyVp.includes(vp.name)) continue;
    for (const withEcon of [false, true]) {
      const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
      await page.setContent(html);
      const rows = await page.evaluate(([o, w]) => window.econFit.l1(o, w), [{ compact: vp.compact, theme: 'glass', sal: vp.sal || 0, sar: vp.sar || 0, mmo: true }, withEcon]);
      console.log(`== ${vp.name} ${withEcon ? 'with ECON' : 'without ECON (VITE_ECON=0)'}\n  ` + rows.join('\n  '));
      await page.close();
    }
  }
  await browser.close();
  process.exit(0);
}
const wnotes = []; // --wardrobe: what is noted and is not a failure (tools/wardrobe-fit/harness.js says which two cases)
const narrow = []; // --wardrobe: shells where the Bag alone does not fit, too narrow or too short (not measured; tools/wardrobe-fit/harness.js)
const folds = []; // grid: parts folded out of a slot too short for them (not failures: econ.css "the ECON HUD slot")
const failures = [];
if (args.includes('--stream')) failures.push = (...fs) => { for (const f of fs) process.stderr.write(`fail ${f}\n`); return Array.prototype.push.apply(failures, fs); };
let checks = 0;
let gridInfo = null;
try {
  for (const vp of gridOnly ? [] : VIEWPORTS) {
    if (onlyVp.length && !onlyVp.includes(vp.name)) continue;
    for (const theme of THEMES) {
      const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
      page.on('pageerror', (e) => failures.push(`${vp.name} ${theme} (page) error ${e.message}`));
      await page.setContent(html);
      const o = { compact: vp.compact, theme, sal: vp.sal || 0, sar: vp.sar || 0, mmo: true };
      const panels = await page.evaluate(() => window.econFit.panels);
      for (const panel of panels) {
        if (only.length && !only.includes(panel)) continue;
        checks++;
        let res;
        try { res = await page.evaluate(([p, opts]) => window.econFit.run(p, opts), [panel, o]); } catch (e) { res = [{ kind: 'error', sel: String(e.message).split('\n')[0], px: 0 }]; }
        for (const f of res) failures.push(`${vp.name} ${theme} ${panel} ${f.sel} ${f.kind} ${f.px}px`);
      }
      if (wardrobe && !only.length) {
        // the wardrobe's own pass on the named screens too (a touch device where compact, without a notch)
        checks++;
        let res;
        try { res = await page.evaluate((opts) => window.econFit.wardrobe(opts), o); } catch (e) { res = { ran: 1, out: [{ kind: 'error', sel: 'wardrobe ' + String(e.message).split('\n')[0], px: 0 }], boxes: [] }; }
        if (res.narrow) narrow.push(`${vp.name} ${theme} ${res.narrow}`);
        for (const n of res.notes || []) wnotes.push(`${vp.name} ${theme} ${n}`);
        for (const f of res.out) failures.push(`${vp.name} ${theme} wardrobe ${f.sel} ${f.kind} ${f.px}px [${f.box}]`);
        if (wprobe) for (const bb of res.boxes) console.log(`wprobe ${vp.name} ${bb}`);
      }
      if (pets && !only.length) {
        checks++;
        let res;
        try { res = await page.evaluate((opts) => window.econFit.pets(opts), o); } catch (e) { res = { ran: 1, out: [{ kind: 'error', sel: 'pets ' + String(e.message).split('\n')[0], px: 0 }], boxes: [] }; }
        for (const f of res.out) failures.push(`${vp.name} ${theme} pets ${f.sel} ${f.kind} ${f.px}px [${f.box}]`);
        if (wprobe) for (const bb of res.boxes) console.log(`pprobe ${vp.name} ${bb}`);
      }
      if (!noOverlap) {
        const { neighbours, needsMmo } = await page.evaluate(() => ({ neighbours: window.econFit.neighbours, needsMmo: window.econFit.needsMmo }));
        for (const mmo of [true, false]) {
          for (const nb of neighbours) {
            if (onlyNb.length && !onlyNb.includes(nb)) continue;
            if (!mmo && needsMmo.includes(nb)) continue;
            checks++;
            let res;
            try { res = await page.evaluate(([n, opts]) => window.econFit.overlap(n, opts), [nb, { ...o, mmo }]); } catch (e) { res = [{ kind: 'error', sel: String(e.message).split('\n')[0], px: 0 }]; }
            for (const f of res) failures.push(`${vp.name} ${theme} overlap:${nb} ${f.sel} ${f.kind} ${f.px}px [${f.box}]`);
          }
        }
      }
      await page.close();
    }
  }
  if (!noGrid && !noOverlap && !only.length) {
    const g = gridViewports();
    const tasks = [];
    for (const vp of g.list) {
      if (onlyVp.length && !onlyVp.includes(vp.name)) continue;
      for (const o of gridShells(vp)) {
        const tag = shellTag(o);
        if (onlyShell.length && !onlyShell.every((w) => tag.split(' ').includes(w))) continue;
        // the calibration table's rows for this viewport's regime and width bucket (the strict check reads the room there)
        const reg = regimeOf(vp.width, vp.height, { touch: o.isMobile, compact: o.compact }), bk = bucket(vp.width);
        tasks.push({ vp, o: { ...o, table: TABLE.filter((r) => r.reg === reg && r.width === bk), dock: onlyDock }, tag });
      }
    }
    let shellsRun = 0, statesRun = 0, windowsRun = 0, wardrobeRun = 0;
    const total = tasks.length;
    const worker = async () => {
      const ctx = await browser.newContext({ viewport: { width: 800, height: 600 } });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => failures.push(`grid (page) error ${e.message}`));
      await page.setContent(html);
      const scenes = await page.evaluate(() => window.econFit.scenes);
      for (let t = tasks.shift(); t; t = tasks.shift()) {
        await page.setViewportSize({ width: t.vp.width, height: t.vp.height });
        shellsRun++;
        if (shellsRun % 100 === 0) process.stderr.write(`grid: ${shellsRun} of ${total} shells, ${failures.length} failures so far\n`);
        if (!wardrobeOnly && !petsOnly) {
          let res;
          try { res = await page.evaluate((opts) => window.econFit.windows(opts), t.o); } catch (e) { res = { ran: 1, out: [{ kind: 'error', sel: 'windows ' + String(e.message).split('\n')[0], px: 0 }], boxes: [] }; }
          checks++; windowsRun += res.ran;
          for (const f of res.out) failures.push(`grid ${t.vp.name} ${t.tag} windows ${f.sel} ${f.kind} ${f.px}px [${f.box}]`);
          if (wprobe) for (const b of res.boxes) console.log(`wprobe ${t.vp.name} ${t.tag} ${b}`);
        }
        if (pets) {
          let res;
          try { res = await page.evaluate((opts) => window.econFit.pets(opts), t.o); } catch (e) { res = { ran: 1, out: [{ kind: 'error', sel: 'pets ' + String(e.message).split('\n')[0], px: 0 }], boxes: [] }; }
          checks++; wardrobeRun += res.ran;
          for (const f of res.out) failures.push(`grid ${t.vp.name} ${t.tag} pets ${f.sel} ${f.kind} ${f.px}px [${f.box}]`);
          if (wprobe) for (const bb of res.boxes) console.log(`pprobe ${t.vp.name} ${t.tag} ${bb}`);
        }
        if (wardrobe) {
          let res;
          try { res = await page.evaluate((opts) => window.econFit.wardrobe(opts), t.o); } catch (e) { res = { ran: 1, out: [{ kind: 'error', sel: 'wardrobe ' + String(e.message).split('\n')[0], px: 0 }], boxes: [] }; }
          checks++; wardrobeRun += res.ran;
          if (res.narrow) narrow.push(`${t.vp.name} ${t.tag} ${res.narrow}`);
          for (const n of res.notes || []) wnotes.push(`${t.vp.name} ${t.tag} ${n}`);
          for (const f of res.out) failures.push(`grid ${t.vp.name} ${t.tag} wardrobe ${f.sel} ${f.kind} ${f.px}px [${f.box}]`);
          if (wprobe) for (const bb of res.boxes) console.log(`wprobe ${t.vp.name} ${t.tag} ${bb}`);
        }
        if (windowsOnly || wardrobeOnly || petsOnly) continue;
        for (const sc of scenes) {
          if (onlyScene.length && !onlyScene.includes(sc)) continue;
          let res;
          try { res = await page.evaluate(([n, opts]) => window.econFit.grid(n, opts), [sc, t.o]); } catch (e) { res = { ran: 1, out: [{ kind: 'error', sel: String(e.message).split('\n')[0], px: 0 }] }; }
          if (!res.ran) continue;
          checks++; statesRun += res.ran;
          for (const f of res.out) failures.push(`grid ${t.vp.name} ${t.tag} ${f.sel} ${f.kind} ${f.px}px [${f.box}]`);
          for (const f of res.folds || []) folds.push(`fold ${t.vp.name} ${t.tag} ${f}`);
        }
      }
      await ctx.close();
    };
    await Promise.all(Array.from({ length: jobs }, worker));
    gridInfo = { viewports: g.list.length, widths: g.widths.length, heights: g.heights.length, shellsRun, statesRun, windowsRun, wardrobeRun };
  }
} finally {
  await browser.close();
}
for (const f of failures) console.log(f);
const gridLine = gridInfo ? `; grid: ${gridInfo.viewports} viewports (both sides of ${gridInfo.widths} width and ${gridInfo.heights} height breakpoint values), ${gridInfo.shellsRun} shells, ${gridInfo.statesRun} states, ${gridInfo.windowsRun} window cases, ${wardrobe ? gridInfo.wardrobeRun + ' wardrobe cases, ' : ''}${folds.length} fold${folds.length === 1 ? '' : 's'} (a part out of a slot too short for it)` : '';
if (args.includes('--folds')) for (const f of folds) console.log(f);
if (wardrobe) {
  for (const [kind, words] of [['narrow', 'too narrow for the Bag alone (its own grid is cut off, or on its side it has under 245 px between the touch controls)'], ['short', 'too short for the Bag alone (its body does not show one of its slots whole)']]) {
    const l = narrow.filter((n) => n.endsWith(' ' + kind));
    console.log(`wardrobe: ${l.length} shell${l.length === 1 ? '' : 's'} ${words}, not measured${l.length ? ' (' + [...new Set(l.map((n) => n.split(' ')[0]))].join(', ') + ')' : ''}`);
  }
}
if (wardrobe && args.includes('--narrow')) for (const n of narrow) console.log(`narrow ${n}`);
if (wardrobe) {
  const of = (re) => wnotes.filter((n) => re.test(n));
  const at = (l) => (l.length ? ' at ' + [...new Set(l.map((n) => n.split(' ')[0]))].join(', ') : '');
  const focus = of(/focus scrolled/), row = of(/its own row/);
  console.log(`wardrobe: ${wnotes.length} note${wnotes.length === 1 ? '' : 's'}: ${focus.length} a keyboard's focus scrolled a small Bag as it opened${at(focus)}; ${row.length} the stall button on its own row on a narrow phone on its side${at(row)}`);
}
if (wardrobe && args.includes('--notes')) for (const n of wnotes) console.log(`note ${n}`);
console.log(`econ-fit${wardrobe ? ' (with the wardrobe)' : ''}${noCq ? ' (no container queries)' : ''}: ${checks} checks over ${VIEWPORTS.length} viewports x ${THEMES.length} themes${gridLine}, ${failures.length} failure${failures.length === 1 ? '' : 's'}`);
process.exit(failures.length ? 1 : 0);
