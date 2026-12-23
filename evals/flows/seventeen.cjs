// wat 0.1.7 on the demo. Ask about what you selected: lines selected in
// a tab whose dev server is still running, then the fix key; wat reads those lines alone, types
// nothing in the tab, and the server keeps running. And a fix that worked: both ducks hop, once.
const { flow } = require("./harness.cjs");
const { onDemo } = require("./demo.cjs");
const { tryChip, sheetGroups } = require("../demo-chips.cjs");

const selected = (page) => page.evaluate(() => String(window.getSelection()));

flow("demo: lines selected in a running dev server, then the fix key: wat reads only those lines, types nothing in the tab, and the server keeps running", [], async (t, g) => {
  await onDemo(g, async (page, side) => {
    await tryChip(page, "Ask about what you selected");
    t.ok(await page.waitForFunction(() => String(window.getSelection()).includes("StripeSignatureVerificationError"), null, { timeout: 4000 }).then(() => true, () => false), "the webhook error's lines are selected");
    const lines = await selected(page);
    t.eq(lines.split("\n").length, 3, "the error and its two stack lines, no more");
    const before = await page.locator("#demo-term-body .demo-line").allInnerTexts();
    await page.keyboard.press("Control+.");
    t.ok(await side.getByText("Stripe's signature check failed").waitFor({ timeout: 6000 }).then(() => true, () => false), "the panel explains those lines");
    t.eq(await page.locator("#demo-term-body .demo-line").allInnerTexts(), before, "nothing was typed in the tab");
    t.eq(await page.locator("#demo-term-body .demo-cursor").count(), 1, "pnpm dev is still running there");
    await side.getByRole("button", { name: "What wat sent" }).click();
    const sent = await side.getByRole("region", { name: "What wat sent to the model" }).innerText();
    t.ok(sent.includes('"selection"') && sent.includes("StripeSignatureVerificationError"), "What wat sent shows the selected lines, as a selection");
    t.ok(!sent.includes("GET /checkout") && !sent.includes("Ready in"), "and none of the lines around them");
    t.ok(sent.includes("pnpm dev"), "with the command that printed them");
  });
});

flow("demo: with those lines selected, the duck up top asks about them too (a phone has no fix key)", [], async (t, g) => {
  await onDemo(g, async (page, side) => {
    await tryChip(page, "Ask about what you selected");
    await page.waitForFunction(() => String(window.getSelection()).includes("StripeSignatureVerificationError"), null, { timeout: 4000 });
    t.ok(/click the duck up top/.test(await page.locator(".demo-hint").innerText()), "the line under the window says to click the duck");
    // A tap can clear the selection before the click lands: the duck reads it as it is pressed
    const at = await page.locator(".demo-duck").boundingBox();
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.down();
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
    await page.mouse.up();
    t.ok(await side.getByText("Stripe's signature check failed").waitFor({ timeout: 6000 }).then(() => true, () => false), "the panel explains those lines");
    t.eq(await page.locator("#demo-term-body .demo-cursor").count(), 1, "pnpm dev is still running");
  });
});

flow("demo: with nothing selected, the fix key still opens the fix for the last failure", [], async (t, g) => {
  await onDemo(g, async (page, side) => {
    await tryChip(page, "A dev server fails");
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
    await page.waitForTimeout(600);
    await page.keyboard.press("Control+.");
    t.ok(await side.getByText("Port 3000 is taken").first().waitFor({ timeout: 6000 }).then(() => true, () => false), "the port fix opens");
  });
});

flow("demo: a fix that worked: the panel's duck hops once, and so does the duck beside the failure it fixed", [], async (t, g) => {
  await onDemo(g, async (page, side) => {
    await page.evaluate(() => {
      window.__moods = [];
      window.__fixed = [];
      addEventListener("wat:mood", (e) => window.__moods.push(e.detail));
      addEventListener("wat:fixed", (e) => window.__fixed.push(e.detail));
    });
    await page.locator(".demo-line .term-duck").click();
    const fix = side.getByRole("button", { name: /^Stop it and rerun/ }).first();
    await fix.waitFor({ timeout: 4000 });
    await page.waitForFunction(() => !document.querySelector("#demo-side main [data-current] [data-streaming]"), null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(500);
    t.eq(await page.evaluate(() => window.__moods), [], "no hop before the fix");
    await fix.click();
    await page.waitForTimeout(450);
    await side.locator("[data-phase=confirm] button").first().click();
    t.ok(await side.locator("[data-phase=done]").first().waitFor({ timeout: 8000 }).then(() => true, () => false), "the fix worked");
    t.ok(await page.waitForFunction(() => window.__moods.includes("happy"), null, { timeout: 6000 }).then(() => true, () => false), "the panel's duck hops");
    t.ok(await page.locator(".demo-line .term-duck[data-state=fixed]").waitFor({ timeout: 3000 }).then(() => true, () => false), "the duck beside npm run dev hops");
    t.ok(/That fix worked/.test((await page.locator(".demo-line .term-duck").getAttribute("title")) ?? ""), "and says the fix worked");
    await page.waitForTimeout(1500);
    t.eq(await page.evaluate(() => window.__fixed.length), 1, "once");
  });
});

flow("demo: Ask about what you selected is in the sheet once, no longer tagged new", [], async (t, g) => {
  await onDemo(g, async (page) => {
    const all = (await sheetGroups(page)).flatMap((x) => x.chips);
    t.eq(all.filter((c) => c.name === "Ask about what you selected").map((c) => c.isNew), [false], "once, untagged");
  });
});
