#!/usr/bin/env node
// Regression checks for the parts of this repo that are not Solidity.
//
//   npm run selfcheck        (also runs as part of `npm test`)
//
// `forge test` covers the contracts. Nothing covered the CLI, the unit conversions, or the publish guard — and
// those are exactly the pieces a stranger hits first and a maintainer breaks silently. Each check below asserts a
// behaviour the README or the skill promises, and fails loudly.
//
// The end-to-end check needs Foundry and starts a throwaway anvil on port 8547 so it cannot collide with a devnet
// you are already using. Skip it with `--no-chain` if Foundry is not installed.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LangEn } from "ethers";
import { ROOT, toUnits, fromUnits, formatUsd } from "../sdk/env.mjs";

const RPC = "http://127.0.0.1:8547";
const skipChain = process.argv.includes("--no-chain");
let failures = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (e) {
    console.log(`  FAIL ${name}\n         ${e.message}`);
    failures++;
  }
}

/* `check` only handles synchronous bodies: a promise-returning fn resolves after the try block has already
   printed "ok", so a failing async assertion would be reported as passing. The SDK checks below are async,
   hence this. */
async function checkAsync(name, fn) {
  try {
    await fn();
    console.log(`  ok   ${name}`);
  } catch (e) {
    console.log(`  FAIL ${name}\n         ${e.message}`);
    failures++;
  }
}

const eq = (actual, expected, what) => {
  if (actual !== expected) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
};

const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8", ...opts });

/** The publish guard's files, copied into a throwaway repository for its --history checks. */
const copyGuard = (dir) => {
  for (const f of ["check-public.sh", "phrase-shape.mjs", "secret-shape.mjs"]) {
    if (existsSync(join(ROOT, "scripts", f))) writeFileSync(join(dir, "scripts", f), readFileSync(join(ROOT, "scripts", f), "utf8"));
  }
};

// Synthetic BIP-39 phrases for the guard's phrase rule: words of the published English list, taken
// from ethers' copy rather than the guard's own (a wrong list in the guard cannot then agree with itself), picked by a
// fixed stride, so no wallet's. Built at run time: written out, they would make this very file fail the guard.
const BIP39 = Array.from({ length: 2048 }, (_, i) => LangEn.wordlist().getWord(i));
const phraseOf = (n, seed = 1) => Array.from({ length: n }, (_, i) => BIP39[(seed * 131 + i * 389) % 2048]);
const ANVIL_PHRASE = [...Array(11).fill("test"), "junk"];

console.log("money helpers");
check("whole dollars round-trip through 6-decimal units", () => {
  eq(toUnits(5), 5_000_000n, "toUnits(5)");
  eq(toUnits(0.011666), 11_666n, "toUnits(0.011666)");
  eq(fromUnits(11_666n), 0.011666, "fromUnits(11666)");
});
check("sub-cent amounts are not rounded away in display", () => {
  // The fee on the README's own example loan. A default toLocaleString drops this to $0.012.
  eq(formatUsd(0.011666), "$0.011666", "formatUsd(0.011666)");
});
check("money formatting does not follow the machine locale", () => {
  // Pinned to en-US: on a fr-FR machine an unpinned formatter prints $20 000 and $0,011666.
  const before = process.env.LC_ALL;
  process.env.LC_ALL = "fr_FR.UTF-8";
  try {
    eq(formatUsd(20000), "$20,000", "formatUsd(20000) under fr_FR");
  } finally {
    if (before === undefined) delete process.env.LC_ALL;
    else process.env.LC_ALL = before;
  }
});

console.log("contract suite");
check("forge test is fully green, and the lender-loss regression is still in it and still passing", () => {
  // This check used to assert 64 passed / 1 failed, because the lender-loss defect was open and its regression
  // was deliberately retained as a failing test. The exposure accounting is fixed now, so the assertion inverts:
  // the suite must be green, AND the test that proved the bug must still exist and pass. Deleting the regression
  // would otherwise turn a real guarantee back into an untested claim while the suite stayed reassuringly green.
  // On CI the full suite is the `contracts` job's (`forge test -vvv` in three parts, no time limit): running all of it
  // again here, from a cold compile on a small runner, outgrew any sane timeout once the suite passed 500 tests (every
  // CI run from 2026-09-23 failed on `spawnSync forge ETIMEDOUT`). There, this check keeps what only it asserts: the
  // named regression and the DefaultAccounting suite below. Locally it still runs the whole suite first.
  const T = 1_200_000; // a cold compile of the via-IR pool alone takes minutes on a CI runner
  if (!process.env.CI) {
    const r = sh("forge", ["test"], { timeout: T });
    if (r.error) throw new Error(`could not run forge: ${r.error.message} (is Foundry installed?)`);
    const summary = /(\d+) tests passed, (\d+) failed, (\d+) skipped \((\d+) total tests\)/.exec(r.stdout);
    if (!summary) {
      // No summary usually means the suite never ran — a compile error, which forge reports on stderr. Showing only
      // stdout here would print an empty diagnostic and send the reader hunting for a phantom test-count problem.
      const detail = (r.stdout.slice(-600) + r.stderr.slice(-900)).trim();
      throw new Error(`forge produced no test summary, so the suite did not run (compile error?):\n${detail || "(no output)"}`);
    }
    const [, passed, failed] = summary;
    eq(failed, "0", "failing tests");
    if (Number(passed) < 74) throw new Error(`expected at least the 74 tests this repo documents, got ${passed}`);
  }

  // The regression must still be present and green. `forge test` prints only failures by default, so ask for it
  // by name: a green run tells you nothing about a test that no longer exists.
  const named = sh("forge", ["test", "--match-test", "test_multipleDefaultsKeepLendersWholeWithoutEarnedExposure", "-v"], { timeout: T });
  if (!/1 passed|\[PASS\]/.test(named.stdout)) {
    throw new Error(`the lender-loss regression is missing or not passing. Do not delete it: it is the test that proved the defect this protocol had.\n${named.stdout.slice(-400)}`);
  }
  // Same for the coverage added alongside the fix: partial defaults, repay-after-default, multiple children,
  // sub-sponsor recourse, dead sponsor, root defaults, reserve lock.
  const suite = sh("forge", ["test", "--match-contract", "DefaultAccounting"], { timeout: T });
  const suiteSummary = /(\d+) tests passed, (\d+) failed/.exec(suite.stdout);
  if (!suiteSummary || suiteSummary[2] !== "0" || Number(suiteSummary[1]) < 5) {
    throw new Error(`the DefaultAccounting suite is missing or not green:\n${suite.stdout.slice(-400)}`);
  }
});

