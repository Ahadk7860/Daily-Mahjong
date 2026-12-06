// A stand-in for Supabase Realtime's broadcast channels, for trying rooms with no game server on your own machine:
//   node packages/server/scripts/dev-relay.ts          (then serve the site: python3 -m http.server 8123)
//   open http://localhost:8123/play/?new with, in the page, MAHJONG8_CONFIG = { supabaseUrl: 'http://localhost:8799', supabaseAnonKey: 'dev' }
// It speaks just enough of the Phoenix channel protocol for play/relay.js: join a topic, heartbeat, broadcast to the others.
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';

const port = Number(process.env.PORT) || 8799;
const topics = new Map<string, Set<WebSocket>>();
let frames = 0;
const wss = new WebSocketServer({ port, path: '/realtime/v1/websocket' });
wss.on('connection', ws => {
  const joined = new Set<string>();
  ws.on('message', data => {
    let m: { topic: string; event: string; ref?: string; payload?: unknown };
    try { m = JSON.parse(String(data)); } catch { return; }
    if (m.event === 'heartbeat') ws.send(JSON.stringify({ topic: 'phoenix', event: 'phx_reply', ref: m.ref, payload: { status: 'ok', response: {} } }));
    else if (m.event === 'phx_join') {
      joined.add(m.topic);
      topics.set(m.topic, (topics.get(m.topic) ?? new Set()).add(ws));
      ws.send(JSON.stringify({ topic: m.topic, event: 'phx_reply', ref: m.ref, payload: { status: 'ok', response: { postgres_changes: [] } } }));
    } else if (m.event === 'broadcast' && joined.has(m.topic)) {
      frames++;
      const text = JSON.stringify({ topic: m.topic, event: 'broadcast', ref: null, payload: m.payload });
      for (const other of topics.get(m.topic) ?? []) if (other !== ws && other.readyState === 1) other.send(text);
    }
  });
  ws.on('close', () => { for (const t of joined) { topics.get(t)?.delete(ws); if (!topics.get(t)?.size) topics.delete(t); } });
});
process.on('SIGUSR2', () => console.log(JSON.stringify({ frames, topics: topics.size })));
console.log(`Relay stand-in on ws://localhost:${port}/realtime/v1/websocket`);
