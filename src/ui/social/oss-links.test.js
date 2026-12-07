// Unit tests for the single public GitHub repo URL constant (shared/links.js),
// safe externalLink() behavior, and all three in-game render points:
//   1) Title / sign-in screens (src/ui/title.js + src/ui/calm/start.js)
//   2) About dialog (src/ui/about.js)
//   3) Esc menu (src/mmo/menu-esc.js + src/mmo/index.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { El, setup } from './fakedom.js';
import { GITHUB_REPO_URL, GITHUB_REPO_LABEL } from '../../../shared/links.js';
import { TITLE_ABOUT, TITLE_HELP } from '../calm/title-links.js';
import { escMenuItems, buildEscSystemRow } from '../../mmo/menu-esc.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function withFakeDom(fn) {
  return async () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevMatchMedia = globalThis.matchMedia;
    const prevAdd = globalThis.addEventListener;
    const winListeners = {};
    try {
      const ctx = setup({ features: { auth: true, chat: true, pm: true, stream: true, openSignup: true } });
      // Extend El prototype instances via createElement helper for dataset/querySelector/prepend
      const origCreate = globalThis.document.createElement;
      const enhance = (el) => {
        el.dataset = {};
        el.closest = (sel) => {
          let cur = el;
          while (cur) {
            if (cur.classList && sel.startsWith('.') && sel.slice(1).split('.').every((c) => cur.classList.contains(c))) return cur;
            cur = cur.parent;
          }
          return null;
        };
        el.replaceChildren = (...xs) => { el.children = []; el._text = ''; el.append(...xs); };
        el.prepend = (...xs) => {
          const ns = xs.map((x) => (typeof x === 'string' ? Object.assign(new El('#text'), { _text: x }) : x));
          for (const n of ns) n.parent = el;
          el.children.unshift(...ns);
        };
        el.querySelector = (sel) => el.querySelectorAll(sel)[0] || null;
        el.querySelectorAll = (sel) => {
          const out = [];
          const match = (n) => {
            if (!n || !n.classList) return false;
            if (sel === '.modal:not([hidden])') return n.classList.contains('modal') && !n.hidden;
            if (sel === TITLE_ABOUT) return n.classList.contains('title-about') && !n.classList.contains('title-help');
            if (sel === TITLE_HELP) return n.classList.contains('title-help');
            if (sel.startsWith('.')) return sel.slice(1).split('.').every((c) => n.classList.contains(c));
            return n.tagName === sel.toUpperCase();
          };
          const walk = (n) => {
            for (const c of n.children || []) {
              if (match(c)) out.push(c);
              walk(c);
            }
          };
          walk(el);
          return out;
        };
        return el;
      };
      globalThis.document.createElement = (t) => enhance(origCreate(t));
      globalThis.document.createTextNode = (t) => Object.assign(new El('#text'), { _text: String(t) });
      globalThis.window.addEventListener = (t, f) => { (winListeners[t] ||= []).push(f); };
      globalThis.window.removeEventListener = () => {};
      globalThis.window.dispatchKey = (extra) => {
        const e = {
          type: 'keydown',
          preventDefault() { this.defaultPrevented = true; },
          stopPropagation() { this.stopped = true; },
          stopImmediatePropagation() { this.stoppedImmediate = true; },
          ...extra,
        };
        for (const f of winListeners.keydown || []) f(e);
        return e;
      };
      globalThis.matchMedia = () => ({ matches: true });
      ctx.api.title = 'UNR Simulator';
      ctx.api.lookOptions = { skin: [0xf1c27d], hair: [0x2c1b18], top: [0x003366], bottom: [0x222222], shoes: [0x111111] };
      await fn(ctx);
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.matchMedia = prevMatchMedia;
      globalThis.addEventListener = prevAdd;
    }
  };
}

function assertSafeExternalLink(a) {
  assert.equal(a.tagName, 'A');
  assert.equal(a.href, GITHUB_REPO_URL);
  assert.equal(a.target, '_blank');
  assert.equal(a.rel, 'noopener noreferrer');
  const url = new URL(a.href);
  assert.equal(url.protocol, 'https:');
  assert.equal(url.search, '');
  assert.equal(url.hash, '');
}

