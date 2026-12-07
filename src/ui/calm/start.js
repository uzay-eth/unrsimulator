// Calm start screen: the live campus seen from above, one small panel (title, Play, Customize, one line), the place in
// view with one sourced sentence about it, the notices small in a corner.
// It decorates the existing title screen (src/ui/title.js) from outside: the existing title stays the owner of Play,
// Enter, H, the customiser and its modals. Nothing in title.js changes; this file hides its column until Customize.
// The camera uses the engine's own fixed-camera seam (engine.follow.fixed, as photo mode and screenshots do) and
// shadows engine.titleCamera on the instance while the tour runs; both are put back before the game starts.
import { h, creditInfo, externalLink } from '../util.js';
import { GITHUB_REPO_URL } from '../../../shared/links.js';
import { FACTS } from './facts.js';
import { TITLE_PLAY, TITLE_HELP, TITLE_ABOUT } from './title-links.js';
import { TOUR, tourStops, tourAt, tourPose } from './tour.js';

// existing sentences, reused (title.js brand line, title.js links)
const LINE = 'Walk, run and fly a broom around a stylised University of Nevada, Reno.';
const T_PLAY = 'Play', T_CUSTOMIZE = 'Customize', T_DONE = 'Done';
const T_HELP = 'Controls and help', T_ABOUT = 'About this project';

export function createStart(engine, api, uiRoot) {
  let titleEl = null, built = false, running = false, customizing = false, time = 0, shown = -1;
  let stops = [], fixed = null;
  const reduced = (() => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } })();
  const still = () => engine.quality === 'low' || reduced; // the low tier (phones) and reduced motion: one still view
  const narrow = () => innerWidth < 700 && innerWidth < innerHeight;
  const ground = (x, z) => { try { const y = engine.ctx.heightAt(x, z); return Number.isFinite(y) ? y : 0; } catch { return 0; } };

  // ---- DOM (inside the existing .ui-title, so it fades out with it when Play is pressed)
  const dim = h('div', 'calm-dim');
  const panel = h('div', 'calm-start'); panel.setAttribute('role', 'group'); panel.setAttribute('aria-label', api.title);
  const name = h('h1', 'calm-name', api.title);
  const play = h('button', 'calm-btn calm-btn-main', T_PLAY); play.type = 'button';
  const cust = h('button', 'calm-btn', T_CUSTOMIZE); cust.type = 'button';
  
  const fact = h('div', 'calm-fact'); fact.setAttribute('aria-live', 'polite');
  const factPlace = h('div', 'calm-fact-place'); const factText = h('div', 'calm-fact-text');
  fact.append(factPlace, factText);

  const info = creditInfo(api);
  const notes = h('div', 'calm-notes');
  const links = h('div', 'calm-links');
  const helpLink = h('button', 'calm-link', T_HELP); helpLink.type = 'button';
  const aboutLink = h('button', 'calm-link', T_ABOUT); aboutLink.type = 'button';
  const githubLink = externalLink('Open source on GitHub', GITHUB_REPO_URL, 'calm-link calm-link-oss');
  links.append(helpLink, aboutLink, githubLink);
  notes.append(h('div', 'calm-note', info.disclaimer), h('div', 'calm-note', info.credits.join(' · ')));
  panel.append(name, play, cust, h('p', 'calm-line', LINE), links);

  const done = h('button', 'calm-btn calm-done', T_DONE); done.type = 'button';

  const click = (sel) => { const b = titleEl && titleEl.querySelector(sel); if (b) b.click(); };
  play.addEventListener('click', () => click(TITLE_PLAY)); // the title's own Play: look, onPlay, fade-out
  helpLink.addEventListener('click', () => { click(TITLE_HELP); helpLink.blur(); });
  aboutLink.addEventListener('click', () => { click(TITLE_ABOUT); aboutLink.blur(); });
  cust.addEventListener('click', () => setCustomizing(true));
  done.addEventListener('click', () => setCustomizing(false));
  window.addEventListener('keydown', (e) => {
    if (!customizing || e.key !== 'Escape' || !titleEl || titleEl.hidden) return;
    if (titleEl.classList.contains('onb-creating')) return;
    if (titleEl.querySelector('.modal:not([hidden])')) return; // the title's own help/about close first
    e.preventDefault(); e.stopPropagation(); setCustomizing(false);
  }, true);

  function build() {
    if (built) return true;
    titleEl = uiRoot.querySelector('.ui-title');
    if (!titleEl) return false;
    built = true;
    titleEl.classList.add('calm-title');
    titleEl.prepend(dim);
    titleEl.append(panel, fact, notes, done);
    api.mountCalmYearDoors?.(panel, play); // @first-year
    stops = tourStops(FACTS, api.places && api.places.length ? api.places : (api.world && api.world.places) || []);
    if (still() && stops.length) stops = [stops[0]];
    return true;
  }

  function setCustomizing(v) {
    customizing = !!v;
    titleEl?.classList.toggle('calm-cust', customizing);
    // the avatar close-up is the engine's own title camera: hand it back while the player picks a look
    if (customizing) release(); else take();
    api._onCustomizeToggle?.(customizing);
    (customizing ? done : play).focus?.({ preventScroll: true });
  }

  // ---- camera
  function take() {
    if (!stops.length || running) return;
    running = true;
    fixed = fixed || { pos: engine.camera.position.clone(), look: engine.camera.position.clone() };
    engine.titleCamera = (dt) => step(dt); // own property shadows the prototype method; deleted in release()
    step(0);
  }
  function release() {
    if (!running) return;
    running = false;
    delete engine.titleCamera;
    if (engine.follow && engine.follow.fixed === fixed) engine.follow.fixed = null;
    if (engine.follow) engine.follow.inited = false;
    dim.style.opacity = '0';
  }
  function step(dt) {
    if (!running) return;
    if (!still()) time += dt;
    const at = tourAt(stops.length, time);
    const s = stops[at.i];
    const pose = tourPose(s, at.local, ground, { narrow: narrow(), still: still() });
    fixed.pos.set(pose.pos[0], pose.pos[1], pose.pos[2]);
    fixed.look.set(pose.look[0], pose.look[1], pose.look[2]);
    engine.follow.fixed = fixed;
    engine.camera.position.copy(fixed.pos);
    engine.camera.lookAt(fixed.look);
    dim.style.opacity = at.dim.toFixed(3);
    if (at.i !== shown) { shown = at.i; factPlace.textContent = s.name; factText.textContent = s.text; }
    fact.style.opacity = (1 - at.dim).toFixed(3);
  }

  return {
    show() {
      if (!build()) return;
      customizing = false; titleEl.classList.remove('calm-cust');
      take();
      setTimeout(() => { if (!customizing) try { play.focus({ preventScroll: true }); } catch { /* ignore */ } }, 80);
    },
    stop() { customizing = false; titleEl?.classList.remove('calm-cust'); release(); },
    setCustomizing,
    get panel() { return panel; },
    get running() { return running; },
    get stops() { return stops; },
    get place() { return shown >= 0 && stops[shown] ? stops[shown].name : null; },
    skipTo(i) { if (stops.length) { time = (((i % stops.length) + stops.length) % stops.length) * TOUR.dwell + TOUR.fade + 0.5; } }, // stills and tests
  };
}
