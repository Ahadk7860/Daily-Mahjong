// Generated from packages/payouts/src and packages/server/src/settle.ts by `npm run build`. Do not edit by hand.

// packages/payouts/src/money.ts
var FULL_BPS = 1e4;
var MoneyError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "MoneyError";
  }
};
function assertCents(value, label) {
  if (!Number.isSafeInteger(value)) {
    throw new MoneyError(`${label} must be a whole number of cents, got ${value}`);
  }
}
function assertNonNegativeCents(value, label) {
  assertCents(value, label);
  if (value < 0) throw new MoneyError(`${label} must not be negative, got ${value}`);
}
function applyBps(amount, bps) {
  assertNonNegativeCents(amount, "amount");
  if (!Number.isSafeInteger(bps) || bps < 0) throw new MoneyError(`bps must be a non-negative integer, got ${bps}`);
  const product = amount * bps;
  if (!Number.isSafeInteger(product)) {
    return Number(BigInt(amount) * BigInt(bps) / BigInt(FULL_BPS));
  }
  return Math.floor(product / FULL_BPS);
}
function floorToUnit(amount, unit) {
  assertNonNegativeCents(amount, "amount");
  assertUnit(unit);
  return amount - amount % unit;
}
function assertUnit(unit) {
  if (!Number.isSafeInteger(unit) || unit < 1) throw new MoneyError(`unit must be a positive whole number of cents, got ${unit}`);
}
function formatCents(amount) {
  assertCents(amount, "amount");
  const sign = amount < 0 ? "-" : "";
  const abs = Math.abs(amount);
  const dollars = Math.floor(abs / 100);
  const cents = abs % 100;
  return `${sign}${dollars}.${cents.toString().padStart(2, "0")}`;
}
function formatUsd(amount) {
  const s = formatCents(amount);
  return s.startsWith("-") ? `-$${s.slice(1)}` : `$${s}`;
}
function parseMoney(input) {
  let s = input.trim();
  if (s === "") throw new MoneyError("empty amount");
  let negative = false;
  if (s.startsWith("(") && s.endsWith(")")) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1).trim();
  } else if (s.startsWith("+")) {
    s = s.slice(1).trim();
  }
  s = s.replace(/^\$\s*/, "").replace(/^USD\s*/i, "").replace(/,/g, "").trim();
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) throw new MoneyError(`not a money amount: "${input}"`);
  const whole = Number(m[1]);
  const frac = Number(((m[2] ?? "") + "00").slice(0, 2));
  const cents = whole * 100 + frac;
  assertCents(cents, "amount");
  return negative ? -cents : cents;
}

// packages/payouts/src/pool.ts
var DEFAULT_CUT_BPS = 1e3;
function normalizeConfig(cfg) {
  const out = {
    entryCents: cfg.entryCents,
    cutBps: cfg.cutBps ?? DEFAULT_CUT_BPS,
    cutFlatCents: cfg.cutFlatCents ?? null,
    addedCents: cfg.addedCents ?? 0,
    guaranteeCents: cfg.guaranteeCents ?? 0,
    unitCents: cfg.unitCents ?? 1
  };
  assertNonNegativeCents(out.entryCents, "entryCents");
  assertNonNegativeCents(out.addedCents, "addedCents");
  assertNonNegativeCents(out.guaranteeCents, "guaranteeCents");
  if (out.cutFlatCents !== null) assertNonNegativeCents(out.cutFlatCents, "cutFlatCents");
  if (!Number.isSafeInteger(out.cutBps) || out.cutBps < 0 || out.cutBps > 1e4) {
    throw new MoneyError(`cutBps must be an integer from 0 to 10000, got ${out.cutBps}`);
  }
  assertUnit(out.unitCents);
  return out;
}
function computePool(cfg, entries) {
  const c = normalizeConfig(cfg);
  if (!Number.isSafeInteger(entries) || entries < 0) throw new MoneyError(`entries must be a non-negative integer, got ${entries}`);
  const entryRevenueCents = entries * c.entryCents;
  const grossCents = entryRevenueCents + c.addedCents;
  const rawCut = c.cutFlatCents !== null ? entries * c.cutFlatCents : applyBps(entryRevenueCents, c.cutBps);
  const houseCutCents = Math.min(rawCut, entryRevenueCents);
  const poolBeforeGuaranteeCents = grossCents - houseCutCents;
  const prizePoolCents = Math.max(poolBeforeGuaranteeCents, c.guaranteeCents);
  const overlayCents = prizePoolCents - poolBeforeGuaranteeCents;
  return {
    entries,
    entryRevenueCents,
    addedCents: c.addedCents,
    grossCents,
    houseCutCents,
    poolBeforeGuaranteeCents,
    prizePoolCents,
    overlayCents
  };
}

