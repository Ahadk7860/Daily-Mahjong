// Lifetime stats and hand history for the stats page.

import { AccountError, unwrap } from './errors.js';

const ratio = (num, den) => (den > 0 ? num / den : 0);

/** Turns a player_stats row into the numbers the stats page shows. */
export function deriveStats(row) {
  const r = row ?? {};
  const hands = r.hands ?? 0;
  const wins = r.wins ?? 0;
  return {
    hands,
    wins,
    winRate: ratio(wins, hands),
    selfDraws: r.self_draws ?? 0,
    selfDrawRate: ratio(r.self_draws ?? 0, wins),   // share of wins that were self-drawn
    dealIns: r.deal_ins ?? 0,
    dealInRate: ratio(r.deal_ins ?? 0, hands),
    averageFaan: ratio(r.total_faan ?? 0, wins),
    biggestFaan: r.biggest_faan ?? 0,
    points: Number(r.points ?? 0),
    currentStreak: r.current_streak ?? 0,
    bestStreak: r.best_streak ?? 0,
  };
}

/** @param {import('@supabase/supabase-js').SupabaseClient} supabase */
export function createStats(supabase) {
  async function getMyStats() {
    const session = unwrap(await supabase.auth.getSession())?.session;
    if (!session) throw new AccountError('signed_out', 'No session');
    const row = unwrap(await supabase.from('player_stats').select('*')
      .eq('user_id', session.user.id).maybeSingle());
    return deriveStats(row);
  }

  /**
   * Newest first. Page with `before` = the last item's endedAt.
   * @returns {Promise<Array<{handId: number, gameId: string, gameKind: string, handNo: number,
   *   seat: number, delta: number, won: boolean, selfDraw: boolean, faan: number,
   *   endedAt: string}>>}
   */
  async function getRecentHands({ limit = 20, before = null } = {}) {
    const rows = unwrap(await supabase.rpc('my_recent_hands', { p_limit: limit, p_before: before }));
    return (rows ?? []).map((r) => ({
      handId: r.hand_id, gameId: r.game_id, gameKind: r.game_kind, handNo: r.hand_no,
      seat: r.seat, delta: r.delta, won: r.won, selfDraw: r.self_draw, faan: r.faan,
      endedAt: r.ended_at,
    }));
  }

  /** Everything needed to replay a hand the player sat in: seed, actions, result, seats. */
  async function getHandForReplay(handId) {
    const hand = unwrap(await supabase.from('hands')
      .select('id, game_id, hand_no, seed, seed_hash, engine_version, dealer, round_wind, ' +
              'actions, result, deltas, started_at, ended_at')
      .eq('id', handId).single());
    const seats = unwrap(await supabase.from('game_seats')
      .select('seat, user_id, bot_level').eq('game_id', hand.game_id).order('seat'));
    return { ...hand, seats };
  }

  /**
   * The player's last finished games, newest first, with every seat (people and bots) so Home
   * can show who sat where. Two reads: my seats with their games, then all seats of those games.
   * @returns {Promise<Array<{id: string, kind: string, endedAt: string, mySeat: number,
   *   seats: Array<{seat: number, userId: string|null, botLevel: number|null, points: number,
   *   name: string|null, avatar: string|null}>}>>}
   */
  async function getRecentGames({ limit = 10 } = {}) {
    const session = unwrap(await supabase.auth.getSession())?.session;
    if (!session) throw new AccountError('signed_out', 'No session');
    const mine = unwrap(await supabase.from('game_seats')
      .select('game_id, seat, games!inner(id, kind, status, ended_at)')
      .eq('user_id', session.user.id).eq('games.status', 'finished')
      .order('joined_at', { ascending: false }).limit(limit)) ?? [];
    if (!mine.length) return [];
    const ids = mine.map((r) => r.game_id);
    const seats = unwrap(await supabase.from('game_seats')
      .select('game_id, seat, user_id, bot_level, final_points, profiles(display_name, avatar)')
      .in('game_id', ids)) ?? [];
    return mine.map((r) => ({
      id: r.game_id, kind: r.games?.kind ?? 'room', endedAt: r.games?.ended_at ?? null, mySeat: r.seat,
      seats: seats.filter((x) => x.game_id === r.game_id).sort((a, b) => a.seat - b.seat).map((x) => ({
        seat: x.seat, userId: x.user_id, botLevel: x.bot_level, points: x.final_points ?? 0,
        name: x.profiles?.display_name ?? null, avatar: x.profiles?.avatar ?? null,
      })),
    })).sort((a, b) => Date.parse(b.endedAt ?? 0) - Date.parse(a.endedAt ?? 0));
  }

  return { getMyStats, getRecentHands, getHandForReplay, getRecentGames };
}
