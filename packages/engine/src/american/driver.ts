// The American table in this page, with bots in the other seats: the offline
// practice game. Online play uses the same NetDriver as the Hong Kong table.
import { AmericanTable } from './table.ts';
import type { AmTableConfig, AmTableState } from './table.ts';
import type { SeatSetup } from '../table.ts';
import { mulberry32 } from '../rng.ts';
import type { Driver, DriverStatus } from '../driver.ts';
import type { Action, ServerMsg } from '../protocol.ts';
import type { AmAction } from './protocol.ts';

export interface AmLocalOptions {
  seat?: number;
  names?: string[];
  skill?: number;
  charleston?: boolean;
  auto?: boolean;              // a bot plays the player's seat too (tests and demos)
  speed?: number;              // 1 = normal, 0 = no waiting
  seed?: number;
  maxHands?: number;
  state?: AmTableState;
}

export class AmLocalDriver implements Driver {
  onMessage: ((msg: ServerMsg) => void) | null = null;
  onStatus: ((status: DriverStatus) => void) | null = null;
  readonly seat: number;
  readonly table: AmericanTable;
  private closed = false;
  private readonly restored: boolean;

  constructor(opts: AmLocalOptions = {}) {
    const seat = this.seat = opts.seat ?? 0;
    const speed = opts.speed ?? 1;
    const names = opts.names ?? ['You', 'Rosa', 'Leon', 'May'];
    const seeds = mulberry32((opts.seed ?? Math.floor(Math.random() * 2 ** 32)) >>> 0);
    const seats: SeatSetup[] = names.map((name, p) => ({ name, kind: p === seat && !opts.auto ? 'human' : 'bot', skill: p === seat ? 1 : opts.skill ?? 1 }));
    // Offline there is no clock on the player and nobody to hide a pause from; the view paces the hand.
    const config: Partial<AmTableConfig> = { charleston: opts.charleston ?? true, charlestonMs: 0, maxHands: opts.maxHands ?? 0, turnMs: 0, claimMs: 0, minClaimMs: 0,
      timeBankMs: 0, firstTurnGraceMs: 0, botMs: [0, 0], nextMs: opts.auto ? 1 : 0, awayPolicy: 'bot' };
    const io = {
      send: (p: number, msg: ServerMsg) => { if (p === seat) queueMicrotask(() => { if (!this.closed) this.onMessage?.(msg); }); },
      now: () => Date.now(),
      setTimer: (fn: () => void, ms: number) => setTimeout(fn, ms * speed),
      clearTimer: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>),
      seed: () => Math.floor(seeds() * 2 ** 32),
      random: Math.random,
    };
    this.restored = !!opts.state;
    this.table = opts.state ? AmericanTable.restore(opts.state, io) : new AmericanTable(seats, config, io);
  }

  start(): void {
    this.onStatus?.('open');
    const first = this.table.snapshot(this.seat);
    queueMicrotask(() => { if (!this.closed) this.onMessage?.(first); });
    if (this.restored) { this.table.setConnected(this.seat, true); this.table.resume(); }
    else this.table.start();
  }

  save(): AmTableState { return this.table.serialize(); }

  act(action: Action | AmAction): void {
    const error = this.table.act(this.seat, action as AmAction);
    if (error) queueMicrotask(() => this.onMessage?.({ t: 'error', code: 'illegal', message: error }));
  }

  next(): void { this.table.next(this.seat); }

  resync(): void {
    const snap = this.table.snapshot(this.seat);
    queueMicrotask(() => { if (!this.closed) this.onMessage?.(snap); });
  }

  close(): void {
    this.closed = true;
    this.table.stop();
    this.onStatus?.('closed');
  }
}
