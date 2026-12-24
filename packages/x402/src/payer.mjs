// Agent side: pay x402 USDG requirements on Robinhood Chain, borrowing the gap from a Priors v2 line when short; and,
// only when the caller enables it (`networks`), USDC requirements on Base, paid from the agent's Base float.
//
// Built on the official client stack: `x402Client` and `x402HTTPClient` (re-exported by @x402/fetch from
// @x402/core) parse the 402, apply spend controls, build the v2 payload and encode the PAYMENT-SIGNATURE header,
// and `ExactEvmScheme` (@x402/evm) signs the EIP-3009 authorization. The request loop itself is written out here
// instead of calling `wrapFetchWithPayment`, because that wrapper cannot keep this module's promises:
//   1. Borrowing must happen after the price is known and checked, and before anything is signed. The wrapper
//      only offers a hook inside `createPaymentPayload`; a refusal there comes back as a generic
//      "Failed to create payment payload" Error, which loses the refusal code callers branch on.
//   2. One signature per purchase. When a payment-response hook reports `recovered`, the wrapper signs a FRESH
//      payload and sends it again, while the first authorization may still settle: that is how a call is paid
//      twice. Here the one signed header is resent unchanged while the merchant answers "pending", and handed back
//      (`paymentHeaders`) if it is still pending, for `resend()` later.
//   3. It has no pending loop at all, and it returns only the Response, so the signed header cannot be resent.
//   4. Legacy x402 v1 bodies with network "robinhood" (our facilitator, api/server.mjs, sdk/float.mjs) are not a
//      network @x402/evm's v1 scheme knows; they go to the v1 signer ported from sdk/float.mjs instead.
// `createUsdgClient()` still gives a plain x402Client for @x402/fetch's wrapper or @x402/mcp's client, with the
// same USDG allowance, price cap and 600 s authorization cap, for callers that never borrow.
// Its `wrapFetch(fetch)` and `wrapMCPClient(mcpClient)` are those wrappers with point 2's rule across calls: one
// payment per purchase.
//
// Base (eip155:8453, networks.mjs): a payer signs a Base USDC requirement only when `networks` names Base, and pays it
// from the USDC the wallet already holds there (its Base float, read through `baseProvider`). Nothing on the Robinhood
// Chain side runs for it: no savings top-up, no Autopay reserve, no loan (the line lives on Robinhood Chain, and
// bridge.mjs moves money between the two). A float short of the price is refused (BASE_FLOAT_SHORT) before anything is
// signed, and so is one whose free part is: `baseReserve()` names what the float keeps back (the MCP's return to
// Robinhood Chain whose authorization can still pull it). A seller that offers both is paid in USDG on Robinhood Chain.
// Legacy v1 bodies stay Robinhood Chain only.
//
// The Vantis gateway (gateway.mjs; off unless `gateway` is given): `payViaGateway` buys from a seller in Keyring's
// catalog (most of them paid in USDC on Base) with one USDG payment on Robinhood Chain. The gateway's quote is checked
// first (maxPrice, and its fee over the seller's own listed price); its 402 is then paid by the same path as any
// Robinhood Chain merchant's, with every rule above, and must ask no more than the quote.
//
// PRIORS by Permit2 (off unless the operator chooses it: `prefer: "PRIORS"` with `maxPriors`): a seller's 402 may offer
// PRIORS beside USDG (x402 `exact` with `assetTransferMethod` "permit2", at the seller's own amount). The payer takes that
// offer only when its operator chose PRIORS, the amount is within maxPriors, and the wallet's allowance to Permit2 and its
// PRIORS cover it; otherwise it pays USDG exactly as before and says why (`preferSkipped`). A PRIORS payment is a
// Permit2 witness transfer signed for the canonical x402ExactPermit2Proxy, paid to the payTo the witness names
// (createPriorsClient), with no loan, savings top-up or Autopay reserve (those are USDG's). The one-time approval of
// PRIORS to Permit2 is the operator's own step, with its own prompt (approvePermit2, permit2ApprovalPrompt).
import { ethers } from "ethers";
import { x402Client, x402HTTPClient, decodePaymentResponseHeader } from "@x402/fetch";
import { wrapFetchWithPayment } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { robinhood, ROBINHOOD_NETWORKS, DEFAULT_MAX_PRICE, MAX_VALIDITY_SECONDS, TRANSFER_WITH_AUTHORIZATION_TYPES, toAtomicUsdg, formatUsdg, toAtomicPriors, formatPriors } from "./robinhood.mjs";
import { PayError, borrowGap, gasWithMargin, minedRevert, settleLoans, poolContract, ERC20_ABI } from "./credit.mjs";
import { DEFAULT_PAY_NETWORKS, ROBINHOOD_USDG, networkOf, payNetworks } from "./networks.mjs";
import { gatewayConfig, findGatewayService, checkGatewayQuote, gatewayRun } from "./gateway.mjs";

const sameAddr = (a, b) => typeof a === "string" && typeof b === "string" && ethers.isAddress(a) && ethers.isAddress(b) && ethers.getAddress(a) === ethers.getAddress(b);
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** A payer's per-request timeout unless `timeoutMs` says otherwise (0 = none): its payments run one at a time, so a
 *  merchant that never answers must not hold the wallet's other purchases forever. */
export const DEFAULT_TIMEOUT_MS = 60_000;
/** Merchant bodies are read at most this far: a merchant that streams gigabytes cannot exhaust the payer's memory. */
export const MAX_BODY_BYTES = 256 * 1024;
/** How long a payer waits for each read it makes before anything is signed or borrowed (the wallet's USDG, its float on
 *  Base, its PRIORS and their allowance to Permit2, the pool's USDG) unless `readTimeoutMs` says otherwise: a quarter of
 *  @priors/mcp's 45 s call budget at most, so a node that never answers (or throttles every retry) ends the payment
 *  with nothing signed (BALANCE_UNREAD) before a caller's own deadline runs out on it. */
export const READ_TIMEOUT_MS = 10_000;

const NO_ANSWER = Symbol("no answer");
/**
 * `read()`, a read the payer makes before anything is signed or borrowed, answered within `ms`, its answer returned as it
 * came. One that fails or does not answer in time refuses the payment: PayError BALANCE_UNREAD, in the payer's own words
 * (what the node said is the error's `cause`, never its message: callers show the message to a model).
 */
async function readBefore(what, read, ms) {
  let timer;
  try {
    return await Promise.race([read(), new Promise((_, no) => { timer = setTimeout(() => no(NO_ANSWER), ms); timer.unref?.(); })]);
  } catch (e) {
    const why = e === NO_ANSWER ? `no answer within ${Math.round(ms / 100) / 10} s` : "the read failed";
    throw new PayError("BALANCE_UNREAD", `pay: ${what} could not be read (${why}); nothing was signed or borrowed. Try again in a moment.`, e === NO_ANSWER ? {} : { cause: e });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A response body as text, at most `max` bytes (UTF-8); the rest is cancelled, not read. `cut` says it was.
 * @returns {Promise<{ text: string, cut: boolean }>}
 */
export async function readCapped(response, max = MAX_BODY_BYTES) {
  if (!response?.body) return { text: "", cut: false };
  const reader = response.body.getReader();
  const chunks = [];
  let n = 0, cut = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (n + value.byteLength > max) { chunks.push(value.subarray(0, max - n)); n = max; cut = true; await reader.cancel().catch(() => {}); break; }
    chunks.push(value); n += value.byteLength;
  }
  const buf = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) { buf.set(c, o); o += c.byteLength; }
  return { text: new TextDecoder().decode(buf), cut };
}

const isAbort = (e) => e?.name === "AbortError" || e?.name === "TimeoutError";

/** The capped window: the merchant's maxTimeoutSeconds, at most `cap` (never above 600 s), 60 s if it names none. */
function validityWindow(asked, cap = MAX_VALIDITY_SECONDS) {
  const c = Math.min(Number(cap) > 0 ? Number(cap) : MAX_VALIDITY_SECONDS, MAX_VALIDITY_SECONDS);
  const a = Number(asked);
  return Number.isSafeInteger(a) && a > 0 ? Math.min(a, c) : Math.min(60, c);
}

/**
 * An ethers v6 Signer as the `ClientEvmSigner` @x402/evm expects ({address, signTypedData({domain, types,
 * primaryType, message})}). A viem account already has that shape and is returned as is: a LocalAccount, or a smart
 * account (viem's toSmartAccount, `type: "smart"`, which also has getAddress; Alchemy's Modular Account v2, Go mode's,
 * is one). A smart account signs as the account: its ERC-1271 signature, which the Priors facilitator takes once the
 * account is deployed (an undeployed one's ERC-6492 wrapper is refused, as USDG does not read it).
 * @param {any} signer
 * @param {string} [address]  the signer's address, if already known (ethers signers resolve it asynchronously)
 */
export function toX402Signer(signer, address) {
  if (signer && typeof signer.address === "string" && typeof signer.signTypedData === "function" && (typeof signer.getAddress !== "function" || signer.type === "smart")) return signer;
  const addr = address || signer?.address;
  if (!addr || !ethers.isAddress(addr)) throw new PayError("NO_SIGNER", "toX402Signer: the signer's address is needed (pass it, or use an ethers Wallet)");
  return {
    address: ethers.getAddress(addr),
    async signTypedData({ domain, types, message }) {
      const t = { ...types };
      delete t.EIP712Domain;
      return signer.signTypedData(domain, t, message);
    },
  };
}

/**
 * `ExactEvmScheme` (client) for USDG on eip155:4663 (and USDC on Base, where the caller registers it) that never signs
 * an authorization valid for more than `maxValiditySeconds` (≤ 600), whatever `maxTimeoutSeconds` the 402 names. The
 * signed window is capped; the payload's `accepted` stays the merchant's requirement verbatim (the resource server
 * matches it field for field). A requirement without `extra.name/version` is signed on the domain of its network's
 * token (networks.mjs: "USD Coin"/"2" on Base), and on USDG's own domain on any network not listed there.
 */
export class CappedExactEvmScheme {
  /** @param {any} signer ClientEvmSigner (or an ethers Wallet) @param {{ maxValiditySeconds?: number }} [o] */
  constructor(signer, { maxValiditySeconds = MAX_VALIDITY_SECONDS } = {}) {
    this.scheme = "exact";
    this.inner = new ExactEvmScheme(signer && typeof signer.getAddress === "function" ? toX402Signer(signer) : signer);
    this.maxValiditySeconds = maxValiditySeconds;
  }
  async createPaymentPayload(x402Version, requirements, context) {
    if (requirements?.extra?.assetTransferMethod && requirements.extra.assetTransferMethod !== "eip3009") throw new PayError("UNSUPPORTED_TRANSFER_METHOD", "only EIP-3009 authorizations are signed for USDG");
    const extra = { ...(requirements.extra || {}) };
    const domain = networkOf(requirements?.network)?.eip712 ?? robinhood.eip712;
    if (!extra.name) extra.name = domain.name;
    if (!extra.version) extra.version = domain.version;
    const signed = { ...requirements, maxTimeoutSeconds: validityWindow(requirements.maxTimeoutSeconds, this.maxValiditySeconds), extra };
    return this.inner.createPaymentPayload(x402Version, signed, context);
  }
}

