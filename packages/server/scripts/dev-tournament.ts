// A small tournament to look at locally, no accounts needed: you and others who never show up
// (their seats play the default move), with short rounds and breaks.
//   node packages/server/scripts/dev-tournament.ts        (then serve the site: python3 -m http.server 8123)
//   http://localhost:8123/play/?room=EVDEV00000&server=ws://localhost:8787/ws&token=dev:you:You
import { GameServer, MemoryBackend, MemoryStore } from '../src/index.ts';

const players = Math.max(4, Number(process.env.PLAYERS) || 8);
const server = new GameServer({ backend: new MemoryBackend(), store: new MemoryStore(), origins: ['*'], tournamentPollMs: 0, tournamentStartMs: 3000,
  tableConfig: { awayMs: 150 } });
const port = await server.listen(Number(process.env.PORT) || 8787);
const ids = ['you', ...Array.from({ length: players - 1 }, (_, i) => `p${i + 2}`)];
const t = await server.startTournament(
  { id: 'dev00000-0000-4000-8000-000000000000', name: 'Local test event', minPlayers: 4, maxPlayers: 256,
    format: { rounds: 2, handsPerRound: Number(process.env.HANDS) || 2, finalHands: 2, breakMs: 15000, roundCapMs: 0, minFaan: Number(process.env.MIN_FAAN ?? 3) } },
  ids.map((id, i) => ({ userId: id, entryId: null, name: id === 'you' ? 'You' : `Player ${i + 1}`, registeredAt: i })));
console.log(`Tournament ${t.code} is running on ws://localhost:${port}/ws with ${players} players.`);
