import { useState } from "react";
import { defineComponent, useIsStreaming } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { nodes, num, str, strs, type Node } from "../util";
import { InkPlaceholder } from "../ink/ink";
import { PenCircle } from "../ink/ink";
import { DockerScene, MissingModuleScene, NodeVersionScene, OtherScene, PermissionScene, PushRejectedScene, SCENES, type SceneKind } from "../ink/art";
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

/* ---- Which picture, and what to write on it ------------------------------------------
 * The model may name the scene; when it doesn't (or hasn't yet: it is the last argument),
 * the evidence decides. Labels come from the facts first (they can be live query values),
 * then from the output itself. Facts the picture already shows are not listed twice. */

const PUSH = /\[rejected\]|non-fast-forward|\(fetch first\)|tip of your current branch is behind|have diverged|remote contains work that you do/i;
const NODE = /EBADENGINE|UNSUPPORTED_ENGINE|unsupported engine|engines?\W{1,4}node|node(?:\.js)? version|requires? node(?:\.js)? ?(?:v?\d|>)|\.nvmrc|expected version|incompatible with this module/i;
const PERM = /permission denied|EACCES|EPERM|operation not permitted|access (?:is )?denied/i;
const DOCKER = /docker daemon|docker\.sock|docker desktop is not running|is the docker daemon running/i;
const MISSING = /cannot find (?:module|package)|MODULE_NOT_FOUND|no module named|ModuleNotFoundError|module not found|can't resolve|could not resolve|failed to resolve import|command not found|cannot load such file|ERR_PNPM_NO_IMPORTER|not found in npm registry/i;

export function inferScene(...texts: string[]): SceneKind {
  // The output is more trustworthy than prose about it, so it is read first.
  for (const t of texts) {
    if (!t) continue;
    if (PUSH.test(t)) return "push-rejected";
    if (NODE.test(t)) return "node-version";
    if (PERM.test(t)) return "permission";
    if (DOCKER.test(t)) return "docker";
    if (MISSING.test(t)) return "missing-module";
  }
  return "other";
}

const first = (text: string, ...res: RegExp[]) => {
  for (const re of res) {
    const m = re.exec(text);
    if (m?.[1]) return m[1].trim();
  }
  return "";
};
const factText = (f: Node) => str(f.props.value);
/** The first Fact whose label matches (and that hasn't been used), with a value that passes `ok`. */
function takeFact(facts: Node[], used: Set<Node>, label: RegExp, ok: (v: string) => boolean = (v) => !!v): string {
  for (const f of facts) {
    if (f.typeName !== "Fact" || used.has(f)) continue;
    const v = factText(f);
    if (label.test(str(f.props.label)) && ok(v)) {
      used.add(f);
      return v;
    }
  }
  return "";
}
const versiony = (v: string) => /\d/.test(v);
const short = (p: string) => {
  const clean = p.replace(/[/\\]+$/, "");
  const parts = clean.split(/[/\\]/).filter(Boolean);
  const last = parts.pop() ?? clean;
  // "@scope/name" reads better whole
  return parts.length && parts[parts.length - 1]!.startsWith("@") ? `${parts[parts.length - 1]}/${last}` : last;
};

export type SceneData = {
  kind: SceneKind;
  have: string;
  need: string;
  next: string;
  name: string;
  target: string;
  ahead: number;
  behind: number;
  word: string;
  /** a live fact already says the problem is gone (Docker came up), so draw it fixed */
  resolved: boolean;
  /** facts the picture shows, so the list below it can skip them */
  used: Set<Node>;
};

