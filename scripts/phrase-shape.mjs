#!/usr/bin/env node
// A BIP-39 recovery phrase found by its shape, not by its name: twelve or more words of the BIP-39 English list in a row
// (a phrase is 12, 15, 18, 21 or 24 of them), whatever the variable around it is called and however the words are laid
// out: one line or one word per line, a quoted string, a JSON or YAML list, a numbered or bulleted list, a table.
//   - Words are "in a row" when only whitespace, quotes, commas, brackets, braces, colons, bars, a list number ("1.",
//     "(2)", "3)"), a bullet ("- ") or the escapes \n \r \t \" stand between them. A code operator, a dot or a hyphen
//     between two letters does not join them: with those, member chains, slugs and expressions read as runs of list
//     words (`[[START - 1, NOW, true], [START, NOW, false], [UNTIL + 5 * DAY ...` is 19 in a row).
//   - A phrase is drawn at random from 2048 words, so its words rarely repeat (two repeats in twelve: about 1 in 2,500;
//     three: about 1 in 390,000). A run counts when some twelve words of it in a row hold at least ten different words;
//     repeated keys and columns (an ABI's `"start": 629, "length": 32` sixty times, `"close loan": "close loan"`) do not.
//   - anvil's published test phrase (eleven "test" and "junk", chain 31337) is cut out of a run wherever it sits.
//
// The list is bitcoin/bips bip-0039/english.txt, carried gzipped and base64-encoded so that this file is not itself a
// run of list words, and checked against that file's published SHA-256 on every load: a list that does not decode to
// it stops the scan (exit 2) rather than letting a shorter list pass a phrase.
//
//   git ls-files -z | node scripts/phrase-shape.mjs --files0    each file named on stdin (NUL-separated)
//   git cat-file --batch < ids | node scripts/phrase-shape.mjs --batch    each blob of a `git cat-file --batch` stream
//
// Prints where a run is (path or blob id, line, how many words), never its words. Binary files are skipped as grep -I
// skips them (a NUL in the first 8000 bytes). Exit 0 none found, 1 found, 2 the scan could not run.
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { openSync, readSync, closeSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const LIST_SHA256 = "2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda";
const LIST_GZ_B64 = `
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
`.replace(/\s+/g, "");

// Loaded once; a list that does not decode to the published one is held as an error and thrown by phraseRuns, so the
// command line exits 2 and a script that imports this fails, instead of either reading a broken list as "no phrase".
let listError = null, words = [];
try {
  const text = gunzipSync(Buffer.from(LIST_GZ_B64, "base64")).toString("utf8");
  if (createHash("sha256").update(text).digest("hex") !== LIST_SHA256) throw new Error("does not match bip-0039/english.txt's SHA-256");
  words = text.trim().split("\n");
} catch (e) {
  listError = new Error(`phrase-shape: the embedded BIP-39 list cannot be used (${e.message})`);
}
/** The 2048 words of the BIP-39 English list, in order (empty if the embedded list cannot be used). */
export const WORDS = Object.freeze(words);
const LIST = new Set(WORDS);
/** The fewest words a BIP-39 phrase has. */
export const MIN_WORDS = 12;
const PUBLIC_PHRASES = [[...Array(11).fill("test"), "junk"]]; // anvil's, the same on every Foundry install
// What may stand between two words of a row: list numbers and bullets first, then only separator characters. Two flat
// passes, not one alternation under a `*`: `(?:...|[0-9]+...)*` backtracks exponentially on a long run of digits.
const SEPARATORS = /^[\s"'`,[\]{}:|]*$/;
const joins = (gap) => SEPARATORS.test(gap.replace(/\(?[0-9]+[.)]?/g, " ").replace(/-(?=\s)/g, " "));
const WINDOW = 12, DIFFERENT = 10;
/** Some WINDOW words in a row of `part` hold at least DIFFERENT different words. */
const varied = (part) => {
  for (let i = 0; i + WINDOW <= part.length; i++) if (new Set(part.slice(i, i + WINDOW).map((r) => r.word)).size >= DIFFERENT) return true;
  return false;
};

/** Each run of MIN_WORDS or more BIP-39 words in a row in `text` that reads as a phrase (varied, anvil's phrase cut out):
 *  [{ line, words }], the 1-based line of the run's first word and how many words it has. Never the words themselves. */
export function phraseRuns(text) {
  if (listError) throw listError;
  const found = [];
  let run = [];
  const close = () => {
    let part = [];
    const keep = () => { if (part.length >= MIN_WORDS && varied(part)) found.push(part); part = []; };
    for (let i = 0; i < run.length; ) {
      const pub = PUBLIC_PHRASES.find((p) => p.length <= run.length - i && p.every((w, k) => run[i + k].word === w));
      if (pub) { keep(); i += pub.length; continue; }
      part.push(run[i++]);
    }
    keep();
    run = [];
  };
  // a JSON or shell string's escaped newline, tab or quote separates words, kept two characters wide so offsets hold
  const t = text.replace(/\\[nrt"'`]/g, "  ");
  let end = 0;
  for (const m of t.matchAll(/[A-Za-z]+/g)) {
    if (run.length && !joins(t.slice(end, m.index))) close();
    end = m.index + m[0].length;
    const word = m[0].toLowerCase();
    if (LIST.has(word)) run.push({ word, at: m.index });
    else if (run.length) close();
  }
  close();
  if (!found.length) return [];
  // line numbers, counted once over the text in order
  const out = [];
  let line = 1, pos = 0;
  for (const r of found) {
    for (; pos < r[0].at; pos++) if (t.charCodeAt(pos) === 10) line++;
    out.push({ line, words: r.length });
  }
  return out;
}

const isBinary = (buf) => buf.subarray(0, 8000).includes(0);

function scanFiles0(input) {
  let hits = 0;
  for (const path of input.toString("utf8").split("\0").filter(Boolean)) {
    let buf;
    try {
      if (!statSync(path).isFile()) continue; // a submodule's directory, a file deleted in the worktree
      const fd = openSync(path, "r");
      const head = Buffer.alloc(8000);
      const n = readSync(fd, head, 0, 8000, 0);
      closeSync(fd);
      if (isBinary(head.subarray(0, n))) continue;
      buf = readFileSync(path);
    } catch { continue; } // as grep's 2>/dev/null: a path that cannot be read is not a file to scan
    for (const r of phraseRuns(buf.toString("utf8"))) { hits++; console.log(`${path}:${r.line}: ${r.words} words of the BIP-39 list in a row (not printed)`); }
  }
  return hits;
}

async function scanBatch(stream) {
  // `git cat-file --batch`: "<id> <type> <size>\n<size bytes>\n" per object, "<id> missing\n" for an unknown one
  let hits = 0, pending = Buffer.alloc(0), want = null;
  for await (const chunk of stream) {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    for (;;) {
      if (!want) {
        const nl = pending.indexOf(10);
        if (nl < 0) break;
        const [id, type, size] = pending.subarray(0, nl).toString("utf8").split(" ");
        pending = pending.subarray(nl + 1);
        if (type === "missing" || size === undefined) continue;
        want = { id, type, size: Number(size) };
      }
      if (pending.length < want.size + 1) break;
      const body = pending.subarray(0, want.size);
      pending = pending.subarray(want.size + 1);
      if (want.type === "blob" && !isBinary(body)) {
        for (const r of phraseRuns(body.toString("utf8"))) { hits++; console.log(`blob ${want.id} line ${r.line}: ${r.words} words of the BIP-39 list in a row (not printed)`); }
      }
      want = null;
    }
  }
  if (want) throw new Error(`phrase-shape: the --batch stream ended inside object ${want.id}`);
  return hits;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const mode = process.argv[2];
  try {
    let hits;
    if (mode === "--files0") hits = scanFiles0(readFileSync(0));
    else if (mode === "--batch") hits = await scanBatch(process.stdin);
    else { console.error("usage: phrase-shape.mjs --files0 | --batch   (paths or a git cat-file --batch stream on stdin)"); process.exit(2); }
    process.exitCode = hits ? 1 : 0;
  } catch (e) {
    console.error(e.message);
    process.exitCode = 2;
  }
}
