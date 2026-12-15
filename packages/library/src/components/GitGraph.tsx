import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { defineComponent, useIsStreaming } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { gitOpOf, simulate, type Graph, type Preview } from "@wat/tools/gitgraph";
import { timeAgo } from "@wat/tools/format";
import { cn } from "../cn";
import { nodes, str } from "../util";
import { InkBox, SOFT, FINE } from "../ink/ink";
import { ActionButton, Notice } from "./basics";
import { Check, Lede, Page, ReadFailed, Skeleton, Title, useReadFailure, useReading, useSettled } from "./shared";
import { GitDrawing, useGitAsks, useGraph } from "./GitDrawing";
import { GitPreview } from "./gitPreview";
import { Glide } from "./CommitUndo";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Where this branch stands, in a sentence or two, from the graph alone. */
export function standing(g: Graph): string {
  const out: string[] = [];
  if (g.operation) out.push(`A ${g.operation} is half done here.`);
  if (g.upstream) {
    if (g.ahead && g.behind) out.push(`${plural(g.ahead, "commit")} of yours ${g.ahead === 1 ? "isn't" : "aren't"} on ${g.upstream}, and it has ${g.behind} you don't.`);
    else if (g.ahead) out.push(`${plural(g.ahead, "commit")} of yours ${g.ahead === 1 ? "isn't" : "aren't"} on ${g.upstream} yet.`);
    else if (g.behind) out.push(`${g.upstream} has ${plural(g.behind, "commit")} you don't have yet.`);
    else out.push(`The same as ${g.upstream}.`);
  } else if (g.branch) out.push(g.commits.some((c) => c.onRemote) ? `${g.branch} has no upstream yet.` : "Nothing here is on a remote.");
  else out.push("No branch is checked out (a detached HEAD).");
  return out.join(" ");
}

/** "as of your last fetch, 4 min ago": what origin had then is all wat can know without fetching. */
const fetched = (g: Graph) => (g.upstream ? (g.fetchedAt ? `What origin has is as of your last fetch, ${timeAgo(g.fetchedAt)}.` : "This clone has never fetched, so wat can't say what origin has now.") : "");

/** What the button pointed at would do, said plainly under the drawing. */
export function Said({ label, preview, pressed, typed }: { label: string; preview: Preview; pressed: boolean; typed?: boolean }) {
  const refused = !preview.ok;
  return (
    <InkBox fill="wash" tone={refused ? "color-mix(in srgb, var(--pen) 10%, transparent)" : "var(--hl-wash)"} stroke={refused ? "var(--pen)" : SOFT} weight={FINE} radius={8} className="px-4 py-3" data-graph-said={refused ? "refused" : "ok"}>
      <p className="text-label font-semibold text-muted-foreground">
        {pressed ? `${label}…` : refused ? (preview.refused ? "git would stop:" : "wat can't tell from here:") : typed ? (
          <>
            If you run <code className="font-mono text-label text-foreground">{label}</code>:
          </>
        ) : (
          `If you press “${label}”:`
        )}
      </p>
      <ul className="mt-1 flex flex-col gap-1 text-body leading-snug">
        {preview.summary.map((s) => (
          <li key={s} className={cn(refused && "text-pen")}>{s}</li>
        ))}
      </ul>
    </InkBox>
  );
}

/** What the dots and the grey mean, and how fresh what origin has is. */
export function Legend({ graph }: { graph: Graph }) {
  return (
    <p className="text-label leading-snug text-muted-foreground">
      <span aria-hidden="true">● on origin · ○ only on this machine · grey: not on {graph.branch || "HEAD"}. </span>
      {fetched(graph)}
    </p>
  );
}

/**
 * A git command they typed, drawn: what it would do to this history, said and pencilled in. Null
 * from `ok` when wat can't draw that command (the caller says so its own way).
 */
export function CommandPreview({ graph, command, focus = false }: { graph: Graph; command: string; /** draw only the part it changes */ focus?: boolean }) {
  const found = useMemo(() => gitOpOf(command), [command]);
  const preview = useMemo(() => (found ? simulate(graph, found.op) : null), [found, graph]);
  const where = graph.branch ? `${graph.branch} in ${graph.repoName}` : `${graph.repoName}, no branch`;
  return (
    <>
      {preview && <Said label={command} preview={preview} pressed={false} typed />}
      <GitDrawing graph={graph} preview={preview} label={`History of ${where}, newest first`} className="-mx-1" focus={focus} />
      <Legend graph={graph} />
    </>
  );
}

