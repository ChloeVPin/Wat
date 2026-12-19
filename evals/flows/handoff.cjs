// wat 0.1.8 on the demo (out now; these flows still open it with ?next): Hand it to your agent. Under the fix for a failure,
// one button gives the problem to the coding agent running in another tab: it types a short prompt
// into the agent's input and brings that tab to the front, and sends nothing. With no agent in a
// tab, the same button copies the prompt. (The app's own side: evals/e2e-handoff.cjs.)
const { flow } = require("./harness.cjs");
const { onDemo } = require("./demo.cjs");
const { tryChip } = require("../demo-chips.cjs");

const NEXT = "?next&recorded&theme=light";
const PHONE = { width: 390, height: 844 };
const tabsNow = (page) => page.locator(".demo-tab").evaluateAll((els) => els.map((e) => ({ name: e.querySelector(".name").textContent, state: e.dataset.state, front: e.querySelector("[role=tab]").getAttribute("aria-selected") === "true" })));
/** The tab's lines as they read, without the tooltips of the links in them. */
const lines = (page) =>
  page.locator("#demo-term-body .demo-line:not(.demo-cursor)").evaluateAll((els) =>
    els.map((e) => {
      const c = e.cloneNode(true);
      for (const t of c.querySelectorAll(".tip")) t.remove();
      return c.textContent;
    }),
  );
/** Shapes of keys a prompt must never carry (the redactor's own tests hold the full list). */
const KEYISH = /\b(?:sk|rk|pk)_(?:live|test)_\w{8,}|\bghp_\w{20,}|\bAKIA[0-9A-Z]{12,}|\bsk-ant-\w{8,}|-----BEGIN [A-Z ]*PRIVATE KEY/;

/** Claude Code's input box at the end of the tab in front: the lines between its two rules. */
function inputOf(all) {
  const rules = all.map((l, i) => (/^─{20,}$/.test(l.trim()) ? i : -1)).filter((i) => i >= 0);
  if (rules.length < 2) return null;
  const [top, bottom] = rules.slice(-2);
  return { text: all.slice(top + 1, bottom).join("\n"), after: all.slice(bottom + 1) };
}

/** The scene: the duck beside the failed build opens wat's fix, with the hand-off under it. */
async function openFix(page, side, how = "click") {
  await tryChip(page, "Hand it to Claude Code");
  const duck = page.locator(".demo-line .term-duck").first();
  await page.waitForFunction(() => document.querySelector(".demo-line .term-duck")?.dataset.state === "ready", null, { timeout: 5000 }).catch(() => {});
  await (how === "tap" ? duck.tap() : duck.click());
  await side.getByText("The quantity is a string").first().waitFor({ timeout: 6000 });
}

