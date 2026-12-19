// Links in the output of wat's terminal (main/terminal/links.ts finds them): a port, a pid, a file
// with a line, a failed command's error line. The one under the pointer gets a stroke of the duck's
// yellow drawn under it and a line saying what a click does. (Moved out of terminal.ts as it was.)
import type { IMarker, Terminal } from "@xterm/xterm";
import { errorSpan, findLinks, pathCandidates, type TermLink } from "../main/terminal/links";
import { stroke, svg } from "./term-ink";

type Link = { kind: "port"; port: number } | { kind: "pid"; pid: number } | { kind: "path"; cwd: string; path: string; line: number; col: number | null };
type LinkBridge = { linksExist: (cwd: string, paths: string[]) => Promise<boolean[]>; link: (id: string, link: Link) => void; openCaught: (commandId: string) => void };
/** What of a pane its links read. */
export type LinkPane = {
  term: Terminal;
  session: { id: string } | null;
  cwd: string;
  dir: string;
  regions: { marker: IMarker; cwd: string }[];
  files: Map<string, { ok: boolean; at: number }>;
  failures: { entry?: string; line?: string; from?: IMarker; to?: IMarker }[];
  /** the dim line under a screen brought back (term-restore.ts): what is above it is not this shell's output */
  floor?: IMarker;
};

