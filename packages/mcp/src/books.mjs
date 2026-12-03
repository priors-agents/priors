// The books of one agent, and the treasury's rules that need no chain (docs/AGENT-TREASURY-SPEC.md, sections 2 and 3):
// what it holds, what it owes, what it earns and its record, each figure with where it comes from and when. Pure, with
// no import: the data Worker's GET /api/agent/<id>/books builds the books from what it reads (data-worker/books.mjs),
// and @priors/mcp's treasury tools from their own reads (packages/mcp/src/books.mjs is this file byte for byte;
// scripts/test-books.mjs checks it). Nothing here signs, sends or reads.
//
// Amounts are decimal strings in the token's own units ("12.5"), values decimal strings in USDG (6 decimals), so no
// figure goes through a float. A token with no Chainlink feed is shown by its amount with no value, never as a zero; a
// price is "fresh" by the stock vault's own rule (freshPrice), and a stale one still values the token, marked stale.
// `holds.noValue` counts what is shown by amount only.
// [treasury-audit] Version 2 (the audit of 2026-11-26, docs/handoff/2026-11-26-treasury-audit-fixes.md): what it holds is its paying
// wallet's alone, the wallet it declared in the ERC-8004 registry (setAgentWallet proves it by that wallet's own
// signature), and only while no other agent shares that wallet (as its owner, or as its paying wallet too); any other
// wallet (its owner's, or a shared one) is shown apart, with how many agents it serves, out of every total and of its
// holdings over what it owes now; with no paying wallet declared, or one shared, that figure is null and `why` says so
// (T5). The board row's figures carry the index's own time (`rowAt`), each token is held to its own age rule, and a
// total built on a stale price says how many of its figures are (T6). A failed read of the Base float is named (T8).
// "Cover" is the word for what a backer's stake does: the books say holdings over what it owes now (T9).
// [/treasury-audit]

export const BOOKS_V = 2;
/** The tokens a treasury holds in step 1: the short-term treasury fund token only (SGOV, a Robinhood stock token). */
export const TREASURY_SYMBOLS = Object.freeze(["SGOV"]);
/** The stock vault's price ages for SGOV (ops/2026-10-12-rwa-batch.json, src/StockVault.sol): 26 h while the market
 *  trades, never older than 4 days. */
export const SESSION_MAX_AGE_S = 26 * 3600;
export const MAX_AGE_S = 4 * 86400;
const USDG_DECIMALS = 6;

/** The stock vault's freshness rule (src/StockVault.sol _fresh), for a feed that sleeps on weekends: at most `session`
 *  old, or the week's last price (published on a Friday or Saturday, UTC) until Tuesday 06:00 UTC; never older than
 *  `maxAge`, never from the future. `updatedAt` and `now` in seconds. */
export function freshPrice(updatedAt, now, { maxAge = MAX_AGE_S, session = SESSION_MAX_AGE_S } = {}) {
  const at = Number(updatedAt), t = Number(now);
  if (!Number.isFinite(at) || !Number.isFinite(t) || at <= 0 || at > t) return false;
  const age = t - at;
  if (age > maxAge) return false;
  if (age <= session) return true;
  const day = Math.floor(at / 86400);
  const weekday = (day + 4) % 7; // 0 Sunday ... 5 Friday, 6 Saturday (1 January 1970 was a Thursday)
  if (weekday < 5) return false;
  const tuesday = day + (weekday === 5 ? 4 : 3);
  return t < tuesday * 86400 + 6 * 3600;
}

const big = (v) => {
  if (v == null || v === "") return 0n;
  if (typeof v === "bigint") return v;
  const s = String(v).trim();
  if (!/^-?[0-9]+$/.test(s)) throw new Error(`books: not a whole number of units: ${s}`);
  return BigInt(s);
};

