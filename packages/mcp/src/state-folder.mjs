// The folder a wallet's records are kept in (PRIORS_STATE_DIR), chosen and checked once at the server's start.
//
// Set by the user, it is that folder: made when missing, checked with GHSA-52gp's rule (key-file.mjs's stateDirFaults;
// missingDirFaults when it can't be made), and nothing falls back. Unset, it was ~/.local/state/priors-mcp alone, and on
// an ordinary Ubuntu account that never passes: the umask there is 0002, so ~/.local is group-writable (0775), and every
// money tool refused. The rule is not loosened for it (the user's own group may hold other accounts: a mode shows neither
// an ACL nor a directory service's members). Instead, on Linux, a wallet with no records yet goes to ~/.priors-mcp (0700)
// when the usual folder fails only because of a folder above it.
//
// Records keep a payment from being signed twice and hold the day's counts, so which of the two is in use must never be
// guessed anew. The first server to choose leaves a link, ~/.priors-mcp/in-use, naming the one chosen, on accounts that
// use the usual folder too. Making a link either succeeds whole or finds one there, so servers started together agree
// on one folder; and it is not under ~/.local, so once it is there one who can write to ~/.local cannot rename
// ~/.local/state away and have the next server start from nothing in ~/.priors-mcp. The link decides which folder is
// used and nothing more: marked, the usual folder is checked and used exactly as before there was another. It is only
// ever read, never followed.
// SHORTCUT: @priors/mcp 0.26.0 and older know the usual folder only. Ceiling: with ~/.priors-mcp in use and ~/.local
// closed since, an older version of the package on the same wallet counts apart until the next start here, which finds
// records in both and refuses. Upgrade trigger: a report of the two run side by side.
//
// The link holds from the first start that makes it, not before: a wallet used with an older version whose records were
// moved away before then looks the same here as a new one, and is begun in ~/.priors-mcp. So until that folder holds a
// record the server says that its records start new there, and what to do when there were some (`note`). And only a
// folder left open is taken for a new wallet's: one on the way that is another user's, or can't be checked, is refused.
import * as nodeFs from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { missingDirFaults, stateDirFaults, wayTo } from "./key-file.mjs";

const { S_IFMT, S_IFREG } = nodeFs.constants, S_ISVTX = 0o1000; // the sticky bit, which node:fs doesn't name
const MARK = "in-use";
/** The link's two targets, read from ~/.priors-mcp: the usual folder, and this one. */
const USUAL = "../.local/state/priors-mcp", OWN = ".";
/** What the server keeps in its folder: a file per wallet, the daily counts, and the tools' own folders. Anything else
 *  there (a key file, say) is not a record. */
export const RECORD = /^[a-z-]+-0x[0-9a-f]{40}\.json|^daily-|^(back|market|stocks|treasury)$/;

/**
 * { dir, problem, note }: the folder; null or one sentence (no final period) on why the money tools must refuse and what
 * mends it; and null or, when there is no problem, what the user is told of records that start new there.
 * `asked` is PRIORS_STATE_DIR, absolute, or empty; `use` is false for a server with no wallet, which keeps no records:
 * nothing is made or checked then, nor on Windows. The other parameters are replaceable for tests.
 */
