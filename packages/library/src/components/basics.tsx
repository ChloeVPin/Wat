import { useEffect, useRef, useState } from "react";
import { action, defineComponent, useIsStreaming } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { formatBytes, formatDuration, tildify } from "@wat/tools/format";
import { CircleAlertIcon, CircleCheckIcon, CircleHelpIcon, LightbulbIcon } from "lucide-react";
import { cn } from "cn";
import { bool, mutation, num, obj, oneOf, str } from "../util";
import { Alert, AlertDescription } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "../ui/item";
import { Cmd, Project, RunButton, Skeleton } from "./shared";

const KINDS = ["primary", "secondary", "danger"] as const;
const mutationRef = z.any().describe("the Mutation(...) reference this button runs, so it can show success or the error");

export const ActionButton = defineComponent({
  name: "ActionButton",
  description:
    "A button that does one real thing when clicked. `command` is the equivalent shell command shown under it. Give `confirm` (a short question naming exactly what is touched) for anything destructive.",
  props: z.object({
    label: z.string().describe('Verb first, plain words: "Kill it and rerun"'),
    command: z.string().describe("equivalent shell command, e.g. \"kill 48211 && npm run dev\""),
    action: action(),
    kind: z.enum(KINDS).optional().describe("primary for the one recommended fix (only one per screen)"),
    result: mutationRef.optional(),
    confirm: z.string().optional().describe('second-click question for destructive actions: "Stop pid 48211?"'),
    doneLabel: z.string().optional().describe('what the button says after it worked: "Killed and rerun"'),
  }),
  component: ({ props }) => {
    const kind = oneOf(props.kind, KINDS, "secondary");
    return (
      <RunButton
        label={str(props.label, "…")}
        command={str(props.command)}
        action={props.action}
        kind={kind}
        result={props.result ? mutation(props.result) : undefined}
        confirm={str(props.confirm) || undefined}
        doneLabel={str(props.doneLabel) || undefined}
        primaryKey={kind === "primary"}
      />
    );
  },
});

const NOTICE = ["missing", "tip", "warning", "ok"] as const;
export const Notice = defineComponent({
  name: "Notice",
  description:
    'One honest line. "missing" = something wat could not determine and how to provide it; "tip"; "warning" = a consequence the user must know (e.g. rotate keys); "ok".',
  props: z.object({
    kind: z.enum(NOTICE),
    text: z.string(),
    command: z.string().optional().describe("a command the user can run themselves, shown in mono"),
  }),
  component: ({ props }) => {
    const kind = oneOf(props.kind, NOTICE, "tip");
    const Icon = kind === "ok" ? CircleCheckIcon : kind === "warning" ? CircleAlertIcon : kind === "missing" ? CircleHelpIcon : LightbulbIcon;
    return (
      <Alert role={kind === "warning" ? "alert" : "note"} className={cn("bg-transparent", kind === "warning" && "border-warn/40")}>
        <Icon className={cn(kind === "ok" && "text-ok!", kind === "warning" && "text-warn!", (kind === "tip" || kind === "missing") && "text-muted-foreground!")} />
        <AlertDescription className="text-foreground">
          <p>
            {str(props.text)}
            {str(props.command) && (
              <>
                {" "}
                <Cmd prompt={false} className="rounded-sm bg-muted px-1 py-0.5 text-foreground">{str(props.command)}</Cmd>
              </>
            )}
          </p>
        </AlertDescription>
      </Alert>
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
  component: ({ props }) => {
    const tone = oneOf(props.tone, ["plain", "bad", "good"] as const, "plain");
    return (
      <div className="flex items-baseline justify-between gap-4 border-b py-2 text-sm last:border-b-0">
        <span className="text-muted-foreground">{str(props.label)}</span>
        <span className={cn("text-right font-medium", bool(props.code) && "font-mono text-[13px]", tone === "bad" && "text-destructive", tone === "good" && "text-ok")}>{str(props.value)}</span>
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
    const live = obj(props.owner);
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
    const yours = !free && !!pid && wasFreed.current && pid !== firstPid.current;
    const ok = free || yours;
    return (
      <Item variant="outline" aria-live="polite" aria-busy={loading} className="items-start">
        <ItemMedia className={cn("h-11 min-w-14 rounded-md border px-2 font-mono text-base font-semibold tabular-nums translate-y-0!", ok ? "border-ok/40 text-ok" : "bg-muted")} aria-label={`Port ${port}`}>
          {port || "…"}
        </ItemMedia>
        {free ? (
          <ItemContent className="self-center">
            <ItemTitle>Port {port} is free</ItemTitle>
          </ItemContent>
        ) : loading ? (
          <ItemContent className="gap-2 py-1">
            <Skeleton w="55%" h={14} />
            <Skeleton w="80%" />
            <span className="sr-only">{streaming ? "Loading" : "Looking up the process"}</span>
          </ItemContent>
        ) : (
          <ItemContent key={pid} className="min-w-0">
            <ItemTitle className="w-full">
              <span className="font-normal text-muted-foreground">{yours ? "Now running" : "Held by"}</span>
              <Project name={project || "unknown"} />
              {bool(o.isDocker) && <Badge variant="secondary">docker</Badge>}
              <Badge variant="outline" className="ml-auto font-mono font-normal">pid {pid}</Badge>
            </ItemTitle>
            <ItemDescription className="truncate font-mono text-xs">{tildify(str(o.cwd))}</ItemDescription>
            <ItemDescription className="truncate font-mono text-xs">{shortCommand(str(o.command))}</ItemDescription>
            {!yours && (num(o.uptimeSec) > 0 || num(o.rssBytes) > 0) && (
              <p className="mt-1 flex gap-4 text-xs text-muted-foreground">
                {num(o.uptimeSec) > 0 && <span>Running <b className="font-medium text-foreground">{formatDuration(num(o.uptimeSec))}</b></span>}
                {num(o.rssBytes) > 0 && <span>Memory <b className="font-medium text-foreground">{formatBytes(num(o.rssBytes), 0)}</b></span>}
              </p>
            )}
          </ItemContent>
        )}
      </Item>
    );
  },
});

export function shortCommand(c: string): string {
  if (!c) return "";
  const parts = c.split(/\s+/);
  parts[0] = parts[0].split("/").pop() ?? parts[0];
  const out = parts
    .map((p) => (p.includes("/node_modules/.bin/") ? p.split("/").pop()! : p.length > 28 && p.includes("/") ? "…/" + p.split("/").slice(-1)[0] : p))
    .join(" ");
  return out.length > 44 ? out.slice(0, 43) + "…" : out;
}
