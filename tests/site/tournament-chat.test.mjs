// Tonight's tournament chat must never look like it lost your message. A page the browser brings
// back (Back button, a sleeping tab, the network returning) catches up at once, and the list is never
// read from the browser's cache. (15 Dec: a sent message looked gone after going back to the page,
// because the page showed its old list and waited up to 30 s for the next poll.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// The page imports by site path (/lib/...): map those to the repo for this test.
const root = new URL('../../', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    if (spec.startsWith('/') && !spec.startsWith('//')) return next(${JSON.stringify(root)} + spec.slice(1), ctx);
    return next(spec, ctx);
  }`)}`);

// A small stand-in for the parts of the DOM the chat uses.
class Node {
  constructor(tag) { this.tagName = tag; this.children = []; this.attrs = {}; this.listeners = {}; this.hidden = false; this.textContent = ''; this.value = ''; this.scrollTop = 0; this.scrollHeight = 0; this.clientHeight = 0; this.className = ''; this.dataset = {}; }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(t, f) { (this.listeners[t] ??= []).push(f); }
  append(...kids) { for (const k of kids) { if (typeof k === 'string') this.textContent += k; else { k.parent = this; this.children.push(k); } } }
  replaceChildren() { this.children = []; }
  get firstElementChild() { return this.children[0]; }
  remove() { const p = this.parent; if (p) p.children.splice(p.children.indexOf(this), 1); }
  querySelector(sel) { return this.all().find((n) => sel.startsWith('.') && n.className.split(' ').includes(sel.slice(1))) ?? null; }
  querySelectorAll() { return []; }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  focus() {}
  get text() { return this.textContent + this.children.map((c) => c.text).join(' '); }
}

function setup() {
  const events = {};
  const doc = { hidden: false, createElement: (t) => new Node(t), querySelector: () => null, addEventListener: (t, f) => { (events['doc:' + t] ??= []).push(f); } };
  const win = { document: doc, addEventListener: (t, f) => { (events[t] ??= []).push(f); } };
  globalThis.document = doc;
  globalThis.MAHJONG8_CONFIG = { supabaseUrl: 'https://db.test', supabaseAnonKey: 'anon' };
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const rows = [];
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const after = Number(new URL(url).searchParams.get('id')?.replace('gt.', '') ?? 0);
    const out = rows.filter((r) => r.id > after);
    return { ok: true, json: async () => (after ? out : out.slice().reverse().slice(0, 80)) };
  };
  const fire = async (t, e = {}) => { for (const f of events[t] ?? []) f(e); await new Promise((r) => setTimeout(r, 0)); await new Promise((r) => setTimeout(r, 0)); };
  return { doc, win, rows, calls, fetchImpl, fire, events };
}

const row = (id, name, body) => ({ id, name, body, created_at: new Date(Date.UTC(2026, 11, 15, 5, 26, id % 60)).toISOString() });

test('a page brought back by the browser shows messages sent while it was away, at once', async () => {
  const { mountTournamentChat } = await import('../../tournaments/chat.js');
  const t = setup();
  for (let i = 1; i <= 5; i++) t.rows.push(row(i, 'pho_phil', `line ${i}`));
  const mount = new Node('div');
  const chat = mountTournamentChat({ getAccount: () => null, mount, win: t.win, fetchImpl: t.fetchImpl });
  await new Promise((r) => setTimeout(r, 0));
  assert.match(mount.text, /line 5/);

  // You send a message from another page, then go Back to this one.
  t.rows.push(row(6, 's', 'yay'));
  await t.fire('pageshow', { persisted: true });
  assert.match(mount.text, /yay/, 'your message shows the moment the page is back');

  // A sleeping tab woken up catches up the same way.
  t.rows.push(row(7, 'FATBOY', 'FAT'));
  for (const f of t.events['doc:visibilitychange'] ?? []) f();
  await new Promise((r) => setTimeout(r, 0)); await new Promise((r) => setTimeout(r, 0));
  assert.match(mount.text, /FAT\b/);
  chat.stop();
});

test('the chat list is never read from the browser cache', async () => {
  const { mountTournamentChat } = await import('../../tournaments/chat.js');
  const t = setup();
  t.rows.push(row(1, 's', 'hi'));
  const chat = mountTournamentChat({ getAccount: () => null, mount: new Node('div'), win: t.win, fetchImpl: t.fetchImpl });
  await new Promise((r) => setTimeout(r, 0));
  await t.fire('online');
  assert.ok(t.calls.length >= 2);
  for (const c of t.calls) assert.equal(c.init?.cache, 'no-store', c.url);
  chat.stop();
});
