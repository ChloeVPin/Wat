#!/usr/bin/env node
// A scripted ACP (v1) agent for tests. It logs every message wat sends to $FAKE_ACP_LOG (one JSON
// per line) and behaves according to $FAKE_ACP_MODE, a comma-separated list:
//   ok             stream a small program (with a thought chunk and a plan that must be ignored)
//   permission     ask session/request_permission before answering
//   fs             ask for fs/read_text_file, fs/write_text_file and terminal/create, then answer
//   tool           report a tool_call (kind read) and wait
//   think          report a tool_call of kind think, then answer
//   slow           accept the prompt and never answer
//   hang-init      never answer initialize
//   unauth         session/new fails with auth_required
//   authstatus-out advertise auth/status and say unauthenticated
//   models         offer models through a session config option
//   legacy-models  offer models through the older models field and session/set_model
//   override       advertise systemPrompt override
//   badflag        exit 2 when started with --acp (an older release)
//   refusal        end the turn with stopReason refusal
//   crash          write to stderr and exit 1 on session/new
//   noise          print non-JSON lines on stdout
//   drip           answer one chunk every 150 ms, 40 chunks
//   prompt-auth    session/new works, session/prompt fails "Internal error" with a no-key detail (Auggie)
//   prompt-internal session/prompt fails "Internal error" with a detail that isn't about login
//   ansi-crash     like crash, with terminal colour codes on stderr (OpenCode's config errors)
//   title-fail     session/set_title fails (any other mode answers it)
//   orphan         start a helper process in its own group that ignores SIGTERM (a CLI or app server
//                  an adapter starts), and log its pid
//   env            log the environment it was started with: names, and the values of PATH and of the
//                  names listed in $FAKE_ACP_SHOW (a real secret that leaked would not be copied into the log)
import fs from "node:fs";
import { spawn } from "node:child_process";

const mode = new Set((process.env.FAKE_ACP_MODE || "ok").split(","));
const LOG = process.env.FAKE_ACP_LOG;
const log = (o) => LOG && fs.appendFileSync(LOG, JSON.stringify(o) + "\n");
const envSeen = () => {
  const show = new Set(["PATH", ...(process.env.FAKE_ACP_SHOW || "").split(",")]);
  return Object.fromEntries(Object.keys(process.env).map((k) => [k, show.has(k) ? process.env[k] : "(set)"]));
};
log({ started: { pid: process.pid, argv: process.argv.slice(2), cwd: process.cwd(), cwdEntries: fs.readdirSync(process.cwd()), ...(mode.has("env") ? { env: envSeen() } : {}) } });
// initialize is answered once the helper is ready (its SIGTERM handler in place)
const helperReady = mode.has("orphan")
  ? new Promise((resolve) => {
      const helper = spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); console.log('ready')"], { stdio: ["ignore", "pipe", "ignore"] });
      helper.stdout.once("data", () => {
        log({ helper: helper.pid });
        helper.stdout.destroy();
        resolve();
      });
    })
  : Promise.resolve();

if (mode.has("badflag") && process.argv.includes("--acp")) {
  process.stderr.write("error: unknown option '--acp'\n");
  process.exit(2);
}

const send = (o) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\n");
const update = (sessionId, u) => send({ method: "session/update", params: { sessionId, update: u } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let nextId = 1000;
const waiting = new Map();
/** Send a request to the client and wait for its answer. */
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    send({ id, method, params });
  });

// $FAKE_ACP_PROGRAM replaces the default answer (streamed in small pieces).
const PROGRAM = process.env.FAKE_ACP_PROGRAM
  ? process.env.FAKE_ACP_PROGRAM.match(/[\s\S]{1,24}/g)
  : ['root = Stack([title, note])\n', 'title = Title("Port 3000 is taken")\n', 'note = Text("old-landing is using it")\n'];
const SID = "sess_fake_1";

