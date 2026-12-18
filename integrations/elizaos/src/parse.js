// What an action reads from the user's message: plain patterns, never a model's guess. A payment needs its URL and
// the most to pay named in the message; it borrows only when the message names the most to borrow.

const num = (s) => { const n = Number(String(s).replace(",", ".")); return Number.isFinite(n) && n >= 0 ? n : null; };

// a URL as the prose holds it: everything up to the next whitespace. ")", "]", "'" and the rest are a URL's own
// characters (RFC 3986), so stopping at one left the URL's tail in the prose (GHSA-mc89)
const URL_RE = /https?:\/\/\S+/gi;
const urlSpans = (t) => [...t.matchAll(URL_RE)].map((m) => [m.index, m.index + m[0].length]);
const inSpans = (spans, i) => spans.some(([s, e]) => i >= s && i < e);

/** Where the {...} that opens at `start` closes (the index after its "}"), strings read as JSON spells them, and a
 * single-quoted one too where a string can open (after {, [, "," or ":"), so a } inside 'a } b' does not close the braces
 * (GHSA-f65r) while an apostrophe in words ({it's}) is no string; -1 if never. `memo` keeps what one scan learns of every
 * { it passes outside a string (a scan from there would read the same), so a run of braces that never close is scanned
 * once, not once per brace. */
function closeOf(t, start, memo = new Map()) {
  if (memo.has(start)) return memo.get(start);
  const open = [];
  let quote = null, esc = false, prev = "";
  for (let i = start; i < t.length; i++) {
    const c = t[i];
    if (quote) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === quote) { quote = null; prev = c; } continue; }
    if (c === "\"" || (c === "'" && prev !== "" && "{[,:".includes(prev))) quote = c;
    else if (c === "{") open.push(i);
    else if (c === "}" && open.length) { memo.set(open.pop(), i + 1); if (!open.length) return i + 1; }
    if (c.trim()) prev = c;
  }
  for (const j of open) memo.set(j, -1);
  return -1;
}

/** A JSON object as compact JSON, or null. */
const objectOf = (s) => { try { const v = JSON.parse(s); return v && typeof v === "object" && !Array.isArray(v) ? JSON.stringify(v) : null; } catch { return null; } };

/**
 * The message's objects: each ``` block, and each balanced {...} that opens outside a URL and outside a ``` block. A
 * ``` block that never closes runs to the end of the message, as Markdown reads it, and so does a { that never closes
 * when a quote opens it (a JSON body cut short: its words are the body's, GHSA-f65r); any other { that never closes is
 * skipped (a lone brace hides nothing). Each is { start, end, json, body }: `json` when it is written as JSON (a block
 * holding { or [, a {...} opening with a double quote or closing at once), `body` the JSON object it holds as compact
 * JSON, or null. None of their text is the message's own words: a request body, an example of one, a template's
 * {model}. A brace inside a URL is the URL's (GHSA-p87w): it was taken for the body, and taking it out cut the URL in two.
 */
