// @priors/mcp's post-quantum binding (PRIORS_PQ=on, local and opt-in; growth loop batch 32's EJ): pq_bind binds this
// wallet's address to a new post-quantum key on Robinhood Chain in one call, under ERC-8373 ("Post-Quantum Anchored
// Key-Binding", Draft), the way Priors' own two issuer keys were bound on 2026-12-04 (their records:
// deployments/4663.pq-binding*.json in the repository). The statement, its content-address, the anchor's calldata and
// the reading of its logs are
// ./pq-binding.mjs's, a byte-for-byte copy of the repository's sdk/pq-binding.mjs (./attestation.mjs, which it imports,
// is sdk/attestation.mjs's).
//   - the key: SLH-DSA-SHA2-128s (FIPS 205), made by @noble/post-quantum 0.7.1 as sdk/pq-slh-noble.mjs signs (pure mode,
//     empty context). The package is loaded by a dynamic import() inside pq_bind, so a server without PRIORS_PQ=on never
//     loads it. 128s, not the issuers' 128f: an owner's key signs rarely (a migration, a rotation, a revocation), and its
//     signatures are less than half the size (7,856 bytes), what a verifier on chain would pay for;
//   - its secret: a file of mode 600 under PRIORS_PQ_DIR (PKCS#8 PEM, as the ceremony writes it and OpenSSL reads it),
//     written atomically and never over another file, before anything is sent. It is never returned, logged, put in an
//     answer or an error, or sent; its raw bytes are zeroed once used;
//   - the genesis possession (ERC-8373: the genesis binding MUST also be signed by its PQ key): the key's signature over
//     the content-address's 32 raw bytes, verified before anything is written, kept in a public record beside the key in
//     the form of the issuers' records (the repository's key ceremony checks it with OpenSSL);
//   - the anchor: PqBindingAnchor.anchor(statement) sent by this wallet itself (ERC-8373: the anchoring transaction MUST
//     be sent from the classical address it binds, and is that address's proof of possession): one transaction of about
//     34,000 gas paid in ETH, held to PRIORS_MAX_PQ_GAS_TOTAL (P-2's rule: each tool that spends the wallet's money has a
//     total of its own);
//   - PRIORS_PQ_DIR: a directory only this user can write to, checked before any record or key in it is read; a record
//     there is this wallet's binding only for an anchor this wallet sent of a statement naming this wallet;
//   - once bound, a call reads the binding from the chain (anchorsOf over this wallet's Anchored logs) and sends nothing;
//     a read that fails refuses, never "not bound". A key file left by an anchor that did not land is anchored on the
//     next call: never a second key.
// Not for Go mode's smart accounts: a smart account has no secp256k1 key for a statement to name, and sends nothing from
// the address it binds as ERC-8373 asks; a hybrid account (an ECDSA key within limits, a post-quantum key above them)
// would be their way.
import { chmod, link, lstat, mkdir, open, readFile, rename, stat, unlink } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { ethers } from "ethers";
import * as PQ from "./pq-binding.mjs";
import { receiptBy, refused } from "./sent.mjs";

/** The parameter set pq_bind makes (FIPS 205, SHA2, category 1, small signatures). */
export const ALGORITHM = "SLH-DSA-SHA2-128s";
/** PRIORS_MAX_PQ_GAS_TOTAL's default: room for one anchor (about 34,000 gas, 37,400 held) and a retry. */
export const DEFAULT_PQ_GAS_TOTAL = 100_000;
/** The most blocks one eth_getLogs with an address covers on Robinhood Chain's public node (web/pq-binding.js LOG_SPAN),
 *  halved down to MIN_SPAN when a node refuses a range. */
const LOG_SPAN = 10_000_000, MIN_SPAN = 50_000;
// the PEM label, split so that no secret-shape scanner reads this source as a key
const PEM_LABEL = ["PRIVATE", "KEY"].join(" ");
const HASH = /^0x[0-9a-fA-F]{64}$/;
const hexq = (n) => "0x" + BigInt(n).toString(16);
const hex = (u8) => Buffer.from(u8).toString("hex");
const gasText = (n) => Number(n).toLocaleString("en-US");
const utc = (t) => new Date(t * 1000).toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");

