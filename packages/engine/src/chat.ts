// Table chat: what may be said, and how often. Shared by the game server, the room a host runs in
// their own browser, and the page.
//
// Rooms with friends allow typing. Tournament tables allow only the phrases below, so partners
// cannot pass tiles to each other in words. Nothing said is stored.

// Phrase ids. The words live in the page (play/chat.js) so they can be shown in the reader's language.
export const CHAT_PHRASES = ['hello', 'gl', 'nice', 'thanks', 'wow', 'oops', 'sorry', 'think', 'hurry', 'gg',
  'sikwu', 'pung', 'jimo', 'unlucky'] as const;
export type ChatPhrase = typeof CHAT_PHRASES[number];
export const isChatPhrase = (q: unknown): q is ChatPhrase => typeof q === 'string' && (CHAT_PHRASES as readonly string[]).includes(q);

export const CHAT_MAX = 200;

// What was typed, made safe to pass on: one line, no control characters, no longer than CHAT_MAX.
export function cleanChat(input: unknown): string {
  if (typeof input !== 'string') return '';
  return input.normalize('NFKC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX).trim();
}

// Five messages in any ten seconds for each person.
export const CHAT_BURST = 5;
export const CHAT_WINDOW_MS = 10000;
export class ChatLimiter {
  private sent = new Map<string, number[]>();
  allow(who: string, now: number): boolean {
    const recent = (this.sent.get(who) ?? []).filter(t => now - t < CHAT_WINDOW_MS);
    if (recent.length >= CHAT_BURST) { this.sent.set(who, recent); return false; }
    recent.push(now);
    this.sent.set(who, recent);
    return true;
  }
  forget(who: string): void { this.sent.delete(who); }
}

export interface ChatIn { text?: unknown; q?: unknown }
export type ChatBody = { text: string } | { q: ChatPhrase };

// Reads a chat message from a player. `free` says whether typing is allowed here.
// Returns what to pass on, or the reason it cannot be.
export function readChat(msg: ChatIn, free: boolean): ChatBody | string {
  if (isChatPhrase(msg.q)) return { q: msg.q };
  if (msg.q !== undefined) return 'That phrase is not on the list';
  if (!free) return 'Only the quick phrases can be used at a tournament table';
  const text = cleanChat(msg.text);
  return text ? { text } : 'Type a message first';
}
