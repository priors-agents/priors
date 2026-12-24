// Priors v2 credit line on Robinhood Chain, the parts a payer and an MCP server need: borrow the gap before a
// purchase, repay, read an agent's line, record and score. ethers v6.
//
// `borrowGap` and `settleLoans` are a port of sdk/float.mjs (repository `priors`, 2026-09-24), kept rule for rule:
// maxBorrow is checked against the PRICE before any transaction, the draw is max(shortfall, pool minLoan), the term
// defaults to 7 days clamped into the pool's range (an explicit term above maxTerm is refused), the fee is bounded by
// the pool's own quote (or maxFee), and the draw lands in the payer's wallet because EIP-3009 needs the payer to hold
// the funds. The package carries its own copy so it installs on its own; the package tests check it
// against sdk/float.mjs on the same inputs.
import { ethers } from "ethers";
import { robinhood, DEFAULT_TERM_SECONDS, formatUsdg } from "./robinhood.mjs";
import { repayWindow } from "./autopay.mjs";
import { gasWithMargin, sendWithMargin, minedRevert as revertOf } from "./gas-margin.mjs";
export { gasWithMargin, sendWithMargin };

const LOAN_T = "tuple(uint256 agentId, uint256 sponsorId, uint256 principal, uint256 fee, uint256 sponsorCut, uint256 reserveCut, uint256 premium, address owner, uint64 issuedAt, uint64 dueAt, uint64 defaultableAt, uint64 minScoreTerm, uint64 closedAt, uint8 status)";
const AGENT_T = "tuple(bool enrolled,bool isRoot,bool defaulted,bool frozen,bool importedFromV1,uint64 enrolledAt,uint64 lastBorrowAt,uint64 lastRepayAt,uint256 sponsor,uint256 delegatedIn,uint256 delegatedOut,uint256 principalOut,uint256 activeLoans,uint256 premiumBps,uint256 premiumCap,uint256 loansRepaid,uint256 volumeRepaid,uint256 feesPaid,uint256 recourseHonored,uint256 childrenDefaulted,uint256 qualifiedRepaid,uint256 dollarSecondsRepaid)";
const PARAMS_T = "tuple(uint256 minLoan, uint256 maxLoan, uint64 minTerm, uint64 maxTerm, uint64 grace, uint64 minScoreTerm, uint256 feeBps, uint256 sponsorFeeBps, uint256 protocolFeeBps, uint256 minStake, uint256 maxUtilizationBps, uint256 keeperBounty)";

/** CreditPoolV2, the subset used here, with its custom errors so a revert decodes to a name. */
export const POOL_ABI = [
  "function usdg() view returns (address)",
  "function registry() view returns (address)",
  `function getParams() view returns (${PARAMS_T})`,
  "function quoteFee(uint256 agentId, uint256 principal, uint64 term) view returns (uint256 fee, uint256 sponsorCut, uint256 reserveCut, uint256 premium)",
  "function borrow(uint256 agentId, uint256 amount, uint64 term, address to, uint256 maxFee) returns (uint256)",
  "function repay(uint256 loanId, uint256 expectedAgentId, uint256 maxDue)",
  "function loansOf(uint256 id) view returns (uint256[])",
  `function getLoan(uint256 loanId) view returns (${LOAN_T})`,
  `function getAgent(uint256) view returns (${AGENT_T})`,
  "function isController(uint256 id, address who) view returns (bool)",
  // the pool marks the owner of an agent that defaulted (custodians, which hold others' agents, are skipped)
  "function ownerDefaults(address owner) view returns (uint256)",
  "function custodian(address who) view returns (bool)",
  "function pausedUntil() view returns (uint64)",
  // what borrow checks beyond the agent (drawRefusal): the fee it locks in the
  // sponsor's free backing, and the sponsor's hook, which it asks before every loan
  "function freeBacking(uint256 rootId) view returns (uint256)",
  "function hook(uint256 rootId) view returns (address)",
  "event Borrowed(uint256 indexed loanId, uint256 indexed agentId, uint256 indexed sponsorId, uint256 principal, uint256 fee, uint64 dueAt, address to)",
  "error Paused()", "error ZeroAmount()", "error NotOwnerOf(uint256 id, address caller)", "error NotController(uint256 id, address caller)",
  "error InvalidAgent(uint256 id)", "error IsRoot(uint256 id)", "error AgentDefaulted(uint256 id)", "error V1Busy(uint256 id)",
  "error InsufficientCapacity(uint256 id, uint256 requested, uint256 available)", "error InsufficientLiquidity(uint256 requested, uint256 available)",
  "error UtilizationTooHigh()", "error LoanSizeOutOfRange(uint256 amount)", "error TermOutOfRange(uint64 term)", "error FeeTooHigh(uint256 fee, uint256 maxFee)",
  "error IsFrozen(uint256 id)", "error OwnerDefaulted(address owner)", "error BorrowBlockedByBacker(uint256 rootId)",
  "error LoanNotActive(uint256 loanId)", "error WrongLoan(uint256 loanId)", "error DueTooHigh(uint256 due, uint256 maxDue)",
];
/** CreditLensV2: the score (0..1000) and v1-layout credit report. */
export const LENS_ABI = [
  "function score(uint256 id) view returns (uint256)",
  "function available(uint256 id) view returns (uint256)",
];
export const ERC20_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
  "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
];
const REGISTRY_ABI = ["function ownerOf(uint256) view returns (address)", "function getAgentWallet(uint256 agentId) view returns (address)"];
/** SeatVaultV5 (a root that backs lines with the owner's $PRIORS), the calls a borrow on its line needs: V5 vouches
 *  nothing at the open and raises the pool's vouch only on `refresh`, by the owner or by the pool delegate V5 recorded
 *  (`noteDelegate`, anyone may send it) at least 24 h before. */
export const V5_ABI = [
  "function refresh(uint256 id)",
  "function noteDelegate(uint256 id)",
  "function delegateOf(uint256 id) view returns (address who, uint64 at)",
  "error BookNotOpen()", "error NoPrice()",
];
/** V5's C.DELEGATE_WAIT: a key V5 recorded raises the line, and borrows on it, this long after. */
export const V5_DELEGATE_WAIT_S = 86_400;
/** V5's C.MAX_LOAN_TERM (a constant with no getter): its canBorrow refuses a longer term, and the pool then reverts
 *  BorrowBlockedByBacker. */
