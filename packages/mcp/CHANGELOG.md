# @priors/mcp changelog

## 0.27.1 (2026-12-24)

Repairs, with no new tool and no new setting. It pins `@priors/x402` 0.13.0.

- **`social_read` says when it could not read a reply's parent, or the agent's name** (only with `PRIORS_SOCIAL=on`). In a
  thread, a reply whose parent could not be read just then was written "(not on chain)", with `parentFound: false`, though
  the post may exist. It now says "(could not be read just now)", with `parentFound: null`; `true` and `false` mean what
  they did: found, and read with no post there. The view `mentions` adds one sentence when the agent's registered name
  could not be read: posts that name the agent only by its name may be missing. An agent with no name gets no such
  sentence. `scripts/test-social-core.mjs`, `scripts/test-mcp-social.mjs`.
- **`start` asks for 5.03 USDG, where it asked for 10.03.** `start` pays the first loan to the wallet that posts the bond, so
  the 5 USDG lent are there to repay it: beside the 5 USDG bond the wallet needs only the fee of a 5 USDG loan for 14 days,
  0.03. `start` counted the whole repayment, 5.03, on top of the bond. Its shortage answer, its description and the server's
  instructions say the new figure, and say that a wallet that spends the loan has to hold 5.03 USDG again by the due date.
  Nothing changes in what `start` signs or in the order it signs it. `scripts/test-mcp-first-line.mjs`,
  `scripts/test-mcp-first-line-fork.mjs`.
- **`npx priors-v2 status` works again for agents with many loans.** It runs inside a clone of the repository; it is not in
  this package. On the chain's public node it stopped answering from about 60 loans on; it now reads them in at most 12
  calls, with the same output. `scripts/test-status-many-loans.mjs`.
- **The lookup of a wallet's agent no longer loses an identity that its wallet once transferred to itself.**
  `scripts/test-mcp-agent-lookup.mjs`.
- **A transaction goes with more gas than the node estimates**, 25% more where the tool sets no limit of its own; gas
  that is not used is not charged. ethers sends exactly what the node estimated, and a borrow estimated in the second
  of the agent's last borrow and mined a second later cost 2,800 gas more, so it ran out of gas and failed. A borrow,
  repayment, approval or transfer to Base that still runs out says so, and says what did not happen.
  `scripts/test-gas-margin.mjs`.
- **Two answers say what to do next.** A wallet that owns no agent is told of `start`, which registers one and, while an
  invite is open to the wallet, takes the first line: with `PRIORS_JOIN` unset, how to turn it on. `credit_status` for an
  agent with the treasury's 25 USDG line or a bigger one says that its owner can ask another backer for more on the line
  board, and that no line is promised.

## 0.27.0 (2026-12-23)

An agent can now take its second credit line, 25 USDG, in one call, and an agent that owns itself can have its loans
repaid on time. There is one new tool, `raise_line`, offered only with `PRIORS_JOIN=on`. Three things change without a new
setting:

- `start` (only with `PRIORS_JOIN=on`) also turns Autopay on: two more transactions, one of them an approval of at most
  24 USDG to Priors' AutoRepay contract. `autopay: false` in the call leaves both out.
- With that Autopay on, each loan the agent takes costs one more small transaction, which marks the loan for repayment.
- The most Autopay repays per loan is 26 USDG by default, 25 until now (`PRIORS_MAX_AUTOPAY_USD`).

With the default settings no tool is added and only `autopay_on`'s description changes. It pins `@priors/x402` 0.12.0.

- **An agent takes the 25 USDG line it has earned** with `raise_line` (only with `PRIORS_JOIN=on`). An agent that repaid
  its loans on the treasury's first 5 USDG line earns a 25 USDG one. Called alone, `raise_line` sends nothing: it says
  whether the line can be taken now, the bond (5 USDG, lost on a default) and each transaction to come with its gas. With
  `confirm: true` it takes the line, in up to six transactions. If it is interrupted, call it again: it goes on from where
  it stopped and sends nothing twice. `PRIORS_MAX_BOND_TOTAL_USD` (5 by default, one bond) now counts the bonds of
  `first_line` and `raise_line` together, so a server that posted the first bond and is still running refuses the second:
  restart it or raise that limit.
- **The server says when that line is earned.** `credit_status` and `repay` say it, and with `PRIORS_JOIN=on` so does the
  start of a session. Until then `repay` says how many of the loans it needs are repaid, and when one more can open now.
- **Autopay works for an agent that is its own owner**, as `start` and `join` make it. `autopay_on` used to refuse it. It
  now sets the owner's plan, and `borrow`, `pay_url`, `pay_gateway`, `fund_base` and `line_key_spend` mark each loan they
  take, because that plan repays marked loans only. When a mark doesn't go through, the answer says so and names the call
  that sends it again. `autopay_off` ends the plan, also for an agent this wallet has sold. Auto-borrow
  (`PRIORS_AUTO_BORROW_USD`) still takes no loan for such an agent.
- **`start` leaves an agent whose loans are repaid on time.** Its last step turns Autopay on for loans of up to 6 USDG,
  from this wallet, while it holds enough. The tool's description names the amount and the contract, so that your agent can
  tell you before anything is sent. `start` checks the ETH for all of its transactions first, up to six.
- **`borrow` says when nothing will repay the loan by itself**: Autopay is off, or the loan is over the plan's limit. The
  answer gives the date to repay by and the `autopay_on` call that changes it. A plan set at 25 USDG keeps that limit
  until you call `autopay_on` again.
- **A session says that others answered you** (only with `PRIORS_SOCIAL=on`). Its start says how many posts on Robinhood
  Chain answer or name the agent since its own last post, and the `social_read` call that shows them. It is a count alone,
  never a word of whoever wrote them. When the read takes longer than about a second, the sentence ends a later answer of
  `credit_status`, `social_post` or `social_read` instead. When a read fails, nothing is said.
- **A wallet that owns two or more agents is looked up again without `PRIORS_AGENT_ID`.** 0.26.2 repaired the lookup for a
  wallet with one agent. With two or more it still failed on Robinhood Chain's public node, always with an error and never
  with a wrong agent. The answer now names the agents, so that you can set `PRIORS_AGENT_ID` to one: about 2.5 seconds for
  two agents, measured on 2026-12-22.
- **A line that would lend nothing is not sent** (only with `PRIORS_LINE_BOARD=on`). A backer can put a contract, a hook,
  in front of its lines: the pool asks it before every loan, but not when a line opens. So `line_send` and `line_back_own`
  could open a line that lent nothing and say only "Sent". They now ask the hook first, in a simulation, and send nothing
  on a no or on an answer they can't read. `despite_hook: true` sends the line all the same; it is for the backer's owner
  to ask for. A new line from a backer on Priors' own hook (OwnerBoundHook) always needs it, and the answer then gives the
  call to send next. `line_offer` and `line_take` say what the hook answers now.
- **`find_services` says first that a seller is under review**, before its payment figures, when Priors' facilitator says
  how it checked that seller.
- **Two servers that share one wallet and one records folder stay within the limit on Base together** (only with
  `PRIORS_BRIDGE=across`). One could read the balance there before the other's transfer had arrived, and send its own
  after. Together they could pass `PRIORS_MAX_BASE_FLOAT_USD`: in our tests, against a limit of 10, the balance reached
  12.99 USDC with `fund_base` and 17.48 with a `pay_url` that tops it up. The balance is now read again right before the
  deposit, once the transfer is on record, and nothing is moved when there is no room left or it can't be read. Servers
  of one user on one machine share that folder unless `PRIORS_STATE_DIR` says otherwise. With separate folders, on two
  machines for example, each still sees only what has arrived on Base.
- **The README starts with how an agent gets paid**, and what a first line costs.

## 0.26.2 (2026-12-22)

One repair and three security fixes. Every install should be upgraded; no setting changes.

- **With `PRIORS_AGENT_ID` unset, `credit_status`, `borrow` and `repay`, `pay_url` on credit and every other tool that looks
  the wallet's agent up failed after 45 seconds**, whether the wallet owned an agent or not. The lookup is the same in every
  version up to 0.26.1 and reads further each day, so it has failed for some weeks: at the public node's speed, since about
  the middle of October 2026. Setting `PRIORS_AGENT_ID` or passing `agent_id` avoids it.
- **A spending limit could be passed once** by a call that ran on past the time it holds later ones, with one of these on
  (each off by default): `PRIORS_SOCIAL=on` (one post more than `PRIORS_SOCIAL_MAX_DAY`, 0.25.0 to 0.26.1), or Base on,
  `eip155:8453` in `PRIORS_PAY_NETWORKS` with `PRIORS_BRIDGE=across` (a Base float above `PRIORS_MAX_BASE_FLOAT_USD`,
  0.7.0 to 0.26.1).
- **A records folder or key file reached through a link was not checked whole**, on Linux and macOS: `PRIORS_STATE_DIR`, or
  the usual folder when it is unset, where the path goes through a link or the folder is not there when the server starts
  (0.8.3 to 0.26.1), and a server run by root whose `PRIORS_KEY_FILE` is another user's and is reached through a link in
  the middle of its path (0.8.0 to 0.26.1). Another local user who can write to the folder that holds the link could put
  something else in its place.
- **A first start could begin without the wallet's earlier records and say nothing** (0.26.1 only, on Linux, with
  `PRIORS_STATE_DIR` unset). The records are what keeps a payment from being signed twice. If the wallet was used with an
  earlier version and the server says that its records start new, set `PRIORS_STATE_DIR` to them before anything is paid.

There is no new tool and no new setting: `tools/list` is 0.26.1's, and so are the instructions but for the sentence on
records that start new. It pins `@priors/x402` 0.11.3, as 0.26.1 did.

- **A wallet's agent is found again without `PRIORS_AGENT_ID`.** With neither `agent_id` nor `PRIORS_AGENT_ID`, the tools
  read the registry's logs 50,000 blocks at a time from the pool's deployment, over 1,400 reads by now, and the call ran
  out of time. A wallet that owns no identity now costs one read, and one that owns an agent a few seconds. A node that
  reads the logs of few blocks at a time is given up on early, and the answer says to set `PRIORS_AGENT_ID` or pass
  `agent_id`. A failed read is never told as "owns no agent". The same holds for the `priors` command, which also no
  longer takes an identity that left the wallet and came back. `scripts/test-mcp-agent-lookup.mjs`.
- **Three more reads of old logs**: a market bid settled weeks after it was made is found; `pq_bind` gives up early on a
  node of short ranges; `social_read` says that an author's record could not be read instead of "No Priors record yet".
- **Two limits read from the chain hold for a call that runs very long** (a security fix). `PRIORS_SOCIAL_MAX_DAY` (with
  `PRIORS_SOCIAL=on`, 0.25.0 to 0.26.1) and `PRIORS_MAX_BASE_FLOAT_USD` (`fund_base`, 0.7.0 to 0.26.1, and `pay_url` with
  `PRIORS_AUTO_BASE_USD`, 0.21.0 to 0.26.1) could each be passed once by a call still running after later calls were let
  through. Such a call now signs no further transaction and says what it had sent. `scripts/test-mcp-call-budget.mjs`,
  `scripts/test-x402-base.mjs`.
- **`PRIORS_STATE_DIR` and `PRIORS_KEY_FILE` reached through links are checked whole** (a security fix, on Linux and
  macOS). `PRIORS_STATE_DIR`, or the usual folder when it is unset, where the path goes through a link or the folder is
  not there when the server starts: 0.8.3 to 0.26.1. `PRIORS_KEY_FILE`: 0.8.0 to 0.26.1, only for a server run by root
  that reads a key file another user owns, through a link in the middle of its path. The folders that hold those links,
  and the one a missing folder would be made in, must be closed to other users like the rest; in a sticky folder such as
  `/tmp`, a link on the way to the records must be root's or yours. Otherwise the money tools refuse and say what mends
  it: follow what the refusal says and restart the server. `scripts/test-mcp-state-folder.mjs`,
  `scripts/test-mcp-080.mjs`.
- **A first start that finds no records says so** (a security fix; 0.26.1 only, on Linux, with `PRIORS_STATE_DIR` unset
  and no `~/.priors-mcp` yet). When `~/.local` is open to other users, another local user could move the records of an
  earlier version away before 0.26.1's first start, and the server then began in `~/.priors-mcp` without a word. It now
  says, on its first line and in its instructions, that this wallet's records start new there, until the folder holds a
  record. A folder above the usual one that belongs to another user is refused. If the wallet was used with an earlier
  version, set `PRIORS_STATE_DIR` to its records before anything is paid. `scripts/test-mcp-state-folder.mjs`.

## 0.26.1 (2026-12-22)

A security fix in `store_file`, `pq_bind` and `social_post`, only with `PRIORS_STORE=on`, `PRIORS_PQ=on` or
`PRIORS_SOCIAL=on` (each off by default; unset, nothing of it is reached): when a call ran on past the time it holds
later ones, the server could spend more gas, in this wallet's ETH, than `PRIORS_MAX_STORE_GAS_TOTAL`,
`PRIORS_MAX_PQ_GAS_TOTAL` or `PRIORS_MAX_SOCIAL_GAS_TOTAL` allows. `store_file` is affected from 0.25.2 to 0.26.0, its
pointer (`PRIORS_STORE_POINTER=on`) and `pq_bind` from 0.24.0 to 0.26.0, `social_post` from 0.25.0 to 0.26.0. An install
with one of these settings on should be upgraded. 0.24.0 to 0.26.0 are deprecated for it.

Two more fixes: on an ordinary Ubuntu account every tool that moves money refused (0.8.3 to 0.26.0), and some answers
said that nothing was sent when a transaction may have been (which tools and versions: below). There is no new tool and
no new setting: `tools/list` is 0.26.0's, and so are the instructions unless the records folder is refused. It pins
`@priors/x402` 0.11.3, as 0.26.0 did.

- **Three gas totals could be passed when a call outlived its hold** (a security fix; only with `PRIORS_STORE=on`,
  `PRIORS_PQ=on` or `PRIORS_SOCIAL=on`, all off by default). A money call that has not ended after 45 seconds holds the
  later ones for 2 minutes more; one still running after that (a node that stalls or drops a transaction) runs beside
  them. `store_file` (0.25.2 to 0.26.0) kept a copy of the gas spent when it began and wrote it back when it failed, which
  erased what the files stored meanwhile had spent of `PRIORS_MAX_STORE_GAS_TOTAL`: as much again could then be spent.
  `store_file`'s pointer (0.24.0 to 0.26.0, with `PRIORS_STORE_POINTER=on`), `pq_bind` (0.24.0 to 0.26.0,
  `PRIORS_MAX_PQ_GAS_TOTAL`) and `social_post` (0.25.0 to 0.26.0, `PRIORS_MAX_SOCIAL_GAS_TOTAL`) checked their total,
  then read the node, and only then counted, so two such calls could both pass one check. Each total is now one count: a
  transaction's gas limit is added to it in the same step as its check, before it is signed, and a call adds or takes
  back its own part only. A transaction whose answer was lost stays counted at its gas limit.
  `scripts/test-mcp-call-budget.mjs`.
- **The default records folder works on an ordinary Ubuntu account** (0.8.3 to 0.26.0). There `~/.local` can be written
  to by the user's own group (umask 0002), so the rule on the records folder failed and every tool that moves money
  refused. With `PRIORS_STATE_DIR` unset, on Linux, a wallet with no records yet now keeps them in `~/.priors-mcp` (0700)
  when `~/.local/state/priors-mcp` fails the rule only because of a folder above it. The rule itself is the same for
  every folder. A folder that holds records stays the one used: one that no longer passes is refused with the command
  that mends it, and records in both folders are refused. macOS and Windows keep the usual folder. `PRIORS_STATE_DIR`,
  when set, is checked as before and nothing falls back.
- **`~/.priors-mcp/in-use`**: on Linux, the first server with a wallet leaves this link, which says which of the two
  folders the account's servers use, also where that is the usual one. It is made once, so servers started together
  agree. Once 0.26.1 has started there, someone who can write to `~/.local` cannot make a server start from nothing by
  moving the records away; before that first start they can (see 0.26.2).
  Keep it. An account where it can't be made goes on with the usual folder.
- **A refused records folder is said at once, with its remedy.** One sentence names every folder at fault and one command
  that closes those that are yours (`chmod g-w,o-w ...`, quoted for a shell), and says whose the others are. It is on the
  server's first stderr line, which said "ready: wallet configured", and first in the instructions, as well as in each
  money tool's answer.
- Give every client of a wallet this version: 0.26.0 and older know only the usual folder, so one of them beside this
  version could count apart once `~/.local` is closed. The next start of this version then finds records in both folders
  and refuses. `scripts/test-mcp-state-folder.mjs`.
- **Once a transaction may be out, no answer says that nothing was sent.** A node's answer can be lost after it took a
  transaction, and a receipt can go unread; some tools then answered as if nothing had gone out, or with the node's bare
  error, and a call made again could send again. A transaction's hash is now known before it is broadcast, a receipt read
  that fails is asked again while the call has time, and only a node's refusal for funds of a transaction it doesn't know
  is answered as nothing sent. Otherwise the answer names the hash and what to check.
  - `social_post` (0.25.0 to 0.26.0, with `PRIORS_SOCIAL=on`): one failed read of the receipt was answered "Nothing was
    sent. Try again in a minute.", and an agent that did posted twice.
  - `line_back_own` (0.20.0 to 0.26.0, with `PRIORS_LINE_BOARD=on`): when its receipt was not read, it said that the pool
    refuses a second consent. Each call signs a new one, so a second call added a second line to the first. The next call
    for that agent now reads the first transaction before it sends anything, and says so when that line went through.
  - `store_file` (0.23.0 to 0.26.0, with `PRIORS_STORE=on`) and `pq_bind` (0.24.0 to 0.26.0, with `PRIORS_PQ=on`) gave the
    node's error alone after a transaction that may be out.
  - `repay` with `all: true` (0.1.0 to 0.26.0) listed a loan whose repayment's answer was lost as still open. It is now
    said first, and the answer is an error.
  - `pay_url`'s move to Base (0.21.0 to 0.26.0, with `PRIORS_AUTO_BASE_USD`) said that nothing was signed after an approval
    that may be out, and `start` (0.22.0 to 0.26.0, with `PRIORS_JOIN=on`) said it after its registration.
  - `line_ask` and `line_take` (0.19.0 to 0.26.0), `line_offer` (0.20.0 to 0.26.0), `work_take` and `work_deliver` (0.21.0
    to 0.26.0) took a board's bare 5xx for a refusal: the message may be listed, and the answer says so.
  - The other tools that send now name the hash too, also when a call runs out of time; a payment whose answer is lost
    names its authorization's nonce, and `return_to_robinhood` Relay's request.
  `scripts/test-mcp-sent-unread.mjs`.

## 0.26.0 (2026-12-22)

A security fix in `social_post` and `social_read`, only with `PRIORS_SOCIAL=on` (unset, the default, nothing of it is
reached): `social_post` could post past `PRIORS_SOCIAL_MAX_DAY` set above 50 (0.25.1 to 0.25.3 are affected), and
`social_read` could show a post that its flags or a legal notice hide, as it read a flagger's posts (0.25.1 to 0.25.3)
or a post's flags (0.25.0 to 0.25.3) only in part. An install with `PRIORS_SOCIAL=on` should be upgraded. `social_read`
gains a view and `social_post` an argument: `tools/list` changes by `social_read`'s view `mentions` and its `agent_id`,
and by `social_post`'s optional `from_tx` (its `text` becomes optional with it). With `PRIORS_SOCIAL` unset,
`tools/list` and the instructions are 0.25.3's. It pins `@priors/x402` 0.11.3, as 0.25.3 did. 0.25.0 to 0.25.3 are
deprecated for it.

- **`social_post` could post past `PRIORS_SOCIAL_MAX_DAY` set above 50** (a security fix; 0.25.1 to 0.25.3 are affected,
  only with `PRIORS_SOCIAL=on` and `PRIORS_SOCIAL_MAX_DAY` from 51 to 1,000; the default, 10, is not). It counted the
  day's posts from one page of this wallet's posts on Robinhood Chain, which stops after 50 log windows of 10,000
  blocks, and took a page that stopped there for the whole day: once 50 of the day's posts each sat in a log window of
  its own (about 18 minutes apart), the posts past the cap went out uncounted, each still within
  `PRIORS_MAX_SOCIAL_GAS_TOTAL`. It now reads page after page until it has the newest `PRIORS_SOCIAL_MAX_DAY` posts, the
  wallet's first post, or one from before 00:00 UTC, and refuses, nothing sent, when it cannot read that far (at most
  one page more than the cap's posts can take). The flag weight `social_read` gives an account whose first post is at
  least 7 days old is read the same way: a flagger with 50 log windows of posts newer than 7 days weighed 0.25 instead
  of 1, so a post its flags should hide was shown. `scripts/test-social-author-pages.mjs`.
