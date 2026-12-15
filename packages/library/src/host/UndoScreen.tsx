// Undo, as a screen of its own. Ctrl/Cmd+Z (or the footer's Undo) shows exactly what undo would
// put back and changes nothing; pressing it again, or the button, does that; then the screen says
// what is back. Where wat can't put something back it says so and how to do it by hand.
//
// What undo can do is decided by the host (Electron: the main process, from wat's own log of what it
// changed); this side only shows a plan and asks for that same plan, by its id, to run.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../cn";
import { INK, InkBox, OK, ReturnKey, Scribble, Tick, FINE, MARKER, PEN } from "../ink/ink";
import { Duck, type DuckMood, type DuckPose } from "../ink/art";
import { Lede, Page, setMood, Title } from "../components/shared";

export type UndoStep = { text: string; cmd?: string };
/** What undo would do now (the same shape as @wat/tools' UndoPlan). */
export type UndoPlan = {
  id: string;
  /** run: wat can put it back; how: it can't, `steps` say how by hand; none: nothing to undo */
  can: "run" | "how" | "none";
  title: string;
  items: string[];
  note?: string;
  button?: string;
  steps?: UndoStep[];
  blocked?: string[];
  at?: string;
  did?: string;
};
export type UndoDone = { ok: boolean; title: string; items: string[]; note?: string; steps?: UndoStep[]; message: string };
export type UndoBridge = {
  plan(): Promise<UndoPlan>;
  run(id: string): Promise<UndoDone>;
  /** set aside a change wat can't undo, and look at the one before it */
  pass(id: string): Promise<UndoPlan>;
};

export type UndoView =
  | { phase: "looking" }
  | { phase: "plan"; plan: UndoPlan; since: number }
  | { phase: "running"; plan: UndoPlan }
  | { phase: "done"; plan: UndoPlan; done: UndoDone }
  | { phase: "error"; message: string };

const why = (e: unknown) => (e instanceof Error ? e.message : String(e)) || "unknown error";

/**
 * The undo screen's state. `press` is Ctrl/Cmd+Z: the first shows the plan, the next (on a plan wat
 * can run) runs it; on a finished undo it looks at the change before. `onDone` hears every result,
 * also one that lands after the screen was closed.
 */
export function useUndo(bridge: UndoBridge | undefined, onDone?: (d: UndoDone, open: boolean) => void) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<UndoView>({ phase: "looking" });
  const ticket = useRef(0);
  const isOpen = useRef(false);
  isOpen.current = open;
  const said = useRef(onDone);
  said.current = onDone;

  const look = (get: () => Promise<UndoPlan>) => {
    const t = ++ticket.current;
    setView({ phase: "looking" });
    get().then(
      (plan) => t === ticket.current && setView({ phase: "plan", plan, since: Date.now() }),
      (e) => t === ticket.current && setView({ phase: "error", message: why(e) }),
    );
  };
  const show = () => {
    if (!bridge) return;
    setOpen(true);
    // (an undo still running keeps its screen: it says what came back when it has)
    if (view.phase !== "running") look(() => bridge.plan());
  };
  const run = () => {
    if (!bridge || view.phase !== "plan" || view.plan.can !== "run") return;
    // A double press doesn't sail through the screen that names what it touches.
    if (Date.now() - view.since < 350) return;
    const plan = view.plan;
    const t = ++ticket.current;
    setView({ phase: "running", plan });
    setMood("look");
    bridge.run(plan.id).then(
      (done) => {
        if (t !== ticket.current) return;
        setView({ phase: "done", plan, done });
        setMood(done.ok ? "happy" : "worried");
        said.current?.(done, isOpen.current);
      },
      (e) => {
        if (t !== ticket.current) return;
        const done: UndoDone = { ok: false, title: "Undo didn't finish", items: [], message: why(e) };
        setView({ phase: "done", plan, done });
        setMood("worried");
        said.current?.(done, isOpen.current);
      },
    );
  };
  const pass = () => {
    if (!bridge || view.phase !== "plan" || view.plan.can !== "how") return;
    const id = view.plan.id;
    look(() => bridge.pass(id));
  };
  const close = () => {
    // (a running undo is not dropped: it finishes, and onDone says how it went)
    if (view.phase !== "running") ++ticket.current;
    setOpen(false);
  };
  const press = () => {
    if (!open) return show();
    if (view.phase === "plan" && view.plan.can === "run") return run();
    if (view.phase === "done" || view.phase === "error") return show();
  };
  return { open, view, show, run, pass, close, press };
}

