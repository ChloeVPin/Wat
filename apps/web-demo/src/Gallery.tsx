/**
 * ?gallery&id=<example>&theme=dark : one recorded screen rendered through the real Renderer
 * against the demo machine. Used by the visual check (evals/visual.cjs), the flow checks
 * (evals/flows.cjs) and for design review.
 * The failure scenes have their own ids: missing-module, permission, push-rejected, docker, other.
 * "how?" on copy buttons has gallery-only ids (not in __watGallery.ids): how-venv, how-sudo, how-pipe, how-list, how-unknown, how-none.
 * So has the field guide: guide-home, guide-cover, guide-page, guide-entry, guide-empty, guide-empty-page,
 * guide-done, guide-error, guide-loading (with &hang-tool=field_guide), guide-more. Every state's guide is
 * its own, in memory (scenarios.ts guideSeed): the gallery never reads or writes the page's.
 * Plans: "plan" is a recorded example; plan-long (six steps) and plan-fine (its port already free) are gallery-only.
 * Your turn: turn-offer, turn-pledged, turn-card, turn-shown, turn-missed, turn-wrong, turn-failed, turn-typed,
 * turn-again, turn-long, turn-keys (scenarios.ts TURN_STATES), gallery-only. Where the person types something,
 * it is typed into the demo terminal the first time the card looks, and the card hears it from the record.
 *
 * ?gallery&host=<id> : the desktop app's own screens with fixed data (hostScreens.tsx): the agent guard.
 *
 * Test switches (any page):
 *   &still                  every animation jumps to its last frame (html[data-still], styles.css)
 *   &log                    tool calls, asks and the demo machine's state on window.__watGallery
 *   &fail-tool=a,b          those tools fail on the demo machine without touching it
 *   &fail-as=result         ...by answering {ok: false, message} instead of throwing
 *   &fail-msg=<text>        ...with this message
 *   &hang-tool=a,b          those tools never answer (a read still on its way: "how?" while the pid isn't known)
 *   &empty-files            file reads come back empty (design review of empty states)
 *   &partial-size           folder_size comes back partial (design review)
 *
 * &bare : the panel fills the page, with no margin or shadow (the landing page shows one: landing/FixPanel.tsx).
 */
import { useLayoutEffect, useMemo, useState } from "react";
import { EXAMPLES, Duck, Mascot, PortScene, NodeVersionScene, MissingModuleScene, PermissionScene, PushRejectedScene, DockerScene, OtherScene, type DuckMood, type DuckPose } from "@wat/library";
import { currentChain, PanelView, type Session } from "@wat/library/host";
import { asksFirst, isMutation, TOOL_NAMES } from "@wat/tools/specs";
import { createSim, memoryGuide, type Sim } from "./sim";
import { GUIDE_EXAMPLES, guideSeed, HOW_EXAMPLES, PLAN_EXAMPLES, SCENARIOS, SCENE_EXAMPLES, TURN_EXAMPLES, turnState } from "./scenarios";
import { showEntryOpen } from "@wat/library";
import { HostScreen } from "./hostScreens";

type Tools = Record<string, (args: Record<string, unknown>) => Promise<unknown>>;
type Call = { tool: string; args: Record<string, unknown>; ok: boolean | null; error?: string; result?: unknown; at: number };
/** What a test can read from the page (window.__watGallery). */
type GalleryProbe = {
  ids: string[];
  tools: { name: string; mutation: boolean; destructive: boolean }[];
  calls?: Call[];
  asks?: string[];
  backs?: number;
  machine?: Sim["state"];
};
const probe = (): GalleryProbe => {
  const w = window as unknown as { __watGallery?: GalleryProbe };
  return (w.__watGallery ??= {
    ids: [...EXAMPLES, ...SCENE_EXAMPLES].map((e) => e.id),
    // (destructive: asks first, the new fixes that edit a project or leave the machine included)
    tools: TOOL_NAMES.map((name) => ({ name, mutation: isMutation(name), destructive: asksFirst(name) })),
  });
};

/**
 * The demo machine's tools as a test asked for them: named ones fail before they touch the
 * machine (so a screen has to own up to a failure the machine didn't have), and every call is
 * recorded with its arguments and how it ended.
 */
