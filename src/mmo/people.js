// Who is under the pointer (MMO-API.md section 1). Providers return Person rows; pick() projects each row's aim
// point to the screen and returns the nearest one within PICK_PX. Pure: the projection and the player's position are
// passed in, so node --test can drive it without three.js.
export const PICK_PX = 44;
export const PICK_MAX_M = 120;

// presence players (real people and ambient players alike: the client cannot tell them apart and does not try)
export function playerRows(net, selfPos) {
  const rows = [];
  for (const p of net?.players?.values() || []) {
    if (!p || !p.hasPos || !Number.isFinite(p.x) || p.id === net.selfId) continue;
    const name = typeof p.name === 'string' && p.name ? p.name : 'Player';
    rows.push({
      key: 'player:' + p.id, kind: 'player', id: p.id, name, level: p.level ?? 1,
      x: p.x, y: p.y ?? 0, z: p.z, head: 1.2, simulated: null,
      blockKey: (typeof p.pid === 'string' && p.pid) ? p.pid : name, altKey: name, raw: p,
      d: selfPos ? Math.hypot(p.x - selfPos.x, p.z - selfPos.z) : 0,
    });
  }
  return rows;
}

// the campus characters (src/npc talkables): always simulated. Their tag y is head top + 0.4.
export function npcRows(talkables, selfPos) {
  const rows = [];
  for (const t of talkables || []) {
    if (!t || !Number.isFinite(t.x) || typeof t.name !== 'string') continue;
    rows.push({
      key: 'npc:' + t.name, kind: 'npc', id: t.name, name: t.name, role: t.role || '', level: t.level ?? 1,
      x: t.x, y: t.y - 2.1, z: t.z, head: 1.3, simulated: true, blockKey: 'npc:' + t.name, altKey: null, raw: t,
      d: selfPos ? Math.hypot(t.x - selfPos.x, t.z - selfPos.z) : 0,
    });
  }
  return rows;
}

export function createPeople({ selfPos, project }) {
  const providers = new Set();
  function list() {
    const me = selfPos();
    const out = [];
    for (const fn of providers) {
      let rows = [];
      try { rows = fn(me) || []; } catch (e) { console.error('[mmo] people provider', e); }
      for (const r of rows) {
        if (!r || typeof r.key !== 'string' || !Number.isFinite(r.x) || !Number.isFinite(r.z)) continue;
        r.d = Math.hypot(r.x - me.x, r.z - me.z);
        if (r.d <= PICK_MAX_M) out.push(r);
      }
    }
    return out.sort((a, b) => a.d - b.d);
  }
  return {
    register(fn) { providers.add(fn); return () => providers.delete(fn); },
    list,
    get(key) { return list().find((r) => r.key === key) || null; },
    // x, y: CSS pixels. project(x, y, z) -> { x, y, visible } in CSS pixels.
    pick(x, y, radius = PICK_PX) {
      let best = null, bd = radius;
      for (const r of list()) {
        const s = project(r.x, r.y + (r.head ?? 1.2), r.z);
        if (!s || !s.visible) continue;
        const d = Math.hypot(s.x - x, s.y - y);
        if (d < bd) { bd = d; best = r; }
      }
      return best;
    },
  };
}
