// @priors/mcp's storage tools (PRIORS_STORE=on, local and opt-in; docs/STORAGE.md in the repository): store_file writes a
// file to Robinhood Chain as transaction data from this wallet, read_file reads one back from chain data alone. The format
// and every check are ./store.mjs's, a byte-for-byte copy of the repository's sdk/store.mjs, the same code Go mode's
// Storage tab runs. The agent's own wallet pays the gas in ETH: no gas gate and no daily cap, but its writes are paced at
// most 10% of the chain's speed limit (a burst would raise the base fee for everyone), so one call writes what that pace
// allows within the call's time; a larger file is refused before anything is sent, with the size that fits.
import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { ethers } from "ethers";
import { z } from "zod";
import * as S from "./store.mjs";

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const WRITES = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
const HASH = /^0x[0-9a-fA-F]{64}$/;
const B64 = /^[A-Za-z0-9+/]*={0,2}$/;
const MB = (n) => `${(n / (1024 * 1024)).toLocaleString("en-US", { maximumFractionDigits: 1 })} MB`;

export const STORE_WORDS = " store_file writes a file to Robinhood Chain as transaction data from this wallet (one transaction per chunk of up to 94,000 bytes, then its manifest; the gas paid in ETH, paced at most 10% of the chain's speed limit), encrypted to this wallet's key unless asked otherwise, and returns its manifest's place (tx, block, index); read_file reads a file back from chain data alone and decrypts it with this wallet's key. Public on chain: the encrypted size, the times and this wallet as the sender. What is written stays in the chain's history: never store personal data, even encrypted. Tell the user what will be stored and its gas first.";

/** The paced time of writing `n` bytes (ms): the floor gas of its chunks and a manifest at the pace, a little over. */
function pacedMs(n, encrypt) {
  const stored = n + (encrypt ? 16 : 0), chunks = Math.ceil(stored / S.AGENT_CHUNK_BYTES);
  return ((40 * stored + 21_000 * (chunks + 1) + 40 * (300 + 150 * chunks)) / S.PACE_GAS_PER_S) * 1000;
}

