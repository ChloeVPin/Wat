// wat 0.1.8 on the demo (out now; these flows still open it with ?next): a dev server up close. notes' dev server crashes as it
// starts and its dev script starts it again; after the third time in a minute its chip says so,
// and not before. A click on its name opens its peek: its last lines, read and nothing typed. Ask
// wat about them opens the recorded fix; Restart sends Ctrl+C to its tab and runs pnpm dev there
// again. The same by tap, on a phone.
const { flow } = require("./harness.cjs");
const { onDemo } = require("./demo.cjs");
const { tryChip, shelfChips, sheetGroups } = require("../demo-chips.cjs");

const CHIP = "A dev server keeps crashing";
const onNext = (g, fn, size) => onDemo(g, fn, size, "?next&recorded&theme=light");
const termText = (page) => page.locator("#demo-term-body").innerText();
const notes = (page) => page.locator('.demo-services .chip[data-id="notes"]');
const chipNow = (page) => notes(page).evaluate((e) => ({ says: e.getAttribute("aria-label"), loop: e.hasAttribute("data-loop"), buttons: [...e.querySelectorAll(".act")].map((b) => b.textContent) })).catch(() => null);
const crashes = async (page) => ((await termText(page)).match(/\[dev\] app crashed/g) ?? []).length;
const peekNow = (page) => page.locator(".demo-peek").evaluate((e) => ({ head: e.querySelector(".peek-head").innerText.replace(/\s*×$/, "").replace(/\s+/g, " "), lines: [...e.querySelectorAll(".peek-lines > div")].map((d) => d.textContent), buttons: [...e.querySelectorAll(".peek-act")].map((b) => b.textContent) })).catch(() => null);
/** What the tab printed (its lines, without the cursor): what a peek may never add to. */
const typedLines = (page) => page.locator("#demo-term-body .demo-line.is-cmd").allInnerTexts();
/** Pick the chip and wait for notes' chip to say it keeps restarting. */
async function looping(page) {
  await tryChip(page, CHIP);
  return page.waitForFunction(() => !!document.querySelector('.demo-services .chip[data-id="notes"][data-loop]'), null, { timeout: 15_000 }).then(() => true, () => false);
}

flow("demo: a dev server keeps crashing: its chip says so after the third restart in a minute, not before, and holds still", [], async (t, g) => {
  await onNext(g, async (page) => {
    t.eq((await shelfChips(page)).filter((c) => c.isNew).length, 1, "the shelf has one of 0.1.8's under ?next");
    t.ok((await sheetGroups(page)).find((x) => x.title === "Something broke")?.chips.some((c) => c.name === CHIP && c.isNew), "and the sheet has this one under Something broke, tagged new");
    await tryChip(page, CHIP);
    t.ok(/crashes as it starts/.test(await page.locator(".demo-hint").innerText()), "the line under the window says what is happening");
    const seen = [];
    for (const end = Date.now() + 12_000; Date.now() < end; await page.waitForTimeout(120)) {
      const c = await chipNow(page);
      if (c) seen.push({ ...c, crashed: await crashes(page) });
      if (c?.loop) break;
    }
    const before = seen.filter((s) => s.crashed <= 3);
    t.ok(before.length > 5 && before.every((s) => !s.loop && /^notes starting$/.test(s.says)), `while it has started again at most twice, the chip says nothing of it (${JSON.stringify(before.at(-1))})`);
    const first = seen.find((s) => s.loop);
    t.ok(first?.crashed >= 4 && first.says === "notes restarted 3 times in a minute", `after the third restart it says so (${JSON.stringify(first)})`);
    const red = await notes(page).locator(".state").evaluate((e) => getComputedStyle(e).color);
    t.eq(red, "rgb(255, 122, 102)", "in the red pen");
    const held = [];
    for (let i = 0; i < 16; i++, await page.waitForTimeout(250)) held.push(await chipNow(page));
    t.ok(held.every((c) => c?.loop && /^notes restarted \d+ times in a minute$/.test(c.says) && c.buttons.join() === "Stop"), `and holds still through the next ones (${[...new Set(held.map((c) => c?.says))].join(" | ")})`);
    t.ok(/restarted [45] times/.test(held.at(-1)?.says ?? ""), "counting on");
    t.ok(/Click notes on the chip to see its last lines/.test(await page.locator(".demo-hint").innerText()), "the line under the window says to click it");
    t.eq(await page.locator(".demo-services").evaluate((e) => Math.round(e.getBoundingClientRect().height)), 38, "the strip stays one line high");
  });
});

