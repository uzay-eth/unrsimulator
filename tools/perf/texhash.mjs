// What is on the GPU for the photographed materials (and with --people 1, the 16 real people too)? Reads every texture back (level 0) and hashes it.
//   UNR_PW_WS=... node texhash.mjs <base url> [--quality high] [--people 1] [--lose 1] [--label x] [--out file.json]
// With --lose 1: hashes, loses and restores the graphics context, waits, hashes again.
import { chromium } from 'playwright';
import fs from 'node:fs';
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const base = argv[0], quality = opt('--quality', 'high'), people = opt('--people', '0') === '1', lose = opt('--lose', '0') === '1', label = opt('--label', ''), out = opt('--out', '');
const WS = process.env.UNR_PW_WS || '';
const browser = WS ? await chromium.connect(WS) : await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [], warnings = {};
page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));
page.on('console', (m) => { const t = m.text().slice(0, 110); if (m.type() === 'warning' || m.type() === 'error') warnings[t] = (warnings[t] || 0) + 1; });
await page.addInitScript(() => {
  const sizes = new WeakMap();
  window.__texSizes = sizes;
  const P = WebGL2RenderingContext.prototype, storage = P.texStorage2D;
  P.texStorage2D = function (target, levels, fmt, w, h) {
    const t = this.getParameter(this.TEXTURE_BINDING_2D);
    if (t && target === this.TEXTURE_2D) sizes.set(t, { w, h, fmt, levels });
    return storage.apply(this, arguments);
  };
});
await page.goto(`${base}?play=1&quality=${quality}`, { waitUntil: 'commit', timeout: 120000 });
await page.waitForFunction(() => window.__engine?.playing, null, { timeout: 120000, polling: 200 });
const allThere = () => page.waitForFunction((wantPeople) => {
  const cat = window.__engine.ctx.real?.materialCatalog; if (!cat) return false;
  const ids = cat.listIds();
  const withMap = ids.filter((id) => cat.get(id)?.map); window.__withMap = withMap.length;
  if (withMap.length < 30) return false;
  if (wantPeople) {
    const c = window.__realCrowd;
    if (!c || !c.people?.length || c.people.some((id) => !c.assets.get(id))) return false;
  }
  return true;
}, people, { timeout: 120000, polling: 500 });
const hashes = () => page.evaluate((wantPeople) => {
  const e = window.__engine, r = e.renderer, gl = r.getContext(), cat = e.ctx.real.materialCatalog;
  const res = {}, fb = gl.createFramebuffer();
  let bitmaps = 0, images = 0;
  const record = (key, tex) => {
    if (!tex) return;
    const wt = r.properties.get(tex).__webglTexture, size = wt && window.__texSizes.get(wt);
    if (!wt) { res[key] = 'not on the GPU'; return; }
    if (typeof ImageBitmap !== 'undefined' && tex.image instanceof ImageBitmap) bitmaps++; else images++;
    if (!size) { res[key] = 'no size'; return; }
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, wt, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) { res[key] = 'incomplete'; return; }
    const px = new Uint8Array(size.w * size.h * 4);
    gl.readPixels(0, 0, size.w, size.h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let h = 0x811c9dc5, sum = 0;
    for (let i = 0; i < px.length; i++) { h ^= px[i]; h = Math.imul(h, 0x01000193); sum += px[i]; }
    // the first row read is the bottom row on the GPU: a flipped upload gives another hash
    res[key] = `${size.w}x${size.h} fmt${size.fmt.toString(16)} L${size.levels} ${(h >>> 0).toString(16)} ${sum} flipY=${tex.flipY}`;
  };
  for (const id of cat.listIds().filter((id) => cat.get(id)?.map)) {
    const m = cat.get(id);
    for (const slot of ['map', 'normalMap', 'roughnessMap']) record(`${id}.${slot}`, m[slot]);
  }
  if (wantPeople && window.__realCrowd) {
    for (const [id, asset] of [...window.__realCrowd.assets.entries()].sort()) {
      if (!asset?.textures) continue;
      for (const slot of ['map', 'normalMap', 'maskMap']) record(`person:${id}.${slot}`, asset.textures[slot]);
    }
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(fb);
  r.resetState();
  return { res, bitmaps, images, glTextures: r.info.memory.textures, glError: gl.getError() };
}, people);
await allThere();
await page.waitForTimeout(6000);
const first = await hashes();
const row = { label, base, quality, when: new Date().toISOString(), n: Object.keys(first.res).length, bitmaps: first.bitmaps, images: first.images, glTextures: first.glTextures, glError: first.glError, hashes: first.res };
if (lose) {
  const w0 = { ...warnings };
  row.lose = await page.evaluate(async () => {
    const r = window.__engine.renderer, gl = r.getContext(), ext = gl.getExtension('WEBGL_lose_context');
    if (!ext) return 'no WEBGL_lose_context';
    ext.loseContext();
    await new Promise((res) => setTimeout(res, 1000));
    ext.restoreContext();
    await new Promise((res) => setTimeout(res, 300));
    return gl.isContextLost() ? 'still lost' : 'restored';
  });
  await allThere();
  await page.waitForTimeout(4000);
  const second = await hashes();
  const keys = Object.keys(first.res);
  const onGpu = (h) => Object.values(h).filter((v) => v !== 'not on the GPU').length;
  row.onGpu = onGpu(first.res);
  row.afterRestore = { onGpu: onGpu(second.res), n: Object.keys(second.res).length, same: keys.filter((k) => second.res[k] === first.res[k]).length, different: keys.filter((k) => second.res[k] !== first.res[k]).slice(0, 8).map((k) => `${k}: ${first.res[k]} -> ${second.res[k]}`), bitmaps: second.bitmaps, images: second.images, glTextures: second.glTextures, glError: second.glError };
  row.warningsAfterLoss = Object.fromEntries(Object.entries(warnings).filter(([k, v]) => v !== w0[k]).map(([k, v]) => [k, v - (w0[k] || 0)]));
}
row.errors = errors.slice(0, 5); row.warnings = warnings;
if (out) fs.writeFileSync(out, JSON.stringify(row, null, 1));
console.log(JSON.stringify({ ...row, hashes: undefined, sample: Object.entries(first.res).slice(0, 3) }));
await ctx.close();
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 10000))]);
process.exit(0);
