import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { action, defineComponent, useIsStreaming } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { formatDuration } from "@wat/tools/format";
import { cn } from "cn";
import { bool, mutation, num, obj, oneOf, str } from "../util";
import { ActionTools, actionInfo, Cmd, MachineHome, RetryButton, RunButton, stepTools, tidyPath, useReadFailure } from "./shared";
import { explain, programOf } from "@wat/tools/notes";
import { CommandLine, HowFold, useHowOpen } from "./how";
import { useTurn, YourTurn } from "./YourTurn";
import { PortScene } from "../ink/art";
import { Asterisk, Tick } from "../ink/ink";
import { useEarlyRead } from "./earlyReads";

const KINDS = ["primary", "secondary", "danger"] as const;
const mutationRef = z.any().describe("the Mutation(...) reference this button runs, so it can show success or the error");

/** Set by a screen for its first fix, which is the primary one: it is drawn as primary while its kind is still streaming in, so it isn't outlined first and filled a moment later. */
export const LeadAction = createContext(false);

/** Who holds the port on a FixCard right now (the live port_owner result), so a button that stops it can say exactly what stops. */
export type Holder = { pid: number; command: string; project: string };
export const PortHolder = createContext<Holder | null>(null);

/** The pid a button's command stops ("kill 4127 && npm run dev" → 4127); null when it stops nothing. */
export function killedPid(command: string): number | null {
  const m = /(?:^|[;&|(]\s*)kill\s+(?:-(?:TERM|15|s\s+TERM)\s+)?(\d+)\b/.exec(command);
  return m ? Number(m[1]) : null;
}

/** A fix's command as its share card shows it: a stop names the pid that was stopped, whatever the
 *  button's live command says by then ("kill 0" once the port is free, or the pid of whoever holds
 *  the port since). */
export function shareCommand(command: string, stopped: number): string {
  return stopped > 0 ? command.replace(/((?:^|[;&|(]\s*)kill\s+(?:-(?:TERM|15|s\s+TERM)\s+)?)\d+\b/, `$1${stopped}`) : command;
}

/** The process itself, as `ps` would name it: "node" for "/usr/local/bin/node …/next dev". */
export const processName = (command: string) => (command.trim().split(/\s+/)[0] ?? "").split("/").pop() ?? "";

/**
 * What a stop button asks before it runs, naming exactly what stops: the question in words
 * ("Stop old-landing?") and the process itself under it ("node · pid 4127"). Where the row around
 * the button already names the project, the question names the process instead ("Stop node?").
 */
export function stopQuestion(h: Holder, withProject = true): { question: string; note: string } {
  const name = processName(h.command);
  const who = (withProject && h.project) || name;
  return {
    question: who ? `Stop ${who}?` : `Stop pid ${h.pid}?`,
    note: who ? [who === name ? "" : name, `pid ${h.pid}`].filter(Boolean).join(" · ") : "",
  };
}

export const ActionButton = defineComponent({
  name: "ActionButton",
  description:
    "A button that does one real thing when clicked. `command` is the equivalent shell command, shown under it (for a copy, exactly the text it copies), and wat explains it from its own notes when asked \"how?\". Give `confirm` (a short question naming exactly what is touched) for anything destructive.",
  props: z.object({
    label: z.string().describe('Verb first, plain words: "Stop it and rerun"'),
    command: z.string().describe("equivalent shell command, e.g. \"kill 48211 && npm run dev\""),
    action: action(),
    kind: z.enum(KINDS).optional().describe("primary for the one recommended fix (only one per screen)"),
    result: mutationRef.optional(),
    confirm: z.string().optional().describe('second-click question for destructive actions: "Stop pid 48211?"'),
    doneLabel: z.string().optional().describe('what the button says after it worked: "Stopped and rerunning"'),
  }),
  component: ({ props }) => {
    const lead = useContext(LeadAction);
    const streaming = useIsStreaming();
    const kind = oneOf(props.kind, KINDS, lead && streaming ? "primary" : "secondary");
    return (
      <ActionButtonView
        label={str(props.label, "…")}
        command={str(props.command)}
        action={props.action}
        kind={kind}
        result={props.result}
        confirm={str(props.confirm)}
        doneLabel={str(props.doneLabel)}
      />
    );
  },
});

/**
 * An ActionButton as drawn: the button, its command line and its "how?". A Plan's open step is one
 * of these too, so a step behaves exactly like any other button (a stop names its pid, anything
 * destructive asks, a copy says so) and explains its command the same way.
 */
export function ActionButtonView(p: { label: string; command: string; action: unknown; kind: (typeof KINDS)[number]; result?: unknown; confirm?: string; doneLabel?: string }) {
  const holder = useContext(PortHolder);
  const kind = p.kind;
  const written = p.command;
  // A button that stops a process always asks first, and its question names that process from the
  // live data (the pid it will send the signal to), whatever the model wrote. Until that pid is
  // known ("kill 0" while port_owner is still answering) there is nothing to stop yet.
  const pid = killedPid(written);
  // "kill 0" is a real command that means something else: until the port has been read, the line
  // and the drawing show the slot's name instead.
  const command = pid === 0 ? written.replace(/\bkill 0\b/, "kill <pid>") : written;
  const given = p.confirm ?? "";
  const named = pid != null && holder && holder.pid === pid ? stopQuestion(holder) : null;
  const confirm = pid == null ? given : named ? named.question : given.includes(String(pid)) ? given : `Stop pid ${pid}?`;
  // Every button shows its command under it, with "how?": wat's notes on it, drawn. Which note
  // explains which part comes from the tools the action runs (the program), never from the model.
  const judge = useContext(ActionTools);
  const tools = stepTools(p.action, judge?.tool);
  const copies = !!command && !!p.action && (judge ? judge(p.action) : actionInfo(p.action, null)).copyOnly;
  const id = useId();
  const [open, toggle] = useHowOpen(id);
  // Your turn: in a FixCard's lead slot, a fix whose command the person said they'd type waits
  // behind its card, drawn plain (no Enter), until they type it, press it, or say "not now".
  const turn = useTurn(pid === 0 ? "" : command, tools);
  const [away, setAway] = useState(false);
  const waits = !!turn && !away;
  const under = (shown: string) => {
    // (while the card waits, the command under the fix would give its blanks away: the card is its "how?")
    if (!shown || waits) return null;
    const x = explain(shown, tools);
    return (
      <div className="flex flex-col gap-1.5" data-wat-copies={copies ? "" : undefined}>
        <CommandLine command={shown} open={open} onToggle={toggle} quiet={kind !== "primary"} controls={`${id}-how`} />
        {open && <HowFold id={`${id}-how`} x={x} program={programOf(shown)} loading={/\bkill <pid>/.test(shown)} />}
      </div>
    );
  };
  const button = (
    <div className="flex flex-col" data-wat-howbox="">
      <RunButton
        label={p.label}
        command={command}
        action={p.action}
        kind={waits && kind === "primary" ? "secondary" : kind}
        result={p.result ? mutation(p.result) : undefined}
        confirm={confirm || undefined}
        confirmNote={named?.note || undefined}
        doneLabel={p.doneLabel || undefined}
        primaryKey={kind === "primary" && !waits}
        disabled={pid === 0}
        under={under}
      />
    </div>
  );
  if (!turn) return button;
  return (
    <YourTurn turn={turn} label={p.label} action={p.action} port={!!holder && pid === holder.pid} away={away} onAway={() => setAway(true)}>
      {button}
    </YourTurn>
  );
}

const NOTICE = ["missing", "tip", "warning", "ok"] as const;
export const Notice = defineComponent({
  name: "Notice",
  description:
    'One honest line. "missing" = something wat could not determine and how to provide it; "tip"; "warning" = a consequence the user must know (e.g. others may already have pulled it); "ok".',
  props: z.object({
    kind: z.enum(NOTICE),
    text: z.string(),
    command: z.string().optional().describe("a command the user can run themselves, shown in mono"),
  }),
  component: ({ props }) => {
    const kind = oneOf(props.kind, NOTICE, "tip");
    return (
      <p role={kind === "warning" ? "alert" : "note"} className={cn("flex gap-2 text-[15px] leading-snug", kind === "warning" ? "text-pen" : kind === "ok" ? "text-ok" : "text-muted-foreground")}>
        {kind === "ok" ? (
          <Tick size={16} className="mt-[3px]" />
        ) : kind === "tip" ? (
          <span aria-hidden="true" className="flex w-4 shrink-0 justify-center pt-[4px]"><Asterisk size={13} /></span>
        ) : (
          <span aria-hidden="true" className="w-4 shrink-0 text-center font-bold">{kind === "warning" ? "!" : "?"}</span>
        )}
        <span>
          {str(props.text)}
          {str(props.command) && (
            <>
              {" "}
              <Cmd prompt={false} className="text-foreground">{str(props.command)}</Cmd>
            </>
          )}
        </span>
      </p>
    );
  },
});

export const Fact = defineComponent({
  name: "Fact",
  description: 'A labelled fact, e.g. Fact("Project needs", "node >=20"). Set `code` when the value is a version, path, command or other literal.',
  props: z.object({
    label: z.string(),
    value: z.union([z.string(), z.number()]),
    code: z.boolean().optional(),
    tone: z.enum(["plain", "bad", "good"]).optional(),
  }),
  component: ({ props, bindSource }) => {
    const tone = oneOf(props.tone, ["plain", "bad", "good"] as const, "plain");
    // A path reads from home (~) and, when long, loses its middle; hovering shows it whole.
    const value = str(props.value);
    const shown = tidyPath(value, useContext(MachineHome));
    return (
      <div className="flex items-baseline justify-between gap-4 border-b border-dashed border-ink-soft/40 py-1.5 text-[15px] last:border-b-0">
        <span className="shrink-0 text-muted-foreground" {...bindSource?.("label")}>{str(props.label)}</span>
        <span className={cn("min-w-0 text-right font-medium [overflow-wrap:anywhere]", bool(props.code) && "font-mono text-[13px]", tone === "bad" && "text-destructive", tone === "good" && "text-ok")} title={shown !== value ? value : undefined} {...bindSource?.("value")}>{shown}</span>
      </div>
    );
  },
});

export const PortOwner = defineComponent({
  name: "PortOwner",
  description:
    "Shows who holds a port: project, folder, uptime, memory. Pass the port_owner Query result; it flips to \"free\" by itself when the query is re-run after a kill.",
  props: z.object({
    port: z.number(),
    owner: z.any().optional().describe("result of Query(\"port_owner\", {port}, {port, free: false, pid: 0})"),
  }),
  component: ({ props }) => {
    const streaming = useIsStreaming();
    const asked = obj(props.owner);
    // Until its Query has answered (it runs once the whole program is in), who wat already found on
    // the port while the model was thinking, so the picture doesn't go back to looking.
    const answered = useRef(false);
    if (num(asked.pid) || bool(asked.free)) answered.current = true;
    const early = useEarlyRead("port_owner", { port: num(props.port) });
    const live = !answered.current && early ? obj(early) : asked;
    // Remember who held the port first. After a kill the port is free; after a rerun the
    // user's own server holds it, which is success, not the same problem again.
    const firstPid = useRef(0);
    if (!firstPid.current && num(live.pid)) firstPid.current = num(live.pid);
    const wasFreed = useRef(false);
    if (bool(live.free)) wasFreed.current = true;
    // Let "Port 3000 is free" be seen before the new owner replaces it.
    const [shown, setShown] = useState(live);
    const freeSince = useRef(0);
    useEffect(() => {
      if (bool(live.free)) freeSince.current = Date.now();
      const hold = !bool(live.free) && freeSince.current ? Math.max(0, 900 - (Date.now() - freeSince.current)) : 0;
      const t = setTimeout(() => setShown(live), hold);
      return () => clearTimeout(t);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [num(live.pid), bool(live.free)]);
    const o = shown;
    const port = num(props.port) || num(o.port);
    const free = bool(o.free);
    const pid = num(o.pid);
    const loading = !free && !pid;
    const project = str(o.project);
    const asleep = useAsleep(pid, str(o.startedAt), num(o.uptimeSec));
    const yours = !free && !!pid && wasFreed.current && pid !== firstPid.current;
    // Asking who holds the port failed: say so, instead of looking for ever.
    const failure = useReadFailure("port_owner");
    if (failure && loading && !streaming)
      return (
        <div className="flex flex-col items-start gap-2" role="alert" data-wat-read-failed="">
          <p className="text-[17px] font-semibold text-pen">Couldn't see who holds port {port}</p>
          <p className="font-mono text-xs [overflow-wrap:anywhere] text-muted-foreground">{failure.error}</p>
          <RetryButton failure={failure} small />
        </div>
      );
    return (
      <div aria-live="polite" aria-busy={loading}>
        <PortScene
          port={port}
          holder={project || shortCommand(str(o.command)) || "something"}
          since={asleep}
          state={loading ? "loading" : free ? "free" : yours ? "yours" : "held"}
          you={yours ? project : undefined}
        />
        <span className="sr-only">
          {free ? `Port ${port} is free` : yours ? `${project} is now running on port ${port}` : loading ? (streaming ? "Loading" : "Looking up the process") : `Port ${port} is held by ${project || "an unknown process"}, pid ${pid}`}
        </span>
      </div>
    );
  },
});

/**
 * How long the holder has been sitting on the port ("asleep 3 days"), kept up to date while it
 * shows: from when it started (or, without a start time, from its uptime when it was read).
 * Every second for its first minute, then every 30 s; nothing for a process that just started.
 */
function useAsleep(pid: number, startedAt: string, uptimeSec: number): string | undefined {
  const since = useRef<{ pid: number; at: number } | null>(null);
  if (!pid) since.current = null;
  else if (since.current?.pid !== pid) {
    const at = Date.parse(startedAt);
    since.current = { pid, at: Number.isFinite(at) ? at : uptimeSec > 0 ? Date.now() - uptimeSec * 1000 : NaN };
  }
  const at = since.current?.at ?? NaN;
  const [, tick] = useState(0);
  const age = (Date.now() - at) / 1000;
  useEffect(() => {
    if (!Number.isFinite(at)) return;
    const t = setTimeout(() => tick((n) => n + 1), age < 60 ? 1000 : 30_000);
    return () => clearTimeout(t);
  });
  return Number.isFinite(at) && age >= 1 ? `asleep ${formatDuration(age)}` : undefined;
}

export function shortCommand(c: string): string {
  if (!c) return "";
  const parts = c.split(/\s+/);
  parts[0] = parts[0].split("/").pop() ?? parts[0];
  const out = parts
    .map((p) => (p.includes("/node_modules/.bin/") ? p.split("/").pop()! : p.length > 28 && p.includes("/") ? "…/" + p.split("/").slice(-1)[0] : p))
    .join(" ");
  return out.length > 44 ? out.slice(0, 43) + "…" : out;
}
