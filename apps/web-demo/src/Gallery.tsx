/**
 * ?gallery&id=<example>&theme=dark : one recorded screen rendered through the real Renderer
 * against the demo machine. Used by the visual check (evals/screenshots) and for design review.
 */
import { useEffect, useMemo, useState } from "react";
import { EXAMPLES } from "@wat/library";
import { PanelView, type Session } from "@wat/library/host";
import { createSim } from "./sim";
import { SCENARIOS } from "./scenarios";

export function Gallery() {
  const q = new URLSearchParams(location.search);
  const id = q.get("id") ?? "port";
  const theme = (q.get("theme") as "light" | "dark") ?? "light";
  const cut = Number(q.get("cut") ?? "1"); // 0..1 fraction of the program, to inspect mid-stream states
  const example = EXAMPLES.find((e) => e.id === id) ?? EXAMPLES[0];
  const sim = useMemo(() => {
    const s = createSim();
    SCENARIOS.find((x) => x.id === id)?.setup(s);
    if (id === "port" || id === "node-version") s.record(example.context.last.historyId ?? "h", example.context.last.cmd ?? "", example.context.last.cwd, 1, example.context.last.output ?? "");
    return s;
  }, [id, example]);
  const tools = useMemo(() => {
    if (!q.has("log")) return sim.tools;
    return Object.fromEntries(Object.entries(sim.tools).map(([k, f]) => [k, async (a: Record<string, unknown>) => {
      console.log("TOOL", k, JSON.stringify(a).slice(0, 200));
      try { const r = await f(a); console.log("TOOL-OK", k, JSON.stringify(r).slice(0, 120)); return r; } catch (e) { console.log("TOOL-ERR", k, String(e)); throw e; }
    }]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sim]);
  const [n, setN] = useState(0);
  useEffect(() => setN((x) => x + 1), []);
  const lang = cut >= 1 ? example.lang : example.lang.slice(0, Math.floor(example.lang.length * cut));
  const session: Session = {
    id: `g_${id}_${n}`, question: example.context.question, context: example.context, raw: lang, lang, streaming: cut < 1, source: "recorded", model: null, error: null, startedAt: 0, firstPaintMs: null, state: undefined,
  };
  return (
    <div className="demo demo--gallery" data-theme={theme}>
      <aside className="demo-panel is-open">
        <PanelView session={session} depth={1} toolProvider={tools} theme={theme} onAsk={() => {}} onBack={() => {}} />
      </aside>
    </div>
  );
}
