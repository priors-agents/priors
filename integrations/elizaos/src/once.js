// One message is one instruction: a message a money action has acted on is not acted on again, by either money action.
// elizaOS runs every action the model lists on the same message (an action's similes are its names too), and in its
// multi-step mode picks again after reading the last answer, so how often a handler runs on one message is the model's
// choice; what the operator asked for is one payment.

/** How many finished messages are remembered, the last ones. One still being handled is kept beyond that. */
export const MAX_REMEMBERED = 10_000;
/** The runs of each message: [{ wallet, ended }], in the order they came. By the message's id; elizaOS hands every action
 * the same object, so a message with no id is known by that object, for as long as it exists.
 * SHORTCUT: kept in this process's memory, so a message a connector delivers again after a restart is acted on again,
 * once. Upgrade when the plugin has a place to keep state, or on a report of it. */
const byId = new Map(), byObject = new WeakMap();

/**
 * Runs `act` if this is the first run of `message` for its wallet, and answers what it answers; else null, with nothing
 * done. `wallet()` is a promise of the wallet's name (it must not reject). The run takes its place before anything is
 * awaited, so of two runs at the same moment the first one acts. The message is used up whatever `act` comes to: only
 * the server knows what it signed before it failed, and a refusal that signed nothing costs the operator one message.
 */
export async function oncePerMessage(message, wallet, act) {
  const id = String(message.id ?? ""), store = id ? byId : byObject, key = id || message;
  const runs = store.get(key) ?? [], before = [...runs], mine = { wallet: wallet(), ended: false };
  runs.push(mine);
  store.set(key, runs);
  // nothing above is awaited
  try {
    const me = await mine.wallet;
    for (const run of before) {
      if (await run.wallet !== me) continue;
      runs.splice(runs.indexOf(mine), 1); // it did nothing, so there is nothing of it to remember
      return null;
    }
    return await act();
  } finally {
    mine.ended = true;
    if (id) forget(id);
  }
}

/** `id` counts as the newest from the moment its last run ends; then the oldest finished ones past the limit go. */
function forget(id) {
  const runs = byId.get(id);
  if (runs && runs.every((r) => r.ended)) { byId.delete(id); byId.set(id, runs); }
  let over = byId.size - MAX_REMEMBERED;
  for (const [k, r] of byId) {
    if (over <= 0) break;
    if (r.every((x) => x.ended)) { byId.delete(k); over--; }
  }
}
