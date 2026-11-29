// When a loan of a term counts, in the SDK's quote (growth loop batch 19's CD, docs/builds/2026-11-17-growth-loop-batch19.md
// criterion 3): sdk/priors.mjs' quote(dollars, days) keeps every field it returns as it was (qualifiesForScore: term >=
// minScoreTerm among them, which readers depend on) and gains two, from the pool's getParams():
//   countsOnTime     term > minScoreTerm: a loan of this term can count when repaid before its due time
//   countsAfterDays  minScoreTerm / 86400
// Against a stub pool (an ethers provider answering the SDK's own getParams and quoteFee, encoded by its POOL_ABI, no
// network): at a 7-day minimum, countsOnTime false at 7 days and true at 14 and 30, qualifiesForScore true at all three,
// countsAfterDays 7; at a 14-day minimum, countsOnTime false at 14. The fields quote returned before are the base's
// (0ed8fe4c), value for value and in their order: scripts/fixtures/term-counts-sdk-base.json, recorded with --write-base on
// that tree.
// And against a stub CreditPoolV2 (the live pool every line borrows from, src/CreditPoolV2.sol: its own 12-field getParams
// and quoteFee(agentId, principal, term), and a revert for any other call, as the deployed pool answers the v1 quoteFee),
// where quote reverted at the base: the same fields with the same meanings, from v2's own limits and minimum, and the fee
// the pool's own quoteFee gives for no agent (its base fee, no backer's premium, as v1's quoteFee gave), which the test holds
// to the contract's formula, principal * feeBps * term / (10_000 * 30 days). A getParams of neither shape is refused, never
// misread.
//   node scripts/test-term-counts-sdk.mjs                 the tests
//   node scripts/test-term-counts-sdk.mjs --write-base    record the base's quotes (on a tree without CD)
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { ethers } from "ethers";
import { Priors, POOL_ABI } from "../sdk/priors.mjs";

const ROOT = new URL("../", import.meta.url).pathname;
const BASE_FILE = ROOT + "scripts/fixtures/term-counts-sdk-base.json";
const BASE_FROM = "0ed8fe4c";
let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log("  ok   " + name); } catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String(e && e.stack || e).split("\n").slice(0, 10).join("\n       ")); }
};

// ---- the stub pool: the SDK's getParams (the v1 pool's tuple, minScoreTerm last) and quoteFee, nothing else ----
const D = 86_400n, POOL = "0x0259889e6EBab1a18CeE7e62Bc5B9648FB6C44e5", PI = new ethers.Interface(POOL_ABI);
const asked = [];
function params(minScoreTerm) {
  // minLoan, maxLoan, minTerm, maxTerm, grace, recourseTerm, feeBps, growthBps, maxEarned, maxEarnPerEpoch, epochLength,
  // minSeasoning, minStake, sponsorFeeBps, protocolFeeBps, minScoreTerm
  return [5_000_000n, 500_000_000n, D, 30n * D, 3n * D, 7n * D, 100n, 1000n, 100_000_000n, 25_000_000n, 7n * D, 7n * D, 50_000_000n, 2000n, 1000n, minScoreTerm];
}
class StubPool extends ethers.JsonRpcProvider {
  constructor(minScoreTerm) { super("http://127.0.0.1:1", ethers.Network.from(4663), { staticNetwork: true, cacheTimeout: -1, batchMaxCount: 1 }); this.min = minScoreTerm; }
  async _send(payload) {
    return (Array.isArray(payload) ? payload : [payload]).map((p) => {
      if (p.method === "eth_chainId") return { id: p.id, result: "0x1237" };
      if (p.method !== "eth_call" || String(p.params[0].to).toLowerCase() !== POOL.toLowerCase()) return { id: p.id, error: { code: -32601, message: `stub: ${p.method}` } };
      const data = p.params[0].data, fn = PI.getFunction(data.slice(0, 10));
      asked.push(fn.name);
      if (fn.name === "getParams") return { id: p.id, result: PI.encodeFunctionResult("getParams", [params(this.min)]) };
      if (fn.name === "quoteFee") { const [amount, term] = PI.decodeFunctionData(fn, data); return { id: p.id, result: PI.encodeFunctionResult("quoteFee", [(amount * 100n * term) / (10_000n * 30n * D)]) }; }
      return { id: p.id, error: { code: 3, message: "execution reverted", data: "0x" } };
    });
  }
}
const quoter = (minDays) => new Priors({ provider: new StubPool(BigInt(minDays) * D), pool: POOL });
const QUOTES = [[7, 5, 7], [7, 5, 14], [7, 5, 30], [7, 12.5, 14], [14, 5, 7], [14, 5, 14], [14, 5, 30], [30, 5, 30], [7, 600, 31]]; // [minimum, dollars, days]
const qkey = ([m, dollars, days]) => `minimum ${m} days: quote(${dollars}, ${days})`;
const quotes = async () => { const out = {}; for (const q of QUOTES) out[qkey(q)] = await quoter(q[0]).quote(q[1], q[2]); return out; };
const plain = (q) => JSON.parse(JSON.stringify(q, (_, v) => (typeof v === "bigint" ? `${v}n` : v)));

