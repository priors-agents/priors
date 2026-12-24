// The two Priors MCP servers an elizaOS agent talks to: @priors/mcp in process (the agent's own wallet: its line, x402
// payments that borrow the gap, repayments; every cap and the host allowlist are that server's own), and the hosted
// read-only server (another agent's record). The hosted one is connected once per runtime, on first use; @priors/mcp once
// per wallet for the whole process, whatever runtime uses it: its session totals are what bound the process.
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export const HOSTED_URL = "https://mcp.priors.trade/mcp";
export const CLIENT = { name: "elizaos-plugin-priors", version: "0.4.12" };

/** The settings @priors/mcp reads, taken from the agent's settings (runtime.getSetting), else the process env. */
export const SETTINGS = Object.freeze([
  "PRIORS_KEY_FILE", "PRIORS_KEY", "PRIORS_AGENT_ID", "PRIORS_PAY_HOSTS", "PRIORS_RPC", "PRIORS_STATE_DIR",
  "PRIORS_MAX_PRICE_USD", "PRIORS_MAX_BORROW_USD", "PRIORS_MAX_SPEND_USD", "PRIORS_MAX_BORROW_TOTAL_USD",
  "PRIORS_MAX_SPEND_DAY_USD", "PRIORS_MAX_BORROW_DAY_USD", "PRIORS_AUTO_BORROW_USD",
]);

/** The env @priors/mcp is built with: the process env, with every Priors setting the agent has replacing it. */
export function envOf(runtime, base = process.env) {
  const env = { ...base };
  for (const k of SETTINGS) {
    const v = runtime && typeof runtime.getSetting === "function" ? runtime.getSetting(k) : undefined;
    if (v !== undefined && v !== null && String(v) !== "") env[k] = String(v);
  }
  return env;
}

/** A tool answer as text (what the server says, never more). */
const textOf = (r) => (r && Array.isArray(r.content) ? r.content.filter((c) => c && c.type === "text").map((c) => c.text).join("\n") : "");

/** Where the installed @priors/mcp is. */
const mcpRoot = () => dirname(createRequire(import.meta.url).resolve("@priors/mcp/package.json"));

/**
 * The wallet's key as @priors/mcp reads it, from PRIORS_KEY or PRIORS_KEY_FILE: { key, source, problem }. Its own reader,
 * so that a key file passes the same permission checks and the server signs with the key read here (deps.key). The
 * package does not export it, so it is imported by its path: package.json pins @priors/mcp to one exact version, and
 * test/wallet-totals.test.mjs fails if a version moves the file or changes what the function answers. If it cannot be
 * loaded, the call fails and nothing is signed.
 */
export async function readKey(env, root = mcpRoot()) {
  const { keyFromEnv } = await import(pathToFileURL(join(root, "src", "key-file.mjs")).href);
  return keyFromEnv(env);
}

/** The wallet a key signs for, as a Map key: the same for a key and the file that holds it, with or without 0x. A hash
 * of the key, one to one with the address, which would take loading a second copy of ethers. In this process's memory
 * only: never logged, never in an answer or an error. Null when there is no key @priors/mcp would sign with. */
function walletOf(keyed) {
  const hex = keyed && !keyed.problem ? String(keyed.key ?? "").trim().replace(/^0x/, "").toLowerCase() : "";
  return /^[0-9a-f]{64}$/.test(hex) ? createHash("sha256").update(hex).digest("hex") : null;
}

/** The Priors settings a server was made with, less those that say which wallet it is or who may speak to the agent. */
const NOT_COMPARED = new Set(["PRIORS_KEY", "PRIORS_KEY_FILE", "PRIORS_OWNER_ENTITY_IDS"]);
const settingsOf = (env) => Object.fromEntries(Object.entries(env)
  .filter(([k, v]) => k.startsWith("PRIORS_") && !NOT_COMPARED.has(k) && String(v ?? "").trim() !== "").map(([k, v]) => [k, String(v).trim()]));
/** The names of the settings that differ, never their values: one can be a node's URL with its key. Compared as written,
 * so a default written out differs from one left unset. */
const differing = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).sort();

/**
 * This process's wallets: for each, the one @priors/mcp that pays from it, with its session totals, its payments still
 * out and its queue of money calls, and the settings it was made with. Kept for the process's life, so that a second
 * agent of the wallet, or an agent stopped and started, goes on with the same totals. Only one that never connected
 * leaves the map.
 * SHORTCUT: one map for each loaded copy of this module, and none across processes, as @priors/mcp's totals. Upgrade when
 * @priors/mcp can hold its session totals outside one server.
 */
const wallets = new Map();
/** The calls an agent whose settings differ from its wallet's server makes on a server of its own: a read, and a
 * repayment of its own agent's loan (the wallet's server repays only the loans of the agent it was started for). No
 * session total counts either. Any other tool is refused there, so that only one server ever pays from a wallet. */
