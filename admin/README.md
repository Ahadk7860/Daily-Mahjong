# Organizer console (`/admin/`)

A static page, like the rest of the site. It holds no secret key: it signs staff in with their
normal account and talks to Supabase as that person.

## Who can get in

1. **A staff role.** A row in `user_roles` (`organizer` or `admin`). Admins give roles on the
   Staff roles screen. The very first admin is made by hand, once, in the Supabase SQL editor:

   ```sql
   insert into public.user_roles (user_id, role)
   select id, 'admin' from auth.users where email = 'you@example.com';
   ```

2. **Two-factor.** On first sign-in the console walks through setting up an authenticator app.
   After that it asks for a code on every sign-in.

Both are enforced by the database, not by this page. Staff tables are only readable on a
two-factor staff session (row-level security), and every change goes through a `staff_*` or
`admin_*` function that checks the role and two-factor again and writes a line to `audit_log`.
The console never writes a table directly; `tests/admin/admin.test.mjs` holds it to that.

## Screens

| Screen | What it does |
| --- | --- |
| Events | Create a draft, open registration and check-in, cancel. Live counts, prize pool and ledger balance |
| Entries and payments | Confirm a payment by hand, upload a Venmo statement and confirm the matches, withdraw, refund, check in |
| Results | Places, points and prizes. A change needs a reason |
| Settlement | Prizes with an "Open in Venmo" link each, mark sent with the transaction ID, refunds, adjustments, CSV download, the balance check, and "Settle this event" if the server could not |
| Tables and replay | Every table by round, every hand step by step with all four hands shown, the seed checked against its hash |
| Review queue | Integrity flags with the numbers behind them and the hands the players shared. Dismiss or record the action taken |
| Players | Payment details, events, money, flags |
| Audit log, Staff roles | Admins only |

The app never moves money. "Mark sent" records that you paid; it does not pay.

## Files

- `admin.js` screens, `ui.js` building blocks, `admin.css` look.
- `data.js` every database call. `demo.js` the same interface over made-up data.
- `money.js` is generated from `packages/payouts` and the server's settlement plan by
  `npm run build`, so the console and the server work prizes out with the same code.

## Trying it without an account

Serve the site locally and open `http://localhost:8123/admin/?demo=1`. The demo only works on
localhost, saves nothing and contacts nothing.
