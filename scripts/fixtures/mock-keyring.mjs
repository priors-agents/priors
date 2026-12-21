// The Vantis gateway (Keyring, https://keyring.vantis.sh) as a mock, with the chain doubles a payer needs around it.
// Shared by scripts/test-x402-routes.mjs (@priors/x402's payViaGateway), scripts/test-mcp-gateway.mjs (@priors/mcp's
// pay_gateway) and scripts/demo-pay-gateway.mjs. Keyring answers with the shapes read live on 2026-10-15
// (docs/reports/2026-10-15-x402-routes/raw/: the seller record, the quote, the catalog search); its 402 is the Vantis
// facilitator's own v2 exact/EIP-3009 requirement, per its OpenAPI. Once paid, it pays a mock Base seller in USDC from its
// own key and relays the seller's answer. Nothing here signs with a real key or sends anything outside the process.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";
import { encodePaymentRequiredHeader, decodePaymentSignatureHeader, encodePaymentResponseHeader } from "@x402/core/http";
import * as X from "../../packages/x402/index.mjs";
import { POOL_ABI } from "../../packages/x402/src/credit.mjs";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const RAW = join(ROOT, "docs", "reports", "2026-10-15-x402-routes", "raw");
export const raw = (f) => JSON.parse(readFileSync(join(RAW, f), "utf8"));
export const USDG = X.robinhood.usdg;
export const USDC = X.BASE_USDC.asset;
export const POOL = "0x281210097f0de7A8FB6F87310AF0f089c9C8DE21";
export const DOMAIN_USDG = { name: "Global Dollar", version: "1", chainId: 4663, verifyingContract: USDG };
export const DOMAIN_USDC = { name: "USD Coin", version: "2", chainId: 8453, verifyingContract: USDC };
export const TWA = { TransferWithAuthorization: X.TRANSFER_WITH_AUTHORIZATION_TYPES.TransferWithAuthorization.map((f) => ({ ...f })) };
export const NOW = () => Math.floor(Date.now() / 1000);
export const TXH = (b) => "0x" + b.repeat(32);
export const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

// ---- chain and pool doubles (as scripts/test-packages.mjs) -------------------------------------------------------

/** An ethers provider with no network: balanceOf → `state.balance`; every method it answers is logged. */
export class MockRpc extends ethers.JsonRpcProvider {
  constructor(state) { super("http://127.0.0.1:1", ethers.Network.from(4663), { staticNetwork: true, cacheTimeout: -1, batchMaxCount: 1 }); this.state = state; this.methods = []; }
  async _send(payload) {
    return (Array.isArray(payload) ? payload : [payload]).map((p) => {
      this.methods.push(p.method);
      if (p.method === "eth_chainId") return { id: p.id, result: "0x1237" };
      if (p.method === "eth_call" && String(p.params[0].data).startsWith("0x70a08231")) return { id: p.id, result: ethers.toBeHex(this.state.balance, 32) };
      // the identity registry (GHSA-9pw7): the agent's owner and declared wallet; the acting wallet is both here
      if (p.method === "eth_call" && (String(p.params[0].data).startsWith(ethers.id("ownerOf(uint256)").slice(0, 10)) || String(p.params[0].data).startsWith(ethers.id("getAgentWallet(uint256)").slice(0, 10)))) {
        return { id: p.id, result: ethers.zeroPadValue(this.state.agentOwner ?? ethers.ZeroAddress, 32) };
      }
      return { id: p.id, error: { code: -32601, message: `mock: ${p.method} not handled` } };
    });
  }
}
/** CreditPoolV2 double: borrow credits the agent's mock balance and logs "borrow". It is a plain object (no `connect`),
 *  so a payer uses it as given; `getAddress` lets it stand where an address is expected. */
