/**
 * WezTerm's config is a Lua program. wat never runs it: this splits its text into Lua's words
 * (strings, numbers, names, punctuation; comments dropped) and reads the plain literal assignments
 * in it, the ones that say the same thing whatever the program would do. A value that is
 * worked out (a variable, a call, an `if`, anything inside a function) is said as not read.
 */
export type Tok = { t: "name" | "str" | "num" | "op" | "bad"; v: string; n?: number; line: number; pos: number };

/** A literal Lua value: a string, number, boolean, nil, a table of literals, or a `wezterm.font…` call on literals. */
export type LuaValue = string | number | boolean | null | LuaTable | LuaFont;
export type LuaTable = { kind: "table"; list: LuaValue[]; keys: Map<string, LuaValue> };
export type LuaFont = { kind: "font"; fn: "font" | "font_with_fallback"; args: LuaValue[] };

const OPS = ["...", "..", "==", "~=", "<=", ">=", "//", "::", "<<", ">>"];
const ESC: Record<string, string> = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", f: "\f", v: "\v", "\\": "\\", '"': '"', "'": "'", "\n": "\n" };

/** Lua's words, in order. A string that never ends is one `bad` word to the end of its line. */
export function luaTokens(text: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  let line = 1;
  const longEnd = (from: number): { level: number; start: number } | null => {
    // `[[`, `[=[`, `[==[`…: the start of a long string or comment
    const m = /^\[(=*)\[/.exec(text.slice(from, from + 64));
    return m ? { level: m[1]!.length, start: from + m[0].length } : null;
  };
  const skipLong = (level: number, start: number) => {
    const close = "]" + "=".repeat(level) + "]";
    const end = text.indexOf(close, start);
    const stop = end < 0 ? text.length : end;
    const body = text.slice(start, stop);
    line += body.split("\n").length - 1;
    i = end < 0 ? text.length : end + close.length;
    return body.replace(/^\r?\n/, "");
  };
  while (i < text.length) {
    const c = text[i]!;
    const pos = i;
    if (c === "\n") (i++, line++);
    else if (/\s/.test(c)) i++;
    else if (text.startsWith("--", i)) {
      const long = longEnd(i + 2);
      if (long) skipLong(long.level, long.start);
      else while (i < text.length && text[i] !== "\n") i++;
    } else if (c === "[" && longEnd(i)) {
      const at = line;
      const long = longEnd(i)!;
      out.push({ t: "str", v: skipLong(long.level, long.start), line: at, pos });
    } else if (c === '"' || c === "'") {
      i++;
      let s = "";
      let ok = false;
      while (i < text.length && text[i] !== "\n") {
        const d = text[i++]!;
        if (d === c) {
          ok = true;
          break;
        }
        if (d !== "\\") {
          s += d;
          continue;
        }
        const e = text[i] ?? "";
        const num = /^\d{1,3}/.exec(text.slice(i, i + 3));
        const hex = /^x([0-9a-fA-F]{2})/.exec(text.slice(i, i + 3));
        const uni = /^u\{([0-9a-fA-F]{1,6})\}/.exec(text.slice(i, i + 9));
        if (ESC[e] !== undefined) (s += ESC[e], i++);
        else if (num) (s += String.fromCharCode(Number(num[0]) & 0xff), (i += num[0].length));
        else if (hex) (s += String.fromCharCode(parseInt(hex[1]!, 16)), (i += 3));
        else if (uni && parseInt(uni[1]!, 16) <= 0x10ffff) (s += String.fromCodePoint(parseInt(uni[1]!, 16)), (i += uni[0].length));
        else if (e === "z") {
          i++;
          while (i < text.length && /\s/.test(text[i]!)) if (text[i++] === "\n") line++;
        } else {
          ok = false;
          break;
        }
      }
      if (ok) out.push({ t: "str", v: s, line, pos });
      else {
        while (i < text.length && text[i] !== "\n") i++;
        out.push({ t: "bad", v: text.slice(pos, i), line, pos });
      }
    } else if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(text[i + 1] ?? ""))) {
      const m = /^(?:0[xX][0-9a-fA-F]*(?:\.[0-9a-fA-F]*)?(?:[pP][+-]?\d+)?|\d*\.?\d*(?:[eE][+-]?\d+)?)/.exec(text.slice(i, i + 64))!;
      const v = m[0];
      i += v.length;
      const n = /^0x/i.test(v) ? (/^0x[0-9a-f]+$/i.test(v) ? parseInt(v, 16) : NaN) : Number(v);
      out.push({ t: "num", v, n, line, pos });
    } else if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i, i + 256))!;
      i += m[0].length;
      out.push({ t: "name", v: m[0], line, pos });
    } else {
      const op = OPS.find((o) => text.startsWith(o, i)) ?? c;
      i += op.length;
      out.push({ t: "op", v: op, line, pos });
    }
  }
  return out;
}

