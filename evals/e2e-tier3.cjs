// End-to-end for what wat's terminal gained in 0.1.6: a file dropped or a picture pasted is typed as
// its path; a closed tab opens again. The real Electron app with wat's terminal open, real shells. e2e-tier2.cjs runs these
// after its own; alone (to work on one of them):
//
//   pnpm --filter @wat/cli build && pnpm --filter @wat/panel build && xvfb-run -a node evals/e2e-tier2.cjs --only=drop,reopen
const fs = require("node:fs");
const path = require("node:path");
const { opener, until, sleep } = require("./e2e-open.cjs");

module.exports = async function tier3(ctx) {
  const { launch, check, tmp, env, mockPort, SHOTS, only = null } = ctx;
  const wants = (name) => !only || only.includes(name);
  const scale = Number(process.env.WAT_E2E_SCALE) || 1;
  const open = opener({ launch, tmp, env, mockPort, scale });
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
      await h.app.evaluate(({ clipboard, nativeImage }) => {
        clipboard.clear();
        clipboard.writeImage(nativeImage.createFromBitmap(Buffer.alloc(8 * 8 * 4, 200), { width: 8, height: 8 }));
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
      check("paste: its path is typed at the cursor, and nothing ran", !!typed2 && typed2.endsWith(`printf '[%s]' ${file}`) && (await commands(h)) === before2, typed2 ?? "(nothing typed)");
      await h.term.keyboard.press("Enter");
      await h.atPrompt();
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
  // one again in its folder, its old lines dimmed above a new shell. What was running is not.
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
      check("reopen: its old lines are there, dimmed, and the line typed but never run is not", (await dim("hello from web")) === true && !(await shown(h, "typed but never run")), String(await dim("hello from web")));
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
};
