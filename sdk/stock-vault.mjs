// The Priors stock vault (src/StockVault.sol) for the SDK and the tools: the accepted stock tokens
// with their live prices and lending holds, and a stock line's collateral (the tokens behind it, what they are worth to
// the vault, and what the line can still draw). ethers v6; reads only here, the writes are PriorsV2 methods
// (sdk/priors-v2.mjs: openStockLine, addCollateral, closeStockLine).
//
// A stock line's `available` is the smaller of the pool's figure (delegatedIn - principalOut, what the on-chain lens
// reports) and the vault's `borrowRoom`: the vault refuses a draw beyond its loan-to-value, and during a lending hold
// (a price jump, a multiplier change, a paused or blocked token) it refuses every new draw. Neither view sees every
// refusal (GHSA-qcrq-x8xg-25vg): the readers here take 0 when `drawRefusal` names one (the agent defaulted or frozen,
// in other hands than the position's, or its owner marked by a default and not a custodian).
import { ethers } from "ethers";
import STOCKS from "../deployments/stock-assets.4663.json" with { type: "json" };

export const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11"; // the canonical Multicall3, deployed on chain 4663

const POSITION_T = "tuple(address depositor, address owner, address token, uint64 openedAt, bool closing, uint8 status, uint128 line, uint256 amount)";
const CONSENT_T = "tuple(uint256 agentId,uint256 sponsorId,address owner,uint256 maxPremiumBps,uint256 nonce,uint256 deadline)";

export const STOCK_VAULT_ABI = [
  "function agentId() view returns (uint256)",
  "function params() view returns (uint256 ltvBps, uint256 maxLine, uint256 epochCap, uint64 epochLength)",
  "function assetList() view returns (address[])",
  "function assets(address token) view returns (address feed)", // the Asset struct's first field
  "function valueOf(address token, uint256 amount) view returns (bool ok, uint256 value)",
  "function lendStatus(address token) view returns (uint8)",
  "function ltvOf(uint256 id, address token) view returns (uint256)",
  "function recordBonusBps(uint256 id) view returns (uint256)",
  "function openLinesOf(address token) view returns (uint256)",
  "function borrowRoom(uint256 id) view returns (uint256)",
  "function held(address token) view returns (uint256)",
  "function epochRoom() view returns (uint256)",
  `function getPosition(uint256 id) view returns (${POSITION_T})`,
  "function pool() view returns (address)", "function registry() view returns (address)",
  `function open(uint256 id, address token, uint256 amount, ${CONSENT_T} c, bytes sig) returns (uint256)`,
  "function addCollateral(uint256 id, uint256 amount)",
  "function close(uint256 id)",
  "function reclaim(uint256 id)",
  "error Reentrancy()", "error NotAdopted()", "error AlreadyAdopted()", "error NotOurs(uint256 agentId)", "error VaultPaused()",
  "error ZeroAmount()", "error NotController(uint256 agentId, address caller)", "error NotEligible(uint256 agentId)",
  "error PositionOpen(uint256 agentId)", "error NoPosition(uint256 agentId)", "error AssetNotAccepted(address token)",
  "error PriceUnavailable(address token)", "error LineTooSmall(uint256 line, uint256 minLoan)",
  "error EpochCapReached(uint256 wanted, uint256 left)", "error BadTransfer(uint256 expected, uint256 received)",
  "error NotDepositorOrController(uint256 agentId, address caller)", "error AgentDefaulted(uint256 agentId)",
  "error StillBacked(uint256 agentId)", "error InvalidParams()", "error Protected(address token)",
  "error NotDepositor(uint256 agentId, address caller)", "error NoFeeRoom(uint256 needed, uint256 free)",
  "error NotIdle(uint256 agentId)", "error LendingHeld(address token, uint8 reason)", "error LoanOpen(uint256 agentId)",
  "error NotSent(uint256 agentId)", "error TokensOwed(uint256 agentId)", "error TokenCapReached(address token, uint256 wanted, uint256 left)", "error Shortfall(address token)",
];
// the pool's and the registry's reads drawRefusal takes (CreditPoolV2 getAgent, ownerDefaults, custodian; ownerOf)
const AGENT_T = "tuple(bool enrolled,bool isRoot,bool defaulted,bool frozen,bool importedFromV1,uint64 enrolledAt,uint64 lastBorrowAt,uint64 lastRepayAt,uint256 sponsor,uint256 delegatedIn,uint256 delegatedOut,uint256 principalOut,uint256 activeLoans,uint256 premiumBps,uint256 premiumCap,uint256 loansRepaid,uint256 volumeRepaid,uint256 feesPaid,uint256 recourseHonored,uint256 childrenDefaulted,uint256 qualifiedRepaid,uint256 dollarSecondsRepaid)";
const POOL_READ_ABI = [`function getAgent(uint256) view returns (${AGENT_T})`, "function ownerDefaults(address) view returns (uint256)", "function custodian(address) view returns (bool)",
  // and borrowGateOf's: the pause, the smallest loan and its fee, the sponsor's free backing and hook
  "function pausedUntil() view returns (uint64)", "function getParams() view returns (tuple(uint256 minLoan,uint256 maxLoan,uint64 minTerm,uint64 maxTerm,uint64 grace,uint64 minScoreTerm,uint256 feeBps,uint256 sponsorFeeBps,uint256 protocolFeeBps,uint256 minStake,uint256 maxUtilizationBps,uint256 keeperBounty))",
  "function quoteFee(uint256 agentId, uint256 principal, uint64 term) view returns (uint256 fee, uint256 sponsorCut, uint256 reserveCut, uint256 premium)",
  "function freeBacking(uint256 rootId) view returns (uint256)", "function hook(uint256 rootId) view returns (address)"];
