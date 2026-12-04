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
# Each entry is a credential this project actually handles. A private key and a transaction hash are both
# 0x + 64 hex and cannot be told apart by shape, so a bare shape rule would fire on every legitimate tx hash and
# teach everyone to ignore it. The rules below match assignment, which is what a real leak looks like.
# ⛔ ONE list, used by BOTH the tracked-file scan and the history scan below. When they were two lists, the
# history expression silently omitted the OpenAI and AWS patterns, so a key committed and later deleted passed
# `--history` clean while remaining permanently retrievable from a public repo. A partial scan that prints "ok"
# is worse than no scan.
CRED_LABELS=(
  "assigned EVM private key"
  "assigned hex mnemonic"
  "Cloudflare API token"
  "Anthropic API key"
  "OpenAI API key"
  "GitHub token"
  "AWS access key id"
  "private key PEM block"
)
# The first rule names any variable ending in KEY, Key or key, not a list of names: a list of three (PRIVATE_KEY,
# privateKey, private_key) let PRIORS_KEY, the v2 tooling's own key variable, through, in tracked files and in history.
# A public key is no secret: a match whose name ends in a public-key form (pubkey, pub_key, publicKey, public_key, any
# case) is skipped by that rule only, in tracked files and in history (PUBLIC_KEY_NAME_RE). An SLH-DSA-128 public key is
# 32 bytes, a private key's shape, and ERC-8373 key bindings carry them (pq_pubkey, secp256k1_pubkey, publicKey).
CRED_PATTERNS=(
  '[A-Za-z0-9_]*(KEY|Key|key)["'"'"']?[[:space:]]*[:=][[:space:]]*["'"'"']?(0x)?[a-fA-F0-9]{64}'
  '(MNEMONIC|mnemonic)["'"'"']?[[:space:]]*[:=][[:space:]]*["'"'"']?(0x)?[a-fA-F0-9]{64}'
  'cfat_[A-Za-z0-9_-]{20,}'
  'sk-ant-[A-Za-z0-9_-]{20,}'
  'sk-(proj-)?[A-Za-z0-9_-]{32,}'
  'gh[pousr]_[A-Za-z0-9]{30,}'
  'AKIA[0-9A-Z]{16}'
  'BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY'
)
PUBLIC_KEY_NAME_RE='^[A-Za-z0-9_]*(pub_?key|public_?key)["'"'"']?[[:space:]]*[:=]'

# The files with a match of <re> that is not a public key's name (grep -o: each match on its own; counted, not grep -q).
key_files() {  # key_files <extended-regex>
  git ls-files -z | xargs -0 grep -lIE -- "$1" 2>/dev/null | while IFS= read -r f; do
    [ "$(grep -ohIE -- "$1" "$f" | grep -cviE -- "$PUBLIC_KEY_NAME_RE")" -gt 0 ] && echo "$f"
  done
}

shape() {  # shape <label> <extended-regex> [skip public-key names]
  local label="$1" re="$2" skip="${3:-}" hits
  if [ -n "$skip" ]; then hits=$(key_files "$re"); else hits=$(git ls-files -z | xargs -0 grep -lIE -- "$re" 2>/dev/null); fi
  if [ -n "$hits" ]; then
    say_bad "$label is present in:"
    echo "$hits" | sed 's/^/    /'
  else
    say_ok "no $label in tracked files"
  fi
}

for i in "${!CRED_PATTERNS[@]}"; do
  if [ "$i" -eq 0 ]; then shape "${CRED_LABELS[$i]}" "${CRED_PATTERNS[$i]}" skip-public-key-names
  else shape "${CRED_LABELS[$i]}" "${CRED_PATTERNS[$i]}"; fi
done

# The one word mnemonic that is allowed here: anvil's own published test phrase, used only on chain 31337.
# Any *other* 12-or-more-word BIP-39-looking phrase assigned to a mnemonic variable is a real finding. One rule, used by
# the tracked-file check here and by the history scan below (which once read CRED_PATTERNS only, so a phrase committed
# and removed passed --history clean). Its result is read from the output, not from a grep -q's status: under pipefail a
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
  echo "  .. scanning every blob in history against all ${#CRED_PATTERNS[@]} credential patterns, the word mnemonic rule and the BIP-39 phrase rule"
  # Built from the same array as the tracked-file scan, so the two can never drift apart again.
  history_re=$(IFS='|'; echo "${CRED_PATTERNS[*]}")
  # Counted, not `grep -q`: a grep -q that stops at its first match kills the `git cat-file` feeding it with SIGPIPE on
  # a blob larger than the pipe, and under pipefail the pipeline then reads as "no match" (a key at the top of a 300 KB
  # file passed --history clean).
  hits=$(git rev-list --objects --all 2>/dev/null | awk '{print $1}' | \
    while read -r obj; do
      [ "$(git cat-file -t "$obj" 2>/dev/null)" = "blob" ] || continue
      # each match on its own (grep -o), a public key's name skipped as in the tracked-file scan: no other pattern's
      # match starts with such a name
      creds=$(git cat-file -p "$obj" 2>/dev/null | grep -oIE "$history_re" | grep -cviE -- "$PUBLIC_KEY_NAME_RE")
      words=$(git cat-file -p "$obj" 2>/dev/null | grep -hIE "$WORD_RE" | grep -cvF "$PUBLIC_PHRASE")
      if [ "${creds:-0}" -gt 0 ] || [ "${words:-0}" -gt 0 ]; then
        echo "$obj"
      fi
    done)
  if [ -n "$hits" ]; then
    say_bad "credential-shaped content in historical blob(s):"
    echo "$hits" | sed 's/^/    /'
  else
    say_ok "no credential-shaped content anywhere in history"
  fi
  # The phrase rule over the same blobs, in one pass: `git cat-file --batch` streams each blob to the one Node process
  # (its status, not an early-exit reader's, is the pipeline's: it reads the stream to the end).
  phrase_out=$(git rev-list --objects --all | cut -d' ' -f1 | git cat-file --batch-check='%(objectname) %(objecttype)' | \
    awk '$2 == "blob" { print $1 }' | git cat-file --batch | node scripts/phrase-shape.mjs --batch 2>&1)
  phrase_report $? "$phrase_out" "historical blob(s)"
fi

echo
if [ "$fail" -eq 0 ]; then echo "clean: safe to publish"; else echo "FAILED: do not publish"; fi
exit "$fail"
