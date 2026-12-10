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
    return ex("node-version").replaceAll("/Users/sam/code/dashboard", last.cwd).replaceAll("dashboard", ctx.project?.name ?? "This project");
  }
  if (/undo|commit|amend|revert/.test(q)) return ex("env").replaceAll("/Users/sam/code/api", repo);
  if (/disk|space|eating/.test(q)) return ex("disk");
  if (/branch/.test(q)) return ex("branches");
  if (/yesterday|standup/.test(q)) return ex("standup").replaceAll("2026-12-08", ctx.lastWorkday);
  const one = /\b(?:kill|stop|free)\b/.test(q) ? /\b(\d{2,5})\b/.exec(q)?.[1] : undefined;
  if (one) return ex("stop-port").replaceAll("5173", one);
  if (/running|port/.test(q)) return ex("ports");
  if (/gif|mov|mp4/.test(q)) return ex("gif").replaceAll("/Users/sam/Desktop/demo.mov", `${last.cwd}/${ctx.mediaFiles?.[0] ?? "demo.mov"}`);
  if (!q) return ex("home").replaceAll("2026-12-08", ctx.lastWorkday);
  return ex("ambiguous");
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