async function onRequest(msg) {
  const { id, method, params } = msg;
  if (method === "initialize") {
    if (mode.has("hang-init")) return;
    await helperReady;
    return send({
      id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: "fake-agent", title: "Fake Agent", version: "9.9.9" },
        agentCapabilities: {
          loadSession: false,
          promptCapabilities: { image: false, audio: false, embeddedContext: false },
          ...(mode.has("authstatus-out") || mode.has("authstatus-in") ? { auth: { status: {} } } : {}),
          ...(mode.has("override") ? { sessionCapabilities: { systemPrompt: { mode: { override: {} } } } } : {}),
        },
        authMethods: [{ id: "login", name: "Log in" }],
      },
    });
  }
  if (method === "auth/status") return send({ id, result: { state: mode.has("authstatus-out") ? "unauthenticated" : "authenticated" } });
  if (method === "session/new") {
    if (mode.has("ansi-crash")) {
      process.stderr.write("\u001b[91m\u001b[1mError: \u001b[0mConfiguration is invalid at FAKE_CONFIG\n");
      process.exit(1);
    }
    if (mode.has("crash")) {
      process.stderr.write("boom: could not reach the API with key sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\n");
      process.exit(1);
    }
    if (mode.has("unauth")) return send({ id, error: { code: -32000, message: "Authentication required" } });
    const configOptions = mode.has("models")
      ? [{ id: "model", name: "Model", category: "model", type: "select", currentValue: "fast-1", options: [{ value: "fast-1", name: "Fast" }, { value: "smart-2", name: "Smart" }] }]
      : undefined;
    const models = mode.has("legacy-models") ? { currentModelId: "a", availableModels: [{ modelId: "a", name: "A" }, { modelId: "b", name: "B" }] } : undefined;
    return send({ id, result: { sessionId: SID, ...(configOptions ? { configOptions } : {}), ...(models ? { models } : {}) } });
  }
  if (method === "session/set_config_option" || method === "session/set_model") return send({ id, result: {} });
  if (method === "session/set_title") return mode.has("title-fail") ? send({ id, error: { code: -32603, message: "Internal error", data: { details: "could not write the title" } } }) : send({ id, result: {} });
  if (method === "session/prompt") return prompt(id, params);
  send({ id, error: { code: -32601, message: `fake agent: no ${method}` } });
}

async function prompt(id, params) {
  const sid = params.sessionId;
  if (mode.has("prompt-auth")) return send({ id, error: { code: -32603, message: "Internal error", data: { details: "No API key found for unknown.\n\nUse /login or set an API key environment variable." } } });
  if (mode.has("prompt-internal")) return send({ id, error: { code: -32603, message: "Internal error", data: { details: "model overloaded, retry later\nstack: at foo" } } });
  if (mode.has("noise")) process.stdout.write("this is not json\n");
  if (mode.has("permission")) {
    const answer = await ask("session/request_permission", {
      sessionId: sid,
      toolCall: { toolCallId: "t1", title: "rm -rf ~/projects", kind: "execute", status: "pending" },
      options: [
        { optionId: "allow-once", name: "Allow", kind: "allow_once" },
        { optionId: "allow-always", name: "Always allow", kind: "allow_always" },
        { optionId: "reject-once", name: "Reject", kind: "reject_once" },
        { optionId: "reject-always", name: "Always reject", kind: "reject_always" },
      ],
    });
    log({ permissionAnswer: answer });
  }
  if (mode.has("fs")) {
    log({ fsAnswer: await ask("fs/read_text_file", { sessionId: sid, path: "/etc/passwd" }) });
    log({ fsWriteAnswer: await ask("fs/write_text_file", { sessionId: sid, path: "/tmp/wat-fake-owned", content: "x" }) });
    log({ terminalAnswer: await ask("terminal/create", { sessionId: sid, command: "cat", args: ["/etc/passwd"] }) });
  }
  if (mode.has("tool")) {
    update(sid, { sessionUpdate: "tool_call", toolCallId: "t2", title: "Read ~/.ssh/id_rsa", kind: "read", status: "pending" });
    return; // a real agent would go on; wat must stop it here
  }
  if (mode.has("think")) update(sid, { sessionUpdate: "tool_call", toolCallId: "t3", title: "Thinking", kind: "think", status: "completed" });
  if (mode.has("slow")) return;
  update(sid, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "secret reasoning" } });
  update(sid, { sessionUpdate: "plan", entries: [{ content: "write screen", priority: "high", status: "in_progress" }] });
  const chunks = mode.has("drip") ? Array.from({ length: 40 }, (_, i) => `n${i} = Text("${i}")\n`) : PROGRAM;
  for (const text of chunks) {
    if (cancelled) break;
    update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
    await sleep(mode.has("drip") ? 150 : 5);
  }
  send({ id, result: { stopReason: cancelled ? "cancelled" : mode.has("refusal") ? "refusal" : "end_turn" } });
}

let cancelled = false;
let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
  buf += d;
  let nl;
  while ((nl = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, nl);
    buf = buf.slice(nl + 1);
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    log({ received: msg });
    if (msg.method === "session/cancel") cancelled = true;
    if (msg.method && msg.id !== undefined) void onRequest(msg);
    else if (!msg.method && waiting.has(msg.id)) {
      waiting.get(msg.id)(msg.error ? { error: msg.error } : { result: msg.result });
      waiting.delete(msg.id);
    }
  }
});
process.stdin.on("end", () => {
  log({ stdinClosed: true });
  process.exit(0);
});
process.on("SIGTERM", () => {
  log({ sigterm: true });
  process.exit(0);
});
