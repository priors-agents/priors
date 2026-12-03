# Changelog

## 0.4.2 (2026-12-03)

On `@priors/mcp` 0.21.4 (was 0.21.2), with `@priors/x402` 0.9.0: among their changes, `credit_status` says "No new
loans" while the pool is paused or the line's backer would refuse, a payment another session of the wallet signs counts
a move or a save in progress, a Base payment refused by the float recheck stays counted, and a Relay return's fee cap
holds on the quote's minimum out. No change to this plugin's own reading of messages.

## 0.4.1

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
