// Lane A (night/integration): with the home-screen app off (VITE_PWA not 1), the files night/pwa puts in public/ are
// removed again from the build output, so a default build holds main's files. An explicit list of names: nothing else
// in the output is touched, a folder is never removed unless it is icons/ and empty, and a folder where a listed
// file would be (or a missing file) is skipped, never an error.
import fs from 'node:fs';
import path from 'node:path';

export const PWA_FILES = [
  'manifest.json',
  'icons/apple-touch-icon-120.png', 'icons/apple-touch-icon-152.png', 'icons/apple-touch-icon-167.png',
  'icons/apple-touch-icon-180.png',
  'icons/icon-48.png', 'icons/icon-72.png', 'icons/icon-96.png', 'icons/icon-144.png', 'icons/icon-192.png',
  'icons/icon-384.png', 'icons/icon-512.png',
  'icons/maskable-192.png', 'icons/maskable-512.png',
];

/** removes PWA_FILES from outDir; returns the paths it removed (relative to outDir) */
export function removePwaFiles(outDir) {
  const removed = [];
  for (const rel of PWA_FILES) {
    const f = path.join(outDir, rel);
    let st;
    try { st = fs.lstatSync(f); } catch { continue; }
    if (!st.isFile()) continue;
    fs.unlinkSync(f);
    removed.push(rel);
  }
  const icons = path.join(outDir, 'icons');
  try { if (fs.lstatSync(icons).isDirectory() && fs.readdirSync(icons).length === 0) fs.rmdirSync(icons); } catch { /* none */ }
  return removed;
}
