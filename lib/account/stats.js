// Lifetime stats and hand history for the stats page.

import { AccountError, unwrap } from './errors.js';
import { HOUSE_PICTURES } from '../tournaments/house-names.js';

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
    // Faan figures are Hong Kong only (American wins score card points), so average over
    // Hong Kong wins. Older rows without faan_wins fall back to all wins.
    averageFaan: ratio(r.total_faan ?? 0, r.faan_wins ?? wins),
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
   * The player's finished games, newest first, a page at a time (`offset`), with every seat
   * (people and bots) so the history can show who sat where, and each hand's winner and faan for
   * the best-hand column. Two steps: my seats with their games, then those games' seats and hands.
   * @returns {Promise<Array<{id: string, kind: string, endedAt: string, mySeat: number,
   *   seats: Array<{seat: number, userId: string|null, botLevel: number|null, points: number,
   *   name: string|null, avatar: string|null}>, hands: Array<{winner: number|null, faan: number}>|null}>>}
   */
  async function getRecentGames({ limit = 10, offset = 0 } = {}) {
    const session = unwrap(await supabase.auth.getSession())?.session;
    if (!session) throw new AccountError('signed_out', 'No session');
    const mine = unwrap(await supabase.from('game_seats')
      .select('game_id, seat, games!inner(id, kind, status, ended_at, rules)')
      .eq('user_id', session.user.id).eq('games.status', 'finished')
      .order('joined_at', { ascending: false }).range(offset, offset + limit - 1)) ?? [];
    if (!mine.length) return [];
    const ids = mine.map((r) => r.game_id);
    // Seats and hands at once. Only each hand's winner and faan are read, not the whole log;
    // if the hands fail, the table still shows, without the best-hand column filled in.
    const [seatsRes, handsRes] = await Promise.all([
      supabase.from('game_seats')
        .select('game_id, seat, user_id, bot_level, final_points, profiles(display_name, avatar)')
        .in('game_id', ids),
      supabase.from('hands').select('game_id, winner:result->winner, faan:result->faan').in('game_id', ids),
    ]);
    const seats = unwrap(seatsRes) ?? [];
    const hands = handsRes?.error ? null : (handsRes?.data ?? []);
    return mine.map((r) => ({
      id: r.game_id, kind: r.games?.kind ?? 'room', endedAt: r.games?.ended_at ?? null, mySeat: r.seat,
      hands: hands ? hands.filter((h) => h.game_id === r.game_id)
        .map((h) => ({ winner: h.winner === null || h.winner === undefined ? null : Number(h.winner), faan: Number(h.faan) || 0 })) : null,
      seats: seats.filter((x) => x.game_id === r.game_id).sort((a, b) => a.seat - b.seat).map((x) => ({
        seat: x.seat, userId: x.user_id, botLevel: x.bot_level, points: x.final_points ?? 0,
        // A house player's seat has no account: the game keeps the name they played under.
        name: x.profiles?.display_name ?? r.games?.rules?.house?.[x.seat] ?? null,
        avatar: x.profiles?.avatar ?? HOUSE_PICTURES.get(r.games?.rules?.house?.[x.seat]) ?? null,
        house: !x.user_id && !!r.games?.rules?.house?.[x.seat],
      })),
    })).sort((a, b) => Date.parse(b.endedAt ?? 0) - Date.parse(a.endedAt ?? 0));
  }

  /**
   * Another player's figures, if they let the viewer see them (database function profile_stats).
   * Resolves to null when hidden, or before that function exists.
   */
  async function getProfileStats(userId) {
    const { data, error } = await supabase.rpc('profile_stats', { p_user: userId });
    if (error) return null;
    const row = Array.isArray(data) ? data[0] : data;
    return row ? deriveStats(row) : null;
  }

  /**
   * Another player's finished games, if they let the viewer see them, in the same shape as
   * getRecentGames (best hand already worked out by the database). Null when hidden.
   */
  async function getProfileGames(userId, { limit = 10, offset = 0 } = {}) {
    const { data, error } = await supabase.rpc('profile_games', { p_user: userId, p_limit: limit, p_offset: offset });
    if (error) return null;
    return fromProfileGames(data);
  }

  /**
   * A player's ratings, one row per game type they have played rated matches in ('hk', 'american'):
   * { variant, rating, provisional, matches, recent: [{ at, after }], shown, to_unlock }. to_unlock: your own
   * provisional rating only, about how many more rated matches until it settles. Empty when they hide it
   * (you always get your own); null before the ratings database function exists.
   */
  async function getProfileRating(userId) {
    const { data, error } = await supabase.rpc('profile_rating', { p_user: userId });
    return error ? null : data ?? [];
  }

  return { getMyStats, getRecentHands, getHandForReplay, getRecentGames, getProfileStats, getProfileGames, getProfileRating };
}

/** Rows of profile_games() in getRecentGames's shape. */
export function fromProfileGames(rows) {
  return (rows ?? []).map((r) => ({
    id: r.game_id, kind: r.kind ?? 'room', endedAt: r.ended_at ?? null, mySeat: r.my_seat,
    bestFaan: r.best_faan ?? 0, handsPlayed: r.hands_played ?? 0, hands: null,
    seats: (r.seats ?? []).map((x) => ({
      seat: x.seat, userId: x.user_id ?? null, botLevel: x.bot_level ?? null, points: x.points ?? 0,
      name: x.name ?? null, avatar: x.avatar ?? (x.house ? HOUSE_PICTURES.get(x.name) : null) ?? null, house: !!x.house,
    })),
  }));
}
