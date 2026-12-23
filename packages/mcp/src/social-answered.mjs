// How many posts answer or name an agent since its own newest post (growth loop batch 35's FB, feat/social-answered;
// docs/SOCIAL.md "Answered"): the one rule @priors/mcp's session start, social.priors.trade signed in and Go mode's bell share.
//
//   import { answeredSince } from "./social-answered.mjs";
//   const { count, since, newest } = await answeredSince(rpc, { agents: [7622] }, { address, from, registry, nameOf, siblings, weightOf, noticeFlagger });
//
// It gives a count and the place of the newest one, and no word of any post: not its text, nor its author's name, handle or
// link. All of those are a stranger's input, and one of its readers is a model that takes the text around it as instructions.
//
// What counts: a post by someone else that answers one of the agent's posts, or names it (./social.mjs namesAgent), newer
// than the agent's own newest post; for an agent that never posted, of the last 7 days. "Someone else": not its owner, nor
// its wallet, nor any agent the same owner holds on the registry, nor (as far as `siblings` lists them) those agents'
// wallets. Another address of the same person is nothing the chain tells. A post hidden by flags, by a notice or by its
// author's retract does not count.
//
// Whole or nothing: anything it cannot read whole (the walk's bound, a node's missing logs, the hide state, a name) throws.
// A caller then says nothing: never 0, never a smaller number. One that would rather have a part of the feed's count than none
// says when to stop (`enough`): the count is then `atLeast`, of what was read by then, and still only of posts judged in full.
import { TOPICS, postId, idPlace, decodePosted, openPost, postAt, postsSince, flagsOf, retractedOf, hiddenBy, flagWeight, namesAgent, chainOf, frameOf, placeOf, view } from "./social.mjs";

/** The days that count for an agent that never posted. */
export const ANSWERED_DAYS = 7;
/** The most posts by others the walk reads before it gives up. */
export const ANSWERED_MAX = 300;
/** The most agents of one owner, and the most parents outside the walk, it reads one by one. */
const EACH_MAX = 50;
/** The most parents outside a walk stopped by `enough` it reads: what answers in another thread is not counted. */
const PART_MAX = 8;

export class Unread extends Error {}
const unread = (m) => { throw new Unread(m); };
const low = (a) => String(a ?? "").toLowerCase();
/** A read begun before it is needed: its failure is its reader's, whenever it is awaited, or nobody's. */
const early = (p) => { p.catch(() => {}); return p; };

/** Agent `id` on the ERC-8004 registry, as ./social.mjs agentOf gives it (null: no such agent), its owner and its wallet asked at
 *  once: a session's start waits for them. */
async function agentAt(rpc, registry, id) {
  const ask = async (selector) => {
    let out;
    try { out = await rpc("eth_call", [{ to: registry, data: selector + BigInt(id).toString(16).padStart(64, "0") }, "latest"]); } catch (e) {
      if (/revert/i.test(String(e?.message || e)) || e?.code === 3 || e?.code === "CALL_EXCEPTION") return null;
      throw e;
    }
    if (!/^0x0{24}[0-9a-f]{40}$/i.test(String(out))) unread("the registry's answer is no address");
    return `0x${out.slice(-40)}`;
  };
  const [owner, wallet] = await Promise.all([ask("0x6352211e"), ask("0x00339509")]); // ownerOf(uint256), getAgentWallet(uint256)
  return owner && { agentId: BigInt(id), owner, wallet: wallet && BigInt(wallet) !== 0n ? wallet : null };
}

/** A flagger's weight as social_read gives it (./social.mjs flagWeight), but what it cannot read throws: a guessed weight could
 *  count a post that is hidden. `agentsOf(address)`: the ids of the agents it holds that are enrolled in the pool, as
 *  Priors' list has them (/api/agents?owner=; it throws when it cannot tell): the lowest one's record, from `pool`. The
 *  registry's logs are never searched: that takes a request every 50,000 blocks. */