export const V5_MAX_TERM_S = 10 * 86_400;
/** The Priors stock vault (a root that backs lines with the agent's own stock tokens), the reads creditStatus needs. */
export const STOCK_VAULT_ABI = [
  "function agentId() view returns (uint256)",
  "function params() view returns (uint256 ltvBps, uint256 maxLine, uint256 epochCap, uint64 epochLength)",
  "function getPosition(uint256 id) view returns (tuple(address depositor, address owner, address token, uint64 openedAt, bool closing, uint8 status, uint128 line, uint256 amount))",
  "function valueOf(address token, uint256 amount) view returns (bool ok, uint256 value)",
  "function lendStatus(address token) view returns (uint8)",
  "function ltvOf(uint256 id, address token) view returns (uint256)", // id 0: the stock's own; else with the agent's record bonus
  "function borrowRoom(uint256 id) view returns (uint256)",
  "function held(address token) view returns (uint256)", // what the vault owes of a token, all positions together
];
/** Why the stock vault holds new loans on a token (StockVault.lendStatus; 0: no hold). */
export const STOCK_HOLDS = ["", "the price moved sharply", "a multiplier change", "the token is paused", "the token blocks the vault"];
const POSITION_STATUS = ["none", "open", "closed", "seized", "written off"];
/** The vault's own `valueOf`: on an ethers Contract, `vault.valueOf` is Object.prototype.valueOf, not the function. */
const vaultValueOf = (vault, token, amount) => (typeof vault.getFunction === "function" ? vault.getFunction("valueOf")(token, amount) : vault.valueOf(token, amount));
/** What the vault would pay position `p` now (its `_payout`): all of it, or after an issuer burn from the vault its
 *  share, amount x balance / held. `p.amount` when that cannot be read. */
async function payoutOf(vault, p) {
  try {
    const at = vault.target ?? (await vault.getAddress());
    const [held, balance] = await Promise.all([vault.held(p.token), new ethers.Contract(p.token, ERC20_ABI, vault.runner).balanceOf(at)]);
    const a = BigInt(p.amount), h = BigInt(held), b = BigInt(balance);
    return h === 0n || b >= h ? a : (a * b) / h;
  } catch (_) { return BigInt(p.amount); }
}
export const LOAN_STATUS = ["none", "active", "repaid", "defaulted"];
const LOAN_ACTIVE = 1n;

/** A refusal or failure with a stable `code` (the same codes as sdk/float.mjs's FloatError). */
export class PayError extends Error {
  constructor(code, message, details = {}) { super(message); this.name = "PayError"; this.code = code; Object.assign(this, details); }
}

/** A pool address or contract, bound to `runner`. A plain object without `connect` (a test double) is used as is. */
export const poolContract = (pool, runner) => (typeof pool === "string" ? new ethers.Contract(pool, POOL_ABI, runner) : pool && typeof pool.connect === "function" ? pool.connect(runner) : pool);

/** "Name(args)" for a contract revert when it decodes, else the provider's short message. */
export function explainRevert(err, iface = new ethers.Interface(POOL_ABI)) {
  const data = err?.data ?? err?.info?.error?.data ?? err?.error?.data;
  if (err?.revert?.name) return `${err.revert.name}(${(err.revert.args || []).map(String).join(", ")})`;
  if (typeof data === "string" && data.length >= 10) {
    for (const i of [iface, new ethers.Interface(ERC20_ABI)]) {
      try { const e = i.parseError(data); if (e) return `${e.name}(${e.args.map(String).join(", ")})`; } catch (_) { /* next */ }
    }
  }
  return err?.shortMessage || err?.reason || err?.message || String(err);
}

/** How long the node is asked about a refused broadcast's hash before it counts as "may have been sent". */
const LOOKUP_MS = 10_000;

/**
 * The hash of the signed transaction a failed broadcast carried, or null. ethers keeps the signed bytes in
 * `e.transaction` when the node answers eth_sendRawTransaction with an error it names (INSUFFICIENT_FUNDS, NONCE_EXPIRED,
 * REPLACEMENT_UNDERPRICED); a refused estimate keeps the unsigned request there, which has no hash.
 */
export function refusedTxHash(e) {
  const raw = e?.transaction;
  return typeof raw === "string" && /^0x(?:[0-9a-fA-F]{2})+$/.test(raw) ? ethers.keccak256(raw) : null;
}

/**
 * Whether `e`, thrown before a transaction's hash came back, shows that nothing was sent (GHSA-rh27-m4c4-p2c7).
 * CALL_EXCEPTION (ethers raises it for a refused estimate, before anything is signed) and INSUFFICIENT_FUNDS without
 * signed bytes (the estimate's) do. INSUFFICIENT_FUNDS on the broadcast does only while the node does not know the
 * signed transaction's hash: ethers' default transport sends a request again after an HTTP 429 (and after a redirect),
 * and a node that took the first copy answers the identical bytes "insufficient funds", so a borrow that went through
 * looked refused. A lookup that fails or takes over LOOKUP_MS, or no provider to ask (`runner.provider`, or `runner`),
 * means it may have been sent; so does any other error. A node behind a load balancer may still answer the lookup from
 * a backend that has not seen the transaction yet: only signing first and sending once closes that (SECURITY-v2 C-13).
 */