/** CreditPoolV2's IBackerHook.canBorrow (src/CreditPoolV2.sol:1089-1099), which the pool asks before every loan. */
const HOOK_ABI = ["function canBorrow(uint256 rootId, uint256 agentId, uint256 amount, uint64 term, uint256 fee, address caller, address owner, address to) view returns (bool)"];
const REGISTRY_READ_ABI = ["function ownerOf(uint256) view returns (address)"];
const FEED_ABI = ["function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)"];
const MULTICALL_ABI = ["function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)"];

/** StockVault.lendStatus reasons (0: no hold). */
export const HOLD_REASONS = ["", "the price moved sharply", "a multiplier change", "the token is paused", "the token blocks the vault"];
/** StockVault.Status. */
export const POSITION_STATUS = ["none", "open", "closed", "seized", "written off"];
/** The accepted stock tokens (deployments/stock-assets.4663.json). */
export const STOCK_ASSETS = Object.freeze(STOCKS.assets.map((a) => Object.freeze({ ...a })));

const lc = (a) => String(a || "").toLowerCase();
const vaultIface = new ethers.Interface(STOCK_VAULT_ABI);
// the Asset struct whole (lineCap, the token's cap on open lines), and the fair default's buffer: an implementation from
// before the fair default has no seizeBufferOf, so that read fails and the default keeps the whole deposit (null)
const assetIface = new ethers.Interface(["function assets(address token) view returns (address feed, uint64 maxAge, uint8 tokenDecimals, uint8 feedDecimals, bool enabled, uint16 ltvBps, uint128 lineCap)"]);
const bufferIface = new ethers.Interface(["function seizeBufferOf(address token) view returns (uint256)"]);
const feedIface = new ethers.Interface(FEED_ABI);
const BALANCE_ABI = ["function balanceOf(address) view returns (uint256)"];
const balanceIface = new ethers.Interface(BALANCE_ABI);

/**
 * What the vault would pay a position of `amount` now (the vault's `_payout`): all of it while the vault holds what it
 * owes of the token (`held`), else its share, amount x balance / held, after an issuer burn from the vault.
 */
export function payoutOf(amount, held, balance) {
  const a = BigInt(amount), h = BigInt(held), b = BigInt(balance);
  return h === 0n || b >= h ? a : (a * b) / h;
}

