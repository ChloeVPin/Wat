// The agent guard's screen: a coding agent wants to run something risky, and this is what it would
// do, read off this machine before anything runs. Three answers: the safe version (where there is
// one), Deny, Allow. Allow is never the yellow button and never Enter.
//
// What it shows is decided by the host (Electron: the main process, from read-only facts); this side
// draws the view it is handed and sends back a choice for that view's id, nothing else.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "cn";
import type { GuardChoice, GuardItem, GuardPicture, GuardView } from "@wat/tools/risk-view";
import { draw, HL, INK, InkBox, OK, RED, ReturnKey, seedOf, Sketch, SOFT, Tick, type Drawable } from "../ink/ink";
import { Duck, middleEllipsis, type DuckMood, type DuckPose } from "../ink/art";
import { Lede, Page, Title, Words } from "../components/shared";

export type { GuardChoice, GuardView };
/** How a question ended: a click here, or without one (the agent's own prompt asks instead). */
export type GuardOver = { by: "click"; choice: GuardChoice } | { by: "timeout" | "closed" | "gone" };
export type GuardBridge = {
  /** the question waiting on this panel, if one is (asked when the page loads) */
  current(): Promise<GuardView | null>;
  answer(id: string, choice: GuardChoice): Promise<boolean>;
  onAsk(cb: (view: GuardView) => void): () => void;
  onOver(cb: (over: { id: string; how: GuardOver }) => void): () => void;
};
export type GuardState = { view: GuardView; since: number; over: GuardOver | null };

/** The guard's question for this panel, and how it ended. `dismiss` takes the screen off once it is over. */
export function useGuard(bridge: GuardBridge | undefined) {
  const [state, setState] = useState<GuardState | null>(null);
  useEffect(() => {
    if (!bridge) return;
    let live = true;
    const ask = (view: GuardView) => setState((s) => (s?.view.id === view.id ? s : { view, since: Date.now(), over: null }));
    void bridge.current().then((v) => live && v && ask(v), () => {});
    const offAsk = bridge.onAsk(ask);
    // (put away by hand: the person knows, and the next time the panel opens it is not about this any more)
    const offOver = bridge.onOver(({ id, how }) => setState((s) => (s && s.view.id === id ? (how.by === "closed" ? null : { ...s, over: how }) : s)));
    return () => {
      live = false;
      offAsk();
      offOver();
    };
  }, [bridge]);
  const answer = (choice: GuardChoice) => {
    if (!bridge || !state || state.over) return;
    // A click that was already on its way when the question appeared answers nothing.
    if (Date.now() - state.since < 400) return;
    void bridge.answer(state.view.id, choice).catch(() => {});
  };
  return { state, answer, dismiss: () => setState((s) => (s?.over ? null : s)) };
}

function Head({ title, mood, pose, seed }: { title: ReactNode; mood: DuckMood; pose: DuckPose; seed: number }) {
  return (
    <header className="flex items-end justify-between gap-3">
      <Title id="wat-guard-title">{title}</Title>
      <svg viewBox="-40 -58 100 62" className="-mb-1 h-12 w-20 shrink-0" aria-hidden="true">
        <Duck mood={mood} pose={pose} seed={seed} />
      </svg>
    </header>
  );
}

/* ---- The drawing: what would go, in pen ---- */

const LABEL = "font-mono text-[10.5px]";
const cross = (x: number, y: number, r: number, seed: number): Drawable[] => [
  draw.line(x - r, y - r, x + r, y + r, { seed, stroke: RED, strokeWidth: 2, roughness: 1.1 }),
  draw.line(x + r, y - r, x - r, y + r, { seed: seed + 1, stroke: RED, strokeWidth: 2, roughness: 1.1 }),
];
const page = (x: number, y: number, seed: number): Drawable[] => [
  draw.path(`M${x} ${y}h17l9 9v25h-26z`, { seed, strokeWidth: 1.4, roughness: 0.7 }),
  draw.path(`M${x + 17} ${y}v9h9`, { seed, strokeWidth: 1.1, roughness: 0.5 }),
  draw.path(`M${x + 5} ${y + 17}h15M${x + 5} ${y + 23}h15M${x + 5} ${y + 29}h9`, { seed, stroke: SOFT, strokeWidth: 1, roughness: 0.5 }),
];
const folder = (x: number, y: number, seed: number): Drawable[] => [
  draw.path(`M${x} ${y + 6}v24h40v-22h-20l-5 -6h-13z`, { seed, strokeWidth: 1.4, roughness: 0.7 }),
  draw.path(`M${x} ${y + 12}h40`, { seed, stroke: SOFT, strokeWidth: 1, roughness: 0.5 }),
];

