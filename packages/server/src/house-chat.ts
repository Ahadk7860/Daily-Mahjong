// Tonight's tournament chat: what house players say, and how often.
//
// Each house player has a voice picked from their personality (house-players.ts). Lines come from that
// voice's pools for the time of night, and now and then from their own sample line. How busy the chat is
// follows how many house players have entered tonight's Nightly 7 and how chatty each one is (activity 1-5).
// House players never say they are bots and never claim to be human: asked, they joke and move on.
import { HOUSE_PLAYERS } from './house-players.ts';
import type { HousePlayerInfo } from './house-players.ts';
import { COMMON_LINES, REPLY_LINES, VOICE_LINES } from './house-chat-lines.ts';

export type Voice = 'genz' | 'nyc' | 'formal' | 'hk' | 'stats' | 'foodie' | 'grinder' | 'newbie' | 'hype' | 'auntie' | 'lucky' | 'minimal' | 'chill';
export type Phase = 'before' | 'during' | 'after' | 'quiet';
export type ReplyKind = 'hi' | 'bot' | 'gl' | 'question' | 'any';

const VOICE_RULES: [Voice, RegExp][] = [
  ['minimal', /minimalist|one-word|lurker|rarely talks|short replies/i],
  ['nyc', /new york|brooklyn|queens|bronx|new jersey/i],
  ['genz', /gen z|lowercase|teen|tiktok|caps lock|memes|k-pop|valley girl|college|uni student|young/i],
  ['hk', /cantonese|hong kong|hk |mong kok|kowloon|aberdeen|chinatown|uncle|mandarin/i],
  ['stats', /stats|percent|analytical|software|tech worker|chess|designer|engineer|nerd/i],
  ['foodie', /food|chef|ramen|boba|bakes|cookies|bao|tea lover|dumpling/i],
  ['grinder', /competitive|grinder|leaderboard|top of the week|champ|veteran|trash talk|fast player|kong chaser|max faan|8 faan|streak/i],
  ['newbie', /learn|brand new|nervous|yesterday|youtube|asks/i],
  ['hype', /hype|cheers|emoji|laughs|cheerful|excited|celebrat|theatrical|sports-commentator/i],
  ['auntie', /grand|auntie|mum|retired|teacher|kind|warm|sweet|polite|midwestern|canadian/i],
  ['lucky', /superstitio|lucky|tarot|astrology|number 7|gambler|moon/i],
];

export function voiceOf(p: Pick<HousePlayerInfo, 'persona'>): Voice {
  for (const [v, re] of VOICE_RULES) if (re.test(p.persona)) return v;
  return 'chill';
}

// The lines themselves are in house-chat-lines.ts.

// Tonight's lines so far: no line (by template, so "gg {other}" counts once whoever it names) is used twice in
// one chat day, by anyone. The chat day is the Los Angeles date, the same as the chat room's.
export class NightLines {
  day = '';
  private used = new Set<string>();
  private bodies = new Set<string>();

  // Starts a new day's memory when the day changes. True when it did.
  roll(day: string): boolean {
    if (day === this.day) return false;
    this.day = day; this.used.clear(); this.bodies.clear();
    return true;
  }
  taken(key: string): boolean { return this.used.has(key); }
  saw(body: string): boolean { return this.bodies.has(normalLine(body)); }
  // A line already in today's chat (for example after a restart), matched back to the template it came from.
  remember(body: string): void {
    this.bodies.add(normalLine(body));
    const key = templateOf(body);
    if (key) this.used.add(key);
  }
  use(key: string, body: string): void { this.used.add(key); this.bodies.add(normalLine(body)); }
  get size(): number { return this.used.size; }
}

// A line with case, punctuation, emoji and spacing taken out: two lines that match here count as the same.
export function normalLine(text: string): string {
  const words = text.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return words || text.trim();      // a line that is only an emoji is that emoji
}

// The Los Angeles date of a time, as YYYY-MM-DD (the chat room's day).
const LA = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' });
export const chatDay = (ms: number): string => LA.format(new Date(ms));