test('shared/links.js defines a single clean HTTPS repo constant with no tracking params and no duplicate URL literals in src/', () => {
  assert.equal(GITHUB_REPO_URL, 'https://github.com/uzay-eth/unrsimulator');
  assert.equal(GITHUB_REPO_LABEL, 'github.com/uzay-eth/unrsimulator');
  const u = new URL(GITHUB_REPO_URL);
  assert.equal(u.protocol, 'https:');
  assert.equal(u.search, '', 'no query/tracking parameters');
  assert.equal(u.hash, '', 'no hash fragment');

  // Verify no production file under src/ hardcodes the repository URL outside shared/links.js
  const hits = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (/\.(js|mjs|css)$/.test(ent.name) && !/\.test\./.test(ent.name)) {
        const text = fs.readFileSync(full, 'utf8');
        if (text.includes('github.com/uzay-eth/unrsimulator')) hits.push(path.relative(ROOT, full));
      }
    }
  };
  walk(path.join(ROOT, 'src'));
  assert.deepEqual(hits, [], 'all UI references must import GITHUB_REPO_URL from shared/links.js');
});

test('externalLink() stops pointer/click propagation, blurs on click, never blocks native navigation or game keys', withFakeDom(async () => {
  const { externalLink } = await import('../util.js');
  const a = externalLink('Open source on GitHub', GITHUB_REPO_URL, 'test-link');
  assertSafeExternalLink(a);
  assert.equal(a.textContent, 'Open source on GitHub');

  a.focus();
  assert.equal(globalThis.document.activeElement, a);
  for (const ev of ['pointerdown', 'pointerup', 'mousedown', 'click']) {
    const res = a.dispatch(ev);
    assert.equal(res.stopped, true, `${ev} must stopPropagation so in-game click/move never fires`);
    assert.ok(!res.e.defaultPrevented, `${ev} must not preventDefault so browser opens link`);
  }
  assert.equal(globalThis.document.activeElement, null, 'click blurs link so focus does not linger');

  for (const code of ['Escape', 'Enter', 'KeyW', 'KeyA', 'KeyS', 'KeyD']) {
    const res = a.dispatch('keydown', { code, key: code });
    assert.equal(res.stopped, false, `link must not swallow ${code} keydown`);
    assert.ok(!res.e.defaultPrevented, `link must not preventDefault on ${code}`);
  }
}));

test('Render point 1a: title / sign-in screen renders "Open source on GitHub" footer link and does not hijack Enter when focused', withFakeDom(async (ctx) => {
  const { createTitle } = await import('../title.js');
  let playCount = 0;
  const title = createTitle(ctx.api, { onPlay: () => { playCount++; } });
  title.show();

  const footer = title.el.all('title-links')[0];
  assert.ok(footer, '.title-links footer exists');
  const ossLinks = footer.all('title-oss');
  assert.equal(ossLinks.length, 1);
  const link = ossLinks[0];
  assert.equal(link.textContent, 'Open source on GitHub');
  assertSafeExternalLink(link);
  assert.equal(link.classList.contains('title-about'), false, 'must not collide with TITLE_ABOUT selector');
  assert.equal(title.el.querySelector(TITLE_ABOUT)?.textContent, 'About this project');

  // Pressing Enter while the GitHub link is focused must let the link activate natively, NOT start the game
  const enterOnLink = globalThis.window.dispatchKey({ key: 'Enter', target: link });
  assert.equal(playCount, 0, 'Enter on focused GitHub link must not trigger onPlay');
  assert.ok(!enterOnLink.defaultPrevented, 'Enter on focused GitHub link must not preventDefault');

  // Pressing Enter on the Play button still starts the game
  const playBtn = title.el.all('btn-play')[0];
  globalThis.window.dispatchKey({ key: 'Enter', target: playBtn });
  assert.equal(playCount, 1, 'Enter on Play still starts the game');

  title.forceHide();
}));

