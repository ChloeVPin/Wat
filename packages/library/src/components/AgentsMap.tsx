import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { action, defineComponent, reactive, useIsStreaming, useStateField } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { cn } from "../cn";
import { agentsLede, agentsTitle, GUARD_ENDS, guardWords, type AgentGuard } from "@wat/tools/agents";
import { formatBytes, formatDuration, timeAgo } from "@wat/tools/format";
import { arr, bool, mutation, num, obj, str, strs } from "../util";
import { draw, InkBox, RED, seedOf, Sketch, SOFT, Underline, INK, PEN, MARKER, FINE, LOOSE, STEADY } from "../ink/ink";
import { Duck } from "../ink/art";
import { Check, Lede, Page, ReadFailed, Row, RunButton, Skeleton, Title, useExiting, useReadFailure, useSettled } from "./shared";

const wait = () => new Promise((r) => setTimeout(r, 0));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type Agent = {
  id: string; kind: string; name: string; pid: number; command: string; folder: string;
  uptimeSec: number; rssBytes: number; ports: Array<{ port: number; program: string }>;
  startedBy: { name: string; pid: number } | null;
  repo: string; repoName: string; project: string; linked: boolean; branch: string; base: string; ahead: number;
  uncommitted: number; uncommittedFiles: string[]; changedCount: number; lastWriteAt: string;
  guard: AgentGuard | null;
};
type Overlap = { kind: "same-folder" | "same-files"; agents: string[]; files: string[]; count: number; where: string };
type Key = {
  id: string; name: string; file: string; shown: string; repo: string; repoName: string; rel: string; where: string;
  what: string; setting: string; git: string; gitWords: string; site: string; removable: boolean; tracked: boolean;
};

/** The agents_list result, read defensively (a screen gets it half-written while it streams). */
export function readAgents(v: unknown): { agents: Agent[]; overlaps: Overlap[] } {
  const o = obj(v);
  const agents = arr(o.agents).map(obj).filter((a) => str(a.id) && num(a.pid) > 0).map((a): Agent => ({
    id: str(a.id), kind: str(a.kind), name: str(a.name) || "An agent", pid: num(a.pid), command: str(a.command), folder: str(a.folder),
    uptimeSec: num(a.uptimeSec), rssBytes: num(a.rssBytes),
    ports: arr(a.ports).map(obj).filter((p) => num(p.port) > 0).map((p) => ({ port: num(p.port), program: str(p.program) })),
    startedBy: a.startedBy && str(obj(a.startedBy).name) ? { name: str(obj(a.startedBy).name), pid: num(obj(a.startedBy).pid) } : null,
    repo: str(a.repo), repoName: str(a.repoName), project: str(a.project), linked: bool(a.linked), branch: str(a.branch), base: str(a.base), ahead: num(a.ahead),
    uncommitted: num(a.uncommitted), uncommittedFiles: strs(a.uncommittedFiles), changedCount: num(a.changedCount), lastWriteAt: str(a.lastWriteAt),
    guard: readGuard(a.guard),
  }));
  const ids = new Set(agents.map((a) => a.id));
  const overlaps = arr(o.overlaps).map(obj).map((x): Overlap => ({
    kind: str(x.kind) === "same-folder" ? "same-folder" : "same-files",
    agents: strs(x.agents).filter((id) => ids.has(id)), files: strs(x.files), count: num(x.count) || strs(x.files).length, where: str(x.where),
  })).filter((x) => x.agents.length > 1);
  return { agents, overlaps };
}

/** An agent's day with the guard, or null (nothing asked, or not a whole record). */
function readGuard(v: unknown): AgentGuard | null {
  const g = obj(v);
  const last = obj(g.last);
  const end = str(last.end) as AgentGuard["last"]["end"];
  if (num(g.asked) < 1 || !str(last.command) || !(GUARD_ENDS as readonly string[]).includes(end)) return null;
  return { asked: num(g.asked), stopped: num(g.stopped), allowed: num(g.allowed), handedBack: num(g.handedBack), last: { command: str(last.command), end, at: str(last.at) } };
}

