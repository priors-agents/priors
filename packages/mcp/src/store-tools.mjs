// @priors/mcp's storage tools (PRIORS_STORE=on, local and opt-in; docs/STORAGE.md in the repository): store_file writes a
// file to Robinhood Chain as transaction data from this wallet, read_file reads one back from chain data alone. The format
// and every check are ./store.mjs's, a byte-for-byte copy of the repository's sdk/store.mjs, the same code Go mode's
// Storage tab runs. The agent's own wallet pays the gas in ETH: no gas gate and no daily cap, but its writes are paced at
// most 10% of the chain's speed limit (a burst would raise the base fee for everyone), so one call writes what that pace
// allows within the call's time; a larger file is refused before anything is sent, with the size that fits.
// 0.23.1 (0.23.0 read any path it was given and wrote it in clear on request, read_file returned whatever it opened,
// and no total bounded the gas): what the operator sets bounds what a model can make these tools do (storeSettingsOf).
//   - `path` is read only inside PRIORS_STORE_DIR, by its real path (no symlink or `..` out), and no hidden file or
//     directory under it (.env, .ssh, .git ...); with no PRIORS_STORE_DIR, no path is read (base64 still is);
//   - bytes holding this wallet's key are never written, nor returned by read_file (holdsKey);
//   - encrypt:false writes only with PRIORS_STORE_CLEAR=on: what is written in clear is readable by anyone, for good;
//   - PRIORS_MAX_STORE_GAS_TOTAL bounds the gas store_file spends while the server runs (P-2's rule), each file's floor
//     gas held to it before anything is sent.
import { readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { ethers } from "ethers";
import { z } from "zod";
import * as S from "./store.mjs";

/** PRIORS_MAX_STORE_GAS_TOTAL's default: about 730 KB stored a process, about what one call writes at the pace. */
export const DEFAULT_STORE_GAS_TOTAL = 30_000_000;

/**
 * The storage settings, read only with PRIORS_STORE on (server.mjs). A value it cannot read stops the start, never echoed.
 *   PRIORS_STORE_DIR             the only directory store_file reads a path in (absolute, or ~/); unset: no path is read
 *   PRIORS_STORE_CLEAR           on: encrypt:false writes in clear; off (default): it is refused
 *   PRIORS_MAX_STORE_GAS_TOTAL   the most gas store_file spends while the server runs (default 30,000,000; 0: none)
 * `keys`: the wallet's key (and PRIORS_KEY when set beside it), whose bytes are never written nor returned.
 */
export function storeSettingsOf(env, { looksLikeKey = () => false, keys = [] } = {}) {
  const raw = (k) => String(env[k] ?? "").trim();
  const shaped = (k) => { if (looksLikeKey(raw(k))) throw new Error(`${k} holds what looks like a private key: take it out of that variable`); };
  shaped("PRIORS_STORE_DIR");
  let dir = raw("PRIORS_STORE_DIR") || null;
  if (dir !== null) {
    if (dir.startsWith("~/")) dir = join(homedir(), dir.slice(2));
    if (!isAbsolute(dir)) throw new Error("PRIORS_STORE_DIR must be an absolute path or start with ~/");
  }
  shaped("PRIORS_STORE_CLEAR");
  const clearRaw = raw("PRIORS_STORE_CLEAR").toLowerCase();
  if (clearRaw && !/^(on|true|1|yes|off|false|0|no|none)$/.test(clearRaw)) throw new Error("PRIORS_STORE_CLEAR must be on or off");
  shaped("PRIORS_MAX_STORE_GAS_TOTAL");
  const gasRaw = raw("PRIORS_MAX_STORE_GAS_TOTAL");
  if (gasRaw && !(/^\d{1,15}$/.test(gasRaw))) throw new Error("PRIORS_MAX_STORE_GAS_TOTAL must be a whole number of gas, like 30000000 (0: store_file stores nothing)");
  return { dir, clear: /^(on|true|1|yes)$/.test(clearRaw), gasTotal: gasRaw ? Number(gasRaw) : DEFAULT_STORE_GAS_TOTAL, holdsKey: keyFinder(keys) };
}

/** Whether bytes hold one of `keys`: its hex with or without 0x, in any case, its digits split by up to 3 spaces, quotes,
 *  pluses, commas or dashes (as redact() reads a key, server.mjs), or its 32 raw bytes. */
function keyFinder(keys) {
  const found = [];
  for (const k of new Set(keys.filter((x) => typeof x === "string"))) {
    const h = k.trim().replace(/^0x/i, "").replace(/[^0-9a-fA-F]/g, "");
    if (h.length !== 64) continue;
    found.push({ re: new RegExp([...h].join("[\\s\"'+,\\-]{0,3}"), "i"), raw: Buffer.from(h, "hex") });
  }
  return (u8) => {
    if (!found.length) return false;
    const b = Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength);
    const text = b.toString("latin1");
    return found.some((f) => b.indexOf(f.raw) >= 0 || f.re.test(text));
  };
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const WRITES = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
const HASH = /^0x[0-9a-fA-F]{64}$/;
const B64 = /^[A-Za-z0-9+/]*={0,2}$/;
const MB = (n) => `${(n / (1024 * 1024)).toLocaleString("en-US", { maximumFractionDigits: 1 })} MB`;

export const STORE_WORDS = " store_file writes a file to Robinhood Chain as transaction data from this wallet (one transaction per chunk of up to 94,000 bytes, then its manifest; the gas paid in ETH, paced at most 10% of the chain's speed limit), encrypted to this wallet's key (in clear only when the operator set PRIORS_STORE_CLEAR=on; a path only inside PRIORS_STORE_DIR), and returns its manifest's place (tx, block, index); read_file reads a file back from chain data alone and decrypts it with this wallet's key. Public on chain: the encrypted size, the times and this wallet as the sender. What is written stays in the chain's history: never store personal data, even encrypted. Tell the user what will be stored and its gas first.";

/** The floor gas of writing `n` bytes: its chunks and a manifest, a little over. */
function floorGas(n, encrypt) {
  const stored = n + (encrypt ? 16 : 0), chunks = Math.ceil(stored / S.AGENT_CHUNK_BYTES);
  return 40 * stored + 21_000 * (chunks + 1) + 40 * (300 + 150 * chunks);
}
/** The paced time of writing `n` bytes (ms): its floor gas at the pace. */
const pacedMs = (n, encrypt) => (floorGas(n, encrypt) / S.PACE_GAS_PER_S) * 1000;

export function registerStoreTools({ tool, serial, needWallet, provider, ToolError, key, callBudgetMs, sleep, settings = storeSettingsOf({}, { keys: [key] }) }) {
  const { dir, clear, gasTotal, holdsKey } = settings;
  let gasSpent = 0; // what store_file spent (or may have spent) while the server runs, against gasTotal
  /** The bytes of `p` when it is a regular file inside PRIORS_STORE_DIR, by its real path, with no hidden part under it. */
  async function readInside(p) {
    if (dir === null) throw new ToolError("store_file reads a path only inside the directory PRIORS_STORE_DIR names, and the operator has set none: give the file's bytes as base64, or ask the operator to set PRIORS_STORE_DIR. Nothing was read or sent.");
    const realDir = await realpath(dir).catch(() => null);
    if (!realDir) throw new ToolError("the directory PRIORS_STORE_DIR names is not one this server can read. Nothing was read or sent.");
    const real = await realpath(resolve(realDir, p)).catch(() => null);
    const rel = real === null ? null : relative(realDir, real);
    const parts = rel === null ? [] : rel.split(/[\\/]/);
    if (rel === null || rel === "" || isAbsolute(rel) || parts[0] === "..") throw new ToolError(`${p} is not a file inside PRIORS_STORE_DIR, the only directory store_file reads (a link that leads out of it is not followed). Nothing was read or sent.`);
    if (parts.some((c) => c.startsWith("."))) throw new ToolError(`${p} is a hidden file or inside a hidden directory (a name starting with "."), which store_file never reads: such files hold settings and keys. Nothing was read or sent.`);
    const st = await stat(real).catch(() => null);
    if (!st || !st.isFile()) throw new ToolError(`${p} is not a file this server can read. Nothing was sent.`);
    if (st.size > S.AGENT_MAX_FILE_BYTES) throw new ToolError(`store_file writes files of at most ${MB(S.AGENT_MAX_FILE_BYTES)}; this one is ${MB(st.size)}. Nothing was sent.`);
    return new Uint8Array(await readFile(real));
  }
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
      path: z.string().optional().describe("A file inside the directory the operator named in PRIORS_STORE_DIR (a path relative to it, or absolute), read by this server; no hidden file, nothing outside it. Give this or base64."),
      name: z.string().max(200).optional().describe("The file's name, sealed in its manifest when encrypted (default: the path's file name, or \"file\")."),
      encrypt: z.boolean().optional().describe("Encrypt to this wallet's key (default true). false writes the file and its name in clear, readable by anyone, and only when the operator set PRIORS_STORE_CLEAR=on."),
    },
    annotations: WRITES,
  }, serial(async ({ base64, path, name, encrypt = true }, deadline) => {
    const wallet = needWallet("store_file");
    if ((base64 === undefined) === (path === undefined)) throw new ToolError("store_file takes one of base64 or path. Nothing was sent.");
    if (encrypt === false && !clear) throw new ToolError("store_file writes in clear only when the operator set PRIORS_STORE_CLEAR=on: a file written in clear stays readable by anyone in the chain's history. Store it encrypted (the default), or ask the operator. Nothing was read or sent.");
    let bytes;
    if (path !== undefined) bytes = await readInside(path);
    else {
      if (!B64.test(base64)) throw new ToolError("base64 is not base64. Nothing was sent.");
      bytes = new Uint8Array(Buffer.from(base64, "base64"));
    }
    if (!bytes.length) throw new ToolError("the file is empty. Nothing was sent.");
    if (bytes.length > S.AGENT_MAX_FILE_BYTES) throw new ToolError(`store_file writes files of at most ${MB(S.AGENT_MAX_FILE_BYTES)}; this one is ${MB(bytes.length)}. Nothing was sent.`);
    if (holdsKey(bytes)) throw new ToolError("this file holds this wallet's private key, which store_file never writes, encrypted or not. Nothing was sent.");
    const room = deadline - Date.now() - 5_000;
    if (pacedMs(bytes.length, encrypt) > room) {
      let fit = 0;
      for (let step = 1 << 22; step >= 1024; step >>= 1) if (pacedMs(fit + step, encrypt) <= callBudgetMs - 5_000) fit += step;
      throw new ToolError(`at the pace store_file keeps (at most 10% of Robinhood Chain's speed limit) this file takes longer than one call allows: store it in parts of at most about ${fit.toLocaleString("en-US")} bytes. Nothing was sent.`);
    }
    // the gas this server's writes may spend while it runs: the file's floor gas held to it, counted before the first
    // chunk goes (a write that fails part way stays counted: its chunks may have mined), then what the chain charged
    const need = floorGas(bytes.length, encrypt);
    if (gasSpent + need > gasTotal) throw new ToolError(`this file needs about ${need.toLocaleString("en-US")} gas, which would bring what store_file spent while this server runs to ${(gasSpent + need).toLocaleString("en-US")} gas, above PRIORS_MAX_STORE_GAS_TOTAL (${gasTotal.toLocaleString("en-US")} gas; ${gasSpent.toLocaleString("en-US")} spent). The operator can raise it and restart the server. Nothing was sent.`);
    gasSpent += need;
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
    gasSpent += res.gas - need; // what the chain charged, in place of the floor held for it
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
    // the key is never part of an answer (server.mjs's redact() cannot see it in base64): a file holding it is not returned
    if (holdsKey(r.bytes)) throw new ToolError(`the file at manifest tx ${r.at.tx} (sha256 ${r.meta.sha256}) holds this wallet's private key, which read_file never returns.${r.manifest.enc ? "" : " It was written in clear, so anyone can read the key from the chain: move what this wallet holds to a new wallet."}`);
    const b64 = Buffer.from(r.bytes).toString("base64");
    return {
      text: `Read ${r.meta.name} from Robinhood Chain (manifest tx ${r.at.tx}, block ${r.at.block}, index ${r.at.index}, sent by ${r.sender}): ${r.meta.size.toLocaleString("en-US")} bytes, sha256 ${r.meta.sha256}, every chunk and the whole file checked${r.manifest.enc ? ", decrypted with this wallet's key" : ""}. base64: ${b64}`,
      structured: { name: r.meta.name, bytes: r.meta.size, sha256: r.meta.sha256, base64: b64, manifest: r.at, sender: r.sender },
    };
  });
}