test('Render point 1b: Calm start screen renders "Open source on GitHub" in .calm-links beside Help and About', withFakeDom(async (ctx) => {
  const { createTitle } = await import('../title.js');
  const { createStart } = await import('../calm/start.js');
  const uiRoot = globalThis.document.createElement('div');
  const title = createTitle(ctx.api, { onPlay() {} });
  uiRoot.append(title.el);

  const engine = {
    quality: 'low',
    camera: { position: { clone: () => ({ set() {}, copy() {} }), copy() {} }, lookAt() {} },
    follow: { fixed: null, inited: false },
    ctx: { heightAt: () => 0 },
  };
  const start = createStart(engine, ctx.api, uiRoot);
  start.show();

  const linksRow = start.panel.all('calm-links')[0];
  assert.ok(linksRow, '.calm-links exists on Calm start screen');
  const ossLinks = linksRow.all('calm-link-oss');
  assert.equal(ossLinks.length, 1);
  assert.equal(ossLinks[0].textContent, 'Open source on GitHub');
  assertSafeExternalLink(ossLinks[0]);
  assert.deepEqual(
    linksRow.children.map((c) => c.textContent),
    ['Controls and help', 'About this project', 'Open source on GitHub'],
  );

  start.stop();
  title.forceHide();
}));

test('Render point 2: About dialog renders MIT open-source line with clickable link', withFakeDom(async (ctx) => {
  const { createAboutModal } = await import('../about.js');
  let closed = 0;
  const modal = createAboutModal(ctx.api, () => { closed++; }, {
    loadTexts: async () => ({ terms: '', privacy: '' }),
  });
  modal.open();
  const opensAfterOpen = closed;

  const p = modal.body.all('about-oss')[0];
  assert.ok(p, '.about-oss paragraph exists in About modal');
  assert.equal(
    p.textContent,
    `UNR Simulator is open source (MIT). Code, issues and contributions: ${GITHUB_REPO_LABEL}`,
  );
  const a = p.all('about-link')[0];
  assert.ok(a, 'clickable anchor inside About open-source line');
  assert.equal(a.textContent, GITHUB_REPO_LABEL);
  assertSafeExternalLink(a);

  const clickRes = a.dispatch('click');
  assert.equal(clickRes.stopped, true);
  assert.ok(!clickRes.e.defaultPrevented);
  assert.equal(modal.isOpen, true, 'clicking About GitHub link does not close modal');
  assert.equal(closed, opensAfterOpen);
}));

test('Render point 3: Esc menu includes and renders "Source code (GitHub)" as a safe external link', withFakeDom(async () => {
  const { h, externalLink } = await import('../util.js');
  const items = escMenuItems({ hasBag: true, hasMap: true, hasAllTools: true });
  const src = items.find((x) => x.id === 'source');
  assert.ok(src, 'Esc menu items include source');
  assert.equal(src.label, 'Source code (GitHub)');
  assert.equal(src.group, 'system');
  assert.equal(src.href, GITHUB_REPO_URL);
  assert.ok(items.indexOf(src) < items.findIndex((x) => x.id === 'leave'), 'source sits before Back to the start screen');

  const rowEl = buildEscSystemRow(src, {
    run: {},
    btn: () => { throw new Error('href item must render as <a>, not <button>'); },
    h,
    externalLink,
  });
  assertSafeExternalLink(rowEl);
  assert.equal(rowEl.textContent, 'Source code (GitHub)');
  assert.equal(rowEl.dataset.item, 'source');
  assert.ok(rowEl.classList.contains('mmo-sysbtn'));
  assert.ok(rowEl.classList.contains('mmo-syslink'));

  // Clicking stops propagation without preventing native navigation
  const clickRes = rowEl.dispatch('click');
  assert.equal(clickRes.stopped, true);
  assert.ok(!clickRes.e.defaultPrevented);
  const pdRes = rowEl.dispatch('pointerdown');
  assert.equal(pdRes.stopped, true);
}));