flow("demo: hand it to your agent: with Claude Code in a tab, the fix offers Hand to Claude Code; a click types the problem into its input and sends nothing", [], async (t, g) => {
  await onDemo(
    g,
    async (page, side) => {
      await tryChip(page, "Hand it to Claude Code");
      t.eq(await tabsNow(page), [{ name: "web", state: "failed", front: true }, { name: "docs", state: "running", front: false }, { name: "shop", state: "running", front: false }], "the build failed in web, and Claude Code runs in shop");
      t.ok(/Click the duck, or press Ctrl\+\., and Hand to Claude Code is under wat's fix/.test(await page.locator(".demo-hint").innerText()), "the line under the window says where to look");
      await page.locator("#demo-tab-shop").click();
      const before = await lines(page);
      t.eq(inputOf(before)?.text, "> ", "Claude Code's input is empty");
      await page.locator("#demo-tab-t1").click();
      await page.keyboard.press("Control+.");
      await side.getByText("The quantity is a string").first().waitFor({ timeout: 6000 });
      await page.waitForFunction(() => !document.querySelector("#demo-side main [data-current] [data-streaming]"), null, { timeout: 8000 }).catch(() => {});
      const row = side.locator("[data-wat-handoff]");
      t.ok(await row.waitFor({ timeout: 4000 }).then(() => true, () => false), "under the fix, the hand-off");
      t.eq(await row.getAttribute("data-wat-handoff"), "hand", "to an agent");
      const button = row.getByRole("button");
      t.eq(await button.innerText(), "Hand to Claude Code", "the button names the agent");
      t.ok(/into its input in the shop tab/.test(await row.innerText()), "and says where it types");
      t.eq(await side.locator("[data-wat-handoff] [data-wat-act]").count(), 0, "it is no number key's: the screen's own buttons keep 1 to 9");
      await button.click();
      t.ok(await side.locator("[data-wat-handoff-done]").waitFor({ timeout: 3000 }).then(() => true, () => false), "the click hands it over");
      t.eq(await button.innerText(), "Handed to Claude Code", "the button says it went");
      t.ok(/Press Enter there to send it/.test(await row.innerText()), "and that Enter there sends it");
      t.eq((await tabsNow(page)).find((x) => x.front)?.name, "shop", "Claude Code's tab is in front");
      const now = await lines(page);
      const input = inputOf(now);
      t.ok(!!input, "its input box is still there");
      const typed = input?.text ?? "";
      t.ok(typed.startsWith("> `pnpm build` failed in ~/code/shop/apps/web (exit 1):"), `the prompt is in Claude Code's input (${typed.split("\n")[0]})`);
      t.ok(typed.includes("Type error: Argument of type 'string' is not assignable to parameter of type 'number'."), "with the error line");
      t.ok(typed.includes("wat thinks: The quantity is a string."), "wat's reading");
      t.ok(typed.includes("It points at app/checkout/page.tsx:42."), "the file and line");
      t.ok(/Can you fix it\?$/.test(typed), "and the ask, last");
      t.ok(typed.split("\n").length <= 20, `short (${typed.split("\n").length} lines)`);
      t.ok(!KEYISH.test(typed), "no key in it");
      t.ok(!/[—]/.test(typed), "no long dashes");
      t.eq(input?.after, ["  ? for shortcuts"], "nothing after the input: it was not sent");
      t.eq(now.slice(0, before.length - 4), before.slice(0, -4), "the rest of the tab is as it was");
      t.eq(await page.locator("#demo-term-body .demo-cursor").count(), 1, "Claude Code is still waiting");
      t.ok(/nothing has been sent/.test(await page.locator(".demo-hint").innerText()), "the line under the window says nothing was sent");
    },
    undefined,
    NEXT,
  );
});

flow("demo: hand it to your agent: with no agent in a tab, the same button is Copy for your agent, and copies that prompt", [], async (t, g) => {
  await onDemo(
    g,
    async (page, side) => {
      await tryChip(page, "A dev server fails");
      await page.locator(".demo-line .term-duck").first().click();
      await side.getByText("Port 3000 is taken").first().waitFor({ timeout: 6000 });
      const row = side.locator("[data-wat-handoff]");
      t.ok(await row.waitFor({ timeout: 4000 }).then(() => true, () => false), "under the fix, the hand-off");
      t.eq(await row.getAttribute("data-wat-handoff"), "copy", "with no agent running, a copy");
      const button = row.getByRole("button");
      t.eq(await button.innerText(), "Copy for your agent", "the button says so");
      t.ok(/No coding agent is running in a wat tab/.test(await row.innerText()), "and why");
      const tabs = await tabsNow(page);
      // (from the keys this time: Enter on the button, which waits for the key to come up)
      // (focus moving holds keys back a moment, so Enter goes once the panel takes keys again)
      await button.focus();
      await page.waitForTimeout(100);
      await side.locator("[data-wat-keys=live]").waitFor({ timeout: 5000 }).catch(() => {});
      await page.keyboard.press("Enter");
      t.ok(await side.locator("[data-wat-handoff-done]").waitFor({ timeout: 3000 }).then(() => true, () => false), "the click copies it");
      t.eq(await button.innerText(), "Copied for your agent", "the button says it did");
      const copied = await page.evaluate(() => navigator.clipboard.readText()).catch(() => "");
      t.ok(copied.startsWith("`npm run dev` failed in ~/code/new-app (exit 1):"), `the prompt is on the clipboard (${copied.split("\n")[0]})`);
      t.ok(/wat thinks: Port 3000 is taken\./.test(copied) && /Can you fix it\?$/.test(copied), `with wat's reading and the ask (${JSON.stringify(copied.slice(-200))})`);
      t.ok(!KEYISH.test(copied), "no key in it");
      t.eq(await tabsNow(page), tabs, "no tab changed");
    },
    undefined,
    NEXT,
  );
});

flow("demo: hand it to your agent on a phone: a tap on the duck, a tap on Hand to Claude Code, and the prompt is in Claude Code's input, unsent", [], async (t, g) => {
  const ctx = await g.page.context().browser().newContext({ viewport: PHONE, hasTouch: true, isMobile: true, timezoneId: "UTC", locale: "en-US" });
  try {
    const page = await ctx.newPage();
    await page.goto(`${new URL(g.page.url()).origin}/${NEXT}`);
    await page.waitForSelector(".demo-win .demo-tab-pick");
    const side = page.locator("#demo-side");
    await openFix(page, side, "tap");
    const button = side.locator("[data-wat-handoff] button");
    t.ok(await button.waitFor({ timeout: 4000 }).then(() => true, () => false), "the hand-off shows under the fix");
    await button.scrollIntoViewIfNeeded();
    const box = await button.boundingBox();
    t.ok(!!box && box.x >= 0 && box.x + box.width <= PHONE.width && box.height >= 32, `big enough to tap, inside the screen (${box && Math.round(box.height)} px tall)`);
    await button.tap();
    t.ok(await page.waitForFunction(() => document.getElementById("demo-side")?.getAttribute("aria-hidden") === "true", null, { timeout: 3000 }).then(() => true, () => false), "the panel steps aside");
    t.eq((await tabsNow(page)).find((x) => x.front)?.name, "shop", "to Claude Code's tab");
    const input = inputOf(await lines(page));
    t.ok((input?.text ?? "").startsWith("> `pnpm build` failed in ~/code/shop/apps/web (exit 1):"), "with the prompt in its input");
    t.eq(input?.after, ["  ? for shortcuts"], "unsent");
    t.ok(await page.locator(".demo-hint").isVisible() && /nothing has been sent/.test(await page.locator(".demo-hint").innerText()), "the line under the window says so");
  } finally {
    await ctx.close();
  }
});
