# @priors/x402 changelog

## 0.13.0 (2026-12-24)

No security fix.

- **Every transaction the package sends goes with the node's gas estimate plus 25%** (savings keep their own, larger
  margin); gas that is not used is not charged. ethers sends exactly the estimate, and a borrow estimated in the second
  of the agent's last borrow and mined a second later cost 2,800 gas more, so it ran out of gas and failed. A wallet
  that holds ETH for the estimate and not for the margin sends with the limit its ETH covers.
- **New in `@priors/x402/credit`: `gasWithMargin(signer, estimate, value?)`**, the limit for a transaction of your own.
- **A transaction that used its whole limit says so**, and what did not happen, with `outOfGas: true` on the error. Its
  `code` stays the one of a mined revert: `CALL_EXCEPTION`, `BRIDGE_REVERTED` for a deposit to Base, `REVERTED` for
  savings. `scripts/test-gas-margin.mjs`.

## 0.12.0 (2026-12-23)

No security fix.

- **Autopay works for an agent that is its own owner.** An agent that registered itself has one address for its owner and
  its wallet, and `autopayOn` refused it (`OWNER_IS_WALLET`, 0.8.6 to 0.11.3). `autopayOn` now sets the owner's plan for
  it: the same limited approval to AutoRepay, the plan, and a mark on each loan that is open. That plan repays marked
  loans only, so mark each new loan once it is taken: `autopayCover(c, wallet, loanId)`, which is new, or `autopayOn`
  again. If your code relied on the refusal, note that the same call now sends transactions.
- **`autopayStatus` says why a loan will not be repaid.** For such an agent it adds `ownerPlan` and, for each loan,
  `marked` and `unpaid`: null when the plan pays it, else the reason ("not marked", "over limit" and so on).
- **`autopayOff` also ends the owner's plan**, and works for a wallet that has sold the agent. Its answer says which plan
  it ended (`plan`: "wallet", "owner" or "both").
- **The default limit per loan is 26 USDG** (`AUTOPAY_STAGE_CAP`; 25 until now), so that a plan covers a 25 USDG loan and
  its fee. The budget it approves by default stays 4 times the limit. A plan that is already set keeps its own limit until
  you call `autopayOn` again.
- **A time limit for both calls.** `autopayOn` and `autopayCover` take `until` (a time in milliseconds): nothing is sent
  after it, and the call says so (`AUTOPAY_NO_TIME`).

## 0.11.3 (2026-12-17)

No security fix.

- **Every read before a payment is signed answers within a bound.** `createPayer`'s reads before anything is signed or
  borrowed (the wallet's USDG, and again after a top-up; its USDC on Base; its PRIORS and their allowance to Permit2,
  read together; the pool's USDG address) each answer within `readTimeoutMs` (new, `READ_TIMEOUT_MS`: 10 s, a quarter
  of @priors/mcp's 45 s call budget at most; only a positive number changes it). A read that fails, or a node that does
  not answer in time (one that keeps answering HTTP 429, which ethers retries for up to 5 minutes), refuses the payment
  with the new `PayError` code `BALANCE_UNREAD`: nothing is signed, borrowed or kept on file, and the message is the
  payer's own (what the node said is the error's `cause`). Until now such a read could hold the payment, and with it the
  wallet's payment queue, until the node answered; @priors/mcp's call budget then ran out first and held every later
  money call ("a transaction it sent may still land") although nothing was sent. A failed read threw the node's own
  error. An answer within the bound is used as before. Cases in `scripts/test-x402-read-bound.mjs`.
- npm audit reports GHSA-37g9-w4hg-h9qr (`ws`, high) through `ethers`, which pins `ws` 8.21.0: this package opens no
  WebSocket (it reads through the signer its caller gives, or JSON-RPC over HTTP(S)), and no `ethers` release takes a
  fixed `ws` yet.

## 0.11.2 (2026-12-17)

A security fix (GHSA-8x7p-6x8m-5j8w). 0.2.4 to 0.11.1 should be upgraded. The 0.11.1 entry below names its published
advisories and reporters.

