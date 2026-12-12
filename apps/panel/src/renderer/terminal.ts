// wat's terminal page: xterm.js drawing what the user's shell prints (the shell itself runs in the
// main process, src/main/terminal). This page can reach its shell, the clipboard and nothing else.
import "@fontsource-variable/jetbrains-mono/wght.css";
import "@fontsource-variable/jetbrains-mono/wght-italic.css";
import "@xterm/xterm/css/xterm.css";
import "./terminal.css";
import { Terminal, type IMarker, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";

type Started = { id: string; nonce: string; shell: string; integrated: boolean; platform: string; home: string };
type Bridge = {
  platform: string;
  start: (size: { cols: number; rows: number }) => Promise<Started>;
  write: (id: string, data: string) => void;
  resize: (id: string, cols: number, rows: number) => void;
  ack: (id: string, chars: number) => void;
  onData: (cb: (id: string, chunk: string) => void) => () => void;
  onExit: (cb: (id: string, code: number) => void) => () => void;
  onCwd: (cb: (id: string, cwd: string) => void) => () => void;
  onCommand: (cb: (id: string, ev: { type: "start" | "end"; id: string; exit: number | null; command: string }) => void) => () => void;
  onLayout: (cb: (layout: { panel: number }) => void) => () => void;
  readClipboard: () => Promise<string>;
  writeClipboard: (text: string) => void;
  writeSelection: (text: string) => void;
  open: (url: string) => void;
};
const api = (window as unknown as { watTerm: Bridge }).watTerm;
const mac = api.platform === "darwin";

/** wat's ink and paper, at night: the page is ink, the text chalk, the cursor the duck's yellow. */
const theme: ITheme = {
  background: "#141413",
  foreground: "#e9e7dd",
  cursor: "#ffc928",
  cursorAccent: "#141413",
  selectionBackground: "#ffc92847",
  selectionInactiveBackground: "#ffc92826",
  scrollbarSliderBackground: "#e9e7dd22",
  scrollbarSliderHoverBackground: "#e9e7dd3a",
  scrollbarSliderActiveBackground: "#e9e7dd55",
  black: "#201f1d",
  red: "#ff7a66",
  green: "#6fcf97",
  yellow: "#ffc928",
  blue: "#8aa2ff",
  magenta: "#d9a0e6",
  cyan: "#7fd1c7",
  white: "#d4d2c8",
  brightBlack: "#77756d",
  brightRed: "#ff9d8c",
  brightGreen: "#93e0b2",
  brightYellow: "#ffdb6b",
  brightBlue: "#adbdff",
  brightMagenta: "#e8bdf1",
  brightCyan: "#a6e3db",
  brightWhite: "#fbfaf6",
};
const FONT = '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, "SF Mono", Menlo, "DejaVu Sans Mono", monospace';
const SIZE = 13;

const stage = document.getElementById("stage")!;
const host = document.getElementById("terminal")!;
const screen = document.createElement("div");
screen.id = "screen";
host.append(screen);

const term = new Terminal({
  allowProposedApi: true,
  fontFamily: FONT,
  fontSize: SIZE,
  lineHeight: 1.3,
  fontWeight: "400",
  fontWeightBold: "700",
  cursorBlink: false,
  cursorStyle: "block",
  cursorInactiveStyle: "outline",
  scrollback: 10_000,
  macOptionClickForcesSelection: true,
  drawBoldTextInBrightColors: false,
  theme,
});
const fit = new FitAddon();
term.loadAddon(fit);
term.loadAddon(new Unicode11Addon());
term.unicode.activeVersion = "11";
// A link in the output opens on Ctrl+click (Cmd+click on a Mac), in the browser: a plain click
// stays a click in the terminal.
term.loadAddon(new WebLinksAddon((e, url) => (mac ? e.metaKey : e.ctrlKey) && api.open(url)));

let session: Started | null = null;

// ── copy and paste ──
const copy = () => {
  const text = term.getSelection();
  if (text) api.writeClipboard(text);
};
const paste = async () => {
  const text = await api.readClipboard();
  if (text) term.paste(text);
};
const zoom = (to: number) => {
  term.options.fontSize = Math.max(8, Math.min(32, to));
  refit();
};
term.attachCustomKeyEventHandler((e) => {
  if (e.type !== "keydown") return true;
  const key = e.key.toLowerCase();
  const swallow = () => (e.preventDefault(), false);
  if (mac) {
    if (!e.metaKey || e.ctrlKey || e.altKey) return true;
    if (key === "c") return term.hasSelection() ? (copy(), swallow()) : true;
    if (key === "v") return void paste(), swallow();
    if (key === "k") return term.clear(), swallow();
    if (key === "a") return term.selectAll(), swallow();
    if (key === "=" || key === "+") return zoom(term.options.fontSize! + 1), swallow();
    if (key === "-") return zoom(term.options.fontSize! - 1), swallow();
    if (key === "0") return zoom(SIZE), swallow();
    return true;
  }
  // Linux: Ctrl+C is the shell's, so copy and paste take Shift, as in every terminal there.
  if (e.ctrlKey && e.shiftKey && !e.altKey) {
    if (key === "c") return copy(), swallow();
    if (key === "v") return void paste(), swallow();
    if (key === "a") return term.selectAll(), swallow();
    if (key === "+" || key === "=") return zoom(term.options.fontSize! + 1), swallow();
  }
  if (e.shiftKey && !e.ctrlKey && !e.altKey && e.key === "Insert") return void paste(), swallow();
  if (e.ctrlKey && !e.shiftKey && !e.altKey) {
    if (e.key === "Insert") return copy(), swallow();
    if (key === "=" || key === "+") return zoom(term.options.fontSize! + 1), swallow();
    if (key === "-") return zoom(term.options.fontSize! - 1), swallow();
    if (key === "0") return zoom(SIZE), swallow();
  }
  return true;
});
// X11's own way: what is selected can be pasted with the middle button.
let selecting: number | undefined;
if (!mac)
  term.onSelectionChange(() => {
    window.clearTimeout(selecting);
    selecting = window.setTimeout(() => term.hasSelection() && api.writeSelection(term.getSelection()), 200);
  });

// ── size ──
let fitting: number | undefined;
const refit = () => {
  window.clearTimeout(fitting);
  fitting = undefined;
  if (screen.clientWidth < 20 || screen.clientHeight < 20) return;
  fit.fit();
};
// (after a pause: a window being dragged, or wat's panel sliding in, settles first)
const refitSoon = () => {
  window.clearTimeout(fitting);
  fitting = window.setTimeout(refit, 70);
};
new ResizeObserver(refitSoon).observe(screen);
term.onResize(({ cols, rows }) => session && api.resize(session.id, cols, rows));
api.onLayout(({ panel }) => {
  stage.style.setProperty("--panel", `${Math.max(0, Math.round(panel))}px`);
  document.documentElement.dataset.watPanel = panel > 0 ? "open" : "closed";
  if (!panel) term.focus();
});

// ── the shell's marks: a failed command gets a stroke of red pen beside its prompt ──
let prompt: IMarker | undefined;
term.parser.registerOscHandler(133, (data) => {
  const [kind, ...rest] = data.split(";");
  if (!session || !rest.includes(`aid=${session.nonce}`)) return false;
  if (kind === "A") prompt = term.registerMarker(0);
  else if (kind === "D") {
    const code = Number(rest[0]);
    if (prompt && !prompt.isDisposed && Number.isInteger(code) && code !== 0 && code !== 130) {
      const d = term.registerDecoration({ marker: prompt, x: 0, width: 1 });
      d?.onRender((el) => {
        el.classList.add("wat-failed");
        el.title = `exit ${code}`;
      });
    }
    prompt = undefined;
  }
  return false;
});

// ── the title: what the shell says, else where it is ──
let cwd = "";
let said = "";
const retitle = () => {
  const home = session?.home ?? "";
  const where = home && (cwd === home || cwd.startsWith(home + "/")) ? "~" + cwd.slice(home.length) : cwd;
  document.title = said || (where ? `${where} — wat` : "wat");
};
term.onTitleChange((t) => ((said = t.trim().slice(0, 200)), retitle()));

/** For the checks (evals, packaged-e2e): what is on the terminal's screen, as text. */
const text = () => {
  const b = term.buffer.active;
  const lines: string[] = [];
  for (let i = 0; i < b.length; i++) lines.push(b.getLine(i)?.translateToString(true) ?? "");
  return lines.join("\n").replace(/\n+$/, "");
};
(window as unknown as { __watTerm: unknown }).__watTerm = { text, term, get session() { return session; } };

async function main() {
  // The font first: xterm measures its cells once, and must measure the real one.
  await Promise.race([
    Promise.all([document.fonts.load(`400 ${SIZE}px "JetBrains Mono Variable"`), document.fonts.load(`700 ${SIZE}px "JetBrains Mono Variable"`), document.fonts.load(`italic 400 ${SIZE}px "JetBrains Mono Variable"`)]),
    new Promise((r) => setTimeout(r, 1500)),
  ]).catch(() => {});
  term.open(screen);
  try {
    const gl = new WebglAddon();
    gl.onContextLoss(() => gl.dispose());
    term.loadAddon(gl);
  } catch {
    /* no WebGL here: xterm draws with the DOM instead */
  }
  refit();
  api.onData((id, chunk) => {
    if (id === session?.id) term.write(chunk, () => api.ack(id, chunk.length));
  });
  api.onCwd((id, dir) => {
    if (id !== session?.id) return;
    cwd = dir;
    retitle();
  });
  let commands = 0;
  api.onCommand((id, ev) => {
    if (id !== session?.id) return;
    const root = document.documentElement.dataset;
    if (ev.type === "start") root.watRunning = ev.command;
    else {
      delete root.watRunning;
      root.watCommands = String(++commands);
      root.watLastCommand = ev.command;
      root.watLastExit = ev.exit === null ? "" : String(ev.exit);
    }
  });
  api.onExit((id, code) => {
    if (id !== session?.id) return;
    // (the window closes with its shell; this shows only if it can't)
    const p = document.createElement("p");
    p.id = "gone";
    p.textContent = `The shell ended${code ? ` (exit ${code})` : ""}.`;
    stage.append(p);
  });
  session = await api.start({ cols: term.cols, rows: term.rows });
  const s = session;
  document.documentElement.dataset.watShell = s.shell;
  term.onData((d) => api.write(s.id, d));
  term.onBinary((d) => api.write(s.id, d));
  // (in case the size changed while the shell was starting)
  api.resize(s.id, term.cols, term.rows);
  retitle();
  term.focus();
  window.addEventListener("focus", () => document.documentElement.dataset.watPanel !== "open" && term.focus());
  document.documentElement.dataset.watReady = "1";
}
void main();
