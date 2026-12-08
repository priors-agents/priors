#!/usr/bin/env node
// A credential found by its shape: the one list of credential rules for the publish guards. scripts/check-public.sh
// reads it over the tracked files and, under --history, over every blob; the private push gate reads it over what each
// pushed commit adds and says. The same file in both repositories, as scripts/phrase-shape.mjs.
//
// A private key and a transaction hash are both 0x + 64 hex and cannot be told apart by shape, so a bare 64-hex rule
// would fire on every legitimate hash: the key rules match a value ASSIGNED to a key-shaped name, which is what a real
// leak looks like. "Assigned" in any layout a file can carry, not one line (GHSA-2r2h):
//   - between the name and its `:` or `=`, and between that and the value, any whitespace, line breaks included (the
//     value on the next line, in JS, YAML or JSON), quotes of any kind ('"`), escaped quotes (JSON inside a string), a
//     shell line continuation, and YAML's block markers (`|`, `>`, `|-`); so a space or a tab after the opening quote
//     too (`PRIVATE_KEY=" 0x…"`, which sdk/env.mjs loads as a working key);
//   - a name ending in a public-key form (pubkey, pub_key, publicKey, public_key, any case) is no secret and is skipped
//     by the name rules (an SLH-DSA-128 public key is 32 bytes, a private key's shape; ERC-8373 records carry them).
// The formats (GHSA-f77h): the token prefixes that name themselves (cfat_, sk-ant-, sk-, ghp_ and its kin,
// github_pat_, AKIA, a PEM block, a JSON Web Token, a Telegram bot token) are matched wherever they are; the formats
// with no prefix (an AWS secret access key, a classic GitHub token of 40 hex, a Cloudflare Global API Key of 37 hex,
// a base64 private key of 32 or 64 bytes) only when assigned to a name of their kind, as the key rule is.
//
//   git ls-files -z | node scripts/secret-shape.mjs --files0    each file named on stdin (NUL-separated)
//   git cat-file --batch < ids | node scripts/secret-shape.mjs --batch    each blob of a `git cat-file --batch` stream
//
// Prints where each credential is (path or blob id, line, which rule), never its value. Binary files are skipped as
// grep -I skips them (a NUL in the first 8000 bytes). Exit 0 none found, 1 found, 2 the scan could not run.
// SHORTCUT: a credential with no prefix under a name of another kind (an AWS secret in SECRET=…) and other encodings of
// a key (words, a QR code, base58) pass. Ceiling: the rules below. Upgrade trigger: a credential format the project
// starts to handle, or a report of another layout.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// what may stand between a name and its separator, and between the separator and the value
const BEFORE = String.raw`[\s\\"'\x60]*`;
const AFTER = String.raw`[\s\\"'\x60|>+-]*`;
const assigned = (name, value) => new RegExp(String.raw`(${name})${BEFORE}[:=]${AFTER}(?:${value})`, "g");

// a name starts where an identifier starts: a match always ends where the identifier ends, so this changes no match,
// and it keeps a long run of identifier characters (contract bytecode) from being retried at each of its positions
const ID = String.raw`(?<![A-Za-z0-9_])[A-Za-z0-9_]*`;
const KEY_NAME = String.raw`${ID}(?:KEY|Key|key)`;
const TOKEN_NAME = String.raw`${ID}(?:TOKEN|Token|token|PAT|Pat|pat)`;
const PUBLIC_KEY_NAME = /(?:pub_?key|public_?key)$/i;

