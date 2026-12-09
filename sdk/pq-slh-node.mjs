// SLH-DSA (FIPS 205) through Node's own crypto: OpenSSL 3.5's implementation (Node 24.12 ships OpenSSL 3.5.4), the one
// Priors relies on, so nothing here is a new dependency (ops/pq-binding-runbook.md, "The scheme"). Pure mode with an
// empty context, the only mode ERC-8373 admits: Node's sign(null, message, key) and verify(null, ...) for an SLH-DSA key
// are exactly that (scripts/test-pq-binding.mjs reproduces ERC-8373's SLH-DSA fixtures and refuses its forbidden
// variants with them). OpenSSL signs hedged (fresh randomness each time), as FIPS 205 recommends.
//
// Node only: the ceremony's keys and the reader's checks. workerd (Cloudflare Workers, 1.20261201.1 read 2026-12-03) has no
// SLH-DSA in node:crypto or WebCrypto, so the attester's Worker signs with sdk/pq-slh-noble.mjs instead, which the tests
// hold to this one both ways.
import { generateKeyPairSync, createPublicKey, createPrivateKey, sign, verify } from "node:crypto";
import { PUBLIC_KEY_BYTES, SLH_OID, spkiPrefix } from "./pq-binding.mjs";

const TYPES = Object.freeze(Object.fromEntries(Object.keys(SLH_OID).map((a) => [a, a.toLowerCase()])));
const bytes = (v) => (typeof v === "string" ? Buffer.from(v.replace(/^0x/, ""), "hex") : Buffer.from(v));
const typeOf = (alg) => { if (!TYPES[alg]) throw new Error(`${alg} is not an SLH-DSA parameter set`); return TYPES[alg]; };

/** A fresh key pair of `alg`: { privateKey, publicKey (KeyObjects), publicRaw (the 2n-byte public key) }. */
export function slhGenerate(alg) {
  const { privateKey, publicKey } = generateKeyPairSync(typeOf(alg));
  const spki = publicKey.export({ format: "der", type: "spki" });
  return { privateKey, publicKey, publicRaw: Uint8Array.from(spki.subarray(spki.length - PUBLIC_KEY_BYTES[alg])) };
}

/** The public KeyObject of a raw public key (hex or bytes). */
export function slhPublicKey(alg, raw) {
  typeOf(alg);
  const key = bytes(raw);
  if (key.length !== PUBLIC_KEY_BYTES[alg]) throw new Error(`${alg} public keys are ${PUBLIC_KEY_BYTES[alg]} bytes`);
  return createPublicKey({ key: Buffer.concat([Buffer.from(spkiPrefix(alg)), key]), format: "der", type: "spki" });
}

/** The private KeyObject of a PKCS#8 key (PEM text or DER bytes). */
export function slhPrivateKey(pemOrDer) {
  const k = typeof pemOrDer === "string" ? createPrivateKey(pemOrDer) : createPrivateKey({ key: Buffer.from(pemOrDer), format: "der", type: "pkcs8" });
  if (!/^slh-dsa-/.test(String(k.asymmetricKeyType))) throw new Error("the key is not an SLH-DSA key");
  return k;
}

/** The key's PKCS#8 PEM (what the ceremony writes, mode 600, and the Worker secret holds). */
export const pkcs8Pem = (privateKey) => privateKey.export({ format: "pem", type: "pkcs8" });

/** Sign `message` (bytes) with a private KeyObject: pure mode, empty context. */
export const slhSign = (privateKey, message) => Uint8Array.from(sign(null, bytes(message), privateKey));

/** Verify: pure mode, empty context, `message` as given (the 32 raw bytes, never their hex text). False for any
 *  malformed key or signature, never a throw. */
export function slhVerify(alg, publicKey, message, signature) {
  try { return verify(null, bytes(message), slhPublicKey(alg, publicKey), bytes(signature)); } catch (_) { return false; }
}
