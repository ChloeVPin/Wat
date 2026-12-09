import { defineComponent, useIsStreaming } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { cx, mutation, nodes, str, strs } from "../util";
import { Check, Skeleton } from "./shared";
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
    out.push(<mark key={at}>{line.slice(at, at + m.length)}</mark>);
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
    const evidence = strs(props.evidence).slice(0, 6);
    const facts = nodes(props.facts);
    const actions = nodes(props.actions, "ActionButton");
    // Once a fix has worked the problem statement is history: say what is true now and
    // put the other fixes away.
    const worked = actions.find((a) => mutation(a.props.result).status === "success");
    return (
      <article className={cx("wat-fix", worked && "is-fixed")} data-tone={worked ? "ok" : "bad"}>
        <header className="wat-head">
          {worked && (
            <p className="wat-fixed" role="status">
              <Check /> {str(worked.props.doneLabel) || "Fixed"}
            </p>
          )}
          <h1 className="wat-title">{title || <Skeleton w="60%" h={22} />}</h1>
          {cause ? <p className="wat-lede">{cause}</p> : streaming ? <Skeleton w="90%" /> : null}
        </header>
        {evidence.length > 0 && (
          <pre className="wat-evidence" aria-label="Relevant output">
            {evidence.map((line, i) => (
              <span className="wat-evidence-line" key={i}>
                <Highlighted line={line} mark={str(props.mark)} />
                {"\n"}
              </span>
            ))}
          </pre>
        )}
        {facts.length > 0 && <div className="wat-facts">{renderNode(facts)}</div>}
        {actions.length > 0 ? (
          <div className="wat-actions">{renderNode(worked ? [worked] : actions)}</div>
        ) : streaming ? (
          <div className="wat-actions" aria-hidden="true">
            <span className="wat-skel wat-skel--btn" />
          </div>
        ) : null}
      </article>
    );
  },
});