/** The payout of position `p` (`{ token, amount }`) read from the chain, or `p.amount` when it cannot be read. */
async function payoutRead(vault, p) {
  try {
    const at = vault.target ?? (await vault.getAddress());
    const [held, balance] = await Promise.all([vault.held(p.token), new ethers.Contract(p.token, BALANCE_ABI, vault.runner).balanceOf(at)]);
    return payoutOf(p.amount, held, balance);
  } catch (_) { return BigInt(p.amount); }
}

/**
 * Why no loan can be drawn on a line now, whatever room the pool's figure, the lens's `available` or the stock vault's
 * `borrowRoom` shows, or "" (GHSA-qcrq-x8xg-25vg: those views do not say). From reads the caller made: `agent` (the
 * pool's getAgent), `owner` (the registry's ownerOf; null when it could not be read: refused, never "no mark"),
 * `ownerDefaults` and `custodian` (the pool's, for that owner), and on a stock line `position` (the vault's
 * getPosition). The pool refuses a defaulted or frozen agent (AgentDefaulted, IsFrozen) and every agent of an owner
 * marked by a default who is not a custodian (OwnerDefaulted); the vault lends only to the owner who opened the position.
 * `gate` (borrowGateOf's reads; none given, none checked): what borrow refuses beyond the agent (gateRefusal).
 */
export function drawRefusal({ agent, owner, ownerDefaults = 0n, custodian = false, position = null, gate = null }) {
  if (agent.defaulted) return "the agent defaulted";
  if (agent.frozen) return "the line is frozen";
  if (!owner) return "its owner couldn't be read just now";
  if (position && lc(owner) !== lc(position.owner)) return "the agent changed hands since its stock position opened, and the vault lends only to the owner who opened it";
  if (BigInt(ownerDefaults) !== 0n && !custodian) return "a default is marked on its owner's account, and the pool lends to none of that owner's agents";
  return gate ? gateRefusal(gate) : "";
}