if (process.argv.includes("--write-base")) {
  const out = await quotes();
  writeFileSync(BASE_FILE, JSON.stringify({ recordedFrom: process.env.TERM_COUNTS_BASE_FROM || BASE_FROM, quotes: Object.fromEntries(Object.entries(out).map(([k, q]) => [k, { keys: Object.keys(q), values: plain(q) }])) }, null, 1) + "\n");
  console.log("wrote " + BASE_FILE);
  process.exit(0);
}
const BASE = JSON.parse(readFileSync(BASE_FILE, "utf8"));
const NEW = ["countsOnTime", "countsAfterDays"];

console.log("When a loan of a term counts, in the SDK's quote (CD's SDK half)");
await test(`criterion 3: quote keeps every field it returned at ${BASE_FROM}, value for value and in its order (qualifiesForScore: term >= minScoreTerm among them), at every minimum and term`, async () => {
  // breaks if: qualifiesForScore changes (e.g. to term > minScoreTerm), or any other field it returned moves or changes
  assert.equal(BASE.recordedFrom, BASE_FROM);
  const now = await quotes();
  for (const q of QUOTES) {
    const k = qkey(q), was = BASE.quotes[k], got = now[k];
    assert.deepEqual(Object.keys(got).filter((x) => !NEW.includes(x)), was.keys, `${k}: the fields and their order`);
    assert.deepEqual(Object.fromEntries(Object.entries(plain(got)).filter(([x]) => !NEW.includes(x))), was.values, `${k}: the values`);
  }
});
await test("criterion 3: against a stub pool at a 7-day minimum, countsOnTime is false at 7 days and true at 14 and 30, qualifiesForScore is true at all three, and countsAfterDays is 7", async () => {
  // breaks if: countsOnTime is term >= minScoreTerm (true at 7 days), or countsAfterDays is a literal or in seconds
  const q = quoter(7);
  const got = await Promise.all([7, 14, 30].map((d) => q.quote(5, d)));
  assert.deepEqual(got.map((x) => x.countsOnTime), [false, true, true], "countsOnTime");
  assert.deepEqual(got.map((x) => x.qualifiesForScore), [true, true, true], "qualifiesForScore");
  assert.deepEqual(got.map((x) => x.countsAfterDays), [7, 7, 7], "countsAfterDays");
  for (const x of got) assert.equal(typeof x.countsAfterDays, "number");
});
await test("criterion 3: the fields follow the pool's minimum, never a literal: at a 14-day minimum countsOnTime is false at 14 days and true at 30, countsAfterDays is 14, and qualifiesForScore is false at 7 days as before; at a 30-day minimum countsOnTime is false at 30", async () => {
  const q = quoter(14);
  const got = await Promise.all([7, 14, 30].map((d) => q.quote(5, d)));
  assert.deepEqual(got.map((x) => x.countsOnTime), [false, false, true]);
  assert.deepEqual(got.map((x) => x.qualifiesForScore), [false, true, true]);
  assert.deepEqual(got.map((x) => x.countsAfterDays), [14, 14, 14]);
  const t = await quoter(30).quote(5, 30);
  assert.deepEqual([t.countsOnTime, t.qualifiesForScore, t.countsAfterDays], [false, true, 30]);
});
await test("criterion 3: quote asks the pool what it asked before (quoteFee and getParams, once each a quote), nothing more", async () => {
  asked.length = 0;
  await quoter(7).quote(5, 14);
  assert.deepEqual([...asked].sort(), ["getParams", "quoteFee"]);
});

