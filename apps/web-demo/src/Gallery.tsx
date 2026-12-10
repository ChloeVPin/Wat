/**
 * ?gallery&id=<example>&theme=dark : one recorded screen rendered through the real Renderer
 * against the demo machine. Used by the visual check (evals/screenshots) and for design review.
 * The failure scenes have their own ids: missing-module, permission, push-rejected, docker, other.
 */
import { useMemo, useState } from "react";
import { EXAMPLES, Duck, Mascot, NodeVersionScene, MissingModuleScene, PermissionScene, PushRejectedScene, DockerScene, OtherScene, type DuckMood, type DuckPose } from "@wat/library";
import { PanelView, type Session } from "@wat/library/host";
import { createSim } from "./sim";
import { SCENARIOS, SCENE_EXAMPLES } from "./scenarios";

/**
 * ?gallery&art&theme=dark[&fixed] : every drawing on one sheet (duck moods and poses, the
 * mascot's states, each failure scene). Click a scene to flip it between before and fixed.
 */
function ArtSheet({ theme, fixed: start }: { theme: "light" | "dark"; fixed: boolean }) {
  const [fixed, setFixed] = useState<Record<string, boolean>>({});
  const moods: DuckMood[] = ["plain", "happy", "wat", "worried", "asleep"];
  const poses: DuckPose[] = ["stand", "point", "pencil", "sweep"];
  const scenes: [string, (f: boolean) => React.ReactNode][] = [
    ["node-version", (f) => <NodeVersionScene have="v18.19.0" need=">=22" next="v22" fixed={f} />],
    ["missing-module", (f) => <MissingModuleScene name="dotenv" fixed={f} />],
    ["permission", (f) => <PermissionScene target="deploy.sh" fixed={f} />],
    ["push-rejected", (f) => <PushRejectedScene ahead={2} behind={3} fixed={f} />],
    ["docker", (f) => <DockerScene fixed={f} />],
    ["other", (f) => <OtherScene word="ENOENT" fixed={f} />],
  ];
  return (
    <div className="wat-root" data-theme={theme} style={{ minHeight: "100vh", padding: 16 }}>
      <section data-art="ducks" style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 4, width: 408 }}>
        {poses.flatMap((pose) =>
          moods.map((mood) => (
            <svg key={pose + mood} viewBox="-40 -58 104 64" aria-label={`${pose} ${mood}`}>
              <Duck mood={mood} pose={pose} seed={11} />
            </svg>
          )),
        )}
      </section>
      <section data-art="mascot" style={{ display: "flex", gap: 14, padding: "12px 0" }}>
        {(["idle", "writing", "happy", "worried", "look", "asleep"] as const).map((s) => (
          <Mascot key={s} state={s} size={64} />
        ))}
      </section>
      {scenes.map(([id, render]) => {
        const f = fixed[id] ?? start;
        return (
          <section key={id} data-art={id} style={{ width: 408, padding: "6px 0" }} onClick={() => setFixed((m) => ({ ...m, [id]: !f }))}>
            {render(f)}
          </section>
        );
      })}
    </div>
  );
}

export function Gallery() {
  const q = new URLSearchParams(location.search);
  return q.has("art") ? <ArtSheet theme={(q.get("theme") as "light" | "dark") ?? "light"} fixed={q.has("fixed")} /> : <Screen />;
}

function Screen() {
  const q = new URLSearchParams(location.search);
  const id = q.get("id") ?? "port";
  const theme = (q.get("theme") as "light" | "dark") ?? "light";
  const cut = Number(q.get("cut") ?? "1"); // 0..1 fraction of the program, to inspect mid-stream states
  const example = EXAMPLES.find((e) => e.id === id) ?? SCENE_EXAMPLES.find((e) => e.id === id) ?? EXAMPLES[0]!;
  const sim = useMemo(() => {
    const s = createSim();
    SCENARIOS.find((x) => x.id === id)?.setup(s);
    // A failure screen can rerun its command, so the demo machine needs it in its history.
    const last = example.context.last;
    if (last.historyId && last.exit) s.record(last.historyId, last.cmd ?? "", last.cwd, last.exit, last.output ?? "");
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
  // &error=nokey | fail | cut : the screens for a missing key, a failed request, a stream cut short.
  const error = q.get("error");
  const cutShort = error === "cut";
  const lang = error && !cutShort ? "" : cutShort ? example.lang.slice(0, Math.floor(example.lang.length * 0.55)) : cut >= 1 ? example.lang : example.lang.slice(0, Math.floor(example.lang.length * cut));
  const message =
    error === "nokey" ? 'No API key yet. Add {"apiKey": "…", "model": "…"} to ~/.wat/config.json and try again, or set WAT_API_KEY and WAT_MODEL and restart wat.'
    : error === "fail" ? "The model didn't answer (HTTP 502). Nothing on your machine changed."
    : error ? "The stream ended early." : null;
  const session: Session | null = q.has("idle") ? null : {
    id: `g_${id}`, question: example.context.question, context: example.context, raw: lang, lang, streaming: !error && cut < 1, source: "recorded", model: null, error: message, startedAt: 0, firstPaintMs: null, state: undefined,
  };
  return (
    <div className="demo demo--gallery" data-theme={theme}>
      <aside className="demo-panel is-open">
        <PanelView session={session} depth={1} toolProvider={tools} theme={theme} onAsk={() => {}} onBack={() => {}} />
      </aside>
    </div>
  );
}
