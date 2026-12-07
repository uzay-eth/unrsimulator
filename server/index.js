// `npm run server`: the shared-campus presence server. Configuration: environment variables (server/README.md).
import { loadConfig } from './core/config.js';
import { createPresenceServer } from './core/server.js';
import { attachPaintN } from './paintn/index.js';

let cfg;
try {
  cfg = loadConfig(process.env);
} catch (e) {
  console.error(e.message);
  process.exit(2);
}

let srv;
try {
  srv = await createPresenceServer(cfg);
} catch (e) {
  console.error(`server: ${e.message}`);
  process.exit(1);
}
let paintn = null; // night/paint-n: today's shared N, off unless PAINTN=1 (the client needs VITE_PAINT_N=1 too)
if (/^(1|true|yes|on)$/i.test(String(cfg.env.PAINTN ?? '').trim())) {
  try { paintn = attachPaintN(srv.hub, cfg); } catch (e) { console.error(`paintn: ${e.message}`); }
}
console.log(`presence server on http://${cfg.host}:${srv.port} (ws ${srv.url}, health /health)`);

let snow = null;
if (/^(1|true|yes|on)$/i.test(String(process.env.SNOW_ENABLED || '').trim())) {
  snow = (await import('./snow/index.js')).attachSnow(srv.hub, cfg.env);
}

let mmo = null; // server/mmo: duel invites and the MMO block list, off unless MMO_ENABLED=1 (the client needs VITE_MMO=1 too)
if (/^(1|true|yes|on)$/i.test(String(process.env.MMO_ENABLED || '').trim())) mmo = (await import('./mmo/index.js')).attachMmo(srv.hub, process.env);

let year = null; // server/year: server-authoritative XP, credits, standing & departments, off unless YEAR_ENABLED=1 (client: VITE_YEAR_LABELS=1)
if (/^(1|true|yes|on)$/i.test(String(process.env.YEAR_ENABLED || '').trim())) {
  year = (await import('./year/index.js')).attachYear(srv.hub, cfg.env);
  srv.hub.chat?.reconcileYear?.('start');
}

let shuttingDown = false;
async function shutdown(sig) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${sig}: closing connections`);
  const force = setTimeout(() => process.exit(0), 4000);
  force.unref();
  try { snow?.close?.(); } catch { /* ignore */ }
  try { mmo?.close?.(); } catch { /* ignore */ }
  try { year?.close?.(); } catch { /* ignore */ }
  try { paintn?.close(); } catch (e) { console.error(e.stack); }
  try { await srv.stop(); } catch (e) { console.error(e.stack); }
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('uncaughtException', (e) => { console.error(JSON.stringify({ ts: new Date().toISOString(), ev: 'uncaught_error', err: e.stack })); });
process.on('unhandledRejection', (e) => { console.error(JSON.stringify({ ts: new Date().toISOString(), ev: 'unhandled_rejection_error', err: e?.stack || String(e) })); });
