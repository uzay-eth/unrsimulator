// Studio-GPU QA, same-camera before/after stills, and real-time recordings for Wave 3 Throw2 (VITE_THROW2=1).
// Usage:
//   UNR_PW_WS=<playwright-ws-endpoint> node tools/fix/throw2-qa.mjs \
//     --before <before-url> --after <after-url> --ws <presence-origin> \
//     --out docs/wave3/snow [--only before-desktop,after-desktop,before-phone,after-phone,clara-video,two-browser-video]
import { chromium, devices } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { outsideRequests } from '../../src/mmo/qa/steps.mjs';

const argv = process.argv.slice(2);
const opt = (k, d = null) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : d;
};
const beforeUrl = opt('--before', '');
const afterUrl = opt('--after', '');
const wsOrigin = opt('--ws', '');
const outDir = opt('--out', 'docs/wave3/snow');
const onlyArg = opt('--only', '');
const only = onlyArg ? new Set(onlyArg.split(',').map((s) => s.trim()).filter(Boolean)) : null;
const want = (name) => !only || only.has(name);
const skipBeforeHit = argv.includes('--skip-before-hit');

if (!afterUrl) {
  console.error('Missing --after <url>');
  process.exit(2);
}

fs.mkdirSync(outDir, { recursive: true });

const REMOTE = process.env.UNR_PW_WS || null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iphone = devices['iPhone 14'];

const summary = {
  timestamp: new Date().toISOString(),
  remoteGpu: !!REMOTE,
  renderer: null,
  errors: [],
  outsideRequests: [],
  checks: {},
  stills: [],
  videos: [],
};

const browser = REMOTE
  ? await chromium.connect(REMOTE)
  : await chromium.launch({ args: ['--enable-gpu', '--ignore-gpu-blocklist'] });
const openContexts = [];