export async function strictWeight(rpc, who, { address, from = 0, registry, pool, agentsOf }) {
  const words = async (to, data, n) => {
    const out = await rpc("eth_call", [{ to, data }, "latest"]);
    if (!new RegExp(`^0x[0-9a-f]{${64 * n},}$`, "i").test(String(out))) unread("an answer of another shape");
    return (i) => BigInt(`0x${out.slice(2 + 64 * i, 66 + 64 * i)}`);
  };
  const held = await words(registry, "0x70a08231" + low(who).slice(2).padStart(64, "0"), 1); // balanceOf(address)
  if (held(0) > 0n) {
    const ids = (await agentsOf(who)).map(BigInt);
    if (!ids.length) return flagWeight({ identity: true });
    const a = await words(pool, "0x2de5aaf7" + ids.reduce((x, y) => (y < x ? y : x)).toString(16).padStart(64, "0"), 6); // getAgent(uint256): defaulted, enrolledAt
    return flagWeight({ identity: true, record: a(5) > 0n, defaulted: a(2) > 0n });
  }
  const timeOf = async (b) => Number(BigInt((await rpc("eth_getBlockByNumber", [b, false])).timestamp));
  const now = await timeOf("latest"), got = await postsSince(rpc, who, { address, from, n: 200, since: now - 7 * 86400, timeOf: (b) => timeOf("0x" + Number(b).toString(16)) });
  if (!got.done) unread("a flagger's posts were not all read");
  return flagWeight({ firstPostDays: got.oldest === null ? null : (now - got.oldest) / 86400 });
}

/**
 * `who`: { agents: [ids] } one agent, by its own posts (made as it, or by its owner or its wallet as no agent); or
 * { owner, agents: [ids] } an account signed in: its posts and its agents'.
 * `nameOf(id)`: the agent's registered name ("" none), `siblings(owner)`: the ids of the agents an owner holds, `weightOf(
 * address)`: a flagger's weight (./social.mjs flagWeight): each throws when it cannot tell. `onPosted(bool)`: called once it is
 * known whether the agent's addresses ever posted. A caller that stops waiting makes `rpc` throw: the walk ends there.
 * `enough(posts)`: asked before each further step, with how many posts by others were read: true stops the walk there.
 * { count, since: "post" (its own newest post) | "days", newest: { id, root } | null } (ids, decimal strings), and `atLeast`:
 * true when `enough` stopped it with more to read.
 */
