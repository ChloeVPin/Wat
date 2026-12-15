/**
 * A repo's history, drawn: commits as inked dots down the page, newest at the top, lines to their
 * parents, and the names on them (main, origin/main, a wat backup) as little tags on the right.
 * What only origin has is in pencil grey; what is only on this machine is a hollow dot.
 *
 * Shown a preview (gitgraph.ts's simulate), the same drawing becomes what the command would leave:
 * commits it makes are pencilled in, commits it loses are struck through in red where they were,
 * names glide to the commit they would point at. When git's real answer comes back (the graph is
 * read again after the click), the pencil settles into ink: the commit git made takes the place of
 * the one pencilled in, and what was struck through leaves the page.
 *
 * Every position is worked out from the graph, not measured, so a change of state is a CSS
 * transition from one position to the next. Reduced motion and the gallery's frozen renders show
 * each state at once.
 */
import { memo, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isNew, layout, reachable, rowsFor, type Fate, type Graph, type GraphCommit, type GraphRef, type GraphWork, type Preview } from "@wat/tools/gitgraph";
import { timeAgo } from "@wat/tools/format";
import { cn } from "../cn";
import { draw, INK, RED, seedOf, Sketch, SOFT, Strike, type Drawable, FINE, PEN, MARKER, STEADY, LOOSE } from "../ink/ink";
import { arr, bool, num, obj, str } from "../util";
import { still } from "./CommitUndo";
import type { GitAsk, GitPreviewSink } from "./gitPreview";

/* ---- What a button would do ------------------------------------------------------------------ */

type Held = { ask: GitAsk; from: string; on: Graph | null };
/**
 * The preview a screen shows: the button pressed until git's answer is in, else the one pointed
 * at. Each is kept with the graph it was asked on and shown only on that graph: once the graph is
 * read again (git's answer to the press) it is over, in that same render, so a preview is never
 * worked out again on the graph it already describes ("go back one more commit").
 */
export function useGitAsks(graph: Graph | null) {
  const cur = useRef(graph);
  cur.current = graph;
  const [hover, setHover] = useState<Held | null>(null);
  const [pressed, setPressed] = useState<Held | null>(null);
  const sink = useMemo<GitPreviewSink>(
    () => ({
      hover: (ask, from) => setHover((h) => (ask ? { ask, from, on: cur.current } : h?.from === from ? null : h)),
      press: (ask, from) => setPressed({ ask, from, on: cur.current }),
      fail: (from) => setPressed((p) => (p?.from === from ? null : p)),
    }),
    [],
  );
  const live = (h: Held | null) => (h && h.on === graph ? h : null);
  const shown = live(pressed) ?? live(hover);
  return { sink, ask: shown?.ask ?? null, pressed: !!live(pressed) };
}

/**
 * The parsed graph, the same object for as long as what it says is the same: a Query answer
 * read again with nothing changed is not a new graph (it would end a press, and redraw).
 */
export function useGraph(v: unknown): Graph | null {
  const g = readGraph(v);
  const key = g ? JSON.stringify([g.head, g.branch, g.upstream, g.ahead, g.behind, g.refs, g.commits.map((c) => [c.sha, c.onRemote, c.subject]), g.work, g.operation, g.more, g.stashes]) : "";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => g, [key]);
}

/* ---- Reading the git_graph answer ------------------------------------------------------------ */

