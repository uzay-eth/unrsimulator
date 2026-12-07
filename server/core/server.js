// HTTP server + WebSocket endpoint around the hub. GET /health, GET /ws (upgrade), optional GET /stats, S2 routes.
import http from 'node:http';
import { isIP } from 'node:net';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { MAX_FRAME_BYTES } from '../../shared/protocol.js';
import { createHub } from './hub.js';
import { openProfileStore } from './profiles.js';
import { dataDir } from '../chat/store.js';
import { isNamesMigrateEnabled, migrateLegacyAccountNames } from '../chat/migrate-names.js';
import { canonIp, isLoopback, isSpecialIp, capKey } from './ip.js';
import { Bucket } from './ratelimit.js';
import { checkBind, bool, isWildcardHost } from './config.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHAT_MODULE = path.resolve(HERE, '../chat/index.js');
const AMBIENT_MODULE = path.resolve(HERE, '../ambient/index.js');
const SIM_MODULE = path.resolve(HERE, '../ambient/sim/index.js');
const HUNT_MODULE = path.resolve(HERE, '../hunt/index.js');
const FLY_MODULE = path.resolve(HERE, '../fly/index.js');

function pkgVersion() {
  try { return JSON.parse(readFileSync(path.resolve(HERE, '../../package.json'), 'utf8')).version || '0'; } catch { return '0'; }
}

const normIp = canonIp;

// The visitor's address. The socket peer, unless TRUST_PROXY=1 AND the peer is this machine (127.0.0.0/8, ::1,
// ::ffff:127.x): only then a header from our own reverse proxy (nginx on the same host) is believed:
// X-Real-IP when present, else the last X-Forwarded-For hop (the one our proxy appended). A remote peer can never
// choose its address, whatever it sends.
// A forwarded header that is present but unusable (not a plain IP address, or loopback / unspecified / link-local)
// fails closed: the request is the shared non-local visitor UNKNOWN_IP (no Origin exemption, no /stats reset, one cap
// for all of them), never the loopback peer (launch review, Neon M2). A loopback request with no forwarded header at
// all stays local (tools, the load test).
export const UNKNOWN_IP = 'unknown';
export function clientIp(req, trustProxy) {
  const peer = normIp(req.socket?.remoteAddress);
  if (!trustProxy || !isLoopback(peer)) return peer;
  const fwd = (v) => (typeof v === 'string' && isIP(v.trim()) && !isSpecialIp(v) ? normIp(v) : UNKNOWN_IP);
  const real = req.headers['x-real-ip'];
  if (real !== undefined) return fwd(real);
  const xff = req.headers['x-forwarded-for'];
  if (xff !== undefined) {
    const parts = String(xff).split(',').map((v) => v.trim()).filter(Boolean);
    return fwd(parts[parts.length - 1]);
  }
  return peer;
}

// HTTP timeouts against slow clients (slowloris): a request must deliver its headers and body within 10 s;
// Node checks the timers every 5 s (its default is 30 s).
export const HTTP_TIMEOUTS = { headersTimeout: 10_000, requestTimeout: 10_000, connectionsCheckingInterval: 5_000 };
export const ATTEMPT_IPS_MAX = 10_000; // upgrade-attempt buckets kept between the 60 s sweeps

const STATUS_TEXT = { 403: 'Forbidden', 404: 'Not Found', 429: 'Too Many Requests', 503: 'Service Unavailable' };

// Answers a refused upgrade with a bare HTTP status and closes the TCP socket (it never becomes a WebSocket).
function refuseUpgrade(socket, status, extra = '') {
  if (socket.destroyed) return;
  socket.once('finish', () => socket.destroy());
  socket.end(`HTTP/1.1 ${status} ${STATUS_TEXT[status]}\r\nConnection: close\r\n${extra}Content-Length: 0\r\n\r\n`);
  setTimeout(() => socket.destroy(), 1000).unref(); // a peer that does not read: drop it anyway
}