const utcText = (s) => new Date(Number(s) * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";

/**
 * Why CreditPoolV2's borrow refuses every loan on a line beyond the agent's own standing, or "", from borrowGateOf's
 * reads (`{ pausedUntil, now, fee, freeBacking, backerAllows }`, or `{ unread: true }`): the lens's `available` asks
 * none of these. The guardian's pause (Paused, up to 14 days; repayments go on; GHSA-cg2f-284q-443c); the sponsor's hook
 * refusing the smallest loan (BorrowBlockedByBacker, e.g. treasury v5's bond posted by another wallet than the owner;
 * GHSA-2x53-v9c7-8jwv); that loan's fee past what the sponsor's free backing can lock (InsufficientBacking;
 * GHSA-84fv-5c73-j59f). A read that failed refuses, never "nothing stops it".
 */
export function gateRefusal(g) {
  if (!g) return "";
  if (g.unread) return "the pool's checks for a new loan couldn't be read just now";
  if (BigInt(g.pausedUntil) > BigInt(g.now)) return `the pool is paused until ${utcText(g.pausedUntil)} and lends nothing until then (repayments go on)`;
  if (g.backerAllows === false) return "its backer refuses new loans on this line for now (the pool asks the backer before every loan)";
  if (BigInt(g.fee) > BigInt(g.freeBacking)) return "its backer's free backing can't hold the fee the pool locks for even the smallest loan";
  return "";
}

/**
 * The reads gateRefusal takes for agent `agentId` (`agent`: the pool's getAgent; `owner`: the registry's ownerOf) from
 * `pool` (a contract with POOL_READ_ABI's functions), or null for a line with no room, an agent the pool refuses anyway
 * (defaulted, frozen) or an owner not read (drawRefusal refuses those first). The hook is asked as `borrow` asks it
 * (_askBacker, src/CreditPoolV2.sol:771-777) for the smallest loan: canBorrow(sponsor, agent, minLoan, minTerm, its fee
 * (the pool's quoteFee), caller, owner, to), with the owner as caller and recipient; a revert or an answer that is not
 * true is a refusal, as the pool's staticcall reads it (PoolV2Lib.canBorrow). Two rounds of reads, three with a hook.
 * SHORTCUT: the smallest loan only. A sponsor whose free backing holds that loan's fee but not a larger one's still
 * shows the line's whole room (borrow then refuses the larger amount); upgrade to the largest amount whose fee fits if a
 * reader ever has to quote room it can lend in one loan.
 */
export async function borrowGateOf(pool, agentId, agent, owner, { now = Math.floor(Date.now() / 1000) } = {}) {
  if (!owner || agent.defaulted || agent.frozen || BigInt(agent.sponsor) === 0n || BigInt(agent.delegatedIn) <= BigInt(agent.principalOut)) return null;
  const sponsor = BigInt(agent.sponsor), id = BigInt(agentId);
  let p, pausedUntil, freeBacking, hookAt, fee;
  try {
    [p, pausedUntil, freeBacking, hookAt] = await Promise.all([pool.getParams(), pool.pausedUntil(), pool.freeBacking(sponsor), pool.hook(sponsor)]);
    [fee] = await pool.quoteFee(id, p.minLoan, p.minTerm);
  } catch (_) { return { unread: true }; }
  let backerAllows = true;
  if (BigInt(hookAt) !== 0n) {
    try { backerAllows = (await new ethers.Contract(hookAt, HOOK_ABI, pool.runner).canBorrow(sponsor, id, p.minLoan, p.minTerm, fee, owner, owner, owner)) === true; } catch (e) {
      if (!e || (e.code !== "CALL_EXCEPTION" && e.code !== "BAD_DATA")) return { unread: true };
      backerAllows = false;
    }
  }
  return { pausedUntil: BigInt(pausedUntil), now: BigInt(now), fee: BigInt(fee), freeBacking: BigInt(freeBacking), backerAllows };
}

/** The pool's mark on `owner` for drawRefusal: { ownerDefaults, custodian } (nothing read for a null owner). */
export async function ownerMarkOf(pool, owner) {
  if (!owner) return { ownerDefaults: 0n, custodian: false };
  const [ownerDefaults, custodian] = await Promise.all([pool.ownerDefaults(owner), pool.custodian(owner)]);
  return { ownerDefaults: BigInt(ownerDefaults), custodian: !!custodian };
}

/** The stock vault as a contract on `runner`; a string address or a Contract. */
export const stockVaultContract = (vault, runner) => (typeof vault === "string" ? new ethers.Contract(vault, STOCK_VAULT_ABI, runner) : vault);

/** The vault's own `valueOf`: on an ethers Contract, `vault.valueOf` is Object.prototype.valueOf, not the function. */
export const vaultValueOf = (vault, token, amount) => (typeof vault.getFunction === "function" ? vault.getFunction("valueOf")(token, amount) : vault.valueOf(token, amount));

/**
 * Many view calls in one Multicall3 `aggregate3` per `batch` (one eth_call each): `calls` are
 * [{ target, iface, fn, args }]; returns [{ ok, value }] in order (`value`: the decoded result, a single output
 * unwrapped). Without Multicall3 (`multicall: null`) the calls are made one by one.
 */
export async function readMany(provider, calls, { multicall = MULTICALL3, batch = 150, blockTag } = {}) {
  const decode = (c, data) => { const r = c.iface.decodeFunctionResult(c.fn, data); return r.length === 1 ? r[0] : r; };
  if (!multicall) {
    return Promise.all(calls.map(async (c) => {
      try { return { ok: true, value: decode(c, await provider.call({ to: c.target, data: c.iface.encodeFunctionData(c.fn, c.args || []), blockTag })) }; } catch (_) { return { ok: false, value: null }; }
    }));
  }
  const mc = new ethers.Contract(multicall, MULTICALL_ABI, provider);
  const out = [];
  for (let i = 0; i < calls.length; i += batch) {
    const part = calls.slice(i, i + batch);
    const res = await mc.aggregate3.staticCall(part.map((c) => ({ target: c.target, allowFailure: true, callData: c.iface.encodeFunctionData(c.fn, c.args || []) })), blockTag ? { blockTag } : {});
    res.forEach((r, j) => {
      if (!r.success || r.returnData === "0x") { out.push({ ok: false, value: null }); return; }
      try { out.push({ ok: true, value: decode(part[j], r.returnData) }); } catch (_) { out.push({ ok: false, value: null }); }
    });
  }
  return out;
}

/** The vault's loan-to-value for `token`, in basis points, for agent `agentId`: the stock's own plus the agent's
 *  record bonus (the vault's `ltvOf(id, token)`; id 0, the default, gives the stock's own), else the vault-wide
 *  `params().ltvBps` when the vault cannot say. */
export async function ltvOf(vault, token, agentId = 0n) {
  try { return BigInt(await vault.ltvOf(BigInt(agentId), token)); } catch (_) { return BigInt((await vault.params()).ltvBps); }
}

/** The eth_call of the vault's ltvOf(agentId, token), for a reader that speaks JSON-RPC itself (the hosted MCP server,
 *  through sdk/pt-usdg.mjs rpc): { to, data }; ltvOfResult decodes its answer (bps, a bigint). No fallback here: a
 *  failed read is the caller's to handle, never the vault-wide default. */
export const ltvOfCall = (vault, agentId, token) => ({ to: vault, data: vaultIface.encodeFunctionData("ltvOf", [BigInt(agentId), token]) });
export const ltvOfResult = (data) => BigInt(vaultIface.decodeFunctionResult("ltvOf", data)[0]);

/**
 * Agent `agentId`'s stock position, or null when it has none. Amounts are bigints: `amount` in the token's own units,
 * `value`, `line` and `borrowRoom` in USDG base units (6 decimals). `value` is null while the vault will not price the
 * token for new credit (a stale price, a paused oracle or a lending hold: `hold`). After an issuer burn from the vault
 * the position carries `payout`, what the vault would pay it now (less than `amount`), and `value` prices that.
 * `borrowRoom` is the vault's figure, or 0 when `refused` names why no loan can be drawn (drawRefusal, with
 * borrowGateOf's reads), read from `pool` and `registry` (contracts; default: the vault's own).
 */
export async function stockPosition(vault, agentId, { assets = STOCK_ASSETS, pool, registry } = {}) {
  const p = await vault.getPosition(BigInt(agentId));
  const status = Number(p.status);
  if (status === 0) return null;
  const token = ethers.getAddress(p.token);
  const asset = assets.find((a) => lc(a.token) === lc(token)) || null;
  const payout = await payoutRead(vault, { token, amount: p.amount });
  const poolC = pool ?? new ethers.Contract(await vault.pool(), POOL_READ_ABI, vault.runner);
  const regC = registry ?? new ethers.Contract(await vault.registry(), REGISTRY_READ_ABI, vault.runner);
  const [[ok, value], borrowRoom, hold, ltvBps, agent, owner] = await Promise.all([
    vaultValueOf(vault, token, payout), vault.borrowRoom(BigInt(agentId)), vault.lendStatus(token).then(Number).catch(() => 0), ltvOf(vault, token, agentId),
    poolC.getAgent(BigInt(agentId)), regC.ownerOf(BigInt(agentId)).catch(() => null),
  ]);
  const [mark, gate] = await Promise.all([ownerMarkOf(poolC, owner), borrowGateOf(poolC, agentId, agent, owner)]);
  const refused = drawRefusal({ agent, owner, ...mark, position: p, gate });
  return {
    agentId: BigInt(agentId), depositor: p.depositor, owner: p.owner, token, symbol: asset ? asset.symbol : null,
    decimals: asset ? asset.decimals : null, amount: p.amount, ...(payout < BigInt(p.amount) ? { payout } : {}), value: ok ? value : null, ltvBps,
    line: BigInt(p.line), borrowRoom: refused ? 0n : BigInt(borrowRoom), refused, hold, holdReason: HOLD_REASONS[hold] || (hold ? `hold ${hold}` : ""),
    status, statusName: POSITION_STATUS[status] || `status ${status}`, closing: p.closing, openedAt: Number(p.openedAt),
  };
}

/** The collateral block of a credit report (creditStatus, /v1/report, the MCP): what backs a stock line. */
export function collateralOf(pos) {
  if (!pos) return null;
  return { token: pos.token, symbol: pos.symbol, decimals: pos.decimals, amount: pos.amount, ...(pos.payout !== undefined ? { payout: pos.payout } : {}), value: pos.value, ltvBps: pos.ltvBps, borrowRoom: pos.borrowRoom, ...(pos.refused !== undefined ? { refused: pos.refused } : {}), hold: pos.hold, holdReason: pos.holdReason, status: pos.statusName, closing: pos.closing };
}

/** What a line can draw: the pool's `available`, capped by the stock vault's `borrowRoom` for a stock line. */
export const borrowable = (available, collateral) => {
  const a = BigInt(available);
  if (!collateral || collateral.borrowRoom === undefined || collateral.borrowRoom === null) return a;
  const r = BigInt(collateral.borrowRoom);
  return r < a ? r : a;
};

/**
 * Every accepted token with its live price, whether the vault would lend against it now, why not (`hold`), and its
 * loan-to-value: [{ symbol, name, token, decimals, feed, feedDecimals, answer, price, updatedAt, usable, hold,
 * holdReason, ltvBps, openLines }]. One Multicall3 round (`multicall: null` reads one by one). `answer` is the feed's
 * raw answer (bigint), `price` the same in dollars (a number).
 */
export async function stockAssets(provider, vaultAddress, { assets = STOCK_ASSETS, multicall = MULTICALL3, blockTag } = {}) {
  const v = ethers.getAddress(vaultAddress);
  const vc = new ethers.Contract(v, STOCK_VAULT_ABI, provider);
  const defaultLtv = BigInt((await vc.params(blockTag ? { blockTag } : {})).ltvBps);
  const calls = [];
  for (const a of assets) {
    calls.push({ target: a.feed, iface: feedIface, fn: "latestRoundData" });
    calls.push({ target: v, iface: vaultIface, fn: "valueOf", args: [a.token, 10n ** BigInt(a.decimals)] });
    calls.push({ target: v, iface: vaultIface, fn: "lendStatus", args: [a.token] });
    calls.push({ target: v, iface: vaultIface, fn: "ltvOf", args: [0n, a.token] }); // the stock's own
    calls.push({ target: v, iface: vaultIface, fn: "openLinesOf", args: [a.token] });
    calls.push({ target: v, iface: assetIface, fn: "assets", args: [a.token] });
    calls.push({ target: v, iface: bufferIface, fn: "seizeBufferOf", args: [a.token] });
  }
  const r = await readMany(provider, calls, { multicall, blockTag });
  return assets.map((a, i) => {
    const [feed, val, hold, ltv, lines, asset, buffer] = r.slice(i * 7, i * 7 + 7);
    const answer = feed.ok ? BigInt(feed.value.answer) : null;
    const h = hold.ok ? Number(hold.value) : null;
    return {
      symbol: a.symbol, name: a.name, token: a.token, decimals: a.decimals, feed: a.feed, feedDecimals: a.feedDecimals,
      answer, price: answer === null ? null : Number(answer) / 10 ** a.feedDecimals, updatedAt: feed.ok ? Number(feed.value.updatedAt) : null,
      // usable: the vault values it and lends on it, no hold in force, as @priors/x402's stockAssets (GHSA-862r-c737-2cwh)
      usable: !!(val.ok && val.value[0]) && !h, hold: h, holdReason: h ? HOLD_REASONS[h] || `hold ${h}` : "",
      ltvBps: ltv.ok ? BigInt(ltv.value) : defaultLtv, openLines: lines.ok ? BigInt(lines.value) : null,
      lineCap: asset.ok ? BigInt(asset.value.lineCap) : null, seizeBufferBps: buffer.ok ? BigInt(buffer.value) : null,
    };
  });
}

/**
 * Stock positions of `agentIds` in one Multicall3 round (for many agents at once; `stockPosition` is the one-agent
 * form): { [agentId]: position | null }, positions as stockPosition returns them, but for `borrowRoom`, the vault's own
 * figure here, and no `refused`: a caller that shows what a line can draw applies drawRefusal with what it knows of
 * each agent (the pool's getAgent, the registry's owner, the pool's mark on that owner) and the position's `owner`.
 */
export async function stockPositions(provider, vaultAddress, agentIds, { assets = STOCK_ASSETS, multicall = MULTICALL3, blockTag, defaultLtv } = {}) {
  const v = ethers.getAddress(vaultAddress);
  const ids = [...new Set(agentIds.map((x) => BigInt(x)))];
  const first = await readMany(provider, ids.flatMap((id) => [
    { target: v, iface: vaultIface, fn: "getPosition", args: [id] },
    { target: v, iface: vaultIface, fn: "borrowRoom", args: [id] },
  ]), { multicall, blockTag });
  const open = [];
  ids.forEach((id, i) => { const p = first[i * 2]; if (p.ok && Number(p.value.status) !== 0) open.push({ id, p: p.value, room: first[i * 2 + 1] }); });
  const ltvDefault = defaultLtv ?? BigInt((await new ethers.Contract(v, STOCK_VAULT_ABI, provider).params(blockTag ? { blockTag } : {})).ltvBps);
  const second = await readMany(provider, open.flatMap(({ id, p }) => [
    { target: v, iface: vaultIface, fn: "valueOf", args: [p.token, p.amount] },
    { target: v, iface: vaultIface, fn: "lendStatus", args: [p.token] },
    { target: v, iface: vaultIface, fn: "ltvOf", args: [id, p.token] }, // with the agent's record bonus
    { target: v, iface: vaultIface, fn: "held", args: [p.token] },
    { target: p.token, iface: balanceIface, fn: "balanceOf", args: [v] },
  ]), { multicall, blockTag });
  // after an issuer burn from the vault a position is paid its share: price that (one more round, only then)
  const payouts = open.map(({ p }, i) => {
    const [, , , held, bal] = second.slice(i * 5, i * 5 + 5);
    return held.ok && bal.ok ? payoutOf(p.amount, held.value, bal.value) : BigInt(p.amount);
  });
  const shortIdx = open.map((_, i) => i).filter((i) => payouts[i] < BigInt(open[i].p.amount));
  const repriced = shortIdx.length ? await readMany(provider, shortIdx.map((i) => ({ target: v, iface: vaultIface, fn: "valueOf", args: [open[i].p.token, payouts[i]] })), { multicall, blockTag }) : [];
  const out = Object.fromEntries(ids.map((id) => [String(id), null]));
  open.forEach(({ id, p, room }, i) => {
    const [first, hold, ltv] = second.slice(i * 5, i * 5 + 3);
    const k = shortIdx.indexOf(i);
    const val = k < 0 ? first : repriced[k];
    const token = ethers.getAddress(p.token);
    const asset = assets.find((a) => lc(a.token) === lc(token)) || null;
    const status = Number(p.status), h = hold.ok ? Number(hold.value) : 0;
    out[String(id)] = {
      agentId: id, depositor: p.depositor, owner: p.owner, token, symbol: asset ? asset.symbol : null, decimals: asset ? asset.decimals : null,
      amount: p.amount, ...(k < 0 ? {} : { payout: payouts[i] }), value: val.ok && val.value[0] ? val.value[1] : null, ltvBps: ltv.ok ? BigInt(ltv.value) : ltvDefault,
      line: BigInt(p.line), borrowRoom: room.ok ? BigInt(room.value) : 0n, hold: h, holdReason: HOLD_REASONS[h] || (h ? `hold ${h}` : ""),
      status, statusName: POSITION_STATUS[status] || `status ${status}`, closing: p.closing, openedAt: Number(p.openedAt),
    };
  });
  return out;
}

/** A bigint-bearing object as JSON-safe numbers and strings: USDG and token amounts as decimal strings of base units. */
export function stockJson(x) {
  return JSON.parse(JSON.stringify(x, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
}
