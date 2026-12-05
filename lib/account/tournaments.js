// Player-side tournament calls (Phase 4/5 will build the screens on these).

import { unwrap } from './errors.js';

/** @param {import('@supabase/supabase-js').SupabaseClient} supabase */
export function createTournaments(supabase) {
  return {
    /** Published events from `from` on, soonest first. */
    async listUpcoming({ from = new Date(), limit = 20 } = {}) {
      return unwrap(await supabase.from('tournaments').select('*')
        .in('status', ['registration', 'check_in', 'running', 'final_table'])
        .gte('start_at', new Date(from.getTime() - 6 * 3600e3).toISOString())
        .order('start_at').limit(limit));
    },
    async getField(tournamentId) {
      const rows = unwrap(await supabase.rpc('tournament_field', { p_tournament_id: tournamentId }));
      return rows?.[0] ?? null;
    },
    async getResults(tournamentId) {
      return unwrap(await supabase.rpc('tournament_results', { p_tournament_id: tournamentId }));
    },
    async register(tournamentId) {
      return unwrap(await supabase.rpc('register_for_tournament', { p_tournament_id: tournamentId }));
    },
    async withdraw(tournamentId) {
      return unwrap(await supabase.rpc('withdraw_from_tournament', { p_tournament_id: tournamentId }));
    },
    async checkIn(tournamentId) {
      return unwrap(await supabase.rpc('check_in', { p_tournament_id: tournamentId }));
    },
    async myEntries() {
      return unwrap(await supabase.from('entries').select('*, tournaments(name, start_at, status)')
        .order('registered_at', { ascending: false }));
    },
    /** Every entry fee, refund and prize with its latest status. */
    async myLedger() {
      return unwrap(await supabase.from('ledger_current').select('*')
        .order('created_at', { ascending: false }));
    },
    async markPrizeReceived(ledgerId) {
      return unwrap(await supabase.rpc('mark_prize_received', { p_ledger_id: ledgerId }));
    },
  };
}