flow("demo: a click on its name opens its peek: its last 8 lines, nothing typed; Esc or a click away closes it", [], async (t, g) => {
  await onNext(g, async (page) => {
    t.ok(await looping(page), "notes keeps restarting");
    const typed = await typedLines(page);
    await notes(page).locator("button.name").click();
    await page.locator(".demo-peek").waitFor({ timeout: 3000 });
    const p = await peekNow(page);
    const tail = () => page.locator("#demo-term-body .demo-line:not(.demo-cursor)").evaluateAll((els) => els.slice(-8).map((e) => e.innerText.replace(/\n/g, "")));
    t.eq(p?.lines, await tail(), "its last 8 lines, as the tab printed them");
    t.ok(/^notes restarted \d+ times in a minute$/.test(p?.head ?? ""), `its head says what the chip says (${p?.head})`);
    t.eq(p?.buttons, ["Ask wat about these lines", "Restart pnpm dev"], "Ask wat, and Restart naming the command");
    t.eq(await page.locator(".demo-peek .restart").getAttribute("title"), "Sends Ctrl+C to its tab, waits for the prompt, then types: pnpm dev", "Restart says what it will do");
    const n = await crashes(page);
    await page.waitForFunction((was) => (document.getElementById("demo-term-body").innerText.match(/\[dev\] app crashed/g) ?? []).length > was, n, { timeout: 4000 });
    t.eq((await peekNow(page))?.lines, await tail(), "it follows the tab while open");
    t.eq(await typedLines(page), typed, "the peek typed nothing in the tab");
    t.eq(await page.locator("#demo-term-body .demo-cursor").count(), 1, "pnpm dev still runs there");
    await page.keyboard.press("Escape");
    t.eq(await page.locator(".demo-peek").count(), 0, "Esc closes it");
    t.eq(await page.evaluate(() => document.activeElement?.classList.contains("name")), true, "and the keys go back to the chip's name");
    await notes(page).locator("button.name").click();
    await page.locator(".demo-peek").waitFor({ timeout: 3000 });
    await page.mouse.click(300, 300);
    t.eq(await page.locator(".demo-peek").count(), 0, "a click elsewhere closes it");
    await notes(page).locator("button.name").click();
    await notes(page).locator("button.name").click();
    t.eq(await page.locator(".demo-peek").count(), 0, "a second click on the name closes it too");
  });
});

flow("demo: the peek's Ask wat opens the recorded fix for those lines, as a selection, and types nothing", [], async (t, g) => {
  await onNext(g, async (page, side) => {
    t.ok(await looping(page), "notes keeps restarting");
    await notes(page).locator("button.name").click();
    const typed = await typedLines(page);
    await page.locator(".demo-peek .ask").click();
    t.eq(await page.locator(".demo-peek").count(), 0, "the peek closes");
    t.ok(await side.getByText("pnpm dev started before .env had DATABASE_URL").waitFor({ timeout: 8000 }).then(() => true, () => false), "the panel opens on the recorded fix");
    await side.getByRole("button", { name: "What wat sent" }).click();
    const sent = await side.getByRole("region", { name: "What wat sent to the model" }).innerText();
    t.ok(sent.includes('"selection"') && sent.includes("DATABASE_URL is not set") && sent.includes("pnpm dev"), "What wat sent shows those lines, as a selection, with the command that printed them");
    t.eq(await typedLines(page), typed, "nothing was typed in the tab");
    t.ok(/Click notes on the chip again for Restart/.test(await page.locator(".demo-hint").innerText()), "the line under the window points at Restart");
  });
});

