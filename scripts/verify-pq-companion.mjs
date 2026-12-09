// Check a Priors Score note's ERC-8373 companion offline: no network, nothing asked of Priors (ops/pq-binding-runbook.md).
//
//   node scripts/verify-pq-companion.mjs --binding <record or statement .json> --companion <companion .json>
//        (--file <the note's file> | --feedback-uri <the note's data: URI> | --feedback-hash 0x…)
//        [--cutoff <unix> --note-time <unix> [--binding-time <unix>]] [--json]
//
//   --binding    the attester's binding: the ceremony's public record (its `statement`), or the statement itself; the
//                key is taken from it, never from the companion
//   --companion  what GET /api/attest-companion?hash=<feedbackHash> answers (a reader saves it once)
//   the note     its file's bytes (the decoded feedbackURI of its NewFeedback event: scripts/verify-attestation.mjs reads
//                it from the chain), its data: URI, or its feedbackHash; from bytes, feedbackHash = keccak256(bytes) is
//                recomputed here, and the message checked is that one, never the companion's declaration
//   --cutoff     the reader's own ERC-8373 cutoff (unix seconds), with --note-time (the note's block time) and
//                --binding-time (the binding's anchor block time; omitted: none anchored): the verdict of the cutoff
//                rule for one binding (sdk/pq-binding.mjs cutoffVerdict)
//
// It checks the binding statement (ERC-8373's admission and member formats), that the companion names that binding
// (its content-address) and algorithm, and the SLH-DSA signature over the note's feedbackHash (FIPS 205, pure mode,
// empty context; Node's OpenSSL). It does not check the binding's anchor or its genesis possession (the ceremony's
// `check`, and the anchor's transaction, do), nor the note's evidence (scripts/verify-attestation.mjs does).
// Exit: 0 verified (and admitted, with --cutoff), 1 refuted or refused, 2 unverifiable.
import fs from "node:fs";
import { ethers } from "ethers";
import { verifyCompanion, cutoffVerdict, contentAddress } from "../sdk/pq-binding.mjs";
import { decodeFeedbackURI } from "../sdk/attestation.mjs";
import { slhVerify } from "../sdk/pq-slh-node.mjs";

const args = process.argv.slice(2);
const opt = (f) => { const i = args.indexOf(f); return i < 0 ? null : args.splice(i, 2)[1]; };
const flag = (f) => { const i = args.indexOf(f); if (i < 0) return false; args.splice(i, 1); return true; };
const asJson = flag("--json");
const bindingArg = opt("--binding"), companionArg = opt("--companion"), fileArg = opt("--file"), uriArg = opt("--feedback-uri"), hashArg = opt("--feedback-hash");
const cutoff = opt("--cutoff"), noteTime = opt("--note-time"), bindingTime = opt("--binding-time");
const usage = () => { console.error("usage: node scripts/verify-pq-companion.mjs --binding <file> --companion <file> (--file <file> | --feedback-uri <data:…> | --feedback-hash 0x…) [--cutoff <unix> --note-time <unix> [--binding-time <unix>]] [--json]"); process.exit(64); };
if (!bindingArg || [fileArg, uriArg, hashArg].filter((x) => x != null).length !== 1) usage();
const readJson = (f) => JSON.parse(fs.readFileSync(f, "utf8"));

const b = readJson(bindingArg);
// the ceremony's record carries the exact JCS text; a bare statement is checked as its JCS
const statement = typeof b.statementJcs === "string" ? b.statementJcs : b.statement || b;
const companion = companionArg ? readJson(companionArg) : null;
let feedbackHash;
if (hashArg) feedbackHash = String(hashArg).toLowerCase();
else {
  const bytes = fileArg ? new Uint8Array(fs.readFileSync(fileArg)) : decodeFeedbackURI(uriArg);
  if (!bytes) { console.error("the note's bytes could not be read"); process.exit(64); }
  feedbackHash = ethers.keccak256(bytes);
}
const r = verifyCompanion({ statement, companion, feedbackHash, verify: slhVerify });
const out = { feedbackHash, binding: contentAddress(statement), evidence: r.evidence, reason: r.reason };
let code = r.evidence === "verified" ? 0 : r.evidence === "refuted" ? 1 : 2;
if (cutoff != null) {
  const v = cutoffVerdict({ t: noteTime == null ? null : Number(noteTime), bindingTime: bindingTime == null ? null : Number(bindingTime), cutoff: Number(cutoff), companion: r.evidence });
  out.cutoff = { cutoff: Number(cutoff), ...v };
  code = v.decision === "admit" ? 0 : v.evidence === "unverifiable" ? 2 : 1;
}
if (asJson) console.log(JSON.stringify(out, null, 1));
else {
  console.log(`note ${feedbackHash}\nbinding ${out.binding}\ncompanion: ${r.evidence}${r.reason ? ` (${r.reason})` : ""}`);
  if (out.cutoff) console.log(`cutoff ${out.cutoff.cutoff}: ${out.cutoff.decision} (${out.cutoff.state || "no state"}, ${out.cutoff.rule}, evidence ${out.cutoff.evidence})`);
}
process.exit(code);