function testTools(tools: Tools, q: URLSearchParams): Tools {
  // "tool" fails every call; "tool#2" only its second (a chain's later step, a screen's second button).
  const spec = (q.get("fail-tool") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const failing = new Set(spec.map((s) => s.split("#")[0]!));
  const only = new Map(spec.filter((s) => s.includes("#")).map((s) => [s.split("#")[0]!, Number(s.split("#")[1]) || 1] as const));
  const seen = new Map<string, number>();
  const asResult = q.get("fail-as") === "result";
  const message = (tool: string) => q.get("fail-msg") || `${tool} failed on the demo machine (simulated).`;
  const log = q.has("log");
  const hanging = new Set((q.get("hang-tool") ?? "").split(",").map((s) => s.trim()).filter(Boolean));
  if (!failing.size && !log && !hanging.size) return tools;
  const calls = log ? (probe().calls ??= []) : null;
  const copy = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  return Object.fromEntries(
    Object.entries(tools).map(([tool, f]) => [
      tool,
      async (args: Record<string, unknown>) => {
        // (not recorded: a check waiting for every call to answer would wait for ever)
        if (hanging.has(tool)) return new Promise<never>(() => {});
        const call: Call = { tool, args: copy(args) ?? {}, ok: null, at: Math.round(performance.now()) };
        calls?.push(call);
        if (log) console.log("TOOL", tool, JSON.stringify(args).slice(0, 200));
        try {
          seen.set(tool, (seen.get(tool) ?? 0) + 1);
          if (failing.has(tool) && (!only.has(tool) || only.get(tool) === seen.get(tool))) {
            if (asResult) {
              call.ok = false;
              call.error = message(tool);
              return { ok: false, message: message(tool) };
            }
            throw new Error(message(tool));
          }
          const r = await f(args);
          const failed = !!r && typeof r === "object" && (r as { ok?: unknown }).ok === false;
          call.ok = !failed;
          if (failed) call.error = String((r as { message?: unknown }).message ?? "");
          call.result = copy(r);
          if (log) console.log("TOOL-OK", tool, JSON.stringify(r).slice(0, 120));
          return r;
        } catch (e) {
          call.ok = false;
          call.error = e instanceof Error ? e.message : String(e);
          if (log) console.log("TOOL-ERR", tool, String(e));
          throw e;
        }
      },
    ]),
  );
}

/**
 * ?gallery&art&theme=dark[&fixed] : every drawing on one sheet (duck moods and poses, the
 * mascot's states, the port and each failure scene). Click a scene to flip it between before and fixed.
 */
function ArtSheet({ theme, fixed: start }: { theme: "light" | "dark"; fixed: boolean }) {
  const [fixed, setFixed] = useState<Record<string, boolean>>({});
  const moods: DuckMood[] = ["plain", "happy", "wat", "worried", "asleep"];
  const poses: DuckPose[] = ["stand", "point", "pencil", "sweep"];
  const scenes: [string, (f: boolean) => React.ReactNode][] = [
    // (long names on purpose: they lose their middle, never run off the drawing)
    ["port", (f) => <PortScene port={5173} holder="@acme/client-dashboard" since="asleep 3 days" state={f ? "yours" : "held"} you={f ? "client-dashboard-v2" : undefined} />],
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
  const still = q.has("still");
  useLayoutEffect(() => {
    probe();
    if (still) document.documentElement.setAttribute("data-still", "");
    else document.documentElement.removeAttribute("data-still");
  }, [still]);
  const theme = (q.get("theme") as "light" | "dark") ?? "light";
  if (q.has("host")) return <HostScreen id={q.get("host") ?? ""} theme={theme} />;
  return q.has("art") ? <ArtSheet theme={theme} fixed={q.has("fixed")} /> : <Screen />;
}

function Screen() {
  const q = new URLSearchParams(location.search);
  const id = q.get("id") ?? "port";
  const theme = (q.get("theme") as "light" | "dark") ?? "light";
  const cut = Number(q.get("cut") ?? "1"); // 0..1 fraction of the program, to inspect mid-stream states
  const example = EXAMPLES.find((e) => e.id === id) ?? SCENE_EXAMPLES.find((e) => e.id === id) ?? HOW_EXAMPLES.find((e) => e.id === id) ?? GUIDE_EXAMPLES.find((e) => e.id === id) ?? PLAN_EXAMPLES.find((e) => e.id === id) ?? TURN_EXAMPLES.find((e) => e.id === id) ?? EXAMPLES[0]!;
  const turn = turnState(id);
  const sim = useMemo(() => {
    const s = createSim(undefined, currentChain, memoryGuide(guideSeed(id)));
    showEntryOpen(id === "guide-entry" ? "git.pull-rebase" : "");
    SCENARIOS.find((x) => x.id === (turn?.base ?? id))?.setup(s);
    // what runs here: the stranger's starter kit, as git clone leaves it
    if (example.screen === "RunsHere") s.runs.clone(s.CODE);
    if (turn?.dirty) Object.values(s.state.repos)[0]!.unstaged = ["src/server.ts"];
    // A failure screen can rerun its command, so the demo machine needs it in its history.
    const last = example.context.last;
    if (last.historyId && last.exit) s.record(last.historyId, last.cmd ?? "", last.cwd, last.exit, last.output ?? "");
    return s;
  }, [id, example]);
  const tools = useMemo(() => {
    if (q.has("log")) probe().machine = sim.state;
    const t = testTools(sim.tools, q);
    // Design-review states: what the same components do when the machine says empty or partial.
    if (q.has("empty-files")) {
      t.trash_list = async (a) => ({ items: [], totalBytes: 0, count: 0, truncated: false, message: "" });
      t.folder_find = async (a) => ({ matches: [], searched: ["/Users/sam (demo index)"], truncated: false });
    }
    if (q.has("partial-size")) {
      const orig = t.folder_size;
      t.folder_size = async (a) => {
        const r = await orig(a) as Record<string, unknown>;
        return { ...r, partial: true, message: "Some of this folder could not be measured inside the time budget, so the size is partial." };
      };
    }
    return t;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sim]);
  // Your turn: the demo machine's terminal is wat's, so the card can always look. A state where the
  // person types something types it there the first time the card looks.
  const practice = useMemo(() => {
    const typing = turn?.type;
    if (!typing) return sim.practice;
    let done = false;
    return {
      ...sim.practice,
      seen: async (since: number) => {
        if (!done) {
          done = true;
          sim.shell(typing);
        }
        return sim.practice.seen(since);
      },
    };
  }, [sim, turn]);
  // A screen's way out (a Home row, a Choice, Try again) asks wat a new question.
  const onAsk = (question: string) => {
    if (!q.has("log")) return;
    (probe().asks ??= []).push(question);
    console.log("ASK", question);
  };
  const onBack = () => {
    if (q.has("log")) probe().backs = (probe().backs ?? 0) + 1;
  };
  // &error=nokey | fail | cut : the screens for a missing key, a failed request, a stream cut short.
  const error = q.get("error");
  const cutShort = error === "cut";
  const lang = error && !cutShort ? "" : cutShort ? example.lang.slice(0, Math.floor(example.lang.length * (cut < 1 ? cut : 0.55))) : cut >= 1 ? example.lang : example.lang.slice(0, Math.floor(example.lang.length * cut));
  const message =
    error === "nokey" ? 'No API key yet. Add {"apiKey": "…", "model": "…"} to ~/.wat/config.json and try again, or set WAT_API_KEY and WAT_MODEL and restart wat.'
    : error === "fail" ? "The model didn't answer (HTTP 502). Nothing on your machine changed."
    : error ? "The stream ended early." : null;
  // The field guide's own screens open without a model (`g`, the Home row); guide-git is a model's answer.
  const ownGuide = id !== "guide-home" && GUIDE_EXAMPLES.some((e) => e.id === id);
  const session: Session | null = q.has("idle") ? null : {
    // (the field guide's screens are wat's own: nothing went to a model, so there is no context to show)
    id: `g_${id}`, question: example.context.question, context: ownGuide ? null : example.context, raw: lang, lang, streaming: !error && cut < 1, source: ownGuide ? "local" : "recorded", model: null, error: message, startedAt: 0, firstPaintMs: null, state: undefined,
  };
  return (
    // (not an aside: the panel's own header and main are the page's landmarks)
    <div className={`demo demo--gallery${q.has("bare") ? " demo--bare" : ""}`} data-theme={theme}>
      <div className="demo-panel is-open">
        <PanelView session={session} depth={1} toolProvider={tools} theme={theme} onAsk={onAsk} onBack={onBack} onUndo={sim.undo} practice={practice} machine="the demo machine" />
      </div>
    </div>
  );
}