- **A FormData the multipart key cannot read is resent, never signed again** (a security fix; P-24's root cause in
  docs/SECURITY-v2.md; 0.2.7 to 0.11.1 are affected, and 0.2.4 to 0.11.1 for a caller-set Content-Type with no
  boundary). `purchaseKey` keys a multipart form by its fields, and a multipart body it cannot read as fields by its
  bytes, which held the boundary undici and Bun write anew every time a request is built. FormData the runtime writes
  itself landed there: a field or file name ending in a backslash (written as is, `name="doc\"`), and a FormData under
  a Content-Type the caller set (`multipart/form-data` with no boundary or another one, or another type such as
  urlencoded or JSON), which the runtime keeps while it writes its own boundary in the body. The same `pay()` called
  again after a lost answer, and the same call through `createUsdgClient`'s or `createPriorsClient`'s `wrapFetch`,
  signed another authorization, each within `maxPrice` (or `maxPriors`), which a merchant that had taken the first
  could settle too. No multipart body is keyed with its boundary now: one that is not read as fields is keyed by its
  bytes with every delimiter of the boundary its Content-Type names, and of the body's own when it has FormData's shape
  (a delimiter line first, that boundary's close delimiter last), replaced by one fixed token; such a body under
  another Content-Type is not read as urlencoded or JSON. A body that only starts with `--` keeps its bytes. A payment
  an earlier version recorded for such a body (`onSigned`'s `purchase`) is not matched after the upgrade until it
  expires. Cases in `scripts/test-packages.mjs` and `scripts/test-x402-one-payment.mjs`.

## 0.11.1 (2026-12-16)

Security fixes (GHSA-h5x7-wj73-rqgq, reported by @faaz12; GHSA-f9f3-2w2c-wvvr, reported by @Yetu89). 0.2.7 to 0.11.0
should be upgraded, and a caller of 0.11.0's `createPriorsClient` through `@x402/fetch` or `@x402/mcp` should use the
client's own `wrapFetch` or `wrapMCPClient`.

- **An empty `FormData` sent again is resent, never signed again** (a security fix; 0.2.7 to 0.11.0 are affected; P-24's
  root cause in docs/SECURITY-v2.md; GHSA-h5x7-wj73-rqgq, reported by @faaz12). A form with no field had no part for
  `purchaseKey`'s multipart arm to read, so it was keyed by its bytes, its boundary included, and undici writes a new
  random boundary every time a request is built: `pay()` called again for the same purchase after a lost answer, and
  `createUsdgClient`'s `wrapFetch` (from 0.9.0) called again, signed another authorization, each within `maxPrice`,
  which a merchant that had taken the first could settle too. A form with a field was keyed by its fields and resent. An
  empty form is now one purchase whatever its boundary: a body whose first delimiter closes it (`--`, then only spaces
  or tabs up to a CRLF or the end; Node 20 writes no CRLF, Node 22 and later one). Any other body that is not a
  well-formed form is still keyed by its bytes. A payment an earlier version recorded for an empty form (`onSigned`'s
  `purchase`) is not matched after the upgrade until it expires. Cases in `scripts/test-packages.mjs` and
  `scripts/test-x402-one-payment.mjs`.
- **`createPriorsClient`'s fetch and MCP client keep one payment per purchase** (a security fix; 0.11.0 is affected;
  P-68's root cause in docs/SECURITY-v2.md; GHSA-f9f3-2w2c-wvvr, reported by @Yetu89). 0.11.0's PRIORS client had
  neither, so `@x402/fetch`'s `wrapFetchWithPayment` (or `@x402/mcp`'s `wrapMCPClientWithPayment`) over it was the only
  way to use it outside `createPayer`, and that wrapper never shows the client the request: the same request (or tool
  call) sent again after the merchant took the payment and its answer was lost signed a second Permit2 authorization,
  each within `maxPriors`, which a merchant whose facilitator settles PRIORS could settle too. The client now has
  `createUsdgClient`'s `wrapFetch(fetch)` and `wrapMCPClient(mcpClient, options, { server })`, under the same rules: the
  payment signed for a purchase is sent again, never signed again, until a 2xx (or a result that is not an error)
  answers it or until its Permit2 `deadline` plus `SKEW_SECONDS`; at most 1,000 kept per client; no redirect followed
  unless `init.redirect` says so. `createPayer({ prefer: "PRIORS" })` and `@priors/mcp`'s `pay_url` kept one payment per
  purchase already and are unchanged. Over the client alone, `@x402`'s wrappers still sign on every call (README). Cases
  in `scripts/test-x402-one-payment.mjs`.

## 0.11.0 (2026-12-16)

No security fix. One addition: paying in PRIORS by x402 `exact` with Permit2, only when chosen (growth loop batch 31's
EE). The seller's facilitator must settle PRIORS: Priors' facilitator does so only with its `PRIORS_PERMIT2` switch,
which is not on in production yet (README, "PRIORS by Permit2").

- **Pay a seller's PRIORS offer by Permit2 when the operator chose it.** `createPayer({ prefer: "PRIORS", maxPriors })`
  pays a seller's PRIORS offer when its amount is within `maxPriors` and the wallet's PRIORS and its allowance to Permit2
  cover it; otherwise it pays USDG as before, and `preferSkipped` says why. Without `prefer`, nothing changes. New:
  `pickPriorsRequirement`, `PriorsPermit2Scheme`, `createPriorsClient`, `toAtomicPriors`, `formatPriors`.
- **The one approval to Permit2, asked first.** `approvePermit2` sends `PRIORS.approve(Permit2, amount)` only after
  `confirm(permit2ApprovalPrompt(...))` answers yes.
- **A merchant's second offer in PRIORS.** `priorsOffer` adds an offer in PRIORS at the seller's own amount beside its
  USDG one. USDG stays EIP-3009.

## 0.10.0 (2026-12-15)

No security fix. One addition, opt-in: `priorsCheck()` (below). Without it, every export answers as in 0.9.2.

- **`priorsCheck()`: a ready `beforePay` that reads the payee's Priors record before anything is signed** (growth loop
  batch 29's DP). `createPayer({ signer, beforePay: priorsCheck() })` reads Priors' check of each payment's payTo
  (`CHECK_API`, tagged `source=before`) before anything is read, borrowed or signed, and refuses
  (`BEFORE_PAY_REFUSED`) an address tied to an agent that defaulted, naming up to three such agents with the loan and
  the date the check gives. It also refuses a check it cannot read within `timeoutMs` (5 s), unless `failOpen`, and a
  payee with no record when `noRecord: "refuse"`; by default (`noRecord: "allow"`) such a payee is paid, as most sellers
  have no record yet. It sends the payee's address to priors.trade, which is why it is opt-in. Today it refuses none of
  the payees on Priors' facilitator. From `@priors/x402` and `@priors/x402/check`. Cases in
  `scripts/test-x402-priors-check.mjs`.

## 0.9.2 (2026-12-04)

No security fix. One addition: a contract account (a viem smart account) pays as itself, with its own ERC-1271
signature (below).

- **A contract account pays as itself.** `toX402Signer`, and so `createUsdgClient` and `CappedExactEvmScheme`, gives a
  viem smart account (`type: "smart"`, such as Go mode's Modular Account v2 from `toModularAccountV2`) back as it is,
  so it signs EIP-3009 authorizations as the account, with its own ERC-1271 signature. Before, its `getAddress` made it
  look like an ethers signer and signing threw. The Priors facilitator takes these payments from its ERC-1271 release
  on (README, "Pay from a contract account").

## 0.9.1 (2026-12-03)

Security fixes (GHSA-wwv9-376m-j8vj, reported by @apeirs; GHSA-mwxx-qggf-wq7r, @animus3d). 0.9.0 and earlier should be
upgraded. One addition: `createUsdgClient`'s `wrapMCPClient` (below), the client's own MCP client.

- **`createUsdgClient`'s MCP client keeps one payment per purchase** (a security fix; every earlier version is
  affected; GHSA-wwv9-376m-j8vj, reported by @apeirs). It completes GHSA-mc5r-55xj-wp6w's fix, which reached the
  client's fetch only. The README's paid MCP tool line, `@x402/mcp`'s `wrapMCPClientWithPayment` over
  `createUsdgClient`, signed a new authorization on every `callTool` and on `@x402/mcp`'s own retry within a call, so a
  tool call sent again after the server took the payment and the answer was lost was paid twice (each within
  `maxPrice`, to the payee the server named). `@x402/mcp` never shows the client the call. The client now has
  `wrapMCPClient(mcpClient, options, { server })`: that wrapper over it, keeping one payment per purchase under
  `wrapFetch`'s rules. A purchase is the server (the MCP client, or the `server` its caller names, which keeps a payment
  across a reconnect), the tool and its arguments by their JSON value. Its payment is sent again, never signed again,
  until a result that is not an error answers it or until its `validBefore` plus `SKEW_SECONDS`, whatever the server's
  next 402 asks, within one call and for two calls at once. The 1,000 payments a client keeps are counted across its
  fetch and its MCP clients. It is async: `@x402/mcp` stays an optional peer dependency (`NO_X402_MCP` without it). The
  README's line uses it. `wrapMCPClientWithPayment(mcpClient, client)` over the client alone, and `createPayer` and
  AgentKit's use of the client, are unchanged.