// ---- the stub CreditPoolV2: its getParams (v2's 12 fields, minScoreTerm sixth) and quoteFee, a revert for anything else ----
const V2 = "0x281210097f0de7A8FB6F87310AF0f089c9C8DE21";
const P2 = new ethers.Interface([
  "function getParams() view returns (tuple(uint256 minLoan,uint256 maxLoan,uint64 minTerm,uint64 maxTerm,uint64 grace,uint64 minScoreTerm,uint256 feeBps,uint256 sponsorFeeBps,uint256 protocolFeeBps,uint256 minStake,uint256 maxUtilizationBps,uint256 keeperBounty))",
  "function quoteFee(uint256 agentId, uint256 principal, uint64 term) view returns (uint256 fee, uint256 sponsorCut, uint256 reserveCut, uint256 premium)",
]);
const asked2 = [];
// src/CreditPoolV2.sol quoteFee: base = principal * feeBps * term / (10_000 * 30 days), premium by the agent's own premiumBps
const PREMIUM = { 7: 250n }; // agent 7 is backed at a 2.5% premium; an id the pool does not know has none
class StubPoolV2 extends ethers.JsonRpcProvider {
  constructor(o) { super("http://127.0.0.1:1", ethers.Network.from(4663), { staticNetwork: true, cacheTimeout: -1, batchMaxCount: 1 }); this.o = { min: 7n * D, feeBps: 100n, minLoan: 5_000_000n, maxLoan: 500_000_000n, minTerm: D, maxTerm: 30n * D, ...o }; }
  async _send(payload) {
    return (Array.isArray(payload) ? payload : [payload]).map((p) => {
      if (p.method === "eth_chainId") return { id: p.id, result: "0x1237" };
      const revert = { id: p.id, error: { code: 3, message: "execution reverted", data: "0x" } };
      if (p.method !== "eth_call" || String(p.params[0].to).toLowerCase() !== V2.toLowerCase()) return revert;
      const data = p.params[0].data, fn = P2.getFunction(data.slice(0, 10)), o = this.o;
      if (!fn) { asked2.push(`unknown ${data.slice(0, 10)}`); return revert; } // the deployed pool has no fallback
      asked2.push(fn.name === "quoteFee" ? `quoteFee(${P2.decodeFunctionData(fn, data)[0]})` : fn.name);
      if (fn.name === "getParams") return { id: p.id, result: o.raw || P2.encodeFunctionResult(fn, [[o.minLoan, o.maxLoan, o.minTerm, o.maxTerm, 3n * D, o.min, o.feeBps, 2500n, 1500n, 10_000_000n, 9000n, 0n]]) };
      const [agentId, principal, term] = P2.decodeFunctionData(fn, data);
      const base = (principal * o.feeBps * term) / (10_000n * 30n * D), premium = (principal * (PREMIUM[Number(agentId)] || 0n) * term) / (10_000n * 30n * D);
      return { id: p.id, result: P2.encodeFunctionResult(fn, [base + premium, (base * 2500n) / 10_000n, (base * 1500n) / 10_000n, premium]) };
    });
  }
}
const quoterV2 = (o) => new Priors({ provider: new StubPoolV2(o), pool: V2 });
/** What the contract's formula gives, in the SDK's dollars: the base fee for `dollars` over `days` at `feeBps`. */
const v2Fee = (dollars, days, feeBps = 100n) => { const units = BigInt(Math.round(dollars * 1e6)), fee = (units * feeBps * BigInt(days) * D) / (10_000n * 30n * D); return { fee: Number(fee) / 1e6, total: Number(units + fee) / 1e6 }; };
const KEYS = ["fee", "total", "qualifiesForScore", "withinTermLimits", "withinSizeLimits", "countsOnTime", "countsAfterDays"];

