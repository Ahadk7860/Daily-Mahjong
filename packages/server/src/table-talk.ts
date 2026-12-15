// House players talking at the table (quick match and tournament tables), so a table filled with house players
// feels like a table of people: some say hello when the first hand is dealt, someone says "Nice hand" after a big
// win, the one who dealt in says "Oops", most say "Good game" at the end, and a hello or a "gg" gets an answer.
//
// They use the same quick phrases a person has at these tables (see CHAT_PHRASES), never anything a person could
// not send. How often each one talks follows their activity (1-5) in house-players.ts. Lines come a second or
// more apart and a few seconds after what they answer, like someone typing; nobody talks more than twice a hand.
// Nothing is kept: after a restart the table simply carries on, a little quieter.
//
// No repeats: in one game a house player never says the same phrase twice, and nobody at the table says the
// phrase that was just said (two "Good game"s in a row become "Good game", "Thanks"). When nothing fits, they
// stay quiet.
import { HOUSE_PLAYERS } from './house-players.ts';
import type { Action, ChatPhrase, HandSummary, Standing } from '@daily-mahjong/engine';

const ACTIVITY = new Map<string, number>(HOUSE_PLAYERS.map(p => [p.name, p.activity]));

export interface TalkIO {
  // The house player in this seat, or null (a person, a stand-in for someone away, or a plain bot).
  house(seat: number): string | null;
  say(seat: number, q: ChatPhrase): void;
  random(): number;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

export const GAP_MS = 1500;                 // the least time between two house lines at one table
export const PER_HAND = 2;                  // the most one house player says in a hand (the goodbye does not count)

export class TableTalk {
  private timers = new Set<unknown>();
  private nextFree = 0;                     // when the next house line may come
  private said = [0, 0, 0, 0];              // lines this hand, per seat
  private greeted = false;
  private lastWinner: number | null = null;
  private answered = new Map<string, number>();   // phrase -> when house players last answered it
  private spoken = [0, 1, 2, 3].map(() => new Set<ChatPhrase>());   // what each seat's house player said this game
  private queuedLast: ChatPhrase | null = null;   // the last phrase lined up or said at the table
  private saidLast: ChatPhrase | null = null;     // the last phrase actually said at the table
  stopped = false;

  private io: TalkIO;
  constructor(io: TalkIO) { this.io = io; }

  // How likely this seat is to speak, given how likely an average talker (activity 3) would be.
  private chance(seat: number, base: number): number {
    const name = this.io.house(seat);
    if (!name) return 0;
    const activity = ACTIVITY.get(name) ?? 3;
    return Math.min(0.95, base * (0.4 + 0.2 * activity));
  }

  private houseSeats(except: number | null = null): number[] {
    const seats = [0, 1, 2, 3].filter(s => s !== except && this.io.house(s));
    for (let i = seats.length - 1; i > 0; i--) { const j = Math.floor(this.io.random() * (i + 1)); [seats[i], seats[j]] = [seats[j], seats[i]]; }
    return seats;
  }

