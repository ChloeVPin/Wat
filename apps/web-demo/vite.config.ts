import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/** Serve /api/ask in dev with the same handler the edge function uses. */
function devApi(env: Record<string, string>): Plugin {
  return {
    name: "wat-dev-api",
    configureServer(server) {
      server.middlewares.use("/api/ask", async (req, res) => {
        try {
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(c as Buffer);
          const { handleAsk } = await server.ssrLoadModule("/server/ask.ts");
          const request = new Request("http://localhost/api/ask", { method: req.method, headers: req.headers as Record<string, string>, body: req.method === "POST" ? Buffer.concat(chunks) : undefined });
          const response: Response = await handleAsk(request, { ...process.env, ...env });
          res.statusCode = response.status;
          response.headers.forEach((v, k) => res.setHeader(k, v));
          if (response.body) for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk);
          res.end();
        } catch (e) {
          res.statusCode = 500;
          res.end(String(e));
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), devApi(loadEnv(mode, process.cwd(), ""))],
  server: { port: 5199, host: "127.0.0.1" },
}));
