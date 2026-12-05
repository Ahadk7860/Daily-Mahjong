# @daily-mahjong/payouts

Phase 5 of the build plan (`docs/BUILD_PLAN.md`): the money side of a tournament, as pure
TypeScript with no runtime dependencies and no I/O. The game server and admin console call
these functions and store the results in the `tournaments`, `entries`, `ledger` and
`payment_imports` tables. Every amount is an integer number of cents; percentages are basis
points (1000 = 10%).

```bash
cd packages/payouts
npm install          # dev only: TypeScript for the type check
npm test             # node --test, runs the .ts files directly (Node 22.18+)
npm run typecheck
PAYOUT_SEED=123 npm test   # replay the randomized run with another seed
```

## What is in it

| Module | What it does |
| --- | --- |
| `pool.ts` | `computePool`: gross, house cut (percent or flat per entry, default 10%), added money, guarantee and overlay |
| `tables.ts` | Default payout tables by field size, validation, and a suggested top-15% table for 64+ players that the admin can edit |
| `payouts.ts` | `distributePrizes`: rounding to the event unit (1¢ or $1), ties, leftovers to 1st |
| `ledger.ts` | Append-only `Ledger` with signed rows, status changes as separate events, idempotency keys, `eventBalance`, per-player yearly totals |
| `refcode.ts` | `MJ-1042-K7Q` reference codes and finding them in free-text Venmo notes |
| `venmo.ts` | Venmo statement CSV parser (1 MB cap) and `reconcileVenmo`, which matches rows by code and amount and lists every mismatch |
| `event.ts` | Lifecycle helpers: manual confirm, free-entry ticket, refund, `settleEvent`, `cancelEvent` |
| `settlement.ts` | Settlement sheet with Open-in-Venmo links, `awaiting_details` lines, mark sent/received, formula-safe CSV export |

## Rules as implemented

- **Prize pool:** `gross = entries × fee + added`; `house cut = entries × fee × rate` (rounded down to the cent) or `entries × flat`; `pool = max(gross − cut, guarantee)`; the difference is the overlay.
- **Entries** counted in the pool are paid entries, including redeemed free-entry tickets and no-shows who were not refunded. The payout table is chosen by that number.
- **Rounding:** each place prize is rounded down to the unit, and the leftover goes to 1st, so prizes always add up to the pool.
- **Ties:** finishers use competition ranking (1, 2, 2, 4). Tied players share the prizes for the places they cover, evenly, rounded down to the unit. All leftover from tie splits, and the prizes of paid places nobody reached, goes to 1st place. If 1st is tied, the last indivisible units go one at a time by `tieOrder` (pass registration order, the plan's last tiebreak).
- **Ledger signs** are from the event's prize account: money in is positive (`entry`, `ticket`, `added`, `overlay`), money out is negative (`refund`, `prize`, `house_cut`), `adjustment` is either and needs a reason. A settled event sums to exactly zero. This is the plan's check (entries − refunds = prizes + house cut − overlay) with the `ticket` and `added` rows included, which it needs to hold when added money or tickets are used.
- **Statuses:** rows are never edited. A status change (`pending → sent → received`, `pending → confirmed`) is its own record with who, when and the Venmo transaction ID, so `ledger` can stay append-only in Postgres with a small `ledger_status` history table, or a status column whose only allowed update is a forward transition.

## Tests

`test/randomized.test.ts` is the Phase 5 "done when": 50 randomized events, field sizes 4–128,
ties forced in every event (including ties for 1st and ties across the last paid place),
guarantees on and off, 1¢ and $1 units, percent and flat cuts, tickets, withdrawals, no-shows
and noisy Venmo CSVs. Each event goes registration → CSV reconciliation → manual fixes →
settlement → settlement sheet → marked sent, and must balance to the cent. The same run
repeats on 20 more seeds.