export function stateFolder({ asked = "", use = true, home, platform = process.platform, uid = typeof process.getuid === "function" ? process.getuid() : null, fs = nodeFs } = {}) {
  if (!asked) home ??= homedir(); // which throws for a user with neither HOME nor a passwd entry: not asked for nothing
  const usual = asked || join(home, ".local", "state", "priors-mcp");
  if (!use || platform === "win32" || uid === null) return { dir: usual, problem: null, note: null };
  const at = { fs, uid };
  const make = (dir) => { try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch (_) { /* checked below if it exists */ } };
  /** What fails the rule for `dir`, there or not; `left` false: not there because it is yet to be made. */
  const faults = (dir, left = true) => (fs.existsSync(dir) ? stateDirFaults(dir, at) : missingDirFaults(dir, { ...at, left }));
  /** Those faults of `dir` in words, or null. */
  const refused = (dir, f) => refusal(dir, f, { asked: !!asked, uid, gone: f.length && !fs.existsSync(dir) ? wayTo(dir, fs).gone : [] });
  if (asked || platform !== "linux") {
    make(usual);
    // one that cannot be made at all (a link that leads nowhere yet, say) is left to the writes, which refuse until it is
    // there, unless another user could make it in the meantime: nothing checks it again then. A file in the way is no
    // folder of anybody's, whoever may write to it: what holds the file is looked at, as any folder above
    return { dir: usual, problem: refused(usual, faults(usual).filter((f) => (f.mode & S_IFMT) !== S_IFREG)), note: null };
  }
  const own = join(home, ".priors-mcp");
  /** `dir` made if it would pass, and what fails the rule then. */
  const ready = (dir) => { if (!fs.existsSync(dir) && !faults(dir, false).length) make(dir); return faults(dir); };
  // twice at most: the link is made once, and a server that finds it made meanwhile chooses again by it
  for (let turn = 0; turn < 3; turn++) {
    const mark = readMark(own, at);
    if (mark?.problem) return { dir: usual, problem: mark.problem, note: null };
    let dir = mark === OWN ? own : usual;
    if (mark !== USUAL && !sameFolder(usual, own, fs)) {
      // a usual folder that is there and can't be read may hold records, unless the other one is in use already
      const inOwn = mark === OWN || holds(own, fs, false), inUsual = holds(usual, fs, !inOwn);
      if (inUsual && inOwn) return { dir: usual, problem: `Records folders ${quoted(usual)} and ${quoted(own)} have both been used, and going on with one would forget the payments and today's counts kept in the other. Set PRIORS_STATE_DIR to the one to go on with, the same in every client of this wallet, then restart the MCP server`, note: null };
      if (inOwn) dir = own;
      else if (!inUsual) {
        const f = ready(usual);
        if (f.length && f.every((x) => x.above && x.mode !== undefined) && !ready(own).length && fs.existsSync(own)) dir = own;
      }
    }
    const f = ready(dir);
    if (mark === null && (dir === usual || !f.length)) {
      const made = makeMark(own, dir === own ? OWN : USUAL, { faults, make, fs });
      if (made === "there") continue;
      // no link can be made: the usual folder goes on as it did before there was another, ~/.priors-mcp is not begun
      if (!made && dir === own && !holds(own, fs, false)) return { dir: usual, problem: refused(usual, faults(usual)), note: null };
    }
    const fresh = dir === own && !holds(own, fs, false) && faults(usual).length;
    return { dir, problem: refused(dir, f), note: fresh ? `This wallet's records start new in ${quoted(own)}: none were found in ${quoted(usual)}, which other users could change. If this wallet was used with an earlier version, set PRIORS_STATE_DIR to its records before anything is paid` : null };
  }
  return { dir: usual, problem: `Records folder ${quoted(usual)} is refused: ${quoted(join(own, MARK))}, which says whether it is the one in use, changed while it was read. Restart the MCP server`, note: null };
}

/** Whether `dir` holds records. One that is there and cannot be read counts as `unread` says. */
function holds(dir, fs, unread) {
  try { return fs.readdirSync(dir).some((n) => RECORD.test(n)); } catch (e) { return unread && e?.code !== "ENOENT" && e?.code !== "ENOTDIR"; }
}

function sameFolder(a, b, fs) {
  try { return fs.realpathSync(a) === fs.realpathSync(b); } catch (_) { return false; }
}

/** The link in `own`: USUAL or OWN, null when there is none (or no reading it), else { problem }. */
function readMark(own, { fs, uid }) {
  const link = join(own, MARK);
  let st;
  try { st = fs.lstatSync(link); } catch (_) { return null; }
  if (st.isSymbolicLink() && st.uid === uid) {
    let to = null;
    try { to = String(fs.readlinkSync(link)); } catch (_) { /* gone, or changed: as one of another kind */ }
    if (to === USUAL || to === OWN) return to;
  }
  return { problem: `Records folder: ${quoted(link)} says which of this server's two default folders is in use, and this one is not a link the server made, so it was not followed. Set PRIORS_STATE_DIR to the folder that holds this wallet's records, then restart the MCP server` };
}

