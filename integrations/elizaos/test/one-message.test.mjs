// One message is one instruction. elizaOS runs every action the model lists on the same message, similes included, and in
// its multi-step mode picks again after reading the last answer, so a handler can run several times for one message the
// operator wrote. Nothing here reaches a chain.
//   node --test test/
import test from "node:test";
import assert from "node:assert/strict";
import plugin, { payX402Action, repayAction, creditStatusAction } from "../src/index.js";
import { priorsOf } from "../src/priors.js";

const OWNER = "11111111-1111-4111-8111-111111111111", OTHER = "99999999-9999-4999-8999-999999999999";
let nth = 0;
const freshKey = () => (++nth).toString(16).padStart(64, "b");
const id = () => `22222222-2222-4222-8222-${String(++nth).padStart(12, "0")}`;
const PAY = "Pay https://shop.example/report at most 1, don't borrow", REPAY = "Repay loan 50900";
const msg = (text = PAY, more = {}) => ({ id: id(), entityId: OWNER, content: { text }, ...more });

/** An agent of the wallet `key`; `answer(tool, n)` is what its n-th call is answered (a string, an Error to throw, or a promise). */
function agent({ key = freshKey(), answer = () => "Paid 1.00 USDG", settings = {} } = {}) {
  const calls = [], all = { PRIORS_KEY: key, PRIORS_OWNER_ENTITY_IDS: OWNER, ...settings };
  const runtime = { agentId: "agent-self", getSetting: (k) => all[k] };
  const connect = async () => ({ callTool: async ({ name, arguments: args }) => {
    calls.push({ name, args });
    const a = await answer(name, calls.length);
    if (a instanceof Error) throw a;
    return { content: [{ type: "text", text: a.text ?? a }], isError: !!a.isError };
  } });
  priorsOf(runtime, { connect, base: {}, keyOf: (env) => ({ key: env.PRIORS_KEY, problem: null }) });
  return { runtime, calls };
}
const pay = (a, m) => payX402Action.handler(a.runtime, m), repay = (a, m) => repayAction.handler(a.runtime, m);

test("the pay action run four times on one message, by its name or its similes, pays once; the other runs say so and what to do", async () => {
  const a = agent(), m = msg(), byName = (n) => plugin.actions.find((x) => x.name === n || x.similes.includes(n));
  const out = [];
  for (const n of ["PRIORS_PAY_X402", "PAY_X402", "PAY_HTTP_402", "BUY_API_CALL"]) out.push(await byName(n).handler(a.runtime, m));
  assert.deepEqual([a.calls.length, out.map((r) => r.success)], [1, [true, false, false, false]]);
  assert.match(out[1].text, /^Nothing more was paid: this message was acted on already/);
  assert.match(out[1].text, /send(s)? the instruction again as a new message/);
});

test("a repayment too: one message repays once", async () => {
  const a = agent({ answer: () => "Repaid loan #50900" }), m = msg(REPAY);
  const r = [await repay(a, m), await repay(a, m)];
  assert.deepEqual([a.calls.length, r[0].success, r[1].success], [1, true, false]);
  assert.match(r[1].text, /^Nothing more was repaid: this message was acted on already/);
});

test("one message is one instruction across the two money actions: edited from a payment into a repayment, it does nothing more", async () => {
  const a = agent(), m = msg();
  await pay(a, m);
  const r = await repay(a, { ...m, content: { text: REPAY } });
  assert.deepEqual([a.calls.map((c) => c.name), r.success], [["pay_url"], false], r.text);
});

test("two runs of one message at the same moment pay once: the message is taken before anything is awaited", async () => {
  const a = agent({ answer: () => new Promise((ok) => setTimeout(() => ok("Paid 1.00 USDG"), 20)) }), m = msg();
  const r = await Promise.all([pay(a, m), pay(a, m), pay(a, m)]);
  assert.deepEqual([a.calls.length, r.map((x) => x.success)], [1, [true, false, false]]);
});

test("two runtimes of one wallet given one message pay once; two wallets given it pay once each", async () => {
  const key = freshKey(), a = agent({ key }), b = agent({ key }), c = agent(), m = msg();
  const r = await Promise.all([pay(a, m), pay(b, { ...m }), pay(c, { ...m })]);
  assert.deepEqual([a.calls.length + b.calls.length, c.calls.length, r.map((x) => x.success)], [1, 1, [true, false, true]]);
});

test("a repayment is remembered for the wallet whichever server runs it: a second runtime with other settings does not repeat it", async () => {
  const key = freshKey(), a = agent({ key, settings: { PRIORS_AGENT_ID: "1" } }), b = agent({ key, settings: { PRIORS_AGENT_ID: "2" } }), m = msg(REPAY);
  await pay(a, msg()); // the wallet's server is a's
  assert.equal((await repay(b, m)).success, true);
  for (const x of [a, b]) assert.equal((await repay(x, { ...m })).success, false);
  assert.deepEqual([a.calls.map((c) => c.name), b.calls.map((c) => c.name)], [["pay_url"], ["repay"]]);
});