export function makeLinks(api: LinkBridge) {
  type Cell = { x: number; row: number };
  /** The whole line a row belongs to (a long line wraps over several rows), and the cell of each of its characters. */
  function lineAt(term: Terminal, row: number): { text: string; cells: Cell[]; first: number; last: number } | null {
    const b = term.buffer.active;
    let first = row;
    while (first > 0 && b.getLine(first)?.isWrapped) first--;
    let last = row;
    while (last + 1 < b.length && b.getLine(last + 1)?.isWrapped) last++;
    if (last - first > 40) return null;
    let text = "";
    const cells: Cell[] = [];
    for (let r = first; r <= last; r++) {
      const line = b.getLine(r);
      if (!line) return null;
      for (let x = 0; x < term.cols; x++) {
        const cell = line.getCell(x);
        if (!cell || cell.getWidth() === 0) continue;
        const chars = cell.getChars() || " ";
        text += chars;
        for (let i = 0; i < chars.length; i++) cells.push({ x, row: r });
      }
    }
    return { text, cells, first, last };
  }
  const SAYS = {
    port: (l: Extract<TermLink, { kind: "port" }>) => `port ${l.port}: click to see who holds it`,
    pid: (l: Extract<TermLink, { kind: "pid" }>) => `pid ${l.pid}: click to see what it is`,
    path: (l: Extract<TermLink, { kind: "path" }>) => `click to open at line ${l.line} in your editor`,
  };
  async function linksAt(t: LinkPane, y: number) {
    const { term } = t;
    // a full-screen program that reads the mouse keeps its clicks
    if (!t.session || term.modes.mouseTrackingMode !== "none") return undefined;
    const at = lineAt(term, y - 1);
    if (!at || !at.text.trim()) return undefined;
    // (a screen brought back from before: its ports, pids and files may be gone or someone else's)
    if (t.floor && !t.floor.isDisposed && at.first <= t.floor.line) return undefined;
    const cwd = [...t.regions].reverse().find((r) => !r.marker.isDisposed && r.marker.line >= 0 && r.marker.line <= at.first)?.cwd ?? (t.dir || t.cwd);
    // Files: only the ones that are there, from the folder the command ran in.
    const now = Date.now();
    const key = (p: string) => `${cwd}\n${p}`;
    const unknown = pathCandidates(at.text).filter((p) => (t.files.get(key(p))?.at ?? 0) < now - 5000).slice(0, 32);
    if (unknown.length && cwd) {
      const there = await api.linksExist(cwd, unknown).catch(() => [] as boolean[]);
      unknown.forEach((p, i) => t.files.set(key(p), { ok: !!there[i], at: now }));
      if (t.files.size > 400) for (const k of [...t.files.keys()].slice(0, 200)) t.files.delete(k);
    }
    type Found = { start: number; end: number; text: string; says: string; go: () => void };
    const found: Found[] = findLinks(at.text, (p) => !!t.files.get(key(p))?.ok).map((l) => ({
      start: l.start, end: l.end, text: l.text,
      says: l.kind === "port" ? SAYS.port(l) : l.kind === "pid" ? SAYS.pid(l) : SAYS.path(l),
      go: () => api.link(t.session!.id, l.kind === "port" ? { kind: "port", port: l.port } : l.kind === "pid" ? { kind: "pid", pid: l.pid } : { kind: "path", cwd, path: l.path, line: l.line, col: l.col }),
    }));
    // The line of a failed command that says what went wrong: wat's fix for it.
    const failed = t.failures.find((f) => f.entry && f.line && f.from && f.to && !f.from.isDisposed && !f.to.isDisposed && f.from.line <= at.first && at.last <= f.to.line);
    const span = failed ? errorSpan(at.text, failed.line!) : null;
    if (failed && span) {
      // (a port or a file inside that line keeps its own link; the rest of the line is the fix's)
      const free = found.every((l) => l.end <= span.start || l.start >= span.end);
      if (free) found.push({ ...span, text: at.text.slice(span.start, span.end), says: "click for wat's fix", go: () => api.openCaught(failed.entry!) });
    }
    return found
      .filter((l) => at.cells[l.start] && at.cells[l.end - 1] && at.cells[l.start]!.row <= y - 1 && at.cells[l.end - 1]!.row >= y - 1)
      .map((l) => {
        const a = at.cells[l.start]!;
        const z = at.cells[l.end - 1]!;
        const range = { start: { x: a.x + 1, y: a.row + 1 }, end: { x: z.x + 1, y: z.row + 1 } };
        const top = () => term.buffer.active.viewportY;
        return {
          range, text: l.text,
          decorations: { pointerCursor: true, underline: false },
          // (a click, not the end of a drag that selected text)
          activate: (e: MouseEvent) => e.button === 0 && !term.hasSelection() && (hint(term, null), l.go()),
          hover: () => hint(term, { x: range.start.x, y: range.start.y - top() }, { x: range.end.x, y: range.end.y - top() }, l.says),
          leave: () => hint(term, null),
        };
      });
  }

  /**
   * What a link under the pointer looks like: a stroke of the duck's yellow drawn under it by hand,
   * and a line above saying what a click does. `from` and `to` are cells of the visible screen
   * (1-based, inclusive); null takes it away.
   */
  let hinted: HTMLElement | null = null;
  function hint(term: Terminal, from: { x: number; y: number } | null, to?: { x: number; y: number }, says?: string) {
    hinted?.remove();
    hinted = null;
    const screen = term.element?.querySelector<HTMLElement>(".xterm-screen");
    if (!from || !to || !screen) return;
    const w = screen.clientWidth / term.cols;
    const h = screen.clientHeight / term.rows;
    const box = document.createElement("div");
    box.className = "wat-link";
    for (let y = from.y; y <= to.y; y++) {
      const x0 = y === from.y ? from.x : 1;
      const x1 = y === to.y ? to.x : term.cols;
      const width = Math.max(4, (x1 - x0 + 1) * w);
      const points: [number, number][] = [];
      const steps = Math.max(2, Math.round(width / 28));
      for (let i = 0; i <= steps; i++) points.push([(i / steps) * width, 3]);
      const line = svg("under", `0 0 ${width.toFixed(1)} 6`, [{ d: stroke(points, x0 * 31 + y * 7 + Math.round(width), 0.7) }]);
      line.style.cssText = `left:${((x0 - 1) * w).toFixed(1)}px;top:${(y * h - 4).toFixed(1)}px;width:${width.toFixed(1)}px`;
      box.append(line);
    }
    if (says) {
      const tip = document.createElement("div");
      tip.className = "tip";
      tip.textContent = says;
      const above = from.y > 2;
      tip.style.cssText = `left:${Math.max(0, Math.min((from.x - 1) * w, screen.clientWidth - 280)).toFixed(1)}px;${above ? `bottom:${(screen.clientHeight - (from.y - 1) * h + 3).toFixed(1)}px` : `top:${(to.y * h + 6).toFixed(1)}px`}`;
      box.append(tip);
    }
    screen.append(box);
    hinted = box;
  }
  return { linksAt, hint };
}
