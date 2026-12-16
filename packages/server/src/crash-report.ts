// Crash reports from the game server to the team's inbox.
//
// Reports go to the database function status_report_crash() (migration 20261216100100_status_monitor);
// the status-check Edge Function groups them and emails them, the first time at once and then at most
// once a day while the same crash keeps happening. Sending never throws and gives up after 3 seconds:
// a crash report must never be the thing that keeps a crashing server alive or slows a restart.
//
// A crash the process cannot report (killed for using too much memory, the machine pulled away) is
// caught on the next start instead: every running server keeps a heartbeat in the store and removes it
// when it shuts down cleanly. A heartbeat that went quiet without being removed is a server that died.
import type { Store } from './store.ts';

export type CrashSink = (message: string, detail?: string, where?: string) => Promise<void>;

export function supabaseCrashSink(url: string, serviceKey: string, fetchImpl: typeof fetch = fetch): CrashSink {
  return async (message, detail, where) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 3000);
    try {
      await fetchImpl(`${url.replace(/\/$/, '')}/rest/v1/rpc/status_report_crash`, {
        method: 'POST',
        headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ p_message: message.slice(0, 500), p_detail: detail?.slice(0, 4000) ?? null, p_where: where ?? null }),
        signal: ctl.signal,
      });
    } catch { /* nowhere to report to; the log line is still there */ } finally {
      clearTimeout(timer);
    }
  };
}

const SET = 'server:instances';
const beatKey = (id: string) => `server:beat:${id}`;

// Keeps this server's heartbeat and reports servers that died without shutting down cleanly.
export class CrashWatch {
  private timer: ReturnType<typeof setInterval> | null = null;
  private store: Store;
  private report: CrashSink;
  readonly id: string;
  private opts: { beatMs?: number; deadMs?: number; now?: () => number };

  constructor(store: Store, report: CrashSink, id: string, opts: { beatMs?: number; deadMs?: number; now?: () => number } = {}) {
    this.store = store;
    this.report = report;
    this.id = id;
    this.opts = opts;
  }

  private get now() { return (this.opts.now ?? Date.now)(); }

  // Register, then look for servers that stopped beating. Returns how many were found dead.
  async start(): Promise<number> {
    await this.beat();
    await this.store.sadd(SET, this.id);
    const dead = await this.sweep();
    const every = this.opts.beatMs ?? 30000;
    this.timer = setInterval(() => { this.beat().then(() => this.sweep()).catch(() => undefined); }, every);
    this.timer.unref?.();
    return dead;
  }

  private async beat() { await this.store.set(beatKey(this.id), String(this.now)); }

  async sweep(): Promise<number> {
    const deadMs = this.opts.deadMs ?? 120000;
    let dead = 0;
    for (const other of await this.store.smembers(SET)) {
      if (other === this.id) continue;
      const last = Number(await this.store.get(beatKey(other)));
      if (Number.isFinite(last) && last > 0 && this.now - last < deadMs) continue;
      // Remove first, so two servers sweeping at once report it only once in the common case.
      await this.store.srem(SET, other);
      await this.store.del(beatKey(other));
      dead++;
      const at = last > 0 ? new Date(last).toISOString() : 'unknown time';
      await this.report('Game server stopped without shutting down (killed, out of memory, or the machine was lost)',
        `Server ${other} last answered at ${at}. Tables were rebuilt from Redis by the server that replaced it.`, 'game server');
    }
    return dead;
  }

  // A clean shutdown: nothing to report next time.
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.store.srem(SET, this.id);
    await this.store.del(beatKey(this.id));
  }

  // A crash this process is reporting itself: leave without the next start reporting it again.
  async crashed(): Promise<void> { await this.stop(); }
}
