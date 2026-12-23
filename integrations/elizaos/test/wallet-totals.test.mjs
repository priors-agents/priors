// One wallet, one @priors/mcp for the whole process: its session totals (PRIORS_MAX_SPEND_USD, PRIORS_MAX_BORROW_TOTAL_USD)
// bound the process, whatever runtime pays. The servers here are stand-ins that keep @priors/mcp's rule (a total in
// memory, held against the cap of the settings they were made with); nothing reaches a chain.
//   node --test test/
import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { payX402Action, repayAction, creditStatusAction } from "../src/index.js";
import * as priors from "../src/priors.js";

// the @priors/mcp installed beside the plugin (its pinned version); in the repository, where none is, its own source
const PKG = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const MCP = (() => { try { return dirname(createRequire(import.meta.url).resolve("@priors/mcp/package.json")); } catch { return fileURLToPath(new URL("../../../packages/mcp", import.meta.url)); } })();
const { priorsFor, priorsOf, SETTINGS } = priors, readKey = (env, root) => priors.readKey(env, root), keyOf = (env) => readKey(env, MCP);

const OWNER = "11111111-1111-4111-8111-111111111111";
let nth = 0;
/** A fresh test key (never a real one): the process keeps one server for each wallet, so each test has its own. */
const freshKey = () => (++nth).toString(16).padStart(64, "a");

/** A process: the servers made in it, and `agent(settings)`, a new elizaOS runtime with those settings. */
function processOf({ failConnects = 0, slow = false } = {}) {
  const made = [], signed = [], repaid = [];
  let failing = failConnects;
  const connect = async ({ kind, env }) => {
    const s = { kind, env, spent: 0, calls: [] };
    made.push(s);
    if (slow) await new Promise((ok) => setTimeout(ok, 20));
    if (failing > 0) { failing--; throw new Error("the server did not start"); }
    return { callTool: async ({ name, arguments: a }) => {
      s.calls.push(name);
      if (s.stall) throw new Error("MCP error -32001: Request timed out");
      const say = (text, isError = false) => ({ content: [{ type: "text", text }], isError });
      if (name === "repay") { repaid.push(a.loan_id); return say(`Repaid loan #${a.loan_id}`); }
      if (name !== "pay_url") return say(`${name} of ${env.PRIORS_AGENT_ID ?? "no agent"}`);
      const cap = Number(env.PRIORS_MAX_SPEND_USD ?? 5);
      if (s.spent + a.max_price_usd > cap) return say(`above ${cap}.00 USDG (PRIORS_MAX_SPEND_USD)`, true);
      s.spent += a.max_price_usd; signed.push({ url: a.url, cap });
      return say("Paid 1.00 USDG");
    } };
  };
  const agent = (settings) => {
    const all = { PRIORS_OWNER_ENTITY_IDS: OWNER, ...settings };
    const runtime = { agentId: "agent-self", getSetting: (k) => all[k] };
    priorsOf(runtime, { connect, base: {}, keyOf });
    return runtime;
  };
  return { agent, made, signed, repaid, wallets: () => made.filter((s) => s.kind === "wallet") };
}
let page = 0;
const say = (action, runtime, text) => action.handler(runtime, { id: `m-${++page}`, entityId: OWNER, content: { text } });
const pay = (runtime) => say(payX402Action, runtime, `Pay https://shop.example/p${++page} at most 1, don't borrow`);
const untilRefused = async (runtime, max = 12) => { let last; for (let i = 0; i < max; i++) { last = await pay(runtime); if (!last.success) break; } return last; };

test("two agents of one wallet in one process share its session total", async () => {
  const p = processOf(), key = freshKey(), a = p.agent({ PRIORS_KEY: key }), b = p.agent({ PRIORS_KEY: key });
  await untilRefused(a);
  const r = await untilRefused(b);
  assert.deepEqual([p.signed.length, r.success, p.wallets().length], [5, false, 1], r.text);
  assert.match(r.text, /PRIORS_MAX_SPEND_USD/);
});

