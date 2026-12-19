// End-to-end for Hand it to your agent (wat 0.1.8): a command fails in one tab of wat's terminal, a
// coding agent waits in another, and the button under wat's fix types the problem into the agent's
// input. The agent is a stand-in named `claude`: it asks for bracketed pastes, as Claude Code does,
// and keeps every byte it is sent, so the check reads exactly what reached it. The real Electron
// app, real shells, the mock model. e2e-tier2.cjs runs it after its own; alone:
//
//   pnpm --filter @wat/cli build && pnpm --filter @wat/panel build && xvfb-run -a node evals/e2e-tier2.cjs --only=handoff
const fs = require("node:fs");
const path = require("node:path");
const { opener, until, sleep } = require("./e2e-open.cjs");

module.exports = async function handoffChecks(ctx) {
  const { launch, check, tmp, env, mockPort, SHOTS, lendKeychains, only = null } = ctx;
  if (only && !only.includes("handoff")) return;
  const scale = Number(process.env.WAT_E2E_SCALE) || 1;
  const open = opener({ launch, tmp, env, mockPort, scale, lendKeychains });
  const shot = async (page, name) => page?.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => {});
  const mac = process.platform === "darwin";
  const fixKey = mac ? "Meta+." : "Control+.";
  const MODEL_WAIT = 30000;

  const home = path.join(tmp, "handoff-home");
  const shop = path.join(home, "code", "shop");
  const bin = path.join(home, "bin");
  fs.mkdirSync(shop, { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  // A key the failing command is given and prints: built here, never written in a file of the repo.
  const KEY = ["sk", "live", "x".repeat(24)].join("_");
  fs.writeFileSync(path.join(shop, "package.json"), JSON.stringify({ name: "shop", version: "0.3.0" }));
  fs.writeFileSync(path.join(shop, "index.js"), 'try { require("left-pad"); } catch (e) { console.error("checkout failed with STRIPE_SECRET_KEY=" + process.env.STRIPE_SECRET_KEY); throw e; }\n');
  // The stand-in agent: raw keys, bracketed pastes asked for, every byte kept in the file it is given.
  const agent = path.join(bin, "claude");
  fs.writeFileSync(
    agent,
    [
      `#!${process.execPath}`,
      'const fs = require("node:fs");',
      "const out = process.argv[2];",
      'fs.writeFileSync(out, "");',
      "process.stdin.setRawMode(true);",
      `process.stdout.write(${JSON.stringify("\x1b[?2004hfake agent ready\r\n> ")});`,
      `process.stdin.on("data", (d) => { fs.appendFileSync(out, d); if (d.includes(3)) { process.stdout.write(${JSON.stringify("\x1b[?2004l\r\n")}); process.exit(0); } });`,
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  const got = path.join(home, "agent-got.txt");
  const received = () => (fs.existsSync(got) ? fs.readFileSync(got, "utf8") : null);

  const h = await open("handoff", { cwd: shop, home });
  const dockText = async () => {
    const d = await h.dock();
    return d ? d.evaluate(() => document.body.innerText).catch(() => "") : "";
  };
  const row = async () => {
    const d = await h.dock();
    return d?.evaluate(() => {
      const r = document.querySelector("[data-wat-handoff]");
      return r ? { kind: r.getAttribute("data-wat-handoff"), done: r.hasAttribute("data-wat-handoff-done"), button: r.querySelector("button")?.innerText ?? "", note: r.querySelector("p")?.innerText ?? "" } : null;
    });
  };
  const tabs = () => h.term.evaluate(() => window.__watTerm.tabs().map((t) => ({ title: t.title, active: t.active })));
  try {
    // ── the failure, and its fix with no agent running: Copy for your agent ──
    await h.atPrompt();
    const cmd = `STRIPE_SECRET_KEY=${KEY} node index.js`;
    await h.key(cmd);
    const failed = await h.entry(cmd);
    await until(async () => (await h.term.evaluate(() => window.__watTerm.tabs()[0].ducks.find(Boolean) ?? null))?.shown, 8000);
    await h.term.evaluate(() => window.__watTerm.term.focus());
    await h.term.keyboard.press(fixKey);
    await until(async () => (await h.state()).dock.open, 8000);
    const shown = (await until(async () => { const t = await dockText(); return /left-pad isn't installed/.test(t) && !/Writing the screen/.test(t) ? t : null; }, MODEL_WAIT)) ?? (await dockText());
    check("handoff: a command failed in wat's terminal, and its fix is up", failed?.exitCode === 1 && /left-pad isn't installed/.test(shown), shown.replace(/\s+/g, " ").slice(0, 100));
    const alone = await until(row, 6000);
    check("handoff: with no agent in a tab, the button under the fix is Copy for your agent", alone?.kind === "copy" && alone.button === "Copy for your agent", JSON.stringify(alone));
    await (await h.dock())?.locator("[data-wat-handoff]").scrollIntoViewIfNeeded().catch(() => {});
    await shot(await h.dock(), "e2e-handoff-copy");

    // ── an agent in a second tab: the same button becomes Hand to Claude Code ──
    await h.term.keyboard.press(mac ? "Meta+t" : "Control+Shift+T");
    await until(async () => (await tabs()).length === 2, 8000);
    await h.atPrompt();
    await h.key(`${agent} ${got}`);
    await until(() => fs.existsSync(got), 8000);
    await until(async () => /fake agent ready/.test(await h.screen()), 8000);
    // (back to the failure's tab: the hand-off brings the agent's to the front)
    await h.term.locator(".tab").first().click();
    await until(async () => (await tabs())[0]?.active, 4000);
    const ready = await until(async () => { const r = await row(); return r?.kind === "hand" ? r : null; }, 12000);
    check("handoff: with Claude Code running in a tab, the button is Hand to Claude Code and says which tab", ready?.button === "Hand to Claude Code" && /into its input in the shop tab/.test(ready?.note ?? ""), JSON.stringify(ready ?? (await row())));
    const dock = await h.dock();
    await dock?.locator("[data-wat-handoff]").scrollIntoViewIfNeeded().catch(() => {});
    await shot(dock, "e2e-handoff-ready");
    await dock?.emulateMedia({ colorScheme: "dark" }).catch(() => {});
    await sleep(600);
    await shot(dock, "e2e-handoff-ready-dark");
    await dock?.emulateMedia({ colorScheme: "light" }).catch(() => {});
    await sleep(400);
    check("handoff: nothing reached the agent before the click", received() === "", JSON.stringify(received()));

    // ── the click: the prompt in the agent's input, never an Enter ──
    await dock?.locator("[data-wat-handoff] button").click();
    const typed = await until(() => { const r = received(); return r && r.includes("\x1b[201~") ? r : null; }, 8000);
    await sleep(1500);
    const all = received() ?? "";
    if (process.env.WAT_SHOTS_DIR) fs.writeFileSync(path.join(SHOTS, "e2e-handoff-typed.txt"), all);
    const inner = all.replace(/^\x1b\[200~/, "").replace(/\x1b\[201~$/, "");
    check("handoff: the agent got one bracketed paste", !!typed && all.startsWith("\x1b[200~") && all.endsWith("\x1b[201~") && all.split("\x1b[200~").length === 2, JSON.stringify(all.slice(0, 60)));
    check("handoff: and no Enter, then or after: nothing was sent", !/\r/.test(all) && !/[\x00-\x09\x0b-\x1a\x1c-\x1f\x7f]/.test(inner), JSON.stringify(all.slice(-40)));
    check("handoff: the prompt says what failed and where, with ~ for home", inner.startsWith("`STRIPE_SECRET_KEY=[redacted:stripe-key] node index.js` failed in ~/code/shop (exit 1):"), inner.split("\n")[0]);
    check("handoff: it carries the error, wat's reading and the ask", /Cannot find module 'left-pad'/.test(inner) && /\nwat thinks: left-pad isn't installed\./.test(inner) && /\nCan you fix it\?$/.test(inner), inner.replace(/\n/g, " | ").slice(0, 300));
    check("handoff: no key in it", !inner.includes(KEY) && !/sk_live_/.test(inner) && !all.includes(home), inner.split("\n").find((l) => /STRIPE|redacted/.test(l)) ?? "");
    check("handoff: short: 15 output lines at most", inner.split("\n").length <= 20, `${inner.split("\n").length} lines`);
    const after = await tabs();
    check("handoff: the agent's tab is in front", after[1]?.active === true && after[0]?.active === false, JSON.stringify(after));
    const keys = await h.term.evaluate(() => {
      const pane = document.querySelector(".tab-panes:not([hidden]) .pane.focused");
      return { inPane: !!pane && !!document.activeElement && pane.contains(document.activeElement), hasFocus: document.hasFocus() };
    });
    check("handoff: with the keys in its pane, where Enter would send it", keys.inPane, JSON.stringify(keys));
    const done = await until(async () => { const r = await row(); return r?.done ? r : null; }, 4000);
    check("handoff: the button says it went, and where to press Enter", done?.button.includes("Handed to Claude Code") && /Press Enter there to send it/.test(done?.note ?? ""), JSON.stringify(done));
    check("handoff: the agent is still running, waiting", /fake agent ready/.test(await h.screen()) && (await h.state()).sessions.some((s) => s.entries.some((e) => e.command.startsWith(agent) && e.exitCode === null)));
    await shot(h.term, "e2e-handoff-agent");
    await dock?.locator("[data-wat-handoff]").scrollIntoViewIfNeeded().catch(() => {});
    await sleep(300);
    await shot(dock, "e2e-handoff-done");
    await dock?.emulateMedia({ colorScheme: "dark" }).catch(() => {});
    await sleep(600);
    await shot(dock, "e2e-handoff-done-dark");
    await dock?.emulateMedia({ colorScheme: null }).catch(() => {});
  } finally {
    await h.close();
  }
};