// packages/payouts/src/tables.ts
var DEFAULT_BRACKETS = [
  { minPlayers: 4, maxPlayers: 7, table: [7e3, 3e3] },
  { minPlayers: 8, maxPlayers: 15, table: [5e3, 3e3, 2e3] },
  { minPlayers: 16, maxPlayers: 31, table: [4500, 2700, 1800, 1e3] },
  { minPlayers: 32, maxPlayers: 63, table: [3800, 2200, 1400, 1e3, 800, 800] }
];
var MIN_PLAYERS = 4;
var LARGE_FIELD_PAID_BPS = 1500;
function validatePayoutTable(table) {
  if (table.length === 0) throw new MoneyError("payout table is empty");
  let sum = 0;
  for (const [i, bps] of table.entries()) {
    if (!Number.isSafeInteger(bps) || bps <= 0) throw new MoneyError(`payout table place ${i + 1} must be a positive integer of bps, got ${bps}`);
    const prev = table[i - 1];
    if (prev !== void 0 && bps > prev) throw new MoneyError(`payout table must not pay place ${i + 1} more than place ${i}`);
    sum += bps;
  }
  if (sum !== FULL_BPS) throw new MoneyError(`payout table must sum to 10000 bps (100%), got ${sum}`);
}
function largeFieldPaidPlaces(players) {
  return Math.ceil(players * LARGE_FIELD_PAID_BPS / FULL_BPS);
}
function generateTopPercentTable(players) {
  const places = largeFieldPaidPlaces(players);
  const weights = Array.from({ length: places }, (_, i) => 1 / Math.pow(i + 1, 0.85));
  const total = weights.reduce((a, b) => a + b, 0);
  const table = weights.map((w) => Math.max(1, Math.floor(w / total * FULL_BPS)));
  const diff = FULL_BPS - table.reduce((a, b) => a + b, 0);
  table[0] = (table[0] ?? 0) + diff;
  validatePayoutTable(table);
  return table;
}
function payoutTableFor(players, overrides, brackets = DEFAULT_BRACKETS) {
  if (overrides) {
    validatePayoutTable(overrides);
    return overrides;
  }
  if (!Number.isSafeInteger(players) || players < MIN_PLAYERS) {
    throw new MoneyError(`a tournament needs at least ${MIN_PLAYERS} paid players, got ${players}`);
  }
  const bracket = brackets.find((b) => players >= b.minPlayers && players <= b.maxPlayers);
  if (bracket) return bracket.table;
  return generateTopPercentTable(players);
}