async function makePage({ width = 1440, height = 900, phone = false, tag = 'p' } = {}) {
  const ctxOpts = phone
    ? { userAgent: iphone.userAgent, viewport: { width, height }, deviceScaleFactor: 1, isMobile: true, hasTouch: true }
    : { viewport: { width, height }, deviceScaleFactor: 1 };
  const ctx = await browser.newContext(ctxOpts);
  openContexts.push(ctx);
  const page = await ctx.newPage();
  const reqs = [];
  const wsFrames = [];
  page.on('pageerror', (e) => summary.errors.push(`${tag} pageerror: ${String(e).slice(0, 300)}`));
  page.on('console', (m) => {
    if (m.type() === 'error') summary.errors.push(`${tag} console.error: ${m.text().slice(0, 300)}`);
  });
  page.on('request', (r) => reqs.push(r.url()));
  page.on('websocket', (ws) => {
    reqs.push(ws.url());
    ws.on('framesent', (f) => {
      const s = typeof f.payload === 'string' ? f.payload : '';
      if (/^\{"t":"(snow_|mmo_)/.test(s)) wsFrames.push({ dir: 'tx', at: Date.now(), msg: safeJson(s) });
    });
    ws.on('framereceived', (f) => {
      const s = typeof f.payload === 'string' ? f.payload : '';
      if (/^\{"t":"(snow_|mmo_)/.test(s)) wsFrames.push({ dir: 'rx', at: Date.now(), msg: safeJson(s) });
    });
  });
  return { ctx, page, reqs, wsFrames };
}

function safeJson(s) {
  try { return JSON.parse(s); } catch { return { raw: s.slice(0, 120) }; }
}

async function closeSession(sess, pageOrigin) {
  const allowed = [pageOrigin, wsOrigin].filter(Boolean);
  const bad = outsideRequests(sess.reqs, allowed);
  if (bad.length) summary.outsideRequests.push(...bad);
  const idx = openContexts.indexOf(sess.ctx);
  if (idx >= 0) openContexts.splice(idx, 1);
  await sess.ctx.close().catch(() => {});
}

async function enterPlay(page, baseUrl, extra = '&time=13&snowmonth=12') {
  const sep = baseUrl.includes('?') ? '&' : '?';
  const url = `${baseUrl}${sep}play&nobanner${extra}`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(
    () => window.__engine?.playing && window.__snow && window.__mmo && document.querySelector('.mmo-bottom'),
    null,
    { timeout: 120000, polling: 250 },
  );
  await sleep(1200);
  const info = await page.evaluate(() => {
    let renderer = null;
    try {
      const gl = window.__engine.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null;
    } catch { /* ignore */ }
    window.__t2qa = { throws: [], hits: [], duels: [], cards: [] };
    window.__snow.on('throw', (d) => window.__t2qa.throws.push({ t: performance.now() | 0, self: d.isSelf, from: d.fromId }));
    window.__snow.on('hit', (d) => window.__t2qa.hits.push({ t: performance.now() | 0, selfThrow: d.isSelfThrow, selfHit: d.isSelfHit, target: d.targetId, kind: d.targetKind }));
    window.__snow.on('duel', (d) => window.__t2qa.duels.push({ t: performance.now() | 0, ...d }));
    new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) {
        if (n.nodeType === 1 && n.classList.contains('mmo-duel-end')) {
          window.__t2qa.cards.push({ t: performance.now() | 0, text: [...n.children].map((x) => x.textContent.trim()).join(' | ') });
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
    return { renderer, throw2: !!window.__snow.throw2, carry: window.__snow.carryCount };
  });
  if (info.renderer && !summary.renderer) summary.renderer = info.renderer;
  return info;
}

async function waitFor(page, fn, ms = 15000, arg = undefined) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await page.evaluate(fn, arg).catch(() => false);
    if (v) return v;
    await sleep(120);
  }
  return false;
}

async function faceNpc(page, name = 'Clara', dist = 10.5) {
  const pos = await page.evaluate(({ name, dist }) => {
    const e = window.__engine;
    const t = e.npcs.talkables().find((n) => n.name === name);
    if (!t) return null;
    const qx = 141, qz = 518;
    const l = Math.hypot(qx - t.x, qz - t.z) || 1;
    const x = t.x + ((qx - t.x) / l) * dist;
    const z = t.z + ((qz - t.z) / l) * dist;
    const heading = Math.atan2(z - t.z, t.x - x);
    e.ctx.teleport(x, z, heading);
    const f = e.follow;
    f.curDist = f.wantDist;
    f.pitch = 0.20;
    return { x, z, tx: t.x, tz: t.z };
  }, { name, dist });
  if (!pos) throw new Error(`NPC ${name} not found`);
  await sleep(450);
  await aimCameraAt(page, { key: `npc:${name}` });
  await sleep(350);
  return pos;
}

async function aimCameraAt(page, who, pitchOverride = 0.19) {
  return page.evaluate(({ key, netId, pitchOverride }) => {
    const e = window.__engine;
    const f = e.follow;
    const pl = e.player;
    const t = key ? window.__mmo.people.get(key) : e.net?.players?.get(netId);
    if (!t) return null;
    const tx = t.x - pl.x;
    const tz = t.z - pl.z;
    const still = { consumeLook: () => [0, 0], camTurn: () => 0, consumeZoom: () => 0, lastLookTime: performance.now() };
    const v = e.camera.position.clone();
    const errAt = (yaw) => {
      f.yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
      f.pitch = pitchOverride;
      f.curDist = f.wantDist;
      f.target.set(pl.x, pl.y + 1.45, pl.z);
      f.update(0, still, pl);
      e.camera.updateMatrixWorld(true);
      e.camera.getWorldDirection(v);
      return Math.atan2(v.x * tz - v.z * tx, v.x * tx + v.z * tz);
    };
    const D = Math.PI / 180;
    let best = Math.atan2(-tz, tx);
    let bestErr = errAt(best);
    for (let i = 0; i < 8 && Math.abs(bestErr) > 0.4 * D; i++) {
      let moved = false;
      for (const y of [best + bestErr, best - bestErr]) {
        const er = errAt(y);
        if (Math.abs(er) < Math.abs(bestErr)) { best = y; bestErr = er; moved = true; }
      }
      if (!moved) break;
    }
    if (Math.abs(bestErr) > 2 * D) {
      for (let i = 0; i < 72; i++) {
        const y = i * 5 * D;
        const er = errAt(y);
        if (Math.abs(er) < Math.abs(bestErr)) { best = y; bestErr = er; }
      }
    }
    bestErr = errAt(best);
    e.renderOnce?.();
    return { errDeg: +(bestErr / D).toFixed(2), dist: +Math.hypot(tx, tz).toFixed(1) };
  }, { ...who, pitchOverride });
}

async function projectChest(page, who) {
  return page.evaluate(({ key, netId }) => {
    const e = window.__engine;
    const t = key ? window.__mmo.people.get(key) : e.net?.players?.get(netId);
    if (!t) return null;
    e.camera.updateMatrixWorld(true);
    const v = e.camera.position.clone().set(t.x, (t.y ?? 0) + 1.18, t.z);
    v.project(e.camera);
    if (v.z < -1 || v.z > 1) return null;
    return {
      x: (v.x * 0.5 + 0.5) * window.innerWidth,
      y: (-v.y * 0.5 + 0.5) * window.innerHeight,
      dist: Math.hypot(t.x - e.player.x, t.z - e.player.z),
    };
  }, who);
}

async function startDuelWithClara(page, phone = false) {
  await page.evaluate(() => {
    window.__mmo._.stack.closeAll();
    const p = window.__mmo.people.get('npc:Clara');
    const s = window.__mmo._.project(p.x, p.y + p.head, p.z);
    window.__mmo.menu.open(p, s?.x ?? 600, s?.y ?? 350);
  });
  await waitFor(page, () => !!document.querySelector('.mmo-pmenu [data-row="duel"]'), 5000);
  const pt = await page.evaluate(() => {
    const el = document.querySelector('.mmo-pmenu [data-row="duel"]');
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  if (phone) await page.touchscreen.tap(pt.x, pt.y);
  else await page.mouse.click(pt.x, pt.y);

  const started = await waitFor(page, () => !!window.__snow.activeDuel, 12000);
  if (!started) throw new Error('Clara duel did not start');
  await waitFor(page, () => (window.__snow.activeDuel?.countdown ?? 1) <= 0, 12000);
  await sleep(180);
}

async function saveShot(page, filename) {
  const full = path.join(outDir, filename);
  await page.screenshot({ path: full, type: 'jpeg', quality: 88 });
  summary.stills.push(filename);
  console.log(`[still] ${filename}`);
}

// Real-time CDP Page.startScreencast frame recorder (streams GPU frames without round-trip stalls!)
function startSingleRecorder(ctx, page, label) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `throw2-${label}-`));
  const frames = [];
  let running = true;
  let cdp = null;
  let idx = 0;

  const ready = (async () => {
    cdp = await ctx.newCDPSession(page);
    cdp.on('Page.screencastFrame', (ev) => {
      cdp.send('Page.screencastFrameAck', { sessionId: ev.sessionId }).catch(() => {});
      if (!running) return;
      const t = ev.metadata?.timestamp ? ev.metadata.timestamp * 1000 : Date.now();
      const name = `f${String(idx++).padStart(5, '0')}.jpg`;
      try {
        fs.writeFileSync(path.join(tmpDir, name), Buffer.from(ev.data, 'base64'));
        frames.push({ name, t });
      } catch { /* ignore */ }
    });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 82, everyNthFrame: 1 });
  })();

  return {
    ready,
    async stop(outMp4) {
      await ready.catch(() => {});
      running = false;
      await cdp?.send('Page.stopScreencast').catch(() => {});
      await sleep(80);
      await cdp?.detach().catch(() => {});
      try {
        if (frames.length < 4) throw new Error(`Too few frames captured for ${label}: ${frames.length}`);
        const concatPath = path.join(tmpDir, 'frames.ffconcat');
        const lines = ['ffconcat version 1.0'];
        for (let i = 0; i < frames.length; i++) {
          const dtMs = i + 1 < frames.length
            ? Math.max(16, Math.min(250, frames[i + 1].t - frames[i].t))
            : 50;
          lines.push(`file '${frames[i].name}'`);
          lines.push(`duration ${(dtMs / 1000).toFixed(4)}`);
        }
        lines.push(`file '${frames[frames.length - 1].name}'`);
        fs.writeFileSync(concatPath, lines.join('\n') + '\n');
        const outPath = path.join(outDir, outMp4);
        execFileSync('ffmpeg', [
          '-y', '-f', 'concat', '-safe', '0', '-i', concatPath,
          '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
          '-crf', '24', '-preset', 'fast', '-r', '24',
          outPath,
        ], { stdio: 'pipe' });
        const durS = +((frames[frames.length - 1].t - frames[0].t) / 1000).toFixed(2);
        const effFps = +(frames.length / Math.max(0.1, durS)).toFixed(1);
        const bytes = fs.statSync(outPath).size;
        summary.videos.push({ file: outMp4, frames: frames.length, durationS: durS, effectiveFps: effFps, bytes });
        console.log(`[video] ${outMp4}: ${frames.length} captured frames (${effFps} fps), ${durS}s, ${(bytes / 1024).toFixed(0)} KB`);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  };
}

function startDualRecorder(ctxA, pageA, ctxB, pageB, label) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `throw2-${label}-`));
  const framesA = [];
  const framesB = [];
  let running = true;
  let cdpA = null;
  let cdpB = null;
  let idxA = 0;
  let idxB = 0;

  const ready = (async () => {
    [cdpA, cdpB] = await Promise.all([ctxA.newCDPSession(pageA), ctxB.newCDPSession(pageB)]);
    cdpA.on('Page.screencastFrame', (ev) => {
      cdpA.send('Page.screencastFrameAck', { sessionId: ev.sessionId }).catch(() => {});
      if (!running) return;
      const t = Date.now();
      const name = `a${String(idxA++).padStart(5, '0')}.jpg`;
      try {
        fs.writeFileSync(path.join(tmpDir, name), Buffer.from(ev.data, 'base64'));
        framesA.push({ name, t });
      } catch { /* ignore */ }
    });
    cdpB.on('Page.screencastFrame', (ev) => {
      cdpB.send('Page.screencastFrameAck', { sessionId: ev.sessionId }).catch(() => {});
      if (!running) return;
      const t = Date.now();
      const name = `b${String(idxB++).padStart(5, '0')}.jpg`;
      try {
        fs.writeFileSync(path.join(tmpDir, name), Buffer.from(ev.data, 'base64'));
        framesB.push({ name, t });
      } catch { /* ignore */ }
    });
    await Promise.all([
      cdpA.send('Page.startScreencast', { format: 'jpeg', quality: 80, everyNthFrame: 1 }),
      cdpB.send('Page.startScreencast', { format: 'jpeg', quality: 80, everyNthFrame: 1 }),
    ]);
  })();

  const FILTER = [
    '[0:v]scale=720:450,pad=720:480:0:30:0x0c141f,drawtext=text=\'Browser A (Real Client 1)\':fontcolor=0xe8f4ff:fontsize=16:x=16:y=7[left]',
    '[1:v]scale=720:450,pad=720:480:0:30:0x0c141f,drawtext=text=\'Browser B (Real Client 2)\':fontcolor=0xe8f4ff:fontsize=16:x=16:y=7[right]',
    '[left]pad=724:480:0:0:0x1b2b3d[leftp]',
    '[leftp][right]hstack=inputs=2',
  ].join(';');

  return {
    ready,
    async captureSyncStill(filename) {
      const fA = path.join(tmpDir, 'still-a.jpg');
      const fB = path.join(tmpDir, 'still-b.jpg');
      await Promise.all([
        pageA.screenshot({ path: fA, type: 'jpeg', quality: 88 }),
        pageB.screenshot({ path: fB, type: 'jpeg', quality: 88 }),
      ]);
      const outPath = path.join(outDir, filename);
      execFileSync('ffmpeg', [
        '-y', '-i', fA, '-i', fB,
        '-filter_complex', FILTER,
        '-frames:v', '1', '-q:v', '3',
        outPath,
      ], { stdio: 'pipe' });
      summary.stills.push(filename);
      console.log(`[still] ${filename}`);
    },
    async stop(outMp4) {
      await ready.catch(() => {});
      running = false;
      await Promise.all([
        cdpA?.send('Page.stopScreencast').catch(() => {}),
        cdpB?.send('Page.stopScreencast').catch(() => {}),
      ]);
      await sleep(80);
      await Promise.all([cdpA?.detach().catch(() => {}), cdpB?.detach().catch(() => {})]);
      try {
        if (framesA.length < 4 || framesB.length < 4) {
          throw new Error(`Too few dual screencast frames for ${label}: A=${framesA.length}, B=${framesB.length}`);
        }
        const tStart = Math.max(framesA[0].t, framesB[0].t);
        const tEnd = Math.min(framesA[framesA.length - 1].t, framesB[framesB.length - 1].t);
        const tickMs = 50; // 20 fps synchronized timeline
        const lA = ['ffconcat version 1.0'];
        const lB = ['ffconcat version 1.0'];
        let iA = 0;
        let iB = 0;
        let ticks = 0;
        for (let t = tStart; t <= tEnd; t += tickMs) {
          while (iA + 1 < framesA.length && framesA[iA + 1].t <= t) iA++;
          while (iB + 1 < framesB.length && framesB[iB + 1].t <= t) iB++;
          lA.push(`file '${framesA[iA].name}'`, 'duration 0.0500');
          lB.push(`file '${framesB[iB].name}'`, 'duration 0.0500');
          ticks++;
        }
        lA.push(`file '${framesA[iA].name}'`);
        lB.push(`file '${framesB[iB].name}'`);
        const cA = path.join(tmpDir, 'a.ffconcat');
        const cB = path.join(tmpDir, 'b.ffconcat');
        fs.writeFileSync(cA, lA.join('\n') + '\n');
        fs.writeFileSync(cB, lB.join('\n') + '\n');

        const outPath = path.join(outDir, outMp4);
        execFileSync('ffmpeg', [
          '-y',
          '-f', 'concat', '-safe', '0', '-i', cA,
          '-f', 'concat', '-safe', '0', '-i', cB,
          '-filter_complex', FILTER,
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
          '-crf', '24', '-preset', 'fast', '-r', '20',
          outPath,
        ], { stdio: 'pipe' });
        const durS = +((tEnd - tStart) / 1000).toFixed(2);
        const effFpsA = +(framesA.length / Math.max(0.1, durS)).toFixed(1);
        const effFpsB = +(framesB.length / Math.max(0.1, durS)).toFixed(1);
        const bytes = fs.statSync(outPath).size;
        summary.videos.push({
          file: outMp4,
          framesA: framesA.length,
          framesB: framesB.length,
          timelineFrames: ticks,
          durationS: durS,
          effectiveFpsA: effFpsA,
          effectiveFpsB: effFpsB,
          bytes,
        });
        console.log(`[video] ${outMp4}: A=${framesA.length} (${effFpsA} fps) B=${framesB.length} (${effFpsB} fps), ${durS}s, ${(bytes / 1024).toFixed(0)} KB`);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  };
}

try {
  // 1. BEFORE DESKTOP 1440x900 same-camera aim still
  if (want('before-desktop') && beforeUrl) {
    console.log('\n=== 1. Before Desktop (1440x900) ===');
    const s = await makePage({ width: 1440, height: 900, phone: false, tag: 'before-desktop' });
    try {
      const info = await enterPlay(s.page, beforeUrl);
      summary.checks.beforeDesktop = { throw2: info.throw2 };
      await faceNpc(s.page, 'Clara', 10.5);
      await startDuelWithClara(s.page, false);
      await aimCameraAt(s.page, { key: 'npc:Clara' });
      if (info.throw2) {
        const pt = await projectChest(s.page, { key: 'npc:Clara' });
        if (pt) await s.page.mouse.move(pt.x, pt.y);
      }
      await s.page.keyboard.down('KeyF');
      for (let k = 0; k < 6; k++) {
        await sleep(150);
        if (info.throw2) {
          const pTrack = await projectChest(s.page, { key: 'npc:Clara' });
          if (pTrack) await s.page.mouse.move(pTrack.x, pTrack.y);
          const st = await s.page.evaluate(() => window.__snow.getState().aimState);
          if (k >= 2 && st === 'duel') break;
        } else if (k >= 2) {
          break;
        }
      }
      await saveShot(s.page, '1440x900-before-aim.jpg');
      await s.page.keyboard.up('KeyF');
      if (info.throw2 && !skipBeforeHit) {
        await waitFor(s.page, () => (window.__snow.activeDuel?.score?.self ?? 0) >= 1, 3500);
        await sleep(70);
        await saveShot(s.page, '1440x900-before-hit.jpg');
      }
      await sleep(200);
    } finally {
      await closeSession(s, beforeUrl);
    }
  }

  // 2. AFTER DESKTOP 1440x900 same-camera aim + hit + blocked + live controls check
  if (want('after-desktop')) {
    console.log('\n=== 2. After Desktop (1440x900) ===');
    const s = await makePage({ width: 1440, height: 900, phone: false, tag: 'after-desktop' });
    try {
      const info = await enterPlay(s.page, afterUrl);
      if (!info.throw2) throw new Error('Expected VITE_THROW2=1 active on after build');

      // Live controls check A: unarmed free-walk canvas left-click throws 0 snowballs
      const throwsBefore = await s.page.evaluate(() => window.__t2qa.throws.filter((x) => x.self).length);
      await s.page.mouse.click(720, 420);
      await sleep(400);
      const throwsAfterClick = await s.page.evaluate(() => window.__t2qa.throws.filter((x) => x.self).length);

      // Live controls check B: right-drag orbits camera yaw cleanly
      const yaw0 = await s.page.evaluate(() => window.__engine.follow.yaw);
      await s.page.mouse.move(720, 450);
      await s.page.mouse.down({ button: 'right' });
      await s.page.mouse.move(860, 450, { steps: 6 });
      await s.page.mouse.up({ button: 'right' });
      await sleep(150);
      const yaw1 = await s.page.evaluate(() => window.__engine.follow.yaw);

      // Live controls check C: Ctrl at nearest snow pile scoops a snowball
      await s.page.evaluate(() => {
        const pl = window.__engine.player;
        const near = [...window.__snow.piles].filter((p) => p.stock > 0)
          .sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z))[0];
        window.__engine.ctx.teleport(near.x - 1.6, near.z, 0);
      });
      await sleep(400);
      await s.page.keyboard.down('ControlLeft');
      const scooped = await waitFor(s.page, () => window.__snow.carryCount >= 1, 5000);
      await s.page.keyboard.up('ControlLeft');
      const carryAfterCtrl = await s.page.evaluate(() => window.__snow.carryCount);

      // Live controls check D: desktop armed toggle via Throw button & Esc disarm
      const throwBtnPt = await s.page.evaluate(() => {
        const r = document.querySelector('button.snow-throw-btn')?.getBoundingClientRect();
        return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
      });
      await s.page.mouse.click(throwBtnPt.x, throwBtnPt.y);
      await sleep(150);
      const armedOn = await s.page.evaluate(() => window.__snow.armed);
      await s.page.keyboard.press('Escape');
      await sleep(150);
      const armedAfterEsc = await s.page.evaluate(() => window.__snow.armed);

      // Non-duel cyan target lock still on the Quad (unobstructed over-the-shoulder angle at Long-Shot Snowman)
      await sleep(2250);
      await s.page.evaluate(() => {
        const e = window.__engine;
        const sm = window.__snow.quadTargets?.find((t) => t.id === 'snowman-far') || { x: 142.8, z: 529.8 };
        const px = 136.5, pz = 524.5;
        const heading = Math.atan2(pz - sm.z, sm.x - px);
        e.ctx.teleport(px, pz, heading);
        const f = e.follow;
        // Offset camera yaw ~14 deg left so player avatar sits cleanly on the left while Snowman + cyan arc shine in clear view!
        f.yaw = Math.atan2(-(sm.z - pz), sm.x - px) + 0.24;
        f.pitch = 0.22;
        f.curDist = f.wantDist;
      });
      await sleep(450);
      const smPt = await s.page.evaluate(() => {
        const e = window.__engine;
        const sm = window.__snow.quadTargets?.find((t) => t.id === 'snowman-far');
        if (!sm) return null;
        e.camera.updateMatrixWorld(true);
        const v = e.camera.position.clone().set(sm.x, sm.y + 1.05, sm.z);
        v.project(e.camera);
        return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight };
      });
      if (smPt) {
        await s.page.mouse.move(smPt.x, smPt.y);
        await s.page.keyboard.down('KeyF');
        await sleep(520);
        const snowmanSnap = await s.page.evaluate(() => ({
          aimState: window.__snow.getState().aimState,
          badge: document.querySelector('.snow-t2-ret-tag')?.textContent?.trim() || '',
        }));
        await saveShot(s.page, '1440x900-after-snowman.jpg');
        await s.page.keyboard.press('Escape');
        await s.page.keyboard.up('KeyF');
        summary.checks.snowmanTarget = snowmanSnap;
        if (snowmanSnap.aimState !== 'target') throw new Error(`Expected cyan target lock on Snowman, got ${JSON.stringify(snowmanSnap)}`);
      }

      // Respect server's 2.1 s teleport cooldown before jumping to Clara
      await sleep(2250);
      // Same-camera duel aim vs Clara (captured at exact same post-duel-start timing as before-desktop!)
      await faceNpc(s.page, 'Clara', 10.5);
      await startDuelWithClara(s.page, false);
      await aimCameraAt(s.page, { key: 'npc:Clara' });
      const claraPt = await projectChest(s.page, { key: 'npc:Clara' });
      if (!claraPt) throw new Error('Clara chest not projected');

      const carryPreEsc = await s.page.evaluate(() => window.__snow.carryCount);
      await s.page.mouse.move(claraPt.x, claraPt.y);
      await s.page.mouse.down({ button: 'left' });
      for (let k = 0; k < 3; k++) {
        await sleep(150);
        const pTrack = await projectChest(s.page, { key: 'npc:Clara' });
        if (pTrack) await s.page.mouse.move(pTrack.x, pTrack.y);
      }
      const aimSnap = await s.page.evaluate(() => {
        const st = window.__snow.getState();
        const badge = document.querySelector('.snow-t2-ret-tag')?.textContent?.trim() || '';
        const modeEl = document.querySelector('.snow-t2-mode');
        const hintEl = document.querySelector('.hud-hint');
        const mr = modeEl && !modeEl.hidden ? modeEl.getBoundingClientRect() : null;
        const hr = hintEl && parseFloat(getComputedStyle(hintEl).opacity) > 0.05 ? hintEl.getBoundingClientRect() : null;
        const modeOverlapsHint = !!(mr && hr && mr.left < hr.right && mr.right > hr.left && mr.top < hr.bottom && mr.bottom > hr.top);
        const mode = modeEl?.textContent?.trim() || '';
        // Count any subtle arc dots projecting inside the open-center reticle ring (34 px radius)
        let arcDotsInsideRing = 0;
        const retEl = document.querySelector('.snow-t2-reticle');
        const arcMesh = window.__engine?.scene?.getObjectByName?.('snow:aim-arc');
        if (retEl && !retEl.hidden && arcMesh?.visible && arcMesh.count > 0) {
          const rr = retEl.getBoundingClientRect();
          const rx = rr.left + rr.width / 2;
          const ry = rr.top + rr.height / 2;
          const cam = window.__engine.camera;
          const m = arcMesh.matrixWorld.clone();
          const v = cam.position.clone();
          for (let i = 0; i < arcMesh.count; i++) {
            arcMesh.getMatrixAt(i, m);
            v.setFromMatrixPosition(m).project(cam);
            const px = (v.x * 0.5 + 0.5) * window.innerWidth;
            const py = (-v.y * 0.5 + 0.5) * window.innerHeight;
            if (Math.hypot(px - rx, py - ry) < 34) arcDotsInsideRing++;
          }
        }
        return {
          aiming: st.aiming,
          aimState: st.aimState,
          aimTargetName: st.aimTargetName,
          charge: +st.charge.toFixed(2),
          badge,
          mode,
          modeOverlapsHint,
          vfxCounts: st.vfxCounts,
          arcDotsInsideRing,
        };
      });
      await saveShot(s.page, '1440x900-after-aim.jpg');

      // Esc cancel from active hold spends 0 snowballs!
      await s.page.keyboard.press('Escape');
      await s.page.mouse.up({ button: 'left' });
      await sleep(200);
      const carryPostEsc = await s.page.evaluate(() => window.__snow.carryCount);

      // Re-aim directly on Clara and release to capture hitmarker + '+1 HIT!' pop!
      await aimCameraAt(s.page, { key: 'npc:Clara' });
      const pt2 = await projectChest(s.page, { key: 'npc:Clara' });
      await s.page.mouse.move(pt2.x, pt2.y);
      await s.page.mouse.down({ button: 'left' });
      await sleep(320);
      await s.page.mouse.up({ button: 'left' });
      const hitLanded = await waitFor(s.page, () => (window.__snow.activeDuel?.score?.self ?? 0) >= 1, 3500);
      await sleep(70);
      const hitSnap = await s.page.evaluate(() => ({
        score: window.__snow.activeDuel?.score || null,
        hitmarker: document.querySelector('.snow-t2-hitmark')?.classList.contains('go') || false,
        pops: [...document.querySelectorAll('.snow-t2-pop')].map((el) => el.textContent.trim()),
      }));
      await saveShot(s.page, '1440x900-after-hit.jpg');

      summary.checks.afterDesktop = {
        unarmedLeftClickThrows: throwsAfterClick - throwsBefore,
        rightDragYawDeltaRad: +(yaw1 - yaw0).toFixed(3),
        ctrlScooped: !!scooped,
        carryAfterCtrl,
        armedOn,
        armedAfterEsc,
        escCancelKeptSnowballs: carryPreEsc === carryPostEsc,
        aimSnap,
        hitLanded: !!hitLanded,
        hitSnap,
      };
      if (throwsAfterClick !== throwsBefore) throw new Error('Unarmed canvas click threw a snowball');
      if (Math.abs(yaw1 - yaw0) < 0.05) throw new Error('Right-drag did not orbit camera');
      if (!scooped) throw new Error('Ctrl did not scoop a snowball');
      if (!armedOn || armedAfterEsc) throw new Error('Desktop armed toggle / Esc disarm failed');
      if (carryPreEsc !== carryPostEsc) throw new Error('Esc cancel spent a snowball');
      if (aimSnap.aimState !== 'duel') throw new Error(`Expected duel lock on Clara, got ${JSON.stringify(aimSnap)}`);
      if (aimSnap.modeOverlapsHint) throw new Error('Desktop Throw2 mode pill overlaps .hud-hint');
      if (aimSnap.arcDotsInsideRing > 0) throw new Error(`Desktop subtle arc put ${aimSnap.arcDotsInsideRing} dot(s) inside Clara's open-center ring`);
      if (aimSnap.vfxCounts?.beacon !== 0 || aimSnap.vfxCounts?.mark !== 1) throw new Error(`Unexpected aim VFX counts: ${JSON.stringify(aimSnap.vfxCounts)}`);
      if (!hitLanded) throw new Error('Direct Throw2 shot on Clara did not score');
    } finally {
      await closeSession(s, afterUrl);
    }
  }

  // 3. BEFORE PHONE 390x844 same-camera aim still
  if (want('before-phone') && beforeUrl) {
    console.log('\n=== 3. Before Phone (390x844) ===');
    const s = await makePage({ width: 390, height: 844, phone: true, tag: 'before-phone' });
    try {
      const info = await enterPlay(s.page, beforeUrl);
      await faceNpc(s.page, 'Clara', 10.5);
      await startDuelWithClara(s.page, true);
      await aimCameraAt(s.page, { key: 'npc:Clara' });
      const btn = await s.page.evaluate(() => {
        const r = document.querySelector('button.snow-throw-btn')?.getBoundingClientRect();
        return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
      });
      const cdp = await s.ctx.newCDPSession(s.page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: btn.x, y: btn.y, id: 1 }] });
      await sleep(450);
      await saveShot(s.page, '390x844-before-aim.jpg');
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      if (info.throw2 && !skipBeforeHit) {
        await waitFor(s.page, () => (window.__snow.activeDuel?.score?.self ?? 0) >= 1, 3500);
        await sleep(70);
        await saveShot(s.page, '390x844-before-hit.jpg');
      }
      await cdp.detach().catch(() => {});
    } finally {
      await closeSession(s, beforeUrl);
    }
  }

  // 4. AFTER PHONE 390x844 same-camera aim + drag-to-cancel + hit still + HUD overlap check
  if (want('after-phone')) {
    console.log('\n=== 4. After Phone (390x844) ===');
    const s = await makePage({ width: 390, height: 844, phone: true, tag: 'after-phone' });
    try {
      await enterPlay(s.page, afterUrl);
      // Canvas tap must NEVER throw
      const t0 = await s.page.evaluate(() => window.__t2qa.throws.filter((x) => x.self).length);
      await s.page.touchscreen.tap(195, 360);
      await sleep(400);
      const t1 = await s.page.evaluate(() => window.__t2qa.throws.filter((x) => x.self).length);

      await faceNpc(s.page, 'Clara', 10.5);
      await startDuelWithClara(s.page, true);
      await aimCameraAt(s.page, { key: 'npc:Clara' });

      const btn = await s.page.evaluate(() => {
        const r = document.querySelector('button.snow-throw-btn')?.getBoundingClientRect();
        return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
      });
      const cdp = await s.ctx.newCDPSession(s.page);

      // Hold THROW -> capture same-camera after-aim + measure Cancel × vs Throw/Scoop/Carry boxes!
      const carryBeforeCancel = await s.page.evaluate(() => window.__snow.carryCount);
      await aimCameraAt(s.page, { key: 'npc:Clara' });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: btn.x, y: btn.y, id: 1 }] });
      await sleep(340);
      const phoneAimBoxes = await s.page.evaluate(() => {
        const r = (sel) => {
          const el = document.querySelector(sel);
          if (!el || el.hidden) return null;
          const q = el.getBoundingClientRect();
          return q.width ? { l: +q.left.toFixed(1), r: +q.right.toFixed(1), t: +q.top.toFixed(1), b: +q.bottom.toFixed(1) } : null;
        };
        const st = window.__snow.getState();
        let arcDotsInsideRing = 0;
        const retEl = document.querySelector('.snow-t2-reticle');
        const arcMesh = window.__engine?.scene?.getObjectByName?.('snow:aim-arc');
        if (retEl && !retEl.hidden && arcMesh?.visible && arcMesh.count > 0) {
          const rr = retEl.getBoundingClientRect();
          const rx = rr.left + rr.width / 2;
          const ry = rr.top + rr.height / 2;
          const cam = window.__engine.camera;
          const m = arcMesh.matrixWorld.clone();
          const v = cam.position.clone();
          for (let i = 0; i < arcMesh.count; i++) {
            arcMesh.getMatrixAt(i, m);
            v.setFromMatrixPosition(m).project(cam);
            const px = (v.x * 0.5 + 0.5) * window.innerWidth;
            const py = (-v.y * 0.5 + 0.5) * window.innerHeight;
            if (Math.hypot(px - rx, py - ry) < 34) arcDotsInsideRing++;
          }
        }
        return {
          aimState: st.aimState,
          aimTargetName: st.aimTargetName,
          badge: document.querySelector('.snow-t2-ret-tag')?.textContent?.trim() || '',
          vfxCounts: st.vfxCounts,
          arcDotsInsideRing,
          cancel: r('.snow-t2-cancel'),
          throwBtn: r('button.snow-throw-btn'),
          scoopBtn: r('button.snow-scoop-btn'),
          carry: r('.snow-carry'),
          duelBar: r('.mmo-duel'),
        };
      });
      await saveShot(s.page, '390x844-after-aim.jpg');

      // Drag finger onto Cancel × and release -> must cancel with 0 snowballs spent!
      const cBox = phoneAimBoxes.cancel;
      if (!cBox) throw new Error('Phone touch Cancel × pill not visible while holding THROW');
      const cx = (cBox.l + cBox.r) / 2;
      const cy = (cBox.t + cBox.b) / 2;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx, y: cy, id: 1 }] });
      await sleep(120);
      const cancelHot = await s.page.evaluate(() => document.querySelector('.snow-t2-cancel')?.classList.contains('is-hot') || false);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(250);
      const carryAfterCancel = await s.page.evaluate(() => window.__snow.carryCount);

      // Now hold THROW again and release cleanly to score on Clara -> capture phone hit still + measure stagger boxes!
      await aimCameraAt(s.page, { key: 'npc:Clara' });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: btn.x, y: btn.y, id: 2 }] });
      await sleep(320);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      const phoneHit = await waitFor(s.page, () => (window.__snow.activeDuel?.score?.self ?? 0) >= 1, 3500);
      await sleep(70);
      const phoneHitBoxes = await s.page.evaluate(() => {
        const r = (sel) => {
          const el = document.querySelector(sel);
          if (!el || el.hidden) return null;
          const st = getComputedStyle(el);
          if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) return null;
          const q = el.getBoundingClientRect();
          return q.width ? { l: +q.left.toFixed(1), r: +q.right.toFixed(1), t: +q.top.toFixed(1), b: +q.bottom.toFixed(1), text: el.textContent.trim().slice(0, 40) } : null;
        };
        return {
          duelBar: r('.mmo-duel'),
          snowPop: r('.snow-pop.go'),
          oppTag: r('.mmo-duel-mark-t'),
          oppArrow: r('.mmo-duel-mark-a'),
          hitPop: r('.snow-t2-pop.is-duel'),
          splatPop: r('.snow-t2-pop.is-got'),
        };
      });
      await saveShot(s.page, '390x844-after-hit.jpg');
      await cdp.detach().catch(() => {});

      const overlap = (a, b) => !!(a && b && a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t);
      const cancelOverlaps = {
        throwBtn: overlap(phoneAimBoxes.cancel, phoneAimBoxes.throwBtn),
        scoopBtn: overlap(phoneAimBoxes.cancel, phoneAimBoxes.scoopBtn),
        carry: overlap(phoneAimBoxes.cancel, phoneAimBoxes.carry),
        duelBar: overlap(phoneAimBoxes.cancel, phoneAimBoxes.duelBar),
      };
      const phoneHitOverlaps = {
        toastVsDuelBar: overlap(phoneHitBoxes.snowPop, phoneHitBoxes.duelBar),
        toastVsOppTag: overlap(phoneHitBoxes.snowPop, phoneHitBoxes.oppTag),
        toastVsOppArrow: overlap(phoneHitBoxes.snowPop, phoneHitBoxes.oppArrow),
        hitPopVsOppTag: overlap(phoneHitBoxes.hitPop, phoneHitBoxes.oppTag),
        hitPopVsDuelBar: overlap(phoneHitBoxes.hitPop, phoneHitBoxes.duelBar),
        hitPopVsSplatPop: overlap(phoneHitBoxes.hitPop, phoneHitBoxes.splatPop),
      };
      summary.checks.afterPhone = {
        canvasTapThrows: t1 - t0,
        phoneAimBoxes,
        cancelOverlaps,
        cancelHot,
        cancelKeptSnowballs: carryBeforeCancel === carryAfterCancel,
        phoneHit: !!phoneHit,
        phoneHitBoxes,
        phoneHitOverlaps,
      };
      if (t1 !== t0) throw new Error('Phone canvas tap threw a snowball');
      if (phoneAimBoxes.arcDotsInsideRing > 0) throw new Error(`Phone subtle arc put ${phoneAimBoxes.arcDotsInsideRing} dot(s) inside Clara's open-center ring`);
      if (phoneAimBoxes.vfxCounts?.beacon !== 0 || phoneAimBoxes.vfxCounts?.mark !== 1) throw new Error(`Unexpected phone aim VFX counts: ${JSON.stringify(phoneAimBoxes.vfxCounts)}`);
      if (Object.values(cancelOverlaps).some(Boolean)) throw new Error(`Phone Cancel pill overlaps HUD: ${JSON.stringify(cancelOverlaps)}`);
      if (!phoneHitBoxes.duelBar || !phoneHitBoxes.snowPop || !phoneHitBoxes.oppTag || !phoneHitBoxes.hitPop) {
        throw new Error(`Missing required phone hit cue box for overlap verification: ${JSON.stringify(phoneHitBoxes)}`);
      }
      if (Object.values(phoneHitOverlaps).some(Boolean)) throw new Error(`Phone hit cues overlap: ${JSON.stringify(phoneHitOverlaps)} boxes=${JSON.stringify(phoneHitBoxes)}`);
      if (!cancelHot || carryBeforeCancel !== carryAfterCancel) throw new Error('Phone drag-to-Cancel failed');
      if (!phoneHit) throw new Error('Phone Throw2 shot on Clara did not score');
    } finally {
      await closeSession(s, afterUrl);
    }
  }

  // 5. STUDIO-GPU RECORDING 1: Full duel against Clara (clara-duel.mp4)
  if (want('clara-video')) {
    console.log('\n=== 5. Studio-GPU Video 1: Clara Duel (1280x720) ===');
    const s = await makePage({ width: 1280, height: 720, phone: false, tag: 'clara-video' });
    try {
      await enterPlay(s.page, afterUrl);
      await faceNpc(s.page, 'Clara', 11.0);
      const rec = startSingleRecorder(s.ctx, s.page, 'clara');
      await rec.ready;
      try {
        // Right-click Clara -> Duel (real user flow!)
        await s.page.evaluate(() => {
          const p = window.__mmo.people.get('npc:Clara');
          const pr = window.__mmo._.project(p.x, p.y + p.head, p.z);
          window.__mmo.menu.open(p, pr?.x ?? 640, pr?.y ?? 320);
        });
        await sleep(450);
        const duelRow = await s.page.evaluate(() => {
          const r = document.querySelector('.mmo-pmenu [data-row="duel"]')?.getBoundingClientRect();
          return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
        });
        await s.page.mouse.move(duelRow.x, duelRow.y, { steps: 6 });
        await s.page.mouse.click(duelRow.x, duelRow.y);
        await waitFor(s.page, () => !!window.__snow.activeDuel, 12000);
        await waitFor(s.page, () => (window.__snow.activeDuel?.countdown ?? 1) <= 0, 12000);
        await sleep(220);

        // Play out 3 smooth shots tracking Clara with mouse cursor + fastball tighten!
        for (let shotIdx = 0; shotIdx < 5; shotIdx++) {
          const active = await s.page.evaluate(() => !!window.__snow.activeDuel);
          if (!active) break;
          await aimCameraAt(s.page, { key: 'npc:Clara' });
          let pt = await projectChest(s.page, { key: 'npc:Clara' });
          if (!pt) continue;
          await s.page.mouse.move(pt.x, pt.y, { steps: 6 });
          await s.page.mouse.down({ button: 'left' });
          // Track Clara smoothly for 480 ms so arc, chest beacon, and fastball ring shine clearly
          const holdMs = shotIdx === 0 ? 520 : 380;
          const tStart = Date.now();
          while (Date.now() - tStart < holdMs) {
            pt = await projectChest(s.page, { key: 'npc:Clara' });
            if (pt) await s.page.mouse.move(pt.x, pt.y);
            await sleep(60);
          }
          await s.page.mouse.up({ button: 'left' });
          const scoreBefore = await s.page.evaluate(() => window.__snow.activeDuel?.score?.self ?? 0);
          await waitFor(s.page, (sc) => !window.__snow.activeDuel || (window.__snow.activeDuel?.score?.self ?? 0) > sc, 2600, scoreBefore);
          await sleep(650);
          // Re-scoop if carry ran out
          const carry = await s.page.evaluate(() => window.__snow.carryCount);
          if (carry < 1 && await s.page.evaluate(() => !!window.__snow.activeDuel)) {
            await s.page.evaluate(() => {
              const pl = window.__engine.player;
              const p = [...window.__snow.piles].filter((x) => x.stock > 0)
                .sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z))[0];
              if (p) window.__engine.ctx.teleport(p.x - 1.5, p.z, 0);
            });
            await s.page.keyboard.down('ControlLeft');
            await waitFor(s.page, () => window.__snow.carryCount >= 2 || !window.__snow.activeDuel, 4000);
            await s.page.keyboard.up('ControlLeft');
          }
        }
        // Let the authoritative win end card shine on screen!
        await waitFor(s.page, () => window.__t2qa.cards.length > 0, 5000);
        await sleep(1900);
      } finally {
        await rec.stop('clara-duel.mp4');
      }
      const claraResult = await s.page.evaluate(() => ({
        cards: window.__t2qa.cards,
        duels: window.__t2qa.duels,
        selfThrows: window.__t2qa.throws.filter((x) => x.self).length,
        selfHits: window.__t2qa.hits.filter((x) => x.selfThrow).length,
      }));
      summary.checks.claraDuelVideo = claraResult;
      if (!claraResult.cards.length) throw new Error('Clara duel video ended without end card');
    } finally {
      await closeSession(s, afterUrl);
    }
  }

  // 6. STUDIO-GPU RECORDING 2: Two real browsers online duel (two-browser-duel.mp4)
  if (want('two-browser-video')) {
    console.log('\n=== 6. Studio-GPU Video 2: Two Real Browsers Duel (side-by-side) ===');
    const sA = await makePage({ width: 960, height: 600, phone: false, tag: 'two-A' });
    const sB = await makePage({ width: 960, height: 600, phone: false, tag: 'two-B' });
    try {
      await Promise.all([enterPlay(sA.page, afterUrl), enterPlay(sB.page, afterUrl)]);

      // Stand 11.5 m apart on clear snowy Quad lawn (north of the central snow fort) facing each other
      await sA.page.evaluate(() => window.__engine.ctx.teleport(135.5, 506, 0));
      await sB.page.evaluate(() => window.__engine.ctx.teleport(147.0, 506, Math.PI));
      const idA = await sA.page.evaluate(() => window.__engine.net?.selfId);
      const idB = await sB.page.evaluate(() => window.__engine.net?.selfId);
      if (!idA || !idB) throw new Error(`Presence server not online (idA=${idA}, idB=${idB})`);
      const sawB = await waitFor(sA.page, (id) => !!window.__engine.net.players.get(id)?.hasPos, 15000, idB);
      const sawA = await waitFor(sB.page, (id) => !!window.__engine.net.players.get(id)?.hasPos, 15000, idA);
      if (!sawA || !sawB) throw new Error(`Two browsers never saw each other (sawA=${sawA}, sawB=${sawB})`);
      await sleep(800);
      await Promise.all([
        aimCameraAt(sA.page, { netId: idB }),
        aimCameraAt(sB.page, { netId: idA }),
      ]);
      await sleep(400);

      const rec = startDualRecorder(sA.ctx, sA.page, sB.ctx, sB.page, 'two-browser');
      await rec.ready;
      let tookHitStill = false;
      let twoHitSnap = null;
      try {
        // Browser A invites Browser B through the real person menu
        await sA.page.evaluate((id) => {
          const p = window.__mmo.people.get('player:' + id);
          const pr = window.__mmo._.project(p.x, p.y + p.head, p.z);
          window.__mmo.menu.open(p, pr?.x ?? 480, pr?.y ?? 260);
        }, idB);
        await waitFor(sA.page, () => !!document.querySelector('.mmo-pmenu [data-row="duel"]'), 5000);
        await sleep(300);
        const rowPt = await sA.page.evaluate(() => {
          const r = document.querySelector('.mmo-pmenu [data-row="duel"]').getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        });
        await sA.page.mouse.click(rowPt.x, rowPt.y);

        // Browser B receives real invite and accepts
        const gotInv = await waitFor(sB.page, () => !!document.querySelector('.mmo-invite .mmo-ok'), 10000);
        if (!gotInv) throw new Error('Browser B did not receive real duel invite');
        await sleep(500);
        const okPt = await sB.page.evaluate(() => {
          const r = document.querySelector('.mmo-invite .mmo-ok').getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        });
        await sB.page.mouse.click(okPt.x, okPt.y);

        // Wait for both browsers to enter duel and complete countdown
        const [dA, dB] = await Promise.all([
          waitFor(sA.page, () => !!window.__snow.activeDuel && window.__snow.activeDuel.countdown <= 0, 12000),
          waitFor(sB.page, () => !!window.__snow.activeDuel && window.__snow.activeDuel.countdown <= 0, 12000),
        ]);
        if (!dA || !dB) throw new Error('Two-browser duel did not finish countdown');
        await sleep(250);

        const throwAt = async (shooter, targetNetId, holdMs = 420) => {
          await aimCameraAt(shooter.page, { netId: targetNetId });
          const pt = await projectChest(shooter.page, { netId: targetNetId });
          if (!pt) return false;
          await shooter.page.mouse.move(pt.x, pt.y, { steps: 5 });
          await shooter.page.mouse.down({ button: 'left' });
          await sleep(holdMs);
          await shooter.page.mouse.up({ button: 'left' });
          return true;
        };

        // Sequence: A scores (1-0) -> B scores back (1-1) -> A scores (2-1) -> A wins (3-1)!
        const turns = [
          { shooter: sA, targetId: idB, expectKey: 'self', hold: 480, snapHit: true },
          { shooter: sB, targetId: idA, expectKey: 'self', hold: 450, snapHit: false },
          { shooter: sA, targetId: idB, expectKey: 'self', hold: 400, snapHit: false },
          { shooter: sA, targetId: idB, expectKey: 'self', hold: 380, snapHit: false },
        ];
        for (const turn of turns) {
          const active = await sA.page.evaluate(() => !!window.__snow.activeDuel);
          if (!active) break;
          const prevSc = await turn.shooter.page.evaluate(() => window.__snow.activeDuel?.score?.self ?? 0);
          await throwAt(turn.shooter, turn.targetId, turn.hold);
          const scored = await waitFor(
            turn.shooter.page,
            (sc) => !window.__snow.activeDuel || (window.__snow.activeDuel?.score?.self ?? 0) > sc,
            3000,
            prevSc,
          );
          if (turn.snapHit && scored && !tookHitStill) {
            // Wait until BOTH browsers have rendered the authoritative 1-0 / 0-1 hit frame, then snap synchronously!
            await waitFor(sB.page, () => (window.__snow.activeDuel?.score?.opponent ?? 0) >= 1, 1200);
            await sleep(45);
            twoHitSnap = await Promise.all([
              sA.page.evaluate(() => ({
                score: window.__snow.activeDuel?.score || null,
                pops: [...document.querySelectorAll('.snow-t2-pop')].map((el) => el.textContent.trim()),
                hitmark: document.querySelector('.snow-t2-hitmark')?.classList.contains('go') || false,
              })),
              sB.page.evaluate(() => ({
                score: window.__snow.activeDuel?.score || null,
                pops: [...document.querySelectorAll('.snow-t2-pop')].map((el) => el.textContent.trim()),
                frost: document.querySelector('.snow-t2-frost')?.classList.contains('go') || false,
              })),
            ]);
            await rec.captureSyncStill('two-browser-hit.jpg');
            tookHitStill = true;
          }
          await sleep(650);
        }

        // Wait for matching authoritative end cards on BOTH browsers
        await Promise.all([
          waitFor(sA.page, () => window.__t2qa.cards.length > 0, 6000),
          waitFor(sB.page, () => window.__t2qa.cards.length > 0, 6000),
        ]);
        await sleep(1900);
      } finally {
        await rec.stop('two-browser-duel.mp4');
      }

      const endA = sA.wsFrames.filter((f) => f.dir === 'rx' && f.msg?.t === 'snow_duel' && f.msg?.ev === 'end').at(-1)?.msg || null;
      const endB = sB.wsFrames.filter((f) => f.dir === 'rx' && f.msg?.t === 'snow_duel' && f.msg?.ev === 'end').at(-1)?.msg || null;
      const serverHitsA = sA.wsFrames.filter((f) => f.dir === 'rx' && f.msg?.t === 'snow_hit').length;
      const serverHitsB = sB.wsFrames.filter((f) => f.dir === 'rx' && f.msg?.t === 'snow_hit').length;
      const cardsA = await sA.page.evaluate(() => window.__t2qa.cards);
      const cardsB = await sB.page.evaluate(() => window.__t2qa.cards);
      summary.checks.twoBrowserDuel = {
        idA, idB, endA, endB, serverHitsA, serverHitsB, cardsA, cardsB,
        twoHitSnap,
        scoresAgree: !!(endA && endB && endA.me === endB.them && endA.them === endB.me),
      };
      if (!twoHitSnap || (twoHitSnap[0]?.score?.self ?? 0) < 1 || (twoHitSnap[1]?.score?.opponent ?? 0) < 1) {
        throw new Error(`two-browser-hit.jpg did not capture a live 1-0 / 0-1 hit frame: ${JSON.stringify(twoHitSnap)}`);
      }
      if (!endA || !endB || endA.me !== endB.them || endA.them !== endB.me) {
        throw new Error(`Two-browser authoritative end scores mismatch: A=${JSON.stringify(endA)}, B=${JSON.stringify(endB)}`);
      }
      if (!cardsA.length || !cardsB.length) throw new Error('Missing end card on one of the two browsers');
    } finally {
      await closeSession(sA, afterUrl);
      await closeSession(sB, afterUrl);
    }
  }
} finally {
  for (const ctx of [...openContexts]) {
    await ctx.close().catch(() => {});
  }
  await browser.close().catch(() => {});
}

const summaryPath = path.join(outDir, 'qa-summary.json');
fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + '\n');
console.log(`\nWrote ${summaryPath}`);

if (summary.errors.length || summary.outsideRequests.length) {
  console.error('Errors or outside requests detected:', { errors: summary.errors, outsideRequests: summary.outsideRequests });
  process.exit(1);
}
console.log('ALL THROW2 STUDIO-GPU QA CHECKS PASSED!');
