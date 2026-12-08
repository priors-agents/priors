#!/usr/bin/env node
// The v2 CLI refuses a private key anywhere on its command line, glued to other text too (GHSA-w247): a 64-hex run
// that is not part of a longer one, in any argument, as @priors/mcp's looksLikeKey reads it. And a recovery phrase, or
// a key written in groups (hex pairs, xxd's groups, a byte array), in any argument or spread over several (GHSA-6rm6;
// bin/secret-args.mjs). The refusal comes before anything runs (no RPC request), says what to do, and never repeats the
// secret. A guard whose phrase rule did not load refuses too. Offline: throwaway values, a local stub RPC that only
// counts requests.
//   node scripts/test-cli-key-guard.mjs
// PRIORS_CLI=/path/to/cli.mjs runs it against another copy (before/after a fix).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = process.env.PRIORS_CLI || join(ROOT, "bin/priors-v2.mjs");

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log("  ok  ", name); } catch (e) { failed++; console.log("  FAIL", name, "\n       ", e?.stack?.split("\n").slice(0, 4).join("\n        ") || e); }
}

let requests = 0;
const rpc = createServer((req, res) => { requests++; req.resume(); res.writeHead(500).end(); });
await new Promise((ok) => rpc.listen(0, "127.0.0.1", ok));
const RPC = `http://127.0.0.1:${rpc.address().port}`;
const cwd = mkdtempSync(join(tmpdir(), "priors-cli-key-"));

