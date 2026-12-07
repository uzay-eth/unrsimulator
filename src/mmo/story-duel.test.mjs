// A snowball duel with a story NPC is a button on their dialogue, not a person menu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

class El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.className = '';
    this.children = [];
    this.parent = null;
    this.hidden = false;
    this.attrs = {};
    this.listeners = {};
    this.style = {};
    this._text = '';
    this.classList = {
      add: (...c) => { this.className = [...new Set(`${this.className} ${c.join(' ')}`.split(/\s+/).filter(Boolean))].join(' '); },
      remove: (...c) => { const s = new Set(this.className.split(/\s+/)); for (const x of c) s.delete(x); this.className = [...s].filter(Boolean).join(' '); },
      contains: (c) => this.className.split(/\s+/).includes(c),
    };
  }
  get offsetWidth() { return 10; }
  append(...xs) { for (const x of xs) { if (x == null) continue; x.parent = this; this.children.push(x); } }
  appendChild(x) { this.append(x); return x; }
  insertBefore(node, before) {
    node.parent = this;
    const i = this.children.indexOf(before);
    this.children.splice(i < 0 ? this.children.length : i, 0, node);
  }
  remove() {
    const p = this.parent;
    if (!p) return;
    const i = p.children.indexOf(this);
    if (i >= 0) p.children.splice(i, 1);
    this.parent = null;
  }
  set textContent(v) { this._text = String(v ?? ''); this.children = []; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  set innerHTML(v) { this._html = v; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  dispatch(t) {
    const e = { type: t, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { e.stopped = true; } };
    for (const f of this.listeners[t] || []) f(e);
    return e;
  }
  all(cls) {
    const out = [];
    const walk = (n) => { for (const c of n.children) { if (String(c.className || '').split(/\s+/).includes(cls)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
}

globalThis.document = { createElement: (t) => new El(t) };
const { createDialogue } = await import('../ui/dialogue.js');
const { storyPersonKey, withStoryDuel } = await import('./guide/npc-talk.js');

test('the dialogue card shows Snowball duel and the button does not turn the page', () => {
  const dlg = createDialogue({ isMobile: false, getPlayer: () => ({ x: 1, z: 2, mode: 'walk' }) }, {});
  const root = dlg.els[0];
  let ran = 0;
  dlg.open({ id: 'Clara', name: 'Clara', lines: ['Hello.', 'Again.'], action: { label: 'Snowball duel', run: () => { ran += 1; } } });
  const btn = root.all('dlg-duel')[0];
  assert.equal(btn?.textContent, 'Snowball duel');
  btn.dispatch('click');
  assert.equal(ran, 1);
  assert.equal(root.all('dlg-text')[0].textContent, 'Hello.');
  dlg.open({ id: 'Hector', name: 'Hector', lines: ['Hi.'] });
  assert.equal(root.all('dlg-duel').length, 0);
});

test('E and the Talk button find Clara by name, so her landmark id still gets Snowball duel', () => {
  const clara = { key: 'npc:Clara', kind: 'npc', name: 'Clara' };
  const people = new Map([[clara.key, clara]]);
  const record = { id: 'morrill-tour-guide', name: 'Clara', role: 'Tour guide', lines: ['Welcome.'] };
  assert.equal(storyPersonKey(record), 'npc:Clara');
  assert.equal(people.get('npc:' + record.id), undefined);
  let started = null;
  const shown = withStoryDuel(record, people.get(storyPersonKey(record)), (p) => { started = p; });
  const dlg = createDialogue({ isMobile: true, getPlayer: () => ({ x: 0, z: 0, mode: 'walk' }) }, {});
  dlg.open(shown);
  const btn = dlg.els[0].all('dlg-duel')[0];
  assert.equal(btn?.textContent, 'Snowball duel');
  btn.dispatch('click');
  assert.equal(started, clara);
  assert.equal(dlg.els[0].all('dlg-text')[0].textContent, 'Welcome.');
});

test('a story NPC duel is the dialogue button, and a held Space does not jump', () => {
  const mmo = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(mmo, /storyPersonKey\(npc\)/);
  assert.doesNotMatch(mmo, /npc:' \+ \(npc\.id \|\| npc\.name\)/);
  assert.match(mmo, /snowDuelAvailable\(api, person\)/);
  assert.match(mmo, /beginDuel\(p\)/);
  assert.match(mmo, /rightClickPlan\(p\) === 'camera'/);
  const hud = readFileSync(new URL('../ui/hud.js', import.meta.url), 'utf8');
  const start = hud.indexOf('// Capture: an open dialogue');
  const first = hud.indexOf('window.addEventListener', start);
  const second = hud.indexOf('window.addEventListener', first + 1);
  const block = hud.slice(start, second);
  assert.match(block, /if \(!e\.repeat\) dlg\.advance\(\)/);
  assert.doesNotMatch(block, /e\.repeat \|\|/);
});
