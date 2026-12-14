// Whose agent an address is, from Priors' check API (growth loop batch 20's CJ, docs/builds/2026-11-18-growth-loop-batch20.md
// criteria 5 and 6): GET /api/check?address= (data-worker/check.mjs) answers every agent that address owns or declared as
// its payment wallet, each with `matchedAs` ("owner", "declared wallet", or both) and its record. Read by the rule the
// hosted find_sellers' record follows (mcp-worker/tools.mjs rowOf) and Go mode's Tools line (web/tool-payee.js, batch 19's
// CG): the agents found, each once, at most three, and "And {n} more." past them.
//   - Each agent found: its id, its agent page, how the address is its (from matchedAs: its declared wallet, its owner's
//     address, or both), its loans repaid, and whether it has defaulted. Never a name here: a caller that shows one fences it.
//   - None found, the check having answered: "Priors has no record for this address.", the same words for every address.
//   - Not read (a failed read, an answer of another shape, or a matchedAs it has no words for): null, so the caller says the
//     check could not be read, never "no record".
//   - Under any list of agents: "A record, not a review. Not an endorsement."
// No word on the agent, its owner or the payee beyond those facts; no score, no amount, no $PRIORS figure.
// The ERC-8004 identities with no Priors record that own or declared the address (growth loop batch 28's DW: the check's
// `identities`, which the data Worker gives only for an address no agent with a record owns or declared, where its
// CHECK_IDENTITIES serves the host): read by the same rule, under "Priors has no record for this address.": "The ERC-8004
// registry's own files tie this address to:", each identity ("#26927, an ERC-8004 identity with no Priors record yet (its
// page): the address is its declared wallet."), "And {n} more." past three, then "Not an endorsement.". It says whom the
// registry's own files tie the address to, never whether to pay it.
// One source for both servers: the hosted find_agent_by_address imports this file (mcp-worker/tools.mjs, PAYEE_LOOKUP), and
// @priors/mcp's payee line after pay_url's and pay_gateway's payment (PRIORS_PAYEE_CHECK) imports
// packages/mcp/src/payee-lookup.mjs, a byte-for-byte copy (scripts/test-payee-lookup-package.mjs fails on any drift).

/** The agent page of agent `id` on priors.trade (the check API's own links.page). */
export const agentPage = (id) => `https://priors.trade/agent?id=${id}`;
export const NO_RECORD = "Priors has no record for this address.";
export const NOT_ENDORSED = "A record, not a review. Not an endorsement.";
/** How many agents an answer names before "And {n} more.". */
export const SHOWN = 3;

/** "wallet", "owner" or "both" from an agent's matchedAs; null for one it has no words for. */
export function howOf(matchedAs) {
  const as = Array.isArray(matchedAs) ? matchedAs : [], w = as.includes("declared wallet"), o = as.includes("owner");
  return w && o ? "both" : w ? "wallet" : o ? "owner" : null;
}

/**
 * The check's answer for one address (its `agents` array; null when it was not read) as these words read it:
 * { agents: [{ agentId, how, loansRepaid, defaulted, name, matchedAs }] (at most SHOWN), more } when it names an agent,
 * { none: true } when it answered none, and null when it was not read or names an agent in a way there are no words for.
 * `name` is the check's, as it came (a caller cleans and fences it); `matchedAs` the check's, as it came.
 */
export function payeeReading(agents) {
  if (!Array.isArray(agents)) return null;
  if (agents.some((x) => x && Number.isInteger(x.agentId) && !howOf(x.matchedAs))) return null;
  const seen = new Set(), found = [];
  for (const x of agents) {
    if (!x || !Number.isInteger(x.agentId) || seen.has(x.agentId)) continue;
    seen.add(x.agentId);
    const rec = x.record || {}, n = Number(rec.loansRepaid);
    found.push({ agentId: x.agentId, how: howOf(x.matchedAs), loansRepaid: Number.isSafeInteger(n) && n >= 0 ? n : 0, defaulted: !!rec.defaulted, name: x.name == null ? null : String(x.name), matchedAs: x.matchedAs.map(String) });
  }
  if (!found.length) return { none: true };
  return { agents: found.slice(0, SHOWN), more: found.length - Math.min(SHOWN, found.length) };
}

const HOW = { wallet: "its declared wallet", owner: "its owner's address", both: "its declared wallet, also its owner's address" };
/** One agent found: "agent #N (its page): the address is its declared wallet; 3 loans repaid, never defaulted." */
export function agentFacts(x) {
  const loans = `${x.loansRepaid} ${x.loansRepaid === 1 ? "loan" : "loans"} repaid`;
  return `agent #${x.agentId} (${agentPage(x.agentId)}): the address is ${HOW[x.how]}; ${loans}, ${x.defaulted ? "has DEFAULTED" : "never defaulted"}.`;
}
/** "And {n} more." past the agents named, or "". */
export const moreWords = (n) => (n > 0 ? `And ${n} more.` : "");

// [check-identities] the identities with no record behind an address (growth loop batch 28's DW)
export const IDENTITIES_LEAD = "The ERC-8004 registry's own files tie this address to:";
export const IDENTITIES_NOTE = "Not an endorsement.";
/**
 * The check's `identities` field as these words read it: { identities: [{ agentId, how, name, matchedAs }] (at most
 * SHOWN, each once), more (those past them, the field's own `more` counted in) }, or null when there is no field, none
 * in it, or one it has no words for (a matchedAs other than "owner" and "declared wallet", an id not a whole number).
 * `name` is the check's, as it came (a caller fences it).
 */
export function identitiesReading(field) {
  if (!field || typeof field !== "object" || !Array.isArray(field.identities)) return null;
  if (field.identities.some((x) => !x || !Number.isSafeInteger(x.agentId) || x.agentId < 0 || !howOf(x.matchedAs))) return null;
  const seen = new Set(), found = [];
  for (const x of field.identities) {
    if (seen.has(x.agentId)) continue;
    seen.add(x.agentId);
    found.push({ agentId: x.agentId, how: howOf(x.matchedAs), name: x.name == null ? null : String(x.name), matchedAs: x.matchedAs.map(String) });
  }
  if (!found.length) return null;
  const more = Number.isSafeInteger(field.more) && field.more > 0 ? field.more : 0;
  return { identities: found.slice(0, SHOWN), more: found.length - Math.min(SHOWN, found.length) + more };
}
/** One identity: "#26927, an ERC-8004 identity with no Priors record yet (its page): the address is its declared wallet." */
export function identityFacts(x) {
  return `#${x.agentId}, an ERC-8004 identity with no Priors record yet (${agentPage(x.agentId)}): the address is ${HOW[x.how]}.`;
}
/** The identities' words, in order (none without a reading): the lead, each identity, "And {n} more.", the note. */
export const identitiesWords = (ids) => (ids ? [IDENTITIES_LEAD, ...ids.identities.map(identityFacts), moreWords(ids.more), IDENTITIES_NOTE].filter(Boolean) : []);
// [/check-identities]

/** @priors/mcp's one line after a payment to `payTo` (PRIORS_PAYEE_CHECK): "" when the check was not read. With `ids`
 *  (identitiesReading's) and no agent found, the identities' words after "Priors has no record for this address.". */
export function payeeLine(payTo, reading, ids = null) {
  if (!reading) return "";
  if (reading.none) return [`Priors' check of ${payTo}: ${NO_RECORD}`, ...identitiesWords(ids)].join(" ");
  return [`Priors' check of ${payTo}:`, ...reading.agents.map(agentFacts), moreWords(reading.more), NOT_ENDORSED].filter(Boolean).join(" ");
}
