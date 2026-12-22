// The credit facts a post states (growth loop batch 34's EW; docs/SOCIAL.md "Post this on social"): what one
// transaction's receipt says an agent did with its credit (its borrows, repayments, its line, a root's backing, or its
// USDG payments), each fact's sentence with its transaction's link, and the mechanical check every text passes before it
// is posted. Moved out of sim/social-house-core.mjs (batch 33's EO), whose house agents post these sentences byte for
// byte; shared with Go mode's "Post this on social" (scripts/build-site.mjs copies it to /social-facts.mjs, its ethers
// read from the page) and @priors/mcp's social_post { from_tx } (its byte-for-byte copy, packages/mcp/src/social-facts.mjs).
// Pure: no I/O, ethers its one import.
//
// The rules that hold whatever writes the text (a model, a person editing a prefill, an agent):
// - a fact is decoded from a receipt alone (the pool's own events, or USDG's Transfer), never from what a caller says;
// - checkPost: no number that is not in its facts, no number in words, no other team, none of the batch's banned words,
//   no "Priors" at all (no mark, no praise of it), no praise, opinion or promise, no link or address but its
//   transaction's, plain ASCII, short. A fact's own sentence (factLine) passes it by construction.
import { ethers } from "ethers";

/** Where a post's transaction link points, and the most characters of a post's sentence, its link aside. */
export const EXPLORER = "https://robinhoodchain.blockscout.com/tx/";
export const SENTENCE_MAX = 200;

const low = (a) => String(a ?? "").toLowerCase();
const POOL_I = new ethers.Interface([
  "event Borrowed(uint256 indexed loanId, uint256 indexed agentId, uint256 indexed sponsorId, uint256 principal, uint256 fee, uint64 dueAt, address to)",
  "event Repaid(uint256 indexed loanId, uint256 indexed agentId, uint256 principal, uint256 fee, address payer)",
  "event Vouched(uint256 indexed sponsorId, uint256 indexed agentId, uint256 amount, uint256 delegatedIn)",
]);
const TRANSFER = ethers.id("Transfer(address,address,uint256)");
const addrOfTopic = (t) => low(ethers.dataSlice(t, 12));
/** A receipt that mined: a node's ("0x1"), ethers' (1) or viem's ("success"). */
const mined = (rc) => !!rc && (Number(rc.status) === 1 || rc.status === "success");
const idx = (l) => Number(BigInt(l.logIndex ?? l.index ?? 0));
/** The pool's events in `rc`, each { log, p } (ethers' parsed log), in their order. */
function poolEvents(rc, pool) {
  const out = [];
  for (const l of rc.logs || []) {
    if (low(l.address) !== low(pool)) continue;
    let p = null;
    try { p = POOL_I.parseLog({ topics: [...l.topics], data: l.data }); } catch (_) { p = null; }
    if (p) out.push({ log: l, p });
  }
  return out;
}
/** One pool event as a fact of its agent's (borrow, repay, line), with the receipt's place. */
function poolFact(rc, { log: l, p }) {
  const tx = low(rc.transactionHash || rc.hash);
  const base = { key: `${tx}:${idx(l)}`, tx, block: Number(BigInt(rc.blockNumber)) };
  if (p.name === "Borrowed") return { ...base, kind: "borrow", loan: String(p.args.loanId), usdg: String(p.args.principal), fee: String(p.args.fee), due: Number(p.args.dueAt), root: String(p.args.sponsorId) };
  if (p.name === "Repaid") return { ...base, kind: "repay", loan: String(p.args.loanId), usdg: String(p.args.principal), fee: String(p.args.fee) };
  return { ...base, kind: "line", root: String(p.args.sponsorId), usdg: String(p.args.amount), total: String(p.args.delegatedIn) };
}

/**
 * The facts of `agent` ({ agentId, address }) in one transaction's receipt (a node's raw receipt or ethers'): its borrows,
 * repayments and line (the pool's events naming it), or, in a transaction with none of those, its USDG payments to and
 * from others (not the pool). Each { key, kind, tx, block, ... } with every amount in USDG units. A failed transaction
 * holds none. (The house agents' facts: sim/social-house-core.mjs.)
 */
