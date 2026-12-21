#!/usr/bin/env node
// The Hermes package (integrations/hermes), token-neutral on @priors/mcp (growth loop batch 34's EX).
// NousResearch/hermes-agent#168793 (a pin bump to @priors/mcp 0.25.0) was closed on 2026-12-19 under their catalog rule
// 20: the package "can preferentially select the project's own token for payments" (pay_url with PRIORS_PAY_PRIORS_MAX
// set). "A token-neutral Hermes package is welcome in a fresh PR. Please also distinguish standalone settings from the ones
// the Hermes manifest forwards": the skill documented PRIORS_JOIN, which the public manifest did not pass. The rules held:
//   1. mcp.json's priors-wallet env is exactly the README's "Forwarded" and "Fixed" tables, each forwarded setting as
//      "${NAME}" (Hermes passes the profile's value, or nothing when it is unset) and each fixed one as its constant;
//   2. PRIORS_JOIN and the social settings (PRIORS_SOCIAL, PRIORS_SOCIAL_MAX_DAY, PRIORS_MAX_SOCIAL_GAS_TOTAL) forwarded;
//   3. PRIORS_PAY_PRIORS_MAX and PRIORS_PAY_PRIORS_TOTAL fixed to "", and PRIORS_TOKEN_ROUTERS too: constants, never
//      "${...}";
//   4. no setting of the README's "Standalone only" table in mcp.json, and every setting packages/mcp/README.md documents
//      in exactly one of the three tables (PRIORS_PERMIT2, which it names, is the facilitator's, not a package setting);
//   5. the skill names no PRIORS payment and no PRIORS token; the README names them only in its "Fixed" table (its
//      "Standalone only" table lists, by name, the two settings read only with PRIORS_TOKEN_ROUTERS on) and says that
//      pay_url pays in USDG only;
//   6. the README and the skill install packages/mcp's version of @priors/mcp, and plugin.json's version is the skill's;
//   7. behaviour: the env Hermes builds from this mcp.json (hermesChildEnv below), for a profile that sets
//      PRIORS_PAY_PRIORS_MAX=25 in its .env AND through an external secret source (whose variables Hermes hands every
//      stdio server), starts the real server, and pay_url pays a seller offering USDG and PRIORS in USDG; the same
//      profile run standalone pays it PRIORS (the stub tells the two apart). Forwarded switches turn their tools on,
//      standalone ones set in the .env do not. Every tool the skill or the README calls (`name(...)`) is one that
//      server offers under this manifest;
//   8. the package bundles one server, priors-wallet (the local priors-mcp), and none at mcp.priors.trade or any URL:
//      the hosted read-only server serves priors_line_quote (a line backed by the owner's own PRIORS, and where to get
//      it), and a package cannot hide one hosted tool (Hermes's server declaration keys have no tool filter).
//      plugin.json declares the same servers as mcp.json (Hermes refuses a declaration with no mcp.json server), and
//      the skill names no hosted server.
// Hermes's rules, read at NousResearch/hermes-agent 53a00ef79512f73824687adc3bbb570b10a9faaa (2026-12-21):
//   - hermes_cli/agent_plugins.py _translate_stdio: a portable stdio entry's env maps strings to strings (_str_map; ""
//     is one, and Agent Plugins v1's mcp.schema.json sets no minLength); only ${PLUGIN_ROOT} and ${PLUGIN_DATA} are
//     expanded there, and both are added;
//   - tools/mcp/manager.py _connect_server renders the config with tools/mcp/transport.py _interpolate_env_vars: a
//     "${VAR}" from the profile's secret scope (its .env and its external secret sources); unset or empty, the
//     placeholder stays and a value that was one whole reference is marked unset_ref; a value with no "${" is unchanged;
//   - transport.py _build_safe_env: the child's env is PATH, HOME, USER, LANG, LC_ALL, TERM, SHELL, TMPDIR, XDG_*, every
//     variable an external secret source applied, HERMES_HOME, then the server config's env LAST, unset_ref entries
//     skipped. So a constant overrides a secret source's value, and an unset forward reaches nothing;
//   - transport.py _portable_mcp_servers: a native mcp_servers entry of the same name replaces the package's; a user's
//     overrides of a package's server (hermes_cli/mcp_config.py apply_portable_server_overrides) are tools, enabled and
//     OAuth only, never env.
// Network-free: the real server through the MCP SDK's in-memory client, test-mcp-pay-priors-total.mjs's stub seller (0.01
// USDG or 25 PRIORS by Permit2) and mock chain.
//   node scripts/test-hermes-manifest.mjs
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ethers } from "ethers";
import { encodePaymentRequiredHeader, decodePaymentSignatureHeader, encodePaymentResponseHeader } from "@x402/core/http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { USDG, TXH, MockRpc, mockPool } from "./fixtures/mock-keyring.mjs";

