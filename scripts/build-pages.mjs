// Bundles the signed-in pages' scripts into hashed files under build/, and writes their
// <script> and <link rel="modulepreload"> tags into each page.
//
// Why: unhashed scripts are re-checked with the server on every visit (one round trip each, 0.2
// to 0.6 s from Asia), and sign-in pulled in about 25 small modules plus nine supabase-js files
// from a CDN. Built, a page loads a handful of files whose names change when their content does,
// so the host can let browsers keep them for a year without asking (see _headers, vercel.json).
//
// One esbuild run covers every page, so modules shared between pages (sign-in, supabase-js, the
// menu) become shared files and are downloaded once for the whole site.
//
// The site has no build step on its host, so build/ and the page tags are committed;
// `--check` fails when either is out of date with the sources.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, rmSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outdir = join(root, 'build');

// Every page here loads the account button, its own script and the menu, in that order.
// `account` pages also fetch sign-in's code and supabase-js at once (a returning player is
// almost always signed in there); the others fetch it only when someone signs in.
export const PAGES = [
  { page: 'account', script: 'account/account.js', account: true },
  { page: 'settings', script: 'settings/settings.js', account: true },
  { page: 'friends', script: 'friends/friends.js', account: true },
  { page: 'inbox', script: 'inbox/inbox.js', account: true },
  { page: 'profile', script: 'profile/profile.js', account: true },
  { page: 'tournaments', script: 'tournaments/tournaments.js', account: false },
  { page: 'lobby', script: 'lobby/lobby.js', account: false },
  // Your coach: reviewed hands and the chat. Sign-in's code is fetched only for a player who is signed in.
  { page: 'coach', script: 'coach/coach.js', account: false },
  // The new-player welcome: its own script only (no header button, no menu or rail).
  { page: 'welcome', script: 'welcome/welcome.js', account: true, alone: true },
  // The ad landing page: nothing loads with the page. It is only told where its sign-up script
  // is, and fetches it once the page is on screen (`lazy`).
  { page: 'go', script: 'go/signup.js', lazy: true },
  // The guides: only the menu and rail, no sign-in button (`script: null`, `menuOnly`).
  { page: 'learn', script: null, menuOnly: true },
  { page: 'learn/hong-kong', script: null, menuOnly: true },
  { page: 'learn/american', script: null, menuOnly: true },
  { page: 'tournaments/rules', script: null, menuOnly: true },
  // American Mahjong's own pages: the menu and rail like the guides (its tables live in american/play/).
  { page: 'american', script: null, menuOnly: true },
  { page: 'american/card', script: null, menuOnly: true },
  { page: 'american/rules', script: null, menuOnly: true },
  { page: 'american/tournaments', script: null, menuOnly: true },
];
const SHARED = ['account-ui.js', 'site-nav.js'];
const START = '<!-- build:modules (written by `npm run build`, do not edit) -->';
const END = '<!-- /build:modules -->';

// Pages import site files by their address ('/account/dom.js'): read those from the repo.
// The swap: built pages take supabase-js from the npm package, bundled, not from the CDN.
const sitePaths = {
  name: 'site-paths',
  setup(b) {
    b.onResolve({ filter: /^\/[^/]/ }, (args) => (args.kind === 'entry-point' || args.path.startsWith(root)
      ? undefined : { path: join(root, args.path) }));
    b.onLoad({ filter: /lib[\\/]account[\\/]supabase-js\.js$/ }, () => ({
      contents: "export function loadSupabaseJs() { return import('@supabase/supabase-js'); }\n",
      resolveDir: root,
      loader: 'js',
    }));
  },
};

async function bundle() {
  const entryPoints = [...SHARED, ...PAGES.map((p) => p.script).filter(Boolean)].map((f) => join(root, f));
  const result = await build({
    entryPoints,
    outdir,
    outbase: root,
    bundle: true,
    splitting: true,
    format: 'esm',
    target: 'es2020',
    minify: true,
    legalComments: 'none',
    entryNames: '[dir]/[name]-[hash]',
    chunkNames: 'chunks/[name]-[hash]',
    metafile: true,
    write: false,
    logLevel: 'warning',
    plugins: [sitePaths],
    // The language files are loaded by name at run time (i18n.js); leave them as they are.
    external: ['/lang/*'],
  });
  const files = new Map(result.outputFiles.map((f) => [relative(root, f.path).split('\\').join('/'), f.text]));
  return { files, meta: result.metafile };
}

// The output file for an entry, and everything it imports, statically or (if asked) lazily.
function graph(meta, entry, { lazy }) {
  const outputs = meta.outputs;
  const byEntry = Object.keys(outputs).find((o) => outputs[o].entryPoint
    && resolve(root, outputs[o].entryPoint) === join(root, entry));
  if (!byEntry) throw new Error('no output for ' + entry);
  const seen = new Set();
  const walk = (out) => {
    if (seen.has(out)) return;
    seen.add(out);
    for (const imp of outputs[out].imports) {
      if (imp.external) continue;
      if (imp.kind === 'import-statement' || (lazy && imp.kind === 'dynamic-import')) walk(imp.path);
    }
  };
  walk(byEntry);
  return { main: byEntry, all: [...seen] };
}