/** Words that can only carry on an expression: after one of these, a literal is part of something worked out. */
const CARRIES_ON = new Set(["..", "+", "-", "*", "/", "//", "%", "^", "==", "~=", "<", ">", "<=", ">=", "(", "[", ".", ":", "&", "|", "~", "<<", ">>", "and", "or"]);
const FONT_FNS = new Set(["font", "font_with_fallback"]);
const MAX_NESTING = 16;

/**
 * The literal at `tokens[i]`, and where it ends; null when what is there is worked out instead.
 * A literal that something carries on from (`14 * 2`, `'a' .. b`) isn't one.
 */
export function luaLiteral(tokens: Tok[], i: number, depth = 0): { value: LuaValue; next: number } | null {
  const one = literalAt(tokens, i, depth);
  if (!one) return null;
  const after = tokens[one.next];
  if (after && CARRIES_ON.has(after.v) && after.t !== "str") return null;
  return one;
}

function literalAt(tokens: Tok[], i: number, depth: number): { value: LuaValue; next: number } | null {
  if (depth > MAX_NESTING) return null;
  const t = tokens[i];
  if (!t) return null;
  if (t.t === "str") return { value: t.v, next: i + 1 };
  if (t.t === "num") return Number.isFinite(t.n) ? { value: t.n!, next: i + 1 } : null;
  if (t.t === "op" && t.v === "-" && tokens[i + 1]?.t === "num" && Number.isFinite(tokens[i + 1]!.n)) return { value: -tokens[i + 1]!.n!, next: i + 2 };
  if (t.t === "name" && (t.v === "true" || t.v === "false")) return { value: t.v === "true", next: i + 1 };
  if (t.t === "name" && t.v === "nil") return { value: null, next: i + 1 };
  if (t.t === "op" && t.v === "{") return table(tokens, i, depth);
  // wezterm.font 'X', wezterm.font("X", {…}), wezterm.font_with_fallback { 'X', 'Y' }
  if (t.t === "name" && t.v === "wezterm" && tokens[i + 1]?.v === "." && FONT_FNS.has(tokens[i + 2]?.v ?? "") && tokens[i + 2]!.t === "name") {
    const fn = tokens[i + 2]!.v as LuaFont["fn"];
    const open = tokens[i + 3];
    if (open?.t === "str") return { value: { kind: "font", fn, args: [open.v] }, next: i + 4 };
    if (open?.v === "{" && open.t === "op") {
      const arg = table(tokens, i + 3, depth + 1);
      return arg && { value: { kind: "font", fn, args: [arg.value] }, next: arg.next };
    }
    if (open?.v === "(" && open.t === "op") {
      const args: LuaValue[] = [];
      let j = i + 4;
      while (tokens[j] && tokens[j]!.v !== ")") {
        const a = luaLiteral(tokens, j, depth + 1);
        if (!a) return null;
        args.push(a.value);
        j = a.next;
        if (tokens[j]?.v === ",") j++;
        else if (tokens[j]?.v !== ")") return null;
      }
      return tokens[j] ? { value: { kind: "font", fn, args }, next: j + 1 } : null;
    }
  }
  return null;
}