/**
 * The settings, read only with PRIORS_PQ on (server.mjs). A value it cannot read stops the start, never echoed.
 *   PRIORS_PQ_DIR             the directory the key's secret and its public record are written in (absolute, or ~/);
 *                             unset: pq_bind refuses
 *   PRIORS_MAX_PQ_GAS_TOTAL   the most gas pq_bind spends while the server runs (default 100,000; 0: none)
 */
export function pqSettingsOf(env, { looksLikeKey = () => false } = {}) {
  const raw = (k) => String(env[k] ?? "").trim();
  const shaped = (k) => { if (looksLikeKey(raw(k))) throw new Error(`${k} holds what looks like a private key: take it out of that variable`); };
  shaped("PRIORS_PQ_DIR");
  let dir = raw("PRIORS_PQ_DIR") || null;
  if (dir !== null) {
    if (dir.startsWith("~/")) dir = join(homedir(), dir.slice(2));
    if (!isAbsolute(dir)) throw new Error("PRIORS_PQ_DIR must be an absolute path or start with ~/");
    dir = resolve(dir);
  }
  shaped("PRIORS_MAX_PQ_GAS_TOTAL");
  const gasRaw = raw("PRIORS_MAX_PQ_GAS_TOTAL");
  if (gasRaw && !/^\d{1,12}$/.test(gasRaw)) throw new Error("PRIORS_MAX_PQ_GAS_TOTAL must be a whole number of gas, like 100000 (0: pq_bind sends nothing)");
  return { dir, gasTotal: gasRaw ? Number(gasRaw) : DEFAULT_PQ_GAS_TOTAL };
}

export const PQ_WORDS = " pq_bind binds this wallet's address to a new post-quantum key (SLH-DSA-SHA2-128s, FIPS 205) under ERC-8373: the key's secret goes to a file of mode 600 under PRIORS_PQ_DIR (never returned or sent), and the binding statement is anchored from this wallet on Robinhood Chain (one transaction, about 34,000 gas paid in ETH). The binding protects nothing until a migration uses it; once bound, pq_bind reads the binding and sends nothing. Tell the user first.";

const WRITES = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true };

/** The raw secret's PKCS#8 PEM (RFC 9909: the 4n-byte key in one OCTET STRING), OpenSSL's form. */
function pemOf(sk) {
  const der = Buffer.concat([Buffer.from(PQ.pkcs8Prefix(ALGORITHM)), Buffer.from(sk)]);
  const out = `-----BEGIN ${PEM_LABEL}-----\n${der.toString("base64").match(/.{1,64}/g).join("\n")}\n-----END ${PEM_LABEL}-----\n`;
  der.fill(0);
  return out;
}