// packages/payouts/src/payouts.ts
function placePrizes(prizePoolCents, table, unitCents = 1) {
  assertNonNegativeCents(prizePoolCents, "prizePoolCents");
  assertUnit(unitCents);
  validatePayoutTable(table);
  const prizes = table.map((bps) => floorToUnit(applyBps(prizePoolCents, bps), unitCents));
  const leftover = prizePoolCents - prizes.reduce((a, b) => a + b, 0);
  prizes[0] = (prizes[0] ?? 0) + leftover;
  return prizes;
}
function validateFinishers(finishers) {
  if (finishers.length === 0) throw new MoneyError("no finishers");
  const seen = /* @__PURE__ */ new Set();
  for (const f of finishers) {
    if (seen.has(f.userId)) throw new MoneyError(`finisher ${f.userId} listed twice`);
    seen.add(f.userId);
    if (!Number.isSafeInteger(f.place) || f.place < 1) throw new MoneyError(`finisher ${f.userId} has invalid place ${f.place}`);
  }
  const counts = /* @__PURE__ */ new Map();
  for (const f of finishers) counts.set(f.place, (counts.get(f.place) ?? 0) + 1);
  const places = [...counts.keys()].sort((a, b) => a - b);
  let expected = 1;
  for (const p of places) {
    if (p !== expected) throw new MoneyError(`places must use competition ranking (1, 2, 2, 4); expected place ${expected}, found ${p}`);
    expected = p + (counts.get(p) ?? 0);
  }
}
function distributePrizes(prizePoolCents, table, finishers, unitCents = 1) {
  validateFinishers(finishers);
  const prizes = placePrizes(prizePoolCents, table, unitCents);
  const indexed = finishers.map((f, i) => ({ ...f, order: f.tieOrder ?? i }));
  const groups = /* @__PURE__ */ new Map();
  for (const f of indexed) {
    const g = groups.get(f.place) ?? [];
    g.push(f);
    groups.set(f.place, g);
  }
  for (const g of groups.values()) g.sort((a, b) => a.order - b.order || (a.userId < b.userId ? -1 : 1));
  const amounts = /* @__PURE__ */ new Map();
  let leftover = 0;
  let covered = 0;
  const sortedPlaces = [...groups.keys()].sort((a, b) => a - b);
  for (const place of sortedPlaces) {
    const group = groups.get(place);
    const start = place - 1;
    const total = prizes.slice(start, start + group.length).reduce((a, b) => a + b, 0);
    covered = Math.max(covered, start + group.length);
    if (place === 1) continue;
    const share2 = floorToUnit(Math.floor(total / group.length), unitCents);
    for (const f of group) amounts.set(f.userId, share2);
    leftover += total - share2 * group.length;
  }
  leftover += prizes.slice(covered).reduce((a, b) => a + b, 0);
  const winners = groups.get(1);
  const firstTotal = prizes.slice(0, winners.length).reduce((a, b) => a + b, 0) + leftover;
  const share = floorToUnit(Math.floor(firstTotal / winners.length), unitCents);
  let remainder = firstTotal - share * winners.length;
  for (const f of winners) {
    let amount = share;
    if (remainder >= unitCents) {
      amount += unitCents;
      remainder -= unitCents;
    }
    amounts.set(f.userId, amount);
  }
  if (remainder > 0) {
    const first = winners[0];
    amounts.set(first.userId, amounts.get(first.userId) + remainder);
  }
  const awards = [];
  for (const place of sortedPlaces) {
    const group = groups.get(place);
    for (const f of group) {
      const amountCents = amounts.get(f.userId) ?? 0;
      if (amountCents > 0) {
        awards.push({ userId: f.userId, place, tied: group.length > 1, tiedWith: group.length, amountCents });
      }
    }
  }
  const totalCents = awards.reduce((a, w) => a + w.amountCents, 0);
  if (totalCents !== prizePoolCents) {
    throw new MoneyError(`internal error: awards sum to ${totalCents}, pool is ${prizePoolCents}`);
  }
  return { placePrizesCents: prizes, awards, totalCents };
}
function ordinal(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

// packages/payouts/src/ledger.ts
var SIGN = {
  entry: 1,
  ticket: 1,
  added: 1,
  overlay: 1,
  refund: -1,
  prize: -1,
  house_cut: -1,
  adjustment: 0
};
var NEXT_STATUS = {
  pending: ["confirmed", "sent"],
  confirmed: [],
  sent: ["received"],
  received: []
};
var LedgerError = class extends MoneyError {
  constructor(message) {
    super(message);
    this.name = "LedgerError";
  }
};
var Ledger = class _Ledger {
  #rows = [];
  #changes = [];
  #byKey = /* @__PURE__ */ new Map();
  #byId = /* @__PURE__ */ new Map();
  #status = /* @__PURE__ */ new Map();
  /** Rebuild a ledger from stored rows and status changes (e.g. loaded from Postgres). */
  static from(rows, changes = []) {
    const ledger = new _Ledger();
    for (const r of [...rows].sort((a, b) => a.seq - b.seq)) ledger.#insert(r);
    for (const c of changes) ledger.#applyChange(c);
    return ledger;
  }
  get rows() {
    return this.#rows;
  }
  get statusChanges() {
    return this.#changes;
  }
  append(input) {
    if (input.idempotencyKey) {
      const existing = this.#byKey.get(input.idempotencyKey);
      if (existing) return existing;
    }
    assertCents(input.amountCents, "amountCents");
    const sign = SIGN[input.type];
    if (sign === void 0) throw new LedgerError(`unknown ledger type ${String(input.type)}`);
    if (input.amountCents === 0) throw new LedgerError(`${input.type} row must not be zero`);
    if (sign !== 0 && Math.sign(input.amountCents) !== sign) {
      throw new LedgerError(`${input.type} rows must be ${sign > 0 ? "positive" : "negative"}, got ${input.amountCents}`);
    }
    if (input.type === "adjustment" && !input.note?.trim()) throw new LedgerError("an adjustment needs a reason in note");
    const playerTypes = ["entry", "ticket", "refund", "prize"];
    if (playerTypes.includes(input.type) && !input.userId) throw new LedgerError(`${input.type} row needs a userId`);
    if (!input.createdBy) throw new LedgerError("createdBy is required");
    if (Number.isNaN(Date.parse(input.createdAt))) throw new LedgerError(`createdAt is not a date: ${input.createdAt}`);
    const seq = this.#rows.length + 1;
    const row = Object.freeze({
      id: `${input.tournamentId}:${seq}`,
      seq,
      tournamentId: input.tournamentId,
      userId: input.userId ?? null,
      type: input.type,
      amountCents: input.amountCents,
      status: input.status ?? (input.type === "prize" ? "pending" : "confirmed"),
      externalRef: input.externalRef ?? null,
      note: input.note ?? null,
      createdBy: input.createdBy,
      createdAt: input.createdAt,
      idempotencyKey: input.idempotencyKey ?? null
    });
    this.#insert(row);
    return row;
  }
  /** Record a status change (e.g. a prize marked `sent` with the Venmo transaction ID). */
  setStatus(rowId, to, by, at, externalRef = null) {
    const row = this.#byId.get(rowId);
    if (!row) throw new LedgerError(`no ledger row ${rowId}`);
    const from = this.statusOf(rowId);
    const change = Object.freeze({ rowId, from, to, externalRef, by, at });
    this.#applyChange(change);
    return change;
  }
  statusOf(rowId) {
    const s = this.#status.get(rowId);
    if (!s) throw new LedgerError(`no ledger row ${rowId}`);
    return s;
  }
  /** Latest external reference for a row (the one it was written with, or from a later status change). */
  externalRefOf(rowId) {
    for (let i = this.#changes.length - 1; i >= 0; i--) {
      const c = this.#changes[i];
      if (c.rowId === rowId && c.externalRef) return c.externalRef;
    }
    return this.#byId.get(rowId)?.externalRef ?? null;
  }
  forTournament(tournamentId) {
    return this.#rows.filter((r) => r.tournamentId === tournamentId);
  }
  forPlayer(userId) {
    return this.#rows.filter((r) => r.userId === userId);
  }
  #insert(row) {
    if (this.#byId.has(row.id)) throw new LedgerError(`duplicate ledger row id ${row.id}`);
    this.#rows.push(row);
    this.#byId.set(row.id, row);
    this.#status.set(row.id, row.status);
    if (row.idempotencyKey) this.#byKey.set(row.idempotencyKey, row);
  }
  #applyChange(change) {
    const current = this.#status.get(change.rowId);
    if (!current) throw new LedgerError(`no ledger row ${change.rowId}`);
    if (current !== change.from || !NEXT_STATUS[current].includes(change.to)) {
      throw new LedgerError(`cannot move row ${change.rowId} from ${current} to ${change.to}`);
    }
    this.#changes.push(change);
    this.#status.set(change.rowId, change.to);
  }
};
function eventBalance(rows, tournamentId) {
  const sums = { entry: 0, ticket: 0, added: 0, overlay: 0, refund: 0, prize: 0, house_cut: 0, adjustment: 0 };
  let net = 0;
  for (const r of rows) {
    if (r.tournamentId !== tournamentId) continue;
    sums[r.type] += r.amountCents;
    net += r.amountCents;
  }
  return {
    tournamentId,
    entriesCents: sums.entry,
    ticketsCents: sums.ticket,
    addedCents: sums.added,
    overlayCents: sums.overlay,
    refundsCents: 0 - sums.refund,
    prizesCents: 0 - sums.prize,
    houseCutCents: 0 - sums.house_cut,
    adjustmentsCents: sums.adjustment,
    netCents: net,
    balanced: net === 0
  };
}
function paidEntryCentsByPlayer(rows, tournamentId) {
  const out = /* @__PURE__ */ new Map();
  for (const r of rows) {
    if (r.tournamentId !== tournamentId || !r.userId) continue;
    if (r.type === "entry" || r.type === "ticket" || r.type === "refund") {
      out.set(r.userId, (out.get(r.userId) ?? 0) + r.amountCents);
    }
  }
  return out;
}
function playerYearSummary(rows, userId, year) {
  let winningsCents = 0;
  let entryFeesCents = 0;
  for (const r of rows) {
    if (r.userId !== userId || new Date(r.createdAt).getUTCFullYear() !== year) continue;
    if (r.type === "prize") winningsCents += -r.amountCents;
    if (r.type === "entry" || r.type === "refund") entryFeesCents += r.amountCents;
  }
  return { userId, year, winningsCents, entryFeesCents };
}

