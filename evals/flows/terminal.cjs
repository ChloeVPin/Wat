// wat 0.1.6's terminal, on the demo (with ?next until it is out): a file dropped or a picture
// pasted is typed as its path; a tab splits in two; a closed tab comes back from the palette; and
// the first run's welcome, which repaints the demo's terminal and saves nothing.
const { flow } = require("./harness.cjs");
const { onDemo } = require("./demo.cjs");

const onNext = (g, fn) => onDemo(g, fn, undefined, "?next&recorded&theme=light");
const { tryChip: trySix, sheetGroups } = require("../demo-chips.cjs");
const termText = (page) => page.locator("#demo-term-body").innerText();
const typed = (page) => page.locator("#demo-input").inputValue();
const tabNames = (page) => page.locator(".demo-tab .name").allInnerTexts();
const frontTab = (page) => page.locator(".demo-tab[data-front] .name").innerText();
const paletteLines = (page) => page.locator(".demo-palette [role=option] .name").allInnerTexts();
const palette = async (page) => {
  await page.keyboard.press("Control+Shift+P");
  await page.locator(".demo-palette [role=combobox]").waitFor({ timeout: 2000 });
};
const pick = async (page, words) => {
  await page.locator(".demo-palette [role=combobox]").fill(words);
  await page.keyboard.press("Enter");
};
const termBg = (page) => page.locator(".demo-term").evaluate((e) => getComputedStyle(e).backgroundColor);

flow("demo: a screenshot dropped on the terminal is typed at the prompt as its path, escaped, and nothing runs; a file of yours dropped, or a picture pasted, is typed too", [], async (t, g) => {
  await onNext(g, async (page) => {
    const outLines = () => page.locator("#demo-term-body .demo-line").allInnerTexts();
    const before = await outLines();
    await trySix(page, "Drop a screenshot on it");
    t.ok(await page.locator("#demo-term-body[data-drop]").waitFor({ timeout: 2000 }).then(() => true, () => false), "the prompt it lands at is ringed while it is dragged in");
    t.ok(await page.waitForFunction(() => document.querySelector("#demo-input")?.value.includes("Screenshot"), null, { timeout: 3000 }).then(() => true, () => false), "then its path is typed");
    t.eq(await typed(page), "/Users/sam/Desktop/Screenshot\\ 2026-12-18\\ at\\ 10.42.07.png ", "one shell word, its spaces escaped, a space after it");
    t.eq(await page.locator("#demo-term-body[data-drop]").count(), 0, "the ring is gone");
    t.eq(await outLines(), before, "nothing ran: no new line, it waits at the prompt");
    t.eq(await page.evaluate(() => document.activeElement?.id), "demo-input", "with the keys there");
    t.ok(/uploads nothing/.test(await page.locator(".demo-hint").innerText()), "the hint says nothing is uploaded");
    // a file of yours, dropped on the terminal: its name only, as if it were on the demo machine's Desktop
    await page.locator("#demo-input").fill("cat");
    const drag = (type) =>
      page.evaluate((type) => {
        const dt = new DataTransfer();
        dt.items.add(new File(["hello"], "my notes (draft).txt", { type: "text/plain" }));
        const e = new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true });
        document.querySelector(".demo-term").dispatchEvent(e);
        return e.defaultPrevented;
      }, type);
    const taken = await drag("dragover");
    await page.waitForTimeout(100);
    const dropped = { taken, ringed: (await page.locator("#demo-term-body[data-drop]").count()) === 1 };
    await drag("drop");
    t.ok(dropped.taken && dropped.ringed, "a file dragged over the terminal is taken, and the prompt is ringed");
    await page.waitForTimeout(100);
    t.eq(await typed(page), "cat /Users/sam/Desktop/my\\ notes\\ \\(draft\\).txt ", "dropped after what was typed: a space between, the brackets escaped too");
    t.eq(await page.locator("#demo-term-body[data-drop]").count(), 0, "and the ring goes when it lands");
    // a picture pasted at the prompt: where the app saves one, typed
    await page.locator("#demo-input").fill("");
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], "image.png", { type: "image/png" }));
      document.querySelector("#demo-input").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await page.waitForTimeout(100);
    t.ok(/^\/Users\/sam\/\.wat\/pastes\/paste-\d{8}-\d{6}\.png $/.test(await typed(page)), `a pasted picture is typed as the file the app would save (${await typed(page)})`);
  });
});