test("an agent stopped and started again in the process goes on with the wallet's total", async () => {
  const p = processOf(), key = freshKey();
  for (let i = 0; i < 4; i++) await untilRefused(p.agent({ PRIORS_KEY: key }));
  assert.deepEqual([p.signed.length, p.wallets().length], [5, 1]);
});

test("the same wallet by PRIORS_KEY, with or without 0x, in either case, and by PRIORS_KEY_FILE is one wallet", async () => {
  const dir = mkdtempSync(join(tmpdir(), "eliza-key-"));
  try {
    const p = processOf(), key = freshKey(), file = join(dir, "wallet.key");
    writeFileSync(file, `0x${key}\n`, { mode: 0o600 }); chmodSync(file, 0o600);
    for (const s of [{ PRIORS_KEY: key }, { PRIORS_KEY: `0x${key}` }, { PRIORS_KEY: ` ${key.toUpperCase()} ` }, { PRIORS_KEY_FILE: file }]) await untilRefused(p.agent(s));
    assert.deepEqual([p.signed.length, p.wallets().length], [5, 1]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("two wallets in one process keep a total each", async () => {
  const p = processOf();
  await untilRefused(p.agent({ PRIORS_KEY: freshKey() })); await untilRefused(p.agent({ PRIORS_KEY: freshKey() }));
  assert.deepEqual([p.signed.length, p.wallets().length], [10, 2]);
});

test("two agents that connect at the same moment get one server, and pay within one total", async () => {
  const p = processOf({ slow: true }), key = freshKey(), a = p.agent({ PRIORS_KEY: key }), b = p.agent({ PRIORS_KEY: key });
  const r = await Promise.all([a, b, a, b, a, b, a, b].map(pay));
  assert.deepEqual([p.wallets().length, p.signed.length, r.filter((x) => x.success).length], [1, 5, 5]);
});

test("an agent whose Priors settings differ from the wallet's server pays nothing: the answer names the settings, never their values, and says to restart the process", async () => {
  const secretUrl = "https://node.example/v2/SECRETKEY", key = freshKey();
  const p = processOf(), a = p.agent({ PRIORS_KEY: key, PRIORS_MAX_SPEND_USD: "2" });
  await untilRefused(a);
  const b = p.agent({ PRIORS_KEY: key, PRIORS_MAX_SPEND_USD: "50", PRIORS_RPC: secretUrl });
  const r = await pay(b);
  assert.deepEqual([p.signed.length, r.success], [2, false], "the looser agent signed nothing");
  assert.match(r.text, /^Nothing was paid/);
  assert.match(r.text, /PRIORS_MAX_SPEND_USD/); assert.match(r.text, /PRIORS_RPC/); assert.match(r.text, /restart the process/i);
  for (const s of [secretUrl, "SECRETKEY", "50", key]) assert.ok(!r.text.includes(s), `the answer holds ${s === key ? "the key" : s}`);
  assert.ok(!/PRIORS_KEY|PRIORS_MAX_PRICE_USD/.test(r.text), "only the settings that differ are named");
  // the other way round: the stricter agent is not silently given the looser caps
  const key2 = freshKey(), c = p.agent({ PRIORS_KEY: key2, PRIORS_MAX_SPEND_USD: "50" }), d = p.agent({ PRIORS_KEY: key2, PRIORS_MAX_SPEND_USD: "2" });
  await pay(c);
  const s = await pay(d);
  assert.deepEqual([p.signed.length, s.success], [3, false], s.text);
});

test("every setting @priors/mcp reads is compared: any one of them different, or set for one agent only, refuses the payment", async () => {
  const values = { PRIORS_AGENT_ID: ["1", "2"], PRIORS_PAY_HOSTS: ["shop.example", "shop.example,other.example"], PRIORS_RPC: ["https://a.example", "https://b.example"], PRIORS_STATE_DIR: ["/a", "/b"] };
  for (const k of SETTINGS.filter((n) => n !== "PRIORS_KEY" && n !== "PRIORS_KEY_FILE")) {
    const [x, y] = values[k] ?? ["3", "4"];
    for (const second of [{ [k]: y }, {}]) {
      const p = processOf(), key = freshKey();
      assert.equal((await pay(p.agent({ PRIORS_KEY: key, [k]: x }))).success, true, k);
      const r = await pay(p.agent({ PRIORS_KEY: key, ...second }));
      assert.deepEqual([r.success, p.signed.length, r.text.includes(k)], [false, 1, true], `${k}: ${r.text}`);
    }
  }
});

test("an agent with other settings still reads its line and repays its own loans, on a server of its own that never pays", async () => {
  const p = processOf(), key = freshKey(), a = p.agent({ PRIORS_KEY: key, PRIORS_AGENT_ID: "1" }), b = p.agent({ PRIORS_KEY: key, PRIORS_AGENT_ID: "2" });
  await pay(a);
  assert.equal((await say(creditStatusAction, b, "How much is left on my line?")).text, "credit_status of 2");
  assert.equal((await say(creditStatusAction, a, "How much is left on my line?")).text, "credit_status of 1");
  const r = await say(repayAction, b, "Repay loan 7");
  assert.deepEqual([r.success, p.repaid], [true, [7]], r.text);
  // its own server is up by now, and still no payment goes to it, whatever the order of the calls
  for (let i = 0; i < 3; i++) assert.equal((await pay(b)).success, false);
  assert.equal((await pay(a)).success, true);
  const [first, second, ...more] = p.wallets();
  assert.deepEqual([first.env.PRIORS_AGENT_ID, second.env.PRIORS_AGENT_ID, more.length], ["1", "2", 0]);
  assert.deepEqual([first.calls.includes("repay"), second.calls], [false, ["credit_status", "repay"]]);
});

test("a server of its own takes only the calls named for it: any other tool is refused when the settings differ", async () => {
  const p = processOf(), key = freshKey();
  await pay(p.agent({ PRIORS_KEY: key, PRIORS_AGENT_ID: "1" }));
  const b = priorsOf(p.agent({ PRIORS_KEY: key, PRIORS_AGENT_ID: "2" }));
  for (const tool of ["pay_url", "borrow", "save", "fund_base", "a_later_tool"]) {
    const r = await b.wallet(tool, { url: "https://shop.example/x", max_price_usd: 1 });
    assert.deepEqual([r.ok, /PRIORS_AGENT_ID/.test(r.text)], [false, true], `${tool}: ${r.text}`);
  }
  assert.equal(p.wallets().length, 1);
});

test("a server that never connected is made again, for every agent of the wallet, and holds no settings against them", async () => {
  const p = processOf({ failConnects: 1 }), key = freshKey(), a = p.agent({ PRIORS_KEY: key }), b = p.agent({ PRIORS_KEY: key, PRIORS_MAX_SPEND_USD: "3" });
  const r = await pay(a);
  assert.deepEqual([r.success, /did not start/.test(r.text)], [false, true], r.text);
  assert.equal((await untilRefused(b)).success, false);
  assert.deepEqual([p.signed.length, p.wallets().length], [3, 2]);
});

test("a call that throws leaves the wallet's server and its total as they are, for every agent of the wallet", async () => {
  const p = processOf(), key = freshKey(), a = p.agent({ PRIORS_KEY: key }), b = p.agent({ PRIORS_KEY: key });
  await untilRefused(a, 4);
  p.wallets()[0].stall = true;
  const r = await pay(a);
  assert.deepEqual([r.success, /timed out/.test(r.text)], [false, true], r.text);
  p.wallets()[0].stall = false;
  await untilRefused(a); await untilRefused(b);
  assert.deepEqual([p.signed.length, p.wallets().length], [5, 1]);
});

test("a setting is compared without the spaces around it, and an empty one is one left unset", async () => {
  const p = processOf(), key = freshKey();
  await pay(p.agent({ PRIORS_KEY: key, PRIORS_MAX_SPEND_USD: "3" }));
  const r = await pay(p.agent({ PRIORS_KEY: key, PRIORS_MAX_SPEND_USD: " 3 ", PRIORS_PAY_HOSTS: " " }));
  assert.deepEqual([r.success, p.wallets().length], [true, 1], r.text);
});

test("a key that cannot be used gives no wallet: each such agent keeps its own server, which says what to fix", async () => {
  const p = processOf(), k = freshKey(), bad = { PRIORS_KEY: k, PRIORS_KEY_FILE: "/nowhere/wallet.key" };
  await pay(p.agent(bad)); await pay(p.agent(bad)); await pay(p.agent({})); await pay(p.agent({}));
  assert.equal(p.wallets().length, 4);
});

test("the hosted read server stays one connection for each agent", async () => {
  const p = processOf(), key = freshKey(), a = p.agent({ PRIORS_KEY: key }), b = p.agent({ PRIORS_KEY: key });
  for (const r of [a, b, a]) assert.equal((await priorsOf(r).read("agent_record", { agent_id: 1 })).ok, true);
  assert.equal(p.made.filter((s) => s.kind === "read").length, 2);
});

// priors.js imports @priors/mcp's key reader by its path, which the package does not export: a version that moves the
// file, renames the function or changes what it answers must fail here, not in an agent's wallet.
test("the pinned @priors/mcp still has its key reader at src/key-file.mjs, answering { key, source, problem }, and its server takes that answer", async () => {
  assert.match(PKG.dependencies["@priors/mcp"], /^\d+\.\d+\.\d+$/, "the pin is one exact version");
  const installed = JSON.parse(readFileSync(join(MCP, "package.json"), "utf8")).version;
  if (MCP.includes("node_modules")) assert.equal(installed, PKG.dependencies["@priors/mcp"], "the version tested is the pinned one");
  const dir = mkdtempSync(join(tmpdir(), "eliza-key-")), key = freshKey(), file = join(dir, "wallet.key");
  try {
    writeFileSync(file, `${key}\n`, { mode: 0o600 }); chmodSync(file, 0o600);
    assert.deepEqual(await keyOf({ PRIORS_KEY: key }), { key, source: "PRIORS_KEY", problem: null });
    const f = await keyOf({ PRIORS_KEY_FILE: file });
    assert.deepEqual([f.key, f.problem], [key, null]);
    if (process.platform !== "win32") {
      chmodSync(file, 0o644);
      const open = await keyOf({ PRIORS_KEY_FILE: file });
      assert.deepEqual([open.key, /other users can access it/.test(open.problem)], ["", true], "a key file others can read is refused, not read");
    }
    const both = await keyOf({ PRIORS_KEY: key, PRIORS_KEY_FILE: file });
    assert.deepEqual([both.key, /both set/.test(both.problem)], ["", true]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.match(readFileSync(join(MCP, "src", "server.mjs"), "utf8"), /deps\.key \?\? keyFromEnv\(env/, "createPriorsMcpServer signs with the answer it is given");
});

test("a key reader that cannot be loaded fails the call, with nothing signed, and is asked again on the next one", async () => {
  let asked = 0;
  const r = priorsFor({}, { base: { PRIORS_KEY: freshKey() }, connect: async () => assert.fail("a server was made with no key read"),
    keyOf: (env) => { asked++; return readKey(env, join(MCP, "nowhere")); } });
  for (const n of [1, 2]) {
    const a = await r.wallet("pay_url", { url: "https://shop.example/", max_price_usd: 1 });
    assert.deepEqual([a.ok, asked, /^Priors \(wallet\)/.test(a.text)], [false, n, true], a.text);
  }
});
