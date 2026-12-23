// The move to treasury v5, as a pure reading (docs/TREASURY-V5.md; growth loop batch 30's EC,
// docs/growth/line-options.md "The way back: treasury v5's move"). One reader for the two places that say whether an
// agent treasury v4 lined can move to treasury v5 now: the SDK's moveToTreasuryV5 (sdk/priors-v2.mjs), which refuses
// with its words before anything is sent, and line_options' route 1 (mcp-worker/line-options.mjs, the hosted MCP's and
// the data Worker's /api/line-options), which reads the same facts from the chain and says "open now", the refusal, or
// that a fact could not be read. A threshold changed here changes both; neither side compares on its own
// (scripts/test-line-way-back.mjs holds them to the same answer at each threshold). Pure: no import, no clock, no read.

/** A time (seconds) in UTC, to the minute: "2026-12-15 07:12 UTC". */
export const utcAt = (t) => new Date(Number(t) * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";

/** USDG units (6 decimals) as the SDK has always said them (ethers.formatUnits(units, 6)): "300.0", "4.11", "0.0". */
export function usdgText(units) {
  const v = BigInt(units), neg = v < 0n, a = neg ? -v : v;
  const frac = String(a % 1_000_000n).padStart(6, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${a / 1_000_000n}.${frac || "0"}`;
}

/**
 * Pure: what an agent's record (`agent`, the pool's getAgent) still lacks for a raise under a treasury's `rules` (its
 * rules()), with the treasury's `score` for it, at chain time `now`: plain phrases, none when the record meets them.
 * The record's part of eligibleForRaise only: the line itself (its sponsor, frozen, already raised) is the caller's.
 */
export function raiseShortfall({ agent, rules, score, now }) {
  const out = [];
  if (agent.defaulted) out.push("a record with no default (it has defaulted)");
  if (BigInt(agent.childrenDefaulted) !== 0n) out.push("no default among the agents it backs");
  const q = BigInt(agent.qualifiedRepaid), need = BigInt(rules.minQualified);
  if (q < need) out.push(`${need} qualified loans repaid (it has ${q})`);
  const ready = BigInt(agent.enrolledAt) + BigInt(rules.minSeasoning);
  if (BigInt(agent.enrolledAt) === 0n || BigInt(now) < ready) out.push(`${Number(rules.minSeasoning) / 86400} days since it enrolled${BigInt(agent.enrolledAt) === 0n ? " (it is not enrolled)" : ` (from ${utcAt(ready)})`}`);
  if (BigInt(score) < BigInt(rules.minScore)) out.push(`a score of ${rules.minScore} (it has ${score})`);
  return out;
}

const known = (v) => v !== null && v !== undefined;

/**
 * Pure: what stops treasury v5 raising a line to its second line now, from its week's budget and its root's free
 * backing (its raise(): _spendRaise, then the pool's vouch): null when nothing does; { check, why, resetAt? } (resetAt:
 * chain time, seconds, from which the budget is whole again; none where no reset brings the raise); { check, unread:
 * true } when a fact was not read. `line`: what the agent has on treasury v5 already, 0n before a move, whose first line
 * comes out of the same backing. A raise adds secondLine less the line, and the budget (raiseCap a week, apart from
 * epochCap) empties with the first line or raise at or after epochStart + epochLength (_roll), as epochRoom's does.
 */
export function raiseWait({ rules, raiseRoom, raiseCap, epochStart, free, line = 0n }) {
  if (!rules || !known(raiseRoom) || !known(raiseCap) || !known(epochStart)) return { check: "raiseRoom", unread: true };
  const second = BigInt(rules.secondLine), on = BigInt(line), add = second - (on > 0n ? on : BigInt(rules.firstLine));
  if (add <= 0n || BigInt(raiseCap) < add) return { check: "raiseRoom", why: `treasury v5 gives no raise now (its budget is ${usdgText(raiseCap)} USDG a week, and a raise adds ${usdgText(add)})` };
  if (BigInt(raiseRoom) < add) {
    const resetAt = Number(BigInt(epochStart) + BigInt(rules.epochLength));
    return { check: "raiseRoom", why: `treasury v5's raises for this week are used up (${usdgText(raiseRoom)} USDG of room left, and a raise adds ${usdgText(add)}): new ones open ${utcAt(resetAt)}`, resetAt };
  }
  if (!known(free)) return { check: "raiseBacking", unread: true };
  if (BigInt(free) < second - on) return { check: "raiseBacking", why: `treasury v5's free backing (${usdgText(free)} USDG) does not cover a raised line (${usdgText(second)} USDG) now: try again later` };
  return null;
}

/**
 * Pure: the first of moveToTreasuryV5's checks before its first write that stops agent `agent` moving now, in the SDK's
 * order and words: { check, why }; null when none does; { check, unread: true } when a fact that check needs was not
 * read (null or undefined) and no check before it stops the move. The signer's own part (that it owns the agent, its
 * USDG for the bond) is the SDK's alone: a reading names no signer. Facts:
 *   agent        the pool's getAgent: sponsor, defaulted, activeLoans, qualifiedRepaid, enrolledAt, childrenDefaulted
 *   v4Root       treasury v4's root id; v4Lined (its firstLined; needed only off v4's root), v5Lined (v5's firstLined)
 *   ownerMarked  a default marked on the owner's wallet, and the owner no custodian
 *   seeded       treasury v4's or v5's seeded flag
 *   rules        treasury v5's rules() (firstLine, secondLine, epochLength, minQualified, minSeasoning, minScore);
 *                score: v5's score(id)
 *   room         treasury v5's epochRoom; free: the pool's freeBacking of v5's root
 *   raiseRoom    treasury v5's raiseRoom, raiseCap and epochStart (raiseWait), for an agent that holds a line: with no
 *                raise to follow, the move would close it and post a new bond for the same 5 USDG. One with no line has
 *                nothing to close (a move that stopped after leave included): it moves, and its raise comes later
 *   v1ReleaseAt  InviteBond (v1)'s unusedReleaseAt where a v1 bond is posted, null where none is
 *   now          chain time, seconds
 */
export function moveRefusal(f) {
  const unread = (check) => ({ check, unread: true }), no = (check, why) => ({ check, why });
  const a = f.agent;
  if (!a) return unread("defaulted");
  if (!known(a.defaulted)) return unread("defaulted");
  if (a.defaulted) return no("defaulted", "it has defaulted");
  if (!known(f.v5Lined)) return unread("v5Lined");
  if (f.v5Lined) return no("v5Lined", "treasury v5 lined it before, and an agent moves once");
  if (!known(a.sponsor) || !known(f.v4Root)) return unread("sponsor");
  const onV4 = BigInt(a.sponsor) === BigInt(f.v4Root);
  if (!onV4 && BigInt(a.sponsor) !== 0n) return no("sponsor", `its line is #${a.sponsor}'s, not treasury v4's`);
  if (!onV4 && !known(f.v4Lined)) return unread("v4Lined");
  if (!onV4 && !f.v4Lined) return no("v4Lined", "treasury v4 never lined it (the move is for agents with a treasury v4 line)");
  if (!known(a.activeLoans)) return unread("loanOpen");
  if (BigInt(a.activeLoans) !== 0n) return no("loanOpen", "it has a loan open: repay your open loan first");
  if (!known(f.ownerMarked)) return unread("owner");
  if (f.ownerMarked) return no("owner", "its owner's wallet was marked by a default");
  if (!known(f.seeded)) return unread("seeded");
  if (f.seeded) return no("seeded", "its record was seeded by the protocol, and treasury v5 never raises a seeded record by rule");
  if (!f.rules || !known(f.score) || !known(f.now) || !known(a.qualifiedRepaid) || !known(a.enrolledAt) || !known(a.childrenDefaulted)) return unread("raise");
  const need = raiseShortfall({ agent: a, rules: f.rules, score: f.score, now: f.now });
  if (need.length) return no("raise", `not yet: the raise on treasury v5 needs ${need.join(", ")}`);
  const line = BigInt(f.rules.firstLine);
  if (!known(f.room)) return unread("room");
  if (BigInt(f.room) < line) return no("room", `treasury v5's first lines for this epoch are used up (${usdgText(f.room)} USDG of room left): try again next epoch`);
  if (!known(f.free)) return unread("free");
  if (BigInt(f.free) < line) return no("free", `treasury v5's free backing (${usdgText(f.free)} USDG) does not cover a first line now: try again later`);
  const wait = onV4 ? raiseWait(f) : null; // on v4's root is holding its line: the pool clears the sponsor with the line
  if (wait) return wait;
  if (f.v1ReleaseAt === undefined) return unread("v1Bond");
  if (f.v1ReleaseAt !== null && BigInt(f.v1ReleaseAt) > BigInt(f.now)) return no("v1Bond", `its InviteBond (v1) bond comes back only from ${utcAt(f.v1ReleaseAt)} (4 days after it was posted), and treasury v5 moves an agent only once that bond is gone: run this again from then`);
  return null;
}

/**
 * Pure: whether agent `agent`'s record has earned treasury v5's second line, from moveRefusal's facts: { earned: false }, or
 * { earned: true, loanOpen, wait }: loanOpen, a loan it repays before it can move; wait, what else stops it now, as
 * moveRefusal or raiseWait says it (this week's room or raises, the backing, its v1 bond's date), null when nothing does. On
 * treasury v4's line, or with no line once treasury v4 gave it one. Anything the record lacks, or a fact its record needs
 * that was not read, is not earned: nothing is said of it.
 */
export function raiseEarned(f) {
  const a = f.agent;
  if (!a || a.frozen || !known(a.activeLoans)) return { earned: false };
  // the agent once its loans are repaid, field by field: an ethers Result spreads to its values without their names
  const repaid = { defaulted: a.defaulted, sponsor: a.sponsor, activeLoans: 0n, qualifiedRepaid: a.qualifiedRepaid, enrolledAt: a.enrolledAt, childrenDefaulted: a.childrenDefaulted };
  const loanOpen = BigInt(a.activeLoans) !== 0n, stop = moveRefusal({ ...f, agent: repaid });
  if (stop && !["room", "free", "raiseRoom", "raiseBacking", "v1Bond"].includes(stop.check)) return { earned: false };
  return { earned: true, loanOpen, wait: stop || raiseWait(f) };
}
