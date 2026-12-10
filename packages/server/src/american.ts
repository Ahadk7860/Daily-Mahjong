// Lets a room run the American game. Import this once wherever American tables
// should exist: the game server (main.ts) and the American pages' browser host.
// Nothing here may import Node-only modules.
import { AmericanGame, AmericanTable } from '@daily-mahjong/engine/american';
import type { AmAction, AmTableConfig, AmTableState } from '@daily-mahjong/engine/american';
import type { Table } from '@daily-mahjong/engine';
import { ENGINES } from './room.ts';

// The American table has the same public methods as the Hong Kong one and sends the same envelopes,
// so the room, the lobby and the tournament code run it without knowing which game it is.
ENGINES.american = {
  create: (seats, config, io) => new AmericanTable(seats, config as Partial<AmTableConfig>, io) as unknown as Table,
  restore: (state, io) => AmericanTable.restore(state as unknown as AmTableState, io) as unknown as Table,
  game: data => {
    const g = AmericanGame.restore(data);
    return { advance: () => g.advance(), apply: (p, a) => g.apply(p, a as unknown as AmAction), snapshot: () => g.snapshot() };
  },
};
