// When a loan of a term counts, said where a runtime borrows (growth loop batch 19's CD,
// docs/builds/2026-11-17-growth-loop-batch19.md criteria 2 and 4). The pool counts a repaid loan as qualified when the time
// it was held, capped at its term, is at least the loan's minimum scoring term (CreditPoolV2.repay,
// src/CreditPoolV2.sol:859-863; the desk route's min(closedAt, dueAt) - issuedAt >= minScoreTerm, data-worker/desks.mjs).
// So a loan whose term is that minimum does not count when repaid before its due time, counts at it, and counts after it,
// late; a longer loan counts once held that long, whenever it is repaid. The sentence states that rule and nothing else:
// no advice on when to repay, no promise.
// One source for both servers: the hosted request_borrow imports this file (mcp-worker/tools.mjs, TERM_COUNTS), and
// @priors/mcp's borrow imports packages/mcp/src/term-counts.mjs, a byte-for-byte copy (scripts/test-term-counts-package.mjs
// fails on any drift). The minimum is always read, never assumed: the snapshot's params.minScoreTerm, or the pool's
// getParams().minScoreTerm.

/**
 * The pool's rule for a loan of `termSeconds` when that term is the pool's minimum scoring term `minScoreTermSeconds`
 * (numbers, numeric strings or bigints, in seconds); "" for any other term, and when the minimum is unread (null,
 * undefined, 0 or not a number).
 */
export function termCountsSentence(termSeconds, minScoreTermSeconds) {
  const term = Number(termSeconds), min = Number(minScoreTermSeconds);
  if (!Number.isFinite(term) || !Number.isFinite(min) || min <= 0 || term !== min) return "";
  const d = String(Math.round((min / 86_400) * 100) / 100);
  return `The pool's minimum scoring term is ${d} days: a ${d}-day loan repaid before its due time does not count as a qualified repayment, one repaid at its due time counts, and one repaid after it counts and is late; a longer loan counts once held ${d} days.`;
}
