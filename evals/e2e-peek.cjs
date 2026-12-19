// End-to-end for 0.1.8's dev server up close: a server in a tab that keeps crashing under a watcher
// loop. Its chip says so after the third restart and not before; a click on its name shows its last
// lines and types nothing; Ask wat asks about those lines as a selection; Restart sends Ctrl+C,
// waits for the prompt and types the same command in the same tab. One that won't stop on Ctrl+C
// gets nothing more typed, and the peek says so. The real Electron app, real shells, the mock
// model. e2e-tier2.cjs runs these after its own; alone:
//
//   pnpm --filter @wat/cli build && pnpm --filter @wat/panel build && xvfb-run -a node evals/e2e-tier2.cjs --only=peek
//
// WAT_PEEK_THEME=solarized-light takes its pictures on a light theme (with WAT_SHOTS_DIR, WAT_E2E_SCALE=2).
const fs = require("node:fs");
const path = require("node:path");
const { opener, until, sleep } = require("./e2e-open.cjs");

const SERVER = `const http = require("node:http");
const fs = require("node:fs");
const port = Number(process.env.PORT);
http.createServer((q, r) => r.end("ok")).listen(port, "127.0.0.1", () => {
  console.log("api listening on http://localhost:" + port);
  if (!fs.existsSync(__dirname + "/crash.flag")) return;
  setTimeout(() => {
    console.error("TypeError: Cannot read properties of undefined (reading 'rows')");
    console.error("    at loadSessions (" + __dirname + "/server.js:9:31)");
    process.exit(1);
  }, 1300);
});
`;
// a watcher loop, as forever or pm2 run one: the server again each time it ends
const WATCH = `const { spawn } = require("node:child_process");
const run = () => {
  console.log("[watch] starting node server.js");
  spawn(process.execPath, ["server.js"], { stdio: "inherit" }).on("exit", (code) => {
    if (code) console.log("[watch] app crashed - restarting");
    setTimeout(run, 300);
  });
};
run();
`;
// one that won't stop on Ctrl+C
const STUBBORN = `require("node:http").createServer((q, r) => r.end("ok")).listen(Number(process.env.PORT), "127.0.0.1", () => console.log("listening, and staying"));
process.on("SIGINT", () => console.log("not stopping for that"));
`;

