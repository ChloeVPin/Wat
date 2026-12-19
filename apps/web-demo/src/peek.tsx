/**
 * A dev server up close (0.1.8), as the demo page plays it: notes' dev server keeps crashing in its
 * tab, and after the third time in a minute its chip says so (the app's own rule from
 * @wat/tools/restarts, fed the same events). A click on its name opens its peek, drawn as the app
 * draws it (apps/panel/src/renderer/term-peek.ts): its last lines, Ask wat about them (a recorded
 * fix), and Restart, which sends Ctrl+C to its tab and runs pnpm dev there again. The peek only
 * reads; each button waits for its click.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { restartLoop, type RestartEvent } from "@wat/tools/restarts";
import { chipText, peekLines, restartLabel } from "@wat/tools/services";
import type { Sim, TermLine } from "./sim";
import { Ink, stroke, type Svc } from "./term";
import { PEEK_CMD, PEEK_CRASH, PEEK_CYCLE_MS, PEEK_PORT, PEEK_START, PEEK_TAB, PEEK_UP, printedSince } from "./peek-sim";

type Timer = { current: ReturnType<typeof setTimeout> | undefined };
type Deps = {
  sim: Pick<Sim, "select" | "state" | "CODE">;
  tabs: { readonly current: readonly { id: string; lines: readonly TermLine[] }[] };
  print: (lines: TermLine[], to: string) => void;
  patchTab: (id: string, fn: () => { busy: string | null }) => void;
  featureTab: (id: string, cwd: string, busy: string | null) => void;
  setExtra: (fn: (list: Svc[]) => Svc[]) => void;
  setHint: (hint: string) => void;
  runWat: (question: null, from: string, quiet: boolean) => void;
  /** the chip's later steps: the next chip, or a `wat` typed, cancels them */
  later: Timer;
};

const LOOPING = "notes keeps crashing, and its chip says so. Click notes on the chip to see its last lines.";
const ASKED = "wat read those lines alone, and nothing was typed in notes' tab: its dev script keeps starting it meanwhile. Click notes on the chip again for Restart.";
const UP = "pnpm dev read .env again as it started: notes is up on port 4000, and its chip counts on.";
let pid = 52417;

/** Its chip in sight: on a phone the strip scrolls sideways, and notes' chip comes last. */
const inSight = () =>
  requestAnimationFrame(() => {
    const strip = document.querySelector<HTMLElement>(".demo-services");
    const chip = strip?.querySelector<HTMLElement>(`.chip[data-id="${PEEK_TAB}"]`);
    const over = strip && chip ? chip.getBoundingClientRect().right - strip.getBoundingClientRect().right : 0;
    if (strip && over > 0) strip.scrollLeft += over + 10;
  });

export function usePeekScene(deps: Deps) {
  const d = useRef(deps);
  d.current = deps;
  const run = useRef<{ events: RestartEvent[]; said: boolean }>({ events: [], said: false });
  const [open, setOpen] = useState<{ id: string; at: HTMLElement } | null>(null);
  const close = useCallback(() => setOpen(null), []);

  const crash = useCallback(() => {
    const { print, setExtra, setHint, later } = d.current;
    print(PEEK_CRASH, PEEK_TAB);
    const r = run.current;
    const at = Date.now();
    r.events.push({ at, kind: "crash" });
    const l = restartLoop(r.events, at);
    setExtra((list) => list.map((s) => (s.id === PEEK_TAB ? { ...s, loop: l && { count: l.count, text: l.text, until: l.last + 60_000 } } : s)));
    if (l && !r.said) {
      r.said = true;
      setHint(LOOPING);
      inSight();
    }
    later.current = setTimeout(crash, PEEK_CYCLE_MS);
  }, []);

  /** The chip: notes' tab running pnpm dev, which crashes as it starts, over and over. */
  const start = useCallback(() => {
    const { sim, featureTab, print, setExtra, later } = d.current;
    sim.state.ports = sim.state.ports.filter((p) => p.project !== PEEK_TAB);
    run.current = { events: [], said: false };
    setOpen(null);
    featureTab(PEEK_TAB, "~/code/notes", PEEK_CMD);
    print(PEEK_START, PEEK_TAB);
    setExtra((list) => [...list.filter((s) => s.id !== PEEK_TAB), { id: PEEK_TAB, tab: PEEK_TAB, kind: "server", name: "notes", port: null, status: "starting", exitCode: null, startedAt: Date.now(), pid: null, command: PEEK_CMD, cwd: "~/code/notes", peek: true, loop: null }]);
    inSight();
    later.current = setTimeout(crash, 900);
  }, [crash]);

  const linesNow = () => peekLines(printedSince(d.current.tabs.current.find((t) => t.id === PEEK_TAB)?.lines ?? [], PEEK_CMD));

  /** Ask wat: those lines alone, as a selection of them is asked about (select-sim.ts). */
  const ask = () => {
    const { sim, runWat, setHint } = d.current;
    const lines = linesNow();
    if (!lines.length) return;
    setOpen(null);
    sim.select({ text: lines.join("\n"), cmd: PEEK_CMD, cwd: `${sim.CODE}/notes` });
    runWat(null, PEEK_TAB, true);
    setHint(ASKED);
  };

  /** Restart: Ctrl+C in its tab, its prompt, then pnpm dev again. This time .env is read with DATABASE_URL in it. */
  const restart = () => {
    const { sim, print, patchTab, setExtra, setHint, later } = d.current;
    clearTimeout(later.current);
    setOpen(null);
    print([{ kind: "dim", text: "^C" }], PEEK_TAB);
    patchTab(PEEK_TAB, () => ({ busy: null }));
    setExtra((list) => list.map((s) => (s.id === PEEK_TAB ? { ...s, status: "starting", port: null, pid: null, loop: null } : s)));
    later.current = setTimeout(() => {
      print(PEEK_START, PEEK_TAB);
      patchTab(PEEK_TAB, () => ({ busy: PEEK_CMD }));
      run.current = { events: [], said: true };
      later.current = setTimeout(() => {
        const p = pid++;
        print(PEEK_UP, PEEK_TAB);
        sim.state.ports = [...sim.state.ports.filter((x) => x.project !== PEEK_TAB), { port: PEEK_PORT, free: false, pid: p, command: "node src/server.js", cwd: `${sim.CODE}/notes`, project: PEEK_TAB, startedAt: new Date().toISOString(), uptimeSec: 0, rssBytes: 61e6, user: "sam", isDocker: false }];
        setExtra((list) => list.map((s) => (s.id === PEEK_TAB ? { ...s, status: "up", port: PEEK_PORT, pid: p, startedAt: Date.now(), loop: null } : s)));
        setHint(UP);
      }, 700);
    }, 450);
  };

  return {
    start,
    /** a click on a chip's name: its peek, or, open already, closed */
    open: useCallback((id: string, at: HTMLElement) => setOpen((o) => (o?.id === id ? null : { id, at })), []),
    id: open?.id ?? null,
    /** the peek, over its chip (null while none is open) */
    box(list: Svc[], now: number) {
      const chip = open && list.find((s) => s.id === open.id);
      if (!open || !chip) return null;
      return <PeekBox chip={chip} at={open.at} now={now} lines={linesNow()} onAsk={ask} onRestart={restart} onClose={close} />;
    },
  };
}

