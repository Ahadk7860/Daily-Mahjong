// The Redis store against a real Redis: REDIS_URL if set (CI), else a local
// redis-server if one is installed, else skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { connect, createServer } from 'node:net';
import { RedisStore } from '../src/index.ts';
import { restartMidGame, sleep } from './helpers.ts';

let url = process.env.REDIS_URL ?? '';
let child: ChildProcess | null = null;
if (!url && spawnSync('redis-server', ['--version']).status === 0) {
  // Ask the system for a free port rather than guessing one.
  const port = await new Promise<number>(resolve => {
    const probe = createServer();
    probe.listen(0, '127.0.0.1', () => { const { port } = probe.address() as { port: number }; probe.close(() => resolve(port)); });
  });
  child = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no', '--bind', '127.0.0.1'], { stdio: 'ignore' });
  url = `redis://127.0.0.1:${port}`;
  // Wait until it answers.
  for (let i = 0; i < 100; i++) {
    const up = await new Promise<boolean>(resolve => {
      const sock = connect(port, '127.0.0.1');
      sock.once('connect', () => { sock.destroy(); resolve(true); });
      sock.once('error', () => resolve(false));
    });
    if (up) break;
    await sleep(50);
  }
}
const skip = url ? false : 'no Redis available';
const prefix = () => `test:${Date.now()}:${Math.random().toString(36).slice(2)}:`;

test('RedisStore keeps values, lists, sets and leases', { skip }, async () => {
  const s = new RedisStore(url, prefix());
  assert.equal(await s.get('a'), null);
  await s.set('a', '1');
  assert.equal(await s.get('a'), '1');
  await s.rpush('l', 'x'); await s.rpush('l', 'y');
  assert.deepEqual(await s.lrange('l'), ['x', 'y']);
  await s.sadd('s', 'm'); await s.sadd('s', 'n'); await s.srem('s', 'm');
  assert.deepEqual(await s.smembers('s'), ['n']);
  await s.del('a', 'l', 's');
  assert.equal(await s.get('a'), null);
  assert.deepEqual(await s.lrange('l'), []);

  assert.equal(await s.acquire('owner', 'one', 200), true);
  assert.equal(await s.acquire('owner', 'two', 200), false, 'held by someone else');
  assert.equal(await s.acquire('owner', 'one', 200), true, 'the holder can renew');
  await s.release('owner', 'two');
  assert.equal(await s.acquire('owner', 'two', 200), false, 'only the holder can release');
  await s.release('owner', 'one');
  assert.equal(await s.acquire('owner', 'two', 100), true);
  await sleep(150);
  assert.equal(await s.acquire('owner', 'one', 100), true, 'a lease runs out on its own');
  await s.release('owner', 'one');
  await s.close();
});

test('with Redis: a deploy mid-hand moves the table to the new process', { skip }, async () => {
  const s = new RedisStore(url, prefix());
  await restartMidGame('drain', s);
  assert.deepEqual(await s.smembers('outbox'), []);
  await s.close();
});

test('with Redis: a crash mid-hand is rebuilt from the saved actions', { skip }, async () => {
  const s = new RedisStore(url, prefix());
  await restartMidGame('kill', s);
  await s.close();
});

test.after(() => { child?.kill(); });
