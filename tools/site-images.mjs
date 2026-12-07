// Builds the share image and the favicon PNGs from an in-game screenshot and public/favicon.svg (both original work:
// a frame of this game and a drawn icon; no university marks).
// usage: node tools/site-images.mjs <scene.png 1200x630>
//   scene: node tools/snap.mjs "http://127.0.0.1:5190/?play&shot&hud=0&nobanner&time=15.2&weather=1&camrel&cam=60,60,700,170,10,480" \
//          scene.png 1200x630 400000 --eval "document.getElementById('labels').style.display='none';document.getElementById('net-overlay').style.display='none';1"
// writes public/share.jpg (1200x630), public/favicon-32.png, public/apple-touch-icon.png (180x180)
import { chromium } from 'playwright';
import fs from 'node:fs';

const [scene] = process.argv.slice(2);
if (!scene) { console.error('usage: node tools/site-images.mjs <scene.png>'); process.exit(2); }
const sceneUri = 'data:image/png;base64,' + fs.readFileSync(scene).toString('base64');
const svg = fs.readFileSync('public/favicon.svg', 'utf8');
const svgUri = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');

const share = `<!doctype html><html><head><style>
  html,body{margin:0;width:1200px;height:630px;overflow:hidden;font-family:"DejaVu Sans",system-ui,sans-serif}
  .bg{position:absolute;inset:0;background:url(${sceneUri}) center/cover}
  .shade{position:absolute;inset:0;background:linear-gradient(90deg,rgba(8,22,40,.88) 0%,rgba(8,22,40,.62) 40%,rgba(8,22,40,0) 68%)}
  .foot{position:absolute;left:0;right:0;bottom:0;height:110px;background:linear-gradient(0deg,rgba(8,22,40,.85),rgba(8,22,40,0))}
  .t{position:absolute;left:64px;top:150px;color:#fff}
  .icon{width:84px;height:84px;border-radius:18px;box-shadow:0 6px 24px rgba(0,0,0,.35)}
  h1{margin:26px 0 10px;font-size:76px;line-height:1;font-weight:800;letter-spacing:-1px}
  p{margin:0;font-size:31px;color:#dfe8f2;max-width:560px;line-height:1.25}
  small{position:absolute;left:64px;bottom:40px;color:#c4d0dc;font-size:19px}
</style></head><body><div class="bg"></div><div class="shade"></div><div class="foot"></div>
<div class="t"><img class="icon" src="${svgUri}"><h1>UNR Simulator</h1><p>Walk a stylised Reno campus in your browser, with other people.</p></div>
<small>Independent fan project. Not affiliated with or endorsed by the University of Nevada, Reno.</small></body></html>`;

const icon = (n) => `<!doctype html><html><body style="margin:0;background:transparent"><img src="${svgUri}" width="${n}" height="${n}" style="display:block"></body></html>`;

const b = await chromium.launch();
async function render(html, w, h, out, transparent = false, jpeg = false) {
  const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await p.setContent(html, { waitUntil: 'load' });
  await p.screenshot(jpeg ? { path: out, type: 'jpeg', quality: 86 } : { path: out, omitBackground: transparent });
  await p.close();
  console.log(out, fs.statSync(out).size, 'bytes');
}
await render(share, 1200, 630, 'public/share.jpg', false, true);
await render(icon(32), 32, 32, 'public/favicon-32.png', true);
// iOS masks the corners itself: full-bleed square
await render(icon(180).replace('<img', '<div style="width:180px;height:180px;background:#16365a;overflow:hidden"><img').replace('display:block">', 'display:block;transform:scale(1.13)"></div>'), 180, 180, 'public/apple-touch-icon.png');
await b.close();
