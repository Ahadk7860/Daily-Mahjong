// Rooms with friends with no game server. The host's browser runs the table
// (host.js); this file carries the messages between the host and each friend.
//
//   friend's page ── sealed frames ──> a broadcast channel named after the room ──> host's page
//
// The channel is Supabase Realtime "broadcast" (a plain WebSocket, the public key
// only, no sign-in, nothing stored) or, with ?relay=local, a BroadcastChannel
// between tabs of one browser for development and tests.
//
// A broadcast channel is readable by anyone who knows the room code, so nothing
// travels in the clear: every browser has its own key pair, the host and each
// friend agree a key between the two of them (ECDH), and each message is sealed
// with it (AES-GCM). A friend can read only what the host sealed for them, which
// is what keeps one player's tiles from the others. A player's id is the
// fingerprint of their public key, so the same browser is the same person.
//
// To the rest of the page both ends look like a WebSocket, so NetDriver and the
// in-browser host need no special cases.

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = text => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const CURVE = { name: 'ECDH', namedCurve: 'P-256' };

async function fingerprint(pubRaw) {
  return b64(await crypto.subtle.digest('SHA-256', pubRaw)).slice(0, 22);
}

/** This browser's key pair, made once and kept. Returns { id, pub, privateKey }. */
let mine = null;
export function identity() {
  return mine ??= (async () => {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('mahjong-peer') || 'null'); } catch { /* storage may be unavailable */ }
    if (saved?.pub && saved?.priv) {
      try {
        const privateKey = await crypto.subtle.importKey('jwk', saved.priv, CURVE, false, ['deriveKey']);
        const pub = unb64(saved.pub);
        return { id: await fingerprint(pub), pub: saved.pub, privateKey };
      } catch { /* a damaged record: make a new one */ }
    }
    const pair = await crypto.subtle.generateKey(CURVE, true, ['deriveKey']);
    const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    const priv = await crypto.subtle.exportKey('jwk', pair.privateKey);
    try { localStorage.setItem('mahjong-peer', JSON.stringify({ pub: b64(pub), priv })); } catch { /* a private window: a new person each visit */ }
    return { id: await fingerprint(pub), pub: b64(pub), privateKey: pair.privateKey };
  })();
}

async function sharedKey(privateKey, theirPub) {
  const pub = await crypto.subtle.importKey('raw', unb64(theirPub), CURVE, false, []);
  return crypto.subtle.deriveKey({ name: 'ECDH', public: pub }, privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function seal(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(value)));
  return { n: b64(iv), c: b64(data) };
}

async function unseal(key, box) {
  return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.n) }, key, unb64(box.c))));
}

// ---- The channel ----
// One per room per page: { send(frame), listen(fn) -> stop, up, onState(fn) -> stop, close() }.

const channels = new Map();

/**
 * @param {{ room: string, local?: boolean, url?: string, key?: string }} opts
 *   url/key: the Supabase project URL and its public (publishable) key.
 */
