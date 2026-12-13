/**
 * `wat if <command>`: what a command would do if it ran here, read off this machine before it
 * runs. A git command wat can play through is drawn on the repo's history (GitGraph's drawing,
 * pencilled in); anything risky gets the agent guard's own reading of it (the commits a force push
 * drops, the files a reset throws away, what is in the folders an rm -rf names); a safer version
 * of the line, where there is one, can be copied. Nothing here runs the command.
 */
import { useMemo } from "react";
import { defineComponent, useIsStreaming } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { gitOpOf } from "@wat/tools/gitgraph";
import type { GuardItem } from "@wat/tools/risk-view";
import { tildify } from "@wat/tools/format";
import { arr, nodes, obj, str } from "../util";
import { InkBox, OK, SOFT } from "../ink/ink";
import { ActionButton } from "./basics";
import { Lede, Page, ReadFailed, Skeleton, Title, useReadFailure, Words } from "./shared";
import { CommandPreview } from "./GitGraph";
import { useGraph } from "./GitDrawing";
import { RiskItem } from "./RiskItem";

type Safe = { command: string; label: string; why: string };
type Read = { command: string; cwd: string; repo: string; items: GuardItem[]; safe: Safe | null; stakes: string };

const STAKES = new Set(["low", "medium", "high"]);
/** The what_if answer, or null while it isn't one (the Query's default, a failure). */
function readWhatIf(v: unknown): Read | null {
  const o = obj(v);
  if (!str(o.cwd)) return null;
  const items = arr(o.items)
    .map((i): GuardItem | null => {
      const x = obj(i);
      if (!str(x.title)) return null;
      const stakes = STAKES.has(str(x.stakes)) ? (str(x.stakes) as GuardItem["stakes"]) : "medium";
      const list = obj(x.list);
      return {
        kind: str(x.kind) as GuardItem["kind"], segment: str(x.segment), title: str(x.title), would: str(x.would), stakes,
        facts: arr(x.facts).map((f) => obj(f)).filter((f) => str(f.label)).map((f) => ({ label: str(f.label), value: str(f.value), code: f.code === true, tone: f.tone === "bad" || f.tone === "good" ? f.tone : undefined })),
        list: str(list.label) ? { label: str(list.label), items: arr(list.items).filter((s): s is string => typeof s === "string"), more: Number(list.more) || 0 } : undefined,
        picture: x.picture && typeof x.picture === "object" ? (x.picture as GuardItem["picture"]) : undefined,
        notes: arr(x.notes).filter((s): s is string => typeof s === "string"),
      };
    })
    .filter((i): i is GuardItem => !!i);
  const s = obj(o.safe);
  return { command: str(o.command), cwd: str(o.cwd), repo: str(o.repo), items, safe: str(s.command) ? { command: str(s.command), label: str(s.label), why: str(s.why) } : null, stakes: str(o.stakes) };
}

/** Kinds a drawing of the history already shows: beside one, their item keeps only its title, stakes and notes. */
const DRAWN = new Set(["git-force-push", "git-reset-hard"]);

export const WhatIf = defineComponent({
  name: "WhatIf",
  description:
    "What a shell command would do if it ran, read off this machine without running it: a git command drawn on the repo's history, anything risky (force push, reset --hard, rm -rf, a script piped into a shell…) with the agent guard's facts, and a safer version of the line where there is one. For \"what would X do\", \"is X safe\", \"wat if X\".",
  props: z.object({
    command: z.string().describe("the command exactly as they wrote it"),
    facts: z.any().optional().describe('result of Query("what_if", {command, cwd}, {items: []})'),
    graph: z.any().optional().describe('only for a git command, in a repo: result of Query("git_graph", {repo, n: 14}, {commits: []})'),
    actions: z.array(ActionButton.ref).optional().describe("at most one: copying the safe version (clipboard_copy of facts.safe.run); shown only when there is a safe version"),
  }),
  component: ({ props, renderNode }) => {
    const streaming = useIsStreaming();
    const failure = useReadFailure("what_if");
    const read = readWhatIf(props.facts);
    const graph = useGraph(props.graph);
    const command = str(props.command).trim() || read?.command || "";
    const drawable = useMemo(() => !!gitOpOf(command), [command]);
    const actions = nodes(props.actions, "ActionButton");

    if (!read) {
      if (failure) return <ReadFailed title="Couldn't read what it would touch" failure={failure} />;
      return (
        <Page aria-busy="true">
          <header className="flex flex-col gap-2.5 pt-1">
            <Skeleton w="54%" h={22} />
            <Skeleton w="86%" />
          </header>
          <Skeleton w="100%" h={44} />
          <span className="sr-only">{streaming ? "Building the screen" : "Reading what it would touch"}</span>
        </Page>
      );
    }

    const drawn = !!graph?.head && drawable;
    const risky = read.items.length > 0;
    return (
      <Page data-tone={read.stakes === "high" ? "bad" : "info"} data-wat-if={read.stakes}>
        <header className="flex flex-col gap-2">
          <Title>{risky ? "Before you run it" : drawn ? "What it would do" : "Nothing risky that wat knows of"}</Title>
          <InkBox dashed radius={8} weight={1.2} className="flex flex-col gap-1 px-3 py-2" data-wat-if-command="">
            <code className="font-mono text-[12.5px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
              <span className="select-none opacity-50" aria-hidden="true">$ </span>
              <Words>{read.command || command}</Words>
            </code>
            <span className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
              in <span className="font-mono text-[12px]">{tildify(read.cwd)}</span>
            </span>
          </InkBox>
          {/* (what the drawing below already says, as its own caption, isn't said twice) */}
          {risky && !(drawn && read.items.every((i) => DRAWN.has(i.kind))) ? (
            <Lede className="text-pretty">It would {read.items.map((i) => i.would).join("; ")}.</Lede>
          ) : !drawn ? (
            <Lede className="text-pretty">
              wat looks for a force push, a hard reset, a recursive delete, a script piped into a shell, dropped tables and volumes, and finds none of them here. It can't say what else the command does.
            </Lede>
          ) : null}
        </header>

        {drawn && graph && <CommandPreview graph={graph} command={command} focus />}

        {read.items.map((item, i) => (
          <RiskItem key={i} item={item} many={read.items.length > 1} brief={drawn && DRAWN.has(item.kind)} />
        ))}

        {read.safe && (
          <InkBox radius={10} weight={1.4} stroke={OK} className="flex flex-col gap-2 px-4 py-3" data-wat-if-safe="">
            <p className="text-[15px] font-semibold">Safer: {read.safe.label}</p>
            <p className="text-[14px] leading-snug text-muted-foreground text-pretty">{read.safe.why}</p>
            {actions.length > 0 ? (
              <div className="flex flex-col gap-3 pt-1">{renderNode(actions.slice(0, 1))}</div>
            ) : (
              <code className="font-mono text-[12.5px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]" style={{ color: SOFT }}>
                <Words>{read.safe.command}</Words>
              </code>
            )}
          </InkBox>
        )}
        <p className="text-[13px] leading-snug text-muted-foreground">Nothing ran. wat read this from your machine and fetched nothing.</p>
      </Page>
    );
  },
});
