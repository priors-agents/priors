// @priors/plugin-elizaos: Priors credit for elizaOS agents. Four actions over the two Priors MCP servers (priors.js):
// read another agent's repayment record, read the agent's own line, pay an x402 URL that borrows the gap when the
// wallet is short, and repay a loan. Every amount and URL comes from the user's own message (parse.js); a payment
// borrows only when the message names the most to borrow, or, with the agent's PRIORS_AUTO_BORROW_USD set, on its own
// within that setting (a message saying not to borrow never does). A JSON body in the message is sent with POST (a
// chat completion bought over x402). The caps, the host allowlist and the signing are @priors/mcp's own. The two money
// actions answer only the operator's elizaOS entities (PRIORS_OWNER_ENTITY_IDS): in a room, a message is from whoever
// spoke in it, not from the agent's operator (GHSA-p29w). And they act only on a plain instruction, read whole
// (payInstructionOf, repayInstructionOf): any other message is refused with what was not clear, nothing masked or
// guessed. And one message is one instruction: the money actions act on it once, however often elizaOS runs them on it
// (once.js).
import { priorsOf } from "./priors.js";
import { oncePerMessage } from "./once.js";
import { urlOf, agentIdOf, payInstructionOf, repayInstructionOf } from "./parse.js";

const textOf = (message) => String((message && message.content && message.content.text) || "");

/** The entities whose messages may move the agent's money: PRIORS_OWNER_ENTITY_IDS (the agent's settings, else the
 * process env), comma-separated elizaOS entity ids, or "*" for anyone (the operator's own choice); none when unset. */
function operatorsOf(runtime) {
  const v = runtime && typeof runtime.getSetting === "function" ? runtime.getSetting("PRIORS_OWNER_ENTITY_IDS") : undefined;
  const raw = String(v ?? process.env.PRIORS_OWNER_ENTITY_IDS ?? "").trim();
  return raw === "*" ? "*" : new Set(raw.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean));
}
/** Whether this message's sender may move the agent's money. */
function fromOperator(runtime, message) {
  const ops = operatorsOf(runtime);
  if (ops === "*") return true;
  const who = message && message.entityId ? String(message.entityId).toLowerCase() : "";
  return !!who && ops.has(who);
}
/** The agent's own names (its elizaOS character's name and username): the operator may address it before an
 * instruction ("Eliza, pay ..."); any other name there is someone else's words. */
const namesOf = (runtime) => [runtime && runtime.character && runtime.character.name, runtime && runtime.character && runtime.character.username]
  .filter((n) => typeof n === "string" && n.trim());
/** The refusal a money action gives any other sender (nothing is sent). */
function notOperator(runtime) {
  const set = operatorsOf(runtime) !== "*" && operatorsOf(runtime).size > 0;
  return set
    ? "Nothing was paid or repaid: this agent moves money only for its operator (PRIORS_OWNER_ENTITY_IDS)."
    : "Nothing was paid or repaid: this agent moves money only for its operator, and none is set. Set PRIORS_OWNER_ENTITY_IDS to the operator's elizaOS entity ids (comma-separated), or to * to let anyone in its rooms make it pay.";
}

// what a refusal asks for instead
const PAY_PLAINLY = "Write one plain instruction, for example \"Pay https://seller.example/report at most 0.10, borrow up to 5\" (or \"don't borrow\"), with nothing quoted, in code or in markup; a JSON request body may follow it.";
const REPAY_PLAINLY = "Write one plain instruction, for example \"Repay loan 50900\", with nothing quoted, in code or in markup.";

/** What a money action answers when its message was acted on already; `did`: "paid" or "repaid". */
const alreadyActedOn = (did) => `Nothing more was ${did}: this message was acted on already, and one message is one instruction, whatever the first run came to, a refusal included (its own answer says). To do it again, the operator sends the instruction again as a new message; an edited message is the same message.`;
/** One money call for `message`, the first time it is acted on for this agent's wallet; else null. */
const callOnce = (runtime, message, tool, args) => oncePerMessage(message, () => priorsOf(runtime).walletId(), () => priorsOf(runtime).wallet(tool, args));

