// Tonight's tournament chat: what house players say, and how often.
//
// Each house player has a voice picked from their personality (house-players.ts). Lines come from that
// voice's pools for the time of night, and now and then from their own sample line. How busy the chat is
// follows how many house players have entered tonight's Nightly 7 and how chatty each one is (activity 1-5).
// House players never say they are bots and never claim to be human: asked, they joke and move on.
import { HOUSE_PLAYERS } from './house-players.ts';
import type { HousePlayerInfo } from './house-players.ts';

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

// {other}: another player in tonight's field. Lines stay short, like real chat.
const LINES: Record<Voice, Record<Exclude<Phase, 'quiet'>, string[]>> = {
  genz: {
    before: ['who else is here early lol', 'ok tonight i lock in fr', 'no bc why am i nervous', 'manifesting a big hand rn', 'hi chat', 'pls be nice to me tonight', 'fit check: pajamas', 'ok whos playing at 7'],
    during: ['NOT THE DISCARD', 'be so fr that was my tile', 'im crying i was one away', 'ok that was kinda clean', 'chat i am cooked', 'gg that table was chaos', '{other} stop taking my tiles 😭', 'lowkey proud of that hand'],
    after: ['gg everyone that was fun', 'ok that was a ride', 'same time tmrw?', 'i need to sleep but i wont', 'gg {other} you cooked', 'im so back (i was never there)'],
  },
  nyc: {
    before: ['yo whos ready', 'train delayed again, playin from the platform', 'lets get it tonight', 'aight who we got', 'deadass feelin lucky', 'just got off work, lets go'],
    during: ['cmon man thats my tile', 'deadass robbed', 'thats a clean hand no lie', '{other} you outta pocket for that one', 'nah thats crazy', 'aight im locked in now'],
    after: ['gg yall', 'good games, see yall tmrw', 'not bad not bad', 'respect {other}', 'ok im out, peace'],
  },
  formal: {
    before: ['Good evening, everyone.', 'Good luck to all tonight.', 'Looking forward to some good games.', 'Hello all. A pleasant evening for it.', 'I hope everyone had a good day.'],
    during: ['Well played.', 'That was a fine hand.', 'A difficult table, that one.', 'Congratulations, {other}.', 'I should have kept the pair.', 'Patience pays, as always.'],
    after: ['Thank you for the games, everyone.', 'Good night, all.', 'Well played tonight, {other}.', 'Until tomorrow evening.'],
  },
  hk: {
    before: ['早晨... i mean good evening lol', 'ready la', 'tonight must win ah', 'hi all, 開工', 'aiya still waiting', 'who playing tonight'],
    during: ['aiya so close', 'dice no good tonight', '好牌!', 'why always me deal in ah', 'wah {other} lucky ar', 'one more tile only 😩', 'ok ok next one'],
    after: ['gg all, 早唞', 'good game everyone', 'tmr again la', 'wah tonight tough', '{other} 勁'],
  },
  stats: {
    before: ['quick reminder: waits beat speed', 'running the numbers on tonight. confidence: medium', 'hi all', 'goal tonight: fewer deal-ins', 'variance, be kind'],
    during: ['that was a 4-out wait, statistically fine', 'deal-in rate going the wrong way', 'ok variance wins that one', '{other} played that perfectly', 'expected value says keep going', 'tracking my discards, they are bad'],
    after: ['gg. sample size too small to complain', 'decent night, plus on points', 'gg {other}, solid reads', 'logging off, reviewing hands later'],
  },
  foodie: {
    before: ['snacks ready 🥟', 'eating dinner then playing', 'who else is eating while they play', 'brought tea and dumplings, im set', 'hi all, ramen break'],
    during: ['dropped my noodles, worth it', 'that hand was chefs kiss', 'need a snack after that', 'spicy table tonight 🌶️', '{other} that was tasty'],
    after: ['gg, time for dessert', 'good games all 🍜', 'gg {other}, saving you a dumpling', 'kitchen calls, night all'],
  },
  grinder: {
    before: ['whos catching me this week?', 'locked in', 'board looks close this week', 'tonight is a points night', 'hi all, gl'],
    during: ['back to back firsts 🔥', 'ok that hurt', 'need two more firsts', 'clean', '{other} is on a heater', 'dont let up'],
    after: ['gg. see you on the board', 'solid night', 'gg {other}, close one', 'resetting for tomorrow'],
  },
  newbie: {
    before: ['hi everyone, still learning, be nice lol', 'is it ok if im slow?', 'my first tournament week!', 'any tips for tonight?', 'which tiles do i keep again'],
    during: ['wait how did they win with that', 'i think i finally get chows', 'ok i won a hand!!', 'sorry if i took long', '{other} how did you see that', 'learning so much tonight'],
    after: ['thank you all, that was fun', 'i got better i think!', 'gg everyone', 'see you tomorrow, i will practise'],
  },
  hype: {
    before: ['LETS GOOO 🎉', 'hi everyone!! good luck!!', 'its Nightly 7 time 🔥', 'who is ready??', 'good vibes only tonight'],
    during: ['WHAT A HAND', 'ok that was insane', 'go {other} go!!', 'no way 😂', 'this table is wild', 'big hands tonight!!'],
    after: ['GG EVERYONE 🎉', 'what a night!!', 'love this chat', 'gg {other} you were amazing', 'same time tomorrow!!'],
  },
  auntie: {
    before: ['good luck dears', 'hello everyone, nice to see you', 'tea is ready, lets play', 'hope everyone ate dinner', 'evening all'],
    during: ['oh my goodness', 'well done {other}', 'that was a lovely hand', 'never mind, next one', 'so close!', 'careful with the dragons'],
    after: ['good night dears', 'thank you for the games', 'well played {other}', 'sleep well everyone'],
  },
  lucky: {
    before: ['lucky socks on', 'the moon says big hands tonight', 'seven is my number tonight', 'this is my night, i can feel it', 'pulled a good card this morning'],
    during: ['the dice hate me', 'see, lucky socks work', 'not my wind tonight', '{other} who blessed your tiles', 'ok luck is turning'],
    after: ['the socks did their job', 'gg, tomorrow is luckier', 'gg {other}, lucky night for you', 'stars werent aligned lol'],
  },
  minimal: {
    before: ['gl', 'hi', 'ready', 'yo'],
    during: ['nice', 'oof', 'gg', 'wow', 'close'],
    after: ['gg', 'gn', 'gg all'],
  },
  chill: {
    before: ['evening all', 'hey all, good luck', 'just here for fun tonight', 'cozy night for mahjong', 'hi chat'],
    during: ['nice one', 'ah well', 'that was fun', 'gg {other}', 'unlucky draw there', 'good table'],
    after: ['gg all', 'good games', 'night all', 'see yall tomorrow'],
  },
};