/**
 * An `x402Client` that pays USDG on eip155:4663 only (and USDC on Base when `networks` names it): capped signing
 * window, and a spend control that allows only each enabled network's own token (networks.mjs; `asset` overrides USDG
 * for a fork or test token) and refuses any requirement above `maxPrice` (atomic units of the 6-decimal dollar token,
 * or "$0.10"; default 0.10), for callers that never borrow.
 * Its `wrapFetch(fetch)` is @x402/fetch's wrapper over it that keeps one payment per purchase across calls, as
 * createPayer does: a request sent again, after a merchant took the payment and dropped its answer, resends the payment
 * signed for it and signs none; and, as createPayer's pay(), it follows no redirect unless the caller's `init.redirect`
 * says so (keepOnePayment, below). Its `await wrapMCPClient(mcpClient, options, { server })` is @x402/mcp's client
 * over it under the same rule: a tool call sent again (the same server, tool and arguments), after the server took the
 * payment and the answer was lost, resends it, and so does @x402/mcp's own retry within a call (keepOneMcpPayment).
 * `wrapFetchWithPayment(fetch, client)` and `wrapMCPClientWithPayment(mcpClient, client)` never show the client the
 * request or the call, so over the client alone they still sign a new payment on every call, retries included, each
 * within `maxPrice`; and `wrapFetchWithPayment` follows redirects as fetch does unless its init says
 * `redirect: "manual"`: it pays a 402 at a redirect's target, to the payee that 402 names, and a redirect answering the
 * paid request carries the signed header on. For borrowing, a pending loop or the signed headers, use
 * createPayer().pay().
 * @param {{ signer: any, maxPrice?: bigint|number|string, maxValiditySeconds?: number, asset?: string, networks?: string[] }} o
 */
export function createUsdgClient({ signer, maxPrice = DEFAULT_MAX_PRICE, maxValiditySeconds = MAX_VALIDITY_SECONDS, asset = robinhood.usdg, x402Signer, networks = DEFAULT_PAY_NETWORKS } = {}) {
  const cap = toAtomicUsdg(maxPrice, "maxPrice");
  const scheme = new CappedExactEvmScheme(x402Signer || signer, { maxValiditySeconds });
  const client = new x402Client();
  const allowedAssets = [];
  // Base is registered only when enabled: by default the client knows no network but Robinhood Chain.
  for (const id of payNetworks(networks)) {
    client.register(id, scheme);
    allowedAssets.push({ network: id, asset: id === robinhood.network ? asset : networkOf(id).asset, maxAmountPerPayment: cap.toString() });
  }
  const payments = keptPayments(client);
  client.wrapFetch = keepOnePayment(client, payments); // the client's own fetch, one payment per purchase
  client.wrapMCPClient = keepOneMcpPayment(client, payments); // and its own MCP client, under the same rules
  return client.setSpendControls({ allowedAssets });
}

/** The payments one client keeps at once, for its fetch and its MCP clients together: signed, and not known to be
 *  settled. */
const MAX_KEPT_PAYMENTS = 1000;

/**
 * The payments one createUsdgClient (or createPriorsClient) client keeps, by purchase, for its `wrapFetch` and its
 * `wrapMCPClient` alike: the rule createPayer keeps for its own. `who` names the client in its refusals. A payment's
 * end is its EIP-3009 `validBefore`, or its Permit2 `deadline` (createPriorsClient's, from 0.11.1).
 *   - `take(purchase, paymentRequired)` gives the payment kept for that purchase, or signs one through the client (its
 *     spend controls, `maxPrice`, and its hooks, like any) and keeps it. A kept payment is sent again, never signed
 *     again, whatever the next 402 asks; it is kept before its signature is awaited, so a second call for the same
 *     purchase waits for the first's. A signature that fails keeps nothing.
 *   - `served(purchase, kept)` ends a purchase once the call that carried its payment was answered (a 2xx, or an MCP
 *     result that is not an error): the next call is a new purchase. A payment is also dropped at its validBefore
 *     plus SKEW_SECONDS, when it can no longer settle.
 *   - At most MAX_KEPT_PAYMENTS at once: past that a new purchase is refused, TOO_MANY_UNSETTLED, before anything is
 *     signed. None is evicted: a payment forgotten is one signed again.
 * SHORTCUT: kept in this process's memory, at a fixed count. A restart forgets them (P-15's class, as createPayer
 * without onSigned), and a client with 1,000 payments unsettled at once refuses new purchases until one settles or
 * expires (at most 660 s). Upgrade trigger: a caller that needs either: an onSigned record as createPayer's, or a cap
 * of its own.
 */
function keptPayments(client, who = "createUsdgClient") {
  const kept = new Map(); // keccak256(purchase) -> { payload: Promise<PaymentPayload>, validBefore }
  return {
    who,
    async take(purchase, paymentRequired) {
      const nowS = Math.floor(Date.now() / 1000);
      for (const [k, v] of kept) if (v.validBefore + SKEW_SECONDS <= nowS) kept.delete(k);
      let out = kept.get(purchase);
      if (out) return out;
      if (kept.size >= MAX_KEPT_PAYMENTS) throw new PayError("TOO_MANY_UNSETTLED", `${who}: ${MAX_KEPT_PAYMENTS} payments of this client may still settle; nothing is signed for a new purchase until one settles or expires`);
      // kept before its signature is awaited: a second call for the same purchase waits for this one
      out = { payload: client.createPaymentPayload(paymentRequired), validBefore: Infinity };
      kept.set(purchase, out);
      try {
        const p = (await out.payload)?.payload;
        const validBefore = Number(p?.authorization?.validBefore ?? p?.permit2Authorization?.deadline);
        out.validBefore = Number.isSafeInteger(validBefore) ? validBefore : nowS + MAX_VALIDITY_SECONDS;
      } catch (e) {
        if (kept.get(purchase) === out) kept.delete(purchase); // nothing was signed
        throw e;
      }
      return out;
    },
    served(purchase, out) {
      if (kept.get(purchase) === out) kept.delete(purchase);
    },
  };
}

/**
 * createUsdgClient's `wrapFetch(fetchImpl = globalThis.fetch)`: @x402/fetch's `wrapFetchWithPayment` over the client,
 * keeping one payment per purchase across calls (keptPayments). The wrapper alone never shows the client the request,
 * so it signed a new payment on every call, a retry after a merchant took the payment and dropped its answer included:
 * two authorizations for one purchase, both cashable (GHSA-mc5r-55xj-wp6w).
 *   - A purchase is purchaseKey(request), the request as the merchant reads it (P-24): the same request again, or one
 *     purchaseKey merges, is the same purchase; any other (another URL, method or body, or a spelling purchaseKey keeps
 *     apart) is a new one, signed under the client's spend controls (`maxPrice`) and run through its hooks like any.
 *   - The payment signed for a purchase is sent again, never signed again, for every call of that purchase until a 2xx
 *     answers the request that carried it (settled: the next call is a new purchase), or until its validBefore plus
 *     SKEW_SECONDS (it can no longer settle). Whatever the merchant's next 402 asks; within one call too (a response
 *     hook's `recovered`); and for two calls at once (the second waits for the first's signature).
 *   - No redirect is followed unless the caller's `init.redirect` says so (asRequest, pay()'s rule): a 3xx is the
 *     answer, so a redirect never leads to a payment, and a signed header never travels to a host the caller did not
 *     name. fetch's own default, `follow`, paid a 302 to another host's 402 and forwarded PAYMENT-SIGNATURE on a 307.
 */
function keepOnePayment(client, payments) {
  return (fetchImpl = globalThis.fetch) => {
    if (typeof fetchImpl !== "function") throw new PayError("NO_FETCH", `${payments.who}: wrapFetch needs a fetch implementation`);
    return async (input, init) => {
      // no redirect followed unless the caller's `init.redirect` names one, as pay(): a 3xx is the answer, so a payment
      // is never made to, nor a signed header sent to, a host the caller did not name (P-3's rule)
      const request = asRequest(input, init);
      const purchase = ethers.id(await purchaseKey(request));
      let used = null, refusal = null;
      // the client as the wrapper sees it in this call: all of it the client's own, but the payload is this purchase's
      const forThisCall = Object.create(client, { createPaymentPayload: { value: async (paymentRequired) => {
        try { used = await payments.take(purchase, paymentRequired); } catch (e) {
          if (e instanceof PayError && e.code === "TOO_MANY_UNSETTLED") refusal = e; // the wrapper would hide its code
          throw e;
        }
        return used.payload;
      } } });
      let response;
      try { response = await wrapFetchWithPayment(fetchImpl, forThisCall)(request); } catch (e) { throw refusal ?? e; }
      if (used && response.ok) payments.served(purchase, used);
      return response;
    };
  };
}

/** Per MCP client object, the server it stands for in a purchase when its caller names none (wrapMCPClient). */
const mcpServerIds = new WeakMap();
let mcpServerCount = 0;

/**
 * A tool call as a purchase, hashed as purchaseKey's are: the server, the tool's name and its arguments by their JSON
 * value (canonicalJson: key order, whitespace and how a number is written do not count). "mcp:" is no HTTP method, so
 * no request's purchaseKey can be one. Arguments JSON cannot write (a BigInt, a cycle) throw, and nothing is signed:
 * the MCP SDK could not send them either.
 */
function mcpPurchase(server, tool, args) {
  return ethers.id(`mcp: ${JSON.stringify(server)} ${JSON.stringify(String(tool))} ${canonicalJson(JSON.stringify(args ?? {}))}`);
}

