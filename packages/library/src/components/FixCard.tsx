import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { defineComponent, useIsStreaming, useTriggerAction } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { bool, nodes, num, obj, str, strs, type Node } from "../util";
import { InkBox, InkPlaceholder, MARKER, PEN } from "../ink/ink";
import { PenCircle, ScenePace } from "../ink/ink";
import { DockerScene, MissingModuleScene, NodeVersionScene, OtherScene, PermissionScene, PushRejectedScene, SCENES, type SceneKind } from "../ink/art";
import { ActionTools, LookUp, restOf, RunButton, RunOutcome, type Outcome, Check, Lede, onToolEvent, Page, setMood, ShareHost, Skeleton, stepTools, Title } from "./shared";
import { ActionButton, Fact, LeadAction, Notice, PortHolder, PortOwner, shareCommand, type Holder } from "./basics";
import { AfterFix, useMetByFix } from "./FieldGuide";
import { PracticeSlot } from "./YourTurn";

/** A port already taken, said any of the usual ways. */
const PORT = /EADDRINUSE|address already in use|\bport\b[^\n]{0,24}\b(?:in use|taken|busy)\b/i;
/** A fix that only opens a page ("open http://localhost:3000") looks; it doesn't fix. */
const LOOK = /^(?:open|xdg-open|start)\s+\S+$/i;
/** An output line as it reads on the card: no indent, no runs of alignment spaces. */
const tidy = (line: string) => line.replace(/\t/g, " ").trim().replace(/ {2,}/g, " ");
const reducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Part of the problem statement. Once a fix has worked it is rubbed out and folds away, the
 * way a row leaves a list, so what is below slides up instead of jumping. (Spacing goes inside
 * the children, so a folded part leaves no gap behind.)
 */
function Fold({ gone, children }: { gone: boolean; children: ReactNode }) {
  return (
    <div className={gone ? "wat-row-out" : undefined} aria-hidden={gone || undefined} inert={gone || undefined}>
      <div>{children}</div>
    </div>
  );
}

/**
 * Fold the other way: a line that arrives once a fix has worked opens out in step with the
 * problem folding away above it, so the scene below slides once instead of jumping. (Spacing goes
 * inside the children, as with Fold, so nothing is reserved before it opens.)
 */
function Unfold({ children }: { children: ReactNode }) {
  return (
    <div className="wat-unfold">
      <div>{children}</div>
    </div>
  );
}

/**
 * A block whose contents change when `key` does eases from its old height to its new one, so
 * what is under it slides instead of jumping. The height before the change is kept by a
 * ResizeObserver; the new one is read once, when `key` changes. Clipped top and bottom while it
 * eases, with room at the sides for ink.
 */
function useEasedHeight<T extends HTMLElement>(key: unknown) {
  const ref = useRef<T>(null);
  const last = useRef(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => void (last.current = e!.borderBoxSize[0]!.blockSize));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const first = useRef(true);
  useLayoutEffect(() => {
    const el = ref.current;
    if (first.current || !el) return void (first.current = false);
    const was = last.current;
    const now = el.getBoundingClientRect().height;
    if (!was || Math.abs(was - now) < 1 || reducedMotion()) return;
    const clip = "inset(0 -8px)";
    el.animate([{ height: `${was}px`, clipPath: clip }, { height: `${now}px`, clipPath: clip }], { duration: 380, easing: "cubic-bezier(0.5, 0, 0.3, 1)" });
  }, [key]);
  return ref;
}

/**
 * Circle every occurrence of `mark` in red pen over the terminal output. The circled word keeps
 * hold of whatever is touching it ("EADDRINUSE:" breaks as one), so a line never wraps between
 * a word and its colon.
 */
