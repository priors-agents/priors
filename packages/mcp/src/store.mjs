// Priors storage v1 (docs/STORAGE.md): a file stored on Robinhood Chain (4663) as transaction data, encrypted in the
// writer's browser or process, read back from chain data alone. The one implementation Go mode's Storage tab
// (web/account-store.js loads it as /store-core.mjs, SITE_STORE), @priors/mcp's store_file and read_file
// (packages/mcp/src/store.mjs, a byte-for-byte copy, PRIORS_STORE) and the gas gate's rule (gas-worker/gate.mjs, STORE_GAS)
// share. Ported from the proof on a fork of 4663 (ops/research-onchain-services/poc/common.mjs, store.mjs, fetch.mjs).
// Pure: no import, WebCrypto (globalThis.crypto) for SHA-256, HKDF and AES-256-GCM; the secp256k1 a key wrap to a wallet's
// key needs comes from the caller (ethersSecp). Nothing here sends: `send` and `rpc` are the caller's.
//
// The format, in short:
//   - each chunk is one call to the SINK, an address derived from a label (nobody holds its key; it can never hold code),
//     its call data the chunk's bytes: a transaction of its own from a wallet, or a user operation's execute(SINK, 0,
//     chunk) inside an EntryPoint v0.7 bundle from a Go mode account;
//   - the manifest, last, the same way: UTF-8 JSON naming the stored bytes' size and sha256 and each chunk's place
//     [tx hash, block, index, length(, operation nonce)], and the previous manifest's place (`prev`), so the account's
//     files can be walked from the newest;
//   - encrypted (the default; Go mode has no other way): a fresh 256-bit file key encrypts the file with AES-256-GCM, and
//     the file's name, plaintext size and plaintext sha256 are sealed under it (`enc.meta`), so the manifest names nothing
//     in clear; the file key is wrapped either to a secp256k1 public key (ECIES: an agent's own wallet, the PoC's scheme)
//     or under a key derived by HKDF from the account's signature of a fixed EIP-712 message (a browser: wallets do no
//     ECDH, and the signature is the same each time, RFC 6979);
//   - the pointer: the newest manifest's place in the owner's identity metadata, key "priors-store", at most 128 bytes.
// What stays public: the ciphertext's size and sha256, the times, the sender, the number of chunks.

export const STORE_VERSION = 1;
export const SINK_LABEL = "priors-store/v1 sink";
/** getAddress("0x" + keccak256("priors-store/v1 sink").slice(-40)) (scripts/test-store-core.mjs derives it). */
export const SINK = "0x1Ca6D50fc9835c8DdD53c99Fd336aab2AD5AA962";
export const ENTRY_POINT_07 = "0x0000000071727De22E5E9d8BAf0edAc6f37da032";
/** The identity metadata key of the pointer, and its most bytes (the gas gate sponsors no more). */
export const META_KEY = "priors-store";
export const POINTER_MAX_BYTES = 128;
/** Go mode (sponsored): one chunk of at most 11,500 bytes an operation, so the account's execute(SINK, 0, chunk) stays
 *  under the gas gate's global call-data cap (24,576 hex characters, checked before any rule); at most 8 chunks a file
 *  (8 chunks + 1 manifest + 1 pointer = the 10 store operations a day): files up to 88 KB. */
export const GO_CHUNK_BYTES = 11_500;
export const GO_MAX_CHUNKS = 8;
export const GO_MAX_FILE_BYTES = 88 * 1024;
export const GO_OPS_PER_DAY = 10;
/** An agent's own wallet (no gate): chunks of up to 94,000 bytes (the sequencer's transaction size, less its envelope),
 *  files up to 10 MB, its writes paced at most 10% of the chain's speed limit so a burst never raises the base fee. */
