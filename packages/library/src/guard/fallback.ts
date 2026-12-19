/**
 * When a screen fails the guard: the message that asks for a repair, and the plain screen shown instead.
 */
import type { WatContext } from "../context";
import { dangerIn } from "./danger";

// ───────────────────────── repair and fallback ─────────────────────────

/** The one follow-up a model gets when its screen fails: its program and exactly what is wrong. */
export function repairMessage(user: string, program: string, problems: string[]): string {
  const list = [...new Set(problems)].slice(0, 10).map((p) => `- ${p.length > 240 ? p.slice(0, 239) + "…" : p}`);
  return [
    user,
    "",
    "Your screen for this context failed wat's checks, so it was not shown:",
    ...list,
    "",
    "Your screen was:",
    program.trim() || "(nothing)",
    "",
    "Write the whole screen again with these problems fixed, keeping everything that was right. Output only openui-lang statements.",
  ].join("\n");
}

/** An openui-lang string literal. */
export const s = (v: string) => JSON.stringify(v);

/**
 * The screen wat shows when a model's screen fails its checks twice: honest, useful, and built
 * only from the context and constant text, so it always passes the guard.
 *   a failed command   FixCard: the line from the output that matters, ask again, copy the command
 *   nothing failed     Home
 *   a question         Chooser: ask again, or the screens wat is sure of
 */
export function fallbackProgram(ctx: WatContext): string {
  const last = ctx.last;
  const piped = (last?.outputSource === "pipe" || last?.outputSource === "selection") && !!last.output;
  if (ctx.question == null && (last?.exit || piped)) {
    const cmd = (last.cmd ?? "").trim();
    const lines = (last.output ?? "").split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
    const line = [...lines].reverse().find((l) => /error|fail|denied|not found|refused|cannot|can't|unable/i.test(l)) ?? lines[lines.length - 1] ?? "";
    const evidence = line && line.length <= 300 ? [line] : [];
    const safeCmd = !!cmd && cmd.length <= 500 && !dangerIn(cmd);
    const ask = safeCmd ? `why did ${cmd.length > 120 ? cmd.slice(0, 119) + "…" : cmd} fail` : "why did my last command fail";
    const what = last.exit ? `${safeCmd ? `\`${cmd.length > 60 ? cmd.slice(0, 59) + "…" : cmd}\`` : "The last command"} exited with ${last.exit}` : last.outputSource === "selection" ? "Those lines were selected in your terminal" : "That output was piped in";
    const out = [
      "root = Screen([card])",
      ...(safeCmd ? [`copy = Mutation("clipboard_copy", {text: ${s(cmd)}})`] : []),
      `card = FixCard("wat couldn't work this one out", ${s(`${what}, and the screen wat drew for it failed its own checks.`)}, [${evidence.map(s).join(", ")}], null, [], [${["again", ...(safeCmd ? ["copyIt"] : [])].join(", ")}])`,
      `again = ActionButton("Ask again", ${s(`wat ${ask}`)}, @ToAssistant(${s(ask)}), "primary")`,
      ...(safeCmd ? [`copyIt = ActionButton("Copy the command", ${s(cmd)}, @Run(copy), "secondary", copy, null, "Copied")`] : []),
    ];
    return out.join("\n");
  }
  if (ctx.question == null) {
    return [
      "root = Screen([home])",
      'ports = Query("ports_list", {}, {ports: []})',
      'junk = Query("disk_junk", {}, {totalBytes: 0, items: []})',
      'merged = Query("git_branches", {mergedOnly: true}, {branches: []})',
      `work = Query("commits_since", {since: ${s(ctx.lastWorkday)}}, {total: 0, repos: []})`,
      'guide = Query("field_guide", {}, {v: 1, since: "", entries: [], pledges: [], passed: {}})',
      "home = Home(ports, junk, merged, work, guide)",
    ].join("\n");
  }
  const q = ctx.question.trim().slice(0, 300);
  const sure: Array<[string, string, string]> = [
    ["What's running", "Every port in use, with a stop button for each.", "what's running"],
    ["What's eating my disk", "Old build output and caches, ready for the Trash.", "what's eating my disk"],
    ["Which branches can I delete", "Branches already merged, ready to tidy.", "which branches can I delete"],
  ];
  // A question that is itself a dangerous command is not offered back as a button.
  const again = !dangerIn(q) && q ? [`again = Choice("Try again", ${s(`Ask "${q.length > 60 ? q.slice(0, 59) + "…" : q}" once more.`)}, ${s(q)})`] : [];
  const others = sure.filter(([, , ask]) => ask !== q.toLowerCase()).slice(0, 3 - again.length);
  return [
    "root = Screen([pick])",
    `pick = Chooser("That one didn't come out right.", [${[...(again.length ? ["again"] : []), ...others.map((_, i) => `c${i}`)].join(", ")}])`,
    ...again,
    ...others.map(([label, detail, ask], i) => `c${i} = Choice(${s(label)}, ${s(detail)}, ${s(ask)})`),
  ].join("\n");
}
