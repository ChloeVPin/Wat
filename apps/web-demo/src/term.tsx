/**
 * The pieces of wat's terminal window, drawn for the demo page as the desktop app draws them
 * (apps/panel/src/renderer/terminal.css, term-ink.ts, term-services.ts): the tab strip, the lines
 * with their gutter (a stroke of red pen beside a failed command, the duck when wat caught it),
 * links in the output, and the services strip. Nothing here runs anything: it is all the page's.
 */
import { memo, useEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";
import { chipText } from "@wat/tools/services";
import type { TermLine } from "./sim";

/* ── pen strokes: the terminal page's own (term-ink.ts), as path data ── */
function rng(seed: number): () => number {
  let a = (seed | 0) + 0x6d2b79f5;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export type P = [number, number];
const f = (n: number) => n.toFixed(1);
function pass(points: P[], rand: () => number, wobble: number): string {
  const j = () => (rand() - 0.5) * 2 * wobble;
  const pts = points.map(([x, y]): P => [x + j(), y + j()]);
  let d = `M${f(pts[0]![0])} ${f(pts[0]![1])}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]!;
    const [x1, y1] = pts[i]!;
    d += `C${f(x0 + (x1 - x0) * 0.35 + j())} ${f(y0 + (y1 - y0) * 0.35 + j())} ${f(x0 + (x1 - x0) * 0.65 + j())} ${f(y0 + (y1 - y0) * 0.65 + j())} ${f(x1)} ${f(y1)}`;
  }
  return d;
}
/** A hand-drawn stroke through `points`: two passes that don't quite agree. */
export function stroke(points: P[], seed: number, wobble = 0.8): string {
  const rand = rng(seed);
  return `${pass(points, rand, wobble)}${pass(points, rand, wobble * 0.7)}`;
}
const seedOf = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7);
export function Ink({ className, box, paths }: { className: string; box: string; paths: { d: string; className?: string }[] }) {
  return (
    <svg className={className} viewBox={box} preserveAspectRatio="none" aria-hidden="true">
      {paths.map((p, i) => (
        <path key={i} d={p.d} className={p.className} />
      ))}
    </svg>
  );
}

/** The terminal's small duck (the gutter, a crashed chip): flat, as the desktop app's. */
export function TermDuck() {
  return (
    <svg viewBox="-34 -53 81 57" aria-hidden="true">
      <path className="body" d="M-31 -25C-25 -21 -15 -18 -5 -19C0 -19.5 2 -21 2 -25C-1 -37 5 -50 17 -50C28 -50 33 -42 32 -34C31.5 -29 29 -26 26 -24C33 -19 33 -6 24 -2C16 1.5 -12 1.5 -20 -1.5C-28 -5 -33 -14 -31 -25Z" />
      <path className="beak" d="M30.5 -38.5C35 -41.5 42 -40.5 44.5 -36C42.5 -31.5 36 -30.5 30.5 -31.5Z" />
      <path className="wing" d="M8 -13C3 -18.5 -9 -18.5 -17 -12C-9 -5.5 2 -6 8 -13Z" />
      <circle className="eye" cx="22" cy="-39" r="3.4" />
    </svg>
  );
}

/* ── tabs ── */
/** tap: what the tab's agent asked, while it waits on you (agents tap you; shown on a tab behind) */
export type TabView = { id: string; title: string; state: "idle" | "running" | "failed"; closable: boolean; tap?: string | null };

export function TabStrip({ tabs, front, onFront, onClose, onNew, canNew }: { tabs: TabView[]; front: string; onFront: (id: string) => void; onClose: (id: string) => void; onNew: () => void; canNew: boolean }) {
  const move = (e: React.KeyboardEvent, i: number) => {
    const to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
    if (to === null) return;
    const t = tabs[(to + tabs.length) % tabs.length]!;
    e.preventDefault();
    onFront(t.id);
    requestAnimationFrame(() => document.getElementById(`demo-tab-${t.id}`)?.focus());
  };
  const rule = useMemo(() => stroke(Array.from({ length: 13 }, (_, i): P => [(i / 12) * 1200, 2]), 3, 0.6), []);
  return (
    <div className="demo-tabs">
      <div className="demo-tablist" role="tablist" aria-label="Terminals">
        {tabs.map((t, i) => (
          <div key={t.id} className="demo-tab" data-state={t.state} data-front={t.id === front || undefined} data-agent={(t.tap && t.id !== front && "blocked") || undefined}>
            <Ink
              className="tab-ink"
              box="0 0 100 30"
              paths={[
                { d: stroke([[1.5, 30], [2.5, 8], [5, 3.5], [50, 3], [95, 3.5], [97.5, 8], [98.5, 30]], seedOf(t.id) * 13, 0.5), className: "edge" },
                { d: stroke([[7, 26.5], [35, 27], [65, 26.3], [93, 26.8]], seedOf(t.id) * 13 + 7, 0.45), className: "under" },
              ]}
            />
            <button
              type="button"
              role="tab"
              id={`demo-tab-${t.id}`}
              className="demo-tab-pick"
              aria-selected={t.id === front}
              aria-controls="demo-term-body"
              tabIndex={t.id === front ? 0 : -1}
              onClick={(e) => (e.stopPropagation(), onFront(t.id))}
              aria-keyshortcuts={t.closable ? "Delete" : undefined}
              title={t.tap ?? undefined}
              onKeyDown={(e) => {
                if (e.key !== "Delete" || !t.closable) return move(e, i);
                e.preventDefault();
                onClose(t.id);
                const next = tabs[i + 1] ?? tabs[i - 1];
                if (next) requestAnimationFrame(() => document.getElementById(`demo-tab-${next.id}`)?.focus());
              }}
            >
              <span className="dot" aria-hidden="true" />
              {t.tap && t.id !== front && (
                <span className="tap" aria-hidden="true">
                  <TermDuck />
                </span>
              )}
              <span className="name">{t.title}</span>
              {t.state !== "idle" && <span className="demo-sr">{t.tap ? `, ${t.tap}` : t.state === "failed" ? ", last command failed" : ", running"}</span>}
            </button>
            {t.closable && (
              // (a tablist holds only tabs: the cross is for the mouse, and Delete on the tab is its key)
              <button type="button" className="x" aria-hidden="true" tabIndex={-1} title={`Close tab ${t.title}`} onClick={(e) => (e.stopPropagation(), onClose(t.id))}>
                ×
              </button>
            )}
          </div>
        ))}
      </div>
      {canNew && (
        <button type="button" className="demo-tab-new" aria-label="New tab" onClick={(e) => (e.stopPropagation(), onNew())}>
          +
        </button>
      )}
      <Ink className="rule-ink" box="0 0 1200 4" paths={[{ d: rule }]} />
    </div>
  );
}

/* ── lines ── */
export type DuckState = "caught" | "drawing" | "ready" | "alert" | "calm" | "fixed";
export type Line = TermLine & {
  key: string;
  /** a command: the folder its prompt names */
  dir?: string;
  /** a command that failed: a stroke of red pen in the gutter */
  failed?: boolean;
  /** …and wat caught it: the duck stands beside it (or, beside a clone, it looked inside: alert or calm) */
  duck?: DuckState;
  /** what the duck says, when it isn't about a failure */
  says?: string;
};
export type TermLink = { kind: "port"; port: number } | { kind: "pid"; pid: number } | { kind: "path"; path: string; line: number };

// A port after a host, a pid in an obvious place, a path with a line number. (Versions, times of
// day and hashes are left alone, as in the app: only these shapes are links.)
const LINKS = /((?:https?:\/\/)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0)):(\d{2,5})\/?|\b(pid|PID:?) (\d{2,7})\b|((?:\.{0,2}\/)?(?:[\w.@-]+\/)+[\w.@-]+\.(?:tsx?|jsx?|mjs|cjs|json|py|rs|go|sh|css|md)):(\d+)(?::\d+)?/g;
const says = (l: TermLink) => (l.kind === "port" ? `port ${l.port}: click to see who holds it` : l.kind === "pid" ? `pid ${l.pid}: click to see what it is` : `${l.path}:${l.line}: click to open it in your editor`);

function linked(text: string, onLink: (l: TermLink) => void): ReactNode {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(LINKS)) {
    const link: TermLink = m[2] ? { kind: "port", port: Number(m[2]) } : m[4] ? { kind: "pid", pid: Number(m[4]) } : { kind: "path", path: m[5]!, line: Number(m[6]) };
    if (link.kind === "port" && (link.port < 1 || link.port > 65535)) continue;
    out.push(text.slice(at, m.index));
    const shown = m[0];
    const steps = Math.max(2, Math.round(shown.length / 4));
    out.push(
      <button key={m.index} type="button" className="demo-link" data-link={link.kind} onClick={(e) => (e.stopPropagation(), onLink(link))}>
        {shown}
        <Ink className="under" box={`0 0 ${shown.length * 8} 6`} paths={[{ d: stroke(Array.from({ length: steps + 1 }, (_, i): P => [(i / steps) * shown.length * 8, 3]), seedOf(shown), 0.7) }]} />
        <span className="tip" role="tooltip">
          <span className="demo-sr">, </span>
          {says(link)}
        </span>
      </button>,
    );
    at = m.index + shown.length;
  }
  if (!out.length) return text || " ";
  out.push(text.slice(at));
  return out;
}

const duckSays = (state: DuckState, key: string) =>
  state === "fixed" ? "That fix worked." : state === "ready" ? `wat has the fix drawn. Click, or ${key}` : state === "drawing" ? `wat is drawing the fix. Click, or ${key}` : `wat caught this. Click, or ${key}`;

/**
 * A fix that worked (the panel's useFixed says wat:fixed): the duck comes back beside the failure it
 * fixed and hops once, then stays. (The rerun that was part of the fix took the duck off, as any new
 * command does, so the last failure caught is kept here.)
 */
export function useFixedDuck(
  caught: RefObject<{ tab: string; key: string } | null>,
  shown: RefObject<{ key: string; session: string | null } | null>,
  patch: (tab: string, fn: (t: { lines: Line[] }) => { lines: Line[] }) => void,
) {
  const last = useRef<{ tab: string; key: string } | null>(null);
  useEffect(() => void (caught.current && (last.current = caught.current)));
  useEffect(() => {
    // (only when the screen that worked is the one opened from that duck: a port's Stop is not its fix)
    const hop = (e: Event) => {
      const c = caught.current ?? last.current;
      const s = shown.current;
      if (c && s && s.key === c.key && s.session === (e as CustomEvent<{ screen?: string }>).detail?.screen)
        patch(c.tab, (t) => ({ lines: t.lines.map((l) => (l.key === c.key ? { ...l, duck: "fixed" as const } : l)) }));
    };
    window.addEventListener("wat:fixed", hop);
    return () => window.removeEventListener("wat:fixed", hop);
  }, [caught, shown, patch]);
}

export const Lines = memo(function Lines({ lines, fixKey, onDuck, onLink }: { lines: Line[]; fixKey: string; onDuck: (key: string, byKey: boolean) => void; onLink: (l: TermLink) => void }) {
  return (
    <>
      {lines.map((l) => (
        <div key={l.key} className={`demo-line is-${l.kind}${l.failed ? " wat-failed" : ""}`}>
          {l.duck && (
            <button type="button" className="term-duck" data-state={l.duck} title={l.says ? `${l.says} Click, or ${fixKey}` : duckSays(l.duck, fixKey)} aria-label={l.says ? `${l.says} Click, or ${fixKey}` : duckSays(l.duck, fixKey)} aria-keyshortcuts="Control+. Meta+." onClick={(e) => (e.stopPropagation(), onDuck(l.key, e.detail === 0))}>
              <TermDuck />
            </button>
          )}
          {l.kind === "cmd" && (
            <span className="demo-ps1">
              {l.dir} ${" "}
            </span>
          )}
          {l.kind === "cmd" ? l.text : linked(l.text, onLink)}
          {l.failed && <span className="demo-sr"> (failed)</span>}
        </div>
      ))}
    </>
  );
});

/**
 * A rubber duck's squeak, made on the page (no sound file), as the app's terminal makes it
 * (apps/panel/src/renderer/terminal.ts): two short chirps that rise and fall.
 */
let audio: AudioContext | null = null;
export function squeak() {
  try {
    audio ??= new AudioContext();
    void audio.resume();
    const now = audio.currentTime + 0.02;
    for (const [at, low, high] of [[0, 820, 1480], [0.17, 900, 1620]] as const) {
      const o = audio.createOscillator();
      const tone = audio.createBiquadFilter();
      const g = audio.createGain();
      o.type = "square";
      tone.type = "lowpass";
      tone.frequency.value = 3200;
      o.frequency.setValueAtTime(low, now + at);
      o.frequency.exponentialRampToValueAtTime(high, now + at + 0.06);
      o.frequency.exponentialRampToValueAtTime(low * 0.92, now + at + 0.13);
      g.gain.setValueAtTime(0.0001, now + at);
      g.gain.exponentialRampToValueAtTime(0.07, now + at + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.14);
      o.connect(tone).connect(g).connect(audio.destination);
      o.start(now + at);
      o.stop(now + at + 0.15);
    }
  } catch {
    // no sound here: the duck still stands there
  }
}

/* ── the services strip ── */
export type Svc = {
  id: string; tab: string; kind: "server" | "watcher"; name: string; port: number | null; status: "starting" | "up" | "crashed" | "stopped";
  exitCode: number | null; startedAt: number; pid: number | null; command: string; cwd: string;
  /** its name opens a peek at its last lines (peek.tsx) */
  peek?: boolean;
  /** it keeps restarting: the words its chip says, until a minute after the last time */
  loop?: { count: number; text: string; until: number } | null;
};
export type SvcAction = "open" | "stop" | "restart" | "dismiss" | "fix" | "front";

const chipInk = (seed: number) => stroke([[3, 2.4], [50, 2], [97, 2.5], [98.7, 5.5], [98.8, 20.5], [97.2, 23.6], [50, 24], [2.8, 23.5], [1.3, 20.5], [1.2, 5.5], [3, 2.4]], seed, 0.45);

export function Services({ list, now, onAct, onPeek, peeked }: { list: Svc[]; now: number; onAct: (id: string, action: SvcAction) => void; onPeek?: (id: string, at: HTMLElement) => void; peeked?: string | null }) {
  if (!list.length) return null;
  return (
    <div className="demo-services" role="toolbar" aria-label="Running from this terminal">
      {list.map((c) => {
        const t = chipText({ ...c, endedAt: null, ports: [], container: undefined } as unknown as Parameters<typeof chipText>[0], now);
        const ended = c.status === "crashed" || c.status === "stopped";
        const act = (a: SvcAction) => (e: React.MouseEvent) => (e.stopPropagation(), onAct(c.id, a));
        // (one that keeps restarting says so in the red pen, and holds still while it does)
        const loop = c.loop && now < c.loop.until ? c.loop : null;
        const state = loop?.text ?? t.state;
        return (
          <div key={c.id} className="chip" role="group" data-status={c.status} data-loop={loop ? "" : undefined} data-id={c.id} aria-label={`${t.name} ${t.port} ${state}`.replace(/\s+/g, " ")} title={`${c.command}\n${c.kind}${c.pid !== null ? `, pid ${c.pid}` : ""}${c.port !== null ? `, port ${c.port}` : ""}`} onClick={act("front")}>
            <Ink className="chip-ink" box="0 0 100 26" paths={[{ d: chipInk(seedOf(c.id)) }]} />
            {c.status === "crashed" && (
              <button type="button" className="term-duck chip-duck" data-state="ready" title="wat can look at this crash. Click for the fix" aria-label={`Fix ${c.name}: crashed${c.exitCode !== null ? `, exit ${c.exitCode}` : ""}`} onClick={act("fix")}>
                <TermDuck />
              </button>
            )}
            <span className="dot" aria-hidden="true" />
            {onPeek && c.peek ? (
              <button type="button" className="name" title="Its last lines" aria-haspopup="dialog" aria-expanded={peeked === c.id} onClick={(e) => (e.stopPropagation(), onPeek(c.id, e.currentTarget.closest<HTMLElement>(".chip")!))}>
                {t.name}
              </button>
            ) : (
              <span className="name">{t.name}</span>
            )}
            <span className="port">{t.port}</span>
            <span className="state">{state}</span>
            <span className="acts">
              {!ended && c.port !== null && (
                <button type="button" className="act open" title={`Open http://localhost:${c.port} in your browser`} aria-label={`Open ${c.name}`} onClick={act("open")}>
                  Open
                </button>
              )}
              {ended && (
                <button type="button" className="act restart" title={`Types this back into its tab: ${c.command}`} aria-label={`Restart ${c.name}`} onClick={act("restart")}>
                  Restart
                </button>
              )}
              {!ended && (
                <button type="button" className="act stop" title={c.pid !== null ? `Stop pid ${c.pid}: wat's panel asks first` : "Stop: wat's panel asks first"} aria-label={`Stop ${c.name}`} onClick={act("stop")}>
                  Stop
                </button>
              )}
              {ended && (
                <button type="button" className="act x" title="Dismiss" aria-label={`Dismiss ${c.name}`} onClick={act("dismiss")}>
                  ×
                </button>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}