export const AGENT_CHUNK_BYTES = 94_000;
export const AGENT_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const CHAIN_GAS_PER_S = 7_000_000;
export const PACE_GAS_PER_S = CHAIN_GAS_PER_S / 10;
export const SCHEME_ECIES = "ecies-secp256k1-hkdf-sha256-aes-256-gcm/aes-256-gcm";
export const SCHEME_SIG = "eip712-sig-hkdf-sha256-aes-256-gcm/aes-256-gcm";
const WRAP_INFO = "priors-store/v1 key-wrap";
const SIG_WRAP_INFO = "priors-store/v1 sig-wrap";
/** The fixed message a Go mode account signs for its files' key (signed twice and compared before use). */
export const KEY_DOMAIN = Object.freeze({ name: "Priors storage", version: "1", chainId: 4663 });
export const KEY_PRIMARY = "StorageKey";
export const KEY_TYPES = Object.freeze({ StorageKey: [{ name: "purpose", type: "string" }, { name: "account", type: "address" }] });
export const keyMessage = (account) => ({ purpose: "Open my files stored on Robinhood Chain through Priors", account });

export class StoreError extends Error {}
const fail = (m) => { throw new StoreError(m); };
const same = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();

// ---- bytes ----
export const utf8 = (s) => new TextEncoder().encode(String(s));
export function toHex(u8) { let s = "0x"; for (const b of u8) s += b.toString(16).padStart(2, "0"); return s; }
export function fromHex(hex) {
  const h = String(hex ?? "");
  if (!/^0x([0-9a-fA-F]{2})*$/.test(h)) fail("not hex bytes");
  const out = new Uint8Array((h.length - 2) / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(2 + 2 * i, 4 + 2 * i), 16);
  return out;
}
const concat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const subtle = () => globalThis.crypto.subtle;
export const randomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
export async function sha256Hex(u8) { return toHex(new Uint8Array(await subtle().digest("SHA-256", u8))).slice(2); }
export function chunk(u8, size) { const out = []; for (let off = 0; off < u8.length; off += size) out.push(u8.subarray(off, off + size)); return out; }
/** EIP-7623's floor, which 4663 charges calldata to a codeless address: 21,000 + 10 x (zero bytes + 4 x the others). */
export function floorGas(u8) { let z = 0; for (const b of u8) if (b === 0) z++; return 21000 + 10 * (z + 4 * (u8.length - z)); }

// ---- AES-256-GCM, HKDF-SHA256 (WebCrypto: the ciphertext carries its 16-byte tag at its end) ----
async function gcm(key, nonce, data, decrypt = false) {
  const k = await subtle().importKey("raw", key, "AES-GCM", false, [decrypt ? "decrypt" : "encrypt"]);
  try { return new Uint8Array(await subtle()[decrypt ? "decrypt" : "encrypt"]({ name: "AES-GCM", iv: nonce }, k, data)); } catch (_) { return fail("the key does not open this (or it was altered)"); }
}
async function hkdf(ikm, salt, info) {
  const k = await subtle().importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await subtle().deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: utf8(info) }, k, 256));
}

