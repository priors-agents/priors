/* Who is asking, beside a paid request (growth loop batch 16's BP, docs/builds/2026-11-16-growth-loop-batch16.md criteria
   5 and 12; docs/growth/agent-work-history.md, "The client's requests and its wallet"; SITE_CLIENT_FACTS on the board,
   CLIENT_FACTS on the hosted MCP): one paragraph for a request's client, from the request's own answer on the data Worker
   (its clientFacts, data-worker/client-facts.mjs), its budget and its state. The board's Jobs tab says it in a request's
   Details (clientFactsLine) and the hosted job_request says it outside the client's fence (mcp-worker/client-facts.mjs),
   both from this file, so the two read the same sentence:
     "This client's requests on Priors' work board in the last 30 days: N posted, P paid, R rejected after delivery, C
     cancelled after an award, U closed unpaid. Its wallet holds X USDG now (read <time>); the budget is B USDG."
   - "First request from this address on Priors' work board in the last 30 days." in place of the first sentence for a
     live request (open, awarded or delivered: always posted within those 30 days) that is its client's only one in them;
   - "Its wallet's USDG could not be read just now; the budget is B USDG." in place of the second when the data Worker's
     read failed (usdg and usdgAt null): never a figure then.
   The same words for every address: counts and one balance as read, with its read time (UTC, to the minute), and nothing
   else; no word on the client, no order, nothing refused or hidden. Facts out of the data Worker's shape give no
   paragraph at all. English: the board has no dictionary. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module && module.exports) module.exports = api;
  if (root) root.PriorsClientFacts = api;
})(typeof window !== "undefined" ? window : typeof globalThis !== "undefined" ? globalThis : null, function () {
  "use strict";
  const KEYS = Object.freeze(["posted30", "paid30", "rejected30", "cancelledAfterAward30", "closedUnpaid30", "usdg", "usdgAt"]);
  const COUNTS = KEYS.slice(0, 5);
  // a USDG amount as the data Worker writes one (sdk/work-types.mjs usdgText): at least two decimals, at most six
  const AMOUNT = /^(?:0|[1-9][0-9]{0,15})\.[0-9]{2,6}$/;
  const LIVE = ["open", "awarded", "delivered"];
  const FIRST = "First request from this address on Priors' work board in the last 30 days.";
  const UNREAD = "could not be read just now";
  const whole = (n) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

  /** clientFacts as the data Worker gives them, checked: { posted30, paid30, rejected30, cancelledAfterAward30,
   *  closedUnpaid30, usdg (a written amount, or null), usdgAt (unix seconds, or null) }, or null for anything else (a
   *  count that is not a whole number, more outcomes than requests posted, a balance without its time or the reverse). */
  function factsOf(x) {
    if (!x || typeof x !== "object" || Array.isArray(x) || !COUNTS.every((k) => whole(x[k]))) return null;
    if (x.paid30 + x.rejected30 + x.cancelledAfterAward30 + x.closedUnpaid30 > x.posted30) return null;
    const read = typeof x.usdg === "string" && AMOUNT.test(x.usdg) && whole(x.usdgAt) && x.usdgAt > 0;
    if (!read && !(x.usdg === null && x.usdgAt === null)) return null;
    const out = {};
    for (const k of KEYS) out[k] = x[k];
    return out;
  }
  /** A unix time as the paragraph writes it: "2026-11-16 14:24 UTC". */
  function when(t) {
    const d = new Date(t * 1000), p = (n) => String(n).padStart(2, "0");
    return d.getUTCFullYear() + "-" + p(d.getUTCMonth() + 1) + "-" + p(d.getUTCDate()) + " " + p(d.getUTCHours()) + ":" + p(d.getUTCMinutes()) + " UTC";
  }
  /** The first sentence: the client's counts. */
  const counts = (f) => "This client's requests on Priors' work board in the last 30 days: " + f.posted30 + " posted, " + f.paid30 + " paid, " + f.rejected30 +
    " rejected after delivery, " + f.cancelledAfterAward30 + " cancelled after an award, " + f.closedUnpaid30 + " closed unpaid.";
  /** The second: its wallet's USDG as read, and the budget. */
  const wallet = (f, budget) => (f.usdg == null ? "Its wallet's USDG " + UNREAD + "; the budget is " + budget + " USDG." : "Its wallet holds " + f.usdg + " USDG now (read " + when(f.usdgAt) + "); the budget is " + budget + " USDG.");

  /** The paragraph for request `v` (the request's own answer, or { clientFacts, budget, state }): "" when it carries
   *  no facts in the data Worker's shape, or no budget written as USDG is. */
  function paragraph(v) {
    const f = factsOf(v && v.clientFacts), budget = v && typeof v.budget === "string" && AMOUNT.test(v.budget) ? v.budget : null;
    if (!f || !budget) return "";
    return (LIVE.includes(v.state) && f.posted30 <= 1 ? FIRST : counts(f)) + " " + wallet(f, budget);
  }

  return Object.freeze({ KEYS, FIRST, UNREAD, factsOf, when, counts, wallet, paragraph });
});
