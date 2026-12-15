// Merchant side, any x402 stack: refuse a payer with a bad Priors record in one line, in front of the paywall.
//
//   import { requireRecord } from "@priors/x402/check";
//   app.use(requireRecord({ minRepaid: 1 }));          // Express / Connect, before paymentMiddleware
//   app.use(honoRecord());                             // Hono, before paymentMiddleware
//   export default { fetch: withRecord(app.fetch) };   // Cloudflare Workers, Next route handlers, Bun
//
// `recordGate` (gate.mjs) does this inside an @x402/core x402ResourceServer (onBeforeVerify). This module does it on
// the request itself, so it works whatever runs the paywall (@x402/express, @x402/hono, @x402/next, a v1 stack, your
// own): it reads the payer from the payment header (v2 `PAYMENT-SIGNATURE`, v1 `X-PAYMENT`) with the gate's `payerOf`,
// its record through the gate's own cached reader (`recordGate(...).recordOf`), and judges it with the gate's `judge`.
//   - no payment header: nothing to judge; the request goes on, and the paywall answers 402 as before;
//   - a refused payer: 403 JSON { error: reason, message } (priors_payer_defaulted, priors_record_too_short,
//     priors_score_too_low; priors_payer_unknown for a header that names no single payer);
//   - a record that cannot be read: 503 JSON with Retry-After (fails closed), or the paywall with `failOpen: true`.
//
// It runs BEFORE the x402 middleware, so the header it reads is not verified yet. That is safe: the check can only say
// no. A payer named in a forged header gets the forger refused, or passed on to the paywall, which then verifies the
// signature and refuses a payment its sender cannot sign for. A refused payment is never verified or settled: no money
// moves. Two things would let a payer be judged on one address and pay from another, and both are refused rather than
// passed (403 priors_payer_unknown): a payload naming both EIP-3009 and Permit2 arms (payerOf: GHSA-6vjc), and a v2
// and a v1 header naming different payers (a v2 paywall reads one, a v1 paywall the other). A header that does not
// decode is refused too: whichever decoder the paywall uses, it never sees a payment the check did not judge.
import { payerOf, judge, recordGate } from "./gate.mjs";
// [x402-check-before-pay] the payer's side (priorsCheck, below)
import { PayError } from "./credit.mjs";
import { CHECK_API, recordFromCheck } from "./gate.mjs";
// [/x402-check-before-pay]

/** The headers x402 carries a payment in: v2 `PAYMENT-SIGNATURE`, v1 `X-PAYMENT`. Both are read when both are sent. */
const PAYMENT_HEADERS = ["payment-signature", "x-payment"];
const B64 = /^[A-Za-z0-9+/]*={0,2}$/; // @x402/core's own test before it decodes a payment header

