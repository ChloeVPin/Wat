import { useId, useMemo, useState } from "react";
import { action, defineComponent, reactive, useStateField } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { cn } from "../cn";
import { runsLede, runsTitle } from "@wat/tools/autoruns";
import { formatBytes } from "@wat/tools/format";
import { arr, bool, mutation, num, obj, str, strs } from "../util";
import { draw, InkBox, INK, RED, seedOf, Sketch, SOFT, Underline, MARKER, FINE, PEN, LOOSE } from "../ink/ink";
import { Duck } from "../ink/art";
import { Lede, Page, ReadFailed, Row, RunButton, Skeleton, Title, useExiting, useReadFailure, useSettled } from "./shared";

const wait = () => new Promise((r) => setTimeout(r, 0));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

type Script = { path: string; bytes: number; lines: number; head: string[]; packed: boolean; does: Array<{ does: string; line: number; seen: string }> };
type Added = { commit: string; author: string; date: string; subject: string; how: "line" | "file" };
export type RunItem = {
  id: string; who: string; trigger: string; when: string; asks: string; file: string; at: string; command: string; also: string;
  off: "entry" | "file" | "none"; pinned: boolean | null; pkg: string; script: Script | null; added: Added | null; tracked: boolean;
};

/** The folder_autoruns result, read defensively (a screen gets it half-written while it streams). */
export function readRuns(v: unknown): { path: string; top: string; repo: boolean; items: RunItem[]; checked: string[] } {
  const o = obj(v);
  const items = arr(o.items).map(obj).filter((x) => /^[0-9a-f]{16}$/.test(str(x.id)) && str(x.file)).map((x): RunItem => {
    const s = obj(x.script);
    const a = obj(x.added);
    const off = str(x.off);
    return {
      id: str(x.id), who: str(x.who) || "Something", trigger: str(x.trigger), when: str(x.when), asks: str(x.asks), file: str(x.file), at: str(x.at), command: str(x.command), also: str(x.also),
      off: off === "entry" || off === "file" ? off : "none",
      pinned: typeof x.pinned === "boolean" ? x.pinned : null, pkg: str(x.pkg),
      script: str(s.path) ? {
        path: str(s.path), bytes: num(s.bytes), lines: num(s.lines), head: strs(s.head), packed: bool(s.packed),
        does: arr(s.does).map(obj).filter((d) => str(d.does)).map((d) => ({ does: str(d.does), line: num(d.line), seen: str(d.seen) })),
      } : null,
      added: str(a.commit) ? { commit: str(a.commit), author: str(a.author), date: str(a.date), subject: str(a.subject), how: str(a.how) === "file" ? "file" : "line" } : null,
      tracked: bool(x.tracked),
    };
  });
  return { path: str(o.path), top: str(o.top), repo: bool(o.repo), items, checked: strs(o.checked) };
}

/** The groups the page is in, each with its heading: what starts on its own first. */
const GROUPS: Array<{ id: string; title: string; triggers: string[] }> = [
  { id: "start", title: "As soon as it opens", triggers: ["agent-start", "folder-open", "plugin"] },
  { id: "told", title: "What it tells your agents", triggers: ["instruction", "hidden"] },
  { id: "work", title: "While you work", triggers: ["agent-hook", "agent-helper", "mcp", "approval"] },
  { id: "later", title: "When you install, commit or build", triggers: ["install", "git-hook", "container", "direnv"] },
];
const groupOf = (t: string) => GROUPS.find((g) => g.triggers.includes(t))?.id ?? "work";