/** true once the link is made, "there" when another server made one first, false when it can't be made. */
function makeMark(own, to, { faults, make, fs }) {
  if (faults(own, false).length) return false;
  make(own);
  if (faults(own).length) return false;
  try { fs.symlinkSync(to, join(own, MARK)); return true; } catch (e) { return e?.code === "EEXIST" ? "there" : false; }
}

/** `p` as one shell word on one line. */
function quoted(p) {
  if (!/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(p)) return `'${p.replace(/'/g, "'\\''")}'`;
  const esc = (c) => (c === "\\" || c === "'" ? `\\${c}` : c < "\x80" ? `\\x${c.charCodeAt(0).toString(16).padStart(2, "0")}` : `\\U${c.codePointAt(0).toString(16).padStart(8, "0")}`);
  return `$'${p.replace(/[\\'\p{Cc}\p{Cf}\u2028\u2029]/gu, esc)}'`;
}

const list = (a) => (a.length > 1 ? `${a.slice(0, -1).join(", ")} and ${a.at(-1)}` : a[0]);

/** The sentence for what fails the rule (`faults`, stateDirFaults), or null when nothing does; `gone` (wayTo): what a link
 *  on the way leads to and is not there, made by the same command, or null when only another folder will do. It goes into the instructions a model reads, so a
 *  folder reached only through a link, whose name another user may have chosen, is named only when that name is plain. */
function refusal(dir, faults, { asked, uid, gone }) {
  if (!faults.length) return null;
  const given = (d) => d === dir || dir.startsWith(d.endsWith("/") ? d : `${d}/`);
  const named = (f) => given(f.dir) || /^[\w./@+,=:~-]{1,160}$/.test(f.dir);
  const say = (f) => (named(f) ? quoted(f.dir) : "a folder behind a link");
  const open = faults.filter((f) => f.mode !== undefined), mine = open.filter((f) => f.uid === uid);
  const make = (gone ?? []).map((d) => ({ dir: d })), sticky = (f) => f.above && (f.mode & S_ISVTX) !== 0; // it passes once the name is there
  const mend = gone ? mine.filter((f) => named(f) && !sticky(f)) : [];
  const why = [
    ...(mine.length ? [`other users can write to ${list(mine.map(say))}`] : []),
    ...open.filter((f) => f.uid !== uid).map((f) => `other users can write to ${say(f)}, which belongs to root`),
    ...faults.filter((f) => f.mode === undefined).map((f) => (f.code ? `${say(f)} could not be checked (${f.code})` : `${say(f)} belongs to another user (uid ${f.uid})`)),
  ];
  const rest = !faults.every((f) => mend.includes(f) || (make.length && sticky(f))) || !make.every(named);
  const run = [
    ...(mend.length ? [`chmod g-w,o-w ${mend.map((f) => quoted(f.dir)).join(" ")}`] : []),
    ...(make.length && !rest ? [`mkdir -m 700 ${make.map(say).join(" ")}`] : []),
  ].join(" && ");
  const how = [
    ...(run ? [`run \`${run}\``] : []),
    ...(rest ? [`${run ? "for the rest " : ""}set PRIORS_STATE_DIR to a folder of this user's that nobody else can write to, nor to any folder above it`] : []),
  ].join(", and ");
  return `${asked ? "PRIORS_STATE_DIR" : "Records folder"} ${quoted(dir)} is refused: ${make.length ? `it leads to ${say(make.at(-1))}, which is not there, and ` : gone ? "" : "it leads to no folder this user can reach, and "}${why.join("; ")}, so another local user could move aside the records that keep a payment from being signed twice and the daily limits. To mend it, ${how}, then restart the MCP server`;
}
