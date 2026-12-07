// The QA step runner of src/mmo/qa/shots.mjs: every step runs, a failed one is logged and counted, and finish()
// returns the exit code (1 when any step failed), so a required journey that fails fails the run.
export function createSteps({ log, only = null, after = async () => {} }) {
  const failed = [];
  async function step(name, fn) {
    if (only && !only.has(name)) return;
    const t = Date.now();
    try { await fn(); log(`ok   ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`); } catch (e) { failed.push(name); log(`FAIL ${name}: ${String(e?.message || e).slice(0, 300)}`); }
    try { await after(); } catch { /* cleanup never hides a result */ }
  }
  function finish() { if (failed.length) log('FAILED steps: ' + failed.join(', ')); return failed.length ? 1 : 0; }
  return { step, finish, get failed() { return [...failed]; } };
}

// Which of the URLs a page asked for go to an outside host? `urls`: every request and every WebSocket the page
// opened; `allowed`: the page's own address and the presence server's. Origins are compared as parsed, with
// ws/wss read as http/https, so `wss://elsewhere` counts the same as `https://elsewhere`. data: and blob: are
// in-page. An address that cannot be parsed counts as outside. -> the outside URLs, each once
export function outsideRequests(urls, allowed) {
  const norm = (u) => { const x = new URL(u); const proto = x.protocol === 'ws:' ? 'http:' : x.protocol === 'wss:' ? 'https:' : x.protocol; return proto + '//' + x.host; };
  const ok = new Set();
  for (const a of allowed) { try { ok.add(norm(a)); } catch { /* not an address: allows nothing */ } }
  const out = new Set();
  for (const u of urls) {
    if (typeof u !== 'string') { out.add(String(u)); continue; }
    if (u.startsWith('data:') || u.startsWith('blob:')) continue;
    try { if (!ok.has(norm(u))) out.add(u); } catch { out.add(u); }
  }
  return [...out];
}
