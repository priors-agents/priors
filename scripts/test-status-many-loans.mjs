#!/usr/bin/env node
// `priors-v2 status` for an agent with hundreds of loans (sdk/priors-v2.mjs `loans`). It asked one eth_call a loan, all at
// once: the public node counts each call of a batch, answered HTTP 429, and the command ended after three minutes with
// "exceeded maximum retry limit". The loans are read through Multicall3
// now (sdk/stock-vault.mjs readMany), 50 a call and at most 12 calls, and the output is the same to the byte.
// Offline: a local JSON-RPC node plays the pool, the registry, USDG and Multicall3; a throwaway key; the CLI run as a
// user runs it (its own HOME, the key in the environment only).
//   node scripts/test-status-many-loans.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ethers } from "ethers";
import { POOL_V2_ABI, PriorsV2, SEAT_VAULT_V2_ABI, TREASURY_V4_ABI } from "../sdk/priors-v2.mjs";

const CLI = new URL("../bin/priors-v2.mjs", import.meta.url).pathname;
const at = (b) => ethers.getAddress("0x" + b.repeat(20)); // stand-ins: no real address is assumed
const POOL = at("a1"), REG = at("8e"), USDG = at("c0"), T4 = at("74"), SEAT = at("5e"), MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const AGENT = 469n, U = 1_000_000n, DAY = 86_400, NOW = 1_800_000_000, ZERO = ethers.ZeroAddress;
const owner = ethers.Wallet.createRandom();
const poolI = new ethers.Interface(POOL_V2_ABI), t4I = new ethers.Interface(TREASURY_V4_ABI), seatI = new ethers.Interface(SEAT_VAULT_V2_ABI);
const regI = new ethers.Interface(["function ownerOf(uint256) view returns (address)", "function getAgentWallet(uint256) view returns (address)"]);
const erc20I = new ethers.Interface(["function balanceOf(address) view returns (uint256)"]);
const mcI = new ethers.Interface(["function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)"]);
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

// 306 loans, ids 1000 to 1305: each with figures of its own; three are open, each in another call of 50, one the last
const OPEN = new Set([1007n, 1200n, 1305n]), IDS = Array.from({ length: 306 }, (_, i) => 1000n + BigInt(i));
const loanOf = (id) => [AGENT, 6234n, 5n * U + id, id, 0n, 0n, 0n, owner.address, BigInt(NOW) + id, BigInt(NOW + 7 * DAY) + id, BigInt(NOW + 10 * DAY) + id, 0n, OPEN.has(id) ? 0n : BigInt(NOW + DAY), OPEN.has(id) ? 1 : 2];
const agentTuple = [true, false, false, false, false, BigInt(NOW), 0n, 0n, 0n, 0n, 0n, 15n * U, 3n, 0n, 0n, 303n, 1515n * U, U, 0n, 0n, 300n, 0n];

/** The node. `ids`: the agent's loans. `mc`: "there", "none" (an address without code answers no data) or "refused" (the
 *  node refuses the call). `short`: a loan Multicall3 cannot give. `n`: the calls asked, each item of a batch counted, as
 *  the public node counts them; `many`: the loans of each Multicall3 call. */
function node({ ids = IDS, mc = "there", short = null } = {}) {
  const n = { eth_call: 0, getLoan: 0, many: [], sent: 0 };
  function view(to, data) {
    const iface = [[POOL, poolI], [REG, regI], [USDG, erc20I], [T4, t4I], [SEAT, seatI]].find(([a]) => same(a, to))?.[1];
    const f = iface?.parseTransaction({ data });
    const v = { loansOf: () => [ids], getLoan: () => [loanOf(f.args[0])], getAgent: () => [agentTuple], ownerOf: () => [owner.address], getAgentWallet: () => [owner.address], balanceOf: () => [20n * U], agentId: () => [same(to, T4) ? 6574n : 7000n], getSeat: () => [[ZERO, 0n, false, 0, 0n, 0n, 0n, 0n]] }[f?.name];
    return v ? iface.encodeFunctionResult(f.name, v()) : null;
  }
  function answer(r) {
    const ok = (result) => ({ jsonrpc: "2.0", id: r.id, result }), err = (code, message) => ({ jsonrpc: "2.0", id: r.id, error: { code, message } });
    if (r.method === "eth_chainId") return ok("0x1237");
    if (r.method === "eth_blockNumber") return ok("0x55d4a80");
    if (/^eth_send/.test(r.method)) { n.sent++; return err(-32601, "this node takes no transaction"); }
    if (r.method !== "eth_call") return err(-32601, `unexpected ${r.method}`);
    n.eth_call++;
    const { to, data } = r.params[0];
    if (same(to, MULTICALL3)) {
      const calls = mcI.parseTransaction({ data }).args[0];
      n.many.push(calls.length);
      if (mc === "none") return ok("0x");
      if (mc === "refused") return err(-32005, "over the limit of this node");
      return ok(mcI.encodeFunctionResult("aggregate3", [calls.map((c) => {
        const gone = short != null && c.callData === poolI.encodeFunctionData("getLoan", [short]);
        return gone ? [false, "0x"] : [true, view(c.target, c.callData)];
      })]));
    }
    if (String(data).startsWith(poolI.getFunction("getLoan").selector)) {
      n.getLoan++;
      if (short != null && data === poolI.encodeFunctionData("getLoan", [short]) && mc === "there") return err(-32000, "header not found");
    }
    const res = view(to, data);
    return res ? ok(res) : err(-32601, `not stubbed: ${to} ${String(data).slice(0, 10)}`);
  }
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => { const m = JSON.parse(body), out = [m].flat().map(answer); res.setHeader("content-type", "application/json"); res.end(JSON.stringify(Array.isArray(m) ? out : out[0])); });
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ n, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } })));
}

