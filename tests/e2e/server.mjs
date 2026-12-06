// A small static server for the end-to-end tests. No dependencies.
// It behaves like a static host: brotli/gzip for text, ETag + 304, index.html for folders,
// the redirects from _redirects, and (optionally) the header rules from _headers.
// Files without a rule get "public, max-age=0, must-revalidate", which is what Vercel sends by default.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.woff': 'font/woff', '.wav': 'audio/wav', '.mp3': 'audio/mpeg',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.map': 'application/json',
};
const COMPRESSIBLE = /^(text\/|application\/json|image\/svg|font\/ttf)/;
// Never served, like a real deploy would not expose them usefully to pages.
const HIDDEN = /^\/(\.git|node_modules)(\/|$)/;

function globToRegex(glob) {
  // _headers / _redirects style: * matches anything, :name matches one path segment.
  const src = glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '(?<splat>.*)').replace(/:([a-z]\w*)/gi, '(?<$1>[^/]+)');
  return new RegExp('^' + src + '$');
}

export function parseHeadersFile(text) {
  const rules = []; let cur = null;
  for (const raw of text.split('\n')) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    if (!/^\s/.test(raw)) { cur = { pattern: raw.trim(), re: globToRegex(raw.trim()), headers: [] }; rules.push(cur); }
    else if (cur) { const i = raw.indexOf(':'); if (i > 0) cur.headers.push([raw.slice(0, i).trim(), raw.slice(i + 1).trim()]); }
  }
  return rules;
}

export function parseRedirectsFile(text) {
  const rules = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [from, to, status] = line.split(/\s+/);
    if (from && to) rules.push({ from, to, status: Number(status) || 301, re: globToRegex(from) });
  }
  return rules;
}

/**
 * @param {{port?: number, root?: string, headers?: boolean, compress?: boolean, log?: (line: object) => void}} [options]
 *   headers: apply the repo's _headers rules (default true). compress: brotli/gzip text (default true).
 */
export async function startServer(options = {}) {
  const root = options.root ?? ROOT;
  const useHeaders = options.headers ?? true;
  const compress = options.compress ?? true;
  const read = name => { try { return fs.readFileSync(path.join(root, name), 'utf8'); } catch { return ''; } };
  const headerRules = parseHeadersFile(read('_headers'));
  const redirectRules = parseRedirectsFile(read('_redirects'));
  const cache = new Map();   // file path + encoding -> { body, etag, mtimeMs }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let pathname;
    try { pathname = decodeURIComponent(url.pathname); } catch { pathname = url.pathname; }
    const done = (status, headers, body) => {
      res.writeHead(status, headers); res.end(req.method === 'HEAD' ? undefined : body);
      options.log?.({ method: req.method, url: req.url, status, bytes: status === 200 && req.method !== 'HEAD' ? body.length : 0, cacheControl: headers['cache-control'] ?? '' });
    };
    if (pathname.includes('\0') || pathname.split('/').includes('..') || HIDDEN.test(pathname)) return done(404, {}, 'Not found');

    for (const r of redirectRules) {
      const m = r.re.exec(pathname);
      if (!m) continue;
      let to = r.to;
      for (const [k, v] of Object.entries(m.groups ?? {})) to = to.replace(':' + k, v ?? '');
      return done(r.status, { location: to, 'cache-control': 'public, max-age=0, must-revalidate' }, '');
    }

    let file = path.join(root, pathname);
    let stat = fs.statSync(file, { throwIfNoEntry: false });
    if (stat?.isDirectory()) {
      if (!pathname.endsWith('/')) return done(308, { location: pathname + '/' + url.search }, '');
      file = path.join(file, 'index.html'); stat = fs.statSync(file, { throwIfNoEntry: false });
    }
    if (!stat?.isFile()) return done(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=0, must-revalidate' }, 'Not found');

    const type = TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    const accept = String(req.headers['accept-encoding'] ?? '');
    const enc = compress && COMPRESSIBLE.test(type) && stat.size > 256 ? (/\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : '') : '';
    const key = file + '|' + enc;
    let hit = cache.get(key);
    if (!hit || hit.mtimeMs !== stat.mtimeMs) {
      const raw = fs.readFileSync(file);
      const body = enc === 'br' ? zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }) : enc === 'gzip' ? zlib.gzipSync(raw) : raw;
      hit = { body, mtimeMs: stat.mtimeMs, etag: '"' + crypto.createHash('sha1').update(raw).digest('hex').slice(0, 20) + '"' };
      cache.set(key, hit);
    }
    const headers = {
      'content-type': type, etag: hit.etag, 'cache-control': 'public, max-age=0, must-revalidate',
      ...(COMPRESSIBLE.test(type) ? { vary: 'Accept-Encoding' } : {}),
    };
    if (useHeaders) for (const r of headerRules) if (r.re.test(pathname)) for (const [k, v] of r.headers) headers[k.toLowerCase()] = v;
    if (req.headers['if-none-match'] === hit.etag) return done(304, headers, '');
    if (enc) headers['content-encoding'] = enc;
    headers['content-length'] = hit.body.length;
    done(200, headers, hit.body);
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(options.port ?? 0, '127.0.0.1', resolve); });
  const port = server.address().port;
  return { port, origin: `http://127.0.0.1:${port}`, close: () => new Promise(r => { server.closeAllConnections?.(); server.close(r); }) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 4100;
  const s = await startServer({ port, headers: !process.argv.includes('--no-headers'), compress: !process.argv.includes('--no-compress') });
  console.log(`Serving ${ROOT} at ${s.origin}`);
}
