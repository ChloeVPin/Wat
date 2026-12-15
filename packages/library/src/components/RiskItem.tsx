// One risky part of a command, drawn and said: what the agent guard shows for each, and `wat if`.
import { useMemo } from "react";
import { cn } from "../cn";
import type { GuardItem, GuardPicture } from "@wat/tools/risk-view";
import { draw, HL, INK, RED, seedOf, Sketch, SOFT, type Drawable, MARKER, PEN, FINE, LOOSE, STEADY } from "../ink/ink";
import { middleEllipsis } from "../ink/art";
import { Words } from "./shared";

/* ---- The drawing: what would go, in pen ---- */

const LABEL = "font-mono text-note";
const cross = (x: number, y: number, r: number, seed: number): Drawable[] => [
  draw.line(x - r, y - r, x + r, y + r, { seed, stroke: RED, strokeWidth: MARKER, roughness: LOOSE }),
  draw.line(x + r, y - r, x - r, y + r, { seed: seed + 1, stroke: RED, strokeWidth: MARKER, roughness: LOOSE }),
];
const page = (x: number, y: number, seed: number): Drawable[] => [
  draw.path(`M${x} ${y}h17l9 9v25h-26z`, { seed, strokeWidth: PEN, roughness: LOOSE }),
  draw.path(`M${x + 17} ${y}v9h9`, { seed, strokeWidth: FINE, roughness: STEADY }),
  draw.path(`M${x + 5} ${y + 17}h15M${x + 5} ${y + 23}h15M${x + 5} ${y + 29}h9`, { seed, stroke: SOFT, strokeWidth: FINE, roughness: STEADY }),
];
const folder = (x: number, y: number, seed: number): Drawable[] => [
  draw.path(`M${x} ${y + 6}v24h40v-22h-20l-5 -6h-13z`, { seed, strokeWidth: PEN, roughness: LOOSE }),
  draw.path(`M${x} ${y + 12}h40`, { seed, stroke: SOFT, strokeWidth: FINE, roughness: STEADY }),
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
      shapes.push(draw.line(x0 - 26, top, x0 + gap + (lost ? lost * gap : 0), top, { seed, strokeWidth: FINE }));
      for (let i = 0; i < 2; i++) shapes.push(draw.circle(x0 + i * gap, top, 11, { seed: seed + i, fill: "var(--paper, #fff)", fillStyle: "solid", strokeWidth: PEN }));
      for (let i = 0; i < lost; i++) {
        const x = x0 + (2 + i) * gap;
        shapes.push(draw.circle(x, top, 11, { seed: seed + 5 + i, stroke: RED, fill: "var(--paper, #fff)", fillStyle: "solid", strokeWidth: PEN }), ...cross(x, top, 9, seed + 9 + i));
      }
      if (ahead) shapes.push(draw.curve([[x0 + gap, top + 6], [x0 + gap + 8, bottom - 8], [x0 + 2 * gap - 6, bottom]], { seed: seed + 20, strokeWidth: FINE }), draw.line(x0 + 2 * gap, bottom, x0 + (1 + ahead) * gap, bottom, { seed: seed + 21, strokeWidth: FINE }));
      for (let i = 0; i < ahead; i++) shapes.push(draw.circle(x0 + (2 + i) * gap, bottom, 11, { seed: seed + 30 + i, fill: HL, fillStyle: "solid", strokeWidth: PEN }));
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
        if (low) shapes.push(draw.line(x + 26, 34, x + 74, 6, { seed: seed + 50 + i, stroke: SOFT, strokeWidth: PEN, roughness: LOOSE }));
        else shapes.push(...cross(x + 50, 19, 14, seed + 50 + i));
        texts.push({ x: x + 50, y: 50, text: middleEllipsis(f.name, 16), anchor: "middle" }, { x: x + 50, y: 64, text: f.size, tone: low ? "soft" : "bad", anchor: "middle" });
      });
      if (p.more > 0) texts.push({ x: 378, y: 80, text: `+${p.more} more`, tone: "soft", anchor: "end" });
      return { shapes, texts, h: p.more > 0 ? 84 : 70, label: p.folders.map((f) => `${f.name}, ${f.size}`).join("; ") };
    }
    // a script from somewhere, straight into a shell
    shapes.push(
      draw.path("M30 40c-14 0 -16 -18 -2 -19c2 -13 22 -15 27 -4c12 -5 22 8 12 16c4 8 -8 12 -14 7z", { seed, strokeWidth: PEN, roughness: LOOSE }),
      draw.line(92, 30, 196, 30, { seed: seed + 1, stroke: RED, strokeWidth: PEN }),
      draw.path("M188 24l9 6l-9 6", { seed: seed + 2, stroke: RED, strokeWidth: PEN, roughness: STEADY }),
      draw.rect(210, 8, 120, 44, { seed: seed + 3, strokeWidth: PEN, roughness: LOOSE }),
      draw.line(210, 19, 330, 19, { seed: seed + 4, stroke: SOFT, strokeWidth: FINE }),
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

/**
 * One risky part of a command and what it would do: title and stakes, the picture, the facts, the
 * names of what would go, the notes. The agent guard's screen and `wat if`'s draw it the same way.
 * `brief`: only the title, stakes and notes (a drawing beside it already shows the rest).
 */
export function RiskItem({ item, many, brief }: { item: GuardItem; many: boolean; brief?: boolean }) {
  return (
    <section className="flex flex-col gap-2.5" data-wat-guard-item={item.kind} data-stakes={item.stakes}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="min-w-0 text-body leading-snug font-semibold text-balance [overflow-wrap:anywhere]">{item.title}</h2>
        <span className={cn("shrink-0 text-label font-semibold whitespace-nowrap", item.stakes === "high" ? "text-pen" : item.stakes === "low" ? "text-ok" : "text-muted-foreground")} data-wat-guard-stakes="">
          {STAKES[item.stakes]}
        </span>
      </div>
      {many && (
        <code className="font-mono text-note leading-snug text-muted-foreground [overflow-wrap:anywhere]">
          <span className="select-none opacity-60" aria-hidden="true">$ </span>
          <Words>{item.segment}</Words>
        </code>
      )}
      {!brief && item.picture && <Picture picture={item.picture} />}
      {!brief && item.facts.length > 0 && (
        <dl className="flex flex-col gap-1.5">
          {item.facts.map((f, i) => (
            <div key={i} className="flex items-baseline gap-3" data-wat-guard-fact="">
              <dt className={cn("w-[42%] shrink-0 text-label leading-snug text-muted-foreground [overflow-wrap:anywhere]", item.kind === "rm-recursive" || item.kind === "chmod-recursive" ? "font-mono text-note text-foreground" : "")}>{f.label}</dt>
              <dd className={cn("min-w-0 flex-1 text-label leading-snug [overflow-wrap:anywhere]", f.code && "font-mono text-note", f.tone === "bad" && "font-semibold text-pen", f.tone === "good" && "text-ok")}>{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {!brief && item.list && (
        <div className="flex flex-col gap-1.5" data-wat-guard-list="">
          <h3 className="text-label font-semibold">{item.list.label}</h3>
          <ul className="flex flex-col gap-1">
            {item.list.items.map((it, i) => (
              <li key={i} className="flex items-start gap-2 font-mono text-note leading-snug [overflow-wrap:anywhere]">
                <span className="mt-[0.55em] h-[1.5px] w-2.5 shrink-0 rounded bg-current opacity-50" aria-hidden="true" />
                <span className="min-w-0">{it}</span>
              </li>
            ))}
            {item.list.more > 0 && <li className="pl-[18px] text-label text-muted-foreground">and {item.list.more.toLocaleString("en-US")} more</li>}
          </ul>
        </div>
      )}
      {item.notes.map((n, i) => (
        <p key={i} className="text-label leading-snug text-muted-foreground text-pretty">
          {n}
        </p>
      ))}
    </section>
  );
}