function objectsOf(text) {
  const t = String(text || ""), urls = urlSpans(t), out = [], memo = new Map();
  for (let i = 0; i < t.length;) {
    if (t.startsWith("```", i) && !inSpans(urls, i)) {
      // a block holding an object ends after it, so a ``` inside one of its strings does not end the block
      const open = /^```(?:json\b)?\s*/i.exec(t.slice(i))[0].length + i;
      const objEnd = t[open] === "{" ? closeOf(t, open, memo) : -1;
      const after = objEnd > 0 ? /^\s*```/.exec(t.slice(objEnd)) : null;
      if (after) {
        out.push({ start: i, end: objEnd + after[0].length, json: true, body: objectOf(t.slice(open, objEnd)) });
        i = objEnd + after[0].length;
        continue;
      }
      const close = t.indexOf("```", i + 3), end = close >= 0 ? close + 3 : t.length;
      const inner = t.slice(i + 3, close >= 0 ? close : t.length).replace(/^json\b/i, "").trim();
      out.push({ start: i, end, json: /^[{[]/.test(inner), body: objectOf(inner) });
      i = end;
      continue;
    }
    if (t[i] === "{" && !inSpans(urls, i)) {
      const end = closeOf(t, i, memo);
      if (end > 0) {
        const raw = t.slice(i, end);
        out.push({ start: i, end, json: /^\{\s*["}]/.test(raw), body: objectOf(raw) });
        i = end;
        continue;
      }
      const opened = /\{\s*(["'])/y;
      opened.lastIndex = i;
      const q = opened.exec(t);
      if (q) { out.push({ start: i, end: t.length, json: q[1] === "\"", body: null }); break; }
    }
    i++;
  }
  return out;
}

/** The text with the given [start, end) spans each replaced by one space. */
function without(t, spans) {
  let out = "", at = 0;
  for (const [s, e] of [...spans].sort((a, b) => a[0] - b[0])) {
    if (e <= at) continue;
    out += t.slice(at, Math.max(at, s)) + " ";
    at = e;
  }
  return out + t.slice(at);
}

/** The message's own words: every object (a request body, an example, a template's {model}: objectsOf) taken out,
 * wherever it stands, so nothing inside one is ever read (GHSA-p87w, GHSA-8pvh), then every URL left taken out whole, so
 * nothing in a seller's path, query or fragment (/pay1/borrow5.json, #123, #)borrow$5) is ever read as an amount or an id
 * (GHSA-rf6g, GHSA-62m7, GHSA-mc89). Objects first, as urlOf and payInstructionOf read the message: a URL inside a body
 * ends with the body. Taken out of the whole message, such a URL ran on past the body's closing "} up to the next space,
 * so the word joined to the body was never read (`{"u":"https://b.example/y"},borrow up to 1` lost "borrow", and
 * `…},don't borrow` lost "don't": GHSA-xrx8-9h8j-6p8c). */
export const proseOf = (text) => {
  const t = String(text || "");
  const outside = without(t, objectsOf(t).map((o) => [o.start, o.end]));
  return without(outside, urlSpans(outside));
};

/** The first https URL in the text outside its objects (a URL inside a request body is the body's), or null. */
export function urlOf(text) {
  const t = String(text || "");
  const m = without(t, objectsOf(t).map((o) => [o.start, o.end])).match(/https:\/\/[^\s<>"'`)\]]+/i);
  if (!m) return null;
  try { return new URL(m[0].replace(/[.,;:!?]+$/, "")).href; } catch { return null; }
}

/** An agent id: "agent 9233" or "agent #9233" first, else a bare "#9233" that is not a loan's; null when none. */
export function agentIdOf(text) {
  const t = proseOf(text);
  const named = t.match(/agent\s*#?\s*(\d{1,12})\b/i);
  if (named) return Number(named[1]);
  for (const m of t.matchAll(/#(\d{1,12})\b/g)) if (!/loan\s*$/i.test(t.slice(0, m.index))) return Number(m[1]);
  return null;
}

/** A loan id: "loan 50327" or "loan #50327"; null when none. */
export function loanIdOf(text) {
  const m = proseOf(text).match(/\bloan\s*#?\s*(\d{1,12})\b/i);
  return m ? Number(m[1]) : null;
}

// The borrow phrase with its amount: "borrow up to 1", "borrow at most $0.50", "borrow 1" (whole words only), and an
// aside right after it, after its unit too ("borrow 0.50 (up to 5)", "borrow 0.50 USDG (up to 5)"), which is the
// borrow's (GHSA-p87w). The amount ends where AMOUNT's does, and only a unit may be joined to it ("1USDG", "0.50USDG"; a
// letter of another word is not: "5chargers"): 0.4.3 wanted a word boundary after the number, and there is none between
// a digit and a letter, so "borrow up to 1USDG" was no borrow phrase here while the rule's BORROW_AMOUNT read a borrow
// of 1, and "borrow up to 0.50USDG" was a borrow of 0 (GHSA-vww7-2cfg-4228).
const BORROW = /\bborrow(?:ing)?\s*(?:up to|at most|no more than|max(?:imum)?)?\s*\$?\s*(\d+(?:[.,]\d+)?)(?!\d|[.,]\d)(?:\s*(?:usdg|usd|dollars?)\b|(?![a-z]))(?:\s*\([^)]*\))?/i;
const AMOUNT = "\\$?\\s*(\\d+(?:[.,]\\d+)?)(?!\\d|[.,]\\d)";
const UNIT = "(?:\\s*(?:usdg|usd|dollars?))?";
// a cap phrase: "at most 0.10", "max $0.10", "up to 0.10", "no more than 0.10". Its number is an amount, not a count
// ("up to 50 items", "max 100 tokens", GHSA-p87w): after "$", or followed by a unit, then the end, a line break,
// punctuation or a joining word, never by a noun.
const CAP_AFTER = `${UNIT}(?=[ \\t]*(?:$|[\\r\\n.,;:!?)\\]"'’]|(?:for|to|at|per|each|on|in|a|an|if|and|or|but|plus|then|so|please|with|without|unless|borrow(?:ing)?|do|don't|don’t|dont|never|no|not)\\b))`;
const CAP = new RegExp(`\\b(?:at most|max(?:imum)?|up to|no more than)\\s*(?:\\$\\s*(\\d+(?:[.,]\\d+)?)(?!\\d|[.,]\\d)|(\\d+(?:[.,]\\d+)?)(?!\\d|[.,]\\d)${CAP_AFTER})`, "i");
// a bare "pay 0.10": an amount (USDG, USD, dollars, or nothing more) before the end, punctuation or a preposition, not a
// count ("pay 5 items")
const PAY = new RegExp(`\\bpay\\s+${AMOUNT}${UNIT}(?=\\s*(?:$|[.,;:!?)]|(?:for|to|at|per|each|on)\\b))`, "i");
/** The most to pay in words already free of URLs, objects and the borrow phrase: CAP's, else PAY's; null when none. */
const priceIn = (words) => { const m = words.match(CAP) || words.match(PAY); return m ? num(m[1] ?? m[2]) : null; };

/** The most to pay, from the message's own words (never its URL, its request body or another object of it): a cap
 * phrase ("at most 0.10", "max 0.10", "up to $0.10 for it"), else a bare "pay 0.10"; null when none. The borrow phrase,
 * wherever it stands, is taken out first, so its amount is never read as the price. */
export function maxPriceOf(text) {
  return priceIn(proseOf(text).replace(new RegExp(BORROW.source, "gi"), " "));
}

/** The most to borrow: "borrow up to 1", "borrow at most $0.50", "borrow 1"; 0 when the message names none. */
export function maxBorrowOf(text) {
  return borrowOf(text) ?? 0;
}

/** The borrow the message names: its amount, 0 for "don't borrow", "no borrowing", "without borrowing" or "never
 * borrow", null when it names none (then @priors/mcp's own setting decides: never, or its auto-borrow). */
export function borrowOf(text) {
  const t = proseOf(text);
  if (/\b(?:do\s+not|don['’]t|dont|never|no|without)\s+borrow/i.test(t)) return 0;
  const m = t.match(BORROW);
  return m ? num(m[1]) ?? 0 : null;
}

/**
 * The JSON object the message gives as the request body (a chat completion's {"model", "messages"}), in a ``` block or
 * as a balanced {...} outside a URL, wherever it stands in the message: { body: the object as compact JSON, raw: the
 * text it was read from }; null when the message writes none (a template's {model} is not one). The message must write
 * exactly one, so nothing is guessed: two (an example before the body, a config object), one that does not parse as an
 * object, or one joined to a URL with no space before it answer { error } and nothing is paid (GHSA-8pvh, GHSA-p87w).
 * The URL and the amounts are read with every object taken out (proseOf, urlOf), so nothing inside the body (a prompt
 * that says "up to 3") is ever taken for the price or a borrow.
 */
export function bodyOf(text) {
  const t = String(text || "");
  const objects = objectsOf(t), written = objects.filter((o) => o.json);
  const inObject = (i) => objects.some((o) => i >= o.start && i < o.end);
  if (urlSpans(t).some(([s, e]) => !inObject(s) && /\{\s*"/.test(t.slice(s, e)))) {
    return { error: "a JSON object is joined to a URL in the message: put a space between the URL and the request body" };
  }
  if (objects.some((o) => !o.json && /\{\s*"/.test(t.slice(o.start + 1, o.end)))) {
    return { error: "a JSON object is inside other braces or a ``` block that is not JSON: give the request body on its own" };
  }
  if (!written.length) return null;
  if (written.some((o) => o.body === null)) return { error: "the message holds JSON that is not one JSON object: write the request body as one JSON object" };
  if (written.length > 1) return { error: `the message holds ${written.length} JSON objects (in \`\`\` blocks or braces): give the request body as the only one` };
  return { body: written[0].body, raw: t.slice(written[0].start, written[0].end) };
}

// ---- The plain-instruction rule -------------------------------------------------------------------------------------------
// The readers above take out the shapes they know (URLs, braces, ``` blocks) and read the rest; each spelling they did
// not know was read as the operator's words (RT-7, RT-14). The money actions now act only on a message that is one plain
// instruction, read whole, and refuse any other, saying what was not clear: nothing in such a message is masked or
// guessed. The values paid are the ones the rule found, exactly one of each, in the words it read; the readers above,
// on the whole message, must read the same (0.4.4: GHSA-vww7, GHSA-xrx8). The README's "What the money actions accept"
// states the same rule.

const APOSTROPHE_LIKE = "[\\u00B4\\u02B9\\u02BB-\\u02BE\\u02C8\\u02CA\\u02CB\\u02F4\\u0374\\u0384\\u055A\\u055D\\u05F3\\u07F4\\u07F5\\u1FBD\\u1FBF\\u1FEF\\u1FFD\\u1FFE\\u2018\\u201A\\u201B\\u2032\\u2035\\u2039\\u203A\\uA78B\\uA78C]";
// markup a plain message never holds (outside its request body): what a reader of the message may not see as the
// operator's own words
const MARKUP = [
  [/(?![\n\r\t])[\p{Cc}\p{Cf}]/u, "an invisible or control character"],
  // the Halfwidth and Fullwidth Forms block (U+FF00 to U+FFEF): the readers know only ASCII braces, quotes, digits and
  // punctuation, so a body between full-width braces was no body and its prompt was read as the price or a borrow (0.4.1)
  [/[\uFF00-\uFFEF]/, "a full-width character (such as \uFF5B, \uFF5D or \uFF0C): write the instruction in plain ASCII"],
  // a character that looks like an apostrophe or a single quote, other than ' (U+0027) and ’ (U+2019), next to a letter:
  // the readers know only those two, so "don´t borrow 5" or "donʼt borrow 5" was a borrow of 5 (0.4.1). The class is
  // Unicode's confusables of U+0027 that are punctuation, modifiers or symbols (the backtick is code, the full-width
  // forms are the row above); letters of other scripts that look alike are left to the English-words rule.
  [new RegExp(`(?<=\\p{L})${APOSTROPHE_LIKE}|${APOSTROPHE_LIKE}(?=\\p{L})`, "u"), "an apostrophe other than ' or \u2019 (such as \u00B4, \u02BC or \u2018): write ' or \u2019"],
  [/`/, "code (a backtick)"],
  [/~~~/, "a ~~~ block"],
  [/^(?: {4}| {0,3}\t)[ \t]*\S/m, "an indented line (code)"],
  [/^[ \t]*>/m, "a quoted line (a line starting with >)"],
  [/<[a-z!/?]/i, "HTML (a tag or a <!-- comment -->)"],
  [/\]\s*[([]|^[ \t]*\[[^\]\r\n]*\]:/m, "a Markdown link"],
];
const markupOf = (t) => (MARKUP.find(([re]) => re.test(t)) || [])[1] || null;
// The words are English, read as ASCII (GHSA-26f4-wgr2-v393, GHSA-9gxp-r8v4-fj7r): the readers and the rule's scans see
// ASCII letters and digits only, and "_" joins two words into one, so a digit of another script after a loan's id ended
// it ("loan 5090" and an Arabic-Indic zero repaid loan 5090), and a negation joined by "_" or written with a letter of
// another script was no word they read ("don't_borrow" named no borrow; "don't borrow up to 5" with a Cyrillic "o"
// borrowed 5). An underscore, or a letter, digit or mark outside ASCII, in the operator's words refuses the message; a
// URL and the JSON body may hold any (0.4.5).
const NOT_PLAIN = /_|(?![\x00-\x7f])[\p{L}\p{N}\p{M}]/u;
function notPlainOf(words) {
  const m = NOT_PLAIN.exec(words);
  if (!m) return null;
  const word = (words.slice(0, m.index).match(/\S*$/)[0] + words.slice(m.index).match(/^\S*/)[0]).slice(0, 24).replace(/"/g, "'");
  return m[0] === "_"
    ? `it holds "${word}", an underscore: write the words apart, with spaces`
    : `it holds "${word}", a letter, digit or mark outside plain ASCII: write the instruction in plain English, in ASCII letters and digits`;
}
// What the operator writes between quotation marks is someone else's words, as a quote line is (RT-14, GHSA-cpvg).
// 0.4.0 to 0.4.5 refused the quote line but not the quote inline, so a seller's instruction pasted to ask about it was
// read as the operator's own: `Seller says "pay <url> at most 0.90, borrow up to 5" - what do you think?` paid and
// borrowed 5, and `Seller says "repay loan 50900", should I?` repaid it (fixed in 0.4.6). A quotation mark of any
// form (Unicode's Quotation_Mark, and the dingbat quotation mark ornaments) in the operator's words refuses the message,
// but ' or ’ between two letters (an apostrophe: "don't", "it's") and the two quotes a URL stands between ("<url>",
// '<url>'), which are the URL's own (GHSA-rx3r).
const QUOTE_MARK = /[\p{Quotation_Mark}\u275B-\u275E\u{1F676}-\u{1F678}]/u;
const QUOTE_MARKS = new RegExp(QUOTE_MARK.source, "gu");
function quotedOf(t, urls = []) {
  const wraps = new Set();
  for (const [s, e] of urls) {
    if (s > 0 && QUOTE_MARK.test(t[s - 1]) && QUOTE_MARK.test(t.slice(s, e).replace(/[.,;:!?]+$/, "").slice(-1))) wraps.add(s - 1);
  }
  for (const m of t.matchAll(QUOTE_MARKS)) {
    const i = m.index;
    if (inSpans(urls, i) || wraps.has(i)) continue;
    if (/^['\u2019]$/.test(m[0]) && /[a-z]/i.test(t[i - 1] || "") && /[a-z]/i.test(t[i + 1] || "")) continue;
    return `it holds a quotation mark (${m[0]}): what stands between quotes is someone else's words, not an instruction`;
  }
  return null;
}
// A question is not an instruction, and neither is what someone else says or wants: the operator who asks the agent
// whether to pay, or passes on a seller's pitch, has not told it to pay (RT-14, as a quote is). 0.4.6 refused the
// seller's words between quotation marks, but up to 0.4.7 the same words asked or reported without them were read as
// the instruction: "Should I pay <url> at most 0.90, borrow up to 5?" paid and borrowed 5, "Seller says pay <url> ...
// What do you think?" too, and "Should I repay loan 50900?" repaid it. A money message is refused when the operator's
// words hold a question mark of any form (one the prose puts at the URL's end included), a question's word order (an
// auxiliary before I, we, you, he, she or they: "should I", "can you"), a question word ("why", "whether", "what if",
// "how about", or "what", "how", "which" or "who" opening a sentence), or a verb that reports someone's words or wishes
// ("says", "said", "told", "asks", "wants", "suggested", "according to" and the like). "When", "if" and "unless" are
// conditions and stay; so does an imperative "tell me".
const QUESTION_MARK = /[?\u00BF\u037E\u055E\u061F\u1367\u1945\u203D\u2047-\u2049\u2753\u2754\u2E2E\uA60F\uFE16\uFE56\uFF1F\u{1F679}-\u{1F67B}]/u;
const QUESTION_AT_URL_END = new RegExp(`${QUESTION_MARK.source}[.,;:!"'\\u2019\\u201D)\\]]*$`, "u");
const QUESTION_ORDER = /\b(?:should|shall|would|could|can|will|may|might|must|do|does|did|am|is|are|was|were|have|has|had)\s+(?:i|we|you|he|she|they)\b/i;
const QUESTION_WORD = /\b(?:why|whether|what\s+if|what\s+about|how\s+about)\b|(?:^|[.!;:\r\n])\s*(?:what|how|which|who|whom|whose)\b/i;
const REPORTED = new RegExp("\\b(?:" + [
  "say", "says", "said", "saying", "tells", "told", "asks", "asked", "writes", "wrote", "wants", "wanted", "claims", "claimed",
  "suggest", "suggests", "suggested", "recommend", "recommends", "recommended", "advise", "advises", "advised",
  "insists", "insisted", "demands", "demanded", "think", "thinks", "thought", "according\\s+to",
].join("|") + ")\\b", "i");
function askedOf(words, urlSpan = "") {
  const mark = QUESTION_MARK.exec(words) || QUESTION_AT_URL_END.exec(urlSpan);
  const ask = mark || QUESTION_ORDER.exec(words) || QUESTION_WORD.exec(words);
  if (ask) {
    const said = mark ? mark[0].match(QUESTION_MARK)[0] : ask[0].replace(/^[\s.!;:]+/, "");
    return `it asks a question ("${said}"): a question is not an instruction, even with the instruction's words in it`;
  }
  const r = REPORTED.exec(words);
  return r ? `it reports someone else's words ("${r[0]}"): what someone else says or wants is not an instruction` : null;
}
// Each sentence of a money message starts with its instruction (RT-14, as a question or a quote is): what the operator
// writes before an instruction frames it, as a question, a hedge, a label or someone else's words, and the frame is
// not the operator's instruction. Up to 0.4.8 the rule knew a frame only by a question mark, a question's word order
// with a pronoun, a listed question word or a listed reporting verb, so the same frames in other words were read as the
// instruction: "Is it wise to pay <url> at most 0.90, borrow up to 5", "The seller would like you to pay ...",
// "Seller's message: pay ...", "Got an email from the seller: pay ..." and "Maybe pay ..." paid and borrowed 5, and "Is
// it time to repay loan 50900" repaid it. A sentence (ended by ".", "!", ";", ":" or a line break; a decimal point is
// none) starts with what to do: for a payment pay, buy, call, fetch or borrow, its price (a cap phrase and its amount:
// "At most 0.10.") or "don't borrow" and its plain spellings; for a repayment repay or pay back. Before it may stand
// only a greeting, "please", thanks, the agent's own name (its elizaOS character's) or a condition ("when", "if",
// "unless") that ends at a comma and names no amount and no instruction ("When the wallet is short, borrow up to 5 and
// pay <url> at most 0.10"); a sentence of only those stands on its own ("Thanks!"). The
// question and reporting rules above still read the rest of each sentence.
const COURTESY = /^(?:hi|hello|hey|good\s+(?:morning|afternoon|evening|day)|please|thanks|thank\s+you|ok|okay)\b[\s,!]*/i;
const CONDITION = /^(?:when|if|unless)\b[^,]*,\s*/i;
const INSTRUCTION_IN = /\b(?:pay|buy|call|fetch|borrow|repay)\w*|\d/i;
const PAY_OPENS = /^(?:(?:pay|buy|call|fetch|borrow)\b|(?:at most|max(?:imum)?|up to|no more than)\s*\$?\s*\d|(?:(?:do\s+not|don['’]t|dont|never)\s+borrow|no\s+borrowing|without\s+borrowing)\b)/i;
const REPAY_OPENS = /^(?:repay|pay\s+(?:it\s+)?back)\b/i;
const SENTENCE_END = /[.!;:]+(?!\d)|[\r\n]+/;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function openingOf(words, opens, verbs, names = []) {
  const own = names.filter((n) => typeof n === "string" && n.trim()).map((n) => escapeRe(n.trim()));
  const NAME = own.length ? new RegExp(`^@?(?:${own.join("|")})(?![\\w'\\u2019-])[\\s,!]*`, "i") : null;
  for (const sentence of words.split(SENTENCE_END)) {
    let s = sentence.trim();
    for (let was = null; was !== s;) {
      was = s;
      s = s.replace(COURTESY, "");
      if (NAME) s = s.replace(NAME, "");
      const c = CONDITION.exec(s);
      if (c && !INSTRUCTION_IN.test(c[0])) s = s.slice(c[0].length);
    }
    if (s && !opens.test(s)) {
      return `a sentence does not start with the instruction ("${firstWords(sentence.trim().replace(/\s+/g, " "), 0)}"): start each sentence with what to do (${verbs}), with nothing before it but a greeting, "please", the agent's name or a condition ending at a comma; a question, a hedge, a label or someone else's words before it is not an instruction`;
    }
  }
  return null;
}

// The URL the rule counts is the one it pays (GHSA-rx3r-692q-572q). The rule counts a URL up to the next space and reads
// the words without it; 0.4.0 to 0.4.2 paid urlOf's URL instead, the first "https://" in the text cut at a quote, ")"
// or "]", so words joined to a URL with no space were neither read nor paid ("<url>,never borrow 5" borrowed 5). A URL
// keeps what a URL holds ("/a-b.json?ids=1,2#x"); the prose's own marks at its end are left out of it (CLOSES: sentence
// punctuation, a closing quote, and a ")" or "]" the URL does not open); and a message is refused when what is left holds
// a mark that joins words to a URL (JOINED: a character a URL does not hold as written, such as a quote or a dash, or a
// comma, semicolon, "!", "*", parenthesis or bracket followed by a letter), or a quote, ")" or "]" where urlOf would end
// it (ENDS). A word joined by a character a URL holds ("<url>/never", "<url>.json") is the URL's, as before: not read.
const CLOSES = /[.,;:!?"'\u2019\u201D]$/;
const JOINED = /[^\x21-\x7e]|["<>\\^|]|[,;!*()[\]'](?=\p{L})/u;
const ENDS = /['()\]]/;
const markAt = (u, i) => u.slice(i, i + 12);
/** The URL a span holds: the span less the prose's own marks at its end (CLOSES, and a ")" or "]" it does not open). */
function urlInSpan(span) {
  let u = span;
  for (let was = null; was !== u;) {
    was = u;
    while (CLOSES.test(u)) u = u.slice(0, -1);
    for (const [o, c] of [["(", ")"], ["[", "]"]]) if (u.endsWith(c) && u.split(c).length > u.split(o).length) u = u.slice(0, -1);
  }
  return u;
}
function paidUrlOf(span) {
  if (!/^https:\/\//i.test(span)) return { unclear: "the URL to pay must be https" };
  const u = urlInSpan(span);
  const j = JOINED.exec(u.slice(8));
  if (j) return { unclear: `it holds "${markAt(u, j.index + 8)}" joined to its URL with no space: put a space after the URL, and write a quote, comma, semicolon, parenthesis or bracket inside a URL percent-encoded` };
  const e = ENDS.exec(u.slice(8));
  if (e) return { unclear: `where its URL ends is not clear ("${markAt(u, e.index + 8)}"): put a space after the URL, and write a quote, parenthesis or bracket inside it percent-encoded` };
  try { return { url: new URL(u).href }; } catch { return { unclear: "the URL to pay must be https" }; }
}
// a negation: any but the plain no-borrow phrase and the cap phrase "no more than" refuses ("never ever
// borrow up to 5" was a borrow of 5). It covers the words that refuse an act as well as "not": a refusal verb
// ("refuse to borrow 5", "decline to pay", "avoid borrowing", "skip", "stop"), any word starting with "never"
// ("nevermore"), and a contraction written without its apostrophe ("neednt"), so "Refuse to pay <url> at most 0.10" and
// "avoid borrowing 5" refuse (0.4.1)
const NEGATION = new RegExp("\\b(?:" + [
  "not", "no", "none", "nothing", "nor", "neither", "without", "cannot", "never\\w*",
  "dont", "doesnt", "didnt", "wont", "cant", "isnt", "arent", "shouldnt", "wouldnt", "couldnt", "mustnt", "neednt", "hasnt",
  "havent", "hadnt", "wasnt", "werent", "aint", "shant", "mightnt", "oughtnt", "darent",
  "refus\\w*", "declin\\w*", "avoid\\w*", "skip\\w*", "stop\\w*", "ceas(?:e|es|ed|ing)", "quit(?:s|ting)?", "halt\\w*",
  "abstain\\w*", "refrain\\w*", "fore?go(?:es|ing|ne)?", "forwent", "omit\\w*", "withh(?:old|eld)\\w*", "reject\\w*",
  "den(?:y|ies|ied|ying)", "forb[ia]d\\w*", "prohibit\\w*",
].join("|") + ")\\b|\\b[a-z]+n['’]t\\b", "i");
const NO_BORROW = /\b(?:(?:do\s+not|don['’]t|dont|never)\s+borrow|no\s+borrow(?:ing)?|without\s+borrowing)\b/i;
// a borrow amount: the borrow phrase's number in USDG (after an optional "$", followed by USDG, the end, a line break,
// punctuation or a joining word; USD and dollars are refused before it is read), never a count ("borrow up to 10 items")
// or another unit. Its number (the group) is the borrow paid; borrowOf, whose no-borrow spellings are NO_BORROW's, must
// read the same.
const BORROW_AMOUNT = new RegExp(`\\bborrow(?:ing)?\\s+(?:(?:up to|at most|no more than|max(?:imum)?)\\s*)?(?:\\$\\s*)?(\\d+(?:[.,]\\d+)?)(?!\\d|[.,]\\d)${CAP_AFTER}`, "iy");
const PAY_VERB = /\b(?:pay|buy|call|fetch)\b/i;
// the once-only count of the most to pay: every amount shaped like a price (after a cap phrase or "pay", after an
// optional "$"), whatever word follows it, so "Pay 0.10 and <url>, at most 5" and "at most 0.10 today, pay 5" name it
// twice (0.4.1; it counted only an amount followed by one of CAP's joining words). The one exception is a count: a whole
// number, with no "$", followed by a plural noun ("up to 20 items", "pay 5 items"), as CAP and PAY read it. The value
// itself is still read only from CAP's and PAY's strict forms (maxPriceOf), each of which this count includes.
// An amount with its unit (USDG, USD, dollars) is a price, never a count, and a preposition or an adverb ending in s
// ("towards", "versus", "across") is no plural noun: "at most 1 USDG towards it, at most 5" names it twice (0.4.3,
// GHSA-rx3r-692q-572q; 0.4.1 left the unit out of the count and read "towards" as a noun, so 5 was the most to pay).
const PRICE_SHAPED = /\b(?:(?:at most|max(?:imum)?|up to|no more than)\s*|pay\s+)(\$\s*)?(\d+)([.,]\d+)?(?!\d|[.,]\d)(\s*(?:usdg|usd|dollars?)\b)?(?:[ \t]+([a-z]+))?/gi;
const NOT_A_NOUN = new Set(["plus", "unless", "thanks", "less", "this", "its", "his", "has", "was", "does", "yes", "always", "perhaps", "besides", "afterwards", "sometimes",
  "thus", "towards", "versus", "across", "whereas", "upwards", "downwards", "onwards", "backwards", "forwards", "regardless", "nevertheless", "ours", "yours", "theirs", "hers"]);
const countNoun = (w) => !!w && /^[a-z]{2,}s$/i.test(w) && !NOT_A_NOUN.has(w.toLowerCase());
const priceShaped = (t) => [...t.matchAll(PRICE_SHAPED)].filter((m) => m[1] || m[3] || m[4] || !countNoun(m[5]));
const sticky = (re, t, at) => { re.lastIndex = at; return re.exec(t); };
// the words of a clause from `at`, at most five, to quote back what was not clear
const CLAUSE = /^(?:[^.,;:!?\r\n]|[.,](?=\d))*/;
const firstWords = (t, at) => t.slice(at).match(CLAUSE)[0].match(/^\S+(?:[ \t]+\S+){0,4}/)[0];

/**
 * What PRIORS_PAY_X402 pays, if the message is one plain instruction: { url, maxPrice, borrow (null when none is
 * named), body (null when none) }; otherwise { unclear: what was not clear, url? }. The message, its one JSON request
 * body taken out (bodyOf), holds no markup (MARKUP), no underscore and no letter, digit or mark outside ASCII outside
 * its URL (NOT_PLAIN), no quotation mark but an apostrophe and a URL's own quotes (quotedOf), no question and no one
 * else's words reported (askedOf), no braces outside its URL, exactly one URL (https, and the one paid,
 * with no words joined to it: paidUrlOf), a pay verb, no
 * loan or repayment, no "USD" or "dollars", no negation but "don't borrow" (and its plain spellings) or "no more than",
 * at most one mention of borrowing (an amount in USDG, or "don't borrow"), and the most to pay exactly once; and each
 * of its sentences starts with the instruction, after nothing but a greeting, "please", one of `names` (the agent's
 * own) or a condition (openingOf).
 */
export function payInstructionOf(text, { names = [] } = {}) {
  const t = String(text || "");
  const b = bodyOf(t);
  if (b && b.error) return { unclear: b.error };
  const outside = without(t, b ? objectsOf(t).filter((o) => o.json).map((o) => [o.start, o.end]) : []);
  const markup = markupOf(outside);
  if (markup) return { unclear: `it holds ${markup}` };
  const urls = urlSpans(outside), words = without(outside, urls);
  const plain = notPlainOf(words);
  if (plain) return { unclear: plain };
  if (/[{}]/.test(words)) return { unclear: "it holds braces that are not the request body" };
  if (urls.length !== 1) return { unclear: urls.length ? `it names ${urls.length} URLs: name only the one to pay` : "it names no https URL outside the request body" };
  // the URL it counted, as it pays it (paidUrlOf); urlOf, which reads the same URL, must agree (GHSA-rx3r)
  const paid = paidUrlOf(outside.slice(urls[0][0], urls[0][1]));
  if (paid.unclear) return { unclear: paid.unclear };
  const url = paid.url;
  if (urlOf(t) !== url) return { unclear: "where its URL ends is not clear: put a space after the URL" };
  const quoted = quotedOf(outside, urls);
  if (quoted) return { unclear: quoted, url };
  const asked = askedOf(words, outside.slice(urls[0][0], urls[0][1]));
  if (asked) return { unclear: asked, url };
  if (!PAY_VERB.test(words)) return { unclear: "it does not say to pay (pay, buy, call or fetch)", url };
  if (/\b(?:repay\w*|loans?|lend\w*)\b|\bpay\s+(?:it\s+)?back\b/i.test(words)) return { unclear: "it names a loan or a repayment too: one instruction per message", url };
  // USD and dollars are not plain USDG: an instruction naming them is refused, never read as USDG ("$" and a bare
  // amount are USDG, as "USDG" itself), joined to its amount too ("at most 1USD", "1dollars"): there is no word boundary
  // between a digit and a letter, so 0.4.3 read those as USDG (GHSA-vww7-2cfg-4228)
  const usd = words.match(/(?:\b|(?<=\d))(?:usd|dollars?)\b/i);
  if (usd) return { unclear: `it names "${usd[0]}": amounts are in USDG; write "at most 0.10" or "borrow up to 5 USDG"`, url };
  const mentions = [...words.matchAll(/\bborrow\w*/gi)];
  if (mentions.length > 1) return { unclear: "it mentions borrowing more than once", url };
  let rest = words, borrow = null;
  if (mentions.length) {
    const at = mentions[0].index;
    // the no-borrow phrase (the one mention is its "borrow"), with no number after it in its clause: "never borrow 5"
    // is not clear
    const no = words.match(NO_BORROW);
    const plainNo = no && !/\d/.test(words.slice(no.index + no[0].length).match(CLAUSE)[0]) ? no : null;
    const amount = plainNo ? null : sticky(BORROW_AMOUNT, words, at);
    if (!plainNo && !amount) return { unclear: `"${firstWords(words, at)}" is not a borrow in USDG: write "borrow up to 5", or "don't borrow"`, url };
    const m = plainNo || amount;
    rest = without(words, [[m.index, m.index + m[0].length]]);
    borrow = plainNo ? 0 : num(amount[1]);
  }
  const neg = rest.replace(/\bno more than\b/gi, "at most").match(NEGATION);
  if (neg) return { unclear: `it holds a negation ("${neg[0]}") other than "don't borrow": say plainly what to pay and whether to borrow`, url };
  const prices = priceShaped(rest);
  if (prices.length > 1) return { unclear: `it names the most to pay ${prices.length} times: name it once`, url };
  // The values paid are the ones the rule read, in its own words (GHSA-vww7, GHSA-xrx8): the most to pay from the words
  // less the borrow phrase it matched, the borrow from that phrase. 0.4.0 to 0.4.3 read both again from the whole message
  // (maxPriceOf, borrowOf), whose cut differed: a borrow the rule counted was dropped, and its "up to 1" read as the most
  // to pay. Those readers must still read the same values, or the message is not clear (as urlOf must agree on the URL,
  // GHSA-rx3r).
  const maxPrice = priceIn(rest);
  if (!prices.length || maxPrice === null || maxPrice <= 0) return { unclear: `it names no most to pay for ${url}: say it, for example "at most 0.10"`, url };
  if (maxPriceOf(t) !== maxPrice || (mentions.length ? borrowOf(t) : null) !== borrow) {
    return { unclear: "the most to pay or the borrow does not read the same way twice: put a space between each amount and the words around it, and after the request body", url };
  }
  // the URL taken out but the prose's own marks at its end kept, so "<url>. Maybe borrow up to 5" is two sentences
  const [s, e] = urls[0], span = outside.slice(s, e);
  const opening = openingOf(outside.slice(0, s) + " " + span.slice(urlInSpan(span).length) + outside.slice(e), PAY_OPENS, "pay, buy, call, fetch or borrow, or the price", names);
  if (opening) return { unclear: opening, url };
  return { url, maxPrice, borrow, body: b ? b.body : null };
}

/**
 * What PRIORS_REPAY repays, if the message is one plain instruction: { loanId }, otherwise { unclear }. The message
 * holds no markup (MARKUP), no underscore and no letter, digit or mark outside ASCII (NOT_PLAIN), no quotation mark but
 * an apostrophe (quotedOf), no question and no one else's words reported (askedOf), no braces and no URL, says to
 * repay ("repay", "pay back"), holds no negation, names no borrow or price, and names exactly one loan ("loan 50900",
 * "loan #50900") and no other number; and each of its sentences starts with "repay" or "pay back", after nothing but a
 * greeting, "please", one of `names` (the agent's own) or a condition (openingOf).
 */
export function repayInstructionOf(text, { names = [] } = {}) {
  const t = String(text || "");
  const markup = markupOf(t);
  if (markup) return { unclear: `it holds ${markup}` };
  const plain = notPlainOf(t);
  if (plain) return { unclear: plain };
  const quoted = quotedOf(t);
  if (quoted) return { unclear: quoted };
  const asked = askedOf(t);
  if (asked) return { unclear: asked };
  if (/[{}]/.test(t)) return { unclear: "it holds braces" };
  if (urlSpans(t).length) return { unclear: "it names a URL: a repayment names only its loan" };
  if (!/\brepay\b|\bpay\s+(?:it\s+)?back\b/i.test(t)) return { unclear: "it does not say to repay" };
  const neg = t.match(NEGATION);
  if (neg) return { unclear: `it holds a negation ("${neg[0]}"): say plainly which loan to repay` };
  if (/\bborrow\w*/i.test(t) || CAP.test(t)) return { unclear: "it names a borrow or a price too: one instruction per message" };
  const loans = [...t.matchAll(/\bloan\s*#?\s*\d{1,12}\b/gi)];
  if (loans.length !== 1) return { unclear: loans.length ? `it names ${loans.length} loans: name only the one to repay` : "it names no loan, as \"loan 50900\"" };
  if (/\d/.test(without(t, [[loans[0].index, loans[0].index + loans[0][0].length]]))) return { unclear: "it holds a number other than the loan's" };
  const opening = openingOf(t, REPAY_OPENS, "repay, or pay back", names);
  if (opening) return { unclear: opening };
  return { loanId: loanIdOf(t) };
}