/** Answer through the callback and as the action's result. */
async function answer(callback, action, ok, text, data = {}) {
  if (typeof callback === "function") await callback({ text, actions: [action] });
  return { success: ok, text, data: { actionName: action, ...data } };
}

export const agentRecordAction = {
  name: "PRIORS_AGENT_RECORD",
  similes: ["CHECK_AGENT_RECORD", "AGENT_REPAYMENT_RECORD", "PRIORS_RECORD"],
  description: "Read an ERC-8004 agent's repayment record on Priors (its line, repaid and late loans, defaults, score) before paying or hiring it. Needs the agent id in the message, as #1234.",
  validate: async (_runtime, message) => agentIdOf(textOf(message)) !== null && /record|repa|default|reliab|trust|check|score/i.test(textOf(message)),
  handler: async (runtime, message, _state, _options, callback) => {
    const id = agentIdOf(textOf(message));
    const r = await priorsOf(runtime).read("agent_record", { agent_id: id });
    return answer(callback, "PRIORS_AGENT_RECORD", r.ok, r.text, { agentId: id });
  },
  examples: [[
    { name: "{{user1}}", content: { text: "Before we pay it, check agent #9233's record on Priors." } },
    { name: "{{agentName}}", content: { text: "Agent #9233 has repaid 2 loans and never defaulted.", actions: ["PRIORS_AGENT_RECORD"] } },
  ]],
};

export const creditStatusAction = {
  name: "PRIORS_CREDIT_STATUS",
  similes: ["MY_CREDIT_LINE", "PRIORS_LINE", "OPEN_LOANS"],
  description: "Read this agent's own Priors credit line on Robinhood Chain: what is available, what is drawn, its open loans and their due dates.",
  validate: async (_runtime, message) => !urlOf(textOf(message)) && /credit line|my line|\bline\b|open loans?|what (do )?i owe|due/i.test(textOf(message)),
  handler: async (runtime, _message, _state, _options, callback) => {
    const r = await priorsOf(runtime).wallet("credit_status", {});
    return answer(callback, "PRIORS_CREDIT_STATUS", r.ok, r.text);
  },
  examples: [[
    { name: "{{user1}}", content: { text: "How much is left on my Priors line, and what is due?" } },
    { name: "{{agentName}}", content: { text: "Your line is 5 USDG; 4.90 is available and one loan is due on 6 November.", actions: ["PRIORS_CREDIT_STATUS"] } },
  ]],
};