  // Say one of `options` (in a random order, repeats in the list weigh it) from this seat after about delayMs,
  // keeping lines apart. Never a phrase this house player already said this game, nor the one just said at the
  // table. `free`: does not count towards the hand's limit.
  private line(seat: number, options: ChatPhrase | ChatPhrase[], delayMs: number, free = false): boolean {
    if (this.stopped || !this.io.house(seat)) return false;
    if (!free && this.said[seat] >= PER_HAND) return false;
    const list = typeof options === 'string' ? [options] : [...options];
    for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(this.io.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
    const q = list.find(o => !this.spoken[seat].has(o) && o !== this.queuedLast);
    if (!q) return false;
    if (!free) this.said[seat]++;
    this.spoken[seat].add(q);
    this.queuedLast = q;
    const now = this.io.now();
    const at = Math.max(now + delayMs, this.nextFree);
    this.nextFree = at + GAP_MS + this.io.random() * 1000;
    const name = this.io.house(seat);
    const h = this.io.setTimer(() => {
      this.timers.delete(h);
      // The seat may have changed hands since (a player taking it back): only the same house player speaks.
      // And if someone else has just said the same thing in the meantime, this one stays unsaid.
      if (this.stopped || this.io.house(seat) !== name || this.saidLast === q) return;
      this.saidLast = q;
      this.io.say(seat, q);
    }, at - now);
    this.timers.add(h);
    return true;
  }


  handStart(): void {
    this.said = [0, 0, 0, 0];
    if (this.greeted) return;
    this.greeted = true;
    // Hellos while the tiles are dealt. Usually someone says something; sometimes the table is quiet.
    for (const s of this.houseSeats()) {
      if (this.io.random() < this.chance(s, 0.45)) this.line(s, ['hello', 'hello', 'gl'], 1200 + this.io.random() * 6000, true);
    }
  }

  action(seat: number, a: Action): void {
    // Now and then, a claim is called out loud.
    if (a.type === 'pung' && this.io.random() < this.chance(seat, 0.05)) this.line(seat, 'pung', 250 + this.io.random() * 500);
  }

  handEnd(summary: HandSummary): void {
    const r = summary.result;
    if (r.type !== 'win' || r.winner === undefined) {
      const [s] = this.houseSeats();
      if (s !== undefined && this.io.random() < this.chance(s, 0.15)) this.line(s, 'unlucky', 1500 + this.io.random() * 3000);
      return;
    }
    const w = r.winner;
    this.lastWinner = w;
    if (this.io.random() < this.chance(w, 0.2)) this.line(w, r.selfDraw ? 'jimo' : 'sikwu', 300 + this.io.random() * 700);
    const big = (r.faan ?? 0) >= 6;
    let reacted = 0;
    for (const s of this.houseSeats(w)) {
      if (s === r.from) continue;
      if (this.io.random() < this.chance(s, (big ? 0.55 : 0.25) / (reacted + 1))) {
        if (this.line(s, big ? ['wow', 'nice'] : ['nice', 'nice', 'wow'], 1800 + this.io.random() * 3500)) reacted++;
      }
    }
    if (r.from !== null && r.from !== undefined && r.from !== w && this.io.random() < this.chance(r.from, 0.25)) {
      this.line(r.from, ['oops', 'oops', 'sorry', 'unlucky'], 1200 + this.io.random() * 2500);
    }
  }

  over(standings: Standing[]): void {
    const first = standings.find(s => s.place === 1)?.seat;
    for (const s of this.houseSeats()) {
      if (this.io.random() < this.chance(s, 0.75)) this.line(s, ['gg', 'gg', 'gg', 'thanks', 'nice'], 1000 + this.io.random() * 4500, true);
      else if (s !== first && first !== undefined && this.io.random() < this.chance(s, 0.2)) this.line(s, 'nice', 1500 + this.io.random() * 4000, true);
    }
  }

  // A person at the table said something: house players answer the way people do, not every time.
  heard(seat: number, q: ChatPhrase): void {
    if (this.stopped || this.io.house(seat)) return;
    this.queuedLast = q;
    this.saidLast = q;
    const now = this.io.now();
    if (now - (this.answered.get(q) ?? -Infinity) < 20000) return;      // nobody answers the same thing over and over
    const answers: Partial<Record<ChatPhrase, ChatPhrase[]>> = {
      hello: ['hello', 'gl'], gl: ['gl', 'thanks'], gg: ['gg', 'thanks'], sorry: ['unlucky'], wow: ['wow', 'nice'],
    };
    if (q === 'nice') {
      // "Nice hand" to the last winner: they say thanks.
      const w = this.lastWinner;
      if (w !== null && w !== seat && this.io.random() < this.chance(w, 0.9) && this.line(w, 'thanks', 1500 + this.io.random() * 2500, true)) this.answered.set(q, now);
      return;
    }
    const options = answers[q];
    if (!options) return;
    let n = 0;
    for (const s of this.houseSeats(seat)) {
      if (this.io.random() < this.chance(s, n ? 0.3 : 0.8) && this.line(s, options, 1500 + n * 1500 + this.io.random() * 3000, q === 'hello' || q === 'gg')) n++;
      if (n >= 2) break;
    }
    if (n) this.answered.set(q, now);
  }

  stop(): void {
    this.stopped = true;
    for (const h of this.timers) this.io.clearTimer(h);
    this.timers.clear();
  }
}
