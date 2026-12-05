// The server half of the load test: a real game server in its own process, so
// the driver's work never hides a slow server and a crash is a real crash.
// Started by load-test.ts; not for production use (sign-in is the dev token).
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { GameServer, MemoryBackend, MemoryStore, RedisStore } from '../src/index.ts';

const env = process.env;
const store = env.REDIS_URL ? new RedisStore(env.REDIS_URL, env.REDIS_PREFIX ?? 'load:') : new MemoryStore();
const backend = new MemoryBackend();
const server = new GameServer({ backend, store, origins: ['*'], quiet: true, resumeDelayMs: 3000, tournamentPollMs: 0 });
const port = await server.listen(Number(env.PORT) || 0, '127.0.0.1');
const lag = monitorEventLoopDelay({ resolution: 10 });
lag.enable();

type Command = { cmd: 'create'; id: string; users: { id: string; name: string }[]; maxHands: number } | { cmd: 'drain' } | { cmd: 'stats' };

process.on('message', async (m: Command) => {
  try {
    if (m.cmd === 'create') {
      await server.createRoom({ id: m.id, kind: 'tournament', startAfterMs: 2000, seats: m.users.map(u => ({ user: { ...u, guest: false } })), config: { maxHands: m.maxHands, minFaan: 3 } });
      process.send!({ ev: 'created', id: m.id });
    } else if (m.cmd === 'stats') {
      const mem = process.memoryUsage();
      process.send!({ ev: 'stats', rooms: server.rooms.size, hands: backend.hands.size, rssMb: Math.round(mem.rss / 1048576), heapMb: Math.round(mem.heapUsed / 1048576),
        lagP50: lag.percentile(50) / 1e6, lagP99: lag.percentile(99) / 1e6, lagMax: lag.max / 1e6 });
      lag.reset();
    } else if (m.cmd === 'drain') {
      await server.drain();
      process.exit(0);
    }
  } catch (err) { process.send!({ ev: 'error', error: String(err) }); }
});
process.on('SIGTERM', () => { void server.drain().then(() => process.exit(0)); });
process.send!({ ev: 'ready', port });
