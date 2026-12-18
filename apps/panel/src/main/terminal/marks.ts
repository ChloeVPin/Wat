/**
 * Shell-integration marks in a terminal's output stream.
 *
 * wat's terminal starts the user's shell with a small script (src/shell) that prints invisible
 * marks around each command: OSC 133 (A: a prompt starts, B: the prompt ended and typing starts,
 * C: the command starts running, D: it ended, with its exit code) and OSC 7 (the working
 * directory). This reads them out of the stream as it arrives, in whatever pieces the pty hands
 * over. Everything else, other escape sequences included, comes through as text, in order.
 *
 * It also reads what a program says about itself (status.ts): OSC 7501 (program status), OSC 9 and
 * OSC 777 (a notification asked for), and the bell rung in plain output. Those are marks for main
 * to hear; the window still gets every byte as it came.
 */

export type Mark =
  | { type: "text"; text: string }
  | { type: "prompt"; aid: string | null }
  | { type: "input"; aid: string | null }
  | { type: "run"; aid: string | null; command: string | null }
  | { type: "done"; aid: string | null; exit: number | null }
  | { type: "cwd"; path: string }
  /** OSC 7501, the body after `7501;` */
  | { type: "status"; body: string }
  /** OSC 9 or OSC 777, the body after the number */
  | { type: "notify"; code: "9" | "777"; body: string }
  /** BEL in plain output (not one that ends an escape sequence) */
  | { type: "bell" };

const ESC = "\x1b";
const BEL = "\x07";
/** An OSC that hasn't ended after this many characters is not one of ours: let it through as text. */
const MAX_OSC = 64 * 1024;

const decode = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    // a lone % or a broken sequence: decode what can be decoded
    return s.replace(/%([0-9A-Fa-f]{2})/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
  }
};

/** `file://host/path` (percent-encoded) → the path. null: not a local file URL. */
export function cwdFromOsc7(body: string): string | null {
  const m = /^file:\/\/[^/]*(\/.*)$/s.exec(body);
  if (!m) return null;
  const p = decode(m[1]!);
  return p.includes("\0") ? null : p;
}

/** The body of an OSC (without its introducer and terminator) → a mark, or null when it is not one wat reads. */
export function parseOsc(body: string): Mark | null {
  if (body.startsWith("7;")) {
    const p = cwdFromOsc7(body.slice(2));
    return p ? { type: "cwd", path: p } : null;
  }
  if (body.startsWith("7501;")) return { type: "status", body: body.slice(5) };
  if (body.startsWith("9;")) return { type: "notify", code: "9", body: body.slice(2) };
  if (body.startsWith("777;")) return { type: "notify", code: "777", body: body.slice(4) };
  if (!body.startsWith("133;")) return null;
  const [kind, ...rest] = body.slice(4).split(";");
  const opts = new Map<string, string>();
  const plain: string[] = [];
  for (const r of rest) {
    const eq = r.indexOf("=");
    if (eq > 0) opts.set(r.slice(0, eq), r.slice(eq + 1));
    else plain.push(r);
  }
  const aid = opts.get("aid") ?? null;
  switch (kind) {
    case "A":
      return { type: "prompt", aid };
    case "B":
      return { type: "input", aid };
    case "C": {
      const url = opts.get("cmdline_url");
      return { type: "run", aid, command: url === undefined ? null : decode(url) };
    }
    case "D": {
      const code = plain[0];
      return { type: "done", aid, exit: code !== undefined && /^-?\d{1,10}$/.test(code) ? Number(code) : null };
    }
    default:
      return null;
  }
}

export class MarkParser {
  /** The start of an escape sequence that the next chunk may finish. */
  private held = "";

  push(chunk: string): Mark[] {
    const out: Mark[] = [];
    const data = this.held + chunk;
    this.held = "";
    let text = "";
    let bell = false;
    const flush = () => {
      if (text) out.push({ type: "text", text });
      text = "";
    };
    /** plain output, outside any escape sequence: where a bell is a bell */
    const plain = (s: string) => {
      if (s.includes(BEL)) bell = true;
      text += s;
    };
    let i = 0;
    while (i < data.length) {
      const esc = data.indexOf(ESC, i);
      if (esc < 0) {
        plain(data.slice(i));
        break;
      }
      plain(data.slice(i, esc));
      if (esc + 1 >= data.length) {
        // a lone ESC at the end: the next chunk says what it starts
        this.held = ESC;
        break;
      }
      const kind = data[esc + 1]!;
      if (kind === "P" || kind === "X" || kind === "^" || kind === "_") {
        // A device control string (tmux's passthrough is one) runs to ST. What is inside it,
        // marks included, is for whoever it is addressed to: text here. ESC ESC is an escaped ESC.
        let j = esc + 2;
        let end = -1;
        for (; j < data.length; j++) {
          if (data[j] !== ESC) continue;
          if (j + 1 >= data.length) break;
          if (data[j + 1] === ESC) j++;
          else {
            end = data[j + 1] === "\\" ? j + 2 : j;
            break;
          }
        }
        if (end < 0 && data.length - esc <= MAX_OSC) {
          this.held = data.slice(esc);
          break;
        }
        if (end < 0) end = data.length;
        text += data.slice(esc, end);
        i = end;
        continue;
      }
      if (kind !== "]") {
        // not an OSC: text, for whoever strips escape codes later
        text += ESC;
        i = esc + 1;
        continue;
      }
      // An OSC runs to BEL or ST (ESC \). Any other ESC, CAN or SUB inside it cancels it.
      let end = -1;
      let after = -1;
      let cancelled = -1;
      for (let j = esc + 2; j < data.length; j++) {
        const c = data[j]!;
        if (c === BEL) {
          end = j;
          after = j + 1;
          break;
        }
        if (c === "\x18" || c === "\x1a") {
          cancelled = j + 1;
          break;
        }
        if (c === ESC) {
          if (j + 1 >= data.length) break; // ESC at the very end: could still be ST
          if (data[j + 1] === "\\") {
            end = j;
            after = j + 2;
          } else cancelled = j;
          break;
        }
      }
      if (end >= 0) {
        const mark = parseOsc(data.slice(esc + 2, end));
        if (mark) {
          flush();
          out.push(mark);
        } else text += data.slice(esc, after);
        i = after;
        continue;
      }
      if (cancelled >= 0) {
        text += data.slice(esc, cancelled);
        i = cancelled;
        continue;
      }
      // unfinished: wait for the rest, unless it is too long to be a mark
      if (data.length - esc > MAX_OSC) {
        text += data.slice(esc);
        break;
      }
      this.held = data.slice(esc);
      break;
    }
    flush();
    if (bell) out.push({ type: "bell" });
    return out;
  }
}
