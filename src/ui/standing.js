// Standing panel (reached from the bag): season name and the times, the rule in plain words, the top list, your own row.
// The server decides everything; the list holds signed-in accounts only. SEASON_TEXT is shown verbatim when the server sends one,
// and nothing else is ever written here about what the season is for.
import { h } from './util.js';
import { createModal } from './modal.js';
import { huntOf, seasonOf, seasonTimes, seasonName, ruleText, fmtDate, toMs, signinAvailable, signedIn } from './huntutil.js';

const REFRESH_MS = 30000;

export function createStanding(api, { onChange, onSignIn }) {
  const modal = createModal('Standing', 'modal-standing', onChange);
  const b = modal.body;
  const head = h('div', 'st-head');
  const nameEl = h('h3', 'st-name'), timeEl = h('div', 'st-time'), dateEl = h('div', 'st-date'), ruleEl = h('div', 'st-rule'), textEl = h('p', 'st-text');
  head.append(nameEl, timeEl, dateEl, ruleEl, textEl);
  const list = h('div', 'st-list'); list.setAttribute('role', 'table'); list.setAttribute('aria-label', 'Standing');
  const note = h('div', 'st-note'); note.setAttribute('role', 'status');
  const foot = h('div', 'st-foot');
  const refreshBtn = h('button', 'btn btn-sm btn-ghost', 'Refresh'); refreshBtn.type = 'button';
  const signBtn = h('button', 'btn btn-sm btn-primary', 'Sign in'); signBtn.type = 'button'; signBtn.hidden = true;
  signBtn.addEventListener('click', () => { if (onSignIn) onSignIn(); });
  foot.append(signBtn, refreshBtn);
  b.append(head, note, list, foot);

  let data = null, status = 'idle', timer = 0, token = 0;

  function row(cls, rank, name, points, sets, extra) {
    const r = h('div', 'st-row ' + cls); r.setAttribute('role', 'row');
    r.append(h('span', 'st-rank', rank == null ? '' : String(rank)), h('span', 'st-who', name == null ? '' : String(name)), h('span', 'st-pts', points == null ? '' : String(points)), h('span', 'st-sets', sets == null ? '' : String(sets)));
    if (extra) r.title = extra;
    return r;
  }

  function render() {
    const season = (data && data.season) || seasonOf(api);
    const hu = huntOf(api);
    const t = seasonTimes(season);
    // ---- head
    const has = !!season;
    head.hidden = !has;
    if (has) {
      nameEl.textContent = seasonName(season);
      timeEl.textContent = t.line; timeEl.hidden = !t.line;
      const end = toMs(season.end), start = toMs(season.start);
      dateEl.textContent = t.state === 'before' && start != null ? 'Starts ' + fmtDate(start) : end != null ? (t.state === 'after' ? 'Ended ' : 'Ends ') + fmtDate(end) : '';
      dateEl.hidden = !dateEl.textContent;
      ruleEl.textContent = ruleText(season.rule); ruleEl.hidden = !ruleEl.textContent;
      const tx = typeof season.text === 'string' ? season.text.trim() : ''; // verbatim, only when the server sends it
      textEl.textContent = tx; textEl.hidden = !tx;
    }
    // ---- list and notes
    list.textContent = ''; note.textContent = ''; note.hidden = true; signBtn.hidden = true;
    const showNote = (txt) => { note.textContent = txt; note.hidden = false; };
    if (!hu) { showNote('Nothing to show yet.'); list.hidden = true; return; }
    if (status === 'loading' && !data) { showNote('Loading…'); list.hidden = true; return; }
    if (status === 'error' && !data) { showNote('The standing could not be loaded. Try again in a moment.'); list.hidden = true; return; }
    if (!has) { showNote('No season is running right now.'); list.hidden = true; return; }
    const top = data && Array.isArray(data.top) ? data.top : [];
    const me = data && data.me ? data.me : null;
    list.hidden = false;
    if (!top.length) showNote(t.state === 'before' ? 'The list opens when the season starts.' : 'Nobody is listed yet.');
    else {
      list.append(row('st-th', '#', 'Name', 'Points', 'Sets'));
      for (const e of top) {
        const mine = !!me && String(e.name) === String(me.name) && (e.rank === me.rank || e.rank == null);
        const r = row('st-entry' + (mine ? ' is-me' : ''), e.rank ?? '–' /* unranked under the first rule */, e.name, e.points, e.complete ? 'All' : e.sets, e.at && season && season.rule === 'first' ? 'Reached ' + fmtDate(toMs(e.at)) : '');
        if (mine) r.querySelector('.st-who').append(h('span', 'st-you', 'You'));
        list.append(r);
      }
    }
    // ---- your own row (outside the top list), or why there is none
    // a signed-in account with no points this season has no rank: say so instead of a blank row (review, Neon F11)
    if (me && me.rank != null && Number(me.points) > 0) {
      const inTop = top.some((e) => e.rank === me.rank && String(e.name) === String(me.name));
      if (!inTop) { if (top.length) list.append(h('div', 'st-gap', '· · ·')); else list.append(row('st-th', '#', 'Name', 'Points', 'Sets')); const r = row('st-entry is-me', me.rank, me.name, me.points, me.complete ? 'All' : me.sets); r.querySelector('.st-who').append(h('span', 'st-you', 'You')); list.append(r); }
    } else if (!signedIn(api)) {
      if (signinAvailable(api)) { const m = h('div', 'st-guest', 'Sign in to appear in the standing'); list.append(m); signBtn.hidden = !onSignIn; }
      // sign-in off: a guest sees only the neutral list (or its empty state)
    } else if (me && Number(me.points) > 0) {
      // points but no rank: under "first to find everything" only finished players are ranked (Codex re-review)
      list.append(h('div', 'st-guest', `You have ${Number(me.points)} points. You get a place in the list once you have found everything.`));
    } else {
      list.append(h('div', 'st-guest', 'You have no points in this season yet.'));
    }
    if (!list.children.length) list.hidden = true;
  }

  function load() {
    const hu = huntOf(api);
    if (!hu || typeof hu.standing !== 'function') { data = null; status = 'idle'; render(); return; }
    const my = ++token;
    if (!data) { status = 'loading'; render(); }
    let p;
    try { p = hu.standing(); } catch { p = null; }
    Promise.resolve(p).then((res) => {
      if (my !== token) return;
      // null = no answer (timeout, hunt off): keep what we had, else say so
      if (res && typeof res === 'object') { status = 'ok'; data = res; } else if (!data) status = 'error';
      render();
    }).catch(() => { if (my !== token) return; status = 'error'; render(); });
  }
  refreshBtn.addEventListener('click', () => { load(); refreshBtn.blur(); });

  return {
    el: modal.el,
    get isOpen() { return modal.isOpen; },
    open() { status = 'idle'; render(); modal.open(); load(); clearInterval(timer); timer = setInterval(() => { if (modal.isOpen) load(); else clearInterval(timer); }, REFRESH_MS); },
    close() { modal.close(); clearInterval(timer); },
    /** a 'standing' event from api.hunt: the payload is the new standing */
    onStanding(res) { if (!modal.isOpen) return; if (res && typeof res === 'object') { status = 'ok'; data = res; } render(); },
    refresh() { if (modal.isOpen) render(); },
  };
}