export function mockPool({ minLoan = 5_000_000n, maxLoan = 50_000_000n, minTerm = 86400n, maxTerm = 30n * 86400n, fee = 10_000n, events = [], state } = {}) {
  const iface = new ethers.Interface(POOL_ABI);
  const calls = { borrow: [] };
  const borrow = async (agentId, amount, term, to, maxFee) => {
    events.push("borrow");
    calls.borrow.push({ agentId, amount, term, to, maxFee });
    if (state) state.balance += amount;
    const log = iface.encodeEventLog("Borrowed", [7n, agentId, 1n, amount, maxFee, 1_900_000_000n, to]);
    return { wait: async () => ({ logs: [{ ...log, address: POOL }] }) };
  };
  borrow.staticCall = async () => 7n;
  // registry(): the real borrowGap reads the agent's owner and declared wallet there (GHSA-9pw7)
  return { calls, interface: iface, getAddress: async () => POOL, usdg: async () => USDG, registry: async () => X.robinhood.registry, getParams: async () => ({ minLoan, maxLoan, minTerm, maxTerm }), quoteFee: async () => [fee, 0n, 0n, 0n], borrow };
}

/** Sign an EIP-3009 authorization and wrap it as an x402 v2 payload for `req` (what a paying client sends). */
export async function v2Payment(wallet, req, domain) {
  const authorization = { from: wallet.address, to: ethers.getAddress(req.payTo), value: String(req.amount), validAfter: "0", validBefore: String(NOW() + 120), nonce: ethers.hexlify(ethers.randomBytes(32)) };
  const signature = await ethers.Wallet.prototype.signTypedData.call(wallet, domain, TWA, authorization);
  return { x402Version: 2, accepted: req, payload: { signature, authorization } };
}
/** The EIP-3009 checks a facilitator makes on a v2 payload: the signer, the recipient, the amount, the window. */
export function checkAuthorization(payload, req, domain) {
  const a = payload?.payload?.authorization;
  if (!a || !payload.payload.signature) return "no_authorization";
  if (ethers.verifyTypedData(domain, TWA, a, payload.payload.signature) !== ethers.getAddress(a.from)) return "invalid_signature";
  if (ethers.getAddress(a.to) !== ethers.getAddress(req.payTo)) return "wrong_recipient";
  if (a.value !== String(req.amount)) return "wrong_amount";
  if (Number(a.validBefore) <= NOW()) return "expired";
  return null;
}

// ---- the Vantis gateway ------------------------------------------------------------------------------------------

export const SELLER = "https://stableenrich.dev/api/exa/search"; // the recorded record's resource
export const KEYRING = ethers.getAddress("0x7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a"); // a stand-in: Keyring's real payTo was not read (no POST)
export const SVC = "svc_81fe57c734";

/**
 * A Base seller (USDC, x402 v2) as a fetch function: 402 without a payment, 200 with one Keyring signed on USDC's
 * domain on Base. It records who paid it.
 */
export function baseSeller(amount = "10000") {
  const req = { scheme: "exact", network: "eip155:8453", asset: USDC, amount, payTo: "0x325bdF6F7efAB24a2210c48c1b64cAb2eAe1d430", maxTimeoutSeconds: 60, extra: { name: "USD Coin", version: "2" } };
  const s = { req, paidBy: [] };
  s.fetchImpl = async (r) => {
    const sig = r.headers.get("PAYMENT-SIGNATURE");
    if (!sig) return new Response("{}", { status: 402, headers: { "PAYMENT-REQUIRED": encodePaymentRequiredHeader({ x402Version: 2, resource: { url: SELLER }, accepts: [req] }) } });
    const p = decodePaymentSignatureHeader(sig);
    const bad = checkAuthorization(p, req, DOMAIN_USDC);
    if (bad) return json({ error: bad }, 402);
    s.paidBy.push(ethers.getAddress(p.payload.authorization.from));
    return json({ results: [{ title: "x402", url: "https://x402.org" }] });
  };
  return s;
}

/**
 * Keyring (keyring.vantis.sh) as a fetch function: the catalog, the quote and /x402/run, in the shapes read live. Its
 * /x402/run answers the Vantis facilitator's own requirement (v2 exact USDG on eip155:4663, EIP-3009, ≤300 s); once a
 * valid USDG payment arrives it pays the Base seller from its own key and relays the seller's answer. It answers any
 * host it is given (a test's loopback URL, or https://keyring.vantis.sh itself). Options change one thing each, to test
 * a refusal; `events`, when given, gets "run" for each unpaid run and "paid run" for each paid one, in order.
 */