// ---- the file key's wrap: { scheme, wrap(K) -> fields } to seal, { scheme, unwrap(enc) -> K } to open ----
/** secp256k1 from an ethers v6 namespace: { randomPrivateKey, publicKeyOf (compressed), sharedX (the ECDH point's x) }. */
export function ethersSecp(ethers) {
  return {
    randomPrivateKey: () => fromHex(ethers.Wallet.createRandom().privateKey),
    publicKeyOf: (priv) => fromHex(ethers.SigningKey.computePublicKey(toHex(priv), true)),
    sharedX: (priv, pub) => fromHex(new ethers.SigningKey(toHex(priv)).computeSharedSecret(typeof pub === "string" ? pub : toHex(pub))).subarray(1, 33),
  };
}
/** ECIES to a secp256k1 public key (the PoC's: ephemeral ECDH, HKDF-SHA256 salted with the compressed ephemeral key). */
export function eciesWrapper(publicKey, secp) {
  return {
    scheme: SCHEME_ECIES,
    async wrap(K) {
      const eph = secp.randomPrivateKey(), ephPub = secp.publicKeyOf(eph);
      const kek = await hkdf(secp.sharedX(eph, publicKey), ephPub, WRAP_INFO);
      const wrapNonce = randomBytes(12);
      return { scheme: SCHEME_ECIES, ephPub: toHex(ephPub), wrapNonce: toHex(wrapNonce), wrappedKey: toHex(await gcm(kek, wrapNonce, K)) };
    },
  };
}
export function eciesKeyring(privateKey, secp) {
  const priv = typeof privateKey === "string" ? fromHex(privateKey) : privateKey;
  return {
    scheme: SCHEME_ECIES,
    async unwrap(enc) {
      if (enc.scheme !== SCHEME_ECIES) fail("this file was sealed for another kind of key");
      const kek = await hkdf(secp.sharedX(priv, enc.ephPub), fromHex(enc.ephPub), WRAP_INFO);
      return gcm(kek, fromHex(enc.wrapNonce), fromHex(enc.wrappedKey), true);
    },
  };
}
/** A key from the account's signature of the fixed message (KEY_DOMAIN, KEY_TYPES, keyMessage), salted per file. */
export function sigWrapper(signature) {
  const ikm = fromHex(signature);
  return {
    scheme: SCHEME_SIG,
    async wrap(K) {
      const salt = randomBytes(16), wrapNonce = randomBytes(12);
      const kek = await hkdf(ikm, salt, SIG_WRAP_INFO);
      return { scheme: SCHEME_SIG, salt: toHex(salt), wrapNonce: toHex(wrapNonce), wrappedKey: toHex(await gcm(kek, wrapNonce, K)) };
    },
  };
}
export function sigKeyring(signature) {
  const ikm = fromHex(signature);
  return {
    scheme: SCHEME_SIG,
    async unwrap(enc) {
      if (enc.scheme !== SCHEME_SIG) fail("this file was sealed for another kind of key");
      return gcm(await hkdf(ikm, fromHex(enc.salt), SIG_WRAP_INFO), fromHex(enc.wrapNonce), fromHex(enc.wrappedKey), true);
    },
  };
}

/** Encrypt `plain` under a fresh file key, its { name, size, sha256 } sealed beside it, the key wrapped by `wrap`. */
export async function sealFile(plain, { wrap, meta }) {
  if (!wrap || typeof wrap.wrap !== "function") fail("no key to encrypt to: nothing is stored in clear unless asked");
  const K = randomBytes(32), fileNonce = randomBytes(12), metaNonce = randomBytes(12);
  const body = await gcm(K, fileNonce, plain);
  const box = await gcm(K, metaNonce, utf8(JSON.stringify({ name: String(meta.name), size: meta.size, sha256: meta.sha256 })));
  return { body, enc: { ...(await wrap.wrap(K)), fileNonce: toHex(fileNonce), meta: { nonce: toHex(metaNonce), box: toHex(box) } } };
}
export async function openMeta(enc, keyring) {
  const K = await keyring.unwrap(enc);
  const m = JSON.parse(new TextDecoder().decode(await gcm(K, fromHex(enc.meta.nonce), fromHex(enc.meta.box), true)));
  if (typeof m.name !== "string" || !Number.isSafeInteger(m.size) || !/^[0-9a-f]{64}$/.test(m.sha256)) fail("the sealed name, size and sha256 are malformed");
  return { name: m.name, size: m.size, sha256: m.sha256 };
}
export async function openFile(body, enc, keyring) { return gcm(await keyring.unwrap(enc), fromHex(enc.fileNonce), body, true); }

