// A launched token's fee router, behind PRIORS_TOKEN_ROUTERS=on (growth loop batch 31's EG; ops/research-launchpad-fees/
// DESIGN.md sections 2 to 4 in the repository; the contracts: src/TokenFeeRouterFactory.sol, src/TokenFeeRouter.sol,
// src/StakeDistributor.sol). An agent that launched a token on Priors' lab sells services for it with the token's router
// as their x402 payTo: each payment is split on chain, Priors' share (fixed when the router is made), up to three shares
// the agent sets under a cap it chose (fixed once set), and the rest to its payout. Four tools; none signs or sends:
//   token_router_create  prepares the unsigned createRouter transaction for the launch's agent's current registry owner,
//                        the only wallet the factory takes it from (to the factory, no ETH, no USDG moved). Refused in
//                        words before anything is prepared: a cap above the factory's maxCapBps, shares above the cap or
//                        more than three, a share or a payout that is the zero address, the token, USDG, PRIORS or the
//                        launch's pool (the router refuses them too), a token with a router already, a launch with no
//                        agent, a token never launched. The payout is the agent's income box unless given.
//   token_router_read    the router, its cap and Priors' share, its split as its own quote() reads it in % of a payment,
//                        a change queued and from when it can be applied, and what it split so far (totalSplit), per
//                        asset. Past facts and the router's own figures only.
//   token_split          prepares split(USDG or PRIORS) on the router, for anyone, with what arrived and was not split.
//   token_stake_read     (PRIORS_TOKEN_STAKERS on too) an account's stake in the token's StakeDistributor, what it can
//                        claim now, and when each stream ends.
// The router factory is deployments/launch-fees.4663.json's (LAUNCH_FEES below, a copy that
// scripts/test-mcp-token-routers.mjs holds to the record): null until the owner's deploy, and every tool then says so.
// PRIORS_TOKEN_ROUTERS_FACTORY replaces it for tests (an address, else the start stops). Nothing of this is loaded with
// the switch off.
import { ethers } from "ethers";
import { z } from "zod";

/** deployments/launch-fees.4663.json's addresses (factory null: not deployed). */
export const LAUNCH_FEES = Object.freeze({
  factory: null,
  launchpad: "0x56AB740BBd5713C1c6E3bc82F58e7b7745898e18",
  registry: "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432",
  usdg: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
  priors: "0xeDBf91223639800BCd5756815CAf908Df3b890bE",
});
/** The IncomeRouter and its box code hash (deployments/4663.v2.json): an agent's income box, as sdk/income-box.mjs boxOf
 *  computes it (CREATE2 from the router, the agent id as the salt). */
export const INCOME_ROUTER = Object.freeze({ address: "0x496744225Ed59a5215DD4D1A551A6b6350f58aCe", codeHash: "0xeb37686fae82232ecb77b37a44a71d016468e57b677db14b2f5d81f8f667cb5c" });
export const boxOf = (agentId) => ethers.getCreate2Address(INCOME_ROUTER.address, ethers.zeroPadValue(ethers.toBeHex(BigInt(agentId)), 32), INCOME_ROUTER.codeHash);

const FACTORY_ABI = [
  "function createRouter(address token, uint16 capBps, address payout, address[3] to, uint16[3] bps) returns (address router)",
  "function routerOf(address token) view returns (address)", "function distributorOf(address) view returns (address)",
  "function priorsBps() view returns (uint16)", "function maxCapBps() view returns (uint16)", "function delay() view returns (uint64)",
];
const ROUTER_ABI = [
  "function agentId() view returns (uint256)", "function priorsBps() view returns (uint16)", "function capBps() view returns (uint16)", "function delay() view returns (uint64)",
  "function settings() view returns (address payout, address[3] to, uint16[3] bps)",
  "function pendingSettings() view returns ((address payout, address[3] to, uint16[3] bps, address queuedBy, uint64 readyAt))",
  "function quote(uint256 amount) view returns (uint256 toPriors, uint256[3] toShares, uint256 toPayout)",
  "function totalSplit(address asset) view returns (uint256)", "function owedTotal(address asset) view returns (uint256)",
  "function split(address asset) returns (uint256 amount)",
];
const LAUNCHPAD_ABI = ["function launchOf(address token) view returns ((address creator, bytes32 launchId, address pool, uint256 lockId, uint256 agentId, uint64 launchedAt))"];
const REGISTRY_ABI = ["function ownerOf(uint256) view returns (address)"];
const ERC20_ABI = ["function balanceOf(address) view returns (uint256)", "function decimals() view returns (uint8)"];
const DISTRIBUTOR_ABI = [
  "function stakeOf(address) view returns (uint256)", "function claimable(address) view returns (uint256 usdgOwed, uint256 priorsOwed)",
  "function streamOf(address asset) view returns ((uint256 rate, uint256 rpt, uint256 pending, uint256 accounted, uint64 lastUpdate, uint64 endsAt))",
];
const FACTORY_IFACE = new ethers.Interface(FACTORY_ABI), ROUTER_IFACE = new ethers.Interface(ROUTER_ABI);

