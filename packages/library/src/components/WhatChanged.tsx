import { useId, useMemo, useState } from "react";
import { action, defineComponent, reactive, useStateField } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { cn } from "../cn";
import { changedLede, changedTitle, sinceWords } from "@wat/tools/changes";
import { arr, mutation, num, obj, str, strs } from "../util";
import { draw, InkBox, INK, Sketch, Underline, LOOSE, FINE, PEN, MARKER } from "../ink/ink";
import { Duck } from "../ink/art";
import { Lede, Page, ReadFailed, Row, RunButton, Skeleton, Title, useExiting, useReadFailure, useSettled } from "./shared";

const wait = () => new Promise((r) => setTimeout(r, 0));
const KINDS = ["runs", "key", "tests", "ci", "deps", "lockfile", "deleted"] as const;
type Kind = (typeof KINDS)[number];

export type ChangedItem = {
  id: string; path: string; from: string; status: "added" | "changed" | "deleted" | "moved";
  kinds: Kind[]; says: string[]; lines: string[]; back: "text" | "aside" | "make" | "none";
};
export type ChangedRead = {
  path: string; top: string; repo: boolean;
  since: { kind: string; who: string; name: string; key: string };
  files: number; items: ChangedItem[]; others: string[]; unread: number;
};

/** The what_changed result, read defensively (a screen gets it half-written while it streams). */
export function readChanged(v: unknown): ChangedRead {
  const o = obj(v);
  const s = obj(o.since);
  const items = arr(o.items).map(obj).filter((x) => /^[0-9a-f]{16}$/.test(str(x.id)) && str(x.path)).map((x): ChangedItem => {
    const status = str(x.status);
    const back = str(x.back);
    return {
      id: str(x.id), path: str(x.path), from: str(x.from),
      status: status === "added" || status === "deleted" || status === "moved" ? status : "changed",
      kinds: strs(x.kinds).filter((k): k is Kind => (KINDS as readonly string[]).includes(k)),
      says: strs(x.says), lines: arr(x.lines).filter((l): l is string => typeof l === "string"),
      back: back === "text" || back === "aside" || back === "make" ? back : "none",
    };
  });
  return {
    path: str(o.path), top: str(o.top), repo: o.repo === true,
    since: { kind: str(s.kind), who: str(s.who), name: str(s.name), key: str(s.key) },
    files: num(o.files), items, others: strs(o.others), unread: num(o.unread),
  };
}

/** What Put this file back asks, by how it puts the file back. */
export function backAsks(it: Pick<ChangedItem, "path" | "back">): { confirm: string; note: string } {
  const name = it.path.split("/").pop() ?? it.path;
  if (it.back === "aside") return { confirm: `Move ${name} into wat's backups?`, note: "it's new · Ctrl+Z puts it back" };
  if (it.back === "make") return { confirm: `Make ${name} again?`, note: "with the text it had · Ctrl+Z takes it away again" };
  return { confirm: `Put ${name} back as it was?`, note: "wat keeps a copy of it now · Ctrl+Z brings it back" };
}

const STATUS: Record<ChangedItem["status"], string> = { added: "new", changed: "", deleted: "deleted", moved: "moved" };