function table(tokens: Tok[], i: number, depth: number): { value: LuaTable; next: number } | null {
  const out: LuaTable = { kind: "table", list: [], keys: new Map() };
  let j = i + 1;
  for (;;) {
    const t = tokens[j];
    if (!t) return null;
    if (t.t === "op" && t.v === "}") return { value: out, next: j + 1 };
    let key: string | null = null;
    if (t.t === "name" && tokens[j + 1]?.v === "=" && tokens[j + 1]!.t === "op") ((key = t.v), (j += 2));
    else if (t.v === "[" && t.t === "op" && tokens[j + 1]?.t === "str" && tokens[j + 2]?.v === "]" && tokens[j + 3]?.v === "=") ((key = tokens[j + 1]!.v), (j += 4));
    const v = luaLiteral(tokens, j, depth + 1);
    if (!v) return null;
    if (key === null) out.list.push(v.value);
    else out.keys.set(key, v.value);
    j = v.next;
    if (tokens[j]?.v === "," || tokens[j]?.v === ";") j++;
    else if (tokens[j]?.v !== "}") return null;
  }
}

/** One assignment to a key of the config, at the top of the file or in the table it returns. */
export type LuaSet = { key: string; value: LuaValue | undefined; line: number; text: string; why?: string };

/**
 * The assignments of these keys: `config.KEY = literal` at the file's top level, and `KEY = literal`
 * in a table there (`return { … }`, `local config = { … }`). Each has its value, or `why` it isn't
 * read: worked out, or set inside a function, a loop or an `if`.
 */
export function luaAssignments(text: string, keys: ReadonlySet<string>): LuaSet[] {
  const tokens = luaTokens(text);
  const lines = text.split("\n");
  const out: LuaSet[] = [];
  let block = 0;
  let braces = 0;
  // whether the table open at the top is the config: `return {`, `local config = {`, `config = {`
  let top = false;
  const configTable = (i: number) => {
    const [a, b, c] = [tokens[i - 1], tokens[i - 2], tokens[i - 3]];
    if (a?.t === "name" && a.v === "return") return true;
    return a?.t === "op" && a.v === "=" && b?.t === "name" && !(c?.t === "op" && (c.v === "." || c.v === ":"));
  };
  const said = (t: Tok, at: number) => {
    // (what the line says after the `=`, for the list of what wasn't read)
    const rest = (lines[t.line - 1] ?? "").slice((lines[t.line - 1] ?? "").indexOf("=") + 1).trim().replace(/,$/, "");
    return rest || (tokens[at]?.v ?? "");
  };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.t === "name") {
      if (t.v === "function" || t.v === "if" || t.v === "do" || t.v === "repeat") block++;
      else if ((t.v === "end" || t.v === "until") && block > 0) block--;
    }
    if (t.t === "op" && t.v === "{") {
      if (braces === 0) top = configTable(i);
      braces++;
    }
    if (t.t === "op" && t.v === "}" && braces > 0) braces--;
    // config.KEY = …   (config a plain name: not a.b.KEY, not a method)
    const dotted = t.t === "name" && tokens[i + 1]?.v === "." && tokens[i + 2]?.t === "name" && tokens[i + 3]?.v === "=" && tokens[i + 3]!.t === "op" && !(tokens[i - 1]?.t === "op" && (tokens[i - 1]!.v === "." || tokens[i - 1]!.v === ":"));
    // KEY = …   in the config's table
    const field = braces === 1 && top && t.t === "name" && tokens[i + 1]?.v === "=" && tokens[i + 1]!.t === "op" && (tokens[i - 1]?.v === "{" || tokens[i - 1]?.v === "," || tokens[i - 1]?.v === ";");
    const key = dotted ? tokens[i + 2]!.v : field ? t.v : null;
    if (!key || !keys.has(key) || (dotted && braces > 0)) continue;
    const at = i + (dotted ? 4 : 2);
    const base = { key, line: t.line, text: said(t, at) };
    if (block > 0) {
      out.push({ ...base, value: undefined, why: "set inside a function, loop or if; not read" });
      continue;
    }
    const lit = luaLiteral(tokens, at);
    if (!lit) {
      out.push({ ...base, value: undefined, why: "worked out by the Lua; not read" });
      continue;
    }
    out.push({ ...base, value: lit.value });
    // (past the literal: its braces are its own)
    i = lit.next - 1;
  }
  return out;
}
