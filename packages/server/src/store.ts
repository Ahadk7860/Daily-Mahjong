// Live table state: small keys, lists and sets. Redis in production so tables
// survive a restart or a deploy; an in-memory map for tests and local play.
import { Redis } from 'ioredis';

export interface Store {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  del(...keys: string[]): Promise<void>;
  rpush(key: string, value: string): Promise<void>;
  lrange(key: string): Promise<string[]>;
  sadd(key: string, member: string): Promise<void>;
  srem(key: string, member: string): Promise<void>;
  smembers(key: string): Promise<string[]>;
  // Take or renew a lease: true when `owner` holds `key` for the next `ttlMs`.
  acquire(key: string, owner: string, ttlMs: number): Promise<boolean>;
  // Give a lease up, only if `owner` still holds it.
  release(key: string, owner: string): Promise<void>;
  close(): Promise<void>;
}

export class MemoryStore implements Store {
  private values = new Map<string, string>();
  private lists = new Map<string, string[]>();
  private sets = new Map<string, Set<string>>();
  private leases = new Map<string, { owner: string; until: number }>();
  private now: () => number;

  constructor(now: () => number = Date.now) { this.now = now; }

  async get(key: string) { return this.values.get(key) ?? null; }
  async set(key: string, value: string) { this.values.set(key, value); }
  async del(...keys: string[]) { for (const k of keys) { this.values.delete(k); this.lists.delete(k); this.sets.delete(k); } }
  async rpush(key: string, value: string) { const l = this.lists.get(key) ?? []; l.push(value); this.lists.set(key, l); }
  async lrange(key: string) { return (this.lists.get(key) ?? []).slice(); }
  async sadd(key: string, member: string) { const s = this.sets.get(key) ?? new Set(); s.add(member); this.sets.set(key, s); }
  async srem(key: string, member: string) { this.sets.get(key)?.delete(member); }
  async smembers(key: string) { return [...(this.sets.get(key) ?? [])]; }
  async acquire(key: string, owner: string, ttlMs: number) {
    const held = this.leases.get(key);
    if (held && held.owner !== owner && held.until > this.now()) return false;
    this.leases.set(key, { owner, until: this.now() + ttlMs });
    return true;
  }
  async release(key: string, owner: string) { if (this.leases.get(key)?.owner === owner) this.leases.delete(key); }
  async close() { /* nothing to close */ }
}

// Take a free lease or renew our own, in one round trip.
const ACQUIRE = `local held = redis.call('get', KEYS[1])
if held == ARGV[1] then redis.call('pexpire', KEYS[1], ARGV[2]) return 1 end
if held then return 0 end
redis.call('set', KEYS[1], ARGV[1], 'PX', ARGV[2]) return 1`;
const RELEASE = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`;

export class RedisStore implements Store {
  private redis: Redis;
  private prefix: string;

  constructor(url: string, prefix = 'mj:') {
    this.redis = new Redis(url, { maxRetriesPerRequest: 3, enableReadyCheck: true });
    this.redis.on('error', (err: Error) => console.error(JSON.stringify({ level: 'error', msg: 'redis', error: err.message })));
    this.prefix = prefix;
  }

  private k(key: string) { return this.prefix + key; }

  async get(key: string) { return this.redis.get(this.k(key)); }
  async set(key: string, value: string) { await this.redis.set(this.k(key), value); }
  async del(...keys: string[]) { if (keys.length) await this.redis.del(...keys.map(k => this.k(k))); }
  async rpush(key: string, value: string) { await this.redis.rpush(this.k(key), value); }
  async lrange(key: string) { return this.redis.lrange(this.k(key), 0, -1); }
  async sadd(key: string, member: string) { await this.redis.sadd(this.k(key), member); }
  async srem(key: string, member: string) { await this.redis.srem(this.k(key), member); }
  async smembers(key: string) { return this.redis.smembers(this.k(key)); }
  async acquire(key: string, owner: string, ttlMs: number) {
    return (await this.redis.eval(ACQUIRE, 1, this.k(key), owner, String(ttlMs))) === 1;
  }
  async release(key: string, owner: string) { await this.redis.eval(RELEASE, 1, this.k(key), owner); }
  async close() { await this.redis.quit().catch(() => undefined); }
}