export function readKeys(v: unknown): { keys: Key[]; elsewhere: number } {
  const o = obj(v);
  const keys = arr(o.keys).map(obj).filter((k) => /^[0-9a-f]{16}$/.test(str(k.id))).map((k): Key => ({
    id: str(k.id), name: str(k.name), file: str(k.file), shown: str(k.shown), repo: str(k.repo), repoName: str(k.repoName), rel: str(k.rel), where: str(k.where),
    what: str(k.what) || "a secret value", setting: str(k.setting), git: str(k.git), gitWords: str(k.gitWords), site: str(k.site), removable: bool(k.removable), tracked: bool(k.tracked),
  }));
  return { keys, elsewhere: num(o.elsewhere) };
}

/** "Writing now" while a file it changed is fresh; "Last wrote a file 4 min ago" after. */
export function activity(lastWriteAt: string, now = Date.now()): { now: boolean; words: string } {
  const t = Date.parse(lastWriteAt);
  if (!lastWriteAt || Number.isNaN(t)) return { now: false, words: "" };
  if (now - t < 60_000) return { now: true, words: "Writing files now" };
  return { now: false, words: `Last wrote a file ${timeAgo(lastWriteAt, now)}` };
}

/** What it has done to its folder, in one line. */
export function workWords(a: Pick<Agent, "changedCount" | "uncommitted" | "ahead" | "branch" | "base" | "repo">): string {
  if (!a.repo) return "Not in a git folder, so wat can't see what it changed.";
  if (!a.changedCount && !a.uncommitted) return a.ahead ? `${plural(a.ahead, "commit")} on ${a.branch}, nothing uncommitted.` : "No changes yet.";
  const n = a.changedCount || a.uncommitted;
  // nothing committed on its branch yet: every change is in the folder only
  if (!a.ahead && a.uncommitted >= n) return n === 1 ? "Changed 1 file, not committed yet." : `Changed ${n} files, none of them committed yet.`;
  const since = `Changed ${plural(n, "file")}${a.base ? ` since ${a.base}` : ""}`;
  return `${since}, ${a.uncommitted ? `${a.uncommitted} not in any commit` : n === 1 ? "committed" : "all of them committed"}.`;
}

/** The agent's own little desk: a terminal drawn in ink, its cursor scribbling while it writes. */
function Desk({ id, writing }: { id: string; writing: boolean }) {
  const seed = seedOf(`desk-${id}`);
  const shapes = useMemo(
    () => [
      draw.rect(3, 4, 40, 28, { seed, roughness: LOOSE, fill: "var(--paper)", fillStyle: "solid" }),
      draw.line(9, 13, 14, 17, { seed, roughness: STEADY, strokeWidth: PEN }),
      draw.line(14, 17, 9, 21, { seed: seed + 1, roughness: STEADY, strokeWidth: PEN }),
    ],
    [seed],
  );
  const lines = useMemo(() => [draw.line(18, 21, 34, 21, { seed: seed + 2, roughness: LOOSE, strokeWidth: PEN, stroke: writing ? INK : SOFT })], [seed, writing]);
  return (
    <svg viewBox="0 0 46 36" width={46} height={36} className="shrink-0 overflow-visible" aria-hidden="true" data-desk={writing ? "writing" : "idle"}>
      <Sketch shapes={shapes} />
      <g className={cn(writing && "origin-left [transform-box:fill-box] motion-safe:animate-[wat-type_1.2s_cubic-bezier(0.23,1,0.32,1)_infinite]")}>
        <Sketch shapes={lines} />
      </g>
    </svg>
  );
}

/** A red rubber stamp: a key is saved in this folder's agent settings. */
function KeyStamp({ seed }: { seed: number }) {
  const shapes = useMemo(
    () => [
      draw.rect(2, 2, 92, 24, { seed, roughness: LOOSE, stroke: RED, strokeWidth: MARKER }),
      draw.rect(5, 5, 86, 18, { seed: seed + 1, roughness: LOOSE, stroke: RED, strokeWidth: FINE }),
    ],
    [seed],
  );
  // textLength: the words fill the stamp whatever the font's width
  return (
    <svg viewBox="0 0 96 28" width={96} height={28} className="-rotate-6 overflow-visible opacity-90" aria-hidden="true">
      <Sketch shapes={shapes} />
      <text x="48" y="18.5" textAnchor="middle" textLength="74" lengthAdjust="spacingAndGlyphs" style={{ fontFamily: "var(--font-sans)", fontSize: 12, fontWeight: 700, fill: RED }}>
        KEY SAVED
      </text>
    </svg>
  );
}