test("a run that was refused, threw, or never reached the server uses the message up too, and the second answer says the message is spent", async () => {
  for (const first of [{ text: "above the cap", isError: true }, new Error("Request timed out")]) {
    const a = agent({ answer: (_t, n) => (n === 1 ? first : "Paid 1.00 USDG") }), m = msg();
    assert.equal((await pay(a, m)).success, false);
    const r = await pay(a, m);
    assert.deepEqual([a.calls.length, r.success], [1, false], r.text);
    assert.match(r.text, /whatever the first run came to, a refusal included/);
    assert.equal((await pay(a, msg())).success, true, "the same words in a new message pay");
  }
});

test("a message refused before any money call was made is still good: not one plain instruction, or not from the operator", async () => {
  const a = agent(), m = msg("Pay https://shop.example/report");
  assert.match((await pay(a, m)).text, /^Nothing was paid: /);
  assert.equal((await pay(a, { ...m, content: { text: PAY } })).success, true, "completed by an edit, it pays, once");
  assert.equal((await pay(a, { ...m, content: { text: PAY } })).success, false);
  const n = msg(PAY, { entityId: OTHER });
  assert.equal((await pay(a, n)).success, false);
  assert.equal((await pay(a, { ...n, entityId: OWNER })).success, true, "someone else's run does not use up the operator's message");
  assert.equal(a.calls.length, 2);
});

test("an edited message keeps its id, so a new price or URL in it pays nothing more", async () => {
  const a = agent(), m = msg();
  await pay(a, m);
  const r = await pay(a, { ...m, content: { text: "Pay https://shop.example/other at most 0.5, don't borrow" } });
  assert.deepEqual([a.calls.length, r.success], [1, false], r.text);
});

test("a message with no id is known by the object elizaOS hands to each action: run again it pays once, and another such message pays", async () => {
  const a = agent(), m = msg(PAY, { id: undefined }), n = msg(PAY, { id: "" });
  await Promise.all([pay(a, m), pay(a, m)]); await pay(a, m);
  assert.equal(a.calls.length, 1);
  assert.equal((await pay(a, n)).success, true); assert.equal((await pay(a, n)).success, false);
  assert.equal(a.calls.length, 2);
});

test("the reads are not counted: the credit line can be read again on one message", async () => {
  const a = agent({ answer: () => "Your line is 5 USDG" }), m = msg("How much is left on my line?");
  for (let i = 0; i < 3; i++) assert.equal((await creditStatusAction.handler(a.runtime, m)).success, true);
});

test("the memory is bounded: the oldest finished message goes first, one still being handled never", async () => {
  const { MAX_REMEMBERED } = await import("../src/once.js");
  let finish;
  const slow = agent({ answer: () => new Promise((ok) => { finish = () => ok("Paid 1.00 USDG"); }) }), a = agent({ answer: () => "Paid" });
  const running = msg(), early = msg(), late = [];
  const going = pay(slow, running);
  await pay(a, early);
  for (let i = 0; i < MAX_REMEMBERED + 5; i++) { const m = msg(); late.push(m); await pay(a, m); }
  const n = a.calls.length;
  for (const m of [late.at(-1), late.at(-MAX_REMEMBERED + 5)]) assert.equal((await pay(a, m)).success, false, "a recent message is remembered");
  assert.equal(a.calls.length, n);
  assert.equal((await pay(a, early)).success, true, "the oldest finished one was let go, so the memory does not grow");
  assert.equal((await pay(slow, running)).success, false, "the one still being handled was not, though it is older");
  assert.equal(slow.calls.length, 1);
  finish(); assert.equal((await going).success, true);
  await pay(a, msg());
  assert.equal((await pay(slow, running)).success, false, "nor by the next message after it ended: it counts from its end");
});

test("runs that were refused are not kept: a message run again and again holds one run, the one that acted", async () => {
  const { oncePerMessage } = await import("../src/once.js");
  let asked = 0; // how often the wallet of a run on "w" is awaited
  const wallet = () => ({ then: (ok) => { asked++; ok("w"); } }), m = msg();
  assert.equal(await oncePerMessage(m, wallet, async () => "acted"), "acted");
  for (let i = 0; i < 50; i++) assert.equal(await oncePerMessage(m, wallet, async () => assert.fail("acted again")), null);
  asked = 0;
  assert.equal(await oncePerMessage(m, async () => "another", async () => "acted too"), "acted too");
  assert.equal(asked, 1, "a run for another wallet is compared with every run held: the one that acted");
});
