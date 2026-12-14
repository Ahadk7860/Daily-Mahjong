// Entry point: read the environment, start the server, drain on SIGTERM.
//
//   PORT                        port to listen on (Railway sets it)
//   ALLOWED_ORIGINS             comma-separated site origins allowed to connect, e.g. https://cloudmahjong.com
//   REDIS_URL                   live table state; without it tables live in memory and die with the process
//   SUPABASE_URL                with SUPABASE_SERVICE_ROLE_KEY: sign-in checks and finished hands
//   SUPABASE_SERVICE_ROLE_KEY   server only; never ship it to a browser
//   SUPABASE_JWT_SECRET         only for a project still on legacy shared-secret tokens
//   TRUST_PROXY=1               the host's proxy sets x-real-ip (on by default on Railway); used only to compare entrants' addresses
//   GUEST_ROOMS=0               rooms with friends need an account (by default a visitor plays on a guest pass)
//   GUEST_SECRET                signs guest passes; without it one is made and kept in Redis
//   DEV_AUTH=1                  local play without Supabase: tokens are "dev:<id>:<name>"
//   MAX_SOCKETS                 connections open at once across everyone (default 6000)
//   MAX_SOCKETS_PER_ADDRESS     connections open at once from one address (default 100 behind a proxy, else no limit; 0 = no limit)
import { GameServer } from './server.ts';
import './american.ts';                 // this server also runs American tables
import { MemoryBackend, SupabaseBackend } from './backend.ts';
import type { Backend } from './backend.ts';
import { MemoryStore, RedisStore } from './store.ts';

const env = process.env;
const dev = env.DEV_AUTH === '1';

let backend: Backend;
if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
  backend = new SupabaseBackend({ url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY, jwtSecret: env.SUPABASE_JWT_SECRET });
} else if (dev) {
  backend = new MemoryBackend();
} else {
  console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, or DEV_AUTH=1 for local play.');
  process.exit(1);
}

const origins = (env.ALLOWED_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean);
if (!origins.length) {
  if (!dev) { console.error('Set ALLOWED_ORIGINS to the site origin(s) allowed to connect.'); process.exit(1); }
  origins.push('*');
}

const store = env.REDIS_URL ? new RedisStore(env.REDIS_URL) : new MemoryStore();
// On Railway the caller's address arrives in a header set by its proxy.
const trustProxy = env.TRUST_PROXY === '1' || (env.TRUST_PROXY !== '0' && !!env.RAILWAY_ENVIRONMENT);
const limit = (value: string | undefined, fallback: number) => { const n = Number(value); return value !== undefined && value !== '' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback; };
const server = new GameServer({ backend, store, origins, trustProxy, guests: env.GUEST_ROOMS !== '0', guestSecret: env.GUEST_SECRET || undefined,
  maxSockets: limit(env.MAX_SOCKETS, 6000),
  // Only a proxy tells us who is calling; without one every caller looks alike, so there is no per-address limit.
  maxSocketsPerAddress: limit(env.MAX_SOCKETS_PER_ADDRESS, trustProxy ? 100 : 0) });
const port = await server.listen(Number(env.PORT) || 8787);
server.log('info', 'listening', { port, redis: !!env.REDIS_URL, supabase: backend instanceof SupabaseBackend, dev });
if (!env.REDIS_URL) server.log('warn', 'no REDIS_URL: tables will not survive a restart');

// A fault nobody caught. Say so in the log (the alerts read it) before anything else happens.
// A rejected promise is logged and the server carries on: one failed write must not end every table.
// A thrown error leaves the process in an unknown state, so the tables are saved and the host restarts it.
process.on('unhandledRejection', reason => {
  server.log('error', 'unhandled rejection', { error: reason instanceof Error ? (reason.stack ?? reason.message) : String(reason) });
});
process.on('uncaughtException', err => {
  server.log('error', 'uncaught exception, restarting', { error: err.stack ?? err.message });
  if (stopping) return;
  stopping = true;
  const force = setTimeout(() => process.exit(1), 10000);
  server.drain().then(() => store.close()).catch(() => undefined).then(() => { clearTimeout(force); process.exit(1); });
});

let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    server.log('info', 'draining', { signal });
    const force = setTimeout(() => process.exit(1), 20000);
    server.drain().then(() => store.close()).then(() => { clearTimeout(force); process.exit(0); }, err => { console.error(err); process.exit(1); });
  });
}
