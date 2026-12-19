// wat 0.1.8 on the demo, out now (?next previewed it before). Back from a break: one card
// beside the terminal says what happened in it, what needs you first; each row's button takes you
// there, and the fix opens in the card's place.
const { flow } = require("./harness.cjs");
const { onDemo } = require("./demo.cjs");
const { tryChip, shelfChips } = require("../demo-chips.cjs");

const onNext = (g, fn, size) => onDemo(g, fn, size, "?next&recorded&theme=light");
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

flow("demo: 0.1.8 is out: Back from a break is the shelf's new one, and the landing page lists 0.1.8 first, plays its film and downloads v0.1.8", [], async (t, g) => {
  await onDemo(g, async (page) => {
    t.eq((await shelfChips(page)).filter((c) => c.isNew).map((c) => c.name), ["Back from a break"], "the shelf's new one, without ?next");
    t.ok(!/\b0\.1\.\d/.test(await page.locator(".demo-hint").innerText()), "the line under the window names no version");
  });
  const back = g.page.url();
  try {
    const origin = new URL(back).origin;
    await g.page.goto(`${origin}/landing.html`);
    await g.page.waitForSelector("#how");
    t.eq(await g.page.locator("main.col > section").first().getAttribute("id"), "new-0-1-8", "New in 0.1.8 comes first");
    t.eq(await g.page.locator("#new-0-1-8 li").count(), 5, "and lists what it adds");
    t.ok(!/\b(?:safe|seamless)\b|\u2014/i.test(await g.page.locator("#new-0-1-8").innerText()), "none of it calls anything safe");
    t.eq(await g.page.locator("#new-0-1-8 h2").getAttribute("data-duck-word"), "New", "the duck's magnifier stops at it");
    t.ok(/releases\/tag\/v0\.1\.8$/.test(await g.page.locator(".download-section a").first().getAttribute("href")), "its downloads point at the v0.1.8 release");
    t.ok(/v0\.1\.8/.test(await g.page.locator(".footer-copyright").innerText()), "the version is v0.1.8");
    t.eq(await g.page.getByRole("link", { name: "Try it in your browser" }).getAttribute("href"), "/demo", "its demo link needs no ?next");
    t.eq(await g.page.locator("video.hero-video").evaluate((v) => [v.getAttribute("src"), v.getAttribute("poster")]), ["/launch/wat-0.1.8.mp4", "/launch/poster-0.1.8.jpg"], "it plays the 0.1.8 film");
    // The page server answers a missing file with the demo's page, so look at what came back.
    const film = await (await g.page.request.get(`${origin}/launch/wat-0.1.8.mp4`)).body();
    t.ok(film.subarray(4, 8).toString() === "ftyp" && film.length > 1e6, `the site serves the film (${film.length} bytes)`);
    const poster = await (await g.page.request.get(`${origin}/launch/poster-0.1.8.jpg`)).body();
    t.ok(poster[0] === 0xff && poster[1] === 0xd8, `and its poster (${poster.length} bytes)`);
  } finally {
    await g.page.goto(back);
    await g.page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
  }
});
