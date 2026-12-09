import { action, defineComponent, reactive, useIsStreaming, useStateField, useTriggerAction } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { useMemo } from "react";
import { arr, mutation, num, obj, str } from "../util";
import { draw, seedOf, Sketch, Underline, INK } from "../ink/ink";
import { Duck } from "../ink/art";
import { Page, RunButton, Skeleton, Title } from "./shared";
import { shortCommand } from "./basics";

const wait = () => new Promise((r) => setTimeout(r, 0));

/** The same crate as the port screen, small: one per server, port painted on the side. */
function Crate({ port }: { port: number }) {
  const seed = seedOf(String(port));
  const shapes = useMemo(
    () => [draw.rect(3, 5, 62, 32, { seed, roughness: 0.9, fill: "var(--paper)", fillStyle: "solid" }), draw.line(3, 14, 65, 14, { seed, roughness: 0.7, strokeWidth: 1 })],
    [seed],
  );
  return (
    <svg viewBox="0 0 68 40" width={68} height={40} className="shrink-0 overflow-visible" aria-hidden="true">
      <Sketch shapes={shapes} />
      <text x="34" y="31" textAnchor="middle" style={{ fontFamily: "var(--font-sans)", fontSize: 14, fontWeight: 700, fill: INK }}>{port}</text>
    </svg>
  );
}

export const PortMap = defineComponent({
  name: "PortMap",
  description:
    "The screen for \"what's running\": every listening port grouped by project, each with stop and open. Bind `pid` to a $variable (declared as 0) used as the process_kill argument; the screen sets it when a row's stop button is clicked.",
  props: z.object({
    ports: z.any().optional().describe('Query("ports_list", {}, {ports: []})'),
    pid: reactive(z.number().optional().describe("$variable declared as 0")),
    action: action().optional().describe("Action([@Run(killMutation), @Run(portsQuery)])"),
    result: z.any().optional().describe("the process_kill Mutation reference"),
  }),
  component: ({ props }) => {
    const streaming = useIsStreaming();
    const trigger = useTriggerAction();
    const pidField = useStateField("pid", props.pid);
    const result = mutation(props.result);
    const ports = arr(obj(props.ports).ports).map(obj).filter((p) => num(p.port) > 0 && num(p.pid) > 0);
    const projects = [...new Set(ports.map((p) => str(p.project) || "unknown"))];

    if (!ports.length) {
      return (
        <Page aria-busy={streaming}>
          <header className="flex flex-col gap-1.5">
            {streaming ? (
              <>
                <Skeleton w="50%" h={22} />
                <Skeleton w="70%" />
              </>
            ) : (
              <Title>Nothing running</Title>
            )}
          </header>
          {!streaming && (
            <svg viewBox="0 0 120 64" className="w-28" aria-hidden="true">
              <Sketch shapes={[draw.line(4, 60, 116, 60, { seed: 4, roughness: 1.2, stroke: "var(--ink-soft)", strokeWidth: 1.2 })]} />
              <Duck x={56} y={60} mood="happy" seed={4} />
            </svg>
          )}
        </Page>
      );
    }
    return (
      <Page>
        <header className="flex flex-col gap-1.5">
          <Title>
            <Underline className="tabular-nums">{ports.length}</Underline> {ports.length === 1 ? "server" : "servers"} running
          </Title>
        </header>
        <div className="flex flex-col">
          {projects.map((project) => {
            const list = ports.filter((p) => (str(p.project) || "unknown") === project);
            return (
              <section key={project} aria-label={project}>
                <ul>
                  {list.map((p) => {
                    const pid = num(p.pid);
                    const port = num(p.port);
                    return (
                      <li key={`${port}-${pid}`} className="flex items-center gap-3 py-2">
                        <Crate port={port} />
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-[17px] leading-tight font-bold">{project}</span>
                          <span className="truncate font-mono text-xs text-muted-foreground">{shortCommand(str(p.command))}</span>
                        </span>
                        <button type="button" className="shrink-0 px-1 text-[15px] underline decoration-ink-soft/60 underline-offset-4" aria-label={`Open localhost:${port}`} onClick={() => trigger(`Open localhost:${port}`, undefined, { type: "open_url", params: { url: `http://localhost:${port}` } })}>
                          Open
                        </button>
                        <span className="shrink-0">
                          <RunButton
                            label="Stop"
                            command={`kill ${pid}`}
                            action={props.action}
                            kind="secondary"
                            block={false}
                            confirm="Stop it?"
                            result={num(pidField.value) === pid ? result : undefined}
                            doneLabel="Stopped"
                            before={async () => {
                              pidField.setValue(pid);
                              await wait();
                            }}
                          />
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      </Page>
    );
  },
});