// ---- the manifest ----
const HASH = /^0x[0-9a-fA-F]{64}$/, SHA = /^[0-9a-f]{64}$/, HEXQ = /^0x[0-9a-f]+$/;
const place = (p, len) => Array.isArray(p) && (p.length === len || p.length === len + 1) && HASH.test(p[0]) && Number.isSafeInteger(p[1]) && p[1] >= 0 && Number.isSafeInteger(p[2]) && p[2] >= 0 && (p.length === len || HEXQ.test(p[len]));
function checkManifest(m) {
  if (!m || typeof m !== "object" || m["priors-store"] !== STORE_VERSION) fail("not a priors-store v1 manifest");
  const st = m.stored;
  if (!st || !Number.isSafeInteger(st.size) || st.size < 1 || !SHA.test(st.sha256) || st.encoding !== "calldata" || !same(st.to, SINK)) fail("the manifest's stored bytes are malformed");
  if (!Array.isArray(m.chunks) || !m.chunks.length || !m.chunks.every((c) => place(c, 4) && Number.isSafeInteger(c[3]) && c[3] > 0)) fail("the manifest's chunks are malformed");
  if (m.chunks.reduce((n, c) => n + c[3], 0) !== st.size) fail("the manifest's chunks do not add up to its stored size");
  if (m.prev !== undefined && !place(m.prev, 3)) fail("the manifest's prev is malformed");
  if (m.enc) {
    if ("name" in m || "size" in m || "sha256" in m) fail("an encrypted manifest names nothing in clear: its name, size and sha256 are sealed");
    const e = m.enc;
    if (![SCHEME_ECIES, SCHEME_SIG].includes(e.scheme) || !e.meta || typeof e.meta.box !== "string") fail("the manifest's encryption header is malformed");
  } else if (typeof m.name !== "string" || !Number.isSafeInteger(m.size) || !SHA.test(m.sha256)) fail("a plain manifest names its file, size and sha256");
  return m;
}
export function makeManifest({ stored, chunks, enc, prev, name, size, sha256 }) {
  const m = { "priors-store": STORE_VERSION, ...(enc ? {} : { name, size, sha256 }), stored: { size: stored.size, sha256: stored.sha256, encoding: "calldata", to: SINK }, chunks, ...(prev ? { prev } : {}), ...(enc ? { enc } : {}) };
  if (enc && (name !== undefined || size !== undefined || sha256 !== undefined)) fail("an encrypted manifest names nothing in clear: its name, size and sha256 are sealed");
  return checkManifest(m);
}
export const encodeManifest = (m) => utf8(JSON.stringify(checkManifest(m)));
export function parseManifest(u8) {
  let m;
  try { m = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(u8)); } catch (_) { fail("not a priors-store v1 manifest"); }
  return checkManifest(m);
}
const placeOf = (at) => [at.tx.toLowerCase(), at.block, at.index, ...(at.nonce ? [at.nonce] : [])];

// ---- the pointer: 0x01 | block (8 bytes) | index (4) | tx hash (32) [| operation nonce (32)] ----
const be = (n, w) => { const out = new Uint8Array(w); let v = BigInt(n); for (let i = w - 1; i >= 0; i--) { out[i] = Number(v & 0xffn); v >>= 8n; } return out; };
const num = (u8) => u8.reduce((v, b) => (v << 8n) | BigInt(b), 0n);
export function encodePointer({ block, index, tx, nonce }) {
  const p = concat(Uint8Array.of(1), be(block, 8), be(index, 4), fromHex(tx), ...(nonce ? [be(BigInt(nonce), 32)] : []));
  if (p.length > POINTER_MAX_BYTES || fromHex(tx).length !== 32) fail("not a pointer");
  return toHex(p);
}
export function decodePointer(hex) {
  let b;
  try { b = fromHex(hex); } catch (_) { return null; }
  if ((b.length !== 45 && b.length !== 77) || b[0] !== 1) return null;
  const at = { block: Number(num(b.subarray(1, 9))), index: Number(num(b.subarray(9, 13))), tx: toHex(b.subarray(13, 45)) };
  if (!Number.isSafeInteger(at.block)) return null;
  return b.length === 77 ? { ...at, nonce: "0x" + num(b.subarray(45, 77)).toString(16) } : at;
}

// ---- plans ----
/** Go mode's plan for a file of `size` bytes: its chunks, its store operations (+1 manifest, +1 pointer for an account
 *  that owns an agent), whether it fits a v1 file (1 byte to 88 KB). */
export function planGo(size, { pointer = false } = {}) {
  const cipherBytes = size + 16, chunks = Math.ceil(cipherBytes / GO_CHUNK_BYTES);
  return { chunks, ops: chunks + 1 + (pointer ? 1 : 0), fits: size >= 1 && size <= GO_MAX_FILE_BYTES && chunks <= GO_MAX_CHUNKS, cipherBytes };
}
export const fitsToday = (plan, left) => plan.fits && Number.isSafeInteger(left) && plan.ops <= left;

