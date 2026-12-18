/**
 * How wat's terminal looks (the desktop app only): its colours, how see-through its background
 * is, its font and its cursor. The panel keeps its own look; this is the terminal's.
 *
 * Every change is saved the moment it is made and the terminal takes it at once (the host's
 * apps/panel/src/main/terminal/prefs.ts checks every value). "Use my Ghostty settings", and the
 * same for iTerm2, kitty, Alacritty and WezTerm, is offered for each of those whose config is on
 * this machine (asked by the files' names; none is opened). A click reads that config, applies what
 * it found, and shows what it found and what it couldn't use, with a way back to what was there before.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "../cn";
import { InkBox, InkCheck, INK, PEN, FINE } from "../ink/ink";

/* ---- The bridge (mirrors apps/panel/src/main/terminal/window.ts terminalLookInfo, terminal/looks/) ---- */

export type CursorStyle = "block" | "bar" | "underline";
export type LookPreset = { id: string; name: string; background: string; foreground: string; cursor: string; palette: string[]; light: boolean };
export type TerminalLookInfo = {
  platform: string;
  presets: LookPreset[];
  /** the colours "Use my … settings" brought, when there are some (named after the terminal) */
  custom: LookPreset | null;
  /** whether a see-through background shows at once, with blur and without (else: the next time the window opens) */
  seeThroughNow: { blur: boolean; solid: boolean };
  /** blur behind a see-through background is a choice here (macOS) */
  blur: boolean;
  /** an X11 desktop: see-through needs a compositor */
  compositorNeeded: boolean;
  /** font names to suggest */
  fonts: string[];
};
export type LookPrefs = {
  opacity?: number;
  blur?: boolean;
  fontFamily?: string;
  fontSize?: number;
  lineHeight?: number;
  cursorStyle?: CursorStyle;
  cursorBlink?: boolean;
  theme?: string;
  colors?: unknown;
};
export type LookFound = {
  from: string;
  files: string[];
  theme: { name: string; found: boolean } | null;
  preset?: string;
  profile?: string;
  background?: string;
  foreground?: string;
  cursor?: string;
  selection?: string;
  palette: Record<string, string>;
  fontFamily?: string;
  fontSize?: number;
  opacity?: number;
  blur?: boolean;
  cursorStyle?: CursorStyle;
  cursorBlink?: boolean;
  skipped: string[];
};
/** Another terminal whose config is on this machine (found by the file's name; not read yet). */
export type LookHere = { id: string; name: string };
/** Its config, read on the click: what it said, and what wat would change for it. */
export type LookResult = LookHere & { found: LookFound; patch: LookPrefs };
export type TerminalLookBridge = {
  /** Only the desktop app has these: the terminal's presets and what its window can show, and other terminals' configs, read when asked. */
  terminalLook?(): Promise<TerminalLookInfo>;
  terminalLooks?(): Promise<LookHere[]>;
  terminalLookFrom?(id: string): Promise<LookResult | null>;
};

const OPACITY = { min: 30, max: 100 };
const SIZE = { min: 8, max: 32 };
const LINE = { min: 1, max: 2 };
const FONT_OK = /^[\p{L}\p{N}][\p{L}\p{N} ._+&()-]*$/u;
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const LOOK_KEYS = ["opacity", "blur", "fontFamily", "fontSize", "lineHeight", "cursorStyle", "cursorBlink", "theme", "colors"] as const;

/**
 * Whether this machine draws a font by that name: text set in it measures differently from the
 * same text in each generic family it would otherwise fall back to.
 */
function installed(name: string): boolean {
  if (typeof document === "undefined") return true;
  const c = document.createElement("canvas").getContext("2d");
  if (!c) return true;
  const sample = "mmmmmmmmmlli10OO@#WW";
  return ["monospace", "serif", "sans-serif"].some((generic) => {
    c.font = `40px ${generic}`;
    const plain = c.measureText(sample).width;
    c.font = `40px "${name}", ${generic}`;
    return c.measureText(sample).width !== plain;
  });
}
/** wat's own font comes with the terminal: it is there whether or not the system has it. */
const bundled = (name: string) => /^jetbrains ?mono$/i.test(name.trim());

