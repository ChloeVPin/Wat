import { action, defineComponent, reactive, useStateField, useTriggerAction } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { useMemo, useRef } from "react";
import { cn } from "cn";
import { arr, mutation, num, obj, str } from "../util";
import { draw, seedOf, Sketch, Underline, InkBox, Tick, INK, OK } from "../ink/ink";
import { Duck } from "../ink/art";
import { Page, Row, RunButton, Skeleton, Title, useExiting, useSettled } from "./shared";
import { shortCommand, stopQuestion } from "./basics";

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

/**
 * The Stop button's face on a row that is being rubbed out: "Stopped" when the user stopped it,
 * plain "Stop" when the server went away by itself. (Just a face: the row is inert by then.)
 */
function LeavingFace({ stopped }: { stopped: boolean }) {
  return (
    <InkBox stroke={stopped ? OK : INK} weight={1.5} radius={8} animate={false} className={cn("flex min-h-8 items-center gap-2 px-3 py-1 text-sm font-semibold", stopped && "text-ok")}>
      {stopped && <Tick />}
      {stopped ? "Stopped" : "Stop"}
    </InkBox>
  );
}

const projectOf = (p: Record<string, unknown>) => str(p.project) || "unknown";

export const PortMap = defineComponent({
  name: "PortMap",
  description:
    "The screen for \"what's running\": every listening port grouped by project, each with stop and open. Bind `pid` to a $variable (declared as 0) used as the process_kill argument; the screen sets it when a row's stop button is clicked, after asking, by pid, which process to stop.",
  props: z.object({
    ports: z.any().optional().describe('Query("ports_list", {}, {ports: []})'),
    pid: reactive(z.number().optional().describe("$variable declared as 0")),
    action: action().optional().describe("Action([@Run(killMutation), @Run(portsQuery)])"),
    result: z.any().optional().describe("the process_kill Mutation reference"),
  }),
  component: ({ props }) => {
    const trigger = useTriggerAction();
    const pidField = useStateField("pid", props.pid);
    const result = mutation(props.result);
    const settled = useSettled();
    const listed = arr(obj(props.ports).ports).map(obj).filter((p) => num(p.port) > 0 && num(p.pid) > 0);
    // Grouped by project: a project's servers sit together, in the order the projects first appear.
    const ports = useMemo(() => {
      const order = new Map<string, number>();
      for (const p of listed) if (!order.has(projectOf(p))) order.set(projectOf(p), order.size);
      return listed.map((p, i) => ({ p, i })).sort((a, b) => order.get(projectOf(a.p))! - order.get(projectOf(b.p))! || a.i - b.i).map((x) => x.p);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [listed.map((p) => `${num(p.port)}-${num(p.pid)}-${projectOf(p)}`).join(",")]);
    const rows = useExiting(ports, (p) => `${num(p.port)}-${num(p.pid)}`);
    // Processes the user asked to stop: their rows say "Stopped" while they are rubbed out.
    // (A server that went away on its own just leaves.)
    const asked = useRef(new Set<number>());

    const waiting = !settled && !rows.length;
    return (
      // Until the list has answered once, an empty list means "not known yet", not "nothing".
      <Page aria-busy={waiting || undefined}>
        <header className="flex flex-col gap-2.5">
          {waiting ? (
            <>
              <Skeleton w="50%" h={22} />
              <Skeleton w="70%" />
            </>
          ) : !ports.length ? (
            // Said as soon as the last server is gone, while its row is still being rubbed out.
            <Title key="none" className="motion-safe:animate-[wat-title-in_260ms_cubic-bezier(0.2,0.7,0.2,1)_both]">
              Nothing running
            </Title>
          ) : (
            <Title key="some">
              <Underline className="tabular-nums">{ports.length}</Underline> {ports.length === 1 ? "server" : "servers"} running
            </Title>
          )}
        </header>
        {settled && !rows.length && (
          <svg viewBox="0 0 120 64" className="w-28 motion-safe:animate-[wat-title-in_300ms_cubic-bezier(0.2,0.7,0.2,1)_both]" aria-hidden="true">
            <Sketch shapes={[draw.line(4, 60, 116, 60, { seed: 4, roughness: 1.2, stroke: "var(--ink-soft)", strokeWidth: 1.2 })]} />
            <Duck x={56} y={60} mood="happy" seed={4} />
          </svg>
        )}
        {rows.length > 0 && (
          <ul aria-label="Servers" className="-mt-1.5">
            {rows.map(({ item: p, key, gone, fresh }) => {
              const pid = num(p.pid);
              const port = num(p.port);
              const project = projectOf(p);
              return (
                // The row's own box has no padding, so a row that leaves folds all the way shut.
                <Row key={key} gone={gone} fresh={fresh}>
                  {/* The Stop button's parts sit in this grid (its wrapper is display: contents), so a
                      refusal ("That port belongs to Docker…") reads under the name, full width,
                      instead of squeezing the row from the right. */}
                  {/* While Stop asks which process it stops, Open steps aside so the name keeps its room. */}
                  <div className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-2 py-2 [&>[data-phase]]:contents [&>[data-phase]>[role=status]]:col-span-3 [&>[data-phase]>[role=status]]:col-start-2 [&>[data-phase]>[role=status]]:pt-1 [&:has(>[data-phase=confirm])]:grid-cols-[auto_minmax(0,1fr)_auto] [&:has(>[data-phase=confirm])>[data-open]]:hidden">
                    <Crate port={port} />
                    <span className="ml-1 flex min-w-0 flex-col">
                      <span className="truncate text-[17px] leading-tight font-bold">{project}</span>
                      <span className="truncate font-mono text-xs text-muted-foreground">{shortCommand(str(p.command))}</span>
                    </span>
                    <button
                      type="button"
                      className="inline-flex min-h-8 items-center px-1.5 text-[15px] underline decoration-ink-soft/60 underline-offset-4 hover:decoration-current"
                      aria-label={`Open localhost:${port}`}
                      data-open=""
                      title={`http://localhost:${port}`}
                      onClick={() => trigger(`Open localhost:${port}`, undefined, { type: "open_url", params: { url: `http://localhost:${port}` } })}
                    >
                      Open
                    </button>
                    {gone ? (
                      <LeavingFace stopped={asked.current.has(pid)} />
                    ) : (
                      <RunButton
                        label="Stop"
                        command={`kill ${pid}`}
                        action={props.action}
                        kind="secondary"
                        block={false}
                        // names the process it stops (the row already names the project)
                        {...(({ question, note }) => ({ confirm: question, confirmNote: note }))(stopQuestion({ pid, command: str(p.command), project }, false))}
                        result={num(pidField.value) === pid ? result : undefined}
                        doneLabel="Stopped"
                        before={async () => {
                          asked.current.add(pid);
                          pidField.setValue(pid);
                          await wait();
                        }}
                      />
                    )}
                  </div>
                </Row>
              );
            })}
          </ul>
        )}
      </Page>
    );
  },
});