module.exports = async function peekChecks(ctx) {
  const { launch, check, tmp, env, mockPort, SHOTS, freePort, lendKeychains, only = null } = ctx;
  if (only && !only.includes("peek")) return;
  const scale = Number(process.env.WAT_E2E_SCALE) || 1;
  const theme = process.env.WAT_PEEK_THEME || "wat";
  const open = opener({ launch, tmp, env, mockPort, scale, lendKeychains });
  const shot = async (page, name) => page?.screenshot({ path: path.join(SHOTS, `${name}${theme === "wat" ? "" : `-${theme}`}.png`) }).catch(() => {});
  const home = path.join(tmp, "peek-home");
  const api = path.join(home, "code", "api");
  fs.mkdirSync(api, { recursive: true });
  fs.writeFileSync(path.join(api, "package.json"), JSON.stringify({ name: "api", private: true }));
  fs.writeFileSync(path.join(api, "server.js"), SERVER);
  fs.writeFileSync(path.join(api, "watch.js"), WATCH);
  fs.writeFileSync(path.join(api, "stubborn.js"), STUBBORN);
  fs.writeFileSync(path.join(api, "crash.flag"), "");
  const port = await freePort();
  const h = await open("peek", { cwd: api, home, width: 980, height: 600, config: { theme }, extraEnv: { PORT: String(port) } });
  const chips = () => h.term.evaluate(() => window.__watTerm.services());
  const peek = () => h.term.evaluate(() => window.__watTerm.peek());
  const entries = async () => (await h.state()).sessions.flatMap((s) => s.entries);
  const clickName = async (id) => h.term.locator(`#services .chip[data-id="${id}"] .name`).click();
  const button = (name) => h.term.locator(".peek button", { hasText: name });
  try {
    await h.atPrompt();
    await h.key("node watch.js");
    const first = await until(async () => (await chips()).find((c) => c.name === "api" && c.status === "up"), 12000);
    // Every look at its chip until it says it keeps restarting, and how often it had started by then.
    const seen = [];
    let loop = null;
    for (const end = Date.now() + 25000; Date.now() < end && !loop; await sleep(150)) {
      const c = (await chips()).find((x) => x.id === first?.id);
      const started = ((await h.screen()).match(/api listening on/g) ?? []).length;
      if (c) seen.push({ text: c.text, started });
      if (c?.loop) loop = { chip: c, started };
    }
    const quiet = seen.filter((s) => s.started <= 3);
    check("peek: a server restarting once or twice says nothing about it", !!first && quiet.length > 3 && quiet.every((s) => !/restarted/.test(s.text)), JSON.stringify(quiet.at(-1)));
    check("peek: after the third restart in a minute its chip says so, in a few words", !!loop && loop.started >= 4 && /^api :\d+ restarted [34] times in a minute$/.test(loop.chip.text) && loop.chip.loop.count >= 3, JSON.stringify(loop && { text: loop.chip.text, started: loop.started }));
    const red = await h.term.evaluate((id) => { const el = document.querySelector(`#services .chip[data-id="${id}"]`); return el ? { loop: el.hasAttribute("data-loop"), state: getComputedStyle(el.querySelector(".state")).color, pen: getComputedStyle(document.documentElement).getPropertyValue("--term-pen").trim() } : null; }, first?.id);
    check("peek: in the red pen", !!red?.loop && red.state === "rgb(255, 122, 102)" && red.pen === "#ff7a66", JSON.stringify(red));
    // It holds still: through the next restarts the words and the buttons stay.
    const held = [];
    for (let i = 0; i < 20; i++, await sleep(200)) held.push((await chips()).find((x) => x.id === first?.id));
    check("peek: and it holds still through the next restarts (no flicker, the buttons stay)", held.every((c) => c && /restarted \d+ times in a minute/.test(c.text) && c.buttons.join() === "Open,Stop"), JSON.stringify([...new Set(held.map((c) => c && `${c.text} [${c.buttons}]`))]));
    const strip = await h.term.evaluate(() => document.getElementById("services").getBoundingClientRect().height);
    check("peek: the strip stays one line high", strip > 30 && strip < 44, String(strip));
    await shot(h.term, "e2e-peek-loop");

    // The peek: its last lines, and nothing typed.
    const before = (await entries()).length;
    await clickName(first.id);
    const p = await until(async () => { const s = await peek(); return s?.lines.length ? s : null; }, 5000);
    check("peek: a click on its name shows its last lines (at most 8), read from its tab", !!p && p.lines.length > 2 && p.lines.length <= 8 && p.lines.some((l) => /api listening on|app crashed|TypeError/.test(l)) && /restarted \d+ times in a minute/.test(p.head), JSON.stringify(p));
    check("peek: its buttons are Ask wat and Restart, naming the command", p?.buttons.join() === "Ask wat about these lines,Restart node watch.js", JSON.stringify(p?.buttons));
    const title = await button("Restart").getAttribute("title").catch(() => "");
    check("peek: Restart says what it will do: Ctrl+C, the prompt, then the command", /^Sends Ctrl\+C to its tab, waits for the prompt, then types: node watch\.js$/.test(title ?? ""), title);
    await sleep(1200);
    const live = await peek();
    check("peek: it follows the server while open, and only reads (nothing typed, the shell got no keys)", !!live && (await entries()).length === before && !(await h.screen()).includes("Ask wat"), `${before} → ${(await entries()).length}`);
    await shot(h.term, "e2e-peek-open");
    await h.term.keyboard.press("Escape");
    const closed = await until(async () => ((await peek()) === null ? true : null), 2000);
    const focus = await h.term.evaluate(() => document.activeElement?.className ?? "");
    check("peek: Esc closes it and the keys go back to the terminal", !!closed && /xterm-helper-textarea/.test(focus), focus);
    await clickName(first.id);
    await until(peek, 3000);
    await h.term.mouse.click(200, 120);
    check("peek: a click elsewhere closes it", !!(await until(async () => ((await peek()) === null ? true : null), 2000)));

    // Ask wat: the panel opens on those lines, sent as a selection.
    await clickName(first.id);
    await until(async () => (await peek())?.lines.length, 3000);
    const asked = (await peek())?.lines ?? [];
    await button("Ask wat").click();
    await until(async () => (await h.state()).dock.open, 8000);
    const dock = await h.dock();
    const shown = await until(async () => { const t = (await dock?.evaluate(() => document.body.innerText).catch(() => "")) ?? ""; return /That line is an error/.test(t) && !/Writing the screen/.test(t) ? t : null; }, 30000);
    await dock?.getByRole("button", { name: "What wat sent" }).click().catch(() => {});
    const sent = (await dock?.getByRole("region", { name: "What wat sent to the model" }).innerText({ timeout: 4000 }).catch(() => "")) ?? "";
    const lastLine = asked.at(-1) ?? "~";
    check("peek: Ask wat opens the panel on those lines, sent as a selection from that command", !!shown && /"outputSource": "selection"/.test(sent) && /"cmd": "node watch\.js"/.test(sent) && sent.includes(JSON.stringify(lastLine).slice(1, -1)), sent.replace(/\s+/g, " ").slice(150, 420));
    check("peek: and asking typed nothing", (await entries()).length === before);
    await h.closeDock();

    // Restart: Ctrl+C, the prompt, the same command, in the same tab.
    fs.rmSync(path.join(api, "crash.flag"));
    const tabs = (await h.state()).sessions.length;
    await clickName(first.id);
    await until(async () => (await peek())?.lines.length, 3000);
    await button("Restart").click();
    const again = await until(async () => (await entries()).filter((e) => e.command === "node watch.js").length === 2 ? true : null, 10000);
    const runs = (await entries()).filter((e) => e.command === "node watch.js");
    const fresh = await until(async () => (await chips()).find((c) => c.name === "api" && c.id !== first.id && c.status === "up"), 10000);
    await sleep(1500);
    const after = await chips();
    const st = await h.state();
    check("peek: Restart sends Ctrl+C, waits for the prompt, then types the same command once, in the same tab", !!again && runs[0].exitCode !== null && runs[1].exitCode === null && st.sessions.length === tabs && st.sessions[0].entries.at(-1).command === "node watch.js" && /\^C/.test(await h.screen()), JSON.stringify(runs.map((e) => `${e.command}=${e.exitCode}`)));
    check("peek: its chip is the new run's, up, and says nothing of restarts; the old one is gone", !!fresh && after.length === 1 && after[0].id === fresh.id && !after[0].loop && (await peek()) === null, JSON.stringify(after.map((c) => c.text)));
    await shot(h.term, "e2e-peek-restarted");

    // One that won't stop on Ctrl+C: nothing more is typed, and the peek says so.
    await h.term.evaluate(() => window.__watTerm.term.focus());
    await h.term.keyboard.press("Control+C");
    await h.atPrompt();
    await h.key("node stubborn.js");
    const stub = await until(async () => (await chips()).find((c) => c.status === "up" && c.command === "node stubborn.js"), 10000);
    const n = (await entries()).length;
    await clickName(stub.id);
    await until(async () => (await peek())?.lines.length, 3000);
    await button("Restart").click();
    // (what the peek says just after the click, and each second after: if it closes, when)
    const notes = [];
    const note = await until(async () => { const s = await peek(); notes.push(s ? (s.note || "-").slice(0, 24) : "closed"); return s?.note && /still running/.test(s.note) ? s.note : null; }, 9000);
    const still = await until(async () => (await chips()).find((c) => c.id === stub.id && c.status === "up"), 3000);
    const heard = /not stopping for that/.test(await h.screen());
    check("peek: a server still running 5 seconds after Ctrl+C: nothing more is typed, and the peek says so", note === "It was still running 5 seconds after Ctrl+C, so wat typed nothing more." && (await entries()).length === n && !!still, JSON.stringify({ note, before: n, after: (await entries()).length, chips: (await chips()).map((c) => `${c.id === stub.id ? "stub " : ""}${c.text}`), ctrlC: heard, notes: [...new Set(notes)] }));
    await shot(h.term, "e2e-peek-still-running");
    try { process.kill(stub.pid, "SIGKILL"); } catch { /* gone */ }
  } finally {
    await h.close();
  }
};