const CHAIN_ID = 4663;
const MAX_SHARES = 3;
const SAMPLE = 1_000_000n; // the amount token_router_read quotes (1 USDG): each leg in % of a payment
const USDG_DECIMALS = 6, PRIORS_DECIMALS = 18;
const ZERO = ethers.ZeroAddress;
const NOTHING = "Nothing was prepared.";
/** Every tool's answer while the record names no factory. */
export const NOT_DEPLOYED = "The token router factory is not deployed yet (deployments/launch-fees.4663.json names none), so no launched token has a fee router to create, read or split. Nothing was prepared or sent.";
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const TOKEN = z.string().describe("The launched token's 0x address (a token launched on Priors' lab, LabLaunchpad on Robinhood Chain, chain 4663).");

const pct = (bps) => `${Number((Number(bps) / 100).toFixed(2))}%`;
const amount = (units, decimals) => { const s = ethers.formatUnits(units, decimals); return s.endsWith(".0") ? s.slice(0, -2) : s; };
const iso = (t) => new Date(Number(t) * 1000).toISOString().replace(".000Z", "Z");
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const isAddr = (a) => typeof a === "string" && ethers.isAddress(a) && /^0x/i.test(a);

/** PRIORS_TOKEN_STAKERS and PRIORS_TOKEN_ROUTERS_FACTORY, read with PRIORS_TOKEN_ROUTERS on: { factory, stakers }. A value
 *  that cannot be read stops the start, never echoed. */
export function settingsOf(env, looksLikeKey = () => false) {
  const raw = String(env.PRIORS_TOKEN_STAKERS ?? "").trim().toLowerCase();
  if (raw && !/^(on|true|1|yes|off|false|0|no|none)$/.test(raw)) throw new Error(looksLikeKey(raw) ? "PRIORS_TOKEN_STAKERS holds what looks like a private key: take it out of that variable" : "PRIORS_TOKEN_STAKERS must be on or off");
  const f = String(env.PRIORS_TOKEN_ROUTERS_FACTORY ?? "").trim();
  if (f && !isAddr(f)) throw new Error(looksLikeKey(f) ? "PRIORS_TOKEN_ROUTERS_FACTORY holds what looks like a private key, not an address: take it out of that variable" : "PRIORS_TOKEN_ROUTERS_FACTORY must be the token router factory's 0x address (unset: deployments/launch-fees.4663.json's)");
  return { factory: f ? ethers.getAddress(f) : LAUNCH_FEES.factory, stakers: /^(on|true|1|yes)$/.test(raw) };
}