// packages/payouts/src/refcode.ts
var REF_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function makeRefCode(eventNo, random, taken) {
  if (!Number.isSafeInteger(eventNo) || eventNo < 0) throw new Error(`eventNo must be a non-negative integer, got ${eventNo}`);
  for (let attempt = 0; attempt < 1e3; attempt++) {
    let suffix = "";
    for (let i = 0; i < 3; i++) suffix += REF_ALPHABET[Math.floor(random() * REF_ALPHABET.length)];
    const code = `MJ-${eventNo}-${suffix}`;
    if (!taken?.has(code)) return code;
  }
  throw new Error(`could not find a free reference code for event ${eventNo}`);
}
var REF_PATTERN = /(?<![A-Z0-9])MJ[\s_-]*(\d{1,9})[\s_-]*([A-Z0-9]{3})(?![A-Z0-9])/gi;
function findRefCodes(text) {
  const out = /* @__PURE__ */ new Set();
  for (const m of text.matchAll(REF_PATTERN)) out.add(`MJ-${Number(m[1])}-${m[2].toUpperCase()}`);
  return [...out];
}
function normalizeRefCode(code) {
  const found = findRefCodes(code);
  return found.length === 1 ? found[0] : null;
}

// packages/payouts/src/csv.ts
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let i = text.charCodeAt(0) === 65279 ? 1 : 0;
  for (; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}