export function openChannel(opts) {
  const name = `mj-${opts.room}`;
  let ch = channels.get(name);
  if (ch) return ch;
  const listeners = new Set();
  const watchers = new Set();
  const emit = frame => { for (const fn of [...listeners]) { try { fn(frame); } catch (e) { console.error(e); } } };
  const setUp = up => { if (ch.up === up) return; ch.up = up; for (const fn of [...watchers]) fn(up); };
  ch = {
    up: false,
    listen(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    onState(fn) { watchers.add(fn); return () => watchers.delete(fn); },
    send() { return false; },
    close() { channels.delete(name); },
  };
  channels.set(name, ch);

  if (opts.local) {
    const bc = new BroadcastChannel(name);
    bc.onmessage = e => emit(e.data);
    ch.send = frame => { bc.postMessage(frame); return true; };
    ch.close = () => { bc.close(); channels.delete(name); };
    queueMicrotask(() => setUp(true));
    return ch;
  }

  // Supabase Realtime speaks Phoenix channels: join a topic, then push "broadcast" events to it.
  const address = `${opts.url.replace(/^http/, 'ws').replace(/\/+$/, '')}/realtime/v1/websocket?apikey=${encodeURIComponent(opts.key)}&vsn=1.0.0`;
  const topic = `realtime:${name}`;
  let ws = null, ref = 0, beat = null, retry = null, tries = 0, closed = false, lastPong = 0;
  const connect = () => {
    if (closed) return;
    const sock = ws = new WebSocket(address);
    sock.onopen = () => {
      sock.send(JSON.stringify({ topic, event: 'phx_join', ref: String(++ref), payload: { config: { broadcast: { self: false, ack: false }, presence: { key: '' }, private: false } } }));
      lastPong = Date.now();
      beat = setInterval(() => {
        // A socket that has stopped answering is dead even if the browser has not noticed yet.
        if (Date.now() - lastPong > 70000) { try { sock.close(); } catch { /* already closed */ } return; }
        if (sock.readyState === 1) sock.send(JSON.stringify({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(++ref) }));
      }, 25000);
    };
    sock.onmessage = e => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.topic === 'phoenix') { lastPong = Date.now(); return; }
      if (m.topic !== topic) return;
      if (m.event === 'phx_reply') { if (m.payload?.status === 'ok') { tries = 0; setUp(true); } else if (m.payload?.status === 'error') sock.close(); }
      else if (m.event === 'broadcast' && m.payload?.event === 'm') emit(m.payload.payload);
      else if (m.event === 'phx_error' || m.event === 'phx_close') sock.close();
    };
    sock.onclose = () => {
      if (sock !== ws) return;
      clearInterval(beat);
      ws = null;
      setUp(false);
      if (!closed) retry = setTimeout(connect, Math.min(8000, 500 * 2 ** tries++));
    };
    sock.onerror = () => { try { sock.close(); } catch { /* already closed */ } };
  };
  ch.send = frame => {
    if (!ch.up || !ws || ws.readyState !== 1) return false;
    ws.send(JSON.stringify({ topic, event: 'broadcast', ref: String(++ref), payload: { type: 'broadcast', event: 'm', payload: frame } }));
    return true;
  };
  ch.close = () => { closed = true; clearTimeout(retry); clearInterval(beat); try { ws?.close(); } catch { /* already closed */ } channels.delete(name); };
  // A phone coming back from sleep: find out now rather than at the next heartbeat.
  addEventListener('online', () => { if (!ws && !closed) { clearTimeout(retry); connect(); } });
  connect();
  return ch;
}

// ---- A friend's end: looks like a WebSocket to NetDriver ----

const OPEN_EVERY = 1500;      // keep knocking this often until the host answers
const GIVE_UP = 9000;         // then report "not connected" so the page can say the host is away
const SILENCE = 40000;        // an open connection with nothing heard for this long is gone (NetDriver pings every 15 s)