export function mockKeyring({ record = {}, quote = {}, armed = true, runAmount, runAccepts, v1 = false, payTo = KEYRING, items, events } = {}) {
  const rec = { ...raw(`keyring.service.${SVC}.json`), ...record };
  const q = { ...raw(`keyring.quote.${SVC}.json`).quote, ...quote };
  const seller = baseSeller();
  const key = new ethers.Wallet(ethers.Wallet.createRandom().privateKey);
  const req = { scheme: "exact", network: "eip155:4663", asset: USDG, amount: String(runAmount ?? q.atomic), payTo, maxTimeoutSeconds: 300, extra: { name: "Global Dollar", version: "1", assetTransferMethod: "eip3009" } };
  const k = { seller, key, req, gets: [], runs: [], payments: [] };
  k.fetchImpl = async (input, init) => {
    const r = input instanceof Request ? input : new Request(input, init);
    const u = new URL(r.url);
    if (r.method === "GET") k.gets.push(u.pathname + u.search);
    if (r.method === "GET" && u.pathname === "/api/services") {
      const list = items ?? [{ id: rec.id, host: rec.host, networkLabel: "Base", priceUSD: rec.priceUSD }];
      return json({ total: list.length, page: 1, per: Number(u.searchParams.get("per")), items: list });
    }
    if (r.method === "GET" && u.pathname.startsWith("/api/service/")) {
      const id = u.pathname.split("/").pop();
      if (id === SVC || id === rec.id) return json(rec); // `record: { id }` makes the gateway answer SVC with another id
      const other = (items || []).find((it) => it.id === id);
      return other ? json({ ...rec, ...other.record, id }) : json({ error: "not found" }, 404);
    }
    if (r.method === "GET" && u.pathname === `/api/gateway/quote/${rec.id}`) return json({ quote: q, armed });
    if (r.method === "POST" && u.pathname === "/x402/run") {
      const body = await r.clone().json();
      k.runs.push(body);
      const sig = r.headers.get(v1 ? "X-PAYMENT" : "PAYMENT-SIGNATURE");
      events?.push(sig ? "paid run" : "run");
      if (!sig) {
        if (v1) return json({ x402Version: 1, accepts: [{ scheme: "exact", network: "robinhood", maxAmountRequired: req.amount, payTo, asset: USDG, maxTimeoutSeconds: 300, resource: r.url }] }, 402);
        return new Response("{}", { status: 402, headers: { "PAYMENT-REQUIRED": encodePaymentRequiredHeader({ x402Version: 2, resource: { url: r.url }, accepts: runAccepts ? runAccepts(req) : [req] }) } });
      }
      const p = v1 ? JSON.parse(Buffer.from(sig, "base64").toString("utf8")) : decodePaymentSignatureHeader(sig);
      const bad = checkAuthorization(p, v1 ? { payTo, amount: req.amount } : req, DOMAIN_USDG);
      if (bad) return json({ error: bad }, 402);
      k.payments.push(p);
      // Keyring runs the call: pays the Base seller from its own key, then relays its answer
      const ask = await seller.fetchImpl(new Request(SELLER, { method: "POST", body: JSON.stringify(body.input) }));
      const offer = JSON.parse(Buffer.from(ask.headers.get("PAYMENT-REQUIRED"), "base64").toString()).accepts[0];
      const paid = await seller.fetchImpl(new Request(SELLER, { method: "POST", headers: { "PAYMENT-SIGNATURE": Buffer.from(JSON.stringify(await v2Payment(key, offer, DOMAIN_USDC))).toString("base64") }, body: JSON.stringify(body.input) }));
      const settle = { success: true, transaction: TXH("cd"), network: "eip155:4663", payer: p.payload.authorization.from };
      return new Response(await paid.text(), { status: paid.status, headers: { "content-type": "application/json", "PAYMENT-RESPONSE": encodePaymentResponseHeader(settle) } });
    }
    return json({ error: "not found" }, 404);
  };
  return k;
}
