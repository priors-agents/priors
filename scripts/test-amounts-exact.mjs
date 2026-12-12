#!/usr/bin/env node
// Amounts in USDG read from a number (GHSA-xqg9-vcqw-2wg8's supplement, yunan90): the SDK's toUnits and ptUnits, the
// stock line's line_usd (sdk/stock-line.mjs and the package's copy), and @priors/mcp's line_ask line_usd read a number to
// the nearest unit, within 1e-9 for some and with no check for others, so 9.9999999995 was 10. A stated amount is now
// read exactly: up or down only by the float's own rounding of the value (0.1 + 0.2 is 0.30), more than 6 decimals
// refused. market_buy's cap and market_list's price are in scripts/test-mcp-market.mjs.
//   node scripts/test-amounts-exact.mjs
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ethers } from "ethers";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { toUnits } from "../sdk/priors-v2.mjs";
import { ptUnits as sdkPtUnits } from "../sdk/pt-usdg.mjs";
import { ptUnits as pkgPtUnits } from "../packages/mcp/src/pt-usdg.mjs";
import { stockLineRequest as sdkStockLine } from "../sdk/stock-line.mjs";
import { stockLineRequest as pkgStockLine } from "../packages/mcp/src/stock-line.mjs";
import { createPriorsMcpServer } from "../packages/mcp/src/server.mjs";

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${String(e?.stack || e).split("\n").slice(0, 6).join("\n       ")}`); }
}
const OFF = [9.9999999995, 10.0000000004, 0.0999999995, 24.99999999999];

await test("the SDK's toUnits: a number is read exactly; more than 6 decimals throws, never rounded", () => {
  for (const v of OFF) assert.throws(() => toUnits(v), /6 decimals|not an amount/, String(v));
  assert.equal(toUnits(0.1 + 0.2), 300_000n);
  assert.equal(toUnits(12.5), 12_500_000n);
  assert.equal(toUnits(0.000001), 1n);
  assert.equal(toUnits("5"), 5_000_000n);
  assert.equal(toUnits(7n), 7n);
});

await test("ptUnits (sdk/pt-usdg.mjs and the package's copy): a number is read exactly; more than 6 decimals throws", () => {
  for (const ptUnits of [sdkPtUnits, pkgPtUnits]) {
    for (const v of OFF) assert.throws(() => ptUnits(v), /6 decimals/, String(v));
    assert.equal(ptUnits(0.1 + 0.2), 300_000n);
    assert.equal(ptUnits(10), 10_000_000n);
    assert.equal(ptUnits("2.5"), 2_500_000n);
  }
});

await test("the stock line's line_usd (sdk/stock-line.mjs and the package's copy): more than 6 decimals is refused before anything else", () => {
  for (const f of [sdkStockLine, pkgStockLine]) {
    for (const v of [10.0000000004, 9.9999999996]) assert.match(f({ lineUsd: v }).refusal || "", /more than 6 decimals/, String(v));
    assert.doesNotMatch(f({ lineUsd: 10 }).refusal || "", /decimals/);
    assert.doesNotMatch(f({ lineUsd: 0.1 + 0.2 }).refusal || "", /decimals/);
  }
});

await test("@priors/mcp line_ask: a line_usd that is not exact to 6 decimals is refused before anything is read", async () => {
  const dir = mkdtempSync(join(tmpdir(), "amounts-exact-"));
  try {
    const provider = new ethers.JsonRpcProvider("http://127.0.0.1:1", ethers.Network.from(4663), { staticNetwork: true });
    const server = await createPriorsMcpServer({ env: { PRIORS_KEY: ethers.Wallet.createRandom().privateKey, PRIORS_AGENT_ID: "7", PRIORS_LINE_BOARD: "on", PRIORS_SAVINGS_VAULT: "off", PRIORS_STATE_DIR: dir }, deps: { provider, startLoansMs: 1 } });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: "amounts-exact", version: "1" });
    await client.connect(b);
    for (const v of [10.0000000004, 9.9999999996]) {
      const r = await client.callTool({ name: "line_ask", arguments: { line_usd: v, max_premium_bps: 100, term_days: 7 } });
      const text = r.content.map((c) => c.text).join("\n");
      assert.ok(r.isError && /line_usd has more than 6 decimals/.test(text), `${v}: ${text}`);
    }
    await client.close();
    provider.destroy();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

console.log(`\namounts read exactly (GHSA-xqg9 supplement): ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