/**
 * createUsdgClient's `wrapMCPClient(mcpClient, options, { server })`: @x402/mcp's `wrapMCPClientWithPayment(mcpClient,
 * client, options)` keeping one payment per purchase across calls (keptPayments), as `wrapFetch` keeps it. @x402/mcp
 * asks the client for a new payment on every callTool, and again on its own retry within a call (a response hook's
 * `recovered`), and never shows it the call: over the client alone, a tool call sent again after the server took the
 * payment and the answer was lost was paid twice (GHSA-mc5r-55xj-wp6w's class).
 *   - A purchase is a tool call (mcpPurchase): the server, the tool and its arguments by their JSON value. The server
 *     is `server` when the caller names one (the same name for every MCP client to that server, so a payment is kept
 *     across a reconnect), otherwise the MCP client object (another MCP client is another server).
 *   - Its payment is sent again, never signed again, until a result that is not an error answers the call that
 *     carried it (served: the next call is a new purchase) or until its validBefore plus SKEW_SECONDS; whatever the
 *     server's next 402 asks; within one call; for two calls at once.
 *   - @x402/mcp shows each call to its `onPaymentRequired` hooks with the very 402 it then asks the client to pay. The
 *     first hook, this wrapper's (registered before the caller can add any), ties that 402 to its call's purchase and
 *     returns nothing, so the call goes on as @x402/mcp runs it (its approval, `onPaymentRequested`, and the caller's
 *     hooks). A 402 not tied to a call is refused, MCP_CALL_UNKEYED, before anything is signed: no payment this
 *     wrapper cannot keep is made through it. Its `onAfterPayment` hook ends a served purchase.
 * Async: @x402/mcp is an optional peer dependency, loaded on the first call (NO_X402_MCP when it is not installed).
 */
function keepOneMcpPayment(client, payments) {
  return async (mcpClient, options, { server } = {}) => {
    if (!mcpClient || typeof mcpClient.callTool !== "function") throw new PayError("NO_MCP_CLIENT", `${payments.who}: wrapMCPClient needs an MCP client (@modelcontextprotocol/sdk's Client)`);
    if (server !== undefined && (typeof server !== "string" || server === "")) throw new PayError("BAD_MCP_SERVER", `${payments.who}: wrapMCPClient's \`server\` names the MCP server for every client to it (its URL, say): a non-empty string`);
    let wrapMCPClientWithPayment;
    try { ({ wrapMCPClientWithPayment } = await import("@x402/mcp")); } catch (e) {
      throw new PayError("NO_X402_MCP", `${payments.who}: wrapMCPClient needs @x402/mcp, an optional peer dependency (npm install @x402/mcp)`, { cause: e });
    }
    if (server === undefined && !mcpServerIds.has(mcpClient)) mcpServerIds.set(mcpClient, ++mcpServerCount);
    const serverId = server !== undefined ? `named ${server}` : `client ${mcpServerIds.get(mcpClient)}`;
    const purchases = new WeakMap(); // a 402 @x402/mcp is about to have paid -> the purchase of the call it answered
    const sent = new WeakMap(); // a payment handed to @x402/mcp -> { purchase, kept }
    // the client as @x402/mcp sees it: all of it the client's own, but the payload is the call's purchase's
    const forMcp = Object.create(client, { createPaymentPayload: { value: async (paymentRequired) => {
      const purchase = paymentRequired && typeof paymentRequired === "object" ? purchases.get(paymentRequired) : undefined;
      if (purchase === undefined) throw new PayError("MCP_CALL_UNKEYED", `${payments.who}: wrapMCPClient was asked to pay a 402 it cannot tie to a tool call; nothing was signed`);
      const kept = await payments.take(purchase, paymentRequired);
      const payload = await kept.payload;
      sent.set(payload, { purchase, kept });
      return payload;
    } } });
    const paid = wrapMCPClientWithPayment(mcpClient, forMcp, options);
    paid.onPaymentRequired(({ toolName, arguments: args, paymentRequired }) => {
      purchases.set(paymentRequired, mcpPurchase(serverId, toolName, args));
    });
    paid.onAfterPayment(({ paymentPayload, result }) => {
      const s = sent.get(paymentPayload);
      if (s && result && !result.isError) payments.served(s.purchase, s.kept);
    });
    return paid;
  };
}

/** A payTo is a 0x address: ethers also accepts an ICAP "XE..." form, whose 30 characters the merchant chooses and
 *  pay_url would print outside its fence (own audit 2026-10-01). */
const isPayTo = (a) => typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a) && ethers.isAddress(a);
/** The `extra.paymentFlow` values @x402/core's client signs (x402Client.selectPaymentRequirements drops any other, and
 *  none at all is "authorization"). createPayer also asks core itself before anything is borrowed (GHSA-f35g). */
const CORE_PAYMENT_FLOWS = new Set(["authorization", "upfront", "escrow"]);

/**
 * First v2 `exact` requirement this payer can sign: EIP-3009, on an enabled network of the allowlist (networks.mjs;
 * `networks` defaults to Robinhood Chain only), for that network's own token by full address (`asset` on Robinhood
 * Chain, default USDG; Base USDC's pinned address on Base: a lookalike is never matched), with no EIP-712 domain but
 * that token's own (a requirement naming none is signed on it), and no `paymentFlow` x402 core does not sign (a later
 * requirement is taken instead, as core takes it). A seller that takes both is paid on Robinhood Chain.
 */
export function pickV2Requirement(accepts, asset = robinhood.usdg, { networks = DEFAULT_PAY_NETWORKS } = {}) {
  const list = Array.isArray(accepts) ? accepts : [];
  const enabled = payNetworks(networks);
  const order = enabled.includes(robinhood.network) ? [robinhood.network, ...enabled.filter((id) => id !== robinhood.network)] : enabled;
  for (const id of order) {
    const n = networkOf(id), token = id === robinhood.network ? asset : n.asset;
    const r = list.find((x) => x && x.scheme === "exact" && x.network === id && sameAddr(x.asset, token)
      && /^\d+$/.test(String(x.amount)) && isPayTo(x.payTo)
      && (!x.extra?.assetTransferMethod || x.extra.assetTransferMethod === "eip3009")
      && (x.extra?.paymentFlow == null || CORE_PAYMENT_FLOWS.has(x.extra.paymentFlow))
      && (!x.extra?.name || x.extra.name === n.eip712.name) && (!x.extra?.version || x.extra.version === n.eip712.version));
    if (r) return r;
  }
  return null;
}

/**
 * First v2 `exact` requirement for PRIORS this payer can sign: on Robinhood Chain, PRIORS by full address (`priors`), by
 * `permit2` (PRIORS has no EIP-3009), an amount of whole atomic units above 0, a 0x payTo, and no `paymentFlow` x402 core
 * does not sign. Taken only when the operator chose PRIORS (createPayer `prefer`).
 */
export function pickPriorsRequirement(accepts, priors = robinhood.priors) {
  return (Array.isArray(accepts) ? accepts : []).find((x) => x && x.scheme === "exact" && x.network === robinhood.network && sameAddr(x.asset, priors)
    && /^\d+$/.test(String(x.amount)) && BigInt(x.amount) > 0n && isPayTo(x.payTo)
    && x.extra && typeof x.extra === "object" && x.extra.assetTransferMethod === "permit2"
    && (x.extra.paymentFlow == null || CORE_PAYMENT_FLOWS.has(x.extra.paymentFlow))) || null;
}

/**
 * `ExactEvmScheme` (client) for PRIORS on eip155:4663 by Permit2 alone: the payer's Permit2 witness transfer for the
 * canonical x402ExactPermit2Proxy, to the requirement's payTo, its deadline capped at `maxValiditySeconds` (at most
 * 600 s) whatever the 402's window. No extension is signed (PRIORS has no EIP-2612, and the approval to Permit2 is the
 * operator's own: approvePermit2). Anything else is refused.
 */
export class PriorsPermit2Scheme {
  /** @param {any} signer @param {{ maxValiditySeconds?: number, priors?: string }} [o] */
  constructor(signer, { maxValiditySeconds = MAX_VALIDITY_SECONDS, priors = robinhood.priors } = {}) {
    this.scheme = "exact";
    this.inner = new ExactEvmScheme(signer && typeof signer.getAddress === "function" ? toX402Signer(signer) : signer);
    this.maxValiditySeconds = maxValiditySeconds;
    this.priors = priors;
  }
  async createPaymentPayload(x402Version, requirements) {
    if (requirements?.network !== robinhood.network || !sameAddr(requirements?.asset, this.priors) || requirements?.extra?.assetTransferMethod !== "permit2") {
      throw new PayError("UNSUPPORTED_TRANSFER_METHOD", "only PRIORS on Robinhood Chain by Permit2 is signed by this scheme");
    }
    return this.inner.createPaymentPayload(x402Version, { ...requirements, maxTimeoutSeconds: validityWindow(requirements.maxTimeoutSeconds, this.maxValiditySeconds) });
  }
}

/**
 * An `x402Client` that pays PRIORS on eip155:4663 by Permit2 only (PriorsPermit2Scheme), at most `maxPriors` a payment
 * (atomic PRIORS, or "25 PRIORS"; required, above 0). It reads nothing: the allowance to Permit2 and the balance are the
 * caller's to check (createPayer does).
 * Its `wrapFetch(fetch)` and `await wrapMCPClient(mcpClient, options, { server })` are createUsdgClient's, under the same
 * rules: one payment per purchase across calls, a payment sent again (never signed again) until a 2xx (or a result that
 * is not an error) answers it or until its Permit2 deadline plus SKEW_SECONDS, at most 1,000 kept, no redirect followed
 * unless the caller's `init.redirect` says so (0.11.1: 0.11.0's client had neither, and @x402/fetch's wrapper over it
 * signed a second authorization for a request sent again after a merchant took the payment and dropped its answer).
 * `wrapFetchWithPayment(fetch, client)` and `wrapMCPClientWithPayment(mcpClient, client)` over the client alone still
 * sign a new payment on every call, retries included, each within `maxPriors`.
 * @param {{ signer: any, maxPriors: bigint|number|string, maxValiditySeconds?: number, priors?: string, x402Signer?: any }} o
 */
export function createPriorsClient({ signer, maxPriors, maxValiditySeconds = MAX_VALIDITY_SECONDS, priors = robinhood.priors, x402Signer } = {}) {
  let cap;
  try { cap = toAtomicPriors(maxPriors ?? 0n, "maxPriors"); } catch (e) { throw new PayError("BAD_PREFER", `createPriorsClient: ${e.message}`); }
  if (cap <= 0n) throw new PayError("BAD_PREFER", "createPriorsClient: maxPriors, the most PRIORS one payment may take, must be above 0");
  const client = new x402Client();
  client.register(robinhood.network, new PriorsPermit2Scheme(x402Signer || signer, { maxValiditySeconds, priors }));
  const payments = keptPayments(client, "createPriorsClient");
  client.wrapFetch = keepOnePayment(client, payments); // as createUsdgClient's: one payment per purchase
  client.wrapMCPClient = keepOneMcpPayment(client, payments);
  return client.setSpendControls({ allowedAssets: [{ network: robinhood.network, asset: priors, maxAmountPerPayment: cap.toString() }] });
}