const home = mkdtempSync(join(tmpdir(), "priors-status-loans-")), addrFile = join(home, "addresses.json");
const ADDRESSES = { pool: POOL, registry: REG, usdg: USDG, treasuryV4: T4, seatVault: SEAT };
writeFileSync(addrFile, JSON.stringify(ADDRESSES));
/** The CLI as a user runs it. */
const status = (url) => new Promise((done) => {
  const p = spawn(process.execPath, [CLI, "status"], { env: { PATH: process.env.PATH, HOME: home, PRIORS_KEY: owner.privateKey, PRIORS_RPC: url, PRIORS_ADDRESSES: addrFile, PRIORS_ALLOW_CUSTOM_ADDRESSES: "1", PRIORS_AGENT_ID: String(AGENT) } });
  let out = "", err = "";
  p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { err += d; });
  const t = setTimeout(() => p.kill(), 60_000);
  p.on("close", (code) => { clearTimeout(t); done({ code, out, err }); });
});

let passed = 0, failed = 0;
async function check(name, over, fn) {
  const c = await node(over);
  try { await fn(c); passed++; console.log("  ok  ", name); } catch (e) { failed++; console.log("  FAIL", name, "\n       ", e?.message?.split("\n").slice(0, 6).join("\n        ") || e); } finally { c.close(); }
}
/** The whole output, as the command printed it before the loans were read many at a time. */
const TEXT = `agent #469  owner ${owner.address}
  sponsor   none: no line yet
  line      0.0 USDG  (drawn 15.0 USDG, available 0.0 USDG)
  record    303 repaid (300 qualified), volume 1515.0 USDG, fees 1.0 USDG
  loan #1007  5.001007 USDG + fee 0.001007 USDG = 5.002014 USDG due 2027-01-22T08:16:47Z
  loan #1200  5.0012 USDG + fee 0.0012 USDG = 5.0024 USDG due 2027-01-22T08:20:00Z
  loan #1305  5.001305 USDG + fee 0.001305 USDG = 5.00261 USDG due 2027-01-22T08:21:45Z
  wallet    20.0 USDG at ${owner.address} (declared: x402 income paid to it counts toward Score v2)
`;

await check("306 loans, three open: the output to the byte, for at most 18 calls to the node, not one a loan", {}, async (c) => {
  const r = await status(c.url);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, TEXT);
  assert.ok(c.n.eth_call <= 18, `${c.n.eth_call} calls`);
  assert.deepEqual([c.n.many, c.n.getLoan, c.n.sent], [[50, 50, 50, 50, 50, 50, 6], 0, 0]);
});

await check("a chain without Multicall3 (a local one): the same output to the byte, a call a loan as before", { mc: "none" }, async (c) => {
  const r = await status(c.url);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, TEXT);
  assert.equal(c.n.getLoan, 306);
});

await check("the SDK's loans(): every loan, every field, in the pool's order; the same with Multicall3 and without", {}, async (c) => {
  const plain = await node({ mc: "none" });
  try {
    const [a, b] = await Promise.all([c, plain].map((x) => new PriorsV2({ rpc: x.url, addresses: ADDRESSES }).loans(AGENT)));
    assert.deepEqual(a, b);
    assert.deepEqual(a.map((l) => BigInt(l.loanId)), IDS);
    const l = a[200], raw = loanOf(1200n);
    assert.deepEqual(l, { loanId: 1200, agentId: 469, sponsorId: 6234, principal: raw[2], fee: raw[3], due: raw[2] + raw[3], issuedAt: Number(raw[8]), dueAt: Number(raw[9]), defaultableAt: Number(raw[10]), status: "active" });
    assert.equal(a[201].status, "repaid");
    assert.equal(c.n.getLoan, 0);
  } finally { plain.close(); }
});

await check("1,300 loans: 12 calls, never more, every loan in the pool's order", { ids: Array.from({ length: 1300 }, (_, i) => 1000n + BigInt(i)) }, async (c) => {
  const l = await new PriorsV2({ rpc: c.url, addresses: ADDRESSES }).loans(AGENT);
  assert.deepEqual(l.map((x) => x.loanId), Array.from({ length: 1300 }, (_, i) => 1000 + i));
  assert.deepEqual([c.n.many.length, Math.max(...c.n.many), c.n.getLoan], [12, 109, 0]);
});

await check("a loan Multicall3 cannot give is asked for by itself, and its error ends the command: never a status that leaves a loan out", { short: 1200n }, async (c) => {
  const r = await status(c.url);
  assert.notEqual(r.code, 0);
  assert.equal(r.out, "");
  assert.match(r.err, /^priors-v2: /);
  assert.equal(c.n.getLoan, 1);
});

await check("a node that refuses the Multicall3 read: the command ends with its error, and 306 calls are not sent after it", { mc: "refused" }, async (c) => {
  const r = await status(c.url);
  assert.notEqual(r.code, 0);
  assert.equal(r.out, "");
  assert.match(r.err, /^priors-v2: /);
  assert.equal(c.n.getLoan, 0);
});

await check("no loan: none open, and nothing asked for loans", { ids: [] }, async (c) => {
  const r = await status(c.url);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^ {2}loans {5}none open$/m);
  assert.deepEqual([c.n.many, c.n.getLoan], [[], 0]);
});

rmSync(home, { recursive: true, force: true });
console.log(`status, many loans: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
