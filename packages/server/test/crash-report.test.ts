import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../src/store.ts';
import { CrashWatch, supabaseCrashSink } from '../src/crash-report.ts';

test('a server that stopped beating is reported once by the next one', async () => {
  let now = 1_000_000;
  const store = new MemoryStore(() => now);
  const reports: string[] = [];
  const sink = async (m: string) => { reports.push(m); };
  const a = new CrashWatch(store, sink, 'a', { now: () => now, deadMs: 120000 });
  assert.equal(await a.start(), 0);
  await a.stop().then(() => undefined); // clean stop: nothing to report
  const b = new CrashWatch(store, sink, 'b', { now: () => now, deadMs: 120000 });
  assert.equal(await b.start(), 0);
  assert.equal(reports.length, 0);
  // b dies without stop(); c starts while b's beat is fresh (a deploy overlap): no report.
  now += 30000;
  const c = new CrashWatch(store, sink, 'c', { now: () => now, deadMs: 120000 });
  assert.equal(await c.start(), 0);
  // Two minutes of silence from b: c reports it, once.
  now += 150000;
  assert.equal(await c.sweep(), 1);
  assert.equal(await c.sweep(), 0);
  assert.equal(reports.length, 1);
  assert.match(reports[0], /without shutting down/);
  await c.stop();
});

test('a crash reported by the process itself is not reported again', async () => {
  const store = new MemoryStore();
  const reports: string[] = [];
  const a = new CrashWatch(store, async (m) => { reports.push(m); }, 'a');
  await a.start();
  await a.crashed();
  const b = new CrashWatch(store, async (m) => { reports.push(m); }, 'b');
  assert.equal(await b.start(), 0);
  await b.stop();
  assert.equal(reports.length, 0);
});

test('the Supabase sink posts to status_report_crash and never throws', async () => {
  const calls: { url: string; body: string }[] = [];
  const ok = supabaseCrashSink('https://x.supabase.co/', 'key', (async (url: string, init: RequestInit) => {
    calls.push({ url, body: String(init.body) });
    return new Response('', { status: 204 });
  }) as typeof fetch);
  await ok('boom', 'stack', 'game server');
  assert.equal(calls[0].url, 'https://x.supabase.co/rest/v1/rpc/status_report_crash');
  assert.deepEqual(JSON.parse(calls[0].body), { p_message: 'boom', p_detail: 'stack', p_where: 'game server' });
  const failing = supabaseCrashSink('https://x', 'k', (async () => { throw new Error('offline'); }) as typeof fetch);
  await failing('boom');
});
