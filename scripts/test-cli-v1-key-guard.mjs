#!/usr/bin/env node
// The v1 CLI (bin/priors.mjs) refuses a private key anywhere on its command line, as the v2 CLI does (GHSA-w247 there,
// GHSA-h9vj here): `priors register --uri <pasted key>` wrote the key on chain as the identity's URI, readable by anyone.
// A 64-hex run that is not part of a longer one, in any argument, glued to other text too, as @priors/mcp's looksLikeKey
// reads it. The refusal comes before anything runs: exit 2, no RPC request, no transaction, and the key never repeated.
// Local only: an anvil this test starts on 127.0.0.1 and stops by its own pid, behind a proxy that counts the CLI's
// requests; the keys are generated here and never printed.
//   node scripts/test-cli-v1-key-guard.mjs
// PRIORS_CLI=/path/to/priors.mjs runs it against another copy (before/after a fix); ANVIL=<path> names the binary.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { createServer as netServer } from "node:net";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = process.env.PRIORS_CLI || join(ROOT, "bin/priors.mjs");

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log("  ok  ", name); } catch (e) { failed++; console.log("  FAIL", name, "\n       ", e?.stack?.split("\n").slice(0, 4).join("\n        ") || e); }
}

// anvil on a free port, stopped by its own pid at the end
const port = await new Promise((ok) => { const s = netServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const anvilBin = process.env.ANVIL || (spawnSync("anvil", ["--version"]).status === 0 ? "anvil" : join(homedir(), ".foundry/bin/anvil"));
if (anvilBin !== "anvil" && !existsSync(anvilBin)) { console.error("anvil not found (install foundry or set ANVIL)"); process.exit(1); }
const anvil = spawn(anvilBin, ["--host", "127.0.0.1", "--port", String(port), "--silent"], { stdio: "ignore" });
const ANVIL_RPC = `http://127.0.0.1:${port}`;
const chain = new ethers.JsonRpcProvider(ANVIL_RPC, undefined, { cacheTimeout: -1, staticNetwork: true });
let up = false;
for (let i = 0; i < 80 && !up; i++) { try { await chain.send("eth_chainId", []); up = true; } catch { await new Promise((r) => setTimeout(r, 250)); } }

// the CLI's RPC: a proxy to that anvil that counts every request
let requests = 0;
const proxy = createServer(async (req, res) => {
  requests++;
  let body = "";
  for await (const chunk of req) body += chunk;
  try {
    const r = await fetch(ANVIL_RPC, { method: "POST", headers: { "content-type": "application/json" }, body });
    res.writeHead(r.status, { "content-type": "application/json" }).end(await r.text());
  } catch { res.writeHead(502).end(); }
});
await new Promise((ok) => proxy.listen(0, "127.0.0.1", ok));
const RPC = `http://127.0.0.1:${proxy.address().port}`;
const cwd = mkdtempSync(join(tmpdir(), "priors-cli-v1-key-"));

const payer = ethers.Wallet.createRandom(); // the wallet in PRIVATE_KEY, as the CLI reads it
const pasted = ethers.Wallet.createRandom().privateKey; // the key a user pasted where the URI goes
const K = pasted.slice(2);
const run = (args) => new Promise((ok) => {
  const before = requests;
  const c = spawn(process.execPath, [CLI, ...args], { cwd, env: { PATH: process.env.PATH, HOME: cwd, RPC_URL: RPC, PRIVATE_KEY: payer.privateKey } });
  let out = "";
  c.stdout.on("data", (d) => { out += d; }); c.stderr.on("data", (d) => { out += d; });
  const t = setTimeout(() => c.kill(), 30_000);
  c.on("close", (code) => { clearTimeout(t); ok({ code, out, rpcRequests: requests - before }); });
});
const REFUSED = /a private key was passed on the command line: refused\. Put it in PRIVATE_KEY instead \(and rotate it/;

console.log(`${CLI.replace(ROOT + "/", "")}: a private key on the command line (GHSA-h9vj), local anvil ${up ? "up" : "DOWN"}`);

await test("the local anvil answers", () => assert.ok(up, "anvil did not answer in 20 s"));

const keyed = {
  "register --uri 0x<key> (the report: the key would be the identity's URI)": ["register", "--uri", pasted],
  "register --uri <key, no 0x>": ["register", "--uri", K],
  "register --uri key:0x<key>": ["register", "--uri", `key:${pasted}`],
  "register --uri <url>?key=<key, no 0x>": ["register", "--uri", `https://agent.example/card?key=${K}`],
  "PRIVATE_KEY=0x<key> register (an env assignment typed after the command)": [`PRIVATE_KEY=${pasted}`, "register"],
  "first-line 1 --invite 0x<key>": ["first-line", "1", "--invite", pasted],
};
for (const [name, args] of Object.entries(keyed)) {
  await test(`refused before anything runs: ${name}`, async () => {
    const block = await chain.getBlockNumber();
    const r = await run(args);
    assert.equal(r.code, 2, `exit ${r.code}`);
    assert.match(r.out, REFUSED, "not refused as a key (output not shown: it may hold the key)");
    assert.ok(!r.out.toLowerCase().includes(K.toLowerCase()), "the key is not repeated");
    assert.equal(r.rpcRequests, 0, "no RPC request");
    assert.equal(await chain.getBlockNumber(), block, "no transaction on the chain");
  });
}

await test("not a key: a URI with a short hex id, an address, a 65-byte invite signature: the CLI goes on to the chain", async () => {
  const sig = "0x" + "ab".repeat(65);
  for (const args of [["register", "--uri", "https://agent.example/0x1234"], ["borrow", "1", "5", "7", "--to", ethers.Wallet.createRandom().address], ["first-line", "1", "--invite", `priors-invite:6574:1791500000:${sig}`]]) {
    const r = await run(args);
    assert.doesNotMatch(r.out, REFUSED, `${args[0]} was refused as a key`);
    assert.ok(r.rpcRequests > 0, `${args[0]} did not get as far as the RPC (exit ${r.code})`);
  }
});

proxy.close();
anvil.kill("SIGTERM");
await new Promise((r) => (anvil.exitCode !== null || anvil.signalCode !== null ? r() : anvil.once("exit", r)));
rmSync(cwd, { recursive: true, force: true });
console.log(`\ncli v1 key guard: ${passed} passed, ${failed} failed (anvil pid ${anvil.pid} stopped)`);
process.exit(failed ? 1 : 0);
