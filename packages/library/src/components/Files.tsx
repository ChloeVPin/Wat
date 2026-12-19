import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { action, defineComponent, reactive, useIsStreaming, useStateField, useTriggerAction } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { formatBytes, tildify, trashPutBackHowTo } from "@wat/tools/format";
import { cn } from "../cn";
import { arr, bool, mutation, num, obj, plural, str } from "../util";
import { Lede, Page, ReadFailed, Row, RunButton, Skeleton, Title, useReadFailure, useSettled } from "./shared";
import { TrashCan } from "../ink/art";
import { InkBox, Tick, Underline, MARKER } from "../ink/ink";

type TrashItem = { name: string; kind: string; bytes: number; trashedAt: string; originalPath: string; volume: string; path: string };
type FolderMatch = { path: string; name: string; modifiedAt: string; bytes: number; inCodeRoot: boolean };
type SizeChild = { name: string; bytes: number; kind: string; reclaimable: boolean };

const dateWords = (iso: string) => {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const days = Math.max(0, Math.floor((Date.now() - t) / 86_400_000));
  return days < 1 ? "today" : days === 1 ? "yesterday" : days < 30 ? `${days} d ago` : new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
};
const HOST_FILE_MANAGER = typeof navigator !== "undefined" && !/Mac|iPhone|iPad/.test(navigator.platform) ? "Files" : "Finder";
// The hosted demo simulates a Mac-shaped home; a real Linux home gets "Files".
const fileManagerFor = (p: string) => (p.startsWith("/Users/") ? "Finder" : HOST_FILE_MANAGER);
const parentOf = (p: string) => p.slice(0, p.lastIndexOf("/")) || "/";
/** A picked row: the highlighter's wash, and at night its grey words a little lighter, so they still read on it. */
const PICKED = "bg-[var(--hl-wash)] dark:[--muted-foreground:color-mix(in_srgb,var(--ink)_25%,var(--ink-muted))]";
const shellQuote = (p: string) => (/^[\w@%+=:,./~-]+$/.test(p) ? p : `'${p.replace(/'/g, `'\\''`)}'`);
const revealCommandFor = (p: string, kind = "folder") => {
  const target = fileManagerFor(p) === "Finder" ? `-R ${shellQuote(p)}` : shellQuote(kind === "file" ? parentOf(p) : p);
  return `${fileManagerFor(p) === "Finder" ? "open" : "xdg-open"} ${target}`;
};
const tildifyPlace = (text: string) => text.replace(/^([^\s()]+)(.*)$/, (_m, p: string, rest: string) => tildify(p) + rest);

function readTrash(v: unknown): TrashItem[] {
  return arr(obj(v).items).map((x) => {
    const o = obj(x);
    return { name: str(o.name), kind: str(o.kind, "file"), bytes: num(o.bytes), trashedAt: str(o.trashedAt), originalPath: str(o.originalPath), volume: str(o.volume), path: str(o.path) };
  }).filter((i) => i.name && i.path);
}

function readMatches(v: unknown): FolderMatch[] {
  return arr(obj(v).matches).map((x) => {
    const o = obj(x);
    return { path: str(o.path), name: str(o.name), modifiedAt: str(o.modifiedAt), bytes: num(o.bytes), inCodeRoot: bool(o.inCodeRoot) };
  }).filter((m) => m.path && m.name);
}

function readChildren(v: unknown): SizeChild[] {
  return arr(obj(v).children).map((x) => {
    const o = obj(x);
    return { name: str(o.name), bytes: num(o.bytes), kind: str(o.kind, "other"), reclaimable: bool(o.reclaimable) };
  }).filter((c) => c.name);
}

/**
 * Opens macOS's Full Disk Access settings, beside a small card that shows where wat is in the list
 * (Electron: src/main/fda-helper.ts). From the host, outside the screen's program: the model can't
 * compose it, and only a click on the button below runs it. Without it (the web demo), not offered.
 */
export type OpenFullDiskAccess = () => Promise<{ ok: boolean; message: string }>;
export const FullDiskAccess = createContext<OpenFullDiskAccess | null>(null);
/** trash_list says this only when macOS refused wat the Trash (files.ts). */
const NEEDS_FULL_DISK_ACCESS = /Full Disk Access/;

/** The way out of "macOS would not let wat read the Trash": the setting itself, one click away. */
function FullDiskAccessButton({ open }: { open: OpenFullDiskAccess }) {
  const [state, setState] = useState<{ phase: "idle" | "opening" | "open" | "failed"; message: string }>({ phase: "idle", message: "" });
  const press = async () => {
    setState({ phase: "opening", message: "" });
    try {
      const r = await open();
      setState(r.ok ? { phase: "open", message: "" } : { phase: "failed", message: r.message });
    } catch (e) {
      setState({ phase: "failed", message: e instanceof Error ? e.message : String(e) });
    }
  };
  return (
    <div className="flex flex-col gap-2" data-wat-fda={state.phase}>
      <InkBox
        as="button"
        type="button"
        radius={12}
        weight={MARKER}
        fill="hatch"
        className="flex min-h-12 items-center justify-between gap-2 px-4 py-2.5 text-left text-body font-semibold transition-transform duration-100 active:translate-y-px disabled:opacity-60"
        onClick={() => void press()}
        disabled={state.phase === "opening"}
        data-wat-act=""
        data-wat-primary=""
      >
        {state.phase === "open" ? "Open it again" : "Open Full Disk Access settings"}
      </InkBox>
      <p className="text-label text-pretty text-muted-foreground" role="status" aria-live="polite">
        {state.phase === "open"
          ? "Turn wat on in the list. A yellow note beside Settings shows where; wat reads the Trash again by itself once macOS lets it."
          : state.phase === "failed"
            ? state.message || "Couldn't open System Settings."
            : "Turn wat on there; nothing else changes. wat comes back to the Trash once it can read it."}
      </p>
    </div>
  );
}

function LoadingLines() {
  return <div className="flex flex-col gap-3" aria-busy="true"><Skeleton w="72%" h={18} /><Skeleton w="94%" /><Skeleton w="82%" /><Skeleton w="88%" /></div>;
}

export const TrashPanel = defineComponent({
  name: "TrashPanel",
  description:
    "The screen for what is in the Trash: a read-only list with sizes and dates. Bind path and originalPath to $variables the rows fill in; the reveal button runs reveal_path, and the optional put-back button runs trash_put_back only when the row has an original location.",
  props: z.object({
    trash: z.any().optional().describe('result of Query("trash_list", {sort: "size", limit: 50}, {items: [], count: 0, totalBytes: 0})'),
    path: reactive(z.string().optional().describe("$variable for the selected item's current Trash path; declare as empty string")),
    originalPath: reactive(z.string().optional().describe("$variable for the selected item's original path; declare as empty string")),
    revealAction: action().optional().describe("Action([@Run(reveal)])"),
    revealResult: z.any().optional().describe("the reveal_path Mutation reference"),
    putBackAction: action().optional().describe("Action([@Run(putBack), @Run(trashQuery)])"),
    putBackResult: z.any().optional().describe("the trash_put_back Mutation reference"),
  }),
  component: ({ props }) => {
    const streaming = useIsStreaming();
    const fullDiskAccess = useContext(FullDiskAccess);
    const settled = useSettled("trash_list");
    const failure = useReadFailure("trash_list");
    const data = obj(props.trash);
    const items = useMemo(() => readTrash(props.trash), [props.trash]);
    const pathField = useStateField("path", props.path);
    const originalField = useStateField("originalPath", props.originalPath);
    const pickedPath = str(pathField.value);
    const picked = items.find((i) => i.path === pickedPath) ?? null;
    useEffect(() => {
      if (items.length && !items.some((i) => i.path === pickedPath)) {
        pathField.setValue(items[0]!.path);
        originalField.setValue(items[0]!.originalPath);
      }
    }, [items, pickedPath]);
    const reveal = mutation(props.revealResult);
    const putBack = mutation(props.putBackResult);
    const message = str(data.message);
    const count = num(data.count, items.length);
    const truncated = bool(data.truncated);
    const total = num(data.totalBytes);

    if (failure && !items.length && !streaming) return <ReadFailed title="Couldn't read the Trash" failure={failure} />;
    const select = (i: TrashItem) => {
      pathField.setValue(i.path);
      originalField.setValue(i.originalPath);
    };
    const pickedName = picked?.name ?? "item";
    const canPutBack = !!picked?.originalPath && !!props.putBackAction;
    const unreadable = !!message && !items.length && settled;
    return (
      <Page data-tone={putBack.status === "success" ? "ok" : "info"}>
        <header className="flex items-start gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Title>{count ? `${plural(count, "thing")} in the Trash` : unreadable ? "Couldn't read the Trash" : settled ? "The Trash is empty" : "Looking in the Trash"}</Title>
            <Lede>
              {count ? `${formatBytes(total)} there. Nothing here is opened or read: names, sizes and dates only.` : unreadable ? "wat won't guess what is inside." : settled ? "Nothing is sitting there." : "Checking names, sizes and dates."}
              {truncated && count > items.length ? ` Showing the biggest ${items.length}.` : ""}
            </Lede>
          </div>
          <TrashCan open={false} full={count > 0} className="h-12 w-11 shrink-0" />
        </header>
        {message && <p className="rounded-lg border border-dashed border-ink-soft/50 px-3 py-2 text-label text-muted-foreground">{message}</p>}
        {unreadable && fullDiskAccess && NEEDS_FULL_DISK_ACCESS.test(message) && <FullDiskAccessButton open={fullDiskAccess} />}
        {!settled && !items.length ? <LoadingLines /> : items.length > 0 && (
          <ul aria-label="Trash items" className="flex flex-col">
            {items.map((i) => {
              const on = pickedPath === i.path;
              return (
                <Row key={i.path}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => select(i)}
                    className={cn("flex min-h-10 w-full flex-col rounded-lg px-2 py-1.5 text-left text-body transition-colors", on ? PICKED : "hover:bg-ink-soft/10")}
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <span className={cn("size-2 shrink-0 rounded-full", i.kind === "folder" ? "bg-foreground/70" : "bg-ink-soft")} aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate font-semibold">{i.name}</span>
                      <span className="shrink-0 text-label text-muted-foreground">{dateWords(i.trashedAt)}</span>
                      <span className="min-w-16 shrink-0 text-right font-bold tabular-nums">{formatBytes(i.bytes)}</span>
                    </span>
                    {i.originalPath && <span className="block truncate pl-5 font-mono text-note text-muted-foreground">from {tildify(i.originalPath)}</span>}
                  </button>
                </Row>
              );
            })}
          </ul>
        )}
        {items.length > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <RunButton
              key={`reveal:${picked?.path ?? ""}`}
              label={picked ? `Show in ${fileManagerFor(picked.path)}` : "Pick an item to show"}
              command={picked ? revealCommandFor(picked.path, picked.kind) : undefined}
              action={props.revealAction}
              kind="secondary"
              result={reveal}
              disabled={!picked}
              doneLabel="Shown"
            />
            {props.putBackAction && (
              <RunButton
                key={`putback:${picked?.path ?? ""}`}
                label={canPutBack ? "Put it back" : "Put Back unknown"}
                command={canPutBack && picked ? `mv ${shellQuote(picked.path)} ${shellQuote(picked.originalPath)}` : undefined}
                action={props.putBackAction}
                kind="primary"
                primaryKey={canPutBack}
                result={putBack}
                disabled={!canPutBack}
                confirm={canPutBack ? `Put ${pickedName} back where it was?` : undefined}
                confirmDetail={canPutBack && picked ? <p className="font-mono text-note [overflow-wrap:anywhere] text-foreground">{tildify(picked.originalPath)}</p> : undefined}
                doneLabel="Put back"
              />
            )}
            {picked && !picked.originalPath && <span className="text-label text-muted-foreground">{trashPutBackHowTo(false, fileManagerFor(picked.path) === "Finder")}</span>}
          </div>
        )}
        {putBack.status === "success" && <p className="flex items-center gap-2 text-label text-ok"><Tick size={15} /> {str(putBack.data.message, "Put back where it was.")}</p>}
      </Page>
    );
  },
});

export const FolderFindPanel = defineComponent({
  name: "FolderFindPanel",
  description:
    "The screen for finding a folder by name: matches with paths, modified dates and optional sizes. Bind path to a $variable the rows fill in; the reveal button runs reveal_path for the selected match.",
  props: z.object({
    find: z.any().optional().describe('result of Query("folder_find", {name, withSize: true}, {matches: []})'),
    path: reactive(z.string().optional().describe("$variable for the selected match path; declare as empty string")),
    revealAction: action().optional().describe("Action([@Run(reveal)])"),
    revealResult: z.any().optional().describe("the reveal_path Mutation reference"),
  }),
  component: ({ props }) => {
    const streaming = useIsStreaming();
    const settled = useSettled("folder_find");
    const failure = useReadFailure("folder_find");
    const matches = useMemo(() => readMatches(props.find), [props.find]);
    const searched = arr(obj(props.find).searched).map((x) => str(x)).filter(Boolean);
    const field = useStateField("path", props.path);
    const pickedPath = str(field.value);
    const picked = matches.find((m) => m.path === pickedPath) ?? null;
    useEffect(() => {
      if (matches.length && !matches.some((m) => m.path === pickedPath)) field.setValue(matches[0]!.path);
    }, [matches, pickedPath]);
    const reveal = mutation(props.revealResult);
    if (failure && !matches.length && !streaming) return <ReadFailed title="Couldn't look for that folder" failure={failure} />;
    return (
      <Page data-tone="info">
        <header className="flex flex-col gap-1.5">
          <Title>{matches.length ? `${plural(matches.length, "folder")} found` : settled ? "No folder by that name" : "Looking for the folder"}</Title>
          <Lede>
            {matches.length ? "Pick one to reveal it. Only folder names, paths, dates and sizes are read." : settled ? "It wasn't in the places wat is allowed to look." : "Searching folder names, never file contents."}
            {searched.length ? ` Searched ${tildifyPlace(searched[0])}.` : ""}
          </Lede>
        </header>
        {!settled && !matches.length ? <LoadingLines /> : matches.length > 0 && (
          <ul aria-label="Matching folders" className="flex flex-col">
            {matches.map((m) => {
              const on = pickedPath === m.path;
              return (
                <Row key={m.path}>
                  <button type="button" aria-pressed={on} onClick={() => field.setValue(m.path)} className={cn("flex min-h-10 w-full flex-col rounded-lg px-2 py-1.5 text-left text-body", on ? PICKED : "hover:bg-ink-soft/10")}>
                    <span className="flex min-w-0 items-center gap-3">
                      <span className="min-w-0 flex-1 truncate font-semibold">{m.name}{m.inCodeRoot && <span className="ml-2 text-note font-normal text-muted-foreground">in your code folders</span>}</span>
                      <span className="shrink-0 text-label text-muted-foreground">{dateWords(m.modifiedAt)}</span>
                      {m.bytes > 0 && <span className="min-w-16 shrink-0 text-right font-bold tabular-nums">{formatBytes(m.bytes)}</span>}
                    </span>
                    <span className="block truncate font-mono text-note text-muted-foreground">{tildify(m.path)}</span>
                  </button>
                </Row>
              );
            })}
          </ul>
        )}
        {matches.length > 0 && (
          <RunButton
            key={`reveal:${picked?.path ?? ""}`}
            label={picked ? `Show in ${fileManagerFor(picked.path)}` : "Pick a folder to show"}
            command={picked ? revealCommandFor(picked.path) : undefined}
            action={props.revealAction}
            kind="primary"
            primaryKey={!!picked}
            result={reveal}
            disabled={!picked}
            doneLabel="Shown"
          />
        )}
      </Page>
    );
  },
});

export const FolderSizePanel = defineComponent({
  name: "FolderSizePanel",
  description:
    "The screen for how big one folder is: a large size, biggest direct children as drawn bars, partial/permission wording, and a button that reveals the folder in the file manager.",
  props: z.object({
    size: z.any().optional().describe('result of Query("folder_size", {path, top: 8}, {bytes: 0, children: []})'),
    path: reactive(z.string().optional().describe("$variable holding the measured folder path the reveal button may act on")),
    revealAction: action().optional().describe("Action([@Run(reveal)])"),
    revealResult: z.any().optional().describe("the reveal_path Mutation reference"),
  }),
  component: ({ props }) => {
    const streaming = useIsStreaming();
    const settled = useSettled("folder_size");
    const failure = useReadFailure("folder_size");
    const data = obj(props.size);
    const children = useMemo(() => readChildren(props.size), [props.size]);
    const bytes = num(data.bytes);
    const files = num(data.files);
    const partial = bool(data.partial);
    const message = str(data.message);
    const reveal = mutation(props.revealResult);
    const trigger = useTriggerAction();
    const shownPath = tildify(str(data.path));
    const measured = settled && !!str(data.path);
    const max = Math.max(1, ...children.map((c) => c.bytes));
    const [shown, unit] = formatBytes(bytes).split(" ");
    if (failure && !bytes && !streaming) return <ReadFailed title="Couldn't measure that folder" failure={failure} />;
    return (
      <Page data-tone="info">
        <header className="flex flex-col gap-1.5">
          <p className="flex flex-wrap items-baseline gap-x-2.5" aria-hidden="true">
            <Underline className="text-6xl leading-none font-bold tracking-tight tabular-nums">{measured ? shown : "…"}</Underline>
            <span className="text-section font-bold">{measured ? unit : ""}</span>
          </p>
          <h1 className="sr-only">{measured ? `${formatBytes(bytes)} in ${shownPath}` : `Measuring ${shownPath || "that folder"}`}</h1>
          <Lede>
            {shownPath || "That folder"}{files ? `, ${plural(files, "file")}` : ""}{partial && !message ? " — measured partially." : "."}
            {message ? ` ${message}` : ""}
          </Lede>
        </header>
        {!settled && !children.length ? <LoadingLines /> : children.length > 0 && (
          <div className="flex flex-col gap-2" role="list" aria-label="Biggest things inside">
            {children.map((c) => (
              <div role="listitem" key={c.name} className="flex flex-col gap-1">
                <div className="flex items-baseline gap-3 text-body">
                  <span className="min-w-0 flex-1 truncate font-semibold">{c.name}<span className="ml-2 text-note font-normal text-muted-foreground">{c.kind}</span></span>
                  <span className="shrink-0 font-bold tabular-nums">{formatBytes(c.bytes)}</span>
                </div>
                <div className="h-3 overflow-hidden rounded-sm bg-ink-soft/15" aria-hidden="true">
                  <div className="h-full rounded-sm bg-[var(--hl-hatch)]" style={{ width: `${Math.max(2, (c.bytes / max) * 100)}%` }} />
                </div>
              </div>
            ))}
          </div>
        )}
        {settled && !children.length && !bytes && <Lede>Nothing measurable is inside it.</Lede>}
        {children.some((c) => c.reclaimable) && (
          <button
            type="button"
            className="self-start text-left text-label font-semibold text-pen underline decoration-dotted underline-offset-4 transition-colors hover:text-foreground"
            onClick={() => trigger("what's eating my disk")}
            data-wat-act=""
          >
            {children.filter((c) => c.reclaimable).length === 1
              ? `${children.find((c) => c.reclaimable)!.name} is build junk. Open disk cleanup`
              : `${children.filter((c) => c.reclaimable).length} of these are build junk. Open disk cleanup`}
          </button>
        )}
        <RunButton
          label={`Show in ${fileManagerFor(str(data.path))}`}
          command={str(data.path) ? revealCommandFor(str(data.path)) : undefined}
          action={props.revealAction}
          kind="secondary"
          result={reveal}
          disabled={!str(data.path)}
          doneLabel="Shown"
        />
      </Page>
    );
  },
});