function json(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

// opts: { chatModule?: path or false, timing?, now?, httpTimeouts?, attemptIpsMax? } (tests)
export async function createPresenceServer(cfg, opts = {}) {
  cfg = { version: pkgVersion(), ...cfg };
  checkBind(cfg.host, cfg.port, cfg.allowPublicBind, cfg.extraSafeHosts);
  const hub = createHub(cfg, opts);
  const attempts = new Map(); // ip -> Bucket of WebSocket upgrade attempts
  // upgrade attempts per address (token bucket): a lecture hall behind one NAT address joining within a minute
  // fits the burst; a script hammering /ws from one address is held to the refill rate
  const attemptRate = cfg.connectRate ?? 5, attemptBurst = cfg.connectBurst ?? 150;
  const attemptIpsMax = opts.attemptIpsMax || ATTEMPT_IPS_MAX;

  // forget idle attempt buckets; between sweeps the map holds at most ATTEMPT_IPS_MAX addresses
  function attemptBucket(ip) {
    let b = attempts.get(ip);
    if (b) return b;
    if (attempts.size >= attemptIpsMax) {
      for (const [k, v] of attempts) if (v.full()) attempts.delete(k);
      // still full (many distinct addresses within a minute): drop the oldest tenth
      if (attempts.size >= attemptIpsMax) {
        let drop = Math.ceil(attemptIpsMax / 10);
        for (const k of attempts.keys()) { attempts.delete(k); if (--drop <= 0) break; }
      }
    }
    b = new Bucket(attemptRate, attemptBurst);
    attempts.set(ip, b);
    return b;
  }

  const server = http.createServer({ ...HTTP_TIMEOUTS, ...(opts.httpTimeouts || {}) }, (req, res) => {
    let url;
    try { url = new URL(req.url, 'http://x'); } catch { return json(res, 400, { ok: false, error: 'bad_request' }); }
    try {
      const key = `${req.method} ${url.pathname}`;
      if (key === 'GET /health') return json(res, 200, hub.health());
      if (key === 'GET /stats' && cfg.statsEnabled) {
        // ?reset=1 clears the counters: only from this machine (the load test), otherwise ignored
        const reset = url.searchParams.get('reset') === '1' && isLoopback(normIp(clientIp(req, cfg.trustProxy)));
        return json(res, 200, hub.statsSnapshot(reset));
      }
      const h = hub.routes.get(key);
      if (h) {
        const p = h(req, res);
        if (p && typeof p.catch === 'function') p.catch((e) => { hub.log('server_error', { where: 'route', path: url.pathname, err: e.stack }); if (!res.headersSent) json(res, 500, { ok: false, error: 'server' }); });
        return;
      }
      json(res, 404, { ok: false, error: 'not_found' });
    } catch (e) {
      hub.log('server_error', { where: 'http', err: e.stack });
      if (!res.headersSent) json(res, 500, { ok: false, error: 'server' });
    }
  });
  // TCP connections in total (HTTP and WebSocket): the WebSocket cap plus room for health checks and refusals
  server.maxConnections = cfg.maxConnections + 100;

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES, perMessageDeflate: false, clientTracking: false });
  wss.on('error', (e) => hub.log('wss_error', { err: e.message }));

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {});
    let pathname = '';
    try { pathname = new URL(req.url, 'http://x').pathname; } catch { /* bad url */ }
    if (pathname !== '/ws') return refuseUpgrade(socket, 404);
    const ip = clientIp(req, cfg.trustProxy);
    if (!attemptBucket(capKey(ip)).take()) return refuseUpgrade(socket, 429);
    // origin, shutdown, MAX_CONNECTIONS and MAX_PER_IP are decided here, before the socket becomes a WebSocket
    const origin = req.headers.origin;
    const refusal = hub.admit(ip, origin);
    if (refusal) return refuseUpgrade(socket, refusal.status, refusal.status === 503 ? 'Retry-After: 20\r\n' : '');
    wss.handleUpgrade(req, socket, head, (ws) => hub.accept(ws, { ip, origin }));
  });

  // forget idle attempt buckets
  const pruneTimer = setInterval(() => { for (const [ip, b] of attempts) if (b.full()) attempts.delete(ip); }, 60_000);
  pruneTimer.unref();

  // character profiles for signed-in accounts (DATA_DIR/profiles.sqlite), enabled with ONBOARD_ENABLED=1
  if (opts.profilesStore) {
    hub.attachProfiles(opts.profilesStore);
  } else if (cfg.onboardEnabled && opts.profilesStore !== false) {
    try {
      hub.attachProfiles(openProfileStore({ env: cfg.env || { ...process.env }, file: opts.profilesFile, now: opts.now }));
      hub.log('profiles_loaded', { on: true });
    } catch (e) {
      hub.log('profiles_error', { where: 'load', err: e.stack });
    }
  }

  // S2 chat module (optional)
  const chatPath = opts.chatModule === undefined ? CHAT_MODULE : opts.chatModule;
  if (chatPath && existsSync(chatPath)) {
    try {
      const mod = await import(pathToFileURL(chatPath).href);
      if (typeof mod.createChat === 'function') {
        const chatEnv = cfg.env || { ...process.env };
        const c = await mod.createChat(hub, chatEnv);
        hub.attachChat(c);
        hub.log('chat_loaded', { features: hub.features, handles: c?.handles });
        if (isNamesMigrateEnabled(chatEnv) && c?._internals?.store) {
          try {
            const profilesPath = opts.profilesStore === false ? null : (opts.profilesFile ?? path.join(dataDir(chatEnv), 'profiles.sqlite'));
            const mRes = migrateLegacyAccountNames({
              chatStore: c._internals.store,
              profilesStore: hub.profiles || null,
              profilesFile: hub.profiles ? null : profilesPath,
            });
            hub.log('names_migrate', mRes);
          } catch (e) {
            hub.log('names_migrate_error', { err: e.stack });
          }
        }
      }
    } catch (e) {
      hub.log('chat_error', { where: 'load', err: e.stack });
    }
  } else {
    hub.log('chat_absent', {});
  }

  // the hunt (server/hunt, docs/HUNT.md): after the chat module (accounts, IP hashes), before the ambient players
  const huntPath = opts.huntModule === undefined ? HUNT_MODULE : opts.huntModule;
  if (huntPath && existsSync(huntPath)) {
    try {
      const mod = await import(pathToFileURL(huntPath).href);
      if (typeof mod.createHunt === 'function') hub.attachHunt(await mod.createHunt(hub, cfg.env || { ...process.env }, opts.huntOpts || {}));
    } catch (e) {
      // an asset the hunt cannot open without (server/hunt/solids.js SolidsError): its own reason for the operator; the
      // rest of the server runs without the hunt
      if (e?.reason) hub.log('hunt_error', { where: 'assets', reason: e.reason, file: e.file, err: e.message });
      else hub.log('hunt_error', { where: 'load', err: e.stack });
    }
  }

  // broom flight state relay (server/fly, lane T7): interest-scoped; zero frames until someone mounts a broom
  const flyPath = opts.flyModule === undefined ? FLY_MODULE : opts.flyModule;
  if (flyPath && existsSync(flyPath)) {
    try {
      const mod = await import(pathToFileURL(flyPath).href);
      if (typeof mod.createFly === 'function') hub.attachFly(mod.createFly(hub, cfg.env || { ...process.env }));
    } catch (e) {
      hub.log('fly_error', { where: 'load', err: e.stack });
    }
  }

  // ambient players and the chat stream (server/ambient/index.js, A2): createAmbient(hub, env) builds the
  // simulation (server/ambient/sim, createAmbientSim) and the talk layer; null when AMBIENT=0
  const ambientPath = opts.ambientModule === undefined ? AMBIENT_MODULE : opts.ambientModule;
  if (ambientPath && existsSync(ambientPath)) {
    try {
      const mod = await import(pathToFileURL(ambientPath).href);
      if (typeof mod.createAmbient === 'function') {
        hub.attachAmbient(await mod.createAmbient(hub, cfg.env || { ...process.env }));
        hub.log('ambient_loaded', { on: !!hub.ambient, features: hub.features });
      }
    } catch (e) {
      hub.log('ambient_error', { where: 'load', err: e.stack });
    }
  } else if (ambientPath && opts.simModule !== false && existsSync(SIM_MODULE) && bool((cfg.env || process.env).AMBIENT, true)) {
    // no talk layer in this tree: run the simulation alone (ambient players without the chat stream)
    try {
      const mod = await import(pathToFileURL(SIM_MODULE).href);
      const sim = mod.createAmbientSim(hub, cfg.env || { ...process.env });
      hub.log('ambient_loaded', { on: true, talk: false, seed: sim.seed });
    } catch (e) {
      hub.log('ambient_error', { where: 'load_sim', err: e.stack });
    }
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(cfg.port, cfg.host, () => { server.off('error', reject); resolve(); });
  });
  const addr = server.address();
  if (!cfg.allowPublicBind && addr && typeof addr === 'object' && isWildcardHost(addr.address)) {
    clearInterval(pruneTimer);
    await new Promise((r) => { server.close(() => r()); server.closeAllConnections?.(); });
    await hub.close();
    throw new Error(`refusing wildcard bind address ${addr.address} for host ${cfg.host} (set ALLOW_PUBLIC_BIND=1 to override)`);
  }
  hub.start();
  hub.log('listening', { host: cfg.host, port: addr.port, origins: cfg.allowedOrigins, maxConnections: cfg.maxConnections, maxPerIp: cfg.maxPerIp, features: hub.features });

  let stopped = null;
  return {
    hub, server, port: addr.port, host: cfg.host,
    get attemptIps() { return attempts.size; },
    url: `ws://${cfg.host.includes(':') ? `[${cfg.host}]` : cfg.host}:${addr.port}/ws`,
    stop() {
      if (stopped) return stopped;
      stopped = (async () => {
        clearInterval(pruneTimer);
        await hub.close();
        await new Promise((r) => { server.close(() => r()); server.closeAllConnections?.(); setTimeout(r, 2500).unref(); });
      })();
      return stopped;
    },
  };
}