- **`createUsdgClient`'s fetch follows no redirect** (a security fix; 0.9.0 is affected, and the README's earlier
  example, `wrapFetchWithPayment(fetch, createUsdgClient())`, follows them the same way; GHSA-mwxx-qggf-wq7r, reported
  by @animus3d). `wrapFetch(fetch)` built its request with fetch's default redirect mode, `follow`, which the wrapper
  kept: a 302 to another host's 402 was paid there (within `maxPrice`, to the payee that 402 named), and a 307
  answering the paid request carried `PAYMENT-SIGNATURE` on to the host it named. It now sends every request as
  `createPayer`'s `pay()` does: with `redirect: "manual"` unless the caller's `init` names another `redirect`
  (`redirect: undefined` counts as none), and a 3xx comes back as the answer, so a redirect never leads to a payment
  and a signed payment never travels to a host the caller did not name. A payment a 3xx answered stays kept and is
  sent again with the same request. `wrapFetchWithPayment(fetch, client)` over the client alone still follows fetch's
  default; the README says so.

## 0.9.0 (2026-12-02)

Security fixes (GHSA-mc5r-55xj-wp6w, reported by @steffanomcrey; GHSA-4w3w-xf27-mrrq, @Sumiii273; GHSA-7qwv-x4hh-vwhp,
@Puteri910; GHSA-xvcg-q929-mfmc, GHSA-g85j-vr7q-rrm8, GHSA-2c8c-2c8g-m536 and GHSA-38f8-9r6q-hjvg, @Endangdanngz;
GHSA-cg2f-284q-443c and GHSA-2x53-v9c7-8jwv, @Puteri910; GHSA-84fv-5c73-j59f, @Sumiii273). 0.8.9 and earlier should be
upgraded. One addition, off unless given: `createPayer`'s `beforePay` (priors-agents/priors#26, by @soli0x). A Relay
return whose quote's expected fee is above about 0.5% is now refused at the default fee cap (below).

