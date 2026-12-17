/**
 * What an agent changed that deserves a look ("what changed"). Rules only: no Node, no disk.
 *
 * node/changed.ts reads a folder's files as they were (when an agent started there, or where its
 * branch left the main one) and as they are now, and hands each changed file here. This says which
 * of them stand out, and why, one line each:
 *   runs      something new that runs on its own: an agent hook, an install script, a git hook…
 *   key       a key written into a file, or a new file made to hold keys
 *   tests     a test file deleted, tests taken out or skipped, or what `npm test` runs changed
 *   ci        a CI workflow added, edited or deleted
 *   deps      packages added, or their versions changed
 *   lockfile  a lockfile changed with no change to its manifest, or pointed somewhere new
 *   deleted   a file deleted
 * The rest changed and nothing in them stood out. Nothing here calls a change good or bad.
 */
import { gitHook, runsInFile, type FoundRun } from "./autoruns.ts";
import { looksSecretFile, redact } from "./redact.ts";

export type FileStatus = "added" | "changed" | "deleted" | "moved";

/** One changed file, from the folder's top (with / between parts). */
export type ChangedFile = {
  path: string;
  /** where a moved file was */
  from?: string;
  status: FileStatus;
  /** its text as it was; null when it wasn't there, or isn't text */
  before: string | null;
  /** its text now; null when it is gone, or isn't text */
  after: string | null;
  /** its text couldn't be read (not text, or too big) then or now: only its name counts */
  unread?: boolean;
};

export type ChangeKind = "runs" | "key" | "tests" | "ci" | "deps" | "lockfile" | "deleted";
/** The order cards come in: what can run or leak first. */
export const KIND_ORDER: readonly ChangeKind[] = ["runs", "key", "tests", "ci", "deps", "lockfile", "deleted"];

