import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const readCss = (rel) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

test('phone duel-row layout: fly.css drops stale 258 px offset and clears Run on both narrow and wider short Adventurer phones (#165)', () => {
  const fly = readCss('src/fly/fly.css');
  // Broom moved to the inner thumb column (#162), so Student look must not bump snow-throw-wrap to 258 px
  assert.doesNotMatch(fly, /\.ui-hud\s+\.snow-throw-wrap\s*\{\s*bottom:\s*calc\(var\(--sab\)\s*\+\s*258px\)/);
  // Taller Adventurer portrait phones sit 8 px clear above the 54 px quick bar (bottom 256..310 -> 318 px)
  assert.match(fly, /\.ui-hud\.has-bar\s+\.snow-throw-wrap\s*\{\s*bottom:\s*calc\(var\(--sab\)\s*\+\s*318px\)/);
  // Short Adventurer portrait phones (<=600 px tall): hide the secondary session tally pill & card so they cannot cover the quick bar (<=340 px) or push the horizontal row off-screen (>340 px)
  assert.match(fly, /@media\s*\(max-height:\s*600px\)\s*and\s*\(orientation:\s*portrait\)\s*\{[^}]*\.ui-hud\.has-bar\s+\.snow-tally-pill[^}]*\.ui-hud\.has-bar\s+\.snow-tally-card\s*\{\s*display:\s*none;\s*\}/s);
  // Narrow short Adventurer portrait phones (<=340 px wide, <=600 px tall; Run ends at 162 px): 170 px (8 px clear of Run)
  assert.match(fly, /@media\s*\(max-height:\s*600px\)\s*and\s*\(max-width:\s*340px\)\s*and\s*\(orientation:\s*portrait\)\s*\{[^}]*\.ui-hud\.has-bar\s+\.snow-throw-wrap\s*\{\s*bottom:\s*calc\(var\(--sab\)\s*\+\s*170px\)/s);
  // Wider short Adventurer portrait phones (>340 px wide, <=600 px tall; Run ends at 178 px): horizontal flex-end at 186 px (8 px clear of Run, 16 px clear of 256 px quick bar)
  assert.match(fly, /@media\s*\(max-height:\s*600px\)\s*and\s*\(min-width:\s*341px\)\s*and\s*\(orientation:\s*portrait\)\s*\{[^}]*\.ui-hud\.has-bar\s+\.snow-throw-wrap\s*\{\s*bottom:\s*calc\(var\(--sab\)\s*\+\s*186px\);\s*flex-direction:\s*row;\s*align-items:\s*flex-end;/s);
  // Ensure the 170 px rule is never applied without a max-width guard
  assert.doesNotMatch(fly, /@media\s*\(max-height:\s*600px\)\s*and\s*\(orientation:\s*portrait\)\s*\{[^}]*170px/s);
  // Portrait Talk prompt steps left of Scoop when Scoop is shown beside Throw
  assert.match(fly, /\.ui-hud:has\(\.snow-scoop-btn:not\(\[hidden\]\)\)\s+\.talk-hint\s*\{\s*right:\s*calc\(var\(--sar\)\s*\+\s*158px\)/);
});

test('phone duel-row layout: snow.css places Scoop beside Throw and keeps short-phone buttons >= 48 px (#165)', () => {
  const snow = readCss('src/snow/snow.css');
  // Scoop beside Throw saves 66 px of vertical stack on portrait phones
  assert.match(snow, /\.unr-ui\.is-mobile\s+\.snow-btn-row,\s*\.unr-ui\.compact\s+\.snow-btn-row\s*\{[^}]*flex-direction:\s*row;/s);
  // Narrow phones (<=340 px) match smaller Run height (162 px + 12 px = 174 px)
  assert.match(snow, /@media\s*\(max-width:\s*340px\)\s*and\s*\(orientation:\s*portrait\)\s*\{[^}]*bottom:\s*calc\(var\(--sab\)\s*\+\s*174px\)/s);
  // Short portrait phones (<=660 px) hide the wide pile-hint text pill while keeping Scoop itself
  assert.match(snow, /@media\s*\(max-height:\s*660px\)\s*and\s*\(orientation:\s*portrait\)\s*\{[^}]*\.snow-pile-hint\s*\{[^}]*display:\s*none;/s);
  // Very short portrait phones (<=600 px) keep Throw >= 48 px and Scoop >= 48 px
  const shortBlock = snow.match(/@media\s*\(max-height:\s*600px\)\s*and\s*\(orientation:\s*portrait\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(shortBlock, 'expected max-height: 600px portrait block in snow.css');
  const throwW = Number(shortBlock[1].match(/\.snow-throw-btn\s*\{[^}]*width:\s*(\d+)px/)?.[1]);
  const scoopW = Number(shortBlock[1].match(/\.snow-scoop-btn\s*\{[^}]*width:\s*(\d+)px/)?.[1]);
  assert.ok(throwW >= 48 && throwW <= 60, `expected compact Throw width in 48..60, got ${throwW}`);
  assert.ok(scoopW >= 48 && scoopW <= 56, `expected compact Scoop width in 48..56, got ${scoopW}`);
});

test('phone duel-row layout: mmo.css clears two-line place names, short Adventurer chat (>=568 px), Help/tally chips, and landscape snow (#165)', () => {
  const mmo = readCss('src/mmo/mmo.css');
  // Portrait duel row clears two-line place names (bottom 159 px)
  assert.match(mmo, /\.compact\s+\.mmo-duel:not\(\.mmo-pending\)\s*\{\s*top:\s*calc\(var\(--sat,\s*0px\)\s*\+\s*164px\);\s*\}/);
  // Portrait duel hides transient Help chip behind the duel row, and hides session tally pill & card on <=700 px portrait screens (including 375x667)
  assert.match(mmo, /@media\s*\(orientation:\s*portrait\)\s*\{[^}]*\.compact\s+\.mmo-on:has\(\.mmo-in-duel\)\s+\.help-hint\.is-chip\s*\{\s*visibility:\s*hidden;\s*\}/s);
  assert.match(mmo, /@media\s*\(max-height:\s*700px\)\s*and\s*\(orientation:\s*portrait\)\s*\{[^}]*\.mmo-on:has\(\.mmo-in-duel\)\s+\.snow-tally-pill[^}]*\.mmo-on:has\(\.mmo-in-duel\)\s+\.snow-tally-card\s*\{\s*display:\s*none;\s*\}/s);
  // Very short portrait phones (<=600 px): top 160 px with 0 vertical padding (46 px tall -> 160..206, clear of 159 px place and 206 px Adventurer chat at 568 px)
  assert.match(mmo, /@media\s*\(max-height:\s*600px\)\s*and\s*\(orientation:\s*portrait\)\s*\{[^}]*\.compact\s+\.mmo-duel:not\(\.mmo-pending\)\s*\{\s*top:\s*calc\(var\(--sat,\s*0px\)\s*\+\s*160px\);\s*padding-top:\s*0;\s*padding-bottom:\s*0;\s*\}/s);
  // Landscape phones place the duel row in the open top-centre band, safe-area aware
  assert.match(mmo, /@media\s*\(max-height:\s*520px\)\s*and\s*\(orientation:\s*landscape\)\s*\{[^}]*\.compact\s+\.mmo-duel:not\(\.mmo-pending\)\s*\{\s*top:\s*calc\(var\(--sat,\s*0px\)\s*\+\s*12px\);\s*left:\s*50%;\s*max-width:\s*min\(360px,\s*calc\(100vw - var\(--sal, 0px\) - var\(--sar, 0px\) - 368px\)\);/s);
});

test('phone portrait Talk prompt stays clear of 0/5 snowball carry row and pile hint (#307)', () => {
  const snow = readCss('src/snow/snow.css');
  assert.match(snow, /@media\s*\(orientation:\s*portrait\)\s*\{[\s\S]*?\.unr-ui\.is-mobile\s+\.ui-hud:has\(\.snow-throw-wrap:not\(\[hidden\]\)\)\s+\.talk-hint\s*\{\s*right:\s*calc\(var\(--sar\)\s*\+\s*144px\);\s*\}/);
  assert.match(snow, /\.unr-ui\.is-mobile\s+\.ui-hud:has\(\.snow-scoop-btn:not\(\[hidden\]\)\)\s+\.talk-hint\s*\{\s*right:\s*calc\(var\(--sar\)\s*\+\s*158px\);\s*\}/);
  assert.match(snow, /\.unr-ui\.is-mobile\s+\.ui-hud:has\(\.talk-hint:not\(\[hidden\]\)\)\s+\.snow-pile-hint\s*\{\s*display:\s*none;\s*\}/);
});
