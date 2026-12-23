// Types for "@priors/x402/autopay": Autopay from the agent's own wallet through AutoRepay v2.
export declare const AUTOREPAY_ABI: string[];
/** AutoRepayV2.Status, in order: "ready", "not active", "paused", "too early", "no plan", "short", "registry down". */
export declare const AUTOPAY_STATUS: readonly string[];
export declare const AUTOPAY_WINDOW: { readonly window: number; readonly minWindow: number; readonly season: number; readonly minAge: number };
/** The AutoRepay version this package runs with (2); autopayOn refuses another (PayError AUTOREPAY_V1). */
export declare const AUTOREPAY_VERSION: number;
/** The most this package version enrolls per loan by default (stage 0: 26 USDG, a 25 USDG loan and its fee). */
export declare const AUTOPAY_STAGE_CAP: bigint;
export declare const BUDGET_LOANS: bigint;
export declare const RESERVE_SECONDS: number;

/** When a loan's repay window opens (AutoRepay.opensAt), seconds. */
export declare function repayWindow(issuedAt: number | bigint, dueAt: number | bigint, w?: { window: number; minWindow: number; season: number; minAge?: number }): { opens: number; dueAt: number };

export interface AutopayContracts { address: string; autoRepay: any; registry: any; usdg: any; vault: any | null; pool: any }
export declare function autopayContracts(o: { runner: any; address: string; registry: string; usdg: string; savingsVault?: string | null; pool: string }): AutopayContracts;

export interface AutopayLoan {
  loanId: bigint; due: bigint; issuedAt: number; dueAt: number; defaultableAt: number; owner: string;
  status: string | null; opens: number; closes: number | null; fromWallet: bigint; fromWalletSavings: bigint;
  fromOwner: bigint; fromOwnerSavings: bigint;
  /** The owner plan pulls this loan from the wallet asked about (the loan's owner is that wallet, and AutoRepayV2's owner
   *  plan takes it: on, the loan marked in its epoch or before, not held, the due within its cap, before its close);
   *  null when that plan or the mark could not be read; false for a loan another address owns. */
  ownerPull: boolean | null;
  // [autopay-self]
  /** Only when the agent's owner is its declared wallet (`ownerIsWallet`): the epoch the loan is marked in (0: not marked,
   *  null: unread), and why the owner's plan does not pay it, or null: it pays it in its window. */
  marked?: number | null;
  unpaid?: null | "another owner" | "unread" | "off" | "not marked" | "stale" | "held" | "over limit" | "closed";
}
export interface AutopayStatus {
  declared: boolean; owner: string;
  /** The declared wallet is the agent's owner itself: AutoRepay pays that address under the owner plan only, so no
   *  wallet plan of it is ever `current`, and autopayOn sets it its owner's plan (`ownerPlan`). */
  ownerIsWallet: boolean;
  // [autopay-self]
  /** Only when `ownerIsWallet`: the owner's plan, or null when it could not be read. `current`: set in the agent's current
   *  epoch (null: that epoch unread). `stale`: on, but set before the agent's owner or wallet changed: it still pays the
   *  loans marked before that, none marked since. `budget` and `short` are then this plan's. */
  ownerPlan?: { on: boolean; cap: bigint; useSavings: boolean; late: boolean; epoch: number; current: boolean | null; stale: boolean } | null;
  /** `stale`: on, but set before the agent's owner or wallet changed (enroll again); `current` excludes it, and a
   *  wallet the registry does not declare (AutoRepayV2 pays the declared wallet only). `current` is null when all but the
   *  epoch hold and AutoRepay's epoch could not be read: not known to pay (never borrow on it), still kept back for. */
  plan: { on: boolean; cap: bigint; owner: string; useSavings: boolean; late: boolean; epoch: number; current: boolean | null; stale: boolean };
  held: boolean; paused: { until: number } | null;
  allowance: { usdg: bigint; shares: bigint }; balance: bigint; budget: bigint;
  loans: AutopayLoan[]; next: AutopayLoan | null;
  short: { loanId: bigint; need: bigint; have: bigint; overCap: boolean } | null;
}
export declare function autopayStatus(c: AutopayContracts, wallet: string, agentId: bigint | number | string, o?: { now?: number }): Promise<AutopayStatus>;
/** What the wallet keeps back for Autopay loans whose window opens within `horizon` seconds (24 h): those its wallet plan
 *  pulls, and those the owner plan pulls from it (`ownerPull` true or null). */
export declare function autopayReserve(status: AutopayStatus | null, now?: number, horizon?: number): bigint;
/** The line plus a 30-day fee, rounded up to the dollar, at most `ceiling`. */
export declare function defaultCap(line: bigint | number | string, ceiling?: bigint): bigint;
/** For an agent whose owner is its declared wallet: the owner's plan (enrollOwner), then cover for each of its open loans not
 *  marked yet; `plan`, `covered` and `loans` are set then. A write whose answer was lost throws PayError
 *  AUTOPAY_UNCONFIRMED (`hash`, `unconfirmed: true`; `hashes`, the writes that mined before it), and any other error after
 *  a write carries `hashes`; one on the way to the marks, the owner's plan standing, also `enrolled`, `covered` and
 *  `unmarked`. autopayOff the same. `until` (epoch ms): nothing is sent past it (PayError AUTOPAY_NO_TIME). */
export declare function autopayOn(c: AutopayContracts, signer: any, agentId: bigint | number | string, o: { cap: bigint | number | string; useSavings?: boolean; late?: boolean; budget?: bigint | number | string; ceiling?: bigint; until?: number }): Promise<{ hashes: string[]; cap: bigint; budget: bigint; plan?: "owner"; covered?: bigint[]; loans?: Array<{ loanId: bigint; due: bigint; dueAt: number }> }>;
// [autopay-self]
/** Mark one open loan as its owner's own (AutoRepayV2.cover), so the owner's plan pays it: right after taking a loan for an
 *  agent whose owner is its declared wallet. */
export declare function autopayCover(c: AutopayContracts, signer: any, loanId: bigint | number | string, o?: { until?: number }): Promise<{ hash: string }>;
/** revoke, or revokeOwner when this address set the owner's plan; works for an address that sold the agent. */
export declare function autopayOff(c: AutopayContracts, signer: any, agentId: bigint | number | string, o?: { clearBudget?: boolean }): Promise<{ hashes: string[]; plan: "wallet" | "owner" | "both" }>;