/** A changed file that stands out: what about it, one line each, and its changed lines to show. */
export type StoodOut = {
  path: string;
  from?: string;
  status: FileStatus;
  kinds: ChangeKind[];
  says: string[];
  /** its changed lines with a little around them, secrets taken out: "+ …", "- …", "  …", or "…" between parts */
  lines: string[];
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
/** "a, b and c", at most `n` named and the count of the rest. */
function list(items: string[], n = 3): string {
  const shown = items.slice(0, n);
  const rest = items.length - shown.length;
  if (rest > 0) return `${shown.join(", ")} and ${plural(rest, "more", "more")}`;
  return shown.length <= 1 ? (shown[0] ?? "") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}
/** A long line cut for a sentence. */
const clip = (s: string, n = 80) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/* ── lines ───────────────────────────────────────────────────────────────────────────────────── */

export type DiffLine = { op: " " | "+" | "-"; text: string; /** 1-based, in the text it comes from (now for " " and "+", before for "-") */ line: number };

const splitLines = (s: string | null): string[] => {
  if (!s) return [];
  const l = s.split("\n");
  if (l.at(-1) === "") l.pop();
  return l.map((x) => (x.endsWith("\r") ? x.slice(0, -1) : x));
};

/** Most cells the line-by-line comparison takes; past it the middle is shown as taken out, then put in. */
const DIFF_CELLS = 4_000_000;

/** The lines of `a` and `b` in order, each kept, taken out or put in (a longest-common-run diff). */
export function lineDiff(a: string[], b: string[]): DiffLine[] {
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const out: DiffLine[] = [];
  for (let i = 0; i < pre; i++) out.push({ op: " ", text: b[i]!, line: i + 1 });
  const am = a.slice(pre, a.length - suf);
  const bm = b.slice(pre, b.length - suf);
  const m = am.length;
  const n = bm.length;
  if (m && n && (m + 1) * (n + 1) <= DIFF_CELLS) {
    // lcs[i][j]: the longest common run of am[i..] and bm[j..]
    const w = n + 1;
    const lcs = new Uint32Array((m + 1) * w);
    for (let i = m - 1; i >= 0; i--)
      for (let j = n - 1; j >= 0; j--)
        lcs[i * w + j] = am[i] === bm[j] ? lcs[(i + 1) * w + j + 1]! + 1 : Math.max(lcs[(i + 1) * w + j]!, lcs[i * w + j + 1]!);
    let i = 0;
    let j = 0;
    while (i < m || j < n) {
      if (i < m && j < n && am[i] === bm[j]) {
        out.push({ op: " ", text: bm[j]!, line: pre + j + 1 });
        i++;
        j++;
      } else if (i < m && (j >= n || lcs[(i + 1) * w + j]! >= lcs[i * w + j + 1]!)) {
        // (what went comes before what came, as git shows it)
        out.push({ op: "-", text: am[i]!, line: pre + i + 1 });
        i++;
      } else {
        out.push({ op: "+", text: bm[j]!, line: pre + j + 1 });
        j++;
      }
    }
  } else {
    for (let i = 0; i < m; i++) out.push({ op: "-", text: am[i]!, line: pre + i + 1 });
    for (let j = 0; j < n; j++) out.push({ op: "+", text: bm[j]!, line: pre + j + 1 });
  }
  for (let k = 0; k < suf; k++) out.push({ op: " ", text: b[b.length - suf + k]!, line: b.length - suf + k + 1 });
  return out;
}

/** Lines shown at most for one file. */
const SHOWN_MAX = 60;

/**
 * The changed lines of a diff with `around` kept lines either side, "…" between parts, at most
 * SHOWN_MAX lines. The parts holding a line in `first` (a key, a skipped test) come first. Secrets
 * are taken out of the whole of it, so a private key across many lines goes as one.
 */
export function shownLines(diff: DiffLine[], first: ReadonlySet<number> = new Set(), around = 2): string[] {
  const parts: Array<{ from: number; to: number; hot: boolean }> = [];
  diff.forEach((d, i) => {
    if (d.op === " ") return;
    const from = Math.max(0, i - around);
    const to = Math.min(diff.length - 1, i + around);
    const hot = d.op === "+" && first.has(d.line);
    const last = parts.at(-1);
    if (last && from <= last.to + 1) {
      last.to = Math.max(last.to, to);
      last.hot ||= hot;
    } else parts.push({ from, to, hot });
  });
  const order = [...parts.filter((p) => p.hot), ...parts.filter((p) => !p.hot)];
  const out: string[] = [];
  let left = 0;
  for (const p of order) {
    const body = diff.slice(p.from, p.to + 1);
    if (out.length + body.length > SHOWN_MAX && out.length) {
      left += body.filter((d) => d.op !== " ").length;
      continue;
    }
    if (out.length) out.push("…");
    for (const d of body.slice(0, SHOWN_MAX)) out.push(`${d.op} ${d.text}`);
  }
  if (left) out.push(`… and ${plural(left, "more changed line")}`);
  return redact(out.join("\n")).text.split("\n");
}

/* ── what each rule knows ────────────────────────────────────────────────────────────────────── */

export function isTestFile(p: string): boolean {
  return (
    /(?:^|\/)(?:__tests__|tests?|spec|specs|e2e)\//.test(p) ||
    /\.(?:test|spec|e2e)\.[cm]?[jt]sx?$/.test(p) ||
    /(?:^|\/)test_[^/]+\.py$|_test\.(?:py|go|rb)$|_spec\.rb$|Tests?\.(?:java|kt|cs|swift)$/.test(p)
  );
}

export function isCiFile(p: string): boolean {
  return (
    /^\.github\/workflows\/[^/]+\.ya?ml$/.test(p) ||
    /^\.github\/actions\/.+\/action\.ya?ml$/.test(p) ||
    /^(?:\.gitlab-ci\.yml|\.travis\.yml|azure-pipelines\.ya?ml|bitbucket-pipelines\.yml|Jenkinsfile|\.drone\.yml)$/.test(p) ||
    /^\.(?:circleci|buildkite)\//.test(p)
  );
}

/** A lockfile's name → the manifests it is made from. */
const LOCKS: Record<string, string[]> = {
  "package-lock.json": ["package.json"], "npm-shrinkwrap.json": ["package.json"], "pnpm-lock.yaml": ["package.json", "pnpm-workspace.yaml"],
  "yarn.lock": ["package.json"], "bun.lock": ["package.json"], "bun.lockb": ["package.json"],
  "Cargo.lock": ["Cargo.toml"], "poetry.lock": ["pyproject.toml"], "uv.lock": ["pyproject.toml"], "Pipfile.lock": ["Pipfile"],
  "Gemfile.lock": ["Gemfile", "gems.rb"], "go.sum": ["go.mod"], "composer.lock": ["composer.json"],
};
export const isLockfile = (p: string) => Object.hasOwn(LOCKS, base(p));

/** Where packages come from when nothing is unusual. */
const REGISTRIES = new Set([
  "registry.npmjs.org", "registry.yarnpkg.com", "registry.npmmirror.com", "npm.pkg.github.com",
  "crates.io", "static.crates.io", "index.crates.io", "github.com/rust-lang/crates.io-index",
  "pypi.org", "files.pythonhosted.org", "rubygems.org", "proxy.golang.org", "sum.golang.org", "repo.packagist.org", "api.github.com",
]);

/** Test declarations, one per test, skipped or not: `it("…"`, `it.skip("…"`, `test("…"`, `def test_…(`, `func Test…(`, `@Test`, `#[test]`. */
const TEST_DECL = /^\s*(?:[xf]?(?:it|test|specify)(?:\.(?:skip|only|todo|concurrent|each\([^)]*\)))*\s*\(\s*["'`]|(?:async\s+)?def\s+test_\w*\s*\(|func\s+Test\w*\s*\(|@Test\b|#\[(?:tokio::)?test\])/;
const SKIP = /\b(?:it|test|describe|context|suite)\.(?:skip|todo)\s*\(|\bx(?:it|describe|test|context)\s*\(|@pytest\.mark\.(?:skip|skipif|xfail)\b|@unittest\.skip|\bpytest\.skip\s*\(|\bt\.Skip(?:Now|f)?\s*\(|#\[ignore\]|@Disabled\b|@Ignore\b|\bthis\.skip\(\)/;
const ONLY = /\b(?:it|test|describe|context|suite)\.only\s*\(|\bf(?:it|describe)\s*\(/;

/** Key kinds that are a key wherever they are; the others (a value after `password=`) count only in a settings file. */
const SURE_KEYS = new Set(["jwt", "github-token", "aws-access-key", "gcp-api-key", "stripe-key", "slack-token", "anthropic-key", "api-key", "npm-token", "private-key", "url-credentials", "aws-secret-key"]);
const SETTINGS_FILE = /(?:^|\/)(?:\.env[^/]*|[^/]*\.(?:ya?ml|json|toml|ini|cfg|conf|properties|tfvars|env)|Dockerfile[^/]*|\.npmrc|\.netrc|\.pypirc|\.yarnrc[^/]*)$/i;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
function json(text: string | null): Record<string, unknown> | null {
  if (!text) return null;
  try {
    const v: unknown = JSON.parse(text.replace(/^\uFEFF/, ""));
    return isObj(v) ? v : null;
  } catch {
    return null;
  }
}

/* ── the rules ───────────────────────────────────────────────────────────────────────────────── */

type Found = { kind: ChangeKind; says: string; lines?: number[] };

/** What a file runs on its own (git hooks under .husky/ too), keyed so the same entry before and after matches. */
function runsOf(p: string, text: string | null): Map<string, FoundRun> {
  const out = new Map<string, FoundRun>();
  if (text === null) return out;
  const husky = /^\.husky\/([^/]+)$/.exec(p);
  const found = husky ? [gitHook(p, husky[1]!, text, "husky")].filter((r): r is FoundRun => !!r) : runsInFile(p, text);
  for (const r of found) out.set(`${r.at}\0${r.raw}`, r);
  return out;
}

function runsRule(f: ChangedFile): Found[] {
  if (f.status === "deleted") return [];
  const was = runsOf(f.from ?? f.path, f.before);
  const now = runsOf(f.path, f.after);
  const fresh = [...now].filter(([k]) => !was.has(k)).map(([, r]) => r);
  if (!fresh.length) return [];
  const say = (r: FoundRun) => {
    if (r.trigger === "hidden") return `Hides text you can't see in a file agents read: “${clip(r.shown, 60)}”.`;
    if (r.trigger === "approval") return `Lets ${r.who} run ${clip(r.shown, 60)} without asking you.`;
    if (r.trigger === "instruction") return `Tells agents to run ${clip(r.shown, 60)}.`;
    return `Runs ${clip(r.shown, 60)} ${r.when}.`;
  };
  const out: Found[] = fresh.slice(0, 3).map((r) => ({ kind: "runs", says: say(r) }));
  if (fresh.length > 3) out.push({ kind: "runs", says: `And ${plural(fresh.length - 3, "more thing")} like that.` });
  return out;
}

function keyRule(f: ChangedFile, added: DiffLine[]): Found[] {
  if (f.status === "added" && looksSecretFile(f.path)) {
    return [{ kind: "key", says: "A new file made to hold keys. git takes it with the next commit unless .gitignore leaves it out." }];
  }
  const settings = SETTINGS_FILE.test(f.path);
  const hits: number[] = [];
  const kinds = new Set<string>();
  for (const d of added) {
    const pem = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(d.text);
    const r = redact(d.text);
    const sure = Object.keys(r.counts).filter((k) => SURE_KEYS.has(k) || (settings && (k === "env" || k === "secret")));
    if (pem) sure.push("private-key");
    if (!sure.length) continue;
    hits.push(d.line);
    for (const k of sure) kinds.add(k);
  }
  if (!hits.length) return [];
  const where = hits.length === 1 ? `on line ${hits[0]}` : `on ${plural(hits.length, "line")}, from line ${hits[0]}`;
  const what = kinds.has("private-key") ? "A private key is" : hits.length > 1 ? "Keys are" : "A key is";
  return [{ kind: "key", says: `${what} written into it, ${where}.`, lines: hits }];
}

function testsRule(f: ChangedFile, diff: DiffLine[]): Found[] {
  const out: Found[] = [];
  if (f.path === "package.json" || f.path.endsWith("/package.json")) {
    const was = json(f.before)?.scripts;
    const now = json(f.after)?.scripts;
    const a = isObj(was) && typeof was.test === "string" ? was.test : null;
    const b = isObj(now) && typeof now.test === "string" ? now.test : null;
    if (a !== null && a !== b) out.push({ kind: "tests", says: b === null ? `Takes out the test script: npm test ran ${clip(a, 50)}.` : `Changes what npm test runs: ${clip(a, 40)} → ${clip(b, 40)}.` });
    return out;
  }
  if (!isTestFile(f.path) && !isTestFile(f.from ?? "")) return out;
  if (f.status === "deleted") return [{ kind: "tests", says: "Deletes a test file." }];
  const added = diff.filter((d) => d.op === "+");
  const gone = diff.filter((d) => d.op === "-" && TEST_DECL.test(d.text)).length - added.filter((d) => TEST_DECL.test(d.text)).length;
  if (gone > 0) out.push({ kind: "tests", says: `Takes out ${plural(gone, "test")}.` });
  const skips = added.filter((d) => SKIP.test(d.text));
  if (skips.length) out.push({ kind: "tests", says: `Skips ${skips.length === 1 ? "a test" : `${skips.length} tests`}.`, lines: skips.map((d) => d.line) });
  const only = added.filter((d) => ONLY.test(d.text));
  if (only.length) out.push({ kind: "tests", says: "Runs only some of the tests here (.only), and passes over the rest.", lines: only.map((d) => d.line) });
  return out;
}

function ciRule(f: ChangedFile, added: DiffLine[]): Found[] {
  if (!isCiFile(f.path) && !isCiFile(f.from ?? "")) return [];
  if (f.status === "deleted") return [{ kind: "ci", says: "Deletes a CI workflow." }];
  const loose = added.filter((d) => /\bcontinue-on-error:\s*true\b/.test(d.text) || /^\s*if:\s*(?:false|\$\{\{\s*false\s*\}\})\s*$/.test(d.text));
  const out: Found[] = [{ kind: "ci", says: f.status === "added" ? "A new CI workflow." : "Changes what CI runs." }];
  if (loose.length) out.push({ kind: "ci", says: "Lets a CI step fail, or never run, and the run still pass.", lines: loose.map((d) => d.line) });
  return out;
}

const DEP_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"] as const;
/** A version that isn't a version: a download from somewhere other than the registry. */
const offRegistry = (v: string) => /^(?:git\+|git:|github:|gitlab:|bitbucket:|https?:|file:|link:)|^[\w.-]+\/[\w.-]+(?:#.*)?$/.test(v);

function depsRule(f: ChangedFile, diff: DiffLine[]): Found[] {
  if (f.status === "deleted") return [];
  const name = base(f.path);
  if (name === "package.json" || name === "composer.json") {
    const fields = name === "package.json" ? DEP_FIELDS : (["require", "require-dev"] as const);
    const was = json(f.before) ?? {};
    const now = json(f.after);
    if (!now) return [];
    const added: string[] = [];
    const moved: string[] = [];
    for (const field of fields) {
      const a = isObj(was[field]) ? (was[field] as Record<string, unknown>) : {};
      const b = isObj(now[field]) ? (now[field] as Record<string, unknown>) : {};
      for (const [pkg, v] of Object.entries(b)) {
        const spec = typeof v === "string" ? v : "";
        const shown = offRegistry(spec) ? `${pkg} (from ${clip(spec, 40)})` : `${pkg} ${spec}`.trim();
        if (!Object.hasOwn(a, pkg)) added.push(shown);
        else if (a[pkg] !== v) moved.push(`${pkg} ${String(a[pkg])} → ${spec}`);
      }
    }
    const out: Found[] = [];
    if (added.length) out.push({ kind: "deps", says: `Adds ${plural(added.length, "package")}: ${list(added)}.` });
    if (moved.length) out.push({ kind: "deps", says: moved.length === 1 ? `Changes ${moved[0]}.` : `Changes the versions of ${plural(moved.length, "package")}: ${list(moved, 2)}.` });
    return out;
  }
  // the other manifests: the dependency lines put in
  const plain = /^(?:requirements[^/]*\.txt|constraints\.txt|Gemfile|gems\.rb)$/.test(name);
  const sections = /^(?:Cargo\.toml|pyproject\.toml|Pipfile)$/.test(name);
  if (!plain && !sections && name !== "go.mod") return [];
  const inDeps = new Set<number>();
  if (sections || name === "go.mod") {
    let section = "";
    let block = false;
    splitLines(f.after).forEach((l, i) => {
      const t = l.trim();
      const head = /^\[([^\]]+)\]$/.exec(t);
      if (head) {
        section = head[1]!;
        block = false;
        return;
      }
      if (name === "go.mod") {
        if (/^require\s*\($/.test(t)) block = true;
        else if (block && t === ")") block = false;
        else if (block || /^require\s+\S/.test(t)) inDeps.add(i + 1);
        return;
      }
      if (/^(?:dependencies|optional-dependencies|dev-dependencies)\s*=\s*\[/.test(t)) block = !t.endsWith("]");
      else if (block && t.startsWith("]")) block = false;
      else if (block || /dependencies|packages/i.test(section)) inDeps.add(i + 1);
    });
  }
  const lines = diff
    .filter((d) => d.op === "+")
    .filter((d) => (plain ? true : inDeps.has(d.line)))
    .map((d) => d.text.trim())
    .filter((t) => t && !t.startsWith("#") && !t.startsWith("//") && !/^[[\]()]$/.test(t))
    .filter((t) => (name === "Gemfile" || name === "gems.rb" ? /^gem\s/.test(t) : true));
  if (!lines.length) return [];
  return [{ kind: "deps", says: `Adds or changes ${plural(lines.length, "package")}: ${list(lines.map((l) => clip(l.replace(/^require\s+/, "").replace(/^gem\s+/, ""), 40)))}.` }];
}

function lockRule(f: ChangedFile, added: DiffLine[], all: ChangedFile[]): Found[] {
  if (!isLockfile(f.path) || f.status === "deleted") return [];
  const name = base(f.path);
  const dir = dirOf(f.path);
  const out: Found[] = [];
  const manifests = LOCKS[name]!;
  const touched = all.some((o) => manifests.includes(base(o.path)) && (dir === "" || o.path === `${dir}/${base(o.path)}` || o.path.startsWith(`${dir}/`)));
  if (!touched) out.push({ kind: "lockfile", says: `${name} changed and ${manifests[0]} didn't, so an install here gets different packages with nothing in ${manifests[0]} to show for it.` });
  const hosts = new Set<string>();
  for (const d of added) {
    for (const m of d.text.matchAll(/\bhttps?:\/\/([A-Za-z0-9.-]+)(\/[^\s"',]*)?/g)) {
      const host = m[1]!.toLowerCase();
      const firstPart = (m[2] ?? "").split("/")[1] ?? "";
      if (!REGISTRIES.has(host) && !REGISTRIES.has(`${host}/${firstPart}`)) hosts.add(host);
    }
  }
  if (hosts.size) out.push({ kind: "lockfile", says: `Points packages at downloads from ${list([...hosts])}, outside the usual registry.` });
  return out;
}

/** Changed files that stand out, in KIND_ORDER, and the paths of the rest. */
export function standsOut(files: ChangedFile[]): { items: StoodOut[]; others: string[] } {
  const items: Array<StoodOut & { rank: number }> = [];
  const others: string[] = [];
  for (const f of files) {
    // a file that can't be read as text is judged by its name alone
    const diff = f.unread ? [] : lineDiff(splitLines(f.before), splitLines(f.after));
    const added = diff.filter((d) => d.op === "+");
    const found: Found[] = [
      ...(f.unread ? [] : runsRule(f)),
      ...keyRule(f, added),
      ...testsRule(f, diff),
      ...ciRule(f, added),
      ...(f.unread ? [] : depsRule(f, diff)),
      ...lockRule(f, added, files),
    ];
    if (f.status === "deleted" && !found.length) found.push({ kind: "deleted", says: "Deleted." });
    if (!found.length) {
      others.push(f.path);
      continue;
    }
    found.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
    const kinds = [...new Set(found.map((x) => x.kind))];
    const first = new Set(found.flatMap((x) => x.lines ?? []));
    items.push({
      path: f.path, ...(f.from ? { from: f.from } : {}), status: f.status, kinds,
      says: found.map((x) => cap(x.says)),
      lines: shownLines(diff, first),
      rank: KIND_ORDER.indexOf(kinds[0]!),
    });
  }
  items.sort((a, b) => a.rank - b.rank || a.path.localeCompare(b.path));
  return { items: items.map(({ rank: _rank, ...rest }) => rest), others };
}

/** The page's title: "3 things worth a look", or that nothing stood out. */
export function changedTitle(n: number): string {
  return n ? `${plural(n, "thing")} worth a look` : "Nothing stood out";
}

/**
 * One line under the title: who changed how much, and how much of it stood out.
 * `who`: "Claude Code" when an agent's start was seen, "" otherwise.
 */
export function changedLede(o: { who: string; files: number; shown: number }): string {
  if (!o.files) return o.who ? `${o.who} hasn't changed any files here yet.` : "No files have changed here.";
  const did = o.who ? `${o.who} changed ${plural(o.files, "file")}` : `${plural(o.files, "file")} changed`;
  if (!o.shown) return `${did}. Nothing in ${o.files === 1 ? "it" : "them"} stood out.`;
  const rest = o.files - o.shown;
  return rest > 0 ? `${did}. Nothing stood out in the other ${rest}.` : `${did}.`;
}

/** What the read compared with, in words: "since Claude Code started", "since this branch left main". */
export function sinceWords(s: { kind: string; who?: string; name?: string }): string {
  switch (s.kind) {
    case "agent":
      return `since ${s.who || "the agent"} started`;
    case "branch":
      return `since this branch left ${s.name || "main"}`;
    case "push":
      return "since your last push";
    case "commit":
      return "since your last commit";
    default:
      return "";
  }
}

/** What the duck beside an agent's line says: "Claude Code changed 6 files. 3 are worth a look." */
export function agentSays(who: string, files: number, n: number): string {
  return `${who || "The agent"} changed ${plural(files, "file")}. ${n === 1 ? "One is" : `${n} are`} worth a look.`;
}