export function TerminalLook({ get, set, info: getInfo, looks, lookFrom }: {
  get: () => Promise<object>;
  set: (patch: LookPrefs) => Promise<unknown>;
  info: () => Promise<TerminalLookInfo>;
  looks?: () => Promise<LookHere[]>;
  lookFrom?: (id: string) => Promise<LookResult | null>;
}) {
  const [prefs, setPrefs] = useState<LookPrefs | null>(null);
  const [info, setInfo] = useState<TerminalLookInfo | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const reload = useCallback(() => Promise.all([get().then((p) => setPrefs(p as LookPrefs)), getInfo().then(setInfo)]).catch(() => {}), [get, getInfo]);
  useEffect(() => void reload(), [reload]);
  const change = (patch: LookPrefs) => {
    setPrefs((p) => ({ ...p, ...patch }));
    setProblem(null);
    return set(patch).then(
      (p) => setPrefs(p as LookPrefs),
      (e) => (setProblem(msg(e)), void get().then((p) => setPrefs(p as LookPrefs), () => {})),
    );
  };
  // The slider saves as it moves, a few times a second at most.
  const pending = useRef<{ t: ReturnType<typeof setTimeout> | null; patch: LookPrefs }>({ t: null, patch: {} });
  const changeSoon = (patch: LookPrefs) => {
    setPrefs((p) => ({ ...p, ...patch }));
    const q = pending.current;
    q.patch = { ...q.patch, ...patch };
    if (q.t) return;
    q.t = setTimeout(() => {
      const p = q.patch;
      q.t = null;
      q.patch = {};
      void change(p);
    }, 90);
  };
  useEffect(() => () => void (pending.current.t && clearTimeout(pending.current.t)), []);
  if (!prefs || !info || prefs.opacity === undefined) return null;

  const presets = info.custom ? [...info.presets, info.custom] : info.presets;
  const opacity = prefs.opacity ?? 100;
  const blur = !!prefs.blur;
  const live = info.blur && blur ? info.seeThroughNow.blur : info.seeThroughNow.solid;
  // A see-through background: when it shows, and what it needs.
  const note =
    opacity >= 100 ? null
    : !live ? "Shows see-through the next time the terminal window opens."
    : info.platform === "win32" ? "Windows 11 blurs what shows through."
    : info.compositorNeeded ? "Needs a compositor. Without one the background only gets darker."
    : null;
  return (
    <section className="flex flex-col gap-4 border-t border-dashed border-current/15 pt-4" aria-label="How the terminal looks" data-terminal-look="">
      <div className="flex flex-col gap-1">
        <h2 className="text-body font-semibold">How the terminal looks</h2>
        <p className="text-label leading-snug text-muted-foreground text-pretty">Changes show in the terminal at once. The panel keeps its own look.</p>
      </div>

      <Row label="Colours" id="wat-look-colours">
        <div role="group" aria-labelledby="wat-look-colours" className="flex flex-wrap gap-1.5">
          {presets.map((t) => (
            <Swatch key={t.id} preset={t} on={prefs.theme === t.id} onClick={() => void change({ theme: t.id })} />
          ))}
        </div>
        {looks && lookFrom && <FromTerminals here={looks} read={lookFrom} prefs={prefs} apply={(patch) => change(patch).then(() => reload())} />}
      </Row>

      <Row label="Background" id="wat-look-background">
        <div className="flex items-center gap-3">
          <input
            type="range"
            min={OPACITY.min}
            max={OPACITY.max}
            step={1}
            value={opacity}
            aria-labelledby="wat-look-background"
            aria-valuetext={`${opacity} percent`}
            data-terminal-opacity=""
            onChange={(e) => changeSoon({ opacity: Number(e.target.value) })}
            className="h-5 w-44 cursor-default accent-[var(--ink)]"
          />
          <span className="w-12 font-mono text-note tabular-nums">{opacity}%</span>
        </div>
        {info.blur && (
          <label className="flex items-center gap-2.5 text-label" data-terminal-blur={blur}>
            <InkCheck checked={blur} onChange={() => void change({ blur: !blur })} label="Blur what shows through" disabled={opacity >= 100} />
            <span className={cn(opacity >= 100 && "opacity-50")}>Blur what shows through</span>
          </label>
        )}
        {note && (
          <p className="text-label leading-snug text-muted-foreground text-pretty" data-terminal-look-note="">
            {note}
          </p>
        )}
      </Row>

      <Row label="Font" id="wat-look-font">
        <FontFields prefs={prefs} fonts={info.fonts} change={change} />
      </Row>

      <Row label="Cursor" id="wat-look-cursor">
        <div className="flex flex-wrap items-center gap-3">
          <div role="group" aria-labelledby="wat-look-cursor" className="flex gap-1.5">
            {(["block", "bar", "underline"] as const).map((c) => (
              <InkBox
                key={c}
                as="button"
                type="button"
                aria-pressed={prefs.cursorStyle === c}
                data-terminal-cursor={c}
                fill={prefs.cursorStyle === c ? "hatch" : "none"}
                weight={prefs.cursorStyle === c ? PEN : FINE}
                stroke={prefs.cursorStyle === c ? INK : "color-mix(in srgb, var(--ink-soft) 80%, transparent)"}
                radius={8}
                className="flex min-h-8 items-center gap-2 px-2.5 py-0.5 text-label"
                onClick={() => void change({ cursorStyle: c })}
              >
                <CursorMark style={c} />
                {c === "block" ? "Block" : c === "bar" ? "Bar" : "Underline"}
              </InkBox>
            ))}
          </div>
          <label className="flex items-center gap-2.5 text-label">
            <InkCheck checked={!!prefs.cursorBlink} onChange={() => void change({ cursorBlink: !prefs.cursorBlink })} label="Blink" />
            Blink
          </label>
        </div>
      </Row>

      {problem && <p className="text-label text-pen" role="alert">{problem}</p>}
    </section>
  );
}