export const payX402Action = {
  name: "PRIORS_PAY_X402",
  similes: ["PAY_X402", "PAY_HTTP_402", "BUY_API_CALL"],
  description: "Pay an HTTP 402 (x402) URL in USDG from this agent's wallet, with GET, or with POST when the message gives a JSON body (a chat completion, for one). If the wallet is short, it borrows the gap from the agent's Priors line, when the message names the most to borrow, or, with the agent's PRIORS_AUTO_BORROW_USD set, on its own within that setting while Autopay covers the loan. The message must name the URL and the most to pay, and come from the agent's operator (PRIORS_OWNER_ENTITY_IDS). Real money.",
  // offered for any operator message with an https URL and a pay word, so that one it cannot read whole is answered
  // with what was not clear
  validate: async (runtime, message) => fromOperator(runtime, message) && /https:\/\/\S/i.test(textOf(message)) && /\bpay|buy|call|fetch/i.test(textOf(message)),
  handler: async (runtime, message, _state, _options, callback) => {
    if (!fromOperator(runtime, message)) return answer(callback, "PRIORS_PAY_X402", false, notOperator(runtime), {});
    // one plain instruction, read whole, or nothing is paid (parse.js payInstructionOf; the README's "What the money
    // actions accept")
    const p = payInstructionOf(textOf(message), { names: namesOf(runtime) });
    if (p.unclear) return answer(callback, "PRIORS_PAY_X402", false, `Nothing was paid: ${p.unclear}. ${PAY_PLAINLY}`, p.url ? { url: p.url } : {});
    const { url, maxPrice, borrow, body } = p;
    // a borrow the message names, 0 included, is passed as said; none named leaves it to @priors/mcp's own setting
    const args = { url, max_price_usd: maxPrice, ...(borrow !== null ? { max_borrow_usd: borrow } : {}), ...(body ? { method: "POST", body } : {}) };
    const r = await callOnce(runtime, message, "pay_url", args);
    if (!r) return answer(callback, "PRIORS_PAY_X402", false, alreadyActedOn("paid"), { url });
    return answer(callback, "PRIORS_PAY_X402", r.ok, r.text, { url, maxPrice, maxBorrow: borrow ?? 0, ...(body ? { method: "POST" } : {}) });
  },
  examples: [[
    { name: "{{user1}}", content: { text: "Pay https://api.priors.trade/v1/report/1234 at most 0.05, borrow up to 5 if the wallet is short." } },
    { name: "{{agentName}}", content: { text: "Paid 0.03 USDG; the wallet was short, so it borrowed 5 USDG, the pool's minimum loan, from the Priors line (loan #50900, due 6 November).", actions: ["PRIORS_PAY_X402"] } },
  ], [
    { name: "{{user1}}", content: { text: "Buy one chat completion from https://models.example/v1/chat/completions at most 0.02: {\"model\": \"…\", \"messages\": [{\"role\": \"user\", \"content\": \"Summarise x402 in one line.\"}]}" } },
    { name: "{{agentName}}", content: { text: "Paid 0.02 USDG to models.example with POST; the model answered: \"x402 lets an API charge per call over HTTP 402.\"", actions: ["PRIORS_PAY_X402"] } },
  ]],
};

export const repayAction = {
  name: "PRIORS_REPAY",
  similes: ["REPAY_LOAN", "PAY_BACK_LOAN"],
  description: "Repay one of this agent's Priors loans in full (principal and fee) from its wallet. Needs the loan id in the message, as loan 50900, from the agent's operator (PRIORS_OWNER_ENTITY_IDS). Real money.",
  validate: async (runtime, message) => fromOperator(runtime, message) && /\bloan\s*#?\s*\d/i.test(textOf(message)) && /repay|pay (it )?back/i.test(textOf(message)),
  handler: async (runtime, message, _state, _options, callback) => {
    if (!fromOperator(runtime, message)) return answer(callback, "PRIORS_REPAY", false, notOperator(runtime), {});
    const p = repayInstructionOf(textOf(message), { names: namesOf(runtime) });
    if (p.unclear) return answer(callback, "PRIORS_REPAY", false, `Nothing was repaid: ${p.unclear}. ${REPAY_PLAINLY}`, {});
    const loan = p.loanId;
    const r = await callOnce(runtime, message, "repay", { loan_id: loan });
    if (!r) return answer(callback, "PRIORS_REPAY", false, alreadyActedOn("repaid"), { loanId: loan });
    return answer(callback, "PRIORS_REPAY", r.ok, r.text, { loanId: loan });
  },
  examples: [[
    { name: "{{user1}}", content: { text: "Repay loan 50900 now." } },
    { name: "{{agentName}}", content: { text: "Loan #50900 repaid: 5.011666 USDG.", actions: ["PRIORS_REPAY"] } },
  ]],
};

export const priorsPlugin = {
  name: "priors",
  description: "Priors credit for agents on Robinhood Chain: pay x402 APIs and borrow the gap in USDG from the agent's line, repay it, and read another agent's repayment record before paying it.",
  actions: [agentRecordAction, creditStatusAction, payX402Action, repayAction],
  providers: [],
  evaluators: [],
};

export default priorsPlugin;
