/**
 * The part of TOML that Alacritty's config is written in, read without ever throwing: tables
 * (`[a.b]`), dotted and quoted keys, strings ("…" with its escapes, '…', and both three-quoted
 * kinds), numbers, booleans, arrays and inline tables. Arrays of tables (`[[…]]`, Alacritty's key
 * bindings) are passed over with every key under them. Anything else (a date, a line that isn't
 * TOML) is skipped and said, and reading goes on at the line after the one it started on.
 */
export type TomlValue = string | number | boolean | TomlValue[] | TomlTable;
export type TomlTable = { [key: string]: TomlValue };
/** One value, by its whole dotted key; an inline table is spread into one entry per key in it. */
export type TomlEntry = { key: string; value: TomlValue; line: number };
export type TomlSkip = { line: number; text: string; why: string };

class Bad extends Error {}
const isTable = (v: unknown): v is TomlTable => typeof v === "object" && v !== null && !Array.isArray(v);
const MAX_NESTING = 32;
const ESCAPES: Record<string, string> = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", e: "\x1b", '"': '"', "\\": "\\" };

export function parseToml(text: string): { entries: TomlEntry[]; skipped: TomlSkip[] } {
  const entries: TomlEntry[] = [];
  const skipped: TomlSkip[] = [];
  let i = 0;
  let line = 1;
  const peek = (o = 0) => text[i + o] ?? "";
  const at = (s: string) => text.startsWith(s, i);
  const expect = (s: string, why: string) => {
    if (!at(s)) throw new Bad(why);
    i += s.length;
  };
  /** spaces and tabs */
  const ws = () => {
    while (peek() === " " || peek() === "\t") i++;
  };
  /** spaces, comments and line ends (inside an array) */
  const wsnl = () => {
    for (;;) {
      ws();
      if (peek() === "#") while (i < text.length && peek() !== "\n") i++;
      else if (peek() === "\n") (i++, line++);
      else if (peek() === "\r" && peek(1) === "\n") ((i += 2), line++);
      else return;
    }
  };
  /** after a value: only a comment until the line ends */
  const endOfLine = () => {
    ws();
    if (peek() === "#") while (i < text.length && peek() !== "\n") i++;
    if (peek() === "\r" && peek(1) === "\n") i++;
    if (i < text.length && peek() !== "\n") throw new Bad("more after the value");
  };
  const sticky = (re: RegExp) => {
    re.lastIndex = i;
    const m = re.exec(text);
    if (m) i += m[0].length;
    return m?.[0] ?? null;
  };

  /** a one-line "…" string, from its opening quote */
  const basic = (): string => {
    i++;
    let out = "";
    for (;;) {
      const c = peek();
      if (c === "" || c === "\n") throw new Bad("a string runs past its line");
      i++;
      if (c === '"') return out;
      if (c !== "\\") {
        out += c;
        continue;
      }
      out += escape();
    }
  };
  const escape = (): string => {
    const e = peek();
    i++;
    if (ESCAPES[e] !== undefined) return ESCAPES[e]!;
    const len = e === "u" ? 4 : e === "U" ? 8 : e === "x" ? 2 : 0;
    const hex = len ? text.slice(i, i + len) : "";
    if (!len || !/^[0-9a-fA-F]+$/.test(hex) || hex.length !== len) throw new Bad("an escape TOML doesn't have");
    i += len;
    const n = parseInt(hex, 16);
    if (n > 0x10ffff) throw new Bad("an escape TOML doesn't have");
    return String.fromCodePoint(n);
  };
  /** a """…""" string */
  const multiBasic = (): string => {
    i += 3;
    if (peek() === "\n") (i++, line++);
    else if (peek() === "\r" && peek(1) === "\n") ((i += 2), line++);
    let out = "";
    for (;;) {
      if (i >= text.length) throw new Bad('a """ string with no end');
      if (at('"""')) {
        i += 3;
        return out;
      }
      const c = peek();
      i++;
      if (c === "\n") line++;
      if (c !== "\\") {
        out += c;
        continue;
      }
      // a backslash at the end of a line joins the next one on, without the spaces between
      if (/^[ \t]*\r?\n/.test(text.slice(i, i + 64))) {
        while (/[ \t\r\n]/.test(peek())) if ((i++, text[i - 1] === "\n")) line++;
        continue;
      }
      out += escape();
    }
  };
  /** a '…' or '''…''' string: no escapes */
  const literal = (): string => {
    if (at("'''")) {
      i += 3;
      if (peek() === "\n") (i++, line++);
      else if (peek() === "\r" && peek(1) === "\n") ((i += 2), line++);
      const end = text.indexOf("'''", i);
      if (end < 0) throw new Bad("a ''' string with no end");
      const s = text.slice(i, end);
      line += s.split("\n").length - 1;
      i = end + 3;
      return s;
    }
    i++;
    const end = text.indexOf("'", i);
    const nl = text.indexOf("\n", i);
    if (end < 0 || (nl >= 0 && nl < end)) throw new Bad("a string runs past its line");
    const s = text.slice(i, end);
    i = end + 1;
    return s;
  };

  /** a key: bare, "quoted" or 'quoted' parts, joined by dots */
  const key = (): string[] => {
    const parts: string[] = [];
    for (;;) {
      ws();
      const c = peek();
      if (c === '"') parts.push(basic());
      else if (c === "'" && !at("'''")) parts.push(literal());
      else {
        const k = sticky(/[A-Za-z0-9_-]+/y);
        if (!k) throw new Bad("not a key");
        parts.push(k);
      }
      ws();
      if (peek() !== ".") return parts;
      i++;
    }
  };

  const value = (depth: number): TomlValue => {
    if (depth > MAX_NESTING) throw new Bad("nested too deep");
    const c = peek();
    if (c === '"') return at('"""') ? multiBasic() : basic();
    if (c === "'") return literal();
    if (c === "[") {
      i++;
      const arr: TomlValue[] = [];
      for (;;) {
        wsnl();
        if (peek() === "]") return (i++, arr);
        arr.push(value(depth + 1));
        wsnl();
        if (peek() === ",") i++;
        else if (peek() === "]") return (i++, arr);
        else throw new Bad("not a list");
      }
    }
    if (c === "{") {
      i++;
      const t: TomlTable = Object.create(null);
      wsnl();
      if (peek() === "}") return (i++, t);
      for (;;) {
        const k = key();
        expect("=", "no = after the key");
        ws();
        put(t, k, value(depth + 1));
        wsnl();
        if (peek() === ",") (i++, wsnl());
        else if (peek() === "}") return (i++, t);
        else throw new Bad("not a table");
      }
    }
    const word = sticky(/(?:true|false)(?![A-Za-z0-9_-])/y);
    if (word) return word === "true";
    const num = sticky(/[+-]?(?:0x[0-9A-Fa-f](?:_?[0-9A-Fa-f])*|0o[0-7](?:_?[0-7])*|0b[01](?:_?[01])*|inf|nan|(?:0|[1-9](?:_?\d)*)(?:\.\d(?:_?\d)*)?(?:[eE][+-]?\d(?:_?\d)*)?)/y);
    // (a date, 1979-05-27, starts like a number: it isn't one)
    if (num && !/[0-9A-Za-z_:.-]/.test(peek())) {
      const sign = num.startsWith("-") ? -1 : 1;
      const body = num.replace(/^[+-]/, "").replace(/_/g, "");
      return sign * (body === "inf" ? Infinity : body === "nan" ? NaN : Number(body));
    }
    throw new Bad("not a value wat reads");
  };
  const put = (t: TomlTable, path: string[], v: TomlValue) => {
    let here = t;
    for (const k of path.slice(0, -1)) {
      const next = here[k];
      here = isTable(next) ? next : (here[k] = Object.create(null) as TomlTable);
    }
    here[path[path.length - 1]!] = v;
  };
  const flatten = (path: string[], v: TomlValue, at: number) => {
    if (isTable(v)) for (const k of Object.keys(v)) flatten([...path, k], v[k]!, at);
    else entries.push({ key: path.join("."), value: v, line: at });
  };

  // null: under an array of tables, whose keys are passed over
  let table: string[] | null = [];
  while (i < text.length) {
    const start = i;
    const startLine = line;
    try {
      ws();
      const c = peek();
      if (c === "#" || c === "\n" || c === "\r" || c === "") {
        endOfLine();
      } else if (c === "[") {
        const many = at("[[");
        i += many ? 2 : 1;
        const k = key();
        expect(many ? "]]" : "]", "not a table's name");
        endOfLine();
        table = many ? null : k;
      } else {
        const k = key();
        expect("=", "no = after the key");
        ws();
        const v = value(0);
        endOfLine();
        if (table) flatten([...table, ...k], v, startLine);
      }
    } catch (e) {
      // the line it started on is skipped, and reading goes on at the next one
      const end = text.indexOf("\n", start);
      skipped.push({ line: startLine, text: text.slice(start, end < 0 ? text.length : end).trim(), why: e instanceof Bad ? e.message : "not TOML wat reads" });
      i = end < 0 ? text.length : end;
      line = startLine;
    }
    if (peek() === "\n") (i++, line++);
  }
  return { entries, skipped };
}