flow("demo: the peek's Restart sends Ctrl+C to notes' own tab, waits for its prompt, runs pnpm dev again there, and it comes up", [], async (t, g) => {
  await onNext(g, async (page) => {
    t.ok(await looping(page), "notes keeps restarting");
    const tabs = await page.locator(".demo-tab .name").allInnerTexts();
    await notes(page).locator("button.name").click();
    await page.locator(".demo-peek .restart").click();
    t.ok(await page.waitForFunction(() => /notes listening on http:\/\/localhost:4000/.test(document.getElementById("demo-term-body").innerText), null, { timeout: 5000 }).then(() => true, () => false), "notes is up");
    const text = await termText(page);
    t.ok(/\^C\s*\n\s*notes \$\s*pnpm dev[\s\S]*notes listening on/.test(text), "Ctrl+C, the prompt, then pnpm dev, in notes' tab");
    t.eq(await typedLines(page), ["notes $ pnpm dev", "notes $ pnpm dev"], "pnpm dev twice in that tab, and nothing else typed");
    t.eq(await page.locator(".demo-tab .name").allInnerTexts(), tabs, "in the same tab: no tab opened or closed");
    const front = await page.locator(".demo-tab").evaluateAll((els) => els.filter((e) => e.querySelector("[role=tab]")?.getAttribute("aria-selected") === "true").map((e) => e.querySelector(".name").textContent));
    t.eq(front, ["notes"], "notes' tab is in front");
    await page.waitForTimeout(2200);
    const c = await chipNow(page);
    t.ok(c && !c.loop && /^notes :4000 up \d+s$/.test(c.says) && c.buttons.join() === "Open,Stop", `its chip is up, with its port, Open and Stop, and says nothing of restarts (${JSON.stringify(c)})`);
    t.eq(await crashes(page), (text.match(/\[dev\] app crashed/g) ?? []).length, "and it doesn't crash again");
    t.ok(/notes is up on port 4000/.test(await page.locator(".demo-hint").innerText()), "the line under the window says so");
  });
});

flow("demo: on a phone, by tap: the chip, its name, the peek over it, Ask wat, then Restart", [], async (t, g) => {
  const origin = new URL(g.page.url()).origin;
  const ctx = await g.page.context().browser().newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    await page.goto(`${origin}/?next&recorded&theme=light`);
    await page.waitForSelector(".demo-win .demo-tab-pick");
    const nav = page.getByRole("navigation", { name: "Things to try" });
    // (the shelf has room for one of 0.1.8's: this one is in the sheet behind All N)
    await nav.getByRole("button", { name: /^All \d+/ }).tap();
    const inSheet = page.getByRole("dialog", { name: "Everything to try" }).getByRole("button", { name: CHIP, exact: true });
    t.eq(await inSheet.count(), 1, "the chip is in the sheet");
    await inSheet.tap();
    t.ok(await page.waitForFunction(() => !!document.querySelector('.demo-services .chip[data-id="notes"][data-loop]'), null, { timeout: 15_000 }).then(() => true, () => false), "notes' chip says it keeps restarting");
    const inView = await notes(page).evaluate((e) => { const r = e.getBoundingClientRect(), s = e.parentElement.getBoundingClientRect(); return r.left >= s.left - 1 && r.right <= s.right + 1; });
    t.ok(inView, "its chip is scrolled into sight in the strip");
    await notes(page).locator("button.name").tap();
    await page.locator(".demo-peek").waitFor({ timeout: 3000 });
    const box = await page.locator(".demo-peek").boundingBox();
    t.ok(box && box.x >= 0 && box.x + box.width <= 390, `the peek fits the screen (${JSON.stringify(box)})`);
    t.eq((await peekNow(page))?.lines.length, 8, "with its last 8 lines");
    await page.locator(".demo-peek .ask").tap();
    t.ok(await page.getByText("pnpm dev started before .env had DATABASE_URL").first().waitFor({ timeout: 8000 }).then(() => true, () => false), "Ask wat opens the recorded fix");
    // (the panel covers the terminal on a phone: closed, the chip is there again)
    await page.locator("[data-wat-close]").first().tap().catch(() => {});
    await page.waitForTimeout(500);
    await notes(page).locator("button.name").tap();
    await page.locator(".demo-peek .restart").tap();
    t.ok(await page.waitForFunction(() => /notes listening on/.test(document.getElementById("demo-term-body").innerText), null, { timeout: 5000 }).then(() => true, () => false), "Restart brings it up in its tab");
    t.eq(errors, [], "no page errors");
  } finally {
    await ctx.close();
  }
});