export async function refusedUnsent(e, runner) {
  if (e?.code === "CALL_EXCEPTION") return true;
  if (e?.code !== "INSUFFICIENT_FUNDS") return false;
  const hash = refusedTxHash(e);
  if (hash === null) return true;
  const provider = runner?.provider ?? runner;
  if (!provider || typeof provider.getTransaction !== "function") return false;
  let timer;
  try {
    const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error("timed out")), LOOKUP_MS); timer.unref?.(); });
    return (await Promise.race([provider.getTransaction(hash), late])) === null;
  } catch (_) {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Send a borrow and wait for its receipt. Once the transaction may have left, a lost answer (the broadcast's or the
 * receipt's) may hide a loan that mined: it throws BORROW_UNCONFIRMED carrying the amount as `borrowed` (`loanId` and
 * `dueAt` unknown, `unconfirmed: true`, the tx `hash` when known), for the caller to count and to tell its user to check
 * and repay (GHSA-v9xj). Only a refusal that shows nothing was borrowed is rethrown as is: a mined revert
 * (CALL_EXCEPTION with its receipt), and before a hash came back what refusedUnsent says was not sent (the estimate's
 * CALL_EXCEPTION or INSUFFICIENT_FUNDS; the node's "insufficient funds" for a signed borrow it does not know). Its
 * "insufficient funds" for one it knows answers a copy ethers sent again after the first was taken: BORROW_UNCONFIRMED,
 * with that hash (GHSA-rh27-m4c4-p2c7).
 */
async function sendBorrow(poolC, args, amount, prefix) {
  return sendOnce(() => sendWithMargin(poolC, "borrow", args, poolC.runner), poolC.runner, (hash, e) => new PayError("BORROW_UNCONFIRMED", lostText(`${prefix}a borrow of ${amount}`, hash, e, "opened a loan"),
    { borrowed: amount, loanId: null, dueAt: null, unconfirmed: true, hash, cause: e }), [`${prefix}the borrow of ${formatUsdg(amount)} USDG`, "nothing was borrowed"]);
}

/** gas-margin.mjs's minedRevert, as this package's error. */
export const minedRevert = (e, tx, what, not) => revertOf(e, tx, what, not, PayError);

/**
 * Send one write (`send()` gives its transaction) and wait for its receipt, under the borrow's rule (C-13): once the
 * transaction may have left, a lost answer (the broadcast's or the receipt's) may hide one that mined, so it throws
 * `lost(hash, e)`, the error naming it (`hash`: the tx hash when known, else null). Only a refusal that shows nothing was
 * done is rethrown as is: a mined revert (CALL_EXCEPTION with its receipt), and before a hash came back what
 * refusedUnsent says was not sent (asked through `runner`). sendBorrow's, and since 0.9.0 a repayment's,
 * its approval's and V5's step before a borrow. A mined revert that used its whole gas limit says so, with `what` was
 * sent and what then did not happen (minedRevert).
 */
async function sendOnce(send, runner, lost, [what, not]) {
  let tx;
  try {
    tx = await send();
    return { tx, rc: await tx.wait() };
  } catch (e) {
    if (tx ? e?.code === "CALL_EXCEPTION" && e.receipt : await refusedUnsent(e, runner)) throw minedRevert(e, tx, what, not);
    throw lost(typeof tx?.hash === "string" ? tx.hash : refusedTxHash(e), e);
  }
}
/** "<what> was sent (tx <hash>) and its answer was lost (<why>): it may have <may>". */
const lostText = (what, hash, e, may) => `${what} was sent${hash ? ` (tx ${hash})` : ""} and its answer was lost (${e?.shortMessage || e?.message || String(e)}): it may have ${may}`;

/** The exact approval to the pool before loan `loanId`'s repayment, under sendOnce's rule: a lost answer is
 *  APPROVAL_UNCONFIRMED (the loan was not repaid), `done` saying what came before it. Returns its hash. */
async function approveForRepay(send, runner, loanId, due, done = "") {
  const { tx } = await sendOnce(send, runner, (hash, e) => new PayError("APPROVAL_UNCONFIRMED",
    lostText(`the approval of ${due} atomic USDG to the pool for loan #${loanId}`, hash, e, `set the allowance; loan #${loanId} was not repaid${done}`),
    { loanId: BigInt(loanId), due, unconfirmed: true, hash, cause: e }), [`the approval of ${formatUsdg(due)} USDG to the pool for loan #${loanId}`, `nothing was approved, and loan #${loanId} was not repaid${done}`]);
  return tx.hash ?? null;
}
/** Loan `loanId`'s repayment of `due`, under sendOnce's rule: a lost answer is REPAY_UNCONFIRMED (it may have repaid the
 *  loan; a closed loan is refused a second repayment), `done` saying what came before it, with `extra`. */
function repayOnce(send, runner, loanId, due, done = "", extra = {}) {
  return sendOnce(send, runner, (hash, e) => new PayError("REPAY_UNCONFIRMED",
    lostText(`the repayment of loan #${loanId} (${due} atomic USDG)`, hash, e, `repaid the loan${done}; check it before repaying again`),
    { loanId: BigInt(loanId), due, ...extra, unconfirmed: true, hash, cause: e }), [`the repayment of loan #${loanId} (${formatUsdg(due)} USDG)`, `loan #${loanId} was not repaid${done}`]);
}
/** What a repayment's error says came before it: the loans `repaid` already in this run. */
const repaidBefore = (repaid) => (repaid.length ? ` (repaid before it: loan${repaid.length > 1 ? "s" : ""} #${repaid.join(", #")})` : "");

const utc = (s) => new Date(Number(s) * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";
const dayText = (s) => { const d = Number(s) / 86_400; return `${Number.isInteger(d) ? d : d.toFixed(2)} day${d === 1 ? "" : "s"}`; };

/**
 * GHSA-9pw7: whether the signer `me` may move its own money for agent `agentId` — borrow into it, or repay its loans.
 * `CreditPoolV2.setDelegate` lets an owner name any address its delegate with no word from that address, so
 * `isController` does not show the signer agreed to act for that owner: a buyer of an agent the signer once held could
 * otherwise borrow and have the signer repay. The signer must be the agent's current owner (`holder`, lowercase), or
 * its declared ERC-8004 wallet, which only that wallet's own `AgentWalletSet` signature naming this owner sets and a
 * transfer clears (AutoRepay v2's rule, and the rule `bin/priors-v2.mjs` already applied to the CLI).
 * Borrowing and repaying take the same rule, so no key can borrow through a client that then refuses to repay.
 * `did` is what did not happen ("borrowed", "repaid"). Throws NOT_AGENTS_WALLET otherwise.
 */
export async function needOwnerOrAgentWallet(agentId, holder, me, agentWallet, did = "repaid") {
  const mine = String(me).toLowerCase();
  if (String(holder).toLowerCase() === mine) return;
  if (String(await agentWallet()).toLowerCase() === mine) return;
  throw new PayError("NOT_AGENTS_WALLET",
    `${me} is neither agent #${agentId}'s owner (${holder}) nor its declared ERC-8004 wallet: a pool delegate the `
    + `owner named is not proof it acts for that owner, so nothing was ${did}. Declare this key as the agent's wallet `
    + `(the registry's setAgentWallet, signed by this key: \`priors-mcp link-wallet\`), or use the owner's key.`);
}

/** The agent's owner and declared wallet (read once, when first asked), from injectors when given, else the pool's own
 *  registry. */
async function agentParties(poolC, signer, id, ownerOf, agentWalletOf) {
  const reg = ownerOf && agentWalletOf ? null : new ethers.Contract(await poolC.registry(), REGISTRY_ABI, signer);
  let w = null;
  return {
    holder: String(ownerOf ? await ownerOf(id) : await reg.ownerOf(id)),
    agentWallet: () => (w ??= Promise.resolve(agentWalletOf ? agentWalletOf(id) : reg.getAgentWallet(id))),
  };
}

/**
 * Whether the signer `me` may repay agent `agentId`'s loans from its USDG, first half (P-7): it controls the agent at
 * the pool (its owner or its pool delegate), or it is the agent's declared ERC-8004 wallet. The pool has one delegate
 * per agent, and once the owner names LineKey (the spending key) its delegate, the agent's own key controls nothing
 * there, while repaying stays its job, as AutoRepayV2's wallet plan has it (GHSA-45h8-v5q8-4j43). The second half,
 * needOwnerOrAgentWallet, still refuses a delegate that is neither. Throws NOT_CONTROLLER otherwise.
 */
async function needRepayer(controls, agentWallet, me, refusal) {
  if (await controls()) return;
  if (String(await agentWallet()).toLowerCase() === String(me).toLowerCase()) return;
  throw new PayError("NOT_CONTROLLER", refusal);
}

/**
 * Before a borrow on a SeatVaultV5 line (the agent's pool sponsor is V5's root `v5Root`): raise the pool's vouch to
 * the line V5 allows now with `refresh(id)`, which only the agent's owner, or the pool delegate V5 recorded at least
 * 24 h ago, may do (L-05). V5's canBorrow, which the pool asks with the borrower as its caller, refuses a term over
 * 10 days, and any caller but the owner until 24 h after V5 recorded that key, whatever room the line has. So `term`
 * (seconds) is required on a V5 line, and a longer one is refused (V5_TERM_TOO_LONG) before anything is read from V5
 * or sent (GHSA-xccq-5ghg-w7mq); a key V5 has not recorded yet is recorded now (`noteDelegate`) and, like one recorded
 * under 24 h ago, stops with when it can borrow (V5_DELEGATE_WAIT). Any other line, or no V5 known (`v5` null):
 * nothing. Returns { v5: bool, refreshed: bool, noted: null }.
 * The refresh and the noteDelegate are sent under the borrow's rule (sendOnce): one whose answer
 * was lost may have mined, and is V5_REFRESH_UNCONFIRMED or V5_NOTE_UNCONFIRMED (`readyAt`) with its `hash` when known,
 * the borrow not sent. Neither sets `unconfirmed`: a caller of borrowGap or borrowLine counts a loan on that flag, and
 * none was asked for.
 */
export async function v5BeforeBorrow({ signer, pool, v5, v5Root, agentId, term, now = () => Math.floor(Date.now() / 1000), ownerOf }) {
  const out = { v5: false, refreshed: false, noted: null };
  if (!v5 || !v5Root || BigInt(v5Root) === 0n) return out;
  const poolC = poolContract(pool, signer);
  const id = BigInt(agentId);
  const ag = await poolC.getAgent(id);
  if (BigInt(ag.sponsor) !== BigInt(v5Root)) return out;
  out.v5 = true;
  if (term === undefined || term === null) throw new PayError("V5_TERM_REQUIRED", `agent #${id}'s line is on SeatVaultV5, which lends for at most ${dayText(V5_MAX_TERM_S)}: the loan's term is needed to check it before anything is sent; nothing was sent`);
  if (BigInt(term) > BigInt(V5_MAX_TERM_S)) {
    throw new PayError("V5_TERM_TOO_LONG", `agent #${id}'s line is on SeatVaultV5, which lends for at most ${dayText(V5_MAX_TERM_S)}: a term of ${dayText(term)} would be refused (BorrowBlockedByBacker), so nothing was sent. Borrow for ${dayText(V5_MAX_TERM_S)} or less.`,
      { term: BigInt(term), maxTerm: BigInt(V5_MAX_TERM_S) });
  }
  const v5C = typeof v5 === "string" ? new ethers.Contract(v5, V5_ABI, signer) : v5.connect ? v5.connect(signer) : v5;
  const me = ethers.getAddress(await signer.getAddress());
  const owner = ethers.getAddress(ownerOf ? await ownerOf(id) : await new ethers.Contract(await poolC.registry(), REGISTRY_ABI, signer).ownerOf(id));
  const refresh = async () => {
    try { await v5C.refresh.staticCall(id); } catch (e) { throw new PayError("V5_REFRESH_WOULD_REVERT", `agent #${id}'s line is on SeatVaultV5 and its refresh would revert (${explainRevert(e, v5C.interface)}): the line can't be raised now`); }
    await sendOnce(() => sendWithMargin(v5C, "refresh", [id], signer), signer, (hash, e) => new PayError("V5_REFRESH_UNCONFIRMED", lostText(`agent #${id}'s line is on SeatVaultV5: its refresh`, hash, e, "raised the line; nothing was borrowed"), { hash, cause: e }), [`agent #${id}'s line is on SeatVaultV5: its refresh`, "the line was not raised, and nothing was borrowed"]);
    out.refreshed = true;
  };
  if (owner === me) { await refresh(); return out; }
  const [who, at] = await v5C.delegateOf(id);
  const recorded = ethers.getAddress(who) === me;
  const ready = Number(at) + V5_DELEGATE_WAIT_S;
  if (recorded && now() >= ready) { await refresh(); return out; }
  // not (yet) a key V5 lends to: never refresh (a refresh it may not raise can lower the vouch), and no borrow
  if (!recorded) {
    if (!(await poolC.isController(id, me))) throw new PayError("NOT_CONTROLLER", `agent #${id} is not controlled by ${me} (neither its owner nor its pool delegate)`);
    const readyAt = now() + V5_DELEGATE_WAIT_S;
    const { tx } = await sendOnce(() => sendWithMargin(v5C, "noteDelegate", [id], signer), signer, (hash, e) => new PayError("V5_NOTE_UNCONFIRMED",
      lostText(`agent #${id}'s line is on SeatVaultV5: V5's record of this key (noteDelegate)`, hash, e, `recorded it, and then this key can borrow from ${utc(readyAt)}; nothing was borrowed`), { hash, readyAt, cause: e }), [`agent #${id}'s line is on SeatVaultV5: V5's record of this key (noteDelegate)`, "this key was not recorded, and nothing was borrowed"]);
    out.noted = tx.hash;
  }
  const when = recorded ? ready : now() + V5_DELEGATE_WAIT_S;
  throw new PayError("V5_DELEGATE_WAIT",
    `agent #${id}'s line is on SeatVaultV5, which lends only to the agent's owner, or to the agent's key from 24 hours after V5 recorded it${out.noted ? ` (recorded now, tx ${out.noted})` : ""}. `
    + `This key can borrow from ${utc(when)}; before then, the owner can borrow from Go mode, which raises the line first.`,
    { readyAt: when, noted: out.noted });
}

/**
 * Borrow what a purchase is short of, from the agent's line, into the payer's wallet. Port of sdk/float.mjs's
 * borrow step; every refusal happens before any transaction (a SeatVaultV5 line's refresh, v5BeforeBorrow, comes
 * first: it is what gives the line its room), but V5_DELEGATE_WAIT for a key V5 had not recorded, which is recorded
 * first (noteDelegate: its 24 h start then).
 * `fitTerm`: `termSeconds` is the term wanted, not required: it is brought down to the pool's maxTerm and, on a
 * SeatVaultV5 line, to the 10 days V5 lends for, instead of being refused. `beforeBorrow({ agentId, amount, fee, term,
 * due })`, when given, is the caller's last word once the loan is known and before anything is sent (a refresh, a
 * noteDelegate or the borrow): a throw refuses the borrow, and the error is the caller's.
 * @param {{ signer: any, pool: any, agentId?: bigint|number|string, price: bigint, balance: bigint, maxBorrow: bigint,
 *   termSeconds?: bigint|number, maxFee?: bigint, me?: string, fitTerm?: boolean,
 *   beforeBorrow?: (loan: { agentId: bigint, amount: bigint, fee: bigint, term: bigint, due: bigint }) => any }} o
 * @returns {Promise<{ borrowed: bigint, loanId: bigint|null, dueAt: bigint|null, fee: bigint, term: bigint }>}
 */
export async function borrowGap({ signer, pool, agentId, price, balance, maxBorrow, termSeconds, maxFee, me, v5, v5Root, ownerOf, agentWalletOf, fitTerm = false, beforeBorrow }) {
  const cap = BigInt(maxBorrow ?? 0n);
  if (price > cap) throw new PayError("PRICE_ABOVE_MAX_BORROW", `pay: price ${price} is above maxBorrow ${cap}; not borrowing`, { price, maxBorrow: cap });
  const poolC = pool ? poolContract(pool, signer) : null;
  if (!poolC || agentId === undefined || agentId === null) throw new PayError("NO_POOL", "pay: short of USDG and no pool/agentId to borrow from");
  // the same rule as repaying (GHSA-9pw7): a delegate-only key must not borrow a loan it could not then repay here
  const parties = await agentParties(poolC, signer, agentId, ownerOf, agentWalletOf);
  await needOwnerOrAgentWallet(agentId, parties.holder, me || (await signer.getAddress()), parties.agentWallet, "borrowed");
  const p = await poolC.getParams();
  const shortfall = price - balance;
  const amount = shortfall > p.minLoan ? shortfall : p.minLoan;
  if (amount > cap) throw new PayError("MIN_LOAN_ABOVE_MAX_BORROW", `pay: the pool's minimum loan ${p.minLoan} is above maxBorrow ${cap}; not borrowing`, { amount, maxBorrow: cap });
  if (amount > p.maxLoan) throw new PayError("ABOVE_MAX_LOAN", `pay: ${amount} is above the pool's maxLoan ${p.maxLoan}`);
  let term = termSeconds === undefined ? BigInt(DEFAULT_TERM_SECONDS) : BigInt(termSeconds);
  if (term < p.minTerm) term = p.minTerm;
  if ((termSeconds === undefined || fitTerm) && term > p.maxTerm) term = p.maxTerm;
  if (fitTerm && v5 && v5Root && BigInt(v5Root) !== 0n && term > BigInt(V5_MAX_TERM_S) && BigInt((await poolC.getAgent(agentId)).sponsor) === BigInt(v5Root)) term = BigInt(V5_MAX_TERM_S);
  if (term > p.maxTerm) throw new PayError("TERM_OUT_OF_RANGE", `pay: term ${term} is above the pool's maxTerm ${p.maxTerm}`);
  const [fee] = await poolC.quoteFee(agentId, amount, term);
  if (maxFee !== undefined && fee > BigInt(maxFee)) throw new PayError("FEE_TOO_HIGH", `pay: loan fee ${fee} is above maxFee ${maxFee}`);
  if (typeof beforeBorrow === "function") await beforeBorrow({ agentId: BigInt(agentId), amount, fee, term, due: amount + fee });
  const to = me || (await signer.getAddress());
  await v5BeforeBorrow({ signer, pool: poolC, v5, v5Root, agentId, term, ownerOf });
  // Simulate first: a doomed borrow says why (its custom error) before any gas is spent.
  if (poolC.borrow && typeof poolC.borrow.staticCall === "function") {
    try { await poolC.borrow.staticCall(agentId, amount, term, to, fee); } catch (e) { throw new PayError("BORROW_WOULD_REVERT", `pay: borrow would revert: ${explainRevert(e, poolC.interface)}`); }
  }
  const { rc } = await sendBorrow(poolC, [agentId, amount, term, to, fee], amount, "pay: ");
  const ev = (rc?.logs || []).map((l) => { try { return poolC.interface.parseLog(l); } catch (_) { return null; } }).find((e) => e && e.name === "Borrowed");
  return { borrowed: amount, loanId: ev ? ev.args.loanId : null, dueAt: ev ? ev.args.dueAt : null, fee, term };
}

/**
 * Repay the agent's open loans, earliest due first, while the signer's USDG covers principal + fee (sdk/float.mjs).
 * With `topUp(need)` (e.g. savings), the wallet is first topped up to what all open loans need; a failed top-up is
 * reported in `savings` and the repayments go on with the wallet's balance.
 * With `onlyInWindow` (the runtime's own in-window repay): only the loans whose repay window
 * is open now, AutoRepay's rule (autopay.mjs repayWindow: the last 6 h before due, never before day 7 on a term over a
 * week + 2 h), or that are past due; the others are left in `open` and `waiting` (with when their window opens).
 * Only loans the agent's owner now took are repaid: one opened while someone else held the agent (its `Loan.owner` is
 * another address) stays in `open` and is listed in `others` with who opened it (GHSA-mmp8).
 * A repayment, or its approval, whose answer was lost may have mined: it throws REPAY_UNCONFIRMED (or
 * APPROVAL_UNCONFIRMED) with the `loanId`, its `due`, `unconfirmed: true` and the tx `hash` when known, and no later loan
 * is tried. Any error thrown once the loans are read carries `repaid` (and `savings`).
 * @returns {Promise<{ repaid: bigint[], open: bigint[], others: Array<{ loanId: bigint, openedBy: string }>, waiting?: Array<{ loanId: bigint, opens: number }>, savings?: object }>}
 */
export async function settleLoans({ signer, pool, agentId, topUp, onlyInWindow = false, now = () => Math.floor(Date.now() / 1000), ownerOf, agentWalletOf }) {
  const poolC = poolContract(pool, signer);
  const me = await signer.getAddress();
  // Only the signer's own agent: a wrong or stale agentId would otherwise pay a stranger's loans (P-7). Its declared
  // ERC-8004 wallet is its own key whether or not the pool names it the delegate (a LineKey agent's is the key: needRepayer).
  let parties = null;
  const partiesOf = async () => (parties ??= await agentParties(poolC, signer, agentId, ownerOf, agentWalletOf));
  await needRepayer(() => poolC.isController(agentId, me), async () => (await partiesOf()).agentWallet(), me,
    `agent #${agentId} is not controlled by ${me} (neither its owner nor its pool delegate), and ${me} is not its declared ERC-8004 wallet`);
  // ...and control alone is not proof: the pool lets the owner name any address its delegate, with no word from it, so
  // a signer that is not the owner must be the agent's declared ERC-8004 wallet (GHSA-9pw7)
  await partiesOf();
  const holder = parties.holder.toLowerCase();
  await needOwnerOrAgentWallet(agentId, holder, me, parties.agentWallet, "repaid");
  const usdg = new ethers.Contract(await poolC.usdg(), ERC20_ABI, signer);
  const ids = await poolC.loansOf(agentId);
  let loans = (await Promise.all(ids.map(async (id) => ({ id, l: await poolC.getLoan(id) })))).filter((x) => x.l.status === LOAN_ACTIVE);
  loans.sort((a, b) => (a.l.dueAt < b.l.dueAt ? -1 : a.l.dueAt > b.l.dueAt ? 1 : 0));
  const repaid = [], open = [], waiting = [], others = [];
  if (loans.length) {
    loans = loans.filter(({ id, l }) => { if (String(l.owner).toLowerCase() === holder) return true; open.push(id); others.push({ loanId: id, openedBy: l.owner }); return false; });
  }
  if (onlyInWindow) {
    const t = now();
    loans = loans.filter(({ id, l }) => { const { opens } = repayWindow(l.issuedAt, l.dueAt); if (t >= opens) return true; open.push(id); waiting.push({ loanId: id, opens }); return false; });
  }
  let balance = await usdg.balanceOf(me);
  let savings;
  const total = loans.reduce((a, { l }) => a + l.principal + l.fee, 0n);
  if (typeof topUp === "function" && balance < total) {
    try { savings = await topUp(total); } catch (e) { savings = { withdrawn: 0n, error: e }; }
    try { balance = await usdg.balanceOf(me); } catch (e) { if (e && typeof e === "object") Object.assign(e, { repaid, open, savings }); throw e; }
  }
  const target = await poolC.getAddress();
  try {
    for (const { id, l } of loans) {
      const due = l.principal + l.fee;
      if (balance < due) { open.push(id); continue; }
      // a lost answer names the loan, its hash and the loans repaid before it; nothing after it is tried
      if ((await usdg.allowance(me, target)) < due) await approveForRepay(() => sendWithMargin(usdg, "approve", [target, due], signer), signer, id, due, repaidBefore(repaid));
      await repayOnce(() => sendWithMargin(poolC, "repay", [id, agentId, due], signer), signer, id, due, repaidBefore(repaid));
      balance -= due;
      repaid.push(id);
    }
  } catch (e) {
    // what was done is not lost with the error: the loans already repaid, and what the top-up did
    if (e && typeof e === "object") Object.assign(e, { repaid, ...(savings ? { savings } : {}) });
    throw e;
  }
  const out = savings ? { repaid, open, others, savings } : { repaid, open, others };
  return onlyInWindow ? { ...out, waiting } : out;
}

// ---------------------------------------------------------------------------------------------------------------
// Reads and single writes for tools (the MCP server): plain objects with bigint amounts.
// ---------------------------------------------------------------------------------------------------------------

/**
 * @param {{ runner: any, addresses?: { pool?: string, lens?: string, usdg?: string, registry?: string, stockVault?: string | null } }} o
 */
export function creditContracts({ runner, addresses = {} }) {
  const a = { pool: robinhood.pool, lens: robinhood.lens, usdg: robinhood.usdg, registry: robinhood.registry, stockVault: robinhood.stockVault, seatVaultV5: robinhood.seatVaultV5, seatVaultV5AgentId: robinhood.seatVaultV5AgentId, ...addresses };
  return {
    addresses: a,
    v5: a.seatVaultV5 ? new ethers.Contract(a.seatVaultV5, V5_ABI, runner) : null,
    pool: new ethers.Contract(a.pool, POOL_ABI, runner),
    lens: new ethers.Contract(a.lens, LENS_ABI, runner),
    usdg: new ethers.Contract(a.usdg, ERC20_ABI, runner),
    registry: new ethers.Contract(a.registry, REGISTRY_ABI, runner),
    stockVault: a.stockVault ? new ethers.Contract(a.stockVault, STOCK_VAULT_ABI, runner) : null,
  };
}

/** Whether the pool refuses every loan of `owner`'s agents: a default is marked on its account (ownerDefaults) and it
 *  is not a custodian, which holds others' agents (CreditPoolV2 _checkBorrower: OwnerDefaulted). */
async function ownerMarked(pool, owner) {
  if (BigInt(await pool.ownerDefaults(owner)) === 0n) return false;
  return !(await pool.custodian(owner));
}

/**
 * Why no loan can be drawn on agent `id`'s line now, whatever room the pool's figure, the lens's `available` or the
 * stock vault's `borrowRoom` shows, or "" (GHSA-qcrq-x8xg-25vg: those views do not say): the pool refuses a defaulted
 * or frozen agent (AgentDefaulted, IsFrozen) and every agent of an owner marked by a default who is not a custodian
 * (OwnerDefaulted); on a stock line (`position`) the vault lends only to the owner who opened it (its canBorrow). `a`
 * is the pool's getAgent, `owner` the registry's ownerOf (null when it could not be read: refused, never "no mark").
 * Then, on a line with room, what borrow refuses beyond the agent (borrowGate: the pool's pause, the sponsor's fee room,
 * the sponsor's hook).
 */
async function drawRefusal(c, a, owner, position = null, id = null) {
  if (a.defaulted) return "the agent defaulted";
  if (a.frozen) return "the line is frozen";
  if (!owner) return "its owner couldn't be read just now";
  if (position && String(owner).toLowerCase() !== String(position.owner).toLowerCase()) return "the agent changed hands since its stock position opened, and the vault lends only to the owner who opened it";
  if (await ownerMarked(c.pool, owner)) return "a default is marked on its owner's account, and the pool lends to none of that owner's agents";
  return id === null ? "" : borrowGate(c, id, a, owner);
}

/** CreditPoolV2's IBackerHook.canBorrow (src/CreditPoolV2.sol:1089-1099), which the pool asks before every loan. */
const HOOK_ABI = ["function canBorrow(uint256 rootId, uint256 agentId, uint256 amount, uint64 term, uint256 fee, address caller, address owner, address to) view returns (bool)"];
const GATE_UNREAD = "the pool's checks for a new loan couldn't be read just now";

/**
 * Why CreditPoolV2's borrow refuses every loan on agent `id`'s line beyond the agent's own standing, or "": the lens's
 * `available` asks none of these. The guardian's pause (whenNotPaused: Paused, up to 14 days; repayments go on);
 * the sponsor's hook refusing the smallest loan (BorrowBlockedByBacker, e.g. treasury v5's bond
 * posted by another wallet than the owner), asked as `borrow` asks it (_askBacker): canBorrow(
 * sponsor, agent, minLoan, minTerm, its fee, caller, owner, to) with the owner as caller and recipient, a revert or an
 * answer other than true refusing (PoolV2Lib.canBorrow); and that loan's fee (the pool's quoteFee for this agent) past
 * what the sponsor's free backing can lock (InsufficientBacking). Read only for a line with room;
 * a read that fails refuses, never "nothing stops it".
 * SHORTCUT: the smallest loan only. A sponsor whose free backing holds that loan's fee but not a larger one's still
 * shows the line's whole room (borrow then refuses the larger amount); upgrade to the largest amount whose fee fits if a
 * reader ever has to quote room it can lend in one loan.
 */
async function borrowGate(c, id, a, owner) {
  if (BigInt(a.sponsor) === 0n || BigInt(a.delegatedIn) <= BigInt(a.principalOut)) return "";
  let p, free, hookAt, fee;
  try {
    let until;
    [p, until, free, hookAt] = await Promise.all([c.pool.getParams(), c.pool.pausedUntil(), c.pool.freeBacking(BigInt(a.sponsor)), c.pool.hook(BigInt(a.sponsor))]);
    if (BigInt(until) > BigInt(Math.floor(Date.now() / 1000))) return `the pool is paused until ${utc(until)} and lends nothing until then (repayments go on)`;
    [fee] = await c.pool.quoteFee(BigInt(id), p.minLoan, p.minTerm);
  } catch (_) { return GATE_UNREAD; }
  if (BigInt(hookAt) !== 0n) {
    let allows;
    try {
      allows = (await new ethers.Contract(hookAt, HOOK_ABI, c.pool.runner).canBorrow(BigInt(a.sponsor), BigInt(id), p.minLoan, p.minTerm, fee, owner, owner, owner)) === true;
    } catch (e) {
      // a revert, or an answer that is not a bool (no code there): the pool's staticcall reads false
      if (!e || (e.code !== "CALL_EXCEPTION" && e.code !== "BAD_DATA")) return GATE_UNREAD;
      allows = false;
    }
    if (!allows) return "its backer refuses new loans on this line for now (the pool asks the backer before every loan)";
  }
  if (BigInt(fee) > BigInt(free)) return "its backer's free backing can't hold the fee the pool locks for even the smallest loan";
  return "";
}

/** The pool's agent and the registry's owner of `id`, for drawRefusal; the owner null when it can't be read. */
const agentAndOwner = (c, id) => Promise.all([c.pool.getAgent(id), c.registry.ownerOf(id).catch(() => null)]);

/**
 * The stock collateral behind agent `id`'s line, when the stock vault backs it (`sponsor` is the vault's root), else
 * null: { token, amount (token units), value (what the vault prices it at, USDG base units; null while it will not
 * price it for new loans), ltvBps, borrowRoom (what the line can draw now: the vault's figure, 0 when drawRefusal
 * names why no loan can be drawn), refused (that reason, or ""), hold (0, or why new loans wait: STOCK_HOLDS),
 * holdReason, status, closing }. `known` (`{ agent, owner }`) reuses the caller's reads of the pool and the registry.
 */
export async function stockCollateral(c, id, sponsor, known = null) {
  if (!c.stockVault || !sponsor) return null;
  if (c._stockRoot === undefined) c._stockRoot = await c.stockVault.agentId();
  if (BigInt(sponsor) !== BigInt(c._stockRoot) || BigInt(c._stockRoot) === 0n) return null;
  const p = await c.stockVault.getPosition(BigInt(id));
  const payout = await payoutOf(c.stockVault, p);
  const [[ok, value], borrowRoom, hold, ltvBps, [agent, owner]] = await Promise.all([
    vaultValueOf(c.stockVault, p.token, payout), c.stockVault.borrowRoom(BigInt(id)), c.stockVault.lendStatus(p.token).then(Number).catch(() => 0),
    c.stockVault.ltvOf(BigInt(id), p.token).then(BigInt).catch(async () => BigInt((await c.stockVault.params()).ltvBps)),
    known ? [known.agent, known.owner] : agentAndOwner(c, BigInt(id)),
  ]);
  const refused = await drawRefusal(c, agent, owner, p, BigInt(id));
  return {
    token: p.token, amount: p.amount, ...(payout < BigInt(p.amount) ? { payout } : {}), value: ok ? value : null, ltvBps, borrowRoom: refused ? 0n : BigInt(borrowRoom), refused, hold, holdReason: STOCK_HOLDS[hold] || (hold ? `hold ${hold}` : ""),
    status: POSITION_STATUS[Number(p.status)] || `status ${p.status}`, closing: p.closing,
  };
}

const loanView = (id, l) => ({ loanId: BigInt(id), agentId: l.agentId, sponsorId: l.sponsorId, principal: l.principal, fee: l.fee, due: l.principal + l.fee, issuedAt: Number(l.issuedAt), dueAt: Number(l.dueAt), defaultableAt: Number(l.defaultableAt), status: LOAN_STATUS[Number(l.status)] || "unknown" });

/** An agent's line, record, open loans and score, from the pool and lens; on a stock line, the collateral behind it
 *  and `available` capped by what the stock vault lets it draw (borrowRoom). `available` is 0, and `refused` says why,
 *  when no loan can be drawn whatever the line's room (drawRefusal: a default marked on the owner's account counts on
 *  every line, GHSA-qcrq-x8xg-25vg). */
export async function creditStatus(c, agentId) {
  const id = BigInt(agentId);
  const [a, score, owner] = await Promise.all([c.pool.getAgent(id), c.lens.score(id).catch(() => null), c.registry.ownerOf(id).catch(() => null)]);
  const ids = await c.pool.loansOf(id);
  const loans = await Promise.all(ids.map(async (lid) => loanView(lid, await c.pool.getLoan(lid))));
  const blocked = a.defaulted || a.frozen || a.sponsor === 0n;
  const collateral = await stockCollateral(c, id, a.sponsor, { agent: a, owner });
  // no line, or a stock line (its collateral read the same reason): nothing more to read
  const refused = a.sponsor === 0n ? "" : collateral ? collateral.refused : await drawRefusal(c, a, owner, null, id);
  const pooled = blocked || refused ? 0n : a.delegatedIn > a.principalOut ? a.delegatedIn - a.principalOut : 0n;
  return {
    agentId: id, owner, enrolled: a.enrolledAt !== 0n, isRoot: a.isRoot, defaulted: a.defaulted, frozen: a.frozen,
    sponsor: a.sponsor, premiumBps: a.premiumBps, line: a.delegatedIn, drawn: a.principalOut,
    available: collateral && collateral.borrowRoom < pooled ? collateral.borrowRoom : pooled, refused,
    collateral,
    loansRepaid: a.loansRepaid, qualifiedRepaid: a.qualifiedRepaid, volumeRepaid: a.volumeRepaid, feesPaid: a.feesPaid,
    enrolledAt: Number(a.enrolledAt), score: score === null ? null : Number(score),
    openLoans: loans.filter((l) => l.status === "active").sort((x, y) => x.dueAt - y.dueAt),
  };
}

const FEED_ABI = ["function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)"];

/**
 * Agent `id`'s stock position (whatever backs its line today), or null when it has none: the collateral fields plus
 * { agentId, symbol (from `assets` when listed), depositor, line, openedAt }. `borrowRoom` is 0, and `refused` says
 * why, when no loan can be drawn whatever the vault's figure (drawRefusal, GHSA-qcrq-x8xg-25vg). Needs `c.stockVault`.
 * @param {Array<{symbol: string, token: string, decimals: number}>} [assets]
 */
export async function stockPosition(c, id, assets = []) {
  if (!c.stockVault) throw new PayError("NO_STOCK_VAULT", "Priors has no stock vault configured (not deployed yet)");
  const p = await c.stockVault.getPosition(BigInt(id));
  if (Number(p.status) === 0) return null;
  const payout = await payoutOf(c.stockVault, p);
  const [[ok, value], borrowRoom, hold, ltvBps, [agent, owner]] = await Promise.all([
    vaultValueOf(c.stockVault, p.token, payout), c.stockVault.borrowRoom(BigInt(id)), c.stockVault.lendStatus(p.token).then(Number).catch(() => 0),
    c.stockVault.ltvOf(BigInt(id), p.token).then(BigInt).catch(async () => BigInt((await c.stockVault.params()).ltvBps)),
    agentAndOwner(c, BigInt(id)),
  ]);
  const refused = await drawRefusal(c, agent, owner, p, BigInt(id));
  const a = assets.find((x) => String(x.token).toLowerCase() === String(p.token).toLowerCase()) || null;
  return {
    agentId: BigInt(id), token: p.token, symbol: a ? a.symbol : null, decimals: a ? a.decimals : null, amount: p.amount, ...(payout < BigInt(p.amount) ? { payout } : {}), value: ok ? value : null, ltvBps,
    line: BigInt(p.line), borrowRoom: refused ? 0n : BigInt(borrowRoom), refused, hold, holdReason: STOCK_HOLDS[hold] || (hold ? `hold ${hold}` : ""),
    status: POSITION_STATUS[Number(p.status)] || `status ${p.status}`, closing: p.closing, depositor: p.depositor, openedAt: Number(p.openedAt),
  };
}

/**
 * The stock tokens in `assets` (e.g. deployments/stock-assets.4663.json's list) as the vault sees them now:
 * [{ symbol, name, token, answer, price, updatedAt, usable, hold, holdReason, ltvBps }]; `usable` is whether the vault
 * would open a line on it now. Needs `c.stockVault`.
 * @param {Array<{symbol: string, name: string, token: string, decimals: number, feed: string, feedDecimals: number}>} assets
 */
export async function stockAssets(c, assets) {
  if (!c.stockVault) throw new PayError("NO_STOCK_VAULT", "Priors has no stock vault configured (not deployed yet)");
  const runner = c.stockVault.runner;
  const defaultLtv = BigInt((await c.stockVault.params()).ltvBps);
  return Promise.all(assets.map(async (a) => {
    const feed = new ethers.Contract(a.feed, FEED_ABI, runner);
    const [round, val, hold, ltv] = await Promise.all([
      feed.latestRoundData().catch(() => null), vaultValueOf(c.stockVault, a.token, 10n ** BigInt(a.decimals)).catch(() => null),
      c.stockVault.lendStatus(a.token).then(Number).catch(() => null), c.stockVault.ltvOf(0n, a.token).then(BigInt).catch(() => defaultLtv),
    ]);
    const answer = round ? BigInt(round.answer) : null;
    return {
      symbol: a.symbol, name: a.name, token: a.token, answer, price: answer === null ? null : Number(answer) / 10 ** a.feedDecimals,
      updatedAt: round ? Number(round.updatedAt) : null, usable: !!(val && val[0]) && !hold, hold, holdReason: hold ? STOCK_HOLDS[hold] || `hold ${hold}` : "", ltvBps: ltv,
    };
  }));
}

/** Quote a borrow and check it against the pool's ranges, without sending anything. */
export async function quoteBorrow(c, agentId, amount, termSeconds) {
  const p = await c.pool.getParams();
  const term = BigInt(termSeconds);
  if (amount < p.minLoan || amount > p.maxLoan) throw new PayError("LOAN_SIZE_OUT_OF_RANGE", `the pool lends between ${p.minLoan} and ${p.maxLoan} atomic USDG per loan`, { minLoan: p.minLoan, maxLoan: p.maxLoan });
  if (term < p.minTerm || term > p.maxTerm) throw new PayError("TERM_OUT_OF_RANGE", `the pool's terms run from ${p.minTerm} to ${p.maxTerm} seconds`, { minTerm: p.minTerm, maxTerm: p.maxTerm });
  const q = await c.pool.quoteFee(BigInt(agentId), amount, term);
  return { amount, term, fee: q.fee, due: amount + q.fee };
}

/** Borrow `amount` for `termSeconds` into the signer's wallet; fee capped at the quote. On a SeatVaultV5 line, its
 *  refresh first (v5BeforeBorrow). Simulates first. */
export async function borrowLine(c, signer, agentId, amount, termSeconds) {
  const pool0 = c.pool.connect(signer);
  const me0 = await signer.getAddress();
  // GHSA-9pw7: borrowing takes the repayment rule, so a key cannot draw a loan this client would refuse to repay
  await needOwnerOrAgentWallet(agentId, String(await c.registry.ownerOf(BigInt(agentId))), me0, () => c.registry.getAgentWallet(BigInt(agentId)), "borrowed");
  const q = await quoteBorrow(c, agentId, amount, termSeconds);
  const pool = pool0;
  const me = me0;
  const v5 = await v5BeforeBorrow({ signer, pool, v5: c.v5 || null, v5Root: c.addresses?.seatVaultV5AgentId ?? null, agentId, term: q.term });
  const args = [BigInt(agentId), amount, q.term, me, q.fee];
  try { await pool.borrow.staticCall(...args); } catch (e) { throw new PayError("BORROW_WOULD_REVERT", `borrow would revert: ${explainRevert(e, pool.interface)}`); }
  const { tx, rc } = await sendBorrow(pool, args, amount, "");
  const ev = rc.logs.map((l) => { try { return pool.interface.parseLog(l); } catch (_) { return null; } }).find((e) => e && e.name === "Borrowed");
  return { hash: tx.hash, loanId: ev ? ev.args.loanId : null, principal: amount, fee: ev ? ev.args.fee : q.fee, dueAt: ev ? Number(ev.args.dueAt) : null, ...(v5.v5 ? { v5Refreshed: v5.refreshed, v5Noted: v5.noted } : {}) };
}

// A repayment whose answer was lost throws REPAY_UNCONFIRMED (`loanId`, `due`, `approveHash`, `unconfirmed: true`, the tx
// `hash` when known): it may have repaid the loan. One for the approval before it is APPROVAL_UNCONFIRMED, the loan not
// repaid.
/** Repay one loan in full from the signer's USDG; approves exactly what is due. */
export async function repayLoan(c, signer, loanId) {
  const pool = c.pool.connect(signer);
  const usdg = c.usdg.connect(signer);
  const l = await pool.getLoan(BigInt(loanId));
  if (l.status !== LOAN_ACTIVE) throw new PayError("LOAN_NOT_ACTIVE", `loan #${loanId} is not active (${LOAN_STATUS[Number(l.status)] || "unknown"})`);
  const due = l.principal + l.fee;
  const me = await signer.getAddress();
  // The pool lets anyone repay any loan; this helper spends the signer's USDG only on an agent the signer controls, or
  // whose declared ERC-8004 wallet it is (a LineKey agent's pool delegate is the key: needRepayer).
  let w = null;
  const agentWallet = () => (w ??= Promise.resolve(c.registry.getAgentWallet(l.agentId)));
  await needRepayer(() => pool.isController(l.agentId, me), agentWallet, me,
    `loan #${loanId} belongs to agent #${l.agentId}, which ${me} does not control (neither its owner nor its pool delegate); nor is ${me} its declared ERC-8004 wallet`);
  // ...and only a loan its owner now took: one opened while someone else held the agent is theirs (GHSA-mmp8)
  const holder = String(await c.registry.ownerOf(l.agentId));
  if (String(l.owner).toLowerCase() !== holder.toLowerCase()) throw new PayError("NOT_OWNERS_LOAN", `loan #${loanId} was opened by ${l.owner}, which held agent #${l.agentId} then; its owner now (${holder}) did not take it: not repaid`);
  await needOwnerOrAgentWallet(l.agentId, holder, me, agentWallet, "repaid");
  const bal = await usdg.balanceOf(me);
  if (bal < due) throw new PayError("INSUFFICIENT_USDG", `repaying loan #${loanId} needs ${due} atomic USDG but the wallet holds ${bal}`, { due, balance: bal });
  const target = await pool.getAddress();
  // the approval and the repayment under the borrow's rule: a lost answer names the loan and its hash
  const approveHash = (await usdg.allowance(me, target)) < due ? await approveForRepay(() => sendWithMargin(usdg, "approve", [target, due], signer), signer, loanId, due) : null;
  try { await pool.repay.staticCall(BigInt(loanId), l.agentId, due); } catch (e) { throw new PayError("REPAY_WOULD_REVERT", `repay would revert: ${explainRevert(e, pool.interface)}`); }
  const { tx } = await repayOnce(() => sendWithMargin(pool, "repay", [BigInt(loanId), l.agentId, due], signer), signer, loanId, due, approveHash ? ` (the approval before it mined, tx ${approveHash})` : "", { approveHash });
  return { hash: tx.hash, loanId: BigInt(loanId), agentId: l.agentId, paid: due };
}

/** USDG and native (gas) balance of an address. */
export async function balances(c, provider, address) {
  const [usdg, native] = await Promise.all([c.usdg.balanceOf(address), provider.getBalance(address)]);
  return { address, usdg, native };
}
