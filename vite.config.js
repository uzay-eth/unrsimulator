import { omitFirstYear, omitSeptember, omitOctober } from './src/year/build.mjs';
import { defineConfig, loadEnv } from 'vite';
import path from 'node:path';
import fs from 'node:fs';
import { assetStamp, verifyAssets } from './tools/real/assets.mjs';
import unrPwa from './tools/pwa/vite-plugin.mjs';
import { removePwaFiles } from './tools/build/pwa-off-files.mjs';
import preloadPlugin from './tools/perf/preload.mjs';
import gridPackPlugin from './tools/build/gridpack.mjs';

// Public build (docs/LAUNCH.md): VITE_PRESENCE_URL=wss://unrsimulator.com/ws npm run build.
// A build with a built-in server also gets a Content-Security-Policy that lets the page talk only to its own origin and
// that server: no analytics, no third-party requests (the weather comes through the presence server).
function csp(presence) {
  let ws = '';
  try { const u = new URL(presence); ws = `${u.protocol}//${u.host}`; } catch { /* no server: same origin only */ }
  return [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
    "font-src 'self'", `connect-src 'self'${ws ? ' ' + ws : ''}`, "worker-src 'self' blob:", "object-src 'none'",
    "base-uri 'self'", "form-action 'none'",
  ].join('; ');
}

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const presence = env.VITE_PRESENCE_URL || process.env.VITE_PRESENCE_URL || '';
  const pwaOn = (env.VITE_PWA || process.env.VITE_PWA) === '1'; // night/pwa: the home-screen app, off unless VITE_PWA=1
  const xmasOn = (env.VITE_XMAS || process.env.VITE_XMAS) === '1'; // wave 3C: Christmas campus easter eggs, 0 bytes in dist when off
  const hubOn = (env.VITE_QUADHUB || process.env.VITE_QUADHUB) === '1'; // the Quad market (src/quadhub): 0 bytes in dist unless set
  const profErrandsOn = (env.VITE_PROF_ERRANDS || process.env.VITE_PROF_ERRANDS) === '1'; // professor errands (src/errands): 0 bytes in dist unless set
  const quadFunOn = (env.VITE_QUAD_FUN || process.env.VITE_QUAD_FUN) === '1'; // Quad attractions (src/quadfun): 0 bytes in dist unless set
  const catalog = command === 'build' ? fs.readFileSync('ASSETS.md', 'utf8') : '';
  const stamp = assetStamp(catalog);
  let outDir = '';
  return {
    base: './',
    define: {
      __FIRST_YEAR__: process.env.FIRST_YEAR === '1',
      __ECON_MARKET__: (env.VITE_ECON_MARKET || process.env.VITE_ECON_MARKET) === '1',
      ...(command === 'build' ? { __REAL_ASSET_STAMP__: JSON.stringify(stamp) } : {}),
    },
    build: {
      target: 'es2022',
      chunkSizeWarningLimit: 1200,
      rollupOptions: { input: { main: 'index.html' } },
    },
    server: { port: 5173, strictPort: true },
    preview: { port: 4173, strictPort: true },
    // night/pwa: the home-screen app only when the build sets VITE_PWA=1. Off: no tags (the plugin) and none of its
    // manifest.json or 13 icons in the output (copied from public/ by Vite, removed again here by an explicit list).
    plugins: [
      ...(process.env.FIRST_YEAR === '1' && process.env.FIRST_YEAR_SEPTEMBER === '1' && process.env.FIRST_YEAR_OCTOBER === '1' ? [] : [omitOctober()]),
      ...(process.env.FIRST_YEAR === '1' && process.env.FIRST_YEAR_SEPTEMBER === '1' ? [] : [omitSeptember()]),
      ...(process.env.FIRST_YEAR === '1' ? [] : [omitFirstYear()]),
      ...(xmasOn ? [] : [{
        name: 'omit-xmas',
        apply: 'build',
        enforce: 'pre',
        transform(source, id) {
          if (id.replace(/\\/g, '/').endsWith('/src/main.js') && source.includes('// @xmas')) {
            return source.replace(/^.*\/\/ @xmas\r?\n/gm, '');
          }
        },
      }]),
      ...(hubOn ? [] : [{
        name: 'omit-quadhub',
        apply: 'build',
        enforce: 'pre',
        transform(source, id) {
          if (id.replace(/\\/g, '/').endsWith('/src/main.js') && source.includes('// @quadhub')) {
            return source.replace(/^.*\/\/ @quadhub\r?\n/gm, '');
          }
        },
      }]),
      ...(profErrandsOn ? [] : [{
        name: 'omit-proferrands',
        apply: 'build',
        enforce: 'pre',
        transform(source, id) {
          if (id.replace(/\\/g, '/').endsWith('/src/main.js') && source.includes('// @proferrands')) {
            return source.replace(/^.*\/\/ @proferrands\r?\n/gm, '');
          }
        },
      }]),
      ...(quadFunOn ? [] : [{
        name: 'omit-quadfun',
        apply: 'build',
        enforce: 'pre',
        transform(source, id) {
          if (id.replace(/\\/g, '/').endsWith('/src/main.js') && source.includes('// @quadfun')) {
            return source.replace(/^.*\/\/ @quadfun\r?\n/gm, '');
          }
        },
      }]),
      unrPwa({ ...env, VITE_PWA: pwaOn ? '1' : '0' }),
      // docs/fix/C: fetch the lazy chunks, stylesheets and world data the first frame needs from index.html at once
      preloadPlugin({ ...process.env, ...env }),
      {
      name: 'unr-pwa-files-off',
      apply: 'build',
      configResolved(c) { outDir = path.resolve(c.root, c.build.outDir); },
      closeBundle() {
        if (pwaOn || !outDir) return;
        // an explicit list of night/pwa's 14 files (tools/build/pwa-off-files.mjs): nothing else is touched, a folder is
        // never an error, and icons/ goes only when nothing else is left in it
        removePwaFiles(outDir);
      },
    }, {
      name: 'unr-real-asset-directory',
      apply: 'build',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: '.vite/real-assets.json',
          source: JSON.stringify({ directory: `real/${stamp}/` }) + '\n',
        });
      },
      writeBundle({ dir }) {
        const real = path.join(dir, 'real');
        verifyAssets(catalog, real);
        const files = fs.readdirSync(real);
        const versioned = path.join(real, stamp);
        fs.mkdirSync(versioned);
        for (const file of files) fs.renameSync(path.join(real, file), path.join(versioned, file));
      },
    }, {
      name: 'unr-csp',
      apply: 'build',
      transformIndexHtml(html) {
        if (!presence) return html;
        return html.replace('<meta charset="utf-8" />', `<meta charset="utf-8" />\n  <meta http-equiv="Content-Security-Policy" content="${csp(presence)}" />`);
      },
    },
    gridPackPlugin(), // issue #180: packed height grids in dist/data, named in the served world.json
    ],
  };
});