function Row({ label, id, children }: { label: string; id: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-body font-normal" id={id}>{label}</span>
      {children}
    </div>
  );
}

/** A theme to pick: its background with a few of its colours on it, and its name. */
export function Swatch({ preset: t, on, onClick }: { preset: LookPreset; on: boolean; onClick: () => void }) {
  return (
    <InkBox
      as="button"
      type="button"
      aria-pressed={on}
      title={t.name}
      data-terminal-theme={t.id}
      fill={on ? "hatch" : "none"}
      weight={on ? PEN : FINE}
      stroke={on ? INK : "color-mix(in srgb, var(--ink-soft) 80%, transparent)"}
      radius={8}
      className="flex min-h-8 items-center gap-2 py-1 pr-2.5 pl-1.5 text-label"
      onClick={onClick}
    >
      <span className="flex h-5 items-center gap-[3px] rounded-[4px] px-1.5" style={{ background: t.background, boxShadow: `inset 0 0 0 1px ${t.foreground}33` }} aria-hidden="true">
        {[1, 2, 3, 4, 5].map((i) => (
          <span key={i} className="size-[5px] rounded-full" style={{ background: t.palette[i] }} />
        ))}
        <span className="ml-0.5 h-2.5 w-[5px] rounded-[1px]" style={{ background: t.cursor }} />
      </span>
      {t.name}
    </InkBox>
  );
}

/** A cursor shape, drawn small beside its name. */
function CursorMark({ style }: { style: CursorStyle }) {
  return (
    <span className="relative inline-block h-3.5 w-2 shrink-0" aria-hidden="true">
      <span className={cn("absolute bg-current", style === "block" ? "inset-0 opacity-70" : style === "bar" ? "top-0 bottom-0 left-0 w-[2px]" : "right-0 bottom-0 left-0 h-[2px]")} />
    </span>
  );
}

