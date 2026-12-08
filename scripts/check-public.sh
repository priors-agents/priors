#!/usr/bin/env bash
# Fail if this repo is not safe to be public.
#
#   bash scripts/check-public.sh           tracked files only (fast; this is what CI runs)
#   bash scripts/check-public.sh --history every blob in every commit, too
#
# Two independent checks, because they catch different mistakes:
#
#   1. Shape matching for credentials. A checker that hardcodes the literal secrets it hunts for is itself the
#      leak, so this matches the *shape* of a key being assigned to a key-shaped name. `$PRIVATE_KEY`
#      references and the `0x` placeholder in .env.example correctly do not match.
#   2. An inventory rule. This repo is the public half of a larger private one; the failure that actually
#      matters is a file being copied across that was never meant to ship.
#
# Exit 0 clean, 1 if anything is found.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

fail=0
history=0
[ "${1:-}" = "--history" ] && history=1

say_ok()   { echo "  ok: $1"; }
say_bad()  { echo "LEAK: $1"; fail=1; }

# ---------------------------------------------------------------- 1. credential shapes
# Each rule is a credential this project actually handles. A checker that hardcodes the literal secrets it hunts for is
# itself the leak, so the rules match the *shape* of a credential. They are ONE list, scripts/secret-shape.mjs (Node, no
# dependency), read by BOTH the tracked-file scan here and the history scan below, and by the private repository's push
# gate. ⛔ When the two scans had two lists, the history expression silently omitted the OpenAI and AWS patterns, so a
# key committed and later deleted passed `--history` clean while remaining permanently retrievable from a public repo.
# A partial scan that prints "ok" is worse than no scan.
# A private key and a transaction hash are both 0x + 64 hex and cannot be told apart by shape, so a bare shape rule would
# fire on every legitimate tx hash and teach everyone to ignore it. The key rules match assignment, which is what a real
# leak looks like: to any name ending in KEY, Key or key (a list of three names let PRIORS_KEY, the v2 tooling's own key
# variable, through: GHSA-5j4c), in any layout a file can carry, not one line (the value on the next line in JS, YAML or
# JSON, a space or a tab after the opening quote, a YAML block, a line continuation, JSON escaped in a string: GHSA-2r2h).
# A name ending in a public-key form (pubkey, pub_key, publicKey, public_key, any case) is no secret and is skipped: an
# SLH-DSA-128 public key is 32 bytes, a private key's shape, and ERC-8373 key bindings carry them. The formats: the
# self-naming prefixes anywhere (cfat_, sk-ant-, sk-, gh*_, github_pat_, AKIA, a PEM block, a JSON Web Token, a Telegram
# bot token), and, assigned to a name of their kind, an AWS secret access key, a classic GitHub token (40 hex), a
# Cloudflare Global API Key (37 hex) and a base64 private key (GHSA-f77h). It names the file and the line, never the
# value. A scan that cannot run fails this check.
secret_report() {  # secret_report <status> <output> <where>
  local status="$1"
  # Node exits 1 too when it cannot load the rule: a 1 is a finding only if every line is one of the rule's own (counted).
  if [ "$status" = 1 ] && [ "$(printf '%s\n' "$2" | grep -cvE ' \(value not printed\)$')" -gt 0 ]; then
    status=2
  fi
  case "$status" in
    0) say_ok "no credential (a key or mnemonic assigned in any layout, a token, a secret key) in $3" ;;
    1) say_bad "credential-shaped content in $3:"; echo "$2" | sed 's/^/    /' ;;
    *) say_bad "the credential rule could not run (exit $1; it needs Node and scripts/secret-shape.mjs):"; echo "$2" | sed 's/^/    /' ;;
  esac
}
secret_out=$(git ls-files -z | node scripts/secret-shape.mjs --files0 2>&1)
secret_report $? "$secret_out" "tracked files"

# The one word mnemonic that is allowed here: anvil's own published test phrase, used only on chain 31337.
# Any *other* 12-or-more-word BIP-39-looking phrase assigned to a mnemonic variable is a real finding. One rule, used by
# the tracked-file check here and by the history scan below (which once read the credential patterns only, so a phrase
# committed and removed passed --history clean). Its result is read from the output, not from a grep -q's status: under pipefail a
# grep -q that stops early can make the pipeline read as "no match".
WORD_RE='(MNEMONIC|mnemonic)[^=:]*[:=][^"'"'"']*["'"'"']([a-z]+ ){11,}[a-z]+'
PUBLIC_PHRASE="test test test test test test test test test test test junk"
if [ -n "$(git ls-files -z | xargs -0 grep -hIE "$WORD_RE" 2>/dev/null | grep -vF "$PUBLIC_PHRASE")" ]; then
  say_bad "a word mnemonic other than anvil's public test phrase is assigned in a tracked file"
else
  say_ok "no non-public word mnemonic assigned in tracked files"
fi

