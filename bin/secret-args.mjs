// What the CLIs refuse on their command line before anything runs: a secret, in any argument or spread over several by
// the shell (an unquoted phrase). Every argument is read, not only the ones that take a key: free text such as
// `--uri` is written on chain, where anyone can read it for good, and any argument lands in shell history.
//   - a private key: 64 hex digits not part of a longer run, glued to other text too (PRIORS_KEY=0x…, key:0x…, a URL;
//     GHSA-w247, GHSA-h9vj), as @priors/mcp's looksLikeKey reads it;
//   - a key written in groups (GHSA-6rm6): hex pairs as a byte dump prints them, xxd's groups of four, a C array
//     (0x11, 0x22, …), two halves: groups of hex digits, each a whole word, split by whitespace, colons, commas or
//     semicolons, together 64 digits or more with a digit and a letter among them (a list of decimal numbers is not one);
//   - a BIP-39 recovery phrase by its shape (GHSA-6rm6): twelve or more varied words of the BIP-39 English list in a
//     row, the publish guard's rule (scripts/phrase-shape.mjs); anvil's public test phrase is not a secret.
// The phrase rule is loaded here, once: when it cannot load (the file missing) or cannot be used (its word list not the
// published one, which it reports when first called), every command line answers "unchecked" and the CLIs refuse to run.
// SHORTCUT: other spellings pass (a base64 key, a key split by hyphens or dots, a phrase in another BIP-39 language or
// joined by hyphens). Ceiling: the spellings above. Upgrade trigger: a report, or a user pasting another one.
let phraseRuns = null;
try {
  ({ phraseRuns } = await import("../scripts/phrase-shape.mjs"));
} catch {
  phraseRuns = null;
}

const KEY = /(^|[^0-9a-fA-F])(0x)?[0-9a-fA-F]{64}($|[^0-9a-fA-F])/;
const GROUPS = /(?<![0-9A-Za-z])(?:0[xX])?[0-9a-fA-F]{1,63}(?![0-9A-Za-z])(?:[\s,:;]+(?:0[xX])?[0-9a-fA-F]{1,63}(?![0-9A-Za-z]))+/g;

const groupedKey = (text) =>
  (text.match(GROUPS) || []).some((run) => {
    const digits = run.split(/[\s,:;]+/).map((g) => g.replace(/^0x/i, "")).join("");
    return digits.length >= 64 && /[0-9]/.test(digits) && /[a-fA-F]/.test(digits);
  });

/** "key", "phrase" or null for these arguments (process.argv.slice(2)); "unchecked" when the phrase rule did not load. */
export function secretOnCommandLine(args) {
  if (!phraseRuns) return "unchecked";
  const text = args.map(String).join(" ");
  if (KEY.test(text) || groupedKey(text)) return "key";
  try {
    return phraseRuns(text).length ? "phrase" : null;
  } catch {
    return "unchecked";
  }
}
