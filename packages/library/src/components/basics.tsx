import { useEffect, useRef, useState } from "react";
import { action, defineComponent, useIsStreaming } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { formatBytes, formatDuration, tildify } from "@wat/tools/format";
import { bool, cx, mutation, num, obj, oneOf, str } from "../util";
import { Check, Cmd, Project, RunButton, Skeleton } from "./shared";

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
    return (
      <p className={cx("wat-notice", `wat-notice--${kind}`)} role={kind === "warning" ? "alert" : undefined}>
        {kind === "ok" && <Check />}
        <span>
          {str(props.text)}
          {str(props.command) && (
            <>
              {" "}
              <Cmd prompt={false}>{str(props.command)}</Cmd>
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
  component: ({ props }) => {
    const tone = oneOf(props.tone, ["plain", "bad", "good"] as const, "plain");
    return (
      <div className={cx("wat-fact", `wat-fact--${tone}`)}>
        <span className="wat-fact-label">{str(props.label)}</span>
        <span className={cx("wat-fact-value", bool(props.code) && "wat-mono")}>{str(props.value)}</span>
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
    return (
      <section className={cx("wat-port", (free || yours) && "is-free", loading && "is-loading")} aria-live="polite" aria-busy={loading}>
        <div className="wat-ring" aria-label={`Port ${port}`}>
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle className="wat-ring-track" cx="50" cy="50" r="44" />
            <circle className="wat-ring-arc" cx="50" cy="50" r="44" pathLength="100" />
          </svg>
          <div className="wat-port-num">
            <span className="wat-port-label">port</span>
            {port || "…"}
          </div>
        </div>
        {free ? (
          <div className="wat-port-body">
            <p className="wat-port-free">
              <Check /> Port {port} is free
            </p>
          </div>
        ) : loading ? (
          <div className="wat-port-body">
            <Skeleton w="55%" h={14} />
            <Skeleton w="80%" />
            <span className="wat-sr">{streaming ? "Loading" : "Looking up the process"}</span>
          </div>
        ) : (
          <div className="wat-port-body" key={pid}>
            <p className="wat-port-held">
              {yours ? (
                <span className="wat-port-now">
                  <Check /> now running
                </span>
              ) : (
                "held by"
              )}{" "}
              <Project name={project || "unknown"} />
              {bool(o.isDocker) && <span className="wat-tag">docker</span>}
            </p>
            <p className="wat-port-path wat-mono">{tildify(str(o.cwd))}</p>
            <p className="wat-port-meta">
              <span className="wat-mono">{shortCommand(str(o.command))}</span>
              <span className="wat-mono">pid {pid}</span>
            </p>
            {!yours && (
              <dl className="wat-port-stats">
                {num(o.uptimeSec) > 0 && (
                  <div>
                    <dt>running</dt>
                    <dd>{formatDuration(num(o.uptimeSec))}</dd>
                  </div>
                )}
                {num(o.rssBytes) > 0 && (
                  <div>
                    <dt>memory</dt>
                    <dd>{formatBytes(num(o.rssBytes), 0)}</dd>
                  </div>
                )}
              </dl>
            )}
          </div>
        )}
      </section>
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