export function sceneData(kind: SceneKind, evidence: string[], mark: string, prose: string, facts: Node[]): SceneData {
  const out = evidence.join("\n");
  const all = `${out}\n${prose}`;
  const used = new Set<Node>();
  const d: SceneData = { kind, have: "", need: "", next: "", name: "", target: "", ahead: 0, behind: 0, word: "", resolved: false, used };
  if (kind === "node-version") {
    d.need =
      takeFact(facts, used, /need|requir|expect|want|engine|project/i, versiony) ||
      first(out, /Required:.*?"node"\s*:\s*"([^"]+)"/i, /Expected version:?\s*"?([^"\s]+)/i, /wanted:?\s*\{?\s*"?node"?\s*:\s*"([^"]+)"/i, /node(?:\.js)? version\s*((?:>=?|\^|~)\s*v?\d[\d.x]*)/i, /requires? node(?:\.js)?\s*(?:version\s*)?((?:>=?|\^|~)?\s*v?\d[\d.x]*\+?)/i) ||
      first(all, /node(?:\.js)?\s+(\d+(?:\.\d+)*)\s+or\s+(?:later|newer|higher|above)/i).replace(/^/, ">=").replace(/^>=$/, "");
    d.have =
      takeFact(facts, used, /have|shell|install|current|running|actual|got|using|your/i, versiony) ||
      first(out, /Actual:.*?"node"\s*:\s*"(v?\d[\d.]*)"/i, /Got:?\s*"?(v?\d+(?:\.\d+)*)/i, /using node(?:\.js)?\s+(v?\d+(?:\.\d+)*)/i, /current(?:ly)?:?\s*\{?\s*"?node"?:?\s*"?(v?\d+(?:\.\d+)*)/i) ||
      first(all, /running (?:node(?:\.js)? )?(v?\d+\.\d+(?:\.\d+)?)/i);
    d.need = d.need.replace(/^\s*node(?:\.js)?\s*/i, "").replace(/\s+/g, "").replace(/(^|[^\w])v(?=\d)/, "$1") || "newer";
    if (d.have && /^\d/.test(d.have)) d.have = `v${d.have}`;
    d.have ||= "?";
    const n = /(\d+(?:\.\d+)*)/.exec(d.need)?.[1];
    d.next = n ? `v${n.replace(/(\.0)+$/, "")}` : "newer";
  } else if (kind === "missing-module") {
    const markName = mark && !/^[A-Z_\d]+$/.test(mark) && !/not found|cannot|error/i.test(mark) ? mark : "";
    d.name = short(
      // "Missing module" before "Package manager": the precise label wins.
      takeFact(facts, used, /missing|module|import|dependenc/i) ||
        takeFact(facts, used, /package(?!\s*manager)|binary|command/i) ||
        first(out, /cannot find (?:module|package) ['"]([^'"]+)['"]/i, /no module named ['"]?([\w.\-]+)/i, /can't resolve ['"]([^'"]+)['"]/i, /failed to resolve import ['"]([^'"]+)['"]/i, /command not found:\s*(\S+)/i, /(\S+): command not found/i, /cannot load such file -- (\S+)/i, /'([^']+)' is not in this registry/i) ||
        markName,
    ) || "?";
  } else if (kind === "permission") {
    d.target = short(
      first(out, /(?:EACCES|EPERM)[^']*'([^']+)'/i, /\bpath:?\s+['"]?([^'"\s]+)/i, /permission denied,?:?\s*(?:(?:open|mkdir|scandir|unlink|rename|access|symlink|lstat|stat|rmdir|copyfile|chmod|chown|write|read)\s+)?['"]?([^'"\s,]+)/i, /(\S+):\s*(?:permission denied|operation not permitted)/i) ||
        takeFact(facts, used, /path|file|folder|dir|script/i),
    ) || (mark.length <= 12 ? mark : "") || "locked";
    if (/^(?:\(publickey\)|publickey|denied)$/i.test(d.target)) d.target = "ssh key";
  } else if (kind === "push-rejected") {
    const count = (v: string) => /^\d+$/.test(v.trim());
    d.behind = num(takeFact(facts, used, /behind|remote|don.?t have|do not have|new on|incoming/i, count)) || num(first(all, /⇣(\d+)/, /and (?:have )?\d+ and (\d+) different commits/i));
    d.ahead = num(takeFact(facts, used, /ahead|not pushed|unpushed|yours|your |local|outgoing/i, count)) || num(first(all, /⇡(\d+)/, /have (\d+) and \d+ different commits/i));
  } else if (kind === "docker") {
    // A live fact about the daemon (a docker_summary Query on a refresh) wakes the whale for real.
    d.resolved = facts.some((f) => f.typeName === "Fact" && /docker|daemon/i.test(str(f.props.label)) && /^(running|up|started|ready)$/i.test(factText(f).trim()));
  } else if (kind === "other") {
    d.word = (mark && mark.length <= 14 ? mark : "") || first(out, /\b(E[A-Z]{3,}|ERR_[A-Z_]{3,}|TS\d{4}|[A-Z][a-zA-Z]*Error)\b/) || "error";
  }
  return d;
}

function FailureScene({ d, fixed }: { d: SceneData; fixed: boolean }) {
  switch (d.kind) {
    case "node-version":
      return <NodeVersionScene have={d.have} need={d.need} next={d.next} fixed={fixed} />;
    case "missing-module":
      return <MissingModuleScene name={d.name} fixed={fixed} />;
    case "permission":
      return <PermissionScene target={d.target} fixed={fixed} />;
    case "push-rejected":
      return <PushRejectedScene ahead={d.ahead} behind={d.behind} fixed={fixed} />;
    case "docker":
      return <DockerScene fixed={fixed} />;
    default:
      return <OtherScene word={d.word} fixed={fixed} />;
  }
}

export const FixCard = defineComponent({
  name: "FixCard",
  description:
    "The screen for a failed command: what went wrong in one plain sentence, the 1-5 output lines that prove it, live facts, and one to three fixes (primary first). `scene` is the drawing of the failure (inferred from the evidence when left out; for a port in use the PortOwner is the drawing).",
  props: z.object({
    title: z.string().describe('Short verdict, no jargon: "Port 3000 is taken"'),
    cause: z.string().describe("One sentence in plain language saying why it failed."),
    evidence: z.array(z.string()).optional().describe("1-5 lines copied verbatim from the output that prove the cause"),
    mark: z.string().optional().describe("the exact substring inside the evidence to highlight, e.g. \"EADDRINUSE\""),
    facts: z.array(z.union([PortOwner.ref, Fact.ref, Notice.ref])).optional(),
    actions: z.array(ActionButton.ref).optional().describe("1-3 fixes; exactly one primary, listed first"),
    scene: z.enum(SCENES).optional().describe("which drawing; leave it out to let the evidence decide"),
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
    // Every other failure gets its own drawing. While streaming, wait for the evidence so the
    // picture is not drawn as one thing and redrawn as another a moment later.
    const output = allEvidence.join("\n") + "\n" + str(props.mark);
    const asked = (SCENES as readonly string[]).includes(str(props.scene)) ? (str(props.scene) as SceneKind) : null;
    // The branch drawing tells one story: the remote moved on. A push refused for another
    // reason (push protection, a hook) is not that, so the output has to say so first.
    const named = asked === "push-rejected" && allEvidence.length > 0 && !PUSH.test(output) ? null : asked;
    const kind = named ?? inferScene(output, `${title}\n${cause}`);
    // A specific match in the evidence is safe to draw at once. "other" waits for the end of
    // the stream: a half-written line ("Error") says nothing yet, and a port error's PortOwner
    // (the port's own drawing) arrives a few statements after the evidence.
    const settled = !streaming || !!named || (allEvidence.length > 0 && kind !== "other");
    const scene = !pictured && !!title && settled ? sceneData(kind, allEvidence, str(props.mark), `${title}\n${cause}`, facts) : null;
    const listed = scene ? facts.filter((f) => !scene.used.has(f)) : facts;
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
        {scene && (
          <div className="-mx-1" data-scene={scene.kind}>
            <FailureScene d={scene} fixed={!!worked || scene.resolved} />
          </div>
        )}
        {listed.length > 0 && <div className="flex flex-col gap-2">{renderNode(listed)}</div>}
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
