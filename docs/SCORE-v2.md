# Priors Score v2

*2026-09-26, audited the same day (findings F1-F21 fixed below). Live since 2026-09-27: see "Where to read it".
In this repo: the scoring engine (`sdk/score-v2.mjs`), its inputs (`sdk/score-v2-inputs.mjs`), the weights
(`sdk/score-weights.v2.json`; 2.0.1 in `sdk/score-weights.v2.0.1.json`, 2.0.2 in `sdk/score-weights.v2.0.2.json`,
2.0.3 in `sdk/score-weights.v2.0.3.json`, 2.0.4 in `sdk/score-weights.v2.0.4.json`, 2.0.5 in
`sdk/score-weights.v2.0.5.json`, 2.0.7 in `sdk/score-weights.v2.0.7.json`, 2.0.8 in `sdk/score-weights.v2.0.8.json`),
x402 income read from the chain
(`sdk/x402-income.mjs`) and the tests
(`scripts/test-score-v2.mjs`, `scripts/test-x402-income.mjs`, `scripts/test-stocks.mjs`,
`scripts/test-score-v2-priors-stake.mjs`, `scripts/test-score-v2-late-window.mjs`). Priors' clusters list is not
published (see "Clusters").*

## Why a v2

The on-chain score (`src/libraries/ScoreLib.sol`, "v1") has the right idea: every point costs money held at risk
for real time. An audit (2026-09-26) found what it can't see:

- **whose risk it was.** v1 counts a loan backed by the agent's own owner the same as one backed by a stranger;
- **lateness.** A loan repaid in the grace period counts like one repaid on time;
- **history.** Age resets at each migration, and a sold agent keeps its record;
- **income.** The next input (`docs/SCORE-x402.md`) has nowhere to go.

## Two layers

| layer | what | changes how | used by |
|---|---|---|---|
| **v1, on chain** | `ScoreLib`: simple, conservative | a new pool version, behind the timelock (48 h; no delay from 2026-10-11 19:49 UTC) | contracts: treasury rules (a raise needs a score of 100); seat gates count repaid loans, not the score |
| **v2, open and deterministic** | `scoreV2()`: a pure function of public data, with published weights | a new weights file and version, announced on the dev log (priors.trade/updates) 7 days ahead (below) | people and apps: site, API, MCP; later attested on chain |

v2 moves fast and in the open; v1 stays the hard floor the contracts rely on. When a v2 component has proven itself
on data, it moves into the next on-chain version.

## The score (v2.0.0 to 2.0.5, the same numbers; max 1000)

| component | max | counts |
|---|---|---|
| **risk time** | 300 | USDG **someone else** put at risk × days actually held (capped at the term), on loans repaid on time. 1 point per 10 USDG-days. A loan the agent repaid from x402 income counts up to 25% more, in proportion to the share of it that counted income paid (income weighted like the income component, at most 20 USDG per payer per loan, each payment spent once). |
| **seasoned loans** | 200 | loans held 7+ days and repaid on time, backed by someone else. 20 each for a loan of 50 USDG or more; a smaller one counts in proportion (a 5 USDG loan: 2). |
| **backing** | 150 | money another party has at risk behind the agent now. 1 point per 5 USDG. |
| **age** | 100 | days since the agent's first loan on Priors, v1 included (an agent that never borrowed has none); restarts when the agent changes hands (from 2.0.4, not when by a sale on Priors' agent market: "A sale on Priors' market"). A change of hands is read from the owners its loans record and, after a v1 loan or for an agent with no loan before it, from its last registry transfer (one before its enrolment, such as its mint, changes nothing). An agent back with the owner whose v2 loans it holds keeps them. |
| **recourse** | 100 | debts of vouched agents it paid itself. 50 each; dropped when the agent changes hands (from 2.0.4, kept at a sale on Priors' market). |
| **income** | 150 | x402 payments (signed USDG, from any facilitator) to the agent's declared payment wallet (from 2.0.4, and for 30 days after a sale on Priors' market to the wallet it declared at the sale: "A sale on Priors' market") from payers that aren't its own, last 30 days, net of anything the agent's side sent that payer. A payer counts once it has paid 1 USDG in the window; each payer is capped at 20 USDG and weighted by its own score (unknown wallets at half weight); plus 5 points per payer, up to 50. A payment to a wallet several agents declared is shared between them. |
| penalties | | −10 per late repayment (and it earns nothing); −75 per vouched agent that defaulted. Late: repaid after the due time; from 2.0.3, more than 24 hours after it |
| **default** | | the score is 0, and so is every other agent of the wallet that defaulted: the loan's owner when it was taken, and the defaulted agent's declared payment wallet. Sending a defaulted agent to someone never harms them. (A v1 default, with no owner recorded, zeroes only the agent itself.) |

**Backers.** A loan is "backed by someone else" when its backer is another owner's agent that had been on Priors for
**30+ days** when the loan was issued, counted from its enrolment or, if later, from when its current owner took the
id (registry transfers). The protocol's treasury (and treasury v5, once the snapshot names its root) and seat vaults
(V3 and the growth seat vault V4, public ids in the snapshot) count from day one, and from 2.0.3 so does the Ethos
lane's root (#8823, the snapshot's `meta.ethosRootAgentId`; a snapshot that does not name it leaves it an ordinary
backer). A backer the record doesn't know counts as the agent's own, and so, under 2.0.1 to 2.0.5, does the stock
vault's root: the agent's own tokens stand behind that loan. Under 2.0.2 to 2.0.5, so do SeatVaultV5's roots (#8762,
and the retired #8641; the snapshot's `meta.seatVaultV5AgentId`, without which 2.0.2 to 2.0.5 build no inputs, and
`meta.seatVaultV5RetiredAgentId`): V5 sizes the
line by the owner's own $PRIORS behind the agent and burns 75% of it on a default, so a stake never changes a score.
v1 loans take their backer from the repayment's `FeeSplit` event, not from today's sponsor. The same rule applies to
backing held now.

**Rungs** (the record side of the trust ladder): 0 unproven · 1 started (one repayment backed by
someone else) · 2 proven (3+, over 14+ days, none late) · 3 earned (proven, a record score of 300+ with income left
out, and 30+ days since the first backed loan) · 4 income-backed (earned, income 50+ from 3+ payers of 1 USDG or more).
Income can add points, but it can't lift a thin record to "earned". Every threshold is in the weights file.

Every result explains itself: the score, the rung, each component with its points and reason, penalties, and the
raw details (USDG-days, loans, payers, and `incomeUsdg`: the x402 USDG of the payers that count, before caps and
weights). `receiptsUsdg` and `receiptPayers` show what the agent was paid by payers outside its cluster in the window,
net of what its side sent back but before caps and weights, dust and fresh wallets included: a customer's payment is
shown even when it doesn't count toward the score. A payer of 1 USDG or more over the index shows once its netting is
read (a new one, or one paying into a new agent's cluster, waits until then: "New payers and new agents wait" below); a
smaller payer is never netted, so it shows at once.

Each result also has `next` (since 2026-10-16): the next rung and how far the agent is on each of its conditions,
`{ rung, name, needs: [{ key, have, need, met }], blocked }`, from the same figures the rung is judged on:
`backedRepaid` (repayments backed by someone else), `spanDays` (days from the first such repayment to the last) and
`late` (need 0) for proven; `recordScore` (income left out) and `daysSinceFirst` for earned; `incomePoints` and
`payers` for income-backed. `blocked` is `"late"` when a late repayment keeps proven closed for good. `next` is null at
rung 4 and after a default. It changes nothing in the score or the rung. Go mode's Scores section and the board's agent
sheet show it; `/api/board` counts per rung the agents one condition short of it (`near`).

## Clusters

A loan counts only if its backer is under **different control** from the borrower, and income only from payers that
aren't. An agent's cluster joins its owner, the payment wallet it declared in the ERC-8004 registry
(`getAgentWallet`: the wallet signs to accept it, so it is provably the same party), every agent and wallet linked
through those, and the links of Priors' clusters list: agents and wallets known to be under common control. That list
is **not published**, so a score that depends on it cannot be recomputed exactly from this repo alone (the engine takes
it as `links`; without it, only the on-chain links above apply). An agent backed by its owner's own root builds
nothing. Clusters shape the computation only; no output names them.

**Priors' own payments are no one's income.** For income alone, Priors' clusters list also has an income-only side: a
payment from a wallet of that side, or of an agent of it, to an agent of it counts for nothing, in either direction,
receipts and a loan's income bonus included (`incomeLinks` in `score-v2-inputs.mjs`). It only takes payments out, and it
never touches backing: a protocol root backing an agent of that side is still someone else's risk.

Next (v2.1): wallets funded from the same source, or paying each other's gas, join one cluster (`makeClusters` in
`score-v2-inputs.mjs` is the seam).

