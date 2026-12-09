// ECON player market server (design: docs/designs/econ-books-market.md sections 7, 8.1, 8.2, 9, 12; the messages:
// section 9). Attached by server/econ/index.js when ECON_MARKET is `1` or `readonly`; with it unset (or `0`) nothing
// here runs and econ_mkt_* frames fall through to server/econ/index.js's `bad_args` answer, as before.
//
// Messages: econ_mkt_query / econ_mkt_mine / econ_mkt_history (reads, 2/s per holder, burst 4) and econ_mkt_list /
// econ_mkt_buy / econ_mkt_cancel (actions, sharing index.js's 6/s burst-12 bucket per holder). Every action runs through
// store.withRequest, so a resent `req` returns the stored result and a refusal stores nothing.
//
// Modes: `on`; `readonly` (browse, mine, history and cancel only; list and buy answer market_readonly). index.js's flag
// (econ api.marketReadonly, with api.marketReadonlyBy) and the admin's `econ market readonly` (econ_meta market_mode)
// also force readonly. A flag an invariant scan raised clears at index.js's next clean scan; a hold a refused reconcile raised
// clears only at a sweep after an admin runs `econ market on` again (econ_meta market_mode_seq above the value index.js read
// when it raised the hold) with clean invariants (index.js's refreshReadonly, called by each sweep); the admin's own readonly
// stays until the admin sets `on`.
//
// Blocks and bans come from chat's store (opts.chatStore or hub.chat._internals.store): q.blockList / q.blockHas and
// activeSanction('ban', pid). No chat store: no filter and no ban sweep. A chat store whose check throws hides the row
// (fail closed). A sweep every 60 s (and once at start-up, after index.js's reconcile and invariant check) expires due
// listings and removes the open listings of banned sellers.
import { levelOfXp, renoDayKey } from '../../shared/academics.js';
import { MARKET, MARKET_PLACE, validMarketKinds, validReq } from '../../shared/econ.js';
import { bool } from '../core/config.js';
import { Bucket } from '../core/ratelimit.js';

export const READ_RATE = 2;
export const READ_BURST = 4;
export const SWEEP_MS = 60_000;
const DAY_MS = 86_400_000;
const RESULT_EXTRAS = ['place', 'reason', 'unit', 'qtyLeft', 'min', 'max'];

/** ECON_MARKET -> 'off' | 'on' | 'readonly'. */
export function marketSwitch(env = process.env) {
  const v = String(env?.ECON_MARKET ?? '').trim().toLowerCase();
  if (v === 'readonly') return 'readonly';
  return bool(v, false) ? 'on' : 'off';
}

const fail = (code, extra) => (extra ? { ok: false, code, ...extra } : { ok: false, code });
const reqOf = (msg) => (typeof msg?.req === 'string' && msg.req.length <= 32 ? msg.req : null);
const optStr = (v) => (v === undefined || v === null ? null : v);

/**
 * attachMarket(deps) -> market api, or null when the switch is off.
 * deps: { env, store, yearStore, year, hub, now, log, send, canStudy, atMarket(conn) -> { ok, code? }, pushState,
 *         takeAction(holderId, t),
 *         broadcastCfg(), econApi() (index.js's api: marketReadonly), chatStore() }
 */
