/**
 * Who draws now, a provider's address, and an agent's detail.
 */
import { useId } from "react";
import { cn } from "../../cn";
import { InkBox, InkSkeleton, Tick, PEN } from "../../ink/ink";
import { normalizeBaseUrl } from "../../model";
import type { ProviderState, DetectedAgent } from "./types";
import { Link, CommandLine, quoted, Rich } from "./bits";
import { type Models, ModelPicker } from "./ModelPicker";

export const keyRef = (preset: string, url: string) => {
  let origin = "";
  try {
    origin = url ? new URL(normalizeBaseUrl(url)).origin : "";
  } catch {
    origin = url;
  }
  return `${preset}|${origin}`;
};

/** What wat uses right now, in one line; with nobody yet, the one picked below (not used until Try it, then Use). */
export function Now({ ps, pending }: { ps: ProviderState | null; pending?: string | null }) {
  if (!ps) return <InkSkeleton w="55%" h={14} />;
  const a = ps.active;
  if (!ps.ready || !a) {
    const nobody = !ps.provider && (!ps.problem || /no api key yet/i.test(ps.problem));
    if (!nobody) return <p className="text-body leading-snug text-pen">{ps.problem}</p>;
    return (
      <p className="text-body leading-snug text-muted-foreground" data-now="nobody">
        {pending ? (
          <>
            Nobody yet. <span className="text-foreground">{pending}</span> is picked: try it, then use it.
          </>
        ) : (
          "Nobody yet."
        )}
      </p>
    );
  }
  const name = a.kind === "acp" ? a.name : a.label;
  return (
    <p className="flex min-w-0 items-center gap-2 text-body">
      <Tick size={16} />
      <span className="shrink-0 font-semibold">{name}</span>
      {a.model && <span className="min-w-0 truncate font-mono text-note text-muted-foreground">{a.model}</span>}
    </p>
  );
}

export function UrlField({ value, onChange, onCommit, problem, placeholder, disabled }: { value: string; onChange: (v: string) => void; onCommit: () => void; problem: string | null; placeholder: string; disabled: boolean }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-body font-semibold">Server URL</label>
      <InkBox radius={10} weight={PEN} className="flex items-center" animate={false}>
        <input
          id={id}
          type="url"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onCommit}
          onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), onCommit())}
          placeholder={placeholder}
          spellCheck={false}
          autoComplete="off"
          disabled={disabled}
          aria-invalid={!!problem || undefined}
          className="h-10 w-full min-w-0 bg-transparent px-3 font-mono text-label outline-none placeholder:text-muted-foreground/70"
        />
      </InkBox>
      {problem && <p className="text-label text-pen" role="alert">{problem}</p>}
    </div>
  );
}

/** A picked agent: its models (it starts for a moment to list them), or how to sign in. */
export function AgentDetail({ agent, state, value, onPick, copy, retry, fetch, tried }: { agent: DetectedAgent; state: Models | undefined; value: string | null; onPick: (id: string | null) => void; copy?: (t: string) => Promise<unknown>; retry: () => void; fetch: () => void; tried?: boolean }) {
  if (state?.status === "error") {
    // After a failed try, what went wrong is said once, below, with what to do.
    if (tried) return null;
    const cmd = state.login === "signed-out" ? quoted(agent.signIn) : null;
    return (
      <div className="flex flex-col gap-2" role="alert">
        <p className="text-label leading-snug text-pen">
          <Rich text={state.message} />
        </p>
        {cmd && <CommandLine text={cmd} copy={copy} />}
        <div>
          <Link onClick={retry}>Check again</Link>
        </div>
      </div>
    );
  }
  if (!state)
    return (
      <div className="flex items-center justify-between gap-3 text-body">
        <span className="min-w-0 truncate">
          Model: <span className={cn(value ? "font-mono text-label" : "text-muted-foreground")}>{value ?? "its default"}</span>
        </span>
        <Link onClick={fetch}>See its models</Link>
      </div>
    );
  if (state.status === "ok" && !state.models.length)
    return <p className="text-label text-muted-foreground">It picks its own model.</p>;
  return <ModelPicker state={state} value={value} onPick={onPick} defaultRow="Its default" loadingText={`Starting ${agent.name} to ask…`} />;
}