const KINDS = ["branch", "remote", "tag", "backup"] as const;
/** A git_graph result as the drawing needs it, or null when it isn't one (the Query's default, a failure). */
export function readGraph(v: unknown): Graph | null {
  const o = obj(v);
  const commits = arr(o.commits)
    .map((c): GraphCommit => {
      const x = obj(c);
      return {
        sha: str(x.sha), short: str(x.short) || str(x.sha).slice(0, 7), subject: str(x.subject), author: str(x.author), at: str(x.at),
        parents: arr(x.parents).filter((p): p is string => typeof p === "string"), onRemote: bool(x.onRemote), mine: x.mine === undefined ? true : bool(x.mine), files: num(x.files),
      };
    })
    .filter((c) => c.sha);
  if (!str(o.repo) && !commits.length) return null;
  const w = obj(o.work);
  return {
    repo: str(o.repo), repoName: str(o.repoName), branch: str(o.branch), head: str(o.head) || commits[0]?.sha || "", upstream: str(o.upstream),
    ahead: num(o.ahead), behind: num(o.behind), commits,
    refs: arr(o.refs)
      .map((r) => {
        const x = obj(r);
        const kind = KINDS.find((k) => k === x.kind);
        return kind && str(x.sha) ? { name: str(x.name), kind, sha: str(x.sha), ...(str(x.at) ? { at: str(x.at) } : {}), ...(str(x.upstream) ? { upstream: str(x.upstream) } : {}) } : null;
      })
      .filter((r): r is GraphRef => !!r),
    more: bool(o.more),
    work: { staged: num(w.staged), unstaged: num(w.unstaged), untracked: num(w.untracked), changed: num(w.changed), files: arr(w.files).filter((f): f is string => typeof f === "string") },
    stashes: num(o.stashes), operation: str(o.operation), fetchedAt: str(o.fetchedAt),
  };
}

/* ---- The scene: what is drawn where ---------------------------------------------------------- */

const ROW = 42;
const LANE = 17;
const PAD = 10;
const DOT = 12;
/** The time a glide from one state to the next takes; lines are inked once the dots have arrived. */
const GLIDE_MS = 420;

type Tone = "head" | "other" | "new" | "dropped" | "replaced";
type Row = { key: string; c: GraphCommit; row: number; col: number; tone: Tone; head: boolean };
type Tag = { key: string; ref: GraphRef; row: number; slot: number; current: boolean; moved: boolean };
type Line = { key: string; pts: [number, number][]; tone: Tone; off: boolean };
type WorkLine = { text: string; lost: boolean; from: string[] };
type Scene = { rows: Row[]; tags: Tag[]; lines: Line[]; lanes: number; height: number; work: WorkLine | null; more: boolean };

/**
 * Children before parents, as topo order needs, and otherwise in the order the graph had them:
 * a commit a command makes goes in as soon as it can (it is the newest), and one it loses stays
 * where it was.
 */