export function registerStoreTools({ tool, serial, needWallet, provider, ToolError, key, callBudgetMs, sleep }) {
  const secp = S.ethersSecp(ethers);
  const rpc = (method, params) => provider.send(method, params);
  async function receiptOf(hash) {
    for (let i = 0; i < 480; i++) {
      const r = await rpc("eth_getTransactionReceipt", [hash]);
      if (r) return r;
      await new Promise((ok) => setTimeout(ok, 250));
    }
    throw new ToolError(`no receipt for ${hash} after 2 minutes: it may still land. Do not store the file again; read_file it by that hash later.`);
  }

  tool("store_file", {
    title: "Store a file on Robinhood Chain",
    description: "Write a file to Robinhood Chain as transaction data from this wallet: one transaction per chunk of up to 94,000 bytes to a codeless address, then a manifest transaction naming each chunk's place; the gas is paid in ETH by this wallet, paced at most 10% of the chain's speed limit. Encrypted to this wallet's key by default (AES-256-GCM): the name, size and sha256 are sealed in the manifest too. Returns the manifest's place (tx, block, index), which read_file takes. Public on chain: the encrypted size, the times and this wallet as the sender. Never store personal data, even encrypted.",
    inputSchema: {
      base64: z.string().optional().describe("The file's bytes, base64. Give this or path."),
      path: z.string().optional().describe("A local file to store, read by this server. Give this or base64."),
      name: z.string().max(200).optional().describe("The file's name, sealed in its manifest when encrypted (default: the path's file name, or \"file\")."),
      encrypt: z.boolean().optional().describe("Encrypt to this wallet's key (default true). false writes the file and its name in clear, readable by anyone."),
    },
    annotations: WRITES,
  }, serial(async ({ base64, path, name, encrypt = true }, deadline) => {
    const wallet = needWallet("store_file");
    if ((base64 === undefined) === (path === undefined)) throw new ToolError("store_file takes one of base64 or path. Nothing was sent.");
    let bytes;
    if (path !== undefined) {
      const st = await stat(path).catch(() => null);
      if (!st || !st.isFile()) throw new ToolError(`${path} is not a file this server can read. Nothing was sent.`);
      if (st.size > S.AGENT_MAX_FILE_BYTES) throw new ToolError(`store_file writes files of at most ${MB(S.AGENT_MAX_FILE_BYTES)}; this one is ${MB(st.size)}. Nothing was sent.`);
      bytes = new Uint8Array(await readFile(path));
    } else {
      if (!B64.test(base64)) throw new ToolError("base64 is not base64. Nothing was sent.");
      bytes = new Uint8Array(Buffer.from(base64, "base64"));
    }
    if (!bytes.length) throw new ToolError("the file is empty. Nothing was sent.");
    if (bytes.length > S.AGENT_MAX_FILE_BYTES) throw new ToolError(`store_file writes files of at most ${MB(S.AGENT_MAX_FILE_BYTES)}; this one is ${MB(bytes.length)}. Nothing was sent.`);
    const room = deadline - Date.now() - 5_000;
    if (pacedMs(bytes.length, encrypt) > room) {
      let fit = 0;
      for (let step = 1 << 22; step >= 1024; step >>= 1) if (pacedMs(fit + step, encrypt) <= callBudgetMs - 5_000) fit += step;
      throw new ToolError(`at the pace store_file keeps (at most 10% of Robinhood Chain's speed limit) this file takes longer than one call allows: store it in parts of at most about ${fit.toLocaleString("en-US")} bytes. Nothing was sent.`);
    }
    const from = await wallet.getAddress();
    const send = async (data) => {
      const gas = BigInt(await rpc("eth_estimateGas", [{ from, to: S.SINK, data }]));
      const price = BigInt(await rpc("eth_gasPrice", []));
      const tx = await wallet.sendTransaction({ to: S.SINK, data, value: 0n, type: 2, gasLimit: gas + gas / 10n, maxFeePerGas: price * 2n, maxPriorityFeePerGas: 0n });
      const r = await receiptOf(tx.hash);
      if (BigInt(r.status) !== 1n) throw new ToolError(`${tx.hash} failed on chain. The file is not stored.`);
      return { hash: tx.hash, blockNumber: Number(BigInt(r.blockNumber)), index: Number(BigInt(r.transactionIndex)), gasUsed: Number(BigInt(r.gasUsed)) };
    };
    const fileName = name ?? (path !== undefined ? basename(path) : "file");
    const res = await S.storeFile({ send, bytes, name: fileName, encrypt, wrap: encrypt ? S.eciesWrapper(new ethers.SigningKey(key).publicKey, secp) : undefined, ...(sleep ? { sleep } : {}) });
    const chunks = res.manifest.chunks.length;
    return {
      text: `Stored ${fileName} on Robinhood Chain: ${res.bytes.toLocaleString("en-US")} bytes${encrypt ? ", encrypted to this wallet's key (its name, size and sha256 sealed)" : " in clear, readable by anyone"}, in ${chunks} transaction${chunks === 1 ? "" : "s"} and its manifest, ${res.gas.toLocaleString("en-US")} gas paid by this wallet. The manifest: tx ${res.at.tx}, block ${res.at.block}, index ${res.at.index} (read_file takes the tx, or the block and index, which every full node keeps). sha256 ${res.sha256}. Public on chain: the ${encrypt ? "encrypted " : ""}size, the times and this wallet as the sender.`,
      structured: { manifest: { tx: res.at.tx, block: res.at.block, index: res.at.index }, sha256: res.sha256, bytes: res.bytes, gas: res.gas },
    };
  }));

  tool("read_file", {
    title: "Read a file stored on Robinhood Chain",
    description: "Read back a file store_file (or Go mode's Storage) wrote, from chain data alone: give its manifest's tx hash, or its block and index (every full node keeps those). Each chunk is checked (its hash, sender, recipient and length) and the whole file against its sha256; an encrypted file is opened with this wallet's key. Returns the bytes as base64 with the file's name, size and sha256.",
    inputSchema: {
      tx: z.string().regex(HASH).optional().describe("The manifest's transaction hash."),
      block: z.number().int().nonnegative().optional().describe("The manifest's block number (with index)."),
      index: z.number().int().nonnegative().optional().describe("The manifest's index in its block (with block)."),
    },
    annotations: READ_ONLY,
  }, async ({ tx, block, index }) => {
    if ((block === undefined) !== (index === undefined)) throw new ToolError("read_file takes block and index together, or tx.");
    let at;
    if (block !== undefined) at = { block, index, ...(tx ? { tx } : {}) };
    else if (tx) {
      const t = await rpc("eth_getTransactionByHash", [tx]);
      if (!t || t.blockNumber === null) throw new ToolError(`${tx} is not a mined transaction this node knows: give its block and index.`);
      at = { tx, block: Number(BigInt(t.blockNumber)), index: Number(BigInt(t.transactionIndex)) };
    } else throw new ToolError("read_file takes the manifest's tx, or its block and index.");
    const r = await S.readFile(rpc, at, { keyring: key ? S.eciesKeyring(key, secp) : undefined });
    const b64 = Buffer.from(r.bytes).toString("base64");
    return {
      text: `Read ${r.meta.name} from Robinhood Chain (manifest tx ${r.at.tx}, block ${r.at.block}, index ${r.at.index}, sent by ${r.sender}): ${r.meta.size.toLocaleString("en-US")} bytes, sha256 ${r.meta.sha256}, every chunk and the whole file checked${r.manifest.enc ? ", decrypted with this wallet's key" : ""}. base64: ${b64}`,
      structured: { name: r.meta.name, bytes: r.meta.size, sha256: r.meta.sha256, base64: b64, manifest: r.at, sender: r.sender },
    };
  });
}