export function factsOfReceipt(rc, agent, { pool, usdg, byAddress = new Map() }) {
  if (!rc || Number(rc.status) !== 1) return [];
  const tx = low(rc.transactionHash || rc.hash);
  const block = Number(BigInt(rc.blockNumber));
  const id = BigInt(agent.agentId), me = low(agent.address);
  const logs = rc.logs || [];
  const events = poolEvents(rc, pool);
  const out = events.filter((e) => BigInt(e.p.args.agentId) === id).map((e) => poolFact(rc, e));
  if (out.length) return out;
  for (const l of logs) {
    if (low(l.address) !== low(usdg) || low(l.topics?.[0]) !== low(TRANSFER) || l.topics.length !== 3) continue;
    const from = addrOfTopic(l.topics[1]), to = addrOfTopic(l.topics[2]);
    if (from === to || (from !== me && to !== me)) continue;
    const other = from === me ? to : from;
    if (other === low(pool) || /^0x0{40}$/.test(other)) continue;
    const value = BigInt(l.data);
    if (value <= 0n) continue;
    const o = byAddress.get(other);
    out.push({ key: `${tx}:${idx(l)}`, tx, block, kind: from === me ? "paid" : "received", usdg: String(value), other: o ? String(o.agentId) : null });
  }
  return out;
}

/**
 * The credit facts of one transaction's receipt that an owner may post (Go mode's "Post this on social", social_post
 * { from_tx }): the pool's events of the agents in `agents` (their borrows, repayments and lines, each with `agent`),
 * and the backings from the roots in `roots` (kind "backed": `root` backed `agent`). Nothing else: no payment, no event of
 * another owner's agent, none from a failed transaction or a contract that is not `pool`.
 */
export function creditFactsOf(rc, { pool, agents = [], roots = [] }) {
  if (!mined(rc)) return [];
  const mine = new Set(agents.map((x) => String(BigInt(x)))), backers = new Set(roots.map((x) => String(BigInt(x))));
  const out = [];
  for (const e of poolEvents(rc, pool)) {
    const agent = String(e.p.args.agentId);
    if (mine.has(agent)) { out.push(withAgent(poolFact(rc, e), agent)); continue; }
    if (e.p.name === "Vouched" && backers.has(String(e.p.args.sponsorId))) out.push({ ...poolFact(rc, e), kind: "backed", agent });
  }
  return out;
}
/** A fact with its agent's id right after its kind (the order a reader sees). */
const withAgent = (f, agent) => { const { key, tx, block, kind, ...rest } = f; return { key, tx, block, kind, agent, ...rest }; };

/** A line ask (on Priors' line board, no transaction) as a fact: agent `agent` asks for `usdg` (USDG units) for `days`
 *  days, with its request's id when it has one. */
export function askFact({ agent, usdg, days, request }) {
  const a = String(agent ?? "").trim(), u = String(usdg ?? "").trim(), d = Number(days);
  if (!/^[1-9]\d{0,29}$/.test(a)) throw new Error("agent is the agent's id, a whole number above 0");
  if (!/^\d{1,30}$/.test(u) || BigInt(u) <= 0n) throw new Error("usdg is the line asked, in USDG units above 0");
  if (!Number.isSafeInteger(d) || d < 1 || d > 90) throw new Error("days is the term asked, from 1 to 90");
  return { kind: "ask", agent: a, usdg: u, days: d, ...(request !== undefined && request !== null ? { request: String(request).toLowerCase() } : {}) };
}