## A sale on Priors' market (2.0.4)

*Built 2026-10-27: weights `2.0.4` (`sdk/score-weights.v2.0.4.json`, `changeOfHands.keepAtMarketSale`), the rule
(`keptOwnership` in `sdk/score-v2-inputs.mjs`, which takes the market's sales as `sales`) and the income window carried
across the sale (the inputs' income routes, `soldWallets` in `sdk/x402-income.mjs`). Announced on the dev log
(priors.trade/updates) on 2026-10-28; Priors' scores use it from 2026-11-05 00:00 UTC.*

The owner's rule (2026-10-26, restated 2026-10-27): an agent's score does not change because it was sold, and a sale on
the market is as seamless as an NFT's. Under 2.0.0 to 2.0.3 any change of hands restarts age, record and recourse. Under
2.0.4 a change of hands that was a sale on Priors' agent market keeps them, as if no change of hands had happened, and
its new owner's loans add to that record. Everything carries, income included: the record, age, recourse, the rungs'
day counts, the income window and the income bonus of the loans the sale carries are what they were, so the score the
second after the sale is the score the second before, byte for byte but the flag that says so (`flags.keptSale`,
"Outputs"). Three rules hold it: the seller's side of the sale is judged as it was the second before (below: the wallet
at the sale, and for an agent the clusters list names, its listing); a payer's weight leaves out the agent it pays; and
after the sale, the agent's owner paying the wallet at the sale is the owner paying its own agent. One effect is not
held, under any version: an agent the clusters list names takes its listing to its buyer, so the buyer's other agents,
and with them the buyer's weight as a payer, can score differently from the sale on (the list's wallets are the
buyer's own from then).

- **Which sales.** A `Sold` log of AgentMarket (v1, `0xe5C8b3FacD7802099C1DfB88c0C818Cd0ebA7B19`) or AgentMarketV2
  (once deployed), or an accepted bid on V2 (`BidTaken`, its maker the buyer), read from those addresses only, with the
  payment wallet the agent declared at the sale (the registry's `getAgentWallet` at the block before it). A sale on any
  other contract is a plain transfer. Every hop between the owner the loans name and the next must be such a sale,
  seller to buyer in turn.
- **What stops gaming.** A sale is public, pays the market's fee in force (1%, at least 1 USDG today; the market's
  timelock can change it, so the score counts on no fee) and starts its 14-day hold, and the market refuses it while
  the agent has a loan open or has defaulted on either pool, is a root, or while either side is marked by a default
  (`ownerDefaults`). On top of that the score keeps nothing when: the change was a plain transfer (it restarts as
  before); a sale follows a plain transfer (A sends the agent to X, X sells it to B, or back to A: the oldest sale must
  be the loans' owner's, GHSA-jjxq-7r68-44m5) or a plain transfer follows a sale (A sells to X, X sends it to B); the seller, or the payment wallet the agent declared at the sale, was already in
  default when it sold (one of its loans past its defaultable time, marked or not, or the declared payment wallet of
  such a loan's agent), so a default the pool hasn't marked yet can't be carried to a fresh wallet; or that wallet is
  not read yet (fails closed). Each of these restarts the record exactly as 2.0.3 does, on agents with v1 loans too.
- **The payment wallet at the sale** stays in the seller's cluster. The registry clears an agent's payment wallet at
  every transfer; without this, a sale (to anyone, the seller's own second wallet included) would unlink the seller
  from the wallet it had declared, and the seller's loans backed by a root that wallet owns would start counting as
  someone else's risk. With it, the seller's loans are judged against the same cluster after the sale as before. Its
  wallets declared earlier and changed before the sale are not read. An agent the clusters list names takes its
  listing with it (the list names the agent), so for such an agent the seller's side is built again as it was the
  second before the sale: the agent owned by the seller and declaring the wallet it declared then, the list's wallets
  with it. Its seller's loans and the payments to the wallet at the sale are judged against that cluster
  (`sdk/score-v2-inputs.mjs`, the routes' `judgeOf`): a wash sale to a fresh wallet never turns the list's wallets into
  the agent's customers, nor the seller's own root into someone else's risk.
- **Recourse** (paid by the seller): kept. Debts the agent paid for agents it vouched for are its record as much as
  the loans it repaid, which the seller also paid; a plain transfer still drops it. Rare in practice: the market refuses
  roots, and roots do most of the vouching.
- **Income**: the window carries. Income is read on the payment wallet the agent declared in the ERC-8004 registry,
  which the registry clears at every transfer. For the income window's length (30 days) after the sale, payments to the
  wallet the agent declared at the sale keep counting for it, as they did: judged against the seller's side as it was
  the second before the sale (that wallet stays in the seller's cluster, and a listed agent's listing is counted in,
  above), so the seller and its own wallets paying it are still paying themselves; netted against what that side sends
  a payer back; shared with any other agent that declares it; with the 1-USDG floor, the 20-USDG cap per payer, half
  weight for unknown payers and the 150-point cap, as any income. A payment to it made after the sale by whoever owned
  the agent then (the buyer, or a wash sale's second wallet) counts nothing: that is the owner paying its own agent. A
  payer's weight (its own score) leaves out the agent it pays, so a buyer that was the agent's customer before the sale
  weighs what it weighed then. Payments to the wallet the new owner declares count from the sale on (`incomeSince`),
  never one from before it (the new owner's other business), judged against the agent's cluster now; a payment both
  reach (the new owner declared the seller's wallet again) counts once. Each payment counts in the 30-day window as
  always, so a payment to the wallet at the sale made up to 30 days after the sale counts for its own 30 days: the
  seller's customers are out of the score 60 days after the sale, as the new owner's come in. A chain of sales carries
  each seller's wallet, from its seller's start to 30 days after its own sale. A carried loan keeps its income bonus
  (up to 25% more for a loan repaid from x402 income) as the seller earned it: each loan draws only on what was paid to
  its own owner's wallet, so the new owner's loans never draw on the seller's. The income index keeps reading the
  wallet at each sale (`soldWallets`, below). A sale that keeps nothing carries no income: the agent's income restarts
  with its record, as under 2.0.3.
- **Defaults**: a default after the sale is the new owner's. A default zeroes the wallet that owned the defaulted loan
  (and the defaulted agent's declared wallet), so the buyer's default on the agent zeroes the buyer's other agents and
  never the seller's, and the seller's later default on another agent never reaches the agent it sold (it can't have had
  a loan open on it: the market refuses the sale). A seller in default when it sold carries nothing (above).
- **The rungs' day counts** run across the sale: proven's 14 days between the first and the last backed repayment,
  earned's 30 days since the first backed loan, and age, all count from the agent's own first loans, the seller's
  included. `next` reads the same figures.
- **Each loan stays as it was counted**: judged against the cluster of its owner when it was taken (the payment wallet
  at the sale included, and for a listed agent its listing, above), late or on time, with its child defaults. Backing
  is what is at risk behind the agent now, as always: a line from a root the market follows (the treasury's) stays on
  the agent; any other line the seller left before listing.
- **v1 loans** carry no owner, and an agent with no loan has none to read. For a sold agent Priors also reads its
  registry transfers since pool v2's launch: a transfer that was no sale restarts the record, as before
  (`plainTransferAt`), after a v1 loan or, for an agent with no loan before it, after its enrolment, and so does a sale
  that can't keep it (above). Until they are read, its last transfer counts, which is the sale: the record restarts
  until the read catches up. (Until 2026-10-28 only the sold agents with v1 loans were read: GHSA-4x5r-f6w5-fhhc.) A
  v1 loan a kept sale carries was taken by the seller of the first sale after it, and is judged against that seller's
  cluster, as above: a v1 loan the seller's own root backed stays its own money after the sale (until 2026-11-02 it was
  judged against the buyer's: GHSA-g956-969q-4566).
- **What is read.** The markets' sales, from each market's deploy block on, each timed by its block, with the wallet
  each sale's agent declared at the block before it, and never a price. A sale not read yet, or whose wallet is not
  read yet, counts as a plain transfer until it is (fails closed), and nobody else's score waits. The income index reads
  the wallet at each sale of the last 365 days (the index's retention) as if still declared (`soldWallets` in
  `sdk/x402-income.mjs`): its payments, what it or its seller (who may own no agent any more) sends a payer back, and
  the repayers of its agent's loans. A wallet of a sale made before 2026-11-05 is read again from the index's start on
  the first runs, so its carried income can read low until then, never high.
- **Outputs.** One flag, only on a sold agent: `flags.keptSale` true when its current owner took it by a sale on
  Priors' market that kept its record (every other score has no such key, so with no sale 2.0.4 is 2.0.3 byte for
  byte). A kept sale leaves `flags.ownershipChanged` false (nothing restarted, so the pages say no change of owner) and
  `version` names 2.0.4; an agent whose record restarted at an earlier plain transfer and was then sold on the market
  keeps `ownershipChanged` true, with `keptSale` saying the restart was an earlier owner's. Every owner-change word keys
  on both under 2.0.4: the attester posts its owner note (`OWNER_CHANGED`, "Its Priors score counts the record from the
  new owner", `sdk/attestation.mjs`) only when `ownershipChanged` is true and `keptSale` is not, and for a kept sale
  posts a plain note that names the new owner, with no owner words, so the live note never names the seller
  (`docs/ATTESTATION-v2.md`); the paid API's `ownership-changed` flag and Go mode's owner note key on the same flags.
  The scores also say how far their sales read is (`sales: { behind, unread, pending }` in `/api/score-v2`): while any
  is not 0, a sale may count there as a plain transfer, and the attester posts nothing for a change of owner until it
  sees them all at 0 (a note on chain is permanent).

## Renting (2.0.5)

*Built 2026-10-31: weights `2.0.5` (`sdk/score-weights.v2.0.5.json`, `leases`), the rule (`sdk/score-v2-inputs.mjs`,
"Renting", which takes the leases as `leases`) and tests (`scripts/test-score-v2.mjs`). Published on the dev log on
2026-11-02 (priors.trade/updates); in force and the default since 2026-11-10 00:00 UTC, set once 2.0.4 was in force
(2026-11-05). AgentLease (`docs/AGENT-LEASE.md`) is deployed since 2026-11-01 (`deployments/4663.agent-lease.json`);
renting was shown on the test hosts only until 2.0.5 was in force, and in production since 2026-11-10.*

An agent's owner can rent it out by the day (AgentLease): the renter runs the agent, sells its work on Priors and is
paid at its own address, and the agent never moves, so its record stays its owner's. Under 2.0.0 to 2.0.4 nothing stops
a lease from feeding a record: the renter's address, once some agent declares it as its payment wallet, would bring the
lease's work in as that agent's income, and the two sides could pay each other, or back each other's loans, to build
one of them a record. Under 2.0.5 a lease adds to no record:

- **The window.** Each lease that started has one, from its start to 30 days after its date (`leases.afterDays`): its
  date after any days added, also when the lease ended early (the lease index keeps the date, never when or by whom it
  ended). The 30 days cover work taken during the lease and paid after it.
- **Pay to the renter's address never counts** when made in the window, for any agent, judged by the payment's own time
  and for good, whatever that address is declared as then or later: the renter's own agent declaring it, or the leased
  agent's owner making it the agent's payment wallet, brings none of it in. A renter paid at the same address for its
  own agents' work loses that income for the window, so it rents with an address of its own.
- **Rent never counts.** It moves into the lease by `transferFrom` and out of it by plain transfers, which the income
  index never reads; under 2.0.5, whatever the lease's own address (AgentLease's, `deployments/4663.agent-lease.json`)
  pays out or takes in is left out all the same, at any time.
- **Nothing between the two sides counts in the window**: the owner that rented the agent out, and the renter, each with
  its cluster as Score v2 builds clusters today. A payment from one side to the other (rent sent straight to the owner,
  the owner paying the renter's agent), by the payment's time; a loan to an agent of one side backed by a root of the
  other, by its issue time, is not backed by someone else; and a line one side's root holds behind the other's agent
  is no backing while now is in the window. Before the start and after the window, all of it counts as today.
- **No cluster is joined.** A union has no dates: joined, the two sides would be one over all history, and once lifted
  the lease's era would count again. So defaults stay per wallet: the renter's default never zeroes the owner's agents,
  nor the owner's the renter's.
- **Shown nowhere.** A payment the rule leaves out is no receipt either and funds no loan's income bonus; what the paid
  side sent its payer back is netted out of that payer's other payments alone. No output names a lease, a renter or a
  window: each score is computed as before from fewer events, and a line whose verdict (`line`) the leases would change
  gets none, as the verdict would be "from" the window's end and the pages would give a backer's age as the reason
  (Priors computes the verdicts with the leases and with none, and keeps only those both give; the pages keep their
  words). With no lease, 2.0.5 scores every agent as 2.0.4 does, but the version, and every earlier version ignores the
  leases, so a past score recomputes as published (`scripts/test-score-v2.mjs`, also on 200 random histories, where a
  lease only ever takes away).
- **What is read.** Nothing while 2.0.5 is neither in force nor scheduled. Then each full refresh brings the lease
  index up to the snapshot's block first, before the scores, which read what the index left of Priors' lease alone (the
  one `deployments/4663.agent-lease.json` names): its leases (every lease that closed, kept for good, and the leases
  still stored on chain, each with its date after extensions; never an amount, a day price or who ended a lease) and the
  blocks its logs cover. In force, the scores are held until every lease up to the scores' block is known: while the
  index is not built, was read from after the lease's deploy block or is short of the scores' block (a lease rented
  since would count), or its closed leases can't be read (every closed lease would count). Ahead of the instant, the
  scores are those of the version in force and only the line verdicts read the leases; with the leases not all read,
  they are left out. So what a lease brought counts in no published score, from the first one in force.

## Income on Base (2.0.7)

*Built 2026-11-23: weights `2.0.7` (`sdk/score-weights.v2.0.7.json`, `baseIncome`), an index of the x402 payments on
Base, the rules that count them, Priors' publisher's read of Base, and tests, each rule a case that fails without it.
Published on the dev log (priors.trade/updates) on 2026-12-03, at the owner's go; the default from 2026-12-11 00:00
UTC, 8 days after that date ("Changing it"). 2.0.7 is 2.0.5 plus income on Base. Only its weights
are in this repo: the Base index and the rules that apply them are not, so a score with payments on Base can't be
recomputed from this repo alone (the engine here knows 2.0.0 to 2.0.5; with no payment on Base, 2.0.7 scores every
agent as 2.0.5 does, but the version). Measured on 2026-10-02: none of the 156 agents then had an x402 payment on Base
in 30 days. Measured again on 2026-11-23 over the 3 days to 21:04 UTC (Base blocks 60,091,416 to 61,387,415): 2 of 524
agents (571 owner and declared wallets) were paid in USDC on Base, 2 payments (EIP-3009) of 0.011 USDC in all, each
payer under the 1 USDG floor. So on its first day it moves the scores of the agents that sell on Base, and of no other.*

Many x402 sellers are paid in USDC on Base. Under 2.0.7 those sales count toward an agent's record as sales in USDG on
Robinhood Chain do:

- **What counts.** An x402 payment in Circle's USDC on Base (`0x8335…2913`, "USD Coin" version "2"): an EIP-3009
  `transferWithAuthorization` (USDC's `AuthorizationUsed(payer, nonce)` right before its `Transfer(payer, payTo,
  amount)`), or a Permit2 settle (the `Transfer`, then the x402 proxy's `Settled()` or `SettledWithPermit()` right after
  it, from `0x402085…0001` or `0x4020A4…0002`, the same proxies as on Robinhood Chain). A plain transfer, a swap or a
  bridge is no payment, never income and never a receipt.
- **Whose income.** A payment counts for the agents that declared the paid wallet as their payment wallet in the
  ERC-8004 registry on Robinhood Chain, as on Robinhood Chain, when that wallet is an externally owned account on both
  chains (no code, or only an EIP-7702 delegation designator): one key holds such an address on every chain, so it is
  provably the agent's side on Base too. A contract wallet is never read on Base, as the same address there can be
  someone else's. Each wallet's kind is read once on both chains (`eth_getCode`); one not read yet holds the Base index
  incomplete. The wallet an agent declared at a sale on Priors' market (2.0.4's carried wallet) is not read on Base.
- **The same payers.** A payer is one payer across both chains: its payments on both add up to one 1 USDG floor, one
  20 USDG cap, one breadth slot (5 points), and its weight is its own record, as for any payer. The agent's cluster pays
  itself on Base as on Robinhood Chain (never income), and the income-only side of Priors' clusters list ("Clusters")
  and renting's rule apply to a payment on Base as to any other.
- **Netted on both chains.** What the agent's side sent a payer is netted out of that payer's payments on both chains,
  added up: USDG on Robinhood Chain over the whole chain (as for every payer; the Base index reads it for the payers on
  Base the Robinhood Chain index does not read, and a transfer both read is kept once), and USDC on Base from at least
  90 days (`baseIncome.nettingDays`) before the payments the index keeps to now. A payer counts once its netting is read
  on both: until then its payments, on both chains, wait.
- **Netted one hop out** (the owner's choice of 2026-11-26, before the notice). For a payer on Base, what the agent's
  side sent, within that netting window, to a wallet whose USDC reached the payer on Base before its last payment there
  is netted out of the payer's payments as if sent to the payer itself, up to what that wallet sent the payer. So money
  sent back to the payer through one other wallet nets as money sent back straight does. The index reads what the side
  sent anyone on Base by sender, and each payer's funders from the transfers to it the netting reads anyway; no receipt.
- **A payer's history** (the same choice). A payer whose first USDC on Base (a transfer of 1 USDC or more: dust and
  zero-value transfers, which anyone can send, do not count) reached it within 7 days (`baseIncome.freshPayer.
  fundedWithinDays`) before its first payment on Base counts at a quarter (`freshPayer.weightOfUnknown`) of an unknown
  payer's weight, whatever its record, and takes no breadth slot (so it is no distinct payer for rung 4 either). It
  weighs so on both chains, being one payer. A payer funded longer before, or before the index's window, counts as any
  payer. Until its first funding's time is read, its payments wait.
- **No loan bonus from Base.** A loan is repaid on Robinhood Chain, and only what the agent was paid there funds its
  repaid-from-income bonus: a payment on Base never does.
- **Unchanged.** Every number of 2.0.5. With no payment on Base, 2.0.7 scores every agent as 2.0.5 does, but the
  version. Under every other version the Base items are left out of the inputs before anything else is read, so no
  score of theirs changes whatever a caller passes.
- **What is read.** Nothing of Base while no version that counts it is in force or scheduled. From the moment 2.0.7 is
  scheduled (at the go), each step reads Base after the income index: every declared wallet's kind, the payments of the
  last 37 days (that day and the netting's 90 days are found by the blocks' own times, once a day, as Base's block time
  changed: 2 s a block, then 0.2 s by 2026-11, so a block count is never a time), the netting on Base and the USDG
  netting on Robinhood Chain for the payers on Base. Ahead it never holds the scores, so the index is caught up on the
  instant; in force, scores are held until it is complete, and with no Base node to read they are held. The published
  `index.base` says how it was read.
- **One busy window holds nothing but its own wallets.** Base is read only from a node that says it is chain 8453
  (`eth_chainId`, once a step: another chain is refused), and up to its `safe` block, never the unsafe head. Payments
  are found from logs alone, a few queries a window whatever it holds: the USDC transfers to the wallets (those of no
  value dropped), the `AuthorizationUsed` of their senders and the two proxies' settles in their blocks, paired in
  memory, with no transaction receipt read; a payment's time is the one Base's nodes give with each log. A window the
  node refuses as too large is asked again narrower, down to one block and one address, and what it still refuses waits
  on its own: its wallets' (or, for the netting, its payers') income waits, and the index goes on and is complete
  without it. A run that reads no window narrows the next one's. The day's two block searches by time never hold the
  index: yesterday's blocks serve until today's are found, a search cut short going on in the next run.

## Contract creators (2.0.8)

*Built 2026-12-07: weights `2.0.8` (`sdk/score-weights.v2.0.8.json`, `contractCreators`), a read of who deployed each
registry owner that is a contract, the rule that joins them, Priors' publisher's read, and tests, each rule a case that
fails without it. Published on the dev log (priors.trade/updates) on 2026-12-09, at the owner's go; the default from
2026-12-17 00:00 UTC, 8 days after that date ("Changing it"). 2.0.8 is 2.0.7 plus this rule. Only its weights are in
this repo: the read and the rule that apply them are not, so a score they touch can't be recomputed from this repo
alone (the engine here knows 2.0.0 to 2.0.5; with no payment on Base and no registry owner deployed directly by a key
in another cluster, 2.0.8 scores every agent as 2.0.5 does, but the version). Measured on the live record of
2026-12-09: no loan and no current line runs between the agents the rule joins, and no published score changes.*

Score v2 joins an agent's owner and the payment wallet it declared: the wallet signs to accept it, so both are one
party's. A registry owner can also be a contract (a desk, a vault, a treasury), and under every earlier version a
contract is a party of its own, whoever deployed it: a key that deploys a contract, makes it a root and stakes it can
back its own agents from it as someone else's risk once the root is 30 days old. Under 2.0.8:

- **Who joins.** A registry owner that is a contract joins the key that deployed it directly: a transaction that key
  signed, with no `to`, created it, so the contract sits at the address CREATE gives for that key and the transaction's
  nonce. That is checked on the transaction itself: its signer is recovered from its own signature, its hash must be the
  one found, and that address must be the contract's, so no node is trusted for who signed or what was created (a node
  that answers wrongly can hide a creation, never make one up). The transaction is found through the contract's
  constructor: OpenZeppelin Ownable's first `OwnershipTransferred` from the zero address, read on the contract's own
  address. A contract created through another contract (a factory: its transaction has a `to`), one whose first such
  event is in a later transaction, one with no such event and one that answers no `owner()` join nothing.
- **Only the key's own signature joins.** What a contract names as its owner (`owner()`, or the event's new owner) is
  never read for a link. A contract can name any address, without that address's consent, and a union built on it would
  let anyone join a stranger's cluster to anyone else's (Priors' own, say, so that the stranger's loans backed by the
  treasury stop counting). The deploy transaction is the key's own act. Pushing an agent onto someone's contract joins
  that agent to the contract's deployer, no more than pushing it onto the deployer's own address does under every
  version.
- **A deploy service links nobody.** A key that deployed registry owners in 5 or more otherwise separate clusters
  (`contractCreators.hubClusters`, counted on the clusters before these links) is a service, not one party: it joins
  none of them. The line cuts both ways: a key can deploy registry owners for 5 or more parties of its own to become a
  "service" and join none of them, and a service with 2 to 4 clients joins those clients to each other.
- **What joining does.** The same as any cluster: a loan or a line one side's root backs for the other side's agent is
  the agent's own money, and a payment between them is no income. A default stays with its own wallet. A creation never
  changes, so neither does the link, whatever the contract names as its owner later.
- **Fails closed.** Every registry owner must be read (a key, or a contract whose creation is read) before 2.0.8
  scores: until then the scores are held.
- **Unchanged.** Every number of 2.0.7. Under every other version the read is ignored, so no score of theirs changes.
- **What is read.** Nothing while no version that joins creators is in force or scheduled. From the moment 2.0.8 is
  scheduled, each step reads each registry owner's code, whether a contract answers `owner()` (one that does not has no
  Ownable constructor and is not scanned), each other contract's constructor events from block 0, and the creation
  transaction, checked on its own signature. Each answer is kept, and an address read as a key is read again now and
  then (an address can own an agent before code is deployed at it). Ahead the read never holds the scores, so it is done
  before the instant; in force, the scores are held until every registry owner is read.
- **Not seen.** A contract deployed through a factory, an account (Go mode's smart accounts, a Safe), a contract without
  OpenZeppelin's constructor event, a contract deployed from a key in no agent's cluster, and a key that made itself a
  "service": they join nothing. A root deployed from a fresh key is apart from that key's owner's other agents under
  every version.

## How x402 income is read

An x402 `exact` payment in USDG is an EIP-3009 `transferWithAuthorization`: the payer signs, a facilitator submits,
and USDG emits `AuthorizationUsed(payer, nonce)` followed by `Transfer(payer, payTo, amount)`. `sdk/x402-income.mjs`
reads those two events from the chain, so every facilitator counts, not only Priors'. Signed USDG payments are common
on Robinhood Chain (apps move large amounts this way), so the scan lists the authorizations first and then asks only
for the transfers from those payers to agent wallets; the transfer must be the log right after its authorization.

An x402 payment can also be settled through Permit2 (the `upto` scheme, and `exact` on a token without EIP-3009):
Permit2 moves the USDG, then the x402 proxy that called it emits `Settled()` or `SettledWithPermit()`
(`x402ExactPermit2Proxy` `0x402085…0001`, `x402UptoPermit2Proxy` `0x4020A4…0002`, the same address on every chain).
The scan lists those events too (four queries per window, one address and one topic each) and, only around them, the
transfers to agent wallets; the transfer must be the log right before the event. Both routes count the same way:
same wallets, same netting, same filters. An index read before this re-reads Permit2 alone over what it had read,
once, without holding scores back; the published `index.permit2Backfill` is `null` once it is done.

- **Whose income.** A payment counts for the agents that declared the paid wallet as their payment wallet in the
  ERC-8004 registry. The registry sets it to the owner at registration, clears it when the agent changes hands, and
  changes it only with the wallet's signature, so agents sent to someone's address can't take a share of its income.
  A wallet that can't be read holds the scores back until it is read: a declared wallet links clusters, so scores are
  never published without one.
- **Netted.** USDG that any wallet of the agent's cluster sent to a payer (before or after, whole chain) is taken off
  that payer's payments: money that goes back where it came from is not income.
- **No dust.** A payer counts once it has paid 1 USDG in the window. Below that it adds nothing and costs no scan.
- **New payers and new agents wait.** The index nets a payer once its payments there add up to 1 USDG; a new one's
  netting is read from the start of the chain, and until then its payments wait (they show nowhere, receipts
  included). A new agent's owner and declared wallet are read the same way, and until then the payments of every
  netted payer to any agent of its cluster wait, for as long as the cluster has a wallet still being read: a cluster
  that gains wallets faster than one read finishes holds them until its new wallets stop coming. A payer under 1 USDG
  is never netted, so nothing it would wait for is ever read: its payments show as receipts at once, and count toward
  nothing. The reads waiting to start are made together, one pass for the new payers and one for the new wallets, each
  taking only its own transfers and stopping its wait once its own part of the chain is read. A pass in progress goes
  first, all of them before a new wallet's past payments, 100,000 blocks a request (10,000 on a node that answers no
  more), and each step goes on from where the last one stopped. Scores keep publishing meanwhile, without the payments
  that wait.
- **Repaid from income.** A loan that counts (backed by someone else, repaid on time by the agent's own wallets, since
  its last change of hands) and was repaid while counted income arrived is marked repaid from income, in proportion.
  Income is weighted like the income component, capped at 20 USDG per payer per loan, and each payment is spent once.
  Only payers whose payments in the index add up to 1 USDG fund it: the index nets those alone, so what the agent's
  side sends a smaller payer is never read (GHSA-4x5r-f6w5-fhhc).
- **Kept for a year.** Payments are kept 365 days (less only if the index must shrink to fit its store); a loan's
  bonus comes from income inside that window. Income is read from pool v2's launch block on, which is when x402
  started on Robinhood Chain. Each published result names how its index was read (`index`: blocks, retention).
- **Not seen yet.** Gas funding in native ETH (no log), x402 batch settlement (payment channels,
  `x402BatchSettlement`), payments to a wallet the agent hasn't declared, and a payer funded through an intermediary
  wallet (v2.1, funding-source clusters).

## How people will try to game it, and what stops them

| attack | stopped by |
|---|---|
| flip hundreds of small loans | risk time counts USDG × days: 300 half-hour loans of 8 USDG earn under 10 points (flips of hundreds of USDG do add up, but that money is really at risk, and flips never make seasoned loans) |
| many tiny week-long loans | a seasoned loan counts by size: ten 1 USDG loans are worth 4 points, not 200 |
| back yourself | loans backed by your own owner count for nothing |
| put more of your own $PRIORS behind your agent's SeatVaultV5 line | 2.0.2's rule, kept in 2.0.3 (Priors' published scores from 2026-11-02 00:00 UTC): V5's roots count as the owner's own collateral, so its loans and its line build nothing, whatever the stake. 2.0.1 (published until then) would not catch it once V5's root is 30 days old, from 2026-11-10 15:06 UTC: a bigger stake opens a bigger line, and its loans count as someone else's risk (`scripts/test-score-v2-priors-stake.mjs`) |
| back yourself from a fresh second wallet, or buy an aged backer id | a backer counts only after 30 days on Priors, counted from when its current owner took the id (registry transfers); v2.1 adds funding-source clusters |
| pay yourself to fake income | payers in your cluster (owner, declared wallet, linked agents) are excluded; each payer is capped; unknown payers count half |
| fund a second wallet, then have it pay you | what your side sent that wallet directly is netted out of its payments; funding it through an intermediary is not caught yet (v2.1) |
| round-trip the same money | what goes straight back to the payer doesn't count; a round trip through a third wallet is v2.1 |
| send a defaulted agent to an honest owner | harmless: a default spreads only to the wallet that defaulted |
| push agents onto someone's address to dilute their income | only agents that declared the wallet share it, and a pushed agent's declaration is cleared by the registry |
| spam new tiny payers to stall the index | payers under 1 USDG are ignored, and new payers never hold other scores back |
| fund throwaway payers with under 1 USDG each, to mark a loan repaid from income | a payer under 1 USDG is never netted, and funds no loan (GHSA-4x5r-f6w5-fhhc) |
| buy a loan's bonus with one big payment | at most 20 USDG per payer per loan, unknown payers at half weight |
| sock-puppet payers funded elsewhere | per-payer cap; unknown payers at half weight; breadth only from payers of 1 USDG+; the income rung also needs a 30-day earned record; v2.1 funding-source clusters |
| claim someone else's payments | only the agent's owner and a wallet that signed to be its payment wallet count |
| climb fast | rungs need time: proven needs 14+ days of backed repayments, earned 30+ days since the first |
| buy an aged agent | a plain transfer restarts age, record and recourse. From 2.0.4 a sale on Priors' market keeps them (the owner's rule: a sold agent's score doesn't change): the sale is public, pays the market's fee in force, starts its 14-day hold, and needs no loan open and no default on either side; the buyer's own conduct counts from then on, and its default zeroes the agent |
| launder a plain transfer through the market (2.0.4): send the agent to a wallet, then sell it on, or sell it and pass it on | every hop between the owners must be a sale on Priors' market, seller to buyer in turn: a plain hop before or after a sale restarts the record. A sale on any other contract is a plain transfer |
| sell a zeroed agent to a fresh wallet to escape a default (2.0.4) | the market refuses a seller the pool marked; a sale whose seller, or whose payment wallet at the sale, was in default when it sold (a loan past its defaultable time, marked or not, or the declared wallet of such a loan's agent) carries nothing: the agent restarts as at a plain transfer |
| wash-sell to yourself (2.0.4) | adds nothing: a sale keeps the record as it was, and the seller's side is judged as it was the second before the sale (the payment wallet the agent declared at it stays in the seller's cluster, and a listed agent's listing is counted in), so the seller's loans are judged as before (a sale whose wallet is not read yet keeps nothing), and the income it was paid goes on counting as it did: its payers judged against that side (the seller and the list's wallets paying it are still paying themselves), netted against what that side sends back, a payment the new owner's wallet also gets counted once, the second wallet paying it after the sale counting nothing (it owns the agent then) and weighing before the sale what it weighed then (a payer's weight leaves out the agent it pays). The fee in force is spent; the score counts on no fee, which the market's timelock can lower |
| sell to yourself to count two wallets' income (2.0.4) | for the 30 days after a sale, payments to the wallet at the sale and to the one the new owner declares both count, where re-declaring alone would switch from one to the other. No new kind of payer on the wallet at the sale: its payers are judged against the seller's side as it was (the list's wallets included), and the new owner paying it counts nothing; each payer is capped at 20 USDG across both wallets and weighted, and income stays at 150 points at most; each sale pays the fee and starts its 14-day hold |
| rent an agent and bring its work in as your own agent's income (2.0.5) | pay to the renter's address made from the lease's start to 30 days after its date never counts, for any agent, whatever that address is declared as then or later: each payment is judged by its own time, never by today's declarations (`scripts/test-score-v2.mjs`) |
| rent your agent to a second wallet and pay yourself through the rent, or have the renter pay you (2.0.5) | rent moves through the lease contract by transfers the income index never reads, and what the lease's address pays out or takes in never counts; any payment between the owner's side and the renter's side in the window never counts either, in either direction. What the two sides pay each other before the lease and after its window counts as between any two parties |
| back the agent you rented out from the renter's root, or the renter's agent from yours (2.0.5) | a loan to an agent of one side backed by a root of the other, issued in the window, never counts as backed by someone else, nor does such a line held now; the two clusters are never joined, so neither side's default reaches the other |
| gift your root to a borrower's owner | makes them one party, so the borrower's backed record stops counting; it costs the gifted stake and is undone by moving the root away |
| repay late but eventually | late loans earn nothing and cost 10 points |
| keep the money a day past the due time (2.0.3's window) | the window adds nothing: held time stops at the due time, as the pool's does, so a loan repaid inside it earns what one repaid at the due second earns, and one more than 24 hours past it is late. The pool charges no more for that day, as it charges nothing in its grace (`scripts/test-score-v2-late-window.mjs`) |
| behave, then take a big line and vanish | one default = 0 for every agent of the wallet that defaulted (per wallet, not per person: an owner who keeps one agent per wallet loses only that one); rungs need time. Lines do not follow rungs yet: the treasury's raise and the seats read the v1 score and their own rules, and a line grows only when a backer vouches more |

## What the live record shows (2026-09-26)

Over the live record (income read from the chain): 133 agents, v2 max 5 (age only), **no agent above
rung 0**. Quick round-trip loans build nothing, by design; the record builds from loans backed by someone else, held
for real time. On income: one signed USDG payment has reached an agent's wallets since pool v2, and it is netted out
(the agent's side had sent that payer USDG). No agent earns x402 income yet; the first real client payments will be
the first income points.

Scores are computed by Priors from public data: the on-chain record and x402 payments on Robinhood Chain.

## Where to read it

Live since 2026-09-27:

- `GET https://priors.trade/api/score-v2` (every agent; `?agent=<id>` for one): recomputed at most every 10 minutes;
  a result older than an hour is not served. Free. While a newer weights version is scheduled, each answer also
  carries `upcoming: { version, from }`: that version, and the UTC instant from which published scores use it.
- The paid API (`api.priors.trade`, x402): `/v1/score/:id` adds `v2` with the breakdown.
- The hosted MCP (`mcp.priors.trade`) and the npm `@priors/mcp` (0.1.7 and later): `score_of` adds the v2 line.

When a v2 result is not available, each of them answers without it (`v2: null`) rather than failing.

## Changing it (future intervention)

- **Versioned.** The weights file carries a version. A change is a new weights file with its own version, a line in
  the changelog below, and an announcement on the dev log (priors.trade/updates) at least **7 days before** it becomes
  the default. Old versions stay in the repo, so any past score can be recomputed.
- **Pinned outputs.** Every published score names its version; apps can pin a version. The engine computes with
  the version it is given (`weightsFor` in `sdk/score-v2.mjs`: 2.0.0, 2.0.1, 2.0.2, 2.0.3, 2.0.4 or 2.0.5; 2.0.0 when
  none is given). Priors' published scores use 2.0.1, 2.0.3 from 2026-11-02 00:00 UTC (in place of 2.0.2 from
  2026-11-01), 2.0.4 from 2026-11-05 00:00 UTC, 2.0.5 from 2026-11-10 00:00 UTC, 2.0.7 from 2026-12-11 00:00 UTC, and
  2.0.8 from 2026-12-17 00:00 UTC: a score's version follows from its own timestamp.
- **Dated by its notice (2.0.5).** Weights that never count what a lease brings are refused, named directly or as the
  version scheduled next, while their `published` is null (no dev log notice yet), and for a snapshot timed less than 8
  days after the first second of that date (7 full days after a notice posted at its last second); a schedule set
  earlier than that is refused at once. 2.0.5 carries 2.0.4's rule, held to 2.0.4's own instant (2026-11-05 00:00 UTC)
  and notice. The notice was posted at the owner's go on 2026-11-02, before any lease shows in production: `published`
  in `sdk/score-weights.v2.0.5.json` is "2026-11-02", so Priors' scores use 2.0.5 from 2026-11-10 00:00 UTC, 8 days
  after that date.
- **Dated by a constant (2.0.7).** Weights that count x402 income on Base are refused before a fixed instant, named
  directly or as the version scheduled next, and so is a schedule to them set earlier: the scores are held. The instant
  was unset until the owner's go and is set at it, at least 8 days after the first second of the notice's date (7 full
  days after a notice posted at its last second). 2.0.7 carries 2.0.5's renting rule and 2.0.4's sale rule, held to
  their own notices. The notice was posted at the owner's go on 2026-12-03: `published` in
  `sdk/score-weights.v2.0.7.json` is "2026-12-03", and the instant is 2026-12-11 00:00 UTC, exactly 8 days after that
  date, so Priors' scores use 2.0.7 from then.
- **Dated by a constant (2.0.8).** Weights that join a contract to the key that deployed it are refused before a fixed
  instant, named directly or as the version scheduled next, and so is a schedule to them set earlier: the scores are
  held. The instant was unset until the owner's go and is set at it, at least 8 days after the first second of the
  notice's date (7 full days after a notice posted at its last second). 2.0.8 carries 2.0.7's Base rule, held to
  2.0.7's own notice and instant, and 2.0.5's renting rule, held to 2.0.8's notice. The notice was posted at the
  owner's go on 2026-12-09: `published` in `sdk/score-weights.v2.0.8.json` is "2026-12-09", and the instant is
  2026-12-17 00:00 UTC, exactly 8 days after that date, so Priors' scores use 2.0.8 from then.
- **No per-agent levers.** No per-agent overrides. Protecting the pool from a bad actor uses the existing on-chain tools
  (freeze, pause), which are public events.
- **The clusters list changes only by commit** (in Priors' own repository; it is not published, so a score it touches
  can't be rebuilt from public data alone). A link can only stop loans and payments from counting between the linked
  parties; it never adds points.

## Rollout

| phase | what | status |
|---|---|---|
| 1 | engine, weights, clusters, tests | **done** |
| 2 | show it: API (`/v1/score` adds `v2` with the breakdown), MCP `score_of` (hosted and npm), agent page (breakdown and rung; every agent shown the same way) | **live** 2026-09-27 (API, MCP); the agent page (breakdown and rung) is live too |
| 4 | income from any facilitator (USDG `AuthorizationUsed` events), declared payment wallets, netting, loans repaid from income | **built** (with phase 2) |
| 4a | x402 settled through Permit2 (the x402 proxies' `Settled()`) | **built** 2026-10-02 |
| 4b | v2.1: funding-source clusters (gas and first USDG), payer graph weights | after launch |
| 4c | 2.0.5: renting's rule (what a lease brings never counts: pay to the renter's address, the rent, payments and backing between the two sides, from the start to 30 days after the date) | **built** 2026-10-31; the default from 2026-11-10 00:00 UTC, 7 full days after its dev log notice (2026-11-02), before any lease shows in production |
| 5 | on chain: attest v2 scores to the ERC-8004 reputation registry with version and input hash; treasury rules read the rung from a signed attestation; stable components move into the next `ScoreLib` | after a month of data |

## Changelog

- **2.0.8** (built 2026-12-07; published on the dev log, priors.trade/updates, on 2026-12-09; the default from
  2026-12-17 00:00 UTC): 2.0.7 plus contract creators (`sdk/score-weights.v2.0.8.json`, `contractCreators`; rules in
  "Contract creators (2.0.8)"). A registry owner that is a contract a key deployed directly (the key signed its creation
  transaction, which has no `to` and at whose CREATE address the contract sits, checked on its own signature, found
  through the constructor's first OwnershipTransferred from the zero address) is in one cluster with that key: a loan
  or a line one side's root backs for the other side's agent is the agent's own money, and a payment between them is
  no income. What a contract names as its owner joins nothing. A key that deployed registry owners in 5 or more
  otherwise separate clusters joins none of them. No weight, rung or penalty number changes, and every other version
  ignores the read. Priors' publisher reads the creators only while 2.0.8 is in force or scheduled, holds the scores in
  force until every registry owner is read, and refuses 2.0.8 before 2026-12-17 00:00 UTC, 8 days after its dev log
  notice of 2026-12-09 ("Changing it").
- **2.0.7** (built 2026-11-23; published on the dev log, priors.trade/updates, on 2026-12-03; the default from
  2026-12-11 00:00 UTC): 2.0.5 plus income on Base (`sdk/score-weights.v2.0.7.json`, `baseIncome`; rules in "Income on
  Base (2.0.7)"). An x402 payment in USDC on Base (EIP-3009, or Permit2 by an x402 proxy) to an agent's declared payment
  wallet counts as one in USDG on Robinhood Chain does, when that wallet is an externally owned account on both chains;
  a payer is one payer across both chains; what the agent's side sent it is netted on both (USDC on Base from 90 days
  before); income on Base funds no loan's bonus. Since 2026-11-26 (before any notice): a payer on Base is netted one hop
  out (what the side sent a wallet that funded it before it paid), and one first funded within 7 days before its first
  payment there counts at a quarter of an unknown payer's weight, with no breadth slot (`baseIncome.freshPayer`). No
  weight, rung or penalty number changes; with no payment on Base every agent scores as under 2.0.5, and every other
  version leaves the Base items out. Priors' publisher reads Base only while 2.0.7 is in force or scheduled, holds the
  scores in force until its Base index is complete, and refuses 2.0.7 before 2026-12-11 00:00 UTC, 8 days after its dev
  log notice of 2026-12-03 ("Changing it").
- **inputs, 2026-11-05** (all versions): Priors' own payments are no one's income again, through the income-only side
  of Priors' clusters list ("Clusters"). From 2026-10-31, when part of that list moved so that a protocol root could
  back its agents as someone else's risk, a payment from that side to some of its agents counted. Backing, netting and
  the line verdicts are as they were, and no weight changes. On the live snapshot at block 106,761,549, under 2.0.4 and
  2.0.5 alike: one score changes, 30 to 25 (5.5 income points from one payer of that side), 12 agents each lose 0.1
  USDG of receipts with no score change, and no other score, rung or component moves.
- **2.0.5** (built 2026-10-31; published on the dev log, priors.trade/updates, on 2026-11-02; the default from
  2026-11-10 00:00 UTC): 2.0.4 plus renting's rule (`sdk/score-weights.v2.0.5.json`,
  `leases`; rules in "Renting (2.0.5)"). An agent rented out by the day on AgentLease keeps its owner's record, and the
  lease adds to no record: from each lease's start to 30 days after its date (after any days added), pay to the
  renter's address counts for no agent, whatever that address is declared as then or later; what the lease's own
  address pays out or takes in (the rent) never counts; and no payment between the owner's side and the renter's side
  counts, nor a loan to an agent of one side backed by a root of the other, nor such a line held now. Each payment and
  each loan is judged by its own time, for good, and no cluster is joined, so a default stays with its own wallet. No
  weight, rung or penalty number changes; with no lease every agent scores as under 2.0.4, and every earlier version
  ignores the leases, so past scores recompute as published (`scripts/test-score-v2.mjs`). Priors' publisher reads the
  lease index's windows, of Priors' lease alone and up to the scores' block, only while 2.0.5 is in force or scheduled,
  holds the scores in force until every lease is read, publishes no line verdict a lease changes, and refuses 2.0.5
  until 7 full days after its dev log notice ("Changing it").
- **2.0.4** (built 2026-10-27; published on the dev log, priors.trade/updates, on 2026-10-28; Priors' scores use it
  from 2026-11-05 00:00 UTC): 2.0.3 plus the record kept across a sale on Priors' agent market
  (`sdk/score-weights.v2.0.4.json`, `changeOfHands.keepAtMarketSale`; rules in "A sale on Priors' market (2.0.4)"), by
  the owner's rule that a sold agent's score doesn't change. A plain transfer still restarts age, record and recourse;
  so does a sale after or before a plain hop, a sale by a wallet in default (its seller, or the payment wallet the agent
  declared at it; a loan past its defaultable time, marked or not), and a sale whose wallet is not read yet. The
  payment wallet at the sale stays in the seller's cluster, and a listed agent's seller side is judged as it was the
  second before the sale. The income window carries too: for 30 days after the sale, payments to the wallet the agent
  declared at it count for the agent as they did, judged against the seller's side, never from the agent's owner after
  the sale, and the seller's loans keep the income bonus they earned; payments to the new owner's wallet count from the
  sale on; a payer's weight leaves out the agent it pays; so the score the second after the sale is the one the second
  before, income included, and its flags add `keptSale`. A default after the sale is the new owner's. Under 2.0.4 the
  attester posts its owner note, the paid API its flag and Go mode its note only when the score says the record
  restarted with this owner (`flags.ownershipChanged`, and not `keptSale`); the attester posts a plain note for a kept
  sale, and nothing for a change of owner while the scores' sales read (`sales`) is short. No weight, rung or penalty
  number changes, and with no sale every agent scores as under 2.0.3. Past sales count too: every sale on AgentMarket
  since it went live is read, so an agent sold there before 2026-11-05 gets its record back from that day when every
  change of owner in between was such a sale and no seller was in default. Announced 8 days before it becomes the
  default.
- **2.0.3** (built 2026-10-25; published on the dev log, priors.trade/updates, on 2026-10-25; Priors' scores use it
  from 2026-11-02 00:00 UTC, in place of 2.0.2 from 2026-11-01): 2.0.2 plus a 24-hour on-time window after a loan's due
  time (`sdk/score-weights.v2.0.3.json`, `penalties.lateAfterSeconds` 86400; `sdk/score-v2.mjs repaidLate`).
  CreditPoolV2 counts a repayment toward the record once the loan was held its `minScoreTerm` (7 days), held time
  capped at the term, and 2.0.0 to 2.0.2 count any repayment after the due time as late. So a 7-day loan, the shortest
  that counts, could be counted and on time only when repaid at its exact due second (public issue
  priors-agents/priors#16): repaid an hour after, it was late, earned nothing, cost 10 points and kept proven closed.
  Under 2.0.3 a repayment within 24 hours of the due time is on time; held time still stops at the due time, so the
  window earns nothing more than the due second would. And the Ethos lane's root (#8823, enrolled 2026-10-16) counts
  as a backer from day one, as the treasury does (`backers.dayOneRoots` "ethosRoot", the snapshot's
  `meta.ethosRootAgentId`; `dayOneRoots` in `sdk/score-v2-inputs.mjs`): it is Priors' own, but under 2.0.2 it is a
  fresh backer, so a loan on an Ethos line issued before 2026-11-15 would never count. A loan repaid inside the window
  also takes its share of the income bonus. No weight, rung or penalty number changes, and no score goes down: on the
  live snapshot of 2026-10-25 (block 97,262,509), 16 of 51,649 repayments move from late to on time, and 9 agents are
  left with no late repayment (#8811's among them); 5 repayments, 1 to 3 days past due, stay late. Every count of late
  repayments Priors shows beside a score uses the same window from the same instant: the board, the record by owner,
  the attestation's evidence (`evidenceIndex` in `sdk/attestation.mjs`, its `lateAfter`) and, through the snapshot's
  `meta.lateAfter` (86400 while the weights in force have the window), `/api/desks`, the paid API, Go mode's seats and
  the share card (`scripts/test-score-v2-late-window.mjs`). `priors-v2 borrow` defaults to 14 days (a backer that lends
  for less keeps its own limit) and explains a term of 7 days or less before it borrows (`sdk/priors-v2.mjs termNote`).
  Announced 7 days before it becomes the default, and before V5's roots are 30 days old.
- **2.0.2** (published 2026-10-23 on the dev log, priors.trade/updates; due as Priors' scores' version from 2026-11-01
  00:00 UTC, replaced before then by 2.0.3, which keeps its rule, from 2026-11-02): 2.0.1 plus SeatVaultV5's roots as the owner's own collateral (`sdk/score-weights.v2.0.2.json`,
  `backers.ownCollateralRoots` "seatVaultV5": `meta.seatVaultV5AgentId`, and `meta.seatVaultV5RetiredAgentId` when
  named). V5 sizes a line by the owner's own $PRIORS behind the agent and burns 75% of it on a default, so its loans are
  no risk someone else took, and a stake never changes a score. No weight changes. Under 2.0.1, V5's root (#8762,
  enrolled 2026-10-11) passes the 30-day backer rule on 2026-11-10 15:06 UTC; from then a bigger stake would raise the
  score (a $25 line's three loans score 111, a $50 line's 199; 24 for both under 2.0.2:
  `scripts/test-score-v2-priors-stake.mjs`). Inputs under 2.0.2 need the snapshot to name V5's root: without
  `meta.seatVaultV5AgentId` none are built (`ownCollateralRoots` in `sdk/score-v2-inputs.mjs` throws), so no score is
  published rather than one a stake moved. No score moves on the day: until V5's roots are 30 days old (the retired
  #8641 on 2026-11-08, #8762 on 2026-11-10), 2.0.1 and 2.0.2 give every agent the same score, so on 2026-11-01 only
  the published `version` changes. 2.0.0 stays the engine's default.
- **inputs, 2026-10-30, the transfers read** (all versions; the read behind private reports GHSA-6f8j and
  GHSA-4x5r-f6w5-fhhc): a new agent's registry transfers are read from its enrolment, since a transfer before it changes
  nothing (`transferRestart`; a backer's 30 days count from the later of its enrolment and its last transfer), in a scan
  of its own that goes before a longer one in progress (`updateBackerTenure`'s `starts` and `scans` in
  `sdk/x402-income.mjs`). An agent with v1 loans, or imported from v1, is still read from pool v2's launch. Before, a new
  agent waited for the scan in progress and was then read from pool v2's launch, so its first read could take many
  hours, and until it was done a change of hands after its enrolment went unseen. Under 2.0.4 a sold agent's transfers
  are read the same way, and the sales read asks for 10,000 blocks at a time within its own 5 s of each step. No weight
  changes. On the scores published at block 101,967,551, the first after it shipped, nothing changes: the two agents
  then waiting (#19900 and #19926) were read in that step, with no transfer after their enrolment.
- **inputs, 2026-10-30** (all versions): a payer under 1 USDG over the index, which the index never nets, no longer
  waits on a wallet of the paid agent's cluster still being read: its payments show as receipts at once (under the
  rule before, a cluster gaining wallets faster than one read finishes held every payment into it at every publish,
  0.10 USDG receipts included). A payer the index nets waits as before. No weight changes, and no score, rung or
  component moves: while a wallet is being read only `receiptsUsdg` and `receiptPayers` can differ, and with none being
  read nothing does (`scripts/test-x402-income.mjs`).
- **inputs, 2026-10-28** (all versions; private report GHSA-4x5r-f6w5-fhhc): an agent with no loan before its last
  registry transfer restarts at that transfer when it came after its enrolment, as one with v1 loans has since
  2026-10-01; a transfer before the enrolment, such as the mint, changes nothing, and an agent back with the owner whose
  v2 loans it holds keeps them (`transferRestart` in `sdk/score-v2-inputs.mjs`). Priors' publisher reads every scored
  agent's transfers, not only the roots' and those of the agents with v1 loans, and a new agent waits for a read in
  progress instead of restarting it; under 2.0.4 it reads every sold agent's transfers too (`plainTransferAt`), or a
  loanless agent sold on the market would restart at its sale. And only payers whose payments in the index add up to
  1 USDG fund a loan repaid from income: the index nets those alone. No weight changes. On the scores published at
  block 100,277,645 one flag changes and no score: #7617 (no loan, transferred after its enrolment) shows
  `ownershipChanged`, its score 0 before and after; under 2.0.3 and 2.0.4 one loan's income share goes from 0.012 to
  0.009 (#8811's: 0.03 USDG from a payer of 0.03 USDG in all), below the precision of any published figure.
- **inputs, 2026-10-14** (all versions): treasury v5's root (`meta.treasuryV5AgentId`, where an agent moves for its
  $25 raise) backs from day one, as the treasury does: a moved line's loans stay someone else's risk.
- **inputs, 2026-10-04** (all versions): a loan repaid through AutoRepay (Autopay) is read from AutoRepay's own
  `AutoRepaid` log, which names who paid: the agent's wallet, its owner, or both, each of which must be the agent's own
  for the loan to count as repaid from income (`readRepayers` in `sdk/x402-income.mjs`, `repaidByOwn` in
  `sdk/score-v2-inputs.mjs`). Without it the payer was AutoRepay itself, never the agent's own.
- **inputs, 2026-10-02** (all versions): x402 payments settled through Permit2 count as income, read from the x402
  proxies' `Settled()`/`SettledWithPermit()` and the USDG transfer right before; until now only EIP-3009 payments
  were read. No published score changes: a full index read with it from pool v2's deploy block to block 78,018,367
  found no Permit2 payment to an agent's declared wallet (992 USDG settles went through Permit2 on Robinhood Chain
  since v1's deploy, none to an agent's wallet).
- **inputs, 2026-10-01** (all versions): a change of hands after an agent's v1 loans restarts its record too, read
  from the identity registry's transfers (`ownerSince` in `buildInputs`), since v1 loans carry no owner; a transfer
  before every v1 loan (the mint) changes nothing, and an agent with no v1 loan is read from its v2 loans as before.
  Found by our own audit of the public repo; no agent is known to have changed hands after its v1 history.
- **inputs, 2026-09-29** (all versions): a backer's 30 days count from when its current owner took the id, read
  from the identity registry's transfers, not from its enrolment: a bought aged id is a new backer (private report
  GHSA-6f8j). No published score changed: no backer id had changed hands after enrolling.
- **2.0.1** (2026-09-28): a loan backed by the stock vault's root (`meta.stockVaultAgentId`) counts as the borrower's
  own money, since its own tokens stand behind it, not as someone else's risk (`sdk/score-weights.v2.0.1.json`,
  `backers.ownCollateralRoots`; found by the stocks readiness review of 2026-09-28). No weight changes. A
  self-collateralised agent at day 30 scores 29 under it, 519 under 2.0.0. 2.0.0 stays the engine's default (the
  version `weightsFor` returns when none is named) until 2.0.1 is announced on the dev log (priors.trade/updates), 7
  days ahead. While the stock vault is live, Priors publishes v2 scores under 2.0.1 only: 2.0.0 scores (or any score
  while the vault's agent is unknown) are withheld rather than published inflated.
- **2.0.0** (2026-09-26): first version, never published before the audit fixes were folded in: seasoned loans
  weighted by size; backers need 30 days on Priors (or are the protocol's treasury or seat vault) and unknown ones
  fail closed; v1 backers from `FeeSplit`; rungs 2 and 3 need 14 and 30 days; dust payers add no breadth; income
  shared across an owner's agents; a default zeroes the owner's other agents; a change of hands is read from the
  loans' owner and drops recourse; age from the first loan; inputs validated, `now` required, risk time summed as an
  integer. Then x402 income from the chain, whoever settled it; clusters joined through declared payment wallets;
  money sent back to a payer netted out; loans repaid from income earn up to 25% more risk time; unreadable loans
  and ownerless agents fail closed. Then the income audit: a default spreads only to the wallet that defaulted
  (never to whoever is sent the NFT); income matched on declared wallets only; the earned rung judged on the record
  without income; the loan bonus weighted, capped per payer and spent only on loans that count; payers under 1 USDG
  ignored; new payers and wallets backfilled on their own; a failed wallet read keeps the wallet known before; hard
  time limits; stale scores not served.