/** The font's name (any installed monospace font), its size, and how tall a row is. Each is saved on leaving it, or Enter. */
function FontFields({ prefs, fonts, change }: { prefs: LookPrefs; fonts: string[]; change: (p: LookPrefs) => Promise<unknown> }) {
  const [name, setName] = useState(prefs.fontFamily ?? "");
  useEffect(() => setName(prefs.fontFamily ?? ""), [prefs.fontFamily]);
  const [bad, setBad] = useState(false);
  // Suggestions: the names this machine draws (measured once, here).
  const here = useMemo(() => fonts.filter((f) => installed(f)).slice(0, 200), [fonts]);
  const saved = prefs.fontFamily ?? "";
  const missing = !!saved && !bundled(saved) && !installed(saved);
  const commit = () => {
    const n = name.trim().replace(/\s+/g, " ");
    if (n && (n.length > 64 || !FONT_OK.test(n))) return setBad(true);
    setBad(false);
    if (n !== saved) void change({ fontFamily: n });
  };
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-label">
        <input
          value={name}
          list="wat-look-fonts"
          placeholder="JetBrains Mono"
          aria-label="Font, by name"
          spellCheck={false}
          data-terminal-font=""
          onChange={(e) => (setName(e.target.value.slice(0, 80)), setBad(false))}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), commit())}
          className="h-8 w-56 rounded-[7px] border border-dashed border-ink-soft/60 bg-transparent px-2 font-mono text-label text-foreground outline-none focus:border-solid focus:border-ink"
        />
        <datalist id="wat-look-fonts">
          {here.map((f) => (
            <option key={f} value={f} />
          ))}
        </datalist>
        <label className="flex items-center gap-1.5">
          Size
          <Num value={prefs.fontSize ?? 13} min={SIZE.min} max={SIZE.max} step={0.5} label="Font size" name="fontSize" onChange={(n) => void change({ fontSize: n })} />
        </label>
        <label className="flex items-center gap-1.5">
          Line height
          <Num value={prefs.lineHeight ?? 1.3} min={LINE.min} max={LINE.max} step={0.05} label="Line height" name="lineHeight" onChange={(n) => void change({ lineHeight: n })} />
        </label>
      </div>
      {bad ? (
        <p className="text-label text-pen" role="alert">A font's name: letters, digits and spaces.</p>
      ) : missing ? (
        <p className="text-label leading-snug text-muted-foreground" data-terminal-font-missing="">{saved} isn't installed here. The terminal uses JetBrains Mono.</p>
      ) : null}
    </div>
  );
}

/** A small box for a number, rounded to its step and kept in its range. Saved on leaving it, or Enter. */
function Num({ value, min, max, step, label, name, onChange }: { value: number; min: number; max: number; step: number; label: string; name: string; onChange: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const save = () => {
    const n = Number(text.replace(",", "."));
    const next = Math.round(Math.min(max, Math.max(min, Math.round(n / step) * step)) * 100) / 100;
    if (text.trim() && Number.isFinite(n) && next !== value) onChange(next);
    else setText(String(value));
  };
  return (
    <input
      value={text}
      inputMode="decimal"
      aria-label={label}
      data-terminal-number={name}
      onChange={(e) => setText(e.target.value.replace(/[^0-9.,]/g, "").slice(0, 5))}
      onBlur={save}
      onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), save())}
      className="inline-block h-[24px] w-[48px] rounded-[5px] border border-dashed border-ink-soft/60 bg-transparent text-center font-mono text-note text-foreground outline-none focus:border-solid focus:border-ink"
    />
  );
}

/**
 * "Use my Ghostty settings", "Use my kitty settings"…: one small button for each terminal whose
 * config is here (none: nothing at all). A click reads it, applies it, shows what it found,
 * and offers to put back what it changed.
 */
