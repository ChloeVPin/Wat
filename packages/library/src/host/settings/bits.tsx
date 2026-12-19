/**
 * The small pieces Settings is drawn from: buttons, links, copy, a switch, a seconds field, and
 * the "More" that opens the rest of a line in place.
 */
import { useEffect, useId, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "../../cn";
import { draw, InkBox, InkCheck, ReturnKey, Scribble, Sketch, Tick, PEN, FINE, MARKER, STEADY } from "../../ink/ink";
import type { DetectedAgent } from "./types";

export const MOD_KEY = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";
export const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};
export const secs = (ms: number) => (ms < 100 ? `${Math.max(1, Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`);

/* ---- Drawn bits ---- */

export function Doodle({ kind, className }: { kind: "agent" | "key"; className?: string }) {
  const shapes = useMemo(
    () =>
      kind === "agent"
        ? [
            draw.path("M3 6Q3 3 6 3H26Q29 3 29 6V21Q29 24 26 24H6Q3 24 3 21Z", { seed: 41, roughness: STEADY, strokeWidth: PEN }),
            draw.path("M8 10L12.5 13.5L8 17", { seed: 42, roughness: STEADY, strokeWidth: PEN }),
            draw.line(15, 18, 22, 18, { seed: 43, roughness: STEADY, strokeWidth: PEN }),
          ]
        : [
            draw.circle(9, 14, 11, { seed: 44, roughness: STEADY, strokeWidth: PEN }),
            draw.circle(8, 14, 2.4, { seed: 45, roughness: STEADY, strokeWidth: FINE }),
            draw.path("M14.5 14H29M24 14V19M28 14V18", { seed: 46, roughness: STEADY, strokeWidth: PEN }),
          ],
    [kind],
  );
  return (
    <svg viewBox="0 0 32 27" className={cn("h-6 w-7 shrink-0 overflow-visible", className)} aria-hidden="true">
      <Sketch shapes={shapes} />
    </svg>
  );
}

/** A hand-drawn button. Primary is scribbled in with highlighter; Enter presses it. */
export function Btn({ primary, busy, children, className, keyHint = primary, ...rest }: { primary?: boolean; busy?: boolean; keyHint?: boolean; children: ReactNode; className?: string } & React.ComponentProps<"button">) {
  return (
    <InkBox
      as="button"
      type="button"
      fill={primary ? "hatch" : "none"}
      weight={primary ? MARKER : PEN}
      radius={12}
      // (a long label wraps, balanced, in the room the key leaves it; the key sits on its last line)
      className={cn("flex min-h-12 flex-wrap content-center items-baseline-last justify-between gap-x-3 px-5 text-left text-body font-semibold transition-transform duration-100 active:translate-y-px disabled:opacity-45", className)}
      data-wat-primary={primary ? "" : undefined}
      aria-busy={busy || undefined}
      {...rest}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2 text-balance">
        {busy && <Scribble />}
        {children}
      </span>
      {keyHint && !busy && <span className="text-label font-normal opacity-60" aria-hidden="true"><ReturnKey /></span>}
    </InkBox>
  );
}

/** Text that acts: small, underlined, pencil-coloured. */
export function Link({ className, danger, ...rest }: React.ComponentProps<"button"> & { danger?: boolean }) {
  return <button type="button" className={cn("text-label underline decoration-current/40 underline-offset-4 disabled:opacity-45", danger ? "text-pen" : "text-muted-foreground hover:text-foreground", className)} {...rest} />;
}

/** Arrow keys move between the buttons of a group; Tab enters and leaves it in one step. */
export function onRoving(e: KeyboardEvent<HTMLElement>) {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!step && e.key !== "Home" && e.key !== "End") return;
  const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-roving]:not(:disabled)")];
  const i = items.indexOf(document.activeElement as HTMLButtonElement);
  if (i < 0) return;
  e.preventDefault();
  const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (i + step! + items.length) % items.length;
  items.forEach((b, j) => (b.tabIndex = j === next ? 0 : -1));
  items[next]!.focus();
  return items[next]!;
}

export function Copy({ text, copy, label = "Copy", className }: { text: string; copy?: (t: string) => Promise<unknown>; label?: string; className?: string }) {
  const [state, setState] = useState<"idle" | "done" | "error">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const t = setTimeout(() => setState("idle"), 1600);
    return () => clearTimeout(t);
  }, [state]);
  if (!copy) return null;
  return (
    <InkBox
      as="button"
      type="button"
      radius={7}
      weight={FINE}
      stroke={state === "done" ? "var(--tick)" : undefined}
      className={cn("flex h-7 shrink-0 items-center gap-1 px-2 text-label font-semibold", state === "done" && "text-ok", state === "error" && "text-pen", className)}
      onClick={() =>
        void copy(text).then(
          (r) => setState((r as { ok?: unknown } | undefined)?.ok === false ? "error" : "done"),
          () => setState("error"),
        )
      }
      aria-label={`${label}: ${text}`}
    >
      {state === "done" ? <><Tick size={13} />Copied</> : state === "error" ? "Couldn't copy" : label}
    </InkBox>
  );
}

/** A shell line to run, with a copy button. */
export function CommandLine({ text, copy }: { text: string; copy?: (t: string) => Promise<unknown> }) {
  const runnable = !/^see /i.test(text);
  return (
    <div className="flex items-center gap-2">
      <code className="min-w-0 flex-1 font-mono text-note leading-snug [overflow-wrap:anywhere]">
        {runnable && <span className="select-none opacity-50" aria-hidden="true">$ </span>}
        {text}
      </code>
      {runnable && <Copy text={text} copy={copy} />}
    </div>
  );
}