const INK = stroke([[1.4, 1.1], [50, 0.5], [98.6, 1.2], [99.5, 4.5], [99.2, 50], [99.5, 95.6], [98.5, 98.9], [50, 99.4], [1.5, 98.8], [0.5, 95.4], [0.8, 50], [0.5, 4.6], [1.4, 1.1]], 71, 0.3);

function PeekBox({ chip, at, now, lines, onAsk, onRestart, onClose }: { chip: Svc; at: HTMLElement; now: number; lines: string[]; onAsk: () => void; onRestart: () => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(10);
  const t = chipText({ ...chip, endedAt: null, ports: [], container: undefined } as unknown as Parameters<typeof chipText>[0], now);
  const loop = chip.loop && now < chip.loop.until ? chip.loop : null;
  const running = chip.status !== "crashed" && chip.status !== "stopped";
  // over its chip, kept inside the terminal
  useLayoutEffect(() => {
    const el = box.current;
    const host = el?.offsetParent;
    if (!el || !host) return;
    const h = host.getBoundingClientRect();
    setLeft(Math.round(Math.max(10, Math.min(at.getBoundingClientRect().left - h.left, h.width - el.offsetWidth - 10))));
  }, [at, lines.length]);
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
    const name = at.querySelector<HTMLElement>(".name");
    const away = (e: PointerEvent) => void (!box.current?.contains(e.target as Node) && !name?.contains(e.target as Node) && onClose());
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
      name?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key, true);
    return () => (document.removeEventListener("pointerdown", away, true), document.removeEventListener("keydown", key, true));
  }, [at, onClose]);
  return (
    <div ref={box} className="demo-peek" role="dialog" aria-label={`Last lines of ${t.name}`} tabIndex={-1} style={{ left }} data-status={chip.status} data-loop={loop ? "" : undefined}>
      <Ink className="peek-ink" box="0 0 100 100" paths={[{ d: INK }]} />
      <div className="peek-head">
        <span className="dot" aria-hidden="true" />
        <span className="name">{`${t.name}${t.port ? ` ${t.port}` : ""}`}</span>
        <span className="state">{loop?.text ?? t.state}</span>
        <button type="button" className="peek-x" title="Close (Esc)" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="peek-lines">
        {lines.length ? (
          lines.map((l, i) => (
            <div key={i} title={l.length > 60 ? l : undefined}>
              {l || " "}
            </div>
          ))
        ) : (
          <div className="none">It hasn't printed anything yet.</div>
        )}
      </div>
      <div className="peek-acts">
        <button type="button" className="peek-act ask" disabled={!lines.length} onClick={onAsk}>
          Ask wat about these lines
        </button>
        <button type="button" className="peek-act restart" title={running ? `Sends Ctrl+C to its tab, waits for the prompt, then types: ${chip.command}` : `Types this into its tab: ${chip.command}`} onClick={onRestart}>
          {restartLabel(chip.command)}
        </button>
      </div>
    </div>
  );
}
