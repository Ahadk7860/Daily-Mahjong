// Local play against the real server, no accounts needed:
//   node packages/server/scripts/dev-table.ts            (then serve the site: python3 -m http.server 8123)
//   http://localhost:8123/play/?room=DEVTBL&server=ws://localhost:8787/ws&token=dev:you:You
// Add more people with HUMANS=2..4; they join with token=dev:p2:Name, dev:p3:Name, dev:p4:Name.
import { GameServer, MemoryBackend, MemoryStore } from '../src/index.ts';

const humans = Math.min(4, Math.max(1, Number(process.env.HUMANS) || 1));
const ids = ['you', 'p2', 'p3', 'p4'];
const server = new GameServer({ backend: new MemoryBackend(), store: new MemoryStore(), origins: ['*'] });
const port = await server.listen(Number(process.env.PORT) || 8787);
await server.createRoom({
  id: 'DEVTBL', kind: 'room', startAfterMs: 0,
  seats: [0, 1, 2, 3].map(i => i < humans ? { user: { id: ids[i], name: ids[i], guest: true } } : { user: null, skill: 1 }),
  config: { minFaan: Number(process.env.MIN_FAAN ?? 3) },
});
console.log(`Table DEVTBL is waiting on ws://localhost:${port}/ws for ${humans} player(s).`);