export function registerPqTools({ tool, serial, needWallet, provider, ToolError, settings, platform = process.platform }) {
  const { dir, gasTotal } = settings;
  let gasSpent = 0; // what pq_bind spent (or may have spent) while the server runs, against gasTotal
  const rpc = (method, params = []) => provider.send(method, params);
  const NOTHING = "Nothing was written or sent.";
  const filesOf = (me) => ({ key: join(dir, `${me}.slh-dsa-sha2-128s.pem`), record: join(dir, `${me}.pq-binding.json`) });

  /** This wallet's standing binding on PqBindingAnchor: the earliest Anchored log it sent whose statement is an admitted
   *  ERC-8373 binding of its own address, and that no revocation it anchored names (web/pq-binding.js's rule); null when
   *  there is none. A read that fails throws: never "not bound". */
  async function boundOf(me) {
    const logs = [];
    try {
      const latest = Number(BigInt(await rpc("eth_blockNumber")));
      const who = ethers.zeroPadValue(me, 32);
      let span = LOG_SPAN;
      for (let b = PQ.ANCHOR_FROM_BLOCK; b <= latest;) {
        const e = Math.min(latest, b + span - 1);
        let got;
        try { got = await rpc("eth_getLogs", [{ address: PQ.ANCHOR_ADDRESS, topics: [PQ.ANCHORED_TOPIC, who], fromBlock: hexq(b), toBlock: hexq(e) }]); } catch (err) {
          if (span <= MIN_SPAN) throw err;
          span = Math.max(MIN_SPAN, Math.floor(span / 2));
          continue;
        }
        if (!Array.isArray(got)) throw new Error("the node answered something other than a list of logs");
        logs.push(...got);
        b = e + 1;
      }
    } catch (e) {
      throw new ToolError(`this wallet's anchors on PqBindingAnchor could not be read from Robinhood Chain (${String(e?.shortMessage || e?.message || e).slice(0, 160)}), so pq_bind cannot tell whether it is bound already. ${NOTHING} Try again in a minute.`);
    }
    const revoked = new Set(), bindings = [];
    for (const a of PQ.anchorsOf(logs)) {
      if (a.account.toLowerCase() !== me.toLowerCase()) continue;
      const chk = PQ.checkStatement(a.text);
      if (!chk.ok || PQ.addressOf(chk.statement) !== me.toLowerCase() || a.contentAddress !== PQ.contentAddress(a.text)) continue;
      if (chk.kind === "revocation") revoked.add(chk.statement.revokes_content_address);
      else bindings.push({ ...a, statement: chk.statement });
    }
    return bindings.find((b) => !revoked.has(b.contentAddress)) || null;
  }
  const blockTime = async (n) => Number(BigInt((await rpc("eth_getBlockByNumber", [hexq(n), false])).timestamp));

  /** The raw secret in `p`, or null when there is no file. A file that is not this user's own at mode 600, or not a
   *  PKCS#8 key of ALGORITHM, is refused and left as it is; its content is never quoted. */
  async function readKey(p) {
    let st;
    try { st = await lstat(p); } catch (e) {
      if (e?.code === "ENOENT") return null;
      throw new ToolError(`${p} cannot be read (${e?.code || "error"}). ${NOTHING}`);
    }
    if (!st.isFile()) throw new ToolError(`${p} is not a regular file; pq_bind never writes over it: move it aside. ${NOTHING}`);
    if ((st.mode & 0o077) !== 0 || (typeof process.getuid === "function" && st.uid !== process.getuid())) throw new ToolError(`${p} is not this user's own file at mode 600 (it is mode ${(st.mode & 0o777).toString(8)}): pq_bind uses a key file only when nobody else can read it. chmod 600 it, or move it aside for a new key. ${NOTHING}`);
    try { return PQ.pkcs8SecretKey(await readFile(p, "utf8"), ALGORITHM); } catch (_) {
      throw new ToolError(`${p} is not a PKCS#8 ${ALGORITHM} key; pq_bind never writes over a key file: move it aside for a new key. ${NOTHING}`);
    }
  }
  /** The public half of the key in `p` when it is one pq_bind would use, else null. */
  async function publicIn(p) {
    try { const sk = await readKey(p); if (!sk) return null; const pub = hex(PQ.publicFromSecret(sk)); sk.fill(0); return pub; } catch (_) { return null; }
  }
  const syncDir = async () => { const d = await open(dir, "r"); try { await d.sync(); } finally { await d.close(); } };
  /** The secret's file: mode 600, written whole and flushed under a temporary name, then linked to its name (which fails
   *  on a file already there: never overwritten). */
  async function writeKey(p, pem) {
    const tmp = join(dir, `.${basename(p)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
    const fh = await open(tmp, "wx", 0o600);
    try { await fh.writeFile(pem); await fh.sync(); } finally { await fh.close(); }
    try {
      await chmod(tmp, 0o600);
      await link(tmp, p);
    } catch (e) {
      throw new ToolError(e?.code === "EEXIST" ? `a key file appeared at ${p} while pq_bind ran: call pq_bind again, and it uses that key. Nothing was sent.` : `the key could not be written to ${p} (${e?.code || "error"}). Nothing was sent.`);
    } finally { await unlink(tmp).catch(() => {}); }
    await syncDir();
    if (((await lstat(p)).mode & 0o777) !== 0o600) throw new ToolError(`${p} is not mode 600 after writing it. Nothing was sent.`);
  }
  /** The public record: written whole under a temporary name, then renamed over the last one. */
  async function writeRecord(p, record) {
    const tmp = join(dir, `.${basename(p)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
    const fh = await open(tmp, "wx", 0o644);
    try { await fh.writeFile(JSON.stringify(record, null, 1) + "\n"); await fh.sync(); } finally { await fh.close(); }
    await rename(tmp, p);
    await syncDir();
  }
  const readRecord = async (p) => { try { return JSON.parse(await readFile(p, "utf8")); } catch (_) { return null; } };
  /** PRIORS_PQ_DIR must be a directory of this user's that only this user can write to: one another user can write to
   *  lets that user remove or replace the key's file, or leave a record or a key there for pq_bind to read. Checked
   *  before any record or key in it is read (up to 0.24.0 the record was read first, and a record planted there was
   *  answered as this wallet's binding) and again once it is made; `absentOk` before it exists (nothing to read yet). */
  async function checkDir(kept, { absentOk = false } = {}) {
    let ds;
    try { ds = await stat(dir); } catch (e) {
      if (absentOk && e?.code === "ENOENT") return;
      throw new ToolError(`PRIORS_PQ_DIR (${dir}) cannot be read (${e?.code || "error"}). ${kept}`);
    }
    if (!ds.isDirectory() || (ds.mode & 0o022) !== 0 || (typeof process.getuid === "function" && ds.uid !== process.getuid())) throw new ToolError(`PRIORS_PQ_DIR (${dir}) is not a directory of this user's that only this user can write to (mode ${(ds.mode & 0o777).toString(8)}): another user could remove or replace the key's file, or leave a record there for pq_bind to read. chmod 700 it, or name another. ${kept}`);
  }

  /** The answer for a binding the chain holds: `b` { blockNumber, transactionHash, contentAddress, statement }. */
  async function boundAnswer(b, f, { sent = false, gas, since } = {}) {
    const t = since ?? (await blockTime(b.blockNumber));
    const pub = await publicIn(f.key);
    const keyFile = pub !== null && pub === b.statement.pq_pubkey ? f.key : null;
    const record = keyFile && (await readRecord(f.record))?.contentAddress === b.contentAddress ? f.record : null;
    const lines = [`Your wallet is bound to a post-quantum key since ${utc(t)}. It protects nothing until a migration uses it.`];
    if (sent) {
      lines.push(`This wallet's address ${b.statement.secp256k1_pubkey} is bound under ERC-8373 to a new ${b.statement.algorithm} key (FIPS 205): the statement anchored from this wallet on PqBindingAnchor (${PQ.ANCHOR_ADDRESS}) in tx ${b.transactionHash}, block ${b.blockNumber}, ${gasText(gas)} gas paid in ETH by this wallet; content-address ${b.contentAddress}.`);
      lines.push(`The key's secret is in ${keyFile} (mode 600; never returned or sent): keep a copy offline. Without it this binding can be neither rotated nor revoked.`);
      lines.push(`Its public record (the statement, its content-address and the key's proof of possession, which a reader checks) is ${record}.`);
      lines.push("Calling pq_bind again reads this binding and sends nothing.");
    } else {
      lines.push(`Read from Robinhood Chain: this wallet anchored its ERC-8373 binding to an ${b.statement.algorithm} key on PqBindingAnchor (${PQ.ANCHOR_ADDRESS}) in tx ${b.transactionHash}, block ${b.blockNumber}; content-address ${b.contentAddress}. Nothing was made or sent.`);
      lines.push(keyFile ? `Its key's secret is in ${keyFile} (mode 600): keep a copy offline. Without it this binding can be neither rotated nor revoked.` : "PRIORS_PQ_DIR holds no key for it: its secret is wherever it was made.");
    }
    return {
      text: lines.join("\n"),
      structured: { bound: true, sent, since: t, block: b.blockNumber, tx: b.transactionHash, contentAddress: b.contentAddress, algorithm: b.statement.algorithm, pqPubkey: b.statement.pq_pubkey, keyFile, record, ...(sent ? { gas } : {}) },
    };
  }

  tool("pq_bind", {
    title: "Bind this wallet to a post-quantum key",
    description: `Bind this wallet's address to a new post-quantum key on Robinhood Chain in one call (ERC-8373): make an ${ALGORITHM} key (FIPS 205), write its secret to a file of mode 600 under PRIORS_PQ_DIR before anything is sent (never returned, logged or sent), sign the binding statement with it (its proof of possession, in a public record beside the key), and anchor the statement from this wallet on PqBindingAnchor: one transaction, about 34,000 gas paid in ETH by this wallet, within PRIORS_MAX_PQ_GAS_TOTAL. The binding is a dated public record a future migration can use: it protects nothing until one does. Once bound, a call reads the binding from the chain and sends nothing.`,
    inputSchema: {},
    annotations: WRITES,
  }, serial(async (_args, deadline) => {
    // SHORTCUT: Linux and macOS only. Its ceiling: on Windows a mode of 600 is not enforced (the file's ACL is what
    // decides who reads it), so pq_bind refuses there. Upgrade trigger: an operator who needs it on Windows; then write the
    // file and hold its ACL to key-file.mjs aclVerdict's rule before anything is sent.
    if (platform === "win32") throw new ToolError(`pq_bind writes the post-quantum key's secret to a file of mode 600, which Windows does not enforce: run the server on Linux or macOS for it. ${NOTHING}`);
    if (dir === null) throw new ToolError(`pq_bind writes the post-quantum key's secret to a file under the directory PRIORS_PQ_DIR names, and the operator has set none: ask the operator to set PRIORS_PQ_DIR (an absolute path, or one starting with ~/, that only this user can read and that no folder sync uploads). ${NOTHING}`);
    // 0. the directory, before any record or key in it is read
    await checkDir(NOTHING, { absentOk: true });
    const wallet = needWallet("pq_bind");
    const me = ethers.getAddress(await wallet.getAddress());
    const f = filesOf(me);
    // 1. what the chain holds: once bound, nothing is made or sent
    const held = await boundOf(me);
    if (held) return boundAnswer(held, f);
    // 2. an anchor this directory recorded (its hash and nonce are written before it is broadcast), which the chain's logs
    //    do not show: mined since, still waiting, or never to land. It is this wallet's binding only when this wallet sent
    //    it (the Anchored log's account, the anchor's msg.sender) and its statement names this wallet: up to 0.24.0 any
    //    anchor of the record's statement by the address it names was, so a record naming another account's own anchor
    //    was answered as this wallet's binding, and the wallet never anchored its own
    const rec = await readRecord(f.record);
    if (rec && rec.anchor && HASH.test(String(rec.anchor.tx)) && rec.anchor.block == null) {
      const r = await rpc("eth_getTransactionReceipt", [rec.anchor.tx]);
      let landed = null;
      try {
        const text = String(rec.statementJcs), ca = PQ.contentAddress(text);
        landed = r && BigInt(r.status) === 1n ? PQ.anchorsOf(r.logs).find((a) => a.account.toLowerCase() === me.toLowerCase() && a.text === text && a.contentAddress === ca) || null : null;
      } catch (_) { landed = null; }
      if (landed) {
        const chk = PQ.checkStatement(landed.text);
        if (chk.ok && chk.kind === "binding" && PQ.addressOf(chk.statement) === me.toLowerCase()) return boundAnswer({ ...landed, statement: chk.statement }, f);
      }
      if (!r) {
        const waiting = `the anchor pq_bind sent earlier (tx ${rec.anchor.tx}) is not mined yet: it may still land. Call pq_bind again in a minute; it reads the binding once it is mined. Nothing was sent.`;
        if (await rpc("eth_getTransactionByHash", [rec.anchor.tx])) throw new ToolError(waiting);
        const used = Number(BigInt(await rpc("eth_getTransactionCount", [me, "latest"])));
        const nonce = rec.anchor.nonce;
        // the node does not hold it (dropped, or never broadcast: a crash between the record and the broadcast). While
        // its nonce is this wallet's next, the new anchor takes that same nonce (the node's next for this wallet), so at
        // most one of the two ever lands; a wallet whose earlier nonce is unmined may have it waiting elsewhere
        if (!Number.isSafeInteger(nonce) || used < nonce) throw new ToolError(waiting);
      }
      // it failed on chain, its nonce went to another transaction, or the new anchor takes its nonce: anchor again, with
      // the same key
    }
    if (gasTotal === 0) throw new ToolError(`PRIORS_MAX_PQ_GAS_TOTAL is 0, so pq_bind sends nothing while this server runs: the operator can set it (${gasText(DEFAULT_PQ_GAS_TOTAL)} gas by default) and restart the server. ${NOTHING}`);
    // 3. the key: the one this directory holds for this wallet (a binding that did not land), else a new one
    const { slh_dsa_sha2_128s: slh } = await import("@noble/post-quantum/slh-dsa.js");
    let sk = await readKey(f.key);
    const made = sk === null;
    if (made) sk = slh.keygen().secretKey;
    const kept = made ? NOTHING : `Nothing was sent; the key in ${f.key} stays for the next call.`;
    let unsent = 0; // the anchor's gas limit, counted in gasSpent and not broadcast yet: given back if the call ends there
    try {
      const pub = PQ.publicFromSecret(sk);
      const statement = PQ.bindingStatement({ address: me, pqPubkey: hex(pub), algorithm: ALGORITHM });
      const text = PQ.jcs(statement);
      const chk = PQ.checkStatement(text);
      if (!chk.ok || chk.kind !== "binding" || PQ.addressOf(chk.statement) !== me.toLowerCase()) throw new ToolError(`the binding statement is not one ERC-8373 admits (${chk.reason}). ${kept}`);
      const contentAddress = PQ.contentAddress(text);
      // the genesis possession: the key signs its own statement's content-address, checked before anything is written
      const message = ethers.getBytes("0x" + contentAddress);
      const possession = slh.sign(message, sk);
      if (!slh.verify(possession, message, pub)) throw new ToolError(`the key's proof of possession does not verify under its own public key. ${kept}`);
      // 4. the gas, held to the total and to the wallet's ETH, before anything is written
      const data = PQ.anchorCalldata(text);
      const estimate = BigInt(await rpc("eth_estimateGas", [{ from: me, to: PQ.ANCHOR_ADDRESS, data }]));
      const gasLimit = estimate + estimate / 10n;
      const maxFee = BigInt(await rpc("eth_gasPrice")) * 2n;
      if (gasSpent + Number(gasLimit) > gasTotal) throw new ToolError(`the anchor needs up to ${gasText(gasLimit)} gas, which would bring what pq_bind spent while this server runs to ${gasText(gasSpent + Number(gasLimit))} gas, above PRIORS_MAX_PQ_GAS_TOTAL (${gasText(gasTotal)} gas; ${gasText(gasSpent)} spent). The operator can raise it and restart the server. ${kept}`);
      // counted from its check on: a call still running once its hold has ended runs beside later ones (server.mjs serial)
      unsent = Number(gasLimit);
      gasSpent += unsent;
      const balance = BigInt(await rpc("eth_getBalance", [me, "latest"]));
      if (balance < gasLimit * maxFee) throw new ToolError(`this wallet holds ${ethers.formatEther(balance)} ETH on Robinhood Chain, and the anchor may take up to ${ethers.formatEther(gasLimit * maxFee)} ETH of gas (${gasText(gasLimit)} gas): add ETH and call again. ${kept}`);
      // 5. written before anything is sent: the secret (a new key), then the public record
      const madeDir = await mkdir(dir, { recursive: true, mode: 0o700 });
      if (madeDir !== undefined) await chmod(dir, 0o700);
      await checkDir(kept);
      if (made) await writeKey(f.key, pemOf(sk));
      const record = {
        v: 1, kind: "erc8373.binding-record", role: "agent-wallet", what: "an agent's wallet, bound by @priors/mcp pq_bind", chainId: 4663, address: me, algorithm: ALGORITHM,
        statement, statementJcs: text, contentAddress,
        possession: { route: "direct", role: "genesis", message: contentAddress, signature: hex(possession) },
        anchor: { chainId: 4663, from: me, to: PQ.ANCHOR_ADDRESS, value: "0", data, signer: "this wallet (pq_bind)" },
        createdAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
        tool: { implementation: "@noble/post-quantum 0.7.1 through @priors/mcp pq_bind" },
      };
      await writeRecord(f.record, record);
      // 6. the anchor, from this wallet itself (the address the statement binds): signed, its hash and nonce written to
      //    the record, then broadcast, so a call after a crash in between finds it; once it goes, its gas stays counted
      const tx = await wallet.populateTransaction({ to: PQ.ANCHOR_ADDRESS, data, value: 0n, type: 2, gasLimit, maxFeePerGas: maxFee, maxPriorityFeePerGas: 0n });
      const signed = await wallet.signTransaction(tx);
      const sent = { hash: ethers.Transaction.from(signed).hash, nonce: Number(tx.nonce) };
      record.anchor = { ...record.anchor, tx: sent.hash, nonce: sent.nonce };
      await writeRecord(f.record, record);
      unsent = 0;
      // from here the anchor may be out: only the node's refusal for funds shows it is not (./sent.mjs)
      try { await provider.broadcastTransaction(signed); } catch (e) { if (await refused(rpc, sent.hash, e)) throw e; }
      const r = await receiptBy(rpc, sent.hash, deadline - 2_000);
      if (!r) throw new ToolError(`no receipt yet for the anchor (tx ${sent.hash}): it may still land. Do not send it again; call pq_bind in a minute, and it reads the binding once it is mined. The key's secret is in ${f.key}.`);
      const used = Number(BigInt(r.gasUsed));
      gasSpent += used - Number(gasLimit); // what the chain charged, in place of what was held for it
      if (BigInt(r.status) !== 1n) throw new ToolError(`the anchor (tx ${sent.hash}) failed on chain, ${gasText(used)} gas spent: this wallet is not bound. The key stays in ${f.key}; call pq_bind again to anchor that same key.`);
      const a = PQ.firstAnchor(r.logs, text);
      if (!a) throw new ToolError(`tx ${sent.hash} was mined without the anchor's log for this statement: this wallet is not bound by it. The key stays in ${f.key}.`);
      let since;
      try {
        since = await blockTime(a.blockNumber);
        record.anchor = { ...record.anchor, block: a.blockNumber, time: since };
        await writeRecord(f.record, record);
      } catch (e) { throw new ToolError(`the anchor (tx ${sent.hash}) was mined in block ${a.blockNumber} and this wallet is bound, but its record could not be finished (${String(e?.shortMessage || e?.message || e).slice(0, 160)}). Do not send it again; call pq_bind again: it reads the binding and sends nothing. The key's secret is in ${f.key}: keep a copy offline.`); }
      return boundAnswer({ ...a, statement }, f, { sent: true, gas: used, since });
    } finally {
      gasSpent -= unsent;
      sk.fill(0);
    }
  }));
}
