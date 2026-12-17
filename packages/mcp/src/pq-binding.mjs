// ERC-8373 ("Post-Quantum Anchored Key-Binding", Draft; ethereum/ERCs master, read 2026-12-03 at 0bbdf3ccd3) for Priors'
// signing addresses (docs/ATTESTATION-v2.md, "ERC-8373 companions"; ops/pq-binding-runbook.md).
//
//   - a binding statement: a JSON object naming a classical address (secp256k1_pubkey) and an SLH-DSA public key
//     (FIPS 205), identified by its content-address sha256(JCS(statement)) (RFC 8785);
//   - its anchor: a transaction from that address to PqBindingAnchor.anchor(statement) (src/PqBindingAnchor.sol), whose
//     block time is the anchor time (the classical proof of possession is the transaction itself);
//   - the genesis possession: an SLH-DSA signature, pure mode, empty context, over the 32 raw bytes of the
//     content-address (ERC-8373 "Signature verification", direct route);
//   - a companion: a detached SLH-DSA signature over a Score note's existing 32-byte content-address, its feedbackHash
//     (keccak256 of the note's file), never a field inside the note (ERC-8373 "Companion signatures");
//   - the cutoff rule, for one binding: what a reader that sets a cutoff admits.
//
// Pure (no node:crypto, no network): the attester's Worker, the ceremony, the reader and the tests import it. Signing
// and verifying are the caller's (sdk/pq-slh-node.mjs in Node: OpenSSL 3.5's SLH-DSA; sdk/pq-slh-noble.mjs in the
// attester's Worker: @noble/post-quantum's); `verify` is passed in.
import { ethers } from "ethers";
import { REPUTATION_REGISTRY, CHAIN_ID } from "./attestation.mjs";

/** The parameter set Priors uses (ops/pq-binding-runbook.md, "The scheme"): FIPS 205, SHA2, category 1, fast. */
export const ALGORITHM = "SLH-DSA-SHA2-128f";
/** The consumer profile this code enforces; a statement's own `profile` member is never read (ERC-8373). */
export const PROFILE = "pq_key_binding.v1";
/** The namespace Priors writes in `schema` (implementation-namespaced, opaque to enforcement). */
export const STATEMENT_SCHEMA = "priors.pq_key_binding.v1";
/** ERC-8373's admission bounds: 2 x 2592 + 1024 bytes, member names of 64 escaped bytes. */
export const MAX_STATEMENT_BYTES = 6208;
export const MAX_NAME_BYTES = 64;

/** Public-key lengths in bytes (FIPS 204, FIPS 205): ERC-8373's member formats. */
export const PUBLIC_KEY_BYTES = Object.freeze((() => {
  const out = { "ML-DSA-44": 1312, "ML-DSA-65": 1952, "ML-DSA-87": 2592 };
  for (const h of ["SHA2", "SHAKE"]) for (const [n, size] of [["128", 32], ["192", 48], ["256", 64]]) for (const v of ["s", "f"]) out[`SLH-DSA-${h}-${n}${v}`] = size;
  return out;
})());
/** The last arc of each SLH-DSA parameter set's OID, 2.16.840.1.101.3.4.3.<arc> (NIST CSOR; RFC 9909). */
export const SLH_OID = Object.freeze({
  "SLH-DSA-SHA2-128s": 20, "SLH-DSA-SHA2-128f": 21, "SLH-DSA-SHA2-192s": 22, "SLH-DSA-SHA2-192f": 23, "SLH-DSA-SHA2-256s": 24, "SLH-DSA-SHA2-256f": 25,
  "SLH-DSA-SHAKE-128s": 26, "SLH-DSA-SHAKE-128f": 27, "SLH-DSA-SHAKE-192s": 28, "SLH-DSA-SHAKE-192f": 29, "SLH-DSA-SHAKE-256s": 30, "SLH-DSA-SHAKE-256f": 31,
});

/** The anchor: PqBindingAnchor (src/PqBindingAnchor.sol) at its CREATE2 address through the deterministic deployer,
 *  salt 0, initcode in ops/pq-binding/anchor-contract.json. Not deployed on 4663 as of 2026-12-03. */