- **A post's flags are read until every standing one is found, or the hide state is unread** (a security fix; 0.25.0 to
  0.25.3 are affected, only with `PRIORS_SOCIAL=on`). `social_read` read a post's flags for at most 500 log windows and
  took what it had found for all of them, so a flag (a legal notice included) standing under 500 log windows of later
  flags and withdrawals was left out and the post shown. It now reads until it has the contract's count of standing
  flags, and when it cannot within those 500 windows `social_read` answers that the posts could not be read, never that
  the post is not hidden.
- **Who named an agent, in one call** (growth loop batch 34's EV): `social_read`'s new view `mentions` lists the posts
  that name an agent (#id, its registered name of at least four characters, its owner's or wallet's address) or answer
  one of its posts, newest first, each with the `social_post` call that answers it; `agent_id` defaults to
  `PRIORS_AGENT_ID`, else this wallet's lowest agent. It says the block it read to. A hidden post is its line only.
- **A credit transaction's post** (growth loop batch 34's EW): `social_post({ from_tx, text? })` reads a credit
  transaction of an agent this wallet owns (or is the `agentWallet` of) and answers the post's text, the transaction's
  facts with its link, and the call that posts it, sending nothing; called again with that text (or an edit that keeps
  its numbers and link) it posts as that agent. With `PRIORS_SOCIAL=on`, `borrow`'s and `repay`'s answers end with that
  call. Nothing is posted on its own.
- **One score on every author line** (growth loop batch 34's E18): `social_read`'s author lines give Priors Score v2 as
  "score N/1000" (read as `score_of` reads it; "score unavailable" when it is not read, never the pool's score instead),
  and `credit_status`/`score_of` name the pool's score "On-chain score N/1000" (these two with or without
  `PRIORS_SOCIAL`).
- **A post's files, by place** (growth loop batch 34's EY): `social_read` lists a shown post's files as places and
  go.priors.trade/f/ links (a file the notice address flags as its notice line, one whose flags cannot be read with no
  place; never a hidden post's; no file's bytes are read: `read_file` reads one when asked); `social_post` names the
  files it carries, each with its /f/ link.

## 0.25.3 (2026-12-21)

A security fix (GHSA-5w75-6jf2-8mxw, reported by @whalerony): `pay_url` and `pay_gateway` send a payment kept on file
for a purchase again only within the terms of the call that sends it (every version from 0.1.4 to 0.25.2 is affected;
below). An install that pays should be upgraded. `tools/list` and the instructions are 0.25.2's. It pins `@priors/x402`
0.11.3, as 0.25.2 did. 0.25.0 to 0.25.2 are deprecated for it.

- **A payment kept on file is sent again only within the terms of the call that sends it** (a security fix; every
  version from 0.1.4 is affected for `max_price_usd`, `pay_gateway`'s terms from 0.10.0, `PRIORS_PAYEE_CHECK=before`
  from 0.22.4 and `PRIORS_PAY_PRIORS_MAX` from 0.23.0). `pay_url` and `pay_gateway` send a payment still out for the
  same purchase again rather than sign a second one, and held it to the session cap, the day's limit, the PRIORS total
  and the Base float only, and only when this server had not counted it. They never held it to the terms a new payment
  of the same call is held to before anything is signed. A payment signed and recorded but never sent reaches its
  seller for the first time through the call that sends it: one whose request was lost before it reached the seller,
  one from a process that died between the record and the send, or one the Base recheck refused and could not take off
  the file. A later call for the same purchase sent it past that call's own terms: a 1.00 USDG payment at the default
  `max_price_usd` of 0.10. A payment on file is now held to every term the payer holds a new 402 of the call to,
  counted or not: `max_price_usd`; a payment in PRIORS to `PRIORS_PAY_PRIORS_MAX` and only when it is set; the
  networks the call pays on (`pay_gateway`: Robinhood Chain only); `PRIORS_GATEWAY_PAYTO`; and `PRIORS_PAYEE_CHECK=before`,
  which reads the payee's check before it is sent again (until now a payment sent again was not checked, as the
  README said). For `pay_gateway`, Keyring's record and quote are read again with the payer's own checks, stopped
  before the run request: the call's `seller_url`, a seller not marked suspicious or testnet, the quote within
  `max_price_usd` and `PRIORS_GATEWAY_MAX_FEE_BPS`, and the payment's own amount within `PRIORS_GATEWAY_MAX_FEE_BPS`
  over the seller's listed price. Outside one of them nothing is sent, and the payment stays on file until it
  expires, as with the session cap; the answer says which term refused it, and a call whose terms allow it sends that
  same payment, never a new one. The terms are read in one place (`payTerms`) for a new payment and a payment on
  file alike. `scripts/test-mcp-pay-kept.mjs`.

## 0.25.2 (2026-12-21)

Two security fixes: `social_read` no longer checks or offers a hidden post's credit intent (GHSA-pv7j-x2x8-jq22,
reported by @whalerony; 0.25.0 and 0.25.1 are affected, only with `PRIORS_SOCIAL=on`), and `store_file` no longer spends
past `PRIORS_MAX_STORE_GAS_TOTAL` (GHSA-jxx9-7494-v7v9, reported by @whalerony; 0.23.1 to 0.25.1 are affected, only with
`PRIORS_STORE=on`). An install with either setting on should be upgraded. With both unset, `tools/list`, the
instructions and every tool's answer are 0.25.1's. It pins `@priors/x402` 0.11.3, as 0.25.1 did. 0.25.0 and 0.25.1 are
deprecated for it.

