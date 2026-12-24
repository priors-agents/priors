# Changelog

## 0.4.12 (2026-12-24)

No security fix, and nothing of the plugin's own changes. It runs `@priors/mcp` 0.27.1 (it ran 0.27.0), on `@priors/x402`
0.13.0 (it ran 0.12.0). Of that package's changes, these reach this plugin:

- A borrow, a repayment and their approvals go with 25% more gas than the node estimates; gas that is not used is not
  charged. Before, a borrow could need a little more gas than its estimate, run out and fail. One that still runs out of gas
  says so, and says what did not happen.
- With `PRIORS_AGENT_ID` unset, an identity that the wallet once transferred to itself is found again.
- When the wallet owns no agent, the answer names `start`, which registers one and, while an invite is open to the wallet,
  takes the first line. This plugin has no action for it; `start` of `@priors/mcp` does it.
- Reading the line of an agent with a line of 25 USDG or more says that its owner can ask another backer for more on the
  line board, and that no line is promised.

The others are in tools this plugin does not offer.

## 0.4.11 (2026-12-23)

No security fix, and nothing of the plugin's own changes. It runs `@priors/mcp` 0.27.0 (it ran 0.26.2), on `@priors/x402`
0.12.0 (it ran 0.11.3). Of that package's changes, these reach this plugin:

- With `PRIORS_AGENT_ID` unset, a wallet that owns two or more agents is looked up again, and the answer names the agents, so
  that you can set `PRIORS_AGENT_ID` to one. 0.26.2 had repaired this for a wallet with one agent.
- Autopay now works for an agent that is its own owner. This plugin has no action that turns it on; `autopay_on` of
  `@priors/mcp` does. While it is on, a payment that borrows sends one more small transaction, which marks the loan for
  repayment, and the answer says so. While it is off, the answer to such a payment says that nothing will repay the loan by
  itself, and by when to repay it.
- Reading the line and repaying say when the agent's record has earned the treasury's 25 USDG line. This plugin does not take
  that line; `raise_line` of `@priors/mcp` does.
- With Base on in the process env (`PRIORS_BRIDGE=across`; off by default), two processes that share one wallet and one records
  folder stay within `PRIORS_MAX_BASE_FLOAT_USD` together: the balance on Base is read again right before a deposit.
- With `PRIORS_SOCIAL=on` in the process env (off by default), reading the line can end with how many posts answer or
  name the agent since its own last post.

The others are in tools this plugin does not offer.

## 0.4.10 (2026-12-23)

Two security fixes. Every earlier version is affected and should be upgraded. If two of your agents share a wallet, read
the first of the two bullets at the end before you upgrade.

It runs `@priors/mcp` 0.26.2 (it ran 0.24.1), on the same `@priors/x402` 0.11.3. Of that package's changes since, these reach
this plugin:

- A payment signed earlier and still out is sent again only within the terms of the message that asks again, its price
  included (0.25.3).
- The records folder (`PRIORS_STATE_DIR`): with it unset, payments no longer refuse on an ordinary Ubuntu account, whose
  `~/.local` the user's own group can write to; a wallet with no records yet keeps them in `~/.priors-mcp` there (0.26.1).
  A folder or a key file reached through a link is checked whole (0.26.2). When another user could have moved earlier records
  away, `@priors/mcp` says that a wallet's records start new only on its own first line and in its instructions, and this
  plugin shows neither: if the wallet was used before, set `PRIORS_STATE_DIR` to its records.
- An answer about a transaction that may be out names its hash, also when the call ran out of time, and one about a payment
  whose answer was lost names its authorization's nonce (0.26.1).
- With Base on in the process env (`PRIORS_PAY_NETWORKS`, `PRIORS_BRIDGE`, `PRIORS_AUTO_BASE_USD`; off by default), a payment
  that ran on for minutes could bring the Base float above `PRIORS_MAX_BASE_FLOAT_USD` once; it no longer can (0.26.2).