export const ANCHOR_ADDRESS = "0x02Ed6acadB906D45b163Ffdcac2439EE20428b65";
/** A block before the anchor's deploy (no code at ANCHOR_ADDRESS there, read 2026-12-03): its logs come after it. */
export const ANCHOR_FROM_BLOCK = 129388489;
/** Arachnid's deterministic deployment proxy, on Robinhood Chain (69 bytes of code, read 2026-12-03). */
export const CREATE2_DEPLOYER = "0x4e59b44847b379578588920cA78FbF26c0B4956C";
/** The main deployer: it signs no P2 transaction (the owner's rule). */
export const MAIN_DEPLOYER = "0x140e38e4eD308e534fBb2Ee3EF057A51b98d5932";
export const ANCHOR_ABI = [
  "function anchor(bytes statement) returns (bytes32 contentAddress)",
  "event Anchored(address indexed account, bytes32 indexed contentAddress, bytes statement)",
  "event Recorded(bytes32 indexed digest, address indexed committer)",
];
const ANCHOR = new ethers.Interface(ANCHOR_ABI);
/** Anchored(address,bytes32,bytes)'s topic. */
export const ANCHORED_TOPIC = ANCHOR.getEvent("Anchored").topicHash;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isInt = (v) => typeof v === "number" && Number.isInteger(v);
const utf8 = (s) => ethers.toUtf8Bytes(s);

/** RFC 8785 for the shapes ERC-8373's profile admits: objects (members sorted by UTF-16 code units), strings, integers
 *  within +-(2^53 - 1). Throws on anything else (booleans, null, arrays, non-integers): this profile admits none. */
export function jcs(v) {
  if (typeof v === "string") return JSON.stringify(v);
  if (isInt(v)) { if (!Number.isSafeInteger(v)) throw new Error("not canonical: an integer beyond 2^53 - 1"); return JSON.stringify(v); }
  if (isObj(v)) return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + jcs(v[k])).join(",") + "}";
  throw new Error("unsupported shape");
}

/** The content-address of a statement (an object, or its exact JCS text): sha256 of the UTF-8 bytes, 64 lowercase hex. */
export function contentAddress(statement) {
  const text = typeof statement === "string" ? statement : jcs(statement);
  return ethers.sha256(utf8(text)).slice(2);
}

/** A binding statement for `address` and SLH-DSA public key `pqPubkey` (hex). The address is written as given: its
 *  letter case is part of the hashed bytes (the ceremony writes ERC-55). */
