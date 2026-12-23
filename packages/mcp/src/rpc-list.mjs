// PRIORS_RPC as a list (0.24.0; growth loop batch 32's E6). One URL is used exactly as before. A comma list is read
// through in order: a read moves to the next URL on an HTTP 429, a 5xx, no answer within READ_TRY_MS or a network error,
// and reads stay off the URL that failed for STAY_MS. A transaction is sent once, to the first URL alone (the server's
// sendOnce: never again after a 429, GHSA-rh27-m4c4-p2c7), and read back there alone: its receipt, its body by hash,
// the wallet's nonce, the chain's height and its logs never come from another node, which may not have seen it yet and
// would answer "none" (no receipt, no transaction, no log, an older height), read as "never sent" or "dropped" (lookupTx,
// x402's refusedUnsent, market-tools.mjs bidLanded's BidMade logs). Unset: DEFAULT_RPCS.
import http from "node:http";
import https from "node:https";
import { ethers } from "ethers";

/** Unset PRIORS_RPC: Robinhood Chain's public RPC first, 0.23.2's one URL, so every transaction and its lookups go where
 *  they went before; then publicnode's endpoint, for reads that move (the two URLs of gas-worker/wrangler.jsonc's
 *  READ_RPC_URL; the coordinator's decision of 2026-12-17; scripts/test-mcp-rpc-fallback.mjs holds both). */
export const DEFAULT_RPCS = Object.freeze(["https://rpc.mainnet.chain.robinhood.com", "https://robinhood-rpc.publicnode.com"]);
/** How long a read waits on a URL before the next is asked; the last URL asked waits as one URL always has. */
export const READ_TRY_MS = 5_000;
/** How long reads stay off a URL once it failed one. */
export const STAY_MS = 60_000;
/** The requests that may move to the next URL: reads of the chain's state. Every other request (eth_sendRawTransaction,
 *  eth_getTransactionReceipt, eth_getTransactionByHash, eth_getTransactionCount, eth_blockNumber, eth_getLogs, filters,
 *  any method not listed) goes to the first URL alone: whether a transaction landed is read where it was sent (the
 *  changes-review of 2026-12-17: bidLanded reads the height and the logs). */
export const READ_METHODS = new Set(["eth_call", "eth_getBlockByNumber", "eth_getBlockByHash", "eth_getBalance", "eth_getCode", "eth_getStorageAt", "eth_chainId", "net_version", "eth_estimateGas", "eth_gasPrice", "eth_maxPriorityFeePerGas", "eth_feeHistory"]);

/**
 * PRIORS_RPC's URLs. Unset or "": DEFAULT_RPCS. Without a comma: the value as written, one URL, as before 0.24.0. With
 * one: each entry trimmed and empty ones left out; an entry that is not an http(s) URL, or no entry at all, stops the
 * start, the value never shown (a private URL can carry a key).
 * @param {string | undefined} raw
 * @returns {string[]}
 */
export function rpcList(raw) {
  if (raw === undefined || raw === null || raw === "") return [...DEFAULT_RPCS];
  const s = String(raw);
  if (!s.includes(",")) return [s];
  const urls = s.split(",").map((x) => x.trim()).filter(Boolean);
  if (!urls.length) throw new Error("PRIORS_RPC names no URL: set one, or a comma-separated list of http(s) URLs, and restart the server");
  urls.forEach((u, i) => {
    let ok = false;
    try { ok = ["https:", "http:"].includes(new URL(u).protocol); } catch (_) { ok = false; }
    if (!ok) throw new Error(`PRIORS_RPC: entry ${i + 1} of its comma-separated list is not an http(s) URL (not shown here: it may hold a key); fix it and restart the server`);
  });
  return urls;
}

/**
 * An ethers JsonRpcProvider over two or more URLs (rpcList's), by the rules above. `connect(url)` builds each request (the
 * server's sendOnce); `now` and the two times are for tests.
 */
export class FallbackRpcProvider extends ethers.JsonRpcProvider {
  #urls;
  #connect;
  #now;
  #tryMs;
  #stayMs;
  /** URL index -> the time until which reads stay off it */
  #off = new Map();
  constructor(urls, network, options, { connect = (u) => new ethers.FetchRequest(u), now = Date.now, tryMs = READ_TRY_MS, stayMs = STAY_MS } = {}) {
    if (!Array.isArray(urls) || urls.length < 2) throw new Error("FallbackRpcProvider: two or more URLs");
    super(connect(urls[0]), network, options);
    this.#urls = [...urls];
    this.#connect = connect;
    this.#now = now;
    this.#tryMs = tryMs;
    this.#stayMs = stayMs;
  }

  async _send(payload) {
    const qs = Array.isArray(payload) ? payload : [payload];
    // a transaction, its lookups, the nonce, anything not a plain read: the first URL, exactly as one URL is used
    if (!qs.every((q) => READ_METHODS.has(q?.method))) return super._send(payload);
    const t = this.#now();
    const on = this.#urls.findIndex((_, i) => !((this.#off.get(i) ?? 0) > t));
    const start = on < 0 ? 0 : on;
    const n = this.#urls.length;
    for (let k = 0; k < n; k++) {
      const i = (start + k) % n, last = k === n - 1;
      const req = this.#connect(this.#urls[i]);
      // every URL but the last asked: one try, within READ_TRY_MS, a 429 not retried there (the next URL answers it)
      if (!last) { req.timeout = this.#tryMs; req.retryFunc = async () => false; }
      req.body = JSON.stringify(payload);
      req.setHeader("content-type", "application/json");
      let res;
      try { res = await req.send(); } catch (e) {
        // no answer in time, or the connection failed (a provider destroyed is not the node's failure)
        if (e?.code === "CANCELLED") throw e;
        this.#off.set(i, this.#now() + this.#stayMs);
        if (last) throw e;
        continue;
      }
      if (res.statusCode === 429 || res.statusCode >= 500) {
        this.#off.set(i, this.#now() + this.#stayMs);
        if (!last) continue;
      }
      res.assertOk();
      const body = res.bodyJson;
      return Array.isArray(body) ? body : [body];
    }
    throw new Error("unreachable");
  }
}

/** [social-answered] One JSON-RPC request to `url`, sent once: an HTTP 429 or any other failure throws, where ethers' provider
 *  would ask again, and `signal` closes its connection, where ethers' cancel leaves it open and the process waiting for it. It
 *  shares Node's own agent with that provider, so its open connections too. */
export const askOnce = (url) => (method, params, signal) => new Promise((ok, no) => {
  const at = new URL(url), body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
  const req = (at.protocol === "http:" ? http : https).request(at, { method: "POST", signal, headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) } }, (res) => {
    const got = [];
    res.on("error", no).on("data", (d) => got.push(d)).on("end", () => {
      try {
        if (res.statusCode !== 200) throw new Error(`HTTP ${res.statusCode}`);
        const j = JSON.parse(Buffer.concat(got).toString("utf8"));
        if (j.error || j.result === undefined) throw Object.assign(new Error(String(j.error?.message ?? "no result")), { code: j.error?.code });
        ok(j.result);
      } catch (e) { no(e); }
    });
  });
  req.on("error", no).end(body);
});