- With `PRIORS_AGENT_ID` unset, reading the line, repaying and paying on credit work again: the lookup of the wallet's agent
  had been timing out (0.26.2).

The others do not: they are in tools this plugin does not offer (posts, files, post-quantum keys, the board).

- **One set of session totals for a wallet, for the whole process** (a security fix). One `@priors/mcp` pays from a wallet for
  as long as the process runs, whichever agent asks: the session totals (`PRIORS_MAX_SPEND_USD`,
  `PRIORS_MAX_BORROW_TOTAL_USD`), the payments still out and the queue of money calls are the wallet's. The wallet is
  recognised by its key, from `PRIORS_KEY` or `PRIORS_KEY_FILE`.
  - **An agent whose `PRIORS_*` settings differ from those of the first agent that used the wallet pays nothing.** The answer
    names the settings that differ, never their values. It still reads its line and repays its own loans. This includes two
    agents with different `PRIORS_AGENT_ID`s: to have both pay, give each its own wallet.
  - **A changed setting needs a restart of the process**; stopping and starting the agent is not enough.
  - **Residual:** the totals are in memory, so another process, a restart of this one, or a second loaded copy of the plugin
    starts them again. The daily limits, when set, hold across those.
- **One message is acted on once** (a security fix). `PRIORS_PAY_X402` and `PRIORS_REPAY` act on a message once for the wallet,
  across the agents of a process. A later run is refused with nothing signed, whatever the first one came to. To pay again,
  or to try again after a refusal, send the instruction again as a new message.
  - **Residual:** the messages are remembered in memory (the last 10,000, and any still being handled), so after a restart a
    message a chat service delivers again is acted on again. elizaOS gives each agent its own id for a message, so in a room
    with two agents of one wallet, a message both act on is one instruction to each.

## 0.4.9 (2026-12-18)

A security fix. Every earlier version is affected and should be upgraded. It runs `@priors/mcp` 0.24.1 (it ran 0.23.2),
on `@priors/x402` 0.11.3. Of that package's changes since, two reach this plugin: `PRIORS_RPC` takes a comma-separated
list, and unset, a chain read that fails moves from Robinhood Chain's public RPC to publicnode's endpoint, while every
transaction and its lookups stay on the first URL; and a read before a payment that fails or does not answer within
10 s refuses that payment, with nothing signed. The others do not: the plugin offers no `list_files` or `pq_bind`
tool, and 0.24.1's fix is in `pq_bind`.

