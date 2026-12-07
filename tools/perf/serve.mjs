// Static server for timing runs: serves a build folder the way production nginx does
// (deploy/files/nginx-unrsim.conf.in: gzip level 5, min 1024 bytes, for css/js/json/svg/text/octet-stream; other types
// as they are). `vite preview` sends everything uncompressed, which would overstate the bytes on the wire.
// Responses are compressed once and kept in memory, so the server's own gzip time is not in the page's timings.
//   node tools/perf/serve.mjs <dir> <port> [host]      host: 127.0.0.1 unless given (a browser on another machine of the
//   tailnet needs the tailnet address)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const [dir, port = '8950', host = '127.0.0.1'] = process.argv.slice(2);
if (!dir) { console.error('usage: node tools/perf/serve.mjs <dir> <port>'); process.exit(2); }
const root = path.resolve(dir);
const TYPES = {
  '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.txt': 'text/plain', '.bin': 'application/octet-stream',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ktx2': 'image/ktx2',
  '.glb': 'model/gltf-binary', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon', '.wasm': 'application/wasm',
};
const GZIP = new Set(['text/css', 'application/javascript', 'application/json', 'image/svg+xml', 'text/plain', 'application/octet-stream']);
const cache = new Map();
function load(file) {
  let c = cache.get(file);
  if (c) return c;
  const body = fs.readFileSync(file);
  const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const gz = GZIP.has(type) && body.length >= 1024 ? zlib.gzipSync(body, { level: 5 }) : null;
  c = { body, gz, type };
  cache.set(file, c);
  return c;
}
http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(root, p);
  if (!file.startsWith(root) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  const c = load(file);
  const h = { 'Content-Type': c.type, 'Cache-Control': p.startsWith('/assets/') || /^\/real\/[0-9a-f]{64}\//.test(p) ? 'public, max-age=31536000, immutable' : 'no-cache' };
  const useGz = c.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  if (c.gz) h.Vary = 'Accept-Encoding';
  if (useGz) h['Content-Encoding'] = 'gzip';
  const body = useGz ? c.gz : c.body;
  h['Content-Length'] = body.length;
  res.writeHead(200, h);
  res.end(req.method === 'HEAD' ? undefined : body);
}).listen(Number(port), host, () => console.log(`serving ${root} on http://${host}:${port}/`));
