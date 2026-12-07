import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PWA_FILES, removePwaFiles } from './pwa-off-files.mjs';

// every temporary folder a test makes is removed when that test ends
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pwa-off-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const put = (dir, rel, text = 'x') => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };

// night/pwa's own files, written out here rather than read from PWA_FILES, so that the test checks the list against them
// and not against itself (issue #95): replacing one icon with any other file in public/ now fails
const NIGHT_PWA_FILES = [
  'manifest.json',
  'icons/apple-touch-icon-120.png', 'icons/apple-touch-icon-152.png', 'icons/apple-touch-icon-167.png', 'icons/apple-touch-icon-180.png',
  'icons/icon-48.png', 'icons/icon-72.png', 'icons/icon-96.png', 'icons/icon-144.png', 'icons/icon-192.png', 'icons/icon-384.png', 'icons/icon-512.png',
  'icons/maskable-192.png', 'icons/maskable-512.png',
];

test('the list is night/pwa\'s 14 files, and each of them is in public/ (other files there do not matter)', () => {
  const icons = PWA_FILES.filter((f) => f.startsWith('icons/'));
  assert.equal(PWA_FILES.length, 14);
  assert.equal(icons.length, 13);
  assert.deepEqual([...PWA_FILES].sort(), [...NIGHT_PWA_FILES].sort(), 'exactly night/pwa\'s files');
  // and every icon the manifest names is one of them (the manifest is night/pwa's own record of its icons)
  const manifest = JSON.parse(fs.readFileSync(new URL('../../public/manifest.json', import.meta.url), 'utf8'));
  for (const i of manifest.icons) assert.ok(PWA_FILES.includes(i.src.replace(/^\.?\//, '')), 'manifest icon ' + i.src + ' is in the list');
  for (const f of PWA_FILES) assert.ok(fs.statSync(new URL('../../public/' + f, import.meta.url)).isFile(), 'public/' + f);
});

test('only the listed files go; an unrelated file in icons/ and elsewhere stays, and so does icons/', (t) => {
  const d = tmp(t);
  for (const f of PWA_FILES) put(d, f);
  put(d, 'icons/help.svg', 'keep'); put(d, 'keep.txt', 'keep'); put(d, 'index.html', '<html>');
  assert.equal(removePwaFiles(d).length, PWA_FILES.length);
  for (const f of PWA_FILES) assert.ok(!fs.existsSync(path.join(d, f)), f);
  assert.equal(fs.readFileSync(path.join(d, 'icons/help.svg'), 'utf8'), 'keep');
  assert.equal(fs.readFileSync(path.join(d, 'keep.txt'), 'utf8'), 'keep');
  assert.ok(fs.existsSync(path.join(d, 'index.html')));
});

test('a subfolder in icons/ (even one named like a listed icon) is no error and is kept', (t) => {
  const d = tmp(t);
  for (const f of PWA_FILES) put(d, f);
  put(d, 'icons/game/map.svg', 'keep');
  fs.unlinkSync(path.join(d, 'icons/icon-48.png')); fs.mkdirSync(path.join(d, 'icons/icon-48.png'));
  put(d, 'icons/icon-48.png/inner.txt', 'keep');
  assert.doesNotThrow(() => removePwaFiles(d));
  assert.equal(fs.readFileSync(path.join(d, 'icons/game/map.svg'), 'utf8'), 'keep');
  assert.equal(fs.readFileSync(path.join(d, 'icons/icon-48.png/inner.txt'), 'utf8'), 'keep');
  assert.ok(!fs.existsSync(path.join(d, 'manifest.json')));
});

test('a clean output: every listed file and the then empty icons/ go; nothing to do is no error', (t) => {
  const d = tmp(t);
  for (const f of PWA_FILES) put(d, f);
  removePwaFiles(d);
  assert.ok(!fs.existsSync(path.join(d, 'icons')));
  assert.deepEqual(removePwaFiles(d), []);
  assert.deepEqual(removePwaFiles(path.join(d, 'missing')), []);
});
