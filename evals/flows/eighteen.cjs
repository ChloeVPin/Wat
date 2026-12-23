// wat 0.1.8 on the demo. Back from a break: one card
// beside the terminal says what happened in it, what needs you first; each row's button takes you
// there, and the fix opens in the card's place.
const { flow } = require("./harness.cjs");
const { onDemo } = require("./demo.cjs");
const { tryChip, shelfChips } = require("../demo-chips.cjs");

const onNext = (g, fn, size) => onDemo(g, fn, size, "?recorded&theme=light");
const front = (page) => page.locator(".demo-tab").evaluateAll((els) => els.find((e) => e.querySelector("[role=tab]").getAttribute("aria-selected") === "true")?.querySelector(".name").textContent);

flow("demo: back from a break, one card says what happened, with what needs you on top", [], async (t, g) => {
  await onNext(g, async (page, side) => {
    await tryChip(page, "Back from a break");
    const card = side.locator("[data-wat-away]");
    t.ok(await card.waitFor({ timeout: 5000 }).then(() => true, () => false), "the card opens beside the terminal");
    t.eq(await side.locator("[data-wat-away-lede]").innerText(), "Gone 42 min. 2 things need you, and 2 jobs finished.", "it says how long, and what needs you");
    const rows = await side.locator("[data-wat-away-rows] li").evaluateAll((ls) => ls.map((l) => `${l.dataset.row}: ${l.querySelector("[data-wat-away-title]").textContent}`));
    t.eq(rows, ["asked: Claude Code has a question", "failed: npm install failed", "done: pnpm build finished", "done: pnpm test finished"], "the agent's question first, then the failure, then what finished, newest first");
    t.eq(await side.locator("[data-wat-primary]").count(), 1, "one big button");
    t.eq(await side.locator("[data-wat-primary]").getAttribute("data-wat-away-go"), "answer", "and it answers the agent");
    // a row that only goes to its tab keeps the card
    await side.locator("[data-wat-away-go=answer]").click();
    t.ok(await page.waitForFunction(() => document.querySelector(".demo-tab [aria-selected=true]")?.closest(".demo-tab")?.querySelector(".name")?.textContent === "api", null, { timeout: 3000 }).then(() => true, () => false), "Answer it brings api's tab forward");
    t.ok(await card.isVisible(), "and the card stays");
    // the failure's fix opens in the card's place
    await side.locator("[data-wat-away-go=fix]").click();
    t.ok(await side.getByText("This project needs a newer Node").first().waitFor({ timeout: 6000 }).then(() => true, () => false), "Open the fix opens npm install's fix");
    t.eq(await front(page), "dashboard", "on dashboard's tab");
    t.eq(await card.count(), 0, "and the card is gone");
  });
});

flow("demo: Got it puts the card and the panel away", [], async (t, g) => {
  await onNext(g, async (page, side) => {
    await tryChip(page, "Back from a break");
    await side.locator("[data-wat-away]").waitFor({ timeout: 5000 });
    await side.locator("[data-wat-away-done]").click();
    t.ok(await side.locator("[data-wat-away]").waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => false), "the card is gone");
    t.ok(await page.waitForFunction(() => !document.querySelector(".demo-panel.is-open"), null, { timeout: 3000 }).then(() => true, () => false), "and the panel is put away");
  });
});

flow("demo: on a phone, the card's buttons are a tap away", [], async (t, g) => {
  await onNext(
    g,
    async (page, side) => {
      await tryChip(page, "Back from a break");
      await side.locator("[data-wat-away]").waitFor({ timeout: 5000 });
      const fix = side.locator("[data-wat-away-go=fix]");
      await fix.scrollIntoViewIfNeeded();
      const box = await fix.boundingBox();
      t.ok(box && box.width > 0 && box.x >= 0 && box.x + box.width <= 390, "Open the fix is on screen");
      await fix.tap().catch(() => fix.click());
      t.ok(await side.getByText("This project needs a newer Node").first().waitFor({ timeout: 6000 }).then(() => true, () => false), "a tap opens the fix");
    },
    { width: 390, height: 844 },
  );
});

flow("demo: Back from a break is the shelf's new one", [], async (t, g) => {
  await onDemo(g, async (page) => {
    t.eq((await shelfChips(page)).filter((c) => c.isNew).map((c) => c.name), ["Back from a break"], "the only one tagged new");
    t.ok(!/\b0\.1\.\d/.test(await page.locator(".demo-hint").innerText()), "the line under the window names no version");
  });
});
