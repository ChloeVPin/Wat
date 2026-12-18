/**
 * Putting `wat` into the person's shell: the plan shown first, then done on a click.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "../../cn";
import { InkBox, InkCheck, Tick, FINE } from "../../ink/ink";
import type { CommandShell, CommandPlan, CommandResult, SettingsBridge } from "./types";
import { msg, Btn, Link, bringIntoView } from "./bits";

/**
 * Puts the app's own `wat` command on PATH and the shell hook in the rc file. It says exactly what
 * it will touch before anything happens, each part can be left out, and only "Make these changes"
 * changes anything. Already done: one line that says so.
 */
export function TerminalSetup({ plan: getPlan, install, onlyIfNeeded, onDone }: { plan: NonNullable<SettingsBridge["commandPlan"]>; install: NonNullable<SettingsBridge["installCommand"]>; onlyIfNeeded?: boolean; onDone?: () => void }) {
  const [plan, setPlan] = useState<CommandPlan | null>(null);
  const [open, setOpen] = useState(false);
  const [want, setWant] = useState({ link: true, hook: true });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CommandResult | null>(null);
  const load = useCallback((shell?: CommandShell) => getPlan(shell).then(setPlan, () => setPlan(null)), [getPlan]);
  useEffect(() => void load(), [load]);
  // Done before it was shown: nothing to offer (where onlyIfNeeded). Done here: it says so.
  const doneAtFirst = useRef<boolean | null>(null);
  if (plan && doneAtFirst.current === null) doneAtFirst.current = plan.done;
  const shownStale = useRef(false);
  const section = useRef<HTMLElement | null>(null);
  if (!plan?.available || (onlyIfNeeded && doneAtFirst.current)) return null;

  const { link, hook, shell } = plan;
  // Out of date (an AppImage replaced in place, a moved app): the app opens Settings on it, so bring it into view, once.
  const stale = link.state === "stale" && !open && !result && !shownStale.current;
  const canLink = link.state === "missing" || link.state === "stale";
  const canHook = hook.already === null;
  const missing =
    link.state === "stale" ? (
      <>
        Your <code className="font-mono text-label">{link.shown}</code> is from an older copy of wat.
      </>
    ) : canLink && canHook ? (
      <>
        <code className="font-mono text-label">wat</code> isn't in your terminal yet.
      </>
    ) : canHook ? (
      <>
        The hook isn't in <code className="font-mono text-label">{hook.shown}</code> yet.
      </>
    ) : (
      <>
        <code className="font-mono text-label">wat</code> isn't on your PATH yet.
      </>
    );
  const doLink = canLink && want.link;
  const doHook = canHook && want.hook;
  const make = async () => {
    setBusy(true);
    try {
      const r = await install(shell, plan.token, { link: doLink, hook: doHook });
      setResult(r);
      setPlan(r.plan);
      if (r.ok) (setOpen(false), onDone?.());
    } catch (e) {
      setResult({ ok: false, message: msg(e), plan, did: [] });
    } finally {
      setBusy(false);
    }
  };

  const heading = <h2 className="text-body font-semibold">wat in your terminal</h2>;
  const done = result?.ok ? result : null;
  // Where the hook is now, file by file: only files that have it, so none is ever said to lack it unasked.
  const hooksNow = plan.hooks ?? (hook.already ? [{ shell, shown: hook.shown, line: hook.already }] : []);
  const hookList = hooksNow.length > 0 && (
    <ul className="flex flex-col gap-0.5 text-label text-muted-foreground" aria-label="Where the hook is">
      {hooksNow.map((h) => (
        <li key={h.shown} className="flex items-center gap-1.5">
          <Tick size={13} />
          <span>
            Hook in <code className="font-mono text-note">{h.shown}</code>
          </span>
        </li>
      ))}
    </ul>
  );
  return (
    <section
      ref={(el) => {
        section.current = el;
        if (el && stale) {
          shownStale.current = true;
          bringIntoView(el);
        }
      }}
      className="flex flex-col gap-3 border-t border-dashed border-current/15 pt-4"
      aria-label="wat in your terminal"
      data-terminal-setup={plan.done ? "done" : open ? "asking" : "offer"}
    >
      {heading}
      {plan.done && !open ? (
        <div className="flex flex-col gap-1">
          <p className="flex items-center gap-2 text-body">
            <Tick size={16} />
            <span>
              Type <code className="font-mono text-label">wat</code> in a new {shell} terminal.
            </span>
          </p>
          {hookList}
          {done && (
            <p className="text-label text-muted-foreground">
              {done.did.length ? `Done: ${done.did.join(", ")}.` : "Nothing needed changing."}
              {done.backup && <> Backup: <code className="font-mono text-note">{done.backup}</code></>}
            </p>
          )}
        </div>
      ) : !open ? (
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-body leading-snug">{missing}</p>
            {hookList}
          </div>
          <Btn
            onClick={() => {
              setOpen(true);
              setResult(null);
              // What it would change opens below, likely under the fold: keep it, and its button, in view.
              void load(shell).then(() => section.current && bringIntoView(section.current));
            }}
            className="min-h-10 shrink-0 px-4 text-body"
          >
            {link.state === "stale" ? "Replace it" : "Set it up"}
          </Btn>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <ul className="flex flex-col gap-3">
            <li className="flex items-start gap-2.5">
              {canLink ? (
                <InkCheck checked={want.link} onChange={() => setWant((w) => ({ ...w, link: !w.link }))} label={`Link ${link.shown}`} />
              ) : (
                <span className="flex size-5 shrink-0 items-center justify-center">{link.state === "ours" ? <Tick size={16} /> : null}</span>
              )}
              <span className="min-w-0 text-body leading-snug">
                {link.state === "theirs" ? (
                  <>
                    <code className="font-mono text-label">{link.shown}</code> is already there, not from this app. wat leaves it alone.
                  </>
                ) : link.state === "ours" ? (
                  <>
                    <code className="font-mono text-label">{link.shown}</code> is this app's.
                  </>
                ) : (
                  <>
                    {link.state === "stale" ? "Replace" : link.script ? "Write" : "Link"} <code className="font-mono text-label">{link.shown}</code>
                    {link.script ? " (runs wat from this AppImage)" : " to this app's wat"}
                    {link.state === "stale" && (
                      <span className="block text-label text-muted-foreground [overflow-wrap:anywhere]">{link.was && link.was !== link.to ? `It points at ${link.was}.` : "An older wat wrote it."}</span>
                    )}
                  </>
                )}
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              {canHook ? (
                <InkCheck checked={want.hook} onChange={() => setWant((w) => ({ ...w, hook: !w.hook }))} label={`Add ${hook.lines.length} lines to ${hook.shown}`} />
              ) : (
                <span className="flex size-5 shrink-0 items-center justify-center">
                  <Tick size={16} />
                </span>
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-2 text-body leading-snug">
                {canHook ? (
                  <span>
                    Add {hook.lines.length} lines to <code className="font-mono text-label">{hook.shown}</code>
                    {hook.exists ? ", keeping a backup" : " (a new file)"}
                  </span>
                ) : (
                  <span>
                    <code className="font-mono text-label">{hook.shown}</code> already has the hook (line {hook.already}).
                  </span>
                )}
                {canHook && (
                  <InkBox dashed radius={8} weight={FINE} className={cn("px-3 py-2", !want.hook && "opacity-45")}>
                    <pre className="font-mono text-note leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{hook.lines.join("\n")}</pre>
                  </InkBox>
                )}
                <span className="flex items-center gap-2 text-label text-muted-foreground" role="group" aria-label="Your shell">
                  {(plan.shells ?? (["zsh", "bash", "fish"] as const)).map((sh) => (
                    <button
                      key={sh}
                      type="button"
                      aria-pressed={sh === shell}
                      className={cn("rounded px-1 underline-offset-4", sh === shell ? "font-semibold text-foreground underline decoration-[var(--hl)] decoration-2" : "hover:text-foreground")}
                      onClick={() => sh !== shell && (setResult(null), void load(sh))}
                    >
                      {sh}
                    </button>
                  ))}
                </span>
              </div>
            </li>
          </ul>
          {plan.shadowed && (
            <p className="text-label text-muted-foreground">
              Another <code className="font-mono text-note">wat</code> comes first on your PATH: <code className="font-mono text-note [overflow-wrap:anywhere]">{plan.shadowed}</code>
            </p>
          )}
          <div className="flex items-center gap-4">
            <Btn onClick={() => void make()} disabled={busy || (!doLink && !doHook)} busy={busy} className="flex-1">
              {busy ? "Changing…" : "Make these changes"}
            </Btn>
            <Link onClick={() => (setOpen(false), setResult(null))} disabled={busy}>
              Not now
            </Link>
          </div>
        </div>
      )}
      {result && !result.ok && (
        <p className="text-label leading-snug text-pen" role="alert">
          {result.message}
          {result.did.length > 0 && ` (Done before that: ${result.did.join(", ")}.)`}
        </p>
      )}
    </section>
  );
}