/** The red lines in the left margin between cards whose agents touch the same work. */
function Links({ overlaps, at }: { overlaps: Overlap[]; at: Map<string, number> }) {
  const paths = useMemo(() => {
    const out: Array<{ key: string; shape: ReturnType<typeof draw.path>[]; dashed: boolean }> = [];
    overlaps.forEach((o, i) => {
      const ys = o.agents.map((id) => at.get(id)).filter((y): y is number => typeof y === "number").sort((a, b) => a - b);
      for (let j = 0; j + 1 < ys.length; j++) {
        const [y1, y2] = [ys[j]!, ys[j + 1]!];
        if (y2 - y1 < 8) continue;
        const x = 3 + (i % 3) * 5;
        const seed = seedOf(`${o.kind}-${o.agents.join(",")}-${j}`);
        const d = `M 20 ${y1} C ${x} ${y1}, ${x} ${y1}, ${x} ${y1 + 12} L ${x} ${y2 - 12} C ${x} ${y2}, ${x} ${y2}, 20 ${y2}`;
        out.push({
          key: `${i}-${j}`,
          dashed: o.kind === "same-folder",
          shape: [
            draw.path(d, { seed, stroke: RED, strokeWidth: PEN, roughness: LOOSE, strokeLineDash: o.kind === "same-folder" ? [5, 4] : undefined }),
            draw.line(15, y1 - 4, 20, y1, { seed: seed + 1, stroke: RED, strokeWidth: PEN, roughness: STEADY }),
            draw.line(15, y1 + 4, 20, y1, { seed: seed + 2, stroke: RED, strokeWidth: PEN, roughness: STEADY }),
            draw.line(15, y2 - 4, 20, y2, { seed: seed + 3, stroke: RED, strokeWidth: PEN, roughness: STEADY }),
            draw.line(15, y2 + 4, 20, y2, { seed: seed + 4, stroke: RED, strokeWidth: PEN, roughness: STEADY }),
          ],
        });
      }
    });
    return out;
  }, [overlaps, at]);
  if (!paths.length) return null;
  return (
    <svg className="pointer-events-none absolute top-0 left-0 h-full w-6 overflow-visible" aria-hidden="true" data-links={paths.length}>
      {paths.map((p) => (
        <Sketch key={p.key} shapes={p.shape} animate />
      ))}
    </svg>
  );
}

/** What another agent touches too, said on this agent's card. */
function overlapLines(a: Agent, overlaps: Overlap[], nameOf: (id: string) => string): string[] {
  const out: string[] = [];
  for (const o of overlaps) {
    if (!o.agents.includes(a.id)) continue;
    const others = [...new Set(o.agents.filter((id) => id !== a.id).map(nameOf))];
    const who = others.length === 1 ? others[0]! : `${others.slice(0, -1).join(", ")} and ${others.at(-1)}`;
    if (o.kind === "same-folder") out.push(`Same folder as ${who}: their changes mix.`);
    else out.push(o.count === 1 ? `${who} changed ${o.files[0]} too.` : `${who} changed ${plural(o.count, "of the same file", "of the same files")} too: ${o.files.slice(0, 3).join(", ")}${o.count > 3 ? "…" : ""}`);
  }
  return out;
}

const STAKES: Record<string, { tone: "bad" | "warn" | "calm" }> = {
  pushed: { tone: "bad" }, committed: { tone: "bad" }, tracked: { tone: "warn" }, unignored: { tone: "warn" }, ignored: { tone: "calm" }, none: { tone: "calm" },
};

/** The setting with its key shown as the kind, the kind in red. */
function Setting({ text }: { text: string }) {
  const parts = text.split(/(\[[A-Za-z ]+\])/g);
  return (
    <code className="block font-mono text-note leading-snug break-words text-muted-foreground">
      {parts.map((p, i) => (/^\[[A-Za-z ]+\]$/.test(p) ? <span key={i} className="font-semibold text-foreground">{p}</span> : <span key={i}>{p}</span>))}
    </code>
  );
}