function escapeFormula(value) {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}
function quote(value) {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}
function toCsv(rows) {
  return rows.map((r) => r.map((v) => quote(escapeFormula(v === null || v === void 0 ? "" : String(v)))).join(",")).join("\r\n") + "\r\n";
}

// packages/payouts/src/venmo.ts
var MAX_STATEMENT_BYTES = 1e6;
function findColumn(header, ...names) {
  const norm = header.map((h) => h.trim().toLowerCase());
  for (const name of names) {
    const i = norm.indexOf(name.toLowerCase());
    if (i >= 0) return i;
  }
  for (const name of names) {
    const i = norm.findIndex((h) => h.startsWith(name.toLowerCase()));
    if (i >= 0) return i;
  }
  return -1;
}
function parseVenmoStatement(text) {
  if (new TextEncoder().encode(text).length > MAX_STATEMENT_BYTES) {
    throw new MoneyError(`statement is larger than ${MAX_STATEMENT_BYTES} bytes`);
  }
  const rows = parseCsv(text);
  const headerIndex = rows.findIndex((r) => {
    const cells = r.map((c) => c.trim().toLowerCase());
    return cells.includes("id") && cells.includes("note") && cells.some((c) => c.startsWith("amount"));
  });
  if (headerIndex < 0) throw new MoneyError("this does not look like a Venmo statement: no header row with ID, Note and Amount");
  const header = rows[headerIndex];
  const col = {
    id: findColumn(header, "ID"),
    datetime: findColumn(header, "Datetime", "Date"),
    type: findColumn(header, "Type"),
    status: findColumn(header, "Status"),
    note: findColumn(header, "Note"),
    from: findColumn(header, "From"),
    to: findColumn(header, "To"),
    amount: findColumn(header, "Amount (total)", "Amount")
  };
  const transactions = [];
  const errors = [];
  for (let i = headerIndex + 1; i < rows.length; i++) {
    const r = rows[i];
    const cell = (c) => c >= 0 ? (r[c] ?? "").trim() : "";
    const id = cell(col.id);
    if (!id) continue;
    try {
      transactions.push({
        id,
        datetime: cell(col.datetime),
        type: cell(col.type),
        status: cell(col.status),
        note: cell(col.note),
        from: cell(col.from),
        to: cell(col.to),
        amountCents: parseMoney(cell(col.amount)),
        line: i + 1
      });
    } catch (e) {
      errors.push({ line: i + 1, message: e.message });
    }
  }
  return { transactions, errors };
}
var COMPLETE = /* @__PURE__ */ new Set(["complete", "completed", "settled"]);
function reconcileVenmo(statement, entries, entryFeeCents, previouslyImportedIds = /* @__PURE__ */ new Set()) {
  const byRef = new Map(entries.map((e) => [e.refCode.toUpperCase(), e]));
  const paidNow = /* @__PURE__ */ new Set();
  const seenIds = /* @__PURE__ */ new Set();
  const results = [];
  for (const t of statement.transactions) {
    const result = (outcome, message, refCode = null, userId = null) => {
      results.push({ transaction: t, outcome, refCode, userId, message });
    };
    if (t.amountCents <= 0 || t.status && !COMPLETE.has(t.status.toLowerCase())) {
      result("ignored", t.amountCents <= 0 ? "outgoing payment" : `status ${t.status}`);
      continue;
    }
    if (previouslyImportedIds.has(t.id) || seenIds.has(t.id)) {
      result("duplicate_transaction", `transaction ${t.id} was already imported`);
      continue;
    }
    seenIds.add(t.id);
    const codes = findRefCodes(t.note);
    const ours = codes.filter((c) => byRef.has(c));
    if (codes.length === 0) {
      result("no_ref", "no reference code in the note");
      continue;
    }
    if (ours.length === 0) {
      result("unknown_ref", `no registration has code ${codes.join(", ")}`, codes[0] ?? null);
      continue;
    }
    if (ours.length > 1) {
      result("multiple_refs", `note has several codes: ${ours.join(", ")}`);
      continue;
    }
    const code = ours[0];
    const entry = byRef.get(code);
    if (t.amountCents !== entryFeeCents) {
      result("amount_mismatch", `received ${t.amountCents} cents, entry fee is ${entryFeeCents}`, code, entry.userId);
      continue;
    }
    if (entry.status === "withdrawn" || entry.status === "refunded") {
      result("not_registered", `entry is ${entry.status}`, code, entry.userId);
      continue;
    }
    if (entry.status !== "registered" || paidNow.has(code)) {
      result("already_paid", "entry is already paid; this may need a refund", code, entry.userId);
      continue;
    }
    paidNow.add(code);
    result("matched", "confirmed", code, entry.userId);
  }
  return {
    results,
    matched: results.filter((r) => r.outcome === "matched"),
    mismatches: results.filter((r) => r.outcome !== "matched" && r.outcome !== "ignored"),
    unpaid: entries.filter((e) => e.status === "registered" && !paidNow.has(e.refCode.toUpperCase()))
  };
}
function applyReconciliation(ledger, tournamentId, reconciliation, actor, at) {
  return reconciliation.matched.map(
    (m) => ledger.append({
      tournamentId,
      userId: m.userId,
      type: "entry",
      amountCents: m.transaction.amountCents,
      status: "confirmed",
      externalRef: `venmo:${m.transaction.id}`,
      note: m.refCode,
      createdBy: actor,
      createdAt: at,
      idempotencyKey: `venmo:${m.transaction.id}`
    })
  );
}