const PRIORS_READS = ["function balanceOf(address) view returns (uint256)", "function allowance(address owner, address spender) view returns (uint256)"];
const APPROVE_IFACE = new ethers.Interface(["function approve(address spender, uint256 amount) returns (bool)"]);

/**
 * What the operator is shown before the one approval of PRIORS to Permit2 (approvePermit2): what it lets Permit2 do,
 * what it costs, and that each payment is still signed one by one. Plain words; no figure but the amount.
 * @param {bigint|number|string} amount atomic PRIORS, or "25 PRIORS"
 */
export function permit2ApprovalPrompt(amount) {
  const a = toAtomicPriors(amount, "amount");
  return `Approve Permit2 to move up to ${formatPriors(a)} PRIORS from this wallet. This is one transaction, paid in ETH gas, made once. After it, each payment in PRIORS is a signature of its own, for one seller and one amount, and Permit2 moves nothing that was not signed. Another approval lowers it, or sets it to 0.`;
}

/**
 * The one-time approval of PRIORS to the canonical Permit2 that paying in PRIORS needs (x402's Permit2 path, Phase 1),
 * sent from `signer` at its own gas, only after `confirm(permit2ApprovalPrompt(amount))` answers true: the operator's
 * explicit yes. Refused, nothing sent: no `confirm` (BAD_CONFIRM), any answer but true (NOT_CONFIRMED), an amount of 0
 * (BAD_AMOUNT). Returns { txHash, amount } once the transaction succeeded.
 * @param {{ signer: any, amount: bigint|number|string, confirm: (prompt: string) => boolean|Promise<boolean>, priors?: string }} o
 */
export async function approvePermit2({ signer, amount, confirm, priors = robinhood.priors } = {}) {
  if (!signer || typeof signer.sendTransaction !== "function") throw new PayError("NO_SIGNER", "approvePermit2: `signer` must be an ethers v6 Signer connected to a Robinhood Chain provider; nothing was sent");
  let a;
  try { a = toAtomicPriors(amount, "amount"); } catch (e) { throw new PayError("BAD_AMOUNT", `approvePermit2: ${e.message}; nothing was sent`); }
  if (a <= 0n) throw new PayError("BAD_AMOUNT", "approvePermit2: the amount must be above 0 (an approval of 0 takes the allowance back: send that one yourself); nothing was sent");
  if (typeof confirm !== "function") throw new PayError("BAD_CONFIRM", "approvePermit2: pass `confirm(prompt)`, which shows the prompt to the wallet's operator and answers true only on their yes; nothing was sent");
  if ((await confirm(permit2ApprovalPrompt(a))) !== true) throw new PayError("NOT_CONFIRMED", "approvePermit2: the approval to Permit2 was not confirmed; nothing was sent");
  const call = { to: ethers.getAddress(priors), data: APPROVE_IFACE.encodeFunctionData("approve", [robinhood.permit2, a]) };
  const tx = await signer.sendTransaction({ ...call, ...(typeof signer.estimateGas === "function" ? await gasWithMargin(signer, await signer.estimateGas(call)) : {}) });
  let rc;
  try { rc = await tx.wait(); } catch (e) { throw minedRevert(e, tx, `approvePermit2: the approval of ${formatPriors(a)} PRIORS to Permit2`, "nothing was approved"); }
  if (!rc || Number(rc.status) !== 1) throw new PayError("APPROVE_FAILED", `approvePermit2: the approval transaction ${tx.hash} did not succeed`, { txHash: tx.hash });
  return { txHash: tx.hash, amount: a };
}

/** First v1 `exact` USDG requirement on Robinhood Chain (sdk/float.mjs `pickRequirement`). */
export function pickV1Requirement(accepts, asset = robinhood.usdg) {
  return (Array.isArray(accepts) ? accepts : []).find((r) => r && r.scheme === "exact" && ROBINHOOD_NETWORKS.has(r.network) && sameAddr(r.asset, asset)
    && /^\d+$/.test(String(r.maxAmountRequired)) && isPayTo(r.payTo)) || null;
}

/**
 * Sign a v1 X-PAYMENT for `req` (port of sdk/float.mjs `signPayment`): EIP-3009 on USDG's domain, valid from 10
 * minutes ago (clock skew) until the merchant's window capped at 600 s, base64 JSON as the Priors facilitator reads it.
 */
export async function signPaymentV1(signer, req, { now = Math.floor(Date.now() / 1000), chainId = robinhood.chainId, maxValiditySeconds = MAX_VALIDITY_SECONDS } = {}) {
  const from = await signer.getAddress();
  const authorization = {
    from,
    to: ethers.getAddress(req.payTo),
    value: String(req.maxAmountRequired),
    validAfter: String(now - 600),
    validBefore: String(now + validityWindow(req.maxTimeoutSeconds, maxValiditySeconds)),
    nonce: ethers.hexlify(ethers.randomBytes(32)),
  };
  const domain = { ...robinhood.eip712, chainId, verifyingContract: ethers.getAddress(req.asset) };
  const signature = await signer.signTypedData(domain, TRANSFER_WITH_AUTHORIZATION_TYPES, authorization);
  const json = JSON.stringify({ x402Version: 1, scheme: "exact", network: req.network, payload: { signature, authorization } });
  return Buffer.from(json, "utf8").toString("base64");
}

/** Does this response say "your payment was broadcast, not confirmed yet: send the same one again"? */
async function isPending(response) {
  if (response.status !== 402) return false;
  for (const name of ["PAYMENT-RESPONSE", "X-PAYMENT-RESPONSE"]) {
    const h = response.headers.get(name);
    if (!h) continue;
    try { if (decodePaymentResponseHeader(h)?.errorReason === "settlement_pending") return true; } catch (_) { /* not a settle response */ }
  }
  try { const b = JSON.parse((await readCapped(response.clone(), 64 * 1024)).text); return b?.pending === true || b?.errorReason === "settlement_pending"; } catch (_) { return false; }
}

function settlementOf(response) {
  for (const name of ["PAYMENT-RESPONSE", "X-PAYMENT-RESPONSE"]) {
    const h = response.headers.get(name);
    if (h) { try { return decodePaymentResponseHeader(h); } catch (_) { /* ignore */ } }
  }
  return undefined;
}

// A redirect is never followed by default: a signed payment header must not travel to a host the caller did not
// name, and a 3xx is handed back as the answer (its Location is the caller's to judge). `init.redirect ?? "manual"`,
// not a spread default: `{ redirect: undefined }` must not turn following back on (GHSA-rg6j).
const asRequest = (input, init) => new Request(input, { ...(init || {}), redirect: init?.redirect ?? "manual" });

/**
 * fetchImpl with a per-request timeout (`timeoutMs`, 0 = none) and an overall `signal`, both optional, kept with the
 * request's own signal (the caller's `init.signal`): rebuilding the request with only these two dropped it (GHSA-868j).
 * @returns {(req: Request) => Promise<Response>}
 */
function timedFetch(fetchImpl, { timeoutMs = 0, signal } = {}) {
  if (!timeoutMs && !signal) return fetchImpl;
  return (req) => {
    const signals = [req.signal, timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : null, signal || null].filter(Boolean);
    return fetchImpl(new Request(req, { signal: AbortSignal.any(signals) }));
  };
}

/**
 * Send an already-signed payment (`paymentHeaders`, e.g. {"PAYMENT-SIGNATURE": "…"}) and keep resending the SAME
 * one while the merchant answers 402 pending (x402 v2 `settlement_pending`, or a legacy `{pending:true}` body).
 * Never signs anything. Once the payment may be out, no error is thrown: a timeout or an abort is reported as
 * pending (`timedOut: true`, a synthetic 504), and any other transport error (a reset, a dropped connection) as
 * pending too (`transportError: true`, a synthetic 502, the error in `error`), with the headers to resend: the
 * merchant may have read the payment and may still settle it, so it must never be signed again.
 * @returns {Promise<{ response: Response, pending: boolean, timedOut?: boolean, transportError?: boolean, error?: unknown, paymentHeaders?: Record<string,string> }>}
 */
export async function resend(input, paymentHeaders, { init, fetchImpl = globalThis.fetch, retries = 6, sleep = defaultSleep, maxSleepMs = 30_000, timeoutMs = 0, signal } = {}) {
  const base = asRequest(input, init);
  const fx = timedFetch(fetchImpl, { timeoutMs, signal });
  const send = () => {
    const r = base.clone();
    for (const [k, v] of Object.entries(paymentHeaders)) r.headers.set(k, v);
    r.headers.set("Access-Control-Expose-Headers", "PAYMENT-RESPONSE,X-PAYMENT-RESPONSE");
    return fx(r);
  };
  const timedOut = () => ({ response: new Response(null, { status: 504, statusText: "payer timeout" }), pending: true, timedOut: true, paymentHeaders });
  let response;
  try {
    response = await send();
    for (let i = 0; i < retries && (await isPending(response)); i++) {
      if (signal?.aborted || base.signal.aborted) return timedOut();
      const after = Number(response.headers.get("retry-after"));
      await sleep(Math.min(maxSleepMs, 1000 * Math.min(30, Math.max(1, Number.isFinite(after) && after > 0 ? after : 5))));
      response = await send();
    }
  } catch (e) {
    if (isAbort(e)) return timedOut();
    return { response: new Response(null, { status: 502, statusText: "payer transport error" }), pending: true, transportError: true, error: e, paymentHeaders };
  }
  const pending = await isPending(response);
  return { response, pending, ...(pending ? { paymentHeaders } : {}) };
}

/** A JSON number by its value, every digit kept: one a double holds exactly (at most 15 significant digits, in range) as
 *  JSON.stringify writes it; any other, such as a 20-digit id or 1e400, as its significant digits and power of ten
 *  (GHSA-7m69: a double would read it the same as its neighbours, and keying such a body by its bytes made the same
 *  body, re-spelled, a second purchase). */
function canonicalNumber(n) {
  const [, sign, int, frac = "", exp = "0"] = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(n);
  const all = int + frac, trimmed = all.replace(/0+$/, ""), digits = trimmed.replace(/^0+/, "");
  if (digits === "") return "0";
  const x = Math.abs(Number(n));
  if (digits.length <= 15 && x >= 1e-300 && x < Infinity) return JSON.stringify(Number(n));
  return `${sign}${digits}e${BigInt(exp) - BigInt(frac.length) + BigInt(all.length - trimmed.length)}`;
}
/** A valid JSON text with sorted keys, no whitespace and one spelling per string and number, read from the text itself
 *  (not JSON.parse's doubles): two bodies that are the same JSON value are the same purchase. An explicit stack and a
 *  character scan, no recursion and no backtracking regex, so no valid body is too deep or too long for it (own audit
 *  2026-10-01: a body nested 10,000 deep, or a 16M-character string, fell back to its bytes and was signed twice). */