const ALL_TEMPLATES: string[] = [
  ...Object.values(VOICE_LINES).flatMap(v => [...v.before, ...v.during, ...v.after]),
  ...COMMON_LINES.before, ...COMMON_LINES.during, ...COMMON_LINES.after,
  ...Object.values(REPLY_LINES).flat(),
  ...HOUSE_PLAYERS.map(p => p.line),
];
const EXACT = new Map(ALL_TEMPLATES.filter(t => !t.includes('{')).map(t => [t, t]));
const PATTERNS = ALL_TEMPLATES.filter(t => t.includes('{')).map(t => {
  const re = new RegExp('^' + t.split(/\{(?:other|user)\}/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+') + '$', 'u');
  return [t, re] as const;
});
export function templateOf(body: string): string | null {
  const exact = EXACT.get(body);
  if (exact) return exact;
  for (const [t, re] of PATTERNS) if (re.test(body)) return t;
  return null;
}

export function replyKind(text: string): ReplyKind {
  const t = text.toLowerCase();
  if (/\b(bot|bots|ai|robot|real people|real person|are you real)\b/.test(t)) return 'bot';
  if (/^(hi|hey|hello|yo|sup|morning|evening|hii+)\b/.test(t)) return 'hi';
  if (/\b(gl|good luck|gg)\b/.test(t)) return 'gl';
  if (t.includes('?')) return 'question';
  return 'any';
}

// What phase the night is in, from minutes to tonight's start (negative once it has started).
export function phaseAt(minutesToStart: number, eventMinutes = 60): Phase {
  if (minutesToStart > 6 * 60) return 'quiet';
  if (minutesToStart > 0) return 'before';
  if (minutesToStart > -eventMinutes) return 'during';
  if (minutesToStart > -eventMinutes - 4 * 60) return 'after';
  return 'quiet';
}

// Expected lines per minute from one house player of this activity in this phase.
const PER_MINUTE: Record<Phase, number> = { quiet: 1 / 240, before: 1 / 45, during: 1 / 12, after: 1 / 40 };
export const rateOf = (activity: number, phase: Phase) => PER_MINUTE[phase] * (activity / 3);

const BY_NAME = new Map(HOUSE_PLAYERS.map(p => [p.name, p]));

const pickFrom = <T>(xs: T[], rand: () => number): T | undefined => xs[Math.floor(rand() * xs.length)];

function fill(t: string, key: '{other}' | '{user}', name: string): string { return t.split(key).join(name); }

// One line for a house player, or null when they have nothing new to say tonight (then they stay quiet).
// Their own sample line now and then (once a night), otherwise an unused line from their voice's pool or, for
// variety, from the lines every voice shares. Nothing already said tonight is picked.
export function lineFor(name: string, phase: Phase, others: string[], rand: () => number, night = new NightLines()): { key: string; text: string } | null {
  const p = BY_NAME.get(name);
  if (!p) return null;
  const free = (t: string) => !night.taken(t) && !night.saw(t);
  if (rand() < 1 / 8 && free(p.line)) return { key: p.line, text: p.line };
  const ph = phase === 'quiet' ? 'before' : phase;
  const voice = voiceOf(p);
  const other = others.filter(n => n !== name);
  const usable = (t: string) => free(t) && (!t.includes('{other}') || other.length > 0);
  const own = VOICE_LINES[voice][ph].filter(usable);
  const shared = voice === 'minimal' ? [] : COMMON_LINES[ph].filter(usable);
  const first = rand() < 0.35 ? shared : own;
  const pool = first.length ? first : first === own ? shared : own;
  for (let tries = 0; tries < 4; tries++) {
    const t = pickFrom(pool, rand);
    if (!t) return null;
    const text = fill(t, '{other}', pickFrom(other, rand) ?? '');
    if (!night.saw(text)) return { key: t, text };
  }
  return null;
}

// An answer to a real player, or null when every answer of this kind has been used tonight.
export function replyFor(kind: ReplyKind, user: string, rand: () => number, night = new NightLines()): { key: string; text: string } | null {
  const pool = REPLY_LINES[kind].filter(t => !night.taken(t) && !night.saw(fill(t, '{user}', user)));
  const t = pickFrom(pool, rand);
  return t ? { key: t, text: fill(t, '{user}', user) } : null;
}

// Who speaks in the next `minutes`: a list of names, drawn by each player's rate. Usually empty or one name.
export function speakers(field: string[], phase: Phase, minutes: number, rand: () => number): string[] {
  const out: string[] = [];
  for (const name of field) {
    const p = BY_NAME.get(name);
    if (p && rand() < rateOf(p.activity, phase) * minutes) out.push(name);
  }
  return out;
}

// ---- Running it on the game server ----

export interface ChatBackend {
  // Tonight's Nightly 7 (or the one running now): its house seed and start. Null when there is none.
  tonightNightly(): Promise<{ seed: number; startAt: number } | null>;
  postHouseChat(name: string, body: string): Promise<void>;
  // What house players have already said in today's room (so a restart does not repeat them), oldest first.
  houseChatToday(): Promise<string[]>;
  // Real players' messages in today's room after this id.
  chatFromPlayers(afterId: number): Promise<{ id: number; name: string; body: string }[]>;
  purgeChat(): Promise<number>;
}

export interface ChatterHost {
  now(): number;
  rand(): number;
  later(ms: number, fn: () => void): void;
  log(level: 'info' | 'warn' | 'error', msg: string, data?: Record<string, unknown>): void;
  // The house players entered in an event by now (from house.ts), so the chat matches the field.
  field(seed: number, startAt: number, now: number): string[];
}

export class HouseChatter {
  private tonight: { seed: number; startAt: number } | null = null;
  private checkedAt = 0;
  private lastId: number | null = null;   // null until the first read: older messages get no replies
  private purgedDay = '';
  private busy = false;
  readonly night = new NightLines();
  private nightLoaded = false;

  private backend: ChatBackend;
  private host: ChatterHost;
  readonly tickMs: number;

  constructor(backend: ChatBackend, host: ChatterHost, tickMs = 30000) {
    this.backend = backend;
    this.host = host;
    this.tickMs = tickMs;
  }

  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const { host } = this;
    try {
      const now = host.now();
      if (!this.tonight || now - this.checkedAt > 10 * 60000) { this.tonight = await this.backend.tonightNightly(); this.checkedAt = now; }
      const day = new Date(now).toISOString().slice(0, 10);
      if (day !== this.purgedDay) { this.purgedDay = day; await this.backend.purgeChat().catch(() => 0); }
      if (this.night.roll(chatDay(now))) this.nightLoaded = false;
      if (!this.nightLoaded) {
        // Today's lines so far, so nothing said before a restart is said again. Until that is known, nobody talks.
        for (const body of await this.backend.houseChatToday()) this.night.remember(body);
        this.nightLoaded = true;
      }
      if (!this.tonight) return;
      const { seed, startAt } = this.tonight;
      const phase = phaseAt((startAt - now) / 60000);
      const field = host.field(seed, startAt, now);
      if (!field.length) return;
      for (const name of speakers(field, phase, this.tickMs / 60000, host.rand)) {
        const line = lineFor(name, phase, field, host.rand, this.night);
        if (!line) continue;
        this.night.use(line.key, line.text);
        host.later(host.rand() * this.tickMs, () => void this.post(name, line.text));
      }
      await this.reply(field);
    } catch (err) { host.log('error', 'house chat tick failed', { error: String(err) }); }
    finally { this.busy = false; }
  }

  // A real player's message gets an answer from a house player now and then, a few seconds later.
  private async reply(field: string[]): Promise<void> {
    const msgs = await this.backend.chatFromPlayers(this.lastId ?? 0);
    const first = this.lastId === null;
    if (msgs.length) this.lastId = Math.max(this.lastId ?? 0, ...msgs.map(m => m.id));
    else if (first) this.lastId = 0;
    if (first) return;
    let replies = 0;
    for (const m of msgs) {
      const kind = replyKind(m.body);
      const chance = kind === 'bot' || kind === 'hi' || kind === 'question' ? 0.8 : kind === 'gl' ? 0.6 : 0.25;
      if (replies >= 3 || this.host.rand() >= chance) continue;
      const who = field[Math.floor(this.host.rand() * field.length)];
      if (!who || who === m.name) continue;
      const answer = replyFor(kind, m.name, this.host.rand, this.night);
      if (!answer) continue;
      replies++;
      this.night.use(answer.key, answer.text);
      this.host.later(4000 + this.host.rand() * 12000, () => void this.post(who, answer.text));
    }
  }

  private async post(name: string, body: string): Promise<void> {
    try { await this.backend.postHouseChat(name, body); }
    catch (err) { this.host.log('warn', 'house chat line not posted', { error: String(err) }); }
  }
}