export function FromTerminals({ here: whichHere, read, prefs, apply }: { here: () => Promise<LookHere[]>; read: (id: string) => Promise<LookResult | null>; prefs: LookPrefs; apply: (p: LookPrefs) => Promise<unknown> }) {
  const [here, setHere] = useState<LookHere[]>([]);
  const [state, setState] = useState<{ phase: "idle" } | { phase: "reading"; id: string } | { phase: "none"; name: string } | { phase: "done"; found: LookFound; before: LookPrefs; applied: boolean } | { phase: "failed"; message: string }>({ phase: "idle" });
  useEffect(() => {
    let live = true;
    whichHere().then((list) => live && setHere(list.map(({ id, name }) => ({ id, name }))), () => {});
    return () => void (live = false);
  }, [whichHere]);
  const go = async (id: string, name: string) => {
    setState({ phase: "reading", id });
    try {
      const r = await read(id);
      if (!r) return setState({ phase: "none", name });
      const keys = Object.keys(r.patch) as (keyof LookPrefs)[];
      // what to put back: the settings it changes, as they were
      const before = Object.fromEntries(keys.filter((k) => (LOOK_KEYS as readonly string[]).includes(k)).map((k) => [k, prefs[k]])) as LookPrefs;
      if (keys.length) await apply(r.patch);
      setState({ phase: "done", found: r.found, before, applied: keys.length > 0 });
    } catch (e) {
      setState({ phase: "failed", message: msg(e) });
    }
  };
  const undo = async () => {
    if (state.phase !== "done") return;
    await apply(state.before);
    setState({ phase: "idle" });
  };
  if (!here.length) return null;
  const link = "text-label underline decoration-current/40 underline-offset-4 text-muted-foreground hover:text-foreground disabled:opacity-45";
  return (
    <div className="flex flex-col gap-1.5" data-terminal-from={state.phase}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {here.map(({ id, name }) => (
          <button key={id} type="button" className={link} onClick={() => void go(id, name)} disabled={state.phase === "reading"} data-terminal-from-read={id}>
            {state.phase === "reading" && state.id === id ? `Reading ${name}'s config…` : `Use my ${name} settings`}
          </button>
        ))}
        {state.phase === "done" && state.applied && (
          <button type="button" className={link} onClick={() => void undo()} data-terminal-from-undo="">
            Put back how it was
          </button>
        )}
      </div>
      {state.phase === "none" && <p className="text-label text-muted-foreground">No {state.name} config on this machine now. Nothing changed.</p>}
      {state.phase === "failed" && <p className="text-label text-pen" role="alert">{state.message}</p>}
      {state.phase === "done" && <Found found={state.found} applied={state.applied} />}
    </div>
  );
}

/** What the config said, line by line, and what wat couldn't use. */
function Found({ found: f, applied }: { found: LookFound; applied: boolean }) {
  const set = Object.keys(f.palette).length;
  const colours = [f.background && `background ${f.background}`, f.foreground && `text ${f.foreground}`, set && `${set} of the 16 palette colours`, f.cursor && `cursor ${f.cursor}`, f.selection && `selection ${f.selection}`].filter(Boolean).join(", ");
  const lines: [string, string][] = [];
  if (f.profile) lines.push(["Profile", f.profile]);
  if (f.theme) lines.push(["Theme", f.theme.found ? f.theme.name : `${f.theme.name} (its file wasn't found)`]);
  if (colours) lines.push(["Colours", colours]);
  if (f.fontFamily || f.fontSize) lines.push(["Font", [f.fontFamily, f.fontSize && `${f.fontSize}`].filter(Boolean).join(", ")]);
  if (f.opacity !== undefined) lines.push(["Background", `${f.opacity}%${f.opacity < OPACITY.min ? ` (wat goes down to ${OPACITY.min}%)` : ""}${f.blur ? ", blurred" : ""}`]);
  if (f.cursorStyle || f.cursorBlink !== undefined) lines.push(["Cursor", [f.cursorStyle, f.cursorBlink !== undefined && (f.cursorBlink ? "blinks" : "still")].filter(Boolean).join(", ")]);
  return (
    <div className="flex flex-col gap-1 rounded-[8px] border border-dashed border-current/20 px-3 py-2 text-label leading-snug" data-terminal-from-found={f.from} role="status">
      <span className="text-muted-foreground">
        {applied ? "Applied" : "Nothing to apply"} from <span className="font-mono text-note">{f.files.join(", ")}</span>
      </span>
      {lines.map(([k, v]) => (
        <span key={k}>
          <span className="font-normal">{k}:</span> {v}
        </span>
      ))}
      {f.skipped.length > 0 && (
        <span className="text-muted-foreground">
          Not used: {f.skipped.slice(0, 6).map((s, i) => (
            <span key={i}>
              {i > 0 && "; "}
              <span className="font-mono text-note">{s}</span>
            </span>
          ))}
        </span>
      )}
    </div>
  );
}