function canonicalJson(text) {
  const n = text.length;
  let i = 0;
  const ws = () => { while (i < n && (text[i] === " " || text[i] === "\t" || text[i] === "\n" || text[i] === "\r")) i++; };
  const str = () => { const s = i++; while (text[i] !== '"') i += text[i] === "\\" ? 2 : 1; i++; return JSON.parse(text.slice(s, i)); };
  const stack = []; // open containers: { obj: Map (the last of a repeated key, as JSON.parse reads it), key } or { arr }
  for (;;) {
    ws();
    let v;
    const c = text[i];
    if (c === "{") {
      i++; ws();
      if (text[i] === "}") { i++; v = "{}"; } else { const key = str(); ws(); i++; stack.push({ obj: new Map(), key }); continue; }
    } else if (c === "[") {
      i++; ws();
      if (text[i] === "]") { i++; v = "[]"; } else { stack.push({ arr: [] }); continue; }
    } else if (c === '"') v = JSON.stringify(str());
    else if (c === "-" || (c >= "0" && c <= "9")) { const s = i; while (i < n && "+-.eE0123456789".includes(text[i])) i++; v = canonicalNumber(text.slice(s, i)); }
    else { v = text.startsWith("true", i) ? "true" : text.startsWith("false", i) ? "false" : "null"; i += v.length; }
    // the value goes into its container; every container the next character closes becomes a value in turn
    for (;;) {
      const top = stack[stack.length - 1];
      if (!top) return v;
      if (top.arr) top.arr.push(v); else top.obj.set(top.key, v);
      ws();
      if (text[i++] === ",") { if (top.obj) { ws(); top.key = str(); ws(); i++; } break; }
      stack.pop();
      v = top.arr ? `[${top.arr.join(",")}]` : `{${[...top.obj.keys()].sort().map((k) => `${JSON.stringify(k)}:${top.obj.get(k)}`).join(",")}}`;
    }
  }
}
/** A URL as the merchant reads it: what WHATWG URL leaves apart but servers read alike is written one way (own audit
 *  2026-10-01): the fragment and a trailing dot of the host dropped, path escapes of unreserved characters decoded and
 *  the others in upper case (RFC 3986 6.2.2), the query as form fields sorted by name ("+" and %20 alike, repeated names
 *  kept in order) and an empty "?" dropped. Two URLs it merges at worst share one authorization, settled once. */
function purchaseUrl(url) {
  const u = new URL(url);
  u.hash = "";
  if (u.hostname.endsWith(".")) u.hostname = u.hostname.slice(0, -1);
  u.pathname = u.pathname.replace(/%[0-9a-fA-F]{2}/g, (m) => { const ch = String.fromCharCode(parseInt(m.slice(1), 16)); return /[A-Za-z0-9._~-]/.test(ch) ? ch : m.toUpperCase(); });
  if (u.search) u.searchParams.sort(); else u.search = "";
  return u.href;
}
/**
 * A purchase's identity: the method, the URL as the merchant reads it (purchaseUrl: a fragment never reaches it), and
 * the body (GHSA-xqp9), as a SHA-256: a JSON body by its value (key order and whitespace do not make a second purchase),
 * a urlencoded or multipart form by its fields, any other body by its bytes, a multipart body's without its boundary
 * (multipartBoundaries). No body: method and URL only.
 * @param {Request} req
 * @returns {Promise<string>}
 */
export async function purchaseKey(req) {
  const head = `${req.method} ${purchaseUrl(req.url)}`;
  const bytes = req.body ? new Uint8Array(await req.clone().arrayBuffer()) : new Uint8Array(0);
  if (bytes.length === 0) return head;
  const type = req.headers.get("content-type") || "";
  const essence = type.split(";")[0].trim().toLowerCase();
  let canon = null, boundaries = [], latin1;
  const asLatin1 = () => (latin1 ??= Buffer.from(bytes).toString("latin1"));
  // A form is told by its media type, before the JSON arm: a boundary or a parameter that holds "json" does not make a
  // form JSON (GHSA-79g3: such a form failed JSON.parse and was keyed by its bytes, boundary included).
  if (essence === "multipart/form-data") {
    const boundary = mediaTypeParams(type)?.get("boundary");
    const fields = boundary ? multipartFields(bytes, boundary) : null;
    if (fields !== null) canon = "form:" + fields;
    else boundaries = multipartBoundaries(asLatin1(), boundary);
  } else if (bytes[0] === 0x2d && bytes[1] === 0x2d && (boundaries = multipartBoundaries(asLatin1())).length > 0) {
    // FormData's shape under a Content-Type the caller set (urlencoded, JSON, text...): by its bytes, not as that type
  } else if (essence === "application/x-www-form-urlencoded") {
    try { const p = new URLSearchParams(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); p.sort(); canon = "urlencoded:" + p.toString(); } catch (_) { /* not UTF-8: by its bytes */ }
  } else if (/json/i.test(type)) {
    let text = null;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); JSON.parse(text); } catch (_) { text = null; /* not JSON: by its bytes */ }
    // valid JSON is keyed by its value, never by its bytes: should that ever throw, nothing is signed
    if (text !== null) canon = "json:" + canonicalJson(text);
  }
  const keyed = canon !== null ? ethers.toUtf8Bytes(canon)
    : boundaries.length > 0 ? ethers.concat([ethers.toUtf8Bytes("multipart:"), Buffer.from(boundaries.reduce((s, b) => s.split("--" + b).join(BOUNDARY_TOKEN), asLatin1()), "latin1")])
    : ethers.concat([ethers.toUtf8Bytes("raw:"), bytes]);
  return `${head} body:${ethers.sha256(keyed).slice(2)}`;
}

/** What every delimiter of a multipart body's boundary becomes in its key: no boundary has "<" or ">" (RFC 2046). */
const BOUNDARY_TOKEN = "--<boundary>";
/**
 * The boundaries a multipart body is written with, none of which may count in its key (0.11.2): undici and Bun write
 * a new random one every time a request is built, so a body keyed with it is a new purchase on every call, the same
 * FormData sent again included. They are the boundary its Content-Type names, where the body holds it, and the body's
 * own, read from its first line when the body has FormData's shape (formDataBoundary), whatever the Content-Type
 * names: undici and Bun keep a Content-Type the caller set over a FormData (`multipart/form-data` with no boundary,
 * another boundary, or another type) and write their own boundary in the body. Longest first, so that a boundary that
 * starts with another is replaced whole. Only the key changes: what is not read as fields is still keyed by its bytes.
 */
function multipartBoundaries(s, named) {
  const found = new Set();
  if (named && s.includes("--" + named)) found.add(named);
  const own = formDataBoundary(s);
  if (own !== null) found.add(own);
  return [...found].sort((a, b) => b.length - a.length);
}
/**
 * The boundary a body is written with when it has FormData's shape, as undici and Bun write every FormData: it opens
 * with a delimiter line (`--`, the boundary in RFC 2046's characters, at most 70, then only spaces or tabs up to a CRLF)
 * and ends with that boundary's close delimiter (`--`, the boundary, `--`, then only spaces or tabs and at most one
 * CRLF), or it is that close delimiter alone (an empty FormData). null otherwise: a body that only starts with "--" (a
 * text body, a hand-built body cut short) is keyed by its bytes as written.
 */
function formDataBoundary(s) {
  const m = /^--([0-9A-Za-z'()+_,\-./:=? ]{0,69}[0-9A-Za-z'()+_,\-./:=?])[ \t]*(?:\r\n|$)/.exec(s);
  if (!m) return null;
  if (m[0].length === s.length) return m[1].length > 2 && m[1].endsWith("--") ? m[1].slice(0, -2) : null; // the close delimiter alone
  const b = m[1];
  return s.slice(-(b.length + 80)).replace(/[ \t]*(?:\r\n)?$/, "").endsWith(`\r\n--${b}--`) ? b : null;
}