/** The payment payload in a header value (base64 of JSON, as x402 clients send it), or null. */
function decodePayment(value) {
  if (!B64.test(value)) return null;
  try {
    const bin = atob(value);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch (_) { return null; }
}

/**
 * A case-blind header reader for whatever the caller has: a fetch Request or Headers (`.get`), a Node or Express
 * request (`.headers`, a plain object), a Hono request (`.raw`), or a plain object of headers. Two keys of a plain
 * object that differ only in case are read joined, as an HTTP stack joins a repeated header, so neither is dropped.
 */
function headerReader(src) {
  const h = src?.headers ?? src?.raw?.headers ?? src;
  if (h && typeof h.get === "function") return (name) => h.get(name) ?? null;
  const lower = new Map();
  if (h && typeof h === "object") {
    for (const [k, v] of Object.entries(h)) {
      if (v === undefined || v === null) continue;
      const key = k.toLowerCase(), val = Array.isArray(v) ? v.join(", ") : String(v);
      lower.set(key, lower.has(key) ? `${lower.get(key)}, ${val}` : val);
    }
  }
  return (name) => lower.get(name) ?? null;
}

/**
 * One check: options as recordGate's (source, checkUrl, rpc, pool, cacheSeconds, cacheMax, fetchImpl) and judge's
 * (refuseDefaulted, minRepaid, minScore), plus failOpen (default false), retryAfter (seconds, default 10) and
 * onDecision. Its reads go through one recordGate's cache for the check's life.
 */
function makeCheck(opts = {}) {
  const { failOpen = false, retryAfter = 10, onDecision = null, refuseDefaulted = true, minRepaid = 0, minScore = null,
    tiers: _tiers, basePrice: _basePrice, ...read } = opts; // prices are the paywall's business, not the check's
  if (!(Number.isInteger(retryAfter) && retryAfter >= 1)) throw new TypeError("record check: retryAfter must be a whole number of seconds, at least 1");
  // the same cached reader recordGate uses (and its option checks: source, minRepaid, cacheMax)
  const gate = recordGate({ ...read, refuseDefaulted, minRepaid, minScore });
  const decide = (d) => { onDecision?.(d); return d; };

  return async function check(src) {
    const get = headerReader(src);
    const sent = PAYMENT_HEADERS.map((n) => get(n)).filter((v) => typeof v === "string" && v !== "");
    if (!sent.length) return { ok: true, payer: null, record: null }; // no payment: the paywall answers 402
    const payers = sent.map((v) => payerOf(decodePayment(v)));
    if (payers.includes(null) || new Set(payers).size > 1) {
      return decide({ ok: false, status: 403, payer: null, record: null, reason: "priors_payer_unknown", message: "The payment does not name a single payer." });
    }
    const payer = payers[0];
    let record;
    try { record = await gate.recordOf(payer, get("x-priors-agent")); } catch (e) {
      // the record could not be read: refuse rather than serve on a guess, unless the merchant chose to serve
      const message = `The payer's Priors record could not be read (${e?.message || e}); try again shortly.`;
      return decide(failOpen
        ? { ok: true, payer, record: null, reason: "priors_record_unavailable", message }
        : { ok: false, status: 503, retryAfter, payer, record: null, reason: "priors_record_unavailable", message });
    }
    const j = judge(record, { refuseDefaulted, minRepaid, minScore });
    return decide(j.ok ? { ok: true, payer, record } : { ok: false, status: 403, payer, record, reason: j.reason, message: j.message });
  };
}

const checks = new WeakMap();
const DEFAULTS = {};

/**
 * The decision for one request (a fetch Request, Headers, a Node/Express request or a plain headers object):
 * { ok, payer, record, reason?, message?, status? (403 | 503 when !ok), retryAfter? }. Calls with the same options
 * object share one cache; a new object starts a new one.
 */
export function checkRequest(request, opts = DEFAULTS) {
  let check = checks.get(opts);
  if (!check) { check = makeCheck(opts); checks.set(opts, check); }
  return check(request);
}

const bodyOf = (d) => JSON.stringify({ error: d.reason, message: d.message });
function headersOf(d) {
  const h = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
  if (d.status === 503) h["retry-after"] = String(d.retryAfter);
  return h;
}
const responseOf = (d) => new Response(bodyOf(d), { status: d.status, headers: headersOf(d) });

/** Express / Connect / node:http middleware `(req, res, next)`: put it before the x402 paymentMiddleware. */
export function requireRecord(opts = {}) {
  const check = makeCheck(opts);
  return async function priorsRecord(req, res, next) {
    let d;
    try { d = await check(req); } catch (e) { return next(e); }
    if (d.ok) return next();
    res.statusCode = d.status;
    for (const [k, v] of Object.entries(headersOf(d))) res.setHeader(k, v);
    res.end(bodyOf(d));
  };
}

/** A fetch handler `(request, env?, ctx?) => Response` (Cloudflare Workers, Next route handlers, Bun) checked first. */
export function withRecord(handler, opts = {}) {
  if (typeof handler !== "function") throw new TypeError("withRecord: handler must be a function (request, env?, ctx?) => Response");
  const check = makeCheck(opts);
  return async function priorsRecord(request, ...rest) {
    const d = await check(request);
    return d.ok ? handler.call(this, request, ...rest) : responseOf(d);
  };
}

/** Hono middleware `(c, next)`: put it before the x402 paymentMiddleware. */
export function honoRecord(opts = {}) {
  const check = makeCheck(opts);
  return async function priorsRecord(c, next) {
    const d = await check(c.req.raw ?? c.req);
    if (!d.ok) return responseOf(d);
    await next();
  };
}

// [x402-check-before-pay] The payer's side (growth loop batch 29's DP): a ready `beforePay` for createPayer that reads the
// payee's Priors record before anything is read, borrowed or signed.
//
//   import { createPayer, priorsCheck } from "@priors/x402";
//   createPayer({ ..., beforePay: priorsCheck() });                       // refuse: ["defaulted"], noRecord: "allow"
//
// One GET of the check API (CHECK_API by default) for the requirement's payTo, tagged source=before (an aggregate count
// of such checks; nothing of the payer is sent). It refuses, with BEFORE_PAY_REFUSED and nothing signed:
//   - a payee tied to an agent that defaulted: any agent the address owns or declared as its wallet, the check's own
//     "defaulted" (a shared address has no single agent as its payee: every agent of it counts the same), naming up to
//     three of them with the loan and the date the check gives (record.default, where its DEFAULT_FACTS serves);
//   - with noRecord "refuse", a payee with no agent with a record (an ERC-8004 identity or a seller registered on Priors'
//     facilitator the check names is not a Priors record);
//   - a check it cannot read (an HTTP error, a body that is not a check answer, a network error, no answer within
//     timeoutMs), unless failOpen.
// The refusal states a ledger fact (a loan that defaulted, its date), never a judgement; the payee's own words never
// reach it (only its address, which the payer has read as one). onCheck is told each outcome: "allowed", "no_record",
// "defaulted" or "unread", with the check's agents, and its identities and seller as they came (null when absent).

const REFUSABLE = new Set(["defaulted"]);
const SHOWN = 3;
const agentPage = (id) => `https://priors.trade/agent?id=${id}`;
const isoOf = (s) => new Date(Number(s) * 1000).toISOString().replace(".000Z", "Z");
/** "agent #437 (https://priors.trade/agent?id=437; loan #51691, marked 2026-11-18T13:07:23Z)", the loan and the date only
 *  when the check gives them. */
function defaultedWords(a) {
  const d = a.record && a.record.default && typeof a.record.default === "object" ? a.record.default : null;
  const loan = d && Number.isSafeInteger(d.loanId) && d.loanId >= 0 ? `; loan #${d.loanId}` : "";
  const at = d && Number.isSafeInteger(d.markedAt) && d.markedAt > 0 ? `${loan ? "," : ";"} marked ${isoOf(d.markedAt)}` : "";
  return `agent #${a.agentId} (${agentPage(a.agentId)}${loan}${at})`;
}
/** "A", "A and B", "A, B and C", "A, B, C and 2 more". */
function listed(words) {
  const shown = words.slice(0, SHOWN), more = words.length - shown.length;
  if (more > 0) return `${shown.join(", ")} and ${more} more`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : shown[0];
}
const localHttp = (u) => u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);

