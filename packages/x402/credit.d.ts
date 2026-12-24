// Types for "@priors/x402/credit": the Priors v2 credit line (pool + lens) on Robinhood Chain.
export { PayError, settleLoans } from "./index.js";

export declare const POOL_ABI: string[];
export declare const LENS_ABI: string[];
export declare const ERC20_ABI: string[];
export declare const LOAN_STATUS: readonly string[];
export declare const STOCK_VAULT_ABI: string[];
/** Why the stock vault holds new loans on a token (index = StockVault.lendStatus; "" for 0). */
export declare const STOCK_HOLDS: readonly string[];
/** SeatVaultV5's refresh, noteDelegate and delegateOf (a borrow on its line, v5BeforeBorrow). */
export declare const V5_ABI: string[];
/** How long after V5 records the agent's key (noteDelegate) that key may raise the line and borrow on it: 24 h. */
export declare const V5_DELEGATE_WAIT_S: number;
/** The longest term SeatVaultV5 lends for: 10 days, in seconds (V5's MAX_LOAN_TERM). Since 0.8.3. */
export declare const V5_MAX_TERM_S: number;

export interface CreditContracts {
  addresses: { pool: string; lens: string; usdg: string; registry: string; stockVault: string | null; seatVaultV5?: string | null; seatVaultV5AgentId?: bigint | number | string | null };
  /** SeatVaultV5, or null when the addresses name none. */
  v5: any | null;
  pool: any;
  lens: any;
  usdg: any;
  registry: any;
  /** The stock vault contract, or null when the addresses give none. */
  stockVault: any | null;
}
export declare function creditContracts(o: { runner: any; addresses?: Partial<CreditContracts["addresses"]> }): CreditContracts;
export declare function poolContract(pool: string | any, runner: any): any;
export declare function explainRevert(err: unknown, iface?: any): string;
/** The hash of the signed transaction a failed broadcast carried (ethers keeps the signed bytes in `e.transaction`), or
 *  null. (0.8.2) */
export declare function refusedTxHash(err: unknown): string | null;
/** Whether `err`, thrown before a transaction's hash came back, shows that nothing was sent: a refused estimate
 *  (CALL_EXCEPTION, or INSUFFICIENT_FUNDS with nothing signed), or the node's "insufficient funds" for a signed
 *  transaction it does not know (asked through `runner`'s provider). A copy ethers sent again after a 429 can be
 *  refused that way while the first was taken (GHSA-rh27-m4c4-p2c7). (0.8.2) */
export declare function refusedUnsent(err: unknown, runner: any): Promise<boolean>;
/** The gas a transaction the node estimates at `estimate` is sent with from `signer`: the estimate + 25%, or, for a wallet
 *  whose ETH covers the estimate and not the margin, the limit it covers, with the fee that was reckoned with; {} when it
 *  does not cover the estimate either (sent as it was: refused by the node, or its gas paid by somebody else). From 0.13.0. */
export declare function gasWithMargin(signer: any, estimate: bigint, value?: bigint): Promise<{ gasLimit?: bigint; maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint; gasPrice?: bigint }>;