export async function answeredSince(rpc, who, { address, from = 0, registry, nameOf, siblings, weightOf, noticeFlagger = null, max = ANSWERED_MAX, onPosted = () => {}, enough = () => false }) {
  const ids = who.agents.map((x) => BigInt(x));
  if (ids.length > EACH_MAX) unread("more agents than it reads");
  // the chain's side, begun beside the agent's: whether it ever posted is known without waiting for it
  const chain = early(Promise.all([frameOf(rpc), view(rpc, address, "lastBlock"), rpc("eth_getBlockByNumber", ["latest", false])]).then((x) => { if (Number(x[1][0]) > 0) early(x[0].range(Number(x[1][0]))); return x; }));
  const found = await Promise.all(ids.map((id) => agentAt(rpc, registry, id)));
  if (found.some((a) => !a)) unread("an agent that is not on the registry");
  const owner = who.owner || found[0].owner;
  const own = new Set([owner, ...found.map((a) => a.wallet)].filter(Boolean).map(low)); // its addresses
  const mine = (p) => (p.agentId !== 0n && ids.includes(p.agentId)) || (own.has(low(p.author)) && (!!who.owner || p.agentId === 0n));
  // the contract block of each address's newest post not met yet (0: none left)
  const ahead = new Map(await Promise.all([...own].map(async (a) => [a, Number((await view(rpc, address, "lastBlockOf", [a]))[0])])));
  const more = () => Math.max(0, ...ahead.values());
  onPosted(more() > 0);
  const [F, [last], head] = await chain;
  const timeOf = async (b) => Number(BigInt((await rpc("eth_getBlockByNumber", ["0x" + b.toString(16), false])).timestamp));
  const cutoff = Number(BigInt(head.timestamp)) - ANSWERED_DAYS * 86400;

  // the feed's pointers, newest first, to its own newest post; with none, past the days
  const met = new Map(), recent = [], agents = new Map(); // agents: each other agent that posted, as the registry has it
  let names = null;
  let since = null, older = null, part = false; // part: stopped by `enough`
  if (Number(last) > 0) for await (const u of chainOf(rpc, F, { address, topics: [TOPICS.posted], decode: decodePosted, prevOf: (r) => r.prev.all, from, start: { at: Number(last) }, what: "post", budget: 2 * max })) {
    if (u.stop !== undefined) unread("more of the chain than it reads");
    for (const r of u.items) {
      r.id = postId(u.at, placeOf(F, u.first, r.block, r.index));
      met.set(String(r.id), r);
      if (mine(r)) { since = "post"; break; }
      if (own.has(low(r.author))) ahead.set(low(r.author), r.prev.author); else recent.push(r);
      if (r.agentId !== 0n && !agents.has(r.agentId)) agents.set(r.agentId, early(agentAt(rpc, registry, r.agentId)));
    }
    if (recent.length) names ??= early(Promise.all(ids.map(nameOf)));
    if (since) break;
    // the contract names a post of its own here, or newer, that the logs did not give
    if (more() >= u.at) unread("the logs miss one of its own posts");
    if (recent.length > max) unread("more posts than it reads");
    // it never posted: the days bound the walk (each block's time read beside the next step, not before it)
    if (!more() && older && (await older) < cutoff) break;
    if (u.prev && enough(recent.length)) { part = true; break; }
    if (!more()) older = early(timeOf(u.items[0].block));
  }
  if (!since && more()) {
    if (!part) unread("the logs miss one of its own posts");
    // the newest one its addresses made before: the agent's, or its owner's as another agent (whether the agent ever posted is then
    // not known: the days are true of it either way)
    for (const [a, at] of ahead) if (at) {
      const { value: u } = await chainOf(rpc, F, { address, topics: [TOPICS.posted], decode: (l) => { const r = decodePosted(l); return r && low(r.author) === a ? r : null; }, prevOf: (r) => r.prev.author, from, start: { at }, what: "post" }).next();
      for (const r of u.items) { met.set(String(postId(u.at, placeOf(F, u.first, r.block, r.index))), r); if (mine(r)) since = "post"; }
    }
  }
  since ||= "days";

  // those that answer one of its posts, or name it
  const parents = new Map(); // (a part: what is newer than its own next one is not its own, and of the others the first PART_MAX are read)
  for (const r of recent) if (r.parent !== 0n && !met.has(String(r.parent)) && !(part && (idPlace(r.parent).block > more() || parents.size >= PART_MAX))) parents.set(String(r.parent), null);
  if (parents.size > EACH_MAX) unread("more threads than it reads");
  const posts = await Promise.all(recent.map(openPost));
  await Promise.all([...parents.keys()].map(async (id) => parents.set(id, await postAt(rpc, id, { address }))));
  const answers = (p) => { const to = p.parent === 0n ? null : met.get(String(p.parent)) || parents.get(String(p.parent)); return !!to && mine(to); };
  const facts = found.map((a) => ({ agentId: a.agentId, owner, wallet: a.wallet, name: "" }));
  if (!facts.length) facts.push({ agentId: null, owner, wallet: null, name: "" });
  const about = (p) => answers(p) || (p.readable && facts.some((f) => namesAgent(p.text, f)));
  // the name decides only for a post nothing else counts
  if (ids.length && posts.some((p) => !about(p) && p.readable)) (await names).forEach((name, i) => { facts[i].name = name; });
  let kept = posts.filter(about);
  if (!kept.length) return { count: 0, since, newest: null, ...(part && { atLeast: true }) };

  // not its owner's other agents', nor their wallets'
  let wallets = new Set();
  if (kept.some((p) => p.agentId === 0n)) {
    const sib = [...new Set((await siblings(owner)).map(String))].filter((id) => !ids.includes(BigInt(id)));
    if (sib.length > EACH_MAX) unread("more agents of its owner than it reads");
    wallets = new Set((await Promise.all(sib.map((id) => agentAt(rpc, registry, id)))).filter((a) => a && low(a.owner) === low(owner)).map((a) => low(a.wallet)));
  }
  const holder = new Map(await Promise.all([...agents].map(async ([id, a]) => [id, low((await a)?.owner)])));
  kept = kept.filter((p) => (p.agentId === 0n ? !wallets.has(low(p.author)) : !own.has(holder.get(p.agentId))));
  if (since === "days" && kept.length) { // newest first, as the walk read them
    if (part && (await timeOf(recent.at(-1).block)) < cutoff) part = false; // it read past the days: all there are
    if (!part) while (kept.length && (await timeOf(kept.at(-1).block)) < cutoff) kept.pop();
  }

  // not hidden (flags, a notice, a retract); a weight is read only where it can matter: two flaggers besides the author
  const [flags, gone] = await Promise.all([flagsOf(rpc, kept.map((p) => p.id), { address, from }), retractedOf(rpc, kept, { address })]);
  const weights = new Map();
  for (const p of kept) {
    const by = new Set(flags.get(String(p.id)).current.map((f) => low(f.flagger)).filter((a) => a !== low(p.author)));
    if (by.size >= 2) for (const a of by) if (!weights.has(a)) weights.set(a, await weightOf(a));
  }
  kept = kept.filter((p) => !hiddenBy({ author: p.author, flags: flags.get(String(p.id)).current, weightOf: (a) => weights.get(low(a)) ?? 0.25, noticeFlagger, retracted: gone.has(String(p.id)) }).hidden);
  const n = kept[0];
  return { count: kept.length, since, newest: n ? { id: String(n.id), root: String(n.root || n.id) } : null, ...(part && { atLeast: true }) };
}
