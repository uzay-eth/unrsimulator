// The running duel's panel, measured without the game: a static page with the real stylesheets (src/ui/ui.css,
// src/mmo/mmo.css) and the panel's own markup (src/mmo/index.js showDuel), at several phone sizes and at 1440x900,
// in both MMO themes, with the widest names the name lists can make, in the count ("get ready") and with the clock,
// with the opponent's snowball dots (none held, some, all five) and without them (the number not known).
// Fails (exit 1) when a part leaves the panel or the screen, when the player's own score is cut, when parts of the
// row lie on each other, when the dots leave the panel or are wider than the name's place, when the hit pulse's
// first frame reaches the clock, or when Leave duel is smaller than 44 px on a phone.
//   node tools/fix/panelbox.mjs [--out <dir>] [--before <git ref>]
// UNR_PW_WS=<ws address of a Playwright browser server>: draw in that browser and not in one started here (the page
// is built from text, so the other machine needs nothing from this one).
// --before <ref>: draw the panel as that commit drew it (its src/mmo/mmo.css, the markup without dots), measure
// nothing and only write the stills, named `...-before.jpg` (for a before/after pair from the same place).
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { STUDENT_FIRST_WOMEN, STUDENT_FIRST_MEN, STUDENT_LAST_NAMES } from '../../shared/student-names.js';

