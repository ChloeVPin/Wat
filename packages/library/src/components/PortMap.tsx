import { action, defineComponent, reactive, useIsStreaming, useStateField, useTriggerAction } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { formatBytes, formatDuration, tildify } from "@wat/tools/format";
import { arr, bool, mutation, num, obj, plural, str } from "../util";
import { Button } from "../ui/button";
import { Lede, Page, ProjectDot, RunButton, Skeleton, Title } from "./shared";
import { shortCommand } from "./basics";

const wait = () => new Promise((r) => setTimeout(r, 0));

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
              <Title>Nothing is listening</Title>
            )}
            {!streaming && <Lede>No dev servers or local services hold a port right now.</Lede>}
          </header>
        </Page>
      );
    }
    return (
      <Page>
        <header className="flex flex-col gap-1.5">
          <Title>
            <span className="tabular-nums">{ports.length}</span> {ports.length === 1 ? "port" : "ports"} in use
          </Title>
          <Lede>Across {plural(projects.length, "project")}.</Lede>
        </header>
        <div className="flex flex-col gap-5">
          {projects.map((project) => {
            const list = ports.filter((p) => (str(p.project) || "unknown") === project);
            return (
              <section key={project} aria-label={project} className="flex flex-col">
                <h2 className="flex items-baseline gap-2 border-b pb-2 text-sm font-medium">
                  <span className="flex shrink-0 items-center gap-2">
                    <ProjectDot name={project} />
                    {project}
                  </span>
                  <span className="ml-auto min-w-0 truncate font-mono text-xs font-normal text-muted-foreground">{tildify(str(list[0].cwd))}</span>
                </h2>
                <ul>
                  {list.map((p) => {
                    const pid = num(p.pid);
                    const port = num(p.port);
                    return (
                      <li key={`${port}-${pid}`} className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 border-b py-2 text-sm">
                        <span className="w-14 shrink-0 font-mono font-medium tabular-nums">:{port}</span>
                        <span className="flex min-w-32 flex-1 flex-col gap-0.5">
                          <span className="truncate font-mono text-xs">{shortCommand(str(p.command))}</span>
                          <span className="truncate text-xs text-muted-foreground tabular-nums">
                            Up {formatDuration(num(p.uptimeSec))}, {formatBytes(num(p.rssBytes), 0)}
                            {bool(p.isDocker) && ", Docker"}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-start gap-1">
                        <Button type="button" variant="ghost" size="sm" className="h-9" onClick={() => trigger(`Open localhost:${port}`, undefined, { type: "open_url", params: { url: `http://localhost:${port}` } })}>
                          Open
                        </Button>
                        <RunButton
                          label="Stop"
                          action={props.action}
                          kind="secondary"
                          block={false}
                          confirm={`Stop pid ${pid}?`}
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