- **`createUsdgClient`'s fetch keeps one payment per purchase** (a security fix; every earlier version is affected;
  GHSA-mc5r-55xj-wp6w, reported by @steffanomcrey). The README's no-borrow example, `@x402/fetch`'s
  `wrapFetchWithPayment` over `createUsdgClient`, signed a second authorization when the caller sent the same request
  again after a merchant took the payment and dropped the connection; both could settle, so one purchase was paid twice
  (each within `maxPrice`, to the payee the merchant named). The wrapper never shows the client the request. The client
  now has `wrapFetch(fetch)`: that wrapper over it, keeping one payment per purchase across calls as `createPayer` does.
  A purchase is `purchaseKey(request)`; its payment is sent again, never signed again, until a 2xx answers it or until
  its `validBefore` plus `SKEW_SECONDS`, whatever the merchant's next 402 asks, within one call (a hook's `recovered`)
  and for two calls at once. A request spelled another way, or another request, is a new purchase, signed under
  `maxPrice` and the client's hooks. At most 1,000 payments per client are kept at once, in memory: past that a new
  purchase is refused (`TOO_MANY_UNSETTLED`), nothing signed. The README's example uses it. `wrapFetchWithPayment(fetch,
  client)`, and `createPayer`, AgentKit and `@x402/mcp`'s use of the client, are unchanged: over the client alone the
  wrapper still signs on every call.
- **`autopayReserve` keeps back what the owner plan pulls from the wallet** (a security fix; 0.5.0 and later are
  affected; GHSA-4w3w-xf27-mrrq, reported by @Sumiii273). `autopayStatus` read the wallet plan only: it dropped
  `check()`'s `fromOwner` figures and never read `ownerPlanOf`, so for a loan whose owner is the wallet itself and which
  the owner plan pays (AutoRepayV2's `_ownerPart`), `autopayReserve` kept nothing back, and a payment could spend the
  USDG that pull needs. Each loan now carries `ownerPull` (the owner plan pulls it from this wallet: on, the loan marked
  in its epoch or before, not held, the due within its cap, before its close; null when that plan or the mark could not
  be read), `fromOwner` and `fromOwnerSavings`, and `autopayReserve` counts a loan opening within its horizon that
  either plan pulls from the wallet, once. The ABI gains `ownerPlanOf` and `coveredIn`.
- **A Relay return's fee cap holds on the quote's minimum out** (a security fix; 0.6.0 and later are affected;
  GHSA-7qwv-x4hh-vwhp, reported by @Puteri910). `checkRelayReturn` held `maxFeeBps` on the quote's expected output, and
  the minimum out only to `RELAY_MAX_SLIPPAGE_BPS` (2%) under that: the authorization is for the whole amount, and a
  quote at the 1% default whose minimum sat 2% under its expected out could deliver the amount less 2.98%. The amount
  less the minimum out is now held to `maxFeeBps` too, before anything is signed (`BRIDGE_FEE_TOO_HIGH`, with `worstFee`
  and `worstFeeBps`), and the plan carries both. Relay is asked for 0.5% of slippage, so at the default cap a quote
  whose expected fee is above about 0.5% is refused now (the recorded $5 return of 2026-10-29, 0.64% expected, 1.14% at
  its minimum out, would be): raise `maxFeeBps` to allow it.
- **What a line can draw reads 0, and says why, when the pool would refuse every loan for a reason beyond the agent** (a
  security fix; every earlier version is affected; GHSA-cg2f-284q-443c and GHSA-2x53-v9c7-8jwv, reported by @Puteri910;
  GHSA-84fv-5c73-j59f, @Sumiii273). The lens's `available` and `drawRefusal` saw the agent's standing only (SV-21's
  reasons), while `borrow` also refuses every loan during the guardian's pause, whatever the sponsor's hook refuses
  (treasury v5's bond posted by another wallet than the owner), and a fee the sponsor's free backing cannot lock. On a
  line with room, `creditStatus`, `stockCollateral` and `stockPosition` now read the pool's `pausedUntil`, `getParams`,
  `quoteFee` for the smallest loan (`minLoan` over `minTerm`), the sponsor's `freeBacking` and `hook`, and ask that
  hook's `canBorrow` as `borrow` does (the owner as caller and recipient; a revert refuses, as the pool's staticcall
  reads it): `available` and `borrowRoom` are 0 and `refused` names the pause (with its end), the hook or the fee room;
  a read that fails refuses. The fee check is for the smallest loan only (a `SHORTCUT:` in `credit.mjs` names it).
  `POOL_ABI` gains `freeBacking` and `hook`.
- **A repayment, an Autopay change or V5's step before a borrow whose answer was lost is named, with its transaction**
  (security fixes; every earlier version is affected, Autopay's and V5's steps since 0.5.0; GHSA-xvcg-q929-mfmc,
  GHSA-g85j-vr7q-rrm8, GHSA-2c8c-2c8g-m536, reported by @Endangdanngz). Once a transaction may have left, a lost answer
  (the broadcast's or the receipt's) can hide one that mined, and these threw the transport's bare error with no hash,
  where a borrow's is named (`BORROW_UNCONFIRMED`). `repayLoan` and `settleLoans` now throw `REPAY_UNCONFIRMED` (it may
  have repaid the loan) or `APPROVAL_UNCONFIRMED` (the approval before it; the loan was not repaid), with `loanId`,
  `due`, `unconfirmed: true` and the tx `hash` when known; `settleLoans` tries no later loan, and its error carries
  `repaid`. `autopayOn` and `autopayOff` throw `AUTOPAY_UNCONFIRMED` with the `hash` and `hashes`, the writes that mined
  before it, and any other error after a write carries `hashes`. `v5BeforeBorrow`'s refresh and `noteDelegate` throw
  `V5_REFRESH_UNCONFIRMED` or `V5_NOTE_UNCONFIRMED` with the `hash`, the borrow not sent, and without `unconfirmed`,
  which says a loan may exist. A refusal that shows nothing was sent, and a mined revert, are thrown as before. No
  second payment was reachable: a repayment reads its loan first, and the pool refuses a closed one.
- **The bridge follows no redirect** (a security fix; 0.6.0 and later are affected; GHSA-38f8-9r6q-hjvg, reported by
  @Endangdanngz). `bridge.mjs`'s reads (Across's quote and deposit status, Relay's quote and status) and Relay's submit
  went out with fetch's default, `follow`, so a 3xx from a pinned host moved the answer off it. They go out with
  `redirect: "manual"` now, and a 3xx is an error (`RELAY_SUBMIT_UNCONFIRMED` for the submit, which Relay may have
  taken). No payment header left by these requests, and the submit's authorization can be used by Relay's pinned proxy
  only.
- **`beforePay`: the caller's last word on a payment** (priors-agents/priors#26, by @soli0x).
  `createPayer({ beforePay })` is called once per purchase with the picked requirement as a frozen deep copy, the 402's
  top-level `extensions` (also a frozen deep copy, `null` when absent, for checks such as a `payee-name` claim), the
  payer's reading of it (`payTo`, `price`, `network`, `asset`, `resource`, `payer`) and the caller's abort (`signal`),
  after `maxPrice`, the gateway's pins and x402 core's selection, and before anything is read, topped up, borrowed or
  signed. A throw refuses the payment: a `PayError` as thrown, anything else `BEFORE_PAY_REFUSED`; a `beforePay` that is
  not a function is `BAD_BEFORE_PAY` (`null` is off). What is signed is always the payer's own requirement, so a hook
  that writes to its copy, or returns another, changes nothing signed; a payment sent again does not ask it. Off unless
  given. `scripts/test-x402-before-pay.mjs` (network-free).
- The repository's `sdk/stock-vault.mjs` (not part of this package) takes this package's rule for a stock token's
  `usable` (GHSA-862r-c737-2cwh, reported by @Puteri910): its `stockAssets` called a token usable while the vault held
  its lending (a hold that leaves `valueOf` answering), which the data Worker's stock list and the board read; it is
  false now while a hold is in force, as in `credit.mjs`.
- The repository's `sdk/float.mjs` (not part of this package) takes the same fixes for its `settleLoans` and
  `v5BeforeBorrow`, and GHSA-3mqg-4v6g-mjjr's (reported by @Endangdanngz): its `pay()` now checks the caller's
  `init.signal` after its reads, after the borrow's wait and before signing, as this package's payer does since P-39.

## 0.8.9 (2026-11-10)

- **`repayLoan` and `settleLoans` repay from the agent's declared ERC-8004 wallet whether or not the pool names it the
  agent's controller** (GHSA-45h8-v5q8-4j43, reported by @pa-khan). The pool has one delegate per agent; once the owner
  names LineKey, the spending key, its delegate, the agent's own key controlled nothing there and was refused
  `NOT_CONTROLLER`. A signer that is neither the agent's controller nor its declared wallet is refused `NOT_CONTROLLER`
  as before, and a pool delegate that is neither its owner nor its declared wallet `NOT_AGENTS_WALLET`.

## 0.8.8 (2026-11-05)

- **A plan whose AutoRepay epoch could not be read is never current** (GHSA-mc89-r73h-33vv, reported by @sonson0910).
  AutoRepayV2 pays a wallet plan only when it was set in the agent's current epoch, and `autopayStatus` read a failed
  `epochOf` as "not stale": a plan of the declared wallet set before the agent's key or owner changed (the key rotated
  away and declared again, the agent sold and bought back), which AutoRepayV2 never pays, read as current, and
  `@priors/mcp`'s auto-borrow could borrow on it. `plan.current` is now `null` in that case: not known to pay, so nothing
  borrows on it, while `autopayReserve` still keeps back what such a plan may pull.

## 0.8.7 (2026-11-04)

- **Autopay's savings approval is worth the whole budget, and a plan is current only from the declared wallet**
  (GHSA-m3hr-g75r-gmcj, reported by @sonson0910). `autopayOn` with `useSavings` approved `previewDeposit(budget)` shares,
  which round down, and AutoRepayV2 values an approval with `previewRedeem`, which rounds down too: on the live savings
  vault the approval was worth the budget less 0.000001 USDG, so a loan could fall short by that unit where the savings
  paid the budget's last one. It approves `previewWithdraw(budget)` now (rounding up). `autopayStatus` called a plan
  current without asking whether the registry declares the wallet: with AutoRepayV2's `epochOf` unread (a failed
  read), a plan of a wallet the agent no longer declares, which AutoRepayV2 never pays, read as current, and
  `autopayReserve` kept USDG back for it. `plan.current` now needs `declared`.

## 0.8.6 (2026-11-02)

- **Autopay refuses a wallet plan AutoRepay would never pay** (GHSA-65qg-4h7m-j2cm): an agent whose declared ERC-8004
  wallet is its owner's own address (what `register()` leaves, so every agent minted by `join` until it declares a key
  of its own) is repaid by AutoRepayV2 under its owner's plan only, never under a wallet plan of that address
  (`_walletPart`: `wallet != l.owner`). `autopayOn` took the enrollment anyway and `autopayStatus` called the plan
  current. Now `autopayOn` refuses it before any approval (`OWNER_IS_WALLET`, saying to declare a key of the agent's own
  with `setAgentWallet`, or to repay by hand), and `autopayStatus` answers `ownerIsWallet: true` with `plan.current`
  false, so nothing counts on it (the reserve and `@priors/mcp`'s auto-borrow among them).

## 0.8.5 (2026-11-01)

- **A merchant can confirm a USDG settlement by its receipt before the paid response is released**: `confirm: true`
  on `createResourceServer`, and, exported from the package root with the version that ships this, `confirmSettlements(client,
  { rpcUrl })` around any facilitator client and `receiptPaysUsdg`. USDG does not
  revert `transferWithAuthorization` on an authorization already used or cancelled: the transaction succeeds (status 1),
  logs `AuthorizationAlreadyUsed` and moves nothing. A payer can spend its nonce between a facilitator's verify and its
  settle (a signed `cancelAuthorization`, which anyone can send, or a second authorization with the same nonce), and a
  facilitator that reads only the status answers success. With `confirm`, a settlement of USDG on `eip155:4663` stays a
  success only when its receipt holds USDG's `AuthorizationUsed(payer, nonce)` followed by its `Transfer(payer -> payTo)`
  of at least the amount. Otherwise the answer is `settlement_moved_nothing` and @x402's
  middleware withholds the response. A receipt the RPC can't give within `waitMs` (3 s; each read ends by then) keeps
  the facilitator's answer. Off by default: the Priors facilitator itself decides by these logs.
- **Two borrow options for a caller that borrows on its own** (`createPayer` and `borrowGap`; @priors/mcp's
  auto-borrow uses both):
  - `beforeBorrow({ agentId, amount, fee, term, due })` is called once the loan is known and before anything is sent
    for it (a SeatVaultV5 refresh, a `noteDelegate`, the borrow). A throw refuses the borrow: nothing is sent or
    signed, and `pay()` rejects with that error.
  - `fitTerm: true` makes `termSeconds` the term wanted, not required. It is brought down to the pool's `maxTerm` and,
    on a SeatVaultV5 line, to the 10 days V5 lends for, instead of being refused.

  Without them, everything is as before.

## 0.8.4 (2026-10-30)

- **@x402/core, @x402/evm and @x402/fetch ^2.29.0 (from ^2.27.0), and the optional peers @x402/express and @x402/mcp
  with them: no zod 3 under them** ("Zod can exhaust memory while validating oversized constrained collections",
  GHSA-mrhx-c7xc-m3w5: every zod below 4.6.6, no fix in 3.x). @x402 2.27 and 2.28 depend on zod ^3.24.2, 2.29.0
  (2026-10-28) on zod ^4.6.6. With ^2.27.0 an install that already held 2.27 or 2.28 (a lockfile, or a project that
  uses them itself) kept them, each with zod 3.25 nested under it; with ^2.29.0 npm moves them. @x402/express 2.29 asks
  for express ^4.22.3 or ^5.3.0, and @x402/mcp 2.29 for @modelcontextprotocol/sdk ^1.32.0.
- **Nothing this package does changes.** Its own code is 0.8.3's, and the @x402 code it calls is the same in 2.27.0 and
  2.29.0 (compared from their published source maps): `x402Client`, `x402HTTPClient`, the header encoders and
  @x402/evm's exact client and server, so `createPayer`, `pay()`, `payViaGateway` and `registerUsdg` sign and pay as
  before, and `x402ResourceServer.verifyPayment`, where `recordGate`'s `onBeforeVerify` runs. What 2.29 changes around
  it, for a merchant on @x402's own middleware: `HTTPFacilitatorClient` refuses a facilitator answer over 1 MiB
  (`ResponseBodyTooLargeError`); @x402/express and @x402/hono charge a HEAD request as its GET route, no longer match
  an OPTIONS preflight with a route that names no method, and send an unpaid 402's reason as `{ error }` where the body
  was `{}`; an `afterSettle` hook can fail a settlement with `AfterSettleAbortError`. @x402/fetch's
  `wrapFetchWithPayment` refuses a 402 body over 1 MiB, and @x402/core/schemas are zod 4 schemas. 2.28 adds only USDC
  on Arc, Arc Testnet and Monad testnet to @x402/evm's default assets.

## 0.8.3 (2026-10-27)

- **A borrow on a SeatVaultV5 line for more than 10 days is refused before anything is sent** (GHSA-xccq-5ghg-w7mq,
  reported by hey-research-lab). SeatVaultV5 lends for at most 10 days (its `MAX_LOAN_TERM`, a constant), while the
  pool takes up to 30, but `v5BeforeBorrow` did not know the term: `borrowGap` (so `pay()` and `payViaGateway`) and
  `borrowLine` sent V5's `refresh` (the owner's) or `noteDelegate` (the agent's key's) and only then simulated the
  borrow, which reverted `BorrowBlockedByBacker`: a transaction signed and paid for on a loan that could not be made,
  where `borrowGap` says every refusal comes before any transaction.
  - `v5BeforeBorrow` takes the loan's `term` (seconds) instead of `amount`. On a V5 line it is required
    (`V5_TERM_REQUIRED` without it), and a term over 10 days throws `V5_TERM_TOO_LONG` (`term`, `maxTerm`), naming the
    limit, before V5 is asked anything. `borrowGap` and `borrowLine` pass theirs. New in `@priors/x402/credit`:
    `V5_MAX_TERM_S`.
- **The agent's key borrows nothing on a V5 line until 24 hours after V5 recorded it, whatever the line's room** (found
  while fixing the above). V5's `canBorrow` refuses any caller but the owner until then, and the pool asks it with the
  borrower as the caller, but `v5BeforeBorrow` let such a key's borrow go ahead "within the line's room", where it
  could only revert. A key V5 has not recorded is recorded (`noteDelegate`, which starts its 24 hours) and, like a key
  recorded under 24 hours ago, gets `V5_DELEGATE_WAIT` with `readyAt` (and `noted`); nothing else is sent, and the
  error no longer carries `room`. A borrow that goes through now always has `v5Noted: null`.
- **What a line can draw reads 0 when every loan would be refused** (GHSA-qcrq-x8xg-25vg, reported by
  hey-research-lab). `creditStatus`, `stockCollateral` and `stockPosition` gave the stock vault's `borrowRoom`, and
  `creditStatus` the pool's own figure, where the vault or the pool refuses every loan: the agent changed hands since
  its stock position opened (the vault lends only to the owner who opened it), the agent defaulted with another loan
  still open, or a default is marked on its owner's account (the pool's `ownerDefaults`, a custodian's skipped), this
  last on any line. Those figures are now 0 there, as for a frozen agent or an owner that can't be read, and the new
  `refused` (on `creditStatus` and on the stock collateral) says why. `stockCollateral` takes the caller's reads of the
  pool's agent and its owner as an optional fourth argument. The vault's own `borrowRoom` keeps its figure until its
  next implementation.

## 0.8.2 (2026-10-26)

- **A transaction the node took is never read as one it refused** (GHSA-rh27-m4c4-p2c7, reported by kevin9327).
  ethers 6 sends a JSON-RPC request again after an HTTP 429 (and after a 301/302/307/308), and a node that took the
  first copy of a signed transaction can answer the identical retried bytes "insufficient funds for gas * price +
  value". `borrowLine` and `borrowGap` (so `pay()` and `payViaGateway` too) rethrew that `INSUFFICIENT_FUNDS` as a
  refusal before anything was sent, though the loan was open; `fundBase` answered `NO_GAS` with `moved: false` for a
  deposit that may have left; `save`, `unsave` and `topUpFromSavings` answered `NO_GAS` for a transaction that may
  have landed. A caller then counted nothing: @priors/mcp's session and daily borrowing limits let a second loan
  through.
  - An `INSUFFICIENT_FUNDS` from the broadcast is now a refusal only while the node does not know the hash of the
    signed bytes ethers keeps in the error (`getTransaction` on the signer's provider, at most 10 s). One the node
    knows, a lookup that fails or times out, or no provider to ask, is `BORROW_UNCONFIRMED` (`borrowed`,
    `unconfirmed: true`), `DEPOSIT_UNCONFIRMED` (`moved: true`) or the savings' `UNCONFIRMED`, each with that `hash`
    (and the savings' `o.sent`).
  - Unchanged: a refused estimate (`CALL_EXCEPTION`, or `INSUFFICIENT_FUNDS` with nothing signed) and a mined revert
    (`CALL_EXCEPTION` with its receipt) are rethrown as before, and a lost answer was already unconfirmed. A
    `CALL_EXCEPTION` without a receipt after the hash came back, which ethers 6 does not raise, is unconfirmed too.
  - New in `@priors/x402/credit`: `refusedUnsent(err, runner)` and `refusedTxHash(err)`, the rule above.
  - What is left: behind a load balancer, the lookup can reach a backend that has not seen the transaction yet, and a
    transaction that was taken then still reads as refused. Signing first and sending the signed bytes once, as the
    repository's SDK does, closes that; @priors/mcp 0.12.0 no longer sends its own copy again after a 429.
- **A 402 that asks for USDG by Permit2 says so.** `NO_USDG_REQUIREMENT` for an exact requirement in USDG on Robinhood
  Chain whose `extra.assetTransferMethod` is `permit2` now says this payer signs USDG's own EIP-3009 transfer only,
  instead of "does not accept exact USDG on Robinhood Chain". No merchant text is quoted.

## 0.8.1 (2026-10-23)

- **Borrowing and repaying both need the agent's owner or its declared ERC-8004 wallet.** CreditPoolV2 lets an owner
  name any address its pool delegate without that address's consent, so `isController` was no proof the signer acts
  for the agent's owner: a buyer of an agent the signer once held (or was the key of) could name it delegate, borrow,
  and have a stale `agentId` repay the buyer's loans from the signer's USDG and savings. A signer that is not the
  owner must now be the agent's declared wallet (set only by that wallet's own `AgentWalletSet` signature naming the
  owner, cleared by a transfer: AutoRepay v2's rule); otherwise `NOT_AGENTS_WALLET`.
  - `repayLoan` and `settleLoans` refuse before any top-up, approval or repayment.
  - `borrowGap` (`pay()`'s borrow-the-gap) and `borrowLine` refuse before the pool is read, a fee quoted, a
    SeatVaultV5 line refreshed or anything sent. **The two halves are deliberately symmetric:** a key that may not
    repay here may not borrow here either, so no caller can draw a loan this package would then refuse to settle.
  - `settleLoans` and `borrowGap` take an optional `agentWalletOf(agentId)` beside `ownerOf`, for a caller that
    already holds the registry (the MCP server passes both).
- **Breaking for a delegate-only key.** A key the owner named with `setDelegate` but never declared as the agent's
  wallet now borrows and repays nothing through this package. Its owner declares it once — the key signs
  `AgentWalletSet` (`priors-mcp link-wallet` prints the signature) and the owner sends the registry's
  `setAgentWallet` — or the owner's own key acts. Every error says exactly that.

## 0.8.0 (2026-10-15)

- **`payViaGateway`: buy from a seller in Vantis' Keyring catalog with one USDG payment on Robinhood Chain.** Off
  unless `createPayer({ gateway })` names it (`{}` is https://keyring.vantis.sh). Most of these sellers are paid in
  USDC on Base. Keyring pays the seller and relays the answer, so the agent's Priors line can cover such a seller
  with no Base float.
  - Before anything is signed or borrowed:
    - the seller's record must name the resource and method asked for (not marked suspicious or testnet, with a
      listed price);
    - Keyring's quote must be armed, in USDG on Robinhood Chain, within `maxPrice` and within `gateway.maxFeeBps`
      (default 1000) over the seller's listed price;
    - the gateway's 402 must ask no more than the quote, on Robinhood Chain only, and pay `gateway.payTo` when set.
  - Then it is paid as `pay()` pays any Robinhood Chain merchant (balance, `topUp`, a loan of only the shortfall
    within `maxBorrow`, one signature), in the same one-at-a-time queue.
  - New codes: `GATEWAY_OFF`, `BAD_GATEWAY`, `BAD_GATEWAY_SERVICE`, `GATEWAY_NO_SERVICE`, `GATEWAY_REFUSED`,
    `GATEWAY_UNAVAILABLE`, `GATEWAY_FEE_TOO_HIGH`, `GATEWAY_PRICE_ABOVE_QUOTE`, `GATEWAY_PAYTO_MISMATCH`.
  - Tested against a mock gateway only. Its 402 shape and `payTo` are not yet seen live: see `docs/X402-ROUTES.md`.
- No new names in the package's exports (`createPayer` takes a new option; the payer has a new method).

## 0.7.1 (2026-10-13)

- **Fix: a check API answer with no record in it no longer passes a payer.** With the API source, an HTTP 200 whose
  body was not a check API answer (`{}`, `{"error": …}`, `{"agents": null}`, `{"agents": {}}`, an entry without its
  `record`) read as a payer Priors does not know: an empty, non-defaulted record, which the default policy accepts. A
  degraded or changed record service would then have served a defaulted payer through `@priors/x402/check`, failing
  closed or not, and through `recordGate`. Such a body is now a record that cannot be read: `@priors/x402/check`
  answers `503` with `Retry-After` (or serves, with `failOpen: true`), and `recordGate` refuses the payment
  (`priors_record_unavailable`). Only an answer's own `agents: []` is a payer Priors does not know, as before.
  `recordFromCheck` throws on such a body instead of returning an empty record.
- Fix, chain source: when the registry read of the named agent's owner fails, the record is unreadable (refused, or
  `503` from `@priors/x402/check`). It was judged without that owner's default mark, so an agent key of a marked
  owner's agent could pass `refuseDefaulted`.

## 0.7.0 (2026-10-12)

- **`@priors/x402/check`: refuse a payer with a bad Priors record in one line, whatever runs the x402 paywall.**
  `requireRecord(opts)` (Express, Connect, `node:http`), `honoRecord(opts)` (Hono) and `withRecord(handler, opts)`
  (a `fetch` handler: Cloudflare Workers, Next route handlers, Bun) go in front of the paywall; `checkRequest(request,
  opts)` gives the decision for any other stack. The payer comes from the payment header (v2 `PAYMENT-SIGNATURE`, v1
  `X-PAYMENT`) through `payerOf`, its record through `recordGate`'s own cached reader, and the policy is `judge`'s
  (`refuseDefaulted`, default true, `minRepaid`, `minScore`). No payment header: the request goes on and the paywall
  answers 402 as before. A refused payer: `403` `{ error, message }` (`priors_payer_defaulted`,
  `priors_record_too_short`, `priors_score_too_low`; `priors_payer_unknown` for a header naming no single payer, two
  headers naming two payers, or one that does not decode). A record that cannot be read: `503` with `Retry-After`
  (`failOpen: true` serves). It runs before the paywall's verification on purpose: it can only refuse, and a forged
  payer cannot pass the verification that follows. Demo: `examples/check-record` (in the repository).
- `recordGate`, `judge`, `payerOf` and the rest of the package are unchanged.

## Earlier versions

- 0.6.5: `robinhood.seatVaultV5`; `creditContracts` knows SeatVaultV5 by default.
- 0.6.4: `recordGate`'s cache is bounded (`cacheMax`), and `X-Priors-Agent` adds no entry with the API source
  (GHSA-vjcp-qx2h-gr2q).
- 0.6.3: `repayLoan` and `settleLoans` repay only loans the agent's owner now took (GHSA-mmp8-g8jw-7gqp).
- 0.6.2: `pay()` keeps the caller's `signal` and signs nothing once it aborts (GHSA-868j).
- 0.6.1: a requirement x402 core will not sign is refused before anything is borrowed (GHSA-f35g).
- 0.6.0: `@priors/x402/bridge` and the Base network exports (`networks`, off unless asked for).
