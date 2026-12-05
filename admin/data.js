// Everything the admin console reads or changes, in one place.
//
// The browser holds no special key. Reads go through row-level security, which
// lets staff see these tables only on a two-factor session; every change goes
// through a staff_* database function that checks the role and the two-factor
// session again and writes the audit log. Hiding a button here is a courtesy:
// the database is what refuses.

const must = ({ data, error }) => {
  if (error) {
    const e = new Error(friendly(error));
    e.code = error.code;
    throw e;
  }
  return data;
};

function friendly(error) {
  const m = String(error.message || error);
  if (/two-factor/i.test(m)) return 'This needs a two-factor session. Sign in again and enter your code.';
  if (/not allowed/i.test(m)) return 'Your account does not have the role for this.';
  return m;
}

export function createData(supabase, auth) {
  const rpc = (name, args) => supabase.rpc(name, args).then(must);
  const chunk = (list, n = 100) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

  async function people(ids) {
    const out = new Map();
    const unique = [...new Set(ids.filter(Boolean))];
    for (const part of chunk(unique)) {
      const [pub, priv] = await Promise.all([
        supabase.from('profiles').select('id,display_name,is_guest,created_at').in('id', part).then(must),
        supabase.from('profiles_private').select('user_id,venmo_handle,zelle_contact,country,state').in('user_id', part).then(must),
      ]);
      for (const p of pub) out.set(p.id, { id: p.id, name: p.display_name, guest: p.is_guest, since: p.created_at, venmo: null, zelle: null });
      for (const p of priv) Object.assign(out.get(p.user_id) ?? {}, { venmo: p.venmo_handle, zelle: p.zelle_contact, country: p.country, state: p.state });
    }
    return out;
  }

  return {
    demo: false,

    // ---- Who is using the console ----
    async me() {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return null;
      const user = session.user;
      const [roles, level, factors] = await Promise.all([
        supabase.from('user_roles').select('role').eq('user_id', user.id).then(must),
        supabase.auth.mfa.getAuthenticatorAssuranceLevel().then(must),
        supabase.auth.mfa.listFactors().then(must),
      ]);
      const verified = (factors?.totp ?? []).filter(f => f.status === 'verified');
      return { id: user.id, email: user.email ?? null, guest: !!user.is_anonymous, role: roles[0]?.role ?? null,
        twoFactor: level.currentLevel === 'aal2', factorId: verified[0]?.id ?? null };
    },
    // Staff sign in to the account that holds their role; a guest session from the table is simply replaced.
    signInWithGoogle: () => auth.continueWithExistingAccount({ provider: 'google' }),
    sendEmailLink: email => auth.continueWithExistingAccount({ email }),
    signOut: () => supabase.auth.signOut().then(must),
    async enrollTwoFactor() {
      // An enrolment that was started and never finished would block a new one.
      const factors = must(await supabase.auth.mfa.listFactors());
      for (const f of factors?.all ?? []) if (f.status !== 'verified') await supabase.auth.mfa.unenroll({ factorId: f.id });
      const f = must(await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Daily Mahjong admin ' + new Date().toISOString().slice(0, 10) }));
      return { factorId: f.id, qr: f.totp.qr_code, secret: f.totp.secret };
    },
    verifyTwoFactor: (factorId, code) => supabase.auth.mfa.challengeAndVerify({ factorId, code: String(code).trim() }).then(must),

    // ---- Events ----
    async events() {
      const [rows, balances] = await Promise.all([
        supabase.from('tournaments').select('*').order('start_at', { ascending: false }).limit(60).then(must),
        supabase.from('tournament_balances').select('*').then(must),
      ]);
      const byId = new Map(balances.map(b => [b.tournament_id, b]));
      return rows.map(t => ({ ...t, balance: byId.get(t.id) ?? null }));
    },
    createEvent: fields => rpc('staff_create_tournament', { p_fields: fields }),
    setEventStatus: (id, status) => rpc('staff_set_tournament_status', { p_tournament_id: id, p_status: status }),

    // ---- Entries and payments ----
    async entries(tournamentId) {
      const rows = must(await supabase.from('entries').select('*').eq('tournament_id', tournamentId).order('registered_at'));
      const who = await people(rows.map(r => r.user_id));
      return rows.map(r => ({ ...r, name: who.get(r.user_id)?.name ?? 'Player', venmo: who.get(r.user_id)?.venmo ?? null, zelle: who.get(r.user_id)?.zelle ?? null }));
    },
    confirmPayment: (entryId, via, ref) => rpc('staff_confirm_payment', { p_entry_id: entryId, p_paid_via: via, p_paid_ref: ref || null }),
    setEntryStatus: (entryId, status, reason) => rpc('staff_set_entry_status', { p_entry_id: entryId, p_status: status, p_reason: reason }),
    setEntryResult: (entryId, place, points, prizeCents, reason) =>
      rpc('staff_set_entry_result', { p_entry_id: entryId, p_place: place, p_points: points, p_prize_cents: prizeCents, p_reason: reason || null }),
    imports: tournamentId => supabase.from('payment_imports').select('id,file_name,rows,matched,unmatched,created_at').eq('tournament_id', tournamentId).order('created_at', { ascending: false }).then(must),
    recordImport: (tournamentId, fileName, rows, matched, unmatched) =>
      rpc('staff_record_payment_import', { p_tournament_id: tournamentId, p_file_name: fileName, p_rows: rows, p_matched: matched, p_unmatched: unmatched }),

    // ---- The ledger ----
    ledger: tournamentId => supabase.from('ledger_current').select('*').eq('tournament_id', tournamentId).order('id').then(must),
    addLedger: r => rpc('staff_add_ledger', { p_type: r.type, p_amount_cents: r.amountCents, p_user_id: r.userId ?? null, p_tournament_id: r.tournamentId ?? null,
      p_entry_id: r.entryId ?? null, p_note: r.note ?? null, p_external_ref: r.externalRef ?? null, p_status: r.status ?? null, p_idempotency_key: r.key ?? null }),
    setLedgerStatus: (id, status, ref, note) => rpc('staff_set_ledger_status', { p_ledger_id: id, p_status: status, p_external_ref: ref || null, p_note: note || null }),

    // ---- Integrity ----
    async flags(status = 'open') {
      const rows = must(await supabase.from('flags').select('*').eq('status', status).order('created_at', { ascending: false }).limit(200));
      const who = await people(rows.flatMap(r => r.user_ids));
      return rows.map(r => ({ ...r, names: r.user_ids.map(id => who.get(id)?.name ?? id.slice(0, 8)) }));
    },
    reviewFlag: (id, status, note) => rpc('staff_review_flag', { p_flag_id: id, p_status: status, p_note: note }),

    // ---- Tables and hands ----
    async games(tournamentId) {
      const rows = must(await supabase.from('games').select('id,round,table_no,status,game_seats(seat,user_id,bot_level,final_points)').eq('tournament_id', tournamentId).order('round').order('table_no'));
      const who = await people(rows.flatMap(g => g.game_seats.map(s => s.user_id)));
      return rows.map(g => ({ id: g.id, round: g.round, table: g.table_no, status: g.status,
        seats: g.game_seats.sort((a, b) => a.seat - b.seat).map(s => ({ seat: s.seat, userId: s.user_id, name: s.user_id ? who.get(s.user_id)?.name ?? 'Player' : 'House bot', points: s.final_points })) }));
    },
    async gamesOf(userIds, tournamentId) {
      // Tables where all of these players sat together.
      let q = supabase.from('games').select('id,round,table_no,tournament_id,created_at,game_seats!inner(user_id)').in('game_seats.user_id', userIds).order('created_at', { ascending: false }).limit(200);
      if (tournamentId) q = q.eq('tournament_id', tournamentId);
      const rows = must(await q);
      return rows.filter(g => new Set(g.game_seats.map(s => s.user_id)).size >= userIds.length).map(g => ({ id: g.id, round: g.round, table: g.table_no }));
    },
    hands: gameId => supabase.from('hands').select('id,hand_no,seed,seed_hash,engine_version,dealer,round_wind,actions,result,deltas,ended_at').eq('game_id', gameId).order('hand_no').then(must),
    async seatsOf(gameId) {
      const rows = must(await supabase.from('game_seats').select('seat,user_id').eq('game_id', gameId).order('seat'));
      const who = await people(rows.map(s => s.user_id));
      return rows.map(s => s.user_id ? who.get(s.user_id)?.name ?? 'Player' : 'House bot');
    },

    // ---- People ----
    async findPlayers(text) {
      const q = String(text).trim().replace(/[^A-Za-z0-9_]/g, '');
      if (q.length < 2) return [];
      const rows = must(await supabase.from('profiles').select('id').ilike('display_name', q + '%').limit(20));
      return [...(await people(rows.map(r => r.id))).values()];
    },
    async player(id) {
      const [who, entries, ledger, flags] = await Promise.all([
        people([id]),
        supabase.from('entries').select('id,tournament_id,status,place,points,prize_cents,registered_at,ref_code').eq('user_id', id).order('registered_at', { ascending: false }).limit(50).then(must),
        supabase.from('ledger_current').select('id,type,amount_cents,status,tournament_id,created_at,note').eq('user_id', id).order('id', { ascending: false }).limit(100).then(must),
        supabase.from('flags').select('id,kind,status,created_at').contains('user_ids', [id]).order('created_at', { ascending: false }).limit(50).then(must),
      ]);
      return { ...who.get(id), entries, ledger, flags };
    },

    // ---- Admins only ----
    audit: ({ before = null, limit = 100 } = {}) => {
      let q = supabase.from('audit_log').select('*').order('id', { ascending: false }).limit(limit);
      if (before) q = q.lt('id', before);
      return q.then(must);
    },
    async roles() {
      const rows = must(await supabase.from('user_roles').select('user_id,role,granted_at').order('granted_at'));
      const who = await people(rows.map(r => r.user_id));
      return rows.map(r => ({ ...r, name: who.get(r.user_id)?.name ?? r.user_id.slice(0, 8) }));
    },
    setRole: (userId, role) => rpc('admin_set_role', { p_user_id: userId, p_role: role }),
    names: async ids => new Map([...(await people(ids))].map(([id, p]) => [id, p.name])),
  };
}
