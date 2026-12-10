// Character creator tabs on a phone (docs/designs/phone-hud.md, 7): the pill row wraps (no "UNR outf"), pills are
// 44 px targets. The rule is in phone/overlaps.css (src/onboard and src/ui/ui.css are not this lane's). Read as text.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('./phone/overlaps.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const ui = fs.readFileSync(new URL('../ui.css', import.meta.url), 'utf8');
const rule = (sel) => { const m = css.match(new RegExp(sel.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&') + '\\s*\\{([^}]*)\\}')); return m ? m[1] : ''; };

test('today the phone tab row scrolls sideways (the cause of the cut pill)', () => {
  assert.match(ui, /\.unr-ui\.compact \.cust-tabs \{[^}]*overflow-x:\s*auto/);
});

test('the phone tab row wraps to a second line and does not scroll a pill out of view', () => {
  const r = rule('.unr-ui.compact .cust-tabs');
  assert.match(r, /flex-wrap:\s*wrap/);
  assert.match(r, /overflow-x:\s*visible/);
});

test('every creator pill is a 44 px target on a phone; the emote wheel tabs are not touched', () => {
  const r = rule('.unr-ui.compact .cust-tabs > .cust-tab');
  assert.match(r, /min-height:\s*44px/);
  assert.ok(!/(^|[\s,])\.unr-ui\.compact \.cust-tab\s*[,{]/.test(css), 'a bare .cust-tab rule would reach the emote wheel');
});

test('desktop is unchanged: no creator rule without .compact', () => {
  for (const m of css.matchAll(/([^{}]*cust-tab[^{}]*)\{/g)) for (const s of m[1].split(',')) assert.match(s.trim(), /^\.unr-ui\.compact /);
});