/** @returns a class to pass as NetDriver's `WebSocket`. */
export function guestSocket(channelOpts, me) {
  return class RelaySocket {
    constructor() {
      this.readyState = 0;
      this.onopen = this.onmessage = this.onclose = this.onerror = null;
      this.conn = b64(crypto.getRandomValues(new Uint8Array(6)));
      this.key = null;
      this.hostPub = null;
      this.out = 0;
      this.seen = 0;
      this.heard = Date.now();
      this.work = Promise.resolve();
      this.ch = openChannel(channelOpts);
      this.stops = [this.ch.listen(f => this.frame(f)), this.ch.onState(up => { if (up) this.knock(); else this.fail(1006, 'Connection lost'); })];
      this.timer = setInterval(() => this.tick(), 1000);
      this.born = Date.now();
      this.lastKnock = 0;
      if (this.ch.up) queueMicrotask(() => this.knock());
    }

    knock() {
      if (this.readyState !== 0) return;
      this.lastKnock = Date.now();
      this.ch.send({ k: 'open', f: me.id, s: this.conn, pk: me.pub });
    }

    tick() {
      const now = Date.now();
      if (this.readyState === 0) {
        if (now - this.born > GIVE_UP) this.fail(1006, 'The host is not here');
        else if (now - this.lastKnock >= OPEN_EVERY) this.knock();
      } else if (this.readyState === 1 && now - this.heard > SILENCE) this.fail(1006, 'The host went quiet');
    }

    frame(f) {
      if (!f || typeof f !== 'object' || this.readyState === 3) return;
      if (f.hi) { this.knock(); return; }                           // the host has just arrived
      if (f.bye) { if (this.readyState === 1) this.fail(1012, 'The host left'); return; }
      const box = f.h && f.to && f.to[`${me.id}:${this.conn}`];
      if (!box) return;
      if (this.hostPub && f.h !== this.hostPub) return;             // one host per connection
      // One at a time, so messages are handed on in the order they came.
      this.work = this.work.then(async () => {
        if (this.readyState === 3) return;
        this.key ??= await sharedKey(me.privateKey, f.h);
        const msg = await unseal(this.key, box);
        this.hostPub = f.h;
        this.heard = Date.now();
        if (msg.k === 'accept') {
          if (this.readyState === 0) { this.readyState = 1; this.onopen?.({}); }
        } else if (msg.k === 'd') {
          if (!(msg.i > this.seen)) return;                        // a repeat
          this.seen = msg.i;
          for (const text of msg.d) this.onmessage?.({ data: text });
        } else if (msg.k === 'x') this.fail(msg.code || 1000, msg.reason || '');
      }).catch(() => { if (!this.hostPub) this.key = null; });      // not sealed for us after all
    }

    send(text) {
      if (this.readyState !== 1 || !this.key) return;
      const i = ++this.out;
      this.work = this.work.then(async () => { this.ch.send({ f: me.id, s: this.conn, e: await seal(this.key, { k: 'd', i, d: text }) }); }).catch(() => {});
    }

    close(code = 1000, reason = '') {
      if (this.readyState === 3) return;
      if (this.key) { const key = this.key; seal(key, { k: 'x' }).then(e => this.ch.send({ f: me.id, s: this.conn, e })).catch(() => {}); }
      this.fail(code, reason);
    }

    fail(code, reason) {
      if (this.readyState === 3) return;
      this.readyState = 3;
      clearInterval(this.timer);
      for (const stop of this.stops) stop();
      queueMicrotask(() => this.onclose?.({ code, reason }));
    }
  };
}

// ---- The host's end: turns sealed frames into connections for the in-browser host ----

const HOST_SILENCE = 45000;

/**
 * @param {object} channelOpts
 * @param {{ id: string, pub: string, privateKey: CryptoKey }} me
 * @param {(sock: { id: string, send: Function, close: Function, onmessage: Function|null, onclose: Function|null }) => void} accept
 * @returns {{ close(): void }}
 */