/** Each rule: its label, its expression (global), and whether a public key's name is skipped. */
export const RULES = Object.freeze([
  { label: "assigned EVM private key", re: assigned(KEY_NAME, String.raw`(?:0x)?[a-fA-F0-9]{64}`), named: true },
  { label: "assigned hex mnemonic", re: assigned("MNEMONIC|mnemonic", String.raw`(?:0x)?[a-fA-F0-9]{64}`), named: true },
  { label: "Cloudflare API token", re: /cfat_[A-Za-z0-9_-]{20,}/g },
  { label: "Anthropic API key", re: /sk-ant-[A-Za-z0-9_-]{20,}/g },
  { label: "OpenAI API key", re: /sk-(?:proj-)?[A-Za-z0-9_-]{32,}/g },
  { label: "GitHub token", re: /gh[pousr]_[A-Za-z0-9]{30,}/g },
  { label: "GitHub token", re: /github_pat_[A-Za-z0-9_]{60,}/g },
  { label: "AWS access key id", re: /AKIA[0-9A-Z]{16}/g },
  { label: "private key PEM block", re: /BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY/g },
  { label: "AWS secret access key", re: assigned(String.raw`${ID}(?:SECRET|Secret|secret)_?(?:ACCESS|Access|access)_?(?:KEY|Key|key)`, String.raw`[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+=])`), named: true },
  { label: "GitHub classic token (40 hex)", re: assigned(TOKEN_NAME, String.raw`[a-f0-9]{40}(?![a-fA-F0-9])`), named: true },
  { label: "Cloudflare Global API Key (37 hex)", re: assigned(`${KEY_NAME}|${TOKEN_NAME}`, String.raw`[a-f0-9]{37}(?![a-fA-F0-9])`), named: true },
  { label: "Telegram bot token", re: /(?<![A-Za-z0-9_])[0-9]{8,10}:[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])/g },
  // a JWT starts where a token starts: free to start at any "eyJ", the rule backtracked quadratically (17 s on 150 KB of
  // "eyJ" repeated), which one such blob in history would make of every --history run
  { label: "JSON Web Token", re: /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,}/g },
  { label: "base64 private key", re: assigned(KEY_NAME, String.raw`(?:[A-Za-z0-9+/]{43}=|[A-Za-z0-9+/]{86}==)(?![A-Za-z0-9+/=])`), named: true },
]);

/** The credentials in `text`: [{ label, line, endLine }], lines 1-based, in the order found. Never the values. */
export function secretHits(text) {
  const starts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  const lineOf = (at) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= at) lo = mid; else hi = mid - 1; } return lo + 1; };
  const hits = [];
  for (const { label, re, named } of RULES) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      if (named && PUBLIC_KEY_NAME.test(m[1])) continue;
      hits.push({ label, line: lineOf(m.index), endLine: lineOf(m.index + m[0].length - 1) });
    }
  }
  return hits;
}

const isBinary = (buf) => buf.subarray(0, 8000).includes(0);
const report = (where, text) => secretHits(text).map((h) => `${where}:${h.line}: ${h.label} (value not printed)`);

function scanFiles0(input) {
  const out = [];
  for (const path of input.toString("utf8").split("\0").filter(Boolean)) {
    let buf;
    try { buf = readFileSync(path); } catch (e) { if (e.code === "ENOENT" || e.code === "EISDIR") continue; throw e; } // a submodule or a path gone since ls-files
    if (!isBinary(buf)) out.push(...report(path, buf.toString("utf8")));
  }
  return out;
}

async function scanBatch(stream) {
  // `git cat-file --batch`: "<id> <type> <size>\n<size bytes>\n" per object, "<id> missing\n" for an unknown one
  const out = [];
  let buf = Buffer.alloc(0), want = null;
  for await (const chunk of stream) {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (!want) {
        const nl = buf.indexOf(10);
        if (nl === -1) break;
        const head = buf.subarray(0, nl).toString("utf8").split(" ");
        buf = buf.subarray(nl + 1);
        if (head[1] === "missing") continue;
        want = { id: head[0], type: head[1], size: Number(head[2]) };
      }
      if (buf.length < want.size + 1) break;
      const body = buf.subarray(0, want.size);
      buf = buf.subarray(want.size + 1);
      if (want.type === "blob" && !isBinary(body)) out.push(...report(want.id, body.toString("utf8")));
      want = null;
    }
  }
  if (want) throw new Error(`secret-shape: the --batch stream ended inside object ${want.id}`);
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const mode = process.argv[2];
  try {
    let hits;
    if (mode === "--files0") hits = scanFiles0(readFileSync(0));
    else if (mode === "--batch") hits = await scanBatch(process.stdin);
    else { console.error("usage: secret-shape.mjs --files0 | --batch   (paths or a git cat-file --batch stream on stdin)"); process.exit(2); }
    for (const h of hits) console.log(h);
    process.exit(hits.length ? 1 : 0);
  } catch (e) {
    console.error(`secret-shape: ${e.message}`);
    process.exit(2);
  }
}