function inOrder(commits: GraphCommit[], before: GraphCommit[]): GraphCommit[] {
  const at = new Map(before.map((c, i) => [c.sha, i]));
  const by = new Map(commits.map((c) => [c.sha, c]));
  const kids = new Map<string, number>();
  for (const c of commits) for (const p of c.parents) if (by.has(p)) kids.set(p, (kids.get(p) ?? 0) + 1);
  const prio = (c: GraphCommit) => at.get(c.sha) ?? -1e6 + commits.indexOf(c);
  const ready = commits.filter((c) => !kids.get(c.sha));
  const out: GraphCommit[] = [];
  while (ready.length) {
    ready.sort((a, b) => prio(a) - prio(b));
    const c = ready.shift()!;
    out.push(c);
    for (const p of c.parents) {
      if (!by.has(p)) continue;
      const left = kids.get(p)! - 1;
      kids.set(p, left);
      if (!left) ready.push(by.get(p)!);
    }
  }
  return out;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function workLine(w: GraphWork, lost: number): WorkLine | null {
  const parts: string[] = [];
  if (w.changed) parts.push(`${plural(w.changed, "file")} changed`);
  if (w.untracked) parts.push(`${w.untracked} untracked`);
  if (!parts.length && !w.from?.length && !lost) return null;
  return { text: parts.join(", ") || "Nothing uncommitted", lost: lost > 0, from: w.from ?? [] };
}

const x = (col: number) => PAD + col * LANE + LANE / 2;
/** Tag widths come from their names: the font is monospaced (11.5px Geist Mono ≈ 6.9px a letter). */
const tagW = (name: string) => Math.min(150, Math.ceil(Math.min(name.length, 20) * 6.9 + 14));

function sceneOf(g: Graph, p: Preview | null, keyOf: (sha: string) => string, focus = false): Scene {
  const after = p?.ok ? p.after : g;
  const fates: Record<string, Fate> = p?.ok ? p.fates : {};
  // what leaves stays drawn where it was, struck through
  const gone = p?.ok ? g.commits.filter((c) => !after.commits.some((a) => a.sha === c.sha)) : [];
  let all = inOrder([...after.commits, ...gone], g.commits);
  // Focused on a change: only down to where it meets the rest of the history, and a row more.
  let cut = false;
  if (focus && p?.ok) {
    const matters = [...Object.keys(fates), g.head, after.head, ...p.moves.flatMap((m) => [m.from ?? "", m.to ?? ""])];
    const keep = rowsFor(all, matters);
    if (keep !== null) [all, cut] = [all.slice(0, keep), true];
  }
  const work = workLine(after.work, p?.ok ? p.lostWork : 0);
  const top = work ? 1 : 0;
  const l = layout(all, after.head);
  const onHead = reachable({ commits: all.filter((c) => !gone.includes(c)) }, [after.head]);
  const toneOf = (c: GraphCommit): Tone => (fates[c.sha] === "dropped" || (gone.includes(c) && fates[c.sha] !== "replaced") ? "dropped" : fates[c.sha] === "replaced" && gone.includes(c) ? "replaced" : isNew(c.sha) ? "new" : onHead.has(c.sha) ? "head" : "other");
  const rows: Row[] = all.map((c, i) => ({ key: keyOf(c.sha), c, row: i + top, col: l.rows[i]!.col, tone: toneOf(c), head: c.sha === after.head }));
  const rowOf = new Map(all.map((c, i) => [c.sha, i + top]));
  const yOf = (r: number) => r * ROW + ROW / 2;
  const more = after.more || g.more || cut;
  const height = (all.length + top) * ROW + (more ? 22 : 6);
  const lines: Line[] = l.edges.map((e) => {
    const child = rows[e.from]!;
    const fy = yOf(e.from + top);
    const ty = e.to === null ? height : yOf(e.to + top);
    const pts: [number, number][] = [[x(e.fromCol), fy]];
    if (e.lane !== e.fromCol) pts.push([x(e.lane), fy + ROW * 0.55]);
    if (e.to !== null && e.toCol !== e.lane) pts.push([x(e.lane), ty - ROW * 0.55], [x(e.toCol), ty]);
    else pts.push([x(e.lane), ty]);
    const parentTone = e.to === null ? child.tone : rows[e.to]!.tone;
    const tone: Tone = child.tone === "dropped" || child.tone === "replaced" || child.tone === "new" ? child.tone : parentTone === "dropped" ? "dropped" : child.tone;
    return { key: `${child.key}>${e.to === null ? "…" : rows[e.to]!.key}`, pts, tone, off: e.to === null };
  });
  // the names, right to left on their commit's row; the one you're on first
  const was = new Map(g.refs.map((r) => [`${r.kind}|${r.name}`, r.sha]));
  const tags: Tag[] = [];
  const slots = new Map<number, number>();
  const order = (r: GraphRef) => (r.kind === "branch" && r.name === after.branch ? 0 : r.kind === "branch" ? 1 : r.kind === "remote" ? 2 : r.kind === "tag" ? 3 : 4);
  const shown = [...after.refs].sort((a, b) => order(a) - order(b));
  if (!after.branch && after.head) shown.unshift({ name: "HEAD", kind: "branch", sha: after.head });
  for (const ref of shown) {
    const row = rowOf.get(ref.sha);
    if (row === undefined) continue;
    const slot = slots.get(row) ?? 0;
    slots.set(row, slot + tagW(ref.name) + 5);
    tags.push({ key: `${ref.kind}|${ref.name}`, ref, row, slot, current: ref.kind === "branch" && (ref.name === after.branch || ref.name === "HEAD"), moved: !!p?.ok && was.get(`${ref.kind}|${ref.name}`) !== ref.sha });
  }
  return { rows, tags, lines, lanes: l.lanes, height, work, more };
}

/* ---- Drawing ----------------------------------------------------------------------------------- */

const STROKE: Record<Tone, string> = { head: INK, other: SOFT, new: SOFT, dropped: RED, replaced: SOFT };

/** A commit's dot: filled when origin has it, hollow when only this machine does, dashed while pencilled in. */
const Dot = memo(function Dot({ c, tone, head, appear }: { c: GraphCommit; tone: Tone; head: boolean; appear: number | null }) {
  const shapes = useMemo(() => {
    const seed = seedOf(`dot|${c.subject}|${c.sha.slice(0, 7)}`);
    const out: Drawable[] = [
      draw.circle(0, 0, DOT, {
        seed, roughness: STEADY, stroke: STROKE[tone], strokeWidth: tone === "new" ? FINE : PEN,
        fill: c.onRemote && tone !== "new" ? STROKE[tone] : "var(--paper)", fillStyle: "solid", strokeLineDash: tone === "new" ? [3, 3] : undefined,
      }),
    ];
    if (head) out.push(draw.circle(0, 0, DOT + 9, { seed: seed + 1, roughness: LOOSE, stroke: tone === "new" ? SOFT : INK, strokeWidth: FINE, strokeLineDash: tone === "new" ? [3, 3] : undefined }));
    return out;
  }, [c.subject, c.sha, c.onRemote, tone, head]);
  return <Sketch shapes={shapes} animate={appear !== null} delay={appear ?? 0} stagger={90} />;
});

function Lines({ lines, animate, delay }: { lines: Line[]; animate: boolean; delay: number }) {
  const shapes = useMemo(
    () =>
      lines.map((l) => {
        const d = l.pts.length === 2 ? `M${l.pts[0]![0]} ${l.pts[0]![1]}L${l.pts[1]![0]} ${l.pts[1]![1]}` : smooth(l.pts);
        return draw.path(d, {
          seed: seedOf(l.key), roughness: STEADY, bowing: 0.6, stroke: STROKE[l.tone], strokeWidth: l.tone === "head" ? MARKER : PEN, disableMultiStroke: true,
          strokeLineDash: l.tone === "new" ? [4, 4] : l.tone === "dropped" ? [6, 4] : l.off ? [2, 5] : undefined,
        });
      }),
    [lines],
  );
  return <Sketch shapes={shapes} animate={animate} delay={delay} stagger={18} />;
}

/** A line through its points with each bend rounded (a quarter of a row either side). */
function smooth(pts: [number, number][]): string {
  let d = `M${pts[0]![0]} ${pts[0]![1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1]!;
    const [bx, by] = pts[i]!;
    if (ax === bx) d += `L${bx} ${by}`;
    else {
      const my = (ay + by) / 2;
      d += `C${ax} ${my} ${bx} ${my} ${bx} ${by}`;
    }
  }
  return d;
}

function TagChip({ t, moving }: { t: Tag; moving: boolean }) {
  const { ref } = t;
  const look =
    t.current ? "border-ink bg-[var(--hl-wash)] font-semibold text-foreground"
    : ref.kind === "remote" ? "border-dashed border-ink-soft text-muted-foreground"
    : ref.kind === "backup" ? "border-ink-soft text-muted-foreground italic"
    : ref.kind === "tag" ? "border-ink-soft text-foreground/80"
    : "border-ink/70 text-foreground/85";
  return (
    <span
      className={cn("absolute top-0 right-0 block truncate rounded-[5px] border-[1.3px] px-1.5 font-mono text-note leading-[19px] whitespace-nowrap", look, t.moved && "outline-2 outline-offset-1 outline-[var(--hl)]")}
      style={{ maxWidth: tagW(ref.name), transform: `translate(${-t.slot}px, ${t.row * ROW + (ROW - 21) / 2 - 7}px)`, transition: moving ? `transform ${GLIDE_MS}ms cubic-bezier(0.23, 1, 0.32, 1)` : undefined }}
      data-graph-ref={`${ref.kind}:${ref.name}`}
    >
      {ref.name}
    </span>
  );
}

const when = (iso: string) => (iso ? timeAgo(iso) : "");

/**
 * The drawing. `preview`: what a command would leave (nothing for the graph as it is). `label`
 * names it for screen readers ("History of main in api, newest first").
 */
export function GitDrawing({ graph, preview, label, className, focus = false }: { graph: Graph; preview?: Preview | null; label?: string; className?: string; /** draw only the part a preview changes */ focus?: boolean }) {
  // A commit git made in answer to a press takes over the key of the one pencilled in for it, so
  // it is the same drawing that settles into ink, not a new one.
  const alias = useRef(new Map<string, string>());
  const lastShown = useRef<{ g: Graph; p: Preview | null } | null>(null);
  const prev = lastShown.current;
  if (prev && prev.g !== graph && prev.p?.ok) {
    const fresh = graph.commits.filter((c) => !prev.g.commits.some((b) => b.sha === c.sha) && !alias.current.has(c.sha));
    for (const c of prev.p.after.commits.filter((a) => isNew(a.sha))) {
      const hit = fresh.find((f) => f.subject === c.subject && !alias.current.has(f.sha));
      if (hit) alias.current.set(hit.sha, c.sha);
    }
  }
  const shownPreview = preview?.ok ? preview : null;
  const scene = useMemo(() => sceneOf(graph, shownPreview, (s) => alias.current.get(s) ?? s, focus), [graph, shownPreview, focus]);
  useLayoutEffect(() => {
    lastShown.current = { g: graph, p: shownPreview };
  });

  // What just left the page (struck through in a preview, then gone in git's answer): kept a moment, fading.
  const [ghosts, setGhosts] = useState<{ n: number; rows: Row[]; tags: Tag[] }[]>([]);
  const lastScene = useRef<Scene | null>(null);
  const n = useRef(0);
  const [inked, setInked] = useState(0);
  useLayoutEffect(() => {
    const was = lastScene.current;
    lastScene.current = scene;
    if (!was || was === scene) return;
    setInked((k) => k + 1);
    if (still()) return;
    const keys = new Set(scene.rows.map((r) => r.key));
    const rows = was.rows.filter((r) => !keys.has(r.key));
    if (rows.length) setGhosts((gs) => [...gs.slice(-2), { n: ++n.current, rows, tags: [] }]);
  }, [scene]);
  const moving = !still();
  const textX = PAD + scene.lanes * LANE + 8;
  // Dots new to the page are drawn on, top to bottom: all of them the first time, then only the
  // ones a change brings (a pencilled-in commit, once the others have glided over to make room).
  const seen = useRef<Set<string> | null>(null);
  const firstDraw = seen.current === null;
  const appearAt = (r: Row): number | null => (!moving || seen.current?.has(r.key) ? null : firstDraw ? r.row * 45 : GLIDE_MS - 60);
  useLayoutEffect(() => {
    seen.current = new Set(scene.rows.map((r) => r.key));
  }, [scene]);

  return (
    <div className={cn("relative", className)} style={{ height: scene.height, transition: moving ? `height ${GLIDE_MS}ms cubic-bezier(0.23, 1, 0.32, 1)` : undefined }} data-graph="">
      <svg className="pointer-events-none absolute inset-0 size-full overflow-visible" aria-hidden="true">
        {/* the lines: inked again once the dots have glided to where they go */}
        <g key={inked}>
          <Lines lines={scene.lines} animate={moving} delay={inked ? GLIDE_MS - 120 : 160} />
        </g>
        {scene.rows.map((r) => (
          <g key={r.key} style={{ transform: `translate(${x(r.col)}px, ${r.row * ROW + ROW / 2}px)`, transition: moving ? `transform ${GLIDE_MS}ms cubic-bezier(0.23, 1, 0.32, 1)` : undefined }}>
            <Dot c={r.c} tone={r.tone} head={r.head} appear={appearAt(r)} />
          </g>
        ))}
        {ghosts.flatMap((gh) =>
          gh.rows.map((r) => (
            <g key={`ghost${gh.n}${r.key}`} style={{ transform: `translate(${x(r.col)}px, ${r.row * ROW + ROW / 2}px)`, animation: "wat-fade-out 380ms cubic-bezier(0.23, 1, 0.32, 1) forwards" }}>
              <Dot c={r.c} tone={r.tone} head={false} appear={null} />
            </g>
          )),
        )}
      </svg>
      {scene.work && (
        <div className="absolute inset-x-0 top-0 flex items-center gap-2 text-label" style={{ height: ROW, paddingLeft: PAD - 2 }} data-graph-work="">
          <span className={cn("rounded-md border-[1.3px] border-dashed px-2 leading-6", scene.work.lost ? "border-pen text-pen" : "border-ink-soft text-muted-foreground")}>
            {scene.work.lost ? <Strike>{scene.work.text}</Strike> : scene.work.text}
            {scene.work.from.length > 0 && <span className="text-foreground"> + {scene.work.from.length === 1 ? `the changes in “${cut(scene.work.from[0]!, 26)}”` : `the changes in ${scene.work.from.length} commits`}</span>}
          </span>
          <span className="sr-only">{scene.work.lost ? ", thrown away" : ", not committed"}</span>
        </div>
      )}
      <ol className="absolute inset-0 m-0 list-none p-0" aria-label={label ?? "History, newest first"}>
        {scene.rows.map((r) => (
          <li
            key={r.key}
            className="absolute inset-x-0 top-0 flex flex-col justify-center"
            style={{ height: ROW, transform: `translate(${textX}px, ${r.row * ROW}px)`, width: `calc(100% - ${textX}px)`, transition: moving ? `transform ${GLIDE_MS}ms cubic-bezier(0.23, 1, 0.32, 1)` : undefined }}
            data-graph-row={r.tone}
          >
            <RowText r={r} room={rowRoom(scene.tags, r.row)} names={scene.tags.filter((t) => t.row === r.row).map((t) => t.ref.name)} />
          </li>
        ))}
        {ghosts.flatMap((gh) =>
          gh.rows.map((r) => (
            <li key={`ghost${gh.n}${r.key}`} aria-hidden="true" className="absolute inset-x-0 top-0 flex flex-col justify-center" style={{ height: ROW, transform: `translate(${textX}px, ${r.row * ROW}px)`, width: `calc(100% - ${textX}px)`, animation: "wat-fade-out 380ms cubic-bezier(0.23, 1, 0.32, 1) forwards" }} onAnimationEnd={(e) => e.target === e.currentTarget && setGhosts((all) => all.filter((x) => x.n !== gh.n))}>
              <RowText r={r} room={0} names={[]} />
            </li>
          )),
        )}
      </ol>
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        {scene.tags.map((t) => (
          <TagChip key={t.key} t={t} moving={moving} />
        ))}
      </div>
      {scene.more && (
        <p className="absolute bottom-0 text-note text-muted-foreground" style={{ left: textX }} aria-hidden="true">
          older commits
        </p>
      )}
    </div>
  );
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const rowRoom = (tags: Tag[], row: number) => tags.filter((t) => t.row === row).reduce((w, t) => Math.max(w, t.slot + tagW(t.ref.name) + 5), 0);

function RowText({ r, room, names }: { r: Row; room: number; names: string[] }) {
  const { c, tone } = r;
  const struck = tone === "dropped" || tone === "replaced";
  const subject: ReactNode = struck ? <Strike color={tone === "dropped" ? RED : SOFT}>{c.subject}</Strike> : c.subject;
  const meta = [tone === "new" ? "new commit" : c.short, isNew(c.sha) ? "" : when(c.at), c.mine ? "" : c.author.split(" ")[0]].filter(Boolean).join(" · ");
  const says = tone === "dropped" ? "would be lost" : tone === "replaced" ? "would be replaced" : tone === "new" ? "would be made" : c.onRemote ? "on origin" : "only on this machine";
  return (
    <>
      <span className={cn("truncate text-label leading-5 font-semibold", tone === "other" || tone === "replaced" ? "text-muted-foreground" : tone === "dropped" ? "text-pen" : tone === "new" ? "text-foreground/75 italic" : "text-foreground")} style={{ marginRight: room }}>
        {subject}
      </span>
      <span className="truncate font-mono text-note leading-4 text-muted-foreground" style={{ marginRight: room }}>
        {meta}
        <span className="sr-only">, {says}{r.head ? ", where you are" : ""}{names.length ? `, ${names.join(", ")}` : ""}</span>
      </span>
    </>
  );
}