flow("demo: Split a tab puts docs' dev server in one half and a new shell in its folder in the other, with the keys; the palette splits the tab in front, once", [], async (t, g) => {
  await onNext(g, async (page) => {
    await trySix(page, "Split a tab");
    t.eq(await page.locator(".demo-panes").getAttribute("data-dir"), "right", "the tab is split in two, side by side");
    t.eq(await frontTab(page), "docs", "the docs tab is in front");
    t.ok(/docs \$ pnpm dev[\s\S]*Local:\s+http:\/\/localhost:5173\//.test(await page.locator(".demo-pane-was").innerText()), "its dev server is in the first half, as it was");
    t.ok(await page.locator(".demo-pane-was").evaluate((e) => Number(getComputedStyle(e).opacity) < 1), "dimmed a little: it doesn't have the keys");
    t.eq(await page.locator(".demo-services .chip[data-id=docs]").count(), 1, "the server still runs there: its chip stays under the terminal");
    t.eq((await termText(page)).trim(), "docs $", "the new half is a shell in the same folder, at its prompt");
    t.eq(await page.evaluate(() => document.activeElement?.id), "demo-input", "with the keys");
    const box = (sel) => page.locator(sel).boundingBox();
    const [a, b] = [await box(".demo-pane-was"), await box("#demo-term-body")];
    t.ok(a && b && a.x + a.width <= b.x + 2 && Math.abs(a.y - b.y) < 2, "the halves sit side by side");
    await trySix(page, "Split a tab");
    t.eq(await page.locator(".demo-pane-was").count(), 1, "the chip again: still two halves");
    await palette(page);
    t.ok(!(await paletteLines(page)).includes("Split right"), "a split tab: the palette has no Split line (the demo splits a tab once)");
    await page.keyboard.press("Escape");
    await page.locator(".demo-tab-pick").first().click();
    await page.locator("#demo-input").focus();
    await palette(page);
    const lines = await paletteLines(page);
    t.ok(lines.includes("Split right") && lines.includes("Split down"), "on another tab it has Split right and Split down");
    t.eq(await page.getByRole("group", { name: "Tabs and panes" }).getByRole("option").locator(".name").allInnerTexts(), ["Split right", "Split down"], "under Tabs and panes");
    t.eq(lines.at(-1), "Settings", "Settings still the last line");
    await pick(page, "split down");
    t.eq(await page.locator(".demo-panes").getAttribute("data-dir"), "down", "Split down: one half above the other");
    const [c, d] = [await box(".demo-pane-was"), await box("#demo-term-body")];
    t.ok(c && d && c.y + c.height <= d.y + 2, "the new shell below");
  });
});

flow("demo: a tab closed by mistake comes back from the palette's Reopen closed tab, in its folder and its place, its last lines dimmed above a new prompt", [], async (t, g) => {
  await onNext(g, async (page) => {
    await trySix(page, "Close a tab by mistake");
    t.ok(await page.waitForFunction(() => ![...document.querySelectorAll(".demo-tab .name")].some((e) => e.textContent === "api"), null, { timeout: 4000 }).then(() => true, () => false), "the api tab opens, then closes");
    const without = await tabNames(page);
    await page.locator("#demo-input").focus();
    await palette(page);
    const reopen = page.locator(".demo-palette [role=option]").filter({ hasText: "Reopen closed tab" });
    t.eq(await reopen.count(), 1, "the palette has Reopen closed tab");
    t.eq(await reopen.locator(".note").innerText(), "api", "naming the tab it opens");
    await pick(page, "reopen");
    t.eq(await page.locator(".demo-palette").count(), 0, "picked, the palette closes");
    const names = await tabNames(page);
    t.eq(names.length, without.length + 1, "one tab more");
    t.eq(names[2], "api", "the api tab, back where it was");
    t.eq(await frontTab(page), "api", "in front");
    const text = await termText(page);
    t.ok(/api \$ pnpm test\n ✓ src\/webhooks\.test\.ts[\s\S]*7d03b11 Bill in the customer's currency\napi \$\s*$/.test(text), "its last lines, then a new prompt in ~/code/api");
    t.eq(await page.locator("#demo-term-body .demo-line:not(.is-dim)").count(), 0, "the old lines are dimmed");
    t.eq(await typed(page), "", "nothing typed");
    await palette(page);
    t.ok(!(await paletteLines(page)).includes("Reopen closed tab"), "no tab closed since: no Reopen line");
    await page.keyboard.press("Escape");
  });
});

flow("demo: the first run's welcome comes before Settings: colours that repaint the terminal, the kitty settings as wat reads them, the guard for the agents here (the JSON shown first); Skip leaves everything as it was", [], async (t, g) => {
  await onNext(g, async (page, side) => {
    const wat = await termBg(page);
    await trySix(page, "wat's first run");
    const welcome = side.locator("[data-welcome]");
    t.ok(await welcome.waitFor({ timeout: 4000 }).then(() => true, () => false), "the panel opens on the welcome");
    t.eq(await welcome.getAttribute("data-welcome"), "look", "its first step: the look");
    t.ok(await side.getByRole("heading", { name: "How should your terminal look?" }).isVisible(), "titled as a question");
    t.eq(await side.locator("ol[aria-label=Steps] li").allInnerTexts(), ["1. Look", "2. Your settings", "3. Agent guard"], "three steps, named");
    const swatches = side.getByRole("group", { name: "Colours" }).getByRole("button");
    t.eq(await swatches.count(), 7, "wat's seven colour presets");
    await side.getByRole("button", { name: /Nord/ }).click();
    await page.waitForTimeout(150);
    t.eq(await termBg(page), "rgb(46, 52, 64)", "Nord: the terminal takes its background at once");
    t.ok((await side.getByRole("button", { name: /Nord/ }).getAttribute("aria-pressed")) === "true", "and Nord is marked");
    await side.locator("[data-welcome-next]").click();
    t.eq(await welcome.getAttribute("data-welcome"), "bring", "Next: your settings");
    t.ok(/kitty has a config on this machine\. A click reads that one file and never writes to it\./.test(await side.innerText()), "it names the terminal whose config is here, and says a click only reads it");
    await side.getByRole("button", { name: "Use my kitty settings" }).click();
    t.ok(await side.getByText("Applied from ~/.config/kitty/kitty.conf").waitFor({ timeout: 3000 }).then(() => true, () => false), "a click brings kitty's settings, and says from which file");
    t.ok(/Font: JetBrains Mono, 14/.test(await side.innerText()), "with what it found");
    t.eq(await termBg(page), "rgb(29, 31, 33)", "the terminal in kitty's colours");
    await side.locator("[data-welcome-next]").click();
    t.eq(await welcome.getAttribute("data-welcome"), "guard", "Next: the agent guard");
    t.ok(/Before Claude Code or Codex runs something risky/.test(await side.innerText()), "for the agents that have run on this machine");
    t.eq(await side.locator("[data-guard-agent]").evaluateAll((els) => els.map((e) => e.getAttribute("data-guard-agent"))), ["claude", "codex"], "a row each, and no others");
    await side.locator("[data-guard-agent=claude] [data-guard-open]").click();
    const json = await side.locator("[data-guard-agent=claude]").innerText();
    t.ok(/PreToolUse/.test(json) && /\/usr\/local\/bin\/wat/.test(json), "Set it up shows the JSON it would add, before anything is written");
    t.eq(await side.locator("[data-guard-agent=claude]").getAttribute("data-guard-setup"), "add", "and waits for the click");
    await side.locator("[data-guard-agent=claude] [data-guard-go]").click();
    t.ok(await side.getByText(/on the demo machine: nothing on yours/).waitFor({ timeout: 3000 }).then(() => true, () => false), "added, it says where, and that it was the demo machine");
    t.eq(await side.locator("[data-guard-agent=claude]").getAttribute("data-guard-setup"), "on", "Claude Code's row says it is on");
    await side.locator("[data-welcome-next]").click();
    t.ok(await side.getByText("Who draws your screens?").first().waitFor({ timeout: 3000 }).then(() => true, () => false), "the last Next: Settings, in its place");
    t.eq(await welcome.count(), 0, "the welcome is gone");
    // again, skipped: nothing changes
    await page.reload();
    await page.waitForSelector(".demo-win .demo-tab-pick");
    t.eq(await termBg(page), wat, "a reload: the terminal in wat's colours again (nothing was saved)");
    await trySix(page, "wat's first run");
    await welcome.waitFor({ timeout: 4000 });
    await side.locator("[data-welcome-skip]").click();
    t.ok(await side.getByText("Who draws your screens?").first().waitFor({ timeout: 3000 }).then(() => true, () => false), "Skip the rest: Settings");
    t.eq(await termBg(page), wat, "and the terminal as it was");
  });
});

flow("demo: Settings from the palette opens even when the panel is closed", [], async (t, g) => {
  await onNext(g, async (page, side) => {
    t.eq(await page.locator("#demo-side").getAttribute("aria-hidden"), "true", "the panel is closed");
    await page.locator("#demo-input").focus();
    await palette(page);
    await pick(page, "settings");
    t.ok(await side.getByText("Who draws your screens?").first().waitFor({ timeout: 4000 }).then(() => true, () => false), "Settings, as the panel opens");
  });
});

flow("demo: 0.1.6 stays: its terminal chips are in the sheet without ?next, no longer tagged new", [], async (t, g) => {
  await onDemo(g, async (page) => {
    const all = (await sheetGroups(page)).flatMap((x) => x.chips);
    for (const name of ["Drop a screenshot on it", "Split a tab", "Close a tab by mistake", "wat's first run"]) t.eq(all.filter((c) => c.name === name).map((c) => c.isNew), [false], `${name}, once, untagged`);
  });
});