const argv = process.argv.slice(2);
const opt = (k) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : null);
const out = opt('--out'), before = opt('--before');
const mmoCss = before ? execFileSync('git', ['show', before + ':src/mmo/mmo.css'], { encoding: 'utf8' }) : fs.readFileSync('src/mmo/mmo.css', 'utf8');
const css = fs.readFileSync('src/ui/ui.css', 'utf8') + '\n' + mmoCss;
// [width, height, phone]
const SIZES = [[390, 844, true], [375, 667, true], [360, 640, true], [320, 568, true], [1440, 900, false]];
const browser = process.env.UNR_PW_WS ? await chromium.connect(process.env.UNR_PW_WS) : await chromium.launch();
console.log('browser: ' + browser.version() + (process.env.UNR_PW_WS ? ' (a browser server)' : ' (started here)'));
const rows = [], bad = [];
for (const [w, hgt, phone] of SIZES) {
  const ctx = await browser.newContext({ viewport: { width: w, height: hgt }, deviceScaleFactor: 1, isMobile: phone, hasTouch: phone });
  const page = await ctx.newPage();
  await page.setContent(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body{margin:0;height:100%;background:#5d7a8c}${css}</style><div class="unr-ui ${phone ? 'compact ' : ''}mmo-root" style="position:fixed;inset:0"><div id="hud" class="mmo-on"><div class="mmo-layer"></div></div></div>`);
  for (const theme of ['a', 'b']) {
    // the widest name in this theme's font, measured in the page; then one ordinary and one short name
    const widest = await page.evaluate(({ A, B, theme }) => {
      // as in the game: the theme on the HUD element, `mmo-in-duel` on the layer (src/mmo/index.js applyTheme, showDuel)
      document.getElementById('hud').className = 'mmo-on mmo-theme-' + theme;
      document.querySelector('.mmo-layer').className = 'mmo-layer mmo-in-duel';
      const probe = document.createElement('span'); probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;font:700 16px ' + getComputedStyle(document.getElementById('hud')).getPropertyValue('--m-head');
      document.body.append(probe);
      const wOf = (t) => { probe.textContent = t; return probe.getBoundingClientRect().width; };
      const a = A.slice().sort((x, y) => wOf(y) - wOf(x))[0], b = B.slice().sort((x, y) => wOf(y) - wOf(x))[0];
      probe.remove();
      return a + ' ' + b;
    }, { A: [...STUDENT_FIRST_WOMEN, ...STUDENT_FIRST_MEN], B: STUDENT_LAST_NAMES, theme });
    for (const name of [widest, 'Maya Robinson', 'Clara']) {
      // me, them, clock, the opponent's snowballs (null: not known, no dots)
      for (const [me, them, clock, balls] of [[0, 0, 'get ready', 3], [0, 0, '1:00', 5], [2, 2, '0:08', 2], [1, 0, '0:31', 0], [0, 1, '0:44', null]]) {
        const b = await page.evaluate(async ({ name, me, them, clock, balls, legacy }) => {
          const layer = document.querySelector('.mmo-layer'); layer.textContent = '';
          const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
          const el = h('div', 'mmo-duel'); const score = h('div', 'mmo-duel-score'); const sub = h('div', 'mmo-duel-sub');
          let sMe, sOpp, sName, dots = null;
          if (legacy) { sMe = h('span', '', 'You ' + me); sOpp = sName = h('span', '', them + ' ' + name); score.append(sMe, h('i', '', '–'), sOpp); }
          else {
            sMe = h('span', 'mmo-duel-me', 'You ' + me); sName = h('span', 'mmo-duel-name', them + ' ' + name);
            dots = h('span', 'mmo-duel-balls'); dots.setAttribute('role', 'img'); dots.hidden = balls === null;
            for (let i = 0; i < 5; i++) { const d = h('b'); if (balls !== null && i < balls) d.className = 'is-on'; dots.append(d); }
            sOpp = h('span', 'mmo-duel-them' + (balls === null ? '' : ' has-balls')); sOpp.append(sName, dots);
            score.append(sMe, h('i', '', '–'), sOpp);
          }
          sub.append(h('span', 'mmo-duel-what', 'Snowball duel · first to 3 · '), h('span', 'mmo-duel-clock', clock));
          const leave = h('button', 'mmo-duel-leave', 'Leave duel'); leave.type = 'button';
          if (clock === 'get ready') el.classList.add('is-count'); // as updateDuelUi does during the start count
          el.append(score, sub, leave); layer.append(el);
          const r = (e) => { const q = e.getBoundingClientRect(); return { l: +q.left.toFixed(1), r: +q.right.toFixed(1), t: +q.top.toFixed(1), b: +q.bottom.toFixed(1) }; };
          const res = { subShown: getComputedStyle(sub).display !== 'none', vw: innerWidth, panel: r(el), me: r(sMe), opp: r(sOpp), sub: r(sub), leave: r(leave), meCut: sMe.scrollWidth > sMe.clientWidth + 1, oppCut: sName.scrollWidth > sName.clientWidth + 1, oppShownPx: Math.round(sName.clientWidth), row: getComputedStyle(el).display === 'flex', dots: dots && !dots.hidden ? r(dots) : null, meBase: r(sMe).b, nameBase: r(sName).b };
          // the hit pulse at its first frame (the widest the score ever is)
          el.classList.add('is-hit');
          const an = score.getAnimations()[0];
          if (an) { an.pause(); an.currentTime = 0; await new Promise((f) => requestAnimationFrame(f)); res.pulse = r(score); an.cancel(); }
          el.classList.remove('is-hit');
          return res;
        }, { name, me, them, clock, balls, legacy: !!before });
        const why = [];
        if (!before) {
          if (phone && !b.row) why.push('not one row');
          if (b.vw !== w) why.push('the page is ' + b.vw + ' px wide, not ' + w);
          if (b.panel.l < 0 || b.panel.r > w) why.push('the panel leaves the screen');
          for (const k of ['me', 'opp', 'leave'].concat(b.subShown ? ['sub'] : [])) if (b[k].l < b.panel.l - 0.5 || b[k].r > b.panel.r + 0.5) why.push(k + ' leaves the panel');
          if (b.meCut) why.push('own score cut');
          if (phone && (b.me.r > b.opp.l + 0.5 || (b.subShown ? b.opp.r > b.sub.l + 0.5 || b.sub.r > b.leave.l + 0.5 : b.opp.r > b.leave.l + 0.5))) why.push('parts lie on each other');
          if (clock !== 'get ready' && !b.subShown) why.push('no clock');
          if (phone && (b.leave.b - b.leave.t < 44 || b.leave.r - b.leave.l < 44)) why.push('Leave duel under 44 px');
          if (b.oppShownPx < 30) why.push('nothing of the opponent left to read');
          if ((balls === null) !== (b.dots === null)) why.push(balls === null ? 'dots shown though the number is not known' : 'no dots');
          if (b.dots) {
            if (b.dots.l < b.opp.l - 0.5 || b.dots.r > b.opp.r + 0.5) why.push('the dots are wider than the name\'s place');
            if (b.dots.t < b.panel.t || b.dots.b > b.panel.b - 1) why.push('the dots leave the panel');
            if (b.dots.t < b.nameBase - 4) why.push('the dots lie on the name');
            if (!phone && b.dots.b > b.sub.t + 0.5) why.push('the dots lie on the line under them');
          }
          if (Math.abs(b.meBase - b.nameBase) > 1.5) why.push('the two scores are not on one line (' + b.meBase + ' and ' + b.nameBase + ')');
          if (b.pulse && phone && b.subShown && b.pulse.r > b.sub.l + 0.5) why.push('the hit pulse reaches the clock by ' + (b.pulse.r - b.sub.l).toFixed(1) + ' px');
          // (phone row only: at 1440x900 the score is alone on its line and its pulse is the 1.28 pop that is live; the
          // box measured here is the whole line, wider than the letters, so it says nothing about what is seen)
          if (b.pulse && phone && b.pulse.l < b.panel.l) why.push('the hit pulse leaves the panel');
        }
        const line = `${w}x${hgt} theme ${theme} "${name}" ${me}-${them} ${clock} balls ${balls ?? 'unknown'}: panel ${b.panel.l}..${b.panel.r} (y ${b.panel.t}..${b.panel.b}), opponent ${b.oppShownPx} px${b.oppCut ? ' (cut)' : ''}, dots ${b.dots ? b.dots.l + '..' + b.dots.r + ' (y ' + b.dots.t + '..' + b.dots.b + ')' : 'none'}, pulse to ${b.pulse ? b.pulse.r : '-'} (clock from ${b.sub.l}), Leave duel ${b.leave.l}..${b.leave.r}${why.length ? '  FAIL: ' + why.join('; ') : ''}`;
        rows.push(line); if (why.length) bad.push(line);
        // stills: the widest name and "Clara", with the clock (2 held) and in the count (3 held)
        if (out && name !== 'Maya Robinson' && (clock === '0:08' || clock === 'get ready')) {
          fs.mkdirSync(out, { recursive: true });
          const clip = phone ? { x: 0, y: 120, width: w, height: 110 } : { x: 470, y: 110, width: 500, height: 140 };
          await page.screenshot({ path: path.join(out, `panel-${w}x${hgt}-${theme}-${name === 'Clara' ? 'short' : 'widest'}-${clock === 'get ready' ? 'count' : 'clock'}${before ? '-before' : ''}.jpg`), type: 'jpeg', quality: 90, clip });
        }
      }
    }
  }
  await ctx.close();
}
await browser.close();
if (before) { console.log(`stills of the panel as ${before} drew it written to ${out || '(nowhere: no --out)'}; nothing measured`); process.exit(0); }
for (const l of rows) console.log(l);
console.log(bad.length ? `FAILED: ${bad.length} of ${rows.length}` : `ok: ${rows.length} of ${rows.length} fit`);
process.exitCode = bad.length ? 1 : 0;
