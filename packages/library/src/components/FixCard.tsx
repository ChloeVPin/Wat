import { useState } from "react";
import { defineComponent, useIsStreaming } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { nodes, str, strs } from "../util";
import { InkPlaceholder } from "../ink/ink";
import { PenCircle } from "../ink/ink";
import { RunOutcome, type Outcome, Check, Lede, Page, Skeleton, Title } from "./shared";
import { ActionButton, Fact, Notice, PortOwner } from "./basics";

/** Highlight every occurrence of `mark` like a highlighter pen over terminal output. */
function Highlighted({ line, mark }: { line: string; mark: string }) {
  if (!mark || mark.length < 2) return <>{line}</>;
  const out: React.ReactNode[] = [];
  const lower = line.toLowerCase();
  const m = mark.toLowerCase();
  let i = 0;
  for (;;) {
    const at = lower.indexOf(m, i);
    if (at < 0) break;
    if (at > i) out.push(line.slice(i, at));
    out.push(<PenCircle key={at} className="font-semibold text-foreground">{line.slice(at, at + m.length)}</PenCircle>);
    i = at + m.length;
  }
  out.push(line.slice(i));
  return <>{out}</>;
}

export const FixCard = defineComponent({
  name: "FixCard",
  description:
    "The screen for a failed command: what went wrong in one plain sentence, the 1-5 output lines that prove it, live facts, and one to three fixes (primary first).",
  props: z.object({
    title: z.string().describe('Short verdict, no jargon: "Port 3000 is taken"'),
    cause: z.string().describe("One sentence in plain language saying why it failed."),
    evidence: z.array(z.string()).optional().describe("1-5 lines copied verbatim from the output that prove the cause"),
    mark: z.string().optional().describe("the exact substring inside the evidence to highlight, e.g. \"EADDRINUSE\""),
    facts: z.array(z.union([PortOwner.ref, Fact.ref, Notice.ref])).optional(),
    actions: z.array(ActionButton.ref).optional().describe("1-3 fixes; exactly one primary, listed first"),
  }),
  component: ({ props, renderNode }) => {
    const streaming = useIsStreaming();
    const title = str(props.title);
    const cause = str(props.cause);
    const mark = str(props.mark).toLowerCase();
    const allEvidence = strs(props.evidence);
    // One line is enough: the one with the circled word.
    const evidence = (mark ? allEvidence.filter((l) => l.toLowerCase().includes(mark)) : allEvidence).slice(0, 1);
    const facts = nodes(props.facts);
    const actions = nodes(props.actions, "ActionButton");
    const pictured = facts.some((f) => f.typeName === "PortOwner");
    // Once a fix has worked the problem statement is history: say what is true now and
    // put the other fixes away.
    // Decided by how the whole chain went (kill, then rerun), not just the first mutation.
    const [outcome, setOutcome] = useState<Outcome | null>(null);
    const worked = outcome?.phase === "done" ? actions.find((a) => str(a.props.label) === outcome.label) ?? null : null;
    return (
      <RunOutcome.Provider value={setOutcome}>
      <Page data-tone={worked ? "ok" : "bad"}>
        <header className="flex flex-col gap-1.5">
          {worked ? (
            <>
              <Title className="flex items-start gap-2" role="status">
                <Check className="mt-1 size-6 shrink-0" />
                {str(worked.props.doneLabel) || "Fixed"}
              </Title>
              {outcome?.note && <Lede>{outcome.note}</Lede>}
            </>
          ) : (
            <>
              <Title>{title || <Skeleton w="60%" h={22} />}</Title>
              {cause && !pictured ? <Lede>{cause}</Lede> : streaming && !pictured ? <Skeleton w="90%" /> : null}
            </>
          )}
        </header>
        {evidence.length > 0 && !worked && (
          <pre className="px-2 py-1 font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-muted-foreground" aria-label="Relevant output">
            {evidence.map((line, i) => (
              <span key={i}>
                <Highlighted line={line} mark={str(props.mark)} />
                {"\n"}
              </span>
            ))}
          </pre>
        )}
        {facts.length > 0 && <div className="flex flex-col gap-2">{renderNode(facts)}</div>}
        {actions.length > 0 ? (
          <div className={worked ? "wat-row-out" : undefined} aria-hidden={worked ? true : undefined} inert={worked ? true : undefined}>
            <div className="flex flex-col gap-3">{renderNode(actions)}</div>
          </div>
        ) : streaming ? (
          <InkPlaceholder className="h-12 w-full" />
        ) : null}
      </Page>
      </RunOutcome.Provider>
    );
  },
});