/** "Dec 4, 2019" from a commit's ISO date, as the commit says it (in UTC: the same on every machine). */
export function commitDay(iso: string): string {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? iso : new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/** What the script a command runs is, in one line: its size, how long, and whether it can be read. */
export function scriptWords(s: Script): string {
  const size = formatBytes(s.bytes, 1);
  const lines = s.lines === 1 ? "in one line" : s.lines > 1 ? plural(s.lines, "line") : "";
  return `It runs ${s.path}: ${size}${lines ? ` ${s.lines === 1 ? lines : `, ${lines}`}` : ""}${s.packed ? ", packed so no one can read it through" : ""}.`;
}

/** Who put it in, from git: the commit, its author and its date, which can be set to anything. */
export function addedWords(it: Pick<RunItem, "added" | "tracked">, repo: boolean): string {
  if (!repo) return "";
  if (!it.tracked) return "git doesn't track this file: it was made on this machine, not cloned.";
  const a = it.added;
  if (!a) return "";
  const what = a.how === "line" ? "Put in by" : "The file last changed in";
  return `${what} ${a.commit}${a.subject ? ` “${a.subject}”` : ""}${a.author ? `, by ${a.author}` : ""}${a.date ? `, dated ${commitDay(a.date)}` : ""}. A commit's date can be set to anything.`;
}

/** A red stamp on what runs with nothing from you: opening the folder, or starting an agent in it. */
function OnOpenStamp({ seed }: { seed: number }) {
  const shapes = useMemo(
    () => [
      draw.rect(2, 2, 108, 24, { seed, roughness: LOOSE, stroke: RED, strokeWidth: MARKER }),
      draw.rect(5, 5, 102, 18, { seed: seed + 1, roughness: LOOSE, stroke: RED, strokeWidth: FINE }),
    ],
    [seed],
  );
  return (
    <svg viewBox="0 0 112 28" width={112} height={28} className="-rotate-3 overflow-visible opacity-90" aria-hidden="true">
      <Sketch shapes={shapes} />
      <text x="56" y="18.5" textAnchor="middle" textLength="90" lengthAdjust="spacingAndGlyphs" style={{ fontFamily: "var(--font-sans)", fontSize: 12, fontWeight: 700, fill: RED }}>
        RUNS ON ITS OWN
      </text>
    </svg>
  );
}

export const RunsHere = defineComponent({
  name: "RunsHere",
  description:
    "The screen for \"what runs here\": everything a folder runs on its own, read from its files. Hooks in coding agents' settings, the tool servers they start, editor tasks that run when the folder opens, install scripts, git hooks, .envrc, lines in AGENTS.md or Cursor rules that tell an agent to run a script, and text in them no one can see. Each card says when it runs, what asks first, the script it runs and the commit that added it. Each can be turned off, after asking; Ctrl+Z puts it back. The screen sets $folder and $id from the card whose button is pressed.",
  props: z.object({
    runs: z.any().optional().describe('Query("folder_autoruns", {path: "<folder>"}, {items: [], checked: []})'),
    folder: reactive(z.string().optional().describe('$variable declared as "": the folder, set from the read when a button is pressed')),
    id: reactive(z.string().optional().describe('$variable declared as "": which entry')),
    offAction: action().optional().describe("Action([@Run(off), @Run(runs)])"),
    offResult: z.any().optional().describe("the autorun_off Mutation, {path: $folder, id: $id}"),
  }),
  component: ({ props, bindSource }) => {
    const settled = useSettled("folder_autoruns");
    const failure = useReadFailure("folder_autoruns");
    const read = useMemo(() => readRuns(props.runs), [props.runs]);
    const fields = { folder: useStateField("folder", props.folder), id: useStateField("id", props.id) };
    const result = mutation(props.offResult);
    const rows = useExiting(read.items, (i) => i.id);
    const [open, setOpen] = useState<string | null>(null);
    const uid = useId().replace(/[^\w-]/g, "");

    const waiting = !read.items.length && (!settled || props.runs === undefined);
    if (failure && !read.items.length) return <ReadFailed title="Couldn't read this folder" failure={failure} />;
    const n = read.items.length;
    const where = read.top || read.path;
    const name = where.split("/").filter(Boolean).pop() ?? where;
    const loud = read.items.some((i) => groupOf(i.trigger) === "start" || i.trigger === "hidden" || i.script?.packed);
    // a script, or a commit, that several cards share is told about on the first of them; the rest point back to it
    const firstScript = new Map<string, string>();
    const firstCommit = new Map<string, string>();
    for (const g of GROUPS) {
      for (const it of read.items) {
        if (groupOf(it.trigger) !== g.id) continue;
        if (it.script && !firstScript.has(it.script.path)) firstScript.set(it.script.path, it.id);
        if (it.added && it.tracked && !firstCommit.has(it.added.commit)) firstCommit.set(it.added.commit, it.id);
      }
    }

    return (
      <Page aria-busy={waiting || undefined} data-tone={loud ? "bad" : "info"} data-runs-here="">
        <header className="flex flex-col gap-1.5">
          {waiting ? (
            <>
              <Skeleton w="58%" h={22} />
              <Skeleton w="80%" />
            </>
          ) : (
            <>
              <Title key={n ? "some" : "none"}>
                {n ? (
                  <>
                    <Underline className="tabular-nums">{n}</Underline> {runsTitle(n).replace(/^\d+ /, "")}
                  </>
                ) : (
                  runsTitle(0)
                )}
              </Title>
              <span className="font-mono text-note text-muted-foreground" title={where} data-runs-folder="">{name}</span>
              <Lede className="text-balance" data-runs-lede="">{runsLede(read.items, read.checked.length)}</Lede>
            </>
          )}
        </header>

        {!waiting && !n && (
          <>
            <svg viewBox="0 0 120 64" className="w-28 motion-safe:animate-[wat-title-in_300ms_cubic-bezier(0.2,0.7,0.2,1)_both]" aria-hidden="true">
              <Sketch shapes={[draw.line(4, 60, 116, 60, { seed: 11, roughness: LOOSE, stroke: "var(--ink-soft)", strokeWidth: FINE })]} />
              <Duck x={56} y={60} mood="asleep" seed={11} />
            </svg>
            {read.checked.length > 0 && (
              <p className="text-label leading-snug text-muted-foreground" data-runs-checked="">
                Read: <span className="font-mono text-note">{read.checked.join(", ")}</span>
              </p>
            )}
          </>
        )}

        {GROUPS.map((g) => {
          const mine = rows.filter((r) => groupOf(r.item.trigger) === g.id);
          if (!mine.length) return null;
          return (
            <section key={g.id} aria-label={g.title} className="flex flex-col gap-3" data-runs-group={g.id}>
              <h2 className="text-section leading-tight font-bold">{g.title}</h2>
              <ul className="flex flex-col gap-3">
                {mine.map(({ item: it, key, gone, fresh }) => {
                  const start = g.id === "start";
                  const stroke = g.id === "later" ? SOFT : INK;
                  const picked = str(fields.id.value) === it.id;
                  const again = !!it.script && firstScript.get(it.script.path) !== it.id;
                  const sameCommit = !!it.added && it.tracked && firstCommit.get(it.added.commit) !== it.id;
                  const added = sameCommit && it.added
                    ? `${it.added.how === "line" ? "Put in by" : "The file last changed in"} the same commit, ${it.added.commit}.`
                    : addedWords(it, read.repo);
                  const shown = open === it.id;
                  const head = it.script?.head ?? [];
                  const fileName = it.file.split("/").pop() ?? it.file;
                  const why = (!again && !!it.script?.does.length) || !!added || !!it.asks || !!it.also || head.length > 0;
                  return (
                    <Row key={key} gone={gone} fresh={fresh} data-run={it.id} data-trigger={it.trigger} {...bindSource?.("runs")}>
                      <InkBox stroke={stroke} weight={start ? MARKER : PEN} dashed={g.id === "later"} radius={10} className="flex flex-col gap-2 px-3.5 py-3" aria-label={`${it.who}: ${it.when}`}>
                        <div className="flex flex-col gap-0.5">
                          <p className="text-body leading-snug font-semibold" data-run-when="">{cap(it.when)}</p>
                          <span className="font-mono text-note leading-snug break-words text-muted-foreground" title={`${it.file} · ${it.at}`}>
                            {it.file}
                            {it.at && it.at !== "the whole file" ? ` · ${it.at}` : ""}
                          </span>
                        </div>
                        {it.trigger === "hidden" ? (
                          <blockquote className="border-l-2 border-pen pl-2 text-label leading-snug break-words" data-run-hidden="">“{it.command}”</blockquote>
                        ) : (
                          <code className="block font-mono text-label leading-snug break-words" data-run-command="">
                            <span className="text-muted-foreground select-none">$ </span>
                            {it.command}
                          </code>
                        )}
                        {it.script && (it.script.path !== it.file || it.script.packed || it.script.does.length > 0) && (
                          <p className={cn("text-label leading-snug", it.script.packed && "font-semibold text-pen")} data-run-script={it.script.packed ? "packed" : "plain"} data-run-again={again || undefined}>
                            {again ? `It runs the same ${it.script.packed ? "packed " : ""}script, ${it.script.path}.` : scriptWords(it.script)}
                          </p>
                        )}
                        {it.pinned === false && it.pkg && (
                          <p className="text-label leading-snug text-muted-foreground" data-run-pinned="false">Each start takes whatever version of {it.pkg} was published last.</p>
                        )}
                        {/* One fact on the card; the reasons behind it are one press away. */}
                        {shown && (
                          <div id={`${uid}-${it.id}`} className="flex flex-col gap-2 text-label leading-snug" data-run-why="">
                            {!again && it.script && it.script.does.length > 0 && (
                              <p className="text-muted-foreground" data-run-does="">
                                {it.script.packed ? "What can be read of it: " : "Its words show it "}
                                {it.script.does.map((d) => d.does).join(", ")}.
                              </p>
                            )}
                            {added && <p className="text-muted-foreground" data-run-added="">{added}</p>}
                            {(it.asks || it.also) && (
                              <p className="text-muted-foreground" data-run-asks="">
                                {[it.asks, it.also].filter(Boolean).join(" ")}
                              </p>
                            )}
                            {it.script && head.length > 0 && (
                              <div className="flex flex-col gap-1" data-run-head="">
                                <pre className="max-h-48 overflow-auto rounded-md border border-ink-soft/50 bg-muted/40 px-2 py-1.5 font-mono text-note leading-snug whitespace-pre-wrap break-all">{head.join("\n")}</pre>
                                {it.script.does.map((d) => (
                                  <p key={d.does} className="flex flex-col text-label leading-snug text-muted-foreground" data-run-seen="">
                                    <span>
                                      Where it {d.does}
                                      {it.script!.lines > 1 ? `, on line ${d.line}` : ""}:
                                    </span>
                                    <span className="font-mono text-note break-all">{d.seen}</span>
                                  </p>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {it.off !== "none" && (
                            <RunButton
                              label="Turn this off"
                              action={props.offAction}
                              kind={start ? "primary" : "secondary"}
                              block={false}
                              confirm={it.off === "file" ? `Move ${fileName} into wat's backups?` : `Take this out of ${fileName}?`}
                              confirmNote={`${it.off === "file" ? "the whole file" : "only this entry"} · wat keeps a copy · Ctrl+Z puts it back`}
                              result={picked ? result : undefined}
                              doneLabel="Turned off"
                              before={async () => {
                                fields.folder.setValue(read.top || read.path);
                                fields.id.setValue(it.id);
                                await wait();
                              }}
                            />
                          )}
                          {why && (
                            <button
                              type="button"
                              className="rounded-md px-2 py-1 text-label font-normal text-muted-foreground underline decoration-dotted underline-offset-4 hover:text-foreground aria-expanded:text-foreground aria-expanded:decoration-solid"
                              aria-expanded={shown}
                              aria-controls={`${uid}-${it.id}`}
                              onClick={() => setOpen(shown ? null : it.id)}
                              data-run-show=""
                            >
                              why?
                            </button>
                          )}
                          {it.off === "none" && (
                            <span className="text-label text-muted-foreground" data-run-by-hand="">
                              To turn it off, open {it.file} and take {it.at.startsWith("line") ? it.at : "it"} out.
                            </span>
                          )}
                          {start && (
                            <span className="ml-auto self-center" data-run-stamp="">
                              <OnOpenStamp seed={seedOf(it.id)} />
                            </span>
                          )}
                        </div>
                      </InkBox>
                    </Row>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </Page>
    );
  },
});
