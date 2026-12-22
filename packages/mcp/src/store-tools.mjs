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
//     gas held to it before anything is sent, and [adv-1220-jxx9] each transaction's gas limit (its estimate and 10%,
//     the most the chain can charge it) held to what is left before it is signed, as pq_bind and social_post hold
//     theirs: the floor is an estimate (an encrypted manifest is longer than it allows, and 4663 charges L1's part over
//     the calldata floor), so a file is refused at the transaction that would pass the total, its earlier ones paid.
//     A call still running once its hold has ended runs beside later ones (server.mjs serial): the total is one count,
//     each limit added to it in the same step as its check, and a call only ever adds or takes back its own part.
// [ei] 0.24.0 (growth loop batch 32's EI): an agent finds its own files again from its key alone.
//   - list_files (with PRIORS_STORE on, read-only) reads the pointer in this wallet's own ERC-8004 identity (metadata
//     "priors-store", docs/STORAGE.md "The pointer", the format Go mode's Storage tab writes): PRIORS_AGENT_ID when this
//     wallet owns it, else the lowest agent id it owns; it walks each manifest's prev with ./store.mjs's walkFiles, only
//     manifests this wallet sent, and says where and why the walk ends;
//   - PRIORS_STORE_POINTER=on (opt-in): store_file sets the new manifest's prev from that pointer and, once the manifest
//     is mined, sends one setMetadata(agent, "priors-store", its place) on the wallet's own agent, its gas held inside
//     PRIORS_MAX_STORE_GAS_TOTAL before the first chunk goes. A wallet that owns no identity sends none and is told.
//     Unset, store_file sends and reads exactly what 0.23.2's does (scripts/test-mcp-store-pointer.mjs).
import { readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { ethers } from "ethers";
import { z } from "zod";
import * as S from "./store.mjs";
import { receiptBy, sendKnown } from "./sent.mjs";

/** PRIORS_MAX_STORE_GAS_TOTAL's default: about 730 KB stored a process, about what one call writes at the pace. */
export const DEFAULT_STORE_GAS_TOTAL = 30_000_000;

/**
 * The storage settings, read only with PRIORS_STORE on (server.mjs). A value it cannot read stops the start, never echoed.
 *   PRIORS_STORE_DIR             the only directory store_file reads a path in (absolute, or ~/); unset: no path is read
 *   PRIORS_STORE_CLEAR           on: encrypt:false writes in clear; off (default): it is refused
 *   PRIORS_MAX_STORE_GAS_TOTAL   the most gas store_file spends while the server runs (default 30,000,000; 0: none)
 *   PRIORS_STORE_POINTER         on: store_file saves each manifest's place in this wallet's own agent identity [ei]
 *   PRIORS_STORE_LINK            on (https://go.priors.trade), or an https origin under priors.trade: a file written in
 *                                clear is answered with its public read page, <origin>/f/<manifest tx> [ek]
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
  // [ei]
  shaped("PRIORS_STORE_POINTER");
  const pointerRaw = raw("PRIORS_STORE_POINTER").toLowerCase();
  if (pointerRaw && !/^(on|true|1|yes|off|false|0|no|none)$/.test(pointerRaw)) throw new Error("PRIORS_STORE_POINTER must be on or off");
  // [/ei]
  // [ek] the page a clear file's answer names (growth loop batch 33's EK): unset or off, none (the answer is the base's)
  shaped("PRIORS_STORE_LINK");
  const link = storeLinkOf(raw("PRIORS_STORE_LINK"));
  // [/ek]
  return { dir, clear: /^(on|true|1|yes)$/.test(clearRaw), gasTotal: gasRaw ? Number(gasRaw) : DEFAULT_STORE_GAS_TOTAL, holdsKey: keyFinder(keys), pointer: /^(on|true|1|yes)$/.test(pointerRaw), link };
}

// [ek]
/** PRIORS_STORE_LINK's origin: "" or off: null; on: https://go.priors.trade (Go mode's origin, whose /f/ page reads a
 *  public file: SITE_STORE_PUBLIC); else an https origin on priors.trade or one of its subdomains (the test site's,
 *  https://gotest.priors.trade), nothing more. Any other value stops the start, never echoed. */
export function storeLinkOf(v) {
  const t = String(v ?? "").trim();
  if (!t || /^(off|false|0|no|none)$/i.test(t)) return null;
  if (/^(on|true|1|yes)$/i.test(t)) return "https://go.priors.trade";
  if (/^https:\/\/(?:[a-z0-9-]+\.)*priors\.trade$/.test(t)) return t;
  throw new Error("PRIORS_STORE_LINK must be on, off, or an https origin on priors.trade (like https://gotest.priors.trade), with no path");
}
// [/ek]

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

// [ei]
/** The instructions' sentence for list_files (with PRIORS_STORE on), and for the pointer (PRIORS_STORE_POINTER on). */
export const LIST_WORDS = " list_files lists the files this wallet stored, newest first, from the pointer in its own agent identity (ERC-8004 metadata \"priors-store\", which Go mode's Storage tab and store_file with PRIORS_STORE_POINTER=on leave there), reading only manifests this wallet sent, each file's name shown where it is encrypted to this wallet's key; read_file then reads one.";
export const POINTER_WORDS = " With PRIORS_STORE_POINTER=on, once a file's manifest is mined store_file sends one more transaction from this wallet, setMetadata on its own agent identity, which keeps the manifest's place there (public, at most 128 bytes), so list_files finds every file again from this wallet's key alone, on any machine; a wallet that owns no identity keeps no pointer, and the answer says so.";
/** store_file's description gains this sentence with PRIORS_STORE_POINTER on. */
export const POINTER_SENTENCE = "With PRIORS_STORE_POINTER=on, once the manifest is mined, one more transaction from this wallet keeps its place in this wallet's own agent identity (setMetadata, key \"priors-store\": PRIORS_AGENT_ID when this wallet owns it, else the lowest agent id it owns), so list_files finds the file again from this wallet's key; a wallet that owns no identity keeps none.";
/** The gas held for the pointer's setMetadata against PRIORS_MAX_STORE_GAS_TOTAL before the first chunk goes; what the
 *  chain charges replaces it. On a fork of 4663 an identity's first pointer took 102,790 gas and a later one 48,813
 *  (scripts/test-store-fork.mjs holds each below this). */
export const POINTER_GAS = 150_000;
const REGISTRY_ABI = [
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function balanceOf(address owner) view returns (uint256)",
  "function getMetadata(uint256 agentId, string metadataKey) view returns (bytes)",
  "function setMetadata(uint256 agentId, string metadataKey, bytes metadataValue)",
];
const UNREAD = "this wallet's agent identity and its pointer could not be read from the identity registry just now";
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const isoOf = (s) => new Date(Number(s) * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
// [/ei]

/** The floor gas of writing `n` bytes: its chunks and a manifest, a little over. */
function floorGas(n, encrypt) {
  const stored = n + (encrypt ? 16 : 0), chunks = Math.ceil(stored / S.AGENT_CHUNK_BYTES);
  return 40 * stored + 21_000 * (chunks + 1) + 40 * (300 + 150 * chunks);
}
/** The paced time of writing `n` bytes (ms): its floor gas at the pace. */
const pacedMs = (n, encrypt) => (floorGas(n, encrypt) / S.PACE_GAS_PER_S) * 1000;

/** `registry`: the ERC-8004 identity registry's address; `agentsOf(address)`: the agent ids minted to an address since
 *  Priors' v2 deploy and held since (server.mjs's registry search, the one resolveAgent makes); `agentIdEnv`:
 *  PRIORS_AGENT_ID as set. [ei] */
export function registerStoreTools({ tool, serial, needWallet, provider, ToolError, key, callBudgetMs, sleep, settings = storeSettingsOf({}, { keys: [key] }), registry, agentsOf, agentIdEnv }) {
  const { dir, clear, gasTotal, holdsKey, pointer, link } = settings;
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
  /** The receipt of `hash` within 2 minutes and the call's own `deadline`; none is a NO_RECEIPT error. */
  async function receiptOf(hash, deadline) {
    const r = await receiptBy(rpc, hash, Math.min(Date.now() + 120_000, deadline - 2_000));
    if (r) return r;
    throw Object.assign(new Error(`no receipt for ${hash}`), { code: "NO_RECEIPT" });
  }

  // [ei] ---- this wallet's own identity and its pointer ----
  const reg = new ethers.Contract(registry, REGISTRY_ABI, provider);
  const REG = reg.interface;
  let agentFound = null; // the identity the registry search found, kept while this wallet still owns it
  /** This wallet's own identity for its files' pointer: PRIORS_AGENT_ID when this wallet owns it, else the lowest agent
   *  id it owns. { id: bigint | null, note: "" or a sentence on PRIORS_AGENT_ID not used, why: when none }. A read that
   *  fails throws: the caller sends or lists nothing. A reverted ownerOf (no such identity) reads as not this wallet's. */
  async function ownAgent(me) {
    const owns = async (id) => { try { return same(await reg.ownerOf(id), me); } catch (e) { if (e && e.code === "CALL_EXCEPTION") return false; throw e; } };
    const set = String(agentIdEnv ?? "").trim();
    let note = "";
    if (set) {
      const ok = /^\d{1,30}$/.test(set);
      if (ok && (await owns(BigInt(set)))) return { id: BigInt(set), note };
      note = ok ? `PRIORS_AGENT_ID (#${set}) is not this wallet's, so it was not used.` : "PRIORS_AGENT_ID is not a decimal agent id, so it was not used.";
    }
    if (agentFound !== null) { if (await owns(agentFound)) return { id: agentFound, note }; agentFound = null; }
    const held = BigInt(await reg.balanceOf(me));
    if (held === 0n) return { id: null, note, why: "this wallet owns no agent identity (ERC-8004) on Robinhood Chain" };
    const mine = typeof agentsOf === "function" ? await agentsOf(me) : [];
    if (!mine.length) return { id: null, note, why: `none of the ${held} agent identit${held === 1n ? "y" : "ies"} this wallet owns was minted to it and held since Priors' v2 deploy (set PRIORS_AGENT_ID to the one that keeps its files)` };
    agentFound = mine.map((x) => BigInt(x)).reduce((a, b) => (b < a ? b : a));
    return { id: agentFound, note };
  }
  /** The identity (ownAgent) and its "priors-store" value as stored ("0x": none), or `fail`'s ToolError when either
   *  cannot be read. */
  async function identityPointer(me, fail) {
    try {
      const who = await ownAgent(me);
      return { ...who, raw: who.id === null ? "0x" : await reg.getMetadata(who.id, S.META_KEY) };
    } catch (_) { throw new ToolError(fail); }
  }
  /** Before anything is sent: the identity, and its pointer as the new manifest's prev (Go mode's format, 45 or 77 bytes). */
  async function pointerPlan(me) {
    const who = await identityPointer(me, `${UNREAD}, and without them the new file would hide the ones before it. Nothing was sent: try again in a minute.`);
    if (who.id === null) return who;
    const prev = S.decodePointer(who.raw);
    return { ...who, prev, unread: !prev && who.raw !== "0x" };
  }
  /** After the manifest is mined: one setMetadata(agent, "priors-store", its place) from this wallet, its gas limit inside
   *  what PRIORS_MAX_STORE_GAS_TOTAL leaves with the hold given back. { saved, agent, tx?, gas?, why? }. */
  async function savePointer(plan, at, w, from, deadline) {
    if (plan.id === null) return { saved: false, agent: null, why: plan.why };
    const agent = Number(plan.id);
    const data = REG.encodeFunctionData("setMetadata", [plan.id, S.META_KEY, S.encodePointer(at)]);
    let limit = 0n, sending = false, hash = null;
    try {
      const est = BigInt(await rpc("eth_estimateGas", [{ from, to: registry, data }]));
      limit = est + est / 5n;
      const price = BigInt(await rpc("eth_gasPrice", []));
      if (gasSpent - POINTER_GAS + Number(limit) > gasTotal) { gasSpent -= POINTER_GAS; return { saved: false, agent, why: `its transaction's gas limit (${Number(limit).toLocaleString("en-US")}) would pass PRIORS_MAX_STORE_GAS_TOTAL` }; }
      gasSpent += Number(limit) - POINTER_GAS; // its limit held from its check, whatever the node answers, until the chain says what it charged
      sending = true;
      hash = await sendKnown(w, rpc, { to: registry, data, value: 0n, type: 2, gasLimit: limit, maxFeePerGas: price * 2n, maxPriorityFeePerGas: 0n });
      const r = await receiptOf(hash, deadline);
      gasSpent += Number(BigInt(r.gasUsed)) - Number(limit);
      if (BigInt(r.status) !== 1n) return { saved: false, agent, tx: hash, why: `its setMetadata, tx ${hash}, failed on chain` };
      return { saved: true, agent, tx: hash, gas: Number(BigInt(r.gasUsed)) };
    } catch (_) {
      if (!sending) gasSpent -= POINTER_GAS; // nothing went: the hold given back (one that may have gone stays counted)
      return { saved: false, agent, ...(hash ? { tx: hash } : {}), why: hash ? `its setMetadata, tx ${hash}, was sent and not confirmed in time; it may still land` : sending ? "its setMetadata may or may not have been sent: the node did not answer" : "its setMetadata could not be sent just now" };
    }
  }
  const pointerText = (p, plan) => {
    const note = plan.note ? ` ${plan.note}` : "";
    if (p.saved) return ` Its place is kept in agent #${p.agent}'s identity (metadata "priors-store", tx ${p.tx}, ${p.gas.toLocaleString("en-US")} gas), so list_files finds it from this wallet's key alone, on any machine.${plan.note ? `${note} Agent #${p.agent} is the lowest agent id this wallet owns.` : ""}${plan.unread ? " The identity's earlier pointer was not one this reader can read, so the files before it are not linked from this one." : ""}`;
    if (p.agent === null) return `${note} No pointer was kept: ${p.why}, so list_files won't find this file: keep its manifest's place.`;
    return ` Its place was not kept in agent #${p.agent}'s identity (${p.why}), so list_files won't find it: keep its manifest's place.${note}`;
  };
  async function blockTime(block) {
    try { const b = await rpc("eth_getBlockByNumber", ["0x" + Number(block).toString(16), false]); return b && b.timestamp ? isoOf(BigInt(b.timestamp)) : null; } catch (_) { return null; }
  }
  /** Where a walk of `max` from `start` that gave `walked` ends: "first" (the oldest names no earlier file), "more" (at
   *  max), or "stopped" at `next` and why (another sender's manifest, no manifest, a node that did not answer). */
  async function walkEnd(start, walked, max, me) {
    const last = walked.at(-1), p = last ? last.manifest.prev : null;
    const next = !last ? start : p ? { tx: p[0], block: p[1], index: p[2], ...(p[3] ? { nonce: p[3] } : {}) } : null;
    if (!next) return { at: "first" };
    if (walked.length >= max) return { at: "more", next };
    if (walked.some((w) => w.at.block === next.block && w.at.index === next.index)) return { at: "stopped", next, why: "it names a manifest already listed" };
    try {
      const m = await S.readManifestAt(rpc, next);
      return { at: "stopped", next, why: same(m.sender, me) ? "it could not be read just now; try again in a minute" : `it was sent by ${m.sender}, not by this wallet, so it is not this wallet's file` };
    } catch (e) { return { at: "stopped", next, why: e instanceof S.StoreError ? e.message : "it could not be read just now; try again in a minute" }; }
  }
  // [/ei]

  tool("store_file", {
    title: "Store a file on Robinhood Chain",
    description: `Write a file to Robinhood Chain as transaction data from this wallet: one transaction per chunk of up to 94,000 bytes to a codeless address, then a manifest transaction naming each chunk's place; the gas is paid in ETH by this wallet, paced at most 10% of the chain's speed limit. Encrypted to this wallet's key by default (AES-256-GCM): the name, size and sha256 are sealed in the manifest too. Returns the manifest's place (tx, block, index), which read_file takes. Public on chain: the encrypted size, the times and this wallet as the sender. Never store personal data, even encrypted.${pointer ? ` ${POINTER_SENTENCE}` : ""}`,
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
    // [ei] PRIORS_STORE_POINTER on: this wallet's own identity and its pointer (the new manifest's prev), read before
    // anything is sent; unset, nothing of it is read
    const plan = pointer ? await pointerPlan(await wallet.getAddress()) : null;
    const hold = plan && plan.id !== null ? POINTER_GAS : 0;
    // [/ei]
    // the gas this server's writes may spend while it runs: the file's floor gas held to it, counted before the first
    // chunk goes (a write that fails part way stays counted: its chunks may have mined), then what the chain charged
    // ([ei] and the pointer's hold with it)
    const fileNeed = floorGas(bytes.length, encrypt), need = fileNeed + hold;
    if (gasSpent + need > gasTotal) throw new ToolError(`${hold ? "this file and its pointer need" : "this file needs"} about ${need.toLocaleString("en-US")} gas, which would bring what store_file spent while this server runs to ${(gasSpent + need).toLocaleString("en-US")} gas, above PRIORS_MAX_STORE_GAS_TOTAL (${gasTotal.toLocaleString("en-US")} gas; ${gasSpent.toLocaleString("en-US")} spent). The operator can raise it and restart the server. Nothing was sent.`);
    gasSpent += need;
    const from = await wallet.getAddress();
    // [adv-1220-jxx9] each transaction's gas limit held to what PRIORS_MAX_STORE_GAS_TOTAL leaves (the pointer's hold
    // kept) before it is signed: `signed`, the limits of this file's transactions sent so far, the most they can cost;
    // `held`, this file's own part of gasSpent (the pointer's hold apart): its floor, or `signed` once that is more
    let signed = 0, held = fileNeed;
    const sent = [];
    const send = async (data) => {
      const gas = BigInt(await rpc("eth_estimateGas", [{ from, to: S.SINK, data }]));
      const limit = gas + gas / 10n;
      const price = BigInt(await rpc("eth_gasPrice", []));
      const more = Math.max(0, signed + Number(limit) - held);
      if (gasSpent + more > gasTotal) {
        const what = sent.length ? `The file is not stored: its ${sent.length === 1 ? "transaction" : `${sent.length} transactions`} sent already (${sent.join(", ")}) ${sent.length === 1 ? "is" : "are"} paid, within the total; nothing else was sent.` : "Nothing was sent.";
        throw new ToolError(`this file's next transaction needs a gas limit of ${Number(limit).toLocaleString("en-US")}, which would bring what store_file may spend while this server runs to ${(gasSpent + more).toLocaleString("en-US")} gas${hold ? " with its pointer's hold" : ""}, above PRIORS_MAX_STORE_GAS_TOTAL (${gasTotal.toLocaleString("en-US")} gas; ${(gasSpent - held - hold).toLocaleString("en-US")} spent outside this file). ${what} The operator can raise it and restart the server.`);
      }
      gasSpent += more; // in the same step as its check: nothing is awaited between the two
      held += more;
      signed += Number(limit);
      const tx = { hash: await sendKnown(wallet, rpc, { to: S.SINK, data, value: 0n, type: 2, gasLimit: limit, maxFeePerGas: price * 2n, maxPriorityFeePerGas: 0n }) };
      sent.push(tx.hash);
      const r = await receiptOf(tx.hash, deadline).catch((e) => { throw e.code === "NO_RECEIPT" ? new ToolError(notSeen(tx.hash)) : e; });
      if (BigInt(r.status) !== 1n) throw new ToolError(`${tx.hash} failed on chain. The file is not stored.`);
      return { hash: tx.hash, blockNumber: Number(BigInt(r.blockNumber)), index: Number(BigInt(r.transactionIndex)), gasUsed: Number(BigInt(r.gasUsed)) };
    };
    // what went out before a write stopped, said whatever stopped it (./sent.mjs)
    const parts = Math.ceil((bytes.length + (encrypt ? 16 : 0)) / S.AGENT_CHUNK_BYTES);
    const paidBefore = (list) => (list.length ? ` Sent before it and paid: ${list.join(", ")}.` : "");
    const notSeen = (hash) => (sent.length > parts
      ? `no receipt yet for the file's manifest (tx ${hash}): it may still land, and the file is stored once it does. Do not store the file again; read_file it by that hash in a minute.${paidBefore(sent.slice(0, -1))}`
      : `no receipt yet for part ${sent.length} of ${parts} of the file (tx ${hash}): it may still land, but the file is not stored, as nothing more was sent. Storing it again pays for every part again; https://robinhoodchain.blockscout.com/tx/${hash} shows whether it landed.${paidBefore(sent.slice(0, -1))}`);
    const fileName = name ?? (path !== undefined ? basename(path) : "file");
    let res;
    try {
      res = await S.storeFile({ send, bytes, name: fileName, encrypt, wrap: encrypt ? S.eciesWrapper(new ethers.SigningKey(key).publicKey, secp) : undefined, ...(sleep ? { sleep } : {}), ...(plan && plan.prev ? { prev: plan.prev } : {}) });
    } catch (e) { gasSpent -= hold; if (!sent.length || e instanceof ToolError) throw e; throw new ToolError(`${String(e?.shortMessage || e?.message || e).slice(0, 160)}. The file is not stored: ${sent.length === 1 ? "its transaction" : `its ${sent.length} transactions`} sent already (${sent.join(", ")}) ${sent.length === 1 ? "is" : "are"} paid; nothing else was sent.`); } // [ei] no manifest mined, so no pointer goes: its hold given back; [adv-1220-jxx9] what was signed stays counted (`held`)
    gasSpent += res.gas - held; // what the chain charged, in place of what was held for it
    // [ei] the manifest is mined (send read its receipt, status 1): now, and only now, its place in the identity
    const kept = plan ? await savePointer(plan, res.at, wallet, from, deadline) : null;
    const chunks = res.manifest.chunks.length;
    // [ek] a file in clear, with PRIORS_STORE_LINK: its public read page (an encrypted one has none: it is private)
    const page = link && !encrypt ? `${link}${S.linkPath(res.at)}` : null;
    return {
      text: `Stored ${fileName} on Robinhood Chain: ${res.bytes.toLocaleString("en-US")} bytes${encrypt ? ", encrypted to this wallet's key (its name, size and sha256 sealed)" : " in clear, readable by anyone"}, in ${chunks} transaction${chunks === 1 ? "" : "s"} and its manifest, ${res.gas.toLocaleString("en-US")} gas paid by this wallet. The manifest: tx ${res.at.tx}, block ${res.at.block}, index ${res.at.index} (read_file takes the tx, or the block and index, which every full node keeps). sha256 ${res.sha256}. Public on chain: the ${encrypt ? "encrypted " : ""}size, the times and this wallet as the sender.${kept ? pointerText(kept, plan) : ""}${page ? ` Its link: ${page}, where anyone can read it and check it against the chain.` : ""}`,
      structured: { manifest: { tx: res.at.tx, block: res.at.block, index: res.at.index }, sha256: res.sha256, bytes: res.bytes, gas: res.gas, ...(kept ? { pointer: kept } : {}), ...(page ? { link: page } : {}) },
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

  // [ei] list_files: this wallet's own files, newest first, from its identity's pointer
  tool("list_files", {
    title: "List the files this wallet stored on Robinhood Chain",
    description: "List the files this wallet stored on Robinhood Chain, newest first, from the pointer in its own agent identity (ERC-8004 metadata \"priors-store\": PRIORS_AGENT_ID when this wallet owns it, else the lowest agent id it owns), as store_file with PRIORS_STORE_POINTER=on and Go mode's Storage tab keep it. It walks each manifest's prev and reads only manifests this wallet sent; where the walk ends, it says why. Each file: its manifest's place (tx, block, index), the bytes stored and their chunks, its block's time, and its name and size when they are in clear or encrypted to this wallet's key (sealed otherwise). read_file then reads one. Read-only: it sends nothing.",
    inputSchema: {
      max: z.number().int().min(1).max(200).optional().describe("The most files to list, newest first (default 50, at most 200)."),
    },
    annotations: READ_ONLY,
  }, async ({ max = 50 }) => {
    if (!key) throw new ToolError("list_files lists the files this wallet stored, so it needs this wallet: set PRIORS_KEY_FILE (the path of a file holding the key, readable by your user only) or PRIORS_KEY in the MCP server's environment (never pass a key as a tool argument).");
    const me = ethers.computeAddress(key);
    const who = await identityPointer(me, `${UNREAD}: nothing could be listed. Try again in a minute.`), raw = who.raw;
    const note = who.note ? `${who.note} ` : "";
    const later = "A file stored without a pointer is read by its manifest's place (read_file).";
    if (who.id === null) return { text: `${note}No files to list: ${who.why}, so no pointer to its files is kept anywhere. ${later}`, structured: { agent: null, pointer: null, files: [] } };
    const agent = Number(who.id);
    const start = S.decodePointer(raw);
    if (!start) return { text: `${note}Agent #${agent}${who.note ? ", the lowest agent id this wallet owns," : ""} keeps no "priors-store" pointer ${raw === "0x" ? "yet" : "this reader can read"}: no file stored with PRIORS_STORE_POINTER=on or from Go mode's Storage tab is listed from it. ${later}`, structured: { agent, pointer: null, files: [] } };
    const walked = await S.walkFiles(rpc, start, { owner: me, keyring: S.eciesKeyring(key, secp), max });
    const end = await walkEnd(start, walked, max, me);
    const times = new Map(), files = [];
    for (const w of walked) {
      if (!times.has(w.at.block)) times.set(w.at.block, await blockTime(w.at.block));
      files.push({ manifest: w.at, name: w.meta ? w.meta.name : null, size: w.meta ? w.meta.size : null, stored: w.manifest.stored.size, chunks: w.manifest.chunks.length, encrypted: !!w.manifest.enc, time: times.get(w.at.block) });
    }
    const n = (x) => x.toLocaleString("en-US");
    const lines = files.map((f, i) => `${i + 1}. ${f.name === null ? "(its name is sealed: this wallet's key does not open it)" : f.name}: ${f.size === null ? "" : `${n(f.size)} bytes, `}${n(f.stored)} bytes stored in ${f.chunks} chunk${f.chunks === 1 ? "" : "s"}${!f.encrypted ? ", in clear" : f.name === null ? ", encrypted" : ", encrypted to this wallet's key"}${f.time ? `, at ${f.time}` : ""}. Manifest: tx ${f.manifest.tx}, block ${f.manifest.block}, index ${f.manifest.index}${f.manifest.nonce ? `, operation nonce ${f.manifest.nonce}` : ""}.`);
    const ends = end.at === "first" ? "That is every file the pointer leads to: the oldest names no earlier one."
      : end.at === "more" ? `The list stops at max (${max}); older files follow: list_files with a larger max (at most 200) lists more.`
        : `The walk stops at the manifest at block ${end.next.block}, index ${end.next.index} (tx ${end.next.tx}): ${end.why}. Nothing older is listed from it.`;
    return {
      text: `${note}Agent #${agent}'s files on Robinhood Chain${who.note ? " (the lowest agent id this wallet owns)" : ""}, from its "priors-store" pointer, newest first: ${files.length ? `${files.length}, each sent by this wallet (${me}).` : "none this wallet sent."}${lines.length ? "\n" + lines.join("\n") : ""}\n${ends} read_file takes a manifest's tx, or its block and index.`,
      structured: { agent, pointer: start, files, end },
    };
  });
  // [/ei]
}