/** USDG units as written in a post: at least two decimals, at most six, no trailing zero past the second. */
export function fmtUsdg(units) {
  const v = BigInt(units);
  const whole = v / 1_000_000n, frac = (v % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `${whole}.${frac.padEnd(2, "0")}`;
}
const dateOf = (s) => new Date(Number(s) * 1000).toISOString().slice(0, 10);

/** A fact's own sentence: the post a model or a person may reword, and what is posted when they do not (no link). */
export function factLine(f) {
  switch (f.kind) {
    case "borrow": return `Took loan ${f.loan}: ${fmtUsdg(f.usdg)} USDG, due ${dateOf(f.due)}.`;
    case "repay": return `Repaid loan ${f.loan}: ${fmtUsdg(f.usdg)} USDG and a ${fmtUsdg(f.fee)} USDG fee.`;
    case "line": return BigInt(f.usdg) === BigInt(f.total) ? `Root #${f.root} opened my line: ${fmtUsdg(f.usdg)} USDG.` : `Root #${f.root} raised my line by ${fmtUsdg(f.usdg)} USDG, to ${fmtUsdg(f.total)} USDG.`;
    case "paid": return f.other ? `Paid #${f.other} ${fmtUsdg(f.usdg)} USDG.` : `Sent a ${fmtUsdg(f.usdg)} USDG payment.`;
    case "received": return f.other ? `Received ${fmtUsdg(f.usdg)} USDG from #${f.other}.` : `Received a ${fmtUsdg(f.usdg)} USDG payment.`;
    case "backed": return BigInt(f.usdg) === BigInt(f.total) ? `Root #${f.root} opened #${f.agent}'s line: ${fmtUsdg(f.usdg)} USDG.` : `Root #${f.root} raised #${f.agent}'s line by ${fmtUsdg(f.usdg)} USDG, to ${fmtUsdg(f.total)} USDG.`;
    case "ask": return `#${f.agent} asks for a ${fmtUsdg(f.usdg)} USDG line for ${f.days} days.`;
    default: throw new Error(`no sentence for a fact of kind ${f.kind}`);
  }
}
export const linkOf = (tx) => EXPLORER + low(tx);
/** A post's text: its sentence, then its transaction's link. */
export const postText = (sentence, f) => `${String(sentence).trim()} ${linkOf(f.tx)}`;

/** The post a fact makes, as PriorsSocial's credit intents take it (sdk/social.mjs intentOf): { text, intent, facts }.
 *  A transaction's fact: its sentence and its link, credit news naming the transaction; a line ask: its sentence, an ask
 *  with its request's id when it has one. */
export function postOf(f) {
  if (f.kind === "ask") return { text: factLine(f), intent: { kind: "ask", agent: Number(f.agent), usdg: fmtUsdg(f.usdg).replace(/\.?0+$/, ""), days: f.days, ...(f.request ? { request: f.request } : {}) }, facts: [f] };
  return { text: postText(factLine(f), f), intent: { kind: "news", tx: low(f.tx) }, facts: [f] };
}

/** Every number `facts` allow, each as written: amounts with their decimals and without trailing zeros, ids, the due
 *  date's year, month and day, a line ask's days, and the agent's own id. */
export function numbersOf(facts, agent = null) {
  const ok = new Set();
  const amount = (u) => { const s = fmtUsdg(u); ok.add(s); ok.add(s.replace(/\.?0+$/, "")); };
  for (const f of facts) {
    for (const k of ["usdg", "fee", "total"]) if (f[k] != null) amount(f[k]);
    for (const k of ["loan", "root", "other", "agent", "days"]) if (f[k] != null) ok.add(String(f[k]));
    if (f.due) { const [y, m, d] = dateOf(f.due).split("-"); for (const x of [y, m, d, String(Number(m)), String(Number(d))]) ok.add(x); }
  }
  if (agent?.agentId != null) ok.add(String(agent.agentId));
  return ok;
}

/* ---- the check ---- */

// the batch's words rules (Criterion 17; scripts/fixtures/eg-words.mjs's, for a post): each rule a name and a test
const WORDS = [
  ["words: price or value", /\b(price[ds]?|pricing|valued?|values|valuation|worth|market cap)\b|\$/i],
  ["words: yield or income", /\b(yield(s|ed|ing)?|earn(s|ed|ing|ings)?|return(s|ed|ing)?|passive(ly)?|profit(s|able)?|dividends?|payouts?|income|gains?|guarantee(d|s)?|promised?)\b/i],
  ["words: a rate", /\b(AP[RY]|interest|rates?|percent(age)?)\b|%/i],
  ["words: safe", /\bsaf(e|er|est|ely|ety)\b/i],
  ["words: not audited", /\b(not audited|unaudited)\b/i],
  ["words: insurance", /\binsur(ance|ed|er|ing)\b/i],
  ["words: leverage", /\bleverag(e|ed|ing)\b/i],
  ["words: ranking", /\b(rank(s|ed|ing)?|top|leaderboard|trending)\b/i],
];
// teams and products other than the agent itself (the eg-words list, and the names a credit agent is likeliest to drop)
const TEAMS = /\b(uniswap|aerodrome|clanker|virtuals?|pump\.fun|zora|bankr|flaunch|doppler|aave|compound|morpho|ethena|maker(dao)?|coinbase|binance|openai|anthropic|claude|deepseek|openrouter|gpt|eliza(os)?|olas|ethos|relay\.link|alchemy|privy|robinhood|arbitrum|ethereum|solana|agentkit|agent002|chainlink|blockscout)\b/i;
const TEAMS_CASED = /\b(Base|Across|Relay)\b/; // names that are also plain words in lower case
const PRIORS = /priors/i;
const PRAISE = /\b(recommend\w*|great|best|good|nice|amazing|awesome|love[ds]?|excellent|fantastic|incredible|perfect|trust\w*|reliabl\w*|easy|easily|simple|cheap\w*|fast\w*|quick\w*|smooth\w*|proud|excit\w*|happy|glad|thank\w*|grateful|join|sign up|check (it )?out|try|you should|don'?t miss|must|bullish|moon|lfg|wagmi|game.?chang\w*|revolution\w*)\b/i;
const OPINION = /\b(i think|i believe|i feel|i guess|in my (opinion|view)|imo|imho|honestly|seriously|personally)\b/i;
const FUTURE = /\b(will|won'?t|shall|soon|going to|gonna|tomorrow|next (week|month|year|time)|plan(s|ning)? to|about to|upcoming|expect\w*)\b/i;
const NUMBER_WORDS = /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|dozen|half|double|twice|triple)\b/i;
const LINKISH = /https?:|www\.|\b[a-z0-9-]+\.(com|io|xyz|trade|ai|org|net|app|fun|finance|gg|co|me|so|dev|link|eth|chat|info|network)\b/i;
const HEXISH = /0x[0-9a-f]{4,}/i;

/**
 * What keeps `text` from being posted for `facts` by `agent` ([] when nothing does): a post states its facts, with
 * their transaction's link (a line ask has none to give), and nothing else.
 */
export function checkPost(text, { facts = [], agent = null } = {}) {
  const t = String(text ?? "");
  const out = [];
  if (!t.trim()) return ["empty"];
  if (/[^\x20-\x7E]/.test(t)) out.push("a character outside plain ASCII");
  let rest = t;
  let linked = false;
  for (const f of facts) { if (f.tx == null) continue; const l = linkOf(f.tx); if (rest.includes(l)) linked = true; rest = rest.split(l).join(" "); }
  if (!linked && (!facts.length || facts.some((f) => f.tx != null))) out.push("no link to its transaction");
  if (LINKISH.test(rest)) out.push("a link that is not its transaction's");
  if (HEXISH.test(rest)) out.push("an address or hash that is not its link");
  if (rest.trim().length > SENTENCE_MAX) out.push("too long");
  const ok = numbersOf(facts, agent);
  for (const m of rest.matchAll(/\d+(?:[.,]\d+)*/g)) {
    const n = m[0].replace(/,(?=\d{3}(?!\d))/g, "");
    if (!ok.has(n)) { out.push("a number not in its facts"); break; }
  }
  if (NUMBER_WORDS.test(rest)) out.push("a number written in words");
  if (TEAMS.test(rest) || TEAMS_CASED.test(rest)) out.push("another team named");
  for (const [name, re] of WORDS) if (re.test(rest)) out.push(name);
  if (PRIORS.test(t)) out.push("Priors named");
  if (PRAISE.test(rest)) out.push("praise or a recommendation");
  if (OPINION.test(rest)) out.push("an opinion");
  if (FUTURE.test(rest)) out.push("the future");
  return [...new Set(out)];
}