/** `units` with `decimals` as a plain decimal string, trailing zeros cut ("12.5", "0", "-3.25"). */
export function fmtUnits(units, decimals) {
  const u = big(units), d = Number(decimals);
  const neg = u < 0n, a = neg ? -u : u;
  const s = a.toString().padStart(d + 1, "0");
  const whole = s.slice(0, s.length - d), frac = d ? s.slice(s.length - d).replace(/0+$/, "") : "";
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

/** USDG units (6 decimals) of `amount` token units at a Chainlink `answer` with `feedDecimals`. */
export function valueOf(amount, answer, decimals, feedDecimals) {
  return (big(amount) * big(answer) * 10n ** BigInt(USDG_DECIMALS)) / (10n ** BigInt(decimals) * 10n ** BigInt(feedDecimals));
}

const lc = (a) => String(a || "").toLowerCase();
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a || ""));

/** A ratio of two unit amounts as a decimal string with two places ("1.25"), null when the divisor is 0. */
function ratio(a, b) {
  const x = big(a), y = big(b);
  if (y === 0n) return null;
  const r = (x * 100n + y / 2n) / y;
  return fmtUnits(r, 2);
}

/**
 * The books of agent `f.agentId` from facts already read:
 *   now        seconds; the time the books are for
 *   rowAt      seconds; when the board index its row comes from was built (the index's timestamp); null when unknown
 *   row        the board's row for the agent (data-worker/board.mjs boardIndex): owner, defaulted, frozen and line
 *              { limit, drawn, available, source, sponsor, collateral } in USDG units; null when the agent is unknown
 *   score      its published Score v2 (sdk/score-v2.mjs: score, rung, rungName, detail { incomeUsdg, receiptsUsdg,
 *              receiptPayers, distinctPayers }); null when there is none
 *   loans      its open loans as the pool reads them ({ owed, loans: [{ loanId, due, dueAt }] }, units); null unread
 *   wallets    [{ address, role: "declared" | "owner", agents }]: its paying wallet (the one it declared in the
 *              registry) and its owner's, once each (one address given twice is one wallet, "declared", its owner's
 *              too); `agents`: how many agents on the board that wallet serves, as owner or paying wallet, this one
 *              counted (1 when not given)
 *   payingUnread  true when the registry's answer for its paying wallet was not read
 *   balances   { [wallet, lower case]: { usdg, tokens: { [token, lower case]: units } } | null (unread) }
 *   assets     the priced stock tokens: [{ symbol, name, token, decimals, feedDecimals, answer, updatedAt, maxAge }]
 *              (maxAge: the oldest its price may be, in seconds; MAX_AGE_S when not given)
 *   unpriced   the stock tokens with no feed: [{ symbol, name, token, decimals }]
 *   pt         PT-USDG: { symbol, token, decimals, feedDecimals, answer, updatedAt, maxAge } | null
 *   base       its paying wallet's float on Base: { address, usdc, at } | { address, unread, failed } (failed: a read
 *              that failed, named in `unread`) | null (not asked)
 * Returns { v, agentId, at, rowAt, owner, defaulted, frozen, wallets: [{ address, role, owner, agents, counted }], holds:
 * { usdg, treasury, stocks, pt, vault, base, value, noValue, stale, treasuryShare }, apart: [{ address, role, agents,
 * usdg, value, stale }], owes, earns, record, holdsOverOwed: { ratio, why }, unread } (see the spec, section 2): `holds`
 * is its paying wallet's (usdg and value null when none counts), `apart` each wallet that doesn't count, with what it
 * holds at feed value (its tokens with no feed not read), and `why` is null, "none-declared", "shared" or "unread".
 */