/** "Run `claude` in a terminal and sign in" → its command, for a copy button. */
export const quoted = (s: string) => /`([^`]+)`/.exec(s)?.[1] ?? null;
/** The agent's own sign-in command, when a failed try says it isn't signed in (and names that command). */
export const signInCmd = (message: string, agent: DetectedAgent | null) => {
  const cmd = agent && quoted(agent.signIn);
  return cmd && message.includes(`\`${cmd}\``) ? cmd : null;
};

/** A message with `code` spans, drawn as code rather than with its backticks. */
export function Rich({ text }: { text: string }) {
  const parts = text.split(/`([^`]+)`/);
  return <>{parts.map((p, i) => (i % 2 ? <code key={i} className="font-mono text-[0.9em]">{p}</code> : p))}</>;
}

/**
 * Not signed in: the agent's own sign-in command is the thing to do next, so it is the big button
 * (it copies the command; wat never runs it), and trying again is the small one.
 */
export function SignInStep({ cmd, copy, retry, trying }: { cmd: string; copy?: (t: string) => Promise<unknown>; retry: () => void; trying: boolean }) {
  const [state, setState] = useState<"idle" | "done" | "error">("idle");
  const doCopy = () =>
    void (copy ?? ((t: string) => navigator.clipboard.writeText(t)))(cmd).then(
      (r) => setState((r as { ok?: unknown } | undefined)?.ok === false ? "error" : "done"),
      () => setState("error"),
    );
  return (
    <div className="flex flex-col gap-2" data-sign-in={cmd}>
      <div className="flex items-center gap-4">
        <Btn primary onClick={doCopy} className="min-w-0 flex-1" aria-label={`Copy ${cmd}`}>
          {state === "done" ? (
            <span className="flex items-center gap-1.5">
              <Tick size={15} /> Copied
            </span>
          ) : (
            <span className="min-w-0 truncate">
              Copy <code className="font-mono text-[0.9em]">{cmd}</code>
            </span>
          )}
        </Btn>
        <Link onClick={retry} disabled={trying}>
          {trying ? "Trying…" : "Try again"}
        </Link>
      </div>
      {/* What to do is already said, once, above; only a copy that failed needs more words. */}
      <p className="text-label text-pen empty:hidden" aria-live="polite">
        {state === "error" && (
          <>
            Couldn't copy. Run <code className="font-mono text-note">{cmd}</code> in a terminal yourself.
          </>
        )}
      </p>
    </div>
  );
}

/* ---- wat's terminal: its own switches (the desktop app only) ---- */

/**
 * One switch: a box to tick, what it is, and a line on what it does. Saved the moment it changes.
 * `more`: the rest of what there is to say, behind "More" under the line.
 */
export function Switch({ name, on, onChange, title, children, more, disabled }: { name: string; on: boolean; onChange: (on: boolean) => void; title: string; children: ReactNode; more?: ReactNode; disabled?: boolean }) {
  return (
    <li className={cn("flex items-start gap-2.5", disabled && "opacity-50")} data-terminal-pref={name} data-on={on}>
      <InkCheck checked={on} onChange={() => onChange(!on)} label={title} disabled={disabled} />
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-body leading-snug font-normal">{title}</span>
        <span className="text-label leading-snug text-muted-foreground text-pretty">{children}</span>
        {more && <More>{more}</More>}
      </div>
    </li>
  );
}

/** The details under a line, opened in place by a small "More" under it. */
export function More({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <span id={id} hidden={!open} className="text-label leading-snug text-muted-foreground text-pretty" data-more-text="">
        {children}
      </span>
      <Link className="self-start" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} data-more="">
        {open ? "Less" : "More"}
      </Link>
    </>
  );
}

/** A small box for a whole number of seconds, written in the line that explains it. Saved on leaving it, or Enter. */
export function Seconds({ value, onChange, disabled, min = 1, max = 3600, label = "Seconds a command runs before wat tells you it finished", name = "notify" }: { value: number; onChange: (n: number) => void; disabled?: boolean; min?: number; max?: number; label?: string; name?: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const save = () => {
    const n = Math.round(Number(text));
    const next = Math.min(max, Math.max(min, n));
    if (text.trim() && Number.isFinite(n) && next !== value) onChange(next);
    else setText(String(value));
  };
  return (
    <input
      value={text}
      inputMode="numeric"
      aria-label={label}
      data-terminal-seconds={name === "notify" ? "" : name}
      disabled={disabled}
      onChange={(e) => setText(e.target.value.replace(/[^0-9]/g, "").slice(0, 4))}
      onBlur={save}
      onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), save())}
      className="mx-0.5 inline-block h-[22px] w-[44px] rounded-[5px] border border-dashed border-ink-soft/60 bg-transparent text-center font-mono text-note text-foreground outline-none focus:border-solid focus:border-ink"
    />
  );
}

/* ---- wat in your terminal (the installed app only) ---- */

/**
 * Scrolls `el` into view and keeps it there while the page above it settles (a model list that
 * loads late pushes it down), until the person scrolls, types or clicks, or 2 s have passed.
 */
export function bringIntoView(el: HTMLElement) {
  const show = () => el.scrollIntoView({ block: "end" });
  show();
  const page = el.parentElement;
  if (!page || typeof ResizeObserver === "undefined") return;
  const watch = new ResizeObserver(show);
  watch.observe(page);
  const events = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
  const stop = () => {
    watch.disconnect();
    for (const t of events) window.removeEventListener(t, stop, true);
  };
  for (const t of events) window.addEventListener(t, stop, true);
  setTimeout(stop, 2000);
}