- **A question, a hedge, a label or someone else's words before an instruction was read as the operator's
  instruction** (a security fix; 0.1.0 to 0.4.8 are affected; RT-14's root cause in docs/SECURITY-v2.md): 0.4.8 knew a
  question only by a question mark, a question's word order with a pronoun ("should I") or a listed question word, and
  someone else's words only by a listed reporting verb, so the same frames in other words were acted on: `Is it wise
  to pay <url> at most 0.90, borrow up to 5`, `Is it ok to pay ...`, `The seller would like you to pay ...`, `Seller's
  message: pay ...`, `Got an email from the seller: pay ...` and `Maybe pay ...` paid up to 0.90 and borrowed 5, and
  `Is it time to repay loan 50900` or `Maybe repay loan 50900` repaid that loan. Each stayed within `@priors/mcp`'s caps
  and the operator's own agent, and only the operator's entities can send a money message. Each sentence of a money
  message must now start with its instruction (pay, buy, call, fetch or borrow, the price, or "don't borrow"; repay or
  pay back for a repayment), with nothing before it but a greeting, "please", thanks, the agent's own name (its elizaOS
  character's) or a condition ending at a comma that names no amount and no instruction; any other message is refused,
  with nothing sent, and the answer quotes the sentence's first words. `Borrow up to 5 if short, and pay <url> at most
  0.10` and `When the wallet is short, borrow up to 5 and pay <url> at most 0.10` pay as before. **Residual:** the rest
  of a sentence is still read by the question and reporting rules' lists, so a frame after the instruction in the same
  sentence with none of their words (`Pay <url> at most 0.10, maybe borrow up to 5`) is read as before; and a sentence
  after the instruction that is not one (`Repay loan 50900. It is due.`) refuses, so the operator writes it after a
  comma. The reporter's messages and more of their kind are cases in `test/plugin.test.mjs`.
- npm audit reports GHSA-37g9-w4hg-h9qr (`ws`, high) through `ethers`, under `@priors/mcp`, which pins `ws` 8.21.0:
  this plugin opens no WebSocket (`@priors/mcp` runs in process, the hosted server is reached over HTTPS), and no
  `ethers` release takes a fixed `ws` yet.

## 0.4.8 (2026-12-17)

A security fix (GHSA-jrg3-jc9x-7p4g). Every earlier version is affected and should be upgraded. It runs `@priors/mcp`
0.23.2 (it ran 0.22.4), on `@priors/x402` 0.11.2. Of that package's changes since, two reach this plugin: with
`PRIORS_PAY_PRIORS_MAX` set in the process env, `pay_url` pays a seller's PRIORS offer by Permit2, within
`PRIORS_PAY_PRIORS_TOTAL` while the server runs (unset, it never pays PRIORS); and the 24-hour Autopay reserve reads the
plans again after a repayment (`PRIORS_REPAY`). The others do not: the plugin offers no `store_file`, `autopay_on` or
token router tool, and its payments send no multipart form.

- **A question, or someone else's words passed on, was read as the operator's instruction** (a security fix; every
  version is affected; RT-14's root cause in docs/SECURITY-v2.md): 0.4.6 refused a seller's instruction between
  quotation marks, but the same words asked or reported without them were acted on: `Should I pay <url> at most 0.90,
  borrow up to 5?` paid up to 0.90 and borrowed 5, `Seller says pay <url> at most 0.90, borrow up to 5. What do you
  think?` did the same, and `Should I repay loan 50900?` repaid that loan. Each stayed within `@priors/mcp`'s caps and
  the operator's own agent, and only the operator's entities can send a money message. A money message is now refused,
  with nothing sent, when the operator's words hold a question mark of any form (one right after the URL included), a
  question's word order ("should I", "can you", "do we"), "why", "whether", "what if" or "how about", "what", "how",
  "which" or "who" opening a sentence, or a word that reports what someone says, thinks or wants ("says", "said",
  "told", "asked", "wrote", "wants", "suggest", "according to" and the like); the answer says a question, or someone
  else's words, is not an instruction. "When", "if" and "unless" stay conditions, and "tell me" stays an instruction.
  **Residual:** a polite request asked as a question ("Can you pay <url> at most 0.10?") is refused too; the operator
  writes it as an instruction. The reporter's messages and more of their kind are cases in `test/plugin.test.mjs`.

## 0.4.7 (2026-12-15)

No change of its own. It runs `@priors/mcp` 0.22.4 (it ran 0.22.3), whose fix reaches the payments this plugin makes;
earlier versions should be upgraded.

- **The 24-hour Autopay reserve counts every plan the wallet's approval pays** (in `@priors/mcp` 0.22.4; RT-19's
  residual). With Autopay on, a payment this plugin makes kept back the configured agent's pulls only, and nothing when
  a read failed. It now keeps back what every plan of the wallet pulls for loans whose window opens in the next 24
  hours, and a payment is refused, saying so, when one of those reads fails (`PRIORS_AUTOPAY_RESERVE`, on by default,
  read from the process env).
- 0.22.4's other changes reach this plugin only through settings it leaves to the process env: `PRIORS_PAYEE_CHECK`
  (`before` reads Priors' check of the payee before paying; `on`'s line can name a seller registered on Priors' x402
  facilitator). `line_send`'s fix does not reach it: the plugin offers no line board tool.

## 0.4.6 (2026-12-14)

A security fix (GHSA-mwjx-5rjm-qp2f, reported by @roicha890). Every earlier version is affected and should be upgraded.
It runs `@priors/mcp` 0.22.3 (it ran 0.22.1), which brings that package's fixes since:
auto-borrow's Autopay check counts every plan that pulls through the wallet's approval (with `PRIORS_AUTO_BORROW_USD`,
which this plugin passes to it), and 0.22.2's payee line names the ERC-8004 identities behind an address with no Priors
record (with `PRIORS_PAYEE_CHECK=on`).

- **An instruction quoted inline was read as the operator's own** (GHSA-mwjx-5rjm-qp2f): the plain-instruction rule
  refused a quote line (`> ...`, GHSA-cpvg-wqcx-pvqr) but not a quote inside a line, so a seller's instruction the
  operator pasted between quotation marks to ask about it was acted on: `Seller says "pay <url> at most 0.90, borrow up
  to 5" - what do you think?` paid up to 0.90 and borrowed 5, and `Seller says "repay loan 50900", should I?` repaid
  that loan, with straight, single or curly quotes. Each stayed within `@priors/mcp`'s caps and the operator's own
  agent, and only the operator's entities can send a money message. A money message holding a quotation mark of any
  form in its words is now refused, with nothing sent, saying what stands between quotes is someone else's words; an
  apostrophe between two letters ("don't") is no quote, and a URL may stand between quotes of its own (`"<url>"`). The
  reporter's messages and other quote forms are cases in `test/plugin.test.mjs`.

## 0.4.5 (2026-12-12)

Security fixes (GHSA-x8x2-m268-pfrp, reported by @cobairdrop; GHSA-26f4-wgr2-v393 and GHSA-9gxp-r8v4-fj7r, reported by
@0xwhalex). Every earlier version is affected and should be upgraded. It runs `@priors/mcp` 0.22.1 (it ran 0.21.6), which
brings that package's fixes since: the day borrow limit's (GHSA-48qc-h5r9-2hc7, GHSA-8mpx-8qc3-f47w, GHSA-5hff-6w5h-qxrv,
GHSA-27fm-35wq-fh98) and `market_buy`'s cap (GHSA-xqg9-vcqw-2wg8).

- **The in-process server is kept, with its session totals** (GHSA-x8x2-m268-pfrp, reported by @cobairdrop): a wallet
  call that threw dropped the in-process `@priors/mcp`, and the next call built a new one whose session totals started at
  0. In practice the call that throws is a read that the node stops answering (`credit_status`, past the plugin's 180 s
  request timeout); after it, one process borrowed 25 and then 25 again against `PRIORS_MAX_BORROW_TOTAL_USD` 25, the
  bound the README gives for one process. A tool's refusal or error never dropped it. The server is now kept for the
  runtime's life (a timeout leaves that connection whole); only one that never connected is made again, and the hosted
  read server's connection is still opened again after a failure. `@priors/mcp` 0.22.1's `credit_status` also answers
  within 45 s. A case in `test/plugin.test.mjs`.
- **The operator's words are plain ASCII** (GHSA-26f4-wgr2-v393 and GHSA-9gxp-r8v4-fj7r, reported by @0xwhalex): the
  rule's scans read ASCII letters and digits only, and "_" joins two words into one. So "Repay loan 5090" followed by an
  Arabic-Indic zero (or a digit of another script, a superscript, subscript or circled digit) repaid loan 5090
  (GHSA-65vj-5jm2-g33p's root cause; 0.4.1 refused the full-width block only), "don't_borrow", "do_not_borrow" or
  "no_borrowing" named no borrow, leaving it to `@priors/mcp`'s auto-borrow setting, and "don't borrow up to 5" with a
  Cyrillic "o" in "don't" was a borrow of 5 (RT-16's root cause, GHSA-5ffx-743f-prg3). A money message whose words,
  outside its URL and its JSON body, hold an underscore or a letter, digit or mark outside ASCII is refused, with nothing
  sent, saying which. Each spelling is a case in `test/plugin.test.mjs`.

## 0.4.4 (2026-12-07)

Security fixes (GHSA-xrx8-9h8j-6p8c and GHSA-vww7-2cfg-4228, reported by @z121245017-ai). 0.3.0 to 0.4.3 are affected
and should be upgraded. Still on `@priors/mcp` 0.21.6. Each below is a message 0.4.3's plain-instruction rule passed
whose most to pay or borrow was then read again, differently, from the whole message. The values paid are now the
ones the rule read, and a message the plugin's other readers read differently is refused with nothing sent.

- **A URL inside the request body ran past it** (GHSA-xrx8-9h8j-6p8c): the readers took the URLs out of the message
  before its body, so a URL in the body ran on past its closing `"}` and took the word joined to it.
  `{"u":"https://…"},borrow up to 1` paid up to 1 with no borrow named, and `…},don't borrow` named no borrow,
  leaving it to `@priors/mcp`'s own setting (its auto-borrow, when on); since 0.3.1 for the borrow, 0.3.2 for the
  most to pay. The body is now taken out first, so a URL inside it ends with it, and such a message pays what it names.
- **A unit joined to its amount** (GHSA-vww7-2cfg-4228): the borrow reader wanted a word boundary after the number,
  and there is none between a digit and a letter. "borrow up to 1USDG, at most 0.05" paid up to 1 with no borrow,
  "at most 0.05, borrow up to 1USDG" dropped the borrow, and "borrow up to 0.50USDG" was a borrow of 0 (since 0.3.0).
  "at most 1USD" and "at most 1dollars" were read as USDG instead of refused (since 0.4.0). A borrow now reads "1USDG"
  as 1 USDG, as the rule does, and USD or dollars joined to an amount refuse as they do with a space.

## 0.4.3 (2026-12-04)

Security fixes (GHSA-rx3r-692q-572q, reported by @startebessa12000-blip). 0.3.1 to 0.4.2 are affected and should be
upgraded. On `@priors/mcp` 0.21.6 (was 0.21.4), with `@priors/x402` 0.9.1: among their changes, a treasury rule's total
holds across servers of one wallet (GHSA-8rmr-7h6m-xvj9, the report's third point), and `line_take` and `line_offer`
act only on a request its agent's owner signed (GHSA-5wgw-3rp2-7j48). Each below is a message 0.4.2's
plain-instruction rule acted on that it should have refused; each now refuses with nothing sent.

- **Words joined to the URL**: the rule counted one URL up to the next space and read the words without it, but paid
  the first `https://` inside it, cut at a quote, `)` or `]`. So words joined to a URL with no space were neither read
  nor paid: "Pay <url>,never borrow 5" and "Pay (<url>),don't borrow 5" borrowed 5 (and the first paid `<url>,never`),
  "Pay (<url>)—at most 0.01, or at most 1" paid up to 1, and "Pay http://…?target=https://…" paid the https URL in
  the query. The URL paid is now the one the rule counts: https, up to the next space less the prose's own marks at its
  end (sentence punctuation, a closing quote, a `)` or `]` it does not open). A message is refused when a mark joins
  words to its URL (a quote, a dash or another character a URL does not hold as written; a comma, semicolon,
  parenthesis or bracket followed by a letter), or when a quote, `)` or `]` inside it leaves where it ends unclear:
  write those percent-encoded, or put a space after the URL. A URL with such a mark inside it that 0.4.2 paid up to
  the mark is refused now (`…#)borrow$5`, `?filter=a[0]`, `/Foo_(bar)`).
- **The most to pay, with its unit, taken for a count**: 0.4.1's once-only count of the most to pay read a whole
  number followed by a word ending in s as a count ("up to 20 items"), its unit or not, so "at most 1 USDG towards it,
  at most 5" named it once and paid up to 5 (`@priors/mcp` refuses above `PRIORS_MAX_PRICE_USD`, 1 by default). An
  amount with its unit now always counts, and "towards", "versus", "across" and the like are no nouns: such a message
  names the most to pay twice and refuses.

## 0.4.2 (2026-12-03)

On `@priors/mcp` 0.21.4 (was 0.21.2), with `@priors/x402` 0.9.0: among their changes, `credit_status` says "No new
loans" while the pool is paused or the line's backer would refuse, a payment another session of the wallet signs counts
a move or a save in progress, a Base payment refused by the float recheck stays counted, and a Relay return's fee cap
holds on the quote's minimum out. No change to this plugin's own reading of messages.

## 0.4.1 (2026-12-03)

Security fixes (GHSA-65vj-5jm2-g33p, reported by @Franzbrauws; the follow-ups to GHSA-5ffx-743f-prg3 and
GHSA-936h-5gqm-mjxm, reported by @fleuriea; GHSA-9fph-r7h5-fjcv, reported by @Franzbrauws). 0.4.0 and earlier are
affected and should be upgraded. Each is a spelling 0.4.0's plain-instruction rule read as a plain instruction; each now
refuses with nothing sent.

- **A body between full-width braces** (GHSA-9fph-r7h5-fjcv, reported by @Franzbrauws): the parser knew only ASCII
  braces, so a body written between `｛` and `｝` (U+FF5B, U+FF5D) was no body. Its words stayed in the message: a
  prompt's "up to 3" was read as the most to pay, its "borrow up to 5" as a borrow the message never named, and the
  payment went out as a GET with no body. A message holding any character of the Halfwidth and Fullwidth Forms block
  (U+FF00 to U+FFEF) outside its JSON body now refuses, as markup does, with nothing sent: full-width braces, quotes,
  digits and punctuation. So does "repay loan 5090０", which repaid loan 5090 (GHSA-65vj-5jm2-g33p, reported by
  @Franzbrauws). A JSON body may still hold full-width text; nothing inside it is read.
- **Apostrophes other than `'` and `’`** (GHSA-5ffx-743f-prg3, reported by @fleuriea): "don't borrow 5" written with
  another apostrophe (`´`, `ʼ`, `‘`, `′`, `‵`, `ʹ`, `ˈ`) was not read as a negation, so it borrowed 5. A character that
  looks like an apostrophe or a single quote, next to a letter, other than `'` (U+0027) and `’` (U+2019), now refuses
  the message.
- **Refusals the negation list did not name** (GHSA-5ffx-743f-prg3, reported by @fleuriea): "refuse to borrow 5",
  "decline to borrow 5", "avoid borrowing 5", "skip borrowing 5", "stop borrowing 5", "nevermore borrow 5" and "neednt
  borrow 5" borrowed 5; "Refuse to pay <url> at most 0.10" paid and "Refuse to repay loan 50900" repaid. A word that
  refuses the act (refuse, decline, avoid, skip, stop, cease, quit, halt, abstain, refrain, forgo, omit, withhold,
  reject, deny, forbid, prohibit and their forms), any word starting with "never", and a contraction written without its
  apostrophe ("neednt", "hasnt") now refuse, as a negation does.
- **The most to pay named twice** (GHSA-936h-5gqm-mjxm, reported by @fleuriea): the once-only count saw only an amount
  followed by one of its joining words, so "Pay 0.10 and <url>, at most 5" and "Pay <url> at most 0.10 today, pay 5"
  were paid at 5. Every amount after a cap phrase or "pay" now counts, whatever word follows it; only a whole number
  followed by a plural noun is a count ("up to 20 items"). The price itself is read as before.

On `@priors/mcp` 0.21.2 (was 0.21.0): among its changes, a bid whose transaction was replaced is settled from the
market's events and not signed again, `stock_assets` counts a token as taking new lines only when a line can open on
it, sessions paying on Base at the same moment no longer sign past the float, and the day's borrow limit counts the
loans another client of the agent took today.

## 0.4.0 (2026-12-01)

Security fixes from the private reports of 2026-11-26 to 2026-11-30 (GHSA-x6mv-mg3m-653r, GHSA-6pm6-mrw2-rh79,
GHSA-g77h-2w49-rv5q, GHSA-cpvg-wqcx-pvqr, GHSA-5ffx-743f-prg3, GHSA-4m7c-8prx-4rv8, GHSA-936h-5gqm-mjxm). 0.3.3 and
earlier are affected and should be upgraded.

GHSA-cx78-96vm-cgw6 (reported by @Puteri910 on 2026-12-01, after this release) is fixed here too: an indented block,
or HTML such as `<details>`, `<script>` or `<style>`, before the instruction now refuses the message with nothing sent.

**Breaking: the money actions act only on a plain instruction.** Each report since 0.1.0 found a spelling the parser
read as the operator's own words, and each was fixed by masking that spelling. `PRIORS_PAY_X402` and `PRIORS_REPAY` now
act only on a message that is one plain instruction, read whole, and refuse any other before anything is sent, saying
what was not clear. The rule is in the README's "What the money actions accept". It refuses some messages 0.3.3 paid:
braces beside the body (a template's `{model}`), an example in a ``` block, a quote, a negation other than "don't
borrow", a price named twice, a borrow that is not an amount in USDG (GHSA-936h-5gqm-mjxm, reported by @fleuriea), an
amount in USD or dollars. Writing the instruction plainly, as in the README's examples, is enough.

- **Braces ended early by a string** (GHSA-x6mv-mg3m-653r, reported by @steffanomcrey): a `}` inside a single-quoted
  string after `=` or `(`, or inside a backtick string, closed the braces, and the rest of them was read as the price or
  a borrow. Braces outside the URL that are not the request body now refuse the message.
- **Markdown code other than ```** (GHSA-6pm6-mrw2-rh79, reported by @hdr2804; also GHSA-g77h-2w49-rv5q, @Puteri910): a
  `~~~` fence, an indented block or a `` `…` `` span was read: its URL, its price, its borrow, the loan to repay and the
  request body. A backtick, `~~~` or an indented line outside the body now refuses the message.
- **Quote lines and HTML comments** (GHSA-cpvg-wqcx-pvqr, reported by @Puteri910): a `>` line or a `<!-- -->` comment
  was read, the action's trigger word too. A quote line, HTML or a Markdown link now refuses the message.
- **A no-borrow instruction borrowed** (GHSA-5ffx-743f-prg3, reported by @fleuriea): "never ever borrow up to 5" or "do
  not under any circumstances borrow 5" was a borrow of 5. A negation now refuses the message, except the plain "don't
  borrow" (and "do not borrow", "never borrow", "no borrowing", "without borrowing", with no number after it), which
  borrows nothing; "don’t borrow" written with a curly apostrophe is read as it too (0.3.3 left that borrow to
  `PRIORS_AUTO_BORROW_USD`). "Don't pay …" and "Don't repay loan …" now refuse.
- **A count after the borrow's number** (GHSA-4m7c-8prx-4rv8, reported by @Septianirinjani): "borrow up to 10 items" was
  a borrow of 10. A borrow's number must be an amount in USDG; a count or another unit after it refuses the message.
- **USD and dollars are not USDG.** 0.3.3 read "at most 0.10 USD" or "borrow 5 dollars" as USDG. A payment message
  naming USD or dollars now refuses; `$` and a bare amount are USDG, as "USDG" is.

On `@priors/mcp` 0.21.0 (was 0.19.1): among its changes, a payment's record is written under the state file's lock
before the payment leaves, or the payment is not sent (behind a lock another process held for more than 2 s, each
session of the wallet paying the same purchase could send its own).

## 0.3.3 (2026-11-18)

A security fix (GHSA-f65r-wprp-x48q, reported by @mr-hrydarie). 0.3.2 should be upgraded.

- **The parser hides words in an unclosed body or block.** A `{` that a quote opens and that never closes (a JSON body
  cut short) runs to the end of the message, and such a body is not a JSON object, so nothing is paid; a ``` block
  that never closes runs to the end of the message, as Markdown reads it; and inside braces a single-quoted string is
  read whole where a string can open (after `{`, `[`, `,` or `:`), so a `}` inside it does not close the braces, while
  an apostrophe in words is still no string. None of their words is read as the price, a borrow or an id. A lone `{`
  that is not JSON and never closes still hides nothing after it, as in 0.3.2.

Still on `@priors/mcp` 0.19.1.

## 0.3.2 (2026-11-10)

Security fixes from the private reports of 2026-11-07 by @pa-khan (GHSA-p87w-g46g-5w3h) and 2026-11-08 by @mr-hrydarie
(GHSA-8pvh-wx87-mf7x); 0.2.0 to 0.3.1 are affected:

- **The request body is found wherever it stands, and nothing in braces is read as an amount** (GHSA-p87w-g46g-5w3h,
  reported by @pa-khan; GHSA-8pvh-wx87-mf7x, reported by @mr-hrydarie). A brace before the body that was not JSON (a
  template's `{model}`, a URL's `?u={id}`) hid the body, so its prompt was read for the price and a borrow and the
  payment went out as a GET; an example block before the body was sent instead of it; a `{}` inside a seller's URL was
  taken for the body and cut the URL, whose tail was then read. Every ``` block and `{...}` outside a URL is now taken
  out before the URL and the amounts are read, and the body is the message's one JSON object: two, one that does not
  parse, or one joined to the URL pay nothing.
- **A cap phrase's count is not a price** (GHSA-p87w-g46g-5w3h): "up to 50 items" no longer names a price of 50, and
  "borrow 0.50 USDG (up to 5)" no longer a price of 5.

On `@priors/mcp` 0.19.1 (was 0.18.1): among its changes, `repay` pays from the agent's declared ERC-8004 wallet when
LineKey is the agent's pool delegate (GHSA-45h8-v5q8-4j43), and the state file's lock, which keeps a purchase to one
signature, is never taken from a running server by a clock (GHSA-wqww-vjpx-w8mq).

## 0.3.1 (2026-11-05)

Security fix from the private report of 2026-11-04 by @sonson0910 (GHSA-mc89-r73h-33vv; 0.3.0 is affected):

- A URL is taken out of the message whole, up to the next space, before any amount or id is read. 0.3.0 stopped a URL
  at `)`, `]` or `'`, which are a URL's own characters, so what followed in it stayed in the message's words:
  `https://seller.example/data#)borrow$5,max$0.50` named a borrow of 5 and a price of 0.50, and a `max$9` there won over
  the user's "at most 0.10". The URL paid is as before.

On `@priors/mcp` 0.18.1 (was 0.16.0): among its changes, auto-borrow never borrows on a plan whose AutoRepay epoch could
not be read (GHSA-mc89-r73h-33vv), and Autopay's plan is current only from the declared wallet (GHSA-m3hr-g75r-gmcj).

## 0.3.0 (2026-11-03)

**Breaking: the money actions answer no one until `PRIORS_OWNER_ENTITY_IDS` is set.** An agent upgraded from 0.2.x
without it still reads records, but `PRIORS_PAY_X402` and `PRIORS_REPAY` refuse every message, and the answer says what
to set.

Security fixes from the private reports of 2026-10-31 (published versions 0.1.0 to 0.2.1 are affected):

- `PRIORS_PAY_X402` and `PRIORS_REPAY` answer only the entities in the new `PRIORS_OWNER_ENTITY_IDS` setting (or
  anyone, with `*`); unset, they answer no one. Before, any member of a room the agent is in could make it pay and
  borrow within `@priors/mcp`'s caps (GHSA-p29w). **Set it when upgrading.**
- Amounts and ids are read from the message with its URLs taken out, and keywords as whole words: a URL's path or
  query (`/pay1/borrow5.json`) no longer sets the price or a borrow, a URL's `#123` is not an agent id, a bare "pay N"
  is the price only when no cap phrase is named and N is an amount, and an aside after the borrow phrase ("borrow 0.50
  (up to 5)") is the borrow's (GHSA-rf6g, GHSA-62m7).

On `@priors/mcp` 0.16.0 (was 0.15.0): among its changes, Autopay and auto-borrow refuse an agent whose declared wallet
is its owner's own address, which AutoRepay never repays under a wallet plan (GHSA-65qg).