export const AgentsMap = defineComponent({
  name: "AgentsMap",
  description:
    "The screen for \"show me my agents\": every coding agent running (Claude Code, Codex, Copilot CLI, Gemini CLI, Antigravity CLI, Cursor's agent, Grok Build), each drawn as a card with its folder, branch, what it changed, what isn't committed, memory, ports and what the agent guard asked about today; red lines join agents that touch the same files; below, keys saved in agents' settings files. Each card can save the agent's uncommitted work to a branch, or stop it; each key can be taken out of the file, kept out of git, or replaced at its site. The screen sets the $variables from the card or key whose button is pressed, after asking.",
  props: z.object({
    agents: z.any().optional().describe('Query("agents_list", {}, {agents: [], overlaps: []}, 5)'),
    keys: z.any().optional().describe('Query("agent_keys", {}, {keys: [], elsewhere: 0})'),
    pid: reactive(z.number().optional().describe("$variable declared as 0: the agent to stop")),
    folder: reactive(z.string().optional().describe('$variable declared as "": the folder whose work is saved')),
    who: reactive(z.string().optional().describe('$variable declared as "": whose work, for the branch name')),
    keyFile: reactive(z.string().optional().describe('$variable declared as ""')),
    keyId: reactive(z.string().optional().describe('$variable declared as ""')),
    keyRepo: reactive(z.string().optional().describe('$variable declared as ""')),
    keyRel: reactive(z.string().optional().describe('$variable declared as ""')),
    site: reactive(z.string().optional().describe('$variable declared as ""')),
    stopAction: action().optional().describe("Action([@Run(kill), @Run(agents)])"),
    stopResult: z.any().optional().describe("the process_kill Mutation, {pid: $pid}"),
    saveAction: action().optional().describe("Action([@Run(save), @Run(agents)])"),
    saveResult: z.any().optional().describe("the work_save Mutation, {path: $folder, agent: $who}"),
    keyOutAction: action().optional().describe("Action([@Run(keyOut), @Run(keys)])"),
    keyOutResult: z.any().optional().describe("the agent_key_remove Mutation, {file: $keyFile, id: $keyId}"),
    untrackAction: action().optional().describe("Action([@Run(untrack), @Run(ignore), @Run(keys)])"),
    untrackResult: z.any().optional().describe("the gitignore_add Mutation of that action, {repo: $keyRepo, pattern: $keyRel}"),
    ignoreAction: action().optional().describe("Action([@Run(ignoreOnly), @Run(keys)])"),
    ignoreResult: z.any().optional().describe("a gitignore_add Mutation, {repo: $keyRepo, pattern: $keyRel}"),
    pageAction: action().optional().describe("Action([@Run(page)])"),
    pageResult: z.any().optional().describe("the key_page_open Mutation, {site: $site}"),
  }),
  component: ({ props, bindSource }) => {
    const streaming = useIsStreaming();
    const settled = useSettled("agents_list");
    const keysSettled = useSettled("agent_keys");
    // (each screen's own: an older screen kept for Back has a keys part too)
    const keysAnchor = `agent-keys-${useId().replace(/[^\w-]/g, "")}`;
    const failure = useReadFailure("agents_list");
    const { agents, overlaps } = useMemo(() => readAgents(props.agents), [props.agents]);
    const { keys, elsewhere } = useMemo(() => readKeys(props.keys), [props.keys]);
    const fields = {
      pid: useStateField("pid", props.pid),
      folder: useStateField("folder", props.folder),
      who: useStateField("who", props.who),
      keyFile: useStateField("keyFile", props.keyFile),
      keyId: useStateField("keyId", props.keyId),
      keyRepo: useStateField("keyRepo", props.keyRepo),
      keyRel: useStateField("keyRel", props.keyRel),
      site: useStateField("site", props.site),
    };
    const results = {
      stop: mutation(props.stopResult), save: mutation(props.saveResult), keyOut: mutation(props.keyOutResult),
      untrack: mutation(props.untrackResult), ignore: mutation(props.ignoreResult), page: mutation(props.pageResult),
    };
    const rows = useExiting(agents, (a) => a.id);
    const nameOf = (id: string) => agents.find((a) => a.id === id)?.name ?? "another agent";

    // where each card's header sits, for the red lines in the margin
    const list = useRef<HTMLUListElement>(null);
    const [at, setAt] = useState<Map<string, number>>(new Map());
    useLayoutEffect(() => {
      const el = list.current;
      if (!el) return;
      const measure = () => {
        const next = new Map<string, number>();
        for (const li of el.querySelectorAll<HTMLElement>("[data-agent]")) next.set(li.dataset.agent!, li.offsetTop + 26);
        setAt((cur) => (cur.size === next.size && [...next].every(([k, v]) => cur.get(k) === v) ? cur : next));
      };
      measure();
      const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
      ro?.observe(el);
      return () => ro?.disconnect();
    }, [rows.length, overlaps.length]);

    const waiting = !agents.length && (!settled || props.agents === undefined);
    if (failure && !agents.length) return <ReadFailed title="Couldn't see what's running" failure={failure} />;
    const keysByFolder = (repo: string) => keys.filter((k) => repo && k.repo === repo);
    const live = agents.length;

    return (
      <Page aria-busy={waiting || undefined} data-tone={overlaps.length || keys.some((k) => k.git === "pushed") ? "bad" : "info"}>
        <header className="flex flex-col gap-1.5">
          {waiting ? (
            <>
              <Skeleton w="54%" h={22} />
              <Skeleton w="76%" />
            </>
          ) : (
            <>
              <Title key={live ? "some" : "none"}>
                {live ? (
                  <>
                    <Underline className="tabular-nums">{live}</Underline> {live === 1 ? "agent" : "agents"} at work
                  </>
                ) : (
                  agentsTitle(0)
                )}
              </Title>
              <Lede className="text-balance" data-agents-lede="">
                {live
                  ? agentsLede(agents, overlaps, keys.filter((k) => k.git !== "ignored").length)
                  : "When Claude Code, Codex, Copilot, Gemini CLI or Cursor runs on this machine, it shows up here with its work."}
              </Lede>
            </>
          )}
        </header>

        {!waiting && !rows.length && (
          <svg viewBox="0 0 120 64" className="w-28 motion-safe:animate-[wat-title-in_300ms_cubic-bezier(0.23,1,0.32,1)_both]" aria-hidden="true">
            <Sketch shapes={[draw.line(4, 60, 116, 60, { seed: 9, roughness: LOOSE, stroke: "var(--ink-soft)", strokeWidth: FINE })]} />
            <Duck x={56} y={60} mood="asleep" seed={9} />
          </svg>
        )}

        {rows.length > 0 && (
          <ul ref={list} aria-label="Agents" className="relative -mt-1 flex flex-col gap-3 pl-6">
            <Links overlaps={overlaps.filter((o) => o.agents.every((id) => rows.some((r) => r.key === id && !r.gone)))} at={at} />
            {rows.map(({ item: a, key, gone, fresh }) => {
              const act = activity(a.lastWriteAt);
              const clash = overlapLines(a, overlaps, nameOf);
              const saved = keysByFolder(a.repo).filter((k) => k.git !== "ignored");
              const stopping = num(fields.pid.value) === a.pid;
              const saving = str(fields.folder.value) === a.repo && a.repo !== "";
              return (
                <Row key={key} gone={gone} fresh={fresh} data-agent={a.id} data-kind={a.kind} {...bindSource?.("agents")}>
                  <InkBox stroke={INK} weight={clash.length ? MARKER : PEN} radius={10} className="relative flex flex-col gap-2 px-3.5 py-3" aria-label={`${a.name} in ${a.folder || "an unknown folder"}`}>
                    <div className="flex items-start gap-3">
                      <Desk id={a.id} writing={act.now} />
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="min-w-0 text-body leading-tight font-bold break-words">{a.name}</span>
                          <span className="ml-auto shrink-0 font-mono text-note text-muted-foreground tabular-nums" title={`pid ${a.pid}, ${a.command}`}>
                            {formatDuration(a.uptimeSec)} · {formatBytes(a.rssBytes, 1)}
                          </span>
                        </div>
                        <span className="flex min-w-0 flex-wrap gap-x-1.5 font-mono text-note leading-snug text-muted-foreground" title={a.folder} data-agent-where="">
                          {a.repo ? (
                            <>
                              <span className="break-all">{a.repoName}</span>
                              <span className="break-all">· {a.branch || "no branch"}</span>
                              {a.linked && <span>· {a.project ? `worktree of ${a.project}` : "worktree"}</span>}
                            </>
                          ) : (
                            <span className="break-all">{a.folder || "folder unknown"}</span>
                          )}
                        </span>
                      </div>
                    </div>

                    <p className="text-label leading-snug" data-agent-work="">{workWords(a)}</p>
                    {(act.words || a.ports.length > 0 || a.startedBy) && (
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-label text-muted-foreground">
                        {act.words && (
                          <span className={cn("inline-flex items-center gap-1.5", act.now && "text-foreground")} data-writing={act.now || undefined}>
                            {act.now && <span className="size-1.5 shrink-0 rounded-full bg-foreground motion-safe:animate-pulse" aria-hidden="true" />}
                            {act.words}
                          </span>
                        )}
                        {a.ports.map((p) => (
                          <span key={p.port} className="rounded border border-ink-soft/50 px-1 font-mono text-note" title={`${p.program} listens on port ${p.port}`}>
                            :{p.port}
                          </span>
                        ))}
                        {a.startedBy && <span>Started by {a.startedBy.name}</span>}
                      </p>
                    )}
                    {clash.map((c) => (
                      <p key={c} className="text-label leading-snug font-semibold text-pen" data-agent-clash="">
                        {c}
                      </p>
                    ))}
                    {a.guard && <GuardDay guard={a.guard} />}
                    {saved.length > 0 && (
                      <p className="text-label text-muted-foreground">
                        {saved.length === 1 ? `${saved[0]!.what[0]!.toUpperCase()}${saved[0]!.what.slice(1)} is saved in its settings.` : `${plural(saved.length, "key")} saved in its settings.`} See below.
                      </p>
                    )}

                    <div className="flex flex-wrap gap-2 pt-0.5">
                      {a.repo && a.uncommitted > 0 && (
                        <RunButton
                          label="Save its work"
                          action={props.saveAction}
                          kind="secondary"
                          block={false}
                          confirm={`Copy ${plural(a.uncommitted, "uncommitted file")} to a new branch?`}
                          confirmNote={`${a.name} keeps working; its folder isn't touched`}
                          result={saving ? results.save : undefined}
                          doneLabel={saving && str(results.save.data.branch) ? `Saved to ${str(results.save.data.branch)}` : "Saved"}
                          before={async () => {
                            fields.folder.setValue(a.repo);
                            fields.who.setValue(a.name);
                            await wait();
                          }}
                        />
                      )}
                      <RunButton
                        label="Stop"
                        command={`kill ${a.pid}`}
                        action={props.stopAction}
                        kind="secondary"
                        block={false}
                        confirm={`Stop ${a.name}${a.repoName ? ` in ${a.repoName}` : ""}?`}
                        confirmNote={`pid ${a.pid} · its changes stay in the folder`}
                        result={stopping ? results.stop : undefined}
                        doneLabel="Stopped"
                        before={async () => {
                          fields.pid.setValue(a.pid);
                          await wait();
                        }}
                      />
                      {saved.length > 0 && (
                        <a href={`#${keysAnchor}`} className="ml-auto self-center rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pen" title={`${plural(saved.length, "key")} saved in this folder's agent settings: see them below`} data-key-stamp="">
                          <KeyStamp seed={seedOf(a.id)} />
                        </a>
                      )}
                    </div>
                  </InkBox>
                </Row>
              );
            })}
          </ul>
        )}

        <KeysPart bind={bindSource} anchor={keysAnchor} keys={keys} elsewhere={elsewhere} settled={keysSettled && props.keys !== undefined} streaming={streaming} props={props} fields={fields} results={results} />
      </Page>
    );
  },
});

