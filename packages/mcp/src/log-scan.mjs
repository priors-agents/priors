// Event logs over the chain's whole history (0.26.2). Robinhood Chain makes about 800,000 blocks a day, so a loop of
// fixed windows from an old block gets slower every day until no call can finish it: the lookup of a wallet's agent read
// 50,000 blocks at a time from the v2 deploy, 1,452 reads on 22 December 2026, more than its callers' whole time. Every
// lookup here reads through logScanner: the widest span the node takes, and an early, plain failure when that is too
// narrow to finish in time.
import { ethers } from "ethers";

/** The most blocks one eth_getLogs with an address covers on Robinhood Chain's public node, and the least one is asked for.
 *  Only with one value in each place of `topics` (measured 2026-12-22): a list of two in any place, and it takes 100,000. */
export const LOG_SPAN = 10_000_000, MIN_LOG_SPAN = 50_000;
/** The most logs that node answers at once. It refuses more; another may cut the answer there and not say so. */
export const LOGS_AT_ONCE = 10_000;

/**
 * `scan(from, to, read)`: every log `read(fromBlock, toBlock)` answers over the blocks from..to, in order, asked in spans
 * of `span` blocks. A read that fails, or that answers LOGS_AT_ONCE logs or more, is asked again over half the span (never
 * below `minSpan`), and the shorter span is kept, for the next scan too. It throws, and never returns part of the logs,
 * when the smallest span fails, when a read answers something other than a list, or, with `until` (ms since 1970), before
 * a read there is no time for: once `until` is past, or, after a failed read, when the reads left would pass it at the
 * pace of the fastest one so far.
 */
export function logScanner({ span = LOG_SPAN, minSpan = MIN_LOG_SPAN, until = Infinity } = {}) {
  let pace = Infinity, narrowed = false;
  return async (from, to, read) => {
    const logs = [];
    for (let b = from; b <= to;) {
      const left = Math.ceil((to - b + 1) / span), now = Date.now();
      if (now >= until || (narrowed && now + left * pace > until)) throw new Error(`${left} more reads of ${span} blocks each would not fit in this call's time${narrowed ? "; the node refused a longer range" : ""}`);
      const e = Math.min(to, b + span - 1);
      let got, failed = null;
      try {
        got = await read(b, e);
        if (Array.isArray(got) && got.length >= LOGS_AT_ONCE) throw new Error(`the node answered ${got.length} logs at once, so some may be missing`);
      } catch (err) { failed = err ?? new Error("the read failed"); }
      pace = Math.min(pace, Date.now() - now);
      if (failed) {
        if (span <= minSpan) throw failed;
        span = Math.max(minSpan, Math.floor(span / 2));
        narrowed = true;
        continue;
      }
      if (!Array.isArray(got)) throw new Error("the node answered something other than a list of logs");
      logs.push(...got);
      b = e + 1;
    }
    return logs;
  };
}

/** What the node itself answered with a failed read, in ethers' error (an eth_call's is under `info`), or null. */
export const nodeWords = (e) => { const m = e?.error?.message ?? e?.info?.error?.message; return typeof m === "string" ? m : null; };

const TRANSFER = ethers.id("Transfer(address,address,uint256)");
const REGISTRY_ABI = ["function balanceOf(address) view returns (uint256)", "function ownerOf(uint256) view returns (address)"];

/**
 * The ERC-8004 identities in `registry` (its address) that were minted to `owner` since block `from`, never left it, and
 * are its own now: { held, ids }, `held` its whole balance there, `ids` in the order they were minted. A wallet that holds
 * none costs that one read. Only a mint counts: anyone can transfer an identity with an open loan to a wallet, and a
 * repayment would then pay that loan (own audit); one that left and came back carries what its interim holder borrowed
 * (GHSA-mmp8). A transfer from the wallet to itself had no other holder, so it is not leaving. Any read that fails throws:
 * never "none". `until`: logScanner's, and it throws then even inside a read.
 */
export async function agentsMintedTo(owner, { provider, registry, from, until = Infinity }) {
  if (until === Infinity) return lookup(owner, { provider, registry, from });
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(no, Math.max(0, until - Date.now()), new Error("the node did not answer in time")); });
  try { return await Promise.race([lookup(owner, { provider, registry, from, until }), late]); } finally { clearTimeout(timer); }
}
async function lookup(owner, { provider, registry, from, until }) {
  const reg = new ethers.Contract(registry, REGISTRY_ABI, provider);
  const held = await reg.balanceOf(owner);
  if (held === 0n) return { held, ids: [] };
  const latest = await provider.getBlockNumber(), start = Number(from || Math.max(0, latest - MIN_LOG_SPAN));
  const scan = logScanner({ until }), who = ethers.zeroPadValue(owner, 32);
  const moved = (topics) => scan(start, latest, (fromBlock, toBlock) => provider.getLogs({ address: registry, topics: [TRANSFER, ...topics], fromBlock, toBlock }));
  const kept = new Set((await moved([ethers.zeroPadValue(ethers.ZeroAddress, 32), who])).map((l) => BigInt(l.topics[3])));
  // one value in each place (LOG_SPAN): one identity is asked for by its id, several by everything that left the wallet
  const only = kept.size === 1 ? ethers.toBeHex([...kept][0], 32) : null;
  if (kept.size) for (const l of await moved([who, null, only])) if (l.topics[2].toLowerCase() !== who.toLowerCase()) kept.delete(BigInt(l.topics[3]));
  const ids = [];
  for (const id of kept) {
    let now = null;
    // an id nobody owns any more reverts with a reason; a node's failure comes with none
    try { now = await reg.ownerOf(id); } catch (e) { if (e?.code !== "CALL_EXCEPTION" || !e.data || e.data === "0x") throw e; }
    if (now?.toLowerCase() === owner.toLowerCase()) ids.push(id);
  }
  return { held, ids };
}