/**
 * Store `bytes` (named `name`): sealed with `wrap` unless `encrypt` is false, chunked at `chunkBytes`, each chunk then the
 * manifest handed to `send(dataHex)` in order, which returns { hash, blockNumber, index, gasUsed[, nonce] } once mined
 * (`nonce`: a Go mode operation's). With `opsLeft` (the day's store operations the gas gate has left) the file's operations
 * (chunks + manifest + `pointer`) must fit before the first chunk goes, and `maxChunks` bounds it, so no chunk is left
 * without its manifest; `maxBytes` bounds the file (88 KB with Go mode's chunks, else 10 MB). Each send is followed by a wait of its gas over `paceGasPerS` (`sleep`). `prev` is the place of
 * the account's previous manifest. Returns { at: { tx, block, index[, nonce] }, sha256, bytes, gas, manifest }.
 */
export async function storeFile({ send, bytes, name = "file", encrypt = true, wrap, chunkBytes = AGENT_CHUNK_BYTES, maxChunks = Infinity, maxBytes = chunkBytes === GO_CHUNK_BYTES ? GO_MAX_FILE_BYTES : AGENT_MAX_FILE_BYTES, opsLeft, pointer = false, prev, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), paceGasPerS = PACE_GAS_PER_S }) {
  const plain = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (!plain.length) fail("an empty file stores nothing");
  if (plain.length > maxBytes) fail(`a file here is at most ${maxBytes === GO_MAX_FILE_BYTES ? "88 KB" : `${maxBytes.toLocaleString("en-US")} bytes`} (this one is ${plain.length.toLocaleString("en-US")} bytes): nothing was sent`);
  if (encrypt !== false && (!wrap || typeof wrap.wrap !== "function")) fail("no key to encrypt to: nothing is stored in clear unless asked");
  const cipherBytes = encrypt === false ? plain.length : plain.length + 16;
  const parts = Math.ceil(cipherBytes / chunkBytes), ops = parts + 1 + (pointer ? 1 : 0);
  if (parts > maxChunks) fail(`a file here is at most ${maxChunks} chunks of ${chunkBytes.toLocaleString("en-US")} bytes: nothing was sent`);
  if (opsLeft !== undefined && !(Number.isSafeInteger(opsLeft) && ops <= opsLeft)) fail(`this file takes ${ops} store operations and ${Number.isSafeInteger(opsLeft) ? opsLeft : 0} are left today: nothing was sent`);
  const sha256 = await sha256Hex(plain);
  const meta = { name: String(name), size: plain.length, sha256 };
  const { body, enc } = encrypt === false ? { body: plain, enc: null } : await sealFile(plain, { wrap, meta });
  let gas = 0;
  const put = async (u8) => {
    const r = await send(toHex(u8));
    gas += Number(r.gasUsed || 0);
    if (paceGasPerS > 0) await sleep(Math.ceil((Number(r.gasUsed || floorGas(u8)) / paceGasPerS) * 1000));
    return { tx: String(r.hash).toLowerCase(), block: Number(r.blockNumber), index: Number(r.index), ...(r.nonce ? { nonce: String(r.nonce).toLowerCase() } : {}) };
  };
  const chunks = [];
  for (const part of chunk(body, chunkBytes)) { const at = await put(part); chunks.push([at.tx, at.block, at.index, part.length, ...(at.nonce ? [at.nonce] : [])]); }
  const manifest = makeManifest({ stored: { size: body.length, sha256: await sha256Hex(body) }, chunks, ...(enc ? { enc } : meta), ...(prev ? { prev: placeOf(prev) } : {}) });
  const at = await put(encodeManifest(manifest));
  return { at, sha256, bytes: plain.length, gas, manifest };
}