const pasted = ethers.Wallet.createRandom().privateKey; // the key a user pasted on the command line
const K = pasted.slice(2);
const run = (args) => new Promise((ok) => {
  const before = requests;
  const c = spawn(process.execPath, [CLI, ...args], { cwd, env: { PATH: process.env.PATH, HOME: cwd, PRIORS_KEY: ethers.Wallet.createRandom().privateKey, PRIORS_RPC: RPC, PRIORS_ADDRESSES: join(ROOT, "deployments/4663.v2.json") } });
  let out = "";
  c.stdout.on("data", (d) => { out += d; }); c.stderr.on("data", (d) => { out += d; });
  const t = setTimeout(() => c.kill(), 20_000);
  c.on("close", (code) => { clearTimeout(t); ok({ code, out, rpcRequests: requests - before }); });
});
const REFUSED = /a private key was passed on the command line: refused\. Put it in PRIORS_KEY instead \(and rotate it/;

console.log(`${CLI.replace(ROOT + "/", "")}: a private key on the command line (GHSA-w247)`);

const glued = {
  "status PRIORS_KEY=0x<key> (an env assignment typed after the command)": ["status", `PRIORS_KEY=${pasted}`],
  "PRIORS_KEY=0x<key> status": [`PRIORS_KEY=${pasted}`, "status"],
  "join --uri key:0x<key> (it would be registered on chain as the agent's URI)": ["join", "--uri", `key:${pasted}`],
  "join --uri <url>?key=<key, no 0x>": ["join", "--uri", `https://agent.example/card?key=${K}`],
  "join --invite=0x<key>": ["join", `--invite=${pasted}`],
  "one argument \"0x<key> --invite\"": ["join", `${pasted} --invite`],
  "the key alone (as before)": ["join", "--invite", pasted],
};
for (const [name, args] of Object.entries(glued)) {
  await test(`refused before anything runs: ${name}`, async () => {
    const r = await run(args);
    assert.equal(r.code, 2, `exit ${r.code}: ${r.out.slice(0, 200)}`);
    assert.match(r.out, REFUSED);
    assert.ok(!r.out.toLowerCase().includes(K.toLowerCase()), "the key is not repeated");
    assert.equal(r.rpcRequests, 0, "no RPC request");
  });
}

await test("not a key: an invite code (its 65-byte signature), an address, a URL with a short hex id", async () => {
  const sig = "0x" + "ab".repeat(65);
  for (const args of [["join", "--invite", `priors-invite:6574:1791500000:${sig}`], ["join", "--seat", ethers.Wallet.createRandom().address], ["join", "--uri", "https://agent.example/0x1234"]]) {
    const r = await run(args);
    assert.doesNotMatch(r.out, REFUSED, `${args.join(" ")} was refused as a key`);
    assert.ok(r.rpcRequests > 0, `${args.join(" ")} did not get as far as the RPC: ${r.out.slice(0, 200)}`);
  }
});

// GHSA-6rm6: a recovery phrase, or the key written in groups, passed the 64-hex rule, and `join --uri` registered it on
// chain as the agent's URI. Generated here, never printed: a phrase of 12 and one of 24 words, and the key above.
const phrase12 = ethers.Wallet.createRandom().mnemonic.phrase;
const phrase24 = ethers.Mnemonic.fromEntropy(ethers.randomBytes(32)).phrase;
const pairs = K.match(/../g);
const REFUSED_PHRASE = /a recovery phrase was passed on the command line: refused\. Nothing was sent; move what its wallet holds to a new wallet \(the phrase is now in your shell history\)/;
const shown = (out, words) => words.split(" ").slice(0, 3).join(" ").length && out.includes(words.split(" ").slice(0, 3).join(" "));
const phrased = {
  "join --uri <12-word phrase> (the report)": ["join", "--uri", phrase12],
  "join --uri <24-word phrase>": ["join", "--uri", phrase24],
  "join --uri <12-word phrase, unquoted: the shell splits it>": ["join", "--uri", ...phrase12.split(" ")],
  "join --uri <the phrase, one word per line>": ["join", "--uri", phrase12.split(" ").join("\n")],
  "join --uri <seed: \"phrase\">, glued to other text": ["join", "--uri", `seed: "${phrase12}"`],
  "join --invite <phrase>: another field": ["join", "--invite", phrase12],
};
for (const [name, args] of Object.entries(phrased)) {
  await test(`refused before anything runs (GHSA-6rm6): ${name}`, async () => {
    const r = await run(args);
    assert.equal(r.code, 2, `exit ${r.code} (output not shown: it may hold the phrase)`);
    assert.match(r.out, REFUSED_PHRASE, "not refused as a phrase (output not shown)");
    assert.ok(!shown(r.out, phrase12) && !shown(r.out, phrase24), "the phrase is not repeated");
    assert.equal(r.rpcRequests, 0, "no RPC request");
  });
}
const grouped = {
  "join --uri <hex pairs, spaces> (the report)": pairs.join(" "),
  "join --uri <0x, then hex pairs>": "0x " + pairs.join(" "),
  "join --uri <xxd's groups of four>": K.match(/.{4}/g).join(" "),
  "join --uri <hex pairs, colons>": pairs.join(":"),
  "join --uri <0x11, 0x22, … (a C array)>": pairs.map((p) => "0x" + p).join(", "),
  "join --uri <two halves>": `${K.slice(0, 32)} ${K.slice(32)}`,
  "join --uri <xxd -p's lines of 60>": `${K.slice(0, 60)}\n${K.slice(60)}`,
};
for (const [name, value] of Object.entries(grouped)) {
  await test(`refused as a key before anything runs (GHSA-6rm6): ${name}`, async () => {
    const r = await run(["join", "--uri", value]);
    assert.equal(r.code, 2, `exit ${r.code}`);
    assert.match(r.out, REFUSED, "not refused as a key (output not shown: it may hold the key)");
    assert.ok(!r.out.toLowerCase().includes(pairs.slice(0, 4).join(" ")) && !r.out.toLowerCase().includes(K.slice(0, 16).toLowerCase()), "the key is not repeated");
    assert.equal(r.rpcRequests, 0, "no RPC request");
  });
}
await test("refused as a key (GHSA-6rm6): hex pairs typed unquoted, the shell splits them", async () => {
  const r = await run(["join", "--uri", ...pairs]);
  assert.equal(r.code, 2, `exit ${r.code}`);
  assert.match(r.out, REFUSED, "not refused as a key (output not shown: it may hold the key)");
  assert.equal(r.rpcRequests, 0, "no RPC request");
});

await test("not a secret: anvil's public test phrase, eleven list words, a numbered list, a URL with two short hex ids", async () => {
  const eleven = phrase12.split(" ").slice(0, 11).join(" ");
  const decimals = Array.from({ length: 40 }, (_, i) => i + 1).join(",");
  for (const uri of ["test test test test test test test test test test test junk", eleven, `https://agent.example/?ids=${decimals}`, "https://agent.example/0x1234/0xabcd", `${ethers.Wallet.createRandom().address} 0x1234`]) {
    const r = await run(["join", "--uri", uri]);
    assert.doesNotMatch(r.out, REFUSED, "refused as a key");
    assert.doesNotMatch(r.out, REFUSED_PHRASE, "refused as a phrase");
    assert.ok(r.rpcRequests > 0, `did not get as far as the RPC: exit ${r.code}`);
  }
});

await test("fails closed: the guard without its phrase rule (scripts/phrase-shape.mjs missing) answers \"unchecked\", whatever the arguments", async () => {
  const dir = mkdtempSync(join(tmpdir(), "priors-secret-args-"));
  mkdirSync(join(dir, "bin"));
  copyFileSync(join(dirname(CLI), "secret-args.mjs"), join(dir, "bin", "secret-args.mjs"));
  const { secretOnCommandLine } = await import(join(dir, "bin", "secret-args.mjs"));
  assert.equal(secretOnCommandLine(["status"]), "unchecked");
  assert.equal(secretOnCommandLine(["join", "--uri", phrase12]), "unchecked");
  rmSync(dir, { recursive: true, force: true });
});

await test("fails closed: the guard with an altered word list (the rule loads, then cannot read) answers \"unchecked\"", async () => {
  // one character of phrase-shape.mjs's embedded list changed: the file still loads, and its rule throws when used
  const dir = mkdtempSync(join(tmpdir(), "priors-secret-args-list-"));
  for (const d of ["bin", "scripts"]) mkdirSync(join(dir, d));
  copyFileSync(join(dirname(CLI), "secret-args.mjs"), join(dir, "bin", "secret-args.mjs"));
  const rule = readFileSync(join(ROOT, "scripts", "phrase-shape.mjs"), "utf8");
  const altered = rule.replace(/^([A-Za-z0-9+/]{40})([A-Za-z0-9+/])/m, (_, a, c) => a + (c === "A" ? "B" : "A"));
  assert.notEqual(altered, rule, "the list was not altered");
  writeFileSync(join(dir, "scripts", "phrase-shape.mjs"), altered);
  const { secretOnCommandLine } = await import(join(dir, "bin", "secret-args.mjs"));
  assert.equal(secretOnCommandLine(["status"]), "unchecked");
  assert.equal(secretOnCommandLine(["join", "--uri", phrase12]), "unchecked");
  rmSync(dir, { recursive: true, force: true });
});

rpc.close();
console.log(`\ncli key guard: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