/**
 * A `beforePay` for createPayer: { refuse = ["defaulted"], noRecord = "allow", failOpen = false, checkUrl = CHECK_API,
 * timeoutMs = 5000, fetchImpl = globalThis.fetch, onCheck = null }. Options it cannot read throw a TypeError here, never at
 * a payment.
 */
export function priorsCheck(opts = {}) {
  const { refuse = ["defaulted"], noRecord = "allow", failOpen = false, checkUrl = CHECK_API, timeoutMs = 5_000, fetchImpl = globalThis.fetch, onCheck = null } = opts;
  if (!Array.isArray(refuse) || !refuse.every((r) => REFUSABLE.has(r))) throw new TypeError(`priorsCheck: refuse must be a list of ${[...REFUSABLE].map((r) => JSON.stringify(r)).join(", ")}`);
  if (noRecord !== "allow" && noRecord !== "refuse") throw new TypeError('priorsCheck: noRecord must be "allow" or "refuse"');
  if (typeof failOpen !== "boolean") throw new TypeError("priorsCheck: failOpen must be true or false");
  if (!(Number.isFinite(timeoutMs) && timeoutMs > 0)) throw new TypeError("priorsCheck: timeoutMs must be a number of milliseconds above 0");
  let base;
  try { base = new URL(checkUrl); } catch (_) { throw new TypeError("priorsCheck: checkUrl must be a URL"); }
  if (base.protocol !== "https:" && !localHttp(base)) throw new TypeError("priorsCheck: checkUrl must be https (http only for localhost)");
  if (typeof fetchImpl !== "function") throw new TypeError("priorsCheck: fetchImpl must be a function");
  if (onCheck !== null && onCheck !== undefined && typeof onCheck !== "function") throw new TypeError("priorsCheck: onCheck must be a function");
  const refuseDefaulted = refuse.includes("defaulted");
  const tell = (r) => { if (onCheck) { try { onCheck(r); } catch (_) { /* an observer: its error is not the payment's */ } } };
  const done = " nothing was read, borrowed or signed";

  return async function priorsCheckBeforePay({ payTo, signal } = {}) {
    const u = new URL(base.href);
    u.searchParams.set("address", String(payTo).toLowerCase());
    u.searchParams.set("source", "before");
    const timeout = AbortSignal.timeout(timeoutMs);
    let body, why = null, timer;
    try {
      const late = new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error("late"), { late: true })), timeoutMs); });
      const r = await Promise.race([fetchImpl(u.href, { method: "GET", headers: { accept: "application/json" }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout }), late]);
      if (!r.ok) why = `the check API answered HTTP ${r.status}`;
      else {
        try { body = await Promise.race([r.json(), late]); } catch (e) { if (e?.late) throw e; why = `the check API answered HTTP ${r.status} with a body that is not JSON`; }
        if (why === null) recordFromCheck(body); // throws on a body that is not a check answer: unread, never "no record"
      }
    } catch (e) {
      if (signal?.aborted) throw signal.reason ?? e; // the caller stopped: not the check's answer
      why = e?.late || timeout.aborted ? `the check API did not answer within ${Math.max(1, Math.round(timeoutMs / 1000))} s` : String(e?.message || e).slice(0, 200);
    } finally { clearTimeout(timer); }
    if (why !== null) {
      tell({ payTo, outcome: "unread", why, agents: null, identities: null, seller: null, verdict: null });
      if (failOpen) return;
      throw new PayError("BEFORE_PAY_REFUSED", `pay: Priors' check of ${payTo} could not be read (${why}). priorsCheck refuses when it cannot read the check (failOpen: true pays without it):${done}`, { check: { payTo, outcome: "unread", why } });
    }
    const agents = body.agents;
    const reading = { payTo, agents, identities: body.identities ?? null, seller: body.seller ?? null, verdict: body.verdict ?? null };
    const defaulted = agents.filter((a) => a.record.defaulted === true);
    if (refuseDefaulted && defaulted.length) {
      tell({ ...reading, outcome: "defaulted" });
      const named = listed(defaulted.map(defaultedWords));
      const finds = agents.length === 1 ? `${named}, which defaulted on a Priors loan` : `${agents.length} agents tied to this address, so no single agent is the payee, and ${named} defaulted on a Priors loan`;
      throw new PayError("BEFORE_PAY_REFUSED", `pay: Priors' check of ${payTo} finds ${finds}. priorsCheck refuses a payee tied to an agent that defaulted:${done}`, { check: { ...reading, outcome: "defaulted", defaulted: defaulted.map((a) => a.agentId) } });
    }
    if (!agents.length) {
      tell({ ...reading, outcome: "no_record" });
      if (noRecord === "refuse") throw new PayError("BEFORE_PAY_REFUSED", `pay: Priors has no record for ${payTo}: its check finds no agent with a record. priorsCheck({ noRecord: "refuse" }) refuses such a payee:${done}`, { check: { ...reading, outcome: "no_record" } });
      return;
    }
    tell({ ...reading, outcome: "allowed" });
  };
}
// [/x402-check-before-pay]
