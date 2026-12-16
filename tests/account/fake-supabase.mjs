// A tiny stand-in for supabase-js, enough to test lib/account without a network.

export function fakeSupabase({ session = null, rpc = {}, tables = {}, auth = {} } = {}) {
  const calls = [];
  let current = session;
  let listener = () => {};
  const record = (name, args) => { calls.push({ name, args }); };

  const builder = (table) => {
    const q = { table, ops: [] };
    const result = () => {
      const r = tables[table];
      return typeof r === 'function' ? r(q) : (r ?? { data: null, error: null });
    };
    const chain = new Proxy({}, {
      get(_, prop) {
        if (prop === 'then') {
          return (res, rej) => Promise.resolve(result()).then(res, rej);
        }
        return (...args) => { q.ops.push([prop, ...args]); record(`from.${table}.${String(prop)}`, args); return chain; };
      },
    });
    return chain;
  };

  const client = {
    calls,
    setSession(s) { current = s; listener('SIGNED_IN', s); },
    from: (t) => builder(t),
    async rpc(name, args) {
      record(`rpc.${name}`, args);
      const r = rpc[name];
      return typeof r === 'function' ? r(args) : (r ?? { data: null, error: null });
    },
    auth: {
      onAuthStateChange(fn) { listener = fn; return { data: { subscription: { unsubscribe() {} } } }; },
      async getSession() { record('auth.getSession'); return { data: { session: current }, error: null }; },
      async signInAnonymously(args) {
        record('auth.signInAnonymously', args);
        current = { access_token: 'guest-jwt', user: { id: 'guest-1', is_anonymous: true } };
        return { data: { session: current, user: current.user }, error: null };
      },
      async linkIdentity(args) { record('auth.linkIdentity', args); return { data: { url: 'x' }, error: null }; },
      async signInWithOAuth(args) { record('auth.signInWithOAuth', args); return { data: { url: 'x' }, error: null }; },
      async signInWithOtp(args) { record('auth.signInWithOtp', args); return { data: {}, error: null }; },
      async verifyOtp(args) {
        record('auth.verifyOtp', args);
        if (auth.verifyOtp) return auth.verifyOtp(args);
        current = { access_token: 'code-jwt', user: { id: 'user-1', is_anonymous: false, email: args.email } };
        listener('SIGNED_IN', current);
        return { data: { session: current, user: current.user }, error: null };
      },
      async updateUser(...args) {
        record('auth.updateUser', args);
        return auth.updateUser ? auth.updateUser(...args) : { data: {}, error: null };
      },
      async setSession(tokens) {
        record('auth.setSession', tokens);
        if (auth.setSession) return auth.setSession(tokens);
        current = { ...tokens, user: { id: 'user-1', is_anonymous: false } };
        listener('SIGNED_IN', current);
        return { data: { session: current, user: current.user }, error: null };
      },
      async signOut() { record('auth.signOut'); current = null; return { error: null }; },
      mfa: {},
    },
  };
  return client;
}

export function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)),
           removeItem: (k) => m.delete(k), _map: m };
}

export function fakeLocation(url) {
  const u = new URL(url);
  return { origin: u.origin, pathname: u.pathname, search: u.search, hash: u.hash };
}