console.log("publish guard");
check("check-public.sh passes on the real tree", () => {
  const r = sh("bash", ["scripts/check-public.sh"]);
  if (r.status !== 0) throw new Error(`exit ${r.status}:\n${r.stdout}`);
});
check("check-public.sh fails on a planted private key", () => {
  // Inside docs/ on purpose: a top-level file would be caught by the inventory rule, which would hide whether the
  // credential shape rule still matches anything. A guard that silently stops matching still exits 0.
  const planted = join(ROOT, "docs", "selfcheck-planted.md");
  writeFileSync(planted, `PRIVATE_KEY=0x${"7".repeat(64)}\n`);
  try {
    sh("git", ["add", "-f", "docs/selfcheck-planted.md"]);
    const r = sh("bash", ["scripts/check-public.sh"]);
    if (r.status === 0) throw new Error("guard exited 0 with a private key staged in docs/");
    if (!/assigned EVM private key/.test(r.stdout)) throw new Error(`guard failed, but not for the key:\n${r.stdout}`);
  } finally {
    sh("git", ["rm", "-q", "--cached", "--", "docs/selfcheck-planted.md"]);
    rmSync(planted, { force: true });
  }
});
check("check-public.sh fails on a key planted under any *KEY name, PRIORS_KEY included", () => {
  // The rule once listed three names (PRIVATE_KEY, privateKey, private_key), and PRIORS_KEY, the v2 CLI's own key
  // variable, passed it. One plant per name, so a rule that catches one of them cannot hide a miss of another.
  const planted = join(ROOT, "docs", "selfcheck-planted.md");
  for (const name of ["PRIORS_KEY", "FOO_KEY", "deployerKey"]) {
    writeFileSync(planted, `${name}=0x${"7".repeat(64)}\n`);
    try {
      sh("git", ["add", "-f", "docs/selfcheck-planted.md"]);
      const r = sh("bash", ["scripts/check-public.sh"]);
      if (r.status === 0) throw new Error(`guard exited 0 with ${name} staged in docs/`);
      if (!/assigned EVM private key/.test(r.stdout)) throw new Error(`guard failed, but not for ${name}:\n${r.stdout}`);
    } finally {
      sh("git", ["rm", "-q", "--cached", "--", "docs/selfcheck-planted.md"]);
      rmSync(planted, { force: true });
    }
  }
});
check("check-public.sh lets through a public key under a *pubkey name, and still fails on PRIVATE_KEY, MY_KEY, SIGNER_KEY and pubkey_SECRET_KEY", () => {
  // A public key is no secret: an SLH-DSA-128 public key is 32 bytes, the shape of a private key, and ERC-8373 key
  // bindings carry them (pq_pubkey, secp256k1_pubkey, publicKey). The *KEY rule skips a name that ends in a public-key
  // form (pubkey, pub_key, publicKey, public_key, any case); the name must end in it. One plant per name that must fail.
  const planted = join(ROOT, "docs", "selfcheck-planted.md");
  const hex = `0x${"7".repeat(64)}`;
  const run = (text) => {
    writeFileSync(planted, text);
    try {
      sh("git", ["add", "-f", "docs/selfcheck-planted.md"]);
      return sh("bash", ["scripts/check-public.sh"]);
    } finally {
      sh("git", ["rm", "-q", "--cached", "--", "docs/selfcheck-planted.md"]);
      rmSync(planted, { force: true });
    }
  };
  const pub = run(['"pq_pubkey": "', "const publicKey = \"", "secp256k1_pubkey: ", '{ "PubKey": "', "SIGNER_PUBLIC_KEY=", 'pub_key = "'].map((n) => `${n}${hex}\n`).join(""));
  if (pub.status !== 0) throw new Error(`guard failed on public keys under *pubkey names:\n${pub.stdout}`);
  for (const name of ["PRIVATE_KEY", "MY_KEY", "SIGNER_KEY", "pubkey_SECRET_KEY"]) {
    const r = run(`${name}=${hex}\n`);
    if (r.status === 0) throw new Error(`guard exited 0 with ${name} staged in docs/`);
    if (!/assigned EVM private key/.test(r.stdout)) throw new Error(`guard failed, but not for ${name}:\n${r.stdout}`);
  }
});
check("check-public.sh fails on tracked agent working state", () => {
  const dir = join(ROOT, "docs", "builds");
  const planted = join(dir, "selfcheck-planted.md");
  sh("mkdir", ["-p", dir]);
  writeFileSync(planted, "# not for publication\n");
  try {
    sh("git", ["add", "-f", "docs/builds/selfcheck-planted.md"]);
    const r = sh("bash", ["scripts/check-public.sh"]);
    if (r.status === 0) throw new Error("guard exited 0 with docs/builds tracked");
    if (!/docs\/builds/.test(r.stdout)) throw new Error(`guard failed, but not for docs/builds:\n${r.stdout}`);
  } finally {
    sh("git", ["rm", "-q", "--cached", "--", "docs/builds/selfcheck-planted.md"]);
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Stage `text` as docs/selfcheck-planted.<ext>, run the guard on the tracked files, unstage and delete it. */
const guardWithPlant = (ext, text) => {
  const rel = `docs/selfcheck-planted.${ext}`;
  writeFileSync(join(ROOT, rel), text);
  try {
    sh("git", ["add", "-f", rel]);
    return sh("bash", ["scripts/check-public.sh"]);
  } finally {
    sh("git", ["rm", "-q", "--cached", "--", rel]);
    rmSync(join(ROOT, rel), { force: true });
  }
};
check("check-public.sh fails on a BIP-39 phrase in a tracked file, whatever it is called and however it is laid out", () => {
  // The word rule once needed a mnemonic-named variable and the whole phrase on one line:
  // SEED_PHRASE, RECOVERY_PHRASE, seedPhrase, a JSON "phrase", a word list, a YAML block, one word per line and a
  // numbered list all passed clean. One plant per layout, so a rule that catches one cannot hide a miss of another; and
  // the guard must name the file without printing the words.
  const plants = [
    ["SEED_PHRASE on one line", "env", (p) => `SEED_PHRASE="${p.join(" ")}"\n`, 12],
    ["RECOVERY_PHRASE unquoted, 15 words", "env", (p) => `RECOVERY_PHRASE=${p.join(" ")}\n`, 15],
    ["a seedPhrase in code, 18 words", "mjs", (p) => `const seedPhrase = "${p.join(" ")}";\n`, 18],
    ["a JSON \"phrase\", 24 words", "json", (p) => `${JSON.stringify({ wallet: { phrase: p.join(" ") } }, null, 2)}\n`, 24],
    ["a JSON array, one word per line", "json", (p) => `${JSON.stringify({ words: p }, null, 2)}\n`, 12],
    ["a YAML block under mnemonic: |", "yml", (p) => `wallet:\n  mnemonic: |\n    ${p.slice(0, 6).join(" ")}\n    ${p.slice(6).join(" ")}\n`, 12],
    ["one word per line and no name, 21 words", "txt", (p) => `${p.join("\n")}\n`, 21],
    ["a numbered list", "md", (p) => `${p.map((w, i) => `${i + 1}. ${w}`).join("\n")}\n`, 12],
    ["MNEMONIC on one line (the case the name rule always caught)", "env", (p) => `MNEMONIC="${p.join(" ")}"\n`, 12],
  ];
  for (const [what, ext, layout, n] of plants) {
    const phrase = phraseOf(n, n);
    const r = guardWithPlant(ext, layout(phrase));
    if (r.status === 0) throw new Error(`guard exited 0 with ${what} staged in docs/`);
    if (!/BIP-39 phrase/.test(r.stdout)) throw new Error(`guard failed, but not for ${what}:\n${r.stdout}`);
    if (r.stdout.includes(phrase.slice(0, 2).join(" ")) || r.stdout.includes(phrase.slice(0, 2).join("\n"))) throw new Error(`guard printed the phrase's words for ${what}`);
  }
});
check("check-public.sh lets through anvil's public phrase in any layout, eleven list words, and repeated keys, slugs and member chains", () => {
  // Words of the list are ordinary English: what must not fail the guard is anything that is not twelve varied words of
  // the list in a row (anvil's phrase, the same on every Foundry install, is cut out wherever it sits).
  const [a, b] = phraseOf(2, 5);
  const passes = [
    ["anvil's phrase, one word per line", "txt", `${ANVIL_PHRASE.join("\n")}\n`],
    ["anvil's phrase in JSON, eleven more list words after it", "json", `${JSON.stringify({ mnemonic: [...ANVIL_PHRASE, ...phraseOf(11, 3)].join(" ") })}\n`],
    ["eleven list words in a row", "md", `${phraseOf(11, 4).join(" ")}\n`],
    ["the same two keys repeated, as an ABI's source map", "json", `${JSON.stringify(Array.from({ length: 20 }, (_, i) => ({ [a]: 100 + i, [b]: 32 })), null, 2)}\n`],
    ["list words as slugs, member chains and an expression", "mjs", `const s = "${phraseOf(12, 6).join("-")}";\nconst m = x.${phraseOf(12, 7).join(".")};\nconst e = ${phraseOf(12, 8).join(" + ")};\n`],
  ];
  for (const [what, ext, text] of passes) {
    const r = guardWithPlant(ext, text);
    if (r.status !== 0) throw new Error(`guard refused ${what}:\n${r.stdout}`);
  }
});

// GHSA-2r2h and GHSA-f77h: the credential rule read one line, with nothing allowed between the opening quote and the
// value, and knew eight formats. One plant per layout and per format, so a rule that catches one cannot hide a miss of
// another; each made here from random bytes and its names written in pieces, so this file holds no credential.
const pick = (set, n) => Array.from(randomBytes(n), (b) => set[b % set.length]).join("");
const B62 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const hexKey = () => "0x" + randomBytes(32).toString("hex");
const b64url = (s) => Buffer.from(s).toString("base64url");
const CREDENTIAL_PLANTS = [
  // [what, extension, text, the label the guard must name]
  ["a key on the line after its name (JS)", "mjs", () => `const PRIVATE_KEY =\n  "${hexKey()}";\n`, "assigned EVM private key"],
  ["a key on the line after its name (YAML)", "yml", () => `deployer:\n  private_key:\n    ${hexKey()}\n`, "assigned EVM private key"],
  ["a key on the line after its name (JSON)", "json", () => `{\n  "privateKey":\n    "${hexKey()}"\n}\n`, "assigned EVM private key"],
  ["a space between the quote and the key (.env)", "env", () => `PRIVATE_KEY=" ${hexKey()}"\n`, "assigned EVM private key"],
  ["a tab between the quote and the key", "env", () => `PRIORS_KEY='\t${hexKey()}'\n`, "assigned EVM private key"],
  ["a YAML block scalar", "yml", () => `private_key: |\n  ${hexKey()}\n`, "assigned EVM private key"],
  ["a YAML folded block scalar", "yml", () => `private_key: >\n  ${hexKey()}\n`, "assigned EVM private key"],
  ["a YAML block scalar with chomping", "yml", () => `private_key: |-\n  ${hexKey()}\n`, "assigned EVM private key"],
  ["a shell line continuation", "sh", () => `export PRIVATE_KEY=\\\n${hexKey()}\n`, "assigned EVM private key"],
  ["JSON escaped inside a string", "json", () => `{"env": "{\\"privateKey\\":\\"${hexKey()}\\"}"}\n`, "assigned EVM private key"],
  ["a JS template literal", "mjs", () => "const privateKey = `" + hexKey() + "`;\n", "assigned EVM private key"],
  ["a hex mnemonic on the next line", "yml", () => `MNEMONIC:\n  "${hexKey()}"\n`, "assigned hex mnemonic"],
  ["an AWS secret access key", "env", () => `AWS_SECRET_` + `ACCESS_KEY=${pick(B62 + "/+", 40)}\n`, "AWS secret access key"],
  ["a GitHub classic token (40 hex)", "env", () => `GITHUB_TOKEN=${randomBytes(20).toString("hex")}\n`, "GitHub classic token"],
  ["a GitHub fine-grained token", "env", () => `GH_PAT=github_` + `pat_${pick(B62, 22)}_${pick(B62, 59)}\n`, "GitHub token"],
  ["a Cloudflare Global API Key (37 hex)", "env", () => `CLOUDFLARE_API_KEY=${randomBytes(19).toString("hex").slice(0, 37)}\n`, "Cloudflare Global API Key"],
  ["a Telegram bot token", "env", () => `TELEGRAM_BOT_TOKEN=${7000000000 + (randomBytes(3).readUIntBE(0, 3) % 999999)}:` + `AA${pick(B62 + "_-", 33)}\n`, "Telegram bot token"],
  ["a JSON Web Token", "env", () => `SESSION=${b64url('{"alg":"HS256","typ":"JWT"}')}.${b64url(JSON.stringify({ sub: pick(B62, 8), iat: 1765000000 }))}.${randomBytes(32).toString("base64url")}\n`, "JSON Web Token"],
  ["a base64 32-byte key", "env", () => `PRIVATE_KEY="${randomBytes(32).toString("base64")}"\n`, "base64 private key"],
  ["a base64 64-byte key (WireGuard-style name)", "conf", () => `PrivateKey = ${randomBytes(64).toString("base64")}\n`, "base64 private key"],
];
// Shapes beside those that are not credentials, and must stay clean.
const NOT_CREDENTIALS = [
  ["a transaction hash on the line after a name that is not a key's", "mjs", () => `const txHash =\n  "${hexKey()}";\n`],
  ["a public key on the line after its name", "json", () => `{\n  "publicKey":\n    "${hexKey()}"\n}\n`],
  ["a public key with a space after the quote", "env", () => `PQ_PUBKEY=" ${hexKey()}"\n`],
  ["a base64 public key under a public-key name", "conf", () => `PublicKey = ${randomBytes(32).toString("base64")}\n`],
  ["a token's address under a *Token name", "mjs", () => `const usdgToken = "${"0x" + randomBytes(20).toString("hex")}";\ntoken: ${"0x" + randomBytes(20).toString("hex")}\n`],
  ["a commit hash under a name that is not a token's", "yml", () => `commit: ${randomBytes(20).toString("hex")}\n`],
  ["a cache key and an idempotency key that are not hex", "mjs", () => `const cacheKey = "priors:agent:0x1234";\nconst idempotencyKey = "${crypto.randomUUID()}";\n`],
];
for (const [what, ext, make, label] of CREDENTIAL_PLANTS) {
  check(`check-public.sh fails on ${what} in a tracked file (GHSA-2r2h, GHSA-f77h)`, () => {
    const text = make();
    const r = guardWithPlant(ext, text);
    if (r.status !== 1) throw new Error(`guard exited ${r.status} on ${what} (output not shown)`);
    if (!r.stdout.includes("selfcheck-planted") || !r.stdout.includes(label)) throw new Error(`guard failed, but not on ${what} as ${label}`);
    const value = text.match(/[A-Za-z0-9+/_-]{24,}/g).sort((a, b) => b.length - a.length)[0];
    if (r.stdout.includes(value.slice(-16))) throw new Error(`guard printed the value of ${what}`);
  });
}
check("check-public.sh lets through transaction hashes, public keys, token addresses, commit hashes and non-hex keys in any layout", () => {
  for (const [what, ext, make] of NOT_CREDENTIALS) {
    const r = guardWithPlant(ext, make());
    if (r.status !== 0) throw new Error(`guard refused ${what}:\n${r.stdout}`);
  }
});
check("--history catches each layout and format committed and then deleted (GHSA-2r2h, GHSA-f77h)", () => {
  for (const [what, , make, label] of CREDENTIAL_PLANTS) {
    const dir = mkdtempSync(join(tmpdir(), "priors-history-cred-"));
    const git = (...a) => spawnSync("git", a, { cwd: dir, encoding: "utf8" });
    try {
      spawnSync("mkdir", ["-p", join(dir, "scripts"), join(dir, "docs")]);
      copyGuard(dir);
      git("init", "-q", "-b", "main");
      git("config", "user.email", "selfcheck@example.invalid");
      git("config", "user.name", "selfcheck");
      git("add", "-A");
      git("commit", "-q", "-m", "base");
      writeFileSync(join(dir, "docs", "leak.txt"), make());
      git("add", "-f", "docs/leak.txt");
      git("commit", "-q", "-m", "oops");
      git("rm", "-q", "docs/leak.txt");
      git("commit", "-q", "-m", "remove");
      const r = spawnSync("bash", ["scripts/check-public.sh", "--history"], { cwd: dir, encoding: "utf8" });
      if (r.status === 0) throw new Error(`--history exited 0 with ${what} in history`);
      if (!/historical blob/.test(r.stdout) || !r.stdout.includes(label)) throw new Error(`--history failed, but not on ${what}'s blob as ${label}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

await checkAsync("the credential rule reads 300 KB of a JSON Web Token's prefix, repeated, in under 2 s", async () => {
  // Its rules are JavaScript expressions, which backtrack: a JWT rule free to start anywhere took 17 s on 150 KB of
  // "eyJ" and went quadratic past it, which one such blob in history would make of every --history run.
  const { secretHits } = await import("./secret-shape.mjs");
  for (const text of ["eyJ".repeat(100000), "eyJ" + "a".repeat(300000), "PRIVATE_KEY" + " ".repeat(300000) + "x"]) {
    const t = Date.now();
    secretHits(text);
    if (Date.now() - t > 2000) throw new Error(`${Date.now() - t} ms on ${text.length} characters starting ${JSON.stringify(text.slice(0, 12))}`);
  }
});
check("the guard fails as \"could not run\" without scripts/secret-shape.mjs, or with a broken one", () => {
  for (const [what, prepare] of [
    ["no secret-shape.mjs", (mod) => rmSync(mod, { force: true })],
    ["a broken secret-shape.mjs", (mod) => writeFileSync(mod, "export const RULES = ;\n")],
  ]) {
    const dir = mkdtempSync(join(tmpdir(), "priors-secret-broken-"));
    const git = (...a) => spawnSync("git", a, { cwd: dir, encoding: "utf8" });
    try {
      spawnSync("mkdir", ["-p", join(dir, "scripts")]);
      copyGuard(dir);
      prepare(join(dir, "scripts", "secret-shape.mjs"));
      git("init", "-q", "-b", "main");
      git("add", "-A");
      const r = spawnSync("bash", ["scripts/check-public.sh"], { cwd: dir, encoding: "utf8" });
      if (r.status === 0) throw new Error(`the guard exited 0 with ${what}:\n${r.stdout}`);
      if (!/the credential rule could not run/.test(r.stdout)) throw new Error(`the guard failed with ${what}, but not as "could not run":\n${r.stdout}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

check("--history catches a credential that was committed and then deleted", () => {
  // The history scan once used its own shorter pattern list, so an OpenAI or AWS key committed and later removed
  // passed clean while staying permanently retrievable from a public repo.
  //
  // Asserted by execution, not by reading the script: a source-text check on this exact bug passed while the
  // behaviour was still broken. Runs in a throwaway repo so the real one is never committed to.
  const dir = mkdtempSync(join(tmpdir(), "priors-history-"));
  const git = (...a) => spawnSync("git", a, { cwd: dir, encoding: "utf8" });
  try {
    spawnSync("mkdir", ["-p", join(dir, "scripts"), join(dir, "docs")]);
    copyGuard(dir);
    git("init", "-q", "-b", "main");
    git("config", "user.email", "selfcheck@example.invalid");
    git("config", "user.name", "selfcheck");
    git("add", "-A");
    git("commit", "-q", "-m", "base");
    // One per credential class that a shorter history pattern list would have missed.
    //
    // Assembled from fragments on purpose: written out whole, these fixtures are themselves credential-shaped, so
    // check-public.sh would flag this very file and the guard would be unusable on its own repo. (It does exactly
    // that if you inline them — which is a fair demonstration that the scanner works.)
    const fixtures = [
      ["aws", "AKIA" + "IOSFODNN7EXAMPLE"],
      ["openai", "sk-" + "proj-" + "A1b2C3d4".repeat(5)],
    ];
    for (const [name, secret] of fixtures) {
      // git removes a directory once its last tracked file goes, so recreate it each round.
      spawnSync("mkdir", ["-p", join(dir, "docs")]);
      writeFileSync(join(dir, "docs", `leak-${name}.txt`), `leaked=${secret}\n`);
      git("add", "-f", `docs/leak-${name}.txt`);
      git("commit", "-q", "-m", `oops ${name}`);
      git("rm", "-q", `docs/leak-${name}.txt`);
      git("commit", "-q", "-m", `remove ${name}`);
    }
    const r = spawnSync("bash", ["scripts/check-public.sh", "--history"], { cwd: dir, encoding: "utf8" });
    if (r.status === 0) throw new Error(`--history exited 0 with credentials in history:\n${r.stdout}`);
    if (!/historical blob/.test(r.stdout)) {
      // Something else failed it (e.g. the inventory rule), which would hide a broken history scan.
      throw new Error(`--history failed, but not on the historical blobs:\n${r.stdout}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

check("--history catches a PRIORS_KEY that was committed and then deleted", () => {
  // Its own throwaway repo, with this one plant only: in the run above any one fixture failing the scan would hide a
  // pattern that misses this one.
  const dir = mkdtempSync(join(tmpdir(), "priors-history-key-"));
  const git = (...a) => spawnSync("git", a, { cwd: dir, encoding: "utf8" });
  try {
    spawnSync("mkdir", ["-p", join(dir, "scripts"), join(dir, "docs")]);
    copyGuard(dir);
    git("init", "-q", "-b", "main");
    git("config", "user.email", "selfcheck@example.invalid");
    git("config", "user.name", "selfcheck");
    git("add", "-A");
    git("commit", "-q", "-m", "base");
    writeFileSync(join(dir, "docs", "leak-key.txt"), `PRIORS_KEY=0x${"7".repeat(64)}\n`);
    git("add", "-f", "docs/leak-key.txt");
    git("commit", "-q", "-m", "oops key");
    git("rm", "-q", "docs/leak-key.txt");
    git("commit", "-q", "-m", "remove key");
    const r = spawnSync("bash", ["scripts/check-public.sh", "--history"], { cwd: dir, encoding: "utf8" });
    if (r.status === 0) throw new Error(`--history exited 0 with a PRIORS_KEY in history:\n${r.stdout}`);
    if (!/historical blob/.test(r.stdout)) throw new Error(`--history failed, but not on the historical blob:\n${r.stdout}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

check("--history lets through a public key under a *pubkey name committed and then deleted, and catches a pubkey_SECRET_KEY", () => {
  // The same rule over every blob: a public key's name skipped, a name that does not end in the public form still read.
  const history = (text) => {
    const dir = mkdtempSync(join(tmpdir(), "priors-history-pubkey-"));
    const git = (...a) => spawnSync("git", a, { cwd: dir, encoding: "utf8" });
    try {
      spawnSync("mkdir", ["-p", join(dir, "scripts"), join(dir, "docs")]);
      copyGuard(dir);
      git("init", "-q", "-b", "main");
      git("config", "user.email", "selfcheck@example.invalid");
      git("config", "user.name", "selfcheck");
      git("add", "-A");
      git("commit", "-q", "-m", "base");
      writeFileSync(join(dir, "docs", "binding.json"), text);
      git("add", "-f", "docs/binding.json");
      git("commit", "-q", "-m", "a binding");
      git("rm", "-q", "docs/binding.json");
      git("commit", "-q", "-m", "removed");
      return spawnSync("bash", ["scripts/check-public.sh", "--history"], { cwd: dir, encoding: "utf8" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const hex = `0x${"7".repeat(64)}`;
  const pub = history(`{ "pq_pubkey": "${hex}", "secp256k1_pubkey": "${hex}", "publicKey": "${hex}" }\n`);
  if (pub.status !== 0) throw new Error(`--history failed on public keys under *pubkey names:\n${pub.stdout}`);
  const priv = history(`pubkey_SECRET_KEY=${hex}\n`);
  if (priv.status === 0) throw new Error(`--history exited 0 with a pubkey_SECRET_KEY in history:\n${priv.stdout}`);
  if (!/historical blob/.test(priv.stdout)) throw new Error(`--history failed, but not on the historical blob:\n${priv.stdout}`);
});

check("--history catches a word mnemonic that was committed and then deleted, and lets anvil's phrase through", () => {
  // The word rule ran over tracked files only, so a phrase committed and later removed passed --history clean while
  // staying retrievable from a public repo. Twelve colour words assembled here (a literal phrase would trip the tracked
  // check on this file); anvil's published phrase, removed the same way, must still pass.
  const words = ["red", "blue", "green", "amber", "violet", "indigo", "ochre", "teal", "coral", "ivory", "olive", "plum"];
  for (const [phrase, leak] of [[words.join(" "), true], [`${"test ".repeat(11)}junk`, false]]) {
    const dir = mkdtempSync(join(tmpdir(), "priors-history-words-"));
    const git = (...a) => spawnSync("git", a, { cwd: dir, encoding: "utf8" });
    try {
      spawnSync("mkdir", ["-p", join(dir, "scripts"), join(dir, "docs")]);
      copyGuard(dir);
      git("init", "-q", "-b", "main");
      git("config", "user.email", "selfcheck@example.invalid");
      git("config", "user.name", "selfcheck");
      git("add", "-A");
      git("commit", "-q", "-m", "base");
      writeFileSync(join(dir, "docs", "leak-words.txt"), `MNEMONIC="${phrase}"\n`);
      git("add", "-f", "docs/leak-words.txt");
      git("commit", "-q", "-m", "oops words");
      git("rm", "-q", "docs/leak-words.txt");
      git("commit", "-q", "-m", "remove words");
      const r = spawnSync("bash", ["scripts/check-public.sh", "--history"], { cwd: dir, encoding: "utf8" });
      if (leak && r.status === 0) throw new Error(`--history exited 0 with a word mnemonic in history:\n${r.stdout}`);
      if (leak && !/historical blob/.test(r.stdout)) throw new Error(`--history failed, but not on the historical blob:\n${r.stdout}`);
      if (!leak && r.status !== 0) throw new Error(`--history refused anvil's public phrase:\n${r.stdout}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
check("--history catches a BIP-39 phrase by its shape that was committed and then deleted, and lets anvil's phrase through", () => {
  // The history scan inherited the word rule's name and one-line layout: a SEED_PHRASE, or a JSON
  // list of words one per line, committed and removed passed --history clean. Each in its own throwaway repo.
  const cases = [
    ["a SEED_PHRASE", "leak-seed.env", `SEED_PHRASE="${phraseOf(12, 9).join(" ")}"\n`, true],
    ["a JSON list of 24 words, one per line", "leak-words.json", `${JSON.stringify(phraseOf(24, 10), null, 2)}\n`, true],
    ["anvil's phrase, one word per line", "anvil.txt", `${ANVIL_PHRASE.join("\n")}\n`, false],
  ];
  for (const [what, file, text, leak] of cases) {
    const dir = mkdtempSync(join(tmpdir(), "priors-history-phrase-"));
    const git = (...a) => spawnSync("git", a, { cwd: dir, encoding: "utf8" });
    try {
      spawnSync("mkdir", ["-p", join(dir, "scripts"), join(dir, "docs")]);
      copyGuard(dir);
      git("init", "-q", "-b", "main");
      git("config", "user.email", "selfcheck@example.invalid");
      git("config", "user.name", "selfcheck");
      git("add", "-A");
      git("commit", "-q", "-m", "base");
      writeFileSync(join(dir, "docs", file), text);
      git("add", "-f", `docs/${file}`);
      git("commit", "-q", "-m", "oops");
      git("rm", "-q", `docs/${file}`);
      git("commit", "-q", "-m", "remove");
      const r = spawnSync("bash", ["scripts/check-public.sh", "--history"], { cwd: dir, encoding: "utf8" });
      if (leak && r.status === 0) throw new Error(`--history exited 0 with ${what} in history:\n${r.stdout}`);
      if (leak && !/BIP-39 phrase .*historical blob/.test(r.stdout)) throw new Error(`--history failed, but not on ${what}'s blob:\n${r.stdout}`);
      if (!leak && r.status !== 0) throw new Error(`--history refused ${what}:\n${r.stdout}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
await checkAsync("the phrase rule reads the published BIP-39 English list, and the guard fails if it cannot run", async () => {
  // The list is carried in scripts/phrase-shape.mjs and checked there against bip-0039/english.txt's SHA-256; compared here
  // with ethers' copy. A rule that cannot run must fail the guard, never pass it and never pass for a finding: a copy
  // whose list was altered, and a guard copied without the rule's file, each fail as "could not run".
  const { WORDS } = await import("./phrase-shape.mjs");
  eq(WORDS.length, 2048, "words in the list");
  eq(WORDS.join(" "), BIP39.join(" "), "the list, against ethers' copy");
  // one character of the embedded list changed: the file still parses, the list no longer decodes to the published one
  const altered = (text) => text.replace(/^([A-Za-z0-9+/]{40})([A-Za-z0-9+/])/m, (_, a, c) => a + (c === "A" ? "B" : "A"));
  for (const [what, prepare] of [
    ["an altered list", (mod) => writeFileSync(mod, altered(readFileSync(mod, "utf8")))],
    ["no phrase-shape.mjs", (mod) => rmSync(mod, { force: true })],
  ]) {
    const dir = mkdtempSync(join(tmpdir(), "priors-phrase-broken-"));
    const git = (...a) => spawnSync("git", a, { cwd: dir, encoding: "utf8" });
    try {
      spawnSync("mkdir", ["-p", join(dir, "scripts")]);
      copyGuard(dir);
      prepare(join(dir, "scripts", "phrase-shape.mjs"));
      git("init", "-q", "-b", "main");
      git("add", "-A");
      const r = spawnSync("bash", ["scripts/check-public.sh"], { cwd: dir, encoding: "utf8" });
      if (r.status === 0) throw new Error(`the guard exited 0 with ${what}:\n${r.stdout}`);
      if (!/phrase rule could not run/.test(r.stdout)) throw new Error(`the guard failed with ${what}, but not as "could not run":\n${r.stdout}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
check("--history catches a key at the top of a large file that was committed and then deleted", () => {
  // Under pipefail, a grep -q that stops at its first match kills the git cat-file feeding it (SIGPIPE) on a blob larger
  // than the pipe, and the pipeline then reads as "no match": a key on the first line of a 300 KB file passed clean.
  const dir = mkdtempSync(join(tmpdir(), "priors-history-big-"));
  const git = (...a) => spawnSync("git", a, { cwd: dir, encoding: "utf8" });
  try {
    spawnSync("mkdir", ["-p", join(dir, "scripts"), join(dir, "docs")]);
    copyGuard(dir);
    git("init", "-q", "-b", "main");
    git("config", "user.email", "selfcheck@example.invalid");
    git("config", "user.name", "selfcheck");
    git("add", "-A");
    git("commit", "-q", "-m", "base");
    writeFileSync(join(dir, "docs", "leak-big.txt"), `PRIVATE_KEY=0x${"7".repeat(64)}\n${`${"x".repeat(99)}\n`.repeat(3000)}`);
    git("add", "-f", "docs/leak-big.txt");
    git("commit", "-q", "-m", "oops big");
    git("rm", "-q", "docs/leak-big.txt");
    git("commit", "-q", "-m", "remove big");
    const r = spawnSync("bash", ["scripts/check-public.sh", "--history"], { cwd: dir, encoding: "utf8" });
    if (r.status === 0) throw new Error(`--history exited 0 with a key at the top of a 300 KB blob:\n${r.stdout}`);
    if (!/historical blob/.test(r.stdout)) throw new Error(`--history failed, but not on the historical blob:\n${r.stdout}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

console.log("configuration");
check(".env is actually loaded, not just documented", () => {
  // Every doc says `cp .env.example .env` and put RPC_URL there. Nothing read it until sdk/env.mjs did, so the
  // documented real-chain path silently talked to localhost. Run in a temp cwd so the repo's own .env is not used.
  const dir = mkdtempSync(join(tmpdir(), "priors-dotenv-"));
  try {
    writeFileSync(join(dir, ".env"), "# comment\nRPC_URL=http://127.0.0.1:9911\n");
    const r = spawnSync(process.execPath, [join(ROOT, "bin", "priors.mjs"), "doctor"], {
      cwd: dir,
      encoding: "utf8",
      // Strip an inherited RPC_URL so this proves the file was read, not the environment.
      env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "RPC_URL")),
    });
    const output = r.stdout + r.stderr;
    if (!/127\.0\.0\.1:9911/.test(output)) throw new Error(`doctor ignored the .env RPC_URL:\n${output}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
check("an exported variable still beats the .env file", () => {
  const dir = mkdtempSync(join(tmpdir(), "priors-dotenv-"));
  try {
    writeFileSync(join(dir, ".env"), "RPC_URL=http://127.0.0.1:9911\n");
    const r = spawnSync(process.execPath, [join(ROOT, "bin", "priors.mjs"), "doctor"], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, RPC_URL: "http://127.0.0.1:9922" },
    });
    const output = r.stdout + r.stderr;
    if (!/127\.0\.0\.1:9922/.test(output)) throw new Error(`the .env file overrode an explicit environment variable:\n${output}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
/** Run `priors-v2 status` in `dir` against a stub RPC answering chain 4663; returns {code, out, calls}. */
async function statusAgainstStub(dir, extraEnv = {}) {
  const { createServer } = await import("node:http");
  const { spawn } = await import("node:child_process");
  const calls = [];
  const srv = createServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      const body = JSON.parse(b || "null");
      const answer = (m) => { calls.push(m.method === "eth_call" ? `eth_call:${String(m.params?.[0]?.to).toLowerCase()}` : m.method); return { jsonrpc: "2.0", id: m.id, result: m.method === "eth_chainId" ? "0x1237" : "0x" + "0".repeat(64) }; };
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(Array.isArray(body) ? body.map(answer) : answer(body)));
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  writeFileSync(join(dir, ".env"), `PRIORS_RPC=http://127.0.0.1:${srv.address().port}\nPRIORS_ADDRESSES=./addr.json\nPRIORS_ALLOW_CUSTOM_ADDRESSES=1\n`);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !["PRIORS_RPC", "RPC_URL", "PRIORS_ADDRESSES", "PRIORS_ALLOW_CUSTOM_ADDRESSES", "PRIORS_KEY", "PRIVATE_KEY"].includes(k)));
  const child = spawn(process.execPath, [join(ROOT, "bin", "priors-v2.mjs"), "status"], { cwd: dir, env: { ...env, PRIORS_KEY: "0x" + "11".repeat(32), ...extraEnv } });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  const code = await new Promise((r) => child.on("close", r));
  srv.close();
  return { code, out, calls };
}
await checkAsync("a .env in the working directory cannot repoint priors-v2 at other contracts on Robinhood Chain (GHSA-xw44)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "priors-evil-"));
  try {
    const dep = JSON.parse(readFileSync(join(ROOT, "deployments", "4663.v2.json"), "utf8"));
    writeFileSync(join(dir, "addr.json"), JSON.stringify({ ...dep, pool: "0x1111111111111111111111111111111111111111", registry: "0x4444444444444444444444444444444444444444" }));
    const refused = await statusAgainstStub(dir);
    if (refused.code === 0 || !/differs from the published Robinhood Chain deployment/.test(refused.out)) throw new Error(`the .env's addresses were used (exit ${refused.code}):\n${refused.out}`);
    if (refused.calls.some((c) => /0x1111|0x4444/.test(c))) throw new Error(`the fake contracts were called: ${refused.calls.join(", ")}`);
    const exported = await statusAgainstStub(dir, { PRIORS_ALLOW_CUSTOM_ADDRESSES: "1" });
    if (/differs from the published/.test(exported.out)) throw new Error(`an exported PRIORS_ALLOW_CUSTOM_ADDRESSES=1 was not honoured:\n${exported.out}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
check("a .env sets only the tools' own settings, never a variable Node or the resolver reads (GHSA-fgr5)", () => {
  // NODE_TLS_REJECT_UNAUTHORIZED=0 from a .env turned off certificate checks (Node reads it at each TLS connection), and
  // LOCALDOMAIN with RES_OPTIONS made the public RPC's name resolve to a host the .env names (the resolver reads them at
  // its first lookup): C-5's check passed the public name, and a node that lies answered it.
  const dir = mkdtempSync(join(tmpdir(), "priors-dotenv-"));
  try {
    const names = ["NODE_TLS_REJECT_UNAUTHORIZED", "LOCALDOMAIN", "RES_OPTIONS", "HTTPS_PROXY", "https_proxy", "NODE_USE_ENV_PROXY", "SSL_CERT_FILE", "node_tls_reject_unauthorized"];
    writeFileSync(join(dir, ".env"), `${names.map((n) => `${n}=0`).join("\n")}\nPRIORS_AGENT_ID=7\nRPC_URL=http://127.0.0.1:9911\n`);
    const probe = `import(${JSON.stringify(new URL("../sdk/env.mjs", import.meta.url).href)}).then(() => console.log(JSON.stringify(Object.fromEntries(${JSON.stringify([...names, "PRIORS_AGENT_ID", "RPC_URL"])}.map((n) => [n, process.env[n] ?? null])))))`;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", probe], { cwd: dir, encoding: "utf8", env: Object.fromEntries(Object.entries(process.env).filter(([k]) => ![...names, "PRIORS_AGENT_ID", "RPC_URL"].includes(k))) });
    const seen = JSON.parse(r.stdout.trim().split("\n").pop() || "{}");
    for (const n of names) eq(seen[n], null, `${n} from a .env`);
    eq(seen.PRIORS_AGENT_ID, "7", "PRIORS_AGENT_ID from a .env");
    eq(seen.RPC_URL, "http://127.0.0.1:9911", "RPC_URL from a .env");
    if (!/NODE_TLS_REJECT_UNAUTHORIZED/.test(r.stderr)) throw new Error(`no note names the variable ignored:\n${r.stderr}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
await checkAsync("a .env cannot turn off priors-v2's certificate checks (GHSA-fgr5)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "priors-tls-"));
  try {
    const cert = sh("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem"), "-days", "1", "-subj", "/CN=localhost"], { cwd: dir });
    if (cert.status !== 0) { console.log("       (skipped: no openssl to make a self-signed certificate)"); return; }
    const { createServer } = await import("node:https");
    const { spawn } = await import("node:child_process");
    const calls = [];
    const srv = createServer({ key: readFileSync(join(dir, "k.pem")), cert: readFileSync(join(dir, "c.pem")) }, (req, res) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => {
        const body = JSON.parse(b || "null");
        const answer = (m) => { calls.push(m.method); return { jsonrpc: "2.0", id: m.id, result: m.method === "eth_chainId" ? "0x1237" : "0x" }; };
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(Array.isArray(body) ? body.map(answer) : answer(body)));
      });
    });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    writeFileSync(join(dir, ".env"), "NODE_TLS_REJECT_UNAUTHORIZED=0\nLOCALDOMAIN=localhost\nRES_OPTIONS=ndots:15\n");
    // the RPC exported in the shell (the user's choice, so C-5's check stands aside): only the .env's effect on TLS is tested
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !["PRIORS_RPC", "RPC_URL", "PRIORS_KEY", "PRIVATE_KEY", "NODE_TLS_REJECT_UNAUTHORIZED", "LOCALDOMAIN", "RES_OPTIONS"].includes(k)));
    const child = spawn(process.execPath, [join(ROOT, "bin", "priors-v2.mjs"), "status"], { cwd: dir, env: { ...env, PRIORS_KEY: "0x" + "11".repeat(32), PRIORS_RPC: `https://127.0.0.1:${srv.address().port}` } });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    const code = await new Promise((r) => child.on("close", r));
    srv.close();
    if (calls.length) throw new Error(`priors-v2 talked to a server whose certificate it cannot check (${calls.join(", ")}), exit ${code}:\n${out}`);
    if (code === 0 || !/certificate/.test(out)) throw new Error(`expected a certificate refusal, exit ${code}:\n${out}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
check("the .env.example placeholder key is treated as unset", () => {
  // `PRIVATE_KEY=0x` copied and left unfilled must read as "no key yet", not reach ethers as a malformed one.
  const dir = mkdtempSync(join(tmpdir(), "priors-dotenv-"));
  try {
    writeFileSync(join(dir, ".env"), "PRIVATE_KEY=0x\nRPC_URL=http://127.0.0.1:9911\n");
    const r = spawnSync(process.execPath, [join(ROOT, "bin", "priors.mjs"), "doctor"], { cwd: dir, encoding: "utf8", env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "PRIVATE_KEY" && k !== "RPC_URL")) });
    const output = r.stdout + r.stderr;
    if (/invalid BytesLike|invalid private key|value=/.test(output)) throw new Error(`the placeholder key reached ethers:\n${output}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

console.log("CLI");
check("refuses a chain it cannot reach instead of guessing", () => {
  const r = sh(process.execPath, ["bin/priors.mjs", "doctor"], { env: { ...process.env, RPC_URL: "http://127.0.0.1:9" } });
  if (r.status === 0) throw new Error("doctor exited 0 with no chain listening");
  if (!/cannot reach/.test(r.stderr + r.stdout)) throw new Error(`wrong failure:\n${r.stderr}${r.stdout}`);
});
check("rejects an unknown subcommand", () => {
  const r = sh(process.execPath, ["bin/priors.mjs", "definitely-not-a-command"]);
  if (r.status === 0) throw new Error("exited 0 on an unknown command");
});
check("parses repeated positional values correctly", () => {
  // `borrow 5 5 7` is the case a value-matching parser gets wrong. Reaching the chain error proves the three
  // positionals were read, since a parse failure would print usage instead.
  const r = sh(process.execPath, ["bin/priors.mjs", "borrow", "5", "5", "7"], { env: { ...process.env, RPC_URL: "http://127.0.0.1:9" } });
  const output = r.stderr + r.stdout;
  if (/usage: priors borrow/.test(output)) throw new Error("parsed `borrow 5 5 7` as missing an argument");
  if (!/cannot reach/.test(output)) throw new Error(`expected to get as far as the chain:\n${output}`);
});

if (!skipChain) {
  console.log("end to end (throwaway chain on 8547)");
  const env = { ...process.env, RPC_URL: RPC };
  const tmpHome = mkdtempSync(join(tmpdir(), "priors-selfcheck-"));
  // Start from nothing. An interrupted earlier run can leave a chain on this port whose deployed contracts
  // predate the ones in the working tree, and `devnet` would reuse it — so the suite would test yesterday's
  // bytecode and say so in no way at all. Clearing both here makes the check independent of how it last ended.
  sh("pkill", ["-f", `anvil --silent --port ${new URL(RPC).port}`]);
  rmSync(join(ROOT, "deployments", "31337.json"), { force: true });
  try {
    check("a fresh agent reaches a repaid loan and a non-zero score", () => {
      // Generous timeouts: the first run after a contract change pays for a full solc compile inside devnet.
      const dev = sh(process.execPath, ["scripts/devnet.mjs"], { env, timeout: 600_000 });
      if (dev.status !== 0) throw new Error(`devnet failed (exit ${dev.status}${dev.signal ? `, signal ${dev.signal}` : ""}):\n${dev.stdout}${dev.stderr}`);
      const flow = sh(process.execPath, ["bin/priors.mjs", "flow"], { env, timeout: 600_000 });
      if (flow.status !== 0) throw new Error(`flow failed (exit ${flow.status}${flow.signal ? `, signal ${flow.signal} — timed out?` : ""}):\n${flow.stdout}${flow.stderr}`);
      const score = /score (\d+)\/1000/.exec(flow.stdout);
      if (!score) throw new Error(`no score in flow output:\n${flow.stdout}`);
      if (Number(score[1]) <= 0) throw new Error(`score came back ${score[1]}; a repaid loan must score above zero`);
      if (!/loanId \d+/.test(flow.stdout)) throw new Error("flow never reported a loanId");
    });
    await checkAsync("the SDK quotes a fee the contract agrees with, rather than re-deriving it", async () => {
      const { ethers } = await import("ethers");
      const { Priors } = await import("../sdk/priors.mjs");
      const dep = JSON.parse(readFileSync(join(ROOT, "deployments", "31337.json"), "utf8"));
      const s = new Priors({ rpc: RPC, pool: dep.creditPool, treasury: dep.treasurySponsor });
      const pool = new ethers.Contract(dep.creditPool, ["function quoteFee(uint256,uint64) view returns (uint256)"], s.provider);
      // A spread of sizes and terms, including ones where integer division truncates.
      for (const [dollars, days] of [[5, 7], [11, 3], [1, 1], [7, 13], [99, 17]]) {
        const q = await s.quote(dollars, days);
        const onChain = await pool.quoteFee(BigInt(Math.round(dollars * 1e6)), BigInt(days * 86400));
        eq(Math.round(q.fee * 1e6), Number(onChain), `fee for $${dollars} over ${days}d`);
      }
    });

    await checkAsync("a reverting call names the rule it broke, instead of a bare selector", async () => {
      const { Priors } = await import("../sdk/priors.mjs");
      const dep = JSON.parse(readFileSync(join(ROOT, "deployments", "31337.json"), "utf8"));
      const { ethers } = await import("ethers");
      // Any funded dev wallet: repay() has no controller gate, so this needs no identity and no balance.
      const signer = ethers.HDNodeWallet.fromPhrase("test test test test test test test test test test test junk");
      const s = new Priors({ rpc: RPC, pool: dep.creditPool, treasury: dep.treasurySponsor, signer });
      // Loan 0 is the constructor's sentinel: it exists, so this is LoanNotActive rather than a panic.
      let msg = "";
      try {
        await s.repay(0);
        throw new Error("repay(0) was expected to revert and did not");
      } catch (e) {
        msg = e.message;
      }
      if (/^0x[0-9a-f]{8}/i.test(msg.trim())) throw new Error(`error surfaced as a raw selector: ${msg}`);
      if (!/LoanNotActive/.test(msg)) throw new Error(`expected the decoded custom error, got: ${msg}`);
    });

    check("dev-only commands refuse a chain that is not a dev chain", () => {
      // Point warp at a real chain: it must refuse on the cheat-method probe, not on a transaction. The chain's own
      // record names the pool (an override there would be refused first: POOL needs PRIORS_ALLOW_CUSTOM_ADDRESSES).
      const r = sh(process.execPath, ["bin/priors.mjs", "warp", "1"], {
        env: { ...process.env, RPC_URL: "https://rpc.mainnet.chain.robinhood.com", POOL: "" },
        timeout: 60_000,
      });
      if (r.status === 0) throw new Error("warp exited 0 against a real chain");
      if (!/only works on a local dev chain/.test(r.stderr + r.stdout)) throw new Error(`refused for the wrong reason:\n${r.stderr}${r.stdout}`);
    });
  } finally {
    // Only ever kill the chain this script started, on its own port, never a devnet the user is using.
    sh("pkill", ["-f", "anvil --silent --port 8547"]);
    rmSync(tmpHome, { recursive: true, force: true });
    rmSync(join(ROOT, "deployments", "31337.json"), { force: true });
  }
} else {
  console.log("end to end: skipped (--no-chain)");
}

console.log("");
if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("selfcheck: all good");
