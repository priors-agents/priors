// The state file's lock (outstanding-<wallet>.json.lock in PRIORS_STATE_DIR), as server.mjs has held it since
// GHSA-wqww-vjpx-w8mq, in a module of its own so that every read-modify-write a server of the wallet makes in its state
// directory takes the same lock: the payments' record (server.mjs), the treasury's charges (./treasury-tools.mjs), and
// what leaves the wallet while a payment is recorded (server.mjs's outflows).
//
// The lock names its holder (this host, its pid, a random token), written as it is made, and only that holder removes
// it. No clock says a lock was abandoned (GHSA-wqww-vjpx-w8mq): its file time against this process's clock read a lock
// milliseconds old as one over 10 s old after a clock step (NTP, a resumed VM) or on a file server whose clock is
// behind, so a second server took it and wrote at the same time, one erasing the other's entry, and the first then
// removed the second's lock. A lock is taken over only when its holder is a process of this host no longer running,
// or once this process has seen that same lock for 10 s of its own monotonic clock, over its calls (a holder stopped
// that long, a pid reused, another host's lock, the empty lock of a server before this rule).
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { randomBytes } from "node:crypto";

/**
 * The lock at the path `lock` (its directory `dir`, made when missing): returns `locked(fn, { must })`, which runs `fn`
 * (synchronous: the lock is held only across synchronous code, so two calls of one process never contend) under it.
 * It waits up to 2 s (an async wait, never a blocking one); then `fn` runs without it, or with `must` it throws instead
 * (LOCK_HELD, or the file system's error), and `fn` does not run.
 */
export function stateLock(lock, dir) {
  const lockHost = hostname();
  let lockSeen = null; // the lock this process last found held, and when (performance.now()) it first found it
  const running = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e?.code === "EPERM"; } };
  /** The lock at `path`: which one it is (its file and its token, never its time against a clock), and whether its
   *  holder is a process of this host no longer running (in this process a lock never outlives a call). Throws if none. */
  function lockAt(path) {
    const st = statSync(path);
    let h = null;
    try { h = JSON.parse(readFileSync(path, "utf8")); } catch (_) { /* empty: being written, or an older server's */ }
    const pid = Number(h?.pid);
    return { id: `${st.dev}:${st.ino}:${st.mtimeMs}:${h?.token ?? ""}`, gone: h?.host === lockHost && Number.isSafeInteger(pid) && pid > 0 && (pid === process.pid || !running(pid)) };
  }
  /** Moves the lock `id` aside and removes it. If what moved is another lock by then (a server that took it over first
   *  and made its own), it is put back, unless a third took the name meanwhile: as sdk/tx-record.mjs's lockKey. */
  function takeOver(path, id) {
    const aside = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.stale`;
    try { renameSync(path, aside); } catch (e) { return e?.code === "ENOENT"; }
    try { if (lockAt(aside).id !== id) linkSync(aside, path); } catch (_) { /* a third took the name */ }
    rmSync(aside, { force: true });
    return true;
  }
  /** `fn` under the lock. `must` (a payment's record before it leaves): never without it, throws instead. */
  return async function locked(fn, { must = false } = {}) {
    const token = randomBytes(12).toString("hex");
    const start = performance.now();
    let held = false, failed = null;
    for (;;) {
      try { writeFileSync(lock, JSON.stringify({ host: lockHost, pid: process.pid, token }), { flag: "wx", mode: 0o600 }); held = true; break; } catch (e) {
        if (e?.code === "ENOENT") { try { mkdirSync(dir, { recursive: true, mode: 0o700 }); continue; } catch (m) { failed = m; break; } }
        if (e?.code !== "EEXIST") { failed = e; break; }
        let now;
        try { now = lockAt(lock); } catch (_) { continue; } // released meanwhile
        const t = performance.now();
        if (lockSeen?.id !== now.id) lockSeen = { id: now.id, at: t };
        if ((now.gone || t - lockSeen.at >= 10_000) && takeOver(lock, now.id)) continue;
        if (t - start > 2000) break;
        await new Promise((res) => setTimeout(res, 10));
      }
    }
    if (!held && must) throw failed ?? Object.assign(new Error("another process of this wallet held the state file's lock for more than 2 s"), { code: "LOCK_HELD" });
    try { return fn(); } finally {
      if (held) { try { if (JSON.parse(readFileSync(lock, "utf8")).token === token) rmSync(lock, { force: true }); } catch (_) { /* gone, or not ours */ } }
    }
  };
}
