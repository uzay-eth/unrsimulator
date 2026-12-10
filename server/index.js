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
let econ = null; // server/econ: inventory, Silver, chests, books, passes, study tasks, off unless ECON_ENABLED=1 (needs YEAR_ENABLED=1)
if (/^(1|true|yes|on)$/i.test(String(process.env.YEAR_ENABLED || '').trim())) {
  // attachYear, attachEcon, then chat's start-up reconcile, with no await between them (server/econ/boot.js).
  ({ year, econ } = (await import('./econ/boot.js')).bootYearEcon(srv.hub, cfg.env));
  // owner snow perks (server/snow/perk-store.js): snow_perks is created in year.sqlite now, with no await before it
  try { snow?.initPerks?.(); } catch (e) { console.error(`snow: ${e.message}`); }
}

let broom = null; // server/broom: the Broom Master (woods, +0..+9), off unless BROOM_UPGRADES=1 (needs YEAR_ENABLED=1 and ECON_ENABLED=1; client: VITE_BROOM_UPGRADES=1)
if (/^(1|true|yes|on)$/i.test(String(process.env.BROOM_UPGRADES || '').trim())) {
  try { broom = (await import('./broom/index.js')).attachBroom(srv.hub, cfg.env); } catch (e) { console.error(`broom: ${e.message}`); }
}

let pets = null; // server/pets: companion pets, off unless PETS_ENABLED=1 (needs YEAR_ENABLED=1 and ECON_ENABLED=1; client: VITE_PETS=1)
if (/^(1|true|yes|on)$/i.test(String(process.env.PETS_ENABLED || '').trim())) {
  try { pets = (await import('./pets/index.js')).attachPets(srv.hub, cfg.env); } catch (e) { console.error(`pets: ${e.message}`); }
}

let errands = null; // server/errands: campus professor errands, off unless PROF_ERRANDS=1 (needs YEAR_ENABLED=1 and ECON_ENABLED=1; client: VITE_PROF_ERRANDS=1)
if (/^(1|true|yes|on)$/i.test(String(process.env.PROF_ERRANDS || '').trim())) {
  try { errands = (await import('./errands/index.js')).attachErrands(srv.hub, cfg.env); } catch (e) { console.error(`errands: ${e.message}`); }
}

let quadfun = null; // server/quadfun: Quad attractions (claw, food truck, busker), off unless QUAD_FUN=1 (needs YEAR_ENABLED=1 and ECON_ENABLED=1; client: VITE_QUAD_FUN=1)
if (/^(1|true|yes|on)$/i.test(String(process.env.QUAD_FUN || '').trim())) {
  try { quadfun = (await import('./quadfun/index.js')).attachQuadFun(srv.hub, cfg.env); } catch (e) { console.error(`quadfun: ${e.message}`); }
}

// server/golem: the Giant Snow Golem world event, off unless SNOW_GOLEM=1 (needs SNOW_ENABLED=1 and YEAR_ENABLED=1; rewards
// use ECON_ENABLED=1; client: VITE_SNOW_GOLEM=1). Attached after snow, YEAR, the economy, pets, errands and quadfun.
let golem = null;
if (/^(1|true|yes|on)$/i.test(String(process.env.SNOW_GOLEM || '').trim())) {
  if (!snow) console.error('golem: SNOW_GOLEM=1 needs SNOW_ENABLED=1; the Golem stays closed');
  try { golem = (await import('./golem/index.js')).attachGolem(srv.hub, cfg.env); } catch (e) { console.error(`golem: ${e.message}`); }
}

let campusGuide = null; // server/campusguide: the Quad greeter switch and scripted Campus Guide chat replies, off unless CAMPUS_GUIDE=1 (no client build flag: the server advertises it)
if (/^(1|true|yes|on)$/i.test(String(process.env.CAMPUS_GUIDE || '').trim())) {
  try { campusGuide = (await import('./campusguide/index.js')).attachCampusGuide(srv.hub, cfg.env); } catch (e) { console.error(`campusguide: ${e.message}`); }
}

let ownerStats = null; // server/stats: owner-only daily aggregate counts (DATA_DIR/stats.sqlite + stats/latest.json), off unless STATS_ENABLED=1
// FUNNEL_STATS=1 adds the anonymous first-session funnel (needs STATS_ENABLED=1; without it: one notice, the funnel stays off)
{
  const notice = (await import('./stats/funnel.js')).funnelNotice(cfg.env);
  if (notice) console.log(JSON.stringify({ ts: new Date().toISOString(), ev: 'funnel_notice', msg: notice }));
}
if (cfg.statsEnabled) {
  try { ownerStats = (await import('./stats/index.js')).attachStats(srv.hub, cfg.env); } catch (e) { console.error(`stats: ${e.message}`); }
}

// server/season: Santa's sleigh and the daily gift, off unless SEASON_SANTA=1 (the client needs VITE_SEASON_SANTA=1 too).
// The season's file is removed at start once its lifetime is over, whether or not the switch is set (purge.js).
let season = null;
try { (await import('./season/purge.js')).purgeSeasonFile(cfg.env); } catch (e) { console.error(`season: ${e.message}`); }
if (/^(1|true|yes|on)$/i.test(String(process.env.SEASON_SANTA || '').trim())) {
  try { season = (await import('./season/index.js')).attachSeason(srv.hub, cfg.env); } catch (e) { console.error(`season: ${e.message}`); }
}

let shuttingDown = false;
async function shutdown(sig) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${sig}: closing connections`);
  const force = setTimeout(() => process.exit(0), 4000);
  force.unref();
  try { campusGuide?.close?.(); } catch { /* ignore */ }
  try { golem?.close?.(); } catch { /* ignore */ }
  try { snow?.close?.(); } catch { /* ignore */ }
  try { broom?.close?.(); } catch { /* ignore */ }
  try { pets?.close?.(); } catch { /* ignore */ }
  try { errands?.close?.(); } catch { /* ignore */ }
  try { quadfun?.close?.(); } catch { /* ignore */ }
  try { season?.close?.(); } catch { /* ignore */ }
  try { mmo?.close?.(); } catch { /* ignore */ }
  // ECON held (an ECON-off merge it could not replay, server/econ/index.js holdEcon): stop the retry; a retry that
  // attached left its api on hub.econ.
  try { srv.hub.econHeld?.stop?.(); } catch { /* ignore */ }
  try { ownerStats?.flush?.(); } catch { /* ignore */ }
  try { (econ || srv.hub.econ)?.close?.(); } catch { /* ignore */ }
  try { year?.close?.(); } catch { /* ignore */ }
  try { paintn?.close(); } catch (e) { console.error(e.stack); }
  try { await srv.stop(); } catch (e) { console.error(e.stack); }
  try { ownerStats?.close?.(); } catch (e) { console.error(e.stack); }
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('uncaughtException', (e) => { console.error(JSON.stringify({ ts: new Date().toISOString(), ev: 'uncaught_error', err: e.stack })); });
process.on('unhandledRejection', (e) => { console.error(JSON.stringify({ ts: new Date().toISOString(), ev: 'unhandled_rejection_error', err: e?.stack || String(e) })); });
