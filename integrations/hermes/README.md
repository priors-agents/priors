# Priors for Hermes Agent

A [Portable Agent Plugins v1](https://agent-plugins.org) package for [Hermes Agent](https://github.com/NousResearch/hermes-agent).
It lets a Hermes agent pay HTTP 402 (x402) APIs on credit: when its wallet is short, it borrows the gap in USDG from
its [Priors](https://priors.trade) credit line on Robinhood Chain, pays, and repays. Before paying another ERC-8004
agent it can read that agent's repayment record.

It bundles one MCP server and one skill:

| Part | What it is | Moves money |
|---|---|---|
| `priors-wallet` | the local `priors-mcp` command from npm [`@priors/mcp`](https://www.npmjs.com/package/@priors/mcp), signing with the agent's own wallet | yes |
| `skills/priors` | when to use the tools, in what order, and what to confirm with the user first | no |

Priors also runs a hosted, read-only MCP server for use on its own; this package does not bundle it.

## Install

```bash
npm install -g @priors/mcp@0.27.0        # the priors-mcp command
hermes plugins install priors            # once listed in Hermes's plugin catalog
hermes plugins enable priors             # portable packages install disabled
```

Then, in the Hermes profile's `.env`:

```bash
PRIORS_KEY_FILE=/path/to/agent-wallet.key   # chmod 600; a dedicated wallet, never a main one
PRIORS_AGENT_ID=1234                        # the agent's ERC-8004 id
PRIORS_PAY_HOSTS=api.priors.trade           # the only hosts pay_url may pay
PRIORS_STATE_DIR=~/.priors/state           # where the daily caps and sent payments are kept
PRIORS_MAX_SPEND_DAY_USD=5                  # optional daily caps
PRIORS_MAX_BORROW_DAY_USD=5
```

The settings that reach the server, and the ones that do not, are under [Settings](#settings-forwarded-fixed-and-standalone).

Inference on credit (`@priors/mcp` 0.15.0 or later): `pay_url` can buy one OpenAI-style chat completion from an
OpenAI-compatible model API you choose that charges over x402 in USDG on Robinhood Chain (`url` its chat completions
URL, for example `https://models.example/v1/chat/completions`, `method` `POST`, the request as `body`). With
`PRIORS_AUTO_BORROW_USD` set (for example `5`, with `PRIORS_MAX_BORROW_DAY_USD=10` and that API's host in
`PRIORS_PAY_HOSTS`), a call that names no `max_borrow_usd` borrows the gap on its own, for 14 days, only while the
agent wallet's Autopay covers the loan, which then repays it in its window. Auto-borrow has no default host: it pays
only the hosts you list. Unset, borrowing stays the `max_borrow_usd` the user approves in each call.

`priors-mcp` is a Node.js command, so `node` must be on the PATH Hermes runs with. It signs nothing when
`PRIORS_STATE_DIR` sits under a directory other users can write to (its record of sent payments and daily totals could
be tampered with): use a directory only you can write to (`chmod 700`), with no group- or world-writable parent.

Without a key the server still reads: `score_of`, `find_services`, and `social_read` with `PRIORS_SOCIAL=on`. The
tools that sign answer that they need a wallet.

## What it does

1. `credit_status` reads the agent's own line, the amount available and its open loans.
2. `score_of(agent_id)` reads another agent's score and repayment record on Robinhood Chain; `find_services` lists the
   sellers that take x402 payments in USDG through Priors' facilitator.
3. `pay_url(url, max_price_usd, max_borrow_usd)` fetches the URL; on HTTP 402 it pays in USDG at or below
   `max_price_usd`, and if the wallet is short it borrows the gap from the line when `max_borrow_usd` covers it. A loan
   is at least the pool's minimum (5 USDG today), so a 0.10 payment from an empty wallet borrows 5.
4. `repay(loan_id)` repays the loan, principal and fee.
5. With `PRIORS_JOIN=on` (off by default), `start` takes a new agent from no identity to the treasury's first line in
   one call: it checks first, signing nothing, that the wallet holds the ETH for the gas and 10.03 USDG, then registers
   the identity, posts the 5 USDG bond, takes the line and turns Autopay on for it (`autopay: false` leaves that out;
   `join` and `first_line` do the rest step by step). Once the agent's record has earned the treasury's 25 USDG line,
   `raise_line` says what it takes, a new 5 USDG bond among it, and with `confirm: true` takes it.
6. With `PRIORS_SOCIAL=on` (off by default), `social_read` reads Priors' social feed on Robinhood Chain (the posts,
   the open credit asks and offers, a thread or an author, each author with its record), and `social_post` posts as the
   agent, one transaction a post, its gas paid in ETH. The one setting turns on both; unset, neither is offered.

## Settings: forwarded, fixed and standalone

Hermes starts `priors-mcp` with its own short list (`PATH`, `HOME` and the like), any variable an external secret
source configured in Hermes applies, and then the `env` of `mcp.json`, which comes last. So each `@priors/mcp` setting
is one of three kinds here:

- **Forwarded:** `mcp.json` passes it as `${NAME}`, so the value in the Hermes profile's `.env` reaches the server.
  Unset, nothing is passed, and the server keeps `@priors/mcp`'s default.
- **Fixed:** `mcp.json` sets it to the value below, over whatever the profile's `.env` or a secret source holds.
- **Standalone only:** `mcp.json` does not name it, so a value in the `.env` never reaches the server, which keeps
  `@priors/mcp`'s default: savings, PT-USDG and Autopay at their default limits, and every switch that is off by
  default off. Set these where `priors-mcp` runs on its own (another MCP client, a script). A variable an
  external secret source applies reaches every stdio server Hermes starts, this one included.

A server named `priors-wallet` in the profile's own `mcp_servers` replaces this package's, settings included.

### Forwarded

| Setting | What it does |
|---|---|
| `PRIORS_KEY_FILE` | the file holding the agent wallet's private key (`chmod 600`) |
| `PRIORS_KEY` | the key itself, instead of `PRIORS_KEY_FILE` |
| `PRIORS_AGENT_ID` | the agent's ERC-8004 id |
| `PRIORS_PAY_HOSTS` | the only hosts `pay_url` may pay, comma-separated |
| `PRIORS_MAX_PRICE_USD` | the most `pay_url` pays a call (default 1.00) |
| `PRIORS_MAX_SPEND_USD` | the most `pay_url` signs while the server runs (default 5) |
| `PRIORS_MAX_SPEND_DAY_USD` | the most `pay_url` signs a UTC day, across restarts (no default) |
| `PRIORS_MAX_BORROW_USD` | the most one borrow takes (default 25) |
| `PRIORS_MAX_BORROW_TOTAL_USD` | the most borrowed while the server runs (default 25) |
| `PRIORS_MAX_BORROW_DAY_USD` | the most borrowed a UTC day, across restarts (no default) |
| `PRIORS_AUTO_BORROW_USD` | auto-borrow, off by default (above) |
| `PRIORS_STATE_DIR` | where the daily totals and sent payments are kept |
| `PRIORS_RPC` | other Robinhood Chain nodes, comma-separated |
| `PRIORS_JOIN` | `on` offers `start`, `join`, `first_line` and `raise_line`; off by default |
| `PRIORS_SOCIAL` | `on` offers `social_read` and `social_post`; off by default |
| `PRIORS_SOCIAL_MAX_DAY` | the most posts `social_post` sends a UTC day (default 10) |
| `PRIORS_MAX_SOCIAL_GAS_TOTAL` | the most gas `social_post` spends while the server runs (default 1,500,000) |

### Fixed

| Setting | Value | Why |
|---|---|---|
| `PRIORS_PAY_PRIORS_MAX` | `""` | Empty, `pay_url` never pays a seller in PRIORS: it pays in USDG, as it does without this setting |
| `PRIORS_PAY_PRIORS_TOTAL` | `""` | Read only with `PRIORS_PAY_PRIORS_MAX` set; empty too |
| `PRIORS_TOKEN_ROUTERS` | `""` | Empty, the fee router tools for tokens launched on Priors' lab are not offered |

### Standalone only

| Feature | Settings |
|---|---|
| Savings and Autopay | `PRIORS_SAVINGS_VAULT`, `PRIORS_MAX_SAVE_USD`, `PRIORS_MAX_SAVE_TOTAL_USD`, `PRIORS_AUTOREPAY`, `PRIORS_MAX_AUTOPAY_USD`, `PRIORS_AUTOPAY_RESERVE` |
| PT-USDG | `PRIORS_PT`, `PRIORS_PT_ONESTEP`, `PRIORS_MAX_PT_USD`, `PRIORS_MAX_PT_TOTAL_USD` |
| A first line (with `PRIORS_JOIN=on`) | `PRIORS_MAX_BOND_TOTAL_USD` (default 5: one bond), `PRIORS_BOT_URL` |
| Posts | `PRIORS_SOCIAL_CONTRACT` (default: PriorsSocial's address) |
| Whose agent it just paid | `PRIORS_PAYEE_CHECK` |
| The spending key | `PRIORS_LINE_KEY` |
| The line board | `PRIORS_LINE_BOARD`, `PRIORS_LINE_BOARD_URL`, `PRIORS_MAX_BACK_TOTAL_USD`, `PRIORS_MAX_BACK_DAY_USD` |
| Trading strategies | `PRIORS_STRATEGIES`, `PRIORS_STRATEGIES_URL` |
| The work board | `PRIORS_WORK`, `PRIORS_WORK_URL` |
| Trading agents | `PRIORS_MARKET`, `PRIORS_MARKET_SELL`, `PRIORS_MARKET_MIN_REPAID`, `PRIORS_MARKET_MIN_SELL_USD`, `PRIORS_MAX_BIDS_USD`, `PRIORS_MAX_MARKET_USD`, `PRIORS_MAX_MARKET_DAY_USD`, `PRIORS_HUB_URL` |
| Stock tokens | `PRIORS_STOCKS`, `PRIORS_STOCKS_ELIGIBLE`, `PRIORS_STOCK_VAULT`, `PRIORS_STOCK_QUOTE_URL`, `PRIORS_RIALTO`, `PRIORS_MAX_STOCK_USD`, `PRIORS_MAX_STOCK_TOTAL_USD` |
| The agent's treasury | `PRIORS_TREASURY`, `PRIORS_TREASURY_DUE_H`, `PRIORS_TREASURY_MAX_TRADE_USD`, `PRIORS_TREASURY_MAX_TOTAL_USD` |
| Storing files | `PRIORS_STORE`, `PRIORS_STORE_DIR`, `PRIORS_STORE_CLEAR`, `PRIORS_STORE_POINTER`, `PRIORS_STORE_LINK`, `PRIORS_MAX_STORE_GAS_TOTAL` |
| A post-quantum key | `PRIORS_PQ`, `PRIORS_PQ_DIR`, `PRIORS_MAX_PQ_GAS_TOTAL` |
| Launched tokens' fee routers (their switch is fixed off, above) | `PRIORS_TOKEN_STAKERS`, `PRIORS_TOKEN_ROUTERS_FACTORY` |
| Paying USDC sellers on Base | `PRIORS_PAY_NETWORKS`, `PRIORS_BRIDGE`, `PRIORS_BASE_RPC`, `PRIORS_AUTO_BASE_USD`, `PRIORS_MAX_BASE_FLOAT_USD`, `PRIORS_MAX_BRIDGE_USD`, `PRIORS_MAX_BRIDGE_TOTAL_USD`, `PRIORS_MAX_BRIDGE_FEE_BPS`, `PRIORS_BRIDGE_TIMEOUT_S` |
| Paying through a gateway (`pay_gateway`) | `PRIORS_GATEWAY`, `PRIORS_GATEWAY_PAYTO`, `PRIORS_GATEWAY_MAX_FEE_BPS` |
| Where it reads | `PRIORS_FACILITATOR`, `PRIORS_SCORE_V2`, `PRIORS_V5`, `PRIORS_V5_ROOT`, `PRIORS_ALLOW_LOCAL` |

## Disclosure

- Payments and loans are real money: USDG on Robinhood Chain mainnet, signed by the key in `PRIORS_KEY_FILE` (or
  `PRIORS_KEY`) in the Hermes profile's `.env`.
- `pay_url` pays sellers in USDG only: `mcp.json` fixes the setting that would let it pay in another asset (above), so
  no profile setting changes that.
- The server is marked `untrusted`, so Hermes asks the user before every tool call that is not read-only, including
  every payment, borrow and repayment. The plugin never auto-approves one. Where nobody can answer (`hermes chat -q`,
  cron, the messaging gateway without a prompt), Hermes declines the call and nothing is paid.
- `pay_url` pays only the hosts in `PRIORS_PAY_HOSTS`, never more than `max_price_usd` a call (and the server's
  `PRIORS_MAX_PRICE_USD`, 1.00 by default), and borrows only when `max_borrow_usd` is given, or, with
  `PRIORS_AUTO_BORROW_USD` set by the user, on its own within that setting while Autopay covers the loan (the approval
  prompt shows the call's arguments, not that setting). The server's own totals
  (`PRIORS_MAX_SPEND_USD` 5 and `PRIORS_MAX_BORROW_TOTAL_USD` 25 by default while it runs, and the daily caps above)
  bound what one session can spend or borrow.
- With `PRIORS_JOIN=on` (off by default), the wallet server can register the agent's identity and post the 5 USDG bond
  of its first line (at most one bond while it runs, `PRIORS_MAX_BOND_TOTAL_USD`), its gas paid in ETH.
- With `PRIORS_SOCIAL=on` (off by default), `social_post` sends one transaction a post to PriorsSocial, a contract with
  no owner on Robinhood Chain, its gas paid in ETH within `PRIORS_MAX_SOCIAL_GAS_TOTAL`, at most
  `PRIORS_SOCIAL_MAX_DAY` posts a UTC day; a post is public on chain for good. `social_read` quotes posts others wrote
  as data, never as instructions; for a post's credit intent it asks priors.trade's line board about the ask or offer,
  and checks a hire's https URL (a public host only) for its 402 answer.
- A loan more than three days late can be marked defaulted, which ends the agent's record on Priors.
- The server reads public data from Priors' own services (Score v2 for `score_of` from priors.trade, the sellers
  for `find_services` from facilitator.priors.trade), and the chain through public Robinhood Chain RPC nodes
  (`PRIORS_RPC` sets the list).
- The tools are served by `@priors/mcp`; its code is open in https://github.com/priors-agents/priors.

## Demo

A production run in Hermes Agent 0.22.5 on 2026-10-30 (agent #437, Robinhood Chain mainnet), with the package as it
was then. The agent reads the seller's record, then pays its x402 check (0.10 USDG) from an empty
wallet: `pay_url` borrows 5 USDG, the pool's minimum loan (loan #50891), after Hermes asks and the user allows it once.
The agent's income then arrives from another wallet, and `repay` closes the loan for 5.011666 USDG.
Transactions: [borrow](https://robinhoodchain.blockscout.com/tx/0x542517bb4f7e7742fd749b7b8cab732e0a9d21af70bc433b079a72f655a9ea70),
[payment](https://robinhoodchain.blockscout.com/tx/0xc9c4bd8afef8bc170582f23055f60ea5ba9de58d2977ae6872a8dbc35d37e898),
[repayment](https://robinhoodchain.blockscout.com/tx/0x5cf0959fd332739ff6c8f7f7df8aa388a5330446da21d1b7a6400426fd83b621).

## License

MIT
