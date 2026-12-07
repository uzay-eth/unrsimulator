// A small static server that answers the way the kit's nginx site does (deploy/files/nginx-unrsim.conf.in), for the
// home-screen stills (tools/pwa/shots.mjs). It is a test tool: the public site is served by nginx.
//
//   /                    index.html, Cache-Control: no-cache
//   /assets/*            Cache-Control: public, max-age=31536000, immutable; falls back to the previous release's
//                        assets (nginx: @unrsim_previous_assets)
//   everything else      Cache-Control: no-cache
//   every static answer  ETag (nginx's "<mtime hex>-<size hex>", weak when gzipped), Last-Modified, 304 on a match,
//                        gzip for nginx's gzip_types from 1024 bytes, nosniff, the site's Content-Security-Policy
//   /health /admin /ws   stand-ins for the proxied locations (never cached), so tests can see they reach the server
//
// usage: node tools/pwa/serve.mjs [--port 8690] [--root dist] [--previous <dir>] [--ws wss://unrsimulator.com] [--quiet]
// or:    import { startServer } from './serve.mjs'  ->  { port, url, log, setRoot(dir, previous), down(), up(), close() }
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.bin': 'application/octet-stream',
};
const GZIP = new Set(['.css', '.js', '.json', '.svg', '.txt', '.bin']);

export function siteCsp(ws = '') {
  return `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'${ws ? ' ' + ws : ''}; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'`;
}

/** Start a server on 127.0.0.1. `log` collects every request that reached it: { t, method, path, status, bytes }. */
export async function startServer({ port = 8690, root = 'dist', previous = null, ws = '', quiet = true } = {}) {
  const state = { root: path.resolve(root), previous: previous ? path.resolve(previous) : null, fail: null, pageCache: 'no-cache' };
  const log = [];
  const gz = new Map(); // file + mtime + size -> gzip bytes
  const sockets = new Set();

  function fileIn(dir, rel) {
    if (!dir) return null;
    const p = path.join(dir, rel);
    if (p !== dir && !p.startsWith(dir + path.sep)) return null;
    try { const st = fs.statSync(p); return st.isFile() ? { p, st } : null; } catch { return null; }
  }

  function handle(req, res) {
    const u = new URL(req.url, 'http://x');
    let rel;
    try { rel = decodeURIComponent(u.pathname); } catch { rel = u.pathname; }
    const done = (status, headers, body) => {
      res.writeHead(status, headers);
      res.end(req.method === 'HEAD' ? undefined : body);
      log.push({ t: Date.now(), method: req.method, path: u.pathname + u.search, status, bytes: body ? body.length : 0 });
      if (!quiet) console.log(req.method, u.pathname + u.search, status, body ? body.length : 0);
    };
    const forced = state.fail ? state.fail(rel) : 0; // tests: make one path answer an error
    if (forced) return done(forced, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }, Buffer.from('forced ' + forced));
    if (rel === '/health') return done(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, Buffer.from('{"ok":true}'));
    if (rel === '/admin' || rel.startsWith('/admin/')) return done(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }, Buffer.from(`<!doctype html><title>admin</title><p id="n">${log.length}</p>`));
    if (rel === '/ws') return done(426, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }, Buffer.from('upgrade required'));
    if (req.method !== 'GET' && req.method !== 'HEAD') return done(405, { 'Content-Type': 'text/plain' }, Buffer.from('method not allowed'));
    if (rel.endsWith('/')) rel += 'index.html';
    const isAsset = rel.startsWith('/assets/');
    const f = fileIn(state.root, rel) || (isAsset ? fileIn(state.previous, rel) : null);
    const base = {
      'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': siteCsp(ws), 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
    };
    if (!f) return done(404, { ...base, 'Content-Type': 'text/html; charset=utf-8', ...(isAsset ? {} : { 'Cache-Control': 'no-cache' }) }, Buffer.from('<html><body><h1>404 Not Found</h1></body></html>'));
    const ext = path.extname(f.p).toLowerCase();
    const wantsGzip = GZIP.has(ext) && f.st.size >= 1024 && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
    const strong = `"${Math.floor(f.st.mtimeMs / 1000).toString(16)}-${f.st.size.toString(16)}"`;
    const etag = wantsGzip ? 'W/' + strong : strong;
    const lastModified = new Date(Math.floor(f.st.mtimeMs / 1000) * 1000).toUTCString();
    const headers = {
      ...base,
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Cache-Control': isAsset ? 'public, max-age=31536000, immutable' : rel === '/index.html' ? state.pageCache : 'no-cache',
      ETag: etag, 'Last-Modified': lastModified,
      ...(GZIP.has(ext) ? { Vary: 'Accept-Encoding' } : {}),
    };
    const inm = req.headers['if-none-match'];
    const ims = req.headers['if-modified-since'];
    const same = inm ? inm.split(',').some((t) => t.trim().replace(/^W\//, '') === strong) : ims ? Date.parse(ims) >= Date.parse(lastModified) : false;
    if (same) return done(304, headers, null);
    let body = fs.readFileSync(f.p);
    if (wantsGzip) {
      const key = `${f.p}:${f.st.mtimeMs}:${f.st.size}`;
      if (!gz.has(key)) gz.set(key, zlib.gzipSync(body, { level: 5 }));
      body = gz.get(key);
      headers['Content-Encoding'] = 'gzip';
    }
    headers['Content-Length'] = body.length;
    return done(200, headers, body);
  }

  let server = null;
  async function up() {
    if (server) return;
    server = http.createServer(handle);
    server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
    await new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', ok); });
  }
  /** Stop listening and drop every open connection: from the browser's side the network is gone. */
  async function down() {
    if (!server) return;
    const s = server; server = null;
    for (const k of sockets) k.destroy();
    await new Promise((ok) => s.close(ok));
  }
  await up();
  return {
    port, url: `http://127.0.0.1:${port}/`, log,
    setRoot(dir, prev = null) { state.root = path.resolve(dir); state.previous = prev ? path.resolve(prev) : null; },
    get root() { return state.root; },
    /** fn(path) -> a status code to answer with instead of the file, or 0. null clears it. */
    setFail(fn) { state.fail = fn; },
    /** tests: what a badly configured host would send for the page, e.g. 'max-age=600'. Default 'no-cache' (nginx). */
    setPageCache(v) { state.pageCache = v || 'no-cache'; },
    up, down, close: down,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const a = process.argv.slice(2);
  const opt = (n, d) => { const i = a.indexOf('--' + n); return i >= 0 ? a[i + 1] : d; };
  const s = await startServer({ port: Number(opt('port', 8690)), root: opt('root', 'dist'), previous: opt('previous', null), ws: opt('ws', ''), quiet: a.includes('--quiet') });
  console.log(`serving ${s.root} at ${s.url} (pid ${process.pid})`);
}
