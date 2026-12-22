// A transaction that may be out (batch 35). Once a signed transaction was handed to a node, no failure shows by itself that
// it was not sent: the node's answer can be lost after it took it, ethers' broadcastTransaction reads the block height
// beside the send and fails with it, and a receipt can be unread. social_post answered such a read "Nothing was sent. Try
// again in a minute." and an agent that obeyed posted twice. So: the hash is known before the broadcast (the wallet leaves
// the signed bytes on the error, server.mjs TurnWallet), and from there the receipt decides, or the answer names the hash.
import { ethers } from "ethers";

/** The hash of the signed transaction a failed send carried (`e.transaction`, its bytes), or null: nothing was signed. */
export function sentHash(e) {
  const raw = e?.transaction;
  return typeof raw === "string" && /^0x(?:[0-9a-fA-F]{2})+$/.test(raw) ? ethers.keccak256(raw) : null;
}

/** Whether the node refused `hash` for the wallet's funds and knows nothing of it: the one failed broadcast that shows
 *  nothing was sent (@priors/x402 refusedUnsent's rule). A lookup that fails shows nothing. */
export async function refused(rpc, hash, e) {
  if (e?.code !== "INSUFFICIENT_FUNDS") return false;
  try { return !(await rpc("eth_getTransactionByHash", [hash])) && !(await rpc("eth_getTransactionReceipt", [hash])); } catch (_) { return false; }
}

/** Send `tx` from `wallet`: its hash, also when the broadcast's answer was lost (its receipt decides then). It throws only
 *  while nothing is out: before the signature, or refused as above. */
export async function sendKnown(wallet, rpc, tx) {
  try { return (await wallet.sendTransaction(tx)).hash; } catch (e) {
    const hash = sentHash(e);
    if (hash === null || (await refused(rpc, hash, e))) throw e;
    return hash;
  }
}

/** The receipt of `hash`, asked until `until` (epoch ms) and once at least, or null: a read that fails is asked again, as
 *  one with no receipt. */
export async function receiptBy(rpc, hash, until, everyMs = 250) {
  for (;;) {
    let r = null;
    try { r = await rpc("eth_getTransactionReceipt", [hash]); } catch (_) { r = null; }
    if (r) return r;
    if (Date.now() + everyMs >= until) return null;
    await new Promise((ok) => setTimeout(ok, everyMs));
  }
}