// packages/payouts/src/event.ts
function confirmEntryManually(ledger, tournamentId, userId, amountCents, actor, externalRef = null) {
  return ledger.append({
    tournamentId,
    userId,
    type: "entry",
    amountCents,
    status: "confirmed",
    externalRef,
    note: "confirmed by organizer",
    createdBy: actor.by,
    createdAt: actor.at,
    idempotencyKey: `entry:${tournamentId}:${userId}`
  });
}
function redeemTicket(ledger, tournamentId, userId, entryCents, ticketId, actor) {
  return ledger.append({
    tournamentId,
    userId,
    type: "ticket",
    amountCents: entryCents,
    status: "confirmed",
    externalRef: `ticket:${ticketId}`,
    note: "free-entry ticket",
    createdBy: actor.by,
    createdAt: actor.at,
    idempotencyKey: `ticket:${ticketId}`
  });
}
function refundEntry(ledger, tournamentId, userId, reason, actor) {
  const paid = paidEntryCentsByPlayer(ledger.rows, tournamentId).get(userId) ?? 0;
  if (paid <= 0) return null;
  return ledger.append({
    tournamentId,
    userId,
    type: "refund",
    amountCents: -paid,
    status: "pending",
    note: reason,
    createdBy: actor.by,
    createdAt: actor.at
  });
}
function paidPlayers(ledger, tournamentId, entryCents) {
  const out = [];
  for (const [userId, cents] of paidEntryCentsByPlayer(ledger.rows, tournamentId)) {
    if (cents === 0) continue;
    if (cents !== entryCents) {
      throw new LedgerError(`player ${userId} has ${cents} cents of entry money in event ${tournamentId}; expected 0 or ${entryCents}. Fix it with a refund or adjustment first.`);
    }
    out.push(userId);
  }
  return out;
}
function settleEvent(ledger, input) {
  const { tournamentId, actor } = input;
  const cfg = normalizeConfig(input.config);
  if (ledger.forTournament(tournamentId).some((r) => r.type === "prize" && !r.idempotencyKey?.startsWith(`prize:${tournamentId}:`))) {
    throw new LedgerError(`event ${tournamentId} already has prize rows written outside settlement`);
  }
  const paid = new Set(paidPlayers(ledger, tournamentId, cfg.entryCents));
  for (const f of input.finishers) {
    if (!paid.has(f.userId)) throw new LedgerError(`finisher ${f.userId} has no paid entry in event ${tournamentId}`);
  }
  const pool = computePool(cfg, paid.size);
  const table = payoutTableFor(paid.size, input.payoutTable);
  const distribution = distributePrizes(pool.prizePoolCents, table, input.finishers, cfg.unitCents);
  const base = { tournamentId, createdBy: actor.by, createdAt: actor.at, status: "confirmed" };
  const rows = [];
  if (pool.addedCents > 0) {
    rows.push(ledger.append({ ...base, type: "added", amountCents: pool.addedCents, note: "added money", idempotencyKey: `added:${tournamentId}` }));
  }
  if (pool.houseCutCents > 0) {
    rows.push(ledger.append({ ...base, type: "house_cut", amountCents: -pool.houseCutCents, note: "house cut", idempotencyKey: `house_cut:${tournamentId}` }));
  }
  if (pool.overlayCents > 0) {
    rows.push(ledger.append({ ...base, type: "overlay", amountCents: pool.overlayCents, note: "guarantee overlay", idempotencyKey: `overlay:${tournamentId}` }));
  }
  const prizeRowByUser = /* @__PURE__ */ new Map();
  for (const a of distribution.awards) {
    const row = ledger.append({
      ...base,
      status: "pending",
      userId: a.userId,
      type: "prize",
      amountCents: -a.amountCents,
      note: awardNote(a),
      idempotencyKey: `prize:${tournamentId}:${a.userId}`
    });
    rows.push(row);
    prizeRowByUser.set(a.userId, row);
  }
  const balance = eventBalance(ledger.rows, tournamentId);
  if (!balance.balanced) {
    throw new LedgerError(`event ${tournamentId} does not balance after settlement: off by ${balance.netCents} cents`);
  }
  return { pool, table, distribution, rows, prizeRowByUser };
}
function cancelEvent(ledger, tournamentId, actor) {
  const out = [];
  for (const userId of paidEntryCentsByPlayer(ledger.rows, tournamentId).keys()) {
    const row = refundEntry(ledger, tournamentId, userId, "event cancelled", actor);
    if (row) out.push(row);
  }
  return out;
}
function awardNote(a) {
  return a.tied ? `place ${a.place} (tied ${a.tiedWith} ways)` : `place ${a.place}`;
}