const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** The parameters after a header's first value (`; a=b; c="d"`), as form parsers read them: a Map by lower-case name,
 *  a quoted value unquoted, whitespace around ";" and "=" ignored (Go's and Python's parsers accept it; busboy and
 *  undici refuse such a request, so merging it costs nothing). null if a parameter does not parse, or a name repeats
 *  with another value (which one a parser takes is the parser's). A backslash in a quoted value escapes the next
 *  character, as RFC 9110 and Fetch's media-type parser read it; in a part's Content-Disposition form parsers disagree
 *  (undici's reads no escape, busboy's only \" and \\), so a name that does not close this way (FormData writes
 *  `doc\` as `name="doc\"`) is no form, keyed by its bytes without its boundary (from 0.11.2). */
function headerParams(s) {
  const params = new Map();
  const re = /[ \t]*;[ \t]*(?:([^\s=;"]+)[ \t]*=[ \t]*("(?:[^"\\]|\\[\s\S])*"|[^";]*?))?[ \t]*(?=;|$)/y;
  for (let i = 0; i < s.length; ) {
    re.lastIndex = i;
    const p = re.exec(s);
    if (!p || re.lastIndex === i) return null;
    i = re.lastIndex;
    if (p[1] === undefined) continue; // an empty ";"
    const k = p[1].toLowerCase(), v = p[2].startsWith('"') ? p[2].slice(1, -1).replace(/\\([\s\S])/g, "$1") : p[2];
    if (params.has(k) && params.get(k) !== v) return null;
    params.set(k, v);
  }
  return params;
}
/** A media type's parameters (headerParams), or null if it is not `type/subtype` followed by parameters. */
function mediaTypeParams(s) {
  const mt = /^[ \t]*[!#$%&'*+.^_`|~0-9A-Za-z-]+\/[!#$%&'*+.^_`|~0-9A-Za-z-]+[ \t]*/.exec(s);
  return mt ? headerParams(s.slice(mt[0].length)) : null;
}
/** A part's media type as form parsers read it (GHSA-3h5x): the type in lower case (text/plain when the part names
 *  none) and its charset unless it is UTF-8, the default every parser applies (busboy decodes a field by it); a
 *  file's other parameters too (undici's File.type keeps them), sorted by name. Parameter order, quoting, case and
 *  whitespace do not count. A media type that does not parse is kept as 0.2.7 wrote it. */
function partMediaType(raw, isFile) {
  if (raw === undefined) return "text/plain";
  const params = mediaTypeParams(raw);
  if (!params) return raw.toLowerCase().replace(/[ \t]*([;=])[ \t]*/g, "$1");
  const kept = [];
  for (const [k, v] of params) {
    if (k === "charset") { const c = v.toLowerCase() === "utf8" ? "utf-8" : v.toLowerCase(); if (c !== "utf-8") kept.push([k, c]); }
    else if (isFile) kept.push([k, v]);
  }
  kept.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return raw.split(";")[0].trim().toLowerCase() + kept.map(([k, v]) => `;${k}=${TOKEN.test(v) ? v : JSON.stringify(v)}`).join("");
}
/** Transfer encodings that leave the bytes as they are; any other (quoted-printable, base64) Go and Python decode. */
const IDENTITY_CTE = new Set(["7bit", "8bit", "binary"]);
/** An RFC 8187 ext-value (`charset'language'value`, the value percent-encoded) decoded as parsers decode it: UTF-8 or
 *  ISO-8859-1, the charset's case, the language and the hex digits' case not counting. null if it is not one. */
function extValue(v) {
  const m = /^([!#$&+.^_`|~0-9A-Za-z-]+)'[^']*'((?:%[0-9A-Fa-f]{2}|[!#$&+.^_`|~0-9A-Za-z-])*)$/.exec(v);
  if (!m) return null;
  const charset = m[1].toLowerCase();
  if (charset !== "utf-8" && charset !== "iso-8859-1") return null;
  const bytes = [];
  for (let i = 0; i < m[2].length; i++) {
    if (m[2][i] === "%") { bytes.push(parseInt(m[2].slice(i + 1, i + 3), 16)); i += 2; } else bytes.push(m[2].charCodeAt(i));
  }
  if (charset === "iso-8859-1") return Buffer.from(bytes).toString("latin1");
  try { return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes)); } catch (_) { return null; }
}
/**
 * A multipart/form-data body by its fields, as a form parser reads it (RFC 7578, GHSA-85hm): each part by its name,
 * its file name if it has one, its media type (partMediaType), what else a parser can read differently (a transfer
 * encoding that is not the identity, an RFC 8187 parameter such as filename*, as written) and its value's bytes, the
 * parts sorted by name (stably: repeated fields keep their order, as URLSearchParams.sort does). The boundary, the
 * preamble and the epilogue, header names' case, whether a name is quoted, parameter order and spelling, and part
 * headers no form parser reads (GHSA-cpvc) do not count. A form with no field is one form whatever its boundary: its
 * first delimiter closes it (`--`, then only spaces or tabs up to a CRLF or the end, as RFC 2046 writes a close
 * delimiter), which is what undici writes for an empty FormData, with a new random boundary every time a request is
 * built (before 0.11.1: keyed by its bytes, the same call sent again signed again). Anything else that is not a
 * well-formed form returns null, and the body is then keyed by its bytes, without its boundary (multipartBoundaries).
 */
function multipartFields(bytes, boundary) {
  const s = Buffer.from(bytes).toString("latin1");
  const d = "--" + boundary;
  const at = s.startsWith(d) ? 0 : s.indexOf("\r\n" + d);
  if (at < 0) return null;
  const segments = s.slice(at === 0 ? d.length : at + 2 + d.length).split("\r\n" + d);
  if (segments.length === 1) return /^--[ \t]*(?:\r\n|$)/.test(segments[0]) ? "[]" : null; // no part: an empty form, or none
  if (!segments.pop().startsWith("--")) return null; // no closing delimiter
  const parts = [];
  for (const seg of segments) {
    const m = /^[ \t]*\r\n([\s\S]*?)\r\n\r\n([\s\S]*)$/.exec(seg);
    if (!m) return null;
    const headers = new Map();
    for (const line of m[1].split("\r\n")) {
      const h = /^([!#$%&'*+.^_`|~0-9A-Za-z-]+):[ \t]*(.*?)[ \t]*$/.exec(line); // a folded or broken line is not a form
      if (!h) return null;
      const k = h[1].toLowerCase();
      if (k !== "content-disposition" && k !== "content-type" && k !== "content-transfer-encoding") continue; // no parser reads it
      if (headers.has(k)) return null; // two of a header a parser reads: which one it takes is the parser's
      headers.set(k, h[2]);
    }
    const cd = /^form-data(?=[ \t;]|$)/i.exec(headers.get("content-disposition") || "");
    const params = cd ? headerParams(headers.get("content-disposition").slice(cd[0].length)) : null;
    if (!params || !params.has("name")) return null;
    // filename* is the file name parsers read in place of filename (busboy, Go, undici's FormData), decoded: its
    // charset's case and its percent-encoding do not count. One that does not decode, and any other RFC 8187 parameter,
    // is kept as written, never a reason to key the form by its bytes (GHSA-79g3). Other disposition parameters no
    // parser reads.
    let filename = params.has("filename") ? params.get("filename") : null;
    const extra = [];
    for (const [k, v] of params) {
      if (!k.endsWith("*")) continue;
      const decoded = k === "filename*" ? extValue(v) : null;
      if (decoded !== null) filename = decoded; else extra.push(`${k}=${v}`);
    }
    const cte = (headers.get("content-transfer-encoding") ?? "7bit").toLowerCase();
    if (!IDENTITY_CTE.has(cte)) extra.push(`content-transfer-encoding:${cte}`);
    parts.push([params.get("name"), filename, partMediaType(headers.get("content-type"), filename !== null), extra.sort(), Buffer.from(m[2], "latin1").toString("hex")]);
  }
  parts.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return JSON.stringify(parts);
}
/** Seconds an unsettled authorization is kept past its validBefore, for clock skew between the payer and the chain. */
export const SKEW_SECONDS = 60;

/** freezes an object and everything in it (a structuredClone'd requirement: plain objects and arrays) */
function deepFreeze(o) {
  if (o && typeof o === "object" && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
}

/**
 * A payer for x402 USDG on Robinhood Chain (and, with `networks` naming Base and a `baseProvider`, USDC on Base from
 * the wallet's Base float).
 * @param {import("../index.d.ts").CreatePayerOptions} opts
 * @returns {import("../index.d.ts").Payer}
 */
export function createPayer(opts = {}) {
  const { signer, agentId, pool, termSeconds, fitTerm, beforeBorrow, beforePay, maxFee, asset, fetchImpl = globalThis.fetch, pendingRetries = 6, sleep = defaultSleep, maxSleepMs = 30_000, timeoutMs = DEFAULT_TIMEOUT_MS, signal, maxValiditySeconds = MAX_VALIDITY_SECONDS, topUp, onSigned, reserve, v5, v5Root, baseProvider, baseReserve, readTimeoutMs } = opts;
  if (!signer || typeof signer.getAddress !== "function" || typeof signer.signTypedData !== "function") {
    throw new PayError("NO_SIGNER", "createPayer: `signer` must be an ethers v6 Signer (a Wallet connected to a Robinhood Chain provider)");
  }
  if (typeof fetchImpl !== "function") throw new PayError("NO_FETCH", "createPayer: no fetch implementation");
  if (beforePay != null && typeof beforePay !== "function") throw new PayError("BAD_BEFORE_PAY", "createPayer: `beforePay` must be a function (null or undefined: off)");
  // The networks it signs for (networks.mjs): Robinhood Chain only unless the caller names another. Every network but
  // Robinhood Chain is paid from what the wallet holds there, read through that network's provider: Base's is needed.
  let networks;
  try { networks = payNetworks(opts.networks); } catch (e) { throw new PayError("BAD_NETWORK", `createPayer: ${e.message}`); }
  if (networks.includes("eip155:8453") && (!baseProvider || typeof baseProvider.call !== "function")) {
    throw new PayError("NO_PROVIDER", "createPayer: paying on Base needs `baseProvider` (a Base JSON-RPC provider: the USDC balance there is read before anything is signed)");
  }
  const maxPrice = toAtomicUsdg(opts.maxPrice ?? DEFAULT_MAX_PRICE, "maxPrice");
  const maxBorrow = toAtomicUsdg(opts.maxBorrow ?? 0n, "maxBorrow");
  // The currency the operator chose: USDG (the default, as before) or PRIORS (a seller's PRIORS offer by Permit2, at most
  // maxPriors a payment, when the allowance to Permit2 and the wallet's PRIORS cover it; USDG otherwise).
  const prefer = opts.prefer ?? "USDG";
  if (prefer !== "USDG" && prefer !== "PRIORS") throw new PayError("BAD_PREFER", 'createPayer: `prefer` is "USDG" (the default) or "PRIORS"');
  let maxPriors = 0n;
  if (prefer === "PRIORS") {
    try { maxPriors = toAtomicPriors(opts.maxPriors ?? 0n, "maxPriors"); } catch (e) { throw new PayError("BAD_PREFER", `createPayer: ${e.message}`); }
    if (maxPriors <= 0n) throw new PayError("BAD_PREFER", 'createPayer: prefer "PRIORS" needs maxPriors, the most PRIORS one payment may take (e.g. "25 PRIORS")');
  }
  // The Vantis gateway route: null (off) unless the caller names one.
  const gateway = gatewayConfig(opts.gateway);
  const http = new x402HTTPClient(new x402Client());

  const fx = timedFetch(fetchImpl, { timeoutMs, signal });
  // Each read before anything is signed or borrowed answers within this, or the payment is refused (BALANCE_UNREAD). Only
  // a positive number of milliseconds changes it (at most setTimeout's own limit): never unbounded.
  const readMs = Number(readTimeoutMs) > 0 ? Math.min(Number(readTimeoutMs), 2_147_483_647) : READ_TIMEOUT_MS;
  const resendOpts = { fetchImpl, retries: pendingRetries, sleep, maxSleepMs, timeoutMs, signal };
  // Signed authorizations not known to be settled, per purchase: until validBefore (plus clock skew) the merchant can
  // still cash one, so a later pay() for the same purchase resends it instead of signing a second.
  const unsettled = new Map();
  // One payment at a time for this wallet: two concurrent pay() calls on a short balance would each read it short and
  // each borrow the gap (private report GHSA-482p, F3). The second waits and sees the first's loan. Gateway payments
  // join the same queue.
  let queue = Promise.resolve();
  function enqueue(fn) {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  }
  const pay = (input, init) => enqueue(() => payOne(input, init));

  /** One JSON read from the gateway (its catalog and quotes): 200 only, redirects not followed, the body capped; with
   *  `missingOk`, a 404 is null (no such record). Its words are never quoted in an error: callers show these messages
   *  to a model. */
  async function getJson(url, { missingOk = false } = {}) {
    let r;
    try { r = await fx(new Request(url, { redirect: "manual", headers: { accept: "application/json" } })); } catch (e) {
      if (isAbort(e)) throw e;
      throw new PayError("GATEWAY_UNAVAILABLE", "payViaGateway: the gateway could not be reached; nothing was paid");
    }
    if (r.status === 404 && missingOk) { await r.body?.cancel().catch(() => {}); return null; }
    if (r.status !== 200) throw new PayError("GATEWAY_UNAVAILABLE", `payViaGateway: the gateway answered HTTP ${r.status} to a read; nothing was paid`);
    const { text, cut } = await readCapped(r);
    if (cut) throw new PayError("GATEWAY_UNAVAILABLE", "payViaGateway: the gateway's answer is too large; nothing was paid");
    try { return JSON.parse(text); } catch (_) { throw new PayError("GATEWAY_UNAVAILABLE", "payViaGateway: the gateway's answer is not JSON; nothing was paid"); }
  }

  /**
   * Buy from a seller in the gateway's catalog with one USDG payment on Robinhood Chain (gateway.mjs). Reads the
   * seller's record and the gateway's quote, refuses before anything is signed or borrowed what they do not allow, then
   * pays the gateway's 402 as pay() pays any Robinhood Chain merchant, at no more than the quote.
   */
  async function payViaGateway(o = {}) {
    if (!gateway) throw new PayError("GATEWAY_OFF", "payViaGateway: no gateway is configured (createPayer({ gateway: {} }) turns on the Vantis gateway); nothing was read or paid");
    const service = await findGatewayService(gateway, o, getJson);
    const quoted = checkGatewayQuote(await getJson(`${gateway.url}/api/gateway/quote/${service.serviceId}`), service, { maxPrice, maxFeeBps: gateway.maxFeeBps });
    const call = gatewayRun(gateway, service.serviceId, o.input);
    const info = { serviceId: service.serviceId, resource: service.resource, method: service.method, network: service.network, listed: service.listed, quoted };
    try {
      return { ...(await enqueue(() => payOne(call.url, call.init, { quoted, payTo: gateway.payTo }))), gateway: info };
    } catch (e) {
      if (e && typeof e === "object") e.gateway = info;
      throw e;
    }
  }

  async function payOne(input, init, route = null) {
    // A gateway call (`route`) is paid on Robinhood Chain only, whatever networks the payer signs for elsewhere.
    const callNetworks = route ? DEFAULT_PAY_NETWORKS : networks;
    const base = asRequest(input, init);
    const key = await purchaseKey(base);
    const nowS = Math.floor(Date.now() / 1000);
    for (const [k, v] of unsettled) if (v.validBefore + SKEW_SECONDS <= nowS) unsettled.delete(k);
    const out = unsettled.get(key);
    if (out) {
      const r = await resend(base, out.paymentHeaders, resendOpts);
      if (r.response.ok) unsettled.delete(key);
      const settlement = r.response.ok ? settlementOf(r.response) : undefined;
      return { ...r, paid: r.response.ok ? out.price : 0n, borrowed: 0n, loanId: null, dueAt: null, requirement: out.requirement, x402Version: out.x402Version, network: out.network, asset: out.asset, signed: { paymentHeaders: out.paymentHeaders, validBefore: out.validBefore }, resent: true, ...(settlement ? { settlement } : {}) };
    }
    const first = await fx(base.clone()); // a timeout here throws: nothing is signed yet
    if (first.status !== 402) return { response: first, paid: 0n, borrowed: 0n, loanId: null, dueAt: null };
    // The caller's cancellation (`init.signal`) and the payer's `signal`: once either has fired, nothing more is read,
    // topped up, borrowed or signed (GHSA-868j: a merchant that held its 402 past the caller's abort was paid). Once the
    // payment may be out, an abort is pending with its headers, never thrown (resend).
    const stopIfAborted = () => { base.signal.throwIfAborted(); signal?.throwIfAborted?.(); };
    stopIfAborted();

    const poolC = pool ? poolContract(pool, signer) : null;
    const usdgAddr = asset || (poolC ? await readBefore("the pool's USDG address", () => poolC.usdg(), readMs) : robinhood.usdg);
    let body;
    try { const t = (await readCapped(first)).text; body = t ? JSON.parse(t) : undefined; } catch (_) { body = undefined; }
    let paymentRequired;
    try { paymentRequired = http.getPaymentRequiredResponse((n) => first.headers.get(n), body); } catch (_) {
      if (body && body.x402Version === 2 && Array.isArray(body.accepts)) paymentRequired = body;
      else throw new PayError("BAD_402", "pay: the 402 response carries no x402 payment requirements");
    }
    const version = paymentRequired?.x402Version;
    const req = version === 2 ? pickV2Requirement(paymentRequired.accepts, usdgAddr, { networks: callNetworks }) : version === 1 && callNetworks.includes(robinhood.network) ? pickV1Requirement(paymentRequired.accepts, usdgAddr) : null;
    // Never quote the merchant's value: callers show this message to a model, outside any data fence.
    if (version !== 1 && version !== 2) throw new PayError("BAD_402", `pay: unsupported x402Version (${Number.isSafeInteger(version) ? version : `a ${typeof version}`})`);
    // PRIORS, when the operator chose it: the seller's PRIORS offer by Permit2, within maxPriors, the allowance to Permit2
    // and the wallet's PRIORS covering it (read before anything is signed). Otherwise USDG, as without `prefer`, and why.
    let preferSkipped;
    if (prefer === "PRIORS" && version === 2 && !route && callNetworks.includes(robinhood.network)) {
      const pr = pickPriorsRequirement(paymentRequired.accepts);
      if (!pr) preferSkipped = "NO_PRIORS_OFFER";
      else if (BigInt(pr.amount) > maxPriors) preferSkipped = "PRIORS_ABOVE_MAX";
      else {
        if (!signer.provider) throw new PayError("NO_PROVIDER", "pay: the signer must be connected to a Robinhood Chain provider (to read its PRIORS and its allowance to Permit2)");
        const who = await signer.getAddress();
        const t = new ethers.Contract(robinhood.priors, PRIORS_READS, signer.provider);
        const [allowance, held] = await readBefore("the wallet's PRIORS and their allowance to Permit2", () => Promise.all([t.allowance(who, robinhood.permit2), t.balanceOf(who)]), readMs);
        if (allowance < BigInt(pr.amount)) preferSkipped = "PERMIT2_ALLOWANCE";
        else if (held < BigInt(pr.amount)) preferSkipped = "PRIORS_BALANCE";
        else return payInPriors({ base, key, pr, paymentRequired, me: who, stopIfAborted });
      }
    }
    if (!req) {
      // USDG on Robinhood Chain all the same, asked for by Permit2: said so, not as another asset (no merchant text quoted)
      const permit2 = Array.isArray(paymentRequired?.accepts) && paymentRequired.accepts.some((a) => a && typeof a === "object" && a.scheme === "exact"
        && (a.network === "eip155:4663" || a.network === robinhood.network) && String(a.asset || "").toLowerCase() === String(usdgAddr).toLowerCase()
        && a.extra && typeof a.extra === "object" && a.extra.assetTransferMethod === "permit2");
      throw new PayError("NO_USDG_REQUIREMENT", permit2 ? "pay: the resource asks for USDG on Robinhood Chain by Permit2, and this payer signs USDG's own EIP-3009 transfer only"
        : `pay: the resource does not accept exact USDG on Robinhood Chain${callNetworks.includes("eip155:8453") ? " or USDC on Base" : ""}`);
    }
    // The network it is paid on, and its token (v1 is Robinhood Chain only): the payer's own values, never the merchant's text.
    const n = version === 2 ? networkOf(req.network) : ROBINHOOD_USDG;
    const onRobinhood = n.network === robinhood.network;
    const token = onRobinhood ? ethers.getAddress(usdgAddr) : n.asset;

    const price = BigInt(version === 2 ? req.amount : req.maxAmountRequired);
    // The merchant names the price. Without a cap a funded agent signs whatever a 402 asks (its whole balance).
    if (price > maxPrice) throw new PayError("PRICE_ABOVE_MAX_PRICE", `pay: price ${price} is above maxPrice ${maxPrice}; not paying`, { price, maxPrice });
    // A gateway call: the 402 may ask no more than the quote the caller's checks passed, and pay only the address the
    // caller pinned (gateway.payTo), before anything is read, topped up, borrowed or signed.
    if (route) {
      if (price > route.quoted) throw new PayError("GATEWAY_PRICE_ABOVE_QUOTE", `pay: the gateway's 402 asks ${price}, more than its quote ${route.quoted}; nothing was read, borrowed or signed`, { price, quoted: route.quoted });
      if (route.payTo && !sameAddr(req.payTo, route.payTo)) throw new PayError("GATEWAY_PAYTO_MISMATCH", "pay: the gateway's 402 names a payTo other than gateway.payTo; nothing was read, borrowed or signed");
    }

    const me = await signer.getAddress();
    // The client that will sign judges the requirement before anything is read, topped up, borrowed or signed: x402
    // core refuses at signing time what its own selection does not take, and that must never come after a loan
    // (GHSA-f35g: a paymentFlow core does not know threw once the borrow had mined). Core's words are not passed on:
    // some of its errors quote the merchant's requirements, and callers show this message to a model.
    const client = version === 2 ? createUsdgClient({ signer, maxPrice, maxValiditySeconds, asset: usdgAddr, x402Signer: toX402Signer(signer, me), networks: callNetworks }) : null;
    if (client) {
      try { client.selectPaymentRequirements(2, [req]); } catch (_) {
        throw new PayError("NO_USDG_REQUIREMENT", "pay: x402 core would not sign the requirement this payer picked; nothing was read, borrowed or signed");
      }
    }
    // The caller's last word on the payment itself, once its requirement is picked and has passed the price cap, the
    // gateway's pins and core's own selection, and before anything is read, topped up, borrowed or signed: a check of
    // the payee, an allowlist, a budget. A throw refuses the payment. The hook is shown a frozen deep copy of the
    // requirement (`extra` included): what is signed is always the payer's own `req`, so a hook that writes to what it
    // was shown changes nothing that is signed, nor the result's `paid`; the 402's top-level `extensions` (x402 v2) are
    // shown the same way (null when absent). It is also given the caller's abort (`signal`:
    // init.signal and the payer's) to stop its own reads. A PayError is passed on as the caller threw it; any other
    // error becomes BEFORE_PAY_REFUSED with the caller's message and the error as `cause`: unlike beforeBorrow (whose
    // caller already knows a loan was asked for), a pay() caller branches on PayError codes, and this one also says
    // that nothing was read, borrowed or signed.
    if (beforePay) {
      stopIfAborted();
      const signals = [base.signal, signal].filter(Boolean);
      try {
        await beforePay(Object.freeze({ requirement: deepFreeze(structuredClone(req)), extensions: deepFreeze(structuredClone(paymentRequired?.extensions ?? null)), x402Version: version, resource: base.url, price, payTo: req.payTo, network: n.network, asset: token, payer: me, signal: signals.length > 1 ? AbortSignal.any(signals) : signals[0] }));
      } catch (e) {
        if (e instanceof PayError) throw e;
        throw new PayError("BEFORE_PAY_REFUSED", `pay: beforePay refused the payment; nothing was read, borrowed or signed${e?.message ? ` (${String(e.message).slice(0, 200)})` : ""}`, { cause: e });
      }
      stopIfAborted();
    }
    let savings;
    let loan = { borrowed: 0n, loanId: null, dueAt: null };
    if (!onRobinhood) {
      // Base: paid from the wallet's Base float only. Robinhood Chain's savings, Autopay reserve and line are not
      // touched; a float short of the price is refused here, before anything is signed (phase 1: the caller tops it up
      // with bridge.mjs fundBase, in a call of its own). What the float keeps back (`baseReserve()`, e.g. a return to
      // Robinhood Chain whose authorization can still pull it) is not free: it is read BEFORE the balance, so a transfer
      // that lands in between shows in the balance (and the payment is refused), never in neither (it would be signed
      // against USDC already gone). A reserve that cannot be read throws here: nothing is signed.
      const held = typeof baseReserve === "function" ? BigInt((await baseReserve()) || 0n) : 0n;
      const float = await readBefore(`the wallet's ${n.symbol} on ${n.name}`, () => new ethers.Contract(n.asset, ERC20_ABI, baseProvider).balanceOf(me), readMs);
      if (float < price + held) {
        const free = float > held ? float - held : 0n;
        throw new PayError("BASE_FLOAT_SHORT", `pay: the wallet holds ${formatUsdg(float)} ${n.symbol} on ${n.name}${held > 0n ? `, ${formatUsdg(held)} of it kept back (${formatUsdg(free)} free)` : ""}, less than the price ${formatUsdg(price)} ${n.symbol}; nothing was signed`, { price, balance: float, reserve: held, network: n.network, asset: n.asset });
      }
    } else {
      if (!signer.provider) throw new PayError("NO_PROVIDER", "pay: the signer must be connected to a Robinhood Chain provider (to read its USDG balance)");
      const usdgC = new ethers.Contract(usdgAddr, ERC20_ABI, signer);
      let balance = await readBefore("the wallet's USDG", () => usdgC.balanceOf(me), readMs);
      // What the wallet keeps back (`reserve()`: e.g. what Autopay loans will pull in the next 24 h): a payment that would
      // cut into it is refused before anything is signed or borrowed, after the caller's own top-up had its chance.
      let kept = 0n;
      if (typeof reserve === "function") kept = BigInt((await reserve()) || 0n);
      const keptShort = () => kept > 0n && balance >= price && balance - price < kept;

      // Short: the caller's own money first (`topUp(need)`, e.g. savings), once the price is known and before any loan.
      // A failed top-up never stops the payment: it is reported in `savings` and the payment goes on as before.
      if ((balance < price || keptShort()) && typeof topUp === "function") {
        stopIfAborted();
        try { savings = await topUp(price + kept); } catch (e) { savings = { withdrawn: 0n, error: e }; }
        // A withdrawal that was sent and may still land: never borrow for money that is on its way.
        if (savings?.error?.pending || savings?.error?.code === "UNCONFIRMED") throw Object.assign(new PayError("SAVINGS_PENDING", "pay: a savings withdrawal was sent and has not confirmed yet; nothing was borrowed or signed. Try again once it has landed."), { savings });
        try { balance = await readBefore("the wallet's USDG", () => usdgC.balanceOf(me), readMs); } catch (e) { if (e && typeof e === "object") e.savings = savings; throw e; }
      }

      if (keptShort() || (kept > 0n && balance < price)) throw Object.assign(new PayError("RESERVE", `pay: this payment would cut into the ${formatUsdg(kept)} USDG kept for Autopay loans due in the next 24 h; nothing was signed or borrowed`, { price, reserve: kept }), savings ? { savings } : {});
      if (balance < price) {
        try { stopIfAborted(); loan = await borrowGap({ signer, pool: poolC, agentId, price, balance, maxBorrow, termSeconds, fitTerm, beforeBorrow, maxFee, me, v5, v5Root }); } catch (e) {
          if (savings && e && typeof e === "object") e.savings = savings; // what the top-up did is not lost with the error
          throw e;
        }
      }
    }

    // Exactly one signature for this purchase, from here on only resent. An error from here carries the loan (and,
    // once signed, the headers), so neither is lost with it.
    let paymentHeaders, validBefore;
    try {
      stopIfAborted(); // inside the try: a loan taken before the abort is carried
      if (version === 2) {
        const payload = await client.createPaymentPayload({ ...paymentRequired, accepts: [req] });
        paymentHeaders = http.encodePaymentSignatureHeader(payload);
        validBefore = Number(payload?.payload?.authorization?.validBefore);
      } else {
        const header = await signPaymentV1(signer, req, { maxValiditySeconds });
        paymentHeaders = { "X-PAYMENT": header };
        validBefore = Number(JSON.parse(Buffer.from(header, "base64").toString("utf8")).payload.authorization.validBefore);
      }
      unsettled.set(key, { paymentHeaders, validBefore, price, requirement: req, x402Version: version, network: n.network, asset: token });
      // Before the payment leaves: a caller that keeps its own record (the MCP server's state file) writes it now, so a
      // process that dies while the request is in flight cannot lose the only copy. If it cannot, the payment is not
      // sent: an unrecorded payment is one a restart would sign again (own audit 2026-10-01). This signature never leaves.
      if (typeof onSigned === "function") {
        try { await onSigned({ purchase: key, paymentHeaders, validBefore, price, requirement: req, x402Version: version, network: n.network, asset: token, borrowed: loan.borrowed, loanId: loan.loanId }); } catch (err) {
          unsettled.delete(key);
          paymentHeaders = undefined;
          throw new PayError("NOT_RECORDED", `the payment was signed but could not be recorded (${err?.message || err}), so it was not sent`, { cause: err });
        }
      }
      const r = await resend(base, paymentHeaders, resendOpts);
      if (r.response.ok) unsettled.delete(key);
      const settlement = r.response.ok ? settlementOf(r.response) : undefined;
      // `signed` is always returned once a payment is out: until validBefore the merchant can still cash it, so a
      // caller that retries must resend these headers, never sign a new payment for the same purchase.
      return { ...r, paid: r.response.ok ? price : 0n, borrowed: loan.borrowed, loanId: loan.loanId, dueAt: loan.dueAt, requirement: req, x402Version: version, network: n.network, asset: token, signed: { paymentHeaders, validBefore }, ...(settlement ? { settlement } : {}), ...(savings ? { savings } : {}), ...(preferSkipped ? { preferSkipped } : {}) };
    } catch (e) {
      if (e && typeof e === "object") Object.assign(e, { borrowed: loan.borrowed, loanId: loan.loanId, dueAt: loan.dueAt, ...(savings ? { savings } : {}), ...(paymentHeaders ? { signed: { paymentHeaders, validBefore }, requirement: req, network: n.network, asset: token } : {}) });
      throw e;
    }
  }

  /**
   * Pay `pr`, a seller's PRIORS offer by Permit2, once its checks in payOne passed: the caller's beforePay, then exactly
   * one signature (createPriorsClient), recorded (onSigned) before it leaves, resent unchanged while the merchant answers
   * pending, as a USDG payment is. No loan, savings top-up or reserve: those are USDG's.
   */
  async function payInPriors({ base, key, pr, paymentRequired, me, stopIfAborted }) {
    const price = BigInt(pr.amount), token = ethers.getAddress(robinhood.priors), network = robinhood.network;
    if (beforePay) {
      stopIfAborted();
      const signals = [base.signal, signal].filter(Boolean);
      try {
        await beforePay(Object.freeze({ requirement: deepFreeze(structuredClone(pr)), extensions: deepFreeze(structuredClone(paymentRequired?.extensions ?? null)), x402Version: 2, resource: base.url, price, payTo: pr.payTo, network, asset: token, payer: me, signal: signals.length > 1 ? AbortSignal.any(signals) : signals[0] }));
      } catch (e) {
        if (e instanceof PayError) throw e;
        throw new PayError("BEFORE_PAY_REFUSED", `pay: beforePay refused the payment; nothing was read, borrowed or signed${e?.message ? ` (${String(e.message).slice(0, 200)})` : ""}`, { cause: e });
      }
    }
    let paymentHeaders, validBefore;
    try {
      stopIfAborted();
      const client = createPriorsClient({ signer, maxPriors, maxValiditySeconds, x402Signer: toX402Signer(signer, me) });
      const payload = await client.createPaymentPayload({ ...paymentRequired, accepts: [pr] });
      paymentHeaders = http.encodePaymentSignatureHeader(payload);
      validBefore = Number(payload?.payload?.permit2Authorization?.deadline);
      unsettled.set(key, { paymentHeaders, validBefore, price, requirement: pr, x402Version: 2, network, asset: token });
      if (typeof onSigned === "function") {
        try { await onSigned({ purchase: key, paymentHeaders, validBefore, price, requirement: pr, x402Version: 2, network, asset: token, borrowed: 0n, loanId: null }); } catch (err) {
          unsettled.delete(key);
          paymentHeaders = undefined;
          throw new PayError("NOT_RECORDED", `the payment was signed but could not be recorded (${err?.message || err}), so it was not sent`, { cause: err });
        }
      }
      const r = await resend(base, paymentHeaders, resendOpts);
      if (r.response.ok) unsettled.delete(key);
      const settlement = r.response.ok ? settlementOf(r.response) : undefined;
      return { ...r, paid: r.response.ok ? price : 0n, borrowed: 0n, loanId: null, dueAt: null, requirement: pr, x402Version: 2, network, asset: token, signed: { paymentHeaders, validBefore }, ...(settlement ? { settlement } : {}) };
    } catch (e) {
      if (e && typeof e === "object") Object.assign(e, { borrowed: 0n, loanId: null, dueAt: null, ...(paymentHeaders ? { signed: { paymentHeaders, validBefore }, requirement: pr, network, asset: token } : {}) });
      throw e;
    }
  }

  return {
    pay,
    payViaGateway,
    resend: (input, paymentHeaders, init) => resend(input, paymentHeaders, { ...resendOpts, init }),
    settleLoans: (o = {}) => {
      if (!pool || agentId === undefined || agentId === null) throw new PayError("NO_POOL", "settleLoans: createPayer was given no pool/agentId");
      return settleLoans({ signer, pool, agentId, topUp, onlyInWindow: Boolean(o.onlyInWindow) });
    },
  };
}
