// End-to-end for what wat's terminal gained in 0.1.7: find in the terminal, the right-click menu,
// and the Mac's line keys. The real Electron app with wat's terminal open, real shells.
// e2e-tier3.cjs runs these after its own; alone (to work on one of them):
//
//   pnpm --filter @wat/cli build && pnpm --filter @wat/panel build && xvfb-run -a node evals/e2e-tier2.cjs --only=find,menu,mackeys
const fs = require("node:fs");
const path = require("node:path");
const { opener, until, sleep } = require("./e2e-open.cjs");

module.exports = async function tier4(ctx) {
  const { launch, check, tmp, env, mockPort, SHOTS, lendKeychains, only = null } = ctx;
  const wants = (name) => !only || only.includes(name);
  const scale = Number(process.env.WAT_E2E_SCALE) || 1;
  const open = opener({ launch, tmp, env, mockPort, scale, lendKeychains });
  const shot = async (page, name) => page?.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => {});
  const mac = process.platform === "darwin";
  const findKey = mac ? "Meta+F" : "Control+Shift+F";
  const splitRight = mac ? "Meta+D" : "Control+Shift+O";
  /** What the find bar shows (renderer/term-find.ts), and where it is. */
  const bar = (h) =>
    h.term.evaluate(() => {
      const el = document.querySelector(".find-bar");
      const r = el?.getBoundingClientRect();
      const field = el?.querySelector("input");
      return { ...window.__watFind.view(), at: r && !el.hidden ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null, label: field?.getAttribute("aria-label") ?? null, status: el?.querySelector('[role="status"]')?.textContent ?? null };
    });
  const panes = (h) => h.term.evaluate(() => window.__watTerm.panes());
  const typing = (h) => h.term.evaluate(() => document.activeElement?.classList.contains("xterm-helper-textarea") ?? false);
  /** Where on the page the word `word` is drawn, in the pane `i` of the tab in front (its last line that has it). */
  const cellOf = (h, i, word) =>
    h.term.evaluate(({ i, word }) => {
      const p = window.__watTerm.panes()[i];
      const screen = document.querySelectorAll(".tab-panes:not([hidden]) .pane .xterm-screen")[i];
      if (!p || !screen) return null;
      const rows = p.text.split("\n");
      const row = rows.findLastIndex((l) => l.includes(word));
      if (row < 0) return null;
      const r = screen.getBoundingClientRect();
      const col = rows[row].indexOf(word) + 1;
      return { x: r.x + ((col + 0.5) * r.width) / p.cols, y: r.y + ((row + 0.5) * r.height) / p.rows };
    }, { i, word });
  /** A blank place in pane `i`, below what is on it. */
  const blankOf = (h, i) =>
    h.term.evaluate((i) => {
      const p = window.__watTerm.panes()[i];
      const r = document.querySelectorAll(".tab-panes:not([hidden]) .pane .xterm-screen")[i].getBoundingClientRect();
      return { x: r.x + r.width * 0.6, y: r.y + r.height - (1.5 * r.height) / p.rows };
    }, i);
  const menuAsked = (h) => h.app.evaluate(() => globalThis.__watMenu.asked());
  /** A right-click at `at`: the menu the main process built for it (its lines), once it is up. */
  // (a Mac fades a closed menu out, and a right-click that comes during that is lost: a hand is never
  // that quick, a test is, so it waits a moment first and clicks once more if no menu came up)
  const rightClick = async (h, at) => {
    const lines = async (ms) => {
      const before = await menuAsked(h);
      await h.term.mouse.click(at.x, at.y, { button: "right" });
      return until(async () => ((await menuAsked(h)) > before && (await h.app.evaluate(() => globalThis.__watMenu.up())) ? h.app.evaluate(() => globalThis.__watMenu.lines()) : null), ms);
    };
    if (!mac) return lines(4000);
    await sleep(400);
    return (await lines(2500)) ?? (await sleep(400), lines(4000));
  };
  const pick = (h, action) => h.app.evaluate((_electron, a) => globalThis.__watMenu.pick(a), action);

  // ── 9a. Find in the terminal ───────────────────────────────────────────────────────────────
  // ⌘F (Ctrl+Shift+F elsewhere) opens a bar at the top right of the pane in front; it finds as you
  // type, any case, and counts; Enter and Shift+Enter move; Esc closes it, takes the marks away and
  // gives the keys back. With something selected it finds that. The palette has a line for it.
  if (wants("find")) {
    for (const look of ["dark", "light"]) {
      const home = path.join(tmp, `find-${look}-home`);
      fs.mkdirSync(home, { recursive: true });
      const h = await open(`find-${look}`, { cwd: home, home, width: 900, height: 600, config: look === "light" ? { theme: "solarized-light" } : {} });
      try {
        await h.atPrompt();
        // (the words are put together by the shell, so the line typed doesn't have them; and the word
        // is one a Mac's bash doesn't print in its banner, which links to support.apple.com)
        await h.key('a=em b=EM; printf "l${a}on tart\\nbanana L${a}on\\ncherry\\nL${b}ON pie\\n"');
        await until(async () => (await h.screen()).includes("LEMON pie"), 8000);
        await h.atPrompt();
        await h.term.keyboard.press(findKey);
        const opened = await until(async () => { const v = await bar(h); return v.open && v.focused ? v : null; }, 3000);
        const p = (await panes(h))[0];
        await h.term.keyboard.type("lemon", { delay: 15 });
        const counted = await until(async () => { const v = await bar(h); return /^[1-3] of 3$/.test(v.count) && v.front > 0 ? v : null; }, 4000);
        await sleep(300);
        await shot(h.term, `find-${look}`);
        if (look === "light") {
          check("find: in a light theme it opens and counts the same", !!counted, JSON.stringify(counted));
          continue;
        }
        check(
          "find: ⌘F / Ctrl+Shift+F opens a bar at the top right of the pane, the keys in its field, which says what it is",
          !!opened && !!opened.at && opened.at.y < p.y + 20 && opened.at.x + opened.at.w > p.x + p.w - 40 && opened.label === "Find in this terminal",
          JSON.stringify({ at: opened?.at, pane: [p.x, p.y, p.w, p.h], label: opened?.label }),
        );
        check("find: it finds as you type, in any case, and says which of how many (role=status)", !!counted && counted.status === counted.count && counted.marks >= 3 && /^lemon$/i.test(counted.selected), JSON.stringify(counted && { count: counted.count, marks: counted.marks, selected: counted.selected }));
        const n = Number(counted?.count.split(" ")[0]);
        await h.term.keyboard.press("Enter");
        // (the mark on the match in front is drawn with the next frame)
        const moved = await until(async () => { const v = await bar(h); return v.count === `${(n % 3) + 1} of 3` && v.front > 0 ? v : null; }, 3000);
        await h.term.keyboard.press("Shift+Enter");
        const back = await until(async () => { const v = await bar(h); return v.count === `${n} of 3` && v.front > 0 ? v : null; }, 3000);
        check("find: Enter goes to the next match and Shift+Enter back, the match in front marked on its own", !!moved && !!back && moved.match?.start.y !== back.match?.start.y && moved.front > 0 && back.front > 0, `${counted?.count} -> ${moved?.count} -> ${back?.count}`);
        if (mac) {
          await h.term.keyboard.press("Meta+G");
          const g = await until(async () => ((await bar(h)).count === `${(n % 3) + 1} of 3` ? true : null), 3000);
          await h.term.keyboard.press("Meta+Shift+G");
          const sg = await until(async () => ((await bar(h)).count === `${n} of 3` ? true : null), 3000);
          check("find: ⌘G and ⇧⌘G go to the next and the previous match too", !!g && !!sg);
        }
        await h.term.keyboard.type("zzz", { delay: 10 });
        const none = await until(async () => { const v = await bar(h); return v.count === "No matches" ? v : null; }, 3000);
        check("find: a word that isn't there says so, and marks nothing", !!none && none.marks === 0 && none.front === 0, JSON.stringify(none && { count: none.count, marks: none.marks }));
        await h.term.keyboard.press("Escape");
        const shut = await until(async () => { const v = await bar(h); return !v.open && (await typing(h)) ? v : null; }, 3000);
        const sel = await h.term.evaluate(() => window.__watTerm.term.hasSelection());
        await h.term.keyboard.type("echo after find", { delay: 3 });
        await h.term.keyboard.press("Enter");
        const typed = await h.entry("echo after find");
        check("find: Esc closes it, takes the marks away, and the keys are the terminal's again", !!shut && shut.marks === 0 && shut.front === 0 && !sel && !!typed, JSON.stringify(shut && { marks: shut.marks, front: shut.front, sel }));
        await h.atPrompt();

        // what is selected is what it finds, that one in front
        await h.term.evaluate(() => {
          const t = window.__watTerm.term;
          const b = t.buffer.active;
          for (let y = b.length - 1; y >= 0; y--) {
            const at = b.getLine(y).translateToString(true).indexOf("LEMON");
            if (at >= 0) return t.select(at, y, 5);
          }
        });
        await h.term.keyboard.press(findKey);
        const seeded = await until(async () => { const v = await bar(h); return v.open && v.count === "3 of 3" ? v : null; }, 3000);
        check("find: opened with something selected, it finds that", !!seeded && seeded.query === "LEMON" && seeded.selected === "LEMON", JSON.stringify(seeded && { query: seeded.query, count: seeded.count }));
        await h.term.keyboard.press("Escape");
        await until(async () => !(await bar(h)).open, 3000);

        // the palette's line (and before anything is typed, Down from the first group's last line goes on to the next group's first)
        await h.term.keyboard.press(mac ? "Meta+P" : "Control+Shift+P");
        await h.term.locator(".palette-field").waitFor({ timeout: 3000 }).catch(() => {});
        for (let i = 0; i < 4; i++) await h.term.keyboard.press("ArrowDown");
        const crossed = await h.term.evaluate(() => window.__watTerm.palette().selected);
        await h.term.keyboard.type("find", { delay: 10 });
        const line = await h.term.evaluate(() => window.__watTerm.palette().selected);
        await h.term.keyboard.press("Enter");
        const fromPalette = await until(async () => { const v = await bar(h); return v.open && v.focused ? v : null; }, 3000);
        check("find: the palette's Find line opens it; with nothing typed, Down crosses from one group into the next", line === "Find" && crossed === "My agents at work" && !!fromPalette, `${line}; Down x4 on ${crossed}`);
        await h.term.keyboard.press("Escape");
        await until(async () => !(await bar(h)).open, 3000);

        // split: it opens in the pane in front, and finds in that pane only
        await h.term.keyboard.press(splitRight);
        const two = await until(async () => { const x = await panes(h); return x.length === 2 && x[1].id && x[1].focused ? x : null; }, 10000);
        await h.atPrompt();
        await h.key("echo plum in the right pane");
        await until(async () => (await panes(h))[1]?.text.includes("plum in the right pane"), 8000);
        await h.atPrompt();
        await h.term.keyboard.press(findKey);
        await until(async () => (await bar(h)).focused, 3000);
        await h.term.keyboard.type("plum", { delay: 15 });
        const right = await until(async () => { const v = await bar(h); return v.count === "2 of 2" || v.count === "1 of 2" ? v : null; }, 4000);
        const rp = (await panes(h))[1];
        check("find: with the tab split, the bar opens in the pane in front and finds in it", !!two && !!right?.at && right.at.x > rp.x && right.at.x + right.at.w <= rp.x + rp.w + 2, JSON.stringify({ count: right?.count, at: right?.at, pane: [rp.x, rp.w] }));
        await shot(h.term, "find-panes");
        await h.term.keyboard.press("Escape");
      } finally {
        await h.close();
      }
    }
  }

  // ── 9b. The right-click menu ───────────────────────────────────────────────────────────────
  // The system's own menu (built by the main process). A native menu can't be clicked from here, so
  // a line is picked through the main process's hook, the way a click on it goes. A right-click with
  // nothing selected selects the word under the pointer first; what is picked acts on that pane.
  if (wants("menu")) {
    const home = path.join(tmp, "menu-home");
    fs.mkdirSync(home, { recursive: true });
    const h = await open("menu", { cwd: home, home, width: 900, height: 600 });
    try {
      await h.atPrompt();
      await h.key("echo kiwi mango");
      await until(async () => (await h.screen()).split("\n").some((l) => l.trim() === "kiwi mango"), 8000);
      await h.atPrompt();
      const lines = await rightClick(h, await cellOf(h, 0, "mango"));
      const word = await h.term.evaluate(() => window.__watTerm.term.getSelection());
      const labels = lines?.map((l) => (l === "-" ? "-" : l.label)) ?? [];
      check(
        "menu: a right-click with nothing selected selects the word under the pointer, and the system's menu comes up for it",
        word === "mango" && labels.join("|") === "Ask wat about this|-|Copy|Paste|-|Find|Split right|Split down|-|Clear" && lines[0].enabled && lines[2].enabled,
        `${JSON.stringify(word)} ${labels.join("|")}`,
      );
      check("menu: each line shows its key", lines?.find((l) => l.action === "find")?.accelerator === (mac ? "Cmd+F" : "Ctrl+Shift+F") && lines?.find((l) => l.action === "paste")?.accelerator === (mac ? "Cmd+V" : "Ctrl+Shift+V"), JSON.stringify(lines?.map((l) => l.accelerator)));
      await h.app.evaluate(({ clipboard }) => clipboard.writeText(""));
      const picked = await pick(h, "copy");
      const copied = await until(() => h.app.evaluate(async ({ clipboard }) => ((await clipboard.readText()) === "mango" ? true : null)), 3000);
      check("menu: Copy puts the word on the clipboard", picked && !!copied, `${picked} ${JSON.stringify(await h.app.evaluate(({ clipboard }) => clipboard.readText()))}`);

      // nothing under the pointer: nothing selected, and no Copy
      await h.term.evaluate(() => window.__watTerm.term.clearSelection());
      const bare = await rightClick(h, await blankOf(h, 0));
      const stillNone = await h.term.evaluate(() => window.__watTerm.term.hasSelection());
      check("menu: on a blank place nothing is selected, and Copy and Ask are greyed out", !!bare && !stillNone && bare[0].enabled === false && bare[2].enabled === false && (await pick(h, "copy")) === false && (await pick(h, "ask")) === false, JSON.stringify([bare?.[0], bare?.[2]]));
      await pick(h, "find");
      const found = await until(async () => { const v = await bar(h); return v.open && v.focused ? v : null; }, 3000);
      await sleep(300);
      check("menu: Find opens the find bar, the keys in its field", !!found && (await bar(h)).focused);
      await h.term.keyboard.press("Escape");
      await until(async () => !(await bar(h)).open, 3000);

      // split from the menu; then each line acts on the pane right-clicked, whichever is in front
      await rightClick(h, await blankOf(h, 0));
      await pick(h, "split-right");
      const two = await until(async () => { const x = await panes(h); return x.length === 2 && x.every((p) => p.id) && x[1].focused ? x : null; }, 10000);
      check("menu: Split right splits the pane", !!two, JSON.stringify((await panes(h)).map((p) => [p.x, p.w, p.focused])));
      await h.atPrompt();
      await h.key("echo on the right");
      await until(async () => (await panes(h))[1].text.includes("\non the right"), 5000);
      await h.atPrompt();
      await h.app.evaluate(({ clipboard }) => clipboard.writeText("echo pasted by the menu"));
      await rightClick(h, await blankOf(h, 0));
      await pick(h, "paste");
      const pasted = await until(async () => { const x = await panes(h); return x[0].text.includes("echo pasted by the menu") ? x : null; }, 4000);
      check("menu: Paste types into the pane right-clicked, which comes to the front", !!pasted && !pasted[1].text.includes("pasted by the menu") && pasted[0].focused, JSON.stringify(pasted?.map((p) => p.focused)));
      await h.term.keyboard.press("Enter");
      await h.atPrompt();
      await rightClick(h, await blankOf(h, 1));
      await pick(h, "clear");
      const cleared = await until(async () => { const x = await panes(h); return x[1].text.split("\n").filter((l) => l.trim()).length <= 1 ? x : null; }, 4000);
      check("menu: Clear clears the pane right-clicked and leaves the other as it was", !!cleared && !cleared[1].text.includes("on the right") && cleared[0].text.includes("pasted by the menu") && cleared[1].focused, JSON.stringify(cleared?.map((p) => p.text.split("\n").filter((l) => l.trim()).length)));
      await rightClick(h, await blankOf(h, 1));
      await pick(h, "split-down");
      const three = await until(async () => { const x = await panes(h); return x.length === 3 && x.every((p) => p.id) ? x : null; }, 10000);
      check("menu: Split down splits the pane right-clicked", !!three && three[2].focused && Math.abs(three[2].x - three[1].x) < 2 && three[2].y > three[1].y, JSON.stringify(three?.map((p) => [p.x, p.y, p.focused])));
      await shot(h.term, "menu-panes");
    } finally {
      await h.close();
    }
  }

  // ── 9c. The Mac's line keys ────────────────────────────────────────────────────────────────
  // ⌘← and ⌘→ to the start and the end of the line, ⌘⌫ to delete back to its start, ⌥← and ⌥→ a
  // word back and forward, as Ghostty sends them: the shell does each as it reads them.
  if (wants("mackeys") && mac) {
    const home = path.join(tmp, "mackeys-home");
    fs.mkdirSync(home, { recursive: true });
    const h = await open("mackeys", { cwd: home, home });
    try {
      await h.atPrompt();
      await h.term.evaluate(() => window.__watTerm.term.focus());
      const press = async (key) => (await h.term.keyboard.press(key), sleep(60));
      const type = (text) => h.term.keyboard.type(text, { delay: 5 });
      await type("cho mac keys");
      await press("Meta+ArrowLeft");
      await type("e");
      await press("Meta+ArrowRight");
      await type(" end");
      await press("Alt+ArrowLeft");
      await type("the ");
      await press("Alt+ArrowLeft");
      await press("Alt+ArrowRight");
      await type("re");
      await press("Enter");
      const edited = await h.entry("echo mac keys there end");
      check("mac keys: ⌘← and ⌘→ go to the start and the end of the line, ⌥← and ⌥→ a word back and forward", !!edited, (await h.screen()).split("\n").filter((l) => l.includes("mac keys")).pop() ?? "");
      await h.atPrompt();
      await type("rm -rf not-this");
      await press("Meta+Backspace");
      await type("echo cleared");
      await press("Enter");
      const cleared = await h.entry("echo cleared");
      const entries = (await h.state()).sessions.flatMap((s) => s.entries).map((e) => e.command);
      check("mac keys: ⌘⌫ deletes back to the start of the line", !!cleared && !entries.some((c) => c.includes("rm ")), JSON.stringify(entries));
    } finally {
      await h.close();
    }
  }
};