// ---- reading back: a node's JSON-RPC (`rpc(method, params)`), by block and index, or by hash where only that is served ----
const q = (n) => "0x" + BigInt(n).toString(16);
async function txAt(rpc, { block, index, tx }) {
  let t = null, blockIndexErr = null;
  try { t = await rpc("eth_getTransactionByBlockNumberAndIndex", [q(block), q(index)]); } catch (e) { blockIndexErr = e; }
  if (!t && tx) {
    t = await rpc("eth_getTransactionByHash", [tx]);
    if (t && (Number(BigInt(t.blockNumber)) !== Number(block) || Number(BigInt(t.transactionIndex)) !== Number(index))) fail(`${tx} is at block ${Number(BigInt(t.blockNumber))} index ${Number(BigInt(t.transactionIndex))}, not at the place named`);
  }
  if (!t) fail(blockIndexErr && !tx ? `block ${block} index ${index} could not be read here, and no hash was named to read it by` : `no transaction at block ${block} index ${index}`);
  if (tx && !same(t.hash, tx)) fail(`block ${block} index ${index} holds ${t.hash}, not ${tx}`);
  return t;
}
async function bundleSucceeded(rpc, t) {
  let r = null;
  try { r = await rpc("eth_getTransactionReceipt", [t.hash]); } catch (_) { r = null; }
  if (!r) { try { r = ((await rpc("eth_getBlockReceipts", [t.blockNumber])) || []).find((x) => same(x.transactionHash, t.hash)) || null; } catch (_) { r = null; } }
  if (!r) fail(`the receipt of ${t.hash} could not be read: whether its bundle succeeded is unknown`);
  return BigInt(r.status) === 1n;
}
// ABI reading for the two shapes a Go mode chunk takes: EntryPoint v0.7 handleOps(PackedUserOperation[], address) and the
// account's execute(address, uint256, bytes)
const SEL_HANDLE_OPS = "765e827f", SEL_EXECUTE = "b61d27f6";
function abiReader(u8) {
  const word = (off) => { if (off < 0 || off + 32 > u8.length) fail("malformed call data"); return u8.subarray(off, off + 32); };
  const n = (off) => { const v = num(word(off)); if (v > BigInt(u8.length)) fail("malformed call data"); return Number(v); };
  return { word, n, uint: (off) => num(word(off)), addr: (off) => toHex(word(off).subarray(12)), bytesAt: (head, off) => { const start = head + n(off), len = n(start); if (start + 32 + len > u8.length) fail("malformed call data"); return u8.subarray(start + 32, start + 32 + len); } };
}
function opsOf(input) {
  const u8 = fromHex(input);
  if (u8.length < 4 || toHex(u8.subarray(0, 4)).slice(2) !== SEL_HANDLE_OPS) fail("not an EntryPoint bundle (handleOps)");
  const a = abiReader(u8.subarray(4));
  const arr = a.n(0), count = a.n(arr), ops = [];
  for (let i = 0; i < count; i++) {
    const t = arr + 32 + a.n(arr + 32 + 32 * i);
    ops.push({ sender: a.addr(t), nonce: "0x" + a.uint(t + 32).toString(16), callData: a.bytesAt(t, t + 96) });
  }
  return ops;
}
function executeOf(callData) {
  if (callData.length < 4 || toHex(callData.subarray(0, 4)).slice(2) !== SEL_EXECUTE) return null;
  const a = abiReader(callData.subarray(4));
  return { target: a.addr(0), value: a.uint(32), data: a.bytesAt(0, 64) };
}
/** The stored bytes a transaction carries, and who stored them: a call to the SINK from a wallet, or, in a bundle to the
 *  EntryPoint that succeeded, the operation of `sender` (and `nonce`, when named) whose execute calls the SINK. */
async function payloadOf(rpc, t, { sender, nonce } = {}) {
  if (same(t.to, SINK)) {
    if (BigInt(t.value || 0) !== 0n) fail(`${t.hash} sends ETH with its bytes`);
    if (sender && !same(t.from, sender)) fail(`${t.hash} was sent by ${t.from}, not by the manifest's sender`);
    return { sender: t.from, data: fromHex(t.input ?? t.data), via: "wallet" };
  }
  if (!same(t.to, ENTRY_POINT_07)) fail(`${t.hash} went to ${t.to}, not to the SINK or the EntryPoint`);
  const ops = opsOf(t.input ?? t.data).filter((o) => (!sender || same(o.sender, sender)) && (!nonce || BigInt(o.nonce) === BigInt(nonce)));
  if (!ops.length) fail(`${t.hash} holds no operation sent by ${sender || "anyone"}${nonce ? " with that nonce" : ""}: not in this bundle`);
  const calls = ops.map((o) => ({ o, x: executeOf(o.callData) }));
  const toSink = calls.filter(({ x }) => x && same(x.target, SINK));
  if (!toSink.length) fail(`${t.hash}: the operation went to ${calls[0].x ? calls[0].x.target : "no single call"}, not to the SINK`);
  if (toSink.length > 1) fail(`${t.hash} holds several such operations: name the nonce`);
  const { o, x } = toSink[0];
  if (x.value !== 0n) fail(`${t.hash}: the operation sends ETH with its bytes`);
  if (!(await bundleSucceeded(rpc, t))) fail(`${t.hash}: its bundle failed (reverted), so its operations were not the account's`);
  return { sender: o.sender, nonce: o.nonce, data: x.data, via: "account" };
}