export const WhatChanged = defineComponent({
  name: "WhatChanged",
  description:
    "The screen for \"what changed\": what changed in a folder since a coding agent started there (or since its branch left the main one), keeping only the files that deserve a look: something new that runs on its own, a key written into a file, tests deleted or skipped, CI edited, packages added, a lockfile changed alone, a file deleted. Each card says why in a line, shows its changed lines on a press, and can put the file back as it was, after asking; Ctrl+Z undoes that. The screen sets $folder, $file, $id and $since from the card whose button is pressed.",
  props: z.object({
    changes: z.any().optional().describe('Query("what_changed", {path: "<folder>"}, {items: [], others: []})'),
    folder: reactive(z.string().optional().describe('$variable declared as "": the folder, set when a button is pressed')),
    file: reactive(z.string().optional().describe('$variable declared as "": which file')),
    id: reactive(z.string().optional().describe('$variable declared as "": its id from the read')),
    since: reactive(z.string().optional().describe('$variable declared as "": what the read compared with')),
    backAction: action().optional().describe("Action([@Run(back), @Run(changes)])"),
    backResult: z.any().optional().describe("the file_put_back Mutation, {path: $folder, file: $file, id: $id, since: $since}"),
  }),
  component: ({ props, bindSource }) => {
    const settled = useSettled("what_changed");
    const failure = useReadFailure("what_changed");
    const read = useMemo(() => readChanged(props.changes), [props.changes]);
    const fields = { folder: useStateField("folder", props.folder), file: useStateField("file", props.file), id: useStateField("id", props.id), since: useStateField("since", props.since) };
    const result = mutation(props.backResult);
    const rows = useExiting(read.items, (i) => i.id);
    const [open, setOpen] = useState<string | null>(null);
    const uid = useId().replace(/[^\w-]/g, "");

    const waiting = !read.items.length && (!settled || props.changes === undefined);
    if (failure && !read.items.length) return <ReadFailed title="Couldn't read what changed" failure={failure} />;
    const n = read.items.length;
    const where = read.top || read.path;
    const name = where.split("/").filter(Boolean).pop() ?? where;
    const since = sinceWords(read.since);
    const loud = read.items.some((i) => i.kinds[0] === "runs" || i.kinds[0] === "key");

    return (
      <Page aria-busy={waiting || undefined} data-tone={loud ? "bad" : "info"} data-what-changed="">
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
                    <Underline className="tabular-nums">{n}</Underline> {changedTitle(n).replace(/^\d+ /, "")}
                  </>
                ) : (
                  changedTitle(0)
                )}
              </Title>
              <span className="font-mono text-note text-muted-foreground" title={where} data-changed-since={read.since.kind}>
                {name}
                {since ? <span className="font-sans"> · {since}</span> : null}
              </span>
              {read.repo ? (
                <Lede className="text-balance" data-changed-lede="">{changedLede({ who: read.since.kind === "agent" ? read.since.who : "", files: read.files, shown: n })}</Lede>
              ) : (
                <Lede data-changed-lede="">This folder isn't in git, so wat can't tell what changed.</Lede>
              )}
            </>
          )}
        </header>

        {!waiting && !n && (
          <svg viewBox="0 0 120 64" className="w-28 motion-safe:animate-[wat-title-in_300ms_cubic-bezier(0.23,1,0.32,1)_both]" aria-hidden="true">
            <Sketch shapes={[draw.line(4, 60, 116, 60, { seed: 13, roughness: LOOSE, stroke: "var(--ink-soft)", strokeWidth: FINE })]} />
            <Duck x={56} y={60} mood="asleep" seed={13} />
          </svg>
        )}

        {n > 0 && (
          <ul className="flex flex-col gap-3" aria-label="Worth a look">
            {rows.map(({ item: it, key, gone, fresh }) => {
              const picked = str(fields.id.value) === it.id;
              const shown = open === it.id;
              const loudCard = it.kinds[0] === "runs" || it.kinds[0] === "key";
              const ask = backAsks(it);
              const status = it.status === "moved" && it.from ? `moved from ${it.from}` : STATUS[it.status];
              return (
                <Row key={key} gone={gone} fresh={fresh} data-changed={it.id} data-kind={it.kinds[0]} {...bindSource?.("changes")}>
                  <InkBox stroke={INK} weight={loudCard ? MARKER : PEN} dashed={it.status === "deleted"} radius={10} className="flex flex-col gap-2 px-3.5 py-3" aria-label={it.path}>
                    <span className="font-mono text-note leading-snug break-words text-muted-foreground" data-changed-path="">
                      {it.path}
                      {status ? <span className="font-sans"> · {status}</span> : null}
                    </span>
                    <div className="flex flex-col gap-0.5">
                      {it.says.map((s, i) => (
                        <p key={i} className={cn("text-body leading-snug", i === 0 && "font-semibold")} data-changed-says="">
                          {s}
                        </p>
                      ))}
                    </div>
                    {shown && it.lines.length > 0 && (
                      <pre id={`${uid}-${it.id}`} className="max-h-64 overflow-auto rounded-md border border-ink-soft/50 bg-muted/40 px-2 py-1.5 font-mono text-note leading-snug whitespace-pre-wrap break-all" data-changed-lines="">
                        {it.lines.map((l, i) => (
                          <span key={i} className={cn("block", l.startsWith("-") && "text-muted-foreground line-through decoration-1", (l.startsWith("…") || l.startsWith("  ")) && "text-muted-foreground")}>
                            {l}
                          </span>
                        ))}
                      </pre>
                    )}
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {it.back !== "none" && (
                        <RunButton
                          label="Put this file back"
                          action={props.backAction}
                          kind="secondary"
                          block={false}
                          confirm={ask.confirm}
                          confirmNote={ask.note}
                          result={picked ? result : undefined}
                          doneLabel="Put back"
                          before={async () => {
                            fields.folder.setValue(read.top || read.path);
                            fields.file.setValue(it.path);
                            fields.id.setValue(it.id);
                            fields.since.setValue(read.since.key);
                            await wait();
                          }}
                        />
                      )}
                      {it.lines.length > 0 && (
                        <button
                          type="button"
                          className="rounded-md px-2 py-1 text-label font-normal text-muted-foreground underline decoration-dotted underline-offset-4 hover:text-foreground aria-expanded:text-foreground aria-expanded:decoration-solid"
                          aria-expanded={shown}
                          aria-controls={`${uid}-${it.id}`}
                          onClick={() => setOpen(shown ? null : it.id)}
                          data-changed-show=""
                        >
                          {shown ? "Hide the lines" : "Show the lines"}
                        </button>
                      )}
                    </div>
                  </InkBox>
                </Row>
              );
            })}
          </ul>
        )}
        {!waiting && read.unread > 0 && (
          <p className="text-label leading-snug text-muted-foreground" data-changed-unread="">
            wat didn't read {read.unread === 1 ? "1 more changed file" : `${read.unread} more changed files`}
            {read.since.kind === "agent" ? `: there were too many, or ${read.unread === 1 ? "it" : "they"} had changed before ${read.since.who || "the agent"} started.` : ": there were too many."}
          </p>
        )}
      </Page>
    );
  },
});