export function bindingStatement({ address, pqPubkey, algorithm = ALGORITHM, boundAt }) {
  const s = { schema: STATEMENT_SCHEMA, secp256k1_pubkey: String(address), pq_pubkey: String(pqPubkey).toLowerCase(), algorithm };
  if (boundAt != null) s.bound_at = Number(boundAt);
  return s;
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/, XONLY = /^[0-9a-f]{64}$/, LOWHEX = /^(?:[0-9a-f]{2})+$/, DIGEST = /^[0-9a-f]{64}$/;
/** ERC-8373's member formats (pq-key-binding-v1.member-format-vectors.json): "admit" or "reject:malformed_member:<m>". */
export function memberFormat(st) {
  const bad = (m) => `reject:malformed_member:${m}`;
  const kind = Object.prototype.hasOwnProperty.call(st, "revokes_content_address") ? "revocation" : "binding";
  const required = kind === "revocation" ? ["secp256k1_pubkey", "revokes_content_address"] : ["secp256k1_pubkey", "pq_pubkey", "algorithm"];
  for (const m of required) if (!Object.prototype.hasOwnProperty.call(st, m)) return bad(m);
  const k = st.secp256k1_pubkey;
  if (!(typeof k === "string" && (ADDRESS.test(k) || XONLY.test(k)))) return bad("secp256k1_pubkey");
  if (kind === "binding") {
    if (!Object.prototype.hasOwnProperty.call(PUBLIC_KEY_BYTES, st.algorithm)) return bad("algorithm");
    const p = st.pq_pubkey;
    if (!(typeof p === "string" && LOWHEX.test(p) && p.length === 2 * PUBLIC_KEY_BYTES[st.algorithm])) return bad("pq_pubkey");
  }
  for (const m of ["bound_at", "activated_at"]) if (m in st && !isInt(st[m])) return bad(m);
  if ("rotation_index" in st && !(isInt(st.rotation_index) && st.rotation_index >= 0)) return bad("rotation_index");
  for (const m of ["predecessor_content_address", "revokes_content_address"]) if (m in st && !(typeof st[m] === "string" && DIGEST.test(st[m]))) return bad(m);
  return "admit";
}

/** The profile's shapes: an object whose members are strings, integers, or objects of strings and integers (an
 *  integer past 2^53 - 1 is the profile's shape but not canonical: numbersOk). */
function shapeOk(v, depth = 0) {
  if (!isObj(v)) return false;
  for (const x of Object.values(v)) {
    if (typeof x === "string" || (typeof x === "number" && Number.isInteger(x))) continue;
    if (depth === 0 && isObj(x) && shapeOk(x, 1)) continue;
    return false;
  }
  return true;
}
const numbersOk = (v) => Object.values(v).every((x) => (typeof x === "number" ? Number.isSafeInteger(x) : isObj(x) ? numbersOk(x) : true));
const namesOk = (v) => Object.keys(v).every((k) => utf8(JSON.stringify(k).slice(1, -1)).length <= MAX_NAME_BYTES && (!isObj(v[k]) || namesOk(v[k])));

/**
 * ERC-8373's admission, in its order, then the member formats: { ok, kind ("binding" | "revocation"), statement,
 * reason } where reason is "too large", "unsupported shape", "not canonical", "member name too long", or a member
 * format's "reject:malformed_member:<m>". `input`: the statement's raw text (its bytes are what is checked), or an
 * object (checked as its JCS text, so only shape, names and formats can fail).
 */
export function checkStatement(input) {
  let text = typeof input === "string" ? input : null, st = null;
  if (text == null) { try { text = jcs(input); } catch (e) { return { ok: false, kind: null, statement: null, reason: /canonical/.test(e.message) ? "not canonical" : "unsupported shape" }; } }
  if (utf8(text).length > MAX_STATEMENT_BYTES) return { ok: false, kind: null, statement: null, reason: "too large" };
  try { st = JSON.parse(text); } catch (_) { return { ok: false, kind: null, statement: null, reason: "unsupported shape" }; }
  if (!shapeOk(st)) return { ok: false, kind: null, statement: null, reason: "unsupported shape" };
  if (!numbersOk(st)) return { ok: false, kind: null, statement: null, reason: "not canonical" };
  let canon;
  try { canon = jcs(st); } catch (_) { return { ok: false, kind: null, statement: null, reason: "not canonical" }; }
  if (canon !== text) return { ok: false, kind: null, statement: null, reason: "not canonical" };
  if (!namesOk(st)) return { ok: false, kind: null, statement: null, reason: "member name too long" };
  const f = memberFormat(st);
  if (f !== "admit") return { ok: false, kind: null, statement: st, reason: f };
  return { ok: true, kind: Object.prototype.hasOwnProperty.call(st, "revokes_content_address") ? "revocation" : "binding", statement: st, reason: null };
}

/** The 20 bytes of a statement's classical address, lower case, or null (an x-only key names no EVM address). */
export const addressOf = (st) => (st && typeof st.secp256k1_pubkey === "string" && ADDRESS.test(st.secp256k1_pubkey) ? st.secp256k1_pubkey.toLowerCase() : null);

// ---- keys: the PKCS#8 and SPKI forms OpenSSL 3.5 writes (RFC 9909: the raw key in one OCTET/BIT STRING) ----
const oidBytes = (alg) => [0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x03, SLH_OID[alg]];
const derLen = (n) => (n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : [0x82, n >> 8, n & 0xff]);
/** The DER bytes before the raw key: PKCS#8 (version 0, the algorithm, an OCTET STRING of the 4n-byte key) and SPKI
 *  (the algorithm, a BIT STRING of the 2n-byte key). */
export function pkcs8Prefix(alg) {
  const sk = 2 * PUBLIC_KEY_BYTES[alg], octet = [0x04, ...derLen(sk)];
  return Uint8Array.from([0x30, ...derLen(3 + 13 + octet.length + sk), 0x02, 0x01, 0x00, 0x30, 0x0b, ...oidBytes(alg), ...octet]);
}
export function spkiPrefix(alg) {
  const pk = PUBLIC_KEY_BYTES[alg], bits = [0x03, ...derLen(pk + 1), 0x00];
  return Uint8Array.from([0x30, ...derLen(13 + bits.length + pk), 0x30, 0x0b, ...oidBytes(alg), ...bits]);
}
const derOf = (pemOrDer) => {
  if (pemOrDer instanceof Uint8Array) return pemOrDer;
  const s = String(pemOrDer || "");
  // "[ ]" is the space: the pattern written so that check-public.sh's PEM rule does not read it as a key
  const m = /-----BEGIN PRIVATE[ ]KEY-----([\s\S]*?)-----END PRIVATE[ ]KEY-----/.exec(s);
  if (!m) return null;
  try { return ethers.decodeBase64(m[1].replace(/\s+/g, "")); } catch (_) { return null; }
};
/** The raw SLH-DSA secret key (4n bytes: SK.seed, SK.prf, PK.seed, PK.root) of a PKCS#8 key of `alg` (PEM or DER);
 *  throws for anything else. */
export function pkcs8SecretKey(pemOrDer, alg) {
  if (!Object.prototype.hasOwnProperty.call(SLH_OID, alg)) throw new Error(`${alg} is not an SLH-DSA parameter set`);
  const der = derOf(pemOrDer), pre = pkcs8Prefix(alg);
  const ok = der && der.length === pre.length + 2 * PUBLIC_KEY_BYTES[alg] && pre.every((b, i) => der[i] === b);
  if (!ok) throw new Error(`the key is not a PKCS#8 ${alg} key`);
  return Uint8Array.from(der.subarray(pre.length));
}
/** The public key (PK.seed, PK.root: the second half) of a raw SLH-DSA secret key. */
export const publicFromSecret = (sk) => Uint8Array.from(sk.subarray(sk.length / 2));

// ---- companions ----
export const COMPANION_VERSION = 1;
export const COMPANION_KIND = "erc8373.companion";
const HASH = /^0x[0-9a-fA-F]{64}$/;

/** A Score note's companion: the signature over the 32 raw bytes of its feedbackHash, and the binding it is under. */
export function companionRecord({ statement, feedbackHash, signature }) {
  if (!HASH.test(String(feedbackHash))) throw new Error("feedbackHash must be 0x and 64 hex digits");
  return { v: COMPANION_VERSION, kind: COMPANION_KIND, chainId: CHAIN_ID, registry: REPUTATION_REGISTRY, feedbackHash: String(feedbackHash).toLowerCase(), binding: contentAddress(statement), algorithm: statement.algorithm, signature: ethers.hexlify(signature).slice(2) };
}

/**
 * ERC-8373's evidence for one note's companion: { evidence: "verified" | "refuted" | "unverifiable", reason }.
 * `statement`: the binding (an object, or its raw text); `feedbackHash`: the note's, as the reader recomputed it
 * (keccak256 of the file's bytes, or read from its NewFeedback event): the message is the reader's, never the
 * companion's declaration; `verify(algorithm, publicKeyHex, message, signature)`: pure mode, empty context.
 */
export function verifyCompanion({ statement, companion, feedbackHash, verify }) {
  if (!companion) return { evidence: "unverifiable", reason: "no companion" };
  const chk = checkStatement(statement);
  if (!chk.ok) return { evidence: "refuted", reason: `the binding statement: ${chk.reason}` };
  if (chk.kind !== "binding") return { evidence: "refuted", reason: "the statement is a revocation, not a binding" };
  const st = chk.statement;
  if (String(companion.binding) !== contentAddress(typeof statement === "string" ? statement : st)) return { evidence: "refuted", reason: "the companion names another binding" };
  if (companion.algorithm !== st.algorithm) return { evidence: "refuted", reason: `the companion's algorithm is ${companion.algorithm}, the binding's ${st.algorithm}` };
  if (!HASH.test(String(feedbackHash))) return { evidence: "unverifiable", reason: "no feedbackHash for the note" };
  const sig = /^(?:[0-9a-f]{2})+$/.test(String(companion.signature)) ? ethers.getBytes("0x" + companion.signature) : null;
  if (!sig) return { evidence: "refuted", reason: "the signature is not lowercase hex" };
  let ok;
  try { ok = verify(st.algorithm, st.pq_pubkey, ethers.getBytes(feedbackHash), sig); } catch (e) { return { evidence: "unverifiable", reason: `verifier_unavailable: ${e?.message || e}` }; }
  if (!ok) return { evidence: "refuted", reason: String(companion.feedbackHash).toLowerCase() === String(feedbackHash).toLowerCase() ? "the signature does not verify under the binding's key" : "the companion is for another note" };
  return { evidence: "verified", reason: null };
}

/**
 * ERC-8373's cutoff rule for a chain of one binding (no rotation, no revocation): `t` the artifact's anchor time (the
 * note's block time; null when it cannot be proven), `bindingTime` the binding's anchor time (null: none anchored),
 * `cutoff` the reader's own, `companion` the companion's evidence. The comparisons are strict: t == B is in_force and
 * t == C needs the companion. Returns { decision, evidence, state, rule }.
 * SHORTCUT: one binding only. Its ceiling: a rotated or revoked binding is resolved wrong here (the in-force binding
 * at t is always the one given). Upgrade trigger: Priors' first rotation or revocation of an issuer binding; then
 * resolve the chain as ERC-8373 "Rotation, revocation, and in-force resolution" says, against its v1 cutoff vectors.
 */
export function cutoffVerdict({ t, bindingTime, cutoff, companion }) {
  if (t == null) return { decision: "refuse", evidence: "unverifiable", state: null, rule: "anchor_unavailable" };
  const before = t < cutoff;
  if (bindingTime == null) return before ? { decision: "admit", evidence: "verified", state: "pre_baseline", rule: "pre_baseline_legacy_admit" } : { decision: "refuse", evidence: "refuted", state: "pre_baseline", rule: "no_bindings_in_chain" };
  if (t < bindingTime) return before ? { decision: "admit", evidence: "verified", state: "pre_baseline", rule: "pre_baseline_legacy_admit" } : { decision: "refuse", evidence: "refuted", state: "pre_baseline", rule: "no_bindings_in_chain" };
  if (before) return { decision: "admit", evidence: "verified", state: "in_force", rule: "anchored_before_cutoff" };
  if (companion === "verified") return { decision: "admit", evidence: "verified", state: "in_force", rule: "valid_pq_companion" };
  if (companion === "refuted") return { decision: "refuse", evidence: "refuted", state: "in_force", rule: "post_cutoff_no_valid_companion" };
  return { decision: "refuse", evidence: "unverifiable", state: "in_force", rule: "post_cutoff_companion_unchecked" };
}

// ---- the anchor ----
/** anchor(statement)'s calldata: the statement's exact JCS bytes. */
export const anchorCalldata = (statement) => ANCHOR.encodeFunctionData("anchor", [utf8(typeof statement === "string" ? statement : jcs(statement))]);

/** The Anchored logs among `logs` (eth_getLogs' shape, or ethers' Log), decoded: { account, contentAddress, text,
 *  blockNumber, logIndex, transactionHash }, in chain order; logs of another contract or event are left out. */
export function anchorsOf(logs, { anchor = ANCHOR_ADDRESS } = {}) {
  const out = [];
  for (const l of logs || []) {
    if (String(l.address).toLowerCase() !== anchor.toLowerCase() || !l.topics || l.topics[0] !== ANCHORED_TOPIC) continue;
    let ev;
    try { ev = ANCHOR.parseLog(l); } catch (_) { continue; }
    let text;
    try { text = ethers.toUtf8String(ev.args.statement); } catch (_) { continue; }
    out.push({ account: ethers.getAddress(ev.args.account), contentAddress: ev.args.contentAddress.slice(2), text, blockNumber: Number(l.blockNumber), logIndex: Number(l.index ?? l.logIndex ?? 0), transactionHash: l.transactionHash });
  }
  return out.sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex);
}

/** The anchor of `statement`: the earliest Anchored log whose account is the statement's own address, whose bytes are
 *  exactly its JCS and whose content-address is theirs; null when there is none. A copy anchored by another account is
 *  that account's and does not count (ERC-8373: the anchor "MUST be sent from the classical address being bound"). */
export function firstAnchor(logs, statement, o = {}) {
  const text = typeof statement === "string" ? statement : jcs(statement);
  const st = typeof statement === "string" ? JSON.parse(statement) : statement;
  const who = addressOf(st), ca = contentAddress(text);
  if (!who) return null;
  return anchorsOf(logs, o).find((a) => a.account.toLowerCase() === who && a.text === text && a.contentAddress === ca) || null;
}
