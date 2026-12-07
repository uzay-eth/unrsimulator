// node --test src/ui/calm/landscape-start.test.mjs : landscape start card specificity & safe-area centering (issue #238)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('./calm.css', import.meta.url), 'utf8');

// Extract the @media (max-height: 520px) and (orientation: landscape) block(s) from calm.css.
function landscapeBlock(src) {
  const marker = '@media (max-height: 520px) and (orientation: landscape)';
  const i = src.indexOf(marker);
  assert.ok(i >= 0, 'landscape media block exists');
  let depth = 0, start = src.indexOf('{', i), end = -1;
  for (let k = start; k < src.length; k++) {
    if (src[k] === '{') depth++;
    else if (src[k] === '}') { depth--; if (depth === 0) { end = k; break; } }
  }
  assert.ok(end > start, 'balanced landscape media block');
  return src.slice(start + 1, end);
}

// Extract the declaration body of a rule matching a given selector string inside a CSS chunk.
function ruleBody(chunk, selector) {
  const rules = [...chunk.matchAll(/([^{}]+)\{([^{}]+)\}/g)];
  for (const [, sel, body] of rules) {
    const parts = sel.split(',').map((s) => s.trim().replace(/\s+/g, ' '));
    if (parts.includes(selector)) return body;
  }
  return null;
}

test('phone landscape media block overrides .unr-ui.calm.compact .calm-start bottom: auto with equal specificity', () => {
  const block = landscapeBlock(css);
  // Portrait/base compact rule sets bottom: calc(var(--sab) + 92px) on .unr-ui.calm.compact .calm-start
  assert.match(css, /\.unr-ui\.calm\.compact\s+\.calm-start\s*\{[^}]*bottom:\s*calc\(var\(--sab\)\s*\+\s*92px\)/);
  // The landscape block must match .unr-ui.calm.compact .calm-start (not only .unr-ui.calm .calm-start) so bottom: auto wins
  const startBody = ruleBody(block, '.unr-ui.calm.compact .calm-start');
  assert.ok(startBody, 'landscape block explicitly targets .unr-ui.calm.compact .calm-start');
  assert.match(startBody, /\bbottom:\s*auto\b/, 'clears compact bottom offset');
  assert.match(startBody, /\btop:\s*calc\(50%\s*\+\s*\(var\(--sat\)\s*-\s*var\(--sab\)\)\s*\/\s*2\)/, 'centers within top/bottom safe areas');
  assert.match(startBody, /\btransform:\s*translate\(-50%,\s*-50%\)/);
  // Non-compact short landscape windows still match too
  assert.ok(ruleBody(block, '.unr-ui.calm .calm-start'), 'non-compact landscape rule preserved');
});

test('phone landscape media block overrides .unr-ui.calm.compact .calm-name and keeps fact/notes clear of the centered card', () => {
  const block = landscapeBlock(css);
  const nameBody = ruleBody(block, '.unr-ui.calm.compact .calm-name');
  assert.ok(nameBody, 'landscape block explicitly targets .unr-ui.calm.compact .calm-name');
  assert.match(nameBody, /\bfont-size:\s*24px\b/);

  const btnBody = ruleBody(block, '.unr-ui.calm.compact .calm-btn');
  assert.ok(btnBody && /\bmin-height:\s*44px\b/.test(btnBody), 'compact landscape buttons keep >= 44 px tap target');

  const factBody = ruleBody(block, '.unr-ui.calm.compact .calm-fact');
  const notesBody = ruleBody(block, '.unr-ui.calm.compact .calm-notes');
  assert.ok(factBody && /50vw\s*-\s*min\(170px,\s*25vw\)/.test(factBody), 'fact max-width stops before centered card');
  assert.ok(notesBody && /50vw\s*-\s*min\(170px,\s*25vw\)/.test(notesBody), 'notes max-width stops before centered card');
});
