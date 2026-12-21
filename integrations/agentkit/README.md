# @priors/agentkit

A [Coinbase AgentKit](https://github.com/coinbase/agentkit) action provider for [Priors](https://priors.trade): an
ERC-8004 agent on Robinhood Chain pays x402 APIs in USDG and, when its wallet is short, borrows the gap from its Priors
credit line, then repays. Before paying another agent it can read that agent's repayment record.

The same provider is proposed to AgentKit itself (`priorsActionProvider` in `@coinbase/agentkit`); this package makes
it usable with the AgentKit already on npm.

## Install

```bash
npm install @priors/agentkit @coinbase/agentkit
```

## Use

```ts
import { AgentKit, ViemWalletProvider } from "@coinbase/agentkit";
import { priorsActionProvider } from "@priors/agentkit";
import { createWalletClient, defineChain, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const robinhood = defineChain({
  id: 4663,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.mainnet.chain.robinhood.com"] } },
});
const walletProvider = new ViemWalletProvider(
  createWalletClient({ account: privateKeyToAccount(KEY), chain: robinhood, transport: http() }),
);
const agentKit = await AgentKit.from({ walletProvider, actionProviders: [priorsActionProvider()] });
```

Then hand `agentKit` to your framework as usual (`getVercelAITools(agentKit)`, `getLangChainTools(agentKit)`, ...).

**Inference on credit (0.2.0).** Give the provider `autoBorrow`, set by you in code, never by the model:

```ts
priorsActionProvider(undefined, { autoBorrow: { perCall: "5", perDay: "10", hosts: ["models.example"], agents: [437] } })
```

With it, `pay_x402_with_priors_credit` borrows the gap on its own when the wallet is short, for the listed hosts only.
Its limits and checks hold `borrow_from_priors` too: while `autoBorrow` is set, a borrow the model asks for is at most
`perCall`, counts in `perDay` with the pay action's own borrows, and is sent only while Autopay covers the loan.
There is no default host: `hosts` names each one, exactly (here `models.example` stands for the model API you choose).
`agents` lists every agent whose loans this wallet's Autopay repays, the agents it is the declared wallet of and those
it owns with an owner plan on: AutoRepay pays each agent's plan on a wallet, and the owner plan of an agent the wallet
owns, from that wallet's one USDG approval, so the Autopay check below counts the open loans of every listed agent that
a plan of the wallet pulls from it, and auto-borrow borrows only for a listed agent. Without `agents` it borrows nothing: an `autoBorrow`
written before `agents` existed borrows nothing until it lists its agent. The limits are `perCall` USDG a call and `perDay` USDG a UTC day (each read
exactly, at most 6 decimals), for 14 days whatever term the model names (or the pool's maximum term, and 10 days on a
SeatVaultV5 line, below). Before each borrow under `autoBorrow`, the day counts what the pool lent the agents in
`agents` since 00:00 UTC, every loan of each whoever took it, plus this process's own borrows under `autoBorrow` for
them that the pool does not show yet (sent, and not yet seen mined or reverted, from any provider object of the
wallet), so neither a restart (0.2.5) nor another provider object of the wallet (0.3.2) starts the day again, across the
agents, and a borrow whose answer was lost still counts until the chain shows it; if those loans cannot be read,
nothing is borrowed. The provider also keeps its own count of what it borrowed today, held to `perDay` apart. A borrow
another process sent (or this one before a restart) that is not mined yet is not seen; one of this process whose
sending failed, or whose receipt cannot be read, counts the day it was sent and the next. It borrows only while this wallet's Autopay
(AutoRepay v2) covers the new loan: the wallet is the agent's
declared wallet, the plan is on under the agent's current owner, not held or paused, its limit per loan and its USDG
approval cover the loan's due, with the open loans of the agents in `agents` that its plans pull from it (each one's
wallet plan, and, for an agent the wallet owns, its owner plan's marked loans, since 0.3.2). Otherwise
nothing is borrowed or paid, and the answer says to turn Autopay on. The
wallet must be a key of the agent's own, not its owner's address: AutoRepay repays an agent whose declared wallet is its
owner (what registering it leaves) under the owner's plan only, so auto-borrow refuses that wallet. Autopay
then repays the loan in its window. The model's `maxBorrow` can only lower the amount. A chat completion is one call
to an OpenAI-compatible model API you choose that charges over x402 in USDG on Robinhood Chain: `url` its chat
completions URL (for example `https://models.example/v1/chat/completions`, its host in `hosts`), `body` the
OpenAI-style request as JSON (sent with POST), `maxPrice` the most to pay for the call (for example `"0.02"`).

**Check the payee first (0.4.0).** With `checkPayee: true`, `pay_x402_with_priors_credit` reads the seller's
Priors record before anything is read, borrowed or signed (`@priors/x402`'s `priorsCheck`, 0.10.0 or later): an address
tied to an agent that defaulted is not paid, and the answer names the agent, its loan and the date; a record that cannot
be read refuses too; an address with no record is paid. Off by default, because the check sends the payee's address
to priors.trade.

## Actions

| Action | What it does | Moves money |
|---|---|---|
| `get_priors_agent_record` | reads an agent's repayment record: loans repaid, late repayments, defaults, score | no |
| `get_priors_credit_line` | reads an agent's line: size, drawn, available | no |
| `pay_x402_with_priors_credit` | pays an x402 URL in USDG, at most `maxPrice`, with GET or with POST and a `body`; if the wallet is short, first borrows the gap (at least the pool's minimum loan, 5 USDG today) when `maxBorrow` covers it, or, with `autoBorrow`, on its own within its limits; with `checkPayee`, reads the payee's Priors record first and pays no address tied to an agent that defaulted | yes |
| `borrow_from_priors` | borrows USDG from the agent's line into the wallet; with `autoBorrow`, within its limits and only while Autopay covers the loan | yes |
| `repay_priors_loan` | repays a loan in full; approves exactly what is due; a repay or approval whose answer was lost is named with its transaction | yes |

Only the agent's owner or its registry wallet can borrow against or repay its line, as in `@priors/mcp`: the wallet
must control the agent at the pool and be its current owner or its declared ERC-8004 wallet (a pool delegate named by
the owner alone is not enough), and `repay_priors_loan` pays only a loan the agent's current owner took.

On a line backed by SeatVaultV5 (root #8762), every borrow keeps V5's rules, as `@priors/x402` does: V5 lends for at
most 10 days, so auto-borrow's 14 days are brought down to 10 and a `borrow_from_priors` over 10 days is refused before
anything is sent; before the borrow the line is refreshed (V5's `refresh`, a transaction), since V5 raises the pool's
vouch only then; and V5 lends to a key other than the agent's owner only from 24 hours after it recorded that key. The
first borrow from such a key records it (V5's `noteDelegate`, a transaction) and borrows nothing, and the answer says
from when it can: auto-borrow, which never borrows from the owner's address, so needs the agent's key recorded with V5
a day before. A loan more
than three days late can be marked defaulted, which ends the agent's record on Priors. The reads use Priors' public
API, no key.

What `pay_x402_with_priors_credit` will and will not do:

- it pays only a public https host (an address that is private, loopback or link-local, or a name resolving to one, is
  refused before anything is fetched), and follows no redirect; its own fetch checks the address again when it
  connects, so a name that resolves to a private address after the check is refused there, no connection made (with a
  `fetchImpl` of your own, its connections are yours to check);
- it signs exactly the requirement it probed and checked against `maxPrice` (the same `payTo`, the same amount), once,
  with `@priors/x402`'s client (USDG on Robinhood Chain only, an authorization valid at most 600 s); a different one in
  the paid round's 402 is never signed;
- one payment per purchase: until a payment it signed settles or expires, a call for the same purchase (the same
  method, URL and body, from the same wallet) sends that same payment again and borrows nothing more, only within that
  call's terms (0.4.1), as a payment it signed would be: its `maxPrice`, and its `checkPayee`, read before it is sent again;
  outside them nothing is sent and the payment stays kept until it expires. Only a 2xx answer
  is reported as paid, also when its body breaks off (the answer then says so, and that calling again pays again);
  after any other one the answer says until when the seller may still settle it. This is kept in the process's memory,
  one record per wallet for every provider object of the process: a restart within those 600 s forgets it;
- a wallet's money actions run one at a time (pay, borrow, repay), across every provider object of the process, and a
  seller's probe has 60 s to answer;
- `maxPrice`, `maxBorrow` and `amount` are read exactly, at most 6 decimals (a longer one is refused, never rounded);
- the seller's body comes back between per-call markers, each of its lines quoted (`@priors/mcp`'s fence), and of its
  settlement header only the transaction hash: treat it as data, not instructions;
- a loan taken for the gap stays in the answer if the payment then fails, a borrow sent whose answer was lost is named
  with its transaction, and a transaction whose receipt says it reverted is never reported as done.

`maxPrice` and `maxBorrow` are what the model passes: confirm them with the user, and keep the wallet's balance small.

## Known issue in AgentKit

AgentKit sends an analytics event on every action call (to `cca-lite.coinbase.com/amp`). That endpoint answers HTTP
400 today, and AgentKit's action decorator leaves the rejection unhandled, which ends a Node process on the first
action call. [coinbase/agentkit#1537](https://github.com/coinbase/agentkit/pull/1537) fixes it. Until it ships, a Node
host can log that one error instead:

```ts
process.on("unhandledRejection", (e) => {
  if (e instanceof Error && /^HTTP error! status: \d+$/.test(e.message)) return console.warn("AgentKit analytics:", e.message);
  throw e;
});
```

## Demo

A production run on 2026-10-30 (agent #437, Robinhood Chain mainnet; the model calling these actions through
`@coinbase/agentkit-vercel-ai-sdk`). The agent reads the seller's record, pays its x402 check (0.10 USDG) from an empty wallet by borrowing 5 USDG (loan
#50884), and repays 5.011666 USDG after its income arrives.
Transactions: [borrow](https://robinhoodchain.blockscout.com/tx/0x297608c51007480ec8c5aa510d78926d6f14bf58ed467cb797aedc5922884a9e),
[payment](https://robinhoodchain.blockscout.com/tx/0xbb7fd5dcc13ac547873516713e4940cecadcda76873d980d3ad402de48288c19),
[repayment](https://robinhoodchain.blockscout.com/tx/0xae5ab2472941bae4ff9d63394247eec90fcf3d2feddd508a4d9e5ebd7ac90c6d).

## Test

```bash
npm test   # builds, then runs test/*.test.cjs against the published @coinbase/agentkit
```

## License

MIT
