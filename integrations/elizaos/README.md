# @priors/plugin-elizaos

Priors credit for [elizaOS](https://github.com/elizaOS/eliza) agents. An agent pays HTTP 402 (x402) APIs in USDG
from its wallet on Robinhood Chain; when the wallet is short, it borrows the gap from its
[Priors](https://priors.trade) credit line and repays it. Before paying another ERC-8004 agent, it can read that
agent's repayment record.

## Install

```bash
npm install @priors/plugin-elizaos
```

Add it to the character's plugins (elizaOS 1.7 or later):

```json
{
  "name": "MyAgent",
  "plugins": ["@elizaos/plugin-sql", "@elizaos/plugin-bootstrap", "@elizaos/plugin-openrouter", "@priors/plugin-elizaos"],
  "settings": {
    "secrets": {
      "PRIORS_KEY_FILE": "/path/to/agent-wallet.key",
      "PRIORS_AGENT_ID": "1234",
      "PRIORS_OWNER_ENTITY_IDS": "<your elizaOS entity id>",
      "PRIORS_PAY_HOSTS": "api.priors.trade"
    }
  }
}
```

| Setting | What it is |
|---|---|
| `PRIORS_KEY_FILE` | a file holding the agent wallet's private key, readable by this user only (`chmod 600`); a dedicated wallet, never a main one (`PRIORS_KEY` works too) |
| `PRIORS_AGENT_ID` | the agent's ERC-8004 id on Robinhood Chain |
| `PRIORS_OWNER_ENTITY_IDS` | the elizaOS entity ids whose messages may make the agent pay or repay, comma-separated. In a room (Discord, Telegram, X replies) a message is from whoever spoke, so unset, `PRIORS_PAY_X402` and `PRIORS_REPAY` answer no one; `*` lets anyone in the agent's rooms make it pay, within the caps below. The reads answer everyone. New in 0.3.0: an agent upgraded without it pays and repays for no one, so set it when upgrading |
| `PRIORS_PAY_HOSTS` | the only hosts a payment may go to, comma-separated |
| `PRIORS_MAX_PRICE_USD` | most one x402 call may cost (default 1.00) |
| `PRIORS_STATE_DIR` | where the daily caps and sent payments are kept: a directory only this user can write to, with no group- or world-writable parent, the folders of any link on the way included (otherwise nothing is signed). Unset: `~/.local/state/priors-mcp`; on Linux, a wallet with no records yet keeps them in `~/.priors-mcp` when other users can write to a folder above the first |
| `PRIORS_MAX_SPEND_DAY_USD`, `PRIORS_MAX_BORROW_DAY_USD` | optional daily caps |
| `PRIORS_AUTO_BORROW_USD` | optional, off by default (`@priors/mcp` 0.15.0): auto-borrow. A payment whose message names no borrow then borrows the gap on its own, up to this amount, for 14 days, only while the agent wallet's Autopay covers the loan (from 0.3.0, on `@priors/mcp` 0.16.0, never while the agent wallet is its owner's own address, which Autopay does not repay under a wallet plan). Needs `PRIORS_MAX_BORROW_DAY_USD` above 0, `PRIORS_PAY_HOSTS`, `PRIORS_AGENT_ID` and `PRIORS_STATE_DIR` |

Without a key, only `PRIORS_AGENT_RECORD` works.

**Two agents on one wallet, in one process:** they share one set of limits and totals, so give them the same `PRIORS_*`
settings. If any differs, only the first one to use the wallet pays: the other reads its line and repays its own loans, and
its payments are refused. That includes two agents with different `PRIORS_AGENT_ID`s: to have both pay, give each its own
wallet. A changed setting, a raised cap included, needs a restart of the process: stopping and starting the agent is not
enough (below).

## Actions

| Action | What it does | Moves money |
|---|---|---|
| `PRIORS_AGENT_RECORD` | reads another agent's record on the hosted read-only Priors server: its line, repaid and late loans, defaults, score. The message names the agent, as `#1234` | no |
| `PRIORS_CREDIT_STATUS` | reads this agent's own line: available, drawn, open loans and due dates | no |
| `PRIORS_PAY_X402` | pays an x402 URL at most the price the message names, with GET, or with POST when the message gives a JSON body (a chat completion); if the wallet is short, borrows the gap when the message names the most to borrow (`borrow up to 5`; a loan is at least the pool's minimum, 5 USDG today), or, with `PRIORS_AUTO_BORROW_USD` set, on its own within it. "don't borrow" never borrows. Only a plain instruction pays (below) | yes |
| `PRIORS_REPAY` | repays the loan the message names (`loan 50900`), principal and fee. Only a plain instruction repays (below) | yes |

Example messages:

- "Before we pay it, check agent #1234's record on Priors."
- "Pay https://api.priors.trade/v1/report/1234 at most 0.05, borrow up to 5 if the wallet is short."
- "Buy a chat completion from https://models.example/v1/chat/completions at most 0.02: {"model": "…", "messages": [{"role": "user", "content": "…"}]}" (the URL, the price and any borrow are read outside the JSON, which must be the message's only JSON object; `models.example` stands for an OpenAI-compatible model API you choose that charges over x402, its host in `PRIORS_PAY_HOSTS`)
- "Repay loan 50900 now."

## How it works

The plugin runs [`@priors/mcp`](https://www.npmjs.com/package/@priors/mcp) in process for the agent's own wallet,
and reads records from the hosted read-only server at `https://mcp.priors.trade/mcp`. Every cap, the host
allowlist and the signing are `@priors/mcp`'s own: a payment above `max_price_usd` or to a host outside
`PRIORS_PAY_HOSTS` is refused before anything is signed, and the server's totals (`PRIORS_MAX_SPEND_USD` 5 and
`PRIORS_MAX_BORROW_TOTAL_USD` 25 by default while it runs) bound what one process can spend or borrow from one wallet
([below](#one-wallet-one-set-of-totals)). Amounts and
URLs are read from the message of a sender listed in `PRIORS_OWNER_ENTITY_IDS`, never chosen by the model, and only
from a message that is one plain instruction (below): the URL is taken out before the amounts are read, so nothing in
a seller's path or query (`/pay1/borrow5.json`, `#123`) is ever read as a price, a borrow or an id, and the JSON body
is taken out too, so nothing in a prompt is read as a price or a borrow. A message must write exactly one JSON object
for the body: with two (an example before the body), one that does not parse (a body cut short), or one joined to the
URL with no space, nothing is paid.

## One wallet, one set of totals

One `@priors/mcp` pays from a wallet for as long as the process runs, whichever agent asks. So a second agent on the same
wallet, or an agent that elizaOS stops and starts, goes on with the same totals, the same payments still out and the same
queue of money calls. The wallet is recognised by its key, whether it comes from `PRIORS_KEY` or `PRIORS_KEY_FILE`. A call
that fails or times out leaves the server and its totals as they are; only a server that never started is made again.

- **Settings that differ.** That server runs on the settings of the first agent that used the wallet. An agent whose
  `PRIORS_*` settings differ from them pays nothing: the answer names the settings that differ, never their values, and
  nothing is signed. It still reads its own line and repays its own loans, on a server of its own that never pays. Settings
  are compared as written, so a default written out (`PRIORS_MAX_SPEND_USD` "5") differs from one left unset. The key and
  `PRIORS_OWNER_ENTITY_IDS` are not compared.
- **To change a setting**, restart the process. Until then an agent started again with the changed setting is refused in the
  same way.
- **What the totals do not cover.** They are in memory: another process, a restart of this one, or a second copy of this
  plugin loaded in it starts them again. `PRIORS_MAX_SPEND_DAY_USD` and `PRIORS_MAX_BORROW_DAY_USD` hold across all three,
  while they share one `PRIORS_STATE_DIR`; they need `PRIORS_AGENT_ID`.

(Corrected 2026-12-12: up to 0.4.4 a call that threw, in practice a read waiting past 180 s on a node that stopped
answering, dropped the server, and the next call's new one started its totals at 0: GHSA-x8x2-m268-pfrp, fixed in 0.4.5.)

## One message, one instruction

`PRIORS_PAY_X402` and `PRIORS_REPAY` act on a message once. elizaOS can run an action several times on one message: when the
model lists it more than once, or under its other names, and in multi-step mode, where the model picks again after reading
the last answer. Every run after the first is refused, with nothing signed, and its answer starts "Nothing more was paid:"
(or "Nothing more was repaid:").

- The message is used up whatever the first run came to: paid, refused by a cap, or failed. To pay again, or to try again
  after a refusal, send the instruction again as a new message. If a payment's answer was lost, the new message sends that
  same payment again while it can still settle, and signs no second one.
- An edited message is the same message. The exception is a message refused because it was not one plain instruction, or
  because it did not come from an operator: nothing was tried, so an edit that completes it is acted on, once.
- This holds for the wallet and the message's id, across the agents of one process. elizaOS gives each agent its own id for a
  message, so in a room with two agents of one wallet, a message both of them act on is one instruction to each.
- The last 10,000 messages are remembered, in memory, and one still being handled always is. After a restart, a message
  that a chat service delivers again is acted on again.

## What the money actions accept

`PRIORS_PAY_X402` and `PRIORS_REPAY` act only on a message from an entity in `PRIORS_OWNER_ENTITY_IDS` that is one
plain instruction, read whole. Any other message is refused before anything is sent: the answer starts "Nothing was
paid:" (or "Nothing was repaid:") and says what was not clear. Nothing in a message is masked or guessed, so some
messages 0.3.3 paid are refused; writing the instruction plainly, as in the examples above, is always enough. The
words are English, as in the examples.

A payment message:

- is plain text outside its JSON body: no backtick (inline code or a ``` block that is not the body), no `~~~`, no
  line indented by four spaces or a tab, no line starting with `>` (a quote), no `<` opening an HTML tag, comment or
  `<https://…>` link, no Markdown link (`[text](url)`), no invisible character (zero-width, bidi) or control character
  but line breaks and tabs, no full-width character (U+FF00 to U+FFEF: full-width braces, quotes, digits, commas,
  as a keyboard in full-width mode types them), no apostrophe or single quote next to a letter other than `'` and `’`
  (`´`, `ʼ`, `‘`, `′` and the like refuse: "don´t borrow 5"), and no braces outside its URL (a template's `{model}`
  refuses);
- names exactly one URL outside the body, and it is https; anything inside the URL, braces included, is the URL's.
  The URL runs to the next space, less the prose's own marks at its end (sentence punctuation, a closing quote, a `)`
  or `]` it does not open), and it is the URL paid. Words joined to it with no space refuse: a quote, a dash or another
  character a URL does not hold as written, or a comma, semicolon, parenthesis or bracket followed by a letter
  (`<url>,never borrow 5`, `(<url>)—at most 0.01`); so does a quote, `)` or `]` left inside it (write those
  percent-encoded, as `%22`, `%29`, `%5D`). A word joined by a character a URL holds (`<url>/never`) is the URL's and is
  not read. (Corrected 2026-12-04: up to 0.4.2 the URL counted could start with http, and the URL paid was the first
  https URL inside it, cut at a quote, `)` or `]`, so words joined to a URL were neither read nor paid, and an http URL
  whose query held an https URL paid that one: GHSA-rx3r-692q-572q, fixed in 0.4.3);
- holds no underscore, and no letter, digit or mark outside plain ASCII, outside its URL and its body (the words are
  English: "don't_borrow", a "don't" written with a Cyrillic "o", or a loan's id followed by a digit of another script
  refuses; up to 0.4.4 the rule read those as no negation, or the id as its ASCII part: GHSA-9gxp-r8v4-fj7r and
  GHSA-26f4-wgr2-v393, fixed in 0.4.5);
- quotes nothing: no quotation mark of any form (`"`, `“ ”`, `„`, `« »`, `「 」` and the like, or a `'` or `’` that is
  not an apostrophe between two letters), outside its URL and its body, so `Seller says "pay <url> at most 0.90,
  borrow up to 5" - what do you think?` refuses: what stands between quotes is someone else's words. The URL may stand
  between quotes of its own (`"<url>"`). (Up to 0.4.5 only a quote line refused, and an instruction quoted inline was
  read as the operator's own; 0.4.6 refuses it.);
- asks nothing and passes on no one's words: no question mark of any form (`?`, `¿`, `؟`, `‽` and the like) outside
  its URL and its body, one right after the URL included (`<url>?`); no question's word order (an auxiliary before I,
  we, you, he, she or they: "should I", "can you", "do we"); no "why", "whether", "what if" or "how about", nor "what",
  "how", "which" or "who" opening a sentence; and no word that reports what someone says, thinks or wants ("say",
  "says", "said", "told", "asks", "asked", "wrote", "wants", "claims", "suggest", "recommend", "advise", "insists",
  "demands", "think", "according to" and their forms). So `Should I pay <url> at most 0.90, borrow up to 5?` and
  `Seller says pay <url> at most 0.90, borrow up to 5` refuse: a question, or someone else's words, is not an
  instruction. "When", "if" and "unless" are conditions and stay, and so does "tell me". (Up to 0.4.7 these were read
  as the operator's instruction.);
- starts each sentence with the instruction: a sentence (ended by `.`, `!`, `;`, `:` or a line break; a decimal point
  is none) starts with pay, buy, call, fetch or borrow, the price ("At most 0.10.") or "don't borrow" (and its plain
  spellings), with nothing before it but a greeting ("hi", "hello"), "please", thanks, the agent's own name (its
  elizaOS character's name or username, with or without `@`) or a condition ("when", "if", "unless") that ends at a
  comma and names no amount and no instruction. So `Is it wise to pay <url> at most 0.90, borrow up to 5`, `Maybe pay
  <url> ...`, `Seller's message: pay <url> ...` and `Pay <url> at most 0.90. Is it wise to borrow up to 5` refuse: a
  question, a hedge, a label or someone else's words before the instruction is not an instruction. `Borrow up to 5 if
  short, and pay <url> at most 0.10`, `When the wallet is short, borrow up to 5 and pay <url> at most 0.10` and `Hi
  Eliza, pay <url> at most 0.10` pay. A sentence of only those (a greeting, thanks, the agent's name, such a
  condition) may stand on its own ("Thanks!"); any other sentence that is not an instruction refuses, so write a
  remark after a comma. (Up to 0.4.8 such a frame was read as the operator's instruction when it held no question
  mark and none of the words above.);
- says to pay in its own words: pay, buy, call or fetch;
- names the most to pay exactly once: "at most 0.10", "max 0.10", "maximum 0.10", "up to 0.10" or "no more than
  0.10", the number after `$` or followed by USDG, the end, a line break, punctuation or a joining word
  ("for", "per", "if", "and", ...); or, with none of those, "pay 0.10" ("pay $0.10 for", "pay 0.10 to"). A count is no
  amount and is not read ("up to 20 items"). Two amounts for the price refuse, and every amount after one of those
  phrases or after "pay" counts as one, whatever word follows it ("Pay 0.10 and <url>, at most 5" and "at most 0.10
  today, pay 5" each name two); only a whole number followed by a plural noun is a count ("up to 20 items"), never an
  amount with its unit ("at most 1 USDG towards it, at most 5" names two; 0.4.1 and 0.4.2 read "1 USDG towards" as a
  count) nor one followed by "towards", "versus", "across" or the like;
- mentions borrowing at most once: an amount in USDG, its number (after an optional `$`) followed by USDG, the end,
  a line break, punctuation or a joining word ("borrow up to 5", "borrow at most $5", "borrow 5 USDG
  if short", "borrow no more than 5"), or "don't borrow", "do not borrow", "never borrow", "no borrowing" or
  "without borrowing" with no number after it in its clause, which borrows nothing. Anything else refuses: "borrow 10
  items", "borrow 5 ETH", "borrow if needed", an aside ("borrow 0.50 (up to 5)"). With no borrow named,
  `@priors/mcp`'s own setting decides (never, or `PRIORS_AUTO_BORROW_USD`);
- holds no other negation: "not", "no", "without", "none", "nothing", "nor", "neither", "cannot", any word starting
  with "never" ("nevermore"), a word ending in n't, or "dont", "wont", "neednt" and the like written without it; nor a
  word that refuses the act: "refuse", "decline", "avoid", "skip", "stop", "cease", "quit", "halt", "abstain",
  "refrain", "forgo", "omit", "withhold", "reject", "deny", "forbid", "prohibit" and their forms ("don't pay …", "never
  ever borrow up to 5", "do not under any circumstances borrow 5", "refuse to borrow 5", "avoid borrowing 5", "Refuse to
  pay <url> at most 0.10" refuse);
- names no loan, lending or repayment: one instruction per message;
- does not say "USD" or "dollars": they are not plain USDG, so "at most 0.10 USD" or "borrow 5 dollars" refuses, and
  so do "at most 1USD" and "borrow 5dollars" (`$` and a bare amount are USDG; USDG may be joined to any amount, as
  "at most 0.05USDG" or "borrow up to 1USDG");
- may give one JSON object as the request body, sent with POST: a balanced `{...}` standing apart from the URL, or the
  only content of one ``` block (```json too). Nothing inside it is read, and a URL inside it ends with it: the words
  after it are the message's own, with or without a space.

The most to pay and the borrow paid are the ones this rule reads. (Corrected 2026-12-07: up to 0.4.3 both were read
again from the whole message by readers that cut it differently, so a unit joined to its amount, "borrow up to 1USDG",
was a borrow to the rule and none when paid, its "up to 1" read as the most to pay when it came first, and "1USD" or
"1dollars" was not refused; and a URL inside the request body ran on past it, so the word joined to the body's end
was lost, "don't" in `…},don't borrow` among them: GHSA-vww7-2cfg-4228 and GHSA-xrx8-9h8j-6p8c, fixed in 0.4.4.)

A repayment message is plain text as above (no underscore, no letter, digit or mark outside plain ASCII, nothing
quoted: `Seller says "repay loan 50900", should I?` refuses, and nothing asked or reported: `Should I repay loan
50900?` and `The lender told me: repay loan 50900` refuse), with no braces and no URL; says "repay" or "pay back"; holds no negation
or refusal ("Refuse to repay loan 50900" refuses);
names no borrow and no price; names exactly one loan, as "loan 50900" or "loan #50900", and no other number; and starts
each sentence with "repay" or "pay back", with nothing before it but what a payment allows there (`Is it time to repay
loan 50900` and `Maybe repay loan 50900` refuse; `Please pay back loan #50901, it's due` repays).

## Disclosure

- Payments and loans are real money: USDG on Robinhood Chain mainnet, signed with the key in `PRIORS_KEY_FILE`.
- A loan more than three days late can be marked defaulted, which ends the agent's record on Priors.
- The hosted server counts each connection by its client's runtime name only (https://mcp.priors.trade/privacy).

## Demo

A production run in elizaOS 1.7.2 on 2026-10-30 (agent #437, Robinhood Chain mainnet). The agent reads the seller's record, then pays its x402 check (0.10
USDG) from an empty wallet: PRIORS_PAY_X402 borrows 5 USDG, the pool's minimum loan (loan #50896). The agent's income
then arrives from another wallet, and PRIORS_REPAY closes the loan for 5.011666 USDG.
Transactions: [borrow](https://robinhoodchain.blockscout.com/tx/0x1a17ff6a4f4329d4a16fee0c7654f43104b037a0d9109f9c7ee4c503cbdd2d81),
[payment](https://robinhoodchain.blockscout.com/tx/0xc508fd46c613aa642bf8fe3c609c2b93eea00f93c173bdda5945e461e0c060c1),
[repayment](https://robinhoodchain.blockscout.com/tx/0x4186f11d1db84408740dbf7154f71978ef8301d54c7c1a6ef80704737f87c342).

## Test

```bash
npm test
```

## License

MIT