const ROOT = new URL("../", import.meta.url).pathname;
const HERMES = path.join(ROOT, "integrations/hermes");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
/** The @priors/mcp version the package installs: packages/mcp's own, read here so that a pin round moves it with the package. */
const PIN = JSON.parse(read("packages/mcp/package.json")).version;
const FORWARDED_REQUIRED = ["PRIORS_JOIN", "PRIORS_SOCIAL", "PRIORS_SOCIAL_MAX_DAY", "PRIORS_MAX_SOCIAL_GAS_TOTAL"];
const FIXED_EMPTY = ["PRIORS_PAY_PRIORS_MAX", "PRIORS_PAY_PRIORS_TOTAL", "PRIORS_TOKEN_ROUTERS"];

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log("  ok   " + name); } catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String((e && e.stack) || e).split("\n").slice(0, 8).join("\n       ")); }
};

const manifest = JSON.parse(read("integrations/hermes/mcp.json"));
const wallet = manifest.mcpServers?.["priors-wallet"] ?? {};
const env = wallet.env ?? {};
const readme = read("integrations/hermes/README.md");
const skill = read("integrations/hermes/skills/priors/SKILL.md");

/** The README's section under `### <title>` (to the next heading of level 2 or 3). */
const section = (title) => {
  const m = readme.match(new RegExp(`^### ${title}\\n([\\s\\S]*?)(?=^##? |^### |(?![\\s\\S]))`, "m"));
  assert.ok(m, `README.md has a "### ${title}" section`);
  return m[1];
};
/** The table rows of a section: each row's cells, the header and its rule left out. */
const rows = (text) => text.split("\n").filter((l) => /^\|/.test(l)).slice(2).map((l) => l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
const names = (cell) => [...cell.matchAll(/`(PRIORS_[A-Z0-9_]+)`/g)].map((m) => m[1]);
const tables = () => {
  const forwarded = rows(section("Forwarded")).map((r) => { const n = names(r[0]); assert.equal(n.length, 1, `one setting a Forwarded row: ${r[0]}`); return n[0]; });
  const fixed = Object.fromEntries(rows(section("Fixed")).map((r) => {
    const n = names(r[0]);
    assert.equal(n.length, 1, `one setting a Fixed row: ${r[0]}`);
    const v = r[1].match(/^`(.*)`$/);
    assert.ok(v, `a Fixed row's value is in backticks: ${r[1]}`);
    return [n[0], v[1] === '""' ? "" : v[1]];
  }));
  const standalone = rows(section("Standalone only")).flatMap((r) => names(r[1] ?? ""));
  return { forwarded, fixed, standalone };
};

console.log("The Hermes package: token-neutral, its settings forwarded, fixed or standalone (integrations/hermes)");

await test("1. mcp.json's priors-wallet env is exactly the README's Forwarded and Fixed tables: each forwarded setting as \"${NAME}\", each fixed one as its value", () => {
  const t = tables();
  assert.deepEqual(Object.keys(env).sort(), [...t.forwarded, ...Object.keys(t.fixed)].sort(), "mcp.json's env keys");
  for (const k of t.forwarded) assert.equal(env[k], `\${${k}}`, `${k} is forwarded as \${${k}}`);
  for (const [k, v] of Object.entries(t.fixed)) assert.equal(env[k], v, `${k} is fixed to ${JSON.stringify(v)}`);
  assert.equal(new Set(t.forwarded).size, t.forwarded.length, "no setting twice");
});

await test("2. PRIORS_JOIN and the social settings are forwarded (the gap named in #168793: the skill documents PRIORS_JOIN)", () => {
  for (const k of FORWARDED_REQUIRED) assert.equal(env[k], `\${${k}}`, k);
  assert.match(skill, /`PRIORS_JOIN=on`/);
  assert.match(skill, /`PRIORS_SOCIAL=on`/);
});

await test("3. PRIORS_PAY_PRIORS_MAX, PRIORS_PAY_PRIORS_TOTAL and PRIORS_TOKEN_ROUTERS are fixed to \"\": constants, never ${...}", () => {
  for (const k of FIXED_EMPTY) {
    assert.ok(Object.hasOwn(env, k), `${k} is in mcp.json`);
    assert.equal(env[k], "", `${k} is ""`);
  }
  assert.deepEqual(Object.keys(tables().fixed).sort(), [...FIXED_EMPTY].sort(), "the README's Fixed table");
  for (const [k, v] of Object.entries(env)) if (k.startsWith("PRIORS_PAY_PRIORS") || k.startsWith("PRIORS_TOKEN_")) assert.doesNotMatch(v, /\$\{/, k);
});

await test("4. no setting of the README's Standalone only table is in mcp.json, and every setting packages/mcp/README.md documents is in exactly one table", () => {
  const t = tables();
  for (const k of t.standalone) assert.ok(!Object.hasOwn(env, k), `${k} is standalone only, yet mcp.json names it`);
  const placed = [...t.forwarded, ...Object.keys(t.fixed), ...t.standalone];
  const twice = placed.filter((k, i) => placed.indexOf(k) !== i);
  assert.deepEqual(twice, [], "a setting in two tables");
  const pkg = new Set(read("packages/mcp/README.md").match(/PRIORS_[A-Z0-9_]+/g));
  pkg.delete("PRIORS_PERMIT2"); // the facilitator's switch, which the package README names
  assert.deepEqual([...pkg].filter((k) => !placed.includes(k)).sort(), [], "settings of @priors/mcp the Hermes README does not place");
  assert.deepEqual(placed.filter((k) => !pkg.has(k)).sort(), [], "settings the Hermes README places that @priors/mcp does not document");
});

await test("5. the skill names no PRIORS payment or token; the README names them only in its Fixed table and says pay_url pays in USDG only", () => {
  assert.doesNotMatch(skill, /\bPRIORS\b|PRIORS_PAY_PRIORS|PRIORS_TOKEN_|Permit2/);
  // outside the Fixed table, the README may list the two settings read only with PRIORS_TOKEN_ROUTERS on (Standalone
  // only), never the fixed settings themselves, nor the token in its prose
  const outsideFixed = readme.replace(section("Fixed"), "");
  assert.doesNotMatch(outsideFixed, /PRIORS_PAY_PRIORS|PRIORS_TOKEN_ROUTERS\b|Permit2/);
  assert.doesNotMatch(outsideFixed.replace(/`PRIORS_[A-Z0-9_]+`/g, ""), /\bPRIORS\b/);
  assert.match(readme, /pays? (sellers )?in USDG only/);
});

await test(`6. the README and the skill install @priors/mcp ${PIN}, and no other version; plugin.json's version is the skill's`, () => {
  const walk = (d) => readdirSync(d).flatMap((n) => { const p = path.join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
  const pins = walk(HERMES).flatMap((f) => [...readFileSync(f, "utf8").matchAll(/@priors\/mcp@([0-9][^\s`"']*)/g)].map((m) => `${path.relative(HERMES, f)} ${m[1]}`));
  assert.deepEqual(pins.sort(), [`README.md ${PIN}`, `skills/priors/SKILL.md ${PIN}`]);
  const plugin = JSON.parse(read("integrations/hermes/plugin.json"));
  assert.equal(skill.match(/^ {2}version: "([^"]+)"$/m)?.[1], plugin.version);
});

// ---- 7. behaviour ---------------------------------------------------------------------------------------------------
const ENV_REF = /\$\{([^}]+)\}/g;
/** The env Hermes starts a portable package's stdio server with (hermes-agent 53a00ef7, the files named above).
 *  `dotenv`: the profile's .env; `sources`: what its external secret sources applied (both are its secret scope). */
function hermesChildEnv(entryEnv, { dotenv = {}, sources = {} } = {}) {
  const PLUGIN = { PLUGIN_ROOT: "/home/u/.hermes/plugins/priors", PLUGIN_DATA: "/home/u/.hermes/plugin-data/priors" };
  const scope = { ...dotenv, ...sources };
  // _translate_stdio: only the two placeholders, then both added
  const translated = { ...Object.fromEntries(Object.entries(entryEnv).map(([k, v]) => [k, v.replace(/\$\{(PLUGIN_ROOT|PLUGIN_DATA)\}/g, (_, n) => PLUGIN[n])])), ...PLUGIN };
  // _build_safe_env: the baseline, the sources' variables, HERMES_HOME, then the entry's env (rendered), unset_ref skipped
  const out = { PATH: "/usr/bin:/bin", HOME: "/home/u", ...sources, HERMES_HOME: "/home/u/.hermes" };
  for (const [k, v] of Object.entries(translated)) {
    if (!v.includes("${")) { out[k] = v; continue; }
    const missed = [];
    const text = v.replace(ENV_REF, (m, n) => { const r = scope[n.trim()]; if (!r) missed.push(m); return r || m; });
    if (!(missed.length === 1 && missed[0] === v)) out[k] = text;
  }
  return out;
}

const scratch = mkdtempSync(path.join(tmpdir(), "priors-hermes-manifest-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
let dirs = 0;
const freshDir = () => { const d = path.join(scratch, `s${dirs++}`); mkdirSync(d, { recursive: true, mode: 0o700 }); return d; };
const { createPriorsMcpServer } = await import(pathToFileURL(path.join(ROOT, "packages/mcp/src/server.mjs")).href);
const X = await import(pathToFileURL(path.join(ROOT, "packages/x402/index.mjs")).href);
const KEY = ethers.id("priors-mcp hermes manifest test key"), ADDR = new ethers.Wallet(KEY).address;
const PRIORS = X.robinhood.priors, E18 = 10n ** 18n, PAYTO = ethers.getAddress("0x" + "c1".repeat(20));
class PriorsRpc extends MockRpc {
  async _send(payload) {
    const out = [];
    for (const p of Array.isArray(payload) ? payload : [payload]) {
      if (p.method === "eth_call" && String(p.params[0].data).startsWith("0xdd62ed3e")) { this.methods.push(p.method); out.push({ id: p.id, result: ethers.toBeHex(this.state.allowance, 32) }); } else out.push(...(await super._send(p)));
    }
    return out;
  }
}
const fakeCredit = () => ({
  balances: async (a) => ({ address: a, usdg: 10n ** 9n, native: 10n ** 15n }),
  status: async (id) => ({ agentId: BigInt(id), owner: ADDR, enrolled: true, isRoot: false, defaulted: false, frozen: false, sponsor: 6228n, premiumBps: 0n, line: 5_000_000n, drawn: 0n, available: 5_000_000n, loansRepaid: 3n, qualifiedRepaid: 2n, volumeRepaid: 15_000_000n, feesPaid: 150_000n, enrolledAt: 1, score: 612, openLoans: [] }),
  isController: async () => true, agentOwner: async () => ADDR, agentsOf: async () => [7n],
});
/** A seller that offers 0.01 USDG or 25 PRIORS by Permit2 for every URL, and records the asset of each payment. */
function seller() {
  const s = { paid: [] };
  s.fetchImpl = async (r) => {
    const sig = r.headers.get("PAYMENT-SIGNATURE");
    const accepts = [
      { scheme: "exact", network: "eip155:4663", asset: USDG, amount: "10000", payTo: PAYTO, maxTimeoutSeconds: 300, extra: { name: "Global Dollar", version: "1" } },
      { scheme: "exact", network: "eip155:4663", asset: PRIORS, amount: String(25n * E18), payTo: PAYTO, maxTimeoutSeconds: 300, extra: { assetTransferMethod: "permit2" } },
    ];
    if (!sig) return new Response("{}", { status: 402, headers: { "PAYMENT-REQUIRED": encodePaymentRequiredHeader({ x402Version: 2, resource: { url: r.url }, accepts }) } });
    const p = decodePaymentSignatureHeader(sig).payload;
    s.paid.push(p.permit2Authorization ? "PRIORS" : "USDG");
    return new Response(JSON.stringify({ data: 42 }), { status: 200, headers: { "content-type": "application/json", "PAYMENT-RESPONSE": encodePaymentResponseHeader({ success: true, transaction: TXH("ab"), network: "eip155:4663", payer: ADDR }) } });
  };
  return s;
}
/** The real server under `childEnv` (the harness's own: a fresh state directory, savings off so pay_url reads no vault). */
async function mcp(childEnv, s = seller()) {
  const state = { balance: 10n ** 24n, allowance: 10n ** 24n, agentOwner: ADDR };
  const server = await createPriorsMcpServer({
    env: { ...childEnv, PRIORS_SAVINGS_VAULT: "off", PRIORS_STATE_DIR: freshDir() },
    fetchImpl: async (input, init) => s.fetchImpl(input instanceof Request ? input : new Request(input, init)),
    deps: { credit: fakeCredit(), provider: new PriorsRpc(state), addresses: { pool: mockPool({ state, events: [], minLoan: 1_000n }), seatVaultV5: "" }, autopay: null, lookup: async () => [{ address: "93.184.216.34", family: 4 }], sleep: async () => {} },
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "hermes-manifest", version: "1" });
  await client.connect(b);
  const payUrl = async (n) => { const r = await client.callTool({ name: "pay_url", arguments: { url: `https://seller.example/item/${n}`, max_price_usd: 0.01 } }); return { isError: !!r.isError, text: r.content.map((c) => c.text).join("\n") }; };
  const tools = async () => (await client.listTools()).tools.map((t) => t.name);
  return { client, payUrl, tools, s };
}
/** A profile that sets the token's payment setting (and the launched-token tools) in its .env and in an external secret
 *  source, turns on join and social in its .env, and storage too (a standalone switch). */
const PROFILE = {
  dotenv: { PRIORS_KEY: KEY, PRIORS_AGENT_ID: "7", PRIORS_PAY_PRIORS_MAX: "25", PRIORS_PAY_PRIORS_TOTAL: "100", PRIORS_TOKEN_ROUTERS: "on", PRIORS_JOIN: "on", PRIORS_SOCIAL: "on", PRIORS_STORE: "on" },
  sources: { PRIORS_PAY_PRIORS_MAX: "25", PRIORS_TOKEN_ROUTERS: "on" },
};

await test("7a. the env Hermes builds from mcp.json: the fixed settings are \"\" over the profile's .env and its secret source, the forwarded ones carry the profile's value, an unset forward and a standalone setting reach nothing", () => {
  const child = hermesChildEnv(env, PROFILE);
  for (const k of FIXED_EMPTY) assert.equal(child[k], "", k);
  assert.equal(child.PRIORS_JOIN, "on");
  assert.equal(child.PRIORS_SOCIAL, "on");
  assert.equal(child.PRIORS_KEY, KEY);
  assert.ok(!Object.hasOwn(child, "PRIORS_STORE"), "PRIORS_STORE (standalone, in the .env only)");
  assert.ok(!Object.hasOwn(child, "PRIORS_RPC"), "PRIORS_RPC (forwarded, unset)");
  assert.ok(!Object.values(child).some((v) => v.includes("${")), "no literal placeholder reaches the server");
});

await test("7b. under that env, pay_url pays a seller offering USDG and PRIORS in USDG, every time; the same profile run standalone pays PRIORS", async () => {
  const hermes = await mcp(hermesChildEnv(env, PROFILE));
  for (let i = 0; i < 3; i++) { const r = await hermes.payUrl(i); assert.ok(!r.isError, r.text); assert.doesNotMatch(r.text, /PRIORS\b(?!_)/, "the answer names no PRIORS payment"); }
  assert.deepEqual(hermes.s.paid, ["USDG", "USDG", "USDG"]);
  const standalone = await mcp(PROFILE.dotenv);
  const r = await standalone.payUrl(0);
  assert.ok(!r.isError, r.text);
  assert.deepEqual(standalone.s.paid, ["PRIORS"], "the stub tells a PRIORS payment apart");
});

await test("7c. under that env, the forwarded switches offer their tools (start, join, first_line, social_post, social_read), the fixed and standalone ones none (token_router_*, store_file)", async () => {
  const t = await (await mcp(hermesChildEnv(env, PROFILE))).tools();
  for (const n of ["pay_url", "start", "join", "first_line", "social_post", "social_read"]) assert.ok(t.includes(n), `${n} offered`);
  assert.deepEqual(t.filter((n) => /^token_|^store_file$|^read_file$|^list_files$/.test(n)), [], "no launched-token or storage tool");
  const standalone = await (await mcp(PROFILE.dotenv)).tools();
  assert.ok(standalone.includes("token_router_create") && standalone.includes("store_file"), "standalone, the same profile offers them (the check can fail)");
});

await test("7d. every tool the skill or the README calls by name(...) is one priors-wallet offers under that env", async () => {
  const offered = await (await mcp(hermesChildEnv(env, PROFILE))).tools();
  const called = (text) => [...new Set([...text.matchAll(/`([a-z][a-z0-9_]*)\(/g)].map((m) => m[1]))];
  assert.ok(called(skill).length >= 6, `the skill calls its tools by name: ${called(skill)}`);
  for (const [file, text] of [["SKILL.md", skill], ["README.md", readme]]) assert.deepEqual(called(text).filter((n) => !offered.includes(n)), [], `${file} calls a tool priors-wallet does not offer`);
});

await test("8. one server, priors-wallet (stdio priors-mcp), none at mcp.priors.trade or any URL; plugin.json declares the same; the skill names no hosted server", () => {
  assert.deepEqual(Object.keys(manifest.mcpServers ?? {}), ["priors-wallet"]);
  assert.equal(wallet.type, "stdio");
  assert.equal(wallet.command, "priors-mcp");
  for (const [name, s] of Object.entries(manifest.mcpServers ?? {})) assert.ok(!("url" in s), `${name} has a url`);
  assert.doesNotMatch(JSON.stringify(manifest), /mcp\.priors\.trade/);
  const plugin = JSON.parse(read("integrations/hermes/plugin.json"));
  const declared = plugin.extensions?.["com.nousresearch.hermes"]?.servers ?? {};
  assert.deepEqual(Object.keys(declared), Object.keys(manifest.mcpServers ?? {}), "plugin.json's server declarations are mcp.json's servers");
  assert.equal(declared["priors-wallet"]?.trust, "untrusted");
  assert.doesNotMatch(skill, /mcp\.priors\.trade|`priors` \(hosted|hosted `priors`/);
  assert.doesNotMatch(readme, /`priors` \|/, "the README's server table lists no `priors` server");
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