export function hostRelay(channelOpts, me, accept) {
  const ch = openChannel(channelOpts);
  const conns = new Map();          // "<id>:<conn>" -> { key, sock, out, seen, heard, queue }
  const keys = new Map();           // id -> shared key (one per person, however many tabs)
  let flushing = false;
  let work = Promise.resolve();
  let closed = false;

  // Everything the table sends in one go (a discard told to three seats) leaves as one frame.
  const flush = () => {
    flushing = false;
    const batch = [];
    for (const [name, c] of conns) if (c.queue.length) { batch.push([name, c, { k: 'd', i: ++c.out, d: c.queue }]); c.queue = []; }
    if (batch.length) post(batch);
  };
  const post = batch => {
    work = work.then(async () => {
      const to = {};
      for (const [name, c, msg] of batch) to[name] = await seal(c.key, msg);
      ch.send({ h: me.pub, to });
    }).catch(e => console.error(e));
  };

  const drop = (name, tell) => {
    const c = conns.get(name);
    if (!c) return;
    conns.delete(name);
    if (tell) post([[name, c, { k: 'x', code: tell.code, reason: tell.reason }]]);
    c.sock.onclose?.();
  };

  async function open(f) {
    if (typeof f.f !== 'string' || typeof f.s !== 'string' || typeof f.pk !== 'string' || f.s.length > 16 || f.pk.length > 120) return;
    const name = `${f.f}:${f.s}`;
    let c = conns.get(name);
    if (!c) {
      if (conns.size >= 40) return;
      if (await fingerprint(unb64(f.pk)) !== f.f) return;          // the id must be the key's own fingerprint
      let key = keys.get(f.f);
      if (!key) { key = await sharedKey(me.privateKey, f.pk); keys.set(f.f, key); }
      if (conns.has(name) || closed) return;
      const sock = {
        id: f.f, onmessage: null, onclose: null,
        send(text) { const cur = conns.get(name); if (!cur) return; cur.queue.push(text); if (!flushing) { flushing = true; queueMicrotask(flush); } },
        close(code, reason) { if (conns.has(name)) { flush(); drop(name, { code, reason }); } },
      };
      c = { key, sock, out: 0, seen: 0, heard: Date.now(), queue: [] };
      conns.set(name, c);
      accept(sock);
    }
    c.heard = Date.now();
    post([[name, c, { k: 'accept' }]]);
  }

  // Frames are worked through one at a time so each connection's messages stay in order.
  let inbox = Promise.resolve();
  const stopListening = ch.listen(f => {
    if (!f || typeof f !== 'object' || f.h) return;
    inbox = inbox.then(async () => {
      if (closed) return;
      if (f.k === 'open') { await open(f); return; }
      const name = `${f.f}:${f.s}`;
      const c = conns.get(name);
      if (!c || !f.e) return;
      const msg = await unseal(c.key, f.e);
      c.heard = Date.now();
      if (msg.k === 'x') drop(name, null);
      else if (msg.k === 'd' && msg.i > c.seen && typeof msg.d === 'string') { c.seen = msg.i; c.sock.onmessage?.(msg.d); }
    }).catch(() => { /* not sealed by who it claims to be from: ignored */ });
  });

  const hello = () => ch.send({ h: me.pub, hi: 1 });
  const stopState = ch.onState(up => {
    if (up) { hello(); return; }
    // The channel dropped: frames may be lost, so every friend starts again from a fresh snapshot.
    for (const name of [...conns.keys()]) drop(name, null);
  });
  if (ch.up) hello();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [name, c] of conns) if (now - c.heard > HOST_SILENCE) drop(name, null);
  }, 10000);
  const bye = () => ch.send({ h: me.pub, bye: 1 });
  addEventListener('pagehide', bye);

  return {
    get up() { return ch.up; },
    onState: fn => ch.onState(fn),
    close() {
      closed = true;
      clearInterval(sweep);
      removeEventListener('pagehide', bye);
      bye();
      stopListening();
      stopState();
      for (const name of [...conns.keys()]) drop(name, null);
    },
  };
}

/** The host's own seat: a "WebSocket" wired straight to the in-browser host, no relay in between. */
export function loopbackSocket(accept, id) {
  return class LoopSocket {
    constructor() {
      this.readyState = 0;
      this.onopen = this.onmessage = this.onclose = this.onerror = null;
      const self = this;
      this.sock = {
        id, onmessage: null, onclose: null,
        send(text) { queueMicrotask(() => { if (self.readyState === 1) self.onmessage?.({ data: text }); }); },
        close(code, reason) { self.end(code, reason, false); },
      };
      queueMicrotask(() => {
        if (this.readyState !== 0) return;
        this.readyState = 1;
        accept(this.sock);
        this.onopen?.({});
      });
    }
    send(text) { if (this.readyState === 1) queueMicrotask(() => this.sock.onmessage?.(text)); }
    close(code = 1000, reason = '') { this.end(code, reason, true); }
    end(code, reason, mine) {
      if (this.readyState === 3) return;
      this.readyState = 3;
      if (mine) this.sock.onclose?.();
      queueMicrotask(() => this.onclose?.({ code, reason }));
    }
  };
}

// No I, O, 0 or 1: codes are read aloud and typed on phones.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function newRoomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return [...bytes].map(b => ALPHABET[b % 32]).join('');
}