# The phrase rule: a BIP-39 phrase by its shape, twelve or more varied words of the BIP-39 list in a row, whatever it is
# called and however it is laid out. The rule above needs a mnemonic-named variable and the phrase on one line, so
# SEED_PHRASE=..., a JSON "phrase", a word list, a YAML block or one word per line passed it; it stays, for a phrase of
# words outside that list under such a name. The list and the rule are scripts/phrase-shape.mjs (Node, no dependency),
# which names the file and line, never the words. A scan that cannot run fails this check.
phrase_report() {  # phrase_report <status> <output> <where>
  local status="$1"
  # Node exits 1 too when it cannot load the rule (a missing or broken file): a 1 is a finding only if every line is one
  # of the rule's own. Counted, not grep -q (see the history scan below).
  if [ "$status" = 1 ] && [ "$(printf '%s\n' "$2" | grep -cvE ' words of the BIP-39 list in a row \(not printed\)$')" -gt 0 ]; then
    status=2
  fi
  case "$status" in
    0) say_ok "no BIP-39 phrase in $3 (anvil's public test phrase excepted)" ;;
    1) say_bad "a BIP-39 phrase (12 or more varied words of its list in a row) in $3:"; echo "$2" | sed 's/^/    /' ;;
    *) say_bad "the BIP-39 phrase rule could not run (exit $1; it needs Node and scripts/phrase-shape.mjs):"; echo "$2" | sed 's/^/    /' ;;
  esac
}
phrase_out=$(git ls-files -z | node scripts/phrase-shape.mjs --files0 2>&1)
phrase_report $? "$phrase_out" "tracked files"

# ---------------------------------------------------------------- 2. inventory
# Paths that must never be tracked here, whatever .gitignore currently says. `.gitignore` protects against
# accident; this protects against `git add -f` and against a future edit to .gitignore.
forbidden=(
  ".env"
  "cloudflare"
  "wallet.json"
  "deployments/31337.json"
  "deployments/score-clusters.json"  # Score v2's clusters list stays private (docs/SCORE-v2.md, "Clusters")
  "docs/plans"    # agent working state: plans, buildouts and session notes are not the product
  "docs/builds"
  "docs/prd"
  "docs/reports"
  ".annotations"
  ".pilot"
  ".claude"
  "CLAUDE.md"
  "web"          # the site lives in the private repo and must not be published from here
  "sim"
  "api"
  "brand"
  "dist"
  "node_modules"
  ".wrangler"
)
for path in "${forbidden[@]}"; do
  if git ls-files --error-unmatch -- "$path" >/dev/null 2>&1 || [ -n "$(git ls-files -- "$path/" 2>/dev/null)" ]; then
    say_bad "'$path' is tracked and must not be in a public repo"
  fi
done
say_ok "no forbidden path is tracked"

# Every tracked top-level entry must be one this repo declares. A new one is not automatically wrong — it is
# something a human has to look at before it goes public.
allowed_top="AGENTS.md README.md LICENSE SECURITY.md BOUNTY.md package.json package-lock.json foundry.toml remappings.txt glama.json gemini-extension.json GEMINI.md llms-install.md .env.example .gitignore .gitmodules .claude-plugin .github bin deployments docs integrations lib packages script scripts sdk skills src test"
while read -r entry; do
  [ -z "$entry" ] && continue
  case " $allowed_top " in
    *" $entry "*) ;;
    *) say_bad "undeclared top-level entry '$entry' — add it to allowed_top in this script once you have checked it is publishable" ;;
  esac
done < <(git ls-files | cut -d/ -f1 | sort -u)
say_ok "every tracked top-level entry is declared"

# ---------------------------------------------------------------- 3. history (opt-in)
# A secret removed in a later commit is still public once the repo is. Scans every blob that ever existed.
if [ "$history" -eq 1 ]; then
  echo "  .. scanning every blob in history against the credential rule, the word mnemonic rule and the BIP-39 phrase rule"
  # The word mnemonic rule, blob by blob. Counted, not `grep -q`: a grep -q that stops at its first match kills the
  # `git cat-file` feeding it with SIGPIPE on a blob larger than the pipe, and under pipefail the pipeline then reads as
  # "no match" (a key at the top of a 300 KB file passed --history clean).
  hits=$(git rev-list --objects --all 2>/dev/null | awk '{print $1}' | \
    while read -r obj; do
      [ "$(git cat-file -t "$obj" 2>/dev/null)" = "blob" ] || continue
      words=$(git cat-file -p "$obj" 2>/dev/null | grep -hIE "$WORD_RE" | grep -cvF "$PUBLIC_PHRASE")
      if [ "${words:-0}" -gt 0 ]; then
        echo "$obj"
      fi
    done)
  if [ -n "$hits" ]; then
    say_bad "a word mnemonic other than anvil's public test phrase in historical blob(s):"
    echo "$hits" | sed 's/^/    /'
  else
    say_ok "no non-public word mnemonic anywhere in history"
  fi
  # The credential rule and the phrase rule over the same blobs, each in one pass: `git cat-file --batch` streams each
  # blob to the one Node process (its status, not an early-exit reader's, is the pipeline's: it reads the stream to the
  # end). The credential rule is the tracked-file scan's own file, so the two can never drift apart again.
  blobs() { git rev-list --objects --all | cut -d' ' -f1 | git cat-file --batch-check='%(objectname) %(objecttype)' | \
    awk '$2 == "blob" { print $1 }' | git cat-file --batch; }
  secret_out=$(blobs | node scripts/secret-shape.mjs --batch 2>&1)
  secret_report $? "$secret_out" "historical blob(s)"
  # The phrase rule over the same blobs, in one pass: `git cat-file --batch` streams each blob to the one Node process
  # (its status, not an early-exit reader's, is the pipeline's: it reads the stream to the end).
  phrase_out=$(blobs | node scripts/phrase-shape.mjs --batch 2>&1)
  phrase_report $? "$phrase_out" "historical blob(s)"
fi

echo
if [ "$fail" -eq 0 ]; then echo "clean: safe to publish"; else echo "FAILED: do not publish"; fi
exit "$fail"
