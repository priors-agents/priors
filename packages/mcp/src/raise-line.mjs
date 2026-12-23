// raise_line (PRIORS_JOIN=on; growth loop batch 35's EZ, docs/growth/mcp-raise-line.md): an agent treasury v4 lined whose
// record has earned treasury v5's second line takes it from its owner's wallet, in one confirmed call. What stops it, in
// which order and in which words is the SDK's own reader (./treasury-v5-move.mjs, the byte-for-byte copy of sdk/'s), so
// this tool, `priors move`, Go mode's reading and the hosted line_options cannot say different things.
//
// The steps, each skipped when the chain shows it done (so a call after a failure goes on from there, and nothing is
// sent twice), as the SDK's moveToTreasuryV5 runs them:
//   leave     the pool's leave(id): its line on treasury v4 closes (InviteBondV2 takes a bond only for an agent with no line)
//   release   InviteBond (v1)'s release(id): that line's bond goes back to whoever posted it
//   approve   USDG's approve to InviteBondV2, when the allowance is short
//   deposit   InviteBondV2's deposit(id): the new bond, from this wallet; it stays as long as the line, a default forfeits it
//   move      treasury v5's move(id, consent, sig): a first line on treasury v5
//   raise     treasury v5's raise(id): the second line
// Nothing is signed or sent without confirm: true, nor before every check that would stop the move passes. The pool
// consent the move needs is signed before `leave`: a wallet that cannot sign it keeps its line. Each transaction is sent
// as first_line sends its own (server.mjs flSend): simulated, its gas checked against the wallet's ETH, signed here (its
// hash known), kept on file, sent once, looked up after a failed broadcast, its receipt waited for; one not seen settled
// is TX_UNCONFIRMED, and the next call settles it before anything else.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { ethers } from "ethers";
import { moveRefusal, raiseEarned, raiseShortfall, raiseWait } from "./treasury-v5-move.mjs";