const ON_ITS_OWN = new Set(["credit_status", "repay"]);

/**
 * The Priors calls of one runtime: `wallet(tool, args)` on @priors/mcp in process, `read(tool, args)` on the hosted
 * server. Each answers { ok, text }; `walletId()` tells two runtimes of one wallet from two wallets. `connect` and `keyOf` replace the connections and the key's reader for tests:
 * ({ kind, env, keyed }) => client with callTool, and (env) => { key, problem }.
 */
export function priorsFor(runtime, { connect = defaultConnect, keyOf = readKey, base = process.env } = {}) {
  const clients = {}; // this runtime's own connections
  const make = async (o) => connect(o); // a connect that throws at once fails as one that rejects
  const own = (kind, o) => {
    if (!clients[kind]) {
      const c = make({ kind, ...o });
      clients[kind] = c;
      c.catch(() => { if (clients[kind] === c) clients[kind] = null; }); // one that never connected is made again
    }
    return clients[kind];
  };
  let mine = null; // this runtime's settings and wallet, read once, as the server made with them is made once
  const settled = () => (mine ||= (async () => {
    const env = envOf(runtime, base);
    const keyed = settable(env.PRIORS_KEY) || settable(env.PRIORS_KEY_FILE) ? await keyOf(env) : undefined;
    return { env, keyed, wallet: walletOf(keyed) };
  })().catch((e) => { mine = null; throw e; }));

  /** The client a wallet call runs on, or the refusal. */
  async function walletClient(tool) {
    const { env, keyed, wallet } = await settled();
    if (!wallet) return { client: await own("wallet", { env, keyed }) }; // no key: a server that signs nothing
    // nothing is awaited between the look and the set: two runtimes that connect at once get one server
    let w = wallets.get(wallet);
    if (!w) {
      w = { settings: settingsOf(env), client: make({ kind: "wallet", env, keyed }) };
      wallets.set(wallet, w);
      const made = w;
      made.client.catch(() => { if (wallets.get(wallet) === made) wallets.delete(wallet); }); // made again on the next call
    }
    const differ = differing(w.settings, settingsOf(env));
    if (!differ.length) return { client: await w.client };
    if (ON_ITS_OWN.has(tool)) return { client: await own("wallet", { env, keyed }) };
    return { refused: `Nothing was paid: this wallet's payments in this process run on the Priors settings of the first agent that used it, and this agent's differ in ${differ.join(", ")}. One wallet has one set of limits and totals in a process. Give each agent its own wallet, or every agent of the wallet the same Priors settings, and restart the process to change them.` };
  }

  const failed = (kind, e) => ({ ok: false, text: `Priors (${kind}): ${String((e && e.message) || e).slice(0, 300)}` });
  const call = (kind) => async (name, args = {}) => {
    let at;
    try { at = kind === "wallet" ? await walletClient(name) : { client: await own(kind, { env: envOf(runtime, base) }) }; } catch (e) { return failed(kind, e); }
    if (at.refused) return { ok: false, text: at.refused };
    try {
      const r = await at.client.callTool({ name, arguments: args }, undefined, { timeout: 180_000 });
      return { ok: !r.isError, text: textOf(r) };
    } catch (e) {
      // The hosted read-only server's connection is opened again on the next call. The in-process @priors/mcp is kept:
      // its session totals (PRIORS_MAX_SPEND_USD, PRIORS_MAX_BORROW_TOTAL_USD) are what bound this process, and a call
      // that threw (a request timed out) leaves that connection whole. 0.1.0 to 0.4.4 dropped it too, and the next
      // call's new server started its totals at 0 (GHSA-x8x2-m268-pfrp).
      if (kind !== "wallet") clients[kind] = null;
      return failed(kind, e);
    }
  };
  /** The wallet this runtime's money calls use, as walletOf names it; null when it has none or its key could not be read. */
  const walletId = () => settled().then((s) => s.wallet, () => null);
  return { wallet: call("wallet"), read: call("read"), walletId };
}
const settable = (v) => String(v ?? "").trim() !== "";

async function defaultConnect({ kind, env, keyed }) {
  const client = new Client(CLIENT);
  if (kind === "read") {
    await client.connect(new StreamableHTTPClientTransport(new URL(HOSTED_URL)));
    return client;
  }
  const { createPriorsMcpServer } = await import("@priors/mcp");
  const server = await createPriorsMcpServer({ env, ...(keyed ? { deps: { key: keyed } } : {}) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  return client;
}

/** One Priors per runtime (an agent's runtime object), connected lazily. */
const byRuntime = new WeakMap();
export function priorsOf(runtime, opts) {
  if (!runtime || typeof runtime !== "object") return priorsFor(runtime, opts);
  if (!byRuntime.has(runtime)) byRuntime.set(runtime, priorsFor(runtime, opts));
  return byRuntime.get(runtime);
}