/** "2 minutes ago" */
export function ago(iso: string | undefined, now = Date.now()): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return m === 1 ? "a minute ago" : `${m} minutes ago`;
  const h = Math.round(m / 60);
  if (h < 24) return h === 1 ? "an hour ago" : `${h} hours ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

function Copy({ text, copy }: { text: string; copy?: (t: string) => Promise<unknown> }) {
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
      stroke={state === "done" ? OK : undefined}
      className={cn("flex h-7 shrink-0 items-center gap-1 px-2 text-label font-semibold", state === "done" && "text-ok", state === "error" && "text-pen")}
      onClick={() =>
        void copy(text).then(
          (r) => setState((r as { ok?: unknown } | undefined)?.ok === false ? "error" : "done"),
          () => setState("error"),
        )
      }
      aria-label={`Copy: ${text}`}
      data-wat-act=""
    >
      {state === "done" ? (
        <>
          <Tick size={13} />
          Copied
        </>
      ) : state === "error" ? (
        "Couldn't copy"
      ) : (
        "Copy"
      )}
    </InkBox>
  );
}

/** By hand: numbered, each command on its own line with a copy button. */
function Steps({ steps, copy, label }: { steps: UndoStep[]; copy?: (t: string) => Promise<unknown>; label: string }) {
  if (!steps.length) return null;
  return (
    <section className="flex flex-col gap-2" aria-label={label} data-wat-undo-steps="">
      <h2 className="text-body font-semibold">{label}</h2>
      <ol className="flex flex-col gap-3">
        {steps.map((s, i) => (
          <li key={i} className="flex gap-2.5">
            <span className="w-4 shrink-0 text-right font-semibold text-muted-foreground tabular-nums" aria-hidden="true">
              {steps.length > 1 ? `${i + 1}.` : "–"}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <p className="text-body leading-snug text-pretty">{s.text}</p>
              {s.cmd && (
                <div className="flex items-center gap-2">
                  <code className="min-w-0 flex-1 font-mono text-note leading-snug [overflow-wrap:anywhere]" data-wat-undo-cmd="">
                    <span className="select-none opacity-50" aria-hidden="true">$ </span>
                    {s.cmd}
                  </code>
                  <Copy text={s.cmd} copy={copy} />
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** What it names: paths, commits, branches, packages. One per line, never cut off. */
function Items({ items, done, gone }: { items: string[]; done?: boolean; gone?: boolean }) {
  if (!items.length) return null;
  // A long list (63 folders) is all there, in a box of its own that scrolls, so the question above
  // it and the button under it stay in view together.
  const long = items.length > 8;
  return (
    <ul
      className={cn("flex flex-col gap-1.5", long && "max-h-[min(42vh,340px)] overflow-y-auto rounded-lg py-2 pr-2 pl-3 shadow-[inset_0_0_0_1px_var(--border)] [scrollbar-width:thin]")}
      tabIndex={long ? 0 : undefined}
      aria-label={long ? `${items.length} in all` : undefined}
      data-wat-undo-items=""
    >
      {items.map((it, i) => (
        <li key={i} className={cn("flex items-start gap-2 font-mono text-label leading-snug [overflow-wrap:anywhere]", gone && "text-muted-foreground")}>
          {done ? <Tick size={15} className="mt-px" /> : <span className="mt-[0.55em] h-[1.5px] w-2.5 shrink-0 rounded bg-current opacity-50" aria-hidden="true" />}
          <span className="min-w-0">{it}</span>
        </li>
      ))}
    </ul>
  );
}

function Head({ title, mood, pose, seed }: { title: ReactNode; mood: DuckMood; pose: DuckPose; seed: number }) {
  return (
    <header className="flex items-end justify-between gap-3">
      <Title id="wat-undo-title">{title}</Title>
      <svg viewBox="-40 -58 100 62" className="-mb-1 h-12 w-20 shrink-0" aria-hidden="true">
        <Duck mood={mood} pose={pose} seed={seed} />
      </svg>
    </header>
  );
}

/** A full-width button in the panel's style (RunButton's look; it runs a host call, not a screen's action). */
function Big({ children, onClick, primary, busy, done, hint, ...rest }: { children: ReactNode; onClick: () => void; primary?: boolean; busy?: boolean; done?: boolean; hint?: ReactNode } & Record<`data-${string}`, string | undefined>) {
  return (
    <InkBox
      as="button"
      type="button"
      fill={primary && !done ? "hatch" : "none"}
      stroke={done ? OK : INK}
      weight={primary ? MARKER : PEN}
      radius={12}
      className={cn("flex min-h-12 flex-1 flex-wrap content-center items-baseline-last justify-between gap-x-3 px-4 py-2.5 text-left text-body font-semibold transition-transform duration-100 active:translate-y-px", done && "text-ok")}
      onClick={onClick}
      aria-disabled={busy || undefined}
      data-wat-primary={primary && !busy ? "" : undefined}
      data-wat-act=""
      {...rest}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2 text-balance">
        {busy && <Scribble color={INK} />}
        {children}
      </span>
      {hint && (
        <span className="shrink-0 text-label font-normal whitespace-nowrap opacity-60" aria-hidden="true">
          {hint}
        </span>
      )}
    </InkBox>
  );
}

export function UndoScreen({ view, onRun, onPass, onClose, copy, mod }: { view: UndoView; onRun: () => void; onPass: () => void; onClose: () => void; copy?: (t: string) => Promise<unknown>; mod: string }) {
  const back = (primary: boolean) => (
    <Big primary={primary} onClick={onClose} hint={primary ? <ReturnKey /> : undefined} data-wat-undo-close="">
      Back to the screen
    </Big>
  );
  let body: ReactNode;
  let heard = "";
  if (view.phase === "looking") {
    heard = "Looking at what wat changed";
    body = (
      <>
        <Head title="Undo" mood="plain" pose="stand" seed={41} />
        <Lede className="flex items-center gap-2">
          <Scribble color="currentColor" />
          Looking at what wat changed…
        </Lede>
      </>
    );
  } else if (view.phase === "error") {
    heard = "Undo couldn't look";
    body = (
      <>
        <Head title="Undo couldn't look" mood="worried" pose="stand" seed={42} />
        <Lede className="text-pen">{view.message}</Lede>
        <p className="text-body leading-snug text-muted-foreground">Nothing was changed.</p>
        <div className="flex">{back(true)}</div>
      </>
    );
  } else if (view.phase === "done") {
    const d = view.done;
    heard = `${d.title}. ${d.ok ? (d.note ?? "") : d.message}`;
    body = (
      <>
        <Head title={d.title} mood={d.ok ? "happy" : "worried"} pose={d.ok ? "stand" : "point"} seed={43} />
        <Items items={d.items} done={d.ok} />
        {!d.ok && <Lede className="text-pen" data-wat-undo-why="">{d.message}</Lede>}
        {d.note && <p className="text-body leading-snug text-muted-foreground text-pretty">{d.note}</p>}
        <Steps steps={d.steps ?? []} copy={copy} label={d.ok ? "The rest, by hand" : "To do it by hand"} />
        <div className="flex">{back(true)}</div>
        <p className="text-label leading-snug text-muted-foreground">
          {mod}Z again looks at the change before it.
        </p>
      </>
    );
  } else {
    const plan = view.plan;
    const running = view.phase === "running";
    const when = ago(plan.at);
    const lead = plan.did ? `${plan.did}${when ? `, ${when}` : ""}.` : "";
    if (plan.can === "none") {
      heard = plan.title;
      body = (
        <>
          <Head title={plan.title} mood="plain" pose="stand" seed={44} />
          {plan.note && <Lede>{plan.note}</Lede>}
          <div className="flex">{back(true)}</div>
        </>
      );
    } else if (plan.can === "how") {
      heard = `${plan.title}. ${lead}`;
      body = (
        <>
          <Head title={plan.title} mood="wat" pose="point" seed={45} />
          {lead && <Lede data-wat-undo-did="">{lead}</Lede>}
          <Items items={plan.items} />
          <Steps steps={plan.steps ?? []} copy={copy} label="How to undo it" />
          <div className="flex">{back(true)}</div>
          <div className="flex flex-col gap-1">
            <Big onClick={onPass} data-wat-undo-pass="">
              Leave it, look at the change before
            </Big>
            <p className="px-1 text-label leading-snug text-muted-foreground">This one stays as it is, and undo won't offer it again.</p>
          </div>
        </>
      );
    } else {
      heard = `${plan.title} ${plan.items.join(", ")}. Press ${mod}Z again or Enter to do it, or Escape to cancel.`;
      body = (
        <>
          <Head title={plan.title} mood="plain" pose="point" seed={46} />
          {lead && <Lede data-wat-undo-did="">{lead}</Lede>}
          <Items items={plan.items} />
          {plan.blocked?.length ? (
            <section className="flex flex-col gap-1.5" aria-label="Staying as it is" data-wat-undo-blocked="">
              <h2 className="text-body font-semibold text-pen">Staying as it is</h2>
              <ul className="flex flex-col gap-1">
                {plan.blocked.map((b, i) => (
                  <li key={i} className="text-label leading-snug text-pretty text-muted-foreground [overflow-wrap:anywhere]">
                    {b}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {plan.note && <p className="text-body leading-snug text-muted-foreground text-pretty">{plan.note}</p>}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-3">
              <Big primary busy={running} onClick={onRun} hint={running ? undefined : <>{mod}Z or <ReturnKey /></>} data-wat-undo-run="">
                {running ? "Putting it back…" : (plan.button ?? "Undo it")}
              </Big>
              {!running && (
                <button type="button" className="px-1 text-body underline decoration-ink-soft underline-offset-4" onClick={onClose} aria-keyshortcuts="Escape" data-wat-cancel="">
                  Cancel
                </button>
              )}
            </div>
          </div>
          <Steps steps={plan.steps ?? []} copy={copy} label="By hand" />
        </>
      );
    }
  }
  return (
    <Page className="pt-4" aria-labelledby="wat-undo-title" data-wat-undo={view.phase} data-can={view.phase === "plan" || view.phase === "running" ? view.plan.can : undefined} data-ok={view.phase === "done" ? String(view.done.ok) : undefined}>
      {body}
      <span role="status" aria-live="polite" className="sr-only">
        {heard}
      </span>
    </Page>
  );
}