const AGENT_T = "tuple(bool enrolled,bool isRoot,bool defaulted,bool frozen,bool importedFromV1,uint64 enrolledAt,uint64 lastBorrowAt,uint64 lastRepayAt,uint256 sponsor,uint256 delegatedIn,uint256 delegatedOut,uint256 principalOut,uint256 activeLoans,uint256 premiumBps,uint256 premiumCap,uint256 loansRepaid,uint256 volumeRepaid,uint256 feesPaid,uint256 recourseHonored,uint256 childrenDefaulted,uint256 qualifiedRepaid,uint256 dollarSecondsRepaid)";
const CONSENT_T = "tuple(uint256 agentId,uint256 sponsorId,address owner,uint256 maxPremiumBps,uint256 nonce,uint256 deadline)";
const I = new ethers.Interface([
  `function getAgent(uint256) view returns (${AGENT_T})`, "function ownerDefaults(address) view returns (uint256)", "function custodian(address) view returns (bool)", "function freeBacking(uint256) view returns (uint256)",
  "function nonces(uint256) view returns (uint256)", `function consentDigest(${CONSENT_T} c) view returns (bytes32)`, "function leave(uint256 agentId)", "function ownerOf(uint256) view returns (address)",
  "function agentId() view returns (uint256)", "function firstLined(uint256) view returns (bool)", "function seeded(uint256) view returns (bool)", "function score(uint256) view returns (uint256)", "function eligibleForRaise(uint256) view returns (bool)",
  "function epochRoom() view returns (uint256)", "function raiseRoom() view returns (uint256)", "function raiseCap() view returns (uint256)", "function epochStart() view returns (uint64)", "function bond() view returns (address)",
  "function rules() view returns (uint256 reserveBps, uint256 firstLine, uint256 secondLine, uint256 epochCap, uint64 epochLength, uint64 minSeasoning, uint256 minQualified, uint256 minScore, uint64 idleAfter)",
  `function move(uint256 id, ${CONSENT_T} c, bytes consentSig)`, "function raise(uint256 id)",
  "function unusedReleaseAt(uint256) view returns (uint256)", "function amount() view returns (uint256)", "function release(uint256 agentId)", "function deposit(uint256 agentId)",
  "function balanceOf(address) view returns (uint256)", "function allowance(address owner, address spender) view returns (uint256)", "function approve(address spender, uint256 amount) returns (bool)",
  "error AlreadyBonded(uint256 agentId)", "error NotOwner(uint256 agentId)", "error AgentDefaulted(uint256 agentId)", "error LoanOpen(uint256 agentId)", "error NotTreasuryLine(uint256 agentId)", "error NotReleasable(uint256 agentId)",
  "error NotMovable(uint256 agentId)", "error NotEligible(uint256 agentId)", "error EpochCapReached(uint256 wanted, uint256 left)", "error RaiseCapReached(uint256 wanted, uint256 left)", "error OwnerDefaulted(address owner)",
  "error NotAdopted()", "error BadConsent()", "error ConsentExpired()", "error InsufficientBacking(uint256 rootId, uint256 requested, uint256 free)", "error IsFrozen(uint256 id)", "error Paused()", "error WrongSponsor(uint256 agentId, uint256 sponsorId)",
  "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)", "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
]);
// InviteBond (v1)'s bonds() and InviteBondV2's: their first two words, the depositor and the time, are the same
const BONDS = new ethers.Interface(["function bonds(uint256) view returns (address depositor, uint64 at, uint256 amount)"]);
const CONSENT_TYPES = { Consent: [{ name: "agentId", type: "uint256" }, { name: "sponsorId", type: "uint256" }, { name: "owner", type: "address" }, { name: "maxPremiumBps", type: "uint256" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" }] };
export const RAISE_STAGES = Object.freeze(["leave", "release", "approve", "deposit", "move", "raise"]);
const TX_RE = /^0x[0-9a-f]{64}$/;
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const zero = (a) => /^0x0{40}$/i.test(String(a));
const cap1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const isRevert = (e) => e?.code === "CALL_EXCEPTION";

/**
 * The one reading credit_status, repay, the session's start and raise_line share. `at`: { pool, usdg, registry, treasuryV4,
 * treasuryV5, inviteBond, inviteBondV2 }, addresses (null when the deployment lacks one: nothing is ever read or said).
 */
export function raiseReader({ provider, at: AT, withinTime, usd, pollMs = 1000 }) {
  const call = async (iface, to, fn, args, blockTag, ms) => { const r = iface.decodeFunctionResult(fn, await withinTime(provider.call({ to, data: iface.encodeFunctionData(fn, args), blockTag }), ms)); return r.length === 1 ? r[0] : r; };

  /**
   * What the chain says of agent `id`'s line and record at one block: the facts moveRefusal reads (`f`), `earned` (raiseEarned's
   * reading; on treasury v5's line, its own eligibleForRaise and raiseWait), and the bonds. Every read ends within `left()` ms;
   * one that fails throws. `from`: a block it must not be older than.
   */
  async function read(id, left, from = 0) {
    if (!AT) throw new Error("the deployment names no treasury v5");
    let block = await withinTime(provider.getBlock("latest"), left());
    for (let tries = 5; block.number < from; ) { // the node asked is behind a transaction already seen mined
      if (--tries <= 0) throw new Error("the node asked is behind this wallet's last transaction");
      await new Promise((ok) => setTimeout(ok, pollMs));
      block = await withinTime(provider.getBlock("latest"), left());
    }
    const tag = block.number;
    const one = (to, fn, args = []) => call(I, to, fn, args, tag, left());
    const owner = await one(AT.registry, "ownerOf", [id]).then((x) => ethers.getAddress(x), (e) => { if (isRevert(e)) return null; throw e; });
    const [agent, v4Root, v5Root, v4Lined, v5Lined, s4, s5, rules, score, room, raiseRoom, raiseCap, epochStart, eligible, bondAt, amount, b1, b2, marks, custodian] = await Promise.all([
      one(AT.pool, "getAgent", [id]), one(AT.treasuryV4, "agentId"), one(AT.treasuryV5, "agentId"), one(AT.treasuryV4, "firstLined", [id]), one(AT.treasuryV5, "firstLined", [id]),
      one(AT.treasuryV4, "seeded", [id]), one(AT.treasuryV5, "seeded", [id]), one(AT.treasuryV5, "rules"), one(AT.treasuryV5, "score", [id]), one(AT.treasuryV5, "epochRoom"),
      one(AT.treasuryV5, "raiseRoom"), one(AT.treasuryV5, "raiseCap"), one(AT.treasuryV5, "epochStart"), one(AT.treasuryV5, "eligibleForRaise", [id]), one(AT.treasuryV5, "bond"), one(AT.inviteBondV2, "amount"),
      call(BONDS, AT.inviteBond, "bonds", [id], tag, left()), call(BONDS, AT.inviteBondV2, "bonds", [id], tag, left()),
      owner ? one(AT.pool, "ownerDefaults", [owner]) : 0n, owner ? one(AT.pool, "custodian", [owner]) : false,
    ]);
    const [free, v1At] = await Promise.all([one(AT.pool, "freeBacking", [v5Root]), zero(b1.depositor) ? null : one(AT.inviteBond, "unusedReleaseAt", [id])]);
    const f = { agent, v4Root, v4Lined, v5Lined, ownerMarked: marks !== 0n && !custodian, seeded: s4 || s5, rules, score, room, free, raiseRoom, raiseCap, epochStart, v1ReleaseAt: v1At, now: BigInt(block.timestamp) };
    const onV5 = v5Root !== 0n && agent.sponsor === v5Root;
    const earned = v5Root === 0n || !owner || agent.frozen ? { earned: false }
      : onV5 ? { earned: eligible, loanOpen: false, wait: eligible ? raiseWait({ ...f, line: agent.delegatedIn }) : null } : raiseEarned(f);
    return { id, owner, f, v5Root, onV5, onV4: agent.sponsor === v4Root, eligible, earned, bondAt, amount, v1: zero(b1.depositor) ? null : { depositor: b1.depositor, amount: b1.amount }, v2: b2.depositor, block: tag };
  }

  /** The one sentence credit_status, repay and the session's start say of a reading: "" unless its record has earned the line.
   *  `tool`: raise_line is offered here; else where its owner takes it (`page`). */
  function earnedText(r, { tool, page }) {
    if (!r || !r.earned.earned) return "";
    const line = usd(r.f.rules.secondLine), w = r.earned.wait, why = w && (w.unread ? "whether it can go now could not be read just now" : w.why);
    const how = tool ? "raise_line takes it (called alone it only reads, and says what it takes)" : `its owner takes it with "Raise to $${Number(r.f.rules.secondLine) / 1e6}" in Go mode or at ${page}`;
    if (!r.onV4 && !r.onV5) return `Agent #${r.id} has no line now, and its record has earned a ${line} one: ${how}${w ? `, its ${usd(r.f.rules.firstLine)} first line now and the raise later (${why})` : ""}.`;
    const first = r.onV4 ? " Borrowing again first puts it off until that loan is repaid." : ""; // treasury v5 raises with a loan open
    if (r.earned.loanOpen) return `Agent #${r.id} has earned a ${line} line, once its open loan is repaid: then ${how}.${first}`;
    return `Agent #${r.id} has earned a ${line} line${w ? `, which cannot go now: ${why}. Then ${how}` : `: ${how}`}.${first}`;
  }

  /** repay's sentence for an agent whose record has not earned that line: { said, short }. `said`: how many of the loans
   *  it needs are repaid (the pool counts one kept `term` seconds, its minScoreTerm, or more), and, with all of them, what
   *  else; "" where the treasury raises no line by that rule (another backer's, one raised already, a seeded, frozen or
   *  defaulted record, a marked owner). `short`: a loan more brings it nearer. */
  function countText(r, term) {
    const a = r.f.agent, { rules } = r.f, have = BigInt(a.qualifiedRepaid), need = BigInt(rules.minQualified), line = usd(rules.secondLine), kept = `each kept at least ${+(Number(term) / 86_400).toFixed(2)} days`;
    if (r.earned.earned || !r.owner || !(r.onV4 || r.onV5) || a.defaulted || a.frozen || r.f.seeded || r.f.ownerMarked || a.delegatedIn >= rules.secondLine) return { said: "", short: false };
    if (have < need) return { said: `Agent #${r.id} has repaid ${have} of the ${need} loans a ${line} line needs, ${kept}.`, short: true };
    const rest = raiseShortfall({ agent: a, rules, score: r.f.score, now: r.f.now });
    return { said: rest.length ? `Agent #${r.id} has repaid the ${need} loans a ${line} line needs, ${kept}; it also needs ${rest.join(", ")}.` : "", short: false };
  }

  return { read, earnedText, countText, call };
}

/**
 * The tool. `h`: what the server lends it: provider, wallet, chainId, at (raiseReader's), reader (raiseReader's answer), stateDir
 * (null: memory), locked, withinTime, lookupTx, explain, succeeded, noFunds, ToolError, usd, units, onExplorer, pollMs,
 * callBudgetMs, held() (USDG held for payments signed and not settled) and bond (amount, id, after) => { sent(hash), end() }
 * with bond.undo(hash): the session's bond total and the day's limit, as first_line's count.
 */
export function makeRaiseLine(h) {
  const { provider, wallet, at: AT, withinTime, ToolError, usd, explain, reader: { read, call } } = h;
  function revertWhy(e) {
    for (let x = e, i = 0; x && i < 6; x = x.error ?? x.info?.error ?? x.cause, i++) {
      const d = typeof x.data === "string" ? x.data : typeof x.data?.data === "string" ? x.data.data : null;
      if (d && d.length >= 10) { try { const p = I.parseError(d); if (p) return `${p.name}(${p.args.map(String).join(", ")})`; } catch (_) { /* not one of these */ } }
    }
    return explain(e);
  }
  // ---- the record of a raise in progress: { rev, id, at, done: { <stage>: hash } (mined), tx?: { stage, hash, nonce,
  // sentBlock } (sent, not seen settled) }; memory only with PRIORS_STATE_DIR=off ----
  const file = wallet && h.stateDir ? join(h.stateDir, `raise-line-${wallet.address.toLowerCase()}.json`) : null;
  let mem = null;
  function from(v) {
    if (!v || typeof v !== "object" || !/^[0-9a-f]{16}$/.test(String(v.rev)) || !/^[1-9]\d{0,29}$/.test(String(v.id)) || !Number.isSafeInteger(v.at)) return null;
    const done = {};
    for (const k of RAISE_STAGES) if (v.done && v.done[k] !== undefined) { if (!TX_RE.test(String(v.done[k]))) return null; done[k] = String(v.done[k]); }
    let tx = null;
    if (v.tx !== undefined && v.tx !== null) {
      const t = v.tx;
      if (typeof t !== "object" || !RAISE_STAGES.includes(t.stage) || !TX_RE.test(String(t.hash)) || !Number.isSafeInteger(t.nonce) || t.nonce < 0 || !Number.isSafeInteger(t.sentBlock) || t.sentBlock < 0) return null;
      tx = { stage: t.stage, hash: String(t.hash), nonce: t.nonce, sentBlock: t.sentBlock };
    }
    return { rev: String(v.rev), id: String(v.id), at: v.at, done, ...(tx ? { tx } : {}) };
  }
  function readRec() {
    if (!file) return mem;
    if (!existsSync(file)) return null;
    let r = null;
    try { r = from(JSON.parse(readFileSync(file, "utf8"))); } catch (_) { r = null; }
    if (!r) throw new ToolError(`the record of a raise this wallet started (${file}) could not be read, so raise_line cannot tell what it already sent. Nothing was signed or sent: look this wallet up on https://robinhoodchain.blockscout.com/address/${wallet.address}, then remove that file.`);
    return r;
  }
  /** The record replaced by `next` (null: removed), only while it is still the one this call read (`rev`). */
  async function writeRec(next, rev) {
    const out = next ? { id: next.id, done: next.done || {}, ...(next.tx ? { tx: next.tx } : {}), rev: randomBytes(8).toString("hex"), at: Math.floor(Date.now() / 1000) } : null;
    const other = () => Object.assign(new Error("another session of this wallet changed its raise_line record"), { code: "OTHER_SESSION" });
    if (!file) { if ((mem?.rev ?? null) !== (rev ?? null)) throw other(); mem = out; return out; }
    return h.locked(() => {
      let cur = null;
      try { cur = from(JSON.parse(readFileSync(file, "utf8"))) || { rev: "unreadable" }; } catch (e) { cur = e?.code === "ENOENT" ? null : { rev: "unreadable" }; }
      if ((cur?.rev ?? null) !== (rev ?? null)) throw other();
      if (!out) { rmSync(file, { force: true }); return null; }
      mkdirSync(h.stateDir, { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
      writeFileSync(tmp, JSON.stringify(out), { mode: 0o600 });
      renameSync(tmp, file);
      return out;
    });
  }
  const bare = (r) => ({ id: r.id, done: r.done });
  const what = (stage, id) => ({ leave: `the close of agent #${id}'s line on treasury v4`, release: "the release of that line's bond", approve: "the new bond's approval to InviteBondV2", deposit: `the new bond's deposit for agent #${id}`, move: `agent #${id}'s move to treasury v5`, raise: `the raise of agent #${id}'s line` }[stage]);
  const again = "call raise_line { confirm: true } again";
  const otherSession = (after = "") => new ToolError(`another session of this wallet is running raise_line (its record in PRIORS_STATE_DIR changed meanwhile). ${after}Nothing more was sent: ${again} in a minute.`);
  const unconfirmed = (stage, id, hash, why, after) => new ToolError(`TX_UNCONFIRMED: ${what(stage, id)} was sent (tx ${hash}) and ${why}: it may still land. ${after}raise_line sends nothing more while this transaction is unresolved: ${again} in a minute; it goes on from where this call stopped (${h.onExplorer(hash)}).`);

  /** A transaction an earlier call sent, settled into the record (mined, or dropped with its nonce used), or TX_UNCONFIRMED. */
  async function settle(rec, end, left) {
    const t = rec.tx, seen = await h.lookupTx(t.hash, end);
    if (seen && seen.state === "mined") {
      const ok = h.succeeded(seen.rc);
      if (!ok) h.bond.undo(t.hash);
      try { return { rec: await writeRec({ ...bare(rec), done: ok ? { ...rec.done, [t.stage]: t.hash } : rec.done }, rec.rev), at: Number(BigInt(seen.rc.blockNumber)) }; } catch (_) { throw otherSession(); }
    }
    if (seen && seen.state === "unknown") {
      let used = null;
      try { const n = await withinTime(provider.getBlockNumber(), left()); used = Number(await withinTime(provider.getTransactionCount(wallet.address, n), left())) > t.nonce; } catch (_) { used = null; }
      if (used) { h.bond.undo(t.hash); try { return { rec: await writeRec(bare(rec), rec.rev), at: 0 }; } catch (_) { throw otherSession(); } }
    }
    throw unconfirmed(t.stage, rec.id, t.hash, seen ? (seen.state === "unknown" ? "the node does not know it yet" : "it is not mined yet") : "it could not be looked up just now", "");
  }

  /** One step sent: { rec, rc, hash }. */
  async function send(rec, stage, to, data, c) {
    const me = wallet.address, w = what(stage, c.id);
    if (c.end - Date.now() < c.stepMs) throw new ToolError(`raise_line stopped before ${w}: this call's time ran out. ${c.after()}Nothing more was signed or sent: ${again}; it goes on from here.`);
    let gasLimit, fee, balance;
    // refused right after a transaction of this call: the node asked may be a block behind it, so it is asked again
    for (let tries = c.sent ? 4 : 1; ;) {
      try {
        const est = await withinTime(provider.estimateGas({ from: me, to, data }), c.left());
        gasLimit = est + est / 4n;
        break;
      } catch (e) {
        if (--tries > 0 && isRevert(e) && c.end - Date.now() > c.stepMs) { await new Promise((ok) => setTimeout(ok, h.pollMs)); continue; }
        throw new ToolError(`${cap1(w)} ${isRevert(e) ? `would be refused on chain (${revertWhy(e)})` : `could not be prepared just now (${explain(e)})`}. ${c.after()}Nothing more was signed or sent.`);
      }
    }
    try { [fee, balance] = await Promise.all([withinTime(provider.getFeeData(), c.left()), withinTime(provider.getBalance(me), c.left())]); } catch (e) { throw new ToolError(`the gas of ${w} could not be read just now (${explain(e)}). ${c.after()}Nothing more was signed or sent: ${again} in a minute.`); }
    const price = fee.maxFeePerGas ?? fee.gasPrice;
    if (price === null || price === undefined) throw new ToolError(`no gas price could be read from the chain just now. ${c.after()}Nothing more was signed or sent: ${again} in a minute.`);
    if (balance < gasLimit * price) throw new ToolError(`This wallet (${me}) holds ${ethers.formatEther(balance)} ETH on Robinhood Chain, and ${w} needs up to ${ethers.formatEther(gasLimit * price)} ETH for gas. ${c.after()}Nothing more was signed or sent: add ETH to this wallet, then ${again}.`);
    let signed, nonce;
    try {
      const pop = await wallet.populateTransaction({ to, data, gasLimit, ...(fee.maxFeePerGas !== null && fee.maxFeePerGas !== undefined ? { maxFeePerGas: fee.maxFeePerGas, maxPriorityFeePerGas: fee.maxPriorityFeePerGas ?? 0n } : { gasPrice: fee.gasPrice }) });
      nonce = Number(pop.nonce);
      signed = await wallet.signTransaction(pop);
    } catch (e) { throw new ToolError(`${w} could not be prepared (${explain(e)}). ${c.after()}Nothing more was sent: ${again} in a minute.`); }
    const hash = ethers.keccak256(signed);
    let r;
    try { r = await writeRec({ ...(rec ? bare(rec) : { id: String(c.id), done: {} }), tx: { stage, hash, nonce, sentBlock: c.block } }, rec?.rev ?? null); } catch (e) {
      if (e?.code === "OTHER_SESSION") throw otherSession(c.after());
      throw new ToolError(`${w} could not be kept on file in PRIORS_STATE_DIR (${explain(e)}), so it was not sent. ${c.after()}Fix that directory, then ${again}.`);
    }
    if (stage === "deposit") c.ticket.sent(hash);
    c.sent = true;
    let seen = null;
    try { await withinTime(provider.send("eth_sendRawTransaction", [signed]), c.left()); } catch (e) {
      seen = await h.lookupTx(hash, c.end);
      if (!seen) throw unconfirmed(stage, c.id, hash, `its broadcast got no clear answer (${explain(e)})`, c.after());
      if (seen.state === "unknown") {
        if (h.noFunds(e)) { h.bond.undo(hash); try { await writeRec(bare(r), r.rev); } catch (_) { /* settled next time */ } throw new ToolError(`The node refused ${w}: this wallet's ETH does not cover its gas (${explain(e)}). ${c.after()}Nothing more was sent: add ETH to this wallet, then ${again}.`); }
        throw unconfirmed(stage, c.id, hash, `its broadcast failed (${explain(e)}) and the node does not show it`, c.after());
      }
    }
    const since = Date.now();
    let rc = seen && seen.state === "mined" ? seen.rc : null;
    while (!rc) {
      try { rc = await withinTime(provider.send("eth_getTransactionReceipt", [hash]), Math.max(1, c.waitEnd - Date.now())); } catch (_) { rc = null; }
      if (rc) break;
      if (Date.now() + h.pollMs >= c.waitEnd) throw unconfirmed(stage, c.id, hash, `its receipt was not seen within ${Math.max(1, Math.round((Date.now() - since) / 1000))} s`, c.after());
      await new Promise((ok) => setTimeout(ok, h.pollMs));
    }
    const ok = h.succeeded(rc);
    let next;
    try { next = await writeRec({ ...bare(r), done: ok ? { ...r.done, [stage]: hash } : r.done }, r.rev); } catch (_) { next = r; /* the next call settles it from its receipt */ }
    if (!ok) { h.bond.undo(hash); throw new ToolError(`${cap1(w)} (tx ${hash}) was mined and reverted: it moved nothing. ${c.after()}Nothing else was sent: ${again} to try once more.`); }
    return { rec: next, rc, hash };
  }

  // SHORTCUT: the later steps' gas cannot be estimated before the ones they follow, so the up-front ETH check and the words
  // take these ceilings, about twice what a fork of mainnet used (docs/growth/mcp-raise-line.md); each transaction is
  // estimated again before it is signed. Ceiling: a chain change that makes those calls cost more. Upgrade trigger: a
  // raise_line that stops on gas after its line is closed.
  const GAS = { leave: 120_000n, release: 270_000n, approve: 120_000n, deposit: 400_000n, move: 600_000n, raise: 400_000n };
  /** The steps still to send for reading `r`, from the chain's own state. */
  function toSend(r) {
    const out = [];
    if (!r.onV5) {
      if (r.onV4) out.push("leave");
      if (r.v1) out.push("release");
      if (!same(r.v2, wallet.address)) out.push("approve", "deposit");
      out.push("move");
    }
    return [...out, "raise"];
  }

  async function run({ id, confirm }, deadline) {
    if (!AT) throw new ToolError("raise_line needs treasury v5's addresses, which this server's deployment record lacks. Nothing was signed or sent.");
    const me = wallet.address, margin = Math.min(1000, h.callBudgetMs / 10), end = deadline - margin, waitEnd = end - margin, stepMs = Math.min(10_000, Math.floor(h.callBudgetMs / 4));
    const left = () => Math.max(1, end - Date.now());
    let rec = readRec(), from = 0;
    // a transaction in flight is settled first; a call that only reads says so and changes nothing
    if (rec && rec.tx && confirm) { const s = await settle(rec, end, left); rec = s.rec; from = s.at; }
    if (rec && rec.id !== String(id) && !rec.tx && confirm) { try { rec = await writeRec(null, rec.rev); } catch (_) { throw otherSession(); } }
    let r;
    try { r = await read(id, left, from); } catch (e) { throw new ToolError(`agent #${id}'s line and record could not be read from the chain just now (${explain(e)}). Nothing was signed or sent: try again in a minute.`); }
    const { f } = r, first = usd(f.rules.firstLine), second = usd(f.rules.secondLine), a = f.agent;
    if (!r.owner || !same(r.owner, me)) throw new ToolError(`This wallet (${me}) does not own agent #${id}${r.owner ? ` (its owner is ${r.owner})` : ": it does not exist on the registry"}. raise_line moves only the line of an agent this wallet owns. Nothing was signed or sent.`);
    if (r.v5Root === 0n || !same(r.bondAt, AT.inviteBondV2)) throw new ToolError("treasury v5 on chain is not the one this server's deployment record describes (its root or its bond contract). Nothing was signed or sent: update @priors/mcp.");
    const done = () => (rec && rec.id === String(id) ? rec.done : {});
    const data = (more) => ({ agentId: Number(id), line: h.units(a.delegatedIn), raisedTo: h.units(f.rules.secondLine), confirmed: !!confirm, ...more });
    if (r.onV5 && a.delegatedIn >= f.rules.secondLine) {
      if (rec && !rec.tx && confirm) { try { await writeRec(null, rec.rev); } catch (_) { /* kept: the next call answers the same */ } }
      return { text: `Agent #${id} has its ${usd(a.delegatedIn)} line on treasury v5 already${done().raise ? ` (raised in tx ${done().raise})` : ""}: there is nothing to take. Nothing was signed or sent.`, structured: data({ raised: true, tx: done() }) };
    }
    // every check that would stop it, in the SDK's words (its own line on treasury v5: the raise's conditions alone)
    const stop = r.onV5 ? (r.eligible ? r.earned.wait : { why: "treasury v5's own check does not pass it for a raise now (its record, its line or its owner's)" }) : a.frozen ? { why: "its line is frozen" } : moveRefusal(f);
    if (stop) {
      const why = stop.unread ? "a fact its move depends on could not be read" : stop.why;
      return { text: `Agent #${id} ${r.earned.earned ? `has earned a ${second} line, and it` : ""} cannot take ${r.earned.earned ? "it" : `a ${second} line`} now: ${why}. Nothing was signed or sent${r.onV4 && a.delegatedIn > 0n ? `, and its ${usd(a.delegatedIn)} line is as it was` : ""}.`.replace("  ", " "), structured: data({ earned: !!r.earned.earned, open: false, check: stop.check || null, why, resetAt: stop.resetAt ?? null }) };
    }
    const steps = toSend(r), bonded = !steps.includes("deposit"), raiseHeld = r.onV5 ? null : raiseWait(f); // not null here only with no line to close
    const back = r.v1 && same(r.v1.depositor, me) ? r.v1.amount : 0n;
    const outcome = raiseHeld ? `its ${first} first line on treasury v5 now, and its raise to ${second} later (${raiseHeld.unread ? "whether one can go now could not be read" : raiseHeld.why})` : `a ${second} line`;
    let price = null, eth = null, usdg = null;
    try {
      const [fee, bal, u] = await Promise.all([withinTime(provider.getFeeData(), left()), withinTime(provider.getBalance(me), left()), call(I, AT.usdg, "balanceOf", [me], r.block, left())]);
      price = fee.maxFeePerGas ?? fee.gasPrice ?? null; eth = bal; usdg = u;
    } catch (e) { if (confirm) throw new ToolError(`this wallet's balances or the gas price could not be read just now (${explain(e)}). Nothing was signed or sent: ${again} in a minute.`); }
    const gas = steps.reduce((t, s) => t + GAS[s], 0n), needs = price === null ? null : gas * price;
    if (!confirm) {
      const parts = [
        ...(r.onV4 ? [`closes its ${usd(a.delegatedIn)} line on treasury v4`] : []),
        ...(r.v1 ? [`returns that line's ${usd(r.v1.amount)} bond to ${same(r.v1.depositor, me) ? "this wallet" : r.v1.depositor}`] : []),
        ...(bonded || r.onV5 ? [] : [`posts a new ${usd(r.amount)} bond from this wallet (InviteBondV2: it stays there as long as the line does, and a default forfeits it)`]),
        ...(r.onV5 ? [] : [`opens a ${first} line on treasury v5`]), ...(raiseHeld ? [] : [`raises it to ${second}`]),
      ];
      const short = !bonded && !r.onV5 && usdg !== null && usdg + back < r.amount ? ` This wallet holds ${usd(usdg)}${back > 0n ? ` (${usd(back)} more comes back with the old bond)` : ""}, less than the new bond: add USDG first.` : "";
      return {
        text: [
          `Agent #${id} ${r.onV5 || !raiseHeld ? `has earned a ${second} line` : `can go back to the treasury's line: ${outcome}`}: ${a.qualifiedRepaid} qualified loans repaid, ${Math.floor(Number(f.now - a.enrolledAt) / 86400)} days since it enrolled, an on-chain score of ${f.score}.`,
          `Taking it ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}` : parts[0]}. Up to ${steps.length} transaction${steps.length === 1 ? "" : "s"} from this wallet (${steps.join(", ")})${needs === null ? "" : `, at most about ${ethers.formatEther(needs)} ETH of gas`}.${short}`,
          ...(r.onV4 ? ["Its line closes before the new one opens: if treasury v5's room goes to someone else in between, the agent has no line, or stays at the first line, until raise_line is called again."] : []),
          ...(rec && rec.tx ? [`${cap1(what(rec.tx.stage, rec.id))}, which an earlier raise_line sent (tx ${rec.tx.hash}), was not seen settled: a confirmed call settles it first.`] : []),
          "Nothing was signed or sent. With its owner's agreement, call raise_line { confirm: true }.",
        ].join("\n"),
        structured: data({ earned: true, open: true, steps, bond: bonded || r.onV5 ? null : h.units(r.amount), raiseNow: !raiseHeld, resetAt: raiseHeld?.resetAt ?? null, maxGasEth: needs === null ? null : ethers.formatEther(needs) }),
      };
    }

    // ---- confirmed: what this wallet pays, then the consent, then the steps ----
    const sentSoFar = () => { const d = Object.entries(done()); return d.length ? `Done so far: ${d.map(([k, x]) => `${k} (tx ${x})`).join(", ")}. ` : ""; };
    let noLine = !r.onV4 && !r.onV5;
    const after = () => sentSoFar() + (noLine ? `Agent #${id} has no line until its move goes through. ` : "");
    if (price === null) throw new ToolError(`no gas price could be read from the chain just now. ${after()}Nothing more was signed or sent: ${again} in a minute.`);
    if (eth < needs) throw new ToolError(`This wallet (${me}) holds ${ethers.formatEther(eth)} ETH on Robinhood Chain, and what is left (${steps.join(", ")}) needs up to ${ethers.formatEther(needs)} ETH for gas. ${after()}Nothing more was signed or sent: add ETH to this wallet, then ${again}.`);
    const c = { id, block: r.block, end, left, waitEnd, stepMs, after, sent: false, ticket: null };
    try {
      if (!r.onV5) {
        if (!bonded) {
          let held = 0n;
          try { held = BigInt(h.held() || 0n); } catch (_) { held = 0n; }
          if (usdg + back - held < r.amount) throw new ToolError(`The new bond takes ${usd(r.amount)} from this wallet (${me}), which holds ${usd(usdg)}${back > 0n ? ` and gets ${usd(back)} back with the old bond` : ""}${held > 0n ? `, ${usd(held)} of it held for payments signed and not settled yet` : ""}. ${after()}Nothing more was signed or sent: add USDG to this wallet, then ${again}.`);
          c.ticket = h.bond(r.amount, id, after());
        }
        // the consent first: a wallet that cannot sign it keeps its line. Leaving, the release and the deposit do not touch
        // the pool's consent nonce, so it still holds at the move
        let consent, sig;
        const domain = { name: "Priors Credit", version: "2", chainId: h.chainId, verifyingContract: AT.pool };
        try {
          const nonce = await call(I, AT.pool, "nonces", [id], "latest", left());
          consent = { agentId: id, sponsorId: r.v5Root, owner: me, maxPremiumBps: 0n, nonce, deadline: f.now + 3600n };
          const onchain = await call(I, AT.pool, "consentDigest", [Object.values(consent)], "latest", left());
          if (!same(onchain, ethers.TypedDataEncoder.hash(domain, CONSENT_TYPES, consent))) throw new Error("the pool computes another digest for it");
          sig = await wallet.signTypedData(domain, CONSENT_TYPES, consent);
        } catch (e) { throw new ToolError(`the pool consent the move needs could not be prepared or signed (${explain(e)}). ${after()}Nothing more was sent: ${again} in a minute.`); }
        for (const stage of steps) {
          if (stage === "raise") break;
          const [to, input] = { leave: () => [AT.pool, I.encodeFunctionData("leave", [id])], release: () => [AT.inviteBond, I.encodeFunctionData("release", [id])],
            approve: () => [AT.usdg, I.encodeFunctionData("approve", [AT.inviteBondV2, r.amount])], deposit: () => [AT.inviteBondV2, I.encodeFunctionData("deposit", [id])],
            move: () => [AT.treasuryV5, I.encodeFunctionData("move", [id, Object.values(consent), sig])] }[stage]();
          // its line closes only with time left in this call to open the new one
          if (stage === "leave" && end - Date.now() < h.callBudgetMs / 2) throw new ToolError(`raise_line did not close agent #${id}'s line: too little of this call's time was left to open the new one. Nothing was sent: ${again}.`);
          if (stage === "release" && c.sent) { // InviteBond's release is anyone's call: gone already, nothing to send
            const b = await call(BONDS, AT.inviteBond, "bonds", [id], "latest", left()).catch(() => null);
            if (b && zero(b.depositor)) continue;
          }
          if (stage === "approve") {
            let allowance;
            try { allowance = await call(I, AT.usdg, "allowance", [me, AT.inviteBondV2], "latest", left()); } catch (e) { throw new ToolError(`the bond's allowance could not be read just now (${explain(e)}). ${after()}Nothing more was signed or sent: ${again} in a minute.`); }
            if (allowance >= r.amount) continue;
          }
          const out = await send(rec, stage, to, input, c);
          rec = out.rec; from = Number(BigInt(out.rc.blockNumber));
          if (stage === "leave") noLine = true;
          if (stage === "move") noLine = false;
        }
      }
      // the raise: read again, as others draw on the same week's budget; the line on treasury v5 stands whatever it says
      let raised = false, later = null;
      try {
        const now = await read(id, left, from), on = now.f.agent.delegatedIn;
        raised = on >= f.rules.secondLine; // treasury v5's keeper raised it meanwhile
        later = raised ? null : now.eligible ? raiseWait({ ...now.f, line: on }) : { why: "treasury v5's own check does not pass it yet" };
      } catch (_) { later = { why: "whether this week's raises have room could not be read just now" }; }
      if (!raised && !later) {
        try { rec = (await send(rec, "raise", AT.treasuryV5, I.encodeFunctionData("raise", [id]), c)).rec; raised = true; } catch (e) {
          if (/^TX_UNCONFIRMED/.test(String(e?.message))) throw e;
          later = { why: String(e?.message || e).split(". ")[0], keeper: true };
        }
      }
      const tx = done();
      try { await writeRec(null, rec?.rev ?? null); } catch (_) { /* left: the next call finds the line and clears it */ }
      const text = raised ? `Agent #${id} has its ${second} line, from treasury v5 (root #${r.v5Root}).`
        : `Agent #${id} is on treasury v5's ${first} line; its raise to ${second} did not go now: ${later.why}. ${later.keeper ? "Treasury v5's keeper raises a qualifying line within about 30 minutes, while the week's raises last." : later.resetAt ? "Treasury v5's keeper raises it once new ones open, or call raise_line then." : "Call raise_line again later."}`;
      return {
        text: [text, `Its bond, ${usd(r.amount)} in InviteBondV2, stays there as long as the line does, and a default forfeits it.`, `Transactions: ${Object.entries(tx).map(([k, x]) => `${k} ${x}`).join(", ") || "none"}.`, ...(raised ? ["So that its next loan is repaid on time by itself: autopay_on."] : [])].join("\n"),
        structured: data({ earned: true, raised, line: h.units(raised ? f.rules.secondLine : f.rules.firstLine), tx, why: raised ? null : later.why, resetAt: later?.resetAt ?? null }),
      };
    } finally { if (c.ticket) c.ticket.end(); }
  }
  return { run };
}
