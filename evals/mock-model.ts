/**
 * A stand-in OpenAI-compatible endpoint that answers with the library's own example screens,
 * rewritten for the incoming context. For offline development and end-to-end checks only:
 *   pnpm --filter @wat/evals mock     then   WAT_BASE_URL=http://127.0.0.1:8791/v1 WAT_API_KEY=mock WAT_MODEL=mock
 */
import http from "node:http";
import { EXAMPLES, type WatContext } from "@wat/library";

const ex = (id: string) => EXAMPLES.find((e) => e.id === id)!.lang;

export function answer(ctx: WatContext): string {
  const last = ctx.last ?? ({} as WatContext["last"]);
  const q = (ctx.question ?? "").toLowerCase();
  const out = last.output ?? "";
  const repo = ctx.git?.repo ?? last.cwd;
  // Port in use, however the tool words it (node EADDRINUSE, vite "Port 5173 is already in use", Puma, Django).
  const inUse = out.split("\n").find((l) => /EADDRINUSE|address already in use|is already in use/i.test(l));
  if (!q && last.exit && inUse) {
    const port =
      (/\bport:? (\d{2,5})\b/i.exec(inUse) ?? /:(\d{2,5})\s*$/.exec(inUse) ?? /(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(\d{2,5})\b/.exec(out))?.[1] ?? "3000";
    const cmd = JSON.stringify(last.cmd ?? "npm run dev").slice(1, -1);
    return ex("port").replaceAll("h_1765300000000_a1", "\u0000hid\u0000").replaceAll("3000", port).replaceAll("\u0000hid\u0000", last.historyId ?? "").replaceAll("3001", String(Number(port) + 1)).replaceAll("npm run dev", () => cmd);
  }
  // Node engine mismatch: the recorded node-version screen, pointed at this project.
  if (!q && last.exit && /EBADENGINE|ERR_PNPM_UNSUPPORTED_ENGINE/.test(out)) {
    const screen = ex("node-version").replaceAll("/Users/sam/code/dashboard", last.cwd).replaceAll("dashboard", ctx.project?.name ?? "This project");
    // fnm takes the same words as nvm; offer the manager this machine has.
    const managers = ctx.project?.versionManagers;
    return managers && !managers.includes("nvm") && managers.includes("fnm") ? screen.replaceAll("nvm", "fnm") : screen;
  }
  // The fixes that run a tool, pointed at this command, project and repo.
  const fixFor = fixScreen(ctx);
  if (!q && last.exit && fixFor) return fixFor;
  if (/undo|commit|amend|revert/.test(q)) return ex("env").replaceAll("/Users/sam/code/api", repo);
  if (/\btrash\b/.test(q) && !/empty/.test(q)) return ex("trash");
  const called = /folder\s+(?:called|named)\s+["'`]?(.{1,80}?)["'`]?\s*$/i.exec(ctx.question ?? "")?.[1];
  const before = /(?:where(?:'s| is)?|find|locate)\s+(?:my\s+|the\s+|a\s+)?["'`]?(.{1,80}?)["'`]?\s+folder\b/i.exec(ctx.question ?? "")?.[1];
  const folderName = (called ?? before ?? "").trim().replace(/^(?:my|the|a)\s+/i, "");
  if (folderName && /\b(?:where|find|locate)\b/.test(q)) return ex("folder-find").replace('{name: "invoices"', `{name: ${lit(folderName)}`);
  const rawPath = /(^|\s)(~(?:\/[^\s,?]+)?|\/[^\s,?]+)(?=\s|[?,.]|$)/.exec(ctx.question ?? "")?.[2];
  const sizePath = rawPath?.startsWith("~/") ? ctx.home + rawPath.slice(1) : rawPath === "~" ? ctx.home : rawPath;
  if (sizePath && /how big|what(?:'s| is)\s+(?:the\s+)?size|taking space|space in/.test(q)) return ex("folder-size").replaceAll("/Users/sam/Downloads", sizePath);
  if (/disk|space|eating/.test(q)) return ex("disk");
  // A command they ask about before running it ("wat if X", "what would X do", "is X safe"): WhatIf.
  const said = (ctx.question ?? "").trim();
  const cmd = (/^(?:wat\s+)?if\s+(.+)$/i.exec(said)?.[1] ?? /^(?:what would|what does|is)\s+[`"']?(.+?)[`"']?\s+(?:do|safe)(?:\s+here)?\??$/i.exec(said)?.[1])?.trim();
  if (cmd) {
    let p = ex("whatif-force").replaceAll('"git push --force"', lit(cmd)).replace('cwd: "/Users/sam/code/api"', `cwd: ${lit(last.cwd)}`).replace('repo: "/Users/sam/code/api"', `repo: ${lit(repo)}`);
    if (!/^git\s/.test(cmd) || !ctx.git) p = p.replace(/^graph = .*\n/m, "").replace("facts, graph, [c]", "facts, null, [c]");
    return p;
  }
  // What a folder runs on its own: the program wat draws itself for "what runs here", at the folder asked about.
  if (/\b(?:runs?|run by itself|run on its own)\b[^?]*\b(?:here|by itself|on its own|open|clone[ds]?)\b/.test(q) && !/\bport\b/.test(q)) {
    const clone = /\bgit\s+clone\s+\S*?([\w.-]+?)(?:\.git)?\s*$/.exec(last.cmd ?? "")?.[1];
    const at = clone ? `${last.cwd.replace(/\/$/, "")}/${clone}` : (ctx.git?.repo ?? last.cwd);
    return ex("runs").replaceAll("/Users/sam/code/starter-kit", () => at);
  }
  // Coding agents: who is running where, and what they changed (the program wat draws itself for "show me my agents").
  if (/\bagents?\b/.test(q)) return ex("agents");
  if (/\bmy git\b|draw|graph|where am i|am i behind|history/.test(q)) return ex("graph").replaceAll("/Users/sam/code/api", repo);
  if (/branch/.test(q)) return ex("branches");
  // The field guide: the cover, or the page of the tool the question names.
  if (/field guide|what have i learned|what did i learn/.test(q)) {
    const page = /\b(git|docker|ffmpeg|npm|node|ports?|processe?s?|files?|disk)\b/.exec(q)?.[1];
    const id = !page ? null : page === "git" || page === "docker" || page === "ffmpeg" ? page : /npm|node/.test(page) ? "node" : /port|process/.test(page) ? "ports" : "files";
    return id ? ex("guide-git").replace('"git"', JSON.stringify(id)) : ex("guide-git").replace(', "git")', ")");
  }
  if (/yesterday|standup/.test(q)) return ex("standup").replaceAll("2026-12-08", ctx.lastWorkday);
  const one = /\b(?:kill|stop|free)\b/.test(q) ? /\b(\d{2,5})\b/.exec(q)?.[1] : undefined;
  if (one) return ex("stop-port").replaceAll("5173", one);
  if (/running|port/.test(q)) return ex("ports");
  if (/gif|mov|mp4/.test(q)) return ex("gif").replaceAll("/Users/sam/Desktop/demo.mov", `${last.cwd}/${ctx.mediaFiles?.[0] ?? "demo.mov"}`);
  // Lines selected in wat's terminal: the error among them, as a FixCard with nothing to rerun.
  if (!q && last.outputSource === "selection" && out) return selectionScreen(out);
  if (!q) return ex("home").replaceAll("2026-12-08", ctx.lastWorkday);
  return ex("ambiguous");
}

const lit = (v: unknown) => JSON.stringify(v);
/** Selected lines: the first one that reads as an error is the evidence; none, and the card only says what they mean. */
function selectionScreen(out: string): string {
  const line = out.split("\n").find((l) => /(?:error|failed|exception|cannot|denied|refused|invalid)\b/i.test(l))?.trim();
  if (!line) return `root = Screen([card])
card = FixCard("Those lines look normal", "Nothing in what you selected is an error or a warning.")`;
  const mark = /(?:error|failed|exception|cannot|denied|refused|invalid)\b/i.exec(line)![0];
  return `root = Screen([card])
card = FixCard("That line is an error", "The lines you selected include an error, and this is the line it starts on.", [${lit(line)}], ${lit(mark)})`;
}
/** A missing npm package, a script that can't run, a push origin refused, Docker down: the recorded fix for this one. */
function fixScreen(ctx: WatContext): string | null {
  const last = ctx.last;
  const out = last.output ?? "";
  const cmd = last.cmd ?? "";
  const rerun = last.historyId ? `rerun = Mutation("command_rerun", {historyId: ${lit(last.historyId)}})` : `rerun = Mutation("clipboard_copy", {text: ${lit(cmd)}})`;
  const pkg = /Cannot find (?:module|package) '([^'.\/][^']*)'/.exec(out)?.[1];
  if (pkg && ctx.project) {
    const name = pkg.startsWith("@") ? pkg.split("/").slice(0, 2).join("/") : pkg.split("/")[0]!;
    const pm = ctx.project.packageManager || "npm";
    const add = `${pm} ${pm === "npm" ? "install" : "add"} ${name}`;
    return `root = Screen([card])
add = Mutation("package_add", {cwd: ${lit(last.cwd)}, names: [${lit(name)}]})
${rerun}
card = FixCard(${lit(`${name} isn't installed`)}, ${lit(`${ctx.project.name} doesn't list ${name} in package.json, so Node can't load it.`)}, [${lit(out.split("\n").find((l) => l.includes(pkg)) ?? "")}], "Cannot find", null, [fix], "missing-module")
fix = ActionButton(${lit(`Add ${name} and rerun`)}, ${lit(`${add} && ${cmd}`)}, Action([@Run(add), @Run(rerun)]), "primary", add, ${lit(`Add ${name} to ${ctx.project.name} with ${pm}?`)}, ${lit(`Added ${name}`)})`;
  }
  const script = /permission denied: (\S+)/i.exec(out)?.[1] ?? /(\S+): Permission denied/.exec(out)?.[1];
  if (script && !/EACCES/.test(out)) {
    const rel = script.replace(/^\.\//, "");
    const file = rel.startsWith("/") ? rel : `${last.cwd}/${rel}`;
    const base = rel.split("/").pop()!;
    return `root = Screen([card])
exec = Mutation("chmod_exec", {path: ${lit(file)}})
${rerun}
card = FixCard(${lit(`${base} isn't executable`)}, "The script has no execute permission, so the shell wouldn't run it.", [${lit(out.split("\n").find((l) => /permission denied/i.test(l)) ?? "")}], "Permission denied", null, [fix], "permission")
fix = ActionButton("Make it executable and rerun", ${lit(`chmod u+x ${rel} && ${cmd}`)}, Action([@Run(exec), @Run(rerun)]), "primary", exec, ${lit(`Make ${base} executable for you (u+x) and run it again?`)}, ${lit(`${base} can run`)})`;
  }
  const g = ctx.git;
  if (/\[rejected\][^\n]*(?:non-fast-forward|fetch first)/.test(out) && g && g.ahead > 0) {
    return `root = Screen([card])
pull = Mutation("git_pull_rebase", {repo: ${lit(g.repo)}})
push = Mutation("git_push", {repo: ${lit(g.repo)}, commits: ${g.ahead}})
card = FixCard("Someone pushed first", ${lit(`${g.upstream} has commits you don't have. Bring them in first, then push your ${g.ahead}.`)}, [${lit(out.split("\n").find((l) => l.includes("[rejected]")) ?? "")}], "rejected", null, [fix, send], "push-rejected")
fix = ActionButton(${lit(`Pull and replay your ${g.ahead} commit${g.ahead === 1 ? "" : "s"}`)}, "git pull --rebase", @Run(pull), "primary", pull, ${lit(`Pull the new commits from ${g.upstream} and replay yours on top? wat keeps a backup first.`)}, "Caught up with origin")
send = ActionButton(${lit(`Push your ${g.ahead} commit${g.ahead === 1 ? "" : "s"}`)}, "git push", @Run(push), "secondary", push, ${lit(`Push ${g.ahead} commit${g.ahead === 1 ? "" : "s"} to ${g.upstream}? They leave this machine.`)}, "Pushed")`;
  }
  if (/Cannot connect to the Docker daemon|docker daemon is not running/i.test(out)) {
    const start = /linux/i.test(ctx.os) ? "systemctl --user start docker-desktop" : "open -a Docker";
    return ex("docker").replaceAll("h_1765301400000_i9", last.historyId ?? "").replaceAll("open -a Docker && docker compose up -d", `${start} && ${cmd}`).replaceAll("docker compose up -d again", `${cmd} again`);
  }
  return null;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT ?? 8791);
  http
    .createServer((req, res) => {
      // The settings screen lists models and sends a one-word connection check: answer both.
      if (req.method === "GET" && /\/models(\?|$)/.test(req.url ?? "")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ object: "list", data: [{ id: "mock", object: "model" }, { id: "mock-careful", object: "model" }] }));
        return;
      }
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", async () => {
        let lang: string;
        try {
          const messages = JSON.parse(body || "{}").messages ?? [];
          const user = messages[messages.length - 1]?.content ?? "{}";
          lang = user === "ok?" ? "ok" : answer(JSON.parse(user));
        } catch (e) {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { message: `mock model: ${e instanceof Error ? e.message : e}` } }));
          return;
        }
        res.writeHead(200, { "content-type": "text/event-stream" });
        for (let i = 0; i < lang.length; i += 14) {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: lang.slice(i, i + 14) } }] })}\n\n`);
          await new Promise((r) => setTimeout(r, 12));
        }
        res.end("data: [DONE]\n\n");
      });
    })
    .listen(port, "127.0.0.1", () => console.log(`mock model on http://127.0.0.1:${port}/v1`));
}