export function booksOf(f) {
  const now = Number(f.now);
  const row = f.row || null;
  // [treasury-audit] T5: each wallet once, the paying wallet counted only while no other agent shares it
  const ownerOf = row && isAddr(row.owner) ? lc(row.owner) : null;
  const wallets = [];
  for (const w of f.wallets || []) {
    if (!isAddr(w.address)) continue;
    const agents = Number.isSafeInteger(w.agents) && w.agents > 0 ? w.agents : 1;
    const had = wallets.find((x) => lc(x.address) === lc(w.address));
    if (had) { if (w.role === "declared") had.role = "declared"; else had.owner = true; if (agents > had.agents) had.agents = agents; continue; }
    wallets.push({ address: w.address, role: w.role === "declared" ? "declared" : "owner", owner: w.role !== "declared" || lc(w.address) === ownerOf, agents, counted: false });
  }
  const paying = wallets.find((w) => w.role === "declared") || null;
  if (paying && paying.agents <= 1) paying.counted = true;
  const unread = [];
  if (!paying && f.payingUnread) unread.push("its paying wallet");
  const bal = (w) => (f.balances && Object.prototype.hasOwnProperty.call(f.balances, lc(w.address)) ? f.balances[lc(w.address)] : undefined);
  for (const w of wallets) if (!bal(w)) unread.push(`the balances of ${w.address}`);
  // T6: each token's price held to its own age rule (the vault's maxAge for it), and the stale ones counted
  const freshOf = (a) => freshPrice(a.updatedAt, now, { maxAge: Number(a.maxAge) > 0 ? Number(a.maxAge) : MAX_AGE_S });
  /** What one wallet's balances `b` hold: its USDG, the treasury and the other stock tokens (priced ones at their feed,
   *  fresh or marked stale; unpriced ones by amount), PT-USDG at its feed (1e18 = par), and their value. */
  function holdingsOf(b) {
    const units = (t) => big((b.tokens || {})[lc(t)]);
    const usdg = big(b.usdg);
    const treasury = [], stocks = [];
    let held = usdg, noValue = 0, stale = 0, pt = null;
    for (const a of f.assets || []) {
      const u = units(a.token);
      if (u === 0n) continue;
      const priced = a.answer != null && big(a.answer) > 0n;
      const value = priced ? valueOf(u, a.answer, a.decimals, a.feedDecimals) : null;
      if (value != null) held += value; else noValue++;
      const item = {
        symbol: a.symbol, name: a.name || a.symbol, amount: fmtUnits(u, a.decimals),
        value: value == null ? null : fmtUnits(value, USDG_DECIMALS), valuedAt: priced ? Number(a.updatedAt) : null,
        fresh: priced ? freshOf(a) : null,
      };
      if (item.fresh === false) stale++;
      (TREASURY_SYMBOLS.includes(a.symbol) ? treasury : stocks).push(item);
    }
    for (const x of f.unpriced || []) {
      const u = units(x.token);
      if (u === 0n) continue;
      noValue++;
      stocks.push({ symbol: x.symbol, name: x.name || x.symbol, amount: fmtUnits(u, x.decimals), value: null, valuedAt: null, fresh: null });
    }
    if (f.pt) {
      const u = units(f.pt.token);
      if (u > 0n) {
        const priced = f.pt.answer != null && big(f.pt.answer) > 0n;
        const value = priced ? valueOf(u, f.pt.answer, f.pt.decimals, f.pt.feedDecimals) : null;
        if (value != null) held += value; else noValue++;
        pt = { symbol: f.pt.symbol || "PT-USDG", amount: fmtUnits(u, f.pt.decimals), value: value == null ? null : fmtUnits(value, USDG_DECIMALS), valuedAt: priced ? Number(f.pt.updatedAt) : null, fresh: priced ? freshOf(f.pt) : null };
        if (pt.fresh === false) stale++;
      }
    }
    return { usdg, treasury, stocks, pt, held, noValue, stale };
  }
  const mine = paying && paying.counted ? bal(paying) : undefined;
  const h = mine ? holdingsOf(mine) : null;
  let held = h ? h.held : 0n;
  // [/treasury-audit]
  // the tokens in the stock vault behind its line (the board row's collateral), at the vault's own value: shown, and out
  // of its totals, since they are pledged to its line and the totals are what is not (T9)
  let vault = null;
  const col = row && row.line && row.line.collateral;
  if (col && col.amount != null) {
    vault = { symbol: col.symbol, amount: fmtUnits(col.amount, col.decimals), value: col.value == null ? null : fmtUnits(col.value, USDG_DECIMALS), ltvBps: col.ltvBps == null ? null : Number(col.ltvBps), hold: col.hold ? String(col.hold) : null };
  }
  // its paying wallet's USDC float on Base (an externally owned wallet only); a read that failed is named (T8)
  let base = null;
  if (f.base) {
    if (f.base.unread) { base = { wallet: f.base.address, unread: String(f.base.unread) }; if (f.base.failed) unread.push("its float on Base"); }
    else { base = { wallet: f.base.address, usdc: fmtUnits(f.base.usdc, 6), at: Number(f.base.at) }; held += big(f.base.usdc); }
  }
  const treasuryValue = h ? h.treasury.reduce((a, t) => a + (t.value == null ? 0n : unitsOf(t.value)), 0n) : 0n;

  // what it owes: its line, what is drawn, and each open loan's principal and fee
  const line = row && row.line ? row.line : null;
  let owes = null;
  if (line) {
    owes = {
      line: fmtUnits(line.limit || 0, USDG_DECIMALS), drawn: fmtUnits(line.drawn || 0, USDG_DECIMALS), available: fmtUnits(line.available || 0, USDG_DECIMALS),
      source: line.source == null ? null : String(line.source), sponsor: line.sponsor == null ? null : Number(line.sponsor),
      loans: f.loans ? f.loans.loans.map((l) => ({ loanId: String(l.loanId), due: fmtUnits(l.due, USDG_DECIMALS), dueAt: Number(l.dueAt) })) : null,
      owed: f.loans ? fmtUnits(f.loans.owed, USDG_DECIMALS) : null,
    };
  }
  if (!f.loans) unread.push("its open loans");
  // what it earns: the 30-day x402 income Score v2 counts, and the receipts and payers behind it
  const d = f.score && f.score.detail ? f.score.detail : null;
  const n = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
  const earns = d ? { days: 30, incomeUsdg: n(d.incomeUsdg), receiptsUsdg: n(d.receiptsUsdg), payers: n(d.receiptPayers), distinctPayers: n(d.distinctPayers) } : null;
  const record = f.score ? { score: n(f.score.score), rung: n(f.score.rung), rungName: f.score.rungName == null ? null : String(f.score.rungName) } : null;
  // [treasury-audit] its holdings over what it owes now (not pledged to its line), its paying wallet's alone, and the
  // treasury's share of what it holds (T5, T9); every wallet that doesn't count, apart, with what it holds
  const owed = f.loans ? big(f.loans.owed) : null;
  const why = !paying ? (f.payingUnread ? "unread" : "none-declared") : !paying.counted ? "shared" : null;
  const holdsOverOwed = { ratio: h && owed != null ? ratio(held, owed) : null, why };
  const apart = wallets.filter((w) => !w.counted).map((w) => {
    const b = bal(w), x = b ? holdingsOf(b) : null;
    return { address: w.address, role: w.role, agents: w.agents, usdg: x ? fmtUnits(x.usdg, USDG_DECIMALS) : null, value: x ? fmtUnits(x.held, USDG_DECIMALS) : null, stale: x ? x.stale : 0 };
  });
  const rowAt = Number(f.rowAt);
  return {
    v: BOOKS_V, agentId: Number(f.agentId), at: now, rowAt: Number.isSafeInteger(rowAt) && rowAt > 0 ? rowAt : null, owner: row ? row.owner || null : null,
    defaulted: row ? !!row.defaulted : null, frozen: row ? !!row.frozen : null,
    wallets: wallets.map((w) => ({ address: w.address, role: w.role, owner: w.owner, agents: w.agents, counted: w.counted })),
    holds: {
      usdg: h ? fmtUnits(h.usdg, USDG_DECIMALS) : null, treasury: h ? h.treasury : [], stocks: h ? h.stocks : [], pt: h ? h.pt : null, vault, base,
      value: h ? fmtUnits(held, USDG_DECIMALS) : null, noValue: h ? h.noValue : 0, stale: h ? h.stale : 0, treasuryShare: h && held > 0n ? ratio(treasuryValue, held) : null,
    },
    apart, owes, earns, record, holdsOverOwed, unread,
  };
  // [/treasury-audit]
}

/** A decimal string with at most 6 places, back to USDG units. */
function unitsOf(s) {
  const m = /^(-?)([0-9]+)(?:\.([0-9]{1,6}))?$/.exec(String(s));
  if (!m) throw new Error(`books: not a USDG amount: ${s}`);
  const u = BigInt(m[2]) * 1_000_000n + BigInt((m[3] || "").padEnd(6, "0"));
  return m[1] ? -u : u;
}
