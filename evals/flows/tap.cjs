// Agents tap you (0.1.6), on the demo: Claude Code asks something in a tab behind, and its tab gets the duck.
const { flow } = require("./harness.cjs");
const { onDemo, settled } = require("./demo.cjs");

const { tryChip: trySix, sheetGroups } = require("../demo-chips.cjs");
const tabOf = (page, name) => page.locator(".demo-tab").filter({ has: page.getByRole("tab", { name: new RegExp(`^${name}\\b`) }) });

flow("demo: Claude Code has a question in a tab behind: a duck on that tab says what it asked; in front, the tab shows the question and no duck", [], async (t, g) => {
  await onDemo(
    g,
    async (page) => {
      await trySix(page, "Claude Code has a question");
      const api = tabOf(page, "api");
      t.ok(await api.locator(".tap").waitFor({ timeout: 4000 }).then(() => true, () => false), "a duck stands on the api tab");
      t.eq(await api.getAttribute("data-agent"), "blocked", "the tab says its agent waits on you");
      t.eq(await api.getByRole("tab").getAttribute("title"), "Claude Code has a question: Keep the old /v1 webhook route, or remove it?", "its tooltip says what Claude Code asked");
      t.ok(/Claude Code has a question/.test(await api.getByRole("tab").innerText().catch(() => "")) || /Claude Code has a question/.test((await api.locator(".demo-sr").textContent().catch(() => "")) ?? ""), "a screen reader hears it with the tab's name");
      t.eq(await page.locator(".demo-tab[data-front]").getByRole("tab").getAttribute("aria-selected"), "true", "the tab in front is another one");
      t.eq(await page.locator(".demo-tab[data-front] .tap").count(), 0, "with no duck on it");
      await api.getByRole("tab").click();
      t.ok(await settled(page, /Keep the old \/v1 webhook route, or remove it\?/), "the api tab shows the question");
      t.eq(await api.locator(".tap").count(), 0, "and in front it has no duck");
    },
    undefined,
    "?next&recorded&theme=light",
  );
});

flow("demo: 0.1.6 stays: Claude Code has a question is in the sheet without ?next, no longer tagged new", [], async (t, g) => {
  await onDemo(g, async (page) => {
    const all = (await sheetGroups(page)).flatMap((x) => x.chips);
    t.eq(all.filter((c) => c.name === "Claude Code has a question").map((c) => c.isNew), [false], "once, untagged");
  });
});