export interface LoanView { loanId: bigint; agentId: bigint; sponsorId: bigint; principal: bigint; fee: bigint; due: bigint; issuedAt: number; dueAt: number; defaultableAt: number; status: string }
/** The stock collateral behind a stock line. */
export interface StockCollateral {
  token: string; amount: bigint;
  /** Only after an issuer burn left the vault short of the token: what the vault would pay this position now (less
   *  than `amount`); `value` prices it. */
  payout?: bigint;
  /** What the vault prices the tokens at, USDG base units; null while it will not price them for new loans. */
  value: bigint | null;
  ltvBps: bigint;
  /** What the line can draw now, USDG base units: the vault's borrowRoom, or 0 when `refused` says why no loan can be
   *  drawn (since 0.8.3). */
  borrowRoom: bigint;
  /** "", or why no loan can be drawn whatever the vault's figure: the agent defaulted or frozen, its owner unread, the
   *  agent in other hands than the position's, or a default marked on its owner's account (not a custodian). 0.8.3.
   *  From 0.9.0, on a line with room: the pool paused, the backer's hook refusing the smallest loan, or the backer's
   *  free backing short of that loan's fee (or those reads failing). */
  refused: string;
  /** 0, or why new loans wait (STOCK_HOLDS). */
  hold: number; holdReason: string; status: string; closing: boolean;
}
/** `known`: the caller's reads of the pool's getAgent and the registry's ownerOf (null owner: unread), reused. */
export declare function stockCollateral(c: CreditContracts, id: bigint | number | string, sponsor: bigint | number | string, known?: { agent: any; owner: string | null } | null): Promise<StockCollateral | null>;
export interface StockPosition extends StockCollateral { agentId: bigint; symbol: string | null; decimals: number | null; line: bigint; depositor: string; openedAt: number }
export declare function stockPosition(c: CreditContracts, id: bigint | number | string, assets?: Array<{ symbol: string; token: string; decimals: number }>): Promise<StockPosition | null>;
export interface StockAssetView { symbol: string; name: string; token: string; answer: bigint | null; price: number | null; updatedAt: number | null; usable: boolean; hold: number | null; holdReason: string; ltvBps: bigint }
export declare function stockAssets(c: CreditContracts, assets: Array<{ symbol: string; name: string; token: string; decimals: number; feed: string; feedDecimals: number }>): Promise<StockAssetView[]>;
export interface CreditStatus {
  agentId: bigint; owner: string | null; enrolled: boolean; isRoot: boolean; defaulted: boolean; frozen: boolean;
  sponsor: bigint; premiumBps: bigint; line: bigint; drawn: bigint;
  /** What can be drawn now: the pool's figure, capped by the stock vault's borrowRoom on a stock line; 0 when
   *  `refused` says why no loan can be drawn (since 0.8.3, on every line: a default marked on the owner's account). */
  available: bigint;
  /** "", or why no loan can be drawn whatever the line's room (see StockCollateral.refused). Since 0.8.3. */
  refused: string;
  /** The stock tokens behind a stock line; null for any other line. */
  collateral: StockCollateral | null;
  loansRepaid: bigint; qualifiedRepaid: bigint; volumeRepaid: bigint; feesPaid: bigint; enrolledAt: number;
  /** 0..1000 */
  score: number | null;
  openLoans: LoanView[];
}
export declare function creditStatus(c: CreditContracts, agentId: bigint | number | string): Promise<CreditStatus>;
export declare function quoteBorrow(c: CreditContracts, agentId: bigint | number | string, amount: bigint, termSeconds: bigint | number): Promise<{ amount: bigint; term: bigint; fee: bigint; due: bigint }>;
/** Throws PayError BORROW_UNCONFIRMED (`borrowed`, `unconfirmed: true`, `hash`) when the borrow was sent and its answer
 *  was lost: it may have opened a loan. borrowGap does the same. */
export declare function borrowLine(c: CreditContracts, signer: any, agentId: bigint | number | string, amount: bigint, termSeconds: bigint | number): Promise<{ hash: string; loanId: bigint | null; principal: bigint; fee: bigint; dueAt: number | null; v5Refreshed?: boolean; v5Noted?: string | null }>;
/** Throws PayError REPAY_UNCONFIRMED (`loanId`, `due`, `approveHash`, `unconfirmed: true`, `hash`) when the repayment was
 *  sent and its answer was lost: it may have repaid the loan; APPROVAL_UNCONFIRMED when the approval before it was, and
 *  the loan was not repaid. settleLoans does the same, and its errors carry `repaid`. */
export declare function repayLoan(c: CreditContracts, signer: any, loanId: bigint | number | string): Promise<{ hash: string; loanId: bigint; agentId: bigint; paid: bigint }>;
export declare function balances(c: CreditContracts, provider: any, address: string): Promise<{ address: string; usdg: bigint; native: bigint }>;
export declare function borrowGap(o: { signer: any; pool: any; agentId?: bigint | number | string; price: bigint; balance: bigint; maxBorrow: bigint; termSeconds?: bigint | number; maxFee?: bigint; me?: string; v5?: string | any | null; v5Root?: bigint | number | string | null; ownerOf?: (id: bigint) => Promise<string>; agentWalletOf?: (id: bigint) => Promise<string> }): Promise<{ borrowed: bigint; loanId: bigint | null; dueAt: bigint | null; fee: bigint; term: bigint }>;
/** Before a borrow on a SeatVaultV5 line: its refresh, by the owner or by the agent's key V5 recorded 24 h ago. `term`
 *  (seconds) is required there: one over V5's 10 days is refused (PayError V5_TERM_TOO_LONG; V5_TERM_REQUIRED without
 *  one) before anything is sent. A key V5 has not recorded is recorded (noteDelegate), and it, or one recorded under
 *  24 h ago, gets PayError V5_DELEGATE_WAIT with when it can borrow (`readyAt`): V5 lends to no other caller than the
 *  owner before then. Nothing for any other line, or with no `v5`. `amount` was replaced by `term` in 0.8.3.
 *  A refresh or noteDelegate sent whose answer was lost is PayError V5_REFRESH_UNCONFIRMED or V5_NOTE_UNCONFIRMED
 *  (`hash`; `readyAt` for the second), the borrow not sent, and `unconfirmed` not set: no loan was asked for. */
export declare function v5BeforeBorrow(o: { signer: any; pool: any; v5?: string | any | null; v5Root?: bigint | number | string | null; agentId: bigint | number | string; term: bigint | number; now?: () => number; ownerOf?: (id: bigint) => Promise<string> }): Promise<{ v5: boolean; refreshed: boolean; noted: null }>;
