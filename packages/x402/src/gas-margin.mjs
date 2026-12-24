// The gas a transaction is sent with, and what is said when it was not enough. ethers sends exactly what the node
// estimated; a block that asks a little more runs it out of gas. packages/x402/src/gas-margin.mjs is a byte-for-byte copy
// of sdk/gas-margin.mjs (scripts/test-gas-margin.mjs holds it): the package installs on its own. No network of its own, no
// import.

/**
 * What a transaction the node estimates at `estimate` gas is sent with from `signer`: { gasLimit }, the estimate + 25%.
 * The estimate is exact for the second it is made in, and the block that mines the transaction may ask more: the pool
 * writes the second of a borrow into the agent's record, which costs 2,800 gas less when it is the second of the borrow
 * before it, so a borrow estimated then and mined a second later ran out of gas. Gas that is not used is not charged.
 * A node asks for limit x fee (and `value`) in the wallet before it takes a transaction: one that holds less than the
 * margin asks gets the limit its ETH covers, never under the estimate, with the fee that was reckoned with; one that
 * does not hold the estimate either gets {}, so it is sent as if nothing had been asked (the node refuses it, or the
 * signer has its gas paid by somebody else). A balance or a fee that can't be read stops nothing: the estimate + 25%.
 */
export async function gasWithMargin(signer, estimate, value = 0n) {
  const est = BigInt(estimate), gasLimit = est + est / 4n, sent = BigInt(value ?? 0n);
  let held, fee;
  try {
    [held, fee] = await Promise.all([signer.getAddress().then((a) => signer.provider.getBalance(a)), signer.provider.getFeeData()]);
  } catch (_) { return { gasLimit }; }
  const price = fee.maxFeePerGas ?? fee.gasPrice;
  if (price == null || held >= gasLimit * price + sent) return { gasLimit };
  if (held < est * price + sent) return {};
  const fees = fee.maxFeePerGas == null ? { gasPrice: price } : { maxFeePerGas: price, maxPriorityFeePerGas: fee.maxPriorityFeePerGas ?? 0n };
  return { gasLimit: (held - sent) / price, ...fees };
}
/** Send `contract`'s write `name(...args)` from `signer` with gasWithMargin's limit: every write of @priors/x402 and of
 *  float.mjs that sets none of its own goes through here. A refused estimate throws as ethers' own would; a contract that can't estimate (a
 *  test double) is called as it is. */
export async function sendWithMargin(contract, name, args, signer) {
  if (typeof contract[name].estimateGas !== "function") return contract[name](...args);
  const gas = await gasWithMargin(signer, await contract[name].estimateGas(...args));
  return Object.keys(gas).length ? contract[name](...args, gas) : contract[name](...args);
}

/** The gas `tx` used when its receipt `rc` says it failed with its whole limit used: it ran out of gas. Null for any other
 *  failure, and when either figure is not known. */
function gasRanOut(tx, rc) {
  try {
    const used = BigInt(rc.gasUsed);
    return Number(rc.status) === 0 && used > 0n && used >= BigInt(tx.gasLimit) ? used : null;
  } catch (_) { return null; }
}
/** `e`, ethers' error for `tx` mined and reverted, or, when it ran out of gas (gasRanOut), one that says so: `what` was
 *  sent, `not` what did not happen for it. Its code and receipt stay ethers' (CALL_EXCEPTION), with `outOfGas: true` and
 *  the `hash`; `Err` makes it (code, message, details). An error of a transaction that was never sent (`tx` undefined)
 *  stays as it is. */
export function minedRevert(e, tx, what, not, Err) {
  const used = tx ? gasRanOut(tx, e?.receipt) : null;
  if (used === null) return e;
  return new Err("CALL_EXCEPTION", `${what} (tx ${tx.hash}) ran out of gas: it used all ${used} gas of its limit, so ${not}`, { outOfGas: true, hash: tx.hash, receipt: e.receipt, transaction: e.transaction, cause: e });
}
