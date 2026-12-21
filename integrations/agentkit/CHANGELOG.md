# Changelog

## 0.4.1 (2026-12-21)

A security fix (GHSA-5w75-6jf2-8mxw, reported by @whalerony): `pay_x402_with_priors_credit` sends a payment it kept for
a purchase again only within the `maxPrice` and `checkPayee` of the call that sends it (0.2.3 to 0.4.0 are affected;
below). It should be upgraded. It depends on `@priors/x402` 0.10.0, as 0.4.0 did. 0.4.0 is deprecated for it.

- **A payment kept for a purchase is sent again only within the terms of the call that sends it** (a security fix;
  0.2.3 and later are affected for `maxPrice`, 0.4.0 for `checkPayee`). `pay_x402_with_priors_credit` sends a payment it
  signed for a purchase and has not seen settled again, rather than sign a second one, and did so before anything else,
  with no check of the call that sends it. A payment signed and kept but never sent (its request lost before it reached
  the seller) reached the seller for the first time through a later call for the same purchase whose `maxPrice` is below
  it (a 1.00 USDG payment through a call at 0.10), or whose `checkPayee` refuses its payee. It is now held to that
  call's `maxPrice` and, with `checkPayee`, to the payee's Priors record read first, as a payment the call signs is.
  Outside them nothing is sent, the payment stays kept until it expires, and the answer says why; a call within them
  sends that same payment, never a new one. Two cases in `test/provider.test.cjs`.

## 0.4.0 (2026-12-15)

No security fix. One option, off by default: `checkPayee` (below). It depends on `@priors/x402` 0.10.0 (it depended on
0.8.8).

