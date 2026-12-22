// End-to-end for what wat's terminal gained in 0.1.6: a file dropped or a picture pasted is typed as
// its path; a closed tab opens again; a tab splits into panes; the first run's welcome. The real
// Electron app with wat's terminal open, real shells. e2e-tier2.cjs runs these
// after its own; alone (to work on one of them):
//
//   pnpm --filter @wat/cli build && pnpm --filter @wat/panel build && xvfb-run -a node evals/e2e-tier2.cjs --only=drop,reopen,panes,welcome
const fs = require("node:fs");
const path = require("node:path");
const { opener, until, sleep } = require("./e2e-open.cjs");

module.exports = async function tier3(ctx) {
  const { launch, check, tmp, env, mockPort, SHOTS, lendKeychains, only = null } = ctx;
  const wants = (name) => !only || only.includes(name);
  const scale = Number(process.env.WAT_E2E_SCALE) || 1;
  const open = opener({ launch, tmp, env, mockPort, scale, lendKeychains });
  const shot = async (page, name) => page?.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => {});
  const mac = process.platform === "darwin";
  const pasteKey = mac ? "Meta+V" : "Control+Shift+V";
  /** Commands the window's log holds, so far. */
  const commands = async (h) => (await h.state()).sessions.flatMap((s) => s.entries).length;
  /** The terminal's lines as the shell wrote them (a line wrapped across rows is one), without trailing blanks. */
  const lines = (h) =>
    h.term.evaluate(() => {
      const b = window.__watTerm.term.buffer.active;
      const out = [];
      for (let i = 0; i < b.length; i++) {
        const row = b.getLine(i);
        const s = row.translateToString(false);
        if (row.isWrapped && out.length) out[out.length - 1] += s;
        else out.push(s);
      }
      return out.map((l) => l.trimEnd()).filter(Boolean);
    });
  /** The shell's line as typed so far, with no Enter. */
  const lastLine = async (h) => (await lines(h)).pop() ?? "";
  const shown = async (h, text) => (await lines(h)).some((l) => l.includes(text));

  // ── 8a. Drop a file, paste a picture ───────────────────────────────────────────────────────
  // Files dropped on the terminal (real files: Chromium's own file objects, the kind a drag from
  // Finder or Files hands over) are typed as their paths; a picture on the clipboard is saved under
  // ~/.wat/pastes and its path typed. Nothing runs before Enter, and bash reads each path back as it is.
  if (wants("drop")) {
    const home = path.join(tmp, "drop-home");
    const shots = path.join(home, "Desktop");
    fs.mkdirSync(shots, { recursive: true });
    const one = path.join(shots, "Screen Shot 2026-12-18 at 9.30.15 AM.png");
    const two = path.join(shots, "it's (final) $draft.txt");
    fs.writeFileSync(one, "png");
    fs.writeFileSync(two, "notes");
    const h = await open("drop", { cwd: home, home });
    try {
      await h.atPrompt();
      await h.term.evaluate(() => window.__watTerm.term.focus());
      await h.term.keyboard.type("printf '[%s]' ", { delay: 3 });
      const before = await commands(h);
      // the files, as the page gets them from a real drag
      await h.term.evaluate(() => {
        const input = Object.assign(document.createElement("input"), { type: "file", multiple: true, id: "e2e-files" });
        input.hidden = true;
        document.body.append(input);
      });
      await h.term.setInputFiles("#e2e-files", [one, two]);
      const lit = await h.term.evaluate(() => {
        const files = document.getElementById("e2e-files").files;
        const dt = new DataTransfer();
        for (const f of files) dt.items.add(f);
        const at = document.querySelector(".pane:not([hidden]) .xterm-screen") ?? document.querySelector(".pane:not([hidden])");
        at.dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt, bubbles: true, cancelable: true }));
        at.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
        window.__e2eDrop = dt;
        return !!document.querySelector(".pane.dropping:not([hidden])");
      });
      await shot(h.term, "drop-over");
      await h.term.evaluate(() => {
        const at = document.querySelector(".pane:not([hidden]) .xterm-screen") ?? document.querySelector(".pane:not([hidden])");
        at.dispatchEvent(new DragEvent("drop", { dataTransfer: window.__e2eDrop, bubbles: true, cancelable: true }));
        document.getElementById("e2e-files").remove();
      });
      const typed = await until(async () => ((await lastLine(h)).includes("draft") ? lastLine(h) : null), 5000);
      check("drop: a file carried over the terminal rings the pane it will be typed in, and the ring goes on drop", lit && (await h.term.locator(".pane.dropping").count()) === 0);
      check(
        "drop: two files dropped are typed as their paths, quoted for the shell, a space after each",
        !!typed && typed.includes("Screen\\ Shot\\ 2026-12-18\\ at\\ 9.30.15\\ AM.png") && typed.includes("it\\'s\\ \\(final\\)\\ \\$draft.txt"),
        typed ?? "(nothing typed)",
      );
      await sleep(400);
      check("drop: nothing ran: no command in the log until Enter", (await commands(h)) === before);
      await h.term.keyboard.press("Enter");
      await h.atPrompt();
      const back = await until(() => shown(h, `[${one}][${two}]`), 5000);
      check("drop: and bash reads each path back exactly", !!back, (await lines(h)).filter((l) => l.startsWith("[")).pop() ?? "");

      // A picture and no text on the clipboard: saved under ~/.wat/pastes (mode 600), its path typed.
      await h.app.evaluate(async ({ clipboard, ClipboardItem, nativeImage }) => {
        clipboard.clear();
        const png = nativeImage.createFromBitmap(Buffer.alloc(8 * 8 * 4, 200), { width: 8, height: 8 }).toPNG();
        await clipboard.write([new ClipboardItem({ "image/png": new Blob([new Uint8Array(png)], { type: "image/png" }) })]);
      });
      await h.term.evaluate(() => window.__watTerm.term.focus());
      await h.term.keyboard.type("printf '[%s]' ", { delay: 3 });
      const before2 = await commands(h);
      await h.term.keyboard.press(pasteKey);
      const pastes = path.join(h.watHome, "pastes");
      const saved = await until(() => (fs.existsSync(pastes) ? fs.readdirSync(pastes).find((n) => /^paste-\d{8}-\d{6}\.png$/.test(n)) : null), 5000);
      const file = saved ? path.join(pastes, saved) : "";
      const typed2 = await until(async () => ((await lastLine(h)).includes("paste-") ? lastLine(h) : null), 5000);
      check(
        "paste: a picture is saved as a PNG only you can read, in ~/.wat/pastes",
        !!saved && fs.readFileSync(file).subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) && (fs.statSync(file).mode & 0o777) === 0o600 && (fs.statSync(pastes).mode & 0o777) === 0o700,
        saved ?? "(none)",
      );
      // (what bash reads back after Enter, as for the drop: the line's echo can lose letters where it
      // wraps, when the prompt starts partway along a row, as it does here after printf's output)
      const ran2 = (await commands(h)) !== before2;
      await h.term.keyboard.press("Enter");
      await h.atPrompt();
      const read2 = !!file && (await lines(h)).some((l) => l.includes(`[${file}]`));
      check("paste: its path is typed at the cursor, nothing ran, and bash reads it back exactly", !!typed2 && typed2.includes(`printf '[%s]' `) && !ran2 && read2, typed2 ?? "(nothing typed)");
      await shot(h.term, "paste-picture");

      // Text on the clipboard: pasted as it always was, and no picture is saved.
      await h.app.evaluate(({ clipboard }) => clipboard.writeText("echo pasted words"));
      await h.term.evaluate(() => window.__watTerm.term.focus());
      await h.term.keyboard.press(pasteKey);
      const typed3 = await until(async () => ((await lastLine(h)).includes("echo pasted words") ? lastLine(h) : null), 5000);
      check("paste: text is pasted as it always was, and no picture is saved", !!typed3 && fs.readdirSync(pastes).length === 1, typed3 ?? "(nothing typed)");
      await h.term.keyboard.press("Enter");
      await h.atPrompt();
    } finally {
      await h.close();
    }
  }

  // ── 8b. Reopen a closed tab ────────────────────────────────────────────────────────────────
  // Closed tabs are kept in the page's memory: the palette's line (⌘⇧T on a Mac) opens the last
  // one again in its folder, what it showed above a dim line and a new shell. What was running is not.
  if (wants("reopen")) {
    const home = path.join(tmp, "reopen-home");
    const api = path.join(home, "code", "api"), web = path.join(home, "code", "web");
    fs.mkdirSync(api, { recursive: true });
    fs.mkdirSync(web, { recursive: true });
    const h = await open("reopen", { cwd: api, home });
    const tabs = () => h.term.evaluate(() => window.__watTerm.tabs());
    const closed = () => h.term.evaluate(() => window.__watTerm.closed());
    const newTab = () => h.term.keyboard.press(mac ? "Meta+T" : "Control+Shift+T");
    const closeKey = () => h.term.keyboard.press(mac ? "Meta+W" : "Control+Shift+W");
    const reopenByPalette = async () => {
      await h.term.keyboard.press(mac ? "Meta+P" : "Control+Shift+P");
      await h.term.locator(".palette-field").waitFor({ timeout: 3000 }).catch(() => {});
      await h.term.keyboard.type("reopen", { delay: 10 });
      const first = await h.term.evaluate(() => window.__watTerm.palette().selected);
      await h.term.keyboard.press("Enter");
      return first;
    };
    /** Whether the line holding `text` is drawn dim. */
    const dim = (text) =>
      h.term.evaluate((text) => {
        const b = window.__watTerm.term.buffer.active;
        for (let i = 0; i < b.length; i++) {
          const row = b.getLine(i);
          const at = row.translateToString(true).indexOf(text);
          if (at >= 0) return !!row.getCell(at)?.isDim();
        }
        return null;
      }, text);
    const sessionIn = async (cwd) => (await h.state()).sessions.find((s) => s.cwd === cwd);
    try {
      await h.atPrompt();
      await h.key("echo first tab");
      await h.atPrompt();
      // a second tab, in web, with something on its screen; then closed
      await newTab();
      await until(async () => (await tabs()).length === 2 && (await h.term.evaluate(() => document.documentElement.dataset.watPrompt === "1")), 10000);
      await h.key(`cd ${web} && echo hello from web`);
      await until(() => shown(h, "hello from web"), 8000);
      await h.atPrompt();
      await h.term.keyboard.type("typed but never run", { delay: 3 });
      await closeKey();
      await until(async () => (await tabs()).length === 1, 8000);
      const kept = await closed();
      check("reopen: a closed tab is remembered with its folder and its lines, in the page only", kept.length === 1 && kept[0].cwd === web && kept[0].title === "web" && kept[0].lines > 0 && kept[0].running === null && kept[0].at === 1, JSON.stringify(kept));

      const picked = await reopenByPalette();
      const back = await until(async () => ((await tabs()).length === 2 && (await sessionIn(web)) ? tabs() : null), 10000);
      await h.atPrompt();
      await until(() => shown(h, "hello from web"), 5000);
      const s = await sessionIn(web);
      check("reopen: the palette's line opens it again, where it was in the strip, in its folder", picked === "Reopen closed tab" && !!back && back[1]?.cwd === web && back[1]?.active, JSON.stringify(back?.map((t) => [t.title, t.cwd, t.active])));
      const order = (await lines(h)).findIndex((l) => l.includes("hello from web")) < (await lines(h)).findIndex((l) => l.includes("── closed ·"));
      check("reopen: its old lines are there as they were, a dim line under them, and the line typed but never run is not", (await dim("hello from web")) === false && (await dim("── closed ·")) === true && order && !(await shown(h, "typed but never run")), `${await dim("hello from web")} ${await dim("── closed ·")} ${order}`);
      check("reopen: nothing ran in the new shell, and the palette has no tab to reopen now", s && s.entries.length === 0 && (await closed()).length === 0, `${s?.entries.length} command(s)`);
      await shot(h.term, "reopen-tab");

      // A tab closed while something ran: reopened, it says so, and nothing is started again.
      await h.key("sleep 30");
      await until(async () => (await tabs())[1]?.state === "running", 8000);
      await closeKey();
      await h.term.locator("#ask .yes").click({ timeout: 4000 }).catch(() => {});
      await until(async () => (await tabs()).length === 1, 8000);
      await reopenByPalette();
      await until(async () => (await tabs()).length === 2, 10000);
      await h.atPrompt();
      const said = await until(() => shown(h, "sleep 30 was running when the tab closed. It was not started again."), 5000);
      const again = (await h.state()).sessions.find((x) => x.cwd === web);
      check("reopen: a tab closed while a program ran says it was not started again, and it wasn't", !!said && again?.entries.length === 0 && !(await h.screen()).match(/\$ sleep 30\s*$/), `${again?.entries.length} command(s)`);
    } finally {
      await h.close();
    }
  }

  // ── 8c. Split panes ────────────────────────────────────────────────────────────────────────
  // A tab splits right and down, each pane its own shell in the folder of the pane it came from;
  // keys move between them, the line between two halves drags, closing one gives its half back,
  // and the layout with each pane's folder is there again at the next launch.
  if (wants("panes")) {
    const home = path.join(tmp, "panes-home");
    const api = path.join(home, "code", "api"), web = path.join(home, "code", "web");
    fs.mkdirSync(api, { recursive: true });
    fs.mkdirSync(web, { recursive: true });
    const panes = (h) => h.term.evaluate(() => window.__watTerm.panes());
    const keyOf = { right: mac ? "Meta+D" : "Control+Shift+O", down: mac ? "Meta+Shift+D" : "Control+Shift+E", close: mac ? "Meta+W" : "Control+Shift+W", left: mac ? "Meta+Alt+ArrowLeft" : "Control+Alt+ArrowLeft" };
    const settled = (h, n) => until(async () => { const p = await panes(h); return p.length === n && p.every((x) => x.id) && (await h.term.evaluate(() => document.documentElement.dataset.watPrompt === "1")) ? p : null; }, 10000);
    let tabsAt = null;
    let h = await open("panes", { cwd: api, home, width: 900, height: 600 });
    try {
      await h.atPrompt();
      await h.term.keyboard.press(keyOf.right);
      let p = await settled(h, 2);
      check("panes: split right: a second shell beside the first, in its folder, with the keys", !!p && p[1].focused && p[1].x > p[0].x + p[0].w - 2 && Math.abs(p[1].y - p[0].y) < 2 && p[1].cwd === api && (await h.state()).sessions.length === 2, JSON.stringify(p?.map((x) => [x.x, x.y, x.w, x.h, x.cols, x.focused])));
      await h.atPrompt();
      await h.key(`cd ${web} && echo on the right`);
      await until(async () => (await panes(h))[1]?.text.includes("on the right"), 8000);
      p = await panes(h);
      check("panes: what is typed goes to the pane in front only", p[1].text.includes("on the right") && !p[0].text.includes("on the right"));

      await h.term.keyboard.press(keyOf.down);
      p = await settled(h, 3);
      check("panes: split down: the right half splits, the new shell below, in the folder it was in", !!p && p[2].focused && p[2].y > p[1].y + p[1].h - 2 && Math.abs(p[2].x - p[1].x) < 2 && p[2].cwd === web, JSON.stringify(p?.map((x) => [x.x, x.y, x.w, x.h, x.cwd.slice(-3)])));
      await h.term.keyboard.press(keyOf.left);
      await sleep(200);
      p = await panes(h);
      const strip = await h.term.evaluate(() => window.__watTerm.tabs());
      check("panes: Ctrl+Alt+Left (⌘⌥← on a Mac) moves to the pane that way; the strip still has one tab", p[0].focused && strip.length === 1 && strip[0].panes === 3, JSON.stringify(strip.map((t) => [t.title, t.panes])));
      await h.atPrompt();
      await shot(h.term, "panes-three");

      // the line between the halves drags, and the shells hear their new size
      const line = h.term.locator(".tab-panes:not([hidden]) > .split > .divider").first();
      const box = await line.boundingBox();
      const before = (await panes(h))[0];
      if (box) {
        await h.term.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await h.term.mouse.down();
        await h.term.mouse.move(box.x - 150, box.y + box.height / 2, { steps: 6 });
        await h.term.mouse.up();
      }
      const after = await until(async () => { const x = (await panes(h))[0]; return x.cols < before.cols - 8 ? x : null; }, 4000);
      await h.key("tput cols");
      const told = await until(async () => { const x = (await panes(h))[0]; return x.text.includes(`\n${x.cols}\n`) || x.text.endsWith(`\n${x.cols}`) ? x : null; }, 6000);
      check("panes: dragging the line gives the left pane fewer columns, and its shell is told", !!after && !!told, `${before.cols} -> ${after?.cols}`);

      // closing the pane in front gives its half back; the window and the other shells stay
      await h.term.keyboard.press(keyOf.close);
      p = await until(async () => { const x = await panes(h); return x.length === 2 ? x : null; }, 8000);
      check("panes: ⌘W / Ctrl+Shift+W closes the pane in front, the one beside it takes its place and the keys", !!p && p.some((x) => x.focused) && p[0].x < 30 && p[0].w > 600 && (await h.state()).sessions.length === 2, JSON.stringify(p?.map((x) => [x.x, x.y, x.w, x.h, x.focused])));
      // (where the app keeps it: on macOS the launcher gives each app the data folder its HOME would)
      tabsAt = await h.app.evaluate(() => globalThis.__watTerminal.tabsFile());
    } finally {
      await h.close();
    }

    // the next launch: the same panes, each in its folder
    const saved = JSON.parse(fs.existsSync(tabsAt ?? "") ? fs.readFileSync(tabsAt, "utf8") : "{}");
    const kept = saved.windows?.[0]?.tabs?.[0]?.panes;
    check("panes: the layout is written down with each pane's folder and nothing else", kept?.split === "down" && kept.a?.pane?.cwd === web && kept.b?.pane?.cwd === web && !JSON.stringify(saved).includes("on the right"), JSON.stringify(saved).slice(0, 300));
    h = await open("panes", { cwd: api, home, width: 900, height: 600 });
    try {
      const p = await settled(h, 2);
      check("panes: and at the next launch the tab opens split the same way, each pane in its folder", !!p && p[1].y > p[0].y + p[0].h - 2 && p.every((x) => x.cwd === web), JSON.stringify(p?.map((x) => [x.x, x.y, x.w, x.h, x.cwd])));
    } finally {
      await h.close();
    }
  }

  // ── 8d. The first run's welcome ──────────────────────────────────────────────────────────────
  // Beside the terminal, before Settings: the look, the settings of another terminal whose config is
  // here (read on the click, never written), and the guard for the agents that have run here. Each
  // step changes nothing until its own click; the last one leads to Settings as the first run did.
  if (wants("welcome")) {
    const home = path.join(tmp, "welcome-home");
    const kitty = path.join(home, ".config", "kitty", "kitty.conf");
    const alacritty = path.join(home, ".config", "alacritty", "alacritty.toml");
    fs.mkdirSync(path.dirname(kitty), { recursive: true });
    fs.mkdirSync(path.dirname(alacritty), { recursive: true });
    fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
    const kittyText = "font_size 15\nbackground #101418\nforeground #d0d0d0\ncursor_shape beam\nmap ctrl+t new_tab\n";
    fs.writeFileSync(kitty, kittyText);
    fs.writeFileSync(alacritty, "[font]\nsize = 13\n");
    const kittyBefore = fs.statSync(kitty).mtimeMs;
    const claudeFile = path.join(home, ".claude", "settings.json");
    const h = await open("welcome", { cwd: home, home, args: ["--welcome"] });
    const cfg = () => JSON.parse(fs.readFileSync(path.join(h.watHome, "config.json"), "utf8")).terminal ?? {};
    try {
      const dock = await h.dock();
      const at = () => dock?.evaluate(() => document.querySelector("[data-welcome]")?.getAttribute("data-welcome") ?? (document.querySelector('[data-screen="settings"]') ? "settings" : null)).catch(() => null);
      const first = await until(async () => ((await at()) === "look" ? true : null), 10000);
      const steps = first ? await dock.locator('ol[aria-label="Steps"] li').allInnerTexts() : [];
      await sleep(600);
      await shot(dock, "welcome-look");
      check("welcome: the first run opens it beside the terminal: the look, your settings, the agent guard", !!first && steps.join("|") === "1. Look|2. Your settings|3. Agent guard" && (await h.state()).dock.open, JSON.stringify(steps));

      const bgBefore = await h.term.evaluate(() => window.__watTerm.term.options.theme?.background);
      await dock.locator('[data-terminal-theme="nord"]').click();
      const nord = await until(async () => (cfg().theme === "nord" ? true : null), 5000);
      const bgAfter = await until(async () => { const b = await h.term.evaluate(() => window.__watTerm.term.options.theme?.background); return b !== bgBefore ? b : null; }, 5000);
      check("welcome: a colour picked is the terminal's at once, and saved", !!nord && !!bgAfter, `${bgBefore} -> ${bgAfter}`);

      await dock.locator("[data-welcome-next]").click();
      await until(async () => ((await at()) === "bring" ? true : null), 5000);
      const offered = await until(async () => { const o = await dock.locator("[data-terminal-from-read]").evaluateAll((els) => els.map((e) => e.textContent)); return o.length ? o : null; }, 5000);
      await shot(dock, "welcome-bring");
      check("welcome: a button for each terminal whose config is here, and none for one that isn't", JSON.stringify(offered) === JSON.stringify(["Use my kitty settings", "Use my Alacritty settings"]), JSON.stringify(offered));
      await dock.locator('[data-terminal-from-read="kitty"]').click();
      await dock.locator('[data-terminal-from-found="kitty"]').waitFor({ timeout: 5000 }).catch(() => {});
      const told = await dock.locator('[data-terminal-from-found="kitty"]').innerText().catch(() => "");
      const t = await until(async () => { const c = cfg(); return c.fontSize === 15 && c.colors?.from === "kitty" ? c : null; }, 5000);
      check("welcome: a click reads kitty's config and brings its font, colours and cursor over; the file is left as it was", !!t && t.colors.background === "#101418" && t.cursorStyle === "bar" && fs.readFileSync(kitty, "utf8") === kittyText && fs.statSync(kitty).mtimeMs === kittyBefore && /kitty\.conf/.test(told), `${JSON.stringify(t && { fontSize: t.fontSize, cursor: t.cursorStyle, bg: t.colors?.background })} ${told.replace(/\s+/g, " ").slice(0, 160)}`);

      await dock.locator("[data-welcome-next]").click();
      await until(async () => ((await at()) === "guard" ? true : null), 5000);
      const rows = await until(async () => { const r = await dock.locator("[data-guard-agent]").evaluateAll((els) => els.map((e) => e.getAttribute("data-guard-agent"))); return r.length ? r : null; }, 8000);
      await shot(dock, "welcome-guard");
      check("welcome: the guard step names only the agents that have run here, and nothing is written yet", JSON.stringify(rows) === JSON.stringify(["claude"]) && !fs.existsSync(claudeFile) && (await dock.locator("[data-welcome-skip]").count()) === 0, JSON.stringify(rows));
      await dock.locator("[data-guard-open]").click();
      await dock.locator("[data-guard-snippet]").waitFor({ timeout: 5000 }).catch(() => {});
      const snippet = await dock.locator("[data-guard-snippet]").innerText().catch(() => "");
      const shownFirst = !fs.existsSync(claudeFile) && /PreToolUse/.test(snippet);
      await dock.locator("[data-guard-go]").click();
      const written = await until(async () => (fs.existsSync(claudeFile) && /wat/.test(fs.readFileSync(claudeFile, "utf8")) ? true : null), 5000);
      check("welcome: its file and JSON are shown first, and the hook goes in only on the click", shownFirst && !!written, snippet.replace(/\s+/g, " ").slice(0, 120));

      await dock.locator("[data-welcome-next]").click();
      const settings = await until(async () => ((await at()) === "settings" ? true : null), 5000);
      const title = await dock.locator('[data-screen="settings"] h1').first().innerText().catch(() => "");
      check("welcome: the last Next leads to Settings, as the first run did before", !!settings && /Who draws your screens/.test(title), title);
    } finally {
      await h.close();
    }

    // Skipped: nothing changes, and Settings is there
    const bare = path.join(tmp, "welcome-bare");
    fs.mkdirSync(path.join(bare, ".config", "kitty"), { recursive: true });
    fs.writeFileSync(path.join(bare, ".config", "kitty", "kitty.conf"), "font_size 9\n");
    const b = await open("welcome-bare", { cwd: bare, home: bare, args: ["--welcome"] });
    try {
      const dock = await b.dock();
      await dock?.locator("[data-welcome]").waitFor({ timeout: 10000 }).catch(() => {});
      const steps = await dock.locator('ol[aria-label="Steps"] li').allInnerTexts().catch(() => []);
      await dock.locator("[data-welcome-skip]").click();
      await dock.locator('[data-screen="settings"]').waitFor({ timeout: 5000 }).catch(() => {});
      const t = JSON.parse(fs.readFileSync(path.join(b.watHome, "config.json"), "utf8")).terminal ?? {};
      check("welcome: with no agent here there is no guard step; Skip the rest leads to Settings and changes nothing", steps.join("|") === "1. Look|2. Your settings" && (await dock.locator('[data-screen="settings"]').count()) === 1 && Object.keys(t).length === 0, `${JSON.stringify(steps)} ${JSON.stringify(t)}`);
    } finally {
      await b.close();
    }
  }

  // 9. What the terminal gained in 0.1.7 (e2e-tier4.cjs).
  await require("./e2e-tier4.cjs")(ctx);
};
