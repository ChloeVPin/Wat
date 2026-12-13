/**
 * Secret redaction. Browser-safe: no Node imports.
 *
 * Everything that leaves the machine boundary (terminal output shown in a screen,
 * text sent to a model, the action log) goes through `redact()` first. The bias is
 * deliberate: when unsure, redact. Keys are kept, values are replaced with
 * `[redacted:<kind>]`.
 */

export type RedactResult = { text: string; counts: Record<string, number> };

const MARK = (kind: string) => `[redacted:${kind}]`;
const MARK_RE = /\[redacted:[a-z0-9-]+\]/;
const ONLY_MARK_RE = /^["']?\[redacted:[a-z0-9-]+\]["']?$/;

/** Token-shaped patterns that are secrets wherever they appear. Order matters. */
const TOKEN_PATTERNS: Array<{ kind: string; re: RegExp }> = [
  { kind: "jwt", re: /\beyJ[A-Za-z0-9_-]{5,}\.eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{3,}/g },
  { kind: "github-token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g },
  { kind: "aws-access-key", re: /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|ANPA)[0-9A-Z]{16}\b/g },
  { kind: "gcp-api-key", re: /\bAIza[0-9A-Za-z_-]{35}/g },
  { kind: "stripe-key", re: /\b(?:sk_live_|sk_test_|rk_live_|rk_test_|rk_|pk_live_|whsec_)[0-9A-Za-z]{10,}/g },
  { kind: "slack-token", re: /\bxox[a-z]-[A-Za-z0-9-]{10,}/g },
  { kind: "anthropic-key", re: /\bsk-ant-[A-Za-z0-9_-]{16,}/g },
  { kind: "api-key", re: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g },
  { kind: "npm-token", re: /\bnpm_[A-Za-z0-9]{30,}/g },
];

const PEM_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;
const URL_CRED_RE = /\b([a-z][a-z0-9+.-]*:\/\/)([^\s/:@"'<>]*):([^\s/@"'<>]+)@(?=[^\s/@])/gi;
const AUTH_RE = /\b(Bearer|Basic)(\s+)([A-Za-z0-9._~+/=-]{8,})/gi;
const AWS_SECRET_RE = /(?<![A-Za-z0-9/+=])(?=[A-Za-z0-9/+]*[a-z])(?=[A-Za-z0-9/+]*[A-Z])(?=[A-Za-z0-9/+]*[0-9])[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+=])/g;

/** KEY name contains a word that marks it as secret (TOKEN, SECRET, KEY, PASSWORD…). */
export function looksSecretKey(key: string): boolean {
  if (/(?:^|[_.\-])(?:TOKEN|SECRET|KEY|APIKEY|PASSWORD|PASSWD|PASSPHRASE|PASS|PWD|CREDENTIALS?|AUTH|PRIVATE|DSN|COOKIE|SESSION)S?(?:$|[_.\-])/i.test(key)) return true;
  // camelCase: apiKey, accessToken, clientSecret, dbPassword
  if (/[a-z0-9](?:Token|Secret|Key|Password|Passwd|Credential)s?(?:$|[A-Z_])/.test(key)) return true;
  return /^(?:apikey|passwd|password|secret|token|authtoken|accesstoken)$/i.test(key);
}

function unquote(v: string): string {
  const t = v.trim();
  if (t.length >= 2 && ((t[0] === '"' && t.endsWith('"')) || (t[0] === "'" && t.endsWith("'")))) return t.slice(1, -1);
  return t;
}

/** Values that are never secrets regardless of the key. */
function trivialValue(raw: string): boolean {
  const v = unquote(raw);
  if (v === "") return true;
  if (/^\d{1,6}$/.test(v)) return true;
  if (/^(?:true|false|yes|no|on|off|null|undefined|none|nil)$/i.test(v)) return true;
  if (ONLY_MARK_RE.test(v)) return true;
  return false;
}

/** References to a secret rather than the secret itself: $VAR, ${VAR}, process.env.X, <placeholder>, ***. */
function referenceValue(raw: string): boolean {
  const v = unquote(raw);
  return /^(?:\$\{?[A-Za-z_][A-Za-z0-9_]*\}?|process\.env\b[\w.[\]'"]*|import\.meta\.env\b[\w.]*|os\.environ\b.*|<[^<>]*>|\*{3,}|x{3,}|\.{3})[,;)]*$/i.test(v);
}

/** For non-secret keys: clearly harmless values are kept, everything else goes. */
function clearlyNonSecret(raw: string): boolean {
  if (trivialValue(raw)) return true;
  const v = unquote(raw);
  // a short path-free word without digits: development, production, localhost, info
  if (/^[A-Za-z][A-Za-z_-]{0,19}$/.test(v)) return true;
  return false;
}

const ENV_LINE_RE = /^(\s*(?:-\s+)?(?:export\s+|declare\s+-x\s+|setenv\s+|set\s+|ENV\s+)?)([A-Za-z_][A-Za-z0-9_.]*)=(.*)$/;
const COLON_LINE_RE = /^(\s*(?:-\s+)?["']?)([A-Za-z_][A-Za-z0-9_.\-]*)(["']?\s*:\s+)(.+)$/;
// A value is a marker, a quoted string, a [list] or (group) taken whole (so nothing in it is left
// behind: `token=[a b]`, `"apiKeys": ["sk-1", "sk-2"]`), or a bare word.
const INLINE_RE = /(?<![A-Za-z0-9_.\-])(["']?)([A-Za-z_][A-Za-z0-9_.\-]*)(\1\s*(?:=(?![=>~])|:(?=\s*["'])|:(?=\s+\S))\s*)(\[redacted:[a-z0-9-]+\]|"[^"\n]*"|'[^'\n]*'|\[[^[\]\n]*\]|\([^()\n]*\)|[^\s,;&)}\]"']+)/g;
/** Flags named for a secret that hold something else: where it is, which kind, its name or id, a limit. */
const FLAG_NOT_SECRET = /[-_](?:file|path|dir|type|mode|method|kind|provider|scheme|strategy|flow|header|url|name|names|id|ids|arn|ref|label|env|var|count|ttl|length|size|limit|stdin)$|^--(?:max|min|num|no)-/i;
const PROSE_WORD = /^(?:is|are|was|were|must|should|requires?|required|missing|expects?|expected|needs?|not|cannot|can't|isn't|only|and|or|to|with|without|flag|option|value)$/i;
/** A usage line's placeholder for the value, not a value: `--token TOKEN`, `--api-key string`. */
const METAVAR = /^(?:[A-Z][A-Z_-]*|string|str|value|val|text|token|key|secret|password|pass|int|num|number|bool|path|file|name)$/;
/**
 * A command-line flag with a secret-looking name: `--password=x`, `--api-key x`, `--token "x y"`.
 * After `=` the value is the rest of the word; after a space it is a word that isn't the shell's
 * (`< file`, `| cmd`) and ends before a closing bracket (`[--token TOKEN]` in a usage line).
 */
const FLAG_RE = /(?<![\w-])(--[A-Za-z][A-Za-z0-9_-]*)(=|[ \t]+)(\[redacted:[a-z0-9-]+\]|"[^"\n]*"|'[^'\n]*'|(?<==)[^\s]+|[^\s"'\-<>|&;()[\]][^\s\])]*)/g;
/** `npm config set //registry.npmjs.org/:_authToken VALUE`, `aws configure set aws_secret_access_key VALUE` */
const CONFIG_SET_RE = /\b(config(?:ure)?[ \t]+set[ \t]+(?:--?[\w-]+[ \t]+)*)([^\s=]+)([ \t]+)("[^"\n]*"|'[^'\n]*'|[^\s;|&]+)/g;

export function redact(text: string): RedactResult {
  const counts: Record<string, number> = {};
  if (!text) return { text: text ?? "", counts };
  const hit = (kind: string) => {
    counts[kind] = (counts[kind] ?? 0) + 1;
    return MARK(kind);
  };

  let out = text.replace(PEM_RE, () => hit("private-key"));
  out = out.replace(URL_CRED_RE, (_m, scheme: string) => `${scheme}${hit("url-credentials")}@`);
  for (const { kind, re } of TOKEN_PATTERNS) out = out.replace(re, () => hit(kind));
  out = out.replace(AUTH_RE, (m, word: string, ws: string, tok: string) => {
    // "bearer token" in prose: require something token-shaped (a digit, or long)
    if (!/\d/.test(tok) && tok.length < 20) return m;
    return `${word}${ws}${hit(word.toLowerCase() === "basic" ? "basic-auth" : "bearer")}`;
  });

  const lines = out.split("\n");
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]!;
    const cr = line.endsWith("\r") ? "\r" : "";
    if (cr) line = line.slice(0, -1);

    if (/aws|secret/i.test(line)) line = line.replace(AWS_SECRET_RE, () => hit("aws-secret-key"));

    const env = ENV_LINE_RE.exec(line);
    if (env) {
      const [, prefix, key, value] = env as unknown as [string, string, string, string];
      const secretKey = looksSecretKey(key);
      const envLike = /^[A-Z_][A-Z0-9_]*$/.test(key) || prefix.trim() !== "" && /export|declare|setenv|ENV/.test(prefix);
      if (secretKey || envLike) {
        // A command whose leading assignment is already redacted (`API_TOKEN=[redacted:env] make
        // deploy`, as redactCommand leaves it): the marker stays and the command after it is
        // redacted as a command, so a second pass keeps what a first pass kept.
        const done = DONE_ASSIGN_RE.exec(value);
        if (done) {
          const after = redactCommand(done[2]!);
          for (const [k, n] of Object.entries(after.counts)) counts[k] = (counts[k] ?? 0) + n;
          lines[i] = `${prefix}${key}=${done[1]}${after.text}` + cr;
          continue;
        }
        const keep = secretKey
          ? trivialValue(value) || referenceValue(value)
          : clearlyNonSecret(value) || referenceValue(value) || MARK_RE.test(value);
        lines[i] = (keep ? line : `${prefix}${key}=${hit("env")}`) + cr;
        continue;
      }
    }

    const colon = COLON_LINE_RE.exec(line);
    if (colon && looksSecretKey(colon[2]!)) {
      const [, prefix, key, sep] = colon as unknown as [string, string, string, string];
      let value = colon[4]!;
      let tail = "";
      const m = /[,;]\s*$/.exec(value);
      if (m) { tail = m[0]; value = value.slice(0, m.index); }
      const keep = trivialValue(value) || referenceValue(value);
      lines[i] = (keep ? line : `${prefix}${key}${sep}${hit("secret")}${tail}`) + cr;
      continue;
    }

    line = line.replace(INLINE_RE, (m, q: string, key: string, sep: string, value: string) => {
      if (!looksSecretKey(key)) return m;
      if (trivialValue(value) || referenceValue(value)) return m;
      return `${q}${key}${sep}${hit("secret")}`;
    });
    line = line.replace(FLAG_RE, (m, flag: string, sep: string, value: string) => {
      // --key-file and --token-path say where a secret is; --auth-type says which kind: not secrets
      if (!looksSecretKey(flag.slice(2)) || FLAG_NOT_SECRET.test(flag)) return m;
      if (trivialValue(value) || referenceValue(value)) return m;
      // an error message about the flag ("--token is required"), or a usage line's placeholder
      if (sep !== "=" && (PROSE_WORD.test(value) || METAVAR.test(value))) return m;
      return `${flag}${sep}${hit("secret")}`;
    });
    line = line.replace(CONFIG_SET_RE, (m, lead: string, key: string, ws: string, value: string) => {
      if (!looksSecretKey(key.split(/[:/]/).pop() ?? "") || trivialValue(value) || referenceValue(value)) return m;
      return `${lead}${key}${ws}${hit("secret")}`;
    });
    // -p is a port almost everywhere, but the password for these: `mysql -pSECRET`, `docker login -p SECRET`, `sshpass -p SECRET`
    if (/\b(?:mysql|mysqldump|mysqladmin|mariadb)\b/.test(line)) line = line.replace(/(?<![\w-])-p(?=[^\s[])\S+/g, () => `-p${hit("secret")}`);
    if (/\b(?:docker|podman|nerdctl|helm|buildah|skopeo|oras)\b[^\n]*\blogin\b/.test(line)) line = line.replace(/(?<![\w-])-p([ \t]+)(?=[^\s[-])\S+/g, (_m, ws: string) => `-p${ws}${hit("secret")}`);
    if (/\bsshpass\b/.test(line)) line = line.replace(/(?<![\w-])-p([ \t]*)(?=[^\s[-])\S+/g, (_m, ws: string) => `-p${ws}${hit("secret")}`);
    // and redis-cli's -a
    if (/\bredis-cli\b/.test(line)) line = line.replace(/(?<![\w-])-a([ \t]+)(?=[^\s[-])\S+/g, (_m, ws: string) => `-a${ws}${hit("secret")}`);
    lines[i] = line + cr;
  }
  return { text: lines.join("\n"), counts };
}

/** An assignment's value that is a marker and nothing else, then a space and the command it was set for. */
const DONE_ASSIGN_RE = /^(["']?\[redacted:[a-z0-9-]+\]["']?\s+)(\S.*)$/;
const CMD_ASSIGN_RE = /^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_]*)=("(?:[^"\\]|\\.)*"|'[^']*'|\S*)(\s+|$)/;

/**
 * Redact one shell command line. Unlike `redact()`, leading `KEY=value` assignments are
 * treated with shell rules (a value ends at the first unquoted space), so the command
 * that follows stays readable: `API_TOKEN=[redacted:env] make deploy`.
 */
export function redactCommand(cmd: string): RedactResult {
  const counts: Record<string, number> = {};
  let head = "";
  let rest = cmd ?? "";
  for (let i = 0; i < 32 && !rest.includes("\n"); i++) {
    const m = CMD_ASSIGN_RE.exec(rest);
    if (!m) break;
    const [all, prefix, key, value, ws] = m as unknown as [string, string, string, string, string];
    const inner = redact(value);
    const keep = MARK_RE.test(inner.text)
      || (looksSecretKey(key) ? trivialValue(value) || referenceValue(value) : clearlyNonSecret(value) || referenceValue(value));
    if (MARK_RE.test(inner.text)) for (const [k, n] of Object.entries(inner.counts)) counts[k] = (counts[k] ?? 0) + n;
    else if (!keep) counts.env = (counts.env ?? 0) + 1;
    head += `${prefix}${key}=${keep ? inner.text : MARK("env")}${ws}`;
    rest = rest.slice(all.length);
  }
  const tail = redact(rest);
  for (const [k, n] of Object.entries(tail.counts)) counts[k] = (counts[k] ?? 0) + n;
  return { text: head + tail.text, counts };
}

/** Walk any JSON-ish value and redact every string in it. Returns a new value. */
export function redactDeep<T>(value: T): T {
  const seen = new WeakSet<object>();
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return redact(v).text;
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      if (seen.has(v)) return undefined;
      seen.add(v);
      const o: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) o[k] = walk(val);
      return o;
    }
    return v;
  };
  return walk(value) as T;
}

const SECRET_EXACT = new Set([
  ".env", ".envrc", ".npmrc", ".pypirc", ".netrc", "_netrc", ".htpasswd", ".pgpass", ".git-credentials",
  "id_rsa", "id_dsa", "id_ecdsa", "id_ed25519", "credentials.json", "credentials", "credentials.yml",
  "credentials.yaml", "client_secret.json", "service-account.json", "serviceaccount.json",
  "terraform.tfvars", "master.key", "secring.gpg", "kubeconfig",
]);
const SAFE_SUFFIX = /\.(?:example|sample|template|tmpl|dist|defaults?|schema)$/;

/** File name looks like it holds secrets. Works on any path; only the basename matters. */
export function looksSecretFile(path: string): boolean {
  const base = (path.split(/[\\/]/).pop() ?? "").toLowerCase();
  if (!base) return false;
  if (SAFE_SUFFIX.test(base)) return false;
  if (base.endsWith(".pub")) return false;
  if (SECRET_EXACT.has(base)) return true;
  if (base.startsWith(".env.")) return true;
  if (/\.(?:pem|key|p12|pfx|jks|keystore|kdbx|ppk|env|tfvars)$/.test(base)) return true;
  if (/^secrets?\.[a-z0-9.]+$/.test(base)) return true;
  if (/^id_(?:rsa|dsa|ecdsa|ed25519)(?:[._-].*)?$/.test(base)) return true;
  if (/^(?:service[-_]?account|client[-_]secret)[\w.-]*\.json$/.test(base)) return true;
  return false;
}
