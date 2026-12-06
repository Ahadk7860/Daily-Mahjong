// A tiny static server for the table tests. No dependencies.
// It serves the repo root, answers the redirects listed in /_redirects (so /table/ behaves as on
// the real host), and can gzip text so byte counts resemble a real host.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.wav': 'audio/wav', '.ico': 'image/x-icon',
};
const TEXT = /^(text\/|application\/json|image\/svg)/;

function readRedirects(root) {
  let text = '';
  try { text = fs.readFileSync(path.join(root, '_redirects'), 'utf8'); } catch { return []; }
  const rules = [];
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const [from, to, code] = t.split(/\s+/);
    if (!from || !to) continue;
    // "/table/*" matches anything below; "/r/:code" captures one segment.
    const names = [];
    const re = new RegExp('^' + from.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\/\*$/, '(?:/.*)?').replace(/:([a-z]+)/gi, (_, n) => { names.push(n); return '([^/]+)'; }) + '/?$');
    rules.push({ re, to, names, code: Number(code) || 302 });
  }
  return rules;
}

export function startServer({ port = 4210, root = ROOT, gzip = true, redirects = true, delay = null } = {}) {
  const rules = redirects ? readRedirects(root) : [];
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      let p = decodeURIComponent(url.pathname);
      for (const r of rules) {
        const m = p.match(r.re);
        if (!m) continue;
        let to = r.to;
        r.names.forEach((n, i) => { to = to.replace(':' + n, m[i + 1]); });
        res.writeHead(r.code, { Location: to });
        res.end();
        return;
      }
      let file = path.join(root, p);
      if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
      let stat = fs.existsSync(file) ? fs.statSync(file) : null;
      if (stat && stat.isDirectory()) {
        if (!p.endsWith('/')) { res.writeHead(308, { Location: p + '/' + url.search }); res.end(); return; }
        file = path.join(file, 'index.html');
        stat = fs.existsSync(file) ? fs.statSync(file) : null;
      }
      if (!stat) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found'); return; }
      if (delay) await delay(p);
      const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
      const etag = `"${stat.size}-${Math.round(stat.mtimeMs)}"`;
      const head = { 'Content-Type': type, ETag: etag, 'Cache-Control': 'public, max-age=0, must-revalidate' };
      if (/\.[0-9a-f]{8}\.(webp|png|jpg)$|\/table3d\/vendor\//.test(p)) head['Cache-Control'] = 'public, max-age=31536000, immutable';
      if (p.endsWith('/sw.js')) head['Cache-Control'] = 'no-cache';
      if (req.headers['if-none-match'] === etag) { res.writeHead(304, head); res.end(); return; }
      let body = fs.readFileSync(file);
      if (gzip && TEXT.test(type) && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
        body = zlib.gzipSync(body, { level: 6 });
        head['Content-Encoding'] = 'gzip';
        head.Vary = 'Accept-Encoding';
      }
      head['Content-Length'] = body.length;
      res.writeHead(200, head);
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch (e) {
      res.writeHead(500); res.end(String(e));
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ server, port, url: `http://127.0.0.1:${port}`, close: () => new Promise(r => { server.closeAllConnections?.(); server.close(r); }) }));
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2]) || 4210;
  const s = await startServer({ port, gzip: !process.argv.includes('--raw') });
  console.log(`Serving ${ROOT} on ${s.url}`);
}