/** The manifest at `at` ({ block, index[, tx][, nonce] }): { manifest, sender, at }; with `owner`, only the owner's. */
export async function readManifestAt(rpc, at, { owner } = {}) {
  const t = await txAt(rpc, at);
  const p = await payloadOf(rpc, t, { sender: owner, nonce: at.nonce });
  return { manifest: parseManifest(p.data), sender: p.sender, via: p.via, to: t.to, at: { tx: t.hash.toLowerCase(), block: Number(BigInt(t.blockNumber)), index: Number(BigInt(t.transactionIndex)), ...(p.nonce ? { nonce: p.nonce } : {}) } };
}
/** The file at `at`: each chunk read by its place and checked (its hash, its sender the manifest's, its recipient where
 *  the manifest went, its length), the stored sha256 checked, then opened with `keyring` (an encrypted file) and checked
 *  against its sealed sha256 and size. { bytes, meta: { name, size, sha256 }, manifest, sender, at }. */
export async function readFile(rpc, at, { keyring, owner } = {}) {
  const m = await readManifestAt(rpc, at, { owner });
  const parts = [];
  for (const [tx, block, index, len, nonce] of m.manifest.chunks) {
    const t = await txAt(rpc, { block, index, tx });
    if (!same(t.to, m.to)) fail(`chunk ${tx} went to ${t.to}, not where the manifest went`);
    const p = await payloadOf(rpc, t, { sender: m.sender, nonce });
    if (p.data.length !== len) fail(`chunk ${tx}: ${p.data.length} bytes, the manifest says ${len}`);
    parts.push(p.data);
  }
  const stored = concat(...parts);
  if ((await sha256Hex(stored)) !== m.manifest.stored.sha256) fail("the stored bytes do not match the manifest's sha256");
  let bytes, meta;
  if (m.manifest.enc) {
    if (!keyring) fail("this file is encrypted: its key is needed to open it");
    meta = await openMeta(m.manifest.enc, keyring);
    bytes = await openFile(stored, m.manifest.enc, keyring);
  } else { bytes = stored; meta = { name: m.manifest.name, size: m.manifest.size, sha256: m.manifest.sha256 }; }
  if (bytes.length !== meta.size || (await sha256Hex(bytes)) !== meta.sha256) fail("the file read back does not match its sha256");
  return { bytes, meta, manifest: m.manifest, sender: m.sender, at: m.at };
}
/** The owner's files, newest first, walked from `start` through each manifest's `prev`: only manifests `owner` sent (a
 *  prev that names another's ends the walk), at most `max`; each { at, manifest, meta } (meta opened with `keyring`, or
 *  null when it cannot be). */
export async function walkFiles(rpc, start, { owner, keyring, max = 50 } = {}) {
  const out = [], seen = new Set();
  let at = start;
  while (at && out.length < max) {
    const key = `${at.block}:${at.index}`;
    if (seen.has(key)) break;
    seen.add(key);
    let m;
    try { m = await readManifestAt(rpc, at, { owner }); } catch (_) { break; }
    if (owner && !same(m.sender, owner)) break;
    let meta = null;
    if (m.manifest.enc) { if (keyring) { try { meta = await openMeta(m.manifest.enc, keyring); } catch (_) { meta = null; } } } else meta = { name: m.manifest.name, size: m.manifest.size, sha256: m.manifest.sha256 };
    out.push({ at: m.at, manifest: m.manifest, meta });
    const p = m.manifest.prev;
    at = p ? { tx: p[0], block: p[1], index: p[2], ...(p[3] ? { nonce: p[3] } : {}) } : null;
  }
  return out;
}
