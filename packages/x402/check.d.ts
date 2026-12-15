// Types for "@priors/x402/check": the payer's Priors record checked on the request, in front of any x402 paywall.
import type { PriorsRecord, RecordGateOptions } from "./index.js";

export interface RecordCheckOptions extends Pick<RecordGateOptions, "source" | "checkUrl" | "rpc" | "pool" | "refuseDefaulted" | "minRepaid" | "minScore" | "cacheSeconds" | "cacheMax" | "fetchImpl"> {
  /** Serve when the record cannot be read (default false: 503 with Retry-After). */
  failOpen?: boolean;
  /** Retry-After on that 503, in seconds (default 10). */
  retryAfter?: number;
  /** Called for each request that carries a payment header, with the decision. */
  onDecision?: (d: RecordDecision) => void;
}

/** What the check decided. `ok: true` with `payer: null`: no payment header, the paywall answers. */
export interface RecordDecision {
  ok: boolean;
  /** The address the payment header names (not verified yet: the paywall verifies it), or null. */
  payer: string | null;
  record: PriorsRecord | null;
  /** priors_payer_defaulted, priors_record_too_short, priors_score_too_low, priors_payer_unknown, priors_record_unavailable. */
  reason?: string;
  message?: string;
  /** When !ok: 403 for a refused payer, 503 for a record that could not be read. */
  status?: 403 | 503;
  /** Seconds, with status 503. */
  retryAfter?: number;
}

/** Anything a request's headers can be read from: a fetch Request or Headers, a Node/Express request, a plain object. */
export type HeadersLike = Request | Headers | { headers: any } | { raw: Request } | Record<string, string | string[] | undefined>;

/** The decision for one request. Calls with the same options object share one record cache. */
export declare function checkRequest(request: HeadersLike, opts?: RecordCheckOptions): Promise<RecordDecision>;
/** Express / Connect / node:http middleware; use it before the x402 paymentMiddleware. */
export declare function requireRecord(opts?: RecordCheckOptions): (req: any, res: any, next: (err?: any) => void) => Promise<void>;
/** A fetch handler (Cloudflare Workers, Next route handlers, Bun) that checks the payer first. */
export declare function withRecord<A extends any[]>(handler: (request: Request, ...rest: A) => Response | Promise<Response>, opts?: RecordCheckOptions): (request: Request, ...rest: A) => Promise<Response>;
/** Hono middleware; use it before the x402 paymentMiddleware. */
export declare function honoRecord(opts?: RecordCheckOptions): (c: any, next: () => Promise<void>) => Promise<Response | void>;

// [x402-check-before-pay] The payer's side (growth loop batch 29's DP): a ready `beforePay` for createPayer.
import type { BeforePayInput } from "./index.js";

export interface PriorsCheckOptions {
  /** What refuses a payee: "defaulted" (a payee tied to an agent that defaulted). Default ["defaulted"]; [] refuses none for it. */
  refuse?: Array<"defaulted">;
  /** A payee whose check finds no agent with a record: "allow" (default) or "refuse". */
  noRecord?: "allow" | "refuse";
  /** Pay when the check cannot be read (default false: BEFORE_PAY_REFUSED). */
  failOpen?: boolean;
  /** The check API (default CHECK_API, https://priors.trade/api/check); https, or http on localhost. */
  checkUrl?: string;
  /** How long the check may take, in ms (default 5000). */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  /** Told each outcome; an error it throws is ignored. */
  onCheck?: (r: PriorsCheckReading) => void;
}

/** What the check found for a payee. `agents`, `identities` and `seller` are the check API's own fields, as they came
 *  (null when absent, or when the check could not be read). */
export interface PriorsCheckReading {
  payTo: string;
  outcome: "allowed" | "no_record" | "defaulted" | "unread";
  agents: Array<Record<string, any>> | null;
  identities: Record<string, any> | null;
  seller: Record<string, any> | null;
  verdict: string | null;
  /** with outcome "unread": why */
  why?: string;
}

/** A `beforePay` that reads the payee's Priors record before anything is signed. A refusal is a PayError
 *  BEFORE_PAY_REFUSED with `check` (the reading; `defaulted`: the ids of the agents that defaulted). Options it cannot
 *  read throw a TypeError here. */
export declare function priorsCheck(opts?: PriorsCheckOptions): (payment: BeforePayInput) => Promise<void>;
// [/x402-check-before-pay]
