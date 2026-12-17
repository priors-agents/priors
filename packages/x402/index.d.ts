// Hand-written types for @priors/x402 (the package is plain ESM JavaScript).
import type { FacilitatorConfig, HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import type { x402Client } from "@x402/core/client";
import type { PaymentRequirements, SchemeNetworkClient, PaymentPayloadContext, PaymentPayloadResult, SettleResponse } from "@x402/core/types";

export interface RobinhoodConstants {
  /** CAIP-2 id: "eip155:4663". */
  readonly network: "eip155:4663";
  /** x402 v1 network name: "robinhood". */
  readonly legacyNetwork: "robinhood";
  readonly chainId: 4663;
  /** USDG address on chain 4663. */
  readonly usdg: `0x${string}`;
  readonly usdgDecimals: 6;
  /** USDG's EIP-712 domain: { name: "Global Dollar", version: "1" }. */
  readonly eip712: { readonly name: "Global Dollar"; readonly version: "1" };
  /** "https://facilitator.priors.trade" */
  readonly facilitatorUrl: string;
  /** Public JSON-RPC endpoint of Robinhood Chain. */
  readonly rpcUrl: string;
  /** PRIORS on Robinhood Chain (18 decimals; no EIP-3009 or EIP-2612: an x402 payment in it is by Permit2). */
  readonly priors: string;
  readonly priorsDecimals: number;
  /** The canonical Permit2, and the canonical x402ExactPermit2Proxy (the spender of a Permit2 payment). */
  readonly permit2: string;
  readonly permit2Proxy: string;
  /** Priors v2 CreditPoolV2. */
  readonly pool: `0x${string}`;
  /** Priors v2 CreditLensV2 (score). */
  readonly lens: `0x${string}`;
  /** ERC-8004 identity registry. */
  readonly registry: `0x${string}`;
  /** The Priors stock vault (lines backed by the agent's own stock tokens), live since 2026-09-28. */
  readonly stockVault: `0x${string}` | null;
  /** SeatVaultV5 (the owner's $PRIORS behind its agent's line), live since 2026-10-11. */
  readonly seatVaultV5: `0x${string}`;
  /** SeatVaultV5's root identity. */
  readonly seatVaultV5AgentId: number;
}
export declare const robinhood: RobinhoodConstants;
export declare const ROBINHOOD_NETWORKS: ReadonlySet<string>;
/** 100000n: 0.10 USDG. */
export declare const DEFAULT_MAX_PRICE: bigint;
/** 600 seconds. */
export declare const MAX_VALIDITY_SECONDS: number;
/** 7 days in seconds. */
export declare const DEFAULT_TERM_SECONDS: number;
export declare const TRANSFER_WITH_AUTHORIZATION_TYPES: { readonly TransferWithAuthorization: ReadonlyArray<{ name: string; type: string }> };

/** Atomic USDG, or dollars with a leading "$" ("$0.05"). A number is atomic units. */
export type UsdgAmount = bigint | number | string;
export declare function toAtomicUsdg(v: UsdgAmount, what?: string): bigint;
export declare function formatUsdg(units: bigint | number | string): string;
/** Atomic PRIORS (bigint, safe integer, digit string) or whole PRIORS written "1.5 PRIORS" (18 decimals). */
export type PriorsAmount = bigint | number | string;
export declare function toAtomicPriors(v: PriorsAmount, what?: string): bigint;
/** Atomic PRIORS as whole PRIORS without trailing zeros ("25", "1.5"). */
export declare function formatPriors(units: bigint | number | string): string;

// ---- networks ----------------------------------------------------------------------------------------------

/** A network a payer can sign for: its one token, matched by full address, and that token's EIP-712 domain. */
export interface PayNetwork {
  readonly network: "eip155:4663" | "eip155:8453";
  readonly chainId: 4663 | 8453;
  readonly name: string;
  readonly asset: `0x${string}`;
  readonly symbol: "USDG" | "USDC";
  readonly decimals: 6;
  readonly eip712: { readonly name: string; readonly version: string };
  /** Public JSON-RPC endpoint. */
  readonly rpcUrl: string;
}
/** The frozen allowlist: Robinhood Chain USDG ("Global Dollar"/"1") and Base USDC ("USD Coin"/"2"). */
export declare const NETWORKS: { readonly "eip155:4663": PayNetwork; readonly "eip155:8453": PayNetwork };
export declare const ROBINHOOD_USDG: PayNetwork;
export declare const BASE_USDC: PayNetwork;
/** ["eip155:4663"]: what a payer signs for unless told otherwise. */
export declare const DEFAULT_PAY_NETWORKS: readonly string[];
/** Across: the pinned API host and SpokePools (4663, 8453), and the spokes' quote and fill-deadline buffers (s). */
export declare const ACROSS: { readonly api: string; readonly spokes: { readonly 4663: `0x${string}`; readonly 8453: `0x${string}` }; readonly quoteTimeBuffer: number; readonly fillDeadlineBuffer: number };
/** Relay: the pinned API host, its approval proxy (the only `to` a return authorization may name), and the longest
 *  authorization accepted (s). */
export declare const RELAY: { readonly api: string; readonly receiver: `0x${string}`; readonly maxValiditySeconds: number };
export declare function networkOf(id: string): PayNetwork | null;
/** The enabled networks, checked against the allowlist (array or comma-separated string); empty: DEFAULT_PAY_NETWORKS. Throws on an unknown id. */
export declare function payNetworks(list?: string | string[] | null): readonly string[];

// ---- merchant ----------------------------------------------------------------------------------------------

/** Registers a money parser so `price: "$0.05"` on eip155:4663 becomes USDG with extra {name, version}. */
export declare function registerUsdg<S extends { registerMoneyParser: (...args: any[]) => any }>(scheme: S, opts?: { asset?: string }): S;

export interface PriorsFacilitatorOptions {
  /** Default https://facilitator.priors.trade (http allowed for localhost only). */
  url?: string;
  /** Merchant API key from POST /merchants/register; sent as `Authorization: Bearer <apiKey>`. */
  apiKey?: string;
  timeoutMs?: number;
}
/** Config for `new HTTPFacilitatorClient(...)`, with per-path auth headers {verify, settle, supported}. */
export declare function priorsFacilitator(opts?: PriorsFacilitatorOptions): FacilitatorConfig;
export declare function priorsFacilitatorClient(opts?: PriorsFacilitatorOptions): HTTPFacilitatorClient;
/** A second offer in PRIORS at the seller's own amount (x402 exact, eip155:4663, by Permit2), for a route's `accepts`. */
export declare function priorsOffer(opts: { amount: PriorsAmount; payTo: string; maxTimeoutSeconds?: number; priors?: string }): { scheme: "exact"; network: "eip155:4663"; payTo: string; price: { amount: string; asset: string; extra: { assetTransferMethod: "permit2" } }; maxTimeoutSeconds?: number };
/** Where `confirm` reads each settlement's receipt, and how long it waits for one. */
export interface ConfirmSettlementsOptions {
  /** A chain 4663 JSON-RPC endpoint. Default robinhood.rpcUrl (https; http for localhost only). */
  rpcUrl?: string;
  /** The USDG address settlements are confirmed for. Default robinhood.usdg. */
  asset?: string;
  fetch?: typeof fetch;
  /** How long to wait for the receipt, ms (default 3000; each read ends by then); past it the facilitator's answer stands. */
  waitMs?: number;
  pollMs?: number;
  /** Called when the receipt could not be read (the facilitator's success was kept). */
  onUnconfirmed?: (o: { transaction: string; reason: string }) => void;
}
/** An x402ResourceServer on the Priors facilitator with eip155:4663 priced in USDG; `confirm` reads each USDG settlement's receipt. */
export declare function createResourceServer(opts?: PriorsFacilitatorOptions & { asset?: string; facilitatorClient?: any; confirm?: boolean | ConfirmSettlementsOptions }): x402ResourceServer;

// ---- agent -------------------------------------------------------------------------------------------------

export interface CreatePayerOptions {
  /** "USDG" (the default) or "PRIORS": pay a seller's PRIORS offer by Permit2 when its amount is within `maxPriors` and
   *  the wallet's allowance to Permit2 and its PRIORS cover it; USDG otherwise, as without it (PayResult.preferSkipped). */
  prefer?: "USDG" | "PRIORS";
  /** With prefer "PRIORS" (required then, above 0): the most PRIORS one payment may take. */
  maxPriors?: PriorsAmount;
  /** ethers v6 Signer connected to a Robinhood Chain provider: the payer, and the controller of `agentId`. */
  signer: any;
  /** Priors agent id to borrow for (needed only to borrow). */
  agentId?: bigint | number | string;
  /** CreditPoolV2 address or ethers Contract (needed only to borrow), e.g. `robinhood.pool`. */
  pool?: string | any;
  /** Most one purchase may borrow; default 0 (never borrow). */
  maxBorrow?: UsdgAmount;
  /** Most one purchase may pay; default 0.10 USDG. Checked before anything is signed or borrowed. */
  maxPrice?: UsdgAmount;
  /** Loan term when borrowing; default 7 days, clamped to the pool's range (an explicit term above maxTerm is refused). */
  termSeconds?: bigint | number;
  /** `termSeconds` is the term wanted, not required: brought down to the pool's maxTerm and, on a SeatVaultV5 line, to
   *  the 10 days V5 lends for, instead of being refused. */
  fitTerm?: boolean;
  /** Called once a loan is known and before anything is sent for it; a throw refuses the borrow (nothing is sent or
   *  signed) and pay() rejects with that error. */
  beforeBorrow?: (loan: { agentId: bigint; amount: bigint; fee: bigint; term: bigint; due: bigint }) => void | Promise<void>;
  /** Called once per purchase, after the requirement is picked and passed maxPrice, the gateway's pins and x402 core's
   *  own selection, and before anything is read, topped up, borrowed or signed: a throw refuses the payment. A PayError
   *  is passed on as thrown; any other error becomes PayError BEFORE_PAY_REFUSED (the error as `cause`). null: off. */
  beforePay?: ((payment: BeforePayInput) => void | Promise<void>) | null;
  /** Refuse a loan whose fee is above this (atomic USDG). */
  maxFee?: bigint;
  /** Signed authorizations are valid at most this long (≤ 600 s, the default). */
  maxValiditySeconds?: number;
  /** USDG address override (fork or test token); default the pool's usdg(), else mainnet USDG. */
  asset?: string;
  fetchImpl?: typeof fetch;
  /** Per-request timeout in ms (default 60 000; 0 = none). A payer's payments run one at a time. */
  timeoutMs?: number;
  /** How long each read before anything is signed or borrowed may take, in ms (default READ_TIMEOUT_MS, 10 000; only a
   *  positive number changes it, never unbounded): the wallet's USDG (again after a top-up), its USDC on Base, its PRIORS
   *  and their allowance to Permit2, the pool's USDG. A read that fails or does not answer in time refuses the payment
   *  with PayError BALANCE_UNREAD: nothing is signed, borrowed or kept on file (0.11.3). */
  readTimeoutMs?: number;
  /** Aborts the whole call; once the payment is out an abort is reported as pending, never thrown. */
  signal?: AbortSignal;
  /** Resends of the SAME payment while the merchant answers pending (default 6). */
  pendingRetries?: number;
  /** Longest wait between two resends, in ms (default 30 000). */
  maxSleepMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Called with each signed payment before it is sent, so a caller can keep its own record across processes;
   *  awaited. If it throws, the payment is not sent and pay() rejects with NOT_RECORDED. */
  onSigned?: (s: { purchase: string; paymentHeaders: Record<string, string>; validBefore: number; price: bigint; requirement: any; x402Version: number; network: string; asset: string; borrowed?: bigint; loanId?: bigint | null }) => void | Promise<void>;
  /** Networks it signs for (networks.mjs); default ["eip155:4663"]. Naming "eip155:8453" pays Base USDC requirements
   *  from the wallet's USDC on Base (its Base float): no savings top-up, reserve or loan there; short of the price is
   *  BASE_FLOAT_SHORT before anything is signed. Needs `baseProvider`. */
  networks?: string[];
  /** A Base JSON-RPC provider (ethers), to read the Base float before signing; required when `networks` names Base. */
  baseProvider?: any;
  /** What the Base float keeps back from payments (e.g. a transfer back to Robinhood Chain whose authorization can
   *  still pull it), read before the float's balance: a Base payment the rest does not cover is BASE_FLOAT_SHORT before
   *  anything is signed. If it throws, nothing is signed and pay() rejects with that error. */
  baseReserve?: () => bigint | Promise<bigint>;
  /** Called once the price is known when the wallet holds less, before any loan: fund the wallet from the caller's own
   *  money (e.g. `(need) => topUpFromSavings(c, signer, need)` from "@priors/x402/savings"). Its result, or the error
   *  it threw as `{ withdrawn: 0n, error }`, is returned as `savings`; a failure never stops the payment. Also used by
   *  `settleLoans` with what all open loans need. */
  topUp?: (need: bigint) => Promise<SavingsTopUp>;
  /** What the wallet keeps back (e.g. what Autopay loans pull in the next 24 h): a payment that would cut into it is
   *  refused (PayError RESERVE) before anything is signed or borrowed. */
  reserve?: () => bigint | Promise<bigint>;
  /** SeatVaultV5 (address or contract) and its root's agent id: a borrow on a V5 line refreshes it first
   *  (credit v5BeforeBorrow). */
  v5?: string | any | null;
  v5Root?: bigint | number | string | null;
  /** The Vantis gateway (Keyring) for `payViaGateway`; off when absent. `{}` is Vantis' own (https://keyring.vantis.sh).
   *  Since 0.8.0. */
  gateway?: GatewayOptions | null | false;
}

/** The Vantis gateway: buy from a seller in Keyring's catalog (most paid in USDC on Base) with USDG on Robinhood Chain. */
export interface GatewayOptions {
  /** Gateway origin; default "https://keyring.vantis.sh". https only (plain http on loopback, for tests). */
  url?: string;
  /** Most the gateway's quote may exceed the seller's own listed price by, in basis points; default 1000 (10 %). */
  maxFeeBps?: number;
  /** When set, the only payTo a gateway 402 may name (Keyring's address, once read from a first live call). */
  payTo?: string;
}

/** Which seller a gateway purchase is for, and what to send it. */
export interface GatewayPurchase {
  /** Keyring's catalog id (svc_ and 10 hex digits); or name the seller by `resource`. */
  serviceId?: string;
  /** The seller's own URL; one catalog record must name it (and `method`, when given). */
  resource?: string;
  method?: string;
  /** Sent to Keyring as `input` in POST /x402/run {serviceId, input}, as Keyring wants it for that seller. */
  input?: unknown;
}

/** What a `topUp` did (the shape of topUpFromSavings' result; `error` when it threw). */
export interface SavingsTopUp { withdrawn: bigint; hash?: string | null; short?: bigint; saved?: bigint; inKind?: boolean; error?: unknown }

export interface PayResult {
  /** prefer "PRIORS" and paid in USDG all the same: why (no PRIORS offer, above maxPriors, the allowance to Permit2 or
   *  the wallet's PRIORS short of the amount). */
  preferSkipped?: "NO_PRIORS_OFFER" | "PRIORS_ABOVE_MAX" | "PERMIT2_ALLOWANCE" | "PRIORS_BALANCE";
  response: Response;
  /** Atomic units paid (0 unless the paid response is 2xx): USDG on Robinhood Chain, USDC on Base (both 6 decimals), or
   *  PRIORS (18 decimals) when `asset` is PRIORS (prefer "PRIORS"). */
  paid: bigint;
  /** Atomic USDG borrowed for this purchase (0 if none; always 0 on Base). */
  borrowed: bigint;
  loanId: bigint | null;
  /** Unix seconds the loan is due: repay (settleLoans) before this. */
  dueAt: bigint | null;
  requirement?: PaymentRequirements | Record<string, unknown>;
  x402Version?: 1 | 2;
  /** Once a requirement was picked: the network it is paid on ("eip155:4663" or "eip155:8453") and its token. */
  network?: string;
  asset?: string;
  /** Decoded PAYMENT-RESPONSE on success, when the merchant sent one. */
  settlement?: SettleResponse;
  /** true: the payment may still land (a "pending" answer, a timeout, or a lost connection). Resend
   *  `paymentHeaders` later with `resend`; do NOT pay again. */
  pending?: boolean;
  /** No answer within timeoutMs after the payment was sent (a synthetic 504 response). */
  timedOut?: boolean;
  /** The connection failed after the payment was sent (a synthetic 502 response; the error in `error`). */
  transportError?: boolean;
  error?: unknown;
  paymentHeaders?: Record<string, string>;
  /** Once a payment is signed: its headers and validBefore (unix seconds), whatever the outcome. */
  signed?: { paymentHeaders: Record<string, string>; validBefore: number };
  /** true: this payer already had an unsettled payment for the purchase (the method, the URL without its fragment, and
   *  the body: see purchaseKey) and sent that one again instead of signing a second. */
  resent?: boolean;
  /** When `topUp` ran: what it did. */
  savings?: SavingsTopUp;
  /** payViaGateway only: the seller (from Keyring's record), its own listed price and the gateway's quote, atomic dollars. */
  gateway?: { serviceId: string; resource: string; method: string | null; network: string | null; listed: bigint; quoted: bigint };
}

export interface Payer {
  /** fetch-like: pays an x402 USDG 402 (v2 or legacy v1 "robinhood"), borrowing the gap if allowed. `init.signal` aborts
   *  this call: before the payment is signed nothing more is read, topped up, borrowed or signed and it rejects with the
   *  abort; once the payment may be out the abort is pending, never thrown. */
  pay(input: RequestInfo | URL, init?: RequestInit): Promise<PayResult>;
  /** Buy from a seller in the Vantis gateway's catalog with one USDG payment on Robinhood Chain (needs `gateway`; else
   *  GATEWAY_OFF). The seller's record and the gateway's quote are checked first (maxPrice; maxFeeBps over the seller's
   *  listed price); the gateway's 402 is then paid as `pay` pays a Robinhood Chain merchant, at no more than the quote. */
  payViaGateway(purchase: GatewayPurchase): Promise<PayResult>;
  /** Resend an already-signed payment (from a pending result); never signs. */
  resend(input: RequestInfo | URL, paymentHeaders: Record<string, string>, init?: RequestInit): Promise<{ response: Response; pending: boolean; timedOut?: boolean; transportError?: boolean; error?: unknown; paymentHeaders?: Record<string, string> }>;
  /** Repay open loans, earliest due first, while the wallet covers them. */
  /** `onlyInWindow`: only loans whose repay window (repayWindow) is open, or past due. */
  settleLoans(o?: { onlyInWindow?: boolean }): Promise<{ repaid: bigint[]; open: bigint[]; others: Array<{ loanId: bigint; openedBy: string }>; waiting?: Array<{ loanId: bigint; opens: number }>; savings?: SavingsTopUp }>;
}

/** What `beforePay` is shown: a frozen deep copy of the requirement as the merchant sent it (x402 v2 `accepts` entry,
 *  or v1; what is signed is the payer's own copy), and the payer's own reading of it (price in atomic units, network
 *  and asset as the payer will pay them). */
export interface BeforePayInput {
  readonly requirement: Readonly<Record<string, unknown>>;
  /** the 402's top-level `extensions` (x402 v2; e.g. `payee-name`), a frozen deep copy; `null` when it sent none */
  readonly extensions: Readonly<Record<string, unknown>> | null;
  x402Version: 1 | 2;
  /** the URL being bought */
  resource: string;
  price: bigint;
  payTo: string;
  /** CAIP-2, e.g. "eip155:4663" */
  network: string;
  asset: string;
  /** the address that will sign */
  payer: string;
  /** fires on the caller's init.signal or the payer's signal: stops the hook's own reads */
  signal?: AbortSignal;
}
export declare function createPayer(opts: CreatePayerOptions): Payer;

/** An x402Client for USDG on eip155:4663 with a price cap and a ≤600 s signing window (for @x402/fetch, @x402/mcp).
 *  Its `wrapFetch(fetch)` and `wrapMCPClient(mcpClient)` keep one payment per purchase across calls, and `wrapFetch`
 *  follows no redirect unless `init.redirect` says so. `wrapFetchWithPayment(fetch, client)` and
 *  `wrapMCPClientWithPayment(mcpClient, client)` never show the client the request or the tool call: over the client
 *  alone they sign a new payment on every call, retries included, and `wrapFetchWithPayment` follows redirects as
 *  `fetch` does unless its `init` says `redirect: "manual"` (it pays a 402 at a redirect's target, and a redirect
 *  answering the paid request carries the signed header on). For borrowing, a pending loop or the signed headers, use
 *  `createPayer().pay()`. */
export declare function createUsdgClient(opts: { signer: any; maxPrice?: UsdgAmount; maxValiditySeconds?: number; asset?: string; x402Signer?: any; networks?: string[] }): UsdgClient;

/** createUsdgClient's x402Client, with the fetch and the MCP client that keep one payment per purchase. */
export interface UsdgClient extends x402Client {
  /** `@x402/fetch`'s `wrapFetchWithPayment(fetchImpl, client)`, keeping one payment per purchase across calls, as
   *  `createPayer` does. A purchase is `purchaseKey(request)`: the method, the URL as the merchant
   *  reads it and the body. The payment signed for it is sent again, never signed again, until a 2xx answers it or until
   *  its `validBefore` plus `SKEW_SECONDS`; a request spelled another way, or another request, is a new purchase, signed
   *  under `maxPrice` and the client's hooks. Kept in this process's memory, at most 1,000 per client at once (its fetch
   *  and its MCP clients together): past that a new purchase rejects with a `PayError` `TOO_MANY_UNSETTLED`, nothing
   *  signed. Fetch's errors are thrown as fetch throws them; the payment they may have left is kept for the next call.
   *  No redirect is followed (0.9.1), as `createPayer().pay()`: a request goes out with `redirect: "manual"` unless
   *  `init.redirect` names another (`undefined` counts as none), and a 3xx comes back as the answer, so a redirect never
   *  leads to a payment nor carries a signed header to another host. */
  wrapFetch(fetchImpl?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>): (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  /** (0.9.1) `@x402/mcp`'s `wrapMCPClientWithPayment(mcpClient, client, options)`, keeping one payment per purchase
   *  across calls under `wrapFetch`'s rules. A purchase is a tool call: the server, the tool and its arguments by their
   *  JSON value (key order does not count). The server is `keep.server` when given (name it the same for every MCP
   *  client to that server, its URL say, and a payment is kept across a reconnect), otherwise the MCP client object.
   *  The payment signed for a call is sent again, never signed again, on every call of that purchase and on
   *  `@x402/mcp`'s own retry within a call, until a result that is not an error answers it or until its `validBefore`
   *  plus `SKEW_SECONDS`; another tool, other arguments or another server is a new purchase, signed under `maxPrice` and
   *  the client's hooks. `options` are `@x402/mcp`'s own (`autoPayment`, `onPaymentRequested`, `maxRequestTimeoutSeconds`). Kept in this process's
   *  memory, counted with the fetch's 1,000. The MCP client's errors are thrown as it throws them; the payment they may
   *  have left is kept for the next call. Rejects with a `PayError`: `NO_MCP_CLIENT`, `BAD_MCP_SERVER`, `NO_X402_MCP`
   *  (`@x402/mcp`, an optional peer dependency, is not installed); a call rejects `TOO_MANY_UNSETTLED`, or
   *  `MCP_CALL_UNKEYED` for a 402 it cannot tie to a call (nothing signed). Resolves to `@x402/mcp`'s `x402MCPClient`
   *  (typed here by the part this package names, so that these types need no `@x402/mcp`). */
  wrapMCPClient(mcpClient: unknown, options?: UsdgMCPClientOptions, keep?: { server?: string }): Promise<UsdgMCPClient>;
}

/** `@x402/mcp`'s client options, passed to it as given. */
export interface UsdgMCPClientOptions {
  autoPayment?: boolean;
  onPaymentRequested?: (context: { toolName: string; arguments: Record<string, unknown>; paymentRequired: unknown }) => boolean | Promise<boolean>;
  maxRequestTimeoutSeconds?: number;
  [option: string]: unknown;
}

/** What `wrapMCPClient` resolves to: `@x402/mcp`'s `x402MCPClient`, of which these are the parts used here. */
export interface UsdgMCPClient {
  connect(transport: unknown): Promise<void>;
  close(): Promise<void>;
  callTool(name: string, args?: Record<string, unknown>, options?: { timeout?: number; signal?: AbortSignal; resetTimeoutOnProgress?: boolean }): Promise<{ content: unknown[]; isError?: boolean; paymentResponse?: SettleResponse; paymentMade: boolean }>;
  onPaymentRequired(hook: (context: { toolName: string; arguments: Record<string, unknown>; paymentRequired: unknown }) => unknown): this;
  onBeforePayment(hook: (context: { toolName: string; arguments: Record<string, unknown>; paymentRequired: unknown }) => unknown): this;
  onAfterPayment(hook: (context: { toolName: string; paymentPayload: unknown; result: { content: unknown[]; isError?: boolean }; settleResponse?: SettleResponse }) => unknown): this;
  readonly paymentClient: x402Client;
}

export declare function resend(input: RequestInfo | URL, paymentHeaders: Record<string, string>, opts?: { init?: RequestInit; fetchImpl?: typeof fetch; retries?: number; sleep?: (ms: number) => Promise<void>; maxSleepMs?: number; timeoutMs?: number; signal?: AbortSignal }): Promise<{ response: Response; pending: boolean; timedOut?: boolean; transportError?: boolean; error?: unknown; paymentHeaders?: Record<string, string> }>;
/** A payer's per-request timeout unless `timeoutMs` says otherwise: 60 000 ms. */
export declare const DEFAULT_TIMEOUT_MS: number;
/** Merchant bodies are read at most this far: 256 KB. */
export declare const MAX_BODY_BYTES: number;
/** How long a payer waits for each read before anything is signed or borrowed unless `readTimeoutMs` says otherwise:
 *  10 000 ms (0.11.3). */
export declare const READ_TIMEOUT_MS: number;
/** Seconds an unsettled payment is kept past its validBefore, for a chain clock behind the payer's: 60. */
export declare const SKEW_SECONDS: number;
/** A purchase's identity: "METHOD url" (the URL as the merchant reads it: no fragment, query fields in name order, one
 *  spelling of each escape), plus " body:<sha256>" when there is a body (a JSON body by its value, a urlencoded or
 *  multipart form by its fields, any other body by its bytes, a multipart body's without its boundary). The key
 *  `onSigned` receives as `purchase`. */
export declare function purchaseKey(req: Request): Promise<string>;
/** A response body as text, at most `max` bytes (default MAX_BODY_BYTES); the rest is cancelled, not read. `cut` says it was. */
export declare function readCapped(response: Response | null | undefined, max?: number): Promise<{ text: string; cut: boolean }>;

export declare class CappedExactEvmScheme implements SchemeNetworkClient {
  readonly scheme: "exact";
  constructor(signer: any, opts?: { maxValiditySeconds?: number });
  createPaymentPayload(x402Version: number, requirements: PaymentRequirements, context?: PaymentPayloadContext): Promise<PaymentPayloadResult>;
}
export declare function toX402Signer(signer: any, address?: string): { address: `0x${string}`; signTypedData(m: { domain: Record<string, unknown>; types: Record<string, unknown>; primaryType: string; message: Record<string, unknown> }): Promise<`0x${string}`> };
/** First signable v2 requirement on an enabled network (default Robinhood Chain only), its token by full address,
 *  its domain the token's own and its `paymentFlow` (if any) one x402 core signs; Robinhood Chain preferred when a
 *  seller offers both. */
export declare function pickV2Requirement(accepts: unknown, asset?: string, opts?: { networks?: string[] }): PaymentRequirements | null;
export declare function pickV1Requirement(accepts: unknown, asset?: string): Record<string, any> | null;
/** First v2 `exact` PRIORS requirement on eip155:4663 by `permit2` (taken only with createPayer's prefer "PRIORS"). */
export declare function pickPriorsRequirement(accepts: unknown, priors?: string): PaymentRequirements | null;
/** ExactEvmScheme (client) for PRIORS by Permit2 alone, its deadline capped at maxValiditySeconds (at most 600 s). */
export declare class PriorsPermit2Scheme implements SchemeNetworkClient {
  constructor(signer: any, opts?: { maxValiditySeconds?: number; priors?: string });
  readonly scheme: "exact";
  createPaymentPayload(x402Version: number, requirements: PaymentRequirements): Promise<any>;
}
/** An x402Client that pays PRIORS by Permit2 only, at most `maxPriors` a payment. Its `wrapFetch(fetch)` and
 *  `wrapMCPClient(mcpClient)` (0.11.1) are createUsdgClient's, under the same rules (UsdgClient): one payment per purchase
 *  across calls, kept until a 2xx (or a result that is not an error) answers it or until its Permit2 `deadline` plus
 *  `SKEW_SECONDS`, and no redirect followed unless `init.redirect` says so. `wrapFetchWithPayment(fetch, client)` and
 *  `wrapMCPClientWithPayment(mcpClient, client)` over the client alone sign a new payment on every call, retries
 *  included, each within `maxPriors`. */
export declare function createPriorsClient(opts: { signer: any; maxPriors: PriorsAmount; maxValiditySeconds?: number; priors?: string; x402Signer?: any }): UsdgClient;
/** The plain words shown before the one approval of PRIORS to Permit2. */
export declare function permit2ApprovalPrompt(amount: PriorsAmount): string;
/** PRIORS.approve(Permit2, amount) from `signer`, only after `confirm(permit2ApprovalPrompt(amount))` answers true. */
export declare function approvePermit2(opts: { signer: any; amount: PriorsAmount; confirm: (prompt: string) => boolean | Promise<boolean>; priors?: string }): Promise<{ txHash: string; amount: bigint }>;
export declare function signPaymentV1(signer: any, req: Record<string, any>, opts?: { now?: number; chainId?: number; maxValiditySeconds?: number }): Promise<string>;

export declare class PayError extends Error {
  /** PRICE_ABOVE_MAX_PRICE, PRICE_ABOVE_MAX_BORROW, MIN_LOAN_ABOVE_MAX_BORROW, ABOVE_MAX_LOAN, TERM_OUT_OF_RANGE, FEE_TOO_HIGH, NO_POOL, NO_SIGNER, NO_PROVIDER, BAD_402, NO_USDG_REQUIREMENT, BORROW_WOULD_REVERT, BORROW_UNCONFIRMED, BAD_NETWORK, BASE_FLOAT_SHORT, BALANCE_UNREAD (a read before anything is signed failed or did not answer within `readTimeoutMs`: nothing was signed or borrowed; what the node said is `cause`), ...; "@priors/x402/bridge" adds its own (bridge.d.ts BridgeErrorCode). */
  code: string;
  /** Set on BORROW_UNCONFIRMED (the amount sent to borrow: it may have opened a loan), and on any error thrown after a loan. */
  borrowed?: bigint;
  loanId?: bigint | null;
  dueAt?: bigint | null;
  /** BORROW_UNCONFIRMED: a borrow was sent and its answer (the broadcast's or the receipt's) was lost; check the agent's loans and repay.
   *  Also REPAY_UNCONFIRMED and APPROVAL_UNCONFIRMED (repayLoan, settleLoans) and AUTOPAY_UNCONFIRMED (autopayOn, autopayOff):
   *  that write may have mined. Never set by V5's V5_REFRESH_UNCONFIRMED or V5_NOTE_UNCONFIRMED: no loan was asked for. */
  unconfirmed?: boolean;
  /** BORROW_UNCONFIRMED: the borrow's transaction hash, when it came back before the answer was lost (and the same for
   *  every *_UNCONFIRMED code). */
  hash?: string | null;
  /** AUTOPAY_UNCONFIRMED, and any other error after one of Autopay's writes: the writes that mined before it. */
  hashes?: string[];
  /** REPAY_UNCONFIRMED and APPROVAL_UNCONFIRMED: the loan's principal + fee; `approveHash`: repayLoan's approval that mined before it. */
  due?: bigint;
  approveHash?: string | null;
  /** settleLoans: the loans repaid before the error. */
  repaid?: bigint[];
  /** BASE_FLOAT_SHORT: the price and the wallet's USDC on Base; the network and token. */
  price?: bigint;
  balance?: bigint;
  /** RESERVE: the USDG kept back; BASE_FLOAT_SHORT: what `baseReserve()` kept back of the Base float (0n without it). */
  reserve?: bigint;
  network?: string;
  asset?: string;
  constructor(code: string, message: string, details?: Record<string, unknown>);
}
export declare function settleLoans(o: { signer: any; pool: string | any; agentId: bigint | number | string; topUp?: (need: bigint) => Promise<SavingsTopUp>; onlyInWindow?: boolean; now?: () => number; ownerOf?: (agentId: bigint | number | string) => Promise<string>; agentWalletOf?: (agentId: bigint | number | string) => Promise<string> }): Promise<{ repaid: bigint[]; open: bigint[]; others: Array<{ loanId: bigint; openedBy: string }>; waiting?: Array<{ loanId: bigint; opens: number }>; savings?: SavingsTopUp }>;
export { repayWindow, autopayReserve, defaultCap as autopayDefaultCap } from "./autopay.js";

/** A payer's Priors record as the record gate reads it. */
export interface PriorsRecord {
  /** Whether Priors knows this payer at all (an agent it owns, declared, or names). */
  known: boolean;
  agents: number[];
  /** True if any of the payer's agents defaulted on a Priors loan. */
  defaulted: boolean;
  /** The most loans repaid by any of the payer's agents. */
  loansRepaid: number;
  /** Priors Score v2 (api source) or the on-chain score (chain source); null when not published. */
  score: number | null;
}
export interface RecordGateOptions {
  /** "api" (default): https://priors.trade/api/check by the payer's address. "chain": pool v2 over `rpc`, for the agent the payer names in X-Priors-Agent. */
  source?: "api" | "chain";
  checkUrl?: string;
  rpc?: string;
  /** A pool other than the published one (a fork's). */
  pool?: string;
  /** Refuse payers whose agent defaulted. Default true. */
  refuseDefaulted?: boolean;
  /** Repaid loans the payer must have. Default 0. */
  minRepaid?: number;
  minScore?: number | null;
  /** Lower prices for longer records, e.g. [{ minRepaid: 3, price: "$0.01" }]; needs basePrice. */
  tiers?: Array<{ minRepaid: number; price: string }>;
  basePrice?: string | null;
  cacheSeconds?: number;
  /** At most this many payers' records are kept (default 10,000); then the expired ones go, then the oldest (0.6.4). */
  cacheMax?: number;
  fetchImpl?: typeof fetch;
  onDecision?: (d: { payer: string; record: PriorsRecord | null; ok: boolean; reason?: string; message?: string }) => void;
}
export interface RecordGate {
  /** Install on an x402ResourceServer: a payment the policy refuses is never verified or settled. Returns the server. */
  attach<S extends { onBeforeVerify(hook: any): any }>(server: S): S;
  recordOf(address: string, agentId?: number | string | null): Promise<PriorsRecord>;
  /** A dynamic route price from the stated payer's record (X-Payer, plus X-Priors-Agent for the chain source). */
  tierPrice(): (ctx: any) => Promise<string>;
  beforeVerify(ctx: any): Promise<void | { abort: true; reason: string; message?: string }>;
}
/** Check the payer's Priors record before serving: refuse defaulters, ask for a track record, price by record. */
export declare function recordGate(opts?: RecordGateOptions): RecordGate;
/** The address that signed an x402 v2 EVM payment (EIP-3009 or Permit2), or null. */
export declare function payerOf(paymentPayload: any): string | null;
/** The record in a check API answer. Throws on a body that is not one (no `agents` list, an `error`, an entry without
 *  its `record`; 0.7.1); only `agents: []` is a payer Priors does not know. */
export declare function recordFromCheck(body: any): PriorsRecord;
export declare function judge(record: PriorsRecord, policy?: { refuseDefaulted?: boolean; minRepaid?: number; minScore?: number | null }): { ok: boolean; reason?: string; message?: string };
export declare function priceFor(record: PriorsRecord, base: string, tiers?: Array<{ minRepaid: number; price: string }>): string;
export declare const CHECK_API: string;
// [x402-check-before-pay] the payer's side: a ready beforePay that reads the payee's Priors record (growth loop batch 29's DP)
export { priorsCheck } from "./check.js";
export type { PriorsCheckOptions, PriorsCheckReading } from "./check.js";
