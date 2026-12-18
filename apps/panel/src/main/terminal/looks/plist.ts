/**
 * An XML property list (what macOS's `plutil -convert xml1` writes), read without ever throwing:
 * dict, array, string, real, integer, true and false. A date or data value is passed over (null).
 * Anything else makes the whole of it unreadable (undefined), rather than half read.
 */
export type PlistValue = string | number | boolean | null | PlistValue[] | PlistDict;
/** A dict, as a Map: a key can be any string. */
export type PlistDict = Map<string, PlistValue>;

type Tag = { kind: "open" | "close" | "empty"; name: string } | { kind: "text"; text: string };

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (all, e: string) => {
    const n = e.startsWith("#x") ? parseInt(e.slice(2), 16) : e.startsWith("#") ? Number(e.slice(1)) : NaN;
    return Number.isFinite(n) ? (n <= 0x10ffff ? String.fromCodePoint(n) : all) : (ENTITIES[e] ?? all);
  });

const MAX_NESTING = 64;

/** The XML's tags and the text between them; comments, `<?xml …?>` and `<!DOCTYPE …>` left out. */
function tags(xml: string): Tag[] | null {
  const out: Tag[] = [];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(\/?)([A-Za-z][\w.-]*)(?:\s[^>]*?)?(\/?)>|([^<]+)|(<)/g;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    if (m[5]) return null;
    if (m[4] !== undefined) out.push({ kind: "text", text: m[4] });
    else if (m[2]) out.push({ kind: m[1] ? "close" : m[3] ? "empty" : "open", name: m[2] });
  }
  return out;
}

/** The plist's one value (its root dict, for a preferences file), or undefined when it can't be read. */
export function parsePlist(xml: string): PlistValue | undefined {
  try {
    const t = tags(xml);
    if (!t) return undefined;
    let i = 0;
    const blank = () => {
      while (t[i]?.kind === "text" && !(t[i] as { text: string }).text.trim()) i++;
    };
    /** text up to the close of `name` (empty when there is none) */
    const textUntil = (name: string): string => {
      let s = "";
      while (t[i]?.kind === "text") s += (t[i++] as { text: string }).text;
      const c = t[i++];
      if (!c || c.kind !== "close" || c.name !== name) throw new Error("not closed");
      return decode(s);
    };
    const value = (depth: number): PlistValue => {
      if (depth > MAX_NESTING) throw new Error("too deep");
      blank();
      const tag = t[i++];
      if (!tag || tag.kind === "text" || tag.kind === "close") throw new Error("not a value");
      const empty = tag.kind === "empty";
      switch (tag.name) {
        case "true":
        case "false":
          if (!empty) textUntil(tag.name);
          return tag.name === "true";
        case "string":
          return empty ? "" : textUntil("string");
        case "real":
        case "integer": {
          const n = Number(empty ? "" : textUntil(tag.name).trim());
          if (!Number.isFinite(n)) throw new Error("not a number");
          return n;
        }
        case "date":
        case "data":
          if (!empty) textUntil(tag.name);
          return null;
        case "array": {
          const out: PlistValue[] = [];
          if (empty) return out;
          for (;;) {
            blank();
            const c = t[i];
            if (c?.kind === "close" && c.name === "array") return (i++, out);
            out.push(value(depth + 1));
          }
        }
        case "dict": {
          const out: PlistDict = new Map();
          if (empty) return out;
          for (;;) {
            blank();
            const c = t[i++];
            if (c?.kind === "close" && c.name === "dict") return out;
            if (c?.kind !== "open" || c.name !== "key") throw new Error("not a key");
            const k = textUntil("key");
            out.set(k, value(depth + 1));
          }
        }
        default:
          throw new Error("not a plist value");
      }
    };
    blank();
    const root = t[i];
    if (root?.kind === "open" && root.name === "plist") {
      i++;
      const v = value(0);
      blank();
      const end = t[i];
      return end?.kind === "close" && end.name === "plist" ? v : undefined;
    }
    return value(0);
  } catch {
    return undefined;
  }
}
