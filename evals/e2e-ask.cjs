// End-to-end for two things wat 0.1.7 adds to its terminal: lines selected and asked about with the
// fix key (wat reads only those lines, and nothing is typed in the shell), and the duck beside a
// caught failure hopping once its fix worked. The real Electron app with wat's terminal open, real
// shells, the mock model. e2e-tier2.cjs runs these after its own; alone:
//
//   pnpm --filter @wat/cli build && pnpm --filter @wat/panel build && xvfb-run -a node evals/e2e-tier2.cjs --only=select,menuask,hop
const fs = require("node:fs");
const path = require("node:path");
const { opener, until, sleep } = require("./e2e-open.cjs");

module.exports = async function askChecks(ctx) {
  const { launch, check, tmp, env, mockPort, SHOTS, lendKeychains, only = null } = ctx;
  const wants = (name) => !only || only.includes(name);
  const scale = Number(process.env.WAT_E2E_SCALE) || 1;
  const open = opener({ launch, tmp, env, mockPort, scale, lendKeychains });
  const shot = async (page, name) => page?.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => {});
  const fixKey = process.platform === "darwin" ? "Meta+." : "Control+.";
  const MODEL_WAIT = 30000;
  const dockText = async (h) => {
    const d = await h.dock();
    return d ? d.evaluate(() => document.body.innerText).catch(() => "") : "";
  };
  const commands = async (h) => (await h.state()).sessions.flatMap((s) => s.entries).length;

  // ── Ask about what you selected ─────────────────────────────────────────────────────────────
  // A command printed three lines and ended well; the middle one is an error. Selected, then the
  // fix key: the panel opens on those lines alone, as a selection, and the shell gets no keys.
  if (wants("select")) {
    const home = path.join(tmp, "select-home");
    const shop = path.join(home, "code", "shop");
    fs.mkdirSync(shop, { recursive: true });
    const h = await open("select", { cwd: shop, home });
    try {
      await h.atPrompt();
      const cmd = "printf 'GET / 200\\nError: connect ECONNREFUSED 127.0.0.1:5432\\nGET /about 200\\n'";
      await h.key(cmd);
      await h.entry(cmd);
      await h.atPrompt();
      const row = await h.term.evaluate(() => {
        const b = window.__watTerm.term.buffer.active;
        for (let i = b.length - 1; i >= 0; i--) if (b.getLine(i).translateToString(true).startsWith("Error: connect")) return i;
        return -1;
      });
      await h.term.evaluate((r) => window.__watTerm.term.selectLines(r, r), row);
      const before = await commands(h);
      await h.term.evaluate(() => window.__watTerm.term.focus());
      await h.term.keyboard.press(fixKey);
      await until(async () => (await h.state()).dock.open, 8000);
      const shown = (await until(async () => { const t = await dockText(h); return /That line is an error/.test(t) && !/Writing the screen/.test(t) ? t : null; }, MODEL_WAIT)) ?? (await dockText(h));
      check("lines selected in wat's terminal, then the fix key: the panel opens on them", /That line is an error/.test(shown) && /ECONNREFUSED/.test(shown), shown.replace(/\s+/g, " ").slice(0, 120));
      const dock = await h.dock();
      await dock?.getByRole("button", { name: "What wat sent" }).click().catch(() => {});
      const sent = (await dock?.getByRole("region", { name: "What wat sent to the model" }).innerText({ timeout: 4000 }).catch(() => "")) ?? "";
      check("what was sent is those lines alone, as a selection, with the command that printed them", /"outputSource": "selection"/.test(sent) && /"output": "Error: connect ECONNREFUSED 127\.0\.0\.1:5432"/.test(sent) && /"cmd": "printf /.test(sent), sent.replace(/\s+/g, " ").slice(170, 420));
      await sleep(400);
      check("and nothing was typed in the shell", (await commands(h)) === before, `${before} commands before, ${await commands(h)} after`);
      await shot(h.term, "e2e-select");
      await shot(dock, "e2e-select-panel");
    } finally {
      await h.close();
    }
  }

  // ── Ask wat about this, from the right-click menu ───────────────────────────────────────────
  // Nothing selected: a right-click on a line asks about that whole line, which is selected first
  // so you see what wat reads. Lines selected, then a right-click on them: those lines are asked.
  // (A native menu can't be clicked from here; its line is picked through the main process's hook.)
  if (wants("menuask")) {
    const home = path.join(tmp, "menuask-home");
    const shop = path.join(home, "code", "shop");
    fs.mkdirSync(shop, { recursive: true });
    const h = await open("menuask", { cwd: shop, home });
    const cellOf = (word) =>
      h.term.evaluate((word) => {
        const p = window.__watTerm.panes()[0];
        const screen = document.querySelector(".tab-panes:not([hidden]) .pane .xterm-screen");
        const rows = p.text.split("\n");
        const row = rows.findLastIndex((l) => l.includes(word));
        if (row < 0) return null;
        const r = screen.getBoundingClientRect();
        const col = rows[row].indexOf(word) + 1;
        return { x: r.x + ((col + 0.5) * r.width) / p.cols, y: r.y + ((row + 0.5) * r.height) / p.rows };
      }, word);
    const menuAsked = () => h.app.evaluate(() => globalThis.__watMenu.asked());
    const rightClick = async (at) => {
      const before = await menuAsked();
      await h.term.mouse.click(at.x, at.y, { button: "right" });
      return until(async () => ((await menuAsked()) > before && (await h.app.evaluate(() => globalThis.__watMenu.up())) ? h.app.evaluate(() => globalThis.__watMenu.lines()) : null), 4000);
    };
    const pick = (action) => h.app.evaluate((_electron, a) => globalThis.__watMenu.pick(a), action);
    const sentText = async () => {
      const dock = await h.dock();
      await dock?.getByRole("button", { name: "What wat sent" }).click().catch(() => {});
      return (await dock?.getByRole("region", { name: "What wat sent to the model" }).innerText({ timeout: 4000 }).catch(() => "")) ?? "";
    };
    try {
      await h.atPrompt();
      const cmd = "printf 'GET / 200\\nError: connect ECONNREFUSED 127.0.0.1:5432\\nGET /about 200\\n'";
      await h.key(cmd);
      await h.entry(cmd);
      await h.atPrompt();
      const before = await commands(h);
      const lines = await rightClick(await cellOf("ECONNREFUSED"));
      const ask = lines?.find((l) => l.action === "ask");
      check("right-click menu: Ask wat about this comes first, with the fix key beside it", lines?.[0]?.label === "Ask wat about this" && ask?.enabled === true && ask?.accelerator === (process.platform === "darwin" ? "Cmd+." : "Ctrl+."), JSON.stringify(lines?.[0]));
      await pick("ask");
      await until(async () => (await h.state()).dock.open, 8000);
      const shown = (await until(async () => { const t = await dockText(h); return /That line is an error/.test(t) && !/Writing the screen/.test(t) ? t : null; }, MODEL_WAIT)) ?? (await dockText(h));
      // (the panel can narrow the terminal and its lines reflow: what is selected then is that line or nothing, never another)
      const selected = await h.term.evaluate(() => window.__watTerm.term.getSelection().trim());
      check("right-click a line with nothing selected, Ask: that whole line is selected and asked about", /That line is an error/.test(shown) && (selected === "Error: connect ECONNREFUSED 127.0.0.1:5432" || selected === ""), `${JSON.stringify(selected)} ${shown.replace(/\s+/g, " ").slice(0, 100)}`);
      const sent = await sentText();
      check("right-click Ask sends that line alone, as a selection, with the command that printed it", /"outputSource": "selection"/.test(sent) && /"output": "Error: connect ECONNREFUSED 127\.0\.0\.1:5432"/.test(sent) && /"cmd": "printf /.test(sent), sent.replace(/\s+/g, " ").slice(170, 420));
      await sleep(400);
      check("right-click Ask types nothing in the shell", (await commands(h)) === before, `${before} commands before, ${await commands(h)} after`);
      await shot(h.term, "e2e-menu-ask");

      // two lines selected, a right-click on them: both are asked about, and the selection stays
      await h.closeDock();
      const row = await h.term.evaluate(() => {
        const b = window.__watTerm.term.buffer.active;
        for (let i = b.length - 1; i >= 0; i--) if (b.getLine(i).translateToString(true).startsWith("GET / 200")) return i;
        return -1;
      });
      await h.term.evaluate((r) => window.__watTerm.term.selectLines(r, r + 1), row);
      const both = await rightClick(await cellOf("ECONNREFUSED"));
      const kept = await h.term.evaluate(() => window.__watTerm.term.getSelection());
      check("lines selected, then a right-click on them: the selection stays and Ask can be picked", !!both && both[0].enabled && /GET \/ 200\s*\nError: connect/.test(kept), JSON.stringify(kept));
      await pick("copy");
      // narrower, the long command line wraps and the lines under it move down: the selection doesn't stay on other lines
      const narrowed = await h.app.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith("terminal.html"));
        if (!w) return false;
        const b = w.getBounds();
        w.setBounds({ ...b, width: 520 });
        return true;
      });
      await sleep(800);
      const after = await h.term.evaluate(() => window.__watTerm.term.getSelection());
      check("the window narrowed and the lines reflowed: the selection goes rather than cover other lines", narrowed && (after === "" || /GET \/ 200\s*\nError: connect/.test(after)), JSON.stringify(after));
    } finally {
      await h.close();
    }
  }

  // ── The duck hops when the fix worked ───────────────────────────────────────────────────────
  // A script that isn't executable fails and is caught; its fix (make it executable, run it again)
  // works, and the duck beside the failure says so with one hop.
  if (wants("hop")) {
    const home = path.join(tmp, "hop-home");
    const api = path.join(home, "code", "api");
    fs.mkdirSync(api, { recursive: true });
    fs.writeFileSync(path.join(api, "deploy.sh"), "#!/bin/sh\necho deployed\n", { mode: 0o644 });
    const h = await open("hop", { cwd: api, home });
    try {
      await h.atPrompt();
      await h.key("./deploy.sh");
      const failed = await h.entry("./deploy.sh");
      const duck = () => h.term.evaluate(() => window.__watTerm.tabs()[0].ducks.find(Boolean) ?? null);
      await until(async () => (await duck())?.shown, 8000);
      await h.term.evaluate(() => window.__watTerm.term.focus());
      await h.term.keyboard.press(fixKey);
      await until(async () => (await h.state()).dock.open, 8000);
      await until(async () => { const t = await dockText(h); return /deploy\.sh isn't executable/.test(t) && !/Writing the screen/.test(t) ? t : null; }, MODEL_WAIT);
      const dock = await h.dock();
      check("before the fix, the duck is still", (await duck())?.state !== "fixed", JSON.stringify(await duck()));
      await dock?.getByRole("button", { name: /^Make it executable and rerun/ }).first().click();
      await sleep(450);
      await dock?.locator("main [data-phase=confirm] button").first().click().catch(() => {});
      const ran = await until(async () => (await h.state()).sessions.flatMap((s) => s.entries).find((e) => e.command === "./deploy.sh" && e.exitCode === 0), 15000);
      const hopped = await until(async () => ((await duck())?.state === "fixed" ? await duck() : null), 10000);
      check("its fix worked: the duck beside the failure hops, once", failed?.exitCode === 126 && !!ran && !!hopped, `failed ${failed?.exitCode}, rerun ${ran ? ran.exitCode : "none"}, duck ${JSON.stringify(await duck())}`);
      const says = await h.term.evaluate(() => document.querySelector(".wat-caught .wat-duck")?.getAttribute("aria-label") ?? "");
      check("and says the fix worked", /That fix worked/.test(says), says);
      await shot(h.term, "e2e-hop");
    } finally {
      await h.close();
    }
  }
};