export function registerTokenRouterTools({ tool, ToolError, provider, withinTime, settings }) {
  const { factory, stakers } = settings;
  const usdg = LAUNCH_FEES.usdg, priors = LAUNCH_FEES.priors;
  const fac = factory ? new ethers.Contract(factory, FACTORY_ABI, provider) : null;
  const launchpad = new ethers.Contract(LAUNCH_FEES.launchpad, LAUNCHPAD_ABI, provider);
  const registry = new ethers.Contract(LAUNCH_FEES.registry, REGISTRY_ABI, provider);
  const deployed = () => { if (!fac) throw new ToolError(NOT_DEPLOYED); return fac; };
  const tokenOf = (t) => { if (!isAddr(t)) throw new ToolError(`token must be the launched token's 0x address. ${NOTHING}`); return ethers.getAddress(t); };
  /** `p` within 15 s, or a refusal that says what could not be read. */
  const chain = async (p, what, tail = NOTHING) => {
    try { return await withinTime(p, 15_000); } catch (_) { throw new ToolError(`The chain could not be read just now (${what}): ${tail.charAt(0).toLowerCase()}${tail.slice(1)} Try again in a minute.`); }
  };
  const routerOf = async (token) => {
    const r = await chain(fac.routerOf(token), `the token router factory's routerOf(${token})`);
    return same(r, ZERO) ? null : ethers.getAddress(r);
  };
  const noRouter = (token) => `Token ${token} has no fee router yet (the token router factory ${factory} names none for it).`;
  /** The token's stake distributor, named when PRIORS_TOKEN_STAKERS is on (null otherwise, or when it has none). */
  const distributorOf = async (token) => {
    if (!stakers) return null;
    const d = await chain(fac.distributorOf(token), `the token router factory's distributorOf(${token})`);
    return same(d, ZERO) ? null : ethers.getAddress(d);
  };
  const shareWords = (to, bps, dist, long) => `${pct(bps)} to ${to}${dist && same(to, dist) ? (long ? " (the token's stake distributor: streamed to the token's stakers over a week or more)" : " (the token's stake distributor)") : ""}`;

  // ---- token_router_create -----------------------------------------------------------------------------------------
  tool("token_router_create", {
    title: "Prepare a launched token's fee router (createRouter)",
    description: "For a token launched on Priors' lab with an agent: prepares, unsigned, the transaction that makes the token's fee router (TokenFeeRouterFactory.createRouter on Robinhood Chain, chain 4663), for the launch's agent's current registry owner, the only wallet the factory takes it from (named in the answer). The router is then the payTo of the agent's services for this token: each payment is split on chain into Priors' share (fixed when the router is made), up to 3 shares the agent sets, under a cap of each payment chosen here (fixed once set, at most the factory's maxCapBps), and the rest to the payout (the agent's income box unless given). A share or the payout cannot be the zero address, the token, USDG, PRIORS or the launch's pool. A later change to the shares or the payout waits 48 hours. It moves no USDG; nothing is signed or sent here.",
    inputSchema: {
      token: TOKEN,
      capBps: z.number().int().min(0).max(10_000).describe("The most of each payment the shares may take, in basis points (100 = 1%), fixed once set; at most the factory's maxCapBps (5000 = 50%)."),
      shares: z.array(z.object({ to: z.string().describe("The recipient's 0x address (for example the token's stake distributor, or a co-builder agent's payout)."), bps: z.number().int().describe("Its share of each payment, in basis points (1 to 10000).") })).optional().describe("Up to 3 recipients and their shares; their sum at most capBps. None: the payout takes all but Priors' share."),
      payout: z.string().optional().describe("Where the rest of each payment goes (a 0x address); default the agent's income box."),
    },
    annotations: READ_ONLY,
  }, async ({ token, capBps, shares = [], payout }) => {
    const f = deployed();
    const t = tokenOf(token);
    if (shares.length > MAX_SHARES) throw new ToolError(`At most ${MAX_SHARES} shares: ${shares.length} were given. ${NOTHING}`);
    shares.forEach((s, i) => {
      if (!isAddr(s.to)) throw new ToolError(`Share ${i + 1}: "to" must be a 0x address. ${NOTHING}`);
      if (!Number.isInteger(s.bps) || s.bps < 1 || s.bps > 10_000) throw new ToolError(`Share ${i + 1}: bps must be a whole number from 1 to 10000. ${NOTHING}`);
    });
    if (payout !== undefined && !isAddr(payout)) throw new ToolError(`The payout must be a 0x address. ${NOTHING}`);
    const launch = await chain(launchpad.launchOf(t), `LabLaunchpad's launchOf(${t})`);
    if (same(launch.creator, ZERO)) throw new ToolError(`${t} is not a token launched on the lab's launchpad (its launchOf names no launch): the factory makes routers for launched tokens only. ${NOTHING}`);
    const agentId = BigInt(launch.agentId);
    if (agentId === 0n) throw new ToolError(`${t} was launched with no agent: a router is made for a launch's agent. ${NOTHING}`);
    const pool = ethers.getAddress(launch.pool);
    const [owner, existing, maxCap, priorsBps, delay] = await chain(Promise.all([registry.ownerOf(agentId), routerOf(t), f.maxCapBps(), f.priorsBps(), f.delay()]), `agent #${agentId}'s registry owner and the token router factory`);
    if (existing) throw new ToolError(`Token ${t} already has its fee router, ${existing}: the factory makes one per token (token_router_read reads it). ${NOTHING}`);
    if (capBps > Number(maxCap)) throw new ToolError(`A cap of ${pct(capBps)} is above the factory's most, ${pct(maxCap)} (maxCapBps). ${NOTHING}`);
    const sum = shares.reduce((s, x) => s + x.bps, 0);
    if (sum > capBps) throw new ToolError(`The shares add up to ${pct(sum)}, above the cap of ${pct(capBps)}: the router refuses that. ${NOTHING}`);
    const refused = "the router refuses the zero address, the token, USDG, PRIORS and the launch's pool as a share or a payout.";
    const what = (a) => (same(a, ZERO) ? "the zero address" : same(a, t) ? `the token itself (${t})` : same(a, usdg) ? `USDG (${ethers.getAddress(usdg)})` : same(a, priors) ? `PRIORS (${ethers.getAddress(priors)})` : same(a, pool) ? `the launch's pool (${pool})` : null);
    shares.forEach((s, i) => { const w = what(s.to); if (w) throw new ToolError(`Share ${i + 1} goes to ${w}: ${refused} ${NOTHING}`); });
    const box = boxOf(agentId);
    const pay = payout === undefined ? box : ethers.getAddress(payout);
    const wp = what(pay);
    if (wp) throw new ToolError(`The payout is ${wp}: ${refused} ${NOTHING}`);
    const to = [...shares.map((s) => ethers.getAddress(s.to)), ZERO, ZERO, ZERO].slice(0, MAX_SHARES);
    const bps = [...shares.map((s) => s.bps), 0, 0, 0].slice(0, MAX_SHARES);
    const data = FACTORY_IFACE.encodeFunctionData("createRouter", [t, capBps, pay, to, bps]);
    const isBox = same(pay, box);
    const rest = 10_000 - Number(priorsBps) - sum;
    const sharesSaid = shares.map((s) => `${pct(s.bps)} to ${ethers.getAddress(s.to)}, `).join("");
    const ownerAddr = ethers.getAddress(owner);
    return {
      text: [
        `Prepared, not signed: createRouter on the token router factory ${factory}, for token ${t} (its launch's agent #${agentId}).`,
        `Only the agent's current registry owner, ${ownerAddr}, can send it: from that wallet, to ${factory}, with no ETH and the data below. It moves no USDG.`,
        `Of each payment, the router will send: ${pct(priorsBps)} Priors' share (fixed at creation), ${sharesSaid}the rest (${pct(rest)}) to the payout ${pay}${isBox ? " (the agent's income box)" : ""}.`,
        `The cap on the shares is ${pct(capBps)} of each payment, fixed once set (the factory's most: ${pct(maxCap)}). A change to the shares or the payout waits ${Number(delay) / 3600} hours before it can be applied.`,
        "Once it is mined, token_router_read gives the router's address: put it as the payTo of the service's x402 offers.",
        `data: ${data}`,
      ].join("\n"),
      structured: { token: t, agentId: String(agentId), owner: ownerAddr, factory, capBps, priorsBps: Number(priorsBps), maxCapBps: Number(maxCap), payout: pay, payoutIsBox: isBox, shares: shares.map((s) => ({ to: ethers.getAddress(s.to), bps: s.bps })), tx: { chainId: CHAIN_ID, from: ownerAddr, to: factory, value: "0", data } },
    };
  });

  // ---- token_router_read -------------------------------------------------------------------------------------------
  tool("token_router_read", {
    title: "Read a launched token's fee router",
    description: "Reads a launched token's fee router on Robinhood Chain (chain 4663): its address and agent, the cap on its shares and Priors' share (both fixed), its split of each payment as the router's own quote reads it, in % of a payment, a change queued and from when it can be applied, and what it split so far in USDG and in PRIORS. Facts read on chain now; nothing is signed or sent.",
    inputSchema: { token: TOKEN },
    annotations: READ_ONLY,
  }, async ({ token }) => {
    deployed();
    const t = tokenOf(token);
    const router = await routerOf(t);
    if (!router) return `${noRouter(t)} token_router_create prepares it for the launch's agent's registry owner.`;
    const r = new ethers.Contract(router, ROUTER_ABI, provider);
    const [agentId, capBps, priorsBps, delay, settings, pending, quote, splitUsdg, splitPriors, dist] = await chain(Promise.all([
      r.agentId(), r.capBps(), r.priorsBps(), r.delay(), r.settings(), r.pendingSettings(), r.quote(SAMPLE), r.totalSplit(usdg), r.totalSplit(priors), distributorOf(t),
    ]), `the fee router ${router}`, "Nothing was read.");
    const [payout, to, bps] = [ethers.getAddress(settings[0]), [...settings[1]].map((a) => ethers.getAddress(a)), [...settings[2]].map(Number)];
    const [toPriors, toShares, toPayout] = [quote[0], [...quote[1]], quote[2]];
    const ofSample = (x) => Number((BigInt(x) * 10_000n) / SAMPLE);
    const legs = to.map((a, i) => (same(a, ZERO) && BigInt(toShares[i]) === 0n ? null : `${shareWords(a, ofSample(toShares[i]), dist, true)}, `)).filter(Boolean).join("");
    const p = pending;
    const queued = BigInt(p.readyAt) !== 0n;
    const pTo = [...p.to].map((a) => ethers.getAddress(a)), pBps = [...p.bps].map(Number);
    const pShares = pTo.map((a, i) => (pBps[i] > 0 ? `${shareWords(a, pBps[i], dist, false)}, ` : null)).filter(Boolean).join("");
    const hours = Number(delay) / 3600;
    return {
      text: [
        `Token ${t}: its fee router is ${router}, made by the token router factory ${factory} for agent #${agentId}.`,
        `Of each payment, as the router's own quote reads it: ${pct(ofSample(toPriors))} Priors' share, ${legs}${pct(ofSample(toPayout))} to the payout ${payout}.`,
        `The cap on the shares: ${pct(capBps)}, fixed. Priors' share: ${pct(priorsBps)}, fixed at creation. A change waits ${hours} hours.`,
        queued ? `A change queued by ${ethers.getAddress(p.queuedBy)} can be applied from ${iso(p.readyAt)} (applySettings): then ${pShares}the rest to the payout ${ethers.getAddress(p.payout)}. Until it is applied, the split above holds.` : "No change queued.",
        `Split so far (totalSplit): ${amount(splitUsdg, USDG_DECIMALS)} USDG and ${amount(splitPriors, PRIORS_DECIMALS)} PRIORS.`,
      ].join("\n"),
      structured: {
        token: t, router, factory, agentId: String(agentId), capBps: Number(capBps), priorsBps: Number(priorsBps), delaySeconds: Number(delay),
        settings: { payout, shares: to.map((a, i) => ({ to: a, bps: bps[i] })).filter((s) => s.bps > 0) },
        quote: { sampleUnits: String(SAMPLE), toPriors: String(toPriors), toShares: toShares.map(String), toPayout: String(toPayout) },
        pending: queued ? { payout: ethers.getAddress(p.payout), shares: pTo.map((a, i) => ({ to: a, bps: pBps[i] })).filter((s) => s.bps > 0), queuedBy: ethers.getAddress(p.queuedBy), readyAt: iso(p.readyAt) } : null,
        totalSplit: { USDG: amount(splitUsdg, USDG_DECIMALS), PRIORS: amount(splitPriors, PRIORS_DECIMALS) },
      },
    };
  });

  // ---- token_split -------------------------------------------------------------------------------------------------
  tool("token_split", {
    title: "Prepare a split on a launched token's fee router",
    description: "Prepares, unsigned, split(asset) on a launched token's fee router (Robinhood Chain, chain 4663): the transaction anyone may send to split what arrived since the last split, in USDG or in PRIORS, into Priors' share, the shares and the payout as the router is set. Says how much arrived and was not split yet. Nothing is signed or sent here.",
    inputSchema: { token: TOKEN, asset: z.string().describe("USDG or PRIORS (by name or 0x address): the only assets a router splits.") },
    annotations: READ_ONLY,
  }, async ({ token, asset }) => {
    deployed();
    const t = tokenOf(token);
    const a = String(asset ?? "").trim();
    const sym = /^usdg$/i.test(a) || same(a, usdg) ? "USDG" : /^priors$/i.test(a) || same(a, priors) ? "PRIORS" : null;
    if (!sym) throw new ToolError(`Only USDG and PRIORS are split: the router refuses any other asset (another token sent to it goes to the payout by rescue). ${NOTHING}`);
    const assetAddr = ethers.getAddress(sym === "USDG" ? usdg : priors), decimals = sym === "USDG" ? USDG_DECIMALS : PRIORS_DECIMALS;
    const router = await routerOf(t);
    if (!router) throw new ToolError(`${noRouter(t)} ${NOTHING}`);
    const [bal, owed] = await chain(Promise.all([new ethers.Contract(assetAddr, ERC20_ABI, provider).balanceOf(router), new ethers.Contract(router, ROUTER_ABI, provider).owedTotal(assetAddr)]), `the fee router ${router}'s ${sym}`);
    const waiting = BigInt(bal) > BigInt(owed) ? BigInt(bal) - BigInt(owed) : 0n;
    const data = ROUTER_IFACE.encodeFunctionData("split", [assetAddr]);
    return {
      text: [
        `Prepared, not signed: split(${sym}) on token ${t}'s fee router ${router}. Anyone may send it (no ETH, only its gas): it sends what arrived since the last split to Priors' share, the shares and the payout, as the router is set.`,
        waiting > 0n ? `Arrived and not split yet: ${amount(waiting, decimals)} ${sym}.` : "Nothing has arrived since the last split: it would send nothing now.",
        `data: ${data}`,
      ].join("\n"),
      structured: { token: t, router, asset: sym, assetAddress: assetAddr, waiting: amount(waiting, decimals), tx: { chainId: CHAIN_ID, to: router, value: "0", data } },
    };
  });

  // ---- token_stake_read (PRIORS_TOKEN_STAKERS on) ------------------------------------------------------------------
  if (!stakers) return;
  tool("token_stake_read", {
    title: "Read a stake in a launched token's stake distributor",
    description: "Reads an account's stake in a launched token's stake distributor (Robinhood Chain, chain 4663): how much it staked, what it can claim now in USDG and in PRIORS, and when each stream ends (what reaches the distributor is streamed to the token's stakers over a week or more). Facts read on chain now; nothing is signed or sent.",
    inputSchema: { token: TOKEN, account: z.string().describe("The staker's 0x address.") },
    annotations: READ_ONLY,
  }, async ({ token, account }) => {
    deployed();
    const t = tokenOf(token);
    if (!isAddr(account)) throw new ToolError("account must be a 0x address. Nothing was read.");
    const acct = ethers.getAddress(account);
    const d = await chain(fac.distributorOf(t), `the token router factory's distributorOf(${t})`, "Nothing was read.");
    if (same(d, ZERO)) return `Token ${t} has no stake distributor yet (the token router factory names none for it): nothing is staked on it.`;
    const dist = new ethers.Contract(d, DISTRIBUTOR_ABI, provider);
    const [stake, claimable, sU, sP, dec] = await chain(Promise.all([dist.stakeOf(acct), dist.claimable(acct), dist.streamOf(usdg), dist.streamOf(priors), new ethers.Contract(t, ERC20_ABI, provider).decimals().catch(() => 18n)]), `the stake distributor ${d}`, "Nothing was read.");
    const now = BigInt(Math.floor(Date.now() / 1000));
    const stream = (s, sym) => (BigInt(s.endsAt) === 0n ? `no ${sym} stream running` : BigInt(s.endsAt) > now ? `the ${sym} stream ends ${iso(s.endsAt)}` : `the ${sym} stream ended ${iso(s.endsAt)}`);
    return {
      text: [
        `Token ${t}'s stake distributor is ${ethers.getAddress(d)}. ${acct} has ${amount(stake, Number(dec))} staked there.`,
        `Claimable now: ${amount(claimable[0], USDG_DECIMALS)} USDG and ${amount(claimable[1], PRIORS_DECIMALS)} PRIORS (claim on the distributor).`,
        `What reaches the distributor is streamed to the token's stakers over a week or more: ${stream(sU, "USDG")}; ${stream(sP, "PRIORS")}.`,
      ].join("\n"),
      structured: { token: t, distributor: ethers.getAddress(d), account: acct, staked: amount(stake, Number(dec)), claimable: { USDG: amount(claimable[0], USDG_DECIMALS), PRIORS: amount(claimable[1], PRIORS_DECIMALS) }, streamEnds: { USDG: BigInt(sU.endsAt) === 0n ? null : iso(sU.endsAt), PRIORS: BigInt(sP.endsAt) === 0n ? null : iso(sP.endsAt) } },
    };
  });
}