// Replies to a real player. "Are you a bot?" gets a joke, never a yes and never a claim to be human.
const REPLIES: Record<ReplyKind, string[]> = {
  hi: ['hi {user}!', 'hey {user} 👋', 'welcome {user}', 'yo {user}', 'hello {user}, good luck tonight'],
  bot: ['lol if i were a bot id win more', 'my discards say otherwise 😂', 'a bot would not deal in that much', 'ha, just here for the tiles', 'we are all just tiles in the wall {user}'],
  gl: ['gl {user}!', 'good luck {user}', 'you too {user}', 'gl, see you at the table'],
  question: ['good question {user}, i still mess that up', 'check the rules page, it explains it well', 'i think so? someone correct me', 'honestly i learned by playing a lot'],
  any: ['true', 'haha', 'same {user}', 'lol', 'fair', 'real'],
};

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

// One line for a house player: their own sample line about one time in eight, otherwise their voice's pool.
export function lineFor(name: string, phase: Phase, others: string[], rand: () => number): string | null {
  const p = BY_NAME.get(name);
  if (!p) return null;
  if (rand() < 1 / 8) return p.line;
  const pool = LINES[voiceOf(p)][phase === 'quiet' ? 'before' : phase];
  const pick = pool[Math.floor(rand() * pool.length)];
  const other = others.filter(n => n !== name);
  if (pick.includes('{other}') && !other.length) return null;
  return pick.replace('{other}', other[Math.floor(rand() * other.length)] ?? '');
}

export function replyFor(kind: ReplyKind, user: string, rand: () => number): string {
  const pool = REPLIES[kind];
  return pool[Math.floor(rand() * pool.length)].replace('{user}', user);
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
      if (!this.tonight) return;
      const { seed, startAt } = this.tonight;
      const phase = phaseAt((startAt - now) / 60000);
      const field = host.field(seed, startAt, now);
      if (!field.length) return;
      for (const name of speakers(field, phase, this.tickMs / 60000, host.rand)) {
        const line = lineFor(name, phase, field, host.rand);
        if (line) host.later(host.rand() * this.tickMs, () => void this.post(name, line));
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
      replies++;
      const text = replyFor(kind, m.name, this.host.rand);
      this.host.later(4000 + this.host.rand() * 12000, () => void this.post(who, text));
    }
  }

  private async post(name: string, body: string): Promise<void> {
    try { await this.backend.postHouseChat(name, body); }
    catch (err) { this.host.log('warn', 'house chat line not posted', { error: String(err) }); }
  }
}