- **`checkPayee` on `pay_x402_with_priors_credit`** (default false; growth loop batch 29's DP). With `checkPayee: true`,
  the action reads the seller's Priors record before anything is read, borrowed or signed, through `@priors/x402`
  0.10.0's `priorsCheck`, and pays nothing to an address tied to an agent that defaulted, nor when the record cannot be
  read, saying so. An address with no record is paid. It sends the payee's address to priors.trade, which is why it is
  off by default. Without it, the action's own code is 0.3.2's; the dependency's changes since 0.8.8 are in
  `@priors/x402`'s CHANGELOG.

## 0.3.2 (2026-12-14)

Security fixes from the private reports of 2026-12-12 by @Miielp1 (GHSA-vrgp-g65h-3653, filed twice:
GHSA-vph6-fqpj-xxm3) and @kabla1696-ctrl (GHSA-pqx2-xvrv-vfwp), and of 2026-12-14 by @roicha890 (GHSA-vqrh-64h6-63x6);
0.2.0 to 0.3.1 are affected by both:

- **Auto-borrow's `perDay` holds across the agents in `agents`, from any provider object.** The provider's own count of
  what it borrowed today was the only count across agents, and a second provider object of the wallet starts it at 0,
  as a restart does, while the pool's day held each agent's own loans only. So two provider objects of one wallet in
  one process, each borrowing for another listed agent, borrowed `perDay` each (5 + 5 against a `perDay` of 5), with
  no restart: the residual 0.2.5's README stated for a restart, reached without one. Before a borrow under `autoBorrow`
  (auto-borrow's, and `borrow_from_priors`'s while `autoBorrow` is set), the pool's loans since 00:00 UTC of every
  agent in `agents` now count, with this process's own borrows for any of them that the chain has not mined yet, so
  neither a restart nor another provider object starts the day again across the agents. A borrow another process
  sent, or this one before a restart, and not mined yet is still not seen. The README says what the day counts.
- **The Autopay check counts what the owner plan pulls from the wallet.** AutoRepay pulls a loan from its owner under
  the owner plan through the same USDG approval the wallet plans pull through, and the check counted the wallet plans
  only: a wallet that is one listed agent's declared wallet and another's owner, with that owner plan on, auto-borrowed
  for the first on an approval its owner plan already needed (6 USDG approved, 5.05 pulled for the owned agent's loan,
  and a new loan of 5.01 sent). The check now also counts a listed agent's loan this wallet owns when its owner plan
  pulls it (on, the loan marked in the plan's epoch or before, its due within the plan's limit, before its close), as
  `@priors/x402` 0.9.0's `autopayReserve` does. List an agent you own with an owner plan in `agents` for it to count.

## 0.3.1 (2026-12-03)

Security fix from the private report of 2026-12-03 by @animus3d (GHSA-cfm7-32fv-f286; 0.2.5 to 0.3.0 are affected):

- **Auto-borrow's `perDay` adds this process's own borrows not mined yet to the pool's day.** Before a borrow under
  `autoBorrow` (auto-borrow's, and `borrow_from_priors`'s while `autoBorrow` is set), the day was held twice, apart: the
  provider's own count, which a restart or another provider object starts at 0, and what the pool lent the agent since
  00:00 UTC (0.2.5). A borrow of this process whose answer was lost and which the chain had not mined yet was in the
  first and not the second, so after a restart the pool's earlier loans of the day and that borrow together could pass
  `perDay`, by that borrow (at most `perCall` each). This process's borrows under `autoBorrow` are now kept per wallet
  for every provider object, from right before each is sent until the chain shows it mined or reverted, and the pool's
  check adds those of the agent it does not show yet; one whose sending failed, or whose receipt cannot be read, counts
  in the day it was sent and the next. A borrow another process sent, or this one before a restart, and not mined yet
  is still not seen. The README says what the day counts.

## 0.3.0 (2026-12-01)

Security fixes from the private reports of 2026-11-17 to 2026-11-29 (GHSA-jgxm-2r33-h9hf, GHSA-hwr4-6gh2-4vhx,
GHSA-75gx-pg9h-r2pv, GHSA-m962-g569-h464, GHSA-v2qx-gg34-mhq3, GHSA-hh99-f5fg-rhmh, GHSA-mhvh-7643-3xxw). 0.2.5 and
earlier should be upgraded. One of them changes `autoBorrow`, so this is a minor version: read the migration note first.

**Migrating from 0.2.x.** With `autoBorrow` set, add `agents: [<your agent id>]` to it, listing every agent whose loans
the wallet's Autopay repays. Without `agents`, 0.3.0 auto-borrows nothing, and `borrow_from_priors` refuses while
`autoBorrow` is set; each answer says why and nothing is borrowed, so an app that was not changed keeps running. A list
that is not a list of agent ids (an empty one too) throws when the provider is built. Without `autoBorrow`, nothing
changes for the caller. The package now depends on `undici` 6.29.1.

- **`borrow_from_priors` is held to `autoBorrow`'s limits** (GHSA-jgxm-2r33-h9hf, reported by @Endangdanngz; also
  GHSA-hwr4-6gh2-4vhx, @Nsptra1, and GHSA-3w98-q42x-pjxm, @pismol). With `autoBorrow` set, the model's own borrow was
  sent with no check of `perCall`, `perDay` or Autopay: only `pay_x402_with_priors_credit`'s borrow was held to them, so
  a model could take the agent's whole line into the wallet, then pay it out through the pay action within `maxPrice`.
  Whenever `autoBorrow` is set, `borrow_from_priors` is now held to the same limits and checks: at most `perCall` a
  call, counted in `perDay` on the pay action's own count (a manual borrow uses up the day's room, and the pool's record
  of the agent's loans today counts too), and only while Autopay covers the loan. Its term is still the `days` the model
  names. Without `autoBorrow` it borrows as before. 0.2.0 to 0.2.5 are affected.