function tagsFor(meta, p) {
  const url = (out) => '/' + out;
  if (p.lazy) {
    return [START, `<script>window.CM_GO_SIGNUP=${JSON.stringify(url(graph(meta, p.script, { lazy: false }).main))}</script>`, END].join('\n');
  }
  const scripts = (p.alone ? [p.script] : p.menuOnly ? [SHARED[1]] : [SHARED[0], p.script, SHARED[1]]).map((e) => graph(meta, e, { lazy: false }));
  const preload = new Set();
  for (const s of scripts) for (const o of s.all) if (o !== s.main) preload.add(o);
  if (p.account) for (const o of graph(meta, p.alone ? p.script : SHARED[0], { lazy: true }).all) preload.add(o);
  for (const s of scripts) preload.delete(s.main);
  // The other pages' scripts, fetched when the browser is idle, so the first click to another tab
  // finds its code already here (the files never change, so this costs one download per deploy).
  const mine = new Set([...preload, ...scripts.map((s) => s.main)]);
  const others = new Set();
  for (const q of PAGES) if (q !== p && q.script && !q.lazy) for (const o of graph(meta, q.script, { lazy: false }).all) if (!mine.has(o)) others.add(o);
  return [
    START,
    ...[...preload].sort().map((o) => `<link rel="modulepreload" href="${url(o)}">`),
    ...[...others].sort().map((o) => `<link rel="prefetch" href="${url(o)}" as="script" crossorigin>`),
    // The menu and side rail block the first paint (Chrome): its file is cached for a year, and
    // a page that paints before the rail is drawn shows an empty strip that then fills in.
    ...scripts.map((s, i) => `<script type="module" src="${url(s.main)}"${i === scripts.length - 1 ? ' blocking="render"' : ''}></script>`),
    END,
  ].join('\n');
}

function withTags(html, tags, page) {
  const a = html.indexOf(START);
  const b = html.indexOf(END);
  if (a < 0 || b < a) throw new Error(page + '/index.html has no build:modules block');
  return html.slice(0, a) + tags + html.slice(b + END.length);
}

// Stylesheets and plain <script src> files on these pages get the same treatment: a copy under
// build/s/ whose name carries a hash of its content. The tag keeps the source address in
// data-src, so the next build knows which file to copy again.
const STATIC_TAG = /<(link rel="stylesheet" href|script src)="(\/[^"]+)"(?: data-src="(\/[^"]+)")?/g;

// url('font.ttf') in a stylesheet is relative to the stylesheet: make it absolute, so the copy
// in build/s/ still finds it.
function absoluteUrls(css, from) {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (all, q, ref) => {
    if (/^(data:|https?:|\/|#)/.test(ref)) return all;
    return `url(${q}${new URL(ref, 'https://x' + from).pathname}${q})`;
  });
}

function staticCopies(html, files) {
  return html.replace(STATIC_TAG, (all, kind, href, dataSrc) => {
    const src = dataSrc ?? href;
    if (!dataSrc && href.startsWith('/build/')) return all;
    let text = readFileSync(join(root, src.slice(1)), 'utf8');
    if (src.endsWith('.css')) text = absoluteUrls(text, src);
    const hash = createHash('sha256').update(text).digest('hex').slice(0, 10);
    const out = 'build/s' + src.replace(/(\.[a-z]+)$/, `-${hash}$1`);
    files.set(out, text);
    return `<${kind}="/${out}" data-src="${src}"`;
  });
}

function listDir(dir) {
  const out = [];
  let names = [];
  try { names = readdirSync(dir); } catch { return out; }
  for (const n of names) {
    const full = join(dir, n);
    if (statSync(full).isDirectory()) out.push(...listDir(full));
    else out.push(relative(root, full).split('\\').join('/'));
  }
  return out;
}

const check = process.argv.includes('--check');
const { files, meta } = await bundle();
const pages = new Map();
for (const p of PAGES) {
  const file = join(root, p.page, 'index.html');
  pages.set(file, staticCopies(withTags(readFileSync(file, 'utf8'), tagsFor(meta, p), p.page), files));
}

if (check) {
  const stale = [];
  const have = new Set(listDir(outdir));
  for (const [name, text] of files) {
    let current = null;
    try { current = readFileSync(join(root, name), 'utf8'); } catch { /* missing */ }
    if (current !== text) stale.push(name);
    have.delete(name);
  }
  for (const extra of have) stale.push(extra + ' (no longer built)');
  for (const [file, html] of pages) if (readFileSync(file, 'utf8') !== html) stale.push(relative(root, file));
  if (stale.length) {
    console.error('Out of date, run `npm run build` and commit the result:\n  ' + stale.join('\n  '));
    process.exit(1);
  }
  console.log(`build/ and ${pages.size} pages are up to date`);
} else {
  rmSync(outdir, { recursive: true, force: true });
  for (const [name, text] of files) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  for (const [file, html] of pages) writeFileSync(file, html);
  const kb = [...files.values()].reduce((n, t) => n + t.length, 0) / 1024;
  console.log(`wrote ${files.size} files to build/ (${kb.toFixed(0)} KB) and ${pages.size} pages`);
}