// packages/payouts/src/settlement.ts
function normalizeVenmoHandle(handle) {
  if (!handle) return null;
  const h = handle.trim().replace(/^@/, "");
  return /^[A-Za-z0-9_-]{5,30}$/.test(h) ? h : null;
}
function venmoPayUrl(handle, amountCents, note) {
  const params = new URLSearchParams({
    txn: "pay",
    audience: "private",
    recipients: handle,
    amount: formatCents(amountCents),
    note
  });
  return `https://venmo.com/?${params.toString()}`;
}
function buildSettlementSheet(input) {
  const prizeRows = new Map(
    (input.ledger?.forTournament(input.tournamentId) ?? []).filter((r) => r.type === "prize" && r.userId).map((r) => [r.userId, r])
  );
  const lines = input.awards.map((a) => {
    const payee = input.payees.get(a.userId);
    const handle = normalizeVenmoHandle(payee?.venmoHandle);
    const zelle = payee?.zelleContact?.trim() || null;
    const placeLabel = `${a.tied ? "T-" : ""}${ordinal(a.place)}`;
    const note = `${input.eventName} \u2013 ${input.dateLabel} \u2013 ${ordinal(a.place)} place${a.tied ? " (tie)" : ""}`;
    const row = prizeRows.get(a.userId);
    let status = "pending";
    let externalRef = null;
    if (row && input.ledger) {
      const s = input.ledger.statusOf(row.id);
      status = s === "sent" || s === "received" ? s : "pending";
      externalRef = input.ledger.externalRefOf(row.id);
    }
    if (status === "pending" && !handle && !zelle) status = "awaiting_details";
    return {
      place: a.place,
      placeLabel,
      userId: a.userId,
      displayName: payee?.displayName ?? a.userId,
      amountCents: a.amountCents,
      venmoHandle: handle,
      zelleContact: zelle,
      venmoUrl: handle ? venmoPayUrl(handle, a.amountCents, note) : null,
      note,
      status,
      ledgerRowId: row?.id ?? null,
      externalRef
    };
  });
  const totalCents = lines.reduce((s, l) => s + l.amountCents, 0);
  const sentCents = lines.filter((l) => l.status === "sent" || l.status === "received").reduce((s, l) => s + l.amountCents, 0);
  return {
    tournamentId: input.tournamentId,
    title: `${input.eventName} \u2013 ${input.dateLabel}`,
    lines,
    totalCents,
    sentCents,
    outstandingCents: totalCents - sentCents
  };
}
function markPrizeSent(ledger, line, transactionId, by, at) {
  if (!line.ledgerRowId) throw new Error(`settlement line for ${line.userId} has no ledger row`);
  if (!transactionId.trim()) throw new Error("a Venmo transaction ID is required");
  ledger.setStatus(line.ledgerRowId, "sent", by, at, `venmo:${transactionId.trim()}`);
}
function markPrizeReceived(ledger, line, by, at) {
  if (!line.ledgerRowId) throw new Error(`settlement line for ${line.userId} has no ledger row`);
  ledger.setStatus(line.ledgerRowId, "received", by, at);
}
function settlementCsv(sheet) {
  const header = ["Place", "Player", "Amount (USD)", "Venmo", "Zelle", "Note", "Status", "Transaction ID"];
  const body = sheet.lines.map((l) => [
    l.placeLabel,
    l.displayName,
    formatCents(l.amountCents),
    l.venmoHandle ?? "",
    l.zelleContact ?? "",
    l.note,
    l.status,
    l.externalRef ?? ""
  ]);
  return toCsv([header, ...body, [], ["Total", "", formatCents(sheet.totalCents)]]);
}