await test("criterion 1's SDK half, on CreditPoolV2 (a stub of the live pool): quote(5, 7) gives countsOnTime false and quote(5, 14) true, countsAfterDays 7 (minScoreTerm / 86400) and qualifiesForScore true for both; the same fields, in v1's order", async () => {
  // breaks if: quote asks v2 for v1's quoteFee (the revert), reads v2's getParams with v1's 16 fields, or reads a field
  // from the wrong place in v2's tuple
  const q = quoterV2(), q7 = await q.quote(5, 7), q14 = await q.quote(5, 14);
  assert.deepEqual(Object.keys(q7), KEYS);
  assert.deepEqual([q7.countsOnTime, q14.countsOnTime], [false, true], "countsOnTime");
  assert.deepEqual([q7.countsAfterDays, q14.countsAfterDays], [7, 7], "countsAfterDays");
  assert.deepEqual([q7.qualifiesForScore, q14.qualifiesForScore], [true, true], "qualifiesForScore");
  assert.equal((await q.quote(5, 30)).countsOnTime, true);
});
await test("CreditPoolV2: the fee is the pool's own quoteFee for no agent (its base fee, no backer's premium, as v1's quoteFee gave), held to the contract's formula principal * feeBps * term / (10_000 * 30 days), at its own feeBps", async () => {
  for (const [dollars, days] of [[5, 7], [5, 14], [5, 30], [12.5, 14], [500, 30]]) {
    const got = await quoterV2().quote(dollars, days), want = v2Fee(dollars, days);
    assert.deepEqual([got.fee, got.total], [want.fee, want.total], `quote(${dollars}, ${days})`);
  }
  const at250 = await quoterV2({ feeBps: 250n }).quote(5, 14);
  assert.deepEqual([at250.fee, at250.total], [v2Fee(5, 14, 250n).fee, v2Fee(5, 14, 250n).total], "the pool's feeBps, read");
});
await test("CreditPoolV2: withinTermLimits and withinSizeLimits come from v2's own limits, and every field follows its minimum (at 14 days: countsOnTime false at 14, qualifiesForScore false at 7, countsAfterDays 14)", async () => {
  const q = quoterV2();
  const out = await q.quote(600, 31), under = await q.quote(4, 0.5), edge = await q.quote(500, 30);
  assert.deepEqual([out.withinTermLimits, out.withinSizeLimits, under.withinTermLimits, under.withinSizeLimits, edge.withinTermLimits, edge.withinSizeLimits], [false, false, false, false, true, true]);
  const narrow = await quoterV2({ minTerm: 8n * D, maxTerm: 20n * D, minLoan: 10_000_000n }).quote(5, 7);
  assert.deepEqual([narrow.withinTermLimits, narrow.withinSizeLimits], [false, false], "the pool's own minTerm and minLoan");
  const q14 = quoterV2({ min: 14n * D }), got = await Promise.all([7, 14, 30].map((d) => q14.quote(5, d)));
  assert.deepEqual(got.map((x) => [x.countsOnTime, x.qualifiesForScore, x.countsAfterDays]), [[false, false, 14], [false, true, 14], [true, true, 14]]);
});
await test("CreditPoolV2: quote asks the pool getParams once and its quoteFee once, for agent 0 (no agent's premium), and nothing else", async () => {
  asked2.length = 0;
  await quoterV2().quote(5, 14);
  assert.deepEqual(asked2, ["getParams", "quoteFee(0)"]);
});
await test("a getParams answer of neither pool's shape (13 words) is refused with the pool's address, never misread", async () => {
  const raw = "0x" + "00".repeat(32 * 13);
  await assert.rejects(quoterV2({ raw }).quote(5, 7), (e) => /getParams/.test(e.message) && e.message.includes(V2), "refused");
});

console.log(`\nterm counts (SDK): ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
