/**
 * The key field: a key goes in and never comes back; Try it is a dry run.
 */
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "../../cn";
import { InkBox, Scribble, Tick, Underline, PEN } from "../../ink/ink";
import { Mascot } from "../../ink/art";
import type { KeyStorage, PresetInfo } from "./types";
import { hostOf, secs, Link, Copy, Rich } from "./bits";

/* ---- The key ---- */

const STORAGE: Record<KeyStorage, string> = {
  keychain: "Kept in the system keychain. It never comes back to this screen.",
  file: "No keyring on this machine, so it's kept in ~/.wat/secrets.json, readable only by you.",
  unavailable: "This machine can't store keys.",
};

export function KeyField({ preset, keySet, keySource, keyVar, storage, readOnly, copy, onSave }: {
  preset: PresetInfo; keySet: boolean; keySource: "stored" | "env" | null; keyVar?: string | null; storage: KeyStorage; readOnly: boolean;
  copy?: (t: string) => Promise<unknown>;
  /** null forgets; resolves to an error message, or "" when it worked */
  onSave: (key: string | null) => Promise<string>;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const noteId = useId();
  const [filled, setFilled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [forgetArmed, setForgetArmed] = useState(false);
  const [optionalOpen, setOptionalOpen] = useState(false);
  useEffect(() => {
    setReplacing(false);
    setForgetArmed(false);
    setError("");
    setOptionalOpen(false);
  }, [preset.id]);
  useEffect(() => {
    if (!forgetArmed) return;
    const t = setTimeout(() => setForgetArmed(false), 4000);
    return () => clearTimeout(t);
  }, [forgetArmed]);

  const save = async () => {
    const el = ref.current;
    const key = el?.value.trim() ?? "";
    if (!key || busy) return;
    setBusy(true);
    setError("");
    const e = await onSave(key);
    setBusy(false);
    if (e) return setError(e);
    // Handed over: the field forgets it at once.
    if (el) el.value = "";
    setFilled(false);
    setReplacing(false);
  };
  const forget = async () => {
    if (!forgetArmed) return setForgetArmed(true);
    setBusy(true);
    const e = await onSave(null);
    setBusy(false);
    setForgetArmed(false);
    if (e) setError(e);
  };

  // the variable the key comes from now, else the one to set
  const env = (keySource === "env" && keyVar) || preset.keyEnv[0];
  const optional = !preset.needsKey;
  const editing = !keySet || replacing;
  // A local server usually needs no key: the field waits behind a link.
  if (optional && preset.id !== "custom" && !keySet && !optionalOpen)
    return (
      <div>
        <Link onClick={() => setOptionalOpen(true)} disabled={readOnly}>Add a key, if your server wants one</Link>
      </div>
    );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={inputId} className="text-body font-semibold">
          {optional ? "Key, if it needs one" : "API key"}
        </label>
        {preset.keyUrl && editing && (
          <span className="flex min-w-0 items-center gap-1.5 text-label text-muted-foreground">
            <span className="truncate">get one at {hostOf(preset.keyUrl).replace(/^www\./, "")}</span>
            <Copy text={preset.keyUrl} copy={copy} label="Copy link" className="h-6 px-1.5 text-note" />
          </span>
        )}
      </div>
      {editing ? (
        <div className="flex items-stretch gap-2">
          <InkBox radius={10} weight={PEN} className="flex min-w-0 flex-1 items-center" animate={false}>
            <input
              ref={ref}
              id={inputId}
              type="password"
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="off"
              data-1p-ignore=""
              data-lpignore="true"
              aria-describedby={noteId}
              aria-invalid={!!error || undefined}
              disabled={readOnly || busy || storage === "unavailable"}
              placeholder={readOnly ? "Not on the demo machine" : keySource === "env" ? "Paste a different key" : "Paste your key"}
              onChange={(e) => setFilled(!!e.target.value.trim())}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.preventDefault(), void save());
                if (e.key === "Escape" && replacing) (e.preventDefault(), e.stopPropagation(), setReplacing(false));
              }}
              className="h-10 w-full min-w-0 bg-transparent px-3 font-mono text-label tracking-wider outline-none placeholder:font-sans placeholder:tracking-normal placeholder:text-muted-foreground/80"
            />
          </InkBox>
          <InkBox as="button" type="button" radius={10} weight={PEN} fill={filled ? "wash" : "none"} tone="var(--hl-wash)" className="flex shrink-0 items-center gap-1.5 px-3.5 text-body font-semibold disabled:opacity-45" onClick={() => void save()} disabled={!filled || busy || readOnly}>
            {busy && <Scribble size={14} />}
            Save
          </InkBox>
        </div>
      ) : (
        <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1">
          <span className="flex items-center gap-1.5 text-body font-semibold text-ok">
            <Tick size={16} />
            {keySource === "env" && env ? <span>From <span className="font-mono text-label">${env}</span></span> : "Key saved"}
          </span>
          <span className="flex-1" />
          <Link onClick={() => (setReplacing(true), setTimeout(() => ref.current?.focus(), 0))} disabled={readOnly || busy}>
            {keySource === "env" ? "Use another" : "Replace"}
          </Link>
          {keySource === "stored" && (
            <Link danger={forgetArmed} onClick={() => void forget()} disabled={readOnly || busy}>
              {forgetArmed ? "Forget it for good?" : "Forget"}
            </Link>
          )}
        </div>
      )}
      <p id={noteId} className={cn("text-label leading-snug", error ? "text-pen" : "text-muted-foreground")} role={error ? "alert" : undefined}>
        {error || (storage === "unavailable" && env ? `This machine can't store keys. Set ${env} instead.` : keySource === "env" && !editing ? `Set where wat runs. A saved key would win over it.` : STORAGE[storage])}
      </p>
    </div>
  );
}

/* ---- Trying a choice ---- */

export type Trial = { key: string; phase: "testing"; started: number } | { key: string; phase: "ok"; ms: number } | { key: string; phase: "failed"; message: string };

function useTicker(on: boolean, ms = 100): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [on, ms]);
  return now;
}

/** The duck with a stopwatch: writing while it waits, a hop and the time when it answers. */
export function TrialNote({ trial }: { trial: Trial }) {
  const now = useTicker(trial.phase === "testing");
  const state = trial.phase === "testing" ? "writing" : trial.phase === "ok" ? "happy" : "worried";
  return (
    <div className="flex items-center gap-3 animate-[wat-row-open_260ms_both]" role="status" aria-live="polite" data-trial={trial.phase}>
      <div className="flex w-16 shrink-0 justify-center pt-2">
        <Mascot state={state} size={56} />
      </div>
      {trial.phase === "failed" ? (
        <p className="min-w-0 flex-1 text-label leading-snug text-pen [overflow-wrap:anywhere]">
          <Rich text={trial.message} />
        </p>
      ) : (
        <div className="flex min-w-0 flex-col">
          <span className="text-title leading-none font-bold tabular-nums">
            {trial.phase === "ok" ? <Underline>{secs(trial.ms)}</Underline> : secs(Math.max(0, now - trial.started))}
          </span>
          <span className="mt-1 text-label text-muted-foreground">
            {trial.phase === "testing" ? "waiting for its first word" : trial.ms > 6000 ? "to its first word. It thinks a while." : "to its first word"}
          </span>
        </div>
      )}
    </div>
  );
}