function Highlighted({ line, mark }: { line: string; mark: string }) {
  if (!mark || mark.length < 2) return <>{line}</>;
  const out: React.ReactNode[] = [];
  const lower = line.toLowerCase();
  const m = mark.toLowerCase();
  let i = 0;
  for (;;) {
    const at = lower.indexOf(m, i);
    if (at < 0) break;
    const end = at + m.length;
    // Glued on either side: the run of non-spaces the mark sits in (bounded by earlier marks).
    let from = at;
    while (from > i && !/\s/.test(line[from - 1]!)) from--;
    let to = end;
    while (to < line.length && !/\s/.test(line[to]!) && lower.indexOf(m, to) !== to) to++;
    if (from > i) out.push(line.slice(i, from));
    out.push(
      <span key={at} className="whitespace-nowrap">
        {line.slice(from, at)}
        {/* Margins as wide as the ring is drawn outside the word, so it never crosses its neighbours. */}
        <PenCircle className="mx-[7px] font-semibold text-foreground">{line.slice(at, end)}</PenCircle>
        {line.slice(end, to)}
      </span>,
    );
    i = to;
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

/**
 * A read the card makes outside its program: whether a server it reran has come up, and how a
 * command it typed back into the terminal ended. The host hands over reads only (PanelView refuses
 * anything that changes the machine); without one, the card says what it did and nothing it can't know.
 */
export { LookUp } from "./shared";
/** Ask wat again about whatever failed last (a bare `wat`). From the host; without it, not offered. */
export const AskAgain = createContext<(() => void) | null>(null);

/** How long to watch a reran server's port for it to come up, and a rerun for how it ends. */
const WATCH_MS = 60_000;
/** A rerun that hasn't ended after this long is said to be still going. */
const GOING_MS = 8_000;

/** The output line that says what went wrong: the first that reads as an error, else the last. */
const ERROR_LINE = /\berror\b|cannot|can't|not found|denied|refused|failed|fatal|rejected|missing|\bE[A-Z]{4,}\b/i;
export function errorLine(output: string): string {
  const lines = output.split("\n").map(tidy).filter((l) => l && !/^at\s/.test(l) && !/^[\^~\s]+$/.test(l));
  return lines.find((l) => ERROR_LINE.test(l)) ?? lines[lines.length - 1] ?? "";
}

/** A command the card typed back into the terminal: when, which recorded command, the port it should come up on. */
type Rerun = { at: number; historyId: string; command: string; port: number };
/** What wat has seen of that rerun: still waiting, going a while with no end, ended well, or failed again. */
type Ending = "watching" | "going" | "ok" | "blind" | { exit: number; line: string };

/**
 * How a rerun ended. The shell hook records a command once it ends, so a newer entry in the
 * history for the command typed is its ending. A dev server that comes up never ends: its port
 * says so instead (usePortUp).
 */
function useRerunEnding(rerun: Rerun | null): Ending | null {
  const lookUp = useContext(LookUp);
  const [ending, setEnding] = useState<Ending | null>(null);
  useEffect(() => {
    if (!rerun) return setEnding(null);
    if (!lookUp) return setEnding("blind");
    setEnding("watching");
    let stop = false;
    let t = 0;
    const look = async () => {
      const o = obj(await lookUp("last_context", {}).catch(() => null));
      if (stop) return;
      const id = str(o.historyId);
      const at = Date.parse(str(o.at));
      const same = !rerun.command || str(o.cmd).trim() === rerun.command.trim();
      if (id && id !== rerun.historyId && same && !(at < rerun.at - 5000)) {
        const exit = num(o.exit);
        return setEnding(exit === 0 ? "ok" : { exit, line: errorLine(str(o.output)) });
      }
      const waited = Date.now() - rerun.at;
      if (waited > GOING_MS) setEnding((s) => (s === "watching" ? "going" : s));
      if (waited < WATCH_MS) t = window.setTimeout(look, waited < 6000 ? 700 : 2000);
    };
    t = window.setTimeout(look, 400);
    return () => {
      stop = true;
      window.clearTimeout(t);
    };
  }, [rerun, lookUp]);
  return ending;
}

/**
 * Whether a server came up on `port` after a rerun. `held`: who the card's own PortOwner (reading
 * this same port) sees holding it now, if it is someone new; undefined when the card doesn't watch
 * this port, and this reads it itself.
 */
function usePortUp(port: number, held: Holder | null | undefined, gone = 0): { up: Holder | null; gaveUp: boolean; looking: boolean } {
  const lookUp = useContext(LookUp);
  const [seen, setSeen] = useState<Holder | null>(null);
  const [gaveUp, setGaveUp] = useState(false);
  const watching = port > 0 && held === undefined && !!lookUp;
  useEffect(() => {
    if (!watching || seen) return;
    let stop = false;
    let t = 0;
    const until = Date.now() + WATCH_MS;
    const look = async () => {
      const o = obj(await lookUp!("port_owner", { port }).catch(() => null));
      if (stop) return;
      // (`gone`: the process the fix stopped, if it is still letting go of the port, isn't the app back up)
      if (o && !bool(o.free) && num(o.pid) > 0 && num(o.pid) !== gone) return setSeen({ pid: num(o.pid), command: str(o.command), project: str(o.project) });
      if (Date.now() > until) return setGaveUp(true);
      t = window.setTimeout(look, 1500);
    };
    t = window.setTimeout(look, 600);
    return () => {
      stop = true;
      window.clearTimeout(t);
    };
  }, [watching, seen, lookUp, port, gone]);
  return { up: port > 0 ? (held ?? seen) : null, gaveUp, looking: port > 0 && (held !== undefined || !!lookUp) };
}

/** Where things stand after a rerun was typed, until wat has seen how it went. */
function RerunLine({ port, ending, looking, gaveUp }: { port: number; ending: Ending | null; looking: boolean; gaveUp: boolean }) {
  const text =
    ending === "blind" && !looking
      ? "Typed into your terminal: it will say how it went."
      : port > 0
        ? gaveUp
          ? `Typed into your terminal. Nothing is listening on :${port} yet: your terminal says why.`
          : `Typed into your terminal. Watching :${port} for it to come up…`
        : ending === "going"
          ? "Typed into your terminal. Still going, no error so far."
          : "Typed into your terminal. Watching for how it ends…";
  return (
    <p className="pt-3 text-body leading-snug text-pretty text-muted-foreground motion-safe:animate-[wat-title-in_200ms_cubic-bezier(0.23,1,0.32,1)_200ms_both]" role="status" aria-live="polite" data-wat-rerun={typeof ending === "string" ? ending : "failed"}>
      {text}
    </p>
  );
}

/** The rerun failed again: the line that says how, and a way to ask wat about it. */
function StillFailing({ line, exit, primary }: { line: string; exit: number; primary: boolean }) {
  const again = useContext(AskAgain);
  return (
    <div className="flex flex-col gap-3 pt-3" data-wat-rerun="failed">
      <p className="text-body leading-snug text-pretty text-muted-foreground" role="status" aria-live="polite">
        It ran again and exited {exit}{line ? ":" : "."}
        {line && <span className="mt-1.5 block font-mono text-note leading-[20px] text-foreground [overflow-wrap:anywhere]">{line}</span>}
      </p>
      {again && (
        <InkBox
          as="button"
          type="button"
          radius={12}
          weight={primary ? MARKER : PEN}
          fill={primary ? "hatch" : "none"}
          className="flex min-h-12 items-center justify-between gap-2 px-4 py-2.5 text-left text-body font-semibold transition-transform duration-100 active:translate-y-px"
          onClick={again}
          title="wat"
          data-wat-act=""
        >
          Ask wat about this one
        </InkBox>
      )}
    </div>
  );
}

/** "Open localhost:3000", once a server is up there. */
function OpenPort({ port }: { port: number }) {
  const trigger = useTriggerAction();
  const url = `http://localhost:${port}`;
  return (
    <InkBox
      as="button"
      type="button"
      radius={12}
      weight={PEN}
      className="flex min-h-12 items-center justify-between gap-2 px-4 py-2.5 text-left text-body font-semibold transition-transform duration-100 active:translate-y-px"
      title={url}
      onClick={() => trigger(`Open localhost:${port}`, undefined, { type: "open_url", params: { url } })}
      data-wat-act=""
    >
      Open localhost:{port}
    </InkBox>
  );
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
  component: ({ props, renderNode, bindSource }) => {
    const streaming = useIsStreaming();
    const title = str(props.title);
    const cause = str(props.cause);
    const mark = str(props.mark).toLowerCase();
    const allEvidence = strs(props.evidence);
    // One line is enough: the one with the circled word. While the mark is still to come (it is
    // the next argument), no line is shown yet, so the card doesn't show one line and swap it.
    const markToCome = streaming && props.mark === undefined && props.facts === undefined && props.actions === undefined;
    const evidence = markToCome ? [] : (mark ? allEvidence.filter((l) => l.toLowerCase().includes(mark)) : allEvidence).slice(0, 1);
    const facts = nodes(props.facts);
    const actions = nodes(props.actions, "ActionButton");
    const pictured = facts.some((f) => f.typeName === "PortOwner");
    // The PortOwner arrives a few statements after the evidence. When the failure is plainly a
    // port in use, the cause sentence it replaces is held back meanwhile, so it doesn't show for
    // a moment and then vanish.
    const portToCome = streaming && !pictured && PORT.test(`${title}\n${allEvidence.join("\n")}`);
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
    // Not before the circled line is up either, so the line doesn't push the picture down.
    const settled = !streaming || !!named || (allEvidence.length > 0 && kind !== "other" && !markToCome);
    // A card with no output to show and nothing that names a failure (what a process is, opened from
    // a pid) has no failure to draw.
    const failed = allEvidence.length > 0 || !!str(props.mark) || !!named || kind !== "other";
    const scene = !pictured && !!title && settled && failed ? sceneData(kind, allEvidence, str(props.mark), `${title}\n${cause}`, facts) : null;
    // A Fact whose value hasn't arrived (its Query answers after the stream) says nothing yet; it
    // is listed once it has a value, and only if the picture didn't take it.
    const listed = (scene ? facts.filter((f) => !scene.used.has(f)) : facts).filter((f) => f.typeName !== "Fact" || factText(f).trim() !== "");
    // Once a fix has worked the problem statement is history: say what is true now and
    // put the other fixes away.
    // Decided by how the whole chain went (kill, then rerun), not just the first mutation.
    const [outcome, setOutcome] = useState<Outcome | null>(null);
    // A push that comes after catching up with origin (pull, then push) is its own step, with its own
    // question: it waits until the pull before it has worked, and only then is offered.
    const judge = useContext(ActionTools);
    const runsTool = (a: Node, t: string) => stepTools(a.props.action, judge?.tool).includes(t);
    const followUps = actions.filter((a, i) => i > 0 && runsTool(a, "git_push") && actions.slice(0, i).some((b) => runsTool(b, "git_pull_rebase")));
    const fixes = actions.filter((a) => !followUps.includes(a));
    const followUpLabels = followUps.map((a) => str(a.props.label)).join("\n");
    const report = useMemo(
      () => (o: Outcome) => {
        // A follow-up that fails says why on its own button; the pull it followed still worked.
        if (o.phase === "error" && !o.changed && followUpLabels.split("\n").includes(o.label)) return;
        setOutcome(o);
      },
      [followUpLabels],
    );
    const done = outcome?.phase === "done" ? actions.find((a) => str(a.props.label) === outcome.label) ?? null : null;
    // Only a fix that changed the machine is a fix. Copying it, opening the page on the port, or a
    // rerun that could only go to the clipboard leaves the problem where it was: the card and its
    // fixes stay, and the button itself says what it did ("Copied").
    const acted = done && outcome?.changed && !LOOK.test(str(done.props.command).trim()) ? done : null;
    // A fix whose only change was typing the command back into the terminal is sent, not done: it
    // is a fix once wat sees it work (the port comes up, or it ends with exit 0), and the problem
    // stays the title until then.
    const typedOnly = !!acted && !!outcome?.typedOnly;
    // Your turn: the person typed the fix's command and the hook saw it end well.
    const byHand = acted ? outcome?.byHand ?? null : null;
    // A fix that stopped part way after changing something (the process stopped, then the rerun
    // failed): the problem as first written may no longer be true, and the other fixes were for it.
    // The card says it stopped, and only that fix stays, offering what is left of it.
    const halted = !acted && outcome?.phase === "error" && outcome.changed ? outcome.label : "";
    // The port's picture is the problem's while the same process holds the port. A fix that
    // left it there (rerun on another port) puts the picture away with the problem; a kill
    // keeps it, since the port coming free and the new server arriving are the good news.
    const holder = useRef({ pid: 0, moved: false, name: "" });
    const owner = obj(facts.find((f) => f.typeName === "PortOwner")?.props.owner);
    if (!holder.current.pid && !bool(owner.free) && num(owner.pid)) holder.current = { ...holder.current, pid: num(owner.pid), name: str(owner.project) };
    if (bool(owner.free) || (holder.current.pid && num(owner.pid) && num(owner.pid) !== holder.current.pid)) holder.current.moved = true;
    // The process holding the port right now: a button that stops it names it in its question.
    const livePid = bool(owner.free) ? 0 : num(owner.pid);
    const live = useMemo<Holder | null>(() => (livePid > 0 ? { pid: livePid, command: str(owner.command), project: str(owner.project) } : null), [livePid, str(owner.command), str(owner.project)]); // eslint-disable-line react-hooks/exhaustive-deps
    const quiet = pictured || portToCome;
    // A fix that typed the command back into the terminal (a rerun that went to the clipboard is a
    // note, and only copied it): which port the app should now come up on (the rerun's own PORT,
    // else the port the card is about), and the command, to know its ending when the history has it.
    const lastRerun = useRef<Rerun | null>(null);
    useEffect(
      () =>
        onToolEvent((e) => {
          if (e.tool !== "command_rerun" || !e.ok || e.note) return;
          const env = obj(e.args?.env);
          lastRerun.current = { at: Date.now(), port: Number(str(env.PORT)) || 0, historyId: str(e.args?.historyId), command: e.command ?? "" };
        }),
      [],
    );
    // The note the fix ran, for the field guide's line under it.
    const metNote = useMetByFix();
    const share = useContext(ShareHost);
    const [reran, setReran] = useState<Rerun | null>(null);
    const ownerPort = num(facts.find((f) => f.typeName === "PortOwner")?.props.port) || num(owner.port);
    // Freed outside wat: the port came free with nothing pressed on this card (its server was
    // stopped in another terminal, or quit), read by the port's own Query reading again. The problem
    // as written is no longer true, so the card says what is: the port is free, and the first fix
    // without its stop (the rerun) is what is left to offer. It waits a moment first, so a fix of the
    // card's own (its stop reports when its chain ends) or one typed for Your turn is heard first.
    // (a stop or a rerun from this screen is never "outside": its event comes as the stop ends, before
    // the read that finds the port free; a copy or a look changed nothing)
    const ownChange = useRef(false);
    useEffect(() => onToolEvent((e) => void ((e.tool === "process_kill" || e.tool === "command_rerun") && (ownChange.current = true))), []);
    const pressedNothing = !outcome || (outcome.phase === "done" && !outcome.changed);
    const freeNow = pressedNothing && !ownChange.current && !streaming && holder.current.pid > 0 && bool(owner.free) && ownerPort > 0;
    const [freedSeen, setFreedSeen] = useState(false);
    useEffect(() => {
      if (!freeNow) return;
      const t = setTimeout(() => !ownChange.current && setFreedSeen(true), 1200);
      return () => clearTimeout(t);
    }, [freeNow]);
    // (someone new on the port before anything was pressed: the problem again, with its fixes)
    const freed = freedSeen && (bool(owner.free) || !!acted);
    const firstFix = fixes[0];
    const rest = freed && firstFix && runsTool(firstFix, "process_kill") ? restOf(firstFix.props.action, [{ tool: "process_kill", ok: true, message: "" }], str(firstFix.props.command), judge?.tool) : null;
    useEffect(() => {
      const r = lastRerun.current;
      // (heard during this fix's own run: the button reports right after its last step)
      if (!acted || !r || Date.now() - r.at > 10_000) return setReran(null);
      setReran({ ...r, port: r.port || ownerPort });
    }, [outcome]); // eslint-disable-line react-hooks/exhaustive-deps
    // The card's PortOwner reads that same port: someone new holding it is the app, back up. Until it
    // shows one (its Query may not be read again: a program without a refresh, or the chain read it
    // once, between the stop and the rerun), the port is watched as any rerun's is, so the title
    // moves on from what the button did to what is true now.
    const heldNow = reran && reran.port > 0 && reran.port === ownerPort && holder.current.moved && live && live.pid !== holder.current.pid ? live : undefined;
    const { up, gaveUp, looking } = usePortUp(reran?.port ?? 0, heldNow, reran && reran.port === ownerPort ? holder.current.pid : 0);
    const ending = useRerunEnding(reran);
    const failedAgain = !up && ending && typeof ending === "object" ? ending : null;
    // Each time a typed rerun fails again its buttons start over, so it can be run again once
    // the fix it needed is in (the count only grows: a new failure, a fresh set of buttons).
    const fails = useRef({ n: 0, last: null as Ending | null });
    if (failedAgain && typedOnly && failedAgain !== fails.current.last) fails.current = { n: fails.current.n + 1, last: failedAgain };
    // Fixed: the fix changed the machine and nothing says it failed, or (typed only) wat saw it work.
    const worked = acted && !failedAgain && (!typedOnly || !!up || ending === "ok") ? acted : null;
    // (the duck looks on while a typed rerun runs, and says how it went)
    useEffect(() => {
      if (!typedOnly) return;
      setMood(worked ? "happy" : failedAgain ? "worried" : "look");
    }, [typedOnly, !!worked, !!failedAgain]); // eslint-disable-line react-hooks/exhaustive-deps
    // The picture changes to its fixed state once the problem has been rubbed out above it.
    const [drawnFixed, setDrawnFixed] = useState(false);
    useEffect(() => {
      if (!worked) return setDrawnFixed(false);
      const t = setTimeout(() => setDrawnFixed(true), reducedMotion() ? 0 : 380);
      return () => clearTimeout(t);
    }, [!!worked]); // eslint-disable-line react-hooks/exhaustive-deps
    const stale = !!worked && !holder.current.moved && !/\bkill\b/.test(str(worked.props.command));
    // The line that slides the panel's content once: what is true now that the fix ran.
    const box = useEasedHeight<HTMLDivElement>(`${!!up}${!!failedAgain}`);
    // A typed rerun that wat hasn't seen end keeps the problem as the title, and every fix in reach.
    const waiting = typedOnly && !worked && !failedAgain;
    const doneTitle = freed ? "Rerunning" : str(acted?.props.doneLabel) || "Fixed";
    // (wat says it stopped what held the port only when it did)
    const stopped = !freed && holder.current.moved && holder.current.name && holder.current.name !== up?.project ? holder.current.name : "";
    return (
      <RunOutcome.Provider value={report}>
      <Page data-tone={worked ? "ok" : "bad"}>
        <header ref={box} className="flex flex-col" data-wat-running={worked && up ? reran?.port : undefined}>
          {worked && up && reran ? (
            <>
              <Title key="up" className="flex items-start gap-2 motion-safe:animate-[wat-title-in_200ms_cubic-bezier(0.23,1,0.32,1)_both]">
                <Check className="mt-1 size-6 shrink-0" />
                Running on :{reran.port}
              </Title>
              <Lede className="pt-1.5" role="status" aria-live="polite">
                {stopped ? `Stopped ${stopped}. ` : ""}
                {up.project || "It"} has the port now (pid {up.pid}).
              </Lede>
            </>
          ) : worked ? (
            <>
              <Title key="done" className="flex items-start gap-2 motion-safe:animate-[wat-title-in_200ms_cubic-bezier(0.23,1,0.32,1)_both]">
                <Check className="mt-1 size-6 shrink-0" />
                {typedOnly ? "It ran without errors" : byHand?.rest ? "Typed by hand" : doneTitle}
              </Title>
              {(outcome?.told || outcome?.note) && (
                <Unfold>
                  <Lede className="pt-1.5 motion-safe:animate-[wat-title-in_200ms_cubic-bezier(0.23,1,0.32,1)_120ms_both]" data-wat-told={outcome.told ? "" : undefined}>
                    {outcome.told || outcome.note}
                  </Lede>
                </Unfold>
              )}
              {byHand ? (
                <Unfold>
                  <Lede className="pt-1.5 motion-safe:animate-[wat-title-in_200ms_cubic-bezier(0.23,1,0.32,1)_120ms_both]" data-wat-byhand="">
                    You typed it in your terminal, and it ended with exit 0.
                    {byHand.rest && (
                      <>
                        {" "}Next there: <code className="font-mono text-label text-foreground">{byHand.rest}</code>
                      </>
                    )}
                  </Lede>
                </Unfold>
              ) : typedOnly ? (
                <Lede className="pt-1.5">Typed into your terminal, and it ended with exit 0.</Lede>
              ) : reran ? (
                <Unfold>
                  <RerunLine port={reran.port} ending={ending} looking={looking} gaveUp={gaveUp} />
                </Unfold>
              ) : null}
            </>
          ) : failedAgain ? (
            <>
              <Title key="again">Still failing</Title>
              <StillFailing line={failedAgain.line} exit={failedAgain.exit} primary={!typedOnly} />
            </>
          ) : halted ? (
            <Title key="halted">It stopped part way</Title>
          ) : freed ? (
            <Title key="freed" className="motion-safe:animate-[wat-title-in_200ms_cubic-bezier(0.23,1,0.32,1)_both]" data-wat-freed="">
              Port {ownerPort} is free now
            </Title>
          ) : (
            <Title key="problem" {...(title ? bindSource?.("title") : undefined)}>{title || <Skeleton w="60%" h={22} />}</Title>
          )}
          {/* What the fix did, said once from a region that was there before it (the title stays a
              heading; the button that said it folds away with the problem). */}
          <p role="status" className="sr-only">{worked ? (typedOnly ? "It ran without errors" : byHand?.rest ? "Typed by hand" : doneTitle) : failedAgain ? "Still failing" : ""}</p>
          {freed && !worked ? (
            <Lede className="pt-1.5 motion-safe:animate-[wat-title-in_200ms_cubic-bezier(0.23,1,0.32,1)_120ms_both]" role="status" aria-live="polite">
              {holder.current.name || `Process ${holder.current.pid}`} stopped, and not from here. Nothing is listening on port {ownerPort} now.
            </Lede>
          ) : cause && !quiet ? (
            <Fold gone={!!worked || !!halted || !!failedAgain}>
              <Lede className="pt-1.5" {...bindSource?.("cause")}>{cause}</Lede>
            </Fold>
          ) : streaming && !quiet ? (
            <Skeleton w="90%" className="mt-2.5" />
          ) : null}
          {evidence.length > 0 && (
            <Fold gone={!!worked || !!halted || !!failedAgain}>
              <pre className="pt-4 font-mono text-note leading-[22px] whitespace-pre-wrap text-balance [overflow-wrap:anywhere] text-muted-foreground" aria-label="Relevant output" {...bindSource?.("evidence")}>
                {evidence.map((line, i) => (
                  <span key={i}>
                    <Highlighted line={tidy(line)} mark={tidy(str(props.mark))} />
                    {"\n"}
                  </span>
                ))}
              </pre>
            </Fold>
          )}
        </header>
        {scene && (
          <div className="-mx-1" data-scene={scene.kind}>
            <ScenePace kind={scene.kind}>
              <FailureScene d={scene} fixed={drawnFixed || scene.resolved} />
            </ScenePace>
          </div>
        )}
        {listed.length > 0 && (
          <div className="flex flex-col gap-2">
            {listed.map((f, i) =>
              f.typeName === "PortOwner" ? (
                <Fold key={f.statementId ?? i} gone={stale}>
                  {renderNode(f)}
                </Fold>
              ) : (
                <Fragment key={f.statementId ?? i}>{renderNode(f)}</Fragment>
              ),
            )}
          </div>
        )}
        {worked && up && reran && (
          // Under the picture, where the fixes were: the header keeps its height, so the picture
          // doesn't move when the server comes up.
          <Unfold>
            <div className="flex flex-col" data-wat-open-port="">
              <OpenPort port={reran.port} />
            </div>
          </Unfold>
        )}
        {worked && followUps.length > 0 && (runsTool(worked, "git_pull_rebase") || followUps.includes(worked)) && (
          // Caught up: now the push, asked on its own (it leaves the machine). Once it has gone, the
          // title says so and the button folds away.
          <Unfold>
            <Fold gone={followUps.includes(worked)}>
              <div className="flex flex-col gap-3" data-wat-next="">
                {followUps.map((a, i) => (
                  <LeadAction.Provider key={a.statementId ?? i} value={i === 0}>
                    {renderNode(a)}
                  </LeadAction.Provider>
                ))}
              </div>
            </Fold>
          </Unfold>
        )}
        {fixes.length > 0 ? (
          // A rerun that failed again leaves the fixes for the same problem in reach (a typed rerun
          // changed nothing else); after a change that ran, the problem they were for is gone.
          <Fold gone={!!worked || (!!failedAgain && !typedOnly) || freed}>
            <PortHolder.Provider value={live}>
              <div className="flex flex-col gap-3">
                {fixes.map((a, i) =>
                  halted && str(a.props.label) !== halted ? null : (
                    // The first fix is the primary one; it is drawn that way before its kind has streamed in.
                    <LeadAction.Provider key={`${a.statementId ?? i}.${fails.current.n}`} value={i === 0}>
                      <PracticeSlot.Provider value={i === 0 && !halted}>{renderNode(a)}</PracticeSlot.Provider>
                    </LeadAction.Provider>
                  ),
                )}
              </div>
              {waiting && reran && <RerunLine port={reran.port} ending={ending} looking={looking} gaveUp={gaveUp} />}
            </PortHolder.Provider>
          </Fold>
        ) : streaming ? (
          <InkPlaceholder className="h-12 w-full" />
        ) : null}
        {freed && rest && firstFix && (
          // What is left of the first fix now that its stop is moot: as its own button, under the
          // same rules (a click runs it). It reports as that fix, so the card follows the rerun.
          <Fold gone={!!worked}>
            <div data-wat-rest="" data-wat-freed-rest="">
              <RunButton label={rest.label} command={rest.command} action={rest.action} kind="primary" primaryKey reportAs={str(firstFix.props.label)} doneLabel="Rerunning" />
            </div>
          </Fold>
        )}
        {worked && byHand ? (
          <AfterFix key={`${byHand.id}.hand`} id={byHand.id} typed={byHand.ran} />
        ) : (
          worked && !typedOnly && metNote && <AfterFix key={`${metNote}.${outcome?.label ?? ""}`} id={metNote} />
        )}
        {worked && share && (
          // A picture of this fix to keep or send: the host builds it (secrets out, home as ~), shows it, and saves only on a click there.
          // The card names the pid this fix stopped: the button's live command follows the port, which
          // reads free after the stop ("kill 0") and then names whoever holds it now (the new server).
          <p className="-mt-1 text-label leading-5">
            <button
              type="button"
              className="text-muted-foreground underline decoration-ink-soft/60 underline-offset-4 hover:text-foreground"
              onClick={() => share({ kind: byHand ? "typed" : "fixed", problem: title, error: evidence[0] ? tidy(evidence[0]) : "", fixed: typedOnly ? "It ran without errors" : byHand ? "Typed by hand, exit 0" : outcome?.told || doneTitle, command: byHand?.ran || (freed && rest?.command) || shareCommand(str(worked.props.command), outcome?.stopped || holder.current.pid) })}
              data-wat-share-open=""
            >
              share card
            </button>
          </p>
        )}
      </Page>
      </RunOutcome.Provider>
    );
  },
});