- **A repay or its approval whose answer is lost is named with its transaction** (GHSA-75gx-pg9h-r2pv, reported by
  @Endangdanngz). `repay_priors_loan` answered a receipt that never came with a bare error ("Error repaying loan #N:
  Error: timeout exceeded"), no transaction, when the approval or the repay may have gone through. As the borrow's
  answer does since 0.2.4 (RT-5), it now names the transaction: the repay as one that may have repaid the loan, the
  approval as one that may have gone through, the repay then not sent. 0.2.5 and earlier are affected.
- **One record per wallet for every provider object of the process** (GHSA-m962-g569-h464, reported by @baubaup). The
  record of a signed payment that may still settle, and the queue of a wallet's money calls, belonged to each provider
  object, so with two objects for one wallet (two AgentKit instances on one wallet provider, or two providers in one) a
  purchase whose paid answer was lost was signed again through the other, and both authorizations stayed valid until
  their `validBefore`. Both are now kept per wallet for the whole process, as the README says: a call for the same
  purchase from any provider object sends that payment again, and a wallet's money calls run one at a time across them.
  A restart still forgets the record (the residual of 0.2.3). 0.2.3 to 0.2.5 are affected.
- **Breaking for auto-borrow: `autoBorrow.agents`** (GHSA-v2qx-gg34-mhq3, reported by @baubaup). AutoRepay pays every
  agent's plan on a wallet from that wallet's one USDG approval, and the Autopay check added up the open loans of the
  agent it borrowed for only, so a wallet acting for two agents could auto-borrow for the second past what that approval
  can repay. `autoBorrow` now takes `agents`, the agents whose loans the wallet's Autopay repays: the check counts the
  open loans of every listed agent whose plan the wallet holds, and auto-borrow (and `borrow_from_priors` under
  `autoBorrow`) borrows only for a listed agent. Without `agents`, nothing is auto-borrowed: add `agents: [<your agent
  id>]` when upgrading. 0.2.0 to 0.2.5 are affected.
- **The host check holds when fetch connects** (GHSA-hh99-f5fg-rhmh, reported by @scarlettpierce74).
  `pay_x402_with_priors_credit` refused a private host when it checked the name, and fetch resolved the name again when
  it connected, so a DNS answer that turned private in between was fetched. The provider's own fetch (undici, a new
  dependency, `6.29.1` as `@priors/mcp`'s) now checks the addresses every connection resolves, and refuses a private one
  before any byte is sent. A `fetchImpl` you pass is used as it is. 0.2.2 to 0.2.5 are affected.
- **SeatVaultV5's rules before a borrow** (GHSA-mhvh-7643-3xxw, reported by @scarlettpierce74). On a line backed by
  SeatVaultV5, which lends for at most 10 days and to a key other than the agent's owner only from 24 hours after it
  recorded that key, every borrow was sent as on any line and reverted on chain (or stopped at the gas estimate):
  auto-borrow always asked 14 days, from a key V5 never recorded. Now, as `@priors/x402` does, auto-borrow borrows for
  10 days on such a line, a `borrow_from_priors` over 10 days is refused before anything is sent, the line is refreshed
  before the borrow (V5 raises the pool's vouch only then), and a key V5 has not recorded is recorded (`noteDelegate`)
  and borrows nothing yet, the answer saying from when it can. 0.2.0 to 0.2.5 are affected.

## 0.2.5 (2026-11-10)

Security fix from the private report of 2026-11-08 by @bunba99 (GHSA-j679-rc5w-mj9h; 0.2.0 to 0.2.4 are affected):

- **Auto-borrow's `perDay` holds across a restart.** The day's count was kept in the provider's memory only, as the
  README and the refusal said ("in the process"), so a restart (a deploy, a crash) started the UTC day again and
  auto-borrow could take a whole `perDay` more. Before an auto-borrow is sent, what the pool lent the agent since
  00:00 UTC (every loan of the agent, whoever took it) now counts against `perDay` beside the process's own count; if
  those loans cannot be read, nothing is borrowed.

## 0.2.4 (2026-11-05)

Security fixes from the private reports of 2026-11-04 by @sonson0910 (GHSA-87h5-q328-gmx4, GHSA-mc89-r73h-33vv;
0.2.3 is affected, and 0.1.0 to 0.2.2 by the parts they share):

- **A paid answer whose body breaks off is reported as paid.** `pay_x402_with_priors_credit` forgot the payment on a
  2xx, as it should, then read the body unguarded: a body that failed mid-read (a reset, or the request's own 60 s time
  bound firing during a long answer, such as a streamed completion) answered "Error paying ...", with nothing said of
  the payment, so a call again signed a second one. It now answers "Paid ...", says the body could not be read
  completely and that calling again for this purchase pays again (`@priors/mcp`'s `pay_url` answer). A non-2xx whose body
  breaks off still says the payment was signed and sent, and not to call again before it expires. Bodies are read at
  most 256 KB (`@priors/x402`'s `readCapped`).
- **One money call per wallet at a time.** Calls ran one at a time per purchase only: two purchases at once on a short
  wallet each read the balance short and each borrowed, and both passed auto-borrow's Autopay check on an approval that
  covers one loan. `pay_x402_with_priors_credit`, `borrow_from_priors` and `repay_priors_loan` of one wallet now run one
  after the other, as `@priors/x402`'s payer queues its payments (GHSA-482p). The probe has 60 s to answer, so a seller
  that never answers cannot hold the wallet's other calls.
- **A borrow sent whose answer is lost is said, with its transaction.** A receipt that never came after the borrow was
  sent answered a bare error with no trace of it, and a call again could borrow again; the answer now names the
  transaction, says it may have opened a loan and to check it before calling again, and nothing is signed after it.
- **Auto-borrow's day room comes back when no loan was opened**: when the borrow stops at the controller check
  (refused, or its read failing; the room was taken as "sending" before that check), and when it is mined and reverts.
  A borrow sent and not answered stays counted.
- **Auto-borrow's term is the owner's 14 days**, whatever `days` the model names (it set the term of an auto-borrow), at
  most the pool's longest. `autoBorrow`'s `perCall` and `perDay` are read exactly: more than 6 decimals is refused when
  the provider is built, never rounded.
- Depends on `@priors/x402` 0.8.8.

## 0.2.3 (2026-11-04)

Security fix from the private report of 2026-11-04 by @mr-hrydarie (GHSA-pr4v-mc2c-995x; published versions 0.1.0 to
0.2.2 are affected):

- `pay_x402_with_priors_credit` signs one payment per purchase. It paid through `@x402/fetch`'s
  `wrapFetchWithPayment` with nothing kept of the payment it signed, so a second call for the same purchase after an
  answer that was lost (a dropped connection, HTTP 500, a 402 on the paid round) signed a second authorization while the
  seller still held the first, and both could settle. It now pays with `@priors/x402`'s payer pieces: the payment is
  kept, per wallet and purchase (`purchaseKey`: the method, the URL as the seller reads it, the body), before it is
  sent, and while it may still settle a call for that purchase sends that same payment again (`resend`), never a new
  one, and borrows nothing more. Calls for one purchase run one after the other.
- Only a 2xx answer is reported as paid (an HTTP 500 was answered "Paid"); any other answer says the payment was signed
  and sent, until when the seller may still settle it, and not to call again before then.
- The authorization is valid at most 600 s, whatever `maxTimeoutSeconds` the seller names (it was the seller's value).
- It pays again on a fresh install: `@x402/core` 2.23.0 and later refuse every asset they do not list by default, USDG on
  Robinhood Chain among them, so 0.1.0 to 0.2.2 with the `@x402/*` npm installs today signed nothing. The client is
  `@priors/x402`'s `createUsdgClient` (USDG on Robinhood Chain, at most the probed price).
- The requirement is picked as `@priors/x402`'s payer picks it (exact, EIP-3009, on USDG's own EIP-712 domain), and x402
  is asked whether it signs it before anything is borrowed.
- Depends on `@priors/x402` 0.8.6 and `@x402/fetch` ^2.29.0 (no longer `@x402/evm` directly); Node 20 or later.

Kept in the process's memory, as `@priors/x402`'s `createPayer` keeps it: a restart while a payment may still settle
(at most 600 s) forgets it, and a call for the same purchase after the restart signs again.

## 0.2.2 (2026-11-03)

Security fixes from the private reports of 2026-10-31 (published versions 0.1.0 to 0.2.1 are affected):

- `repay_priors_loan` and `borrow_from_priors` (and the borrow `pay_x402_with_priors_credit` makes) act only for an
  agent this wallet controls at the pool and owns or is the declared ERC-8004 wallet of; `repay_priors_loan` pays only
  a loan its current owner took, and takes an optional `agentId` it checks the loan against (GHSA-62m7, GHSA-fg53,
  GHSA-2943).
- `pay_x402_with_priors_credit` signs only the requirement it probed (same `payTo`, same amount), pays public https
  hosts only and follows no redirect, reads `maxPrice` and `maxBorrow` exactly (more than 6 decimals is refused), keeps
  a loan taken for the gap in its answer when the payment then fails, and does not report a payment the seller answered
  402 as paid.
- The seller's body is returned inside `@priors/mcp`'s data fence (`src/fence.js`, a byte-for-byte copy of the
  repository's `sdk/fence.mjs`), its settlement header only as a transaction hash; an agent's name from Priors' API as
  one fenced line.
- A transaction whose receipt says it reverted is reported as reverted, never as done.

From the private reports of 2026-11-01 and 2026-11-02 (0.2.0 and 0.2.1 are affected):

- `autoBorrow` never borrows on a wallet plan of an agent whose declared wallet is its owner's own address: AutoRepayV2
  repays that address under the owner's plan only, so such a plan covers no loan (GHSA-65qg).
- An auto-borrow that stops before its transaction is sent, a read failing as well as a refusal, gives its room back to
  the day's limit; one whose sending began stays counted (GHSA-q4cg).