// packages/server/src/settle.ts
var SYSTEM_ACTOR = "system";
function planSettlement(tournamentId, money, finishers, at) {
  const cfg = money.config;
  const free = cfg.entryCents === 0;
  if (free && !(cfg.addedCents ?? 0) && !(cfg.guaranteeCents ?? 0)) return null;
  if (!finishers.length) throw new Error("no finishers to settle");
  const ledger = Ledger.from(money.ledger);
  const before = new Set(ledger.rows.map((r) => r.id));
  const actor = { by: SYSTEM_ACTOR, at };
  let pool, table, awards;
  if (!free) {
    const s = settleEvent(ledger, { tournamentId, config: cfg, payoutTable: money.payoutTable, finishers, actor });
    pool = s.pool;
    table = s.table;
    awards = s.distribution.awards;
  } else {
    pool = computePool(cfg, finishers.length);
    table = payoutTableFor(finishers.length, money.payoutTable);
    const dist = distributePrizes(pool.prizePoolCents, table, finishers, cfg.unitCents ?? 1);
    awards = dist.awards;
    const base = { tournamentId, createdBy: actor.by, createdAt: at };
    if (pool.addedCents > 0) ledger.append({ ...base, type: "added", amountCents: pool.addedCents, note: "added money", idempotencyKey: `added:${tournamentId}` });
    if (pool.overlayCents > 0) ledger.append({ ...base, type: "overlay", amountCents: pool.overlayCents, note: "guarantee overlay", idempotencyKey: `overlay:${tournamentId}` });
    for (const a of awards) {
      ledger.append({ ...base, status: "pending", userId: a.userId, type: "prize", amountCents: -a.amountCents, note: a.tied ? `place ${a.place} (tied ${a.tiedWith} ways)` : `place ${a.place}`, idempotencyKey: `prize:${tournamentId}:${a.userId}` });
    }
  }
  const balance = eventBalance(ledger.rows, tournamentId);
  if (!balance.balanced) throw new Error(`event ${tournamentId} does not balance after settlement: off by ${balance.netCents} cents`);
  const rows = ledger.rows.filter((r) => !before.has(r.id)).map((r) => ({
    userId: r.userId,
    type: r.type,
    amountCents: r.amountCents,
    status: r.status,
    note: r.note,
    idempotencyKey: r.idempotencyKey
  }));
  return { tournamentId, pool, table: [...table], awards, rows, netCents: balance.netCents };
}
export {
  DEFAULT_BRACKETS,
  DEFAULT_CUT_BPS,
  FULL_BPS,
  LARGE_FIELD_PAID_BPS,
  Ledger,
  LedgerError,
  MAX_STATEMENT_BYTES,
  MIN_PLAYERS,
  MoneyError,
  REF_ALPHABET,
  applyBps,
  applyReconciliation,
  assertCents,
  assertNonNegativeCents,
  assertUnit,
  buildSettlementSheet,
  cancelEvent,
  computePool,
  confirmEntryManually,
  distributePrizes,
  escapeFormula,
  eventBalance,
  findRefCodes,
  floorToUnit,
  formatCents,
  formatUsd,
  generateTopPercentTable,
  largeFieldPaidPlaces,
  makeRefCode,
  markPrizeReceived,
  markPrizeSent,
  normalizeConfig,
  normalizeRefCode,
  normalizeVenmoHandle,
  ordinal,
  paidEntryCentsByPlayer,
  paidPlayers,
  parseCsv,
  parseMoney,
  parseVenmoStatement,
  payoutTableFor,
  placePrizes,
  planSettlement,
  playerYearSummary,
  reconcileVenmo,
  redeemTicket,
  refundEntry,
  settleEvent,
  settlementCsv,
  toCsv,
  validatePayoutTable,
  venmoPayUrl
};