/** A small picture of what the command would do: the same names and counts as the words beside it. */
function Picture({ picture: p }: { picture: GuardPicture }) {
  const seed = seedOf(JSON.stringify(p));
  const made = useMemo((): { shapes: Drawable[]; texts: { x: number; y: number; text: string; tone?: "bad" | "soft"; anchor?: "middle" | "end" }[]; h: number; label: string } => {
    const shapes: Drawable[] = [];
    const texts: { x: number; y: number; text: string; tone?: "bad" | "soft"; anchor?: "middle" | "end" }[] = [];
    if (p.kind === "commits") {
      const lost = Math.min(p.lost, 3), ahead = Math.min(p.ahead, 3);
      const x0 = 132, gap = 38, top = 20, bottom = 62;
      // the history both have, then theirs along the top and yours below
      shapes.push(draw.line(x0 - 26, top, x0 + gap + (lost ? lost * gap : 0), top, { seed, strokeWidth: 1.3 }));
      for (let i = 0; i < 2; i++) shapes.push(draw.circle(x0 + i * gap, top, 11, { seed: seed + i, fill: "var(--paper, #fff)", fillStyle: "solid", strokeWidth: 1.4 }));
      for (let i = 0; i < lost; i++) {
        const x = x0 + (2 + i) * gap;
        shapes.push(draw.circle(x, top, 11, { seed: seed + 5 + i, stroke: RED, fill: "var(--paper, #fff)", fillStyle: "solid", strokeWidth: 1.5 }), ...cross(x, top, 9, seed + 9 + i));
      }
      if (ahead) shapes.push(draw.curve([[x0 + gap, top + 6], [x0 + gap + 8, bottom - 8], [x0 + 2 * gap - 6, bottom]], { seed: seed + 20, strokeWidth: 1.3 }), draw.line(x0 + 2 * gap, bottom, x0 + (1 + ahead) * gap, bottom, { seed: seed + 21, strokeWidth: 1.3 }));
      for (let i = 0; i < ahead; i++) shapes.push(draw.circle(x0 + (2 + i) * gap, bottom, 11, { seed: seed + 30 + i, fill: HL, fillStyle: "solid", strokeWidth: 1.4 }));
      texts.push({ x: 0, y: top + 4, text: middleEllipsis(p.there, 15) }, { x: 0, y: bottom + 4, text: "yours", tone: "soft" });
      if (p.lost) texts.push({ x: x0 + (2 + lost) * gap - 8, y: top + 4, text: p.lost > 3 ? `+${p.lost - 3} more, dropped` : "dropped", tone: "bad" });
      if (p.ahead) texts.push({ x: x0 + (2 + ahead) * gap - 8, y: bottom + 4, text: p.ahead > 3 ? `+${p.ahead - 3} more, pushed over` : "pushed over", tone: "soft" });
      return { shapes, texts, h: 78, label: `${p.there}: ${p.lost} commit${p.lost === 1 ? "" : "s"} dropped, ${p.ahead} of yours pushed over` };
    }
    if (p.kind === "files") {
      p.names.forEach((name, i) => {
        const x = 14 + i * 88;
        shapes.push(...page(x + 14, 4, seed + i), ...cross(x + 27, 21, 13, seed + 40 + i));
        texts.push({ x: x + 27, y: 54, text: middleEllipsis(name, 12), anchor: "middle" });
      });
      const more = p.total - p.names.length;
      if (more > 0) texts.push({ x: 378, y: 70, text: `+${more.toLocaleString("en-US")} more`, tone: "soft", anchor: "end" });
      return { shapes, texts, h: more > 0 ? 74 : 60, label: `${p.total} file${p.total === 1 ? "" : "s"} to ${p.verb}` };
    }
    if (p.kind === "folders") {
      p.folders.forEach((f, i) => {
        const x = 8 + i * 124;
        const low = f.stakes === "low";
        shapes.push(...folder(x + 30, 2, seed + i));
        if (low) shapes.push(draw.line(x + 26, 34, x + 74, 6, { seed: seed + 50 + i, stroke: SOFT, strokeWidth: 1.4, roughness: 1.2 }));
        else shapes.push(...cross(x + 50, 19, 14, seed + 50 + i));
        texts.push({ x: x + 50, y: 50, text: middleEllipsis(f.name, 16), anchor: "middle" }, { x: x + 50, y: 64, text: f.size, tone: low ? "soft" : "bad", anchor: "middle" });
      });
      if (p.more > 0) texts.push({ x: 378, y: 80, text: `+${p.more} more`, tone: "soft", anchor: "end" });
      return { shapes, texts, h: p.more > 0 ? 84 : 70, label: p.folders.map((f) => `${f.name}, ${f.size}`).join("; ") };
    }
    // a script from somewhere, straight into a shell
    shapes.push(
      draw.path("M30 40c-14 0 -16 -18 -2 -19c2 -13 22 -15 27 -4c12 -5 22 8 12 16c4 8 -8 12 -14 7z", { seed, strokeWidth: 1.4, roughness: 0.8 }),
      draw.line(92, 30, 196, 30, { seed: seed + 1, stroke: RED, strokeWidth: 1.6 }),
      draw.path("M188 24l9 6l-9 6", { seed: seed + 2, stroke: RED, strokeWidth: 1.6, roughness: 0.6 }),
      draw.rect(210, 8, 120, 44, { seed: seed + 3, strokeWidth: 1.5, roughness: 0.8 }),
      draw.line(210, 19, 330, 19, { seed: seed + 4, stroke: SOFT, strokeWidth: 1 }),
    );
    texts.push({ x: 46, y: 60, text: middleEllipsis(p.host, 20), anchor: "middle" }, { x: 144, y: 22, text: "unread", tone: "bad", anchor: "middle" }, { x: 220, y: 40, text: `$ ${p.root ? "sudo " : ""}${p.shell}` }, { x: 270, y: 66, text: p.root ? "runs as root" : "runs as you", tone: p.root ? "bad" : "soft", anchor: "middle" });
    return { shapes, texts, h: 72, label: `A script from ${p.host}, run by ${p.shell} without being read` };
  }, [p, seed]);
  return (
    <svg viewBox={`0 0 380 ${made.h}`} className="w-full max-w-[380px] overflow-visible" role="img" aria-label={made.label} data-wat-guard-picture={p.kind}>
      <Sketch shapes={made.shapes} />
      {made.texts.map((t, i) => (
        <text key={i} x={t.x} y={t.y} textAnchor={t.anchor ?? "start"} className={LABEL} style={{ fill: t.tone === "bad" ? RED : t.tone === "soft" ? SOFT : INK }}>
          {t.text}
        </text>
      ))}
    </svg>
  );
}