export const GitGraph = defineComponent({
  name: "GitGraph",
  description:
    "A repo's history drawn: commits newest first, the branch you're on, what origin has, uncommitted work. Pointing at one of its buttons draws what that button would do to the history first. Pass the git_graph Query result.",
  props: z.object({
    graph: z.any().optional().describe('result of Query("git_graph", {repo, n: 14}, {commits: []})'),
    actions: z.array(ActionButton.ref).optional().describe("at most two; each Action ends by reading the graph again: Action([@Run(pull), @Run(graph)])"),
    notes: z.array(Notice.ref).optional(),
    command: z.string().optional().describe("the git command they asked about, exactly as they wrote it: the drawing shows what it would do"),
  }),
  component: ({ props, renderNode }) => {
    const streaming = useIsStreaming();
    const loading = useReading();
    const settled = useSettled();
    const failure = useReadFailure();
    const graph = useGraph(props.graph);
    const actions = nodes(props.actions, "ActionButton");
    const notes = nodes(props.notes, "Notice");
    const { sink, ask: pointed, pressed } = useGitAsks(graph);
    // The command they asked about is drawn until a button is pointed at.
    const typed = str(props.command).trim();
    const asked = useMemo(() => {
      const found = typed ? gitOpOf(typed) : null;
      // The heading names the whole line they asked about: a `git branch keep …` before the push counts too.
      return found ? { op: found.op, label: typed } : null;
    }, [typed]);
    const ask = pointed ?? asked;
    const preview = useMemo(() => (ask && graph ? simulate(graph, ask.op) : null), [ask, graph]);

    // A press whose answer is in: the drawing settled into git's own history, said so once.
    const pressedLabel = useRef("");
    const [done, setDone] = useState("");
    useEffect(() => {
      if (pressed && ask) pressedLabel.current = ask.label;
    }, [pressed, ask]);
    const lastGraph = useRef(graph);
    useEffect(() => {
      if (lastGraph.current === graph) return;
      lastGraph.current = graph;
      // A change no press caused (the history moved under it) clears an earlier "Done".
      setDone(pressedLabel.current);
      pressedLabel.current = "";
    }, [graph]);

    if (!graph?.head) {
      if (failure) return <ReadFailed title="Couldn't read the history" failure={failure} />;
      if (graph && settled && !streaming && !loading) {
        return (
          <Page>
            <header className="flex flex-col gap-1.5">
              <Title>No commits yet</Title>
              <Lede>{graph.repoName || "This repo"} has nothing committed, so there is no history to draw.</Lede>
            </header>
          </Page>
        );
      }
      return (
        <Page aria-busy="true">
          <header className="flex flex-col gap-2.5 pt-1">
            <Skeleton w="62%" h={22} />
            <Skeleton w="80%" />
          </header>
          <div className="flex flex-col gap-4 pt-2 pl-2" aria-hidden="true">
            {[78, 64, 70, 52].map((w, i) => (
              <div key={i} className="flex items-center gap-4">
                <span className="size-3 animate-pulse rounded-full border-[1.5px] border-ink-soft" />
                <Skeleton w={`${w}%`} h={10} />
              </div>
            ))}
          </div>
          <span className="sr-only">{streaming ? "Building the screen" : "Reading the history"}</span>
        </Page>
      );
    }

    const where = graph.branch ? `${graph.branch} in ${graph.repoName}` : `${graph.repoName}, no branch`;
    const said: ReactNode = preview && ask ? <Said label={ask.label} preview={preview} pressed={pressed} typed={!pointed} /> : null;
    return (
      <GitPreview.Provider value={sink}>
        <Page data-tone={graph.operation ? "bad" : "info"}>
          <header className="flex flex-col gap-1.5">
            <Title>{where}</Title>
            <Lede className="text-balance">{standing(graph)}</Lede>
          </header>

          {/* The buttons come before the drawing: what a preview adds (its words, a commit pencilled
              in) grows the page below them, never moves the button out from under the pointer. */}
          {notes.length > 0 && <div className="flex flex-col gap-2">{renderNode(notes)}</div>}
          {actions.length > 0 && <div className="flex flex-col gap-3">{renderNode(actions)}</div>}

          {/* What the button you point at would do (or the command asked about); once pressed, what is happening. */}
          <Glide on>
            <div aria-live="polite">
              {said ??
                (done ? (
                  <p className="flex items-center gap-2 text-body text-ok" data-graph-done="">
                    <Check className="size-5 shrink-0" />
                    <span>Done. This is your history as git has it now.</span>
                  </p>
                ) : typed && !asked && !streaming ? (
                  <p className="text-label text-muted-foreground" data-graph-said="unknown">
                    wat can't draw what <code className="font-mono text-label text-foreground">{typed}</code> would do. This is the history as it is now.
                  </p>
                ) : actions.length > 0 && !streaming ? (
                  <p className="text-label text-muted-foreground">Point at a button to see what it would do first.</p>
                ) : null)}
            </div>
          </Glide>

          <GitDrawing graph={graph} preview={preview} label={`History of ${where}, newest first`} className="-mx-1" />

          <Legend graph={graph} />
        </Page>
      </GitPreview.Provider>
    );
  },
});
