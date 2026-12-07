// Does a material image decoded by createImageBitmap (src/real/materials/load-texture.js) put the same bytes on the
// GPU as the same file through an <img>, in this browser engine?
//   node tools/perf/bitmap-same.mjs <dist> [--browser chromium|firefox|webkit] [--tier low] [--set materials|people] [--max 200] [--out file.jsonl]
// --set people: the people's and the horse's images instead (colour with alpha, normal, recolour mask; not turned at upload).
// For every material image of the tier it uploads the file both ways with the pixel-store settings three.js uses
// (an <img> with UNPACK_FLIP_Y, the loader's texture with its own flipY), reads both textures back and counts the
// bytes that differ. It also reports what the loader decides here (user-agent rule, its own same-texture check on a
// 16x16 test picture), and the comparison
// with the bitmap path forced, so an engine the loader keeps on <img> is still described.
// No server: the page's requests are answered from <dist> and from the source file. With UNR_PW_WS (chromium only)
// the browser is the one at that address.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as playwright from 'playwright';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const dist = path.resolve(argv[0] || 'dist'), engine = opt('--browser', 'chromium'), tier = opt('--tier', 'low'), set = opt('--set', 'materials'), max = Number(opt('--max', '200')), out = opt('--out', '');
const source = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../src/real/materials/load-texture.js');
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p); else if (/\.webp$/.test(e.name) && (set === 'people' ? /[\\/](people|mounts)[\\/]/.test(p) : p.includes(`${path.sep}pbr${path.sep}${tier}${path.sep}`))) files.push('/' + path.relative(dist, p).split(path.sep).join('/'));
  }
})(path.join(dist, 'real'));
files.sort();
if (!files.length) { console.error(`no ${set} images${set === 'people' ? '' : ` of tier ${tier}`} under ${dist}/real`); process.exit(2); }

const WS = engine === 'chromium' ? process.env.UNR_PW_WS || '' : '';
const launch = {
  chromium: () => (WS ? playwright.chromium.connect(WS) : playwright.chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })),
  firefox: () => playwright.firefox.launch({ firefoxUserPrefs: { 'webgl.force-enabled': true } }),
  webkit: () => playwright.webkit.launch(),
}[engine];
if (!launch) { console.error(`unknown browser ${engine}`); process.exit(2); }
const browser = await launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
const ORIGIN = 'http://unr-probe.test';
await page.route(`${ORIGIN}/**`, (route) => {
  const u = new URL(route.request().url());
  if (u.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><title>bitmap-same</title><canvas id="c" width="4" height="4"></canvas>' });
  if (u.pathname === '/__src/load-texture.js') return route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(source) });
  const p = path.join(dist, decodeURIComponent(u.pathname));
  if (!p.startsWith(dist + path.sep) || !fs.existsSync(p)) return route.fulfill({ status: 404, body: 'not found' });
  return route.fulfill({ contentType: 'image/webp', body: fs.readFileSync(p) });
});
let row;
try {
  await page.goto(ORIGIN + '/');
  row = await page.evaluate(async ({ urls, flip }) => {
    const mod = await import('/__src/load-texture.js');
    const gl = document.getElementById('c').getContext('webgl2');
    const info = { userAgent: navigator.userAgent, webgl2: !!gl, createImageBitmap: typeof createImageBitmap === 'function' };
    if (!gl) return info;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    info.renderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    class Texture { constructor() { this.flipY = true; this.image = null; this.version = 0; } addEventListener() {} set needsUpdate(v) { if (v) this.version++; } }
    const image = (url) => new Promise((ok, bad) => { const img = new Image(); img.onload = () => ok(img); img.onerror = () => bad(new Error('image ' + url)); img.src = url; });
    const THREE = { Texture, TextureLoader: class { load(url, ok, _p, bad) { image(url).then((img) => { const t = new Texture(); t.image = img; t.viaImage = true; ok(t); }, bad); } } };
    const loading = mod.createTextureLoading(THREE, () => gl);
    info.allowedByUserAgent = mod.bitmapsAllowed(navigator.userAgent, info.createImageBitmap);
    info.loaderUsesBitmaps = await loading.usesBitmaps();
    const fb = gl.createFramebuffer();
    // as three.js r170 uploads a 2D texture: its three pixel-store flags, texStorage2D, texSubImage2D
    const onGpu = (source, flipY, srgb) => {
      const w = source.width, h = source.height, tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipY);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.texStorage2D(gl.TEXTURE_2D, 1, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, w, h);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      const px = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      gl.deleteTexture(tex);
      return px;
    };
    const differ = (a, b) => { if (a.length !== b.length) return { bytes: Math.max(a.length, b.length), most: 255 }; let bytes = 0, most = 0; for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d) { bytes++; if (d > most) most = d; } } return { bytes, most }; };
    const sum = { files: 0, megapixels: 0, bytes: 0, shipped: { viaBitmap: 0, differingBytes: 0, mostOff: 0, filesDiffering: [] }, forced: { differingBytes: 0, mostOff: 0, filesDiffering: [], failed: 0 }, upsideDownWouldDiffer: 0 };
    for (const url of urls) {
      const srgb = /color\.webp$|\.c[12]?\.webp$/.test(url);
      const img = await image(url);
      const want = onGpu(img, flip, srgb);
      sum.files++; sum.megapixels += (img.width * img.height) / 1e6; sum.bytes += want.length;
      // what the loader gives in this browser
      const t = await loading.load(url, { flip });
      if (!t.viaImage) sum.shipped.viaBitmap++;
      const d1 = differ(want, onGpu(t.image, t.flipY, srgb));
      sum.shipped.differingBytes += d1.bytes; sum.shipped.mostOff = Math.max(sum.shipped.mostOff, d1.most);
      if (d1.bytes && sum.shipped.filesDiffering.length < 5) sum.shipped.filesDiffering.push(url.split('/').slice(-2).join('/'));
      // the bitmap path whatever the loader decided
      try {
        const bitmap = await createImageBitmap(await (await fetch(url)).blob(), flip ? mod.BITMAP_OPTIONS : mod.BITMAP_OPTIONS_UPRIGHT);
        const d2 = differ(want, onGpu(bitmap, false, srgb));
        sum.forced.differingBytes += d2.bytes; sum.forced.mostOff = Math.max(sum.forced.mostOff, d2.most);
        if (d2.bytes && sum.forced.filesDiffering.length < 5) sum.forced.filesDiffering.push(url.split('/').slice(-2).join('/'));
        bitmap.close?.();
      } catch { sum.forced.failed++; }
      // the check has teeth: the same image uploaded without the flip is another texture
      if (differ(want, onGpu(img, !flip, srgb)).bytes) sum.upsideDownWouldDiffer++;
    }
    sum.megapixels = +sum.megapixels.toFixed(1);
    return { ...info, glError: gl.getError(), ...sum };
  }, { urls: files.slice(0, max), flip: set !== 'people' });
} finally {
  await ctx.close();
  await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 10000))]);
}
row = { browser: engine, version: browser.version?.() || '', set, tier: set === 'people' ? 'all' : tier, when: new Date().toISOString(), ...row, errors };
if (out) fs.appendFileSync(out, JSON.stringify(row) + '\n');
console.log(JSON.stringify(row, null, 1));
process.exit(0);