const STAKES = { low: "Low stakes", medium: "Look before it runs", high: "Can't be undone" } as const;

function Item({ item, many }: { item: GuardItem; many: boolean }) {
  return (
    <section className="flex flex-col gap-2.5" data-wat-guard-item={item.kind} data-stakes={item.stakes}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="min-w-0 text-[17px] leading-snug font-semibold text-balance [overflow-wrap:anywhere]">{item.title}</h2>
        <span className={cn("shrink-0 text-[13px] font-semibold whitespace-nowrap", item.stakes === "high" ? "text-pen" : item.stakes === "low" ? "text-ok" : "text-muted-foreground")} data-wat-guard-stakes="">
          {STAKES[item.stakes]}
        </span>
      </div>
      {many && (
        <code className="font-mono text-[12px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">
          <span className="select-none opacity-60" aria-hidden="true">$ </span>
          <Words>{item.segment}</Words>
        </code>
      )}
      {item.picture && <Picture picture={item.picture} />}
      {item.facts.length > 0 && (
        <dl className="flex flex-col gap-1.5">
          {item.facts.map((f, i) => (
            <div key={i} className="flex items-baseline gap-3" data-wat-guard-fact="">
              <dt className={cn("w-[42%] shrink-0 text-[14px] leading-snug text-muted-foreground [overflow-wrap:anywhere]", item.kind === "rm-recursive" || item.kind === "chmod-recursive" ? "font-mono text-[12.5px] text-foreground" : "")}>{f.label}</dt>
              <dd className={cn("min-w-0 flex-1 text-[14px] leading-snug [overflow-wrap:anywhere]", f.code && "font-mono text-[12.5px]", f.tone === "bad" && "font-semibold text-pen", f.tone === "good" && "text-ok")}>{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {item.list && (
        <div className="flex flex-col gap-1.5" data-wat-guard-list="">
          <h3 className="text-[14px] font-semibold">{item.list.label}</h3>
          <ul className="flex flex-col gap-1">
            {item.list.items.map((it, i) => (
              <li key={i} className="flex items-start gap-2 font-mono text-[12.5px] leading-snug [overflow-wrap:anywhere]">
                <span className="mt-[0.55em] h-[1.5px] w-2.5 shrink-0 rounded bg-current opacity-50" aria-hidden="true" />
                <span className="min-w-0">{it}</span>
              </li>
            ))}
            {item.list.more > 0 && <li className="pl-[18px] text-[13px] text-muted-foreground">and {item.list.more.toLocaleString("en-US")} more</li>}
          </ul>
        </div>
      )}
      {item.notes.map((n, i) => (
        <p key={i} className="text-[13.5px] leading-snug text-muted-foreground text-pretty">
          {n}
        </p>
      ))}
    </section>
  );
}

function Big({ children, onClick, primary, danger, hint, ...rest }: { children: ReactNode; onClick: () => void; primary?: boolean; danger?: boolean; hint?: ReactNode } & Record<`data-${string}`, string | undefined>) {
  return (
    <InkBox
      as="button"
      type="button"
      fill={primary ? "hatch" : "none"}
      stroke={danger ? RED : INK}
      weight={primary ? 2 : 1.5}
      radius={12}
      className={cn("flex min-h-12 w-full flex-col justify-center gap-1 px-4 py-2.5 text-left transition-transform duration-100 active:translate-y-px", danger && "text-pen")}
      onClick={onClick}
      data-wat-primary={primary ? "" : undefined}
      data-wat-act=""
      {...rest}
    >
      <span className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 text-[17px] font-semibold text-balance">{children}</span>
        {hint && (
          <span className="shrink-0 text-sm font-normal whitespace-nowrap opacity-60" aria-hidden="true">
            {hint}
          </span>
        )}
      </span>
    </InkBox>
  );
}

/** Seconds left before the question goes back to the agent's own prompt. */
function useLeft(state: GuardState): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (state.over) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [state.over, state.view.id]);
  // (a frozen render, evals/visual.cjs, shows the whole wait: the picture must not depend on when it was taken)
  if (typeof document !== "undefined" && document.documentElement.hasAttribute("data-still")) return state.view.timeoutSec;
  return Math.max(0, Math.ceil(state.view.timeoutSec - (now - state.since) / 1000));
}

export function GuardScreen({ state, onAnswer, onDone }: { state: GuardState; onAnswer: (c: GuardChoice) => void; onDone: () => void }) {
  const { view, over } = state;
  const left = useLeft(state);
  const who = view.agent;
  const Who = who.charAt(0).toUpperCase() + who.slice(1);
  const said = useRef("");
  const command = (
    <InkBox dashed radius={8} weight={1.2} className="flex flex-col gap-1 px-3 py-2" data-wat-guard-command="">
      <code className="font-mono text-[12.5px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
        <span className="select-none opacity-50" aria-hidden="true">$ </span>
        <Words>{view.command}</Words>
      </code>
      <span className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
        in <span className="font-mono text-[12px]">{view.cwd}</span>
      </span>
    </InkBox>
  );
  let body: ReactNode;
  if (over) {
    const done = (primary = true) => (
      <div className="flex">
        <Big primary={primary} onClick={onDone} hint={<ReturnKey />} data-wat-guard-done="">
          Back to the screen
        </Big>
      </div>
    );
    if (over.by === "click" && over.choice === "allow") {
      said.current = `Allowed once. ${Who} runs it now.`;
      body = (
        <>
          <Head title="Allowed, this once" mood="plain" pose="stand" seed={61} />
          {command}
          <Lede>{Who} runs it now. The next risky command is asked about again.</Lede>
          {done()}
        </>
      );
    } else if (over.by === "click" && over.choice === "safe" && view.safe) {
      said.current = `${Who} was told to run the safe version instead.`;
      body = (
        <>
          <Head title="The safe version, then" mood="happy" pose="stand" seed={62} />
          <Lede>
            wat told {who} not to run the original, and to run this instead. It comes back here if it is still risky.
          </Lede>
          <InkBox radius={8} weight={1.4} stroke={OK} className="flex items-start gap-2 px-3 py-2" data-wat-guard-safe-told="">
            <Tick size={15} className="mt-0.5 shrink-0" />
            <code className="min-w-0 font-mono text-[12.5px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]"><Words>{view.safe.command}</Words></code>
          </InkBox>
          <p className="text-[13.5px] leading-snug text-muted-foreground">
            Instead of <span className="font-mono text-[12px] [overflow-wrap:anywhere]"><Words>{view.command}</Words></span>
          </p>
          {done()}
        </>
      );
    } else if (over.by === "click") {
      said.current = `Denied. ${Who} was told why.`;
      body = (
        <>
          <Head title="Denied" mood="happy" pose="stand" seed={63} />
          {command}
          <Lede data-wat-guard-told="">
            Nothing ran. {Who} was told why: it would {view.items.map((i) => i.would).join("; ")}.
          </Lede>
          {done()}
        </>
      );
    } else {
      const why = over.by === "timeout" ? `No answer in ${view.timeoutSec} seconds` : over.by === "gone" ? `${Who} stopped waiting` : "Closed without an answer";
      said.current = `${why}. ${Who}'s own prompt asks instead.`;
      body = (
        <>
          <Head title="Handed back" mood="plain" pose="stand" seed={64} />
          {command}
          <Lede data-wat-guard-told="">
            {why}, so wat allowed nothing: {who}'s own permission prompt asks you instead.
          </Lede>
          {done()}
        </>
      );
    }
  } else {
    const safe = view.safe;
    said.current = `${Who} wants to run: ${view.command}. It would ${view.items.map((i) => i.would).join("; ")}. ${safe ? `Enter: ${safe.label}. ` : "Enter: deny. "}`;
    body = (
      <>
        <Head title={`${Who} wants to run this`} mood={view.stakes === "low" ? "plain" : "worried"} pose="point" seed={60} />
        {command}
        {view.items.map((item, i) => (
          <Item key={i} item={item} many={view.items.length > 1} />
        ))}
        {/* The choices stay in view while the facts above them scroll (styles.css: .wat-guard-dock). */}
        <div className="wat-guard-dock" data-wat-guard-buttons="">
          <div className="flex flex-col gap-2.5">
            {safe && (
              <div className="flex flex-col gap-1.5">
                <Big primary onClick={() => onAnswer("safe")} hint={<ReturnKey />} data-wat-guard-safe="">
                  {safe.label}
                </Big>
                <code className="px-1 font-mono text-[12px] leading-snug [overflow-wrap:anywhere]" data-wat-guard-safe-command="">
                  <span className="select-none opacity-50" aria-hidden="true">$ </span>
                  <Words>{safe.command}</Words>
                </code>
                <p className="px-1 pb-1 text-[13.5px] leading-snug text-muted-foreground text-pretty">{safe.why}</p>
              </div>
            )}
            <div className="flex gap-2.5">
              <Big primary={!safe} onClick={() => onAnswer("deny")} hint={!safe ? <ReturnKey /> : undefined} data-wat-guard-deny="">
                Deny
              </Big>
              <Big danger={view.stakes === "high"} onClick={() => onAnswer("allow")} data-wat-guard-allow="">
                Allow once
              </Big>
            </div>
          </div>
        </div>
        <p className="text-[13.5px] leading-snug text-muted-foreground text-pretty" data-wat-guard-left="">
          {safe ? `The safe version and Deny both stop this command; ${who} is told which, and why. ` : `Deny stops this command; ${who} is told why. `}
          No answer in <span className="tabular-nums" aria-hidden="true">{left}</span>
          <span className="sr-only">{view.timeoutSec}</span> s and {who}'s own prompt asks instead. wat never allows by itself.
        </p>
      </>
    );
  }
  return (
    <Page className="pt-4" aria-labelledby="wat-guard-title" data-wat-guard={over ? (over.by === "click" ? over.choice : over.by) : "asking"} data-stakes={view.stakes}>
      {body}
      <span role="status" aria-live="polite" className="sr-only">
        {said.current}
      </span>
    </Page>
  );
}