type Field = { value: unknown; setValue: (v: string) => void };

/** What the agent guard asked about today, ending on the command it was about. */
function GuardDay({ guard }: { guard: AgentGuard }) {
  const { says, command } = guardWords(guard);
  return (
    <div className="text-label leading-snug text-muted-foreground" data-agent-guard={guard.last.end}>
      <p>{says}</p>
      {/* on a line of its own, so a command never breaks into what looks like two; a long one is cut, whole on hover */}
      <code className="mt-0.5 block truncate font-mono text-note text-foreground" title={command}>{command}</code>
    </div>
  );
}

function KeysPart({ bind, anchor, keys, elsewhere, settled, streaming, props, fields, results }: {
  /** the screen's bindSource: marks each key's card as the keys read's, for How wat knows */
  bind?: (prop: "keys") => object; anchor: string; keys: Key[]; elsewhere: number; settled: boolean; streaming: boolean;
  props: Record<string, unknown>;
  fields: Record<"keyFile" | "keyId" | "keyRepo" | "keyRel" | "site", Field>;
  results: Record<"keyOut" | "untrack" | "ignore" | "page", ReturnType<typeof mutation>>;
}) {
  const rows = useExiting(keys, (k) => k.id);
  if (!settled && !keys.length) return null;
  const pick = async (k: Key) => {
    fields.keyFile.setValue(k.file);
    fields.keyId.setValue(k.id);
    fields.keyRepo.setValue(k.repo);
    fields.keyRel.setValue(k.rel);
    fields.site.setValue(k.site);
    await wait();
  };
  const picked = str(fields.keyId.value);
  const pickedRepo = (k: Key) => str(fields.keyRepo.value) === k.repo && str(fields.keyRel.value) === k.rel;
  let more: ReactNode = null;
  if (elsewhere > 0) more = <p className="text-label text-muted-foreground">{plural(elsewhere, "more key")} in your own agent settings, outside any repo: only on this machine.</p>;
  return (
    <section aria-label="Keys in agent settings" className="flex flex-col gap-3" id={anchor} data-agent-keys="">
      <h2 className="text-section leading-tight font-bold">{keys.length ? "Keys your agents saved" : "No keys in your agents' settings"}</h2>
      {!keys.length && (
        <p className="flex items-center gap-2 text-label text-muted-foreground">
          <Check className="size-4 shrink-0 text-ok" />
          wat read every agent settings file in your code folders. None holds a key.
        </p>
      )}
      {rows.length > 0 && (
        <ul className="flex flex-col gap-3" aria-label="Saved keys">
          {rows.map(({ item: k, key, gone, fresh }) => {
            const stakes = STAKES[k.git] ?? STAKES.none!;
            const mine = picked === k.id;
            return (
              <Row key={key} gone={gone} fresh={fresh} data-key={k.id} data-git={k.git} {...bind?.("keys")}>
                <InkBox stroke={stakes.tone === "calm" ? SOFT : INK} weight={stakes.tone === "bad" ? MARKER : PEN} dashed={stakes.tone === "calm"} radius={10} className="flex flex-col gap-2 px-3.5 py-3">
                  <div className="flex flex-col gap-0.5">
                    <p className="text-body leading-snug">
                      <span className="font-semibold">{k.what[0]!.toUpperCase() + k.what.slice(1)}</span>
                      <span className="text-muted-foreground">, saved by {k.name || "an agent"}</span>
                    </p>
                    <span className="font-mono text-note leading-snug break-words text-muted-foreground" title={k.file}>
                      {k.repo ? `${k.repoName}/${k.rel}` : k.shown}
                    </span>
                  </div>
                  <Setting text={k.setting} />
                  <p className={cn("text-label leading-snug", stakes.tone === "bad" ? "font-semibold text-pen" : "text-muted-foreground")} data-key-git="">{k.gitWords}</p>
                  <div className="flex flex-wrap gap-2 pt-0.5">
                    {k.site && (
                      <RunButton
                        label={`Replace it at ${k.site}`}
                        action={props.pageAction}
                        kind={k.git === "pushed" ? "primary" : "secondary"}
                        block={false}
                        result={mine ? results.page : undefined}
                        doneLabel={`Opened ${k.site}`}
                        before={() => pick(k)}
                      />
                    )}
                    {k.removable && (
                      <RunButton
                        label="Take it out of the file"
                        action={props.keyOutAction}
                        kind="secondary"
                        block={false}
                        confirm={`Take this approval out of ${k.rel.split("/").pop()}?`}
                        confirmNote={`${k.name || "The agent"} asks before that command again · wat keeps a copy`}
                        result={mine ? results.keyOut : undefined}
                        doneLabel="Taken out"
                        before={() => pick(k)}
                      />
                    )}
                    {k.tracked && k.repo && (
                      <RunButton
                        label="Stop tracking the file"
                        command={`git rm --cached ${k.rel} && echo ${k.rel} >> .gitignore`}
                        action={props.untrackAction}
                        kind="secondary"
                        block={false}
                        confirm={`Stop tracking ${k.rel} and ignore it?`}
                        confirmNote={`in ${k.repoName} · the file stays on disk`}
                        result={pickedRepo(k) ? results.untrack : undefined}
                        doneLabel="Untracked and ignored"
                        before={() => pick(k)}
                      />
                    )}
                    {!k.tracked && k.git === "unignored" && k.repo && (
                      <RunButton
                        label="Add it to .gitignore"
                        command={`echo ${k.rel} >> .gitignore`}
                        action={props.ignoreAction}
                        kind="secondary"
                        block={false}
                        result={pickedRepo(k) ? results.ignore : undefined}
                        doneLabel="Ignored"
                        before={() => pick(k)}
                      />
                    )}
                  </div>
                </InkBox>
              </Row>
            );
          })}
        </ul>
      )}
      {!streaming && more}
    </section>
  );
}