export function attachMarket(deps) {
  const sw = marketSwitch(deps.env);
  if (sw === 'off') return null;
  const { store, yearStore, year, now, send, canStudy, pushState, takeAction } = deps;
  // Listing and buying need the player on foot at the Market board (MARKET_PLACE); a missing check refuses.
  const atMarket = (c) => { try { return deps.atMarket?.(c) || { ok: false, code: 'not_at_place' }; } catch { return { ok: false, code: 'not_at_place' }; } };
  const placeFail = (c) => {
    const here = atMarket(c);
    return here.ok === true ? null : fail(here.code === 'must_walk' ? 'must_walk' : 'not_at_place', { place: MARKET_PLACE.id });
  };
  const relookHolder = typeof deps.relookHolder === 'function' ? deps.relookHolder : () => {};
  const log = (ev, data) => { try { deps.log?.(ev, data); } catch { /* ignore */ } };
  const chatStore = () => { try { return deps.chatStore?.() || null; } catch { return null; } };

  const readBuckets = new Map(); // holderId -> Bucket
  const soldMax = new WeakMap(); // econ_state base -> highest sale ledger id it carried
  let closed = false;
  let timer = null;
  let lastMode = null;

  const stats = {
    reads: 0, listed: 0, bought: 0, cancelled: 0, expired: 0, removed: 0, rate: 0, rejected: 0, soldPushed: 0, sweeps: 0,
  };

  // ---- mode ----

  function mode() {
    if (sw === 'readonly') return 'readonly';
    if (deps.econApi?.()?.marketReadonly) return 'readonly';
    try { if (store.meta('market_mode') === 'readonly') return 'readonly'; } catch { return 'readonly'; }
    return 'on';
  }

  // ---- eligibility (spec 6.1, 7.2; the `why` order is the protocol's) ----

  function holderRow(holderId) {
    return store.db.prepare('SELECT id, kind, pid, total_xp, created FROM holders WHERE id = ? AND merged_into IS NULL').get(holderId) || null;
  }

  /** First failing holder rule, or null. forList adds the age and own-task rules. */
  function holderWhy(holderId, t, forList) {
    const h = holderRow(holderId);
    if (!h || h.kind !== 'account') return 'signed_in_only';
    if (levelOfXp(Number(h.total_xp || 0)).level < MARKET.minLevel) return 'level_required';
    if (!forList) return null;
    if (!(t - Number(h.created) >= MARKET.accountAgeMs)) return 'account_too_new';
    const tasks = Number(store.db.prepare('SELECT tasks_done FROM econ_wallet WHERE holder = ?').get(holderId)?.tasks_done || 0);
    if (tasks < MARKET.minOwnTasks) return 'tasks_required';
    return null;
  }

  function connWhy(conn, holderId, t, forList) {
    const why = holderWhy(holderId, t, forList);
    if (why) return why;
    return canStudy(conn) ? null : 'visitor';
  }

  // ---- blocks and bans ----

  function viewerPid(holderId) {
    const h = holderRow(holderId);
    return h && h.kind === 'account' && typeof h.pid === 'string' ? h.pid : null;
  }

  /** Seller pid banned? true also when the check fails (fail closed); false with no chat store. */
  function bannedPid(cs, pid) {
    if (!cs) return false;
    if (typeof pid !== 'string' || !pid) return true;
    try { return !!cs.activeSanction('ban', pid); } catch { return true; }
  }

  /** Is this seller hidden from this viewer (blocked either way, or banned)? */
  function hiddenFor(cs, vPid, myBlocks, sellerPid) {
    if (!cs) return false;
    if (bannedPid(cs, sellerPid)) return true;
    if (!vPid) return false;
    if (myBlocks === null || myBlocks.has(sellerPid)) return true; // null: the viewer's list could not be read
    try { return !!cs.q.blockHas.get(sellerPid, vPid); } catch { return true; }
  }

  function myBlockSet(cs, vPid) {
    if (!cs || !vPid) return new Set();
    try { return new Set(cs.q.blockList.all(vPid).map((r) => r.target)); } catch { return null; }
  }

  /** Seller holder ids to leave out of this viewer's page. */
  function excludedSellers(viewer, sellers) {
    const cs = chatStore();
    if (!cs) return [];
    const vPid = viewerPid(viewer);
    const mine = myBlockSet(cs, vPid);
    const out = [];
    for (const s of sellers) {
      if (s.holder === viewer) continue;
      if (hiddenFor(cs, vPid, mine, s.pid)) out.push(s.holder);
    }
    return out;
  }

  // ---- replies ----

  function reply(conn, req, r, shape) {
    const out = { t: 'econ_result', req, ok: r?.ok === true };
    if (out.ok) {
      if (shape) Object.assign(out, shape(r));
    } else {
      out.code = typeof r?.code === 'string' ? r.code : 'internal';
      for (const k of RESULT_EXTRAS) if (r && r[k] !== undefined && typeof r[k] !== 'object') out[k] = r[k];
      stats.rejected++;
    }
    send(conn, out);
  }

  /** One mutating action through withRequest; answer the sender, then econ_state to the holder's tabs. */
  function act(conn, holderId, msg, fn, { after = null, shape = null } = {}) {
    const req = reqOf(msg);
    if (!validReq(req)) { reply(conn, req, fail('bad_args')); return; }
    let r;
    let ran = false;
    try {
      r = store.withRequest(holderId, req, () => { ran = true; return fn(); });
    } catch (err) {
      log('econ_err', { id: conn.id, msg: msg.t, err: String(err?.message || err) });
      r = fail('internal');
    }
    if (r?.ok && after) {
      try { after(r, { replay: !ran }); } catch (err) {
        log('econ_err', { id: conn.id, msg: msg.t, where: 'after', err: String(err?.message || err) });
      }
    }
    reply(conn, req, r, shape);
    if (r?.ok) pushState(holderId);
  }

  // ---- actions ----

  // Field shapes are checked first, before any store or chat read, so a malformed field answers bad_args whatever the
  // listing, item or seller is (no oracle on a hidden listing or someone else's item). The store checks them again.
  const isPosInt = (n) => Number.isSafeInteger(n) && n > 0;

  function onList(conn, holderId, msg, t) {
    act(conn, holderId, msg, () => {
      if (!isPosInt(msg.itemId) || !isPosInt(msg.qty) || !isPosInt(msg.unit)) return fail('bad_args');
      if (mode() !== 'on') return fail('market_readonly');
      const why = connWhy(conn, holderId, t, true);
      if (why) return fail(why);
      const away = placeFail(conn);
      if (away) return away;
      const sellerName = conn.account?.displayName || conn.name || '';
      return store.listInTx(holderId, msg.itemId, msg.qty, msg.unit, { sellerName, at: t });
    }, {
      after: (r, { replay }) => { if (!replay) stats.listed++; },
      shape: (r) => ({ listingId: r.listingId, fee: r.fee }),
    });
  }

  function onBuy(conn, holderId, msg, t) {
    act(conn, holderId, msg, () => {
      if (!isPosInt(msg.listingId) || !isPosInt(msg.qty) || !isPosInt(msg.expectUnit)) return fail('bad_args');
      if (mode() !== 'on') return fail('market_readonly');
      const why = connWhy(conn, holderId, t, false);
      if (why) return fail(why);
      const away = placeFail(conn);
      if (away) return away;
      const l = store.listingById(msg.listingId);
      let ipShared = false;
      if (l && l.state === 'open' && l.seller !== holderId) {
        const cs = chatStore();
        if (cs) {
          const sellerPid = holderRow(l.seller)?.pid ?? null;
          const vPid = viewerPid(holderId);
          if (hiddenFor(cs, vPid, myBlockSet(cs, vPid), sellerPid)) return fail('listing_gone');
        }
        ipShared = store.ipShared(holderId, l.seller, [renoDayKey(t), renoDayKey(t - DAY_MS)]);
      }
      // A sale changes the seller's state: the seller is settled in this transaction first (spec 10; debt or
      // not, so it ends with the refill check); a settle that fails throws, so the buy answers internal and nothing
      // moves. A settle never runs a merge, so it brings no worn clothes and needs no relook.
      if (l && l.state === 'open') {
        const s = store.settleInTx(l.seller);
        if (s?.ok === false) throw new Error(`seller settle refused: ${s.code}`);
      }
      return store.buyInTx(holderId, msg.listingId, msg.qty, msg.expectUnit, { ipShared, at: t });
    }, {
      after: (r, { replay }) => {
        if (replay) return;
        stats.bought++;
        notifySold(r);
      },
      shape: (r) => ({ bought: r.bought }),
    });
  }

  /**
   * econ_mkt_sold to the seller's live tabs, then their econ_state (Silver moved). Each sale reaches the seller once,
   * live or in soldWhileAway: the live frame goes only when this sale is the oldest unseen one (the watermark can then
   * move past it). With an older sale still unseen it is folded into the next state's soldWhileAway instead, oldest
   * first, so it is never sent live and then again with the older ones.
   */
  function notifySold(r) {
    const seller = r.seller;
    let oldest = 0;
    try { oldest = store.soldUnseen(seller, 1).maxId; } catch (err) {
      log('econ_err', { where: 'soldUnseen', err: String(err?.message || err) });
      return; // unknown: say nothing live; the next state carries it
    }
    if (oldest !== r.saleLedgerId) { pushState(seller); return; }
    const frame = { t: 'econ_mkt_sold', listingId: r.listingId, kind: r.bought.kind, qty: r.bought.qty, gross: r.gross, tax: r.tax };
    let delivered = 0;
    for (const c of year.connsOfHolder(seller)) {
      if ((deps.holderOf ? deps.holderOf(c) : year.holderIdOf(c)) !== seller) continue; // never a socket mid sign-in/out
      // Only a tab that joined the seller hears the sale live (and marks it seen); any other one gets it
      // in soldWhileAway once its join succeeds.
      if (deps.joinedTo && !deps.joinedTo(c, seller)) continue;
      if (send(c, frame)) delivered++;
    }
    if (delivered) {
      stats.soldPushed++;
      try { store.markSeen(seller, r.saleLedgerId, { exact: true }); } catch (err) {
        // The sale was delivered live but the mark did not move: no state now, or it would carry the same sale again
        // in soldWhileAway right after the live frame.
        log('econ_err', { where: 'markSeen', err: String(err?.message || err) });
        return;
      }
      pushState(seller);
    }
  }

  function onCancel(conn, holderId, msg, t) {
    act(conn, holderId, msg, () => {
      if (!isPosInt(msg.listingId)) return fail('bad_args');
      return store.cancelInTx(holderId, msg.listingId, { at: t });
    }, {
      after: (r, { replay }) => { if (!replay) stats.cancelled++; },
    });
  }

  // ---- reads ----

  function onQuery(conn, holderId, msg, t) {
    // kinds: exact item ids the client resolved from typed text (no free text reaches the server), checked here first.
    if (!validMarketKinds(optStr(msg.kinds))) { reply(conn, reqOf(msg), fail('bad_args')); return; }
    const kinds = Array.isArray(msg.kinds) ? [...msg.kinds] : null;
    const filter = { cat: optStr(msg.cat), kind: optStr(msg.kind), dept: optStr(msg.dept), kinds };
    const page = msg.page === undefined || msg.page === null ? 0 : msg.page;
    const exclude = excludedSellers(holderId, store.marketSellers(filter, t) || []); // null: marketPage refuses too
    const r = store.marketPage({ ...filter, page, exclude, viewer: holderId, at: t });
    if (!r.ok) { reply(conn, reqOf(msg), r); return; }
    // The filters are echoed (null when unset) so the client can match an answer to its query. total = matching rows.
    send(conn, {
      t: 'econ_mkt_page', page: r.page, cat: filter.cat, kind: filter.kind, dept: filter.dept, kinds, total: r.total,
      median: r.median, rows: r.rows,
    });
  }

  function onMine(conn, holderId) {
    const m = store.mine(holderId);
    send(conn, { t: 'econ_mkt_mine', open: m.open, recent: m.recent });
  }

  function onHistory(conn, holderId, msg) {
    const page = msg.page === undefined || msg.page === null ? 0 : msg.page;
    const r = store.history(holderId, page);
    if (!r.ok) { reply(conn, reqOf(msg), r); return; }
    send(conn, { t: 'econ_mkt_hist', page: r.page, total: r.total, rows: r.rows }); // total = ledger rows, not pages
  }

  const READS = new Set(['econ_mkt_query', 'econ_mkt_mine', 'econ_mkt_history']);

  function readBucket(holderId, t) {
    let b = readBuckets.get(holderId);
    if (!b) { b = new Bucket(READ_RATE, READ_BURST, t); readBuckets.set(holderId, b); }
    return b;
  }

  /** econ_mkt_* frame of a holder (index.js has checked frame size, the connection bucket and the holder). */
  function handle(conn, holderId, msg, t) {
    if (closed) return;
    const isRead = READS.has(msg.t);
    const allowed = isRead ? readBucket(holderId, t).take(t) : takeAction(holderId, t);
    if (!allowed) { stats.rate++; reply(conn, reqOf(msg), fail('rate')); return; }
    try {
      switch (msg.t) {
        case 'econ_mkt_query': stats.reads++; onQuery(conn, holderId, msg, t); break;
        case 'econ_mkt_mine': stats.reads++; onMine(conn, holderId); break;
        case 'econ_mkt_history': stats.reads++; onHistory(conn, holderId, msg); break;
        case 'econ_mkt_list': onList(conn, holderId, msg, t); break;
        case 'econ_mkt_buy': onBuy(conn, holderId, msg, t); break;
        case 'econ_mkt_cancel': onCancel(conn, holderId, msg, t); break;
        default: reply(conn, reqOf(msg), fail('bad_args'));
      }
    } catch (err) {
      log('econ_err', { id: conn.id, msg: msg.t, err: String(err?.message || err) });
      reply(conn, reqOf(msg), fail('internal'));
    }
  }

  // ---- econ_state additions ----

  /** Holder-wide fields on an econ_state base: caps.listingsLeft, mkt, soldWhileAway (oldest first). */
  function decorate(base, holderId, t) {
    base.caps = { ...(base.caps || {}), listingsLeft: store.marketCaps(holderId, renoDayKey(t)).left };
    const why = holderWhy(holderId, t, true);
    base.mkt = why ? { canList: false, why } : { canList: true };
    const u = store.soldUnseen(holderId); // oldest first
    base.soldWhileAway = u.rows;
    if (u.maxId) soldMax.set(base, { id: u.maxId, more: u.more });
    return base;
  }

  /**
   * The next moment the market's part of econ_state changes with time alone, besides the Reno day
   * (listingsLeft): a new account becomes old enough to list (mkt.why account_too_new). Infinity when none.
   */
  function timeEdge(holderId, t) {
    const h = holderRow(holderId);
    if (!h || h.kind !== 'account') return Infinity;
    const at = Number(h.created) + MARKET.accountAgeMs;
    return Number.isFinite(at) && t < at ? at : Infinity;
  }

  /** Per-connection override: a visitor tab cannot list. */
  function perConn(base, student) {
    if (base?.mkt?.canList && !student) return { mkt: { canList: false, why: 'visitor' } };
    return null;
  }

  /** After a state reached at least one tab: the sales it carried are seen. */
  function stateSent(holderId, base) {
    const carried = soldMax.get(base);
    if (!carried || yearStore.db.isTransaction) return;
    try { store.markSeen(holderId, carried.id); } catch (err) {
      log('econ_err', { where: 'markSeen', err: String(err?.message || err) });
      return;
    }
    // A full page: the rest go in the next state, right away (each state moves the mark past what it carried).
    if (carried.more && !closed) queueMicrotask(() => pushState(holderId));
  }

  // ---- sweep: expiry, bans, mode ----

  function sweep() {
    if (closed) return null;
    stats.sweeps++;
    const t = now();
    const touched = new Set();
    const out = { expired: 0, removed: 0 };
    try {
      const r = yearStore.tx(() => store.expireDueInTx(t));
      for (const e of r?.expired || []) { touched.add(e.seller); out.expired++; }
      stats.expired += out.expired;
    } catch (err) { log('econ_err', { where: 'market_expire', err: String(err?.message || err) }); }
    const cs = chatStore();
    if (cs && typeof cs.activeSanction === 'function') {
      // A failed seller read skips the ban pass this sweep (logged); the page filter hides banned sellers meanwhile, and
      // the expiry above, the flag refresh and the pushes below still run.
      let sellers = [];
      try { sellers = store.openSellers(); } catch (err) { log('econ_err', { where: 'market_ban_read', err: String(err?.message || err) }); }
      for (const s of sellers) {
        if (typeof s.pid !== 'string' || !s.pid) continue;
        let banned = false;
        try { banned = !!cs.activeSanction('ban', s.pid); } catch { continue; } // the page filter hides it meanwhile
        if (!banned) continue;
        try {
          const r = yearStore.tx(() => store.removeSellerListingsInTx(s.holder, 'ban', { at: t }));
          const n = r?.removed?.length || 0;
          if (n) { touched.add(s.holder); out.removed += n; stats.removed += n; log('econ_market_ban', { holder: s.holder, listings: n }); }
        } catch (err) { log('econ_err', { where: 'market_ban', err: String(err?.message || err) }); }
      }
    }
    for (const [id, b] of readBuckets) if (b.full(t)) readBuckets.delete(id);
    try { deps.econApi?.()?.refreshReadonly?.(); } catch (err) { log('econ_err', { where: 'readonly_refresh', err: String(err?.message || err) }); }
    announceMode();
    for (const h of touched) pushState(h);
    return out;
  }

  /** econ_cfg to every tab when the effective mode changed since the last look. */
  function announceMode() {
    const m = mode();
    if (lastMode !== null && m !== lastMode) {
      log('econ_market_mode', { mode: m });
      try { deps.broadcastCfg?.(); } catch { /* ignore */ }
    }
    lastMode = m;
  }

  /** index.js raised its read-only flag (invariant problem, refused reconcile): tell the tabs at once. */
  function noteReadonly() {
    if (closed) return;
    announceMode();
  }

  /** index.js cleared its flag: tell the tabs. */
  function noteCleared() {
    if (closed) return;
    announceMode();
  }

  return {
    stats,
    switch: sw,
    mode,
    handle,
    noteReadonly,
    noteCleared,
    decorate,
    timeEdge,
    perConn,
    stateSent,
    sweep,
    start() {
      if (closed || timer) return;
      lastMode = mode();
      sweep();
      timer = setInterval(sweep, SWEEP_MS);
      timer.unref?.();
    },
    close() {
      closed = true;
      if (timer) clearInterval(timer);
      timer = null;
      readBuckets.clear();
    },
    forgetHolder(holderId) { readBuckets.delete(holderId); },
  };
}
