import { action, defineComponent, reactive, useIsStreaming, useStateField, useTriggerAction } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { formatBytes, formatDuration, tildify } from "@wat/tools/format";
import { arr, bool, mutation, num, obj, plural, str } from "../util";
import { ProjectDot, RunButton, Skeleton } from "./shared";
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
        <article className="wat-ports" aria-busy={streaming}>
          <header className="wat-head">
            {streaming ? <Skeleton w="50%" h={22} /> : <h1 className="wat-title">Nothing is listening</h1>}
            {!streaming && <p className="wat-lede">No dev servers or local services hold a port right now.</p>}
          </header>
        </article>
      );
    }
    return (
      <article className="wat-ports">
        <header className="wat-head">
          <h1 className="wat-title">
            <span className="wat-title-num">{ports.length}</span> {ports.length === 1 ? "port" : "ports"} in use
          </h1>
          <p className="wat-lede">Across {plural(projects.length, "project")}.</p>
        </header>
        <div className="wat-groups">
          {projects.map((project) => {
            const list = ports.filter((p) => (str(p.project) || "unknown") === project);
            return (
              <section key={project} aria-label={project}>
                <h2 className="wat-group-title">
                  <ProjectDot name={project} />
                  {project}
                  <span className="wat-mono wat-group-path">{tildify(str(list[0].cwd))}</span>
                </h2>
                <ul className="wat-portrows">
                  {list.map((p) => {
                    const pid = num(p.pid);
                    const port = num(p.port);
                    return (
                      <li key={`${port}-${pid}`} className="wat-portrow">
                        <span className="wat-portrow-num wat-mono">:{port}</span>
                        <span className="wat-portrow-main">
                          <span className="wat-mono">{shortCommand(str(p.command))}</span>
                          <span className="wat-portrow-meta">
                            {formatDuration(num(p.uptimeSec))} · {formatBytes(num(p.rssBytes), 0)}
                            {bool(p.isDocker) && " · docker"}
                          </span>
                        </span>
                        <button type="button" className="wat-link" onClick={() => trigger(`Open localhost:${port}`, undefined, { type: "open_url", params: { url: `http://localhost:${port}` } })}>
                          Open
                        </button>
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
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      </article>
    );
  },
});