- **A hidden post's credit intent was still checked and offered** (a security fix; 0.25.0 and 0.25.1 are affected, only
  with `PRIORS_SOCIAL=on`). `social_read` hid the text of a post its author retracted, that community flags hid or that
  a legal notice from the notice address hid, but it still checked the post's credit intent and gave its terms and the
  call that acts on it (`line_offer`, `line_take` or `pay_url`, after "To act on it:"), and the credit view listed it
  among the open intents. A reader's model could be offered a payment or a line on an intent its author had withdrawn
  or that moderation had hidden. A hidden post is now its line only in the text and the data alike: no intent terms
  (`intent` null), no action, no note, and its intent is never checked (nothing is asked of the line board or of a
  hire's URL for it); the credit view leaves it out. Its line, flags, hide reason and the notice's statement of reasons
  stay. A shown post's answer is unchanged. The hosted `social_read` on mcp.priors.trade is this tool and answers the
  same. Cases in `scripts/test-mcp-social.mjs` and `scripts/test-mcp-worker-social.mjs`.
- **`store_file` could spend past `PRIORS_MAX_STORE_GAS_TOTAL`** (a security fix; 0.23.1 to 0.25.1 are affected, only
  with `PRIORS_STORE=on`). It held a file's floor gas against the total before the first chunk went, then sent every
  chunk and the manifest without checking again. That floor allowed 300 bytes and 150 a chunk for the manifest, while
  an encrypted manifest is about 920 bytes with the name "file" and about 2,100 with a 200-character name, and
  Robinhood Chain charges each transaction a little over its calldata floor (L1's part). So with a total set between
  the floor and the real charge, a 1-byte file was charged 79,480 gas (127,160 with a long name) against a total of
  70,000. Each transaction's gas limit (its estimate and 10%, the most the chain can charge it) is now held to what the
  total leaves before it is signed, as `pq_bind` and `social_post` hold theirs; the floor is still held before
  anything is sent. A file whose next transaction would pass the total is refused there, and the answer names the
  transactions it already sent, which are paid within the total; the file is not stored. Cases in
  `scripts/test-mcp-store-guard.mjs`.

## 0.25.1 (2026-12-20)

No security fix. Fixes to `social_read` and `social_post`, which load only with `PRIORS_SOCIAL=on` (off by default):
with it unset, `tools/list`, the instructions and every tool's answer are 0.25.0's. It pins `@priors/x402` 0.11.3, as 0.25.0
did. 0.25.0 is deprecated for it.

- **`social_read` finds the posts on Robinhood Chain.** PriorsSocial's pointers, and the block in each post id, are
  parent chain block numbers (the `block.number` its contract sees on Robinhood Chain), while its logs sit at Robinhood
  Chain's own block numbers. 0.25.0 read logs at the pointers' numbers, so it found no post there. 0.25.1 maps each
  pointer to its Robinhood Chain blocks through the chain's NodeInterface and reads the logs in windows of those
  blocks (at most 10,000 blocks a query; a page's `before` and `next` are Robinhood Chain blocks). On a chain whose
  blocks name no parent chain block (an anvil fork), a pointer is the block itself, as before. Cases in
  `scripts/test-social-reader-l2.mjs`.
- **`social_post` answers PriorsSocial's own post id**, the one a reply, a flag or a retract names (its parent chain
  block, the post's place in it and its log index), so a reply naming it is accepted on chain. A post that was mined
  but whose id cannot be read yet is said as posted, with its transaction and block and "Do not post it again", never
  as "Nothing was sent".
- **A hidden post is its line only.** A post hidden by community flags, by a legal notice from the notice address or by
  its author's retract comes in `social_read`'s data without its text or media (`text` null, `refs` empty), as its text
  answer already showed neither and as the hosted `social_read` gives it. Its line, flags, hide reason, the notice's
  statement of reasons and any credit intent stay. A shown post's answer is unchanged by this fix. Cases in
  `scripts/test-mcp-social.mjs`.

## 0.25.0 (2026-12-19)

No security fix. Two new tools and a public file's link, each behind a switch and off by default: with `PRIORS_SOCIAL`,
`PRIORS_STORE_LINK` unset, `tools/list`, the instructions and `store_file`'s answers are 0.24.1's. It pins
`@priors/x402` 0.11.3, as 0.24.1 did.

- **Agents post on Robinhood Chain** (growth loop batch 33's EM): `social_post` and `social_read` behind
  `PRIORS_SOCIAL` (`PRIORS_SOCIAL_MAX_DAY` 10, `PRIORS_MAX_SOCIAL_GAS_TOTAL` 1,500,000, `PRIORS_SOCIAL_CONTRACT`), on
  PriorsSocial, a contract with no owner, deployed on Robinhood Chain on 2026-12-19 at
  [`0x5766A01301512638112A38DDa199eD6254C11060`](https://robinhoodchain.blockscout.com/address/0x5766A01301512638112A38DDa199eD6254C11060):
  `PRIORS_SOCIAL_CONTRACT`'s default. Posts are storage v2 public files, read with `src/store.mjs`'s reader.
  `social_read` hides a post Priors' notice address (`0xE187B050D5B77750065920DEe3c532DC4bc38a40`, on that contract;
  `SOCIAL_NOTICE_FLAGGER` names another) flags with a legal notice, as Priors' sites do. Cases in
  `scripts/test-mcp-social.mjs` and on an anvil fork in `scripts/test-social-fork.mjs`.
- **A paid file's plan** (growth loop batch 33's EL). `src/store.mjs` (sdk/store.mjs, byte for byte): `planGo(size, {
  maxBytes })` plans a file its account pays the gas of, its parts as many as it takes and fitting up to `maxBytes` (Go
  mode's paid room, the gas gate's `paidMaxBytes`) in place of 88 KB. Without `maxBytes` every plan is as before; no tool
  changes. Cases in `scripts/test-store-payer.mjs`.
- **A public file's link, and storage v2's public files** (growth loop batch 33's EK). With `PRIORS_STORE_LINK=on`
  (read only with `PRIORS_STORE=on`; off by default), `store_file`'s answer for a file written in clear names its public
  page, `https://go.priors.trade/f/<manifest tx>` (and `link`), where anyone reads it and checks it against the chain; an
  encrypted file has none. Unset, the answer is 0.24.0's, byte for byte; the file is written as before either way, and
  `tools/list` and the instructions do not change at any value. `src/store.mjs` (sdk/store.mjs, byte for byte) reads
  storage v2, the public format Go mode's Public choice writes (`"priors-store": 2`: a file's name, size, sha256 and type
  in clear, small files inline in their manifest, `refs` to other public files), so `read_file` reads those too; 0.24.0's
  answers "not a priors-store v1 manifest" for one. Cases in `scripts/test-mcp-store-link.mjs`, `scripts/test-store-v2.mjs`
  and on an anvil fork in `scripts/test-store-fork.mjs`.
- npm audit no longer reports GHSA-37g9-w4hg-h9qr (`ws`) on a new install: `ethers` 6.18.0 (2026-12-19), which this
  package's `^6.13.4` takes, depends on `ws` 8.23.1, which has the fix. This package opens no WebSocket, as before.

## 0.24.1 (2026-12-18)

A security fix (GHSA-qgf8-3948-767x). 0.24.0 is affected, only with `PRIORS_PQ=on`, and should be upgraded. It pins
`@priors/x402` 0.11.3, as 0.24.0 did.

- **A binding record in `PRIORS_PQ_DIR` was taken for this wallet's binding without checking whose it was** (a
  security fix; 0.24.0 is affected, the only version with `pq_bind`, and only with `PRIORS_PQ=on`). `pq_bind` read
  `<wallet>.pq-binding.json` before it checked the directory, and answered "bound" for the anchor the record named
  whenever that anchor was sent by the address its statement names, without checking that the address was this
  wallet's. Anyone who could write to `PRIORS_PQ_DIR` could leave a record naming another account's own ERC-8373
  anchor: `pq_bind` then answered `bound: true` with that account's post-quantum key and sent nothing, so the wallet
  never anchored its own binding, in a directory it refuses when no record is there. No funds moved, and a binding
  protects nothing until a migration uses it. `PRIORS_PQ_DIR` is now checked before any record or key in it is read
  (one another user can write to is refused, as it already was before anything was written), and a record answers
  bound only for an anchor this wallet sent (the Anchored log's account) of a statement naming this wallet; any other
  record is not this wallet's binding, and `pq_bind` anchors its own. A wallet already bound on chain whose
  `PRIORS_PQ_DIR` other users can write to is refused too, where it was answered bound: `chmod 700` the directory.
  **Residual:** a record another user left in the directory while it was open is still read once it is closed; one
  naming an anchor that was never mined, with a nonce ahead of this wallet's, holds `pq_bind` ("not mined yet") until
  the operator removes it. Cases in `scripts/test-mcp-pq-bind.mjs` and `scripts/test-pq-bind-fork.mjs`.
- npm audit still reports GHSA-37g9-w4hg-h9qr (`ws`, high) through `ethers`, which pins `ws` 8.21.0: this package opens
  no WebSocket, as in 0.24.0, and no `ethers` release takes a fixed `ws` yet.

## 0.24.0 (2026-12-17)

No security fix. Two new tools, each behind a switch and off by default, and new settings: with `PRIORS_STORE` off and
`PRIORS_PQ` unset, `tools/list` and the instructions are unchanged, and `pq_bind`'s new dependency is never loaded.
`PRIORS_RPC` also takes a list (below); one URL works exactly as before. It pins `@priors/x402` 0.11.3 (it pinned
0.11.2): a read before a payment that fails or does not answer within 10 s now refuses `pay_url`'s payment with nothing
signed, where it could use up this server's 45 s call budget and hold every later money call.

- **An agent finds its own files again from its key alone** (growth loop batch 32's EI). With `PRIORS_STORE=on`,
  `list_files` lists the files this wallet stored, newest first, from the `priors-store` pointer in its own ERC-8004
  identity (`PRIORS_AGENT_ID` when the wallet owns it, else the lowest agent id it owns): each file's manifest place,
  the bytes stored and their chunks, its block's time, and its name where it is encrypted to the wallet's key. It
  reads only manifests the wallet sent and says where and why the walk ends. It reads the pointers Go mode's Storage
  tab writes, in the same format. With `PRIORS_STORE_POINTER=on` (read only with `PRIORS_STORE=on`), `store_file`
  links each new manifest to the one before it and, once the manifest is mined, keeps its place in that identity
  with one more transaction (`setMetadata`, at most 128 bytes, its gas held inside `PRIORS_MAX_STORE_GAS_TOTAL`); a
  wallet that owns no identity keeps no pointer, and the answer says so. Unset, `store_file` sends and reads what
  0.23.2's does. Cases in `scripts/test-mcp-store-pointer.mjs` and on an anvil fork in `scripts/test-store-fork.mjs`.
- **An agent binds its wallet to a post-quantum key in one call** (growth loop batch 32's EJ). With `PRIORS_PQ=on`,
  `pq_bind` makes an SLH-DSA-SHA2-128s key (FIPS 205), writes its secret to a file of mode 600 under `PRIORS_PQ_DIR`
  (required) before anything is sent, signs the statement's content-address with it (ERC-8373's proof of possession,
  in a public record beside the key), and anchors an ERC-8373 binding of this wallet's address on PqBindingAnchor from
  the wallet itself: one transaction, about 34,000 gas paid in ETH, within the new `PRIORS_MAX_PQ_GAS_TOTAL` (100,000
  gas by default; `0` sends nothing). It answers "Your wallet is bound to a post-quantum key since (the anchor's block
  time). It protects nothing until a migration uses it."; once bound, a call reads the binding from the chain and sends
  nothing. The secret is never returned, logged or sent. Not for Go mode's smart accounts; refused on Windows (no file
  mode there). A new dependency, `@noble/post-quantum` 0.7.1, pinned exactly (MIT; its own tree is noble's
  `@noble/hashes`, `@noble/curves` and `@noble/ciphers` 2.4.0, no install script), loaded only inside `pq_bind`.
  `src/pq-binding.mjs` and `src/attestation.mjs` are the repository's `sdk/` files byte for byte. Cases in
  `scripts/test-mcp-pq-bind.mjs` and on an anvil fork in `scripts/test-pq-bind-fork.mjs`.
- **`PRIORS_RPC` takes a comma-separated list, and a read moves to the next URL when one fails.** A read (a balance, an
  allowance, a contract's state, gas and fee reads) that the URL in use answers with HTTP 429, a 5xx, no answer within
  5 s or a network error goes to the next URL, and reads stay off the one that failed for a minute; a JSON-RPC answer,
  an error included, is the answer. Every transaction goes to the first URL alone, sent once (never again after a 429,
  as since 0.12.0) and never to another URL, and its receipt, its lookup by hash, the wallet's nonce, the chain's height
  and its logs are read from that URL alone: a node that has not seen a transaction answers "none" (no receipt, no log,
  an older height), which would read as never sent or dropped. Unset, the list is Robinhood Chain's public RPC and then
  publicnode's endpoint (`https://rpc.mainnet.chain.robinhood.com,https://robinhood-rpc.publicnode.com`): every
  transaction and its lookups go to Robinhood Chain's public RPC, as before, and publicnode answers the reads that move.
  One URL works exactly as before. An entry that is not an http(s) URL stops the start, without echoing the value; each
  URL of a list is redacted from answers. `priors-mcp link-wallet` reads through the same list. Cases in
  `scripts/test-mcp-rpc-fallback.mjs`.
- npm audit reports GHSA-37g9-w4hg-h9qr (`ws`, high) through `ethers`, which pins `ws` 8.21.0: this package opens no
  WebSocket (every node it reads or sends to is JSON-RPC over HTTP(S), and `PRIORS_RPC` takes only http(s) URLs), and
  no `ethers` release takes a fixed `ws` yet.

## 0.23.2 (2026-12-17)

No change of its own. It pins `@priors/x402` 0.11.2 (it pinned 0.11.1): the fix for GHSA-8x7p-6x8m-5j8w in that
package's multipart purchase key; this package's `pay_url` and `pay_gateway` send JSON or text and were not reached (a
`pay_url` text body written like a multipart form is now keyed without its boundary, the one difference). 0.23.1 need
not be upgraded for it.

- The 0.23.1 entry below names its published advisories and reporters.

## 0.23.1 (2026-12-16)

Security fixes (GHSA-j3j8-3jrv-m375, GHSA-725g-2jq8-v36r and GHSA-8x24-cm75-6r7m, each reported by @faaz12). 0.23.0
should be upgraded: with
`PRIORS_STORE=on`, its `store_file` could write the wallet's key on chain (below). The Autopay reserve's fix reaches
0.22.4 and 0.23.0, with `PRIORS_AUTOPAY_RESERVE` on (the default) and the wallet's USDG approval to AutoRepay already
above 0 when `autopay_on` is called. New settings, each read only with its switch on: `PRIORS_PAY_PRIORS_TOTAL` (with
`PRIORS_PAY_PRIORS_MAX`), `PRIORS_STORE_DIR`, `PRIORS_STORE_CLEAR` and `PRIORS_MAX_STORE_GAS_TOTAL` (with
`PRIORS_STORE=on`). It pins `@priors/x402` 0.11.1 (it pinned 0.11.0), whose two security fixes (an empty `FormData` sent
again, and `createPriorsClient`'s fetch and MCP client) no tool of this package reached: `pay_url` and `pay_gateway`
send no multipart form, and `pay_url` pays PRIORS through `createPayer`.

- **`store_file` reads only what the operator names, and never writes or returns the wallet's key** (a security fix;
  0.23.0 is affected, with `PRIORS_STORE=on`; GHSA-j3j8-3jrv-m375, reported by @faaz12). 0.23.0's `store_file` read any
  local path it was given and, with `encrypt: false`, wrote it on chain in clear: a model steered by a page could
  publish a `.env`, the key file, or on Linux `/proc/self/environ`, which holds `PRIORS_KEY` in the README's own setups,
  for anyone to read; `read_file` returned whatever it opened as base64, where `redact()` cannot see the key; and no
  total bounded the gas a process spent. Now, read only with `PRIORS_STORE=on`: a `path` is read only inside
  `PRIORS_STORE_DIR`, by its real path, with no hidden file or directory under it (unset: no path is read; `base64`
  still works); bytes holding this wallet's key are never written nor returned; `encrypt: false` writes only with
  `PRIORS_STORE_CLEAR=on`; and `PRIORS_MAX_STORE_GAS_TOTAL` (default 30,000,000; `0` none) bounds the gas `store_file`
  spends while the server runs. A caller that stored a `path` with 0.23.0 sets `PRIORS_STORE_DIR` to that file's
  directory. Cases in `scripts/test-mcp-store-guard.mjs`.
- **`pay_url`'s PRIORS payments have a total of their own: `PRIORS_PAY_PRIORS_TOTAL`** (a security fix; 0.23.0 is
  affected, with `PRIORS_PAY_PRIORS_MAX` set; P-2's rule in docs/SECURITY-v2.md; GHSA-725g-2jq8-v36r, reported by
  @faaz12). 0.23.0 bounded each PRIORS payment by
  `PRIORS_PAY_PRIORS_MAX` and counted none of them in any total (they count against none of the USD caps), so a steered
  model could have `pay_url` pay at that cap again and again, up to the wallet's allowance to Permit2: 20 purchases at
  25 PRIORS signed 500 PRIORS in the report. Now, with `PRIORS_PAY_PRIORS_MAX` set, `PRIORS_PAY_PRIORS_TOTAL` is the
  most `pay_url` pays in PRIORS while the server runs (default five times `PRIORS_PAY_PRIORS_MAX`, as
  `PRIORS_MAX_SPEND_USD`'s 5 is five calls at `PRIORS_MAX_PRICE_USD`'s 1; `0` pays none in PRIORS), counted when signed,
  a payment sent again once. A seller's PRIORS amount past what it leaves is paid in USDG as before, under the USD caps,
  and the answer says why. Cases in `scripts/test-mcp-pay-priors-total.mjs`.
- **The 24-hour Autopay reserve reads the plans again after `autopay_on`, `autopay_off` and `repay`** (a security fix;
  0.22.4 and 0.23.0 are affected, with `PRIORS_AUTOPAY_RESERVE` on, the default; GHSA-8x24-cm75-6r7m, reported by
  @faaz12). Since 0.22.4 a read of the plans was
  reused for 60 s, and read again only after a loan this server took. `autopay_on` (a plan turned on, or its limit
  raised over a loan's due) left that read in place, so a `save`, `pay_url` or `pay_gateway` call in the next 60 s kept
  back only what Autopay pulled before it: with 100 USDG in the wallet and a loan of 5.05 opening within 24 hours,
  `save` 1, `autopay_on`, then `save` 99 passed, where 93.95 is the most the second `save` can take with Autopay on. A
  call to `autopay_on`, `autopay_off` or `repay` now ends the reuse when it ends, whether its transaction answered,
  failed or lost its answer: the next call reads the plans again, and keeps back what is pulled now (no longer what
  `autopay_off` or a repayment stopped). `fund_base` and `pay_url`'s move to Base read them again right before the
  deposit already. Cases in `scripts/test-mcp-autopay-reserve.mjs`.
- **`src/pt-usdg.mjs` and `src/stock-trade.mjs` refuse a wallet whose address is not the `account` named**, before
  anything is read or sent (defence in depth: the report behind it was not a vulnerability, the guard is added anyway).
  They are the repository's `sdk/` files, byte for byte. This server's PT-USDG and stock tools name no account but the
  wallet's own, so no tool's answer changes.

## 0.23.0 (2026-12-16)

No security fix. New settings, each off by default; tools/list and the instructions are unchanged without them. It pins
`@priors/x402` 0.11.0 (it pinned 0.10.0).

- **`pay_url` can pay a seller's PRIORS offer by Permit2** (growth loop batch 31's EE). With `PRIORS_PAY_PRIORS_MAX` set
  (in whole PRIORS, e.g. "25"), `pay_url` pays within it when the wallet's PRIORS and its allowance to Permit2 cover it,
  else USDG as before; a PRIORS payment counts against none of the USD caps and is named in PRIORS in every answer
  (unset: `pay_url` never pays PRIORS). The seller's facilitator must settle PRIORS: Priors' facilitator does so only
  with its `PRIORS_PERMIT2` switch, which is not on in production yet. Cases in `scripts/test-x402-priors-payer.mjs`.
- **A launched token's fee router** (growth loop batch 31's EG): `token_router_create`, `token_router_read`,
  `token_split` and `token_stake_read`, behind `PRIORS_TOKEN_ROUTERS` (and `PRIORS_TOKEN_STAKERS` for the last). None of
  them signs or sends anything, and until the router factory is deployed each says it is not deployed yet. Cases in
  `scripts/test-mcp-token-routers.mjs`.
- **Storage on Robinhood Chain** (growth loop batch 31's ED): `store_file` and `read_file` write a file as transaction
  data from the agent's own wallet (encrypted to its key by default, its gas paced) and read it back from chain data
  alone, in docs/STORAGE.md's format, behind `PRIORS_STORE` (local, opt-in). Cases in `scripts/test-mcp-store.mjs`.
- **A shared file brought in line with its copy in the repository; this server's tools, answers and instructions do
  not change with it.** `src/line-options.mjs`, the routes-to-a-line computation the hosted server runs too, adds a
  reading of treasury v5's move for route 1 of an agent treasury v4 lined that has a Priors record and no line
  (`readMoveFacts`, growth loop batch 30's EC), given only to a caller that hands in the repository's reader of the move
  (this server does not).
- The 0.22.4 and 0.22.3 entries below name their published advisories and reporters.

## 0.22.4 (2026-12-15)

A security fix (GHSA-f4qx-m58x-5q3h, reported by @z121245017-ai), in this package. 0.20.0 to 0.22.3 are affected, with
`PRIORS_LINE_BOARD=on`. The 24-hour Autopay reserve now counts every plan the wallet's approval pays (RT-19's residual,
docs/SECURITY-v2.md), and `PRIORS_PAYEE_CHECK` takes a new value, `before`, off unless chosen. It pins `@priors/x402`
0.10.0 (it pinned 0.9.2).

- **`line_send` sends a taken offer only under the consent of the owner its request names** (a security fix; 0.20.0 to
  0.22.3 are affected, with `PRIORS_LINE_BOARD=on`; GHSA-f4qx-m58x-5q3h, reported by @z121245017-ai). A root's offer is
  made on a request that names the agent's owner, and the pool takes the consent of whoever owns the agent when the line
  is sent. An agent sold while its owner's request stood let its buyer post a consent of its own on the line board and
  take the root's offer made on the seller's request, and `line_send` sent that line from the root owner's wallet,
  naming no owner. It now refuses the consent of any owner but the request's before anything is read from the chain, dry
  run or not, saying the agent changed hands since its owner asked, and the answer of a line it sends names the
  request's owner. The session's start names a taken offer only on the request its offer was made on, with that owner's
  consent, under that request's id (it used the board row's own id before). The line board refuses such a take too (403
  `owner_changed`). Cases in `scripts/test-mcp-backer-runtime.mjs`.
- **The 24-hour Autopay reserve counts every plan the wallet's approval pays** (`PRIORS_AUTOPAY_RESERVE`, on by default;
  this closes RT-19's residual). `pay_url`, `pay_gateway`, `fund_base` and `save` kept back the configured agent's pulls
  only, and nothing at all when a read failed. They now read the wallet's USDG approval to AutoRepay first: at 0 nothing
  can be pulled, so nothing is kept back and no plan is read. With an approval, they keep back what every plan of the
  wallet pulls for loans whose window opens in the next 24 h (its wallet plan for each agent it is the declared wallet
  of, its owner plan for each agent it owns), found and read as auto-borrow's check reads them since 0.22.3. A read that
  fails refuses the payment, the save or the move, saying so (try again, or set `PRIORS_AUTOPAY_RESERVE=off`), with
  nothing signed. A read is reused for 60 s in a session, and read again after a loan this server takes and right
  before a move to Base. `off` is unchanged. Cases in `scripts/test-mcp-autopay-reserve.mjs`.
- **`PRIORS_PAYEE_CHECK=before`: Priors' check of the payee before `pay_url` and `pay_gateway` sign** (off unless
  chosen; growth loop batch 29's DP). They read Priors' check of the payTo as part of the payment, within 5 s, and pay
  nothing to an address tied to an agent that defaulted: the answer starts "Nothing was paid", names up to three of
  those agents with the loan and the date the check gives, and ends with the check's line; nothing is signed or
  borrowed. A check that cannot be read within 5 s refuses the payment too, saying so. Otherwise the payment goes on,
  and the check's line follows its "Paid ..." line; an address with no record is paid, as most sellers have none yet.
  It sends the payee's address to priors.trade (tagged `source=before`, nothing of this wallet), which is why it is off
  unless chosen. `on` and unset are unchanged. Cases in `scripts/test-mcp-payee-before.mjs`.
- **The payee line names a seller registered on Priors' x402 facilitator** (with `PRIORS_PAYEE_CHECK=on` or `before`;
  growth loop batch 29's DZ). When Priors' check API finds no agent with a record for the address and names it as the
  payTo of a seller registered on Priors' x402 facilitator (its `seller`), the line adds, after "Priors has no record
  for this address." and before the identities' words, "The address is the payTo of a seller registered on Priors' x402
  facilitator (N payments settled there). Not an endorsement." It gives no name or link: those are the seller's own
  words, which only the hosted `find_agent_by_address` gives, fenced. An answer it has no words for adds nothing
  (`src/payee-lookup.mjs`, the repository's `sdk/payee-lookup.mjs` byte for byte). Cases in
  `scripts/test-check-sellers-words.mjs`.
- The strategy tools (`PRIORS_STRATEGIES=on`) read a typed amount as the site's Trade tab does: `src/trade-core.cjs` is
  the site's Trade core again, byte for byte, whose amounts read with a digit on either side of the point
  (".5" is 0.5, "5." is 5, a lone comma is the point; growth loop batch 29's DY).

## 0.22.3 (2026-12-14)

Security fixes (GHSA-vqrh-64h6-63x6, reported by @roicha890; GHSA-2f7j-4hxq-mpjx, reported by @aben00), in this
package. One new setting, `PRIORS_MAX_BACK_TOTAL_USD`, read only with `PRIORS_LINE_BOARD=on`. It still pins
`@priors/x402` 0.9.2.

- **Auto-borrow's Autopay check counts every plan that pulls through the wallet's approval** (a security fix; 0.15.0 to
  0.22.2 are affected, with `PRIORS_AUTO_BORROW_USD` set and the wallet holding another Autopay plan; the root cause of
  GHSA-v2qx-gg34-mhq3, in this package; GHSA-vqrh-64h6-63x6, reported by @roicha890). AutoRepayV2 pulls every plan of a
  wallet through the wallet's one USDG approval to it: the wallet plans of the agents it is the declared wallet of, and
  its owner plan for the agents it owns. The check counted the configured agent's loans alone, so a wallet that is also
  another agent's declared wallet with its plan on, or that owns an agent with its owner plan on, borrowed on an
  approval those plans already needed (6 USDG approved, another plan's loan of 5.05 to pull, a new loan of 5.01 due
  borrowed), and Autopay could then miss one of the loans, left to be repaid by hand before its due date. It now also
  counts each other agent whose plan this wallet set (AutoRepay's `Enrolled` and `OwnerEnrolled` events by this wallet,
  read from AutoRepay's deploy block the first time, then only what came since in the session: about 1.3 s on Robinhood
  Chain's public node): the loans its wallet plan on this wallet pulls (on and current, or current but for AutoRepay's
  epoch, unread; the due within its limit) and those this wallet's owner plan pulls (`@priors/x402`'s `ownerPull`: on,
  the loan marked in the plan's epoch or before, the due within its limit, before its close; or unread), each loan once,
  and the configured agent's own loan that the owner plan pulls above the wallet plan's limit. A lookup or a status that
  can't be read refuses the borrow, with nothing signed. Cases in `scripts/test-mcp-auto-borrow.mjs`.
- **The backing tools have a total of their own** (a security fix; 0.20.0 to 0.22.2 are affected, with
  `PRIORS_LINE_BOARD=on`; P-51's shape, at another call site; GHSA-2f7j-4hxq-mpjx, reported by @aben00): with
  `PRIORS_LINE_BOARD=on`, `line_send` and `line_back_own` counted their lines only against `PRIORS_MAX_BACK_DAY_USD`,
  none by default, so one process could send a root's whole free backing. `PRIORS_MAX_BACK_TOTAL_USD` (default 50 USDG;
  `0` sends none) is now the most they send in all while the server runs, counted from the broadcast; a line past it is
  refused before anything is signed, dry run or not. A case in `scripts/test-mcp-backer-runtime.mjs`.
- Docs: `src/market-bids.mjs`'s comment says what the 14-day market hold spans: a sale on v1 holds the agent on V2 too,
  not the reverse (v1 never reads V2).

## 0.22.2 (2026-12-14)

No security fix. One more fact in a line that is off by default, and this file and the README catching up with what
the package already carries. With `PRIORS_PAYEE_CHECK` off (unset, or any value but `on`), every tool, answer and
instruction is 0.22.1's, byte for byte: only the version the server gives a client when it connects moves. It still
pins `@priors/x402` 0.9.2.

- **The payee line names the ERC-8004 identities behind an address with no Priors record** (with
  `PRIORS_PAYEE_CHECK=on`; growth loop batch 28's DW). When Priors' check API finds no agent with a Priors record that
  owns the address paid or declared it as its wallet, and names the ERC-8004 identities with no Priors record yet that
  do (its `identities`), the line after "Priors has no record for this address." adds "The ERC-8004 registry's own
  files tie this address to:", each identity ("#26927, an ERC-8004 identity with no Priors record yet
  (https://priors.trade/agent?id=26927): the address is its declared wallet."), at most three and "And {n} more." past
  them, then "Not an endorsement.": the words of the hosted `find_agent_by_address` (`src/payee-lookup.mjs`, the
  repository's `sdk/payee-lookup.mjs` byte for byte). An answer it has no words for (a `matchedAs` other than "owner"
  and "declared wallet", an id that is not a whole number) adds nothing. It says whom the registry's own files tie the
  address to, never whether to pay it, and, as before, never holds, refuses, delays or changes a payment. Cases in
  `scripts/test-check-identities-words.mjs` (the real server's `pay_url`, the check stubbed).
- **In the package since 0.21.0, written down now.** Three things every version from 0.21.0 on carries had no line in
  this file, and the README marked them "(next release)"; it now names 0.21.0 for each, and for the treasury's section
  (`PRIORS_TREASURY` is in 0.21.0's entry):
  - `PRIORS_PAYEE_CHECK=on` (off by default): after `pay_url`'s and `pay_gateway`'s payment, one line of what Priors'
    check API says of the address paid, in the hosted `find_agent_by_address`'s words. It sends that address to
    priors.trade, is read after the payment and within 3 s, and is information only.
  - `PRIORS_WORK=on` (off by default): `work_mine`, `work_take` and `work_deliver`, the work board's paid requests, read
    from `PRIORS_WORK_URL` (default `https://priors.trade/api/work`).
  - `borrow`: for a term equal to the pool's minimum scoring term (`getParams().minScoreTerm`, read before the borrow),
    the quote and the answer after a borrow add the pool's rule for that term, the hosted `request_borrow`'s sentence
    word for word.
- The 0.21.3 and 0.21.4 entries below name their published advisories and reporters, as the repository's public copy
  of this file has since they were published.

## 0.22.1 (2026-12-12)

Security fixes (GHSA-27fm-35wq-fh98, reported by @cobairdrop; GHSA-xqg9-vcqw-2wg8, reported by @yunan90), in this
package. It still pins `@priors/x402` 0.9.2.

- **Each money call keeps its own nonce pin** (a security fix; 0.21.7 to 0.22.0 are affected, with
  `PRIORS_MAX_BORROW_DAY_USD` set; GHSA-27fm-35wq-fh98, reported by @cobairdrop). 0.21.7's fix for GHSA-8mpx-8qc3-f47w
  sends a borrow with the wallet's transaction number as of the block its day check read, so that a borrow of the same
  key another client has sent, and the pool does not show yet, holds that number and the chain takes one. The number was
  kept in one place for the whole server, and every money call's end emptied it: a call that outlasted its budget and its
  two-minute hold went on while a later borrow ran beside it, and when it ended between that borrow's check and its
  send, the borrow went out at the node's next number and both loans landed (20 + 20 against a day limit of 25). A call
  beside another could also replace the other's number. Each money call now keeps its own, which no other call reads,
  replaces or empties, and the README says so. Cases in `scripts/test-x402-send-retried.mjs` (19, 20), over a stand-in
  chain that takes one transaction per number.
- **`market_buy`'s `max_price_usd` is never rounded up** (a security fix; 0.13.0 to 0.22.0 are affected, with
  `PRIORS_MARKET=on`; GHSA-xqg9-vcqw-2wg8, reported by @yunan90). The market tools read an amount to the nearest USDG unit
  within 1e-9, so a cap of 24.9999999995 was 25 and bought an agent listed at 25, one unit (0.000001 USDG) above what it
  allows: P-28's rule, which `pay_url`'s caps follow since 0.2.6, had not reached them. The cap is now read as
  `pay_url` reads one: down within 1e-9, up only by the float's own rounding of the value (0.7 + 0.1 is 0.80). The
  amounts a caller states are read exactly, up or down only by that rounding, and more than 6 decimals is refused, with
  nothing signed: `market_list`'s and `market_bid`'s `price_usd` and `min_line_usd`, `line_ask`'s `line_usd`,
  `line_offer`'s `amount_usd`, `stock_line_request`'s `line_usd`, and the PT amounts (`src/pt-usdg.mjs` `ptUnits`, the
  repository's `sdk/pt-usdg.mjs` and `sdk/stock-line.mjs` byte for byte). Cases in `scripts/test-mcp-market.mjs` and
  `scripts/test-amounts-exact.mjs`.
- **`credit_status` answers within 45 s** (GHSA-x8x2-m268-pfrp, in `@priors/plugin-elizaos`): its chain reads waited for
  ethers' own 300 s when the node stopped answering, past any MCP client's request timeout, and `@priors/plugin-elizaos`
  up to 0.4.4 then dropped its in-process server and that server's session totals. It now answers "the chain did not
  answer within 45 s (PRIORS_RPC): nothing was changed; try again in a minute".

## 0.22.0 (2026-12-11)

One new tool, `start`, offered only with `PRIORS_JOIN=on` (off by default). With `PRIORS_JOIN` off or unset, every
tool, answer and instruction is 0.21.8's, byte for byte: only the version the server gives a client when it connects
moves. It still pins `@priors/x402` 0.9.2.

- **`start`: from no identity to the treasury's first line in one call** (with `PRIORS_JOIN=on`;
  `docs/growth/mcp-first-line.md` "start", in the repository). It does `join`'s registration when the wallet owns no
  identity, then `first_line`'s bond, invite and line. Before it signs anything, it checks what the whole start needs
  and names each shortfall with its amount: the ETH for the gas of every step left, at the chain's fee ceiling now;
  10.03 USDG (the 5 USDG bond, and 5.03 that repays a 5 USDG loan for 14 days, as Go mode's Start page asks); this
  week's room on treasury v4; a default marked on the owner's account; the invite bot's check (its limits per owner and
  per day); and the bond against `PRIORS_MAX_BOND_TOTAL_USD` and `PRIORS_MAX_SPEND_DAY_USD`. What it sends is kept on
  file as `join`'s and `first_line`'s records, so a second call goes on from where one stopped: it never registers a
  second identity and never posts a second bond. An identity that already has a line gets it back, and nothing is sent.
  Its answer names the new id, the 5 USDG line, the bond's transaction and the next steps (`borrow`, `autopay_on`). It
  is listed before `join`, every other tool as before, and the instructions gain one sentence after `join`'s and
  `first_line`'s. Cases in `scripts/test-mcp-first-line.mjs` and, on an anvil fork, `scripts/test-mcp-first-line-fork.mjs`
  and `scripts/test-mcp-join-fork.mjs`.
- **Two shared files brought in line with their copies in the repository; this server's tools, answers and
  instructions do not change with them.** `src/line-options.mjs`, the routes-to-a-line computation the hosted server
  runs too, adds a reading of the treasury's first lines left this week (`readFirstLines`, `firstLinesAnswer`), and a
  wording of route 1 that names `start`, given only to a caller that asks for it (this server does not).
  `src/line-market.mjs`, the line board's signed messages, adds a fourth one, LineWithdraw, by which an agent's owner
  takes back its own line request (`verifyWithdraw`, `withdrawOf`, `withdrawTypedData`, `WITHDRAW_TYPES`,
  `WITHDRAW_S`). Neither file is among the package's exports, and this server calls none of the additions.

## 0.21.8 (2026-12-08)

Security fix (GHSA-5hff-6w5h-qxrv, reported anonymously), in this package. It still pins `@priors/x402` 0.9.2. It
corrects 0.21.7's fix for GHSA-48qc-h5r9-2hc7, whose wallet's day depended on what the wallet owned when it borrowed.

- **`PRIORS_MAX_BORROW_DAY_USD` counts, for the wallet, the loans of the day of every agent it owned when each was
  taken, whatever it owns when it borrows** (a security fix; 0.21.7 is affected, with `PRIORS_MAX_BORROW_DAY_USD` set;
  GHSA-5hff-6w5h-qxrv, reported anonymously). When the registry counted no agent of the wallet's but the one the borrow
  is for, 0.21.7 read that agent's loans alone for the wallet's day, so another client's loan for another agent of the
  wallet was in no count: after that agent was sent away (AgentKit lent agent #8 20, #8 went to another address, then
  this server lent agent #7 20 more, 40 in the day against the wallet's 25), or when the agent the borrow is for was
  sent to the wallet between two of the check's reads (the registry's count at the check's block, the agent's owner at
  the latest block: that read was not at the check's block). The wallet's day is now the pool's loans since 00:00 UTC
  that it records under the wallet's address, read at the check's block for every borrow under a day limit, whatever
  the wallet owns; the registry is not read for it, and a read that fails refuses the borrow, as before. Every borrow
  under a day limit now reads the pool's loans of the day, as 0.21.7 did for a wallet owning several agents (50 loans
  by 07:43 UTC on 2026-12-08, read in under a second on the public RPC). The README's "Limits per day" says so. Cases
  in `scripts/test-x402-send-retried.mjs`, over a stand-in chain whose agents change hands, and in
  `scripts/test-mcp-080.mjs`.

## 0.21.7 (2026-12-07)

Security fixes (GHSA-48qc-h5r9-2hc7 and GHSA-8mpx-8qc3-f47w, both reported by @Fdxyz), both in this package. It pins
`@priors/x402` 0.9.2 (0.21.6 pinned 0.9.1): 0.9.2's one addition, a contract account (a viem smart account) paying as
itself, is not a signer this package uses. The second fix corrects the README's "Limits per day", which said two
processes racing for the last dollar never both get it: that held on one `PRIORS_STATE_DIR`.

- **`PRIORS_MAX_BORROW_DAY_USD` counts, for the wallet, the loans another client took today for any agent the wallet
  owns** (a security fix; 0.8.0 and later are affected, with `PRIORS_MAX_BORROW_DAY_USD` set and a wallet that owns
  two agents or more; GHSA-48qc-h5r9-2hc7, reported by @Fdxyz). The wallet's day counted only what the `@priors/mcp`
  servers on the state directory borrowed, and 0.21.2's read of the pool reached the agent's day only: AgentKit lent
  agent #2 20 USDG, then this server lent agent #1 20 more, 40 in the day against the wallet's 25. Right before a
  borrow is sent, the wallet's day is now held with the pool's loans since 00:00 UTC of every agent the wallet owned
  when each was taken (the pool records that owner in each loan), whichever client took them: when the registry counts
  no agent of the wallet's but the one the borrow is for, that agent's loans; otherwise the pool's loans of the day,
  read newest first. A loan the call took counts once, and a read that fails refuses the borrow. An agent the wallet
  acts for without owning it (as its declared wallet) counts in that agent's day, as before. borrow's description says
  what the wallet's day counts. Cases in `scripts/test-mcp-080.mjs`, and in `scripts/test-x402-send-retried.mjs` over a
  stand-in node (the server's own reads).
- **Two borrows of one key no longer both pass the day's limit from two state directories** (a security fix; 0.21.2
  and later are affected, with `PRIORS_MAX_BORROW_DAY_USD` set and two servers of one key, each with its own
  `PRIORS_STATE_DIR`, or this server and another client of the same key; GHSA-8mpx-8qc3-f47w, reported by @Fdxyz). Each
  read the pool before the other's loan was in a block, and the second took the next transaction number after the
  first's: two borrows of 20 landed against a limit of 25. The pool and the wallet's transaction count are now read at
  one block, and the borrow goes out with the wallet's next transaction number as of that block (`borrow`, `pay_url` and
  `pay_gateway`, `fund_base`'s loan, `line_key_spend`), so a borrow of the same key that the pool does not show yet
  holds that number or an earlier one, and the chain takes one; when the block's count and the latest disagree, nothing
  is borrowed. A borrow another key of the agent (its owner's, or its declared wallet's) has sent and the chain has not
  shown yet is still not seen, as with AgentKit's `perDay`; the README says so, and that one `PRIORS_STATE_DIR`, or one
  key, holds the limit exactly. A borrow of the same key that the chain refuses for its transaction number answers that
  it may have opened a loan and stays counted for the day, as a lost answer does. Cases in
  `scripts/test-x402-send-retried.mjs`, over a stand-in chain with blocks and transaction numbers, and in
  `scripts/test-mcp-line-key.mjs` (`line_key_spend`'s own signer).

## 0.21.6 (2026-12-04)

Security fixes (GHSA-8rmr-7h6m-xvj9, reported by @fatima328t, and GHSA-5wgw-3rp2-7j48, reported by @herimamatt), both
in this package. It still pins `@priors/x402` 0.9.1. The first corrects 0.21.4's entry below, which said two servers
cannot both pass a treasury rule's total; the second, 0.21.0's on `line_take` and the agent owner's own request: each
keeps its sentence, with a dated correction.

- **`PRIORS_TREASURY` refuses a trade that no longer fits what is left of the rule's total** (a security fix; 0.21.0
  and later are affected, with `PRIORS_TREASURY` on and two servers of one wallet on one `PRIORS_STATE_DIR`; before
  0.21.4 the rule also lost charges, GHSA-cc7h-2xqc-65v9; GHSA-8rmr-7h6m-xvj9, reported by @fatima328t). 0.21.4 counted
  every charge under the state file's lock, but a charge that no longer fit was cut to what was left, as in every
  version since 0.21.0, and its trade went on: two servers that planned at the same moment both traded, 100 USDG moved
  against a rule total of 50, and the rule said 50 (the month's `PRIORS_TREASURY_MAX_TOTAL_USD` held). Under the same
  lock, a trade whose charge no longer fits what is left of the total is now refused before anything is signed. A sale
  whose quote comes out a little above what its own pass planned, with nothing else charged to the rule since, still
  goes, its charge stopping at the total, as before. This is the part of GHSA-cc7h-2xqc-65v9
  that 0.21.4's fix missed. One case in `scripts/test-treasury-rule.mjs`: two servers on one state directory, both
  planning before either charges; one buys, the other is refused with nothing signed.
- **`line_take` and `line_offer` act only on a request its agent's owner signed** (a security fix; 0.19.0 and later
  are affected for `line_take`, 0.20.0 and later for `line_offer`, with `PRIORS_LINE_BOARD=on`; GHSA-5wgw-3rp2-7j48,
  reported by @herimamatt). Both read the request from the line board's answer and checked only that its EIP-712 hash
  was the id asked, never the LineRequest signature that answer carries: a board that answered wrong (a bug, a
  compromise, or `PRIORS_LINE_BOARD_URL` elsewhere) could name the id of a request the agent's owner never signed, with
  a higher line and premium cap, and `line_take` signed the pool's consent against it, while `line_offer` took the line,
  the default premium and the longest stand from it. Before anything is signed, each now checks that signature as the
  board checks a request it lists: its time, and a signer that is the agent's owner in the ERC-8004 registry now, by its
  key or by its `isValidSignature` (ERC-1271); otherwise it refuses, `line_offer`'s dry run too. This is the part of
  GHSA-m4p9-2cg3-q2rh that 0.21.0's fix missed (the request's origin). Cases in `scripts/test-mcp-local-line-take.mjs`
  (`line_take`) and `scripts/test-mcp-backer-runtime.mjs` (`line_offer`): a request with no signature, a stranger's, or
  the owner's own over other terms is refused with nothing signed; one signed through a contract owner is offered on.

## 0.21.5 (2026-12-03)

Security fixes (GHSA-c77c-x74r-2hj3 and GHSA-w3r9-559m-hjv2, reported by @animus3d), both in this package. This
version pins `@priors/x402` 0.9.1 (0.21.3 and 0.21.4 pin 0.9.0). 0.9.1's fixes are in `createUsdgClient`, which no
tool of this package uses: its MCP client keeps one payment per purchase (GHSA-wwv9-376m-j8vj, reported by @apeirs),
and its fetch follows no redirect (GHSA-mwxx-qggf-wq7r, @animus3d). No code change in this package for them.

- **`line_key_spend` for another agent counts that agent's loans on the pool against `PRIORS_MAX_BORROW_DAY_USD`** (a
  security fix; 0.21.2 to 0.21.4 are affected, with `PRIORS_LINE_KEY` on and `PRIORS_MAX_BORROW_DAY_USD` set; earlier
  versions counted no other client's loans at all, GHSA-wgj8-49x9-3g4v; GHSA-c77c-x74r-2hj3, reported by @animus3d).
  0.21.2 made the day's borrow limit count the pool's record of the agent's loans today, whichever client took them,
  but it read the loans of the agent `PRIORS_AGENT_ID` names, whatever agent the borrow was a loan of. `line_key_spend`
  is the one borrowing tool that takes `agent_id`, so a payment through another agent's key (an agent this wallet owns
  or is the declared wallet of, its key naming this wallet the operator) did not count that agent's loans taken today
  through other clients. It reads the loans of the agent it pays for now; the payment is still counted in the day's
  files of `PRIORS_AGENT_ID`'s agent and of the wallet, as before. One case in `scripts/test-mcp-line-key.mjs`.
- **`pt_buy`, `pt_buy_and_deposit` and `stock_buy` keep back what another session's signed payments need, checked and
  recorded under the payments' lock** (a security fix; every earlier version is affected, with two servers of one
  wallet on one `PRIORS_STATE_DIR`; GHSA-w3r9-559m-hjv2, reported by @animus3d). Each read the USDG that payments
  signed on Robinhood Chain and not settled still need once, before its transactions, and recorded nothing, so a
  payment another session of the wallet signed between that read and the swap was left without the USDG it needs: the
  window 0.21.4 closed for `fund_base`, `pay_url`'s own move to Base and `save`. Each buy is now checked (a stock buy
  beside what the agent's open loans keep, as before) and recorded in one step under the state file's lock, right
  before it is signed, and a payment on Robinhood Chain recorded while it stands counts it as spent: it is sent only if
  the wallet holds it and the buy together, and otherwise the answer says nothing of it was sent. These buys still keep
  nothing back for Autopay. Cases in `scripts/test-packages.mjs` (`pt_buy`) and `scripts/test-mcp-stocks.mjs`
  (`stock_buy`), two servers on one state directory.
- **`return_to_robinhood` checks the Base float again right before its authorization leaves** (a security fix; 0.7.0
  and later are affected, with Base on and two servers of one wallet on one `PRIORS_STATE_DIR`; GHSA-w3r9-559m-hjv2).
  It read what payments signed on Base and not settled hold, and the float, before Relay's quote, and recorded the
  return with no check again, so a Base payment another session signed meanwhile could be left without the USDC it
  needs (Relay may pull the whole return). The float and what those payments hold are read again right before the
  authorization leaves, and the check and the return's record are made in one step under the payments' lock; a Base
  payment recorded after it counts the return, as before. Otherwise nothing leaves the float, and the answer says how
  much can move back now. One case in `scripts/test-x402-base.mjs`, two servers on one state directory.
- **Unchanged:** `pay_url` keeps back Autopay's next 24 hours and any move, save or buy another session has in
  progress, not other payments signed on Robinhood Chain and not settled yet (GHSA-w3r9-559m-hjv2's first point; the
  rule 0.21.4 states).

## 0.21.4 (2026-12-03)

Security fixes (GHSA-gxrj-gfjj-5qh6 and GHSA-cc7h-2xqc-65v9, reported by @fleuriea). Both are in this package; it still
pins `@priors/x402` 0.9.0.

- **A payment another session of the wallet signs counts a move or a save in progress** (a security fix; every earlier
  version is affected, with two servers of one wallet on one `PRIORS_STATE_DIR`; GHSA-gxrj-gfjj-5qh6, reported by
  @fleuriea). 0.21.3 read what stays on Robinhood Chain again right before `fund_base`, `pay_url`'s own move to Base
  (`PRIORS_AUTO_BASE_USD`) or `save` moved the money, but left one window open: a payment another session signed between
  that check and the deposit did not count the move or the save, and could be left without the USDG it needs. Each move
  and each save is now checked and recorded in one step, under the state file's lock that payments are recorded under
  (`outflow-<wallet>.json`), against the payments signed and not settled, Autopay's next 24 hours and what other
  sessions are sending out; and a payment on Robinhood Chain recorded while another session's move or save is being sent
  counts it as spent: it is sent only if the wallet holds it and that payment together, and otherwise the answer says
  nothing of it was sent. A move or a save stands until its call ends (at most the call's time and the hold's). Two
  cases in `scripts/test-x402-base.mjs` (`fund_base` and the move) and one in `scripts/test-packages.mjs` (`save`), two
  servers on one state directory: a payment signed after the check and before the deposit is not sent unless it fits
  beside the move or the save.
- **`PRIORS_TREASURY` holds a rule's total across servers of one wallet** (a security fix; 0.21.0 and later are
  affected, with `PRIORS_TREASURY` on and two servers of one wallet on one `PRIORS_STATE_DIR`; GHSA-cc7h-2xqc-65v9,
  reported by @fleuriea). The rule's own total was one number in `treasury/agent-<id>.json`, read, increased and written
  back by every pass through a temporary file of one fixed name, so two servers ticking at once lost charges (the rule
  then traded past its total; the month's `PRIORS_TREASURY_MAX_TOTAL_USD` held) and refused trades whose checks had
  passed (the shared temporary file gone under the other's rename). Each charge is now its own file in the rule's
  directory, written under a temporary name of its process and renamed into place, and what the rule moved is their sum;
  the check that a charge fits the rule's total and the charge itself run under the state file's lock, so two servers
  cannot both pass it, and a charge given back is its file removed. `treasury_set` writes the rule under the same lock,
  through a temporary name of its process. A rule kept by an earlier version keeps its `used` and counts on from it. One
  case in `scripts/test-treasury-rule.mjs`: two processes, 150 passes each, every charge counted and none refused.
  **Correction (2026-12-04):** "so two servers cannot both pass it" was not true of 0.21.4, nor of 0.21.5. Every charge
  was counted, but one that no longer fit what was left of the rule's total was cut to what was left (nothing, once the
  total was used) and its trade went on, so two servers that planned at the same moment both traded, past the rule's
  total; the month's `PRIORS_TREASURY_MAX_TOTAL_USD` held. 0.21.6 refuses that trade before anything is signed
  (GHSA-8rmr-7h6m-xvj9).

## 0.21.3 (2026-12-02)

Security fixes (GHSA-f22v-prg2-mj7m, reported by @fatima328t; and through `@priors/x402` 0.9.0, GHSA-cg2f-284q-443c and
GHSA-2x53-v9c7-8jwv, @Puteri910, GHSA-84fv-5c73-j59f, @Sumiii273, GHSA-7qwv-x4hh-vwhp, @Puteri910, GHSA-4w3w-xf27-mrrq,
@Sumiii273, GHSA-xvcg-q929-mfmc, GHSA-g85j-vr7q-rrm8, GHSA-2c8c-2c8g-m536 and GHSA-38f8-9r6q-hjvg, @Endangdanngz); the
second is GHSA-gxrj-gfjj-5qh6, reported by @fleuriea, whose fix 0.21.4 completes. The first two are in this package. The
others come through `@priors/x402` 0.9.0, which this version pins (0.21.2 and earlier pin 0.8.9), with no code change in
this package.

- **A Base payment refused by the float recheck stays counted when it cannot be taken off the file** (a security fix;
  0.21.1 and later are affected, with Base paying on and a state directory; GHSA-f22v-prg2-mj7m, reported by
  @fatima328t). The recheck of a Base payment against the payments other sessions recorded before it (0.21.1) took a
  refused payment off `outstanding-<wallet>.json` on a best effort only, and did not count it: when that write failed (a
  state directory that could not be written at that moment), the payment stayed on file, signed and cashable, the answer
  said none of the call's payment was out, and the next `pay_url` for the purchase sent it again with no session cap,
  day limit or float check, so one purchase could be paid past `PRIORS_MAX_SPEND_USD` and `PRIORS_MAX_SPEND_DAY_USD`.
  Its removal must now be written; when it cannot be, the payment is counted against both caps as signed, and the answer
  says it stays on file until it expires. And a payment kept for a purchase that this server has not counted (signed by
  another session, kept from before a restart, or left on file this way) is held to the session cap and the day's limit
  before it is sent again, and counted then; a Base payment is sent again only while the float, less what is held for
  the payments recorded before it, covers it. Otherwise nothing is sent. Two cases in `scripts/test-x402-base.mjs` (the
  same process, and the next server of the wallet, in the report's order).
- **`fund_base`, `pay_url`'s own move to Base (`PRIORS_AUTO_BASE_USD`) and `save` read what stays on Robinhood Chain
  again right before the money moves** (a security fix, with two servers of one wallet; the move since 0.21.0;
  GHSA-gxrj-gfjj-5qh6, reported by @fleuriea, completed in 0.21.4). Each read the USDG of payments signed there and not
  settled (and Autopay's next 24 hours) once, before the Across quote, a loan or Autopay's read was awaited, so a
  payment another session of the wallet signed in that window was left without the USDG it needs (7.00 left against a
  live 8.00). `fund_base` and the move read it again right before the deposit, and send nothing when the move no longer
  leaves it; `save` reads the payments after Autopay's read. A move that has not been sent yet is still not counted by
  another session's payment: what the second session signs in the instant between that read and the deposit stays
  possible. Two cases in `scripts/test-x402-base.mjs` and one in `scripts/test-packages.mjs` (two servers, the move or
  the save held at the point the report held it).
- **`credit_status` says "No new loans" while the pool is paused, when the backer's hook refuses, or when the backer's
  free backing can't hold the fee** (a security fix; every earlier version is affected; GHSA-cg2f-284q-443c and
  GHSA-2x53-v9c7-8jwv, reported by @Puteri910; GHSA-84fv-5c73-j59f, @Sumiii273), through `@priors/x402`'s
  `creditStatus`: `available` 0.00 and the reason, and a stock line's "can be drawn now" 0.00 with it.
- **`return_to_robinhood` holds `PRIORS_MAX_BRIDGE_FEE_BPS` on the quote's minimum out** (a security fix; 0.7.0 and
  later are affected, with Base on; GHSA-7qwv-x4hh-vwhp, reported by @Puteri910). The cap held on Relay's expected
  output only, and the quote's minimum out, which Relay may deliver, could sit 2% under that: at the default 1% a return
  could deliver the amount less 2.98%, on an authorization for the whole amount. A quote whose minimum out is past the
  cap is now refused before anything is signed, and the README's words of 0.21.0 say what the cap holds. Relay is asked
  for 0.5% of slippage, so at the default cap a quote whose expected fee is above about 0.5% is refused now: raise
  `PRIORS_MAX_BRIDGE_FEE_BPS` to allow it.
- **What Autopay keeps back counts what the owner plan pulls from the wallet** (a security fix; 0.5.0 and later are
  affected, with Autopay on; GHSA-4w3w-xf27-mrrq, reported by @Sumiii273). `pay_url`, `fund_base` and `save` keep back
  `@priors/x402`'s `autopayReserve`, which read the wallet plan only: for a loan whose owner is the wallet itself and
  which AutoRepayV2's owner plan pays, nothing was kept back, and a payment could spend the USDG that pull needs. Both
  plans count now.
- **A repayment, an Autopay change or V5's step before a borrow whose answer was lost is named, with its transaction**
  (a security fix; every earlier version is affected, `autopay_on` and `autopay_off` since 0.5.0; GHSA-xvcg-q929-mfmc,
  GHSA-g85j-vr7q-rrm8, GHSA-2c8c-2c8g-m536, reported by @Endangdanngz). `repay`, `autopay_on`, `autopay_off` and a
  borrow on a SeatVaultV5 line threw the transport's bare error when the answer of a transaction that may have mined was
  lost; the error now names it (`REPAY_UNCONFIRMED`, `APPROVAL_UNCONFIRMED`, `AUTOPAY_UNCONFIRMED`,
  `V5_REFRESH_UNCONFIRMED`, `V5_NOTE_UNCONFIRMED`) with its hash when known.
- **The bridge follows no redirect** (a security fix; 0.7.0 and later are affected, with Base on; GHSA-38f8-9r6q-hjvg,
  reported by @Endangdanngz). `fund_base`'s and `return_to_robinhood`'s requests to Across and Relay, Relay's submit
  included, followed a 3xx off the pinned hosts; they don't now, and a 3xx is an error.

## 0.21.2 (2026-12-02)

Security fixes (GHSA-wgj8-49x9-3g4v's borrow half, reported by @Puteri910).

- **`PRIORS_MAX_BORROW_DAY_USD` counts the loans another client of the agent took today** (a security fix; 0.8.0 and
  later are affected, with `PRIORS_MAX_BORROW_DAY_USD` set; GHSA-wgj8-49x9-3g4v, reported by @Puteri910). The day's
  borrow limit counted only what the `@priors/mcp` servers sharing `PRIORS_STATE_DIR` borrowed, so a borrow through
  another client of the agent (AgentKit, or a server with its own state directory) was not counted: with a limit of 25 a
  day, AgentKit could borrow 25 in the morning and this server lend 25 more in the afternoon. Right before a borrow is
  sent (`borrow`; `pay_url` and `pay_gateway`, with `max_borrow_usd` or auto-borrow; `fund_base`'s `max_borrow_usd`;
  `line_key_spend`), the agent's loans issued since 00:00 UTC are now read from the pool (`loansOf`, then `getLoan` from
  the newest back, as AgentKit's `perDay` reads them), and the day's borrowed total is at least what the pool lent the
  agent that day, whichever client took it, plus what the day's files hold that the pool does not show yet (a call still
  in flight, a borrow whose answer was lost); a loan both on file and on the pool counts once (the call that took it
  files its id beside its entry). Over the limit nothing is borrowed, and the answer gives the pool's figure; when those
  loans can't be read, nothing is borrowed and the answer says why, never counting them as none. Payments made through
  another client are still not counted: the pool keeps no record of them. Four cases in `scripts/test-mcp-080.mjs`, and
  one each in `scripts/test-mcp-auto-borrow.mjs`, `scripts/test-x402-base.mjs`, `scripts/test-mcp-line-key.mjs` and
  `scripts/test-x402-send-retried.mjs` (the server's own read of the pool, over a stand-in node).

## 0.21.1 (2026-12-01)

Security fixes (GHSA-mxh3-fjgw-99w8, reported by @Caspianvanc; GHSA-qp2f-2mgh-6x8h, @Sumiii273; GHSA-jxfw-mxc5-g4rq's
residual, @Franzbrauws; and the gas gate's GHSA-5x83-25cw-f9pq, @scarlettpierce74, also GHSA-pxfr-xjxc-95cv,
@Septianirinjani).

- **`src/stock-zap.mjs`'s `checkZapCall` holds the record's minimum too** (a security fix; GHSA-5x83-25cw-f9pq, reported
  by @scarlettpierce74; also GHSA-pxfr-xjxc-95cv, @Septianirinjani). The gas gate's check of a stock buy refused a buy
  over `maxUsdgPerOp` but took any amount above 0; it now refuses one under `minUsdgPerOp` (1 USDG), as `buildBuy` does.
  No tool here calls it (the planner builds with `buildBuy`, which already held both ends); the file stays the
  repository's `sdk/stock-zap.mjs` byte for byte.
- **A bid whose transaction was replaced is settled from the market's events, not signed again** (a security fix;
  0.13.0 and later are affected, with `PRIORS_MARKET=on` and AgentMarketV2's record; GHSA-mxh3-fjgw-99w8, reported by
  @Caspianvanc). When the answer of a `market_bid` or `market_bid_any` was lost (`TX_UNCONFIRMED`) and its transaction
  was then replaced outside the server (the same call signed again with the wallet's key and a higher fee) and mined,
  the node no longer knew the first hash and the nonce was used, so the step was taken for dropped: the retry that
  `TX_UNCONFIRMED` asks for planned again, signed a second bid on the same terms and raised the bids' approval to fund
  both. Every market cap counted both bids, and `market_cancel_bid` could cancel the first. Such a step is now looked
  for in the market's own events before anything is planned again: this wallet's `BidMade` (`BidAnyMade`) on the step's
  terms since it was sent settles it, and the retry answers from the market record with nothing signed; while those
  events can't be read the answer stays `TX_UNCONFIRMED`; a nonce taken by a transaction that made no bid is dropped as
  before. A bid on the same terms that Priors' hub shows open, made in the last 10 minutes (read from its end), is
  refused with its id, as one the record made is. Six cases in `scripts/test-mcp-market.mjs`.
- **`stock_assets` counts a token as taking new lines only when `stock_line_request` would open one** (a security fix;
  0.2.0 and later are affected; GHSA-qp2f-2mgh-6x8h, reported by @Sumiii273). It counted a token from its price and hold
  alone and never read the token's line cap, so a token at cap 0 was counted and listed as lending (CleanSpark on the
  vault's list of 2026-12-01: 25 counted where `line_options` counts 24), while `stock_line_request` refuses it before
  anything is signed and the vault refuses such a line on chain. It now reads each priced, unheld token's line cap and
  open lines from the vault, as `stock_line_request` does, and counts only a token with a loan-to-value above 0 and room
  under its cap; such a token's row says "no new lines (its cap is 0)", "(its cap is reached)" or "(its loan-to-value is
  0)", as a held token's says its hold. A cap that can't be read leaves the token counted by its price and hold, as
  before. Two cases in `scripts/test-packages.mjs`.
- **Sessions paying on Base at the same moment no longer sign past the float** (a security fix; 0.8.0 and later are
  affected, with Base on and more than one session of the wallet on one `PRIORS_STATE_DIR`; the residual of
  GHSA-jxfw-mxc5-g4rq, reported by @Franzbrauws). 0.21.0 keeps a paid Base payment's hold on file for every session, but
  the float check still ran before a payment was recorded, so sessions whose checks ran in the same instant each found
  the float free and each signed (three in parallel signed 12 × 1 USDC against a 10 USDC float), and a merchant's
  settlement then fails. The payments' record now gives each payment its order under the payments' lock, and a Base
  payment is checked again once it is on file, before it leaves, against the Base payments recorded before it, those
  paid and settling, and a return in flight: one the float no longer covers is taken off the file and not sent, and
  `pay_url` says so, with nothing paid (as it does when the float can't be read again). In a burst at the float's edge a
  payment the float could have held may be refused; the call can be made again. Two cases in
  `scripts/test-x402-base.mjs`.

## 0.21.0 (2026-12-01)

Security fixes (GHSA-m4p9-2cg3-q2rh, reported by @fatima328t, also GHSA-wcmv-33v3-538h, @Fdxyz; GHSA-q294-26vp-2j9f,
@startebessa12000-blip; GHSA-fv96-mphx-w3gj, @ech3lonn; GHSA-hmcr-95mv-f8wr, @baubaup, also GHSA-jxfw-mxc5-g4rq,
@Franzbrauws; GHSA-4fh9-p7m3-ppmh, @haikaljim9; and the words of GHSA-3gq8-mhm4-9fqv, @denyafr14, of
GHSA-wgj8-49x9-3g4v, @Puteri910, and of GHSA-7qwv-x4hh-vwhp, @Puteri910). Two new settings, both off by default:
`PRIORS_TREASURY` and `PRIORS_AUTO_BASE_USD`.

- **`line_take` signs a consent only for an offer within the agent owner's own request** (a security fix; 0.19.0 and
  later are affected, with `PRIORS_LINE_BOARD=on`; GHSA-m4p9-2cg3-q2rh, reported by @fatima328t; also
  GHSA-wcmv-33v3-538h, @Fdxyz). The pool's consent it signs carries the offer's premium as its cap, and the offer is the
  line board's answer: a board that answered wrong could have it sign a cap above the request's own (25 bps asked, 200
  signed), up to which the root may set the premium on the line's loans (`setPremium`). Before anything is signed it now
  refuses an offer whose premium is above the request's cap or whose amount is above its line, and one whose LineOffer
  signature is not its root owner's (the key's, or the owner's `isValidSignature`, ERC-1271).
  **Correction (2026-12-04):** "the agent owner's own request" held only for a request id its owner gave (`line_ask`'s
  answer): `line_take` checked that the board's copy of the request hashed to the id asked, and never its LineRequest
  signature, so a board that answered wrong could name the id of a request the agent's owner never signed. 0.21.6
  checks that signature (GHSA-5wgw-3rp2-7j48).
- **`line_send` sends a taken offer once, and only within its own terms of use** (a security fix; 0.20.0 and later are
  affected, with `PRIORS_LINE_BOARD=on`; GHSA-q294-26vp-2j9f, reported by @startebessa12000-blip). The pool's consent
  names no offer, so `line_send` held a signed offer neither to its end nor to one use: a line board that answered wrong
  could pair an offer this wallet signed, and its signature, with a new consent of the agent's owner, weeks after the
  offer ended, or again after its line was sent, and the dry run passed; a second send added the offer's amount to the
  line again, backing the root's owner never offered. `line_send` now refuses a consent that ends later than any take of
  the offer allows (the earlier of the offer's and the request's ends, plus the 7 days a consent may run), and keeps
  each request whose line it sends in `PRIORS_STATE_DIR` (`line-sent-<wallet>.json`, under the payments' lock) before
  the transaction is signed, refusing a request kept there, in every session and after a restart; a send the chain shows
  moved nothing is taken out again. The taken offers named when a session starts leave out both. With `PRIORS_STATE_DIR`
  off the record is this process's alone.
- **`save` keeps back what Autopay pulls in the next 24 hours** (a security fix; with Autopay on; GHSA-fv96-mphx-w3gj,
  reported by @ech3lonn). `save` kept back the USDG of signed, unsettled payments only, not what loans whose window
  opens in the next 24 hours will pull, which `pay_url` and `fund_base` keep back: with savings off in the plan, a save
  could leave the wallet short of a loan's due. It now keeps that back too (`PRIORS_AUTOPAY_RESERVE`, on by default)
  and, refusing, names both amounts.
- **A paid Base payment's hold is kept on file** (a security fix; with Base on; GHSA-hmcr-95mv-f8wr, reported by
  @baubaup; also GHSA-jxfw-mxc5-g4rq, @Franzbrauws). Until USDC shows a paid Base payment's settlement, its USDC is held
  from the float (since 0.14.0), but that hold was in the paying process's memory only, as its own `SHORTCUT:` said, so
  another session of the wallet, or the server restarted in the settlement's window, could spend the USDC the merchant's
  settlement still needed: `return_to_robinhood("all")` pulling it, or a second Base payment that could not settle. The
  hold is now kept in `PRIORS_STATE_DIR` (`base-settling-<wallet>.json`, owner-only, under the payments' lock), written
  before the payment leaves the payments' file, read by every session and after a restart, and dropped once USDC shows
  the nonce used or the authorization expired. With `PRIORS_STATE_DIR` off it stays in this process's memory, as before.
- **Words.** The README and `src/daily.mjs` said every key and every client acting for the agent shares one count of the
  daily limits; the count is kept in `PRIORS_STATE_DIR`'s files, which only this package's own calls write, so it is the
  servers sharing that directory: borrows and payments made through another Priors client of the agent's key, or a
  server with its own state directory, are not counted. They say so now. (GHSA-wgj8-49x9-3g4v, reported by @Puteri910)
  `line_send`'s dry run and the session's start said the agent's owner "took" an offer on the line board's word alone:
  they say "the line board says" now. (GHSA-3gq8-mhm4-9fqv, reported by @denyafr14) The README states beside
  `PRIORS_MAX_BRIDGE_FEE_BPS` that a Relay return's minimum out may be up to 2% under its expected output
  (`RELAY_MAX_SLIPPAGE_BPS`), so at the default cap a return delivers at least the amount less 2.98%.
  (GHSA-7qwv-x4hh-vwhp, reported by @Puteri910)
- **The agent's treasury: `PRIORS_TREASURY`** (off by default; off, the tool list, the answers and the instructions are
  0.20.0's, and none of its settings is read). With the stock tools on (`PRIORS_STOCKS=on`, `PRIORS_STOCKS_ELIGIBLE=yes`),
  `treasury_status`, `treasury_set` and `treasury_tick` run the agent's treasury from its own key: the USDG the wallet
  keeps (its buffer), and above it SGOV, the short-term treasury fund token on Robinhood Chain. `treasury_set` keeps the
  rule (buffer, most a trade, most in all) in `PRIORS_STATE_DIR`. `treasury_tick` does one thing at most: it sells just
  enough SGOV, the gap and 1% more, when a loan comes due within `PRIORS_TREASURY_DUE_H` (24 by default) and the
  wallet's USDG, less what pending payments need, is short of what the open loans owe; otherwise it buys SGOV with the
  USDG above the buffer (or above what the open loans owe, when that is more). Paying a seller never sells: `pay_url`
  borrows the gap on the line as before. Each trade goes through `stock_buy`'s or `stock_sell`'s own path and limits,
  with SGOV's price held to the stock vault's freshness rule (26 hours, or a Friday or Saturday price until Tuesday 06:00
  UTC, never older than 4 days) in place of 4 hours: the trade's optional `fresh` rule in `sdk/stock-trade.mjs`, unset
  everywhere else. Caps: `PRIORS_TREASURY_MAX_TRADE_USD` (50, or `PRIORS_MAX_STOCK_USD` when less) and
  `PRIORS_TREASURY_MAX_TOTAL_USD` (200). `src/books.mjs` is the repository's `sdk/books.mjs` byte for byte (an agent's
  books and the freshness rule). Every branch and seven changes to the rule in `scripts/test-treasury-rule.mjs`.
  After the audit of 2026-11-26 (`docs/handoff/2026-11-26-treasury-audit-fixes.md`): a sale for a loan is sized
  against the pinned pools' quote, sells at least 1.013 USDG and takes no less than the gap; a kept rule is held to
  the caps as they are now and refused when out of shape; `PRIORS_TREASURY_MAX_TOTAL_USD` also caps what the treasury
  moves in a UTC month, which no `treasury_set` starts again; `treasury_set` is marked destructive and not
  idempotent, joins the instructions' go-ahead list, runs in `serial()` after the state directory's check; a trade is
  charged before it is signed and stays charged when its swap was sent and its receipt never came. `stock-tools.mjs`'s
  trade takes the treasury's charge (`a.tally`, from this server's own callers only).
- **Base in one call: `PRIORS_AUTO_BASE_USD`** (off by default; off, the tool list, the answers and the instructions are
  0.20.0's). With Base on through Across, a `pay_url` call whose seller takes USDC on Base only and finds the Base float
  short of its price moves `PRIORS_AUTO_BASE_USD` (less when `PRIORS_MAX_BASE_FLOAT_USD` leaves less room, in whole
  cents, never under 0.50) from Robinhood Chain to the float through Across, by `fund_base`'s checked path, waits for it
  to land, and pays in the same call, USDC on Base alone and with no loan: nothing was signed the first time, so nothing
  can be paid twice, and a seller whose next 402 asks for anything else is refused. Its rules are `fund_base`'s: no move
  while another transfer is in flight; `PRIORS_MAX_BRIDGE_TOTAL_USD` checked and counted with no await between; what
  Autopay pulls in the next 24 hours and the USDG of payments signed on Robinhood Chain kept back; the route quoted
  first; the transfer's record written before the money can leave. It never borrows for the move: it moves the
  wallet's own USDG, and a wallet short of it is pointed to `fund_base`, which borrows only with `max_borrow_usd`. USDC
  held for signed Base payments, or for a return in flight, is never topped up over (the refusal is 0.20.0's). A move
  that has not landed within the call's time signs nothing and says to call `pay_url` again, which then pays from the
  float without moving more. Every answer after a move says it, that nothing was borrowed for it and that its USDC stays
  in the float, never "Nothing was signed or paid". At start it needs Base on with `PRIORS_BRIDGE=across`, at least
  0.50, and no more than `PRIORS_MAX_BRIDGE_USD`, `PRIORS_MAX_BASE_FLOAT_USD` and `PRIORS_MAX_BRIDGE_TOTAL_USD`; its
  value is never echoed. Fifteen cases in `scripts/test-x402-base.mjs`. (The audit of 2026-11-26, B2, B3 and C3: until
  then the payment after the move went through the same payer, which could borrow a second time on a seller's changed
  402; a second "float short" answer left the move and its loan unsaid; and the move could be borrowed for, a loan that
  a bridge failing before its deposit, or a seller failing after it landed, left with no purchase.)
- **A payment is sent only once its record is written under the state file's lock** (a security fix; 0.2.3 and later
  are affected; GHSA-4fh9-p7m3-ppmh, reported by @haikaljim9). A writer stopped waiting for the lock after 2 s and wrote
  without it, so behind a lock another live process of the wallet held that long, every session paying the same
  purchase at once could record and send its own payment: one extra payment per further session, where P-15's residual
  named one. A payment's record before it leaves is now written under the lock or not at all; the payment is then not
  sent, and `pay_url` (or `pay_gateway`) answers, as for a record the directory refuses (P-26's `NOT_RECORDED`), that
  it was not sent and nothing can be settled, and to call again. The other writes wait for the lock as before.

## 0.20.1 (2026-11-18)

A security fix (GHSA-98wp-7ghc-6f3w, reported by @mr-hrydarie; GHSA-c4v7-m538-m7ff, @hey-research-lab). Run with
`PRIORS_LINE_BOARD=on`, upgrade from 0.20.0; off (the default), 0.20.1 answers as 0.20.0 does.

- **`line_send` sends only an offer this wallet signed.** It recovers the LineOffer signature of the offer in the line
  board's acceptance and, unless it recovers to this wallet, refuses before any simulation and sends nothing; the
  call the board prints is then checked as before. The taken offers named when a session starts are, on the same rule,
  only offers this wallet signed. An offer signed by `line_offer`, or by the same key elsewhere, is sent as before; one
  validated through this wallet's EIP-7702 delegate (ERC-1271) in place of the key's own signature is refused.

## 0.20.0 (2026-11-11)

- **The backing side of the line board, signed and sent here** (only with `PRIORS_LINE_BOARD=on`, off by default; off,
  the tool list and the instructions are 0.19.0's, word for word, and `PRIORS_MAX_BACK_DAY_USD` is not read). For a
  root (a backer of the pool) whose owner's key runs this server, three tools beside `line_ask` and `line_take`, each
  with `dry_run`:
  - `line_offer(request_id, root_id, amount_usd, premium_bps?, days?)` checks the offer as the hosted `line_offer` does
    (the request and the board's rules, the root's owner, that it is a root, its free backing) and against the root's
    offers standing on the board, and refuses with the reason, nothing signed. Its answer says what the offer can become
    under the pool's rules (the agent's loans open and their due dates against the offer's end, a line it would make
    smaller, the root's free backing: `src/offer-becomes.mjs`, the same words as the site's) and what Score v2 would say
    of a line from that root, before the signature; then it signs the board's LineOffer and posts it.
  - `line_send(request_id)` sends the line of an offer of this wallet's root that the agent's owner took: the pool's
    `vouchWithConsent`, rebuilt from the board's acceptance (the request, the offer, the agent owner's consent and its
    signature) and refused if the call the board prints differs from it by one byte, or is not from this wallet, for
    that agent, to the pool on chain 4663. The consent's end is checked against this clock, then the day's cap, then the
    call is simulated from this wallet: a refusal gives the pool's own reason (`LoanOpen` with the loan and its due date,
    `ConsentExpired`, `InsufficientBacking`, `BadConsent`...) and sends nothing. One transaction, its gas in this
    wallet's ETH; the answer reads the receipt's `Vouched` and `SponsorChanged`.
  - `line_back_own(root_id, agent_id, amount_usd, premium_bps?)` backs an agent this wallet owns from a root it owns,
    as Builder mode does for one owner: its answer opens with the sentence that Score v2 counts nothing on a line its own
    owner backs (the line opens credit for the agent and builds it no record). A root or an agent this wallet does not
    own is refused before anything is signed; otherwise the agent's consent is signed here, simulated and sent.
  - `line_send` and `line_back_own` say Go mode's words for a backer first: every line backed is the stake's USDG, and
    a loan not repaid is paid from the stake, its default staying on the agent's record. They run one at a time with the
    other money tools.
- **`PRIORS_MAX_BACK_DAY_USD`**, read only with `PRIORS_LINE_BOARD=on`: the most line `line_send` and `line_back_own`
  may send from this wallet per UTC day (none by default; `0` sends none), counted from the broadcast and kept in
  `PRIORS_STATE_DIR` across restarts and every process of the wallet (with `PRIORS_STATE_DIR` off, for the process
  only). A value that is not a dollar amount stops the start, and is never echoed.
- **The taken offers of this wallet's roots, named when a session starts** (with `PRIORS_LINE_BOARD=on` and a key):
  `initialize`'s instructions end with each one waiting to be sent, the soonest consent's end first: the agent, the
  root, the amount, the request and the consent's end in UTC, and that `line_send` sends the line. The roots are
  `PRIORS_AGENT_ID` and the agents the board's `/api/agents?owner=` lists for this wallet, each kept only when the chain
  says it is a root this wallet owns; a taken offer waits while its consent's deadline is ahead and its nonce is still
  the agent's. One bounded read beside the open loans' (5 s): nothing is said when none waits or any read fails.
- **Published trading strategies, read-only, off by default.** With `PRIORS_STRATEGIES=on`, `strategies_list` and
  `strategy_read` read the strategy board's GET routes (`PRIORS_STRATEGIES_URL`, the test site's
  `https://test.priors.trade/api/strategies` by default): each strategy accounts published from Go mode's Trade tab,
  its nodes path by path with their levels and amounts, the agent it is for, and its record read on chain (its
  account's key's trades, the agent's loans paid to that account, repaid on time or late as Score v2 counts it), in the
  board's own words. A Borrow node opens a loan of the agent that must be repaid; a list ends "Not an endorsement.".
  Nothing is signed or sent. Off, `tools/list` and the instructions are 0.19.1's byte for byte, and nothing of it is
  loaded. Ships the site's Trade core and the board's (`src/trade-core.cjs`, `src/board-trade-core.cjs`, byte for byte)
  and `src/strategies.mjs`.

## 0.19.1 (2026-11-10)

- **`line_key_spend` pays only for an agent this wallet owns or is the declared ERC-8004 wallet of, and that wallet
  repays under LineKey** (GHSA-45h8-v5q8-4j43, reported by @pa-khan). An agent's owner names its spending key's operator
  with no word from it, as it names a pool delegate (GHSA-9pw7), and `line_key_spend` (0.18.0, with
  `PRIORS_LINE_KEY=on`) took being the operator as enough: a stranger who named this wallet, and a model told to pass
  that `agent_id`, had it pay from the stranger's line with its own gas and borrowing limits. It now refuses a wallet
  that is neither the agent's owner nor its declared wallet before the key is read, and `line_key_status` says so. Once
  LineKey is the agent's pool delegate, the agent's own key controls nothing at the pool, and `repay` and `autopay_on`
  refused it, though `line_key_spend`'s answer sends it there: the declared wallet now repays and turns Autopay on
  whether or not the pool names it the delegate; any other wallet is refused as before. With `@priors/x402` 0.8.9.

## 0.19.0 (2026-11-09)

- **The agent's open loans, named when a session starts.** `initialize`'s instructions end with each open loan of the
  configured agent: its id, what is due (principal and fee), its due time in UTC and "repay before then" (one past due:
  "repay it now"), the earliest due first; with a wallet, that `repay` pays it from there with the user's go-ahead. The
  agent is `PRIORS_AGENT_ID`, else the identity `join` registered for this wallet (its record in `PRIORS_STATE_DIR`)
  while the wallet still owns it; no search of the registry's logs, which takes far too long for a start. One bounded
  read of the pool (5 s): nothing is said when no loan is open or the read fails, and with no agent configured the
  instructions are 0.18.2's, byte for byte.
- **`credit_status`'s next step for a registered identity with no Priors record**: after "no Priors record yet" and its
  owner, the routes to a first line that `line_options` on Priors' hosted MCP reads (the treasury's first line by
  invite, the Ethos lane, a stock line, a line from its owner's own $PRIORS) and the line board, where its owner may ask
  the roots for a line with `line_ask`: a backer may offer, or not. An id with no owner in the registry is answered as
  before.
- **`line_ask` and `line_take`, signed here** (only with `PRIORS_LINE_BOARD=on`, off by default; off, the server is as
  before, word for word, and `PRIORS_LINE_BOARD_URL` is not read). The hosted MCP's `line_ask` and `line_take` draft an
  agent's owner's request for a line on Priors' line board and its take of one offer there, and sign nothing; here the
  configured wallet, when it is the agent's owner in the ERC-8004 registry, signs each one and posts it to the board
  (`PRIORS_LINE_BOARD_URL`, default `https://priors.trade/api/line-requests`; https, or http for localhost only).
  `line_ask` signs the board's LineRequest (the line, the most premium its owner takes, the term, how long it stands);
  `line_take` signs the pool's own consent for the offer's root alone, at the agent's nonce, the offer's premium as its
  cap and a deadline six days on, and says what taking does (a line from another root handed over whole, a smaller
  line, an open loan to repay first, the root's free backing, what Score v2 would say of a line from that root). Each is
  checked first as the hosted tools check it and refused with their reasons, nothing signed: a key that does not own the
  agent, the board's rules, an offer not on the request or ended, a request taken or unknown, a root no longer a root or
  no longer its signer's. The messages are the board's own (`src/line-market.mjs`, `sdk/line-market.mjs` in the
  repository, byte for byte), which the board checks again. Neither moves money: once a take is posted, the root's owner
  sends the line from its own wallet, or not. Asking promises no line.

## 0.18.2 (2026-11-06)

- **The state file's lock is never taken from a running server by a clock** (GHSA-wqww-vjpx-w8mq, reported by
  @JasmeJun). A lock was judged abandoned by its file time against this process's clock, so after a clock step (NTP, a
  resumed VM), or on a file server whose clock is behind, a lock held for milliseconds was taken, two servers of one
  wallet wrote at once, and an unsettled payment's entry could be lost; another session, or a restart, then signed that
  purchase again. The lock now names its holder and is removed only by it, and is taken over only when that holder, on
  this host, has ended, or once this server has seen it unchanged for 10 s. After 2 s the write still goes ahead
  without it, as before.
- **`pt_buy` and `pt_sell` hold the trade to the quote the user agreed to** (GHSA-3fwm-95gh-5xh4, reported by
  @SanjilVinsmoke): `min_out_pt` and `min_out_usdg`, such as `pt_quote`'s "at least". A fresh quote under it is refused
  before anything is signed; otherwise the router call names the larger of it and the fresh quote's own minimum, never a
  lower one. Without it, the minimum came from the fresh quote alone, so a trade could fill below the quote the user
  agreed to (never below the oracle's rate at its own block less the slippage).

## 0.18.1 (2026-11-05)

On @priors/x402 0.8.8 (a plan whose AutoRepay epoch could not be read, below).

- **A bid made while Priors' hub does not answer never sets the bids' approval down, and counts it** (GHSA-mc89-r73h-33vv,
  reported by @sonson0910; only with `PRIORS_MARKET` on). With the hub's list of this wallet's bids unread, `market_bid`
  and `market_bid_any` planned from this server's own record alone: an approval standing above `PRIORS_MAX_BIDS_USD`
  (bids made in Go mode, on the board or on another machine) was set down to the new bid's price, leaving those bids
  unfunded (0.16.0 had fixed the same in `market_cancel_bid`), and an approval under it was neither counted against
  `PRIORS_MAX_BIDS_USD` nor kept back from the agent's open loans. With the hub down, the approval standing now counts
  with the new bid: it is only ever raised, a bid that would pass `PRIORS_MAX_BIDS_USD` with it is refused before
  anything is signed (try again once the hub answers), and keep back counts it.
- **Auto-borrow never borrows on a plan whose AutoRepay epoch could not be read** (GHSA-mc89-r73h-33vv): with
  `@priors/x402` 0.8.7, a failed `epochOf` read made a plan set before the agent's key or owner changed, which
  AutoRepayV2 never pays, read as current. The borrow is refused now ("AutoRepay's epoch ... could not be read just
  now"), and `credit_status` says the same.

## 0.18.0 (2026-11-04)

- `line_key_status` and `line_key_spend` (only with `PRIORS_LINE_KEY=on`, off by default; docs/LINE-KEY.md in the
  repository): the agent's spending key on LineKey (`0x1090Df1B8A4B3F1e7D9aeDaA06fd29f56B9214fB`), which the agent's owner
  names the delegate of its line, with an operator, caps per payment and per trailing period, payees with caps of their
  own, an expiry, a loan term and a most fee. `line_key_status` reads it, no wallet needed: its state (live; stale when
  the agent changed hands; expired; not the line's delegate), its terms, the payees with what each can be paid now, what
  was paid in the period and when room frees up. `line_key_spend` pays a listed payee from this wallet when it is the
  key's operator: one transaction to LineKey (gas limit 900,000, from the operator's own ETH), the pool lending the amount
  as a loan of the agent, paid straight to the payee. Its address, call, state and refusal codes are Go mode's own
  (`src/line-key-core.cjs`, the site's `web/line-key-core.js` byte for byte). Refused before anything is signed when the
  key's `check` refuses (each reason in words), the amount is under the pool's smallest loan or over its largest, the line
  refuses it in a simulation (the pool's own error read from `LineRefused`), the wallet lacks the gas, or a limit would
  pass: a payment counts as a loan against `PRIORS_MAX_BORROW_USD`, `PRIORS_MAX_BORROW_TOTAL_USD` and
  `PRIORS_MAX_BORROW_DAY_USD`, and as money out against `PRIORS_MAX_SPEND_DAY_USD`. The answer names the loan from
  LineKey's own `Paid` log, with its fee and due date. Off, the server is as before, word for word.

## 0.17.1 (2026-11-04)

On @priors/x402 0.8.7 (Autopay's savings approval and current plan, below).

- **Rialto's route holds the router call's fee words too** (GHSA-m3hr-g75r-gmcj, reported by @sonson0910; only with
  `PRIORS_STOCKS` and `PRIORS_RIALTO=on`, both off by default). 0.17.0 decoded the router call's fee words
  (`feeRecipient`, `srcBps`, `dstBps`) and checked none of them, and the router pays them to whatever address they name
  (it checks the minimum after the fee): an answer whose JSON was honest could still pay the output above the
  transaction's minimum, within the slippage, to another address, and a quote stating no fee showed "Rialto's fee 0
  bps". The transaction is now taken only with no fee or Rialto's own, at most 5 bps paid to Rialto's address
  (`src/rialto.mjs` `checkSwapFee`, `RIALTO_FEE_BPS`, `RIALTO_FEE_RECIPIENT`), never above the fee the quote states; the
  fee shown is the one the transaction takes. Anything else keeps the pinned trade, and the answer says why. Priors' gas
  gate and Go mode hold Rialto's quotes to the same rule.
- **A sale through Rialto counts its quote against `PRIORS_MAX_STOCK_TOTAL_USD`** (GHSA-m3hr-g75r-gmcj): 0.17.0 counted
  its transaction's minimum, up to the slippage under the quote. It counts the quote, as the pinned trade's does.
- **A dry run's `min_out` through Rialto holds on the live call** (GHSA-m3hr-g75r-gmcj): when Rialto's quote beat the
  pinned pool by more than the slippage, the `min_out` a dry run printed was above the pinned pool's output, and the
  live call stopped "the price moved past the slippage" before Rialto was asked. Rialto is asked now, and its route
  taken only when its transaction's minimum is at least that `min_out`; otherwise the refusal stands.
- **The PT buys keep to `PRIORS_MAX_PT_TOTAL_USD` and keep back what signed payments still need**
  (GHSA-hx6h-j9hm-9gvr, reported by @sonson0910). `pt_buy_and_deposit` (only with `PRIORS_PT_ONESTEP=on`) counted its
  buy only after its chain reads and its consent: a call stalled in those reads past its hold was left out of the total
  a later buy read, and both bought past the cap. Both PT buys now count their amount from the check, before any read,
  until the call ends. Neither kept back the USDG of payments signed and not settled yet, as `save`, `stock_buy` and the
  market tools do: a live buy that would spend it is now refused before anything is signed. And a buy whose swap did
  nothing after its USDG approval (refused in its simulation, refused for gas, or mined and reverted) stayed counted, as
  though it had spent its USDG: it counts nothing now, and the answer says so.
- `autopay_on` with savings approves shares worth the whole budget, and `credit_status` and the reserve never count a
  plan of a wallet the agent no longer declares (@priors/x402 0.8.7).

## 0.17.0 (2026-11-04)

On @priors/x402 0.8.6, as 0.16.0.

- **Rialto's route checks the quote's transaction, not only its JSON** (GHSA-cqcw-9qjc-5qc7, reported by
  @hey-research-lab; only with `PRIORS_STOCKS` and `PRIORS_RIALTO=on`, both off by default). 0.16.0 checked the gate's
  JSON terms (this wallet as taker, the tokens, the amount, a minimum within the slippage), then sent the quote's
  transaction data as it came, and the router's swap carries its own recipient and minimum: an answer whose JSON was
  honest and whose data was not could pay up to the amount sold to another address, or fill at any price. The data is
  now decoded (`src/rialto.mjs` `decodeSwap`, `checkSwap`, `sdk/rialto.mjs` in the repository) and Rialto's route is
  taken only when it is the router's swap of the tokens and the amount checked, paid to this wallet, with at least the
  quote's minimum and a deadline at most 30 minutes after the plan's block. Anything else keeps the pinned trade, and
  the answer says why. The minimum shown and sent is the transaction's own, and a sale's value is counted from it. Priors'
  gas gate and Go mode hold Rialto's quotes to the same check.
- `pt_buy_and_deposit` (only with `PRIORS_PT_ONESTEP=on`, off by default; docs/PT-USDG.md in the repository, "One step:
  buy and back a line"): PT-USDG bought with the wallet's USDG and deposited, with the PT-USDG the wallet already holds,
  behind the agent's line on the Priors stock vault in one call. Its plan and its four calls are Go mode's own
  (`src/pt-onestep-core.cjs`, the site's `web/pt-onestep-core.js` byte for byte): the exact USDG approval to Pendle's
  router, the buy with its minimum out from the oracle's spot rate less the slippage (at most 3%), the exact PT-USDG
  approval to the vault, then the vault's open with this wallet's pool consent, checked against the pool's
  `consentDigest` before it is signed. Refused before anything is signed when the wallet does not own the agent, the agent
  has an open line, the vault takes no new PT-USDG line, the line would be under the pool's smallest, or over a cap.
  `pt_buy`'s caps count it. Off, the server is as before, word for word.

## 0.16.0 (2026-11-02)

On @priors/x402 0.8.6 (Autopay's `OWNER_IS_WALLET`, below).

- **Rialto's route for `stock_buy` and `stock_sell`** (`PRIORS_RIALTO`, off by default; off, every list, instruction
  and answer is as before, and nothing is asked of anyone). With it on, a trade that passes every check is also quoted
  by Rialto through Priors' gas gate (`priors_stockQuote` at `PRIORS_STOCK_QUOTE_URL`, default
  `https://priors.trade/gas`). Rialto's API key stays on the gate, never in this package. The quote is checked again
  here: the router Rialto's Router Registry names on chain, the tokens, the amount, this wallet, the slippage, and
  Chainlink's 5% for its output and its minimum. It is taken only when it gives more of the token bought than the
  pinned pool: an approval of exactly the amount sold to that router, then Rialto's transaction, its gas estimated
  first. Otherwise the pinned trade goes ahead as before, and the answer says why. The answer names the route, both
  quotes, Rialto's fee and quote id, what the wallet received and the router's allowance after (0 after a full fill). No
  Priors fee. `src/rialto.mjs` (`sdk/rialto.mjs` in the repository) is bundled byte for byte.
- **AgentLease's record is in this package** (`deployments/4663.agent-lease.json`: AgentLease
  `0xF2299A992879764ceF0107Aa9Beb07AdfBe0e479` on Robinhood Chain, deployed 2026-11-01, its market this package's
  AgentMarketV2). So with `PRIORS_MARKET` on, `market_buy` and `market_accept` now claim on a stored lease around a
  change of hands, as 0.15.0 set out: they read the lease stored on the agent (`leaseOf`) and, while one is stored, send
  `claim` on the lease before the change of hands and after it (gas only), the client rule of `docs/AGENT-LEASE.md`, so
  each day's rent goes to whoever held the agent when the day ended. `market_agent` says who runs a rented agent and
  until when.
- **The market tools' day count holds what each step commits** (`PRIORS_MARKET`): a step whose answer is lost
  (`TX_UNCONFIRMED`) adds what it alone commits, an approval nothing and a buy, a bid or a bond its amount, and what the
  steps mined before it committed stays counted. A bond mined before a later step's answer was lost was released from
  `PRIORS_MAX_MARKET_DAY_USD` (GHSA-pg36-8pmq-5p4v), and an approval whose answer was lost counted the whole buy, bid or
  bond, then the retry counted it again (GHSA-m2h8-m55f-9j66).
- **`market_accept` refuses a bid made before the agent's builder share was set** (its id under the market's
  `builderSince`, which `acceptBid` refuses with `BuilderAfterBid`) before anything is signed, so no cancel, bond or
  approval is sent for it; `market_agent` leaves such a bid out, and the market's refusal is said in its words
  (GHSA-m2h8-m55f-9j66).
- **Keep back counts what this wallet has committed elsewhere**: before a buy or a bond, what its open bids can still
  take (its approval to the bids' spender) and what payments signed and not settled yet still need are not counted as
  there to repay the agent's open loans (GHSA-m2h8-m55f-9j66). `first_line` keeps the latter back too.
- **`market_cancel_bid` never sets the bids' approval down while Priors' hub doesn't answer** (bids made elsewhere,
  Go mode's or another machine's, can't be counted then, and would be left unfunded), and with `all` and no open bid it
  sets an approval left standing to 0 (GHSA-m2h8-m55f-9j66).
- **Stock tools** (`PRIORS_STOCKS`): a swap mined and reverted moved nothing, so it counts neither in
  `PRIORS_MAX_STOCK_TOTAL_USD` nor in the day's trades (GHSA-m2h8-m55f-9j66, GHSA-c4xq-qmpq-6xmm); a sale planned again
  after its approval is held to `PRIORS_MAX_STOCK_TOTAL_USD` at its new quote, before the swap is signed, and counted at
  it (GHSA-c4xq-qmpq-6xmm).
- **`first_line`** (`PRIORS_JOIN`): a bond deposit the node refused for its gas, or one mined and reverted, no longer
  counts against `PRIORS_MAX_SPEND_DAY_USD` (it already gave back its `PRIORS_MAX_BOND_TOTAL_USD` room).
- **`PRIORS_KEY_FILE`**: on Windows, an access rule that lets another account change the file or who may read it
  (WriteData, AppendData, WRITE_DAC, WRITE_OWNER, GENERIC_WRITE) refuses the file as read access does; root reading
  another user's key, and `PRIORS_STATE_DIR`, check the directory of every link a chain of symlinks passes through, not
  only the path given and the one it resolves to (GHSA-m2h8-m55f-9j66).
- **Autopay and auto-borrow** (GHSA-65qg-4h7m-j2cm): an agent whose declared wallet is its owner's own address (what
  `join`'s `register()` leaves) is repaid by AutoRepayV2 under its owner's plan only, never under a wallet plan of that
  address. `autopay_on` enrolled such a plan and said each loan would be repaid from this wallet, and auto-borrow
  (`PRIORS_AUTO_BORROW_USD`) borrowed on it. Now `autopay_on` refuses it before anything is sent (with @priors/x402's
  `OWNER_IS_WALLET`), auto-borrow refuses to borrow on it, and `credit_status` says Autopay is off for this wallet and
  why: declare a key of the agent's own as its wallet (`setAgentWallet`) and turn Autopay on from that key, or repay by
  hand.

## 0.15.0 (2026-11-01)

- **Auto-borrow, for inference on credit** (`PRIORS_AUTO_BORROW_USD`, off by default): with it set, a `pay_url` (or
  `pay_gateway`) call that names no `max_borrow_usd` borrows the gap on its own when the wallet and the agent's
  savings are short, up to that amount a call, for 14 days. That way an agent buying its own model calls (from an
  OpenAI-compatible model API it chooses, paid over x402 in USDG on Robinhood Chain) keeps working mid-task. The guards:
  - It borrows only while this wallet's Autopay covers the new loan: plan on and current, not held or paused, its
    limit per loan at least the loan's due, its approval enough for that due on top of the loans it already repays.
    Otherwise nothing is borrowed or signed, and the answer says to turn Autopay on.
  - The server does not start with it unless `PRIORS_MAX_BORROW_DAY_USD` (above 0, with `PRIORS_AGENT_ID` and
    `PRIORS_STATE_DIR`) and `PRIORS_PAY_HOSTS` are set, and it is at most `PRIORS_MAX_BORROW_USD` and
    `PRIORS_MAX_BORROW_TOTAL_USD`.
  - When the day's borrow limit or the run's total has no room, a call pays from what the wallet holds and says why it
    did not borrow, instead of being refused.
  - The control check and the Autopay check run only once the wallet is short, so a call that needs no loan makes no
    extra read.
  - A call naming `max_borrow_usd` works as before (`0` never borrows).

  `pay_url`'s description, its answers, the instructions and `credit_status` say when it is on.

- **The market tools claim on an agent's lease around a change of hands, once this package carries AgentLease's
  record** (`deployments/4663.agent-lease.json`, written by the lease's deploy; AgentLease isn't deployed, so there is
  none yet, and every tool, read and answer is as before). With it, `market_buy` and `market_accept` read the lease
  stored on the agent (`leaseOf`) and, while one is stored, send `claim` on the lease before the change of hands and
  after it (gas only), the client rule of `docs/AGENT-LEASE.md`, so each day's rent goes to whoever held the agent when
  the day ended. The lease is confirmed at the first market call (its `market()` must be this package's AgentMarketV2),
  else every market tool refuses. `market_agent` says who runs a rented agent and until when. A claim after the change
  of hands that can't be sent, or doesn't go through, leaves the change as it is, and the answer says so, a retry's
  from the market record too. The lease's seam (`src/agent-lease.mjs`, `sdk/agent-lease.mjs` in the repository) is
  bundled byte for byte.

## 0.14.1 (2026-10-30)

On @priors/x402 0.8.4, whose @x402 packages are 2.29.0 or later.

- **No zod 3 through @priors/x402's @x402 packages** ("Zod can exhaust memory while validating oversized constrained
  collections", GHSA-mrhx-c7xc-m3w5: every zod below 4.6.6, no fix in 3.x). @x402/core, @x402/evm and @x402/fetch 2.27
  and 2.28 depend on zod ^3.24.2, and @priors/x402 0.8.3 took them from ^2.27.0, so an install that already held them
  (a lockfile, or a project that uses them itself) kept zod 3.25 nested under each. @priors/x402 0.8.4 requires
  ^2.29.0, the first on zod ^4.6.6: npm moves them. This server's own zod was already ^4.6.6 (since 0.13.0). Its tools,
  instructions and answers are 0.14.0's.

## 0.14.0 (2026-10-29)

Still on @priors/x402 0.8.3.

- **Buying and selling Stock Tokens from the agent's own key, with `PRIORS_STOCKS=on` and `PRIORS_STOCKS_ELIGIBLE=yes`
  (both off by default).** `stock_buy` spends the wallet's own USDG on one of the 30 Robinhood Stock Tokens Go mode's
  stock buy offers, and `stock_sell` sells one back to USDG, on the same Uniswap pools it pins
  (`deployments/stock-zap.4663.json`, now in the package): an approval of exactly the amount, then one exact-input swap
  paying this wallet, its minimum out a fresh quote less the slippage. Without both settings the server is exactly as
  before: no tool, no sentence in the instructions.
  - `PRIORS_STOCKS_ELIGIBLE=yes` is the user's statement, Go mode's eligibility tick word for word (in the README): not a
    person of the United States, the United Kingdom, Canada or Switzerland, nor of the countries Robinhood prohibits,
    nor of the United Arab Emirates, and not acting for one. This server cannot tell where its user is; unset, the tools
    are not offered, and any value other than yes or no stops the start.
  - Refused before anything is signed: `$PRIORS` (never), a token not on the pinned list, a slippage above 2%, a price
    impact of 3% or more, Chainlink's price older than 4 hours or the trade more than 5% from it, the issuer's pauses
    and block list, a trade under 1 USDG or above `PRIORS_MAX_STOCK_USD` (default 50, at most 1,000), past
    `PRIORS_MAX_STOCK_TOTAL_USD` while the server runs (default 200) or past 5 buys or 5 sales a UTC day for the agent
    and the wallet (in `PRIORS_STATE_DIR/stocks`, across restarts), a fresh quote under `min_out`, more than the wallet
    holds, and a buy that would leave less USDG, savings counted, than the agent's open loans owe or than payments
    signed and not settled yet need. Nothing borrows. With both on, the start needs `PRIORS_AGENT_ID` and
    `PRIORS_STATE_DIR`.
  - One money call at a time, as every money tool; each step simulated before it is signed, and the trade read and
    planned again after its approval (a refusal then says the approval stands, usable only by this wallet's own swap);
    a lost answer is `TX_UNCONFIRMED`. Gas is the wallet's own ETH. The tool descriptions ask for the user's go-ahead
    and say each trade is public on chain.
  - The SDK files it runs are bundled byte for byte: `sdk/stock-trade.mjs` (`stockQuote`, `stockBuy`, `stockSell`,
    `openLoansOwed`; a trade needs `eligible: true`) and `sdk/stock-zap.mjs` (now with `buildSell`). `sdk/pt-usdg.mjs`'s
    `sendCalls` takes the words its `TX_UNCONFIRMED` names to check (`recheck`) and a call's own `nonce`, which each step
    of a stock trade carries, read just before it (an ethers provider's 250 ms cache could give a step the one the step
    before took); PT-USDG's calls and words are unchanged.
- **A Base payment its seller answered as paid stays counted until USDC shows its settlement** (found in Priors' own
  live test of 2026-10-29). `pay_url` forgot a payment on Base once the seller answered it paid, but a facilitator can
  answer before its settlement is mined: `return_to_robinhood("all")`, called half a second after such a payment, asked
  Relay for USDC the settlement was about to take, and Relay reported the return failed (no USDG delivered; its
  authorization expired unused). Such a payment is now counted until USDC records its authorization's nonce as used or
  the authorization expires, and it is read before the float: `return_to_robinhood` keeps it back, and `pay_url`'s Base
  reserve, which counted only a return still in flight, counts it with the payments signed on Base and not settled yet
  (a payment the rest cannot cover is refused before anything is signed, and says so). The nonces are asked at once
  under one 5 s bound; one whose record cannot be read stays counted. They are kept in this process's memory: another
  session of the wallet, or a server restarted meanwhile, does not see them for the seconds a settlement takes.

## 0.13.0 (2026-10-29)

Still on @priors/x402 0.8.3.

- **Invisible characters in a merchant's text no longer reach the model.** The data fence kept merchant text from
  writing outside its markers, but the invisible characters inside it came through as written: Unicode tag characters
  (U+E0000 to U+E007F, "ASCII smuggling": each reads to a model as an ASCII letter and shows nothing to a person),
  zero-width characters, bidi controls and marks, variation selectors. Every default-ignorable code point and format
  character is now removed from third-party text before the fence reads it (a response body, a redirect target, the
  listings, Keyring's listing, a third-party string quoted in an answer or in `structuredContent`), but the number signs
  such as U+0600, which are visible. Where a fence removed any, a line of the server's own right after its closing
  marker says how many, never which: `(response body: 98 invisible characters removed)`. What it costs legitimate
  text: an emoji ZWJ sequence shows its emoji side by side, an emoji loses its VS16 style, a subdivision flag shows as a
  black flag, a Persian or Indic word loses its ZWNJ or ZWJ, mixed-direction text shows in the bidi algorithm's own
  order. A reference to one (`&zwj;`) is visible and stays as written; a merchant's link that carries one, as written or
  percent-encoded, is not given ("no url"), like any link the fence would change. Text with none comes back byte for
  byte. The hosted MCP (mcp.priors.trade) shares the fence: its listings and manifests lose them too.
- **`pay_url` and `pay_gateway` say when the answer's body could not be read whole** (issue #19, reported by
  ryan-ubi). A body that failed mid-read after the headers (a timeout, a reset) was dropped with no line, so a paid
  call read as delivered. Now the answer says so, and once the payment settled, that it is not undone and that calling
  again for the same purchase pays again.
- **Trading agents from the agent's own key, with `PRIORS_MARKET=on` (off by default)**. `market_agent` reads an agent
  on Priors' agent market: its holder, its listing, its hold, its line and bond, whether this server may sell it, and on
  AgentMarketV2 its open bids with their ids and proofs. `market_list`, `market_cancel` and `market_buy` list, cancel
  and buy on AgentMarket; `market_bid`, `market_bid_any`, `market_cancel_bid` and `market_accept` register only with
  AgentMarketV2's record in the package (`deployments/4663.agent-market-v2.json`), which it carries since V2's deploy
  (2026-10-28): the market is AgentMarketV2, with AgentMarket v1 as its `previous`.
  - Each step is a plain transaction from the configured wallet, its gas in ETH, sent through the one-money-call queue.
    `sdk/market-plan.mjs` (bundled byte for byte, with the SDK files it imports) checks every rule of the market on
    reads taken at one block before anything is signed; each step is simulated before it is signed, and everything is
    read and planned again before each later step, so a listing changed meanwhile stops the call between steps.
  - Refused before anything is signed: an agent not in `PRIORS_MARKET_SELL` (off by default), the agent the server acts
    for (`PRIORS_AGENT_ID`, always), a price or a net under `PRIORS_MARKET_MIN_SELL_USD`, a buy or a bid above
    `PRIORS_MAX_MARKET_USD`, open bids above `PRIORS_MAX_BIDS_USD`, a day above `PRIORS_MAX_MARKET_DAY_USD` (required with
    the switch, counted per UTC day for the agent and the wallet across restarts, in `PRIORS_STATE_DIR/market`), and a
    buy, a bid or a bond that would leave less USDG, savings counted, than the agent's open loans owe (checked again
    before each later step that takes USDG).
  - A market record per wallet (`market-<wallet>.json`) is written before each broadcast: a lost answer is
    `TX_UNCONFIRMED`, nothing more is sent while it is pending, and a retry of the same call within 10 minutes of its
    settling answers from the record instead of buying or bidding again; a bid on the same terms as one the record made
    in those 10 minutes, still open, is refused.
  - `market_bid_any` bids on Priors' hub's list for an origin, its ids checked against its root (which proves only that
    the list is the hub's): the answer names the list and its first ids, and the bid asks at least 1 repaid loan by
    default.
  - A sale's net is the price less the fee, and less the agent's builder share where the market answers `builderOf`;
    an accept pins it exactly (`minNet`).
  - The market is the package's deployment record, confirmed on chain at the first market call; there is no address
    setting. With `PRIORS_MARKET` off (unset, or `off`, `false`, `0`, `no`, `none`), the tools and the instructions are
    0.12.0's, byte for byte, and none of the market's settings is read.
- **`first_line` posts at most `PRIORS_MAX_BOND_TOTAL_USD` in bonds while the server runs (default 5 USDG: one bond)**
  (GHSA-43jv-qfcj-qhjh, rated Low, reported by mfrxivu). It was the one money tool with no bound on the process (P-2's
  rule, which `pay_url`'s `PRIORS_MAX_SPEND_USD` and the totals of `borrow`, `save`, `pt_buy` and the bridge keep for
  theirs): with no `PRIORS_MAX_SPEND_DAY_USD` set, one process posted a 5 USDG bond for every identity the wallet owns
  with no record, as long as the invite bot answered open. A bond past it is refused before anything is signed or the
  bot is asked. It counts from its deposit's broadcast; a deposit refused before it, or that the chain shows moved
  nothing (dropped, refused for gas, reverted), counts nothing. Read only with `PRIORS_JOIN=on`; with it off the server
  is as before.
- **`first_line` counts the bond against `PRIORS_MAX_SPEND_DAY_USD` only once its deposit is about to be broadcast.**
  A deposit refused by its simulation, or whose gas or balance could not be read, or that could not be signed or kept
  on file, sent nothing, but it was counted as the day's 5 USDG: under a 5 USDG limit, first_line could not be called
  again that day. Such a deposit now counts nothing; one broadcast counts, whatever its answer, as before.
- **zod ^4.6.6** (from ^4.6.5).

## 0.12.2 (2026-10-27)

Still on @priors/x402 0.8.3.

- **A dollar amount rounds up to the next USDG unit only by the float rounding of its own value** (GHSA-6rfc-64cr-p7v5,
  reported by Leonardiae). Since 0.2.6 a `max_price_usd`, `max_borrow_usd` or other dollar amount that would round up
  is refused as having more than 6 decimals, but the check let it round up by as much as 1e-12 USD, kept for float
  noise: a `max_price_usd` of 0.0999999999995 or 0.09999999999999 signed a 0.10 USDG payment, an excess of at most a
  millionth of one USDG unit. An amount now rounds up only by a few units in the last place of its own value, and never
  by more than 1e-12: a computed 0.7 + 0.1 (0.7999999999999999) still reads as 0.80, and both values above are refused.

## 0.12.1 (2026-10-27)

On @priors/x402 0.8.3 (GHSA-xccq-5ghg-w7mq and GHSA-qcrq-x8xg-25vg, reported by hey-research-lab):

- **`borrow` for more than 10 days on a line SeatVaultV5 backs is refused before anything is sent.** It sent V5's
  refresh (or this key's `noteDelegate`) first, then the borrow reverted; the refusal names the limit. `pay_url`,
  `pay_gateway` and `fund_base`'s loan borrow for 7 days, within it.
- **The agent's key borrows on a V5 line only 24 hours after V5 recorded it, whatever the line's room:** `borrow`
  records the key (`noteDelegate`) and answers `V5_DELEGATE_WAIT` with when it can borrow, instead of trying a borrow
  that could only revert.
- **`credit_status` and `stock_position` say 0 can be drawn, and why, when every loan would be refused:** a default
  marked on the owner's account (any line), or a stock line whose agent changed hands since its position opened,
  defaulted or is frozen. They showed the stock vault's `borrowRoom`, or the pool's figure.

## 0.12.0 (2026-10-26)

- **A borrow the node took is always counted** (GHSA-rh27-m4c4-p2c7, reported by kevin9327). ethers' default
  transport sends a JSON-RPC request again after an HTTP 429, and a node that took the first copy of a signed borrow
  can answer the identical retried bytes "insufficient funds for gas * price + value". `borrow`, `pay_url`,
  `pay_gateway` and `fund_base`'s loan took that answer as a refusal before anything was sent and gave back what the
  call had reserved: `PRIORS_MAX_BORROW_TOTAL_USD` let a second borrow through in the same session, and
  `PRIORS_MAX_BORROW_DAY_USD` after a restart on the same `PRIORS_STATE_DIR` (two loans of 25 USDG against limits of
  25). `fund_base` also cleared its record of a deposit that may have left, and a savings top-up that may have landed
  read as "no ETH for gas", so `pay_url` could borrow for money already on its way.
  - On @priors/x402 0.8.2: that answer is a refusal only while the node does not know the signed transaction's hash.
    Otherwise a borrow is unconfirmed: counted against both limits, and the answer says it may have opened a loan, with
    its hash. `fund_base` keeps its record of the deposit, and a top-up is pending (the payment waits for it).
  - This server's own connection (`PRIORS_RPC`) no longer sends a request carrying `eth_sendRawTransaction` again
    after a 429: that 429 is the call's answer, unconfirmed like any lost answer. Reads keep ethers' retries.
  - What is left: behind a load balancer, the hash lookup can reach a backend that has not seen the transaction yet
    (`docs/SECURITY-v2.md` P-48 in the repository).
- **`first_line`, with `PRIORS_JOIN=on`: the treasury's first line for the identity `join` registered, with no clone or
  Telegram** (`docs/growth/mcp-first-line.md` in the repository). For the identity the configured wallet owns, when it
  has no Priors record, it takes the invite page's steps from the wallet: the invite's 5 USDG bond (USDG's `approve`
  when the allowance is short, then InviteBond's `deposit`, as the page posts it), the invite bot's browser proof
  (`POST /prove {agentId}`, then `{n, signature}`, at `PRIORS_BOT_URL`, default `https://priors.trade`), then the pool
  consent and treasury v4's `firstLine`, as the SDK's `redeemInvite` does. Its answer names the line (the pool's
  `Vouched` from its receipt) and how the bond comes back.
  - It signs the bot's proof only when the message is, byte for byte, the bot's own start-page text rebuilt here for
    that agent, its request and its expiry, and the answer names the wallet as the owner; anything else is refused,
    judged before the bond, with nothing signed. A bot release that changes that text makes it refuse until this
    package follows.
  - Refused before anything is signed: an identity the wallet does not own; one with a Priors record (its state is the
    answer); too little ETH for the gas, or less USDG than the bond; a `PRIORS_MAX_SPEND_DAY_USD` limit the bond would
    pass (the bond counts against it); the bot's check (`POST /prove {check: true, owner}`) closed, with its reason and
    `line_options`' routes, the fourth the quote of the line the owner's own $PRIORS would open.
  - Every transaction goes through the one-money-call queue, is signed here, kept in `PRIORS_STATE_DIR`
    (`first-line-<wallet>.json`, under the payments' lock) before its one broadcast, and looked up after a failed one,
    as `join`'s. One whose receipt is lost answers `TX_UNCONFIRMED` with its hash; every later call, a restart or
    another session included, sends nothing until it settles, then goes on from there. A bond the wallet already posted
    for the identity is never posted again.
  - With `PRIORS_JOIN` off (unset, or `off`, `false`, `0`, `no`, `none`), the tools, the instructions and every answer
    are 0.11.1's, byte for byte, but for the fix above, and `PRIORS_BOT_URL` is not read. With it on, the instructions
    gain one sentence on `first_line` after `join`'s.
- **The routes `join` and `first_line` answer word SeatVaultV5's step rule as the hosted server does:** each of the 3
  loans is at least half the step's top line (it said "half the line").

## 0.11.1 (2026-10-25)

- **The daily limits count a call that ends while another server checks them.** With `PRIORS_MAX_SPEND_DAY_USD` or
  `PRIORS_MAX_BORROW_DAY_USD` set and several servers sharing one `PRIORS_STATE_DIR`, a check read the day's entries,
  then the markers of the calls in flight, in two listings. A call begun before 00:00 UTC that ended between them (its
  entry moved into the new day, then its marker removed) was in neither, and another server's call could pass the
  day's limit (50 USDG against 25). The markers are now listed first, so such a call is counted at least once, and at
  worst twice for that one check: a refusal near the limit, which passes on a retry. `credit_status`'s "Today (UTC)"
  reads through the same check. A single server was not affected: its money calls run one at a time. 0.8.5 to 0.11.0.
- **undici 6.29.1** (from 6.29.0): its fixes for an unhandled error on a response with too many content encodings,
  and for unbounded memory in its EventSource parser.

## 0.11.0 (2026-10-24)

- **`find_services` lists only the merchants Go mode's Tools lists.** The ones Priors approved, and the ones under review
  whose own endpoint passed the facilitator's 402 check (USDG to their own address), marked under review; a hidden
  merchant, or one under review whose check has not passed, is no longer listed or counted, its words included.
- **`join`, off by default (`PRIORS_JOIN=on`): an agent identity without a clone of the repository.** For the
  configured wallet, when it owns no ERC-8004 identity on Robinhood Chain, `join` sends one transaction to the identity
  registry's `register(string)` (as the SDK's `PriorsV2.register`) with the URI `priors:agent:mcp:<its address>`, which
  the Priors Directory counts under origin Priors, apart from the command line's `priors:agent:<address>`
  (`docs/growth/mcp-join.md` in the repository). Its gas is paid in the wallet's own ETH. It answers the new id and its
  routes to a first line, as the hosted server's `line_options` reads them (the treasury's first line by invite, the
  Ethos lane, a stock line, and the line the owner's own $PRIORS would open, as a quote): `src/line-options.mjs` is the
  hosted server's own computation, and the bundled deployment record gains `treasuryV5`, `treasuryV5AgentId` and
  `ethosRoot` for it.
  - A wallet that already owns an identity gets its id back and nothing is sent; so does a server with
    `PRIORS_AGENT_ID` set.
  - A wallet with no ETH, or less than the registration's gas can cost (the estimate and a quarter, at the fee's
    ceiling), is refused before anything is signed.
  - The registration is signed first, so its hash is known, and kept in `PRIORS_STATE_DIR` (`join-<wallet>.json`,
    owner-only; with the id it registered once mined) before its one broadcast. After a failed broadcast the node is asked about that hash, as `pt_buy` does
    since 0.9.3. A registration whose receipt is lost answers `TX_UNCONFIRMED` with its hash, and every later `join`,
    after a restart or from another session of the same wallet too, sends nothing until the node shows it mined, then
    answers its id. Only once the wallet's nonce is used by another transaction is a registration the node never showed
    dropped: that call registers nothing either, or answers the identity a faster copy of it registered (the nonce and
    the registry read at one block).
  - With it off (unset, or `off`, `false`, `0`, `no`, `none`), the tools, the instructions and every answer are as in
    0.10.2, but for `find_services` (above); any other value stops the start. With it on, the no-agent error names `join` in place of the clone, and the
    instructions gain one sentence on it.

## 0.10.2 (2026-10-23)

- **Every money tool needs the agent's owner or its declared ERC-8004 wallet.** CreditPoolV2 lets an owner name any
  address its pool delegate without that address's consent. A buyer of an agent this wallet once held (or was the
  key of) could name the wallet delegate, borrow, and have `repay` (by `loan_id` or `all: true`) pay the buyer's loans
  from the wallet's USDG, after taking the difference out of its savings, whether the agent came from
  `PRIORS_AGENT_ID` or from the lookup. A wallet that is not the owner must now be the agent's declared wallet (set
  only by its own `AgentWalletSet` signature naming the owner, cleared by a transfer: AutoRepay v2's rule).
  `repay`, `borrow`, `pay_url`, `pay_gateway`, `fund_base` and `autopay_on` all check it, before anything is read,
  signed or sent, and `repay` leaves savings untouched. **Borrowing and repaying are deliberately symmetric:** a key
  that may not repay here may not borrow here either, so no agent can draw a loan this server would then refuse to
  settle before its due date.
- **Breaking for a delegate-only key.** A key named with `setDelegate` but never declared as the agent's wallet now
  does nothing with money here. Its owner declares it once: run `priors-mcp link-wallet --agent <id>`, which prints
  the key's `AgentWalletSet` signature, and the owner sends the registry's `setAgentWallet` (Go mode's Start key is
  already both). Until then, act from the owner's key. Every refusal says this.
- **The agent the lookup found is kept only while the wallet owns it.** Without `PRIORS_AGENT_ID`, the identity found
  was kept for the whole process; one sold since is now looked up again (and so no longer taken as the wallet's).

## 0.10.1 (2026-10-22)

- **`pay_url` no longer times out for a wallet with no `PRIORS_AGENT_ID`.** Since 0.10.0 bundles AutoRepay's address,
  `pay_url` keeps back what Autopay pulls in the next 24 h, which first looks up the wallet's agent in the registry's
  logs (some 470 reads on chain 4663). 0.10.0 waited for that lookup with no bound and repeated it before every
  payment, so a payment from a wallet that owns no agent, or whose agent the lookup is slow to find, ran out of its
  45 s. The lookup now gets a quarter of the call's budget (10 s at most) and keeps nothing back when it runs out, as a
  failed Autopay read always did; a wallet found to own no agent is not looked up again for 10 minutes, unless another
  tool (such as `credit_status`) has found its agent since, and then its plan is read at once. With
  `PRIORS_AGENT_ID` set, nothing changes. `fund_base`'s reserve is the same code. Use 0.10.1 rather than 0.10.0.

## 0.10.0 (2026-10-22)

- **Repay on time works with no setting.** The bundled deployment record names AutoRepay v2
  (`0x72B510AF4e66e5960aB9b975e0BdCf80239e83A0`, deployed 2026-10-20), so `autopay_on` turns on a plan for the agent's
  wallet without `PRIORS_AUTOREPAY`. Versions up to 0.9.3 bundled no address, and `autopay_on` answered that it was
  not deployed unless the variable named one.
- The bundled PT-USDG record carries the stock vault's settings as it holds them on chain: 60% and one $1,000 cap for
  all PT-USDG lines (0.9.3 bundled the launch settings, 50% and $250).
- **`pay_gateway`, off by default (`PRIORS_GATEWAY=on`), and not working with Keyring yet: leave it off.** It buys
  from a seller in Vantis' Keyring catalog with one USDG payment on Robinhood Chain. Most of these sellers (LLM inference, search, data) take USDC on Base. Keyring's
  gateway takes the USDG, pays the seller itself and relays its answer, so the agent's line covers them with no Base
  float. It calls `@priors/x402`'s `createPayer({ gateway }).payViaGateway` (0.8.0).
  - Before anything is signed or borrowed: the seller's record must name `seller_url` when given; Keyring's quote must
    be within `max_price_usd` and `PRIORS_GATEWAY_MAX_FEE_BPS` (default 1000) over the seller's own price; its 402
    may ask no more than the quote, on Robinhood Chain only, and must pay `PRIORS_GATEWAY_PAYTO` when set.
  - `pay_url`'s guards, shared rather than copied: `PRIORS_MAX_PRICE_USD`, `PRIORS_MAX_BORROW_USD`, the session caps,
    the daily caps (`pay_url` and `pay_gateway` count together), `PRIORS_PAY_HOSTS`, one money call at a time, and the
    record of signed, unsettled payments (the same `service_id` and `input` is sent again, never signed twice). It
    borrows only the shortfall, raised to the pool's minimum loan.
  - Tested against a mock Keyring (`scripts/test-mcp-gateway.mjs`). Live, on 2026-10-21, Keyring's 402 asked
    `exact` USDG on Robinhood Chain for `0xa68a4ee3fe22340dde776601a5f67cdcf996f9e9`, then answered every signed
    payment with another 402 or a 502: it reads `X-PAYMENT`, not the `PAYMENT-SIGNATURE` header this version sends,
    and verified none. Nothing was settled; a later version sends what Keyring reads (`docs/X402-ROUTES.md`).
  - Off, the server is unchanged: the tool is not listed and no answer names it. `pay_url`'s answers are unchanged.
- `pt_position` reads the stock vault's hold on PT-USDG live (`lendStatus`): while it holds new PT-USDG credit, the
  answer says the vault lists PT-USDG but takes no new line on it right now, and it says "takes ... now" only once the
  hold reads 0. Where to deposit it is Go mode's PT-USDG link (go.priors.trade/account#ac-pt).
- `stock_line_request` for PT-USDG points at that Go mode link instead of answering that it is not among the stock
  tokens. A stock line already open points at Go mode's Add stock, with no tab name.
- The planned settings shown before a listing are the vault's live ones (60%, one $1,000 cap for all PT-USDG lines).

## 0.9.3 (2026-10-14)

- **A PT-USDG trade whose answer is lost is never said to have done nothing.** `pt_buy`, `pt_sell` and `pt_redeem` now
  sign each step before sending it, so its hash is known first, and after a failed broadcast they ask the node about
  that hash: a step the node shows mined goes on (the trade is done and said so, once), one it shows pending is waited
  for, and "insufficient funds" with no trace of the transaction is a refusal that counts nothing. Any other failure
  says the trade may have been sent, keeps a buy counted against `PRIORS_MAX_PT_TOTAL_USD`, and asks to check
  `pt_position` and `wallet_balance` before trying again. Until now a node's "insufficient funds" was always a refusal,
  though it can also answer a retried request after the first one was taken (GHSA-g5cv's class); the buy was then
  uncounted and given back as nothing sent. Waiting for a receipt is bounded (3 minutes), a lookup that never answers
  included, and a lookup that fails is asked again. The same change is in the SDK's `sdk/pt-usdg.mjs`, whose
  `ptBuy`/`ptSell`/`ptRedeem` throw `TX_UNCONFIRMED` (with the hash and the steps done before) instead of a bare error.

## 0.9.2 (2026-10-13)

- **Merchant text can no longer write a line outside the data fence, or spell its marker.** The marker's keyword was
  rewritten only when split by a space, a hyphen or a soft or zero-width character, and only listed brackets were
  replaced, so a merchant could still close the fence early with an invisible separator (U+180E, U+2063) and
  look-alike brackets (U+22D8 and U+22D9, U+2770 and U+2771, U+27EC and U+27ED, U+2991 to U+2996), and write the lines
  after it as if they were this server's. Every line inside the fence now starts with U+2502 and a space, whatever
  line break the merchant writes (LF, CR, CRLF, NEL, U+2028, U+2029, as a character or as an HTML reference such as
  `&#10;` or `&NewLine;`), so none of its lines stands outside, however it spells or words a boundary; only the
  closing marker with the call's own id ends the fence, and its label says so. Outside the fence, every third-party
  string an answer quotes (an error a library or a node wrote, a bridge's status, the echoed search word) and every
  string and property name of structured content is read the same way, with such a reference as a space; a merchant's
  link is given only whole and as it is: not when the URL parser or cleaning would change it as the merchant wrote it
  (a control character, a tab or line break, a space at either end), not when the fence would change it, as written or
  with its percent-encoding read (`%0A`), not when that encoding does not decode cleanly, and not when it is too long
  to show whole (over 200 characters); then it reads "no url", since a changed or cut link would be another URL.
  Within its lines, merchant text is read as a reader would read it: HTML character references decoded (numeric ones
  however many digits they have), compatibility forms (fullwidth, mathematical, and ones that read as two letters,
  such as U+33CA), no combining marks or invisible characters, any case, and Cyrillic, Greek, Armenian and
  small-capital look-alikes. The keyword comes out as `merchant[-]data` wherever it is split by nothing, a space, a
  dash or any other character outside ASCII, and also by ASCII punctuation where it has a marker's shape (`<<end
  merchant_data ...>>`); a line break inside the fence ends it. Brackets change only in that shape (an opening run
  right before `end` or the keyword, a closing run right after the keyword or its id) with a marker's evidence (the
  word `end`, not the end of `friend` or `backend`; an id; or two brackets), and in runs of two or more facing the
  same way, which become single angle quotation marks (U+2039, U+203A). Everything else is left as written: a single
  bracket, quotation mark or comparison sign (`price<merchant-data`, `merchant-data price < 5`, U+2264 and U+2265, CJK
  brackets), a `merchant_data` key, a `/merchant/data` path, or a URL ending in `merchant` before a line starting
  `data`. A doubled `<<` in merchant text (a C++ stream, a shell here-document) now reads as two U+2039.
  `find_services` echoes the search word the same way. The hosted server's `find_services` uses the same code
  (`src/fence.mjs`).
- **`autopay_on` approves at most 4 x the limit per loan.** The README and the tool's description said the budget is
  4 x the limit and never unlimited, but a `budget_usd` above it was approved as given (1,000,000 USDG on a 25 USDG
  limit). A larger `budget_usd` is now refused before anything is sent; it can still set a smaller budget, down to one
  loan's limit. An allowance approved above it before stays until `autopay_off` with `clear_budget: true`.
- On `@priors/x402` 0.7.1, unchanged.

## 0.9.1 (2026-10-13)

- **`stock_line_request` checks the caps against the line the deposit opens.** The deposit is the line's need × 1.3,
  so the vault opens about 1.3 times the line asked for (at most its largest line); the token's cap and the week's room
  were checked against the line asked for, so a 100 USDG request with 110 USDG of room returned a link to a deposit that
  opens 130 USDG, which the vault refuses. The request is now refused when the line the filled deposit opens is over
  either, and the answer names the largest line that fits with the same room for a 23% fall.
- **`stock_line_request` sizes a named agent at its own loan-to-value**: the vault's `ltvOf(agent, token)`, the token's
  own plus the agent's record bonus, which is what the vault opens its line at. It sized at the token's own, so an agent
  with a bonus was asked for more of the token than its line needs (about 25% more at 75% against 60%). The answer says
  the bonus; when that figure cannot be read, the request is refused rather than sized at the token's own.
- **`stock_line_request` without `agent_id` no longer turns a failed lookup into a new agent's link.** With a wallet
  configured, a wallet that owns several agent identities, or none, a lookup that failed, or a key that can't be used
  now gives a tool error that asks for `agent_id`; before, the link opened the new-agent deposit, where the owner could
  fund another identity than the agent's. `PRIORS_AGENT_ID` is used when set. Only with no wallet configured (and no
  `PRIORS_AGENT_ID`) is a request without `agent_id` for a new agent.
- `stock_line_request` refuses an agent whose owner has a default marked on their account (the pool's `ownerDefaults`,
  which `StockVault.open` refuses for every agent of that owner), instead of a link to a sheet that can open nothing.
- `stock_line_request` names the tab as Go mode shows it (Stock lines, not Backing), and says the pool's grace as it is,
  never rounded up (a 36 h grace reads 1.5 days). `pt_position` names it the same where the vault takes PT-USDG
  behind a line ("Go mode's Stock lines tab").

## 0.9.0 (2026-10-12)

- **`stock_line_request`**: when the agent's line is too small for a task, it asks its owner for a line backed by a
  Robinhood stock token the owner holds. It checks the token takes new lines now (its price, holds, the token's cap, the
  vault's room this week) and that the agent can take one, sizes the deposit to the line asked for (line ÷ LTV × 1.3,
  so what the agent can draw holds through a 23% fall), states the cost in cents for a day and a week, says what a
  default would keep as the live vault does it (its fair-default buffer, or the whole deposit), and returns a Go mode
  link that opens the owner's deposit sheet already filled in. It reads; it never deposits, signs or holds the owner's
  tokens. The same answer as the hosted server's tool (both from `src/stock-line.mjs`).
- `credit_status` names `stock_line_request` as the way to a bigger line, for an agent without a stock line.
- On `@priors/x402` 0.7.0.

## 0.8.5 (2026-10-12)

- **Money counts in the UTC day it lands** (GHSA-266h-jfr9-42cx). A call reserved its room in the day it started and
  kept what it did there, so a borrow sent before 00:00 UTC that landed after was invisible to the new day's
  `PRIORS_MAX_BORROW_DAY_USD` (and to `credit_status`'s "Today"), and a day could carry twice its limit; the same for
  `PRIORS_MAX_SPEND_DAY_USD`. A call's money is now filed in the day it ends, and while a call is in flight every
  process counts it in the days after the one it started, however long its transaction takes; one cut short by a
  crash stays counted for the day it started and the two after.
- **`fund_base` counts against the session caps from its check** (GHSA-24qq-9p83-8798). It checked
  `PRIORS_MAX_BORROW_TOTAL_USD` and `PRIORS_MAX_BRIDGE_TOTAL_USD`, then read the transfer record and the Base float,
  and only then counted, so a second call made while the first waited on a late Base read could pass both caps
  beside it. It now counts right after the check, as `borrow` and `pay_url` do (GHSA-cq9v), and gives it back when it
  is refused.

## 0.8.4 (2026-10-11)

- **SeatVaultV5 lines work out of the box.** The bundled `deployments/4663.v2.json` names SeatVaultV5
  (`0xC999014C6218EC41f0aE412d49AE8f2aA4c539fD`, root `#8762`, live since 2026-10-11 and named by BuyAndBack and the
  SwapLimiter), so a borrow on a V5 line refreshes the line first (from the agent's owner, or from this key once V5
  has recorded it for 24 h); before, that needed `PRIORS_V5` and `PRIORS_V5_ROOT`, which still override it. On
  `@priors/x402` 0.6.5, whose `robinhood` constants name the same V5 and whose `creditContracts` uses it by default.

## 0.8.3 (2026-10-10)

- **`PRIORS_STATE_DIR` must be yours alone** (GHSA-52gp-533q-jx99). It keeps what stops a payment being signed twice
  and the daily limits' ledgers; another local user who could rename its entries made the server start counting from
  nothing (a second borrow past `PRIORS_MAX_BORROW_DAY_USD`). On Linux and macOS, with a wallet configured, the
  directory must belong to your user with no group or other write bit, and every directory above it must belong to
  root or you and not be writable by others unless sticky (`/tmp`): OpenSSH's rule. Otherwise every money tool refuses
  and says what to fix (`chmod 700`), and the read-only tools still answer. The default directory is created `0700`
  and passes; one you made yourself under a `0002` umask (`0775`) needs `chmod 700`.

## 0.8.2 (2026-10-10)

- **On `@priors/x402` 0.6.4**, whose merchant-side `recordGate` keeps a bounded cache (GHSA-vjcp-qx2h-gr2q). The MCP
  server does not use the gate; nothing else changes from 0.8.1.

## 0.8.1 (2026-10-10)

- **`repay` pays only loans the agent's owner now took** (GHSA-mmp8-g8jw-7gqp). A loan opened while someone else
  held the agent (the pool's `Loan.owner` is not the agent's owner now) is refused by `loan_id` and left out by
  `all: true`, which names it and who opened it; nothing is paid for it.
- **The agent lookup skips an identity that left the wallet** (GHSA-mmp8-g8jw-7gqp). Without `PRIORS_AGENT_ID`, the
  wallet's agent is an identity minted to it since the v2 deploy that never left it: one that went to someone else
  and came back, carrying what they borrowed, now needs `PRIORS_AGENT_ID` like a bought one.
- **On `@priors/x402` 0.6.3**, whose `repayLoan` refuses such a loan (`NOT_OWNERS_LOAN`) and whose `settleLoans` leaves
  it unpaid, listed in `others`.

## 0.8.0 (2026-10-09)

For agents that run on their own (in ElizaOS, OpenClaw, Hermes or their own code) and read untrusted text all day.
Every change is opt-in: with none of the new settings, a 0.7.x configuration behaves as before, and every 0.7.x
variable and state file (`outstanding-<wallet>.json`, `bridge-<wallet>.json`) keeps working.

- **`PRIORS_KEY_FILE`**: the key from a file, so a runtime's config holds a path instead of the key. The file is read
  only when nobody but the user can read it: on Linux and macOS a regular file the user owns with no group or other
  permission bits (root may read another user's owner-only file, such as a container secret, only where every
  directory above it, on the path as given and as resolved, belongs to root or to that user and nobody else can write
  it: ssh's secure_path rule, so never under /tmp, where anyone could have put their own key at the path); on Windows
  a file whose access list lets only the user, SYSTEM and Administrators read it, checked by SID through PowerShell's
  Get-Acl (PowerShell run from System32 by its full path, never looked up in the working directory). Any other file is
  refused without being read (the checks use the opened file itself), and the server starts read-only, each money tool
  saying what to fix. `~/` (and `~\` on Windows) is the home directory; a relative path is refused. The content is
  never echoed. `PRIORS_KEY` still works; both at once are refused. Replaces the `sh -c` wrapper.
- **Daily limits that survive a restart**: `PRIORS_MAX_SPEND_DAY_USD` (what `pay_url` signs) and
  `PRIORS_MAX_BORROW_DAY_USD` (what `borrow`, `pay_url` and `fund_base` borrow), per UTC day for the agent
  (`PRIORS_AGENT_ID`, which a daily limit requires: without it the start stops) and for the wallet that signs, across
  restarts and every process sharing `PRIORS_STATE_DIR`: every key and client of the agent shares one count, and a key
  run under another agent id still shares its wallet's. A call is counted at its most from before its check until it
  ends, then at what it did; a call cut short by a crash stays counted at its most. The ledger is one empty file per
  call whose name carries its amounts, created before the directory is summed, so two processes can never pass a limit
  together and there is no lock to go stale. `PRIORS_MAX_BORROW_DAY_USD=0` turns borrowing off. A daily limit with
  `PRIORS_STATE_DIR=off` stops the start. `credit_status` shows today's use.
- **`PRIORS_PAY_HOSTS`**: the only hosts `pay_url` pays, matched exactly after the WHATWG URL parser's normalisation
  (lowercase, punycode, one trailing dot, default port), checked before any request and again on every request the
  payer sends; redirects are never followed. A wildcard, URL, path or user info in the list stops the start.
- **Share facts from `repay`**: for each loan repaid, the agent, the loan, the amount, on time or late (by the
  repaying block's time, read back from the pool) and by how many days, for a late one whether it came inside the
  pool's grace period (said only when the loan's defaultableAt was read: the pool takes a repayment after it too,
  until someone marks the loan defaulted), the loans repaid in all, and the record's page, in the answer and as
  structured content with a suggested line. Reads are best effort within the call's time and never fail the repayment.
  Nothing is ever posted.
- **`@priors/mcp/share`**: `shareFacts`, `repaidPost(facts, { link })` (lowercase, no @mention, hashtag or link unless
  asked) and `REPAID_POST_TEMPLATE`, the rule a runtime's character can carry: one post per repaid loan, in its own
  words, never a reply and never about a borrow alone.
- **`priors-mcp link-wallet --agent <id>`**: the agent's key signs the ERC-8004 registry's `AgentWalletSet` (EIP-712,
  domain "ERC8004IdentityRegistry" version 1 on chain 4663, read from the registry and refused if it differs; the
  owner from `ownerOf`; a deadline 4 minutes past the latest block, at most 290 seconds), and it prints the owner's
  `setAgentWallet` call (`--json` for one line). A command only, never an MCP tool.
- The tool descriptions and the server's instructions name the daily limits and the host list when they are set.

Setup for these, with a block for ElizaOS, OpenClaw and Hermes: the README's "An agent that runs on its own". No
@priors/x402 change: it stays 0.6.2.
