/**
 * Opening a file from the terminal's output in the person's editor, at the line the output named.
 *
 * $VISUAL (else $EDITOR) is read for one thing only: which program it names. If that is a
 * graphical editor wat knows how to point at a line, wat starts that program itself, with
 * arguments it builds here from the file's absolute path and two numbers. The variable is never
 * run as a command line: no shell sees it, its own flags are dropped, and a terminal editor
 * (vim, nano) or anything unknown is not started at all; the file then opens with whatever the
 * system opens it with.
 */
import path from "node:path";

export type Target = { path: string; line: number; col: number | null };
export type EditorStart = { name: string; bin: string; args: string[] };

type Style = "goto" | "colon" | "line-flag" | "mate" | "kate" | "plus";
/** Graphical editors that take a line, by the name of their command. */
const EDITORS: Record<string, Style> = {
  code: "goto", "code-insiders": "goto", codium: "goto", vscodium: "goto", cursor: "goto", windsurf: "goto", positron: "goto", trae: "goto",
  zed: "colon", zeditor: "colon", zedit: "colon", subl: "colon", sublime_text: "colon", atom: "colon", pulsar: "colon",
  idea: "line-flag", webstorm: "line-flag", pycharm: "line-flag", goland: "line-flag", clion: "line-flag", rubymine: "line-flag", phpstorm: "line-flag", rider: "line-flag", rustrover: "line-flag", fleet: "line-flag",
  mate: "mate", kate: "kate", gedit: "plus", "gnome-text-editor": "plus",
};

/** The program $VISUAL or $EDITOR names: its first word, as a bare command name or an absolute path. Anything else is nobody. */
export function editorWord(env: { VISUAL?: string; EDITOR?: string }): string | null {
  const raw = (env.VISUAL || env.EDITOR || "").trim();
  // eslint-disable-next-line no-control-regex
  if (!raw || /[\x00-\x1f\x7f]/.test(raw)) return null;
  const quoted = /^(["'])(.+?)\1/.exec(raw);
  const word = quoted ? quoted[2]! : raw.split(/\s+/)[0]!;
  // a name, or a full path to one: no `sh -c …`, no relative path, nothing with shell syntax in it
  if (!/^(?:\/[\w@.+ -]+)*\/?[\w@.+-]+$/.test(word) || word.includes("..")) return null;
  if (word.includes("/") && !path.isAbsolute(word)) return null;
  return word;
}

/** The arguments that open `t` at its line in this kind of editor. `t.path` is absolute. */
export function editorArgs(style: Style, t: Target): string[] {
  const line = String(Math.max(1, Math.floor(t.line)));
  const col = String(Math.max(1, Math.floor(t.col ?? 1)));
  switch (style) {
    case "goto":
      return ["--goto", `${t.path}:${line}:${col}`];
    case "colon":
      return [`${t.path}:${line}:${col}`];
    case "line-flag":
      return ["--line", line, "--column", col, t.path];
    case "mate":
      return ["-l", `${line}:${col}`, t.path];
    case "kate":
      return ["--line", line, "--column", col, t.path];
    case "plus":
      return [`+${line}`, t.path];
  }
}

/**
 * How to start the person's editor on `t`, or null when $VISUAL/$EDITOR names no graphical editor
 * wat knows, or its program can't be found (the caller then opens the file the system's way).
 * `isProgram` says whether a path is an executable file; `dirs` are searched for a bare name.
 */
export function editorStart(env: { VISUAL?: string; EDITOR?: string; PATH?: string }, t: Target, isProgram: (p: string) => boolean, extraDirs: string[] = []): EditorStart | null {
  if (!path.isAbsolute(t.path) || t.path.includes("\0") || !Number.isFinite(t.line)) return null;
  const word = editorWord(env);
  if (!word) return null;
  const name = path.basename(word);
  const style = EDITORS[name.toLowerCase()];
  if (!style) return null;
  let bin: string | null = null;
  if (path.isAbsolute(word)) bin = isProgram(word) ? word : null;
  else {
    for (const dir of [...(env.PATH ?? "").split(":"), ...extraDirs]) {
      if (!dir || !path.isAbsolute(dir)) continue;
      const candidate = path.join(dir, name);
      if (isProgram(candidate)) {
        bin = candidate;
        break;
      }
    }
  }
  return bin ? { name, bin, args: editorArgs(style, t) } : null;
}

/** A path as the terminal showed it → the file it means, from the folder its command ran in. Null: not a path wat will touch. */
export function resolveShown(shown: unknown, cwd: unknown, home: string): string | null {
  if (typeof shown !== "string" || !shown || shown.length > 1024 || shown.includes("\0")) return null;
  if (shown === "~" || shown.startsWith("~/")) return path.join(home, shown.slice(1));
  if (path.isAbsolute(shown)) return path.normalize(shown);
  if (typeof cwd !== "string" || !path.isAbsolute(cwd) || cwd.length > 4096 || cwd.includes("\0")) return null;
  return path.resolve(cwd, shown);
}
